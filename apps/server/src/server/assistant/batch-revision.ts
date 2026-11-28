import { batchFamily, batchItemKey, publicBatch, batchRevisionChild } from "./batch-projection";
import { ASSISTANT_PROPOSAL_TTL_MS, prepareProposal } from "./proposals";
import type { AssistantStateReader } from "./state-reader";
import { newAssistantProposalId, type AssistantProposalRecord, type AssistantStore } from "./store";

type RevisionResult = { kind: "ok"; proposal: AssistantProposalRecord } | { kind: "not_found" } | { kind: "invalid" } | { kind: "conflict"; code: "proposal_expired" | "proposal_not_pending" | "proposal_stale" };

export async function reviseProposal(input: { id: string; removedItemKeys: unknown; now: () => Date; reader: AssistantStateReader; store: AssistantStore }): Promise<RevisionResult> {
  const { store, id, reader } = input;
  const removed = input.removedItemKeys;
  if (!Array.isArray(removed) || removed.length > 500 || removed.some((key) => typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) || new Set(removed).size !== removed.length) return { kind: "invalid" };
  const keys = (removed as string[]).slice().sort();
  const parent = await store.getProposal(id);
  if (!parent) return { kind: "not_found" };
  const family = batchFamily(parent.tool);
  if (!family) return { kind: "conflict", code: "proposal_not_pending" };
  const existingChild = batchRevisionChild(parent);
  if (existingChild) {
    const result = parent.result as { batchRevision: { removedItemKeys?: unknown } };
    if (JSON.stringify(result.batchRevision.removedItemKeys) !== JSON.stringify(keys)) return { kind: "conflict", code: "proposal_not_pending" };
    const child = await store.getProposal(existingChild);
    return child && child.threadId === parent.threadId && child.messageId === parent.messageId && child.tool === parent.tool ? { kind: "ok", proposal: child } : { kind: "conflict", code: "proposal_not_pending" };
  }
  let now = input.now();
  if (now.toISOString() < parent.updatedAt || now.toISOString() < parent.createdAt) return { kind: "conflict", code: "proposal_stale" };
  if (parent.status === "proposed" && Date.parse(parent.expiresAt) <= now.getTime()) return { kind: "conflict", code: "proposal_expired" };
  if (parent.status !== "proposed" && parent.status !== "executed" && parent.status !== "failed") return { kind: "conflict", code: "proposal_not_pending" };
  const argKey = family === "move_sessions" ? "sessionIds" : "collectionIds";
  const ids = parent.args[argKey];
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return { kind: "invalid" };
  const projection = publicBatch(parent);
  // Legacy proposals can be revised by identity without manufacturing labels;
  // executed legacy records have no per-item failure proof, so cannot retry.
  const eligible = new Set(projection?.items.filter((item) => item.status === "failed" || item.status === "skipped").map((item) => item.itemKey));
  const baseline: Array<{ id: string; key: string }> = [];
  for (const id of ids as string[]) {
    const key = await batchItemKey(family, id);
    if (parent.status === "proposed" || eligible.has(key)) baseline.push({ id, key });
  }
  if (keys.some((key) => !baseline.some((item) => item.key === key))) return { kind: "invalid" };
  const selected = baseline.filter((item) => !keys.includes(item.key));
  if (selected.length === 0) return { kind: "invalid" };
  const args = { ...parent.args, [argKey]: selected.map((item) => item.id) };
  const prepared = await prepareProposal({ args, reader, tool: parent.tool });
  if (!prepared.ok) return { kind: "conflict", code: "proposal_stale" };
  const preparedAt = input.now();
  if (preparedAt.getTime() < now.getTime()) return { kind: "conflict", code: "proposal_stale" };
  now = preparedAt;
  if (parent.status === "proposed" && Date.parse(parent.expiresAt) <= now.getTime()) return { kind: "conflict", code: "proposal_expired" };
  const child: AssistantProposalRecord = {
    ...parent, id: newAssistantProposalId(), args, createdAt: now.toISOString(), updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ASSISTANT_PROPOSAL_TTL_MS).toISOString(),
    display: prepared.prepared.display, fingerprint: prepared.prepared.fingerprint,
    risk: prepared.prepared.risk, summary: prepared.prepared.summary,
    status: "proposed", leaseId: null, result: null, executedAt: null, errorCode: null, undo: null, undoExpiresAt: null,
  };
  const result = { ...(typeof parent.result === "object" && parent.result !== null && !Array.isArray(parent.result) ? parent.result : {}), batchRevision: { childId: child.id, removedItemKeys: keys } };
  const created = await store.reviseProposal({ parent, child, now: now.toISOString(), result });
  if (created) return { kind: "ok", proposal: created };
  // A competing identical revision may have won while prepare awaited reads.
  const current = await store.getProposal(id);
  const currentChild = current ? batchRevisionChild(current) : undefined;
  if (current && currentChild) {
    const metadata = (current.result as { batchRevision: { removedItemKeys: string[] } }).batchRevision;
    if (JSON.stringify(metadata.removedItemKeys) === JSON.stringify(keys)) {
      const child = await store.getProposal(currentChild);
      if (child) return { kind: "ok", proposal: child };
    }
  }
  return { kind: "conflict", code: "proposal_not_pending" };
}
