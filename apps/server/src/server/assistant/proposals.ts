import { AssistantBatchInterruptedError } from "./batch-execution";
import { batchRevisionChild, batchFamily, batchItemKey, batchPreview, publicBatch, type AssistantBatchOutcomes, type AssistantProposalBatch } from "./batch-projection";
// Write proposals of the assistant.
//
// A write tool call never runs during the turn: it becomes a proposal the
// person confirms. This module prepares a proposal (reads the current state,
// builds the person's text and the undo plan) and runs the confirmation,
// the rejection and the undo over the store, the state reader and the MCP
// tool host:
// - prepare reads through AssistantStateReader; its fingerprint is the
//   sha256 of the canonical JSON of the values it used (display, undo plan
//   and preconditions beyond existence);
// - confirm claims `proposed -> executing` atomically in the store, then
//   runs one step through an AssistantProposalWriter: it prepares again (a
//   different fingerprint fails with proposal_stale and the host is never
//   called), executes through the same MCP handler and records the outcome;
// - undo claims `executed -> undoing` atomically, then runs one step that
//   compares the current state of every entity the undo calls touch with the
//   postFingerprint recorded right after the execution, and only then calls
//   the host.
//
// Atomicity of a step (#161). Every MCP call of a step leaves a receipt
// keyed by the proposal id (store.ts AssistantProposalReceipt) that commits
// with the call's writes; an execution receipt also carries the intent (the
// result the final write records). Per surface:
// - Local (local-deps.ts): the whole step runs in one SQLite transaction
//   (history.mjs runAssistantTransaction) that holds the database alone:
//   revalidation, effect, receipts and final write commit together or not
//   at all, for every tool. The only effect outside it is the screenshot
//   file of a deleted session, removed after the commit;
// - Cloud with D1 (cloud-api.ts cloudAssistantProposalWriter): the handlers
//   interleave reads and writes over many functions, so the effect is not
//   rebuilt as statements; instead every D1 batch of the effect that writes
//   the tool's own tables carries the receipt, aborts when one of those
//   writes changed no row, and aborts when the step lost its lease
//   (effects-cloud.ts). A creation names its id before the write, so the
//   receipt's intent already holds it. The revalidation and the final write
//   are separate D1 round trips: a change between the revalidation and the
//   effect is caught only by those guards;
// - pinar.move_sessions writes one receipt per moved session, so an
//   interrupted batch leaves a record of exactly what moved (Local: the
//   whole batch is one transaction);
// - leases: each claim stores a new lease id; the step checks it (and its
//   deadline, ASSISTANT_STEP_DEADLINE_MS) before each MCP call, and its
//   receipts and final write only land while the proposal still holds it;
// - the undo plan before the effect: each reversible call computes, from
//   the revalidated state and its arguments, the undo calls and the state
//   they will read right after it (text arguments trimmed, as every handler
//   stores them; a creation's id named before the write; a moved session
//   at the end of its new collection; reorder_collections listed parents
//   first, as both readers list it), and writes them in its receipt, in the
//   same commit as the effect. A move_sessions receipt carries the inverse
//   of its own move and the state it expects; the first one also the
//   orders read before the moves, from which recovery composes the undo of
//   the moves that committed. Two outcomes are decided by the handler:
//   the number of a new pin (create_pin) and the collection of a session
//   created without one (create_session, the default Inbox). The handler
//   reports them before its write (cloud-api.ts onDecided; the receipting
//   scope reads them from the result), and the receipt of that write
//   builds its plan from them. The final write records the result and
//   the plan of the receipts too, like a recovery: the state is never read
//   again after the effect, so a change landing after it makes the undo
//   stale (a test also checks the plan equals the state read right after
//   the effect, for every reversible tool);
// - recovery: past ASSISTANT_EXECUTING_STALE_MS it first takes the stale
//   lease over with a compare-and-set, so no write of the old executor
//   lands any more, and only then reads the receipts: an `executing`
//   proposal with receipts becomes `executed` with the intent's result and
//   the undo plan committed with the effect (never read at recovery),
//   without any `failed` / proposal_unknown_outcome; an `undoing` one whose
//   every undo call has a receipt becomes `undone`, otherwise `executed` /
//   undo_failed. Nothing re-executes.

import { generateNanoId, parseDeliveryPreferences } from "@pinar/shared";
import { McpToolError } from "../mcp-protocol";
import { MCP_MAX_LIST_SIZE, MCP_RESOURCE_TYPES } from "../mcp-tools-cloud";
import { preferencesPatchProblem, publicPreferences } from "../mcp/cloud/preferences";
import {
  ASSISTANT_PREFERENCE_KEYS,
  isAssistantPreferenceKey,
  type AssistantPreferenceKey,
  type AssistantPreferences,
  type AssistantStateReader,
} from "./state-reader";
import {
  ASSISTANT_PROPOSAL_ID_PATTERN,
  assistantThreadTitle,
  newAssistantProposalId,
  type AssistantProposalDisplay,
  AssistantStateChangedError,
  type AssistantDecidedValues,
  type AssistantProposalErrorCode,
  type AssistantProposalIntent,
  type AssistantProposalPatch,
  type AssistantProposalReceipt,
  type AssistantProposalReceiptPhase,
  type AssistantProposalRecord,
  type AssistantProposalRisk,
  type AssistantProposalStatus,
  type AssistantReceiptContents,
  type AssistantStore,
  type AssistantUndoPlan,
} from "./store";
import { ASSISTANT_TOOL_POLICY } from "./tool-policy";
import type { AssistantToolHost } from "./tools";

export { ASSISTANT_PROPOSAL_ID_PATTERN, newAssistantProposalId };
export type {
  AssistantProposalDisplay,
  AssistantProposalErrorCode,
  AssistantProposalRecord,
  AssistantProposalRisk,
  AssistantProposalStatus,
  AssistantUndoPlan,
};

export const ASSISTANT_PROPOSAL_TTL_MS = 10 * 60_000;
export const ASSISTANT_UNDO_WINDOW_MS = 10 * 60_000;
/** An `executing` proposal older than this reads as failed / proposal_unknown_outcome. */
export const ASSISTANT_EXECUTING_STALE_MS = 2 * 60_000;
export const ASSISTANT_BULK_MAX = 500;
export const ASSISTANT_DISPLAY_TEXT_MAX = 80; // graphemes, the same cut as assistantThreadTitle

/** The tool name without `pinar.`: the 28 MCP writes plus the assistant-only batch move. */
export type AssistantProposalAction =
  | "add_pin_comment"
  | "conclude_pin"
  | "create_batch"
  | "create_collection"
  | "create_pin"
  | "create_project"
  | "create_session"
  | "delete_batch"
  | "delete_collections"
  | "delete_collection"
  | "delete_pin"
  | "delete_pin_comment"
  | "delete_project"
  | "delete_session"
  | "edit_pin_comment"
  | "edit_pin_note"
  | "finish_batch"
  | "move_session"
  | "move_sessions"
  | "publish_share"
  | "reopen_pin"
  | "reorder_collections"
  | "reorder_projects"
  | "reorder_sessions"
  | "rename_batch"
  | "rename_collection"
  | "rename_project"
  | "revoke_share"
  | "update_preferences"
  | "update_session";

/** What crosses HTTP and the stream: never args, fingerprint, undo or result. */
export interface AssistantPublicProposal {
  batch?: AssistantProposalBatch;
  supersededBy?: string;
  createdAt: string;
  display: Pick<AssistantProposalDisplay, "action" | "params">;
  errorCode: AssistantProposalErrorCode | null;
  executedAt: string | null;
  expiresAt: string;
  id: string;
  messageId: string;
  risk: AssistantProposalRisk;
  status: AssistantProposalStatus;
  threadId: string;
  tool: string;
  undoExpiresAt: string | null;
}

export interface PreparedProposal {
  display: AssistantProposalDisplay & { action: AssistantProposalAction };
  fingerprint: string;
  risk: AssistantProposalRisk;
  summary: string;
  /**
   * The undo plan the effect will leave, computed before it runs from the
   * revalidated state and the arguments (#161): the undo calls and the
   * fingerprint of the state they expect right after the effect, given the
   * id the effect creates. It goes in the effect's own receipt, so a
   * recovery offers the undo even when the final write was lost. null for
   * non-reversible tools and for the reversible ones whose outcome the
   * handler decides (see "the undo plan before the effect" in the header).
   */
  expectedUndo(createdId: string | null, decided: AssistantDecidedValues): Promise<AssistantUndoPlan | null>;
  /** pinar.move_sessions: each move's source and the orders read before the moves; null otherwise. */
  movePlan: AssistantMovePlan | null;
  /** The undo calls for an execution result (ids created). null for non-reversible tools or without calls. */
  undoCalls(result: unknown): AssistantUndoPlan["calls"] | null;
}

type UndoCall = AssistantUndoPlan["calls"][number];

interface ActionDraft {
  batchItems?: Array<{ id: string; label: string }>;
  params: Record<string, string | number>;
  /** The state values prepare used; their canonical JSON is the fingerprint. */
  reads: unknown;
  /** English plain text, before the <>& escape. */
  summary: string;
  /** Reversible actions only: the undo calls for the execution result, or null. */
  undoCalls?: (result: unknown) => UndoCall[] | null;
  /**
   * Reversible actions only: the state each undo call will read right after
   * the effect (the same shape undoCallState reads), in the order of
   * undoCalls for the id the effect creates; null when the handler decides
   * part of it.
   */
  expected?: (createdId: string | null, decided: AssistantDecidedValues) => unknown[] | null;
  /** pinar.move_sessions: each move's source and the order of every collection the moves touch, read before them. */
  movePlan?: AssistantMovePlan;
}

export interface AssistantMovePlan {
  moves: Array<{ sessionId: string; source: string }>;
  orders: Record<string, string[] | null>;
}

/**
 * Prepares one action from its normalized arguments (proposalArgs); `raw` is
 * the call as proposed, which the handler receives.
 */
type ActionPrepare = (args: Record<string, unknown>, reader: AssistantStateReader, raw: Record<string, unknown>) => Promise<ActionDraft | string>;

// ---------- small helpers ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------- the arguments as the handlers read them (#161) ----------
//
// The revalidation and the predicted state (the undo plan's fingerprint,
// committed with the effect) read the arguments once normalized here, with
// the handlers' rules, so a prediction never sees a value the handler would
// store otherwise. Both handlers trim every id and text they take (local:
// local-mcp.ts textArg, idArrayArg, collectionItemsArg, sessionTextArg and
// parsePinCommentBody; Cloud: mcp/cloud/args.ts mcpTextArg and its id
// variants); none changes case nor coerces a number, and an empty optional
// id is refused locally and refused or null on the Cloud, which the
// predictions read as null. Where the two differ, the stricter one refuses
// the call (the Cloud refuses a padded id inside ids, sessionIds or items),
// so no effect ever lands with another value than the predicted one. The
// handlers still receive the arguments as proposed. pinar.update_preferences
// is the exception: its handler trims nothing and accepts only exact values
// (mcp/cloud/preferences.ts preferencesPatchProblem), so its action
// validates and predicts from the arguments as proposed.

