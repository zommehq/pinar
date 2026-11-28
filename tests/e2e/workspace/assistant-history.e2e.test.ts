import { expect, test, type Page } from "@playwright/test";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";

// PIN-101: the assistant history is the exclusive view of the panel body.
// Opening it hides the conversation and the composer visually — both stay
// mounted, so the draft, the DOM node and the body's scroll survive — and
// Voltar, the header toggle and Esc all return without re-fetching or
// stopping. Selecting the already-active thread closes the view with no new
// GET or stop; another thread and a new conversation return to the right
// body; the answer keeps streaming while the view is open; the list's
// loading/empty/error states are exercised through interceptions of the real
// `GET /api/assistant/threads`.
//
// Home: `PINAR_E2E_HOME` when it names one (the suite also points at the
// frozen baseline server through `PINAR_E2E_BASE_URL` — the baseline red of
// this contract — or the standard e2e home `playwright.config.ts` exports).
const home = process.env.PINAR_E2E_HOME ?? e2eHomeDir();
// The e2e PINAR_HOME persists between runs: questions carry a per-run token
// so a title never matches a conversation left by an earlier run.
const run = Date.now().toString(36);
let fake: FakeModel;

test.skip(home === null, "the assistant history suite needs the local e2e server and its PINAR_HOME");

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

function panel(page: Page) {
  return page.getByRole("region", { name: "Assistant" });
}

// includeHidden: the exclusive view keeps the composer mounted and
// visually hidden and outside the accessibility tree — draft assertions must
// resolve the hidden field itself.
function composer(page: Page) {
  return panel(page).getByRole("textbox", { includeHidden: true, name: "Ask the assistant…" });
}

function messages(page: Page) {
  return panel(page).getByTestId("assistant-messages");
}

function historyToggle(page: Page) {
  return panel(page).getByRole("button", { exact: true, name: "Conversations" });
}

function newConversation(page: Page) {
  return panel(page).getByRole("button", { name: "New conversation" });
}

function backButton(page: Page) {
  return panel(page).getByRole("button", { exact: true, name: "Back" });
}

function threadButton(page: Page, title: string) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return panel(page).getByRole("button", { name: new RegExp(escaped) });
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

interface RequestCounts {
  list: number;
  detail: number;
  stop: number;
  turn: number;
}

// The real assistant routes a round trip must not touch: the thread list, a
// thread detail, a stop and a new turn.
function trackRequests(page: Page, counts: RequestCounts) {
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/api/assistant/threads") counts.list += 1;
    else if (request.method() === "GET" && /^\/api\/assistant\/threads\/[^/]+$/.test(path)) counts.detail += 1;
    else if (request.method() === "POST" && path.endsWith("/stop")) counts.stop += 1;
    else if (request.method() === "POST" && path === "/api/assistant/turn") counts.turn += 1;
  });
}

// The panel may already be open (the open state persists); on phones it is a
// modal sheet that hides the header toggle meanwhile.
async function openPanel(page: Page) {
  const toggle = page.getByRole("button", { exact: true, name: "Assistant" });
  await expect(toggle.or(panel(page)).first()).toBeVisible();
  if (!(await panel(page).isVisible())) await toggle.click();
  await expect(panel(page)).toBeVisible();
}

async function ask(page: Page, question: string) {
  await composer(page).fill(question);
  await composer(page).press("Enter");
}

async function openHistory(page: Page) {
  const history = historyToggle(page);
  if ((await history.getAttribute("aria-expanded")) !== "true") await history.click();
  await expect(history).toHaveAttribute("aria-expanded", "true");
}

// The scrollable body inside the messages region (the only descendant that
// actually overflows vertically). Null while the region is not there.
async function bodyScrollTop(page: Page, position?: number): Promise<number | null> {
  return page.evaluate((target) => {
    const region = document.querySelector('[data-testid="assistant-messages"]');
    if (!region) return null;
    const candidates = [region, ...Array.from(region.querySelectorAll<HTMLElement>("*"))];
    const scroller = candidates.find(
      (el) => el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY),
    );
    if (!scroller) return null;
    if (target !== undefined) scroller.scrollTop = target;
    return scroller.scrollTop;
  }, position);
}

