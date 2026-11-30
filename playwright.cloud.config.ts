import { defineConfig, devices } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trackOwnedE2eHome } from "./tests/e2e/helpers/cleanup-e2e-home";

const PORT = 17_384;
const baseURL = `http://127.0.0.1:${PORT}`;

// Workers inherit the same home when they import this config through cloud-signin.
// A caller-provided PINAR_E2E_HOME belongs to the caller and is never deleted.
// Only a home this config created is tracked for the helper teardown and for the
// exit fallback, which covers --list and discovery-phase exits that never call
// globalTeardown.
delete process.env.PINAR_E2E_OWNED_HOME;
const ownedE2eHome = process.env.PINAR_E2E_HOME ? undefined : mkdtempSync(join(tmpdir(), "pinar-cloud-e2e-"));
if (ownedE2eHome) trackOwnedE2eHome(ownedE2eHome);
const e2eHome = ownedE2eHome ?? process.env.PINAR_E2E_HOME!;
process.env.PINAR_E2E_HOME = e2eHome;
export const CLOUD_E2E_STATE_PATH = join(e2eHome, "cloud-state");

export default defineConfig({
  expect: { timeout: 10_000 },
  fullyParallel: false,
  globalTeardown: "./tests/e2e/helpers/cleanup-e2e-home.ts",
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  reporter: [["list"]],
  testDir: "./tests/e2e",
  testMatch: [
    "**/autenticacao/**/*.e2e.test.ts",
    "**/cloud/**/*.e2e.test.ts",
    "**/ia/**/*.e2e.test.ts",
    "**/monetizacao/success.e2e.test.ts",
    "**/publico/legal.e2e.test.ts",
    "**/publico/pricing.e2e.test.ts",
  ],
  timeout: 45_000,
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `bun tests/e2e/helpers/cloud-web-server.ts ${PORT}`,
    env: { PINAR_E2E_HOME: e2eHome },
    reuseExistingServer: false,
    stderr: "pipe",
    stdout: "pipe",
    timeout: 120_000,
    url: baseURL,
  },
  workers: 1,
});
