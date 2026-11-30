import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, test } from "node:test";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { createClient } from "@libsql/client";
import {
  handleCloudApiRequest,
  resetCloudMemoryStateForTests,
  seedCloudWebSessionForTests,
  type CloudEnv,
} from "../cloud-api";
import { runtimeEnv } from "../cloud-env";
import { createLibsqlD1 } from "../edger/libsql-d1";
import { edgerCloudEnv } from "../edger/env";
import { ASSISTANT_SYSTEM_PROMPT } from "./prompt";
import {
  cloudAssistantStore,
  resetCloudAssistantMemoryForTests,
} from "./store-cloud";
import { ASSISTANT_TURN_ABANDONED_AFTER_MS, type AssistantMessage, type AssistantStore } from "./store";
import { ASSISTANT_CHAIN_METADATA_KEY } from "./chain";
import { ASSISTANT_PROPOSAL_CLAIM_NOTICE, ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED } from "./claims";
import {
  ASSISTANT_TURN_CLIENT_CANCELLED,
  handleAssistantRequest,
  type AssistantRequestDeps,
  type AssistantStatus,
  type AssistantTurnCharge,
  type AssistantTurnReservation,
} from "./http";
import { ASSISTANT_EXECUTING_STALE_MS, ASSISTANT_PROPOSAL_TTL_MS } from "./proposals";
import { encodeAssistantTurnTerminal } from "../../lib/assistant-turn-terminal";
import { fakeTurnClock, pushableStream, settleIo } from "./deadline.test-helpers";
import { ASSISTANT_TURN_STOP_POLL_MS } from "./turn";
import {
  FIXTURE_ID_PREFIX,
  fixtureHost,
  fixtureReader,
  fixtureWorld,
  worldView,
  type FixtureHost,
  type FixtureWorld,
} from "./proposals.test-helpers";
import type { AssistantStateReader } from "./state-reader";
import type { AssistantToolHost } from "./tools";

// ---------- mock model helpers (same vocabulary as turn.test.ts) ----------

type ModelPart = { [key: string]: unknown };

function modelStream(parts: ModelPart[]): ReadableStream<unknown> {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < parts.length) {
        controller.enqueue(parts[index++]);
      } else {
        controller.close();
      }
    },
  });
}

// The mock part vocabulary is the v4 stream-part shape; the cast is only at
// this boundary (ai/test types the stream with the provider's part union).
function mockModel(doStream: () => { stream: ReadableStream<unknown> }): LanguageModel {
  return new MockLanguageModelV4({
    doStream: doStream as unknown as MockLanguageModelV4["doStream"],
    modelId: "mock",
  });
}

const usage = (inputTokens: number, outputTokens: number) => ({
  inputTokens: { cacheRead: undefined, cacheWrite: undefined, noCache: undefined, total: inputTokens },
  outputTokens: { reasoning: undefined, text: undefined, total: outputTokens },
});
const finish = (unified: "stop" | "tool-calls", inputTokens = 3, outputTokens = 5) => ({
  finishReason: { raw: unified, unified },
  type: "finish",
  usage: usage(inputTokens, outputTokens),
});
const textParts = (delta: string) => [
  { id: "t1", type: "text-start" },
  { delta, id: "t1", type: "text-delta" },
  { id: "t1", type: "text-end" },
];
const toolCallPart = (toolCallId: string, toolName: string, input: unknown) => ({
  input: JSON.stringify(input),
  toolCallId,
  toolName,
  type: "tool-call",
});

function textModel(text: string): LanguageModel {
  return mockModel(() => ({ stream: modelStream([...textParts(text), finish("stop")]) }));
}

// Errors the stream immediately (provider failure).
function failingModel(): LanguageModel {
  return mockModel(() => ({
    stream: new ReadableStream<unknown>({
      start(controller) {
        controller.error(new Error("provider down"));
      },
    }),
  }));
}

// Emits its parts only after the gate resolves (a slow, controllable turn).
function gatedModel(gate: Promise<void>): LanguageModel {
  return mockModel(() => ({
    stream: new ReadableStream<unknown>({
      async start(controller) {
        await gate;
        for (const part of [...textParts("resposta"), finish("stop")]) controller.enqueue(part);
        controller.close();
      },
    }),
  }));
}

// Records the prompt (unified messages) each doStream call receives.
function promptCapturingModel(captured: unknown[][], make: () => { stream: ReadableStream<unknown> }): LanguageModel {
  return new MockLanguageModelV4({
    doStream: ((args: { prompt: unknown[] }) => {
      captured.push(args.prompt);
      return make();
    }) as unknown as MockLanguageModelV4["doStream"],
    modelId: "mock",
  });
}

// The roles/texts of a captured prompt, without the system message. Tool
// parts have no text; they are asserted with promptMessages when relevant.
function promptConversation(prompt: unknown[]): { role: string; text: string }[] {
  return (prompt as Array<{ content: unknown; role: string }>)
    .filter((message) => message.role !== "system")
    .map((message) => ({
      role: message.role,
      text: Array.isArray(message.content)
        ? message.content
          .filter((part) => typeof (part as { text?: unknown }).text === "string")
          .map((part) => String((part as { text: string }).text))
          .join("")
        : String(message.content),
    }));
}

// Drops the SDK's explicit undefined fields from a captured content part.
function compactPart(part: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(part).filter(([, value]) => value !== undefined));
}

// A captured prompt as role + content parts, without the system message.
function promptMessages(prompt: unknown[]): { content: Record<string, unknown>[]; role: string }[] {
  return (prompt as Array<{ content: unknown; role: string }>)
    .filter((message) => message.role !== "system")
    .map((message) => ({
      content: Array.isArray(message.content)
        ? message.content as Record<string, unknown>[]
        : [{ text: message.content, type: "text" }],
      role: message.role,
    }));
}

// ---------- OpenAI-compatible wire helpers (versioned replay) ----------

// A Chat Completions SSE answer: optional assistant text followed by an
// optional pinar_ask tool call, ending on the matching finish reason. This
// drives the real adapter in models.ts, not an injected SDK mock.
function openAiCompletion({ text, tool, toolId = "wire-call" }: { text?: string; tool?: unknown; toolId?: string } = {}): Response {
  const deltas: Record<string, unknown>[] = [];
  if (text) deltas.push({ content: text, role: "assistant" });
  if (tool) {
    deltas.push({ role: "assistant", tool_calls: [{
      function: { arguments: JSON.stringify(tool), name: "pinar_ask" },
      id: toolId,
      index: 0,
      type: "function",
    }] });
  }
  const chunks = [
    ...deltas.map((delta) => ({ delta, finish_reason: null })),
    { delta: {}, finish_reason: tool ? "tool_calls" : "stop" },
  ];
  const sse = chunks.map((choice) => "data: " + JSON.stringify({
    choices: [{ index: 0, ...choice }],
    id: "fixture-chat",
    model: "fixture",
    usage: choice.finish_reason ? { completion_tokens: 5, prompt_tokens: 3, total_tokens: 8 } : undefined,
  }) + "\n\n").join("") + "data: [DONE]\n\n";
  return new Response(sse, { headers: { "content-type": "text/event-stream" } });
}

// Records every outbound Chat Completions body and plays canned responses.
function recordingFetch(responses: Array<() => Response> = []) {
  const bodies: Record<string, unknown>[] = [];
  let index = 0;
  const fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const respond = responses[Math.min(index++, responses.length - 1)];
    return respond();
  }) as typeof fetch;
  return { bodies, fetch };
}

// The non-system messages of an outbound Chat Completions body.
function chatMessages(body: Record<string, unknown>): Array<Record<string, unknown>> {
  return (body.messages as Array<Record<string, unknown>>).filter((message) => message.role !== "system");
}

// The assistant tool call and adjacent tool result for one replayed row,
// found by the call id the route derives from the stored message id.
function chatPairFor(body: Record<string, unknown>, messageId: string) {
  const messages = chatMessages(body);
  const callId = `${messageId}_ask`;
  const assistant = messages.find((message) =>
    message.role === "assistant"
    && Array.isArray(message.tool_calls)
    && message.tool_calls.some((call: Record<string, unknown>) => call.id === callId));
  const tool = messages.find((message) => message.role === "tool" && message.tool_call_id === callId);
  return { assistant, tool };
}

// ---------- deps and request helpers ----------

const NOW = Date.UTC(2026, 0, 1);
const FAKE_ENDPOINT = { baseUrl: "http://127.0.0.1:9", kind: "openai-compatible" as const, model: "mock", thinkingControl: false };

function makeDeps(
  overrides: {
    model?: AssistantRequestDeps["model"];
    now?: () => Date;
    rateLimitTurn?: () => Promise<boolean>;
    reader?: AssistantStateReader;
    status?: () => Promise<AssistantStatus>;
    toolHost?: AssistantToolHost;
    writeHost?: AssistantToolHost;
  } = {},
) {
  let ticks = 0;
  const now = overrides.now ?? (() => new Date(NOW + ++ticks * 1_000));
  const store: AssistantStore = cloudAssistantStore({}, "u1");
  const deps: AssistantRequestDeps = {
    endpoint: async () => FAKE_ENDPOINT,
    now,
    reader: overrides.reader ?? fixtureReader(fixtureWorld()),
    status: overrides.status ?? (async () => ({ available: true, reason: null })),
    store,
    surface: "local",
    toolHost: overrides.toolHost ?? { callTool: async () => ({ sessions: [] }) },
    writeHost: overrides.writeHost ?? {
      callTool: async () => {
        throw new Error("this test has no write host");
      },
    },
    ...(overrides.model ? { model: overrides.model } : {}),
    ...(overrides.rateLimitTurn ? { rateLimitTurn: overrides.rateLimitTurn } : {}),
  };
  return { deps, store };
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`http://127.0.0.1:17373${path}`, init);
}

async function postTurn(deps: AssistantRequestDeps, body: string | Record<string, unknown>): Promise<Response> {
  return handleAssistantRequest(
    request("/api/assistant/turn", {
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST",
    }),
    deps,
  );
}

async function readSse(response: Response): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    body += decoder.decode(value, { stream: true });
  }
  return body;
}

function sseDataParts(body: string): Record<string, unknown>[] {
  return body
    .split("\n")
    .filter((line) => line.startsWith("data: ") && line.slice(6) !== "[DONE]")
    .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
}

// The thread id carried by the first part of a turn stream.
function threadIdFromTurn(body: string): string {
  const first = sseDataParts(body)[0];
  assert.equal(first.type, "data-thread");
  return String((first.data as { id: string }).id);
}

