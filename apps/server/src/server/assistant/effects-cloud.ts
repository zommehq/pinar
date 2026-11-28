// Cloud receipts of a proposal's effect (#161).
//
// The Cloud MCP handlers (cloud-api.ts, mcp/cloud/*) read and write D1 in
// many small steps spread over shared functions, so an effect is not rebuilt
// as one batch of statements. Instead the handler runs over a D1 binding
// (receiptD1) that turns every batch writing the tool's own tables (a lone
// write runs as a batch of its own) into:
//
//   [lease guard, statement, (change guard after each proving write), ..., receipt]
//
// - the lease guard aborts the batch when the step no longer holds the
//   proposal's lease (a recovery took it over), so an old executor writes
//   nothing after a recovery;
// - the change guard aborts the batch when a proving write changed no row
//   (its target moved or vanished since the handler read it), so a batch
//   never commits part of its writes;
// - the receipt then proves every write of the batch, in the same commit.
// A guard aborts with an INSERT into assistant_effect_guards, whose CHECK
// refuses it: plain SQL that runs the same on D1 and libSQL. The aborted
// batch reaches the handler as a McpToolError ("The state changed").
// Reads, and batches that write no proving table (the pin index marks, the
// default Inbox a first access creates), pass through unchanged.
//
// A write proves the effect only when it is on the tool's tables
// (CLOUD_EFFECT_TABLES) and binds the effect's own target: the id a creation
// names before the write (cloud-api.ts presetId; a pin's id travels inside
// pins_json), or, for every other tool, one of its target ids
// (cloudEffectTargets). Setup writes on the same tables (the default
// Personal project and Inbox a first access creates, through
// ensureDefaultDestination, in create_*, reorder_*, delete_collection and
// delete_project), and the siblings a delete_collection promotes, bind no
// target: they run unguarded and prove nothing.
//
// Per tool:
// - the creations (add_pin_comment, create_*) are proven by the write that
//   binds their id, so the receipt names the entity that exists;
// - every other effect is one D1 batch: move_session, rename_*, reorder_*,
//   delete_batch, delete_collection, delete_pin, delete_session,
//   edit_pin_comment, edit_pin_note, update_session, finish_batch,
//   conclude_pin, reopen_pin, publish_share and revoke_share (the token and
//   its audit event), update_preferences (the upsert of the person's
//   owner_preferences row, bound to the owner id, which only sets the
//   columns of the keys it patches), and delete_project (its collections,
//   their sessions moved to the Inbox and the project, cloud-api.ts
//   deleteProjectContainer), so each commits whole with its receipt or not
//   at all;
// - a batch with an event or audit row proves its state write too, never the
//   row alone: conclude_pin/reopen_pin guard both the event and the UPDATE
//   of pin_reviews (a compare-and-set on the status the handler read), and
//   publish_share/revoke_share prove the share_tokens write, not its audit
//   event. The other tools write no such row (audited: delete_pin and
//   delete_session prove their sessions write, delete_batch its batches
//   write, the moves their sessions write);
// - the screenshot of a deleted session (R2) is removed after its D1 batch,
//   best effort, as before: a lost removal leaves an orphan object, never a
//   row without its record.

import { McpToolError } from "../mcp-protocol";
import { ASSISTANT_PREFERENCE_KEYS, type AssistantPreferenceKey, type AssistantStateReader } from "./state-reader";
import { AssistantStateChangedError, assistantStepStatus, type AssistantProposalReceiptPhase, type AssistantReceiptContents } from "./store";
import { cloudProposalReceiptStatement, type AssistantD1Database, type AssistantD1Statement } from "./store-cloud";

/**
 * The D1 tables whose writes prove each tool's effect (the MCP name of every
 * proposal and undo call): a table name for any write on it, or a verb and
 * a table ("UPDATE pin_reviews") for that write only.
 */
