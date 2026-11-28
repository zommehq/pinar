import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { McpToolError } from "../mcp-protocol";
import {
  ASSISTANT_DISPLAY_TEXT_MAX,
  ASSISTANT_EXECUTING_STALE_MS,
  ASSISTANT_PROPOSAL_TTL_MS,
  ASSISTANT_STEP_DEADLINE_MS,
  ASSISTANT_UNDO_WINDOW_MS,
  batchProposalProblems,
  confirmProposal,
  newAssistantProposalId,
  prepareProposal,
  proposalHistoryNote,
  publicProposal,
  recoverProposal,
  recoverProposals,
  rejectProposal,
  undoProposal,
  type AssistantProposalRecord,
} from "./proposals";
import {
  FIXTURE_ID_PREFIX,
  INBOX_ID,
  addSessions,
  fixtureHost,
  fixtureReader,
  fixtureWorld,
  worldView,
  type FixtureHost,
  type FixtureWorld,
} from "./proposals.test-helpers";
import type { AssistantStateReader } from "./state-reader";
import { ASSISTANT_TITLE_MAX, newAssistantMessageId, newAssistantThreadId, type AssistantProposalStatus, type AssistantStore } from "./store";
import { cloudAssistantStore, resetCloudAssistantMemoryForTests } from "./store-cloud";
import { ASSISTANT_TOOL_POLICY } from "./tool-policy";
import { MCP_MAX_LIST_SIZE } from "../mcp-tools-cloud";

