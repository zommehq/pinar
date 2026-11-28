// HTTP client for the assistant contract (sections 1 and 2 of
// ai-assistant-f1-contract.md; proposals and asks from sections 1.2, 1.6 and
// 3 of ai-assistant-f2-contract.md). No React here. Local types mirror the
// store contract; the server routes arrive in a parallel slice, so every
// read degrades to null (hidden/empty UI) instead of throwing on non-2xx
// answers, while genuine network failures reject. The proposal actions never
// reject: they resolve to `{ ok: false, code }`.
import { isRecord, readResponseRecord } from "@/lib/api-data";
import type { TextUIPart, UIMessage } from "ai";

export type AssistantReason = "disabled" | "not_configured" | "requires_pro" | null;

export interface AssistantStatus {
  available: boolean;
  reason: AssistantReason;
  surface: "cloud" | "local";
}

export interface AssistantThread {
  createdAt: string;
  id: string;
  title: string;
  updatedAt: string;
}

export type AssistantRole = "assistant" | "user";
/** `running`: a turn still answering, listed last by the thread detail. */
export type AssistantMessageStatus = "error" | "final" | "running" | "stopped";

export interface AssistantAskOption { label: string; description?: string; recommended?: boolean }
export interface AssistantAskQuestion { question: string; multiSelect: boolean; options: AssistantAskOption[] }
export interface AssistantAsk {
  questions: AssistantAskQuestion[];
  // Stored rows only: where the row's text came from. Never sent to clients
  // and never set on a card built from tool input.
  fallbackText?: boolean;
}

export interface AssistantMessage {
  ask: AssistantAsk | null;
  createdAt: string;
  errorCode: string | null;
  id: string;
  /** PIN-126: a final answer that claimed a proposal without creating one. */
  notice?: "proposal-claim-unverified";
  role: AssistantRole;
  status: AssistantMessageStatus;
  text: string;
  threadId: string;
}

export const ASSISTANT_PROPOSAL_ACTIONS = [
  "create_project",
  "rename_project",
  "reorder_projects",
  "delete_project",
  "create_collection",
  "rename_collection",
  "reorder_collections",
  "delete_collection",
  "delete_collections",
  "move_session",
  "move_sessions",
  "reorder_sessions",
  "create_session",
  "update_session",
  "delete_session",
  "create_batch",
  "rename_batch",
  "finish_batch",
  "delete_batch",
  "create_pin",
  "edit_pin_note",
  "delete_pin",
  "conclude_pin",
  "reopen_pin",
  "add_pin_comment",
  "edit_pin_comment",
  "delete_pin_comment",
  "publish_share",
  "revoke_share",
  "update_preferences",
] as const;

/** The MCP tool name without `pinar.`; the card text is `assistant.proposal.<action>`. */
export type AssistantProposalAction = (typeof ASSISTANT_PROPOSAL_ACTIONS)[number];

/**
 * The preferences an `update_preferences` proposal may change, in the order
 * the card lists them. Each changed key has the params `<key>.from` and
 * `<key>.to`: "on"/"off" for a switch, "" for no value, the collection's name
 * for the capture destination, the value itself otherwise.
 */
export const ASSISTANT_PREFERENCE_KEYS = [
  "autoCaptureDestination",
  "captureDestination",
  "componentTarget",
  "copyOnFinishBatch",
  "copyViewerContent",
  "handoffMode",
  "includeScreenshot",
  "includeViewer",
  "language",
  "voicePostProcessing",
] as const;
export type AssistantPreferenceKey = (typeof ASSISTANT_PREFERENCE_KEYS)[number];

/** The `kind` param of the share actions, translated by `assistant.resource.<kind>`. */
export const ASSISTANT_RESOURCE_TYPES = ["batch", "collection", "project", "session"] as const;
export type AssistantResourceType = (typeof ASSISTANT_RESOURCE_TYPES)[number];

export type AssistantProposalStatus =
  | "proposed"
  | "executing"
  | "executed"
  | "failed"
  | "rejected"
  | "expired"
  | "undoing"
  | "undone";

export type AssistantProposalErrorCode =
  | "proposal_stale"
  | "proposal_failed"
  | "proposal_unknown_outcome"
  | "undo_stale"
  | "undo_failed";

export type AssistantProposalRisk = "reversible" | "irreversible" | "external";

export interface AssistantProposalDisplay {
  action: AssistantProposalAction;
  params: Record<string, string | number>;
}

/** The two homogeneous assistant batches (contract: the family of the batch DTO). */
export type AssistantBatchFamily = "move_sessions" | "delete_collections";

export type AssistantBatchItemStatus = "pending" | "succeeded" | "failed" | "skipped" | "unknown";

export type AssistantBatchReason = "refused" | "not_attempted" | "unknown_outcome" | "rolled_back";

/** One authorized target; `itemKey` is an opaque stable identity, never an index. */
export interface AssistantBatchItem {
  itemKey: string;
  label: string;
  reason?: AssistantBatchReason;
  status: AssistantBatchItemStatus;
}

