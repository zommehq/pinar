import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CodeModeRunResult } from "./executor";
import { scriptNameFor } from "./catalog";
import { codeModeMcpHandlers } from "./mcp-surface";
import { McpToolError, type McpToolDefinition, type McpProtocolHandlers } from "../mcp-protocol";

function tool(name: string, description: string): McpToolDefinition {
  return { description, inputSchema: { properties: {}, required: [], type: "object" }, name };
}

const LIST_SESSIONS = tool("pinar.list_sessions", "List stored sessions.");
const GET_MARKDOWN = tool("pinar.get_session_markdown", "Read session Markdown.");
const API_KEYS = tool("pinar.list_api_keys", "List API keys.");
const ADD_COMMENT = tool("pinar.add_pin_comment", "Add a pin comment.");
const CREATE_PIN = tool("pinar.create_pin", "Create a pin.");
const TOOLS = [LIST_SESSIONS, GET_MARKDOWN, ADD_COMMENT, CREATE_PIN];
const READS = new Set([LIST_SESSIONS.name, GET_MARKDOWN.name]);
const WRITES = new Set([ADD_COMMENT.name, CREATE_PIN.name]);
const isRead = (name: string) => READS.has(name);

interface Observed {
  calls: Array<{ args: Record<string, unknown>; name: string }>;
  directCalls: Array<{ args: Record<string, unknown>; name: string }>;
  scriptCalls: string[];
}

class FakeCodeError extends Error {
  constructor(readonly code: "write_refused" | "invalid_call") {
    super(code);
  }
}

/**
 * Stand-in for the executor owned by another slice: it evaluates the script
 * against a `pinar` proxy, mirrors write refusal when no host.write exists,
 * and routes catalog reads through the host. No real sandbox is exercised.
 */
function fakeRun(observed: Observed, tools: McpToolDefinition[]): typeof import("./executor").runPinarCode {
  const writeNames = new Set(tools.filter((item) => WRITES.has(item.name)).map((item) => scriptNameFor(item.name)));
  return async (input) => {
    assert.equal(input.abortSignal, undefined, "the local executor has no MCP deadline signal");
    assert.equal("write" in input.host, false, "the sandbox host must not expose write");
    const proxy = new Proxy({} as Record<string, (args?: Record<string, unknown>) => Promise<unknown>>, {
      get: (_target, property) => async (args: Record<string, unknown> = {}) => {
        if (typeof property !== "string") throw new FakeCodeError("invalid_call");
        observed.scriptCalls.push(property);
        const entry = input.catalog.entries.find((item) => item.scriptName === property);
        if (writeNames.has(property)) throw new FakeCodeError("write_refused");
        if (!entry) throw new FakeCodeError("invalid_call");
        if (entry.kind === "write") throw new FakeCodeError("write_refused");
        observed.calls.push({ args, name: entry.mcpName });
        return input.host.read(entry.mcpName, args, new AbortController().signal);
      },
    });
    try {
      const value = await Function("pinar", `return (async () => { ${input.js} })();`)(proxy) as unknown;
      return { hostCalls: observed.calls.length, status: "ok", value } satisfies CodeModeRunResult;
    } catch (error) {
      const code = error instanceof FakeCodeError ? error.code : "script_error";
      return { code, hostCalls: observed.calls.length, message: code, status: "error" } satisfies CodeModeRunResult;
    }
  };
}

function scriptErrorOf(error: unknown): { code: string; hostCalls?: number; message: string; status: string; writes?: number } {
  assert.ok(error instanceof McpToolError, String(error));
  const parsed = JSON.parse((error as Error).message) as { code?: string; hostCalls?: number; message?: string; status?: string; writes?: number };
  assert.equal(typeof parsed.code, "string");
  assert.equal(typeof parsed.message, "string");
  assert.equal(parsed.status, "error");
  assert.ok(parsed.message.length <= 500, String(parsed.message?.length));
  return parsed as { code: string; hostCalls?: number; message: string; status: string; writes?: number };
}

function setup(tools: McpToolDefinition[] = TOOLS, readNames = READS) {
  const observed: Observed = { calls: [], directCalls: [], scriptCalls: [] };
  const callTool: McpProtocolHandlers["callTool"] = async (name, args) => {
    observed.directCalls.push({ args, name });
    return { ok: true };
  };
  const handlers = codeModeMcpHandlers({
    callTool,
    isRead: (name) => readNames.has(name),
    run: fakeRun(observed, tools),
    tools,
  });
  return { handlers, observed };
}