export const CLOUD_EFFECT_TABLES: Readonly<Record<string, readonly string[]>> = {
  "pinar.add_pin_comment": ["pin_comments"],
  // The event and the state it moves: both must change a row. Only the
  // UPDATE of pin_reviews counts; the open reviews a first review INSERTs
  // (ON CONFLICT DO NOTHING) are setup.
  "pinar.conclude_pin": ["pin_review_events", "UPDATE pin_reviews"],
  "pinar.create_batch": ["batches"],
  "pinar.create_collection": ["collections"],
  "pinar.create_pin": ["sessions"],
  "pinar.create_project": ["projects"],
  "pinar.create_session": ["sessions"],
  "pinar.delete_batch": ["batches"],
  "pinar.delete_collection": ["collections"],
  "pinar.delete_pin": ["sessions"],
  "pinar.delete_pin_comment": ["pin_comments"],
  "pinar.delete_project": ["projects"],
  "pinar.delete_session": ["sessions"],
  "pinar.edit_pin_comment": ["pin_comments"],
  "pinar.edit_pin_note": ["sessions"],
  "pinar.finish_batch": ["batches"],
  "pinar.move_session": ["sessions"],
  "pinar.publish_share": ["share_tokens"],
  "pinar.rename_batch": ["batches"],
  "pinar.rename_collection": ["collections"],
  "pinar.rename_project": ["projects"],
  "pinar.reopen_pin": ["pin_review_events", "UPDATE pin_reviews"],
  "pinar.reorder_collections": ["collections"],
  "pinar.reorder_projects": ["projects"],
  "pinar.reorder_sessions": ["sessions"],
  "pinar.revoke_share": ["share_tokens"],
  "pinar.update_preferences": ["owner_preferences"],
  "pinar.update_session": ["sessions"],
};

/**
 * The ids a proving write of the tool binds: its target, from the call's
 * arguments as the handlers read them (trimmed, like mcp/cloud/args.ts),
 * compared exactly with the statement's parameters. The preferences are
 * the account's own row: their target is the owner id.
 */
export function cloudEffectTargets(tool: string, args: Record<string, unknown>, ownerId: string): string[] {
  if (tool === "pinar.update_preferences") return [ownerId];
  return effectTargets(tool, args).map((id) => id.trim());
}

function effectTargets(tool: string, args: Record<string, unknown>): string[] {
  const text = (key: string) => (typeof args[key] === "string" ? [String(args[key])] : []);
  switch (tool) {
    case "pinar.conclude_pin":
    case "pinar.reopen_pin":
      return text("pinId");
    case "pinar.delete_pin_comment":
    case "pinar.edit_pin_comment":
      return text("commentId");
    case "pinar.delete_batch":
    case "pinar.finish_batch":
    case "pinar.rename_batch":
      return text("batchId");
    case "pinar.delete_collection":
    case "pinar.rename_collection":
    case "pinar.reorder_sessions":
      return text("collectionId");
    case "pinar.delete_project":
    case "pinar.rename_project":
      return text("projectId");
    case "pinar.reorder_collections":
      return Array.isArray(args.items)
        ? args.items.flatMap((item) => (typeof item === "object" && item !== null && "id" in item && typeof item.id === "string" ? [item.id] : []))
        : [];
    case "pinar.reorder_projects":
      return Array.isArray(args.ids) ? args.ids.filter((id): id is string => typeof id === "string") : [];
    case "pinar.publish_share":
    case "pinar.revoke_share":
      return text("resourceId");
    case "pinar.create_pin":
    case "pinar.delete_pin":
    case "pinar.delete_session":
    case "pinar.edit_pin_note":
    case "pinar.move_session":
    case "pinar.update_session":
      return text("sessionId");
    default:
      // The creations are proven by their created id instead.
      return [];
  }
}

