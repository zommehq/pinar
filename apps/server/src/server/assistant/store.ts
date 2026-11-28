import type { AssistantAsk } from "../../components/assistant/assistant-client";
import type { AssistantBatchPreview } from "./batch-projection";
import { generateNanoId } from "@pinar/shared";
import { ASSISTANT_TURN_TOTAL_MAX_MS } from "./deadline";

export type AssistantRole = "user" | "assistant";
export type AssistantMessageStatus = "final" | "error" | "running" | "stopped";

export interface AssistantThread {
  createdAt: string;
  id: string;
  title: string;
  updatedAt: string;
}

// The tokens the provider reported for a turn's answer.
export interface AssistantMessageUsage {
  inputTokens: number;
  outputTokens: number;
}

// What a turn's answer row holds instead when a Stop recorded before the
// write makes it "stopped": the text streamed so far and the usage reported,
// with no error code (an error's own row keeps neither).
export interface AssistantStoppedSnapshot {
  text: string;
  usage: AssistantMessageUsage | null;
}

export interface AssistantMessage {
  ask: AssistantAsk | null;
  createdAt: string;
  errorCode: string | null;
  id: string;
  role: AssistantRole;
  status: AssistantMessageStatus;
  text: string;
  threadId: string;
  // Internal to the server history builder: true when this row's text is the
  // questions joined by the fallback, false when the model wrote it. Absent
  // on legacy rows; never sent to the client.
  askTextFallback?: boolean;
  // Written with a turn's answer, never listed: the usage the provider
  // reported (null: none), which settles the turn's credits when its own
  // settlement failed (the reservation sweeper).
  usage?: AssistantMessageUsage | null;
  // Written with a turn's answer, never listed: the row's content if it is
  // kept "stopped" (by default the message's own text and usage).
  stopped?: AssistantStoppedSnapshot;
}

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
  /** Safe preview, persisted in display_json; absent on legacy records. */
  batch?: AssistantBatchPreview;
  /** Key suffix: the UI shows t(`assistant.proposal.${action}`, params). */
  action: string;
  params: Record<string, string | number>;
}

/** What the store keeps. */
export interface AssistantProposalRecord {
  args: Record<string, unknown>;
  createdAt: string;
  display: AssistantProposalDisplay;
  errorCode: AssistantProposalErrorCode | null;
  executedAt: string | null;
  expiresAt: string;
  /** sha256 hex of the canonical JSON of the state read in prepare. */
  fingerprint: string;
  id: string; // apr_ + nanoid(24)
  /**
   * The lease of the step running it (#161): a new id with each claim
   * (`proposed -> executing`, `executed -> undoing`) and with a recovery.
   * The step's writes land only while it still holds it. Absent: none yet.
   */
  leaseId?: string | null;
  messageId: string; // assistant message of the turn that proposed
  result: unknown | null; // only ids and counts, never raw text
  risk: AssistantProposalRisk;
  status: AssistantProposalStatus;
  summary: string; // English plain text for the model, without ids
  threadId: string;
  tool: string; // MCP name, e.g. "pinar.move_session" or "pinar.move_sessions"
  undo: AssistantUndoPlan | null;
  undoExpiresAt: string | null;
  updatedAt: string;
}

export interface AssistantUndoPlan {
  /** MCP calls in order. Ids created by the execution are filled after it. */
  calls: Array<{ args: Record<string, unknown>; tool: string }>;
  /** Fingerprint of the state right after the execution; undo refuses when the current state differs. */
  postFingerprint: string;
}

/** What a receipt records of the step it belongs to: a confirmed proposal's execution or its undo. */
export type AssistantProposalReceiptPhase = "execute" | "undo";

/**
 * What an execution leaves behind when its final write is lost: the result
 * the final write would have recorded (a creation's id is named before the
 * write). A move_sessions result is rebuilt from its receipts instead, and
 * its intent holds the order of every collection the moves touch, read
 * before them, from which recovery composes the undo of the moves that
 * committed.
 */
export interface AssistantProposalIntent {
  orders?: Record<string, string[] | null>;
  result: unknown | null;
}

/**
 * Proof that part of a proposal's effect committed, written in the same
 * transaction (Local) or the same D1 batch (Cloud) as that part. `item` is
 * "" for a single MCP call, the session id for one move of
 * pinar.move_sessions, and the call index ("0", "1", ...) for an undo call.
 * `undo` is the undo plan computed before the effect, from the revalidated
 * state and the arguments, with the fingerprint of the state expected right
 * after it; it commits with the effect, and recovery offers an undo only
 * with it. A move_sessions receipt holds the inverse of its own move.
 */
