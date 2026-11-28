// PIN-137: one session, one shot — its own id, or nothing.
//
// The bucket object `shots/<X>.png` is written only by the upload, always
// under the uploader's own gated session id, so `shots/<X>.png` belongs to
// session `X` alone. Every read, delete and shot URL is derived from that, and
// `byte_size` is whatever the server measured for that one object. These tests
// run the rule through the real REST, MCP and public entry points with two
// accounts, in both storage modes, and prove the four consequences the owner
// chose: a save can never name another session's shot; a read needs the row to
// own its shot; a delete always removes the object its own id names; a new row
// claims (and removes) any leftover object under the id it just claimed.
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { CURRENT_LEGAL_VERSION } from "../lib/legal-documents";
import {
  cleanupOldRecords,
  type CloudEnv,
  cloudPinSourceData,
  findOwnedSession,
  handleCloudApiRequest,
  handleCloudPublicRequest,
  type Principal,
  persistSession,
  resetCloudMemoryStateForTests,
  setCloudNowForTests,
} from "./cloud-api";

const NOW = "2026-11-20T12:00:00.000Z";
const LATER = "2027-01-01T12:00:00.000Z";
const ANCIENT = "2020-01-01T00:00:00.000Z";
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const VALID_PNG = `data:image/png;base64,${PNG_BASE64}`;
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64").byteLength;
const FOREIGN_BYTES = Buffer.from("foreign object bytes that are not this session's shot").byteLength;
const REMOTE_FREE_LEGAL_ACCEPTANCE = {
  acceptableUseVersion: CURRENT_LEGAL_VERSION,
  accepted: true,
  locale: "en",
  privacyVersion: CURRENT_LEGAL_VERSION,
  termsVersion: CURRENT_LEGAL_VERSION,
};

const TEST_ENV: CloudEnv = {
  AUTH_PEPPER: "test-auth-pepper",
  EXTENSION_ORIGIN: "chrome-extension://pinar-test",
  PRICING_AI_CREDITS_500_BRL_CENTS: "990",
  PRICING_AI_CREDITS_500_USD_CENTS: "299",
  PRICING_STORAGE_5GB_12M_BRL_CENTS: "2990",
  PRICING_STORAGE_5GB_12M_USD_CENTS: "799",
  PRICING_STORAGE_1GB_12M_BRL_CENTS: "990",
  PRICING_STORAGE_1GB_12M_USD_CENTS: "299",
  PRICING_YEARLY_BRL_CENTS: "9900",
  PRICING_YEARLY_USD_CENTS: "2900",
};

const identityA = { id: `ins_${"A".repeat(24)}`, token: `pit_${"a".repeat(43)}` };
const identityB = { id: `ins_${"B".repeat(24)}`, token: `pit_${"b".repeat(43)}` };

function identityHeaders(identity: typeof identityA) {
  return new Headers({
    authorization: `Bearer ${identity.token}`,
    "x-pinar-installation-id": identity.id,
  });
}

async function jsonBody(response: Response) {
  const body: unknown = await response.json();
  assert.equal(typeof body, "object");
  return body as Record<string, unknown>;
}

function api(path: string, init: RequestInit = {}, env: CloudEnv = TEST_ENV) {
  return handleCloudApiRequest(new Request(`https://pinar.test${path}`, init), env);
}

function bucketBinding() {
  const deletedKeys: string[] = [];
  const getKeys: string[] = [];
  const objects = new Map<string, Uint8Array>();
  const putKeys: string[] = [];
  // What the stored copy's HTTP metadata carries. A public cache lifetime here
  // is the temptation the authorized answer must not pass through (F5), and the
  // disposition marker proves the copy's metadata really was written.
  let objectCacheControl: string | null = null;
  // A one-shot interleaving hook: the operation that fires it runs the other
  // account's request inside the bucket window (PIN-139), the way the review's
  // PROBE-8 did for the id-creation race. It is cleared before it runs, so the
  // nested request's own bucket calls never fire it again.
  let putHook: (() => Promise<void>) | null = null;
  let deleteHook: (() => Promise<void>) | null = null;
  async function runHook(hook: (() => Promise<void>) | null) {
    if (hook) await hook();
  }
  const binding = {
    async delete(key: string) {
      deletedKeys.push(key);
      objects.delete(key);
      const hook = deleteHook;
      deleteHook = null;
      await runHook(hook);
    },
    async get(key: string) {
      getKeys.push(key);
      const value = objects.get(key);
      if (!value) return null;
      return {
        body: new Response(new Uint8Array(value)).body,
        httpEtag: `etag-${key}`,
        writeHttpMetadata(headers: Headers) {
          headers.set("content-disposition", `inline; filename="${key.split("/").pop()}"`);
          if (objectCacheControl) headers.set("cache-control", objectCacheControl);
        },
      };
    },
    async put(key: string, value: Uint8Array) {
      putKeys.push(key);
      objects.set(key, value);
      const hook = putHook;
      putHook = null;
      await runHook(hook);
    },
  } as unknown as NonNullable<CloudEnv["PINAR_BUCKET"]>;
  // An object that exists with no accounting row behind it: what a failed
  // bucket delete leaves, and what a rewrite can strand. It goes straight into
  // the map, so the trackers keep naming only what the server itself did.
  async function plant(key: string, bytes = FOREIGN_BYTES) {
    objects.set(key, new Uint8Array(bytes));
  }
  function serveObjectMetadata(cacheControl: string | null) {
    objectCacheControl = cacheControl;
  }
  function armPutHook(hook: () => Promise<void>) {
    putHook = hook;
  }
  function armDeleteHook(hook: () => Promise<void>) {
    deleteHook = hook;
  }
  return { armDeleteHook, armPutHook, binding, deletedKeys, getKeys, objects, plant, putKeys, serveObjectMetadata };
}

function migratedDatabase() {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, directory), "utf8"));
  }
  return db;
}

