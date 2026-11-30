import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { handleApiRequest, historyDatabase, resetLocalApiForTests } from "./api.local";
import { localAssistantDeps } from "./assistant/local-deps";
import type { CodeModeRunResult } from "./code-mode/executor";
import { LOCAL_MCP_INSTRUCTIONS, localMcpHandlers } from "./local-mcp";
import { handleMcpProtocolRequest } from "./mcp-protocol";
import { releaseClosedDatabases } from "../../tests/helpers/native-handles";

const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const EXPECTED_TOOLS = [
  "pinar.add_pin_comment",
  "pinar.conclude_pin",
  "pinar.create_batch",
  "pinar.create_collection",
  "pinar.create_pin",
  "pinar.create_project",
  "pinar.create_session",
  "pinar.delete_batch",
  "pinar.delete_collection",
  "pinar.delete_pin",
  "pinar.delete_pin_comment",
  "pinar.delete_project",
  "pinar.delete_session",
  "pinar.edit_pin_comment",
  "pinar.edit_pin_note",
  "pinar.finish_batch",
  "pinar.get_batch_markdown",
  "pinar.get_collection_markdown",
  "pinar.get_pin",
  "pinar.get_project_markdown",
  "pinar.get_session_markdown",
  "pinar.list_batches",
  "pinar.list_collections",
  "pinar.list_pin_comments",
  "pinar.list_pins",
  "pinar.list_projects",
  "pinar.list_sessions",
  "pinar.move_session",
  "pinar.rename_batch",
  "pinar.rename_collection",
  "pinar.rename_project",
  "pinar.reopen_pin",
  "pinar.reorder_collections",
  "pinar.reorder_projects",
  "pinar.reorder_sessions",
  "pinar.update_session",
];

let root = "";
let previousHome: string | undefined;
let previousMode: string | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function request(path: string, init: RequestInit = {}) {
  return handleApiRequest(new Request(`http://127.0.0.1:17373${path}`, init));
}

const MCP_ACCEPT = "application/json, text/event-stream";
const INITIALIZE_PARAMS = { capabilities: {}, clientInfo: { name: "pinar-local-test", version: "0.0.0" }, protocolVersion: "2025-11-25" };

let mcpSessionId: string | null = null;

