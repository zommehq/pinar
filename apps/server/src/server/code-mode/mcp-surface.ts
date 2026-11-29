// Code mode over the external MCP surfaces (PIN-106, slice 6).
//
// Both external surfaces run their allowed catalogs through search and execute.

import { McpToolError, type McpProtocolHandlers, type McpToolDefinition } from "../mcp-protocol";
import { catalogFromEntries, catalogFromTools, type CodeModeSurface } from "./catalog";
import { outputTypeFor } from "./output-types";
import { CODE_MODE_MAX_WRITES, runPinarCode, type CodeModeHost, type CodeModeRunResult } from "./executor";

const SEARCH_NAME = "pinar.search";
const EXECUTE_NAME = "pinar.execute";
const MAX_QUERY_LENGTH = 200;
const MAX_SCRIPT_LENGTH = 20_000;

function toolSchema(inputSchema: Record<string, unknown>): McpToolDefinition["inputSchema"] {
  return { additionalProperties: false, ...inputSchema } as unknown as McpToolDefinition["inputSchema"];
}

const SEARCH_TOOL: McpToolDefinition = {
  description: "Find the read-only Pinar APIs available to this caller; writes are separate tools.",
  inputSchema: toolSchema({
    properties: { query: { description: "Optional case-insensitive name or description filter.", maxLength: MAX_QUERY_LENGTH, type: "string" } },
    type: "object",
  }),
  name: SEARCH_NAME,
};

const EXECUTE_TOOL: McpToolDefinition = {
  description: "Run a JavaScript function that only reads through pinar.<api>(args); writes are separate tools.",
  inputSchema: toolSchema({
    properties: { js: { description: "Async function body calling pinar.<api>(args) for reads only.", maxLength: MAX_SCRIPT_LENGTH, minLength: 1, type: "string" } },
    required: ["js"],
    type: "object",
  }),
  name: EXECUTE_NAME,
};

const CLOUD_SEARCH_TOOL: McpToolDefinition = {
  ...SEARCH_TOOL,
  description: "Find the Pinar read and write APIs available within this key's permissions and toolset selection.",
};

const CLOUD_EXECUTE_TOOL: McpToolDefinition = {
  ...EXECUTE_TOOL,
  description: `Run JavaScript reads and writes through pinar.<api>(args) within the key's permissions. Up to ${CODE_MODE_MAX_WRITES} write attempts per run. Writes take effect immediately and are not transactional. The result field writes counts write calls that completed successfully by the time the result is returned.`,
  inputSchema: toolSchema({
    properties: { js: { description: "Async function body calling pinar.<api>(args) for reads and writes.", maxLength: MAX_SCRIPT_LENGTH, minLength: 1, type: "string" } },
    required: ["js"],
    type: "object",
  }),
};

const LOCAL_SEARCH_TOOL: McpToolDefinition = {
  ...SEARCH_TOOL,
  description: "Find the Pinar read and write APIs available on this computer without login.",
};

const LOCAL_EXECUTE_TOOL: McpToolDefinition = {
  ...CLOUD_EXECUTE_TOOL,
  description: `Run reads and writes on this computer without login through pinar.<api>(args). Up to ${CODE_MODE_MAX_WRITES} write attempts per run. Writes take effect immediately and are not transactional. The result field writes counts completed writes. Agent authorship via agentName, where accepted, is informational.`,
};

function unknownTool(): McpToolError {
  return new McpToolError("Unknown tool", { code: "NOT_FOUND", key: "errors.mcp.unknownTool" });
}

// A script failure is a failure of the call, not a successful result: it
// throws with the executor's bounded diagnostic, so the protocol renders an
// isError result and the audit records the failure. The content carries
// every field the normal error value carried — status, code, message,
// hostCalls and writes (when the surface runs with a write budget) — so an
// agent can still see which writes landed before the failure. Only the
// message is bounded (the executor slices it); the counters and codes are
// never cut.
function scriptError(result: Extract<CodeModeRunResult, { status: "error" }>): McpToolError {
  const content: Record<string, unknown> = { code: result.code, hostCalls: result.hostCalls, message: result.message, status: "error" };
  if (result.writes !== undefined) content.writes = result.writes;
  return new McpToolError(JSON.stringify(content));
}

// The MCP protocol caches its server by the identity of the tools array.
// Keep one array per caller catalog so a session survives the next request.
const toolLists = new WeakMap<McpToolDefinition[], McpToolDefinition[]>();
const localToolLists = new WeakMap<McpToolDefinition[], McpToolDefinition[]>();
const cloudToolLists = new WeakMap<McpToolDefinition[], McpToolDefinition[]>();

