import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, test } from "node:test";
import {
  cleanupAssistantThreads,
  cloudAssistantSettledAnswer,
  cloudAssistantStore,
  closeAbandonedAssistantTurns,
  resetCloudAssistantMemoryForTests,
  type AssistantD1Database,
  type AssistantD1Statement,
} from "./store-cloud";
import { ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED } from "./claims";
import { ASSISTANT_TURN_ABANDONED_AFTER_MS, newAssistantMessageId, newAssistantThreadId, type AssistantMessage, type AssistantProposalRecord, type AssistantStore } from "./store";

const NOW = "2026-10-01T00:00:00.000Z";

// SQLite-as-D1 model: batch() runs inside a transaction and rolls back on
// error, exactly as D1 does (same shim as cloud-mcp.test.ts).
function sqliteD1(db: Database): AssistantD1Database {
  const statement = (query: string) => {
    let params: unknown[] = [];
    const bound = {
      async all() {
        return { results: db.query(query).all(...params) as Record<string, unknown>[] };
      },
      bind(...values: unknown[]) {
        params = values.map((value) => (value === undefined ? null : value));
        return bound;
      },
      async first() {
        return (db.query(query).get(...params) as Record<string, unknown> | null) ?? null;
      },
      async run() {
        db.query(query).run(...params);
        const changes = db.query("SELECT changes() AS changes").get() as { changes: number };
        return { meta: { changes: changes.changes } };
      },
    };
    return bound;
  };
  // D1 runs one batch at a time, each in its own transaction.
  let queue: Promise<unknown> = Promise.resolve();
  const runBatch = async (statements: AssistantD1Statement[]) => {
    db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return {
    batch(statements) {
      const run = queue.then(() => runBatch(statements));
      queue = run.catch(() => {});
      return run;
    },
    prepare(query: string) {
      return statement(query);
    },
  };
}

function migratedDatabase(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../../../migrations/", import.meta.url);
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, directory), "utf8"));
  }
  return db;
}

/**
 * Records how statements execute: individual `run` calls outside a batch
 * versus statement runs inside `batch`, so a test can prove that cleanup
 * goes through a single atomic batch and never through sequential runs.
 */
function batchSpy(base: AssistantD1Database) {
  const events: string[] = [];
  let inBatch = 0;
  const wrap = (query: string, statement: AssistantD1Statement): AssistantD1Statement => ({
    all: () => statement.all(),
    first: () => statement.first(),
    run: () => {
      events.push(inBatch > 0 ? `batch-run ${query}` : `run ${query}`);
      return statement.run();
    },
    bind: (...values: unknown[]) => wrap(query, statement.bind(...values)),
  });
  const spy: AssistantD1Database = {
    prepare: (query: string) => wrap(query, base.prepare(query)),
    batch: async (statements: AssistantD1Statement[]) => {
      inBatch += 1;
      events.push(`batch(${statements.length})`);
      try {
        return await base.batch(statements);
      } finally {
        inBatch -= 1;
      }
    },
  };
  return { events, spy };
}

/**
 * Like the reviewer's probe: the first cleanup DELETE's execution triggers a
 * side effect (here, a failure standing in for a concurrent append). With a
 * sequential cleanup the first DELETE is already committed; with a single
 * batch the whole step rolls back.
 */
function faultingAfterFirstDelete(base: AssistantD1Database, state: { faulting: boolean }) {
  const failAfterMessagesDelete = (query: string, run: () => Promise<unknown>) => async () => {
    const result = await run();
    if (state.faulting && query.startsWith("DELETE FROM assistant_messages")) {
      throw new Error("fault between the cleanup deletes");
    }
    return result;
  };
  return {
    prepare: (query: string) => {
      const statement = base.prepare(query);
      const bound = statement.bind.bind(statement);
      return {
        all: () => statement.all(),
        first: () => statement.first(),
        run: failAfterMessagesDelete(query, () => statement.run()),
        bind: (...values: unknown[]) => {
          const boundStatement = bound(...values);
          return {
            all: () => boundStatement.all(),
            first: () => boundStatement.first(),
            run: failAfterMessagesDelete(query, () => boundStatement.run()),
            bind: () => boundStatement,
          };
        },
      };
    },
    batch: (statements: AssistantD1Statement[]) => base.batch(statements),
  } as AssistantD1Database;
}

function seedUser(db: Database, id: string, email: string) {
  db.query(
    "INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)",
  ).run(id, email, NOW, NOW);
}

const messageFor = (threadId: string): AssistantMessage => ({
  ask: null,
  createdAt: NOW,
  errorCode: null,
  id: newAssistantMessageId(),
  role: "user",
  status: "final",
  text: "Body",
  threadId,
});

