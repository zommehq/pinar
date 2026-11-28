import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { McpProtocolHandlers, McpToolDefinition } from "./mcp-protocol";

const modulePath = fileURLToPath(new URL("./mcp-protocol.ts", import.meta.url));
const load = async (name: string) => (await import(`${modulePath}?instance=${name}`)) as typeof import("./mcp-protocol");
const BASE = "http://127.0.0.1:17373/api/mcp";
const MCP_ACCEPT = "application/json, text/event-stream";
const INITIALIZE_PARAMS = { capabilities: {}, clientInfo: { name: "portable-test", version: "1" }, protocolVersion: "2025-11-25" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOOLS: McpToolDefinition[] = [
  { description: "Echo a value", inputSchema: { properties: { value: { type: "string" } }, required: ["value"], type: "object" }, name: "pinar.echo" },
];

function fixture(portableLegacySessions = true) {
  const calls: unknown[] = [];
  const requests: unknown[] = [];
  const outcomes: unknown[] = [];
  const handlers = {
    async callTool(name: string, args: Record<string, unknown>) {
      const result = { args, name, principal: "alice" };
      calls.push(result);
      return result;
    },
    caller: { clientId: "key-alice", principalId: "alice" },
    portableLegacySessions,
    tools: TOOLS,
    onRequest: (summary: unknown) => { requests.push(summary); },
    onTool: (...outcome: unknown[]) => { outcomes.push(outcome); },
  } satisfies McpProtocolHandlers & { portableLegacySessions: boolean };
  return { calls, handlers, outcomes, requests };
}

function request(method: string, session?: string, params?: unknown, id = 1) {
  return new Request(BASE, {
    body: JSON.stringify({ id, jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) }),
    headers: { accept: MCP_ACCEPT, "content-type": "application/json", ...(session === undefined ? {} : { "mcp-session-id": session }) },
    method: "POST",
  });
}

async function initialize(module: Awaited<ReturnType<typeof load>>, handlers: McpProtocolHandlers) {
  const response = await module.handleMcpProtocolRequest(request("initialize", undefined, INITIALIZE_PARAMS), handlers);
  assert.equal(response.status, 200);
  const token = response.headers.get("mcp-session-id");
  assert.ok(token);
  assert.equal((await response.json()).result.protocolVersion, "2025-11-25");
  return token;
}

function noLeak(response: Response, token: string) {
  assert.ok(response.headers.get("mcp-session-id") === null || response.headers.get("mcp-session-id") === token);
}

async function listed(response: Response) {
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).result.tools.map((tool: { name: string }) => tool.name), ["pinar.echo"]);
}

async function missing(response: Response) {
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, -32001);
}

// The library's sessionIdGenerator calls crypto.randomUUID, which is the observable for a fresh local session.
async function randomUuidCalls(operation: () => Promise<void>): Promise<number> {
  const original = crypto.randomUUID;
  let count = 0;
  crypto.randomUUID = () => { count += 1; return original.call(crypto); };
  try {
    await operation();
    return count;
  } finally {
    crypto.randomUUID = original;
  }
}

async function alternation(name: string) {
  const a = await load(`${name}-a`);
  const b = await load(`${name}-b`);
  const { calls, handlers } = fixture();
  const token = await initialize(a, handlers);
  assert.match(token, /^pms1\./);
  for (const module of [b, a, b, a, b, a]) {
    const response = await module.handleMcpProtocolRequest(request("tools/list", token), handlers);
    noLeak(response, token);
    await listed(response);
  }
  for (const module of [b, a]) {
    const response = await module.handleMcpProtocolRequest(request("tools/call", token, { arguments: { value: "alternating" }, name: "pinar.echo" }), handlers);
    noLeak(response, token);
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse((await response.json()).result.content[0].text), { args: { value: "alternating" }, name: "pinar.echo", principal: "alice" });
  }
  assert.equal(calls.length, 2);
  return token;
}

