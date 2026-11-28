import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import {
  DEFAULT_DELIVERY_PREFERENCES,
  type Collection, type Pin, type PinComment, type PinReview,
  type Project, type Session,
} from "@pinar/shared";
import { scopesForLegacyPermission } from "../../../lib/agent-scopes";
import { AGENT_KEY_NO_EXPIRY, type AgentKeyRecord } from "../../agent-keys";
import { formatBatchMarkdown, formatCollectionMarkdown, formatProjectMarkdown, formatSessionMarkdown } from "../../markdown";
import { McpToolError } from "../../mcp-protocol";
import { CLOUD_READ_TOOLS } from "./registry";
import type { CloudMcpBatch, CloudMcpServices, CloudMcpToolContext } from "./types";

const NOW = "2026-10-24T12:00:00.000Z";
const project: Project = {
  createdAt: NOW, id: "project_read", icon: "folder", isProtected: false,
  name: "Read project", ownerId: "owner", position: 0, updatedAt: NOW,
};
const collection: Collection = {
  createdAt: NOW, id: "collection_read", isProtected: false, name: "Read collection",
  ownerId: "owner", parentId: null, position: 0, projectId: project.id, updatedAt: NOW,
};
const pin: Pin = {
  comment: "Read note", coords: { x: 10, y: 20 }, domPath: "body > main",
  innerText: "Read element", number: 1, pinId: "session_read:p1", selector: "main", type: "point",
};
const session: Session = {
  batchId: "batch_read", collectionId: collection.id, createdAt: NOW,
  id: "session_read", page: { title: "Read page", url: "https://example.test/page" },
  pins: [pin], shotUrl: "https://pinar.test/shots/session_read.png", userId: "owner",
};
const batch: CloudMcpBatch = {
  finishedAt: null, id: "batch_read", label: "Read batch", sessionCount: 1, startedAt: NOW,
};
const review: PinReview = {
  actions: [], pinId: "session_read:p1", status: "accepted", timeline: [], updatedAt: NOW,
};
const comment: PinComment = {
  actorId: "owner", actorLabel: "Owner", actorType: "human", body: "Read reply",
  captureId: session.id, createdAt: NOW, id: "comment_read", pinId: "session_read:p1",
};
const key: AgentKeyRecord = {
  accountId: "owner", createdAt: NOW, expiresAt: "2026-11-01T00:00:00.000Z",
  id: "key_read", lastUsedAt: null, name: "Read key", parentKeyId: null, permission: "read", prefix: "pinar_ak_",
  resourceId: null, resourceType: "account", revokedAt: null, scopes: scopesForLegacyPermission("read"),
};
const summary = {
  batchId: batch.id, collectionId: collection.id, createdAt: NOW, id: session.id,
  pinCount: 1, title: session.page.title, url: session.page.url,
};

function makeContext(overrides: Partial<CloudMcpServices> = {}): CloudMcpToolContext {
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

    agentKeyCoversResource: async () => true,
    listProjects: async () => [project],
    listCollections: async () => [collection],
    getRawCollection: async () => collection,
    getRawSession: async () => session,
    listSessions: async () => [session],
    sessionSummaries: async () => [summary],
    requireAggregateLimit: async () => {},
    findPrivateProject: async () => ({ ...project, collections: [{ ...collection, sessions: [session] }] }),
    findAccessibleCollection: async () => collection,
    listCollectionSessions: async () => [session],
    readOwnerDeliveryPreferences: async () => ({ ...DEFAULT_DELIVERY_PREFERENCES }),
    findAccessibleSession: async () => session,
    findOwnedSession: async () => session,
    decorateCloudSession: async (value) => value,
    listAgentExecutions: async () => [],
    listPinReviews: async () => [review],
    listPinComments: async () => [comment, { ...comment, id: "other_comment", pinId: "other_pin" }],
    getBatch: async () => batch,
    listBatches: async () => [batch],
    createProject: async () => project,
    renameProject: async () => project,
    reorderProjects: async () => [project],
    deleteProjectContainer: async () => true,
    createCollection: async () => collection,
    renameCollection: async () => collection,
    reorderCollections: async () => [collection],
    deleteCollectionContainer: async () => true,
    createBatch: async () => batch,
    renameBatch: async () => batch,
    finishBatch: async () => batch,
    deleteBatch: async () => true,
    ...overrides,
  };
  return { actor: { kind: "agent_key", key: { ...key } }, origin: "https://pinar.test", principal: { id: "owner" }, services };
}