/** The store interface cases shared by the D1 and memory branches. */
async function assertStoreInterface(store: AssistantStore) {
  const first = await store.createThread({ id: "ath_first", now: "2026-10-01T00:00:00.000Z", title: "First" });
  assert.deepEqual(first, { createdAt: "2026-10-01T00:00:00.000Z", id: "ath_first", title: "First", updatedAt: "2026-10-01T00:00:00.000Z" });
  await store.createThread({ id: "ath_second", now: "2026-10-02T00:00:00.000Z", title: "Second" });

  assert.equal(await store.getThread("ath_missing"), null);
  assert.deepEqual((await store.listThreads({ limit: 10, offset: 0 })).map((thread) => thread.id), ["ath_second", "ath_first"]);
  assert.deepEqual((await store.listThreads({ limit: 1, offset: 0 })).map((thread) => thread.id), ["ath_second"]);
  assert.deepEqual((await store.listThreads({ limit: 1, offset: 1 })).map((thread) => thread.id), ["ath_first"]);

  // Appending a message stamps the thread's updated_at and reorders the list.
  const userMessage: AssistantMessage = {
    ask: null,
    createdAt: "2026-10-03T00:00:00.000Z",
    errorCode: null,
    id: "amg_one",
    role: "user",
    status: "final",
    text: "One",
    threadId: "ath_first",
  };
  await store.appendMessage(userMessage);
  assert.equal((await store.getThread("ath_first"))?.updatedAt, "2026-10-03T00:00:00.000Z");
  assert.deepEqual((await store.listThreads({ limit: 10, offset: 0 })).map((thread) => thread.id), ["ath_first", "ath_second"]);

  await store.appendMessage({ ...userMessage, createdAt: "2026-10-03T00:01:00.000Z", id: "amg_two", text: "Two" });
  const reply: AssistantMessage = {
    ...userMessage,
    createdAt: "2026-10-03T00:02:00.000Z",
    id: "amg_three",
    role: "assistant",
    text: "Three",
  };
  await store.appendMessage(reply);
  // A message with v2 questions round-trips its `ask`.
  await store.appendMessage({
    ...userMessage,
    ask: { questions: [{ question: "Move it?", multiSelect: false, options: [{ label: "Confirm" }, { label: "Reject" }] }] },
    createdAt: "2026-10-03T00:03:00.000Z",
    id: "amg_four",
    role: "assistant",
    text: "",
  });

  // The N most recent messages, in chronological order.
  const recent = await store.listMessages("ath_first", { limit: 2 });
  assert.deepEqual(recent.map((message) => message.id), ["amg_three", "amg_four"]);
  assert.equal(recent[1].role, "assistant");
  assert.equal((await store.listMessages("ath_first", { limit: 10 })).length, 4);
  const withAsk = (await store.listMessages("ath_first", { limit: 10 })).find((message) => message.id === "amg_four");
  assert.deepEqual(withAsk?.ask, { questions: [{ question: "Move it?", multiSelect: false, options: [{ label: "Confirm" }, { label: "Reject" }] }] });
  assert.equal(recent[0].ask, null);
  assert.deepEqual(await store.listMessages("ath_second", { limit: 10 }), []);

  await assert.rejects(
    store.appendMessage({ ...userMessage, id: "amg_orphan", threadId: "ath_missing" }),
    (error: unknown) => error instanceof Error && error.message === "assistant thread not found",
  );

  assert.equal(await store.deleteThread("ath_second"), true);
  assert.equal(await store.deleteThread("ath_second"), false);
  assert.equal(await store.getThread("ath_second"), null);
  assert.deepEqual(await store.listMessages("ath_second", { limit: 10 }), []);
  assert.equal((await store.listThreads({ limit: 10, offset: 0 })).length, 1);
}

async function assertCleanupRemovesOnlyOldThreads(store: AssistantStore, env: { DB?: AssistantD1Database }) {
  const oldThread = await store.createThread({ id: "ath_old", now: "2026-07-01T00:00:00.000Z", title: "Old" });
  const newThread = await store.createThread({ id: "ath_new", now: "2026-10-01T00:00:00.000Z", title: "New" });
  await store.appendMessage({
    ask: null,
    createdAt: "2026-07-02T00:00:00.000Z",
    errorCode: null,
    id: newAssistantMessageId(),
    role: "user",
    status: "final",
    text: "Old body",
    threadId: oldThread.id,
  });
  await store.appendMessage({
    ask: null,
    createdAt: "2026-10-02T00:00:00.000Z",
    errorCode: null,
    id: newAssistantMessageId(),
    role: "user",
    status: "final",
    text: "New body",
    threadId: newThread.id,
  });
  await runningTurn(store, oldThread.id);
  await runningTurn(store, newThread.id);
  await store.createProposal(proposalRecord({ id: "apr_cleanup_old_000000000000", threadId: oldThread.id }));
  await store.createProposal(proposalRecord({ id: "apr_cleanup_new_000000000000", threadId: newThread.id }));

  const deleted = await cleanupAssistantThreads(env, "2026-09-01T00:00:00.000Z");
  assert.equal(deleted, 1);
  assert.equal(await store.getThread(oldThread.id), null);
  assert.equal((await store.getThread(newThread.id))?.title, "New");
  assert.deepEqual(await store.listMessages(oldThread.id, { limit: 10 }), []);
  assert.equal((await store.listMessages(newThread.id, { limit: 10 })).length, 1);
  // The old thread's proposal is gone, the new thread's stays.
  assert.deepEqual(await store.listProposals(oldThread.id), []);
  assert.deepEqual((await store.listProposals(newThread.id)).map((proposal) => proposal.id), ["apr_cleanup_new_000000000000"]);
}

/** The proposal store interface cases shared by the D1 and memory branches. */
// Only a running turn proposes: each thread's proposals belong to its turn.
const turnOf = (threadId: string) => `amg_turn_${threadId}`;

async function runningTurn(store: AssistantStore, threadId: string) {
  await store.startTurn({ ask: null, createdAt: "2026-10-04T00:00:00.000Z", errorCode: null, id: turnOf(threadId), role: "assistant", status: "running", text: "", threadId });
}

const proposalRecord = (overrides: Partial<AssistantProposalRecord> = {}): AssistantProposalRecord => ({
  args: { collectionId: "col_target", sessionIds: ["s1", "s2"] },
  createdAt: "2026-10-04T00:00:00.000Z",
  display: { action: "move_sessions", params: { collection: "Target", count: 2 } },
  errorCode: null,
  executedAt: null,
  expiresAt: "2026-10-04T00:10:00.000Z",
  fingerprint: "aa".repeat(32),
  id: "apr_default_proposal_0000000",
  messageId: turnOf(overrides.threadId ?? "ath_prop"),
  result: null,
  risk: "reversible",
  status: "proposed",
  summary: 'Move 2 sessions to "Target"',
  threadId: "ath_prop",
  tool: "pinar.move_sessions",
  undo: null,
  undoExpiresAt: null,
  updatedAt: "2026-10-04T00:00:00.000Z",
  ...overrides,
});