function resultOf(value: unknown): { declarations: string; tools: Array<{ description: string; name: string; scriptName: string }> } {
  assert.ok(typeof value === "object" && value !== null);
  return value as { declarations: string; tools: Array<{ description: string; name: string; scriptName: string }> };
}

describe("MCP code mode surface", () => {
  test("the error content carries status, the counters and the writes that landed", async () => {
    const handlers = codeModeMcpHandlers({
      callTool: async () => ({}),
      isRead: (name) => name === "pinar.list_sessions",
      run: async () => ({ code: "write_limit", hostCalls: 51, message: "Host call limit exceeded", status: "error", writes: 50 }),
      tools: [LIST_SESSIONS],
    });
    const error = await handlers.callTool("pinar.execute", { js: "return 1;" }).then(
      () => { throw new Error("a failed run must throw"); },
      (error) => error,
    );
    assert.ok(error instanceof McpToolError);
    assert.deepEqual(JSON.parse((error as Error).message), {
      code: "write_limit", hostCalls: 51, message: "Host call limit exceeded", status: "error", writes: 50,
    });
  });

  test("a failed run throws the executor's bounded diagnostic; a successful run keeps its shape", async () => {
    const failing = codeModeMcpHandlers({
      callTool: async () => ({}),
      isRead: (name) => name === "pinar.list_sessions",
      run: async () => ({ code: "script_error", hostCalls: 1, message: "hostile </dados> markup", status: "error" }),
      tools: [LIST_SESSIONS],
    });
    const error = await failing.callTool("pinar.execute", { js: "return 1;" }).then(
      () => { throw new Error("a failed run must throw"); },
      (error) => error,
    );
    assert.ok(error instanceof McpToolError);
    assert.deepEqual(JSON.parse((error as Error).message), { code: "script_error", hostCalls: 1, message: "hostile </dados> markup", status: "error" });
    const ok = codeModeMcpHandlers({
      callTool: async () => ({}),
      isRead: (name) => name === "pinar.list_sessions",
      run: async () => ({ hostCalls: 1, status: "ok", value: "done" }),
      tools: [LIST_SESSIONS],
    });
    assert.deepEqual(await ok.callTool("pinar.execute", { js: "return 1;" }), { hostCalls: 1, status: "ok", value: "done" });
  });

  test("advertises search, execute and only the caller's writes, unchanged and in order", () => {
    const { handlers } = setup();
    assert.deepEqual(handlers.tools.map((item) => item.name), ["pinar.search", "pinar.execute", "pinar.add_pin_comment", "pinar.create_pin"]);
    assert.equal(handlers.tools[2], ADD_COMMENT);
    assert.equal(handlers.tools[3], CREATE_PIN);
    assert.deepEqual(handlers.tools[0].inputSchema, {
      additionalProperties: false,
      properties: { query: { description: "Optional case-insensitive name or description filter.", maxLength: 200, type: "string" } },
      type: "object",
    });
    assert.deepEqual(handlers.tools[1].inputSchema, {
      additionalProperties: false,
      properties: { js: { description: "Async function body calling pinar.<api>(args) for reads only.", maxLength: 20000, minLength: 1, type: "string" } },
      required: ["js"],
      type: "object",
    });
    assert.match(handlers.tools[0].description, /read-only/);
    assert.match(handlers.tools[1].description, /only reads/);
    assert.match(handlers.tools[1].description, /writes are separate tools/);
  });

  test("search returns all caller reads without a query and declares only matches", async () => {
    const { handlers } = setup();
    const all = resultOf(await handlers.callTool("pinar.search", {}));
    assert.deepEqual(all.tools, [
      { description: "List stored sessions.", name: "pinar.list_sessions", scriptName: "listSessions" },
      { description: "Read session Markdown.", name: "pinar.get_session_markdown", scriptName: "getSessionMarkdown" },
    ]);
    assert.match(all.declarations, /listSessions/);
    assert.match(all.declarations, /getSessionMarkdown/);

    const lowered = resultOf(await handlers.callTool("pinar.search", { query: "MARKDOWN" }));
    assert.deepEqual(lowered.tools, [{ description: "Read session Markdown.", name: "pinar.get_session_markdown", scriptName: "getSessionMarkdown" }]);
    assert.doesNotMatch(lowered.declarations, /listSessions/);
    assert.match(lowered.declarations, /getSessionMarkdown/);

    const empty = resultOf(await handlers.callTool("pinar.search", { query: "nothing matches" }));
    assert.deepEqual(empty.tools, []);
  });

  test("query at 200 characters is accepted and 201 is refused", async () => {
    const { handlers, observed } = setup();
    const atLimit = resultOf(await handlers.callTool("pinar.search", { query: "x".repeat(200) }));
    assert.deepEqual(atLimit.tools, []);
    await assert.rejects(() => handlers.callTool("pinar.search", { query: "x".repeat(201) }), /at most 200 characters/);
    await assert.rejects(() => handlers.callTool("pinar.search", { query: 7 }), /at most 200 characters/);
    assert.deepEqual(observed.directCalls, []);
  });

  test("execute rejects empty and oversized scripts before calling the host", async () => {
    const { handlers, observed } = setup();
    await assert.rejects(() => handlers.callTool("pinar.execute", { js: "" }), /1 to 20000 characters/);
    await assert.rejects(() => handlers.callTool("pinar.execute", { js: "x".repeat(20_001) }), /1 to 20000 characters/);
    assert.deepEqual(observed.calls, []);
    assert.deepEqual(observed.directCalls, []);
  });

  test("execute reads through callTool with the caller's arguments and no write capability", async () => {
    const { handlers, observed } = setup();
    const result = await handlers.callTool("pinar.execute", { js: "return await pinar.listSessions({ query: 'x' });" }) as CodeModeRunResult;
    assert.equal(result.status, "ok");
    assert.deepEqual(observed.calls, [{ args: { query: "x" }, name: "pinar.list_sessions" }]);
    assert.deepEqual(observed.directCalls, [{ args: { query: "x" }, name: "pinar.list_sessions" }]);
  });

  test("script writes and out-of-catalog names never reach callTool", async () => {
    const restricted = [LIST_SESSIONS, API_KEYS, ADD_COMMENT];
    const { handlers, observed } = setup(restricted, new Set([LIST_SESSIONS.name]));
    const cases: Array<{ code: string; js: string }> = [
      { code: "write_refused", js: "return await pinar.addPinComment({ body: 'x' });" },
      { code: "invalid_call", js: "return await pinar.listApiKeys({});" },
      { code: "invalid_call", js: "return await pinar.dropEverything({});" },
    ];
    for (const item of cases) {
      const error = await handlers.callTool("pinar.execute", { js: item.js }).then(
        () => { throw new Error("a failed script must throw"); },
        (error) => error,
      );
      assert.equal(scriptErrorOf(error).code, item.code, item.js);
    }
    assert.deepEqual(observed.calls, []);
    assert.deepEqual(observed.directCalls, []);
  });

  test("administrative reads stay direct and never enter search or the script catalog", async () => {
    const adminTools = [
      tool("pinar.list_api_keys", "List API keys."),
      tool("pinar.list_api_key_audit", "List API key audit."),
      tool("pinar.list_collaborators", "List collaborators."),
    ];
    const tools = [LIST_SESSIONS, GET_MARKDOWN, ...adminTools, ADD_COMMENT];
    const eligible = new Set([LIST_SESSIONS.name, GET_MARKDOWN.name]);
    const { handlers, observed } = setup(tools, eligible);
    assert.deepEqual(handlers.tools.map((item) => item.name),
      ["pinar.search", "pinar.execute", ...adminTools.map((item) => item.name), ADD_COMMENT.name]);
    assert.equal(handlers.tools[2], adminTools[0]);

    const search = resultOf(await handlers.callTool("pinar.search", {}));
    assert.deepEqual(search.tools.map((item) => item.name), [LIST_SESSIONS.name, GET_MARKDOWN.name]);
    assert.doesNotMatch(search.declarations, /listApiKeys|listApiKeyAudit|listCollaborators/);

    for (const admin of adminTools) {
      const script = `return await pinar.${scriptNameFor(admin.name)}({});`;
      const error = await handlers.callTool("pinar.execute", { js: script }).then(
        () => { throw new Error("a failed script must throw"); },
        (error) => error,
      );
      assert.equal(scriptErrorOf(error).code, "invalid_call", script);
      await handlers.callTool(admin.name, {});
    }
    assert.deepEqual(observed.calls, []);
    assert.deepEqual(observed.directCalls, adminTools.map((item) => ({ args: {}, name: item.name })));
  });

  test("a direct read can also stay in the script catalog", async () => {
    const observed: Observed = { calls: [], directCalls: [], scriptCalls: [] };
    // A fresh array: the tool-list cache is keyed by array identity.
    const sharedTools = [...TOOLS];
    const shared = codeModeMcpHandlers({
      callTool: async (name, args) => {
        observed.directCalls.push({ args, name });
        return { ok: true };
      },
      directReads: [GET_MARKDOWN.name],
      isRead: (name) => READS.has(name),
      run: fakeRun(observed, sharedTools),
      tools: sharedTools,
    });
    assert.deepEqual(shared.tools.map((item) => item.name),
      ["pinar.search", "pinar.execute", GET_MARKDOWN.name, ADD_COMMENT.name, CREATE_PIN.name]);
    const search = resultOf(await shared.callTool("pinar.search", {}));
    assert.deepEqual(search.tools.map((item) => item.name), [LIST_SESSIONS.name, GET_MARKDOWN.name]);
    await shared.callTool(GET_MARKDOWN.name, { sessionId: "s1" });
    const result = await shared.callTool("pinar.execute", { js: "return await pinar.getSessionMarkdown({ sessionId: 's1' });" }) as CodeModeRunResult;
    assert.equal(result.status, "ok");
    assert.deepEqual(observed.directCalls, [
      { args: { sessionId: "s1" }, name: GET_MARKDOWN.name },
      { args: { sessionId: "s1" }, name: GET_MARKDOWN.name },
    ]);
  });

  test("a caller whose only read is shared directly gets no search or execute", async () => {
    const observed: Observed = { calls: [], directCalls: [], scriptCalls: [] };
    const boundaryTools = [GET_MARKDOWN, ADD_COMMENT];
    const handlers = codeModeMcpHandlers({
      callTool: async (name, args) => {
        observed.directCalls.push({ args, name });
        return { ok: true };
      },
      directReads: [GET_MARKDOWN.name],
      isRead: (name) => name === GET_MARKDOWN.name,
      run: fakeRun(observed, boundaryTools),
      tools: boundaryTools,
    });
    assert.deepEqual(handlers.tools.map((item) => item.name), [GET_MARKDOWN.name, ADD_COMMENT.name]);
    await handlers.callTool(GET_MARKDOWN.name, { sessionId: "s1" });
    await assert.rejects(() => handlers.callTool("pinar.search", {}), /NOT_FOUND/);
    await assert.rejects(() => handlers.callTool("pinar.execute", { js: "return 1;" }), /NOT_FOUND/);
    assert.deepEqual(observed.directCalls, [{ args: { sessionId: "s1" }, name: GET_MARKDOWN.name }]);
  });

  test("a key with no reads gets no search or execute, and writes still call through", async () => {
    const writes = [ADD_COMMENT];
    const { handlers, observed } = setup(writes, new Set<string>());
    assert.deepEqual(handlers.tools, writes);
    await assert.rejects(() => handlers.callTool("pinar.search", {}), /NOT_FOUND/);
    await assert.rejects(() => handlers.callTool("pinar.execute", { js: "return 1;" }), /NOT_FOUND/);
    await handlers.callTool("pinar.add_pin_comment", { body: "x" });
    assert.deepEqual(observed.directCalls, [{ args: { body: "x" }, name: "pinar.add_pin_comment" }]);
    await assert.rejects(() => handlers.callTool("pinar.list_sessions", {}), /NOT_FOUND/);
  });

  test("direct read calls are not advertised and direct write calls keep the old path", async () => {
    const { handlers, observed } = setup();
    await handlers.callTool("pinar.create_pin", { pinId: "p1" });
    assert.deepEqual(observed.directCalls, [{ args: { pinId: "p1" }, name: "pinar.create_pin" }]);
    await assert.rejects(() => handlers.callTool("pinar.list_sessions", {}), /NOT_FOUND/);
    assert.equal(observed.directCalls.length, 1);
  });
});

