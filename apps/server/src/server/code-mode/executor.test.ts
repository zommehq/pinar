import { experimental_setMaxWorkers } from "@ai-sdk/code-mode";
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { CodeModeCatalog } from "./catalog";
import {
  CODE_MODE_DEFAULT_LIMITS, CODE_MODE_MAX_WORKERS, CodeModeUnauthorizedError, runPinarCode as runWith,
  type CodeModeHost, type CodeModeSandbox,
} from "./executor";
import { createQuickJsSandbox } from "./quickjs-sandbox";

interface TestSchema {
  properties?: Record<string, unknown>;
  required?: string[];
  type: "object";
}

function catalogOf(
  entries: Array<{ scriptName: string; mcpName: string; kind: "read" | "write"; inputSchema?: TestSchema }>,
): CodeModeCatalog {
  return {
    entries: entries.map((entry) => ({
      scriptName: entry.scriptName,
      mcpName: entry.mcpName,
      kind: entry.kind,
      description: "",
      inputSchema: entry.inputSchema ?? { type: "object", properties: {}, required: [] },
      outputType: "unknown",
    })),
    declarations: "",
  };
}

function hostOf(
  read: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown> = async () => ({ id: 1 }),
  write?: CodeModeHost["write"],
): CodeModeHost & { calls: string[]; writes: string[] } {
  const calls: string[] = [];
  const writes: string[] = [];
  return {
    calls,
    writes,
    read: async (name, args, signal) => {
      calls.push(name);
      return await read(name, args, signal);
    },
    write: write === undefined ? undefined : (name, args, signal) => {
      writes.push(name);
      return write(name, args, signal);
    },
  };
}

const emptyCatalog = catalogOf([{ scriptName: "read", mcpName: "pinar.read", kind: "read" }]);

const quickJs: CodeModeSandbox = createQuickJsSandbox(
  await Bun.file(fileURLToPath(new URL("./quickjs-metered.wasm", import.meta.url))).arrayBuffer(),
);

