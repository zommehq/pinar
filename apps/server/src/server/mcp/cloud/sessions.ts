import { formatSessionMarkdown } from "../../markdown";
import { MCP_MAX_ARGUMENT_LENGTH, MCP_MAX_SESSION_TEXT_LENGTH, MCP_MAX_LIST_SIZE } from "../../mcp-tools-cloud";
import { mcpRequireAccountScope, mcpRequireSessionMutation, mcpNotFound, mcpRequireRead } from "./access";
import {
  mcpInvalidArgument, mcpIsRecord, mcpLimitArg, mcpOffsetArg, mcpOptionalResourceIdArg,
  mcpOptionalTextArg, mcpResourceIdArg, mcpSessionUrl, mcpStringArrayArg, mcpTextArg,
} from "./args";
import { mcpContentTools } from "./content-errors";
import type { CloudMcpTool, CloudMcpToolContext } from "./types";

export const SESSIONS_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_sessions",
    async run(context, args) {
      const collectionId = mcpOptionalResourceIdArg(args, "collectionId") || "";
      const batchId = mcpOptionalResourceIdArg(args, "batchId") || "";
      const query = mcpOptionalTextArg(args, "query", MCP_MAX_ARGUMENT_LENGTH) || "";
      const limit = mcpLimitArg(args, "limit", MCP_MAX_LIST_SIZE);
      const offset = mcpOffsetArg(args);
      if (collectionId) await mcpRequireRead(context, "collection", collectionId);
      if (batchId) await mcpRequireRead(context, "batch", batchId);
      const sessions = await context.services.sessionSummaries(query, limit, collectionId, batchId, offset);
      const visible = [];
      for (const session of sessions) {
        // User actors see every summary allowed by ownership or collaboration.
        if (context.actor.kind !== "user") {
          if (context.actor.key.resourceType === "session" && session.id !== context.actor.key.resourceId) continue;
          if (!await context.services.agentKeyCoversResource(context.actor.key, "session", String(session.id))) continue;
        }
        visible.push(session);
      }
      return { limit, offset, sessions: visible };
    },
  },
  {
    name: "pinar.get_session_markdown",
    async run(context, args) {
      return mcpSessionFullMarkdown(context, mcpResourceIdArg(args, "sessionId"));
    },
  },
];

async function mcpSessionFullMarkdown(context: CloudMcpToolContext, sessionId: string) {
  await mcpRequireRead(context, "session", sessionId);
  await context.services.requireAggregateLimit(
    "SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(pins_json)), 0) AS bytes FROM sessions WHERE id = ?",
    sessionId,
  );
  const accessible = await context.services.findAccessibleSession(sessionId);
  if (!accessible) mcpNotFound("session");
  const session = await context.services.decorateCloudSession(accessible);
  const preferences = await context.services.readOwnerDeliveryPreferences();
  return formatSessionMarkdown(
    session,
    `${context.origin}/v/${sessionId}`,
    await context.services.listAgentExecutions(sessionId),
    await context.services.listPinReviews(sessionId),
    preferences,
  );
}

