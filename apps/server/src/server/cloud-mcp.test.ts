import { createAgentKey, listAgentKeyAuditEvents } from "./agent-keys";
import { codeModeMcpHandlers } from "./code-mode/mcp-surface";
import { CLOUD_WRITE_TOOLS } from "./mcp/cloud/registry";
import { handleMcpProtocolRequest } from "./mcp-protocol";
import { SERVER_INSTRUCTIONS } from "./mcp/toolsets";
import assert from "node:assert/strict";
import { AGENT_SCOPES, scopesForLegacyPermission } from "../lib/agent-scopes";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { CodeModeRunResult } from "./code-mode/executor";
import { parseVisualCapture, sessionFromCapture, type Session } from "@pinar/shared";
import {
  findOwnedSession,
  CODE_MODE_SERVER_INSTRUCTIONS,
  handleCloudApiRequest,
  handleCloudPublicRequest,
  type CloudEnv,
  persistSession,
  resetCloudMemoryStateForTests,
  seedCloudWebSessionForTests,
  setCloudNowForTests,
} from "./cloud-api";
import { PAID_STORAGE_BYTES } from "../lib/entitlements";

const NOW = "2026-09-26T12:00:00.000Z";
const LATER = "2026-10-01T12:00:00.000Z";
const LATER2 = "2026-09-27T12:00:00.000Z";
const LATER3 = "2026-09-28T12:00:00.000Z";
const LATER4 = "2026-09-29T12:00:00.000Z";
const TOKEN = `pak_${"m".repeat(43)}`;
const MANAGE_TOKEN = `pak_${"n".repeat(43)}`;
const SHARE_TOKEN = `pak_${"s".repeat(43)}`;

interface PublicShareCollection {
  id: string;
  sessions: Session[];
}

// SQLite-as-D1 model: batch() runs inside a transaction and rolls back on
// error, exactly as D1 does, and an optional failWhen hook injects a
// statement fault (borrowed from the reviewer-verified pins-matrix probe).
// The read and write hooks let tests interleave operations at a statement boundary.
function sqliteD1(
  db: Database,
  failWhen?: (sql: string) => boolean,
  afterFirst?: (sql: string, row: Record<string, unknown> | null) => void,
  beforeRun?: (sql: string) => Promise<void> | undefined,
): NonNullable<CloudEnv["DB"]> {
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
        const row = (db.query(query).get(...params) as Record<string, unknown> | null) ?? null;
        afterFirst?.(query, row);
        return row;
      },
      async run() {
        if (failWhen?.(query)) throw new Error("injected D1 failure");
        const pending = beforeRun?.(query);
        if (pending) await pending;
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
        for (const statement of statements) results.push(await statement.run());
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

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function envFor(db: Database): CloudEnv {
  return { DB: sqliteD1(db), DEPLOYMENT_ENV: "production" };
}

async function seedMcpWorkspace(db: Database) {
  db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
    .run("usr_mcp", "mcp@example.test", NOW, NOW);
  db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run("project_mcp", "usr_mcp", "MCP project", NOW, NOW);
  db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run("collection_mcp", "project_mcp", "usr_mcp", "MCP collection", NOW, NOW);
  db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run("collection_target", "project_mcp", "usr_mcp", "Target collection", NOW, NOW);
  db.query(
    "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
      + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
  ).run(
    "session_mcp",
    "https://example.test/mcp",
    "Private MCP page",
    "session_mcp",
    "https://pinar.test/shots/session_mcp.png",
    JSON.stringify([{ comment: "private MCP note", number: 1 }]),
    NOW,
    "usr_mcp",
    "collection_mcp",
  );
  db.query(
    "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
      + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'read', ?, ?)",
  ).run("key_mcp", "usr_mcp", "MCP read", await sha256(TOKEN), TOKEN.slice(0, 12), LATER, NOW);
  db.query(
    "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
      + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
  ).run("key_manage", "usr_mcp", "MCP manage", await sha256(MANAGE_TOKEN), MANAGE_TOKEN.slice(0, 12), LATER, NOW);
  db.query(
    "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
      + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'share', ?, ?)",
  ).run("key_share", "usr_mcp", "MCP share", await sha256(SHARE_TOKEN), SHARE_TOKEN.slice(0, 12), LATER, NOW);
  return envFor(db);
}

const MCP_ACCEPT = "application/json, text/event-stream";
const INITIALIZE_PARAMS = { capabilities: {}, clientInfo: { name: "pinar-cloud-test", version: "0.0.0" }, protocolVersion: "2025-11-25" };

const mcpSessions = new Map<string, string>();

function mcpSessionHeaders(token: string): Record<string, string> {
  const session = mcpSessions.get(token);
  return { accept: MCP_ACCEPT, ...(session ? { "mcp-session-id": session } : {}) };
}

function request(body: Record<string, unknown>, token = TOKEN) {
  return new Request("https://pinar.test/api/mcp", {
    body: JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...mcpSessionHeaders(token) },
    method: "POST",
  });
}

