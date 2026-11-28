CREATE TABLE IF NOT EXISTS auth_events (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  event TEXT NOT NULL,
  challenge_id TEXT,
  recipient_domain TEXT,
  transport TEXT NOT NULL,
  user_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_auth_events_created_at ON auth_events(created_at);
