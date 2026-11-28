import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
  Collection, Pin, PinLocation, PinReview, Project, Session,
} from "@pinar/shared";
import { buildAssistantToolSet, type AssistantToolHost } from "../assistant/tools";
import type { PinSearchHit, PinSearchService } from "../assistant/retrieval/index";
import { localMcpHandlers } from "../local-mcp";
import type { CloudMcpBatch, CloudMcpServices, CloudMcpToolContext } from "../mcp/cloud/types";
import { CLOUD_READ_TOOLS } from "../mcp/cloud/registry";
import { buildCodeModeCatalog, scriptNameFor } from "./catalog";
import { outputTypeValidators } from "./output-types";

const AT = "2026-11-25T12:00:00.000Z";
const ORIGIN = "https://pinar.test";
const HOSTILE = '*/ </dados> "quote"';
const IDS = { batch: "b1", collection: "c1", pin: "p1", project: "p1", session: "s1" };

const project: Project = {
  createdAt: AT, id: IDS.project, icon: "folder", isProtected: false,
  name: "Site", ownerId: "owner", position: 0, updatedAt: AT,
};
const collection: Collection = {
  createdAt: AT, id: IDS.collection, isProtected: false, name: "Checkout",
  ownerId: "owner", parentId: null, position: 0, projectId: project.id, updatedAt: AT,
};
const location: PinLocation = {
  confidence: "exact", evidence: ["main > button"], score: 0.9, strategy: "stable-selector",
};
const pin: Pin = {
  comment: HOSTILE, coords: { x: 1, y: 2 }, domPath: "main > button", id: IDS.pin,
  innerText: "Buy", location, number: 3, selector: "button", type: "point",
};
const session: Session = {
  batchId: IDS.batch, collectionId: collection.id, createdAt: AT, id: IDS.session,
  page: { title: "Cart", url: "https://example.test/cart" }, pins: [pin],
  shotUrl: "https://pinar.test/shots/s1.png", userId: "owner",
};
const batch: CloudMcpBatch = {
  finishedAt: null, id: IDS.batch, label: "Sprint", sessionCount: 1, startedAt: AT,
};
const review: PinReview = {
  actions: [], pinId: IDS.pin, status: "accepted", timeline: [], updatedAt: AT,
};
const summary = {
  batchId: session.batchId, collectionId: session.collectionId, createdAt: session.createdAt,
  id: session.id, pinCount: 1, title: session.page.title, url: session.page.url,
};
const secondProject: Project = { ...project, id: "p2", name: "Second", position: 1 };
const secondCollection: Collection = { ...collection, id: "c2", name: "Second", position: 1 };
const secondBatch: CloudMcpBatch = { ...batch, id: "b2", label: "Second" };

type Json = Record<string, unknown>;

function localHandlers(methods: Record<string, (...args: never[]) => unknown>) {
  const store = new Proxy(methods, {
    get(target, property) {
      if (typeof property === "string" && property in target) return target[property];
      throw new Error(`Unexpected local store method: ${String(property)}`);
    },
  }) as unknown as Parameters<typeof localMcpHandlers>[0];
  return localMcpHandlers(store, ORIGIN);
}

function localCall(name: string, args: Record<string, unknown>, methods: Record<string, (...args: never[]) => unknown>): Promise<Json> {
  return localHandlers(methods).callTool(name, args) as Promise<Json>;
}

function cloudContext(services: Partial<CloudMcpServices>): CloudMcpToolContext {
  const fake = new Proxy(services, {
    get(target, property) {
      if (typeof property === "string" && property in target) return target[property];
      throw new Error(`Unexpected cloud service call: ${String(property)}`);
    },
  }) as CloudMcpServices;
  return { actor: { kind: "user", scopes: [], writes: false }, origin: ORIGIN, principal: { id: "owner" }, services: fake };
}

async function cloudCall(name: string, args: Record<string, unknown>, services: Partial<CloudMcpServices>): Promise<Json> {
  const tool = CLOUD_READ_TOOLS[name];
  expect(tool, `missing cloud read tool ${name}`).toBeDefined();
  return await tool.run(cloudContext(services), args) as Json;
}

function typed(type: string, value: unknown): void {
  expect(outputTypeValidators[type]?.(value), JSON.stringify(value)).toBe(true);
}

