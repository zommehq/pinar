ALTER TABLE agent_api_keys ADD COLUMN parent_key_id TEXT;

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
