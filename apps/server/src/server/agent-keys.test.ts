import { scopesForLegacyPermission } from "../lib/agent-scopes";
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "bun:test";
import { AGENT_KEY_NO_EXPIRY, AgentKeyError, listAgentKeyAuditEvents, type CreateAgentKeyInput, authenticateAgentKey, createAgentKey, isAgentKeyToken, listAgentKeys, revokeAgentKey } from "./agent-keys";
import {
  type CloudEnv,
  handleCloudApiRequest,
  handleCloudPublicRequest,
  resetCloudMemoryStateForTests,
  setCloudNowForTests,
} from "./cloud-api";

const NOW = "2026-09-26T12:00:00.000Z";
const LATER = "2026-10-01T12:00:00.000Z";

// countTriggerRows mimics D1, whose meta.changes also counts rows written by triggers.
function sqliteD1(db: Database, afterRun?: (query: string) => void, countTriggerRows = false): NonNullable<CloudEnv["DB"]> {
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
        const before = (db.query("SELECT total_changes() AS total").get() as { total: number }).total;
        db.query(query).run(...params);
        const changes = countTriggerRows
          ? { changes: (db.query("SELECT total_changes() AS total").get() as { total: number }).total - before }
          : db.query("SELECT changes() AS changes").get() as { changes: number };
        afterRun?.(query);
        return { meta: { changes: changes.changes } };
      },
    };
    return bound;
  };
  return {
    async batch(statements) {
      const results = [];
      for (const item of statements) results.push(await item.run());
      return results;
    },
    prepare(query: string) {
      return statement(query);
    },
  };
}