export function codeModeMcpHandlers(input: {
  tools: McpToolDefinition[];
  isRead(name: string): boolean;
  // Reads that remain callable by name while also joining the script catalog.
  directReads?: readonly string[];
  callTool: McpProtocolHandlers["callTool"];
  // Calls made by a script; defaults to callTool. A separate callback lets
  // the caller attribute script calls (for example in its request log)
  // without touching direct calls of the same tool.
  scriptCallTool?: McpProtocolHandlers["callTool"];
  // External surfaces include script writes and publish typed read outputs.
  // Without a surface, scripts are read-only and return types are unknown.
  surface?: CodeModeSurface;
  run?: typeof runPinarCode;
}): Pick<McpProtocolHandlers, "tools" | "callTool"> {
  const directReads = new Set(input.directReads ?? []);
  const surface = input.surface;
  const scriptWrites = surface !== undefined;
  const entries = input.tools.map((definition) => ({
    definition, kind: input.isRead(definition.name) ? "read" as const : "write" as const,
  }));
  const scriptEntries = scriptWrites ? entries : entries.filter(({ kind }) => kind === "read");
  const offersScripts = scriptEntries.some(({ definition }) => scriptWrites || !directReads.has(definition.name));
  const directTools = scriptWrites ? [] : entries.filter(({ definition, kind }) => kind === "write" || directReads.has(definition.name))
    .map(({ definition }) => definition);
  const untyped = catalogFromTools(scriptEntries);
  const catalog = surface === undefined
    ? untyped
    : catalogFromEntries(untyped.entries.map((entry) => ({ ...entry, outputType: outputTypeFor(entry.mcpName, surface) })));
  const run = input.run ?? runPinarCode;
  const scriptCallTool = input.scriptCallTool ?? input.callTool;
  const lists = surface === "cloud" ? cloudToolLists : surface === "local" ? localToolLists : toolLists;
  const scriptTools = surface === "cloud" ? [CLOUD_SEARCH_TOOL, CLOUD_EXECUTE_TOOL]
    : surface === "local" ? [LOCAL_SEARCH_TOOL, LOCAL_EXECUTE_TOOL]
    : [SEARCH_TOOL, EXECUTE_TOOL];

  let tools = lists.get(input.tools);
  if (tools === undefined) {
    tools = offersScripts ? [...scriptTools, ...directTools] : directTools;
    lists.set(input.tools, tools);
  }

  return {
    tools,
    async callTool(name, args, deadlineSignal) {
      if (name === SEARCH_NAME) {
        if (!offersScripts) throw unknownTool();
        const query = args.query;
        if (query !== undefined && (typeof query !== "string" || query.length > MAX_QUERY_LENGTH)) {
          throw new McpToolError(`query must be a string of at most ${MAX_QUERY_LENGTH} characters`);
        }
        const needle = typeof query === "string" ? query.toLowerCase() : "";
        const found = catalog.entries.filter((entry) => [entry.mcpName, entry.scriptName, entry.description]
          .some((value) => value.toLowerCase().includes(needle)));
        return {
          declarations: catalogFromEntries(found).declarations,
          tools: found.map((entry) => ({ description: entry.description, name: entry.mcpName, scriptName: entry.scriptName })),
        };
      }

      if (name === EXECUTE_NAME) {
        if (!offersScripts) throw unknownTool();
        const js = args.js;
        if (typeof js !== "string" || js.length < 1 || js.length > MAX_SCRIPT_LENGTH) {
          throw new McpToolError(`js must be a string of 1 to ${MAX_SCRIPT_LENGTH} characters`);
        }
        const host: CodeModeHost = {
          read: (mcpName, callArgs, signal) => {
            if (!catalog.entries.some((entry) => entry.kind === "read" && entry.mcpName === mcpName)) throw unknownTool();
            return scriptWrites ? scriptCallTool(mcpName, callArgs, signal) : scriptCallTool(mcpName, callArgs);
          },
        };
        if (scriptWrites) {
          host.write = async (mcpName, callArgs, signal) => {
            if (!catalog.entries.some((entry) => entry.kind === "write" && entry.mcpName === mcpName)) throw unknownTool();
            return { ok: true, value: await scriptCallTool(mcpName, callArgs, signal) };
          };
          const result = await run({ js, catalog, host, abortSignal: deadlineSignal, limits: { maxWrites: CODE_MODE_MAX_WRITES } });
          if (result.status !== "ok") throw scriptError(result);
          return result;
        }
        const result = await run({ js, catalog, host });
        if (result.status !== "ok") throw scriptError(result);
        return result;
      }

      if (!directTools.some((tool) => tool.name === name)) throw unknownTool();
      return input.callTool(name, args);
    },
  };
}
