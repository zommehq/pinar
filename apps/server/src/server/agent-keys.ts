import { type AgentScope, AGENT_SCOPES, isScopeAllowedForResource, normalizeAgentScopes, PROTECTED_CHILD_SCOPES, scopesForLegacyPermission } from "../lib/agent-scopes";

export type AgentKeyPermission = "read" | "manage" | "share" | "full";

export type AgentKeyResourceType = "account" | "batch" | "collection" | "project" | "session";

export interface AgentKeyDatabaseResult {
  meta?: { changes?: number };
  results?: Record<string, unknown>[];
}

export interface AgentKeyStatement {
  all(): Promise<AgentKeyDatabaseResult>;
  bind(...values: unknown[]): AgentKeyStatement;
  first(): Promise<Record<string, unknown> | null>;
  run(): Promise<AgentKeyDatabaseResult>;
}

export interface AgentKeyDatabase {
  prepare(query: string): AgentKeyStatement;
}

export interface AgentKeyEnvironment {
  DB?: AgentKeyDatabase;
}

export interface AgentKeyRecord {
  accountId: string;
  createdAt: string;
  expiresAt: string;
  id: string;
  lastUsedAt: string | null;
  name: string;
  parentKeyId: string | null;
  permission: AgentKeyPermission;
  prefix: string;
  resourceId: string | null;
  resourceType: AgentKeyResourceType;
  revokedAt: string | null;
  scopes: AgentScope[];
}

export interface CreateAgentKeyInput {
  accountId: string;
  expiresAt: string | null;
  id: string;
  name: string;
  now: string;
  parentKeyId: string | null;
  permission: AgentKeyPermission;
  resourceId: string | null;
  resourceType: AgentKeyResourceType;
  scopes: AgentScope[];
}

export interface CreatedAgentKey {
  key: AgentKeyRecord;
  token: string;
}

export const AGENT_KEY_NO_EXPIRY = "9999-12-31T23:59:59.999Z";

const AGENT_KEY_PATTERN = /^(?:pak_|pinar_ak_)[A-Za-z0-9_-]{43}(?![\s\S])/;
const MAX_ACTIVE_AGENT_KEYS = 20;

function randomBase64Url(byteLength: number) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomId(prefix: string) {
  return `${prefix}${randomBase64Url(18)}`;
}

