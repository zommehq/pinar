import { expect, test, type Page } from "@playwright/test";
import { installWebVoice } from "../helpers/web-voice";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";

// F2 in the browser: the real local server turns the fake model's write
// calls into proposals, and the cards confirm, undo and decline them through
// the real routes. ai.json is written straight into the e2e PINAR_HOME (see
// writeLocalAiSettings for why the AI settings routes are never used).
const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const home = e2eHomeDir();
// The e2e PINAR_HOME persists between runs: names and questions carry a
// per-run token so nothing matches what an earlier run left behind.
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
  if (!(await panel(page).isVisible())) {
    // The persisted sheet may open between the visibility check and click.
    try {
      await toggle(page).click({ timeout: 1_500 });
    } catch (error) {
      if (!(await panel(page).isVisible())) throw error;
    }
  }
  await expect(panel(page)).toBeVisible();
}

async function ask(page: Page, question: string) {
  const composer = panel(page).getByRole("textbox", { name: "Ask the assistant…" });
  await composer.fill(question);
  await composer.press("Enter");
}

// The step card hides an inline proposal card until it is closed.
async function closeStepCard(page: Page) {
  const steps = panel(page).getByTestId("assistant-ask-card");
  await expect(steps).toBeVisible();
  await steps.getByRole("button", { name: "Close questions" }).click();
}

async function openHistory(page: Page) {
  const history = panel(page).getByRole("button", { exact: true, name: "Conversations" });
  if ((await history.getAttribute("aria-expanded")) !== "true") await history.click();
}

function threadButton(page: Page, title: string) {
  return panel(page).getByRole("button", { name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
}

// A proposal card: the container of its translated action text.
function card(page: Page, actionText: string) {
  return panel(page).getByTestId("assistant-proposal").filter({ has: page.getByText(actionText, { exact: true }) });
}

// PIN-99: true when the element carrying `aboveText` (its card, when it is a
// card title) precedes the element carrying `belowText` in document order
// inside the messages region. Null while either element is not there yet.
async function panelOrder(page: Page, aboveText: string, belowText: string): Promise<boolean | null> {
  return page.evaluate((texts: [string, string]) => {
    const region = document.querySelector('[data-testid="assistant-messages"]');
    if (!region) return null;
    const elements = Array.from(region.querySelectorAll<HTMLElement>("*"));
    const aboveNode = elements.find((el) => el.textContent === texts[0]);
    const below = elements.find((el) => el.textContent === texts[1]);
    if (!aboveNode || !below) return null;
    const above = aboveNode.closest("[data-testid='assistant-proposal']") ?? aboveNode;
    return (below.compareDocumentPosition(above) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
  }, [aboveText, belowText]);
}

interface Seed {
  a: { id: string; name: string };
  b: { id: string; name: string };
  session: { id: string; title: string };
}

// A project with collections A and B and one session (one pin) in A,
// created through the routes the workspace and the capture use.
async function seedWorkspace(page: Page, tag: string): Promise<Seed> {
  const label = `${run} ${test.info().project.name} ${tag}`;
  return page.evaluate(async ({ image, label, sessionId }) => {
    const post = async (path: string, body: unknown) => {
      const response = await fetch(path, { body: JSON.stringify(body), headers: { "content-type": "application/json" }, method: "POST" });
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      return response.json();
    };
    const { project } = await post("/api/projects", { name: `Proposals ${label}` });
    const { collection: a } = await post(`/api/projects/${project.id}/collections`, { name: `Alpha ${label}` });
    const { collection: b } = await post(`/api/projects/${project.id}/collections`, { name: `Beta ${label}` });
    const title = `Checkout ${label}`;
    await post("/api/shots", {
      collectionId: a.id,
      id: sessionId,
      image,
      page: { title, url: "https://example.test/checkout" },
      pins: [{ comment: "Button misaligned", kind: "element" }],
    });
    return { a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name }, session: { id: sessionId, title } };
  }, { image: VALID_PNG, label, sessionId: `e2e_prop_${run}_${test.info().project.name}_${tag}` });
}

// The collection the session is in, read through the session route.
function sessionCollection(page: Page, sessionId: string) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
    if (!response.ok) return `status ${response.status}`;
    return ((await response.json()) as { session: { collectionId: string } }).session.collectionId;
  }, sessionId);
}

// The turn's answer is stored when the outcome settles; a new turn on the
// thread before that is refused, so wait for the stored messages.
async function waitForStoredMessages(page: Page, title: string, count: number) {
  await expect.poll(() => page.evaluate(async (threadTitle) => {
    const threads = (await (await fetch("/api/assistant/threads")).json()) as { threads: Array<{ id: string; title: string }> };
    const thread = threads.threads.find((item) => item.title === threadTitle);
    if (!thread) return 0;
    return ((await (await fetch(`/api/assistant/threads/${thread.id}`)).json()) as { messages: unknown[] }).messages.length;
  }, title)).toBe(count);
}

