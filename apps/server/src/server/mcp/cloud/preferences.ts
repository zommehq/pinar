import { parseDeliveryPreferences, type DeliveryPreferences } from "@pinar/shared";
import { mcpNotFound, mcpRequireAccountScope } from "./access";
import { mcpInvalidArgument } from "./args";
import type { CloudMcpTool } from "./types";

/** The public whitelist of the preferences: every key but sensitiveQueryKeys. */
export function publicPreferences(preferences: DeliveryPreferences) {
  return {
    autoCaptureDestination: preferences.autoCaptureDestination,
    captureDestination: preferences.captureDestination,
    componentTarget: preferences.componentTarget,
    copyOnFinishBatch: preferences.copyOnFinishBatch,
    copyViewerContent: preferences.copyViewerContent,
    handoffMode: preferences.handoffMode,
    includeScreenshot: preferences.includeScreenshot,
    includeViewer: preferences.includeViewer,
    language: preferences.language,
    voicePostProcessing: preferences.voicePostProcessing,
  };
}

/**
 * Why pinar.update_preferences refuses these arguments (a key outside the
 * public whitelist, an invalid value), or null when it accepts them. The
 * assistant's proposals validate with it too.
 */
export function preferencesPatchProblem(args: Record<string, unknown>): string | null {
  const parsed = publicPreferences(parseDeliveryPreferences(args));
  if (!Object.keys(args).length) return "At least one preference is required";
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(parsed, key)) return "Unknown preference";
    if (key === "captureDestination") {
      if (value === null) continue;
      if (typeof value !== "object" || Array.isArray(value) || !parsed.captureDestination) {
        return "captureDestination is invalid";
      }
      if (Object.keys(value).some((field) => field !== "projectId" && field !== "collectionId")
        || !("projectId" in value) || value.projectId !== parsed.captureDestination.projectId
        || !("collectionId" in value) || value.collectionId !== parsed.captureDestination.collectionId) {
        return "captureDestination is invalid";
      }
      continue;
    }
    const normalized = value === 0 || value === "0" || value === "false" ? false
      : value === 1 || value === "1" || value === "true" ? true : value;
    const expected = Object.entries(parsed).find(([name]) => name === key)?.[1];
    if ((typeof expected === "boolean" ? normalized : value) !== expected) {
      return "Preference value is invalid";
    }
  }
  return null;
}

function preferencesPatch(args: Record<string, unknown>) {
  const problem = preferencesPatchProblem(args);
  if (problem !== null) mcpInvalidArgument(problem);
  const parsed = publicPreferences(parseDeliveryPreferences(args));
  // Only supplied, validated keys reach persistence; private preferences remain intact.
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(args, key)));
}

export const PREFERENCES_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.get_preferences",
    async run(context) {
      if (context.actor.kind === "agent_key") mcpRequireAccountScope(context);
      return publicPreferences(await context.services.readOwnerDeliveryPreferences());
    },
  },
];

export const PREFERENCES_WRITE_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.update_preferences",
    async run(context, args) {
      mcpRequireAccountScope(context);
      const patch = preferencesPatch(args);
      const destination = parseDeliveryPreferences(patch).captureDestination;
      if (destination) {
        const collection = await context.services.findOwnedCollection(destination.collectionId);
        if (!collection || collection.projectId !== destination.projectId) mcpNotFound("collection");
      }
      return publicPreferences(await context.services.writeOwnerDeliveryPreferences(patch));
    },
  },
];
