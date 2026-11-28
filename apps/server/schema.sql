-- Cloudflare D1 schema for Pinar accounts, authentication, and captures.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
  ever_paid INTEGER NOT NULL DEFAULT 0 CHECK (ever_paid IN (0, 1)),
  billing_status TEXT NOT NULL DEFAULT 'active' CHECK (billing_status IN ('active', 'canceled', 'past_due')),
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ai_credit_refill_at TEXT,
  paid_eligibility_ended_at TEXT,
  cloud_trial_started_at TEXT,
  cloud_trial_ends_at TEXT
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_stripe_customer ON users(stripe_customer_id);

CREATE TABLE installations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'migrated', 'revoked')),
  migrated_to_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE INDEX idx_installations_status ON installations(status);

CREATE TABLE ai_credit_grants (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('account', 'installation')),
  owner_id TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (
    source_type IN ('free_initial', 'pro_initial', 'pro_monthly', 'purchase')
  ),
  source_id TEXT NOT NULL UNIQUE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  consumed_credits INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (consumed_credits >= 0 AND consumed_credits <= credits)
);

CREATE INDEX idx_ai_credit_grants_owner_expiry
  ON ai_credit_grants(owner_type, owner_id, expires_at);

CREATE TABLE ai_credit_usages (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('account', 'installation')),
  owner_id TEXT NOT NULL,
  grant_id TEXT NOT NULL REFERENCES ai_credit_grants(id),
  feature TEXT NOT NULL CHECK (feature IN (
    'session_summary',
    'component_export',
    'pin_diagnosis',
    'design_system',
    'reproduction',
    'voice_pin',
    'assistant_turn',
    'capture_filing'
  )),
  resource_id TEXT NOT NULL,
  model TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK (credits > 0),
  status TEXT NOT NULL CHECK (status IN ('reserved', 'succeeded', 'refunded')),
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd_micros INTEGER,
  result_json TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (owner_type, owner_id, request_id)
);

CREATE INDEX idx_ai_credit_usages_owner_created
  ON ai_credit_usages(owner_type, owner_id, created_at DESC);
CREATE INDEX idx_ai_credit_usages_status_created
  ON ai_credit_usages(status, created_at);

CREATE TRIGGER consume_ai_credit_usage
BEFORE INSERT ON ai_credit_usages
WHEN NEW.status = 'reserved'
BEGIN
  UPDATE ai_credit_grants
  SET consumed_credits = consumed_credits + NEW.credits
  WHERE id = NEW.grant_id
    AND owner_type = NEW.owner_type
    AND owner_id = NEW.owner_id
    AND credits - consumed_credits >= NEW.credits
    AND (expires_at IS NULL OR expires_at > NEW.created_at);
  SELECT (CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'insufficient_ai_credits') END);
END;

CREATE TRIGGER refund_ai_credit_usage
AFTER UPDATE OF status ON ai_credit_usages
WHEN OLD.status IN ('reserved', 'succeeded') AND NEW.status = 'refunded'
BEGIN
  UPDATE ai_credit_grants
  SET consumed_credits = consumed_credits - OLD.credits
  WHERE id = OLD.grant_id
    AND consumed_credits >= OLD.credits;
  SELECT (CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'ai_credit_refund_failed') END);
END;

CREATE TABLE storage_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  source_type TEXT NOT NULL CHECK (
    source_type IN ('storage_1gb_12m', 'storage_5gb_12m', 'storage_20gb_12m')
  ),
  source_id TEXT NOT NULL UNIQUE,
  byte_count INTEGER NOT NULL CHECK (byte_count > 0),
  starts_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_storage_grants_user_expiry ON storage_grants(user_id, expires_at);

CREATE TABLE storage_expiry_notices (
  id TEXT PRIMARY KEY,
  storage_grant_id TEXT NOT NULL REFERENCES storage_grants(id),
  days_before INTEGER NOT NULL CHECK (days_before IN (30, 7, 1)),
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'skipped')),
  claimed_at TEXT,
  sent_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (storage_grant_id, days_before)
);