async function waitFor<T>(what: () => T | null | Promise<T | null>, timeoutMs = 3_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await what();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting for the store");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const T1 = "ath_aaaaaaaaaaaaaaaaaaaaaaaa";
const T2 = "ath_bbbbbbbbbbbbbbbbbbbbbbbb";
const T3 = "ath_cccccccccccccccccccccccc";
const ISO = (seconds: number) => new Date(NOW + seconds * 1_000).toISOString();

beforeEach(() => {
  resetCloudAssistantMemoryForTests();
});

describe("assistant http handler", () => {
  test("returns null for paths outside the assistant namespace", async () => {
    const { deps } = makeDeps();
    assert.equal(await handleAssistantRequest(request("/api/other"), deps), null);
    assert.equal(await handleAssistantRequest(request("/api"), deps), null);
  });

  test("unavailable status: requires_pro gives 403, the rest 503", async () => {
    for (const [reason, status, code] of [
      ["requires_pro", 403, "assistant_requires_pro"],
      ["not_configured", 503, "assistant_unavailable"],
      ["disabled", 503, "assistant_unavailable"],
    ] as const) {
      const { deps } = makeDeps({ status: async () => ({ available: false, reason: reason }) });
      const response = await postTurn(deps, { text: "oi" });
      assert.equal(response.status, status, `reason ${reason}`);
      const body = (await response.json()) as { code: string; error: string };
      assert.equal(body.code, code, `reason ${reason}`);
      assert.ok(body.error);
    }
    // The status route itself always answers 200 with the reason.
    const { deps } = makeDeps({ status: async () => ({ available: false, reason: "not_configured" }) });
    const statusResponse = await handleAssistantRequest(request("/api/assistant/status"), deps);
    assert.equal(statusResponse.status, 200);
    assert.deepEqual(await statusResponse.json(), { available: false, reason: "not_configured", surface: "local" });
  });

  test("a null endpoint gives 503 and the thread is released for the next turn", async () => {
    const { deps, store } = makeDeps({ model: () => textModel("ok") });
    await store.createThread({ id: T2, now: ISO(0), title: "sem endpoint" });
    const noEndpoint = await postTurn({ ...deps, endpoint: async () => null }, { threadId: T2, text: "oi" });
    assert.equal(noEndpoint.status, 503);
    assert.equal((await noEndpoint.json()).code, "assistant_unavailable");
    // The thread is free: the next turn proceeds (no 409 left behind).
    const again = await postTurn(deps, { threadId: T2, text: "de novo" });
    assert.equal(again.status, 200);
    await readSse(again);
    await waitFor(() =>
      store.listMessages(T2, { limit: 10 }).then((items) => (items.length === 3 ? items : null)),
    );
  });

  test("invalid body gives 400 in the four cases", async () => {
    const invalidBodies: Array<[string, string]> = [
      ["JSON that is not an object", "hello"],
      ["not JSON at all", "{nope"],
      ["empty trimmed text", JSON.stringify({ text: "   " })],
      ["text above 8,000 characters", JSON.stringify({ text: "a".repeat(8_001) })],
    ];
    for (const [label, body] of invalidBodies) {
      const { deps } = makeDeps();
      const response = await postTurn(deps, body);
      assert.equal(response.status, 400, label);
      assert.equal((await response.json()).code, "invalid_request", label);
    }
    // threadId present but not matching the pattern.
    const { deps } = makeDeps();
    const badThreadId = await postTurn(deps, { text: "oi", threadId: "not-a-thread" });
    assert.equal(badThreadId.status, 400);
    assert.equal((await badThreadId.json()).code, "invalid_request");
    // Body above 64 KB.
    const { deps: largeDeps } = makeDeps();
    const large = await postTurn(largeDeps, JSON.stringify({ text: "a".repeat(70_000) }));
    assert.equal(large.status, 400);
    assert.equal((await large.json()).code, "invalid_request");
  });

  test("rateLimitTurn false gives 429; true proceeds", async () => {
    const { deps } = makeDeps({ model: () => textModel("ok"), rateLimitTurn: async () => false });
    const limited = await postTurn(deps, { text: "oi" });
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).code, "assistant_rate_limited");

    const { deps: allowed, store } = makeDeps({ model: () => textModel("ok"), rateLimitTurn: async () => true });
    const response = await postTurn(allowed, { text: "oi" });
    assert.equal(response.status, 200);
    const body = await readSse(response);
    const id = threadIdFromTurn(body);
    await waitFor(() =>
      store.listMessages(id, { limit: 10 }).then((messages) => (messages.length === 2 ? messages : null)),
    );
  });

  test("a turn on a new thread creates the thread, starts with data-thread, and stores both messages", async () => {
    const { deps, store } = makeDeps({ model: () => textModel("Duas sessões.") });
    const response = await postTurn(deps, { text: "Olá, Pinar" });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    assert.equal(response.headers.get("cache-control"), "no-store", "the answer stream is never stored");
    const body = await readSse(response);
    const id = threadIdFromTurn(body);
    const first = sseDataParts(body)[0];
    assert.ok(typeof first.data === "object" && first.data !== null && "turnId" in first.data);
    assert.deepEqual(first, { data: { id, title: "Olá, Pinar", turnId: first.data.turnId }, type: "data-thread" });
    assert.ok(body.includes("Duas sessões."));

    const messages = await waitFor(() =>
      store.listMessages(id, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    assert.deepEqual(
      messages.map((message) => ({ role: message.role, status: message.status, text: message.text })),
      [
        { role: "user", status: "final", text: "Olá, Pinar" },
        { role: "assistant", status: "final", text: "Duas sessões." },
      ],
    );
    const thread = await store.getThread(id);
    assert.ok(thread);
    assert.equal(thread.title, "Olá, Pinar");
  });

  test("a turn whose model fails stores the assistant message with status error and the code", async () => {
    const { deps, store } = makeDeps({ model: () => failingModel() });
    const response = await postTurn(deps, { text: "oi" });
    assert.equal(response.status, 200);
    const body = await readSse(response);
    const parts = sseDataParts(body);
    const errorPart = parts.find((part) => part.type === "error");
    assert.ok(errorPart, "the stream carries an error part");
    assert.equal(errorPart.errorText, JSON.stringify({ code: "ASSISTANT_STREAM_FAILED", phase: "model", retryable: true }));
    assert.ok(!body.includes("provider down"), "the provider message never crosses the stream");
    const id = threadIdFromTurn(body);

    const messages = await waitFor(() =>
      store.listMessages(id, { limit: 10 }).then((items) =>
        items.length === 2 && items[1].status === "error" ? items : null,
      ),
    );
    assert.deepEqual(
      messages.map((message) => ({ errorCode: message.errorCode, role: message.role, status: message.status, text: message.text })),
      [
        { errorCode: null, role: "user", status: "final", text: "oi" },
        { errorCode: "ASSISTANT_STREAM_FAILED", role: "assistant", status: "error", text: "" },
      ],
    );
  });

  test("the history of an existing thread reaches the model", async () => {
    const { deps, store } = makeDeps();
    // Turn 1 on a fresh thread.
    const firstTurn = await postTurn({ ...deps, model: () => textModel("resposta um") }, { text: "primeira pergunta" });
    assert.equal(firstTurn.status, 200);
    const firstId = threadIdFromTurn(await readSse(firstTurn));
    await waitFor(() =>
      store.listMessages(firstId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );

    // Turn 2 on the same thread, with a model that captures its prompt.
    const captured: unknown[][] = [];
    const turnTwo = await postTurn(
      { ...deps, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("resposta dois"), finish("stop")]) })) },
      { threadId: firstId, text: "segunda pergunta" },
    );
    assert.equal(turnTwo.status, 200);
    await readSse(turnTwo);
    await waitFor(() =>
      store.listMessages(firstId, { limit: 10 }).then((items) => (items.length === 4 ? items : null)),
    );

    assert.equal(captured.length, 1);
    const prompt = captured[0] as Array<{ content: unknown; role: string }>;
    assert.equal((prompt[0] as { role: string }).role, "system");
    assert.equal(String((prompt[0] as { content: unknown }).content), ASSISTANT_SYSTEM_PROMPT);
    assert.deepEqual(promptConversation(prompt), [
      { role: "user", text: "primeira pergunta" },
      { role: "assistant", text: "resposta um" },
      { role: "user", text: "segunda pergunta" },
    ]);
  });

  test("a second concurrent turn on the same thread gives 409 and the thread is released after", async () => {
    const { deps, store } = makeDeps();
    // Create the thread with an immediate turn.
    const setup = await postTurn({ ...deps, model: () => textModel("setup") }, { text: "thread setup" });
    assert.equal(setup.status, 200);
    const threadId = threadIdFromTurn(await readSse(setup));
    await waitFor(() =>
      store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );

    // Turn A is gated; turn B on the same thread must be refused while A runs.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const turnA = await postTurn({ ...deps, model: () => gatedModel(gate) }, { threadId, text: "em andamento" });
    assert.equal(turnA.status, 200);
    const turnB = await postTurn(deps, { threadId, text: "na fila" });
    assert.equal(turnB.status, 409);
    const denied = (await turnB.json()) as { code: string; error: string };
    assert.equal(denied.code, "turn_in_progress");
    assert.ok(denied.error);

    // The user message of the refused turn was not persisted.
    const during = await store.listMessages(threadId, { limit: 10 });
    assert.deepEqual(
      during.map((message) => message.text),
      ["thread setup", "setup", "em andamento"],
    );

    // Release A; once its answer is stored the thread is free again.
    release();
    await readSse(turnA);
    await waitFor(() =>
      store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 4 ? items : null)),
    );
    const turnC = await postTurn({ ...deps, model: () => textModel("liberado") }, { threadId, text: "de novo" });
    assert.equal(turnC.status, 200);
    await readSse(turnC);
  });

  test("threads: pagination, detail, and delete (200 then 404)", async () => {
    const { deps, store } = makeDeps();
    await store.createThread({ id: T1, now: ISO(0), title: "t1" });
    await store.appendMessage({
      ask: null,
      createdAt: ISO(10),
      errorCode: null,
      id: "amg_111111111111111111111111",
      role: "user",
      status: "final",
      text: "pergunta",
      threadId: T1,
    });
    await store.appendMessage({
      ask: null,
      createdAt: ISO(20),
      errorCode: null,
      id: "amg_222222222222222222222222",
      role: "assistant",
      status: "final",
      text: "resposta",
      threadId: T1,
    });
    await store.createThread({ id: T2, now: ISO(30), title: "t2" });
    await store.createThread({ id: T3, now: ISO(40), title: "t3" });

    // Newest first by updatedAt, with the pagination limits.
    const page = await handleAssistantRequest(request("/api/assistant/threads?limit=2&offset=0"), deps);
    assert.equal(page.status, 200);
    const pageBody = (await page.json()) as { threads: { id: string }[] };
    assert.deepEqual(pageBody.threads.map((thread) => thread.id), [T3, T2]);
    const secondPage = (await (
      await handleAssistantRequest(request("/api/assistant/threads?limit=2&offset=1"), deps)
    ).json()) as { threads: { id: string }[] };
    assert.deepEqual(secondPage.threads.map((thread) => thread.id), [T2, T1]);
    const thirdPage = (await (
      await handleAssistantRequest(request("/api/assistant/threads?limit=2&offset=2"), deps)
    ).json()) as { threads: { id: string }[] };
    assert.deepEqual(thirdPage.threads.map((thread) => thread.id), [T1]);
    for (const query of ["limit=0", "limit=51", "limit=abc", "offset=-1"]) {
      const invalid = await handleAssistantRequest(request(`/api/assistant/threads?${query}`), deps);
      assert.equal(invalid.status, 400, query);
      assert.equal((await invalid.json()).code, "invalid_request", query);
    }

    // Detail with the messages in chronological order.
    const detail = await handleAssistantRequest(request(`/api/assistant/threads/${T1}`), deps);
    assert.equal(detail.status, 200);
    const detailBody = (await detail.json()) as {
      messages: { role: string; text: string }[];
      thread: { id: string; title: string };
    };
    assert.equal(detailBody.thread.id, T1);
    assert.deepEqual(
      detailBody.messages.map((message) => ({ role: message.role, text: message.text })),
      [
        { role: "user", text: "pergunta" },
        { role: "assistant", text: "resposta" },
      ],
    );

    // A malformed or unknown id is a 404 thread_not_found.
    for (const id of ["ath_bad", "ath_dddddddddddddddddddddddd", ""]) {
      const missing = await handleAssistantRequest(request(`/api/assistant/threads/${id}`), deps);
      assert.equal(missing.status, 404, id || "empty id");
      assert.equal((await missing.json()).code, "thread_not_found", id || "empty id");
    }

    // Delete: 200 once, then 404; the thread and its messages are gone.
    const deleted = await handleAssistantRequest(request(`/api/assistant/threads/${T1}`, { method: "DELETE" }), deps);
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { ok: true });
    assert.equal(await store.getThread(T1), null);
    const deletedAgain = await handleAssistantRequest(request(`/api/assistant/threads/${T1}`, { method: "DELETE" }), deps);
    assert.equal(deletedAgain.status, 404);
    assert.equal((await deletedAgain.json()).code, "thread_not_found");
  });

  test("a read tool called by the model reaches the toolHost with the MCP name", async () => {
    const calls: { args: Record<string, unknown>; name: string }[] = [];
    const host: AssistantToolHost = {
      callTool: async (name, args) => {
        calls.push({ args, name });
        return { sessions: ["S1"] };
      },
    };
    let step = 0;
    const { deps } = makeDeps({
      model: () =>
        mockModel(() => {
          step += 1;
          if (step === 1) {
            return {
              stream: modelStream([
                toolCallPart("tc1", "pinar_list_sessions", { limit: 1 }),
                finish("tool-calls", 3, 2),
              ]),
            };
          }
          return { stream: modelStream([...textParts("Existe 1 sessão: 'S1'."), finish("stop", 4, 6)]) };
        }),
      toolHost: host,
    });
    const response = await postTurn(deps, { text: "quantas sessões?" });
    assert.equal(response.status, 200);
    const body = await readSse(response);
    assert.ok(body.includes("Existe 1 sessão: 'S1'."));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, "pinar.list_sessions", "the host receives the MCP name, not the LLM name");
    assert.deepEqual(calls[0].args, { limit: 1 });
  });

  test("deps.pinSearch reaches the turn: pinar_pins_search is offered and called; without it, it is not offered", async () => {
    const searches: Array<{ limit: number; query: string; signal?: AbortSignal }> = [];
    const pinSearch = {
      async search(input: { limit: number; query: string }) {
        searches.push(input);
        return {
          hits: [{ caption: null, comment: "Contraste baixo", number: 3, pinId: "p3", score: 0.9, sessionId: "s1", sessionTitle: "Checkout", url: "https://site.example/c" }],
          semantic: true,
        };
      },
    };
    const offered: string[][] = [];
    const toolResults: unknown[] = [];
    const scripted = () => {
      let step = 0;
      return () =>
        new MockLanguageModelV4({
          doStream: ((options: { prompt: Array<{ content: unknown; role: string }>; tools?: Array<{ name: string }> }) => {
            step += 1;
            if (step === 1) {
              offered.push((options.tools ?? []).map((item) => item.name).sort());
              return { stream: modelStream([toolCallPart("tc1", "pinar_pins_search", { query: "contraste" }), finish("tool-calls", 3, 2)]) };
            }
            toolResults.push(options.prompt.filter((message) => message.role === "tool").map((message) => message.content));
            return { stream: modelStream([...textParts("Achei 1 pin."), finish("stop", 4, 6)]) };
          }) as unknown as MockLanguageModelV4["doStream"],
          modelId: "mock",
        });
    };

    const withSearch = makeDeps({ model: scripted() }).deps;
    withSearch.pinSearch = pinSearch;
    const response = await postTurn(withSearch, { text: "onde falei de contraste?" });
    assert.equal(response.status, 200);
    assert.ok((await readSse(response)).includes("Achei 1 pin."));
    assert.ok(offered[0]!.includes("pinar_pins_search"));
    assert.deepEqual(searches.map(({ limit, query }) => ({ limit, query })), [{ limit: 20, query: "contraste" }]);
    assert.ok(searches[0]!.signal instanceof AbortSignal, "the turn's signal reaches the search through the handler");
    assert.ok(JSON.stringify(toolResults[0]).includes("Contraste baixo"), "the hit reaches the model as the tool result");

    const withoutSearch = makeDeps({ model: scripted() }).deps;
    const second = await postTurn(withoutSearch, { text: "onde falei de contraste?" });
    assert.equal(second.status, 200);
    await readSse(second);
    assert.ok(!offered[1]!.includes("pinar_pins_search"));
    assert.ok(offered[1]!.includes("pinar_list_sessions"), "the other reads are still offered");
    assert.equal(searches.length, 1);
  });

  test("a failure outside the stream gives the sanitized 503 on every route, without logging it", async () => {
    const secret = "SYNTHETIC_PRIVATE_PATH";
    const failing = () => Promise.reject(new Error(secret));
    const cases: Array<{ deps: AssistantRequestDeps; init?: RequestInit; path: string }> = [];
    const statusFails = makeDeps({ status: failing }).deps;
    cases.push({ deps: statusFails, path: "/api/assistant/status" });
    cases.push({ deps: statusFails, init: { body: JSON.stringify({ text: "oi" }), method: "POST" }, path: "/api/assistant/turn" });
    const storeFails = makeDeps().deps;
    storeFails.store = {
      ...storeFails.store,
      createThread: failing,
      deleteThread: failing,
      getProposal: failing,
      getThread: failing,
      listThreads: failing,
      transitionProposal: failing,
    };
    cases.push({ deps: storeFails, path: "/api/assistant/threads" });
    cases.push({ deps: storeFails, path: `/api/assistant/threads/${T1}` });
    cases.push({ deps: storeFails, init: { method: "DELETE" }, path: `/api/assistant/threads/${T1}` });
    cases.push({ deps: storeFails, init: { body: JSON.stringify({ text: "oi" }), method: "POST" }, path: "/api/assistant/turn" });
    cases.push({ deps: storeFails, init: { body: JSON.stringify({ text: "oi", threadId: T1 }), method: "POST" }, path: "/api/assistant/turn" });
    for (const action of ["confirm", "reject", "undo"]) {
      cases.push({ deps: storeFails, init: { method: "POST" }, path: `/api/assistant/proposals/apr_aaaaaaaaaaaaaaaaaaaaaaaa/${action}` });
      cases.push({ deps: statusFails, init: { method: "POST" }, path: `/api/assistant/proposals/apr_aaaaaaaaaaaaaaaaaaaaaaaa/${action}` });
    }

    const logged: unknown[] = [];
    const original = { error: console.error, log: console.log, warn: console.warn };
    console.error = (...args: unknown[]) => { logged.push(args); };
    console.warn = (...args: unknown[]) => { logged.push(args); };
    console.log = (...args: unknown[]) => { logged.push(args); };
    try {
      for (const item of cases) {
        const response = await handleAssistantRequest(request(item.path, item.init), item.deps);
        assert.ok(response, item.path);
        assert.equal(response.status, 503, `${item.init?.method ?? "GET"} ${item.path}`);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const text = await response.text();
        assert.deepEqual(JSON.parse(text), { code: "assistant_unavailable", error: "The assistant is unavailable" });
        assert.ok(!text.includes(secret));
      }
    } finally {
      Object.assign(console, original);
    }
    assert.ok(!JSON.stringify(logged).includes(secret), "nothing about the failure is logged");
  });
});

// ---------- F2: proposals over HTTP ----------

const fx = (suffix: string) => `${FIXTURE_ID_PREFIX}${suffix}`;

interface ProposalContext {
  clock: { ms: number };
  deps: AssistantRequestDeps;
  readCalls: string[];
  store: AssistantStore;
  world: FixtureWorld;
  writeHost: FixtureHost;
}

// The fixture world behind both the state reader and the write host; the
// turn's read host only records its calls and never writes, so a write
// that reached it would leave the world untouched.
function proposalContext(overrides: { status?: () => Promise<AssistantStatus>; writeHost?: (host: FixtureHost) => AssistantToolHost } = {}): ProposalContext {
  const world = fixtureWorld();
  const writeHost = fixtureHost(world);
  const readCalls: string[] = [];
  const clock = { ms: NOW };
  const { deps, store } = makeDeps({
    now: () => new Date((clock.ms += 1)),
    reader: fixtureReader(world),
    ...(overrides.status ? { status: overrides.status } : {}),
    toolHost: {
      callTool: async (name) => {
        readCalls.push(name);
        return { sessions: [] };
      },
    },
    writeHost: overrides.writeHost ? overrides.writeHost(writeHost) : writeHost,
  });
  return { clock, deps, readCalls, store, world, writeHost };
}

// A model that plays one parts list per step and records every prompt.
function scriptedModel(steps: ModelPart[][], captured?: unknown[][]): LanguageModel {
  let step = 0;
  return new MockLanguageModelV4({
    doStream: ((args: { prompt: unknown[] }) => {
      captured?.push(args.prompt);
      const parts = steps[Math.min(step, steps.length - 1)];
      step += 1;
      return { stream: modelStream(parts) };
    }) as unknown as MockLanguageModelV4["doStream"],
    modelId: "mock",
  });
}

interface ProposedTurn {
  messages: Array<{ ask: unknown; id: string; role: string; text: string }>;
  parts: Record<string, unknown>[];
  proposals: Array<Record<string, unknown> & { id: string }>;
  threadId: string;
}

// One turn whose first step calls `calls` and whose second step answers
// `answer`; waits until the assistant message is stored.
async function proposingTurn(
  ctx: ProposalContext,
  calls: ModelPart[],
  options: { answer?: string; captured?: unknown[][]; text?: string; threadId?: string } = {},
): Promise<ProposedTurn> {
  const before = options.threadId ? (await ctx.store.listMessages(options.threadId, { limit: 50 })).length : 0;
  const response = await postTurn(
    {
      ...ctx.deps,
      model: () =>
        scriptedModel(
          [
            [...calls, finish("tool-calls")],
            [...textParts(options.answer ?? "Propus a mudança; confirme no cartão."), finish("stop")],
          ],
          options.captured,
        ),
    },
    { text: options.text ?? "organiza isso", ...(options.threadId ? { threadId: options.threadId } : {}) },
  );
  assert.equal(response.status, 200);
  const body = await readSse(response);
  const threadId = threadIdFromTurn(body);
  const parts = sseDataParts(body);
  const messages = await waitFor(() =>
    ctx.store.listMessages(threadId, { limit: 50 }).then((items) => (items.length === before + 2 ? items : null)),
  );
  return {
    messages,
    parts,
    proposals: parts.filter((part) => part.type === "data-proposal").map((part) => part.data as Record<string, unknown> & { id: string }),
    threadId,
  };
}

async function proposalAction(deps: AssistantRequestDeps, id: string, action: string, method = "POST"): Promise<Response> {
  return handleAssistantRequest(request(`/api/assistant/proposals/${id}/${action}`, { method }), deps);
}

async function threadDetail(deps: AssistantRequestDeps, threadId: string) {
  const response = await handleAssistantRequest(request(`/api/assistant/threads/${threadId}`), deps);
  assert.equal(response.status, 200);
  return (await response.json()) as {
    messages: Array<{ ask: unknown; id: string; role: string; text: string }>;
    proposals: Array<Record<string, unknown> & { id: string; messageId: string; status: string }>;
    thread: { id: string };
  };
}

const MOVE_CALL = toolCallPart("tc-move", "pinar_move_session", { collectionId: fx("col-b"), sessionId: fx("session-2") });
const RENAME_CALL = toolCallPart("tc-rename", "pinar_rename_collection", { collectionId: fx("col-b"), name: "First run" });
const BATCH_CALL = toolCallPart("tc-batch", "pinar_rename_batch", { batchId: fx("batch-1"), label: "Sprint 13" });

