import { expect, test } from "bun:test";
import { PinReviewError, type Collection, type Project, type Pin, type PinComment, type PinReview, type Session } from "@pinar/shared";
import { scopesForLegacyPermission } from "../../../lib/agent-scopes";
import { McpToolError } from "../../mcp-protocol";
import { CLOUD_WRITE_TOOLS } from "./registry";
import type { CloudMcpBatch, CloudMcpServices, CloudMcpToolContext, CloudMcpCommentActor, CloudMcpReviewActor, CloudMcpSessionInput, CloudMcpSessionChanges } from "./types";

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
  const pin: Pin = { pinId: "pin_write", number: 1, comment: "Note", type: "point", coords: { x: 0, y: 0 } };
  const session: Session = {
    id: "session_write", userId: "owner", collectionId: collection.id, batchId: batch.id,
    createdAt: NOW, page: { title: "Page", url: "https://example.test/page" }, pins: [pin], shotUrl: null,
  };
  const comment: PinComment = {
    actorId: "key_write", actorLabel: "Write key", actorType: "agent", body: "Reply",
    captureId: session.id, createdAt: NOW, id: "comment_write", pinId: "pin_write",
  };
  const review: PinReview = { pinId: "pin_write", status: "accepted", actions: ["reopen"], timeline: [], updatedAt: NOW };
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
    moveSession: async () => session,
    reorderSessionIds: async () => [session],
    createMcpSession: async (input, batchId) => ({ ...session, page: { title: input.title, url: input.url }, batchId }),
    updateMcpSession: async (_id, changes) => ({ ...session, page: { ...session.page, ...(changes.title ? { title: changes.title } : {}) } }),
    deleteMcpSession: async () => true,
    createMcpPin: async (_id, input) => ({ ...pin, comment: input.comment }),
    deleteMcpPin: async () => true,
    persistSession: async () => true,
    findPinComment: async () => comment,
    insertPinComment: async (_session, _pinId, actor, body) => ({ ...comment, ...actor, body }),
    updatePinCommentBody: async (_id, _pinId, _commentId, body) => ({ ...comment, body }),
    deletePinComment: async () => true,
    applyCloudPinReview: async (_session, _pinId, action) => ({ changed: true, review: { ...review, status: action === "accept" ? "accepted" : "reopened" } }),

    agentKeyCoversResource: async () => true,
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
    getRawCollection: async () => collection, getRawSession: unexpected, listSessions: unexpected,
    sessionSummaries: unexpected, requireAggregateLimit: unexpected, findPrivateProject: unexpected,
    findAccessibleCollection: unexpected, listCollectionSessions: unexpected,
    readOwnerDeliveryPreferences: unexpected, findAccessibleSession: unexpected,
    findOwnedSession: async () => session, decorateCloudSession: unexpected, listAgentExecutions: unexpected,
    listPinReviews: unexpected, listPinComments: unexpected, getBatch: unexpected, listBatches: unexpected,
    ...overrides,
  };
  return {
    actor: { kind: "agent_key", key: {
      accountId: "owner", createdAt: NOW, expiresAt: "2026-11-01T00:00:00.000Z", id: "key_write",
      lastUsedAt: null, name: "Write key", parentKeyId: null, permission: "full", prefix: "pinar_ak_",
      resourceId: null, resourceType: "account", revokedAt: null, scopes: scopesForLegacyPermission("full"),
    } },
    origin: "https://pinar.test", principal: { id: "owner", email: "owner@example.test" }, services,
  };
}

interface ContentWriteCase {
  name: string;
  args: Record<string, unknown>;
  service: keyof CloudMcpServices;
  result: Record<string, unknown>;
  accountOnly?: boolean;
}

