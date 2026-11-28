import { expect, test } from "bun:test";
import { CLOUD_MCP_TOOLS, CLOUD_TOOL_SCOPES } from "./mcp-tools-cloud";
import { MCP_TOOLSETS } from "./mcp/toolsets";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkProperties(schema: unknown, path: string) {
  if (!record(schema)) return;
  if (record(schema.properties)) {
    for (const [name, property] of Object.entries(schema.properties)) {
      const location = `${path}.${name}`;
      if (!record(property)) throw new Error(`Invalid property schema: ${location}`);
      expect(typeof property.description, location).toBe("string");
      if (typeof property.description !== "string") throw new Error(`Missing description: ${location}`);
      expect(property.description.trim().length, location).toBeGreaterThanOrEqual(12);
      expect(property.description.trim(), location).not.toBe(name);
      checkProperties(property, location);
    }
  }
  if (record(schema.items)) checkProperties(schema.items, `${path}[]`);
  for (const keyword of ["allOf", "anyOf", "oneOf"]) {
    const variants = schema[keyword];
    if (Array.isArray(variants)) variants.forEach((variant, index) => checkProperties(variant, `${path}.${keyword}[${index}]`));
  }
}

test("every Cloud input property has a useful description, including nested array objects", () => {
  for (const tool of CLOUD_MCP_TOOLS) checkProperties(tool.inputSchema, tool.name);
});

test("catalog, scope map and exclusive toolsets contain exactly the same names", () => {
  const names = CLOUD_MCP_TOOLS.map((tool) => tool.name).sort();
  const memberships = Object.values(MCP_TOOLSETS).flat();
  expect(new Set(names).size).toBe(names.length);
  expect(Object.keys(CLOUD_TOOL_SCOPES).sort()).toEqual(names);
  expect(memberships.sort()).toEqual(names);
  expect(new Set(memberships).size).toBe(memberships.length);
});
