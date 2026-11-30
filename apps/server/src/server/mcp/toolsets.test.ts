import { expect, test } from "bun:test";
import { USER_SCOPES, scopesForLegacyPermission } from "../../lib/agent-scopes";
import { CODE_MODE_MAX_WRITES } from "../code-mode/executor";
import { codeModeMcpHandlers } from "../code-mode/mcp-surface";
import { McpToolError, type McpToolDefinition } from "../mcp-protocol";
import { CLOUD_MCP_TOOLS } from "../mcp-tools-cloud";
import { MCP_TOOLSETS, parseToolsets, SERVER_INSTRUCTIONS, serverInstructions, toolsForScopes } from "./toolsets";

// Baseline bytes for the classic (pre-code-mode) server instructions: sha256 of the string
// returned by serverInstructions() from `git show d789c99:apps/server/src/server/mcp/toolsets.ts`
// (the three module imports are types/data only used elsewhere; the function is pure string
// building). Computed once at d789c99 and cross-checked byte-identical at f0dcc4c.
const CLASSIC_BASELINE_SHA256 = "4f0ad7fb0843f17910147fa256b0c18936f2e7b9594833c19e3f1aa433413b46";

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The real script-failure payload keys: a failing script through the public code-mode surface
// throws the McpToolError whose JSON message is the isError text the client receives, built by
// the non-exported scriptError in code-mode/mcp-surface.ts. The executor is stubbed to return a
// classified failure; the payload itself is produced by the real builder.
async function failingScriptPayloadKeys(): Promise<string[]> {
  const catalogTool: McpToolDefinition = {
    description: "List pins.", inputSchema: { properties: {}, required: [], type: "object" }, name: "pinar.list_pins",
  };
  const surface = codeModeMcpHandlers({
    tools: [catalogTool],
    isRead: () => true,
    callTool: async () => ({}),
    surface: "cloud",
    run: async () => ({ code: "script_error", hostCalls: 1, message: "fixture failure", status: "error", writes: 0 }),
  });
  try {
    await surface.callTool("pinar.execute", { js: "await pinar.listPins({});" });
  } catch (error) {
    expect(error).toBeInstanceOf(McpToolError);
    return Object.keys(JSON.parse((error as Error).message) as Record<string, unknown>).sort();
  }
  throw new Error("the failing script must reach the client as a script failure");
}

test("server instructions describe structured tool errors and the response-size exception", () => {
  expect(SERVER_INSTRUCTIONS).toContain("tool results with isError, whose text is JSON {code,key}, except that a result over the response size limit returns a plain-text message");
  expect(SERVER_INSTRUCTIONS).not.toContain("writes may still return plain text");
});

test("code-mode instructions name the isError failure contract of pinar.execute", async () => {
  const codeMode = serverInstructions(CODE_MODE_MAX_WRITES);
  // Extract the documented object from the script-failure sentence and compare its key set with
  // the real failure payload's key set, so dropping a key from either side fails.
  const documented = codeMode.match(/A failed pinar\.execute script returns a tool result with isError whose text is JSON \{([^}]*)\}/);
  expect(documented).not.toBeNull();
  expect(documented![1].split(",").sort()).toEqual(await failingScriptPayloadKeys());
  expect(codeMode).toContain("isError");
  expect(codeMode).toContain("write_limit");
  expect(codeMode).toContain("host_call_limit");
  expect(codeMode).not.toContain("reports script errors in its result");
  expect(SERVER_INSTRUCTIONS).not.toContain("reports script errors in its result");
});

test("classic instructions keep the pre-code-mode text byte-identical", async () => {
  expect(await sha256(serverInstructions())).toBe(CLASSIC_BASELINE_SHA256);
  expect(await sha256(SERVER_INSTRUCTIONS)).toBe(CLASSIC_BASELINE_SHA256);
  expect(SERVER_INSTRUCTIONS).not.toContain("hostCalls");
  expect(SERVER_INSTRUCTIONS).not.toContain("status,code,message,hostCalls,writes");
  expect(SERVER_INSTRUCTIONS).not.toContain("pinar.execute");
});

test("parses strict, deduplicated selections with core always included", async () => {
  expect(parseToolsets(new URL("https://pinar.test/api/mcp"))).toBeNull();
  expect(parseToolsets(new URL("https://pinar.test/api/mcp?toolsets=pins,pins,projects"))).toEqual(["core", "pins", "projects"]);
  for (const query of ["toolsets=", "toolsets=Pins", "toolsets=nope", "toolsets=pins,", "toolsets=,pins", "toolsets=pins&toolsets=pins", "toolsets=%20pins", "toolsets=__proto__", "toolsets=constructor"]) {
    const result = parseToolsets(new URL(`https://pinar.test/api/mcp?${query}`));
    expect(result).toBeInstanceOf(Response);
    if (!(result instanceof Response)) throw new Error(query);
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ code: "VALIDATION", key: "errors.mcp.toolsetUnknown", toolsets: Object.keys(MCP_TOOLSETS) });
  }
});

