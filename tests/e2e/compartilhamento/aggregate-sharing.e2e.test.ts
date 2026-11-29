import { expect, test, type Page } from "@playwright/test";
import { installClipboardHarness, readClipboardHarness } from "../helpers/ui";

const createdAt = "2026-08-18T00:00:00.000Z";
const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

// Everything the collection test creates in the shared e2e PINAR_HOME,
// deleted in afterEach the way the workspace specs do.
const run = Date.now().toString(36);
const createdSessions: string[] = [];
const createdCollections: string[] = [];
const createdProjects: string[] = [];

function session(id: string, title: string, position: number, pinCount: number) {
  return {
    collectionId: "review-collection",
    createdAt,
    id,
    page: { title, url: `https://example.test/${id}` },
    pins: Array.from({ length: pinCount }, (_, index) => ({
      comment: `${title} comment ${index + 1}`,
      coords: { x: 20 + index, y: 40 + index },
      number: index + 1,
      type: "point",
    })),
    position,
    shotId: id,
    shotUrl: `/shots/${id}.svg`,
  };
}

function collection(id: string, name: string, position: number, sessions: ReturnType<typeof session>[]) {
  return {
    createdAt,
    id,
    isProtected: false,
    name,
    ownerId: "owner-review",
    parentId: null,
    position,
    projectId: "project-review",
    sessions,
    updatedAt: createdAt,
  };
}

