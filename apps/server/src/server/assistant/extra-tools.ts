// Tools only the assistant has, in the McpToolDefinition shape but outside
// the MCP catalog (the MCP lists do not change). buildAssistantToolSet adds
// them under their LLM names, pinar_move_sessions, pinar_ask and
// pinar_pins_search. Behavior rules live in the system prompt, not in these
// descriptions.
//
// validateArgs covers types, enum, string length bounds, minimum/maximum,
// item bounds and properties declared on the schema itself;
// assistantExtraToolProblems adds the constraints it does not read (unique
// items and a query that is empty once trimmed).

import { normalizeAssistantAsk, type AssistantAsk } from "../../components/assistant/assistant-client";
import type { McpToolDefinition } from "../mcp-protocol";
import { ASSISTANT_BULK_MAX } from "./proposals";
import { validateArgs, type ToolInputSchema } from "./validate";

export const ASSISTANT_ASK_QUESTION_MAX = 300;
export const ASSISTANT_ASK_QUESTIONS_MAX = 5;
export const ASSISTANT_ASK_OPTIONS_MIN = 2;
export const ASSISTANT_ASK_OPTIONS_MAX = 6;
export const ASSISTANT_ASK_OPTION_MAX = 80;
export const ASSISTANT_ASK_DESCRIPTION_MAX = 160;
/** PINAR_ASSISTANT_CODE_MODE: only the exact value "on" enables code mode. */
export function assistantCodeModeEnabled(value: string | undefined): boolean {
  return value === "on";
}

export const ASSISTANT_EXECUTE_JS_MIN = 1;
export const ASSISTANT_EXECUTE_JS_MAX = 20_000;
export const ASSISTANT_PINS_SEARCH_QUERY_MAX = 500;
export const ASSISTANT_PINS_SEARCH_LIMIT_DEFAULT = 20;
// Same value as PIN_SEARCH_MAX_LIMIT (retrieval/index.ts), kept here because
// importing the retrieval modules would close an import cycle through
// turn.ts (vision.ts reads ASSISTANT_TURN_TIMEOUT_MS at load time).
export const ASSISTANT_PINS_SEARCH_LIMIT_MAX = 50;

// Kept as standalone constants so the JSON Schema keys McpToolDefinition
// does not declare (additionalProperties, minLength, uniqueItems) reach the
// model unchanged.
const moveSessionsSchema = {
  additionalProperties: false,
  properties: {
    collectionId: { type: "string" },
    sessionIds: { items: { type: "string" }, maxItems: ASSISTANT_BULK_MAX, minItems: 1, type: "array", uniqueItems: true },
  },
  required: ["collectionId", "sessionIds"],
  type: "object" as const,
};

const deleteCollectionsSchema = {
  additionalProperties: false,
  properties: { collectionIds: { items: { type: "string" }, maxItems: ASSISTANT_BULK_MAX, minItems: 1, type: "array", uniqueItems: true } },
  required: ["collectionIds"],
  type: "object" as const,
};
export const ASSISTANT_DELETE_COLLECTIONS_TOOL: McpToolDefinition = {
  description: "Delete several independent collections; their sessions move to Inbox.",
  inputSchema: deleteCollectionsSchema,
  name: "pinar.delete_collections",
};

const askSchema = {
  additionalProperties: false,
  properties: {
    questions: {
      items: {
        additionalProperties: false,
        properties: {
          multiSelect: { type: "boolean" },
          options: {
            items: {
              additionalProperties: false,
              properties: {
                description: { maxLength: ASSISTANT_ASK_DESCRIPTION_MAX, minLength: 1, type: "string" },
                label: { maxLength: ASSISTANT_ASK_OPTION_MAX, minLength: 1, type: "string" },
                recommended: { type: "boolean" },
              },
              required: ["label"],
              type: "object",
            },
            maxItems: ASSISTANT_ASK_OPTIONS_MAX,
            minItems: ASSISTANT_ASK_OPTIONS_MIN,
            type: "array",
          },
          question: { maxLength: ASSISTANT_ASK_QUESTION_MAX, minLength: 1, type: "string" },
        },
        required: ["question", "options"],
        type: "object",
      },
      maxItems: ASSISTANT_ASK_QUESTIONS_MAX,
      minItems: 1,
      type: "array",
    },
  },
  required: ["questions"],
  type: "object" as const,
};

const pinsSearchSchema = {
  additionalProperties: false,
  properties: {
    limit: { maximum: ASSISTANT_PINS_SEARCH_LIMIT_MAX, minimum: 1, type: "integer" },
    query: { maxLength: ASSISTANT_PINS_SEARCH_QUERY_MAX, minLength: 1, type: "string" },
  },
  required: ["query"],
  type: "object" as const,
};