describe("assistant proposals over http", () => {
  test("a write in the turn streams a proposed data-proposal, the detail lists it, and nothing is executed", async () => {
    const ctx = proposalContext();
    const before = worldView(ctx.world);
    const turn = await proposingTurn(ctx, [MOVE_CALL]);
    assert.equal(turn.proposals.length, 1);
    const [streamed] = turn.proposals;
    assert.equal(streamed.status, "proposed");
    assert.equal(streamed.tool, "pinar.move_session");
    assert.deepEqual(streamed.display, { action: "move_session", params: { collection: "Onboarding", session: "Payment form" } });
    for (const hidden of ["args", "fingerprint", "result", "undo", "summary"]) assert.ok(!(hidden in streamed), hidden);

    const detail = await threadDetail(ctx.deps, turn.threadId);
    assert.deepEqual(detail.proposals.map((item) => [item.id, item.status]), [[streamed.id, "proposed"]]);
    const assistant = detail.messages.find((message) => message.role === "assistant");
    assert.ok(assistant);
    assert.equal(detail.proposals[0].messageId, assistant.id, "the proposal belongs to the turn's assistant message");
    assert.equal(assistant.ask, null);

    assert.deepEqual(ctx.readCalls, [], "the read host is never called for a write");
    assert.deepEqual(ctx.writeHost.calls, [], "nothing runs before the confirmation");
    assert.deepEqual(worldView(ctx.world), before);
  });

  test("confirm runs once on the write host, undo restores the world, reject marks another", async () => {
    const ctx = proposalContext();
    const before = worldView(ctx.world);
    const turn = await proposingTurn(ctx, [MOVE_CALL, RENAME_CALL]);
    const move = turn.proposals.find((item) => item.tool === "pinar.move_session")!;
    const rename = turn.proposals.find((item) => item.tool === "pinar.rename_collection")!;

    const confirmed = await proposalAction(ctx.deps, move.id, "confirm");
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.headers.get("cache-control"), "no-store");
    const confirmedBody = (await confirmed.json()) as { proposal: Record<string, unknown> };
    assert.equal(confirmedBody.proposal.status, "executed");
    assert.equal(confirmedBody.proposal.errorCode, null);
    assert.equal(typeof confirmedBody.proposal.undoExpiresAt, "string");
    for (const hidden of ["args", "fingerprint", "result", "undo"]) assert.ok(!(hidden in confirmedBody.proposal), hidden);
    assert.deepEqual(ctx.writeHost.calls.map((call) => call.name), ["pinar.move_session"], "the write host ran it once");
    assert.deepEqual(ctx.readCalls, []);
    assert.equal(ctx.world.sessions.find((item) => item.id === fx("session-2"))?.collectionId, fx("col-b"));

    const undone = await proposalAction(ctx.deps, move.id, "undo");
    assert.equal(undone.status, 200);
    assert.equal(((await undone.json()) as { proposal: { status: string } }).proposal.status, "undone");
    assert.deepEqual(worldView(ctx.world), before, "undo restores the collection and the order");

    const calls = ctx.writeHost.calls.length;
    const rejected = await proposalAction(ctx.deps, rename.id, "reject");
    assert.equal(rejected.status, 200);
    assert.equal(((await rejected.json()) as { proposal: { status: string } }).proposal.status, "rejected");
    assert.equal(ctx.writeHost.calls.length, calls, "reject runs nothing");

    const detail = await threadDetail(ctx.deps, turn.threadId);
    assert.deepEqual(
      Object.fromEntries(detail.proposals.map((item) => [item.tool, item.status])),
      { "pinar.move_session": "undone", "pinar.rename_collection": "rejected" },
    );
  });

  test("the next turn's prompt carries each proposal's outcome after the assistant message", async () => {
    const ctx = proposalContext();
    const answer = "Propus mover a sessão e renomear a coleção.";
    const first = await proposingTurn(ctx, [MOVE_CALL, RENAME_CALL], { answer, text: "primeira pergunta" });
    const move = first.proposals.find((item) => item.tool === "pinar.move_session")!;
    const rename = first.proposals.find((item) => item.tool === "pinar.rename_collection")!;
    assert.equal((await proposalAction(ctx.deps, move.id, "confirm")).status, 200);
    assert.equal((await proposalAction(ctx.deps, rename.id, "reject")).status, 200);

    const captured: unknown[][] = [];
    const response = await postTurn(
      { ...ctx.deps, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("ok"), finish("stop")]) })) },
      { threadId: first.threadId, text: "segunda pergunta" },
    );
    assert.equal(response.status, 200);
    await readSse(response);
    const notes: Record<string, string> = {
      [move.id]: '[proposal executed: Move session "Payment form" to "Onboarding"]',
      [rename.id]: '[proposal rejected: Rename collection "Onboarding" to "First run"]',
    };
    // The notes follow the store order of the thread's proposals.
    const order = (await threadDetail(ctx.deps, first.threadId)).proposals.map((item) => notes[item.id]);
    assert.deepEqual(promptConversation(captured[0]), [
      { role: "user", text: "primeira pergunta" },
      { role: "assistant", text: [answer, ...order].join("\n") },
      { role: "user", text: "segunda pergunta" },
    ]);
  });

  // A turn proposing a move whose confirm loses its final write (and the
  // recovery right after it): the move happened, the proposal is executing.
  async function lostConfirm(ctx: ProposalContext, answer: string) {
    const turn = await proposingTurn(ctx, [MOVE_CALL], { answer, text: "primeira pergunta" });
    const [move] = turn.proposals;
    const healthy = ctx.deps.store;
    ctx.deps.store = {
      ...healthy,
      async transitionProposal(input) {
        if (input.to === "executed" || input.to === "failed") throw new Error("injected final write failure");
        return healthy.transitionProposal(input);
      },
    };
    assert.equal((await proposalAction(ctx.deps, move.id, "confirm")).status, 503);
    ctx.deps.store = healthy;
    assert.equal(ctx.world.sessions.find((item) => item.id === fx("session-2"))?.collectionId, fx("col-b"), "the effect happened");
    return turn;
  }

  test("a confirm whose final write is lost: past the stale limit the thread detail shows it executed (#161)", async () => {
    // ARRANGE
    const ctx = proposalContext();
    const turn = await lostConfirm(ctx, "Propus mover a sessão.");
    ctx.clock.ms += ASSISTANT_EXECUTING_STALE_MS + 1;

    // ACT
    const detail = await threadDetail(ctx.deps, turn.threadId);

    // ASSERT
    assert.deepEqual(detail.proposals.map((item) => [item.status, item.errorCode]), [["executed", null]]);
    assert.deepEqual(ctx.writeHost.calls.map((call) => call.name), ["pinar.move_session"], "recovery never re-executes");
  });

  test("a confirm whose final write is lost: past the stale limit the next turn's note says executed (#161)", async () => {
    // ARRANGE
    const ctx = proposalContext();
    const answer = "Propus mover a sessão.";
    const turn = await lostConfirm(ctx, answer);
    ctx.clock.ms += ASSISTANT_EXECUTING_STALE_MS + 1;
    const captured: unknown[][] = [];

    // ACT
    const response = await postTurn(
      { ...ctx.deps, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("ok"), finish("stop")]) })) },
      { threadId: turn.threadId, text: "segunda pergunta" },
    );
    await readSse(response);

    // ASSERT
    assert.deepEqual(promptConversation(captured[0])[1], { role: "assistant", text: [answer, '[proposal executed: Move session "Payment form" to "Onboarding"]'].join("\n") });
  });

  test("an assistant message that failed after proposing still carries its notes; without proposals it stays out", async () => {
    const ctx = proposalContext();
    const response = await postTurn(
      {
        ...ctx.deps,
        model: () =>
          scriptedModel([
            [MOVE_CALL, finish("tool-calls")],
            [{ error: new Error("provider dropped"), type: "error" }],
          ]),
      },
      { text: "primeira pergunta" },
    );
    assert.equal(response.status, 200);
    const body = await readSse(response);
    const threadId = threadIdFromTurn(body);
    const move = sseDataParts(body).find((part) => part.type === "data-proposal")!.data as { id: string };
    const stored = await waitFor(() =>
      ctx.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    assert.equal(stored[1].status, "error");
    assert.equal((await proposalAction(ctx.deps, move.id, "confirm")).status, 200);

    const captured: unknown[][] = [];
    const next = await postTurn(
      { ...ctx.deps, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("ok"), finish("stop")]) })) },
      { threadId, text: "segunda pergunta" },
    );
    assert.equal(next.status, 200);
    await readSse(next);
    assert.deepEqual(promptConversation(captured[0]), [
      { role: "user", text: "primeira pergunta" },
      { role: "assistant", text: '[proposal executed: Move session "Payment form" to "Onboarding"]' },
      { role: "user", text: "segunda pergunta" },
    ]);
  });

  test("a pinar_ask turn stores the assistant message with ask, and the detail returns it", async () => {
    const ctx = proposalContext();
    const emitted = { questions: [
      { question: "Para qual coleção?", options: [{ label: "Checkout" }, { label: "Onboarding" }] },
      { question: "Incluir referências?", options: [{ label: "Sim" }, { label: "Não" }] },
    ] };
    const normalized = { questions: emitted.questions.map((question) => ({ ...question, multiSelect: false })) };
    const response = await postTurn(
      { ...ctx.deps, model: () => scriptedModel([[toolCallPart("tc-ask", "pinar_ask", emitted), finish("tool-calls")]]) },
      { text: "move a sessão" },
    );
    assert.equal(response.status, 200);
    const body = await readSse(response);
    const threadId = threadIdFromTurn(body);
    assert.deepEqual(sseDataParts(body).filter((part) => part.type === "data-ask"), [{ data: normalized, type: "data-ask" }]);
    const stored = await waitFor(() =>
      ctx.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    assert.deepEqual(stored[1].ask, normalized);
    assert.equal(stored[1].text, "Para qual coleção?\nIncluir referências?");
    const detail = await threadDetail(ctx.deps, threadId);
    assert.deepEqual(detail.messages[1].ask, normalized);
    assert.deepEqual(detail.messages[0].ask, null);
    assert.deepEqual(detail.proposals, []);
  });

  test("shown cards reach the model as pinar_ask tool calls and results, never as text", async () => {
    const ctx = proposalContext();
    const ask = { questions: [{ question: "Qual recorte ajuda?", options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const normalized = { questions: [{ question: "Qual recorte ajuda?", multiSelect: false, options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const first = await postTurn(
      { ...ctx.deps, model: () => scriptedModel([[...textParts("A coleção tem sete sessões."), toolCallPart("tc-ask", "pinar_ask", ask), finish("tool-calls")]]) },
      { text: "quantas sessões?" },
    );
    assert.equal(first.status, 200);
    const threadId = threadIdFromTurn(await readSse(first));
    const stored = await waitFor(() =>
      ctx.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    assert.equal(stored[1].text, "A coleção tem sete sessões.");
    const second = await postTurn(
      { ...ctx.deps, model: () => scriptedModel([[toolCallPart("tc-ask-2", "pinar_ask", ask), finish("tool-calls")]]) },
      { threadId, text: "o que você me perguntou?" },
    );
    assert.equal(second.status, 200);
    await readSse(second);
    const storedAfter = await waitFor(() =>
      ctx.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 4 ? items : null)),
    );
    const captured: unknown[][] = [];
    const third = await postTurn(
      { ...ctx.deps, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("ok"), finish("stop")]) })) },
      { threadId, text: "e agora?" },
    );
    assert.equal(third.status, 200);
    await readSse(third);
    const messages = promptMessages(captured[0]);
    assert.deepEqual(messages.map((message) => message.role), [
      "user", "assistant", "tool", "user", "assistant", "tool", "user",
    ]);
    assert.deepEqual(messages[1].content.map((part) => part.type), ["text", "tool-call"]);
    assert.equal(messages[1].content[0].text, "A coleção tem sete sessões.");
    assert.deepEqual(messages[4].content.map((part) => part.type), ["tool-call"], "an ask-only turn has no fallback text");
    for (const [index, messageId] of [[1, stored[1].id], [4, storedAfter[3].id]] as const) {
      assert.deepEqual(compactPart(messages[index].content.at(-1)!), {
        input: normalized,
        toolCallId: `${messageId}_ask`,
        toolName: "pinar_ask",
        type: "tool-call",
      });
      assert.deepEqual(messages[index + 1].content.map(compactPart), [{
        output: { type: "json", value: { freeText: true, skip: true, status: "shown" } },
        toolCallId: `${messageId}_ask`,
        toolName: "pinar_ask",
        type: "tool-result",
      }]);
    }
    assert.deepEqual(promptConversation(captured[0]), [
      { role: "user", text: "quantas sessões?" },
      { role: "assistant", text: "A coleção tem sete sessões." },
      { role: "tool", text: "" },
      { role: "user", text: "o que você me perguntou?" },
      { role: "assistant", text: "" },
      { role: "tool", text: "" },
      { role: "user", text: "e agora?" },
    ]);
  });

  test("versioned replay reaches the OpenAI-compatible adapter as pinar_ask tool_calls and a tool result", async () => {
    // No `model` override: the route builds assistantLanguageModel from the
    // endpoint and the injected fetch, so these assertions guard the real
    // Chat Completions serializer (models.ts), not the SDK prompt window.
    const ask = { questions: [{ question: "Qual recorte ajuda?", options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const normalized = { questions: [{ question: "Qual recorte ajuda?", multiSelect: false, options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    for (const [name, text, expectedText] of [
      ["ask-only", "", null],
      ["mixed", "Uma resposta.", "Uma resposta."],
    ] as const) {
      const { deps, store } = makeDeps();
      const firstFetch = recordingFetch([() => openAiCompletion({ text, tool: ask })]);
      const first = await postTurn({ ...deps, fetch: firstFetch.fetch }, { text: "quantas sessões?" });
      assert.equal(first.status, 200, `${name}: first turn`);
      const threadId = threadIdFromTurn(await readSse(first));
      const stored = await waitFor(() =>
        store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 && items[1].status === "final" ? items : null)),
      );
      assert.deepEqual(stored[1].ask, normalized, `${name}: card stored`);
      assert.equal(stored[1].text, text || "Qual recorte ajuda?", `${name}: answer stored`);
      assert.equal(stored[1].askTextFallback, text === "", `${name}: provenance recorded`);
      assert.ok(!("fallbackText" in stored[1].ask!), `${name}: the stored card stays clean`);

      const followFetch = recordingFetch([() => openAiCompletion({ text: "OK" })]);
      const second = await postTurn({ ...deps, fetch: followFetch.fetch }, { threadId, text: "e agora?" });
      assert.equal(second.status, 200, `${name}: replay turn`);
      await readSse(second);
      assert.equal(followFetch.bodies.length, 1, `${name}: one outbound Chat Completions request`);
      const body = followFetch.bodies[0];
      assert.deepEqual(chatMessages(body).map((message) => message.role), ["user", "assistant", "tool", "user"], `${name}: outbound roles`);
      const { assistant, tool } = chatPairFor(body, stored[1].id);
      assert.ok(assistant && tool, `${name}: replayed pair present`);
      assert.equal(assistant.content, expectedText, `${name}: answer text on the wire`);
      assert.deepEqual(assistant.tool_calls, [{
        function: { arguments: JSON.stringify(normalized), name: "pinar_ask" },
        id: `${stored[1].id}_ask`,
        type: "function",
      }], `${name}: replayed assistant call`);
      assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), normalized, `${name}: argument JSON`);
      assert.deepEqual(tool, {
        content: JSON.stringify({ freeText: true, skip: true, status: "shown" }),
        role: "tool",
        tool_call_id: `${stored[1].id}_ask`,
      }, `${name}: replayed tool result`);
    }
  });

  test("versioned replay keeps model text that equals the card's question, with the pair", async () => {
    // The model itself wrote the question and opened the card with it: that
    // text is not a fallback and must survive into the next provider request.
    const question = "Qual recorte ajuda?";
    const ask = { questions: [{ question, options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const normalized = { questions: [{ question, multiSelect: false, options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const { deps, store } = makeDeps();
    const firstFetch = recordingFetch([() => openAiCompletion({ text: question, tool: ask })]);
    const first = await postTurn({ ...deps, fetch: firstFetch.fetch }, { text: "quantas sessões?" });
    assert.equal(first.status, 200, "first turn");
    const threadId = threadIdFromTurn(await readSse(first));
    const stored = await waitFor(() =>
      store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 && items[1].status === "final" ? items : null)),
    );
    assert.deepEqual(stored[1].ask, normalized, "card stored clean");
    assert.equal(stored[1].text, question, "model-written text stored");
    assert.equal(stored[1].askTextFallback, false, "not a fallback");
    const detail = await threadDetail(deps, threadId);
    const publicMessage = detail.messages[1] as Record<string, unknown>;
    assert.deepEqual(publicMessage.ask, normalized, "API card unchanged");
    assert.ok(!Object.prototype.hasOwnProperty.call(publicMessage, "askTextFallback"), "no internal field on the wire");
    assert.ok(!Object.prototype.hasOwnProperty.call(publicMessage.ask as object, "fallbackText"), "no flag inside the API card");

    const followFetch = recordingFetch([() => openAiCompletion({ text: "OK" })]);
    const second = await postTurn({ ...deps, fetch: followFetch.fetch }, { threadId, text: "e agora?" });
    assert.equal(second.status, 200, "replay turn");
    await readSse(second);
    assert.equal(followFetch.bodies.length, 1);
    const body = followFetch.bodies[0];
    const { assistant, tool } = chatPairFor(body, stored[1].id);
    assert.ok(assistant && tool, "replayed pair present");
    assert.equal(assistant.content, question, "model-written text reaches the provider");
    assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), normalized, "replayed card arguments");
  });

  test("legacy rows without the flag keep the equality comparison on replay", async () => {
    const question = "Qual recorte ajuda?";
    const ask = { questions: [{ question, multiSelect: false, options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const client = createClient({ url: "file::memory:" });
    try {
      const migrations = fileURLToPath(new URL("../../../migrations/", import.meta.url));
      for (const name of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
        await client.executeMultiple(readFileSync(join(migrations, name), "utf8"));
      }
      await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('u1', 'u1@example.test', 'pro', 1, 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')");
      const DB = createLibsqlD1({ batch: (statements, mode) => client.batch(statements, mode), execute: (statement) => client.execute(statement) });
      const store = cloudAssistantStore({ DB }, "u1");
      await store.createThread({ id: T1, now: ISO(0), title: "Legacy" });
      // The window starts on a user turn, so seed one before the legacy rows.
      await store.appendMessage({ ask: null, createdAt: ISO(0), errorCode: null, id: "amg_seed_user00000000000000", role: "user", status: "final", text: "semente", threadId: T1 });
      const ids = ["amg_legacy_same000000000000000", "amg_legacy_other00000000000000"];
      for (const id of ids) {
        await store.appendMessage({
          ask: null, createdAt: ISO(1), errorCode: null, id, role: "assistant", status: "final", text: "seed", threadId: T1,
        });
      }
      // Raw ask_json without the flag: exactly what a pre-change row holds.
      await client.execute({ args: [JSON.stringify(ask), ids[0]], sql: "UPDATE assistant_messages SET ask_json = ? WHERE id = ?" });
      await client.execute({ args: [JSON.stringify(ask), ids[1]], sql: "UPDATE assistant_messages SET ask_json = ? WHERE id = ?" });
      await client.execute({ args: [question, ids[0]], sql: "UPDATE assistant_messages SET text = ? WHERE id = ?" });
      await client.execute({ args: ["Uma resposta diferente.", ids[1]], sql: "UPDATE assistant_messages SET text = ? WHERE id = ?" });

      const deps = { ...makeDeps().deps, store };
      const followFetch = recordingFetch([() => openAiCompletion({ text: "OK" })]);
      const response = await postTurn({ ...deps, fetch: followFetch.fetch }, { threadId: T1, text: "e agora?" });
      assert.equal(response.status, 200);
      await readSse(response);
      const body = followFetch.bodies[0];
      const same = chatPairFor(body, ids[0]);
      const other = chatPairFor(body, ids[1]);
      assert.ok(same.assistant && same.tool && other.assistant && other.tool, "legacy rows replay their pairs");
      assert.equal(same.assistant.content, null, "legacy text equal to the questions is dropped");
      assert.equal(other.assistant.content, "Uma resposta diferente.", "legacy different text is kept");
    } finally {
      await client.close();
    }
  });

  test("a stopped ask-only row keeps its question text on replay, with no pair", async () => {
    const question = "Which scope?";
    const ask = { questions: [{ question, multiSelect: false, options: [{ label: "A" }, { label: "B" }] }] };
    const client = createClient({ url: "file::memory:" });
    try {
      const migrations = fileURLToPath(new URL("../../../migrations/", import.meta.url));
      for (const name of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
        await client.executeMultiple(readFileSync(join(migrations, name), "utf8"));
      }
      await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('u1', 'u1@example.test', 'pro', 1, 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')");
      const DB = createLibsqlD1({ batch: (statements, mode) => client.batch(statements, mode), execute: (statement) => client.execute(statement) });
      const store = cloudAssistantStore({ DB }, "u1");
      await store.createThread({ id: T1, now: ISO(0), title: "Stopped" });
      await store.appendMessage({ ask: null, createdAt: ISO(0), errorCode: null, id: "amg_seed_user00000000000000", role: "user", status: "final", text: "semente", threadId: T1 });
      const id = "amg_stopped_askonly00000000000";
      await store.appendMessage({ ask: null, createdAt: ISO(1), errorCode: null, id, role: "assistant", status: "stopped", text: question, threadId: T1 });
      // A Stop that won the answer write keeps the final candidate's card and
      // its fallback flag in ask_json while the row is stopped.
      await client.execute({ args: [JSON.stringify({ ...ask, fallbackText: true }), id], sql: "UPDATE assistant_messages SET ask_json = ? WHERE id = ?" });

      const deps = { ...makeDeps().deps, store };
      const followFetch = recordingFetch([() => openAiCompletion({ text: "OK" })]);
      const response = await postTurn({ ...deps, fetch: followFetch.fetch }, { threadId: T1, text: "e agora?" });
      assert.equal(response.status, 200);
      await readSse(response);
      const body = followFetch.bodies[0];
      const messages = chatMessages(body);
      assert.ok(!messages.some((message) => message.tool_call_id === `${id}_ask`), "a stopped row replays no card pair");
      assert.ok(
        messages.some((message) => message.role === "assistant" && message.content === question),
        "the stopped row's question text reaches the provider",
      );
    } finally {
      await client.close();
    }
  });

  test("versioned replay keeps a real card's text and repairs only a marker with no valid card", async () => {
    const marker = '[choice card shown with pinar_ask, free text and skip available: [{"question":"Quoted?","options":["A","B"],"multiSelect":false}]]';
    const invalidMarker = '[choice card shown with pinar_ask, free text and skip available: [{invalid}]]';
    const quoted = { questions: [{ question: "Quoted?", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }] };
    const real = { questions: [{ question: "Real?", multiSelect: false, options: [{ label: "C" }, { label: "D" }] }] };
    // Duplicate labels fail the tool schema: the stored card is invalid, so
    // it supplies no pair and the exact marker row may repair instead.
    const invalidLegacy = { questions: [{ question: "Legacy?", multiSelect: false, options: [{ label: "X" }, { label: "X" }] }] };

    const { deps, store } = makeDeps({ now: () => new Date(NOW) });
    const setup = await postTurn({ ...deps, model: () => textModel("setup") }, { text: "semente" });
    assert.equal(setup.status, 200);
    const threadId = threadIdFromTurn(await readSse(setup));

    const cases: Array<{
      ask: unknown;
      expectAsk: unknown;
      expectText: string | null;
      name: string;
      status?: AssistantMessage["status"];
      text: string;
    }> = [
      { name: "real card + whole marker", text: marker, ask: real, expectText: marker, expectAsk: real },
      { name: "real card + embedded quote", text: `Veja ${marker}.`, ask: real, expectText: `Veja ${marker}.`, expectAsk: real },
      { name: "real card + invalid marker", text: invalidMarker, ask: real, expectText: invalidMarker, expectAsk: real },
      { name: "whole marker without card", text: marker, ask: null, expectText: null, expectAsk: quoted },
      { name: "stopped whole marker", text: marker, ask: null, status: "stopped", expectText: marker, expectAsk: null },
      { name: "legacy invalid card + valid marker", text: marker, ask: invalidLegacy, expectText: null, expectAsk: quoted },
    ];
    const rows: AssistantMessage[] = cases.map((item, index) => ({
      ask: (item.ask ?? null) as AssistantMessage["ask"],
      createdAt: ISO(index + 1),
      errorCode: null,
      id: `amg_z${index}000000000000000000000`,
      role: "assistant",
      status: item.status ?? "final",
      text: item.text,
      threadId,
    }));
    const storeWithRows: AssistantStore = {
      ...store,
      listMessages: async (id, options) => (id === threadId
        ? [...await store.listMessages(id, options), ...rows]
        : store.listMessages(id, options)),
    };
    const followFetch = recordingFetch([() => openAiCompletion({ text: "OK" })]);
    const response = await postTurn(
      { ...deps, fetch: followFetch.fetch, store: storeWithRows },
      { threadId, text: "e agora?" },
    );
    assert.equal(response.status, 200);
    await readSse(response);
    assert.equal(followFetch.bodies.length, 1);
    const body = followFetch.bodies[0];
    for (const [index, item] of cases.entries()) {
      const { assistant, tool } = chatPairFor(body, rows[index].id);
      if (item.expectAsk) {
        assert.ok(assistant && tool, `${item.name}: pair present`);
        assert.equal(assistant.content, item.expectText, `${item.name}: answer text`);
        const args = assistant.tool_calls[0].function.arguments as string;
        assert.deepEqual(JSON.parse(args), item.expectAsk, `${item.name}: arguments`);
        assert.equal(tool.tool_call_id, assistant.tool_calls[0].id, `${item.name}: matching call id`);
        assert.deepEqual(JSON.parse(tool.content as string), { freeText: true, skip: true, status: "shown" }, `${item.name}: result`);
        if (item.name === "legacy invalid card + valid marker") {
          assert.ok(!args.includes("Legacy?"), "the invalid card supplies no pair");
        }
      } else {
        assert.equal(assistant, undefined, `${item.name}: no replayed pair`);
        assert.equal(tool, undefined, `${item.name}: no tool result`);
        assert.ok(
          chatMessages(body).some((message) => message.role === "assistant" && message.content === item.expectText),
          `${item.name}: text kept`,
        );
      }
    }
  });

  test("code mode replays a past card as the same pinar_ask tool call", async () => {
    const ctx = proposalContext();
    const ask = { questions: [{ question: "Qual recorte ajuda?", options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const normalized = { questions: [{ question: "Qual recorte ajuda?", multiSelect: false, options: [{ label: "Por projeto" }, { label: "Por data" }] }] };
    const first = await postTurn(
      { ...ctx.deps, codeMode: true, model: () => scriptedModel([[toolCallPart("tc-ask", "pinar_ask", ask), finish("tool-calls")]]) },
      { text: "quantas sessões?" },
    );
    assert.equal(first.status, 200);
    const threadId = threadIdFromTurn(await readSse(first));
    const stored = await waitFor(() =>
      ctx.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    const captured: unknown[][] = [];
    const second = await postTurn(
      { ...ctx.deps, codeMode: true, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("ok"), finish("stop")]) })) },
      { threadId, text: "e agora?" },
    );
    assert.equal(second.status, 200);
    await readSse(second);
    const messages = promptMessages(captured[0]);
    assert.deepEqual(messages.map((message) => message.role), ["user", "assistant", "tool", "user"]);
    assert.deepEqual(compactPart(messages[1].content.at(-1)!), {
      input: normalized,
      toolCallId: `${stored[1].id}_ask`,
      toolName: "pinar_ask",
      type: "tool-call",
    });
    assert.equal(messages[2].content[0].type, "tool-result");
  });

  test("only an exactly whole-row marker repairs; every near-miss and a stopped row replay as text", async () => {
    const ctx = proposalContext();
    const { deps, store } = makeDeps({ now: () => new Date(NOW) });
    const setup = await postTurn({ ...deps, model: () => textModel("setup") }, { text: "primeira pergunta" });
    const threadId = threadIdFromTurn(await readSse(setup));
    const marker = (questions: unknown) => `[choice card shown with pinar_ask, free text and skip available: ${JSON.stringify(questions)}]`;
    const valid = marker([{ multiSelect: false, options: ["Por projeto", "Por data"], question: "Qual recorte ajuda?" }]);
    const nearMisses = [
      marker([{ multiSelect: false, options: ["A", "B"], question: "Q?" }]) + "\nExplicação depois.",
      "Antes: " + valid,
      `[choice card shown with pinar_ask, free text and skip available: not json]`,
      valid.replace("free text and skip available", "free text only"),
      `O marcador é ${valid}. Exemplo de log:`,
      marker([{ multiSelect: false, options: ["A"], question: "Q?" }]),
    ];
    const rows: AssistantMessage[] = [
      { ask: null, createdAt: ISO(1), errorCode: null, id: "amg_e0000000000000000000000", role: "assistant", status: "final", text: valid, threadId },
      ...nearMisses.map((text, index) => ({ ask: null, createdAt: ISO(index + 2), errorCode: null, id: `amg_e${index + 1}000000000000000000000`, role: "assistant" as const, status: "final" as const, text, threadId })),
      { ask: null, createdAt: ISO(9), errorCode: null, id: "amg_e9000000000000000000000", role: "assistant", status: "stopped", text: valid, threadId },
    ];
    const storeWithRows: AssistantStore = {
      ...store,
      listMessages: async (id, options) => (id === threadId
        ? [...await store.listMessages(id, options), ...rows]
        : store.listMessages(id, options)),
    };
    const captured: unknown[][] = [];
    const response = await postTurn(
      { ...ctx.deps, store: storeWithRows, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("ok"), finish("stop")]) })) },
      { threadId, text: "e agora?" },
    );
    assert.equal(response.status, 200);
    await readSse(response);
    const messages = promptMessages(captured[0]);
    const calls = messages.flatMap((message) => message.content.filter((part) => part.type === "tool-call"));
    assert.equal(calls.length, 1, "only the exact whole-row marker becomes a card");
    assert.deepEqual(compactPart(calls[0]), {
      input: { questions: [{ multiSelect: false, options: [{ label: "Por projeto" }, { label: "Por data" }], question: "Qual recorte ajuda?" }] },
      toolCallId: "amg_e0000000000000000000000_ask",
      toolName: "pinar_ask",
      type: "tool-call",
    });
    const answers = promptConversation(captured[0]).filter((message) => message.role === "assistant").map((message) => message.text);
    assert.equal(answers.filter((text) => text === "").length, 1, "the repaired row has no answer text");
    for (const text of [...nearMisses, valid]) {
      assert.ok(answers.some((answer) => answer.includes(text)), `near-miss stays text: ${text.slice(0, 50)}`);
    }
  });

  test("a legacy single-option card replays as text with both guards, keeping the older window pair", async () => {
    const ctx = proposalContext();
    const { deps: base, store } = makeDeps({ now: () => new Date(NOW) });
    const setup = await postTurn({ ...base, model: () => textModel("setup") }, { text: "semente" });
    const threadId = threadIdFromTurn(await readSse(setup));
    const legacyId = "amg_gggggggggggggggggggggggg";
    // The old writer kept duplicate labels. Without the HTTP guard the raw
    // ask spends ~10k of the 24k window before the turn guard reduces it to
    // text, dropping the older user/assistant pair. With both guards the
    // singleton stays text and all five rows survive.
    const bigLabel = "A".repeat(5000);
    const rawAsk: AssistantMessage["ask"] = {
      questions: [{ question: "Qual?", multiSelect: false, options: [{ label: bigLabel }, { label: bigLabel }] }],
    };
    const finalQuestion = "pergunta final";
    const historyRows: AssistantMessage[] = [
      { ask: null, createdAt: ISO(0), errorCode: null, id: "amg_h0000000000000000000000", role: "user", status: "final", text: "a".repeat(7999), threadId },
      { ask: null, createdAt: ISO(1), errorCode: null, id: "amg_h1111111111111111111111", role: "assistant", status: "final", text: "b".repeat(4000), threadId },
      { ask: null, createdAt: ISO(2), errorCode: null, id: "amg_h2222222222222222222222", role: "user", status: "final", text: "c".repeat(4000), threadId },
      { ask: rawAsk, createdAt: ISO(3), errorCode: null, id: legacyId, role: "assistant", status: "final", text: "Qual?", threadId },
      { ask: null, createdAt: ISO(4), errorCode: null, id: "amg_h4444444444444444444444", role: "user", status: "final", text: finalQuestion, threadId },
    ];
    const storeWithLegacy: AssistantStore = {
      ...store,
      listMessages: async (id, options) => (id === threadId ? historyRows : store.listMessages(id, options)),
    };
    const captured: unknown[][] = [];
    const response = await postTurn(
      { ...ctx.deps, store: storeWithLegacy, model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("ok"), finish("stop")]) })) },
      { threadId, text: finalQuestion },
    );
    assert.equal(response.status, 200);
    await readSse(response);
    const messages = promptMessages(captured[0]);
    assert.equal(messages.length, 5, "both guards keep the older user/assistant pair in the window");
    const conversation = promptConversation(captured[0]);
    assert.equal(conversation[0].text, "a".repeat(7999), "the oldest user row survives");
    assert.equal(conversation[1].text, "b".repeat(4000), "its assistant answer survives");
    const replies = messages.filter((message) => message.role === "assistant");
    assert.ok(
      !replies.some((message) => message.content.some((part) => part.type === "tool-call" && part.toolName === "pinar_ask")),
      "no off-schema pinar_ask is replayed",
    );
    assert.ok(
      replies.some((message) => message.content.some((part) => part.text === "Qual?")),
      "the answer text is kept instead",
    );
  });

  test("a model that echoes the marker stores ordinary text, with no card and no conversion", async () => {
    const ctx = proposalContext();
    const marker = '[choice card shown with pinar_ask, free text and skip available: [{"multiSelect":false,"options":["Por projeto","Por data"],"question":"Qual recorte ajuda?"}]]';
    const response = await postTurn({ ...ctx.deps, model: () => textModel(marker) }, { text: "mostre o cartão" });
    assert.equal(response.status, 200);
    const body = await readSse(response);
    assert.ok(body.includes("choice card shown"), "the echo streams like any other answer");
    assert.equal(sseDataParts(body).filter((part) => part.type === "data-ask").length, 0, "no card is synthesized");
    const threadId = threadIdFromTurn(body);
    const stored = await waitFor(() =>
      ctx.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    assert.equal(stored[1].ask, null, "no ask was stored");
    assert.equal(stored[1].text, marker, "the stored text is byte-identical to the stream");
  });

  test("an invalid write or a missing entity goes back to the model as invalid_arguments, with no proposal", async () => {
    const ctx = proposalContext();
    const captured: unknown[][] = [];
    const turn = await proposingTurn(ctx, [
      toolCallPart("tc-bad", "pinar_move_session", { sessionId: 7 }),
      toolCallPart("tc-missing", "pinar_move_session", { collectionId: fx("col-b"), sessionId: fx("missing") }),
    ], { captured });
    assert.deepEqual(turn.proposals, []);
    const second = JSON.stringify(captured[1]);
    assert.ok(second.includes("invalid_arguments") && second.includes("session not found"), second.slice(-400));
    assert.deepEqual((await threadDetail(ctx.deps, turn.threadId)).proposals, []);
  });

  test("a store failure in the proposal sink is a generic tool error: no proposal, nothing logged", async () => {
    const ctx = proposalContext();
    const secret = "SYNTHETIC_SINK_SECRET";
    ctx.deps.store = { ...ctx.deps.store, createProposal: () => Promise.reject(new Error(secret)) };
    const logged: unknown[] = [];
    const original = { error: console.error, log: console.log, warn: console.warn };
    console.error = (...args: unknown[]) => { logged.push(args); };
    console.warn = (...args: unknown[]) => { logged.push(args); };
    console.log = (...args: unknown[]) => { logged.push(args); };
    const captured: unknown[][] = [];
    try {
      const turn = await proposingTurn(ctx, [MOVE_CALL], { captured });
      assert.deepEqual(turn.proposals, []);
      const second = JSON.stringify(captured[1]);
      assert.ok(second.includes("Tool failed"), second.slice(-300));
      assert.ok(!second.includes(secret) && !JSON.stringify(turn.parts).includes(secret));
    } finally {
      Object.assign(console, original);
    }
    assert.ok(!JSON.stringify(logged).includes(secret));
  });

  test("proposal routes answer the 404 and 409 codes of the contract", async () => {
    const ctx = proposalContext();
    // Malformed, undecodable or unknown ids, and a wrong method.
    for (const action of ["confirm", "reject", "undo"]) {
      for (const id of ["apr_bad", "nope", `apr_${"a".repeat(25)}`, "%E0%A4%A", "apr_aaaaaaaaaaaaaaaaaaaaaaaa"]) {
        const response = await proposalAction(ctx.deps, id, action);
        assert.equal(response.status, 404, `${action} ${id}`);
        assert.equal(((await response.json()) as { code: string }).code, "proposal_not_found", `${action} ${id}`);
      }
      const wrongMethod = await proposalAction(ctx.deps, "apr_aaaaaaaaaaaaaaaaaaaaaaaa", action, "GET");
      assert.equal(wrongMethod.status, 404);
      assert.equal(((await wrongMethod.json()) as { code: string }).code, "proposal_not_found");
    }

    const turn = await proposingTurn(ctx, [MOVE_CALL, RENAME_CALL, BATCH_CALL]);
    const byTool = (tool: string) => turn.proposals.find((item) => item.tool === tool)!.id;
    const move = byTool("pinar.move_session");
    const rename = byTool("pinar.rename_collection");
    const batch = byTool("pinar.rename_batch");
    const code = async (response: Response) => {
      assert.equal(response.status, 409);
      return ((await response.json()) as { code: string }).code;
    };

    // Not executed yet: nothing to undo.
    assert.equal(await code(await proposalAction(ctx.deps, rename, "undo")), "undo_unavailable");
    // Executed: reject is not pending, confirm again returns the stored record.
    assert.equal((await proposalAction(ctx.deps, move, "confirm")).status, 200);
    assert.equal(await code(await proposalAction(ctx.deps, move, "reject")), "proposal_not_pending");
    const again = await proposalAction(ctx.deps, move, "confirm");
    assert.equal(again.status, 200);
    assert.equal(((await again.json()) as { proposal: { status: string } }).proposal.status, "executed");
    assert.equal(ctx.writeHost.calls.length, 1, "confirming again never re-executes");
    // The world changed after the execution: undo_stale, nothing runs.
    ctx.world.sessions.push({ batchId: null, collectionId: fx("col-b"), id: fx("session-9"), title: "Late" });
    assert.equal(await code(await proposalAction(ctx.deps, move, "undo")), "undo_stale");
    assert.equal(ctx.writeHost.calls.length, 1);
    // Rejected: confirm and reject are not pending.
    assert.equal((await proposalAction(ctx.deps, rename, "reject")).status, 200);
    assert.equal(await code(await proposalAction(ctx.deps, rename, "confirm")), "proposal_not_pending");
    assert.equal(await code(await proposalAction(ctx.deps, rename, "reject")), "proposal_not_pending");
    // Past the TTL: proposal_expired, nothing runs.
    ctx.clock.ms += ASSISTANT_PROPOSAL_TTL_MS;
    assert.equal(await code(await proposalAction(ctx.deps, batch, "confirm")), "proposal_expired");
    assert.equal(ctx.writeHost.calls.length, 1);
  });

  test("confirm and undo while the write host runs answer 409 proposal_in_progress", async () => {
    let release: () => void = () => {};
    let entered: () => void = () => {};
    let gated = false;
    const ctx = proposalContext({
      writeHost: (host) => ({
        callTool: async (name, args) => {
          if (gated) {
            entered();
            await new Promise<void>((resolve) => {
              release = resolve;
            });
          }
          return host.callTool(name, args);
        },
      }),
    });
    const turn = await proposingTurn(ctx, [BATCH_CALL]);
    const id = turn.proposals[0].id;
    const hold = () => {
      gated = true;
      return new Promise<void>((resolve) => {
        entered = resolve;
      });
    };

    let inside = hold();
    const confirming = proposalAction(ctx.deps, id, "confirm");
    await inside;
    const busy = await proposalAction(ctx.deps, id, "confirm");
    assert.equal(busy.status, 409);
    assert.equal(((await busy.json()) as { code: string }).code, "proposal_in_progress");
    gated = false;
    release();
    assert.equal((await confirming).status, 200);

    inside = hold();
    const undoing = proposalAction(ctx.deps, id, "undo");
    await inside;
    const busyUndo = await proposalAction(ctx.deps, id, "undo");
    assert.equal(busyUndo.status, 409);
    assert.equal(((await busyUndo.json()) as { code: string }).code, "proposal_in_progress");
    gated = false;
    release();
    const done = await undoing;
    assert.equal(done.status, 200);
    assert.equal(((await done.json()) as { proposal: { status: string } }).proposal.status, "undone");
    assert.equal(ctx.writeHost.calls.length, 2);
  });

  test("proposal routes sit behind the status gate: requires_pro 403, the rest 503, whatever the id", async () => {
    // A well-formed id, a malformed one and one that does not decode: the
    // gate answers first for all of them.
    const ids = ["apr_aaaaaaaaaaaaaaaaaaaaaaaa", "apr_bad", "%E0%A4%A"];
    for (const [reason, status, expected] of [
      ["requires_pro", 403, "assistant_requires_pro"],
      ["not_configured", 503, "assistant_unavailable"],
      ["disabled", 503, "assistant_unavailable"],
    ] as const) {
      let gateCalls = 0;
      const ctx = proposalContext({
        status: async () => {
          gateCalls += 1;
          return { available: false, reason };
        },
      });
      for (const action of ["confirm", "reject", "undo"]) {
        for (const id of ids) {
          const before = gateCalls;
          const response = await proposalAction(ctx.deps, id, action);
          assert.equal(response.status, status, `${reason} ${action} ${id}`);
          assert.equal(((await response.json()) as { code: string }).code, expected, `${reason} ${action} ${id}`);
          assert.equal(gateCalls, before + 1, `the gate ran for ${action} ${id}`);
        }
      }
      assert.deepEqual(ctx.writeHost.calls, []);
    }
    // With the gate open, the malformed and the undecodable ids are 404.
    const open = proposalContext();
    for (const action of ["confirm", "reject", "undo"]) {
      for (const id of ["apr_bad", "%E0%A4%A"]) {
        const response = await proposalAction(open.deps, id, action);
        assert.equal(response.status, 404, `${action} ${id}`);
        assert.equal(((await response.json()) as { code: string }).code, "proposal_not_found", `${action} ${id}`);
      }
    }
  });
});