// ---------- preconditions (#161) ----------
//
// The state a step revalidates (prepare's reads, and undo's comparison with
// the plan's fingerprint) goes through the Cloud state reader, which reads
// D1 in separate round trips from the effect's writes. So each statement a
// reader call runs goes in one D1 batch (one transaction) with a read of the
// raw values that call depends on (CLOUD_STATE: a JSON of the row, or of the
// rows of a list, compared with IS): the snapshot is exactly the version the
// call read, which the fingerprint and the undo plan derive from
// (consistentReadD1). Two reads of a value that saw two versions refuse the
// step as a changed state (AssistantStateChangedError), whatever the order of
// the versions, so an A, B, A alternation never passes. The step's first
// proving batch then starts with a guard per snapshot: when any value
// changed since, the batch aborts with assistant_state_guard and nothing of
// it commits, so a change landing anywhere between the revalidation and the
// first write aborts the step.
//
// A step of several calls (a batch move, an undo of several calls) guards
// every batch, not only the first (cloudStepState). Each later batch guards
// the snapshots that concern its call (one of the call's ids is among the
// snapshot's parameters or in its value: the moved session's row, the
// source list that holds it, the target collection's row and list) and only
// reads the others at its start. Every batch also reads every snapshot at
// its end, in the same transaction: that is the state its own writes left,
// with no concurrent write in it, and the next batch compares with it. A
// snapshot read at the start of a batch with another value than the kept one
// changed concurrently: it keeps its old value, so the batch that concerns
// it aborts. The expressions use json1 (json_array, json_group_array), which
// D1 and libSQL both ship.

/** A raw D1 value a reader call depends on: an SQL expression and its parameters. */
export interface CloudStateDependency {
  expression: string;
  params: unknown[];
}

/** A dependency with the value it had when the step revalidated. */
export interface CloudStateSnapshot extends CloudStateDependency {
  value: unknown;
}

// The owner_preferences columns of each preference the assistant may patch
// (cloud-api.ts deliveryPreferencesFromOwnerRow).
const PREFERENCE_COLUMNS: Record<AssistantPreferenceKey, readonly string[]> = {
  autoCaptureDestination: ["auto_capture_destination"],
  captureDestination: ["capture_project_id", "capture_collection_id"],
  componentTarget: ["component_target"],
  copyOnFinishBatch: ["copy_on_finish_batch"],
  copyViewerContent: ["copy_viewer_content"],
  handoffMode: ["handoff_mode"],
  includeScreenshot: ["include_screenshot"],
  includeViewer: ["include_viewer"],
  language: ["language"],
  voicePostProcessing: ["voice_post_processing"],
};

// Each owner-scoped entity a reader call reads, with the fields its output
// (and so the fingerprint) derives from, and a little more.
export const CLOUD_STATE = {
  batchRow: (ownerId: string, id: string): CloudStateDependency => ({
    expression: "(SELECT json_array(label, finished_at) FROM batches WHERE id = ? AND user_id = ?)",
    params: [id, ownerId],
  }),
  batchSessions: (ownerId: string, id: string): CloudStateDependency => ({
    expression: "(SELECT json_group_array(id) FROM (SELECT id FROM sessions WHERE batch_id = ? AND user_id = ? ORDER BY id))",
    params: [id, ownerId],
  }),
  collectionRow: (ownerId: string, id: string): CloudStateDependency => ({
    expression: "(SELECT json_array(name, parent_id, project_id, position) FROM collections WHERE id = ? AND owner_id = ?)",
    params: [id, ownerId],
  }),
  collectionSessions: (ownerId: string, id: string): CloudStateDependency => ({
    expression: "(SELECT json_group_array(json_array(id, position)) FROM (SELECT id, position FROM sessions WHERE collection_id = ? AND user_id = ? ORDER BY id))",
    params: [id, ownerId],
  }),
  pinComments: (sessionId: string, pinId: string): CloudStateDependency => ({
    expression: "(SELECT json_group_array(json_array(id, body)) FROM (SELECT id, body FROM pin_comments WHERE capture_id = ? AND pin_id = ? ORDER BY id))",
    params: [sessionId, pinId],
  }),
  projectCollections: (ownerId: string, projectId: string): CloudStateDependency => ({
    expression: "(SELECT json_group_array(json_array(id, name, parent_id, position)) FROM (SELECT id, name, parent_id, position FROM collections WHERE project_id = ? AND owner_id = ? ORDER BY id))",
    params: [projectId, ownerId],
  }),
  projectRow: (ownerId: string, id: string): CloudStateDependency => ({
    expression: "(SELECT json_array(name, position) FROM projects WHERE id = ? AND owner_id = ?)",
    params: [id, ownerId],
  }),
  // Only the columns of the named keys: a change to another preference is
  // not a change of the state the call depends on. No row reads as NULL.
  ownerPreferences: (ownerId: string, keys: readonly AssistantPreferenceKey[]): CloudStateDependency => ({
    expression: `(SELECT json_array(${ASSISTANT_PREFERENCE_KEYS.filter((key) => keys.includes(key)).flatMap((key) => PREFERENCE_COLUMNS[key]).join(", ")}) FROM owner_preferences WHERE owner_id = ?)`,
    params: [ownerId],
  }),
  projects: (ownerId: string): CloudStateDependency => ({
    expression: "(SELECT json_group_array(json_array(id, position)) FROM (SELECT id, position FROM projects WHERE owner_id = ? ORDER BY id))",
    params: [ownerId],
  }),
  sessionRow: (ownerId: string, id: string): CloudStateDependency => ({
    expression: "(SELECT json_array(collection_id, title, url, pins_json, pin_count, batch_id, position) FROM sessions WHERE id = ? AND user_id = ?)",
    params: [id, ownerId],
  }),
  shareTokens: (ownerId: string, resourceType: string, resourceId: string): CloudStateDependency => ({
    expression: "(SELECT json_group_array(id) FROM (SELECT id FROM share_tokens WHERE resource_type = ? AND resource_id = ? AND owner_id = ? AND status = 'active' ORDER BY id))",
    params: [resourceType, resourceId, ownerId],
  }),
};