// The messages node still in the DOM after a round trip is the same node the
// view was hidden around (never remounted).
async function bodyNodeStillThere(page: Page, node: unknown): Promise<boolean> {
  return page.evaluate((saved) => {
    const current = document.querySelector('[data-testid="assistant-messages"]');
    return current !== null && current === saved;
  }, node);
}

test("the history is an exclusive view: conversation and composer hide, and returning keeps the draft, the node and the scroll", async ({ page }) => {
  configureFakeModel();
  const question = `E2E history view ${run} ${test.info().project.name}: a long answer please`;
  const answer = "Answer line. ".repeat(200); // long enough to scroll the body
  fake.enqueue({ kind: "text", text: answer });

  await page.goto("/app");
  await openPanel(page);
  await ask(page, question);
  await expect(messages(page).getByText(answer, { exact: true })).toBeVisible();
  await expect(panel(page).getByRole("button", { exact: true, name: "Stop" })).toBeHidden();

  // Wait for the initial stick-to-bottom, then read from the middle. Capture
  // an intentional reader position, not an intermediate animation frame.
  const scrollMax = await messages(page).evaluate((region) => {
    const candidates = [region, ...Array.from(region.querySelectorAll<HTMLElement>("*"))];
    const scroller = candidates.find(
      (el) => el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY),
    );
    if (!scroller) throw new Error("the answer must have a scrollable body");
    return scroller.scrollHeight - scroller.clientHeight;
  });
  expect(scrollMax).toBeGreaterThan(0);
  // The measured bottom can be one CSS pixel below the integer maximum.
  // The reader's restored offset below is still compared exactly.
  await expect.poll(async () => {
    const top = await bodyScrollTop(page);
    return top !== null && Math.abs(scrollMax - top) <= 1;
  }).toBe(true);
  const bottomTop = await bodyScrollTop(page);
  if (bottomTop === null) throw new Error("the answer must have a scrollable body");
  // Mobile WebKit has no mouse-wheel automation. Set the same reader
  // position on the real scroller in both projects.
  const readerTop = bottomTop - Math.max(1, Math.floor(bottomTop / 2));
  await bodyScrollTop(page, readerTop);
  await expect.poll(() => bodyScrollTop(page)).toBe(readerTop);
  const topBefore = await bodyScrollTop(page);
  expect(topBefore).toBeGreaterThan(0);
  const bodyNode = await page.evaluateHandle(() => document.querySelector('[data-testid="assistant-messages"]'));

  // A draft that must survive every round trip.
  const draft = `Draft ${run} — keep this text`;
  await composer(page).fill(draft);

  const counts: RequestCounts = { detail: 0, list: 0, stop: 0, turn: 0 };
  trackRequests(page, counts);

  await test.step("open: the list shows and the conversation and composer hide", async () => {
    await openHistory(page);
    await expect(threadButton(page, question)).toBeVisible();
    // The exclusive view: both hide while the view is open.
    await expect(composer(page)).toBeHidden();
    await expect(messages(page)).toBeHidden();
    // The draft and the body node survive inside the mounted, hidden wrapper.
    await expect(composer(page)).toHaveValue(draft);
    expect(await bodyNodeStillThere(page, bodyNode)).toBe(true);
  });

  await test.step("Voltar returns without a reload; draft, node and scroll stay", async () => {
    await backButton(page).click();
    await expect(composer(page)).toBeVisible();
    await expect(messages(page)).toBeVisible();
    await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(composer(page)).toHaveValue(draft);
    expect(await bodyScrollTop(page)).toBe(topBefore);
  });

  await test.step("the header toggle returns the same way", async () => {
    await openHistory(page);
    await historyToggle(page).click();
    await expect(composer(page)).toBeVisible();
    await expect(messages(page)).toBeVisible();
    await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(composer(page)).toHaveValue(draft);
    expect(await bodyScrollTop(page)).toBe(topBefore);
  });

  await test.step("Esc returns and does not close the panel", async () => {
    await openHistory(page);
    await page.keyboard.press("Escape");
    await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(panel(page)).toBeVisible();
    await expect(composer(page)).toBeVisible();
    await expect(messages(page)).toBeVisible();
    await expect(composer(page)).toHaveValue(draft);
    expect(await bodyScrollTop(page)).toBe(topBefore);
    expect(await bodyNodeStillThere(page, bodyNode)).toBe(true);
  });

  // The round trips only hid and showed the wrapper.
  expect(counts.list).toBe(0);
  expect(counts.detail).toBe(0);
  expect(counts.stop).toBe(0);
  expect(counts.turn).toBe(0);
});

