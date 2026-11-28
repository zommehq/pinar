import { reviseProposal } from "./batch-revision";
import { publicProposal } from "./proposals";
// Cloud receipts of a proposal's effect (#161): the D1 binding that commits
// a receipt with each write proving the effect (receiptD1), and the Cloud
// writer that confirms and undoes proposals through the real Cloud MCP
// handlers over a migrated SQLite-as-D1 database with injected faults.

import assert from "node:assert/strict";
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { createClient } from "@libsql/client";
import {
  cloudAssistantProposalWriter,
  cloudAssistantStateReader,
  cloudAssistantToolHost,
  handleCloudApiRequest,
  seedCloudWebSessionForTests,
  resetCloudMemoryStateForTests,
  setCloudNowForTests,
  type CloudEnv,
  type Principal,
} from "../cloud-api";
import { createLibsqlD1 } from "../edger/libsql-d1";
import { CLOUD_EFFECT_TABLES, receiptD1, type CloudEffectReceipt } from "./effects-cloud";
import {
  ASSISTANT_EXECUTING_STALE_MS,
  ASSISTANT_PROPOSAL_TTL_MS,
  confirmProposal,
  newAssistantProposalId,
  prepareProposal,
  recoverProposal,
  undoProposal,
  type AssistantProposalRecord,
  type AssistantProposalWriter,
} from "./proposals";
import { newAssistantMessageId, newAssistantThreadId, type AssistantProposalIntent, type AssistantProposalReceiptPhase, type AssistantStore } from "./store";
import { cloudAssistantStore, type AssistantD1Database, type AssistantD1Statement } from "./store-cloud";
import { ASSISTANT_TOOL_POLICY } from "./tool-policy";
import type { AssistantToolHost } from "./tools";

const NOW = "2026-10-29T12:00:00.000Z";
const T0 = Date.parse(NOW);
const at = (ms: number) => () => new Date(T0 + ms);
const MINUTE = 60_000;
const STALE = MINUTE + ASSISTANT_EXECUTING_STALE_MS + 1;
const ORIGIN = "https://pinar.test";

// ---------- SQLite as D1 ----------

function binding(value: unknown): SQLQueryBindings {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") return value;
  if (value instanceof Uint8Array) return value;
  return String(value);
}

