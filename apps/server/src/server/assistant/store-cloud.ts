import { readStoredAssistantAskRecord, type AssistantAsk, type StoredAssistantAskRecord } from "../../components/assistant/assistant-client";
import {
  ASSISTANT_TURN_ABANDONED_CODE,
  assistantStepStatus,
  assistantTurnAbandonedBefore,
  type AssistantMessage,
  type AssistantMessageStatus,
  type AssistantMessageUsage,
  type AssistantProposalErrorCode,
  type AssistantProposalReceipt,
  type AssistantProposalReceiptPhase,
  type AssistantProposalRecord,
  type AssistantProposalRisk,
  type AssistantProposalStatus,
  type AssistantRole,
  type AssistantStore,
  type AssistantThread,
} from "./store";

/** Structural D1/libSQL statement shape, as used by `cloud-api.ts`. */
interface D1Result {
  meta?: { changes?: number };
  results?: Record<string, unknown>[];
}

export interface AssistantD1Statement {
  all(): Promise<D1Result>;
  bind(...values: unknown[]): AssistantD1Statement;
  first(): Promise<Record<string, unknown> | null>;
  run(): Promise<D1Result>;
}

export interface AssistantD1Database {
  batch(statements: AssistantD1Statement[]): Promise<unknown>;
  prepare(query: string): AssistantD1Statement;
}

// The text and usage columns a "stopped" answer row takes (store.ts
// AssistantStoppedSnapshot), in the upsert's parameter order.
function stoppedColumns(message: AssistantMessage): [string, number | null, number | null] {
  const snapshot = message.stopped ?? { text: message.text, usage: message.usage ?? null };
  return [snapshot.text, snapshot.usage?.inputTokens ?? null, snapshot.usage?.outputTokens ?? null];
}

// The rows a statement of a D1/libSQL batch changed (0 when unknown).
function batchChanges(results: unknown, index: number): number {
  if (!Array.isArray(results)) return 0;
  const result: unknown = results[index];
  if (typeof result !== "object" || result === null || !("meta" in result)) return 0;
  const meta: unknown = result.meta;
  if (typeof meta !== "object" || meta === null || !("changes" in meta)) return 0;
  return Number(meta.changes ?? 0);
}

function threadFromRow(row: Record<string, unknown>): AssistantThread {
  return {
    createdAt: String(row.created_at),
    id: String(row.id),
    title: String(row.title),
    updatedAt: String(row.updated_at),
  };
}

function storedAskRecord(value: unknown): StoredAssistantAskRecord {
  if (value === null || value === undefined) return { ask: null };
  try {
    return readStoredAssistantAskRecord(typeof value === "string" ? JSON.parse(value) : value);
  } catch {
    return { ask: null };
  }
}

function messageFromRow(row: Record<string, unknown>): AssistantMessage {
  const { ask, fallbackText } = storedAskRecord(row.ask_json);
  return {
    ask,
    ...(fallbackText === undefined ? {} : { askTextFallback: fallbackText }),
    createdAt: String(row.created_at),
    errorCode: row.error_code === null || row.error_code === undefined ? null : String(row.error_code),
    id: String(row.id),
    role: row.role === "assistant" ? "assistant" : "user",
    status: row.status === "error" || row.status === "stopped" || row.status === "running" ? row.status : "final",
    text: String(row.text),
    threadId: String(row.thread_id),
  };
}

function proposalFromRow(row: Record<string, unknown>): AssistantProposalRecord {
  return {
    args: JSON.parse(String(row.args_json)) as Record<string, unknown>,
    createdAt: String(row.created_at),
    display: JSON.parse(String(row.display_json)) as AssistantProposalRecord["display"],
    errorCode: row.error_code === null || row.error_code === undefined ? null : (String(row.error_code) as AssistantProposalErrorCode),
    executedAt: row.executed_at === null || row.executed_at === undefined ? null : String(row.executed_at),
    expiresAt: String(row.expires_at),
    fingerprint: String(row.fingerprint),
    ...(row.lease_id === null || row.lease_id === undefined ? {} : { leaseId: String(row.lease_id) }),
    id: String(row.id),
    messageId: String(row.message_id),
    result: row.result_json === null || row.result_json === undefined ? null : JSON.parse(String(row.result_json)),
    risk: String(row.risk) as AssistantProposalRisk,
    status: String(row.status) as AssistantProposalStatus,
    summary: String(row.summary),
    threadId: String(row.thread_id),
    tool: String(row.tool),
    undo: row.undo_json === null || row.undo_json === undefined ? null : (JSON.parse(String(row.undo_json)) as AssistantProposalRecord["undo"]),
    undoExpiresAt: row.undo_expires_at === null || row.undo_expires_at === undefined ? null : String(row.undo_expires_at),
    updatedAt: String(row.updated_at),
  };
}