test("the active thread closes the history without a new GET or stop; another thread and a new conversation return to the right body", async ({ page }) => {
  configureFakeModel();
  const q1 = `E2E history switch ${run} ${test.info().project.name}: first question`;
  const q2 = `E2E history switch ${run} ${test.info().project.name}: second question`;
  fake.enqueue(
    { kind: "text", text: "First answer." },
    { kind: "text", text: "Second answer." },
  );

  await page.goto("/app");
  await openPanel(page);
  await ask(page, q1);
  await expect(messages(page).getByText("First answer.", { exact: true })).toBeVisible();
  // A thread's title is its first ask: a second question in the same
  // conversation would not create a thread for q2, so the questions live in
  // two conversations.
  await newConversation(page).click();
  await expect(panel(page).getByText("Ask about your projects, collections, sessions and pins.")).toBeVisible();
  await ask(page, q2);
  await expect(messages(page).getByText("Second answer.", { exact: true })).toBeVisible();

  // The active thread's id, read through the real list route.
  const threadId = await page.evaluate(async (title) => {
    const body = await (await fetch("/api/assistant/threads")).json() as { threads: Array<{ id: string; title: string }> };
    return body.threads.find((item) => item.title === title)?.id ?? null;
  }, q2);
  expect(threadId).toBeTruthy();

  await test.step("selecting the active thread closes the view with no new GET, stop or turn", async () => {
    const counts: RequestCounts = { detail: 0, list: 0, stop: 0, turn: 0 };
    trackRequests(page, counts);
    await openHistory(page);
    await threadButton(page, q2).click();
    await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(composer(page)).toBeVisible();
    await expect(messages(page).getByText("Second answer.", { exact: true })).toBeVisible();
    expect(counts.detail).toBe(0);
    expect(counts.stop).toBe(0);
    expect(counts.turn).toBe(0);
  });

  await test.step("selecting another thread returns to that thread's body", async () => {
    await openHistory(page);
    await threadButton(page, q1).click();
    await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(messages(page).getByText(q1, { exact: true })).toBeVisible();
    await expect(messages(page).getByText("First answer.", { exact: true })).toBeVisible();
    await expect(messages(page).getByText("Second answer.")).toHaveCount(0);
  });

  await test.step("a new conversation returns to the empty body", async () => {
    await openHistory(page);
    await newConversation(page).click();
    await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(panel(page).getByText("Ask about your projects, collections, sessions and pins.")).toBeVisible();
    await expect(messages(page)).toHaveCount(0);
  });
});

