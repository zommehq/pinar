import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";

// PIN-98 batch proposals (move_sessions and delete_collections) driven through
// the real local server: the fake model's batch tool calls become real
// proposals, and the cards confirm, revise, poll and undo them through the
// real routes. ai.json is written straight into the e2e PINAR_HOME, exactly
// like assistant-proposals.e2e.test.ts (see writeLocalAiSettings).
//
// Stable testids follow ui-plan.md (".soho/pin98-implementation-20261108/"):
//   assistant-proposal              the unit card (kept)
//   assistant-batch-proposal        the batch card and the superseded note
//   assistant-batch-review-trigger  the "review selection/pending" button
//   assistant-batch-review          the review dialog
//   assistant-batch-update          the "update proposal" button
//   assistant-batch-progress        the aria-live progress line
//   assistant-batch-result          the result line
// The review dialog closes with Escape (Base UI Dialog behavior); its button
// labels come from the new assistant.batch.* locale keys whose final English
// values are owned by the UI worker, so the locators prefer testid + role.
const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const home = e2eHomeDir();
// The e2e PINAR_HOME persists between runs: names and questions carry a
// per-run token so nothing matches what an earlier run left behind.
const run = Date.now().toString(36);
let fake: FakeModel;

// Fault seam for the partial-result cases (root-provided harness —
// playwright.batch-fault.config.ts + tests/e2e/helpers/assistant-batch-runtime.ts,
// which the tester does not edit; see e2e-plan.md): PINAR_E2E_BATCH_FAULT=refuse
// makes the real runtime (handleAssistantRequest/localAssistantDeps with real
// MCP/history and a per_item transport injected) answer the SECOND item of a
// batch with a caught McpToolError before its write (whole local transaction
// preserved); =drop holds the second call before its write until teardown,
// using real per-item writes for the committed prefix. No
// production knob: this boundary is classified separately from the local
// atomicity, which stays covered by the backend tests.
const batchFault = process.env.PINAR_E2E_BATCH_FAULT;

test.skip(home === null, "the batch suite needs the local e2e server and its PINAR_HOME");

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

function newConversation(page: Page) {
  return panel(page).getByRole("button", { name: "New conversation" });
}

// A batch proposal card: the container of its title text.
function batchCard(page: Page, title: RegExp) {
  return panel(page).getByTestId("assistant-batch-proposal").filter({ has: page.getByText(title) });
}

// The step card hides inline proposal cards until it is closed.
async function closeStepCard(page: Page) {
  const steps = panel(page).getByTestId("assistant-ask-card");
  await expect(steps).toBeVisible();
  await steps.getByRole("button", { name: "Close questions" }).click();
}

async function closeStepCardIfPresent(page: Page, inline: Locator) {
  const steps = panel(page).getByTestId("assistant-ask-card");
  await expect.poll(async () => (await steps.isVisible()) || (await inline.isVisible()), { timeout: 20_000 }).toBe(true);
  if (!(await steps.isVisible())) return;
  await steps.getByRole("button", { name: "Close questions" }).click();
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface MoveSeed {
  a: { id: string; name: string };
  b: { id: string; name: string };
  projectId: string;
  sessions: Array<{ id: string; title: string }>;
}

// A project with collections A and B and `count` sessions in A, created
// through the routes the workspace and the capture use.
async function seedMoveBatch(page: Page, tag: string, count: number, prefix: string): Promise<MoveSeed> {
  const label = `${run} ${test.info().project.name} ${tag}`;
  return page.evaluate(async ({ count, image, label, prefix, run, tag }) => {
    const post = async (path: string, body: unknown) => {
      const response = await fetch(path, { body: JSON.stringify(body), headers: { "content-type": "application/json" }, method: "POST" });
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      return response.json();
    };
    const { project } = await post("/api/projects", { name: `Batch ${label}` });
    const { collection: a } = await post(`/api/projects/${project.id}/collections`, { name: `Source ${label}` });
    const { collection: b } = await post(`/api/projects/${project.id}/collections`, { name: `Target ${label}` });
    const sessions: Array<{ id: string; title: string }> = [];
    for (let i = 1; i <= count; i += 1) {
      const title = `${prefix}${run}-${String(i).padStart(2, "0")}`;
      const id = `e2e_ba_${run}_${tag}_${String(i).padStart(2, "0")}`;
      await post("/api/shots", {
        collectionId: a.id,
        id,
        image,
        page: { title, url: `https://example.test/${id}` },
        pins: [{ comment: `Note ${title}`, kind: "element" }],
      });
      sessions.push({ id, title });
    }
    return { a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name }, projectId: project.id, sessions };
  }, { count, image: VALID_PNG, label, prefix, run, tag });
}

interface DeleteSeed {
  collections: Array<{ id: string; name: string }>;
  projectId: string;
  sessions: Array<{ id: string; title: string }>;
}

// A project with `count` independent sibling collections, one session (one
// pin) each: the delete_collections baseline the contract requires.
async function seedDeleteBatch(page: Page, tag: string, count: number, prefix: string): Promise<DeleteSeed> {
  const label = `${run} ${test.info().project.name} ${tag}`;
  return page.evaluate(async ({ count, image, label, prefix, run, tag }) => {
    const post = async (path: string, body: unknown) => {
      const response = await fetch(path, { body: JSON.stringify(body), headers: { "content-type": "application/json" }, method: "POST" });
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      return response.json();
    };
    const { project } = await post("/api/projects", { name: `Delete ${label}` });
    const collections: Array<{ id: string; name: string }> = [];
    const sessions: Array<{ id: string; title: string }> = [];
    for (let i = 1; i <= count; i += 1) {
      const name = `${prefix}${run}-${String(i).padStart(2, "0")}`;
      const { collection } = await post(`/api/projects/${project.id}/collections`, { name });
      collections.push({ id: collection.id, name: collection.name });
      const title = `Cap ${name}`;
      const id = `e2e_bd_${run}_${tag}_${String(i).padStart(2, "0")}`;
      await post("/api/shots", {
        collectionId: collection.id,
        id,
        image,
        page: { title, url: `https://example.test/${id}` },
        pins: [{ comment: `Pin ${name}`, kind: "element" }],
      });
      sessions.push({ id, title });
    }
    return { collections, projectId: project.id, sessions };
  }, { count, image: VALID_PNG, label, prefix, run, tag });
}