export const ASSISTANT_MOVE_SESSIONS_TOOL: McpToolDefinition = {
  description: "Move several sessions to one collection.",
  inputSchema: moveSessionsSchema,
  name: "pinar.move_sessions",
};

export const ASSISTANT_ASK_TOOL: McpToolDefinition = {
  description: "Show a choice card: up to 5 questions of 2 to 6 options, plus free text.",
  inputSchema: askSchema,
  name: "pinar.ask",
};

export const ASSISTANT_PINS_SEARCH_TOOL: McpToolDefinition = {
  description: "Search pins by meaning: comments, page, element and screenshot content.",
  inputSchema: pinsSearchSchema,
  name: "pinar.pins_search",
};

const executeSchema = {
  additionalProperties: false,
  properties: { js: { maxLength: ASSISTANT_EXECUTE_JS_MAX, minLength: ASSISTANT_EXECUTE_JS_MIN, type: "string" } },
  required: ["js"],
  type: "object" as const,
};

export const ASSISTANT_EXECUTE_TOOL: McpToolDefinition = {
  description: "Run one JavaScript script that calls Pinar tools and returns its result.",
  inputSchema: executeSchema,
  name: "pinar.execute",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Problems with the arguments of an extra tool; empty means acceptable. */
export function assistantExtraToolProblems(definition: McpToolDefinition, args: unknown): string[] {
  const problems = validateArgs(definition.inputSchema as unknown as ToolInputSchema, args);
  if (problems.length > 0 || !isRecord(args)) return problems;
  if (definition.name === ASSISTANT_MOVE_SESSIONS_TOOL.name || definition.name === ASSISTANT_DELETE_COLLECTIONS_TOOL.name) {
    const key = definition.name === ASSISTANT_MOVE_SESSIONS_TOOL.name ? "sessionIds" : "collectionIds";
    const ids = args[key] as string[];
    if (ids.some((id) => !id.trim() || id !== id.trim())) problems.push(`${key} has invalid ids`);
    if (new Set(ids).size !== ids.length) problems.push(`${key} has repeated items`);
  }
  if (definition.name === ASSISTANT_ASK_TOOL.name && Array.isArray(args.questions)) {
    (args.questions as unknown[]).forEach((entry, index) => {
      if (!isRecord(entry) || !Array.isArray(entry.options)) return;
      const labels = entry.options.filter((option) => isRecord(option) && typeof option.label === "string").map((option) => (option as { label: string }).label);
      if (new Set(labels).size !== labels.length) problems.push(`questions[${index}] has repeated labels`);
      const recommended = entry.options.filter((option) => isRecord(option) && option.recommended === true).length;
      if (recommended > 1) problems.push(`questions[${index}] has more than one recommended option`);
    });
  }
  if (definition.name === ASSISTANT_PINS_SEARCH_TOOL.name) {
    if ((args.query as string).trim().length === 0) problems.push("query is empty");
  }
  if (definition.name === ASSISTANT_EXECUTE_TOOL.name && (args.js as string).length === 0) {
    problems.push("js is empty");
  }
  return problems;
}

/** The v2 questions of a pinar.ask call, or null when its arguments are invalid. */
export function assistantAskFrom(args: unknown): AssistantAsk | null {
  if (assistantExtraToolProblems(ASSISTANT_ASK_TOOL, args).length > 0 || !isRecord(args)) return null;
  // The shared normalizer is the single owner of the v2 shape; the checks
  // above add the constraints a JSON Schema cannot express.
  return normalizeAssistantAsk(args);
}

/**
 * The exact whole-row repair of a card a model echoed as text before the
 * structural replay. Nothing is written as a marker any more: this reads
 * only a stored row that is, once trimmed, exactly the old marker header
 * followed by one JSON array and the closing bracket. Any prose around it,
 * a different header, invalid JSON or an off-schema card is left as text.
 */
const ASK_MARKER_HEADER = "[choice card shown with pinar_ask, free text and skip available: ";

export function assistantAskFromMarkerRow(text: string): AssistantAsk | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(ASK_MARKER_HEADER) || !trimmed.endsWith("]")) return null;
  const body = trimmed.slice(ASK_MARKER_HEADER.length, -1);
  if (body !== body.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  // The marker's option labels were plain strings; the tool input needs
  // objects. Labels containing a separator stay intact because JSON keeps
  // the boundaries (a collection named "Design | Pesquisa").
  const questions = parsed.map((entry) => {
    if (!isRecord(entry) || !Array.isArray(entry.options)) return entry;
    return {
      ...entry,
      options: entry.options.map((option) => typeof option === "string" ? { label: option } : option),
    };
  });
  return assistantAskFrom({ questions });
}
