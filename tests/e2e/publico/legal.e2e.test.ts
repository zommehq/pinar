import { expect, test } from "@playwright/test";

// Mutation captured: removing routes/legal/index.tsx turns the address cited by
// the help text back into a 404.
test("the /legal/ address cited by the help text opens the policy pages", async ({ page, request }) => {
  const response = await request.get("/legal", { maxRedirects: 0 });
  expect(response.status()).toBeGreaterThanOrEqual(300);
  expect(response.status()).toBeLessThan(400);
  expect(new URL(response.headers().location ?? "", "http://pinar.test").pathname).toBe("/legal/terms");

  await page.goto("/legal/");
  await expect(page).toHaveURL(/\/legal\/terms$/);
  // The tab count is the shipped document list: LegalDocumentIds in
  // apps/server/src/lib/legal-documents.ts (terms, privacy, acceptable-use,
  // retention, refunds, fair-source, eula, subprocessors). The list cannot be
  // imported here: legal-documents.ts pulls in `EULA.md?raw` (Vite-only),
  // which breaks Playwright's TypeScript loader.
  await expect(page.getByRole("tablist", { name: "Legal documents" }).getByRole("tab")).toHaveCount(8);
});