// ---------- F4/S2: the turn's credits (meterTurn) ----------

interface MeterLog {
  consumed: AssistantTurnCharge[];
  events: string[];
  refunded: string[];
  reserved: Array<{ messageId: string; threadId: string }>;
}

// A fake meter that records each reservation and how it ended; `balance`
// null reserves, a number refuses with that balance. The first
// `failedSettlements` endings throw (a transient database error), logged as
// "consume failed" / "refund failed".
function fakeMeter(
  balance: number | null = null,
  options: { failedSettlements?: number } = {},
): { log: MeterLog; meterTurn: NonNullable<AssistantRequestDeps["meterTurn"]> } {
  const log: MeterLog = { consumed: [], events: [], refunded: [], reserved: [] };
  let failures = options.failedSettlements ?? 0;
  const failing = (ending: string) => {
    if (failures === 0) return false;
    failures -= 1;
    log.events.push(`${ending} failed`);
    return true;
  };
  return {
    log,
    meterTurn: async (turn): Promise<AssistantTurnReservation> => {
      log.events.push("reserve");
      if (balance !== null) return { aiCredits: { balance, nextExpiryAt: null }, creditsRequired: 3, reserved: false };
      log.reserved.push(turn);
      return {
        consume: async (charge) => {
          if (failing("consume")) throw new Error("D1_ERROR: database is locked");
          log.events.push("consume");
          log.consumed.push(charge);
        },
        refund: async (code) => {
          if (failing("refund")) throw new Error("D1_ERROR: database is locked");
          log.events.push("refund");
          log.refunded.push(code);
        },
        reserved: true,
      };
    },
  };
}