const trimmed = (value: unknown): unknown => (typeof value === "string" ? value.trim() : value);

// The record with the given keys trimmed, the others as they are.
function withTrimmed(record: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const next = { ...record };
  for (const key of keys) if (Object.hasOwn(next, key)) next[key] = trimmed(next[key]);
  return next;
}

// The list argument (ids, sessionIds, items) that names an id twice once
// normalized, null when none does: " a " and "a" are the same id to the
// handlers, so the moves, receipts and orders would collide.
function duplicatedIdList(args: Record<string, unknown>): string | null {
  for (const key of ["ids", "sessionIds", "collectionIds", "items"]) {
    const value = args[key];
    if (!Array.isArray(value)) continue;
    const ids = value.flatMap((item) => {
      if (typeof item === "string") return [item];
      return isRecord(item) && typeof item.id === "string" ? [item.id] : [];
    });
    if (new Set(ids).size !== ids.length) return key;
  }
  return null;
}

/** The arguments as the handlers read them: each top-level text, each id of a list, each placement's ids and the page title, trimmed. */
function proposalArgs(args: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (Array.isArray(value)) next[key] = value.map((item) => (isRecord(item) ? withTrimmed(item, ["id", "parentId"]) : trimmed(item)));
    else if (key === "page" && isRecord(value)) next[key] = withTrimmed(value, ["title"]);
    else next[key] = trimmed(value);
  }
  return next;
}

function textArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value : "";
}