async function ensureMcpSession(env: CloudEnv, token: string) {
  if (mcpSessions.has(token)) return;
  const response = await handleCloudApiRequest(new Request("https://pinar.test/api/mcp", {
    body: JSON.stringify({ id: 0, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
    headers: { authorization: `Bearer ${token}`, accept: MCP_ACCEPT, "content-type": "application/json" },
    method: "POST",
  }), env);
  if (response.status !== 200) throw new Error(`MCP initialize failed (${token.slice(0, 8)}…): HTTP ${response.status}`);
  const session = response.headers.get("mcp-session-id");
  if (!session) throw new Error("MCP initialize did not return a session id");
  mcpSessions.set(token, session);
}

async function jsonBody(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

async function callTool(env: CloudEnv, name: string, argumentsValue: Record<string, unknown>, token = TOKEN) {
  await ensureMcpSession(env, token);
  const response = await handleCloudApiRequest(request({
    id: 1,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { arguments: argumentsValue, name },
  }, token), env);
  const body = await jsonBody(response);
  const result = body.result as Record<string, unknown>;
  const content = result.content as Array<Record<string, unknown>>;
  return { body, response, result, text: String(content[0]?.text || "") };
}

describe("cloud MCP endpoint", () => {
  beforeEach(() => {
    mcpSessions.clear();
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });

  afterEach(() => resetCloudMemoryStateForTests());

  test("initialize returns a portable legacy session id through Cloud", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const response = await handleCloudApiRequest(request({ id: 1, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }), env);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("mcp-session-id") ?? "", /^pms1\./);
      assert.equal(((await jsonBody(response)).result as Record<string, unknown>).protocolVersion, "2025-11-25");
    } finally {
      db.close();
    }
  });

  test("account MCP preferences persist across requests and shares never disclose tokens", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_manage'",
        JSON.stringify(["preferences:read", "preferences:write", "shares:read", "shares:write"]));
      db.query("INSERT INTO users (id, email, created_at, updated_at) VALUES ('usr_foreign', 'foreign@example.test', ?, ?)").run(NOW, NOW);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_foreign', 'usr_foreign', 'Foreign', ?, ?)").run(NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_foreign', 'project_foreign', 'usr_foreign', 'Foreign', ?, ?)").run(NOW, NOW);
      db.query("INSERT INTO share_tokens (id, token, resource_type, resource_id, owner_id, created_at, updated_at) VALUES ('share_foreign', 'sh_foreign_secret', 'session', 'foreign_session', 'usr_foreign', ?, ?)").run(NOW, NOW);
      const patch = { language: "pt", includeScreenshot: false, captureDestination: { projectId: "project_mcp", collectionId: "collection_target" } };

      const updated = await callTool(env, "pinar.update_preferences", patch, MANAGE_TOKEN);
      const loaded = await callTool(env, "pinar.get_preferences", {}, MANAGE_TOKEN);
      const published = await callTool(env, "pinar.publish_share", { resourceType: "session", resourceId: "session_mcp" }, MANAGE_TOKEN);
      const listed = await callTool(env, "pinar.list_shares", {}, MANAGE_TOKEN);

      assert.equal(updated.result.isError, undefined, updated.text);
      assert.equal(loaded.result.isError, undefined, loaded.text);
      assert.deepEqual(JSON.parse(loaded.text), JSON.parse(updated.text));
      assert.equal(JSON.parse(loaded.text).language, "pt");
      assert.equal(JSON.parse(loaded.text).includeScreenshot, false);
      assert.deepEqual(JSON.parse(loaded.text).captureDestination, patch.captureDestination);
      assert.deepEqual(db.query("SELECT language FROM owner_preferences WHERE owner_id = 'usr_mcp'").get(), { language: "pt" });
      assert.equal(Object.hasOwn(JSON.parse(loaded.text), "sensitiveQueryKeys"), false);
      assert.equal(Object.hasOwn(JSON.parse(loaded.text), "autoCaptureDestinationAvailable"), false);
      assert.equal(published.result.isError, undefined, published.text);
      assert.equal(listed.result.isError, undefined, listed.text);
      const shares = JSON.parse(listed.text).shares;
      assert.equal(shares.length, 1);
      assert.equal(shares[0].resourceId, "session_mcp");
      assert.deepEqual(Object.keys(shares[0]).sort(), ["id", "resourceType", "resourceId", "ownerId", "status", "expiresAt", "createdAt", "updatedAt"].sort());
      assert.equal(listed.text.includes(JSON.parse(published.text).token), false);
      assert.equal(listed.text.includes("sh_foreign_secret"), false);
      const revoked = await callTool(env, "pinar.revoke_share", { resourceType: "session", resourceId: "session_mcp" }, SHARE_TOKEN);
      assert.equal(revoked.result.isError, undefined, revoked.text);
      const afterRevocation = await callTool(env, "pinar.list_shares", {}, MANAGE_TOKEN);
      assert.equal(afterRevocation.result.isError, undefined, afterRevocation.text);
      assert.equal(JSON.parse(afterRevocation.text).shares[0].status, "revoked");
      assert.equal(afterRevocation.text.includes(JSON.parse(published.text).token), false);
      const foreign = await callTool(env, "pinar.update_preferences", { captureDestination: { projectId: "project_foreign", collectionId: "collection_foreign" } }, MANAGE_TOKEN);
      assert.equal(foreign.result.isError, true);
      assert.deepEqual(JSON.parse(foreign.text), { code: "NOT_FOUND", key: "errors.collection.notFound" });
      const privatePatch = await callTool(env, "pinar.update_preferences", { sensitiveQueryKeys: "secret" }, MANAGE_TOKEN);
      assert.equal(privatePatch.result.isError, true);
      assert.deepEqual(JSON.parse(privatePatch.text), { code: "VALIDATION", key: "errors.mcp.invalidArgument" });
      assert.deepEqual(JSON.parse((await callTool(env, "pinar.get_preferences", {}, MANAGE_TOKEN)).text), JSON.parse(loaded.text));
      db.query("UPDATE owner_preferences SET sensitive_query_keys = 'private_secret' WHERE owner_id = 'usr_mcp'").run();
      const changed = await callTool(env, "pinar.update_preferences", { includeViewer: false }, MANAGE_TOKEN);
      assert.equal(changed.result.isError, undefined, changed.text);
      assert.equal(changed.text.includes("private_secret"), false);
      assert.deepEqual(db.query("SELECT sensitive_query_keys FROM owner_preferences WHERE owner_id = 'usr_mcp'").get(), { sensitive_query_keys: "private_secret" });
    } finally {
      db.close();
    }
  });

  test("reads private Markdown, rejects a read-only mutation, and stops after key revocation", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);

      const markdown = await callTool(env, "pinar.get_session_markdown", { sessionId: "session_mcp" });
      assert.equal(markdown.response.status, 200);
      assert.match(markdown.text, /private MCP note/);

      const mutation = await callTool(env, "pinar.rename_project", { name: "Nope", projectId: "project_mcp" });
      assert.equal(mutation.result.isError, true);
      assert.equal(mutation.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ?").run(LATER, "key_mcp");
      const revoked = await handleCloudApiRequest(request({ id: 2, jsonrpc: "2.0", method: "tools/list" }), env);
      assert.equal(revoked.status, 401);
    } finally {
      db.close();
    }
  });

  test("reveals a narrowly scoped key's own resource ID and paginates metadata without pins", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const scopedToken = `pak_${"c".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'collection', ?, 'read', ?, ?)",
      ).run("key_collection", "usr_mcp", "Collection read", await sha256(scopedToken), scopedToken.slice(0, 12), "collection_mcp", LATER, NOW);

      const scope = await callTool(env, "pinar.key_scope", {}, scopedToken);
      assert.deepEqual(JSON.parse(scope.text), {
        id: "key_collection",
        expiresAt: LATER,
        scopes: scopesForLegacyPermission("read"),
        permission: "read",
        resourceId: "collection_mcp",
        resourceType: "collection",
      });
      const sessions = await callTool(env, "pinar.list_sessions", { collectionId: "collection_mcp", limit: 1, offset: 0 }, scopedToken);
      const listed = JSON.parse(sessions.text) as { sessions: Array<Record<string, unknown>> };
      assert.equal(listed.sessions.length, 1);
      assert.equal(listed.sessions[0]?.id, "session_mcp");
      assert.equal(Object.hasOwn(listed.sessions[0] || {}, "pins"), false);
      const emptyPage = await callTool(env, "pinar.list_sessions", { collectionId: "collection_mcp", limit: 1, offset: 1 }, scopedToken);
      assert.equal((JSON.parse(emptyPage.text) as { sessions: unknown[] }).sessions.length, 0);
    } finally {
      db.close();
    }
  });

  test("rejects oversized session Markdown before loading its pins", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("UPDATE sessions SET pins_json = ? WHERE id = ?")
        .run(JSON.stringify([{ comment: "x".repeat(600_000), number: 1 }]), "session_mcp");
      const markdown = await callTool(env, "pinar.get_session_markdown", { sessionId: "session_mcp" });
      assert.equal(markdown.result.isError, true);
      assert.deepEqual(JSON.parse(markdown.text), { code: "TOO_LARGE", key: "errors.mcp.aggregateTooLarge" });
    } finally {
      db.close();
    }
  });

  test("manage keys rename projects and move sessions with persisted state", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const renamed = await callTool(env, "pinar.rename_project", { name: "Renamed MCP project", projectId: "project_mcp" }, MANAGE_TOKEN);
      assert.equal(renamed.result.isError, undefined);
      assert.equal((JSON.parse(renamed.text).project as Record<string, unknown>).name, "Renamed MCP project");
      const storedProject = db.query("SELECT name FROM projects WHERE id = ?").get("project_mcp") as { name: string };
      assert.equal(storedProject.name, "Renamed MCP project");

      const moved = await callTool(env, "pinar.move_session", { collectionId: "collection_target", sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(moved.result.isError, undefined);
      const movedRow = db.query("SELECT collection_id FROM sessions WHERE id = ?").get("session_mcp") as { collection_id: string };
      assert.equal(movedRow.collection_id, "collection_target");
    } finally {
      db.close();
    }
  });

  test("share keys publish and revoke links with persisted state", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const published = await callTool(env, "pinar.publish_share", { resourceId: "session_mcp", resourceType: "session" }, SHARE_TOKEN);
      assert.equal(published.result.isError, undefined);
      const publishedToken = JSON.parse(published.text) as Record<string, unknown>;
      assert.match(String(publishedToken.token), /^sh_/);
      const activeShare = db.query("SELECT status FROM share_tokens WHERE resource_id = ?").get("session_mcp") as { status: string };
      assert.equal(activeShare.status, "active");

      const revoked = await callTool(env, "pinar.revoke_share", { resourceId: "session_mcp", resourceType: "session" }, SHARE_TOKEN);
      assert.equal(revoked.result.isError, undefined);
      const revokedShare = db.query("SELECT status FROM share_tokens WHERE resource_id = ?").get("session_mcp") as { status: string };
      assert.equal(revokedShare.status, "revoked");
    } finally {
      db.close();
    }
  });

  test("a published project remains readable with its own share token and stops after revocation", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const published = await callTool(env, "pinar.publish_share", { resourceId: "project_mcp", resourceType: "project" }, SHARE_TOKEN);
      assert.equal(published.result.isError, undefined);
      const token = String((JSON.parse(published.text) as Record<string, unknown>).token);
      const url = `https://pinar.test/api/public/projects/project_mcp?token=${encodeURIComponent(token)}`;
      const visible = await handleCloudApiRequest(new Request(url), env);
      assert.equal(visible.status, 200);
      const project = (await jsonBody(visible)).project as Record<string, unknown>;
      assert.equal((project.collections as unknown[]).length, 2);
      const markdown = await handleCloudPublicRequest(new Request(`https://pinar.test/p/project_mcp.md?token=${encodeURIComponent(token)}`), env);
      assert.equal(markdown.status, 200);
      assert.match(await markdown.text(), /MCP project/);

      const revoked = await callTool(env, "pinar.revoke_share", { resourceId: "project_mcp", resourceType: "project" }, SHARE_TOKEN);
      assert.equal(revoked.result.isError, undefined);
      const hidden = await handleCloudApiRequest(new Request(url), env);
      assert.equal(hidden.status, 404);
    } finally {
      db.close();
    }
  });

  test("public project shares exclude collections belonging to another owner", async () => {
    const db = migratedDatabase();
    try {
      // Arrange.
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("collection_foreign", "project_mcp", "usr_foreign", "Foreign collection", NOW, NOW);
      db.query("INSERT INTO sessions (id, user_id, collection_id, created_at, pins_json) VALUES (?, ?, ?, ?, ?)")
        .run("session_foreign", "usr_foreign", "collection_foreign", NOW, JSON.stringify([{ comment: "foreign secret", number: 1 }]));
      db.query("INSERT INTO sessions (id, user_id, collection_id, created_at) VALUES (?, ?, ?, ?)")
        .run("session_wrong_collection", "usr_mcp", "collection_foreign", NOW);
      const published = await callTool(env, "pinar.publish_share", { resourceId: "project_mcp", resourceType: "project" }, SHARE_TOKEN);
      assert.equal(published.result.isError, undefined);
      const token = JSON.parse(published.text).token;

      // Act.
      const response = await handleCloudApiRequest(
        new Request(`https://pinar.test/api/public/projects/project_mcp?token=${encodeURIComponent(token)}`), env,
      );
      const body = await response.json();

      // Assert.
      assert.equal(response.status, 200);
      assert.deepEqual(Object.keys(body).sort(), ["ok", "project"]);
      assert.deepEqual(body.project.collections.map((collection: PublicShareCollection) => collection.id).sort(), ["collection_mcp", "collection_target"]);
      assert.deepEqual(body.project.collections.find((collection: PublicShareCollection) => collection.id === "collection_mcp")
        .sessions.map((session: Session) => session.id), ["session_mcp"]);
      assert.equal(JSON.stringify(body).includes("foreign secret"), false);
      for (const path of ["/api/public/collections/collection_foreign", "/api/sessions/session_foreign", "/api/sessions/session_wrong_collection"]) {
        const nested = await handleCloudApiRequest(new Request(`https://pinar.test${path}?token=${encodeURIComponent(token)}`), env);
        assert.equal(nested.status, 404);
        if (path.startsWith("/api/public/")) {
          assert.equal(nested.headers.get("cache-control"), "private, no-store", "the public collection 404 is not cacheable");
        }
      }
    } finally {
      db.close();
    }
  });

  for (const resourceType of ["project", "collection", "session", "batch"]) {
    test(`public ${resourceType} shares reject sessions and pins belonging to another owner`, async () => {
      const db = migratedDatabase();
      try {
        // Arrange.
        const env = await seedMcpWorkspace(db);
        db.query("INSERT INTO batches (id, user_id, label, started_at) VALUES (?, ?, ?, ?)")
          .run("batch_mcp", "usr_mcp", "MCP batch", NOW);
        db.query("UPDATE sessions SET batch_id = ? WHERE id = ?").run("batch_mcp", "session_mcp");
        const resourceId = `${resourceType}_mcp`;
        const published = await callTool(env, "pinar.publish_share", { resourceId, resourceType }, SHARE_TOKEN);
        assert.equal(published.result.isError, undefined);
        const token = JSON.parse(published.text).token;
        const sessionUrl = `https://pinar.test/api/sessions/session_mcp?token=${encodeURIComponent(token)}`;
        const visible = await handleCloudApiRequest(new Request(sessionUrl), env);
        assert.equal(visible.status, 200);
        db.query("UPDATE sessions SET user_id = ?, pins_json = ?, shot_id = ? WHERE id = ?")
          .run("usr_foreign", JSON.stringify([{ comment: "foreign secret", number: 1 }]), "shot_mcp", "session_mcp");

        // Act.
        const hidden = await handleCloudApiRequest(new Request(sessionUrl), env);
        const markdown = await handleCloudPublicRequest(
          new Request(`https://pinar.test/v/session_mcp.md?token=${encodeURIComponent(token)}`), env,
        );
        const shotEnv = { ...env };
        Object.defineProperty(shotEnv, "PINAR_BUCKET", {
          get() { throw new Error("Foreign shot must not be read"); },
        });
        const shot = await handleCloudPublicRequest(
          new Request(`https://pinar.test/shots/shot_mcp.png?token=${encodeURIComponent(token)}`),
          shotEnv,
        );

        // Assert.
        assert.equal(hidden.status, 404);
        assert.equal(markdown.status, 404);
        assert.equal(shot.status, 404);
        if (resourceType === "project" || resourceType === "collection") {
          const response = await handleCloudApiRequest(
            new Request(`https://pinar.test/api/public/${resourceType}s/${resourceId}?token=${encodeURIComponent(token)}`), env,
          );
          assert.equal(response.status, 200);
          const body = await response.json();
          const collections = resourceType === "project" ? body.project.collections : [body.collection];
          assert.equal(collections.some((collection: PublicShareCollection) => collection.sessions.length > 0), false);
          assert.equal(JSON.stringify(body).includes("foreign secret"), false);
        }
      } finally {
        db.close();
      }
    });
  }
  test("ancestor share tokens authorize nested viewers, Markdown, and shots only", async () => {
    const db = migratedDatabase();
    try {
      const baseEnv = await seedMcpWorkspace(db);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_other", "usr_mcp", "Other project", NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("collection_other", "project_other", "usr_mcp", "Other collection", NOW, NOW);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_other",
        "https://example.test/other",
        "Other session",
        "session_other",
        "https://pinar.test/shots/session_other.png",
        JSON.stringify([{ comment: "private other note", number: 1 }]),
        NOW,
        "usr_mcp",
        "collection_other",
      );
      db.query("INSERT INTO batches (id, user_id, label, started_at) VALUES (?, ?, ?, ?)")
        .run("batch_mcp", "usr_mcp", "MCP batch", NOW);
      db.query("UPDATE sessions SET batch_id = ? WHERE id = ?").run("batch_mcp", "session_mcp");

      const bucket = {
        async get(key: string) {
          if (key !== "shots/session_mcp.png") return null;
          return {
            body: new Response("png").body,
            httpEtag: "etag-session-mcp",
            writeHttpMetadata() {},
          };
        },
      } as unknown as NonNullable<CloudEnv["PINAR_BUCKET"]>;
      const env = { ...baseEnv, PINAR_BUCKET: bucket };
      const publish = async (resourceType: string, resourceId: string) => {
        const response = await callTool(env, "pinar.publish_share", { resourceId, resourceType }, SHARE_TOKEN);
        assert.equal(response.result.isError, undefined);
        return String((JSON.parse(response.text) as Record<string, unknown>).token);
      };
      const projectToken = await publish("project", "project_mcp");
      const collectionToken = await publish("collection", "collection_mcp");
      const batchToken = await publish("batch", "batch_mcp");
      const tokenQuery = (token: string) => `token=${encodeURIComponent(token)}`;

      const projectResponse = await handleCloudApiRequest(
        new Request(`https://pinar.test/api/public/projects/project_mcp?${tokenQuery(projectToken)}`),
        env,
      );
      assert.equal(projectResponse.status, 200);
      assert.equal(projectResponse.headers.get("cache-control"), "private, no-store");
      const projectBody = await jsonBody(projectResponse);
      const project = projectBody.project as Record<string, unknown>;
      const projectCollections = project.collections as Array<Record<string, unknown>>;
      assert.equal(projectCollections.some((collection) => (
        (collection.sessions as Array<Record<string, unknown>>).some((session) => session.id === "session_mcp")
      )), true);

      const collectionResponse = await handleCloudApiRequest(
        new Request(`https://pinar.test/api/public/collections/collection_mcp?${tokenQuery(collectionToken)}`),
        env,
      );
      assert.equal(collectionResponse.status, 200);
      assert.equal(collectionResponse.headers.get("cache-control"), "private, no-store");
      assert.equal((await jsonBody(collectionResponse)).ok, true);

      // PIN-139: the token-authorized JSON never caches, and neither does its
      // 404 — a browser that kept it would hide a later publish.
      const missingPublicProject = await handleCloudApiRequest(
        new Request(`https://pinar.test/api/public/projects/project_missing?${tokenQuery(projectToken)}`),
        env,
      );
      assert.equal(missingPublicProject.status, 404);
      assert.equal(missingPublicProject.headers.get("cache-control"), "private, no-store");
      const missingPublicCollection = await handleCloudApiRequest(
        new Request(`https://pinar.test/api/public/collections/collection_missing?${tokenQuery(projectToken)}`),
        env,
      );
      assert.equal(missingPublicCollection.status, 404);
      assert.equal(missingPublicCollection.headers.get("cache-control"), "private, no-store");

      const nestedApi = await handleCloudApiRequest(
        new Request(`https://pinar.test/api/sessions/session_mcp?${tokenQuery(projectToken)}`),
        env,
      );
      assert.equal(nestedApi.status, 200);
      const nestedViewer = await handleCloudPublicRequest(
        new Request(`https://pinar.test/v/session_mcp.md?${tokenQuery(projectToken)}`),
        env,
      );
      assert.equal(nestedViewer.status, 200);
      assert.match(await nestedViewer.text(), /private MCP note/);
      const nestedShot = await handleCloudPublicRequest(
        new Request(`https://pinar.test/shots/session_mcp.png?${tokenQuery(projectToken)}`),
        env,
      );
      assert.equal(nestedShot.status, 200);

      const projectMarkdown = await handleCloudPublicRequest(
        new Request(`https://pinar.test/p/project_mcp.md?${tokenQuery(projectToken)}`),
        env,
      );
      assert.equal(projectMarkdown.status, 200);
      const projectMarkdownText = await projectMarkdown.text();
      assert.match(projectMarkdownText, new RegExp(`/c/collection_mcp\\?${tokenQuery(projectToken)}`));
      assert.match(projectMarkdownText, new RegExp(`/v/session_mcp\\?${tokenQuery(projectToken)}`));
      assert.match(projectMarkdownText, new RegExp(`/shots/session_mcp\\.png\\?${tokenQuery(projectToken)}`));

      for (const token of [collectionToken, batchToken]) {
        const child = await handleCloudPublicRequest(
          new Request(`https://pinar.test/v/session_mcp.md?${tokenQuery(token)}`),
          env,
        );
        assert.equal(child.status, 200);
      }
      const collectionMarkdown = await handleCloudPublicRequest(
        new Request(`https://pinar.test/c/collection_mcp.md?${tokenQuery(collectionToken)}`),
        env,
      );
      assert.equal(collectionMarkdown.status, 200);
      assert.match(await collectionMarkdown.text(), new RegExp(`/v/session_mcp\\?${tokenQuery(collectionToken)}`));
      const batchMarkdown = await handleCloudPublicRequest(
        new Request(`https://pinar.test/b/batch_mcp.md?${tokenQuery(batchToken)}`),
        env,
      );
      assert.equal(batchMarkdown.status, 200);
      assert.match(await batchMarkdown.text(), new RegExp(`/v/session_mcp\\.md\\?${tokenQuery(batchToken)}`));

      for (const token of [projectToken, collectionToken, batchToken]) {
        const unrelated = await handleCloudPublicRequest(
          new Request(`https://pinar.test/v/session_other.md?${tokenQuery(token)}`),
          env,
        );
        assert.equal(unrelated.status, 404);
      }

      const revoked = await callTool(
        env,
        "pinar.revoke_share",
        { resourceId: "project_mcp", resourceType: "project" },
        SHARE_TOKEN,
      );
      assert.equal(revoked.result.isError, undefined);
      for (const path of [
        `/api/public/projects/project_mcp?${tokenQuery(projectToken)}`,
        `/api/sessions/session_mcp?${tokenQuery(projectToken)}`,
        `/v/session_mcp.md?${tokenQuery(projectToken)}`,
        `/shots/session_mcp.png?${tokenQuery(projectToken)}`,
      ]) {
        const hidden = path.startsWith("/api/")
          ? await handleCloudApiRequest(new Request(`https://pinar.test${path}`), env)
          : await handleCloudPublicRequest(new Request(`https://pinar.test${path}`), env);
        assert.equal(hidden.status, 404);
        if (path.startsWith("/api/public/")) {
          assert.equal(hidden.headers.get("cache-control"), "private, no-store");
        }
      }
    } finally {
      db.close();
    }
  });

  test("does not authorize the MCP route from a web cookie", async () => {
    const db = migratedDatabase();
    try {
      const env = envFor(db);
      const response = await handleCloudApiRequest(new Request("https://pinar.test/api/mcp", {
        body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/list" }),
        headers: { cookie: "pinar_session=web-only", "content-type": "application/json" },
        method: "POST",
      }), env);
      assert.equal(response.status, 401);
    } finally {
      db.close();
    }
  });

  test("migration 0026 preserves a human comment and accepts an agent row", async () => {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const directory = new URL("../../migrations/", import.meta.url);
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < "0026_pin_comment_agents.sql").sort()) {
      db.exec(readFileSync(new URL(file, directory), "utf8"));
    }
    db.query(
      "INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)",
    ).run("usr_mig", "mig@example.test", NOW, NOW);
    db.query(
      "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pro', 1, 1, NULL, 0)",
    ).run(
      "session_mig",
      "https://example.test/mig",
      "Migrated",
      "session_mig",
      "",
      1,
      JSON.stringify([{ id: "pin_mig", comment: "Original" }]),
      NOW,
      "usr_mig",
    );
    db.query(
      "INSERT INTO pin_comments (id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at) VALUES (?, ?, ?, ?, ?, 'human', ?, ?)",
    ).run("comment_mig", "session_mig", "pin_mig", "usr_mig", "Mig", "Before migration", NOW);
    db.exec(readFileSync(new URL("0026_pin_comment_agents.sql", directory), "utf8"));

    const preserved = db.query("SELECT * FROM pin_comments WHERE id = 'comment_mig'").get() as { actor_type: string; body: string };
    assert.equal(preserved.body, "Before migration");
    assert.equal(preserved.actor_type, "human");
    const index = db.query("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_pin_comments_capture'").get();
    assert.ok(index);
    const schema = db.query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'pin_comments'").get() as { sql: string };
    assert.ok(schema.sql.includes("CHECK (actor_type IN ('agent', 'human'))"));

    db.query(
      "INSERT INTO pin_comments (id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at) VALUES (?, ?, ?, ?, ?, 'agent', ?, ?)",
    ).run("comment_mig_agent", "session_mig", "pin_mig", "key_mig", "Mig key", "Agent comment", NOW);
    const agentRow = db.query("SELECT * FROM pin_comments WHERE id = 'comment_mig_agent'").get() as { actor_type: string };
    assert.equal(agentRow.actor_type, "agent");
    db.close();
  });

  test("pin comment conversation: key-derived authorship, edit own, scopes, and HTTP auth", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_conv",
        "https://example.test/conv",
        "Conversation page",
        "session_conv",
        "https://pinar.test/shots/session_conv.png",
        1,
        JSON.stringify([{ id: "pin_conv", comment: "Original note" }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_other",
        "https://example.test/other",
        "Other page",
        "session_other",
        "https://pinar.test/shots/session_other.png",
        1,
        JSON.stringify([{ id: "pin_other", comment: "Other note" }]),
        NOW,
        "usr_other",
        "collection_target",
      );
      db.query(
        "INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)",
      ).run("usr_other", "other@example.test", NOW, NOW);

      await ensureMcpSession(env, MANAGE_TOKEN);
      const list = await handleCloudApiRequest(request({ id: 1, jsonrpc: "2.0", method: "tools/list" }, MANAGE_TOKEN), env);
      const toolNames = ((await jsonBody(list)).result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name);
      for (const name of ["pinar.list_pin_comments", "pinar.add_pin_comment", "pinar.edit_pin_comment", "pinar.edit_pin_note"]) {
        assert.ok(toolNames.includes(name), `missing tool ${name}`);
      }

      const emptyList = await callTool(env, "pinar.list_pin_comments", { pinId: "pin_conv", sessionId: "session_conv" }, TOKEN);
      assert.equal(emptyList.response.status, 200);
      assert.deepEqual(JSON.parse(emptyList.text), { comments: [], ok: true });

      const readDenied = await callTool(env, "pinar.add_pin_comment", {
        body: "Cannot", pinId: "pin_conv", sessionId: "session_conv",
      }, TOKEN);
      assert.equal(readDenied.result.isError, true);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const shareDenied = await callTool(env, "pinar.edit_pin_note", {
        comment: "Cannot", pinId: "pin_conv", sessionId: "session_conv",
      }, SHARE_TOKEN);
      assert.equal(shareDenied.result.isError, true);
      assert.equal(shareDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      // The author is derived from the key; caller-supplied actor fields are ignored.
      const added = await callTool(env, "pinar.add_pin_comment", {
        actorId: "spoof",
        actorLabel: "Evil",
        agentName: "Evil",
        body: "Investigating the CTA",
        pinId: "pin_conv",
        sessionId: "session_conv",
      }, MANAGE_TOKEN);
      assert.equal(added.response.status, 200);
      const addedComment = (JSON.parse(added.text) as { comment: Record<string, unknown> }).comment;
      assert.equal(addedComment.actorId, "key_manage");
      assert.equal(addedComment.actorLabel, "MCP manage");
      assert.equal(addedComment.actorType, "agent");
      assert.equal(addedComment.body, "Investigating the CTA");
      const addedId = String(addedComment.id);
      const addedAt = String(addedComment.createdAt);

      const emptyBody = await callTool(env, "pinar.add_pin_comment", {
        body: "   ", pinId: "pin_conv", sessionId: "session_conv",
      }, MANAGE_TOKEN);
      assert.equal(emptyBody.result.isError, true);
      assert.equal(emptyBody.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const overlongBody = await callTool(env, "pinar.add_pin_comment", {
        body: "x".repeat(2001), pinId: "pin_conv", sessionId: "session_conv",
      }, MANAGE_TOKEN);
      assert.equal(overlongBody.result.isError, true);
      assert.equal(overlongBody.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));

      const edited = await callTool(env, "pinar.edit_pin_comment", {
        body: "Investigating the CTA (v2)",
        commentId: addedId,
        pinId: "pin_conv",
        sessionId: "session_conv",
      }, MANAGE_TOKEN);
      const editedComment = (JSON.parse(edited.text) as { comment: Record<string, unknown> }).comment;
      assert.equal(editedComment.id, addedId);
      assert.equal(editedComment.createdAt, addedAt);
      assert.equal(editedComment.body, "Investigating the CTA (v2)");
      assert.equal(editedComment.actorId, "key_manage");

      // A key cannot edit a comment another key authored.
      const secondKeyToken = `pak_${"g".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_manage_2", "usr_mcp", "Second manage", await sha256(secondKeyToken), secondKeyToken.slice(0, 12), LATER, NOW);
      const foreignEdit = await callTool(env, "pinar.edit_pin_comment", {
        body: "Nope", commentId: addedId, pinId: "pin_conv", sessionId: "session_conv",
      }, secondKeyToken);
      assert.equal(foreignEdit.result.isError, true);
      assert.equal(foreignEdit.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.comment.notFound" }));

      // Cross-pin and cross-session references are refused.
      const crossPin = await callTool(env, "pinar.edit_pin_comment", {
        body: "Nope", commentId: addedId, pinId: "pin_other", sessionId: "session_conv",
      }, MANAGE_TOKEN);
      assert.equal(crossPin.result.isError, true);
      assert.equal(crossPin.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.comment.notFound" }));
      const crossSession = await callTool(env, "pinar.add_pin_comment", {
        body: "Nope", pinId: "pin_other", sessionId: "session_other",
      }, MANAGE_TOKEN);
      assert.equal(crossSession.result.isError, true);
      assert.equal(crossSession.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));

      const note = await callTool(env, "pinar.edit_pin_note", {
        comment: "Edited original note",
        pinId: "pin_conv",
        sessionId: "session_conv",
      }, MANAGE_TOKEN);
      const noteBody = JSON.parse(note.text) as { ok: boolean; pin: Record<string, unknown> };
      assert.equal(noteBody.ok, true);
      assert.equal(noteBody.pin.comment, "Edited original note");
      const markdown = await callTool(env, "pinar.get_session_markdown", { sessionId: "session_conv" }, TOKEN);
      assert.match(markdown.text, /Edited original note/);
      const missingPinNote = await callTool(env, "pinar.edit_pin_note", {
        comment: "Nope", pinId: "pin_missing", sessionId: "session_conv",
      }, MANAGE_TOKEN);
      assert.equal(missingPinNote.result.isError, true);
      assert.equal(missingPinNote.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.pin.notFound" }));

      // Resource-scoped keys: the covering collection may mutate, another may not.
      const coveringToken = `pak_${"d".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'collection', ?, 'manage', ?, ?)",
      ).run("key_coll_manage", "usr_mcp", "Covering manage", await sha256(coveringToken), coveringToken.slice(0, 12), "collection_mcp", LATER, NOW);
      const coveringAdd = await callTool(env, "pinar.add_pin_comment", {
        body: "Scoped comment", pinId: "pin_conv", sessionId: "session_conv",
      }, coveringToken);
      assert.equal(coveringAdd.result.isError, undefined);
      assert.equal((JSON.parse(coveringAdd.text) as { comment: Record<string, unknown> }).comment.actorId, "key_coll_manage");

      const outsideToken = `pak_${"f".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'collection', ?, 'manage', ?, ?)",
      ).run("key_coll_outside", "usr_mcp", "Outside manage", await sha256(outsideToken), outsideToken.slice(0, 12), "collection_target", LATER, NOW);
      const outsideDenied = await callTool(env, "pinar.add_pin_comment", {
        body: "Nope", pinId: "pin_conv", sessionId: "session_conv",
      }, outsideToken);
      assert.equal(outsideDenied.result.isError, true);
      assert.equal(outsideDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));

      // HTTP: the human owner posts and edits their own comment.
      const webToken = `pws_${"w".repeat(43)}`;
      db.query(
        "INSERT INTO web_sessions (token_hash, owner_type, owner_id, expires_at, created_at) VALUES (?, 'account', 'usr_mcp', ?, ?)",
      ).run(await sha256(webToken), LATER, NOW);
      const humanPost = await handleCloudApiRequest(new Request(
        "https://pinar.test/api/sessions/session_conv/pins/pin_conv/comments",
        {
          body: JSON.stringify({ body: "Human note" }),
          headers: { "content-type": "application/json", cookie: `pinar_session=${webToken}` },
          method: "POST",
        },
      ), env);
      assert.equal(humanPost.status, 200);
      const humanComment = ((await jsonBody(humanPost)).comment as Record<string, unknown>);
      assert.equal(humanComment.actorType, "human");
      assert.equal(humanComment.actorId, "usr_mcp");
      const humanId = String(humanComment.id);

      const unauthorizedEdit = await handleCloudApiRequest(new Request(
        `https://pinar.test/api/sessions/session_conv/pins/pin_conv/comments/${humanId}`,
        { body: JSON.stringify({ body: "Anon" }), headers: { "content-type": "application/json" }, method: "PATCH" },
      ), env);
      assert.equal(unauthorizedEdit.status, 401);

      const selfEdit = await handleCloudApiRequest(new Request(
        `https://pinar.test/api/sessions/session_conv/pins/pin_conv/comments/${humanId}`,
        {
          body: JSON.stringify({ body: "Human note v2" }),
          headers: { "content-type": "application/json", cookie: `pinar_session=${webToken}` },
          method: "PATCH",
        },
      ), env);
      assert.equal(selfEdit.status, 200);
      const selfBody = await jsonBody(selfEdit);
      assert.equal(selfBody.ok, true);
      const selfComment = selfBody.comment as Record<string, unknown>;
      assert.equal(selfComment.id, humanId);
      assert.equal(selfComment.body, "Human note v2");

      // Another account cannot edit the comment (cross-tenant).
      const otherToken = `pws_${"o".repeat(43)}`;
      db.query(
        "INSERT INTO web_sessions (token_hash, owner_type, owner_id, expires_at, created_at) VALUES (?, 'account', 'usr_other', ?, ?)",
      ).run(await sha256(otherToken), LATER, NOW);
      const otherEdit = await handleCloudApiRequest(new Request(
        `https://pinar.test/api/sessions/session_conv/pins/pin_conv/comments/${humanId}`,
        {
          body: JSON.stringify({ body: "Not yours" }),
          headers: { "content-type": "application/json", cookie: `pinar_session=${otherToken}` },
          method: "PATCH",
        },
      ), env);
      assert.equal(otherEdit.status, 404);

      // A key cannot edit a human comment, even its own session.
      const keyHumanEdit = await callTool(env, "pinar.edit_pin_comment", {
        body: "Nope", commentId: humanId, pinId: "pin_conv", sessionId: "session_conv",
      }, MANAGE_TOKEN);
      assert.equal(keyHumanEdit.result.isError, true);
      assert.equal(keyHumanEdit.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.comment.notFound" }));

      // HTTP note edit: owner writes, no-auth is refused.
      const notePatch = await handleCloudApiRequest(new Request(
        "https://pinar.test/api/sessions/session_conv/pins/pin_conv",
        {
          body: JSON.stringify({ comment: "Owner edited note" }),
          headers: { "content-type": "application/json", cookie: `pinar_session=${webToken}` },
          method: "PATCH",
        },
      ), env);
      assert.equal(notePatch.status, 200);
      const notePatchBody = await jsonBody(notePatch);
      assert.equal(notePatchBody.ok, true);
      assert.equal((notePatchBody.pin as Record<string, unknown>).comment, "Owner edited note");
      const noteUnauth = await handleCloudApiRequest(new Request(
        "https://pinar.test/api/sessions/session_conv/pins/pin_conv",
        { body: JSON.stringify({ comment: "Nope" }), headers: { "content-type": "application/json" }, method: "PATCH" },
      ), env);
      assert.equal(noteUnauth.status, 401);
      const noteCrossTenant = await handleCloudApiRequest(new Request(
        "https://pinar.test/api/sessions/session_conv/pins/pin_conv",
        {
          body: JSON.stringify({ comment: "Not yours" }),
          headers: { "content-type": "application/json", cookie: `pinar_session=${otherToken}` },
          method: "PATCH",
        },
      ), env);
      assert.equal(noteCrossTenant.status, 404);
      const noteEmpty = await handleCloudApiRequest(new Request(
        "https://pinar.test/api/sessions/session_conv/pins/pin_conv",
        {
          body: JSON.stringify({ comment: "" }),
          headers: { "content-type": "application/json", cookie: `pinar_session=${webToken}` },
          method: "PATCH",
        },
      ), env);
      assert.equal(noteEmpty.status, 400);

      // The session PATCH contract for viewer pin fields is untouched.
      const sessionPatch = await handleCloudApiRequest(new Request(
        "https://pinar.test/api/sessions/session_conv",
        {
          body: JSON.stringify({ pins: [{
            diagnosis: {
              cause: "Confirmed cause",
              confidence: "medium",
              fix: "button.pay { padding: 8px 16px; }",
              properties: ["padding"],
              version: 1,
            },
            pinId: "pin_conv",
          }] }),
          headers: { "content-type": "application/json", cookie: `pinar_session=${webToken}` },
          method: "PATCH",
        },
      ), env);
      assert.equal(sessionPatch.status, 200);
      const sessionPatchBody = await jsonBody(sessionPatch);
      assert.equal(
        (sessionPatchBody.session as { pins: Array<{ diagnosis?: { cause?: string } }> }).pins[0]?.diagnosis?.cause,
        "Confirmed cause",
      );
    } finally {
      db.close();
    }
  });

  test("manage keys delete projects, moving sessions to the default Inbox", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);

      const readDenied = await callTool(env, "pinar.delete_project", { projectId: "project_mcp" }, TOKEN);
      assert.equal(readDenied.result.isError, true);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      const deleted = await callTool(env, "pinar.delete_project", { projectId: "project_mcp" }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.deepEqual(JSON.parse(deleted.text), { ok: true, projectId: "project_mcp" });
      assert.equal(db.query("SELECT * FROM projects WHERE id = ?").get("project_mcp"), null);
      assert.equal(db.query("SELECT * FROM collections WHERE id = ?").get("collection_mcp"), null);
      const inbox = db.query("SELECT id FROM collections WHERE owner_id = ? AND is_protected = 1").get("usr_mcp") as { id: string };
      assert.ok(inbox);
      const moved = db.query("SELECT collection_id FROM sessions WHERE id = ?").get("session_mcp") as { collection_id: string };
      assert.equal(moved.collection_id, inbox.id);

      const missing = await callTool(env, "pinar.delete_project", { projectId: "project_mcp" }, MANAGE_TOKEN);
      assert.equal(missing.result.isError, true);
      assert.equal(missing.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.project.notFound" }));
    } finally {
      db.close();
    }
  });

  test("manage keys delete collections and batches, keeping and detaching sessions", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO batches (id, user_id, label, started_at) VALUES (?, ?, ?, ?)")
        .run("batch_del", "usr_mcp", "Delete me", NOW);
      db.query("UPDATE sessions SET batch_id = ? WHERE id = ?").run("batch_del", "session_mcp");

      const finished = await callTool(env, "pinar.finish_batch", { batchId: "batch_del" }, MANAGE_TOKEN);
      assert.equal(finished.result.isError, undefined);
      const finishedRow = db.query("SELECT finished_at FROM batches WHERE id = ?").get("batch_del") as { finished_at: string };
      assert.equal(finishedRow.finished_at, NOW);

      const collectionDeleted = await callTool(env, "pinar.delete_collection", { collectionId: "collection_mcp" }, MANAGE_TOKEN);
      assert.equal(collectionDeleted.result.isError, undefined);
      assert.deepEqual(JSON.parse(collectionDeleted.text), { ok: true, collectionId: "collection_mcp" });
      assert.equal(db.query("SELECT * FROM collections WHERE id = ?").get("collection_mcp"), null);
      const inbox = db.query("SELECT id FROM collections WHERE owner_id = ? AND is_protected = 1").get("usr_mcp") as { id: string };
      const moved = db.query("SELECT collection_id FROM sessions WHERE id = ?").get("session_mcp") as { collection_id: string };
      assert.equal(moved.collection_id, inbox.id);

      const readDenied = await callTool(env, "pinar.delete_batch", { batchId: "batch_del" }, TOKEN);
      assert.equal(readDenied.result.isError, true);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      const batchDeleted = await callTool(env, "pinar.delete_batch", { batchId: "batch_del" }, MANAGE_TOKEN);
      assert.equal(batchDeleted.result.isError, undefined);
      assert.deepEqual(JSON.parse(batchDeleted.text), { ok: true, batchId: "batch_del" });
      assert.equal(db.query("SELECT * FROM batches WHERE id = ?").get("batch_del"), null);
      const detached = db.query("SELECT batch_id, collection_id FROM sessions WHERE id = ?").get("session_mcp") as { batch_id: string | null; collection_id: string | null };
      assert.equal(detached.batch_id, null);
      assert.equal(detached.collection_id, inbox.id);
    } finally {
      db.close();
    }
  });

  test("finish_batch records the server timestamp, rejects a caller timestamp, and preserves start and membership", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO batches (id, user_id, label, started_at) VALUES (?, ?, ?, ?)")
        .run("batch_fin", "usr_mcp", "Finish me", NOW);
      db.query("UPDATE sessions SET batch_id = ? WHERE id = ?").run("batch_fin", "session_mcp");

      const finished = await callTool(env, "pinar.finish_batch", { batchId: "batch_fin" }, MANAGE_TOKEN);
      assert.equal(finished.result.isError, undefined);
      const after = db.query("SELECT started_at, finished_at FROM batches WHERE id = ?").get("batch_fin") as { started_at: string; finished_at: string };
      assert.equal(after.started_at, NOW);
      assert.equal(after.finished_at, NOW);
      const membership = db.query("SELECT batch_id FROM sessions WHERE id = ?").get("session_mcp") as { batch_id: string };
      assert.equal(membership.batch_id, "batch_fin");

      const rejected = await callTool(env, "pinar.finish_batch", { batchId: "batch_fin", finishedAt: "not-a-date" }, MANAGE_TOKEN);
      assert.equal(rejected.result.isError, true);
      assert.equal(rejected.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const afterReject = db.query("SELECT finished_at FROM batches WHERE id = ?").get("batch_fin") as { finished_at: string };
      assert.equal(afterReject.finished_at, NOW);

      const readDenied = await callTool(env, "pinar.finish_batch", { batchId: "batch_fin" }, TOKEN);
      assert.equal(readDenied.result.isError, true);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
    } finally {
      db.close();
    }
  });

  test("create_batch and rename_batch complete a lifecycle with stable id, start time and membership", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);

      await ensureMcpSession(env, MANAGE_TOKEN);
      const listed = await handleCloudApiRequest(request({ id: 2, jsonrpc: "2.0", method: "tools/list" }, MANAGE_TOKEN), env);
      const tools = (JSON.parse(await listed.text()).result as { tools: Array<{ name: string }> }).tools;
      assert.equal(tools.length, 37);
      assert.ok(tools.some((tool) => tool.name === "pinar.create_batch"));
      assert.ok(tools.some((tool) => tool.name === "pinar.rename_batch"));
      assert.ok(tools.some((tool) => tool.name === "pinar.create_session"));
      assert.ok(tools.some((tool) => tool.name === "pinar.update_session"));
      assert.ok(tools.some((tool) => tool.name === "pinar.list_pins"));
      assert.ok(tools.some((tool) => tool.name === "pinar.get_pin"));
      assert.ok(tools.some((tool) => tool.name === "pinar.create_pin"));
      assert.ok(tools.some((tool) => tool.name === "pinar.delete_pin"));

      const created = await callTool(env, "pinar.create_batch", { label: "  MCP batch one  " }, MANAGE_TOKEN);
      assert.equal(created.result.isError, undefined);
      const createdBatch = JSON.parse(created.text).batch as Record<string, unknown>;
      const batchId = String(createdBatch.id);
      assert.equal(createdBatch.label, "MCP batch one");
      assert.equal(createdBatch.startedAt, NOW);
      assert.equal(createdBatch.finishedAt, null);
      assert.equal(createdBatch.sessionCount, 0);
      assert.match(batchId, /^[A-Za-z0-9_-]{12}$/);
      const createdRow = db.query("SELECT user_id, label, started_at, finished_at FROM batches WHERE id = ?").get(batchId) as Record<string, unknown>;
      assert.equal(createdRow.user_id, "usr_mcp");
      assert.equal(createdRow.label, "MCP batch one");
      assert.equal(createdRow.started_at, NOW);
      assert.equal(createdRow.finished_at, null);

      const listedBatches = await callTool(env, "pinar.list_batches", {}, MANAGE_TOKEN);
      const page = JSON.parse(listedBatches.text) as { batches: Array<Record<string, unknown>> };
      const visible = page.batches.find((batch) => batch.id === batchId);
      assert.equal(visible?.label, "MCP batch one");
      assert.equal(visible?.sessionCount, 0);

      db.query("UPDATE sessions SET batch_id = ? WHERE id = ?").run(batchId, "session_mcp");
      const markdown = await callTool(env, "pinar.get_batch_markdown", { batchId }, MANAGE_TOKEN);
      assert.equal(markdown.result.isError, undefined);
      assert.match(markdown.text, /private MCP note/);

      // Advance the clock so a mutation that rewrites started_at on rename
      // (or any other timestamp no-op) cannot hide behind the frozen NOW.
      // The steps stay before LATER, the seeded keys' expiry.
      setCloudNowForTests(LATER2);
      const renamed = await callTool(env, "pinar.rename_batch", { batchId, label: "Batch two" }, MANAGE_TOKEN);
      assert.equal(renamed.result.isError, undefined);
      const renamedBatch = JSON.parse(renamed.text).batch as Record<string, unknown>;
      assert.equal(renamedBatch.id, batchId);
      assert.equal(renamedBatch.label, "Batch two");
      assert.equal(renamedBatch.startedAt, NOW);
      assert.equal(renamedBatch.finishedAt, null);
      assert.equal(renamedBatch.sessionCount, 1);
      const renamedRow = db.query("SELECT label, started_at FROM batches WHERE id = ?").get(batchId) as { label: string; started_at: string };
      assert.equal(renamedRow.label, "Batch two");
      assert.equal(renamedRow.started_at, NOW);
      const membership = db.query("SELECT batch_id FROM sessions WHERE id = ?").get("session_mcp") as { batch_id: string };
      assert.equal(membership.batch_id, batchId);

      setCloudNowForTests(LATER3);
      const finished = await callTool(env, "pinar.finish_batch", { batchId }, MANAGE_TOKEN);
      assert.equal(finished.result.isError, undefined);
      const finishedRow = db.query("SELECT started_at, finished_at FROM batches WHERE id = ?").get(batchId) as { started_at: string; finished_at: string };
      assert.equal(finishedRow.started_at, NOW);
      assert.equal(finishedRow.finished_at, LATER3);

      setCloudNowForTests(LATER4);
      const renamedAgain = await callTool(env, "pinar.rename_batch", { batchId, label: "Batch three" }, MANAGE_TOKEN);
      assert.equal(renamedAgain.result.isError, undefined);
      const afterFinish = db.query("SELECT label, started_at, finished_at FROM batches WHERE id = ?").get(batchId) as { label: string; started_at: string; finished_at: string };
      assert.equal(afterFinish.label, "Batch three");
      assert.equal(afterFinish.started_at, NOW);
      assert.equal(afterFinish.finished_at, LATER3);
      const stillMember = db.query("SELECT batch_id FROM sessions WHERE id = ?").get("session_mcp") as { batch_id: string };
      assert.equal(stillMember.batch_id, batchId);

      const finalRead = await callTool(env, "pinar.get_batch_markdown", { batchId }, MANAGE_TOKEN);
      assert.equal(finalRead.result.isError, undefined);
      assert.match(finalRead.text, /private MCP note/);

      const deleted = await callTool(env, "pinar.delete_batch", { batchId }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.equal(db.query("SELECT * FROM batches WHERE id = ?").get(batchId), null);
      const detached = db.query("SELECT batch_id FROM sessions WHERE id = ?").get("session_mcp") as { batch_id: string | null };
      assert.equal(detached.batch_id, null);
    } finally {
      db.close();
    }
  });

  test("create_batch and rename_batch reject invalid labels, unknown ids and extra arguments without writes", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO batches (id, user_id, label, started_at) VALUES (?, ?, ?, ?)")
        .run("batch_val", "usr_mcp", "Valid", NOW);

      const empty = await callTool(env, "pinar.create_batch", { label: "   " }, MANAGE_TOKEN);
      assert.equal(empty.result.isError, true);
      assert.equal(empty.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const tooLong = await callTool(env, "pinar.create_batch", { label: "x".repeat(201) }, MANAGE_TOKEN);
      assert.equal(tooLong.result.isError, true);
      assert.equal(tooLong.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const missing = await callTool(env, "pinar.create_batch", {}, MANAGE_TOKEN);
      assert.equal(missing.result.isError, true);
      assert.match(missing.text, /Input validation error/);
      assert.match(missing.text, /'label'/);
      const extra = await callTool(env, "pinar.create_batch", { label: "Created", extra: 1 }, MANAGE_TOKEN);
      assert.equal(extra.result.isError, true);
      assert.equal(extra.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));

      const noId = await callTool(env, "pinar.rename_batch", { label: "Renamed" }, MANAGE_TOKEN);
      assert.equal(noId.result.isError, true);
      assert.match(noId.text, /Input validation error/);
      assert.match(noId.text, /'batchId'/);
      const malformed = await callTool(env, "pinar.rename_batch", { batchId: "../escapes", label: "Renamed" }, MANAGE_TOKEN);
      assert.equal(malformed.result.isError, true);
      assert.equal(malformed.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const unknown = await callTool(env, "pinar.rename_batch", { batchId: "batch_ghost", label: "Renamed" }, MANAGE_TOKEN);
      assert.equal(unknown.result.isError, true);
      assert.equal(unknown.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.batch.notFound" }));
      const extraRename = await callTool(env, "pinar.rename_batch", { batchId: "batch_val", label: "Renamed", finishedAt: "2026-01-01T00:00:00.000Z" }, MANAGE_TOKEN);
      assert.equal(extraRename.result.isError, true);
      assert.equal(extraRename.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));

      const count = db.query("SELECT COUNT(*) AS n FROM batches").get() as { n: number };
      assert.equal(count.n, 1);
      const row = db.query("SELECT label FROM batches WHERE id = ?").get("batch_val") as { label: string };
      assert.equal(row.label, "Valid");
    } finally {
      db.close();
    }
  });

  test("create_batch and rename_batch are gated to the account manage key and the batch owner", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO batches (id, user_id, label, started_at) VALUES (?, ?, ?, ?)")
        .run("batch_perm", "usr_mcp", "Permission", NOW);

      const readOnly = await callTool(env, "pinar.rename_batch", { batchId: "batch_perm", label: "Nope" }, TOKEN);
      assert.equal(readOnly.result.isError, true);
      assert.equal(readOnly.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const shareOnly = await callTool(env, "pinar.create_batch", { label: "Nope" }, SHARE_TOKEN);
      assert.equal(shareOnly.result.isError, true);
      assert.equal(shareOnly.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      const scoped = `pak_${"b".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'batch', ?, 'manage', ?, ?)",
      ).run("key_batch_scope", "usr_mcp", "Batch manage", await sha256(scoped), scoped.slice(0, 12), "batch_perm", LATER, NOW);
      const scopedDenied = await callTool(env, "pinar.rename_batch", { batchId: "batch_perm", label: "Nope" }, scoped);
      assert.equal(scopedDenied.result.isError, true);
      assert.equal(scopedDenied.text, JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));

      const other = `pak_${"e".repeat(43)}`;
      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
        .run("usr_mcp3", "mcp3@example.test", NOW, NOW);
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_mcp3", "usr_mcp3", "MCP manage 3", await sha256(other), other.slice(0, 12), LATER, NOW);
      const crossOwner = await callTool(env, "pinar.rename_batch", { batchId: "batch_perm", label: "Nope" }, other);
      assert.equal(crossOwner.result.isError, true);
      assert.equal(crossOwner.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.batch.notFound" }));

      const revoked = `pak_${"t".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_batch_revoked", "usr_mcp", "Revoked manage", await sha256(revoked), revoked.slice(0, 12), LATER, NOW);
      db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ?").run(NOW, "key_batch_revoked");
      const revokedResponse = await handleCloudApiRequest(request({
        id: 3,
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: { batchId: "batch_perm", label: "Nope" }, name: "pinar.rename_batch" },
      }, revoked), env);
      assert.equal(revokedResponse.status, 401);

      const rows = db.query("SELECT label FROM batches WHERE user_id = ?").all("usr_mcp") as { label: string }[];
      assert.deepEqual(rows, [{ label: "Permission" }]);
    } finally {
      db.close();
    }
  });

  test("protected projects and collections survive MCP deletion", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO projects (id, owner_id, name, icon, position, is_protected, created_at, updated_at) VALUES (?, ?, 'Personal', ?, 0, 1, ?, ?)")
        .run("project_prot", "usr_mcp", "personal", NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, parent_id, name, position, is_protected, created_at, updated_at) VALUES (?, ?, ?, NULL, 'Inbox', 0, 1, ?, ?)")
        .run("collection_prot", "project_prot", "usr_mcp", NOW, NOW);

      const projectDenied = await callTool(env, "pinar.delete_project", { projectId: "project_prot" }, MANAGE_TOKEN);
      assert.equal(projectDenied.result.isError, true);
      assert.equal(projectDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.project.notFound" }));
      assert.ok(db.query("SELECT * FROM projects WHERE id = ?").get("project_prot"));

      const collectionDenied = await callTool(env, "pinar.delete_collection", { collectionId: "collection_prot" }, MANAGE_TOKEN);
      assert.equal(collectionDenied.result.isError, true);
      assert.equal(collectionDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.collection.notFound" }));
      assert.ok(db.query("SELECT * FROM collections WHERE id = ?").get("collection_prot"));
    } finally {
      db.close();
    }
  });

  test("manage keys delete sessions with their pinned content and enforce ownership", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO pin_reviews (capture_id, pin_id, status, updated_at) VALUES (?, ?, 'open', ?)")
        .run("session_mcp", "pin_mcp", NOW);
      db.query("INSERT INTO pin_comments (id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at) VALUES (?, ?, ?, ?, ?, 'human', ?, ?)")
        .run("comment_del", "session_mcp", "pin_mcp", "usr_mcp", "Owner", "Note", NOW);
      db.query(
        "INSERT INTO agent_executions (id, idempotency_key, capture_id, agent, created_at, owner_id, payload_hash) VALUES (?, ?, ?, 'cursor', ?, ?, 'hash')",
      ).run("exec_del", "idemp_del", "session_mcp", NOW, "usr_mcp");

      const readDenied = await callTool(env, "pinar.delete_session", { sessionId: "session_mcp" }, TOKEN);
      assert.equal(readDenied.result.isError, true);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
        .run("usr_other", "other@example.test", NOW, NOW);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_other",
        "https://example.test/other",
        "Other",
        "session_other",
        "https://pinar.test/shots/session_other.png",
        JSON.stringify([{ id: "pin_other", comment: "Other" }]),
        NOW,
        "usr_other",
        "collection_target",
      );
      const foreign = await callTool(env, "pinar.delete_session", { sessionId: "session_other" }, MANAGE_TOKEN);
      assert.equal(foreign.result.isError, true);
      assert.equal(foreign.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      assert.ok(db.query("SELECT * FROM sessions WHERE id = ?").get("session_other"));

      const deleted = await callTool(env, "pinar.delete_session", { sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.deepEqual(JSON.parse(deleted.text), { ok: true, sessionId: "session_mcp" });
      assert.equal(db.query("SELECT * FROM sessions WHERE id = ?").get("session_mcp"), null);
      assert.equal(db.query("SELECT * FROM pin_reviews WHERE capture_id = ?").get("session_mcp"), null);
      assert.equal(db.query("SELECT * FROM pin_comments WHERE capture_id = ?").get("session_mcp"), null);
      assert.equal(db.query("SELECT * FROM agent_executions WHERE capture_id = ?").get("session_mcp"), null);
    } finally {
      db.close();
    }
  });

  test("manage keys delete only their own pin comments, validating pin and authorship", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_dc",
        "https://example.test/dc",
        "Del comment",
        "session_dc",
        "https://pinar.test/shots/session_dc.png",
        JSON.stringify([{ id: "pin_dc", comment: "Note" }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      db.query("INSERT INTO pin_comments (id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at) VALUES (?, ?, ?, ?, ?, 'agent', ?, ?)")
        .run("comment_mine", "session_dc", "pin_dc", "key_manage", "MCP manage", "Investigating", NOW);
      db.query("INSERT INTO pin_comments (id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at) VALUES (?, ?, ?, ?, ?, 'human', ?, ?)")
        .run("comment_human", "session_dc", "pin_dc", "usr_mcp", "Owner", "Human note", NOW);

      const readDenied = await callTool(env, "pinar.delete_pin_comment", { commentId: "comment_mine", pinId: "pin_dc", sessionId: "session_dc" }, TOKEN);
      assert.equal(readDenied.result.isError, true);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      const humanDenied = await callTool(env, "pinar.delete_pin_comment", { commentId: "comment_human", pinId: "pin_dc", sessionId: "session_dc" }, MANAGE_TOKEN);
      assert.equal(humanDenied.result.isError, true);
      assert.equal(humanDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.comment.notFound" }));
      assert.ok(db.query("SELECT * FROM pin_comments WHERE id = ?").get("comment_human"));

      const wrongPin = await callTool(env, "pinar.delete_pin_comment", { commentId: "comment_mine", pinId: "pin_wrong", sessionId: "session_dc" }, MANAGE_TOKEN);
      assert.equal(wrongPin.result.isError, true);
      assert.equal(wrongPin.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.comment.notFound" }));
      assert.ok(db.query("SELECT * FROM pin_comments WHERE id = ?").get("comment_mine"));

      const deleted = await callTool(env, "pinar.delete_pin_comment", { commentId: "comment_mine", pinId: "pin_dc", sessionId: "session_dc" }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.deepEqual(JSON.parse(deleted.text), { commentId: "comment_mine", ok: true });
      assert.equal(db.query("SELECT * FROM pin_comments WHERE id = ?").get("comment_mine"), null);
      assert.ok(db.query("SELECT * FROM pin_comments WHERE id = ?").get("comment_human"));
    } finally {
      db.close();
    }
  });

  test("manage keys drive pin review transitions as the agent actor", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_rev",
        "https://example.test/rev",
        "Review",
        "session_rev",
        "https://pinar.test/shots/session_rev.png",
        JSON.stringify([{ id: "pin_rev", comment: "Note" }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );

      const readDenied = await callTool(env, "pinar.conclude_pin", { pinId: "pin_rev", sessionId: "session_rev" }, TOKEN);
      assert.equal(readDenied.result.isError, true);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const shareDenied = await callTool(env, "pinar.reopen_pin", { pinId: "pin_rev", sessionId: "session_rev" }, SHARE_TOKEN);
      assert.equal(shareDenied.result.isError, true);
      assert.equal(shareDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      const concluded = await callTool(env, "pinar.conclude_pin", { pinId: "pin_rev", sessionId: "session_rev" }, MANAGE_TOKEN);
      assert.equal(concluded.result.isError, undefined);
      const concludedBody = JSON.parse(concluded.text) as { changed: boolean; review: { status: string } };
      assert.equal(concludedBody.changed, true);
      assert.equal(concludedBody.review.status, "accepted");
      const accepted = db.query("SELECT status FROM pin_reviews WHERE capture_id = ? AND pin_id = ?").get("session_rev", "pin_rev") as { status: string };
      assert.equal(accepted.status, "accepted");
      const event = db.query(
        "SELECT actor_type, actor_id, origin, from_status, to_status FROM pin_review_events WHERE capture_id = ? AND pin_id = ?",
      ).get("session_rev", "pin_rev") as Record<string, string>;
      assert.equal(event.actor_type, "agent");
      assert.equal(event.actor_id, "key_manage");
      assert.equal(event.origin, "agent_result");
      assert.equal(event.from_status, "open");
      assert.equal(event.to_status, "accepted");

      const twice = await callTool(env, "pinar.conclude_pin", { pinId: "pin_rev", sessionId: "session_rev" }, MANAGE_TOKEN);
      assert.equal(twice.result.isError, true);
      assert.equal(twice.text, JSON.stringify({ code: "CONFLICT", key: "errors.pin.invalidTransition" }));

      const reopened = await callTool(env, "pinar.reopen_pin", { pinId: "pin_rev", sessionId: "session_rev" }, MANAGE_TOKEN);
      assert.equal(reopened.result.isError, undefined);
      const reopenedBody = JSON.parse(reopened.text) as { changed: boolean; review: { status: string } };
      assert.equal(reopenedBody.changed, true);
      assert.equal(reopenedBody.review.status, "reopened");
      const reopenedRow = db.query("SELECT status FROM pin_reviews WHERE capture_id = ? AND pin_id = ?").get("session_rev", "pin_rev") as { status: string };
      assert.equal(reopenedRow.status, "reopened");

      const reopenedTwice = await callTool(env, "pinar.reopen_pin", { pinId: "pin_rev", sessionId: "session_rev" }, MANAGE_TOKEN);
      assert.equal(reopenedTwice.result.isError, true);
      assert.equal(reopenedTwice.text, JSON.stringify({ code: "CONFLICT", key: "errors.pin.invalidTransition" }));
    } finally {
      db.close();
    }
  });

  test("scoped keys are barred from organization mutations but may act on their own session", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_scope",
        "https://example.test/scope",
        "Scoped",
        "session_scope",
        "https://pinar.test/shots/session_scope.png",
        JSON.stringify([{ id: "pin_scope", comment: "Note" }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      const orgScoped = `pak_${"p".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'project', ?, 'manage', ?, ?)",
      ).run("key_org_scope", "usr_mcp", "Org manage", await sha256(orgScoped), orgScoped.slice(0, 12), "project_mcp", LATER, NOW);
      const sessionScoped = `pak_${"d".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'session', ?, 'manage', ?, ?)",
      ).run("key_session_scope", "usr_mcp", "Session manage", await sha256(sessionScoped), sessionScoped.slice(0, 12), "session_scope", LATER, NOW);

      const orgDenied = await callTool(env, "pinar.delete_project", { projectId: "project_mcp" }, orgScoped);
      assert.equal(orgDenied.result.isError, true);
      assert.equal(orgDenied.text, JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));
      assert.ok(db.query("SELECT * FROM projects WHERE id = ?").get("project_mcp"));

      const batchDenied = await callTool(env, "pinar.finish_batch", { batchId: "batch_del" }, orgScoped);
      assert.equal(batchDenied.result.isError, true);
      assert.equal(batchDenied.text, JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));

      const sessionDenied = await callTool(env, "pinar.delete_project", { projectId: "project_mcp" }, sessionScoped);
      assert.equal(sessionDenied.result.isError, true);
      assert.equal(sessionDenied.text, JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));

      const scoped = await callTool(env, "pinar.conclude_pin", { pinId: "pin_scope", sessionId: "session_scope" }, sessionScoped);
      assert.equal(scoped.result.isError, undefined);
      const status = db.query("SELECT status FROM pin_reviews WHERE capture_id = ? AND pin_id = ?").get("session_scope", "pin_scope") as { status: string };
      assert.equal(status.status, "accepted");
    } finally {
      db.close();
    }
  });

  test("a revoked key cannot invoke the new mutation tools", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const revokedToken = `pak_${"r".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_revoked", "usr_mcp", "Revoked manage", await sha256(revokedToken), revokedToken.slice(0, 12), LATER, NOW);
      db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ?").run(NOW, "key_revoked");

      const response = await handleCloudApiRequest(request({
        id: 1,
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: { projectId: "project_mcp" }, name: "pinar.delete_project" },
      }, revokedToken), env);
      assert.equal(response.status, 401);
      assert.ok(db.query("SELECT * FROM projects WHERE id = ?").get("project_mcp"));
    } finally {
      db.close();
    }
  });

  test("interleaved principals keep isolated views under fresh per-request gates", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const otherToken = `pak_${"q".repeat(43)}`;
      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)").run("usr_mcp2", "mcp2@example.test", NOW, NOW);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("project_mcp2", "usr_mcp2", "MCP project 2", NOW, NOW);
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'read', ?, ?)",
      ).run("key_mcp2", "usr_mcp2", "MCP read 2", await sha256(otherToken), otherToken.slice(0, 12), LATER, NOW);

      const projectNames = (result: Awaited<ReturnType<typeof callTool>>) =>
        JSON.parse(result.text).projects.map((project: { name: string }) => project.name);

      for (let round = 0; round < 3; round++) {
        const first = await callTool(env, "pinar.list_projects", {}, TOKEN);
        assert.equal(first.response.status, 200);
        assert.ok(projectNames(first).includes("MCP project"), `round ${round}: principal one must see its project`);
        assert.ok(!projectNames(first).includes("MCP project 2"), `round ${round}: principal one must not see principal two's project`);
        const second = await callTool(env, "pinar.list_projects", {}, otherToken);
        assert.equal(second.response.status, 200);
        assert.ok(projectNames(second).includes("MCP project 2"), `round ${round}: principal two must see its project`);
        assert.ok(!projectNames(second).includes("MCP project"), `round ${round}: principal two must not see principal one's project`);
      }

      const crossRead = await callTool(env, "pinar.get_session_markdown", { sessionId: "session_mcp" }, otherToken);
      assert.equal(crossRead.response.status, 200);
      assert.equal(crossRead.result.isError, true, "cross-principal reads must be denied on the request, not the session");
    } finally {
      db.close();
    }
  });

  test("create_session and update_session complete a metadata-only lifecycle with preserved immutables", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);

      const created = await callTool(env, "pinar.create_session", {
        collectionId: "collection_mcp",
        page: { description: "Agent note", title: "Agent session", url: "https://example.test/agent" },
      }, MANAGE_TOKEN);
      assert.equal(created.result.isError, undefined);
      const createdSession = JSON.parse(created.text).session as Record<string, unknown>;
      const sessionId = String(createdSession.id);
      assert.match(sessionId, /^[A-Za-z0-9_-]{12}$/);
      assert.equal(createdSession.includeScreenshot, false);
      assert.equal(createdSession.byteSize, 0);
      const createdPage = createdSession.page as Record<string, unknown>;
      assert.equal(createdPage.title, "Agent session");
      assert.equal(createdPage.description, "Agent note");
      assert.equal(createdPage.url, "https://example.test/agent");
      const createdRow = db.query("SELECT * FROM sessions WHERE id = ?").get(sessionId) as Record<string, unknown>;
      assert.equal(createdRow.byte_size, 0);
      assert.equal(createdRow.include_screenshot, 0);
      assert.equal(createdRow.shot_url, "");
      assert.equal(createdRow.user_id, "usr_mcp");
      assert.equal(createdRow.plan, "pro");
      assert.equal(createdRow.collection_id, "collection_mcp");
      assert.equal(createdRow.created_at, NOW);
      const createdCapture = JSON.parse(String(createdRow.pins_json)) as Record<string, unknown>;
      assert.equal((createdCapture.screenshot as Record<string, unknown>).missing, true);
      assert.equal((createdCapture.screenshot as Record<string, unknown>).url, null);
      assert.ok((createdCapture.warnings as string[]).includes("screenshot_missing"));
      assert.deepEqual((createdCapture.privacy as Record<string, unknown>).redacted, ["unevaluated"]);
      assert.equal((createdCapture.privacy as Record<string, unknown>).unevaluated, true);
      assert.ok(!String(createdRow.pins_json).includes("data:image"), "no screenshot evidence is fabricated");

      const defaulted = await callTool(env, "pinar.create_session", { page: { title: "Defaulted session", url: "https://example.test/default" } }, MANAGE_TOKEN);
      assert.equal(defaulted.result.isError, undefined, "an omitted collectionId still lands in the default destination");
      const defaultedId = String(JSON.parse(defaulted.text).session.id);
      const defaultedRow = db.query("SELECT c.name FROM sessions s JOIN collections c ON c.id = s.collection_id WHERE s.id = ?").get(defaultedId) as { name: string };
      assert.equal(defaultedRow.name, "Inbox", "the default destination is the owner's protected Inbox");

      const listed = await callTool(env, "pinar.list_sessions", { query: "Agent session" }, MANAGE_TOKEN);
      const listedPage = JSON.parse(listed.text) as { sessions: Array<Record<string, unknown>> };
      assert.ok(listedPage.sessions.some((item) => item.id === sessionId), "the new session is listed");

      const markdown = await callTool(env, "pinar.get_session_markdown", { sessionId }, MANAGE_TOKEN);
      assert.equal(markdown.result.isError, undefined);
      assert.match(markdown.text, /Agent session/);
      assert.doesNotMatch(markdown.text, /Screenshot:/, "no phantom screenshot URL as evidence");

      // The clock advances before the update: a mutation that restamps
      // created_at (or resets bytes/position/batch) must now fail.
      setCloudNowForTests(LATER2);
      const updated = await callTool(env, "pinar.update_session", {
        page: { title: "Agent session v2", url: "https://example.test/agent?token=secrettoken123" },
        reproduction: { steps: [{ at: NOW, kind: "navigate", url: "https://example.test/agent" }], version: 1 },
        sessionId,
      }, MANAGE_TOKEN);
      assert.equal(updated.result.isError, undefined);
      const updatedRow = db.query("SELECT * FROM sessions WHERE id = ?").get(sessionId) as Record<string, unknown>;
      assert.equal(updatedRow.title, "Agent session v2");
      assert.equal(decodeURIComponent(String(updatedRow.url)), "https://example.test/agent?token=[redacted]");
      assert.equal(updatedRow.created_at, NOW);
      assert.equal(updatedRow.byte_size, 0);
      assert.equal(updatedRow.include_screenshot, 0);
      assert.equal(updatedRow.shot_url, "");
      assert.equal(updatedRow.plan, "pro");
      const updatedCapture = JSON.parse(String(updatedRow.pins_json)) as Record<string, unknown>;
      assert.equal((updatedCapture.page as Record<string, unknown>).description, "Agent note");
      assert.deepEqual((updatedCapture.privacy as Record<string, unknown>).redacted, ["secret-query", "unevaluated"]);
      assert.equal((updatedCapture.privacy as Record<string, unknown>).unevaluated, true);
      assert.ok((updatedCapture.reproduction as Record<string, unknown>).steps, "the reproduction is persisted through shared validation");
      assert.ok(!String(updatedRow.pins_json).includes("secrettoken123"), "secret values are never stored");

      // A measured session (real screenshot, bytes, position != 0 and batch
      // membership) must keep every creation/owner/storage/screenshot/batch
      // invariant across the update.
      const measuredBatch = await callTool(env, "pinar.create_batch", { label: "Measured batch" }, MANAGE_TOKEN);
      assert.equal(measuredBatch.result.isError, undefined);
      const measuredBatchId = String(JSON.parse(measuredBatch.text).batch.id);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position, include_screenshot, batch_id) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 4321, ?, 3, 1, ?)",
      ).run(
        "session_meas",
        "https://example.test/measured",
        "Measured page",
        "shot_meas",
        "https://pinar.test/shots/meas.png",
        JSON.stringify({
          captureId: "session_meas",
          page: { title: "Measured page", url: "https://example.test/measured" },
          pins: [{ comment: "Measured note", number: 1, selector: "#submit" }],
          schemaVersion: 1,
          screenshot: { id: "shot_meas", mimeType: "image/png", missing: false, url: "https://pinar.test/shots/meas.png" },
          warnings: [],
        }),
        NOW,
        "usr_mcp",
        "collection_mcp",
        measuredBatchId,
      );
      const measuredUpdate = await callTool(env, "pinar.update_session", { page: { title: "Measured v2" }, sessionId: "session_meas" }, MANAGE_TOKEN);
      assert.equal(measuredUpdate.result.isError, undefined);
      const measuredRow = db.query("SELECT * FROM sessions WHERE id = ?").get("session_meas") as Record<string, unknown>;
      assert.equal(measuredRow.title, "Measured v2");
      assert.equal(measuredRow.created_at, NOW, "the clock has advanced; created_at is not restamped");
      assert.equal(measuredRow.byte_size, 4321, "stored bytes are not reset");
      assert.equal(measuredRow.position, 3, "position is not reset");
      assert.equal(measuredRow.batch_id, measuredBatchId, "batch membership survives the update");
      assert.equal(measuredRow.shot_url, "https://pinar.test/shots/meas.png");
      assert.equal(measuredRow.include_screenshot, 1);
      assert.equal(measuredRow.user_id, "usr_mcp");
      assert.equal(measuredRow.plan, "pro");

      const scopedToken = `pak_${"z".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'session', ?, 'manage', ?, ?)",
      ).run("key_session_update", "usr_mcp", "Session update", await sha256(scopedToken), scopedToken.slice(0, 12), sessionId, LATER, NOW);
      const scopedUpdate = await callTool(env, "pinar.update_session", { page: { title: "Scoped title" }, sessionId }, scopedToken);
      assert.equal(scopedUpdate.result.isError, undefined, "a session-scoped manage key may update its covered session like edit_pin_note");
      const scopedRow = db.query("SELECT title, created_at, byte_size FROM sessions WHERE id = ?").get(sessionId) as Record<string, unknown>;
      assert.equal(scopedRow.title, "Scoped title");
      assert.equal(scopedRow.created_at, NOW);
      assert.equal(scopedRow.byte_size, 0);

      const deleted = await callTool(env, "pinar.delete_session", { sessionId }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.equal(db.query("SELECT * FROM sessions WHERE id = ?").get(sessionId), null);
    } finally {
      db.close();
    }
  });

  test("update_session URL change merges the stored privacy report instead of discarding it", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 4321, ?, 0)",
      ).run(
        "session_priv",
        "https://example.test/private?keep=1",
        "Private measured",
        "session_priv",
        "https://pinar.test/shots/session_priv.png",
        JSON.stringify({
          captureId: "session_priv",
          page: { title: "Private measured", url: "https://example.test/private?keep=1" },
          pins: [{ comment: "Secret field", number: 1, selector: "#password" }],
          privacy: { redacted: ["password", "email"], unevaluated: false },
          schemaVersion: 1,
          screenshot: { id: "session_priv", mimeType: "image/png", missing: false, url: "https://pinar.test/shots/session_priv.png" },
          warnings: [],
        }),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      const storedPrivacy = () => {
        const row = db.query("SELECT pins_json, url FROM sessions WHERE id = ?").get("session_priv") as { pins_json: string; url: string };
        const capture = JSON.parse(row.pins_json) as Record<string, unknown>;
        return { privacy: capture.privacy as Record<string, unknown> | undefined, url: row.url };
      };
      const before = storedPrivacy();
      assert.deepEqual((before.privacy as Record<string, unknown>).redacted, ["password", "email"]);

      // A title-only update must keep the existing report untouched.
      const titleOnly = await callTool(env, "pinar.update_session", { page: { title: "Private v2" }, sessionId: "session_priv" }, MANAGE_TOKEN);
      assert.equal(titleOnly.result.isError, undefined);
      const afterTitleOnly = storedPrivacy();
      assert.deepEqual((afterTitleOnly.privacy as Record<string, unknown>).redacted, ["password", "email"], "an unchanged URL keeps the screenshot/pin redactions");
      assert.equal((afterTitleOnly.privacy as Record<string, unknown>).unevaluated, false);

      // A URL change joins the new URL's categories to the stored report; the
      // new URL is only sanitized, never inspected, so unevaluated stays true.
      const urlChange = await callTool(env, "pinar.update_session", { page: { url: "https://example.test/private?token=privtok999" }, sessionId: "session_priv" }, MANAGE_TOKEN);
      assert.equal(urlChange.result.isError, undefined);
      const afterUrl = storedPrivacy();
      assert.deepEqual([...(afterUrl.privacy as Record<string, unknown>).redacted].sort(), ["email", "password", "secret-query", "unevaluated"]);
      assert.equal((afterUrl.privacy as Record<string, unknown>).unevaluated, true);
      assert.equal(decodeURIComponent(afterUrl.url), "https://example.test/private?token=[redacted]");
      const privacyRow = db.query("SELECT pins_json FROM sessions WHERE id = ?").get("session_priv") as { pins_json: string };
      assert.ok(!privacyRow.pins_json.includes("privtok999"), "secret values are never stored");
    } finally {
      db.close();
    }
  });

  test("update_session description: explicit empty clears, absence preserves, hostile variants reject without writes", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);

      const created = await callTool(env, "pinar.create_session", {
        collectionId: "collection_mcp",
        page: { description: "Original description", title: "Description host", url: "https://example.test/desc" },
      }, MANAGE_TOKEN);
      assert.equal(created.result.isError, undefined);
      const sessionId = String(JSON.parse(created.text).session.id);

      const before = await callTool(env, "pinar.get_session_markdown", { sessionId }, MANAGE_TOKEN);
      assert.match(before.text, /Original description/);

      // An explicit "" clears the stored description (no silent no-op that
      // reads the clear as "no change").
      const cleared = await callTool(env, "pinar.update_session", { page: { description: "" }, sessionId }, MANAGE_TOKEN);
      assert.equal(cleared.result.isError, undefined, "an explicit empty description is a change, not a no-op");
      const clearedMarkdown = await callTool(env, "pinar.get_session_markdown", { sessionId }, MANAGE_TOKEN);
      assert.doesNotMatch(clearedMarkdown.text, /Original description/);
      const listed = await callTool(env, "pinar.list_sessions", { query: "Original description" }, MANAGE_TOKEN);
      assert.equal((JSON.parse(listed.text) as { sessions: unknown[] }).sessions.length, 0, "the cleared description is no longer searchable");

      // Absence leaves the description unchanged; a partial title-only update
      // preserves it.
      const restored = await callTool(env, "pinar.update_session", { page: { description: "Keep me", title: "Description host v2" }, sessionId }, MANAGE_TOKEN);
      assert.equal(restored.result.isError, undefined);
      const titleOnly = await callTool(env, "pinar.update_session", { page: { title: "Description host v3" }, sessionId }, MANAGE_TOKEN);
      assert.equal(titleOnly.result.isError, undefined);
      const preserved = await callTool(env, "pinar.get_session_markdown", { sessionId }, MANAGE_TOKEN);
      assert.match(preserved.text, /Keep me/);
      assert.equal((db.query("SELECT title FROM sessions WHERE id = ?").get(sessionId) as { title: string }).title, "Description host v3");

      // Hostile description variants are rejected without writes.
      const snapshot = () => {
        const row = db.query("SELECT pins_json, title FROM sessions WHERE id = ?").get(sessionId) as { pins_json: string; title: string };
        return { page: (JSON.parse(row.pins_json) as { page: unknown }).page, title: row.title };
      };
      const beforeHostile = snapshot();
      const nonString = await callTool(env, "pinar.update_session", { page: { description: 42, title: "x" }, sessionId }, MANAGE_TOKEN);
      assert.match(nonString.text, /Input validation error/, "the schema rejects a non-string description before the dispatcher");
      const control = await callTool(env, "pinar.update_session", { page: { description: "bad\u0000control", title: "x" }, sessionId }, MANAGE_TOKEN);
      assert.equal(control.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const oversized = await callTool(env, "pinar.update_session", { page: { description: "x".repeat(2001), title: "x" }, sessionId }, MANAGE_TOKEN);
      assert.match(oversized.text, /Input validation error/, "the schema rejects an oversized description before the dispatcher");
      const emptyPage = await callTool(env, "pinar.update_session", { page: {}, sessionId }, MANAGE_TOKEN);
      assert.equal(emptyPage.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      assert.deepEqual(snapshot(), beforeHostile, "no rejected input may write the session");
    } finally {
      db.close();
    }
  });

  test("create_session and update_session reject invalid inputs and empty changes without writes", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const count = () => (db.query("SELECT COUNT(*) AS count FROM sessions").get() as { count: number }).count;
      const baseline = count();
      const validPage = { title: "T", url: "https://example.test/x" };

      const badUrl = await callTool(env, "pinar.create_session", { page: { title: "T", url: "not a url" } }, MANAGE_TOKEN);
      assert.equal(badUrl.result.isError, true);
      assert.equal(badUrl.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const ftp = await callTool(env, "pinar.create_session", { page: { title: "T", url: "ftp://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(ftp.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const credentialed = await callTool(env, "pinar.create_session", { page: { title: "T", url: "https://user:pass@example.test/x" } }, MANAGE_TOKEN);
      assert.equal(credentialed.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const emptyTitle = await callTool(env, "pinar.create_session", { page: { title: "   ", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(emptyTitle.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const longTitle = await callTool(env, "pinar.create_session", { page: { title: "x".repeat(2001), url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.match(longTitle.text, /Input validation error/);
      assert.match(longTitle.text, /title/);
      const longDescription = await callTool(env, "pinar.create_session", { page: { ...validPage, description: "x".repeat(2001) } }, MANAGE_TOKEN);
      assert.match(longDescription.text, /Input validation error/);
      assert.match(longDescription.text, /description/);
      const callerId = await callTool(env, "pinar.create_session", { id: "caller_chosen_id", page: validPage }, MANAGE_TOKEN);
      assert.equal(callerId.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const extraPageField = await callTool(env, "pinar.create_session", { page: { shotId: "x", ...validPage } }, MANAGE_TOKEN);
      assert.equal(extraPageField.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const missingTitle = await callTool(env, "pinar.create_session", { page: { url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.match(missingTitle.text, /Input validation error/);
      assert.match(missingTitle.text, /title/);
      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
        .run("usr_mcp3", "mcp3@example.test", NOW, NOW);
      db.query("INSERT INTO batches (id, user_id, label, started_at, finished_at) VALUES (?, ?, ?, ?, NULL)")
        .run("batch_other", "usr_mcp3", "Other batch", NOW);
      const unknownBatch = await callTool(env, "pinar.create_session", { batchId: "missing_batch", page: validPage }, MANAGE_TOKEN);
      assert.equal(unknownBatch.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.batch.notFound" }));
      const foreignBatch = await callTool(env, "pinar.create_session", { batchId: "batch_other", page: validPage }, MANAGE_TOKEN);
      assert.equal(foreignBatch.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.batch.notFound" }), "another account's batch is not usable even though it exists");
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_mcp3", "usr_mcp3", "Project three", NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("collection_mcp3", "project_mcp3", "usr_mcp3", "Foreign collection", NOW, NOW);
      const unknownCollection = await callTool(env, "pinar.create_session", { collectionId: "nope_collection_id", page: validPage }, MANAGE_TOKEN);
      assert.equal(unknownCollection.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.collection.notFound" }));
      const foreignCollection = await callTool(env, "pinar.create_session", { collectionId: "collection_mcp3", page: validPage }, MANAGE_TOKEN);
      assert.equal(foreignCollection.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.collection.notFound" }), "a foreign collection rejects before any write instead of falling back");

      const emptyUpdate = await callTool(env, "pinar.update_session", { sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(emptyUpdate.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const emptyPageUpdate = await callTool(env, "pinar.update_session", { page: {}, sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(emptyPageUpdate.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const unknownSession = await callTool(env, "pinar.update_session", { page: { title: "Nope" }, sessionId: "nope_session_id" }, MANAGE_TOKEN);
      assert.equal(unknownSession.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      const stringReproduction = await callTool(env, "pinar.update_session", { reproduction: "nope", sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.match(stringReproduction.text, /Input validation error/);
      const badReproductionVersion = await callTool(env, "pinar.update_session", { reproduction: { steps: [{ at: NOW, kind: "navigate" }], version: 9 }, sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(badReproductionVersion.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const emptyReproduction = await callTool(env, "pinar.update_session", { reproduction: { steps: [], version: 1 }, sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(emptyReproduction.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const badUpdateUrl = await callTool(env, "pinar.update_session", { page: { url: "https://user:pass@example.test/x" }, sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(badUpdateUrl.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const extraUpdateArg = await callTool(env, "pinar.update_session", { batchId: "batch_other", sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(extraUpdateArg.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));

      assert.equal(count(), baseline, "no rejected input may write a session");
      assert.equal((db.query("SELECT COUNT(*) AS count FROM sessions WHERE collection_id = ?").get("collection_mcp") as { count: number }).count, 1, "the existing destination is unchanged");
      assert.equal((db.query("SELECT COUNT(*) AS count FROM collections WHERE owner_id = ? AND is_protected = 1").get("usr_mcp") as { count: number }).count, 0, "no silent Inbox fallback may be created");
      const mcpRow = db.query("SELECT title, url FROM sessions WHERE id = ?").get("session_mcp") as { title: string; url: string };
      assert.equal(mcpRow.title, "Private MCP page");
      assert.equal(mcpRow.url, "https://example.test/mcp");
    } finally {
      db.close();
    }
  });

  test("create_session and update_session reject an explicit empty destination or title without writes", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);

      const created = await callTool(env, "pinar.create_session", {
        collectionId: "collection_mcp",
        page: { description: "Original description", title: "Original title", url: "https://example.test/orig" },
      }, MANAGE_TOKEN);
      assert.equal(created.result.isError, undefined);
      const sessionId = String(JSON.parse(created.text).session.id);

      const state = () => JSON.stringify({
        sessions: db.query("SELECT * FROM sessions ORDER BY id").all(),
        batches: db.query("SELECT * FROM batches ORDER BY id").all(),
        reviews: db.query("SELECT * FROM pin_reviews ORDER BY capture_id, pin_id").all(),
        events: db.query("SELECT * FROM pin_review_events ORDER BY id").all(),
      });
      const pageOf = () => {
        const row = db.query("SELECT pins_json FROM sessions WHERE id = ?").get(sessionId) as { pins_json: string };
        return (JSON.parse(row.pins_json) as { page: Record<string, unknown> }).page;
      };

      // update_session: an explicit "" title rejects the whole update even
      // though a valid description is also present; nothing is written.
      const beforeUpdate = state();
      const emptyTitle = await callTool(env, "pinar.update_session", { page: { description: "Changed description", title: "" }, sessionId }, MANAGE_TOKEN);
      assert.equal(emptyTitle.result.isError, true);
      assert.equal(emptyTitle.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      assert.equal(state(), beforeUpdate, "the rejected update writes nothing");
      assert.deepEqual(pageOf(), { description: "Original description", title: "Original title", url: "https://example.test/orig" });

      // Controls: whitespace still rejects, null is a schema error, and the
      // rejected variants still write nothing.
      const blankTitle = await callTool(env, "pinar.update_session", { page: { description: "Changed via blank", title: "   " }, sessionId }, MANAGE_TOKEN);
      assert.equal(blankTitle.result.isError, true);
      assert.equal(blankTitle.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const nullTitle = await callTool(env, "pinar.update_session", { page: { description: "Changed via null", title: null }, sessionId }, MANAGE_TOKEN);
      assert.equal(nullTitle.result.isError, true);
      assert.match(nullTitle.text, /Input validation error/);
      assert.match(nullTitle.text, /title/);
      assert.equal(state(), beforeUpdate, "whitespace and null titles write nothing");

      // Controls: an omitted title still applies the description, and a
      // valid title still updates.
      const omittedTitle = await callTool(env, "pinar.update_session", { page: { description: "Only description" }, sessionId }, MANAGE_TOKEN);
      assert.equal(omittedTitle.result.isError, undefined, "an omitted title still applies the description");
      assert.equal(pageOf().description, "Only description");
      assert.equal(pageOf().title, "Original title");
      const validTitle = await callTool(env, "pinar.update_session", { page: { title: "New title" }, sessionId }, MANAGE_TOKEN);
      assert.equal(validTitle.result.isError, undefined, "a valid title still updates");
      assert.equal(pageOf().title, "New title");

      // create_session: explicit "" collectionId / batchId reject before any
      // write instead of falling back to the default destination.
      const beforeCreate = state();
      const emptyCollection = await callTool(env, "pinar.create_session", { collectionId: "", page: { title: "T empty collection", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(emptyCollection.result.isError, true);
      assert.equal(emptyCollection.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const emptyBatch = await callTool(env, "pinar.create_session", { batchId: "", page: { title: "T empty batch", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(emptyBatch.result.isError, true);
      assert.equal(emptyBatch.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const blankCollection = await callTool(env, "pinar.create_session", { collectionId: "   ", page: { title: "T blank collection", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(blankCollection.result.isError, true);
      assert.equal(blankCollection.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const nullCollection = await callTool(env, "pinar.create_session", { collectionId: null, page: { title: "T null collection", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(nullCollection.result.isError, true);
      assert.match(nullCollection.text, /Input validation error/);
      assert.match(nullCollection.text, /collectionId/);
      const nullBatch = await callTool(env, "pinar.create_session", { batchId: null, page: { title: "T null batch", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(nullBatch.result.isError, true);
      assert.match(nullBatch.text, /Input validation error/);
      assert.match(nullBatch.text, /batchId/);
      assert.equal(state(), beforeCreate, "no empty destination may create a session");

      // Control: only omitted destinations use the default collection and no
      // batch.
      const noDestination = await callTool(env, "pinar.create_session", { page: { title: "T omitted", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(noDestination.result.isError, undefined, "an omitted destination still uses the default");
      const noDestinationRow = db.query("SELECT collection_id, batch_id FROM sessions WHERE id = ?").get(String(JSON.parse(noDestination.text).session.id)) as { collection_id: string; batch_id: string | null };
      assert.ok(noDestinationRow.collection_id);
      assert.equal(noDestinationRow.batch_id, null);
      const collectionOnly = await callTool(env, "pinar.create_session", { collectionId: "collection_mcp", page: { title: "T omitted batch", url: "https://example.test/x" } }, MANAGE_TOKEN);
      assert.equal(collectionOnly.result.isError, undefined, "an omitted batch still creates the session without a batch");
      assert.equal((db.query("SELECT batch_id FROM sessions WHERE id = ?").get(String(JSON.parse(collectionOnly.text).session.id)) as { batch_id: string | null }).batch_id, null);
    } finally {
      db.close();
    }
  });

  test("create_session and update_session enforce the organization and session scopes", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_scope_two",
        "https://example.test/scope-two",
        "Scope two",
        "session_scope_two",
        "https://pinar.test/shots/session_scope_two.png",
        JSON.stringify([{ id: "pin_scope_two", comment: "Note" }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      const sessionGateToken = `pak_${"g".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'session', ?, 'manage', ?, ?)",
      ).run("key_session_gate", "usr_mcp", "Session gate", await sha256(sessionGateToken), sessionGateToken.slice(0, 12), "session_mcp", LATER, NOW);
      const foreignToken = `pak_${"f".repeat(43)}`;
      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
        .run("usr_mcp4", "mcp4@example.test", NOW, NOW);
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_foreign", "usr_mcp4", "Foreign manage", await sha256(foreignToken), foreignToken.slice(0, 12), LATER, NOW);

      const validPage = { title: "T", url: "https://example.test/x" };
      const readDenied = await callTool(env, "pinar.create_session", { page: validPage }, TOKEN);
      assert.equal(readDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const shareDenied = await callTool(env, "pinar.create_session", { page: validPage }, SHARE_TOKEN);
      assert.equal(shareDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const scopedCreate = await callTool(env, "pinar.create_session", { page: validPage }, sessionGateToken);
      assert.equal(scopedCreate.text, JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));

      const updateReadDenied = await callTool(env, "pinar.update_session", { page: { title: "Nope" }, sessionId: "session_mcp" }, TOKEN);
      assert.equal(updateReadDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const crossScoped = await callTool(env, "pinar.update_session", { page: { title: "Nope" }, sessionId: "session_scope_two" }, sessionGateToken);
      assert.equal(crossScoped.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      const foreignDenied = await callTool(env, "pinar.update_session", { page: { title: "Nope" }, sessionId: "session_mcp" }, foreignToken);
      assert.equal(foreignDenied.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }), "another account's key is scoped out by the owner lookup");

      assert.equal((db.query("SELECT COUNT(*) AS count FROM sessions").get() as { count: number }).count, 2, "denied calls must not write");
      assert.equal((db.query("SELECT title FROM sessions WHERE id = ?").get("session_mcp") as { title: string }).title, "Private MCP page");

      const scopedUpdate = await callTool(env, "pinar.update_session", { page: { title: "Scoped title" }, sessionId: "session_mcp" }, sessionGateToken);
      assert.equal(scopedUpdate.result.isError, undefined, "a session-scoped manage key may update its covered session");
      assert.equal((db.query("SELECT title FROM sessions WHERE id = ?").get("session_mcp") as { title: string }).title, "Scoped title");

      const revokedToken = `pak_${"w".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_revoked_session", "usr_mcp", "Revoked session", await sha256(revokedToken), revokedToken.slice(0, 12), LATER, NOW);
      db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ?").run(NOW, "key_revoked_session");
      const revokedResponse = await handleCloudApiRequest(request({
        id: 1,
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: { page: validPage }, name: "pinar.create_session" },
      }, revokedToken), env);
      assert.equal(revokedResponse.status, 401, "a revoked key is barred before dispatch");
      assert.equal((db.query("SELECT COUNT(*) AS count FROM sessions").get() as { count: number }).count, 2);
    } finally {
      db.close();
    }
  });

  test("MCP keys are pro-gated at the endpoint; the quota gate blocks create and zero-byte updates pass", async () => {
    const freeDb = migratedDatabase();
    const quotaDb = migratedDatabase();
    try {
      // A free account with an expired trial cannot reach the MCP endpoint at
      // all: resolveAgentActor requires the pro plan, and the trial
      // window only gates free-plan uploads. The blocked-trial branch is
      // therefore unreachable through MCP; this asserts the observed 401.
      const freeToken = `pak_${"t".repeat(43)}`;
      freeDb.query(
        "INSERT INTO users (id, email, plan, ever_paid, billing_status, cloud_trial_started_at, cloud_trial_ends_at, created_at, updated_at) "
          + "VALUES (?, ?, 'free', 0, 'active', ?, ?, ?, ?)",
      ).run("usr_trial", "trial@example.test", "2026-09-01T00:00:00.000Z", "2026-09-15T00:00:00.000Z", NOW, NOW);
      freeDb.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_trial", "usr_trial", "Trial manage", await sha256(freeToken), freeToken.slice(0, 12), LATER, NOW);
      const freeEnv: CloudEnv = { CLOUD_TRIAL_ENABLED: "true", DB: sqliteD1(freeDb), DEPLOYMENT_ENV: "production" };
      const denied = await handleCloudApiRequest(request({ id: 0, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }, freeToken), freeEnv);
      assert.equal(denied.status, 401, "a free account's agent key is barred from the MCP endpoint");
      assert.equal((freeDb.query("SELECT COUNT(*) AS count FROM sessions").get() as { count: number }).count, 0);

      // Pro account with an expired trial window: the trial never gates a
      // paid plan, so the write goes through and the quota is the real gate.
      const quotaToken = `pak_${"q".repeat(43)}`;
      quotaDb.query(
        "INSERT INTO users (id, email, plan, ever_paid, billing_status, cloud_trial_started_at, cloud_trial_ends_at, created_at, updated_at) "
          + "VALUES (?, ?, 'pro', 1, 'active', ?, ?, ?, ?)",
      ).run("usr_quota", "quota@example.test", "2026-09-01T00:00:00.000Z", "2026-09-15T00:00:00.000Z", NOW, NOW);
      quotaDb.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_quota", "usr_quota", "Quota project", NOW, NOW);
      quotaDb.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("collection_quota", "project_quota", "usr_quota", "Quota collection", NOW, NOW);
      quotaDb.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'pro', 1, ?, ?, 0)",
      ).run(
        "session_big",
        "https://example.test/big",
        "Big",
        "session_big",
        "https://pinar.test/shots/session_big.png",
        "[]",
        NOW,
        "usr_quota",
        PAID_STORAGE_BYTES + 1,
        "collection_quota",
      );
      quotaDb.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_quota", "usr_quota", "Quota manage", await sha256(quotaToken), quotaToken.slice(0, 12), LATER, NOW);
      const quotaEnv = envFor(quotaDb);

      const quotaDenied = await callTool(quotaEnv, "pinar.create_session", { page: { title: "T", url: "https://example.test/quota" } }, quotaToken);
      assert.equal(quotaDenied.text, JSON.stringify({ code: "FORBIDDEN", key: "errors.storage.quotaExceeded" }));
      assert.equal((quotaDb.query("SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?").get("usr_quota") as { count: number }).count, 1);

      const quotaUpdate = await callTool(quotaEnv, "pinar.update_session", { page: { title: "Big v2" }, sessionId: "session_big" }, quotaToken);
      assert.equal(quotaUpdate.result.isError, undefined, "a zero-byte metadata update does not consume storage");
      assert.equal((quotaDb.query("SELECT title FROM sessions WHERE id = ?").get("session_big") as { title: string }).title, "Big v2");
    } finally {
      freeDb.close();
      quotaDb.close();
    }
  });

  test("pin tools complete a note lifecycle from an agent-created session", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);

      // The lifecycle starts from an actual agent-created metadata session.
      const session = await callTool(env, "pinar.create_session", {
        collectionId: "collection_mcp",
        page: { title: "Pin host", url: "https://example.test/pins" },
      }, MANAGE_TOKEN);
      assert.equal(session.result.isError, undefined);
      const sessionId = String(JSON.parse(session.text).session.id);
      const before = db.query("SELECT position FROM sessions WHERE id = ?").get(sessionId) as { position: number };

      const first = await callTool(env, "pinar.create_pin", {
        comment: "First note",
        locator: { innerText: "Save" },
        sessionId,
      }, MANAGE_TOKEN);
      assert.equal(first.result.isError, undefined);
      const firstPin = (JSON.parse(first.text) as { pin: Record<string, unknown> }).pin;
      assert.match(String(firstPin.id), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "server-generated UUID");
      assert.equal(firstPin.number, 1);
      assert.equal(firstPin.comment, "First note");
      assert.equal((firstPin.location as Record<string, unknown>).confidence, "unresolved", "no measured geometry is claimed");
      assert.equal((firstPin.location as Record<string, unknown>).strategy, "none");
      assert.equal((firstPin.location as Record<string, unknown>).score, 0);
      assert.equal((firstPin.locator as Record<string, unknown>).innerText, "Save");
      assert.equal(firstPin.reviewStatus, "open");
      assert.ok(!first.text.includes("data:"));
      const firstId = String(firstPin.id);

      const second = await callTool(env, "pinar.create_pin", {
        comment: "Second note",
        locator: { cssSelector: "#save", domPath: "html > body > button" },
        sessionId,
      }, MANAGE_TOKEN);
      assert.equal(second.result.isError, undefined);
      const secondPin = (JSON.parse(second.text) as { pin: Record<string, unknown> }).pin;
      const secondId = String(secondPin.id);
      assert.notEqual(secondId, firstId, "ids are stable and unique");
      assert.equal(secondPin.number, 2);
      const storedCapture = JSON.parse(String((db.query("SELECT pins_json FROM sessions WHERE id = ?").get(sessionId) as { pins_json: string }).pins_json)) as { pins: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
      const storedPins = Array.isArray(storedCapture) ? storedCapture : storedCapture.pins;
      assert.equal(storedPins.find((pin) => pin.number === 1)?.color, "#0069A8", "the palette color at the number is assigned when it does not collide");

      const listed = await callTool(env, "pinar.list_pins", { sessionId }, TOKEN);
      assert.equal(listed.result.isError, undefined);
      const listedBody = JSON.parse(listed.text) as { limit: number; offset: number; pins: Array<Record<string, unknown>> };
      assert.equal(listedBody.pins.length, 2);
      assert.deepEqual(Object.keys(listedBody.pins[0]).sort(), ["comment", "id", "location", "locator", "number", "reviewStatus"]);
      assert.ok(!listed.text.includes("data:"));
      assert.equal(listedBody.pins[0].reviewStatus, "open");

      const paged = await callTool(env, "pinar.list_pins", { limit: 1, offset: 1, sessionId }, TOKEN);
      const pagedBody = JSON.parse(paged.text) as { pins: Array<Record<string, unknown>> };
      assert.equal(pagedBody.pins.length, 1);
      assert.equal(pagedBody.pins[0].id, secondId);

      const got = await callTool(env, "pinar.get_pin", { pinId: firstId, sessionId }, TOKEN);
      assert.equal(got.result.isError, undefined);
      const gotPin = (JSON.parse(got.text) as { pin: Record<string, unknown> }).pin;
      assert.equal(gotPin.id, firstId);
      assert.equal(gotPin.comment, "First note");

      // Conversation and review on pin one, plus an execution audit that
      // references it, then delete pin one: its current reviews, events and
      // comments go with it; the audit and the remaining pin survive.
      const comment = await callTool(env, "pinar.add_pin_comment", { body: "On the first note", pinId: firstId, sessionId }, MANAGE_TOKEN);
      assert.equal(comment.result.isError, undefined);
      const concluded = await callTool(env, "pinar.conclude_pin", { pinId: firstId, sessionId }, MANAGE_TOKEN);
      assert.equal((JSON.parse(concluded.text) as { changed: boolean }).changed, true);
      db.query(
        "INSERT INTO agent_executions (id, idempotency_key, capture_id, agent, created_at, owner_id, payload_hash) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run("exec_pins_1", "idem_pins_1", sessionId, "cursor", NOW, "usr_mcp", "hash_pins_1");
      db.query(
        "INSERT INTO agent_pin_results (id, execution_id, pin_id, status, summary, files_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run("res_pins_1", "exec_pins_1", firstId, "changed", "Fixed the note", "[]", NOW);

      const deleted = await callTool(env, "pinar.delete_pin", { pinId: firstId, sessionId }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.equal((db.query("SELECT COUNT(*) AS count FROM pin_reviews WHERE capture_id = ? AND pin_id = ?").get(sessionId, firstId) as { count: number }).count, 0);
      assert.equal((db.query("SELECT COUNT(*) AS count FROM pin_review_events WHERE capture_id = ? AND pin_id = ?").get(sessionId, firstId) as { count: number }).count, 0);
      assert.equal((db.query("SELECT COUNT(*) AS count FROM pin_comments WHERE capture_id = ? AND pin_id = ?").get(sessionId, firstId) as { count: number }).count, 0);
      assert.equal((db.query("SELECT COUNT(*) AS count FROM agent_pin_results WHERE pin_id = ?").get(firstId) as { count: number }).count, 1, "the execution audit is preserved");

      const afterDelete = await callTool(env, "pinar.list_pins", { sessionId }, TOKEN);
      const afterBody = JSON.parse(afterDelete.text) as { pins: Array<Record<string, unknown>> };
      assert.equal(afterBody.pins.length, 1);
      assert.equal(afterBody.pins[0].id, secondId);
      assert.equal(afterBody.pins[0].number, 2, "remaining numbers are preserved, not renumbered");
      const row = db.query("SELECT * FROM sessions WHERE id = ?").get(sessionId) as Record<string, unknown>;
      assert.equal(row.pin_count, 1);
      assert.ok(!String(row.pins_json).includes("First note"));
      assert.ok(!String(row.pins_json).includes(firstId));
      assert.equal(row.user_id, "usr_mcp");
      assert.equal(row.plan, "pro");
      assert.equal(row.byte_size, 0);
      assert.equal(row.collection_id, "collection_mcp");
      assert.equal(row.created_at, NOW);
      assert.equal(row.position, before.position);

      const goneRead = await callTool(env, "pinar.get_pin", { pinId: firstId, sessionId }, TOKEN);
      assert.equal(goneRead.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.pin.notFound" }));
      const goneNote = await callTool(env, "pinar.edit_pin_note", { comment: "Late note", pinId: firstId, sessionId }, MANAGE_TOKEN);
      assert.equal(goneNote.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.pin.notFound" }));
      const goneComment = await callTool(env, "pinar.add_pin_comment", { body: "Late comment", pinId: firstId, sessionId }, MANAGE_TOKEN);
      assert.equal(goneComment.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.pin.notFound" }));

      const markdown = await callTool(env, "pinar.get_session_markdown", { sessionId }, MANAGE_TOKEN);
      assert.equal(markdown.result.isError, undefined);
      assert.match(markdown.text, /Second note/);
      assert.doesNotMatch(markdown.text, /First note/, "the deleted pin does not reappear in the live pin blocks");
      assert.match(markdown.text, /## Agent results/, "the execution audit still renders");
      assert.doesNotMatch(markdown.text, /Screenshot:/, "the honest absence is preserved after deletion");
    } finally {
      db.close();
    }
  });

  test("legacy captureId:pN pin ids work across every pin operation", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_legacy",
        "https://example.test/legacy",
        "Legacy",
        "session_legacy",
        "https://pinar.test/shots/session_legacy.png",
        JSON.stringify([{ comment: "Legacy note", number: 1 }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );

      const listed = await callTool(env, "pinar.list_pins", { sessionId: "session_legacy" }, TOKEN);
      const listedBody = JSON.parse(listed.text) as { pins: Array<Record<string, unknown>> };
      assert.equal(listedBody.pins[0].id, "session_legacy:p1", "the shared parser's legacy id is the pin identity");

      const note = await callTool(env, "pinar.edit_pin_note", { comment: "Edited legacy note", pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal(note.result.isError, undefined);

      const added = await callTool(env, "pinar.add_pin_comment", { body: "Legacy comment", pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal(added.result.isError, undefined);
      const commentId = String((JSON.parse(added.text) as { comment: { id: string } }).comment.id);
      const listedComments = await callTool(env, "pinar.list_pin_comments", { pinId: "session_legacy:p1", sessionId: "session_legacy" }, TOKEN);
      assert.equal((JSON.parse(listedComments.text) as { comments: unknown[] }).comments.length, 1);
      const editedComment = await callTool(env, "pinar.edit_pin_comment", { body: "Legacy comment v2", commentId, pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal(editedComment.result.isError, undefined);
      const deletedComment = await callTool(env, "pinar.delete_pin_comment", { commentId, pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal(deletedComment.result.isError, undefined);

      const concluded = await callTool(env, "pinar.conclude_pin", { pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal((JSON.parse(concluded.text) as { changed: boolean }).changed, true);
      const reopened = await callTool(env, "pinar.reopen_pin", { pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal((JSON.parse(reopened.text) as { changed: boolean }).changed, true);

      const got = await callTool(env, "pinar.get_pin", { pinId: "session_legacy:p1", sessionId: "session_legacy" }, TOKEN);
      const gotBody = JSON.parse(got.text) as { pin: Record<string, unknown> };
      assert.equal(gotBody.pin.id, "session_legacy:p1");
      assert.equal(gotBody.pin.reviewStatus, "reopened");

      const deletedPin = await callTool(env, "pinar.delete_pin", { pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal(deletedPin.result.isError, undefined);
      assert.equal((db.query("SELECT COUNT(*) AS count FROM pin_reviews WHERE capture_id = ? AND pin_id = ?").get("session_legacy", "session_legacy:p1") as { count: number }).count, 0);
      const afterDelete = await callTool(env, "pinar.list_pins", { sessionId: "session_legacy" }, TOKEN);
      assert.equal((JSON.parse(afterDelete.text) as { pins: unknown[] }).pins.length, 0);

      // Color: when the palette color at the next number is already used by
      // another pin, the new pin omits the color rather than duplicating the
      // extension palette.
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 2, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_colors",
        "https://example.test/colors",
        "Colors",
        "session_colors",
        "https://pinar.test/shots/session_colors.png",
        JSON.stringify([{ comment: "a", number: 1 }, { comment: "b", number: 2, color: "#0F766E" }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      const colorPin = await callTool(env, "pinar.create_pin", { comment: "Collision note", sessionId: "session_colors" }, MANAGE_TOKEN);
      assert.equal(colorPin.result.isError, undefined);
      assert.equal((JSON.parse(colorPin.text) as { pin: Record<string, unknown> }).pin.number, 3);
      const colorRow = db.query("SELECT pins_json FROM sessions WHERE id = ?").get("session_colors") as { pins_json: string };
      const colorCapture = JSON.parse(colorRow.pins_json) as { pins: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
      const colorPins = Array.isArray(colorCapture) ? colorCapture : colorCapture.pins;
      assert.equal(colorPins.find((pin) => pin.number === 3)?.color, undefined, "the colliding palette color is omitted, not duplicated");

      // Membership is still enforced for the legacy form: a syntactically valid
      // id from another capture is rejected, and malformed numbers are not
      // parsed permissively. Session-scoped resources stay strict.
      const foreign = await callTool(env, "pinar.get_pin", { pinId: "other_capture_id:p1", sessionId: "session_legacy" }, TOKEN);
      assert.equal(foreign.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.pin.notFound" }));
      const badNumber = await callTool(env, "pinar.conclude_pin", { pinId: "session_legacy:p1x", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal(badNumber.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const longNumber = await callTool(env, "pinar.get_pin", { pinId: "session_legacy:p1234567", sessionId: "session_legacy" }, TOKEN);
      assert.equal(longNumber.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const strictComment = await callTool(env, "pinar.edit_pin_comment", { body: "x", commentId: `${commentId}:p1`, pinId: "session_legacy:p1", sessionId: "session_legacy" }, MANAGE_TOKEN);
      assert.equal(strictComment.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
    } finally {
      db.close();
    }
  });

  test("pin tools enforce read/manage gates, scoped keys and ownership", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
        .run("usr_pins3", "pins3@example.test", NOW, NOW);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_pins3", "usr_pins3", "Pins project three", NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("collection_pins3", "project_pins3", "usr_pins3", "Pins collection three", NOW, NOW);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_pins3",
        "https://example.test/pins3",
        "Foreign pins",
        "session_pins3",
        "https://pinar.test/shots/session_pins3.png",
        JSON.stringify([{ comment: "foreign note", number: 1 }]),
        NOW,
        "usr_pins3",
        "collection_pins3",
      );

      // Reads need read permission: share keys are barred, reads are scoped to
      // the owner.
      const shareRead = await callTool(env, "pinar.list_pins", { sessionId: "session_mcp" }, SHARE_TOKEN);
      assert.equal(shareRead.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const readOk = await callTool(env, "pinar.list_pins", { sessionId: "session_mcp" }, TOKEN);
      assert.equal(readOk.result.isError, undefined);
      const foreignRead = await callTool(env, "pinar.get_pin", { pinId: "session_pins3:p1", sessionId: "session_pins3" }, TOKEN);
      assert.equal(foreignRead.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));

      // Mutations need manage: a read key is barred, a foreign owner's session
      // is not writable, and nothing is written.
      const readCreate = await callTool(env, "pinar.create_pin", { comment: "x", sessionId: "session_mcp" }, TOKEN);
      assert.equal(readCreate.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const foreignCreate = await callTool(env, "pinar.create_pin", { comment: "x", sessionId: "session_pins3" }, MANAGE_TOKEN);
      assert.equal(foreignCreate.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      const foreignDelete = await callTool(env, "pinar.delete_pin", { pinId: "session_pins3:p1", sessionId: "session_pins3" }, MANAGE_TOKEN);
      assert.equal(foreignDelete.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      assert.equal((db.query("SELECT pin_count FROM sessions WHERE id = ?").get("session_pins3") as { pin_count: number }).pin_count, 1);

      // A session-scoped manage key acts on its covered session only,
      // consistent with the existing edit_pin_note semantics.
      const scopedToken = `pak_${"z".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'session', ?, 'manage', ?, ?)",
      ).run("key_pins_scope", "usr_mcp", "Pins scoped", await sha256(scopedToken), scopedToken.slice(0, 12), "session_mcp", LATER, NOW);
      const scopedCreate = await callTool(env, "pinar.create_pin", { comment: "Scoped note", sessionId: "session_mcp" }, scopedToken);
      assert.equal(scopedCreate.result.isError, undefined);
      const scopedPinId = String((JSON.parse(scopedCreate.text) as { pin: Record<string, unknown> }).pin.id);
      const scopedElsewhere = await callTool(env, "pinar.delete_pin", { pinId: "session_mcp:p1", sessionId: "session_pins3" }, scopedToken);
      assert.equal(scopedElsewhere.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      const scopedDelete = await callTool(env, "pinar.delete_pin", { pinId: scopedPinId, sessionId: "session_mcp" }, scopedToken);
      assert.equal(scopedDelete.result.isError, undefined);

      // A revoked key stops before the tool dispatch.
      const revokedToken = `pak_${"r".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_pins_revoked", "usr_mcp", "Pins revoked", await sha256(revokedToken), revokedToken.slice(0, 12), LATER, NOW);
      db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ?").run(NOW, "key_pins_revoked");
      const revoked = await handleCloudApiRequest(request({
        id: 1,
        jsonrpc: "2.0",
        method: "tools/call",
        params: { arguments: { comment: "x", sessionId: "session_mcp" }, name: "pinar.create_pin" },
      }, revokedToken), env);
      assert.equal(revoked.status, 401);
    } finally {
      db.close();
    }
  });

  test("create_pin rejects unknown and hostile inputs without writes", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const reviewCount = () => (db.query("SELECT COUNT(*) AS count FROM pin_reviews WHERE capture_id = ?").get("session_mcp") as { count: number }).count;
      const baseline = reviewCount();

      const extra = await callTool(env, "pinar.create_pin", { comment: "x", pinId: "caller-pick", sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(extra.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const geometry = await callTool(env, "pinar.create_pin", { comment: "x", geometry: { box: { x: 0, y: 0, height: 1, width: 1 } }, sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(geometry.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const screenshot = await callTool(env, "pinar.create_pin", { comment: "x", screenshot: "data:image/png;base64,AAAA", sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(screenshot.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const locatorExtra = await callTool(env, "pinar.create_pin", { comment: "x", locator: { innerText: "x", x: 1 }, sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(locatorExtra.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const locatorType = await callTool(env, "pinar.create_pin", { comment: "x", locator: "innerText", sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.match(locatorType.text, /Input validation error/, "the schema rejects a non-object locator before the dispatcher");
      const longLocator = await callTool(env, "pinar.create_pin", { comment: "x", locator: { cssSelector: "x".repeat(257) }, sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(longLocator.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const emptyComment = await callTool(env, "pinar.create_pin", { comment: "   ", sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(emptyComment.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const longComment = await callTool(env, "pinar.create_pin", { comment: "x".repeat(2001), sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.equal(longComment.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const missingComment = await callTool(env, "pinar.create_pin", { sessionId: "session_mcp" }, MANAGE_TOKEN);
      assert.match(missingComment.text, /Input validation error.*comment/, "the schema requires the comment before the dispatcher runs");
      const missingSession = await callTool(env, "pinar.create_pin", { comment: "x", sessionId: "missing_session_id" }, MANAGE_TOKEN);
      assert.equal(missingSession.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      const legacySession = await callTool(env, "pinar.create_pin", { comment: "x", sessionId: "session_mcp:p1" }, MANAGE_TOKEN);
      assert.equal(legacySession.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));

      assert.equal(reviewCount(), baseline, "no rejected input may write a pin");
      assert.equal((db.query("SELECT pin_count FROM sessions WHERE id = ?").get("session_mcp") as { pin_count: number }).pin_count, 1);
    } finally {
      db.close();
    }
  });

  test("create_pin is a zero-byte write: an over-quota session still accepts note pins", async () => {
    const db = migratedDatabase();
    try {
      const token = `pak_${"k".repeat(43)}`;
      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
        .run("usr_pins_q", "pinsq@example.test", NOW, NOW);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_pins_q", "usr_pins_q", "Pins quota project", NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("collection_pins_q", "project_pins_q", "usr_pins_q", "Pins quota collection", NOW, NOW);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'pro', 1, ?, ?, 0)",
      ).run(
        "session_pins_q",
        "https://example.test/pinsq",
        "Pins quota",
        "session_pins_q",
        "https://pinar.test/shots/session_pins_q.png",
        "[]",
        NOW,
        "usr_pins_q",
        PAID_STORAGE_BYTES + 1,
        "collection_pins_q",
      );
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'account', NULL, 'manage', ?, ?)",
      ).run("key_pins_q", "usr_pins_q", "Pins quota manage", await sha256(token), token.slice(0, 12), LATER, NOW);
      const env = envFor(db);

      const created = await callTool(env, "pinar.create_pin", { comment: "Over-quota note", sessionId: "session_pins_q" }, token);
      assert.equal(created.result.isError, undefined, "a note pin stores zero image bytes and does not consume quota");
      assert.equal((db.query("SELECT byte_size FROM sessions WHERE id = ?").get("session_pins_q") as { byte_size: number }).byte_size, PAID_STORAGE_BYTES + 1, "the session's stored bytes are unchanged");
      const listed = await callTool(env, "pinar.list_pins", { sessionId: "session_pins_q" }, token);
      assert.equal((JSON.parse(listed.text) as { pins: unknown[] }).pins.length, 1);
    } finally {
      db.close();
    }
  });

  test("delete_pin writes only the pins, so a move that lands after its read keeps the collection and the batch claim", async () => {
    const db = migratedDatabase();
    try {
      const seeded = await seedMcpWorkspace(db);
      db.query("INSERT INTO batches (id, user_id, label, started_at, filing_collection_id) VALUES (?, ?, 'Batch', ?, ?)")
        .run("batch_race", "usr_mcp", NOW, "collection_mcp");
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position, batch_id) "
          + "VALUES (?, ?, ?, ?, ?, 2, ?, ?, ?, 'pro', 1, 1, ?, 0, ?)",
      ).run(
        "session_race",
        "https://example.test/race",
        "Race",
        "session_race",
        "https://pinar.test/shots/session_race.png",
        JSON.stringify([{ comment: "first", number: 1 }, { comment: "second", number: 2 }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
        "batch_race",
      );
      // A move, as moveSession writes it (the session and the batch claim),
      // lands right after delete_pin read the session.
      let moved = false;
      const env: CloudEnv = {
        ...seeded,
        DB: sqliteD1(db, undefined, (sql, row) => {
          if (moved || row?.id !== "session_race" || !sql.startsWith("SELECT * FROM sessions WHERE id = ?")) return;
          moved = true;
          db.query("UPDATE sessions SET collection_id = ?, position = 7, filed_by = NULL WHERE id = ?").run("collection_target", "session_race");
          db.query("UPDATE batches SET filing_collection_id = ? WHERE id = ?").run("collection_target", "batch_race");
        }),
      };

      const deleted = await callTool(env, "pinar.delete_pin", { pinId: "session_race:p1", sessionId: "session_race" }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.ok(moved, "the move landed between the read and the write");
      const row = db.query("SELECT collection_id, position, pin_count, pins_json FROM sessions WHERE id = ?").get("session_race") as Record<string, unknown>;
      assert.equal(row.collection_id, "collection_target", "the move survives the pin deletion");
      assert.equal(row.position, 7);
      assert.equal(row.pin_count, 1);
      assert.ok(!String(row.pins_json).includes("first"));
      const claim = db.query("SELECT filing_collection_id FROM batches WHERE id = ?").get("batch_race") as { filing_collection_id: string };
      assert.equal(claim.filing_collection_id, row.collection_id, "the batch claim still matches the session");
    } finally {
      db.close();
    }
  });

  test("delete_pin never brings back a session deleted after its read", async () => {
    const db = migratedDatabase();
    try {
      const seeded = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_gone",
        "https://example.test/gone",
        "Gone",
        "session_gone",
        "https://pinar.test/shots/session_gone.png",
        JSON.stringify([{ comment: "only", number: 1 }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      let removed = false;
      const env: CloudEnv = {
        ...seeded,
        DB: sqliteD1(db, undefined, (sql, row) => {
          if (removed || row?.id !== "session_gone" || !sql.startsWith("SELECT * FROM sessions WHERE id = ?")) return;
          removed = true;
          db.query("DELETE FROM sessions WHERE id = ?").run("session_gone");
        }),
      };

      await callTool(env, "pinar.delete_pin", { pinId: "session_gone:p1", sessionId: "session_gone" }, MANAGE_TOKEN);
      assert.ok(removed);
      assert.equal(db.query("SELECT id FROM sessions WHERE id = ?").get("session_gone"), null);
    } finally {
      db.close();
    }
  });

  test("list_pins, get_pin and delete_pin reject unknown arguments without writes", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 2, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_pinargs",
        "https://example.test/pinargs",
        "Pin args",
        "session_pinargs",
        "https://pinar.test/shots/session_pinargs.png",
        JSON.stringify([{ comment: "first", number: 1 }, { comment: "second", number: 2 }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      const state = () => JSON.stringify({
        row: db.query("SELECT * FROM sessions WHERE id = ?").get("session_pinargs"),
        reviews: db.query("SELECT * FROM pin_reviews WHERE capture_id = ? ORDER BY capture_id, pin_id").all("session_pinargs"),
        events: db.query("SELECT * FROM pin_review_events WHERE capture_id = ? ORDER BY id").all("session_pinargs"),
        comments: db.query("SELECT * FROM pin_comments WHERE capture_id = ? ORDER BY id").all("session_pinargs"),
      });
      const baseline = state();

      const listSnapshot = await callTool(env, "pinar.list_pins", { sessionId: "session_pinargs", snapshot: true }, TOKEN);
      assert.equal(listSnapshot.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const listForce = await callTool(env, "pinar.list_pins", { force: true, sessionId: "session_pinargs" }, TOKEN);
      assert.equal(listForce.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const getSnapshot = await callTool(env, "pinar.get_pin", { includeSnapshot: true, pinId: "session_pinargs:p1", sessionId: "session_pinargs" }, TOKEN);
      assert.equal(getSnapshot.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const getGeometry = await callTool(env, "pinar.get_pin", { box: { x: 0, y: 0 }, pinId: "session_pinargs:p1", sessionId: "session_pinargs" }, TOKEN);
      assert.equal(getGeometry.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      const deleteForce = await callTool(env, "pinar.delete_pin", { force: true, pinId: "session_pinargs:p1", sessionId: "session_pinargs" }, MANAGE_TOKEN);
      assert.equal(deleteForce.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }), "an unsupported force flag is rejected, not honored");
      const deleteHard = await callTool(env, "pinar.delete_pin", { hard: "now", pinId: "session_pinargs:p1", sessionId: "session_pinargs" }, MANAGE_TOKEN);
      assert.equal(deleteHard.text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));

      assert.equal(state(), baseline, "no unknown argument may write anything");
      assert.equal((db.query("SELECT pin_count FROM sessions WHERE id = ?").get("session_pinargs") as { pin_count: number }).pin_count, 2, "force:true did not delete the pin");

      // The narrow allow-lists keep the declared argument shapes working.
      const listed = await callTool(env, "pinar.list_pins", { limit: 1, offset: 1, sessionId: "session_pinargs" }, TOKEN);
      assert.equal(listed.result.isError, undefined);
      assert.equal((JSON.parse(listed.text) as { pins: unknown[] }).pins.length, 1);
      const got = await callTool(env, "pinar.get_pin", { pinId: "session_pinargs:p1", sessionId: "session_pinargs" }, TOKEN);
      assert.equal(got.result.isError, undefined);
      const deleted = await callTool(env, "pinar.delete_pin", { pinId: "session_pinargs:p1", sessionId: "session_pinargs" }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.equal((db.query("SELECT pin_count FROM sessions WHERE id = ?").get("session_pinargs") as { pin_count: number }).pin_count, 1);
      const remaining = JSON.parse(String((db.query("SELECT pins_json FROM sessions WHERE id = ?").get("session_pinargs") as { pins_json: string }).pins_json)) as { pins?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
      const remainingPins = Array.isArray(remaining) ? remaining : remaining.pins ?? [];
      assert.equal(remainingPins.length, 1);
      assert.equal(remainingPins[0].number, 2, "the surviving pin keeps its number");
    } finally {
      db.close();
    }
  });

  test("permission gates run before the unknown-argument allow-lists on the pin tools", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query(
        "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position) "
          + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0)",
      ).run(
        "session_gate_other",
        "https://example.test/gate-other",
        "Gate other",
        "session_gate_other",
        "https://pinar.test/shots/session_gate_other.png",
        JSON.stringify([{ comment: "gated note", number: 1 }]),
        NOW,
        "usr_mcp",
        "collection_mcp",
      );
      const scopedToken = `pak_${"e".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'session', ?, 'manage', ?, ?)",
      ).run("key_gate_scope", "usr_mcp", "Gate scoped", await sha256(scopedToken), scopedToken.slice(0, 12), "session_mcp", LATER, NOW);

      const state = () => JSON.stringify({
        mcp: db.query("SELECT * FROM sessions WHERE id = ?").get("session_mcp"),
        other: db.query("SELECT * FROM sessions WHERE id = ?").get("session_gate_other"),
        reviews: db.query("SELECT * FROM pin_reviews ORDER BY capture_id, pin_id").all(),
        events: db.query("SELECT * FROM pin_review_events ORDER BY id").all(),
        comments: db.query("SELECT * FROM pin_comments ORDER BY id").all(),
      });
      const baseline = state();

      // delete_pin: the manage gate fires before the allow-list rejects the
      // unknown force flag, for read and share keys alike.
      const readDelete = await callTool(env, "pinar.delete_pin", { force: true, pinId: "session_mcp:p1", sessionId: "session_mcp" }, TOKEN);
      assert.equal(readDelete.result.isError, true);
      assert.equal(readDelete.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
      const shareDelete = await callTool(env, "pinar.delete_pin", { force: true, pinId: "session_mcp:p1", sessionId: "session_mcp" }, SHARE_TOKEN);
      assert.equal(shareDelete.result.isError, true);
      assert.equal(shareDelete.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));

      // A session-scoped key outside its coverage gets the gate's
      // "Resource not found" before the allow-list sees the extra arguments.
      const scopedList = await callTool(env, "pinar.list_pins", { sessionId: "session_gate_other", snapshot: true }, scopedToken);
      assert.equal(scopedList.result.isError, true);
      assert.equal(scopedList.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
      const scopedGet = await callTool(env, "pinar.get_pin", { box: { x: 0, y: 0 }, pinId: "session_gate_other:p1", sessionId: "session_gate_other" }, scopedToken);
      assert.equal(scopedGet.result.isError, true);
      assert.equal(scopedGet.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));

      assert.equal(state(), baseline, "no gated request may write anything");
      assert.equal((db.query("SELECT pin_count FROM sessions WHERE id = ?").get("session_mcp") as { pin_count: number }).pin_count, 1, "force:true did not delete the pin");

      // The gates stay first with valid arguments: the scoped key still reads
      // its covered session, and reads of the uncovered session fail the
      // same scope gate.
      const scopedRead = await callTool(env, "pinar.list_pins", { sessionId: "session_mcp" }, scopedToken);
      assert.equal(scopedRead.result.isError, undefined, "the scoped key still acts on its covered session");
      const scopedElsewhere = await callTool(env, "pinar.get_pin", { pinId: "session_gate_other:p1", sessionId: "session_gate_other" }, scopedToken);
      assert.equal(scopedElsewhere.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }), "valid arguments still hit the scope gate");
    } finally {
      db.close();
    }
  });

  test("delete_pin rolls back the whole batch on an injected D1 fault and stays healthy after", async () => {
    const db = migratedDatabase();
    try {
      await seedMcpWorkspace(db);
      let failWhen: ((sql: string) => boolean) | null = null;
      const env: CloudEnv = { DB: sqliteD1(db, (sql) => (failWhen ? failWhen(sql) : false)), DEPLOYMENT_ENV: "production" };

      const session = await callTool(env, "pinar.create_session", {
        collectionId: "collection_mcp",
        page: { title: "Atomic pins", url: "https://example.test/atomic" },
      }, MANAGE_TOKEN);
      assert.equal(session.result.isError, undefined);
      const sessionId = String(JSON.parse(session.text).session.id);
      const doomed = await callTool(env, "pinar.create_pin", { comment: "to delete", sessionId }, MANAGE_TOKEN);
      assert.equal(doomed.result.isError, undefined);
      const doomedId = String((JSON.parse(doomed.text) as { pin: { id: string } }).pin.id);
      const keeper = await callTool(env, "pinar.create_pin", { comment: "to keep", sessionId }, MANAGE_TOKEN);
      assert.equal(keeper.result.isError, undefined);
      const keeperId = String((JSON.parse(keeper.text) as { pin: { id: string } }).pin.id);
      const doomedComment = await callTool(env, "pinar.add_pin_comment", { body: "on doomed", pinId: doomedId, sessionId }, MANAGE_TOKEN);
      assert.equal(doomedComment.result.isError, undefined);
      const keeperComment = await callTool(env, "pinar.add_pin_comment", { body: "on keeper", pinId: keeperId, sessionId }, MANAGE_TOKEN);
      assert.equal(keeperComment.result.isError, undefined);
      const concluded = await callTool(env, "pinar.conclude_pin", { pinId: doomedId, sessionId }, MANAGE_TOKEN);
      assert.equal((JSON.parse(concluded.text) as { changed: boolean }).changed, true);

      const state = () => JSON.stringify({
        row: db.query("SELECT * FROM sessions WHERE id = ?").get(sessionId),
        reviews: db.query("SELECT * FROM pin_reviews WHERE capture_id = ? ORDER BY capture_id, pin_id").all(sessionId),
        events: db.query("SELECT * FROM pin_review_events WHERE capture_id = ? ORDER BY id").all(sessionId),
        comments: db.query("SELECT * FROM pin_comments WHERE capture_id = ? ORDER BY id").all(sessionId),
      });
      const keeperRows = () => JSON.stringify({
        comments: db.query("SELECT * FROM pin_comments WHERE capture_id = ? AND pin_id = ? ORDER BY id").all(sessionId, keeperId),
        reviews: db.query("SELECT * FROM pin_reviews WHERE capture_id = ? AND pin_id = ? ORDER BY capture_id, pin_id").all(sessionId, keeperId),
        events: db.query("SELECT * FROM pin_review_events WHERE capture_id = ? AND pin_id = ? ORDER BY id").all(sessionId, keeperId),
      });
      const baseline = state();

      const faults: Array<[string, RegExp]> = [
        ["fail-on-session-write", /UPDATE sessions SET pin_count/],
        ["fail-on-comment-delete", /DELETE FROM pin_comments/],
        ["fail-on-review-delete", /DELETE FROM pin_reviews WHERE/],
      ];
      for (const [label, pattern] of faults) {
        failWhen = (sql) => pattern.test(sql);
        const failed = await callTool(env, "pinar.delete_pin", { pinId: doomedId, sessionId }, MANAGE_TOKEN);
        failWhen = null;
        assert.equal(failed.result.isError, true, `${label}: the fault surfaces as a tool error`);
        assert.deepEqual(JSON.parse(failed.text), { code: "INTERNAL", key: "errors.common.internal" }, `${label}: the injected statement fault is not swallowed`);
        assert.equal(state(), baseline, `${label}: the transactional rollback leaves the entire state identical`);
      }

      // Healthy after the faults: the retry deletes the pin and only its rows.
      const keeperBefore = keeperRows();
      const deleted = await callTool(env, "pinar.delete_pin", { pinId: doomedId, sessionId }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined, "the call after the faults succeeds");
      assert.equal((db.query("SELECT COUNT(*) AS count FROM pin_reviews WHERE capture_id = ? AND pin_id = ?").get(sessionId, doomedId) as { count: number }).count, 0);
      assert.equal((db.query("SELECT COUNT(*) AS count FROM pin_comments WHERE capture_id = ? AND pin_id = ?").get(sessionId, doomedId) as { count: number }).count, 0);
      assert.equal((db.query("SELECT pin_count FROM sessions WHERE id = ?").get(sessionId) as { pin_count: number }).pin_count, 1);
      assert.ok(!String(db.query("SELECT pins_json FROM sessions WHERE id = ?").get(sessionId)?.pins_json).includes(doomedId), "the deleted pin is gone from the session");
      assert.equal(keeperRows(), keeperBefore, "the other pin's comments, reviews and events are unchanged");

      // A pin without membership errors and writes nothing.
      const after = state();
      const absent = await callTool(env, "pinar.delete_pin", { pinId: "nopin", sessionId }, MANAGE_TOKEN);
      assert.equal(absent.result.isError, true);
      assert.equal(absent.text, JSON.stringify({ code: "NOT_FOUND", key: "errors.pin.notFound" }), "deleting a pin the session does not have errors");
      assert.equal(state(), after, "the absent-pin delete writes nothing");
      const listed = await callTool(env, "pinar.list_pins", { sessionId }, MANAGE_TOKEN);
      const listedBody = JSON.parse(listed.text) as { pins: Array<Record<string, unknown>> };
      assert.deepEqual(listedBody.pins.map((pin) => pin.id), [keeperId]);
    } finally {
      db.close();
    }
  });
});