const T0 = new Date("2026-10-17T12:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const MINUTE = 60_000;
const fx = (suffix: string) => `${FIXTURE_ID_PREFIX}${suffix}`;

interface Context {
  host: FixtureHost;
  reader: AssistantStateReader;
  store: AssistantStore;
  threadId: string;
  // The running turn the proposals belong to (only a running turn proposes).
  turnId: string;
  world: FixtureWorld;
}

async function setup(): Promise<Context> {
  resetCloudAssistantMemoryForTests();
  const world = fixtureWorld();
  const store = cloudAssistantStore({}, "u1");
  const threadId = newAssistantThreadId();
  await store.createThread({ id: threadId, now: T0.toISOString(), title: "t" });
  const turnId = newAssistantMessageId();
  assert.equal(await store.startTurn({ ask: null, createdAt: T0.toISOString(), errorCode: null, id: turnId, role: "assistant", status: "running", text: "", threadId }), true);
  return { host: fixtureHost(world), reader: fixtureReader(world), store, threadId, turnId, world };
}

// Prepares and stores a `proposed` record the way the turn's sink does.
async function propose(ctx: Context, tool: string, args: Record<string, unknown>, createdAt = T0): Promise<AssistantProposalRecord> {
  const prepared = await prepareProposal({ args, reader: ctx.reader, tool });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const record: AssistantProposalRecord = {
    args,
    createdAt: createdAt.toISOString(),
    display: prepared.prepared.display,
    errorCode: null,
    executedAt: null,
    expiresAt: new Date(createdAt.getTime() + ASSISTANT_PROPOSAL_TTL_MS).toISOString(),
    fingerprint: prepared.prepared.fingerprint,
    id: newAssistantProposalId(),
    messageId: ctx.turnId,
    result: null,
    risk: prepared.prepared.risk,
    status: "proposed",
    summary: prepared.prepared.summary,
    threadId: ctx.threadId,
    tool,
    undo: null,
    undoExpiresAt: null,
    updatedAt: createdAt.toISOString(),
  };
  await ctx.store.createProposal(record);
  return record;
}

const confirm = (ctx: Context, id: string, when: Date) =>
  confirmProposal({ host: ctx.host, id, now: () => when, reader: ctx.reader, store: ctx.store });
const undo = (ctx: Context, id: string, when: Date) =>
  undoProposal({ host: ctx.host, id, now: () => when, reader: ctx.reader, store: ctx.store });

async function executed(ctx: Context, tool: string, args: Record<string, unknown>): Promise<AssistantProposalRecord> {
  const record = await propose(ctx, tool, args);
  const result = await confirm(ctx, record.id, at(MINUTE));
  assert.equal(result.kind, "ok", JSON.stringify(result));
  assert.ok(result.kind === "ok");
  assert.equal(result.proposal.status, "executed", JSON.stringify(result.proposal));
  return result.proposal;
}

function createdIdOf(record: AssistantProposalRecord): string {
  const id = (record.result as { id?: unknown } | null)?.id;
  assert.equal(typeof id, "string", `the creation must record its id: ${JSON.stringify(record.result)}`);
  return id as string;
}

// ---------- preparation of the 29 actions ----------

interface PrepCase {
  args: Record<string, unknown>;
  params: Record<string, string | number>;
  risk: "reversible" | "irreversible" | "external";
  summary: string;
  tool: string;
}

const PREP_CASES: PrepCase[] = [
  { args: { body: "Please recheck", pinId: fx("pin-1"), sessionId: fx("session-1") }, params: { body: "Please recheck", pin: 1, session: "Cart page" }, risk: "reversible", summary: 'Comment on pin #1 in session "Cart page": "Please recheck"', tool: "pinar.add_pin_comment" },
  { args: { pinId: fx("pin-2"), sessionId: fx("session-1") }, params: { pin: 3, session: "Cart page" }, risk: "irreversible", summary: 'Conclude pin #3 in session "Cart page"', tool: "pinar.conclude_pin" },
  { args: { label: "Release 3" }, params: { label: "Release 3" }, risk: "reversible", summary: 'Create batch "Release 3"', tool: "pinar.create_batch" },
  { args: { name: "Billing", projectId: fx("project-1") }, params: { name: "Billing", project: "Personal" }, risk: "reversible", summary: 'Create collection "Billing" in project "Personal"', tool: "pinar.create_collection" },
  { args: { comment: "Wrong total", sessionId: fx("session-2") }, params: { comment: "Wrong total", session: "Payment form" }, risk: "reversible", summary: 'Add a pin to session "Payment form": "Wrong total"', tool: "pinar.create_pin" },
  { args: { name: "Mobile app" }, params: { name: "Mobile app" }, risk: "reversible", summary: 'Create project "Mobile app"', tool: "pinar.create_project" },
  { args: { collectionId: fx("col-b"), page: { title: "Pricing", url: "https://example.com/pricing" } }, params: { title: "Pricing" }, risk: "reversible", summary: 'Create session "Pricing"', tool: "pinar.create_session" },
  { args: { batchId: fx("batch-2") }, params: { label: "QA pass" }, risk: "irreversible", summary: 'Delete batch "QA pass"', tool: "pinar.delete_batch" },
  { args: { collectionId: fx("col-a") }, params: { name: "Checkout", sessions: 3 }, risk: "irreversible", summary: 'Delete collection "Checkout" (3 sessions move to the Inbox)', tool: "pinar.delete_collection" },
  { args: { pinId: fx("pin-2"), sessionId: fx("session-1") }, params: { pin: 3, session: "Cart page" }, risk: "irreversible", summary: 'Delete pin #3 in session "Cart page"', tool: "pinar.delete_pin" },
  { args: { commentId: fx("comment-2"), pinId: fx("pin-1"), sessionId: fx("session-1") }, params: { pin: 1, session: "Cart page" }, risk: "irreversible", summary: 'Delete a comment on pin #1 in session "Cart page"', tool: "pinar.delete_pin_comment" },
  { args: { projectId: fx("project-2") }, params: { collections: 1, name: "Marketing site" }, risk: "irreversible", summary: 'Delete project "Marketing site" and its 1 collection (captures move to the Inbox)', tool: "pinar.delete_project" },
  { args: { sessionId: fx("session-1") }, params: { pins: 2, session: "Cart page" }, risk: "irreversible", summary: 'Delete session "Cart page" and its 2 pins', tool: "pinar.delete_session" },
  { args: { body: "Looks fine now", commentId: fx("comment-1"), pinId: fx("pin-1"), sessionId: fx("session-1") }, params: { body: "Looks fine now", pin: 1, session: "Cart page" }, risk: "reversible", summary: 'Edit a comment on pin #1 in session "Cart page" to "Looks fine now"', tool: "pinar.edit_pin_comment" },
  { args: { comment: "Button fixed", pinId: fx("pin-1"), sessionId: fx("session-1") }, params: { comment: "Button fixed", pin: 1, session: "Cart page" }, risk: "irreversible", summary: 'Edit the note of pin #1 in session "Cart page" to "Button fixed"', tool: "pinar.edit_pin_note" },
  { args: { batchId: fx("batch-1") }, params: { label: "Sprint 12" }, risk: "irreversible", summary: 'Finish batch "Sprint 12"', tool: "pinar.finish_batch" },
  { args: { collectionId: fx("col-b"), sessionId: fx("session-2") }, params: { collection: "Onboarding", session: "Payment form" }, risk: "reversible", summary: 'Move session "Payment form" to "Onboarding"', tool: "pinar.move_session" },
  { args: { collectionId: fx("col-b"), sessionIds: [fx("session-1"), fx("session-3")] }, params: { collection: "Onboarding", count: 2 }, risk: "reversible", summary: 'Move 2 sessions to "Onboarding"', tool: "pinar.move_sessions" },
  { args: { resourceId: fx("col-a"), resourceType: "collection" }, params: { kind: "collection", resource: "Checkout" }, risk: "external", summary: 'Publish a share link for collection "Checkout"', tool: "pinar.publish_share" },
  { args: { pinId: fx("pin-1"), sessionId: fx("session-1") }, params: { pin: 1, session: "Cart page" }, risk: "irreversible", summary: 'Reopen pin #1 in session "Cart page"', tool: "pinar.reopen_pin" },
  { args: { items: [{ id: fx("col-b"), parentId: null }, { id: fx("col-a"), parentId: null }, { id: INBOX_ID, parentId: null }], projectId: fx("project-1") }, params: { count: 3, project: "Personal" }, risk: "reversible", summary: 'Reorder 3 collections in project "Personal"', tool: "pinar.reorder_collections" },
  { args: { ids: [fx("project-2"), fx("project-1")] }, params: { count: 2 }, risk: "reversible", summary: "Reorder 2 projects", tool: "pinar.reorder_projects" },
  { args: { collectionId: fx("col-a"), ids: [fx("session-3"), fx("session-1"), fx("session-2")] }, params: { collection: "Checkout", count: 3 }, risk: "reversible", summary: 'Reorder 3 sessions in "Checkout"', tool: "pinar.reorder_sessions" },
  { args: { batchId: fx("batch-1"), label: "Sprint 13" }, params: { from: "Sprint 12", to: "Sprint 13" }, risk: "reversible", summary: 'Rename batch "Sprint 12" to "Sprint 13"', tool: "pinar.rename_batch" },
  { args: { collectionId: fx("col-b"), name: "First run" }, params: { from: "Onboarding", to: "First run" }, risk: "reversible", summary: 'Rename collection "Onboarding" to "First run"', tool: "pinar.rename_collection" },
  { args: { name: "Website", projectId: fx("project-2") }, params: { from: "Marketing site", to: "Website" }, risk: "reversible", summary: 'Rename project "Marketing site" to "Website"', tool: "pinar.rename_project" },
  { args: { resourceId: fx("session-1"), resourceType: "session" }, params: { kind: "session", resource: "Cart page" }, risk: "external", summary: 'Revoke the share link for session "Cart page"', tool: "pinar.revoke_share" },
  {
    args: { includeScreenshot: false, language: "pt" },
    params: { count: 2, "includeScreenshot.from": "on", "includeScreenshot.to": "off", "language.from": "en", "language.to": "pt" },
    risk: "reversible",
    summary: "Change 2 preferences: include screenshot from on to off; language from en to pt",
    tool: "pinar.update_preferences",
  },
  { args: { page: { title: "Welcome v2" }, sessionId: fx("session-4") }, params: { session: "Welcome" }, risk: "irreversible", summary: 'Update session "Welcome"', tool: "pinar.update_session" },
];

describe("prepareProposal", () => {
  test("the cases cover the 28 included MCP writes plus pinar.move_sessions, once each", () => {
    const writes = Object.entries(ASSISTANT_TOOL_POLICY)
      .filter(([, policy]) => policy.kind === "write" && policy.assistant === "include")
      .map(([name]) => name);
    // 27 before pinar.update_preferences joined the proposals.
    assert.equal(writes.length, 28);
    assert.deepEqual(PREP_CASES.map((item) => item.tool).sort(), [...writes, "pinar.move_sessions"].sort());
  });

  for (const item of PREP_CASES) {
    test(`${item.tool}: action, params, risk and summary; no id anywhere`, async () => {
      const ctx = await setup();
      const prepared = await prepareProposal({ args: item.args, reader: ctx.reader, tool: item.tool });
      assert.ok(prepared.ok, JSON.stringify(prepared));
      const { display, fingerprint, risk, summary } = prepared.prepared;
      assert.equal(display.action, item.tool.slice("pinar.".length));
      assert.deepEqual(display.params, item.params);
      assert.equal(risk, item.risk);
      assert.equal(summary, item.summary);
      assert.match(fingerprint, /^[0-9a-f]{64}$/);
      assert.ok(!summary.includes(FIXTURE_ID_PREFIX), `summary leaks an id: ${summary}`);
      assert.ok(!JSON.stringify(display).includes(FIXTURE_ID_PREFIX), `params leak an id: ${JSON.stringify(display)}`);
      if (item.risk === "reversible") return;
      assert.equal(prepared.prepared.undoCalls({ ok: true }), null, "a non-reversible action has no undo plan");
    });
  }

  test("a <script> name is escaped in the summary and kept raw in the params", async () => {
    const ctx = await setup();
    const raw = '<script>alert("x")</script> & co';
    const prepared = await prepareProposal({ args: { collectionId: fx("col-b"), name: raw }, reader: ctx.reader, tool: "pinar.rename_collection" });
    assert.ok(prepared.ok);
    assert.equal(prepared.prepared.summary, 'Rename collection "Onboarding" to "&lt;script&gt;alert("x")&lt;/script&gt; &amp; co"');
    assert.ok(!prepared.prepared.summary.includes("<"));
    assert.equal(prepared.prepared.display.params.to, raw);
  });

  test("names are cut to 80 graphemes, never inside a grapheme", async () => {
    assert.equal(ASSISTANT_DISPLAY_TEXT_MAX, ASSISTANT_TITLE_MAX);
    const ctx = await setup();
    const long = await prepareProposal({ args: { name: "a".repeat(100) }, reader: ctx.reader, tool: "pinar.create_project" });
    assert.ok(long.ok);
    assert.equal(long.prepared.display.params.name, `${"a".repeat(79)}…`);
    assert.equal(long.prepared.summary, `Create project "${"a".repeat(79)}…"`);
    const family = "👩‍👩‍👧";
    const emoji = await prepareProposal({ args: { name: family.repeat(90) }, reader: ctx.reader, tool: "pinar.create_project" });
    assert.ok(emoji.ok);
    assert.equal(emoji.prepared.display.params.name, `${family.repeat(79)}…`);
    const exact = await prepareProposal({ args: { name: "b".repeat(80) }, reader: ctx.reader, tool: "pinar.create_project" });
    assert.ok(exact.ok);
    assert.equal(exact.prepared.display.params.name, "b".repeat(80), "80 graphemes are kept whole");
  });

  test("the fingerprint is the sha256 hex of the canonical JSON of the reads", async () => {
    const ctx = await setup();
    const sha = (text: string) => createHash("sha256").update(text).digest("hex");
    const create = await prepareProposal({ args: { name: "X" }, reader: ctx.reader, tool: "pinar.create_project" });
    assert.ok(create.ok);
    assert.equal(create.prepared.fingerprint, sha("{}"));
    const rename = await prepareProposal({ args: { name: "Website", projectId: fx("project-2") }, reader: ctx.reader, tool: "pinar.rename_project" });
    assert.ok(rename.ok);
    assert.equal(rename.prepared.fingerprint, sha('{"project":{"name":"Marketing site"}}'));
    const pin = await prepareProposal({ args: { pinId: fx("pin-2"), sessionId: fx("session-1") }, reader: ctx.reader, tool: "pinar.delete_pin" });
    assert.ok(pin.ok);
    // Keys sorted at every level: pin before session, whatever the order the code builds them in.
    assert.equal(pin.prepared.fingerprint, sha('{"pin":{"number":3},"session":{"title":"Cart page"}}'));
  });

  test("the fingerprint is stable across prepares and changes with the state it read", async () => {
    const ctx = await setup();
    const args = { collectionId: fx("col-b"), sessionId: fx("session-2") };
    const first = await prepareProposal({ args, reader: ctx.reader, tool: "pinar.move_session" });
    const second = await prepareProposal({ args, reader: ctx.reader, tool: "pinar.move_session" });
    assert.ok(first.ok && second.ok);
    assert.equal(first.prepared.fingerprint, second.prepared.fingerprint);
    ctx.world.sessions.push({ batchId: null, collectionId: fx("col-b"), id: fx("session-9"), title: "Late arrival" });
    const third = await prepareProposal({ args, reader: ctx.reader, tool: "pinar.move_session" });
    assert.ok(third.ok);
    assert.notEqual(third.prepared.fingerprint, first.prepared.fingerprint);
  });

  const missing: Array<{ args: Record<string, unknown>; problem: string; tool: string }> = [
    { args: { collectionId: fx("col-b"), sessionId: fx("missing") }, problem: "session not found", tool: "pinar.move_session" },
    { args: { collectionId: fx("missing"), sessionId: fx("session-2") }, problem: "collection not found", tool: "pinar.move_session" },
    { args: { collectionId: fx("col-b"), sessionIds: [fx("session-1"), fx("missing")] }, problem: "session not found", tool: "pinar.move_sessions" },
    { args: { body: "x", pinId: fx("missing"), sessionId: fx("session-1") }, problem: "pin not found", tool: "pinar.add_pin_comment" },
    { args: { body: "x", commentId: fx("missing"), pinId: fx("pin-1"), sessionId: fx("session-1") }, problem: "comment not found", tool: "pinar.edit_pin_comment" },
    { args: { name: "x", projectId: fx("missing") }, problem: "project not found", tool: "pinar.rename_project" },
    { args: { batchId: fx("missing"), label: "x" }, problem: "batch not found", tool: "pinar.rename_batch" },
    { args: { resourceId: fx("missing"), resourceType: "collection" }, problem: "collection not found", tool: "pinar.publish_share" },
    { args: { ids: [fx("project-1"), fx("missing")] }, problem: "project not found", tool: "pinar.reorder_projects" },
    { args: { collectionId: fx("col-a"), ids: [fx("session-1"), fx("missing")] }, problem: "session not found", tool: "pinar.reorder_sessions" },
    { args: { name: "x", parentId: fx("col-c"), projectId: fx("project-1") }, problem: "collection not found", tool: "pinar.create_collection" },
    { args: { collectionId: fx("missing"), page: { title: "x", url: "https://x" } }, problem: "collection not found", tool: "pinar.create_session" },
  ];
  for (const item of missing) {
    test(`${item.tool} with a missing entity: ok false with "${item.problem}"`, async () => {
      const ctx = await setup();
      assert.deepEqual(await prepareProposal({ args: item.args, reader: ctx.reader, tool: item.tool }), { ok: false, problems: [item.problem] });
    });
  }

  test("batchProposalProblems matches the synchronous checks prepareProposal applies", async () => {
    const ctx = await setup();
    const batchShape = "Batch requires 1..500 unique ids and only declared arguments; narrow the selection";
    const cases = [
      { tool: "pinar.move_sessions", args: { collectionId: fx("col-b"), sessionIds: [] }, problems: [batchShape] },
      { tool: "pinar.move_sessions", args: { collectionId: " ", sessionIds: [fx("session-1")] }, problems: [batchShape] },
      { tool: "pinar.delete_collections", args: { collectionIds: [fx("col-a"), fx("col-a")] }, problems: ["collectionIds lists an id more than once"] },
      { tool: "pinar.move_sessions", args: { collectionId: fx("col-b"), sessionIds: [` ${fx("session-1")} `, fx("session-1")] }, problems: ["sessionIds lists an id more than once"] },
    ];
    for (const item of cases) {
      assert.deepEqual(batchProposalProblems(item.tool, item.args), item.problems, item.tool);
      assert.deepEqual(await prepareProposal({ args: item.args, reader: ctx.reader, tool: item.tool }), { ok: false, problems: item.problems });
    }
    const valid = { collectionId: fx("col-b"), sessionIds: [fx("session-1")] };
    assert.deepEqual(batchProposalProblems("pinar.move_sessions", valid), []);
    assert.equal((await prepareProposal({ args: valid, reader: ctx.reader, tool: "pinar.move_sessions" })).ok, true);
  });

  test("a read or unknown tool is not a proposal tool", async () => {
    const ctx = await setup();
    for (const tool of ["pinar.list_sessions", "pinar.key_scope", "pinar.ask", "pinar.nope", "constructor"]) {
      const prepared = await prepareProposal({ args: {}, reader: ctx.reader, tool });
      assert.equal(prepared.ok, false, tool);
    }
  });
});

// ---------- confirm ----------

describe("confirmProposal", () => {
  test("a valid proposal executes once with result and undo filled", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: fx("session-2") });
    const result = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(result.kind === "ok");
    const proposal = result.proposal;
    assert.equal(proposal.status, "executed");
    assert.equal(proposal.errorCode, null);
    assert.equal(proposal.executedAt, at(MINUTE).toISOString());
    assert.deepEqual(proposal.result, { ok: true });
    assert.ok(proposal.undo && proposal.undo.calls.length > 0);
    assert.match(proposal.undo.postFingerprint, /^[0-9a-f]{64}$/);
    assert.equal(proposal.undoExpiresAt, at(MINUTE + ASSISTANT_UNDO_WINDOW_MS).toISOString());
    assert.deepEqual(ctx.host.calls, [{ args: { collectionId: fx("col-b"), sessionId: fx("session-2") }, name: "pinar.move_session" }]);
    assert.deepEqual(await ctx.store.getProposal(record.id), proposal, "the stored record is the returned one");
  });

  test("a creation keeps only the created id as its result", async () => {
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.create_project", { name: "Mobile app" });
    assert.deepEqual(proposal.result, { id: createdIdOf(proposal) });
    assert.deepEqual(proposal.undo?.calls, [{ args: { projectId: createdIdOf(proposal) }, tool: "pinar.delete_project" }]);
  });

  test("confirming again returns the stored record and never calls the host again", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    const first = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(first.kind === "ok");
    assert.equal(ctx.host.calls.length, 1);
    const again = await confirm(ctx, record.id, at(2 * MINUTE));
    assert.deepEqual(again, first);
    assert.equal(ctx.host.calls.length, 1, "re-confirming must not re-execute");
  });

  test("an expired proposal is proposal_expired, recorded as expired, and never executes", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    assert.deepEqual(await confirm(ctx, record.id, at(ASSISTANT_PROPOSAL_TTL_MS)), { code: "proposal_expired", kind: "conflict" });
    assert.equal((await ctx.store.getProposal(record.id))?.status, "expired");
    assert.deepEqual(await confirm(ctx, record.id, at(ASSISTANT_PROPOSAL_TTL_MS + 1)), { code: "proposal_expired", kind: "conflict" });
    assert.equal(ctx.host.calls.length, 0);
    // Control: one millisecond before the expiry it executes.
    const fresh = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 14" });
    const ok = await confirm(ctx, fresh.id, at(ASSISTANT_PROPOSAL_TTL_MS - 1));
    assert.ok(ok.kind === "ok" && ok.proposal.status === "executed");
  });

  test("state changed between propose and confirm: failed with proposal_stale, host never called", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: fx("session-2") });
    ctx.world.collections.find((item) => item.id === fx("col-b"))!.name = "Renamed meanwhile";
    const result = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "failed");
    assert.equal(result.proposal.errorCode, "proposal_stale");
    assert.equal(result.proposal.undo, null);
    assert.equal(ctx.host.calls.length, 0, "a stale proposal must never reach the host");
  });

  test("an entity gone between propose and confirm is proposal_stale too", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.delete_session", { sessionId: fx("session-4") });
    ctx.world.sessions = ctx.world.sessions.filter((item) => item.id !== fx("session-4"));
    const result = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.errorCode, "proposal_stale");
    assert.equal(ctx.host.calls.length, 0);
  });

  test("a McpToolError fails with proposal_failed and keeps no message", async () => {
    const ctx = await setup();
    ctx.host.failOn = () => new McpToolError("Collection not found: internal detail");
    const record = await propose(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: fx("session-2") });
    const result = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "failed");
    assert.equal(result.proposal.errorCode, "proposal_failed");
    assert.equal(result.proposal.result, null);
    assert.ok(!JSON.stringify(result.proposal).includes("internal detail"));
  });

  test("any other host error fails with proposal_unknown_outcome", async () => {
    const ctx = await setup();
    ctx.host.failOn = () => new Error("D1 dropped the connection");
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    const result = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "failed");
    assert.equal(result.proposal.errorCode, "proposal_unknown_outcome");
    // The host's message, not "D1" alone: random ids can contain those two letters.
    assert.ok(!JSON.stringify(result.proposal).includes("dropped the connection"));
  });

  test("a second confirm inside the execution window is proposal_in_progress; the host runs once", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const callTool = ctx.host.callTool;
    ctx.host.callTool = async (name, args) => {
      entered();
      await gate;
      return callTool(name, args);
    };
    const first = confirm(ctx, record.id, at(MINUTE));
    await inside; // the first confirm holds the claim and is inside the host call
    assert.deepEqual(await confirm(ctx, record.id, at(MINUTE)), { code: "proposal_in_progress", kind: "conflict" });
    release();
    const done = await first;
    assert.ok(done.kind === "ok" && done.proposal.status === "executed");
    assert.equal(ctx.host.calls.length, 1);
  });

  test("two confirms started together call the host once", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    const results = await Promise.all([confirm(ctx, record.id, at(MINUTE)), confirm(ctx, record.id, at(MINUTE))]);
    assert.equal(ctx.host.calls.length, 1);
    const kinds = results.map((item) => (item.kind === "conflict" ? item.code : item.proposal.status)).sort();
    assert.ok(
      JSON.stringify(kinds) === JSON.stringify(["executed", "proposal_in_progress"]) || JSON.stringify(kinds) === JSON.stringify(["executed", "executed"]),
      JSON.stringify(kinds),
    );
  });

  test("an old executing proposal reads as failed / proposal_unknown_outcome and never re-executes", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    // A crash right after the claim: the record stays `executing`.
    const claimed = await ctx.store.transitionProposal({ from: ["proposed"], id: record.id, now: at(MINUTE).toISOString(), requireBefore: "expiresAt", to: "executing" });
    assert.ok(claimed);
    const fresh = publicProposal(claimed, at(MINUTE + ASSISTANT_EXECUTING_STALE_MS));
    assert.equal(fresh.status, "executing");
    assert.equal(fresh.errorCode, null);
    const stale = publicProposal(claimed, at(MINUTE + ASSISTANT_EXECUTING_STALE_MS + 1));
    assert.equal(stale.status, "failed");
    assert.equal(stale.errorCode, "proposal_unknown_outcome");
    assert.equal(proposalHistoryNote(claimed, at(MINUTE + ASSISTANT_EXECUTING_STALE_MS + 1)), '[proposal failed (proposal_unknown_outcome): Rename batch "Sprint 12" to "Sprint 13"]');
    assert.deepEqual(await confirm(ctx, record.id, at(MINUTE + 1)), { code: "proposal_in_progress", kind: "conflict" });
    // Past the stale limit the recovery takes the lease: with no receipt it records the failure.
    assert.deepEqual(await confirm(ctx, record.id, at(5 * MINUTE)), { code: "proposal_not_pending", kind: "conflict" });
    assert.equal((await ctx.store.getProposal(record.id))?.errorCode, "proposal_unknown_outcome");
    assert.equal(ctx.host.calls.length, 0);
  });

  test("an unknown id is not_found", async () => {
    const ctx = await setup();
    assert.deepEqual(await confirm(ctx, newAssistantProposalId(), at(MINUTE)), { kind: "not_found" });
  });

  test("a rejected proposal is proposal_not_pending", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    await rejectProposal({ id: record.id, now: () => at(MINUTE), store: ctx.store });
    assert.deepEqual(await confirm(ctx, record.id, at(MINUTE)), { code: "proposal_not_pending", kind: "conflict" });
    assert.equal(ctx.host.calls.length, 0);
  });
});

