import { expect, test, type Page } from "@playwright/test";
import { loadUiMessages } from "../../../apps/server/src/lib/i18n";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";

// PIN-126: an answer that claims a proposal it did not create gets a small
// notice under the answer, live and after reload, in light and dark.
const home = e2eHomeDir();
const run = Date.now().toString(36);
const CLAIM = "Já propus 4 propostas.";
const NOTICE = "No proposal was created in this turn. Ask again to create it.";
let fake: FakeModel;

test.skip(home === null, "the assistant suite needs the local e2e server and its PINAR_HOME");

test.beforeAll(async () => {
  fake = await startFakeModel();
});

test.afterAll(async () => {
  if (home) removeLocalAiSettings(home);
  await fake?.stop();
});

test.beforeEach(async ({ page }) => {
  fake.reset();
  if (home) {
    removeLocalAiSettings(home);
    writeLocalAiSettings(home, fake.endpoint);
  }
  await page.addInitScript(() => {
    if (sessionStorage.getItem("pinar-e2e-storage-ready")) return;
    localStorage.clear();
    sessionStorage.setItem("pinar-e2e-storage-ready", "true");
  });
});

function panel(page: Page) {
  return page.getByRole("region", { name: "Assistant" });
}

function toggle(page: Page) {
  return page.getByRole("button", { exact: true, name: "Assistant" });
}

async function openPanel(page: Page) {
  await expect(toggle(page).or(panel(page)).first()).toBeVisible();
  if (!(await panel(page).isVisible())) await toggle(page).click();
  await expect(panel(page)).toBeVisible();
}

async function ask(page: Page, question: string) {
  const composer = panel(page).getByRole("textbox", { name: "Ask the assistant…" });
  await composer.fill(question);
  await composer.press("Enter");
}

async function openHistory(page: Page) {
  const history = panel(page).getByRole("button", { exact: true, name: "Conversations" });
  if ((await history.getAttribute("aria-expanded")) !== "true") await history.click();
}

function threadButton(page: Page, title: string) {
  return panel(page).getByRole("button", { name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
}

async function waitForStoredMessages(page: Page, title: string, count: number) {
  await expect.poll(() => page.evaluate(async (threadTitle) => {
    const threads = (await (await fetch("/api/assistant/threads")).json()) as { threads: Array<{ id: string; title: string }> };
    const thread = threads.threads.find((item) => item.title === threadTitle);
    if (!thread) return 0;
    return ((await (await fetch(`/api/assistant/threads/${thread.id}`)).json()) as { messages: unknown[] }).messages.length;
  }, title)).toBe(count);
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
    document.documentElement.classList.toggle("dark", value === "dark");
  }, theme);
}

test("a claim answer shows the notice live and after reload, in light and dark", async ({ page }, testInfo) => {
  const question = `E2E claim notice ${run} ${testInfo.project.name}: continue`;
  fake.enqueue({ kind: "text", text: CLAIM });
  await page.goto("/app");
  await openPanel(page);
  await ask(page, question);

  const answer = panel(page).getByText(CLAIM);
  const notice = panel(page).getByTestId("assistant-claim-notice");
  await expect(answer).toBeVisible();
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(NOTICE);

  // The panel's default width is 24rem on desktop; the notice stays one
  // muted line and never becomes an error note.
  await expect(notice).toHaveClass(/text-muted-foreground/);
  await expect(panel(page).getByTestId("assistant-turn-error")).toHaveCount(0);
  if (testInfo.project.name === "chromium") {
    const panelBox = await panel(page).boundingBox();
    expect(panelBox).not.toBeNull();
    expect(Math.round(panelBox!.width)).toBe(384);
  }
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await panel(page).screenshot({
      animations: "disabled",
      caret: "hide",
      path: testInfo.outputPath(`pin126b-claim-live-${testInfo.project.name}-${theme}.png`),
    });
  }

  await waitForStoredMessages(page, question, 2);
  await page.reload();
  await openPanel(page);
  await openHistory(page);
  await threadButton(page, question).click();
  await expect(panel(page).getByText(CLAIM)).toBeVisible();
  await expect(panel(page).getByTestId("assistant-claim-notice")).toHaveText(NOTICE);
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await panel(page).screenshot({
      animations: "disabled",
      caret: "hide",
      path: testInfo.outputPath(`pin126b-claim-reloaded-${testInfo.project.name}-${theme}.png`),
    });
  }
});