async function installSessionRoutes(page: Page, sessions: ReturnType<typeof session>[]) {
  for (const item of sessions) {
    await page.route(`**/api/sessions/${item.id}`, (route) => route.fulfill({ json: { session: item } }));
    await page.route(`**/shots/${item.id}.svg`, (route) => route.fulfill({
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><text x="20" y="40">${item.page.title}</text></svg>`,
      contentType: "image/svg+xml",
    }));
  }
}

// One POST from the page, the way the workspace and the capture send it.
async function postFromPage<T>(page: Page, path: string, body: unknown): Promise<T> {
  return page.evaluate(async ({ body, path }) => {
    const response = await fetch(path, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response.json();
  }, { body, path });
}

test.afterEach(async ({ request }) => {
  const leftovers: string[] = [];
  for (const id of createdSessions.splice(0)) {
    const response = await request.delete(`/api/history/${encodeURIComponent(id)}`);
    if (![200, 404].includes(response.status())) leftovers.push(`session ${id}: answered ${response.status()}`);
  }
  for (const id of createdCollections.splice(0)) {
    const response = await request.delete(`/api/collections/${encodeURIComponent(id)}`);
    if (response.status() !== 200) leftovers.push(`collection ${id}: answered ${response.status()}`);
  }
  for (const id of createdProjects.splice(0)) {
    const response = await request.delete(`/api/projects/${encodeURIComponent(id)}`);
    if (response.status() !== 200) leftovers.push(`project ${id}: answered ${response.status()}`);
  }
  expect(leftovers, "cleanup left these behind").toEqual([]);
});

test("collection aggregate preserves order, navigation, Markdown and live membership", async ({ page }) => {
  await installClipboardHarness(page);
  const label = `${run} aggregate`;
  const prefix = `e2e_aggregate_${run}`;
  await page.goto("/");
  const { project } = await postFromPage<{ project: { id: string; name: string } }>(page, "/api/projects", { name: `Review ${label}` });
  createdProjects.push(project.id);
  const { collection: reviewCollection } = await postFromPage<{ collection: { id: string; name: string } }>(page, `/api/projects/${project.id}/collections`, { name: `Review collection ${label}` });
  createdCollections.push(reviewCollection.id);
  const { collection: archiveCollection } = await postFromPage<{ collection: { id: string; name: string } }>(page, `/api/projects/${project.id}/collections`, { name: `Archive ${label}` });
  createdCollections.push(archiveCollection.id);
  const captures = [
    { id: `${prefix}_capture_first`, title: "First capture" },
    { id: `${prefix}_capture_second`, title: "Second capture" },
    { id: `${prefix}_capture_third`, title: "Third capture" },
  ];
  for (const capture of captures) {
    createdSessions.push(capture.id);
    await postFromPage(page, "/api/shots", {
      collectionId: reviewCollection.id,
      id: capture.id,
      image: VALID_PNG,
      page: { title: capture.title, url: `https://example.test/${capture.id}` },
      pins: [{ comment: `${capture.title} pin`, kind: "element" }],
    });
  }

  await page.goto(`/c/${reviewCollection.id}`);

  await expect(page.getByRole("heading", { name: reviewCollection.name })).toBeVisible();
  await expect(page.getByText("3 sessions", { exact: true })).toBeVisible();
  await expect(page.locator('[data-slot="card-title"]')).toHaveText([
    "First capture",
    "Second capture",
    "Third capture",
  ]);

  await page.getByRole("link", { exact: true, name: "Open" }).nth(1).click();
  // Local mode opens the captured session in the workspace chrome (2545e7a):
  // /v/<id> redirects to /app?session=<id>.
  await expect(page).toHaveURL(new RegExp(`/app\\?session=${captures[1].id}$`));
  await expect(page.getByRole("heading", { name: "Second capture" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: reviewCollection.name })).toBeVisible();

  await page.getByRole("button", { name: "Copy Markdown" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await readClipboardHarness(page);
  expect(copied.indexOf("First capture")).toBeLessThan(copied.indexOf("Second capture"));
  expect(copied.indexOf("Second capture")).toBeLessThan(copied.indexOf("Third capture"));

  // Move the second capture out of the collection through the real move route.
  const moved = await postFromPage<{ ok?: boolean }>(page, `/api/sessions/${encodeURIComponent(captures[1].id)}/move`, { collectionId: archiveCollection.id });
  expect(moved.ok).toBe(true);
  await page.reload();
  await expect(page.getByText("2 sessions", { exact: true })).toBeVisible();
  await expect(page.locator('[data-slot="card-title"]')).toHaveText(["First capture", "Third capture"]);
  await expect(page.getByText("Second capture", { exact: true })).toHaveCount(0);
});

test("project aggregate preserves hierarchy, authentic cards, live links and empty collections", async ({ page }) => {
  await installClipboardHarness(page);
  const first = session("project-first", "Project first", 0, 1);
  const second = session("project-second", "Project second", 1, 2);
  const review = collection("review-collection", "Review", 0, [first, second]);
  const empty = collection("empty-collection", "Empty follow-up", 1, []);
  await installSessionRoutes(page, [first, second]);
  await page.route("**/api/public/projects/project-review", (route) => route.fulfill({
    json: {
      project: {
        collections: [review, empty],
        createdAt,
        icon: "rocket",
        id: "project-review",
        isProtected: false,
        name: "Website review",
        ownerId: "owner-review",
        position: 0,
        updatedAt: createdAt,
      },
    },
  }));
  await page.route("**/p/project-review.md", (route) => route.fulfill({
    body: [
      "# Website review",
      "",
      "## Review",
      "https://example.test/c/review-collection",
      "",
      "### Project first",
      "https://example.test/v/project-first",
      "",
      "### Project second",
      "https://example.test/v/project-second",
      "",
      "## Empty follow-up",
      "https://example.test/c/empty-collection",
    ].join("\n"),
    contentType: "text/markdown",
  }));

  await page.goto("/p/project-review");

  await expect(page.getByRole("heading", { name: "Website review" })).toBeVisible();
  await expect(page.getByText("2 sessions", { exact: true })).toBeVisible();
  await expect(page.locator("main h2")).toHaveText(["Review", "Empty follow-up"]);
  await expect(page.locator('[data-slot="card-title"]')).toHaveText(["Project first", "Project second"]);
  await expect(page.getByText("https://example.test/project-first", { exact: true })).toBeVisible();
  await expect(page.getByText("1 pin", { exact: true })).toBeVisible();
  await expect(page.getByText("2 pins", { exact: true })).toBeVisible();
  await expect(page.getByText("No sessions in this collection.", { exact: true })).toBeVisible();

  await page.getByRole("link", { exact: true, name: "Open" }).nth(1).click();
  // Local mode opens the captured session in the workspace chrome (2545e7a):
  // /v/<id> redirects to /app?session=<id>.
  await expect(page).toHaveURL(/\/app\?session=project-second$/);
  await expect(page.getByRole("heading", { name: "Project second" })).toBeVisible();
  await page.goBack();
  await expect(page.locator("main h2")).toHaveText(["Review", "Empty follow-up"]);

  await page.getByRole("button", { name: "Copy Markdown" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await readClipboardHarness(page);
  expect(copied.indexOf("## Review")).toBeLessThan(copied.indexOf("## Empty follow-up"));
  expect(copied.indexOf("Project first")).toBeLessThan(copied.indexOf("Project second"));
  expect(copied).toContain("/v/project-first");
  expect(copied).toContain("/v/project-second");
  expect(copied).not.toContain("Foreign project");
});