function run(name: string, context: CloudMcpToolContext, args: Record<string, unknown> = {}) {
  return CLOUD_READ_TOOLS["pinar." + name].run(context, args);
}

const pinView = {
  comment: pin.comment, id: pin.pinId, location: null,
  locator: { cssSelector: pin.selector, domPath: pin.domPath, innerText: pin.innerText },
  number: 1, reviewStatus: "accepted",
};

test("the registry contains exactly the fifteen Cloud reads, without writes", () => {
  expect(Object.keys(CLOUD_READ_TOOLS).sort()).toEqual([
    "pinar.get_batch_markdown", "pinar.get_collection_markdown", "pinar.get_pin", "pinar.get_preferences",
    "pinar.get_project_markdown", "pinar.get_session_markdown", "pinar.key_scope",
    "pinar.list_api_key_audit", "pinar.list_api_keys",
    "pinar.list_batches", "pinar.list_collaborators", "pinar.list_collections", "pinar.list_pin_comments",
    "pinar.list_pins", "pinar.list_projects", "pinar.list_sessions", "pinar.list_shares",
  ]);
  for (const [name, tool] of Object.entries(CLOUD_READ_TOOLS)) expect(tool.name).toBe(name);
});

test("key_scope exposes only the existing key metadata and refuses the user actor", async () => {
  const context = makeContext();

  const result = await run("key_scope", context);

  expect(result).toEqual({
    id: key.id, expiresAt: key.expiresAt, scopes: key.scopes, permission: key.permission,
    resourceId: key.resourceId, resourceType: key.resourceType,
  });
  context.actor = { kind: "user", scopes: scopesForLegacyPermission("read"), writes: false };
  await expect(run("key_scope", context)).rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.mcp.unknownTool" }));
});

test("key_scope exposes null for a key stored without expiration", async () => {
  const context = makeContext();
  context.actor = { kind: "agent_key", key: { ...key, expiresAt: AGENT_KEY_NO_EXPIRY } };
  expect(await run("key_scope", context)).toEqual({
    id: key.id, expiresAt: null, scopes: key.scopes, permission: key.permission,
    resourceId: key.resourceId, resourceType: key.resourceType,
  });
});

test("each content read preserves its response for both agent keys and user actors", async () => {
  for (const kind of ["agent_key", "user"]) {
    const context = makeContext();
    if (kind === "user") context.actor = { kind: "user", scopes: scopesForLegacyPermission("read"), writes: false };
    const delivery = { ...DEFAULT_DELIVERY_PREFERENCES, includeViewerContent: false };
    const tree = { ...collection, sessions: [session] };

    expect(await run("list_projects", context)).toEqual({ limit: 100, offset: 0, projects: [project] });
    expect(await run("list_collections", context, { projectId: project.id })).toEqual({ collections: [collection], limit: 100, offset: 0 });
    expect(await run("list_sessions", context)).toEqual({ limit: 100, offset: 0, sessions: [summary] });
    expect(await run("list_batches", context)).toEqual({ batches: [batch], limit: 100, offset: 0 });
    expect(await run("list_pins", context, { sessionId: session.id })).toEqual({ limit: 100, offset: 0, pins: [pinView] });
    expect(await run("get_pin", context, { pinId: pin.pinId, sessionId: session.id })).toEqual({ ok: true, pin: pinView });
    expect(await run("list_pin_comments", context, { pinId: pin.pinId, sessionId: session.id })).toEqual({ comments: [comment], ok: true });
    expect(await run("get_project_markdown", context, { projectId: project.id })).toBe(formatProjectMarkdown({ ...project, collections: [tree] }, context.origin, delivery));
    expect(await run("get_collection_markdown", context, { collectionId: collection.id })).toBe(formatCollectionMarkdown(tree, context.origin, delivery));
    expect(await run("get_session_markdown", context, { sessionId: session.id })).toBe(formatSessionMarkdown(session, context.origin + "/v/" + session.id, [], [review], DEFAULT_DELIVERY_PREFERENCES));
    expect(await run("get_batch_markdown", context, { batchId: batch.id })).toBe(formatBatchMarkdown(batch, [session], { "session_read:p1": "accepted" }, context.origin, delivery));
  }
});