// F3.5 data on D1: the owner's automatic-destination switch and the
// automatic-filing mark a capture saver writes through persistSession.
describe("capture filing data on D1", () => {
  beforeEach(() => {
    mcpSessions.clear();
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });

  afterEach(() => resetCloudMemoryStateForTests());

  // What a capture path saves when it files the session itself.
  function autoFiledSession(id: string, collectionId: string): Session {
    const capture = parseVisualCapture({
      captureId: id,
      createdAt: NOW,
      page: { title: `Auto ${id}`, url: `https://example.test/${id}` },
      pins: [{ comment: "auto note", kind: "element", number: 1 }],
      screenshot: { missing: true },
    }, id);
    return sessionFromCapture(capture, {
      byteSize: 1,
      collectionId,
      filedBy: "auto",
      id,
      includeScreenshot: false,
      isPermanent: true,
      plan: "pro",
      position: 0,
      shotUrl: null,
      userId: "usr_mcp",
    });
  }

  async function webApi(env: CloudEnv, cookie: string, path: string, init: { body?: unknown; method?: string } = {}) {
    const response = await handleCloudApiRequest(new Request(`https://pinar.test${path}`, {
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
      method: init.method || "GET",
    }), env);
    return { body: await jsonBody(response), status: response.status };
  }

  function storedMark(db: Database, id: string) {
    return (db.query("SELECT filed_by FROM sessions WHERE id = ?").get(id) as { filed_by: string | null }).filed_by;
  }

  test("round-trips autoCaptureDestination through owner_preferences", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const web = await seedCloudWebSessionForTests({ email: "mcp@example.test", id: "usr_mcp", plan: "pro" }, env);
      const defaults = await webApi(env, web.cookie, "/api/preferences");
      assert.equal(defaults.status, 200);
      assert.equal(defaults.body.autoCaptureDestination, false);

      const on = await webApi(env, web.cookie, "/api/preferences", {
        body: { autoCaptureDestination: true, handoffMode: "full" },
        method: "PATCH",
      });
      assert.equal(on.body.autoCaptureDestination, true);
      const row = () => db.query(
        "SELECT auto_capture_destination, handoff_mode, include_screenshot FROM owner_preferences WHERE owner_id = 'usr_mcp'",
      ).get();
      assert.deepEqual(row(), { auto_capture_destination: 1, handoff_mode: "full", include_screenshot: 1 });

      // A patch of another key keeps the switch, and the switch alone keeps the rest.
      const partial = await webApi(env, web.cookie, "/api/preferences", { body: { includeScreenshot: false }, method: "PATCH" });
      assert.equal(partial.body.autoCaptureDestination, true);
      assert.equal((await webApi(env, web.cookie, "/api/preferences")).body.autoCaptureDestination, true);
      const off = await webApi(env, web.cookie, "/api/preferences", { body: { autoCaptureDestination: false }, method: "PATCH" });
      assert.equal(off.body.autoCaptureDestination, false);
      assert.equal(off.body.handoffMode, "full");
      assert.equal(off.body.includeScreenshot, false);
      assert.deepEqual(row(), { auto_capture_destination: 0, handoff_mode: "full", include_screenshot: 0 });
    } finally {
      db.close();
    }
  });

  // Another writer turns the screenshot off right after the write read the
  // row (review r3, P2): the answer is the row the write left, not the read.
  for (const surface of ["rest", "mcp"] as const) {
    test(`a ${surface} preferences patch racing another writer answers with the persisted row`, async () => {
      // ARRANGE
      const db = migratedDatabase();
      try {
        const seeded = await seedMcpWorkspace(db);
        replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_manage'", JSON.stringify(["preferences:read", "preferences:write"]));
        db.query("INSERT INTO owner_preferences (owner_id, include_screenshot, handoff_mode, updated_at) VALUES ('usr_mcp', 1, 'compact', ?)").run(NOW);
        let raced = false;
        const env: CloudEnv = {
          ...seeded,
          DB: sqliteD1(db, undefined, (sql) => {
            if (raced || !sql.trimStart().startsWith("SELECT") || !sql.includes("FROM owner_preferences")) return;
            raced = true;
            db.query("UPDATE owner_preferences SET include_screenshot = 0 WHERE owner_id = 'usr_mcp'").run();
          }),
        };
        const web = await seedCloudWebSessionForTests({ email: "mcp@example.test", id: "usr_mcp", plan: "pro" }, env);

        // ACT
        const answer = surface === "rest"
          ? (await webApi(env, web.cookie, "/api/preferences", { body: { language: "pt" }, method: "PATCH" })).body
          : JSON.parse((await callTool(env, "pinar.update_preferences", { language: "pt" }, MANAGE_TOKEN)).text);

        // ASSERT
        assert.ok(raced, "the other write landed between the read and the upsert");
        assert.deepEqual(db.query("SELECT include_screenshot, language FROM owner_preferences WHERE owner_id = 'usr_mcp'").get(), { include_screenshot: 0, language: "pt" });
        assert.equal(answer.includeScreenshot, false);
        assert.equal(answer.language, "pt");
      } finally {
        db.close();
      }
    });
  }

  test("keeps the automatic-filing mark on edits, shows it on reads and clears it on every move", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const web = await seedCloudWebSessionForTests({ email: "mcp@example.test", id: "usr_mcp", plan: "pro" }, env);

      await persistSession(env, autoFiledSession("session_auto", "collection_target"));
      assert.equal(storedMark(db, "session_auto"), "auto");
      assert.equal(storedMark(db, "session_mcp"), null);

      // Reads: the session route, the history list and the MCP list.
      const read = await webApi(env, web.cookie, "/api/sessions/session_auto");
      const session = read.body.session as Session;
      assert.equal(session.filedBy, "auto");
      const pinId = String(session.pins[0]?.pinId);
      const history = await webApi(env, web.cookie, "/api/history?limit=10");
      const listed = history.body.sessions as Session[];
      assert.equal(listed.find((item) => item.id === "session_auto")?.filedBy, "auto");
      assert.equal(Object.hasOwn(listed.find((item) => item.id === "session_mcp") || {}, "filedBy"), false);
      const summaries = JSON.parse((await callTool(env, "pinar.list_sessions", { limit: 10 })).text) as { sessions: Array<Record<string, unknown>> };
      assert.equal(summaries.sessions.find((item) => item.id === "session_auto")?.filedBy, "auto");
      assert.equal(Object.hasOwn(summaries.sessions.find((item) => item.id === "session_mcp") || {}, "filedBy"), false);

      // Edits keep it: the note (web and MCP), the title (MCP), a comment and the viewer patch.
      assert.equal((await webApi(env, web.cookie, `/api/sessions/session_auto/pins/${encodeURIComponent(pinId)}`, {
        body: { comment: "edited note" },
        method: "PATCH",
      })).status, 200);
      assert.equal(storedMark(db, "session_auto"), "auto");
      const note = await callTool(env, "pinar.edit_pin_note", { comment: "agent note", pinId, sessionId: "session_auto" }, MANAGE_TOKEN);
      assert.equal(note.result.isError, undefined);
      assert.equal(storedMark(db, "session_auto"), "auto");
      const title = await callTool(env, "pinar.update_session", { page: { title: "Renamed" }, sessionId: "session_auto" }, MANAGE_TOKEN);
      assert.equal(title.result.isError, undefined);
      assert.equal(storedMark(db, "session_auto"), "auto");
      assert.equal((await webApi(env, web.cookie, `/api/sessions/session_auto/pins/${encodeURIComponent(pinId)}/comments`, {
        body: { body: "a comment" },
        method: "POST",
      })).status, 200);
      assert.equal((await webApi(env, web.cookie, "/api/sessions/session_auto", {
        body: { reproduction: null },
        method: "PATCH",
      })).status, 200);
      const edited = (await webApi(env, web.cookie, "/api/sessions/session_auto")).body.session as Session;
      assert.equal(edited.filedBy, "auto");
      assert.equal(edited.page.title, "Renamed");
      assert.equal(edited.pins[0]?.comment, "agent note");

      // Moves clear it: the web route, the MCP tool, deleting the collection (web and MCP).
      const movedWeb = await webApi(env, web.cookie, "/api/sessions/session_auto/move", {
        body: { collectionId: "collection_mcp" },
        method: "POST",
      });
      assert.equal(movedWeb.status, 200);
      assert.equal(Object.hasOwn(movedWeb.body.session as Session, "filedBy"), false);
      assert.equal(storedMark(db, "session_auto"), null);

      await persistSession(env, autoFiledSession("session_auto", "collection_mcp"));
      assert.equal(storedMark(db, "session_auto"), "auto");
      const movedMcp = await callTool(env, "pinar.move_session", { collectionId: "collection_target", sessionId: "session_auto" }, MANAGE_TOKEN);
      assert.equal(movedMcp.result.isError, undefined);
      assert.equal(Object.hasOwn(JSON.parse(movedMcp.text).session as Session, "filedBy"), false);
      assert.equal(storedMark(db, "session_auto"), null);

      await persistSession(env, autoFiledSession("session_auto", "collection_target"));
      assert.equal(storedMark(db, "session_auto"), "auto");
      assert.equal((await webApi(env, web.cookie, "/api/collections/collection_target", { method: "DELETE" })).status, 200);
      const inbox = db.query("SELECT id FROM collections WHERE owner_id = ? AND is_protected = 1").get("usr_mcp") as { id: string };
      assert.deepEqual(
        db.query("SELECT collection_id, filed_by FROM sessions WHERE id = 'session_auto'").get(),
        { collection_id: inbox.id, filed_by: null },
      );

      await persistSession(env, autoFiledSession("session_auto", "collection_mcp"));
      assert.equal(storedMark(db, "session_auto"), "auto");
      const deleted = await callTool(env, "pinar.delete_collection", { collectionId: "collection_mcp" }, MANAGE_TOKEN);
      assert.equal(deleted.result.isError, undefined);
      assert.deepEqual(
        db.query("SELECT collection_id, filed_by FROM sessions WHERE id IN ('session_auto', 'session_mcp') ORDER BY id").all(),
        [{ collection_id: inbox.id, filed_by: null }, { collection_id: inbox.id, filed_by: null }],
      );
    } finally {
      db.close();
    }
  });
});