describe("portable legacy MCP sessions", () => {
  test("T1 alternates tools/list and tools/call across isolated processes", async () => {
    await alternation("t1");
  });

  test("T2 exposes only the portable token on every response", async () => {
    const token = await alternation("t2");
    assert.ok(token.length <= 128);
    assert.match(token.slice(5), /^[A-Za-z0-9_-]+$/);
    const decoded = JSON.parse(atob(token.slice(5).replace(/-/g, "+").replace(/_/g, "/")));
    assert.deepEqual(Object.keys(decoded), ["o", "s"]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(["key-alice", "alice"])));
    assert.equal(decoded.o, Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32));
    assert.match(decoded.s, UUID);
  });

  test("T3 refuses a different client or principal before and after resume", async () => {
    const a = await load("t3-a");
    const b = await load("t3-b");
    const { handlers } = fixture();
    const token = await initialize(a, handlers);
    for (const caller of [{ clientId: "key-bob", principalId: "alice" }, { clientId: "key-alice", principalId: "bob" }]) {
      for (const module of [a, b]) {
        await missing(await module.handleMcpProtocolRequest(request("tools/list", token), { ...handlers, caller }));
      }
    }
    await listed(await b.handleMcpProtocolRequest(request("tools/list", token), handlers));
  });

  test("T4 refuses malformed tokens without allocating a local session", async () => {
    const module = await load("t4");
    const { handlers } = fixture();
    const encode = (value: unknown) => `pms1.${btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(["key-alice", "alice"])));
    const o = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
    const s = "12345678-1234-4123-8123-123456789abc";
    const invalid = ["ghost", "pms1.", "pms1.!!!", encode({ o, s, p: 1 }), encode({ o: o.toUpperCase(), s }), encode([o, s]), "x".repeat(300), "pms1.ew", encode({ o, s: s.toUpperCase() }), encode({ o, s: "12345678-1234-1123-8123-123456789abc" })];
    const original = crypto.randomUUID;
    let allocations = 0;
    crypto.randomUUID = () => { allocations++; return original.call(crypto); };
    try {
      for (const token of invalid) await missing(await module.handleMcpProtocolRequest(request("tools/list", token), handlers));
      assert.equal(allocations, 0);
    } finally {
      crypto.randomUUID = original;
    }
    await listed(await module.handleMcpProtocolRequest(request("tools/list", encode({ o, s })), handlers));
  });

  test("T5 reopens a swept association and executes the tool exactly once", async () => {
    const module = await load("t5");
    const { calls, handlers } = fixture();
    const token = await initialize(module, handlers);
    const original = Date.now;
    const future = original() + 31 * 60 * 1000;
    Date.now = () => future;
    try {
      const response = await module.handleMcpProtocolRequest(request("tools/call", token, { arguments: { value: "swept" }, name: "pinar.echo" }), handlers);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("mcp-session-id"), token);
      assert.equal(JSON.parse((await response.json()).result.content[0].text).args.value, "swept");
      assert.equal(calls.length, 1);
    } finally {
      Date.now = original;
    }
  });

  test("T6 shares one opening among five concurrent requests", async () => {
    const a = await load("t6-a");
    const b = await load("t6-b");
    const { handlers } = fixture();
    const token = await initialize(a, handlers);
    const subtle = crypto.subtle;
    const originalDigest = subtle.digest;
    let arrived = 0;
    let releaseDigests!: () => void;
    const allArrived = new Promise<void>((resolve) => { releaseDigests = resolve; });
    // Holding every owner digest until all five arrive makes the openings overlap.
    subtle.digest = (async (...args: Parameters<SubtleCrypto["digest"]>) => {
      const digest = await originalDigest.apply(subtle, args);
      arrived += 1;
      if (arrived === 5) releaseDigests();
      await allArrived;
      return digest;
    }) as SubtleCrypto["digest"];
    const OriginalRequest = globalThis.Request;
    let openings = 0;
    globalThis.Request = class extends OriginalRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init);
        if (typeof init?.body === "string" && init.body.includes('"pinar-resume"')) openings += 1;
      }
    } as typeof Request;
    try {
      const responses = await Promise.all(Array.from({ length: 5 }, (_, index) => b.handleMcpProtocolRequest(request("tools/list", token, undefined, index + 2), handlers)));
      for (const response of responses) {
        noLeak(response, token);
        await listed(response);
      }
      assert.equal(openings, 1);
    } finally {
      globalThis.Request = OriginalRequest;
      subtle.digest = originalDigest;
    }
  });

  test("T7 logs only client requests and the executed tool during resume", async () => {
    const a = await load("t7-a");
    const b = await load("t7-b");
    const { handlers } = fixture();
    const token = await initialize(a, handlers);
    const resumed = fixture();
    const response = await b.handleMcpProtocolRequest(request("tools/call", token, { arguments: { value: "logged" }, name: "pinar.echo" }), resumed.handlers);
    assert.equal(response.status, 200);
    assert.equal(JSON.parse((await response.json()).result.content[0].text).args.value, "logged");
    assert.deepEqual(resumed.requests, [{ method: "tools/call", protocol: undefined, tool: "pinar.echo" }]);
    assert.equal(resumed.outcomes.length, 1);
    assert.equal(resumed.calls.length, 1);
    const list = await b.handleMcpProtocolRequest(request("tools/list", token), resumed.handlers);
    await listed(list);
    assert.equal(resumed.requests.length, 2);
    assert.equal(resumed.outcomes.length, 1);
  });

  test("T8 preserves invalid state refusals", async () => {
    const module = await load("t8");
    const { handlers } = fixture();
    const token = await initialize(module, handlers);
    const reinitialize = await module.handleMcpProtocolRequest(request("initialize", token, INITIALIZE_PARAMS), handlers);
    assert.equal(reinitialize.status, 400);
    noLeak(reinitialize, token);
    await reinitialize.text();
    const noSession = await module.handleMcpProtocolRequest(request("tools/list"), handlers);
    assert.equal(noSession.status, 400);
    await noSession.text();
  });

  test("T9 disabled mode reproduces the cross-process failure with a UUID", async () => {
    const a = await load("t9-a");
    const b = await load("t9-b");
    const { handlers } = fixture(false);
    const token = await initialize(a, handlers);
    assert.match(token, UUID);
    await listed(await a.handleMcpProtocolRequest(request("tools/list", token), handlers));
    await missing(await b.handleMcpProtocolRequest(request("tools/list", token), handlers));
  });

  test("T10 the real SDK connects, lists, and calls through alternating fetch", async () => {
    const modules = [await load("t10-a"), await load("t10-b")];
    const { calls, handlers } = fixture();
    let next = 0;
    let token: string | null = null;
    const transport = new StreamableHTTPClientTransport(new URL(BASE), {
      fetch: async (input, init) => {
        const module = modules[next++ % 2];
        const response = await module.handleMcpProtocolRequest(new Request(input, init), handlers);
        const session = response.headers.get("mcp-session-id");
        if (session) {
          if (token) assert.equal(session, token);
          token = session;
          assert.match(session, /^pms1\./);
        }
        return response;
      },
    });
    const client = new Client({ name: "portable-sdk-test", version: "1" }, { capabilities: {} });
    try {
      await client.connect(transport);
      assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name), ["pinar.echo"]);
      const result = await client.callTool({ arguments: { value: "sdk" }, name: "pinar.echo" });
      assert.equal(result.content[0]?.type, "text");
      assert.equal(JSON.parse(String(result.content[0]?.text)).args.value, "sdk");
      assert.equal(calls.length, 1);
      assert.ok(next >= 4);
    } finally {
      await client.close();
    }
  });

  test("T11 modern discovery and calls match disabled mode byte for byte", async () => {
    const module = await load("t11");
    for (const method of ["server/discover", "tools/call"]) {
      const params = method === "server/discover"
        ? { _meta: { "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": { name: "p", version: "0" }, "io.modelcontextprotocol/protocolVersion": "2026-07-28" } }
        : { _meta: { "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/protocolVersion": "2026-07-28" }, arguments: { value: "modern" }, name: "pinar.echo" };
      const results = [];
      for (const enabled of [false, true]) {
        const modern = new Request(BASE, {
          body: JSON.stringify({ jsonrpc: "2.0", id: method === "server/discover" ? "d1" : "c1", method, params }),
          headers: { accept: MCP_ACCEPT, "content-type": "application/json", "mcp-method": method, "mcp-protocol-version": "2026-07-28", ...(method === "tools/call" ? { "mcp-name": "pinar.echo" } : {}) },
          method: "POST",
        });
        const response = await module.handleMcpProtocolRequest(modern, fixture(enabled).handlers);
        assert.equal(response.status, 200);
        results.push({ body: await response.text(), headers: [...response.headers], status: response.status });
      }
      assert.deepEqual(results[1], results[0]);
      const body = JSON.parse(results[1].body);
      if (method === "server/discover") assert.deepEqual(body.result.supportedVersions, ["2026-07-28"]);
      else assert.equal(JSON.parse(body.result.content[0].text).args.value, "modern");
    }
  });

  test("T12 one key opening many sessions keeps another key's association", { timeout: 60_000 }, async () => {
    const module = await load("t12");
    const alice = fixture().handlers;
    const bob = fixture().handlers;
    bob.caller = { clientId: "key-bob", principalId: "bob" };
    const token = await initialize(module, alice);
    const before = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", token), alice));
    });
    for (let index = 0; index < 1100; index++) await initialize(module, bob);
    const after = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", token), alice));
    });
    assert.equal(after, before);
  });

  test("T13 a key past its own cap loses only its own oldest association", { timeout: 60_000 }, async () => {
    const module = await load("t13");
    const alice = fixture().handlers;
    const bob = fixture().handlers;
    bob.caller = { clientId: "key-bob", principalId: "bob" };
    const aliceToken = await initialize(module, alice);
    const first = await initialize(module, bob);
    let last!: string;
    for (let index = 0; index < 64; index++) last = await initialize(module, bob);
    const live = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", aliceToken), alice));
    });
    const lastCount = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", last), bob));
    });
    assert.equal(lastCount, live);
    const firstCount = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", first), bob));
    });
    assert.ok(firstCount > live);
  });

  test("T14 the global cap evicts from the largest account, not from a smaller one", { timeout: 60_000 }, async () => {
    const module = await load("t14");
    const alice = fixture().handlers;
    const token = await initialize(module, alice);
    const before = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", token), alice));
    });
    let firstOfFirstKey!: string;
    const firstKey = fixture().handlers;
    firstKey.caller = { clientId: "key-1", principalId: "principal-1" };
    // Exactly 64 sessions: this key never reaches its own cap, so only the global cap can evict from it.
    for (let index = 0; index < 64; index++) {
      const opened = await initialize(module, firstKey);
      if (index === 0) firstOfFirstKey = opened;
    }
    for (let key = 2; key <= 20; key++) {
      const other = fixture().handlers;
      other.caller = { clientId: `key-${key}`, principalId: `principal-${key}` };
      for (let index = 0; index < 64; index++) await initialize(module, other);
    }
    const after = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", token), alice));
    });
    assert.equal(after, before);
    const evicted = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", firstOfFirstKey), firstKey));
    });
    assert.ok(evicted > before);
  });

  test("T15 one account with many keys loses its own associations at the global cap", { timeout: 60_000 }, async () => {
    const module = await load("t15");
    const alice = fixture().handlers;
    const token = await initialize(module, alice);
    // One below a key's cap: counting per key instead of per account would level mallory's keys down to alice's.
    for (let index = 1; index < 63; index++) await initialize(module, alice);
    const before = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", token), alice));
    });
    for (let key = 1; key <= 20; key++) {
      const other = fixture().handlers;
      other.caller = { clientId: `key-${key}`, principalId: "mallory" };
      for (let index = 0; index < 64; index++) await initialize(module, other);
    }
    const after = await randomUuidCalls(async () => {
      await listed(await module.handleMcpProtocolRequest(request("tools/list", token), alice));
    });
    assert.equal(after, before);
  });
});
