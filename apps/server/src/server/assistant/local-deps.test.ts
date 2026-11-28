import { handleAssistantRequest } from "./http";
import { publicProposal } from "./proposals";
import { reviseProposal } from "./batch-revision";
// The local writer of confirmed proposals (#161): each confirm or undo step
// runs in one transaction of the real history database, so an effect never
// outlives a final write that failed.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { handleApiRequest, historyDatabase, resetLocalApiForTests } from "../api.local";
import { canonicalShotPath, removeSessionShotFile } from "../local-session-files";
import { releaseClosedDatabases } from "../../../tests/helpers/native-handles";
import { localAssistantDeps, localAssistantProposalWriter } from "./local-deps";
import {
  ASSISTANT_PROPOSAL_TTL_MS,
  confirmProposal,
  newAssistantProposalId,
  prepareProposal,
  undoProposal,
  type AssistantProposalRecord,
} from "./proposals";
import { localAssistantStateReader } from "./state-reader-local";
import { newAssistantMessageId, newAssistantThreadId, type AssistantProposalStatus } from "./store";
import { localAssistantStore } from "./store-local";
import type { AssistantToolHost } from "./tools";

const ORIGIN = "http://127.0.0.1:17373";
const T0 = new Date("2026-10-29T12:00:00.000Z");
const at = (ms: number) => () => new Date(T0.getTime() + ms);

type LocalDatabase = ReturnType<typeof historyDatabase>;

// The confirm and undo routes never use the host when a writer is given.
const UNUSED_HOST: AssistantToolHost = {
  async callTool() {
    throw new Error("the writer runs the calls");
  },
};