/** The persisted per-item progress of a batch, as the server projects it. */
export interface AssistantProposalBatch {
  atomicity: "per_item";
  counts: { failed: number; skipped: number; succeeded: number; unknown: number };
  exceptions: Array<{ count: number; reason: AssistantBatchReason }>;
  family: AssistantBatchFamily;
  items: AssistantBatchItem[];
  total: number;
}

/** What crosses HTTP and the stream: never args, fingerprint, undo or result. */
export interface AssistantPublicProposal {
  /** Absent on legacy records (no persisted preview) and on non-batch actions. */
  batch?: AssistantProposalBatch;
  createdAt: string;
  display: AssistantProposalDisplay;
  errorCode: AssistantProposalErrorCode | null;
  executedAt: string | null;
  expiresAt: string;
  id: string;
  messageId: string;
  risk: AssistantProposalRisk;
  /** The validated public id of the revision child that replaced this proposed parent. */
  supersededBy?: string;
  status: AssistantProposalStatus;
  threadId: string;
  tool: string;
  undoExpiresAt: string | null;
}

/**
 * The assistant metadata the panel uses: a stored error message carries
 * `errorCode` (the AssistantErrorCode from the stream); a stored stopped
 * answer carries `stopped`, which shows the interrupted mark.
 */
export interface AssistantMessageMetadata {
  errorCode?: string;
  /** PIN-126: the claim notice, live (stream metadata) or restored (API). */
  notice?: "proposal-claim-unverified";
  stopped?: boolean;
}

export interface AssistantUIMessage extends UIMessage {
  metadata?: AssistantMessageMetadata | null;
}

export type AssistantErrorKey =
  | "assistant.errorIncomplete"
  | "assistant.errorFailed"
  | "assistant.errorNetwork"
  | "assistant.errorNoCredits"
  | "assistant.errorRateLimited"
  | "assistant.errorTimeout"
  | "assistant.errorTurnInProgress"
  | "assistant.requiresPro";

function isAssistantThread(value: unknown): value is AssistantThread {
  return isRecord(value)
    && typeof value.createdAt === "string"
    && typeof value.id === "string"
    && typeof value.title === "string"
    && typeof value.updatedAt === "string";
}

const ASK_QUESTION_MAX = 300;
const ASK_OPTIONS_MIN = 2;
const ASK_OPTIONS_MAX = 6;
const ASK_LABEL_MAX = 80;
const ASK_DESCRIPTION_MAX = 160;

function askString(value: unknown, max: number): boolean {
  return typeof value === "string" && value.length >= 1 && value.length <= max;
}

function askOption(value: unknown): AssistantAskOption | null {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "label" && key !== "description" && key !== "recommended")) return null;
  if (!askString(value.label, ASK_LABEL_MAX)) return null;
  if (value.description !== undefined && !askString(value.description, ASK_DESCRIPTION_MAX)) return null;
  if (value.recommended !== undefined && typeof value.recommended !== "boolean") return null;
  const option: AssistantAskOption = { label: value.label as string };
  if (value.description !== undefined) option.description = value.description as string;
  if (value.recommended !== undefined) option.recommended = value.recommended as boolean;
  return option;
}

/** The card read from a stored row, with its text provenance when recorded. */
export interface StoredAssistantAskRecord {
  ask: AssistantAsk | null;
  // Absent on rows written before the provenance flag existed.
  fallbackText?: boolean;
}

function readAssistantAsk(
  value: unknown,
  source: "tool" | "stored" | "canonical",
  provenance?: { fallbackText?: boolean },
): AssistantAsk | null {
  if (!isRecord(value)) return null;
  // Only a stored row may carry the text-provenance flag next to its card.
  const isProvenanceKey = (key: string): boolean =>
    source === "stored" && key === "fallbackText" && typeof value[key] === "boolean";
  const ownKeys = Object.keys(value).filter((key) => !isProvenanceKey(key));
  const captureProvenance = (): void => {
    if (provenance && isProvenanceKey("fallbackText")) provenance.fallbackText = value.fallbackText as boolean;
  };
  if ("questions" in value) {
    if (ownKeys.some((key) => key !== "questions")) return null;
    if (!Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > 5) return null;
    const questions: AssistantAskQuestion[] = [];
    for (const raw of value.questions) {
      if (!isRecord(raw) || Object.keys(raw).some((key) => key !== "question" && key !== "multiSelect" && key !== "options")) return null;
      if (!askString(raw.question, ASK_QUESTION_MAX)) return null;
      if (typeof raw.multiSelect !== "boolean" && (source !== "tool" || raw.multiSelect !== undefined)) return null;
      if (!Array.isArray(raw.options) || raw.options.length === 0 || raw.options.length > ASK_OPTIONS_MAX) return null;
      // Only a previously normalized legacy ask can have one option.
      if (raw.options.length === 1 && (
        source !== "canonical" || value.questions.length !== 1 || raw.multiSelect !== false
        || !isRecord(raw.options[0]) || Object.keys(raw.options[0]).some((key) => key !== "label")
      )) return null;
      const options = Array.from(raw.options, askOption);
      if (options.some((option) => option === null)) return null;
      const valid = options as AssistantAskOption[];
      if (new Set(valid.map((option) => option.label)).size !== valid.length) return null;
      if (valid.filter((option) => option.recommended === true).length > 1) return null;
      questions.push({ question: raw.question as string, multiSelect: raw.multiSelect === true, options: valid });
    }
    captureProvenance();
    return { questions };
  }
  // Stored legacy rows stay readable. Their shape is the old tool input.
  if (ownKeys.some((key) => key !== "question" && key !== "options")) return null;
  if (!askString(value.question, ASK_QUESTION_MAX) || !Array.isArray(value.options)) return null;
  if (value.options.length < ASK_OPTIONS_MIN || value.options.length > ASK_OPTIONS_MAX) return null;
  if (!Array.from(value.options).every((label) => askString(label, ASK_LABEL_MAX))) return null;
  const labels = [...new Set(value.options as string[])];
  captureProvenance();
  return { questions: [{ question: value.question as string, multiSelect: false, options: labels.map((label) => ({ label })) }] };
}

