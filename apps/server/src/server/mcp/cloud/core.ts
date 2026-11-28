import { AGENT_KEY_NO_EXPIRY } from "../../agent-keys";
import { McpToolError } from "../../mcp-protocol";
import type { CloudMcpTool } from "./types";

export const CORE_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.key_scope",
    async run(context) {
      // The assistant has no agent key to describe: the tool is part of
      // the agent-key surface only (the assistant policy excludes it).
      if (context.actor.kind !== "agent_key") throw new McpToolError("Unknown tool", { code: "NOT_FOUND", key: "errors.mcp.unknownTool" });
      return {
        id: context.actor.key.id,
        expiresAt: context.actor.key.expiresAt === AGENT_KEY_NO_EXPIRY ? null : context.actor.key.expiresAt,
        scopes: context.actor.key.scopes,
        permission: context.actor.key.permission,
        resourceId: context.actor.key.resourceId,
        resourceType: context.actor.key.resourceType,
      };
    },
  },
];