// ---------- reject, public view and history note ----------

describe("rejectProposal, publicProposal and proposalHistoryNote", () => {
  test("reject moves proposed to rejected once; an expired one is not pending", async () => {
    const ctx = await setup();
    const record = await propose(ctx, "pinar.create_batch", { label: "Release 3" });
    const rejected = await rejectProposal({ id: record.id, now: () => at(MINUTE), store: ctx.store });
    assert.ok(rejected.kind === "ok");
    assert.equal(rejected.proposal.status, "rejected");
    assert.deepEqual(await rejectProposal({ id: record.id, now: () => at(MINUTE), store: ctx.store }), { code: "proposal_not_pending", kind: "conflict" });
    const late = await propose(ctx, "pinar.create_batch", { label: "Release 4" });
    assert.deepEqual(await rejectProposal({ id: late.id, now: () => at(ASSISTANT_PROPOSAL_TTL_MS), store: ctx.store }), { code: "proposal_not_pending", kind: "conflict" });
    assert.equal((await ctx.store.getProposal(late.id))?.status, "expired");
    assert.deepEqual(await rejectProposal({ id: newAssistantProposalId(), now: () => at(MINUTE), store: ctx.store }), { kind: "not_found" });
    assert.equal(ctx.host.calls.length, 0);
  });

  test("publicProposal never carries args, fingerprint, undo or result, and reads a past-due proposal as expired", async () => {
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.create_project", { name: "Mobile app" });
    const view = publicProposal(proposal, at(2 * MINUTE));
    assert.deepEqual(Object.keys(view).sort(), [
      "createdAt", "display", "errorCode", "executedAt", "expiresAt", "id", "messageId", "risk", "status", "threadId", "tool", "undoExpiresAt",
    ]);
    assert.ok(!JSON.stringify(view).includes(createdIdOf(proposal)), "the created id stays server-side");
    const pending = await propose(ctx, "pinar.create_batch", { label: "Release 3" });
    assert.equal(publicProposal(pending, at(ASSISTANT_PROPOSAL_TTL_MS - 1)).status, "proposed");
    assert.equal(publicProposal(pending, at(ASSISTANT_PROPOSAL_TTL_MS)).status, "expired");
  });

  test("proposalHistoryNote is one line with the status and the summary", async () => {
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: fx("session-2") });
    assert.equal(proposalHistoryNote(proposal, at(2 * MINUTE)), '[proposal executed: Move session "Payment form" to "Onboarding"]');
    const pending = await propose(ctx, "pinar.create_batch", { label: "<b>" });
    assert.equal(proposalHistoryNote(pending, at(MINUTE)), '[proposal proposed: Create batch "&lt;b&gt;"]');
    assert.equal(proposalHistoryNote(pending, at(ASSISTANT_PROPOSAL_TTL_MS)), '[proposal expired: Create batch "&lt;b&gt;"]');
  });
});

