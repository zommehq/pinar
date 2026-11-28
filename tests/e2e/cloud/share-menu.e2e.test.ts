import { expect, test } from "@playwright/test";
import { signInCloudPro } from "../helpers/cloud-signin";
import { installClipboardHarness, openWorkspaceSidebar, readClipboardHarness } from "../helpers/ui";

const createdAt = "2026-09-25T00:00:00.000Z";
const ownerId = "usr_cloud_local_pro";

// A request held behind a gate only resolves when the test releases it:
// the loading state is observed for exactly as long as the test says so,
// without fixed sleeps.
interface HeldGate {
  promise: Promise<void>;
  release: () => void;
}

function heldGate(): HeldGate {
  let release: () => void = () => undefined;
  return {
    promise: new Promise<void>((resolve) => {
      release = resolve;
    }),
    release: () => release(),
  };
}

test("project Share copies directly and collection access uses the segmented dialog", async ({ page }) => {
  await installClipboardHarness(page);
  const published: Array<{ resourceId: string; resourceType: string }> = [];
  let failShareLoads = false;
  let revoked = 0;
  const tokens: Array<{ resourceId: string; resourceType: string; token: string }> = [];
  // The collaborators fixture starts empty (the approved empty state) and the
  // test supplies two valid records before the final Colaboradores open. The
  // real client validates the answer with parseCollaboratorsResponse, which
  // requires `ok: true` alongside the collaborators array; an answer without
  // it is the error state (the tab would show the load failure with a retry
  // instead of the list).
  let collaboratorRecords: Array<{ email: string; id: string; status: "accepted" | "pending" }> = [];
  await page.route("**/api/project-tree", (route) => route.fulfill({
    json: {
      tree: {
        projects: [{
          collections: [{
            createdAt,
            id: "col_share_menu",
            isProtected: false,
            name: "Review",
            ownerId,
            parentId: null,
            position: 0,
            projectId: "prj_share_menu",
            sessions: [],
            updatedAt: createdAt,
          }],
          createdAt,
          icon: "folder-kanban",
          id: "prj_share_menu",
          isProtected: false,
          name: "Workspace",
          ownerId,
          position: 0,
          updatedAt: createdAt,
        }],
      },
    },
  }));
  await page.route("**/api/batches", (route) => route.fulfill({ json: { batches: [] } }));
  const gates: { collaborators: HeldGate | null; shares: HeldGate | null } = { collaborators: null, shares: null };
  await page.route("**/api/collections/col_share_menu/collaborators", async (route) => {
    const hold = gates.collaborators;
    if (hold) await hold.promise;
    await route.fulfill({ json: { ok: true, collaborators: collaboratorRecords } });
  });
  await page.route("**/api/shares", async (route) => {
    const hold = gates.shares;
    if (hold) await hold.promise;
    if (failShareLoads) {
      return route.fulfill({ json: { error: "unavailable" }, status: 503 });
    }
    return route.fulfill({ json: { tokens } });
  });
  await page.route("**/api/shares/publish", async (route) => {
    const body = route.request().postDataJSON() as { resourceId: string; resourceType: string };
    published.push(body);
    const shareToken = { ...body, token: `token-${body.resourceId}` };
    tokens.push(shareToken);
    await route.fulfill({ json: { shareToken }, status: 201 });
  });
  await page.route("**/api/shares/revoke", async (route) => {
    revoked += 1;
    const body = route.request().postDataJSON() as { resourceId: string; resourceType: string };
    const index = tokens.findIndex((token) => token.resourceId === body.resourceId && token.resourceType === body.resourceType);
    if (index >= 0) tokens.splice(index, 1);
    await route.fulfill({ status: 204 });
  });

  await signInCloudPro(page);
  await page.goto("/app");
  await page.getByRole("button", { name: "Workspace: Project actions" }).click();
  await page.getByRole("menuitem", { name: "Share" }).click();
  // The copy follows the publish round trip, so the clipboard fills async.
  await expect.poll(() => readClipboardHarness(page)).not.toBe("");
  const projectUrl = new URL(await readClipboardHarness(page));
  expect(projectUrl.pathname).toBe("/p/prj_share_menu");
  expect(projectUrl.searchParams.get("token")).toBe("token-prj_share_menu");
  expect(published).toEqual([{ resourceId: "prj_share_menu", resourceType: "project" }]);

  await page.evaluate(() => {
    window.__pinarE2EClipboard = "";
  });
  await page.getByRole("button", { name: "Workspace: Project actions" }).click();
  await page.getByRole("menuitem", { name: "Share" }).click();
  await expect.poll(() => readClipboardHarness(page)).toBe(projectUrl.toString());
  expect(published).toHaveLength(1);

  // Both dialog loads are held behind gates: while the answers are out, each
  // tab shows its loading state under the kit loading contract — a status
  // labelled with the translated loading text, the structural skeleton hidden
  // from the accessibility tree, kit skeletons — and the publishing controls
  // stay out of the Share tab.
  gates.shares = heldGate();
  gates.collaborators = heldGate();
  // Sharing the project dismissed the mobile sidebar at narrow widths; reopen
  // the navigation through the UI before opening the collection menu (a
  // no-op assertion on desktop).
  await openWorkspaceSidebar(page, "Review: Collection actions");
  await page.getByRole("button", { name: "Review: Collection actions" }).click();
  const pendingMenu = page.getByRole("menu").filter({
    has: page.getByRole("menuitem", { name: "Collaborators" }),
  });
  await pendingMenu.getByRole("menuitem", { name: "Share" }).click();
  // The exact accessible name also proves the header X sits outside the
  // DialogTitle: a close control inside the title would pollute this name.
  const pendingDialog = page.getByRole("dialog", { exact: true, name: "Access to Review" });
  const pendingShareTab = pendingDialog.getByRole("tab", { name: "Share" });
  await expect(pendingShareTab).toHaveAttribute("aria-selected", "true");
  await expect(pendingShareTab).toBeFocused();

  // The share answer is still out: the kit loading contract is present (the
  // approved skeleton now carries a heading piece with the label, the input
  // and the two actions) and nothing real or stale can be shown: no fake
  // progress, no publish/revoke/copy control, no input, no empty or
  // published content.
  const shareSkeleton = pendingDialog.getByRole("status", { name: "Loading page" });
  await expect(shareSkeleton).toBeVisible();
  await expect(shareSkeleton.locator('div[aria-hidden="true"]')).toHaveCount(1);
  await expect(shareSkeleton.locator('[data-slot="skeleton"]').first()).toBeVisible();
  await expect(pendingDialog.getByText("Loading page")).toHaveCount(0);
  await expect(pendingDialog.locator(".animate-spin")).toHaveCount(0);
  await expect(pendingDialog.getByRole("button", { name: "Publish link" })).toHaveCount(0);
  await expect(pendingDialog.getByRole("button", { name: "Publish", exact: true })).toHaveCount(0);
  await expect(pendingDialog.getByRole("button", { name: "Revoke" })).toHaveCount(0);
  await expect(pendingDialog.getByRole("button", { name: "Copy link" })).toHaveCount(0);
  await expect(pendingDialog.getByRole("textbox")).toHaveCount(0);
  await expect(pendingDialog.getByText("Not published")).toHaveCount(0);
  await expect(pendingDialog.getByRole("heading", { name: "Share with a link" })).toHaveCount(0);
  await expect(pendingDialog.getByRole("heading", { name: "Viewing link" })).toHaveCount(0);
  await test.info().attach("share-loading-skeleton.png", {
    body: await pendingDialog.screenshot(),
    contentType: "image/png",
  });

  // The share answer lands: the skeleton goes and the approved empty state
  // comes — heading, description and the centered CTA without icon.
  gates.shares.release();
  gates.shares = null;
  await expect(shareSkeleton).toHaveCount(0);
  await expect(pendingDialog.getByRole("heading", { name: "Share with a link" })).toBeVisible();
  await expect(pendingDialog.getByText("Create a link so others can view this collection.")).toBeVisible();
  await expect(pendingDialog.getByRole("button", { name: "Publish link" })).toBeVisible();

  // The collaborators answer is still out: the whole card is the skeleton —
  // the invite form included, so no input or invite control — with the same
  // kit loading contract and no fake users or empty-state text.
  await pendingDialog.getByRole("tab", { name: "Collaborators" }).click();
  const collaboratorsSkeleton = pendingDialog.getByRole("status", { name: "Loading page" });
  await expect(collaboratorsSkeleton).toBeVisible();
  await expect(collaboratorsSkeleton.locator('div[aria-hidden="true"]')).toHaveCount(1);
  await expect(collaboratorsSkeleton.locator('[data-slot="skeleton"]').first()).toBeVisible();
  await expect(pendingDialog.getByRole("textbox", { name: "teammate@example.com" })).toHaveCount(0);
  await expect(pendingDialog.getByRole("button", { name: "Invite" })).toHaveCount(0);
  await expect(pendingDialog.getByText("No collaborators invited yet.")).toHaveCount(0);
  await expect(pendingDialog.getByText("Pending", { exact: true })).toHaveCount(0);
  await expect(pendingDialog.getByText("Accepted", { exact: true })).toHaveCount(0);
  await expect(pendingDialog.locator(".animate-spin")).toHaveCount(0);
  await test.info().attach("collaborators-loading-skeleton.png", {
    body: await pendingDialog.screenshot(),
    contentType: "image/png",
  });

  // Its answer lands too: the skeleton goes, the empty list comes and the
  // real invite form reappears enabled.
  gates.collaborators.release();
  gates.collaborators = null;
  await expect(collaboratorsSkeleton).toHaveCount(0);
  await expect(pendingDialog.getByText("No collaborators invited yet.")).toBeVisible();
  const inviteInput = pendingDialog.getByRole("textbox", { name: "teammate@example.com" });
  await expect(inviteInput).toBeEnabled();
  await test.info().attach("collaborators-empty.png", {
    body: await pendingDialog.screenshot(),
    contentType: "image/png",
  });

  // The header close (the kit composition labelled "Close", outside the
  // DialogTitle) is reached and activated by keyboard alone: walk the
  // dialog's focus order with real Tab presses (bounded loop, no fixed
  // count) until the Close button gains focus, then press Enter. If the X
  // fell out of the keyboard order or lost its close binding, this step
  // fails.
  const closeButton = pendingDialog.getByRole("button", { name: "Close", exact: true });
  await expect(closeButton).toBeVisible();
  let closeFocused = false;
  for (let attempt = 0; attempt < 20 && !closeFocused; attempt += 1) {
    await page.keyboard.press("Tab");
    closeFocused = await closeButton.evaluate((element) => element === document.activeElement);
  }
  expect(closeFocused).toBe(true);
  await test.info().attach("close-keyboard-focus.png", {
    body: await pendingDialog.screenshot(),
    contentType: "image/png",
  });
  await page.keyboard.press("Enter");
  await expect(pendingDialog).toBeHidden();

  failShareLoads = true;
  // The dialog can dismiss the mobile sheet again — reopen the navigation the
  // same way before the next collection menu.
  await openWorkspaceSidebar(page, "Review: Collection actions");
  await page.getByRole("button", { name: "Review: Collection actions" }).click();
  const collectionMenu = page.getByRole("menu").filter({
    has: page.getByRole("menuitem", { name: "Collaborators" }),
  });
  await collectionMenu.getByRole("menuitem", { name: "Share" }).click();
  const dialog = page.getByRole("dialog", { exact: true, name: "Access to Review" });
  const shareTab = dialog.getByRole("tab", { name: "Share" });
  await expect(shareTab).toHaveAttribute("aria-selected", "true");
  await expect(shareTab).toBeFocused();
  // Reopening after the close starts a fresh load: the answer fails, so the
  // tab shows the error card — no stale answer, no stuck skeleton, no
  // publish control.
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t update the share link");
  await expect(dialog.getByRole("status", { name: "Loading page" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Publish link" })).toHaveCount(0);
  failShareLoads = false;
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByRole("heading", { name: "Share with a link" })).toBeVisible();
  await expect(dialog.getByText("Create a link so others can view this collection.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Publish link" })).toBeVisible();
  expect(published).toHaveLength(1);
  expect(new URL(await readClipboardHarness(page)).pathname).toBe("/p/prj_share_menu");

  await dialog.getByRole("button", { name: "Publish link" }).click();
  const linkInput = dialog.getByRole("textbox", { name: "Copy link" });
  const collectionUrl = new URL(await linkInput.inputValue());
  expect(collectionUrl.pathname).toBe("/c/col_share_menu");
  expect(collectionUrl.searchParams.get("token")).toBe("token-col_share_menu");
  // Published: the viewing-link heading with the existing status, input and
  // copy/revoke actions.
  await expect(dialog.getByRole("heading", { name: "Viewing link" })).toBeVisible();
  await expect(dialog.getByText("Published", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect.poll(() => readClipboardHarness(page)).toBe(collectionUrl.toString());
  expect(published).toEqual([
    { resourceId: "prj_share_menu", resourceType: "project" },
    { resourceId: "col_share_menu", resourceType: "collection" },
  ]);

  await dialog.getByRole("button", { name: "Revoke" }).click();
  await expect(dialog.getByRole("heading", { name: "Share with a link" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Publish link" })).toBeVisible();
  await expect(dialog).toBeVisible();
  expect(revoked).toBe(1);
  // The footer Cancel still closes in a later phase (the keyboard close on
  // the X is proved above).
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // The fixture now answers with two valid records (fixture-owned ids); the
  // approved list renders each email with its status badge, the row actions
  // and the invite form stay reachable.
  collaboratorRecords = [
    { email: "maria@example.com", id: "colab_fixture_maria", status: "pending" },
    { email: "joao@example.com", id: "colab_fixture_joao", status: "accepted" },
  ];
  await openWorkspaceSidebar(page, "Review: Collection actions");
  await page.getByRole("button", { name: "Review: Collection actions" }).click();
  await page.getByRole("menuitem", { name: "Collaborators" }).click();
  const listDialog = page.getByRole("dialog", { exact: true, name: "Access to Review" });
  const collaboratorsTab = listDialog.getByRole("tab", { name: "Collaborators" });
  await expect(collaboratorsTab).toHaveAttribute("aria-selected", "true");
  await expect(collaboratorsTab).toBeFocused();
  await expect(listDialog.getByText("maria@example.com")).toBeVisible();
  await expect(listDialog.getByText("joao@example.com")).toBeVisible();
  await expect(listDialog.getByText("Pending", { exact: true })).toBeVisible();
  await expect(listDialog.getByText("Accepted", { exact: true })).toBeVisible();
  await expect(listDialog.getByRole("button", { name: "Revoke access" })).toHaveCount(2);
  await expect(listDialog.getByRole("textbox", { name: "teammate@example.com" })).toBeEnabled();
  await test.info().attach("collaborators-loaded-list.png", {
    body: await listDialog.screenshot(),
    contentType: "image/png",
  });
});