// batch() runs in a transaction and rolls back on error, as D1 does;
// failWhen injects a fault into a statement before it runs.
function sqliteD1(db: Database, failWhen: (sql: string, values: SQLQueryBindings[]) => boolean = () => false): AssistantD1Database {
  const statement = (query: string, values: SQLQueryBindings[]) => ({
    async all() {
      if (failWhen(query, values)) throw new Error("injected D1 failure");
      return { results: db.query<Record<string, unknown>, SQLQueryBindings[]>(query).all(...values) };
    },
    bind(...next: unknown[]) {
      return statement(query, next.map(binding));
    },
    async first() {
      if (failWhen(query, values)) throw new Error("injected D1 failure");
      return db.query<Record<string, unknown>, SQLQueryBindings[]>(query).get(...values) ?? null;
    },
    async run() {
      if (failWhen(query, values)) throw new Error("injected D1 failure");
      const results = db.query<Record<string, unknown>, SQLQueryBindings[]>(query).all(...values);
      return { meta: { changes: db.query<{ changes: number }, []>("SELECT changes() AS changes").get()?.changes ?? 0 }, results };
    },
  });
  // Batches run one at a time, as D1 serializes them (a step's concurrent
  // reads each run in their own batch).
  let queue: Promise<unknown> = Promise.resolve();
  const runBatch = async (statements: AssistantD1Statement[]) => {
    db.exec("BEGIN");
    try {
      const results = [];
      for (const item of statements) results.push(await item.run());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return {
    batch(statements) {
      const next = queue.then(() => runBatch(statements));
      queue = next.catch(() => undefined);
      return next;
    },
    prepare(query) {
      return statement(query, []);
    },
  };
}

function migrationSql(): string[] {
  const directory = new URL("../../../migrations/", import.meta.url);
  return readdirSync(directory).filter((name) => name.endsWith(".sql")).sort().map((file) => readFileSync(new URL(file, directory), "utf8"));
}

function migratedDatabase(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const sql of migrationSql()) db.exec(sql);
  return db;
}

function seedWorkspace(db: Database) {
  db.run("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('usr_a', 'a@example.test', 'pro', 1, 'active', ?, ?)", [NOW, NOW]);
  db.run("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_a', 'usr_a', 'Site', ?, ?)", [NOW, NOW]);
  for (const [id, name] of [["collection_a", "Checkout"], ["collection_b", "Onboarding"]]) {
    db.run("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, 'project_a', 'usr_a', ?, ?, ?)", [id, name, NOW, NOW]);
  }
  ["session_1", "session_2", "session_3"].forEach((id, position) => {
    db.run(
      "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) VALUES (?, ?, ?, ?, '', 0, '[]', ?, 'usr_a', 'pro', 1, 1, 'collection_a', ?)",
      [id, `https://example.test/${id}`, id, id, NOW, position],
    );
  });
}

const PRINCIPAL: Principal = { email: "a@example.test", id: "usr_a", isPermanent: true, kind: "account", plan: "pro" };

// A proposal of a running turn, prepared over the Cloud reader like the turn's sink.
async function propose(env: CloudEnv, store: AssistantStore, tool: string, args: Record<string, unknown>): Promise<AssistantProposalRecord> {
  const threadId = newAssistantThreadId();
  await store.createThread({ id: threadId, now: NOW, title: "t" });
  const turnId = newAssistantMessageId();
  assert.equal(await store.startTurn({ ask: null, createdAt: NOW, errorCode: null, id: turnId, role: "assistant", status: "running", text: "", threadId }), true);
  const prepared = await prepareProposal({ args, reader: cloudAssistantStateReader(env, PRINCIPAL), tool });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const record: AssistantProposalRecord = {
    args,
    createdAt: NOW,
    display: prepared.prepared.display,
    errorCode: null,
    executedAt: null,
    expiresAt: new Date(T0 + ASSISTANT_PROPOSAL_TTL_MS).toISOString(),
    fingerprint: prepared.prepared.fingerprint,
    id: newAssistantProposalId(),
    messageId: turnId,
    result: null,
    risk: prepared.prepared.risk,
    status: "proposed",
    summary: prepared.prepared.summary,
    threadId,
    tool,
    undo: null,
    undoExpiresAt: null,
    updatedAt: NOW,
  };
  await store.createProposal(record);
  return record;
}

// The confirm and undo routes never use the host when a writer is given.
const UNUSED_HOST: AssistantToolHost = {
  async callTool() {
    throw new Error("the writer runs the calls");
  },
};

interface CloudContext {
  d1: AssistantD1Database;
  db: Database;
  env: CloudEnv;
  // When it returns true, the statement fails before it runs.
  fault: { when: (sql: string, values: SQLQueryBindings[]) => boolean };
  store: AssistantStore;
  writer: AssistantProposalWriter;
}

function cloudContext(): CloudContext {
  const db = migratedDatabase();
  seedWorkspace(db);
  const fault = { when: (_sql: string, _values: SQLQueryBindings[]) => false };
  const d1 = sqliteD1(db, (sql, values) => fault.when(sql, values));
  const env: CloudEnv = { DB: d1, DEPLOYMENT_ENV: "staging" };
  const writer = cloudAssistantProposalWriter(env, PRINCIPAL, ORIGIN);
  assert.ok(writer);
  return { d1, db, env, fault, store: cloudAssistantStore(env, PRINCIPAL.id), writer };
}

function step(ctx: CloudContext, action: "confirm" | "undo", id: string, now: () => Date) {
  const input = { host: UNUSED_HOST, id, now, reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: ctx.writer };
  return action === "confirm" ? confirmProposal(input) : undoProposal(input);
}

// The final write of a step: the transition to `to` (the claim never sets executed_at).
const finalWrite = (to: "executed" | "undone" | "failed") => (sql: string, values: SQLQueryBindings[]) =>
  sql.startsWith("UPDATE assistant_proposals SET status = ?") && values[0] === to;

function receiptRows(db: Database, proposalId: string) {
  return db.query<{ intent_json: string | null; item: string; phase: string }, [string]>(
    "SELECT phase, item, intent_json FROM assistant_proposal_receipts WHERE proposal_id = ? ORDER BY item",
  ).all(proposalId);
}

// The id of the session a create_session call returned.
function sessionIdOf(result: unknown): string {
  if (typeof result !== "object" || result === null || !("session" in result)) return "";
  const session: unknown = result.session;
  return typeof session === "object" && session !== null && "id" in session && typeof session.id === "string" ? session.id : "";
}

const sessionCollection = (db: Database, id: string) =>
  db.query<{ collection_id: string }, [string]>("SELECT collection_id FROM sessions WHERE id = ?").get(id)?.collection_id ?? null;

// ---------- receiptD1 ----------

describe("receiptD1", () => {
  beforeEach(() => {
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });

  afterEach(() => resetCloudMemoryStateForTests());

  const LEASE = "als_test_lease";

  // A stored proposal claimed with LEASE, for the receipts and the guards.
  async function claimed(env: CloudEnv, tool = "pinar.rename_project", args: Record<string, unknown> = { name: "Web", projectId: "project_a" }): Promise<AssistantProposalRecord> {
    const store = cloudAssistantStore(env, PRINCIPAL.id);
    const record = await propose(env, store, tool, args);
    const claim = await store.transitionProposal({ from: ["proposed"], id: record.id, now: NOW, patch: { leaseId: LEASE }, to: "executing" });
    assert.ok(claim);
    return claim;
  }

  // The targets the unit tests write (cloudEffectTargets gives them from the arguments).
  const TARGETS = ["collection_a", "project_a", "project_b", "project_missing"];

  function effect(proposalId: string, tool: string, createdId: string | null, committed: string[], leaseId = LEASE, targetIds = TARGETS): CloudEffectReceipt {
    const intent: AssistantProposalIntent = { result: { ok: true } };
    const phase: AssistantProposalReceiptPhase = "execute";
    return {
      createdId,
      deadlineAt: T0 + MINUTE,
      leaseId,
      now: () => new Date(T0),
      onIntentCommitted: () => {
        committed.push("intent");
      },
      onStateChanged: () => {
        committed.push("state_changed");
      },
      ownerId: PRINCIPAL.id,
      preconditions: () => ({ commit() {}, head: [], tail: [] }),
      receipt: { contents: async () => ({ intent, undo: null }), item: "", phase, proposalId },
      targetIds,
      tool,
    };
  }

  test("a write on the tool's table that does not bind the target proves nothing and is not guarded (review #161 r2, P2)", async () => {
    // ARRANGE: a setup write (the default Inbox) on the table delete_collection proves.
    const ctx = cloudContext();
    const record = await claimed(ctx.env);
    const db = receiptD1(sqliteD1(ctx.db), effect(record.id, "pinar.delete_collection", null, [], LEASE, ["collection_a"]));

    // ACT
    await db.prepare("INSERT INTO collections (id, project_id, owner_id, name, is_protected, created_at, updated_at) VALUES (?, 'project_a', 'usr_a', 'Inbox', 1, ?, ?)")
      .bind("collection_inbox", NOW, NOW).run();
    await db.prepare("UPDATE collections SET name = ? WHERE id = ?").bind("x", "collection_missing").run();

    // ASSERT
    assert.deepEqual(receiptRows(ctx.db, record.id), [], "neither the setup write nor a write elsewhere proves the delete");
    await db.prepare("DELETE FROM collections WHERE id = ? AND owner_id = ?").bind("collection_b", "usr_a").run();
    assert.deepEqual(receiptRows(ctx.db, record.id), [], "a delete of another collection proves nothing either");
    await assert.rejects(db.prepare("DELETE FROM collections WHERE id = ? AND owner_id = ?").bind("collection_a", "usr_b").run(), /The state changed/);
  });

  const position = (db: Database, id: string) =>
    db.query<{ position: number }, [string]>("SELECT position FROM sessions WHERE id = ?").get(id)?.position ?? null;

  test("a batch writing the tool's tables commits with its receipt; a read or a write elsewhere carries none", async () => {
    // ARRANGE
    const ctx = cloudContext();
    const record = await claimed(ctx.env);
    const committed: string[] = [];
    const db = receiptD1(sqliteD1(ctx.db), effect(record.id, "pinar.rename_project", null, committed));

    // ACT + ASSERT: a read and a write on another table leave no receipt.
    assert.ok(await db.prepare("SELECT * FROM projects WHERE id = ?").bind("project_a").first());
    await db.prepare("UPDATE collections SET name = ? WHERE id = ?").bind("Renamed", "collection_a").run();
    assert.deepEqual(receiptRows(ctx.db, record.id), []);
    const result = await db.batch([
      db.prepare("UPDATE projects SET name = ? WHERE id = ?").bind("Web", "project_a"),
      db.prepare("UPDATE batches SET label = ? WHERE id = ?").bind("x", "batch_missing"),
    ]);

    // The batch's own results come back without the guards' and the receipt's.
    assert.ok(Array.isArray(result));
    assert.equal(result.length, 2);
    assert.deepEqual(receiptRows(ctx.db, record.id), [{ intent_json: JSON.stringify({ result: { ok: true } }), item: "", phase: "execute" }]);
    assert.deepEqual(committed, ["intent"]);
  });

  test("a write on the tool's tables that changes no row aborts its whole batch, with no receipt", async () => {
    // ARRANGE: session_3 left collection_a before the reorder ran (review #161, P2).
    const ctx = cloudContext();
    const record = await claimed(ctx.env, "pinar.reorder_sessions", { collectionId: "collection_a", ids: ["session_2", "session_1", "session_3"] });
    ctx.db.run("UPDATE sessions SET collection_id = 'collection_b' WHERE id = 'session_3'");
    const db = receiptD1(sqliteD1(ctx.db), effect(record.id, "pinar.reorder_sessions", null, []));
    const update = "UPDATE sessions SET position = ? WHERE id = ? AND collection_id = ? AND user_id = ?";

    // ACT
    await assert.rejects(db.batch([
      db.prepare(update).bind(0, "session_2", "collection_a", "usr_a"),
      db.prepare(update).bind(1, "session_1", "collection_a", "usr_a"),
      db.prepare(update).bind(2, "session_3", "collection_a", "usr_a"),
    ]), /The state changed/);

    // ASSERT: nothing changed, not even the first two positions.
    assert.deepEqual(["session_1", "session_2", "session_3"].map((id) => position(ctx.db, id)), [0, 1, 2]);
    assert.deepEqual(receiptRows(ctx.db, record.id), []);
  });

  test("a step whose proposal left the step's status writes nothing, even with its lease (review #161 r5, P1)", async () => {
    // ARRANGE: the proposal was settled failed without changing its lease.
    const ctx = cloudContext();
    const record = await claimed(ctx.env);
    ctx.db.run("UPDATE assistant_proposals SET status = 'failed' WHERE id = ?", [record.id]);
    const db = receiptD1(sqliteD1(ctx.db), effect(record.id, "pinar.rename_project", null, []));

    // ACT
    await assert.rejects(db.prepare("UPDATE projects SET name = ? WHERE id = ?").bind("Web", "project_a").run(), /The state changed/);

    // ASSERT
    assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM projects WHERE id = 'project_a'").get()?.name, "Site");
    assert.deepEqual(receiptRows(ctx.db, record.id), []);
  });

  test("a step that lost its lease writes nothing", async () => {
    // ARRANGE
    const ctx = cloudContext();
    const record = await claimed(ctx.env);
    const db = receiptD1(sqliteD1(ctx.db), effect(record.id, "pinar.rename_project", null, [], "als_old_lease"));

    // ACT
    await assert.rejects(db.prepare("UPDATE projects SET name = ? WHERE id = ?").bind("Web", "project_a").run(), /The state changed/);

    // ASSERT
    assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM projects WHERE id = 'project_a'").get()?.name, "Site");
    assert.deepEqual(receiptRows(ctx.db, record.id), []);
  });

  test("a batch that fails writes neither the effect nor its receipt", async () => {
    // ARRANGE
    const ctx = cloudContext();
    const record = await claimed(ctx.env);
    ctx.fault.when = (sql) => sql.startsWith("INSERT INTO assistant_proposal_receipts");
    const db = receiptD1(ctx.d1, effect(record.id, "pinar.rename_project", null, []));

    // ACT
    await assert.rejects(db.prepare("UPDATE projects SET name = ? WHERE id = ?").bind("Web", "project_a").run());

    // ASSERT
    assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM projects WHERE id = 'project_a'").get()?.name, "Site");
    assert.deepEqual(receiptRows(ctx.db, record.id), []);
  });

  test("a creation is proven only by the write that binds its id", async () => {
    // ARRANGE
    const ctx = cloudContext();
    const record = await claimed(ctx.env);
    const db = receiptD1(sqliteD1(ctx.db), effect(record.id, "pinar.create_project", "project_new", []));
    const insert = "INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, 'usr_a', ?, ?, ?)";

    // ACT + ASSERT
    await db.prepare(insert).bind("project_inbox", "Inbox", NOW, NOW).run();
    assert.deepEqual(receiptRows(ctx.db, record.id), [], "another project of the same call is not the created one");
    await db.prepare(insert).bind("project_new", "Mobile", NOW, NOW).run();
    assert.equal(receiptRows(ctx.db, record.id).length, 1);
  });

  test("over libSQL the guards abort a batch whose write changed no row or whose lease is gone, and the receipt lands otherwise", async () => {
    // ARRANGE
    const client = createClient({ url: "file::memory:" });
    try {
      for (const sql of migrationSql()) await client.executeMultiple(sql);
      await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('usr_a', 'a@example.test', 'pro', 1, 'active', 'now', 'now')");
      await client.execute("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_a', 'usr_a', 'Site', 'now', 'now')");
      await client.execute("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_b', 'usr_a', 'Blog', 'now', 'now')");
      const env: CloudEnv = { DB: createLibsqlD1(client) };
      const record = await claimed(env);
      const db = receiptD1(createLibsqlD1(client), effect(record.id, "pinar.rename_project", null, []));
      const stale = receiptD1(createLibsqlD1(client), effect(record.id, "pinar.rename_project", null, [], "als_old_lease"));
      const receipts = async () => (await client.execute({ args: [record.id], sql: "SELECT item FROM assistant_proposal_receipts WHERE proposal_id = ?" })).rows.length;
      const name = async (id: string) => (await client.execute({ args: [id], sql: "SELECT name FROM projects WHERE id = ?" })).rows[0]?.name;
      const rename = "UPDATE projects SET name = ? WHERE id = ?";

      // ACT + ASSERT
      await assert.rejects(db.batch([db.prepare(rename).bind("Web", "project_b"), db.prepare(rename).bind("Web", "project_missing")]), /The state changed/);
      assert.equal(await name("project_b"), "Blog", "the first write rolled back with the batch");
      await assert.rejects(stale.prepare(rename).bind("Web", "project_a").run(), /The state changed/);
      assert.equal(await name("project_a"), "Site");
      assert.equal(await receipts(), 0);
      const result = await db.prepare(rename).bind("Web", "project_a").run();
      assert.equal(result.meta?.changes, 1);
      assert.equal(await receipts(), 1);
    } finally {
      client.close();
    }
  });

  test("every proposal tool and every undo call has the tables that prove its effect", () => {
    const proposalTools = Object.entries(ASSISTANT_TOOL_POLICY)
      .filter(([, policy]) => policy.kind === "write" && policy.assistant === "include")
      .map(([name]) => name);
    // pinar.move_sessions runs as pinar.move_session calls; undo calls are proposal tools too.
    assert.deepEqual(Object.keys(CLOUD_EFFECT_TABLES).sort(), [...proposalTools].sort());
    assert.ok(Object.values(CLOUD_EFFECT_TABLES).every((tables) => tables.length > 0));
  });
});


// ---------- the Cloud writer ----------

describe("cloudAssistantProposalWriter", () => {
  beforeEach(() => {
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });

  afterEach(() => resetCloudMemoryStateForTests());

  test("delete_session whose final write fails after the D1 delete: its receipt settles it executed", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.delete_session", { sessionId: "session_2" });
      let failures = 0;
      ctx.fault.when = (sql, values) => finalWrite("executed")(sql, values) && failures++ === 0;

      // ACT
      const result = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "executed");
      assert.equal(result.proposal.errorCode, null);
      assert.equal(failures, 2, "the first final write failed, the recovery's landed");
      assert.equal(sessionCollection(ctx.db, "session_2"), null, "the session is gone");
      assert.deepEqual(receiptRows(ctx.db, record.id).map((row) => [row.phase, row.item]), [["execute", ""]]);
    } finally {
      ctx.db.close();
    }
  });

  test("create_project whose process dies after the INSERT: past the stale limit it is executed with the created id, and undo deletes it", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.create_project", { name: "Mobile" });
      ctx.fault.when = (sql, values) => finalWrite("executed")(sql, values) || finalWrite("failed")(sql, values);
      await assert.rejects(step(ctx, "confirm", record.id, at(MINUTE)));
      ctx.fault.when = () => false;
      const created = ctx.db.query<{ id: string }, []>("SELECT id FROM projects WHERE name = 'Mobile'").all();
      assert.equal(created.length, 1, "the effect committed");
      const stuck = await ctx.store.getProposal(record.id);
      assert.ok(stuck);
      assert.equal(stuck.status, "executing");

      // ACT
      const recovered = await recoverProposal({ now: at(STALE)(), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), record: stuck, store: ctx.store });

      // ASSERT
      assert.equal(recovered.status, "executed");
      assert.deepEqual(recovered.result, { id: created[0].id });
      assert.deepEqual(recovered.undo?.calls, [{ args: { projectId: created[0].id }, tool: "pinar.delete_project" }]);
      const undone = await step(ctx, "undo", record.id, at(STALE));
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.equal(ctx.db.query<{ id: string }, []>("SELECT id FROM projects WHERE name = 'Mobile'").all().length, 0);
    } finally {
      ctx.db.close();
    }
  });

  test("move_sessions interrupted after two moves: the receipts name exactly the moved sessions; recovery records them with the undo of those two", async () => {
    // ARRANGE: the third move and everything after it fails (the worker died).
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_1", "session_2", "session_3"] });
      let dead = false;
      ctx.fault.when = (sql, values) => {
        if (sql.startsWith("UPDATE sessions SET collection_id") && values.includes("session_3")) dead = true;
        return dead;
      };
      await assert.rejects(step(ctx, "confirm", record.id, at(MINUTE)));
      ctx.fault.when = () => false;
      const stuck = await ctx.store.getProposal(record.id);
      assert.ok(stuck);

      // ACT
      const recovered = await recoverProposal({ now: at(STALE)(), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), record: stuck, store: ctx.store });

      // ASSERT
      assert.deepEqual(receiptRows(ctx.db, record.id).map((row) => row.item), ["session_1", "session_2"]);
      assert.deepEqual(["session_1", "session_2", "session_3"].map((id) => sessionCollection(ctx.db, id)), ["collection_b", "collection_b", "collection_a"]);
      assert.equal(recovered.status, "executed");
      assert.deepEqual(batchCounts(recovered.result), { failed: 1, moved: 2 });
      // Each move's receipt holds its own inverse: the undo returns exactly those two.
      const undone = await step(ctx, "undo", record.id, at(STALE));
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.deepEqual(["session_1", "session_2", "session_3"].map((id) => sessionCollection(ctx.db, id)), ["collection_a", "collection_a", "collection_a"]);
    } finally {
      ctx.db.close();
    }
  });

  test("create_session whose final write is lost, then gains a manual pin: the recovered undo is refused as stale (review #161, P1)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.create_session", { collectionId: "collection_a", page: { title: "Assistant created", url: "https://example.test/new" } });
      ctx.fault.when = (sql, values) => finalWrite("executed")(sql, values) || finalWrite("failed")(sql, values);
      await assert.rejects(step(ctx, "confirm", record.id, at(MINUTE)));
      ctx.fault.when = () => false;
      const created = ctx.db.query<{ id: string }, []>("SELECT id FROM sessions WHERE title = 'Assistant created'").get();
      assert.ok(created);
      ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = ?", [JSON.stringify([{ comment: "New manual work", id: "new_pin", kind: "element", number: 1, pinId: "new_pin" }]), created.id]);
      const stuck = await ctx.store.getProposal(record.id);
      assert.ok(stuck);

      // ACT
      const recovered = await recoverProposal({ now: at(STALE)(), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), record: stuck, store: ctx.store });
      const undone = await step(ctx, "undo", record.id, at(STALE));

      // ASSERT
      assert.equal(recovered.status, "executed");
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.ok(ctx.db.query("SELECT id FROM sessions WHERE id = ?").get(created.id), "the session and its new pin survive");
    } finally {
      ctx.db.close();
    }
  });

  test("a crash between the effect and every write after it still recovers the undo, committed with the effect (review #161 r2, P1)", async () => {
    // ARRANGE: after the rename batch, every write fails (the worker died).
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.rename_project", { name: " Web ", projectId: "project_a" });
      let dead = false;
      ctx.fault.when = (sql) => {
        if (dead && !sql.trimStart().startsWith("SELECT")) return true;
        if (sql.startsWith("INSERT INTO assistant_proposal_receipts")) dead = true;
        return false;
      };
      await assert.rejects(step(ctx, "confirm", record.id, at(MINUTE)));
      ctx.fault.when = () => false;
      assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM projects WHERE id = 'project_a'").get()?.name, "Web");
      const stuck = await ctx.store.getProposal(record.id);
      assert.ok(stuck);
      assert.equal(stuck.status, "executing");

      // ACT
      const recovered = await recoverProposal({ now: at(STALE)(), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), record: stuck, store: ctx.store });
      const undone = await step(ctx, "undo", record.id, at(STALE));

      // ASSERT
      assert.equal(recovered.status, "executed");
      assert.ok(recovered.undo);
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM projects WHERE id = 'project_a'").get()?.name, "Site");
    } finally {
      ctx.db.close();
    }
  });

  test("the undo plan committed with each effect equals the one read after it, for every tool whose outcome the arguments decide", async () => {
    // ARRANGE: one proposal per predictable reversible tool, confirmed normally.
    const cases: Array<[string, Record<string, unknown>]> = [
      ["pinar.add_pin_comment", { body: "  Recheck ", pinId: "pin_1", sessionId: "session_1" }],
      ["pinar.create_batch", { label: " Release " }],
      ["pinar.create_collection", { name: " Billing ", parentId: "collection_a", projectId: "project_a" }],
      ["pinar.create_pin", { comment: " Wrong total ", sessionId: "session_1" }],
      ["pinar.create_project", { name: " Mobile " }],
      ["pinar.create_session", { collectionId: "collection_b", page: { title: " Pricing ", url: "https://example.test/pricing" } }],
      ["pinar.create_session", { page: { title: " Default Inbox ", url: "https://example.test/inbox" } }],
      ["pinar.edit_pin_comment", { body: " Fine now ", commentId: "comment_1", pinId: "pin_1", sessionId: "session_1" }],
      ["pinar.move_session", { collectionId: "collection_b", sessionId: "session_2" }],
      ["pinar.reorder_collections", { items: [{ id: "collection_b", parentId: null }, { id: "collection_a", parentId: "collection_b" }], projectId: "project_a" }],
      ["pinar.reorder_projects", { ids: ["project_a"] }],
      ["pinar.reorder_sessions", { collectionId: "collection_a", ids: ["session_3", "session_1", "session_2"] }],
      ["pinar.rename_batch", { batchId: "batch_1", label: " Sprint 13 " }],
      ["pinar.rename_collection", { collectionId: "collection_a", name: " Payments " }],
      ["pinar.rename_project", { name: " Web ", projectId: "project_a" }],
      ["pinar.update_preferences", { includeScreenshot: false, language: "pt" }],
      ["pinar.update_preferences", { captureDestination: { collectionId: "collection_b", projectId: "project_a" }, handoffMode: "full" }],
    ];
    for (const [tool, args] of cases) {
      const ctx = cloudContext();
      try {
        ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = 'session_1'", [JSON.stringify([{ comment: "note", id: "pin_1", kind: "element", number: 1, pinId: "pin_1" }])]);
        ctx.db.run("INSERT INTO pin_comments (id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at) VALUES ('comment_1', 'session_1', 'pin_1', 'usr_a', 'A', 'human', 'Off on mobile', ?)", [NOW]);
        ctx.db.run("INSERT INTO batches (id, user_id, label, started_at) VALUES ('batch_1', 'usr_a', 'Sprint 12', ?)", [NOW]);
        // Every project of the account, so the reorder lists all of them.
        await cloudAssistantStateReader(ctx.env, PRINCIPAL).projectOrder();
        const order = await cloudAssistantStateReader(ctx.env, PRINCIPAL).projectOrder();
        const record = await propose(ctx.env, ctx.store, tool, tool === "pinar.reorder_projects" ? { ids: [...order].reverse() } : args);

        // ACT
        const result = await step(ctx, "confirm", record.id, at(MINUTE));

        // ASSERT
        assert.ok(result.kind === "ok" && result.proposal.status === "executed", `${tool}: ${JSON.stringify(result)}`);
        const rows = ctx.db.query<{ undo_json: string | null }, [string]>("SELECT undo_json FROM assistant_proposal_receipts WHERE proposal_id = ? AND phase = 'execute'").all(record.id);
        assert.equal(rows.length, 1, tool);
        assert.ok(result.proposal.undo, tool);
        assert.deepEqual(JSON.parse(rows[0].undo_json ?? "null"), result.proposal.undo, tool);
        // The plan computed before the effect matches the state right after
        // it: the undo is not stale.
        const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));
        assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", `${tool}: ${JSON.stringify(undone)}`);
      } finally {
        ctx.db.close();
      }
    }
  });

  for (const [tool, args] of [
    ["pinar.create_pin", { comment: "review pin", sessionId: "session_1" }],
    ["pinar.create_session", { page: { title: "review default inbox", url: "https://example.test/new" } }],
  ] satisfies Array<[string, Record<string, unknown>]>) {
    test(`${tool} whose handler decides part of the outcome keeps its undo after the final write is lost (review #161 r3)`, async () => {
      // ARRANGE
      const ctx = cloudContext();
      try {
        const record = await propose(ctx.env, ctx.store, tool, args);
        ctx.fault.when = (sql, values) => finalWrite("executed")(sql, values) || finalWrite("failed")(sql, values);
        await assert.rejects(step(ctx, "confirm", record.id, at(MINUTE)));
        ctx.fault.when = () => false;
        const stuck = await ctx.store.getProposal(record.id);
        assert.ok(stuck);

        // ACT
        const recovered = await recoverProposal({ now: at(STALE)(), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), record: stuck, store: ctx.store });
        const undone = await step(ctx, "undo", record.id, at(STALE));

        // ASSERT
        assert.equal(recovered.status, "executed");
        assert.ok(recovered.undo, "the receipt holds the undo plan");
        assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      } finally {
        ctx.db.close();
      }
    });
  }

  test("conclude_pin whose pin is deleted before its batch: no event, no receipt, failed (review #161 r3)", async () => {
    // ARRANGE: the pin's review vanishes between the handler's read and its batch.
    const ctx = cloudContext();
    try {
      ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = 'session_1'", [JSON.stringify([{ comment: "note", id: "pin_1", kind: "element", number: 1, pinId: "pin_1" }])]);
      const record = await propose(ctx.env, ctx.store, "pinar.conclude_pin", { pinId: "pin_1", sessionId: "session_1" });
      let eventPrepared = false;
      let interleaved = false;
      const racing: AssistantD1Database = {
        prepare(sql) {
          if (/INSERT INTO pin_review_events/.test(sql)) eventPrepared = true;
          return ctx.d1.prepare(sql);
        },
        async batch(statements) {
          if (eventPrepared && !interleaved) {
            interleaved = true;
            ctx.db.run("DELETE FROM pin_reviews WHERE capture_id = 'session_1' AND pin_id = 'pin_1'");
          }
          return ctx.d1.batch(statements);
        },
      };
      const env: CloudEnv = { ...ctx.env, DB: racing };
      const writer = cloudAssistantProposalWriter(env, PRINCIPAL, ORIGIN);
      assert.ok(writer);

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(env, PRINCIPAL), store: ctx.store, writer });

      // ASSERT
      assert.ok(interleaved);
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "failed");
      assert.deepEqual(ctx.db.query("SELECT id FROM pin_review_events WHERE capture_id = 'session_1'").all(), []);
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("conclude_pin moves the review only from the status it read: a review changed meanwhile aborts the batch", async () => {
    // ARRANGE: the review is accepted elsewhere between the read and the batch.
    const ctx = cloudContext();
    try {
      ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = 'session_1'", [JSON.stringify([{ comment: "note", id: "pin_1", kind: "element", number: 1, pinId: "pin_1" }])]);
      ctx.db.run("INSERT INTO pin_reviews (capture_id, pin_id, status, updated_at, last_execution_id) VALUES ('session_1', 'pin_1', 'correction_ready', ?, NULL)", [NOW]);
      const record = await propose(ctx.env, ctx.store, "pinar.conclude_pin", { pinId: "pin_1", sessionId: "session_1" });
      let interleaved = false;
      const racing: AssistantD1Database = {
        prepare: (sql) => ctx.d1.prepare(sql),
        async batch(statements) {
          if (!interleaved && statements.length >= 4) {
            interleaved = true;
            ctx.db.run("UPDATE pin_reviews SET status = 'open' WHERE capture_id = 'session_1' AND pin_id = 'pin_1'");
          }
          return ctx.d1.batch(statements);
        },
      };
      const env: CloudEnv = { ...ctx.env, DB: racing };
      const writer = cloudAssistantProposalWriter(env, PRINCIPAL, ORIGIN);
      assert.ok(writer);

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(env, PRINCIPAL), store: ctx.store, writer });

      // ASSERT
      assert.ok(interleaved);
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "failed");
      assert.equal(ctx.db.query<{ status: string }, []>("SELECT status FROM pin_reviews WHERE pin_id = 'pin_1'").get()?.status, "open");
      assert.deepEqual(ctx.db.query("SELECT id FROM pin_review_events WHERE capture_id = 'session_1'").all(), []);
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("a confirmed conclude_pin writes its event and moves the review in one receipted batch", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = 'session_1'", [JSON.stringify([{ comment: "note", id: "pin_1", kind: "element", number: 1, pinId: "pin_1" }])]);
      ctx.db.run("INSERT INTO pin_reviews (capture_id, pin_id, status, updated_at, last_execution_id) VALUES ('session_1', 'pin_1', 'open', ?, NULL)", [NOW]);
      const record = await propose(ctx.env, ctx.store, "pinar.conclude_pin", { pinId: "pin_1", sessionId: "session_1" });

      // ACT
      const result = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok" && result.proposal.status === "executed", JSON.stringify(result));
      assert.equal(ctx.db.query<{ status: string }, []>("SELECT status FROM pin_reviews WHERE pin_id = 'pin_1'").get()?.status, "accepted");
      assert.equal(ctx.db.query("SELECT id FROM pin_review_events WHERE capture_id = 'session_1'").all().length, 1);
      assert.deepEqual(receiptRows(ctx.db, record.id).map((row) => row.item), [""]);
    } finally {
      ctx.db.close();
    }
  });

  test("a human pin added between the effect and the final write makes the undo stale instead of joining its baseline (review #161 r4, P1)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.create_session", { collectionId: "collection_a", page: { title: "New Session", url: "https://example.test/new" } });
      let createdId = "";
      const writer: AssistantProposalWriter = {
        run: (runStep, body) => ctx.writer.run(runStep, (scope) => body({
          ...scope,
          host: {
            async callTool(tool, args, receipt) {
              const result = await scope.host.callTool(tool, args, receipt);
              if (runStep.phase === "execute") {
                createdId = sessionIdOf(result);
                ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = ?", [JSON.stringify([{ comment: "MANUAL USER PIN", id: "human_pin", kind: "element", number: 1, pinId: "human_pin" }]), createdId]);
              }
              return result;
            },
          },
        })),
      };

      // ACT
      const confirmed = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer });
      const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));

      // ASSERT
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed" && confirmed.proposal.undo);
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.equal(sessionCollection(ctx.db, createdId), "collection_a", "the session and its human pin survive");
    } finally {
      ctx.db.close();
    }
  });

  test("a state read that fails after the effect still finalizes with the receipt's undo (review #161 r4, P1)", async () => {
    // ARRANGE: every read of the reader fails once the effect ran.
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.create_project", { name: "New Project" });
      let effectFinished = false;
      const writer: AssistantProposalWriter = {
        run: (runStep, body) => ctx.writer.run(runStep, (scope) => body({
          ...scope,
          host: {
            async callTool(tool, args, receipt) {
              const result = await scope.host.callTool(tool, args, receipt);
              effectFinished = true;
              return result;
            },
          },
          reader: {
            ...scope.reader,
            async project(id) {
              if (effectFinished) throw new Error("post-effect reader failed");
              return scope.reader.project(id);
            },
          },
        })),
      };

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer });

      // ASSERT
      assert.ok(result.kind === "ok" && result.proposal.status === "executed");
      const receipt = ctx.db.query<{ undo_json: string | null }, [string]>("SELECT undo_json FROM assistant_proposal_receipts WHERE proposal_id = ?").get(record.id);
      assert.ok(result.proposal.undo);
      assert.deepEqual(result.proposal.undo, JSON.parse(receipt?.undo_json ?? "null"));
      const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
    } finally {
      ctx.db.close();
    }
  });

  test("delete_project aborts when the project gained a collection after its snapshot: nothing deleted, failed (review #161 r4, P2)", async () => {
    // ARRANGE: an empty collection is created right before the batch.
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.delete_project", { projectId: "project_a" });
      let deletePrepared = false;
      let interleaved = false;
      const racing: AssistantD1Database = {
        prepare(sql) {
          if (sql.startsWith("DELETE FROM projects WHERE id")) deletePrepared = true;
          return ctx.d1.prepare(sql);
        },
        async batch(statements) {
          if (deletePrepared && !interleaved) {
            interleaved = true;
            ctx.db.run("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('new_concurrent_collection', 'project_a', 'usr_a', 'Concurrent', ?, ?)", [NOW, NOW]);
          }
          return ctx.d1.batch(statements);
        },
      };
      const env: CloudEnv = { ...ctx.env, DB: racing };
      const writer = cloudAssistantProposalWriter(env, PRINCIPAL, ORIGIN);
      assert.ok(writer);

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(env, PRINCIPAL), store: ctx.store, writer });

      // ASSERT
      assert.ok(interleaved);
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "failed");
      assert.ok(ctx.db.query("SELECT id FROM projects WHERE id = 'project_a'").get());
      assert.deepEqual(ctx.db.query("SELECT id FROM collections WHERE project_id = 'project_a' ORDER BY id").all(), [{ id: "collection_a" }, { id: "collection_b" }, { id: "new_concurrent_collection" }]);
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  // A D1 binding whose effect batches (the ones that start with the lease
  // guard) never reach the database: the transport fails while each request
  // stays queued, to be delivered late. The state reads go through.
  function lostReplies(d1: AssistantD1Database, queued: AssistantD1Statement[][]): AssistantD1Database {
    let effectPrepared = false;
    return {
      prepare(sql) {
        if (sql.startsWith("INSERT INTO assistant_effect_guards (ok) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM assistant_proposals")) effectPrepared = true;
        return d1.prepare(sql);
      },
      async batch(statements) {
        if (!effectPrepared) return d1.batch(statements);
        effectPrepared = false;
        queued.push(statements);
        throw new Error("transport failed while the request stayed queued");
      },
    };
  }

  test("a confirm whose batch reply is lost takes its lease back first: the late batch is refused and nothing changes (review #161 r5, P1)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.rename_collection", { collectionId: "collection_a", name: "Payments" });
      const queued: AssistantD1Statement[][] = [];
      const writer = cloudAssistantProposalWriter({ ...ctx.env, DB: lostReplies(ctx.d1, queued) }, PRINCIPAL, ORIGIN);
      assert.ok(writer);
      const failed = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer });
      assert.ok(failed.kind === "ok" && failed.proposal.status === "failed");
      assert.equal(queued.length, 1);

      // ACT
      await assert.rejects(ctx.d1.batch(queued[0]), /assistant_effect_guard/);

      // ASSERT
      assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM collections WHERE id = 'collection_a'").get()?.name, "Checkout");
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
      assert.equal((await ctx.store.getProposal(record.id))?.status, "failed");
    } finally {
      ctx.db.close();
    }
  });

  test("a confirm whose late batch lands right after it read the receipts: refused, because the lease was taken first (review #161 r5, P1)", async () => {
    // ARRANGE: the queued batch is delivered just after the error path's
    // receipt read, while the proposal is still executing.
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.rename_collection", { collectionId: "collection_a", name: "Payments" });
      const queued: AssistantD1Statement[][] = [];
      const writer = cloudAssistantProposalWriter({ ...ctx.env, DB: lostReplies(ctx.d1, queued) }, PRINCIPAL, ORIGIN);
      assert.ok(writer);
      let delivered: "refused" | "committed" | null = null;
      const racing: AssistantStore = {
        ...ctx.store,
        async listProposalReceipts(proposalId, phase) {
          const receipts = await ctx.store.listProposalReceipts(proposalId, phase);
          if (delivered === null && queued.length > 0) {
            try {
              await ctx.d1.batch(queued[0]);
              delivered = "committed";
            } catch {
              delivered = "refused";
            }
          }
          return receipts;
        },
      };

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: racing, writer });

      // ASSERT
      assert.equal(delivered, "refused");
      assert.ok(result.kind === "ok" && result.proposal.status === "failed");
      assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM collections WHERE id = 'collection_a'").get()?.name, "Checkout");
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("an undo whose batch reply is lost takes its lease back first: the late undo batch is refused (review #161 r5, P1)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.rename_collection", { collectionId: "collection_a", name: "Payments" });
      assert.ok((await step(ctx, "confirm", record.id, at(MINUTE))).kind === "ok");
      const queued: AssistantD1Statement[][] = [];
      const writer = cloudAssistantProposalWriter({ ...ctx.env, DB: lostReplies(ctx.d1, queued) }, PRINCIPAL, ORIGIN);
      assert.ok(writer);
      const failed = await undoProposal({ host: UNUSED_HOST, id: record.id, now: at(2 * MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer });
      assert.ok(failed.kind === "ok" && failed.proposal.status === "executed" && failed.proposal.errorCode === "undo_failed");

      // ACT
      await assert.rejects(ctx.d1.batch(queued[0]), /assistant_effect_guard/);

      // ASSERT
      assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM collections WHERE id = 'collection_a'").get()?.name, "Payments");
      assert.deepEqual(receiptRows(ctx.db, record.id).filter((row) => row.phase === "undo"), []);
    } finally {
      ctx.db.close();
    }
  });

  test("over the libSQL adapter, a late batch after a lost reply is refused too (review #161 r5, P1)", async () => {
    // ARRANGE
    const client = createClient({ url: "file::memory:" });
    try {
      for (const sql of migrationSql()) await client.executeMultiple(sql);
      await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('usr_a', 'a@example.test', 'pro', 1, 'active', 'now', 'now')");
      await client.execute("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_a', 'usr_a', 'Site', 'now', 'now')");
      const d1 = createLibsqlD1(client);
      const env: CloudEnv = { DB: d1, DEPLOYMENT_ENV: "staging" };
      const store = cloudAssistantStore(env, PRINCIPAL.id);
      const reader = cloudAssistantStateReader(env, PRINCIPAL);
      const record = await propose(env, store, "pinar.rename_project", { name: "Web", projectId: "project_a" });
      const queued: AssistantD1Statement[][] = [];
      const writer = cloudAssistantProposalWriter({ ...env, DB: lostReplies(d1, queued) }, PRINCIPAL, ORIGIN);
      assert.ok(writer);
      const failed = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader, store, writer });
      assert.ok(failed.kind === "ok" && failed.proposal.status === "failed");

      // ACT
      await assert.rejects(d1.batch(queued[0]));

      // ASSERT
      assert.equal((await client.execute("SELECT name FROM projects WHERE id = 'project_a'")).rows[0]?.name, "Site");
      assert.deepEqual(await store.listProposalReceipts(record.id, "execute"), []);
      assert.equal((await store.getProposal(record.id))?.status, "failed");
    } finally {
      client.close();
    }
  });

  // libSQL in memory with sessions 1 and 2 in collection_a and 3 in collection_b.
  async function libsqlMoveWorkspace() {
    const client = createClient({ url: "file::memory:" });
    for (const sql of migrationSql()) await client.executeMultiple(sql);
    await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('usr_a', 'a@example.test', 'pro', 1, 'active', 'now', 'now')");
    await client.execute("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_a', 'usr_a', 'Site', 'now', 'now')");
    for (const id of ["collection_a", "collection_b"]) {
      await client.execute({ args: [id], sql: "INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, 'project_a', 'usr_a', ?, 'now', 'now')".replace("?, 'now', 'now')", "'Name', 'now', 'now')") });
    }
    for (const [id, collectionId, position] of [["session_1", "collection_a", 0], ["session_2", "collection_a", 1], ["session_3", "collection_b", 0]] satisfies Array<[string, string, number]>) {
      await client.execute({
        args: [id, `https://example.test/${id}`, id, id, NOW, collectionId, position],
        sql: "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) VALUES (?, ?, ?, ?, '', 0, '[]', ?, 'usr_a', 'pro', 1, 1, ?, ?)",
      });
    }
    const d1 = createLibsqlD1(client);
    const env: CloudEnv = { DB: d1, DEPLOYMENT_ENV: "staging" };
    const placement = async (id: string) => String((await client.execute({ args: [id], sql: "SELECT collection_id FROM sessions WHERE id = ?" })).rows[0]?.collection_id);
    return { client, d1, env, placement, reader: cloudAssistantStateReader(env, PRINCIPAL), store: cloudAssistantStore(env, PRINCIPAL.id) };
  }

  test("move_sessions stops at a lost reply: no later move is sent, and the late batch is refused (review #161 r7, P2)", async () => {
    // ARRANGE: the first move's request is queued and its reply lost.
    const workspace = await libsqlMoveWorkspace();
    try {
      const record = await propose(workspace.env, workspace.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_2", "session_1"] });
      const queued: AssistantD1Statement[][] = [];
      let moves = 0;
      const transport: AssistantD1Database = {
        prepare: (sql) => workspace.d1.prepare(sql),
        async batch(statements) {
          if (statements.length < 4) return workspace.d1.batch(statements);
          moves += 1;
          queued.push(statements);
          throw new Error("transport reply lost; the request stays queued");
        },
      };
      const writer = cloudAssistantProposalWriter({ ...workspace.env, DB: transport }, PRINCIPAL, ORIGIN);
      assert.ok(writer);

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: workspace.reader, store: workspace.store, writer });
      await assert.rejects(workspace.d1.batch(queued[0]));

      // ASSERT
      assert.equal(moves, 1, "no move is sent after an uncertain one");
      assert.ok(result.kind === "ok" && result.proposal.status === "failed");
      assert.deepEqual([await workspace.placement("session_1"), await workspace.placement("session_2")], ["collection_a", "collection_a"]);
      assert.deepEqual(await workspace.store.listProposalReceipts(record.id, "execute"), []);
    } finally {
      workspace.client.close();
    }
  });

  test("move_sessions whose first move committed but lost its reply: it stops there, records that move, and undoes it at once (review #161 r7, P2)", async () => {
    // ARRANGE: the first move commits, then its reply is lost.
    const workspace = await libsqlMoveWorkspace();
    try {
      const record = await propose(workspace.env, workspace.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_2", "session_1"] });
      let moves = 0;
      const transport: AssistantD1Database = {
        prepare: (sql) => workspace.d1.prepare(sql),
        async batch(statements) {
          if (statements.length < 4) return workspace.d1.batch(statements);
          moves += 1;
          await workspace.d1.batch(statements);
          throw new Error("transport reply lost after the commit");
        },
      };
      const writer = cloudAssistantProposalWriter({ ...workspace.env, DB: transport }, PRINCIPAL, ORIGIN);
      assert.ok(writer);

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: workspace.reader, store: workspace.store, writer });
      const undone = await undoProposal({ host: UNUSED_HOST, id: record.id, now: at(2 * MINUTE), reader: workspace.reader, store: workspace.store, writer: cloudAssistantProposalWriter(workspace.env, PRINCIPAL, ORIGIN) });

      // ASSERT
      assert.equal(moves, 1);
      assert.ok(result.kind === "ok" && result.proposal.status === "executed", JSON.stringify(result));
      assert.deepEqual(batchCounts(result.proposal.result), { failed: 1, moved: 1 });
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.deepEqual([await workspace.placement("session_1"), await workspace.placement("session_2")], ["collection_a", "collection_a"]);
    } finally {
      workspace.client.close();
    }
  });

  // A D1 binding where a concurrent reopen lands right before the review batch.
  function racingReview(ctx: CloudContext): AssistantD1Database {
    let eventPrepared = false;
    let raced = false;
    return {
      prepare(sql) {
        if (/INSERT INTO pin_review_events/.test(sql)) eventPrepared = true;
        return ctx.d1.prepare(sql);
      },
      async batch(statements) {
        if (eventPrepared && !raced) {
          raced = true;
          ctx.db.run("UPDATE pin_reviews SET status = 'reopened' WHERE capture_id = 'session_1' AND pin_id = 'pin_1'");
        }
        return ctx.d1.batch(statements);
      },
    };
  }

  function reviewedPin(ctx: CloudContext) {
    ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = 'session_1'", [JSON.stringify([{ comment: "note", id: "pin_1", kind: "element", number: 1, pinId: "pin_1" }])]);
    ctx.db.run("INSERT INTO pin_reviews (capture_id, pin_id, status, updated_at, last_execution_id) VALUES ('session_1', 'pin_1', 'open', ?, NULL)", [NOW]);
  }

  test("a plain MCP conclude_pin racing a reopen: CONFLICT, no orphan event (review #161 r7, P2)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      reviewedPin(ctx);
      const host = cloudAssistantToolHost({ ...ctx.env, DB: racingReview(ctx) }, PRINCIPAL, ORIGIN, { writes: true });

      // ACT
      const call = host.callTool("pinar.conclude_pin", { pinId: "pin_1", sessionId: "session_1" });

      // ASSERT
      await assert.rejects(call, /CONFLICT/);
      assert.deepEqual(ctx.db.query("SELECT id FROM pin_review_events").all(), []);
      assert.equal(ctx.db.query<{ status: string }, []>("SELECT status FROM pin_reviews WHERE pin_id = 'pin_1'").get()?.status, "reopened");
    } finally {
      ctx.db.close();
    }
  });

  test("a REST review racing a reopen: 409 invalid_transition, no orphan event (review #161 r7, P2)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      reviewedPin(ctx);
      const env: CloudEnv = { ...ctx.env, DB: racingReview(ctx) };
      const { cookie } = await seedCloudWebSessionForTests({ email: "a@example.test", id: "usr_a", plan: "pro" }, env);

      // ACT
      const response = await handleCloudApiRequest(new Request(`${ORIGIN}/api/sessions/session_1/pins/pin_1/review`, {
        body: JSON.stringify({ action: "accept" }),
        headers: { "content-type": "application/json", cookie },
        method: "POST",
      }), env);

      // ASSERT
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { code: "invalid_transition", error: "invalid pin review" });
      assert.deepEqual(ctx.db.query("SELECT id FROM pin_review_events").all(), []);
      assert.equal(ctx.db.query<{ status: string }, []>("SELECT status FROM pin_reviews WHERE pin_id = 'pin_1'").get()?.status, "reopened");
    } finally {
      ctx.db.close();
    }
  });

  test("a plain revoke_share racing another revoke writes no second audit event (review #161 r7, P2)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const host = cloudAssistantToolHost(ctx.env, PRINCIPAL, ORIGIN, { writes: true });
      await host.callTool("pinar.publish_share", { resourceId: "collection_a", resourceType: "collection" });
      let raced = false;
      const racing: AssistantD1Database = {
        prepare: (sql) => ctx.d1.prepare(sql),
        async batch(statements) {
          if (!raced) {
            raced = true;
            ctx.db.run("UPDATE share_tokens SET status = 'revoked' WHERE resource_id = 'collection_a'");
          }
          return ctx.d1.batch(statements);
        },
      };

      // ACT
      const call = cloudAssistantToolHost({ ...ctx.env, DB: racing }, PRINCIPAL, ORIGIN, { writes: true }).callTool("pinar.revoke_share", { resourceId: "collection_a", resourceType: "collection" });

      // ASSERT
      await assert.rejects(call, /NOT_FOUND/);
      assert.deepEqual(ctx.db.query("SELECT action FROM share_token_events ORDER BY created_at").all(), [{ action: "created" }]);
    } finally {
      ctx.db.close();
    }
  });

  test("a plain delete_project racing a new collection answers not found and deletes nothing (review #161 r7)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      let deletePrepared = false;
      let raced = false;
      const racing: AssistantD1Database = {
        prepare(sql) {
          if (sql.startsWith("DELETE FROM projects WHERE id")) deletePrepared = true;
          return ctx.d1.prepare(sql);
        },
        async batch(statements) {
          if (deletePrepared && !raced) {
            raced = true;
            ctx.db.run("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_new', 'project_a', 'usr_a', 'New', ?, ?)", [NOW, NOW]);
          }
          return ctx.d1.batch(statements);
        },
      };

      // ACT
      const call = cloudAssistantToolHost({ ...ctx.env, DB: racing }, PRINCIPAL, ORIGIN, { writes: true }).callTool("pinar.delete_project", { projectId: "project_a" });

      // ASSERT
      await assert.rejects(call, /NOT_FOUND/);
      assert.ok(ctx.db.query("SELECT id FROM projects WHERE id = 'project_a'").get());
      assert.equal(ctx.db.query("SELECT id FROM collections WHERE project_id = 'project_a'").all().length, 3);
    } finally {
      ctx.db.close();
    }
  });

  test("a reorder must list every member: a subset is refused at proposal time, the full list confirms and undoes (review #161 r5, P2)", async () => {
    // ARRANGE: three projects, as in the review.
    const ctx = cloudContext();
    try {
      const reader = cloudAssistantStateReader(ctx.env, PRINCIPAL);
      await reader.projectOrder();
      ctx.db.run("INSERT INTO projects (id, owner_id, name, position, created_at, updated_at) VALUES ('project_b', 'usr_a', 'Other', 2, '2020-01-01', ?)", [NOW]);
      const order = await reader.projectOrder();
      assert.equal(order.length, 3);

      // ACT
      const subset = await prepareProposal({ args: { ids: ["project_b"] }, reader, tool: "pinar.reorder_projects" });
      const sessions = await prepareProposal({ args: { collectionId: "collection_a", ids: ["session_2"] }, reader, tool: "pinar.reorder_sessions" });
      const collections = await prepareProposal({ args: { items: [{ id: "collection_b", parentId: null }], projectId: "project_a" }, reader, tool: "pinar.reorder_collections" });
      const record = await propose(ctx.env, ctx.store, "pinar.reorder_projects", { ids: [...order].reverse() });
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));

      // ASSERT
      assert.deepEqual(subset, { ok: false, problems: ["the reorder must list every project exactly once"] });
      assert.deepEqual(sessions, { ok: false, problems: ["the reorder must list every session exactly once"] });
      assert.deepEqual(collections, { ok: false, problems: ["the reorder must list every collection exactly once"] });
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.deepEqual(await reader.projectOrder(), order);
    } finally {
      ctx.db.close();
    }
  });

  test("delete_collection whose Inbox is created on the way, then whose delete fails: no receipt, failed, the collection stays (review #161 r2, P2)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.delete_collection", { collectionId: "collection_a" });
      ctx.fault.when = (sql) => sql.startsWith("DELETE FROM collections WHERE id");

      // ACT
      const result = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "failed");
      assert.ok(ctx.db.query("SELECT id FROM collections WHERE id = 'collection_a'").get());
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("recovery takes the lease before it reads the receipts: a move in flight is either refused or counted (review #161 r2, P2)", async () => {
    // ARRANGE: the second move is dispatched before the deadline and reaches
    // the database while the recovery runs.
    const ctx = cloudContext();
    let releaseSecond = () => {};
    let markDispatched = () => {};
    let markSettled = () => {};
    const barrier = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const dispatched = new Promise<void>((resolve) => {
      markDispatched = resolve;
    });
    const settled = new Promise<void>((resolve) => {
      markSettled = resolve;
    });
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_1", "session_2"] });
      let moves = 0;
      const delayed: AssistantD1Database = {
        async batch(statements) {
          if (statements.length >= 4 && ++moves === 2) {
            markDispatched();
            await barrier;
            try {
              return await ctx.d1.batch(statements);
            } finally {
              markSettled();
            }
          }
          return ctx.d1.batch(statements);
        },
        prepare: (query) => ctx.d1.prepare(query),
      };
      const writer = cloudAssistantProposalWriter({ ...ctx.env, DB: delayed }, PRINCIPAL, ORIGIN);
      assert.ok(writer);
      const reader = cloudAssistantStateReader(ctx.env, PRINCIPAL);
      const confirming = confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader, store: ctx.store, writer });
      await dispatched;
      const stuck = await ctx.store.getProposal(record.id);
      assert.ok(stuck);
      // The in-flight batch reaches the database right after the recovery
      // read the receipts (the reviewer's interleaving).
      const racing: AssistantStore = {
        ...ctx.store,
        async listProposalReceipts(proposalId, phase) {
          const snapshot = await ctx.store.listProposalReceipts(proposalId, phase);
          releaseSecond();
          await settled;
          return snapshot;
        },
      };

      // ACT
      const recovered = await recoverProposal({ now: at(STALE)(), reader, record: stuck, store: racing });
      await confirming.catch(() => undefined);

      // ASSERT: what moved and what the record says agree.
      const moved = ["session_1", "session_2"].filter((id) => sessionCollection(ctx.db, id) === "collection_b");
      const receipts = receiptRows(ctx.db, record.id).map((row) => row.item);
      assert.deepEqual(receipts, moved);
      assert.deepEqual(batchCounts(recovered.result), { failed: 2 - moved.length, moved: moved.length });
      assert.deepEqual(moved, ["session_1"], "the move in flight lost the lease");
    } finally {
      releaseSecond();
      ctx.db.close();
    }
  });

  test("a recovery takes the lease from a paused move_sessions: once released, it moves nothing more (review #161, P2)", async () => {
    // ARRANGE: the executor pauses before the second move.
    const ctx = cloudContext();
    let release = () => {};
    let paused = () => {};
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      paused = resolve;
    });
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_1", "session_2"] });
      const writer: AssistantProposalWriter = {
        run: (runStep, body) => ctx.writer.run(runStep, (scope) => body({
          ...scope,
          host: {
            async callTool(tool, args, receipt) {
              if (args.sessionId === "session_2" && runStep.phase === "execute") {
                paused();
                await barrier;
              }
              return scope.host.callTool(tool, args, receipt);
            },
          },
        })),
      };
      const reader = cloudAssistantStateReader(ctx.env, PRINCIPAL);
      const confirming = confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader, store: ctx.store, writer });
      await reached;
      const stuck = await ctx.store.getProposal(record.id);
      assert.ok(stuck);

      // ACT
      const recovered = await recoverProposal({ now: at(STALE)(), reader, record: stuck, store: ctx.store });
      const undone = await step(ctx, "undo", record.id, at(STALE));
      release();
      const finished = await confirming;

      // ASSERT
      assert.equal(recovered.status, "executed");
      assert.deepEqual(batchCounts(recovered.result), { failed: 1, moved: 1 });
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.ok(finished.kind === "ok" && finished.proposal.status === "undone", "the late executor never overwrites the record");
      assert.deepEqual(batchCounts(finished.proposal.result), { failed: 1, moved: 1 });
      assert.deepEqual(["session_1", "session_2"].map((id) => sessionCollection(ctx.db, id)), ["collection_a", "collection_a"]);
      assert.deepEqual(receiptRows(ctx.db, record.id).filter((row) => row.phase === "execute").map((row) => row.item), ["session_1"]);
    } finally {
      release();
      ctx.db.close();
    }
  });

  test("delete_project is one batch: a failure in it deletes nothing and fails the proposal (review #161, P2)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.delete_project", { projectId: "project_a" });
      ctx.fault.when = (sql) => sql.startsWith("DELETE FROM collections");

      // ACT
      const result = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "failed");
      assert.ok(ctx.db.query("SELECT id FROM projects WHERE id = 'project_a'").get());
      assert.deepEqual(ctx.db.query("SELECT id FROM collections WHERE project_id = 'project_a' ORDER BY id").all(), [{ id: "collection_a" }, { id: "collection_b" }]);
      assert.deepEqual(["session_1", "session_2", "session_3"].map((id) => sessionCollection(ctx.db, id)), ["collection_a", "collection_a", "collection_a"]);
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("delete_project commits whole with its receipt: sessions to the Inbox, collections and project gone", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.delete_project", { projectId: "project_a" });
      ctx.db.run("UPDATE collections SET parent_id = 'collection_a' WHERE id = 'collection_b'");

      // ACT
      const result = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok" && result.proposal.status === "executed", JSON.stringify(result));
      assert.equal(ctx.db.query("SELECT id FROM projects WHERE id = 'project_a'").get(), null);
      assert.deepEqual(ctx.db.query("SELECT id FROM collections WHERE project_id = 'project_a'").all(), []);
      const inbox = sessionCollection(ctx.db, "session_1");
      assert.ok(inbox && inbox !== "collection_a");
      assert.deepEqual(["session_2", "session_3"].map((id) => sessionCollection(ctx.db, id)), [inbox, inbox]);
      assert.deepEqual(receiptRows(ctx.db, record.id).map((row) => row.item), [""]);
    } finally {
      ctx.db.close();
    }
  });

  test("publish_share writes the token and its audit event in one batch with the receipt", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.publish_share", { resourceId: "collection_a", resourceType: "collection" });
      ctx.fault.when = (sql) => sql.startsWith("INSERT INTO share_token_events");

      // ACT
      const failed = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT: without its audit event the token is not written either.
      assert.ok(failed.kind === "ok");
      assert.equal(failed.proposal.status, "failed");
      assert.deepEqual(ctx.db.query("SELECT id FROM share_tokens").all(), []);
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("reorder_sessions with a member gone before the writes changes nothing and fails without a receipt (review #161, P2)", async () => {
    // ARRANGE: session_3 leaves collection_a right before the first position write.
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.reorder_sessions", { collectionId: "collection_a", ids: ["session_2", "session_1", "session_3"] });
      let interleaved = false;
      ctx.fault.when = (sql) => {
        if (!interleaved && /UPDATE sessions SET position/.test(sql)) {
          interleaved = true;
          ctx.db.run("UPDATE sessions SET collection_id = 'collection_b' WHERE id = 'session_3'");
        }
        return false;
      };

      // ACT
      const result = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "failed");
      assert.equal(result.proposal.errorCode, "proposal_failed");
      const positions = ctx.db.query<{ id: string; position: number }, []>("SELECT id, position FROM sessions ORDER BY id").all();
      assert.deepEqual(positions.map((row) => row.position), [0, 1, 2], "no position changed");
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("an undo whose final write fails after its D1 writes: its receipts settle it undone", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.move_session", { collectionId: "collection_b", sessionId: "session_2" });
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      let failures = 0;
      ctx.fault.when = (sql, values) => finalWrite("undone")(sql, values) && failures++ === 0;

      // ACT
      const result = await step(ctx, "undo", record.id, at(2 * MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.status, "undone");
      assert.equal(sessionCollection(ctx.db, "session_2"), "collection_a");
      const undoReceipts = receiptRows(ctx.db, record.id).filter((row) => row.phase === "undo");
      assert.deepEqual(undoReceipts.map((row) => row.item), confirmed.proposal.undo?.calls.map((_, index) => String(index)));
    } finally {
      ctx.db.close();
    }
  });

  // ---------- preconditions (review #161 r8) ----------

  // Every user table (the proposal tables move with the step itself).
  function userState(db: Database): string {
    const tables = db.query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'assistant_%' ORDER BY name",
    ).all();
    return JSON.stringify(tables.map(({ name }) => [name, db.query<Record<string, unknown>, []>(`SELECT * FROM "${name}"`).all().map((row) => JSON.stringify(row)).sort()]));
  }

  interface Race {
    // The user state right after the concurrent write, before the batch.
    before: string;
    done: boolean;
  }

  interface RacingD1 {
    d1: AssistantD1Database;
    race: Race;
  }

  const LEASE_GUARD_PREFIX = "INSERT INTO assistant_effect_guards (ok) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM assistant_proposals";

  // A D1 binding that runs a concurrent write right before the step's
  // nth guarded batch (one that starts with the lease guard).
  function writeBeforeEffect(ctx: CloudContext, nth: number, write: (db: Database) => void): RacingD1 {
    const race: Race = { before: "", done: false };
    let effectPrepared = false;
    let effects = 0;
    return {
      d1: {
        prepare(query) {
          if (query.startsWith(LEASE_GUARD_PREFIX)) effectPrepared = true;
          return ctx.d1.prepare(query);
        },
        async batch(statements) {
          if (effectPrepared) {
            effectPrepared = false;
            effects += 1;
            if (effects === nth) {
              race.done = true;
              write(ctx.db);
              race.before = userState(ctx.db);
            }
          }
          return ctx.d1.batch(statements);
        },
      },
      race,
    };
  }

  // The same, after the step revalidated and right before its first guarded batch.
  const writeBeforeFirstEffect = (ctx: CloudContext, write: (db: Database) => void) => writeBeforeEffect(ctx, 1, write);

  function racingWriter(ctx: CloudContext, racing: RacingD1): AssistantProposalWriter {
    const writer = cloudAssistantProposalWriter({ ...ctx.env, DB: racing.d1 }, PRINCIPAL, ORIGIN);
    assert.ok(writer);
    return writer;
  }

  const PIN = { comment: "note", id: "pin_1", kind: "element", number: 1, pinId: "pin_1" };
  const EDITED_PIN = JSON.stringify([{ ...PIN, comment: "edited elsewhere" }]);

  function seedPinsAndBatch(ctx: CloudContext, review: string) {
    ctx.db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = 'session_1'", [JSON.stringify([PIN])]);
    ctx.db.run("INSERT INTO pin_comments (id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at) VALUES ('comment_1', 'session_1', 'pin_1', 'usr_a', 'A', 'human', 'Off on mobile', ?)", [NOW]);
    ctx.db.run("INSERT INTO pin_reviews (capture_id, pin_id, status, updated_at, last_execution_id) VALUES ('session_1', 'pin_1', ?, ?, NULL)", [review, NOW]);
    ctx.db.run("INSERT INTO batches (id, user_id, label, started_at) VALUES ('batch_1', 'usr_a', 'Sprint 12', ?)", [NOW]);
  }

  interface StaleConfirmCase {
    args: Record<string, unknown>;
    // The concurrent write, landing between the revalidation and the effect.
    concurrent: [string, SQLQueryBindings[]];
    tool: string;
  }

  const SESSION_TITLE = (id: string): [string, SQLQueryBindings[]] => ["UPDATE sessions SET title = 'Renamed elsewhere' WHERE id = ?", [id]];
  const PIN_NOTE: [string, SQLQueryBindings[]] = ["UPDATE sessions SET pins_json = ? WHERE id = 'session_1'", [EDITED_PIN]];
  const COMMENT_BODY: [string, SQLQueryBindings[]] = ["UPDATE pin_comments SET body = 'edited elsewhere' WHERE id = 'comment_1'", []];
  const COLLECTION_NAME = (id: string): [string, SQLQueryBindings[]] => ["UPDATE collections SET name = 'Renamed elsewhere' WHERE id = ?", [id]];
  const PROJECT_NAME: [string, SQLQueryBindings[]] = ["UPDATE projects SET name = 'Renamed elsewhere' WHERE id = 'project_a'", []];
  const BATCH_LABEL: [string, SQLQueryBindings[]] = ["UPDATE batches SET label = 'Renamed elsewhere' WHERE id = 'batch_1'", []];

  // Every tool whose revalidation reads state, destructive ones first
  // (create_batch and create_project read nothing, so they have no precondition).
  const STALE_CONFIRMS: StaleConfirmCase[] = [
    { args: { collectionId: "collection_b" }, concurrent: COLLECTION_NAME("collection_b"), tool: "pinar.delete_collection" },
    { args: { projectId: "project_a" }, concurrent: PROJECT_NAME, tool: "pinar.delete_project" },
    { args: { sessionId: "session_1" }, concurrent: SESSION_TITLE("session_1"), tool: "pinar.delete_session" },
    { args: { pinId: "pin_1", sessionId: "session_1" }, concurrent: PIN_NOTE, tool: "pinar.delete_pin" },
    { args: { commentId: "comment_1", pinId: "pin_1", sessionId: "session_1" }, concurrent: COMMENT_BODY, tool: "pinar.delete_pin_comment" },
    { args: { batchId: "batch_1" }, concurrent: BATCH_LABEL, tool: "pinar.delete_batch" },
    { args: { collectionId: "collection_b", sessionId: "session_2" }, concurrent: SESSION_TITLE("session_2"), tool: "pinar.move_session" },
    { args: { collectionId: "collection_b", sessionIds: ["session_2", "session_3"] }, concurrent: SESSION_TITLE("session_2"), tool: "pinar.move_sessions" },
    { args: { body: "Recheck", pinId: "pin_1", sessionId: "session_1" }, concurrent: PIN_NOTE, tool: "pinar.add_pin_comment" },
    { args: { pinId: "pin_1", sessionId: "session_1" }, concurrent: PIN_NOTE, tool: "pinar.conclude_pin" },
    { args: { name: "Billing", parentId: "collection_a", projectId: "project_a" }, concurrent: COLLECTION_NAME("collection_a"), tool: "pinar.create_collection" },
    { args: { comment: "Wrong total", sessionId: "session_1" }, concurrent: PIN_NOTE, tool: "pinar.create_pin" },
    { args: { collectionId: "collection_b", page: { title: "Pricing", url: "https://example.test/pricing" } }, concurrent: COLLECTION_NAME("collection_b"), tool: "pinar.create_session" },
    { args: { body: "Fine now", commentId: "comment_1", pinId: "pin_1", sessionId: "session_1" }, concurrent: COMMENT_BODY, tool: "pinar.edit_pin_comment" },
    { args: { comment: "Button fixed", pinId: "pin_1", sessionId: "session_1" }, concurrent: PIN_NOTE, tool: "pinar.edit_pin_note" },
    { args: { batchId: "batch_1" }, concurrent: BATCH_LABEL, tool: "pinar.finish_batch" },
    { args: { resourceId: "collection_a", resourceType: "collection" }, concurrent: COLLECTION_NAME("collection_a"), tool: "pinar.publish_share" },
    { args: { items: [{ id: "collection_b", parentId: null }, { id: "collection_a", parentId: "collection_b" }], projectId: "project_a" }, concurrent: ["UPDATE collections SET position = 9 WHERE id = 'collection_b'", []], tool: "pinar.reorder_collections" },
    { args: {}, concurrent: ["UPDATE projects SET position = 9 WHERE id = 'project_a'", []], tool: "pinar.reorder_projects" },
    { args: { collectionId: "collection_a", ids: ["session_3", "session_1", "session_2"] }, concurrent: ["UPDATE sessions SET position = 9 WHERE id = 'session_1'", []], tool: "pinar.reorder_sessions" },
    { args: { batchId: "batch_1", label: "Sprint 13" }, concurrent: BATCH_LABEL, tool: "pinar.rename_batch" },
    { args: { collectionId: "collection_a", name: "Payments" }, concurrent: COLLECTION_NAME("collection_a"), tool: "pinar.rename_collection" },
    { args: { name: "Web", projectId: "project_a" }, concurrent: PROJECT_NAME, tool: "pinar.rename_project" },
    { args: { page: { title: "New title" }, sessionId: "session_1" }, concurrent: SESSION_TITLE("session_1"), tool: "pinar.update_session" },
  ];

  for (const { args, concurrent, tool } of STALE_CONFIRMS) {
    test(`${tool} whose revalidated state changes before its first write: the batch aborts whole, proposal_stale (review #161 r8)`, async () => {
      // ARRANGE
      const ctx = cloudContext();
      try {
        seedPinsAndBatch(ctx, "open");
        // Every project of the account, so the reorder lists all of them.
        const order = await cloudAssistantStateReader(ctx.env, PRINCIPAL).projectOrder();
        const record = await propose(ctx.env, ctx.store, tool, tool === "pinar.reorder_projects" ? { ids: [...order].reverse() } : args);
        const racing = writeBeforeFirstEffect(ctx, (db) => db.run(concurrent[0], concurrent[1]));

        // ACT
        const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

        // ASSERT
        assert.ok(racing.race.done, "the concurrent write landed before the first effect batch");
        assert.ok(result.kind === "ok", JSON.stringify(result));
        assert.equal(result.proposal.status, "failed");
        assert.equal(result.proposal.errorCode, "proposal_stale");
        assert.equal(userState(ctx.db), racing.race.before, "nothing of the effect committed");
        assert.deepEqual(receiptRows(ctx.db, record.id), []);
      } finally {
        ctx.db.close();
      }
    });
  }

  test("pinar.reopen_pin whose pin note changes before its first write: aborted, proposal_stale (review #161 r8)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      seedPinsAndBatch(ctx, "accepted");
      const record = await propose(ctx.env, ctx.store, "pinar.reopen_pin", { pinId: "pin_1", sessionId: "session_1" });
      const racing = writeBeforeFirstEffect(ctx, (db) => db.run(PIN_NOTE[0], PIN_NOTE[1]));

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done);
      assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_stale", JSON.stringify(result));
      assert.equal(userState(ctx.db), racing.race.before);
    } finally {
      ctx.db.close();
    }
  });

  test("pinar.revoke_share whose link is replaced before its first write: the new link is not revoked, proposal_stale (review #161 r8)", async () => {
    // ARRANGE: the link is revoked and published again in the window.
    const ctx = cloudContext();
    try {
      await cloudAssistantToolHost(ctx.env, PRINCIPAL, ORIGIN, { writes: true }).callTool("pinar.publish_share", { resourceId: "collection_a", resourceType: "collection" });
      const record = await propose(ctx.env, ctx.store, "pinar.revoke_share", { resourceId: "collection_a", resourceType: "collection" });
      const token = ctx.db.query<Record<string, SQLQueryBindings>, []>("SELECT * FROM share_tokens").get();
      assert.ok(token);
      const columns = Object.keys(token);
      const copy: Record<string, SQLQueryBindings> = { ...token, id: "share_concurrent", token: "concurrent_token" };
      const racing = writeBeforeFirstEffect(ctx, (db) => {
        db.run("UPDATE share_tokens SET status = 'revoked' WHERE resource_id = 'collection_a'");
        db.run(`INSERT INTO share_tokens (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, columns.map((column) => copy[column] ?? null));
      });

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done);
      assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_stale", JSON.stringify(result));
      assert.equal(userState(ctx.db), racing.race.before);
      assert.equal(ctx.db.query<{ status: string }, []>("SELECT status FROM share_tokens WHERE id = 'share_concurrent'").get()?.status, "active");
    } finally {
      ctx.db.close();
    }
  });

  test("an undo of create_session whose session gains a manual pin after its check: the delete aborts, both survive, undo_stale (review #161 r8, P1)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.create_session", { collectionId: "collection_a", page: { title: "New Session", url: "https://example.test/new" } });
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed" && confirmed.proposal.undo);
      const createdId = ctx.db.query<{ id: string }, []>("SELECT id FROM sessions WHERE title = 'New Session'").get()?.id ?? "";
      assert.ok(createdId);
      const manual = JSON.stringify([{ comment: "MANUAL USER PIN", id: "human_pin", kind: "element", number: 1, pinId: "human_pin" }]);
      const racing = writeBeforeFirstEffect(ctx, (db) => db.run("UPDATE sessions SET pin_count = 1, pins_json = ? WHERE id = ?", [manual, createdId]));

      // ACT
      const undone = await undoProposal({ host: UNUSED_HOST, id: record.id, now: at(2 * MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done, "the pin landed after the undo's check, before its delete");
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.equal(userState(ctx.db), racing.race.before, "the delete batch aborted whole");
      assert.equal(ctx.db.query<{ pins_json: string }, [string]>("SELECT pins_json FROM sessions WHERE id = ?").get(createdId)?.pins_json, manual, "the session and its pin survive");
      const settled = await ctx.store.getProposal(record.id);
      assert.equal(settled?.status, "executed");
      assert.equal(settled?.errorCode, "undo_stale");
      assert.deepEqual(receiptRows(ctx.db, record.id).filter((row) => row.phase === "undo"), []);
    } finally {
      ctx.db.close();
    }
  });

  test("an undo of rename_collection whose collection is renamed again after its check: aborted, undo_stale (review #161 r8)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.rename_collection", { collectionId: "collection_a", name: "Payments" });
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      const [rename, params] = COLLECTION_NAME("collection_a");
      const racing = writeBeforeFirstEffect(ctx, (db) => db.run(rename, params));

      // ACT
      const undone = await undoProposal({ host: UNUSED_HOST, id: record.id, now: at(2 * MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done);
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM collections WHERE id = 'collection_a'").get()?.name, "Renamed elsewhere");
    } finally {
      ctx.db.close();
    }
  });


  test("move_sessions whose second session changes between its two batches: only the first moves, and its undo works (review #161 r8)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_2", "session_3"] });
      const racing = writeBeforeEffect(ctx, 2, (db) => db.run(...SESSION_TITLE("session_3")));

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });
      const afterConfirm = [sessionCollection(ctx.db, "session_2"), sessionCollection(ctx.db, "session_3")];
      const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));

      // ASSERT
      assert.ok(racing.race.done, "the change landed between the two moves");
      assert.ok(result.kind === "ok" && result.proposal.status === "executed", JSON.stringify(result));
      assert.deepEqual(batchCounts(result.proposal.result), { failed: 1, moved: 1 });
      assert.deepEqual(afterConfirm, ["collection_b", "collection_a"], "the second session is not moved");
      assert.deepEqual(receiptRows(ctx.db, record.id).filter((row) => row.phase === "execute").map((row) => row.item), ["session_2"]);
      assert.deepEqual(result.proposal.undo?.calls.filter((call) => call.tool === "pinar.move_session").map((call) => call.args.sessionId), ["session_2"]);
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.deepEqual([sessionCollection(ctx.db, "session_2"), sessionCollection(ctx.db, "session_3")], ["collection_a", "collection_a"]);
    } finally {
      ctx.db.close();
    }
  });

  test("an undo of move_sessions whose second session changes between its two calls: the first is undone, the second stays, undo_stale (review #161 r8)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_2", "session_3"] });
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed" && confirmed.proposal.undo);
      const [first, second] = confirmed.proposal.undo.calls.map((call) => String(call.args.sessionId));
      assert.deepEqual([first, second].sort(), ["session_2", "session_3"]);
      const racing = writeBeforeEffect(ctx, 2, (db) => db.run(...SESSION_TITLE(second)));

      // ACT
      const undone = await undoProposal({ host: UNUSED_HOST, id: record.id, now: at(2 * MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done, "the change landed between the two undo calls");
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.equal(userState(ctx.db), racing.race.before, "the second undo batch aborted whole");
      assert.deepEqual([sessionCollection(ctx.db, first), sessionCollection(ctx.db, second)], ["collection_a", "collection_b"]);
      assert.deepEqual(receiptRows(ctx.db, record.id).filter((row) => row.phase === "undo").map((row) => row.item), ["0"]);
      const settled = await ctx.store.getProposal(record.id);
      assert.equal(settled?.status, "executed");
      assert.equal(settled?.errorCode, "undo_stale");
    } finally {
      ctx.db.close();
    }
  });

  test("a value read twice during the revalidation and changed in between refuses the step as stale (review #161 r8, r11)", async () => {
    // ARRANGE: delete_pin_comment reads the session row for the session,
    // then again for the pin; the title (from the first read) changes in between.
    const ctx = cloudContext();
    try {
      seedPinsAndBatch(ctx, "open");
      const record = await propose(ctx.env, ctx.store, "pinar.delete_pin_comment", { commentId: "comment_1", pinId: "pin_1", sessionId: "session_1" });
      let sessionReads = 0;
      const racing: AssistantD1Database = {
        prepare(query) {
          if (query.startsWith("SELECT (SELECT json_array(collection_id, title") && ++sessionReads === 2) {
            ctx.db.run(...SESSION_TITLE("session_1"));
          }
          return ctx.d1.prepare(query);
        },
        batch: (statements) => ctx.d1.batch(statements),
      };
      const writer = cloudAssistantProposalWriter({ ...ctx.env, DB: racing }, PRINCIPAL, ORIGIN);
      assert.ok(writer);

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer });

      // ASSERT
      assert.ok(sessionReads >= 2);
      assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_stale", JSON.stringify(result));
      assert.ok(ctx.db.query("SELECT id FROM pin_comments WHERE id = 'comment_1'").get(), "the comment survives");
    } finally {
      ctx.db.close();
    }
  });

  test("move_sessions whose third session changes before the second batch (which does not concern it): the third batch still aborts (review #161 r8)", async () => {
    // ARRANGE: the second batch reads the third session's row, finds it
    // changed by another writer, and keeps the value the step revalidated.
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_1", "session_2", "session_3"] });
      const racing = writeBeforeEffect(ctx, 2, (db) => db.run(...SESSION_TITLE("session_3")));

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done);
      assert.ok(result.kind === "ok" && result.proposal.status === "executed", JSON.stringify(result));
      assert.deepEqual(batchCounts(result.proposal.result), { failed: 1, moved: 2 });
      assert.deepEqual(["session_1", "session_2", "session_3"].map((id) => sessionCollection(ctx.db, id)), ["collection_b", "collection_b", "collection_a"]);
      assert.deepEqual(receiptRows(ctx.db, record.id).map((row) => row.item), ["session_1", "session_2"]);
    } finally {
      ctx.db.close();
    }
  });

  // ---------- sessions of a deleted container (review #161 r9) ----------

  // Another project, the destination of a concurrent manual move.
  function seedOutside(ctx: CloudContext) {
    ctx.db.run("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_outside', 'usr_a', 'Elsewhere', ?, ?)", [NOW, NOW]);
    ctx.db.run("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_outside', 'project_outside', 'usr_a', 'Saved', ?, ?)", [NOW, NOW]);
  }

  // A D1 binding that runs a concurrent write right before the batch that
  // prepared a statement starting with `marker`.
  function writeBeforeBatchOf(ctx: CloudContext, marker: string, write: (db: Database) => void): RacingD1 {
    const race: Race = { before: "", done: false };
    let prepared = false;
    return {
      d1: {
        prepare(query) {
          if (query.trim().startsWith(marker)) prepared = true;
          return ctx.d1.prepare(query);
        },
        async batch(statements) {
          if (prepared && !race.done) {
            race.done = true;
            write(ctx.db);
            race.before = userState(ctx.db);
          }
          return ctx.d1.batch(statements);
        },
      },
      race,
    };
  }

  const MOVE_OUTSIDE = (db: Database) => db.run("UPDATE sessions SET collection_id = 'collection_outside', position = 0 WHERE id = 'session_1'");

  test("delete_project whose session was moved out of the project before its batch: the session stays out, nothing deleted, proposal_stale (review #161 r9)", async () => {
    // ARRANGE: the reviewer's interleaving, collection_a to collection_outside.
    const ctx = cloudContext();
    try {
      seedOutside(ctx);
      const record = await propose(ctx.env, ctx.store, "pinar.delete_project", { projectId: "project_a" });
      const racing = writeBeforeFirstEffect(ctx, MOVE_OUTSIDE);

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done);
      assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_stale", JSON.stringify(result));
      assert.equal(sessionCollection(ctx.db, "session_1"), "collection_outside", "the manual move survives");
      assert.equal(userState(ctx.db), racing.race.before, "nothing of the delete committed");
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  for (const [tool, args, marker] of [
    ["pinar.delete_project", { projectId: "project_a" }, "DELETE FROM projects WHERE id"],
    ["pinar.delete_collection", { collectionId: "collection_a" }, "DELETE FROM collections WHERE id"],
  ] satisfies Array<[string, Record<string, unknown>, string]>) {
    test(`a plain ${tool} racing a session moved out: the session stays out, nothing deleted, not found (review #161 r9)`, async () => {
      // ARRANGE
      const ctx = cloudContext();
      try {
        seedOutside(ctx);
        const racing = writeBeforeBatchOf(ctx, marker, MOVE_OUTSIDE);

        // ACT
        const call = cloudAssistantToolHost({ ...ctx.env, DB: racing.d1 }, PRINCIPAL, ORIGIN, { writes: true }).callTool(tool, args);

        // ASSERT
        await assert.rejects(call, /NOT_FOUND/);
        assert.ok(racing.race.done);
        assert.equal(sessionCollection(ctx.db, "session_1"), "collection_outside");
        assert.equal(userState(ctx.db), racing.race.before, "the batch aborted whole");
      } finally {
        ctx.db.close();
      }
    });

    test(`a plain ${tool} racing a session added to a deleted collection: nothing deleted, not found (review #161 r9)`, async () => {
      // ARRANGE: a session enters collection_a after the listing.
      const ctx = cloudContext();
      try {
        const racing = writeBeforeBatchOf(ctx, marker, (db) => db.run(
          "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) VALUES ('session_new', 'https://example.test/new', 'new', 'session_new', '', 0, '[]', ?, 'usr_a', 'pro', 1, 1, 'collection_a', 9)",
          [NOW],
        ));

        // ACT
        const call = cloudAssistantToolHost({ ...ctx.env, DB: racing.d1 }, PRINCIPAL, ORIGIN, { writes: true }).callTool(tool, args);

        // ASSERT
        await assert.rejects(call, /NOT_FOUND/);
        assert.ok(racing.race.done);
        assert.equal(sessionCollection(ctx.db, "session_new"), "collection_a");
        assert.equal(userState(ctx.db), racing.race.before, "the batch aborted whole");
      } finally {
        ctx.db.close();
      }
    });
  }

  // ---------- padded arguments (review #161 r10) ----------

  // The Cloud handlers trim a resource id and a text, and refuse a padded id
  // inside a list (ids, sessionIds, items).
  const PADDED_CLOUD_CASES: Array<[string, Record<string, unknown>]> = [
    ["pinar.add_pin_comment", { body: " Recheck ", pinId: " pin_1 ", sessionId: " session_1 " }],
    ["pinar.create_collection", { name: " Billing ", parentId: " collection_a ", projectId: " project_a " }],
    ["pinar.create_pin", { comment: " Wrong total ", sessionId: " session_1 " }],
    ["pinar.create_session", { collectionId: " collection_b ", page: { title: " Pricing ", url: "https://example.test/pricing" } }],
    ["pinar.edit_pin_comment", { body: " Fine now ", commentId: " comment_1 ", pinId: " pin_1 ", sessionId: " session_1 " }],
    ["pinar.move_session", { collectionId: " collection_b ", sessionId: " session_2 " }],
    ["pinar.move_sessions", { collectionId: " collection_b ", sessionIds: ["session_2", "session_3"] }],
    ["pinar.reorder_collections", { items: [{ id: "collection_b", parentId: null }, { id: "collection_a", parentId: "collection_b" }], projectId: " project_a " }],
    ["pinar.reorder_sessions", { collectionId: " collection_a ", ids: ["session_3", "session_1", "session_2"] }],
    ["pinar.rename_batch", { batchId: " batch_1 ", label: " Sprint 13 " }],
    ["pinar.rename_collection", { collectionId: " collection_a ", name: " Payments " }],
    ["pinar.rename_project", { name: " Web ", projectId: " project_a " }],
  ];

  for (const [tool, args] of PADDED_CLOUD_CASES) {
    test(`${tool} with padded resource ids and text: its predicted undo matches the stored state, so an immediate undo succeeds (review #161 r10)`, async () => {
      // ARRANGE
      const ctx = cloudContext();
      try {
        seedPinsAndBatch(ctx, "open");
        const record = await propose(ctx.env, ctx.store, tool, args);

        // ACT
        const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
        const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));

        // ASSERT
        assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed" && confirmed.proposal.undo, `${tool}: ${JSON.stringify(confirmed)}`);
        assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", `${tool}: ${JSON.stringify(undone)}`);
      } finally {
        ctx.db.close();
      }
    });
  }

  test("reorder_collections with a spaced parentId on the Cloud: the handler refuses it, nothing changes (review #161 r10)", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.reorder_collections", { items: [{ id: "collection_a", parentId: null }, { id: "collection_b", parentId: " collection_a " }], projectId: "project_a" });
      const before = userState(ctx.db);

      // ACT
      const result = await step(ctx, "confirm", record.id, at(MINUTE));

      // ASSERT
      assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_failed", JSON.stringify(result));
      assert.equal(userState(ctx.db), before);
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  // ---------- one version per read (review #161 r11) ----------

  test("an A, B, A alternation around the revalidation: the read and its snapshot see the same version, so the effect batch aborts (review #161 r11)", async () => {
    // ARRANGE: proposed over name B; the name is A when the step starts, B
    // when its revalidation reads it, and A again before the effect.
    const ctx = cloudContext();
    try {
      ctx.db.run("UPDATE projects SET name = 'B' WHERE id = 'project_a'");
      const record = await propose(ctx.env, ctx.store, "pinar.rename_project", { name: "C", projectId: "project_a" });
      ctx.db.run("UPDATE projects SET name = 'A' WHERE id = 'project_a'");
      let readAsB = false;
      ctx.fault.when = (sql) => {
        if (!readAsB && sql.startsWith("SELECT * FROM projects WHERE owner_id")) {
          readAsB = true;
          ctx.db.run("UPDATE projects SET name = 'B' WHERE id = 'project_a'");
        }
        return false;
      };
      const racing = writeBeforeFirstEffect(ctx, (db) => db.run("UPDATE projects SET name = 'A' WHERE id = 'project_a'"));

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(readAsB && racing.race.done, "the revalidation read B, then the name went back to A");
      assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_stale", JSON.stringify(result));
      assert.equal(ctx.db.query<{ name: string }, []>("SELECT name FROM projects WHERE id = 'project_a'").get()?.name, "A");
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  // ---------- ids equal once trimmed (review #161 r11) ----------

  const DUPLICATED_LISTS: Array<[string, Record<string, unknown>, string]> = [
    ["pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_1", " session_1 "] }, "sessionIds"],
    ["pinar.reorder_sessions", { collectionId: "collection_a", ids: ["session_1", " session_1 ", "session_2", "session_3"] }, "ids"],
    ["pinar.reorder_projects", { ids: ["project_a", " project_a "] }, "ids"],
    ["pinar.reorder_collections", { items: [{ id: "collection_a", parentId: null }, { id: " collection_a ", parentId: null }, { id: "collection_b", parentId: null }], projectId: "project_a" }, "items"],
  ];

  for (const [tool, args, key] of DUPLICATED_LISTS) {
    test(`${tool} naming an id twice once trimmed is refused before anything runs (review #161 r11)`, async () => {
      // ARRANGE
      const ctx = cloudContext();
      try {
        const before = userState(ctx.db);

        // ACT
        const prepared = await prepareProposal({ args, reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), tool });

        // ASSERT
        assert.deepEqual(prepared, { ok: false, problems: [`${key} lists an id more than once`] });
        assert.equal(userState(ctx.db), before);
      } finally {
        ctx.db.close();
      }
    });
  }

  test("an undo whose reads see two versions of a value (changed between two statements of one read) is refused as undo_stale (review #161 r11)", async () => {
    // ARRANGE: the undo of reorder_sessions reads the collection's order;
    // the order changes between the statements of that read.
    const ctx = cloudContext();
    try {
      const record = await propose(ctx.env, ctx.store, "pinar.reorder_sessions", { collectionId: "collection_a", ids: ["session_3", "session_1", "session_2"] });
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      // The read finds the collection, then lists its sessions.
      let collectionRead = false;
      let changed = false;
      ctx.fault.when = (sql) => {
        if (sql.startsWith("SELECT (SELECT")) return false;
        if (/FROM collections/.test(sql)) collectionRead = true;
        else if (collectionRead && !changed && /FROM sessions/.test(sql)) {
          changed = true;
          ctx.db.run("UPDATE sessions SET position = 9 WHERE id = 'session_1'");
        }
        return false;
      };

      // ACT
      const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));

      // ASSERT
      assert.ok(changed, "the order changed between the two statements of the read");
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.equal((await ctx.store.getProposal(record.id))?.errorCode, "undo_stale");
    } finally {
      ctx.db.close();
    }
  });

  // ---------- pinar.update_preferences (#161 machinery) ----------

  interface PreferenceRow {
    capture_collection_id: string | null;
    capture_project_id: string | null;
    handoff_mode: string;
    include_screenshot: number;
    language: string | null;
    sensitive_query_keys: string;
  }

  const preferenceRow = (db: Database) =>
    db.query<PreferenceRow, []>("SELECT capture_collection_id, capture_project_id, handoff_mode, include_screenshot, language, sensitive_query_keys FROM owner_preferences WHERE owner_id = 'usr_a'").get();

  // The person's row before the proposal: English, screenshots on, captures
  // to Checkout, and a private key list the assistant never touches.
  const SEEDED_PREFERENCES: PreferenceRow = {
    capture_collection_id: "collection_a",
    capture_project_id: "project_a",
    handoff_mode: "compact",
    include_screenshot: 1,
    language: "en",
    sensitive_query_keys: "session_token",
  };

  function seedPreferences(db: Database) {
    db.run(
      "INSERT INTO owner_preferences (owner_id, handoff_mode, include_screenshot, updated_at, capture_project_id, capture_collection_id, language, sensitive_query_keys) VALUES ('usr_a', 'compact', 1, ?, 'project_a', 'collection_a', 'en', 'session_token')",
      [NOW],
    );
  }

  const PREFERENCE_PATCH = { captureDestination: { collectionId: "collection_b", projectId: "project_a" }, includeScreenshot: false };
  const PATCHED_PREFERENCES: PreferenceRow = { ...SEEDED_PREFERENCES, capture_collection_id: "collection_b", include_screenshot: 0 };

  test("update_preferences commits with its receipt and its undo restores exactly the previous values", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      seedPreferences(ctx.db);
      const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);

      // ACT
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      const afterConfirm = preferenceRow(ctx.db);
      const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));

      // ASSERT
      assert.deepEqual(record.display, { action: "update_preferences", params: { "captureDestination.from": "Checkout", "captureDestination.to": "Onboarding", count: 2, "includeScreenshot.from": "on", "includeScreenshot.to": "off" } });
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed", JSON.stringify(confirmed));
      assert.deepEqual(confirmed.proposal.undo?.calls, [{ args: { captureDestination: { collectionId: "collection_a", projectId: "project_a" }, includeScreenshot: true }, tool: "pinar.update_preferences" }]);
      assert.deepEqual(receiptRows(ctx.db, record.id).map((row) => [row.phase, row.item]), [["execute", ""], ["undo", "0"]]);
      assert.deepEqual(afterConfirm, PATCHED_PREFERENCES);
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.deepEqual(preferenceRow(ctx.db), SEEDED_PREFERENCES, "the private key list never changes");
    } finally {
      ctx.db.close();
    }
  });

  test("update_preferences whose patched key changes before its first write: the batch aborts whole, proposal_stale", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      seedPreferences(ctx.db);
      const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);
      const racing = writeBeforeFirstEffect(ctx, (db) => db.run("UPDATE owner_preferences SET include_screenshot = 0 WHERE owner_id = 'usr_a'"));

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done, "the concurrent write landed before the first effect batch");
      assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_stale", JSON.stringify(result));
      assert.equal(userState(ctx.db), racing.race.before, "nothing of the effect committed");
      assert.equal(preferenceRow(ctx.db)?.capture_collection_id, "collection_a");
      assert.deepEqual(receiptRows(ctx.db, record.id), []);
    } finally {
      ctx.db.close();
    }
  });

  test("update_preferences racing a change to another preference: the effect lands and keeps the other change", async () => {
    // ARRANGE: the handler already read the row when the language changes.
    const ctx = cloudContext();
    try {
      seedPreferences(ctx.db);
      const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);
      const racing = writeBeforeFirstEffect(ctx, (db) => db.run("UPDATE owner_preferences SET handoff_mode = 'full', language = 'fr' WHERE owner_id = 'usr_a'"));

      // ACT
      const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done);
      assert.ok(result.kind === "ok" && result.proposal.status === "executed", JSON.stringify(result));
      assert.deepEqual(preferenceRow(ctx.db), { ...PATCHED_PREFERENCES, handoff_mode: "full", language: "fr" });
    } finally {
      ctx.db.close();
    }
  });

  test("an undo of update_preferences whose patched key changed since the effect is undo_stale and restores nothing", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      seedPreferences(ctx.db);
      const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      ctx.db.run("UPDATE owner_preferences SET include_screenshot = 1 WHERE owner_id = 'usr_a'");

      // ACT
      const undone = await step(ctx, "undo", record.id, at(2 * MINUTE));

      // ASSERT
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.deepEqual(preferenceRow(ctx.db), { ...PATCHED_PREFERENCES, include_screenshot: 1 }, "the destination stays where the effect put it");
      assert.deepEqual(receiptRows(ctx.db, record.id).filter((row) => row.phase === "undo"), []);
    } finally {
      ctx.db.close();
    }
  });

  test("an undo of update_preferences whose patched key changes after its check: the batch aborts, undo_stale", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      seedPreferences(ctx.db);
      const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);
      const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
      assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      const racing = writeBeforeFirstEffect(ctx, (db) => db.run("UPDATE owner_preferences SET capture_collection_id = NULL, capture_project_id = NULL WHERE owner_id = 'usr_a'"));

      // ACT
      const undone = await undoProposal({ host: UNUSED_HOST, id: record.id, now: at(2 * MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

      // ASSERT
      assert.ok(racing.race.done);
      assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
      assert.equal(userState(ctx.db), racing.race.before, "the undo batch aborted whole");
    } finally {
      ctx.db.close();
    }
  });

  // A destination collection that stops being the person's between the
  // step's check and its write: deleted (its sessions moved out first), or
  // handed to another account.
  const DESTINATION_RACES = {
    deleted: (id: string) => (db: Database) => {
      db.run("UPDATE sessions SET collection_id = ? WHERE collection_id = ?", [id === "collection_a" ? "collection_b" : "collection_a", id]);
      db.run("DELETE FROM collections WHERE id = ?", [id]);
    },
    foreign: (id: string) => (db: Database) => {
      db.run("INSERT INTO users (id, email, plan, created_at, updated_at) VALUES ('usr_b', 'b@example.test', 'pro', ?, ?)", [NOW, NOW]);
      db.run("UPDATE collections SET owner_id = 'usr_b' WHERE id = ?", [id]);
    },
  };

  for (const [mode, race] of Object.entries(DESTINATION_RACES)) {
    test(`an undo of update_preferences whose restored destination is ${mode} after its check: aborted whole, undo_stale (review P2)`, async () => {
      // ARRANGE: the undo restores Checkout (collection_a) as the destination.
      const ctx = cloudContext();
      try {
        seedPreferences(ctx.db);
        const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);
        const confirmed = await step(ctx, "confirm", record.id, at(MINUTE));
        assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
        const racing = writeBeforeFirstEffect(ctx, race("collection_a"));

        // ACT
        const undone = await undoProposal({ host: UNUSED_HOST, id: record.id, now: at(2 * MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

        // ASSERT
        assert.ok(racing.race.done, "the collection changed after the undo's check, before its write");
        assert.deepEqual(undone, { code: "undo_stale", kind: "conflict" });
        assert.deepEqual(preferenceRow(ctx.db), PATCHED_PREFERENCES, "no preference was restored");
        assert.deepEqual(receiptRows(ctx.db, record.id).filter((row) => row.phase === "undo"), []);
      } finally {
        ctx.db.close();
      }
    });

    test(`update_preferences whose new destination is ${mode} before its first write: aborted whole, proposal_stale (review P2)`, async () => {
      // ARRANGE: the patch sets Onboarding (collection_b) as the destination.
      const ctx = cloudContext();
      try {
        seedPreferences(ctx.db);
        const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);
        const racing = writeBeforeFirstEffect(ctx, race("collection_b"));

        // ACT
        const result = await confirmProposal({ host: UNUSED_HOST, id: record.id, now: at(MINUTE), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), store: ctx.store, writer: racingWriter(ctx, racing) });

        // ASSERT
        assert.ok(racing.race.done);
        assert.ok(result.kind === "ok" && result.proposal.status === "failed" && result.proposal.errorCode === "proposal_stale", JSON.stringify(result));
        assert.deepEqual(preferenceRow(ctx.db), SEEDED_PREFERENCES, "nothing of the effect committed");
        assert.deepEqual(receiptRows(ctx.db, record.id), []);
      } finally {
        ctx.db.close();
      }
    });
  }

  test("the Cloud reader's preferences fail with D1 instead of reading as the defaults", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      seedPreferences(ctx.db);
      ctx.fault.when = (sql) => sql.includes("sensitive_query_keys") && sql.trimStart().startsWith("SELECT");

      // ACT
      const read = cloudAssistantStateReader(ctx.env, PRINCIPAL).preferences(["language"]);

      // ASSERT
      await assert.rejects(read, /injected D1 failure/);
      ctx.fault.when = () => false;
      assert.equal((await cloudAssistantStateReader(ctx.env, PRINCIPAL).preferences(["language"]))?.language, "en");
    } finally {
      ctx.db.close();
    }
  });

  test("update_preferences whose final write is lost: recovery settles it executed with the undo committed with the effect", async () => {
    // ARRANGE
    const ctx = cloudContext();
    try {
      seedPreferences(ctx.db);
      const record = await propose(ctx.env, ctx.store, "pinar.update_preferences", PREFERENCE_PATCH);
      ctx.fault.when = (sql, values) => finalWrite("executed")(sql, values) || finalWrite("failed")(sql, values);
      await assert.rejects(step(ctx, "confirm", record.id, at(MINUTE)));
      ctx.fault.when = () => false;
      assert.deepEqual(preferenceRow(ctx.db), PATCHED_PREFERENCES, "the effect committed");
      const stuck = await ctx.store.getProposal(record.id);
      assert.ok(stuck);
      assert.equal(stuck.status, "executing");

      // ACT
      const recovered = await recoverProposal({ now: at(STALE)(), reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), record: stuck, store: ctx.store });
      const undone = await step(ctx, "undo", record.id, at(STALE));

      // ASSERT
      assert.equal(recovered.status, "executed");
      assert.deepEqual(recovered.result, { ok: true });
      assert.deepEqual(recovered.undo?.calls, [{ args: { captureDestination: { collectionId: "collection_a", projectId: "project_a" }, includeScreenshot: true }, tool: "pinar.update_preferences" }]);
      assert.ok(undone.kind === "ok" && undone.proposal.status === "undone", JSON.stringify(undone));
      assert.deepEqual(preferenceRow(ctx.db), SEEDED_PREFERENCES);
    } finally {
      ctx.db.close();
    }
  });
});