export interface AssistantProposalReceipt {
  createdAt: string;
  intent: AssistantProposalIntent | null;
  item: string;
  phase: AssistantProposalReceiptPhase;
  proposalId: string;
  undo: AssistantUndoPlan | null;
}

/**
 * A step's first write found the state it revalidated changed since (a
 * precondition guard aborted its batch, so nothing of it committed): a
 * confirm fails with proposal_stale, an undo with undo_stale.
 */
export class AssistantStateChangedError extends Error {
  constructor() {
    super("The state changed since the proposal step checked it");
    this.name = "AssistantStateChangedError";
  }
}

/** The status a proposal holds while a step of `phase` runs: its writes land only in that status. */
export function assistantStepStatus(phase: AssistantProposalReceiptPhase): AssistantProposalStatus {
  return phase === "undo" ? "undoing" : "executing";
}

/** What a receipt records of one MCP call: computed before the call, written with its writes. */
export interface AssistantReceiptContents {
  intent: AssistantProposalIntent | null;
  undo: AssistantUndoPlan | null;
}

/**
 * The values a handler decides itself that an undo plan depends on: the
 * number a new pin gets, the collection a session without one lands in.
 */
export interface AssistantDecidedValues {
  collectionId?: string;
  pinNumber?: number;
}

export type AssistantProposalPatch = Partial<
  Pick<AssistantProposalRecord, "errorCode" | "executedAt" | "leaseId" | "result" | "undo" | "undoExpiresAt">
>;

/** Private, persisted in result_json; only childId is eligible for public projection. */
export interface AssistantBatchRevision {
  childId: string;
  removedItemKeys: string[];
}
export interface AssistantReviseProposalInput {
  parent: AssistantProposalRecord;
  child: AssistantProposalRecord;
  now: string;
  result: Record<string, unknown> & { batchRevision: AssistantBatchRevision };
}

export interface AssistantTransitionProposalInput {
  from: AssistantProposalStatus[];
  id: string;
  now: string;
  patch?: AssistantProposalPatch;
  /** The named column must be greater than `now`, or the transition returns null. */
  requireBefore?: "expiresAt" | "undoExpiresAt";
  /** When present, the stored lease must equal it (null: no lease), or the transition returns null. */
  requireLease?: string | null;
  to: AssistantProposalStatus;
}

// Past the turn's 240 s budget, a running turn whose instance died never
// writes its answer; the grace covers the final write after the budget.
export const ASSISTANT_TURN_ABANDON_GRACE_MS = 30_000;
export const ASSISTANT_TURN_ABANDONED_AFTER_MS = ASSISTANT_TURN_TOTAL_MAX_MS + ASSISTANT_TURN_ABANDON_GRACE_MS;
// The code an abandoned running turn is closed with when a new turn takes
// its thread over (the same code as a turn that ran out of time).
export const ASSISTANT_TURN_ABANDONED_CODE = "ASSISTANT_TURN_TIMEOUT";

/** A running turn started at or before this instant is abandoned for a turn starting at `createdAt`. */
export function assistantTurnAbandonedBefore(createdAt: string): string {
  return new Date(Date.parse(createdAt) - ASSISTANT_TURN_ABANDONED_AFTER_MS).toISOString();
}

export interface AssistantListMessagesInput {
  includeRunning?: boolean;
  limit: number;
}