// ---------- undo ----------

interface UndoCase {
  args: Record<string, unknown>;
  /** A change after the execution that the undo must detect. */
  disturb: (world: FixtureWorld, proposal: AssistantProposalRecord) => void;
  tool: string;
}

const rename = <T extends { id: string }>(list: T[], id: string, apply: (item: T) => void) => apply(list.find((item) => item.id === id)!);

const UNDO_CASES: UndoCase[] = [
  { args: { body: "Please recheck", pinId: fx("pin-1"), sessionId: fx("session-1") }, disturb: (world, p) => rename(world.comments, createdIdOf(p), (item) => (item.body = "edited")), tool: "pinar.add_pin_comment" },
  { args: { label: "Release 3" }, disturb: (world, p) => rename(world.batches, createdIdOf(p), (item) => (item.label = "edited")), tool: "pinar.create_batch" },
  { args: { name: "Billing", projectId: fx("project-1") }, disturb: (world, p) => rename(world.collections, createdIdOf(p), (item) => (item.name = "edited")), tool: "pinar.create_collection" },
  { args: { comment: "Wrong total", sessionId: fx("session-2") }, disturb: (world, p) => rename(world.pins, createdIdOf(p), (item) => (item.comment = "edited")), tool: "pinar.create_pin" },
  { args: { name: "Mobile app" }, disturb: (world, p) => rename(world.projects, createdIdOf(p), (item) => (item.name = "edited")), tool: "pinar.create_project" },
  { args: { collectionId: fx("col-b"), page: { title: "Pricing", url: "https://example.com/pricing" } }, disturb: (world, p) => rename(world.sessions, createdIdOf(p), (item) => (item.title = "edited")), tool: "pinar.create_session" },
  { args: { body: "Looks fine now", commentId: fx("comment-1"), pinId: fx("pin-1"), sessionId: fx("session-1") }, disturb: (world) => rename(world.comments, fx("comment-1"), (item) => (item.body = "edited")), tool: "pinar.edit_pin_comment" },
  { args: { collectionId: fx("col-b"), sessionId: fx("session-2") }, disturb: (world) => world.sessions.push({ batchId: null, collectionId: fx("col-b"), id: fx("session-9"), title: "Late" }), tool: "pinar.move_session" },
  { args: { collectionId: fx("col-b"), sessionIds: [fx("session-1"), fx("session-3")] }, disturb: (world) => world.sessions.push({ batchId: null, collectionId: fx("col-a"), id: fx("session-9"), title: "Late" }), tool: "pinar.move_sessions" },
  { args: { items: [{ id: fx("col-b"), parentId: null }, { id: fx("col-a"), parentId: null }, { id: INBOX_ID, parentId: null }], projectId: fx("project-1") }, disturb: (world) => world.collections.push({ id: fx("col-9"), name: "Late", parentId: null, projectId: fx("project-1") }), tool: "pinar.reorder_collections" },
  { args: { ids: [fx("project-2"), fx("project-1")] }, disturb: (world) => world.projects.push({ id: fx("project-9"), name: "Late" }), tool: "pinar.reorder_projects" },
  { args: { collectionId: fx("col-a"), ids: [fx("session-3"), fx("session-1"), fx("session-2")] }, disturb: (world) => world.sessions.push({ batchId: null, collectionId: fx("col-a"), id: fx("session-9"), title: "Late" }), tool: "pinar.reorder_sessions" },
  { args: { batchId: fx("batch-1"), label: "Sprint 13" }, disturb: (world) => rename(world.batches, fx("batch-1"), (item) => (item.label = "edited")), tool: "pinar.rename_batch" },
  { args: { collectionId: fx("col-b"), name: "First run" }, disturb: (world) => rename(world.collections, fx("col-b"), (item) => (item.name = "edited")), tool: "pinar.rename_collection" },
  { args: { name: "Website", projectId: fx("project-2") }, disturb: (world) => rename(world.projects, fx("project-2"), (item) => (item.name = "edited")), tool: "pinar.rename_project" },
  { args: { captureDestination: { collectionId: fx("col-b"), projectId: fx("project-1") }, language: "pt" }, disturb: (world) => (world.preferences.language = "fr"), tool: "pinar.update_preferences" },
];