async function settled(log: MeterLog) {
  return waitFor(() => (log.consumed.length + log.refunded.length > 0 ? log : null));
}

// A model whose finish carries the chain's billing metadata, as chain.ts
// adds it.
function chainBilledModel(text: string): LanguageModel {
  return mockModel(() => ({
    stream: modelStream([
      ...textParts(text),
      {
        ...finish("stop", 120, 30),
        providerMetadata: {
          [ASSISTANT_CHAIN_METADATA_KEY]: { costSource: "gateway", costUsdMicros: 4541, fallback: true, link: 1, model: "gateway:deepseek/deepseek-v4.1-flash" },
        },
      },
    ]),
  }));
}

describe("assistant turn credits (meterTurn)", () => {
  test("a final turn reserves under its assistant message and consumes with the chain's billing", async () => {
    const { deps, store } = makeDeps({ model: () => chainBilledModel("Duas sessões.") });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "Quantas sessões?" });
    assert.equal(response.status, 200);
    const threadId = threadIdFromTurn(await readSse(response));
    await settled(meter.log);
    const messages = await waitFor(() => store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    assert.deepEqual(meter.log.reserved, [{ messageId: messages[1].id, threadId }]);
    assert.deepEqual(meter.log.consumed, [{
      costUsdMicros: 4541,
      inputTokens: 120,
      model: "gateway:deepseek/deepseek-v4.1-flash",
      outputTokens: 30,
      resultJson: JSON.stringify({ costSource: "gateway", fallback: true, link: 1 }),
    }]);
    assert.deepEqual(meter.log.refunded, []);
  });

  test("without billing the charge uses the endpoint's model and an unknown cost", async () => {
    const { deps } = makeDeps({ model: () => textModel("ok") });
    const meter = fakeMeter();
    await readSse(await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" }));
    await settled(meter.log);
    assert.deepEqual(meter.log.consumed, [{
      costUsdMicros: null,
      inputTokens: 3,
      model: FAKE_ENDPOINT.model,
      outputTokens: 5,
      resultJson: JSON.stringify({ costSource: "none", fallback: false, link: 0 }),
    }]);
  });

  test("an intentional stop (pinar_ask) consumes like a final", async () => {
    const ctx = proposalContext();
    const meter = fakeMeter();
    const ask = { questions: [{ question: "Qual?", options: [{ label: "A" }, { label: "B" }] }] };
    await readSse(await postTurn(
      { ...ctx.deps, meterTurn: meter.meterTurn, model: () => scriptedModel([[toolCallPart("tc-ask", "pinar_ask", ask), finish("tool-calls")]]) },
      { text: "move" },
    ));
    await settled(meter.log);
    assert.equal(meter.log.consumed.length, 1);
    assert.deepEqual(meter.log.refunded, []);
  });

  const refunds: Array<[string, () => LanguageModel, string]> = [
    ["a missing final (only a wait notice)", () => textModel("Vou verificar."), "ASSISTANT_TURN_INCOMPLETE"],
    ["a stream error", failingModel, "ASSISTANT_STREAM_FAILED"],
  ];
  for (const [name, model, code] of refunds) {
    test(`${name} refunds with ${code} and never consumes`, async () => {
      const { deps } = makeDeps({ model });
      const meter = fakeMeter();
      await readSse(await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" }));
      await settled(meter.log);
      assert.deepEqual(meter.log.refunded, [code]);
      assert.deepEqual(meter.log.consumed, []);
    });
  }

  test("an exception after the reservation answers 503 and refunds", async () => {
    const { deps } = makeDeps({
      model: () => {
        throw new Error("model setup broke");
      },
    });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    assert.equal(response.status, 503);
    assert.equal(((await response.json()) as { code: string }).code, "assistant_unavailable");
    assert.deepEqual(meter.log.events, ["reserve", "refund"]);
    assert.deepEqual(meter.log.refunded, ["assistant_unavailable"]);
  });

  test("a client that leaves before the first token is refunded, even when the turn ends final", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps, store } = makeDeps({ model: () => gatedModel(gate) });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.ok(first.includes("data-thread") && !first.includes("text-delta"), first);
    await reader.cancel();
    release();
    await settled(meter.log);
    assert.deepEqual(meter.log.refunded, [ASSISTANT_TURN_CLIENT_CANCELLED]);
    assert.deepEqual(meter.log.consumed, []);
    // The answer is still stored: the turn ran to the end.
    const threads = await store.listThreads({ limit: 5, offset: 0 });
    const messages = await waitFor(() => store.listMessages(threads[0].id, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    assert.equal(messages[1].status, "final");
  });

  test("a client that leaves after the first token still pays", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps } = makeDeps({ model: () => gatedModel(gate) });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    const reader = response.body!.getReader();
    release();
    let seen = "";
    while (!seen.includes("text-delta")) {
      const next = await reader.read();
      assert.equal(next.done, false, "the stream ended before the first token");
      seen += new TextDecoder().decode(next.value);
    }
    await reader.cancel();
    await settled(meter.log);
    assert.equal(meter.log.consumed.length, 1);
    assert.deepEqual(meter.log.refunded, []);
  });

  test("without credits: 402 with the balance, the model is never called and no assistant message is stored", async () => {
    let modelCalls = 0;
    const { deps, store } = makeDeps({
      model: () => {
        modelCalls += 1;
        return textModel("nunca");
      },
    });
    const meter = fakeMeter(2);
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    assert.equal(response.status, 402);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
      aiCredits: { balance: 2, nextExpiryAt: null },
      code: "insufficient_ai_credits",
      creditsRequired: 3,
      error: "Not enough AI credits",
    });
    assert.equal(modelCalls, 0);
    const [thread] = await store.listThreads({ limit: 5, offset: 0 });
    const messages = await store.listMessages(thread.id, { limit: 10 });
    assert.deepEqual(messages.map((message) => message.role), ["user"]);
    // The thread is released: the next turn on it is admitted.
    const next = await postTurn({ ...deps, meterTurn: fakeMeter().meterTurn }, { text: "de novo", threadId: thread.id });
    assert.equal(next.status, 200);
    await readSse(next);
  });

  test("the reservation comes after the endpoint check and the thread lock", async () => {
    const meter = fakeMeter();
    const { deps } = makeDeps({ model: () => textModel("ok") });
    const unavailable = await postTurn({ ...deps, endpoint: async () => null, meterTurn: meter.meterTurn }, { text: "oi" });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(meter.log.events, []);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const busy = makeDeps({ model: () => gatedModel(gate) });
    const first = await postTurn({ ...busy.deps, meterTurn: meter.meterTurn }, { text: "primeira" });
    const reader = first.body!.getReader();
    const threadId = threadIdFromTurn(new TextDecoder().decode((await reader.read()).value));
    const second = await postTurn({ ...busy.deps, meterTurn: meter.meterTurn }, { text: "segunda", threadId });
    assert.equal(second.status, 409);
    assert.deepEqual(meter.log.events, ["reserve"]);
    release();
    while (!(await reader.read()).done);
    await settled(meter.log);
  });

  // ---- A39 complement: the settlement waits for the outcome and the delivery ----

  test("a final that settles before a slow client cancels is refunded: the delivery decides, not the order", async () => {
    const { deps, store } = makeDeps({ model: () => textModel("Resposta pronta.") });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    assert.equal(response.status, 200);
    // The model is done and its answer stored before the client reads anything.
    const [thread] = await store.listThreads({ limit: 5, offset: 0 });
    const messages = await waitFor(() => store.listMessages(thread.id, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    assert.equal(messages[1].status, "final");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(meter.log.events, ["reserve"], "a final waits for the delivery");
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.ok(first.includes("data-thread") && !first.includes("text-delta"), first);
    await reader.cancel();
    await settled(meter.log);
    assert.deepEqual(meter.log.refunded, [ASSISTANT_TURN_CLIENT_CANCELLED]);
    assert.deepEqual(meter.log.consumed, []);
  });

  test("a first token queued behind the last read, never read, does not count as delivered", async () => {
    const { deps, store } = makeDeps({ model: () => textModel("Resposta pronta.") });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    const [thread] = await store.listThreads({ limit: 5, offset: 0 });
    await waitFor(() => store.listMessages(thread.id, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    const reader = response.body!.getReader();
    let seen = "";
    // Up to the part right before the first token; the client stalls there
    // (time enough for a read-ahead to take the next part) and leaves.
    while (!seen.includes('"type":"text-start"')) {
      const next = await reader.read();
      assert.equal(next.done, false, "the stream ended before the text started");
      seen += new TextDecoder().decode(next.value);
    }
    assert.ok(!seen.includes("text-delta"), seen);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(meter.log.events, ["reserve"]);
    await reader.cancel();
    await settled(meter.log);
    assert.deepEqual(meter.log.refunded, [ASSISTANT_TURN_CLIENT_CANCELLED]);
  });

  test("a final that settles before the client reads is consumed once the first token is read", async () => {
    const { deps, store } = makeDeps({ model: () => textModel("Resposta pronta.") });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    const [thread] = await store.listThreads({ limit: 5, offset: 0 });
    await waitFor(() => store.listMessages(thread.id, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    const reader = response.body!.getReader();
    let seen = "";
    while (!seen.includes("text-delta")) {
      const next = await reader.read();
      assert.equal(next.done, false, "the stream ended before the first token");
      seen += new TextDecoder().decode(next.value);
    }
    await reader.cancel();
    await settled(meter.log);
    assert.deepEqual(meter.log.events, ["reserve", "consume"]);
  });

  test("a final whose body is never read nor cancelled stays reserved, and its thread is free again", async () => {
    const { deps, store } = makeDeps({ model: () => textModel("Resposta pronta.") });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    const [thread] = await store.listThreads({ limit: 5, offset: 0 });
    await waitFor(() => store.listMessages(thread.id, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(meter.log.events, ["reserve"], "neither consumed nor refunded: the sweeper settles it");
    const next = await postTurn({ ...deps, meterTurn: fakeMeter().meterTurn }, { text: "de novo", threadId: thread.id });
    assert.equal(next.status, 200);
    await readSse(next);
    // A late read still decides it.
    await readSse(response);
    await settled(meter.log);
    assert.deepEqual(meter.log.events, ["reserve", "consume"]);
  });

  test("settling an earlier turn never frees the lock a newer turn of the same thread holds", async () => {
    let releaseB!: () => void;
    const holdB = new Promise<void>((resolve) => {
      releaseB = resolve;
    });
    let calls = 0;
    const { deps, store } = makeDeps({
      model: () => {
        calls += 1;
        return calls === 1 ? textModel("Resposta A.") : gatedModel(holdB);
      },
    });
    const meter = fakeMeter();
    const charged = { ...deps, meterTurn: meter.meterTurn };
    // A is stored but its body is not read yet, so its credits wait.
    const a = await postTurn(charged, { text: "A" });
    const [thread] = await store.listThreads({ limit: 5, offset: 0 });
    await waitFor(() => store.listMessages(thread.id, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    // B takes the thread and blocks in the model.
    const b = await postTurn(charged, { text: "B", threadId: thread.id });
    assert.equal(b.status, 200);
    assert.equal((await postTurn(charged, { text: "C", threadId: thread.id })).status, 409);
    // Reading A settles it; B still holds the thread.
    await readSse(a);
    await waitFor(() => (meter.log.events.includes("consume") ? true : null));
    const c = await postTurn(charged, { text: "C again", threadId: thread.id });
    assert.equal(c.status, 409, "A's settlement must not release B's lock");
    assert.equal(calls, 2);
    releaseB();
    await readSse(b);
  });

  test("an error refunds without waiting for the delivery", async () => {
    const { deps } = makeDeps({ model: failingModel });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    assert.equal(response.status, 200);
    await settled(meter.log);
    assert.deepEqual(meter.log.refunded, ["ASSISTANT_STREAM_FAILED"]);
    await response.body!.cancel();
    assert.deepEqual(meter.log.events, ["reserve", "refund"]);
  });

  test("a missing final cancelled before its first token keeps its own code", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waitNotice = mockModel(() => ({
      stream: new ReadableStream<unknown>({
        async start(controller) {
          await gate;
          for (const part of [...textParts("Vou verificar."), finish("stop")]) controller.enqueue(part);
          controller.close();
        },
      }),
    }));
    const { deps } = makeDeps({ model: () => waitNotice });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, meterTurn: meter.meterTurn }, { text: "oi" });
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    release();
    await settled(meter.log);
    assert.deepEqual(meter.log.refunded, ["ASSISTANT_TURN_INCOMPLETE"]);
  });

  test("a settlement that fails once is tried again; a second failure leaves it to the sweeper", async () => {
    const once = fakeMeter(null, { failedSettlements: 1 });
    const { deps } = makeDeps({ model: () => textModel("ok") });
    await readSse(await postTurn({ ...deps, meterTurn: once.meterTurn }, { text: "oi" }));
    await settled(once.log);
    assert.deepEqual(once.log.events, ["reserve", "consume failed", "consume"]);

    const twice = fakeMeter(null, { failedSettlements: 2 });
    const failing = makeDeps({ model: failingModel });
    await readSse(await postTurn({ ...failing.deps, meterTurn: twice.meterTurn }, { text: "oi" }));
    await waitFor(() => (twice.log.events.length === 3 ? twice.log : null));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(twice.log.events, ["reserve", "refund failed", "refund failed"]);
  });

  test("a reservation that already existed answers 409 assistant_turn_in_progress: no model, no settlement", async () => {
    let modelCalls = 0;
    const { deps, store } = makeDeps({
      model: () => {
        modelCalls += 1;
        return textModel("nunca");
      },
    });
    const events: string[] = [];
    const response = await postTurn({
      ...deps,
      meterTurn: async () => {
        events.push("reserve");
        return { inProgress: true, reserved: false };
      },
    }, { text: "oi" });
    assert.equal(response.status, 409);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { code: "assistant_turn_in_progress", error: "This turn is already running" });
    assert.equal(modelCalls, 0);
    assert.deepEqual(events, ["reserve"]);
    // The user message stored before the reservation stays; no assistant message.
    const [thread] = await store.listThreads({ limit: 5, offset: 0 });
    assert.deepEqual((await store.listMessages(thread.id, { limit: 10 })).map((message) => message.role), ["user"]);
    // The thread is released.
    const next = await postTurn({ ...deps, meterTurn: fakeMeter().meterTurn }, { text: "de novo", threadId: thread.id });
    assert.equal(next.status, 200);
    await readSse(next);
  });

  test("confirming and undoing a proposal is not a turn and never reaches the meter", async () => {
    const ctx = proposalContext();
    const meter = fakeMeter();
    const deps = { ...ctx.deps, meterTurn: meter.meterTurn };
    const turn = await proposingTurn({ ...ctx, deps }, [MOVE_CALL]);
    await settled(meter.log);
    assert.deepEqual(meter.log.events, ["reserve", "consume"]);
    const [proposal] = turn.proposals;
    assert.equal((await proposalAction(deps, proposal.id, "confirm")).status, 200);
    assert.equal((await proposalAction(deps, proposal.id, "undo")).status, 200);
    assert.deepEqual(meter.log.events, ["reserve", "consume"]);
  });
});

// ---------- the turn's budget over http (deadline.ts), on a fake clock ----------

describe("assistant turn deadlines over http", () => {
  const timeoutBody = { code: "ASSISTANT_TURN_TIMEOUT", error: "The assistant took too long to answer", phase: "turn", retryable: true };

  test("a budget spent before the stream answers 504 with the typed code, and the model never runs", async () => {
    const clock = fakeTurnClock();
    let modelCalls = 0;
    const { deps } = makeDeps({
      model: () => {
        modelCalls += 1;
        return textModel("nunca");
      },
      status: () => new Promise<AssistantStatus>(() => {}),
    });
    const pending = postTurn({ ...deps, clock }, { text: "oi" });
    await clock.advance(239_999);
    let answered = false;
    void pending.then(() => {
      answered = true;
    });
    await clock.advance(0);
    assert.equal(answered, false, "under 240 s the request still waits");
    await clock.advance(1);
    const response = await pending;
    assert.equal(response.status, 504);
    assert.deepEqual(await response.json(), timeoutBody);
    assert.equal(modelCalls, 0);
    assert.equal(clock.pending(), 0, "the budget's timer is disposed");
  });

  test("a reservation that arrives after the budget ran out is refunded, and the thread is free again", async () => {
    const clock = fakeTurnClock();
    const { deps } = makeDeps({ model: () => textModel("ok") });
    const log: string[] = [];
    let resolveReservation!: (reservation: AssistantTurnReservation) => void;
    const meterTurn: NonNullable<AssistantRequestDeps["meterTurn"]> = () =>
      new Promise((resolve) => {
        resolveReservation = resolve;
      });
    const pending = postTurn({ ...deps, clock, meterTurn }, { text: "oi" });
    await clock.advance(240_000);
    const response = await pending;
    assert.equal(response.status, 504);
    assert.deepEqual(await response.json(), timeoutBody);
    resolveReservation({
      consume: async () => {
        log.push("consume");
      },
      refund: async (code) => {
        log.push(`refund ${code}`);
      },
      reserved: true,
    });
    await waitFor(() => (log.length > 0 ? log : null));
    assert.deepEqual(log, ["refund ASSISTANT_TURN_TIMEOUT"]);
    // The thread lock went with the 504: the next turn of that thread runs.
    const threads = await deps.store.listThreads({ limit: 10, offset: 0 });
    assert.equal(threads.length, 1);
    const next = await postTurn({ ...deps, clock }, { text: "de novo", threadId: threads[0].id });
    assert.equal(next.status, 200);
    await readSse(next);
  });

  test("the budget starts with the request: 100 s before the stream leave 140 s to the attempt (turn phase)", async () => {
    const clock = fakeTurnClock();
    const feed = pushableStream();
    const { deps } = makeDeps({ model: () => mockModel(() => ({ stream: feed.stream })) });
    const slowStore: AssistantStore = {
      ...deps.store,
      listMessages: async (threadId, options) => {
        await new Promise((resolve) => clock.setTimeout(() => resolve(undefined), 100_000));
        return deps.store.listMessages(threadId, options);
      },
    };
    const pending = postTurn({ ...deps, clock, store: slowStore }, { text: "oi" });
    await clock.advance(100_000);
    const response = await pending;
    assert.equal(response.status, 200);
    const reading = readSse(response);
    feed.push({ id: "t1", type: "text-start" });
    for (let index = 0; index < 4; index++) {
      await clock.advance(30_000);
      feed.push({ delta: ".", id: "t1", type: "text-delta" });
    }
    await clock.advance(20_000);
    const body = await reading;
    const errors = sseDataParts(body).filter((part) => part.type === "error");
    assert.deepEqual(errors, [{ errorText: encodeAssistantTurnTerminal({ code: "ASSISTANT_TURN_TIMEOUT", phase: "turn", retryable: true }), type: "error" }]);
  });

  test("a turn that times out mid-stream refunds its credits with ASSISTANT_TURN_TIMEOUT and stores the code", async () => {
    const clock = fakeTurnClock();
    const feed = pushableStream();
    const { deps, store } = makeDeps({ model: () => mockModel(() => ({ stream: feed.stream })) });
    const meter = fakeMeter();
    const response = await postTurn({ ...deps, clock, meterTurn: meter.meterTurn }, { text: "oi" });
    assert.equal(response.status, 200);
    const reading = readSse(response);
    feed.push({ id: "t1", type: "text-start" });
    await clock.advance(60_000);
    const body = await reading;
    await settled(meter.log);
    assert.deepEqual(meter.log.refunded, ["ASSISTANT_TURN_TIMEOUT"]);
    assert.deepEqual(meter.log.consumed, []);
    const errors = sseDataParts(body).filter((part) => part.type === "error");
    assert.deepEqual(errors, [{ errorText: encodeAssistantTurnTerminal({ code: "ASSISTANT_TURN_TIMEOUT", phase: "inactivity", retryable: true }), type: "error" }]);
    const threadId = threadIdFromTurn(body);
    const messages = await waitFor(() => store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)));
    assert.equal(messages[1].errorCode, "ASSISTANT_TURN_TIMEOUT");
  });

  // The first user-message write of the store hangs until released; the
  // write then goes on to the real store (or fails, with `fail`).
  function heldFirstUserWrite(store: AssistantStore, options: { fail?: boolean } = {}) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    const heldStore: AssistantStore = {
      ...store,
      appendMessage: (message: AssistantMessage) => {
        if (held || message.role !== "user") return store.appendMessage(message);
        held = true;
        return gate.then(() => {
          if (options.fail) throw new Error("D1_ERROR: database is locked");
          return store.appendMessage(message);
        });
      },
    };
    return { release, store: heldStore };
  }

  // A model that records each prompt it gets and answers "resposta".
  function promptRecorder() {
    const prompts: string[] = [];
    const model = () =>
      new MockLanguageModelV4({
        doStream: (async (options: { prompt: unknown }) => {
          prompts.push(JSON.stringify(options.prompt));
          return { stream: modelStream([...textParts("resposta"), finish("stop")]) };
        }) as unknown as MockLanguageModelV4["doStream"],
        modelId: "mock",
      });
    return { model, prompts };
  }

  // The held question over the route: no 504 while the write hangs past
  // the budget, a second turn of the thread gets the 409, and the 504
  // leaves only once the write settled; the next turn then sees the old
  // question once, and the thread's updatedAt only moves forward.
  async function assertHeldQuestion(input: {
    clock: ReturnType<typeof fakeTurnClock>;
    deps: AssistantRequestDeps;
    heldStore: AssistantStore;
    prompts: string[];
    release: () => void;
    store: AssistantStore;
  }) {
    const { clock, deps, heldStore, prompts, release, store } = input;
    const meter = fakeMeter();
    const pending = postTurn({ ...deps, clock, meterTurn: meter.meterTurn, store: heldStore }, { text: "pergunta antiga", threadId: T1 });
    let answered = false;
    void pending.then(() => {
      answered = true;
    });
    await clock.advance(300_000);
    assert.equal(answered, false, "no 504 while the question's write is pending, even past 240 s");
    const busy = await postTurn({ ...deps, clock, meterTurn: meter.meterTurn, store: heldStore }, { text: "outra", threadId: T1 });
    assert.equal(busy.status, 409);
    assert.equal(((await busy.json()) as { code: string }).code, "turn_in_progress");
    release();
    const response = await pending;
    assert.equal(response.status, 504);
    assert.deepEqual(await response.json(), timeoutBody);
    // The credits come after the question: nothing was reserved, so there
    // is nothing to refund and nothing consumed; the model never ran.
    assert.deepEqual(meter.log.events, []);
    assert.equal(prompts.length, 0);
    assert.equal(clock.pending(), 0, "the budget's timer is disposed");
    const [old] = await store.listMessages(T1, { limit: 10 });
    assert.equal(old.text, "pergunta antiga");
    const stampedOld = (await store.getThread(T1))!.updatedAt;
    assert.equal(stampedOld, old.createdAt);
    // The thread went free with the 504: the next turn runs and reads the
    // old question in its history, once.
    const next = await postTurn({ ...deps, clock, meterTurn: meter.meterTurn, store: heldStore }, { text: "pergunta nova", threadId: T1 });
    assert.equal(next.status, 200);
    await readSse(next);
    const after = await waitFor(() => store.listMessages(T1, { limit: 10 }).then((items) => (items.length === 3 ? items : null)));
    assert.deepEqual(after.map((message) => [message.role, message.text]), [["user", "pergunta antiga"], ["user", "pergunta nova"], ["assistant", "resposta"]]);
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].split("pergunta antiga").length - 1, 1, "the old question enters the next prompt once");
    assert.ok(prompts[0].includes("pergunta nova"));
    const stampedNext = (await store.getThread(T1))!.updatedAt;
    assert.ok(stampedNext > stampedOld, "updatedAt only moves forward");
    assert.equal(stampedNext, after[2].createdAt);
  }

  test("a question write held past 240 s holds the thread (409) and the 504 until it lands; the next turn sees it once", async () => {
    const clock = fakeTurnClock();
    const recorder = promptRecorder();
    const { deps, store } = makeDeps({ model: recorder.model });
    await store.createThread({ id: T1, now: ISO(0), title: "T" });
    const held = heldFirstUserWrite(store);
    await assertHeldQuestion({ clock, deps, heldStore: held.store, prompts: recorder.prompts, release: held.release, store });
  });

  test("a question write that fails after the budget ran out answers 504, not 503, and frees the thread", async () => {
    const clock = fakeTurnClock();
    const { deps, store } = makeDeps({ model: () => textModel("ok") });
    await store.createThread({ id: T1, now: ISO(0), title: "T" });
    const held = heldFirstUserWrite(store, { fail: true });
    const pending = postTurn({ ...deps, clock, store: held.store }, { text: "pergunta antiga", threadId: T1 });
    await clock.advance(240_000);
    held.release();
    const response = await pending;
    assert.equal(response.status, 504);
    assert.deepEqual(await response.json(), timeoutBody);
    assert.deepEqual(await store.listMessages(T1, { limit: 10 }), []);
    assert.equal((await store.getThread(T1))!.updatedAt, ISO(0));
    const next = await postTurn({ ...deps, clock, store: held.store }, { text: "de novo", threadId: T1 });
    assert.equal(next.status, 200);
    await readSse(next);
  });

  test("a new thread's creation held past 240 s answers 504 only once the thread is written", async () => {
    const clock = fakeTurnClock();
    const { deps, store } = makeDeps({ model: () => textModel("ok") });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const heldStore: AssistantStore = { ...store, createThread: (input) => gate.then(() => store.createThread(input)) };
    const pending = postTurn({ ...deps, clock, store: heldStore }, { text: "oi" });
    let answered = false;
    void pending.then(() => {
      answered = true;
    });
    await clock.advance(300_000);
    assert.equal(answered, false, "no 504 while the thread's write is pending");
    release();
    assert.equal((await pending).status, 504);
    // Written before the 504, never after it; no question in it.
    const threads = await store.listThreads({ limit: 10, offset: 0 });
    assert.equal(threads.length, 1);
    assert.deepEqual(await store.listMessages(threads[0].id, { limit: 10 }), []);
  });

  // The reviewer's probe (review-20261019T152214) over the route, on the
  // production libSQL adapter (createLibsqlD1) and the D1 store: the first
  // question's SELECT or batch is held in the driver while the route's clock
  // runs past its deadline. The database's clock is the real one and the
  // route's is a fake one far from it (the skew the probe simulated): with
  // the write awaited before the 504, no clock is compared, and the old
  // question never lands after the next turn's write.
  for (const stage of ["select", "batch"] as const) {
    test(`libSQL (${stage} held): the old question lands before the 504 and never rolls the next turn's updatedAt back`, async () => {
      const client = createClient({ url: "file::memory:" });
      try {
        const migrations = fileURLToPath(new URL("../../../migrations/", import.meta.url));
        for (const name of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
          await client.executeMultiple(readFileSync(join(migrations, name), "utf8"));
        }
        await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('u1', 'u1@example.test', 'pro', 1, 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')");
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        let armed = false;
        let held = false;
        const db = createLibsqlD1({
          batch: async (statements, mode) => {
            // The question's batch (the turn's claim is a batch of its own).
            const first = statements[0];
            const sql = typeof first === "string" ? first : first?.sql ?? "";
            if (armed && stage === "batch" && !held && sql.startsWith("INSERT INTO assistant_messages")) {
              held = true;
              await gate;
            }
            return client.batch(statements, mode);
          },
          execute: async (statement) => {
            const sql = typeof statement === "string" ? statement : statement.sql;
            if (armed && stage === "select" && !held && sql.startsWith("SELECT id FROM assistant_threads")) {
              held = true;
              await gate;
            }
            return client.execute(statement);
          },
        });
        const store = cloudAssistantStore({ DB: db }, "u1");
        await store.createThread({ id: T1, now: ISO(0), title: "T" });
        armed = true;
        const clock = fakeTurnClock();
        const recorder = promptRecorder();
        const { deps } = makeDeps({ model: recorder.model });
        await assertHeldQuestion({ clock, deps: { ...deps, store }, heldStore: store, prompts: recorder.prompts, release, store });
        assert.ok(held, `the ${stage} was held`);
      } finally {
        client.close();
      }
    });
  }

  test("the chain's model receives the turn's budget in its context", async () => {
    let budgetLeft: number | null = null;
    const { deps } = makeDeps({
      model: (_endpoint, context) => {
        budgetLeft = context.turnBudget?.remainingMs() ?? null;
        return textModel("ok");
      },
    });
    const clock = fakeTurnClock();
    await readSse(await postTurn({ ...deps, clock }, { text: "oi" }));
    assert.equal(budgetLeft, 240_000);
  });
});


