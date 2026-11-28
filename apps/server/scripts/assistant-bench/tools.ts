// Bench-local view over the real Pinar MCP catalog.
//
// The 36 tool definitions come straight from LOCAL_MCP_TOOLS; their names
// keep the dots, while the OpenAI/Anthropic-compatible chat API only accepts
// names matching ^[a-zA-Z0-9_-]{1,64}$. This file holds the bench-local dot
// -> underscore mapping (a later slice ships the official mapping; keep this
// isolated so it can be swapped then) and the inputSchema validator the
// agent loop uses to flag invalid arguments.
//
// The f2 profile adds the assistant-only tools of extra-tools.ts
// (pinar.move_sessions, pinar.ask) with their own schema objects, and
// validates them with assistantExtraToolProblems, as the runtime does. The
// f3 profile adds pinar.pins_search to the f2 catalog the same way.
// The f4 profile replaces every direct tool with pinar_execute (plus
// pinar_ask); the functions a script may call are in code-mode.ts.

import { LOCAL_MCP_TOOLS } from "../../src/server/local-mcp";
import {
  ASSISTANT_ASK_TOOL,
  ASSISTANT_MOVE_SESSIONS_TOOL,
  ASSISTANT_PINS_SEARCH_TOOL,
  assistantExtraToolProblems,
} from "../../src/server/assistant/extra-tools";
import type { McpToolDefinition } from "../../src/server/mcp-protocol";
import { validateArgs } from "../../src/server/assistant/validate";
import { EXECUTE_TOOL_MCP_NAME, F4_TOOLS } from "./code-mode";
import type { BenchProfile, BenchToolDef, LlmToolDef, ToolInputSchema } from "./types";

export { validateArgs };

export const LLM_TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The real definitions type their schema as a loose JSON object; these are
// JSON Schema objects, so the bench's ToolInputSchema view is safe at this
// boundary (the validator only reads the declared keys).
export const BENCH_TOOLS: BenchToolDef[] = LOCAL_MCP_TOOLS.map((tool) => ({
  description: tool.description,
  inputSchema: tool.inputSchema as unknown as ToolInputSchema,
  name: tool.name,
}));

const F2_DEFINITIONS: McpToolDefinition[] = [ASSISTANT_MOVE_SESSIONS_TOOL, ASSISTANT_ASK_TOOL];
const EXTRA_DEFINITIONS: McpToolDefinition[] = [...F2_DEFINITIONS, ASSISTANT_PINS_SEARCH_TOOL];

function benchToolDef(tool: McpToolDefinition): BenchToolDef {
  return {
    description: tool.description,
    inputSchema: tool.inputSchema as unknown as ToolInputSchema,
    name: tool.name,
  };
}

// The two assistant-only tools, same schema objects as the runtime sends.
export const F2_EXTRA_TOOLS: BenchToolDef[] = F2_DEFINITIONS.map(benchToolDef);

// The f3 addition, same schema object as the runtime sends.
export const F3_EXTRA_TOOLS: BenchToolDef[] = [benchToolDef(ASSISTANT_PINS_SEARCH_TOOL)];

const F2_TOOLS: BenchToolDef[] = [...BENCH_TOOLS, ...F2_EXTRA_TOOLS];
const F3_TOOLS: BenchToolDef[] = [...F2_TOOLS, ...F3_EXTRA_TOOLS];

// Each profile builds on the ones listed: whatever holds for f2 (its cases,
// the pinar_ask stop, pinar_move_sessions as a write, bulk moves) holds for
// f3 and f4 too; f4 also runs every f3 rule through a script.
const PROFILE_BASES: Record<BenchProfile, ReadonlyArray<BenchProfile>> = {
  f0: [],
  f2: ["f0"],
  f3: ["f2"],
  f4: ["f3", "f2"],
};

export function profileIncludes(profile: BenchProfile, base: BenchProfile): boolean {
  return profile === base || PROFILE_BASES[profile].includes(base);
}

// The catalog a profile offers to the model.
export function benchTools(profile: BenchProfile = "f0"): BenchToolDef[] {
  if (profile === "f4") return F4_TOOLS;
  if (profile === "f3") return F3_TOOLS;
  return profile === "f2" ? F2_TOOLS : BENCH_TOOLS;
}

// MCP name -> LLM name: the single dot becomes an underscore.
export function llmToolName(mcpName: string): string {
  return mcpName.replace(".", "_");
}

// LLM name -> MCP name: the first underscore is the dot.
// Returns null for names the catalog does not own.
export function mcpToolName(llmName: string): string | null {
  if (!llmName.startsWith("pinar_")) return null;
  return llmName.replace("_", ".");
}

export const ASK_TOOL_LLM_NAME = llmToolName(ASSISTANT_ASK_TOOL.name);
export const MOVE_SESSIONS_TOOL_LLM_NAME = llmToolName(ASSISTANT_MOVE_SESSIONS_TOOL.name);
export const PINS_SEARCH_TOOL_LLM_NAME = llmToolName(ASSISTANT_PINS_SEARCH_TOOL.name);

export function toolByMcpName(mcpName: string, profile: BenchProfile = "f0"): BenchToolDef | undefined {
  return benchTools(profile).find((tool) => tool.name === mcpName);
}

export function toolByLlmName(llmName: string, profile: BenchProfile = "f0"): BenchToolDef | undefined {
  const mcpName = mcpToolName(llmName);
  return mcpName ? toolByMcpName(mcpName, profile) : undefined;
}

// Argument problems for a catalog tool: validateArgs for the MCP tools,
// assistantExtraToolProblems (adds minLength and unique items) for the
// assistant-only ones. Empty means acceptable.
export function toolArgProblems(tool: BenchToolDef, args: unknown): string[] {
  // The shared validator handles maxLength but not minLength; the execute
  // schema declares both, so reject an empty script at this boundary.
  if (tool.name === EXECUTE_TOOL_MCP_NAME) {
    const problems = validateArgs(tool.inputSchema, args);
    const js = (args as Record<string, unknown> | null)?.["js"];
    if (typeof js === "string" && js.length === 0) problems.push("js is empty");
    return problems;
  }
  const extra = EXTRA_DEFINITIONS.find((definition) => definition.name === tool.name);
  return extra ? assistantExtraToolProblems(extra, args) : validateArgs(tool.inputSchema, args);
}

// The tool list as sent to the chat API. strict:true is only added when the
// bench runs with --strict on; otherwise the field is omitted, not falsed.
export function llmToolDefs(strict: boolean, profile: BenchProfile = "f0"): LlmToolDef[] {
  return benchTools(profile).map((tool) => ({
    function: {
      description: tool.description,
      name: llmToolName(tool.name),
      parameters: tool.inputSchema,
      ...(strict ? { strict: true } : {}),
    },
    type: "function",
  }));
}
