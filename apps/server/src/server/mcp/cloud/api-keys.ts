import { AGENT_SCOPES, isScopeAllowedForResource, normalizeAgentScopes, PROTECTED_CHILD_SCOPES } from "../../../lib/agent-scopes";
import { AGENT_KEY_NO_EXPIRY, AgentKeyError, agentKeyExpiry, agentKeyResourceType, type AgentKeyRecord } from "../../agent-keys";
import { McpToolError } from "../../mcp-protocol";
import { mcpInvalidArgument, mcpLimitArg, mcpResourceIdArg, mcpTextArg } from "./args";
import type { CloudMcpTool, CloudMcpToolContext } from "./types";

function keyError(code: "FORBIDDEN" | "VALIDATION" | "CONFLICT" | "NOT_FOUND", suffix: string): never {
  throw new McpToolError("API key request refused", { code, key: `errors.apiKey.${suffix}` });
}

function caller(context: CloudMcpToolContext, scope: "api_keys:read" | "api_keys:write") {
  if (context.actor.kind !== "agent_key" || context.actor.key.resourceType !== "account"
    || context.actor.key.accountId !== context.principal.id || !context.actor.key.scopes.includes(scope)) {
    throw new McpToolError("Account key scope required", { code: "FORBIDDEN", key: "errors.common.forbidden" });
  }
  return context.actor.key;
}

function metadata(key: AgentKeyRecord) {
  return {
    id: key.id, name: key.name, prefix: key.prefix, scopes: key.scopes, resourceType: key.resourceType,
    resourceId: key.resourceId, parentKeyId: key.parentKeyId, createdAt: key.createdAt,
    expiresAt: key.expiresAt === AGENT_KEY_NO_EXPIRY ? null : key.expiresAt,
    revokedAt: key.revokedAt, lastUsedAt: key.lastUsedAt,
  };
}

function tool(name: string, run: CloudMcpTool["run"]): CloudMcpTool {
  return { name, async run(context, args) {
    try { return await run(context, args); }
    catch (error) {
      if (error instanceof AgentKeyError) throw new McpToolError("API key request refused", { code: error.code, key: error.key });
      throw error;
    }
  } };
}

export const API_KEYS_READ_TOOLS: CloudMcpTool[] = [
  tool("pinar.list_api_keys", async (context) => {
    caller(context, "api_keys:read");
    return { keys: (await context.services.listAgentKeys()).map(metadata) };
  }),
  tool("pinar.list_api_key_audit", async (context, args) => {
    caller(context, "api_keys:read");
    const limit = mcpLimitArg(args, "limit", 50);
    if (args.cursor !== undefined && args.cursor !== null && typeof args.cursor !== "string") mcpInvalidArgument("cursor is invalid");
    return context.services.listAgentKeyAuditEvents({
      limit, cursor: typeof args.cursor === "string" ? args.cursor : null,
    });
  }),
];

export const API_KEYS_WRITE_TOOLS: CloudMcpTool[] = [
  tool("pinar.create_api_key", async (context, args) => {
    const parent = caller(context, "api_keys:write");
    const name = mcpTextArg(args, "name", 120);
    if (!Array.isArray(args.scopes) || args.scopes.some((value) => typeof value !== "string"
      || !AGENT_SCOPES.some((scope) => scope === value))) mcpInvalidArgument("scopes is invalid");
    const scopes = normalizeAgentScopes(args.scopes);
    if (!scopes.length) keyError("VALIDATION", "scopesRequired");
    if (scopes.some((scope) => !parent.scopes.includes(scope) || PROTECTED_CHILD_SCOPES.includes(scope))) {
      keyError("FORBIDDEN", "scopeEscalation");
    }
    const resourceType = args.resourceType === undefined ? "account" : agentKeyResourceType(args.resourceType);
    if (!resourceType) mcpInvalidArgument("resourceType is invalid");
    const resourceId = args.resourceId === undefined || args.resourceId === null ? null : mcpResourceIdArg(args, "resourceId");
    if ((resourceType === "account") !== (resourceId === null)
      || scopes.some((scope) => !isScopeAllowedForResource(scope, resourceType))) mcpInvalidArgument("resource scope is invalid");
    const now = new Date(context.now?.() ?? Date.now()).toISOString();
    const expiresAt = agentKeyExpiry(args.expiresAt, now);
    if (expiresAt > parent.expiresAt) keyError("VALIDATION", "expiryBeyondIssuer");
    if (!await context.services.canCreateAgentKeyForResource(resourceType, resourceId)) keyError("NOT_FOUND", "notFound");
    const created = await context.services.createAgentKey({
      name, scopes, expiresAt: expiresAt === AGENT_KEY_NO_EXPIRY ? null : expiresAt,
      parentKeyId: parent.id, resourceType, resourceId,
    });
    if (!created) keyError("CONFLICT", "quotaExceeded");
    return { key: created.token, metadata: metadata(created.key) };
  }),
  tool("pinar.revoke_api_key", async (context, args) => {
    const parent = caller(context, "api_keys:write");
    const id = mcpResourceIdArg(args, "id");
    const target = (await context.services.listAgentKeys()).find((key) => key.id === id
      && key.accountId === parent.accountId && (key.id === parent.id || key.parentKeyId === parent.id));
    if (!target || !await context.services.revokeAgentKey(id)) keyError("NOT_FOUND", "notFound");
    return { ok: true };
  }),
];
