// Code mode sandbox for the Workers build.
//
// `@ai-sdk/code-mode` runs each script in a thread, which it starts from a
// text; workerd allows neither. This module runs the same engine
// (`quickjs-wasi`, the one that package embeds) inside the Worker, from a
// module compiled at build time, and keeps the part of the contract that
// `executor.ts` uses.
//
// The engine and the host exchange only JSON texts. Each run has its own
// instance, with no network, clock timers, files or variables: the only way
// out is `tools[name](args)`.
//
// A script shares the thread with every other request of the process, so the
// time it computes has its own budget, much shorter than `timeoutMs`. Waiting
// for a tool does not count, because the thread is free meanwhile. The engine
// looks at the clock only now and then, and one of its steps can go over the
// whole heap, so the module also has a fuel counter that stops it anywhere
// (scripts/meter-quickjs.ts writes quickjs-metered.wasm).

import { MAX_STACK_SIZE, QuickJS, type JSValueHandle } from "quickjs-wasi";

/** Time that one run may compute, in milliseconds. */
export const SANDBOX_CPU_MS = 1_000;
/** Loops and function calls inside the engine that one run may take. */
export const SANDBOX_FUEL = 500_000_000;
/** Heap of one run: all of them share the memory of the process. */
export const SANDBOX_MAX_MEMORY_BYTES = 32 * 1024 * 1024;
/** Runs at the same time. */
export const SANDBOX_MAX_RUNS = 4;
/** Characters of the arguments of one tool call. */
const MAX_ARGS_CHARS = 1024 * 1024;
// The engine asks about 50 times per millisecond whether to go on. This stops
// a script also where the clock does not move while it computes.
const INTERRUPTS_PER_CPU_MS = 100;

export class CodeModeError extends Error {
  readonly code: string;

