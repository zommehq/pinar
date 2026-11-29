// MCP -> AI SDK tool adapter for the assistant.
//
// buildAssistantToolSet turns the policy-approved MCP tools of a surface
// (assistantToolsFor) into AI SDK tools keyed by their LLM name
// (pinar_list_sessions, ...). Every execute first validates the arguments
// with validateArgs (invalid arguments never reach the host or the
// proposal sink), then:
// - a read calls the host with the original MCP name (pinar.list_sessions);
// - a write never calls the host: it hands the MCP name and the arguments
//   to the proposal sink, which stores and emits the proposal, and the
//   model only gets { status: "awaiting_confirmation", summary }.
// The assistant-only tools (extra-tools.ts) follow the policy order:
// pinar_move_sessions joins whenever writes are offered, on both surfaces,
// and pinar_ask whenever there is an emit to send its data-ask part.
// pinar_pins_search is a read: it joins when reads are offered and the
// runtime passed a pin search service, and its hits reach the model in the
// same capped, escaped <dados> block as the MCP reads. The search gets the
// turn's abort signal.

import { jsonSchema, tool, type ToolSet } from "ai";
import { buildCodeModeCatalog, catalogFromEntries, type CodeModeCatalog, type CodeModeCatalogEntry } from "../code-mode/catalog";
import { runPinarCode, type CodeModeErrorCode, type CodeModeHost, type CodeModeRunResult } from "../code-mode/executor";
import { createCodeModeWriteBuffer, type CodeModeWriteBuffer } from "../code-mode/write-buffer";
import { McpToolError, type McpToolDefinition } from "../mcp-protocol";
import {
  ASSISTANT_ASK_TOOL,
  ASSISTANT_DELETE_COLLECTIONS_TOOL,
  ASSISTANT_EXECUTE_TOOL,
  ASSISTANT_MOVE_SESSIONS_TOOL,
  ASSISTANT_PINS_SEARCH_LIMIT_DEFAULT,
  ASSISTANT_PINS_SEARCH_TOOL,
  assistantAskFrom,
  assistantExtraToolProblems,
} from "./extra-tools";
import type { PinSearchHit, PinSearchService } from "./retrieval/index";
import { assistantToolsFor, toLlmToolName, type AssistantSurface, type AssistantToolKind } from "./tool-policy";
import type { AssistantStreamEmit } from "./turn";
import { validateArgs, type ToolInputSchema } from "./validate";

