import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

test("0038 stores nullable auth context and indexes event creation time", () => {
  const db = new Database(":memory:");
  const migration = readFileSync(new URL("0038_auth_events.sql", import.meta.url), "utf8");
  try {
    db.exec(migration);

    db.query("INSERT INTO auth_events (id, created_at, event, transport) VALUES (?, ?, ?, ?)")
      .run("aev_test", "2026-10-28T12:00:00.000Z", "email_code_invalid", "form");

    expect(db.query("SELECT * FROM auth_events").get()).toEqual({
      challenge_id: null,
      created_at: "2026-10-28T12:00:00.000Z",
      event: "email_code_invalid",
      id: "aev_test",
      recipient_domain: null,
      transport: "form",
      user_id: null,
    });
    expect(db.query<{ name: string }, []>("PRAGMA index_list(auth_events)").all()
      .some((index) => index.name === "idx_auth_events_created_at")).toBe(true);
    expect(() => db.exec(migration)).not.toThrow();
  } finally {
    db.close();
  }
});