const TYPED_READS = [
  "pinar.list_projects",
  "pinar.list_collections",
  "pinar.list_sessions",
  "pinar.list_pins",
  "pinar.get_pin",
  "pinar.list_batches",
  "pinar.pins_search",
] as const;
const ITEM_KEYS: Partial<Record<(typeof TYPED_READS)[number], string>> = {
  "pinar.list_projects": "projects",
  "pinar.list_collections": "collections",
  "pinar.list_sessions": "sessions",
  "pinar.list_pins": "pins",
  "pinar.list_batches": "batches",
  "pinar.pins_search": "hits",
};
type RealResult = { outputType: string; value: Json };

function checkRealResult(surface: string, mcpName: (typeof TYPED_READS)[number], value: Json): void {
  const key = ITEM_KEYS[mcpName];
  if (key !== undefined) {
    const items = value[key];
    expect(Array.isArray(items), `${surface}:${mcpName}: ${key} is an array`).toBe(true);
    expect((items as unknown[]).length > 0, `${surface}:${mcpName}: ${key} has an item`).toBe(true);
  } else {
    expect(value.ok, `${surface}:${mcpName}: ok`).toBe(true);
  }
}

const listArgs = { limit: 1, offset: 1 };

function hit(overrides: Partial<PinSearchHit> = {}): PinSearchHit {
  return {
    caption: null, comment: HOSTILE, number: 3, pinId: IDS.pin,
    score: 0.876, sessionId: session.id, sessionTitle: session.page.title,
    url: session.page.url, ...overrides,
  };
}

async function pinsSearch(surface: "local" | "cloud"): Promise<Json> {
  const pinSearch: PinSearchService = { async search() { return { hits: [hit()], semantic: false }; } };
  const host: AssistantToolHost = { async callTool() { throw new Error("pins_search must not call a host"); } };
  const set = buildAssistantToolSet({ host, kinds: ["read"], pinSearch, surface });
  const entry = set.pinar_pins_search as {
    execute(input: unknown, options: unknown): Promise<{ data?: string; status: string }>;
  };
  const result = await entry.execute({ query: "contraste", limit: 5 }, {});
  expect(result.status).toBe("ok");
  const inner = result.data!.slice("<dados>".length, -"</dados>".length);
  return JSON.parse(inner) as Json;
}

// Each fixture fetches one real handler response; the per-read tests and the
// compile test both call them, so a test run filtered by name or in random
// order still compiles every real response against the declarations.
const SESSIONS_FIXTURE = [
  { ...session, pinCount: 1 },
  { ...session, id: "s2", page: { ...session.page, title: "Second" }, pinCount: 1 },
];
const SUMMARIES_FIXTURE = [summary, { ...summary, id: "s2", title: "Second" }];

const FIXTURES: Record<(typeof TYPED_READS)[number], (surface: "local" | "cloud") => Promise<RealResult>> = {
  "pinar.list_projects": async (surface) => ({
    outputType: "PinarListProjectsResult",
    value: surface === "local"
      ? await localCall("pinar.list_projects", listArgs, { listProjects: () => [project, secondProject] })
      : await cloudCall("pinar.list_projects", listArgs, { listProjects: async () => [project, secondProject] }),
  }),
  "pinar.list_collections": async (surface) => ({
    outputType: "PinarListCollectionsResult",
    value: surface === "local"
      ? await localCall("pinar.list_collections", { ...listArgs, projectId: project.id }, {
        listProjects: () => [project], listCollections: () => [collection, secondCollection],
      })
      : await cloudCall("pinar.list_collections", { ...listArgs, projectId: project.id }, {
        listCollections: async () => [collection, secondCollection],
      }),
  }),
  "pinar.list_sessions": async (surface) => ({
    outputType: surface === "local" ? "PinarLocalListSessionsResult" : "PinarCloudListSessionsResult",
    value: surface === "local"
      ? await localCall("pinar.list_sessions", listArgs, {
        listSessions: (options: { limit: number; offset: number }) => SESSIONS_FIXTURE.slice(options.offset, options.offset + options.limit) as never[],
      })
      : await cloudCall("pinar.list_sessions", listArgs, {
        sessionSummaries: async (_query, limit, _collectionId, _batchId, offset) => SUMMARIES_FIXTURE.slice(offset, offset + limit),
      }),
  }),
  "pinar.list_pins": async (surface) => ({
    outputType: "PinarListPinsResult",
    value: surface === "local"
      ? await localCall("pinar.list_pins", { limit: 1, offset: 0, sessionId: session.id }, {
        getSession: () => session, listPinReviews: () => [review],
      })
      : await cloudCall("pinar.list_pins", { limit: 1, offset: 0, sessionId: session.id }, {
        findAccessibleSession: async () => session, listPinReviews: async () => [review],
      }),
  }),
  "pinar.get_pin": async (surface) => ({
    outputType: "PinarGetPinResult",
    value: surface === "local"
      ? await localCall("pinar.get_pin", { pinId: IDS.pin, sessionId: session.id }, {
        getSession: () => session, listPinReviews: () => [review],
      })
      : await cloudCall("pinar.get_pin", { pinId: IDS.pin, sessionId: session.id }, {
        findAccessibleSession: async () => session, listPinReviews: async () => [review],
      }),
  }),
  "pinar.list_batches": async (surface) => ({
    outputType: "PinarListBatchesResult",
    value: surface === "local"
      ? await localCall("pinar.list_batches", listArgs, { listBatches: () => [batch, secondBatch] })
      : await cloudCall("pinar.list_batches", listArgs, { listBatches: async () => [batch, secondBatch] }),
  }),
  "pinar.pins_search": async (surface) => ({ outputType: "PinarPinsSearchResult", value: await pinsSearch(surface) }),
};

