import { reviseProposal } from "./batch-revision";
import { randomUUID } from "node:crypto";
import type { LanguageModel } from "ai";
import { encodeAssistantTurnTerminal } from "../../lib/assistant-turn-terminal";
import {
  AssistantTurnTimeoutError,
  afterAssistantTurnWrite,
  createAssistantTurnBudget,
  withinAssistantTurnBudget,
  type AssistantTurnBudget,
  type AssistantTurnClock,
} from "./deadline";
import { assistantAskFrom, assistantAskFromMarkerRow } from "./extra-tools";
import { assistantSystemPrompt } from "./prompt";
import {
  assistantLanguageModel,
  assistantProviderOptions,
  type AssistantEndpoint,
} from "./models";
import {
  ASSISTANT_PROPOSAL_ID_PATTERN,
  ASSISTANT_PROPOSAL_TTL_MS,
  confirmProposal,
  newAssistantProposalId,
  prepareProposal,
  proposalHistoryNote,
  publicProposal,
  publicProposalProgress,
  recoverProposals,
  rejectProposal,
  undoProposal,
  type AssistantProposalRecord,
  type AssistantProposalWriter,
} from "./proposals";
import type { PinSearchService } from "./retrieval/index";
import type { AssistantStateReader } from "./state-reader";
import {
  ASSISTANT_THREAD_ID_PATTERN,
  ASSISTANT_MESSAGE_ID_PATTERN,
  assistantThreadTitle,
  newAssistantMessageId,
  newAssistantThreadId,
  type AssistantMessage,
  type AssistantMessageUsage,
  type AssistantStore,
  type AssistantThread,
} from "./store";
import {
  ASSISTANT_PROPOSAL_CLAIM_NOTICE,
  ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED,
  type AssistantProposalClaimNotice,
} from "./claims";
import {
  buildTurnWindow,
  runAssistantTurn,
  type AssistantHistoryEntry,
  type AssistantStreamEmit,
  type AssistantTurnBilling,
  type AssistantTurnOutcome,
  type AssistantTurnStopSnapshot,
  type AssistantTurnUsage,
} from "./turn";
import {
  assistantCodeModeCatalog,
  buildAssistantToolSet,
  type AssistantProposalSink,
  type AssistantToolHost,
} from "./tools";
import type { AssistantSurface, AssistantToolKind } from "./tool-policy";

export type AssistantStatusReason = "not_configured" | "requires_pro" | "disabled";

export interface AssistantStatus {
  available: boolean;
  reason: AssistantStatusReason | null;
}

export interface AssistantTurnCharge {
  costUsdMicros: number | null;
  inputTokens: number;
  model: string;
  outputTokens: number;
  resultJson: string;
}

// The turn's credit reservation: reserved, with its two endings, which only
// the run that created it holds; refused for lack of credits, with the
// balance the 402 shows; or found already held by another run of the same
// assistant message, which answers 409 and runs nothing.
export type AssistantTurnReservation =
  | { aiCredits: { balance: number; nextExpiryAt: string | null }; creditsRequired: number; reserved: false }
  | { inProgress: true; reserved: false }
  | { consume(charge: AssistantTurnCharge): Promise<unknown>; refund(errorCode: string): Promise<unknown>; reserved: true };

export interface AssistantRequestDeps {
  // PIN-106: code mode is opt-in; absent keeps the direct tools and prompt
  codeMode?: boolean;
  // the turn deadlines' clock (tests); the system clock by default
  clock?: AssistantTurnClock;
  // null → 503 assistant_unavailable
  endpoint(): Promise<AssistantEndpoint | null>;
  // passed through to assistantLanguageModel (tests)
  fetch?: typeof fetch;
  // the turn's model (the Cloud's chain; a test substitute); the context
  // carries the turn's budget for the chain's fallback (chain.ts)
  model?: (
    endpoint: AssistantEndpoint,
    context: { conversationId: string; requestId: string; turnBudget?: AssistantTurnBudget },
  ) => LanguageModel;
  now?: () => Date;
  // the runtime's pin search; without it pinar_pins_search is not offered
  pinSearch?: PinSearchService;
  meterTurn?: (turn: { messageId: string; threadId: string }) => Promise<AssistantTurnReservation>;
  // false → 429 assistant_rate_limited
  rateLimitTurn?: () => Promise<boolean>;
  // state reads for preparing, confirming and undoing proposals
  reader: AssistantStateReader;
  status(): Promise<AssistantStatus>;
  store: AssistantStore;
  surface: AssistantSurface;
  // Keeps the runtime alive for a turn's work after its response ends (the
  // Worker's ExecutionContext.waitUntil): the answer's write and the credits'
  // settlement. Without it the work runs as a plain promise.
  waitUntil?: (promise: Promise<unknown>) => void;
  // the turn's tools: reads only, writes become proposals
  toolHost: AssistantToolHost;
  // runs confirmed proposals and their undo; never used by the turn
  writeHost: AssistantToolHost;
  // runs the confirm and undo steps so each write commits with its receipt
  // (#161); without it each writeHost call is receipted after it returns
  proposalWriter?: AssistantProposalWriter;
}

// Turn body ceiling (contract section 2: body above 64 KB → 400).
const TURN_BODY_MAX_BYTES = 64 * 1024;
// Trimmed question length range.
const TURN_TEXT_MIN = 1;
const TURN_TEXT_MAX = 8_000;
// GET /api/assistant/threads pagination (limit 1..50, default 20, offset ≥ 0).
const THREADS_LIMIT_DEFAULT = 20;
const THREADS_LIMIT_MAX = 50;
// Newest messages returned by GET /api/assistant/threads/:id.
const THREAD_DETAIL_MESSAGES = 200;
// Store ceiling for the history window of a turn.
const TURN_HISTORY_LIMIT = 50;