test("all paginated reads honor minimum and maximum limits and offsets", async () => {
  const projects = Array.from({ length: 101 }, (_, index) => ({ ...project, id: "project_" + index }));
  const collections = Array.from({ length: 101 }, (_, index) => ({ ...collection, id: "collection_" + index }));
  const batches = Array.from({ length: 101 }, (_, index) => ({ ...batch, id: "batch_" + index }));
  const pins = Array.from({ length: 101 }, (_, index) => ({ ...pin, number: index + 1, pinId: "pin_" + index }));
  const summaries = Array.from({ length: 101 }, (_, index) => ({ ...summary, id: "session_" + index }));
  const seen: unknown[][] = [];
  const context = makeContext({
    listProjects: async () => projects, listCollections: async () => collections,
    listBatches: async () => batches, findOwnedSession: async () => ({ ...session, pins }),
    sessionSummaries: async (query, limit, collectionId, batchId, offset) => {
      seen.push([query, limit, collectionId, batchId, offset]);
      return summaries.slice(offset, offset + limit);
    },
  });
  const cases = [
    { name: "list_projects", args: {}, field: "projects" },
    { name: "list_collections", args: { projectId: project.id }, field: "collections" },
    { name: "list_batches", args: {}, field: "batches" },
    { name: "list_sessions", args: { query: "Read", collectionId: collection.id, batchId: batch.id }, field: "sessions" },
    { name: "list_pins", args: { sessionId: session.id }, field: "pins" },
  ];

  for (const item of cases) {
    for (const [limit, offset, length] of [[1, 0, 1], [100, 0, 100], [1, 100, 1], [100, 10_000, 0]]) {
      const result = await run(item.name, context, { ...item.args, limit, offset });
      // Narrow the unknown result without a type assertion.
      if (typeof result !== "object" || result === null || !(item.field in result)) throw new Error(item.name);
      // Read the rows first: Bun's toMatchObject writes asymmetric matchers into the received object.
      const rows = Reflect.get(result, item.field);
      expect(Array.isArray(rows)).toBe(true);
      expect(rows).toHaveLength(length);
      expect(result).toMatchObject({ limit, offset });
    }
    for (const pagination of [{ limit: 0 }, { limit: 101 }, { offset: -1 }, { offset: 10_001 }]) {
      await expect(run(item.name, context, { ...item.args, ...pagination })).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
    }
  }
  expect(seen).toContainEqual(["Read", 100, collection.id, batch.id, 10_000]);
});

interface MissingRead {
  name: string;
  args: Record<string, unknown>;
  resource: string;
}

test("missing and uncovered parent resources have identical NOT_FOUND codes and keys", async () => {
  const cases: MissingRead[] = [
    { name: "get_project_markdown", args: { projectId: project.id }, resource: "project" },
    { name: "get_collection_markdown", args: { collectionId: collection.id }, resource: "collection" },
    { name: "get_session_markdown", args: { sessionId: session.id }, resource: "session" },
    { name: "get_batch_markdown", args: { batchId: batch.id }, resource: "batch" },
    { name: "list_pins", args: { sessionId: session.id }, resource: "session" },
    { name: "get_pin", args: { sessionId: session.id, pinId: pin.pinId }, resource: "session" },
    { name: "list_pin_comments", args: { sessionId: session.id, pinId: pin.pinId }, resource: "session" },
  ];
  for (const item of cases) {
    const missing = makeContext({
      findPrivateProject: async () => null, findAccessibleCollection: async () => null,
      findAccessibleSession: async () => null, findOwnedSession: async () => null, getBatch: async () => null,
    });
    const uncovered = makeContext({
      agentKeyCoversResource: async () => false,
      findPrivateProject: async () => { throw new Error("uncovered resources must not be loaded"); },
      findAccessibleCollection: async () => { throw new Error("uncovered resources must not be loaded"); },
      findAccessibleSession: async () => { throw new Error("uncovered resources must not be loaded"); },
      findOwnedSession: async () => { throw new Error("uncovered resources must not be loaded"); },
      getBatch: async () => { throw new Error("uncovered resources must not be loaded"); },
    });
    uncovered.actor = { kind: "agent_key", key: { ...key, resourceType: "session", resourceId: "outside_session" } };
    for (const context of [missing, uncovered]) {
      try {
        await run(item.name, context, item.args);
        throw new Error("Expected NOT_FOUND: " + item.name);
      } catch (error) {
        expect(error).toBeInstanceOf(McpToolError);
        if (!(error instanceof McpToolError)) throw error;
        expect({ code: error.code, key: error.key }).toEqual({ code: "NOT_FOUND", key: "errors." + item.resource + ".notFound" });
      }
    }
  }
});