CREATE INDEX idx_storage_expiry_notices_pending
  ON storage_expiry_notices(status, scheduled_for);

CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

CREATE INDEX idx_stripe_events_processed ON stripe_events(processed_at);

CREATE TABLE stripe_subscription_states (
  subscription_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'canceled', 'past_due')),
  event_created INTEGER NOT NULL CHECK (event_created > 0),
  event_id TEXT NOT NULL UNIQUE,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_stripe_subscription_states_customer
  ON stripe_subscription_states(customer_id, event_created DESC);

CREATE TABLE legal_acceptances (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('account', 'installation')),
  owner_id TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  privacy_version TEXT NOT NULL,
  acceptable_use_version TEXT NOT NULL,
  locale TEXT NOT NULL CHECK (locale IN ('en', 'pt')),
  source TEXT NOT NULL CHECK (source IN ('account', 'checkout', 'remote_free')),
  evidence_id TEXT,
  accepted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (owner_type, owner_id, terms_version)
);

CREATE INDEX idx_legal_acceptances_owner
  ON legal_acceptances(owner_type, owner_id, accepted_at DESC);

CREATE TABLE web_sessions (
  token_hash TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('account', 'installation')),
  owner_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_web_sessions_owner ON web_sessions(owner_type, owner_id);
CREATE INDEX idx_web_sessions_expiry ON web_sessions(expires_at);

CREATE TABLE device_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  installation_id TEXT NOT NULL REFERENCES installations(id),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE INDEX idx_device_sessions_user ON device_sessions(user_id);
CREATE INDEX idx_device_sessions_expiry ON device_sessions(expires_at);

CREATE TABLE extension_codes (
  code_hash TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('account', 'installation')),
  owner_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_extension_codes_expiry ON extension_codes(expires_at);

CREATE TABLE email_challenges (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  user_id TEXT REFERENCES users(id),
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_email_challenges_email ON email_challenges(email, created_at DESC);
CREATE INDEX idx_email_challenges_expiry ON email_challenges(expires_at);

CREATE TABLE auth_rate_limits (
  action TEXT NOT NULL,
  scope_hash TEXT NOT NULL,
  window_started_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (action, scope_hash)
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'folder-kanban',
  position INTEGER NOT NULL DEFAULT 0,
  is_protected INTEGER NOT NULL DEFAULT 0 CHECK (is_protected IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_projects_owner_position ON projects(owner_id, position);

CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  owner_id TEXT NOT NULL,
  parent_id TEXT REFERENCES collections(id),
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  is_protected INTEGER NOT NULL DEFAULT 0 CHECK (is_protected IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  design_system_json TEXT
);

CREATE INDEX idx_collections_owner ON collections(owner_id);
CREATE INDEX idx_collections_project_position ON collections(project_id, parent_id, position);

CREATE TABLE collection_collaborators (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  invited_by_key_id TEXT,
  revoked_by_key_id TEXT
);

CREATE INDEX idx_collab_collection ON collection_collaborators(collection_id);
CREATE INDEX idx_collab_email ON collection_collaborators(email);
CREATE INDEX idx_collab_user ON collection_collaborators(user_id);
CREATE UNIQUE INDEX idx_collab_collection_email_active ON collection_collaborators(collection_id, email) WHERE status IN ('pending', 'accepted');

CREATE TABLE batches (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  filing_collection_id TEXT
);

CREATE INDEX idx_batches_user_started ON batches(user_id, started_at DESC);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  url TEXT,
  title TEXT,
  shot_id TEXT,
  shot_url TEXT,
  pin_count INTEGER NOT NULL DEFAULT 0,
  pins_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  user_id TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
  is_permanent INTEGER NOT NULL DEFAULT 0 CHECK (is_permanent IN (0, 1)),
  byte_size INTEGER NOT NULL DEFAULT 0,
  collection_id TEXT REFERENCES collections(id),
  position INTEGER NOT NULL DEFAULT 0,
  retention_expires_at TEXT,
  include_screenshot INTEGER NOT NULL DEFAULT 1 CHECK (include_screenshot IN (0, 1)),
  batch_id TEXT,
  filed_by TEXT CHECK (filed_by IN ('auto'))
);

CREATE INDEX idx_sessions_created ON sessions(created_at DESC);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_plan ON sessions(plan, is_permanent);
CREATE INDEX idx_sessions_collection_position ON sessions(collection_id, position);
CREATE INDEX idx_sessions_retention_expiry ON sessions(retention_expires_at);
CREATE INDEX idx_sessions_user_batch ON sessions(user_id, batch_id);

CREATE TABLE agent_executions (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  capture_id TEXT NOT NULL,
  agent TEXT NOT NULL CHECK (agent IN ('cursor', 'claude', 'codex', 'grok')),
  created_at TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX idx_agent_executions_capture ON agent_executions(capture_id, created_at DESC);
CREATE INDEX idx_agent_executions_owner ON agent_executions(owner_id, created_at DESC);

CREATE TABLE agent_pin_results (
  id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL REFERENCES agent_executions(id) ON DELETE CASCADE,
  pin_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('changed', 'not_located', 'blocked', 'not_applicable')),
  summary TEXT NOT NULL,
  reason TEXT,
  files_json TEXT NOT NULL DEFAULT '[]',
  commit_ref TEXT,
  pull_request TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (execution_id, pin_id)
);

CREATE INDEX idx_agent_pin_results_execution ON agent_pin_results(execution_id);

CREATE TABLE pin_reviews (
  capture_id TEXT NOT NULL,
  pin_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'correction_ready', 'accepted', 'reopened')),
  updated_at TEXT NOT NULL,
  last_execution_id TEXT,
  PRIMARY KEY (capture_id, pin_id)
);