// Replace test seed data, never update immutable authority in the production table.
function replaceKeyFixture(db: Database, query: string, ...values: (string | null)[]) {
  db.exec("CREATE TEMP TABLE agent_key_fixture AS SELECT * FROM agent_api_keys");
  try {
    db.query(query.replace("agent_api_keys", "agent_key_fixture")).run(...values);
    db.exec("DELETE FROM agent_api_keys; INSERT INTO agent_api_keys SELECT * FROM agent_key_fixture");
  } finally { db.exec("DROP TABLE agent_key_fixture"); }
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

function envFor(db: Database): CloudEnv {
  return { DB: sqliteD1(db), DEPLOYMENT_ENV: "production" };
}

function api(env: CloudEnv, path: string, init: RequestInit = {}) {
  return handleCloudApiRequest(new Request(`https://pinar.test${path}`, init), env);
}

function publicApi(env: CloudEnv, path: string, init: RequestInit = {}) {
  return handleCloudPublicRequest(new Request(`https://pinar.test${path}`, init), env);
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function webCookie(db: Database, accountId: string, suffix: string) {
  const token = `pws_${suffix.repeat(43).slice(0, 43)}`;
  const hash = await sha256(token);
  db.query(
    "INSERT INTO web_sessions (token_hash, owner_type, owner_id, expires_at, revoked_at, created_at) VALUES (?, 'account', ?, ?, NULL, ?)",
  ).run(hash, accountId, "2027-09-26T12:00:00.000Z", NOW);
  return `pinar_session=${token}`;
}

function insertUser(db: Database, id: string, email: string, plan: "free" | "pro") {
  db.query(
    "INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
  ).run(id, email, plan, plan === "pro" ? 1 : 0, NOW, NOW);
}

function insertSession(db: Database, id: string, userId: string, collectionId: string, batchId: string | null = null) {
  db.query(
    "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position, batch_id) "
      + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0, ?)",
  ).run(
    id,
    `https://example.test/${id}`,
    id,
    id,
    `https://pinar.test/shots/${id}.png`,
    JSON.stringify([{ comment: "private note", number: 1 }]),
    NOW,
    userId,
    collectionId,
    batchId,
  );
}

async function jsonBody(response: Response) {
  const body: unknown = await response.json();
  assert.equal(typeof body, "object");
  assert.notEqual(body, null);
  return body as Record<string, unknown>;
}

test("recognizes only complete legacy and new agent token formats", () => {
  for (const prefix of ["pak_", "pinar_ak_"]) {
    assert.equal(isAgentKeyToken(`${prefix}${"a".repeat(43)}`), true);
    assert.equal(isAgentKeyToken(`${prefix}${"a".repeat(42)}`), false);
    assert.equal(isAgentKeyToken(`${prefix}${"a".repeat(44)}`), false);
    assert.equal(isAgentKeyToken(`${prefix}${"a".repeat(42)}!`), false);
    assert.equal(isAgentKeyToken(` ${prefix}${"a".repeat(43)}`), false);
    assert.equal(isAgentKeyToken(`${prefix}${"a".repeat(43)}\n`), false);
  }
  assert.equal(isAgentKeyToken(`other_${"a".repeat(43)}`), false);
});

test("authenticates existing pak_ keys with legacy scopes", async () => {
  const db = migratedDatabase();
  try {
    insertUser(db, "usr_legacy_key", "legacy@example.test", "pro");
    const token = `pak_${"l".repeat(43)}`;
    db.query(`INSERT INTO agent_api_keys
      (id, account_id, name, token_hash, token_prefix, resource_type, permission, expires_at, created_at)
      VALUES ('pak_legacy', 'usr_legacy_key', 'Legacy', ?, ?, 'account', 'manage', ?, ?)`)
      .run(await sha256(token), token.slice(0, 12), LATER, NOW);

    const key = await authenticateAgentKey(envFor(db), token, NOW);

    assert.equal(key?.id, "pak_legacy");
    assert.equal(key?.permission, "manage");
    assert.deepEqual(key?.scopes, scopesForLegacyPermission("manage"));
  } finally {
    db.close();
  }
});

test("persists new token prefixes and scopes and fails closed on malformed stored scopes", async () => {
  const db = migratedDatabase();
  try {
    insertUser(db, "usr_scope_key", "scopes@example.test", "pro");
    const env = envFor(db);
    const created = await createAgentKey(env, {
      accountId: "usr_scope_key", expiresAt: LATER, id: "pak_scopes", name: "Scoped",
      now: NOW, permission: "full", scopes: scopesForLegacyPermission("full"), parentKeyId: null, resourceId: null, resourceType: "account",
    });
    assert.ok(created);
    assert.match(created.token, /^pinar_ak_[A-Za-z0-9_-]{43}$/);
    assert.equal(created.key.prefix.length, 16);
    assert.equal(created.key.prefix, created.token.slice(0, 16));
    assert.deepEqual(created.key.scopes, scopesForLegacyPermission("full"));
    const stored = db.query<{ token_prefix: string; scopes: string }, [string]>(
      "SELECT token_prefix, scopes FROM agent_api_keys WHERE id = ?",
    ).get(created.key.id);
    assert.equal(stored?.token_prefix, created.token.slice(0, 16));
    assert.equal(stored?.scopes, JSON.stringify(scopesForLegacyPermission("full")));
    assert.deepEqual((await authenticateAgentKey(env, created.token, NOW))?.scopes, scopesForLegacyPermission("full"));

    for (const invalid of ["{broken", "{}", '"projects:read"', "null", "123"]) {
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = ?", invalid, created.key.id);
      assert.deepEqual((await authenticateAgentKey(env, created.token, NOW))?.scopes, []);
      assert.deepEqual((await listAgentKeys(env, "usr_scope_key"))[0]?.scopes, []);
    }
    replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = ?", '["comments:read","unknown:read",null,"projects:read","comments:read"]', created.key.id);
    assert.deepEqual((await authenticateAgentKey(env, created.token, NOW))?.scopes, ["projects:read", "comments:read"]);
    assert.deepEqual((await listAgentKeys(env, "usr_scope_key"))[0]?.scopes, ["projects:read", "comments:read"]);
  } finally {
    db.close();
  }
});

describe("cloud agent API keys", () => {
  beforeEach(() => {
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });

  afterEach(() => {
    resetCloudMemoryStateForTests();
  });

  test("explicit null stores a non-expiring key and REST exposes null", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_no_expiry", "no-expiry@example.test", "pro");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_no_expiry", "n");
      const response = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: null, resourceType: "account" }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(response.status, 201);
      const body = await jsonBody(response);
      assert.equal(typeof body.key, "string");
      if (typeof body.key !== "string") throw new Error("Missing key");
      const metadata = body.metadata;
      assert.ok(typeof metadata === "object" && metadata !== null && "expiresAt" in metadata && "id" in metadata);
      assert.equal(metadata.expiresAt, null);
      assert.equal(typeof metadata.id, "string");
      if (typeof metadata.id !== "string") throw new Error("Missing key id");
      const stored = db.query<{ expires_at: string }, [string]>("SELECT expires_at FROM agent_api_keys WHERE id = ?").get(metadata.id);
      assert.equal(stored?.expires_at, AGENT_KEY_NO_EXPIRY);
      assert.equal((await authenticateAgentKey(env, body.key, "2036-09-26T12:00:00.000Z"))?.id, metadata.id);
      const listed = await api(env, "/api/agent-keys", { headers: { cookie } });
      assert.equal(listed.status, 200);
      const listing = await jsonBody(listed);
      assert.ok(Array.isArray(listing.keys));
      assert.equal(listing.keys[0]?.expiresAt, null);
      assert.equal(listing.keys[0]?.status, "active");
    } finally {
      db.close();
    }
  });

  test("explicit scopes replace the permission, are listed and are validated", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_scopes", "scopes@example.test", "pro");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_scopes", "s");
      const post = (body: Record<string, unknown>) => api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: null, resourceType: "account", ...body }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });

      const created = await post({ scopes: ["comments:write", "pins:read", "pins:read"] });
      const rejected = await Promise.all([
        post({ scopes: [] }),
        post({ scopes: ["pins:read", "admin:all"] }),
        post({ scopes: "pins:read" }),
        post({ scopes: Array.from({ length: 65 }, () => "pins:read") }),
        post({ resourceId: "missing", resourceType: "project", scopes: ["projects:write"] }),
      ]);
      const listed = await jsonBody(await api(env, "/api/agent-keys", { headers: { cookie } }));

      assert.equal(created.status, 201);
      const metadata = (await jsonBody(created)).metadata;
      assert.ok(typeof metadata === "object" && metadata !== null && "scopes" in metadata && "parentKeyId" in metadata);
      assert.deepEqual(metadata.scopes, ["pins:read", "comments:write"]);
      assert.equal(metadata.parentKeyId, null);
      assert.deepEqual(rejected.map((response) => response.status), [400, 400, 400, 400, 400]);
      assert.ok(Array.isArray(listed.keys));
      assert.equal(listed.keys.length, 1);
      assert.deepEqual(listed.keys[0]?.scopes, ["pins:read", "comments:write"]);
    } finally {
      db.close();
    }
  });

  test("the audit endpoint pages the owner's events and refuses a malformed cursor or limit", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_audit", "audit@example.test", "pro");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_audit", "a");
      const created = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: null, resourceType: "account", scopes: ["pins:read"] }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      const metadata = (await jsonBody(created)).metadata;
      assert.ok(typeof metadata === "object" && metadata !== null && "id" in metadata && typeof metadata.id === "string");
      await api(env, `/api/agent-keys/${metadata.id}`, { headers: { cookie, origin: "https://pinar.test" }, method: "DELETE" });

      const first = await jsonBody(await api(env, "/api/agent-keys/audit?limit=1", { headers: { cookie } }));
      assert.ok(Array.isArray(first.events) && typeof first.nextCursor === "string");
      const second = await jsonBody(await api(env, `/api/agent-keys/audit?limit=1&cursor=${encodeURIComponent(first.nextCursor)}`, { headers: { cookie } }));
      const anonymous = await api(env, "/api/agent-keys/audit");
      const badCursor = await api(env, "/api/agent-keys/audit?cursor=nope", { headers: { cookie } });
      const badLimit = await api(env, "/api/agent-keys/audit?limit=0", { headers: { cookie } });
      const wrongMethod = await api(env, "/api/agent-keys/audit", { headers: { cookie, origin: "https://pinar.test" }, method: "POST" });

      assert.ok(Array.isArray(second.events));
      // Both events share the frozen clock, so their order falls to the random event id.
      assert.deepEqual([...first.events, ...second.events].map((event) => event.action).sort(), ["created", "revoked"]);
      assert.equal(second.nextCursor, null);
      assert.equal(anonymous.status, 401);
      assert.equal(badCursor.status, 400);
      assert.equal(badLimit.status, 400);
      assert.equal(wrongMethod.status, 404);
    } finally {
      db.close();
    }
  });

  test("accepts a date one year ahead and still expires at that instant", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_long_expiry", "long-expiry@example.test", "pro");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_long_expiry", "y");
      const expiresAt = "2027-09-26T12:00:00.000Z";
      const response = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt, resourceType: "account" }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(response.status, 201);
      const body = await jsonBody(response);
      assert.equal(typeof body.key, "string");
      if (typeof body.key !== "string") throw new Error("Missing key");
      assert.ok(await authenticateAgentKey(env, body.key, "2027-09-26T11:59:59.999Z"));
      assert.equal(await authenticateAgentKey(env, body.key, expiresAt), null);
    } finally {
      db.close();
    }
  });

  test("rejects missing, past, invalid and sentinel-string expiration without storing a key", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_bad_expiry", "bad-expiry@example.test", "pro");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_bad_expiry", "b");
      for (const expiresAt of [undefined, NOW, "2025-01-01T00:00:00.000Z", "invalid", "2027-02-30T12:00:00.000Z", "January 1, 2027", "", 123, false, AGENT_KEY_NO_EXPIRY, "9999-12-31T23:00:00.000-01:00", "9999-12-31T24:00:00.000Z"]) {
        const response = await api(env, "/api/agent-keys", {
          body: JSON.stringify({ expiresAt, resourceType: "account" }),
          headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
          method: "POST",
        });
        assert.equal(response.status, 400);
        assert.equal((await jsonBody(response)).error, "expiresAt must be null or a future ISO date; the no-expiry sentinel is reserved");
      }
      assert.deepEqual(await listAgentKeys(env, "usr_bad_expiry"), []);
    } finally {
      db.close();
    }
  });

  test("stores distinct prefixes and last use while enforcing expiry and revocation", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_key_owner", "owner@example.test", "pro");
      const env = envFor(db);
      const first = await createAgentKey(env, {
        accountId: "usr_key_owner", expiresAt: LATER, id: "pak_first", name: "Reader", now: NOW,
        permission: "read", scopes: scopesForLegacyPermission("read"), parentKeyId: null, resourceId: null, resourceType: "account",
      });
      const second = await createAgentKey(env, {
        accountId: "usr_key_owner", expiresAt: LATER, id: "pak_second", name: "Publisher", now: NOW,
        permission: "share", scopes: scopesForLegacyPermission("share"), parentKeyId: null, resourceId: null, resourceType: "account",
      });
      assert.ok(first);
      assert.ok(second);
      assert.notEqual(first.key.prefix, second.key.prefix);
      assert.equal(first.key.prefix, first.token.slice(0, 16));
      assert.equal((await listAgentKeys(env, "usr_key_owner"))[0]?.lastUsedAt, null);
      const authenticated = await authenticateAgentKey(env, second.token, NOW);
      assert.equal(authenticated?.permission, "share");
      assert.equal(authenticated?.lastUsedAt, NOW);
      const keys = await listAgentKeys(env, "usr_key_owner");
      assert.equal(keys.find((key) => key.id === second.key.id)?.lastUsedAt, NOW);
      assert.equal(keys.find((key) => key.id === first.key.id)?.lastUsedAt, null);
      assert.equal(await authenticateAgentKey(env, second.token, "2026-10-02T12:00:00.000Z"), null);
      assert.equal(await revokeAgentKey(env, "usr_key_owner", first.key.id, NOW), true);
      assert.equal(await authenticateAgentKey(env, first.token, NOW), null);
    } finally {
      db.close();
    }
  });

  test("creates a hashed read key, reads Markdown, and rejects the revoked key even with a cookie", async () => {
    // Mutation captured: falling back to the cookie after revocation would make this private read succeed.
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_key_owner", "owner@example.test", "pro");
      db.query(
        "INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_key', 'usr_key_owner', 'Project', ?, ?)",
      ).run(NOW, NOW);
      db.query(
        "INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_key', 'project_key', 'usr_key_owner', 'Collection', ?, ?)",
      ).run(NOW, NOW);
      insertSession(db, "session_key", "usr_key_owner", "collection_key");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_key_owner", "o");
      const created = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: LATER, resourceType: "session", resourceId: "session_key" }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(created.status, 201);
      const createdBody = await jsonBody(created);
      const token = String(createdBody.key || "");
      assert.match(token, /^pinar_ak_[A-Za-z0-9_-]{43}$/);
      const key = createdBody.metadata as Record<string, unknown>;
      const keyId = String(key.id);
      const stored = db.query<{ token_hash: string }, [string]>("SELECT token_hash FROM agent_api_keys WHERE id = ?").get(keyId);
      assert.ok(stored);
      assert.notEqual(stored.token_hash, token);
      assert.equal(stored.token_hash, await sha256(token));

      const markdown = await publicApi(env, "/v/session_key.md", { headers: { authorization: `Bearer ${token}` } });
      assert.equal(markdown.status, 200);
      assert.match(await markdown.text(), /private note/);

      const listed = await api(env, "/api/agent-keys", { headers: { cookie }, method: "GET" });
      assert.equal(listed.status, 200);
      const listedBody = await jsonBody(listed);
      assert.equal((listedBody.keys as unknown[]).length, 1);

      const revoked = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ id: keyId }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "DELETE",
      });
      assert.equal(revoked.status, 200);
      const afterRevoke = await publicApi(env, "/v/session_key.md", {
        headers: { authorization: `Bearer ${token}`, cookie },
      });
      assert.equal(afterRevoke.status, 404);
    } finally {
      db.close();
    }
  });

  test("an explicit agent key never falls back to a valid browser cookie for mutations", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_key_owner", "owner@example.test", "pro");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_key_owner", "m");
      const key = await createAgentKey(env, {
        accountId: "usr_key_owner", expiresAt: LATER, id: "pak_exclusive", name: "Reader",
        now: NOW, permission: "read", scopes: scopesForLegacyPermission("read"), parentKeyId: null, resourceId: null, resourceType: "account",
      });
      assert.ok(key);
      const before = Number((db.query("SELECT COUNT(*) AS count FROM projects WHERE owner_id = ?").get("usr_key_owner") as { count: number }).count);
      const denied = await api(env, "/api/projects", {
        body: JSON.stringify({ name: "Forbidden" }),
        headers: { authorization: `Bearer ${key.token}`, cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(denied.status, 401);
      const after = Number((db.query("SELECT COUNT(*) AS count FROM projects WHERE owner_id = ?").get("usr_key_owner") as { count: number }).count);
      assert.equal(after, before);

      const browserOnly = await api(env, "/api/projects", {
        body: JSON.stringify({ name: "Allowed" }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(browserOnly.status, 201);
      assert.equal(await revokeAgentKey(env, "usr_key_owner", key.key.id, NOW), true);
      const revoked = await api(env, "/api/projects", {
        body: JSON.stringify({ name: "Still forbidden" }),
        headers: { authorization: `Bearer ${key.token}`, cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(revoked.status, 401);
    } finally {
      db.close();
    }
  });

  test("private project Markdown is not cacheable and nonexistent scopes cannot consume a key", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_key_owner", "owner@example.test", "pro");
      insertUser(db, "usr_foreign", "foreign@example.test", "pro");
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_private", "usr_key_owner", "Private project", NOW, NOW);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_foreign", "usr_foreign", "Foreign project", NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("collection_private", "project_private", "usr_key_owner", "Private collection", NOW, NOW);
      insertSession(db, "session_private", "usr_key_owner", "collection_private");
      const env = envFor(db);
      const cookie = await webCookie(db, "usr_key_owner", "p");
      const missing = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: LATER, resourceType: "project", resourceId: "project_missing" }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(missing.status, 404);
      const foreign = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: LATER, resourceType: "project", resourceId: "project_foreign" }),
        headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(foreign.status, 404);
      assert.equal((db.query("SELECT COUNT(*) AS count FROM agent_api_keys").get() as { count: number }).count, 0);
      const key = await createAgentKey(env, {
        accountId: "usr_key_owner", expiresAt: LATER, id: "pak_private", name: "Private reader",
        now: NOW, permission: "read", scopes: scopesForLegacyPermission("read"), parentKeyId: null, resourceId: "project_private", resourceType: "project",
      });
      assert.ok(key);
      const markdown = await publicApi(env, "/p/project_private.md", {
        headers: { authorization: `Bearer ${key.token}` },
      });
      assert.equal(markdown.status, 200);
      assert.equal(markdown.headers.get("cache-control"), "private, no-store");
      assert.match(await markdown.text(), /Private project/);
    } finally {
      db.close();
    }
  });

  test("requires Pro on every read and rechecks collaborator access after the key is issued", async () => {
    // Mutation captured: checking the plan or ACL only when the key is created would keep this read alive after downgrade/revoke.
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_key_owner", "owner@example.test", "pro");
      insertUser(db, "usr_key_guest", "guest@example.test", "pro");
      db.query(
        "INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_shared', 'usr_key_owner', 'Project', ?, ?)",
      ).run(NOW, NOW);
      db.query(
        "INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_shared', 'project_shared', 'usr_key_owner', 'Collection', ?, ?)",
      ).run(NOW, NOW);
      insertSession(db, "session_shared", "usr_key_owner", "collection_shared");
      db.query(
        "INSERT INTO collection_collaborators (id, collection_id, owner_id, email, user_id, status, created_at, updated_at, accepted_at) VALUES ('collab_key', 'collection_shared', 'usr_key_owner', 'guest@example.test', 'usr_key_guest', 'accepted', ?, ?, ?)",
      ).run(NOW, NOW, NOW);
      const env = envFor(db);
      const guestCookie = await webCookie(db, "usr_key_guest", "g");
      const created = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: LATER, resourceType: "collection", resourceId: "collection_shared" }),
        headers: { cookie: guestCookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(created.status, 201);
      const token = String((await jsonBody(created)).key);
      const allowed = await api(env, "/api/sessions/session_shared/markdown", {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(allowed.status, 200);

      db.query("UPDATE users SET plan = 'free' WHERE id = 'usr_key_owner'").run();
      const suspended = await api(env, "/api/sessions/session_shared/markdown", {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(suspended.status, 403);

      db.query("UPDATE users SET plan = 'pro' WHERE id = 'usr_key_owner'").run();
      db.query("UPDATE collection_collaborators SET status = 'revoked', revoked_at = ? WHERE id = 'collab_key'").run(LATER);
      const revoked = await api(env, "/api/sessions/session_shared/markdown", {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(revoked.status, 404);
      const cannotCreateAfterRevocation = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: LATER, resourceType: "collection", resourceId: "collection_shared" }),
        headers: { cookie: guestCookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(cannotCreateAfterRevocation.status, 404);
    } finally {
      db.close();
    }
  });

  test("shared resources list active collections with sessions, then hides them after revocation", async () => {
    const db = migratedDatabase();
    try {
      insertUser(db, "usr_owner_active", "active-owner@example.test", "pro");
      insertUser(db, "usr_owner_free", "free-owner@example.test", "free");
      insertUser(db, "usr_guest_pro", "pro-guest@example.test", "pro");
      db.query(
        "INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_active', 'usr_owner_active', 'Active project', ?, ?)",
      ).run(NOW, NOW);
      db.query(
        "INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_active', 'project_active', 'usr_owner_active', 'Active shared', ?, ?)",
      ).run(NOW, NOW);
      insertSession(db, "session_active", "usr_owner_active", "collection_active");
      for (let index = 1; index <= 201; index += 1) {
        const id = `session_active_${String(index).padStart(3, "0")}`;
        insertSession(db, id, "usr_owner_active", "collection_active");
      }
      db.query(
        "INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_free', 'usr_owner_free', 'Free project', ?, ?)",
      ).run(NOW, NOW);
      db.query(
        "INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_suspended', 'project_free', 'usr_owner_free', 'Suspended shared', ?, ?)",
      ).run(NOW, NOW);
      insertSession(db, "session_suspended", "usr_owner_free", "collection_suspended");
      db.query(
        "INSERT INTO collection_collaborators (id, collection_id, owner_id, email, user_id, status, created_at, updated_at, accepted_at) VALUES ('collab_active', 'collection_active', 'usr_owner_active', 'pro-guest@example.test', 'usr_guest_pro', 'accepted', ?, ?, ?)",
      ).run(NOW, NOW, NOW);
      db.query(
        "INSERT INTO collection_collaborators (id, collection_id, owner_id, email, user_id, status, created_at, updated_at, accepted_at) VALUES ('collab_suspended', 'collection_suspended', 'usr_owner_free', 'pro-guest@example.test', 'usr_guest_pro', 'accepted', ?, ?, ?)",
      ).run(NOW, NOW, NOW);
      const env = envFor(db);
      const guestCookie = await webCookie(db, "usr_guest_pro", "s");

      const first = await api(env, "/api/agent-key-shared-resources", {
        headers: { cookie: guestCookie },
        method: "GET",
      });
      assert.equal(first.status, 200);
      const firstBody = await jsonBody(first);
      const firstShared = firstBody.shared as Array<Record<string, unknown>>;
      assert.ok(Array.isArray(firstShared));
      const active = firstShared.find((entry) => entry.id === "collection_active");
      assert.ok(active);
      const activeSessions = active.sessions as Array<Record<string, unknown>>;
      assert.equal(activeSessions.length, 202);
      assert.ok(activeSessions.some((session) => session.id === "session_active_201"));
      assert.equal(firstShared.some((entry) => entry.id === "collection_suspended"), false);

      const guestKey = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: LATER, resourceType: "account" }),
        headers: { cookie: guestCookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(guestKey.status, 201);
      const guestToken = String((await jsonBody(guestKey)).key);
      assert.ok(guestToken.startsWith("pinar_ak_"));
      const keyAccess = await api(env, "/api/agent-key-shared-resources", {
        headers: { authorization: `Bearer ${guestToken}` },
        method: "GET",
      });
      assert.equal(keyAccess.status, 401);

      db.query("UPDATE collection_collaborators SET status = 'revoked', revoked_at = ? WHERE id = 'collab_active'").run(LATER);
      const second = await api(env, "/api/agent-key-shared-resources", {
        headers: { cookie: guestCookie },
        method: "GET",
      });
      assert.equal(second.status, 200);
      assert.deepEqual((await jsonBody(second)).shared, []);

      const forged = await api(env, "/api/agent-keys", {
        body: JSON.stringify({ expiresAt: LATER, resourceType: "session", resourceId: "session_active_201" }),
        headers: { cookie: guestCookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: "POST",
      });
      assert.equal(forged.status, 404);
    } finally {
      db.close();
    }
  });
});

function hierarchyInput(id: string, changes: Partial<CreateAgentKeyInput> = {}): CreateAgentKeyInput {
  return {
    accountId: "hierarchy_owner", id, name: "Hierarchy fixture", now: NOW,
    expiresAt: LATER, parentKeyId: null, permission: "read", resourceType: "account", resourceId: null,
    scopes: ["api_keys:write", "api_keys:read", "projects:read", "sessions:read"], ...changes,
  };
}

function hierarchyDatabase() {
  const db = migratedDatabase();
  insertUser(db, "hierarchy_owner", "hierarchy@example.test", "pro");
  return db;
}

async function childKey(env: CloudEnv, id: string, changes: Partial<CreateAgentKeyInput> = {}) {
  const result = await createAgentKey(env, hierarchyInput(id, {
    parentKeyId: "issuer", scopes: ["projects:read"], ...changes,
  }));
  assert.ok(result);
  return result;
}

test("creation and cascading revocation succeed when changes also counts trigger rows (D1)", async () => {
  const db = hierarchyDatabase();
  try {
    const env: CloudEnv = { DB: sqliteD1(db, undefined, true), DEPLOYMENT_ENV: "production" };
    assert.ok(await createAgentKey(env, hierarchyInput("issuer")));
    await childKey(env, "child");

    const revoked = await revokeAgentKey(env, "hierarchy_owner", "issuer", NOW);

    assert.equal(revoked, true);
    assert.deepEqual(db.query("SELECT id FROM agent_api_keys WHERE revoked_at IS NULL").all(), []);
  } finally { db.close(); }
});

test("hierarchy persists parent, audits creation and cascades revocation once", async () => {
  const db = hierarchyDatabase();
  try {
    const env = envFor(db);
    const issuer = await createAgentKey(env, hierarchyInput("issuer"));
    assert.ok(issuer);
    const child = await childKey(env, "child");
    assert.equal(child.key.parentKeyId, issuer.key.id);
    assert.equal(child.key.permission, "read");
    assert.equal((await authenticateAgentKey(env, child.token, NOW))?.id, child.key.id);
    assert.equal((await listAgentKeys(env, "hierarchy_owner")).find((key) => key.id === "child")?.parentKeyId, "issuer");

    assert.equal(await revokeAgentKey(env, "foreign", "issuer", NOW), false);
    assert.equal(await revokeAgentKey(env, "hierarchy_owner", "issuer", NOW), true);
    assert.equal(await revokeAgentKey(env, "hierarchy_owner", "issuer", NOW), false);
    assert.equal(await authenticateAgentKey(env, child.token, NOW), null);
    const page = await listAgentKeyAuditEvents(env, "hierarchy_owner");
    assert.equal(page.events.length, 4);
    assert.deepEqual(page.events.filter((event) => event.action === "revoked").map((event) => event.keyId).sort(), ["child", "issuer"]);
    assert.equal(page.nextCursor, null);
  } finally { db.close(); }
});

test("hierarchy rejects escalation, protected scopes, excessive expiry and foreign resources", async () => {
  const db = hierarchyDatabase();
  try {
    const env = envFor(db);
    await createAgentKey(env, hierarchyInput("issuer"));
    const cases: Array<{ changes: Partial<CreateAgentKeyInput>; code: string; key: string }> = [
      { changes: { scopes: [] }, code: "VALIDATION", key: "scopesRequired" },
      { changes: { scopes: ["comments:read"] }, code: "FORBIDDEN", key: "scopeEscalation" },
      { changes: { scopes: ["api_keys:write"] }, code: "FORBIDDEN", key: "scopeEscalation" },
      { changes: { expiresAt: null }, code: "VALIDATION", key: "expiryBeyondIssuer" },
      { changes: { expiresAt: "2027-01-01T00:00:00.000Z" }, code: "VALIDATION", key: "expiryBeyondIssuer" },
      { changes: { expiresAt: NOW }, code: "VALIDATION", key: "expiryInvalid" },
      { changes: { expiresAt: AGENT_KEY_NO_EXPIRY }, code: "VALIDATION", key: "expiryInvalid" },
      { changes: { resourceType: "project", resourceId: "missing" }, code: "NOT_FOUND", key: "notFound" },
    ];
    for (const item of cases) {
      await assert.rejects(childKey(env, crypto.randomUUID(), item.changes), (error: unknown) =>
        error instanceof AgentKeyError && error.code === item.code && error.key === `errors.apiKey.${item.key}`);
    }
    insertUser(db, "foreign_owner", "foreign-hierarchy@example.test", "pro");
    db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("foreign_project", "foreign_owner", "Foreign", NOW, NOW);
    await assert.rejects(childKey(env, "foreign_child", { resourceType: "project", resourceId: "foreign_project" }),
      (error: unknown) => error instanceof AgentKeyError && error.code === "NOT_FOUND");
    assert.equal((await listAgentKeys(env, "hierarchy_owner")).length, 1);
  } finally { db.close(); }
});

test("non-expiring issuer permits non-expiring children and resource children only read owned content", async () => {
  const db = hierarchyDatabase();
  try {
    const env = envFor(db);
    await createAgentKey(env, hierarchyInput("issuer", { expiresAt: null }));
    const child = await childKey(env, "child", { expiresAt: null });
    assert.equal(child.key.expiresAt, AGENT_KEY_NO_EXPIRY);
    db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("owned_project", "hierarchy_owner", "Owned", NOW, NOW);
    const scoped = await childKey(env, "resource_child", { resourceType: "project", resourceId: "owned_project" });
    assert.equal(scoped.key.resourceId, "owned_project");
    await assert.rejects(childKey(env, "grandchild", { parentKeyId: child.key.id }),
      (error: unknown) => error instanceof AgentKeyError && error.code === "UNAUTHORIZED");
  } finally { db.close(); }
});

test("conditional insert admits at most five active children under concurrent creation", async () => {
  const db = hierarchyDatabase();
  try {
    const env = envFor(db);
    await createAgentKey(env, hierarchyInput("issuer"));
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, index) => childKey(env, `child_${index}`)));
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 5);
    for (const result of results) {
      if (result.status === "rejected") {
        assert.ok(result.reason instanceof AgentKeyError);
        assert.equal(result.reason.key, "errors.apiKey.childLimit");
      }
    }
    const active = (await listAgentKeys(env, "hierarchy_owner")).find((key) => key.parentKeyId === "issuer");
    assert.ok(active);
    assert.equal(await revokeAgentKey(env, "hierarchy_owner", active.id, NOW), true);
    assert.ok(await childKey(env, "replacement"));
  } finally { db.close(); }
});

