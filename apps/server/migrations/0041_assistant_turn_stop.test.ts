import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";

test("0041 preserves existing messages, extends status and keeps the active-turn index and cascade", () => {
  const db = new Database(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    const directory = new URL("./", import.meta.url);
    for (const name of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < "0041").sort()) {
      db.exec(readFileSync(new URL(name, directory), "utf8"));
    }
    db.exec("INSERT INTO users (id, email, created_at, updated_at) VALUES ('u', 'u@example.test', 'now', 'now'); INSERT INTO assistant_threads VALUES ('thread', 'u', 'Title', 'now', 'now')");
    db.exec("INSERT INTO assistant_messages VALUES ('old', 'thread', 'u', 'assistant', 'Saved answer', 'final', NULL, 'now', NULL)");

    db.exec(readFileSync(new URL("0041_assistant_turn_stop.sql", directory), "utf8"));

    expect(db.query("SELECT text, status, stop_requested_at, usage_input_tokens, usage_output_tokens FROM assistant_messages WHERE id = 'old'").get()).toEqual({ text: "Saved answer", status: "final", stop_requested_at: null, usage_input_tokens: null, usage_output_tokens: null });
    db.exec("INSERT INTO assistant_messages (id, thread_id, owner_id, role, text, status, created_at) VALUES ('active', 'thread', 'u', 'assistant', '', 'running', 'now')");
    expect(() => db.exec("INSERT INTO assistant_messages (id, thread_id, owner_id, role, text, status, created_at) VALUES ('second', 'thread', 'u', 'assistant', '', 'running', 'now')")).toThrow();
    db.exec("UPDATE assistant_messages SET stop_requested_at = 'later', status = 'stopped', text = 'Partial', usage_input_tokens = 7, usage_output_tokens = 11 WHERE id = 'active'");
    expect(db.query("SELECT usage_input_tokens, usage_output_tokens FROM assistant_messages WHERE id = 'active'").get()).toEqual({ usage_input_tokens: 7, usage_output_tokens: 11 });
    db.exec("INSERT INTO assistant_messages (id, thread_id, owner_id, role, text, status, created_at) VALUES ('second', 'thread', 'u', 'assistant', '', 'running', 'now')");
    expect(() => db.exec("UPDATE assistant_messages SET status = 'invalid'")).toThrow();
    db.exec("DELETE FROM assistant_threads WHERE id = 'thread'");
    expect(db.query("SELECT id FROM assistant_messages").all()).toEqual([]);
  } finally { db.close(); }
});