describe("PIN-98 cloud batch adapters", () => {
  test("SQLite cloud: barrier before revision CAS loses to confirm and repeated revision converges", async () => {
    const ctx = cloudContext();
    try {
      const parent = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_1", "session_2"] });
      const reader = cloudAssistantStateReader(ctx.env, PRINCIPAL);
      let release!: () => void;
      let entered!: () => void;
      let count = 0;
      const paused = new Promise<void>((resolve) => { entered = resolve; });
      const resume = new Promise<void>((resolve) => { release = resolve; });
      const store = { ...ctx.store, reviseProposal: async (input: Parameters<typeof ctx.store.reviseProposal>[0]) => { if (++count === 2) entered(); await resume; return ctx.store.reviseProposal(input); } };
      const input = { id: parent.id, removedItemKeys: [], store, reader, now: at(MINUTE) };
      const revisions = [reviseProposal(input), reviseProposal(input)];
      try { await paused; } finally { release(); }
      const [first, second] = await Promise.all(revisions);
      assert.ok(first.kind === "ok" && second.kind === "ok");
      assert.equal(first.proposal.id, second.proposal.id);
      let resumeNext!: () => void;
      let nextEntered!: () => void;
      const atNext = new Promise<void>((resolve) => { nextEntered = resolve; });
      const next = new Promise<void>((resolve) => { resumeNext = resolve; });
      const revision = reviseProposal({ ...input, id: first.proposal.id, store: { ...ctx.store, reviseProposal: async (input) => { nextEntered(); await next; return ctx.store.reviseProposal(input); } } });
      try {
        await atNext;
        const confirmed = await step(ctx, "confirm", first.proposal.id, at(MINUTE));
        assert.ok(confirmed.kind === "ok" && confirmed.proposal.status === "executed");
      } finally { resumeNext(); }
      assert.equal((await revision).kind, "conflict");
      assert.equal((await ctx.store.listProposals(parent.threadId)).filter((proposal) => proposal.status === "proposed").length, 0);
    } finally { ctx.db.close(); }
  });

  test("SQLite cloud: revision after final message is atomic on child insertion failure and retry", async () => {
    const ctx = cloudContext();
    try {
      const parent = await propose(ctx.env, ctx.store, "pinar.move_sessions", { collectionId: "collection_b", sessionIds: ["session_1", "session_2"] });
      await ctx.store.appendMessage({ id: parent.messageId, threadId: parent.threadId, role: "assistant", status: "final", text: "Proposed", errorCode: null, ask: null, createdAt: NOW });
      const removedItemKeys = [parent.display.batch!.items[0].itemKey];
      const input = { id: parent.id, removedItemKeys, store: ctx.store, reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), now: at(MINUTE) };
      ctx.fault.when = (sql) => sql.startsWith("INSERT INTO assistant_proposals");
      await assert.rejects(reviseProposal(input), /injected D1 failure/);
      ctx.fault.when = () => false;
      assert.equal((await ctx.store.getProposal(parent.id))!.status, "proposed");
      assert.equal((await ctx.store.listProposals(parent.threadId)).length, 1);
      const revised = await reviseProposal(input);
      assert.ok(revised.kind === "ok");
      assert.deepEqual(revised.proposal.args, { collectionId: "collection_b", sessionIds: ["session_2"] });
      const replay = await reviseProposal(input);
      assert.ok(replay.kind === "ok");
      assert.equal(replay.proposal.id, revised.proposal.id);
      assert.equal(publicProposal((await ctx.store.getProposal(parent.id))!, at(MINUTE)()).supersededBy, revised.proposal.id);
      await assert.rejects(ctx.store.createProposal({ ...parent, id: newAssistantProposalId() }), /turn not running/);
      const outsider = cloudAssistantStore(ctx.env, "other-owner");
      assert.equal((await reviseProposal({ ...input, store: outsider })).kind, "not_found");
    } finally { ctx.db.close(); }
  });

  test("cloud delete batch refuses a foreign target and scope lost before confirm without effects", async () => {
    const ctx = cloudContext();
    try {
      ctx.db.run("INSERT INTO users (id,email,plan,created_at,updated_at) VALUES ('usr_b','b@example.test','pro','now','now')");
      const parent = await propose(ctx.env, ctx.store, "pinar.delete_collections", { collectionIds: ["collection_a", "collection_b"] });
      ctx.db.run("UPDATE collections SET owner_id = 'usr_b' WHERE id = 'collection_a'");
      const reader = cloudAssistantStateReader(ctx.env, PRINCIPAL);
      assert.equal((await prepareProposal({ tool: "pinar.delete_collections", args: { collectionIds: ["collection_a"] }, reader })).ok, false);
      const result = await step(ctx, "confirm", parent.id, at(MINUTE));
      assert.ok(result.kind === "ok");
      assert.equal(result.proposal.errorCode, "proposal_stale");
      assert.equal(publicProposal(result.proposal, at(MINUTE)()).batch!.counts.succeeded, 0);
      assert.equal(receiptRows(ctx.db, parent.id).length, 0);
      assert.equal(sessionCollection(ctx.db, "session_1"), "collection_a");
      assert.equal(ctx.db.query<{ n: number }, []>("SELECT count(*) AS n FROM collections WHERE id IN ('collection_a','collection_b')").get()!.n, 2);
    } finally { ctx.db.close(); }
  });

  test("cloud delete batch: crash after effect+receipt before settle recovers without repeating or deleting captures/pins", async () => {
    const ctx = cloudContext();
    try {
      ctx.db.run("UPDATE sessions SET pins_json = '[{\"number\":1,\"comment\":\"keep\"}]', pin_count = 1 WHERE id = 'session_1'");
      const parent = await propose(ctx.env, ctx.store, "pinar.delete_collections", { collectionIds: ["collection_a", "collection_b"] });
      const beforePins = ctx.db.query<{ pins_json: string }, []>("SELECT pins_json FROM sessions WHERE id = 'session_1'").get()!.pins_json;
      ctx.fault.when = (sql, values) => finalWrite("executed")(sql, values) || finalWrite("failed")(sql, values);
      await assert.rejects(step(ctx, "confirm", parent.id, at(MINUTE)));
      ctx.fault.when = () => false;
      assert.equal(receiptRows(ctx.db, parent.id).length, 2, "both effects committed with receipts");
      assert.equal(ctx.db.query<{ n: number }, []>("SELECT count(*) AS n FROM sessions").get()!.n, 3);
      assert.equal(ctx.db.query<{ pins_json: string }, []>("SELECT pins_json FROM sessions WHERE id = 'session_1'").get()!.pins_json, beforePins);
      const stuck = await ctx.store.getProposal(parent.id);
      assert.ok(stuck);
      const recovered = await recoverProposal({ record: stuck, store: ctx.store, reader: cloudAssistantStateReader(ctx.env, PRINCIPAL), now: at(STALE)() });
      assert.equal(recovered.status, "executed");
      assert.deepEqual(publicProposal(recovered, at(STALE)()).batch!.counts, { succeeded: 2, failed: 0, skipped: 0, unknown: 0 });
      assert.equal(recovered.undo, null);
      assert.equal((await step(ctx, "confirm", parent.id, at(STALE))).kind, "ok");
      assert.equal(receiptRows(ctx.db, parent.id).length, 2);
    } finally { ctx.db.close(); }
  });

  test("libSQL cloud: final-message revision CAS and delete batch receipts use the actual adapter", async () => {
    const client = createClient({ url: "file::memory:" });
    try {
      for (const sql of migrationSql()) await client.executeMultiple(sql);
      await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('usr_a','a@example.test','pro',1,'active','now','now')");
      await client.execute("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_a','usr_a','Site','now','now')");
      for (const id of ["collection_a", "collection_b"]) await client.execute({ sql: "INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, 'project_a', 'usr_a', ?, 'now','now')", args: [id, id] });
      const env: CloudEnv = { DB: createLibsqlD1(client), DEPLOYMENT_ENV: "staging" };
      const store = cloudAssistantStore(env, PRINCIPAL.id);
      const reader = cloudAssistantStateReader(env, PRINCIPAL);
      const parent = await propose(env, store, "pinar.delete_collections", { collectionIds: ["collection_a", "collection_b"] });
      await store.appendMessage({ id: parent.messageId, threadId: parent.threadId, role: "assistant", status: "stopped", text: "Proposed", ask: null, errorCode: null, createdAt: NOW });
      const revised = await reviseProposal({ id: parent.id, removedItemKeys: [parent.display.batch!.items[0].itemKey], store, reader, now: at(MINUTE) });
      assert.ok(revised.kind === "ok");
      assert.equal((await store.getProposal(parent.id))!.status, "rejected");
      const writer = cloudAssistantProposalWriter(env, PRINCIPAL, ORIGIN);
      assert.ok(writer);
      const confirmed = await confirmProposal({ id: revised.proposal.id, host: UNUSED_HOST, store, reader, writer, now: at(2 * MINUTE) });
      assert.ok(confirmed.kind === "ok");
      assert.equal(publicProposal(confirmed.proposal, at(2 * MINUTE)()).batch!.counts.succeeded, 1);
      assert.equal((await store.listProposalReceipts(revised.proposal.id, "execute")).length, 1);
      assert.equal((await client.execute("SELECT id FROM collections WHERE id = 'collection_a'")).rows.length, 1);
      assert.equal((await client.execute("SELECT id FROM collections WHERE id = 'collection_b'")).rows.length, 0);
    } finally { client.close(); }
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
