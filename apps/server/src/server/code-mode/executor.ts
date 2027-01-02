// Code mode executor (PIN-106, slice 3a).
//
// Runs a model-written JavaScript async function in an isolated sandbox
// (@ai-sdk/code-mode on QuickJS) where the only capabilities are the
// functions of the catalog, exposed as `pinar.<scriptName>(args)`. Reads go
// to the host with the caller's authority. Each host decides whether its
// `write` runs a tool or records a proposal intent.
//
// This file is the contract shared by the slices that run in parallel. The
// signatures below are fixed; slice 3a replaces the body of runPinarCode.

import { jsonSchema, tool, type Tool, type ToolExecutionOptions } from "ai";
import { validateArgs, type ToolInputSchema } from "../assistant/validate";
import type { CodeModeCatalog, CodeModeCatalogEntry } from "./catalog";

export interface CodeModeLimits {
  /** Wall-clock limit of one run, in milliseconds. */
  timeoutMs: number;
  /** Sandbox heap limit, in bytes. */
  memoryBytes: number;
  /** Host calls (reads and writes) allowed in one run. */
  maxHostCalls: number;
  /** Write dispatches allowed in one run, when the host sets a write budget. */
  maxWrites?: number;
  /** Host calls in flight at the same time. */
  maxConcurrentCalls: number;
  /** Characters of the JSON-serialized result returned by a successful run. */
  maxResultChars: number;
}

// Sandbox workers alive at once. Without an explicit budget the `run`
// package sizes its pool from the free system memory, which Deno on EdgeR
// refuses to report (no sys permission): every script would fail before its
// first line. A fixed budget skips that query on every runtime.
export const CODE_MODE_MAX_WORKERS = 4;
export const CODE_MODE_MAX_WRITES = 50;

type CodeModePackage = typeof import("@ai-sdk/code-mode");

/** The part of the package that this file uses. */
export type CodeModeSandbox = Pick<
  CodeModePackage,
  "CodeModeAbortedError" | "CodeModeError" | "CodeModeTimeoutError" | "experimental_runCodeMode"
>;

let loadedPackage: Promise<CodeModePackage> | null = null;

// Loaded on the first run, never with this module. The package cannot load on
// workerd: it makes random bytes in global scope, needs a module URL and runs
// the script in a thread. The Workers build replaces it with
// `workers-sandbox.ts` (the alias in vite.config.ts), which has the same names.
function loadCodeModePackage(): Promise<CodeModePackage> {
  loadedPackage ??= import("@ai-sdk/code-mode").then(
    (codeMode) => {
      codeMode.experimental_setMaxWorkers(CODE_MODE_MAX_WORKERS);
      return codeMode;
    },
    (error: unknown) => {
      loadedPackage = null;
      throw error;
    },
  );
  return loadedPackage;
}

export const CODE_MODE_DEFAULT_LIMITS: CodeModeLimits = {
  timeoutMs: 30_000,
  memoryBytes: 64 * 1024 * 1024,
  maxHostCalls: 128,
  maxConcurrentCalls: 4,
  maxResultChars: 20_000,
};

export interface CodeModeHost {
  /**
   * Runs one read of the catalog with the caller's authority and returns
   * its value. The executor has already checked that `mcpName` is a read of
   * the catalog; the host still validates `args` and authorization.
   * Unexpected errors reach the script as generic failures.
   */
  read(mcpName: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  /**
   * Records a write intent or executes a write and returns its result.
   * Absent: every write call fails with `write_refused`.
   */
  write?(mcpName: string, args: Record<string, unknown>, signal: AbortSignal):
    | { ok: true }
    | { ok: false; problems: string[] }
    | Promise<{ ok: true; value: unknown }>;
}

export class CodeModeUnauthorizedError extends Error {
  readonly code = "UNAUTHORIZED";