test("the answer keeps streaming while the history is open, and the list shows loading, empty and error with a working retry", async ({ page }) => {
  configureFakeModel();
  const question = `E2E history streaming ${run} ${test.info().project.name}: a slow answer`;
  const answer = "Streaming line. ".repeat(40); // the fake model splits it in 12 chunks
  fake.enqueue({ kind: "text", streamMs: 150, text: answer });

  await page.goto("/app");
  await openPanel(page);
  // Tracked before the ask, so counts.turn === 1 is the original ask itself,
  // not a race-prone "no more than the ask".
  const counts: RequestCounts = { detail: 0, list: 0, stop: 0, turn: 0 };
  trackRequests(page, counts);
  await ask(page, question);

  await test.step("the stream is in flight, then keeps running while the view is open", async () => {
    await expect(messages(page).getByText(answer.slice(0, 24))).toBeVisible();
    await expect(messages(page).getByText(answer, { exact: true })).toHaveCount(0);

    await openHistory(page);
    await expect(composer(page)).toBeHidden();

    // The whole answer lands in the hidden (still mounted) body before the
    // view closes: the stream continued while the history was open.
    await expect.poll(async () => page.evaluate((full) => {
      const region = document.querySelector('[data-testid="assistant-messages"]');
      return region?.textContent?.includes(full.trim()) ?? false;
    }, answer)).toBe(true);
    expect(counts.stop).toBe(0);
    expect(counts.turn).toBe(1); // only the original ask

    await historyToggle(page).click();
    await expect(messages(page).getByText(answer, { exact: true })).toBeVisible();
  });

  // The list states, through interceptions of the real thread-list route:
  // each step reloads, so the panel fetches the list under its own route.
  const listRoute = /\/api\/assistant\/threads$/;
  await test.step("loading is shown until the real list lands", async () => {
    await page.route(listRoute, async (route) => {
      await sleep(2000);
      const response = await route.fetch();
      await route.fulfill({ response });
    });
    try {
      await page.reload();
      await openPanel(page);
      await openHistory(page);
      await expect(panel(page).getByText("Loading page")).toBeAttached();
      await expect(panel(page).getByText("Loading page")).toHaveCount(0);
    } finally {
      await page.unroute(listRoute);
    }
  });

  await test.step("an empty list shows the empty state", async () => {
    await page.route(listRoute, (route) =>
      route.fulfill({ body: JSON.stringify({ threads: [] }), contentType: "application/json" }));
    try {
      await page.reload();
      await openPanel(page);
      await openHistory(page);
      await expect(panel(page).getByText("No conversations yet.")).toBeVisible();
    } finally {
      await page.unroute(listRoute);
    }
  });

  await test.step("a failed list shows the error and the retry refetches it, never sending a chat", async () => {
    let listCalls = 0;
    const counts: RequestCounts = { detail: 0, list: 0, stop: 0, turn: 0 };
    trackRequests(page, counts);
    // The first attempt fails; the retry goes through to the real list.
    await page.route(listRoute, (route) => {
      listCalls += 1;
      return listCalls === 1
        ? route.fulfill({ body: "synthetic list failure", contentType: "text/plain", status: 500 })
        : route.continue();
    });
    try {
      await page.reload();
      await openPanel(page);
      await openHistory(page);
      await expect(panel(page).getByText("Could not reach Pinar. Check your connection.")).toBeVisible();
      const retry = panel(page).getByRole("button", { name: "Try again" });
      await expect(retry).toBeVisible();
      const callsBefore = listCalls;
      await retry.click();
      // The retry really refetched the list…
      await expect.poll(() => listCalls).toBeGreaterThan(callsBefore);
      // …through the real route: the list is back and the error is gone.
      await expect(threadButton(page, question)).toBeVisible();
      await expect(panel(page).getByText("Could not reach Pinar. Check your connection.")).toHaveCount(0);
      // …without sending a chat.
      expect(counts.turn).toBe(0);
    } finally {
      await page.unroute(listRoute);
    }
  });
});


test("narrow history: Escape dismisses only the delete dialog, then returns without closing the sheet", async ({ page }) => {
  configureFakeModel();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app");
  const question = `E2E history nested Escape ${run}`;
  const answer = `History keyboard answer ${run}`;
  fake.enqueue({ kind: "text", text: answer });
  await openPanel(page);
  await ask(page, question);
  await expect(panel(page).getByText(answer, { exact: true })).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Stop", exact: true })).toBeHidden();
  await openHistory(page);
  await expect(backButton(page)).toBeVisible();
  let deletes = 0;
  page.on("request", request => { if (request.method() === "DELETE" && /\/api\/assistant\/threads\//.test(request.url())) deletes += 1; });
  await threadButton(page, question).locator("..").getByRole("button", { name: "Delete conversation", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(backButton(page)).toBeVisible();
  await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect(composer(page)).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(historyToggle(page)).toHaveAttribute("aria-expanded", "false");
  await expect(historyToggle(page)).toBeFocused();
  await expect(panel(page)).toBeVisible();
  await expect(composer(page)).toBeVisible();
  await expect(panel(page).getByText(answer, { exact: true })).toBeVisible();
  expect(deletes).toBe(0);
});