test("a proposed move is confirmed and undone on the card, and the final state survives a reload", async ({ page }) => {
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "move");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "I proposed the move; confirm it on the card." },
  );
  const question = `E2E proposal ${run} ${test.info().project.name}: move the checkout session`;
  const action = `Move the session “${seed.session.title}” to “${seed.b.name}”`;

  await test.step("the turn shows the card with names and Confirm / Decline, and nothing moved", async () => {
    await openPanel(page);
    await ask(page, question);
    await expect(panel(page).getByText("I proposed the move; confirm it on the card.")).toBeVisible();
    await closeStepCard(page);
    const proposal = card(page, action);
    await expect(proposal.getByRole("button", { name: "Confirm" })).toBeVisible();
    await expect(proposal.getByRole("button", { name: "Decline" })).toBeVisible();
    for (const id of [seed.session.id, seed.a.id, seed.b.id]) await expect(proposal).not.toContainText(id);
    expect(await sessionCollection(page, seed.session.id)).toBe(seed.a.id);
    // PIN-99: the card sits above the whole answer, including the text that
    // streamed in after the proposal was ready.
    await expect.poll(() => panelOrder(page, action, "I proposed the move; confirm it on the card.")).toBe(true);
  });

  await test.step("Confirm: Done and Undo, and the session is in B", async () => {
    const proposal = card(page, action);
    await proposal.getByRole("button", { name: "Confirm" }).click();
    await expect(proposal.getByText("Done", { exact: true })).toBeVisible();
    await expect(proposal.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(proposal.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await expect.poll(() => sessionCollection(page, seed.session.id)).toBe(seed.b.id);
  });

  await test.step("Undo: Undone, and the session is back in A", async () => {
    const proposal = card(page, action);
    await proposal.getByRole("button", { name: "Undo" }).click();
    await expect(proposal.getByText("Undone", { exact: true })).toBeVisible();
    await expect(proposal.getByRole("button", { name: "Undo" })).toHaveCount(0);
    await expect.poll(() => sessionCollection(page, seed.session.id)).toBe(seed.a.id);
  });

  await test.step("reload and reopen the conversation: the card keeps its final state, no Confirm", async () => {
    await waitForStoredMessages(page, question, 2);
    await page.reload();
    await openPanel(page);
    await openHistory(page);
    await threadButton(page, question).click();
    // The decided proposal is no longer a step, so its inline card is back.
    const reopened = card(page, action);
    await expect(reopened.getByText("Undone", { exact: true })).toBeVisible();
    await expect(reopened.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await expect(reopened.getByRole("button", { name: "Undo" })).toHaveCount(0);
  });
});

test("Decline marks the proposal declined and changes nothing", async ({ page }) => {
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "decline");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "Here is a proposal you can decline." },
  );
  await openPanel(page);
  await ask(page, `E2E decline ${run} ${test.info().project.name}: move it`);
  await closeStepCard(page);
  const proposal = card(page, `Move the session “${seed.session.title}” to “${seed.b.name}”`);
  await proposal.getByRole("button", { name: "Decline" }).click();
  await expect(proposal.getByText("Declined", { exact: true })).toBeVisible();
  await expect(proposal.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  expect(await sessionCollection(page, seed.session.id)).toBe(seed.a.id);
});

test("a delete proposal shows the irreversible warning", async ({ page }) => {
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "delete");
  fake.enqueue(
    { args: { sessionId: seed.session.id }, kind: "tool", name: "pinar_delete_session" },
    { kind: "text", text: "Deleting it removes the session and its pin for good; I proposed it." },
  );
  await openPanel(page);
  await ask(page, `E2E delete proposal ${run} ${test.info().project.name}: delete it`);
  await closeStepCard(page);
  const proposal = card(page, `Delete the session “${seed.session.title}” (1 pin)`);
  await expect(proposal.getByText("Can’t be undone", { exact: true })).toBeVisible();
  await expect(proposal.getByRole("button", { name: "Confirm" })).toBeVisible();
  // Not confirmed: the session is still there, where it was.
  expect(await sessionCollection(page, seed.session.id)).toBe(seed.a.id);
});

test("a question with options: clicking one in the step card sends the quoted answer", async ({ page }) => {
  configureFakeModel();
  const askQuestion = `Which collection, ${run}?`;
  const options = ["Alpha", "Beta", "Gamma"];
  fake.enqueue(
    {
      args: { questions: [{ multiSelect: false, options: options.map((label) => ({ label })), question: askQuestion }] },
      kind: "tool",
      name: "pinar_ask",
    },
    { kind: "text", text: "Beta it is." },
  );
  const question = `E2E ask ${run} ${test.info().project.name}: move my sessions`;
  await page.goto("/app");
  await openPanel(page);
  await ask(page, question);

  const steps = panel(page).getByTestId("assistant-ask-card");
  await expect(steps.getByTestId("assistant-ask-header")).toHaveText(`${askQuestion} Choose an option.`);
  for (const option of options) await expect(steps.getByRole("radio", { exact: true, name: option })).toBeVisible();
  expect(fake.requests).toHaveLength(1);

  await waitForStoredMessages(page, question, 2);
  await steps.getByRole("radio", { exact: true, name: "Beta" }).click();
  await expect(panel(page).getByText("Beta it is.")).toBeVisible();
  await expect(steps).toHaveCount(0);

  expect(fake.requests).toHaveLength(2);
  const lastUser = [...(fake.requests[1].messages ?? [])].reverse().find((message) => message.role === "user");
  expect(JSON.stringify(lastUser?.content)).toBe(JSON.stringify(`> ${askQuestion}\nBeta`));
});

test("three questions: a number key, a multi-select with free text and a skip send one answer", async ({ page }) => {
  configureFakeModel();
  const one = `Which collection, ${run}?`;
  const two = `Which extras, ${run}?`;
  const three = `Anything else, ${run}?`;
  fake.enqueue(
    {
      args: {
        questions: [
          { multiSelect: false, options: [{ label: "Alpha" }, { label: "Beta" }], question: one },
          { multiSelect: true, options: [{ label: "Screenshot" }, { label: "Markdown" }], question: two },
          { multiSelect: false, options: [{ label: "Nothing" }, { label: "Later" }], question: three },
        ],
      },
      kind: "tool",
      name: "pinar_ask",
    },
    { kind: "text", text: "All recorded." },
  );
  const question = `E2E three steps ${run} ${test.info().project.name}`;
  await page.goto("/app");
  await openPanel(page);
  await ask(page, question);
  await waitForStoredMessages(page, question, 2);

  const steps = panel(page).getByTestId("assistant-ask-card");
  await expect(steps.getByTestId("assistant-ask-header")).toHaveText(`Step 1 of 3 — ${one} Choose an option.`);
  await steps.getByRole("radio").first().focus();
  await page.keyboard.press("2");
  await expect(steps.getByTestId("assistant-ask-header")).toHaveText(`Step 2 of 3 — ${two} Select as many as you like.`);

  await steps.getByRole("checkbox").first().focus();
  await page.keyboard.press("1");
  await page.keyboard.press("2");
  await steps.getByTestId("assistant-ask-text").fill("and a video");
  await steps.getByTestId("assistant-ask-text").press("Enter");
  await expect(steps.getByTestId("assistant-ask-header")).toHaveText(`Step 3 of 3 — ${three} Choose an option.`);
  await steps.getByTestId("assistant-ask-pill").click();
  await expect(steps).toHaveCount(0);
  await expect(panel(page).getByText("All recorded.")).toBeVisible();

  expect(fake.requests).toHaveLength(2);
  const lastUser = [...(fake.requests[1].messages ?? [])].reverse().find((message) => message.role === "user");
  expect(JSON.stringify(lastUser?.content)).toBe(JSON.stringify(
    `> Step 1 of 3 — ${one}\nBeta\n\n> Step 2 of 3 — ${two}\nScreenshot, Markdown, and a video\n\n> Step 3 of 3 — ${three}\n(skipped)`,
  ));
});