// F2 (localized-text-wrap): the decided wording stays, but at the 24rem
// panel it may wrap to at most two lines. Measure the longest locales in
// both themes, with no horizontal overflow and inside the message column.
test("F2: the notice fits two lines at 24rem in pt and de, light and dark", async ({ page, context }, testInfo) => {
  const question = `E2E claim wrap ${run}: continue`;
  fake.enqueue({ kind: "text", text: CLAIM });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app");
  await openPanel(page);
  await ask(page, question);
  await expect(panel(page).getByTestId("assistant-claim-notice")).toBeVisible();
  await waitForStoredMessages(page, question, 2);

  for (const language of ["pt", "de"] as const) {
    const messages = await loadUiMessages(language);
    await context.addCookies([{ name: "pinar-language", value: language, url: page.url() }]);
    await page.reload();
    const region = page.getByRole("region", { name: messages["assistant.title"] });
    const opener = page.getByRole("button", { name: messages["assistant.title"], exact: true });
    await expect(opener.or(region).first()).toBeVisible();
    if (!(await region.isVisible())) await opener.click();
    const history = region.getByRole("button", { name: messages["assistant.history"], exact: true });
    if ((await history.getAttribute("aria-expanded")) !== "true") await history.click();
    await region.getByRole("button", { name: new RegExp(question) }).click();
    const notice = region.getByTestId("assistant-claim-notice");
    await expect(notice).toHaveText(messages["assistant.proposalClaimUnverified"]);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    for (const theme of ["light", "dark"] as const) {
      await setTheme(page, theme);
      const geometry = await notice.evaluate((node) => {
        const column = node.closest('[data-slot="message"]') as HTMLElement | null;
        const panelElement = node.closest('section[aria-label], [role="region"]') as HTMLElement | null;
        const box = node.getBoundingClientRect();
        return {
          theme: document.documentElement.dataset.theme,
          panelWidth: panelElement?.getBoundingClientRect().width ?? 0,
          height: box.height,
          lineHeight: parseFloat(getComputedStyle(node).lineHeight),
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
          left: box.left,
          right: box.right,
          columnLeft: column?.getBoundingClientRect().left ?? 0,
          columnRight: column?.getBoundingClientRect().right ?? 0,
        };
      });
      expect(geometry.theme).toBe(theme);
      expect(Math.round(geometry.panelWidth)).toBe(384);
      expect(geometry.height).toBeLessThanOrEqual(2 * geometry.lineHeight + 1);
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
      expect(geometry.left).toBeGreaterThanOrEqual(geometry.columnLeft - 1);
      expect(geometry.right).toBeLessThanOrEqual(geometry.columnRight + 1);
      if (language === "pt") {
        await region.screenshot({
          animations: "disabled",
          caret: "hide",
          path: testInfo.outputPath(`pin126b-claim-wrap-pt-${theme}.png`),
        });
      }
    }
  }
});

test("a normal answer shows no notice", async ({ page }) => {
  const question = `E2E no claim notice ${run}: list sessions`;
  fake.enqueue({ kind: "text", text: "Duas sessões." });
  await page.goto("/app");
  await openPanel(page);
  await ask(page, question);
  await expect(panel(page).getByText("Duas sessões.")).toBeVisible();
  await expect(panel(page).getByTestId("assistant-claim-notice")).toHaveCount(0);
});