async function assertProposalStore(store: AssistantStore) {
  await store.createThread({ id: "ath_prop", now: "2026-10-04T00:00:00.000Z", title: "Proposals" });
  await runningTurn(store, "ath_prop");
  await assert.rejects(
    store.createProposal(proposalRecord({ threadId: "ath_missing" })),
    (error: unknown) => error instanceof Error && error.message === "assistant thread not found",
  );

  const first = proposalRecord({ id: "apr_first_proposal_aaaaaaaaa" });
  const tied = proposalRecord({ id: "apr_tied_proposal_aaaaaaaaaa" }); // same createdAt as first
  const second = proposalRecord({
    args: { collectionId: "col_target" },
    createdAt: "2026-10-04T00:01:00.000Z",
    executedAt: "2026-10-04T00:02:00.000Z",
    id: "apr_second_proposal_bbbbbbbb",
    result: { failed: 0, moved: 2 },
    status: "executed",
    undo: { calls: [{ args: { collectionId: "col_origin", sessionId: "s1" }, tool: "pinar.move_session" }], postFingerprint: "bb".repeat(32) },
    undoExpiresAt: "2026-10-04T00:12:00.000Z",
    updatedAt: "2026-10-04T00:02:00.000Z",
  });
  await store.createProposal(first);
  await store.createProposal(tied);
  await store.createProposal(second);

  assert.equal(await store.getProposal("apr_missing_proposal_0000000"), null);
  // The JSON fields round-trip byte for byte.
  assert.deepEqual(await store.getProposal(second.id), second);

  // createdAt asc, id asc on the tie.
  assert.deepEqual((await store.listProposals("ath_prop")).map((proposal) => proposal.id), [
    first.id,
    tied.id,
    second.id,
  ]);
  assert.deepEqual(await store.listProposals("ath_missing"), []);

  // Transition from the right status.
  const executing = await store.transitionProposal({
    from: ["proposed"],
    id: first.id,
    now: "2026-10-04T00:03:00.000Z",
    to: "executing",
  });
  assert.equal(executing?.status, "executing");
  assert.equal(executing?.updatedAt, "2026-10-04T00:03:00.000Z");

  // Transition from the wrong status → null.
  assert.equal(
    await store.transitionProposal({ from: ["proposed"], id: first.id, now: "2026-10-04T00:04:00.000Z", to: "executing" }),
    null,
  );

  // requireBefore expired → null, and the record is untouched.
  assert.equal(
    await store.transitionProposal({
      from: ["executing"],
      id: first.id,
      now: "2026-10-04T00:11:00.000Z",
      patch: { executedAt: "2026-10-04T00:11:00.000Z" },
      requireBefore: "expiresAt",
      to: "executed",
    }),
    null,
  );

  // requireBefore inside the window → the patch lands with the new status.
  const executed = await store.transitionProposal({
    from: ["executing"],
    id: first.id,
    now: "2026-10-04T00:03:30.000Z",
    patch: {
      errorCode: null,
      executedAt: "2026-10-04T00:03:30.000Z",
      result: { moved: 2 },
      undo: { calls: [], postFingerprint: "cc".repeat(32) },
      undoExpiresAt: "2026-10-04T00:13:30.000Z",
    },
    requireBefore: "expiresAt",
    to: "executed",
  });
  assert.equal(executed?.status, "executed");
  assert.deepEqual(executed?.result, { moved: 2 });
  assert.deepEqual(executed?.undo, { calls: [], postFingerprint: "cc".repeat(32) });
  assert.equal(executed?.undoExpiresAt, "2026-10-04T00:13:30.000Z");

  // requireBefore on the undo window, expired → null, the record stays executed.
  assert.equal(
    await store.transitionProposal({
      from: ["executed"],
      id: first.id,
      now: "2026-10-04T00:14:00.000Z",
      requireBefore: "undoExpiresAt",
      to: "undoing",
    }),
    null,
  );
  assert.equal((await store.getProposal(first.id))?.status, "executed");

  // Two back-to-back transitions from "proposed": only the first wins.
  const firstClaim = await store.transitionProposal({ from: ["proposed"], id: tied.id, now: "2026-10-04T00:06:00.000Z", to: "executing" });
  const secondClaim = await store.transitionProposal({ from: ["proposed"], id: tied.id, now: "2026-10-04T00:06:01.000Z", to: "rejected" });
  assert.equal(firstClaim?.status, "executing");
  assert.equal(secondClaim, null);
  assert.equal((await store.getProposal(tied.id))?.status, "executing");

  // Deleting the thread deletes its proposals.
  assert.equal(await store.deleteThread("ath_prop"), true);
  assert.equal(await store.getProposal(first.id), null);
  assert.deepEqual(await store.listProposals("ath_prop"), []);
}

// PIN-126: a final row carrying the claim notice code must round-trip its
// text and code unchanged in every cloud store (D1 and memory).
async function assertClaimNoticeRoundTrip(store: AssistantStore) {
  await store.createThread({ id: "ath_claim_notice", now: NOW, title: "Claim" });
  const answer: AssistantMessage = {
    ask: null,
    createdAt: new Date(Date.parse(NOW) + 1_000).toISOString(),
    errorCode: ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED,
    id: newAssistantMessageId(),
    role: "assistant",
    status: "final",
    text: "Já propus 4 propostas.",
    threadId: "ath_claim_notice",
  };
  assert.equal(await store.appendMessage(answer), true);
  const listed = await store.listMessages("ath_claim_notice", { limit: 10 });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].status, "final");
  assert.equal(listed[0].text, answer.text);
  assert.equal(listed[0].errorCode, ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED);
  assert.equal(listed[0].ask, null);
}