test("a proposal is confirmed from the step card only after Enter, by id", async ({ page }) => {
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "card-confirm");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "Confirm this on the card." },
  );
  const question = `E2E card proposal ${run} ${test.info().project.name}: move it`;
  const action = `Move the session “${seed.session.title}” to “${seed.b.name}”`;
  await openPanel(page);
  await ask(page, question);

  const steps = panel(page).getByTestId("assistant-ask-card");
  await expect(steps.getByTestId("assistant-ask-header")).toHaveText(action);
  await expect(panel(page).getByTestId("assistant-proposal")).toHaveCount(0);
  expect(await sessionCollection(page, seed.session.id)).toBe(seed.a.id);

  // A number key selects but does not write.
  await steps.getByRole("radio").first().focus();
  await page.keyboard.press("1");
  await expect(steps.getByTestId("assistant-ask-pill")).toHaveText("Confirm");
  expect(await sessionCollection(page, seed.session.id)).toBe(seed.a.id);

  const turns: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/assistant/turn") turns.push(req.method());
  });
  await page.keyboard.press("Enter");
  await expect(steps).toHaveCount(0);
  const session = await page.request.get(`/api/sessions/${seed.session.id}`);
  expect(session.ok()).toBe(true);
  expect(turns).toEqual([]);
  await expect(card(page, action).getByText("Done", { exact: true })).toBeVisible();
  await expect.poll(() => sessionCollection(page, seed.session.id)).toBe(seed.b.id);
});

async function storedProposal(page: Page, title: string) {
  await waitForStoredMessages(page, title, 2);
  return page.evaluate(async (threadTitle) => {
    const { threads } = await (await fetch("/api/assistant/threads")).json();
    const thread = threads.find((item: { title: string }) => item.title === threadTitle);
    const response = await fetch(`/api/assistant/threads/${thread.id}`);
    const detail = await response.json();
    return { id: thread.id as string, proposal: detail.proposals[0] as { id: string; status: string; expiresAt: string } };
  }, title);
}

const stepsFor = (page: Page) => panel(page).getByTestId("assistant-ask-card");
const radioFor = (page: Page) => stepsFor(page).getByRole("radio");
function askTool(...questions: Record<string, unknown>[]) {
  return { args: { questions }, kind: "tool", name: "pinar_ask" } as const;
}

for (const action of ["confirm", "reject"] as const) {
  test(`an open proposal reflects a second tab's ${action}`, async ({ context, page }) => {
    configureFakeModel();
    await page.goto("/app");
    const seed = await seedWorkspace(page, action);
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
      { kind: "text", text: "Review move." },
    );
    const title = `Review second tab ${action} ${run}`;
    await openPanel(page);
    await ask(page, title);
    const info = await storedProposal(page, title);
    await expect(stepsFor(page)).toBeVisible();
    expect(info.proposal.status).toBe("proposed");
    await page.reload();
    await openPanel(page);
    await openHistory(page);
    await threadButton(page, title).click();
    await expect(stepsFor(page)).toBeVisible();
    const second = await context.newPage();
    await second.goto("/app");
    await openPanel(second);
    await openHistory(second);
    await threadButton(second, title).click();
    await expect(stepsFor(second)).toBeVisible();
    await radioFor(second).nth(action === "confirm" ? 0 : 1).click();
    const [decision] = await Promise.all([
      second.waitForResponse((res) => res.url().endsWith(`/proposals/${info.proposal.id}/${action}`)),
      stepsFor(second).getByTestId("assistant-ask-pill").click(),
    ]);
    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    expect(decision.status()).toBe(200);
    const status = action === "confirm" ? "Done" : "Declined";
    await expect(stepsFor(page).getByRole("status")).toHaveText(status);
    await expect(radioFor(page).first()).toBeDisabled();
    const inline = panel(page).getByTestId("assistant-proposal");
    await expect(inline.getByText(status, { exact: true })).toBeVisible();
    await closeStepCard(page);
    await expect(inline.getByText(status, { exact: true })).toBeVisible();
    await expect(inline.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  });
}

test("a step that observed confirmation reconciles a later Undo", async ({ context, page }) => {
  configureFakeModel();
  await page.clock.install();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "confirm-then-undo");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "Review move." },
  );
  await openPanel(page);
  const title = `Undo after Done ${run}`;
  await ask(page, title);
  const { proposal } = await storedProposal(page, title);
  const url = `/api/assistant/proposals/${proposal.id}`;
  await expect(radioFor(page).first()).toBeEnabled();
  const second = await context.newPage();
  try {
    await second.goto("/app");
    await openPanel(second);
    await openHistory(second);
    await threadButton(second, title).click();
    await radioFor(second).first().click();
    const [confirm] = await Promise.all([
      second.waitForResponse((res) => res.url().endsWith(`${url}/confirm`)),
      stepsFor(second).getByTestId("assistant-ask-pill").click(),
    ]);
    expect(confirm.status()).toBe(200);
    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    const step = stepsFor(page).getByRole("status");
    await expect(step).toHaveText("Done");
    expect(await sessionCollection(page, seed.session.id)).toBe(seed.b.id);
    let readsAfterDone = 0;
    page.on("request", (request) => {
      if (request.method() === "GET" && request.url().endsWith(url)) readsAfterDone++;
    });
    await page.clock.runFor(5_100);
    expect(readsAfterDone).toBe(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("focus"));
    });
    const [undo] = await Promise.all([
      second.waitForResponse((res) => res.url().endsWith(`${url}/undo`)),
      panel(second).getByTestId("assistant-proposal").getByRole("button", { name: "Undo" }).click(),
    ]);
    expect(undo.status()).toBe(200);
    expect(await sessionCollection(second, seed.session.id)).toBe(seed.a.id);
    const stored = await second.request.get(url);
    expect((await stored.json()).proposal.status).toBe("undone");
    expect(readsAfterDone).toBe(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("focus"));
    });
    await expect(step).toHaveText("Undone");
    expect(readsAfterDone).toBe(1);
    await page.evaluate(() => {
      dispatchEvent(new Event("blur"));
      dispatchEvent(new Event("focus"));
    });
    await page.clock.runFor(5_100);
    expect(readsAfterDone).toBe(1);
    const inline = panel(page).getByTestId("assistant-proposal");
    await closeStepCard(page);
    await expect(inline.getByText("Undone", { exact: true })).toBeVisible();
  } finally {
    await second.close();
  }
});