// Reads run during the turn; writes become proposals (F2).
const TURN_TOOL_KINDS: readonly AssistantToolKind[] = ["read", "write"];

// Same generic message the tool adapter uses: a store or reader failure
// never reaches the model with its own message.
const TOOL_FAILED_MESSAGE = "Tool failed";

const PROPOSAL_CONFLICT_MESSAGES: Record<string, string> = {
  proposal_expired: "The proposal expired",
  proposal_in_progress: "The proposal is in progress",
  proposal_not_pending: "The proposal is no longer pending",
  undo_stale: "The state changed since the proposal ran",
  undo_unavailable: "The proposal cannot be undone",
};

// Local abort handles only; the running message coordinates thread ownership.
// `stored` settles once the turn's answer write is done (stored, ignored or
// failed), before its credits settle and whatever the client reads.
interface ActiveTurn {
  controller: AbortController;
  stored: Promise<void>;
}
const activeTurns = new Map<string, ActiveTurn>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assistantJson(value: unknown, status = 200): Response {
  return Response.json(value, { headers: { "Cache-Control": "no-store" }, status });
}

function assistantError(status: number, code: string, error: string): Response {
  return assistantJson({ code, error }, status);
}

// The SDK stream response says `Cache-Control: no-cache`; assistant answers
// are private and must not be stored at all. The other SSE headers stay.
function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
}

// A UI message stream part that carries the model's first token: text or a
// tool call.
const FIRST_TOKEN_PART = /"type":"(?:text-delta|tool-input-start|tool-input-available)"/;
// Enough of the previous chunk to catch a part split across two chunks.
const FIRST_TOKEN_TAIL = 64;

// What reached the client of a turn's response body, decided once by the
// first of three facts: a first-token part was passed to the body
// ("delivered"), the body was cancelled before that ("cancelled"), or it
// closed without any ("ended").
type AssistantTurnDelivery = "cancelled" | "delivered" | "ended";

// Passes the turn's response body through and resolves `delivery` with
// what reached the client. Parts are pulled only on the client's reads
// (highWaterMark 0), so a part counts as passed when a read takes it, never
// while it waits queued for a client that then leaves. A body never read
// nor cancelled leaves `delivery` pending.
function watchDelivery(response: Response): { delivery: Promise<AssistantTurnDelivery>; response: Response } {
  const body = response.body;
  if (!body) return { delivery: Promise.resolve("ended"), response };
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let tail = "";
  let decided = false;
  let resolveDelivery!: (delivery: AssistantTurnDelivery) => void;
  const delivery = new Promise<AssistantTurnDelivery>((resolve) => {
    resolveDelivery = resolve;
  });
  const decide = (value: AssistantTurnDelivery) => {
    if (decided) return;
    decided = true;
    resolveDelivery(value);
  };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      let next: Awaited<ReturnType<typeof reader.read>>;
      try {
        next = await reader.read();
      } catch (error) {
        decide("ended");
        throw error;
      }
      if (next.done) {
        decide("ended");
        controller.close();
        return;
      }
      controller.enqueue(next.value);
      if (!decided) {
        const text = tail + decoder.decode(next.value, { stream: true });
        if (FIRST_TOKEN_PART.test(text)) decide("delivered");
        tail = text.slice(-FIRST_TOKEN_TAIL);
      }
    },
    cancel(reason) {
      decide("cancelled");
      return reader.cancel(reason);
    },
  }, { highWaterMark: 0 });
  return {
    delivery,
    response: new Response(stream, { headers: response.headers, status: response.status, statusText: response.statusText }),
  };
}

// The error_code of a refunded turn whose client left before the first
// token (the outcome codes and assistant_unavailable cover the rest).
export const ASSISTANT_TURN_CLIENT_CANCELLED = "client_cancelled";
// The refund code of a stopped turn that never reported usage.
export const ASSISTANT_TURN_STOPPED_REFUND = "assistant_turn_stopped";

// One more try after a failed settlement write (a transient database
// error); a second failure leaves the reservation to the sweeper.
async function settleWithRetry(settle: () => Promise<unknown>): Promise<void> {
  try {
    await settle();
  } catch {
    await settle();
  }
}

// Whether the provider reported any token of the turn.
function usageReported(usage: AssistantTurnUsage): boolean {
  return usage.inputTokens > 0 || usage.outputTokens > 0 || usage.totalTokens > 0;
}

// The state the turn's answer was stored with (a Stop recorded before the
// write turns any outcome into "stopped") and the usage stored with it: what
// the credits settle by, here and in the sweeper.
interface PersistedTurnAnswer {
  billing?: AssistantTurnBilling;
  status: "error" | "final" | "stopped";
  usage: AssistantMessageUsage | null;
}

// The usage stored with an answer: what the provider reported, or none.
function storedUsage(usage: AssistantTurnUsage): AssistantMessageUsage | null {
  return usageReported(usage) ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : null;
}

const NO_TURN_USAGE: AssistantTurnUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