test("with a surface, the script catalog and search declarations carry the typed read outputs", async () => {
  const tools = [
    { description: "List sessions.", inputSchema: { properties: {}, type: "object" as const }, name: "pinar.list_sessions" },
    { description: "Create a batch.", inputSchema: { properties: {}, type: "object" as const }, name: "pinar.create_batch" },
  ];
  for (const [surface, type] of [["local", "PinarLocalListSessionsResult"], ["cloud", "PinarCloudListSessionsResult"]] as const) {
    const handlers = codeModeMcpHandlers({ callTool: async () => ({}), isRead: (name) => name === "pinar.list_sessions", surface, tools });
    const found = await handlers.callTool("pinar.search", { query: "sessions" }) as { declarations: string };
    assert.match(found.declarations, new RegExp(`"listSessions"\\([^)]*\\): Promise<${type}>;`), found.declarations);
  }
  const untyped = codeModeMcpHandlers({ callTool: async () => ({}), isRead: (name) => name === "pinar.list_sessions", tools });
  const plain = await untyped.callTool("pinar.search", {}) as { declarations: string };
  assert.match(plain.declarations, /"listSessions"\([^)]*\): Promise<unknown>;/, plain.declarations);
});

test("cloud lists no tools for an empty catalog and offers scripts for a write-only catalog", async () => {
  const callTool: McpProtocolHandlers["callTool"] = async (name) => ({ name });
  const empty = codeModeMcpHandlers({ callTool, isRead, surface: "cloud", tools: [] });
  assert.deepEqual(empty.tools, []);
  await assert.rejects(() => empty.callTool("pinar.search", {}), /NOT_FOUND/);
  await assert.rejects(() => empty.callTool("pinar.execute", { js: "return 1;" }), /NOT_FOUND/);

  const tools = [CREATE_PIN];
  const cloud = codeModeMcpHandlers({ callTool, isRead, surface: "cloud", tools });
  assert.equal(cloud.tools, codeModeMcpHandlers({ callTool, isRead, surface: "cloud", tools }).tools);
  assert.deepEqual(cloud.tools.map(({ name }) => name), ["pinar.search", "pinar.execute"]);
  await assert.rejects(() => cloud.callTool(CREATE_PIN.name, {}), /NOT_FOUND/);
  assert.deepEqual(await cloud.callTool("pinar.execute", { js: "return await pinar.createPin({});" }), {
    status: "ok", value: { name: CREATE_PIN.name }, hostCalls: 1, writes: 1,
  });
});

