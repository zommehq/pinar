import { expect, test } from "@playwright/test";
import { CloudLocalProEmail, resetCloudLocalProEmailChallenge } from "../helpers/cloud-signin";

test.use({ javaScriptEnabled: false });

test("signs in with native forms and no JavaScript", async ({ page, context }) => {
  await resetCloudLocalProEmailChallenge();
  await page.goto("/sign-in?returnTo=%2Fapp");

  await page.locator('input[name="email"]').fill(CloudLocalProEmail.email);
  await page.locator('form[action="/api/auth/email-codes"] button[type="submit"]').click();

  await expect(page).toHaveURL(/\/sign-in\?.*step=verify/);
  expect(page.url()).not.toContain(encodeURIComponent(CloudLocalProEmail.email));
  await expect(page.locator('input[name="code"]')).toBeVisible();
  const emailCookie = (await context.cookies()).find((cookie) => cookie.name === "pinar_signin_email");
  expect(emailCookie?.httpOnly).toBe(true);
  expect(emailCookie?.secure).toBe(true);

  // The local server has no email transport; use the same persisted challenge as JS sign-in.
  await resetCloudLocalProEmailChallenge();
  const wrongCode = CloudLocalProEmail.code === "000000" ? "111111" : "000000";
  await page.locator('input[name="code"]').fill(wrongCode);
  await page.locator('form[action="/api/auth/email-codes/verify"] button[type="submit"]').click();
  await expect(page).toHaveURL(/error=invalid_code/);
  await expect(page.locator('[role="alert"]')).toBeVisible();
  await expect(page.locator('input[name="code"]')).toBeVisible();

  await page.locator('input[name="code"]').fill(CloudLocalProEmail.code);
  await page.locator('form[action="/api/auth/email-codes/verify"] button[type="submit"]').click();

  await expect(page).toHaveURL(/\/app(?:\?|$)/);
  const cookies = await context.cookies();
  expect(cookies.some((cookie) => cookie.name === "pinar_session")).toBe(true);
  expect(cookies.some((cookie) => cookie.name === "pinar_signin_email")).toBe(false);
});

test("renders verification errors and changes email through a native link", async ({ page }) => {
  await page.goto("/sign-in?step=verify&error=invalid_code&returnTo=%2Fapp");
  await expect(page.locator('input[name="code"]')).toBeVisible();
  await expect(page.locator('[role="alert"]')).toBeVisible();

  await page.locator('form[action="/api/auth/email-codes/verify"] a[href^="/sign-in?"]').click();

  await expect(page.locator('input[name="email"]')).toBeVisible();
  await expect(page.locator('input[name="code"]')).toHaveCount(0);
  await expect(page.locator('[role="alert"]')).toHaveCount(0);

  await page.goto("/sign-in?step=unknown&error=unknown&returnTo=%2Fapp");
  await expect(page.locator('input[name="email"]')).toBeVisible();
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
});
