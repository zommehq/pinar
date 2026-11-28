-- Rebuild to extend SQLite's status CHECK while preserving history order.
CREATE TABLE assistant_messages_new (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES assistant_threads(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('final', 'error', 'running', 'stopped')),
  error_code TEXT,
  created_at TEXT NOT NULL,
  ask_json TEXT,
  stop_requested_at TEXT,
  -- The usage the provider reported for the turn's answer (NULL: none),
  -- which the reservation sweeper settles a stopped turn by.
  usage_input_tokens INTEGER,
  usage_output_tokens INTEGER
);
INSERT INTO assistant_messages_new (id, thread_id, owner_id, role, text, status, error_code, created_at, ask_json)
SELECT id, thread_id, owner_id, role, text, status, error_code, created_at, ask_json FROM assistant_messages ORDER BY rowid;
DROP TABLE assistant_messages;
ALTER TABLE assistant_messages_new RENAME TO assistant_messages;
CREATE INDEX idx_assistant_messages_thread_created ON assistant_messages(thread_id, created_at);
CREATE UNIQUE INDEX idx_assistant_messages_running ON assistant_messages(thread_id) WHERE status = 'running' AND stop_requested_at IS NULL;
