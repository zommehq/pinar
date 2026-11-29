import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type {
  CaptureDestination,
  Collection,
  CollectionPlacement,
  DeliveryPreferences,
  PageInfo,
  Pin,
  Project,
  ProjectIcon,
  ProjectTree,
  PinReviewStatus,
  Session,
} from "@pinar/shared";
import {
  PinReviewError,
  VisualContextError,
  applySessionPatch,
  countPinReviews,
  generateNanoId,
  humanActionsForStatus,
  isPinReviewHumanAction,
  parseVisualCapture,
  pinIdsFromPins,
  pinReviewErrorBody,
  pinReviewHttpStatus,
  planLoopMetricRequest,
  visualContextErrorBody,
  type AgentExecution,
  type PinComment,
  type PinReview,
  type VisualCapture,
} from "@pinar/shared";
import { DEFAULT_PROJECT_ICON, isProjectIcon } from "@pinar/shared/project-icons";
import { openHistoryDb } from "@pinar/cli/history";
import { pinarHome, shotsDir } from "@pinar/cli/paths";
import { readDeliveryPreferences, writeDeliveryPreferences } from "@pinar/cli/preferences";
import { writeShot } from "@pinar/cli/shots";
import { formatBatchMarkdown, formatCollectionMarkdown, formatProjectMarkdown, formatSessionHandoffMarkdown, formatSessionMarkdown } from "./markdown";
import { installerResponse } from "./installers";
import {
  capabilitySecretFromRequest,
  readOrCreateLocalCapability,
  resetLocalCapabilityForTests,
  revokeLocalCapability,
  rotateLocalCapability,
} from "./local-capability";
import {
  denyUnauthorizedLocalApi,
  localApiPreflightResponse,
  localApiRequestAllowed,
  unauthorizedLocalApiResponse,
  withLocalApiHeaders,
} from "./local-api-policy";
import { localHealthDiscoveryBody } from "./local-api-trust";
import { decodePngDataUrl } from "./png";
import { SESSION_PATCH_MAX_BYTES } from "./session-patch";
import { handleLocalAiRequest, resetLocalAiForTests } from "./ai/local-ai";
import { assistantUnavailableResponse, handleAssistantRequest, isAssistantPath } from "./assistant/http";
import { localAssistantDeps } from "./assistant/local-deps";
import { attachLocalPinIndex, localAiConfigured, type LocalPinIndexHistory } from "./assistant/retrieval/runtime-local";
import { fileLocalCapture, localAutoCaptureDestinationAvailable } from "./filing/runtime-local";
import type { FilingOutcome } from "./filing/runtime";
import { localExportFileName, streamLocalExport } from "./local-export";
import { handleLocalMcpRequest } from "./local-mcp";
import { canonicalShotPath, isUsableSessionShotPath, removeSessionShotFile, sessionShotIdentity } from "./local-session-files";

interface LocalSession extends Session {
  batchId?: string | null;
  shotPath?: string | null;
}

interface HistoryBatch {
  finishedAt: string | null;
  id: string;
  label: string;
  sessionCount: number;
  startedAt: string;
}