/** Normalize tool input, whose schema permits omitting multiSelect. */
export function normalizeAssistantAsk(value: unknown): AssistantAsk | null {
  return readAssistantAsk(value, "tool");
}

/** True only for a valid v2 object with explicit multiSelect and at least two options. */
export function isAssistantAsk(value: unknown): value is AssistantAsk {
  return isRecord(value) && "questions" in value && readAssistantAsk(value, "stored") !== null;
}

/**
 * Raw database rows are strict v2 asks (or the original legacy shape) plus,
 * on newer rows, one top-level boolean recording where the row's text came
 * from. The flag is never part of the card returned to a caller.
 */
export function readStoredAssistantAskRecord(value: unknown): StoredAssistantAskRecord {
  const provenance: { fallbackText?: boolean } = {};
  const ask = readAssistantAsk(value, "stored", provenance);
  return provenance.fallbackText === undefined ? { ask } : { ask, fallbackText: provenance.fallbackText };
}

/** Raw database rows are either strict v2 asks or the original legacy shape. */
export function readStoredAssistantAsk(value: unknown): AssistantAsk | null {
  return readStoredAssistantAskRecord(value).ask;
}

const PROPOSAL_ACTIONS: ReadonlySet<string> = new Set(ASSISTANT_PROPOSAL_ACTIONS);
const PROPOSAL_STATUSES: ReadonlySet<string> = new Set<AssistantProposalStatus>([
  "proposed",
  "executing",
  "executed",
  "failed",
  "rejected",
  "expired",
  "undoing",
  "undone",
]);
const PROPOSAL_ERROR_CODES: ReadonlySet<string> = new Set<AssistantProposalErrorCode>([
  "proposal_stale",
  "proposal_failed",
  "proposal_unknown_outcome",
  "undo_stale",
  "undo_failed",
]);
const PROPOSAL_RISKS: ReadonlySet<string> = new Set<AssistantProposalRisk>([
  "reversible",
  "irreversible",
  "external",
]);

const BATCH_FAMILIES: ReadonlySet<string> = new Set<AssistantBatchFamily>([
  "move_sessions",
  "delete_collections",
]);
const BATCH_ITEM_STATUSES: ReadonlySet<string> = new Set<AssistantBatchItemStatus>([
  "pending",
  "succeeded",
  "failed",
  "skipped",
  "unknown",
]);
const BATCH_REASONS: ReadonlySet<string> = new Set<AssistantBatchReason>([
  "refused",
  "not_attempted",
  "unknown_outcome",
  "rolled_back",
]);
// The real shape of a proposal id (store: "apr_" + a 24-character
// URL-safe nanoid). Used to validate supersededBy.
const ASSISTANT_PROPOSAL_ID_PATTERN = /^apr_[0-9A-Za-z_-]{24}$/;

/** The batch ceiling (contract): a larger batch never crosses the wire. */
export const ASSISTANT_BATCH_MAX_ITEMS = 500;

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isBatchCounts(value: unknown): value is AssistantProposalBatch["counts"] {
  return isRecord(value)
    && isNonNegativeInteger(value.succeeded)
    && isNonNegativeInteger(value.failed)
    && isNonNegativeInteger(value.skipped)
    && isNonNegativeInteger(value.unknown);
}

function isBatchItem(value: unknown): value is AssistantBatchItem {
  if (!isRecord(value)
    || typeof value.itemKey !== "string"
    || value.itemKey === ""
    || typeof value.label !== "string"
    || typeof value.status !== "string"
    || !BATCH_ITEM_STATUSES.has(value.status)) {
    return false;
  }
  // The reason pairs with the status (the projection's invariant): a failed
  // item is a proven refusal, an unknown item a missing receipt, a skipped
  // one never attempted (not_attempted) or attempted then rolled back
  // (rolled_back); pending and succeeded carry no reason.
  switch (value.status) {
    case "failed":
      return value.reason === "refused";
    case "unknown":
      return value.reason === "unknown_outcome";
    case "skipped":
      return value.reason === "not_attempted" || value.reason === "rolled_back";
    default:
      return value.reason === undefined;
  }
}