// Settles a reserved turn (F4 contract §2, A39) by its persisted answer and,
// for a final one, the delivery. A final answer (pinar_ask included)
// consumes the reservation with the billing of the turn (without it, the
// endpoint's model and an unknown cost) unless its client left before the
// first token, which refunds it; an error refunds it right away. A stopped
// turn, whatever its outcome, consumes the usage stored with it and, without
// usage, refunds as a stop; the delivery does not count. A final never read
// nor cancelled stays reserved, and the sweeper settles it by the stored
// answer.
async function settleTurn(
  reservation: Extract<AssistantTurnReservation, { reserved: true }>,
  outcome: AssistantTurnOutcome,
  persisted: PersistedTurnAnswer,
  endpoint: AssistantEndpoint,
  delivery: Promise<AssistantTurnDelivery>,
): Promise<void> {
  if (persisted.status === "stopped" && persisted.usage === null) {
    await settleWithRetry(() => reservation.refund(ASSISTANT_TURN_STOPPED_REFUND));
    return;
  }
  if (outcome.kind === "error" && persisted.status === "error") {
    await settleWithRetry(() => reservation.refund(outcome.code));
    return;
  }
  if (persisted.status === "final" && (await delivery) === "cancelled") {
    await settleWithRetry(() => reservation.refund(ASSISTANT_TURN_CLIENT_CANCELLED));
    return;
  }
  const billing = persisted.billing;
  const usage = persisted.usage ?? billing?.usage ?? outcome.usage;
  const charge: AssistantTurnCharge = {
    costUsdMicros: billing ? billing.costUsdMicros : null,
    inputTokens: usage.inputTokens,
    model: billing?.model ?? endpoint.model,
    outputTokens: usage.outputTokens,
    resultJson: JSON.stringify(
      billing
        ? { costSource: billing.costSource, fallback: billing.fallback, link: billing.link }
        : { costSource: "none", fallback: false, link: 0 },
    ),
  };
  await settleWithRetry(() => reservation.consume(charge));
}

// Reads the request body without buffering more than maxBytes: once the
// limit is exceeded the read stops and null is returned (400 at the
// caller). null body (no content) reads as "".
async function readLimitedBody(request: Request, maxBytes: number): Promise<string | null> {
  const body = request.body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) return null;
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(combined);
}

export function isAssistantPath(pathname: string): boolean {
  return pathname === "/api/assistant" || pathname.startsWith("/api/assistant/");
}

// The defined "server cannot serve" answer. Used for any failure outside the
// stream, so no exception (store, status, endpoint, deps) crosses the
// boundary or reaches a log with its message.
export function assistantUnavailableResponse(): Response {
  return assistantError(503, "assistant_unavailable", "The assistant is unavailable");
}

export async function handleAssistantRequest(request: Request, deps: AssistantRequestDeps): Promise<Response | null> {
  if (!isAssistantPath(new URL(request.url).pathname)) return null;
  try {
    return await routeAssistantRequest(request, deps);
  } catch {
    // Swallowed on purpose: the original error may carry internals.
    return assistantUnavailableResponse();
  }
}

function routeAssistantRequest(request: Request, deps: AssistantRequestDeps): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const { method } = request;
  if (method === "GET" && pathname === "/api/assistant/status") return statusRoute(deps);
  if (method === "POST" && pathname === "/api/assistant/turn") return turnRoute(request, deps);
  if (method === "GET" && pathname === "/api/assistant/threads") return listThreadsRoute(url, deps);
  if (method === "GET" || method === "DELETE") {
    const threadId = threadIdFromPath(pathname);
    if (threadId !== null) return method === "GET" ? threadRoute(deps, threadId) : deleteThreadRoute(deps, threadId);
  }
  if (method === "GET") {
    const proposal = pathname.match(/^\/api\/assistant\/proposals\/([^/]*)$/);
    if (proposal) return readProposalRoute(deps, proposal[1]);
  }
  if (method === "POST") {
    const revision = pathname.match(/^\/api\/assistant\/proposals\/([^/]*)\/revise$/);
    if (revision) return reviseProposalRoute(request, deps, revision[1]);
    const stop = pathname.match(/^\/api\/assistant\/threads\/([^/]+)\/stop$/);
    if (stop) return stopRoute(request, deps, stop[1]);
    const proposal = proposalActionFromPath(pathname);
    if (proposal) return proposalRoute(deps, proposal.segment, proposal.action);
  }
  // Wrong method, an undecodable thread id, or an unknown sub-path inside
  // the assistant namespace. Thread- and proposal-shaped paths use their
  // defined 404 codes; everything else reports the generic validation code.
  const code = isThreadShapedPath(pathname)
    ? "thread_not_found"
    : PROPOSAL_PATH.test(pathname) ? "proposal_not_found" : "invalid_request";
  return Promise.resolve(assistantError(404, code, "Not found"));
}

const PROPOSAL_PATH = /^\/api\/assistant\/proposals\/([^/]*)\/(confirm|reject|undo)$/;

type ProposalAction = "confirm" | "reject" | "undo";

// The action and the raw (still encoded) id segment of
// /api/assistant/proposals/:id/:action, or null for another shape. The route
// runs the status gate first and only then decodes and checks the segment,
// so an undecodable id answers the same 403/503 as any other while the
// assistant is unavailable.
function proposalActionFromPath(pathname: string): { action: ProposalAction; segment: string } | null {
  const match = pathname.match(PROPOSAL_PATH);
  return match ? { action: match[2] as ProposalAction, segment: match[1] } : null;
}