function listArg(args: Record<string, unknown>, key: string): string[] {
  const value = args[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function notFound(entity: string): string {
  return `${entity} not found`;
}

// A reorder proposal lists every member exactly once (#161). The local
// handlers refuse anything else, while the Cloud ones accept a subset and
// leave the omitted members where they are, which no proposal can predict
// (their positions are not read): one rule for both surfaces, so the undo
// computed before the effect is the state right after it.
function listsEveryMember(ids: string[], members: Set<string>): boolean {
  return ids.length === members.size && new Set(ids).size === ids.length && ids.every((id) => members.has(id));
}

function everyMember(entity: string): string {
  return `the reorder must list every ${entity} exactly once`;
}

// Names, titles and comment excerpts are cut to ASSISTANT_DISPLAY_TEXT_MAX
// graphemes by the same function as the thread title (whitespace runs
// collapse, empty text becomes "…").
function displayText(text: string): string {
  return assistantThreadTitle(text);
}

// The same mapping as the tool data escape: & first, then < and >.
function escapeMarkup(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

// JSON with object keys sorted at every level; undefined members are
// dropped as JSON.stringify drops them.
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

// crypto.subtle runs on the local Bun server, EdgeR and wrangler alike.
async function fingerprintOf(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The id a creation returned, under the key its handler uses
// ({ project: { id } }, { collection: { id } }, ...).
function createdId(result: unknown, key: string): string | null {
  if (!isRecord(result)) return null;
  const entity = result[key];
  return isRecord(entity) && typeof entity.id === "string" && entity.id ? entity.id : null;
}

function deleteCreated(key: string, tool: string, args: (id: string) => Record<string, unknown>) {
  return (result: unknown): UndoCall[] | null => {
    const id = createdId(result, key);
    return id ? [{ args: args(id), tool }] : null;
  };
}

const CREATED_KEYS: Partial<Record<string, string>> = {
  "pinar.add_pin_comment": "comment",
  "pinar.create_batch": "batch",
  "pinar.create_collection": "collection",
  "pinar.create_pin": "pin",
  "pinar.create_project": "project",
  "pinar.create_session": "session",
};

// ---------- shared reads ----------

async function readPinContext(args: Record<string, unknown>, reader: AssistantStateReader) {
  const sessionId = textArg(args, "sessionId");
  const pinId = textArg(args, "pinId");
  const session = await reader.session(sessionId);
  if (!session) return notFound("session");
  const pin = await reader.pin(sessionId, pinId);
  if (!pin) return notFound("pin");
  return { pin, pinId, session, sessionId };
}

interface MovePlan {
  moves: Array<{ sessionId: string; source: string; title: string }>;
  orders: Record<string, string[] | null>;
  target: { name: string };
}

async function readMove(sessionIds: string[], collectionId: string, reader: AssistantStateReader): Promise<MovePlan | string> {
  const sessions = await Promise.all(sessionIds.map((id) => reader.session(id)));
  const moves: MovePlan["moves"] = [];
  for (const [index, session] of sessions.entries()) {
    if (!session) return notFound("session");
    moves.push({ sessionId: sessionIds[index], source: session.collectionId, title: session.title });
  }
  const target = await reader.collection(collectionId);
  if (!target) return notFound("collection");
  const touched = Array.from(new Set([...moves.map((move) => move.source), collectionId]));
  const orders: Record<string, string[] | null> = {};
  const read = await Promise.all(touched.map((id) => reader.sessionOrder(id)));
  touched.forEach((id, index) => {
    orders[id] = read[index];
  });
  return { moves, orders, target: { name: target.name } };
}

// The MCP takes at most MCP_MAX_LIST_SIZE ids or items in a reorder_* call
// (the Cloud handlers refuse more, decision A13). An undo plan leaves out a
// reorder whose previous list is empty or above the ceiling; the other calls
// stay, so a session still goes back to its collection, maybe at another
// position. A plan without calls is no undo at all. The postFingerprint is
// read from the calls that remain, so it covers only what the undo restores.
function restorableOrder<T>(list: T[] | null): list is T[] {
  return list !== null && list.length > 0 && list.length <= MCP_MAX_LIST_SIZE;
}

// Moves each moved session back to its previous collection, then restores
// the previous order of every collection the moves touched (sources first,
// then the target) that restorableOrder allows.
function moveUndoCalls(moved: MovePlan["moves"], collectionId: string, orders: MovePlan["orders"]): UndoCall[] | null {
  if (moved.length === 0) return null;
  const calls: UndoCall[] = moved.map((move) => ({
    args: { collectionId: move.source, sessionId: move.sessionId },
    tool: "pinar.move_session",
  }));
  for (const id of new Set([...moved.map((move) => move.source), collectionId])) {
    const order = orders[id];
    if (restorableOrder(order)) calls.push({ args: { collectionId: id, ids: order }, tool: "pinar.reorder_sessions" });
  }
  return calls;
}

// The state the undo calls of a move read right after it: each moved
// session in the target, and each collection's order without the moved
// sessions, the target's with them appended in the order they moved (each
// move puts the session at the end of its new collection).
function movedStates(calls: UndoCall[], movedInOrder: string[], target: string, orders: MovePlan["orders"]): unknown[] {
  const moved = new Set(movedInOrder);
  return calls.map((call) => {
    if (call.tool === "pinar.move_session") return { collectionId: target };
    const collectionId = textArg(call.args, "collectionId");
    const kept = (orders[collectionId] ?? []).filter((id) => !moved.has(id));
    return collectionId === target ? [...kept, ...movedInOrder] : kept;
  });
}

// The placements reorder_collections leaves, as the readers list them: each
// parent's children in the requested order, parents first (depth-first from
// the roots), like sortCollections and sortCollectionRows.
function placementsAfter(items: unknown[]): Array<{ id: string; parentId: string | null }> {
  const children = new Map<string | null, Array<{ id: string; parentId: string | null }>>();
  for (const item of items) {
    if (!isRecord(item) || typeof item.id !== "string") continue;
    const parentId = typeof item.parentId === "string" && item.parentId ? item.parentId : null;
    const siblings = children.get(parentId) ?? [];
    siblings.push({ id: item.id, parentId });
    children.set(parentId, siblings);
  }
  const result: Array<{ id: string; parentId: string | null }> = [];
  const visit = (parentId: string | null) => {
    for (const placement of children.get(parentId) ?? []) {
      if (result.some((item) => item.id === placement.id)) continue;
      result.push(placement);
      visit(placement.id);
    }
  };
  visit(null);
  return result;
}

function quote(text: string): string {
  return `"${text}"`;
}

// ---------- preferences ----------
//
// pinar.update_preferences patches some of the account's public preferences
// (never sensitiveQueryKeys, which the tool neither shows nor accepts). Its
// proposal validates the call with the tool's own preferencesPatchProblem
// and lists only the keys whose value changes; a call that changes nothing
// is refused, so no card ever asks to confirm (or offers to undo) nothing.
// The undo patch restores the previous value of exactly the keys that
// change; the fingerprint covers every key of the patch.

type PreferenceValue = AssistantPreferences[AssistantPreferenceKey];

/** English names for the summary the model reads; the card translates its own (assistant.preference.<key>). */
const PREFERENCE_NAMES: Record<AssistantPreferenceKey, string> = {
  autoCaptureDestination: "automatic capture destination",
  captureDestination: "capture destination",
  componentTarget: "component target",
  copyOnFinishBatch: "copy on finishing a batch",
  copyViewerContent: "copy viewer content",
  handoffMode: "handoff mode",
  includeScreenshot: "include screenshot",
  includeViewer: "include viewer",
  language: "language",
  voicePostProcessing: "voice post-processing",
};

/** The named keys of the preferences, as an object (the undo patch, and the state it expects). */
function pickPreferences(preferences: AssistantPreferences, keys: readonly AssistantPreferenceKey[]): Record<string, PreferenceValue> {
  return Object.fromEntries(keys.map((key) => [key, preferences[key]]));
}

/**
 * The value of a preference as the card's display param: "on" or "off" for a
 * switch, "" for no value (automatic language, default component target,
 * server default destination), the collection's name for the destination
 * (never its ids), the value itself otherwise.
 */
function preferenceToken(value: PreferenceValue, destinationName: string | null): string {
  if (typeof value === "boolean") return value ? "on" : "off";
  if (value === null) return "";
  if (typeof value === "object") return destinationName === null ? "" : displayText(destinationName);
  return value;
}

function preferenceSummaryValue(key: AssistantPreferenceKey, token: string): string {
  if (key === "captureDestination") return token === "" ? "the server default" : quote(token);
  if (token === "") return key === "language" ? "automatic" : "the default";
  return token;
}

// The name of the collection a destination names, or null when it is not
// one of the person's collections in that project any more.
async function destinationName(destination: AssistantPreferences["captureDestination"], reader: AssistantStateReader): Promise<string | null> {
  if (!destination) return null;
  const collection = await reader.collection(destination.collectionId);
  return collection && collection.projectId === destination.projectId ? collection.name : null;
}

// Whether the capture destination an undo patch sets is still one of the
// person's collections in its project; null when the patch sets none.
async function restoredDestination(args: Record<string, unknown>, reader: AssistantStateReader): Promise<boolean | null> {
  const destination = args.captureDestination;
  if (typeof destination !== "object" || destination === null || !("collectionId" in destination) || !("projectId" in destination)) return null;
  const { collectionId, projectId } = destination;
  if (typeof collectionId !== "string" || typeof projectId !== "string") return null;
  return (await destinationName({ collectionId, projectId }, reader)) !== null;
}

// ---------- the 29 actions (contract table 1.3) ----------

const ACTIONS: Record<AssistantProposalAction, ActionPrepare> = {
  async add_pin_comment(args, reader) {
    const context = await readPinContext(args, reader);
    if (typeof context === "string") return context;
    const params = { body: displayText(textArg(args, "body")), pin: context.pin.number, session: displayText(context.session.title) };
    return {
      params,
      reads: { pin: { number: context.pin.number }, session: { title: context.session.title } },
      summary: `Comment on pin #${params.pin} in session ${quote(params.session)}: ${quote(params.body)}`,
      undoCalls: deleteCreated("comment", "pinar.delete_pin_comment", (commentId) => ({
        commentId,
        pinId: context.pinId,
        sessionId: context.sessionId,
      })),
      expected: (id) => (id ? [{ body: textArg(args, "body"), id }] : null),
    };
  },
  async conclude_pin(args, reader) {
    const context = await readPinContext(args, reader);
    if (typeof context === "string") return context;
    const params = { pin: context.pin.number, session: displayText(context.session.title) };
    return {
      params,
      reads: { pin: { number: context.pin.number }, session: { title: context.session.title } },
      summary: `Conclude pin #${params.pin} in session ${quote(params.session)}`,
    };
  },
  async create_batch(args) {
    const params = { label: displayText(textArg(args, "label")) };
    return {
      params,
      reads: {},
      summary: `Create batch ${quote(params.label)}`,
      undoCalls: deleteCreated("batch", "pinar.delete_batch", (batchId) => ({ batchId })),
      expected: (id) => (id ? [{ finishedAt: null, id, label: textArg(args, "label"), sessionCount: 0 }] : null),
    };
  },
  async create_collection(args, reader) {
    const projectId = textArg(args, "projectId");
    const project = await reader.project(projectId);
    if (!project) return notFound("project");
    let parent: { name: string } | null = null;
    if (typeof args.parentId === "string") {
      const found = await reader.collection(args.parentId);
      if (!found || found.projectId !== projectId) return notFound("collection");
      parent = { name: found.name };
    }
    const params = { name: displayText(textArg(args, "name")), project: displayText(project.name) };
    return {
      params,
      reads: { parent, project: { name: project.name } },
      summary: `Create collection ${quote(params.name)} in project ${quote(params.project)}`,
      undoCalls: deleteCreated("collection", "pinar.delete_collection", (collectionId) => ({ collectionId })),
      expected: (id) => (id ? [{ id, name: textArg(args, "name"), parentId: textArg(args, "parentId") || null, projectId, sessionCount: 0 }] : null),
    };
  },
  async create_pin(args, reader) {
    const sessionId = textArg(args, "sessionId");
    const session = await reader.session(sessionId);
    if (!session) return notFound("session");
    const params = { comment: displayText(textArg(args, "comment")), session: displayText(session.title) };
    return {
      params,
      reads: { session: { title: session.title } },
      summary: `Add a pin to session ${quote(params.session)}: ${quote(params.comment)}`,
      undoCalls: deleteCreated("pin", "pinar.delete_pin", (pinId) => ({ pinId, sessionId })),
      // The handler numbers the pin from the session's pins: it reports the
      // number it decided, which goes in the receipt with the write.
      expected: (id, decided) => (id && decided.pinNumber !== undefined
        ? [{ comment: textArg(args, "comment"), commentCount: 0, id, number: decided.pinNumber }]
        : null),
    };
  },
  async create_project(args) {
    const params = { name: displayText(textArg(args, "name")) };
    return {
      params,
      reads: {},
      summary: `Create project ${quote(params.name)}`,
      undoCalls: deleteCreated("project", "pinar.delete_project", (projectId) => ({ projectId })),
      expected: (id) => (id ? [{ collectionCount: 0, id, name: textArg(args, "name") }] : null),
    };
  },
  async create_session(args, reader) {
    if (typeof args.collectionId === "string" && !(await reader.collection(args.collectionId))) return notFound("collection");
    if (typeof args.batchId === "string" && !(await reader.batch(args.batchId))) return notFound("batch");
    const page = isRecord(args.page) ? args.page : {};
    const params = { title: displayText(textArg(page, "title")) };
    return {
      params,
      reads: {},
      summary: `Create session ${quote(params.title)}`,
      undoCalls: deleteCreated("session", "pinar.delete_session", (sessionId) => ({ sessionId })),
      // Without a collectionId the handler picks (and may first create) the
      // default Inbox: it reports the collection it decided.
      expected: (id, decided) => {
        const collectionId = textArg(args, "collectionId") || decided.collectionId;
        if (!id || !collectionId) return null;
        return [{ batchId: textArg(args, "batchId") || null, collectionId, id, pinCount: 0, title: textArg(page, "title") }];
      },
    };
  },
  async delete_batch(args, reader) {
    const batch = await reader.batch(textArg(args, "batchId"));
    if (!batch) return notFound("batch");
    const params = { label: displayText(batch.label) };
    return { params, reads: { batch: { label: batch.label } }, summary: `Delete batch ${quote(params.label)}` };
  },
  async delete_collection(args, reader) {
    const collection = await reader.collection(textArg(args, "collectionId"));
    if (!collection) return notFound("collection");
    const params = { name: displayText(collection.name), sessions: collection.sessionCount };
    return {
      params,
      reads: { collection: { name: collection.name, sessionCount: collection.sessionCount } },
      summary: `Delete collection ${quote(params.name)} (${countOf(params.sessions, "session")} move to the Inbox)`,
    };
  },
  async delete_collections(args, reader) {
    const ids = listArg(args, "collectionIds");
    const collections = [];
    const placements = new Map<string, unknown[]>();
    for (const id of ids) {
      const collection = await reader.collection(id);
      if (!collection) return notFound("collection");
      collections.push(collection);
      if (!placements.has(collection.projectId)) {
        const members = await reader.collectionPlacements(collection.projectId);
        if (!members) return notFound("project");
        placements.set(collection.projectId, members);
      }
    }
    // Deleting a collection promotes its children. Reject related targets
    // instead of letting one item change another item's approved hierarchy.
    const selected = new Set(ids);
    for (const collection of collections) {
      const members = placements.get(collection.projectId) ?? [];
      let parent = collection.parentId;
      const visited = new Set<string>([collection.id]);
      while (parent) {
        if (selected.has(parent) || visited.has(parent)) return "Batch collection targets must be independent";
        visited.add(parent);
        const ancestor = members.find((entry) => isRecord(entry) && entry.id === parent);
        if (!isRecord(ancestor)) return "Collection hierarchy unavailable";
        parent = typeof ancestor.parentId === "string" ? ancestor.parentId : null;
      }
    }
    return {
      batchItems: collections.map((collection) => ({ id: collection.id, label: displayText(collection.name) })),
      params: { count: ids.length, sessions: collections.reduce((sum, collection) => sum + collection.sessionCount, 0) },
      reads: { collections, placements: [...placements] },
      summary: `Delete ${countOf(ids.length, "collection")} (sessions move to the Inbox; cannot be undone)`,
    };
  },
  async delete_pin(args, reader) {
    const context = await readPinContext(args, reader);
    if (typeof context === "string") return context;
    const params = { pin: context.pin.number, session: displayText(context.session.title) };
    return {
      params,
      reads: { pin: { number: context.pin.number }, session: { title: context.session.title } },
      summary: `Delete pin #${params.pin} in session ${quote(params.session)}`,
    };
  },
  async delete_pin_comment(args, reader) {
    const context = await readPinContext(args, reader);
    if (typeof context === "string") return context;
    const comment = await reader.comment(context.sessionId, context.pinId, textArg(args, "commentId"));
    if (!comment) return notFound("comment");
    const params = { pin: context.pin.number, session: displayText(context.session.title) };
    return {
      params,
      reads: { comment: { body: comment.body }, pin: { number: context.pin.number }, session: { title: context.session.title } },
      summary: `Delete a comment on pin #${params.pin} in session ${quote(params.session)}`,
    };
  },
  async delete_project(args, reader) {
    const project = await reader.project(textArg(args, "projectId"));
    if (!project) return notFound("project");
    const params = { collections: project.collectionCount, name: displayText(project.name) };
    return {
      params,
      reads: { project: { collectionCount: project.collectionCount, name: project.name } },
      summary: `Delete project ${quote(params.name)} and its ${countOf(params.collections, "collection")} (captures move to the Inbox)`,
    };
  },
  async delete_session(args, reader) {
    const session = await reader.session(textArg(args, "sessionId"));
    if (!session) return notFound("session");
    const params = { pins: session.pinCount, session: displayText(session.title) };
    return {
      params,
      reads: { session: { pinCount: session.pinCount, title: session.title } },
      summary: `Delete session ${quote(params.session)} and its ${countOf(params.pins, "pin")}`,
    };
  },
  async edit_pin_comment(args, reader) {
    const context = await readPinContext(args, reader);
    if (typeof context === "string") return context;
    const commentId = textArg(args, "commentId");
    const comment = await reader.comment(context.sessionId, context.pinId, commentId);
    if (!comment) return notFound("comment");
    const params = { body: displayText(textArg(args, "body")), pin: context.pin.number, session: displayText(context.session.title) };
    return {
      params,
      reads: { comment: { body: comment.body }, pin: { number: context.pin.number }, session: { title: context.session.title } },
      summary: `Edit a comment on pin #${params.pin} in session ${quote(params.session)} to ${quote(params.body)}`,
      undoCalls: () => [{
        args: { body: comment.body, commentId, pinId: context.pinId, sessionId: context.sessionId },
        tool: "pinar.edit_pin_comment",
      }],
      expected: () => [{ body: textArg(args, "body") }],
    };
  },
  async edit_pin_note(args, reader) {
    const context = await readPinContext(args, reader);
    if (typeof context === "string") return context;
    const params = { comment: displayText(textArg(args, "comment")), pin: context.pin.number, session: displayText(context.session.title) };
    return {
      params,
      reads: { pin: { comment: context.pin.comment, number: context.pin.number }, session: { title: context.session.title } },
      summary: `Edit the note of pin #${params.pin} in session ${quote(params.session)} to ${quote(params.comment)}`,
    };
  },
  async finish_batch(args, reader) {
    const batch = await reader.batch(textArg(args, "batchId"));
    if (!batch) return notFound("batch");
    const params = { label: displayText(batch.label) };
    return {
      params,
      reads: { batch: { finishedAt: batch.finishedAt, label: batch.label } },
      summary: `Finish batch ${quote(params.label)}`,
    };
  },
  async move_session(args, reader) {
    const collectionId = textArg(args, "collectionId");
    const plan = await readMove([textArg(args, "sessionId")], collectionId, reader);
    if (typeof plan === "string") return plan;
    const [move] = plan.moves;
    const params = { collection: displayText(plan.target.name), session: displayText(move.title) };
    return {
      params,
      reads: { orders: plan.orders, sessions: [{ collectionId: move.source, title: move.title }], target: plan.target },
      summary: `Move session ${quote(params.session)} to ${quote(params.collection)}`,
      undoCalls: () => moveUndoCalls(plan.moves, collectionId, plan.orders),
      expected: () => movedStates(moveUndoCalls(plan.moves, collectionId, plan.orders) ?? [], plan.moves.map((move) => move.sessionId), collectionId, plan.orders),
    };
  },
  async move_sessions(args, reader) {
    const collectionId = textArg(args, "collectionId");
    const plan = await readMove(listArg(args, "sessionIds"), collectionId, reader);
    if (typeof plan === "string") return plan;
    const params = { collection: displayText(plan.target.name), count: plan.moves.length };
    return {
      batchItems: plan.moves.map((move) => ({ id: move.sessionId, label: displayText(move.title) })),
      params,
      reads: { orders: plan.orders, sessions: plan.moves.map((move) => ({ collectionId: move.source })), target: plan.target },
      summary: `Move ${countOf(params.count, "session")} to ${quote(params.collection)}`,
      // The batch execution result lists the sessions that did move; only
      // those go back.
      undoCalls: (result) => {
        const movedIds = new Set(isRecord(result) ? listArg(result, "movedSessionIds") : []);
        return moveUndoCalls(plan.moves.filter((move) => movedIds.has(move.sessionId)), collectionId, plan.orders);
      },
      // Each move carries its own step instead (executeProposal); recovery
      // composes the plan of the moves that committed (receiptOutcome).
      expected: () => null,
      movePlan: { moves: plan.moves.map(({ sessionId, source }) => ({ sessionId, source })), orders: plan.orders },
    };
  },
  async publish_share(args, reader) {
    return shareDraft(args, reader, "Publish a share link for");
  },
  async reopen_pin(args, reader) {
    const context = await readPinContext(args, reader);
    if (typeof context === "string") return context;
    const params = { pin: context.pin.number, session: displayText(context.session.title) };
    return {
      params,
      reads: { pin: { number: context.pin.number }, session: { title: context.session.title } },
      summary: `Reopen pin #${params.pin} in session ${quote(params.session)}`,
    };
  },
  async reorder_collections(args, reader) {
    const projectId = textArg(args, "projectId");
    const project = await reader.project(projectId);
    if (!project) return notFound("project");
    const placements = await reader.collectionPlacements(projectId);
    if (!placements) return notFound("project");
    const known = new Set(placements.flatMap((placement) => (isRecord(placement) && typeof placement.id === "string" ? [placement.id] : [])));
    const items = Array.isArray(args.items) ? args.items : [];
    if (items.some((item) => !isRecord(item) || typeof item.id !== "string" || !known.has(item.id))) return notFound("collection");
    if (!listsEveryMember(items.flatMap((item) => (isRecord(item) && typeof item.id === "string" ? [item.id] : [])), known)) {
      return everyMember("collection");
    }
    const params = { count: items.length, project: displayText(project.name) };
    return {
      params,
      reads: { placements, project: { name: project.name } },
      summary: `Reorder ${countOf(params.count, "collection")} in project ${quote(params.project)}`,
      undoCalls: () => (restorableOrder(placements) ? [{ args: { items: placements, projectId }, tool: "pinar.reorder_collections" }] : null),
      expected: () => [placementsAfter(items)],
    };
  },
  async reorder_projects(args, reader) {
    const order = await reader.projectOrder();
    const known = new Set(order);
    const ids = listArg(args, "ids");
    if (ids.some((id) => !known.has(id))) return notFound("project");
    if (!listsEveryMember(ids, known)) return everyMember("project");
    const params = { count: ids.length };
    return {
      params,
      reads: { order },
      summary: `Reorder ${countOf(params.count, "project")}`,
      undoCalls: () => (restorableOrder(order) ? [{ args: { ids: order }, tool: "pinar.reorder_projects" }] : null),
      expected: () => [ids],
    };
  },
  async reorder_sessions(args, reader) {
    const collectionId = textArg(args, "collectionId");
    const collection = await reader.collection(collectionId);
    if (!collection) return notFound("collection");
    const order = await reader.sessionOrder(collectionId);
    if (!order) return notFound("collection");
    const known = new Set(order);
    const ids = listArg(args, "ids");
    if (ids.some((id) => !known.has(id))) return notFound("session");
    if (!listsEveryMember(ids, known)) return everyMember("session");
    const params = { collection: displayText(collection.name), count: ids.length };
    return {
      params,
      reads: { collection: { name: collection.name }, order },
      summary: `Reorder ${countOf(params.count, "session")} in ${quote(params.collection)}`,
      undoCalls: () => (restorableOrder(order) ? [{ args: { collectionId, ids: order }, tool: "pinar.reorder_sessions" }] : null),
      expected: () => [ids],
    };
  },
  async rename_batch(args, reader) {
    const batchId = textArg(args, "batchId");
    const batch = await reader.batch(batchId);
    if (!batch) return notFound("batch");
    const params = { from: displayText(batch.label), to: displayText(textArg(args, "label")) };
    return {
      params,
      reads: { batch: { label: batch.label } },
      summary: `Rename batch ${quote(params.from)} to ${quote(params.to)}`,
      undoCalls: () => [{ args: { batchId, label: batch.label }, tool: "pinar.rename_batch" }],
      expected: () => [{ label: textArg(args, "label") }],
    };
  },
  async rename_collection(args, reader) {
    const collectionId = textArg(args, "collectionId");
    const collection = await reader.collection(collectionId);
    if (!collection) return notFound("collection");
    const params = { from: displayText(collection.name), to: displayText(textArg(args, "name")) };
    return {
      params,
      reads: { collection: { name: collection.name } },
      summary: `Rename collection ${quote(params.from)} to ${quote(params.to)}`,
      undoCalls: () => [{ args: { collectionId, name: collection.name }, tool: "pinar.rename_collection" }],
      expected: () => [{ name: textArg(args, "name") }],
    };
  },
  async rename_project(args, reader) {
    const projectId = textArg(args, "projectId");
    const project = await reader.project(projectId);
    if (!project) return notFound("project");
    const params = { from: displayText(project.name), to: displayText(textArg(args, "name")) };
    return {
      params,
      reads: { project: { name: project.name } },
      summary: `Rename project ${quote(params.from)} to ${quote(params.to)}`,
      undoCalls: () => [{ args: { name: project.name, projectId }, tool: "pinar.rename_project" }],
      expected: () => [{ name: textArg(args, "name") }],
    };
  },
  async revoke_share(args, reader) {
    return shareDraft(args, reader, "Revoke the share link for");
  },
  async update_preferences(_args, reader, raw) {
    // The tool's own validation, on the call as the handler receives it.
    const problem = preferencesPatchProblem(raw);
    if (problem !== null) return problem;
    const next: AssistantPreferences = publicPreferences(parseDeliveryPreferences(raw));
    const keys = ASSISTANT_PREFERENCE_KEYS.filter((key) => Object.hasOwn(raw, key));
    const current = await reader.preferences(keys);
    if (!current) return "preferences are not available";
    // The handler refuses a destination that is not the person's collection
    // in that project.
    const to = keys.includes("captureDestination") ? await destinationName(next.captureDestination, reader) : null;
    if (keys.includes("captureDestination") && next.captureDestination && to === null) return notFound("collection");
    const changed = keys.filter((key) => canonicalJson(current[key]) !== canonicalJson(next[key]));
    if (changed.length === 0) return "the preferences already have these values";
    const from = changed.includes("captureDestination") ? await destinationName(current.captureDestination, reader) : null;
    const params: Record<string, string | number> = { count: changed.length };
    const lines: string[] = [];
    for (const key of changed) {
      const before = preferenceToken(current[key], from);
      const after = preferenceToken(next[key], to);
      params[`${key}.from`] = before;
      params[`${key}.to`] = after;
      lines.push(`${PREFERENCE_NAMES[key]} from ${preferenceSummaryValue(key, before)} to ${preferenceSummaryValue(key, after)}`);
    }
    return {
      params,
      // Every key of the patch, changed or not: the handler writes them all,
      // so each must still hold the value read here when it runs.
      reads: { destinations: { from, to }, preferences: pickPreferences(current, keys) },
      summary: `Change ${countOf(changed.length, "preference")}: ${lines.join("; ")}`,
      undoCalls: () => [{ args: pickPreferences(current, changed), tool: "pinar.update_preferences" }],
      expected: () => [{
        destination: changed.includes("captureDestination") && current.captureDestination ? from !== null : null,
        preferences: pickPreferences(next, changed),
      }],
    };
  },
  async update_session(args, reader) {
    const session = await reader.session(textArg(args, "sessionId"));
    if (!session) return notFound("session");
    const params = { session: displayText(session.title) };
    return { params, reads: { session: { title: session.title } }, summary: `Update session ${quote(params.session)}` };
  },
};

async function shareDraft(args: Record<string, unknown>, reader: AssistantStateReader, verb: string): Promise<ActionDraft | string> {
  const resourceType = textArg(args, "resourceType");
  // validateArgs enforces the enum, but an unknown type is still named
  // generically so model text never shapes the entity name.
  const entity = (MCP_RESOURCE_TYPES as string[]).includes(resourceType) ? resourceType : "resource";
  const share = await reader.share(resourceType, textArg(args, "resourceId"));
  if (!share) return notFound(entity);
  const params = { kind: resourceType, resource: displayText(share.name) };
  return {
    params,
    reads: { share: { active: share.active, name: share.name } },
    summary: `${verb} ${entity} ${quote(params.resource)}`,
  };
}

// The action and risk of a proposal tool, or null for anything else: the
// MCP writes the policy includes, plus pinar.move_sessions.
function proposalTool(tool: string): { action: AssistantProposalAction; risk: AssistantProposalRisk } | null {
  if (tool === "pinar.delete_collections") return { action: "delete_collections", risk: "irreversible" };
  if (tool === "pinar.move_sessions") return { action: "move_sessions", risk: "reversible" };
  const policy = Object.hasOwn(ASSISTANT_TOOL_POLICY, tool) ? ASSISTANT_TOOL_POLICY[tool] : undefined;
  if (!policy || policy.kind !== "write" || policy.assistant !== "include" || policy.risk === "none") return null;
  const action = tool.slice("pinar.".length);
  if (!tool.startsWith("pinar.") || !Object.hasOwn(ACTIONS, action)) return null;
  return { action: action as AssistantProposalAction, risk: policy.risk };
}

// ---------- undo state ----------

// The state each undo call would change, read now. Its fingerprint right
// after the execution is the plan's postFingerprint; undo refuses when the
// current one differs. Deletions of created entities read the whole entity,
// so its content counts are part of it: collectionCount (project),
// sessionCount (collection, and the sessions linked to a batch), pinCount
// (session) and commentCount (pin).
async function undoCallState(call: UndoCall, reader: AssistantStateReader): Promise<unknown> {
  const args = call.args;
  switch (call.tool) {
    case "pinar.delete_batch":
      return reader.batch(textArg(args, "batchId"));
    case "pinar.delete_collection":
      return reader.collection(textArg(args, "collectionId"));
    case "pinar.delete_pin":
      return reader.pin(textArg(args, "sessionId"), textArg(args, "pinId"));
    case "pinar.delete_pin_comment":
      return reader.comment(textArg(args, "sessionId"), textArg(args, "pinId"), textArg(args, "commentId"));
    case "pinar.delete_project":
      return reader.project(textArg(args, "projectId"));
    case "pinar.delete_session":
      return reader.session(textArg(args, "sessionId"));
    case "pinar.edit_pin_comment": {
      const comment = await reader.comment(textArg(args, "sessionId"), textArg(args, "pinId"), textArg(args, "commentId"));
      return comment ? { body: comment.body } : null;
    }
    case "pinar.move_session": {
      const session = await reader.session(textArg(args, "sessionId"));
      return session ? { collectionId: session.collectionId } : null;
    }
    case "pinar.rename_batch": {
      const batch = await reader.batch(textArg(args, "batchId"));
      return batch ? { label: batch.label } : null;
    }
    case "pinar.rename_collection": {
      const collection = await reader.collection(textArg(args, "collectionId"));
      return collection ? { name: collection.name } : null;
    }
    case "pinar.rename_project": {
      const project = await reader.project(textArg(args, "projectId"));
      return project ? { name: project.name } : null;
    }
    case "pinar.reorder_collections":
      return reader.collectionPlacements(textArg(args, "projectId"));
    case "pinar.reorder_projects":
      return reader.projectOrder();
    case "pinar.reorder_sessions":
      return reader.sessionOrder(textArg(args, "collectionId"));
    case "pinar.update_preferences": {
      // Only the keys the undo patch restores, and whether the destination
      // it restores is still one of the person's collections in its
      // project: read through the step's reader, that collection's row is
      // a precondition of the undo batch, so a collection deleted or no
      // longer the person's when it runs aborts it whole (undo_stale).
      const keys = Object.keys(args).filter(isAssistantPreferenceKey);
      const preferences = await reader.preferences(keys);
      if (!preferences) return null;
      return { destination: await restoredDestination(args, reader), preferences: pickPreferences(preferences, keys) };
    }
    default:
      throw new Error(`no undo state for ${call.tool}`);
  }
}

async function undoStateFingerprint(calls: UndoCall[], reader: AssistantStateReader): Promise<string> {
  const states = [];
  for (const call of calls) states.push(await undoCallState(call, reader));
  return statesFingerprint(calls, states);
}

// The fingerprint of the state each undo call reads (read now, or
// expected right after the effect), the one undo compares.
function statesFingerprint(calls: UndoCall[], states: unknown[]): Promise<string> {
  return fingerprintOf(calls.map((call, index) => ({ state: states[index], tool: call.tool })));
}

// ---------- prepare ----------

/**
 * The synchronous checks a batch proposal needs before reading state: its
 * shape, ids that are blank or out of range, and ids repeated once trimmed.
 * Code mode uses the same checks before recording or assembling a batch.
 */
export function batchProposalProblems(tool: string, args: Record<string, unknown>): string[] {
  const family = batchFamily(tool);
  if (!family) return [];
  const key = family === "move_sessions" ? "sessionIds" : "collectionIds";
  const allowed = family === "move_sessions" ? [key, "collectionId"] : [key];
  const ids = args[key];
  if (Object.keys(args).some((name) => !allowed.includes(name)) || !Array.isArray(ids) || ids.length < 1 || ids.length > ASSISTANT_BULK_MAX || ids.some((id) => typeof id !== "string" || id.trim().length === 0) || (family === "move_sessions" && (typeof args.collectionId !== "string" || !args.collectionId.trim()))) {
    return ["Batch requires 1..500 unique ids and only declared arguments; narrow the selection"];
  }
  const duplicated = duplicatedIdList(proposalArgs(args));
  if (duplicated) return [`${duplicated} lists an id more than once`];
  return [];
}

export async function prepareProposal(input: {
  args: Record<string, unknown>;
  reader: AssistantStateReader;
  tool: string;
}): Promise<{ ok: true; prepared: PreparedProposal } | { ok: false; problems: string[] }> {
  const known = proposalTool(input.tool);
  if (!known) return { ok: false, problems: [`${input.tool} is not a proposal tool`] };
  const family = batchFamily(input.tool);
  const batchProblems = batchProposalProblems(input.tool, input.args);
  if (batchProblems.length > 0) return { ok: false, problems: batchProblems };
  const args = proposalArgs(input.args);
  const duplicated = duplicatedIdList(args);
  if (duplicated) return { ok: false, problems: [`${duplicated} lists an id more than once`] };
  const draft = await ACTIONS[known.action](args, input.reader, input.args);
  if (typeof draft === "string") return { ok: false, problems: [draft] };
  const draftUndoCalls = known.risk === "reversible" ? draft.undoCalls : undefined;
  const undoCalls = (result: unknown): UndoCall[] | null => {
    const calls = draftUndoCalls?.(result) ?? null;
    return calls && calls.length > 0 ? calls : null;
  };
  const expected = known.risk === "reversible" ? draft.expected : undefined;
  return {
    ok: true,
    prepared: {
      display: { action: known.action, params: draft.params, ...(family && draft.batchItems ? { batch: await batchPreview(family, draft.batchItems) } : {}) },
      async expectedUndo(createdId, decided) {
        const key = CREATED_KEYS[input.tool] ?? null;
        const calls = undoCalls(key ? { [key]: { id: createdId } } : {});
        const states = expected?.(createdId, decided) ?? null;
        if (!calls || !states || states.length !== calls.length) return null;
        return { calls, postFingerprint: await statesFingerprint(calls, states) };
      },
      fingerprint: await fingerprintOf(draft.reads),
      movePlan: draft.movePlan ?? null,
      risk: known.risk,
      summary: escapeMarkup(draft.summary),
      undoCalls,
    },
  };
}

// ---------- lazy statuses ----------

function isExecutingStale(record: AssistantProposalRecord, now: Date): boolean {
  return record.status === "executing" && now.getTime() - Date.parse(record.updatedAt) > ASSISTANT_EXECUTING_STALE_MS;
}

// An `undoing` proposal older than ASSISTANT_EXECUTING_STALE_MS: a crash
// between claiming the undo and recording it (decision A12).
function isUndoingStale(record: AssistantProposalRecord, now: Date): boolean {
  return record.status === "undoing" && now.getTime() - Date.parse(record.updatedAt) > ASSISTANT_EXECUTING_STALE_MS;
}

function lazyStatus(
  record: AssistantProposalRecord,
  now: Date,
): { errorCode: AssistantProposalErrorCode | null; status: AssistantProposalStatus; undoExpiresAt: string | null } {
  if (record.status === "proposed" && Date.parse(record.expiresAt) <= now.getTime()) {
    return { errorCode: record.errorCode, status: "expired", undoExpiresAt: record.undoExpiresAt };
  }
  if (isExecutingStale(record, now)) {
    return { errorCode: "proposal_unknown_outcome", status: "failed", undoExpiresAt: record.undoExpiresAt };
  }
  // The undo may or may not have run: no undo is offered again.
  if (isUndoingStale(record, now)) return { errorCode: "undo_failed", status: "executed", undoExpiresAt: null };
  return { errorCode: record.errorCode, status: record.status, undoExpiresAt: record.undoExpiresAt };
}

export function publicProposal(record: AssistantProposalRecord, now: Date): AssistantPublicProposal {
  const { errorCode, status, undoExpiresAt } = lazyStatus(record, now);
  const batch = publicBatch({ ...record, status, errorCode });
  return {
    ...(batch ? { batch } : {}),
    ...(batchRevisionChild(record) ? { supersededBy: batchRevisionChild(record) } : {}),
    createdAt: record.createdAt,
    display: { action: record.display.action, params: { ...record.display.params } },
    errorCode,
    executedAt: record.executedAt,
    expiresAt: record.expiresAt,
    id: record.id,
    messageId: record.messageId,
    risk: record.risk,
    status,
    threadId: record.threadId,
    tool: record.tool,
    undoExpiresAt,
  };
}

/** One line the model sees after the assistant message, e.g. `[proposal executed: Move session "A" to "B"]`. */
export function proposalHistoryNote(record: AssistantProposalRecord, now: Date): string {
  const { errorCode, status } = lazyStatus(record, now);
  return `[proposal ${status}${errorCode ? ` (${errorCode})` : ""}: ${record.summary}]`;
}

// ---------- writers (#161) ----------

/** How one MCP call of a step is receipted. */
export interface AssistantEffectReceipt {
  /** The result key of the entity the call creates ("project", "pin", ...), or null when it creates none. */
  createdKey: string | null;
  /** "" for a single call, the session id of a move_sessions move, the call index of an undo. */
  item: string;
  /**
   * What the receipt records, given the id of the entity the call creates
   * (null: none, or not known) and the values its handler decided before
   * writing: the intent, and the undo plan expected right after the call.
   */
  contents(createdId: string | null, decided: AssistantDecidedValues): Promise<AssistantReceiptContents>;
}

// The values a handler decided that its result reports (the receipting
// scope reads them there; the Cloud handlers report them before their
// write instead, cloud-api.ts onDecided).
function decidedFrom(raw: unknown): AssistantDecidedValues {
  const decided: AssistantDecidedValues = {};
  if (!isRecord(raw)) return decided;
  if (isRecord(raw.pin) && typeof raw.pin.number === "number") decided.pinNumber = raw.pin.number;
  if (isRecord(raw.session) && typeof raw.session.collectionId === "string") decided.collectionId = raw.session.collectionId;
  return decided;
}

/** The MCP host of one step: each call's writes commit with its receipt. */
export interface AssistantEffectHost {
  callTool(tool: string, args: Record<string, unknown>, receipt: AssistantEffectReceipt): Promise<unknown>;
}

/** What one step reads, writes and records through. */
export interface AssistantProposalScope {
  host: AssistantEffectHost;
  reader: AssistantStateReader;
  store: AssistantStore;
}

export interface AssistantProposalStep {
  /** No write of the step may start after this instant (epoch ms, on `now`). */
  deadlineAt: number;
  /** The lease the step holds: its writes land only while the proposal still has it. */
  leaseId: string;
  now: () => Date;
  phase: AssistantProposalReceiptPhase;
  proposalId: string;
}

/**
 * Runs one step (the execution of a confirmed proposal, or its undo): the
 * body's writes, receipts and final write commit together where the surface
 * can (Local: one transaction), and each call's writes with its receipt
 * everywhere. A throw means the step did not finish.
 */
export interface AssistantProposalWriter {
  /** A thrown run rolls back every database effect and receipt in this step. */
  atomicStep?: boolean;
  run<T>(step: AssistantProposalStep, body: (scope: AssistantProposalScope) => Promise<T>): Promise<T>;
}

export interface AssistantReceiptingInput {
  host: AssistantToolHost;
  reader: AssistantStateReader;
  store: AssistantStore;
}

/**
 * A scope that writes each call's receipt through the store right after the
 * call returns, only while the step holds its lease. Inside a transaction
 * (the Local writer) the call and its receipt commit together; without one
 * (the Cloud without D1, the tests) a crash between them loses the receipt.
 */
export function receiptingScope(input: AssistantReceiptingInput, step: AssistantProposalStep): AssistantProposalScope {
  let intentWritten = false;
  return {
    host: {
      async callTool(tool, args, receipt) {
        const raw = await input.host.callTool(tool, args);
        const contents = await receipt.contents(receipt.createdKey ? createdId(raw, receipt.createdKey) : null, decidedFrom(raw));
        const intent = intentWritten ? null : contents.intent;
        await input.store.recordProposalReceipt({
          createdAt: step.now().toISOString(),
          intent,
          item: receipt.item,
          phase: step.phase,
          proposalId: step.proposalId,
          undo: contents.undo,
        }, step.leaseId);
        if (intent !== null) intentWritten = true;
        return raw;
      },
    },
    reader: input.reader,
    store: input.store,
  };
}

/** The writer with no transaction around the step: each call is receipted after it returns. */
export function receiptingProposalWriter(input: AssistantReceiptingInput): AssistantProposalWriter {
  return { run: (step, body) => body(receiptingScope(input, step)) };
}

// ---------- leases ----------

/**
 * An executor stops writing this long after its claim; recovery only takes
 * a proposal over past ASSISTANT_EXECUTING_STALE_MS, well after it.
 */
export const ASSISTANT_STEP_DEADLINE_MS = ASSISTANT_EXECUTING_STALE_MS - 30_000;

/** The step no longer holds its lease (a recovery took it) or ran past its deadline: it writes nothing more. */
export class AssistantLeaseLostError extends Error {
  constructor() {
    super("The proposal step lost its lease");
    this.name = "AssistantLeaseLostError";
  }
}

function newLeaseId(): string {
  return `als_${generateNanoId(24)}`;
}

// The step's host, checking before each MCP call that the step is still in
// time and still holds the proposal's lease in the status it claimed.
function leasedScope(scope: AssistantProposalScope, step: AssistantProposalStep, status: AssistantProposalStatus): AssistantProposalScope {
  return {
    ...scope,
    host: {
      async callTool(tool, args, receipt) {
        if (step.now().getTime() > step.deadlineAt) throw new AssistantLeaseLostError();
        const current = await scope.store.getProposal(step.proposalId);
        if (!current || current.status !== status || (current.leaseId ?? null) !== step.leaseId) throw new AssistantLeaseLostError();
        return scope.host.callTool(tool, args, receipt);
      },
    },
  };
}

// ---------- recovery ----------

// The undo of the moves of a move_sessions whose receipts exist, composed
// from what committed with them: each receipt's own inverse step (the move
// back to its source) and the orders read before the moves. Nothing is read
// from the current state.
async function movedUndo(record: AssistantProposalRecord, receipts: AssistantProposalReceipt[]): Promise<AssistantUndoPlan | null> {
  const orders = receipts.find((receipt) => receipt.intent?.orders)?.intent?.orders;
  if (!orders) return null;
  const args = proposalArgs(record.args);
  const target = textArg(args, "collectionId");
  const backs = new Map<string, string>();
  for (const receipt of receipts) {
    const call = receipt.undo?.calls[0];
    if (call && call.tool === "pinar.move_session") backs.set(receipt.item, textArg(call.args, "collectionId"));
  }
  const movedInOrder = listArg(args, "sessionIds").filter((id) => receipts.some((receipt) => receipt.item === id));
  const moves = movedInOrder.flatMap((sessionId) => {
    const source = backs.get(sessionId);
    return source ? [{ sessionId, source, title: "" }] : [];
  });
  if (moves.length !== movedInOrder.length) return null;
  const calls = moveUndoCalls(moves, target, orders);
  if (!calls) return null;
  return { calls, postFingerprint: await statesFingerprint(calls, movedStates(calls, movedInOrder, target, orders)) };
}

// The outcome the execution receipts prove: the intent's result (for
// move_sessions, the counts of the sessions whose move has a receipt) and
// the undo plan computed before the effect and committed with it. The plan
// is never read at recovery: the state may have changed since.
async function receiptOutcome(record: AssistantProposalRecord, receipts: AssistantProposalReceipt[], completed?: unknown): Promise<{ result: unknown; undo: AssistantUndoPlan | null }> {
  const family = batchFamily(record.tool);
  if (!family) {
    const undo = record.risk === "reversible" ? receipts.find((receipt) => receipt.undo !== null)?.undo ?? null : null;
    return { result: receipts.find((receipt) => receipt.intent !== null)?.intent?.result ?? null, undo };
  }
  const ids = listArg(proposalArgs(record.args), family === "move_sessions" ? "sessionIds" : "collectionIds");
  const succeeded = new Set(receipts.filter((receipt) => receipt.proposalId === record.id && receipt.phase === "execute" && ids.includes(receipt.item)).map((receipt) => receipt.item));
  const refused = new Set(isRecord(completed) ? listArg(completed, "refusedIds") : []);
  const notAttempted = new Set(isRecord(completed) ? listArg(completed, "notAttemptedIds") : []);
  const rolledBack = new Set(isRecord(completed) ? listArg(completed, "rolledBackIds") : []);
  const batchOutcomes: AssistantBatchOutcomes = {};
  for (const id of ids) batchOutcomes[await batchItemKey(family, id)] = succeeded.has(id) ? "succeeded" : refused.has(id) ? "failed" : notAttempted.has(id) ? "skipped" : rolledBack.has(id) ? "rolled_back" : "unknown";
  const result = family === "move_sessions"
    ? { failed: ids.length - succeeded.size, moved: succeeded.size }
    : { deleted: succeeded.size, failed: ids.length - succeeded.size };
  return { result: { ...result, ...(record.display.batch ? { batchOutcomes } : {}) }, undo: family === "move_sessions" ? await movedUndo(record, receipts) : null };
}

/** Polling only reads durable receipts; it never claims, settles or runs effects. */
export async function publicProposalProgress(record: AssistantProposalRecord, store: AssistantStore, now: Date): Promise<AssistantPublicProposal> {
  if (batchFamily(record.tool) && record.status === "executing" && record.display.batch) {
    const receipts = await store.listProposalReceipts(record.id, "execute");
    const outcome = await receiptOutcome(record, receipts);
    return publicProposal({ ...record, result: outcome.result }, now);
  }
  return publicProposal(record, now);
}

// An `executing` proposal whose execution receipts exist becomes `executed`
// with what they prove, taking the lease `leaseId` held (the executor's own,
// or the stale one a recovery replaces); null when there is no receipt
// (nothing committed).
async function settleFromExecutionReceipts(
  store: AssistantStore,
  record: AssistantProposalRecord,
  leaseId: string | null,
  now: Date,
  completed?: unknown,
): Promise<AssistantProposalRecord | null> {
  const receipts = await store.listProposalReceipts(record.id, "execute");
  if (receipts.length === 0) return null;
  const outcome = await receiptOutcome(record, receipts, completed);
  const executedAt = receipts[0].createdAt;
  const settled = await store.transitionProposal({
    from: ["executing"],
    id: record.id,
    now: now.toISOString(),
    patch: {
      errorCode: null,
      executedAt,
      leaseId: newLeaseId(),
      result: outcome.result,
      undo: outcome.undo,
      undoExpiresAt: outcome.undo ? new Date(Date.parse(executedAt) + ASSISTANT_UNDO_WINDOW_MS).toISOString() : null,
    },
    requireLease: leaseId,
    to: "executed",
  });
  return settled ?? (await store.getProposal(record.id));
}

// An `undoing` proposal whose every undo call has a receipt becomes
// `undone`; null otherwise.
async function settleFromUndoReceipts(
  store: AssistantStore,
  record: AssistantProposalRecord,
  leaseId: string | null,
  now: Date,
): Promise<AssistantProposalRecord | null> {
  const plan = record.undo;
  if (!plan || plan.calls.length === 0) return null;
  const done = new Set((await store.listProposalReceipts(record.id, "undo")).map((receipt) => receipt.item));
  if (!plan.calls.every((_, index) => done.has(String(index)))) return null;
  const settled = await store.transitionProposal({
    from: ["undoing"],
    id: record.id,
    now: now.toISOString(),
    patch: { leaseId: newLeaseId() },
    requireLease: leaseId,
    to: "undone",
  });
  return settled ?? (await store.getProposal(record.id));
}

// Takes the stale lease of a stuck step over with a compare-and-set on
// it: from then on no write of the old executor lands, so the receipts read
// afterwards are all the step will ever have.
async function takeOver(store: AssistantStore, record: AssistantProposalRecord, now: Date): Promise<{ leaseId: string; record: AssistantProposalRecord } | null> {
  const leaseId = newLeaseId();
  const taken = await store.transitionProposal({
    from: [record.status],
    id: record.id,
    now: now.toISOString(),
    patch: { leaseId },
    requireLease: record.leaseId ?? null,
    to: record.status,
  });
  return taken ? { leaseId, record: taken } : null;
}

/**
 * Resolves a proposal stuck in a step past ASSISTANT_EXECUTING_STALE_MS
 * (its executor stopped writing at ASSISTANT_STEP_DEADLINE_MS): it first
 * takes the stale lease over, so no write of the old executor lands any
 * more, then reads the receipts and settles with its own lease. `executing`
 * with execution receipts becomes `executed`, without any becomes
 * `failed` / proposal_unknown_outcome; `undoing` with a receipt for every
 * undo call becomes `undone`, otherwise `executed` / undo_failed. Any other
 * record comes back as it is.
 */
export async function recoverProposal(input: {
  now: Date;
  reader: AssistantStateReader;
  record: AssistantProposalRecord;
  store: AssistantStore;
}): Promise<AssistantProposalRecord> {
  const { now, record, store } = input;
  if (!isExecutingStale(record, now) && !isUndoingStale(record, now)) return record;
  const taken = await takeOver(store, record, now);
  if (!taken) return (await store.getProposal(record.id)) ?? record;
  const { leaseId } = taken;
  if (record.status === "executing") {
    const settled = await settleFromExecutionReceipts(store, taken.record, leaseId, now);
    if (settled) return settled;
    return (await store.transitionProposal({
      from: ["executing"],
      id: record.id,
      now: now.toISOString(),
      patch: { errorCode: "proposal_unknown_outcome" },
      requireLease: leaseId,
      to: "failed",
    })) ?? (await store.getProposal(record.id)) ?? record;
  }
  const settled = await settleFromUndoReceipts(store, taken.record, leaseId, now);
  if (settled) return settled;
  return (await store.transitionProposal({
    from: ["undoing"],
    id: record.id,
    now: now.toISOString(),
    patch: { errorCode: "undo_failed", undoExpiresAt: null },
    requireLease: leaseId,
    to: "executed",
  })) ?? (await store.getProposal(record.id)) ?? record;
}

/** recoverProposal over a list; a record whose recovery fails comes back as it is. */
export async function recoverProposals(input: {
  now: Date;
  reader: AssistantStateReader;
  records: AssistantProposalRecord[];
  store: AssistantStore;
}): Promise<AssistantProposalRecord[]> {
  const recovered: AssistantProposalRecord[] = [];
  for (const record of input.records) {
    try {
      recovered.push(await recoverProposal({ now: input.now, reader: input.reader, record, store: input.store }));
    } catch {
      recovered.push(record);
    }
  }
  return recovered;
}

// ---------- confirm / reject / undo ----------

type PendingResult =
  | { kind: "ok"; proposal: AssistantProposalRecord }
  | { kind: "not_found" }
  | { code: "proposal_expired" | "proposal_not_pending" | "proposal_in_progress"; kind: "conflict" };

type UndoResult =
  | { kind: "ok"; proposal: AssistantProposalRecord }
  | { kind: "not_found" }
  | { code: "undo_unavailable" | "undo_stale" | "proposal_in_progress"; kind: "conflict" };

// Moves a claimed proposal on, only while it still holds the step's lease;
// when the transition does not apply (the record changed under the claim),
// the stored record is the answer.
async function settle(
  store: AssistantStore,
  input: {
    from: AssistantProposalStatus;
    id: string;
    leaseId: string;
    now: Date;
    patch?: AssistantProposalPatch;
    to: AssistantProposalStatus;
  },
): Promise<{ kind: "ok"; proposal: AssistantProposalRecord } | { kind: "not_found" }> {
  const proposal = (await store.transitionProposal({
    from: [input.from],
    id: input.id,
    now: input.now.toISOString(),
    patch: input.patch,
    requireLease: input.leaseId,
    to: input.to,
  })) ?? (await store.getProposal(input.id));
  return proposal ? { kind: "ok", proposal } : { kind: "not_found" };
}

// What the final write of a single call records, given the created id.
function executionIntent(key: string | null, id: string | null): AssistantProposalIntent {
  return { result: key ? { id } : { ok: true } };
}

// The batch runs pinar.move_session item by item, in order, and keeps going
// after a refusal; each move is receipted with its session id. Nothing moved
// is a failure of the whole proposal. A failure other than the handler's
// refusal (a lost transport reply, a lost lease) may have moved the session
// anyway: the batch stops at once, so the moves that landed are a prefix
// of the requested order, and the step ends unfinished for its receipts to
// tell exactly what moved.
async function executeProposal(
  record: AssistantProposalRecord,
  prepared: PreparedProposal,
  host: AssistantEffectHost,
): Promise<{ raw: unknown; result: unknown }> {
  if (record.tool === "pinar.move_sessions") {
    // The ids the move plan and the receipts use (proposalArgs).
    const args = proposalArgs(record.args);
    const collectionId = textArg(args, "collectionId");
    const sessionIds = listArg(args, "sessionIds");
    const plan = prepared.movePlan;
    const sources = new Map((plan?.moves ?? []).map((move) => [move.sessionId, move.source]));
    // Each move's receipt carries its own inverse and the state it expects
    // right after it; the first one also the orders read before the moves.
    const moveContents = async (sessionId: string): Promise<AssistantReceiptContents> => {
      const source = sources.get(sessionId);
      const calls: UndoCall[] = source ? [{ args: { collectionId: source, sessionId }, tool: "pinar.move_session" }] : [];
      return {
        intent: plan ? { orders: plan.orders, result: null } : null,
        undo: calls.length > 0 && prepared.risk === "reversible"
          ? { calls, postFingerprint: await statesFingerprint(calls, [{ collectionId }]) }
          : null,
      };
    };
    const movedSessionIds: string[] = [];
    const refusedIds: string[] = [];
    let failed = 0;
    for (const sessionId of sessionIds) {
      try {
        await host.callTool("pinar.move_session", { collectionId, sessionId }, { contents: () => moveContents(sessionId), createdKey: null, item: sessionId });
        movedSessionIds.push(sessionId);
      } catch (error) {
        // Only the handler's refusal (a McpToolError, raised before its
        // write or by a guard that rolled its batch back) proves the move
        // had no effect. Any other failure may still land: the batch stops
        // there, so no later move can overtake it, and the step ends
        // unfinished for its receipts to tell what moved.
        if (!(error instanceof McpToolError)) {
          const remaining = sessionIds.slice(sessionIds.indexOf(sessionId) + (error instanceof AssistantLeaseLostError || error instanceof AssistantStateChangedError ? 0 : 1));
          throw new AssistantBatchInterruptedError(error, refusedIds, remaining);
        }
        failed += 1;
        refusedIds.push(sessionId);
      }
    }
    return { raw: { failed, moved: movedSessionIds.length, movedSessionIds }, result: { failed, moved: movedSessionIds.length, refusedIds } };
  }
  if (record.tool === "pinar.delete_collections") {
    const refusedIds: string[] = [];
    let deleted = 0;
    const collectionIds = listArg(proposalArgs(record.args), "collectionIds");
    for (const collectionId of collectionIds) {
      try {
        await host.callTool("pinar.delete_collection", { collectionId }, {
          contents: async () => ({ intent: { result: { ok: true } }, undo: null }),
          createdKey: null,
          item: collectionId,
        });
        deleted += 1;
      } catch (error) {
        if (!(error instanceof McpToolError)) {
          const remaining = collectionIds.slice(collectionIds.indexOf(collectionId) + (error instanceof AssistantLeaseLostError || error instanceof AssistantStateChangedError ? 0 : 1));
          throw new AssistantBatchInterruptedError(error, refusedIds, remaining);
        }
        refusedIds.push(collectionId);
      }
    }
    return { raw: { deleted }, result: { deleted, refusedIds } };
  }
  const key = CREATED_KEYS[record.tool] ?? null;
  const raw = await host.callTool(record.tool, record.args, {
    contents: async (id, decided) => ({ intent: executionIntent(key, id), undo: await prepared.expectedUndo(id, decided) }),
    createdKey: key,
    item: "",
  });
  // Only ids and counts are kept, never the handler's text.
  return { raw, result: key ? { id: createdId(raw, key) } : { ok: true } };
}

// The execution step of a claimed proposal: revalidation, effect, undo plan
// (recorded on the receipts before the final write, so a recovery can offer
// it) and final write, all through the step's scope.
async function executeClaimed(
  claimed: AssistantProposalRecord,
  scope: AssistantProposalScope,
  step: AssistantProposalStep,
): Promise<PendingResult> {
  const { id } = claimed;
  const { leaseId, now } = step;
  let prepared: Awaited<ReturnType<typeof prepareProposal>>;
  try {
    prepared = await prepareProposal({ args: claimed.args, reader: scope.reader, tool: claimed.tool });
  } catch (error) {
    // Nothing ran: a failed read is a failed proposal, and reads that saw
    // two versions of the state a stale one.
    const errorCode = error instanceof AssistantStateChangedError ? "proposal_stale" : "proposal_failed";
    const family = batchFamily(claimed.tool);
    const outcome = family ? await receiptOutcome(claimed, [], { notAttemptedIds: listArg(proposalArgs(claimed.args), family === "move_sessions" ? "sessionIds" : "collectionIds") }) : null;
    return settle(scope.store, { from: "executing", id, leaseId, now: now(), patch: { errorCode, ...(outcome ? { result: outcome.result } : {}) }, to: "failed" });
  }
  if (!prepared.ok || prepared.prepared.fingerprint !== claimed.fingerprint) {
    return settle(scope.store, { from: "executing", id, leaseId, now: now(), patch: { errorCode: "proposal_stale" }, to: "failed" });
  }
  // On the Cloud this revalidation and the effect are separate D1 round
  // trips: every value the revalidation read was snapshotted before the read,
  // and the effect's first batch starts with a guard per snapshot
  // (effects-cloud.ts, preconditions), so a change landing in between aborts
  // that batch whole and the step fails with proposal_stale (an undo, whose
  // state check works the same way, with undo_stale). Locally both run in
  // one transaction.

  const execution = await executeProposal(claimed, prepared.prepared, leasedScope(scope, step, "executing").host);

  // The final write records what the receipts committed with the effect,
  // exactly as a recovery would: the result and the undo plan computed
  // before the effect. The state is not read again: a change that lands
  // after the effect makes the undo stale instead of joining its baseline.
  const receipts = await scope.store.listProposalReceipts(id, "execute");
  const outcome = batchFamily(claimed.tool) || receipts.length > 0 ? await receiptOutcome(claimed, receipts, execution.result) : { result: execution.result, undo: null };
  const batchFailed = batchFamily(claimed.tool) !== null && receipts.length === 0;
  const executedAt = now();
  try {
    return await settle(scope.store, {
    from: "executing",
    id,
    leaseId,
    now: executedAt,
    patch: {
      errorCode: batchFailed ? "proposal_failed" : null,
      executedAt: executedAt.toISOString(),
      result: outcome.result,
      undo: outcome.undo,
      undoExpiresAt: outcome.undo ? new Date(executedAt.getTime() + ASSISTANT_UNDO_WINDOW_MS).toISOString() : null,
    },
    to: batchFailed ? "failed" : "executed",
  });
  } catch (error) {
    // A failed final write does not erase a live executor's proven refusals.
    // Receipts still decide successes after the lease is revoked.
    if (batchFamily(claimed.tool) && isRecord(execution.result)) {
      throw new AssistantBatchInterruptedError(error, listArg(execution.result, "refusedIds"), []);
    }
    throw error;
  }
}

export async function confirmProposal(input: {
  host: AssistantToolHost;
  id: string;
  now: () => Date;
  reader: AssistantStateReader;
  store: AssistantStore;
  /** Defaults to receiptingProposalWriter over host, reader and store. */
  writer?: AssistantProposalWriter;
}): Promise<PendingResult> {
  const { id, now, reader, store } = input;
  const writer = input.writer ?? receiptingProposalWriter(input);
  const claimedAt = now();
  const leaseId = newLeaseId();
  const claimed = await store.transitionProposal({
    from: ["proposed"],
    id,
    now: claimedAt.toISOString(),
    patch: { leaseId },
    requireBefore: "expiresAt",
    to: "executing",
  });
  if (!claimed) {
    const stored = await store.getProposal(id);
    if (!stored) return { kind: "not_found" };
    // A stale execution whose effect committed resolves to executed.
    const current = await recoverProposal({ now: claimedAt, reader, record: stored, store });
    if (current.status === "executed") return { kind: "ok", proposal: current };
    if (current.status === "proposed" || current.status === "expired") {
      // The claim only fails on a `proposed` record through the expiry
      // guard: the lazy status is recorded.
      if (current.status === "proposed") {
        await store.transitionProposal({ from: ["proposed"], id, now: claimedAt.toISOString(), to: "expired" });
      }
      return { code: "proposal_expired", kind: "conflict" };
    }
    if (current.status === "executing" && !isExecutingStale(current, claimedAt)) {
      return { code: "proposal_in_progress", kind: "conflict" };
    }
    return { code: "proposal_not_pending", kind: "conflict" };
  }

  const step: AssistantProposalStep = {
    deadlineAt: claimedAt.getTime() + ASSISTANT_STEP_DEADLINE_MS,
    leaseId,
    now,
    phase: "execute",
    proposalId: id,
  };
  try {
    return await writer.run(step, (scope) => executeClaimed(claimed, scope, step));
  } catch (error) {
    // The step did not finish. Its receipts tell whether the effect
    // committed (a handler may fail after a write, and the final write
    // itself may be what failed): then the lost final write is recovered.
    // Without receipts, a McpToolError is the handler refusing the call (the
    // proposal failed) and any other error leaves the outcome unknown. No
    // message is kept either way. The step first takes its own lease over:
    // a batch of it still in flight (a lost transport reply) no longer
    // lands, so the receipts read next are all it will ever have. After a
    // recovery took the lease, the stored record is the answer.
    const taken = await takeOver(store, claimed, now());
    if (!taken) return settledRecord(store, id);
    const family = batchFamily(claimed.tool);
    const interrupted = error instanceof AssistantBatchInterruptedError
      ? { refusedIds: error.refusedIds, notAttemptedIds: error.notAttemptedIds, ...(writer.atomicStep && family ? { rolledBackIds: listArg(proposalArgs(claimed.args), family === "move_sessions" ? "sessionIds" : "collectionIds") } : {}) }
      : writer.atomicStep && family ? { rolledBackIds: listArg(proposalArgs(claimed.args), family === "move_sessions" ? "sessionIds" : "collectionIds") } : undefined;
    const recovered = await settleFromExecutionReceipts(store, taken.record, taken.leaseId, now(), interrupted);
    if (recovered) return { kind: "ok", proposal: recovered };
    const original = error instanceof AssistantBatchInterruptedError ? error.original : error;
    const errorCode: AssistantProposalErrorCode = original instanceof AssistantStateChangedError
      ? "proposal_stale"
      : original instanceof McpToolError || (writer.atomicStep && family) ? "proposal_failed" : "proposal_unknown_outcome";
    const outcome = interrupted ? await receiptOutcome(claimed, [], interrupted) : null;
    return settle(store, { from: "executing", id, leaseId: taken.leaseId, now: now(), patch: { errorCode, ...(outcome ? { result: outcome.result } : {}) }, to: "failed" });
  }
}

export async function rejectProposal(input: { id: string; now: () => Date; store: AssistantStore }): Promise<PendingResult> {
  const { id, store } = input;
  const at = input.now().toISOString();
  const rejected = await store.transitionProposal({ from: ["proposed"], id, now: at, requireBefore: "expiresAt", to: "rejected" });
  if (rejected) return { kind: "ok", proposal: rejected };
  const current = await store.getProposal(id);
  if (!current) return { kind: "not_found" };
  if (current.status === "proposed") {
    await store.transitionProposal({ from: ["proposed"], id, now: at, to: "expired" });
  }
  return { code: "proposal_not_pending", kind: "conflict" };
}

function undoAvailable(record: AssistantProposalRecord, now: Date): boolean {
  return (
    record.status === "executed"
    && record.risk === "reversible"
    && record.undo !== null
    && record.undoExpiresAt !== null
    && now.getTime() < Date.parse(record.undoExpiresAt)
  );
}

// The undo step of a claimed proposal: the state check, the undo calls (each
// receipted with its index) and the final write, all through the step's
// scope.
async function undoClaimed(
  claimed: AssistantProposalRecord,
  plan: AssistantUndoPlan,
  scope: AssistantProposalScope,
  step: AssistantProposalStep,
): Promise<UndoResult> {
  const { id } = claimed;
  const { leaseId, now } = step;
  let current: string | null;
  try {
    current = await undoStateFingerprint(plan.calls, scope.reader);
  } catch (error) {
    if (!(error instanceof AssistantStateChangedError)) {
      return settle(scope.store, { from: "undoing", id, leaseId, now: now(), patch: { errorCode: "undo_failed", undoExpiresAt: null }, to: "executed" });
    }
    // Its reads saw two versions of the state: stale, like a changed one.
    current = null;
  }
  if (current !== plan.postFingerprint) {
    const settled = await settle(scope.store, {
      from: "undoing",
      id,
      leaseId,
      now: now(),
      patch: { errorCode: "undo_stale", undoExpiresAt: null },
      to: "executed",
    });
    return settled.kind === "ok" ? { code: "undo_stale", kind: "conflict" } : settled;
  }
  const host = leasedScope(scope, step, "undoing").host;
  for (const [index, call] of plan.calls.entries()) {
    await host.callTool(call.tool, call.args, { contents: async () => ({ intent: null, undo: null }), createdKey: null, item: String(index) });
  }
  return settle(scope.store, { from: "undoing", id, leaseId, now: now(), to: "undone" });
}

export async function undoProposal(input: {
  host: AssistantToolHost;
  id: string;
  now: () => Date;
  reader: AssistantStateReader;
  store: AssistantStore;
  /** Defaults to receiptingProposalWriter over host, reader and store. */
  writer?: AssistantProposalWriter;
}): Promise<UndoResult> {
  const { id, now, reader, store } = input;
  const writer = input.writer ?? receiptingProposalWriter(input);
  const at = now();
  const stored = await store.getProposal(id);
  if (!stored) return { kind: "not_found" };
  // A stale execution whose effect committed becomes executed (and undoable
  // when its undo plan was recorded) first; a stale undo whose calls all
  // committed becomes undone.
  const record = await recoverProposal({ now: at, reader, record: stored, store });
  if ((record.status === "undoing" && !isUndoingStale(record, at)) || (record.status === "executing" && !isExecutingStale(record, at))) {
    return { code: "proposal_in_progress", kind: "conflict" };
  }
  if (!undoAvailable(record, at)) return { code: "undo_unavailable", kind: "conflict" };
  const leaseId = newLeaseId();
  const claimed = await store.transitionProposal({
    from: ["executed"],
    id,
    now: at.toISOString(),
    patch: { leaseId },
    requireBefore: "undoExpiresAt",
    to: "undoing",
  });
  if (!claimed) {
    const current = await store.getProposal(id);
    if (!current) return { kind: "not_found" };
    return current.status === "undoing" && !isUndoingStale(current, at)
      ? { code: "proposal_in_progress", kind: "conflict" }
      : { code: "undo_unavailable", kind: "conflict" };
  }
  // The plan cannot change while the proposal is `executed`; the claimed
  // record carries the same plan undoAvailable checked.
  const plan = claimed.undo as AssistantUndoPlan;

  const step: AssistantProposalStep = {
    deadlineAt: at.getTime() + ASSISTANT_STEP_DEADLINE_MS,
    leaseId,
    now,
    phase: "undo",
    proposalId: id,
  };
  try {
    return await writer.run(step, (scope) => undoClaimed(claimed, plan, scope, step));
  } catch (error) {
    // The step did not finish. It first takes its own lease over, so an undo
    // batch still in flight no longer lands; then a receipt for every undo
    // call means all its work committed and only the final write was lost.
    const taken = await takeOver(store, claimed, now());
    if (!taken) return settledRecord(store, id);
    const recovered = await settleFromUndoReceipts(store, taken.record, taken.leaseId, now());
    if (recovered) return { kind: "ok", proposal: recovered };
    // The state changed between the check and the first undo call (its
    // batch aborted whole): the same answer as a check that saw it.
    const stale = error instanceof AssistantStateChangedError;
    const settled = await settle(store, {
      from: "undoing",
      id,
      leaseId: taken.leaseId,
      now: now(),
      patch: { errorCode: stale ? "undo_stale" : "undo_failed", undoExpiresAt: null },
      to: "executed",
    });
    return stale && settled.kind === "ok" ? { code: "undo_stale", kind: "conflict" } : settled;
  }
}

// The stored record once another step settled it.
async function settledRecord(store: AssistantStore, id: string): Promise<{ kind: "ok"; proposal: AssistantProposalRecord } | { kind: "not_found" }> {
  const proposal = await store.getProposal(id);
  return proposal ? { kind: "ok", proposal } : { kind: "not_found" };
}