// Edits of a stored session start from a read of its row and write it back
// with keepPlacement: a move (or a batch deletion) that lands between that
// read and the write keeps the collection, position, batch, filing mark and
// batch claim it set, and the edit itself is written.
describe("session edits keep a concurrent move (keepPlacement)", () => {
  beforeEach(() => {
    mcpSessions.clear();
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });

  afterEach(() => resetCloudMemoryStateForTests());

  const DIAGNOSIS = {
    acceptedAt: NOW,
    cause: "Flex container lacks align-items",
    confidence: "high",
    fix: ".row { align-items: center; }",
    properties: ["align-items"],
    version: 1,
  };

  // A batch session in collection_mcp, filed automatically, whose batch
  // claims collection_mcp.
  async function raceSetup(db: Database) {
    const seeded = await seedMcpWorkspace(db);
    db.query("INSERT INTO batches (id, user_id, label, started_at, filing_collection_id) VALUES (?, ?, 'Batch', ?, ?)")
      .run("batch_race", "usr_mcp", NOW, "collection_mcp");
    db.query(
      "INSERT INTO sessions (id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id, plan, is_permanent, byte_size, collection_id, position, batch_id, filed_by) "
        + "VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'pro', 1, 1, ?, 0, ?, 'auto')",
    ).run(
      "session_race",
      "https://example.test/race",
      "Race",
      "session_race",
      "https://pinar.test/shots/session_race.png",
      JSON.stringify([{ comment: "first", number: 1 }]),
      NOW,
      "usr_mcp",
      "collection_mcp",
      "batch_race",
    );
    const web = await seedCloudWebSessionForTests({ email: "mcp@example.test", id: "usr_mcp", plan: "pro" }, seeded);
    return { cookie: web.cookie, seeded };
  }

  // `concurrent` runs once, right after the edit read session_race.
  function racingEnv(db: Database, seeded: CloudEnv, concurrent: () => void) {
    let landed = false;
    const env: CloudEnv = {
      ...seeded,
      DB: sqliteD1(db, undefined, (sql, row) => {
        if (landed || row?.id !== "session_race" || !sql.startsWith("SELECT * FROM sessions WHERE id = ?")) return;
        landed = true;
        concurrent();
      }),
    };
    return { env, landed: () => landed };
  }

  // A move, as moveSession writes it: the session (its mark cleared) and the
  // batch claim.
  const moveToTarget = (db: Database) => () => {
    db.query("UPDATE sessions SET collection_id = ?, position = 7, filed_by = NULL WHERE id = ?").run("collection_target", "session_race");
    db.query("UPDATE batches SET filing_collection_id = ? WHERE id = ?").run("collection_target", "batch_race");
  };

  function webApi(env: CloudEnv, cookie: string, path: string, body: unknown) {
    return handleCloudApiRequest(new Request(`https://pinar.test${path}`, {
      body: JSON.stringify(body),
      headers: { cookie, "content-type": "application/json", origin: "https://pinar.test" },
      method: "PATCH",
    }), env);
  }

  const row = (db: Database) => db.query(
    "SELECT title, collection_id, position, batch_id, filed_by, pin_count, pins_json FROM sessions WHERE id = 'session_race'",
  ).get() as Record<string, unknown>;
  const claim = (db: Database) => (db.query("SELECT filing_collection_id FROM batches WHERE id = 'batch_race'").get() as
    { filing_collection_id: string } | null)?.filing_collection_id ?? null;

  // What a path answers: the MCP tool's error text, or the web route's
  // status and error (null on success).
  type Answer = { error: string | null; status: number | null };
  const mcpAnswer = (result: Awaited<ReturnType<typeof callTool>>): Answer => ({
    error: result.result.isError ? result.text : null,
    status: null,
  });
  const webAnswer = async (response: Response): Promise<Answer> => {
    const body = (await response.json()) as { error?: string };
    return { error: response.status === 200 ? null : body.error ?? null, status: response.status };
  };

  // `gone` is the path's own answer for a session findOwnedSession misses.
  const edits: Array<{
    edit: (env: CloudEnv, cookie: string) => Promise<Answer>;
    gone: Answer;
    name: string;
    written: (stored: Record<string, unknown>) => void;
  }> = [
    {
      edit: async (env) => mcpAnswer(await callTool(env, "pinar.update_session", { page: { title: "Renamed" }, sessionId: "session_race" }, MANAGE_TOKEN)),
      gone: { error: JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }), status: null },
      name: "pinar.update_session (updateMcpSession)",
      written: (stored) => assert.equal(stored.title, "Renamed"),
    },
    {
      edit: async (env) => mcpAnswer(await callTool(env, "pinar.create_pin", { comment: "Agent pin", sessionId: "session_race" }, MANAGE_TOKEN)),
      gone: { error: JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }), status: null },
      name: "pinar.create_pin (createMcpPin)",
      written: (stored) => {
        assert.equal(stored.pin_count, 2);
        assert.match(String(stored.pins_json), /Agent pin/);
      },
    },
    {
      edit: async (env) => mcpAnswer(await callTool(env, "pinar.edit_pin_note", { comment: "agent note", pinId: "session_race:p1", sessionId: "session_race" }, MANAGE_TOKEN)),
      gone: { error: JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }), status: null },
      name: "pinar.edit_pin_note",
      written: (stored) => assert.match(String(stored.pins_json), /agent note/),
    },
    {
      edit: async (env, cookie) => webAnswer(await webApi(env, cookie, "/api/sessions/session_race/pins/session_race%3Ap1", { comment: "web note" })),
      gone: { error: "Session not found", status: 404 },
      name: "PATCH /api/sessions/:id/pins/:pinId (editPinNote)",
      written: (stored) => assert.match(String(stored.pins_json), /web note/),
    },
    {
      edit: async (env, cookie) => webAnswer(await webApi(env, cookie, "/api/sessions/session_race", { pins: [{ diagnosis: DIAGNOSIS, pinId: "session_race:p1" }] })),
      gone: { error: "Session not found", status: 404 },
      name: "PATCH /api/sessions/:id (updateSessionFields)",
      written: (stored) => assert.match(String(stored.pins_json), /Flex container lacks align-items/),
    },
  ];

  // A deletion, as DELETE /api/history/:id writes it: the session's agent
  // runs, reviews, comments, index entries and the row; the batch stays.
  const deleteSession = (db: Database) => () => {
    db.query("DELETE FROM agent_executions WHERE capture_id = ? AND owner_id = ?").run("session_race", "usr_mcp");
    db.query("DELETE FROM pin_review_events WHERE capture_id = ?").run("session_race");
    db.query("DELETE FROM pin_reviews WHERE capture_id = ?").run("session_race");
    db.query("DELETE FROM pin_comments WHERE capture_id = ?").run("session_race");
    db.query("DELETE FROM pin_index WHERE session_id = ?").run("session_race");
    db.query("DELETE FROM sessions WHERE id = ? AND user_id = ?").run("session_race", "usr_mcp");
  };

  for (const { edit, gone, name, written } of edits) {
    test(`${name}: a move that lands after its read survives the edit, and the edit is written`, async () => {
      const db = migratedDatabase();
      try {
        const { cookie, seeded } = await raceSetup(db);
        const race = racingEnv(db, seeded, moveToTarget(db));
        const answer = await edit(race.env, cookie);
        assert.equal(answer.error, null, JSON.stringify(answer));
        assert.ok(race.landed(), "the move landed between the read and the write");
        const stored = row(db);
        assert.deepEqual(
          { batch_id: stored.batch_id, collection_id: stored.collection_id, filed_by: stored.filed_by, position: stored.position },
          { batch_id: "batch_race", collection_id: "collection_target", filed_by: null, position: 7 },
          "the move's place survives the edit",
        );
        assert.equal(claim(db), "collection_target", "the batch claim still follows the move");
        written(stored);
      } finally {
        db.close();
      }
    });

    test(`${name}: a session deleted after its read stays deleted, and the edit answers as for a missing session`, async () => {
      const db = migratedDatabase();
      try {
        const { cookie, seeded } = await raceSetup(db);
        const race = racingEnv(db, seeded, deleteSession(db));
        const answer = await edit(race.env, cookie);
        assert.ok(race.landed(), "the deletion landed between the read and the write");
        assert.deepEqual(answer, gone);
        assert.equal(db.query("SELECT id FROM sessions WHERE id = 'session_race'").get(), null, "the row is not brought back");
        assert.equal(claim(db), "collection_mcp", "the batch claim is untouched");
        assert.deepEqual(db.query("SELECT capture_id FROM pin_reviews WHERE capture_id = 'session_race'").all(), [], "no review is opened for it");
      } finally {
        db.close();
      }
    });
  }

  test("persistSession with keepPlacement writes only the owner's existing row, and says whether it did", async () => {
    const db = migratedDatabase();
    try {
      const { seeded: env } = await raceSetup(db);
      const owner = { email: "mcp@example.test", id: "usr_mcp", isPermanent: true, kind: "account" as const, plan: "pro" as const };
      const session = (await findOwnedSession(env, owner, "session_race"))!;
      assert.equal(await persistSession(env, { ...session, page: { ...session.page, title: "Mine" } }, "batch_race", { keepPlacement: true }), true);
      assert.equal(row(db).title, "Mine");
      // The same id under another owner is neither updated nor created.
      assert.equal(await persistSession(env, { ...session, page: { ...session.page, title: "Theirs" }, userId: "usr_other" }, "batch_race", { keepPlacement: true }), false);
      assert.equal(row(db).title, "Mine");
      assert.equal(await persistSession(env, { ...session, id: "session_never" }, null, { keepPlacement: true }), false);
      assert.equal(db.query("SELECT id FROM sessions WHERE id = 'session_never'").get(), null);
      // A capture write still upserts and reports it.
      assert.equal(await persistSession(env, { ...session, id: "session_new" }, null), true);
      assert.notEqual(db.query("SELECT id FROM sessions WHERE id = 'session_new'").get(), null);
    } finally {
      db.close();
    }
  });

  test("a batch deleted after the edit read stays deleted: the edit brings back neither the batch id nor the claim", async () => {
    const db = migratedDatabase();
    try {
      const { seeded } = await raceSetup(db);
      // As deleteBatch writes it.
      const race = racingEnv(db, seeded, () => {
        db.query("UPDATE sessions SET batch_id = NULL WHERE batch_id = ? AND user_id = ?").run("batch_race", "usr_mcp");
        db.query("DELETE FROM batches WHERE id = ?").run("batch_race");
      });
      const result = await callTool(race.env, "pinar.update_session", { page: { title: "Renamed" }, sessionId: "session_race" }, MANAGE_TOKEN);
      assert.equal(result.result.isError, undefined, result.text);
      assert.ok(race.landed());
      const stored = row(db);
      assert.equal(stored.batch_id, null);
      assert.equal(stored.title, "Renamed");
      assert.equal(claim(db), null);
    } finally {
      db.close();
    }
  });

  test("without a concurrent move, an edit keeps the session's place and its filing mark", async () => {
    const db = migratedDatabase();
    try {
      const { cookie, seeded } = await raceSetup(db);
      const response = await webApi(seeded, cookie, "/api/sessions/session_race/pins/session_race%3Ap1", { comment: "plain edit" });
      assert.equal(response.status, 200);
      const stored = row(db);
      assert.deepEqual(
        { batch_id: stored.batch_id, collection_id: stored.collection_id, filed_by: stored.filed_by, position: stored.position },
        { batch_id: "batch_race", collection_id: "collection_mcp", filed_by: "auto", position: 0 },
      );
      assert.equal(claim(db), "collection_mcp");
      assert.match(String(stored.pins_json), /plain edit/);
    } finally {
      db.close();
    }
  });
});

