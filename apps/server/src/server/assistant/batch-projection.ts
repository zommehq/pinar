// Persisted preview and public projection for the two homogeneous assistant batches.
// Receipts prove success; a missing receipt after an interrupted step proves nothing.
import { assistantThreadTitle, type AssistantProposalRecord } from "./store";

export type AssistantBatchFamily = "move_sessions" | "delete_collections";
export type AssistantBatchItemStatus = "pending" | "succeeded" | "failed" | "skipped" | "unknown";
export type AssistantBatchReason = "refused" | "not_attempted" | "unknown_outcome" | "rolled_back";
export interface AssistantBatchItem {
  itemKey: string;
  label: string;
  status: AssistantBatchItemStatus;
  reason?: AssistantBatchReason;
}
export interface AssistantBatchPreview {
  family: AssistantBatchFamily;
  items: Array<{ itemKey: string; label: string }>;
}
export interface AssistantProposalBatch {
  family: AssistantBatchFamily;
  atomicity: "per_item";
  total: number;
  items: AssistantBatchItem[];
  counts: { succeeded: number; failed: number; skipped: number; unknown: number };
  exceptions: Array<{ reason: AssistantBatchReason; count: number }>;
}
export type AssistantBatchOutcomes = Record<string, "succeeded" | "failed" | "skipped" | "unknown" | "rolled_back">;

export function batchFamily(tool: string): AssistantBatchFamily | null {
  return tool === "pinar.move_sessions" ? "move_sessions" : tool === "pinar.delete_collections" ? "delete_collections" : null;
}

export async function batchItemKey(family: AssistantBatchFamily, id: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([family, id.trim()])));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function batchPreview(family: AssistantBatchFamily, items: Array<{ id: string; label: string }>): Promise<AssistantBatchPreview> {
  return { family, items: await Promise.all(items.map(async (item) => ({ itemKey: await batchItemKey(family, item.id), label: assistantThreadTitle(item.label) }))) };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Strict whitelist, including for persisted results. No raw error/result fields cross HTTP. */
export function publicBatch(proposal: AssistantProposalRecord): AssistantProposalBatch | undefined {
  const preview = proposal.display.batch;
  const family = batchFamily(proposal.tool);
  if (!preview || preview.family !== family || !family) return undefined;
  const outcomes = record(record(proposal.result)?.batchOutcomes);
  const counts = { succeeded: 0, failed: 0, skipped: 0, unknown: 0 };
  const exceptions = new Map<AssistantBatchReason, number>();
  const items: AssistantBatchItem[] = preview.items.map((item) => {
    const outcome = outcomes?.[item.itemKey];
    let status: AssistantBatchItemStatus = "unknown";
    if (outcome === "succeeded" || outcome === "failed" || outcome === "skipped") status = outcome;
    else if (outcome === "rolled_back") status = "skipped";
    else if (proposal.status === "proposed" || proposal.status === "executing") status = "pending";
    else if (["rejected", "expired"].includes(proposal.status) || proposal.errorCode === "proposal_stale") status = "skipped";
    const reason: AssistantBatchReason | undefined = status === "failed" ? "refused" : status === "unknown" ? "unknown_outcome" : status === "skipped" ? outcome === "rolled_back" ? "rolled_back" : "not_attempted" : undefined;
    if (status !== "pending") counts[status] += 1;
    if (reason) exceptions.set(reason, (exceptions.get(reason) ?? 0) + 1);
    return { itemKey: item.itemKey, label: assistantThreadTitle(item.label), status, ...(reason ? { reason } : {}) };
  });
  return { family, atomicity: "per_item", total: items.length, items, counts, exceptions: [...exceptions].map(([reason, count]) => ({ reason, count })) };
}

/** Only a validated public proposal id is projected from private revision metadata. */
export function batchRevisionChild(proposal: AssistantProposalRecord): string | undefined {
  if (!batchFamily(proposal.tool) || !["rejected", "executed", "failed", "undoing", "undone"].includes(proposal.status)) return undefined;
  const revision = record(record(proposal.result)?.batchRevision);
  return typeof revision?.childId === "string" && /^apr_[0-9A-Za-z_-]{24}$/.test(revision.childId) ? revision.childId : undefined;
}
