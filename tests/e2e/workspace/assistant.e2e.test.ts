import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";
import { isMobileViewport } from "../helpers/ui";

// The real local server answers the assistant routes; the model is a fake
// OpenAI-compatible server in this process. ai.json is written straight into
// the e2e PINAR_HOME (see writeLocalAiSettings for why the settings routes
// are never used).
const home = e2eHomeDir();
// The e2e PINAR_HOME persists between runs: questions carry a per-run token
// so a title never matches a conversation left by an earlier run.
const run = Date.now().toString(36);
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
  if (home) removeLocalAiSettings(home);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("pinar-e2e-storage-ready")) return;
    localStorage.clear();
    sessionStorage.setItem("pinar-e2e-storage-ready", "true");
  });
});

function configureFakeModel() {
  if (home) writeLocalAiSettings(home, fake.endpoint);
}

function toggle(page: Page) {
  return page.getByRole("button", { exact: true, name: "Assistant" });
}

function panel(page: Page) {
  return page.getByRole("region", { name: "Assistant" });
}

// The open state persists, so after a reload the panel may already be open.
// On phones it is a modal sheet that hides the header toggle meanwhile.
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

// The alpha of a computed background color (1 when the shorthand has no
// alpha channel). The button's transition-all settles the highlight over a
// few frames after the state flips, so the reads are polled, not slept.
function alphaOf(color: string): number {
  const match = /rgba?\(([^)]+)\)/.exec(color);
  if (!match) return 1;
  const parts = match[1].split(",").map((part) => Number.parseFloat(part.trim()));
  return parts.length === 4 ? parts[3] : 1;
}

async function toggleBackground(button: Locator): Promise<string> {
  return button.evaluate((element) => getComputedStyle(element).backgroundColor);
}

// Settle the button's own finite animations (its transitions) before a style
// read: force a style flush, then wait for the element's own finite
// animations to finish — no fixed sleep, no CSS override, and no descendant
// or infinite animations. The following poll still guards the case where the
// transition starts after the snapshot.
async function settleToggle(button: Locator): Promise<void> {
  await button.evaluate(async (element) => {
    void getComputedStyle(element).backgroundColor;
    await Promise.all(
      element.getAnimations({ subtree: false })
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
}

test("without AI configured the toggle opens a panel that points to the AI settings", async ({ page }) => {
  await page.goto("/app");
  const button = toggle(page);
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "false");

  // The pointer never touched the button and the ghost variant has no
  // resting background of its own: this is the look the closed state must
  // return to.
  await page.mouse.move(0, 0);
  const restingBackground = await toggleBackground(button);
  expect(alphaOf(restingBackground)).toBe(0);

  await button.click();
  if (!isMobileViewport(page)) {
    // On phones the panel is a modal sheet: the toggle behind it leaves the
    // accessibility tree while the sheet is open.
    await expect(button).toHaveAttribute("aria-expanded", "true");
    // The pointer is over the button after the click; the open-state read must
    // not include the hover style: move it off, settle the button's own
    // transitions, then assert the highlight the open state keeps (the old
    // transparent override is gone).
    await page.mouse.move(0, 0);
    await settleToggle(button);
    await expect.poll(async () => {
      const color = await toggleBackground(button);
      return color !== restingBackground && alphaOf(color) > 0;
    }).toBe(true);
  }
  await expect(panel(page).getByText("Set up AI in Settings to use the assistant.")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Open AI settings" })).toBeVisible();
  await expect(panel(page).getByRole("textbox", { name: "Ask the assistant…" })).toHaveCount(0);

  await panel(page).getByRole("button", { name: "Close assistant" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(button).toHaveAttribute("aria-expanded", "false");

  if (!isMobileViewport(page)) {
    // The pointer rests over the button after the click; move it off so the
    // hover style cannot hold a background, settle the transitions, and the
    // resting look returns.
    await page.mouse.move(0, 0);
    await settleToggle(button);
    await expect.poll(() => toggleBackground(button)).toBe(restingBackground);
  }
});

test("a question streams the answer, lands in the history and reopens after a reload", async ({ page }) => {
  configureFakeModel();
  const question = `E2E history ${run} ${test.info().project.name}: how many projects?`;
  fake.enqueue({ kind: "text", text: "You have one project, Personal." });

  await page.goto("/app");
  await openPanel(page);
  await expect(panel(page).getByText("Ask about your projects, collections, sessions and pins.")).toBeVisible();
  await ask(page, question);
  await expect(panel(page).getByText("You have one project, Personal.")).toBeVisible();

  await openHistory(page);
  await expect(threadButton(page, question)).toBeVisible();

  await page.reload();
  await openPanel(page);
  await openHistory(page);
  await threadButton(page, question).click();
  await expect(panel(page).getByText(question, { exact: true })).toBeVisible();
  await expect(panel(page).getByText("You have one project, Personal.")).toBeVisible();
});

test("a read tool result goes back to the model inside <dados> before the final answer", async ({ page }) => {
  configureFakeModel();
  fake.enqueue(
    { args: {}, kind: "tool", name: "pinar_list_projects" },
    { kind: "text", text: "I found the Personal project." },
  );

  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E tool ${run} ${test.info().project.name}: list my projects`);
  await expect(panel(page).getByText("I found the Personal project.")).toBeVisible();

  expect(fake.requests).toHaveLength(2);
  const toolMessage = fake.requests[1].messages?.find((message) => message.role === "tool");
  expect(toolMessage, "the second request carries the tool result").toBeTruthy();
  const content = JSON.stringify(toolMessage?.content);
  expect(content).toContain("<dados>");
  expect(content).toContain("Personal");
});

test("a model failure shows the translated error, never the raw one, and the question can be asked again", async ({ page }) => {
  configureFakeModel();
  fake.enqueue(
    { body: "SYNTHETIC_PROVIDER_FAILURE", kind: "fail", status: 500 },
    { kind: "text", text: "It worked this time." },
  );

  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E failure ${run} ${test.info().project.name}: anything`);
  const alert = panel(page).getByRole("alert").filter({ hasText: "The assistant is unavailable right now." });
  await expect(alert).toBeVisible();
  await expect(page.getByText("SYNTHETIC_PROVIDER_FAILURE")).toHaveCount(0);

  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(panel(page).getByText("It worked this time.")).toBeVisible();
});

test("deleting a conversation removes it from the list and from the API", async ({ page }) => {
  configureFakeModel();
  const question = `E2E delete ${run} ${test.info().project.name}: temporary question`;
  fake.enqueue({ kind: "text", text: "A short answer." });

  await page.goto("/app");
  await openPanel(page);
  await ask(page, question);
  await expect(panel(page).getByText("A short answer.")).toBeVisible();

  const threadId = await page.evaluate(async (title) => {
    const response = await fetch("/api/assistant/threads");
    const body = await response.json() as { threads: Array<{ id: string; title: string }> };
    return body.threads.find((thread) => thread.title === title)?.id ?? null;
  }, question);
  expect(threadId).toBeTruthy();

  await openHistory(page);
  const row = panel(page).getByRole("listitem").filter({ hasText: question });
  await row.getByRole("button", { name: "Delete conversation" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete conversation" }).click();
  await expect(row).toHaveCount(0);

  const status = await page.evaluate(async (id) => (await fetch(`/api/assistant/threads/${id}`)).status, threadId);
  expect(status).toBe(404);
});
