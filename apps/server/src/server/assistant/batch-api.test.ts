import assert from "node:assert/strict";
import { test } from "node:test";
import { McpToolError } from "../mcp-protocol";
import { handleAssistantRequest, type AssistantRequestDeps } from "./http";
import { batchItemKey } from "./batch-projection";
import { ASSISTANT_PROPOSAL_TTL_MS, ASSISTANT_STEP_DEADLINE_MS, prepareProposal, publicProposal, type AssistantPublicProposal } from "./proposals";
import { fixtureWorld, fixtureReader, fixtureHost, FIXTURE_ID_PREFIX } from "./proposals.test-helpers";
import { cloudAssistantStore, resetCloudAssistantMemoryForTests } from "./store-cloud";
import { newAssistantMessageId, newAssistantProposalId, newAssistantThreadId, type AssistantProposalRecord } from "./store";

const T0 = new Date("2026-11-08T12:00:00.000Z");
const fx = (suffix: string) => FIXTURE_ID_PREFIX + suffix;
async function context() {
  resetCloudAssistantMemoryForTests();
  const world = fixtureWorld();
  const reader = fixtureReader(world);
  const host = fixtureHost(world);
  const store = cloudAssistantStore({}, "batch-owner");
  const threadId = newAssistantThreadId();
  const messageId = newAssistantMessageId();
  await store.createThread({ id: threadId, now: T0.toISOString(), title: "Batch" });
  await store.startTurn({ id: messageId, threadId, role: "assistant", text: "", status: "running", createdAt: T0.toISOString(), ask: null, errorCode: null });
  let now = new Date(T0.getTime() + 1000);
  const deps: AssistantRequestDeps = { endpoint: async () => { throw new Error("no model call allowed"); }, status: async () => ({ available: true, reason: null }), surface: "local", reader, store, toolHost: host, writeHost: host, now: () => now };
  async function propose(tool = "pinar.move_sessions", args: Record<string, unknown> = { collectionId: fx("col-b"), sessionIds: [fx("session-1"), fx("session-2"), fx("session-3")] }) {
    const prepared = await prepareProposal({ args, tool, reader });
    assert.ok(prepared.ok);
    const record: AssistantProposalRecord = { args, tool, id: newAssistantProposalId(), threadId, messageId, createdAt: T0.toISOString(), updatedAt: T0.toISOString(), expiresAt: new Date(T0.getTime() + ASSISTANT_PROPOSAL_TTL_MS).toISOString(), ...prepared.prepared, result: null, errorCode: null, executedAt: null, status: "proposed", undo: null, undoExpiresAt: null };
    await store.createProposal(record);
    return record;
  }
  async function request(id: string, action = "", body?: unknown, overrides: Partial<AssistantRequestDeps> = {}) {
    const response = await handleAssistantRequest(new Request(`http://pinar.test/api/assistant/proposals/${id}${action ? "/" + action : ""}`, { method: action ? "POST" : "GET", ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { ...deps, ...overrides });
    assert.ok(response);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, body: await response.json() as { proposal: AssistantPublicProposal; error?: unknown } };
  }
  async function finish() { await store.appendMessage({ id: messageId, threadId, role: "assistant", text: "Proposed", status: "final", createdAt: T0.toISOString(), ask: null, errorCode: null }); }
  return { world, reader, host, store, deps, propose, request, finish, setNow: (value: Date) => { now = value; } };
}

function barrier(parties: number) {
  let arrived = 0;
  let release!: () => void;
  let entered!: () => void;
  const allEntered = new Promise<void>((resolve) => { entered = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  return { allEntered, release, async enter() { if (++arrived === parties) entered(); await released; } };
}

test("batch HTTP: authoritative preview, final-message revision, subset only, idempotent retry, superseded parent cannot confirm", async () => {
  const ctx = await context();
  const parent = await ctx.propose();
  await ctx.finish();
  const preview = await ctx.request(parent.id);
  assert.equal(preview.status, 200);
  assert.equal(ctx.host.calls.length, 0, "GET never executes");
  const items = preview.body.proposal.batch!.items;
  assert.equal(items.length, 3);
  assert.ok(items.every((item) => item.status === "pending"));
  const body = { removedItemKeys: [items[1].itemKey] };
  const revised = await ctx.request(parent.id, "revise", body);
  assert.equal(revised.status, 200);
  assert.notEqual(revised.body.proposal.id, parent.id);
  assert.deepEqual(revised.body.proposal.batch!.items.map((item) => item.itemKey), [items[0].itemKey, items[2].itemKey]);
  assert.equal((await ctx.request(parent.id)).body.proposal.supersededBy, revised.body.proposal.id);
  assert.equal((await ctx.request(parent.id, "revise", body)).body.proposal.id, revised.body.proposal.id);
  assert.equal((await ctx.request(parent.id, "confirm")).status, 409);
  assert.equal(ctx.host.calls.length, 0);
  const confirmed = await ctx.request(revised.body.proposal.id, "confirm");
  assert.equal(confirmed.body.proposal.batch!.counts.succeeded, 2);
  assert.deepEqual(ctx.host.calls.map((call) => call.args.sessionId), [fx("session-1"), fx("session-3")]);
  assert.equal(ctx.world.sessions.find((session) => session.id === fx("session-2"))!.collectionId, fx("col-a"));
  assert.equal((await ctx.request(revised.body.proposal.id, "confirm")).status, 200);
  assert.equal(ctx.host.calls.length, 2);
});

test("batch HTTP: hostile revision bodies, outside owner, availability, expired and clock rollback", async () => {
  const ctx = await context();
  const parent = await ctx.propose();
  const items = publicProposal(parent, T0).batch!.items;
  for (const body of [null, {}, { removedItemKeys: "x" }, { removedItemKeys: [items[0].itemKey, items[0].itemKey] }, { removedItemKeys: ["f".repeat(64)] }, { removedItemKeys: items.map((item) => item.itemKey) }, { removedItemKeys: [], args: {} }, { removedItemKeys: [], collectionId: fx("col-c") }, { removedItemKeys: [await batchItemKey("delete_collections", fx("session-1"))] }]) {
    assert.equal((await ctx.request(parent.id, "revise", body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await ctx.request(parent.id, "revise", { removedItemKeys: [] }, { store: cloudAssistantStore({}, "other") })).status, 404);
  assert.equal((await ctx.request("invalid", "revise", {}, { status: async () => ({ available: false, reason: "requires_pro" }) })).status, 403);
  ctx.setNow(new Date(T0.getTime() - 1));
  assert.equal((await ctx.request(parent.id, "revise", { removedItemKeys: [] })).status, 409);
  ctx.setNow(new Date(parent.expiresAt));
  assert.equal((await ctx.request(parent.id, "revise", { removedItemKeys: [] })).status, 409);
  assert.equal(ctx.host.calls.length, 0);
});

test("batch HTTP: revise-v-revise barrier converges to one child; revise-v-confirm loses CAS", async () => {
  const ctx = await context();
  const parent = await ctx.propose();
  const gate = barrier(2);
  const reader = { ...ctx.reader, session: async (id: string) => { if (id === fx("session-1")) await gate.enter(); return ctx.reader.session(id); } };
  const a = ctx.request(parent.id, "revise", { removedItemKeys: [] }, { reader });
  const b = ctx.request(parent.id, "revise", { removedItemKeys: [] }, { reader });
  await gate.allEntered;
  gate.release();
  const [first, second] = await Promise.all([a, b]);
  assert.equal(first.status, 200); assert.equal(second.status, 200);
  assert.equal(first.body.proposal.id, second.body.proposal.id);
  assert.equal((await ctx.store.listProposals(parent.threadId)).filter((item) => item.status === "proposed").length, 1);

  const next = first.body.proposal;
  const paused = barrier(1);
  const revision = ctx.request(next.id, "revise", { removedItemKeys: [] }, { reader: { ...ctx.reader, session: async (id: string) => { if (id === fx("session-1")) await paused.enter(); return ctx.reader.session(id); } } });
  await paused.allEntered;
  const confirmation = await ctx.request(next.id, "confirm");
  assert.equal(confirmation.status, 200);
  paused.release();
  assert.equal((await revision).status, 409);
  assert.equal((await ctx.store.listProposals(parent.threadId)).filter((item) => item.status === "proposed").length, 0);
});

test("batch HTTP: partial movement retry selects only failed, preserves parent undo and never retries unknown", async () => {
  const ctx = await context();
  const parent = await ctx.propose();
  ctx.host.failOn = (name, args) => name === "pinar.move_session" && args.sessionId === fx("session-2") ? new McpToolError("secret technical failure") : null;
  const result = await ctx.request(parent.id, "confirm");
  const batch = result.body.proposal.batch!;
  assert.deepEqual(batch.counts, { succeeded: 2, failed: 1, skipped: 0, unknown: 0 });
  assert.ok(!JSON.stringify(result.body).includes("secret"));
  const parentUndo = (await ctx.store.getProposal(parent.id))!.undo;
  assert.equal((await ctx.request(parent.id, "revise", { removedItemKeys: [batch.items[0].itemKey] })).status, 400);
  const revision = await ctx.request(parent.id, "revise", { removedItemKeys: [] });
  assert.equal(revision.status, 200);
  assert.deepEqual(revision.body.proposal.batch!.items.map((item) => item.itemKey), [batch.items[1].itemKey]);
  assert.deepEqual((await ctx.store.getProposal(parent.id))!.undo, parentUndo);
  ctx.host.failOn = undefined;
  const undone = await ctx.request(parent.id, "undo");
  assert.equal(undone.body.proposal.status, "undone");
  const calls = ctx.host.calls.filter((call) => call.name === "pinar.move_session");
  assert.deepEqual(calls.slice(3).map((call) => call.args.sessionId), [fx("session-1"), fx("session-3")]);
});

test("batch HTTP: delete N has one confirmation, preserves captures/pins, no undo, refuses ancestor selection and lost scope", async () => {
  const ctx = await context();
  const sessions = ctx.world.sessions.map((session) => session.id);
  const pins = structuredClone(ctx.world.pins);
  const record = await ctx.propose("pinar.delete_collections", { collectionIds: [fx("col-a"), fx("col-b")] });
  assert.equal(ctx.host.calls.length, 0);
  const result = await ctx.request(record.id, "confirm");
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.proposal.batch!.counts, { succeeded: 2, failed: 0, skipped: 0, unknown: 0 });
  assert.equal(result.body.proposal.undoExpiresAt, null);
  assert.deepEqual(ctx.world.sessions.map((session) => session.id), sessions);
  assert.deepEqual(ctx.world.pins, pins);
  assert.equal(ctx.host.calls.length, 2);
  assert.equal((await ctx.request(record.id, "undo")).status, 409);

  const other = await context();
  other.world.collections.find((item) => item.id === fx("col-b"))!.parentId = fx("col-a");
  assert.equal((await prepareProposal({ tool: "pinar.delete_collections", args: { collectionIds: [fx("col-a"), fx("col-b")] }, reader: other.reader })).ok, false);
  const stale = await other.propose("pinar.delete_collections", { collectionIds: [fx("col-a")] });
  other.world.collections = other.world.collections.filter((item) => item.id !== fx("col-a"));
  assert.equal((await other.request(stale.id, "confirm")).body.proposal.errorCode, "proposal_stale");
  assert.equal(other.host.calls.length, 0);
});

test("batch HTTP: poll reports only persisted receipts during execution; interrupted remainder stays unknown and ineligible", async () => {
  const ctx = await context();
  const record = await ctx.propose();
  const gate = barrier(1);
  const call = ctx.host.callTool.bind(ctx.host);
  const writeHost = { async callTool(name: string, args: Record<string, unknown>) { if (args.sessionId === fx("session-2")) { await gate.enter(); throw new Error("transport secret"); } return call(name, args); } };
  const running = ctx.request(record.id, "confirm", undefined, { writeHost });
  await gate.allEntered;
  const poll = await ctx.request(record.id);
  assert.deepEqual(poll.body.proposal.batch!.items.map((item) => item.status), ["succeeded", "pending", "pending"]);
  gate.release();
  const interrupted = await running;
  assert.deepEqual(interrupted.body.proposal.batch!.items.map((item) => item.status), ["succeeded", "unknown", "skipped"]);
  const retry = await ctx.request(record.id, "revise", { removedItemKeys: [] });
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body.proposal.batch!.items.map((item) => item.itemKey), [interrupted.body.proposal.batch!.items[2].itemKey]);
  assert.equal((await ctx.request(record.id, "revise", { removedItemKeys: [interrupted.body.proposal.batch!.items[1].itemKey] })).status, 409);
  assert.equal((await ctx.request(record.id, "confirm")).status, 200);
  assert.equal(ctx.host.calls.length, 1);
});

test("batch boundaries, safe DTO projection and legacy records", async () => {
  const ctx = await context();
  for (const args of [{ collectionIds: [] }, { collectionIds: ["x", "x"] }, { collectionIds: [""] }, { collectionIds: ["missing"] }, { collectionIds: Array.from({ length: 501 }, (_, index) => String(index)) }, { collectionIds: [fx("col-a")], projectId: "x" }]) {
    assert.equal((await prepareProposal({ args, reader: ctx.reader, tool: "pinar.delete_collections" })).ok, false);
  }
  ctx.world.collections.find((item) => item.id === fx("col-a"))!.name = "secret-safe-label ".repeat(100);
  const record = await ctx.propose("pinar.delete_collections", { collectionIds: [fx("col-a")] });
  record.result = { args: "DO_NOT_EXPOSE", fingerprint: "DO_NOT_EXPOSE", batchRevision: { childId: "secret-invalid" }, batchOutcomes: { [record.display.batch!.items[0].itemKey]: "unknown", arbitrary: "DO_NOT_EXPOSE" } };
  const dto = publicProposal(record, T0);
  assert.ok(dto.batch!.items[0].label.length <= 80);
  assert.ok(!JSON.stringify(dto).includes(FIXTURE_ID_PREFIX));
  assert.ok(!JSON.stringify(dto).includes("DO_NOT_EXPOSE"));
  for (const key of ["args", "fingerprint", "undo", "result"]) assert.equal(Object.hasOwn(dto, key), false);
  delete record.display.batch;
  assert.equal(Object.hasOwn(publicProposal(record, T0), "batch"), false);
});


test("batch preparation accepts 500 real independent authorized collections; 501 does not read state", async () => {
  const ctx = await context();
  const ids = Array.from({ length: 500 }, (_, i) => `batch-boundary-${i}`);
  for (const id of ids) ctx.world.collections.push({ id, name: id, parentId: null, projectId: fx("project-1") });
  const prepared = await prepareProposal({ tool: "pinar.delete_collections", args: { collectionIds: ids }, reader: ctx.reader });
  assert.ok(prepared.ok);
  assert.equal(prepared.prepared.display.batch!.items.length, 500);
  assert.equal(new Set(prepared.prepared.display.batch!.items.map((item) => item.itemKey)).size, 500);
  const reader = { ...ctx.reader, collection: async () => { throw new Error("must reject above 500 before reading"); } };
  assert.equal((await prepareProposal({ tool: "pinar.delete_collections", args: { collectionIds: [...ids, "extra"] }, reader })).ok, false);
});


test("batch HTTP: lease refusal before next call persists skipped/not_attempted and retries only those items", async () => {
  const ctx = await context();
  const record = await ctx.propose();
  const call = ctx.host.callTool.bind(ctx.host);
  const writeHost = { async callTool(tool: string, args: Record<string, unknown>) {
    const result = await call(tool, args);
    ctx.setNow(new Date(T0.getTime() + 1001 + ASSISTANT_STEP_DEADLINE_MS));
    return result;
  } };
  const result = await ctx.request(record.id, "confirm", undefined, { writeHost });
  assert.deepEqual(result.body.proposal.batch!.items.map((item) => [item.status, item.reason]), [["succeeded", undefined], ["skipped", "not_attempted"], ["skipped", "not_attempted"]]);
  assert.deepEqual(result.body.proposal.batch!.counts, { succeeded: 1, failed: 0, skipped: 2, unknown: 0 });
  assert.equal(ctx.host.calls.length, 1);
  const revision = await ctx.request(record.id, "revise", { removedItemKeys: [] });
  assert.equal(revision.status, 200);
  assert.deepEqual(revision.body.proposal.batch!.items.map((item) => item.itemKey), record.display.batch!.items.slice(1).map((item) => item.itemKey));
});

test("batch GET: stale execution projects unknown without any recovery/store/business write", async () => {
  const ctx = await context();
  const record = await ctx.propose();
  await ctx.store.transitionProposal({ id: record.id, from: ["proposed"], to: "executing", now: T0.toISOString(), patch: { leaseId: "old-lease" } });
  ctx.setNow(new Date(T0.getTime() + 3 * 60_000));
  const forbidden = async (): Promise<never> => { throw new Error("GET attempted a write"); };
  const result = await ctx.request(record.id, "", undefined, { store: { ...ctx.store, transitionProposal: forbidden, createProposal: forbidden, reviseProposal: forbidden, recordProposalReceipt: forbidden } });
  assert.equal(result.status, 200);
  assert.equal(result.body.proposal.status, "failed");
  assert.deepEqual(result.body.proposal.batch!.counts, { succeeded: 0, failed: 0, skipped: 0, unknown: 3 });
  assert.equal((await ctx.store.getProposal(record.id))!.status, "executing", "GET did not persist its lazy status");
  assert.equal(ctx.host.calls.length, 0);
});


test("batch HTTP: failed validation read proves zero attempted items and allows fresh revalidation", async () => {
  const ctx = await context();
  const parent = await ctx.propose();
  const result = await ctx.request(parent.id, "confirm", undefined, { reader: { ...ctx.reader, session: async () => { throw new Error("read secret"); } } });
  assert.equal(result.status, 200);
  assert.equal(result.body.proposal.status, "failed");
  assert.deepEqual(result.body.proposal.batch!.counts, { succeeded: 0, failed: 0, skipped: 3, unknown: 0 });
  assert.ok(result.body.proposal.batch!.items.every((item) => item.reason === "not_attempted"));
  assert.equal(ctx.host.calls.length, 0);
  assert.equal((await ctx.request(parent.id, "revise", { removedItemKeys: [] })).status, 200);
});


test("batch HTTP: revision crossing expiry or clock rollback while reading cannot extend the old approval", async () => {
  for (const rollback of [false, true]) {
    const ctx = await context();
    const parent = await ctx.propose();
    const paused = barrier(1);
    const reader = { ...ctx.reader, session: async (id: string) => { if (id === fx("session-1")) await paused.enter(); return ctx.reader.session(id); } };
    const revision = ctx.request(parent.id, "revise", { removedItemKeys: [] }, { reader });
    try { await paused.allEntered; ctx.setNow(rollback ? T0 : new Date(parent.expiresAt)); } finally { paused.release(); }
    assert.equal((await revision).status, 409);
    assert.equal((await ctx.store.listProposals(parent.threadId)).length, 1);
    assert.equal(ctx.host.calls.length, 0);
  }
});


test("batch HTTP: live final-write failure preserves known item refusals during receipt recovery", async () => {
  const ctx = await context();
  const parent = await ctx.propose();
  ctx.host.failOn = (name, args) => name === "pinar.move_session" && args.sessionId === fx("session-2") ? new McpToolError("refused secret") : null;
  let failures = 0;
  const store = { ...ctx.store, transitionProposal: (input: Parameters<typeof ctx.store.transitionProposal>[0]) => {
    if (input.to === "executed" && failures++ === 0) throw new Error("final write failed");
    return ctx.store.transitionProposal(input);
  } };
  const result = await ctx.request(parent.id, "confirm", undefined, { store });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.proposal.batch!.counts, { succeeded: 2, failed: 1, skipped: 0, unknown: 0 });
  assert.equal(ctx.host.calls.length, 3);
  assert.equal((await ctx.request(parent.id, "confirm")).status, 200);
  assert.equal(ctx.host.calls.length, 3);
});