function receiptFromRow(row: Record<string, unknown>): AssistantProposalReceipt {
  return {
    createdAt: String(row.created_at),
    intent: row.intent_json === null || row.intent_json === undefined ? null : JSON.parse(String(row.intent_json)),
    item: String(row.item),
    phase: row.phase === "undo" ? "undo" : "execute",
    proposalId: String(row.proposal_id),
    undo: row.undo_json === null || row.undo_json === undefined ? null : JSON.parse(String(row.undo_json)),
  };
}

// The proposal still holds the lease, in the status of the step (#161): a
// step that lost it to a recovery, or whose proposal was settled, writes
// nothing more.
const HOLDS_LEASE = "EXISTS (SELECT 1 FROM assistant_proposals WHERE id = ? AND owner_id = ? AND lease_id = ? AND status = ?)";

/**
 * The INSERT of a receipt for `ownerId`, which lands only while the
 * proposal holds `leaseId`; a second receipt for the same proposal, phase
 * and item changes nothing. Shared by the store and the effect's D1 batches
 * (effects-cloud.ts), which end with it.
 */
export function cloudProposalReceiptStatement(
  db: AssistantD1Database,
  ownerId: string,
  receipt: AssistantProposalReceipt,
  leaseId: string,
): AssistantD1Statement {
  return db.prepare(
    `INSERT INTO assistant_proposal_receipts (proposal_id, owner_id, phase, item, intent_json, undo_json, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${HOLDS_LEASE} ON CONFLICT (proposal_id, phase, item) DO NOTHING`,
  ).bind(
    receipt.proposalId,
    ownerId,
    receipt.phase,
    receipt.item,
    receipt.intent === null ? null : JSON.stringify(receipt.intent),
    receipt.undo === null ? null : JSON.stringify(receipt.undo),
    receipt.createdAt,
    receipt.proposalId,
    ownerId,
    leaseId,
    assistantStepStatus(receipt.phase),
  );
}

function receiptKey(proposalId: string, phase: AssistantProposalReceiptPhase, item: string): string {
  return JSON.stringify([proposalId, phase, item]);
}

interface MemoryAssistantThread {
  createdAt: string;
  id: string;
  ownerId: string;
  title: string;
  updatedAt: string;
}

interface MemoryAssistantMessage {
  ask: AssistantAsk | null;
  createdAt: string;
  errorCode: string | null;
  id: string;
  ownerId: string;
  role: AssistantRole;
  sequence: number;
  stopRequestedAt?: string;
  status: AssistantMessageStatus;
  text: string;
  threadId: string;
  usage: AssistantMessageUsage | null;
}

interface MemoryAssistantProposal {
  ownerId: string;
  record: AssistantProposalRecord;
}

interface MemoryAssistantReceipt {
  ownerId: string;
  receipt: AssistantProposalReceipt;
}

const memoryAssistantThreads = new Map<string, MemoryAssistantThread>();
const memoryAssistantMessages = new Map<string, MemoryAssistantMessage>();
const memoryAssistantProposals = new Map<string, MemoryAssistantProposal>();
const memoryAssistantReceipts = new Map<string, MemoryAssistantReceipt>();
let memoryAssistantMessageSequence = 0;

export function resetCloudAssistantMemoryForTests() {
  memoryAssistantThreads.clear();
  memoryAssistantMessages.clear();
  memoryAssistantProposals.clear();
  memoryAssistantReceipts.clear();
  memoryAssistantMessageSequence = 0;
}

/** A turn's stored answer, as the reservation sweeper settles its credits by. */
export interface AssistantSettledAnswer {
  status: "final" | "stopped";
  usage: AssistantMessageUsage | null;
}

/**
 * The final or stopped assistant message `messageId` of `ownerId`, with the
 * usage its turn reported; null when there is none (no answer, an error, a
 * turn still running, or another owner's message).
 */
export async function cloudAssistantSettledAnswer(
  env: { DB?: AssistantD1Database },
  ownerId: string,
  messageId: string,
): Promise<AssistantSettledAnswer | null> {
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT status, usage_input_tokens, usage_output_tokens FROM assistant_messages WHERE id = ? AND owner_id = ? AND role = 'assistant' AND status IN ('final', 'stopped')",
    ).bind(messageId, ownerId).first();
    if (!row) return null;
    const usage = row.usage_input_tokens === null || row.usage_input_tokens === undefined
      ? null
      : { inputTokens: Number(row.usage_input_tokens), outputTokens: Number(row.usage_output_tokens ?? 0) };
    return { status: row.status === "stopped" ? "stopped" : "final", usage };
  }
  const entry = memoryAssistantMessages.get(messageId);
  if (!entry || entry.ownerId !== ownerId || entry.role !== "assistant") return null;
  if (entry.status !== "final" && entry.status !== "stopped") return null;
  return { status: entry.status, usage: entry.usage };
}