export interface AssistantToolHost {
  callTool(mcpName: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface AssistantProposalSink {
  /** Validated args in; the proposal is stored and emitted by the sink. */
  propose(tool: string, args: Record<string, unknown>): Promise<
    | { status: "awaiting_confirmation"; summary: string }
    | { problems: string[]; status: "invalid_arguments" }
    | { message: string; status: "error" }
  >;
}

// Characters of data per tool result, measured on the escaped content
// between <dados> and </dados>.
export const ASSISTANT_TOOL_DATA_MAX = 20_000;

// Generic error message for tool failures. The original error (which may
// carry provider secrets or internals) never reaches the model.
const TOOL_FAILED_MESSAGE = "Tool failed";

// Escapes the data the model sees so third-party content cannot inject
// markup: & first, then < and >. The characters are escaped one by one
// into a budget: the content stops before it would cross `max`, so the
// escaped content never exceeds the cap and never ends in a torn entity
// (&amp;, &lt;, &gt;). `truncated` is true only when something of the
// original was left out.
function escapeCapped(text: string, max: number): { data: string; truncated: boolean } {
  let data = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const entity = character === "&" ? "&amp;" : character === "<" ? "&lt;" : character === ">" ? "&gt;" : character;
    if (data.length + entity.length > max) return { data, truncated: true };
    data += entity;
  }
  return { data, truncated: false };
}

function toolSchema(def: { inputSchema: McpToolDefinition["inputSchema"] }): ToolInputSchema {
  // The MCP definitions type the schema as a loose JSON object; these are
  // JSON Schema objects, so the ToolInputSchema view is safe at this
  // boundary (the validator only reads the declared keys).
  return def.inputSchema as unknown as ToolInputSchema;
}

const CODE_MODE_EXTRAS = new Map<string, McpToolDefinition>([
  ASSISTANT_ASK_TOOL,
  ASSISTANT_DELETE_COLLECTIONS_TOOL,
  ASSISTANT_EXECUTE_TOOL,
  ASSISTANT_MOVE_SESSIONS_TOOL,
  ASSISTANT_PINS_SEARCH_TOOL,
].map((definition) => [definition.name, definition]));

/**
 * The catalog a code-mode turn offers. It follows the turn's kinds and the
 * same surface as the direct tools; pins_search is absent when this runtime
 * has no search service.
 */
export function assistantCodeModeCatalog(input: {
  kinds: readonly AssistantToolKind[];
  pinSearch?: PinSearchService;
  surface: AssistantSurface;
}): CodeModeCatalog {
  const full = buildCodeModeCatalog({ kinds: input.kinds, surface: input.surface });
  if (input.pinSearch || !full.entries.some((entry) => entry.mcpName === ASSISTANT_PINS_SEARCH_TOOL.name)) return full;
  // Rebuild from the filtered entries: a search removed from the catalog
  // must take its signature and its JSDoc with it.
  return catalogFromEntries(full.entries.filter((entry) => entry.mcpName !== ASSISTANT_PINS_SEARCH_TOOL.name));
}

function codeModeArgsProblems(entry: CodeModeCatalogEntry, args: Record<string, unknown>): string[] {
  const extra = CODE_MODE_EXTRAS.get(entry.mcpName);
  if (extra && extra.name !== ASSISTANT_EXECUTE_TOOL.name) return assistantExtraToolProblems(extra, args);
  return validateArgs(entry.inputSchema as unknown as ToolInputSchema, args);
}

export type AssistantCodeExecutor = typeof runPinarCode;
export type AssistantCodeWriteBufferFactory = typeof createCodeModeWriteBuffer;

// The data block of a read result: the text escaped and capped.
function dataResult(text: string) {
  const { data, truncated } = escapeCapped(text, ASSISTANT_TOOL_DATA_MAX);
  return { data: `<dados>${data}</dados>`, status: "ok" as const, truncated };
}

const RESULT_TRUNCATED_MARKER = "[truncated]";

// The final content is HTML-escaped, so its budget is measured after the
// entities (&amp;, &lt;, &gt;) have grown.
function escapedLength(text: string): number {
  let length = text.length;
  for (const character of text) {
    if (character === "&") length += 4;
    else if (character === "<" || character === ">") length += 3;
  }
  return length;
}

function stringAt(value: unknown, path: string): string | undefined {
  let cursor: unknown = value;
  for (const key of path.split(".")) {
    if (cursor === null || typeof cursor !== "object") return undefined;
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return typeof cursor === "string" ? cursor : undefined;
}

// Fields the next step needs to identify the outcome and drive the branch
// it was given: the top-level status, the error's code, the proposal's
// status and id, and the writes-refused reason. They are reserved in the
// budget and never cut. Everything else is a variable text — result,
// summary, message, diagnostics — and may be cut to fit.
const CONTROL_FIELD_LEAVES = new Set(["status", "code", "id", "reason"]);

// The variable-text string paths of a payload: any string whose leaf is not
// a control field. Arrays and non-string values are walked, not cut; the
// truncation happens on whole strings.
function cuttableStringPaths(value: unknown, prefix: string, acc: string[]): void {
  if (typeof value === "string") {
    if (prefix !== "") {
      const leaf = prefix.slice(prefix.lastIndexOf(".") + 1);
      if (!CONTROL_FIELD_LEAVES.has(leaf)) acc.push(prefix);
    }
    return;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return;
  for (const [key, child] of Object.entries(value)) cuttableStringPaths(child, prefix ? `${prefix}.${key}` : key, acc);
}

// A shallow copy along one path: the payload's other state fields stay put.
function withStringAt(payload: Record<string, unknown>, path: string, replacement: string): Record<string, unknown> {
  const copy = { ...payload };
  const keys = path.split(".");
  let cursor: Record<string, unknown> = copy;
  for (const key of keys.slice(0, -1)) {
    const child = cursor[key];
    if (child === null || typeof child !== "object" || Array.isArray(child)) return copy;
    cursor[key] = { ...(child as Record<string, unknown>) };
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[keys.at(-1)!] = replacement;
  return copy;
}

/**
 * A code-mode envelope keeps its JSON structure inside <dados>: the result
 * (and any oversized state string) is shortened before serialization, with
 * the budget checked on the escaped JSON. The state fields are in the
 * skeleton while the result is fitted, so they always keep their space.
 */
function codeModeDataResult(payload: Record<string, unknown>) {
  const json = JSON.stringify(payload);
  if (escapedLength(json) <= ASSISTANT_TOOL_DATA_MAX) return dataResult(json);
  const result = typeof payload.result === "string" ? payload.result : (JSON.stringify(payload.result) ?? "");
  let working: Record<string, unknown> = { ...payload, result };
  const fits = (candidate: Record<string, unknown>) => escapedLength(JSON.stringify(candidate)) <= ASSISTANT_TOOL_DATA_MAX;
  const paths: string[] = [];
  cuttableStringPaths(working, "", paths);
  let truncated = false;
  for (const path of [...new Set(paths)]) {
    if (fits(working)) break;
    const original = stringAt(working, path);
    if (original === undefined) continue;
    const characters = Array.from(original);
    let low = 0;
    let high = characters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const candidate = characters.slice(0, middle).join("") + RESULT_TRUNCATED_MARKER;
      if (fits(withStringAt(working, path, candidate))) low = middle;
      else high = middle - 1;
    }
    const shortened = characters.slice(0, low).join("") + (low < characters.length ? RESULT_TRUNCATED_MARKER : "");
    if (shortened !== original) {
      working = withStringAt(working, path, shortened);
      truncated = true;
    }
  }
  if (!fits(working)) {
    // A pathological state cannot be fitted by shortening strings; keep a
    // valid envelope whose control fields still name the outcome, and drop
    // the variable texts that cannot fit. The minimal envelope goes through
    // the same capped escape, so it never exceeds the budget either.
    const minimal: Record<string, unknown> = { status: payload.status };
    if (typeof payload.result === "string") minimal.result = "";
    if (Array.isArray(payload.problems)) minimal.problems = payload.problems;
    for (const key of ["error", "proposal", "writesRefused"]) {
      const state = payload[key];
      if (state === null || typeof state !== "object" || Array.isArray(state)) continue;
      const kept: Record<string, unknown> = {};
      for (const [subKey, subValue] of Object.entries(state as Record<string, unknown>)) {
        if (typeof subValue === "string" && CONTROL_FIELD_LEAVES.has(subKey)) kept[subKey] = subValue;
      }
      if (key === "error" || key === "writesRefused") kept.message = TOOL_FAILED_MESSAGE;
      minimal[key] = kept;
    }
    return { ...dataResult(JSON.stringify(minimal)), truncated: true };
  }
  const bounded = dataResult(JSON.stringify(working));
  return { ...bounded, truncated: truncated || bounded.truncated };
}

// The two tool errors the assistant delivers: the schema refusal and the
// executor failure share one envelope — the same escaped, length-limited
// <dados> block as a normal result — so a diagnostic built from third-party
// content cannot inject markup. The caller throws it; the SDK carries the
// part as an error state and the trace renders it as failed.
function codeModeErrorEnvelope(payload: Record<string, unknown>): string {
  return codeModeDataResult(payload).data;
}

// One pinar_pins_search hit as the model sees it (contract §3.1): the pin
// number as `pin`, the session title as `session`, the score with two
// decimals and a null caption when there is none.
function pinSearchHitData(hit: PinSearchHit) {
  return {
    caption: hit.caption,
    comment: hit.comment,
    pin: hit.number,
    pinId: hit.pinId,
    score: Math.round(hit.score * 100) / 100,
    session: hit.sessionTitle,
    sessionId: hit.sessionId,
    url: hit.url,
  };
}

// A sink failure is reported generically, like a host failure: its
// message never reaches the model.
async function propose(sink: AssistantProposalSink, mcpName: string, args: Record<string, unknown>) {
  try {
    return await sink.propose(mcpName, args);
  } catch {
    return { message: TOOL_FAILED_MESSAGE, status: "error" as const };
  }
}

export interface AssistantToolSetInput {
  codeExecutor?: AssistantCodeExecutor; // test seam; the real executor is used by default
  codeMode?: boolean; // off keeps the direct catalog byte for byte
  emit?: AssistantStreamEmit; // required when "ask" is offered
  host: AssistantToolHost;
  kinds: readonly AssistantToolKind[];
  pinSearch?: PinSearchService; // pinar_pins_search, offered with "read"
  proposals?: AssistantProposalSink; // required when kinds includes "write"
  surface: AssistantSurface;
  writeBufferFactory?: AssistantCodeWriteBufferFactory; // test seam
}

export function buildAssistantToolSet(input: AssistantToolSetInput): ToolSet {
  const sink = input.proposals;
  if (input.kinds.includes("write") && !sink) {
    throw new Error("buildAssistantToolSet: write tools need a proposal sink");
  }
  if (input.codeMode) {
    return buildCodeModeToolSet(input, sink as AssistantProposalSink);
  }
  const tools: ToolSet = {};
  for (const def of assistantToolsFor(input.surface)) {
    if (!input.kinds.includes(def.policy.kind)) continue;
    const schema = toolSchema(def);
    if (def.policy.kind === "write") {
      tools[def.llmName] = tool({
        description: def.description,
        inputSchema: jsonSchema(schema),
        execute: async (args) => {
          const problems = validateArgs(schema, args);
          if (problems.length > 0) {
            return { problems, status: "invalid_arguments" };
          }
          return propose(sink as AssistantProposalSink, def.name, args as Record<string, unknown>);
        },
      });
      continue;
    }
    tools[def.llmName] = tool({
      description: def.description,
      inputSchema: jsonSchema(schema),
      execute: async (args) => {
        const problems = validateArgs(schema, args);
        if (problems.length > 0) {
          return { problems, status: "invalid_arguments" };
        }
        try {
          const result = await input.host.callTool(def.name, args as Record<string, unknown>);
          return dataResult(typeof result === "string" ? result : JSON.stringify(result));
        } catch (error) {
          // McpToolError carries a message meant to be surfaced; any other
          // error is reported generically so its message never leaks.
          if (error instanceof McpToolError) {
            return { message: error.message, status: "error" };
          }
          return { message: TOOL_FAILED_MESSAGE, status: "error" };
        }
      },
    });
  }
  const pinSearch = input.pinSearch;
  if (pinSearch && input.kinds.includes("read")) {
    const def = ASSISTANT_PINS_SEARCH_TOOL;
    tools[toLlmToolName(def.name)] = tool({
      description: def.description,
      inputSchema: jsonSchema(toolSchema(def)),
      execute: async (args, options) => {
        const problems = assistantExtraToolProblems(def, args);
        if (problems.length > 0) {
          return { problems, status: "invalid_arguments" };
        }
        const { limit, query } = args as { limit?: number; query: string };
        try {
          // The turn's signal: once the turn aborts, the search starts no new request.
          const signal = options?.abortSignal;
          // The answer's `semantic` says the ranking that ran was the
          // vector one (F5/S3c): the tool's result reports it, so the model
          // knows a textual ranking ran when the query's embedding failed
          // or there is no embedding endpoint — without the provider's body.
          const { hits, semantic } = await pinSearch.search({
            limit: limit ?? ASSISTANT_PINS_SEARCH_LIMIT_DEFAULT,
            query: query.trim(),
            ...(signal ? { signal } : {}),
          });
          return dataResult(JSON.stringify({ hits: hits.map(pinSearchHitData), semantic }));
        } catch {
          // The service error (endpoint, store) never reaches the model.
          return { message: TOOL_FAILED_MESSAGE, status: "error" };
        }
      },
    });
  }
  if (sink && input.kinds.includes("write")) for (const def of [ASSISTANT_MOVE_SESSIONS_TOOL, ASSISTANT_DELETE_COLLECTIONS_TOOL]) {
    tools[toLlmToolName(def.name)] = tool({
      description: def.description,
      inputSchema: jsonSchema(toolSchema(def)),
      execute: async (args) => {
        const problems = assistantExtraToolProblems(def, args);
        if (problems.length > 0) {
          return { problems, status: "invalid_arguments" };
        }
        return propose(sink, def.name, args as Record<string, unknown>);
      },
    });
  }
  const emit = input.emit;
  if (emit) {
    const def = ASSISTANT_ASK_TOOL;
    tools[toLlmToolName(def.name)] = tool({
      description: def.description,
      inputSchema: jsonSchema(toolSchema(def)),
      execute: async (args) => {
        const ask = assistantAskFrom(args);
        if (!ask) {
          return { problems: assistantExtraToolProblems(def, args), status: "invalid_arguments" };
        }
        emit({ data: ask, type: "data-ask" });
        return { status: "asked" };
      },
    });
  }
  return tools;
}

/**
 * With the switch on the model sees one tool for the script (plus ask).
 * Reads keep the turn's authority: pin search uses its runtime service, all
 * other reads use the turn's host. Writes only fill the buffer; the sink is
 * called once, after a successful run, with the buffer's single decision.
 */
function buildCodeModeToolSet(input: AssistantToolSetInput, sink: AssistantProposalSink): ToolSet {
  const tools: ToolSet = {};
  const def = ASSISTANT_EXECUTE_TOOL;
  tools[toLlmToolName(def.name)] = tool({
    description: def.description,
    inputSchema: jsonSchema(toolSchema(def)),
    execute: async (args, options) => {
      const problems = assistantExtraToolProblems(def, args);
      if (problems.length > 0) {
        throw new Error(codeModeErrorEnvelope({ problems, status: "invalid_arguments" }));
      }
      const { js } = args as { js: string };
      const catalog = assistantCodeModeCatalog({
        kinds: input.kinds,
        ...(input.pinSearch ? { pinSearch: input.pinSearch } : {}),
        surface: input.surface,
      });
      let run: CodeModeRunResult;
      let buffer: CodeModeWriteBuffer;
      try {
        buffer = (input.writeBufferFactory ?? createCodeModeWriteBuffer)({ catalog });
        const host: CodeModeHost = {
          async read(mcpName, readArgs, signal) {
            const entry = catalog.entries.find((candidate) => candidate.mcpName === mcpName && candidate.kind === "read");
            if (!entry || codeModeArgsProblems(entry, readArgs).length > 0) throw new Error(TOOL_FAILED_MESSAGE);
            if (mcpName === ASSISTANT_PINS_SEARCH_TOOL.name && input.pinSearch) {
              try {
                const { limit, query } = readArgs as { limit?: number; query: string };
                const { hits, semantic } = await input.pinSearch.search({
                  limit: limit ?? ASSISTANT_PINS_SEARCH_LIMIT_DEFAULT,
                  query: query.trim(),
                  ...(signal ? { signal } : {}),
                });
                return { hits: hits.map(pinSearchHitData), semantic };
              } catch {
                throw new Error(TOOL_FAILED_MESSAGE);
              }
            }
            try {
              return await input.host.callTool(mcpName, readArgs);
            } catch {
              // A host error (including McpToolError) never reaches the
              // script with its message or with the principal it carried.
              throw new Error(TOOL_FAILED_MESSAGE);
            }
          },
          write(mcpName, writeArgs) {
            // Only the catalog decides which names may be intents; the
            // buffer owns argument validation and the 500/501 limit.
            const entry = catalog.entries.find((candidate) => candidate.mcpName === mcpName && candidate.kind === "write");
            if (!entry) return { ok: false, problems: [`${mcpName} is not a write of this catalog`] };
            return buffer.add(mcpName, writeArgs);
          },
        };
        run = await (input.codeExecutor ?? runPinarCode)({
          abortSignal: options?.abortSignal,
          catalog,
          host,
          js,
        });
      } catch {
        // The real executor and buffer land in other slices; until then (and
        // on any unexpected throw) no write reaches the sink.
        throw new Error(codeModeErrorEnvelope({
          error: { code: "script_error" as CodeModeErrorCode, message: TOOL_FAILED_MESSAGE },
          status: "error",
        }));
      }
      if (run.status !== "ok") {
        throw new Error(codeModeErrorEnvelope({ error: { code: run.code, message: run.message }, status: "error" }));
      }
      const payload: Record<string, unknown> = { result: run.value, status: "ok" };
      const decision = buffer.finalize();
      if (decision.kind === "proposal") {
        payload.proposal = await propose(sink, decision.mcpName, decision.args);
      } else if (decision.kind === "refused") {
        payload.writesRefused = { message: decision.message, reason: decision.reason };
      }
      return codeModeDataResult(payload);
    },
  });
  const emit = input.emit;
  if (emit) {
    const ask = ASSISTANT_ASK_TOOL;
    tools[toLlmToolName(ask.name)] = tool({
      description: ask.description,
      inputSchema: jsonSchema(toolSchema(ask)),
      execute: async (askArgs) => {
        const parsed = assistantAskFrom(askArgs);
        if (!parsed) {
          return { problems: assistantExtraToolProblems(ask, askArgs), status: "invalid_arguments" };
        }
        emit({ data: parsed, type: "data-ask" });
        return { status: "asked" };
      },
    });
  }
  return tools;
}
