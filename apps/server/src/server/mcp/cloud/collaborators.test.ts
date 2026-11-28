import { expect, test } from "bun:test";
import type { Collection, Project, Session } from "@pinar/shared";
import { CLOUD_READ_TOOLS, CLOUD_WRITE_TOOLS } from "./registry";
import type { CloudMcpServices, CloudMcpToolContext } from "./types";

const NOW = "2026-10-28T12:00:00.000Z";
const project: Project = {
  id: "project_share", ownerId: "owner", name: "Project", icon: "folder", isProtected: false,
  position: 0, createdAt: NOW, updatedAt: NOW,
};
const collection: Collection = {
  id: "collection_share", ownerId: "owner", projectId: project.id, name: "Collection", parentId: null,
  isProtected: false, position: 0, createdAt: NOW, updatedAt: NOW,
};
const session: Session = {
  id: "session_share", userId: "owner", createdAt: NOW, page: { title: "Page", url: "https://example.test" },
  pins: [], shotUrl: null,
};

function makeContext(overrides: Partial<CloudMcpServices> = {}): CloudMcpToolContext {
  const unexpected = async (): Promise<never> => { throw new Error("Unexpected service call"); };
  const services: CloudMcpServices = {
    listCollaborators: async () => [],
    inviteCollaborator: async () => ({ ok: true, collaborator: { id: "collab_test", email: "guest@example.test", createdAt: NOW, role: "reviewer", status: "pending" } }),
    revokeCollaborator: async () => true,
    createShareToken: async () => ({ token: "sh_public", expiresAt: null }),
    revokeShareToken: async () => true,
    findOwnedCollection: async () => collection,
    findOwnedSession: async () => session,
    listProjects: async () => [project],
    getBatch: async () => ({ id: "batch_share", label: "Batch", startedAt: NOW, finishedAt: null, sessionCount: 1 }),
    moveSession: unexpected, reorderSessionIds: unexpected, createMcpSession: unexpected,
    updateMcpSession: unexpected, deleteMcpSession: unexpected, createMcpPin: unexpected,
    deleteMcpPin: unexpected, persistSession: unexpected, findPinComment: unexpected,
    insertPinComment: unexpected, updatePinCommentBody: unexpected, deletePinComment: unexpected,
    applyCloudPinReview: unexpected, createProject: unexpected, renameProject: unexpected,
    reorderProjects: unexpected, deleteProjectContainer: unexpected, createCollection: unexpected,
    renameCollection: unexpected, reorderCollections: unexpected, deleteCollectionContainer: unexpected,
    createBatch: unexpected, renameBatch: unexpected, finishBatch: unexpected, deleteBatch: unexpected,
    agentKeyCoversResource: unexpected, listCollections: unexpected, getRawCollection: unexpected,
    getRawSession: unexpected, listSessions: unexpected, sessionSummaries: unexpected,
    requireAggregateLimit: unexpected, findPrivateProject: unexpected, findAccessibleCollection: unexpected,
    listCollectionSessions: unexpected, readOwnerDeliveryPreferences: unexpected, findAccessibleSession: unexpected,
    decorateCloudSession: unexpected, listAgentExecutions: unexpected, listPinReviews: unexpected,
    listPinComments: unexpected, listBatches: unexpected,
    ...overrides,
  };
  return {
    actor: { kind: "agent_key", key: {
      accountId: "owner", createdAt: NOW, expiresAt: "2027-01-01T00:00:00.000Z", id: "key_collaborator",
      lastUsedAt: null, name: "Share key", permission: "share", prefix: "pinar_ak_", resourceId: null,
      resourceType: "account", revokedAt: null, scopes: ["collaborators:read", "collaborators:write"],
    } },
    origin: "https://pinar.test", principal: { id: "owner" }, services, now: () => Date.parse(NOW),
  };
}

