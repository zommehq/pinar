import { expect, test } from "bun:test";
import type { Collection, Project, Session } from "@pinar/shared";
import { scopesForLegacyPermission } from "../../../lib/agent-scopes";
import { McpToolError } from "../../mcp-protocol";
import { CLOUD_MCP_TOOLS, MCP_RESOURCE_TYPES } from "../../mcp-tools-cloud";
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
    listShareTokens: unexpected, writeOwnerDeliveryPreferences: unexpected,
    listAgentKeys: async () => { throw new Error("Unexpected key service call"); },
    listAgentKeyAuditEvents: async () => { throw new Error("Unexpected key service call"); },
    createAgentKey: async () => { throw new Error("Unexpected key service call"); },
    revokeAgentKey: async () => { throw new Error("Unexpected key service call"); },
    canCreateAgentKeyForResource: async () => { throw new Error("Unexpected key service call"); },
    listCollaborators: async () => { throw new Error("Unexpected collaborator service call"); },
    inviteCollaborator: async () => { throw new Error("Unexpected collaborator service call"); },
    revokeCollaborator: async () => { throw new Error("Unexpected collaborator service call"); },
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
      accountId: "owner", createdAt: NOW, expiresAt: "2027-01-01T00:00:00.000Z", id: "key_share",
      lastUsedAt: null, name: "Share key", parentKeyId: null, permission: "share", prefix: "pinar_ak_", resourceId: null,
      resourceType: "account", revokedAt: null, scopes: scopesForLegacyPermission("share"),
    } },
    origin: "https://pinar.test", principal: { id: "owner" }, services, now: () => Date.parse(NOW),
  };
}

function run(name: string, context: CloudMcpToolContext, args: Record<string, unknown>) {
  return CLOUD_WRITE_TOOLS["pinar." + name].run(context, args);
}

function errorText(code: string, key: string) { return JSON.stringify({ code, key }); }

test("the Cloud registry and definitions contain exactly the same forty-nine unique names", () => {
  const registered = [...Object.keys(CLOUD_READ_TOOLS), ...Object.keys(CLOUD_WRITE_TOOLS)];
  const defined = CLOUD_MCP_TOOLS.map((tool) => tool.name);

  expect(registered).toHaveLength(49);
  expect(new Set(registered).size).toBe(registered.length);
  expect(new Set(defined).size).toBe(defined.length);
  expect(registered.sort()).toEqual(defined.sort());
  for (const [name, tool] of [...Object.entries(CLOUD_READ_TOOLS), ...Object.entries(CLOUD_WRITE_TOOLS)]) {
    expect(tool.name).toBe(name);
  }
});

for (const name of ["publish_share", "revoke_share"]) {
  test(name + " preserves responses and service arguments for every resource type", async () => {
    for (const resourceType of MCP_RESOURCE_TYPES) {
      const calls: unknown[][] = [];
      const resourceId = resourceType + "_share";
      const expiresAt = "2026-11-28T12:00:00.000Z";
      const context = makeContext({
        createShareToken: async (...args) => { calls.push(args); return { token: "sh_public", expiresAt }; },
        revokeShareToken: async (...args) => { calls.push(args); return true; },
      });

      const result = await run(name, context, { resourceType, resourceId, expiresAt });

      expect(result).toEqual(name === "publish_share"
        ? { token: "sh_public", expiresAt, resourceType, resourceId }
        : { ok: true, resourceType, resourceId });
      expect(calls).toEqual(name === "publish_share" ? [[resourceType, resourceId, expiresAt]] : [[resourceType, resourceId]]);
    }
  });

  test(name + " refuses every scoped key and unconfirmed user before services", async () => {
    const context = makeContext();
    for (const service of Object.keys(context.services)) {
      Object.defineProperty(context.services, service, { value: async () => { throw new Error("Guard must run first"); } });
    }
    if (context.actor.kind !== "agent_key") throw new Error("Expected key actor");
    for (const resourceType of MCP_RESOURCE_TYPES) {
      context.actor.key.resourceType = resourceType;
      context.actor.key.resourceId = resourceType + "_share";

      await expect(run(name, context, {})).rejects.toThrow(errorText("FORBIDDEN", "errors.common.forbidden"));
    }
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: false };

    await expect(run(name, context, {})).rejects.toThrow("This action is not available to the assistant yet");
  });

  test(name + " permits confirmed users under the same ownership checks", async () => {
    const context = makeContext();
    context.actor = { kind: "user", scopes: scopesForLegacyPermission("full"), writes: true };

    const result = await run(name, context, { resourceType: "session", resourceId: session.id });

    expect(result).toEqual(name === "publish_share"
      ? { token: "sh_public", expiresAt: null, resourceType: "session", resourceId: session.id }
      : { ok: true, resourceType: "session", resourceId: session.id });
  });

  test(name + " hides missing and foreign resources with the resource NOT_FOUND", async () => {
    const context = makeContext({
      findOwnedSession: async () => null, findOwnedCollection: async () => null,
      listProjects: async () => [], getBatch: async () => null,
      createShareToken: async () => { throw new Error("Must not publish"); },
      revokeShareToken: async () => { throw new Error("Must not revoke"); },
    });
    for (const resourceType of MCP_RESOURCE_TYPES) {
      for (const resourceId of ["missing_resource", "foreign_resource"]) {
        await expect(run(name, context, { resourceType, resourceId }))
          .rejects.toThrow(errorText("NOT_FOUND", "errors." + resourceType + ".notFound"));
      }
    }
  });

  test(name + " validates resource type and id without persistence", async () => {
    const context = makeContext();
    for (const args of [
      {}, { resourceType: "account", resourceId: session.id },
      { resourceType: 1, resourceId: session.id }, { resourceType: "session", resourceId: "../bad" },
      { resourceType: "session", resourceId: "" }, { resourceType: "session", resourceId: "a".repeat(129) },
    ]) {
      await expect(run(name, context, args)).rejects.toThrow(errorText("VALIDATION", "errors.mcp.invalidArgument"));
    }
  });

  test(name + " preserves structured service errors including TIMEOUT", async () => {
    for (const service of ["findOwnedSession", name === "publish_share" ? "createShareToken" : "revokeShareToken"]) {
      const context = makeContext();
      const failure = new McpToolError("Timeout", { code: "TIMEOUT", key: "errors.common.timeout" });
      Object.defineProperty(context.services, service, { value: async () => { throw failure; } });

      await expect(run(name, context, { resourceType: "session", resourceId: session.id })).rejects.toBe(failure);
    }
  });
}

