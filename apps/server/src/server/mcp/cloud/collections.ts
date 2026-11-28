import type { Collection, CollectionPlacement, ProjectTreeCollection } from "@pinar/shared";
import { formatCollectionMarkdown } from "../../markdown";
import { McpToolError } from "../../mcp-protocol";
import { MCP_MAX_LIST_SIZE } from "../../mcp-tools-cloud";
import { mcpInvalidArgument, mcpNameArg, mcpCollectionPlacementsArg, mcpOptionalTextArg, mcpLimitArg, mcpOffsetArg, mcpResourceIdArg } from "./args";
import { mcpNotFound, mcpRequireAccountScope, mcpRequireRead } from "./access";
import type { CloudMcpTool, CloudMcpToolContext } from "./types";

export const COLLECTIONS_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_collections",
    async run(context, args) {
      const projectId = mcpResourceIdArg(args, "projectId");
      await mcpRequireRead(context, "project", projectId);
      const limit = mcpLimitArg(args, "limit", MCP_MAX_LIST_SIZE);
      const offset = mcpOffsetArg(args);
      const collections = await context.services.listCollections(projectId);
      const filtered = [];
      for (const collection of collections) {
        if (context.actor.kind === "user"
          || await context.services.agentKeyCoversResource(context.actor.key, "collection", collection.id)) {
          filtered.push(collection);
        }
      }
      return { collections: filtered.slice(offset, offset + limit), limit, offset };
    },
  },
  {
    name: "pinar.get_collection_markdown",
    async run(context, args) {
      return mcpCollectionMarkdown(context, mcpResourceIdArg(args, "collectionId"));
    },
  },
];

async function mcpCollectionMarkdown(context: CloudMcpToolContext, collectionId: string) {
  await mcpRequireRead(context, "collection", collectionId);
  await context.services.requireAggregateLimit(
    "SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(pins_json)), 0) AS bytes FROM sessions WHERE collection_id = ?",
    collectionId,
  );
  const collection = await context.services.findAccessibleCollection(collectionId);
  if (!collection) mcpNotFound("collection");
  const sessions = await context.services.listCollectionSessions(collectionId);
  const preferences = await context.services.readOwnerDeliveryPreferences();
  const tree: ProjectTreeCollection = { ...collection, sessions };
  return formatCollectionMarkdown(tree, context.origin, { ...preferences, includeViewerContent: false });
}

export const COLLECTIONS_WRITE_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.create_collection",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const projectId = mcpResourceIdArg(args, "projectId");
      const name = mcpNameArg(args);
      const parentId = mcpOptionalTextArg(args, "parentId");
      if (!(await context.services.listProjects()).some((project) => project.id === projectId)) mcpNotFound("project");
      if (parentId && !(await context.services.listCollections(projectId)).some((item) => item.id === parentId)) {
        mcpInvalidArgument("Invalid collection parent");
      }
      const collection = await context.services.createCollection(projectId, name, parentId);
      if (!collection) mcpNotFound("project");
      return { collection };
    },
  },
  {
    name: "pinar.rename_collection",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const collection = await context.services.renameCollection(mcpResourceIdArg(args, "collectionId"), mcpNameArg(args));
      if (!collection) mcpNotFound("collection");
      return { collection };
    },
  },
  {
    name: "pinar.reorder_collections",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const projectId = mcpResourceIdArg(args, "projectId");
      const items = mcpCollectionPlacementsArg(args);
      if (!(await context.services.listProjects()).some((project) => project.id === projectId)) mcpNotFound("project");
      validateCollectionHierarchy(await context.services.listCollections(projectId), items);
      const collections = await context.services.reorderCollections(projectId, items);
      if (!collections) mcpInvalidArgument("Invalid collection hierarchy");
      return { collections };
    },
  },
  {
    name: "pinar.delete_collection",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const collectionId = mcpResourceIdArg(args, "collectionId");
      if (!(await context.services.deleteCollectionContainer(collectionId))) {
        mcpNotFound("collection");
      }
      return { ok: true, collectionId };
    },
  },
];

// Match the persistence planner's refusals while distinguishing cycles from
// malformed membership and parents. Persistence still checks the final plan.
function validateCollectionHierarchy(collections: Collection[], items: CollectionPlacement[]) {
  if (items.length !== collections.length) mcpInvalidArgument("Invalid collection list");
  const byId = new Map(collections.map((collection) => [collection.id, collection]));
  const parents = new Map<string, string | null>();
  for (const { id, parentId } of items) {
    const collection = byId.get(id);
    if (!collection || (parentId && !byId.has(parentId))) mcpInvalidArgument("Invalid collection parent or id");
    if (collection.isProtected && parentId) mcpInvalidArgument("Protected collections must remain at the root");
    parents.set(id, parentId);
  }
  for (const id of parents.keys()) {
    const ancestors = new Set([id]);
    let parentId = parents.get(id) || null;
    while (parentId) {
      if (ancestors.has(parentId)) {
        throw new McpToolError("Invalid collection hierarchy", { code: "CONFLICT", key: "errors.collection.cycle" });
      }
      ancestors.add(parentId);
      parentId = parents.get(parentId) || null;
    }
  }
}
