// End-to-end check of the assistant's code mode with the real executor
// (QuickJS sandbox) and the real write buffer: no seam is injected, so this
// is the path a turn takes when PINAR_ASSISTANT_CODE_MODE is on.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ToolSet } from "ai";
import { buildAssistantToolSet, type AssistantProposalSink, type AssistantToolHost } from "./tools";

const SESSIONS = Array.from({ length: 67 }, (_, index) => ({
  collectionId: index % 3 === 0 ? "c-design" : "c-inbox",
  id: `s${index + 1}`,
  pinCount: index % 5,
  title: `Session ${index + 1}`,
}));

function pagedHost(calls: Array<{ args: Record<string, unknown>; name: string }>): AssistantToolHost {
  return {
    async callTool(name, args) {
      calls.push({ args, name });
      if (name !== "pinar.list_sessions") throw new Error(`unexpected read ${name}`);
      const limit = typeof args.limit === "number" ? args.limit : 50;
      const offset = typeof args.offset === "number" ? args.offset : 0;
      return { limit, offset, sessions: SESSIONS.slice(offset, offset + limit) };
    },
  };
}

function recordingSink(): AssistantProposalSink & { proposals: Array<{ args: Record<string, unknown>; tool: string }> } {
  const proposals: Array<{ args: Record<string, unknown>; tool: string }> = [];
  return {
    proposals,
    async propose(tool, args) {
      proposals.push({ args, tool });
      return { status: "awaiting_confirmation", summary: "Proposed" };
    },
  };
}

async function runScript(set: ToolSet, js: string): Promise<Record<string, unknown>> {
  const entry = set.pinar_execute as { execute(input: unknown, options: unknown): Promise<{ data: string; status: string }> };
  const output = await entry.execute({ js }, { abortSignal: new AbortController().signal });
  assert.equal(output.status, "ok", JSON.stringify(output));
  assert.ok(output.data.startsWith("<dados>") && output.data.endsWith("</dados>"), output.data);
  return JSON.parse(output.data.slice("<dados>".length, -"</dados>".length)) as Record<string, unknown>;
}

async function runScriptError(set: ToolSet, js: string): Promise<Record<string, unknown>> {
  const entry = set.pinar_execute as { execute(input: unknown, options: unknown): Promise<unknown> };
  let thrown: unknown;
  try {
    await entry.execute({ js }, { abortSignal: new AbortController().signal });
    throw new Error("a failed script must throw");
  } catch (caught) {
    thrown = caught;
  }
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  const match = /^<dados>(.*)<\/dados>$/s.exec(message);
  assert.ok(match, `the error is wrapped in <dados>: ${message.slice(0, 120)}`);
  return JSON.parse(match[1]!) as Record<string, unknown>;
}

describe("assistant code mode with the real executor and write buffer", () => {
  test("one pinar_execute call pages through 67 sessions and returns an aggregate", async () => {
    const calls: Array<{ args: Record<string, unknown>; name: string }> = [];
    const sink = recordingSink();
    const set = buildAssistantToolSet({ codeMode: true, host: pagedHost(calls), kinds: ["read", "write"], proposals: sink, surface: "local" });
    const payload = await runScript(set, `
      const all = [];
      for (let offset = 0; ; offset += 25) {
        const page = await pinar.listSessions({ limit: 25, offset });
        all.push(...page.sessions);
        if (page.sessions.length < 25) break;
      }
      const byCollection = {};
      for (const session of all) byCollection[session.collectionId] = (byCollection[session.collectionId] ?? 0) + 1;
      return { byCollection, total: all.length };
    `);
    assert.equal(payload.status, "ok");
    assert.deepEqual(payload.result, { byCollection: { "c-design": 23, "c-inbox": 44 }, total: 67 });
    assert.deepEqual(calls.map((call) => call.args.offset), [0, 25, 50]);
    assert.equal(sink.proposals.length, 0);
  });

  test("three move_session writes to one destination become a single move_sessions proposal", async () => {
    const sink = recordingSink();
    const set = buildAssistantToolSet({ codeMode: true, host: pagedHost([]), kinds: ["read", "write"], proposals: sink, surface: "local" });
    const payload = await runScript(set, `
      const page = await pinar.listSessions({ limit: 3, offset: 0 });
      for (const session of page.sessions) await pinar.moveSession({ collectionId: "c-design", sessionId: session.id });
      return page.sessions.length;
    `);
    assert.equal(payload.status, "ok");
    assert.equal(payload.result, 3);
    assert.deepEqual(sink.proposals, [{ args: { collectionId: "c-design", sessionIds: ["s1", "s2", "s3"] }, tool: "pinar.move_sessions" }]);
    assert.deepEqual(payload.proposal, { status: "awaiting_confirmation", summary: "Proposed" });
  });

  test("mixed writes propose nothing and tell the model why", async () => {
    const sink = recordingSink();
    const set = buildAssistantToolSet({ codeMode: true, host: pagedHost([]), kinds: ["read", "write"], proposals: sink, surface: "local" });
    const payload = await runScript(set, `
      await pinar.moveSession({ collectionId: "c-design", sessionId: "s1" });
      await pinar.deleteCollection({ collectionId: "c-inbox" });
      return "done";
    `);
    assert.equal(payload.status, "ok");
    assert.equal(sink.proposals.length, 0);
    assert.equal((payload.writesRefused as { reason: string }).reason, "mixed_families");
  });

  test("a script that fails after a write proposes nothing", async () => {
    const sink = recordingSink();
    const set = buildAssistantToolSet({ codeMode: true, host: pagedHost([]), kinds: ["read", "write"], proposals: sink, surface: "local" });
    const payload = await runScriptError(set, `
      await pinar.moveSession({ collectionId: "c-design", sessionId: "s1" });
      throw new Error("boom");
    `);
    assert.equal(payload.status, "error");
    assert.equal((payload.error as { code: string }).code, "script_error");
    assert.equal(sink.proposals.length, 0);
  });

  test("the sandbox has no network or process, require loads nothing, and a write outside the catalog fails", async () => {
    const sink = recordingSink();
    const set = buildAssistantToolSet({ codeMode: true, host: pagedHost([]), kinds: ["read"], proposals: sink, surface: "local" });
    const probe = await runScript(set, `
      let fs = "loaded";
      try { const mod = require("node:fs"); fs = mod && typeof mod.readFileSync === "function" ? "loaded" : "empty"; } catch { fs = "blocked"; }
      return { fetch: typeof fetch, fs, process: typeof process };
    `);
    assert.equal(probe.status, "ok");
    assert.equal((probe.result as { fetch: string }).fetch, "undefined");
    assert.equal((probe.result as { process: string }).process, "undefined");
    assert.notEqual((probe.result as { fs: string }).fs, "loaded");
    // With a read-only catalog a write name is not a capability: the call fails.
    const write = await runScriptError(set, `await pinar.moveSession({ collectionId: "c-design", sessionId: "s1" }); return "moved";`);
    assert.equal(write.status, "error");
    assert.equal((write.error as { code: string }).code, "invalid_call");
    assert.equal(sink.proposals.length, 0);
  });
});
