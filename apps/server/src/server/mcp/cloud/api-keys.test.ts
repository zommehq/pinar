import { expect, test } from "bun:test";
import { AGENT_KEY_NO_EXPIRY, AgentKeyError, type AgentKeyRecord, type CreatedAgentKey } from "../../agent-keys";
import { CLOUD_READ_TOOLS, CLOUD_WRITE_TOOLS } from "./registry";
import type { CloudMcpServices, CloudMcpToolContext } from "./types";

const NOW = "2026-10-28T12:00:00.000Z";
const LATER = "2026-11-28T12:00:00.000Z";

function key(changes: Partial<AgentKeyRecord> = {}): AgentKeyRecord {
  return {
    id: "issuer", accountId: "owner", parentKeyId: null, name: "Fixture", prefix: "fixture",
    permission: "read", resourceType: "account", resourceId: null, createdAt: NOW, expiresAt: LATER,
    revokedAt: null, lastUsedAt: null, scopes: ["api_keys:read", "api_keys:write", "projects:read"], ...changes,
  };
}

function generatedToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "pinar_ak_" + btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function context(overrides: Partial<CloudMcpServices> = {}): CloudMcpToolContext {
  const unexpected = async (): Promise<never> => { throw new Error("Unexpected service call"); };
  const services: CloudMcpServices = {
    listAgentKeys: unexpected,
    listAgentKeyAuditEvents: unexpected,
    createAgentKey: unexpected,
    revokeAgentKey: unexpected,
    canCreateAgentKeyForResource: unexpected,
    createShareToken: unexpected,
    revokeShareToken: unexpected,
    findOwnedCollection: unexpected,
    moveSession: unexpected,
    reorderSessionIds: unexpected,
    createMcpSession: unexpected,
    updateMcpSession: unexpected,
    deleteMcpSession: unexpected,
    createMcpPin: unexpected,
    deleteMcpPin: unexpected,
    persistSession: unexpected,
    findPinComment: unexpected,
    insertPinComment: unexpected,
    updatePinCommentBody: unexpected,
    deletePinComment: unexpected,
    applyCloudPinReview: unexpected,
    createProject: unexpected,
    renameProject: unexpected,
    reorderProjects: unexpected,
    deleteProjectContainer: unexpected,
    createCollection: unexpected,
    renameCollection: unexpected,
    reorderCollections: unexpected,
    deleteCollectionContainer: unexpected,
    createBatch: unexpected,
    renameBatch: unexpected,
    finishBatch: unexpected,
    deleteBatch: unexpected,
    agentKeyCoversResource: unexpected,
    listProjects: unexpected,
    listCollections: unexpected,
    getRawCollection: unexpected,
    getRawSession: unexpected,
    listSessions: unexpected,
    sessionSummaries: unexpected,
    requireAggregateLimit: unexpected,
    findPrivateProject: unexpected,
    findAccessibleCollection: unexpected,
    listCollectionSessions: unexpected,
    readOwnerDeliveryPreferences: unexpected,
    findAccessibleSession: unexpected,
    findOwnedSession: unexpected,
    decorateCloudSession: unexpected,
    listAgentExecutions: unexpected,
    listPinReviews: unexpected,
    listPinComments: unexpected,
    getBatch: unexpected,
    listBatches: unexpected,
    ...overrides,
  };
  return { actor: { kind: "agent_key", key: key() }, principal: { id: "owner" },
    origin: "https://pinar.test", services, now: () => Date.parse(NOW) };
}

function run(name: string, ctx: CloudMcpToolContext, args: Record<string, unknown> = {}) {
  const tool = CLOUD_READ_TOOLS[`pinar.${name}`] || CLOUD_WRITE_TOOLS[`pinar.${name}`];
  return tool.run(ctx, args);
}

function error(code: string, suffix: string) { return JSON.stringify({ code, key: `errors.apiKey.${suffix}` }); }
const args = { name: "Child", scopes: ["projects:read"], expiresAt: LATER };

test("create returns the generated secret once with safe child metadata and exact service arguments", async () => {
  const created: CreatedAgentKey = { token: generatedToken(), key: key({ id: "child", parentKeyId: "issuer", scopes: ["projects:read"] }) };
  const calls: unknown[] = [];
  const ctx = context({
    canCreateAgentKeyForResource: async (...input) => { calls.push(input); return true; },
    createAgentKey: async (input) => { calls.push(input); return created; },
  });

  const result = await run("create_api_key", ctx, args);

  expect(result).toEqual({ key: created.token, metadata: {
    id: "child", name: "Fixture", prefix: "fixture", scopes: ["projects:read"], resourceType: "account",
    resourceId: null, parentKeyId: "issuer", createdAt: NOW, expiresAt: LATER, revokedAt: null, lastUsedAt: null,
  } });
  expect(calls).toEqual([["account", null], { ...args, parentKeyId: "issuer", resourceType: "account", resourceId: null }]);
});