describe("agent scope HTTP boundary", () => {
  beforeEach(() => {
    mcpSessions.clear();
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });
  afterEach(() => resetCloudMemoryStateForTests());

  test("all six credential failures have identical status, body and headers and create no buckets", async () => {
    const observed: Array<{ status: number; body: string; headers: Array<[string, string]> }> = [];
    for (const kind of ["malformed", "unknown", "revoked", "expired", "missing-account", "non-pro"]) {
      const db = migratedDatabase();
      try {
        const env = await seedMcpWorkspace(db);
        let token = TOKEN;
        if (kind === "malformed") token = "pak_invalid";
        if (kind === "unknown") token = `pinar_ak_${"z".repeat(43)}`;
        if (kind === "revoked") db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = 'key_mcp'").run(NOW);
        if (kind === "expired") db.query("UPDATE agent_api_keys SET expires_at = ? WHERE id = 'key_mcp'").run(NOW);
        if (kind === "missing-account") {
          db.exec("PRAGMA foreign_keys = OFF");
          db.exec("DELETE FROM users WHERE id = 'usr_mcp'");
        }
        if (kind === "non-pro") db.exec("UPDATE users SET plan = 'free', ever_paid = 0 WHERE id = 'usr_mcp'");
        const response = await handleCloudApiRequest(request({ id: 1, jsonrpc: "2.0", method: "tools/list" }, token), env);
        observed.push({ status: response.status, body: await response.text(), headers: Array.from(response.headers.entries()) });
        assert.deepEqual(db.query("SELECT * FROM auth_rate_limits").all(), [], kind);
      } finally { db.close(); }
    }
    for (const response of observed) assert.deepEqual(response, observed[0]);
    assert.equal(observed[0].status, 401);
    assert.deepEqual(JSON.parse(observed[0].body), { code: "UNAUTHORIZED", key: "errors.common.unauthorized" });
  });

  test("foreign Origin is refused before any credential lookup, including malformed credentials", async () => {
    let reads = 0;
    const env: CloudEnv = { DB: { prepare() { reads++; throw new Error("credential lookup must not run"); }, async batch() { throw new Error("batch must not run"); } } };
    for (const token of [TOKEN, "pak_bad", "unknown"]) {
      const input = request({ id: 1, jsonrpc: "2.0", method: "tools/list" }, token);
      input.headers.set("origin", "https://foreign.test");
      const response = await handleCloudApiRequest(input, env);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { code: "FORBIDDEN", key: "errors.common.forbiddenOrigin" });
    }
    assert.equal(reads, 0);
    const malformed = await handleCloudApiRequest(request({ id: 1, method: "tools/list" }, "pak_bad"), env);
    assert.equal(malformed.status, 401);
    assert.equal(reads, 0, "malformed token is refused before database access");
  });

  test("121 concurrent valid calls admit 120, Retry-After counts down, invalid keys never consume, and rollback opens a window", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const responses = await Promise.all(Array.from({ length: 121 }, (_, id) => handleCloudApiRequest(request({ id, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }), env)));
      assert.equal(responses.filter((response) => response.status === 200).length, 120);
      const denied = responses.filter((response) => response.status === 429);
      assert.equal(denied.length, 1);
      assert.deepEqual(await denied[0].json(), { code: "RATE_LIMITED", key: "errors.common.rateLimited" });
      assert.equal(denied[0].headers.get("retry-after"), "60");
      assert.deepEqual(db.query("SELECT action, scope_hash, attempts FROM auth_rate_limits").all(), [{ action: "agent_key_mcp", scope_hash: "key_mcp", attempts: 120 }]);
      const invalid = await handleCloudApiRequest(request({ id: 1, method: "tools/list" }, `pak_${"z".repeat(43)}`), env);
      assert.equal(invalid.status, 401);
      assert.deepEqual(db.query("SELECT action, scope_hash, attempts FROM auth_rate_limits").all(), [{ action: "agent_key_mcp", scope_hash: "key_mcp", attempts: 120 }]);
      setCloudNowForTests("2026-09-26T12:00:15.000Z");
      const later = await handleCloudApiRequest(request({ id: 1, method: "tools/list" }), env);
      assert.equal(later.status, 429);
      assert.equal(later.headers.get("retry-after"), "45");
      setCloudNowForTests("2026-09-26T11:59:59.999Z");
      const stale = await handleCloudApiRequest(request({ id: 1, method: "tools/list" }), env);
      assert.equal(stale.status, 429, "a request admitted with an older timestamp does not reset a full window");
      assert.deepEqual(db.query("SELECT window_started_at, attempts FROM auth_rate_limits").all(), [{ window_started_at: NOW, attempts: 120 }]);
      setCloudNowForTests("2026-09-26T11:58:59.000Z");
      const rollback = await handleCloudApiRequest(request({ id: 122, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }), env);
      assert.equal(rollback.status, 200);
      assert.deepEqual(db.query("SELECT window_started_at, attempts FROM auth_rate_limits").all(), [{ window_started_at: "2026-09-26T11:58:59.000Z", attempts: 1 }]);
      setCloudNowForTests("2026-09-26T12:00:59.000Z");
      const boundary = await handleCloudApiRequest(request({ id: 123, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }), env);
      assert.equal(boundary.status, 200);
      assert.deepEqual(db.query("SELECT window_started_at, attempts FROM auth_rate_limits").all(), [{ window_started_at: "2026-09-26T12:00:59.000Z", attempts: 1 }]);
      for (const response of responses) if (!response.bodyUsed) await response.body?.cancel();
      for (const response of [invalid, later, stale, rollback, boundary]) await response.body?.cancel();
    } finally { db.close(); }
  });

  test("legacy permissions map to scopes, explicit scopes override permission, and missing tools have the same refusal", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const absent = await callTool(env, "pinar.does_not_exist", {});
      const readWrite = await callTool(env, "pinar.rename_project", { name: "Denied", projectId: "project_mcp" });
      assert.deepEqual(readWrite.result, absent.result);
      const malformedArgs = await callTool(env, "pinar.rename_project", {});
      assert.deepEqual(malformedArgs.result, absent.result, "scope refusal precedes schema validation");
      for (const name of ["toString", "__proto__", "constructor"]) {
        assert.deepEqual((await callTool(env, name, {})).result, absent.result);
      }
      const modernResults: unknown[] = [];
      for (const name of ["pinar.does_not_exist", "pinar.rename_project"]) {
        const input = request({ id: "modern", jsonrpc: "2.0", method: "tools/call", params: {
          name, arguments: {}, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
        } });
        input.headers.set("mcp-method", "tools/call");
        input.headers.set("mcp-name", name);
        input.headers.set("mcp-protocol-version", "2026-07-28");
        const response = await handleCloudApiRequest(input, env);
        assert.equal(response.status, 200);
        const body = await jsonBody(response);
        modernResults.push(body.result);
      }
      assert.deepEqual(modernResults[0], modernResults[1]);
      assert.ok(typeof modernResults[0] === "object" && modernResults[0] !== null && "resultType" in modernResults[0]);
      assert.equal(modernResults[0].resultType, "complete");
      assert.match((await callTool(env, "pinar.get_session_markdown", { sessionId: "session_mcp" })).text, /private MCP note/);
      assert.equal((await callTool(env, "pinar.rename_project", { name: "Managed", projectId: "project_mcp" }, MANAGE_TOKEN)).result.isError, undefined);
      assert.deepEqual((await callTool(env, "pinar.publish_share", { resourceType: "session", resourceId: "session_mcp" }, MANAGE_TOKEN)).result, absent.result);
      assert.deepEqual((await callTool(env, "pinar.list_projects", {}, SHARE_TOKEN)).result, absent.result);
      assert.equal((await callTool(env, "pinar.publish_share", { resourceType: "session", resourceId: "session_mcp" }, SHARE_TOKEN)).result.isError, undefined);
      replaceKeyFixture(db, "UPDATE agent_api_keys SET permission = 'full', scopes = NULL WHERE id = 'key_manage'");
      // A different scope set is a different catalog, so the legacy session starts over.
      mcpSessions.clear();
      assert.match((await callTool(env, "pinar.get_session_markdown", { sessionId: "session_mcp" }, MANAGE_TOKEN)).text, /private MCP note/);
      assert.equal((await callTool(env, "pinar.rename_project", { name: "Full", projectId: "project_mcp" }, MANAGE_TOKEN)).result.isError, undefined);
      assert.equal((await callTool(env, "pinar.publish_share", { resourceType: "session", resourceId: "session_mcp" }, MANAGE_TOKEN)).result.isError, undefined);
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_manage'", JSON.stringify(["projects:read"]));
      // A different scope set is a different catalog, so the legacy session starts over.
      mcpSessions.clear();
      assert.equal((await callTool(env, "pinar.list_projects", {}, MANAGE_TOKEN)).result.isError, undefined);
      assert.deepEqual((await callTool(env, "pinar.rename_project", { name: "Denied", projectId: "project_mcp" }, MANAGE_TOKEN)).result, absent.result);
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_mcp'", JSON.stringify(["projects:write"]));
      // A different scope set is a different catalog, so the legacy session starts over.
      mcpSessions.clear();
      assert.equal((await callTool(env, "pinar.rename_project", { name: "Explicit", projectId: "project_mcp" })).result.isError, undefined);
      assert.deepEqual((await callTool(env, "pinar.list_projects", {})).result, absent.result);
    } finally { db.close(); }
  });

  test("each required Markdown scope is mandatory in MCP and REST; share-only keys cannot read Markdown or images", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO batches (id, user_id, label, started_at) VALUES (?, ?, ?, ?)").run("batch_scope", "usr_mcp", "Scope", NOW);
      const cases = [
        { resource: "project", id: "project_mcp", field: "projectId", path: "/p/project_mcp.md", scopes: ["projects:read", "collections:read", "sessions:read", "pins:read"] },
        { resource: "collection", id: "collection_mcp", field: "collectionId", path: "/c/collection_mcp.md", scopes: ["collections:read", "sessions:read", "pins:read"] },
        { resource: "batch", id: "batch_scope", field: "batchId", path: "/b/batch_scope.md", scopes: ["batches:read", "sessions:read", "pins:read"] },
        { resource: "session", id: "session_mcp", field: "sessionId", path: "/v/session_mcp.md", scopes: ["sessions:read", "pins:read"] },
      ];
      for (const item of cases) {
        for (const missing of item.scopes) {
          replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_mcp'", JSON.stringify(item.scopes.filter((scope) => scope !== missing)));
          // A different scope set is a different catalog, so the legacy session starts over.
          mcpSessions.clear();
          const tool = await callTool(env, `pinar.get_${item.resource}_markdown`, { [item.field]: item.id });
          assert.deepEqual(JSON.parse(tool.text), { code: "NOT_FOUND", key: "errors.mcp.unknownTool" }, missing);
          const response = await handleCloudPublicRequest(new Request(`https://pinar.test${item.path}`, { headers: { authorization: `Bearer ${TOKEN}` } }), env);
          assert.equal(response.status, 404, `${item.path} missing ${missing}`);
        }
        replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_mcp'", JSON.stringify(item.scopes));
        // A different scope set is a different catalog, so the legacy session starts over.
        mcpSessions.clear();
        const tool = await callTool(env, `pinar.get_${item.resource}_markdown`, { [item.field]: item.id });
        assert.equal(tool.result.isError, undefined, item.path);
        const allowed = await handleCloudPublicRequest(new Request(`https://pinar.test${item.path}`, { headers: { authorization: `Bearer ${TOKEN}` } }), env);
        assert.equal(allowed.status, 200, item.path);
        const denied = await handleCloudPublicRequest(new Request(`https://pinar.test${item.path}?token=ignored`, { headers: { authorization: `Bearer ${SHARE_TOKEN}` } }), env);
        assert.equal(denied.status, 404, item.path);
      }
      const apiShare = await handleCloudApiRequest(new Request("https://pinar.test/api/sessions/session_mcp/markdown", { headers: { authorization: `Bearer ${SHARE_TOKEN}` } }), env);
      assert.equal(apiShare.status, 404);
      const apiRead = await handleCloudApiRequest(new Request("https://pinar.test/api/sessions/session_mcp/markdown", { headers: { authorization: `Bearer ${TOKEN}` } }), env);
      assert.equal(apiRead.status, 200);
      let shotReads = 0;
      const withBucket: CloudEnv = { ...env, PINAR_BUCKET: { async delete() {}, async put() {}, async get() { shotReads++; return { body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([137, 80, 78, 71])); controller.close(); } }), httpEtag: '"test"', writeHttpMetadata() {} }; } } };
      const shareShot = await handleCloudPublicRequest(new Request("https://pinar.test/shots/session_mcp.png", { headers: { authorization: `Bearer ${SHARE_TOKEN}` } }), withBucket);
      assert.equal(shareShot.status, 404);
      assert.equal(shotReads, 0);
      const readShot = await handleCloudPublicRequest(new Request("https://pinar.test/shots/session_mcp.png", { headers: { authorization: `Bearer ${TOKEN}` } }), withBucket);
      assert.equal(readShot.status, 200);
      assert.equal(shotReads, 1);
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_mcp'", JSON.stringify(["sessions:read"]));
      // A different scope set is a different catalog, so the legacy session starts over.
      mcpSessions.clear();
      const missingPins = await handleCloudPublicRequest(new Request("https://pinar.test/shots/session_mcp.png", { headers: { authorization: `Bearer ${TOKEN}` } }), withBucket);
      assert.equal(missingPins.status, 404);
      assert.equal(shotReads, 1, "image storage is not read before all scopes pass");
    } finally { db.close(); }
  });

  test("REST has a separate 600-read bucket and surfaces 429 with Retry-After", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      db.query("INSERT INTO auth_rate_limits (action, scope_hash, window_started_at, attempts) VALUES ('agent_key_read', 'key_mcp', ?, 599)").run(NOW);
      const allowed = await handleCloudPublicRequest(new Request("https://pinar.test/v/session_mcp.md", { headers: { authorization: `Bearer ${TOKEN}` } }), env);
      assert.equal(allowed.status, 200);
      for (const path of ["/v/session_mcp.md", "/p/project_mcp.md", "/c/collection_mcp.md", "/b/any.md", "/shots/session_mcp.png", "/api/sessions/session_mcp/markdown"]) {
        const input = new Request(`https://pinar.test${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });
        const response = path.startsWith("/api/") ? await handleCloudApiRequest(input, env) : await handleCloudPublicRequest(input, env);
        assert.equal(response.status, 429, path);
        assert.equal(response.headers.get("retry-after"), "60");
        assert.deepEqual(await response.json(), { code: "RATE_LIMITED", key: "errors.common.rateLimited" });
      }
      assert.equal((await callTool(env, "pinar.key_scope", {})).result.isError, undefined, "REST does not consume MCP's bucket");
      assert.deepEqual(db.query("SELECT attempts FROM auth_rate_limits WHERE action = 'agent_key_read'").all(), [{ attempts: 600 }]);
    } finally { db.close(); }
  });
});

const EXPECTED_READ_TOOLS = [
  "pinar.key_scope",
  "pinar.list_projects",
  "pinar.get_project_markdown",
  "pinar.list_collections",
  "pinar.get_collection_markdown",
  "pinar.list_sessions",
  "pinar.get_session_markdown",
  "pinar.list_batches",
  "pinar.get_batch_markdown",
  "pinar.list_pin_comments",
  "pinar.list_pins",
  "pinar.get_pin",
];
const EXPECTED_MANAGE_TOOLS = [
  "pinar.key_scope",
  "pinar.list_projects",
  "pinar.get_project_markdown",
  "pinar.list_collections",
  "pinar.get_collection_markdown",
  "pinar.list_sessions",
  "pinar.get_session_markdown",
  "pinar.list_batches",
  "pinar.get_batch_markdown",
  "pinar.create_project",
  "pinar.rename_project",
  "pinar.reorder_projects",
  "pinar.create_collection",
  "pinar.rename_collection",
  "pinar.reorder_collections",
  "pinar.move_session",
  "pinar.reorder_sessions",
  "pinar.list_pin_comments",
  "pinar.add_pin_comment",
  "pinar.edit_pin_comment",
  "pinar.edit_pin_note",
  "pinar.delete_project",
  "pinar.delete_collection",
  "pinar.delete_batch",
  "pinar.finish_batch",
  "pinar.create_batch",
  "pinar.rename_batch",
  "pinar.create_session",
  "pinar.update_session",
  "pinar.delete_session",
  "pinar.list_pins",
  "pinar.get_pin",
  "pinar.create_pin",
  "pinar.delete_pin",
  "pinar.delete_pin_comment",
  "pinar.conclude_pin",
  "pinar.reopen_pin",
];
const EXPECTED_FULL_TOOLS = [
  "pinar.key_scope",
  "pinar.list_projects",
  "pinar.get_project_markdown",
  "pinar.list_collections",
  "pinar.get_collection_markdown",
  "pinar.list_sessions",
  "pinar.get_session_markdown",
  "pinar.list_batches",
  "pinar.get_batch_markdown",
  "pinar.create_project",
  "pinar.rename_project",
  "pinar.reorder_projects",
  "pinar.create_collection",
  "pinar.rename_collection",
  "pinar.reorder_collections",
  "pinar.move_session",
  "pinar.reorder_sessions",
  "pinar.publish_share",
  "pinar.revoke_share",
  "pinar.list_pin_comments",
  "pinar.add_pin_comment",
  "pinar.edit_pin_comment",
  "pinar.edit_pin_note",
  "pinar.delete_project",
  "pinar.delete_collection",
  "pinar.delete_batch",
  "pinar.finish_batch",
  "pinar.create_batch",
  "pinar.rename_batch",
  "pinar.create_session",
  "pinar.update_session",
  "pinar.delete_session",
  "pinar.list_pins",
  "pinar.get_pin",
  "pinar.create_pin",
  "pinar.delete_pin",
  "pinar.delete_pin_comment",
  "pinar.conclude_pin",
  "pinar.reopen_pin",
];
const EXPECTED_PIN_TOOLS = [
  "pinar.key_scope",
  "pinar.edit_pin_note",
  "pinar.list_pins",
  "pinar.get_pin",
  "pinar.create_pin",
  "pinar.delete_pin",
  "pinar.conclude_pin",
  "pinar.reopen_pin",
];

interface CatalogTool { name: string; description: string }

function cloudCatalogTools(body: Record<string, unknown>): CatalogTool[] {
  const result = body.result;
  assert.ok(typeof result === "object" && result !== null && "tools" in result);
  assert.ok(Array.isArray(result.tools));
  return result.tools.map((tool: unknown) => {
    assert.ok(typeof tool === "object" && tool !== null && "name" in tool && "description" in tool);
    assert.ok(typeof tool.name === "string" && typeof tool.description === "string");
    return { name: tool.name, description: tool.description };
  });
}

function catalogRequest(token: string, query: string, method: string, params?: Record<string, unknown>, session?: string, extraHeaders: Record<string, string> = {}) {
  return new Request(`https://pinar.test/api/mcp${query}`, {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, ...(params ? { params } : {}) }),
    headers: { accept: MCP_ACCEPT, authorization: `Bearer ${token}`, "content-type": "application/json", ...(session ? { "mcp-session-id": session } : {}), ...extraHeaders },
    method: "POST",
  });
}