test("publish_share normalizes expiry and returns an existing token's expiry unchanged", async () => {
  const calls: unknown[][] = [];
  const context = makeContext({
    createShareToken: async (...args) => { calls.push(args); return { token: "sh_existing", expiresAt: null }; },
  });

  const result = await run("publish_share", context, {
    resourceType: "session", resourceId: session.id, expiresAt: "2026-11-28T09:00:00-03:00",
  });

  expect(calls).toEqual([["session", session.id, "2026-11-28T12:00:00.000Z"]]);
  expect(result).toEqual({ token: "sh_existing", expiresAt: null, resourceType: "session", resourceId: session.id });
});

test("publish_share accepts an omitted expiry and the one-year boundary", async () => {
  const calls: unknown[][] = [];
  const context = makeContext({
    createShareToken: async (...args) => { calls.push(args); return { token: "sh_public", expiresAt: args[2] }; },
  });
  for (const expiresAt of [undefined, null, "", "2027-10-28T12:00:00.000Z"]) {
    await run("publish_share", context, { resourceType: "session", resourceId: session.id, expiresAt });
  }

  expect(calls.map((args) => args[2])).toEqual([null, null, null, "2027-10-28T12:00:00.000Z"]);
});

test("publish_share rejects invalid, past and over-one-year expiry before publication", async () => {
  const context = makeContext({ createShareToken: async () => { throw new Error("Must not publish"); } });
  for (const expiresAt of ["bad", NOW, "2026-10-27", "2027-10-28T12:00:00.001Z", 123, "x".repeat(65)]) {
    await expect(run("publish_share", context, { resourceType: "session", resourceId: session.id, expiresAt }))
      .rejects.toThrow(errorText("VALIDATION", "errors.mcp.invalidArgument"));
  }
});

test("revoke_share hides missing and foreign tokens behind the same share NOT_FOUND", async () => {
  for (const missingOrForeign of ["missing", "foreign"]) {
    const calls: unknown[][] = [];
    const context = makeContext({ revokeShareToken: async (...args) => { calls.push([missingOrForeign, ...args]); return false; } });

    await expect(run("revoke_share", context, { resourceType: "session", resourceId: session.id }))
      .rejects.toThrow(errorText("NOT_FOUND", "errors.share.notFound"));
    expect(calls).toEqual([[missingOrForeign, "session", session.id]]);
  }
});


test("list_shares returns only non-secret fields, including revoked shares", async () => {
  const share = {
    id: "share_id", token: "sh_never_expose", resourceType: "session", resourceId: session.id,
    ownerId: "owner", status: "revoked", createdAt: NOW, updatedAt: NOW, expiresAt: null,
  };
  const context = makeContext({ listShareTokens: async () => [share] });

  const result = await CLOUD_READ_TOOLS["pinar.list_shares"].run(context, {});

  expect(result).toEqual({ shares: [{
    id: share.id, resourceType: share.resourceType, resourceId: share.resourceId, ownerId: share.ownerId,
    status: share.status, createdAt: NOW, updatedAt: NOW, expiresAt: null,
  }] });
  expect(JSON.stringify(result)).not.toContain("token");
  expect(JSON.stringify(result)).not.toContain(share.token);
});

test("list_shares rejects resource keys before reading services and allows user reads", async () => {
  const context = makeContext({ listShareTokens: async () => [] });
  if (context.actor.kind !== "agent_key") throw new Error("Expected key actor");
  for (const resourceType of MCP_RESOURCE_TYPES) {
    context.actor.key.resourceType = resourceType;
    await expect(CLOUD_READ_TOOLS["pinar.list_shares"].run(context, {}))
      .rejects.toThrow(errorText("FORBIDDEN", "errors.common.forbidden"));
  }
  context.actor = { kind: "user", scopes: ["shares:read"], writes: false };

  expect(await CLOUD_READ_TOOLS["pinar.list_shares"].run(context, {})).toEqual({ shares: [] });
});