const writes: ContentWriteCase[] = [
  { name: "create_session", args: { page: { title: "Created", url: "https://example.test/new" } }, service: "createMcpSession", result: { session: { id: "session_write", page: { title: "Created" } } }, accountOnly: true },
  { name: "update_session", args: { sessionId: "session_write", page: { title: "Updated" } }, service: "updateMcpSession", result: { session: { id: "session_write", page: { title: "Updated" } } } },
  { name: "delete_session", args: { sessionId: "session_write" }, service: "deleteMcpSession", result: { ok: true, sessionId: "session_write" } },
  { name: "move_session", args: { sessionId: "session_write", collectionId: "collection_write" }, service: "moveSession", result: { session: { id: "session_write" } }, accountOnly: true },
  { name: "reorder_sessions", args: { collectionId: "collection_write", ids: ["session_write"] }, service: "reorderSessionIds", result: { sessions: [{ id: "session_write" }] }, accountOnly: true },
  { name: "create_pin", args: { sessionId: "session_write", comment: "Created note" }, service: "createMcpPin", result: { ok: true, pin: { id: "pin_write", comment: "Created note", reviewStatus: "open" } } },
  { name: "delete_pin", args: { sessionId: "session_write", pinId: "pin_write" }, service: "deleteMcpPin", result: { ok: true, sessionId: "session_write", pinId: "pin_write" } },
  { name: "edit_pin_note", args: { sessionId: "session_write", pinId: "pin_write", comment: "Edited note" }, service: "persistSession", result: { ok: true, pin: { pinId: "pin_write", comment: "Edited note" } } },
  { name: "conclude_pin", args: { sessionId: "session_write", pinId: "pin_write" }, service: "applyCloudPinReview", result: { ok: true, changed: true, review: { status: "accepted" } } },
  { name: "reopen_pin", args: { sessionId: "session_write", pinId: "pin_write" }, service: "applyCloudPinReview", result: { ok: true, changed: true, review: { status: "reopened" } } },
  { name: "add_pin_comment", args: { sessionId: "session_write", pinId: "pin_write", body: "Created reply" }, service: "insertPinComment", result: { ok: true, comment: { id: "comment_write", body: "Created reply", actorId: "key_write", actorType: "agent" } } },
  { name: "edit_pin_comment", args: { sessionId: "session_write", pinId: "pin_write", commentId: "comment_write", body: "Edited reply" }, service: "updatePinCommentBody", result: { ok: true, comment: { body: "Edited reply" } } },
  { name: "delete_pin_comment", args: { sessionId: "session_write", pinId: "pin_write", commentId: "comment_write" }, service: "deletePinComment", result: { ok: true, commentId: "comment_write" } },
];

function run(name: string, context: CloudMcpToolContext, args: Record<string, unknown>) {
  return CLOUD_WRITE_TOOLS["pinar." + name].run(context, args);
}

function errorText(code: string, key: string) { return JSON.stringify({ code, key }); }

function failService(context: CloudMcpToolContext, service: keyof CloudMcpServices, error: Error) {
  Object.defineProperty(context.services, service, { value: async () => { throw error; } });
}

test("the registry includes all thirteen content writes alongside organization writes", () => {
  expect(Object.keys(CLOUD_WRITE_TOOLS).filter((name) => writes.some((item) => name === "pinar." + item.name)).sort())
    .toEqual(writes.map(({ name }) => "pinar." + name).sort());
  expect(Object.keys(CLOUD_WRITE_TOOLS)).toHaveLength(32);
});