async function catalogSession(
  env: CloudEnv, token: string, query: string,
  expectedInstructions = env.PINAR_MCP_CODE_MODE === "on" ? CODE_MODE_SERVER_INSTRUCTIONS : SERVER_INSTRUCTIONS,
) {
  const response = await handleCloudApiRequest(catalogRequest(token, query, "initialize", INITIALIZE_PARAMS), env);
  assert.equal(response.status, 200);
  const session = response.headers.get("mcp-session-id");
  assert.ok(session);
  const result = (await jsonBody(response)).result;
  assert.ok(typeof result === "object" && result !== null && "instructions" in result);
  assert.equal(result.instructions, expectedInstructions);
  return session;
}

describe("Cloud scope and toolset catalogs", () => {
  beforeEach(() => { resetCloudMemoryStateForTests(); setCloudNowForTests(NOW); });
  afterEach(() => resetCloudMemoryStateForTests());

  test("literal catalogs for read, manage, share, full and full pins selection", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      interface Case { permission: "read" | "manage" | "share" | "full"; query: string; expected: string[] }
      const cases: Case[] = [
        { permission: "read", query: "", expected: EXPECTED_READ_TOOLS },
        { permission: "manage", query: "", expected: EXPECTED_MANAGE_TOOLS },
        { permission: "share", query: "", expected: ["pinar.key_scope", "pinar.publish_share", "pinar.revoke_share"] },
        { permission: "full", query: "", expected: EXPECTED_FULL_TOOLS },
        { permission: "full", query: "?toolsets=pins", expected: EXPECTED_PIN_TOOLS },
      ];
      for (const item of cases) {
        replaceKeyFixture(db, "UPDATE agent_api_keys SET permission = ?, scopes = ? WHERE id = 'key_mcp'", item.permission, JSON.stringify(scopesForLegacyPermission(item.permission)));
        const session = await catalogSession(env, TOKEN, item.query);
        const response = await handleCloudApiRequest(catalogRequest(TOKEN, item.query, "tools/list", undefined, session), env);
        assert.equal(response.status, 200);
        const tools = cloudCatalogTools(await jsonBody(response));
        assert.deepEqual(tools.map((tool) => tool.name).sort(), [...item.expected].sort(), `${item.permission}${item.query}`);
        for (const tool of tools) {
          if (tool.name === "pinar.key_scope") assert.ok(!tool.description.includes("(scopes:"));
          else assert.match(tool.description, / \(scopes: [a-z:, ]+\)$/);
        }
        const call = await handleCloudApiRequest(catalogRequest(TOKEN, item.query, "tools/call", { name: "pinar.key_scope", arguments: {} }, session), env);
        assert.equal(call.status, 200);
        const result = (await call.json()).result;
        assert.equal(result.isError, undefined);
        assert.equal(JSON.parse(result.content[0].text).id, "key_mcp");
      }
    } finally { db.close(); }
  });

  test("strict invalid toolsets are checked after Origin, credentials and rate limiting", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const valid = ["core", "projects", "collections", "batches", "sessions", "pins", "comments", "shares", "preferences", "api_keys", "collaborators"];
      for (const query of ["?toolsets=unknown", "?toolsets=", "?toolsets=Pins", "?toolsets=pins&toolsets=comments", "?toolsets=pins,", "?toolsets=%20pins", "?toolsets=__proto__"]) {
        const response = await handleCloudApiRequest(catalogRequest(TOKEN, query, "tools/list"), env);
        assert.equal(response.status, 400, query);
        assert.deepEqual(await response.json(), { code: "VALIDATION", key: "errors.mcp.toolsetUnknown", toolsets: valid });
        const denied = await handleCloudApiRequest(catalogRequest("pak_invalid", query, "tools/list"), env);
        assert.equal(denied.status, 401);
        const foreign = await handleCloudApiRequest(catalogRequest("pak_invalid", query, "tools/list", undefined, undefined, { origin: "https://foreign.test" }), env);
        assert.equal(foreign.status, 403);
      }
      db.query("UPDATE auth_rate_limits SET attempts = 120 WHERE action = 'agent_key_mcp' AND scope_hash = 'key_mcp'").run();
      const limited = await handleCloudApiRequest(catalogRequest(TOKEN, "?toolsets=unknown", "tools/list"), env);
      assert.equal(limited.status, 429);
      assert.ok(limited.headers.get("retry-after"));
    } finally { db.close(); }
  });

  test("toolset-excluded calls match unknown tools and legacy sessions stay bound to each key", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const peer = `pak_${"t".repeat(43)}`;
      db.query("INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, permission, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 'account', 'read', ?, ?)")
        .run("key_peer", "usr_mcp", "Peer read", await sha256(peer), peer.slice(0, 12), LATER, NOW);
      for (const query of ["", "?toolsets=pins,pins"]) {
        const session = await catalogSession(env, TOKEN, query);
        const peerSession = await catalogSession(env, peer, query);
        assert.notEqual(session, peerSession);
        const list = await handleCloudApiRequest(catalogRequest(TOKEN, query, "tools/list", undefined, session), env);
        assert.equal(list.status, 200);
        const tools = cloudCatalogTools(await jsonBody(list));
        assert.ok(tools.some((tool) => tool.name === "pinar.list_pins"));
        const pins = await handleCloudApiRequest(catalogRequest(TOKEN, query, "tools/call", { name: "pinar.list_pins", arguments: { sessionId: "session_mcp" } }, session), env);
        assert.equal(pins.status, 200);
        assert.equal((await pins.json()).result.isError, undefined);
        const stolen = await handleCloudApiRequest(catalogRequest(peer, query, "tools/list", undefined, session), env);
        assert.equal(stolen.status, 404);
        const control = await handleCloudApiRequest(catalogRequest(peer, query, "tools/list", undefined, peerSession), env);
        assert.equal(control.status, 200);
        assert.deepEqual(cloudCatalogTools(await jsonBody(control)), tools);
        if (query) {
          const unknown = await handleCloudApiRequest(catalogRequest(TOKEN, query, "tools/call", { name: "pinar.absent", arguments: {} }, session), env);
          const excluded = await handleCloudApiRequest(catalogRequest(TOKEN, query, "tools/call", { name: "pinar.list_projects", arguments: {} }, session), env);
          const unknownResult = (await unknown.json()).result;
          assert.deepEqual(unknownResult, { content: [{ type: "text", text: JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }) }], isError: true });
          assert.deepEqual((await excluded.json()).result, unknownResult);
        }
      }
    } finally { db.close(); }
  });

  test("modern Cloud discovery receives the same instructions as legacy initialize", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      await catalogSession(env, TOKEN, "");
      const version = "2026-07-28";
      const response = await handleCloudApiRequest(catalogRequest(TOKEN, "?toolsets=pins", "server/discover", {
        _meta: { "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": { name: "catalog-test", version: "0" }, "io.modelcontextprotocol/protocolVersion": version },
      }, undefined, { "mcp-method": "server/discover", "mcp-protocol-version": version }), env);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).result.instructions, SERVER_INSTRUCTIONS);
    } finally { db.close(); }
  });
});

