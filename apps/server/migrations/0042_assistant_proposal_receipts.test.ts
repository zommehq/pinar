import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";

function migratedTo0041(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("./", import.meta.url);
  for (const name of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < "0042").sort()) {
    db.exec(readFileSync(new URL(name, directory), "utf8"));
  }
  db.exec("INSERT INTO users (id, email, created_at, updated_at) VALUES ('u', 'u@example.test', 'now', 'now'); INSERT INTO assistant_threads VALUES ('thread', 'u', 'Title', 'now', 'now')");
  db.exec(`INSERT INTO assistant_proposals (id, thread_id, owner_id, message_id, tool, args_json, display_json, summary, risk, fingerprint, status, created_at, expires_at, updated_at)
    VALUES ('apr', 'thread', 'u', 'amg', 'pinar.move_session', '{}', '{}', 'Move', 'reversible', 'f', 'executing', 'now', 'later', 'now')`);
  return db;
}

const apply0042 = (db: Database) => db.exec(readFileSync(new URL("0042_assistant_proposal_receipts.sql", new URL("./", import.meta.url)), "utf8"));

test("0042 adds proposal receipts: one per proposal, phase and item, only for a stored proposal, gone with it", () => {
  // ARRANGE
  const db = migratedTo0041();
  try {
    const insert = "INSERT INTO assistant_proposal_receipts (proposal_id, owner_id, phase, item, intent_json, undo_json, created_at) VALUES (?, 'u', ?, ?, ?, ?, 'now') ON CONFLICT (proposal_id, phase, item) DO NOTHING";

    // ACT
    apply0042(db);
    db.run(insert, ["apr", "execute", "", '{"result":{"ok":true}}', '{"calls":[],"postFingerprint":"p"}']);
    db.run(insert, ["apr", "execute", "", null, null]);
    db.run(insert, ["apr", "execute", "session_2", null, null]);
    db.run(insert, ["apr", "undo", "0", null, null]);

    // ASSERT
    expect(db.query("SELECT phase, item, intent_json, undo_json FROM assistant_proposal_receipts ORDER BY phase, item").all()).toEqual([
      { intent_json: '{"result":{"ok":true}}', item: "", phase: "execute", undo_json: '{"calls":[],"postFingerprint":"p"}' },
      { intent_json: null, item: "session_2", phase: "execute", undo_json: null },
      { intent_json: null, item: "0", phase: "undo", undo_json: null },
    ]);
    expect(() => db.run(insert, ["apr_missing", "execute", "", null, null])).toThrow();
    expect(() => db.run(insert, ["apr", "redo", "", null, null])).toThrow();
    db.exec("DELETE FROM assistant_threads WHERE id = 'thread'");
    expect(db.query("SELECT COUNT(*) AS count FROM assistant_proposal_receipts").get()).toEqual({ count: 0 });
  } finally {
    db.close();
  }
});

test("0042 adds the proposal lease, null on existing proposals, and an effect guard table that refuses every row it would hold", () => {
  // ARRANGE
  const db = migratedTo0041();
  try {
    // ACT
    apply0042(db);

    // ASSERT
    expect(db.query("SELECT lease_id FROM assistant_proposals WHERE id = 'apr'").get()).toEqual({ lease_id: null });
    db.exec("UPDATE assistant_proposals SET lease_id = 'als_1' WHERE id = 'apr'");
    expect(db.query("SELECT lease_id FROM assistant_proposals WHERE id = 'apr'").get()).toEqual({ lease_id: "als_1" });
    expect(() => db.exec("INSERT INTO assistant_effect_guards (ok) SELECT 0")).toThrow(/assistant_effect_guard/);
    expect(() => db.exec("INSERT INTO assistant_effect_guards (ok) SELECT 2")).toThrow(/assistant_state_guard/);
    db.exec("INSERT INTO assistant_effect_guards (ok) SELECT 0 WHERE 0");
    expect(db.query("SELECT COUNT(*) AS count FROM assistant_effect_guards").get()).toEqual({ count: 0 });
  } finally {
    db.close();
  }
});
