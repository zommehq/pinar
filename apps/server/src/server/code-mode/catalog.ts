import type { McpToolDefinition } from "../mcp-protocol";
import { ASSISTANT_DELETE_COLLECTIONS_TOOL, ASSISTANT_MOVE_SESSIONS_TOOL, ASSISTANT_PINS_SEARCH_TOOL } from "../assistant/extra-tools";
import { assistantToolsFor } from "../assistant/tool-policy";
import { outputTypeDeclarations, outputTypeFor } from "./output-types";

export type CodeModeSurface = "local" | "cloud";
export interface CodeModeCatalogEntry {
  scriptName: string;
  mcpName: string;
  kind: "read" | "write";
  description: string;
  inputSchema: McpToolDefinition["inputSchema"];
  outputType: string;
}
export interface CodeModeCatalog { entries: CodeModeCatalogEntry[]; declarations: string }

export function scriptNameFor(mcpName: string): string {
  if (!/^pinar\.[a-z][a-z0-9_]*$/.test(mcpName)) throw new Error(`Invalid MCP name: ${mcpName}`);
  return mcpName.slice(6).replace(/_([a-z0-9])/g, (_, character: string) => character.toUpperCase());
}

function schemaType(schema: unknown): string {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return "unknown";
  const value = schema as Record<string, unknown>;
  if (Array.isArray(value.enum) && value.enum.length > 0 && value.enum.every((item: unknown) => item === null || ["string", "number", "boolean"].includes(typeof item))) {
    return value.enum.map((item: unknown) => JSON.stringify(item)).join(" | ");
  }
  switch (value.type) {
    case "string": return "string";
    case "integer": case "number": return "number";
    case "boolean": return "boolean";
    case "array": return `Array<${schemaType(value.items)}>`;
    case "object": {
      if (typeof value.properties !== "object" || value.properties === null || Array.isArray(value.properties)) return "unknown";
      const required = Array.isArray(value.required) ? value.required : [];
      return `{ ${Object.entries(value.properties).map(([key, property]) => `${JSON.stringify(key)}${required.includes(key) ? "" : "?"}: ${schemaType(property)};`).join(" ")} }`;
    }
    default: return "unknown";
  }
}

function declarationsFor(entries: CodeModeCatalogEntry[]): string {
  const methods = entries.map((entry) => `  /** ${entry.description.replace(/\*\//g, "*\\/").replace(/\r?\n/g, "\n   * ")} */\n  ${JSON.stringify(entry.scriptName)}(args: ${schemaType(entry.inputSchema)}): Promise<${entry.outputType}>;`).join("\n");
  return `${outputTypeDeclarations}\ndeclare const pinar: {\n${methods}\n};`;
}

/**
 * A catalog from entries that already carry their output types, for callers
 * that narrow a built catalog (for example the assistant without a search
 * service): the declarations keep each entry's typed return.
 */
export function catalogFromEntries(entries: CodeModeCatalogEntry[]): CodeModeCatalog {
  return { entries, declarations: declarationsFor(entries) };
}

export function buildCodeModeCatalog(input: { surface: CodeModeSurface; kinds: ReadonlyArray<"read" | "write"> }): CodeModeCatalog {
  const tools: Array<{ definition: McpToolDefinition; kind: "read" | "write" }> = assistantToolsFor(input.surface).filter((tool) => input.kinds.includes(tool.policy.kind)).map((tool) => ({ definition: tool, kind: tool.policy.kind }));
  if (input.kinds.includes("read")) tools.push({ definition: ASSISTANT_PINS_SEARCH_TOOL, kind: "read" });
  if (input.kinds.includes("write")) {
    tools.push({ definition: ASSISTANT_MOVE_SESSIONS_TOOL, kind: "write" }, { definition: ASSISTANT_DELETE_COLLECTIONS_TOOL, kind: "write" });
  }
  const catalog = catalogFromTools(tools);
  const entries = catalog.entries.map((entry) => ({ ...entry, outputType: outputTypeFor(entry.mcpName, input.surface) }));
  return { entries, declarations: declarationsFor(entries) };
}

/** Test seam for checking synthetic schema and name collisions. */
export function catalogFromTools(tools: Array<{ definition: McpToolDefinition; kind: "read" | "write" }>): CodeModeCatalog {
  const names = new Map<string, string>();
  const entries: CodeModeCatalogEntry[] = tools.map(({ definition, kind }) => {
    const scriptName = scriptNameFor(definition.name);
    const existing = names.get(scriptName);
    if (existing !== undefined && existing !== definition.name) throw new Error(`Script name collision: ${existing} and ${definition.name}`);
    names.set(scriptName, definition.name);
    return { scriptName, mcpName: definition.name, kind, description: definition.description, inputSchema: definition.inputSchema, outputType: "unknown" };
  });
  return { entries, declarations: declarationsFor(entries) };
}