/**
 * Whether the assistant message `messageId` of `ownerId` is still a running
 * turn (with or without a Stop request): its answer may still be written, so
 * the reservation sweeper must not settle it yet.
 */
export async function cloudAssistantTurnRunning(
  env: { DB?: AssistantD1Database },
  ownerId: string,
  messageId: string,
): Promise<boolean> {
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT 1 AS running FROM assistant_messages WHERE id = ? AND owner_id = ? AND role = 'assistant' AND status = 'running'",
    ).bind(messageId, ownerId).first();
    return row !== null;
  }
  const entry = memoryAssistantMessages.get(messageId);
  return entry !== undefined && entry.ownerId === ownerId && entry.role === "assistant" && entry.status === "running";
}

/**
 * Cloud `AssistantStore`: every query is filtered by `owner_id`, so a thread
 * owned by another account behaves as if it did not exist. With `env.DB`
 * missing, a per-module in-memory branch stands in for the tables.
 */
export function cloudAssistantStore(env: { DB?: AssistantD1Database }, ownerId: string): AssistantStore {
  if (env.DB) return cloudDbAssistantStore(env.DB, ownerId);
  return cloudMemoryAssistantStore(ownerId);
}

function cloudDbAssistantStore(db: AssistantD1Database, ownerId: string): AssistantStore {
  return {
    async discardTurn(threadId, turnId) {
      await db.prepare("DELETE FROM assistant_messages WHERE id = ? AND thread_id = ? AND owner_id = ? AND status = 'running' AND stop_requested_at IS NULL").bind(turnId, threadId, ownerId).run();
    },
    async startTurn(message) {
      // One transaction: the abandoned running turn (if any) is closed, then
      // the claim only lands when no running turn is left on the thread.
      const results = await db.batch([
        db.prepare("UPDATE assistant_messages SET status = 'error', error_code = ?, created_at = ? WHERE thread_id = ? AND owner_id = ? AND role = 'assistant' AND status = 'running' AND stop_requested_at IS NULL AND created_at <= ?")
          .bind(ASSISTANT_TURN_ABANDONED_CODE, message.createdAt, message.threadId, ownerId, assistantTurnAbandonedBefore(message.createdAt)),
        db.prepare("INSERT INTO assistant_messages (id, thread_id, owner_id, role, text, status, error_code, created_at, ask_json) SELECT ?, ?, ?, 'assistant', '', 'running', NULL, ?, NULL WHERE EXISTS (SELECT 1 FROM assistant_threads WHERE id = ? AND owner_id = ?) AND NOT EXISTS (SELECT 1 FROM assistant_messages WHERE thread_id = ? AND status = 'running' AND stop_requested_at IS NULL) ON CONFLICT DO NOTHING")
          .bind(message.id, message.threadId, ownerId, message.createdAt, message.threadId, ownerId, message.threadId),
      ]);
      return batchChanges(results, 1) > 0;
    },
    async requestTurnStop(threadId, turnId, now) {
      const result = await db.prepare("UPDATE assistant_messages SET stop_requested_at = ? WHERE id = ? AND thread_id = ? AND owner_id = ? AND status = 'running' AND stop_requested_at IS NULL RETURNING id")
        .bind(now, turnId, threadId, ownerId).all();
      return (result.results?.length ?? 0) > 0;
    },
    async isTurnStopRequested(threadId, turnId) {
      const row = await db.prepare("SELECT stop_requested_at FROM assistant_messages WHERE id = ? AND thread_id = ? AND owner_id = ?").bind(turnId, threadId, ownerId).first();
      return row?.stop_requested_at != null;
    },
    async appendMessage(message) {
      const thread = await db
        .prepare("SELECT id FROM assistant_threads WHERE id = ? AND owner_id = ?")
        .bind(message.threadId, ownerId)
        .first();
      if (!thread) throw new Error("assistant thread not found");
      const results = await db.batch([
        db.prepare(
          "INSERT INTO assistant_messages (id, thread_id, owner_id, role, text, status, error_code, created_at, ask_json, usage_input_tokens, usage_output_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET rowid = (SELECT COALESCE(MAX(rowid), 0) + 1 FROM assistant_messages), created_at = excluded.created_at, status = CASE WHEN assistant_messages.stop_requested_at IS NOT NULL THEN 'stopped' ELSE excluded.status END, text = CASE WHEN assistant_messages.stop_requested_at IS NOT NULL THEN ? ELSE excluded.text END, error_code = CASE WHEN assistant_messages.stop_requested_at IS NOT NULL THEN NULL ELSE excluded.error_code END, ask_json = excluded.ask_json, usage_input_tokens = CASE WHEN assistant_messages.stop_requested_at IS NOT NULL THEN ? ELSE excluded.usage_input_tokens END, usage_output_tokens = CASE WHEN assistant_messages.stop_requested_at IS NOT NULL THEN ? ELSE excluded.usage_output_tokens END WHERE assistant_messages.status = 'running' AND assistant_messages.thread_id = excluded.thread_id",
        ).bind(
          message.id, message.threadId, ownerId, message.role, message.text, message.status, message.errorCode, message.createdAt,
          message.ask ? JSON.stringify(message.ask) : null, message.usage?.inputTokens ?? null, message.usage?.outputTokens ?? null,
          ...stoppedColumns(message),
        ),
        db.prepare("UPDATE assistant_threads SET updated_at = ? WHERE id = ? AND owner_id = ?")
          .bind(message.createdAt, message.threadId, ownerId),
      ]);
      // The upsert's WHERE refuses a row no longer running: no change.
      return batchChanges(results, 0) > 0;
    },
    async createThread(input) {
      await db
        .prepare("INSERT INTO assistant_threads (id, owner_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .bind(input.id, ownerId, input.title, input.now, input.now)
        .run();
      return { createdAt: input.now, id: input.id, title: input.title, updatedAt: input.now };
    },
    async deleteThread(id) {
      const results = (await db.batch([
        db.prepare("DELETE FROM assistant_proposal_receipts WHERE owner_id = ? AND proposal_id IN (SELECT id FROM assistant_proposals WHERE thread_id = ? AND owner_id = ?)").bind(ownerId, id, ownerId),
        db.prepare("DELETE FROM assistant_proposals WHERE thread_id = ? AND owner_id = ?").bind(id, ownerId),
        db.prepare("DELETE FROM assistant_messages WHERE thread_id = ? AND owner_id = ?").bind(id, ownerId),
        db.prepare("DELETE FROM assistant_threads WHERE id = ? AND owner_id = ?").bind(id, ownerId),
      ])) as { meta?: { changes?: number } }[];
      return Number(results[3]?.meta?.changes ?? 0) > 0;
    },
    async getThread(id) {
      const row = await db
        .prepare("SELECT id, title, created_at, updated_at FROM assistant_threads WHERE id = ? AND owner_id = ?")
        .bind(id, ownerId)
        .first();
      return row ? threadFromRow(row) : null;
    },
    async listMessages(threadId, input) {
      // rowid breaks timestamp ties by insertion order; reversing restores chronology.
      const result = await db
        .prepare(
          "SELECT id, thread_id, role, text, status, error_code, created_at, ask_json FROM assistant_messages WHERE thread_id = ? AND owner_id = ? AND (? = 1 OR status != 'running') ORDER BY created_at DESC, rowid DESC LIMIT ?",
        )
        .bind(threadId, ownerId, input.includeRunning ? 1 : 0, input.limit)
        .all();
      return (result.results || []).map(messageFromRow).reverse();
    },
    async listThreads(input) {
      const result = await db
        .prepare(
          "SELECT id, title, created_at, updated_at FROM assistant_threads WHERE owner_id = ? ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?",
        )
        .bind(ownerId, input.limit, input.offset)
        .all();
      return (result.results || []).map(threadFromRow);
    },
    async createProposal(record) {
      const thread = await db
        .prepare("SELECT id FROM assistant_threads WHERE id = ? AND owner_id = ?")
        .bind(record.threadId, ownerId)
        .first();
      if (!thread) throw new Error("assistant thread not found");
      const inserted = await db
        .prepare(
          "INSERT INTO assistant_proposals (id, thread_id, owner_id, message_id, tool, args_json, display_json, summary, risk, fingerprint, status, error_code, result_json, undo_json, created_at, expires_at, executed_at, undo_expires_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM assistant_messages WHERE id = ? AND thread_id = ? AND owner_id = ? AND role = 'assistant' AND status = 'running' AND stop_requested_at IS NULL)",
        )
        .bind(
          record.id,
          record.threadId,
          ownerId,
          record.messageId,
          record.tool,
          JSON.stringify(record.args),
          JSON.stringify(record.display),
          record.summary,
          record.risk,
          record.fingerprint,
          record.status,
          record.errorCode,
          record.result === null ? null : JSON.stringify(record.result),
          record.undo === null ? null : JSON.stringify(record.undo),
          record.createdAt,
          record.expiresAt,
          record.executedAt,
          record.undoExpiresAt,
          record.updatedAt,
          record.messageId,
          record.threadId,
          ownerId,
        )
        .run();
      // Only a turn still running and not stopped proposes, in the same statement.
      if (Number(inserted.meta?.changes ?? 0) === 0) throw new Error("assistant turn not running");
    },
    async reviseProposal({ parent, child, now, result }) {
      if (!["proposed", "executed", "failed"].includes(parent.status) || child.threadId !== parent.threadId || child.messageId !== parent.messageId || child.tool !== parent.tool || child.status !== "proposed" || now < parent.updatedAt || now < parent.createdAt) return null;
      const results = await db.batch([
        db.prepare(`UPDATE assistant_proposals SET status = ?, updated_at = ?, lease_id = ?, result_json = ?
          WHERE id = ? AND owner_id = ? AND status = ? AND lease_id IS ? AND updated_at = ?
          AND json_extract(result_json, '$.batchRevision') IS NULL
          AND (status != 'proposed' OR expires_at > ?)`)
          .bind(parent.status === "proposed" ? "rejected" : parent.status, now, child.id, JSON.stringify(result), parent.id, ownerId, parent.status, parent.leaseId ?? null, parent.updatedAt, now),
        db.prepare(`INSERT INTO assistant_proposals (id, thread_id, owner_id, message_id, tool, args_json, display_json, summary, risk, fingerprint, status, error_code, result_json, undo_json, created_at, expires_at, executed_at, undo_expires_at, updated_at)
          SELECT ?, thread_id, owner_id, message_id, tool, ?, ?, ?, ?, ?, 'proposed', NULL, NULL, NULL, ?, ?, NULL, NULL, ?
          FROM assistant_proposals WHERE id = ? AND owner_id = ? AND lease_id = ? AND json_extract(result_json, '$.batchRevision.childId') = ? AND changes() = 1`)
          .bind(child.id, JSON.stringify(child.args), JSON.stringify(child.display), child.summary, child.risk, child.fingerprint, child.createdAt, child.expiresAt, child.updatedAt, parent.id, ownerId, child.id, child.id),
      ]);
      if (batchChanges(results, 1) !== 1) return null;
      return { ...child };
    },
    async getProposal(id) {
      const row = await db
        .prepare("SELECT * FROM assistant_proposals WHERE id = ? AND owner_id = ?")
        .bind(id, ownerId)
        .first();
      return row ? proposalFromRow(row) : null;
    },
    async listProposals(threadId) {
      const result = await db
        .prepare(
          "SELECT * FROM assistant_proposals WHERE thread_id = ? AND owner_id = ? ORDER BY created_at ASC, id ASC",
        )
        .bind(threadId, ownerId)
        .all();
      return (result.results || []).map(proposalFromRow);
    },
    async transitionProposal(input) {
      const { id, from, to, now, patch, requireBefore } = input;
      if (from.length === 0) return null;
      const sets = ["status = ?", "updated_at = ?"];
      const params: unknown[] = [to, now];
      if (patch) {
        if (patch.errorCode !== undefined) {
          sets.push("error_code = ?");
          params.push(patch.errorCode);
        }
        if (patch.executedAt !== undefined) {
          sets.push("executed_at = ?");
          params.push(patch.executedAt);
        }
        if (patch.result !== undefined) {
          sets.push("result_json = ?");
          params.push(patch.result === null ? null : JSON.stringify(patch.result));
        }
        if (patch.undo !== undefined) {
          sets.push("undo_json = ?");
          params.push(patch.undo === null ? null : JSON.stringify(patch.undo));
        }
        if (patch.undoExpiresAt !== undefined) {
          sets.push("undo_expires_at = ?");
          params.push(patch.undoExpiresAt);
        }
        if (patch.leaseId !== undefined) {
          sets.push("lease_id = ?");
          params.push(patch.leaseId);
        }
      }
      const statusPlaceholders = from.map(() => "?").join(", ");
      let query = `UPDATE assistant_proposals SET ${sets.join(", ")} WHERE id = ? AND owner_id = ? AND status IN (${statusPlaceholders})`;
      const bound: unknown[] = [id, ownerId, ...from];
      if (input.requireLease !== undefined) {
        query += " AND lease_id IS ?";
        bound.push(input.requireLease);
      }
      if (requireBefore) {
        query += requireBefore === "expiresAt" ? " AND expires_at > ?" : " AND undo_expires_at > ?";
        bound.push(now);
      }
      query += " RETURNING *";
      const result = await db.prepare(query).bind(...params, ...bound).all();
      return result.results && result.results.length > 0 ? proposalFromRow(result.results[0]) : null;
    },
    async listProposalReceipts(proposalId, phase) {
      const result = await db
        .prepare("SELECT * FROM assistant_proposal_receipts WHERE proposal_id = ? AND owner_id = ? AND phase = ? ORDER BY created_at ASC, item ASC")
        .bind(proposalId, ownerId, phase)
        .all();
      return (result.results || []).map(receiptFromRow);
    },
    async recordProposalReceipt(receipt, leaseId) {
      await cloudProposalReceiptStatement(db, ownerId, receipt, leaseId).run();
    },
  };
}

function memoryOwner(id: string, ownerId: string): MemoryAssistantThread | null {
  const thread = memoryAssistantThreads.get(id);
  return thread && thread.ownerId === ownerId ? thread : null;
}

function cloudMemoryAssistantStore(ownerId: string): AssistantStore {
  return {
    async discardTurn(threadId, turnId) {
      const entry = memoryAssistantMessages.get(turnId);
      if (entry?.ownerId === ownerId && entry.threadId === threadId && entry.status === "running" && !entry.stopRequestedAt) memoryAssistantMessages.delete(turnId);
    },
    async startTurn(message) {
      if (!memoryOwner(message.threadId, ownerId)) return false;
      const abandonedBefore = assistantTurnAbandonedBefore(message.createdAt);
      const active = [...memoryAssistantMessages.values()].find((entry) => entry.threadId === message.threadId && entry.status === "running" && !entry.stopRequestedAt);
      if (active && active.createdAt > abandonedBefore) return false;
      if (active) {
        active.createdAt = message.createdAt;
        active.errorCode = ASSISTANT_TURN_ABANDONED_CODE;
        active.status = "error";
      }
      memoryAssistantMessages.set(message.id, { ...message, ownerId, sequence: ++memoryAssistantMessageSequence, usage: null });
      return true;
    },
    async requestTurnStop(threadId, turnId, now) {
      const entry = memoryAssistantMessages.get(turnId);
      if (!entry || entry.ownerId !== ownerId || entry.threadId !== threadId || entry.status !== "running" || entry.stopRequestedAt) return false;
      entry.stopRequestedAt = now;
      return true;
    },
    async isTurnStopRequested(threadId, turnId) {
      const entry = memoryAssistantMessages.get(turnId);
      return entry?.ownerId === ownerId && entry.threadId === threadId && !!entry.stopRequestedAt;
    },
    async appendMessage(message) {
      const thread = memoryOwner(message.threadId, ownerId);
      if (!thread) throw new Error("assistant thread not found");
      const existing = memoryAssistantMessages.get(message.id);
      // A turn's answer only replaces its own row while it is still running.
      if (existing && (existing.status !== "running" || existing.threadId !== message.threadId)) return false;
      const stopRequestedAt = existing?.stopRequestedAt;
      const snapshot = message.stopped ?? { text: message.text, usage: message.usage ?? null };
      memoryAssistantMessages.set(message.id, {
        ask: message.ask,
        createdAt: message.createdAt,
        errorCode: stopRequestedAt ? null : message.errorCode,
        id: message.id,
        ownerId,
        role: message.role,
        sequence: ++memoryAssistantMessageSequence,
        status: stopRequestedAt ? "stopped" : message.status,
        stopRequestedAt,
        text: stopRequestedAt ? snapshot.text : message.text,
        threadId: message.threadId,
        usage: stopRequestedAt ? snapshot.usage : message.usage ?? null,
      });
      thread.updatedAt = message.createdAt;
      return true;
    },
    async createThread(input) {
      memoryAssistantThreads.set(input.id, {
        createdAt: input.now,
        id: input.id,
        ownerId,
        title: input.title,
        updatedAt: input.now,
      });
      return { createdAt: input.now, id: input.id, title: input.title, updatedAt: input.now };
    },
    async deleteThread(id) {
      const thread = memoryOwner(id, ownerId);
      if (!thread) return false;
      for (const [messageId, message] of memoryAssistantMessages) {
        if (message.threadId === id && message.ownerId === ownerId) memoryAssistantMessages.delete(messageId);
      }
      for (const [proposalId, proposal] of memoryAssistantProposals) {
        if (proposal.record.threadId === id && proposal.ownerId === ownerId) memoryAssistantProposals.delete(proposalId);
      }
      dropOrphanMemoryReceipts();
      memoryAssistantThreads.delete(id);
      return true;
    },
    async getThread(id) {
      const thread = memoryOwner(id, ownerId);
      return thread
        ? { createdAt: thread.createdAt, id: thread.id, title: thread.title, updatedAt: thread.updatedAt }
        : null;
    },
    async listMessages(threadId, input) {
      // The insertion sequence breaks equal timestamps and must be applied
      // before the limit cut, so the newest of a tied group survives; the
      // reverse then restores chronological order.
      return Array.from(memoryAssistantMessages.values())
        .filter((message) => message.threadId === threadId && message.ownerId === ownerId && (input.includeRunning || message.status !== "running"))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.sequence - left.sequence)
        .slice(0, input.limit)
        .reverse()
        .map((message) => {
          const { ask, fallbackText } = storedAskRecord(message.ask);
          return {
            ask,
            ...(fallbackText === undefined ? {} : { askTextFallback: fallbackText }),
            createdAt: message.createdAt,
            errorCode: message.errorCode,
            id: message.id,
            role: message.role,
            status: message.status,
            text: message.text,
            threadId: message.threadId,
          };
        });
    },
    async listThreads(input) {
      return Array.from(memoryAssistantThreads.values())
        .filter((thread) => thread.ownerId === ownerId)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
        .slice(input.offset, input.offset + input.limit)
        .map((thread) => ({
          createdAt: thread.createdAt,
          id: thread.id,
          title: thread.title,
          updatedAt: thread.updatedAt,
        }));
    },
    async createProposal(record) {
      const thread = memoryOwner(record.threadId, ownerId);
      if (!thread) throw new Error("assistant thread not found");
      const turn = memoryAssistantMessages.get(record.messageId);
      if (!turn || turn.ownerId !== ownerId || turn.threadId !== record.threadId || turn.status !== "running" || turn.stopRequestedAt) {
        throw new Error("assistant turn not running");
      }
      memoryAssistantProposals.set(record.id, { ownerId, record: { ...record } });
    },
    async reviseProposal({ parent, child, now, result }) {
      const entry = memoryAssistantProposals.get(parent.id);
      const current = entry?.record;
      if (!entry || entry.ownerId !== ownerId || !current || !["proposed", "executed", "failed"].includes(parent.status) || current.status !== parent.status || current.updatedAt !== parent.updatedAt || (current.leaseId ?? null) !== (parent.leaseId ?? null) || (typeof current.result === "object" && current.result !== null && "batchRevision" in current.result) || (current.status === "proposed" && current.expiresAt <= now) || now < current.updatedAt || now < current.createdAt || child.threadId !== current.threadId || child.messageId !== current.messageId || child.tool !== current.tool || child.status !== "proposed") return null;
      if (memoryAssistantProposals.has(child.id)) throw new Error("assistant proposal already exists");
      // No await between compare and both writes: the in-memory adapter's CAS.
      entry.record = { ...current, result, leaseId: child.id, status: current.status === "proposed" ? "rejected" : current.status, updatedAt: now };
      memoryAssistantProposals.set(child.id, { ownerId, record: { ...child } });
      return { ...child };
    },
    async getProposal(id) {
      const entry = memoryAssistantProposals.get(id);
      return entry && entry.ownerId === ownerId ? { ...entry.record } : null;
    },
    async listProposals(threadId) {
      return Array.from(memoryAssistantProposals.values())
        .filter((entry) => entry.ownerId === ownerId && entry.record.threadId === threadId)
        .sort((left, right) => left.record.createdAt.localeCompare(right.record.createdAt) || left.record.id.localeCompare(right.record.id))
        .map((entry) => ({ ...entry.record }));
    },
    async transitionProposal(input) {
      const { id, from, to, now, patch, requireBefore } = input;
      const entry = memoryAssistantProposals.get(id);
      if (!entry || entry.ownerId !== ownerId || from.length === 0) return null;
      const record = entry.record;
      if (!from.includes(record.status)) return null;
      if (input.requireLease !== undefined && (record.leaseId ?? null) !== input.requireLease) return null;
      if (requireBefore) {
        const value = requireBefore === "expiresAt" ? record.expiresAt : record.undoExpiresAt;
        if (typeof value !== "string" || !(value > now)) return null;
      }
      const next: AssistantProposalRecord = { ...record, status: to, updatedAt: now };
      if (patch) {
        if (patch.errorCode !== undefined) next.errorCode = patch.errorCode;
        if (patch.executedAt !== undefined) next.executedAt = patch.executedAt;
        if (patch.result !== undefined) next.result = patch.result;
        if (patch.undo !== undefined) next.undo = patch.undo;
        if (patch.undoExpiresAt !== undefined) next.undoExpiresAt = patch.undoExpiresAt;
        if (patch.leaseId !== undefined) next.leaseId = patch.leaseId;
      }
      entry.record = next;
      return { ...next };
    },
    async listProposalReceipts(proposalId, phase) {
      return Array.from(memoryAssistantReceipts.values())
        .filter((entry) => entry.ownerId === ownerId && entry.receipt.proposalId === proposalId && entry.receipt.phase === phase)
        .map((entry) => ({ ...entry.receipt }))
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.item.localeCompare(right.item));
    },
    async recordProposalReceipt(receipt, leaseId) {
      const proposal = memoryAssistantProposals.get(receipt.proposalId);
      // Like the D1 foreign key: a receipt only exists for a stored proposal.
      if (!proposal || proposal.ownerId !== ownerId) throw new Error("assistant proposal not found");
      if (proposal.record.leaseId !== leaseId || proposal.record.status !== assistantStepStatus(receipt.phase)) return;
      const key = receiptKey(receipt.proposalId, receipt.phase, receipt.item);
      if (!memoryAssistantReceipts.has(key)) memoryAssistantReceipts.set(key, { ownerId, receipt: { ...receipt } });
    },
  };
}