describe("cloudAssistantStore over D1", () => {
  let db: Database;
  let env: { DB: AssistantD1Database };

  beforeEach(() => {
    db = migratedDatabase();
    env = { DB: sqliteD1(db) };
  });

  test("keeps threads ordered, limited, appended, and deleted", async () => {
    seedUser(db, "usr_a", "a@example.test");
    await assertStoreInterface(cloudAssistantStore(env, "usr_a"));
  });

  test("PIN-126: a final claim-notice row round-trips text and code", async () => {
    seedUser(db, "usr_a", "a@example.test");
    await assertClaimNoticeRoundTrip(cloudAssistantStore(env, "usr_a"));
  });

  test("a stored legacy ask is normalized; an oversized or malformed ask_json is dropped", async () => {
    seedUser(db, "usr_a", "a@example.test");
    const store = cloudAssistantStore(env, "usr_a");
    await store.createThread({ id: "ath_ask", now: NOW, title: "Asks" });
    const ids = ["amg_legacy_ask000000000000000", "amg_big_ask00000000000000000", "amg_broken_ask000000000000000"];
    for (const id of ids) await store.appendMessage({ ...messageFor("ath_ask"), id });
    db.query("UPDATE assistant_messages SET ask_json = ? WHERE id = ?").run(JSON.stringify({ options: ["Confirm", "Reject"], question: "Move it?" }), ids[0]);
    db.query("UPDATE assistant_messages SET ask_json = ? WHERE id = ?").run(JSON.stringify({ questions: [{ question: "x".repeat(301), options: [{ label: "A" }, { label: "B" }] }] }), ids[1]);
    db.query("UPDATE assistant_messages SET ask_json = ? WHERE id = ?").run("{not json", ids[2]);
    const options = [{ label: "A" }, { label: "B" }];
    const valid = { questions: [{ question: "Q", options, multiSelect: false }] };
    const storedAsks = {
      valid,
      extra: { ...valid, extra: true },
      single: { questions: [{ question: "Q", options: options.slice(0, 1), multiSelect: false }] },
      omitted: { questions: [{ question: "Q", options }] },
      duplicate: { questions: [{ question: "Q", options: [options[0], options[0]], multiSelect: false }] },
      legacyOne: { question: "Q", options: ["A", "A"] },
    };
    for (const [key, raw] of Object.entries(storedAsks)) {
      await store.appendMessage({ ...messageFor("ath_ask"), id: key });
      db.query("UPDATE assistant_messages SET ask_json = ? WHERE id = ?").run(JSON.stringify(raw), key);
    }
    const byId = new Map((await store.listMessages("ath_ask", { limit: 10 })).map((message) => [message.id, message]));
    assert.deepEqual(byId.get("valid")?.ask, valid);
    assert.deepEqual(byId.get("legacyOne")?.ask, { questions: [{ question: "Q", multiSelect: false, options: [{ label: "A" }] }] });
    for (const key of ["extra", "single", "omitted", "duplicate"]) assert.equal(byId.get(key)?.ask, null, key);
    assert.deepEqual(byId.get(ids[0])?.ask, { questions: [{ question: "Move it?", multiSelect: false, options: [{ label: "Confirm" }, { label: "Reject" }] }] });
    assert.equal(byId.get(ids[1])?.ask, null);
    assert.equal(byId.get(ids[2])?.ask, null);
    assert.equal((await store.listMessages("ath_ask", { limit: 10 })).length, 9, "an invalid ask must not fail the thread");
  });

  test("round-trips the text-provenance flag beside the card without exposing it in the card", async () => {
    seedUser(db, "usr_a", "a@example.test");
    const store = cloudAssistantStore(env, "usr_a");
    await store.createThread({ id: "ath_prov", now: NOW, title: "Provenance" });
    const card = { questions: [{ question: "Q", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }] };
    const ids = { legacy: "amg_legacy_prov0000000000000000", fallback: "amg_fallback_prov00000000000000", written: "amg_written_prov00000000000000", malformed: "amg_bad_prov000000000000000000" };
    const row = (id: string, ask: AssistantMessage["ask"]): AssistantMessage => ({
      ...messageFor("ath_prov"), ask, createdAt: NOW, id, role: "assistant", text: "Body",
    });
    // Legacy row: no flag written at all.
    await store.appendMessage(row(ids.legacy, null));
    db.query("UPDATE assistant_messages SET ask_json = ? WHERE id = ?").run(JSON.stringify(card), ids.legacy);
    // New rows: the flag travels inside ask_json, not in the card sent out.
    await store.appendMessage(row(ids.fallback, { ...card, fallbackText: true }));
    await store.appendMessage(row(ids.written, { ...card, fallbackText: false }));
    // An oversized card with a flag is still dropped as a whole.
    await store.appendMessage(row(ids.malformed, null));
    db.query("UPDATE assistant_messages SET ask_json = ? WHERE id = ?").run(JSON.stringify({ ...card, questions: [{ question: "x".repeat(301), multiSelect: false, options: [{ label: "A" }, { label: "B" }] }], fallbackText: true }), ids.malformed);

    const byId = new Map((await store.listMessages("ath_prov", { limit: 10 })).map((message) => [message.id, message]));
    assert.deepEqual(byId.get(ids.legacy)?.ask, card);
    assert.equal(byId.get(ids.legacy)?.askTextFallback, undefined);
    assert.deepEqual(byId.get(ids.fallback)?.ask, card);
    assert.equal(byId.get(ids.fallback)?.askTextFallback, true);
    assert.deepEqual(byId.get(ids.written)?.ask, card);
    assert.equal(byId.get(ids.written)?.askTextFallback, false);
    assert.equal(byId.get(ids.malformed)?.ask, null);
    assert.equal(byId.get(ids.malformed)?.askTextFallback, undefined);
    for (const message of byId.values()) assert.ok(!("fallbackText" in (message.ask ?? {})), "the card never carries provenance");
  });

  test("keeps owner B out of owner A's threads", async () => {
    seedUser(db, "usr_a", "a@example.test");
    seedUser(db, "usr_b", "b@example.test");
    const ownerA = cloudAssistantStore(env, "usr_a");
    const ownerB = cloudAssistantStore(env, "usr_b");
    await ownerA.createThread({ id: "ath_a", now: NOW, title: "A only" });
    await ownerA.appendMessage(messageFor("ath_a"));

    assert.equal(await ownerB.getThread("ath_a"), null);
    assert.deepEqual(await ownerB.listThreads({ limit: 10, offset: 0 }), []);
    assert.deepEqual(await ownerB.listMessages("ath_a", { limit: 10 }), []);
    await assert.rejects(
      ownerB.appendMessage({ ...messageFor("ath_a"), id: newAssistantMessageId(), text: "Intruder" }),
      (error: unknown) => error instanceof Error && error.message === "assistant thread not found",
    );
    assert.equal(await ownerB.deleteThread("ath_a"), false);

    // Owner A is untouched.
    assert.equal((await ownerA.getThread("ath_a"))?.title, "A only");
    assert.equal((await ownerA.listMessages("ath_a", { limit: 10 })).length, 1);
    assert.equal(await ownerA.deleteThread("ath_a"), true);
  });

  test("keeps proposals stored, ordered, and transitioned atomically", async () => {
    seedUser(db, "usr_a", "a@example.test");
    await assertProposalStore(cloudAssistantStore(env, "usr_a"));
  });

  test("keeps owner B out of owner A's proposals", async () => {
    seedUser(db, "usr_a", "a@example.test");
    seedUser(db, "usr_b", "b@example.test");
    const ownerA = cloudAssistantStore(env, "usr_a");
    const ownerB = cloudAssistantStore(env, "usr_b");
    await ownerA.createThread({ id: "ath_iso", now: NOW, title: "A only" });
    await runningTurn(ownerA, "ath_iso");
    await ownerA.createProposal(proposalRecord({ id: "apr_isolation_proposal_00000", threadId: "ath_iso" }));

    assert.equal(await ownerB.getProposal("apr_isolation_proposal_00000"), null);
    assert.deepEqual(await ownerB.listProposals("ath_iso"), []);
    assert.equal(
      await ownerB.transitionProposal({ from: ["proposed"], id: "apr_isolation_proposal_00000", now: NOW, to: "executing" }),
      null,
    );

    // Owner A is untouched: the proposal still exists and was never transitioned.
    assert.equal((await ownerA.getProposal("apr_isolation_proposal_00000"))?.status, "proposed");
    assert.equal((await ownerA.listProposals("ath_iso")).length, 1);
    const row = db.query("SELECT status FROM assistant_proposals WHERE id = ?").get("apr_isolation_proposal_00000") as { status: string } | null;
    assert.equal(row?.status, "proposed");
    assert.equal(await ownerA.deleteThread("ath_iso"), true);
  });

  test("keeps the newest of tied timestamps when limiting (rowid tie-break)", async () => {
    seedUser(db, "usr_a", "a@example.test");
    const store = cloudAssistantStore(env, "usr_a");
    await store.createThread({ id: "ath_tied", now: NOW, title: "Tied" });
    const ids = ["amg_tied_m1", "amg_tied_m2", "amg_tied_m3"];
    for (const id of ids) await store.appendMessage({ ...messageFor("ath_tied"), id });

    // Same timestamp: the limit cut must keep the last two inserted.
    assert.deepEqual((await store.listMessages("ath_tied", { limit: 2 })).map((message) => message.id), [
      "amg_tied_m2",
      "amg_tied_m3",
    ]);
    assert.deepEqual((await store.listMessages("ath_tied", { limit: 10 })).map((message) => message.id), ids);
  });

  test("cleanupAssistantThreads removes only the old threads and their messages", async () => {
    seedUser(db, "usr_a", "a@example.test");
    const store = cloudAssistantStore(env, "usr_a");
    await assertCleanupRemovesOnlyOldThreads(store, env);

    // Only the new thread, its question, the running turn that proposed and
    // its single proposal remain.
    const remainingThreads = (db.query("SELECT COUNT(*) AS n FROM assistant_threads").get() as { n: number }).n;
    const remainingMessages = (db.query("SELECT COUNT(*) AS n FROM assistant_messages").get() as { n: number }).n;
    const remainingProposals = (db.query("SELECT COUNT(*) AS n FROM assistant_proposals").get() as { n: number }).n;
    assert.equal(Number(remainingThreads), 1);
    assert.equal(Number(remainingMessages), 2);
    assert.equal(Number(remainingProposals), 1);
  });

  test("cleanup deletes the receipts, the proposals, the messages and the threads in a single batch", async () => {
    seedUser(db, "usr_a", "a@example.test");
    const store = cloudAssistantStore(env, "usr_a");
    await store.createThread({ id: "ath_old", now: "2026-07-01T00:00:00.000Z", title: "Old" });
    await store.appendMessage({
      ask: null,
      createdAt: "2026-07-02T00:00:00.000Z",
      errorCode: null,
      id: newAssistantMessageId(),
      role: "user",
      status: "final",
      text: "Old body",
      threadId: "ath_old",
    });
    await runningTurn(store, "ath_old");
    await store.createProposal(proposalRecord({ id: "apr_cleanup_proposal_0000000", threadId: "ath_old" }));
    await store.createThread({ id: "ath_new", now: "2026-10-01T00:00:00.000Z", title: "New" });

    const { events, spy } = batchSpy(env.DB);
    const deleted = await cleanupAssistantThreads({ DB: spy }, "2026-09-01T00:00:00.000Z");
    assert.equal(deleted, 1);
    assert.equal(await store.getThread("ath_old"), null);
    assert.equal((await store.getThread("ath_new"))?.title, "New");

    // The cleanup's own effect: one batch holding all four DELETEs, no sequential runs.
    assert.deepEqual(events.slice(-5), [
      "batch(4)",
      "batch-run DELETE FROM assistant_proposal_receipts WHERE proposal_id IN (SELECT id FROM assistant_proposals WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?))",
      "batch-run DELETE FROM assistant_proposals WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?)",
      "batch-run DELETE FROM assistant_messages WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?)",
      "batch-run DELETE FROM assistant_threads WHERE updated_at < ?",
    ]);
  });

  test("a failure between the cleanup deletes rolls back the whole batch", async () => {
    seedUser(db, "usr_a", "a@example.test");
    const store = cloudAssistantStore(env, "usr_a");
    await store.createThread({ id: "ath_fault", now: "2026-07-01T00:00:00.000Z", title: "Fault" });
    await store.appendMessage({
      ask: null,
      createdAt: "2026-07-02T00:00:00.000Z",
      errorCode: null,
      id: newAssistantMessageId(),
      role: "user",
      status: "final",
      text: "Old body",
      threadId: "ath_fault",
    });

    const state = { faulting: true };
    const faulty = faultingAfterFirstDelete(env.DB, state);
    await assert.rejects(
      cleanupAssistantThreads({ DB: faulty }, "2026-09-01T00:00:00.000Z"),
      (error: unknown) => error instanceof Error && error.message === "fault between the cleanup deletes",
    );

    // The batch rolled back: the old thread and its history are intact.
    assert.equal((await store.getThread("ath_fault"))?.title, "Fault");
    assert.equal((await store.listMessages("ath_fault", { limit: 10 })).length, 1);

    // The retry converges once the fault is gone.
    state.faulting = false;
    assert.equal(await cleanupAssistantThreads({ DB: faulty }, "2026-09-01T00:00:00.000Z"), 1);
    assert.equal(await store.getThread("ath_fault"), null);
  });

  test("deleting the owner cascades to the threads and messages", async () => {
    seedUser(db, "usr_a", "a@example.test");
    const store = cloudAssistantStore(env, "usr_a");
    await store.createThread({ id: "ath_owner", now: NOW, title: "Owner" });
    await store.appendMessage(messageFor("ath_owner"));

    db.query("DELETE FROM users WHERE id = ?").run("usr_a");

    const orphanedThreads = (db.query("SELECT COUNT(*) AS n FROM assistant_threads").get() as { n: number }).n;
    const orphanedMessages = (db.query("SELECT COUNT(*) AS n FROM assistant_messages").get() as { n: number }).n;
    assert.equal(Number(orphanedThreads), 0);
    assert.equal(Number(orphanedMessages), 0);
  });
});