async function hashAgentKey(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function agentKeyFromRow(row: Record<string, unknown>): AgentKeyRecord {
  const permission = agentKeyPermission(row.permission) || "read";
  let scopes: AgentScope[] = [];
  if (row.scopes === null) {
    scopes = scopesForLegacyPermission(permission);
  } else if (typeof row.scopes === "string") {
    try {
      scopes = normalizeAgentScopes(JSON.parse(row.scopes));
    } catch {
      // Malformed stored scopes fail closed.
    }
  }
  return {
    accountId: String(row.account_id || ""),
    createdAt: String(row.created_at || ""),
    expiresAt: String(row.expires_at || ""),
    id: String(row.id || ""),
    lastUsedAt: typeof row.last_used_at === "string" ? row.last_used_at : null,
    name: String(row.name || ""),
    parentKeyId: typeof row.parent_key_id === "string" ? row.parent_key_id : null,
    permission,
    scopes,
    prefix: String(row.token_prefix || "pak_"),
    resourceId: typeof row.resource_id === "string" && row.resource_id ? row.resource_id : null,
    resourceType: row.resource_type === "batch"
      || row.resource_type === "collection"
      || row.resource_type === "project"
      || row.resource_type === "session"
      ? row.resource_type
      : "account",
    revokedAt: typeof row.revoked_at === "string" && row.revoked_at ? row.revoked_at : null,
  };
}

export function agentKeyResourceType(value: unknown): AgentKeyResourceType | null {
  return value === "account"
    || value === "batch"
    || value === "collection"
    || value === "project"
    || value === "session"
    ? value
    : null;
}

export function agentKeyPermission(value: unknown): AgentKeyPermission | null {
  return value === "read" || value === "manage" || value === "share" || value === "full" ? value : null;
}

export function isAgentKeyToken(value: string) {
  return AGENT_KEY_PATTERN.test(value);
}

export type AgentKeyErrorCode = "VALIDATION" | "FORBIDDEN" | "UNAUTHORIZED" | "CONFLICT" | "NOT_FOUND";

export class AgentKeyError extends Error {
  constructor(readonly code: AgentKeyErrorCode, readonly key: string) {
    super(key);
  }
}

function keyError(code: AgentKeyErrorCode, suffix: string): never {
  throw new AgentKeyError(code, `errors.apiKey.${suffix}`);
}

export function agentKeyExpiry(value: unknown, now: string) {
  if (value === null) return AGENT_KEY_NO_EXPIRY;
  if (typeof value !== "string") keyError("VALIDATION", "expiryInvalid");
  const text = value.trim();
  const timestamp = Date.parse(text);
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(text)
    || !Number.isFinite(timestamp) || timestamp <= Date.parse(now) || timestamp >= Date.parse(AGENT_KEY_NO_EXPIRY)
    || new Date(`${text.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) !== text.slice(0, 10)) {
    keyError("VALIDATION", "expiryInvalid");
  }
  return new Date(timestamp).toISOString();
}

/** Owner-only: an accepted collaboration cannot be delegated to a key. */
async function ownsAgentKeyResource(
  env: AgentKeyEnvironment, accountId: string, resourceType: AgentKeyResourceType, resourceId: string | null,
) {
  if (resourceType === "account") return resourceId === null;
  if (!env.DB || !resourceId) return false;
  const query = resourceType === "project" ? "SELECT id FROM projects WHERE id = ? AND owner_id = ?"
    : resourceType === "collection" ? "SELECT id FROM collections WHERE id = ? AND owner_id = ?"
      : resourceType === "session" ? "SELECT id FROM sessions WHERE id = ? AND user_id = ?"
        : "SELECT id FROM batches WHERE id = ? AND user_id = ?";
  return Boolean(await env.DB.prepare(query).bind(resourceId, accountId).first());
}

async function activeIssuer(env: AgentKeyEnvironment, accountId: string, id: string, now: string) {
  const row = await env.DB?.prepare(`
    SELECT * FROM agent_api_keys WHERE id = ? AND account_id = ? AND resource_type = 'account'
      AND parent_key_id IS NULL AND revoked_at IS NULL AND expires_at > ?
  `).bind(id, accountId, now).first();
  const issuer = row ? agentKeyFromRow(row) : null;
  if (!issuer || !issuer.scopes.includes("api_keys:write")) {
    throw new AgentKeyError("UNAUTHORIZED", "errors.common.unauthorized");
  }
  return issuer;
}

export async function createAgentKey(
  env: AgentKeyEnvironment,
  input: CreateAgentKeyInput,
): Promise<CreatedAgentKey | null> {
  if (!env.DB) return null;
  const expiresAt = agentKeyExpiry(input.expiresAt, input.now);
  const scopes = normalizeAgentScopes(input.scopes);
  if (!scopes.length) keyError("VALIDATION", "scopesRequired");
  if (input.scopes.some((scope) => !AGENT_SCOPES.includes(scope))) {
    throw new AgentKeyError("VALIDATION", "errors.mcp.invalidArgument");
  }
  const parent = input.parentKeyId === null ? null : await activeIssuer(env, input.accountId, input.parentKeyId, input.now);
  if (parent) {
    if (scopes.some((scope) => !parent.scopes.includes(scope) || PROTECTED_CHILD_SCOPES.includes(scope))) {
      keyError("FORBIDDEN", "scopeEscalation");
    }
    if (expiresAt > parent.expiresAt) keyError("VALIDATION", "expiryBeyondIssuer");
  }
  if (scopes.some((scope) => !isScopeAllowedForResource(scope, input.resourceType))) {
    throw new AgentKeyError("VALIDATION", "errors.mcp.invalidArgument");
  }
  if (parent && !await ownsAgentKeyResource(env, input.accountId, input.resourceType, input.resourceId)) {
    keyError("NOT_FOUND", "notFound");
  }
  const token = `pinar_ak_${randomBase64Url(32)}`;
  const tokenHash = await hashAgentKey(token);
  const prefix = token.slice(0, 16);
  // Children cannot delegate: api_keys:write is protected, so depth is at most one.
  const permission = parent ? "read" : input.permission;
  const result = await env.DB.prepare(`
    INSERT INTO agent_api_keys (
      id, account_id, name, token_hash, token_prefix, resource_type, resource_id,
      permission, scopes, expires_at, revoked_at, created_at, last_used_at, parent_key_id
    )
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, NULL, ?12
    WHERE (SELECT COUNT(*) FROM agent_api_keys
      WHERE account_id = ?2 AND revoked_at IS NULL AND expires_at > ?11) < ${MAX_ACTIVE_AGENT_KEYS}
    AND (?12 IS NULL OR (
      EXISTS (SELECT 1 FROM agent_api_keys p WHERE p.id = ?12 AND p.account_id = ?2
        AND p.resource_type = 'account' AND p.parent_key_id IS NULL
        AND p.revoked_at IS NULL AND p.expires_at > ?11 AND p.expires_at >= ?10
        AND json_valid(p.scopes) AND json_type(p.scopes) = 'array'
        AND EXISTS (SELECT 1 FROM json_each(p.scopes) WHERE value = 'api_keys:write')
        AND NOT EXISTS (SELECT 1 FROM json_each(?9) child_scope
          WHERE child_scope.value = 'api_keys:write'
            OR NOT EXISTS (SELECT 1 FROM json_each(p.scopes) WHERE value = child_scope.value)))
      AND (SELECT COUNT(*) FROM agent_api_keys
        WHERE parent_key_id = ?12 AND revoked_at IS NULL AND expires_at > ?11) < 5
    ))
  `).bind(input.id, input.accountId, input.name, tokenHash, prefix, input.resourceType, input.resourceId,
    permission, JSON.stringify(scopes), expiresAt, input.now, input.parentKeyId).run();
  // D1 counts the audit trigger's row in changes; libSQL does not. Either way,
  // zero means the conditional INSERT did not run.
  if (Number(result.meta?.changes || 0) < 1) {
    if (parent) {
      const issuer = await activeIssuer(env, input.accountId, parent.id, input.now);
      if (expiresAt > issuer.expiresAt) keyError("VALIDATION", "expiryBeyondIssuer");
      const count = await env.DB.prepare(`SELECT COUNT(*) AS count FROM agent_api_keys
        WHERE parent_key_id = ? AND revoked_at IS NULL AND expires_at > ?`).bind(parent.id, input.now).first();
      if (Number(count?.count) >= 5) keyError("CONFLICT", "childLimit");
      keyError("CONFLICT", "quotaExceeded");
    }
    return null;
  }
  if (parent) {
    try {
      // Recheck after INSERT: a concurrent revocation must never release a secret.
      const issuer = await activeIssuer(env, input.accountId, parent.id, input.now);
      if (expiresAt > issuer.expiresAt) throw new AgentKeyError("UNAUTHORIZED", "errors.common.unauthorized");
    } catch (error) {
      await revokeAgentKey(env, input.accountId, input.id, input.now);
      throw error;
    }
  }
  return {
    key: {
      accountId: input.accountId, createdAt: input.now, expiresAt, id: input.id, lastUsedAt: null,
      name: input.name, parentKeyId: input.parentKeyId, permission, scopes, prefix,
      resourceId: input.resourceId, resourceType: input.resourceType, revokedAt: null,
    },
    token,
  };
}

export async function listAgentKeys(env: AgentKeyEnvironment, accountId: string) {
  if (!env.DB) return [];
  const result = await env.DB.prepare(
    "SELECT account_id, created_at, expires_at, id, last_used_at, name, parent_key_id, permission, scopes, token_prefix, resource_id, resource_type, revoked_at "
      + "FROM agent_api_keys WHERE account_id = ? ORDER BY created_at DESC",
  ).bind(accountId).all();
  return (result.results || []).map(agentKeyFromRow);
}

export async function revokeAgentKey(
  env: AgentKeyEnvironment,
  accountId: string,
  id: string,
  revokedAt: string,
) {
  if (!env.DB) return false;
  // The agent_api_keys_revoke_children trigger (migration 0039) revokes the
  // children in the same statement. D1 counts trigger rows in changes and
  // libSQL does not, so any positive count means the target was revoked.
  const result = await env.DB.prepare(
    "UPDATE agent_api_keys SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL",
  ).bind(revokedAt, id, accountId).run();
  return Number(result.meta?.changes || 0) > 0;
}

export interface AgentKeyAuditEvent {
  id: string;
  keyId: string;
  parentKeyId: string | null;
  action: "created" | "revoked";
  createdAt: string;
}

export interface AgentKeyAuditOptions {
  cursor?: string | null;
  limit?: number;
}

export interface AgentKeyAuditPage {
  events: AgentKeyAuditEvent[];
  nextCursor: string | null;
}

function auditCursor(value: string) {
  try {
    if (value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    const decoded: unknown = JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/")));
    if (!Array.isArray(decoded) || decoded.length !== 2) throw new Error();
    const [createdAt, id] = decoded;
    if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))
      || new Date(createdAt).toISOString() !== createdAt || typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)
      || btoa(JSON.stringify([createdAt, id])).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "") !== value) throw new Error();
    return { createdAt, id };
  } catch {
    throw new AgentKeyError("VALIDATION", "errors.mcp.invalidArgument");
  }
}

export async function listAgentKeyAuditEvents(
  env: AgentKeyEnvironment, accountId: string, options: AgentKeyAuditOptions = {},
): Promise<AgentKeyAuditPage> {
  const limit = options.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new AgentKeyError("VALIDATION", "errors.mcp.invalidArgument");
  }
  const cursor = options.cursor === undefined || options.cursor === null ? null : auditCursor(options.cursor);
  if (!env.DB) return { events: [], nextCursor: null };
  const result = await env.DB.prepare(`
    SELECT id, key_id, parent_key_id, action, created_at FROM agent_api_key_audit_events
    WHERE account_id = ?1 AND (?2 IS NULL OR created_at < ?2 OR (created_at = ?2 AND id < ?3))
    ORDER BY created_at DESC, id DESC LIMIT ?4
  `).bind(accountId, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1).all();
  const rows = result.results || [];
  const events: AgentKeyAuditEvent[] = rows.slice(0, limit).map((row) => ({
    id: String(row.id), keyId: String(row.key_id),
    parentKeyId: typeof row.parent_key_id === "string" ? row.parent_key_id : null,
    action: row.action === "created" ? "created" : "revoked", createdAt: String(row.created_at),
  }));
  const last = events.at(-1);
  const nextCursor = rows.length > limit && last
    ? btoa(JSON.stringify([last.createdAt, last.id])).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "") : null;
  return { events, nextCursor };
}

export async function readAgentKey(
  env: AgentKeyEnvironment,
  token: string,
  now: () => string,
): Promise<{ key: AgentKeyRecord; checkedAt: string } | null> {
  if (!env.DB || !isAgentKeyToken(token)) return null;
  const tokenHash = await hashAgentKey(token);
  const row = await env.DB.prepare(`
    SELECT k.account_id, k.created_at, k.expires_at, k.id, k.last_used_at, k.name, k.parent_key_id,
      k.permission, k.scopes, k.token_prefix, k.resource_id, k.resource_type, k.revoked_at,
      p.expires_at AS issuer_expires_at
    FROM agent_api_keys k
    LEFT JOIN agent_api_keys p ON p.id = k.parent_key_id AND p.account_id = k.account_id
      AND p.resource_type = 'account' AND p.parent_key_id IS NULL AND p.revoked_at IS NULL
    WHERE k.token_hash = ? AND k.revoked_at IS NULL
      AND (k.parent_key_id IS NULL OR p.id IS NOT NULL)
  `).bind(tokenHash).first();
  if (!row) return null;
  const key = agentKeyFromRow(row);
  const checkedAt = now();
  if (key.expiresAt <= checkedAt) return null;
  if (key.parentKeyId !== null
    && (typeof row.issuer_expires_at !== "string" || row.issuer_expires_at <= checkedAt)) return null;
  return { key, checkedAt };
}

export async function recordAgentKeyUse(env: AgentKeyEnvironment, key: AgentKeyRecord, now: string): Promise<boolean> {
  if (!env.DB) return false;
  const previous = Date.parse(key.lastUsedAt || "");
  if (Number.isFinite(previous) && Date.parse(now) - previous < 60 * 60 * 1000) return false;
  try {
    const result = await env.DB.prepare(`
      UPDATE agent_api_keys SET last_used_at = ?
      WHERE id = ? AND revoked_at IS NULL AND (last_used_at IS ? OR last_used_at < ?)
    `).bind(now, key.id, key.lastUsedAt, now).run();
    return Boolean(result.meta?.changes);
  } catch {
    // Usage display is best-effort; authorization rests on the preceding lookup.
    return false;
  }
}

export async function authenticateAgentKey(
  env: AgentKeyEnvironment,
  token: string,
  now: string,
): Promise<AgentKeyRecord | null> {
  const match = await readAgentKey(env, token, () => now);
  if (!match) return null;
  if (await recordAgentKeyUse(env, match.key, match.checkedAt)) match.key.lastUsedAt = match.checkedAt;
  return match.key;
}

export function newAgentKeyId() {
  return randomId("pak_");
}

/** Only called after the credential, account and plan have been validated. */
export async function consumeAgentKeyRateLimit(
  env: AgentKeyEnvironment,
  keyId: string,
  action: "agent_key_mcp" | "agent_key_read",
  now: Date,
): Promise<number | null> {
  if (!env.DB) return 60;
  const timestamp = now.toISOString();
  const cutoff = new Date(now.getTime() - 60_000).toISOString();
  // A concurrent request can reach admission with a slightly older timestamp than
  // the window it finds, so only a window more than one full window ahead counts
  // as a clock rollback; anything closer is the same window.
  const rollback = new Date(now.getTime() + 60_000).toISOString();
  const limit = action === "agent_key_mcp" ? 120 : 600;
  const row = await env.DB.prepare(`
    INSERT INTO auth_rate_limits (action, scope_hash, window_started_at, attempts)
    VALUES (?1, ?2, ?3, 1)
    ON CONFLICT(action, scope_hash) DO UPDATE SET
      attempts = CASE WHEN window_started_at <= ?4 OR window_started_at > ?6 THEN 1 ELSE attempts + 1 END,
      window_started_at = CASE WHEN window_started_at <= ?4 OR window_started_at > ?6 THEN excluded.window_started_at ELSE window_started_at END
    WHERE window_started_at <= ?4 OR window_started_at > ?6 OR attempts < ?5
    RETURNING attempts
  `).bind(action, keyId, timestamp, cutoff, limit, rollback).first();
  if (row) return null;
  // This read only computes Retry-After; admission is decided by the atomic upsert.
  const window = await env.DB.prepare(
    "SELECT window_started_at FROM auth_rate_limits WHERE action = ? AND scope_hash = ?",
  ).bind(action, keyId).first();
  const start = typeof window?.window_started_at === "string" ? Date.parse(window.window_started_at) : now.getTime();
  return Math.min(60, Math.max(1, Math.ceil((start + 60_000 - now.getTime()) / 1000) || 60));
}