for (const scenario of ["outstanding", "settled"] as const) {
  test(`a stalled focus read does not block proposal reconciliation: ${scenario}`, async ({ context, page }) => {
    configureFakeModel();
    await page.clock.install();
    await page.goto("/app");
    const seed = await seedWorkspace(page, `stalled-${scenario}`);
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
      { kind: "text", text: "Review move." },
    );
    await openPanel(page);
    const title = `Stalled progress read ${scenario} ${run}`;
    await ask(page, title);
    const { proposal } = await storedProposal(page, title);
    const url = `/api/assistant/proposals/${proposal.id}`;
    const step = stepsFor(page);
    await expect(radioFor(page).first()).toBeEnabled();
    const remote = await context.newPage();
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const focus = () => page.evaluate(() => {
      dispatchEvent(new Event("blur"));
      dispatchEvent(new Event("focus"));
    });
    let reads = 0;
    let aborts = 0;
    try {
      if (scenario === "settled") {
        expect((await remote.request.post(url + "/confirm")).status()).toBe(200);
        await focus();
        await expect(step.getByRole("status")).toHaveText("Done");
      }
      await page.route(`**${url}`, async (route) => {
        if (route.request().method() === "GET" && ++reads === 1) await gate;
        await route.continue().catch(() => undefined);
      });
      page.on("requestfailed", (request) => {
        if (request.method() === "GET" && request.url().endsWith(url)) aborts++;
      });
      await focus();
      await expect.poll(() => reads).toBe(1);
      const action = scenario === "outstanding" ? "confirm" : "undo";
      const label = scenario === "outstanding" ? "Done" : "Undone";
      expect((await remote.request.post(`${url}/${action}`)).status()).toBe(200);
      const persisted = (await (await remote.request.get(url)).json()).proposal.status;
      expect(persisted).toBe(scenario === "outstanding" ? "executed" : "undone");
      expect(await sessionCollection(page, seed.session.id)).toBe(scenario === "outstanding" ? seed.b.id : seed.a.id);
      await page.clock.runFor(scenario === "outstanding" ? 16_000 : 5_100);
      if (scenario === "settled") await focus();
      await expect(step.getByRole("status")).toHaveText(label);
      if (scenario === "settled") expect(reads).toBe(2);
      else expect(reads).toBeGreaterThan(1);
      expect(aborts).toBe(1);
    } finally {
      release();
      await page.unrouteAll({ behavior: "wait" });
      await remote.close();
    }
  });
}
for (const scenario of ["a rapid second focus", "an in-flight read crossing Undo expiry"] as const) {
  test(`an open Done step reconciles Undo on ${scenario}`, async ({ context, page }) => {
    configureFakeModel();
    await page.clock.install();
    await page.goto("/app");
    const seed = await seedWorkspace(page, scenario);
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
      { kind: "text", text: "Review move." },
    );
    const title = `Reconcile Undo on ${scenario} ${run}`;
    await openPanel(page);
    await ask(page, title);
    const { proposal } = await storedProposal(page, title);
    const url = `/api/assistant/proposals/${proposal.id}`;
    const status = stepsFor(page).getByRole("status");
    const undo = panel(page).getByRole("button", { name: "Undo", exact: true });
    await expect(radioFor(page).first()).toBeEnabled();
    const remote = await context.newPage();
    const focus = () => page.evaluate(() => {
      dispatchEvent(new Event("blur"));
      dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const hold = Promise.withResolvers<void>();
    const firstRouteFinished = Promise.withResolvers<void>();
    const capturedStatuses: string[] = [];
    let reads = 0;
    let aborts = 0;
    try {
      expect((await remote.request.post(`${url}/confirm`)).status()).toBe(200);
      const executed = (await (await remote.request.get(url)).json()).proposal;
      await focus();
      await expect(status).toHaveText("Done");
      await expect(undo).toBeVisible();
      const crossingExpiry = scenario === "an in-flight read crossing Undo expiry";
      const now = await page.evaluate(() => Date.now());
      const pauseAt = crossingExpiry ? Date.parse(executed.undoExpiresAt) - 1_000 : now + 300;
      expect(pauseAt).toBeGreaterThan(now);
      await page.clock.pauseAt(new Date(pauseAt));
      page.on("requestfailed", (request) => {
        if (request.method() === "GET" && request.url().endsWith(url)) aborts++;
      });
      await page.route(`**${url}`, async (route) => {
        if (route.request().method() !== "GET" || ++reads !== 1) return route.continue();
        try {
          const response = await route.fetch();
          capturedStatuses.push((await response.json()).proposal.status);
          await hold.promise;
          await route.fulfill({ response }).catch(() => undefined);
        } finally {
          firstRouteFinished.resolve();
        }
      });

      if (!crossingExpiry) {
        await focus();
        await expect.poll(() => capturedStatuses).toEqual(["executed"]);
      }
      expect((await remote.request.post(`${url}/undo`)).status()).toBe(200);
      expect((await (await remote.request.get(url)).json()).proposal.status).toBe("undone");
      expect(await sessionCollection(page, seed.session.id)).toBe(seed.a.id);
      await focus();

      if (crossingExpiry) {
        await expect.poll(() => capturedStatuses).toEqual(["undone"]);
        await page.clock.runFor(1_100);
        await expect(undo).toHaveCount(0);
        expect(reads).toBe(1);
        hold.resolve();
      }
      await expect(status).toHaveText("Undone", { timeout: 2_000 });
      hold.resolve();
      await firstRouteFinished.promise;
      if (crossingExpiry) await focus();
      await page.clock.runFor(5_100);
      await expect(status).toHaveText("Undone");
      expect(reads).toBe(crossingExpiry ? 1 : 2);
      expect(aborts).toBe(crossingExpiry ? 0 : 1);
    } finally {
      hold.resolve();
      await page.unrouteAll({ behavior: "wait" });
      await remote.close();
    }
  });
}

test("a Done step stops focus reconciliation when its Undo window expires", async ({ context, page }) => {
  configureFakeModel();
  await page.clock.install();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "undo-expiry");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "Review move." },
  );
  const title = `Review Undo expiry ${run}`;
  await openPanel(page);
  await ask(page, title);
  const { proposal } = await storedProposal(page, title);
  const url = `/api/assistant/proposals/${proposal.id}`;
  const second = await context.newPage();
  try {
    await second.goto("/app");
    await openPanel(second);
    await openHistory(second);
    await threadButton(second, title).click();
    await radioFor(second).first().click();
    const [confirmation] = await Promise.all([
      second.waitForResponse((response) => response.url().endsWith(`${url}/confirm`)),
      stepsFor(second).getByTestId("assistant-ask-pill").click(),
    ]);
    expect(confirmation.status()).toBe(200);
    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    const step = stepsFor(page).getByRole("status");
    const undo = panel(page).getByRole("button", { name: "Undo", exact: true });
    await expect(step).toHaveText("Done");
    await expect(undo).toBeVisible();
    let reads = 0;
    await page.route(`**${url}`, (route) => {
      reads++;
      return route.fulfill({ status: 503 });
    });
    await page.evaluate(() => {
      dispatchEvent(new Event("blur"));
      dispatchEvent(new Event("focus"));
    });
    await expect.poll(() => reads).toBe(1);
    await expect(step).toHaveText("Done");
    // Simulate the other signal for the same return even after the response settled.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.clock.fastForward(11 * 60_000);
    await expect(undo).toHaveCount(0);
    await page.evaluate(() => {
      dispatchEvent(new Event("blur"));
      dispatchEvent(new Event("focus"));
    });
    await page.clock.runFor(5_100);
    expect(reads).toBe(1);
  } finally {
    await second.close();
  }
});

