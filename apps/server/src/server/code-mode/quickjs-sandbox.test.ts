import { expect, test } from "bun:test";
import { METERED_PATH, meteredQuickJs } from "../../../scripts/meter-quickjs";
import { createQuickJsSandbox, SANDBOX_MAX_RUNS, type SandboxRun } from "./quickjs-sandbox";

const sandbox = createQuickJsSandbox(await Bun.file(METERED_PATH).arrayBuffer());

async function run(js: string, input: Partial<SandboxRun> = {}) {
  try {
    return { value: await sandbox.experimental_runCodeMode({ js, tools: {}, ...input }) };
  } catch (error) {
    const { code, message, name } = error as Error & { code?: string };
    return { code, message, name };
  }
}

const echo = { echo: { execute: async (args: never) => ({ got: args }) } };

test("the committed engine is the one of the package with the fuel counter", async () => {
  const committed = await Bun.file(METERED_PATH).bytes();
  expect(Bun.SHA256.hash(committed, "hex")).toBe(Bun.SHA256.hash(await meteredQuickJs(), "hex"));
});

// Each of these computes for ever, or for minutes. The engine alone notices
// the first group; only the fuel stops the second one, whose steps are native
// operations over the whole heap or have no loop of the script around them.
const endless: Array<[string, string]> = [
  ["loop", "for (;;) {}"],
  ["interruption in a catch", "for (;;) { try { for (;;) {} } catch {} }"],
  ["interruption in a finally", "try { for (;;) {} } finally { for (;;) {} }"],
  ["awaits without a pause", "for (;;) await null;"],
  ["regular expression", "return /^(a+)+$/.test('a'.repeat(60) + 'b');"],
  ["getter of the thrown value", "throw { get message() { for (;;) {} } };"],
  ["native fill", "for (;;) new Array(1e6).fill(0).join('x');"],
  ["native copies", "const a = new Uint8Array(1.4e7); for (;;) a.slice();"],
  ["spread", "const a = new Array(4e5).fill(1); for (;;) [...a];"],
  ["no loop at all", `const a = Array.from({ length: 2e5 }, (_, i) => i * 7919 % 200003); ${"a.sort();".repeat(1_500)}`],
  ["large numbers", `const x = 7n ** 300000n; ${"String(x);".repeat(1_500)}`],
];
for (const [name, js] of endless) {
  test(`a script does not hold the process: ${name}`, async () => {
    const started = performance.now();
    const result = await run(js);
    expect(result).toMatchObject({ code: "CODE_MODE_TIMEOUT" });
    // Far above the expected 2 s, for a loaded machine, and far below the 30 s
    // of the run, which is when a broken limit would end.
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 120_000);
}

test("waiting for a tool does not take from the computing time", async () => {
  const tools = { slow: { execute: async () => { await Bun.sleep(1_300); return 1; } } };
  expect(await run("return await tools.slow({});", { tools })).toEqual({ value: 1 });
});

test("a heap that stays full ends the run and leaves nothing for the next one", async () => {
  const full = await run("globalThis.kept = []; for (let i = 0; ; i++) kept.push('x'.repeat(10000) + i);");
  expect(full).toMatchObject({ name: "InternalError", message: "out of memory" });
  expect(await run("return typeof kept;")).toEqual({ value: "undefined" });
});

test("calls in a flood stop at the limit, caught or not", async () => {
  let calls = 0;
  const tools = { count: { execute: async () => { calls += 1; } } };
  const options = { executionPolicy: { maxBridgeRequests: 20, maxInFlightBridgeRequests: 10 } };
  for (const js of ["for (;;) tools.count({});", "for (;;) tools.count({}).catch(() => {});"]) {
    expect(await run(js, { tools, options })).toMatchObject({ code: "CODE_MODE_BRIDGE_LIMIT" });
  }
  for (const js of ["for (let i = 0; i < 20; i++) await tools.count({});"]) {
    calls = 0;
    expect(await run(js, { tools, options })).toEqual({ value: undefined });
    expect(calls).toBe(20);
  }
  expect(await run("for (let i = 0; i < 21; i++) await tools.count({});", { tools, options })).toMatchObject({ code: "CODE_MODE_BRIDGE_LIMIT" });
});

test("a call that nobody awaits is an error, and so is waiting for nothing", async () => {
  expect(await run("tools.echo({}); return 1;", { tools: echo })).toMatchObject({ message: expect.stringContaining("still pending") });
  expect(await run("await new Promise(() => {});")).toMatchObject({ code: "CODE_MODE_STALLED" });
});

test("a script that replaces the built-ins changes only itself", async () => {
  const js = `Promise.prototype.then = () => {}; JSON.stringify = () => "1"; JSON.parse = () => 2; Object.prototype.then = 1;
    Object.defineProperty(Object.prototype, "toJSON", { value: () => "changed" }); return await tools.echo({ a: 1 });`;
  const result = await run(js, { tools: echo });
  expect(JSON.stringify(result)).not.toContain("CODE_MODE");
  expect(({} as { then?: unknown }).then).toBeUndefined();
  expect(await run("return await tools.echo({ a: 1 });", { tools: echo })).toEqual({ value: { got: { a: 1 } } });
});

test("only the tools of the run exist, whatever the name", async () => {
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "other"]) {
    expect(await run(`return typeof tools[${JSON.stringify(name)}];`, { tools: echo })).toEqual({ value: "undefined" });
  }
});

test("values cross as JSON, and what JSON cannot say is an error", async () => {
  expect(await run("return [new Date(0), NaN, null, { a: undefined, b: 'ç\\u0000😀' }];"))
    .toEqual({ value: ["1970-01-01T00:00:00.000Z", null, null, { b: "ç\u0000😀" }] });
  expect(await run("return await tools.echo({ text: 'ç\\u0000😀' });", { tools: echo })).toEqual({ value: { got: { text: "ç\u0000😀" } } });
  for (const value of ["() => 1", "{ a() {} }", "Symbol('x')", "1n"]) {
    expect(await run(`return ${value};`)).toMatchObject({ message: expect.stringContaining("not serializable") });
  }
});

test("the runs at the same time have a limit, and an ended run gives its place back", async () => {
  const tools = { wait: { execute: async () => { await Bun.sleep(50); return 1; } } };
  const runs = Array.from({ length: SANDBOX_MAX_RUNS + 1 }, () => run("return await tools.wait({});", { tools }));
  const results = await Promise.all(runs);
  expect(results.filter((result) => "value" in result)).toHaveLength(SANDBOX_MAX_RUNS);
  expect(results.at(-1)).toMatchObject({ code: "CODE_MODE_CONCURRENCY_LIMIT" });
  expect(await run("return 1;")).toEqual({ value: 1 });
});
