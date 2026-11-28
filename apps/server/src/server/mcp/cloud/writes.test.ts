import { expect, test } from "bun:test";
import type { Collection, Project } from "@pinar/shared";
import { scopesForLegacyPermission } from "../../../lib/agent-scopes";
import { McpToolError } from "../../mcp-protocol";
import { CLOUD_WRITE_TOOLS } from "./registry";
import type { CloudMcpBatch, CloudMcpServices, CloudMcpToolContext } from "./types";

const NOW = "2026-10-28T12:00:00.000Z";

function makeContext(overrides: Partial<CloudMcpServices> = {}): CloudMcpToolContext {
  const project: Project = {
    createdAt: NOW, id: "project_write", icon: "folder", isProtected: false,
    name: "Project", ownerId: "owner", position: 0, updatedAt: NOW,
  };
  const collection: Collection = {
    createdAt: NOW, id: "collection_write", isProtected: false, name: "Collection",
    ownerId: "owner", parentId: null, position: 0, projectId: project.id, updatedAt: NOW,
  };
  const batch: CloudMcpBatch = {
    finishedAt: null, id: "batch_write", label: "Batch", sessionCount: 1, startedAt: NOW,
  };
  const unexpected = async (): Promise<never> => { throw new Error("Unexpected service call"); };
  const services: CloudMcpServices = {
    listShareTokens: unexpected, writeOwnerDeliveryPreferences: unexpected,
    listAgentKeys: async () => { throw new Error("Unexpected key service call"); },
    listAgentKeyAuditEvents: async () => { throw new Error("Unexpected key service call"); },
    createAgentKey: async () => { throw new Error("Unexpected key service call"); },
    revokeAgentKey: async () => { throw new Error("Unexpected key service call"); },
    canCreateAgentKeyForResource: async () => { throw new Error("Unexpected key service call"); },
    listCollaborators: async () => { throw new Error("Unexpected collaborator service call"); },
    inviteCollaborator: async () => { throw new Error("Unexpected collaborator service call"); },
    revokeCollaborator: async () => { throw new Error("Unexpected collaborator service call"); },
    createShareToken: async () => { throw new Error("Unexpected share service call"); },
    revokeShareToken: async () => { throw new Error("Unexpected share service call"); },
    findOwnedCollection: async () => { throw new Error("Unexpected share service call"); },
    moveSession: async () => { throw new Error("Unexpected content service call"); },
    reorderSessionIds: async () => { throw new Error("Unexpected content service call"); },
    createMcpSession: async () => { throw new Error("Unexpected content service call"); },
    updateMcpSession: async () => { throw new Error("Unexpected content service call"); },
    deleteMcpSession: async () => { throw new Error("Unexpected content service call"); },
    createMcpPin: async () => { throw new Error("Unexpected content service call"); },
    deleteMcpPin: async () => { throw new Error("Unexpected content service call"); },
    persistSession: async () => { throw new Error("Unexpected content service call"); },
    findPinComment: async () => { throw new Error("Unexpected content service call"); },
    insertPinComment: async () => { throw new Error("Unexpected content service call"); },
    updatePinCommentBody: async () => { throw new Error("Unexpected content service call"); },
    deletePinComment: async () => { throw new Error("Unexpected content service call"); },
    applyCloudPinReview: async () => { throw new Error("Unexpected content service call"); },

    agentKeyCoversResource: unexpected,
    listProjects: async () => [project], listCollections: async () => [collection],
    createProject: async (name) => ({ ...project, name }),
    renameProject: async (_id, name) => ({ ...project, name }),
    reorderProjects: async () => [project], deleteProjectContainer: async () => true,
    createCollection: async (_projectId, name, parentId) => ({ ...collection, name, parentId }),
    renameCollection: async (_id, name) => ({ ...collection, name }),
    reorderCollections: async () => [collection], deleteCollectionContainer: async () => true,
    createBatch: async (label) => ({ ...batch, label }),
    renameBatch: async (_id, label) => ({ ...batch, label }),
    finishBatch: async () => ({ ...batch, finishedAt: NOW }), deleteBatch: async () => true,
    getRawCollection: unexpected, getRawSession: unexpected, listSessions: unexpected,
    sessionSummaries: unexpected, requireAggregateLimit: unexpected, findPrivateProject: unexpected,
    findAccessibleCollection: unexpected, listCollectionSessions: unexpected,
    readOwnerDeliveryPreferences: unexpected, findAccessibleSession: unexpected,
    findOwnedSession: unexpected, decorateCloudSession: unexpected, listAgentExecutions: unexpected,
    listPinReviews: unexpected, listPinComments: unexpected, getBatch: unexpected, listBatches: unexpected,
    ...overrides,
  };
  return {
    actor: { kind: "agent_key", key: {
      accountId: "owner", createdAt: NOW, expiresAt: "2026-11-01T00:00:00.000Z", id: "key_write",
      lastUsedAt: null, name: "Write key", parentKeyId: null, permission: "full", prefix: "pinar_ak_",
      resourceId: null, resourceType: "account", revokedAt: null, scopes: scopesForLegacyPermission("full"),
    } },
    origin: "https://pinar.test", principal: { id: "owner" }, services,
  };
}