for (const scenario of ["executing", "executing-failed", "undoing", "hidden-confirm", "hidden-reject"] as const) {
  test(`proposal reconciliation: ${scenario} reaches the step and inline`, async ({ context, page }) => {
    configureFakeModel();
    await page.clock.install();
    await page.goto("/app");
    const seed = await seedWorkspace(page, scenario);
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
      { kind: "text", text: "Review move." },
    );
    const title = `Review reconciliation ${scenario} ${run}`;
    await openPanel(page);
    await ask(page, title);
    const { proposal } = await storedProposal(page, title);
    const url = `/api/assistant/proposals/${proposal.id}`;
    await expect(radioFor(page).first()).toBeEnabled();
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const second = await context.newPage();
    try {
      await second.goto("/app");
      await openPanel(second);
      await openHistory(second);
      await threadButton(second, title).click();
      const action = scenario === "hidden-reject" ? "reject" : "confirm";
      await radioFor(second).nth(action === "confirm" ? 0 : 1).click();
      const inProgress = scenario.startsWith("executing") || scenario === "undoing";
      let reads = 0;
      await page.route(`**${url}`, async (route) => {
        reads += 1;
        if (!inProgress || reads !== 1) return route.continue();
        const response = await route.fetch();
        const body = await response.json();
        return route.fulfill({ response, json: { proposal: { ...body.proposal, status: scenario === "undoing" ? "undoing" : "executing" } } });
      });
      const showFirst = () => page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
        dispatchEvent(new Event("focus"));
      });
      if (inProgress) {
        await showFirst();
        await expect(stepsFor(page).getByRole("status")).toHaveText("Running…");
        expect(reads).toBe(1);
      } else {
        await page.clock.setSystemTime(new Date(Date.parse(proposal.expiresAt) - 15_000));
      }

      if (scenario === "executing-failed") {
        // Change only this test's disposable session before the real confirm.
        const removed = await second.evaluate(async (id) =>
          (await fetch(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" })).status, seed.session.id);
        expect(removed).toBe(200);
      }
      const [decision] = await Promise.all([
        second.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith(`${url}/${action}`)),
        stepsFor(second).getByTestId("assistant-ask-pill").click(),
      ]);
      expect(decision.status()).toBe(200);
      if (scenario === "executing-failed") {
        const settled = await second.request.get(url);
        expect((await settled.json()).proposal.status).toBe("failed");
        expect(await sessionCollection(second, seed.session.id)).toBe("status 404");
      } else {
        expect(await sessionCollection(second, seed.session.id)).toBe(action === "confirm" ? seed.b.id : seed.a.id);
      }
      if (scenario === "undoing") {
        const [undo] = await Promise.all([
          second.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith(`${url}/undo`)),
          panel(second).getByTestId("assistant-proposal").getByRole("button", { name: "Undo" }).click(),
        ]);
        expect(undo.status()).toBe(200);
        expect(await sessionCollection(second, seed.session.id)).toBe(seed.a.id);
      }
      if (!inProgress) {
        await page.clock.runFor(30_000);
        expect(reads).toBe(0);
        await showFirst();
        await expect.poll(() => reads, { timeout: 1_500 }).toBe(1);
      } else {
        await page.clock.runFor(5_100);
      }

      const label = scenario === "executing-failed" ? "Something changed since the proposal; ask again"
        : scenario === "undoing" ? "Undone"
        : action === "confirm" ? "Done"
        : "Declined";
      await expect(stepsFor(page).getByRole("status")).toHaveText(label);
      expect(reads).toBe(1 + Number(inProgress));
      await expect(radioFor(page).first()).toBeDisabled();
      const inline = panel(page).getByTestId("assistant-proposal");
      await expect(inline.getByText(label, { exact: true })).toBeVisible();
      await closeStepCard(page);
      await expect(inline.getByText(label, { exact: true })).toBeVisible();
      const settledReads = reads;
      await showFirst();
      await page.clock.runFor(10_000);
      expect(reads).toBe(settledReads);
    } finally {
      await second.close();
    }
  });
}

test("one pending proposal stays within the foreground GET budget and stops while hidden or closed", async ({ page }, testInfo) => {
  const useBrowserClock = testInfo.project.name === "mobile-iphone";
  test.setTimeout(85_000);
  configureFakeModel();
  if (useBrowserClock) await page.clock.install();
  const wait = (ms: number) => useBrowserClock ? page.clock.runFor(ms) : page.waitForTimeout(ms);
  await page.goto("/app");
  const seed = await seedWorkspace(page, "get-budget");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "Review move." },
  );
  const title = `Review GET budget ${run}`;
  await openPanel(page);
  await ask(page, title);
  const { proposal } = await storedProposal(page, title);
  await expect(radioFor(page).first()).toBeEnabled();
  const url = `/api/assistant/proposals/${proposal.id}`;
  let reads = 0;
  page.on("request", (request) => {
    if (request.method() === "GET" && new URL(request.url()).pathname === url) reads += 1;
  });
  await wait(30_000);
  const visible = reads;
  expect(visible).toBeGreaterThan(0);
  expect(visible).toBeLessThanOrEqual(7);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await wait(30_000);
  expect(reads - visible).toBe(0);
  console.log(`proposal GETs / 30s (${useBrowserClock ? "browser clock" : "wall clock"}): visible=${visible} hidden=${reads - visible}`);

  await closeStepCard(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    dispatchEvent(new Event("focus"));
  });
  await wait(5_100);
  expect(reads).toBe(visible);
});