// Drops the receipts of proposals that no longer exist.
function dropOrphanMemoryReceipts() {
  for (const [key, entry] of memoryAssistantReceipts) {
    if (!memoryAssistantProposals.has(entry.receipt.proposalId)) memoryAssistantReceipts.delete(key);
  }
}

/**
 * Deletes every thread (all owners) whose `updated_at` is before `cutoffIso`
 * plus its proposals and messages. With `env.DB` the three DELETEs run in a
 * single `db.batch`, so a failure (or a concurrent append) in between cannot
 * leave a surviving thread with its history already gone: the batch either
 * deletes all of it or nothing. The in-memory branch keeps the same
 * thread-then-messages order inside one synchronous step.
 */
export async function cleanupAssistantThreads(env: { DB?: AssistantD1Database }, cutoffIso: string): Promise<number> {
  if (env.DB) {
    const results = await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM assistant_proposal_receipts WHERE proposal_id IN (SELECT id FROM assistant_proposals WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?))",
      ).bind(cutoffIso),
      env.DB.prepare(
        "DELETE FROM assistant_proposals WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?)",
      ).bind(cutoffIso),
      env.DB.prepare(
        "DELETE FROM assistant_messages WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?)",
      ).bind(cutoffIso),
      env.DB.prepare("DELETE FROM assistant_threads WHERE updated_at < ?").bind(cutoffIso),
    ]) as { meta?: { changes?: number } }[];
    return Number(results[3]?.meta?.changes || 0);
  }
  let deleted = 0;
  for (const [id, thread] of memoryAssistantThreads) {
    if (thread.updatedAt < cutoffIso) {
      memoryAssistantThreads.delete(id);
      deleted += 1;
    }
  }
  for (const [messageId, message] of memoryAssistantMessages) {
    if (!memoryAssistantThreads.has(message.threadId)) memoryAssistantMessages.delete(messageId);
  }
  for (const [proposalId, proposal] of memoryAssistantProposals) {
    if (!memoryAssistantThreads.has(proposal.record.threadId)) memoryAssistantProposals.delete(proposalId);
  }
  dropOrphanMemoryReceipts();
  return deleted;
}

