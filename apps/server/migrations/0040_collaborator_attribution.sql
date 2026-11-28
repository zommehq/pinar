-- Nullable attribution preserves invitations written by human sessions and older binaries.
ALTER TABLE collection_collaborators ADD COLUMN invited_by_key_id TEXT;
ALTER TABLE collection_collaborators ADD COLUMN revoked_by_key_id TEXT;