for (const closeWith of ["step-close", "panel-close"] as const) {
  test(`proposal reconciliation aborts a read on ${closeWith}`, async ({ page }) => {
    configureFakeModel();
    await page.clock.install();
    await page.goto("/app");
    const seed = await seedWorkspace(page, closeWith);
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
      { kind: "text", text: "Review move." },
    );
    const title = `Review cleanup ${closeWith} ${run}`;
    await openPanel(page);
    await ask(page, title);
    const { proposal } = await storedProposal(page, title);
    await expect(radioFor(page).first()).toBeEnabled();
    await page.evaluate((url) => {
      const realFetch = window.fetch;
      window.fetch = (input, init) => {
        if (input !== url || init?.signal == null) return realFetch(input, init);
        const count = (event: "requests" | "aborts") => {
          const data = document.documentElement.dataset;
          data[event] = String(Number(data[event] ?? "0") + 1);
        };
        const { signal } = init;
        count("requests");
        return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => {
          count("aborts");
          reject(signal.reason);
        }, { once: true }));
      };
      dispatchEvent(new Event("focus"));
    }, `/api/assistant/proposals/${proposal.id}`);
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-requests", "1");
    if (closeWith === "step-close") await closeStepCard(page);
    else await panel(page).getByRole("button", { name: "Close assistant" }).click();
    await expect(root).toHaveAttribute("data-aborts", "1");
    await expect(stepsFor(page)).toHaveCount(0);
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("focus"));
    });
    await page.clock.runFor(10_000);
    await expect(root).toHaveAttribute("data-requests", "1");
  });
}

test("a mixed sequence keeps its original step number after confirming", async ({ page }) => {
  configureFakeModel();
  await page.goto("/app?lang=pt");
  const seed = await seedWorkspace(page, "mixed");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    askTool({ question: "What do we call this?", options: [{ label: "Alpha" }, { label: "Beta" }] }),
    { kind: "text", text: "Recorded mixed answer." },
  );
  await page.getByRole("button", { exact: true, name: "Assistente" }).click();
  const localizedPanel = page.getByRole("region", { name: "Assistente" });
  const composer = localizedPanel.getByRole("textbox", { name: "Pergunte ao assistente…" });
  const title = `Review mixed numbering ${run}`;
  await composer.fill(title);
  await composer.press("Enter");
  await storedProposal(page, title);

  const steps = localizedPanel.getByTestId("assistant-ask-card");
  const header = steps.getByTestId("assistant-ask-header");
  await expect(header).toContainText("Etapa 1 de 2");
  await steps.getByRole("radio").first().click();
  await steps.getByTestId("assistant-ask-pill").click();
  await expect(header).toContainText("Etapa 2 de 2 — What do we call this?");
  await steps.getByRole("button", { name: "Pergunta anterior" }).click();
  await expect(steps.getByRole("status")).toHaveText("Feito");
  await steps.getByRole("button", { name: "Próxima pergunta" }).click();
  await steps.getByRole("radio").first().click();
  await expect(localizedPanel.getByText("Recorded mixed answer.")).toBeVisible();
  const text = fake.requests.at(-1)?.messages?.findLast((message) => message.role === "user")?.content;
  expect(text).toBe("> Etapa 2 de 2 — What do we call this?\nAlpha");
});


test("Enter activates the focused close button after a multi-selection", async ({ page }) => {
  configureFakeModel();
  fake.enqueue(askTool(
    { question: "Which exports?", multiSelect: true, options: [{ label: "Markdown" }, { label: "Screenshot" }] },
    { question: "Which collection?", options: [{ label: "Alpha" }, { label: "Beta" }] },
  ));
  await page.goto("/app");
  await openPanel(page);
  const title = `Review close keyboard ${run}`;
  await ask(page, title);
  await waitForStoredMessages(page, title, 2);
  const stepper = stepsFor(page);
  await stepper.getByRole("checkbox").first().click();
  const close = stepper.getByRole("button", { name: "Close questions" });
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(stepper).toHaveCount(0);
});

test("a skipped question can be revised with free text and a clicked label replaces earlier free text", async ({ page }) => {
  configureFakeModel();
  fake.enqueue(
    askTool(
      { question: "First question?", options: [{ label: "Alpha" }, { label: "Beta" }] },
      { question: "Second question?", options: [{ label: "Gamma" }, { label: "Delta" }] },
      { question: "Third question?", options: [{ label: "Epsilon" }, { label: "Zeta" }] },
    ),
    { kind: "text", text: "Got it." },
  );
  await page.goto("/app");
  await openPanel(page);
  const title = `Review corrected answers ${run}`;
  await ask(page, title);
  await waitForStoredMessages(page, title, 2);
  const stepper = stepsFor(page);
  await stepper.getByTestId("assistant-ask-pill").click();
  await stepper.getByRole("button", { name: "Previous" }).click();
  await stepper.getByRole("textbox").fill("My own answer");
  await stepper.getByRole("textbox").press("Enter");
  await stepper.getByRole("textbox").fill("An alternative");
  await stepper.getByRole("radio", { name: "Gamma" }).click();
  await stepper.getByRole("radio", { name: "Epsilon" }).click();
  await expect(panel(page).getByText("Got it.")).toBeVisible();
  const text = fake.requests.at(-1)?.messages?.findLast(m => m.role === "user")?.content;
  expect(text).toContain("First question?\nMy own answer");
  expect(text).toContain("Second question?\nGamma");
});