// The database with every transition to `to` failing, as a final write
// that fails after the effect.
function failingTransitions(database: LocalDatabase, to: AssistantProposalStatus): LocalDatabase {
  return new Proxy(database, {
    get(target, property, receiver) {
      if (property === "transitionAssistantProposal") {
        return (input: { to: AssistantProposalStatus }) => {
          if (input.to === to) throw new Error("injected final write failure");
          return Reflect.apply(target.transitionAssistantProposal, receiver, [input]);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
}

interface LocalContext {
  database: LocalDatabase;
  threadId: string;
  turnId: string;
}

async function localContext(): Promise<LocalContext> {
  const database = historyDatabase();
  const store = localAssistantStore(database);
  const threadId = newAssistantThreadId();
  await store.createThread({ id: threadId, now: T0.toISOString(), title: "Local" });
  const turnId = newAssistantMessageId();
  assert.equal(await store.startTurn({ ask: null, createdAt: T0.toISOString(), errorCode: null, id: turnId, role: "assistant", status: "running", text: "", threadId }), true);
  return { database, threadId, turnId };
}

async function propose(ctx: LocalContext, tool: string, args: Record<string, unknown>): Promise<AssistantProposalRecord> {
  const prepared = await prepareProposal({ args, reader: localAssistantStateReader(ctx.database), tool });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const record: AssistantProposalRecord = {
    args,
    createdAt: T0.toISOString(),
    display: prepared.prepared.display,
    errorCode: null,
    executedAt: null,
    expiresAt: new Date(T0.getTime() + ASSISTANT_PROPOSAL_TTL_MS).toISOString(),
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
    updatedAt: T0.toISOString(),
  };
  await localAssistantStore(ctx.database).createProposal(record);
  return record;
}

// Confirm (or undo) through the local writer over `database`.
function step(action: "confirm" | "undo", database: LocalDatabase, id: string, now: () => Date) {
  const reader = localAssistantStateReader(database);
  const input = {
    host: UNUSED_HOST,
    id,
    now,
    reader,
    store: localAssistantStore(database),
    writer: localAssistantProposalWriter({ database, origin: ORIGIN, reader }),
  };
  return action === "confirm" ? confirmProposal(input) : undoProposal(input);
}

// A session whose screenshot is a real file at its canonical path.
function sessionWithShot(database: LocalDatabase, collectionId: string, id: string): string {
  const shotPath = canonicalShotPath(id);
  assert.ok(shotPath);
  mkdirSync(dirname(shotPath), { recursive: true });
  writeFileSync(shotPath, "png");
  database.saveSession({ collectionId, id, page: { title: id, url: `https://example.test/${id}` }, shotId: id, shotPath });
  return shotPath;
}

describe("localAssistantDeps code mode boundary", () => {
  let root = "";
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.PINAR_HOME;
    root = await mkdtemp(join(tmpdir(), "pinar-local-code-mode-"));
    process.env.PINAR_HOME = root;
    resetLocalApiForTests();
  });

  afterEach(async () => {
    resetLocalApiForTests();
    if (previousHome === undefined) delete process.env.PINAR_HOME;
    else process.env.PINAR_HOME = previousHome;
    await releaseClosedDatabases();
    await rm(root, { force: true, recursive: true });
  });

  test("the external MCP flag does not hide the assistant's original read names", async () => {
    const database = historyDatabase();
    database.saveSession({
      collectionId: "", id: "flag-session",
      page: { title: "Flag session", url: "https://example.test/flag" },
      shotId: "flag-session", shotPath: "",
    });
    const previousFlag = process.env.PINAR_MCP_CODE_MODE;
    try {
      for (const value of [undefined, "on"]) {
        if (value === undefined) delete process.env.PINAR_MCP_CODE_MODE;
        else process.env.PINAR_MCP_CODE_MODE = value;
        const deps = localAssistantDeps(new Request(`${ORIGIN}/api/assistant`));
        const listed = await deps.toolHost.callTool("pinar.list_sessions", { query: "flag-session" }) as { sessions: Array<{ id: string }> };
        assert.deepEqual(listed.sessions.map((session) => session.id), ["flag-session"], `flag=${value ?? "off"}`);
      }
    } finally {
      if (previousFlag === undefined) delete process.env.PINAR_MCP_CODE_MODE;
      else process.env.PINAR_MCP_CODE_MODE = previousFlag;
    }
  });
});

describe("localAssistantProposalWriter", () => {
  let root = "";
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.PINAR_HOME;
    root = await mkdtemp(join(tmpdir(), "pinar-local-writer-"));
    process.env.PINAR_HOME = root;
    resetLocalApiForTests();
  });

  afterEach(async () => {
    resetLocalApiForTests();
    if (previousHome === undefined) delete process.env.PINAR_HOME;
    else process.env.PINAR_HOME = previousHome;
    await releaseClosedDatabases();
    await rm(root, { force: true, recursive: true });
  });

  for (const format of ["sqlite", "json"]) {
    test(`PIN-98 ${format}: barriers before revision CAS compete with revision and confirm`, async () => {
      if (format === "json") mkdirSync(join(root, "history.db"));
      const ctx = await localContext();
      const project = ctx.database.createProject("Race");
      const a = ctx.database.createCollection(project.id, "A");
      const b = ctx.database.createCollection(project.id, "B");
      assert.ok(a && b);
      sessionWithShot(ctx.database, a.id, "race-s1");
      const reader = localAssistantStateReader(ctx.database);
      const store = localAssistantStore(ctx.database);
      const parent = await propose(ctx, "pinar.move_sessions", { collectionId: b.id, sessionIds: ["race-s1"] });
      let release!: () => void;
      let entered!: () => void;
      let arrivals = 0;
      const paused = new Promise<void>((resolve) => { entered = resolve; });
      const resume = new Promise<void>((resolve) => { release = resolve; });
      const racingStore = { ...store, reviseProposal: async (input: Parameters<typeof store.reviseProposal>[0]) => {
        if (++arrivals === 2) entered();
        await resume;
        return store.reviseProposal(input);
      } };
      const input = { id: parent.id, removedItemKeys: [], store: racingStore, reader, now: at(60_000) };
      const revisions = [reviseProposal(input), reviseProposal(input)];
      try { await paused; } finally { release(); }
      const [first, second] = await Promise.all(revisions);
      assert.ok(first.kind === "ok" && second.kind === "ok");
      assert.equal(first.proposal.id, second.proposal.id);
      assert.equal((await store.listProposals(parent.threadId)).filter((proposal) => proposal.status === "proposed").length, 1);

      let resumeNext!: () => void;
      let atNext!: () => void;
      const nextEntered = new Promise<void>((resolve) => { atNext = resolve; });
      const nextResume = new Promise<void>((resolve) => { resumeNext = resolve; });
      const revision = reviseProposal({ ...input, id: first.proposal.id, store: { ...store, reviseProposal: async (input) => { atNext(); await nextResume; return store.reviseProposal(input); } } });
      try {
        await nextEntered;
        const confirmed = await step("confirm", ctx.database, first.proposal.id, at(60_000));
        assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      } finally { resumeNext(); }
      assert.equal((await revision).kind, "conflict");
      assert.equal((await store.listProposals(parent.threadId)).filter((proposal) => proposal.status === "proposed").length, 0);
      assert.equal(ctx.database.listAssistantProposalReceipts(first.proposal.id, "execute").length, 1);
    });
  }

  for (const rollback of [false, true]) {
    test(`PIN-98 local GET waits for uncommitted receipts (rollback=${rollback})`, async () => {
      const ctx = await localContext();
      const project = ctx.database.createProject("Batch");
      const a = ctx.database.createCollection(project.id, "A");
      const b = ctx.database.createCollection(project.id, "B");
      assert.ok(a && b);
      sessionWithShot(ctx.database, a.id, "poll-s1");
      const record = await propose(ctx, "pinar.move_sessions", { collectionId: b.id, sessionIds: ["poll-s1"] });
      const reader = localAssistantStateReader(ctx.database);
      const store = localAssistantStore(ctx.database);
      const base = localAssistantProposalWriter({ database: ctx.database, origin: ORIGIN, reader });
      let release!: () => void;
      let entered!: () => void;
      const paused = new Promise<void>((resolve) => { entered = resolve; });
      const resume = new Promise<void>((resolve) => { release = resolve; });
      const confirmation = confirmProposal({ id: record.id, now: at(60_000), host: UNUSED_HOST, reader, store,
        writer: { atomicStep: base.atomicStep, run: (step, body) => base.run(step, async (scope) => {
          const result = await body({ ...scope, host: { callTool: async (tool, args, receipt) => {
            const value = await scope.host.callTool(tool, args, receipt);
            entered();
            await resume;
            if (rollback) throw new Error("rollback after uncommitted receipt");
            return value;
          } } });
          return result;
        }) },
      });
      let poll: Promise<Response | null> | undefined;
      try {
        await paused;
        let arrived!: () => void;
        const pollEntered = new Promise<void>((resolve) => { arrived = resolve; });
        let answered = false;
        poll = handleAssistantRequest(new Request(`${ORIGIN}/api/assistant/proposals/${record.id}`), {
          endpoint: async () => null, status: async () => ({ available: true, reason: null }), surface: "local",
          store: { ...store, getProposal: (id) => { arrived(); return store.getProposal(id); } },
          reader, toolHost: UNUSED_HOST, writeHost: UNUSED_HOST, now: at(60_000),
        }).then((response) => { answered = true; return response; });
        await pollEntered;
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(answered, false, "GET must not read the connection's uncommitted receipt");
        release();
        const response = await poll;
        assert.ok(response);
        const body = await response.json();
        assert.equal(response.status, 200);
        assert.equal(body.proposal.batch.counts.succeeded, rollback ? 0 : 1);
        if (rollback) assert.ok(body.proposal.batch.items.every((item: { status: string }) => item.status === "pending" || item.status === "unknown" || item.status === "skipped"));
        const settled = await confirmation;
        if (rollback) {
          assert.ok(settled.kind === "ok");
          assert.deepEqual(publicProposal(settled.proposal, at(60_000)()).batch!.items.map((item) => [item.status, item.reason]), [["skipped", "rolled_back"]]);
          const retry = await reviseProposal({ id: record.id, removedItemKeys: [], now: at(120_000), reader, store });
          assert.ok(retry.kind === "ok");
          assert.deepEqual(retry.proposal.args, record.args);
        }
        assert.equal(ctx.database.getSession("poll-s1")?.collectionId, rollback ? a.id : b.id);
        assert.equal(ctx.database.listAssistantProposalReceipts(record.id, "execute").length, rollback ? 0 : 1);
      } finally {
        release();
        await Promise.allSettled([confirmation, ...(poll ? [poll] : [])]);
      }
    });
  }

  test("PIN-98 local delete batch preserves pins and dedicated revision works after final message", async () => {
    const ctx = await localContext();
    const project = ctx.database.createProject("Batch");
    const a = ctx.database.createCollection(project.id, "A");
    const b = ctx.database.createCollection(project.id, "B");
    assert.ok(a && b);
    ctx.database.saveSession({ collectionId: a.id, id: "delete-s1", page: { title: "Capture" }, pins: [{ kind: "element", selector: "h1", comment: "Keep this pin", number: 1 }] });
    const pins = ctx.database.getSession("delete-s1")!.pins;
    const record = await propose(ctx, "pinar.delete_collections", { collectionIds: [a.id, b.id] });
    const result = await step("confirm", ctx.database, record.id, at(60_000));
    assert.ok(result.kind === "ok");
    assert.equal(publicProposal(result.proposal, at(60_000)()).batch!.counts.succeeded, 2);
    assert.deepEqual(ctx.database.getSession("delete-s1")!.pins, pins);
    assert.equal(ctx.database.listAssistantProposalReceipts(record.id, "execute").length, 2);
    assert.equal(result.proposal.undo, null);
    const inbox = ctx.database.getSession("delete-s1")!.collectionId;
    const protectedProposal = await propose(ctx, "pinar.delete_collections", { collectionIds: [inbox] });
    const refused = await step("confirm", ctx.database, protectedProposal.id, at(60_000));
    assert.ok(refused.kind === "ok");
    assert.equal(publicProposal(refused.proposal, at(60_000)()).batch!.counts.failed, 1);
    assert.ok(ctx.database.getSession("delete-s1"));

    const c = ctx.database.createCollection(project.id, "C");
    const d = ctx.database.createCollection(project.id, "D");
    assert.ok(c && d);
    const parent = await propose(ctx, "pinar.delete_collections", { collectionIds: [c.id, d.id] });
    const store = localAssistantStore(ctx.database);
    await store.appendMessage({ id: ctx.turnId, threadId: ctx.threadId, role: "assistant", text: "Proposed", status: "final", ask: null, errorCode: null, createdAt: T0.toISOString() });
    const revised = await reviseProposal({ id: parent.id, removedItemKeys: [parent.display.batch!.items[0].itemKey], now: at(60_000), reader: localAssistantStateReader(ctx.database), store });
    assert.ok(revised.kind === "ok");
    assert.deepEqual(revised.proposal.args, { collectionIds: [d.id] });
    assert.equal((await store.getProposal(parent.id))!.status, "rejected");
    await assert.rejects(store.createProposal({ ...parent, id: newAssistantProposalId() }), /turn not running/);
  });

  test("a final write that fails after a delete_session rolls the delete back: the session and its screenshot stay, with no receipt", async () => {
    // ARRANGE
    const ctx = await localContext();
    const project = ctx.database.createProject("Site");
    const collection = ctx.database.createCollection(project.id, "Checkout");
    assert.ok(collection);
    const shotPath = sessionWithShot(ctx.database, collection.id, "s1");
    const record = await propose(ctx, "pinar.delete_session", { sessionId: "s1" });

    // ACT
    const result = await step("confirm", failingTransitions(ctx.database, "executed"), record.id, at(60_000));

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "failed");
    assert.ok(ctx.database.getSession("s1"), "the delete rolled back with the final write");
    assert.equal(existsSync(shotPath), true, "the screenshot is only removed after a commit");
    assert.deepEqual(ctx.database.listAssistantProposalReceipts(record.id, "execute"), []);
  });

  test("a confirmed delete_session commits the delete with its receipt, then removes the screenshot", async () => {
    // ARRANGE
    const ctx = await localContext();
    const project = ctx.database.createProject("Site");
    const collection = ctx.database.createCollection(project.id, "Checkout");
    assert.ok(collection);
    const shotPath = sessionWithShot(ctx.database, collection.id, "s1");
    const record = await propose(ctx, "pinar.delete_session", { sessionId: "s1" });

    // ACT
    const result = await step("confirm", ctx.database, record.id, at(60_000));

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executed");
    assert.equal(ctx.database.getSession("s1"), null);
    assert.equal(existsSync(shotPath), false);
    const receipts = ctx.database.listAssistantProposalReceipts(record.id, "execute");
    assert.deepEqual(receipts.map((receipt) => ({ intent: receipt.intent, item: receipt.item })), [
      { intent: { result: { ok: true } }, item: "" },
    ]);
  });

  test("move_sessions is all or nothing: a final write that fails moves none of them", async () => {
    // ARRANGE
    const ctx = await localContext();
    const project = ctx.database.createProject("Site");
    const source = ctx.database.createCollection(project.id, "Source");
    const target = ctx.database.createCollection(project.id, "Target");
    assert.ok(source && target);
    for (const id of ["s1", "s2", "s3"]) ctx.database.saveSession({ collectionId: source.id, id, page: { title: id } });
    const record = await propose(ctx, "pinar.move_sessions", { collectionId: target.id, sessionIds: ["s1", "s2", "s3"] });

    // ACT
    const result = await step("confirm", failingTransitions(ctx.database, "executed"), record.id, at(60_000));

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "failed");
    assert.deepEqual(["s1", "s2", "s3"].map((id) => ctx.database.getSession(id)?.collectionId), [source.id, source.id, source.id]);
    assert.deepEqual(ctx.database.listAssistantProposalReceipts(record.id, "execute"), []);
  });

  test("an undo whose final write fails is rolled back: the rename stays and the proposal is executed / undo_failed", async () => {
    // ARRANGE
    const ctx = await localContext();
    const project = ctx.database.createProject("Site");
    const collection = ctx.database.createCollection(project.id, "Checkout");
    assert.ok(collection);
    const record = await propose(ctx, "pinar.rename_collection", { collectionId: collection.id, name: "Payments" });
    const confirmed = await step("confirm", ctx.database, record.id, at(60_000));
    assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");

    // ACT
    const result = await step("undo", failingTransitions(ctx.database, "undone"), record.id, at(120_000));

    // ASSERT
    assert.ok(result.kind === "ok");
    assert.equal(result.proposal.status, "executed");
    assert.equal(result.proposal.errorCode, "undo_failed");
    assert.equal(ctx.database.listCollections(project.id).find((item) => item.id === collection.id)?.name, "Payments");
    assert.deepEqual(ctx.database.listAssistantProposalReceipts(record.id, "undo"), []);
  });

  // A transaction that creates a thread, waits for `barrier`, then rolls back.
  function rolledBackTransaction(database: LocalDatabase, threadId: string, barrier: Promise<void>): Promise<void> {
    return database.runAssistantTransaction(async () => {
      database.createAssistantThread({ id: threadId, now: T0.toISOString(), title: "Uncommitted" });
      await barrier;
      throw new Error("rolled back");
    });
  }

  for (const format of ["sqlite", "json"]) {
    test(`an outside read started before a transaction never sees its uncommitted thread (${format}, review #161 r4, P2)`, async () => {
      // ARRANGE
      if (format === "json") mkdirSync(join(root, "history.db"));
      const database = historyDatabase();
      const store = localAssistantStore(database);
      const threadId = newAssistantThreadId();

      // ACT: the read is issued while the gate is free, the transaction right after it.
      const read = store.getThread(threadId);
      const transaction = rolledBackTransaction(database, threadId, Promise.resolve());

      // ASSERT
      assert.equal(await read, null);
      await assert.rejects(transaction, /rolled back/);
      assert.equal(await store.getThread(threadId), null);
    });

    test(`an outside read and write during a transaction wait for it: no uncommitted data, no refusal (${format}, review #161 r4, P2)`, async () => {
      // ARRANGE
      if (format === "json") mkdirSync(join(root, "history.db"));
      const database = historyDatabase();
      const store = localAssistantStore(database);
      const threadId = newAssistantThreadId();
      let release = () => {};
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const transaction = rolledBackTransaction(database, threadId, barrier);

      // ACT
      const read = store.getThread(threadId);
      const outside = newAssistantThreadId();
      const write = store.createThread({ id: outside, now: T0.toISOString(), title: "Outside" });
      release();

      // ASSERT
      await assert.rejects(transaction, /rolled back/);
      assert.equal(await read, null);
      assert.equal((await write).id, outside);
      assert.equal((await store.getThread(outside))?.title, "Outside");
    });

    test(`a request whose body arrives after a transaction was asked for holds it back and succeeds (${format}, review #161 r4, P2)`, async () => {
      // ARRANGE
      if (format === "json") mkdirSync(join(root, "history.db"));
      const database = historyDatabase();
      let markReading = () => {};
      let release = () => {};
      const reading = new Promise<void>((resolve) => {
        markReading = resolve;
      });
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          markReading();
          await released;
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ name: "Deferred" })));
          controller.close();
        },
      });
      // ACT
      const response = handleApiRequest(new Request(`${ORIGIN}/api/projects`, { body, headers: { "content-type": "application/json" }, method: "POST" }));
      await reading;
      // Asked for while the request waits for its body: it runs after the request wrote.
      const transaction = database.runAssistantTransaction(async () => database.listProjects().some((project) => project.name === "Deferred"));
      release();
      const answered = await response;

      // ASSERT
      assert.ok(answered.ok, String(answered.status));
      assert.equal(await transaction, true, "the transaction started only after the request's write");
    });

    test(`two concurrent confirms: the one whose final write fails rolls back alone (${format}, review #161, P1)`, async () => {
      // ARRANGE
      if (format === "json") mkdirSync(join(root, "history.db"));
      const ctx = await localContext();
      const first = await propose(ctx, "pinar.create_project", { name: "Concurrent-A" });
      const second = await propose(ctx, "pinar.create_project", { name: "Concurrent-B" });
      const faulty = new Proxy(ctx.database, {
        get(target, property, receiver) {
          if (property === "transitionAssistantProposal") {
            return (input: { id: string; to: AssistantProposalStatus }) => {
              if (input.id === first.id && input.to === "executed") throw new Error("A final write failed");
              return Reflect.apply(target.transitionAssistantProposal, receiver, [input]);
            };
          }
          return Reflect.get(target, property, receiver);
        },
      });

      // ACT
      const [resultA, resultB] = await Promise.all([first, second].map((record) => step("confirm", faulty, record.id, at(60_000))));

      // ASSERT
      assert.ok(resultA.kind === "ok" && resultB.kind === "ok");
      assert.equal(resultA.proposal.status, "failed");
      assert.equal(resultB.proposal.status, "executed");
      const names = ctx.database.listProjects().map((project) => project.name);
      assert.equal(names.includes("Concurrent-A"), false);
      assert.equal(names.includes("Concurrent-B"), true, "B keeps its project");
      assert.equal(ctx.database.getAssistantProposal(second.id)?.status, "executed");
    });
  }

  test("an upload waiting while a delete_session commits keeps its new screenshot: the cleanup runs before the database is released (review #161 r9)", async () => {
    // ARRANGE: the same capture is uploaded again while the step holds the
    // database; the upload saves it as soon as the database is released.
    const ctx = await localContext();
    const project = ctx.database.createProject("Site");
    const collection = ctx.database.createCollection(project.id, "Checkout");
    assert.ok(collection);
    const shotPath = sessionWithShot(ctx.database, collection.id, "s1");
    const record = await propose(ctx, "pinar.delete_session", { sessionId: "s1" });
    let upload: Promise<unknown> = Promise.resolve();
    let uploadSawOldFile: boolean | null = null;
    const racing = new Proxy(ctx.database, {
      get(target, property, receiver) {
        if (property === "runAssistantTransaction") {
          return (run: () => Promise<unknown>, afterCommit?: () => Promise<void>) => {
            const transaction = target.runAssistantTransaction(run, afterCommit);
            // Queued behind the step, from outside its context.
            upload = target.withHistory(() => {
              uploadSawOldFile = existsSync(shotPath);
              writeFileSync(shotPath, "replacement png");
              target.saveSession({ collectionId: collection.id, id: "s1", page: { title: "Uploaded again", url: "https://example.test/s1" }, shotId: "s1", shotPath });
            });
            return transaction;
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });

    // ACT
    const result = await step("confirm", racing, record.id, at(60_000));
    await upload;

    // ASSERT
    assert.ok(result.kind === "ok" && result.proposal.status === "executed", JSON.stringify(result));
    assert.equal(ctx.database.getSession("s1")?.page.title, "Uploaded again");
    assert.equal(uploadSawOldFile, false, "the upload waited for the cleanup of the deleted session's file");
    assert.ok(existsSync(shotPath), "the capture uploaded again keeps its screenshot");
  });

  test("the cleanup after a deleted row keeps a file a live session saved again under the same id references (review #161 r9)", async () => {
    // ARRANGE: the session was deleted, then saved again with the same file.
    const ctx = await localContext();
    const project = ctx.database.createProject("Site");
    const collection = ctx.database.createCollection(project.id, "Checkout");
    assert.ok(collection);
    const shotPath = sessionWithShot(ctx.database, collection.id, "s1");
    const deleted = ctx.database.getSession("s1");
    assert.ok(deleted);
    assert.ok(ctx.database.deleteSession("s1"));
    ctx.database.saveSession({ collectionId: collection.id, id: "s1", page: { title: "Uploaded again", url: "https://example.test/s1" }, shotId: "s1", shotPath });

    // ACT
    await removeSessionShotFile(ctx.database, deleted, { rowDeleted: true });

    // ASSERT
    assert.ok(existsSync(shotPath));
  });

  // ---------- padded arguments (review #161 r10) ----------

  test("reorder_collections with a spaced parentId: confirmed, then undone at once (review #161 r10)", async () => {
    // ARRANGE: the reviewer's case.
    const ctx = await localContext();
    const project = ctx.database.createProject("Parent check");
    const a = ctx.database.createCollection(project.id, "A");
    const b = ctx.database.createCollection(project.id, "B");
    assert.ok(a && b);
    const record = await propose(ctx, "pinar.reorder_collections", { items: [{ id: a.id, parentId: null }, { id: b.id, parentId: ` ${a.id} ` }], projectId: project.id });

    // ACT
    const confirmed = await step("confirm", ctx.database, record.id, at(60_000));
    const undone = await step("undo", ctx.database, record.id, at(120_000));

    // ASSERT
    assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed", JSON.stringify(confirmed));
    assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
    assert.equal(ctx.database.listCollections(project.id).find((collection) => collection.id === b.id)?.parentId ?? null, null);
  });

  interface PaddedWorkspace {
    a: string;
    b: string;
    batchId: string;
    commentId: string;
    projectId: string;
    projectIds: string[];
  }

  const pad = (id: string) => ` ${id} `;
  const PIN = { comment: "note", id: "pin_1", kind: "element", number: 1, pinId: "pin_1" };

  // Every reversible tool whose undo plan is predicted, with every id and text padded.
  const PADDED_CASES: Array<[string, (w: PaddedWorkspace) => Record<string, unknown>]> = [
    ["pinar.add_pin_comment", () => ({ body: " Recheck ", pinId: pad("pin_1"), sessionId: pad("s1") })],
    ["pinar.create_batch", () => ({ label: " Release " })],
    ["pinar.create_collection", (w) => ({ name: " Billing ", parentId: pad(w.a), projectId: pad(w.projectId) })],
    ["pinar.create_pin", () => ({ comment: " Wrong total ", sessionId: pad("s1") })],
    ["pinar.create_project", () => ({ name: " Mobile " })],
    ["pinar.create_session", (w) => ({ collectionId: pad(w.b), page: { title: " Pricing ", url: "https://example.test/pricing" } })],
    ["pinar.edit_pin_comment", (w) => ({ body: " Fine now ", commentId: pad(w.commentId), pinId: pad("pin_1"), sessionId: pad("s1") })],
    ["pinar.move_session", (w) => ({ collectionId: pad(w.b), sessionId: pad("s2") })],
    ["pinar.move_sessions", (w) => ({ collectionId: pad(w.b), sessionIds: [pad("s2"), pad("s3")] })],
    ["pinar.reorder_collections", (w) => ({ items: [{ id: pad(w.b), parentId: null }, { id: pad(w.a), parentId: pad(w.b) }], projectId: pad(w.projectId) })],
    ["pinar.reorder_projects", (w) => ({ ids: [...w.projectIds].reverse().map(pad) })],
    ["pinar.reorder_sessions", (w) => ({ collectionId: pad(w.a), ids: [pad("s3"), pad("s1"), pad("s2")] })],
    ["pinar.rename_batch", (w) => ({ batchId: pad(w.batchId), label: " Sprint 13 " })],
    ["pinar.rename_collection", (w) => ({ collectionId: pad(w.a), name: " Payments " })],
    ["pinar.rename_project", (w) => ({ name: " Web ", projectId: pad(w.projectId) })],
  ];

  for (const [tool, argsOf] of PADDED_CASES) {
    test(`${tool} with padded ids and text: its predicted undo matches the stored state, so an immediate undo succeeds (review #161 r10)`, async () => {
      // ARRANGE
      const ctx = await localContext();
      const project = ctx.database.createProject("Site");
      const a = ctx.database.createCollection(project.id, "Checkout");
      const b = ctx.database.createCollection(project.id, "Onboarding");
      assert.ok(a && b);
      ctx.database.saveSession({ collectionId: a.id, id: "s1", page: { title: "s1" }, pins: [PIN] });
      for (const id of ["s2", "s3"]) ctx.database.saveSession({ collectionId: a.id, id, page: { title: id } });
      const comment = ctx.database.addPinComment("s1", "pin_1", "Off on mobile", null);
      const batch = ctx.database.createBatch("Sprint 12");
      const workspace: PaddedWorkspace = {
        a: a.id,
        b: b.id,
        batchId: batch.id,
        commentId: comment.id,
        projectId: project.id,
        projectIds: ctx.database.listProjects().map((item) => item.id),
      };
      const record = await propose(ctx, tool, argsOf(workspace));

      // ACT
      const confirmed = await step("confirm", ctx.database, record.id, at(60_000));
      const undone = await step("undo", ctx.database, record.id, at(120_000));

      // ASSERT
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed" && confirmed.proposal.undo, `${tool}: ${JSON.stringify(confirmed)}`);
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", `${tool}: ${JSON.stringify(undone)}`);
    });
  }
});

describe("localAssistantDeps code-mode switch", () => {
  let root = "";
  let previousHome: string | undefined;
  let previousFlag: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.PINAR_HOME;
    previousFlag = process.env.PINAR_ASSISTANT_CODE_MODE;
    root = await mkdtemp(join(tmpdir(), "pinar-local-code-mode-"));
    process.env.PINAR_HOME = root;
    delete process.env.PINAR_ASSISTANT_CODE_MODE;
    resetLocalApiForTests();
  });

  afterEach(async () => {
    resetLocalApiForTests();
    if (previousFlag === undefined) delete process.env.PINAR_ASSISTANT_CODE_MODE;
    else process.env.PINAR_ASSISTANT_CODE_MODE = previousFlag;
    if (previousHome === undefined) delete process.env.PINAR_HOME;
    else process.env.PINAR_HOME = previousHome;
    await releaseClosedDatabases();
    await rm(root, { force: true, recursive: true });
  });

  test('"on" enables code mode; absent, "off" and any other value keep it off', () => {
    const cases: Array<{ expected: boolean; value?: string }> = [
      { expected: true, value: "on" },
      { expected: false },
      { expected: false, value: "off" },
      { expected: false, value: "ON" },
      { expected: false, value: "true" },
      { expected: false, value: "" },
    ];
    for (const item of cases) {
      if (item.value === undefined) delete process.env.PINAR_ASSISTANT_CODE_MODE;
      else process.env.PINAR_ASSISTANT_CODE_MODE = item.value;
      assert.equal(localAssistantDeps(new Request(ORIGIN)).codeMode, item.expected, String(item.value));
    }
  });
});
