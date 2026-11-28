import { expect, type Page, test } from "@playwright/test";
import { AGENT_SCOPES, CONTENT_READ_SCOPES, CONTENT_WRITE_SCOPES, normalizeAgentScopes } from "../../../apps/server/src/lib/agent-scopes";
import { signInCloudPro } from "../helpers/cloud-signin";

// The once-shown secret lives in this file's DOM: never retain failure
// artifacts (trace/screenshot/video) for it. Global config stays untouched.
test.use({ screenshot: "off", trace: "off", video: "off" });

async function openAgentAccess(page: Page) {
  // The first click right after the page load can land before hydration and
  // be swallowed, so the trigger is clicked until the menu actually opens.
  const trigger = page.locator('[data-sidebar="footer"]')
    .getByRole("button", { exact: true, name: "Account menu" });
  await trigger.waitFor();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) await page.keyboard.press("Escape");
    await trigger.click();
    const opened = await page
      .getByRole("menu")
      .waitFor({ timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    if (opened) break;
  }
  await page.getByRole("menuitem", { exact: true, name: "Settings" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.locator("aside").getByRole("button", { exact: true, name: "API keys" }).click();
  // The dialog header carries the active section as a heading; the in-section
  // eyebrow (SectionHeading) is a styled span, not a heading role.
  await expect(dialog.getByRole("heading", { exact: true, name: "API keys" })).toBeVisible();
  return dialog;
}

// The real create-key request reaches the server, but page.route swaps the
// secret for this synthetic stand-in before the browser sees the response,
// so no failure artifact can retain a real secret. The report must never
// contain a real key.
const SYNTHETIC_SECRET = `pak_${"synthetic-once-only".padEnd(43, "0")}`;

interface ListedAgentKey {
  expiresAt: unknown;
  label: unknown;
  prefix: unknown;
  revokedAt: unknown;
  scopes: unknown;
}

// [partial] Escritos para o contrato de escopos/auditoria; executar após integrar o REST.
const scenarios = [
  { expiration: "date", preset: "Read", scopes: [...CONTENT_READ_SCOPES] },
  { expiration: "none", preset: "Read", scopes: [...CONTENT_READ_SCOPES] },
  { expiration: "date", preset: "Manage content", scopes: normalizeAgentScopes([...CONTENT_READ_SCOPES, ...CONTENT_WRITE_SCOPES]) },
  { expiration: "date", preset: "Full", scopes: AGENT_SCOPES.filter((scope) => scope !== "api_keys:write") },
  { expiration: "date", preset: "Custom", scopes: ["pins:read", "comments:read", "comments:write"] },
];

for (const { expiration, preset, scopes } of scenarios) {
  test(`Chave Pro com preset ${preset} e expiração ${expiration}: criação, segredo único e revogação no histórico`, async ({ page }) => {
    await signInCloudPro(page);
    await page.goto("/app");
    await expect(page).toHaveURL(/\/app$/);

    const label = `E2E ${preset} ${Date.now()}`;
    await page.route("**/api/agent-keys", async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const body: unknown = await response.json().catch(() => null);
      await route.fulfill({
        json: typeof body === "object" && body !== null ? { ...body, key: SYNTHETIC_SECRET } : { key: SYNTHETIC_SECRET },
        response,
      });
    });
    let dialog = await openAgentAccess(page);
    await dialog.getByLabel("Key name", { exact: true }).fill(label);
    const presets = dialog.locator('[data-slot="toggle-group"]');
    await presets.getByRole("button", { exact: true, name: preset }).click();
    if (preset === "Custom") {
      for (const resource of ["Projects", "Collections", "Batches", "Sessions", "Pins", "Comments"]) {
        await dialog.getByRole("checkbox", { exact: true, name: `${resource}: Read` }).uncheck();
      }
      await expect(dialog.getByRole("button", { exact: true, name: "Create key" })).toBeDisabled();
      await dialog.getByRole("checkbox", { exact: true, name: "Pins: Read" }).check();
      await dialog.getByRole("checkbox", { exact: true, name: "Comments: Write" }).check();
      await expect(dialog.getByRole("checkbox", { exact: true, name: "Comments: Read" })).toBeChecked();
      await dialog.getByRole("checkbox", { exact: true, name: "Comments: Read" }).uncheck();
      await expect(dialog.getByRole("checkbox", { exact: true, name: "Comments: Write" })).not.toBeChecked();
      await dialog.getByRole("checkbox", { exact: true, name: "Comments: Write" }).check();
    }
    const date = dialog.getByLabel("Date", { exact: true });
    await expect(date).toHaveAttribute("type", "date");
    const calendar = await page.evaluate(() => {
      const value = (days: number) => {
        const date = new Date();
        date.setDate(date.getDate() + days);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      };
      const futureDate = value(365);
      return { defaultDate: value(30), futureDate, iso: new Date(`${futureDate}T23:59:59.999`).toISOString(), minimum: value(1) };
    });
    await expect(date).toHaveAttribute("min", calendar.minimum);
    await expect(date).toHaveValue(calendar.defaultDate);
    if (expiration === "none") {
      await dialog.getByRole("combobox", { exact: true, name: "Expires" }).click();
      await page.getByRole("option", { exact: true, name: "No expiry" }).click();
      await expect(date).toHaveCount(0);
    } else {
      await date.fill(calendar.futureDate);
    }
    const creation = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/agent-keys");
    await dialog.getByRole("button", { exact: true, name: "Create key" }).click();

    const request = await creation;
    const payload: unknown = request.postDataJSON();
    expect(typeof payload === "object" && payload !== null && "expiresAt" in payload ? payload.expiresAt : undefined)
      .toBe(expiration === "none" ? null : calendar.iso);
    expect(payload).toMatchObject({ name: label, resourceId: null, resourceType: "account", scopes });
    expect(payload).not.toHaveProperty("permission");

    await expect(dialog.getByText("Copy this key now. It will not be shown again.", { exact: true })).toBeVisible();
    // The browser only ever saw the synthetic stand-in, so asserting it here
    // proves no real secret reached the DOM.
    await expect(dialog.locator("code", { hasText: "pak_synthetic-once-only" })).toHaveText(SYNTHETIC_SECRET);
    const shownOnce = await dialog.evaluate((root) => {
      const codes = Array.from(root.querySelectorAll("code")).map((element) => element.textContent ?? "");
      return codes.some((text) => text.length === 47 && text.startsWith("pak_"));
    });
    expect(shownOnce).toBe(true);

    const listed = await page.evaluate(async (expected) => {
      const response = await fetch("/api/agent-keys", { cache: "no-store" });
      const body: unknown = await response.json();
      const keys: ListedAgentKey[] = [];
      if (typeof body === "object" && body !== null && "keys" in body && Array.isArray(body.keys)) {
        for (const key of body.keys) {
          if (typeof key !== "object" || key === null || !("expiresAt" in key) || !("label" in key)
            || !("scopes" in key) || !("prefix" in key) || !("revokedAt" in key)) continue;
          keys.push({ expiresAt: key.expiresAt, label: key.label, scopes: key.scopes, prefix: key.prefix, revokedAt: key.revokedAt });
        }
      }
      const match = keys.find((key) => key.label === expected);
      if (!match) return null;
      return {
        expiresAt: match.expiresAt,
        label: match.label,
        scopes: match.scopes,
        prefixLength: typeof match.prefix === "string" ? match.prefix.length : -1,
        revokedAt: match.revokedAt ?? null,
      };
    }, label);
    expect(listed).toMatchObject({ expiresAt: expiration === "none" ? null : calendar.iso, label, scopes, prefixLength: 16, revokedAt: null });

    await dialog.getByRole("button", { exact: true, name: "Close settings" }).click();
    await expect(dialog).toHaveCount(0);

    dialog = await openAgentAccess(page);
    await expect(dialog.getByText("Copy this key now. It will not be shown again.", { exact: true })).toHaveCount(0);

    const row = dialog.locator("div[aria-busy].rounded-lg.border.bg-card.p-3", { hasText: label });
    await expect(row.getByText(label, { exact: true })).toBeVisible();
    await row.locator("summary").click();
    for (const scope of scopes) await expect(row.getByText(scope, { exact: true })).toBeVisible();
    const history = dialog.getByRole("region", { exact: true, name: "History" });
    const created = history.locator("div.rounded-lg.border.bg-card.p-3", { hasText: label }).filter({ hasText: "Created" });
    await expect(created).toBeVisible();
    if (expiration === "none") await expect(row.getByText("No expiry", { exact: true })).toBeVisible();
    await expect(row.getByText("Expired", { exact: true })).toHaveCount(0);
    await row.getByRole("button", { exact: true, name: "Revoke" }).click();
    await expect(row.getByText("Revoked", { exact: true })).toBeVisible();
    await expect(row.getByRole("button", { exact: true, name: "Revoke" })).toHaveCount(0);
    const revoked = history.locator("div.rounded-lg.border.bg-card.p-3", { hasText: label }).filter({ hasText: "Revoked" });
    await expect(revoked).toBeVisible();
    await expect(created).toBeVisible();
  });
}

test("Escopos de recurso travam em leitura e a delegação só é selecionável em Personalizado", async ({ page }) => {
  await signInCloudPro(page);
  await page.goto("/app");
  const dialog = await openAgentAccess(page);
  const presets = dialog.locator('[data-slot="toggle-group"]');
  await presets.getByRole("button", { exact: true, name: "Custom" }).click();
  const delegation = dialog.getByRole("checkbox", { exact: true, name: "API keys: Write" });
  await delegation.check();
  await expect(dialog.getByRole("checkbox", { exact: true, name: "API keys: Read" })).toBeChecked();
  await expect(dialog.getByText("Allows creating and revoking child keys through MCP. Child keys never receive the api_keys:write scope.", { exact: true })).toBeVisible();
  await presets.getByRole("button", { exact: true, name: "Full" }).click();
  await expect(delegation).toHaveCount(0);
  for (const resource of ["Project", "Collection", "Session", "Batch"]) {
    await dialog.getByRole("combobox", { exact: true, name: "Scope" }).click();
    await page.getByRole("option", { exact: true, name: resource }).click();
    await expect(presets.getByRole("button", { exact: true, name: "Read" })).toHaveAttribute("aria-pressed", "true");
    for (const preset of ["Manage content", "Full", "Custom"]) {
      await expect(presets.getByRole("button", { exact: true, name: preset })).toBeDisabled();
    }
    await expect(dialog.getByRole("checkbox")).toHaveCount(CONTENT_READ_SCOPES.length);
    for (const checkbox of await dialog.getByRole("checkbox").all()) {
      await expect(checkbox).toBeChecked();
      await expect(checkbox).toBeDisabled();
    }
  }
  await dialog.getByRole("combobox", { exact: true, name: "Scope" }).click();
  await page.getByRole("option", { exact: true, name: "Entire account" }).click();
  await expect(presets.getByRole("button", { exact: true, name: "Custom" })).toBeEnabled();
});
