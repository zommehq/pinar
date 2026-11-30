import type { AgentScope } from "../../lib/agent-scopes";
import { CLOUD_MCP_TOOLS, CLOUD_TOOL_SCOPES } from "../mcp-tools-cloud";
import type { McpToolDefinition } from "../mcp-protocol";

export const MCP_TOOLSETS: Record<string, string[]> = {
  core: ["pinar.key_scope"],
  projects: ["pinar.list_projects", "pinar.get_project_markdown", "pinar.create_project", "pinar.rename_project", "pinar.reorder_projects", "pinar.delete_project"],
  collections: ["pinar.list_collections", "pinar.get_collection_markdown", "pinar.create_collection", "pinar.rename_collection", "pinar.reorder_collections", "pinar.delete_collection"],
  batches: ["pinar.list_batches", "pinar.get_batch_markdown", "pinar.create_batch", "pinar.rename_batch", "pinar.finish_batch", "pinar.delete_batch"],
  sessions: ["pinar.list_sessions", "pinar.get_session_markdown", "pinar.create_session", "pinar.update_session", "pinar.delete_session", "pinar.move_session", "pinar.reorder_sessions"],
  pins: ["pinar.list_pins", "pinar.get_pin", "pinar.create_pin", "pinar.delete_pin", "pinar.edit_pin_note", "pinar.conclude_pin", "pinar.reopen_pin"],
  comments: ["pinar.list_pin_comments", "pinar.add_pin_comment", "pinar.edit_pin_comment", "pinar.delete_pin_comment"],
  shares: ["pinar.publish_share", "pinar.revoke_share", "pinar.list_shares"],
  preferences: ["pinar.get_preferences", "pinar.update_preferences"],
  api_keys: ["pinar.list_api_keys", "pinar.list_api_key_audit", "pinar.create_api_key", "pinar.revoke_api_key"],
  collaborators: ["pinar.list_collaborators", "pinar.invite_collaborator", "pinar.revoke_collaborator"],
};

export function parseToolsets(url: URL): string[] | null | Response {
  const values = url.searchParams.getAll("toolsets");
  if (!values.length) return null;
  const names = values[0].split(",");
  if (values.length !== 1 || names.some((name) => !Object.hasOwn(MCP_TOOLSETS, name))) {
    return Response.json({ code: "VALIDATION", key: "errors.mcp.toolsetUnknown", toolsets: Object.keys(MCP_TOOLSETS) }, {
      status: 400, headers: { "Cache-Control": "private, no-store" },
    });
  }
  return [...new Set(["core", ...names])].sort();
}

// Stable array identity preserves the protocol server's legacy sessions.
// FIFO eviction after 256 catalogs loses those legacy sessions; clients reinitialize.
// A key always maps to the same catalog: scopes are fixed when the key is created.
const catalogs = new Map<string, McpToolDefinition[]>();

export function toolsForScopes(scopes: AgentScope[], toolsets: string[] | null): McpToolDefinition[] {
  const key = JSON.stringify([[...new Set(scopes)].sort(), toolsets === null ? null : [...new Set(toolsets)].sort()]);
  const cached = catalogs.get(key);
  if (cached) return cached;
  const selected = toolsets === null ? null : new Set(toolsets.flatMap((name) => MCP_TOOLSETS[name]));
  const tools = CLOUD_MCP_TOOLS.filter((tool) => CLOUD_TOOL_SCOPES[tool.name].every((scope) => scopes.includes(scope))
    && (selected === null || selected.has(tool.name))).map((tool) => ({
      ...tool,
      description: tool.description + (CLOUD_TOOL_SCOPES[tool.name].length ? ` (scopes: ${CLOUD_TOOL_SCOPES[tool.name].join(", ")})` : ""),
    }));
  if (catalogs.size >= 256) {
    const oldest = catalogs.keys().next();
    if (!oldest.done) catalogs.delete(oldest.value);
  }
  catalogs.set(key, tools);
  return tools;
}

export function serverInstructions(maxScriptWrites?: number): string {
  const inspect = maxScriptWrites === undefined ? "Start with pinar.key_scope to inspect this boundary."
    : "Run pinar.keyScope({}) inside pinar.execute to inspect this boundary.";
  const discover = maxScriptWrites === undefined
    ? "tools/list contains only tools allowed by the key's scopes and the URL's optional ?toolsets= selection."
    : `tools/list offers pinar.search and pinar.execute when the key has available APIs. Use pinar.search to discover APIs allowed by the key's scopes and the URL's optional ?toolsets= selection. pinar.execute runs reads and writes through pinar.<api>(args) within those permissions. Up to ${maxScriptWrites} write attempts per run. Writes take effect immediately and are not transactional. The result field writes counts write calls that completed successfully by the time the result is returned.`;
  const scriptErrors = maxScriptWrites === undefined ? "" : "\nA failed pinar.execute script returns a tool result with isError whose text is JSON {status,code,message,hostCalls,writes} instead of {code,key}: status is error, code names the failure (for example script_error, host_call_limit, write_limit or UNAUTHORIZED), message is bounded, hostCalls counts attempted host calls and writes counts the writes completed before the failure. A run that exceeds the protocol deadline returns isError with JSON {code,key} where code is TIMEOUT, without these counters, and writes already in flight may still complete.";
  return `Pinar organizes projects into collections, which hold sessions with screenshots (shots) and annotation pins. Pins have conversation comments. Batches group sessions; shares publish read access to resources.
An agent key belongs to one account and acts as its owner within the key's scopes. A resource-bound key can access only its resource and covered content. ${inspect}
${discover} Valid toolsets: core, projects, collections, batches, sessions, pins, comments, shares, preferences, api_keys, collaborators. Preferences never expose sensitiveQueryKeys. core is always included in a selection, subject to scopes. Omit toolsets for all permitted tools. Toolsets only narrow access.
The api_keys toolset creates children with scopes contained in the calling key, never api_keys:write, and expiry no later than the caller; the secret is shown once, and revoking the caller revokes its children. API key audit uses an opaque nextCursor (null at the end).
Inviting a collaborator sends email and is limited to 20 invitations per account per hour; only the invited person can accept.
Other paginated lists use limit and offset; follow each tool's bounds and advance offset to read subsequent pages.
Errors have three forms: tool results with isError, whose text is JSON {code,key}, except that a result over the response size limit returns a plain-text message; schema refusals containing text only; and HTTP 401 or 429 before any tool executes. A 429 includes Retry-After: wait before retrying.${scriptErrors}
After TIMEOUT on a write, read the affected record before repeating it: the write may still complete after the response.`;
}

export const SERVER_INSTRUCTIONS = serverInstructions();