describe("undoProposal", () => {
  test("the undo cases cover every reversible action", () => {
    const reversible = PREP_CASES.filter((item) => item.risk === "reversible").map((item) => item.tool).sort();
    // 15 before pinar.update_preferences joined the proposals.
    assert.equal(reversible.length, 16);
    assert.deepEqual(UNDO_CASES.map((item) => item.tool).sort(), reversible);
  });

  for (const item of UNDO_CASES) {
    test(`${item.tool}: execute then undo restores the previous state`, async () => {
      const ctx = await setup();
      const before = worldView(ctx.world);
      const proposal = await executed(ctx, item.tool, item.args);
      assert.notDeepEqual(worldView(ctx.world), before, "the execution must change the world");
      const result = await undo(ctx, proposal.id, at(2 * MINUTE));
      assert.ok(result.kind === "ok", JSON.stringify(result));
      assert.equal(result.proposal.status, "undone");
      assert.deepEqual(worldView(ctx.world), before);
    });

    test(`${item.tool}: a change after the execution is undo_stale and the host is not called`, async () => {
      const ctx = await setup();
      const proposal = await executed(ctx, item.tool, item.args);
      item.disturb(ctx.world, proposal);
      const calls = ctx.host.calls.length;
      assert.deepEqual(await undo(ctx, proposal.id, at(2 * MINUTE)), { code: "undo_stale", kind: "conflict" });
      assert.equal(ctx.host.calls.length, calls, "a stale undo must never reach the host");
      const stored = await ctx.store.getProposal(proposal.id);
      assert.equal(stored?.status, "executed");
      assert.equal(stored?.errorCode, "undo_stale");
      assert.equal(stored?.undoExpiresAt, null);
      assert.deepEqual(await undo(ctx, proposal.id, at(2 * MINUTE)), { code: "undo_unavailable", kind: "conflict" });
    });
  }

  const contentCases: Array<{ add: (world: FixtureWorld, id: string) => void; args: Record<string, unknown>; tool: string }> = [
    { add: (world, id) => world.collections.push({ id: fx("col-9"), name: "Inside", parentId: null, projectId: id }), args: { name: "Mobile app" }, tool: "pinar.create_project" },
    { add: (world, id) => world.sessions.push({ batchId: null, collectionId: id, id: fx("session-9"), title: "Inside" }), args: { name: "Billing", projectId: fx("project-1") }, tool: "pinar.create_collection" },
    { add: (world, id) => world.pins.push({ comment: "Inside", id: fx("pin-9"), number: 1, sessionId: id }), args: { page: { title: "Pricing", url: "https://x" } }, tool: "pinar.create_session" },
    // Review P1: deleting the created pin would delete this conversation comment.
    { add: (world, id) => world.comments.push({ body: "Someone else's reply", id: fx("comment-9"), pinId: id, sessionId: fx("session-2") }), args: { comment: "Wrong total", sessionId: fx("session-2") }, tool: "pinar.create_pin" },
    // Review P2: deleting the created batch would unlink this session.
    { add: (world, id) => (world.sessions.find((item) => item.id === fx("session-4"))!.batchId = id), args: { label: "Release 3" }, tool: "pinar.create_batch" },
  ];
  for (const item of contentCases) {
    test(`${item.tool}: a creation that gained content is undo_stale and is not deleted`, async () => {
      const ctx = await setup();
      const proposal = await executed(ctx, item.tool, item.args);
      const id = createdIdOf(proposal);
      item.add(ctx.world, id);
      const calls = ctx.host.calls.length;
      assert.deepEqual(await undo(ctx, proposal.id, at(2 * MINUTE)), { code: "undo_stale", kind: "conflict" });
      assert.equal(ctx.host.calls.length, calls);
      assert.ok(JSON.stringify(worldView(ctx.world)).includes(id), "the created entity must survive");
      const content = JSON.stringify(worldView(ctx.world));
      if (item.tool === "pinar.create_pin") assert.ok(content.includes("Someone else's reply"), "the comment must survive");
      if (item.tool === "pinar.create_batch") assert.equal(ctx.world.sessions.find((session) => session.id === fx("session-4"))?.batchId, id, "the session stays linked");
    });
  }

  test("an orphaned undoing (older than the stale limit) reads as executed / undo_failed with no undo offered", async () => {
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    // A crash right after claiming the undo: the record stays `undoing`.
    const claimedAt = at(2 * MINUTE);
    const undoing = await ctx.store.transitionProposal({ from: ["executed"], id: proposal.id, now: claimedAt.toISOString(), requireBefore: "undoExpiresAt", to: "undoing" });
    assert.ok(undoing && undoing.undoExpiresAt !== null);
    const fresh = publicProposal(undoing, new Date(claimedAt.getTime() + ASSISTANT_EXECUTING_STALE_MS));
    assert.equal(fresh.status, "undoing");
    assert.equal(fresh.undoExpiresAt, undoing.undoExpiresAt);
    const staleAt = new Date(claimedAt.getTime() + ASSISTANT_EXECUTING_STALE_MS + 1);
    const stale = publicProposal(undoing, staleAt);
    assert.equal(stale.status, "executed");
    assert.equal(stale.errorCode, "undo_failed");
    assert.equal(stale.undoExpiresAt, null, "no undo is offered again");
    assert.equal(proposalHistoryNote(undoing, staleAt), '[proposal executed (undo_failed): Rename batch "Sprint 12" to "Sprint 13"]');
    const calls = ctx.host.calls.length;
    assert.deepEqual(await undo(ctx, proposal.id, new Date(claimedAt.getTime() + MINUTE)), { code: "proposal_in_progress", kind: "conflict" });
    assert.deepEqual(await undo(ctx, proposal.id, staleAt), { code: "undo_unavailable", kind: "conflict" });
    assert.equal(ctx.host.calls.length, calls, "an orphaned undo never runs again");
  });

  for (const item of PREP_CASES.filter((entry) => entry.risk !== "reversible")) {
    test(`${item.tool} (${item.risk}): executed without an undo plan, undo is undo_unavailable`, async () => {
      const ctx = await setup();
      const proposal = await executed(ctx, item.tool, item.args);
      assert.equal(proposal.undo, null);
      assert.equal(proposal.undoExpiresAt, null);
      const calls = ctx.host.calls.length;
      assert.deepEqual(await undo(ctx, proposal.id, at(2 * MINUTE)), { code: "undo_unavailable", kind: "conflict" });
      assert.equal(ctx.host.calls.length, calls);
    });
  }

  test("outside the window the undo is undo_unavailable; just inside it runs", async () => {
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    const calls = ctx.host.calls.length;
    assert.deepEqual(await undo(ctx, proposal.id, at(MINUTE + ASSISTANT_UNDO_WINDOW_MS)), { code: "undo_unavailable", kind: "conflict" });
    assert.equal(ctx.host.calls.length, calls);
    const inside = await undo(ctx, proposal.id, at(MINUTE + ASSISTANT_UNDO_WINDOW_MS - 1));
    assert.ok(inside.kind === "ok" && inside.proposal.status === "undone");
  });

  test("a failing undo call leaves executed with undo_failed", async () => {
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    ctx.host.failOn = () => new McpToolError("Batch not found");
    const result = await undo(ctx, proposal.id, at(2 * MINUTE));
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executed");
    assert.equal(result.proposal.errorCode, "undo_failed");
    assert.equal(result.proposal.undoExpiresAt, null);
  });

  test("undo of a proposal still pending, in progress, undone or missing", async () => {
    const ctx = await setup();
    const pending = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    assert.deepEqual(await undo(ctx, pending.id, at(MINUTE)), { code: "undo_unavailable", kind: "conflict" });
    await ctx.store.transitionProposal({ from: ["proposed"], id: pending.id, now: at(MINUTE).toISOString(), to: "executing" });
    assert.deepEqual(await undo(ctx, pending.id, at(MINUTE)), { code: "proposal_in_progress", kind: "conflict" });
    const done = await executed(ctx, "pinar.rename_project", { name: "Website", projectId: fx("project-2") });
    assert.ok((await undo(ctx, done.id, at(2 * MINUTE))).kind === "ok");
    assert.deepEqual(await undo(ctx, done.id, at(2 * MINUTE)), { code: "undo_unavailable", kind: "conflict" });
    assert.deepEqual(await undo(ctx, newAssistantProposalId(), at(MINUTE)), { kind: "not_found" });
  });
});

// ---------- preferences ----------

describe("pinar.update_preferences", () => {
  const prepare = (ctx: Context, args: Record<string, unknown>) => prepareProposal({ args, reader: ctx.reader, tool: "pinar.update_preferences" });

  test("a destination change shows the collections' names, never their ids, and a cleared one the server default", async () => {
    // ARRANGE
    const ctx = await setup();

    // ACT
    const moved = await prepare(ctx, { captureDestination: { collectionId: fx("col-b"), projectId: fx("project-1") } });
    const cleared = await prepare(ctx, { captureDestination: null, componentTarget: "html" });

    // ASSERT
    assert.ok(moved.ok && cleared.ok);
    assert.deepEqual(moved.prepared.display, { action: "update_preferences", params: { "captureDestination.from": "Checkout", "captureDestination.to": "Onboarding", count: 1 } });
    assert.equal(moved.prepared.summary, 'Change 1 preference: capture destination from "Checkout" to "Onboarding"');
    assert.deepEqual(cleared.prepared.display.params, { "captureDestination.from": "Checkout", "captureDestination.to": "", "componentTarget.from": "", "componentTarget.to": "html", count: 2 });
    assert.equal(cleared.prepared.summary, 'Change 2 preferences: capture destination from "Checkout" to the server default; component target from the default to html');
    for (const prepared of [moved.prepared, cleared.prepared]) {
      assert.ok(!JSON.stringify(prepared.display).includes(FIXTURE_ID_PREFIX), "no id in the params");
      assert.ok(!prepared.summary.includes(FIXTURE_ID_PREFIX), "no id in the summary");
    }
  });

  const refusals: Array<{ args: Record<string, unknown>; problem: string; why: string }> = [
    { args: { sensitiveQueryKeys: "token" }, problem: "Unknown preference", why: "sensitiveQueryKeys is never accepted" },
    { args: { language: "pt", theme: "dark" }, problem: "Unknown preference", why: "a key outside the whitelist" },
    { args: { language: "xx" }, problem: "Preference value is invalid", why: "an unsupported language" },
    { args: { handoffMode: " full " }, problem: "Preference value is invalid", why: "a padded value the handler refuses" },
    { args: { includeViewer: "maybe" }, problem: "Preference value is invalid", why: "a switch that is not a boolean" },
    { args: { captureDestination: { collectionId: fx("col-a") } }, problem: "captureDestination is invalid", why: "a destination without its project" },
    { args: {}, problem: "At least one preference is required", why: "an empty patch" },
    { args: { captureDestination: { collectionId: fx("col-c"), projectId: fx("project-1") } }, problem: "collection not found", why: "a collection of another project" },
    { args: { captureDestination: { collectionId: fx("missing"), projectId: fx("project-1") } }, problem: "collection not found", why: "a missing collection" },
    { args: { includeScreenshot: true, language: "en" }, problem: "the preferences already have these values", why: "a patch that changes nothing" },
  ];
  for (const item of refusals) {
    test(`refused at preparation: ${item.why}`, async () => {
      // ARRANGE
      const ctx = await setup();

      // ACT
      const prepared = await prepare(ctx, item.args);

      // ASSERT
      assert.deepEqual(prepared, { ok: false, problems: [item.problem] });
    });
  }

  test("a reader without preferences (the local one) refuses the proposal", async () => {
    // ARRANGE
    const ctx = await setup();
    const reader: AssistantStateReader = { ...ctx.reader, preferences: async () => null };

    // ACT
    const prepared = await prepareProposal({ args: { language: "pt" }, reader, tool: "pinar.update_preferences" });

    // ASSERT
    assert.deepEqual(prepared, { ok: false, problems: ["preferences are not available"] });
  });

  test("a partly unchanged patch lists only the changed keys, and its undo restores only those", async () => {
    // ARRANGE
    const ctx = await setup();
    const before = { ...ctx.world.preferences };

    // ACT
    const proposal = await executed(ctx, "pinar.update_preferences", { includeViewer: "0", language: "en" });

    // ASSERT
    assert.deepEqual(proposal.display.params, { count: 1, "includeViewer.from": "on", "includeViewer.to": "off" });
    assert.deepEqual(proposal.undo?.calls, [{ args: { includeViewer: true }, tool: "pinar.update_preferences" }]);
    assert.equal(ctx.world.preferences.includeViewer, false);
    // A key the patch does not change is not the undo's business: changed
    // elsewhere, it neither blocks the undo nor goes back.
    ctx.world.preferences.handoffMode = "full";
    const undone = await undo(ctx, proposal.id, at(2 * MINUTE));
    assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
    assert.deepEqual(ctx.world.preferences, { ...before, handoffMode: "full" });
  });

  test("a patched key that changes before the confirmation, even one the patch leaves as it is, is proposal_stale", async () => {
    // ARRANGE
    const ctx = await setup();
    const record = await propose(ctx, "pinar.update_preferences", { includeViewer: false, language: "en" });
    ctx.world.preferences.language = "fr";

    // ACT
    const result = await confirm(ctx, record.id, at(MINUTE));

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "failed");
    assert.equal(result.proposal.errorCode, "proposal_stale");
    assert.equal(ctx.host.calls.length, 0);
  });
});

