// Definition-only module for the Cloud MCP tool list: no handlers, no
// state. It is the single source of truth for CLOUD_MCP_TOOLS; cloud-api.ts
// imports it and re-exports it under the same name so existing importers are
// unaffected. The JSON and order of the list must stay byte-for-byte
// identical; the assistant tool-policy snapshot test guards that.
import type { McpToolDefinition } from "./mcp-protocol";
import type { AgentScope } from "../lib/agent-scopes";

export const CLOUD_TOOL_SCOPES: Record<string, AgentScope[]> = {
  "pinar.key_scope": [],
  "pinar.list_api_keys": ["api_keys:read"],
  "pinar.list_api_key_audit": ["api_keys:read"],
  "pinar.create_api_key": ["api_keys:write"],
  "pinar.revoke_api_key": ["api_keys:write"],
  "pinar.list_projects": ["projects:read"],
  "pinar.get_project_markdown": ["projects:read", "collections:read", "sessions:read", "pins:read"],
  "pinar.list_collections": ["collections:read"],
  "pinar.get_collection_markdown": ["collections:read", "sessions:read", "pins:read"],
  "pinar.list_sessions": ["sessions:read"],
  "pinar.get_session_markdown": ["sessions:read", "pins:read"],
  "pinar.list_batches": ["batches:read"],
  "pinar.get_batch_markdown": ["batches:read", "sessions:read", "pins:read"],
  "pinar.create_project": ["projects:write"],
  "pinar.rename_project": ["projects:write"],
  "pinar.reorder_projects": ["projects:write"],
  "pinar.delete_project": ["projects:write"],
  "pinar.create_collection": ["collections:write"],
  "pinar.rename_collection": ["collections:write"],
  "pinar.reorder_collections": ["collections:write"],
  "pinar.delete_collection": ["collections:write"],
  "pinar.create_batch": ["batches:write"],
  "pinar.rename_batch": ["batches:write"],
  "pinar.finish_batch": ["batches:write"],
  "pinar.delete_batch": ["batches:write"],
  "pinar.create_session": ["sessions:write"],
  "pinar.update_session": ["sessions:write"],
  "pinar.delete_session": ["sessions:write"],
  "pinar.move_session": ["sessions:write"],
  "pinar.reorder_sessions": ["sessions:write"],
  "pinar.list_pins": ["pins:read"],
  "pinar.get_pin": ["pins:read"],
  "pinar.create_pin": ["pins:write"],
  "pinar.delete_pin": ["pins:write"],
  "pinar.edit_pin_note": ["pins:write"],
  "pinar.conclude_pin": ["pins:write"],
  "pinar.reopen_pin": ["pins:write"],
  "pinar.list_pin_comments": ["comments:read"],
  "pinar.add_pin_comment": ["comments:write"],
  "pinar.edit_pin_comment": ["comments:write"],
  "pinar.delete_pin_comment": ["comments:write"],
  "pinar.publish_share": ["shares:write"],
  "pinar.revoke_share": ["shares:write"],
  "pinar.list_shares": ["shares:read"],
  "pinar.get_preferences": ["preferences:read"],
  "pinar.update_preferences": ["preferences:write"],
  "pinar.list_collaborators": ["collaborators:read"],
  "pinar.invite_collaborator": ["collaborators:write"],
  "pinar.revoke_collaborator": ["collaborators:write"],
};

export const MCP_MAX_ARGUMENT_LENGTH = 256;
export const MCP_MAX_LIST_SIZE = 100;
export const MCP_MAX_SESSION_TEXT_LENGTH = 2000;
export type McpResourceType = "batch" | "collection" | "project" | "session";
export const MCP_RESOURCE_TYPES: McpResourceType[] = ["batch", "collection", "project", "session"];
export const MCP_PAGE_PROPERTIES = {
  limit: { description: "Maximum records per page, an integer from 1 to 100; defaults to 100.", maximum: MCP_MAX_LIST_SIZE, minimum: 1, type: "integer" },
  offset: { description: "Records to skip, an integer from 0 to 10000; defaults to 0.", maximum: 10_000, minimum: 0, type: "integer" },
};