export interface AssistantStore {
  /** Removes the running claim of a turn that never streamed. */
  discardTurn(threadId: string, turnId: string): Promise<void>;
  /**
   * Atomically claims the thread across instances. An abandoned running turn
   * (see ASSISTANT_TURN_ABANDONED_AFTER_MS) is closed as an error in the same
   * write; a fresh one makes the claim fail.
   */
  startTurn(message: AssistantMessage): Promise<boolean>;
  requestTurnStop(threadId: string, turnId: string, now: string): Promise<boolean>;
  isTurnStopRequested(threadId: string, turnId: string): Promise<boolean>;
  /**
   * Inserts the message (including its `ask`) and stamps `thread.updatedAt = message.createdAt`.
   * The answer of a turn replaces its running row only while it is still running.
   * Resolves to whether the write landed: false when the row was no longer
   * running (taken over, or closed by the sweeper), so the answer was ignored.
   */
  appendMessage(message: AssistantMessage): Promise<boolean>;
  createThread(input: { id: string; now: string; title: string }): Promise<AssistantThread>;
  /** Deletes the messages and proposals with it; resolves to false when the thread did not exist. */
  deleteThread(id: string): Promise<boolean>;
  getThread(id: string): Promise<AssistantThread | null>;
  /**
   * The N most recent messages, in chronological order. A running turn's row
   * is left out unless `includeRunning` (the thread detail shows it as still
   * answering; the turn's history never reads it).
   */
  listMessages(threadId: string, input: AssistantListMessagesInput): Promise<AssistantMessage[]>;
  /** Newest first, by `updatedAt`. */
  listThreads(input: { limit: number; offset: number }): Promise<AssistantThread[]>;
  createProposal(record: AssistantProposalRecord): Promise<void>;
  /** Atomic CAS + child insertion, including for final/stopped messages. null on a lost race. */
  reviseProposal(input: AssistantReviseProposalInput): Promise<AssistantProposalRecord | null>;
  getProposal(id: string): Promise<AssistantProposalRecord | null>;
  /** Proposals of a thread, createdAt asc then id asc. */
  listProposals(threadId: string): Promise<AssistantProposalRecord[]>;
  /** Atomic compare-and-set. null when the id does not exist or the status is not in `from` (or the expiry guard fails). */
  transitionProposal(input: AssistantTransitionProposalInput): Promise<AssistantProposalRecord | null>;
  /** The receipts of one phase of a proposal, oldest first. */
  listProposalReceipts(proposalId: string, phase: AssistantProposalReceiptPhase): Promise<AssistantProposalReceipt[]>;
  /**
   * Writes a receipt once, while the proposal still holds `leaseId`: a second
   * one for the same proposal, phase and item, or one from a step that lost
   * its lease, changes nothing.
   */
  recordProposalReceipt(receipt: AssistantProposalReceipt, leaseId: string): Promise<void>;
}

export const ASSISTANT_THREAD_ID_PATTERN = /^ath_[0-9A-Za-z_-]{24}$/;
export const ASSISTANT_MESSAGE_ID_PATTERN = /^amg_[0-9A-Za-z_-]{24}$/;
export const ASSISTANT_PROPOSAL_ID_PATTERN = /^apr_[0-9A-Za-z_-]{24}$/;

export function newAssistantThreadId(): string {
  return `ath_${generateNanoId(24)}`;
}

export function newAssistantMessageId(): string {
  return `amg_${generateNanoId(24)}`;
}

export function newAssistantProposalId(): string {
  return `apr_${generateNanoId(24)}`;
}

/** Title ceiling, counted in graphemes (perceived characters), not UTF-16 units. */
export const ASSISTANT_TITLE_MAX = 80;

// Code points that never start a perceived character: combining marks,
// variation selectors, emoji skin-tone modifiers, tags and the zero-width
// joiner.
const GRAPHEME_EXTEND = /^(?:\p{M}|[‍︀-️\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}])$/u;
const REGIONAL_INDICATOR = /^[\u{1f1e6}-\u{1f1ff}]$/u;

/**
 * Splits text into graphemes via `Intl.Segmenter` when available. The
 * fallback groups code points itself: extending code points join the
 * previous one, a code point after a zero-width joiner joins it, and
 * regional indicators pair into flags. It covers the clusters a title cut
 * can meet (accents, ZWJ emoji, flags) without the full Unicode rules.
 */
function graphemePieces(text: string): string[] {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
    return Array.from(segmenter.segment(text), (segment) => segment.segment);
  }
  const pieces: string[] = [];
  let previous = "";
  let openFlag = false;
  for (const point of text) {
    const joins = pieces.length > 0
      && (GRAPHEME_EXTEND.test(point) || previous === "‍" || (openFlag && REGIONAL_INDICATOR.test(point)));
    if (joins) {
      pieces[pieces.length - 1] += point;
      openFlag = false;
    } else {
      pieces.push(point);
      openFlag = REGIONAL_INDICATOR.test(point);
    }
    previous = point;
  }
  return pieces;
}

/**
 * Thread title derived from the first message: whitespace runs collapse to a
 * single space, the ends are trimmed, and text longer than
 * `ASSISTANT_TITLE_MAX` graphemes is cut to 79 graphemes plus an ellipsis
 * (80 total). Empty text becomes "…". The cut never splits a grapheme
 * (emoji, combining marks).
 */
export function assistantThreadTitle(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (!collapsed) return "…";
  const pieces = graphemePieces(collapsed);
  if (pieces.length <= ASSISTANT_TITLE_MAX) return collapsed;
  return `${pieces.slice(0, ASSISTANT_TITLE_MAX - 1).join("")}…`;
}