test("a Cloud deadline stops further mock writes while a dispatched write may finish", async () => {
  const deadline = new AbortController();
  const firstStarted = Promise.withResolvers<void>();
  const firstCompleted = Promise.withResolvers<void>();
  const releaseStorage = Promise.withResolvers<void>();
  const dispatches: string[] = [];
  const stored: string[] = [];
  const cloud = codeModeMcpHandlers({
    callTool: async (name, _args, signal) => {
      dispatches.push(name);
      if (name === CREATE_PIN.name) {
        assert.ok(signal);
        firstStarted.resolve();
        await releaseStorage.promise;
        assert.equal(signal.aborted, true);
        stored.push(name);
        firstCompleted.resolve();
      } else {
        stored.push(name);
      }
      return {};
    },
    isRead,
    surface: "cloud",
    tools: [CREATE_PIN, ADD_COMMENT],
  });
  const execution = cloud.callTool("pinar.execute", {
    js: "await pinar.createPin({}); await pinar.addPinComment({});",
  }, deadline.signal);
  try {
    await Promise.race([firstStarted.promise, execution.then(() => assert.fail("execution ended before the first dispatch"))]);
    deadline.abort();
    assert.deepEqual(stored, []);
    const error = await execution.then(
      () => { throw new Error("a failed script must throw"); },
      (error) => error,
    );
    assert.equal(scriptErrorOf(error).code, "aborted");
    assert.deepEqual(dispatches, [CREATE_PIN.name]);
  } finally {
    releaseStorage.resolve();
  }
  await firstCompleted.promise;
  assert.deepEqual(stored, [CREATE_PIN.name]);
});