function sqliteD1(db: Database): NonNullable<CloudEnv["DB"]> {
  const statement = (query: string) => {
    let params: unknown[] = [];
    const bound = {
      async all() {
        return { results: db.query(query).all(...params) as Record<string, unknown>[] };
      },
      bind(...values: unknown[]) {
        params = values.map((value) => value === undefined ? null : value);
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
  return {
    async batch(statements) {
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
    },
    prepare(query: string) {
      return statement(query);
    },
  };
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function accountCookie(db: Database, userId: string, email: string, token: string, plan: "free" | "pro" = "free") {
  db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)")
    .run(userId, email, plan, plan === "pro" ? 1 : 0, NOW, NOW);
  const tokenHash = await sha256(token);
  db.query("INSERT INTO web_sessions (token_hash, owner_type, owner_id, expires_at, revoked_at, created_at) VALUES (?, 'account', ?, ?, NULL, ?)")
    .run(tokenHash, userId, LATER, NOW);
  return `pinar_session=${token}`;
}

function jsonRequest(path: string, body: unknown, headers: Record<string, string>, method = "POST", env = dbEnv()) {
  return handleCloudApiRequest(new Request(`https://pinar.test${path}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
    method,
  }), env);
}

let currentDatabase: Database | null = null;
let currentEnv: CloudEnv = TEST_ENV;

function dbEnv() {
  if (!currentDatabase) throw new Error("no database open for this test");
  return currentEnv;
}

function uploadShot(cookie: string, id: string, env: CloudEnv) {
  return api("/api/shots", {
    body: JSON.stringify({
      id,
      image: VALID_PNG,
      page: { title: `Shot ${id}`, url: `https://example.test/${id}` },
      pins: [{ comment: `Pin on ${id}`, number: 1 }],
    }),
    headers: { cookie, "content-type": "application/json" },
    method: "POST",
  }, env);
}

async function publishShare(cookie: string, resourceId: string, env: CloudEnv, resourceType = "session") {
  const response = await jsonRequest(
    "/api/shares/publish",
    { resourceId, resourceType },
    { cookie },
    "POST",
    env,
  );
  const body = await jsonBody(response);
  assert.equal(response.status, 201, JSON.stringify(body));
  return String((body.shareToken as Record<string, unknown>).token);
}

async function rowOf(db: Database, id: string) {
  return db.query("SELECT * FROM sessions WHERE id = ?").get(id) as Record<string, unknown> | null;
}

// What the account has counted, straight from the same sum the quota uses.
function usedBytes(db: Database, userId: string) {
  const row = db.query("SELECT COALESCE(SUM(byte_size), 0) AS bytes FROM sessions WHERE user_id = ?")
    .get(userId) as { bytes: number };
  return Number(row.bytes);
}

function insertProject(db: Database, id: string, ownerId: string) {
  db.query("INSERT INTO projects (id, owner_id, name, position, is_protected, created_at, updated_at) VALUES (?, ?, ?, 0, 0, ?, ?)")
    .run(id, ownerId, `Project ${id}`, NOW, NOW);
}

function insertCollection(db: Database, id: string, projectId: string, ownerId: string) {
  db.query("INSERT INTO collections (id, project_id, owner_id, name, position, is_protected, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)")
    .run(id, projectId, ownerId, `Collection ${id}`, NOW, NOW);
}

// A row written the way an older build wrote one: its `shot_id` names another
// session. The API can no longer produce this shape; it is the data the fix
// has to survive.
function insertLegacyReference(db: Database, id: string, userId: string, referencedShotId: string, byteSize: number) {
  db.query(
    "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
    + "VALUES (?, ?, ?, ?, ?, 0, '[]', ?, ?, 'free', 0, ?, NULL, 0)",
  ).run(
    id,
    `https://example.test/${id}`,
    `Legacy reference ${id}`,
    referencedShotId,
    `https://pinar.test/shots/${referencedShotId}.png`,
    NOW,
    userId,
    byteSize,
  );
}

const cookies = new Map<string, string>();

function accountCookieFor(env: CloudEnv, who: "a" | "b") {
  const cookie = cookies.get(who);
  if (!cookie) throw new Error(`cookie for ${who} not seeded`);
  return cookie;
}

// The MCP surface: B owns a manage key so its delete_session runs the MCP
// delete path, and a read key so the agent-key shot route is exercised.
const MCP_TOKEN_B = `pak_${"k".repeat(43)}`;
const MCP_ACCEPT = "application/json, text/event-stream";
const MCP_INITIALIZE = { capabilities: {}, clientInfo: { name: "pinar-shot-ownership-test", version: "0.0.0" }, protocolVersion: "2025-11-25" };
const mcpSessions = new Map<string, string>();

async function ensureMcpSession(env: CloudEnv, token: string) {
  if (mcpSessions.has(token)) return;
  const response = await handleCloudApiRequest(new Request("https://pinar.test/api/mcp", {
    body: JSON.stringify({ id: 0, jsonrpc: "2.0", method: "initialize", params: MCP_INITIALIZE }),
    headers: { accept: MCP_ACCEPT, authorization: `Bearer ${token}`, "content-type": "application/json" },
    method: "POST",
  }), env);
  assert.equal(response.status, 200, `MCP initialize failed: ${response.status} ${await response.clone().text()}`);
  const session = response.headers.get("mcp-session-id");
  assert.ok(session, "MCP initialize must return a session id");
  mcpSessions.set(token, session);
}

async function callToolAsB(env: CloudEnv, name: string, args: Record<string, unknown>) {
  await ensureMcpSession(env, MCP_TOKEN_B);
  const response = await handleCloudApiRequest(new Request("https://pinar.test/api/mcp", {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/call", params: { arguments: args, name } }),
    headers: {
      accept: MCP_ACCEPT,
      authorization: `Bearer ${MCP_TOKEN_B}`,
      "content-type": "application/json",
      "mcp-session-id": mcpSessions.get(MCP_TOKEN_B) || "",
    },
    method: "POST",
  }), env);
  const body = await jsonBody(response);
  const result = body.result as Record<string, unknown>;
  const content = result?.content as Array<Record<string, unknown>>;
  return { result, text: String(content?.[0]?.text || "") };
}

const READ_SCOPES = [
  "projects:read", "collections:read", "batches:read", "sessions:read", "pins:read", "comments:read",
];
const MANAGE_SCOPES = [
  "projects:read", "projects:write", "collections:read", "collections:write", "batches:read", "batches:write",
  "sessions:read", "sessions:write", "pins:read", "pins:write", "comments:read", "comments:write",
];

// The scopes column is what authorizes a key (migration 0037), so a seeded key
// carries the same list the API would have written for that permission.
async function seedMcpKeyForB(db: Database, permission: "read" | "manage" = "manage", id = "key_b_manage") {
  const scopes = permission === "manage" ? [...MANAGE_SCOPES, ...READ_SCOPES] : READ_SCOPES;
  db.query(
    "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, scopes, expires_at, created_at) "
    + "VALUES (?, ?, 'B key', ?, ?, 'account', NULL, ?, ?, ?, ?)",
  ).run(id, "usr_b", await sha256(MCP_TOKEN_B), MCP_TOKEN_B.slice(0, 12), permission, JSON.stringify(scopes), LATER, NOW);
}

async function withDatabase(
  run: (db: Database, env: CloudEnv, bucket: ReturnType<typeof bucketBinding>) => Promise<void>,
) {
  const db = migratedDatabase();
  currentDatabase = db;
  const bucket = bucketBinding();
  currentEnv = { ...TEST_ENV, DB: sqliteD1(db), DEPLOYMENT_ENV: "production", PINAR_BUCKET: bucket.binding };
  try {
    await run(db, currentEnv, bucket);
  } finally {
    db.close();
    currentDatabase = null;
  }
}

function httpsUrl(name: string) {
  return `https://example.test/${name}`;
}

describe("cloud shot ownership and server-owned byte size (PIN-137)", () => {
  beforeEach(() => {
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
    mcpSessions.clear();
    cookies.clear();
  });

  afterEach(() => resetCloudMemoryStateForTests());

  // ---------------------------------------------------------------- decision 1

  test("a save naming any other session's shot answers 409 and stores nothing (D1)", async () => {
    await withDatabase(async (db, env) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "own_shot_a_001", env)).status, 201);

      // Another account's shot.
      const borrow = await jsonRequest("/api/history", {
        id: "borrow_shot_b_01",
        page: { title: "Borrowed", url: httpsUrl("borrow") },
        pins: [],
        shotId: "own_shot_a_001",
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(borrow.status, 409);
      assert.deepEqual(await jsonBody(borrow), { error: "Shot is unavailable" });
      assert.equal(await rowOf(db, "borrow_shot_b_01"), null, "nothing stored");

      // A shot that does not exist at all fails the same rule.
      const ghost = await jsonRequest("/api/history", {
        id: "borrow_shot_b_02",
        page: { title: "Ghost", url: httpsUrl("ghost") },
        pins: [],
        shotId: "no_such_shot_here",
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(ghost.status, 409, "a reference to nothing is refused the same way");
      assert.equal(await rowOf(db, "borrow_shot_b_02"), null);

      // The account's OWN other session: the reference is refused too, because
      // a shot belongs to one session — the one whose id the object carries.
      const sameOwner = await jsonRequest("/api/history", {
        id: "ref_shot_a2_001",
        page: { title: "Same owner", url: httpsUrl("same-owner") },
        pins: [],
        shotId: "own_shot_a_001",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(sameOwner.status, 409, "a session never borrows another session's shot, not even its own account's");
      assert.equal(await rowOf(db, "ref_shot_a2_001"), null, "nothing stored");

      // An edit of an existing row cannot move its shot either.
      const move = await jsonRequest("/api/history", {
        id: "own_shot_a_001",
        page: { title: "Renamed", url: httpsUrl("renamed") },
        pins: [{ comment: "Pin on own_shot_a_001", number: 1 }],
        shotId: "borrowed_target_1",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(move.status, 409, "an edit cannot repoint the shot either");
      assert.equal((await rowOf(db, "own_shot_a_001"))?.shot_id, "own_shot_a_001", "the row is unchanged");
    });
  });

  test("a save naming any other session's shot answers 409 and stores nothing (in memory)", async () => {
    const bucket = bucketBinding();
    const env: CloudEnv = { ...TEST_ENV, PINAR_BUCKET: bucket.binding };
    for (const identity of [identityA, identityB]) {
      assert.equal((await api("/api/installations", {
        body: JSON.stringify({
          installationId: identity.id,
          installationToken: identity.token,
          legalAcceptance: REMOTE_FREE_LEGAL_ACCEPTANCE,
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      })).status, 201);
    }
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "own_shot_a_mem",
        image: VALID_PNG,
        page: { title: "A shot", url: httpsUrl("mem") },
        pins: [],
      }),
      headers: { ...Object.fromEntries(identityHeaders(identityA)), "content-type": "application/json" },
      method: "POST",
    } as RequestInit, env)).status, 201);

    const borrow = await api("/api/history", {
      body: JSON.stringify({
        id: "borrow_shot_b_mem",
        page: { title: "Borrow", url: httpsUrl("borrow") },
        pins: [],
        shotId: "own_shot_a_mem",
      }),
      headers: { ...Object.fromEntries(identityHeaders(identityB)), "content-type": "application/json" },
      method: "POST",
    }, env);
    assert.equal(borrow.status, 409);
    assert.deepEqual(await jsonBody(borrow), { error: "Shot is unavailable" });
    const listed = await jsonBody(await api("/api/history", { headers: identityHeaders(identityB) }, env));
    assert.deepEqual(listed.sessions, [], "nothing stored");

    // The same account's own other session is refused in this mode too.
    const sameOwner = await api("/api/history", {
      body: JSON.stringify({
        id: "ref_shot_a2_mem",
        page: { title: "Same owner", url: httpsUrl("same-owner-mem") },
        pins: [],
        shotId: "own_shot_a_mem",
      }),
      headers: { ...Object.fromEntries(identityHeaders(identityA)), "content-type": "application/json" },
      method: "POST",
    }, env);
    assert.equal(sameOwner.status, 409);
    const stillThere = await jsonBody(await api("/api/history", { headers: identityHeaders(identityA) }, env));
    const aSessions = stillThere.sessions as Array<Record<string, unknown>>;
    assert.deepEqual(aSessions.map((item) => item.id), ["own_shot_a_mem"], "only the uploaded row is left");
  });

  test("an upload is the only writer of a shot: a metadata save creates none (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      const created = await jsonRequest("/api/history", {
        byteSize: 999999,
        id: "meta_only_a_001",
        page: { title: "Metadata", url: httpsUrl("meta") },
        pins: [],
        // The client's own id is the only reference it may name, and even that
        // buys nothing: the row has no shot until something is uploaded.
        shotId: "meta_only_a_001",
        shotUrl: "https://evil.example.test/my-own-shot.png",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(created.status, 201);
      const session = (await jsonBody(created)).session as Record<string, unknown>;
      assert.equal(session.shotId, "", "a new row owns no shot");
      assert.equal(session.shotUrl, null, "and so it carries no shot URL");
      assert.equal(Number(session.byteSize), 0, "the client number is ignored");

      const row = await rowOf(db, "meta_only_a_001");
      assert.equal(row?.shot_id, "");
      assert.equal(row?.shot_url, "", "an external shot URL is never stored");
      assert.equal(Number(row?.byte_size), 0);
      assert.equal(usedBytes(db, "usr_a"), 0, "a row with no shot counts no bytes");
      assert.equal(bucket.objects.has("shots/meta_only_a_001.png"), false);

      const read = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/meta_only_a_001.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(read.status, 404, "a row with no shot serves no image");
    });
  });

  // ---------------------------------------------------------------- decision 4

  test("a new row claims the leftover object under the id it just claimed (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "orphan_same_a_1", env)).status, 201);
      const deleted = await api("/api/history/orphan_same_a_1", {
        headers: { cookie: accountCookieFor(env, "a") },
        method: "DELETE",
      }, env);
      assert.equal(deleted.status, 200);
      assert.ok(bucket.deletedKeys.includes("shots/orphan_same_a_1.png"), "the delete removes the object");

      // Simulate the case the delete could not finish: the row is gone and the
      // object is back (a swallowed bucket failure, an out-of-band restore).
      await bucket.plant("shots/orphan_same_a_1.png");
      assert.ok(bucket.objects.has("shots/orphan_same_a_1.png"));

      const recreate = await jsonRequest("/api/history", {
        id: "orphan_same_a_1",
        page: { title: "Recreated", url: httpsUrl("recreated") },
        pins: [],
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(recreate.status, 201);
      assert.equal(bucket.objects.has("shots/orphan_same_a_1.png"), false, "the leftover goes with the claim");
      assert.equal(bucket.deletedKeys.at(-1), "shots/orphan_same_a_1.png");
      const row = await rowOf(db, "orphan_same_a_1");
      assert.equal(row?.shot_id, "", "and the new row still owns no shot");
      assert.equal(Number(row?.byte_size), 0);
      assert.equal(usedBytes(db, "usr_a"), 0, "nothing is counted for an object that is gone");

      const read = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/orphan_same_a_1.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(read.status, 404, "the recreated id never serves the earlier object");
    });
  });

  test("another account that claims an orphan id gets no object (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "orphan_cross_1", env)).status, 201);
      // A's row disappears by a path that leaves the object behind (the row is
      // removed straight in the database here, which is what a partial delete
      // looks like to the next caller).
      db.query("DELETE FROM sessions WHERE id = 'orphan_cross_1'").run();
      assert.ok(bucket.objects.has("shots/orphan_cross_1.png"), "the object is stranded");

      const claim = await jsonRequest("/api/history", {
        id: "orphan_cross_1",
        page: { title: "Claim", url: httpsUrl("claim") },
        pins: [],
        shotId: "orphan_cross_1",
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(claim.status, 201, "the id is free now, so B may take it");
      assert.equal(bucket.objects.has("shots/orphan_cross_1.png"), false, "A's leftover is removed with the claim");
      const read = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/orphan_cross_1.png", { headers: { cookie: accountCookieFor(env, "b") } }),
        env,
      );
      assert.equal(read.status, 404, "B serves nothing under the id it just claimed");
      assert.equal(usedBytes(db, "usr_b"), 0, "B counts no bytes for it");
      assert.equal((await rowOf(db, "orphan_cross_1"))?.user_id, "usr_b");
    });
  });

  test("an upload over an existing id replaces the object it owns (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      await bucket.plant("shots/reupload_a_1.png");
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "reupload_a_1", env)).status, 201);
      assert.equal(Number((await rowOf(db, "reupload_a_1"))?.byte_size), PNG_BYTES, "the server's own measurement wins");
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES);
      const served = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/reupload_a_1.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(served.status, 200);
      assert.equal(Buffer.from(await served.arrayBuffer()).byteLength, PNG_BYTES, "the upload's bytes, not the leftover's");
    });
  });

  // ---------------------------------------------------------------- decision 2

  test("a read needs the row to own its shot: cookie, share token and agent key (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      // B is Pro so its agent key can read.
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`, "pro"));
      // B's own row, rewritten the way an older build could rewrite one: it
      // counts bytes for an object it does not own.
      assert.equal((await uploadShot(accountCookieFor(env, "b"), "rewrite_b_01", env)).status, 201);
      assert.equal((await uploadShot(accountCookieFor(env, "b"), "target_b_01", env)).status, 201);
      db.query("UPDATE sessions SET shot_id = 'target_b_01' WHERE id = 'rewrite_b_01'").run();
      assert.ok(bucket.objects.has("shots/rewrite_b_01.png"), "the object under its own id still exists");

      // 1. The authenticated GET of its own session id.
      const cookieRead = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/rewrite_b_01.png", { headers: { cookie: accountCookieFor(env, "b") } }),
        env,
      );
      assert.equal(cookieRead.status, 404, "an authorized row that does not own its shot serves nothing");
      assert.ok(!bucket.getKeys.includes("shots/rewrite_b_01.png"), "the bucket is never read for it");

      // 2. Its own share token on the same session.
      const token = await publishShare(accountCookieFor(env, "b"), "rewrite_b_01", env);
      const tokenRead = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/rewrite_b_01.png?token=${token}`),
        env,
      );
      assert.equal(tokenRead.status, 404, "the share link of a row without its own shot serves nothing");
      assert.ok(!bucket.getKeys.includes("shots/rewrite_b_01.png"), "again without touching the bucket");

      // 3. Its own agent key, which is authorized for the session.
      await seedMcpKeyForB(db, "read", "key_b_read");
      const keyRead = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/rewrite_b_01.png", {
          headers: { authorization: `Bearer ${MCP_TOKEN_B}` },
        }),
        env,
      );
      assert.equal(keyRead.status, 404, "an agent key authorized for the row still needs the row to own the shot");
      assert.ok(!bucket.getKeys.includes("shots/rewrite_b_01.png"));

      // Control: the same routes serve a row that does own its shot.
      const ownRead = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/target_b_01.png", { headers: { cookie: accountCookieFor(env, "b") } }),
        env,
      );
      const ownKeyRead = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/target_b_01.png", {
          headers: { authorization: `Bearer ${MCP_TOKEN_B}` },
        }),
        env,
      );
      assert.equal(ownKeyRead.status, 200, "the same key serves a row that does own its shot");
      const ownCookieRead = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/target_b_01.png", { headers: { cookie: accountCookieFor(env, "b") } }),
        env,
      );
      assert.equal(ownCookieRead.status, 200, "a cookie read of a row that owns its shot serves it");
    });
  });

  test("a legacy row pointing at another account's shot: its share link answers 404 (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "own_shot_a_002", env)).status, 201);
      insertLegacyReference(db, "borrow_b_002", "usr_b", "own_shot_a_002", 0);

      const bToken = await publishShare(accountCookieFor(env, "b"), "borrow_b_002", env);
      const stolen = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/own_shot_a_002.png?token=${bToken}`),
        env,
      );
      assert.equal(stolen.status, 404, "the legacy reference never reaches the object");
      assert.equal(await stolen.text(), "Not found");
      assert.ok(!bucket.getKeys.includes("shots/own_shot_a_002.png"), "the bucket is not even read");

      // Control: A's own link still serves the same object.
      const aToken = await publishShare(accountCookieFor(env, "a"), "own_shot_a_002", env);
      const served = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/own_shot_a_002.png?token=${aToken}`),
        env,
      );
      assert.equal(served.status, 200);
      assert.equal(served.headers.get("cache-control"), "private, no-store", "F5: a token read is not publicly cacheable");
    });
  });

  // ---------------------------------------------------------------- decision 3

  test("a rewrite cannot keep an object alive: its delete always removes its own object (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "rewrite_a_10", env)).status, 201);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "target_a_10", env)).status, 201);
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES * 2, "both objects are counted");

      // The state PROBE-1 left behind: X counts nothing and points at Y, while
      // its own object is still in the bucket.
      db.query("UPDATE sessions SET shot_id = 'target_a_10', byte_size = 0 WHERE id = 'rewrite_a_10'").run();
      const read = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/rewrite_a_10.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(read.status, 404, "the rewritten row serves nothing under its own id");

      const deleted = await api("/api/history/rewrite_a_10", {
        headers: { cookie: accountCookieFor(env, "a") },
        method: "DELETE",
      }, env);
      assert.equal(deleted.status, 200);
      assert.ok(bucket.deletedKeys.includes("shots/rewrite_a_10.png"), "deleting X always removes shots/X.png");
      assert.equal(bucket.objects.has("shots/rewrite_a_10.png"), false, "and nothing is stranded");
      assert.ok(bucket.objects.has("shots/target_a_10.png"), "the other session's object is untouched");
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES, "the accounting matches the objects that are left");

      // Reclaiming the id cannot resurrect the object.
      await bucket.plant("shots/rewrite_a_10.png");
      const recreate = await jsonRequest("/api/history", {
        id: "rewrite_a_10",
        page: { title: "Again", url: httpsUrl("again") },
        pins: [],
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(recreate.status, 201);
      assert.equal(bucket.objects.has("shots/rewrite_a_10.png"), false);
      assert.equal(Number((await rowOf(db, "rewrite_a_10"))?.byte_size), 0);
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES, "still exactly the one live object");
      const afterRecreate = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/rewrite_a_10.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(afterRecreate.status, 404, "the recreated id serves nothing");
    });
  });

  test("a metadata edit of a legacy reference row leaves it owning nothing (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "target_a_20", env)).status, 201);
      // The holder PROBE-2 reported: it counts the borrowed object's bytes.
      insertLegacyReference(db, "holder_a_20", "usr_a", "target_a_20", PNG_BYTES);
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES * 2, "the borrowed bytes were double counted");

      // PIN-139: this row's own stored reference is now ignored, not refused
      // (a fence round-trip under its own id), so the edit normalizes the row.
      const edited = await jsonRequest("/api/history", {
        id: "holder_a_20",
        page: { title: "Edited holder", url: httpsUrl("edited-holder") },
        pins: [],
        shotId: "target_a_20",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(edited.status, 201, "the row's own stored reference is not a reference to keep");
      const editedSession = (await jsonBody(edited)).session as Record<string, unknown>;
      assert.equal(editedSession.shotId, "", "the edit stops the row standing in for another session");
      assert.equal(Number(editedSession.byteSize), 0, "and it stops counting bytes for an object it does not own");
      assert.equal((await rowOf(db, "holder_a_20"))?.shot_id, "");
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES, "one object, counted once");

      // A different reference on the same (now normalized) row is still
      // refused: only the row's own stored id was the exception.
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "target_a_24", env)).status, 201);
      const foreign = await jsonRequest("/api/history", {
        id: "holder_a_20",
        page: { title: "Edited holder", url: httpsUrl("edited-holder") },
        pins: [],
        shotId: "target_a_24",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(foreign.status, 409, "the edit cannot name another session's shot");

      const clean = await jsonRequest("/api/history", {
        id: "holder_a_20",
        page: { title: "Edited holder", url: httpsUrl("edited-holder") },
        pins: [],
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(clean.status, 201);
      const session = (await jsonBody(clean)).session as Record<string, unknown>;
      assert.equal(session.shotId, "");
      assert.equal(session.shotUrl, null);
      assert.equal(Number(session.byteSize), 0);
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES * 2, "the two uploaded objects, nothing borrowed");
      assert.ok(bucket.objects.has("shots/target_a_20.png"), "the owner's object is untouched");
    });
  });

  test("a legacy holder's delete and sweep only ever remove their own key (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      // The MCP surface only authenticates Pro accounts, so B is Pro here.
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`, "pro"));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "own_shot_a_003", env)).status, 201);
      insertLegacyReference(db, "borrow_b_003", "usr_b", "own_shot_a_003", 0);
      insertLegacyReference(db, "borrow_b_004", "usr_b", "own_shot_a_003", 0);
      insertLegacyReference(db, "borrow_b_005", "usr_b", "own_shot_a_003", 0);
      await seedMcpKeyForB(db);

      const rest = await api("/api/history/borrow_b_003", {
        headers: { cookie: accountCookieFor(env, "b") },
        method: "DELETE",
      }, env);
      assert.equal(rest.status, 200);
      assert.equal(await rowOf(db, "borrow_b_003"), null, "the row is removed");

      const mcp = await callToolAsB(env, "pinar.delete_session", { sessionId: "borrow_b_004" });
      assert.equal(mcp.result.isError, undefined, mcp.text);
      assert.equal(await rowOf(db, "borrow_b_004"), null);

      db.query("UPDATE sessions SET created_at = ?, is_permanent = 0 WHERE id = 'borrow_b_005'").run(ANCIENT);
      const swept = await cleanupOldRecords(env);
      assert.ok(swept.deletedCount >= 1);
      assert.equal(await rowOf(db, "borrow_b_005"), null);

      // Every path removed only the key its own session id names — which none
      // of these rows ever had — and never A's object.
      assert.deepEqual(
        [...bucket.deletedKeys].sort(),
        ["shots/borrow_b_003.png", "shots/borrow_b_004.png", "shots/borrow_b_005.png"],
        "each delete names its own session's key, and nothing else",
      );
      assert.ok(bucket.objects.has("shots/own_shot_a_003.png"), "A's object survives all three");
      assert.ok(await rowOf(db, "own_shot_a_003"), "A's row is untouched");
    });
  });

  test("deleting a session always removes the object its own id names (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "own_shot_a_009", env)).status, 201);
      // A legacy holder of the same account, as an older build wrote it.
      insertLegacyReference(db, "holder_a_009", "usr_a", "own_shot_a_009", PNG_BYTES);

      const dropOwner = await api("/api/history/own_shot_a_009", {
        headers: { cookie: accountCookieFor(env, "a") },
        method: "DELETE",
      }, env);
      assert.equal(dropOwner.status, 200);
      assert.ok(bucket.deletedKeys.includes("shots/own_shot_a_009.png"));
      assert.equal(bucket.objects.has("shots/own_shot_a_009.png"), false, "no holder can keep the object alive");

      db.query("UPDATE sessions SET created_at = ?, is_permanent = 0 WHERE id = 'holder_a_009'").run(ANCIENT);
      await cleanupOldRecords(env);
      assert.equal(await rowOf(db, "holder_a_009"), null);
      assert.deepEqual(
        bucket.deletedKeys,
        ["shots/own_shot_a_009.png", "shots/holder_a_009.png"],
        "the owner's delete and the sweep each named only their own session's key",
      );
    });
  });

  // ------------------------------------------- decisions 1/3 through the owner's own flows

  test("the owner's own flows keep shot_id and byte_size through a history edit (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "own_shot_a_004", env)).status, 201);
      const uploadedRow = await rowOf(db, "own_shot_a_004");
      assert.equal(uploadedRow?.shot_id, "own_shot_a_004");
      assert.equal(Number(uploadedRow?.byte_size), PNG_BYTES);

      const edited = await jsonRequest("/api/history", {
        id: "own_shot_a_004",
        page: { title: "Renamed", url: httpsUrl("renamed") },
        pins: [{ comment: "Pin on own_shot_a_004", number: 1 }],
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(edited.status, 201);
      const session = (await jsonBody(edited)).session as Record<string, unknown>;
      assert.equal(session.shotId, "own_shot_a_004", "omitting shotId keeps the shot the row owns");
      assert.equal(session.shotUrl, "https://pinar.test/shots/own_shot_a_004.png", "derived from the owned shot");
      assert.equal(Number(session.byteSize), PNG_BYTES, "the stored size survives the edit");
      const afterEdit = await rowOf(db, "own_shot_a_004");
      assert.equal(afterEdit?.shot_id, "own_shot_a_004");
      assert.equal(Number(afterEdit?.byte_size), PNG_BYTES);
      assert.equal(String(afterEdit?.title), "Renamed");

      const token = await publishShare(accountCookieFor(env, "a"), "own_shot_a_004", env);
      const served = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/own_shot_a_004.png?token=${token}`),
        env,
      );
      assert.equal(served.status, 200, "the shot still serves after the edit");

      const deleted = await api("/api/history/own_shot_a_004", {
        headers: { cookie: accountCookieFor(env, "a") },
        method: "DELETE",
      }, env);
      assert.equal(deleted.status, 200);
      assert.deepEqual(bucket.deletedKeys, ["shots/own_shot_a_004.png"], "the owner's delete removes the object");
      assert.equal(usedBytes(db, "usr_a"), 0, "and the bytes go with it");
    });
  });

  test("a history edit with byteSize 0 or smaller keeps the stored size and the quota sum (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "own_shot_a_005", env)).status, 201);

      const before = await jsonBody(await api("/api/account/entitlements", {
        headers: { cookie: accountCookieFor(env, "a") },
      }, env));
      assert.equal((before.storage as Record<string, unknown>).usedBytes, PNG_BYTES);

      for (const clientByteSize of [0, 1, -5]) {
        const edited = await jsonRequest("/api/history", {
          byteSize: clientByteSize,
          id: "own_shot_a_005",
          page: { title: "Edited", url: httpsUrl("edited") },
          pins: [{ comment: "Pin on own_shot_a_005", number: 1 }],
          shotId: "own_shot_a_005",
        }, { cookie: accountCookieFor(env, "a") }, "POST", env);
        assert.equal(edited.status, 201);
        const session = (await jsonBody(edited)).session as Record<string, unknown>;
        assert.equal(Number(session.byteSize), PNG_BYTES, `client byteSize ${clientByteSize} is ignored`);
      }
      assert.equal(Number((await rowOf(db, "own_shot_a_005"))?.byte_size), PNG_BYTES, "byte_size is unchanged");
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES, "the quota sum matches the one object");

      const after = await jsonBody(await api("/api/account/entitlements", {
        headers: { cookie: accountCookieFor(env, "a") },
      }, env));
      assert.equal((after.storage as Record<string, unknown>).usedBytes, PNG_BYTES, "the quota sum is unchanged");
      assert.ok(bucket.objects.has("shots/own_shot_a_005.png"));
    });
  });

  test("a revoked share cannot serve the shot again, and history cannot regain access (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "own_shot_a_007", env)).status, 201);

      const token = await publishShare(accountCookieFor(env, "a"), "own_shot_a_007", env);
      const served = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/own_shot_a_007.png?token=${token}`),
        env,
      );
      assert.equal(served.status, 200);

      const revoked = await jsonRequest(
        "/api/shares/revoke",
        { resourceId: "own_shot_a_007", resourceType: "session" },
        { cookie: accountCookieFor(env, "a") },
        "POST",
        env,
      );
      assert.equal(revoked.status, 200);
      const denied = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/own_shot_a_007.png?token=${token}`),
        env,
      );
      assert.equal(denied.status, 404, "the revoked token no longer serves the shot");

      // The old share holder (B, who saw the token) cannot regain access by
      // storing a history row that references the shot.
      const regain = await jsonRequest("/api/history", {
        id: "borrow_shot_b_007",
        page: { title: "Regain", url: httpsUrl("regain") },
        pins: [],
        shotId: "own_shot_a_007",
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(regain.status, 409);
      assert.deepEqual(await jsonBody(regain), { error: "Shot is unavailable" });
      assert.equal(await rowOf(db, "borrow_shot_b_007"), null);

      // Even B's own legacy row pointing at A's shot answers 404.
      insertLegacyReference(db, "borrow_legacy_b7", "usr_b", "own_shot_a_007", 0);
      const bToken = await publishShare(accountCookieFor(env, "b"), "borrow_legacy_b7", env);
      const stolen = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/own_shot_a_007.png?token=${bToken}`),
        env,
      );
      assert.equal(stolen.status, 404);
      assert.ok(bucket.objects.has("shots/own_shot_a_007.png"), "A's object stays");
    });
  });

  // ------------------------------------------------------------------ decision 5

  test("a shot URL in Markdown is the row's own object, and the token only rides on it (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "md_own_a_01", env)).status, 201);

      // An older row that kept an external URL: the deliverable must not put a
      // share token on a URL the server does not serve.
      insertLegacyReference(db, "md_external_b1", "usr_b", "md_external_b1", 0);
      db.query("UPDATE sessions SET shot_url = 'https://evil.example.test/their-shot.png' WHERE id = 'md_external_b1'").run();
      const bToken = await publishShare(accountCookieFor(env, "b"), "md_external_b1", env);
      const externalMarkdown = await handleCloudPublicRequest(
        new Request(`https://pinar.test/v/md_external_b1.md?token=${bToken}`),
        env,
      );
      assert.equal(externalMarkdown.status, 200);
      const externalText = await externalMarkdown.text();
      assert.match(externalText, /https:\/\/evil\.example\.test\/their-shot\.png/);
      assert.doesNotMatch(externalText, /evil\.example\.test[^)]*\?token=/, "no token is appended to a URL the server does not serve");

      // The row's own shot keeps the token so the link works without a cookie.
      const aToken = await publishShare(accountCookieFor(env, "a"), "md_own_a_01", env);
      const ownMarkdown = await handleCloudPublicRequest(
        new Request(`https://pinar.test/v/md_own_a_01.md?token=${aToken}`),
        env,
      );
      assert.equal(ownMarkdown.status, 200);
      assert.match(await ownMarkdown.text(), new RegExp(`https://pinar\\.test/shots/md_own_a_01\\.png\\?token=${aToken}`));
    });
  });

  test("a client shotUrl is never stored and the shot URL is always derived (D1)", async () => {
    await withDatabase(async (db, env) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "url_a_01", env)).status, 201);

      const edited = await jsonRequest("/api/history", {
        id: "url_a_01",
        page: { title: "Edited", url: httpsUrl("url-edit") },
        pins: [{ comment: "Pin on url_a_01", number: 1 }],
        shotUrl: "https://evil.example.test/phishing.png",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(edited.status, 201);
      const editedBody = await jsonBody(edited);
      assert.equal(
        (editedBody.session as Record<string, unknown>).shotUrl,
        "https://pinar.test/shots/url_a_01.png",
        "the URL is derived from the shot the row owns",
      );
      assert.equal((await rowOf(db, "url_a_01"))?.shot_url, "https://pinar.test/shots/url_a_01.png");

      // A row with no shot carries none, whatever the client sent.
      assert.equal((await jsonRequest("/api/history", {
        id: "url_a_02",
        page: { title: "No shot", url: httpsUrl("no-shot") },
        pins: [],
        shotUrl: "https://evil.example.test/other.png",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env)).status, 201);
      assert.equal((await rowOf(db, "url_a_02"))?.shot_url, "", "no shot, no URL");
    });
  });

  // ------------------------------------------------------------------ finding F5

  test("a capture fence's own screenshot id and url create no shot either (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "fence_a_01", env)).status, 201);

      // The Visual Context fence carries its own screenshot id and url, and
      // `sessionFromCapture` falls back to them. A save that names another
      // session there is refused; one that names nothing stores nothing.
      const foreign = await jsonRequest("/api/history", {
        id: "fence_b_01",
        page: { title: "Fence", url: httpsUrl("fence") },
        pins: [],
        screenshot: { format: "png", height: 1, id: "fence_a_01", missing: false, width: 1 },
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(foreign.status, 409, "a screenshot id naming another session is the same reference");
      assert.equal(await rowOf(db, "fence_b_01"), null);

      // A first-party capture that simply omits the reference names its own id
      // (the parser's default), and that stays allowed.
      const omitted = await jsonRequest("/api/history", {
        id: "fence_b_03",
        page: { title: "Fence", url: httpsUrl("fence3") },
        pins: [],
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(omitted.status, 201, "a save with no reference is the normal case");
      assert.equal((await rowOf(db, "fence_b_03"))?.shot_id, "");

      const own = await jsonRequest("/api/history", {
        id: "fence_b_02",
        page: { title: "Fence", url: httpsUrl("fence2") },
        pins: [],
        // Its own id, as the first-party capture writes it, plus a URL: the
        // row still owns no shot, so it carries no URL either.
        screenshot: { format: "png", height: 1, id: "fence_b_02", missing: false, url: "https://evil.example.test/s.png", width: 1 },
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(own.status, 201);
      const row = await rowOf(db, "fence_b_02");
      assert.equal(row?.shot_id, "", "the fence's own id never becomes the stored shot");
      assert.equal(row?.shot_url, "", "nor does the fence's url become the stored URL");
      assert.equal(Number(row?.byte_size), 0);
      assert.equal(bucket.objects.has("shots/fence_b_02.png"), false);
    });
  });

  test("the memory sweep removes the object of the session it sweeps", async () => {
    const bucket = bucketBinding();
    const env: CloudEnv = { ...TEST_ENV, PINAR_BUCKET: bucket.binding };
    assert.equal((await api("/api/installations", {
      body: JSON.stringify({
        installationId: identityA.id,
        installationToken: identityA.token,
        legalAcceptance: REMOTE_FREE_LEGAL_ACCEPTANCE,
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 201);
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        createdAt: ANCIENT,
        id: "sweep_mem_01",
        image: VALID_PNG,
        page: { title: "Old", url: httpsUrl("sweep") },
        pins: [],
      }),
      headers: { ...Object.fromEntries(identityHeaders(identityA)), "content-type": "application/json" },
      method: "POST",
    } as RequestInit, env)).status, 201);
    assert.ok(bucket.objects.has("shots/sweep_mem_01.png"));

    const swept = await cleanupOldRecords(env);
    assert.equal(swept.deletedCount, 1);
    assert.deepEqual(bucket.deletedKeys, ["shots/sweep_mem_01.png"], "the sweep names the swept session's own key");
    const listed = await jsonBody(await api("/api/history", { headers: identityHeaders(identityA) }, env));
    assert.deepEqual(listed.sessions, []);
  });

  test("a shot 404 is never cached, whichever branch answers it (PIN-139 B)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      insertProject(db, "proj_404_a", "usr_a");
      insertCollection(db, "coll_404_a", "proj_404_a", "usr_a");

      // No row at all: the early not-found branch.
      const unknown = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/not_uploaded_01.png"), env,
      );
      assert.equal(unknown.status, 404);
      assert.equal(unknown.headers.get("cache-control"), "no-store", "an unknown shot is not cacheable");

      // An explicit agent key that does not resolve: the same early branch.
      const badKey = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/not_uploaded_01.png", {
          headers: { authorization: `Bearer pak_${"z".repeat(43)}` },
        }),
        env,
      );
      assert.equal(badKey.status, 404);
      assert.equal(badKey.headers.get("cache-control"), "no-store", "a refused key is not cacheable");

      // The route's filename gate.
      const notPng = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/not_uploaded_01.webp"), env,
      );
      assert.equal(notPng.status, 404);
      assert.equal(notPng.headers.get("cache-control"), "no-store", "a non-PNG name is not cacheable");

      // A row that exists but names another session's shot: the ownership 404.
      insertLegacyReference(db, "legacy_404_a", "usr_a", "other_shot_404", 0);
      const notOwned = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/legacy_404_a.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(notOwned.status, 404);
      assert.equal(notOwned.headers.get("cache-control"), "no-store", "the ownership 404 is not cacheable");

      // An owned row whose object is missing: the JSON 404.
      insertLegacyReference(db, "missing_object_404", "usr_a", "missing_object_404", 0);
      const missing = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/missing_object_404.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(missing.status, 404);
      assert.deepEqual(await jsonBody(missing), { error: "shot not found" });
      assert.equal(missing.headers.get("cache-control"), "no-store", "a missing object is not cacheable");

      // A valid agent key whose scopes do not cover the session: the scope 404.
      cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
      insertLegacyReference(db, "scoped_out_404_b", "usr_b", "scoped_out_404_b", 0);
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, scopes, expires_at, created_at) "
        + "VALUES ('key_b_comments', 'usr_b', 'B comments key', ?, ?, 'account', NULL, 'read', ?, ?, ?)",
      ).run(await sha256(MCP_TOKEN_B), MCP_TOKEN_B.slice(0, 12), JSON.stringify(["comments:read"]), LATER, NOW);
      const scopedOut = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/scoped_out_404_b.png", { headers: { authorization: `Bearer ${MCP_TOKEN_B}` } }),
        env,
      );
      assert.equal(scopedOut.status, 404);
      assert.equal(scopedOut.headers.get("cache-control"), "no-store", "a key without read scope is not cacheable");
    });
  });

  test("a token-authorized response is never publicly cacheable (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
      insertProject(db, "proj_f5_a", "usr_a");
      insertCollection(db, "coll_f5_a", "proj_f5_a", "usr_a");
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "f5_shot_a_01", env)).status, 201);
      db.query("UPDATE sessions SET collection_id = ? WHERE id = 'f5_shot_a_01'").run("coll_f5_a");

      const sessionToken = await publishShare(accountCookieFor(env, "a"), "f5_shot_a_01", env);
      const projectToken = await publishShare(accountCookieFor(env, "a"), "proj_f5_a", env, "project");
      const collectionToken = await publishShare(accountCookieFor(env, "a"), "coll_f5_a", env, "collection");

      const responses: Array<[string, Response]> = [
        ["GET /shots/:id.png?token", await handleCloudPublicRequest(
          new Request(`https://pinar.test/shots/f5_shot_a_01.png?token=${sessionToken}`), env,
        )],
        ["GET /v/:id.md?token", await handleCloudPublicRequest(
          new Request(`https://pinar.test/v/f5_shot_a_01.md?token=${sessionToken}`), env,
        )],
        ["GET /api/sessions/:id?token", await api(`/api/sessions/f5_shot_a_01?token=${sessionToken}`, {}, env)],
        ["GET /p/:id.md?token", await handleCloudPublicRequest(
          new Request(`https://pinar.test/p/proj_f5_a.md?token=${projectToken}`), env,
        )],
        ["GET /c/:id.md?token", await handleCloudPublicRequest(
          new Request(`https://pinar.test/c/coll_f5_a.md?token=${collectionToken}`), env,
        )],
      ];
      for (const [name, response] of responses) {
        assert.equal(response.status, 200, `${name} should serve (got ${response.status})`);
        assert.equal(response.headers.get("cache-control"), "private, no-store", `${name} must not be publicly cacheable`);
      }

      // The authenticated variants keep the header they had.
      const authenticated = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/f5_shot_a_01.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(authenticated.status, 200);
      assert.equal(authenticated.headers.get("cache-control"), "private, no-store");

      // And the copy's own stored HTTP metadata cannot loosen it: the shot
      // route writes the object's metadata and then keeps its own decision.
      bucket.serveObjectMetadata("public, max-age=86400");
      const withPublicMetadata = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/f5_shot_a_01.png?token=${sessionToken}`),
        env,
      );
      assert.equal(withPublicMetadata.status, 200);
      assert.equal(
        withPublicMetadata.headers.get("content-disposition"),
        'inline; filename="f5_shot_a_01.png"',
        "the copy's metadata was written, so the header below was really overwritten",
      );
      assert.equal(
        withPublicMetadata.headers.get("cache-control"),
        "private, no-store",
        "a public lifetime stored on the object never reaches the answer",
      );
    });
  });
});

// PIN-139: the three P3 findings PIN-137 left.
//
// 1. The claim of a client-chosen id is a write taken before the bucket effect,
//    so two accounts racing a fresh id cannot both pass: the loser answers 409
//    and causes no bucket effect, and an upsert never moves a row to another
//    account. Each race below runs the other account's request inside its
//    bucket window (the review's PROBE-8 shape), the only way the
//    check-then-act this fix removes can be reached.
// 2. A legacy row's own delivered fence names the shot it borrowed; posting it
//    back under the row's own id stores no shot instead of answering 409.
// 3. The assistant's `shot()` refuses a row whose stored shot is not its id.
describe("atomic session id claim and legacy fence (PIN-139)", () => {
  beforeEach(() => {
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
    mcpSessions.clear();
    cookies.clear();
  });

  afterEach(() => resetCloudMemoryStateForTests());

  async function twoAccounts(db: Database) {
    cookies.set("a", await accountCookie(db, "usr_a", "a@example.test", `pws_${"c".repeat(43)}`));
    cookies.set("b", await accountCookie(db, "usr_b", "b@example.test", `pws_${"d".repeat(43)}`));
  }

  function raceSave(cookie: string, id: string, env: CloudEnv, body: Record<string, unknown> = {}) {
    return jsonRequest("/api/history", {
      id,
      page: { title: `Raced ${id}`, url: httpsUrl(id) },
      pins: [],
      ...body,
    }, { cookie }, "POST", env);
  }

  test("an upload raced by a save of the same fresh id: the save answers 409 and deletes nothing (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      let loserStatus = 0;
      let loserBody: Record<string, unknown> | null = null;
      let loserPuts: string[] = [];
      let loserDeletes: string[] = [];
      bucket.armPutHook(async () => {
        const putsBefore = bucket.putKeys.length;
        const deletesBefore = bucket.deletedKeys.length;
        const response = await raceSave(accountCookieFor(env, "b"), "race_up_save_01", env);
        loserStatus = response.status;
        loserBody = await jsonBody(response);
        loserPuts = bucket.putKeys.slice(putsBefore);
        loserDeletes = bucket.deletedKeys.slice(deletesBefore);
      });

      assert.equal((await uploadShot(accountCookieFor(env, "a"), "race_up_save_01", env)).status, 201);

      assert.equal(loserStatus, 409, "the save loses the race");
      assert.deepEqual(loserBody, { error: "Session id is unavailable" });
      assert.deepEqual(loserPuts, [], "the loser uploads nothing");
      assert.deepEqual(loserDeletes, [], "and deletes nothing");
      const row = await rowOf(db, "race_up_save_01");
      assert.equal(row?.user_id, "usr_a", "the uploader keeps its row");
      assert.equal(row?.shot_id, "race_up_save_01");
      assert.equal(Number(row?.byte_size), PNG_BYTES);
      assert.ok(bucket.objects.has("shots/race_up_save_01.png"), "the uploader keeps its object");
      const served = await handleCloudPublicRequest(
        new Request("https://pinar.test/shots/race_up_save_01.png", { headers: { cookie: accountCookieFor(env, "a") } }),
        env,
      );
      assert.equal(served.status, 200, "and the row still serves it");
      assert.equal(Buffer.from(await served.arrayBuffer()).byteLength, PNG_BYTES);
    });
  });

  test("two uploads racing a fresh id: the loser answers 409 and writes no object (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      let loserStatus = 0;
      let loserBody: Record<string, unknown> | null = null;
      let loserPuts: string[] = [];
      bucket.armPutHook(async () => {
        const putsBefore = bucket.putKeys.length;
        const response = await uploadShot(accountCookieFor(env, "b"), "race_up_up_02", env);
        loserStatus = response.status;
        loserBody = await jsonBody(response);
        loserPuts = bucket.putKeys.slice(putsBefore);
      });

      assert.equal((await uploadShot(accountCookieFor(env, "a"), "race_up_up_02", env)).status, 201);

      assert.equal(loserStatus, 409);
      assert.deepEqual(loserBody, { error: "Session id is unavailable" });
      assert.deepEqual(loserPuts, [], "the loser's object is never written");
      const row = await rowOf(db, "race_up_up_02");
      assert.equal(row?.user_id, "usr_a");
      assert.equal(row?.shot_id, "race_up_up_02");
      assert.ok(bucket.objects.has("shots/race_up_up_02.png"));
    });
  });

  test("a save raced by an upload of the id it is claiming: the claim precedes the orphan delete (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      // A leftover object under an id no row owns is what a new save removes.
      await bucket.plant("shots/race_save_up_03.png");
      let loserStatus = 0;
      let loserBody: Record<string, unknown> | null = null;
      let loserPuts: string[] = [];
      bucket.armDeleteHook(async () => {
        const putsBefore = bucket.putKeys.length;
        const response = await uploadShot(accountCookieFor(env, "b"), "race_save_up_03", env);
        loserStatus = response.status;
        loserBody = await jsonBody(response);
        loserPuts = bucket.putKeys.slice(putsBefore);
      });

      const saved = await raceSave(accountCookieFor(env, "a"), "race_save_up_03", env);
      assert.equal(saved.status, 201, JSON.stringify(await jsonBody(saved)));

      assert.equal(loserStatus, 409, "the upload loses the race");
      assert.deepEqual(loserBody, { error: "Session id is unavailable" });
      assert.deepEqual(loserPuts, [], "the loser's object is never written");
      const row = await rowOf(db, "race_save_up_03");
      assert.equal(row?.user_id, "usr_a");
      assert.equal(row?.shot_id, "", "the saver's row owns no shot");
      assert.equal(bucket.objects.has("shots/race_save_up_03.png"), false, "the leftover went with the claim");
    });
  });

  test("an id another account owns answers 409 on both write routes and touches no object (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "owned_by_a_04", env)).status, 201);
      const deletesBefore = bucket.deletedKeys.length;
      const putsBefore = bucket.putKeys.length;

      const save = await raceSave(accountCookieFor(env, "b"), "owned_by_a_04", env);
      assert.equal(save.status, 409);
      assert.deepEqual(await jsonBody(save), { error: "Session id is unavailable" });

      const upload = await uploadShot(accountCookieFor(env, "b"), "owned_by_a_04", env);
      assert.equal(upload.status, 409);
      assert.deepEqual(await jsonBody(upload), { error: "Session id is unavailable" });

      assert.deepEqual(bucket.deletedKeys.slice(deletesBefore), [], "no bucket delete");
      assert.deepEqual(bucket.putKeys.slice(putsBefore), [], "no bucket put");
      const row = await rowOf(db, "owned_by_a_04");
      assert.equal(row?.user_id, "usr_a");
      assert.equal(row?.shot_id, "owned_by_a_04");
      assert.equal(Number(row?.byte_size), PNG_BYTES);
      assert.ok(bucket.objects.has("shots/owned_by_a_04.png"));
    });
  });

  test("the owner's own repeat save and upload keep their row and object (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "repeat_a_05", env)).status, 201);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "repeat_a_05", env)).status, 201);
      const saved = await raceSave(accountCookieFor(env, "a"), "repeat_a_05", env, {
        pins: [{ comment: "Pin on repeat_a_05", number: 1 }],
        title: "Renamed",
      });
      assert.equal(saved.status, 201);
      const session = (await jsonBody(saved)).session as Record<string, unknown>;
      assert.equal(session.shotId, "repeat_a_05");
      assert.equal(Number(session.byteSize), PNG_BYTES);
      assert.equal((await rowOf(db, "repeat_a_05"))?.user_id, "usr_a");
      assert.equal(Number((await rowOf(db, "repeat_a_05"))?.byte_size), PNG_BYTES);
      assert.deepEqual(bucket.deletedKeys, [], "a repeat write deletes nothing");
    });
  });

  test("an upsert never moves a row to another account (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "guard_a_06", env)).status, 201);
      const principal: Principal = { id: "usr_a", isPermanent: false, kind: "account", plan: "free" };
      const owned = await findOwnedSession(env, principal, "guard_a_06");
      assert.ok(owned);

      const stolen = await persistSession(env, {
        ...owned!,
        page: { ...owned!.page, title: "Taken" },
        userId: "usr_b",
      }, null);

      assert.equal(stolen, false, "the write of another account is not written");
      const row = await rowOf(db, "guard_a_06");
      assert.equal(row?.user_id, "usr_a", "the row stays with its account");
      assert.equal(row?.shot_id, "guard_a_06");
      assert.equal(Number(row?.byte_size), PNG_BYTES);
      assert.notEqual(row?.title, "Taken", "and keeps its content");
      assert.ok(bucket.objects.has("shots/guard_a_06.png"));
    });
  });

  test("an upload raced by a save keeps its row and object without D1 too", async () => {
    const bucket = bucketBinding();
    const env: CloudEnv = { ...TEST_ENV, PINAR_BUCKET: bucket.binding };
    for (const identity of [identityA, identityB]) {
      assert.equal((await api("/api/installations", {
        body: JSON.stringify({
          installationId: identity.id,
          installationToken: identity.token,
          legalAcceptance: REMOTE_FREE_LEGAL_ACCEPTANCE,
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      })).status, 201);
    }
    let loserStatus = 0;
    let loserBody: Record<string, unknown> | null = null;
    let loserDeletes: string[] = [];
    let loserPuts: string[] = [];
    bucket.armPutHook(async () => {
      const putsBefore = bucket.putKeys.length;
      const deletesBefore = bucket.deletedKeys.length;
      const response = await api("/api/history", {
        body: JSON.stringify({
          id: "race_mem_07",
          page: { title: "Racer", url: httpsUrl("race-mem") },
          pins: [],
        }),
        headers: { ...Object.fromEntries(identityHeaders(identityB)), "content-type": "application/json" },
        method: "POST",
      }, env);
      loserStatus = response.status;
      loserBody = await jsonBody(response);
      loserPuts = bucket.putKeys.slice(putsBefore);
      loserDeletes = bucket.deletedKeys.slice(deletesBefore);
    });

    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "race_mem_07",
        image: VALID_PNG,
        page: { title: "Racer", url: httpsUrl("race-mem") },
        pins: [],
      }),
      headers: { ...Object.fromEntries(identityHeaders(identityA)), "content-type": "application/json" },
      method: "POST",
    } as RequestInit, env)).status, 201);

    assert.equal(loserStatus, 409);
    assert.deepEqual(loserBody, { error: "Session id is unavailable" });
    assert.deepEqual(loserPuts, []);
    assert.deepEqual(loserDeletes, []);
    assert.ok(bucket.objects.has("shots/race_mem_07.png"), "the upload's object survives");
    const listed = await jsonBody(await api("/api/history", { headers: identityHeaders(identityA) }, env));
    const sessions = listed.sessions as Array<Record<string, unknown>>;
    assert.deepEqual(sessions.map((item) => item.id), ["race_mem_07"], "only the uploader's row is left");
    assert.equal(Number(sessions[0]!.byteSize), PNG_BYTES);
    assert.equal(sessions[0]!.shotId, "race_mem_07");
  });

  // ------------------------------------------------- decision 2: legacy fence

  test("a legacy row's own delivered fence round-trips and stores no shot (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "legacy_target_a_10", env)).status, 201);
      insertLegacyReference(db, "legacy_own_a_11", "usr_a", "legacy_target_a_10", PNG_BYTES);

      // The fence the row's own delivered document names: the shot it borrowed
      // before the row was normalized.
      const roundTrip = await jsonRequest("/api/history", {
        id: "legacy_own_a_11",
        page: { title: "Legacy own fence", url: httpsUrl("legacy-own") },
        pins: [],
        screenshot: { format: "png", height: 1, id: "legacy_target_a_10", missing: false, width: 1 },
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      const roundTripBody = await jsonBody(roundTrip);
      assert.equal(roundTrip.status, 201, JSON.stringify(roundTripBody));
      const session = roundTripBody.session as Record<string, unknown>;
      assert.equal(session.shotId, "", "the ignored reference leaves the row owning no shot");
      assert.equal(session.shotUrl, null);
      assert.equal(Number(session.byteSize), 0);
      const row = await rowOf(db, "legacy_own_a_11");
      assert.equal(row?.shot_id, "");
      assert.equal(String(row?.shot_url), "");
      assert.equal(Number(row?.byte_size), 0);
      assert.equal(usedBytes(db, "usr_a"), PNG_BYTES, "the borrowed bytes stop being counted");
      assert.ok(bucket.objects.has("shots/legacy_target_a_10.png"), "the referenced object is untouched");

      // The same rule through the body's explicit reference.
      insertLegacyReference(db, "legacy_own_a_12", "usr_a", "legacy_target_a_10", PNG_BYTES);
      const byShotId = await jsonRequest("/api/history", {
        id: "legacy_own_a_12",
        page: { title: "Legacy explicit", url: httpsUrl("legacy-explicit") },
        pins: [],
        shotId: "legacy_target_a_10",
      }, { cookie: accountCookieFor(env, "a") }, "POST", env);
      assert.equal(byShotId.status, 201);
      assert.equal((await rowOf(db, "legacy_own_a_12"))?.shot_id, "");
      assert.equal(Number((await rowOf(db, "legacy_own_a_12"))?.byte_size), 0);
    });
  });

  test("any other non-self reference on that legacy row still answers 409 (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "legacy_target_a_20", env)).status, 201);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "legacy_other_a_21", env)).status, 201);
      insertLegacyReference(db, "legacy_own_a_22", "usr_a", "legacy_target_a_20", PNG_BYTES);

      for (const reference of ["legacy_other_a_21", "no_such_shot_022"]) {
        const refused = await jsonRequest("/api/history", {
          id: "legacy_own_a_22",
          page: { title: "Legacy foreign", url: httpsUrl("legacy-foreign") },
          pins: [],
          shotId: reference,
        }, { cookie: accountCookieFor(env, "a") }, "POST", env);
        assert.equal(refused.status, 409, `a reference to ${reference} is still refused`);
        assert.deepEqual(await jsonBody(refused), { error: "Shot is unavailable" });
      }
      const row = await rowOf(db, "legacy_own_a_22");
      assert.equal(row?.shot_id, "legacy_target_a_20", "the row is unchanged");
      assert.equal(Number(row?.byte_size), PNG_BYTES);

      // The rule is the caller's own row: another account's legacy row is not
      // a row for this caller, so its reference is not "its own".
      insertLegacyReference(db, "legacy_b_23", "usr_a", "legacy_target_a_20", 0);
      const foreignRow = await jsonRequest("/api/history", {
        id: "legacy_b_23",
        page: { title: "Not mine", url: httpsUrl("not-mine") },
        pins: [],
        screenshot: { format: "png", height: 1, id: "legacy_target_a_20", missing: false, width: 1 },
      }, { cookie: accountCookieFor(env, "b") }, "POST", env);
      assert.equal(foreignRow.status, 409);
      assert.deepEqual(await jsonBody(foreignRow), { error: "Session id is unavailable" });
      assert.equal((await rowOf(db, "legacy_b_23"))?.user_id, "usr_a");
    });
  });

  // ------------------------------------------ decision 3: the assistant's shot()

  test("the assistant's shot() serves only a row that owns its shot (D1)", async () => {
    await withDatabase(async (db, env, bucket) => {
      await twoAccounts(db);
      assert.equal((await uploadShot(accountCookieFor(env, "a"), "assistant_shot_a_30", env)).status, 201);
      insertLegacyReference(db, "assistant_legacy_a_31", "usr_a", "assistant_shot_a_30", 0);
      // An object under the legacy row's own id: what a stale leftover or an
      // out-of-band write leaves, and what a reader without the ownership
      // check would index as that row's screenshot.
      await bucket.plant("shots/assistant_legacy_a_31.png");
      const principal: Principal = { id: "usr_a", isPermanent: false, kind: "account", plan: "free" };
      const data = cloudPinSourceData(env, principal, { shared: false });

      assert.equal(await data.shot("assistant_legacy_a_31"), null, "a row whose stored shot is not its id has no shot");
      assert.ok(!bucket.getKeys.includes("shots/assistant_legacy_a_31.png"), "the object is not even read");

      const own = await data.shot("assistant_shot_a_30");
      assert.ok(own, "the owning row keeps its shot");
      assert.equal(own!.byteLength, PNG_BYTES);
    });
  });
});