// The same contract on both sandboxes: the package, and the one of the Workers
// build, which a script must not be able to tell apart.
describe.each([
  ["package", undefined],
  ["workers", async () => quickJs],
] as const)("%s sandbox", (_name, loadSandbox) => {
  const runPinarCode = (input: Parameters<typeof runWith>[0]) => runWith({ ...input, loadSandbox });

  test("67 reads are aggregated through one pinar function", async () => {
    const host = hostOf();
    const started = performance.now();
    const result = await runPinarCode({
      js: `let total = 0;
        for (let i = 0; i < 67; i++) total += (await pinar.read({})).id;
        return { total };`,
      catalog: emptyCatalog,
      host,
    });
    console.log("67 reads ms", Math.round(performance.now() - started));
    expect(result).toEqual({ status: "ok", value: { total: 67 }, hostCalls: 67 });
    expect(host.calls).toHaveLength(67);
    expect(host.calls[0]).toBe("pinar.read");
  });

  test("zero calls succeed and only catalog names are callable", async () => {
    const host = hostOf();
    const result = await runPinarCode({ js: "return 1", catalog: emptyCatalog, host });
    expect(result).toEqual({ status: "ok", value: 1, hostCalls: 0 });
    const surface = await runPinarCode({
      js: "return [typeof tools, typeof __codeModeBindings, Object.keys(pinar)]",
      catalog: emptyCatalog,
      host,
    });
    expect(surface).toEqual({ status: "ok", value: ["undefined", "undefined", ["read"]], hostCalls: 0 });
    const unknown = await runPinarCode({ js: "return await pinar.naoExiste({})", catalog: emptyCatalog, host });
    expect(unknown.status).toBe("error");
    expect(unknown.status === "error" && unknown.code).toBe("invalid_call");
    expect(host.calls).toHaveLength(0);
  });

  test("invalid arguments fail before the host is called", async () => {
    const host = hostOf();
    const catalog = catalogOf([{
      scriptName: "readById",
      mcpName: "pinar.read_by_id",
      kind: "read",
      inputSchema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
    }]);
    const result = await runPinarCode({ js: "return await pinar.readById({})", catalog, host });
    expect(result.status).toBe("error");
    expect(result.status === "error" && result.code).toBe("invalid_call");
    expect(result.status === "error" && result.message).toContain("id is missing");
    expect(host.calls).toHaveLength(0);
  });

  test("writes use host.write and fail with write_refused without it", async () => {
    const catalog = catalogOf([{
      scriptName: "savePins",
      mcpName: "pinar.save_pins",
      kind: "write",
      inputSchema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
    }]);
    const writes: string[] = [];
    const withWrite = hostOf(async () => ({}), (name) => {
      writes.push(name);
      return { ok: true };
    });
    const ok = await runPinarCode({ js: "return await pinar.savePins({ id: 1 })", catalog, host: withWrite });
    expect(ok).toEqual({ status: "ok", value: { ok: true }, hostCalls: 1 });
    expect(writes).toEqual(["pinar.save_pins"]);
    const withoutWrite = await runPinarCode({ js: "return await pinar.savePins({ id: 1 })", catalog, host: hostOf() });
    expect(withoutWrite.status).toBe("error");
    expect(withoutWrite.status === "error" && withoutWrite.code).toBe("write_refused");
  });

  test("the write budget rejects call 51 with a script-visible code and retains the first 50", async () => {
    const catalog = catalogOf([
      { scriptName: "save", mcpName: "pinar.save", kind: "write" },
      { scriptName: "report", mcpName: "pinar.report", kind: "read",
        inputSchema: { type: "object", properties: { code: { type: "string" } }, required: ["code"] } },
    ]);
    const seen: unknown[] = [];
    const host = hostOf(async (_name, args) => { seen.push(args.code); }, async () => ({ ok: true }));
    const result = await runPinarCode({
      catalog, host, limits: { maxWrites: 50 },
      js: `for (let i = 0; i < 51; i++) {
        try { await pinar.save({}); }
        catch (error) { await pinar.report({ code: String(error.code) }); }
      }`,
    });
    expect(result).toMatchObject({ status: "error", code: "write_limit", hostCalls: 52, writes: 50 });
    expect(seen).toEqual(["write_limit"]);
    expect(host.writes).toHaveLength(50);
  });

  test("concurrent attempts reserve write slots before waiting for the host", async () => {
    const catalog = catalogOf([{ scriptName: "save", mcpName: "pinar.save", kind: "write" }]);
    const host = hostOf(undefined, async () => {
      await Bun.sleep(10);
      return { ok: true };
    });
    const result = await runPinarCode({
      catalog, host, limits: { maxWrites: 2 },
      js: "return await Promise.allSettled([pinar.save({}), pinar.save({}), pinar.save({}), pinar.save({})]);",
    });
    expect(result).toMatchObject({ status: "error", code: "write_limit", hostCalls: 4, writes: 2 });
    expect(host.writes).toHaveLength(2);
  });

  test("a refused write uses a budget slot without increasing completed writes", async () => {
    const catalog = catalogOf([{ scriptName: "save", mcpName: "pinar.save", kind: "write" }]);
    const host = hostOf(undefined, async () => { throw new Error("Write failed"); });
    const result = await runPinarCode({
      catalog, host, limits: { maxWrites: 1 },
      js: "try { await pinar.save({}); } catch {} await pinar.save({});",
    });
    expect(result).toMatchObject({ status: "error", code: "write_limit", hostCalls: 2, writes: 0 });
    expect(host.writes).toHaveLength(1);
  });

  test("host call limit stops at max and max + 1", async () => {
    for (const calls of [3, 4]) {
      const host = hostOf();
      const started = performance.now();
      const result = await runPinarCode({
        js: `for (let i = 0; i < ${calls}; i++) await pinar.read({}); return "done";`,
        catalog: emptyCatalog,
        host,
        limits: { maxHostCalls: 3, timeoutMs: 5000 },
      });
      console.log("host calls", calls, "ms", Math.round(performance.now() - started), "status", result.status);
      if (calls === 3) expect(result).toEqual({ status: "ok", value: "done", hostCalls: 3 });
      else {
        expect(result.status).toBe("error");
        expect(result.status === "error" && result.code).toBe("host_call_limit");
      }
      expect(host.calls).toHaveLength(3);
    }
  });

  test("timeout, memory and concurrency limits", async () => {
    const timeoutStart = performance.now();
    const timeout = await runPinarCode({
      js: "while (true) {}",
      catalog: emptyCatalog,
      host: hostOf(),
      limits: { timeoutMs: 120 },
    });
    console.log("timeout ms", Math.round(performance.now() - timeoutStart), "code", timeout.status === "error" ? timeout.code : "ok");
    expect(timeout.status).toBe("error");
    expect(timeout.status === "error" && timeout.code).toBe("timeout");

    const memoryStart = performance.now();
    const memory = await runPinarCode({
      js: `const values = []; while (true) values.push("x".repeat(10000));`,
      catalog: emptyCatalog,
      host: hostOf(),
      limits: { memoryBytes: 4 * 1024 * 1024, timeoutMs: 4000 },
    });
    console.log("memory ms", Math.round(performance.now() - memoryStart), "code", memory.status === "error" ? memory.code : "ok");
    expect(memory.status).toBe("error");
    expect(memory.status === "error" && memory.code).toBe("memory");

    let active = 0;
    let peak = 0;
    const host = hostOf(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      return { id: 1 };
    });
    const concurrencyStart = performance.now();
    const concurrent = await runPinarCode({
      js: `const values = await Promise.all([0, 1, 2, 3, 4].map(() => pinar.read({}))); return values.length;`,
      catalog: emptyCatalog,
      host,
      limits: { maxConcurrentCalls: 2, maxHostCalls: 5, timeoutMs: 5000 },
    });
    console.log("concurrency ms", Math.round(performance.now() - concurrencyStart), "peak", peak, "status", concurrent.status);
    expect(concurrent).toEqual({ status: "ok", value: 5, hostCalls: 5 });
    expect(peak).toBe(2);
  });

  test("result size limit includes the exact boundary", async () => {
    const atLimit = await runPinarCode({
      js: `return "x".repeat(18)`,
      catalog: emptyCatalog,
      host: hostOf(),
      limits: { maxResultChars: 20 },
    });
    expect(atLimit).toEqual({ status: "ok", value: "x".repeat(18), hostCalls: 0 });
    const overLimit = await runPinarCode({
      js: `return "x".repeat(19)`,
      catalog: emptyCatalog,
      host: hostOf(),
      limits: { maxResultChars: 20 },
    });
    expect(overLimit.status).toBe("error");
    expect(overLimit.status === "error" && overLimit.code).toBe("result_too_large");
    const large = await runPinarCode({
      js: `return "x".repeat(30000)`,
      catalog: emptyCatalog,
      host: hostOf(),
    });
    expect(large.status).toBe("error");
    expect(large.status === "error" && large.code).toBe("result_too_large");
  });

  test("abort before and during a host call", async () => {
    const beforeController = new AbortController();
    beforeController.abort();
    const beforeHost = hostOf();
    const before = await runPinarCode({ js: "return 1", catalog: emptyCatalog, host: beforeHost, abortSignal: beforeController.signal });
    expect(before.status).toBe("error");
    expect(before.status === "error" && before.code).toBe("aborted");
    expect(beforeHost.calls).toHaveLength(0);

    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;
    const host = hostOf(async (_name, _args, signal) => {
      observedSignal = signal;
      started();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { id: 1 };
    });
    const run = runPinarCode({
      js: `await pinar.read({}); return await pinar.read({});`,
      catalog: emptyCatalog,
      host,
      limits: { timeoutMs: 2000 },
      abortSignal: controller.signal,
    });
    await ready;
    controller.abort();
    const during = await run;
    expect(observedSignal?.aborted).toBe(true);
    expect(host.calls).toHaveLength(1);
    expect(during.status).toBe("error");
    expect(during.status === "error" && during.code).toBe("aborted");

    const timeoutSignalHost = hostOf(async (_name, _args, signal) => {
      observedSignal = signal;
      await new Promise((resolve) => setTimeout(resolve, 500));
      return { id: 1 };
    });
    const timedOut = await runPinarCode({
      js: "return await pinar.read({})",
      catalog: emptyCatalog,
      host: timeoutSignalHost,
      limits: { timeoutMs: 100 },
    });
    expect(timedOut.status).toBe("error");
    expect(timedOut.status === "error" && timedOut.code).toBe("timeout");
    expect(observedSignal?.aborted).toBe(true);
  }, 10000);

  test("host error messages never reach the final result", async () => {
    const host = hostOf(async () => { throw new Error("secret token abc"); });
    const propagated = await runPinarCode({ js: "return await pinar.read({})", catalog: emptyCatalog, host });
    expect(propagated.status).toBe("error");
    expect(JSON.stringify(propagated)).not.toContain("secret token abc");
    const caught = await runPinarCode({
      js: `try { await pinar.read({}); } catch (error) { return { caught: String(error) }; } return "no error";`,
      catalog: emptyCatalog,
      host,
    });
    expect(JSON.stringify(caught)).not.toContain("secret token abc");
  });

  test("a credential refusal has the same safe code in the script and the run result", async () => {
    const host = hostOf(async () => { throw new CodeModeUnauthorizedError(); });
    const refused = await runPinarCode({ js: "return await pinar.read({})", catalog: emptyCatalog, host });
    expect(refused).toEqual({
      status: "error", code: "UNAUTHORIZED", hostCalls: 1,
      message: '{"code":"UNAUTHORIZED","key":"errors.common.unauthorized"}',
    });
    const caught = await runPinarCode({
      js: 'try { await pinar.read({}); } catch (error) { return error.code; }',
      catalog: emptyCatalog,
      host,
    });
    expect(caught).toEqual({ status: "ok", value: "UNAUTHORIZED", hostCalls: 1 });
  });

  test("script errors keep the script message up to 500 characters", async () => {
    const thrown = await runPinarCode({
      js: `throw new Error("boom: " + "x".repeat(1000));`,
      catalog: emptyCatalog,
      host: hostOf(),
    });
    expect(thrown.status).toBe("error");
    expect(thrown.status === "error" && thrown.code).toBe("script_error");
    expect(thrown.status === "error" && thrown.message).toHaveLength(500);
    expect(thrown.status === "error" && thrown.message.startsWith("boom: ")).toBe(true);
    const syntax = await runPinarCode({ js: "return (", catalog: emptyCatalog, host: hostOf() });
    expect(syntax.status).toBe("error");
    expect(syntax.status === "error" && syntax.code).toBe("script_error");
    expect(syntax.status === "error" && syntax.message.length).toBeGreaterThan(0);
  });

  test("sandbox has no host capabilities", async () => {
    const cases: Record<string, string> = {
      fetch: "return typeof fetch",
      require: `try { require("node:fs"); return "loaded"; } catch { return "unavailable"; }`,
      import: `try { await import("node:fs"); return "loaded"; } catch { return "unavailable"; }`,
      process: "return typeof process",
      Bun: "return typeof Bun",
      Deno: "return typeof Deno",
      file: `try { return require("node:fs").readFileSync("/etc/passwd"); } catch { return "unavailable"; }`,
      constructor: `try { return globalThis.constructor.constructor("return process")(); } catch { return "blocked"; }`,
    };
    for (const [name, js] of Object.entries(cases)) {
      const result = await runPinarCode({ js, catalog: emptyCatalog, host: hostOf() });
      const allowed = result.status === "error" || result.value === undefined || result.value === "undefined" || result.value === "unavailable" || result.value === "blocked";
      console.log("sandbox", name, result.status === "error" ? result.code : JSON.stringify(result.value));
      expect(allowed).toBe(true);
    }
  });

  test("hostile scripts fail without leaking state or hanging", async () => {
    const cases: Array<[string, string, string]> = [
      ["deep recursion", `function recurse(n) { return n === 0 ? 0 : recurse(n - 1) + 1; } return recurse(100000);`],
      ["never resolves", `await new Promise(() => {}); return 1;`],
      ["cyclic result", `const value = {}; value.self = value; return value;`],
      ["giant result", `return "y".repeat(30000);`],
      ["prototype escape", `return Object.getPrototypeOf(pinar).constructor;`],
    ];
    for (const [name, js] of cases) {
      const result = await runPinarCode({
        js,
        catalog: emptyCatalog,
        host: hostOf(),
        limits: { timeoutMs: 300, maxResultChars: 1000 },
      });
      console.log("hostile", name, result.status === "error" ? result.code : "ok");
      expect(result.status).toBe("error");
    }
  }, 10000);

  test("200 runs with worker cap 1 leave no active resources", async () => {
    experimental_setMaxWorkers(1);
    try {
      const seeded = await runPinarCode({
        js: "globalThis.__pinar_probe = 42; return globalThis.__pinar_probe;",
        catalog: emptyCatalog,
        host: hostOf(),
        limits: { timeoutMs: 2000 },
      });
      expect(seeded).toEqual({ status: "ok", value: 42, hostCalls: 0 });
      const isolated = await runPinarCode({
        js: "return typeof globalThis.__pinar_probe",
        catalog: emptyCatalog,
        host: hostOf(),
        limits: { timeoutMs: 2000 },
      });
      expect(isolated).toEqual({ status: "ok", value: "undefined", hostCalls: 0 });

      const before = process.getActiveResourcesInfo();
      const started = performance.now();
      let hostCalls = 0;
      for (let index = 0; index < 200; index++) {
        const controller = new AbortController();
        if (index % 2 === 1) controller.abort();
        const result = await runPinarCode({
          js: "return await pinar.read({})",
          catalog: emptyCatalog,
          host: hostOf(),
          limits: { timeoutMs: 2000 },
          abortSignal: controller.signal,
        });
        if (index % 2 === 1) {
          expect(result.status === "error" && result.code).toBe("aborted");
        } else {
          expect(result.status).toBe("ok");
          hostCalls += 1;
        }
      }
      console.log("200 runs ms", Math.round(performance.now() - started), "completed reads", hostCalls);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const after = process.getActiveResourcesInfo();
      console.log("active resources before", before.length, "after", after.length);
      expect(after.length).toBeLessThanOrEqual(before.length);
      expect(hostCalls).toBe(100);
    } finally {
      experimental_setMaxWorkers(CODE_MODE_MAX_WORKERS);
    }
  }, 120000);
});

