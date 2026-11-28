import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

test("0040 adds nullable attribution without coupling invitations to API keys", () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY); CREATE TABLE collections (id TEXT PRIMARY KEY)");
    db.exec(readFileSync(new URL("0022_collection_collaborators.sql", import.meta.url), "utf8"));
    db.exec("INSERT INTO collection_collaborators (id, collection_id, owner_id, email, created_at, updated_at) VALUES ('old', 'col', 'owner', 'old@example.test', 'now', 'now')");

    db.exec(readFileSync(new URL("0040_collaborator_attribution.sql", import.meta.url), "utf8"));

    expect(db.query("SELECT invited_by_key_id, revoked_by_key_id FROM collection_collaborators WHERE id = 'old'").get())
      .toEqual({ invited_by_key_id: null, revoked_by_key_id: null });
    // Old binaries can continue inserting without the new columns.
    db.exec("INSERT INTO collection_collaborators (id, collection_id, owner_id, email, created_at, updated_at) VALUES ('human', 'col', 'owner', 'human@example.test', 'now', 'now')");
    db.exec("UPDATE collection_collaborators SET invited_by_key_id = 'deleted-key', revoked_by_key_id = 'other-key' WHERE id = 'old'");
    expect(db.query("SELECT invited_by_key_id, revoked_by_key_id FROM collection_collaborators WHERE id = 'old'").get())
      .toEqual({ invited_by_key_id: "deleted-key", revoked_by_key_id: "other-key" });
    expect(db.query("SELECT invited_by_key_id, revoked_by_key_id FROM collection_collaborators WHERE id = 'human'").get())
      .toEqual({ invited_by_key_id: null, revoked_by_key_id: null });
  } finally {
    db.close();
  }
});