// The decoded proposal id, or null when the segment does not decode or does
// not match ASSISTANT_PROPOSAL_ID_PATTERN.
function proposalIdFromSegment(segment: string): string | null {
  let id: string;
  try {
    id = decodeURIComponent(segment);
  } catch {
    return null;
  }
  return ASSISTANT_PROPOSAL_ID_PATTERN.test(id) ? id : null;
}

// The status gate shared by the turn and the proposal routes:
// requires_pro → 403, any other unavailable reason → 503.
async function unavailableResponse(deps: AssistantRequestDeps): Promise<Response | null> {
  const status = await deps.status();
  if (status.available) return null;
  if (status.reason === "requires_pro") {
    return assistantError(403, "assistant_requires_pro", "The assistant requires a Pro plan");
  }
  return assistantError(503, "assistant_unavailable", "The assistant is unavailable");
}

async function readProposalRoute(deps: AssistantRequestDeps, segment: string): Promise<Response> {
  const unavailable = await unavailableResponse(deps);
  if (unavailable) return unavailable;
  const id = proposalIdFromSegment(segment);
  const record = id ? await deps.store.getProposal(id) : null;
  if (!record) return assistantError(404, "proposal_not_found", "Proposal not found");
  return assistantJson({ proposal: await publicProposalProgress(record, deps.store, (deps.now ?? (() => new Date()))()) });
}

async function reviseProposalRoute(request: Request, deps: AssistantRequestDeps, segment: string): Promise<Response> {
  const unavailable = await unavailableResponse(deps);
  if (unavailable) return unavailable;
  const id = proposalIdFromSegment(segment);
  if (!id) return assistantError(404, "proposal_not_found", "Proposal not found");
  const raw = await readLimitedBody(request, 40_000);
  let body: unknown;
  try { body = raw === null ? null : JSON.parse(raw); } catch { body = null; }
  if (!isRecord(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, "removedItemKeys")) return assistantError(400, "invalid_request", "Invalid request body");
  const now = deps.now ?? (() => new Date());
  const result = await reviseProposal({ id, removedItemKeys: body.removedItemKeys, now, reader: deps.reader, store: deps.store });
  if (result.kind === "not_found") return assistantError(404, "proposal_not_found", "Proposal not found");
  if (result.kind === "invalid") return assistantError(400, "invalid_request", "Invalid selection");
  if (result.kind === "conflict") return assistantError(409, result.code, PROPOSAL_CONFLICT_MESSAGES[result.code] ?? "Conflict");
  return assistantJson({ proposal: publicProposal(result.proposal, now()) });
}

async function proposalRoute(deps: AssistantRequestDeps, segment: string, action: ProposalAction): Promise<Response> {
  const now = deps.now ?? (() => new Date());
  // Gate → id: the status answer comes first, whatever the id segment.
  const unavailable = await unavailableResponse(deps);
  if (unavailable) return unavailable;
  const id = proposalIdFromSegment(segment);
  if (id === null) {
    return assistantError(404, "proposal_not_found", "Proposal not found");
  }
  const result = action === "confirm"
    ? await confirmProposal({ host: deps.writeHost, id, now, reader: deps.reader, store: deps.store, writer: deps.proposalWriter })
    : action === "reject"
      ? await rejectProposal({ id, now, store: deps.store })
      : await undoProposal({ host: deps.writeHost, id, now, reader: deps.reader, store: deps.store, writer: deps.proposalWriter });
  if (result.kind === "not_found") return assistantError(404, "proposal_not_found", "Proposal not found");
  if (result.kind === "conflict") {
    return assistantError(409, result.code, PROPOSAL_CONFLICT_MESSAGES[result.code] ?? "Conflict");
  }
  return assistantJson({ proposal: publicProposal(result.proposal, now()) });
}

function isThreadShapedPath(pathname: string): boolean {
  return /^\/api\/assistant\/threads\/[^/]*$/.test(pathname);
}

// The path segment of /api/assistant/threads/:id, or null when the path has
// another shape or the segment is empty (decode failures keep null so the
// caller 404s).
function threadIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/api\/assistant\/threads\/([^/]*)$/);
  if (!match || match[1] === "") return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

async function stopRoute(request: Request, deps: AssistantRequestDeps, segment: string): Promise<Response> {
  let id: string;
  try { id = decodeURIComponent(segment); } catch { return assistantError(404, "thread_not_found", "Thread not found"); }
  if (!ASSISTANT_THREAD_ID_PATTERN.test(id) || !(await deps.store.getThread(id))) return assistantError(404, "thread_not_found", "Thread not found");
  const raw = await readLimitedBody(request, TURN_BODY_MAX_BYTES);
  let body: unknown;
  try { body = raw === null ? null : JSON.parse(raw); } catch { body = null; }
  if (!isRecord(body) || typeof body.turnId !== "string" || !ASSISTANT_MESSAGE_ID_PATTERN.test(body.turnId)) return assistantError(400, "invalid_request", "Invalid request body");
  const stopped = await deps.store.requestTurnStop(id, body.turnId, (deps.now ?? (() => new Date()))().toISOString());
  if (stopped) {
    // A turn of this instance answers once its partial is written; the
    // credits and the SSE delivery go on without the Stop.
    const active = activeTurns.get(body.turnId);
    active?.controller.abort();
    if (active) await active.stored;
  }
  return assistantJson({ stopped });
}

async function statusRoute(deps: AssistantRequestDeps): Promise<Response> {
  const status = await deps.status();
  return assistantJson({
    available: status.available,
    reason: status.reason,
    surface: deps.surface,
  });
}