CREATE INDEX idx_pin_reviews_status ON pin_reviews(status, capture_id);

-- Human comments on a pin. Agent results stay in agent executions.
CREATE TABLE pin_comments (
  id TEXT PRIMARY KEY,
  capture_id TEXT NOT NULL,
  pin_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_label TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('agent', 'human')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_pin_comments_capture ON pin_comments(capture_id, created_at ASC);

CREATE TABLE pin_review_events (
  id TEXT PRIMARY KEY,
  capture_id TEXT NOT NULL,
  pin_id TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('agent', 'human')),
  actor_id TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('agent_result', 'human')),
  from_status TEXT NOT NULL CHECK (from_status IN ('open', 'correction_ready', 'accepted', 'reopened')),
  to_status TEXT NOT NULL CHECK (to_status IN ('open', 'correction_ready', 'accepted', 'reopened')),
  execution_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_pin_review_events_pin ON pin_review_events(capture_id, pin_id, created_at ASC);

CREATE TABLE loop_metrics (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('handoff', 'correction_ready', 'accepted', 'reopened', 'relocation_failed')),
  duration_ms INTEGER,
  agent TEXT,
  location_confidence TEXT,
  degraded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_loop_metrics_owner_created ON loop_metrics(owner_id, created_at ASC);

CREATE TABLE owner_preferences (
  owner_id TEXT PRIMARY KEY,
  include_screenshot INTEGER NOT NULL DEFAULT 1 CHECK (include_screenshot IN (0, 1)),
  updated_at TEXT NOT NULL,
  handoff_mode TEXT NOT NULL DEFAULT 'compact' CHECK (handoff_mode IN ('compact', 'full')),
  capture_project_id TEXT,
  capture_collection_id TEXT,
  copy_on_finish_batch TEXT CHECK (copy_on_finish_batch IN ('off', 'link', 'prompt')),
  copy_viewer_content INTEGER CHECK (copy_viewer_content IN (0, 1)),
  include_viewer INTEGER CHECK (include_viewer IN (0, 1)),
  language TEXT,
  sensitive_query_keys TEXT,
  component_target TEXT CHECK (component_target IN ('html', 'react-tailwind', 'preact-htm')),
  voice_post_processing INTEGER NOT NULL DEFAULT 0 CHECK (voice_post_processing IN (0, 1)),
  auto_capture_destination INTEGER NOT NULL DEFAULT 0 CHECK (auto_capture_destination IN (0, 1))
);

