import { McpToolError } from "../../mcp-protocol";
import { mcpNotFound, mcpRequireAccountScope } from "./access";
import { mcpResourceIdArg, mcpTextArg } from "./args";
import type { CloudMcpTool } from "./types";

export const COLLABORATORS_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_collaborators",
    async run(context, args) {
      // The assistant may read as its logged-in account without enabling writes.
      if (context.actor.kind === "agent_key") mcpRequireAccountScope(context);
      const collectionId = mcpResourceIdArg(args, "collectionId");
      if (!await context.services.findOwnedCollection(collectionId)) mcpNotFound("collection");
      return { collaborators: await context.services.listCollaborators(collectionId) };
    },
  },
];

export const COLLABORATORS_WRITE_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.invite_collaborator",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const collectionId = mcpResourceIdArg(args, "collectionId");
      const email = mcpTextArg(args, "email", 320);
      const keyId = context.actor.kind === "agent_key" ? context.actor.key.id : null;
      const result = await context.services.inviteCollaborator(collectionId, email, keyId);
      if (result.ok) return { collaborator: result.collaborator };
      switch (result.reason) {
        case "not_found": mcpNotFound("collection");
        case "subscription": throw new McpToolError("Subscription required", { code: "FORBIDDEN", key: "errors.billing.subscriptionRequired" });
        case "invalid_email":
        case "self": throw new McpToolError("Invalid email", { code: "VALIDATION", key: "errors.mcp.invalidArgument" });
        case "duplicate": throw new McpToolError("Collaborator already invited", { code: "CONFLICT", key: "errors.collaborator.alreadyInvited" });
        case "rate_limited": throw new McpToolError("Too many invitations", { code: "RATE_LIMITED", key: "errors.collaborator.rateLimited" });
      }
    },
  },
  {
    name: "pinar.revoke_collaborator",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const collectionId = mcpResourceIdArg(args, "collectionId");
      const collaboratorId = mcpResourceIdArg(args, "collaboratorId");
      const keyId = context.actor.kind === "agent_key" ? context.actor.key.id : null;
      if (!await context.services.findOwnedCollection(collectionId)
        || !await context.services.revokeCollaborator(collectionId, collaboratorId, keyId)) {
        throw new McpToolError("Collaborator not found", { code: "NOT_FOUND", key: "errors.collaborator.notFound" });
      }
      return { ok: true };
    },
  },
];