// The dependencies of a share's resource name.
function shareResource(ownerId: string, resourceType: string, resourceId: string): CloudStateDependency[] {
  if (resourceType === "session") return [CLOUD_STATE.sessionRow(ownerId, resourceId)];
  if (resourceType === "collection") return [CLOUD_STATE.collectionRow(ownerId, resourceId)];
  if (resourceType === "batch") return [CLOUD_STATE.batchRow(ownerId, resourceId)];
  return [CLOUD_STATE.projectRow(ownerId, resourceId)];
}

/**
 * The Cloud state reader with every call reading through consistentReadD1:
 * `readerOn` builds the reader over that call's binding, and `observe` gets
 * the snapshots of the values the call depends on, as its statements read them.
 */
export function recordingStateReader(
  readerOn: (db: AssistantD1Database) => AssistantStateReader,
  db: AssistantD1Database,
  ownerId: string,
  observe: (snapshots: CloudStateSnapshot[]) => void,
): AssistantStateReader {
  const call = <T>(dependencies: CloudStateDependency[], read: (reader: AssistantStateReader) => Promise<T>): Promise<T> =>
    read(readerOn(consistentReadD1(db, dependencies, observe)));
  return {
    batch: (id) => call([CLOUD_STATE.batchRow(ownerId, id), CLOUD_STATE.batchSessions(ownerId, id)], (reader) => reader.batch(id)),
    collection: (id) => call([CLOUD_STATE.collectionRow(ownerId, id), CLOUD_STATE.collectionSessions(ownerId, id)], (reader) => reader.collection(id)),
    collectionPlacements: (projectId) => call([CLOUD_STATE.projectRow(ownerId, projectId), CLOUD_STATE.projectCollections(ownerId, projectId)], (reader) => reader.collectionPlacements(projectId)),
    comment: (sessionId, pinId, commentId) => call([CLOUD_STATE.sessionRow(ownerId, sessionId), CLOUD_STATE.pinComments(sessionId, pinId)], (reader) => reader.comment(sessionId, pinId, commentId)),
    pin: (sessionId, pinId) => call([CLOUD_STATE.sessionRow(ownerId, sessionId), CLOUD_STATE.pinComments(sessionId, pinId)], (reader) => reader.pin(sessionId, pinId)),
    preferences: (keys) => call([CLOUD_STATE.ownerPreferences(ownerId, keys)], (reader) => reader.preferences(keys)),
    project: (id) => call([CLOUD_STATE.projectRow(ownerId, id), CLOUD_STATE.projectCollections(ownerId, id)], (reader) => reader.project(id)),
    projectOrder: () => call([CLOUD_STATE.projects(ownerId)], (reader) => reader.projectOrder()),
    session: (id) => call([CLOUD_STATE.sessionRow(ownerId, id)], (reader) => reader.session(id)),
    sessionOrder: (collectionId) => call([CLOUD_STATE.collectionRow(ownerId, collectionId), CLOUD_STATE.collectionSessions(ownerId, collectionId)], (reader) => reader.sessionOrder(collectionId)),
    share: (resourceType, resourceId) => call([...shareResource(ownerId, resourceType, resourceId), CLOUD_STATE.shareTokens(ownerId, resourceType, resourceId)], (reader) => reader.share(resourceType, resourceId)),
  };
}