test("create refuses scope escalation and the protected scope before services", async () => {
  for (const scopes of [["comments:read"], ["api_keys:write"]]) {
    await expect(run("create_api_key", context(), { ...args, scopes })).rejects.toThrow(error("FORBIDDEN", "scopeEscalation"));
  }
  await expect(run("create_api_key", context(), { ...args, scopes: [] })).rejects.toThrow(error("VALIDATION", "scopesRequired"));
});

test("create refuses expiry beyond the issuer, invalid dates and malformed arguments", async () => {
  for (const expiresAt of [null, "2027-01-01T00:00:00.000Z"]) {
    await expect(run("create_api_key", context(), { ...args, expiresAt })).rejects.toThrow(error("VALIDATION", "expiryBeyondIssuer"));
  }
  for (const expiresAt of [NOW, "invalid", "2027-02-30", AGENT_KEY_NO_EXPIRY]) {
    await expect(run("create_api_key", context(), { ...args, expiresAt })).rejects.toThrow(error("VALIDATION", "expiryInvalid"));
  }
  for (const changes of [{ name: "" }, { scopes: "projects:read" }, { scopes: ["unknown:read"] }, { resourceType: "invalid" }, { resourceId: "other" }]) {
    await expect(run("create_api_key", context(), { ...args, ...changes })).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
});

test("domain quota, child limit and concurrent issuer refusal stay structured", async () => {
  for (const [code, suffix] of [["CONFLICT", "childLimit"], ["CONFLICT", "quotaExceeded"]]) {
    const ctx = context({ canCreateAgentKeyForResource: async () => true,
      createAgentKey: async () => { throw new AgentKeyError("CONFLICT", `errors.apiKey.${suffix}`); } });
    await expect(run("create_api_key", ctx, args)).rejects.toThrow(error(code, suffix));
  }
  const ctx = context({ canCreateAgentKeyForResource: async () => true,
    createAgentKey: async () => { throw new AgentKeyError("UNAUTHORIZED", "errors.common.unauthorized"); } });
  await expect(run("create_api_key", ctx, args)).rejects.toThrow(JSON.stringify({ code: "UNAUTHORIZED", key: "errors.common.unauthorized" }));
});

test("create hides absent or foreign resources with the same NOT_FOUND", async () => {
  const ctx = context({ canCreateAgentKeyForResource: async () => false });
  for (const resourceId of ["missing", "foreign"]) {
    await expect(run("create_api_key", ctx, { ...args, resourceType: "project", resourceId })).rejects.toThrow(error("NOT_FOUND", "notFound"));
  }
});

test("revocation hides another key, foreign key and absent key and revokes only self or child", async () => {
  const calls: string[] = [];
  const ctx = context({
    listAgentKeys: async () => [key(), key({ id: "child", parentKeyId: "issuer" }), key({ id: "sibling" }), key({ id: "foreign", accountId: "other" })],
    revokeAgentKey: async (id) => { calls.push(id); return true; },
  });
  for (const id of ["sibling", "foreign", "missing"]) {
    await expect(run("revoke_api_key", ctx, { id })).rejects.toThrow(error("NOT_FOUND", "notFound"));
  }
  expect(calls).toEqual([]);
  expect(await run("revoke_api_key", ctx, { id: "child" })).toEqual({ ok: true });
  expect(await run("revoke_api_key", ctx, { id: "issuer" })).toEqual({ ok: true });
  expect(calls).toEqual(["child", "issuer"]);
});

test("list strips credential internals and converts the no-expiry sentinel", async () => {
  const ctx = context({ listAgentKeys: async () => [key({ expiresAt: AGENT_KEY_NO_EXPIRY })] });
  const result = await run("list_api_keys", ctx);
  expect(result).toEqual({ keys: [{ id: "issuer", name: "Fixture", prefix: "fixture", scopes: key().scopes,
    resourceType: "account", resourceId: null, parentKeyId: null, createdAt: NOW, expiresAt: null, revokedAt: null, lastUsedAt: null }] });
});

test("audit forwards bounded cursor options and domain validation", async () => {
  const calls: unknown[] = [];
  const ctx = context({ listAgentKeyAuditEvents: async (input) => { calls.push(input); return { events: [], nextCursor: null }; } });
  expect(await run("list_api_key_audit", ctx)).toEqual({ events: [], nextCursor: null });
  await run("list_api_key_audit", ctx, { limit: 1, cursor: "cursor" });
  expect(calls).toEqual([{ limit: 50, cursor: null }, { limit: 1, cursor: "cursor" }]);
  for (const input of [{ limit: 101 }, { cursor: 1 }]) {
    await expect(run("list_api_key_audit", ctx, input)).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
});

test("all API key tools reject human actors even when writes are enabled", async () => {
  const ctx = context();
  ctx.actor = { kind: "user", scopes: ["api_keys:read", "api_keys:write"], writes: true };
  for (const name of ["list_api_keys", "list_api_key_audit", "create_api_key", "revoke_api_key"]) {
    await expect(run(name, ctx, args)).rejects.toThrow(JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));
  }
});