test("conditional insert keeps the account quota of twenty across issuers", async () => {
  const db = hierarchyDatabase();
  try {
    const env = envFor(db);
    await createAgentKey(env, hierarchyInput("issuer"));
    for (let index = 0; index < 19; index++) assert.ok(await createAgentKey(env, hierarchyInput(`human_${index}`)));
    await assert.rejects(childKey(env, "overflow"), (error: unknown) => error instanceof AgentKeyError && error.key === "errors.apiKey.quotaExceeded");
    assert.equal(await createAgentKey(env, hierarchyInput("human_overflow")), null);
    assert.equal((await listAgentKeys(env, "hierarchy_owner")).length, 20);
  } finally { db.close(); }
});

test("authentication refuses children after direct parent revocation (cascaded by the database) or expiry", async () => {
  for (const assignment of ["revoked_at", "expires_at"]) {
    const db = hierarchyDatabase();
    try {
      const env = envFor(db);
      await createAgentKey(env, hierarchyInput("issuer"));
      const child = await childKey(env, "child");
      db.query(`UPDATE agent_api_keys SET ${assignment} = ? WHERE id = 'issuer'`).run(NOW);
      assert.equal(await authenticateAgentKey(env, child.token, NOW), null);
      // A direct revocation cascades through the trigger; an expiry leaves the child row as it was.
      assert.equal((await listAgentKeys(env, "hierarchy_owner")).find((key) => key.id === "child")?.revokedAt,
        assignment === "revoked_at" ? NOW : null);
    } finally { db.close(); }
  }
});