/**
 * A D1 binding for one reader call: each statement runs in one batch with a
 * read of every dependency, so the snapshots `observe` gets are the version
 * that statement read. A snapshot the batch did not return fails the read.
 */
export function consistentReadD1(
  db: AssistantD1Database,
  dependencies: CloudStateDependency[],
  observe: (snapshots: CloudStateSnapshot[]) => void,
): AssistantD1Database {
  const inner = new WeakMap<AssistantD1Statement, AssistantD1Statement>();
  const withSnapshots = async (statements: AssistantD1Statement[]): Promise<unknown[]> => {
    const reads = dependencies.map((dependency) => db.prepare(`SELECT ${dependency.expression} AS value`).bind(...dependency.params));
    const results = await db.batch([...statements, ...reads]);
    const list = isD1ResultList(results) ? results : [];
    observe(dependencies.map((dependency, index) => {
      const read = readValue(list[statements.length + index]);
      if (!read.found) throw new Error("The state read returned no snapshot");
      return { ...dependency, value: read.value };
    }));
    return list.slice(0, statements.length);
  };
  const wrap = (statement: AssistantD1Statement): AssistantD1Statement => {
    const wrapped: AssistantD1Statement = {
      async all() {
        const [result] = await withSnapshots([statement]);
        return { meta: resultMeta(result), results: resultRows(result) };
      },
      bind(...values: unknown[]) {
        return wrap(statement.bind(...values));
      },
      async first() {
        const [result] = await withSnapshots([statement]);
        return resultRows(result)[0] ?? null;
      },
      async run() {
        const [result] = await withSnapshots([statement]);
        return { meta: resultMeta(result), results: resultRows(result) };
      },
    };
    inner.set(wrapped, statement);
    return wrapped;
  };
  return {
    batch: (statements) => withSnapshots(statements.map((statement) => inner.get(statement) ?? statement)),
    prepare: (query) => wrap(db.prepare(query)),
  };
}

/** The guard that aborts a batch with assistant_state_guard when the dependency no longer has its snapshot's value. */
export function stateGuard(db: AssistantD1Database, snapshot: CloudStateSnapshot): AssistantD1Statement {
  return db.prepare(`INSERT INTO assistant_effect_guards (ok) SELECT 2 WHERE ${snapshot.expression} IS NOT ?`)
    .bind(...snapshot.params, snapshot.value);
}

/** The constraint name in the error of a batch a precondition guard aborted. */
export const CLOUD_STATE_GUARD = "assistant_state_guard";

// Reads a snapshot's value inside a batch.
function stateRead(db: AssistantD1Database, snapshot: CloudStateSnapshot): AssistantD1Statement {
  return db.prepare(`SELECT ${snapshot.expression} AS value`).bind(...snapshot.params);
}

interface ReadValue {
  found: boolean;
  value: unknown;
}

function readValue(result: unknown): ReadValue {
  const [row] = resultRows(result);
  return row && "value" in row ? { found: true, value: row.value ?? null } : { found: false, value: null };
}