async function stopTurn(deps: AssistantRequestDeps, threadId: string, turnId: unknown): Promise<Response> {
  return handleAssistantRequest(request(`/api/assistant/threads/${threadId}/stop`, {
    body: JSON.stringify({ turnId }), method: "POST",
  }), deps);
}

test("stop aborts the model, stores partial text and releases only its own turn", async () => {
  const feed = pushableStream();
  let signal: AbortSignal | undefined;
  const model = new MockLanguageModelV4({
    doStream: async (options) => { signal = options.abortSignal; return { stream: feed.stream }; },
  });
  const { deps, store } = makeDeps({ model: () => model });
  await store.createThread({ id: T1, now: ISO(0), title: "Stop" });
  const response = await postTurn(deps, { text: "Question", threadId: T1 });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let body = "";
  while (!body.includes('"turnId"')) body += decoder.decode((await reader.read()).value);
  const part = sseDataParts(body).find((part) => part.type === "data-thread");
  assert.ok(part && typeof part.data === "object" && part.data !== null && "turnId" in part.data);
  const turnId = String(part.data.turnId);
  feed.push({ id: "t1", type: "text-start" });
  feed.push({ delta: "Partial answer", id: "t1", type: "text-delta" });
  while (!body.includes("Partial answer")) body += decoder.decode((await reader.read()).value);

  const stopped = await stopTurn(deps, T1, turnId);

  assert.deepEqual(await stopped.json(), { stopped: true });
  assert.equal(signal?.aborted, true);
  const messages = await store.listMessages(T1, { limit: 20 });
  assert.equal(messages.at(-1)?.status, "stopped");
  assert.equal(messages.at(-1)?.text, "Partial answer");
  assert.deepEqual(await store.listProposals(T1), []);
  const reopened = await handleAssistantRequest(request(`/api/assistant/threads/${T1}`), deps);
  assert.equal((await reopened!.json()).messages.at(-1).status, "stopped");
  const nextFeed = pushableStream();
  let nextSignal: AbortSignal | undefined;
  deps.model = () => new MockLanguageModelV4({ doStream: async (options) => { nextSignal = options.abortSignal; return { stream: nextFeed.stream }; } });
  const next = await postTurn(deps, { text: "Next question", threadId: T1 });
  assert.equal(next.status, 200);
  assert.deepEqual(await (await stopTurn(deps, T1, turnId)).json(), { stopped: false });
  const nextReading = readSse(next);
  nextFeed.push({ id: "t1", type: "text-start" });
  for (const part of [...textParts("Next answer").slice(1), finish("stop")]) nextFeed.push(part);
  nextFeed.close();
  await nextReading;
  assert.equal(nextSignal?.aborted, false);
  await reader.cancel();
});

test("stop validates its body and hides threads owned by another account", async () => {
  const { deps, store } = makeDeps();
  await store.createThread({ id: T1, now: ISO(0), title: "Owned" });
  const stranger = { ...deps, store: cloudAssistantStore({}, "someone-else") };
  assert.equal((await stopTurn(stranger, T1, "amg_aaaaaaaaaaaaaaaaaaaaaaaa")).status, 404);
  for (const turnId of [null, 1, "invalid"]) {
    assert.equal((await stopTurn(deps, T1, turnId)).status, 400);
  }
  assert.deepEqual(await (await stopTurn(deps, T1, "amg_aaaaaaaaaaaaaaaaaaaaaaaa")).json(), { stopped: false });
});


test("a durable stop from another instance is checked between model steps and settles reported usage", async () => {
  const { deps, store } = makeDeps();
  const otherInstance = cloudAssistantStore({}, "u1");
  await store.createThread({ id: T1, now: ISO(0), title: "Cross instance" });
  let turnId = "";
  let calls = 0;
  const charges: AssistantTurnCharge[] = [];
  const refunds: string[] = [];
  deps.meterTurn = async ({ messageId }) => {
    turnId = messageId;
    return { reserved: true, consume: async (charge) => { charges.push(charge); }, refund: async (code) => { refunds.push(code); } };
  };
  deps.toolHost = { callTool: async () => {
    assert.equal(await otherInstance.requestTurnStop(T1, turnId, ISO(5)), true);
    return { sessions: [] };
  } };
  deps.model = () => mockModel(() => {
    calls += 1;
    return { stream: modelStream([
      ...textParts("Known partial"), toolCallPart("read", "pinar_list_sessions", {}), finish("tool-calls", 7, 11),
    ]) };
  });

  const response = await postTurn(deps, { text: "Read then continue", threadId: T1 });
  await readSse(response);

  assert.equal(calls, 1);
  const messages = await store.listMessages(T1, { limit: 20 });
  assert.equal(messages.at(-1)?.status, "stopped");
  assert.equal(messages.at(-1)?.text, "Known partial");
  assert.deepEqual(refunds, []);
  assert.equal(charges.length, 1);
  assert.equal(charges[0].inputTokens, 7);
  assert.equal(charges[0].outputTokens, 11);
});

test("a stop during proposal preparation prevents its write and refunds when no usage was reported", async () => {
  const { deps, store } = proposalContext();
  const entered = Promise.withResolvers<void>();
  const prepared = Promise.withResolvers<void>();
  const reader = deps.reader;
  deps.reader = { ...reader, session: async (...args) => { entered.resolve(); await prepared.promise; return reader.session(...args); } };
  const refunds: string[] = [];
  let turnId = "";
  deps.meterTurn = async ({ messageId }) => {
    turnId = messageId;
    return { reserved: true, consume: async () => { assert.fail("unreported usage cannot be charged"); }, refund: async (code) => { refunds.push(code); } };
  };
  deps.model = () => scriptedModel([[toolCallPart("move", "pinar_move_session", { sessionId: fx("session-1"), collectionId: fx("col-b") }), finish("tool-calls", 0, 0)]]);
  await store.createThread({ id: T1, now: ISO(0), title: "Proposal" });
  const response = await postTurn(deps, { text: "Move", threadId: T1 });
  const reading = readSse(response);
  await entered.promise;

  assert.deepEqual(await (await stopTurn(deps, T1, turnId)).json(), { stopped: true });
  prepared.resolve();
  await reading;

  assert.deepEqual(await store.listProposals(T1), []);
  assert.deepEqual(refunds, ["assistant_turn_stopped"]);
  assert.equal((await store.listMessages(T1, { limit: 20 })).at(-1)?.status, "stopped");
});


test("libSQL migration 0041 shares active turn claims and stop requests across stores", async () => {
  const client = createClient({ url: "file::memory:" });
  try {
    const directory = new URL("../../../migrations/", import.meta.url);
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
      await client.executeMultiple(readFileSync(new URL(file, directory), "utf8"));
    }
    await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('u1', 'stop@example.test', 'pro', 1, 'active', 'now', 'now')");
    const env = { DB: createLibsqlD1(client) };
    const first = cloudAssistantStore(env, "u1");
    const second = cloudAssistantStore(env, "u1");
    await first.createThread({ id: T1, now: ISO(0), title: "Shared" });
    const turn = { ask: null, createdAt: ISO(1), errorCode: null, id: "amg_aaaaaaaaaaaaaaaaaaaaaaaa", role: "assistant", status: "running", text: "", threadId: T1 } satisfies AssistantMessage;

    assert.equal(await first.startTurn(turn), true);
    assert.equal(await second.startTurn({ ...turn, id: "amg_bbbbbbbbbbbbbbbbbbbbbbbb" }), false);
    assert.equal(await second.requestTurnStop(T1, turn.id, ISO(2)), true);

    assert.equal(await first.isTurnStopRequested(T1, turn.id), true);
    await first.appendMessage({ ...turn, status: "stopped", text: "Partial" });
    assert.equal((await second.listMessages(T1, { limit: 10 }))[0]?.text, "Partial");
    assert.equal((await second.listMessages(T1, { limit: 10 }))[0]?.status, "stopped");
    assert.equal(await second.startTurn({ ...turn, id: "amg_bbbbbbbbbbbbbbbbbbbbbbbb" }), true);
  } finally { client.close(); }
});


test("the request abort signal stops its server turn and preserves the partial answer", async () => {
  const feed = pushableStream();
  const requestAbort = new AbortController();
  let modelSignal: AbortSignal | undefined;
  const stored = Promise.withResolvers<void>();
  const { deps, store } = makeDeps({ model: () => new MockLanguageModelV4({ doStream: async (options) => { modelSignal = options.abortSignal; return { stream: feed.stream }; } }) });
  deps.store = { ...store, appendMessage: async (message) => { await store.appendMessage(message); if (message.status === "stopped") stored.resolve(); } };
  const response = await handleAssistantRequest(request("/api/assistant/turn", { method: "POST", body: JSON.stringify({ text: "Question" }), signal: requestAbort.signal }), deps);
  assert.ok(response);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  feed.push({ id: "t1", type: "text-start" });
  feed.push({ delta: "Partial", id: "t1", type: "text-delta" });
  while (!text.includes("Partial")) text += decoder.decode((await reader.read()).value);

  requestAbort.abort();
  await stored.promise;

  assert.equal(modelSignal?.aborted, true);
  const [thread] = await store.listThreads({ limit: 10, offset: 0 });
  const messages = await store.listMessages(thread.id, { limit: 10 });
  assert.equal(messages.at(-1)?.status, "stopped");
  assert.equal(messages.at(-1)?.text, "Partial");
  await reader.cancel();
});


test("an answer persistence failure releases the durable thread lock", async () => {
  const { deps, store } = makeDeps({ model: () => textModel("Answer") });
  const released = Promise.withResolvers<void>();
  deps.store = {
    ...store,
    appendMessage: async (message) => { if (message.role === "assistant") throw new Error("write failed"); await store.appendMessage(message); },
    discardTurn: async (threadId, turnId) => { await store.discardTurn(threadId, turnId); released.resolve(); },
  };
  const response = await postTurn(deps, { text: "Question" });
  await readSse(response);
  await released.promise;
  const [thread] = await store.listThreads({ limit: 10, offset: 0 });

  const next = await postTurn({ ...deps, store }, { text: "Next question", threadId: thread.id });

  assert.equal(next.status, 200);
  await readSse(next);
});


// ---------- abandoned turns, the durable stop while streaming, reported usage ----------