describe("cloudAssistantStore in memory", () => {
  const env = { DB: undefined };

  beforeEach(() => {
    resetCloudAssistantMemoryForTests();
  });

  test("keeps proposals stored, ordered, and transitioned atomically", async () => {
    await assertProposalStore(cloudAssistantStore(env, "usr_a"));
  });

  test("keeps owner B out of owner A's proposals", async () => {
    const ownerA = cloudAssistantStore(env, "usr_a");
    const ownerB = cloudAssistantStore(env, "usr_b");
    await ownerA.createThread({ id: "ath_iso", now: NOW, title: "A only" });
    await runningTurn(ownerA, "ath_iso");
    await ownerA.createProposal(proposalRecord({ id: "apr_isolation_proposal_00000", threadId: "ath_iso" }));

    assert.equal(await ownerB.getProposal("apr_isolation_proposal_00000"), null);
    assert.deepEqual(await ownerB.listProposals("ath_iso"), []);
    assert.equal(
      await ownerB.transitionProposal({ from: ["proposed"], id: "apr_isolation_proposal_00000", now: NOW, to: "executing" }),
      null,
    );

    assert.equal((await ownerA.getProposal("apr_isolation_proposal_00000"))?.status, "proposed");
    assert.equal((await ownerA.listProposals("ath_iso")).length, 1);
    assert.equal(await ownerA.deleteThread("ath_iso"), true);
  });

  test("keeps threads ordered, limited, appended, and deleted", async () => {
    await assertStoreInterface(cloudAssistantStore(env, "usr_a"));
  });

  test("PIN-126: a final claim-notice row round-trips text and code", async () => {
    await assertClaimNoticeRoundTrip(cloudAssistantStore(env, "usr_a"));
  });

  test("keeps owner B out of owner A's threads", async () => {
    const ownerA = cloudAssistantStore(env, "usr_a");
    const ownerB = cloudAssistantStore(env, "usr_b");
    await ownerA.createThread({ id: "ath_a", now: NOW, title: "A only" });
    await ownerA.appendMessage(messageFor("ath_a"));

    assert.equal(await ownerB.getThread("ath_a"), null);
    assert.deepEqual(await ownerB.listThreads({ limit: 10, offset: 0 }), []);
    assert.deepEqual(await ownerB.listMessages("ath_a", { limit: 10 }), []);
    await assert.rejects(
      ownerB.appendMessage({ ...messageFor("ath_a"), id: newAssistantMessageId(), text: "Intruder" }),
      (error: unknown) => error instanceof Error && error.message === "assistant thread not found",
    );
    assert.equal(await ownerB.deleteThread("ath_a"), false);

    assert.equal((await ownerA.getThread("ath_a"))?.title, "A only");
    assert.equal((await ownerA.listMessages("ath_a", { limit: 10 })).length, 1);
    assert.equal(await ownerA.deleteThread("ath_a"), true);
  });

  test("keeps the newest of tied timestamps when limiting (insertion sequence tie-break)", async () => {
    const store = cloudAssistantStore(env, "usr_a");
    await store.createThread({ id: "ath_tied", now: NOW, title: "Tied" });
    const ids = ["amg_tied_m1", "amg_tied_m2", "amg_tied_m3"];
    for (const id of ids) await store.appendMessage({ ...messageFor("ath_tied"), id });

    // Same timestamp: the limit cut must keep the last two inserted.
    assert.deepEqual((await store.listMessages("ath_tied", { limit: 2 })).map((message) => message.id), [
      "amg_tied_m2",
      "amg_tied_m3",
    ]);
    assert.deepEqual((await store.listMessages("ath_tied", { limit: 10 })).map((message) => message.id), ids);
  });

  test("cleanupAssistantThreads removes only the old threads and their messages", async () => {
    const store = cloudAssistantStore(env, "usr_a");
    await assertCleanupRemovesOnlyOldThreads(store, env);
    resetCloudAssistantMemoryForTests();
    assert.deepEqual(await cloudAssistantStore(env, "usr_a").listThreads({ limit: 10, offset: 0 }), []);
  });
});