for (const item of writes) {
  test(item.name + " preserves its successful response", async () => {
    const context = makeContext();
    const result = await run(item.name, context, item.args);
    expect(result).toMatchObject(item.result);
  });

  test(item.name + " keeps the unconfirmed user refusal before service calls", async () => {
    const context = makeContext();
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: false };
    for (const service of Object.keys(context.services)) {
      Object.defineProperty(context.services, service, { value: async () => { throw new Error("Guard must run first"); } });
    }
    await expect(run(item.name, context, item.args)).rejects.toThrow("This action is not available to the assistant yet");
  });

  test(item.name + " preserves structured TIMEOUT errors from its mutation", async () => {
    const context = makeContext();
    const failure = new McpToolError("Timeout", { code: "TIMEOUT", key: "errors.common.timeout" });
    failService(context, item.service, failure);
    await expect(run(item.name, context, item.args)).rejects.toBe(failure);
  });

  test(item.name + " preserves other infrastructure failures", async () => {
    const context = makeContext();
    const failure = new Error("Database disconnected");
    failService(context, item.service, failure);
    await expect(run(item.name, context, item.args)).rejects.toBe(failure);
  });

  test(item.name + " keeps the resource coverage boundary", async () => {
    const context = makeContext();
    if (context.actor.kind !== "agent_key") throw new Error("Expected key actor");
    for (const resourceType of ["project", "collection", "session", "batch"] satisfies Array<"project" | "collection" | "session" | "batch">) {
      context.actor.key.resourceType = resourceType;
      context.actor.key.resourceId = "covered_resource";
      if (item.accountOnly) {
        await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("FORBIDDEN", "errors.common.forbidden"));
        continue;
      }
      const coverage: string[] = [];
      context.services.agentKeyCoversResource = async (key, targetType, id) => {
        coverage.push(key.resourceType + ":" + targetType + ":" + id);
        return id === "session_write";
      };
      const result = await run(item.name, context, item.args);
      expect(result).toMatchObject(item.result);
      await expect(run(item.name, context, { ...item.args, sessionId: "session_outside" }))
        .rejects.toThrow(errorText("NOT_FOUND", "errors.session.notFound"));
      expect(coverage).toEqual([resourceType + ":session:session_write", resourceType + ":session:session_outside"]);
    }
  });

  test(item.name + " propagates a TIMEOUT from its coverage check", async () => {
    if (item.accountOnly) return;
    const context = makeContext();
    const failure = new McpToolError("Timeout", { code: "TIMEOUT", key: "errors.common.timeout" });
    failService(context, "agentKeyCoversResource", failure);
    await expect(run(item.name, context, item.args)).rejects.toBe(failure);
  });
}

test("missing sessions have the same key as sessions outside coverage", async () => {
  for (const item of writes.filter(({ accountOnly }) => !accountOnly)) {
    const context = makeContext({
      findOwnedSession: async () => null,
      updateMcpSession: async () => null,
      deleteMcpSession: async () => false,
      createMcpPin: async () => { throw new McpToolError("Session not found"); },
      deleteMcpPin: async () => { throw new McpToolError("Session not found"); },
    });
    await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors.session.notFound"));
  }
});

test("missing pins use the pin key without writing", async () => {
  for (const item of writes.filter(({ name }) => ["delete_pin", "edit_pin_note", "conclude_pin", "reopen_pin", "add_pin_comment"].includes(name))) {
    const context = makeContext({ deleteMcpPin: async () => false });
    const session = await context.services.findOwnedSession("session_write");
    if (!session) throw new Error("Expected session");
    context.services.findOwnedSession = async () => ({ ...session, pins: [] });
    await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors.pin.notFound"));
  }
});

test("comment absence, another pin, and another actor have identical comment errors", async () => {
  for (const name of ["edit_pin_comment", "delete_pin_comment"]) {
    const item = writes.find((item) => item.name === name);
    if (!item) throw new Error("Expected write");
    for (const mode of ["missing", "pin", "actor", "human", "capture"]) {
      const context = makeContext();
      const original = await context.services.findPinComment("session_write", "comment_write");
      if (!original) throw new Error("Expected comment");
      context.services.findPinComment = async (sessionId) => mode === "missing" || sessionId !== original.captureId ? null : {
        ...original,
        ...(mode === "pin" ? { pinId: "other_pin" } : {}),
        ...(mode === "actor" ? { actorId: "another_key" } : {}),
        ...(mode === "human" ? { actorType: "human" } : {}),
      };
      failService(context, item.service, new Error("Foreign comment must not be written"));
      await expect(run(name, context, { ...item.args, ...(mode === "capture" ? { sessionId: "other_session" } : {}) }))
        .rejects.toThrow(errorText("NOT_FOUND", "errors.comment.notFound"));
    }
  }
});

test("comments deleted between lookup and persistence still use the comment key", async () => {
  const context = makeContext({ updatePinCommentBody: async () => null, deletePinComment: async () => false });
  for (const item of writes.filter(({ name }) => ["edit_pin_comment", "delete_pin_comment"].includes(name))) {
    await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors.comment.notFound"));
  }
});

test("a session removed before a note save retains the session key", async () => {
  const context = makeContext({ persistSession: async () => false });
  const item = writes.find(({ name }) => name === "edit_pin_note");
  if (!item) throw new Error("Expected write");
  await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors.session.notFound"));
});

