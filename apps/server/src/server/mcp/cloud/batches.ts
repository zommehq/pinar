import type { PinReviewStatus, Session } from "@pinar/shared";
import { formatBatchMarkdown } from "../../markdown";
import { MCP_MAX_LIST_SIZE } from "../../mcp-tools-cloud";
import { MCP_MAX_NAME_LENGTH, mcpInvalidArgument, mcpTextArg, mcpLimitArg, mcpOffsetArg, mcpResourceIdArg } from "./args";
import { mcpNotFound, mcpRequireAccountScope, mcpRequireRead } from "./access";
import type { CloudMcpTool, CloudMcpToolContext } from "./types";

export const BATCHES_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_batches",
    async run(context, args) {
      const limit = mcpLimitArg(args, "limit", MCP_MAX_LIST_SIZE);
      const offset = mcpOffsetArg(args);
      const batches = await context.services.listBatches();
      // The web user actor sees every batch of its account, like an
      // account-scoped key; a scoped key only sees the one it covers.
      const scoped = context.actor.kind !== "user" ? context.actor.key : null;
      return {
        batches: !scoped || scoped.resourceType === "account"
          ? batches.slice(offset, offset + limit)
          : scoped.resourceType === "batch"
            ? batches.filter((batch) => batch.id === scoped.resourceId).slice(offset, offset + limit)
            : [],
        limit,
        offset,
      };
    },
  },
  {
    name: "pinar.get_batch_markdown",
    async run(context, args) {
      return mcpBatchMarkdown(context, mcpResourceIdArg(args, "batchId"));
    },
  },
];

async function mcpBatchMarkdown(context: CloudMcpToolContext, batchId: string) {
  await mcpRequireRead(context, "batch", batchId);
  const batch = await context.services.getBatch(batchId);
  if (!batch) mcpNotFound("batch");
  await context.services.requireAggregateLimit(
    "SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(pins_json)), 0) AS bytes FROM sessions WHERE batch_id = ? AND user_id = ?",
    batchId,
    context.principal.id,
  );
  const sessions: Session[] = [];
  for (let offset = 0; ; offset += MCP_MAX_LIST_SIZE) {
    const page = await context.services.listSessions(
      "",
      String(MCP_MAX_LIST_SIZE),
      "",
      batchId,
      String(offset),
    );
    sessions.push(...page);
    if (page.length < MCP_MAX_LIST_SIZE) break;
  }
  const preferences = await context.services.readOwnerDeliveryPreferences();
  const pageData = await mapBatch(sessions, async (session) => {
    return { executions: [], reviews: await context.services.listPinReviews(session.id), session };
  });
  const statusByPinId: Record<string, PinReviewStatus> = {};
  for (const { reviews } of pageData) {
    for (const review of reviews) statusByPinId[review.pinId] = review.status;
  }
  return formatBatchMarkdown(batch, sessions, statusByPinId, context.origin, { ...preferences, includeViewerContent: false });
}

async function mapBatch<T, R>(items: T[], worker: (item: T) => Promise<R>, concurrency = 8): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function consume() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => consume()));
  return results;
}

export const BATCHES_WRITE_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.create_batch",
    async run(context, args) {
      mcpRequireAccountScope(context);
      if (Object.keys(args).some((key) => key !== "label")) mcpInvalidArgument("Unexpected argument");
      const batch = await context.services.createBatch(mcpTextArg(args, "label", MCP_MAX_NAME_LENGTH));
      if (!batch) mcpNotFound("batch");
      return { batch };
    },
  },
  {
    name: "pinar.rename_batch",
    async run(context, args) {
      mcpRequireAccountScope(context);
      if (Object.keys(args).some((key) => key !== "batchId" && key !== "label")) mcpInvalidArgument("Unexpected argument");
      const batch = await context.services.renameBatch(
        mcpResourceIdArg(args, "batchId"),
        mcpTextArg(args, "label", MCP_MAX_NAME_LENGTH),
      );
      if (!batch) mcpNotFound("batch");
      return { batch };
    },
  },
  {
    name: "pinar.finish_batch",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const batchId = mcpResourceIdArg(args, "batchId");
      if (Object.hasOwn(args, "finishedAt")) mcpInvalidArgument("finishedAt is not accepted");
      const batch = await context.services.finishBatch(batchId);
      if (!batch) mcpNotFound("batch");
      return { batch, ok: true };
    },
  },
  {
    name: "pinar.delete_batch",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const batchId = mcpResourceIdArg(args, "batchId");
      if (!(await context.services.deleteBatch(batchId))) {
        mcpNotFound("batch");
      }
      return { ok: true, batchId };
    },
  },
];
