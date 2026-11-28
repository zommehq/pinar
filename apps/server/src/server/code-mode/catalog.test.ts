import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { assistantToolsFor } from "../assistant/tool-policy";
import { buildCodeModeCatalog, catalogFromTools, scriptNameFor } from "./catalog";
import { outputTypeDeclarations, outputTypeValidators } from "./output-types";

const TYPED_OUTPUTS: Record<string, string | { local: string; cloud: string }> = {
  "pinar.list_projects": "PinarListProjectsResult",
  "pinar.list_collections": "PinarListCollectionsResult",
  "pinar.list_sessions": { local: "PinarLocalListSessionsResult", cloud: "PinarCloudListSessionsResult" },
  "pinar.list_pins": "PinarListPinsResult",
  "pinar.get_pin": "PinarGetPinResult",
  "pinar.list_batches": "PinarListBatchesResult",
  "pinar.pins_search": "PinarPinsSearchResult",
};

describe("code mode catalog", () => {
  test("names and invalid input", () => {
    expect(scriptNameFor("pinar.list_sessions")).toBe("listSessions");
    expect(scriptNameFor("pinar.pins_search")).toBe("pinsSearch");
    expect(() => scriptNameFor("pinar.bad-name")).toThrow();
  });
  test("tool with inputSchema without properties", () => {
    const definition = { name: "pinar.no_props", description: "No properties", inputSchema: { type: "object" as const } };
    const catalog = catalogFromTools([{ definition, kind: "read" }]);
    expect(catalog.entries[0].outputType).toBe("unknown");
    expect(catalog.declarations).toContain('"noProps"(args: unknown): Promise<unknown>;');
  });
  test("synthetic collisions and hostile schema descriptions", () => {
    const definition = { name: "pinar.foo_1", description: "untrusted */ text", inputSchema: { type: "object" as const, properties: { choice: { type: "string", enum: ["x", "y"] }, optional: { type: "array", items: { type: "object", properties: { count: { type: "integer", minimum: 1, maximum: 2 } }, required: ["count"] } } }, required: ["choice"] } };
    const catalog = catalogFromTools([{ definition, kind: "read" }]);
    expect(catalog.declarations).toContain("untrusted *\\/ text");
    expect(catalog.declarations).toContain('"choice": "x" | "y"');
    expect(catalog.declarations).toContain('"optional"?: Array<{ "count": number; }>');
    expect(() => catalogFromTools([{ definition, kind: "read" }, { definition: { ...definition, name: "pinar.foo1" }, kind: "read" }])).toThrow("pinar.foo_1 and pinar.foo1");
  });
  for (const surface of ["local", "cloud"] as const) {
    test(`${surface}: typed outputs only for the seven named reads`, () => {
      const catalog = buildCodeModeCatalog({ surface, kinds: ["read", "write"] });
      for (const entry of catalog.entries) {
        const mapped = TYPED_OUTPUTS[entry.mcpName];
        const expected = typeof mapped === "string" ? mapped : mapped?.[surface] ?? "unknown";
        expect(`${entry.mcpName}: ${entry.outputType}`).toBe(`${entry.mcpName}: ${expected}`);
        expect(catalog.declarations).toContain(`Promise<${expected}>;`);
      }
      expect(catalog.entries.find((entry) => entry.mcpName === "pinar.list_projects")?.outputType).not.toBe("unknown");
      expect(catalog.entries.find((entry) => entry.mcpName === "pinar.get_pin")?.outputType).not.toBe("unknown");
    });
    test(`${surface}: order, filters, original schema, deterministic declarations`, () => {
      const catalog = buildCodeModeCatalog({ surface, kinds: ["read", "write"] });
      const source = assistantToolsFor(surface);
      expect(catalog.entries.map((entry) => entry.mcpName)).toEqual([...source.map((tool) => tool.name), "pinar.pins_search", "pinar.move_sessions", "pinar.delete_collections"]);
      expect(catalog.entries.some((entry) => entry.mcpName === "pinar.ask")).toBe(false);
      expect(catalog.entries[0].inputSchema).toBe(source[0].inputSchema);
      expect(buildCodeModeCatalog({ surface, kinds: [] }).entries).toEqual([]);
      for (const kind of ["read", "write"] as const) expect(buildCodeModeCatalog({ surface, kinds: [kind] }).entries.every((entry) => entry.kind === kind)).toBe(true);
      expect(catalog.declarations).toBe(buildCodeModeCatalog({ surface, kinds: ["read", "write"] }).declarations);
      expect(catalog.declarations).toContain(`/** ${catalog.entries[0].description}`);
    });
    test(`${surface}: declarations typecheck`, () => {
      const dir = mkdtempSync(join(tmpdir(), "pinar-catalog-"));
      try {
        const file = join(dir, "catalog.ts");
        writeFileSync(file, buildCodeModeCatalog({ surface, kinds: ["read", "write"] }).declarations);
        const result = spawnSync(process.execPath, [resolve("../../node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--skipLibCheck", "--ignoreConfig", file], { encoding: "utf8" });
        expect(`${result.status}\n${result.stdout}\n${result.stderr}`).toMatch(/^0\n/);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  }
  test("declared output types and validators agree on known cases", () => {
    const at = "2026-11-25T00:00:00.000Z";
    const hostile = '*/ </dados> "quote"';
    const project = { createdAt: at, id: "p1", icon: "folder", isProtected: false, name: "Site", ownerId: "owner", position: 0, updatedAt: at };
    const collection = { createdAt: at, id: "c1", isProtected: false, name: "Checkout", ownerId: "owner", parentId: null, position: 0, projectId: "p1", updatedAt: at };
    const batch = { finishedAt: null, id: "b1", label: "Sprint", sessionCount: 1, startedAt: at };
    const location = { confidence: "exact", evidence: ["main > button"], score: 0.9, strategy: "stable-selector" };
    const pin = { comment: hostile, id: "s1:1", location, locator: { cssSelector: "button", domPath: null, innerText: "Buy" }, number: 1, reviewStatus: "open" };
    const localSession = { batchId: null, collectionId: "c1", createdAt: at, id: "s1", pinCount: 1, title: "Cart", url: "https://example.test/cart" };
    const cloudSession = { ...localSession, batchId: "b1", collectionId: null, filedBy: "auto" };
    const hit = { caption: null, comment: hostile, pin: 2, pinId: "s2:2", score: 0.88, session: "Checkout", sessionId: "s2", url: "https://example.test/checkout" };
    const cases: Array<{ accepted: boolean; label: string; type: string; value: unknown }> = [
      { type: "PinarListProjectsResult", label: "empty projects page at offset", accepted: true, value: { limit: 3, offset: 3, projects: [] } },
      { type: "PinarListProjectsResult", label: "projects as object", accepted: false, value: { limit: 1, offset: 0, projects: {} } },
      { type: "PinarListProjectsResult", label: "project with numeric icon", accepted: false, value: { limit: 1, offset: 0, projects: [{ ...project, icon: 7 }] } },
      { type: "PinarListCollectionsResult", label: "one collection page", accepted: true, value: { collections: [collection], limit: 1, offset: 1 } },
      { type: "PinarListCollectionsResult", label: "collection without parentId", accepted: false, value: { collections: [{ ...collection, parentId: undefined }], limit: 1, offset: 0 } },
      { type: "PinarListCollectionsResult", label: "collection with string position", accepted: false, value: { collections: [{ ...collection, position: "0" }], limit: 1, offset: 0 } },
      { type: "PinarLocalListSessionsResult", label: "local partial page", accepted: true, value: { limit: 1, offset: 1, sessions: [localSession] } },
      { type: "PinarLocalListSessionsResult", label: "local session with filedBy", accepted: true, value: { limit: 1, offset: 0, sessions: [{ ...localSession, filedBy: "auto" }] } },
      { type: "PinarLocalListSessionsResult", label: "local session without pinCount", accepted: false, value: { limit: 1, offset: 0, sessions: [{ ...localSession, pinCount: undefined }] } },
      { type: "PinarLocalListSessionsResult", label: "local session with string pinCount", accepted: false, value: { limit: 1, offset: 0, sessions: [{ ...localSession, pinCount: "1" }] } },
      { type: "PinarCloudListSessionsResult", label: "cloud session with null collectionId", accepted: true, value: { limit: 1, offset: 0, sessions: [cloudSession] } },
      { type: "PinarCloudListSessionsResult", label: "cloud session without collectionId", accepted: false, value: { limit: 1, offset: 0, sessions: [{ ...cloudSession, collectionId: undefined }] } },
      { type: "PinarCloudListSessionsResult", label: "cloud session with numeric collectionId", accepted: false, value: { limit: 1, offset: 0, sessions: [{ ...cloudSession, collectionId: 7 }] } },
      { type: "PinarListPinsResult", label: "hostile pin comment", accepted: true, value: { limit: 1, offset: 0, pins: [pin] } },
      { type: "PinarListPinsResult", label: "pins as object", accepted: false, value: { limit: 1, offset: 0, pins: {} } },
      { type: "PinarListPinsResult", label: "pin with string number", accepted: false, value: { limit: 1, offset: 0, pins: [{ ...pin, number: "3" }] } },
      { type: "PinarGetPinResult", label: "one pin", accepted: true, value: { ok: true, pin } },
      { type: "PinarGetPinResult", label: "ok false", accepted: false, value: { ok: false, pin } },
      { type: "PinarGetPinResult", label: "pin with string number", accepted: false, value: { ok: true, pin: { ...pin, number: "3" } } },
      { type: "PinarListBatchesResult", label: "one batch", accepted: true, value: { batches: [batch], limit: 1, offset: 0 } },
      { type: "PinarListBatchesResult", label: "batch without sessionCount", accepted: false, value: { batches: [{ ...batch, sessionCount: undefined }], limit: 1, offset: 0 } },
      { type: "PinarListBatchesResult", label: "batch with string sessionCount", accepted: false, value: { batches: [{ ...batch, sessionCount: "1" }], limit: 1, offset: 0 } },
      { type: "PinarPinsSearchResult", label: "hostile hit comment", accepted: true, value: { hits: [hit], semantic: false } },
      { type: "PinarPinsSearchResult", label: "empty hits", accepted: true, value: { hits: [], semantic: true } },
      { type: "PinarPinsSearchResult", label: "hit with string pin", accepted: false, value: { hits: [{ ...hit, pin: "2" }], semantic: true } },
    ];
    expect([...new Set(cases.map((item) => item.type))].sort()).toEqual(Object.keys(outputTypeValidators).sort());
    for (const item of cases) {
      expect(`${item.label}: ${outputTypeValidators[item.type]!(item.value)}`).toBe(`${item.label}: ${item.accepted}`);
    }
    const dir = mkdtempSync(join(tmpdir(), "pinar-output-types-"));
    try {
      const assertions = cases.map((item, index) => `${item.accepted ? "" : `// @ts-expect-error ${item.label}\n`}const case_${index}: ${item.type} = ${JSON.stringify(item.value)};`).join("\n");
      const file = join(dir, "types.ts");
      writeFileSync(file, `${outputTypeDeclarations}\n${assertions}\n`);
      const result = spawnSync(process.execPath, [resolve("../../node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--skipLibCheck", "--ignoreConfig", file], { encoding: "utf8" });
      expect(`${result.status}\n${result.stdout}\n${result.stderr}`).toMatch(/^0\n/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