// The collections of a project, read through the route the workspace uses.
function collectionsOf(page: Page, projectId: string) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/projects/${encodeURIComponent(id)}/collections`);
    if (!response.ok) throw new Error(`collections answered ${response.status}`);
    return ((await response.json()) as { collections: Array<{ id: string; isProtected?: boolean; name: string }> }).collections;
  }, projectId);
}

// The protected default Inbox belongs to the personal project, not each
// newly seeded project. Read the same full tree projection as the workspace.
function defaultInbox(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch("/api/project-tree");
    if (!response.ok) throw new Error(`project tree answered ${response.status}`);
    const { tree } = (await response.json()) as { tree: { projects: Array<{
      id: string; isProtected: boolean;
      collections: Array<{ id: string; isProtected: boolean; name: string }>;
    }> } };
    const inboxes = tree.projects.filter((project) => project.isProtected)
      .flatMap((project) => project.collections.filter((collection) => collection.isProtected)
        .map((collection) => ({ id: collection.id, isProtected: collection.isProtected, name: collection.name, projectId: project.id })));
    if (inboxes.length !== 1) throw new Error(`expected one protected default Inbox, got ${inboxes.length}`);
    return inboxes[0]!;
  });
}

function sessionCollection(page: Page, sessionId: string) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
    if (!response.ok) return `status ${response.status}`;
    return ((await response.json()) as { session: { collectionId: string } }).session.collectionId;
  }, sessionId);
}

// How many of the given sessions are in the collection: one evaluate, one
// fetch per id (the per-session route is the public reader).
function sessionsIn(page: Page, ids: string[], collectionId: string) {
  return page.evaluate(async ({ ids, collectionId }) => {
    let inCollection = 0;
    for (const id of ids) {
      const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
      if (!response.ok) continue;
      const { session } = (await response.json()) as { session: { collectionId: string | null } };
      if (session.collectionId === collectionId) inCollection += 1;
    }
    return inCollection;
  }, { collectionId, ids });
}

function sessionPins(page: Page, sessionId: string) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
    if (!response.ok) return null;
    const { session } = (await response.json()) as { session: { pins?: Array<{ comment?: string }> } };
    return session.pins?.map((pin) => pin.comment ?? "") ?? null;
  }, sessionId);
}

// The read-only polling producer of the contract: never executes a write.
type PublicBatch = {
  counts: { failed: number; skipped: number; succeeded: number; unknown: number };
  items: Array<{ itemKey: string; label: string; reason?: string; status: string }>;
  total: number;
};
type PublicProposal = {
  batch?: PublicBatch;
  createdAt: string;
  errorCode: string | null;
  expiresAt: string;
  id: string;
  status: string;
  supersededBy?: string;
  undoExpiresAt: string | null;
};
function proposalOf(page: Page, id: string) {
  return page.evaluate(async (proposalId) => {
    const response = await fetch(`/api/assistant/proposals/${encodeURIComponent(proposalId)}`);
    if (!response.ok) return null;
    return ((await response.json()) as { proposal: PublicProposal }).proposal;
  }, id);
}

// The last proposal of the thread titled `question` (thread detail carries
// the public proposals).
function latestProposal(page: Page, question: string): Promise<PublicProposal | null> {
  return page.evaluate(async (threadTitle) => {
    const threads = (await (await fetch("/api/assistant/threads")).json()) as { threads: Array<{ id: string; title: string }> };
    const thread = threads.threads.find((item) => item.title === threadTitle);
    if (!thread) return null;
    const detail = (await (await fetch(`/api/assistant/threads/${thread.id}`)).json()) as { proposals: PublicProposal[] };
    return detail.proposals.at(-1) ?? null;
  }, question);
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

// PIN-99-style document-order check: the element carrying `aboveText` (its
// card, when it is a card title) precedes the element carrying `belowText`
// inside the messages region. Null while either element is not there yet.
// Both texts are exact textContent matches, as in
// assistant-proposals.e2e.test.ts.
async function panelOrder(page: Page, aboveText: string, belowText: string): Promise<boolean | null> {
  return page.evaluate((texts: [string, string]) => {
    const region = document.querySelector('[data-testid="assistant-messages"]');
    if (!region) return null;
    const elements = Array.from(region.querySelectorAll<HTMLElement>("*"));
    const aboveNode = elements.find((el) => el.textContent === texts[0]);
    const below = elements.find((el) => el.textContent === texts[1]);
    if (!aboveNode || !below) return null;
    const above = aboveNode.closest("[data-testid='assistant-proposal'], [data-testid='assistant-batch-proposal']") ?? aboveNode;
    return (below.compareDocumentPosition(above) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
  }, [aboveText, belowText]);
}

// Like panelOrder, but `belowText` is a substring of a still-streaming text
// bubble (its textContent grows, so it cannot be matched exactly yet).
async function cardAbovePartialText(page: Page, belowSubstring: string): Promise<boolean | null> {
  return page.evaluate((partial) => {
    const region = document.querySelector('[data-testid="assistant-messages"]');
    if (!region) return null;
    const card = region.querySelector('[data-testid="assistant-proposal"], [data-testid="assistant-batch-proposal"]');
    const bubble = Array.from(region.querySelectorAll<HTMLElement>("*")).find((element) =>
      typeof element.textContent === "string"
      && element.textContent.includes(partial)
      && !element.querySelector('[data-testid="assistant-proposal"], [data-testid="assistant-batch-proposal"]'));
    if (!card || !bubble) return null;
    return (bubble.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
  }, belowSubstring);
}

// Counts the read-only GET /api/assistant/proposals/:id requests (the
// progress polling); action sub-paths and the thread detail do not match.
class ProposalPolls {
  private polls: string[] = [];

  constructor(page: Page) {
    page.on("request", (request) => {
      if (request.method() === "GET" && /\/api\/assistant\/proposals\/[^/]+$/.test(request.url())) this.polls.push(request.url());
    });
  }

  get count() {
    return this.polls.length;
  }
}

// Hold only the real POST response; this does not fabricate executing.
async function slowConfirm(page: Page, ms: number) {
  let markDelivered!: () => void;
  const state = {
    deliveredAt: null as number | null,
    delivered: new Promise<void>((resolve) => { markDelivered = resolve; }),
  };
  await page.route("**/api/assistant/proposals/**/confirm", async (route) => {
    const response = await route.fetch();
    await page.waitForTimeout(ms);
    // Set conservatively before fulfill: any pre-delivery UI assertion must
    // finish before we even begin delivering the held response.
    state.deliveredAt = Date.now();
    await route.fulfill({ response });
    markDelivered();
  });
  return state;
}

test("a 50-session move batch reviews down to 48 with a new identity and confirms 48; only 48 move and the result survives a reload", async ({ page }) => {
  test.setTimeout(120_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "move50", 50, "BM");
  const question = `E2E batch move ${run} ${test.info().project.name}: move all fifty sessions to the target`;
  const text = `Fifty sessions are proposed; review and confirm on the card.`;
  // The rendered card title (existing i18n key assistant.proposal.move_sessions).
  const mutationRequests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/assistant\/proposals\/[^/]+\/(confirm|revise)$/.test(request.url())) mutationRequests.push(request.url());
  });
  const title50 = `Move 50 sessions to \u201CTarget ${run} ${test.info().project.name} move50\u201D`;

  await test.step("one card, one confirmation, preview without ids, nothing moved", async () => {
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
      { kind: "text", text },
    );
    await openPanel(page);
    await ask(page, question);
    await expect(panel(page).getByText(text)).toBeVisible();
    await closeStepCard(page);
    expect(await panel(page).getByTestId("assistant-batch-proposal").count()).toBe(1);
    const card = batchCard(page, /Move 50 sessions to/);
    await expect(card.getByRole("button", { name: "Confirm" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Decline" })).toBeVisible();
    // The whole batch is one confirmation.
    expect(await card.getByRole("button", { name: "Confirm" }).count()).toBe(1);
    await expect(card.getByTestId("assistant-batch-review-trigger")).toBeVisible();
    // Ids and item keys never become visible text.
    for (const sample of [0, 25, 49]) expect(await card.textContent()).not.toContain(seed.sessions[sample]!.id);
    // No item moved before the confirmation.
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.a.id)).toBe(50);
    // The card sits above the answer (card-before-text order intact).
    await expect.poll(() => panelOrder(page, title50, text)).toBe(true);
  });

  await test.step("the review: the filter hides items without losing their selection", async () => {
    const card = batchCard(page, /Move 50 sessions to/);
    await card.getByTestId("assistant-batch-review-trigger").click();
    const review = page.getByTestId("assistant-batch-review");
    await expect(review).toBeVisible();
    const boxes = review.getByRole("checkbox");
    await expect(boxes).toHaveCount(50);
    const checked = async () => Promise.all((await boxes.all()).map((box) => box.isChecked()));
    expect((await checked()).filter(Boolean).length).toBe(50);
    const filter = review.getByRole("textbox");
    // A padded suffix matches only 04, not the 40..49 range.
    await filter.fill(`BM${run}-04`);
    await expect(boxes).toHaveCount(1);
    // Uncheck one visible item; the hidden ones keep their state.
    await review.getByRole("checkbox", { name: new RegExp(escapeRegex(`BM${run}-04`)) }).uncheck();
    // The review says how many remain (exact wording is a locale-owned
    // detail; the number must be visible inside the dialog).
    await expect(review.getByText(/\b49\b/)).toBeVisible();
    await filter.fill("");
    await expect(boxes).toHaveCount(50);
    expect((await checked()).filter(Boolean).length).toBe(49);
    await expect(review.getByRole("checkbox", { name: new RegExp(escapeRegex(`BM${run}-04`)) })).not.toBeChecked();
  });

  const firstCard = () => latestProposal(page, question);
  let originalId: string | undefined;

  await test.step("cancel closes the review and changes nothing", async () => {
    const before = await firstCard();
    expect(before?.status).toBe("proposed");
    expect(before?.batch?.total).toBe(50);
    originalId = before?.id;
    const review = page.getByTestId("assistant-batch-review");
    await page.keyboard.press("Escape");
    await expect(review).toHaveCount(0);
    const card = batchCard(page, /Move 50 sessions to/);
    await expect(card.getByRole("button", { name: "Confirm" })).toBeVisible();
    const after = await firstCard();
    expect(after?.id).toBe(before?.id);
    expect(after?.status).toBe("proposed");
    expect(after?.supersededBy).toBeUndefined();
    expect(mutationRequests).toEqual([]);
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.a.id)).toBe(50);
  });

  await test.step("removing two and updating creates a new 48-item plan without moving anything", async () => {
    const card = batchCard(page, /Move 50 sessions to/);
    await card.getByTestId("assistant-batch-review-trigger").click();
    const review = page.getByTestId("assistant-batch-review");
    await expect(review).toBeVisible();
    await review.getByRole("checkbox", { name: new RegExp(escapeRegex(`BM${run}-04`)) }).uncheck();
    await review.getByRole("checkbox", { name: new RegExp(escapeRegex(`BM${run}-14`)) }).uncheck();
    await review.getByTestId("assistant-batch-update").click();
    await expect(page.getByTestId("assistant-batch-review")).toHaveCount(0);
    // The parent is superseded (persisted rejected + supersededBy); the
    // 200 is the NEW child with its own identity and a fresh 10-minute TTL.
    const parent = await proposalOf(page, originalId!);
    expect(parent?.status).toBe("rejected");
    expect(parent?.supersededBy).toBeTruthy();
    expect(parent?.supersededBy).not.toBe(parent?.id);
    const child = await proposalOf(page, parent!.supersededBy!);
    expect(child?.status).toBe("proposed");
    expect(child?.batch?.total).toBe(48);
    expect(child?.batch?.items.map((item) => item.label)).not.toContain(`BM${run}-04`);
    expect(child?.batch?.items.map((item) => item.label)).not.toContain(`BM${run}-14`);
    const ttl = Date.parse(child!.expiresAt) - Date.parse(child!.createdAt);
    expect(ttl).toBeGreaterThan(9 * 60_000);
    expect(ttl).toBeLessThan(11 * 60_000);
    expect(Date.now() - Date.parse(child!.createdAt)).toBeLessThan(60_000);
    // No move ran before the confirmation of the new plan.
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.a.id)).toBe(50);
    // The superseded parent is a short note without a confirmation; the new
    // plan is the visible batch card with its own confirmation.
    const note = panel(page).locator('[data-testid="assistant-batch-proposal"][data-superseded="true"]');
    await expect(note).toHaveCount(1);
    await expect(note.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    expect(await note.getAttribute("data-superseded")).not.toBeNull();
    const childCard = batchCard(page, /Move 48 sessions to/);
    await expect(childCard.getByRole("button", { name: "Confirm" })).toBeVisible();
  });

  await test.step("confirming the 48-item plan moves exactly those 48", async () => {
    const childId = (await proposalOf(page, originalId!))!.supersededBy!;
    const card = batchCard(page, /Move 48 sessions to/);
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect.poll(() => proposalOf(page, childId)).toHaveProperty("status", "executed");
    const proposal = await proposalOf(page, childId);
    expect(proposal?.batch?.counts).toEqual({ succeeded: 48, failed: 0, skipped: 0, unknown: 0 });
    // Full success renders Done; the DTO proves counts and Undo stays.
    await expect(card.getByText("Done", { exact: true })).toBeVisible();
    await expect(card.getByTestId("assistant-batch-result")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Undo" })).toBeVisible();
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.b.id)).toBe(48);
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.a.id)).toBe(2);
    // The two removed items stayed in the source collection.
    expect(await sessionCollection(page, seed.sessions[3]!.id)).toBe(seed.a.id);
    expect(await sessionCollection(page, seed.sessions[13]!.id)).toBe(seed.a.id);
  });

  await test.step("reload and reopen the conversation: the result is kept and still only 48 moved", async () => {
    await waitForStoredMessages(page, question, 2);
    await page.reload();
    await openPanel(page);
    await openHistory(page);
    await threadButton(page, question).click();
    const card = batchCard(page, /Move 48 sessions to/);
    await expect(card.getByText("Done", { exact: true })).toBeVisible();
    await expect(card.getByTestId("assistant-batch-result")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    expect(await batchCard(page, /Move 50 sessions to/).getByRole("button", { name: "Confirm" }).count()).toBe(0);
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.b.id)).toBe(48);
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.a.id)).toBe(2);
  });
});

test("a 9-collection delete batch has one confirmation, warns irreversible, keeps pins in the Inbox, and a reload repeats nothing", async ({ page }) => {
  test.setTimeout(120_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedDeleteBatch(page, "delete9", 9, "DL");
  const inbox = await defaultInbox(page);
  expect(inbox.name).toBe("Inbox");
  expect(inbox.isProtected).toBe(true);
  expect(inbox.projectId).not.toBe(seed.projectId);
  const question = `E2E batch delete ${run} ${test.info().project.name}: delete all nine collections`;
  const text = `Nine collections are proposed; this cannot be undone.`;

  await test.step("one card, one confirmation, the irreversible warning, nothing deleted yet", async () => {
    fake.enqueue(
      { args: { collectionIds: seed.collections.map((collection) => collection.id) }, kind: "tool", name: "pinar_delete_collections" },
      { kind: "text", text },
    );
    await openPanel(page);
    await ask(page, question);
    await expect(panel(page).getByText(text)).toBeVisible();
    await closeStepCard(page);
    expect(await panel(page).getByTestId("assistant-batch-proposal").count()).toBe(1);
    const card = panel(page).getByTestId("assistant-batch-proposal");
    await expect(card.getByRole("button", { name: "Confirm" })).toBeVisible();
    expect(await card.getByRole("button", { name: "Confirm" }).count()).toBe(1);
    await expect(card.getByText("Can’t be undone", { exact: true })).toBeVisible();
    // Ids never become visible text.
    for (const sample of [0, 4, 8]) expect(await card.textContent()).not.toContain(seed.collections[sample]!.id);
    expect((await collectionsOf(page, seed.projectId)).map((collection) => collection.id).sort())
      .toEqual(seed.collections.map((collection) => collection.id).sort());
    for (let index = 0; index < seed.sessions.length; index += 1) {
      expect(await sessionCollection(page, seed.sessions[index]!.id)).toBe(seed.collections[index]!.id);
    }
  });

  await test.step("confirming deletes the nine collections; captures keep their pins in the Inbox", async () => {
    const proposalId = (await latestProposal(page, question))!.id;
    const card = panel(page).getByTestId("assistant-batch-proposal");
    await card.getByRole("button", { name: "Confirm" }).click();
    const inboxId = inbox.id;
    await expect.poll(() => proposalOf(page, proposalId)).toHaveProperty("status", "executed");
    const proposal = await proposalOf(page, proposalId);
    expect(proposal.batch?.counts).toEqual({ succeeded: 9, failed: 0, skipped: 0, unknown: 0 });
    // The seeded project is empty; every capture is in the global Inbox with its pin.
    const remaining = await collectionsOf(page, seed.projectId);
    expect(remaining).toEqual([]);
    expect(await defaultInbox(page)).toEqual(inbox);
    for (const session of seed.sessions) {
      expect(await sessionCollection(page, session.id)).toBe(inboxId);
      expect(await sessionPins(page, session.id)).toContain("Pin " + session.title.slice(4));
    }
    // No undo for collection deletion; full success renders Done.
    await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Undo" })).toHaveCount(0);
    await expect(card.getByText("Done", { exact: true })).toBeVisible();
    await expect(card.getByTestId("assistant-batch-result")).toHaveCount(0);
  });

  await test.step("reload and reopen: the executed state is kept and the deletes are not repeated", async () => {
    await waitForStoredMessages(page, question, 2);
    await page.reload();
    await openPanel(page);
    await openHistory(page);
    await threadButton(page, question).click();
    const card = panel(page).getByTestId("assistant-batch-proposal");
    await expect(card.getByText("Done", { exact: true })).toBeVisible();
    await expect(card.getByTestId("assistant-batch-result")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    const inboxId = inbox.id;
    expect(await defaultInbox(page)).toEqual(inbox);
    expect(await collectionsOf(page, seed.projectId)).toEqual([]);
    for (const session of seed.sessions) expect(await sessionCollection(page, session.id)).toBe(inboxId);
  });
});

test("the batch progress watcher starts at proposed+pending, adopts the settled GET before the held POST answer, and stops after settle", async ({ page }) => {
  test.setTimeout(90_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "progress3", 3, "BP");
  const question = `E2E batch progress ${run} ${test.info().project.name}: move the three sessions`;
  const text = "Three sessions are proposed.";
  const polls = new ProposalPolls(page);
  let held!: Awaited<ReturnType<typeof slowConfirm>>;
  let doneObservedAt = 0;

  await test.step("proposed: one card, confirmation enabled (no polling is required while idle)", async () => {
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
      { kind: "text", text },
    );
    await openPanel(page);
    await ask(page, question);
    await expect(panel(page).getByText(text)).toBeVisible();
    await closeStepCard(page);
    const card = batchCard(page, /Move 3 sessions to/);
    await expect(card.getByRole("button", { name: "Confirm" })).toBeVisible();
    expect((await latestProposal(page, question))?.status).toBe("proposed");
  });

  await test.step("pending: at least one real GET lands before the held POST answer, and the UI adopts the settled GET", async () => {
    // Hold the confirm POST answer for 5 s: the server settles in
    // milliseconds, so anything rendered before the answer arrives can only
    // come from the read-only GET, never from the POST. Holding the POST
    // answer alone does not create a server-side executing state.
    held = await slowConfirm(page, 5_000);
    const before = polls.count;
    const card = batchCard(page, /Move 3 sessions to/);
    await card.getByRole("button", { name: "Confirm" }).click();
    // The card is now proposed+pending: the watcher starts with the click,
    // so at least one real read-only GET must land before the held answer.
    // (Polling an idle proposed card is not required.)
    await expect.poll(() => polls.count, { timeout: 4_000 }).toBeGreaterThanOrEqual(before + 1);
    expect(held.deliveredAt).toBeNull();
    // Full success renders Done. No proposal-GET helper has run yet: the
    // counted GET and this result must come from the production watcher.
    await expect(card.getByText("Done", { exact: true })).toBeVisible({ timeout: 4_000 });
    doneObservedAt = Date.now();
    expect(held.deliveredAt).toBeNull();
    await expect(card.getByTestId("assistant-batch-result")).toHaveCount(0);
    await expect(card.getByTestId("assistant-batch-progress")).toHaveCount(0);
    // The effect is real, and the record is already settled on the server.
    const proposalId = (await latestProposal(page, question))!.id;
    expect((await proposalOf(page, proposalId))?.status).toBe("executed");
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.b.id)).toBe(3);
  });

  await test.step("after the answer arrives, the watcher is stopped", async () => {
    await held.delivered;
    expect(held.deliveredAt).not.toBeNull();
    expect(doneObservedAt).toBeLessThan(held.deliveredAt!);
    const card = batchCard(page, /Move 3 sessions to/);
    await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Undo" })).toBeVisible();
    const proposalId = (await latestProposal(page, question))!.id;
    const proposal = await proposalOf(page, proposalId);
    expect(proposal.batch?.counts).toEqual({ succeeded: 3, failed: 0, skipped: 0, unknown: 0 });
    // Watcher stop: if the first poll already saw the settled state, stopping
    // early is correct — the GET count is frozen past two polling intervals.
    // No ≥2-GETS requirement.
    const seen = polls.count;
    await page.waitForTimeout(4_500);
    expect(polls.count).toBe(seen);
    await page.unroute("**/api/assistant/proposals/**/confirm");
  });
});

test("switching threads while a batch request is in flight keeps the late answer in its own thread", async ({ page }) => {
  test.setTimeout(90_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "threads3", 3, "BT");
  const question = `E2E batch threads ${run} ${test.info().project.name}: move the three sessions`;
  const text = "Three sessions are proposed.";

  await test.step("a late model answer does not leak into the new conversation", async () => {
    fake.enqueue(
      { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
      { delayMs: 8_000, kind: "text", text },
    );
    await openPanel(page);
    await ask(page, question);
    // The proposal persists while the model text is still held; slower
    // engines can finish the text first, in which case the step card is up.
    const inline = batchCard(page, /Move 3 sessions to/).getByRole("button", { name: "Confirm" });
    await expect.poll(
      async () => (await inline.count()) > 0 || (await panel(page).getByTestId("assistant-ask-card").count()) > 0,
      { timeout: 20_000 },
    ).toBe(true);
    const textStillPending = await panel(page).getByText(text).count() === 0;
    await closeStepCardIfPresent(page, inline);
    await expect(inline).toBeVisible();
    const ready = await latestProposal(page, question);
    expect(ready?.status).toBe("proposed");
    if (textStillPending) {
      await expect(panel(page).getByRole("button", { exact: true, name: "Stop" })).toBeVisible();
      await newConversation(page).click();
      await page.waitForTimeout(8_500); // past the held text's release, still in the new generation
    } else {
      // The turn already ended on the slow engine: switch before the action.
      await newConversation(page).click();
      await page.waitForTimeout(500);
    }
    await expect(panel(page).getByTestId("assistant-batch-proposal")).toHaveCount(0);
    if (textStillPending) await expect(panel(page).getByText(text)).toHaveCount(0);
    await waitForStoredMessages(page, question, 2);
    await openHistory(page);
    await threadButton(page, question).click();
    await closeStepCardIfPresent(page, inline);
    await expect(inline).toBeVisible();
    // Canceling pending text preserved this already persisted proposal in its own thread.
    const proposalId = (await latestProposal(page, question))!.id;
    expect(proposalId).toBe(ready!.id);
    await batchCard(page, /Move 3 sessions to/).getByRole("button", { name: "Confirm" }).click();
    await expect.poll(() => proposalOf(page, proposalId)).toHaveProperty("status", "executed");
    const proposal = await proposalOf(page, proposalId);
    expect(proposal.batch?.counts.succeeded).toBe(3);
  });

  await test.step("a late confirm answer does not leak into the new conversation either", async () => {
    const seedTwo = await seedMoveBatch(page, "threads3b", 3, "BT2");
    const questionTwo = `E2E batch threads 2 ${run} ${test.info().project.name}: move these three sessions`;
    fake.enqueue(
      { args: { collectionId: seedTwo.b.id, sessionIds: seedTwo.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
      { kind: "text", text: "Another three, proposed." },
    );
    // A second turn on the same thread: the thread title stays the first
    // question, and its last proposal is the new one.
    await ask(page, questionTwo);
    await expect(panel(page).getByText("Another three, proposed.")).toBeVisible();
    await closeStepCard(page);
    const card = batchCard(page, /Move 3 sessions to/).last();
    const proposalId = (await latestProposal(page, question))!.id;
    await slowConfirm(page, 1_500);
    await card.getByRole("button", { name: "Confirm" }).click();
    await newConversation(page).click();
    // While the confirm answer is late, the new conversation stays clean.
    await page.waitForTimeout(2_000);
    await expect(panel(page).getByTestId("assistant-batch-proposal")).toHaveCount(0);
    // The late answer wrote to its own thread, not to the new one.
    const settled = await proposalOf(page, proposalId);
    expect(settled?.status).toBe("executed");
    expect(await sessionsIn(page, seedTwo.sessions.map((session) => session.id), seedTwo.b.id)).toBe(3);
    await page.unroute("**/api/assistant/proposals/**/confirm");
  });
});

test("a failed revision keeps the selection, stays retryable, and the retry produces the child", async ({ page }) => {
  test.setTimeout(90_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "review9", 9, "BR");
  const question = `E2E batch revise ${run} ${test.info().project.name}: move the nine sessions`;
  const text = "Nine sessions are proposed.";

  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
    { kind: "text", text },
  );
  await openPanel(page);
  await ask(page, question);
  await expect(panel(page).getByText(text)).toBeVisible();
  await closeStepCard(page);
  const card = batchCard(page, /Move 9 sessions to/);
  await card.getByTestId("assistant-batch-review-trigger").click();
  const review = page.getByTestId("assistant-batch-review");
  await expect(review).toBeVisible();
  await review.getByRole("checkbox", { name: new RegExp(escapeRegex(`BR${run}-02`)) }).uncheck();
  const originalId = (await latestProposal(page, question))!.id;

  await test.step("a failed update keeps the selection and the proposal unchanged", async () => {
    const before = await latestProposal(page, question);
    expect(before?.status).toBe("proposed");
    expect(before?.batch?.total).toBe(9);
    expect(before?.supersededBy).toBeUndefined();
    // A network failure of the revise POST (the real endpoint, refused in
    // flight): the client error path, no mocked production function.
    await page.route("**/api/assistant/proposals/**/revise", (route) => route.abort());
    await review.getByTestId("assistant-batch-update").click();
    await page.waitForTimeout(1_000);
    // The dialog stays open with the selection preserved and the update
    // still actionable (retryable).
    await expect(review).toBeVisible();
    const boxes = review.getByRole("checkbox");
    expect((await Promise.all((await boxes.all()).map((box) => box.isChecked()))).filter(Boolean).length).toBe(8);
    const after = await latestProposal(page, question);
    expect(after?.id).toBe(before?.id);
    expect(after?.status).toBe("proposed");
    expect(after?.supersededBy).toBeUndefined();
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.a.id)).toBe(9);
  });

  await test.step("the same update, retried, produces the 8-item child", async () => {
    await page.unroute("**/api/assistant/proposals/**/revise");
    await review.getByTestId("assistant-batch-update").click();
    await expect(page.getByTestId("assistant-batch-review")).toHaveCount(0);
    const parent = await proposalOf(page, originalId!);
    expect(parent?.status).toBe("rejected");
    expect(parent?.supersededBy).toBeTruthy();
    const child = await proposalOf(page, parent!.supersededBy!);
    expect(child?.status).toBe("proposed");
    expect(child?.batch?.total).toBe(8);
    expect(child?.batch?.items.map((item) => item.label)).not.toContain(`BR${run}-02`);
  });
});

test("generation continues below the pending batch card and Stop keeps the proposal confirmable", async ({ page }) => {
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "stop3", 3, "BS");
  const question = `E2E batch stop ${run} ${test.info().project.name}: move the three sessions`;
  const text = `Stop keeps the proposal alive ${run}. The answer streams on below the card while it is still pending, and the confirmation never depends on the model's busyness.`;
  const prefix = text.slice(0, 24);

  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
    { kind: "text", streamMs: 60, text },
  );
  await openPanel(page);
  await ask(page, question);
  const card = batchCard(page, /Move 3 sessions to/);
  await expect(card.getByRole("button", { name: "Confirm" })).toBeVisible();

  await test.step("while the text still streams, the card is above it and Stop is actionable", async () => {
    // The streamed answer is only partial: the prefix is there, the end is
    // not. The card precedes the (still arriving) text.
    await expect(panel(page).getByText(prefix)).toBeVisible();
    await expect(panel(page).getByText(text, { exact: true })).toHaveCount(0);
    await expect.poll(() => cardAbovePartialText(page, prefix)).toBe(true);
    const stop = panel(page).getByRole("button", { name: "Stop" });
    await expect(stop).toBeVisible();
    await expect(stop).toBeEnabled();
  });

  await test.step("Stop interrupts the answer but the proposal stays confirmable", async () => {
    await panel(page).getByRole("button", { name: "Stop" }).click();
    await expect(panel(page).getByText(text, { exact: true })).toHaveCount(0);
    const proposalId = (await latestProposal(page, question))!.id;
    expect((await proposalOf(page, proposalId))?.status).toBe("proposed");
    const confirm = card.getByRole("button", { name: "Confirm" });
    await expect(confirm).toBeVisible();
    await expect(confirm).toBeEnabled();
    // Confirming works while the answer is incomplete: the effect is real.
    await confirm.click();
    await expect.poll(() => proposalOf(page, proposalId)).toHaveProperty("status", "executed");
    const proposal = await proposalOf(page, proposalId);
    expect(proposal.batch?.counts.succeeded).toBe(3);
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.b.id)).toBe(3);
  });
});