CREATE TABLE share_tokens (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('session', 'project', 'collection', 'batch')),
  resource_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_share_tokens_token ON share_tokens(token);
CREATE INDEX idx_share_tokens_resource ON share_tokens(resource_type, resource_id);
CREATE INDEX idx_share_tokens_owner ON share_tokens(owner_id, created_at DESC);
CREATE INDEX idx_share_tokens_expiry ON share_tokens(expires_at);
CREATE UNIQUE INDEX idx_share_tokens_active_resource 
  ON share_tokens(resource_type, resource_id) 
  WHERE status = 'active';

CREATE TABLE share_token_events (
  id TEXT PRIMARY KEY,
  share_token_id TEXT NOT NULL REFERENCES share_tokens(id),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'revoked')),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_share_token_events_token ON share_token_events(share_token_id, created_at ASC);
CREATE INDEX idx_share_token_events_actor ON share_token_events(actor_id, created_at DESC);

CREATE TABLE agent_api_keys (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('account', 'project', 'collection', 'session', 'batch')),
  resource_id TEXT,
  permission TEXT NOT NULL DEFAULT 'read' CHECK (permission IN ('read', 'manage', 'share', 'full')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  scopes TEXT,
  parent_key_id TEXT,
  CHECK ((resource_type = 'account' AND resource_id IS NULL) OR (resource_type <> 'account' AND resource_id IS NOT NULL))
);

CREATE INDEX idx_agent_api_keys_account ON agent_api_keys(account_id, created_at DESC);
CREATE INDEX idx_agent_api_keys_active ON agent_api_keys(account_id, revoked_at, expires_at);

CREATE INDEX idx_agent_api_keys_parent ON agent_api_keys(parent_key_id, revoked_at, expires_at);

CREATE TABLE agent_api_key_audit_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  parent_key_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('created', 'revoked')),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_agent_api_key_audit_account ON agent_api_key_audit_events(account_id, created_at DESC, id DESC);

CREATE TRIGGER agent_api_keys_audit_created
AFTER INSERT ON agent_api_keys
BEGIN
  INSERT INTO agent_api_key_audit_events (id, account_id, key_id, parent_key_id, action, created_at)
  VALUES (lower(hex(randomblob(16))), NEW.account_id, NEW.id, NEW.parent_key_id, 'created', NEW.created_at);
END;

CREATE TRIGGER agent_api_keys_audit_revoked
AFTER UPDATE OF revoked_at ON agent_api_keys
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
  INSERT INTO agent_api_key_audit_events (id, account_id, key_id, parent_key_id, action, created_at)
  VALUES (lower(hex(randomblob(16))), NEW.account_id, NEW.id, NEW.parent_key_id, 'revoked', NEW.revoked_at);
END;

-- Revoking a parent revokes its active children in the database, so any binary
-- (including one that predates parent_key_id) cascades the same way. Children
-- never hold api_keys:write, so the hierarchy is one level deep.
CREATE TRIGGER agent_api_keys_revoke_children
AFTER UPDATE OF revoked_at ON agent_api_keys
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
  UPDATE agent_api_keys SET revoked_at = NEW.revoked_at
  WHERE parent_key_id = NEW.id AND account_id = NEW.account_id AND revoked_at IS NULL;
END;

CREATE TRIGGER agent_api_key_audit_no_update
BEFORE UPDATE ON agent_api_key_audit_events
BEGIN
  SELECT RAISE(ABORT, 'Agent key audit is append-only');
END;

CREATE TRIGGER agent_api_key_audit_no_delete
BEFORE DELETE ON agent_api_key_audit_events
BEGIN
  SELECT RAISE(ABORT, 'Agent key audit is append-only');
END;