export const SESSIONS_WRITE_TOOLS: CloudMcpTool[] = mcpContentTools([
  {
    name: "pinar.create_session",
    async run(context, args) {
      mcpRequireAccountScope(context);
      if (Object.keys(args).some((key) => key !== "page" && key !== "collectionId" && key !== "batchId")) {
        mcpInvalidArgument("Unexpected argument");
      }
      // An explicitly present empty-string destination is a caller error
      // (rejected before any write); only an omitted destination falls
      // back to the default collection / no batch.
      if (Object.hasOwn(args, "collectionId") && args.collectionId === "") mcpInvalidArgument("collectionId is invalid");
      if (Object.hasOwn(args, "batchId") && args.batchId === "") mcpInvalidArgument("batchId is invalid");
      if (!mcpIsRecord(args.page)) mcpInvalidArgument("page is required");
      const page = args.page;
      if (Object.keys(page).some((key) => key !== "title" && key !== "url" && key !== "description")) {
        mcpInvalidArgument("Unexpected argument");
      }
      const title = mcpTextArg(page, "title", MCP_MAX_SESSION_TEXT_LENGTH);
      const description = mcpOptionalTextArg(page, "description", MCP_MAX_SESSION_TEXT_LENGTH);
      const url = mcpSessionUrl(page.url, "page.url");
      const collectionId = mcpOptionalTextArg(args, "collectionId", MCP_MAX_ARGUMENT_LENGTH) || "";
      const batchId = mcpOptionalTextArg(args, "batchId", MCP_MAX_ARGUMENT_LENGTH);
      const session = await context.services.createMcpSession(
        { collectionId, description, redacted: url.redacted, title, url: url.url },
        batchId,
      );
      return { session };
    },
  },
  {
    name: "pinar.update_session",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      await mcpRequireSessionMutation(context, sessionId);
      if (Object.keys(args).some((key) => key !== "sessionId" && key !== "page" && key !== "reproduction")) {
        mcpInvalidArgument("Unexpected argument");
      }
      const page = mcpIsRecord(args.page) ? args.page : {};
      if (Object.keys(page).some((key) => key !== "title" && key !== "url" && key !== "description")) {
        mcpInvalidArgument("page is invalid");
      }
      // An explicit "" title is invalid and rejects the whole update
      // (even when a valid description is also present); only an omitted
      // title leaves it unchanged. mcpOptionalTextArg would otherwise
      // collapse "" to "absent".
      if (Object.hasOwn(page, "title") && page.title === "") mcpInvalidArgument("title is invalid");
      const title = mcpOptionalTextArg(page, "title", MCP_MAX_SESSION_TEXT_LENGTH);
      const url = page.url === undefined ? null : mcpSessionUrl(page.url, "page.url");
      // An explicit "" (or whitespace-only) description clears the stored
      // value; the key's absence leaves it unchanged. mcpOptionalTextArg
      // collapses "" to null, so the clear must be detected from presence.
      let description: string | null = null;
      let descriptionProvided = false;
      if (Object.hasOwn(page, "description")) {
        const rawDescription = page.description;
        if (typeof rawDescription !== "string") mcpInvalidArgument("description is invalid");
        const trimmedDescription = rawDescription.trim();
        if (
          trimmedDescription.length > MCP_MAX_SESSION_TEXT_LENGTH
          || /[\u0000-\u001f\u007f]/.test(trimmedDescription)
        ) {
          mcpInvalidArgument("description is invalid");
        }
        description = trimmedDescription;
        descriptionProvided = true;
      }
      if (!title && !descriptionProvided && !url && !Object.hasOwn(args, "reproduction")) {
        mcpInvalidArgument("No changes provided");
      }
      const session = await context.services.updateMcpSession(sessionId, {
        description,
        redacted: url ? url.redacted : null,
        reproduction: Object.hasOwn(args, "reproduction") ? args.reproduction : undefined,
        title,
        url: url ? url.url : null,
      });
      if (!session) mcpNotFound("session");
      return { session };
    },
  },
  {
    name: "pinar.delete_session",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      await mcpRequireSessionMutation(context, sessionId);
      if (!await context.services.deleteMcpSession(sessionId)) mcpNotFound("session");
      return { ok: true, sessionId };
    },
  },
  {
    name: "pinar.move_session",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const collectionId = mcpResourceIdArg(args, "collectionId");
      const collection = await context.services.getRawCollection(collectionId);
      if (!collection || collection.ownerId !== context.principal.id) mcpNotFound("collection");
      const session = await context.services.moveSession(sessionId, collectionId);
      if (!session) mcpNotFound("session");
      return { session };
    },
  },
  {
    name: "pinar.reorder_sessions",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const sessions = await context.services.reorderSessionIds(
        mcpResourceIdArg(args, "collectionId"),
        mcpStringArrayArg(args, "ids"),
      );
      return { sessions };
    },
  },
]);