/**
 * Closes every running turn (all owners) whose executor died, once it is
 * abandoned (ASSISTANT_TURN_ABANDONED_AFTER_MS before `now`), so its thread
 * stops showing it as still answering. Without a Stop request it becomes an
 * error with ASSISTANT_TURN_ABANDONED_CODE, as in the takeover of startTurn;
 * with one (which the takeover leaves alone: it no longer locks the thread)
 * it becomes "stopped" with no text and no usage, which the reservation
 * sweeper refunds as a stop. Each write only lands on a row still running and
 * old enough, so a late answer of its executor is then ignored.
 */
export async function closeAbandonedAssistantTurns(env: { DB?: AssistantD1Database }, now: Date): Promise<number> {
  const closedAt = now.toISOString();
  const abandonedBefore = assistantTurnAbandonedBefore(closedAt);
  if (env.DB) {
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE assistant_messages SET status = 'error', error_code = ?, created_at = ? WHERE role = 'assistant' AND status = 'running' AND stop_requested_at IS NULL AND created_at <= ?",
      ).bind(ASSISTANT_TURN_ABANDONED_CODE, closedAt, abandonedBefore),
      env.DB.prepare(
        "UPDATE assistant_messages SET status = 'stopped', text = '', error_code = NULL, usage_input_tokens = NULL, usage_output_tokens = NULL, created_at = ? WHERE role = 'assistant' AND status = 'running' AND stop_requested_at IS NOT NULL AND created_at <= ?",
      ).bind(closedAt, abandonedBefore),
    ]);
    return batchChanges(results, 0) + batchChanges(results, 1);
  }
  let closed = 0;
  for (const message of memoryAssistantMessages.values()) {
    if (message.role !== "assistant" || message.status !== "running") continue;
    if (message.createdAt > abandonedBefore) continue;
    message.createdAt = closedAt;
    if (message.stopRequestedAt) {
      message.errorCode = null;
      message.status = "stopped";
      message.text = "";
      message.usage = null;
    } else {
      message.errorCode = ASSISTANT_TURN_ABANDONED_CODE;
      message.status = "error";
    }
    closed += 1;
  }
  return closed;
}