/** The precondition statements of one guarded batch, and what it keeps from their results. */
export interface CloudStatePass {
  /** Called with the results of head and tail once the batch committed. */
  commit(head: unknown[], tail: unknown[]): void;
  /** Right after the lease guard: a guard per snapshot the batch concerns, then a read of every other one. */
  head: AssistantD1Statement[];
  /** At the end of the batch: a read of every snapshot, the state the batch left. */
  tail: AssistantD1Statement[];
}

/** The snapshots of a step's revalidation, guarded in each of its batches. */
export interface CloudStepState {
  /** The precondition statements of a guarded batch whose call names these ids. */
  pass(touched: string[]): CloudStatePass;
  /**
   * Keeps the snapshots a reader call's statement read with it. A value
   * already kept with another version throws AssistantStateChangedError:
   * the step's reads saw two versions of the state.
   */
  observe(snapshots: CloudStateSnapshot[]): void;
}

// A snapshot concerns a call when one of the call's ids is among its
// parameters or in its value (the JSON quotes every id).
function concerns(snapshot: CloudStateSnapshot, touched: string[]): boolean {
  return touched.some((id) =>
    snapshot.params.includes(id) || (typeof snapshot.value === "string" && snapshot.value.includes(JSON.stringify(id))));
}

/** Every string a call's arguments hold: the ids a batch of that call touches (and its text, harmlessly). */
export function touchedIds(args: unknown): string[] {
  if (typeof args === "string") return [args];
  if (Array.isArray(args)) return args.flatMap(touchedIds);
  if (typeof args === "object" && args !== null) return Object.values(args).flatMap(touchedIds);
  return [];
}

export function cloudStepState(db: AssistantD1Database): CloudStepState {
  const snapshots = new Map<string, CloudStateSnapshot>();
  // Until a batch committed, a batch guards every snapshot.
  let committed = false;
  return {
    pass(touched) {
      const entries = [...snapshots.entries()];
      const guarded = entries.filter(([, snapshot]) => !committed || concerns(snapshot, touched));
      const others = entries.filter((entry) => !guarded.includes(entry));
      return {
        commit(head, tail) {
          committed = true;
          entries.forEach(([key, snapshot], index) => {
            const other = others.findIndex((entry) => entry[0] === key);
            if (other >= 0) {
              const before = readValue(head[guarded.length + other]);
              // Changed by another writer before this batch: the old value
              // stays, so the batch that concerns it aborts.
              if (!before.found || before.value !== snapshot.value) return;
            }
            const after = readValue(tail[index]);
            if (after.found) snapshots.set(key, { ...snapshot, value: after.value });
          });
        },
        head: [...guarded.map(([, snapshot]) => stateGuard(db, snapshot)), ...others.map(([, snapshot]) => stateRead(db, snapshot))],
        tail: entries.map(([, snapshot]) => stateRead(db, snapshot)),
      };
    },
    observe(observed) {
      for (const snapshot of observed) {
        const key = JSON.stringify([snapshot.expression, snapshot.params]);
        const kept = snapshots.get(key);
        if (!kept) snapshots.set(key, snapshot);
        else if (kept.value !== snapshot.value) throw new AssistantStateChangedError();
      }
    },
  };
}

export interface CloudEffectReceipt {
  /** The id the effect creates; only a write that binds it proves the effect. null when it creates none. */
  createdId: string | null;
  /** No batch of the effect starts after this instant (epoch ms, on `now`). */
  deadlineAt: number;
  /** The lease the step holds; a batch aborts once the proposal no longer has it. */
  leaseId: string;
  now: () => Date;
  /** Called once a receipt carrying the intent committed. */
  onIntentCommitted(): void;
  /** Called when a precondition guard aborted a batch: the state the step revalidated changed. */
  onStateChanged(): void;
  ownerId: string;
  /** The receipt; its createdAt is stamped when the batch runs. */
  receipt: CloudEffectReceiptRow;
  /** The precondition statements of the next proving batch (CloudStepState.pass). */
  preconditions(): CloudStatePass;
  /** The ids a proving write binds when the effect creates nothing (cloudEffectTargets). */
  targetIds: string[];
  tool: string;
}