function isBatchException(value: unknown): value is { count: number; reason: AssistantBatchReason } {
  return isRecord(value)
    && typeof value.reason === "string"
    && BATCH_REASONS.has(value.reason)
    && isNonNegativeInteger(value.count);
}

/**
 * The strict batch DTO (contract): a present but invalid batch — a wrong
 * family, atomicity, total, item, duplicate itemKey, incoherent counts or
 * exceptions — invalidates the whole proposal, never a partially accepted
 * or silently filtered batch. Counts and exceptions must agree with the
 * items: each count is the number of items in that status, and each
 * exception the number of items carrying that reason (and no other).
 */
export function isAssistantProposalBatch(value: unknown): value is AssistantProposalBatch {
  if (!isRecord(value)
    || !(typeof value.family === "string" && BATCH_FAMILIES.has(value.family))
    || value.atomicity !== "per_item"
    || typeof value.total !== "number"
    || !Number.isInteger(value.total)
    || value.total < 0
    || !Array.isArray(value.items)
    || value.items.length > ASSISTANT_BATCH_MAX_ITEMS
    || value.items.length !== value.total
    || !value.items.every(isBatchItem)
    || !isBatchCounts(value.counts)
    || !Array.isArray(value.exceptions)
    || !value.exceptions.every(isBatchException)) {
    return false;
  }
  const items = value.items;
  if (new Set(items.map((item) => item.itemKey)).size !== items.length) return false;
  const byStatus = { failed: 0, skipped: 0, succeeded: 0, unknown: 0 };
  const byReason = new Map<AssistantBatchReason, number>();
  for (const item of items) {
    if (item.status !== "pending") byStatus[item.status] += 1;
    if (item.reason !== undefined) byReason.set(item.reason, (byReason.get(item.reason) ?? 0) + 1);
  }
  const counts = value.counts;
  if (counts.succeeded !== byStatus.succeeded
    || counts.failed !== byStatus.failed
    || counts.skipped !== byStatus.skipped
    || counts.unknown !== byStatus.unknown) {
    return false;
  }
  for (const exception of value.exceptions) {
    if (byReason.get(exception.reason) !== exception.count) return false;
  }
  return byReason.size === value.exceptions.length;
}

