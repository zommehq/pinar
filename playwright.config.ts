import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PINAR_E2E_PORT ?? 17383);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65_535) {
  throw new Error("PINAR_E2E_PORT must be an integer between 1 and 65535");
}

const externalBaseUrl = process.env.PINAR_E2E_BASE_URL;
const baseURL = externalBaseUrl || `http://127.0.0.1:${PORT}`;
const e2eHome = externalBaseUrl
  ? undefined
  : process.env.PINAR_E2E_HOME || mkdtempSync(join(tmpdir(), `pinar-e2e-${PORT}-`));
if (e2eHome) {
  mkdirSync(e2eHome, { recursive: true });
  process.env.PINAR_E2E_HOME = e2eHome;
}

export default defineConfig({
  expect: { timeout: 5_000 },
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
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