/** The receipt of an effect; its contents are read when its batch runs, after the handler decided its values. */
export interface CloudEffectReceiptRow {
  contents(): Promise<AssistantReceiptContents>;
  item: string;
  phase: AssistantProposalReceiptPhase;
  proposalId: string;
}

interface WrittenStatement {
  sql: string;
  values: unknown[];
}

/**
 * The guard a statement list puts right after a write that must change a
 * row: the batch aborts when it changed none (shared by the handlers'
 * statement lists, cloud-api.ts changedRowGuard, and receiptD1).
 */
export const CLOUD_CHANGED_ROW_GUARD_SQL = "INSERT INTO assistant_effect_guards (ok) SELECT 0 WHERE changes() = 0";

/**
 * The same guard for a write whose row a concurrent change may have taken
 * away (a session moved out of a collection being deleted): the batch
 * aborts with assistant_state_guard, a changed state (CLOUD_STATE_GUARD).
 */
export const CLOUD_STATE_CHANGED_ROW_GUARD_SQL = "INSERT INTO assistant_effect_guards (ok) SELECT 2 WHERE changes() = 0";

/** The constraint name in the error of a batch a guard aborted. */
export const CLOUD_EFFECT_GUARD = "assistant_effect_guard";

const WRITE_VERBS: Record<string, string> = {
  DELETE: "DELETE\\s+FROM",
  INSERT: "INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|REPLACE\\s+INTO",
  UPDATE: "UPDATE(?:\\s+OR\\s+\\w+)?",
};

// A CLOUD_EFFECT_TABLES entry is a table (any write on it) or a verb and a
// table (that write only).
function writePattern(entries: readonly string[]): RegExp | null {
  if (entries.length === 0) return null;
  const alternatives = entries.map((entry) => {
    const [verb, table] = entry.includes(" ") ? entry.split(" ") : ["", entry];
    const verbs = verb ? WRITE_VERBS[verb] : Object.values(WRITE_VERBS).join("|");
    return `(?:${verbs})\\s+["\`]?${table}["\`]?(?:\\s|\\(|$)`;
  });
  return new RegExp(`^\\s*(?:${alternatives.join("|")})`, "i");
}

function isD1ResultList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function resultRows(value: unknown): Record<string, unknown>[] {
  if (typeof value !== "object" || value === null || !("results" in value) || !Array.isArray(value.results)) return [];
  return value.results.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null);
}

function resultMeta(value: unknown): { changes?: number } | undefined {
  if (typeof value !== "object" || value === null || !("meta" in value)) return undefined;
  const meta: unknown = value.meta;
  if (typeof meta !== "object" || meta === null) return undefined;
  return "changes" in meta && typeof meta.changes === "number" ? { changes: meta.changes } : {};
}

function guardAborted(error: unknown): boolean {
  return error instanceof Error && error.message.includes(CLOUD_EFFECT_GUARD);
}

/**
 * A D1 binding whose batches that write the tool's tables carry the lease
 * guard, a change guard after each such write and the receipt (see the
 * header). The intent goes with the receipts until one of them committed;
 * later receipts carry none.
 */