test("a superseded open step follows the real retry child from another tab", async ({ context, page }) => {
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "external-revision", 3, "ER");
  const title = `Review external revision ${run}`;
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
    { kind: "text", text: "Three sessions are proposed." },
  );
  await openPanel(page);
  await ask(page, title);
  const steps = panel(page).getByTestId("assistant-ask-card");
  await expect(steps.getByRole("radio").first()).toBeEnabled();
  const parent = await latestProposal(page, title);
  expect(parent?.status).toBe("proposed");

  const second = await context.newPage();
  try {
    await second.goto("/app");
    await openPanel(second);
    await openHistory(second);
    await threadButton(second, title).click();
    await closeStepCard(second);
    await batchCard(second, /Move 3 sessions to/).getByTestId("assistant-batch-review-trigger").click();
    const review = second.getByTestId("assistant-batch-review");
    await review.getByRole("checkbox", { name: new RegExp(escapeRegex(seed.sessions[0]!.title)) }).click();
    const [revised] = await Promise.all([
      second.waitForResponse((res) => res.url().endsWith(`/proposals/${parent!.id}/revise`)),
      review.getByTestId("assistant-batch-update").click(),
    ]);
    expect(revised.status()).toBe(200);
    const revisedParent = await proposalOf(second, parent!.id);
    expect(revisedParent?.status).toBe("rejected");
    expect(revisedParent?.supersededBy).toBeTruthy();

    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(steps.getByRole("status")).toHaveText("Proposal updated");
    const child = steps.getByTestId("assistant-ask-revision");
    await expect(child).toContainText("Move 2 sessions to");
    await expect(steps.getByRole("radio").first()).toBeDisabled();
    await expect(batchCard(page, /Move 2 sessions to/).getByRole("button", { name: "Confirm", exact: true })).toBeEnabled();
  } finally {
    await second.close();
  }
});

