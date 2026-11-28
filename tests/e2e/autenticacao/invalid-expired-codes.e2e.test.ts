import { expect, type Page, test } from "@playwright/test";
import { CURRENT_LEGAL_VERSION } from "../../../apps/server/src/lib/legal-documents";

const createdAt = "2026-08-18T00:00:00.000Z";

// The dev server compiles modules on demand, so the SSR HTML can render
// before React attaches its event handlers (a native submit would then reload
// the page). Wait until the email input is hydrated before driving the form.
async function gotoSignInHydrated(page: Page) {
  await page.goto("/sign-in");
  await page.waitForFunction(() => {
    const input = document.querySelector('input[placeholder="you@example.com"]');
    return input !== null && Object.keys(input).some((key) => key.startsWith("__reactProps"));
  }, null, { timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { session: { installationId: "ins_auth_codes", kind: "installation", plan: "free" } },
  }));
  await page.route("**/api/project-tree", (route) => route.fulfill({
    json: {
      tree: {
        projects: [{
          collections: [{
            createdAt,
            id: "col_auth_inbox",
            isProtected: true,
            name: "Inbox",
            ownerId: "ins_auth_codes",
            parentId: null,
            position: 0,
            projectId: "prj_auth_personal",
            sessions: [],
            updatedAt: createdAt,
          }],
          createdAt,
          icon: "user-round",
          id: "prj_auth_personal",
          isProtected: true,
          name: "Personal",
          ownerId: "ins_auth_codes",
          position: 0,
          updatedAt: createdAt,
        }],
      },
    },
  }));
});

// Mutation captured: separating the icon from the title, restoring the
// previous accent color or making it larger than the title breaks this contract.
// The web sign-in is email-only since the extension-code tab was retired;
// the account heading is the only one left to keep this alignment contract.
test("the account sign-in heading keeps its compact icon aligned with the title", async ({ page }) => {
  await page.goto("/sign-in");

  const row = page.getByTestId("account-sign-in-heading");
  const icon = row.locator("svg");
  const title = row.getByRole("heading", { name: "Sign in to your account" });
  await expect(row).toBeVisible();
  await expect(icon).toBeVisible();
  await expect(title).toBeVisible();

  const metrics = await row.evaluate((element) => {
    const iconElement = element.querySelector("svg");
    const titleElement = element.querySelector("h3");
    if (!iconElement || !titleElement) throw new Error("Heading icon or title is missing");
    const iconBox = iconElement.getBoundingClientRect();
    const titleBox = titleElement.getBoundingClientRect();
    return {
      colorMatches: getComputedStyle(iconElement).color === getComputedStyle(titleElement).color,
      iconHeight: iconBox.height,
      sameLine: Math.abs((iconBox.top + iconBox.bottom) / 2 - (titleBox.top + titleBox.bottom) / 2) < 1,
      titleFontSize: Number.parseFloat(getComputedStyle(titleElement).fontSize),
    };
  });

  expect(metrics.colorMatches).toBe(true);
  expect(metrics.sameLine).toBe(true);
  expect(metrics.iconHeight).toBe(metrics.titleFontSize);
});

// The web extension-code sign-in was retired with the email-first accounts:
// the cloud runtime answers 410 on the old endpoints, and the sign-in page
// no longer offers tabs or the 8-character code field.
test("the retired extension-code endpoints answer 410 and the sign-in page is email-only", async ({ page, request }) => {
  const exchange = await request.post("/api/auth/extension-codes/exchange", { data: { code: "ABCD1234" } });
  expect(exchange.status()).toBe(410);
  expect(await exchange.json()).toEqual({ error: "Sign in with an email code" });

  const create = await request.post("/api/auth/extension-codes", { data: {} });
  expect(create.status()).toBe(410);
  expect(await create.json()).toEqual({ error: "Sign in with an email code" });

  await page.goto("/sign-in");
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByPlaceholder("8-character code")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open app" })).toHaveCount(0);
  await expect(page.getByTestId("account-sign-in-heading")).toBeVisible();
});