interface WriteCase {
  name: string;
  args: Record<string, unknown>;
  service: keyof CloudMcpServices;
  result: Record<string, unknown>;
}

const writes: WriteCase[] = [
  { name: "create_project", args: { name: " Project " }, service: "createProject", result: { project: { id: "project_write", name: "Project" } } },
  { name: "rename_project", args: { projectId: "project_write", name: "Renamed" }, service: "renameProject", result: { project: { id: "project_write", name: "Renamed" } } },
  { name: "reorder_projects", args: { ids: ["project_write"] }, service: "reorderProjects", result: { projects: [{ id: "project_write" }] } },
  { name: "delete_project", args: { projectId: "project_write" }, service: "deleteProjectContainer", result: { ok: true, projectId: "project_write" } },
  { name: "create_collection", args: { projectId: "project_write", name: "Collection" }, service: "createCollection", result: { collection: { id: "collection_write", parentId: null } } },
  { name: "rename_collection", args: { collectionId: "collection_write", name: "Renamed" }, service: "renameCollection", result: { collection: { id: "collection_write", name: "Renamed" } } },
  { name: "reorder_collections", args: { projectId: "project_write", items: [{ id: "collection_write", parentId: null }] }, service: "reorderCollections", result: { collections: [{ id: "collection_write" }] } },
  { name: "delete_collection", args: { collectionId: "collection_write" }, service: "deleteCollectionContainer", result: { ok: true, collectionId: "collection_write" } },
  { name: "create_batch", args: { label: " Batch " }, service: "createBatch", result: { batch: { id: "batch_write", label: "Batch" } } },
  { name: "rename_batch", args: { batchId: "batch_write", label: "Renamed" }, service: "renameBatch", result: { batch: { id: "batch_write", label: "Renamed" } } },
  { name: "finish_batch", args: { batchId: "batch_write" }, service: "finishBatch", result: { ok: true, batch: { id: "batch_write", finishedAt: NOW } } },
  { name: "delete_batch", args: { batchId: "batch_write" }, service: "deleteBatch", result: { ok: true, batchId: "batch_write" } },
];

function run(name: string, context: CloudMcpToolContext, args: Record<string, unknown>) {
  return CLOUD_WRITE_TOOLS["pinar." + name].run(context, args);
}

function errorText(code: string, key: string) { return JSON.stringify({ code, key }); }

test("the write registry contains the twelve organization writes", () => {
  expect(Object.keys(CLOUD_WRITE_TOOLS).filter((name) => writes.some((item) => name === "pinar." + item.name)).sort())
    .toEqual(writes.map(({ name }) => "pinar." + name).sort());
});

for (const item of writes) {
  test(item.name + " preserves its successful response", async () => {
    const context = makeContext();
    const result = await run(item.name, context, item.args);
    expect(result).toMatchObject(item.result);
  });

  test(item.name + " refuses scoped keys and unconfirmed user writes before services", async () => {
    const context = makeContext();
    for (const service of Object.keys(context.services)) {
      Object.defineProperty(context.services, service, { value: async () => { throw new Error("Guard must run first"); } });
    }
    if (context.actor.kind !== "agent_key") throw new Error("Expected key actor");
    for (const resourceType of ["project", "collection", "session", "batch"] satisfies Array<"project" | "collection" | "session" | "batch">) {
      context.actor.key.resourceType = resourceType;
      context.actor.key.resourceId = "scoped_resource";
      await expect(run(item.name, context, {})).rejects.toThrow(errorText("FORBIDDEN", "errors.common.forbidden"));
    }
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: false };
    await expect(run(item.name, context, {})).rejects.toThrow("This action is not available to the assistant yet");
  });

  test(item.name + " allows confirmed user writes", async () => {
    const context = makeContext();
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: true };
    const result = await run(item.name, context, item.args);
    expect(result).toMatchObject(item.result);
  });

  test(item.name + " preserves structured infrastructure errors", async () => {
    const context = makeContext();
    const failure = new McpToolError("Timed out", { code: "TIMEOUT", key: "errors.common.timeout" });
    Object.defineProperty(context.services, item.service, { value: async () => { throw failure; } });
    await expect(run(item.name, context, item.args)).rejects.toBe(failure);
  });
}

test("missing mutation targets retain resource-specific NOT_FOUND keys", async () => {
  const context = makeContext({
    renameProject: async () => null, deleteProjectContainer: async () => false,
    createCollection: async () => null, renameCollection: async () => null,
    deleteCollectionContainer: async () => false, createBatch: async () => null,
    renameBatch: async () => null, finishBatch: async () => null, deleteBatch: async () => false,
  });
  for (const item of writes.filter(({ name }) => !["create_project", "reorder_projects", "reorder_collections"].includes(name))) {
    const resource = item.name === "create_collection" ? "project" : item.name.split("_")[1];
    await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors." + resource + ".notFound"));
  }
});

