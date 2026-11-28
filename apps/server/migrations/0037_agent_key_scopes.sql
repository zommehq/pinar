ALTER TABLE agent_api_keys ADD COLUMN scopes TEXT;

UPDATE agent_api_keys
SET scopes = CASE permission
  WHEN 'read' THEN '["projects:read","collections:read","batches:read","sessions:read","pins:read","comments:read"]'
  WHEN 'manage' THEN '["projects:read","projects:write","collections:read","collections:write","batches:read","batches:write","sessions:read","sessions:write","pins:read","pins:write","comments:read","comments:write"]'
  WHEN 'share' THEN '["shares:write"]'
  WHEN 'full' THEN '["projects:read","projects:write","collections:read","collections:write","batches:read","batches:write","sessions:read","sessions:write","pins:read","pins:write","comments:read","comments:write","shares:write"]'
END
WHERE scopes IS NULL;