// The mocks answer like the real verify endpoint: every refusal is 400 with
// the same English error, a wrong code is always invalid_code (whatever the
// challenge state), and only the right code learns that the challenge is
// locked (too_many_attempts) or expired (code_expired). The page maps the
// code to a localized message and never shows the server text.
test("email OTP shows localized invalid, locked, expired and rate-limited messages without enumerating", async ({ page }) => {
  const rightCode = "654321";
  let wrongAttempts = 0;
  await page.route("**/api/auth/email-codes", async (route) => {
    const body: { email: string } = route.request().postDataJSON();
    if (body.email === "rate-limited@example.com") {
      await route.fulfill({ json: { code: "rate_limited", error: "Too many requests" }, status: 429 });
      return;
    }
    wrongAttempts = 0;
    await route.fulfill({ json: { accepted: true, expiresInSeconds: 600 }, status: 202 });
  });
  await page.route("**/api/auth/email-codes/verify", async (route) => {
    const body: { code: string; email: string } = route.request().postDataJSON();
    const refuse = (code: string) => route.fulfill({ json: { code, error: "Invalid or expired code" }, status: 400 });
    if (body.code !== rightCode) {
      wrongAttempts += 1;
      await refuse("invalid_code");
    } else if (body.email === "expired@example.com") {
      await refuse("code_expired");
    } else if (wrongAttempts >= 5) {
      await refuse("too_many_attempts");
    } else {
      await route.fulfill({ json: { ok: true, redirectTo: "/app" } });
    }
  });

  await gotoSignInHydrated(page);

  const alert = page.getByRole("alert");
  const changeEmail = page.getByRole("link", { name: "Use another email" });
  const email = page.getByPlaceholder("you@example.com");
  const otp = page.getByPlaceholder("000000");
  const sendCode = page.getByRole("button", { name: "Send code" });
  const verify = page.getByRole("button", { name: "Verify and enter" });
  const rawServerError = page.getByText("Invalid or expired code", { exact: true });

  // Any address answers the same way: the verify step opens.
  await email.fill("unknown@example.com");
  await sendCode.click();
  await expect(page.getByText("If this email address can receive a code, it is on its way.")).toBeVisible();
  await changeEmail.click();

  // Wrong codes, including one past the lockout, read as invalid; the right
  // code on the locked challenge explains the lockout.
  await email.fill("paid@example.com");
  await sendCode.click();
  for (const code of ["100000", "100001", "100002", "100003", "100004", "999999"]) {
    await otp.fill(code);
    await verify.click();
    await expect(alert).toHaveText("The code is invalid or expired.");
  }
  await otp.fill(rightCode);
  await verify.click();
  await expect(alert).toHaveText("Too many wrong attempts for this code. Request a new code.");
  await expect(rawServerError).toHaveCount(0);

  // A rate-limited request stays on the request step with the localized limit.
  await changeEmail.click();
  await expect(alert).toHaveCount(0);
  await email.fill("rate-limited@example.com");
  await sendCode.click();
  await expect(alert).toHaveText("Too many attempts. Try again in a few minutes.");
  await expect(otp).toHaveCount(0);

  // On an expired challenge a wrong code is still just invalid; the right one
  // says the code expired.
  await email.fill("expired@example.com");
  await sendCode.click();
  await otp.fill("111111");
  await verify.click();
  await expect(alert).toHaveText("The code is invalid or expired.");
  await otp.fill(rightCode);
  await verify.click();
  await expect(alert).toHaveText("The code has expired. Request a new code to continue.");
  await expect(rawServerError).toHaveCount(0);

  // A new code clears the recovery state and signs in.
  await changeEmail.click();
  await expect(alert).toHaveCount(0);
  await email.fill("paid@example.com");
  await sendCode.click();
  await otp.fill(rightCode);
  // The mocked verify sets no session cookie, so the real SSR guard bounces
  // /app back to sign-in; what this proves is that the page follows the
  // `redirectTo` of an accepted code with a navigation to /app.
  const followedRedirect = page.waitForRequest((request) => request.isNavigationRequest()
    && new URL(request.url()).pathname === "/app");
  await verify.click();
  await followedRedirect;
});