  constructor() {
    super(JSON.stringify({ code: "UNAUTHORIZED", key: "errors.common.unauthorized" }));
  }
}

export type CodeModeErrorCode =
  | "UNAUTHORIZED"
  | "timeout"
  | "memory"
  | "host_call_limit"
  | "write_limit"
  | "aborted"
  | "script_error"
  | "invalid_call"
  | "result_too_large"
  | "write_refused";

export type CodeModeRunResult = { hostCalls: number; writes?: number } & (
  | { status: "ok"; value: unknown }
  | { status: "error"; code: CodeModeErrorCode; message: string }
);

interface BridgeFailure {
  code: CodeModeErrorCode;
  message: string;
}

interface BridgeState {
  codeMode: CodeModeSandbox;
  calls: number;
  writeAttempts: number;
  completedWrites: number;
  maxWrites?: number;
  active: number;
  waiting: Array<() => void>;
  failure: BridgeFailure | null;
  controller: AbortController;
}

const INVALID_TOOL_KEY = "__pinar_invalid";

function toolKey(index: number): string {
  return `__pinar_tool_${index}`;
}

function counts(state: BridgeState) {
  return state.maxWrites === undefined ? { hostCalls: state.calls } : { hostCalls: state.calls, writes: state.completedWrites };
}

function errorResult(code: CodeModeErrorCode, message: string, state: BridgeState): CodeModeRunResult {
  return { status: "error", code, message: message.slice(0, 500), ...counts(state) };
}

function refuse(state: BridgeState, failure: BridgeFailure): never {
  if (failure.code === "write_limit") {
    state.failure = failure;
    throw new state.codeMode.CodeModeError(failure.message, failure.code);
  }
  if (state.failure === null) state.failure = failure;
  if (failure.code === "UNAUTHORIZED") throw new state.codeMode.CodeModeError(failure.message, failure.code);
  throw new state.codeMode.CodeModeError("Host call refused.", "PINAR_REFUSED");
}

function linkSignal(source: AbortSignal | undefined, controller: AbortController): () => void {
  if (source === undefined || source === controller.signal) return () => {};
  if (source.aborted) {
    controller.abort(source.reason);
    return () => {};
  }
  const forward = () => controller.abort(source.reason);
  source.addEventListener("abort", forward, { once: true });
  return () => source.removeEventListener("abort", forward);
}

async function acquireSlot(state: BridgeState, maxConcurrent: number): Promise<void> {
  if (state.controller.signal.aborted) throw new state.codeMode.CodeModeAbortedError();
  if (state.active < maxConcurrent) {
    state.active += 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const grant = () => {
      state.controller.signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      const index = state.waiting.indexOf(grant);
      if (index >= 0) state.waiting.splice(index, 1);
      state.controller.signal.removeEventListener("abort", onAbort);
      reject(new state.codeMode.CodeModeAbortedError());
    };
    state.waiting.push(grant);
    state.controller.signal.addEventListener("abort", onAbort, { once: true });
  });
}

function releaseSlot(state: BridgeState): void {
  const next = state.waiting.shift();
  if (next !== undefined) next();
  else state.active -= 1;
}

// The package injects a `tools` proxy and its binding table into the sandbox.
// Bind those internals into the pinar closures, then shadow both names in the
// user's scopes so that only `pinar.<catalog name>` is callable.
function buildSandboxSource(entries: CodeModeCatalogEntry[], js: string): string {
  const names = JSON.stringify(entries.map((entry, index) => [entry.scriptName, toolKey(index)]));
  return [
    `const pinar = ((bridge) => {`,
    `  const names = new Map(${names});`,
    `  return new Proxy(Object.create(null), {`,
    `    get(_target, name) {`,
    `      const key = typeof name === "string" ? names.get(name) : undefined;`,
    `      if (key === undefined) return async (args) => bridge[${JSON.stringify(INVALID_TOOL_KEY)}]({ name: String(name), args });`,
    `      return async (args) => bridge[key](args);`,
    `    },`,
    `    has(_target, name) { return typeof name === "string" && names.has(name); },`,
    `    ownKeys() { return [...names.keys()]; },`,
    `    getOwnPropertyDescriptor(_target, name) { return names.has(name) ? { enumerable: true, configurable: true } : undefined; }`,
    `  });`,
    `})(tools);`,
    `{`,
    `  const tools = undefined;`,
    `  const __codeModeBindings = undefined;`,
    `  {`,
    js,
    `  }`,
    `}`,
  ].join("\n");
}

function classifyError(error: unknown, state: BridgeState): CodeModeRunResult {
  if (state.failure !== null) return errorResult(state.failure.code, state.failure.message, state);
  if (error instanceof state.codeMode.CodeModeTimeoutError) return errorResult("timeout", "Code mode execution timed out.", state);
  if (error instanceof state.codeMode.CodeModeAbortedError || state.controller.signal.aborted) {
    return errorResult("aborted", "Code mode execution was aborted.", state);
  }
  if (error instanceof Error && (error.name === "InternalError" || /out of memory/i.test(error.message))) {
    return errorResult("memory", "Code mode ran out of memory.", state);
  }
  const message = error instanceof Error ? error.message : String(error);
  return errorResult("script_error", message.length > 0 ? message : "Code mode script failed.", state);
}