test("partial batch step keeps its result when a retry child is created", async ({ page }) => {
  test.skip(batchFault !== "refuse", "needs the refusal fault harness");
  test.setTimeout(90_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "partial-step", 9, "PF");
  const title = `Review partial step ${run}`;
  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
    { args: { questions: [{ question: "Which group next?", options: [{ label: "One" }, { label: "Two" }] }] }, kind: "tool", name: "pinar_ask" },
  );
  await openPanel(page);
  await ask(page, title);
  const stepper = panel(page).getByTestId("assistant-ask-card");
  await expect(stepper.getByTestId("assistant-ask-header")).toContainText("Step 1 of 2");
  const stored = await latestProposal(page, title);
  expect(stored?.status).toBe("proposed");
  await stepper.getByRole("radio").first().click();
  const [post] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === "POST" && res.url().endsWith(`/proposals/${stored!.id}/confirm`)),
    stepper.getByTestId("assistant-ask-pill").click(),
  ]);
  expect(post.status()).toBe(200);
  await expect(stepper.getByTestId("assistant-ask-header")).toContainText("Which group next?");
  const proposal = await proposalOf(page, stored!.id);
  expect(proposal?.status).toBe("executed");
  expect(proposal?.batch?.counts).toMatchObject({ succeeded: 8, failed: 1, skipped: 0, unknown: 0 });
  const inline = batchCard(page, /Move 9 sessions to/);
  const result = "8 succeeded · 1 failed";
  await expect(inline.getByTestId("assistant-batch-result")).toHaveText(result);
  await stepper.getByRole("button", { name: "Previous question", exact: true }).click();
  await expect.soft(stepper.getByTestId("assistant-batch-result")).toHaveText(result);

  await inline.getByTestId("assistant-batch-review-trigger").click();
  await page.getByTestId("assistant-batch-update").click();
  await expect(inline.getByTestId("assistant-batch-review-trigger")).toHaveCount(0);
  const revised = await proposalOf(page, stored!.id);
  expect(revised?.status).toBe("executed");
  expect(revised?.supersededBy).toBeTruthy();
  expect((await proposalOf(page, revised!.supersededBy!))?.status).toBe("proposed");
  await expect(inline.getByTestId("assistant-batch-result")).toHaveText(result);
  await expect(stepper.getByTestId("assistant-batch-result")).toHaveText(result);
  await expect(stepper.getByText("Declined", { exact: true })).toHaveCount(0);
  const revision = stepper.getByTestId("assistant-ask-revision");
  await expect(revision).toContainText("Proposal updated");
  await expect(revision).toContainText("Move 1 session to");
  const retry = batchCard(page, /Move 1 session to/);
  await retry.getByRole("button", { name: "Confirm" }).click();
  await expect(revision.getByText("Done", { exact: true })).toBeVisible();
  await expect(stepper.getByTestId("assistant-batch-result")).toHaveText(result);
});