// A running claim left on T1 by an instance that died, started `ageMs`
// before the next turn's first stamp (makeDeps' clock starts at NOW + 1 s).
async function abandonedClaim(store: AssistantStore, ageMs: number): Promise<AssistantMessage> {
  const claim: AssistantMessage = { ask: null, createdAt: new Date(NOW + 1_000 - ageMs).toISOString(), errorCode: null, id: "amg_abandonedabandonedabando", role: "assistant", status: "running", text: "", threadId: T1 };
  assert.equal(await store.startTurn(claim), true);
  return claim;
}

test("a running turn older than the turn deadline no longer locks its thread: the new turn takes it over and closes it as a timeout", async () => {
  // ARRANGE
  const { deps, store } = makeDeps({ model: () => textModel("Fresh answer") });
  await store.createThread({ id: T1, now: ISO(-600), title: "Abandoned" });
  const claim = await abandonedClaim(store, ASSISTANT_TURN_ABANDONED_AFTER_MS + 30_000);

  // ACT
  const response = await postTurn(deps, { text: "Anyone there?", threadId: T1 });
  await readSse(response);

  // ASSERT
  assert.equal(response.status, 200);
  const messages = await waitFor(() => store.listMessages(T1, { limit: 20 }).then((items) => (items.length === 3 ? items : null)));
  assert.deepEqual(messages.map((message) => [message.id === claim.id ? "abandoned" : message.role, message.status, message.errorCode]), [
    ["abandoned", "error", "ASSISTANT_TURN_TIMEOUT"],
    ["user", "final", null],
    ["assistant", "final", null],
  ]);
});

test("a running turn younger than the turn deadline still answers 409 turn_in_progress", async () => {
  // ARRANGE
  const { deps, store } = makeDeps({ model: () => textModel("Never") });
  await store.createThread({ id: T1, now: ISO(-600), title: "Busy" });
  await abandonedClaim(store, ASSISTANT_TURN_ABANDONED_AFTER_MS - 30_000);

  // ACT
  const response = await postTurn(deps, { text: "Again?", threadId: T1 });

  // ASSERT
  assert.equal(response.status, 409);
  assert.equal(((await response.json()) as { code: string }).code, "turn_in_progress");
});

test("the late answer of a taken-over turn never overwrites its closed row", async () => {
  // ARRANGE
  const { deps, store } = makeDeps({ model: () => textModel("Fresh answer") });
  await store.createThread({ id: T1, now: ISO(-600), title: "Late writer" });
  const claim = await abandonedClaim(store, ASSISTANT_TURN_ABANDONED_AFTER_MS + 30_000);
  await readSse(await postTurn(deps, { text: "Anyone there?", threadId: T1 }));

  // ACT
  await store.appendMessage({ ...claim, createdAt: ISO(60), status: "final", text: "Late answer" });

  // ASSERT
  const closed = (await store.listMessages(T1, { limit: 20 })).find((message) => message.id === claim.id);
  assert.deepEqual([closed?.status, closed?.errorCode, closed?.text], ["error", "ASSISTANT_TURN_TIMEOUT", ""]);
});

test("a stop recorded by another instance during a tool-less answer keeps only the text streamed before it was seen", async () => {
  // ARRANGE
  const clock = fakeTurnClock();
  const feed = pushableStream();
  const { deps, store } = makeDeps({ model: () => mockModel(() => ({ stream: feed.stream })) });
  const otherInstance = cloudAssistantStore({}, "u1");
  await store.createThread({ id: T1, now: ISO(0), title: "Remote stop" });
  const reads: boolean[] = [];
  deps.store = { ...store, isTurnStopRequested: async (threadId, turnId) => {
    const requested = await store.isTurnStopRequested(threadId, turnId);
    reads.push(requested);
    return requested;
  } };
  const response = await postTurn({ ...deps, clock }, { text: "Question", threadId: T1 });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let body = "";
  feed.push({ id: "t1", type: "text-start" });
  feed.push({ delta: "Before stop", id: "t1", type: "text-delta" });
  while (!body.includes("Before stop")) body += decoder.decode((await reader.read()).value);
  await settleIo();
  assert.deepEqual(reads, [false], "the first chunk read the durable stop once");
  const turnId = String((sseDataParts(body).find((part) => part.type === "data-thread")!.data as { turnId: string }).turnId);

  // ACT
  assert.equal(await otherInstance.requestTurnStop(T1, turnId, ISO(5)), true);
  await clock.advance(ASSISTANT_TURN_STOP_POLL_MS);
  feed.push({ delta: " + complete answer after the stop", id: "t1", type: "text-delta" });
  feed.push({ id: "t1", type: "text-end" });
  feed.push(finish("stop"));
  feed.close();
  while (!(await reader.read()).done) { /* drain */ }

  // ASSERT
  const saved = await waitFor(() => store.listMessages(T1, { limit: 20 }).then((items) => items.find((message) => message.id === turnId) ?? null));
  assert.equal(saved.status, "stopped");
  assert.equal(saved.text, "Before stop");
});

test("a stop while a tool is pending charges the usage the provider already reported", async () => {
  // ARRANGE
  const entered = Promise.withResolvers<void>();
  const toolGate = Promise.withResolvers<void>();
  const charges: AssistantTurnCharge[] = [];
  const refunds: string[] = [];
  let turnId = "";
  let providerClosed = false;
  const { deps, store } = makeDeps();
  await store.createThread({ id: T1, now: ISO(0), title: "Usage" });
  deps.meterTurn = async ({ messageId }) => {
    turnId = messageId;
    return { reserved: true, consume: async (charge) => { charges.push(charge); }, refund: async (code) => { refunds.push(code); } };
  };
  deps.toolHost = { callTool: async () => { entered.resolve(); await toolGate.promise; return { sessions: [] }; } };
  const parts = [toolCallPart("read", "pinar_list_sessions", {}), finish("tool-calls", 7, 11)];
  let index = 0;
  deps.model = () => mockModel(() => ({ stream: new ReadableStream({ pull(controller) {
    if (index < parts.length) controller.enqueue(parts[index++]);
    else { providerClosed = true; controller.close(); }
  } }) }));
  const reading = readSse(await postTurn(deps, { text: "Read", threadId: T1 }));
  await entered.promise;
  await settleIo();
  assert.equal(providerClosed, true, "the provider finished with its usage before the stop");

  // ACT
  await stopTurn(deps, T1, turnId);
  toolGate.resolve();
  await reading;

  // ASSERT
  assert.deepEqual(refunds, []);
  assert.deepEqual(charges.map((charge) => [charge.inputTokens, charge.outputTokens]), [[7, 11]]);
});

test("the Stop answers once the partial is stored, while its refund is still pending", async () => {
  // ARRANGE
  const feed = pushableStream();
  const refund = Promise.withResolvers<void>();
  const refunds: string[] = [];
  let turnId = "";
  const { deps, store } = makeDeps({ model: () => mockModel(() => ({ stream: feed.stream })) });
  await store.createThread({ id: T1, now: ISO(0), title: "Pending refund" });
  deps.meterTurn = async ({ messageId }) => {
    turnId = messageId;
    return { reserved: true, consume: async () => {}, refund: async (code) => { refunds.push(code); await refund.promise; } };
  };
  const response = await postTurn(deps, { text: "Question", threadId: T1 });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let body = "";
  feed.push({ id: "t1", type: "text-start" });
  feed.push({ delta: "Partial", id: "t1", type: "text-delta" });
  while (!body.includes("Partial")) body += decoder.decode((await reader.read()).value);

  // ACT
  const stopped = await stopTurn(deps, T1, turnId);

  // ASSERT
  assert.deepEqual(await stopped.json(), { stopped: true });
  assert.deepEqual(refunds, ["assistant_turn_stopped"], "the refund started and is still pending");
  assert.equal((await store.listMessages(T1, { limit: 10 })).at(-1)?.status, "stopped");
  refund.resolve();
  await reader.cancel();
});

// A turn whose model finishes (with `usage` reported, or none) while its
// answer write is held; a Stop arrives during the write. The race resolves
// to what the store kept, "stopped", and the settlement must follow it.
async function stopRacingTheAnswerWrite(usage: [number, number]) {
  const feed = pushableStream();
  const answerEntered = Promise.withResolvers<void>();
  const saveAnswer = Promise.withResolvers<void>();
  const settlements: string[] = [];
  const settled = Promise.withResolvers<void>();
  let turnId = "";
  const { deps, store } = makeDeps({ model: () => mockModel(() => ({ stream: feed.stream })) });
  await store.createThread({ id: T1, now: ISO(0), title: "Race" });
  deps.store = { ...store, appendMessage: async (message) => {
    if (message.role === "assistant") {
      answerEntered.resolve();
      await saveAnswer.promise;
    }
    return store.appendMessage(message);
  } };
  deps.meterTurn = async ({ messageId }) => {
    turnId = messageId;
    return {
      consume: async (charge) => { settlements.push(`consume ${charge.inputTokens}/${charge.outputTokens}`); settled.resolve(); },
      refund: async (code) => { settlements.push(`refund ${code}`); settled.resolve(); },
      reserved: true,
    };
  };
  const response = await postTurn(deps, { text: "Question", threadId: T1 });
  for (const part of [...textParts("Complete answer"), finish("stop", usage[0], usage[1])]) feed.push(part);
  feed.close();
  await answerEntered.promise;
  let answered = false;
  const stopping = stopTurn(deps, T1, turnId).then((result) => {
    answered = true;
    return result;
  });
  await settleIo();
  assert.equal(answered, false, "the Stop waits for the answer write");
  saveAnswer.resolve();
  return { response, settled: settled.promise, settlements, stopping, store };
}

test("a Stop racing the answer write answers once it is stored, while the SSE body is not read", async () => {
  // ARRANGE
  const race = await stopRacingTheAnswerWrite([7, 11]);

  // ACT
  const stopped = await race.stopping;

  // ASSERT
  assert.deepEqual(await stopped.json(), { stopped: true });
  assert.equal((await race.store.listMessages(T1, { limit: 10 })).at(-1)?.status, "stopped");
  await race.response.body!.cancel();
});

for (const delivery of ["read", "cancelled"] as const) {
  test(`a Stop that won the answer write consumes the reported usage (SSE ${delivery})`, async () => {
    // ARRANGE
    const race = await stopRacingTheAnswerWrite([7, 11]);
    await race.stopping;

    // ACT
    if (delivery === "read") await readSse(race.response);
    else await race.response.body!.cancel();
    await race.settled;

    // ASSERT
    assert.deepEqual(race.settlements, ["consume 7/11"]);
  });

  test(`a Stop that won the answer write without reported usage refunds as a stop (SSE ${delivery})`, async () => {
    // ARRANGE
    const race = await stopRacingTheAnswerWrite([0, 0]);
    await race.stopping;

    // ACT
    if (delivery === "read") await readSse(race.response);
    else await race.response.body!.cancel();
    await race.settled;

    // ASSERT
    assert.deepEqual(race.settlements, ["refund assistant_turn_stopped"]);
  });
}

test("a request abort records the turn's stop durably before its answer is stored", async () => {
  // ARRANGE
  const feed = pushableStream();
  const abort = new AbortController();
  const answerEntered = Promise.withResolvers<void>();
  const saveAnswer = Promise.withResolvers<void>();
  let turnId = "";
  const { deps, store } = makeDeps({ model: () => mockModel(() => ({ stream: feed.stream })) });
  await store.createThread({ id: T1, now: ISO(0), title: "Abort" });
  deps.store = { ...store, appendMessage: async (message) => {
    if (message.role === "assistant") {
      answerEntered.resolve();
      await saveAnswer.promise;
    }
    return store.appendMessage(message);
  } };
  deps.meterTurn = async ({ messageId }) => {
    turnId = messageId;
    return { consume: async () => {}, refund: async () => {}, reserved: true };
  };
  const response = await handleAssistantRequest(request("/api/assistant/turn", {
    body: JSON.stringify({ text: "Question", threadId: T1 }), method: "POST", signal: abort.signal,
  }), deps);
  feed.push({ id: "t1", type: "text-start" });
  feed.push({ delta: "Partial", id: "t1", type: "text-delta" });
  await settleIo();

  // ACT
  abort.abort();
  await answerEntered.promise;

  // ASSERT
  assert.equal(await store.isTurnStopRequested(T1, turnId), true, "the stop is durable while the answer write is pending");
  saveAnswer.resolve();
  await response.body!.cancel();
});