async function assertDurableTurnStop(first: AssistantStore, second: AssistantStore, stranger: AssistantStore) {
  const thread = await first.createThread({ id: newAssistantThreadId(), now: NOW, title: "Durable stop" });
  const turn = { ...messageFor(thread.id), role: "assistant", status: "running", text: "" } satisfies AssistantMessage;
  const newer = { ...turn, id: newAssistantMessageId() };

  const claims = await Promise.all([first.startTurn(turn), second.startTurn(newer)]);

  assert.deepEqual(claims, [true, false]);
  assert.equal(await stranger.requestTurnStop(thread.id, turn.id, NOW), false);
  assert.equal(await second.requestTurnStop(thread.id, turn.id, NOW), true);
  assert.equal(await first.isTurnStopRequested(thread.id, turn.id), true);
  assert.equal(await second.startTurn(newer), true);
  assert.equal(await second.requestTurnStop(thread.id, turn.id, NOW), false);
  assert.equal(await first.isTurnStopRequested(thread.id, newer.id), false);
  await assert.rejects(first.createProposal(proposalRecord({ threadId: thread.id, messageId: turn.id })), /assistant turn not running/);
  await first.appendMessage({ ...turn, status: "stopped", text: "Partial" });
  assert.equal((await second.listMessages(thread.id, { limit: 10 }))[0]?.status, "stopped");
  assert.equal((await second.listMessages(thread.id, { limit: 10 }))[0]?.text, "Partial");
  await second.discardTurn(thread.id, newer.id);
}

test("D1 migration 0041 coordinates independent stores and atomically refuses stopped proposals", async () => {
  const db = migratedDatabase();
  try {
    seedUser(db, "stop-owner", "stop@example.test");
    const env = { DB: sqliteD1(db) };
    await assertDurableTurnStop(cloudAssistantStore(env, "stop-owner"), cloudAssistantStore(env, "stop-owner"), cloudAssistantStore(env, "stranger"));
    const columns = db.query("PRAGMA table_info(assistant_messages)").all();
    assert.ok(columns.some((row) => row.name === "stop_requested_at"));
  } finally { db.close(); }
});

test("memory stores preserve durable turn stop semantics", async () => {
  await assertDurableTurnStop(cloudAssistantStore({}, "stop-owner"), cloudAssistantStore({}, "stop-owner"), cloudAssistantStore({}, "stranger"));
});


