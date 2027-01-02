// What `import("@ai-sdk/code-mode")` loads in the Workers build (see the alias
// in vite.config.ts): workerd takes the engine only as a compiled module.
import wasm from "./quickjs-metered.wasm";
import { createQuickJsSandbox } from "./quickjs-sandbox";

export const { CodeModeError, CodeModeTimeoutError, CodeModeAbortedError, experimental_runCodeMode } = createQuickJsSandbox(wasm);

/** The Workers sandbox has its own limit of runs (`SANDBOX_MAX_RUNS`). */
export function experimental_setMaxWorkers(): void {}