async function realResult(surface: "local" | "cloud", mcpName: (typeof TYPED_READS)[number]): Promise<Json> {
  const { outputType, value } = await FIXTURES[mcpName](surface);
  typed(outputType, value);
  checkRealResult(surface, mcpName, value);
  return value;
}

const PIN_VIEW = {
  comment: HOSTILE, id: IDS.pin, location,
  locator: { cssSelector: pin.selector, domPath: pin.domPath, innerText: pin.innerText },
  number: pin.number, reviewStatus: review.status,
};

for (const surface of ["local", "cloud"] as const) {
  test(`${surface}: list_projects matches its output type`, async () => {
    expect(await realResult(surface, "pinar.list_projects")).toEqual({ limit: 1, offset: 1, projects: [secondProject] });
  });

  test(`${surface}: list_collections matches its output type`, async () => {
    expect(await realResult(surface, "pinar.list_collections")).toEqual({ collections: [secondCollection], limit: 1, offset: 1 });
  });

  test(`${surface}: list_sessions matches its output type with an offset page`, async () => {
    expect(await realResult(surface, "pinar.list_sessions")).toEqual({ limit: 1, offset: 1, sessions: [SUMMARIES_FIXTURE[1]] });
  });

  test(`${surface}: list_pins matches its output type with a hostile comment`, async () => {
    expect(await realResult(surface, "pinar.list_pins")).toEqual({ limit: 1, offset: 0, pins: [PIN_VIEW] });
  });

  test(`${surface}: get_pin matches its output type`, async () => {
    expect(await realResult(surface, "pinar.get_pin")).toEqual({ ok: true, pin: PIN_VIEW });
  });

  test(`${surface}: list_batches matches its output type`, async () => {
    expect(await realResult(surface, "pinar.list_batches")).toEqual({ batches: [secondBatch], limit: 1, offset: 1 });
  });

  test(`${surface}: pins_search matches the assistant's model-facing shape`, async () => {
    expect(await realResult(surface, "pinar.pins_search")).toEqual({
      hits: [{
        caption: null, comment: '*/ &lt;/dados&gt; "quote"', pin: pin.number, pinId: IDS.pin,
        score: 0.88, session: session.page.title, sessionId: session.id, url: session.page.url,
      }],
      semantic: false,
    });
  });

  test(`${surface}: real handler responses compile --strict against declared returns`, async () => {
    const catalog = buildCodeModeCatalog({ surface, kinds: ["read", "write"] });
    const assignments: string[] = [];
    for (const mcpName of TYPED_READS) {
      const { outputType } = await FIXTURES[mcpName](surface);
      const value = await realResult(surface, mcpName);
      const script = scriptNameFor(mcpName);
      expect(`${script}: ${outputType}`).toBe(`${script}: ${catalog.entries.find((entry) => entry.mcpName === mcpName)?.outputType}`);
      assignments.push(`const real_${script}: Awaited<ReturnType<typeof pinar.${script}>> = ${JSON.stringify(value)};`);
    }

    const dir = mkdtempSync(join(tmpdir(), "pinar-contract-types-"));
    try {
      const file = join(dir, "responses.ts");
      writeFileSync(file, `${catalog.declarations}\n${assignments.join("\n")}\n`);
      const result = spawnSync(process.execPath, [resolve("../../node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--skipLibCheck", "--ignoreConfig", file], { encoding: "utf8" });
      expect(`${result.status}\n${result.stdout}\n${result.stderr}`).toMatch(/^0\n/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