// The native form (no JavaScript) gets the same messages: the server redirects
// to /sign-in with the error code, and the page renders its localized text.
test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("renders each verification error from the native form redirect", async ({ page }) => {
    const messages: [error: string, message: string][] = [
      ["invalid_code", "The code is invalid or expired."],
      ["code_expired", "The code has expired. Request a new code to continue."],
      ["too_many_attempts", "Too many wrong attempts for this code. Request a new code."],
      ["rate_limited", "Too many attempts. Try again in a few minutes."],
      ["unavailable", "Sign-in by email isn’t available right now."],
    ];
    for (const [error, message] of messages) {
      await page.goto(`/sign-in?step=verify&error=${error}&returnTo=%2Fapp`);
      await expect(page.locator('input[name="code"]')).toBeVisible();
      await expect(page.getByRole("alert")).toHaveText(message);
    }
  });
});

test("first remote account activation accepts the current policies with OTP verification", async ({ page }) => {
  const verifyBodies: Record<string, unknown>[] = [];
  await page.route("**/api/auth/email-codes", (route) => route.fulfill({ json: { accepted: true, expiresInSeconds: 600 }, status: 202 }));
  await page.route("**/api/auth/email-codes/verify", async (route) => {
    const body: Record<string, unknown> = route.request().postDataJSON();
    verifyBodies.push(body);
    await route.fulfill({ json: { redirectTo: "/pricing?activated=1" } });
  });

  await gotoSignInHydrated(page);
  await page.getByPlaceholder("you@example.com").fill("founder@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByText("By continuing, you accept the")).toBeVisible();
  await expect(page.getByRole("link", { name: "Terms of Service", exact: true }))
    .toHaveAttribute("href", "/legal/terms");
  // The sign-in notice no longer prints the version line.
  await expect(page.getByText(/^Version \d{4}-\d{2}-\d{2}\.$/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Accept and enter" })).toHaveCount(0);
  await page.getByPlaceholder("000000").fill("654321");
  await page.getByRole("button", { name: "Verify and enter" }).click();
  await expect(page).toHaveURL(/\/pricing\?activated=1$/);

  expect(verifyBodies).toHaveLength(1);
  expect(verifyBodies[0].legalAcceptance).toEqual({
    acceptableUseVersion: CURRENT_LEGAL_VERSION,
    accepted: true,
    locale: "en",
    privacyVersion: CURRENT_LEGAL_VERSION,
    termsVersion: CURRENT_LEGAL_VERSION,
  });
});

test("email delivery failures keep the request step and never show the raw server error", async ({ page }) => {
  const requested: string[] = [];
  await page.route("**/api/auth/email-codes", async (route) => {
    const body: { email: string } = route.request().postDataJSON();
    requested.push(body.email);
    if (body.email === "unconfigured@example.com") {
      await route.fulfill({
        json: {
          code: "email_not_configured",
          error: "Sign-in by email is not available right now.",
        },
        status: 503,
      });
      return;
    }
    await route.fulfill({
      json: {
        code: "email_delivery_failed",
        error: "We could not send the sign-in code. Try again in a few minutes.",
      },
      status: 503,
    });
  });

  await gotoSignInHydrated(page);

  const email = page.getByPlaceholder("you@example.com");
  const sendCode = page.getByRole("button", { name: "Send code" });
  const codeField = page.getByPlaceholder("000000");
  const requestStep = page.getByText(
    "Enter your email to create a Free account or sign in. We will send you a six-digit code.",
  );

  await email.fill("delivery-failed@example.com");
  await sendCode.click();
  await expect(page.getByRole("alert")).toHaveText(
    "We couldn’t send the code right now. Try again in a few minutes.",
  );
  await expect(
    page.getByText("We could not send the sign-in code. Try again in a few minutes."),
  ).toHaveCount(0);
  await expect(codeField).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Verify and enter" })).toHaveCount(0);
  await expect(requestStep).toBeVisible();

  await email.fill("unconfigured@example.com");
  await sendCode.click();
  await expect(page.getByRole("alert")).toHaveText(
    "Sign-in by email isn’t available right now.",
  );
  await expect(
    page.getByText("Sign-in by email is not available right now."),
  ).toHaveCount(0);
  await expect(codeField).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Verify and enter" })).toHaveCount(0);
  await expect(requestStep).toBeVisible();

  expect(requested).toEqual(["delivery-failed@example.com", "unconfigured@example.com"]);
});
