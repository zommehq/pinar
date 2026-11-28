import type { AgentKeyResourceType } from "../../agent-keys";
import { McpToolError } from "../../mcp-protocol";
import { MCP_RESOURCE_TYPES } from "../../mcp-tools-cloud";
import { mcpNotFound, mcpRequireAccountScope } from "./access";
import { mcpInvalidArgument, mcpOptionalTextArg, mcpResourceIdArg, mcpTextArg } from "./args";
import type { CloudMcpTool, CloudMcpToolContext } from "./types";

type ShareResourceType = Exclude<AgentKeyResourceType, "account">;

function isShareResourceType(value: string): value is ShareResourceType {
  return MCP_RESOURCE_TYPES.some((resourceType) => resourceType === value);
}

function mcpResourceTypeArg(args: Record<string, unknown>) {
  const value = mcpTextArg(args, "resourceType", 32);
  if (!isShareResourceType(value)) mcpInvalidArgument("resourceType is invalid");
  return value;
}

async function mcpRequireOwnedResource(context: CloudMcpToolContext, resourceType: ShareResourceType, resourceId: string) {
  const services = context.services;
  const owned = resourceType === "session" ? Boolean(await services.findOwnedSession(resourceId))
    : resourceType === "collection" ? Boolean(await services.findOwnedCollection(resourceId))
      : resourceType === "batch" ? Boolean(await services.getBatch(resourceId))
        : (await services.listProjects()).some((project) => project.id === resourceId);
  if (!owned) mcpNotFound(resourceType);
}

function mcpShareExpiry(context: CloudMcpToolContext, args: Record<string, unknown>) {
  const value = mcpOptionalTextArg(args, "expiresAt", 64);
  if (!value) return null;
  const timestamp = Date.parse(value);
  const now = context.now?.() ?? Date.now();
  if (!Number.isFinite(timestamp) || timestamp <= now || timestamp > now + 365 * 24 * 60 * 60 * 1000) {
    mcpInvalidArgument("expiresAt must be in the future and within one year");
  }
  return new Date(timestamp).toISOString();
}

export const SHARES_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_shares",
    async run(context) {
      if (context.actor.kind === "agent_key") mcpRequireAccountScope(context);
      const shares = (await context.services.listShareTokens()).map((share) => ({
        id: share.id,
        resourceType: share.resourceType,
        resourceId: share.resourceId,
        ownerId: share.ownerId,
        status: share.status,
        expiresAt: share.expiresAt,
        createdAt: share.createdAt,
        updatedAt: share.updatedAt,
      }));
      return { shares };
    },
  },
];

export const SHARES_WRITE_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.publish_share",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const resourceType = mcpResourceTypeArg(args);
      const resourceId = mcpResourceIdArg(args, "resourceId");
      await mcpRequireOwnedResource(context, resourceType, resourceId);
      const shareToken = await context.services.createShareToken(resourceType, resourceId, mcpShareExpiry(context, args));
      if (!shareToken) throw new McpToolError("Share publication unavailable", { code: "INTERNAL", key: "errors.common.internal" });
      return { expiresAt: shareToken.expiresAt, resourceId, resourceType, token: shareToken.token };
    },
  },
  {
    name: "pinar.revoke_share",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const resourceType = mcpResourceTypeArg(args);
      const resourceId = mcpResourceIdArg(args, "resourceId");
      await mcpRequireOwnedResource(context, resourceType, resourceId);
      if (!await context.services.revokeShareToken(resourceType, resourceId)) {
        throw new McpToolError("Share token not found", { code: "NOT_FOUND", key: "errors.share.notFound" });
      }
      return { ok: true, resourceId, resourceType };
    },
  },
];
