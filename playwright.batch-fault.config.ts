import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

const mode = process.env.PINAR_E2E_BATCH_FAULT;
if ((mode !== "refuse" && mode !== "drop") || process.env.PINAR_E2E_BASE_URL) {
  throw new Error("batch fault config requires explicit refuse/drop mode and a local isolated server");
}
const original = Array.isArray(base.webServer) ? base.webServer[0] : base.webServer;
if (!original) throw new Error("local webServer fixture is required");

export default defineConfig({
  ...base,
  testMatch: "**/workspace/assistant-batch-proposals.e2e.test.ts",
  grep: mode === "refuse" ? /partial/i : /unknown/i,
  webServer: {
    ...original,
    command: "bun tests/e2e/helpers/assistant-batch-runtime.ts",
    gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
    env: { ...original.env, PINAR_E2E_BATCH_FAULT: mode },
  },
});