CREATE TRIGGER agent_api_keys_immutable
BEFORE UPDATE ON agent_api_keys
WHEN (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at)
  OR NEW.account_id IS NOT OLD.account_id
  OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.token_prefix IS NOT OLD.token_prefix
  OR NEW.resource_type IS NOT OLD.resource_type
  OR NEW.resource_id IS NOT OLD.resource_id
  OR NEW.permission IS NOT OLD.permission
  OR NEW.scopes IS NOT OLD.scopes
  OR NEW.parent_key_id IS NOT OLD.parent_key_id
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.expires_at > OLD.expires_at
BEGIN
  SELECT RAISE(ABORT, 'Agent key authority is immutable');
END;



-- In-app assistant conversations, one owner per thread.
CREATE TABLE assistant_threads (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_threads_owner_updated ON assistant_threads(owner_id, updated_at DESC);
CREATE TABLE assistant_messages (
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
  usage_input_tokens INTEGER,
  usage_output_tokens INTEGER
);
CREATE INDEX idx_assistant_messages_thread_created ON assistant_messages(thread_id, created_at);
CREATE UNIQUE INDEX idx_assistant_messages_running ON assistant_messages(thread_id) WHERE status = 'running' AND stop_requested_at IS NULL;

-- Assistant write proposals: nothing runs before the owner confirms.
CREATE TABLE assistant_proposals (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES assistant_threads(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  args_json TEXT NOT NULL,
  display_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('reversible', 'irreversible', 'external')),
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'executing', 'executed', 'failed', 'rejected', 'expired', 'undoing', 'undone')),
  error_code TEXT,
  result_json TEXT,
  undo_json TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  executed_at TEXT,
  undo_expires_at TEXT,
  updated_at TEXT NOT NULL,
  -- The lease of the step running it (#161): a new id with each claim and
  -- each recovery; the step's writes only land while it still holds it.
  lease_id TEXT
);
CREATE INDEX idx_assistant_proposals_thread_created ON assistant_proposals(thread_id, created_at);

-- Receipts of confirmed proposals (#161): each one commits in the same D1
-- batch as the writes it proves, so a proposal whose final write was lost
-- can still be resolved from what its effect left behind. undo_json is the
-- undo plan read right after the effect; without it a recovered proposal
-- offers no undo.
CREATE TABLE assistant_proposal_receipts (
  proposal_id TEXT NOT NULL REFERENCES assistant_proposals(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('execute', 'undo')),
  item TEXT NOT NULL,
  intent_json TEXT,
  undo_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (proposal_id, phase, item)
);

-- Never holds a row: an effect's D1 batch inserts 0 here to abort itself
-- when its step lost the lease or a write it expects changed no row, and 2
-- when the state its step revalidated changed since (the step's
-- preconditions, checked in the same batch as its first write).
CREATE TABLE assistant_effect_guards (
  ok INTEGER NOT NULL
    CONSTRAINT assistant_effect_guard CHECK (ok <> 0)
    CONSTRAINT assistant_state_guard CHECK (ok <> 2)
);

-- Pin retrieval index (F3): one entry per pin, written per session by the
-- assistant indexer. owner_id is the session owner; every read filters by it.
CREATE TABLE pin_index (
  session_id TEXT NOT NULL,
  pin_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  model TEXT NOT NULL,
  vector BLOB,
  doc_text TEXT NOT NULL,
  doc_hash TEXT NOT NULL,
  truncated INTEGER NOT NULL DEFAULT 0,
  caption TEXT,
  ocr TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, pin_id)
);
CREATE INDEX idx_pin_index_owner ON pin_index(owner_id, session_id);

-- Assistant margin monitor (F4 contract §3): the index's gateway costs, one
-- row per embedding batch or caption, and the day claimed by each margin
-- alert email (at most one per UTC day).
CREATE TABLE assistant_index_costs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('embedding', 'caption')),
  model TEXT NOT NULL,
  cost_usd_micros INTEGER,
  cost_source TEXT NOT NULL CHECK (cost_source IN ('gateway', 'table', 'none')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_assistant_index_costs_created ON assistant_index_costs(created_at);

CREATE TABLE assistant_margin_emails (
  day TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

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