test("a failed proposal action retains retry, can be unselected, and can be skipped", async ({ page }) => {
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "retry");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "Move is pending." },
  );
  const title = `Review retry ${run}`;
  await openPanel(page);
  await ask(page, title);
  const { proposal } = await storedProposal(page, title);
  const path = `**/api/assistant/proposals/${proposal.id}/confirm`;
  let calls = 0;
  let resume!: () => void;
  const held = new Promise<void>((resolve) => { resume = resolve; });
  await page.route(path, async (route) => {
    calls += 1;
    await held;
    await route.fulfill({ json: { code: "assistant_unavailable" }, status: 503 });
  });
  const stepper = stepsFor(page);
  await radioFor(page).first().focus();
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  try {
    await expect(stepper.getByTestId("assistant-ask-pill")).toBeDisabled();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
  } finally {
    resume();
  }
  await expect(stepper.getByRole("alert")).toBeVisible();
  await expect(stepper.getByTestId("assistant-ask-pill")).toBeEnabled();
  await expect(stepper.getByRole("button", { name: "Skip" })).toBeVisible();
  await radioFor(page).first().click();
  await expect(stepper.getByTestId("assistant-ask-pill")).toHaveText("Skip");
  await radioFor(page).first().click();
  await expect(stepper.getByTestId("assistant-ask-pill")).toHaveText("Confirm");
  await stepper.getByRole("button", { name: "Skip" }).click();
  await expect(stepper).toHaveCount(0);
  const stored = await page.request.get(`/api/assistant/proposals/${proposal.id}`);
  expect((await stored.json()).proposal.status).toBe("proposed");
  expect(calls).toBe(1);
});

test("the open step updates when its expiry deadline passes", async ({ page }) => {
  configureFakeModel();
  await page.clock.install();
  await page.goto("/app");
  const seed = await seedWorkspace(page, "expiry");
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionId: seed.session.id }, kind: "tool", name: "pinar_move_session" },
    { kind: "text", text: "This is pending." },
  );
  await openPanel(page);
  const title = `Review expiry ${run}`;
  await ask(page, title);
  const { id, proposal } = await storedProposal(page, title);
  // Give the restored card a short deadline without fast-forwarding unrelated
  // application timers (the server's clock and persisted proposal stay real).
  await page.clock.setSystemTime(new Date(Date.parse(proposal.expiresAt) - 12_000));
  await page.route(`**/api/assistant/proposals/${proposal.id}`, (route) =>
    route.fulfill({ status: 503, json: { code: "assistant_unavailable" } }));
  await page.reload();
  await openPanel(page);
  await openHistory(page);
  await threadButton(page, title).click();
  await expect(radioFor(page).first()).toBeEnabled();
  await expect(stepsFor(page).getByText("Expired; ask again")).toHaveCount(0);
  const remaining = await page.evaluate((at) => Date.parse(at) - Date.now(), proposal.expiresAt);
  expect(remaining).toBeGreaterThan(0);
  await page.clock.runFor(remaining + 100);
  await expect(stepsFor(page).getByText("Expired; ask again")).toBeVisible();
  await expect(radioFor(page).first()).toBeDisabled();
  const thread = await page.request.get(`/api/assistant/threads/${id}`);
  expect((await thread.json()).proposals[0].status).toBe("proposed");
});

test("Escape preserves the open card and assistant panel", async ({ page }) => {
  configureFakeModel();
  fake.enqueue(askTool({ question: "Keep this question open?", options: [{ label: "Yes" }, { label: "Later" }] }));
  await page.goto("/app");
  await openPanel(page);
  const title = `Review Escape ${run}`;
  await ask(page, title);
  await waitForStoredMessages(page, title, 2);
  const option = radioFor(page).first();
  await option.focus();
  await expect(option).toBeFocused();
  await page.keyboard.press("Escape");
  // A sheet can remain visible and focused while its close animation runs.
  await page.waitForTimeout(400);
  await expect(option).toBeFocused();
  await expect(panel(page)).toBeVisible();
});

test("six long options scroll and keep the header and pill in view", async ({ page }) => {
  configureFakeModel();
  const options = Array.from({ length: 6 }, (_, index) => ({
    description: ("This option keeps the annotations together for the team and preserves the context of this review. ").repeat(2).slice(0, 160),
    label: `Option ${index + 1} follows the project conventions for mobile and desktop annotation`,
  }));
  fake.enqueue(askTool({ multiSelect: true, options, question: "Choose the annotation formats you want to preserve for this project and share with the rest of the team?" }));
  await page.goto("/app");
  await openPanel(page);
  const title = `Review full options ${run}`;
  await ask(page, title);
  await waitForStoredMessages(page, title, 2);
  const stepper = stepsFor(page);
  const list = stepper.getByTestId("assistant-ask-step");
  const metrics = await list.evaluate((el) => ({
    height: el.clientHeight,
    scrollHeight: el.scrollHeight,
  }));
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.height);
  const header = stepper.getByTestId("assistant-ask-header");
  const pill = stepper.getByTestId("assistant-ask-pill");
  await expect(header).toBeInViewport({ ratio: 1 });
  await expect(pill).toBeInViewport({ ratio: 1 });
  await list.getByRole("checkbox").last().click();
  await expect(header).toBeInViewport({ ratio: 1 });
  await expect(pill).toBeInViewport({ ratio: 1 });
});

