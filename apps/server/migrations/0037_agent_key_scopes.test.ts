import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { scopesForLegacyPermission } from "../src/lib/agent-scopes";
import { type AgentKeyDatabase, type AgentKeyPermission, listAgentKeys } from "../src/server/agent-keys";

const directory = new URL("./", import.meta.url);
const migration = readFileSync(new URL("0037_agent_key_scopes.sql", directory), "utf8");
const permissions: AgentKeyPermission[] = ["read", "manage", "share", "full"];

function sqliteKeys(db: Database): AgentKeyDatabase {
  return {
    prepare(query) {
      let params: (string | null)[] = [];
      const statement = {
        bind(...values: unknown[]) {
          params = values.map((value) => {
            if (value === null || typeof value === "string") return value;
            throw new Error("Unexpected fixture binding");
          });
          return statement;
        },
        async all() {
          return { results: db.query<Record<string, unknown>, (string | null)[]>(query).all(...params) };
        },
        async first() {
          return db.query<Record<string, unknown>, (string | null)[]>(query).get(...params);
        },
        async run() {
          const result = db.query(query).run(...params);
          return { meta: { changes: result.changes } };
        },
      };
      return statement;
    },
  };
}

test("0037 backfills every legacy permission in parity with TypeScript and reads old-binary inserts", async () => {
  const db = new Database(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < "0037").sort()) {
      db.exec(readFileSync(new URL(file, directory), "utf8"));
    }
    db.query(`INSERT INTO users (id,email,plan,billing_status,created_at,updated_at)
      VALUES ('owner','owner@example.test','pro','active','2026-10-01','2026-10-01')`).run();
    const insert = db.query(`INSERT INTO agent_api_keys
      (id,account_id,name,token_hash,token_prefix,resource_type,permission,expires_at,created_at)
      VALUES (?,'owner','Legacy',?, 'pak_legacy','account',?,'2026-12-01','2026-10-01')`);
    for (const permission of permissions) insert.run(permission, `hash-${permission}`, permission);

    db.exec(migration);

    for (const permission of permissions) {
      const row = db.query<{ scopes: string }, [string]>("SELECT scopes FROM agent_api_keys WHERE id = ?").get(permission);
      expect(row?.scopes).toBe(JSON.stringify(scopesForLegacyPermission(permission)));
      insert.run(`old-${permission}`, `old-hash-${permission}`, permission);
    }
    // The current reader also needs the later, additive migrations.
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql") && name > "0037_agent_key_scopes.sql").sort()) {
      db.exec(readFileSync(new URL(file, directory), "utf8"));
    }
    const keys = await listAgentKeys({ DB: sqliteKeys(db) }, "owner");
    for (const permission of permissions) {
      expect(keys.find((key) => key.id === `old-${permission}`)?.scopes).toEqual(scopesForLegacyPermission(permission));
    }
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
});