test("scope and toolset filters intersect without mutating the assistant catalog", () => {
  const before = JSON.stringify(CLOUD_MCP_TOOLS);
  const scopes = scopesForLegacyPermission("read");
  const tools = toolsForScopes(scopes, ["core", "pins"]);
  expect(tools.map((tool) => tool.name)).toEqual(["pinar.key_scope", "pinar.list_pins", "pinar.get_pin"]);
  expect(tools[0].description).not.toContain("(scopes:");
  expect(tools[1].description).toEndWith(" (scopes: pins:read)");
  expect(toolsForScopes(["projects:read"], null).map((tool) => tool.name)).toEqual(["pinar.key_scope", "pinar.list_projects"]);
  expect(toolsForScopes(["projects:read", "collections:read", "sessions:read", "pins:read"], null).some((tool) => tool.name === "pinar.get_project_markdown")).toBe(true);
  const project = toolsForScopes(["projects:read", "collections:read", "sessions:read", "pins:read"], null).find((tool) => tool.name === "pinar.get_project_markdown");
  expect(project?.description).toEndWith(" (scopes: projects:read, collections:read, sessions:read, pins:read)");
  expect(JSON.stringify(CLOUD_MCP_TOOLS)).toBe(before);
});

test("memoizes canonical scope and toolset combinations and bounds FIFO retention", () => {
  const scopes = scopesForLegacyPermission("read");
  const selected = toolsForScopes(scopes, ["core", "pins"]);
  expect(toolsForScopes([...scopes].reverse(), ["pins", "core", "pins"])).toBe(selected);
  expect(toolsForScopes(scopes, null)).not.toBe(selected);
  // Nine independent scopes provide 512 valid combinations, more than the cap.
  const dimensions = scopesForLegacyPermission("manage").slice(0, 9);
  const oldest = toolsForScopes([], null);
  for (let bits = 1; bits < 512; bits++) {
    toolsForScopes(dimensions.filter((_, index) => (bits & (1 << index)) !== 0), null);
  }
  expect(toolsForScopes([], null)).not.toBe(oldest);
});

test("preferences and shares intersect their account-only scopes independently", () => {
  expect(parseToolsets(new URL("https://pinar.test/api/mcp?toolsets=preferences,shares")))
    .toEqual(["core", "preferences", "shares"]);
  expect(toolsForScopes(["shares:read"], ["shares"]).map((tool) => tool.name)).toEqual(["pinar.list_shares"]);
  expect(toolsForScopes(["preferences:read"], ["preferences"]).map((tool) => tool.name)).toEqual(["pinar.get_preferences"]);
  expect(toolsForScopes(["preferences:write"], ["preferences"]).map((tool) => tool.name)).toEqual(["pinar.update_preferences"]);
  expect(toolsForScopes(["shares:read"], ["preferences"])).toEqual([]);
  expect(SERVER_INSTRUCTIONS).toContain("Preferences never expose sensitiveQueryKeys");
});

test("API key toolset intersects scopes and is never granted to human actors", () => {
  expect(parseToolsets(new URL("https://pinar.test/api/mcp?toolsets=api_keys"))).toEqual(["api_keys", "core"]);
  expect(toolsForScopes(["api_keys:read"], ["core", "api_keys"]).map((tool) => tool.name))
    .toEqual(["pinar.key_scope", "pinar.list_api_keys", "pinar.list_api_key_audit"]);
  expect(toolsForScopes(["api_keys:write"], ["core", "api_keys"]).map((tool) => tool.name))
    .toEqual(["pinar.key_scope", "pinar.create_api_key", "pinar.revoke_api_key"]);
  expect(toolsForScopes(USER_SCOPES, null).some((tool) => MCP_TOOLSETS.api_keys.includes(tool.name))).toBe(false);
  const assigned = Object.values(MCP_TOOLSETS).flat();
  expect(new Set(assigned).size).toBe(assigned.length);
  expect([...assigned].sort()).toEqual(CLOUD_MCP_TOOLS.map((tool) => tool.name).sort());
  expect(SERVER_INSTRUCTIONS).toContain("never api_keys:write");
  expect(SERVER_INSTRUCTIONS).toContain("secret is shown once");
});

test("collaborators toolset intersects explicit scopes and excludes invitation acceptance", () => {
  expect(parseToolsets(new URL("https://pinar.test/api/mcp?toolsets=collaborators"))).toEqual(["collaborators", "core"]);
  expect(toolsForScopes(["collaborators:read"], ["collaborators", "core"]).map((tool) => tool.name))
    .toEqual(["pinar.key_scope", "pinar.list_collaborators"]);
  expect(toolsForScopes(["collaborators:write"], ["collaborators", "core"]).map((tool) => tool.name))
    .toEqual(["pinar.key_scope", "pinar.invite_collaborator", "pinar.revoke_collaborator"]);
  expect(CLOUD_MCP_TOOLS.some((tool) => tool.name === "pinar.accept_collection_invitation")).toBe(false);
});