async function listThreadsRoute(url: URL, deps: AssistantRequestDeps): Promise<Response> {
  const page = parseThreadsPagination(url);
  if (!page) return assistantError(400, "invalid_request", "Invalid pagination");
  const threads = await deps.store.listThreads(page);
  return assistantJson({ threads });
}

// limit: 1..50 (default 20); offset: integer ≥ 0. Missing params use the
// defaults; anything else (NaN, out of range, non-integer) is invalid.
function parseThreadsPagination(url: URL): { limit: number; offset: number } | null {
  const limitParam = url.searchParams.get("limit");
  const offsetParam = url.searchParams.get("offset");
  const limit = limitParam === null ? THREADS_LIMIT_DEFAULT : Number(limitParam);
  const offset = offsetParam === null ? 0 : Number(offsetParam);
  if (!Number.isInteger(limit) || limit < TURN_TEXT_MIN || limit > THREADS_LIMIT_MAX) return null;
  if (!Number.isInteger(offset) || offset < 0) return null;
  return { limit, offset };
}

async function threadRoute(deps: AssistantRequestDeps, id: string): Promise<Response> {
  if (!ASSISTANT_THREAD_ID_PATTERN.test(id)) {
    return assistantError(404, "thread_not_found", "Thread not found");
  }
  const thread = await deps.store.getThread(id);
  if (!thread) return assistantError(404, "thread_not_found", "Thread not found");
  // A running turn's row is listed too, after the rest: it was claimed
  // before its question was stored, and the client shows it as still
  // answering (and polls) until it is final, error or stopped.
  const listed = await deps.store.listMessages(id, { includeRunning: true, limit: THREAD_DETAIL_MESSAGES });
  const messages = [
    ...listed.filter((message) => message.status !== "running"),
    ...listed.filter((message) => message.status === "running"),
  ].map((message) => {
    // askTextFallback is internal to the server's history builder: the
    // client sees the same message shape as before the flag existed.
    const { askTextFallback: _askTextFallback, ...copy } = message;
    // PIN-126: a claim notice is exposed as its own optional field. The
    // stored code never reaches the browser as an error code, and the row
    // stays a normal final answer with its text intact.
    if (message.errorCode === ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED) {
      return { ...copy, errorCode: null, notice: ASSISTANT_PROPOSAL_CLAIM_NOTICE };
    }
    return copy;
  });
  const now = (deps.now ?? (() => new Date()))();
  // A proposal stuck in a step whose effect committed is resolved first (#161).
  const records = await recoverProposals({ now, reader: deps.reader, records: await deps.store.listProposals(id), store: deps.store });
  const proposals = records.map((record) => publicProposal(record, now));
  return assistantJson({ messages, proposals, thread });
}

async function deleteThreadRoute(deps: AssistantRequestDeps, id: string): Promise<Response> {
  if (!ASSISTANT_THREAD_ID_PATTERN.test(id)) {
    return assistantError(404, "thread_not_found", "Thread not found");
  }
  const deleted = await deps.store.deleteThread(id);
  return deleted ? assistantJson({ ok: true }) : assistantError(404, "thread_not_found", "Thread not found");
}

// The turn's budget ran out before the stream started (the Skia's 504,
// ZOM-184): the typed terminal's code and phase as a JSON body.
export function assistantTurnTimeoutResponse(): Response {
  const terminal = JSON.parse(encodeAssistantTurnTerminal({ code: "ASSISTANT_TURN_TIMEOUT", phase: "turn", retryable: true })) as Record<string, unknown>;
  return assistantJson({ ...terminal, error: "The assistant took too long to answer" }, 504);
}

async function turnRoute(request: Request, deps: AssistantRequestDeps): Promise<Response> {
  // The turn's budget starts now; the stream takes it over, and every
  // answer before it disposes of it.
  const budget = createAssistantTurnBudget(deps.clock);
  let handedOver = false;
  try {
    const response = await budgetedTurnRoute(request, deps, budget, () => {
      handedOver = true;
    });
    return response;
  } catch (error) {
    if (error instanceof AssistantTurnTimeoutError) return assistantTurnTimeoutResponse();
    throw error;
  } finally {
    if (!handedOver) budget.dispose();
  }
}