test("move_session distinguishes an unavailable destination and a missing session", async () => {
  const item = writes.find(({ name }) => name === "move_session");
  if (!item) throw new Error("Expected write");
  for (const foreign of [false, true]) {
    const context = makeContext();
    const original = await context.services.getRawCollection("collection_write");
    if (!original) throw new Error("Expected collection");
    context.services.getRawCollection = async () => foreign ? { ...original, ownerId: "other_owner" } : null;
    failService(context, "moveSession", new Error("Missing destination must not be written"));
    await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors.collection.notFound"));
  }
  const context = makeContext({ moveSession: async () => null });
  await expect(run(item.name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors.session.notFound"));
});

test("content database domain errors get stable keys", async () => {
  const cases: Array<[string, keyof CloudMcpServices, Error, string, string]> = [
    ["create_session", "createMcpSession", new McpToolError("Batch not found"), "NOT_FOUND", "errors.batch.notFound"],
    ["create_session", "createMcpSession", new McpToolError("Collection not found"), "NOT_FOUND", "errors.collection.notFound"],
    ["create_session", "createMcpSession", new McpToolError("Session id is unavailable"), "CONFLICT", "errors.session.idUnavailable"],
    ["create_session", "createMcpSession", new McpToolError("page is invalid"), "VALIDATION", "errors.mcp.invalidArgument"],
    ["update_session", "updateMcpSession", new McpToolError("reproduction is invalid"), "VALIDATION", "errors.mcp.invalidArgument"],
    ["create_pin", "createMcpPin", new McpToolError("Pin not found"), "NOT_FOUND", "errors.pin.notFound"],
    ["add_pin_comment", "insertPinComment", new PinReviewError("pin_not_found"), "NOT_FOUND", "errors.pin.notFound"],
    ["conclude_pin", "applyCloudPinReview", new PinReviewError("pin_not_found"), "NOT_FOUND", "errors.pin.notFound"],
    ["conclude_pin", "applyCloudPinReview", new PinReviewError("invalid_transition"), "CONFLICT", "errors.pin.invalidTransition"],
    ["reopen_pin", "applyCloudPinReview", new PinReviewError("invalid_transition"), "CONFLICT", "errors.pin.invalidTransition"],
    ["conclude_pin", "applyCloudPinReview", new PinReviewError("invalid_payload"), "VALIDATION", "errors.mcp.invalidArgument"],
  ];
  for (const [name, service, error, code, key] of cases) {
    const context = makeContext();
    const item = writes.find((item) => item.name === name);
    if (!item) throw new Error("Expected write");
    failService(context, service, error);
    await expect(run(name, context, item.args)).rejects.toThrow(errorText(code, key));
  }
});

test("content quota and subscription errors carry stable keys for keys and confirmed users", async () => {
  for (const name of ["create_session", "update_session", "create_pin"]) {
    const item = writes.find((item) => item.name === name);
    if (!item) throw new Error("Expected write");
    for (const actor of ["agent_key", "user"]) {
      for (const [message, key] of [
        ["Cloud subscription required", "errors.billing.subscriptionRequired"],
        ["Storage quota exceeded", "errors.storage.quotaExceeded"],
      ]) {
        const context = makeContext();
        if (actor === "user") context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: true };
        failService(context, item.service, new McpToolError(message));

        await expect(run(name, context, item.args)).rejects.toThrow(errorText("FORBIDDEN", key));
      }
    }
  }
});

test("confirmed users write with human comment and review identities", async () => {
  const comments: CloudMcpCommentActor[] = [];
  const reviews: CloudMcpReviewActor[] = [];
  for (const item of writes) {
    const context = makeContext();
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: true };
    const comment = await context.services.findPinComment("session_write", "comment_write");
    if (!comment) throw new Error("Expected comment");
    context.services.findPinComment = async () => ({ ...comment, actorId: "owner", actorType: "human" });
    const insert = context.services.insertPinComment;
    context.services.insertPinComment = async (session, pinId, actor, body) => {
      comments.push(actor);
      return insert(session, pinId, actor, body);
    };
    const apply = context.services.applyCloudPinReview;
    context.services.applyCloudPinReview = async (session, pinId, action, actor) => {
      reviews.push(actor);
      return apply(session, pinId, action, actor);
    };
    const result = await run(item.name, context, item.args);
    if (item.name !== "add_pin_comment") expect(result).toMatchObject(item.result);
  }
  expect(comments).toEqual([{ actorId: "owner", actorLabel: "owner@example.test", actorType: "human" }]);
  expect(reviews).toEqual([
    { actorId: "owner", actorType: "human", origin: "human" },
    { actorId: "owner", actorType: "human", origin: "human" },
  ]);
});