// ---------- abandoned running turns ----------

const ABANDONED_AT = Date.parse(NOW) + 60_000;
const afterAbandoned = (ms: number) => new Date(ABANDONED_AT + ms).toISOString();

// A thread whose running turn was claimed at ABANDONED_AT by an instance
// that then died.
async function threadWithAbandonedTurn(store: AssistantStore) {
  const thread = await store.createThread({ id: newAssistantThreadId(), now: NOW, title: "Abandoned" });
  const claim = { ...messageFor(thread.id), createdAt: afterAbandoned(0), id: newAssistantMessageId(), role: "assistant", status: "running", text: "" } satisfies AssistantMessage;
  assert.equal(await store.startTurn(claim), true);
  return { claim, thread };
}

async function assertStaleTurnTakenOver(first: AssistantStore, second: AssistantStore) {
  const { claim, thread } = await threadWithAbandonedTurn(first);
  const next = { ...claim, createdAt: afterAbandoned(ASSISTANT_TURN_ABANDONED_AFTER_MS), id: newAssistantMessageId() };

  const claimed = await second.startTurn(next);

  assert.equal(claimed, true);
  const closed = (await second.listMessages(thread.id, { limit: 10 })).find((message) => message.id === claim.id);
  assert.deepEqual([closed?.status, closed?.errorCode], ["error", "ASSISTANT_TURN_TIMEOUT"]);
  assert.equal(await first.startTurn({ ...next, id: newAssistantMessageId() }), false, "the new turn holds the thread");
}

async function assertFreshTurnKeepsLock(first: AssistantStore, second: AssistantStore) {
  const { claim, thread } = await threadWithAbandonedTurn(first);

  const claimed = await second.startTurn({ ...claim, createdAt: afterAbandoned(ASSISTANT_TURN_ABANDONED_AFTER_MS - 1), id: newAssistantMessageId() });

  assert.equal(claimed, false);
  assert.deepEqual(await second.listMessages(thread.id, { limit: 10 }), [], "the running claim stays hidden and untouched");
}

async function assertLateWriteIgnored(first: AssistantStore, second: AssistantStore) {
  const { claim, thread } = await threadWithAbandonedTurn(first);
  assert.equal(await second.startTurn({ ...claim, createdAt: afterAbandoned(ASSISTANT_TURN_ABANDONED_AFTER_MS), id: newAssistantMessageId() }), true);

  await first.appendMessage({ ...claim, createdAt: afterAbandoned(ASSISTANT_TURN_ABANDONED_AFTER_MS + 5_000), status: "final", text: "Late answer" });

  const closed = (await second.listMessages(thread.id, { limit: 10 })).find((message) => message.id === claim.id);
  assert.deepEqual([closed?.status, closed?.errorCode, closed?.text], ["error", "ASSISTANT_TURN_TIMEOUT", ""]);
}

const abandonedTurnCases: Array<[string, (first: AssistantStore, second: AssistantStore) => Promise<void>]> = [
  ["a running turn past the turn deadline is closed as a timeout and the thread taken over", assertStaleTurnTakenOver],
  ["a running turn inside the turn deadline keeps the thread", assertFreshTurnKeepsLock],
  ["the late answer of a taken-over turn is ignored", assertLateWriteIgnored],
];

for (const [name, assertCase] of abandonedTurnCases) {
  test(`D1: ${name}`, async () => {
    const db = migratedDatabase();
    try {
      seedUser(db, "stop-owner", "stop@example.test");
      const env = { DB: sqliteD1(db) };
      await assertCase(cloudAssistantStore(env, "stop-owner"), cloudAssistantStore(env, "stop-owner"));
    } finally { db.close(); }
  });

  test(`memory: ${name}`, async () => {
    await assertCase(cloudAssistantStore({}, "stop-owner"), cloudAssistantStore({}, "stop-owner"));
  });
}


// ---------- the sweeper closes abandoned running turns (#160) ----------

interface SweeperEnv {
  DB?: AssistantD1Database;
}

async function assertSweeperClosesAbandonedTurn(env: SweeperEnv, store: AssistantStore) {
  // ARRANGE
  const { claim, thread } = await threadWithAbandonedTurn(store);

  // ACT
  const closed = await closeAbandonedAssistantTurns(env, new Date(ABANDONED_AT + ASSISTANT_TURN_ABANDONED_AFTER_MS));
  await store.appendMessage({ ...claim, createdAt: afterAbandoned(ASSISTANT_TURN_ABANDONED_AFTER_MS + 5_000), status: "final", text: "Late answer" });

  // ASSERT
  assert.equal(closed, 1);
  const row = (await store.listMessages(thread.id, { includeRunning: true, limit: 10 })).find((message) => message.id === claim.id);
  assert.deepEqual([row?.status, row?.errorCode, row?.text], ["error", "ASSISTANT_TURN_TIMEOUT", ""], "closed, and the late answer is ignored");
  assert.equal(await store.startTurn({ ...claim, createdAt: afterAbandoned(ASSISTANT_TURN_ABANDONED_AFTER_MS + 6_000), id: newAssistantMessageId() }), true, "the thread is free");
}

async function assertSweeperKeepsFreshTurn(env: SweeperEnv, store: AssistantStore) {
  // ARRANGE
  const { claim, thread } = await threadWithAbandonedTurn(store);

  // ACT
  const closed = await closeAbandonedAssistantTurns(env, new Date(ABANDONED_AT + ASSISTANT_TURN_ABANDONED_AFTER_MS - 1));

  // ASSERT
  assert.equal(closed, 0);
  const row = (await store.listMessages(thread.id, { includeRunning: true, limit: 10 })).find((message) => message.id === claim.id);
  assert.equal(row?.status, "running");
}