async function budgetedTurnRoute(
  request: Request,
  deps: AssistantRequestDeps,
  budget: AssistantTurnBudget,
  handOver: () => void,
): Promise<Response> {
  const now = deps.now ?? (() => new Date());
  const stamp = () => now().toISOString();
  const within = <T>(work: () => Promise<T>, onLate?: (value: T) => void) => withinAssistantTurnBudget(budget, work, onLate);
  const settled = <T>(work: () => Promise<T>) => afterAssistantTurnWrite(budget, work);

  // 1. Unavailable status: requires_pro → 403, the rest → 503.
  const unavailable = await within(() => unavailableResponse(deps));
  if (unavailable) return unavailable;

  // 2. Body validation: 64 KB ceiling (read with the limit), an object with
  //    a trimmed text of 1..8,000 characters, and a threadId (when present)
  //    that matches ASSISTANT_THREAD_ID_PATTERN.
  const raw = await within(() => readLimitedBody(request, TURN_BODY_MAX_BYTES));
  if (raw === null) return assistantError(400, "invalid_request", "Request body too large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return assistantError(400, "invalid_request", "Invalid request body");
  }
  if (!isRecord(parsed)) return assistantError(400, "invalid_request", "Invalid request body");
  const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
  if (text.length < TURN_TEXT_MIN || text.length > TURN_TEXT_MAX) {
    return assistantError(400, "invalid_request", "Invalid request body");
  }
  let threadId: string | null = null;
  if (parsed.threadId !== undefined) {
    if (typeof parsed.threadId !== "string" || !ASSISTANT_THREAD_ID_PATTERN.test(parsed.threadId)) {
      return assistantError(400, "invalid_request", "Invalid request body");
    }
    threadId = parsed.threadId;
  }
  const rateLimitTurn = deps.rateLimitTurn;
  if (rateLimitTurn && !(await within(() => rateLimitTurn()))) {
    return assistantError(429, "assistant_rate_limited", "Too many questions in a short time");
  }

  // 4. Existing threads must exist; new threads get a fresh id and a title
  //    derived from the question.
  let thread: AssistantThread;
  if (threadId) {
    const id = threadId;
    const existing = await within(() => deps.store.getThread(id));
    if (!existing) return assistantError(404, "thread_not_found", "Thread not found");
    thread = existing;
  } else {
    thread = await settled(() => deps.store.createThread({
      id: newAssistantThreadId(),
      now: stamp(),
      title: assistantThreadTitle(text),
    }));
  }

  // The running message is the durable, atomic thread lock.
  const assistantMessageId = newAssistantMessageId();
  const runningMessage: AssistantMessage = { ask: null, createdAt: stamp(), errorCode: null, id: assistantMessageId, role: "assistant", status: "running", text: "", threadId: thread.id };
  const stopController = new AbortController();
  // The request's abort is a Stop: while the turn has not settled, it is
  // recorded durably too, the barrier that refuses this turn's proposals.
  let outcomeSettled = false;
  const onRequestAbort = () => {
    if (!outcomeSettled) void deps.store.requestTurnStop(thread.id, assistantMessageId, stamp()).catch(() => {});
    stopController.abort(request.signal.reason);
  };
  request.signal.addEventListener("abort", onRequestAbort, { once: true });
  if (request.signal.aborted) onRequestAbort();
  const checkStop = async () => {
    if (await deps.store.isTurnStopRequested(thread.id, assistantMessageId)) stopController.abort();
  };
  let streamed = false;
  const releaseThread = () => {
    activeTurns.delete(assistantMessageId);
    request.signal.removeEventListener("abort", onRequestAbort);
  };
  // The credits held for this turn, released once by whoever settles it.
  let reservation: Extract<AssistantTurnReservation, { reserved: true }> | null = null;

  try {
    if (!(await settled(() => deps.store.startTurn(runningMessage)))) {
      return assistantError(409, "turn_in_progress", "A turn is already in progress for this thread");
    }
    // 6. The user message is persisted before the model, then the history
    //    (final messages, the new question included, plus each assistant
    //    message's proposal notes) is cut to the turn window.
    //    The write does not race the budget: the thread stays held until
    //    it settles (another turn of the thread gets the 409), and only
    //    then a spent budget answers 504 and frees it, so the question
    //    never lands after a later turn read the history or stamped the
    //    thread's updatedAt.
    await settled(() => deps.store.appendMessage({
      ask: null,
      createdAt: stamp(),
      errorCode: null,
      id: newAssistantMessageId(),
      role: "user",
      status: "final",
      text,
      threadId: thread.id,
    }));
    const recent = await within(() => deps.store.listMessages(thread.id, { limit: TURN_HISTORY_LIMIT }));
    const historyAt = now();
    const notesByMessage = new Map<string, string[]>();
    const proposalRecords = await within(async () =>
      recoverProposals({ now: historyAt, reader: deps.reader, records: await deps.store.listProposals(thread.id), store: deps.store }));
    for (const record of proposalRecords) {
      const notes = notesByMessage.get(record.messageId) ?? [];
      notes.push(proposalHistoryNote(record, historyAt));
      notesByMessage.set(record.messageId, notes);
    }
    // A final or stopped message enters with its text (a stopped one with
    // the partial the user saw), a final card as a tool-call pair (a turn
    // that answered and asked stores the answer as its text), and its
    // proposals' notes; one that failed after proposing still carries the
    // notes; without them it stays out. Only `final` rows replay a card: a
    // stopped row keeps the text the person actually saw.
    const history: AssistantHistoryEntry[] = recent.flatMap((message): AssistantHistoryEntry[] => {
      const notes = message.role === "assistant" ? notesByMessage.get(message.id) ?? [] : [];
      const answered = message.status === "final" || (message.status === "stopped" && message.text !== "");
      if (!answered && notes.length === 0) return [];
      if (message.role === "user") return [{ role: "user" as const, text: message.text }];
      // A valid stored card wins outright: replay the answer text exactly as
      // stored (even when it is the old marker or quotes it) plus the real
      // card's pair. The exact-row repair and its text suppression apply only
      // when there is no valid stored card.
      const storedCard = message.status === "final" ? message.ask : null;
      // A legacy card that normalizes below the schema's minimum is not
      // replayed off-schema. Validation happens here and again at the
      // tool-call boundary in turn.ts. Such an invalid card counts as absent
      // for the repair: a valid exact marker row may still supply the card.
      const validCard = storedCard ? assistantAskFrom(storedCard) : null;
      // A contaminated row whose whole text is exactly the old marker is
      // repaired to the card it described. Every other text — a quote of
      // the marker, trailing prose, invalid JSON, a stopped row — stays text.
      const markerAsk = !validCard && message.status === "final" ? assistantAskFromMarkerRow(message.text) : null;
      const ask = validCard ?? markerAsk;
      const fallback = ask ? ask.questions.map((entry) => entry.question).join("\n") : null;
      // An ask-only turn stores the joined questions and an exactly repaired
      // marker row stores the marker itself: neither is an answer. A real
      // card keeps its stored text, so a quote of the old marker survives.
      // A recorded flag decides: true is the synthesized fallback, false is
      // model text even when it equals the questions. Legacy rows fall back
      // to today's equality comparison. The flag only applies when this
      // replay selected a valid final stored card: a stopped row drops its
      // card, so its text is what the person saw and is always kept.
      const fallbackText = validCard
        ? message.askTextFallback ?? (message.text === fallback)
        : message.text === fallback;
      const answer = answered && !markerAsk && !fallbackText ? message.text : "";
      const text = [answer, ...notes].filter((part) => part !== "").join("\n");
      return [{ id: message.id, role: message.role, text, ...(ask ? { ask } : {}) }];
    });

    // 7. Endpoint, model and tools; the streamed response goes back to the
    //    client right away.
    const requestId = randomUUID();
    const conversationId = thread.id;
    const endpoint = await within(() => deps.endpoint());
    if (!endpoint) {
      releaseThread();
      return assistantError(503, "assistant_unavailable", "The assistant is unavailable");
    }
    const meterTurn = deps.meterTurn;
    if (meterTurn) {
      // A reservation that arrives after the budget ran out is refunded.
      const reserved = await within(
        () => meterTurn({ messageId: assistantMessageId, threadId: thread.id }),
        (late) => {
          if (late.reserved) void late.refund("ASSISTANT_TURN_TIMEOUT").catch(() => {});
        },
      );
      if (!reserved.reserved) {
        releaseThread();
        if ("inProgress" in reserved) {
          return assistantError(409, "assistant_turn_in_progress", "This turn is already running");
        }
        return assistantJson({
          aiCredits: reserved.aiCredits,
          code: "insufficient_ai_credits",
          creditsRequired: reserved.creditsRequired,
          error: "Not enough AI credits",
        }, 402);
      }
      reservation = reserved;
    }
    const model = deps.model
      ? deps.model(endpoint, { conversationId, requestId, turnBudget: budget })
      : assistantLanguageModel(endpoint, { conversationId, fetch: deps.fetch, requestId });
    // The turn's proposal sink: prepare over the state reader, store the
    // full record under this turn's assistant message, stream it as a
    // data-proposal part. A store or reader failure is a generic tool
    // error, never logged.
    const proposalSink = (emit: AssistantStreamEmit): AssistantProposalSink => ({
      async propose(tool, args) {
        try {
          await checkStop();
          stopController.signal.throwIfAborted();
          const prepared = await prepareProposal({ args, reader: deps.reader, tool });
          if (!prepared.ok) return { problems: prepared.problems, status: "invalid_arguments" };
          const at = now();
          const record: AssistantProposalRecord = {
            args,
            createdAt: at.toISOString(),
            display: prepared.prepared.display,
            errorCode: null,
            executedAt: null,
            expiresAt: new Date(at.getTime() + ASSISTANT_PROPOSAL_TTL_MS).toISOString(),
            fingerprint: prepared.prepared.fingerprint,
            id: newAssistantProposalId(),
            messageId: assistantMessageId,
            result: null,
            risk: prepared.prepared.risk,
            status: "proposed",
            summary: prepared.prepared.summary,
            threadId: thread.id,
            tool,
            undo: null,
            undoExpiresAt: null,
            updatedAt: at.toISOString(),
          };
          await checkStop();
          stopController.signal.throwIfAborted();
          await deps.store.createProposal(record);
          emit({ data: publicProposal(record, at), type: "data-proposal" });
          return { status: "awaiting_confirmation", summary: record.summary };
        } catch {
          return { message: TOOL_FAILED_MESSAGE, status: "error" };
        }
      },
    });
    const turnPinSearch = deps.pinSearch;
    const codeMode = deps.codeMode === true;
    const codeModeCatalog = codeMode
      ? assistantCodeModeCatalog({
        kinds: TURN_TOOL_KINDS,
        ...(turnPinSearch ? { pinSearch: turnPinSearch } : {}),
        surface: deps.surface,
      })
      : null;
    // PIN-126: the live notice is published from the durable final row, not
    // from the model's settlement. The stream holds its last part until this
    // is resolved, so a Stop accepted during the append, a failed write or
    // a row that ended other than `final` leaves no notice on the SSE.
    const durableNotice = Promise.withResolvers<AssistantProposalClaimNotice | undefined>();
    // The stream takes the budget over: what is left of it caps the
    // attempt, and the outcome's end disposes of it.
    const { outcome, response } = runAssistantTurn({
      abortSignal: stopController.signal,
      durableNotice: durableNotice.promise,
      isStopRequested: () => deps.store.isTurnStopRequested(thread.id, assistantMessageId),
      turnId: assistantMessageId,
      budget,
      history: buildTurnWindow(history),
      model,
      providerOptions: assistantProviderOptions(endpoint),
      ...(deps.surface === "cloud" ? { source: "pinar" as const } : {}),
      system: assistantSystemPrompt(codeMode, codeModeCatalog?.declarations ?? ""),
      thread: { id: thread.id, title: thread.title },
      tools: (emit) =>
        buildAssistantToolSet({
          codeMode,
          emit,
          host: deps.toolHost,
          kinds: TURN_TOOL_KINDS,
          ...(turnPinSearch ? { pinSearch: turnPinSearch } : {}),
          proposals: proposalSink(emit),
          surface: deps.surface,
        }),
    });

    // 8. The assistant answer is persisted when the outcome settles (final
    //    text or the error code) and the thread is released; then the
    //    credits are settled, once the delivery is known too (settleTurn).
    //    A persistence or settlement failure is swallowed; nothing is
    //    logged, so no provider content can leak (a reservation left open is
    //    settled by the sweeper from the stored answer).
    streamed = true;
    handOver();
    const turnReservation = reservation;
    reservation = null;
    const watched = turnReservation ? watchDelivery(response) : null;
    const stored = outcome.then(async (result) => {
      outcomeSettled = true;
      // What settles the credits if this run's settlement fails (the
      // sweeper): the reported usage of an answer, none for an error. The
      // write also carries what the row holds if a Stop recorded before it
      // keeps it "stopped": the answer itself, or for an error the text
      // streamed and the usage reported before it failed.
      const answer: AssistantTurnStopSnapshot | null = result.kind === "error"
        ? null
        : { text: result.text, usage: result.usage, ...(result.billing ? { billing: result.billing } : {}) };
      const ifStopped = answer ?? (result.kind === "error" ? result.stopSnapshot : undefined) ?? { text: "", usage: NO_TURN_USAGE };
      const usage = answer ? storedUsage(answer.usage) : null;
      const stoppedUsage = storedUsage(ifStopped.usage);
      // false: the row was no longer running (taken over, or closed by the
      // sweeper), so this answer was ignored.
      let written = true;
      try {
        written = await deps.store.appendMessage({
          // The provenance lives inside ask_json beside the card, never in
          // the card object the client receives.
          ask: result.kind === "final" && result.ask
            ? { ...result.ask, fallbackText: result.askTextFallback === true }
            : null,
          createdAt: stamp(),
          errorCode: result.kind === "error"
            ? result.code
            : result.kind === "final" && result.notice !== undefined
              ? ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED
              : null,
          id: assistantMessageId,
          role: "assistant",
          status: result.kind,
          text: result.kind !== "error" ? result.text : "",
          stopped: { text: ifStopped.text, usage: stoppedUsage },
          threadId: thread.id,
          usage,
        });
      } catch {
        // A failed answer write must not leave an active durable lock.
        await deps.store.discardTurn(thread.id, assistantMessageId).catch(() => {});
      }
      // PIN-126: publish the live notice only from the row actually stored
      // as final with the claim code. A Stop accepted during the append
      // keeps the row "stopped", a failed write leaves no row, and neither
      // may put a notice on the SSE. Read before releaseThread so no later
      // turn can change the row underneath us.
      let storedNotice: AssistantProposalClaimNotice | undefined;
      if (written && result.kind === "final" && result.notice !== undefined) {
        try {
          const [row] = await deps.store.listMessages(thread.id, { limit: 1 });
          if (row?.id === assistantMessageId && row.status === "final"
            && row.errorCode === ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED) {
            storedNotice = result.notice;
          }
        } catch {
          // An unreadable row is not proof of a durable notice.
        }
      }
      durableNotice.resolve(storedNotice);
      // A Stop recorded before the write made the store keep the answer
      // "stopped" (a Stop only lands on a running turn, never after it).
      const stopRecorded = written && result.kind !== "stopped"
        && await deps.store.isTurnStopRequested(thread.id, assistantMessageId).catch(() => false);
      // An ignored answer settles nothing: the row that stands (the
      // sweeper's, or the takeover's) decides the credits in the sweeper.
      const persisted: PersistedTurnAnswer | null = !written
        ? null
        : stopRecorded
          ? { ...(ifStopped.billing ? { billing: ifStopped.billing } : {}), status: "stopped", usage: stoppedUsage }
          : { ...(answer?.billing ? { billing: answer.billing } : {}), status: result.kind, usage };
      // The turn is over once its answer is stored: the thread is free
      // again while the credits may still wait for the delivery.
      releaseThread();
      return { persisted, result };
    });
    const settlement = stored
      .then(async ({ persisted, result }) => {
        if (turnReservation && persisted) await settleTurn(turnReservation, result, persisted, endpoint, watched!.delivery);
      })
      .catch(() => {})
      .finally(() => {
        budget.dispose();
        releaseThread();
      });
    // The answer's write and the settlement outlive the response when the
    // client leaves: the runtime must not drop them (#160).
    deps.waitUntil?.(settlement);

    activeTurns.set(assistantMessageId, { controller: stopController, stored: stored.then(() => {}, () => {}) });
    return withNoStore(watched ? watched.response : response);
  } catch (error) {
    releaseThread();

    // The budget ran out before the stream: the credits go back with the
    // timeout's code, and the route answers 504.
    if (error instanceof AssistantTurnTimeoutError) {
      if (reservation) await reservation.refund("ASSISTANT_TURN_TIMEOUT").catch(() => {});
      throw error;
    }
    // A failure after the reservation and before the turn took it over
    // gives the credits back.
    if (reservation) await reservation.refund("assistant_unavailable").catch(() => {});
    // Store or endpoint failures surface with the defined unavailable code;
    // the original error (which may carry internals) never crosses the
    // boundary.
    return assistantUnavailableResponse();
  } finally {
    if (!streamed) {
      await deps.store.discardTurn(thread.id, assistantMessageId).catch(() => {});
      releaseThread();
    }
  }
}