test("a proposal held in its owner lookup while the request aborts is never stored for the finished turn (libSQL)", async () => {
  // ARRANGE
  const client = createClient({ url: "file::memory:" });
  try {
    const migrations = fileURLToPath(new URL("../../../migrations/", import.meta.url));
    for (const name of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
      await client.executeMultiple(readFileSync(join(migrations, name), "utf8"));
    }
    await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('u1', 'u1@example.test', 'pro', 1, 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')");
    let holdLookup = false;
    const lookupHeld = Promise.withResolvers<void>();
    const releaseLookup = Promise.withResolvers<void>();
    const db = createLibsqlD1({
      batch: (statements, mode) => client.batch(statements, mode),
      execute: async (statement) => {
        const sql = typeof statement === "string" ? statement : statement.sql;
        if (holdLookup && sql.startsWith("SELECT id FROM assistant_threads WHERE id = ? AND owner_id = ?")) {
          holdLookup = false;
          lookupHeld.resolve();
          await releaseLookup.promise;
        }
        return client.execute(statement);
      },
    });
    const store = cloudAssistantStore({ DB: db }, "u1");
    await store.createThread({ id: T1, now: ISO(0), title: "Held proposal" });
    const ctx = proposalContext();
    const answered = Promise.withResolvers<void>();
    const abort = new AbortController();
    const deps: AssistantRequestDeps = {
      ...ctx.deps,
      model: () => scriptedModel([[MOVE_CALL, finish("tool-calls")], [...textParts("Done"), finish("stop")]]),
      store: {
        ...store,
        appendMessage: async (message) => {
          await store.appendMessage(message);
          if (message.role === "assistant") answered.resolve();
        },
        createProposal: (record) => {
          holdLookup = true;
          return store.createProposal(record);
        },
      },
    };
    const response = await handleAssistantRequest(request("/api/assistant/turn", {
      body: JSON.stringify({ text: "Move it", threadId: T1 }), method: "POST", signal: abort.signal,
    }), deps);
    const reading = readSse(response).catch(() => "");
    await lookupHeld.promise;

    // ACT
    abort.abort();
    await answered.promise;
    releaseLookup.resolve();
    await reading;
    await settleIo();

    // ASSERT
    assert.equal((await store.listMessages(T1, { limit: 10 })).at(-1)?.status, "stopped");
    assert.deepEqual(await store.listProposals(T1), []);
  } finally {
    client.close();
  }
});

// A turn whose first step reads with 7/11 tokens reported and whose second
// step streams "Partial" and then fails at the provider. The Stop: none,
// recorded by another instance before the failure, or sent while the
// error's write is pending.
async function failingAfterPartial(stop: "none" | "beforeFailure" | "duringErrorWrite") {
  const clock = fakeTurnClock();
  let failStep!: ReadableStreamDefaultController<unknown>;
  const secondStep = new ReadableStream<unknown>({ start(controller) { failStep = controller; } });
  let calls = 0;
  const { deps, store } = makeDeps({
    model: () => mockModel(() => {
      calls += 1;
      return { stream: calls === 1 ? modelStream([toolCallPart("read", "pinar_list_sessions", {}), finish("tool-calls", 7, 11)]) : secondStep };
    }),
  });
  const otherInstance = cloudAssistantStore({}, "u1");
  await store.createThread({ id: T1, now: ISO(0), title: "Failing" });
  const errorWriteEntered = Promise.withResolvers<void>();
  const releaseErrorWrite = Promise.withResolvers<void>();
  if (stop === "duringErrorWrite") {
    deps.store = { ...store, appendMessage: async (message) => {
      if (message.role === "assistant") {
        assert.equal(message.status, "error", "the write held is the error's");
        errorWriteEntered.resolve();
        await releaseErrorWrite.promise;
      }
      return store.appendMessage(message);
    } };
  }
  const settlements: string[] = [];
  let turnId = "";
  deps.meterTurn = async ({ messageId }) => {
    turnId = messageId;
    return {
      consume: async (charge) => { settlements.push(`consume ${charge.inputTokens}/${charge.outputTokens}`); },
      refund: async (code) => { settlements.push(`refund ${code}`); },
      reserved: true,
    };
  };
  const response = await postTurn({ ...deps, clock }, { text: "Read then answer", threadId: T1 });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let body = "";
  failStep.enqueue({ id: "t1", type: "text-start" });
  failStep.enqueue({ delta: "Partial", id: "t1", type: "text-delta" });
  while (!body.includes("Partial")) body += decoder.decode((await reader.read()).value);
  if (stop === "beforeFailure") assert.equal(await otherInstance.requestTurnStop(T1, turnId, ISO(5)), true);
  failStep.error(new Error("provider down"));
  if (stop === "duringErrorWrite") {
    await errorWriteEntered.promise;
    const stopping = stopTurn(deps, T1, turnId);
    await settleIo();
    releaseErrorWrite.resolve();
    assert.deepEqual(await (await stopping).json(), { stopped: true });
  }
  while (!(await reader.read()).done) { /* drain */ }
  const saved = await waitFor(() => store.listMessages(T1, { limit: 20 }).then((items) => items.find((message) => message.id === turnId) ?? null));
  await waitFor(() => (settlements.length > 0 ? settlements : null));
  return { saved, settlements };
}

test("a provider failure after a remote Stop keeps the partial and consumes the reported usage", async () => {
  // ACT
  const { saved, settlements } = await failingAfterPartial("beforeFailure");

  // ASSERT
  assert.deepEqual([saved.status, saved.text, saved.errorCode], ["stopped", "Partial", null]);
  assert.deepEqual(settlements, ["consume 7/11"]);
});

test("the same provider failure without a Stop stays an error and refunds it", async () => {
  // ACT
  const { saved, settlements } = await failingAfterPartial("none");

  // ASSERT
  assert.deepEqual([saved.status, saved.text, saved.errorCode], ["error", "", "ASSISTANT_STREAM_FAILED"]);
  assert.deepEqual(settlements, ["refund ASSISTANT_STREAM_FAILED"]);
});

test("a Stop that wins the error's write stores the partial without the error and consumes the reported usage", async () => {
  // ACT
  const { saved, settlements } = await failingAfterPartial("duringErrorWrite");

  // ASSERT
  assert.deepEqual([saved.status, saved.text, saved.errorCode], ["stopped", "Partial", null]);
  assert.deepEqual(settlements, ["consume 7/11"]);
});

test("the next turn's prompt carries the partial of a stopped answer", async () => {
  // ARRANGE
  const captured: unknown[][] = [];
  const { deps, store } = makeDeps({ model: () => promptCapturingModel(captured, () => ({ stream: modelStream([...textParts("Step 3: deploy."), finish("stop")]) })) });
  await store.createThread({ id: T1, now: ISO(-50), title: "Steps" });
  await store.appendMessage({ ask: null, createdAt: ISO(-40), errorCode: null, id: "amg_question_000000000000000", role: "user", status: "final", text: "List the steps", threadId: T1 });
  const stoppedTurn: AssistantMessage = { ask: null, createdAt: ISO(-30), errorCode: null, id: "amg_stopped_0000000000000000", role: "assistant", status: "running", text: "", threadId: T1 };
  assert.equal(await store.startTurn(stoppedTurn), true);
  assert.equal(await store.requestTurnStop(T1, stoppedTurn.id, ISO(-20)), true);
  await store.appendMessage({ ...stoppedTurn, createdAt: ISO(-10), status: "stopped", text: "Step 1: build. Step 2: test." });

  // ACT
  await readSse(await postTurn(deps, { text: "Continue from step 3", threadId: T1 }));

  // ASSERT
  assert.deepEqual(promptConversation(captured[0]), [
    { role: "user", text: "List the steps" },
    { role: "assistant", text: "Step 1: build. Step 2: test." },
    { role: "user", text: "Continue from step 3" },
  ]);
});

test("the thread detail lists a turn still answering last, until its answer is stored (#160)", async () => {
  // ARRANGE
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { deps, store } = makeDeps({ model: () => gatedModel(gate) });
  await store.createThread({ id: T1, now: ISO(0), title: "Running" });
  const response = await postTurn(deps, { text: "Still there?", threadId: T1 });

  // ACT
  const running = await handleAssistantRequest(request(`/api/assistant/threads/${T1}`), deps);
  const runningBody = (await running!.json()) as { messages: AssistantMessage[] };
  release();
  await readSse(response);
  const settled = await waitFor(async () => {
    const detail = await handleAssistantRequest(request(`/api/assistant/threads/${T1}`), deps);
    const body = (await detail!.json()) as { messages: AssistantMessage[] };
    return body.messages.at(-1)?.status === "final" ? body : null;
  });

  // ASSERT
  assert.equal(running!.status, 200);
  assert.deepEqual(runningBody.messages.map((message) => [message.role, message.status]), [["user", "final"], ["assistant", "running"]]);
  assert.deepEqual(settled.messages.map((message) => [message.role, message.status]), [["user", "final"], ["assistant", "final"]]);
  assert.equal(settled.messages[1].id, runningBody.messages[1].id, "the running row is the turn's answer");
});

test("deps.waitUntil receives the turn's persistence: the answer is stored once it settles, with the body never read (#160)", async () => {
  // ARRANGE
  const registered: Promise<unknown>[] = [];
  const { deps, store } = makeDeps({ model: () => textModel("Kept alive") });
  deps.waitUntil = (promise) => {
    registered.push(promise);
  };
  await store.createThread({ id: T1, now: ISO(0), title: "Kept" });

  // ACT
  const response = await postTurn(deps, { text: "Answer after I leave", threadId: T1 });
  await registered[0];

  // ASSERT
  assert.equal(response.status, 200);
  assert.equal(registered.length, 1);
  const messages = await store.listMessages(T1, { limit: 10 });
  assert.deepEqual(messages.map((message) => [message.role, message.status, message.text]), [
    ["user", "final", "Answer after I leave"],
    ["assistant", "final", "Kept alive"],
  ]);
  await response.body?.cancel();
});

describe("assistant code-mode switch in the turn", () => {
  function captureModel(offered: string[][], systems: string[]): AssistantRequestDeps["model"] {
    return () =>
      new MockLanguageModelV4({
        doStream: ((options: {
          prompt: Array<{ content: unknown; role: string }>;
          tools?: Array<{ name: string }>;
        }) => {
          offered.push((options.tools ?? []).map((item) => item.name).sort());
          systems.push(String(options.prompt.find((message) => message.role === "system")?.content));
          return { stream: modelStream([...textParts("ok"), finish("stop")]) };
        }) as unknown as MockLanguageModelV4["doStream"],
        modelId: "mock",
      });
  }

  test('deps.codeMode changes the prompt and the tool list on both surfaces', async () => {
    for (const surface of ["local", "cloud"] as const) {
      for (const codeMode of [false, true]) {
        const offered: string[][] = [];
        const systems: string[] = [];
        const { deps } = makeDeps({ model: captureModel(offered, systems) });
        deps.surface = surface;
        deps.codeMode = codeMode;
        const response = await postTurn(deps, { text: "oi" });
        assert.equal(response.status, 200, `${surface} codeMode=${codeMode}`);
        assert.ok((await readSse(response)).includes("ok"));
        if (codeMode) {
          assert.deepEqual(offered[0], ["pinar_ask", "pinar_execute"], "ask stays when the turn can emit");
          // With code mode on the prompt is the filtered base: it names no
          // direct tool the turn does not offer.
          for (const directTool of ["pinar_list_projects", "pinar_list_collections", "pinar_list_batches", "pinar_list_sessions", "pinar_pins_search", "pinar_move_session", "pinar_move_sessions", "pinar_delete_collection", "pinar_delete_collections"]) {
            assert.ok(!systems[0]!.includes(directTool), `the code-mode prompt must not name ${directTool}`);
          }
          assert.ok(systems[0]!.includes("pinar_execute"));
        } else {
          assert.ok(offered[0]!.includes("pinar_list_sessions"));
          assert.ok(!offered[0]!.includes("pinar_execute"));
          assert.equal(systems[0], ASSISTANT_SYSTEM_PROMPT);
        }
      }
    }
  });

  test('the cloud route gets PINAR_ASSISTANT_CODE_MODE from the adapters: only "on" switches the tools', async () => {
    const chunks = [{ content: "ok" }];
    const lines = [
      ...chunks.flatMap((delta, index) => [
        `data: ${JSON.stringify({
          choices: [{ delta: { content: delta.content, ...(index === 0 ? { role: "assistant" } : {}) }, finish_reason: null, index: 0 }],
          created: 1,
          id: "c1",
          model: "mock",
          object: "chat.completion.chunk",
        })}`,
        "",
      ]),
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop", index: 0 }], created: 1, id: "c1", model: "mock", object: "chat.completion.chunk" })}`,
      "",
      "data: [DONE]",
      "",
    ];
    const bodies: string[] = [];
    const server = Bun.serve({
      fetch: async (incoming) => {
        const url = new URL(incoming.url);
        if (incoming.method === "POST" && url.pathname === "/v1/chat/completions") {
          bodies.push(await incoming.text());
          return new Response(lines.join("\n"), { headers: { "content-type": "text/event-stream" } });
        }
        return new Response("not found", { status: 404 });
      },
      port: 0,
    });
    const client = createClient({ url: "file::memory:" });
    try {
      const migrations = fileURLToPath(new URL("../../../migrations/", import.meta.url));
      for (const name of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
        await client.executeMultiple(readFileSync(join(migrations, name), "utf8"));
      }
      await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('u1', 'u1@example.test', 'pro', 1, 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')");
      const DB = createLibsqlD1({
        batch: (statements, mode) => client.batch(statements, mode),
        execute: (statement) => client.execute(statement),
      });
      for (const flag of [undefined, "", "off", "ON", "on"] as const) {
        resetCloudMemoryStateForTests();
        const vars: Record<string, string> = {
          AI_API_KEY: "sk-ai-test",
          AI_BASE_URL: `http://127.0.0.1:${server.port}/v1`,
          AI_MODEL: "mock",
          AI_TRANSCRIPTION_MODEL: "mock",
          ASSISTANT_ENABLED: "true",
          DEPLOYMENT_ENV: "staging",
        };
        for (const name of ["PINAR_ASSISTANT_CODE_MODE", "PINAR_MCP_CODE_MODE"] as const) {
          if (flag !== undefined) vars[name] = flag;
        }
        const projected = runtimeEnv(edgerCloudEnv((name) => vars[name]));
        const env = { ...projected, DB } as CloudEnv;
        const projectedFlag = flag === "" ? undefined : flag;
        assert.equal(env.PINAR_ASSISTANT_CODE_MODE, projectedFlag, `assistant flag=${String(flag)}`);
        assert.equal(env.PINAR_MCP_CODE_MODE, projectedFlag, `MCP flag=${String(flag)}`);
        const { cookie } = await seedCloudWebSessionForTests({ email: "u1@example.test", id: "u1", plan: "pro" }, env);
        const response = await handleCloudApiRequest(new Request("https://pinar.test/api/assistant/turn", {
          body: JSON.stringify({ text: "oi" }),
          headers: { cookie, "content-type": "application/json" },
          method: "POST",
        }), env);
        assert.equal(response.status, 200, `flag=${String(flag)}`);
        await readSse(response);
        const body = bodies.at(-1)!;
        if (flag === "on") {
          assert.ok(body.includes("pinar_execute"), body.slice(0, 400));
          assert.ok(!body.includes("pinar_list_sessions"), body.slice(0, 400));
          assert.ok(body.includes("Use pinar_execute"), body.slice(0, 400));
        } else {
          assert.ok(body.includes("pinar_list_sessions"), body.slice(0, 400));
          assert.ok(!body.includes("pinar_execute"), body.slice(0, 400));
        }
      }
    } finally {
      server.stop(true);
      client.close();
    }
  });
});

// ---------- PIN-126: a notice under an answer that claims a proposal ----------
describe("PIN-126 claim notice over the real adapter", () => {
  const CLAIM = "Já propus 4 propostas.";

  test("a claim with zero proposals is stored as final with the code, notice on the wire, one provider call", async () => {
    const model = mockModel(() => ({ stream: modelStream([...textParts(CLAIM), finish("stop")]) }));
    const { deps, store } = makeDeps({ model: () => model });
    const response = await postTurn(deps, { text: "prossiga" });
    assert.equal(response.status, 200);
    const body = await readSse(response);
    const parts = sseDataParts(body);
    const threadId = threadIdFromTurn(body);
    const messages = await waitFor(() =>
      store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    // Live: the final message metadata carries the notice, never errorCode.
    assert.deepEqual(parts.find((part) => part.type === "message-metadata"), {
      messageMetadata: { notice: ASSISTANT_PROPOSAL_CLAIM_NOTICE },
      type: "message-metadata",
    });
    assert.equal(model.doStreamCalls.length, 1, "no retry and no extra model call");
    // Stored: the row is a normal final answer; the notice is the error_code.
    assert.equal(messages[1].status, "final");
    assert.equal(messages[1].text, CLAIM);
    assert.equal(messages[1].errorCode, ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED);
    // Replayed by the API as a separate field, with errorCode null.
    const detail = await threadDetail(deps, threadId);
    const publicMessage = detail.messages[1] as Record<string, unknown>;
    assert.equal(publicMessage.notice, ASSISTANT_PROPOSAL_CLAIM_NOTICE);
    assert.equal(publicMessage.errorCode, null);
    assert.equal(publicMessage.text, CLAIM);
  });

  test("a claim with a proposal created in the turn has no notice", async () => {
    const ctx = proposalContext();
    const turn = await proposingTurn(ctx, [MOVE_CALL], { answer: CLAIM });
    assert.equal(turn.proposals.length, 1);
    assert.ok(!turn.parts.some((part) => part.type === "message-metadata"));
    const assistant = turn.messages.find((message) => message.role === "assistant")! as unknown as { errorCode: string | null };
    assert.equal(assistant.errorCode, null);
  });

  test("a normal answer has no notice", async () => {
    const model = mockModel(() => ({ stream: modelStream([...textParts("Duas sessões."), finish("stop")]) }));
    const { deps, store } = makeDeps({ model: () => model });
    const response = await postTurn(deps, { text: "quantas sessões?" });
    assert.equal(response.status, 200);
    const body = await readSse(response);
    const threadId = threadIdFromTurn(body);
    const messages = await waitFor(() =>
      store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    assert.ok(!sseDataParts(body).some((part) => part.type === "message-metadata"));
    assert.equal(messages[1].errorCode, null);
    assert.equal(messages[1].status, "final");
  });

  test("a card answer that claims a proposal has no notice", async () => {
    const ctx = proposalContext();
    const emitted = { questions: [{ question: "Para qual coleção?", options: [{ label: "Checkout" }, { label: "Onboarding" }] }] };
    const response = await postTurn(
      {
        ...ctx.deps,
        model: () => scriptedModel([
          [...textParts(CLAIM), toolCallPart("tc-ask", "pinar_ask", emitted), finish("tool-calls")],
        ]),
      },
      { text: "pergunte e proponha" },
    );
    assert.equal(response.status, 200);
    const body = await readSse(response);
    const threadId = threadIdFromTurn(body);
    const messages = await waitFor(() =>
      ctx.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    assert.ok(!sseDataParts(body).some((part) => part.type === "message-metadata"));
    assert.ok(messages[1].ask !== null, "the card turn still stores its card");
    assert.equal(messages[1].errorCode, null);
  });

  test("a stopped claim has no notice", async () => {
    const feed = pushableStream();
    const model = new MockLanguageModelV4({
      doStream: () => ({ stream: feed.stream }),
    });
    const { deps, store } = makeDeps({ model: () => model });
    await store.createThread({ id: T1, now: ISO(0), title: "Stop claim" });
    const response = await postTurn(deps, { text: "prossiga", threadId: T1 });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let body = "";
    while (!body.includes('"turnId"')) body += decoder.decode((await reader.read()).value);
    const part = sseDataParts(body).find((item) => item.type === "data-thread");
    assert.ok(part && typeof part.data === "object" && part.data !== null && "turnId" in part.data);
    const turnId = String(part.data.turnId);
    feed.push({ id: "t1", type: "text-start" });
    feed.push({ delta: CLAIM, id: "t1", type: "text-delta" });
    while (!body.includes(CLAIM)) body += decoder.decode((await reader.read()).value);
    assert.deepEqual(await (await stopTurn(deps, T1, turnId)).json(), { stopped: true });
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      body += decoder.decode(value, { stream: true });
    }
    const messages = await store.listMessages(T1, { limit: 10 });
    assert.equal(messages.at(-1)?.status, "stopped");
    assert.equal(messages.at(-1)?.text, CLAIM);
    assert.equal(messages.at(-1)?.errorCode, null);
    assert.ok(!sseDataParts(body).some((item) => item.type === "message-metadata"));
  });

  // F1 (terminal-state-race): a Stop accepted between model completion and
  // the final append wins the durable write; the live SSE must agree with
  // the stored stopped row and carry no claim notice.
  test("F1: a late Stop wins the final write on the in-memory adapter, no live notice", async () => {
    const entered = Promise.withResolvers<void>();
    const commit = Promise.withResolvers<void>();
    const { deps, store } = makeDeps({ model: () => textModel(CLAIM) });
    await store.createThread({ id: T1, now: ISO(0), title: "Claim and Stop" });
    deps.store = {
      ...store,
      appendMessage: async (message) => {
        if (message.role === "assistant") {
          entered.resolve();
          await commit.promise;
        }
        return store.appendMessage(message);
      },
    };
    const response = await postTurn(deps, { text: "Prossiga", threadId: T1 });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let body = "";
    let stopping!: Promise<Response>;
    try {
      await entered.promise;
      while (!body.includes('"turnId"')) {
        const part = await reader.read();
        assert.equal(part.done, false);
        body += decoder.decode(part.value, { stream: true });
      }
      const thread = sseDataParts(body).find((part) => part.type === "data-thread");
      const turnId = String((thread?.data as { turnId: string }).turnId);
      stopping = stopTurn(deps, T1, turnId);
      await waitFor(async () => (await store.isTurnStopRequested(T1, turnId)) ? true : null);
    } finally {
      commit.resolve();
    }
    assert.deepEqual(await (await stopping).json(), { stopped: true });
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
    const detail = await threadDetail(deps, T1);
    const row = detail.messages.at(-1) as { errorCode: string | null; notice?: string; status: string; text: string };
    assert.deepEqual({ errorCode: row.errorCode, notice: row.notice, status: row.status, text: row.text }, {
      errorCode: null, notice: undefined, status: "stopped", text: CLAIM,
    });
    assert.equal(sseDataParts(body).find((part) => part.type === "message-metadata"), undefined,
      "the durable stopped turn must not emit a live claim notice");
  });

  test("F1: a late Stop wins the final write on the libSQL adapter, no live notice", async () => {
    const client = createClient({ url: "file::memory:" });
    let commit: (() => void) | undefined;
    try {
      const migrations = fileURLToPath(new URL("../../../migrations/", import.meta.url));
      for (const name of readdirSync(migrations).filter((file) => file.endsWith(".sql")).sort()) {
        await client.executeMultiple(readFileSync(join(migrations, name), "utf8"));
      }
      await client.execute("INSERT INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at) VALUES ('u1', 'u1@example.test', 'pro', 1, 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')");
      const lookupStarted = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      commit = () => release.resolve();
      let lookups = 0;
      const db = createLibsqlD1({
        batch: (statements, mode) => client.batch(statements, mode),
        execute: async (statement) => {
          const sql = typeof statement === "string" ? statement : statement.sql;
          if (sql.startsWith("SELECT id FROM assistant_threads WHERE id = ? AND owner_id = ?") && ++lookups === 2) {
            lookupStarted.resolve();
            await release.promise;
          }
          return client.execute(statement);
        },
      });
      const store = cloudAssistantStore({ DB: db }, "u1");
      const { deps } = makeDeps({ model: () => textModel(CLAIM) });
      const actual = { ...deps, store };
      await store.createThread({ id: T1, now: ISO(0), title: "Claim and Stop" });
      const response = await postTurn(actual, { text: "Prossiga", threadId: T1 });
      assert.equal(response.status, 200);
      const receipt = Promise.withResolvers<string>();
      const reading = (async () => {
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let body = "";
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          body += decoder.decode(chunk.value, { stream: true });
          const part = sseDataParts(body).find((entry) => entry.type === "data-thread");
          if (part) receipt.resolve(String((part.data as { turnId: string }).turnId));
        }
        return body + decoder.decode();
      })();
      await lookupStarted.promise;
      const turnId = await receipt.promise;
      const pending = await threadDetail(actual, T1);
      assert.equal(pending.messages.at(-1)?.status, "running");
      const stopping = stopTurn(actual, T1, turnId);
      await waitFor(async () => (await store.isTurnStopRequested(T1, turnId)) ? true : null);
      release.resolve();
      assert.deepEqual(await (await stopping).json(), { stopped: true });
      const final = await threadDetail(actual, T1);
      const liveNotice = sseDataParts(await reading).find((part) => part.type === "message-metadata");
      const row = final.messages.at(-1) as { errorCode: string | null; notice?: string; status: string; text: string };
      assert.deepEqual({ errorCode: row.errorCode, notice: row.notice, status: row.status, text: row.text }, {
        errorCode: null, notice: undefined, status: "stopped", text: CLAIM,
      });
      assert.equal(liveNotice, undefined, "the accepted, persisted Stop must suppress the notice on SSE");
    } finally {
      commit?.();
      client.close();
    }
  });

  test("F1: a failed final write emits no notice on the live stream", async () => {
    const { deps, store } = makeDeps({ model: () => textModel(CLAIM) });
    deps.store = {
      ...store,
      appendMessage: async (message) => {
        if (message.role === "assistant") throw new Error("write failed");
        return store.appendMessage(message);
      },
    };
    const response = await postTurn(deps, { text: "Prossiga" });
    const body = await readSse(response);
    assert.ok(sseDataParts(body).some((part) => part.type === "text-delta" || part.type === "text-start"),
      "the streamed answer is kept");
    assert.equal(sseDataParts(body).find((part) => part.type === "message-metadata"), undefined,
      "a persistence failure must not publish the claim notice");
  });

  test("the next turn replays the claimed text unchanged", async () => {
    const captured: unknown[][] = [];
    const deps = makeDeps({
      model: () => scriptedModel([[...textParts(CLAIM), finish("stop")]], captured),
    }).deps;
    const first = await postTurn(deps, { text: "prossiga" });
    assert.equal(first.status, 200);
    const body = await readSse(first);
    const threadId = threadIdFromTurn(body);
    await waitFor(() =>
      deps.store.listMessages(threadId, { limit: 10 }).then((items) => (items.length === 2 ? items : null)),
    );
    captured.length = 0; // only the second turn's request from here
    const second = await postTurn(
      { ...deps, model: () => scriptedModel([[...textParts("OK"), finish("stop")]], captured) },
      { threadId, text: "e agora?" },
    );
    assert.equal(second.status, 200);
    await readSse(second);
    assert.equal(captured.length, 1);
    assert.ok(JSON.stringify(captured[0]).includes(CLAIM), "the claimed text is replayed unchanged");
  });
});