test("a human comment author needs the same authenticated email as the web route", async () => {
  const context = makeContext();
  context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: true };
  context.principal.email = " ";
  await expect(run("add_pin_comment", context, { sessionId: "session_write", pinId: "pin_write", body: "Reply" }))
    .rejects.toThrow(errorText("FORBIDDEN", "errors.common.forbidden"));
});

test("confirmed users cannot edit or delete another person's or an agent's comments", async () => {
  for (const name of ["edit_pin_comment", "delete_pin_comment"]) {
    const item = writes.find((item) => item.name === name);
    if (!item) throw new Error("Expected write");
    const context = makeContext();
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: true };
    const original = await context.services.findPinComment("session_write", "comment_write");
    if (!original) throw new Error("Expected comment");
    for (const comment of [original, { ...original, actorId: "other_user", actorType: "human" } satisfies PinComment]) {
      context.services.findPinComment = async () => comment;
      await expect(run(name, context, item.args)).rejects.toThrow(errorText("NOT_FOUND", "errors.comment.notFound"));
    }
  }
});

test("reorder_sessions preserves partial lists and delegates missing membership", async () => {
  const calls: string[][] = [];
  const context = makeContext({ reorderSessionIds: async (_collectionId, ids) => { calls.push(ids); return []; } });
  for (const ids of [[], ["unknown_session"]]) {
    expect(await run("reorder_sessions", context, { collectionId: "collection_write", ids })).toEqual({ sessions: [] });
  }
  expect(calls).toEqual([[], ["unknown_session"]]);
});

test("arguments that bypass schema validation keep the VALIDATION contract", async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["create_session", {}],
    ["create_session", { page: [] }],
    ["create_session", { page: { title: "Page", url: "https://example.test/" }, collectionId: "" }],
    ["create_session", { page: { title: "Page", url: "https://example.test/" }, batchId: "" }],
    ["create_session", { page: { title: "Page", url: "https://example.test/", extra: true } }],
    ["create_session", { page: { title: "Page", url: "https://example.test/" }, id: "caller_chosen" }],
    ...["", " ", "x".repeat(2001), "\u0000"].map((title): [string, Record<string, unknown>] =>
      ["create_session", { page: { title, url: "https://example.test/" } }]),
    ...["not a URL", "ftp://example.test/", "https://user:password@example.test/", 42].map((url): [string, Record<string, unknown>] =>
      ["create_session", { page: { title: "Page", url } }]),
    ["update_session", { sessionId: "session_write" }],
    ["update_session", { sessionId: "session_write", page: {} }],
    ["update_session", { sessionId: "session_write", page: { title: "", description: "valid" } }],
    ["update_session", { sessionId: "session_write", page: { extra: true } }],
    ["update_session", { sessionId: "session_write", extra: true }],
    ["update_session", { sessionId: "session_write", page: { description: 42 } }],
    ["update_session", { sessionId: "session_write", page: { description: "\u0000" } }],
    ["update_session", { sessionId: "session_write", page: { description: "x".repeat(2001) } }],
    ["update_session", { sessionId: "session_write", page: { url: "ftp://example.test/" } }],
    ["delete_session", { sessionId: "../bad" }],
    ["move_session", { sessionId: "session_write", collectionId: "../bad" }],
    ["reorder_sessions", { collectionId: "collection_write", ids: ["session_write", "session_write"] }],
    ["reorder_sessions", { collectionId: "collection_write", ids: ["../bad"] }],
    ["reorder_sessions", { collectionId: "collection_write", ids: "session_write" }],
    ["create_pin", { sessionId: "session_write", comment: "Note", extra: true }],
    ["create_pin", { sessionId: "session_write", comment: "Note", locator: [] }],
    ["create_pin", { sessionId: "session_write", comment: "Note", locator: { extra: true } }],
    ["create_pin", { sessionId: "session_write", comment: "Note", locator: { cssSelector: "x".repeat(513) } }],
    ["delete_pin", { sessionId: "session_write", pinId: "pin_write", force: true }],
    ["delete_pin", { sessionId: "session_write", pinId: "session_write:p1x" }],
    ["edit_pin_comment", { sessionId: "session_write", pinId: "pin_write", commentId: "comment_write:p1" }],
    ["delete_pin_comment", { sessionId: "session_write", pinId: "pin_write", commentId: "comment_write:p1" }],
    ...["create_pin", "edit_pin_note", "add_pin_comment", "edit_pin_comment"].flatMap((name) =>
      ["", " ", "x".repeat(2001), 42].map((body): [string, Record<string, unknown>] => [name, {
        sessionId: "session_write", ...(name === "create_pin" ? {} : { pinId: "pin_write" }),
        ...(name === "edit_pin_comment" ? { commentId: "comment_write" } : {}),
        [name === "create_pin" || name === "edit_pin_note" ? "comment" : "body"]: body,
      }])),
  ];
  for (const [name, args] of cases) {
    const context = makeContext();
    const item = writes.find((item) => item.name === name);
    if (!item) throw new Error("Expected write");
    failService(context, item.service, new Error("Invalid arguments must not be written"));
    await expect(run(name, context, args)).rejects.toThrow(errorText("VALIDATION", "errors.mcp.invalidArgument"));
  }
});

