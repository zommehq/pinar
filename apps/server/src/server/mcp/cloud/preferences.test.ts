import { expect, test } from "bun:test";
import { DEFAULT_DELIVERY_PREFERENCES, mergeDeliveryPreferences, type Collection, type Project, type Session } from "@pinar/shared";
import { scopesForLegacyPermission } from "../../../lib/agent-scopes";
import { MCP_RESOURCE_TYPES } from "../../mcp-tools-cloud";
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
    listCollectionSessions: unexpected, readOwnerDeliveryPreferences: async () => ({ ...DEFAULT_DELIVERY_PREFERENCES, sensitiveQueryKeys: "private_secret" }), findAccessibleSession: unexpected,
    decorateCloudSession: unexpected, listAgentExecutions: unexpected, listPinReviews: unexpected,
    listPinComments: unexpected, listBatches: unexpected,
    ...overrides,
  };
  return {
    actor: { kind: "agent_key", key: {
      accountId: "owner", createdAt: NOW, expiresAt: "2027-01-01T00:00:00.000Z", id: "key_share",
      lastUsedAt: null, name: "Share key", permission: "share", prefix: "pinar_ak_", resourceId: null,
      resourceType: "account", revokedAt: null, scopes: scopesForLegacyPermission("share"),
    } },
    origin: "https://pinar.test", principal: { id: "owner" }, services, now: () => Date.parse(NOW),
  };
}

const validation = JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" });

test("get_preferences exposes exactly the whitelist without private keys or filing availability", async () => {
  const context = makeContext();

  const result = await CLOUD_READ_TOOLS["pinar.get_preferences"].run(context, {});

  expect(result).toEqual({
    autoCaptureDestination: false, captureDestination: null, componentTarget: null, copyOnFinishBatch: "prompt",
    copyViewerContent: false, handoffMode: "compact", includeScreenshot: true, includeViewer: true,
    language: null, voicePostProcessing: false,
  });
  expect(JSON.stringify(result)).not.toContain("sensitiveQueryKeys");
  expect(JSON.stringify(result)).not.toContain("private_secret");
  expect(JSON.stringify(result)).not.toContain("autoCaptureDestinationAvailable");
});

test("update_preferences validates and persists a partial patch and returns only public fields", async () => {
  const calls: unknown[] = [];
  const patch = { captureDestination: { projectId: project.id, collectionId: collection.id }, language: "pt", includeScreenshot: false };
  const context = makeContext({ writeOwnerDeliveryPreferences: async (value) => {
    calls.push(value);
    return mergeDeliveryPreferences({ ...DEFAULT_DELIVERY_PREFERENCES, sensitiveQueryKeys: "private_secret" }, value);
  } });

  const result = await CLOUD_WRITE_TOOLS["pinar.update_preferences"].run(context, patch);

  expect(calls).toEqual([patch]);
  expect(result).toEqual({
    autoCaptureDestination: false, captureDestination: patch.captureDestination, componentTarget: null,
    copyOnFinishBatch: "prompt", copyViewerContent: false, handoffMode: "compact", includeScreenshot: false,
    includeViewer: true, language: "pt", voicePostProcessing: false,
  });
});

test("preferences reject resource keys before touching services, while users may read without write consent", async () => {
  const context = makeContext();
  if (context.actor.kind !== "agent_key") throw new Error("Expected key actor");
  for (const tool of [CLOUD_READ_TOOLS["pinar.get_preferences"], CLOUD_WRITE_TOOLS["pinar.update_preferences"]]) {
    for (const resourceType of MCP_RESOURCE_TYPES) {
      context.actor.key.resourceType = resourceType;
      await expect(tool.run(context, {})).rejects.toThrow(JSON.stringify({ code: "FORBIDDEN", key: "errors.common.forbidden" }));
    }
  }
  context.actor = { kind: "user", scopes: ["preferences:read", "preferences:write"], writes: false };

  expect(await CLOUD_READ_TOOLS["pinar.get_preferences"].run(context, {})).toHaveProperty("language", null);
  await expect(CLOUD_WRITE_TOOLS["pinar.update_preferences"].run(context, { language: "en" }))
    .rejects.toThrow("This action is not available to the assistant yet");
});

test("update_preferences rejects empty, unknown, private and invalid values without persistence", async () => {
  const context = makeContext();
  const invalid = [
    {}, { sensitiveQueryKeys: "secret" }, { unknown: true }, { language: "xx" }, { language: undefined },
    { componentTarget: "vue" }, { copyOnFinishBatch: "always" }, { handoffMode: "invalid" },
    { includeScreenshot: "yes" }, { includeViewer: null }, { autoCaptureDestination: 2 },
    { copyViewerContent: {} }, { voicePostProcessing: [] },
    { captureDestination: {} }, { captureDestination: [] },
    { captureDestination: { projectId: "", collectionId: collection.id } },
    { language: "en", sensitiveQueryKeys: "secret" },
  ];

  for (const args of invalid) {
    await expect(CLOUD_WRITE_TOOLS["pinar.update_preferences"].run(context, args)).rejects.toThrow(validation);
  }
});

test("update_preferences hides a foreign collection and a mismatched project", async () => {
  for (const owned of [null, collection]) {
    const context = makeContext({ findOwnedCollection: async () => owned });
    const captureDestination = { collectionId: collection.id, projectId: "foreign_project" };

    await expect(CLOUD_WRITE_TOOLS["pinar.update_preferences"].run(context, { captureDestination }))
      .rejects.toThrow(JSON.stringify({ code: "NOT_FOUND", key: "errors.collection.notFound" }));
  }
});

test("update_preferences accepts every parser boolean encoding, nullable values and all whitelist fields", async () => {
  const context = makeContext({ writeOwnerDeliveryPreferences: async (patch) => mergeDeliveryPreferences(DEFAULT_DELIVERY_PREFERENCES, patch) });
  for (const value of [true, false, 0, 1, "0", "1", "true", "false"]) {
    const patch = { autoCaptureDestination: value, copyViewerContent: value, includeScreenshot: value, includeViewer: value, voicePostProcessing: value };
    const result = await CLOUD_WRITE_TOOLS["pinar.update_preferences"].run(context, patch);
    const expected = mergeDeliveryPreferences(DEFAULT_DELIVERY_PREFERENCES, patch);
    expect(result).toHaveProperty("autoCaptureDestination", expected.autoCaptureDestination);
    expect(result).toHaveProperty("voicePostProcessing", expected.voicePostProcessing);
  }
  for (const patch of [
    { captureDestination: null, componentTarget: null, language: null },
    { componentTarget: "html", copyOnFinishBatch: "off", handoffMode: "full", language: "en" },
    { componentTarget: "react-tailwind", copyOnFinishBatch: "link" }, { componentTarget: "preact-htm" },
  ]) {
    const result = await CLOUD_WRITE_TOOLS["pinar.update_preferences"].run(context, patch);
    for (const [key, value] of Object.entries(patch)) expect(result).toHaveProperty(key, value);
  }
});


test("a confirmed user may update preferences through the same validated service", async () => {
  const calls: unknown[] = [];
  const context = makeContext({ writeOwnerDeliveryPreferences: async (patch) => {
    calls.push(patch);
    return mergeDeliveryPreferences(DEFAULT_DELIVERY_PREFERENCES, patch);
  } });
  context.actor = { kind: "user", scopes: ["preferences:write"], writes: true };

  const result = await CLOUD_WRITE_TOOLS["pinar.update_preferences"].run(context, { handoffMode: "full" });

  expect(calls).toEqual([{ handoffMode: "full" }]);
  expect(result).toHaveProperty("handoffMode", "full");
});