interface HistoryDatabase {
  discardAssistantTurn(threadId: string, turnId: string): void;
  startAssistantTurn(
    message: import("./assistant/store").AssistantMessage,
    takeover: import("./assistant/store-local").LocalAssistantTurnTakeover,
  ): boolean;
  requestAssistantTurnStop(threadId: string, turnId: string, now: string): boolean;
  isAssistantTurnStopRequested(threadId: string, turnId: string): boolean;
  close(): void;
  /** false when the turn's row was no longer running and the answer was ignored. */
  appendAssistantMessage(message: import("./assistant/store").AssistantMessage): boolean;
  createAssistantProposal(record: import("./assistant/store").AssistantProposalRecord): void;
  reviseAssistantProposal(input: import("./assistant/store").AssistantReviseProposalInput): Promise<import("./assistant/store").AssistantProposalRecord | null>;
  createAssistantThread(input: { id: string; now: string; title: string }): import("./assistant/store").AssistantThread;
  createBatch(label: string): HistoryBatch;
  createCollection(projectId: string, name: string, parentId?: string | null): Collection | null;
  createProject(name: string, icon?: ProjectIcon): Project;
  deleteBatch(id: string): boolean;
  deleteCollection(id: string): boolean;
  deletePinComment(captureId: string, pinId: string, commentId: string): PinComment;
  deleteAssistantThread(id: string): boolean;
  deleteProject(id: string): boolean;
  deleteSession(id: string): boolean;
  finishBatch(id: string, finishedAt: string): HistoryBatch | null;
  getDefaultDestination(): CaptureDestination;
  getProjectTree(): ProjectTree;
  getSession(id: string): LocalSession | null;
  getAssistantThread(id: string): import("./assistant/store").AssistantThread | null;
  getAssistantProposal(id: string): import("./assistant/store").AssistantProposalRecord | null;
  listAgentExecutions(captureId: string): AgentExecution[];
  listPinReviews(captureId: string): import("@pinar/shared").PinReview[];
  listPinComments(captureId: string): PinComment[];
  addPin(captureId: string, pin: Pin): Pin;
  addPinComment(captureId: string, pinId: string, body: unknown, agentName?: unknown): PinComment;
  deletePin(captureId: string, pinId: string): boolean;
  updatePinComment(captureId: string, pinId: string, commentId: string, body: unknown): PinComment;
  updatePinNote(captureId: string, pinId: string, comment: unknown): Pin;
  applyPinReview(
    captureId: string,
    pinId: string,
    action: import("@pinar/shared").PinReviewHumanAction | "agent_changed",
    actor: {
      actorId: string;
      actorType: import("@pinar/shared").PinReviewActorType;
      executionId?: string;
      origin: import("@pinar/shared").PinReviewOrigin;
    },
  ): { changed: boolean; review: import("@pinar/shared").PinReview };
  listCollections(projectId: string): Collection[];
  listAssistantMessages(threadId: string, input: import("./assistant/store").AssistantListMessagesInput): import("./assistant/store").AssistantMessage[];
  listAssistantProposalReceipts(
    proposalId: string,
    phase: import("./assistant/store").AssistantProposalReceiptPhase,
  ): import("./assistant/store").AssistantProposalReceipt[];
  listAssistantProposals(threadId: string): import("./assistant/store").AssistantProposalRecord[];
  listAssistantThreads(input: { limit: number; offset: number }): import("./assistant/store").AssistantThread[];
  recordAssistantProposalReceipt(receipt: import("./assistant/store").AssistantProposalReceipt, leaseId: string): void;
  runAssistantTransaction<T>(run: () => Promise<T>, afterCommit?: () => Promise<void>): Promise<T>;
  withHistory<T>(work: () => T | Promise<T>): Promise<T>;
  transitionAssistantProposal(input: import("./assistant/store").AssistantTransitionProposalInput): import("./assistant/store").AssistantProposalRecord | null;
  listBatches(): HistoryBatch[];
  listProjects(): Project[];
  listSessions(options: {
    batchId?: string;
    collectionId?: string;
    limit: number;
    offset: number;
    query: string;
  }): LocalSession[];
  moveSession(id: string, collectionId: string): LocalSession | null;
  renameBatch(id: string, label: string): HistoryBatch | null;
  reorderCollections(projectId: string, items: CollectionPlacement[] | string[]): Collection[] | null;
  reorderProjects(ids: string[]): Project[];
  reorderSessions(collectionId: string, ids: string[]): LocalSession[];
  resolveDestination(collectionId?: string): CaptureDestination;
  saveAgentExecution(input: unknown): { created: boolean; execution: AgentExecution };
  saveLoopMetrics(events: unknown[]): Array<import("@pinar/shared").LoopMetric & { createdAt: string; id: string }>;
  listLoopMetrics(): Array<import("@pinar/shared").LoopMetric & { createdAt: string; id: string }>;
  saveSession(input: {
    batchId?: string | null;
    collectionId?: string;
    createdAt?: string;
    /** `"auto"` marks an automatic filing, `null` clears it; omitted keeps it unless the collection changes. */
    filedBy?: "auto" | null;
    id?: string;
    page?: PageInfo;
    pins?: Pin[];
    privacy?: import("@pinar/shared").PrivacyReport;
    reproduction?: import("@pinar/shared").Reproduction;
    shotId?: string | null;
    shotPath?: string | null;
    includeScreenshot?: boolean;
    warnings?: string[];
  }): LocalSession;
  updateCollection(id: string, name: string): Collection | null;
  updateSession(id: string, patch: {
    description?: string;
    privacy?: import("@pinar/shared").PrivacyReport;
    reproduction?: import("@pinar/shared").Reproduction | null;
    title?: string;
    url?: string;
  }): LocalSession | null;
  upsertBatch(input: { id: string; label: string; startedAt: string }): HistoryBatch;
  updateProject(id: string, name: string, icon?: ProjectIcon): Project | null;
}

let activeDatabase: HistoryDatabase | null = null;
let activeRoot = "";

function rootPath() {
  return pinarHome();
}

function includeViewerContentForRequest(request: Request, preferences: { copyViewerContent: boolean; includeViewer: boolean }) {
  const requested = new URL(request.url).searchParams.get("includeViewerContent");
  const include = requested == null ? preferences.copyViewerContent : requested === "1";
  return preferences.includeViewer && include;
}

export function historyDatabase(): HistoryDatabase {
  const root = rootPath();
  if (!activeDatabase || activeRoot !== root) {
    activeDatabase?.close();
    // Every write path (routes, /api/mcp, confirmed proposals, local AI)
    // goes through this object: the pin index queue observes it here.
    activeDatabase = attachLocalPinIndex(openHistoryDb(root) as HistoryDatabase & LocalPinIndexHistory, root);
    activeRoot = root;
  }
  if (!activeDatabase) throw new Error("Unable to initialize local history database");
  return activeDatabase;
}

