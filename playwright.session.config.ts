import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trackOwnedE2eHome } from "./tests/e2e/helpers/cleanup-e2e-home";

const port = Number(process.env.PINAR_SESSION_TEST_PORT || 17383);
const baseURL = `http://127.0.0.1:${port}`;

// Workers import this config too: memoizing the home in the environment keeps it to
// one per run. A caller-exported PINAR_SESSION_E2E_HOME stays under the caller's
// semantics; only a home this run created is tracked for the helper teardown and for
// the exit fallback, which covers --list and discovery-phase exits that never call
// globalTeardown.
delete process.env.PINAR_E2E_OWNED_HOME;
const ownedReviewUiHome = process.env.PINAR_SESSION_E2E_HOME ? undefined : mkdtempSync(join(tmpdir(), "pinar-review-ui-"));
if (ownedReviewUiHome) trackOwnedE2eHome(ownedReviewUiHome);
const reviewUiHome = ownedReviewUiHome ?? process.env.PINAR_SESSION_E2E_HOME!;
process.env.PINAR_SESSION_E2E_HOME = reviewUiHome;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["**/continuous-session.e2e.test.ts", "**/session-groups.e2e.test.ts", "**/menu-language.e2e.test.ts"],
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  globalTeardown: "./tests/e2e/helpers/cleanup-e2e-home.ts",
  use: { baseURL, trace: "retain-on-failure" },
  webServer: {
    command: "bun apps/server/.output/server/index.mjs",
    env: { PORT: String(port), PINAR_HOME: reviewUiHome },
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
  },
});