async function assertSweeperStopsAbandonedStoppedTurn(env: SweeperEnv, store: AssistantStore) {
  // ARRANGE: a Stop was requested, then its executor died before the partial was written
  const { claim, thread } = await threadWithAbandonedTurn(store);
  assert.equal(await store.requestTurnStop(thread.id, claim.id, afterAbandoned(1_000)), true);

  // ACT
  const closed = await closeAbandonedAssistantTurns(env, new Date(ABANDONED_AT + ASSISTANT_TURN_ABANDONED_AFTER_MS));
  await store.appendMessage({ ...claim, createdAt: afterAbandoned(ASSISTANT_TURN_ABANDONED_AFTER_MS + 5_000), status: "final", stopped: { text: "Late partial", usage: { inputTokens: 7, outputTokens: 11 } }, text: "Late answer", usage: { inputTokens: 7, outputTokens: 11 } });

  // ASSERT
  assert.equal(closed, 1);
  const row = (await store.listMessages(thread.id, { includeRunning: true, limit: 10 })).find((message) => message.id === claim.id);
  assert.deepEqual([row?.status, row?.errorCode, row?.text], ["stopped", null, ""], "stopped with no text; the late write is ignored");
  assert.deepEqual(await cloudAssistantSettledAnswer(env, "stop-owner", claim.id), { status: "stopped", usage: null }, "the reservation sweeper refunds it as a stop");
}

async function assertSweeperKeepsFreshStoppedTurn(env: SweeperEnv, store: AssistantStore) {
  // ARRANGE
  const { claim, thread } = await threadWithAbandonedTurn(store);
  assert.equal(await store.requestTurnStop(thread.id, claim.id, afterAbandoned(1_000)), true);

  // ACT
  const closed = await closeAbandonedAssistantTurns(env, new Date(ABANDONED_AT + ASSISTANT_TURN_ABANDONED_AFTER_MS - 1));

  // ASSERT
  assert.equal(closed, 0);
  const row = (await store.listMessages(thread.id, { includeRunning: true, limit: 10 })).find((message) => message.id === claim.id);
  assert.equal(row?.status, "running");
}

async function assertRunningTurnListedOnRequest(_env: SweeperEnv, store: AssistantStore) {
  // ARRANGE
  const { claim, thread } = await threadWithAbandonedTurn(store);

  // ACT
  const history = await store.listMessages(thread.id, { limit: 10 });
  const detail = await store.listMessages(thread.id, { includeRunning: true, limit: 10 });

  // ASSERT
  assert.deepEqual(history, []);
  assert.deepEqual(detail.map((message) => [message.id, message.status]), [[claim.id, "running"]]);
}

const sweeperCases: Array<[string, (env: SweeperEnv, store: AssistantStore) => Promise<void>]> = [
  ["the sweeper closes a running turn nobody took over once abandoned", assertSweeperClosesAbandonedTurn],
  ["the sweeper keeps a running turn inside the abandonment limit", assertSweeperKeepsFreshTurn],
  ["the sweeper closes an abandoned running turn with a Stop request as stopped, without text or usage", assertSweeperStopsAbandonedStoppedTurn],
  ["the sweeper keeps a running turn with a Stop request inside the abandonment limit", assertSweeperKeepsFreshStoppedTurn],
  ["a running turn is listed only with includeRunning", assertRunningTurnListedOnRequest],
];

for (const [name, assertCase] of sweeperCases) {
  test(`D1: ${name}`, async () => {
    const db = migratedDatabase();
    try {
      seedUser(db, "stop-owner", "stop@example.test");
      const env = { DB: sqliteD1(db) };
      await assertCase(env, cloudAssistantStore(env, "stop-owner"));
    } finally { db.close(); }
  });

  test(`memory: ${name}`, async () => {
    resetCloudAssistantMemoryForTests();
    await assertCase({}, cloudAssistantStore({}, "stop-owner"));
  });
}


// ---------- proposals only from a running turn ----------

// The turn ends with `status` and no Stop recorded (an error, a final, or a
// request abort's "stopped"); its late proposal must not be stored.
async function assertFinishedTurnRefusesProposals(store: AssistantStore, status: "error" | "final" | "stopped") {
  const thread = await store.createThread({ id: newAssistantThreadId(), now: NOW, title: "Finished" });
  await runningTurn(store, thread.id);
  await store.appendMessage({ ...messageFor(thread.id), id: turnOf(thread.id), role: "assistant", status, text: "Done" });

  const proposing = store.createProposal(proposalRecord({ id: "apr_late_proposal_0000000000", threadId: thread.id }));

  await assert.rejects(proposing, /assistant turn not running/);
  assert.deepEqual(await store.listProposals(thread.id), []);
}

for (const status of ["error", "final", "stopped"] as const) {
  test(`D1: a turn that ended ${status} without a Stop refuses its proposals`, async () => {
    const db = migratedDatabase();
    try {
      seedUser(db, "stop-owner", "stop@example.test");
      await assertFinishedTurnRefusesProposals(cloudAssistantStore({ DB: sqliteD1(db) }, "stop-owner"), status);
    } finally { db.close(); }
  });

  test(`memory: a turn that ended ${status} without a Stop refuses its proposals`, async () => {
    await assertFinishedTurnRefusesProposals(cloudAssistantStore({}, "stop-owner"), status);
  });
}


// ---------- a Stop that wins the answer's write ----------

// An error write that carries the stopped snapshot, after a Stop was
// recorded: the row keeps the snapshot as "stopped", without the error.
async function assertStoppedSnapshotWins(env: { DB?: AssistantD1Database }) {
  const store = cloudAssistantStore(env, "stop-owner");
  const thread = await store.createThread({ id: newAssistantThreadId(), now: NOW, title: "Snapshot" });
  await runningTurn(store, thread.id);
  assert.equal(await store.requestTurnStop(thread.id, turnOf(thread.id), NOW), true);

  await store.appendMessage({
    ...messageFor(thread.id), errorCode: "ASSISTANT_STREAM_FAILED", id: turnOf(thread.id), role: "assistant", status: "error", text: "",
    stopped: { text: "Partial", usage: { inputTokens: 7, outputTokens: 11 } }, usage: null,
  });

  const [saved] = await store.listMessages(thread.id, { limit: 10 });
  assert.deepEqual([saved?.status, saved?.text, saved?.errorCode], ["stopped", "Partial", null]);
  assert.deepEqual(await cloudAssistantSettledAnswer(env, "stop-owner", turnOf(thread.id)), { status: "stopped", usage: { inputTokens: 7, outputTokens: 11 } });
}

test("D1: a Stop that wins an error's write keeps the stopped snapshot", async () => {
  const db = migratedDatabase();
  try {
    seedUser(db, "stop-owner", "stop@example.test");
    await assertStoppedSnapshotWins({ DB: sqliteD1(db) });
  } finally { db.close(); }
});

test("memory: a Stop that wins an error's write keeps the stopped snapshot", async () => {
  await assertStoppedSnapshotWins({});
});
