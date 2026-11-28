// State reads for assistant proposals.
//
// Preparing a proposal and undoing it read the current state through this
// interface instead of the MCP read tools, which do not expose what a
// proposal needs (for example, a session's collectionId by id). Each surface
// implements it with direct reads under the same access scope as its MCP
// tools (in the Cloud, the owner and accepted collaboration the write
// handlers already check). Every read resolves to null when the entity does
// not exist or is not visible.

import type { DeliveryPreferences } from "@pinar/shared";

/**
 * The account's delivery preferences the assistant may read and patch: the
 * public whitelist of pinar.get_preferences and pinar.update_preferences
 * (mcp/cloud/preferences.ts), never sensitiveQueryKeys.
 */
export type AssistantPreferences = Omit<DeliveryPreferences, "sensitiveQueryKeys">;
export type AssistantPreferenceKey = keyof AssistantPreferences;

/** Every key of AssistantPreferences, in alphabetical order. */
export const ASSISTANT_PREFERENCE_KEYS: readonly AssistantPreferenceKey[] = [
  "autoCaptureDestination",
  "captureDestination",
  "componentTarget",
  "copyOnFinishBatch",
  "copyViewerContent",
  "handoffMode",
  "includeScreenshot",
  "includeViewer",
  "language",
  "voicePostProcessing",
];

export function isAssistantPreferenceKey(key: string): key is AssistantPreferenceKey {
  return ASSISTANT_PREFERENCE_KEYS.some((known) => known === key);
}

export interface AssistantStateReader {
  /** `sessionCount`: sessions linked to the batch (deleting it unlinks them). */
  batch(id: string): Promise<{ finishedAt: string | null; id: string; label: string; sessionCount: number } | null>;
  collection(id: string): Promise<{ id: string; name: string; parentId: string | null; projectId: string; sessionCount: number } | null>;
  /** Placements in the exact shape `pinar.reorder_collections` accepts in `items`. */
  collectionPlacements(projectId: string): Promise<unknown[] | null>;
  comment(sessionId: string, pinId: string, commentId: string): Promise<{ body: string; id: string } | null>;
  /** `commentCount`: conversation comments on the pin (deleting it deletes them). */
  pin(sessionId: string, pinId: string): Promise<{ comment: string; commentCount: number; id: string; number: number } | null>;
  /**
   * The account's preferences (Cloud only; the local reader returns null).
   * `keys` names the ones the caller depends on: only those are part of the
   * state the Cloud snapshots and guards (effects-cloud.ts).
   */
  preferences(keys: readonly AssistantPreferenceKey[]): Promise<AssistantPreferences | null>;
  project(id: string): Promise<{ collectionCount: number; id: string; name: string } | null>;
  projectOrder(): Promise<string[]>;
  session(id: string): Promise<{ batchId: string | null; collectionId: string; id: string; pinCount: number; title: string } | null>;
  sessionOrder(collectionId: string): Promise<string[] | null>;
  /** Cloud only; the local reader returns null. */
  share(resourceType: string, resourceId: string): Promise<{ active: boolean; name: string } | null>;
}