test("focus follows another tab's retry of an already executed partial batch", async ({ context, page }) => {
  test.skip(batchFault !== "refuse", "needs the refusal fault harness");
  test.setTimeout(90_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "remote-partial-step", 9, "RP");
  const title = `Review remote partial step ${run}`;
  fake.enqueue({
    args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) },
    kind: "tool",
    name: "pinar_move_sessions",
  });
  await openPanel(page);
  await ask(page, title);
  const stepper = panel(page).getByTestId("assistant-ask-card");
  await expect(stepper.getByRole("radio").first()).toBeEnabled();
  const parent = await latestProposal(page, title);
  expect(parent?.status).toBe("proposed");
  const result = "8 succeeded · 1 failed";
  const second = await context.newPage();
  try {
    await second.goto("/app");
    await openPanel(second);
    await openHistory(second);
    await threadButton(second, title).click();
    await closeStepCard(second);
    const inline = batchCard(second, /Move 9 sessions to/);
    await inline.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(inline.getByTestId("assistant-batch-result")).toHaveText(result);
    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(stepper.getByTestId("assistant-batch-result")).toHaveText(result);

    await page.evaluate(() => dispatchEvent(new Event("blur")));
    await inline.getByTestId("assistant-batch-review-trigger").click();
    const [response] = await Promise.all([
      second.waitForResponse((res) => res.url().endsWith(`/proposals/${parent!.id}/revise`)),
      second.getByTestId("assistant-batch-update").click(),
    ]);
    expect(response.status()).toBe(200);
    const revised = await proposalOf(second, parent!.id);
    expect(revised?.status).toBe("executed");
    expect(revised?.supersededBy).toBeTruthy();
    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    const revision = stepper.getByTestId("assistant-ask-revision");
    await expect(revision).toContainText("Move 1 session to");
    await expect(batchCard(page, /Move 1 session to/).getByRole("button", { name: "Confirm", exact: true })).toBeEnabled();
    await expect(stepper.getByTestId("assistant-batch-result")).toHaveText(result);
  } finally {
    await second.close();
  }
});

