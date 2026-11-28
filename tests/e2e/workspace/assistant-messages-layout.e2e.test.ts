import { expect, test } from "@playwright/test";
import { e2eHomeDir, removeLocalAiSettings, startFakeModel, writeLocalAiSettings, type FakeModel } from "../helpers/assistant-fake-model";

const home = e2eHomeDir();
let fake: FakeModel;
test.skip(home === null, "the assistant suite needs the local e2e server and its PINAR_HOME");
test.beforeAll(async () => { fake = await startFakeModel(); });
test.afterAll(async () => { if (home) removeLocalAiSettings(home); await fake?.stop(); });
test.beforeEach(async ({ page }) => {
  fake.reset();
  if (home) { removeLocalAiSettings(home); writeLocalAiSettings(home, fake.endpoint); }
  await page.addInitScript(() => {
    if (sessionStorage.getItem("pinar-e2e-storage-ready")) return;
    localStorage.clear();
    sessionStorage.setItem("pinar-e2e-storage-ready", "true");
  });
});

test("messages align with the prompt", async ({ page }, testInfo) => {
  fake.enqueue({ kind: "tool", name: "pinar_list_projects", args: {} }, { kind: "text", text: "The answer is ready.", delayMs: 2000 });
  await page.goto("/app");
  const panel = page.getByRole("region", { name: "Assistant" });
  const toggle = page.getByRole("button", { name: "Assistant", exact: true });
  await expect(toggle.or(panel).first()).toBeVisible();
  if (!(await panel.isVisible())) await toggle.click();
  const composer = panel.locator('[data-slot="prompt-input"]');
  const input = panel.getByRole("textbox", { name: "Ask the assistant…" });
  await input.fill("List my projects for layout.");
  await input.press("Enter");
  await expect(panel.getByTestId("assistant-trace")).toBeVisible();
  const phase = process.env.PINAR_LAYOUT_PHASE;
  if (phase && testInfo.project.name === "chromium") {
    await panel.screenshot({ path: `/tmp/pinar-messages-padding/${phase}-live.png` });
  }
  await expect(panel.getByText("The answer is ready.")).toBeVisible();
  const assistant = panel.locator('[data-align="start"][data-slot="message"] [data-slot="bubble-content"]');
  const trace = panel.getByTestId("assistant-trace-toggle");
  const user = panel.locator('[data-align="end"][data-slot="message"] [data-slot="bubble"]');
  const promptBox = await composer.boundingBox();
  const assistantBox = await assistant.boundingBox();
  const userBox = await user.boundingBox();
  const traceBox = await trace.boundingBox();
  expect(promptBox).not.toBeNull();
  expect(assistantBox).not.toBeNull();
  expect(userBox).not.toBeNull();
  expect(traceBox).not.toBeNull();
  if (phase && testInfo.project.name === "chromium") {
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; document.documentElement.classList.toggle("dark", value === "dark"); }, theme);
      await panel.screenshot({ path: `/tmp/pinar-messages-padding/${phase}-${theme}.png` });
    }
  }
  expect.soft(Math.abs(assistantBox!.x - promptBox!.x), "assistant left edge").toBeLessThanOrEqual(1);
  expect.soft(Math.abs(traceBox!.x - promptBox!.x), "steps left edge").toBeLessThanOrEqual(1);
  expect.soft(Math.abs(userBox!.x + userBox!.width - promptBox!.x - promptBox!.width), "user right edge").toBeLessThanOrEqual(1);
});