// ---------- the batch ----------

describe("pinar.move_sessions", () => {
  test("3 sessions with 1 failure: executed with { failed: 1, moved: 2 }; undo returns only the 2", async () => {
    const ctx = await setup();
    const before = worldView(ctx.world);
    ctx.host.failOn = (name, args) => (name === "pinar.move_session" && args.sessionId === fx("session-2") ? new McpToolError("Session locked") : null);
    const sessionIds = [fx("session-1"), fx("session-2"), fx("session-3")];
    const record = await propose(ctx, "pinar.move_sessions", { collectionId: fx("col-b"), sessionIds });
    const result = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executed");
    assert.deepEqual(batchCounts(result.proposal.result), { failed: 1, moved: 2 });
    assert.deepEqual(
      ctx.host.calls.map((call) => [call.name, call.args.sessionId]),
      sessionIds.map((id) => ["pinar.move_session", id]),
      "item by item, in order, continuing after the failure",
    );
    const movedBack = result.proposal.undo?.calls.filter((call) => call.tool === "pinar.move_session").map((call) => call.args.sessionId);
    assert.deepEqual(movedBack, [fx("session-1"), fx("session-3")]);
    assert.equal(ctx.world.sessions.find((item) => item.id === fx("session-2"))?.collectionId, fx("col-a"), "the failed session never moved");

    ctx.host.failOn = undefined;
    const calls = ctx.host.calls.length;
    const undone = await undo(ctx, record.id, at(2 * MINUTE));
    assert.ok(undone.kind === "ok" && undone.proposal.status === "undone");
    assert.ok(!ctx.host.calls.slice(calls).some((call) => call.name === "pinar.move_session" && call.args.sessionId === fx("session-2")));
    assert.deepEqual(worldView(ctx.world), before);
  });

  test("nothing moved is a failed proposal with proposal_failed", async () => {
    const ctx = await setup();
    ctx.host.failOn = () => new McpToolError("Session locked");
    const record = await propose(ctx, "pinar.move_sessions", { collectionId: fx("col-b"), sessionIds: [fx("session-1"), fx("session-3")] });
    const result = await confirm(ctx, record.id, at(MINUTE));
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "failed");
    assert.equal(result.proposal.errorCode, "proposal_failed");
    assert.equal(ctx.host.calls.length, 2);
  });
});

// ---------- undo plans within the MCP list ceiling (decision A13) ----------

describe("undo plans within the MCP list ceiling", () => {
  const orderOf = (world: FixtureWorld, collectionId: string) =>
    world.sessions.filter((session) => session.collectionId === collectionId).map((session) => session.id);
  const reorderTargets = (proposal: AssistantProposalRecord) =>
    proposal.undo!.calls.filter((call) => call.tool === "pinar.reorder_sessions").map((call) => call.args.collectionId);

  test("the ceiling is the 100 of the Cloud MCP list arguments", () => {
    assert.equal(MCP_MAX_LIST_SIZE, 100);
  });

  test("move_session out of a 130-session collection: no reorder of that collection; undo returns it and ends undone", async () => {
    const ctx = await setup();
    const big = addSessions(ctx.world, fx("col-c"), 130, "big");
    const before = orderOf(ctx.world, fx("col-c"));
    const proposal = await executed(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: big[4] });
    assert.deepEqual(proposal.undo!.calls, [
      { args: { collectionId: fx("col-c"), sessionId: big[4] }, tool: "pinar.move_session" },
      { args: { collectionId: fx("col-b"), ids: [fx("session-4")] }, tool: "pinar.reorder_sessions" },
    ], "the 130-session source keeps the move back and loses only its reorder");
    const result = await undo(ctx, proposal.id, at(2 * MINUTE));
    assert.ok(result.kind === "ok", JSON.stringify(result));
    assert.equal(result.proposal.status, "undone");
    assert.equal(result.proposal.errorCode, null);
    assert.equal(ctx.world.sessions.find((session) => session.id === big[4])?.collectionId, fx("col-c"), "back in its collection");
    assert.deepEqual(orderOf(ctx.world, fx("col-c")), [...before.filter((id) => id !== big[4]), big[4]], "same members; the order may change");
    assert.deepEqual(orderOf(ctx.world, fx("col-b")), [fx("session-4")]);
  });

  test("a source of exactly 100 sessions keeps its reorder and gets the exact order back", async () => {
    const ctx = await setup();
    const full = addSessions(ctx.world, fx("col-c"), MCP_MAX_LIST_SIZE, "full");
    const proposal = await executed(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: full[4] });
    assert.deepEqual(reorderTargets(proposal), [fx("col-c"), fx("col-b")]);
    const result = await undo(ctx, proposal.id, at(2 * MINUTE));
    assert.ok(result.kind === "ok" && result.proposal.status === "undone", JSON.stringify(result));
    assert.deepEqual(orderOf(ctx.world, fx("col-c")), full, "the exact order is back");
  });

  test("move_sessions with one source above the ceiling and one below: only the one above loses its reorder", async () => {
    const ctx = await setup();
    const big = addSessions(ctx.world, fx("col-c"), 130, "big");
    const bigBefore = orderOf(ctx.world, fx("col-c"));
    const proposal = await executed(ctx, "pinar.move_sessions", { collectionId: fx("col-b"), sessionIds: [big[0], fx("session-2")] });
    assert.deepEqual(reorderTargets(proposal), [fx("col-a"), fx("col-b")]);
    assert.deepEqual(
      proposal.undo!.calls.filter((call) => call.tool === "pinar.move_session").map((call) => [call.args.sessionId, call.args.collectionId]),
      [[big[0], fx("col-c")], [fx("session-2"), fx("col-a")]],
    );
    const result = await undo(ctx, proposal.id, at(2 * MINUTE));
    assert.ok(result.kind === "ok" && result.proposal.status === "undone", JSON.stringify(result));
    assert.deepEqual(orderOf(ctx.world, fx("col-a")), [fx("session-1"), fx("session-2"), fx("session-3")], "the small source gets its exact order");
    assert.deepEqual([...orderOf(ctx.world, fx("col-c"))].sort(), [...bigBefore].sort(), "the big source gets its members back");
    assert.deepEqual(orderOf(ctx.world, fx("col-b")), [fx("session-4")]);
  });

  test("the postFingerprint covers what the plan restores: order changes in the big source do not block undo, the target does", async () => {
    // The 130-session source's order is not restored, so it is not guarded.
    const free = await setup();
    const big = addSessions(free.world, fx("col-c"), 130, "big");
    const moved = await executed(free, "pinar.move_session", { collectionId: fx("col-b"), sessionId: big[0] });
    const remaining = free.world.sessions.filter((session) => session.collectionId === fx("col-c")).reverse();
    free.world.sessions = [...free.world.sessions.filter((session) => session.collectionId !== fx("col-c")), ...remaining];
    const result = await undo(free, moved.id, at(2 * MINUTE));
    assert.ok(result.kind === "ok" && result.proposal.status === "undone", JSON.stringify(result));
    // Control: the target collection's order is restored, so a change there is undo_stale.
    const guarded = await setup();
    const bigToo = addSessions(guarded.world, fx("col-c"), 130, "big");
    const movedToo = await executed(guarded, "pinar.move_session", { collectionId: fx("col-b"), sessionId: bigToo[0] });
    guarded.world.sessions.push({ batchId: null, collectionId: fx("col-b"), id: fx("session-9"), title: "Late" });
    const calls = guarded.host.calls.length;
    assert.deepEqual(await undo(guarded, movedToo.id, at(2 * MINUTE)), { code: "undo_stale", kind: "conflict" });
    assert.equal(guarded.host.calls.length, calls);
  });

  test("a reorder whose previous list is above the ceiling has no undo plan; at the ceiling it has one", async () => {
    const ctx = await setup();
    const big = addSessions(ctx.world, fx("col-c"), 130, "big");
    const sessions = await prepareProposal({ args: { collectionId: fx("col-c"), ids: [...big].reverse() }, reader: ctx.reader, tool: "pinar.reorder_sessions" });
    assert.ok(sessions.ok);
    assert.equal(sessions.prepared.undoCalls({ ok: true }), null);

    for (let index = ctx.world.projects.length; index < MCP_MAX_LIST_SIZE + 1; index += 1) {
      ctx.world.projects.push({ id: fx(`project-extra-${index}`), name: `Extra ${index}` });
    }
    const projects = await prepareProposal({ args: { ids: ctx.world.projects.map((project) => project.id).reverse() }, reader: ctx.reader, tool: "pinar.reorder_projects" });
    assert.ok(projects.ok);
    assert.equal(projects.prepared.undoCalls({ ok: true }), null);

    for (let index = 0; index < MCP_MAX_LIST_SIZE + 1; index += 1) {
      ctx.world.collections.push({ id: fx(`col-extra-${index}`), name: `Extra ${index}`, parentId: null, projectId: fx("project-2") });
    }
    const placements = (await ctx.reader.collectionPlacements(fx("project-2")))!;
    assert.equal(placements.length, MCP_MAX_LIST_SIZE + 2);
    const collections = await prepareProposal({ args: { items: [...placements].reverse(), projectId: fx("project-2") }, reader: ctx.reader, tool: "pinar.reorder_collections" });
    assert.ok(collections.ok);
    assert.equal(collections.prepared.undoCalls({ ok: true }), null);

    // Control: a previous list of exactly the ceiling keeps its reorder.
    const exact = await setup();
    const full = addSessions(exact.world, fx("col-c"), MCP_MAX_LIST_SIZE, "full");
    const atCeiling = await prepareProposal({ args: { collectionId: fx("col-c"), ids: [...full].reverse() }, reader: exact.reader, tool: "pinar.reorder_sessions" });
    assert.ok(atCeiling.ok);
    assert.deepEqual(atCeiling.prepared.undoCalls({ ok: true }), [
      { args: { collectionId: fx("col-c"), ids: full }, tool: "pinar.reorder_sessions" },
    ]);
  });
});