test("partial: a refused batch item settles as a partial result that can be retried without repeating the committed move", async ({ page }) => {
  test.skip(batchFault !== "refuse", "needs the root-provided fault harness (playwright.batch-fault.config.ts + tests/e2e/helpers/assistant-batch-runtime.ts) with PINAR_E2E_BATCH_FAULT=refuse (real runtime, per_item transport injected; see e2e-plan.md)");
  test.setTimeout(120_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "partial9", 9, "PF");
  const question = `E2E batch partial ${run} ${test.info().project.name}: move the nine sessions`;
  const text = "Nine sessions are proposed.";
  // The injected fault refuses exactly the second item on its first attempt.
  const failed = seed.sessions[1]!;
  const others = seed.sessions.filter((_, index) => index !== 1);

  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
    { kind: "text", text },
  );
  await openPanel(page);
  await ask(page, question);
  await expect(panel(page).getByText(text)).toBeVisible();
  await closeStepCard(page);
  const card = batchCard(page, /Move 9 sessions to/);
  await card.getByRole("button", { name: "Confirm" }).click();
  const proposalId = (await latestProposal(page, question))!.id;

  await test.step("the settled result shows the counts and the reason of the refused item", async () => {
    await expect.poll(() => proposalOf(page, proposalId)).toHaveProperty("status", "executed");
    const proposal = await proposalOf(page, proposalId);
    expect(proposal.batch?.counts).toMatchObject({ succeeded: 8, failed: 1, skipped: 0, unknown: 0 });
    const failedItem = proposal.batch!.items.find((item) => item.label === failed.title);
    expect(failedItem?.status).toBe("failed");
    expect(failedItem?.reason).toBe("refused");
    const result = card.getByTestId("assistant-batch-result");
    await expect(result).toBeVisible();
    await expect(result).toHaveText("8 succeeded · 1 failed");
    await expect(card.getByTestId("assistant-batch-failures").getByText(`${failed.title} — refused`, { exact: true })).toBeVisible();
    // The effect is real and per item: the refused item stayed in A.
    expect(await sessionsIn(page, others.map((session) => session.id), seed.b.id)).toBe(8);
    expect(await sessionCollection(page, failed.id)).toBe(seed.a.id);
    // The partial parent keeps its undo for the committed moves.
    await expect(card.getByRole("button", { name: "Undo" })).toBeVisible();
  });

  await test.step("the review of the partial starts only from the failed item", async () => {
    await card.getByTestId("assistant-batch-review-trigger").click();
    const review = page.getByTestId("assistant-batch-review");
    await expect(review).toBeVisible();
    const boxes = review.getByRole("checkbox");
    await expect(boxes).toHaveCount(1);
    await expect(review.getByRole("checkbox", { name: new RegExp(escapeRegex(failed.title)) })).toBeChecked();
    // Fail the parent refetch before Update, forcing the UI fallback.
    const parentRoute = `**/api/assistant/proposals/${encodeURIComponent(proposalId)}`;
    let parentRefetches = 0;
    await page.route(parentRoute, (route) => {
      parentRefetches += 1;
      return route.fulfill({ body: "broken", status: 500, contentType: "text/plain" });
    });
    await review.getByTestId("assistant-batch-update").click();
    await expect(page.getByTestId("assistant-batch-review")).toHaveCount(0);
    expect(parentRefetches).toBeGreaterThanOrEqual(1);
    await expect(card.getByTestId("assistant-batch-review-trigger")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Undo" })).toBeVisible();
    await page.unroute(parentRoute);
    const child = await latestProposal(page, question);
    expect(child?.id).not.toBe(proposalId);
    const parent = await proposalOf(page, proposalId);
    // The executed parent stays executed (never inferred rejected); the
    // 200 child is the new retry plan.
    expect(parent?.status).toBe("executed");
    expect(parent?.supersededBy).toBe(child!.id);
    expect(parent?.undoExpiresAt).toBeTruthy();
    expect(parent?.batch?.counts).toMatchObject({ succeeded: 8, failed: 1, skipped: 0, unknown: 0 });
    await expect(card.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(card.getByText("Declined", { exact: true })).toHaveCount(0);
    expect(child?.status).toBe("proposed");
    expect(child?.batch?.total).toBe(1);
    expect(child?.batch?.items.map((item) => item.label)).toEqual([failed.title]);
  });

  await test.step("the retry converges: the refused item moves and the parent keeps its undo", async () => {
    const childId = (await latestProposal(page, question))!.id;
    const childCard = batchCard(page, /Move 1 session to/);
    await childCard.getByRole("button", { name: "Confirm" }).click();
    await expect.poll(() => proposalOf(page, childId)).toHaveProperty("status", "executed");
    const child = await proposalOf(page, childId);
    expect(child.batch?.counts).toEqual({ succeeded: 1, failed: 0, skipped: 0, unknown: 0 });
    expect(await sessionCollection(page, failed.id)).toBe(seed.b.id);
    const parent = await proposalOf(page, proposalId);
    expect(parent?.status).toBe("executed");
    await expect(card.getByRole("button", { name: "Undo" })).toBeVisible();
    expect(await sessionsIn(page, seed.sessions.map((session) => session.id), seed.b.id)).toBe(9);
  });
});

test("unknown: a dropped batch reply settles the remainder as unknown without offering retry", async ({ page }) => {
  test.skip(batchFault !== "drop", "needs the root-provided fault harness (playwright.batch-fault.config.ts + tests/e2e/helpers/assistant-batch-runtime.ts) with PINAR_E2E_BATCH_FAULT=drop (real runtime, per_item transport injected; see e2e-plan.md)");
  // The lost transport reply settles only through the lazy stale status
  // (executing for over two minutes), so this case budgets the wait.
  test.setTimeout(240_000);
  configureFakeModel();
  await page.goto("/app");
  const seed = await seedMoveBatch(page, "unknown9", 9, "PK");
  const question = `E2E batch unknown ${run} ${test.info().project.name}: move the nine sessions`;
  const text = "Nine sessions are proposed.";
  // The unavailable executor stalls before the second write. Only the first
  // receipt committed; stale recovery cannot prove outcomes for the rest.
  const committed = seed.sessions[0]!;

  fake.enqueue(
    { args: { collectionId: seed.b.id, sessionIds: seed.sessions.map((session) => session.id) }, kind: "tool", name: "pinar_move_sessions" },
    { kind: "text", text },
  );
  await openPanel(page);
  await ask(page, question);
  await expect(panel(page).getByText(text)).toBeVisible();
  await closeStepCard(page);
  const card = batchCard(page, /Move 9 sessions to/);
  const proposalId = (await latestProposal(page, question))!.id;
  // Do not await the hanging POST reply; the harness releases it at teardown.
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect.poll(async () => {
    const proposal = await proposalOf(page, proposalId);
    return { status: proposal?.status, succeeded: proposal?.batch?.counts.succeeded };
  }).toEqual({ status: "executing", succeeded: 1 });

  await test.step("the settled remainder is unknown, warned, and never offered as a retry", async () => {
    // The lost transport reply settles only through the lazy stale status
    // (an executing step for over two minutes), so the wait is budgeted.
    await expect.poll(async () => (await proposalOf(page, proposalId))?.status, { timeout: 180_000 }).toBe("failed");
    const settled = await proposalOf(page, proposalId);
    expect(settled?.status).toBe("failed");
    expect(settled?.errorCode).toBe("proposal_unknown_outcome");
    expect(settled?.batch?.counts).toEqual({ succeeded: 1, failed: 0, skipped: 0, unknown: 8 });
    for (const item of settled?.batch?.items ?? []) {
      if (item.label !== committed.title) expect(item.status).toBe("unknown");
    }
    // The warning says to check before repeating; no retry is offered for
    // the unknown items, so no review trigger on this card.
    const result = card.getByTestId("assistant-batch-result");
    await expect(result).toBeVisible();
    await expect(result).toHaveText("1 succeeded · 8 unknown");
    await expect(card.getByText("Couldn’t confirm the result; check before trying again", { exact: true })).toBeVisible();
    await expect(card.getByTestId("assistant-batch-review-trigger")).toHaveCount(0);
    // Only the committed move landed; the unknown remainder did not.
    expect(await sessionCollection(page, committed.id)).toBe(seed.b.id);
    expect(await sessionsIn(page, seed.sessions.slice(1).map((session) => session.id), seed.a.id)).toBe(8);
  });
});