test("missing pins use the pin key and malformed arguments use VALIDATION", async () => {
  for (const name of ["get_pin", "list_pin_comments"]) {
    const context = makeContext({ findOwnedSession: async () => ({ ...session, pins: [] }) });
    await expect(run(name, context, { sessionId: session.id, pinId: pin.pinId })).rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.pin.notFound" }));
    await expect(run(name, context, { sessionId: session.id, pinId: "bad:p1234567" })).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
  for (const name of ["get_project_markdown", "get_collection_markdown", "get_session_markdown", "get_batch_markdown"]) {
    const id = name.slice(4, -9) + "Id";
    await expect(run(name, makeContext(), { [id]: "../invalid" })).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
  for (const args of [{ collectionId: "../invalid" }, { batchId: "bad:id" }, { query: "\u0000" }]) {
    await expect(run("list_sessions", makeContext(), args)).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
});

test("coverage runs before the pin argument allow-list and no pin evidence leaks", async () => {
  const context = makeContext({ agentKeyCoversResource: async () => false });
  for (const name of ["list_pins", "get_pin"]) {
    await expect(run(name, context, { sessionId: session.id, pinId: pin.pinId, snapshot: true })).rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
  }
  await expect(run("list_pins", makeContext(), { sessionId: session.id, snapshot: true })).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  await expect(run("get_pin", makeContext(), { sessionId: session.id, pinId: pin.pinId, box: {} })).rejects.toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  const result = await run("get_pin", makeContext(), { sessionId: session.id, pinId: pin.pinId });
  expect(result).toEqual({ ok: true, pin: pinView });
  expect(JSON.stringify(result)).not.toContain("coords");
  expect(JSON.stringify(result)).not.toContain("snapshot");
});

test("user actors read accepted collaborations while agent keys retain owner-only pin reads", async () => {
  const lookups: string[] = [];
  const context = makeContext({
    findAccessibleSession: async () => { lookups.push("accessible"); return session; },
    findOwnedSession: async () => { lookups.push("owned"); return null; },
    agentKeyCoversResource: async () => true,
  });
  for (const name of ["list_pins", "get_pin", "list_pin_comments"]) {
    context.actor = { kind: "agent_key", key };
    await expect(run(name, context, { sessionId: session.id, ...(name === "list_pins" ? {} : { pinId: pin.pinId }) })).rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.session.notFound" }));
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("read"), writes: false };
    await run(name, context, { sessionId: session.id, ...(name === "list_pins" ? {} : { pinId: pin.pinId }) });
  }
  expect(lookups).toEqual(["owned", "accessible", "owned", "accessible", "owned", "accessible"]);
});

test("lists filter resource coverage at the same point as before pagination", async () => {
  const context = makeContext({
    listProjects: async () => [project, { ...project, id: "other_project" }],
    listCollections: async () => [collection, { ...collection, id: "other_collection" }],
    sessionSummaries: async () => [summary, { ...summary, id: "other_session" }],
    listBatches: async () => [batch, { ...batch, id: "other_batch" }],
    agentKeyCoversResource: async (_key, _type, id) => !id.startsWith("other_"),
  });

  for (const resourceType of ["project", "collection", "session", "batch"]) {
    if (resourceType === "project") context.actor = { kind: "agent_key", key: { ...key, resourceType: "project", resourceId: project.id } };
    if (resourceType === "collection") context.actor = { kind: "agent_key", key: { ...key, resourceType: "collection", resourceId: collection.id } };
    if (resourceType === "session") context.actor = { kind: "agent_key", key: { ...key, resourceType: "session", resourceId: session.id } };
    if (resourceType === "batch") context.actor = { kind: "agent_key", key: { ...key, resourceType: "batch", resourceId: batch.id } };
    expect(await run("list_projects", context)).toEqual({ limit: 100, offset: 0, projects: [project] });
  }
  expect(await run("list_batches", context)).toEqual({ batches: [batch], limit: 100, offset: 0 });
  context.actor = { kind: "agent_key", key: { ...key, resourceType: "session", resourceId: session.id } };
  expect(await run("list_batches", context)).toEqual({ batches: [], limit: 100, offset: 0 });
  expect(await run("list_collections", context, { projectId: project.id })).toEqual({ collections: [collection], limit: 100, offset: 0 });
  expect(await run("list_sessions", context)).toEqual({ sessions: [summary], limit: 100, offset: 0 });
  // Session summaries are already paginated by the service, then coverage-filtered.
  context.services.sessionSummaries = async () => [{ ...summary, id: "other_session" }];
  expect(await run("list_sessions", context, { limit: 1 })).toEqual({ sessions: [], limit: 1, offset: 0 });
});

test("uncovered list filters use the same resource key and user lists bypass key coverage", async () => {
  const context = makeContext({ agentKeyCoversResource: async () => false });
  for (const item of [
    { name: "list_collections", args: { projectId: project.id }, resource: "project" },
    { name: "list_sessions", args: { collectionId: collection.id }, resource: "collection" },
    { name: "list_sessions", args: { batchId: batch.id }, resource: "batch" },
  ]) {
    await expect(run(item.name, context, item.args)).rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors." + item.resource + ".notFound" }));
  }
  context.actor = { kind: "user", scopes: scopesForLegacyPermission("read"), writes: false };
  expect(await run("list_collections", context, { projectId: project.id })).toMatchObject({ collections: [collection] });
  expect(await run("list_sessions", context, { collectionId: collection.id })).toMatchObject({ sessions: [summary] });
});

test("batch Markdown reads the next page after a full page and stops at the short page", async () => {
  const offsets: string[] = [];
  const context = makeContext({
    listSessions: async (_query, limit, _collectionId, batchId, offset) => {
      expect(limit).toBe("100");
      expect(batchId).toBe(batch.id);
      offsets.push(offset);
      return offset === "0" ? Array.from({ length: 100 }, () => session) : [];
    },
  });

  const result = await run("get_batch_markdown", context, { batchId: batch.id });

  expect(typeof result).toBe("string");
  expect(offsets).toEqual(["0", "100"]);
});

test("aggregate limits are checked before loading Markdown content", async () => {
  const context = makeContext({
    requireAggregateLimit: async () => { throw new McpToolError("Aggregate is too large", { code: "TOO_LARGE", key: "errors.mcp.aggregateTooLarge" }); },
    findPrivateProject: async () => { throw new Error("must not load the project"); },
    findAccessibleCollection: async () => { throw new Error("must not load the collection"); },
    findAccessibleSession: async () => { throw new Error("must not load the session"); },
    listSessions: async () => { throw new Error("must not load batch sessions"); },
  });
  for (const [name, args] of [
    ["get_project_markdown", { projectId: project.id }],
    ["get_collection_markdown", { collectionId: collection.id }],
    ["get_session_markdown", { sessionId: session.id }],
    ["get_batch_markdown", { batchId: batch.id }],
  ] satisfies Array<[string, Record<string, unknown>]>) {
    await expect(run(name, context, args)).rejects.toMatchObject({ code: "TOO_LARGE", key: "errors.mcp.aggregateTooLarge" });
  }
});

test("no module in mcp/cloud imports cloud-api, including type and dynamic imports", async () => {
  const directory = new URL(".", import.meta.url);
  const files = await readdir(directory, { recursive: true });

  for (const file of files.filter((file) => file.endsWith(".ts"))) {
    const source = await readFile(new URL(file.replaceAll("\\", "/"), directory), "utf8");
    const imports = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
    for (const match of source.matchAll(imports)) {
      expect(match[1], file).not.toMatch(/(?:^|\/)cloud-api(?:\.[cm]?[jt]s)?$/);
    }
  }
});

test("empty lists keep their existing response when an account lookup has no rows", async () => {
  const context = makeContext({
    listCollections: async () => [],
    sessionSummaries: async () => [],
    listProjects: async () => [],
    listBatches: async () => [],
  });

  expect(await run("list_projects", context)).toEqual({ projects: [], limit: 100, offset: 0 });
  expect(await run("list_collections", context, { projectId: "missing_project" })).toEqual({ collections: [], limit: 100, offset: 0 });
  expect(await run("list_sessions", context, { collectionId: "missing_collection" })).toEqual({ sessions: [], limit: 100, offset: 0 });
  expect(await run("list_batches", context)).toEqual({ batches: [], limit: 100, offset: 0 });
});

test("pins without a stored review keep the open default and legacy id fallback", async () => {
  const legacyPin: Pin = { ...pin, id: "legacy_pin", pinId: undefined };
  const context = makeContext({
    findOwnedSession: async () => ({ ...session, pins: [legacyPin] }),
    listPinReviews: async () => [],
  });

  expect(await run("get_pin", context, { sessionId: session.id, pinId: "legacy_pin" })).toEqual({
    ok: true, pin: { ...pinView, id: "legacy_pin", reviewStatus: "open" },
  });
});