export function mcpTool(
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
): McpToolDefinition {
  return {
    description,
    inputSchema: { properties, required, type: "object" },
    name,
  };
}

export const CLOUD_MCP_TOOLS: McpToolDefinition[] = [
  mcpTool("pinar.key_scope", "Show this key's permission and resource scope, including its resource ID."),
  mcpTool("pinar.list_projects", "List projects visible to this key.", MCP_PAGE_PROPERTIES),
  mcpTool("pinar.get_project_markdown", "Read private Markdown for an owned project.", { projectId: { description: "Owned project ID returned by pinar.list_projects.", type: "string" } }, ["projectId"]),
  mcpTool("pinar.list_collections", "List collections in a visible project.", { ...MCP_PAGE_PROPERTIES, projectId: { description: "Owned project ID returned by pinar.list_projects.", type: "string" } }, ["projectId"]),
  mcpTool("pinar.get_collection_markdown", "Read private Markdown for an owned collection.", { collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" } }, ["collectionId"]),
  mcpTool("pinar.list_sessions", "List visible sessions with optional bounded filtering.", {
    batchId: { description: "Owned batch ID returned by pinar.list_batches.", type: "string" },
    collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" },
    limit: { description: "Maximum records per page, an integer from 1 to 100; defaults to 100.", maximum: MCP_MAX_LIST_SIZE, minimum: 1, type: "integer" },
    offset: { description: "Records to skip, an integer from 0 to 10000; defaults to 0.", maximum: 10_000, minimum: 0, type: "integer" },
    query: { description: "Optional session search text, at most 256 characters.", maxLength: MCP_MAX_ARGUMENT_LENGTH, type: "string" },
  }),
  mcpTool("pinar.get_session_markdown", "Read private Markdown for an owned session.", { sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" } }, ["sessionId"]),
  mcpTool("pinar.list_batches", "List visible session batches.", MCP_PAGE_PROPERTIES),
  mcpTool("pinar.get_batch_markdown", "Read private Markdown for an owned batch.", { batchId: { description: "Owned batch ID returned by pinar.list_batches.", type: "string" } }, ["batchId"]),
  mcpTool("pinar.create_project", "Create a project in the account workspace.", { name: { description: "Display name for the project or collection, nonempty and at most 200 characters.", type: "string" } }, ["name"]),
  mcpTool("pinar.rename_project", "Rename an owned project.", { name: { description: "Display name for the project or collection, nonempty and at most 200 characters.", type: "string" }, projectId: { description: "Owned project ID returned by pinar.list_projects.", type: "string" } }, ["projectId", "name"]),
  mcpTool("pinar.reorder_projects", "Set the order of owned projects.", { ids: { description: "Ordered IDs from the matching list tool; at most 100 unique IDs, each 1-128 letters, digits, underscores or hyphens.", items: { type: "string" }, type: "array" } }, ["ids"]),
  mcpTool("pinar.create_collection", "Create a collection in an owned project.", { name: { description: "Display name for the project or collection, nonempty and at most 200 characters.", type: "string" }, parentId: { description: "Parent collection ID from pinar.list_collections; omit it to create the collection at the root.", type: "string" }, projectId: { description: "Owned project ID returned by pinar.list_projects.", type: "string" } }, ["projectId", "name"]),
  mcpTool("pinar.rename_collection", "Rename an owned collection.", { collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" }, name: { description: "Display name for the project or collection, nonempty and at most 200 characters.", type: "string" } }, ["collectionId", "name"]),
  mcpTool("pinar.reorder_collections", "Set the order and parent relationships of owned collections.", {
    items: { description: "Ordered collection placements from pinar.list_collections; at most 100 entries with unique collection IDs.", items: { properties: { id: { description: "Collection ID from pinar.list_collections for this placement entry.", type: "string" }, parentId: { description: "Parent collection ID from pinar.list_collections; null places an item at the root.", type: ["string", "null"] } }, type: "object" }, type: "array" },
    projectId: { description: "Owned project ID returned by pinar.list_projects.", type: "string" },
  }, ["projectId", "items"]),
  mcpTool("pinar.move_session", "Move an owned session to an owned collection.", { collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" }, sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" } }, ["sessionId", "collectionId"]),
  mcpTool("pinar.reorder_sessions", "Set the order of sessions in an owned collection.", { collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" }, ids: { description: "Ordered IDs from the matching list tool; at most 100 unique IDs, each 1-128 letters, digits, underscores or hyphens.", items: { type: "string" }, type: "array" } }, ["collectionId", "ids"]),
  mcpTool("pinar.publish_share", "Explicitly publish a share link for an owned resource.", {
    expiresAt: { description: "Optional ISO 8601 share expiration, in the future and within 365 days; at most 64 characters.", type: "string" },
    resourceId: { description: "Owned target ID from the list tool for the selected resourceType.", type: "string" },
    resourceType: { description: "Target kind: batch, collection, project or session; must match resourceId.", enum: MCP_RESOURCE_TYPES, type: "string" },
  }, ["resourceType", "resourceId"]),
  mcpTool("pinar.revoke_share", "Revoke an active share link for an owned resource.", {
    resourceId: { description: "Owned target ID from the list tool for the selected resourceType.", type: "string" },
    resourceType: { description: "Target kind: batch, collection, project or session; must match resourceId.", enum: MCP_RESOURCE_TYPES, type: "string" },
  }, ["resourceType", "resourceId"]),
  mcpTool("pinar.list_pin_comments", "List the conversation comments on a pin, with ids, authorship, and bodies.", {
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId"]),
  mcpTool("pinar.add_pin_comment", "Add an agent comment to a pin conversation; the author is derived from this key.", {
    body: { description: "Text of the conversation comment to add or replace on the selected pin.", type: "string" },
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId", "body"]),
  mcpTool("pinar.edit_pin_comment", "Edit a comment this key authored; id, authorship, and createdAt are preserved.", {
    body: { description: "Text of the conversation comment to add or replace on the selected pin.", type: "string" },
    commentId: { description: "Conversation comment ID returned by pinar.list_pin_comments.", type: "string" },
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId", "commentId", "body"]),
  mcpTool("pinar.edit_pin_note", "Edit the original note on a pin, preserving the session and pin ids.", {
    comment: { description: "Text of the original annotation note to create or replace on the selected pin.", type: "string" },
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId", "comment"]),
  mcpTool("pinar.delete_project", "Delete an owned project; its sessions move to the default Inbox. Protected projects cannot be deleted.", {
    projectId: { description: "Owned project ID returned by pinar.list_projects.", type: "string" },
  }, ["projectId"]),
  mcpTool("pinar.delete_collection", "Delete an owned collection; its sessions move to the default Inbox. Protected collections cannot be deleted.", {
    collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" },
  }, ["collectionId"]),
  mcpTool("pinar.delete_batch", "Delete an owned batch; its sessions are kept and detached from the batch.", {
    batchId: { description: "Owned batch ID returned by pinar.list_batches.", type: "string" },
  }, ["batchId"]),
  mcpTool("pinar.finish_batch", "Mark an owned batch as finished, recording the server timestamp.", {
    batchId: { description: "Owned batch ID returned by pinar.list_batches.", type: "string" },
  }, ["batchId"]),
  mcpTool("pinar.create_batch", "Create a batch with a server-generated id and start time.", {
    label: { description: "Display label for the batch, nonempty and at most 200 characters.", type: "string" },
  }, ["label"]),
  mcpTool("pinar.rename_batch", "Rename an owned batch; its id, owner, timestamps and session membership are preserved.", {
    batchId: { description: "Owned batch ID returned by pinar.list_batches.", type: "string" },
    label: { description: "Display label for the batch, nonempty and at most 200 characters.", type: "string" },
  }, ["batchId", "label"]),
  mcpTool("pinar.create_session", "Create a metadata-only session note (no screenshot, zero stored bytes) with a server-generated id in an owned collection or batch.", {
    batchId: { description: "Owned batch ID returned by pinar.list_batches.", type: "string" },
    collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" },
    page: {
      description: "Page metadata for this session; title and URL are required when creating it.",
      properties: {
        description: { description: "Page description text, at most 2000 characters.", maxLength: MCP_MAX_SESSION_TEXT_LENGTH, type: "string" },
        title: { description: "Page title text, at most 2000 characters.", maxLength: MCP_MAX_SESSION_TEXT_LENGTH, type: "string" },
        url: { description: "Absolute HTTP or HTTPS page URL without embedded credentials; sensitive values are redacted.", type: "string" },
      },
      required: ["title", "url"],
      type: "object",
    },
  }, ["page"]),
  mcpTool("pinar.update_session", "Update a session's page title, url or description and/or its reproduction; identity, owner, plan, bytes, permanence, batch and position are preserved.", {
    page: {
      description: "Page metadata for this session; title and URL are required when creating it.",
      properties: {
        description: { description: "Page description text, at most 2000 characters.", maxLength: MCP_MAX_SESSION_TEXT_LENGTH, type: "string" },
        title: { description: "Page title text, at most 2000 characters.", maxLength: MCP_MAX_SESSION_TEXT_LENGTH, type: "string" },
        url: { description: "Absolute HTTP or HTTPS page URL without embedded credentials; sensitive values are redacted.", type: "string" },
      },
      type: "object",
    },
    reproduction: { description: "Reproduction details object to replace on the session, or null to clear it.", type: ["object", "null"] },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId"]),
  mcpTool("pinar.delete_session", "Delete an owned session and its pinned content.", {
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId"]),
  mcpTool("pinar.list_pins", "List the pins of an owned session as bounded notes: id, number, comment, locator, location and review status. No screenshots or measured geometry.", {
    limit: { description: "Maximum records per page, an integer from 1 to 100; defaults to 100.", type: "integer" },
    offset: { description: "Records to skip, an integer from 0 to 10000; defaults to 0.", type: "integer" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId"]),
  mcpTool("pinar.get_pin", "Read one pin of an owned session as a bounded note; legacy captureId:pN pin ids are accepted.", {
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId"]),
  mcpTool("pinar.create_pin", "Create a note pin on an owned session: server-generated UUID id and next number, optional locator, explicitly unresolved location, zero stored bytes.", {
    comment: { description: "Text of the original annotation note to create or replace on the selected pin.", type: "string" },
    locator: {
      description: "Optional DOM locator describing the annotated element; no measured geometry.",
      properties: {
        cssSelector: { description: "CSS selector locating the annotated element on the captured page.", type: "string" },
        domPath: { description: "DOM ancestry path locating the annotated element on the captured page.", type: "string" },
        innerText: { description: "Visible text of the annotated element, used to identify it on the page.", type: "string" },
      },
      type: "object",
    },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "comment"]),
  mcpTool("pinar.delete_pin", "Delete a pin and its current reviews, events and comments; remaining pins keep their numbers and the execution audit is preserved.", {
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId"]),
  mcpTool("pinar.delete_pin_comment", "Delete a comment this key authored from a pin conversation.", {
    commentId: { description: "Conversation comment ID returned by pinar.list_pin_comments.", type: "string" },
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId", "commentId"]),
  mcpTool("pinar.conclude_pin", "Conclude a pin review as accepted, following the review state machine.", {
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId"]),
  mcpTool("pinar.reopen_pin", "Reopen an accepted pin review, following the review state machine.", {
    pinId: { description: "Pin ID returned by pinar.list_pins; UUID or legacy captureId:pN, unchanged.", type: "string" },
    sessionId: { description: "Owned session ID returned by pinar.list_sessions; preserve capture identity.", type: "string" },
  }, ["sessionId", "pinId"]),
  mcpTool("pinar.list_shares", "List the account owner's shares, including revoked shares, without tokens or token fragments."),
  mcpTool("pinar.get_preferences", "Read account delivery preferences; sensitiveQueryKeys is never exposed."),
  mcpTool("pinar.update_preferences", "Update one or more account delivery preferences; sensitiveQueryKeys is never accepted.", {
    autoCaptureDestination: { description: "Automatically choose the capture destination.", type: ["boolean", "number", "string"], enum: [true, false, 0, 1, "0", "1", "true", "false"] },
    captureDestination: {
      description: "Owned capture destination, or null to clear it; collection must belong to project.",
      type: ["object", "null"],
      properties: {
        collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string", minLength: 1 },
        projectId: { description: "Owned project ID containing the collection.", type: "string", minLength: 1 },
      },
      required: ["collectionId", "projectId"],
      additionalProperties: false,
    },
    componentTarget: { description: "Component output format, or null to use the default.", type: ["string", "null"], enum: ["html", "react-tailwind", "preact-htm", null] },
    copyOnFinishBatch: { description: "Content copied when finishing a batch.", type: "string", enum: ["off", "link", "prompt"] },
    copyViewerContent: { description: "Copy saved viewer Markdown content.", type: ["boolean", "number", "string"], enum: [true, false, 0, 1, "0", "1", "true", "false"] },
    handoffMode: { description: "Detail level for agent handoffs.", type: "string", enum: ["compact", "full"] },
    includeScreenshot: { description: "Include the screenshot in handoffs.", type: ["boolean", "number", "string"], enum: [true, false, 0, 1, "0", "1", "true", "false"] },
    includeViewer: { description: "Include the viewer link in handoffs.", type: ["boolean", "number", "string"], enum: [true, false, 0, 1, "0", "1", "true", "false"] },
    language: { description: "Preferred language, or null for automatic selection.", type: ["string", "null"], enum: ["en", "pt", "es", "fr", "de", "ja", "zh", null] },
    voicePostProcessing: { description: "Post-process voice transcription.", type: ["boolean", "number", "string"], enum: [true, false, 0, 1, "0", "1", "true", "false"] },
  }),
  mcpTool("pinar.list_api_keys", "List this account's API key metadata, without hashes or secret values."),
  mcpTool("pinar.list_api_key_audit", "Read this account's append-only API key creation and revocation audit.", {
    cursor: { description: "Opaque nextCursor from the previous audit page; omit for the first page.", type: ["string", "null"] },
    limit: { description: "Maximum audit events per page, from 1 to 100; defaults to 50.", minimum: 1, maximum: 100, type: "integer" },
  }),
  mcpTool("pinar.create_api_key", "Create a child API key with narrower scopes and expiry; its secret is returned only once.", {
    name: { description: "Display name for the new API key, between 1 and 120 characters.", minLength: 1, maxLength: 120, type: "string" },
    scopes: { description: "Nonempty subset of the calling key's scopes; api_keys:write is never allowed.", items: { description: "One granted API scope from the calling key's scope list.", type: "string" }, type: "array" },
    expiresAt: { description: "Future ISO expiry no later than the caller's, or null if the caller has no expiry.", type: ["string", "null"] },
    resourceType: { description: "Resource boundary for the child key; defaults to the account.", enum: ["account", ...MCP_RESOURCE_TYPES], type: "string" },
    resourceId: { description: "Owned resource ID, required for resource keys and omitted for account keys.", type: ["string", "null"] },
  }, ["name", "scopes", "expiresAt"]),
  mcpTool("pinar.revoke_api_key", "Revoke the calling API key or one of its children; revoking a parent revokes its children.", {
    id: { description: "ID of the calling API key or one of its direct children, from pinar.list_api_keys.", type: "string" },
  }, ["id"]),
  mcpTool("pinar.list_collaborators", "List active and pending collaborators of an owned collection, including invitation email addresses. Account keys only.", {
    collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" },
  }, ["collectionId"]),
  mcpTool("pinar.invite_collaborator", "Invite a collaborator by email to an owned collection. Requires Pro and an account key; limited to 20 invitations per account per hour.", {
    collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" },
    email: { description: "Email address of the person to invite; cannot be the owner's own email.", type: "string" },
  }, ["collectionId", "email"]),
  mcpTool("pinar.revoke_collaborator", "Revoke an active or pending collaborator's access to an owned collection. Account keys only.", {
    collectionId: { description: "Owned collection ID returned by pinar.list_collections.", type: "string" },
    collaboratorId: { description: "Collaborator ID returned by pinar.list_collaborators or pinar.invite_collaborator.", type: "string" },
  }, ["collectionId", "collaboratorId"]),
];