describe("Cloud MCP API key hierarchy", () => {
  beforeEach(() => { mcpSessions.clear(); resetCloudMemoryStateForTests(); setCloudNowForTests(NOW); });
  afterEach(() => resetCloudMemoryStateForTests());

  test("API key tools create a child, expose owner audit and revoke the caller with its child", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const issuer = await createAgentKey(env, {
        accountId: "usr_mcp", id: "key_issuer", name: "Issuer fixture", now: NOW,
        expiresAt: LATER, parentKeyId: null, permission: "read", resourceType: "account", resourceId: null,
        scopes: ["api_keys:read", "api_keys:write", "projects:read"],
      });
      assert.ok(issuer);
      const created = await callTool(env, "pinar.create_api_key", {
        name: "Child fixture", scopes: ["projects:read"], expiresAt: LATER,
      }, issuer.token);
      assert.equal(created.result.isError, undefined);
      const payload: unknown = JSON.parse(created.text);
      assert.ok(typeof payload === "object" && payload !== null && "key" in payload && "metadata" in payload);
      assert.equal(typeof payload.key, "string");
      if (typeof payload.key !== "string") throw new Error("Missing generated credential");
      const metadata = payload.metadata;
      assert.ok(typeof metadata === "object" && metadata !== null && "id" in metadata && "parentKeyId" in metadata);
      assert.equal(metadata.parentKeyId, issuer.key.id);
      assert.match((await callTool(env, "pinar.list_projects", {}, payload.key)).text, /project_mcp/);
      const listing = await callTool(env, "pinar.list_api_keys", {}, issuer.token);
      assert.equal(listing.result.isError, undefined);
      assert.ok(!listing.text.includes(payload.key));
      assert.ok(!listing.text.includes("token_hash"));
      const audit = await callTool(env, "pinar.list_api_key_audit", { limit: 1 }, issuer.token);
      assert.equal(audit.result.isError, undefined);
      const auditPage: unknown = JSON.parse(audit.text);
      assert.ok(typeof auditPage === "object" && auditPage !== null && "nextCursor" in auditPage);
      assert.equal(typeof auditPage.nextCursor, "string");
      const denied = await callTool(env, "pinar.revoke_api_key", { id: "key_mcp" }, issuer.token);
      assert.deepEqual(JSON.parse(denied.text), { code: "NOT_FOUND", key: "errors.apiKey.notFound" });
      assert.equal((await callTool(env, "pinar.revoke_api_key", { id: issuer.key.id }, issuer.token)).result.isError, undefined);

      // Observe a new request after the state transition; cached MCP sessions cannot retain authority.
      for (const token of [issuer.token, payload.key]) {
        const response = await handleCloudApiRequest(request({ id: 1, jsonrpc: "2.0", method: "tools/list" }, token), env);
        assert.equal(response.status, 401);
        assert.deepEqual(await response.json(), { code: "UNAUTHORIZED", key: "errors.common.unauthorized" });
      }
      const events = (await listAgentKeyAuditEvents(env, "usr_mcp")).events;
      assert.deepEqual(events.filter((event) => event.action === "revoked").map((event) => event.keyId).sort(), [issuer.key.id, metadata.id].sort());
    } finally { db.close(); }
  });
});