test("a Local deadline stops a script before its next write", async () => {
  const deadline = new AbortController();
  const firstStarted = Promise.withResolvers<void>();
  const releaseWrite = Promise.withResolvers<void>();
  const firstCompleted = Promise.withResolvers<void>();
  const calls: string[] = [];
  const local = codeModeMcpHandlers({
    callTool: async (name, _args, signal) => {
      calls.push(name);
      firstStarted.resolve();
      await releaseWrite.promise;
      firstCompleted.resolve();
      assert.equal(signal?.aborted, true);
      return {};
    },
    isRead,
    surface: "local",
    tools: [CREATE_PIN, ADD_COMMENT],
  });
  const execution = local.callTool("pinar.execute", {
    js: "await pinar.createPin({}); await pinar.addPinComment({});",
  }, deadline.signal) as Promise<CodeModeRunResult>;

  try {
    await Promise.race([firstStarted.promise, execution.then(() => assert.fail("execution ended before the first dispatch"))]);
    deadline.abort();
    const error = await execution.then(
      () => { throw new Error("a failed script must throw"); },
      (error) => error,
    );
    assert.equal(scriptErrorOf(error).code, "aborted");
  } finally {
    releaseWrite.resolve();
    if (calls.length > 0) await firstCompleted.promise;
  }
  assert.deepEqual(calls, [CREATE_PIN.name]);
});
