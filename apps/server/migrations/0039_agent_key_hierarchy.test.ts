import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("0039_agent_key_hierarchy.sql", import.meta.url), "utf8");
const NOW = "2026-10-28T12:00:00.000Z";

function database() {
  const db = new Database(":memory:");
  db.exec(readFileSync(new URL("0025_agent_api_keys.sql", import.meta.url), "utf8"));
  db.exec("ALTER TABLE agent_api_keys ADD COLUMN scopes TEXT");
  return db;
}

function insert(db: Database, id: string) {
  db.query(`INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix,
    resource_type, permission, expires_at, created_at, scopes)
    VALUES (?, 'owner', 'Fixture', ?, 'fixture', 'account', 'read', '2027-01-01T00:00:00.000Z', ?, '[]')`)
    .run(id, crypto.randomUUID(), NOW);
}

test("0039 preserves old keys, audits old-binary writes and adds hierarchy indexes", () => {
  const db = database();
  try {
    insert(db, "existing");
    db.exec(migration);
    expect(db.query("SELECT parent_key_id FROM agent_api_keys WHERE id = 'existing'").get()).toEqual({ parent_key_id: null });
    expect(db.query("SELECT * FROM agent_api_key_audit_events").all()).toEqual([]);

    insert(db, "new");
    db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = 'new'").run(NOW);
    db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = 'new'").run(NOW);

    expect(db.query("SELECT key_id, parent_key_id, action, created_at FROM agent_api_key_audit_events ORDER BY action").all()).toEqual([
      { key_id: "new", parent_key_id: null, action: "created", created_at: NOW },
      { key_id: "new", parent_key_id: null, action: "revoked", created_at: NOW },
    ]);
    expect(db.query<{ name: string }, []>("PRAGMA table_info(agent_api_key_audit_events)").all().map((row) => row.name))
      .toEqual(["id", "account_id", "key_id", "parent_key_id", "action", "created_at"]);
    expect(db.query<{ name: string }, []>("PRAGMA index_list(agent_api_keys)").all().some((row) => row.name === "idx_agent_api_keys_parent")).toBe(true);
    expect(db.query<{ name: string }, []>("PRAGMA index_list(agent_api_key_audit_events)").all().some((row) => row.name === "idx_agent_api_key_audit_account")).toBe(true);
  } finally { db.close(); }
});

test("0039 audit is append-only and authority cannot grow or revive", () => {
  const db = database();
  try {
    db.exec(migration);
    insert(db, "key");
    for (const statement of ["UPDATE agent_api_key_audit_events SET action = 'revoked'", "DELETE FROM agent_api_key_audit_events"]) {
      expect(() => db.exec(statement)).toThrow("append-only");
    }
    for (const assignment of [
      "account_id = 'other'", "token_hash = 'changed'", "token_prefix = 'changed'",
      "resource_type = 'session', resource_id = 'session'", "resource_id = 'session'", "permission = 'full'",
      "scopes = '[\"api_keys:write\"]'", "parent_key_id = 'parent'", "created_at = 'changed'",
      "expires_at = '2028-01-01T00:00:00.000Z'",
    ]) expect(() => db.exec(`UPDATE agent_api_keys SET ${assignment} WHERE id = 'key'`)).toThrow("immutable");
    db.exec("UPDATE agent_api_keys SET expires_at = '2026-12-01T00:00:00.000Z', name = 'Renamed', last_used_at = '2026-11-01'");
    db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = 'key'").run(NOW);
    for (const value of [null, "2026-11-01T00:00:00.000Z"]) {
      expect(() => db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = 'key'").run(value)).toThrow("immutable");
    }
  } finally { db.close(); }
});

test("0039 cascades a parent revocation written by a binary that predates the hierarchy", () => {
  const db = database();
  try {
    db.exec(migration);
    insert(db, "parent");
    insert(db, "other");
    for (const [id, parent] of [["child_a", "parent"], ["child_b", "parent"], ["child_other", "other"]]) {
      db.query(`INSERT INTO agent_api_keys (id, account_id, name, token_hash, token_prefix,
        resource_type, permission, expires_at, created_at, scopes, parent_key_id)
        VALUES (?, 'owner', 'Child', ?, 'fixture', 'account', 'read', '2027-01-01T00:00:00.000Z', ?, '[]', ?)`)
        .run(id, crypto.randomUUID(), NOW, parent);
    }

    // The 0.9.5 revoke statement knows nothing about children.
    db.query("UPDATE agent_api_keys SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL").run(NOW, "parent", "owner");

    expect(db.query("SELECT id, revoked_at FROM agent_api_keys ORDER BY id").all()).toEqual([
      { id: "child_a", revoked_at: NOW },
      { id: "child_b", revoked_at: NOW },
      { id: "child_other", revoked_at: null },
      { id: "other", revoked_at: null },
      { id: "parent", revoked_at: NOW },
    ]);
    expect(db.query("SELECT key_id FROM agent_api_key_audit_events WHERE action = 'revoked' ORDER BY key_id").all())
      .toEqual([{ key_id: "child_a" }, { key_id: "child_b" }, { key_id: "parent" }]);
  } finally {
    db.close();
  }
});