test("session metadata preserves URL sanitization, description clearing and omitted destinations", async () => {
  const creates: CloudMcpSessionInput[] = [];
  const changes: CloudMcpSessionChanges[] = [];
  const batchIds: Array<string | null> = [];
  const context = makeContext();
  const create = context.services.createMcpSession;
  context.services.createMcpSession = async (input, batchId) => {
    creates.push(input);
    batchIds.push(batchId);
    return create(input, batchId);
  };
  const update = context.services.updateMcpSession;
  context.services.updateMcpSession = async (id, input) => {
    changes.push(input);
    return update(id, input);
  };

  await run("create_session", context, { page: { title: " Page ", url: "https://example.test/?token=secret", description: " Description " } });
  await run("update_session", context, { sessionId: "session_write", page: { description: " " } });
  await run("update_session", context, { sessionId: "session_write", page: { title: "Renamed" } });

  expect(creates[0].title).toBe("Page");
  expect(creates[0].description).toBe("Description");
  expect(creates[0].collectionId).toBe("");
  expect(creates[0].url).not.toContain("secret");
  expect(batchIds).toEqual([null]);
  expect(changes[0].description).toBe("");
  expect(changes[1].description).toBeNull();
  expect(changes[1].reproduction).toBeUndefined();
});

test("note editing preserves placement and all other pin fields", async () => {
  const context = makeContext();
  const original = await context.services.findOwnedSession("session_write");
  if (!original) throw new Error("Expected session");
  const saves: Session[] = [];
  context.services.persistSession = async (session, batchId, options) => {
    saves.push(session);
    expect(batchId).toBe(original.batchId);
    expect(options).toEqual({ keepPlacement: true });
    return true;
  };

  await run("edit_pin_note", context, { sessionId: "session_write", pinId: "pin_write", comment: " Changed " });

  expect(saves).toEqual([{ ...original, pins: [{ ...original.pins[0], comment: "Changed" }] }]);
  expect(original.pins[0].comment).toBe("Note");
});

test("review transitions record the key as an agent result", async () => {
  const context = makeContext();
  const actors: CloudMcpReviewActor[] = [];
  const apply = context.services.applyCloudPinReview;
  context.services.applyCloudPinReview = async (session, pinId, action, actor) => {
    actors.push(actor);
    return apply(session, pinId, action, actor);
  };

  await run("conclude_pin", context, { sessionId: "session_write", pinId: "pin_write" });
  await run("reopen_pin", context, { sessionId: "session_write", pinId: "pin_write" });

  expect(actors).toEqual([
    { actorId: "key_write", actorType: "agent", origin: "agent_result" },
    { actorId: "key_write", actorType: "agent", origin: "agent_result" },
  ]);
});