describe("Cloud MCP collaborators and shared invitation quota", () => {
  beforeEach(() => {
    mcpSessions.clear();
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });
  afterEach(() => resetCloudMemoryStateForTests());

  test("an invitation that loses the unique-index race returns its admission and sends no email", async () => {
    const db = migratedDatabase();
    try {
      const seeded = await seedMcpWorkspace(db);
      const sent: unknown[] = [];
      const web = await seedCloudWebSessionForTests({ email: "mcp@example.test", id: "usr_mcp", plan: "pro" }, seeded);
      // A concurrent request inserts the same invitation right after this one's duplicate check.
      let raced = false;
      const env: CloudEnv = {
        ...seeded,
        DB: sqliteD1(db, undefined, (sql) => {
          if (raced || !sql.includes("FROM collection_collaborators") || !sql.includes("email = ?")) return;
          raced = true;
          db.query(`INSERT INTO collection_collaborators (id, collection_id, owner_id, email, status, created_at, updated_at)
            VALUES ('collab_winner', 'collection_mcp', 'usr_mcp', 'same@example.test', 'pending', ?, ?)`).run(NOW, NOW);
        }),
        EMAIL: { async send(message) { sent.push(message); return { messageId: "test" }; } },
      };

      const response = await handleCloudApiRequest(new Request("https://pinar.test/api/collections/collection_mcp/collaborators", {
        method: "POST", headers: { cookie: web.cookie, "content-type": "application/json" }, body: JSON.stringify({ email: "same@example.test" }),
      }), env);

      assert.equal(raced, true);
      assert.equal(response.status, 409);
      assert.equal(sent.length, 0);
      assert.equal(db.query<{ attempts: number }, []>("SELECT attempts FROM auth_rate_limits WHERE action = 'collection_invite' AND scope_hash = 'usr_mcp'").get()?.attempts, 0);
    } finally {
      db.close();
    }
  });

  test("REST and MCP share a validated account quota and preserve attribution and single email delivery", async () => {
    const db = migratedDatabase();
    try {
      const env = await seedMcpWorkspace(db);
      const sent: unknown[] = [];
      env.EMAIL = { async send(message) { sent.push(message); return { messageId: "test" }; } };
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_manage'",
        JSON.stringify(["collaborators:read", "collaborators:write"]));
      const web = await seedCloudWebSessionForTests({ email: "mcp@example.test", id: "usr_mcp", plan: "pro" }, env);
      const restInvite = (email: string, collectionId = "collection_mcp") => handleCloudApiRequest(new Request(`https://pinar.test/api/collections/${collectionId}/collaborators`, {
        method: "POST", headers: { cookie: web.cookie, "content-type": "application/json" }, body: JSON.stringify({ email }),
      }), env);
      const invite = (email: string, collectionId = "collection_mcp") => callTool(env, "pinar.invite_collaborator", { collectionId, email }, MANAGE_TOKEN);

      assert.equal((await restInvite("bad-email")).status, 400);
      assert.equal((await restInvite("MCP@example.test")).status, 400);
      assert.equal((await restInvite("absent@example.test", "missing")).status, 404);
      db.query("INSERT INTO users (id, email, plan, created_at, updated_at) VALUES ('usr_foreign_collab', 'foreign@example.test', 'pro', ?, ?)").run(NOW, NOW);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES ('project_foreign_collab', 'usr_foreign_collab', 'Foreign', ?, ?)").run(NOW, NOW);
      db.query("INSERT INTO collections (id, project_id, owner_id, name, created_at, updated_at) VALUES ('collection_foreign_collab', 'project_foreign_collab', 'usr_foreign_collab', 'Foreign', ?, ?)").run(NOW, NOW);
      assert.equal((await invite("guest@example.test", "collection_foreign_collab")).text, JSON.stringify({ code: "NOT_FOUND", key: "errors.collection.notFound" }));
      assert.equal((await callTool(env, "pinar.list_collaborators", { collectionId: "collection_foreign_collab" }, MANAGE_TOKEN)).text,
        JSON.stringify({ code: "NOT_FOUND", key: "errors.collection.notFound" }));
      assert.equal((await invite("bad-email")).text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      assert.equal((await invite("MCP@example.test")).text, JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
      assert.equal(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM auth_rate_limits WHERE action = 'collection_invite'").get()?.count, 0);

      const agentInvite = await invite(" Agent@example.test ");
      assert.equal(agentInvite.result.isError, undefined);
      const agentRow = db.query<{ id: string; invited_by_key_id: string | null; revoked_by_key_id: string | null }, []>("SELECT id, invited_by_key_id, revoked_by_key_id FROM collection_collaborators WHERE email = 'agent@example.test'").get();
      assert.ok(agentRow);
      assert.equal(agentRow.invited_by_key_id, "key_manage");
      assert.equal(agentRow.revoked_by_key_id, null);
      assert.equal((await invite("AGENT@example.test")).text, JSON.stringify({ code: "CONFLICT", key: "errors.collaborator.alreadyInvited" }));
      assert.equal((await restInvite("agent@example.test")).status, 409);
      const list = await callTool(env, "pinar.list_collaborators", { collectionId: "collection_mcp" }, MANAGE_TOKEN);
      assert.equal(list.result.isError, undefined);
      const listed: unknown = JSON.parse(list.text);
      assert.deepEqual(listed, { collaborators: [{ id: agentRow.id, email: "agent@example.test", status: "pending", createdAt: NOW, acceptedAt: null, revokedAt: null }] });
      assert.equal((await callTool(env, "pinar.revoke_collaborator", { collectionId: "collection_target", collaboratorId: agentRow.id }, MANAGE_TOKEN)).text,
        JSON.stringify({ code: "NOT_FOUND", key: "errors.collaborator.notFound" }));
      assert.equal((await callTool(env, "pinar.revoke_collaborator", { collectionId: "collection_mcp", collaboratorId: agentRow.id }, MANAGE_TOKEN)).result.isError, undefined);
      assert.deepEqual(db.query("SELECT invited_by_key_id, revoked_by_key_id, status FROM collection_collaborators WHERE id = ?").get(agentRow.id),
        { invited_by_key_id: "key_manage", revoked_by_key_id: "key_manage", status: "revoked" });

      assert.equal((await restInvite("human@example.test")).status, 201);
      const humanRow = db.query<{ id: string }, []>("SELECT id FROM collection_collaborators WHERE email = 'human@example.test'").get();
      assert.ok(humanRow);
      const revoked = await handleCloudApiRequest(new Request(`https://pinar.test/api/collections/collection_mcp/collaborators/${humanRow.id}`, {
        method: "DELETE", headers: { cookie: web.cookie },
      }), env);
      assert.equal(revoked.status, 200);
      assert.deepEqual(db.query("SELECT invited_by_key_id, revoked_by_key_id FROM collection_collaborators WHERE id = ?").get(humanRow.id),
        { invited_by_key_id: null, revoked_by_key_id: null });
      for (let index = 2; index < 20; index++) {
        // The second collection still shares the owner's quota.
        if (index % 2) assert.equal((await restInvite(`guest${index}@example.test`, "collection_target")).status, 201);
        else assert.equal((await invite(`guest${index}@example.test`, "collection_target")).result.isError, undefined);
      }
      assert.equal(sent.length, 20);
      assert.equal(db.query<{ attempts: number }, []>("SELECT attempts FROM auth_rate_limits WHERE action = 'collection_invite' AND scope_hash = 'usr_mcp'").get()?.attempts, 20);
      const limited = await restInvite("rest-over@example.test");
      assert.equal(limited.status, 429);
      assert.equal(limited.headers.get("Retry-After"), "3600");
      assert.deepEqual(await limited.json(), { code: "invitation_rate_limited", error: "Too many invitations" });
      assert.equal((await invite("mcp-over@example.test")).text, JSON.stringify({ code: "RATE_LIMITED", key: "errors.collaborator.rateLimited" }));
      assert.equal(sent.length, 20);
      assert.equal(db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM collection_collaborators").get()?.count, 20);

      setCloudNowForTests("2026-09-26T13:00:00.000Z");
      assert.equal((await invite("next-window@example.test")).result.isError, undefined);
      assert.equal(sent.length, 21);
      assert.equal(db.query<{ attempts: number }, []>("SELECT attempts FROM auth_rate_limits WHERE action = 'collection_invite' AND scope_hash = 'usr_mcp'").get()?.attempts, 1);
    } finally {
      db.close();
    }
  });
});

describe("Cloud MCP code mode surface", () => {
  beforeEach(() => {
    mcpSessions.clear();
    resetCloudMemoryStateForTests();
    setCloudNowForTests(NOW);
  });
  afterEach(() => resetCloudMemoryStateForTests());

  async function rawList(env: CloudEnv, query: string, token = TOKEN) {
    const session = await catalogSession(env, token, query);
    const response = await handleCloudApiRequest(catalogRequest(token, query, "tools/list", undefined, session), env);
    assert.equal(response.status, 200);
    return response.text();
  }

  async function codeClient(env: CloudEnv, token = TOKEN, query = "") {
    const session = await catalogSession(env, token, query);
    async function call(name: string, args: Record<string, unknown>, requestId?: string) {
      const response = await handleCloudApiRequest(catalogRequest(
        token, query, "tools/call", { arguments: args, name }, session,
        requestId === undefined ? {} : { "x-request-id": requestId },
      ), env);
      assert.equal(response.status, 200);
      const result = (await jsonBody(response)).result as { isError?: boolean; content: Array<{ text: string }> };
      return { isError: result.isError, value: JSON.parse(result.content[0].text) };
    }
    return {
      call,
      async execute(js: string, requestId?: string): Promise<CodeModeRunResult> {
        const { isError, value } = await call("pinar.execute", { js }, requestId);
        assert.equal(isError, undefined);
        return value;
      },
      async executeError(js: string, requestId?: string): Promise<CodeModeRunResult> {
        const { isError, value } = await call("pinar.execute", { js }, requestId);
        assert.equal(isError, true, "the call is refused: isError");
        return value;
      },
      async search(query?: string) {
        const { isError, value } = await call("pinar.search", query === undefined ? {} : { query });
        assert.equal(isError, undefined);
        return value as { declarations: string; tools: Array<{ name: string; scriptName: string }> };
      },
    };
  }

  function assertScriptError(result: CodeModeRunResult, code: string, writes: number) {
    assert.equal(result.status, "error");
    assert.equal(result.code, code);
    assert.equal(result.writes, writes);
  }

  test("publishes completed writes and the attempt limit in both code mode handshakes", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      const version = "2026-07-28";
      const requests = [
        catalogRequest(TOKEN, "", "initialize", INITIALIZE_PARAMS),
        catalogRequest(TOKEN, "", "server/discover", {
          _meta: { "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": INITIALIZE_PARAMS.clientInfo, "io.modelcontextprotocol/protocolVersion": version },
        }, undefined, { "mcp-method": "server/discover", "mcp-protocol-version": version }),
      ];
      for (const request of requests) {
        const response = await handleCloudApiRequest(request, env);
        assert.equal(response.status, 200);
        const { instructions } = (await response.json()).result;
        assert.match(instructions, /50 write attempts/);
        assert.match(instructions, /writes.*counts write calls that completed successfully/);
        assert.doesNotMatch(instructions, /dispatched/);
      }
    } finally { db.close(); }
  });

  test("instructions name every key a failing script result really carries", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      const client = await codeClient(env);
      const failed = await client.executeError('return await pinar.renameBatch({ batchId: "missing", label: "Ignored" });');
      const keys = Object.keys(failed).sort();
      assert.deepEqual(keys, ["code", "hostCalls", "message", "status", "writes"]);
      // Extract the documented JSON object from the served code-mode instructions (codeClient's
      // handshake asserts the served text equals CODE_MODE_SERVER_INSTRUCTIONS) and require
      // exactly the keys the real failure payload carries.
      assert.match(CODE_MODE_SERVER_INSTRUCTIONS, /isError/);
      const documented = CODE_MODE_SERVER_INSTRUCTIONS.match(/A failed pinar\.execute script returns a tool result with isError whose text is JSON \{([^}]*)\}/);
      assert.ok(documented, "the served instructions document the script-failure JSON object");
      assert.deepEqual(documented[1].split(",").sort(), keys);
      assert.doesNotMatch(CODE_MODE_SERVER_INSTRUCTIONS, /reports script errors in its result/);
    } finally { db.close(); }
  });

  for (const change of ["key revocation", "issuer revocation", "key expiry", "key expiry during final read"] as const) {
    test(`refuses per-call authorization change: ${change}`, async () => {
      const db = migratedDatabase();
      try {
        const base = await seedMcpWorkspace(db);
        let token = MANAGE_TOKEN;
        if (change === "issuer revocation") {
          const issuer = await createAgentKey(base, {
            accountId: "usr_mcp", id: "key_issuer", name: "Issuer fixture", now: NOW,
            expiresAt: LATER, parentKeyId: null, permission: "read", resourceType: "account", resourceId: null,
            scopes: ["api_keys:write", "batches:write"],
          });
          assert.ok(issuer);
          const child = await createAgentKey(base, {
            accountId: "usr_mcp", id: "key_child", name: "Child fixture", now: NOW,
            expiresAt: LATER, parentKeyId: issuer.key.id, permission: "read", resourceType: "account", resourceId: null,
            scopes: ["batches:write"],
          });
          assert.ok(child);
          token = child.token;
          // Isolate the issuer check from the database's usual child revocation.
          db.exec("DROP TRIGGER agent_api_keys_revoke_children");
        }

        const script = 'return await pinar.createBatch({ label: "Fixture batch" });';
        let keyReads = 0;
        let changed = false;
        const env: CloudEnv = {
          ...base,
          PINAR_MCP_CODE_MODE: "on",
          DB: sqliteD1(db, undefined, (sql, row) => {
            if (sql.includes("FROM agent_api_keys k") && row) keyReads++;
            const atChange = change === "key expiry during final read"
              ? keyReads === 3 && sql.includes("FROM agent_api_keys k")
              : keyReads === 2 && sql === "SELECT * FROM users WHERE id = ?";
            if (changed || !atChange) return;
            changed = true;
            if (change === "key expiry" || change === "key expiry during final read") {
              setCloudNowForTests(LATER);
            } else {
              db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ?")
                .run(NOW, change === "issuer revocation" ? "key_issuer" : "key_manage");
            }
          }),
        };
        // Use the same script without a state change to prove the tool is available.
        const control = await codeClient({ ...base, PINAR_MCP_CODE_MODE: "on" }, token);
        const accepted = await control.execute(script);
        assert.equal(accepted.status, "ok");
        assert.equal(accepted.writes, 1);
        const before = db.query("SELECT id, label FROM batches").all();

        const client = await codeClient(env, token);
        keyReads = 0; // Skip the handshake and count admission, then per-call lookup.
        const refused = await client.executeError(script);
        assert.equal(changed, true);
        assertScriptError(refused, "UNAUTHORIZED", 0);
        assert.equal(refused.hostCalls, 1);
        assert.deepEqual(db.query("SELECT id, label FROM batches").all(), before);
        if (change === "issuer revocation") {
          assert.deepEqual(db.query("SELECT revoked_at FROM agent_api_keys WHERE id = 'key_child'").get(), { revoked_at: null });
        }
      } finally { db.close(); }
    });
  }

  test("dispatches a script call while its usage update is pending", async () => {
    const db = migratedDatabase();
    const usageGate = Promise.withResolvers<void>();
    const pendingUsage: Promise<unknown>[] = [];
    try {
      const base = await seedMcpWorkspace(db);
      let keyReads = 0;
      let holdUsage = false;
      const env: CloudEnv = {
        ...base,
        PINAR_MCP_CODE_MODE: "on",
        DB: sqliteD1(db, undefined, (sql) => {
          if (sql.includes("FROM agent_api_keys k") && ++keyReads === 3) {
            setCloudNowForTests(LATER2);
            holdUsage = true;
          }
        }, (sql) => holdUsage && sql.includes("UPDATE agent_api_keys SET last_used_at") ? usageGate.promise : undefined),
      };
      const session = await catalogSession(env, MANAGE_TOKEN, "");
      const response = await handleCloudApiRequest(catalogRequest(MANAGE_TOKEN, "", "tools/call", {
        name: "pinar.execute", arguments: { js: 'return await pinar.createBatch({ label: "While usage is pending" });' },
      }, session), env, { waitUntil: (promise) => { pendingUsage.push(promise); } });
      assert.equal(response.status, 200);
      const result = (await response.json()).result;
      assert.equal(result.isError, undefined);
      assert.equal(JSON.parse(result.content[0].text).writes, 1);
      assert.equal(pendingUsage.length, 1);
      const lastUsed = () => db.query("SELECT last_used_at FROM agent_api_keys WHERE id = 'key_manage'").get();
      assert.deepEqual(lastUsed(), { last_used_at: NOW });
      usageGate.resolve();
      await Promise.all(pendingUsage);
      assert.deepEqual(lastUsed(), { last_used_at: LATER2 });
    } finally {
      usageGate.resolve();
      await Promise.allSettled(pendingUsage);
      db.close();
    }
  });

  test("reports completed writes when a later write fails", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      const client = await codeClient(env, MANAGE_TOKEN);
      const result = await client.executeError(`
        await pinar.createBatch({ label: "Completed" });
        await pinar.renameBatch({ batchId: "missing", label: "Ignored" });
      `);
      assertScriptError(result, "script_error", 1);
      assert.equal(result.hostCalls, 2);
      assert.deepEqual(db.query("SELECT label FROM batches").all(), [{ label: "Completed" }]);
    } finally { db.close(); }
  });

  for (const change of ["revocation", "expiry", "issuer revocation", "plan change", "scope change"] as const) {
    test(`rechecks ${change} before the next script dispatch`, async () => {
      const db = migratedDatabase();
      try {
        const base = await seedMcpWorkspace(db);
        let token = MANAGE_TOKEN;
        let keyId = "key_manage";
        if (change === "issuer revocation") {
          const issuer = await createAgentKey(base, {
            accountId: "usr_mcp", id: "key_issuer", name: "Issuer fixture", now: NOW,
            expiresAt: LATER, parentKeyId: null, permission: "read", resourceType: "account", resourceId: null,
            scopes: ["api_keys:write", "batches:write"],
          });
          assert.ok(issuer);
          const child = await createAgentKey(base, {
            accountId: "usr_mcp", id: "key_child", name: "Child fixture", now: NOW,
            expiresAt: LATER, parentKeyId: issuer.key.id, permission: "read", resourceType: "account", resourceId: null,
            scopes: ["batches:write"],
          });
          assert.ok(child);
          token = child.token;
          keyId = child.key.id;
        }
        let changed = false;
        const env: CloudEnv = {
          ...base,
          PINAR_MCP_CODE_MODE: "on",
          DB: sqliteD1(db, undefined, (sql, row) => {
            if (changed || !sql.includes("WHERE b.id = ? AND b.user_id = ?") || row?.label !== "Completed") return;
            changed = true;
            switch (change) {
              case "revocation":
              case "issuer revocation":
                db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ?")
                  .run(NOW, change === "revocation" ? keyId : "key_issuer");
                break;
              case "expiry":
                setCloudNowForTests(LATER);
                break;
              case "plan change":
                db.query("UPDATE users SET plan = 'free' WHERE id = 'usr_mcp'").run();
                break;
              case "scope change":
                replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = ?", JSON.stringify(["batches:read"]), keyId);
                break;
            }
          }),
        };
        const client = await codeClient(env, token);
        assert.ok((await client.search()).tools.some(({ name }) => name === "pinar.create_batch"));
        const attempts = () => db.query<{ attempts: number }, [string]>(
          "SELECT attempts FROM auth_rate_limits WHERE action = 'agent_key_mcp' AND scope_hash = ?",
        ).get(keyId)?.attempts ?? 0;
        const before = attempts();
        const result = await client.executeError(`
          await pinar.createBatch({ label: "Completed" });
          await pinar.createBatch({ label: "Refused" });
        `);
        assert.equal(changed, true);
        assertScriptError(result, change === "scope change" ? "script_error" : "UNAUTHORIZED", 1);
        assert.equal(result.hostCalls, 2);
        assert.equal(attempts(), before + 1);
        assert.deepEqual(db.query("SELECT label FROM batches").all(), [{ label: "Completed" }]);
        if (change !== "scope change") {
          const direct = await handleCloudApiRequest(request({ id: 1, jsonrpc: "2.0", method: "tools/list" }, token), base);
          assert.equal(direct.status, 401);
          assert.equal(result.status, "error");
          assert.deepEqual(JSON.parse(result.message), await direct.json());
        }
      } finally { db.close(); }
    });
  }

  test("the switch is off unless PINAR_MCP_CODE_MODE is exactly on", async () => {
    const db = migratedDatabase();
    try {
      const base = await seedMcpWorkspace(db);
      const off = await rawList(base, "");
      const offTools = cloudCatalogTools(JSON.parse(off));
      assert.deepEqual(offTools.map((tool) => tool.name).sort(), [...EXPECTED_READ_TOOLS].sort());
      for (const value of ["true", "ON", "1", "on "]) {
        assert.equal(await rawList({ ...base, PINAR_MCP_CODE_MODE: value }, ""), off, value);
      }
      const on = cloudCatalogTools(JSON.parse(await rawList({ ...base, PINAR_MCP_CODE_MODE: "on" }, "")));
      assert.deepEqual(on.map((tool) => tool.name), ["pinar.search", "pinar.execute"]);
      assert.match(on[1].description, /reads and writes.*50 write attempts.*not transactional.*writes counts write calls that completed successfully/);
    } finally { db.close(); }
  });

  test("a full-scope key discovers every write in the script catalog and no direct tools", async () => {
    const db = migratedDatabase();
    try {
      const base = await seedMcpWorkspace(db);
      const env: CloudEnv = { ...base, PINAR_MCP_CODE_MODE: "on" };
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_mcp'", JSON.stringify(AGENT_SCOPES));
      assert.deepEqual(cloudCatalogTools(JSON.parse(await rawList(env, ""))).map((tool) => tool.name), ["pinar.search", "pinar.execute"]);
      const client = await codeClient(env);
      const directNames = cloudCatalogTools(JSON.parse(await rawList(base, ""))).map((tool) => tool.name);
      const search = await client.search();
      assert.deepEqual(search.tools.map((tool) => tool.name), directNames);
      for (const name of Object.keys(CLOUD_WRITE_TOOLS)) assert.ok(search.tools.some((tool) => tool.name === name), name);
      assert.deepEqual((await client.search("CREATEPROJECT")).tools.map((tool) => tool.name), ["pinar.create_project"]);
      for (const name of ["pinar.key_scope", "pinar.list_api_keys", "pinar.create_project"]) {
        assert.deepEqual(await client.call(name, {}), { isError: true, value: { code: "NOT_FOUND", key: "errors.mcp.unknownTool" } });
      }
      assert.match(CODE_MODE_SERVER_INSTRUCTIONS, /pinar\.search.*pinar\.execute.*50 write attempts.*not transactional/);
    } finally { db.close(); }
  });

  test("the protocol advertises no tools capability when the cloud script catalog is empty", async () => {
    // Valid cloud keys always have core/key_scope. Supply an empty catalog
    // directly to the MCP adapter to exercise this fallback over the wire.
    const handlers = { ...codeModeMcpHandlers({
      callTool: async () => assert.fail("an empty catalog cannot dispatch"),
      isRead: () => false,
      surface: "cloud",
      tools: [],
    }), portableLegacySessions: true };
    const initialize = await handleMcpProtocolRequest(catalogRequest(TOKEN, "", "initialize", INITIALIZE_PARAMS), handlers);
    assert.equal(initialize.status, 200);
    const session = initialize.headers.get("mcp-session-id");
    assert.ok(session);
    const handshake = (await jsonBody(initialize)).result as { capabilities: Record<string, unknown> };
    assert.equal(handshake.capabilities.tools, undefined);
    const list = await handleMcpProtocolRequest(catalogRequest(TOKEN, "", "tools/list", undefined, session), handlers);
    assert.equal(list.status, 200);
    assert.deepEqual(await jsonBody(list), {
      jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" },
    });
  });

  test("an admin-only key runs administrative reads in the script catalog", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      const query = "?toolsets=api_keys,collaborators";
      replaceKeyFixture(db, "UPDATE agent_api_keys SET scopes = ? WHERE id = 'key_mcp'", JSON.stringify(["api_keys:read", "collaborators:read"]));
      assert.deepEqual(cloudCatalogTools(JSON.parse(await rawList(env, query))).map((tool) => tool.name), ["pinar.search", "pinar.execute"]);
      const client = await codeClient(env, TOKEN, query);
      assert.deepEqual((await client.search()).tools.map((tool) => tool.name).sort(), [
        "pinar.key_scope", "pinar.list_api_key_audit", "pinar.list_api_keys", "pinar.list_collaborators",
      ]);
      const result = await client.execute(`return {
        resourceType: (await pinar.keyScope({})).resourceType,
        keys: await pinar.listApiKeys({}),
        audit: await pinar.listApiKeyAudit({}),
        collaborators: await pinar.listCollaborators({ collectionId: "collection_mcp" }),
      };`);
      assert.equal(result.status, "ok");
      assert.equal(result.hostCalls, 4);
      assert.equal(result.writes, 0);
      assert.equal((result.value as { resourceType: string }).resourceType, "account");
    } finally { db.close(); }
  });

  test("scope and toolset restrictions omit project writes and leave storage unchanged", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      for (const [token, query] of [[TOKEN, ""], [MANAGE_TOKEN, "?toolsets=sessions"]]) {
        const client = await codeClient(env, token, query);
        assert.deepEqual((await client.search()).tools.filter((tool) => ["pinar.create_project", "pinar.delete_project"].includes(tool.name)), []);
        assertScriptError(await client.executeError('return await pinar.createProject({ name: "Excluded" });'), "invalid_call", 0);
        assertScriptError(await client.executeError('return await pinar.deleteProject({ projectId: "project_mcp" });'), "invalid_call", 0);
        assert.deepEqual(db.query("SELECT id, name FROM projects ORDER BY id").all(), [{ id: "project_mcp", name: "MCP project" }]);
      }
      const allowed = await codeClient(env, MANAGE_TOKEN);
      const result = await allowed.execute('return await pinar.createProject({ name: "Permitted" });');
      assert.equal(result.status, "ok");
      assert.equal(result.writes, 1);
      const project = (result.value as { project: { id: string; name: string } }).project;
      assert.equal(project.name, "Permitted");
      assert.ok(db.query("SELECT id FROM projects WHERE id = ?").get(project.id));
    } finally { db.close(); }
  });

  test("resource-bound legacy keys keep account-only writes refused and reads bound to their resource", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      const scopedToken = `pak_${"c".repeat(43)}`;
      db.query(
        "INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix, resource_type, resource_id, permission, expires_at, created_at) "
          + "VALUES (?, ?, ?, ?, ?, 'collection', ?, 'manage', ?, ?)",
      ).run("key_collection", "usr_mcp", "Legacy collection key", await sha256(scopedToken), scopedToken.slice(0, 12), "collection_mcp", LATER, NOW);
      const client = await codeClient(env, scopedToken);
      assert.ok((await client.search()).tools.some((tool) => tool.name === "pinar.create_project"));
      assertScriptError(await client.executeError('return await pinar.createProject({ name: "Outside collection" });'), "script_error", 0);
      assert.equal(db.query("SELECT id FROM projects WHERE name = ?").get("Outside collection"), null);

      const own = await client.execute('return await pinar.listSessions({ collectionId: "collection_mcp", limit: 1 });');
      assert.equal(own.status, "ok");
      assert.deepEqual((own.value as { sessions: Array<{ id: string }> }).sessions.map((item) => item.id), ["session_mcp"]);
      assertScriptError(await client.executeError('return await pinar.listSessions({ collectionId: "collection_target" });'), "script_error", 0);
    } finally { db.close(); }
  });

  test("an account key can change its own project and a foreign project stays unchanged", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      db.query("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES (?, ?, 'pro', 1, 'active', ?, ?)")
        .run("usr_foreign", "foreign@example.test", NOW, NOW);
      db.query("INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("project_foreign", "usr_foreign", "Foreign project", NOW, NOW);
      const client = await codeClient(env, MANAGE_TOKEN);
      assertScriptError(await client.executeError('return await pinar.renameProject({ projectId: "project_foreign", name: "Rejected rename" });'), "script_error", 0);
      assert.equal((await client.execute('return await pinar.renameProject({ projectId: "project_mcp", name: "Own rename" });')).status, "ok");
      assert.deepEqual(db.query("SELECT name FROM projects ORDER BY id").all(), [{ name: "Foreign project" }, { name: "Own rename" }]);
    } finally { db.close(); }
  });

  test("script child-key creation retains the parent's scope containment", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      const issuer = await createAgentKey(env, {
        accountId: "usr_mcp", id: "key_issuer", name: "Issuer fixture", now: NOW, expiresAt: LATER,
        parentKeyId: null, permission: "read", resourceType: "account", resourceId: null,
        scopes: ["api_keys:write", "projects:read"],
      });
      assert.ok(issuer);
      const client = await codeClient(env, issuer.token);
      for (const scope of ["projects:write", "api_keys:write"]) {
        assertScriptError(await client.executeError(`return await pinar.createApiKey({ name: "Excluded child", scopes: ["${scope}"], expiresAt: "${LATER}" });`), "script_error", 0);
      }
      assert.deepEqual(db.query("SELECT id FROM agent_api_keys WHERE parent_key_id = ?").all(issuer.key.id), []);
      const allowed = await client.execute(`const child = await pinar.createApiKey({ name: "Contained child", scopes: ["projects:read"], expiresAt: "${LATER}" });
        return { parentKeyId: child.metadata.parentKeyId, hasKey: typeof child.key === "string" };`);
      assert.equal(allowed.status, "ok");
      assert.deepEqual(allowed.value, { parentKeyId: issuer.key.id, hasKey: true });
      assert.deepEqual(db.query("SELECT name FROM agent_api_keys WHERE parent_key_id = ?").all(issuer.key.id), [{ name: "Contained child" }]);
    } finally { db.close(); }
  });

  test("the 51st script write is refused and the first 50 remain committed", async () => {
    const db = migratedDatabase();
    try {
      const env: CloudEnv = { ...await seedMcpWorkspace(db), PINAR_MCP_CODE_MODE: "on" };
      const client = await codeClient(env, MANAGE_TOKEN);
      const result = await client.executeError(`for (let i = 1; i <= 51; i++) await pinar.createBatch({ label: "Script batch " + i });`);
      assertScriptError(result, "write_limit", 50);
      assert.equal(result.hostCalls, 51);
      assert.deepEqual(db.query("SELECT label FROM batches WHERE label LIKE 'Script batch %'").all().map((row) => (row as { label: string }).label).sort(),
        Array.from({ length: 50 }, (_, i) => "Script batch " + (i + 1)).sort());
    } finally { db.close(); }
  });

  test("script reads and writes log each inner tool and match the direct write format", async () => {
    const db = migratedDatabase();
    const info = console.info;
    const logs: string[] = [];
    console.info = (message: string) => { logs.push(message); };
    try {
      const base = await seedMcpWorkspace(db);
      const env: CloudEnv = { ...base, PINAR_MCP_CODE_MODE: "on" };
      const query = "?toolsets=batches";
      const client = await codeClient(env, MANAGE_TOKEN, query);
      const direct = await codeClient(base, MANAGE_TOKEN, query);
      const result = await client.execute(`await pinar.keyScope({});
        const batch = await pinar.createBatch({ label: "Script label" });
        return batch;`, "script-request");
      assert.equal(result.status, "ok");
      assert.equal(result.writes, 1);
      assert.equal((await direct.call("pinar.create_batch", { label: "Direct label" }, "direct-request")).isError, undefined);
      const requestLines = logs.filter((line) => line.startsWith("mcp request") && line.includes('tool="pinar.create_batch"'));
      assert.equal(requestLines.length, 2);
      assert.match(requestLines[0], /toolsets="batches,core".*key="key_manage".*request="script-request" via="pinar.execute"$/);
      assert.equal(requestLines[0].replace('request="script-request" via="pinar.execute"', 'request="direct-request"'), requestLines[1]);
      assert.equal(logs.filter((line) => /^mcp tool "pinar\.create_batch" ok \d+$/.test(line)).length, 2);
      assert.equal(logs.filter((line) => line.includes('tool="pinar.key_scope"') && line.endsWith('request="script-request" via="pinar.execute"')).length, 1);
      assert.equal(logs.filter((line) => /^mcp tool "pinar\.key_scope" ok \d+$/.test(line)).length, 1);
      assert.equal(logs.filter((line) => line.includes('tool="pinar.execute"') && line.endsWith('request="script-request"')).length, 1);
      assertScriptError(await client.executeError('return await pinar.renameBatch({ batchId: "missing", label: "Ignored" });', "denied-request"), "script_error", 0);
      assert.equal(logs.filter((line) => line.includes('tool="pinar.rename_batch"') && line.endsWith('request="denied-request" via="pinar.execute"')).length, 1);
      assert.equal(logs.filter((line) => /^mcp tool "pinar\.rename_batch" error \d+$/.test(line)).length, 1);
      const before = logs.length;
      assert.equal((await client.execute("return 1;", "zero-request")).writes, 0);
      assert.ok(!logs.slice(before).some((line) => line.includes('via="pinar.execute"')));
    } finally {
      console.info = info;
      db.close();
    }
  });
});