  constructor(message: string, code = "CODE_MODE_ERROR") {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class CodeModeTimeoutError extends CodeModeError {
  constructor(message = "Code mode execution timed out.") {
    super(message, "CODE_MODE_TIMEOUT");
  }
}

export class CodeModeAbortedError extends CodeModeError {
  constructor() {
    super("Code mode execution was aborted.", "CODE_MODE_ABORTED");
  }
}

interface SandboxTool {
  execute?: (args: never, options: never) => unknown;
}

export interface SandboxRun {
  js: string;
  tools: Record<string, SandboxTool>;
  toolExecutionOptions?: { abortSignal?: AbortSignal };
  options?: {
    executionPolicy?: {
      timeoutMs?: number;
      memoryLimitBytes?: number;
      maxResultBytes?: number;
      maxBridgeRequests?: number;
      maxInFlightBridgeRequests?: number;
    };
  };
}

// Runs inside the engine, before the script. It keeps the built-ins it needs,
// so a script that replaces them only changes what the script itself sees.
const GUEST_SETUP = `((request, finish, fail) => {
  const { parse, stringify } = JSON;
  const { create, freeze } = Object;
  const { apply } = Reflect;
  const NativePromise = Promise, NativeError = Error, NativeTypeError = TypeError, text = String;
  const slice = text.prototype.slice, then = NativePromise.prototype.then;
  const waiting = create(null);
  let next = 0, open = 0;
  const encode = (value, what) => {
    const kind = typeof value;
    if (value === undefined) return "";
    if (kind === "function" || kind === "symbol") throw new NativeTypeError(what + " is not serializable.");
    return stringify(value, (_key, item) => {
      const type = typeof item;
      if (type === "function" || type === "symbol" || type === "bigint") throw new NativeTypeError(what + " is not serializable.");
      return item;
    });
  };
  const call = (name, args) => new NativePromise((resolve, reject) => {
    const json = encode(args, "The argument of a call");
    const id = ++next;
    request(id, name, json);
    open += 1;
    waiting[id] = { resolve, reject };
  });
  const describe = (error) => {
    let name = "Error", message = "Code mode script failed.";
    try {
      if (error !== null && typeof error === "object") {
        if (typeof error.name === "string") name = error.name;
        if (typeof error.message === "string") message = error.message;
      } else message = text(error);
    } catch {}
    fail(apply(slice, name, [0, 100]), apply(slice, message, [0, 2000]));
  };
  return freeze({
    settle: (id, ok, json, code) => {
      const entry = waiting[id];
      delete waiting[id];
      open -= 1;
      if (ok) return entry.resolve(json === "" ? undefined : parse(json));
      const error = new NativeError(json);
      if (code !== "") error.code = code;
      entry.reject(error);
    },
    start: (script, names) => {
      const tools = create(null);
      for (const name of parse(names)) tools[name] = (args) => call(name, args);
      const done = (value) => {
        if (open > 0) throw new NativeError("The script returned while a call was still pending; await every call.");
        finish(encode(value, "The result"));
      };
      apply(then, apply(then, script(freeze(tools)), [done]), [undefined, describe]);
    },
  });
})`;

let activeRuns = 0;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function namedError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** Runs one script; the value it returns, or an error, like the package does. */
async function runScript(wasm: BufferSource | WebAssembly.Module, input: SandboxRun): Promise<unknown> {
  const policy = input.options?.executionPolicy ?? {};
  const timeoutMs = policy.timeoutMs ?? 30_000;
  const memoryLimit = Math.min(policy.memoryLimitBytes ?? SANDBOX_MAX_MEMORY_BYTES, SANDBOX_MAX_MEMORY_BYTES);
  const maxResult = policy.maxResultBytes ?? 4 * 1024 * 1024;
  const maxRequests = policy.maxBridgeRequests ?? 256;
  const maxInFlight = policy.maxInFlightBridgeRequests ?? maxRequests;
  const signal = input.toolExecutionOptions?.abortSignal;
  const cpuMs = Math.min(SANDBOX_CPU_MS, timeoutMs);
  const deadline = performance.now() + timeoutMs;

  let cpuUsed = 0;
  let enteredAt = 0;
  let interrupts = 0;
  // Why the engine must not go on. Once set it stays, so a script that hides
  // the interruption in a `catch` is interrupted again.
  let stop: Error | null = null;
  const outcomes: Array<{ value: unknown } | { error: Error }> = [];
  // Only the first one counts: what the script does after it changes nothing.
  const end = (outcome: { value: unknown } | { error: Error }) => { if (outcomes.length === 0) outcomes.push(outcome); };
  let wake: () => void = () => {};
  let inFlight = 0;
  let received = 0;
  const requests: Array<{ id: number; name: string; json: string }> = [];
  const answers: Array<{ id: number; ok: boolean; json: string; code: string }> = [];

  const halt = (reason: Error) => {
    stop ??= reason;
    wake();
  };
  const interrupted = () => {
    if (stop !== null) return true;
    interrupts += 1;
    const now = performance.now();
    if (cpuUsed + (now - enteredAt) >= cpuMs || interrupts >= cpuMs * INTERRUPTS_PER_CPU_MS) {
      stop = new CodeModeTimeoutError("The script computed for too long.");
    } else if (now >= deadline) {
      stop = new CodeModeTimeoutError();
    }
    return stop !== null;
  };

  const vm = await QuickJS.create({
    wasm,
    memoryLimit,
    maxStackSize: MAX_STACK_SIZE,
    interruptHandler: interrupted,
    timezoneOffset: 0,
  });

  const fuel = (vm._getExports() as unknown as { fuel?: WebAssembly.Global }).fuel;
  if (fuel === undefined) throw new Error("the sandbox needs the engine with the fuel counter");
  fuel.value = SANDBOX_FUEL;

  // Every way into the engine: it counts the time and takes what escapes.
  const enter = (work: () => void) => {
    enteredAt = performance.now();
    try {
      work();
      vm.executePendingJobs();
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      if (fuel.value < 0) stop ??= new CodeModeTimeoutError("The script computed for too long.");
      end({ error: namedError(name, messageOf(error)) });
    } finally {
      cpuUsed += performance.now() - enteredAt;
    }
  };

  const execute = async (request: { id: number; name: string; json: string }) => {
    try {
      const tool = Object.hasOwn(input.tools, request.name) ? input.tools[request.name] : undefined;
      if (tool?.execute === undefined) throw new CodeModeError("Unknown tool.", "CODE_MODE_TOOL_ERROR");
      const args: unknown = request.json === "" ? undefined : JSON.parse(request.json);
      const options = { abortSignal: signal, messages: [], toolCallId: `code-mode-${request.id}` };
      const value = await tool.execute(args as never, options as never);
      answers.push({ id: request.id, ok: true, json: JSON.stringify(value) ?? "", code: "" });
    } catch (error) {
      const code = error instanceof CodeModeError ? error.code : "";
      answers.push({ id: request.id, ok: false, json: messageOf(error).slice(0, 2_000), code });
    } finally {
      inFlight -= 1;
      wake();
    }
  };

  const onAbort = () => halt(new CodeModeAbortedError());
  const timer = setTimeout(() => halt(new CodeModeTimeoutError()), timeoutMs);
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();

  let settle: JSValueHandle | undefined;
  try {
    enter(() => {
      const request = vm.newFunction("request", (id, name, json) => {
        received += 1;
        if (received > maxRequests || inFlight + requests.length >= maxInFlight) {
          stop ??= new CodeModeError("The script made too many calls.", "CODE_MODE_BRIDGE_LIMIT");
          throw new Error("Too many calls.");
        }
        const text = json.toString();
        if (text.length > MAX_ARGS_CHARS) throw new Error("The argument of a call is too large.");
        requests.push({ id: id.toNumber(), name: name.toString(), json: text });
        return vm.undefined;
      });
      const finish = vm.newFunction("finish", (json) => {
        const text = json.toString();
        end(text.length > maxResult
          ? { error: new CodeModeError("The result is too large.", "CODE_MODE_RESULT_TOO_LARGE") }
          : { value: text === "" ? undefined : JSON.parse(text) });
        return vm.undefined;
      });
      const fail = vm.newFunction("fail", (name, message) => {
        end({ error: namedError(name.toString(), message.toString()) });
        return vm.undefined;
      });
      const guest = vm.callFunction(vm.evalCode(GUEST_SETUP, "setup.js"), vm.undefined, request, finish, fail);
      settle = guest.getProp("settle");
      const script = vm.evalCode(`(async (tools) => {\n${input.js}\n})`, "code-mode.js");
      const names = vm.newString(JSON.stringify(Object.keys(input.tools)));
      vm.callFunction(guest.getProp("start"), vm.undefined, script, names);
    });

    for (;;) {
      if (stop !== null) throw stop;
      const outcome = outcomes[0];
      if (outcome !== undefined) {
        if ("error" in outcome) throw outcome.error;
        return outcome.value;
      }
      for (const request of requests.splice(0)) {
        inFlight += 1;
        void execute(request);
      }
      if (answers.length === 0) {
        if (inFlight === 0) {
          // Nothing can wake the script again. A full heap also ends here,
          // because then the engine cannot even report the error.
          const { mallocSize } = vm.getMemoryUsage();
          throw mallocSize > memoryLimit * 0.9
            ? namedError("InternalError", "out of memory")
            : new CodeModeError("The script waits for something that never happens.", "CODE_MODE_STALLED");
        }
        await new Promise<void>((resolve) => { wake = resolve; });
        wake = () => {};
        continue;
      }
      for (const answer of answers.splice(0)) {
        if (stop !== null || outcomes.length > 0) break;
        enter(() => {
          vm.withScope(() => {
            vm.callFunction(
              settle!, vm.undefined, vm.newNumber(answer.id), answer.ok ? vm.true : vm.false,
              vm.newString(answer.json), vm.newString(answer.code),
            );
          });
        });
      }
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    // A heap that ended in an error may not close; its instance goes with it.
    try { vm.dispose(); } catch {}
  }
}

/** The sandbox over a compiled engine, with the names that the package exports. */
export function createQuickJsSandbox(wasm: BufferSource | WebAssembly.Module) {
  return {
    CodeModeError,
    CodeModeTimeoutError,
    CodeModeAbortedError,
    experimental_runCodeMode: async (input: SandboxRun): Promise<unknown> => {
      if (input.toolExecutionOptions?.abortSignal?.aborted) throw new CodeModeAbortedError();
      if (activeRuns >= SANDBOX_MAX_RUNS) {
        throw new CodeModeError("Too many scripts are running; try again.", "CODE_MODE_CONCURRENCY_LIMIT");
      }
      activeRuns += 1;
      try {
        return await runScript(wasm, input);
      } finally {
        activeRuns -= 1;
      }
    },
  };
}