/** Streams the local history and screenshots as a Pinar export (.zip). */
function exportLocalData() {
  const root = rootPath();
  const chunks = streamLocalExport({
    root,
    shotsRoot: shotsDir(root),
    source: historyDatabase(),
    version: import.meta.env.VITE_PINAR_VERSION ?? "",
  });
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
  return new Response(body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${localExportFileName()}"`,
      "Content-Type": "application/zip",
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectionPlacementsValue(record: Record<string, unknown>) {
  const value = record.items;
  if (!Array.isArray(value)) return stringArrayValue(record, "ids");
  return value.flatMap((item): CollectionPlacement[] => {
    if (!isRecord(item) || typeof item.id !== "string") return [];
    return [{
      id: item.id,
      parentId: typeof item.parentId === "string" && item.parentId ? item.parentId : null,
    }];
  });
}

function stringValue(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function booleanValue(record: Record<string, unknown>, key: string, fallback = true) {
  const value = record[key];
  if (typeof value === "boolean") return value;
  if (value === 0 || value === "0" || value === "false") return false;
  if (value === 1 || value === "1" || value === "true") return true;
  return fallback;
}

function stringArrayValue(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function batchValue(record: Record<string, unknown>) {
  const value = record.batch;
  if (!isRecord(value)) return null;
  const id = stringValue(value, "id").trim();
  if (!id) return null;
  return {
    id,
    label: stringValue(value, "label"),
    startedAt: stringValue(value, "startedAt") || new Date().toISOString(),
  };
}

function persistBatch(body: Record<string, unknown>) {
  const batch = batchValue(body);
  if (batch) historyDatabase().upsertBatch(batch);
  return batch;
}

function pageValue(value: unknown): PageInfo {
  if (!isRecord(value)) return { title: "", url: "" };
  const viewport = isRecord(value.viewport) ? value.viewport : undefined;
  return {
    ...(stringValue(value, "description") ? { description: stringValue(value, "description") } : {}),
    title: stringValue(value, "title"),
    url: stringValue(value, "url"),
    viewport: viewport
      ? {
        dpr: typeof viewport.dpr === "number" ? viewport.dpr : undefined,
        height: typeof viewport.height === "number" ? viewport.height : 0,
        width: typeof viewport.width === "number" ? viewport.width : 0,
      }
      : undefined,
  };
}

function visualCaptureFromBody(
  body: Record<string, unknown>,
  id: string,
): { ok: true; capture: VisualCapture } | { ok: false; response: Response } {
  try {
    return {
      ok: true,
      capture: parseVisualCapture({ ...body, captureId: id, page: body.page ?? pageValue(body.page) }, id),
    };
  } catch (error) {
    return { ok: false, response: json(visualContextErrorBody(error), 400) };
  }
}

async function readJson(request: Request) {
  try {
    const value: unknown = await request.json();
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function headers(initial?: HeadersInit) {
  const result = new Headers(initial);
  result.set("X-Content-Type-Options", "nosniff");
  if (!result.has("Cache-Control")) result.set("Cache-Control", "no-store");
  return result;
}

function json(data: unknown, status = 200, initial?: HeadersInit) {
  return Response.json(data, { headers: headers(initial), status });
}

function text(body: string, status = 200, initial?: HeadersInit) {
  return new Response(body, { headers: headers(initial), status });
}

// The shot identity fallback (shotId || session id) is an identifier, never
// PNG evidence: a shot URL is only presented when the canonical shot file
// actually exists, so a metadata-only session never fakes a screenshot while
// a real captured PNG keeps working.
function localShotUrl(session: LocalSession, origin: string): string | null {
  const identity = sessionShotIdentity(session);
  const canonical = canonicalShotPath(identity);
  return canonical && existsSync(canonical) ? `${origin}/shots/${identity}.png` : null;
}

function presentSession(session: LocalSession | null, origin: string): Session | null {
  if (!session) return null;
  return {
    ...session,
    captureId: session.captureId || session.id,
    isPermanent: true,
    plan: "free",
    // Counts follow the same human-only view as the reviews payload below,
    // so legacy agent states never surface as dashboard badges or filters.
    reviewCounts: countPinReviews(
      pinIdsFromPins(session.pins),
      Object.fromEntries(visiblePinReviews(session.id).map((review) => [review.pinId, review.status])),
    ),
    schemaVersion: session.schemaVersion ?? 1,
    shotUrl: localShotUrl(session, origin),
    viewerUrl: `${origin}/v/${session.id}.md`,
  };
}

/**
 * Pinar Local no longer runs the agent loop, but older databases may still
 * hold its traces: executions, `correction_ready` reviews and `agent_result`
 * timeline events, including agent events recorded after human ones. Stored
 * rows stay untouched (nothing is erased), yet every Local presentation shows
 * only the human side: the visible state follows the last human event, each
 * visible `fromStatus` follows the previous human `toStatus` (`open` for the
 * first), and agent-only history reads as open. The stored rows remain
 * actionable through the human accept/reopen endpoints.
 */
function visiblePinReviews(captureId: string): PinReview[] {
  const visible: PinReview[] = [];
  for (const review of historyDatabase().listPinReviews(captureId)) {
    const humanEvents = review.timeline.filter((event) => event.origin === "human");
    const last = humanEvents[humanEvents.length - 1];
    if (!last) continue;
    let fromStatus: PinReviewStatus = "open";
    const timeline = humanEvents.map((event) => {
      const next = { ...event, fromStatus };
      fromStatus = event.toStatus;
      return next;
    });
    visible.push({
      ...review,
      actions: humanActionsForStatus(last.toStatus),
      status: last.toStatus,
      timeline,
      updatedAt: last.createdAt,
    });
  }
  return visible;
}

function sessionPayload(session: LocalSession | null, origin: string) {
  const presented = presentSession(session, origin);
  if (!presented) return json({ error: "not found" }, 404);
  // Pinar Local does not receive or display agent feedback: the payload always
  // reports an empty execution list and human-only reviews, even when older
  // agent rows still exist locally.
  return json({
    comments: historyDatabase().listPinComments(presented.id),
    executions: [],
    ok: true,
    reviews: visiblePinReviews(presented.id),
    session: presented,
  });
}

async function createPinComment(request: Request, captureId: string, pinId: string) {
  const body = await readJson(request);
  try {
    // A present but non-string agentName is rejected, never silently downgraded.
    const comment = historyDatabase().addPinComment(captureId, pinId, body.body, body.agentName ?? null);
    return json({ comment, ok: true });
  } catch (error) {
    if (error instanceof PinReviewError) {
      return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    }
    throw error;
  }
}

async function editPinComment(request: Request, captureId: string, pinId: string, commentId: string) {
  const body = await readJson(request);
  try {
    const comment = historyDatabase().updatePinComment(captureId, pinId, commentId, body.body);
    return json({ comment, ok: true });
  } catch (error) {
    if (error instanceof PinReviewError) {
      return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    }
    throw error;
  }
}

async function editPinNote(request: Request, captureId: string, pinId: string) {
  const body = await readJson(request);
  try {
    const pin = historyDatabase().updatePinNote(captureId, pinId, body.comment);
    return json({ ok: true, pin });
  } catch (error) {
    if (error instanceof PinReviewError) {
      return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    }
    throw error;
  }
}

async function reviewPin(request: Request, captureId: string, pinId: string) {
  const body = await readJson(request);
  const action = body.action;
  if (!isPinReviewHumanAction(action)) {
    return json(pinReviewErrorBody(new PinReviewError("invalid_payload")), 400);
  }
  try {
    const saved = historyDatabase().applyPinReview(captureId, pinId, action, {
      actorId: "local",
      actorType: "human",
      origin: "human",
    });
    return json({ ok: true, review: saved.review });
  } catch (error) {
    if (error instanceof PinReviewError) {
      return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    }
    throw error;
  }
}

async function publishAgentExecution() {
  // Pinar Local keeps captures, Markdown, human comments, and pin completion,
  // but no longer accepts agent feedback. Reject explicitly without persisting.
  return json(
    {
      error: "agent_feedback_disabled",
      message: "Pinar Local does not accept agent feedback. Agent results are available in Pinar Cloud.",
      ok: false,
    },
    410,
  );
}

async function publishLoopMetrics(request: Request) {
  const body = await readJson(request);
  const planned = planLoopMetricRequest(body.optIn, body.events);
  if (!planned.send) {
    if (planned.reason === "opt_in_off") return json({ events: [], ok: true, stored: 0 });
    return json({ error: planned.reason, ok: false }, 400);
  }
  const stored = historyDatabase().saveLoopMetrics(planned.events);
  return json({ events: stored, ok: true, stored: stored.length }, 201);
}

function listLoopMetrics() {
  return json({ events: historyDatabase().listLoopMetrics(), ok: true });
}

function presentProjectTree(tree: ProjectTree, origin: string): ProjectTree {
  return {
    projects: tree.projects.map((project) => ({
      ...project,
      collections: project.collections.map((collection) => ({
        ...collection,
        sessions: collection.sessions
          .map((session) => presentSession(session, origin))
          .filter((session): session is Session => session !== null),
      })),
    })),
  };
}

function normalizedName(body: Record<string, unknown>) {
  return stringValue(body, "name").trim();
}

function projectIconValue(body: Record<string, unknown>) {
  return isProjectIcon(body.icon) ? body.icon : undefined;
}

function publicProject(id: string, origin: string) {
  return presentProjectTree(historyDatabase().getProjectTree(), origin).projects.find(
    (project) => project.id === id,
  ) || null;
}

function publicCollection(id: string, origin: string) {
  for (const project of presentProjectTree(historyDatabase().getProjectTree(), origin).projects) {
    const collection = project.collections.find((item) => item.id === id);
    if (collection) return collection;
  }
  return null;
}

// Pins carry review state per session, so the bundle gathers both: the sessions
// tagged with this batch and the status map the markdown filters on.
function publicBatch(id: string, origin: string) {
  const batch = historyDatabase().listBatches().find((item) => item.id === id);
  if (!batch) return null;
  const sessions: Session[] = [];
  const statusByPinId: Record<string, PinReviewStatus> = {};
  for (const project of presentProjectTree(historyDatabase().getProjectTree(), origin).projects) {
    for (const collection of project.collections) {
      for (const session of collection.sessions) {
        if (session.batchId !== id) continue;
        sessions.push(session);
        for (const review of visiblePinReviews(session.id)) {
          statusByPinId[review.pinId] = review.status;
        }
      }
    }
  }
  return { batch, sessions, statusByPinId };
}

// A36: the captures of one batch are filed and saved one at a time, so the
// second capture of a new batch finds the first one's session and follows it
// (A27) instead of asking the engine and splitting the batch. Captures
// without a batch, or of other batches, do not wait. A batch's queue goes
// away once it empties.
const batchQueues = new Map<string, Promise<unknown>>();

async function oneAtATimePerBatch<T>(batchId: string | null, run: () => Promise<T>): Promise<T> {
  if (!batchId) return run();
  const current = (batchQueues.get(batchId) ?? Promise.resolve()).then(run);
  const tail = current.catch(() => {});
  batchQueues.set(batchId, tail);
  try {
    return await current;
  } finally {
    if (batchQueues.get(batchId) === tail) batchQueues.delete(batchId);
  }
}

async function uploadShot(request: Request): Promise<Response> {
  const body = await readJson(request);
  const id = stringValue(body, "id") || stringValue(body, "captureId");
  const image = stringValue(body, "image");
  if (!id || !image) return json({ error: "id and image required" }, 400);
  let capture = null;
  if (body.page != null || body.pins != null || body.schemaVersion != null || body.captureId) {
    const parsed = visualCaptureFromBody(body, id);
    if (!parsed.ok) return parsed.response;
    capture = parsed.capture;
  }
  try {
    decodePngDataUrl(image);
  } catch {
    return json({ error: "invalid PNG image" }, 400);
  }
  const saved = await writeShot(id, image, rootPath());
  const preferences = readDeliveryPreferences(rootPath());
  return oneAtATimePerBatch(batchValue(body)?.id ?? null, () => fileAndSaveShot(request, body, id, capture, saved, preferences));
}

async function fileAndSaveShot(
  request: Request,
  body: Record<string, unknown>,
  id: string,
  capture: VisualCapture | null,
  saved: string,
  preferences: DeliveryPreferences,
): Promise<Response> {
  // F3.5: with the automatic destination on, the server files the new
  // capture and the body's collectionId is ignored (A27); without an
  // engine, or in doubt, it goes to the Inbox (A29). Without the AI
  // configured it goes there too, without asking anything (A45).
  let filed: FilingOutcome | null = null;
  if (capture && preferences.autoCaptureDestination) {
    filed = localAiConfigured(rootPath())
      ? await fileLocalCapture({
        batchId: batchValue(body)?.id ?? null,
        capture,
        db: historyDatabase() as HistoryDatabase & LocalPinIndexHistory,
        root: rootPath(),
      })
      : { filedBy: null, filing: { collectionId: null, confidence: 0, engine: "none", reason: "error" } };
  }
  const destination = historyDatabase().resolveDestination(
    filed
      ? filed.filing.collectionId ?? undefined
      : stringValue(body, "collectionId") || preferences.captureDestination?.collectionId,
  );
  // A chosen collection that disappeared before the save leaves the capture
  // in the Inbox, unmarked.
  if (filed && filed.filing.collectionId !== null && filed.filing.collectionId !== destination.collectionId) {
    filed = { filedBy: null, filing: { ...filed.filing, collectionId: null, reason: "error" } };
  }
  if (capture) {
    try {
      historyDatabase().saveSession({
        batchId: persistBatch(body)?.id ?? null,
        collectionId: destination.collectionId,
        createdAt: stringValue(body, "createdAt") || capture.createdAt,
        // Always explicit, so a re-upload never keeps an earlier mark.
        filedBy: filed?.filedBy ?? null,
        id: capture.captureId,
        page: capture.page,
        pins: capture.pins,
        privacy: capture.privacy,
        reproduction: capture.reproduction,
        shotId: id,
        shotPath: saved,
        includeScreenshot: booleanValue(
          body,
          "includeScreenshot",
          preferences.includeScreenshot,
        ),
        warnings: capture.warnings,
      });
    } catch (error) {
      if (error instanceof VisualContextError) return json(visualContextErrorBody(error), 400);
      throw error;
    }
  }
  const origin = new URL(request.url).origin;
  return json({
    destination,
    ...(filed ? { filing: filed.filing } : {}),
    isPermanent: true,
    markdownUrl: `${origin}/v/${id}.md`,
    ok: true,
    path: saved,
    plan: "free",
    shotUrl: `${origin}/shots/${id}.png`,
    viewerUrl: `${origin}/v/${id}.md`,
  }, 201);
}

async function saveHistory(request: Request): Promise<Response> {
  const body = await readJson(request);
  const destination = historyDatabase().resolveDestination(stringValue(body, "collectionId"));
  const id = stringValue(body, "id") || stringValue(body, "captureId") || generateNanoId();
  const parsed = visualCaptureFromBody(body, id);
  if (!parsed.ok) return parsed.response;
  // The stored shot path is later used for file cleanup, so only accept the
  // canonical shot file of this session's shot identity; reject before any
  // mutation.
  const shotPath = stringValue(body, "shotPath");
  if (shotPath && !isUsableSessionShotPath(shotPath, stringValue(body, "shotId") || id)) {
    return json({ error: "invalid shotPath" }, 400);
  }
  try {
    const session = historyDatabase().saveSession({
      batchId: persistBatch(body)?.id ?? null,
      collectionId: destination.collectionId,
      createdAt: stringValue(body, "createdAt") || parsed.capture.createdAt,
      id: parsed.capture.captureId,
      page: parsed.capture.page,
      pins: parsed.capture.pins,
      privacy: parsed.capture.privacy,
      reproduction: parsed.capture.reproduction,
      shotId: stringValue(body, "shotId"),
      shotPath,
      includeScreenshot: booleanValue(
        body,
        "includeScreenshot",
        readDeliveryPreferences(rootPath()).includeScreenshot,
      ),
      warnings: parsed.capture.warnings,
    });
    return json({ destination, ok: true, session: presentSession(session, new URL(request.url).origin) }, 201);
  } catch (error) {
    if (error instanceof VisualContextError) return json(visualContextErrorBody(error), 400);
    throw error;
  }
}

async function updateSessionFields(request: Request, id: string, origin: string) {
  const database = historyDatabase();
  const existing = database.getSession(id);
  if (!existing) return json({ error: "not found" }, 404);
  const raw = await request.text();
  if (raw.length > SESSION_PATCH_MAX_BYTES) return json({ error: "payload too large" }, 413);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return json({ error: "invalid payload" }, 400);
    body = parsed;
  } catch {
    return json({ error: "invalid payload" }, 400);
  }
  const patched = applySessionPatch(existing, body);
  if (!patched) return json({ error: "invalid session patch" }, 400);
  const saved = database.saveSession({
    batchId: existing.batchId ?? null,
    collectionId: existing.collectionId,
    createdAt: existing.createdAt,
    id: existing.id,
    includeScreenshot: existing.includeScreenshot,
    page: existing.page,
    pins: patched.pins,
    privacy: existing.privacy,
    reproduction: patched.reproduction,
    shotId: existing.shotId ?? null,
    shotPath: existing.shotPath ?? null,
  });
  return json({ ok: true, session: presentSession(saved, origin) });
}

async function deleteHistory(id: string) {
  const database = historyDatabase();
  const existing = database.getSession(id);
  if (!existing) return json({ error: "not found" }, 404);
  // Corrupted or legacy shotPaths that escape the shots root, or that point
  // at a file this session does not own, are skipped: the session row is
  // still deleted and no unrelated file is removed.
  await removeSessionShotFile(database, existing);
  return json({ deleted: database.deleteSession(id), ok: true });
}

export async function authorizeHistoryRequest(request: Request) {
  return localApiRequestAllowed(request);
}

export async function handleApiRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return localApiPreflightResponse(request);
  const denied = await denyUnauthorizedLocalApi(request);
  if (denied) return denied;
  return withLocalApiHeaders(request, await withHistoryRequest(request, () => routeLocalApi(request)));
}

// A request, whatever it awaits along the way, is one shared use of the
// history database (#161): it starts once a confirmed proposal's
// transaction ended and holds the next back until it answers, so it never
// reads uncommitted state nor has a write refused. The assistant routes
// gate each store and reader call instead: a confirm runs the transaction
// itself. Without a database the request runs as it is (it fails as before).
function withHistoryRequest(request: Request, route: () => Promise<Response>): Promise<Response> {
  if (isAssistantPath(new URL(request.url).pathname)) return route();
  let database: HistoryDatabase;
  try {
    database = historyDatabase();
  } catch {
    return route();
  }
  return database.withHistory(route);
}

async function routeLocalApi(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { method } = request;
  const path = url.pathname;
  if (path === "/api/mcp") return handleLocalMcpRequest(request, historyDatabase());
  if (isAssistantPath(path)) {
    // Building the deps opens the history database; a failure there gets the
    // same sanitized answer as a failure inside the routes.
    let deps: ReturnType<typeof localAssistantDeps>;
    try {
      deps = localAssistantDeps(request);
    } catch {
      return assistantUnavailableResponse();
    }
    const assistantResponse = await handleAssistantRequest(request, deps);
    if (assistantResponse) return assistantResponse;
  }
  const isLocalAiRoute = path.startsWith("/api/ai/");
  if (isLocalAiRoute) {
    const aiResponse = await handleLocalAiRequest(request, rootPath(), historyDatabase());
    if (aiResponse) return aiResponse;
  }
  if (method === "GET" && path === "/api/local/capability") {
    const store = await readOrCreateLocalCapability();
    return json({ token: store.current.secret });
  }
  if (method === "POST" && path === "/api/local/capability/rotate") {
    const next = await rotateLocalCapability(capabilitySecretFromRequest(request));
    return next ? json({ token: next.current.secret }) : unauthorizedLocalApiResponse(request);
  }
  if (method === "POST" && path === "/api/local/capability/revoke") {
    const revoked = await revokeLocalCapability(capabilitySecretFromRequest(request));
    return revoked ? json({ ok: true }) : unauthorizedLocalApiResponse(request);
  }
  if (method === "GET" && path === "/api/health") {
    return json(localHealthDiscoveryBody(import.meta.env.VITE_PINAR_VERSION ?? ""));
  }
  if (method === "GET" && path === "/api/auth/session") {
    return json({ session: { kind: "local", plan: "free" } }, 200, { "Cache-Control": "no-store" });
  }
  if (method === "GET" && path === "/api/preferences") {
    return json({
      ok: true,
      ...readDeliveryPreferences(rootPath()),
      autoCaptureDestinationAvailable: await localAutoCaptureDestinationAvailable(rootPath()),
    });
  }
  if (method === "PATCH" && path === "/api/preferences") {
    return json({
      ok: true,
      ...writeDeliveryPreferences(await readJson(request), rootPath()),
      autoCaptureDestinationAvailable: await localAutoCaptureDestinationAvailable(rootPath()),
    });
  }
  if (method === "POST" && path === "/api/auth/logout") return json({ ok: true });
  if (method === "POST" && path === "/api/shots") return uploadShot(request);
  if (method === "POST" && path === "/api/history") return saveHistory(request);
  if (method === "POST" && path === "/api/agent-executions") return publishAgentExecution();
  if (method === "POST" && path === "/api/loop-metrics") return publishLoopMetrics(request);
  if (method === "GET" && path === "/api/loop-metrics") return listLoopMetrics();
  if (method === "GET" && path.startsWith("/api/public/projects/")) {
    const project = publicProject(
      decodeURIComponent(path.slice("/api/public/projects/".length)),
      url.origin,
    );
    return project ? json({ ok: true, project }) : json({ error: "not found" }, 404);
  }
  if (method === "GET" && path.startsWith("/api/public/collections/")) {
    const collection = publicCollection(
      decodeURIComponent(path.slice("/api/public/collections/".length)),
      url.origin,
    );
    return collection ? json({ collection, ok: true }) : json({ error: "not found" }, 404);
  }
  if (method === "GET" && path === "/api/export") return exportLocalData();
  if (method === "GET" && path === "/api/project-tree") {
    return json({ ok: true, tree: presentProjectTree(historyDatabase().getProjectTree(), url.origin) });
  }
  if (method === "GET" && path === "/api/batches") {
    return json({ batches: historyDatabase().listBatches(), ok: true });
  }
  const batchFinishMatch = path.match(/^\/api\/batches\/([^/]+)\/finish$/);
  const batchMarkdownMatch = path.match(/^\/api\/batches\/([^/]+)\/markdown$/);
  if (batchMarkdownMatch && method === "GET") {
    const origin = new URL(request.url).origin;
    const bundle = publicBatch(decodeURIComponent(batchMarkdownMatch[1]), origin);
    if (!bundle) return json({ error: "Session not found" }, 404);
    const preferences = readDeliveryPreferences(rootPath());
    const includeViewerContent = includeViewerContentForRequest(request, preferences);
    const viewerContent = includeViewerContent
      ? {
        // Agent feedback stays out of Local handoffs: only human reviews shape the bundle.
        executions: Object.fromEntries(bundle.sessions.map((session) => [session.id, []])),
        reviews: Object.fromEntries(bundle.sessions.map((session) => [session.id, visiblePinReviews(session.id)])),
      }
      : undefined;
    return text(formatBatchMarkdown(bundle.batch, bundle.sessions, bundle.statusByPinId, origin, {
      ...preferences,
      includeViewerContent,
      language: preferences.language ?? "en",
      viewerContent,
    }), 200, { "Cache-Control": "no-store", "Content-Type": "text/markdown; charset=utf-8" });
  }
  if (batchFinishMatch && method === "POST") {
    const body = await readJson(request);
    const finishedAt = stringValue(body, "finishedAt") || new Date().toISOString();
    const batch = historyDatabase().finishBatch(
      decodeURIComponent(batchFinishMatch[1]),
      finishedAt,
    );
    return batch ? json({ batch, ok: true }) : json({ error: "batch not found" }, 404);
  }
  const batchMatch = path.match(/^\/api\/batches\/([^/]+)$/);
  if (batchMatch && method === "DELETE") {
    const deleted = historyDatabase().deleteBatch(decodeURIComponent(batchMatch[1]));
    return deleted ? json({ ok: true }) : json({ error: "batch not found" }, 404);
  }
  if (method === "GET" && path === "/api/projects") {
    return json({ ok: true, projects: historyDatabase().listProjects() });
  }
  if (method === "POST" && path === "/api/projects") {
    const body = await readJson(request);
    const name = normalizedName(body);
    return name
      ? json({
          ok: true,
          project: historyDatabase().createProject(
            name,
            projectIconValue(body) ?? DEFAULT_PROJECT_ICON,
          ),
        }, 201)
      : json({ error: "name required" }, 400);
  }
  if (method === "POST" && path === "/api/projects/reorder") {
    const body = await readJson(request);
    return json({ ok: true, projects: historyDatabase().reorderProjects(stringArrayValue(body, "ids")) });
  }
  const projectCollectionsMatch = path.match(/^\/api\/projects\/([^/]+)\/collections$/);
  if (projectCollectionsMatch && method === "GET") {
    const projectId = decodeURIComponent(projectCollectionsMatch[1]);
    return json({ collections: historyDatabase().listCollections(projectId), ok: true });
  }
  if (projectCollectionsMatch && method === "POST") {
    const projectId = decodeURIComponent(projectCollectionsMatch[1]);
    const body = await readJson(request);
    const name = normalizedName(body);
    if (!name) return json({ error: "name required" }, 400);
    const parentId = stringValue(body, "parentId") || null;
    const collection = historyDatabase().createCollection(projectId, name, parentId);
    return collection ? json({ collection, ok: true }, 201) : json({ error: "project not found" }, 404);
  }
  const collectionReorderMatch = path.match(/^\/api\/projects\/([^/]+)\/collections\/reorder$/);
  if (collectionReorderMatch && method === "POST") {
    const projectId = decodeURIComponent(collectionReorderMatch[1]);
    const body = await readJson(request);
    const collections = historyDatabase().reorderCollections(
      projectId,
      collectionPlacementsValue(body),
    );
    return collections
      ? json({ collections, ok: true })
      : json({ error: "invalid collection hierarchy" }, 400);
  }
  const projectMatch = path.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch && method === "PATCH") {
    const body = await readJson(request);
    const name = normalizedName(body);
    if (!name) return json({ error: "name required" }, 400);
    const project = historyDatabase().updateProject(
      decodeURIComponent(projectMatch[1]),
      name,
      projectIconValue(body),
    );
    return project ? json({ ok: true, project }) : json({ error: "project not found" }, 404);
  }
  if (projectMatch && method === "DELETE") {
    const deleted = historyDatabase().deleteProject(decodeURIComponent(projectMatch[1]));
    return deleted ? json({ deleted, ok: true }) : json({ error: "protected or not found" }, 409);
  }
  const collectionMatch = path.match(/^\/api\/collections\/([^/]+)$/);
  if (collectionMatch && method === "GET") {
    const collection = publicCollection(decodeURIComponent(collectionMatch[1]), url.origin);
    return collection ? json({ collection, ok: true }) : json({ error: "not found" }, 404);
  }
  if (collectionMatch && method === "PATCH") {
    const body = await readJson(request);
    const name = normalizedName(body);
    if (!name) return json({ error: "name required" }, 400);
    const collection = historyDatabase().updateCollection(decodeURIComponent(collectionMatch[1]), name);
    return collection ? json({ collection, ok: true }) : json({ error: "collection not found" }, 404);
  }
  if (collectionMatch && method === "DELETE") {
    const deleted = historyDatabase().deleteCollection(decodeURIComponent(collectionMatch[1]));
    return deleted ? json({ deleted, ok: true }) : json({ error: "protected or not found" }, 409);
  }
  const pinCommentMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)\/comments$/);
  if (pinCommentMatch && method === "POST") {
    return createPinComment(
      request,
      decodeURIComponent(pinCommentMatch[1]),
      decodeURIComponent(pinCommentMatch[2]),
    );
  }
  const pinCommentEditMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)\/comments\/([^/]+)$/);
  if (pinCommentEditMatch && method === "PATCH") {
    return editPinComment(
      request,
      decodeURIComponent(pinCommentEditMatch[1]),
      decodeURIComponent(pinCommentEditMatch[2]),
      decodeURIComponent(pinCommentEditMatch[3]),
    );
  }
  if (pinCommentEditMatch && method === "DELETE") {
    try {
      historyDatabase().deletePinComment(
        decodeURIComponent(pinCommentEditMatch[1]),
        decodeURIComponent(pinCommentEditMatch[2]),
        decodeURIComponent(pinCommentEditMatch[3]),
      );
      return json({ ok: true });
    } catch (error) {
      if (error instanceof PinReviewError) {
        return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
      }
      throw error;
    }
  }
  const pinNoteMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)$/);
  if (pinNoteMatch && method === "PATCH") {
    return editPinNote(
      request,
      decodeURIComponent(pinNoteMatch[1]),
      decodeURIComponent(pinNoteMatch[2]),
    );
  }
  const pinReviewMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)\/review$/);
  if (pinReviewMatch && method === "POST") {
    return reviewPin(
      request,
      decodeURIComponent(pinReviewMatch[1]),
      decodeURIComponent(pinReviewMatch[2]),
    );
  }
  const sessionMoveMatch = path.match(/^\/api\/sessions\/([^/]+)\/move$/);
  if (sessionMoveMatch && method === "POST") {
    const body = await readJson(request);
    const collectionId = stringValue(body, "collectionId");
    if (!collectionId) return json({ error: "collectionId required" }, 400);
    const session = historyDatabase().moveSession(
      decodeURIComponent(sessionMoveMatch[1]),
      collectionId,
    );
    return session
      ? json({ ok: true, session: presentSession(session, url.origin) })
      : json({ error: "session or collection not found" }, 404);
  }
  const sessionReorderMatch = path.match(/^\/api\/collections\/([^/]+)\/sessions\/reorder$/);
  if (sessionReorderMatch && method === "POST") {
    const collectionId = decodeURIComponent(sessionReorderMatch[1]);
    const body = await readJson(request);
    const sessions = historyDatabase().reorderSessions(collectionId, stringArrayValue(body, "ids"))
      .map((session) => presentSession(session, url.origin));
    return json({ ok: true, sessions });
  }
  if (method === "GET" && path === "/api/history") {
    const limit = Number(url.searchParams.get("limit")) || 50;
    const offset = Number(url.searchParams.get("offset")) || 0;
    const query = url.searchParams.get("q") || "";
    const collectionId = url.searchParams.get("collectionId") || "";
    const batchId = url.searchParams.get("batchId") || "";
    const sessions = historyDatabase().listSessions({ batchId, collectionId, limit, offset, query }).map((session) => {
      return presentSession(session, url.origin);
    });
    return json({ ok: true, sessions });
  }
  const sessionMatch = path.match(/^\/api\/sessions\/([^/]+)$/);
  if (sessionMatch && method === "PATCH") {
    return updateSessionFields(request, decodeURIComponent(sessionMatch[1]), url.origin);
  }
  const sessionMarkdownMatch = path.match(/^\/api\/sessions\/([^/]+)\/markdown$/);
  if (sessionMarkdownMatch && method === "GET") {
    const id = decodeURIComponent(sessionMarkdownMatch[1]);
    const session = presentSession(historyDatabase().getSession(id), url.origin);
    if (!session) return text("Session not found", 404);
    const preferences = readDeliveryPreferences(rootPath());
    return text(
      formatSessionHandoffMarkdown(
        session,
        `${url.origin}/v/${id}`,
        [],
        visiblePinReviews(id),
        { ...preferences, includeViewerContent: includeViewerContentForRequest(request, preferences) },
      ),
      200,
      { "Cache-Control": "no-store", "Content-Type": "text/markdown; charset=utf-8" },
    );
  }
  if (method === "GET" && path.startsWith("/api/sessions/")) {
    const id = decodeURIComponent(path.slice("/api/sessions/".length));
    return sessionPayload(historyDatabase().getSession(id), url.origin);
  }
  if (method === "GET" && path.startsWith("/api/history/")) {
    const id = decodeURIComponent(path.slice("/api/history/".length));
    return sessionPayload(historyDatabase().getSession(id), url.origin);
  }
  if (method === "DELETE" && path.startsWith("/api/history/")) {
    return deleteHistory(decodeURIComponent(path.slice("/api/history/".length)));
  }
  return json({ error: "not found" }, 404);
}

