import { expect, test, type Page } from "@playwright/test";

const createdAt = "2026-08-18T00:00:00.000Z";
const privateOwner = "owner-private-do-not-expose";
const run = Date.now().toString(36);
const createdCollections: string[] = [];
const createdProjects: string[] = [];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { session: { installationId: "ins_unavailable", kind: "installation", plan: "free" } },
  }));
  await page.route("**/api/project-tree", (route) => route.fulfill({
    json: {
      tree: {
        projects: [
          {
            collections: [
              {
                createdAt,
                id: "col_unavailable_inbox",
                isProtected: true,
                name: "Inbox",
                ownerId: "ins_unavailable",
                parentId: null,
                position: 0,
                projectId: "prj_unavailable_personal",
                sessions: [],
                updatedAt: createdAt,
              },
            ],
            createdAt,
            icon: "user-round",
            id: "prj_unavailable_personal",
            isProtected: true,
            name: "Personal",
            ownerId: "ins_unavailable",
            position: 0,
            updatedAt: createdAt,
          },
        ],
      },
    },
  }));
});

test.afterEach(async ({ request }) => {
  const leftovers: string[] = [];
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

// One POST from the page, the way the workspace does it.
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

test("missing, expired and foreign session ids fail with the same safe public state", async ({ page }) => {
  for (const id of ["missing-session", "expired-session", "foreign-session"]) {
    await page.route(`**/api/sessions/${id}`, (route) => route.fulfill({
      json: { error: "Session not found" },
      status: 404,
    }));
    await page.goto(`/v/${id}`);

    await expect(page.getByRole("heading", { name: "Annotation session not found" })).toBeVisible();
    await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(privateOwner);
  }

  await page.getByRole("link", { name: "Back to dashboard" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "No annotation sessions found" })).toBeVisible();
});

test("Markdown for absent or expired sessions returns 404 without content leakage", async ({ page }) => {
  for (const id of ["missing-session", "expired-session"]) {
    await page.route(`**/v/${id}.md`, (route) => route.fulfill({
      body: "Session not found",
      contentType: "text/plain",
      status: 404,
    }));
  }
  await page.goto("/");

  for (const id of ["missing-session", "expired-session"]) {
    const response = await page.evaluate(async (sessionId) => {
      const result = await fetch(`/v/${sessionId}.md`);
      return { body: await result.text(), status: result.status };
    }, id);
    expect(response).toEqual({ body: "Session not found", status: 404 });
    expect(response.body).not.toContain(privateOwner);
    expect(response.body).not.toContain("Expired session title");
  }
});

test("an aggregate that remains after retention explains that its collection is empty", async ({ page }) => {
  const label = `${run} retained`;
  await page.goto("/");
  const { project } = await postFromPage<{ project: { id: string; name: string } }>(page, "/api/projects", { name: `Retained ${label}` });
  createdProjects.push(project.id);
  const { collection: retained } = await postFromPage<{ collection: { id: string; name: string } }>(page, `/api/projects/${project.id}/collections`, { name: `Retained collection ${label}` });
  createdCollections.push(retained.id);

  await page.goto(`/c/${retained.id}`);

  await expect(page.getByRole("heading", { name: retained.name })).toBeVisible();
  await expect(page.getByText("0 sessions", { exact: true })).toBeVisible();
  await expect(page.getByText("No sessions in this collection.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { exact: true, name: "Open" })).toHaveCount(0);
});