/** `supersededBy` when present: a real public proposal id (never a bare string). */
function isSupersededBy(value: unknown): value is string {
  return typeof value === "string" && ASSISTANT_PROPOSAL_ID_PATTERN.test(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isProposalDisplay(value: unknown): value is AssistantProposalDisplay {
  return isRecord(value)
    && typeof value.action === "string"
    && PROPOSAL_ACTIONS.has(value.action)
    && isRecord(value.params)
    && Object.values(value.params).every((param) =>
      typeof param === "string" || (typeof param === "number" && Number.isFinite(param)));
}

/** The public proposal shape of contract 1.2; an unknown action, status or code is invalid. */
export function isAssistantPublicProposal(value: unknown): value is AssistantPublicProposal {
  return isRecord(value)
    && typeof value.createdAt === "string"
    && isProposalDisplay(value.display)
    && (value.errorCode === null
      || (typeof value.errorCode === "string" && PROPOSAL_ERROR_CODES.has(value.errorCode)))
    && isNullableString(value.executedAt)
    && typeof value.expiresAt === "string"
    && typeof value.id === "string"
    && value.id !== ""
    && typeof value.messageId === "string"
    && typeof value.risk === "string"
    && PROPOSAL_RISKS.has(value.risk)
    && typeof value.status === "string"
    && PROPOSAL_STATUSES.has(value.status)
    && typeof value.threadId === "string"
    && typeof value.tool === "string"
    && isNullableString(value.undoExpiresAt)
    && (value.batch === undefined || isAssistantProposalBatch(value.batch))
    && (value.supersededBy === undefined || isSupersededBy(value.supersededBy));
}

function isAssistantMessage(value: unknown): value is AssistantMessage {
  return isRecord(value)
    && (value.ask === null || readAssistantAsk(value.ask, "canonical") !== null)
    && typeof value.createdAt === "string"
    && (value.errorCode === null || typeof value.errorCode === "string")
    && typeof value.id === "string"
    && (value.notice === undefined || value.notice === "proposal-claim-unverified")
    && (value.role === "assistant" || value.role === "user")
    && (value.status === "error" || value.status === "final" || value.status === "running" || value.status === "stopped")
    && typeof value.text === "string"
    && typeof value.threadId === "string";
}

function isAssistantStatus(value: unknown): value is AssistantStatus {
  if (!isRecord(value)) return false;
  return typeof value.available === "boolean"
    && (value.reason === "disabled"
      || value.reason === "not_configured"
      || value.reason === "requires_pro"
      || value.reason === null)
    && (value.surface === "cloud" || value.surface === "local");
}

export async function fetchAssistantStatus(): Promise<AssistantStatus | null> {
  const response = await fetch("/api/assistant/status");
  const data = await readResponseRecord(response);
  if (!response.ok || data === null || !isAssistantStatus(data)) return null;
  return {
    available: data.available,
    reason: data.reason,
    surface: data.surface,
  };
}

/** `GET /api/assistant/threads`. null on error answers or an invalid list. */
export async function fetchAssistantThreads(): Promise<AssistantThread[] | null> {
  const response = await fetch("/api/assistant/threads");
  const data = await readResponseRecord(response);
  if (!response.ok || data === null || !Array.isArray(data.threads)) return null;
  if (!data.threads.every(isAssistantThread)) return null;
  return data.threads;
}

export interface AssistantThreadDetail {
  messages: AssistantMessage[];
  /** The thread's proposals, createdAt asc then id asc. */
  proposals: AssistantPublicProposal[];
  thread: AssistantThread;
}

/**
 * `GET /api/assistant/threads/:id`. null on 404 or an invalid body: one
 * malformed message or proposal rejects the whole answer.
 */
export async function fetchAssistantThread(id: string): Promise<AssistantThreadDetail | null> {
  const response = await fetch(`/api/assistant/threads/${encodeURIComponent(id)}`);
  const data = await readResponseRecord(response);
  if (!response.ok) return null;
  return assistantThreadDetailFrom(data);
}

function assistantThreadDetailFrom(data: Record<string, unknown> | null): AssistantThreadDetail | null {
  if (data === null || !isAssistantThread(data.thread)) return null;
  if (!Array.isArray(data.messages) || !data.messages.every(isAssistantMessage)) return null;
  if (!Array.isArray(data.proposals) || !data.proposals.every(isAssistantPublicProposal)) return null;
  const messages: AssistantMessage[] = data.messages.map((message) => message.ask === null
    ? message
    : { ...message, ask: readAssistantAsk(message.ask, "canonical") as AssistantAsk });
  return { messages, proposals: data.proposals, thread: data.thread };
}

// Answers worth asking again: the server or a proxy failed for now (5xx),
// timed out (408) or throttled (429).
function isRecoverableThreadStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/**
 * `GET /api/assistant/threads/:id` for the running-turn polling, which must
 * tell a thread that is gone from one it could not read this time. Resolves
 * null only for a definitive answer (404, or another 4xx such as a lost
 * session); rejects on a recoverable failure (5xx, 408, 429, an invalid
 * body, the network or the abort), which the polling retries.
 */
export async function pollAssistantThread(id: string, signal: AbortSignal): Promise<AssistantThreadDetail | null> {
  const response = await fetch(`/api/assistant/threads/${encodeURIComponent(id)}`, { signal });
  if (!response.ok && !isRecoverableThreadStatus(response.status)) return null;
  if (!response.ok) throw new Error(`The thread could not be read (${response.status})`);
  const detail = assistantThreadDetailFrom(await readResponseRecord(response));
  if (detail === null) throw new Error("The thread answer was invalid");
  return detail;
}

/** The turn of the thread still answering (a `running` assistant message), if any. */
export function assistantRunningTurn(messages: readonly AssistantMessage[]): AssistantMessage | null {
  return messages.findLast((message) => message.role === "assistant" && message.status === "running") ?? null;
}

/**
 * `POST /api/assistant/threads/:id/stop` with the turn id the stream's
 * `data-thread` carried. The server answers once the stopped partial is
 * stored: `true` when the turn was still running, `false` when it had
 * already ended. null for any other answer or a failed request: it never
 * rejects, the caller stops the stream anyway.
 */
export async function requestAssistantTurnStop(threadId: string, turnId: string): Promise<boolean | null> {
  try {
    const response = await fetch(`/api/assistant/threads/${encodeURIComponent(threadId)}/stop`, {
      body: JSON.stringify({ turnId }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const data = await readResponseRecord(response);
    if (!response.ok || data === null || typeof data.stopped !== "boolean") return null;
    return data.stopped;
  } catch {
    return null;
  }
}

export type AssistantProposalActionKind = "confirm" | "reject" | "undo";

/**
 * A proposal action answer. `code` is the `code` of the JSON error body,
 * `"network"` when the request never got an answer, or `"unknown"` for an
 * answer without a code (or a 2xx answer whose proposal is invalid).
 */
export type AssistantProposalActionResult =
  | { ok: true; proposal: AssistantPublicProposal }
  | { code: string; ok: false };

async function postAssistantProposalAction(
  kind: AssistantProposalActionKind,
  id: string,
): Promise<AssistantProposalActionResult> {
  let response: Response;
  let data: Record<string, unknown> | null;
  try {
    response = await fetch(`/api/assistant/proposals/${encodeURIComponent(id)}/${kind}`, { method: "POST" });
    data = await readResponseRecord(response);
  } catch {
    // No answer, or the answer broke off while its body was read.
    return { code: "network", ok: false };
  }
  if (!response.ok) {
    const code = data !== null && typeof data.code === "string" && data.code !== "" ? data.code : "unknown";
    return { code, ok: false };
  }
  // The answer must be the proposal that was asked for.
  if (data === null || !isAssistantPublicProposal(data.proposal) || data.proposal.id !== id) {
    return { code: "unknown", ok: false };
  }
  return { ok: true, proposal: data.proposal };
}

export const ASSISTANT_PROPOSAL_READ_TIMEOUT_MS = 5_000;

/** Bound the read that reconciles a completed or conflicting proposal action. */
export async function readAssistantProposalAfterAction<T>(
  read: (signal: AbortSignal) => Promise<T | null>,
  lifetime?: AbortSignal,
): Promise<T | null> {
  if (lifetime?.aborted) return null;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const cancelled = new Promise<null>((resolve) => {
    controller.signal.addEventListener("abort", () => resolve(null), { once: true });
  });
  const timeout = setTimeout(cancel, ASSISTANT_PROPOSAL_READ_TIMEOUT_MS);
  lifetime?.addEventListener("abort", cancel, { once: true });
  try {
    const value = await Promise.race([read(controller.signal), cancelled]);
    return controller.signal.aborted ? null : value;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    lifetime?.removeEventListener("abort", cancel);
  }
}

/**
 * `GET /api/assistant/proposals/:id` — the contract's read-only polling
 * producer (the batch progress, and the parent patch after a revision). It
 * never executes. Resolves null only for a definitive answer (4xx, such as
 * the 404); rejects on a recoverable failure (5xx, 408, 429), an invalid
 * body or the abort, which the polling retries.
 */
export async function pollAssistantProposal(id: string, signal?: AbortSignal): Promise<AssistantPublicProposal | null> {
  const response = await fetch(`/api/assistant/proposals/${encodeURIComponent(id)}`, { signal });
  if (!response.ok && !isRecoverableThreadStatus(response.status)) return null;
  if (!response.ok) throw new Error(`The proposal could not be read (${response.status})`);
  const data = await readResponseRecord(response);
  if (data === null || !isAssistantPublicProposal(data.proposal) || data.proposal.id !== id) {
    throw new Error("The proposal answer was invalid");
  }
  return data.proposal;
}

/** `POST /api/assistant/proposals/:id/confirm`: 200 is `executed` or `failed` with its errorCode. */
export function confirmAssistantProposal(id: string): Promise<AssistantProposalActionResult> {
  return postAssistantProposalAction("confirm", id);
}

/** `POST /api/assistant/proposals/:id/reject`: 200 is `rejected`. */
export function rejectAssistantProposal(id: string): Promise<AssistantProposalActionResult> {
  return postAssistantProposalAction("reject", id);
}

/** `POST /api/assistant/proposals/:id/undo`: 200 is `undone`, or `executed` with `undo_failed`. */
export function undoAssistantProposal(id: string): Promise<AssistantProposalActionResult> {
  return postAssistantProposalAction("undo", id);
}

/**
 * `POST /api/assistant/proposals/:id/revise` (contract amendment 1): the body
 * is exactly `{ removedItemKeys }` — the keys removed from the baseline, no
 * other field. The 200 answer is the NEW child proposal (a fresh id, TTL and
 * preview, the parent's message and thread), ready for its own confirmation;
 * nothing in the request confirms or runs anything. Same answer shape as the
 * other card actions: `{ ok: false, code }` otherwise ("network" without an
 * answer, "unknown" for a 2xx whose proposal is invalid).
 */
export async function reviseAssistantProposal(id: string, removedItemKeys: string[]): Promise<AssistantProposalActionResult> {
  let response: Response;
  let data: Record<string, unknown> | null;
  try {
    response = await fetch(`/api/assistant/proposals/${encodeURIComponent(id)}/revise`, {
      body: JSON.stringify({ removedItemKeys }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    data = await readResponseRecord(response);
  } catch {
    // No answer, or the answer broke off while its body was read.
    return { code: "network", ok: false };
  }
  if (!response.ok) {
    const code = data !== null && typeof data.code === "string" && data.code !== "" ? data.code : "unknown";
    return { code, ok: false };
  }
  // The child is a new proposal: its id differs from the one revised.
  if (data === null || !isAssistantPublicProposal(data.proposal)) {
    return { code: "unknown", ok: false };
  }
  return { ok: true, proposal: data.proposal };
}

/**
 * The 409 codes of a revision (contract amendment 1): the parent moved on
 * (expired, no longer revisable, or the state changed); its real state — and
 * the child of a competing revision — is in the thread.
 */
export const PROPOSAL_REVISION_CONFLICT_CODES: ReadonlySet<string> = new Set([
  "proposal_expired",
  "proposal_not_pending",
  "proposal_stale",
]);

const PROPOSAL_ACTION_REQUESTS: Record<
  AssistantProposalActionKind,
  (id: string) => Promise<AssistantProposalActionResult>
> = {
  confirm: confirmAssistantProposal,
  reject: rejectAssistantProposal,
  undo: undoAssistantProposal,
};

/** The 409 codes of contract section 3: the proposal moved on, its real state is in the thread. */
const PROPOSAL_CONFLICT_CODES: ReadonlySet<string> = new Set([
  "proposal_expired",
  "proposal_in_progress",
  "proposal_not_pending",
  "undo_stale",
  "undo_unavailable",
]);

export interface AssistantProposalActionOutcome {
  /** Set when the card must show a note next to the proposal state. */
  errorKey: AssistantProposalErrorKey | null;
  /** The most recent state of the proposal the client knows. */
  proposal: AssistantPublicProposal;
}

/**
 * Run one card action and settle the card state (contract section 4): the
 * proposal of the answer replaces the card's; a 409 fetches the thread again
 * and shows the real state of the proposal there; anything else (or a 409
 * whose refetch fails) keeps the proposal and shows the mapped error key.
 */
export async function runAssistantProposalAction(
  kind: AssistantProposalActionKind,
  proposal: AssistantPublicProposal,
  readLifetime?: AbortSignal,
): Promise<AssistantProposalActionOutcome> {
  const result = await PROPOSAL_ACTION_REQUESTS[kind](proposal.id);
  if (result.ok) return { errorKey: null, proposal: result.proposal };
  if (PROPOSAL_CONFLICT_CODES.has(result.code)) {
    const detail = await readAssistantProposalAfterAction((signal) => pollAssistantThread(proposal.threadId, signal), readLifetime);
    const current = detail?.proposals.find((item) => item.id === proposal.id);
    if (current !== undefined) return { errorKey: null, proposal: current };
  }
  return { errorKey: assistantProposalErrorKey(result.code), proposal };
}

/** `DELETE /api/assistant/threads/:id`. false when the thread is gone or the answer is not `ok`. */
export async function deleteAssistantThread(id: string): Promise<boolean> {
  const response = await fetch(`/api/assistant/threads/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok) return false;
  const data = await readResponseRecord(response);
  return data !== null && data.ok === true;
}

/**
 * Body for `POST /api/assistant/turn`: the text of the last user message
 * (its text parts joined) plus the threadId of an existing conversation.
 */
export function buildTurnRequestBody(
  threadId: string | null | undefined,
  messages: readonly AssistantUIMessage[],
): { threadId?: string; text: string } {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const body: { threadId?: string; text: string } = {
      text: message.parts
        .filter((part): part is TextUIPart => part.type === "text")
        .map((part) => part.text)
        .join(""),
    };
    if (threadId) body.threadId = threadId;
    return body;
  }
  return { text: "" };
}

/**
 * Error code → i18n key (contract section 4). Stream failures deliver only
 * the AssistantErrorCode as the error text; out-of-stream JSON errors use
 * the snake_case codes. `"network"` (see assistantErrorFromChatError) uses
 * the network note; unknown codes and `ASSISTANT_STREAM_FAILED` /
 * `assistant_unavailable` fall back to the generic failure note.
 */
export function assistantErrorMessageKey(code: string | null | undefined): AssistantErrorKey {
  switch (code) {
    case "ASSISTANT_TURN_INCOMPLETE":
      return "assistant.errorIncomplete";
    case "ASSISTANT_TURN_TIMEOUT":
      return "assistant.errorTimeout";
    case "assistant_rate_limited":
      return "assistant.errorRateLimited";
    case "assistant_requires_pro":
      return "assistant.requiresPro";
    case "turn_in_progress":
      return "assistant.errorTurnInProgress";
    case "insufficient_ai_credits":
      return "assistant.errorNoCredits";
    case "network":
      return "assistant.errorNetwork";
    default:
      return "assistant.errorFailed";
  }
}

export type AssistantProposalErrorKey =
  | "assistant.errorFailed"
  | "assistant.errorNetwork"
  | "assistant.proposalExpired"
  | "assistant.proposalFailed"
  | "assistant.proposalStale"
  | "assistant.proposalUnknownOutcome"
  | "assistant.requiresPro"
  | "assistant.undoFailed"
  | "assistant.undoStale";

/**
 * Proposal code → i18n key (contract sections 3 and 4.1). Covers both the
 * `errorCode` of a stored proposal and the `code` of a proposal action
 * answer; `"network"` uses the network note. The remaining conflict codes
 * (`proposal_not_pending`, `proposal_in_progress`, `undo_unavailable`) are
 * normally replaced by the refetched state; they, `proposal_not_found`,
 * `assistant_unavailable` and unknown codes fall back to the generic note.
 */
export function assistantProposalErrorKey(code: string | null | undefined): AssistantProposalErrorKey {
  switch (code) {
    case "proposal_stale":
      return "assistant.proposalStale";
    case "proposal_failed":
      return "assistant.proposalFailed";
    case "proposal_unknown_outcome":
      return "assistant.proposalUnknownOutcome";
    case "undo_stale":
      return "assistant.undoStale";
    case "undo_failed":
      return "assistant.undoFailed";
    case "proposal_expired":
      return "assistant.proposalExpired";
    case "assistant_requires_pro":
      return "assistant.requiresPro";
    case "network":
      return "assistant.errorNetwork";
    default:
      return "assistant.errorFailed";
  }
}

/**
 * Classify a chat error before mapping it to an i18n key. In-stream
 * failures arrive as `{ type: "error", errorText }` parts and the Chat
 * delivers them as `new Error(errorText)`, so an AssistantErrorCode that is
 * the whole message names the contract error; the transport turns a
 * non-2xx answer into an APICallError whose message is the raw response
 * body, so a string `code` in that JSON body names the contract error; a
 * fetch rejection is a network failure; anything else is unknown. Only
 * these values are returned, never the raw error text.
 */
const STREAM_ERROR_CODES = new Set([
  "ASSISTANT_STREAM_FAILED",
  "ASSISTANT_TURN_INCOMPLETE",
  "ASSISTANT_TURN_TIMEOUT",
]);

export function assistantErrorFromChatError(error: Error): string {
  if (STREAM_ERROR_CODES.has(error.message)) return error.message;
  const code = readErrorBodyCode(error.message);
  if (code !== null) return code;
  if (isAssistantNetworkError(error)) return "network";
  return "unknown";
}

/**
 * The balance and the price of a turn refused for lack of credits (F4
 * contract §2: 402 `insufficient_ai_credits` with `aiCredits.balance` and
 * `creditsRequired`), read from the JSON body the transport puts in the
 * error message; null for any other error or a malformed body.
 */
export function assistantCreditsFromChatError(error: Error): { balance: number; required: number } | null {
  try {
    const body: unknown = JSON.parse(error.message);
    if (!isRecord(body) || body.code !== "insufficient_ai_credits" || !isRecord(body.aiCredits)) return null;
    const balance = body.aiCredits.balance;
    const required = body.creditsRequired;
    if (typeof balance !== "number" || !Number.isInteger(balance) || balance < 0) return null;
    if (typeof required !== "number" || !Number.isInteger(required) || required <= 0) return null;
    return { balance, required };
  } catch {
    return null;
  }
}

function readErrorBodyCode(message: string): string | null {
  try {
    const body: unknown = JSON.parse(message);
    if (isRecord(body) && typeof body.code === "string" && body.code !== "") {
      return body.code;
    }
  } catch {
    // Not a JSON body: the message does not carry an API answer code.
  }
  return null;
}

function isAssistantNetworkError(error: Error): boolean {
  const message = error.message.toLowerCase();
  if (error instanceof TypeError) {
    // Node/Chromium "fetch failed"; Firefox "NetworkError when attempting
    // to fetch resource."; Safari "load failed".
    return message.includes("fetch") || message.includes("network") || message === "load failed";
  }
  return message === "fetch failed" || message === "failed to fetch" || message === "networkerror";
}

/**
 * Stored messages → UI messages. A message with `status: "error"` becomes an
 * assistant message without text and with `{ errorCode }` metadata, so the
 * panel renders the translated error note and the retry action. A stopped
 * answer keeps its partial text with `{ stopped: true }` (the interrupted
 * mark); a running turn is left out (the panel shows it as still
 * answering). The stored
 * `ask` and the thread proposals become the same `data-ask` and
 * `data-proposal` parts the turn stream delivers, so a reopened conversation
 * renders like a streamed one: each proposal goes under the message with
 * its `messageId` (a proposal without one is not shown).
 */
export function threadMessagesToUiMessages(
  messages: readonly AssistantMessage[],
  proposals: readonly AssistantPublicProposal[],
): AssistantUIMessage[] {
  return messages.filter((message) => message.status !== "running").map((message) => {
    const proposalParts: AssistantUIMessage["parts"] = message.role === "assistant"
      ? proposals
        .filter((proposal) => proposal.messageId === message.id)
        .map((proposal) => ({ data: proposal, type: "data-proposal" }))
      : [];
    if (message.status === "error") {
      return {
        id: message.id,
        metadata: { errorCode: message.errorCode ?? undefined },
        parts: proposalParts,
        role: "assistant",
      };
    }
    const parts: AssistantUIMessage["parts"] = [{ text: message.text, type: "text" }];
    const ask = message.ask;
    if (message.role === "assistant" && ask !== null) {
      parts.push({ data: ask, type: "data-ask" });
    }
    parts.push(...proposalParts);
    if (message.status === "stopped") return { id: message.id, metadata: { stopped: true }, parts, role: message.role };
    // The notice stays on the final answer; it is never an error code.
    return {
      id: message.id,
      ...(message.notice !== undefined ? { metadata: { notice: message.notice } } : {}),
      parts,
      role: message.role,
    };
  });
}

/**
 * The proposals of a message, from its `data-proposal` parts: invalid data is
 * skipped and a later part for the same id replaces the earlier one, in the
 * order the ids first appeared.
 */
export function assistantMessageProposals(message: AssistantUIMessage): AssistantPublicProposal[] {
  const byId = new Map<string, AssistantPublicProposal>();
  for (const part of message.parts) {
    if (part.type !== "data-proposal" || !("data" in part)) continue;
    if (isAssistantPublicProposal(part.data)) byId.set(part.data.id, part.data);
  }
  return [...byId.values()];
}

/** The question of a message, from its last valid `data-ask` part. */
export function assistantMessageAsk(message: AssistantUIMessage): AssistantAsk | null {
  let ask: AssistantAsk | null = null;
  for (const part of message.parts) {
    if (part.type !== "data-ask" || !("data" in part)) continue;
    const normalized = readAssistantAsk(part.data, "canonical");
    if (normalized !== null) ask = normalized;
  }
  return ask;
}
