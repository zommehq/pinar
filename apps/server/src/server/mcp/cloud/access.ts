import type { AgentKeyResourceType } from "../../agent-keys";
import { McpToolError } from "../../mcp-protocol";
import type { CloudMcpToolContext } from "./types";

export const MCP_USER_WRITE_UNAVAILABLE = "This action is not available to the assistant yet";

export function mcpRequireAccountScope(context: Pick<CloudMcpToolContext, "actor">) {
  if (context.actor.kind === "user") {
    if (!context.actor.writes) throw new McpToolError(MCP_USER_WRITE_UNAVAILABLE);
    return;
  }
  if (context.actor.key.resourceType !== "account") {
    throw new McpToolError("Account scope required", { code: "FORBIDDEN", key: "errors.common.forbidden" });
  }
}

export function mcpNotFound(resourceType: Exclude<AgentKeyResourceType, "account"> | "pin" | "comment"): never {
  throw new McpToolError("Resource not found", { code: "NOT_FOUND", key: "errors." + resourceType + ".notFound" });
}

export async function mcpRequireRead(
  context: CloudMcpToolContext,
  resourceType: Exclude<AgentKeyResourceType, "account">,
  resourceId: string,
) {
  // User actors rely on the service's ownership / accepted-collaborator check.
  if (context.actor.kind === "user") return;
  if (!await context.services.agentKeyCoversResource(context.actor.key, resourceType, resourceId)) {
    mcpNotFound(resourceType);
  }
}

// User actors may read accepted collaborations; agent keys retain owner-only reads.
export function mcpPinSession(context: CloudMcpToolContext, sessionId: string) {
  return context.actor.kind === "user"
    ? context.services.findAccessibleSession(sessionId)
    : context.services.findOwnedSession(sessionId);
}

// The dispatcher checks tool scopes. This guard only checks resource coverage;
// unlike workspace mutations, scoped keys may act on sessions they cover.
export async function mcpRequireSessionMutation(context: CloudMcpToolContext, sessionId: string) {
  if (context.actor.kind === "user") {
    // Account scope: findOwnedSession in each handler is the session check.
    if (!context.actor.writes) throw new McpToolError(MCP_USER_WRITE_UNAVAILABLE);
    return;
  }
  if (!await context.services.agentKeyCoversResource(context.actor.key, "session", sessionId)) {
    mcpNotFound("session");
  }
}