test("scripts run without reading the system memory (Deno on EdgeR has no sys access)", async () => {
  const os = await import("node:os");
  const proc = process as unknown as { availableMemory?: () => number };
  const originalFreemem = os.default.freemem;
  const originalAvailable = proc.availableMemory;
  const denied = () => { throw new Error('Requires sys access to "systemMemoryInfo"'); };
  os.default.freemem = denied;
  proc.availableMemory = denied;
  try {
    const result = await runWith({ js: "return 42", catalog: emptyCatalog, host: hostOf(), limits: { timeoutMs: 2000 } });
    expect(result).toEqual({ status: "ok", value: 42, hostCalls: 0 });
  } finally {
    os.default.freemem = originalFreemem;
    proc.availableMemory = originalAvailable;
  }
}, 30000);

// The package cannot load on workerd, so one static import of it stops the
// whole Cloudflare Worker from starting.
test("no server module imports the sandbox package statically", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const found: string[] = [];
  for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan(root)) {
    if (file.includes(".test.")) continue;
    const transpiler = new Bun.Transpiler({ loader: file.endsWith(".tsx") ? "tsx" : "ts" });
    const imports = transpiler.scanImports(await Bun.file(`${root}${file}`).text());
    for (const { kind, path } of imports) {
      if (path === "@ai-sdk/code-mode" && kind !== "dynamic-import") found.push(file);
    }
  }
  expect(found).toEqual([]);
});

test("default limits are the exported contract", () => {
  expect(CODE_MODE_DEFAULT_LIMITS).toEqual({
    timeoutMs: 30_000,
    memoryBytes: 64 * 1024 * 1024,
    maxHostCalls: 128,
    maxConcurrentCalls: 4,
    maxResultChars: 20_000,
  });
});