test("issuer revoked between insert and reread revokes the child without returning its secret", async () => {
  const db = hierarchyDatabase();
  try {
    await createAgentKey(envFor(db), hierarchyInput("issuer"));
    let inserted = false;
    const env: CloudEnv = { DB: sqliteD1(db, (query) => {
      if (query.includes("INSERT INTO agent_api_keys")) {
        inserted = true;
        db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = 'issuer'").run(NOW);
      }
    }) };
    await assert.rejects(childKey(env, "racing_child"), (error: unknown) =>
      error instanceof AgentKeyError && error.code === "UNAUTHORIZED");
    assert.equal(inserted, true);
    assert.equal(db.query<{ revoked_at: string }, []>("SELECT revoked_at FROM agent_api_keys WHERE id = 'racing_child'").get()?.revoked_at, NOW);
    assert.equal((await listAgentKeyAuditEvents(env, "hierarchy_owner")).events.length, 4);
  } finally { db.close(); }
});

test("audit keyset walks equal timestamps once, isolates accounts and rejects malformed cursors", async () => {
  const db = hierarchyDatabase();
  try {
    const env = envFor(db);
    await createAgentKey(env, hierarchyInput("issuer"));
    await childKey(env, "first");
    await childKey(env, "second");
    const all = await listAgentKeyAuditEvents(env, "hierarchy_owner");
    const first = await listAgentKeyAuditEvents(env, "hierarchy_owner", { limit: 2 });
    assert.ok(first.nextCursor);
    const second = await listAgentKeyAuditEvents(env, "hierarchy_owner", { cursor: first.nextCursor, limit: 2 });
    assert.deepEqual([...first.events, ...second.events], all.events);
    assert.equal(second.nextCursor, null);
    assert.deepEqual(await listAgentKeyAuditEvents(env, "foreign"), { events: [], nextCursor: null });
    for (const cursor of ["", "!", "e30", btoa(JSON.stringify([NOW, "bad-id"])), "a".repeat(1025)]) {
      await assert.rejects(listAgentKeyAuditEvents(env, "hierarchy_owner", { cursor }),
        (error: unknown) => error instanceof AgentKeyError && error.code === "VALIDATION");
    }
    for (const limit of [0, 101, 1.5]) await assert.rejects(listAgentKeyAuditEvents(env, "hierarchy_owner", { limit }));
  } finally { db.close(); }
});