test("card uses the inline response row and default recommendation in both themes", async ({ page }, info) => {
  configureFakeModel();
  await installWebVoice(page);
  await page.goto("/app");
  const seed = await seedWorkspace(page, "visual");
  fake.enqueue(
    { args: { sessionId: seed.session.id }, kind: "tool", name: "pinar_delete_session" },
    askTool(
      { question: "Which collection?", options: [
        { label: "Archive for next month", description: "Keep the review separate from active work." },
        { label: "Current release collection", description: "Keep the annotations visible to the whole project team.", recommended: true },
      ] },
      { multiSelect: true, question: "Which exports?", options: [
        { label: "Screenshots", description: "Include an image of the current viewport." },
        { label: "Markdown", description: "Include the annotations in a text document." },
      ] },
    ),
  );
  await openPanel(page);
  if (info.project.name === "chromium") {
    const handle = page.locator('[data-slot="resizable-handle-assistant"]');
    const box = await handle.boundingBox();
    if (!box) throw new Error("desktop separator missing");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 64 + box.width / 2, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    expect((await panel(page).boundingBox())?.width).toBe(320);
  }
  const title = `Review visuals ${run} ${info.project.name}`;
  await ask(page, title);
  await storedProposal(page, title);
  const card = stepsFor(page);
  const next = card.getByRole("button", { exact: true, name: "Next question" });
  async function capture(state: string) {
    for (const theme of ["light", "dark"]) {
      await page.evaluate((v) => {
        document.documentElement.dataset.theme = v;
        document.documentElement.classList.toggle("dark", v === "dark");
      }, theme);
      const metrics = await card.evaluate((el) => {
        const header = el.querySelector<HTMLElement>('[data-testid="assistant-ask-header"]')!;
        const css = getComputedStyle(header);
        const radios = [...el.querySelectorAll<HTMLElement>('[data-ask-option]')];
        const footer = el.querySelector('[data-testid="assistant-ask-footer"]');
        return {
          width: el.clientWidth,
          scrollWidth: el.scrollWidth,
          headerLines: header.clientHeight / parseFloat(css.lineHeight),
          inlineFooter: Boolean(footer?.querySelector("textarea") && footer.querySelector('[data-testid="assistant-ask-pill"], [data-testid="assistant-ask-send"]')),
          optionOverflow: radios.some((row) => row.scrollWidth > row.clientWidth),
          overflowWrap: css.overflowWrap,
        };
      });
      expect(metrics.inlineFooter).toBe(true);
      expect(metrics.headerLines).toBeLessThanOrEqual(3);
      expect(metrics.scrollWidth).toBe(metrics.width);
      expect(metrics.optionOverflow).toBe(false);
      expect(metrics.overflowWrap).toBe("anywhere");
      await expect(card.getByTestId("assistant-ask-footer").getByRole("button", { name: "Record voice" })).toBeVisible();
      await card.screenshot({
        animations: "disabled",
        caret: "hide",
        path: info.outputPath(`pin116-fix1-${info.project.name}-${state}-${theme}.png`),
      });
    }
  }
  await radioFor(page).first().click();
  await expect(card.getByTestId("assistant-ask-pill")).toHaveClass(/bg-destructive/);
  await capture("destructive");
  await next.click();
  const recommended = radioFor(page).first();
  await expect(recommended).toContainText("Current release collection");
  await expect(recommended).toHaveAttribute("data-highlighted", "true");
  await expect(recommended).toHaveClass(/bg-muted/);
  await capture("single");
  await next.click();
  await card.getByRole("checkbox").first().click();
  await card.getByRole("textbox").fill("and a video");
  await capture("multi");
});

test("a preface and its ask stay in the conversation after closing the step", async ({ page }) => {
  configureFakeModel();
  const preface = "I need one detail.";
  fake.enqueue(askTool({ question: "Which collection?", options: [{ label: "Design" }, { label: "Inbox" }] }));
  // The test model can script text or a tool call per provider response.
  // Add the co-occurring text parts to the real ask stream at the browser boundary.
  await page.route("**/api/assistant/turn", async (route) => {
    const response = await route.fetch();
    const events = await response.text();
    const askEvent = events.match(/^data: .*"type":"data-ask".*$/m)?.[0];
    if (askEvent === undefined) throw new Error("The assistant stream did not emit the ask");
    const id = "preface";
    const textEvents = [
      { id, type: "text-start" },
      { delta: preface, id, type: "text-delta" },
      { id, type: "text-end" },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    await route.fulfill({ body: events.replace(askEvent, textEvents + askEvent), response });
  });
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `Review preface and ask ${run}`);
  await closeStepCard(page);
  await expect(stepsFor(page)).toHaveCount(0);
  await expect(panel(page).getByText(preface, { exact: true })).toBeVisible();
  await expect(panel(page).getByText("Which collection?", { exact: true })).toBeVisible();
});

test("one return reconciles two undone proposals with independently timed responses", async ({ context, page }) => {
  configureFakeModel();
  await page.goto("/app");
  const first = await seedWorkspace(page, "two-undos-a");
  const second = await seedWorkspace(page, "two-undos-b");
  const seeds = [first, second];
  fake.enqueue(
    ...seeds.map((seed) => ({
      args: { collectionId: seed.b.id, sessionId: seed.session.id },
      kind: "tool" as const,
      name: "pinar_move_session",
    })),
    { kind: "text", text: "Review both moves." },
  );
  await openPanel(page);
  const title = `Review two undos ${run}`;
  await ask(page, title);
  const step = stepsFor(page);
  await expect(step.getByTestId("assistant-ask-header")).toContainText("Step 1 of 2");
  const { id } = await storedProposal(page, title);
  const detail = await (await page.request.get(`/api/assistant/threads/${id}`)).json();
  const urls: string[] = detail.proposals.map(({ id }: { id: string }) => `/api/assistant/proposals/${id}`);
  expect(urls).toHaveLength(2);
  const remote = await context.newPage();
  try {
    for (const url of urls) expect((await remote.request.post(url + "/confirm")).status()).toBe(200);
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(step.getByRole("status")).toHaveText("Done");
    await step.getByRole("button", { name: "Next question" }).click();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(step.getByRole("status")).toHaveText("Done", { timeout: 12_000 });
    await step.getByRole("button", { name: "Previous question" }).click();
    for (const url of urls) expect((await remote.request.post(url + "/undo")).status()).toBe(200);
    for (const url of urls) expect((await (await remote.request.get(url)).json()).proposal.status).toBe("undone");
    for (const seed of seeds) expect(await sessionCollection(page, seed.session.id)).toBe(seed.a.id);
    const firstHeader = await step.getByTestId("assistant-ask-header").textContent();
    const current = detail.proposals.find((proposal: { display: { params: Record<string, string> } }) =>
      Object.values(proposal.display.params).some((label) => label.length > 10 && firstHeader?.includes(label)));
    expect(current?.id).toBeDefined();
    const slow = urls.find((url) => !url.endsWith(current.id))!;
    const reads = new Map<string, number>();
    page.on("request", (request) => {
      const url = new URL(request.url()).pathname;
      if (request.method() === "GET" && urls.includes(url)) reads.set(url, (reads.get(url) ?? 0) + 1);
    });
    await page.route(`**${slow}`, async (route) => {
      const response = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.fulfill({ response }).catch(() => undefined);
    });
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("focus"));
    });
    expect(reads.size).toBe(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("focus"));
    });
    await expect(step.getByRole("status")).toHaveText("Undone");
    await step.getByRole("button", { name: "Next question" }).click();
    await expect(step.getByRole("status")).toHaveText("Undone", { timeout: 6_000 });
    for (const url of urls) expect(reads.get(url)).toBe(1);
  } finally {
    await remote.close();
  }
});