export async function handlePublicRequest(request: Request): Promise<Response> {
  return withHistoryRequest(request, () => routePublicRequest(request));
}

async function routePublicRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname.startsWith("/shots/")) {
    const rawId = basename(decodeURIComponent(url.pathname));
    const stem = rawId.replace(/\.png$/, "");
    const root = rootPath();
    const candidates = [
      join(shotsDir(root), `${stem}.png`),
      join(shotsDir(root), rawId),
      join(root, `${stem}.png`),
      join(root, rawId),
    ];
    const path = candidates.find(existsSync);
    if (!path) return json({ error: "shot not found" }, 404);
    return new Response(await readFile(path), {
      headers: headers({ "Cache-Control": "no-store", "Content-Type": "image/png" }),
    });
  }
  if (request.method === "GET" && url.pathname.startsWith("/v/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/v/".length));
    if (!rawId.endsWith(".md")) return json({ error: "not found" }, 404);
    const id = rawId.slice(0, -3);
    const session = presentSession(historyDatabase().getSession(id), url.origin);
    if (!session) return text("Session not found", 404);
    const delivery = readDeliveryPreferences(rootPath());
    return text(
      formatSessionMarkdown(
        session,
        `${url.origin}/v/${id}`,
        [],
        visiblePinReviews(id),
        delivery,
      ),
      200,
      {
        "Cache-Control": "public, max-age=60",
        "Content-Type": "text/markdown; charset=utf-8",
      },
    );
  }
  if (request.method === "GET" && url.pathname.startsWith("/p/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/p/".length));
    if (!rawId.endsWith(".md")) return json({ error: "not found" }, 404);
    const project = publicProject(rawId.slice(0, -3), url.origin);
    return project
      ? text(formatProjectMarkdown(project, url.origin, readDeliveryPreferences(rootPath())), 200, {
        "Cache-Control": "public, max-age=60",
        "Content-Type": "text/markdown; charset=utf-8",
      })
      : text("Project not found", 404);
  }
  if (request.method === "GET" && url.pathname.startsWith("/c/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/c/".length));
    if (!rawId.endsWith(".md")) return json({ error: "not found" }, 404);
    const collection = publicCollection(rawId.slice(0, -3), url.origin);
    return collection
      ? text(formatCollectionMarkdown(collection, url.origin, readDeliveryPreferences(rootPath())), 200, {
        "Cache-Control": "public, max-age=60",
        "Content-Type": "text/markdown; charset=utf-8",
      })
      : text("Collection not found", 404);
  }
  if (request.method === "GET" && url.pathname.startsWith("/b/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/b/".length));
    if (!rawId.endsWith(".md")) return json({ error: "not found" }, 404);
    const bundle = publicBatch(rawId.slice(0, -3), url.origin);
    const preferences = readDeliveryPreferences(rootPath());
    return bundle
      ? text(
        formatBatchMarkdown(bundle.batch, bundle.sessions, bundle.statusByPinId, url.origin, {
          ...preferences,
          includeViewerContent: false,
          language: preferences.language ?? "en",
        }),
        200,
        { "Cache-Control": "no-store", "Content-Type": "text/markdown; charset=utf-8" },
      )
      : text("Batch not found", 404);
  }
  if (request.method === "GET" && (url.pathname === "/install.sh" || url.pathname === "/install.ps1")) {
    return installerResponse(url.pathname) || json({ error: "not found" }, 404);
  }
  return json({ error: "not found" }, 404);
}

export function resetLocalApiForTests() {
  activeDatabase?.close();
  activeDatabase = null;
  activeRoot = "";
  resetLocalCapabilityForTests();
  resetLocalAiForTests();
}

export function authorizeAppRequest(_request?: Request) {
  return true;
}
