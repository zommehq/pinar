import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { trackOwnedE2eHome } from "./tests/e2e/helpers/cleanup-e2e-home";

const PORT = Number(process.env.PINAR_E2E_PORT ?? 17383);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65_535) {
  throw new Error("PINAR_E2E_PORT must be an integer between 1 and 65535");
}

const externalBaseUrl = process.env.PINAR_E2E_BASE_URL;
const baseURL = externalBaseUrl || `http://127.0.0.1:${PORT}`;
// A caller-provided PINAR_E2E_HOME belongs to the caller and is never deleted.
// Only a home this config created is tracked for the helper teardown and for the
// exit fallback, which covers --list and discovery-phase exits that never call
// globalTeardown.
delete process.env.PINAR_E2E_OWNED_HOME;
let e2eHome: string | undefined;
if (!externalBaseUrl) {
  e2eHome = process.env.PINAR_E2E_HOME;
  if (!e2eHome) {
    e2eHome = mkdtempSync(join(tmpdir(), `pinar-e2e-${PORT}-`));
    trackOwnedE2eHome(e2eHome);
  }
  mkdirSync(e2eHome, { recursive: true });
  process.env.PINAR_E2E_HOME = e2eHome;
}

export default defineConfig({
  expect: { timeout: 5_000 },
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  globalTeardown: "./tests/e2e/helpers/cleanup-e2e-home.ts",
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "mobile-iphone", use: { ...devices["iPhone 14"] } },
    { name: "mobile-android", use: { ...devices["Pixel 7"] } },
  ],
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  retries: process.env.CI ? 1 : 0,
  testDir: "./tests/e2e",
  testIgnore: [
    "**/autenticacao/**",
    "**/cloud/**",
    "**/ia/**",
    "**/monetizacao/success.e2e.test.ts",
    "**/publico/legal.e2e.test.ts",
    "**/publico/pricing.e2e.test.ts",
    "**/workspace/account-menu.e2e.test.ts",
  ],
  testMatch: /.*\.e2e\.test\.ts$/,
  timeout: 30_000,
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  webServer: externalBaseUrl
    ? undefined
    : {
        command: "bun apps/server/.output/server/index.mjs",
        env: { PORT: String(PORT), PINAR_HOME: e2eHome! },
        reuseExistingServer: false,
        stderr: "pipe",
        stdout: "ignore",
        timeout: 60_000,
        url: baseURL,
      },
  workers: 1,
});