export async function runPinarCode(input: {
  js: string;
  catalog: CodeModeCatalog;
  host: CodeModeHost;
  limits?: Partial<CodeModeLimits>;
  abortSignal?: AbortSignal;
  /** Another sandbox, for the tests. */
  loadSandbox?: () => Promise<CodeModeSandbox>;
}): Promise<CodeModeRunResult> {
  const limits: CodeModeLimits = { ...CODE_MODE_DEFAULT_LIMITS, ...input.limits };
  const notRun = (code: CodeModeErrorCode, message: string): CodeModeRunResult => (
    { status: "error", code, message, hostCalls: 0, ...(limits.maxWrites === undefined ? {} : { writes: 0 }) }
  );
  if (input.abortSignal?.aborted) return notRun("aborted", "Code mode execution was aborted.");
  let codeMode: CodeModeSandbox;
  try {
    codeMode = await (input.loadSandbox ?? loadCodeModePackage)();
  } catch (error) {
    console.error("code mode: the sandbox package did not load", error);
    return notRun("script_error", "Code execution is not available on this server.");
  }
  const state: BridgeState = {
    codeMode, calls: 0, writeAttempts: 0, completedWrites: 0, maxWrites: limits.maxWrites,
    active: 0, waiting: [], failure: null, controller: new AbortController(),
  };
  if (input.abortSignal?.aborted) return errorResult("aborted", "Code mode execution was aborted.", state);
  const unlinkInput = linkSignal(input.abortSignal, state.controller);

  const inputSchema = jsonSchema<Record<string, unknown>>({
    schema: { type: "object" },
    validate: (value: unknown) => ({ success: true, value: value as Record<string, unknown> }),
  });
  const tools: Record<string, Tool> = {};

  const executeCall = async (entry: CodeModeCatalogEntry, args: unknown, options: ToolExecutionOptions<Record<string, unknown>>): Promise<unknown> => {
    state.calls += 1;
    if (state.controller.signal.aborted) refuse(state, { code: "aborted", message: "Code mode execution was aborted." });
    if (state.calls > limits.maxHostCalls) {
      refuse(state, { code: "host_call_limit", message: `Host call limit of ${limits.maxHostCalls} exceeded.` });
    }
    const problems = validateArgs(entry.inputSchema as ToolInputSchema, args);
    if (problems.length > 0) {
      refuse(state, { code: "invalid_call", message: `${entry.scriptName}: ${problems.join("; ")}` });
    }
    await acquireSlot(state, Math.max(1, limits.maxConcurrentCalls));
    const callController = new AbortController();
    const unlinkRun = linkSignal(state.controller.signal, callController);
    const unlinkContext = linkSignal(options.abortSignal, callController);
    try {
      if (callController.signal.aborted) refuse(state, { code: "aborted", message: "Code mode execution was aborted." });
      if (entry.kind === "read") return await input.host.read(entry.mcpName, args as Record<string, unknown>, callController.signal);
      if (input.host.write === undefined) {
        refuse(state, { code: "write_refused", message: `Write ${entry.mcpName} refused: no host write handler.` });
      }
      if (state.maxWrites !== undefined && state.writeAttempts >= state.maxWrites) {
        refuse(state, { code: "write_limit", message: `Write call limit of ${state.maxWrites} exceeded.` });
      }
      state.writeAttempts += 1;
      const decision = await input.host.write(entry.mcpName, args as Record<string, unknown>, callController.signal);
      if (!decision.ok) {
        refuse(state, { code: "write_refused", message: `Write ${entry.mcpName} refused: ${decision.problems.join("; ")}` });
      }
      state.completedWrites += 1;
      return "value" in decision ? decision.value : { ok: true };
    } catch (error) {
      if (error instanceof state.codeMode.CodeModeError) throw error;
      if (callController.signal.aborted) refuse(state, { code: "aborted", message: "Code mode execution was aborted." });
      if (error instanceof CodeModeUnauthorizedError) {
        refuse(state, { code: error.code, message: error.message });
      }
      throw new Error("Host call failed.");
    } finally {
      unlinkRun();
      unlinkContext();
      releaseSlot(state);
    }
  };

  for (const [index, entry] of input.catalog.entries.entries()) {
    tools[toolKey(index)] = tool<Record<string, unknown>, unknown, Record<string, unknown>>({
      description: `Pinar catalog entry ${entry.mcpName}`,
      inputSchema,
      execute: async (args, options) => await executeCall(entry, args, options),
    });
  }
  tools[INVALID_TOOL_KEY] = tool<Record<string, unknown>, unknown, Record<string, unknown>>({
    description: "Rejects names outside the Pinar catalog.",
    inputSchema,
    execute: async (args: unknown) => {
      state.calls += 1;
      const name = args !== null && typeof args === "object" && "name" in args ? String((args as { name: unknown }).name) : "unknown";
      refuse(state, { code: "invalid_call", message: `Unknown code mode function: ${name}` });
    },
  });

  try {
    const value = await codeMode.experimental_runCodeMode({
      js: buildSandboxSource(input.catalog.entries, input.js),
      tools,
      toolExecutionOptions: { abortSignal: state.controller.signal },
      options: {
        executionPolicy: {
          timeoutMs: limits.timeoutMs,
          memoryLimitBytes: limits.memoryBytes,
          maxResultBytes: Math.max(4 * 1024 * 1024, limits.maxResultChars * 8 + 4096),
          maxBridgeRequests: Math.max(16, limits.maxHostCalls * 2 + 8),
          maxInFlightBridgeRequests: Math.max(8, limits.maxHostCalls + 8),
        },
      },
    });
    if (state.failure?.code === "write_limit") return errorResult(state.failure.code, state.failure.message, state);
    const serialized = JSON.stringify(value);
    if (serialized !== undefined && serialized.length > limits.maxResultChars) {
      return errorResult("result_too_large", `Result exceeds ${limits.maxResultChars} characters.`, state);
    }
    return { status: "ok", value, ...counts(state) };
  } catch (error) {
    return classifyError(error, state);
  } finally {
    unlinkInput();
    state.controller.abort();
  }
}