// ---------- receipts and recovery (#161) ----------

// The store with its final writes failing: every transition to `to` throws,
// as a transient D1/libSQL error or a process that died before the write.
// `times` limits how many of them fail.
function failingTransitions(store: AssistantStore, to: AssistantProposalStatus, times = Number.POSITIVE_INFINITY): AssistantStore {
  let failures = 0;
  return {
    ...store,
    async transitionProposal(input) {
      if (input.to === to && failures < times) {
        failures += 1;
        throw new Error("injected final write failure");
      }
      return store.transitionProposal(input);
    },
  };
}

const STALE = MINUTE + ASSISTANT_EXECUTING_STALE_MS + 1;

describe("receipts and recovery", () => {
  test("a final write lost once after a creation: the receipt settles it executed with the created id and its undo plan", async () => {
    // ARRANGE
    const ctx = await setup();
    const record = await propose(ctx, "pinar.create_project", { name: "Mobile app" });
    const store = failingTransitions(ctx.store, "executed", 1);

    // ACT
    const result = await confirmProposal({ host: ctx.host, id: record.id, now: () => at(MINUTE), reader: ctx.reader, store });

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executed");
    assert.equal(result.proposal.errorCode, null);
    const created = ctx.world.projects.find((project) => project.name === "Mobile app");
    assert.ok(created, "the effect happened");
    assert.deepEqual(result.proposal.result, { id: created.id });
    assert.deepEqual(result.proposal.undo?.calls, [{ args: { projectId: created.id }, tool: "pinar.delete_project" }]);
    assert.equal(result.proposal.undoExpiresAt, at(MINUTE + ASSISTANT_UNDO_WINDOW_MS).toISOString());
    const receipts = await ctx.store.listProposalReceipts(record.id, "execute");
    assert.deepEqual(receipts.map((receipt) => receipt.item), [""]);
    assert.ok((await undo(ctx, record.id, at(2 * MINUTE))).kind === "ok");
    assert.equal(ctx.world.projects.some((project) => project.id === created.id), false, "the recovered undo plan works");
  });

  test("a process that dies after the effect leaves executing; past the stale limit its receipt resolves it to executed and the undo works", async () => {
    // ARRANGE
    const ctx = await setup();
    const before = worldView(ctx.world);
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    const dead = failingTransitions(failingTransitions(ctx.store, "executed"), "failed");
    await assert.rejects(confirmProposal({ host: ctx.host, id: record.id, now: () => at(MINUTE), reader: ctx.reader, store: dead }));
    assert.equal(ctx.world.batches.find((batch) => batch.id === fx("batch-1"))?.label, "Sprint 13", "the effect happened");
    const stuck = await ctx.store.getProposal(record.id);
    assert.ok(stuck);
    assert.equal(stuck.status, "executing");

    // ACT
    const [recovered] = await recoverProposals({ now: at(STALE), reader: ctx.reader, records: [stuck], store: ctx.store });

    // ASSERT
    assert.equal(recovered.status, "executed");
    assert.equal(publicProposal(recovered, at(STALE)).errorCode, null, "never failed / proposal_unknown_outcome");
    assert.deepEqual(recovered.result, { ok: true });
    assert.deepEqual(recovered.undo?.calls, [{ args: { batchId: fx("batch-1"), label: "Sprint 12" }, tool: "pinar.rename_batch" }]);
    const undone = await undo(ctx, record.id, at(STALE));
    assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
    assert.deepEqual(worldView(ctx.world), before);
  });

  test("a confirm past the stale limit recovers the stuck proposal instead of reporting it not pending", async () => {
    // ARRANGE
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_collection", { collectionId: fx("col-a"), name: "Payments" });
    const dead = failingTransitions(failingTransitions(ctx.store, "executed"), "failed");
    await assert.rejects(confirmProposal({ host: ctx.host, id: record.id, now: () => at(MINUTE), reader: ctx.reader, store: dead }));

    // ACT
    const again = await confirm(ctx, record.id, at(STALE));

    // ASSERT
    assert.ok(again.kind === "ok" && again.proposal.status === "executed", JSON.stringify(again));
    assert.equal(ctx.host.calls.length, 1, "recovery never re-executes");
  });

  test("an interrupted move_sessions leaves one receipt per moved session; recovery records exactly what moved", async () => {
    // ARRANGE: the third move fails and the process is gone from then on
    // (later moves and every final write fail).
    const ctx = await setup();
    const before = worldView(ctx.world);
    const sessionIds = [fx("session-1"), fx("session-2"), fx("session-3"), fx("session-4")];
    const record = await propose(ctx, "pinar.move_sessions", { collectionId: INBOX_ID, sessionIds });
    let dead = false;
    ctx.host.failOn = (_name, args) => {
      if (args.sessionId === fx("session-3")) dead = true;
      return dead ? new Error("worker gone") : null;
    };
    const store = failingTransitions(failingTransitions(ctx.store, "executed"), "failed");
    await assert.rejects(confirmProposal({ host: ctx.host, id: record.id, now: () => at(MINUTE), reader: ctx.reader, store }));
    ctx.host.failOn = undefined;
    const stuck = await ctx.store.getProposal(record.id);
    assert.ok(stuck);

    // ACT
    const recovered = await recoverProposal({ now: at(STALE), reader: ctx.reader, record: stuck, store: ctx.store });

    // ASSERT
    const receipts = await ctx.store.listProposalReceipts(record.id, "execute");
    assert.deepEqual(receipts.map((receipt) => receipt.item).sort(), [fx("session-1"), fx("session-2")]);
    assert.equal(recovered.status, "executed");
    assert.deepEqual(batchCounts(recovered.result), { failed: 2, moved: 2 });
    // Each move's receipt holds its own inverse: the undo returns exactly the two that moved.
    assert.deepEqual(
      recovered.undo?.calls.filter((call) => call.tool === "pinar.move_session").map((call) => call.args.sessionId),
      [fx("session-1"), fx("session-2")],
    );
    const undone = await undo(ctx, record.id, at(STALE));
    assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
    assert.deepEqual(worldView(ctx.world), before);
  });

  test("the undo plan is recorded on the receipts before the final write and never read at recovery (review #161, P1)", async () => {
    // ARRANGE: the final write is lost, then the created project gains content.
    const ctx = await setup();
    const record = await propose(ctx, "pinar.create_project", { name: "Mobile app" });
    const dead = failingTransitions(failingTransitions(ctx.store, "executed"), "failed");
    await assert.rejects(confirmProposal({ host: ctx.host, id: record.id, now: () => at(MINUTE), reader: ctx.reader, store: dead }));
    const created = ctx.world.projects.find((project) => project.name === "Mobile app");
    assert.ok(created);
    ctx.world.collections.push({ id: fx("col-new-content"), name: "Added later", parentId: null, projectId: created.id });
    const stuck = await ctx.store.getProposal(record.id);
    assert.ok(stuck);

    // ACT
    const recovered = await recoverProposal({ now: at(STALE), reader: ctx.reader, record: stuck, store: ctx.store });

    // ASSERT
    assert.equal(recovered.status, "executed");
    assert.ok(recovered.undo);
    assert.deepEqual(await undo(ctx, record.id, at(STALE)), { code: "undo_stale", kind: "conflict" });
    assert.ok(ctx.world.projects.some((project) => project.id === created.id), "the project and its new collection survive");
  });

  test("a step whose lease a recovery took writes nothing more, and the late executor keeps the recovered record", async () => {
    // ARRANGE: the executor pauses inside its only call; meanwhile a recovery
    // takes the stale proposal over (here with a receipt already written).
    const ctx = await setup();
    const record = await propose(ctx, "pinar.move_sessions", { collectionId: fx("col-b"), sessionIds: [fx("session-1"), fx("session-2")] });
    let release = () => {};
    let paused = () => {};
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      paused = resolve;
    });
    const callTool = ctx.host.callTool;
    ctx.host.callTool = async (name, args) => {
      if (args.sessionId === fx("session-2")) {
        paused();
        await barrier;
      }
      return callTool(name, args);
    };
    const confirming = confirmProposal({ host: ctx.host, id: record.id, now: () => at(MINUTE), reader: ctx.reader, store: ctx.store });
    await reached;
    const stuck = await ctx.store.getProposal(record.id);
    assert.ok(stuck);

    // ACT
    const recovered = await recoverProposal({ now: at(STALE), reader: ctx.reader, record: stuck, store: ctx.store });
    release();
    const finished = await confirming;

    // ASSERT
    assert.equal(recovered.status, "executed");
    assert.notEqual(recovered.leaseId, stuck.leaseId, "the recovery took the lease over");
    assert.ok(finished.kind === "ok");
    assert.deepEqual(finished.proposal, await ctx.store.getProposal(record.id));
    assert.deepEqual(batchCounts(finished.proposal.result), { failed: 1, moved: 1 }, "the late executor never overwrites the recovered record");
    const receipts = await ctx.store.listProposalReceipts(record.id, "execute");
    assert.deepEqual(receipts.map((receipt) => receipt.item), [fx("session-1")], "its late receipt never lands");
  });

  test("a final write needs the step's lease, not only the status it claimed", async () => {
    // ARRANGE: while the step runs, another lease takes the proposal over in
    // the same status (the lease alone tells the two apart).
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    const callTool = ctx.host.callTool;
    ctx.host.callTool = async (name, args) => {
      const result = await callTool(name, args);
      await ctx.store.transitionProposal({ from: ["executing"], id: record.id, now: at(MINUTE).toISOString(), patch: { leaseId: "als_other" }, to: "executing" });
      return result;
    };

    // ACT
    const result = await confirm(ctx, record.id, at(MINUTE));

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executing");
    assert.equal(result.proposal.leaseId, "als_other");
  });

  test("a step past its deadline makes no more calls", async () => {
    // ARRANGE: the clock jumps past the deadline between the two moves.
    const ctx = await setup();
    const record = await propose(ctx, "pinar.move_sessions", { collectionId: fx("col-b"), sessionIds: [fx("session-1"), fx("session-3")] });
    let clock = at(MINUTE);
    const callTool = ctx.host.callTool;
    ctx.host.callTool = async (name, args) => {
      const result = await callTool(name, args);
      clock = at(MINUTE + ASSISTANT_STEP_DEADLINE_MS + 1);
      return result;
    };

    // ACT
    const result = await confirmProposal({ host: ctx.host, id: record.id, now: () => clock, reader: ctx.reader, store: ctx.store });

    // ASSERT
    assert.equal(ctx.host.calls.length, 1);
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executed");
    assert.deepEqual(batchCounts(result.proposal.result), { failed: 1, moved: 1 });
    assert.deepEqual(result.proposal.undo?.calls.filter((call) => call.tool === "pinar.move_session").map((call) => call.args.sessionId), [fx("session-1")]);
  });

  test("an undo whose final write is lost once: its receipts settle it undone", async () => {
    // ARRANGE
    const ctx = await setup();
    const before = worldView(ctx.world);
    const proposal = await executed(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: fx("session-2") });
    const store = failingTransitions(ctx.store, "undone", 1);

    // ACT
    const result = await undoProposal({ host: ctx.host, id: proposal.id, now: () => at(2 * MINUTE), reader: ctx.reader, store });

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "undone");
    assert.equal(result.proposal.errorCode, null);
    assert.deepEqual(worldView(ctx.world), before);
    const receipts = await ctx.store.listProposalReceipts(proposal.id, "undo");
    assert.deepEqual(receipts.map((receipt) => receipt.item), proposal.undo?.calls.map((_, index) => String(index)));
  });

  test("an undo whose process dies after its calls resolves to undone past the stale limit, not executed / undo_failed", async () => {
    // ARRANGE
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.rename_project", { name: "Website", projectId: fx("project-2") });
    const dead = failingTransitions(failingTransitions(ctx.store, "undone"), "executed");
    await assert.rejects(undoProposal({ host: ctx.host, id: proposal.id, now: () => at(2 * MINUTE), reader: ctx.reader, store: dead }));
    const stuck = await ctx.store.getProposal(proposal.id);
    assert.ok(stuck);
    assert.equal(stuck.status, "undoing");

    // ACT
    const recovered = await recoverProposal({ now: at(2 * MINUTE + ASSISTANT_EXECUTING_STALE_MS + 1), reader: ctx.reader, record: stuck, store: ctx.store });

    // ASSERT
    assert.equal(recovered.status, "undone");
    assert.equal(ctx.world.projects.find((project) => project.id === fx("project-2"))?.name, "Marketing site");
  });

  test("an undo that did not finish its calls stays executed / undo_failed", async () => {
    // ARRANGE
    const ctx = await setup();
    const proposal = await executed(ctx, "pinar.move_session", { collectionId: fx("col-b"), sessionId: fx("session-2") });
    ctx.host.failOn = (name) => (name === "pinar.reorder_sessions" ? new Error("worker gone") : null);

    // ACT
    const result = await undo(ctx, proposal.id, at(2 * MINUTE));

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executed");
    assert.equal(result.proposal.errorCode, "undo_failed");
  });

  test("a stuck executing proposal without receipts is recorded failed / proposal_unknown_outcome once its lease is taken", async () => {
    // ARRANGE
    const ctx = await setup();
    const record = await propose(ctx, "pinar.rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });
    const claimed = await ctx.store.transitionProposal({ from: ["proposed"], id: record.id, now: at(MINUTE).toISOString(), patch: { leaseId: "als_old" }, to: "executing" });
    assert.ok(claimed);

    // ACT
    const recovered = await recoverProposal({ now: at(STALE), reader: ctx.reader, record: claimed, store: ctx.store });

    // ASSERT
    assert.equal(recovered.status, "failed");
    assert.equal(recovered.errorCode, "proposal_unknown_outcome");
    assert.notEqual(recovered.leaseId, "als_old");
    assert.equal(ctx.host.calls.length, 0);
  });

  test("every reversible tool gets, with its effect, the undo plan read after it", async () => {
    // move_sessions has its own tests.
    for (const item of UNDO_CASES.filter((entry) => entry.tool !== "pinar.move_sessions")) {
      // ARRANGE
      const ctx = await setup();
      const record = await propose(ctx, item.tool, item.args);

      // ACT
      const result = await confirm(ctx, record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok" && result.proposal.status === "executed", item.tool);
      const receipts = await ctx.store.listProposalReceipts(record.id, "execute");
      assert.deepEqual(receipts.map((receipt) => receipt.undo), [result.proposal.undo], item.tool);
    }
  });

  test("create_pin and create_session without a collection record the values their handler decided, so their receipts hold the undo (review #161 r3)", async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["pinar.create_pin", { comment: "Wrong total", sessionId: fx("session-2") }],
      ["pinar.create_session", { page: { title: "Pricing", url: "https://example.com/pricing" } }],
    ];
    for (const [tool, args] of cases) {
      // ARRANGE
      const ctx = await setup();
      const record = await propose(ctx, tool, args);

      // ACT
      const result = await confirm(ctx, record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok" && result.proposal.undo, tool);
      assert.deepEqual((await ctx.store.listProposalReceipts(record.id, "execute")).map((receipt) => receipt.undo), [result.proposal.undo], tool);
    }
  });
});

// The private per-item proof is asserted by batch API/recovery tests. Keep
// existing count regression checks exact while allowing that typed addition.
function batchCounts(result: unknown): unknown {
  assert.ok(result && typeof result === "object" && !Array.isArray(result));
  const { batchOutcomes, ...counts } = result as Record<string, unknown>;
  if (batchOutcomes !== undefined) {
    assert.ok(batchOutcomes && typeof batchOutcomes === "object");
    for (const [key, status] of Object.entries(batchOutcomes)) {
      assert.match(key, /^[a-f0-9]{64}$/);
      assert.ok(["succeeded", "failed", "skipped", "unknown", "rolled_back"].includes(String(status)));
    }
  }
  return counts;
}