function run(name: string, context: CloudMcpToolContext, args: Record<string, unknown>) {
  const tool = CLOUD_READ_TOOLS["pinar." + name] ?? CLOUD_WRITE_TOOLS["pinar." + name];
  return tool.run(context, args);
}

test("collaborator tools list, invite and revoke with calling key attribution", async () => {
  const calls: unknown[][] = [];
  const context = makeContext({
    inviteCollaborator: async (...args) => {
      calls.push(args);
      return { ok: true, collaborator: { id: "collab_test", email: args[1], createdAt: NOW, role: "reviewer", status: "pending" } };
    },
    revokeCollaborator: async (...args) => { calls.push(args); return true; },
  });

  expect(await run("list_collaborators", context, { collectionId: collection.id })).toEqual({ collaborators: [] });
  const invited = await run("invite_collaborator", context, { collectionId: collection.id, email: "guest@example.test" });
  expect(invited).toEqual({ collaborator: { id: "collab_test", email: "guest@example.test", createdAt: NOW, role: "reviewer", status: "pending" } });
  expect(await run("revoke_collaborator", context, { collectionId: collection.id, collaboratorId: "collab_test" })).toEqual({ ok: true });
  expect(calls).toEqual([[collection.id, "guest@example.test", "key_collaborator"], [collection.id, "collab_test", "key_collaborator"]]);
});

test("resource keys cannot invoke any collaborator tool", async () => {
  const context = makeContext();
  if (context.actor.kind !== "agent_key") throw new Error("Expected key actor");
  context.actor.key.resourceType = "collection";
  context.actor.key.resourceId = collection.id;
  for (const name of ["list_collaborators", "invite_collaborator", "revoke_collaborator"]) {
    await expect(run(name, context, { collectionId: collection.id, email: "guest@example.test", collaboratorId: "collab_test" }))
      .rejects.toThrow(JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));
  }
});

test("foreign and missing collections are concealed and revocation conceals foreign memberships", async () => {
  const context = makeContext({ findOwnedCollection: async () => null });
  await expect(run("list_collaborators", context, { collectionId: "foreign" }))
    .rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.collection.notFound" }));
  await expect(run("revoke_collaborator", context, { collectionId: "foreign", collaboratorId: "collab_test" }))
    .rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.collaborator.notFound" }));
  await expect(run("revoke_collaborator", makeContext({ revokeCollaborator: async () => false }), { collectionId: collection.id, collaboratorId: "foreign" }))
    .rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.collaborator.notFound" }));
});

test("invitation domain failures map to stable MCP errors", async () => {
  const cases: Array<{ reason: "not_found" | "invalid_email" | "self" | "duplicate" | "subscription" | "rate_limited"; code: string; key: string }> = [
    { reason: "not_found", code: "NOT_FOUND", key: "errors.collection.notFound" },
    { reason: "invalid_email", code: "VALIDATION", key: "errors.mcp.invalidArgument" },
    { reason: "self", code: "VALIDATION", key: "errors.mcp.invalidArgument" },
    { reason: "duplicate", code: "CONFLICT", key: "errors.collaborator.alreadyInvited" },
    { reason: "subscription", code: "FORBIDDEN", key: "errors.billing.subscriptionRequired" },
    { reason: "rate_limited", code: "RATE_LIMITED", key: "errors.collaborator.rateLimited" },
  ];
  for (const item of cases) {
    const context = makeContext({ inviteCollaborator: async () => ({ ok: false, reason: item.reason }) });
    await expect(run("invite_collaborator", context, { collectionId: collection.id, email: "guest@example.test" }))
      .rejects.toThrow(JSON.stringify({ code: item.code, key: item.key }));
  }
});

test("logged-in assistant can list without enabling writes", async () => {
  const context = makeContext();
  context.actor = { kind: "user", scopes: ["collaborators:read"], writes: false };
  expect(await run("list_collaborators", context, { collectionId: collection.id })).toEqual({ collaborators: [] });
});
