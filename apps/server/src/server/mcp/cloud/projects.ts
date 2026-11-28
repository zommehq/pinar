import { formatProjectMarkdown } from "../../markdown";
import { MCP_MAX_LIST_SIZE } from "../../mcp-tools-cloud";
import { mcpNameArg, mcpStringArrayArg, mcpLimitArg, mcpOffsetArg, mcpResourceIdArg } from "./args";
import { mcpNotFound, mcpRequireAccountScope, mcpRequireRead } from "./access";
import type { CloudMcpTool, CloudMcpToolContext } from "./types";

export const PROJECTS_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_projects",
    async run(context, args) {
      const projectIds = await mcpProjectIdsForKey(context);
      const limit = mcpLimitArg(args, "limit", MCP_MAX_LIST_SIZE);
      const offset = mcpOffsetArg(args);
      const projects = (await context.services.listProjects())
        .filter((project) => projectIds.has(project.id))
        .slice(offset, offset + limit);
      return { limit, offset, projects };
    },
  },
  {
    name: "pinar.get_project_markdown",
    async run(context, args) {
      return mcpProjectMarkdown(context, mcpResourceIdArg(args, "projectId"));
    },
  },
];

async function mcpProjectIdsForKey(context: CloudMcpToolContext) {
  const projects = await context.services.listProjects();
  if (context.actor.kind === "user" || context.actor.key.resourceType === "account") return new Set(projects.map((project) => project.id));
  if (context.actor.key.resourceType === "project") return new Set([context.actor.key.resourceId || ""]);
  const key = context.actor.key;
  let projectId = "";
  if (key.resourceType === "collection") {
    projectId = (await context.services.getRawCollection(key.resourceId || ""))?.projectId || "";
  } else if (key.resourceType === "session") {
    const session = await context.services.getRawSession(key.resourceId || "");
    projectId = session?.collectionId
      ? (await context.services.getRawCollection(session.collectionId))?.projectId || ""
      : "";
  } else if (key.resourceType === "batch") {
    const sessions = await context.services.listSessions("", "1", "", key.resourceId || "", "0");
    projectId = sessions[0]?.collectionId
      ? (await context.services.getRawCollection(sessions[0].collectionId))?.projectId || ""
      : "";
  }
  return new Set(projectId ? [projectId] : []);
}

async function mcpProjectMarkdown(context: CloudMcpToolContext, projectId: string) {
  await mcpRequireRead(context, "project", projectId);
  await context.services.requireAggregateLimit(
    "SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(s.pins_json)), 0) AS bytes FROM sessions s JOIN collections c ON c.id = s.collection_id WHERE c.project_id = ? AND s.user_id = ?",
    projectId,
    context.principal.id,
  );
  const project = await context.services.findPrivateProject(projectId);
  if (!project) mcpNotFound("project");
  const preferences = await context.services.readOwnerDeliveryPreferences();
  return formatProjectMarkdown(project, context.origin, { ...preferences, includeViewerContent: false });
}

export const PROJECTS_WRITE_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.create_project",
    async run(context, args) {
      mcpRequireAccountScope(context);
      return { project: await context.services.createProject(mcpNameArg(args)) };
    },
  },
  {
    name: "pinar.rename_project",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const project = await context.services.renameProject(mcpResourceIdArg(args, "projectId"), mcpNameArg(args));
      if (!project) mcpNotFound("project");
      return { project };
    },
  },
  {
    name: "pinar.reorder_projects",
    async run(context, args) {
      mcpRequireAccountScope(context);
      return { projects: await context.services.reorderProjects(mcpStringArrayArg(args, "ids")) };
    },
  },
  {
    name: "pinar.delete_project",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const projectId = mcpResourceIdArg(args, "projectId");
      if (!(await context.services.deleteProjectContainer(projectId))) {
        mcpNotFound("project");
      }
      return { ok: true, projectId };
    },
  },
];