export function receiptD1(db: AssistantD1Database, effect: CloudEffectReceipt): AssistantD1Database {
  const pattern = writePattern(CLOUD_EFFECT_TABLES[effect.tool] ?? []);
  const written = new WeakMap<AssistantD1Statement, WrittenStatement>();
  const inner = new WeakMap<AssistantD1Statement, AssistantD1Statement>();
  let intentWritten = false;

  const proves = (statement: WrittenStatement | undefined) => {
    if (!statement || !pattern || !pattern.test(statement.sql)) return false;
    const id = effect.createdId;
    if (id !== null) return statement.values.some((value) => typeof value === "string" && value.includes(id));
    return statement.values.some((value) => typeof value === "string" && effect.targetIds.includes(value));
  };

  // The step still holds the lease, and the proposal is still in the
  // step's status (executing, or undoing).
  const leaseGuard = () => db.prepare(
    "INSERT INTO assistant_effect_guards (ok) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM assistant_proposals WHERE id = ? AND owner_id = ? AND lease_id = ? AND status = ?)",
  ).bind(effect.receipt.proposalId, effect.ownerId, effect.leaseId, assistantStepStatus(effect.receipt.phase));
  const changeGuard = () => db.prepare(CLOUD_CHANGED_ROW_GUARD_SQL);

  // Runs the real statements guarded and receipted; the results come back
  // for the real statements only, in their order.
  const runGuarded = async (statements: AssistantD1Statement[], proving: boolean[], guarded: boolean[]): Promise<unknown[]> => {
    if (effect.now().getTime() > effect.deadlineAt) throw new Error("The proposal step ran past its deadline");
    // Read now: the handler decided its own values (a pin's number, the
    // session's collection) before building this batch.
    const contents = await effect.receipt.contents();
    const withIntent = !intentWritten && contents.intent !== null;
    const receipt = cloudProposalReceiptStatement(db, effect.ownerId, {
      createdAt: effect.now().toISOString(),
      intent: withIntent ? contents.intent : null,
      item: effect.receipt.item,
      phase: effect.receipt.phase,
      proposalId: effect.receipt.proposalId,
      undo: contents.undo,
    }, effect.leaseId);
    const preconditions = effect.preconditions();
    const batch: AssistantD1Statement[] = [leaseGuard(), ...preconditions.head];
    const positions: number[] = [];
    statements.forEach((statement, index) => {
      positions.push(batch.length);
      batch.push(statement);
      // A batch that already guards this write (the shared statement list
      // of the handler) keeps its own guard right after it: a second one
      // would read that guard's changes instead of the write's.
      if (proving[index] && !guarded[index]) batch.push(changeGuard());
    });
    batch.push(receipt);
    const tailAt = batch.length;
    batch.push(...preconditions.tail);
    let results: unknown;
    try {
      results = await db.batch(batch);
    } catch (error) {
      if (error instanceof Error && error.message.includes(CLOUD_STATE_GUARD)) {
        effect.onStateChanged();
        throw new McpToolError("The state changed");
      }
      if (guardAborted(error)) throw new McpToolError("The state changed");
      throw error;
    }
    const list = isD1ResultList(results) ? results : [];
    preconditions.commit(list.slice(1, 1 + preconditions.head.length), list.slice(tailAt));
    if (withIntent) {
      intentWritten = true;
      effect.onIntentCommitted();
    }
    return positions.map((position) => list[position]);
  };

  const wrap = (statement: AssistantD1Statement, sql: string, values: unknown[]): AssistantD1Statement => {
    const own: WrittenStatement = { sql, values };
    const single = async () => {
      const [result] = await runGuarded([statement], [true], [false]);
      return result;
    };
    const wrapped: AssistantD1Statement = {
      async all() {
        if (!proves(own)) return statement.all();
        const result = await single();
        return { meta: resultMeta(result), results: resultRows(result) };
      },
      bind(...next: unknown[]) {
        return wrap(statement.bind(...next), sql, next);
      },
      async first() {
        if (!proves(own)) return statement.first();
        return resultRows(await single())[0] ?? null;
      },
      async run() {
        if (!proves(own)) return statement.run();
        const result = await single();
        return { meta: resultMeta(result), results: resultRows(result) };
      },
    };
    written.set(wrapped, own);
    inner.set(wrapped, statement);
    return wrapped;
  };

  return {
    async batch(statements) {
      const real = statements.map((statement) => inner.get(statement) ?? statement);
      const proving = statements.map((statement) => proves(written.get(statement)));
      const guarded = statements.map((_, index) => written.get(statements[index + 1])?.sql === CLOUD_CHANGED_ROW_GUARD_SQL);
      if (!proving.includes(true)) return db.batch(real);
      return runGuarded(real, proving, guarded);
    },
    prepare(query) {
      return wrap(db.prepare(query), query, []);
    },
  };
}