test("names, ids, placements and batch argument allow-lists use VALIDATION", async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ...["create_project", "rename_project", "create_collection", "rename_collection"].flatMap((name) =>
      [" ", "x".repeat(201), "\u0000"].map((value): [string, Record<string, unknown>] =>
        [name, { projectId: "project_write", collectionId: "collection_write", name: value }])),
    ...["create_batch", "rename_batch"].flatMap((name) =>
      [" ", "x".repeat(201), "\u0000"].map((label): [string, Record<string, unknown>] =>
        [name, { ...(name === "rename_batch" ? { batchId: "batch_write" } : {}), label }])),
    ["reorder_projects", { ids: ["project_write", "project_write"] }],
    ["reorder_projects", { ids: ["../bad"] }],
    ["reorder_projects", { ids: Array.from({ length: 101 }, () => "project_write") }],
    ["reorder_collections", { projectId: "project_write", items: [] }],
    ["reorder_collections", { projectId: "project_write", items: [{ id: "unknown" }] }],
    ["reorder_collections", { projectId: "project_write", items: [{ id: "collection_write" }, { id: "collection_write" }] }],
    ["reorder_collections", { projectId: "project_write", items: [{ id: "collection_write", parentId: "unknown" }] }],
    ["reorder_collections", { projectId: "project_write", items: [null] }],
    ["reorder_collections", { projectId: "project_write", items: [{ id: "collection_write", parentId: "../bad" }] }],
    ["create_collection", { projectId: "project_write", name: "Collection", parentId: "unknown" }],
    ["create_batch", { label: "Batch", extra: true }],
    ["rename_batch", { batchId: "batch_write", label: "Batch", extra: true }],
    ["finish_batch", { batchId: "batch_write", finishedAt: NOW }],
    ["delete_project", { projectId: "../bad" }],
    ["delete_collection", { collectionId: "../bad" }],
    ["delete_batch", { batchId: "../bad" }],
  ];
  for (const [name, args] of cases) {
    const context = makeContext();
    await expect(run(name, context, args)).rejects.toThrow(errorText("VALIDATION", "errors.mcp.invalidArgument"));
  }
});

test("collection cycles use CONFLICT and never reach the mutation service", async () => {
  const context = makeContext();
  const original = (await context.services.listCollections("project_write"))[0];
  context.services.listCollections = async () => [original, { ...original, id: "child" }];
  context.services.reorderCollections = async () => { throw new Error("Cycle must not be written"); };
  for (const items of [
    [{ id: original.id, parentId: original.id }, { id: "child", parentId: null }],
    [{ id: original.id, parentId: "child" }, { id: "child", parentId: original.id }],
  ]) {
    await expect(run("reorder_collections", context, { projectId: "project_write", items }))
      .rejects.toThrow(errorText("CONFLICT", "errors.collection.cycle"));
  }
});

test("collection writes hide missing or foreign projects behind the same NOT_FOUND", async () => {
  const context = makeContext({
    listProjects: async () => [],
    createCollection: async () => { throw new Error("Missing project must not be written"); },
    reorderCollections: async () => { throw new Error("Missing project must not be written"); },
  });
  for (const item of writes.filter(({ name }) => ["create_collection", "reorder_collections"].includes(name))) {
    await expect(run(item.name, context, item.args))
      .rejects.toThrow(errorText("NOT_FOUND", "errors.project.notFound"));
  }
});

test("protected collection nesting and a stale persistence plan use VALIDATION", async () => {
  const context = makeContext({ reorderCollections: async () => null });
  const original = (await context.services.listCollections("project_write"))[0];
  context.services.listCollections = async () => [{ ...original, isProtected: true }, { ...original, id: "parent" }];
  await expect(run("reorder_collections", context, {
    projectId: "project_write", items: [{ id: original.id, parentId: "parent" }, { id: "parent", parentId: null }],
  })).rejects.toThrow(errorText("VALIDATION", "errors.mcp.invalidArgument"));
  context.services.listCollections = async () => [original];
  await expect(run("reorder_collections", context, {
    projectId: "project_write", items: [{ id: original.id, parentId: null }],
  })).rejects.toThrow(errorText("VALIDATION", "errors.mcp.invalidArgument"));
});

test("project ordering still permits partial lists and does not invent a membership refusal", async () => {
  const requested: string[][] = [];
  const context = makeContext({ reorderProjects: async (ids) => { requested.push(ids); return []; } });
  for (const ids of [[], ["unknown_project"]]) {
    expect(await run("reorder_projects", context, { ids })).toEqual({ projects: [] });
  }
  expect(requested).toEqual([[], ["unknown_project"]]);
});

test("finish_batch still delegates repeated finishes and accepts the service timestamp", async () => {
  let finishes = 0;
  const context = makeContext({ finishBatch: async (id) => {
    finishes++;
    return { id, label: "Batch", startedAt: NOW, finishedAt: NOW, sessionCount: 1 };
  } });
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await run("finish_batch", context, { batchId: "batch_write" })).toEqual({
      ok: true, batch: { id: "batch_write", label: "Batch", startedAt: NOW, finishedAt: NOW, sessionCount: 1 },
    });
  }
  expect(finishes).toBe(2);
});