async function ensureMcpSession() {
  if (mcpSessionId) return;
  const response = await request("/api/mcp", {
    body: JSON.stringify({ id: 0, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
    headers: { accept: MCP_ACCEPT, "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(response.status, 200, "MCP initialize must succeed");
  mcpSessionId = response.headers.get("mcp-session-id");
  assert.ok(mcpSessionId, "MCP initialize must return a session id");
}

async function callTool(name: string, argumentsValue: Record<string, unknown>, init: RequestInit = {}) {
  await ensureMcpSession();
  const response = await request("/api/mcp", {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/call", params: { arguments: argumentsValue, name } }),
    headers: { accept: MCP_ACCEPT, "content-type": "application/json", ...(mcpSessionId ? { "mcp-session-id": mcpSessionId } : {}) },
    method: "POST",
    ...init,
  });
  const body = (await response.json()) as Record<string, unknown>;
  const result = isRecord(body.result) ? body.result : {};
  const content = Array.isArray(result.content) ? result.content : [];
  const first = content[0];
  const text = isRecord(first) && typeof first.text === "string" ? first.text : "";
  return { isError: result.isError === true, response, rpcError: body.error, text };
}

async function listTools() {
  await ensureMcpSession();
  const response = await request("/api/mcp", {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/list" }),
    headers: { accept: MCP_ACCEPT, "content-type": "application/json", "mcp-session-id": mcpSessionId ?? "" },
    method: "POST",
  });
  const body = await response.text();
  assert.equal(response.status, 200, body);
  return (JSON.parse(body).result as {
    tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
  }).tools;
}

async function execute(js: string): Promise<CodeModeRunResult> {
  const result = await callTool("pinar.execute", { js });
  assert.equal(result.response.status, 200);
  assert.equal(result.isError, false, result.text);
  return JSON.parse(result.text) as CodeModeRunResult;
}

async function executeError(js: string): Promise<CodeModeRunResult> {
  const result = await callTool("pinar.execute", { js });
  assert.equal(result.response.status, 200);
  assert.equal(result.isError, true, result.text);
  const parsed = JSON.parse(result.text) as CodeModeRunResult;
  assert.equal(parsed.status, "error");
  return parsed;
}

async function seedSession(id: string) {
  const upload = await request("/api/shots", {
    body: JSON.stringify({
      id,
      image: VALID_PNG,
      page: { title: "MCP session", url: `https://example.test/${id}` },
      pins: [{ comment: "Original note", kind: "element", pinId: "pin_one" }],
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(upload.status, 201);
}

describe("local MCP endpoint", () => {
  beforeEach(async () => {
    previousHome = process.env.PINAR_HOME;
    root = await mkdtemp(join(tmpdir(), "pinar-local-mcp-"));
    process.env.PINAR_HOME = root;
    previousMode = process.env.PINAR_MCP_CODE_MODE;
    process.env.PINAR_MCP_CODE_MODE = "off";
    resetLocalApiForTests();
  });

  afterEach(async () => {
    resetLocalApiForTests();
    if (previousHome === undefined) delete process.env.PINAR_HOME;
    else process.env.PINAR_HOME = previousHome;
    mcpSessionId = null;
    if (previousMode === undefined) delete process.env.PINAR_MCP_CODE_MODE;
    else process.env.PINAR_MCP_CODE_MODE = previousMode;
    await releaseClosedDatabases();
    await rm(root, { force: true, recursive: true });
  });

  test("initialize keeps a local UUID session id without the portable prefix", async () => {
    const response = await request("/api/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json" },
      method: "POST",
    });
    assert.equal(response.status, 200);
    const session = response.headers.get("mcp-session-id") ?? "";
    assert.match(session, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(session.startsWith("pms1."), false);
    assert.equal((await response.json()).result.protocolVersion, "2025-11-25");
  });

  test("initialize reports the local instructions and keeps the Cloud default", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    const local = await request("/api/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json" },
      method: "POST",
    });
    assert.equal(local.status, 200);
    const localBody = (await local.json()) as Record<string, unknown>;
    const localResult = isRecord(localBody.result) ? localBody.result : {};
    assert.equal(localResult.instructions, LOCAL_MCP_INSTRUCTIONS);
    assert.match(String(localResult.instructions), /without login/);
    assert.match(String(localResult.instructions), /50 write attempts/);
    assert.match(String(localResult.instructions), /not transactional/);
    assert.doesNotMatch(String(localResult.instructions), /api keys?|scopes?/i);
    assert.match(String(localResult.instructions), /informational/);

    const cloudDefault = await handleMcpProtocolRequest(
      new Request("http://127.0.0.1:17373/api/mcp", {
        body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
        headers: { accept: MCP_ACCEPT, "content-type": "application/json" },
        method: "POST",
      }),
      { callTool: async () => ({}), tools: [] },
    );
    assert.equal(cloudDefault.status, 200);
    const cloudBody = (await cloudDefault.json()) as Record<string, unknown>;
    const cloudResult = isRecord(cloudBody.result) ? cloudBody.result : {};
    assert.equal(
      cloudResult.instructions,
      "Pinar Cloud tools act only within the authenticated user's current permissions.",
    );
  });

  test("exposes exactly the thirty-six decided tools and requires POST", async () => {
    await ensureMcpSession();
    const list = await request("/api/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/list" }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json", "mcp-session-id": mcpSessionId ?? "" },
      method: "POST",
    });
    assert.equal(list.status, 200);
    const body = (await list.json()) as Record<string, unknown>;
    const result = isRecord(body.result) ? body.result : {};
    const tools = Array.isArray(result.tools) ? result.tools : [];
    assert.deepEqual(tools.map((tool) => (isRecord(tool) && tool.name ? String(tool.name) : "")).sort(), EXPECTED_TOOLS);

    const get = await request("/api/mcp", { method: "GET" });
    assert.equal(get.status, 405);
  });

  test("serves the pin conversation and note with no credentials over loopback", async () => {
    await seedSession("mcp_comment_session");

    const sessions = await callTool("pinar.list_sessions", { query: "mcp_comment_session" });
    assert.equal(sessions.response.status, 200);
    assert.equal(sessions.isError, false);
    const sessionPage = JSON.parse(sessions.text) as { sessions: Array<Record<string, unknown>> };
    assert.deepEqual(sessionPage.sessions.map((session) => session.id), ["mcp_comment_session"]);

    const markdown = await callTool("pinar.get_session_markdown", { sessionId: "mcp_comment_session" });
    assert.equal(markdown.isError, false);
    assert.match(markdown.text, /Original note/);

    const added = await callTool("pinar.add_pin_comment", {
      agentName: "Grok",
      body: "Investigating the CTA",
      pinId: "pin_one",
      sessionId: "mcp_comment_session",
    });
    assert.equal(added.response.status, 200);
    assert.equal(added.isError, false);
    const addedComment = (JSON.parse(added.text) as { comment: Record<string, unknown> }).comment;
    assert.equal(addedComment.actorType, "agent");
    assert.equal(addedComment.actorLabel, "Grok");
    assert.equal(addedComment.body, "Investigating the CTA");
    const commentId = String(addedComment.id);
    const createdAt = String(addedComment.createdAt);

    const human = await callTool("pinar.add_pin_comment", {
      body: "A human reply",
      pinId: "pin_one",
      sessionId: "mcp_comment_session",
    });
    const humanComment = (JSON.parse(human.text) as { comment: Record<string, unknown> }).comment;
    assert.equal(humanComment.actorType, "human");
    assert.equal(humanComment.actorLabel, "Local");

    const listed = await callTool("pinar.list_pin_comments", { pinId: "pin_one", sessionId: "mcp_comment_session" });
    const listedBody = JSON.parse(listed.text) as { comments: Array<Record<string, unknown>> };
    assert.deepEqual(listedBody.comments.map((comment) => comment.actorType), ["agent", "human"]);
    assert.deepEqual(listedBody.comments.map((comment) => comment.body), ["Investigating the CTA", "A human reply"]);

    const edited = await callTool("pinar.edit_pin_comment", {
      body: "Investigating the CTA (v2)",
      commentId,
      pinId: "pin_one",
      sessionId: "mcp_comment_session",
    });
    const editedComment = (JSON.parse(edited.text) as { comment: Record<string, unknown> }).comment;
    assert.equal(editedComment.id, commentId);
    assert.equal(editedComment.createdAt, createdAt);
    assert.equal(editedComment.body, "Investigating the CTA (v2)");
    assert.equal(editedComment.actorLabel, "Grok");

    const note = await callTool("pinar.edit_pin_note", {
      comment: "Edited original note",
      pinId: "pin_one",
      sessionId: "mcp_comment_session",
    });
    const noteBody = JSON.parse(note.text) as { ok: boolean; pin: Record<string, unknown> };
    assert.equal(noteBody.ok, true);
    assert.equal(noteBody.pin.comment, "Edited original note");
    const markdownAfter = await callTool("pinar.get_session_markdown", { sessionId: "mcp_comment_session" });
    assert.match(markdownAfter.text, /Edited original note/);
  });

  test("rejects hostile origins, invalid payloads, and cross references", async () => {
    await seedSession("mcp_hostile_session");

    const hostile = await callTool("pinar.list_sessions", {}, { headers: { origin: "https://evil.example" } });
    assert.equal(hostile.response.status, 401);

    const emptyBody = await callTool("pinar.add_pin_comment", {
      body: "   ",
      pinId: "pin_one",
      sessionId: "mcp_hostile_session",
    });
    assert.equal(emptyBody.isError, true);
    assert.equal(emptyBody.text, "Invalid payload");

    const overlongBody = await callTool("pinar.add_pin_comment", {
      body: "x".repeat(2001),
      pinId: "pin_one",
      sessionId: "mcp_hostile_session",
    });
    assert.equal(overlongBody.isError, true);
    assert.equal(overlongBody.text, "Invalid payload");

    const missingSession = await callTool("pinar.list_pin_comments", { pinId: "pin_one", sessionId: "nope" });
    assert.equal(missingSession.isError, true);
    assert.equal(missingSession.text, "Session not found");

    const missingPin = await callTool("pinar.list_pin_comments", { pinId: "pin_missing", sessionId: "mcp_hostile_session" });
    assert.equal(missingPin.isError, true);
    assert.equal(missingPin.text, "Pin not found");

    const missingComment = await callTool("pinar.edit_pin_comment", {
      body: "New body",
      commentId: "does_not_exist",
      pinId: "pin_one",
      sessionId: "mcp_hostile_session",
    });
    assert.equal(missingComment.isError, true);
    assert.equal(missingComment.text, "Resource not found");

    const missingMarkdown = await callTool("pinar.get_session_markdown", { sessionId: "nope" });
    assert.equal(missingMarkdown.isError, true);
    assert.equal(missingMarkdown.text, "Session not found");

    const longAgentName = await callTool("pinar.add_pin_comment", {
      agentName: "a".repeat(65),
      body: "Body",
      pinId: "pin_one",
      sessionId: "mcp_hostile_session",
    });
    assert.equal(longAgentName.isError, true);
    assert.match(longAgentName.text, /Input validation error/);
  });

  test("the assistant still calls local reads by their original names in default code mode", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    await seedSession("mcp_shared_handler_session");
    const origin = "http://127.0.0.1:17373";
    const handlers = localMcpHandlers(historyDatabase(), origin);
    assert.deepEqual(handlers.tools.map((tool) => tool.name).sort(), EXPECTED_TOOLS);
    assert.deepEqual((await listTools()).map(({ name }) => name), ["pinar.search", "pinar.execute"]);
    const assistant = localAssistantDeps(new Request(`${origin}/api/assistant/status`));
    const listed = await assistant.toolHost.callTool("pinar.list_sessions", {
      query: "mcp_shared_handler_session",
    }) as { sessions: Array<{ id: string }> };
    assert.deepEqual(listed.sessions.map((session) => session.id), ["mcp_shared_handler_session"]);
  });

  test("code mode is on when unset and for any value except exactly off", async () => {
    for (const value of [undefined, "", "true", "on", "OFF", "off "]) {
      if (value === undefined) delete process.env.PINAR_MCP_CODE_MODE;
      else process.env.PINAR_MCP_CODE_MODE = value;
      const tools = await listTools();
      assert.deepEqual(tools.map(({ name }) => name), ["pinar.search", "pinar.execute"], String(value));
      for (const { description, inputSchema } of tools) {
        assert.equal(inputSchema.additionalProperties, false);
        assert.doesNotMatch(description, /api keys?|scopes?/i);
      }
    }
    process.env.PINAR_MCP_CODE_MODE = "off";
    mcpSessionId = null;
    assert.deepEqual((await listTools()).map(({ name }) => name).sort(), EXPECTED_TOOLS);
  });

  test("code mode discovers writes and keeps local typed read declarations", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    const result = await callTool("pinar.search", {});
    assert.equal(result.isError, false, result.text);
    const catalog = JSON.parse(result.text) as { declarations: string; tools: Array<{ name: string; scriptName: string }> };
    assert.deepEqual(catalog.tools.map(({ name }) => name).sort(), EXPECTED_TOOLS);
    assert.equal(catalog.tools.find(({ name }) => name === "pinar.create_collection")?.scriptName, "createCollection");
    assert.match(catalog.declarations, /"listSessions"\([^)]*\): Promise<PinarLocalListSessionsResult>;/);
    const project = historyDatabase().createProject("Direct calls");
    const direct = await callTool("pinar.create_collection", { projectId: project.id, name: "Not created" });
    assert.ok(isRecord(direct.rpcError), "expected a JSON-RPC error for a direct write");
    assert.deepEqual(historyDatabase().listCollections(project.id), []);
  });

  test("a script creates and renames a collection with two completed writes", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    const { id: projectId } = historyDatabase().createProject("Script project");
    const result = await execute(`
      const { collection } = await pinar.createCollection({ projectId: ${JSON.stringify(projectId)}, name: "First name" });
      const renamed = await pinar.renameCollection({ collectionId: collection.id, name: "New name" });
      return renamed.collection.name;
    `);
    assert.deepEqual(result, { status: "ok", value: "New name", hostCalls: 2, writes: 2 });
    assert.deepEqual(historyDatabase().listCollections(projectId).map(({ name }) => name), ["New name"]);
  });

  test("script comments keep informational agent attribution and are readable in the same run", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    await seedSession("mcp_script_comment");
    const result = await execute(`
      await pinar.addPinComment({
        sessionId: "mcp_script_comment", pinId: "pin_one", body: "Script comment", agentName: "Local agent",
      });
      const { comments } = await pinar.listPinComments({ sessionId: "mcp_script_comment", pinId: "pin_one" });
      return comments.map(({ actorType, actorLabel, body }) => ({ actorType, actorLabel, body }));
    `);
    assert.deepEqual(result, {
      status: "ok", value: [{ actorType: "agent", actorLabel: "Local agent", body: "Script comment" }],
      hostCalls: 2, writes: 1,
    });
  });

  test("the fiftieth write succeeds and the fifty-first is refused", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    for (const attempts of [50, 51]) {
      const { id: projectId } = historyDatabase().createProject(`Budget ${attempts}`);
      const result = attempts === 50
        ? await execute(`
        for (let index = 0; index < ${attempts}; index++) {
          await pinar.createCollection({ projectId: ${JSON.stringify(projectId)}, name: "Collection " + index });
        }
        return "done";
      `)
        : await executeError(`
        for (let index = 0; index < ${attempts}; index++) {
          await pinar.createCollection({ projectId: ${JSON.stringify(projectId)}, name: "Collection " + index });
        }
        return "done";
      `);
      assert.equal(result.status, attempts === 50 ? "ok" : "error", JSON.stringify(result));
      if (result.status === "error") assert.equal(result.code, "write_limit");
      assert.equal(result.hostCalls, attempts);
      assert.equal(result.writes, 50);
      const names = historyDatabase().listCollections(projectId).map(({ name }) => name);
      assert.equal(names.length, 50);
      assert.ok(names.includes("Collection 49"));
      assert.ok(!names.includes("Collection 50"));
    }
  });

  test("a failed write preserves and reports the earlier completed write", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    const { id: projectId } = historyDatabase().createProject("Failure project");
    const result = await executeError(`
      await pinar.createCollection({ projectId: ${JSON.stringify(projectId)}, name: "Kept" });
      await pinar.renameCollection({ collectionId: "missing", name: "Missing" });
      await pinar.createCollection({ projectId: ${JSON.stringify(projectId)}, name: "Never written" });
    `);
    assert.equal(result.status, "error");
    assert.equal(result.code, "script_error");
    assert.equal(result.hostCalls, 2);
    assert.equal(result.writes, 1);
    assert.deepEqual(historyDatabase().listCollections(projectId).map(({ name }) => name), ["Kept"]);
  });

  test("instructions name every key a failing script result really carries", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    const failure = await callTool("pinar.execute", {
      js: 'return await pinar.renameCollection({ collectionId: "missing", name: "Missing" });',
    });
    assert.equal(failure.isError, true, failure.text);
    const payload = JSON.parse(failure.text) as Record<string, unknown>;
    assert.equal(payload.status, "error");
    const keys = Object.keys(payload).sort();
    assert.deepEqual(keys, ["code", "hostCalls", "message", "status", "writes"]);
    // The comparison runs on the instructions the surface really serves: extract the documented
    // JSON object from the code-mode handshake and require exactly the keys the real failure
    // payload carries, so dropping a key from either side fails.
    const handshake = await request("/api/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json" },
      method: "POST",
    });
    assert.equal(handshake.status, 200);
    const initialized = (await handshake.json()) as Record<string, unknown>;
    assert.ok(isRecord(initialized.result), "the handshake carries a result");
    assert.equal(typeof initialized.result.instructions, "string", "the handshake carries instructions");
    const instructions = initialized.result.instructions as string;
    assert.match(instructions, /isError/);
    const documented = instructions.match(/A failed script returns a tool result with isError whose text is JSON \{([^}]*)\}/);
    assert.ok(documented, "the served instructions document the script-failure JSON object");
    assert.deepEqual(documented[1].split(",").sort(), keys);
    assert.ok(!instructions.includes("reports script errors in its result"));

    // Classic mode (no code mode) keeps its pre-code-mode instructions byte-identical.
    process.env.PINAR_MCP_CODE_MODE = "off";
    mcpSessionId = null;
    const classic = await request("/api/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json" },
      method: "POST",
    });
    assert.equal(classic.status, 200);
    const classicBody = (await classic.json()) as Record<string, unknown>;
    assert.equal(
      (isRecord(classicBody.result) ? classicBody.result.instructions : undefined) ?? null,
      "Pinar Local tools read and write on this computer over loopback without login. Agent authorship via agentName, where accepted, is informational.",
    );
  });

  test("code mode rejects a browser origin outside loopback", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    const response = await request("/api/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: INITIALIZE_PARAMS }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json", origin: "https://example.test" },
      method: "POST",
    });
    assert.equal(response.status, 401);
  });

  test("code mode rejects empty and oversized scripts before execution", async () => {
    delete process.env.PINAR_MCP_CODE_MODE;
    for (const js of ["", "x".repeat(20_001)]) {
      const result = await callTool("pinar.execute", { js });
      assert.equal(result.isError, true, result.text);
      assert.match(result.text, /validation/i);
    }
  });
});
