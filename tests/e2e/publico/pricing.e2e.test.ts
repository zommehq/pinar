import { expect, test } from "@playwright/test";
import { CURRENT_LEGAL_VERSION } from "../../../apps/server/src/lib/legal-documents";
import { primaryNavigationItem } from "../helpers/ui";

const MACOS_DMG_URL = "https://releases.pinar.dev/tray/latest/macos-arm64-Pinar.dmg";

const BrazilPricing = {
  country: "BR",
  currency: "BRL",
  discountPercent: null,
  prices: {
    aiCredits500: { amount: 990, originalAmount: null },
    free: { amount: 0, originalAmount: null },
    storage5Gb12M: { amount: 2_990, originalAmount: null },
    storage1Gb12M: { amount: 990, originalAmount: null },
    year: { amount: 9_900, originalAmount: null },
  },
  regional: true,
};

interface BadgeColors {
  backgroundColor: string;
  borderColor: string;
  color: string;
}

async function badgeColors(page: import("@playwright/test").Page, text: string): Promise<BadgeColors> {
  return page.getByText(text, { exact: true }).evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      color: style.color,
    };
  });
}

test("public desktop navigation keeps Home, Plans, What's new, and Help in that order", async ({ page }) => {
  await page.goto("/?lang=pt");
  const primaryNavigation = page.getByRole("navigation", { name: "Navegação principal" });

  await expect(primaryNavigation.getByRole("link")).toHaveText(["Início", "Planos", "Novidades", "Ajuda"]);
});

// Mutation captured: changing the landing badge from `proSoft` to `pro` makes
// its computed background differ from the matching pricing badge.
test("public hero badges share the same soft Pro treatment", async ({ page }) => {
  await page.goto("/");
  const landingColors = await badgeColors(page, "Visual feedback for AI workflows");

  await page.goto("/pricing");
  const pricingColors = await badgeColors(page, "Pinar Pro & Sponsors");

  expect(landingColors).toEqual(pricingColors);
});

test("visitor compares the annual BRL plan and add-ons without opening checkout", async ({ page }) => {
  await page.route("**/api/pricing", (route) => route.fulfill({ json: BrazilPricing }));

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Point to the problem. Share the complete context." })).toBeVisible();
  await (await primaryNavigationItem(page, "Plans")).click();

  await expect(page.getByRole("heading", { name: "Pro Yearly" })).toBeVisible();
  await expect(page.getByText("R$99.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pinar Founder" })).toHaveCount(0);
  await expect(page.getByText("R$129.90", { exact: true })).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "Pro Monthly" })).toHaveCount(0);
  await expect(page.getByText("R$4.90", { exact: true })).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "500 AI credits" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "+1 GB storage" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "+5 GB storage" })).toBeVisible();
  const addOnCards = page.getByRole("heading", { name: /500 AI credits|\+1 GB storage|\+5 GB storage/ })
    .locator("xpath=ancestor::*[@data-slot='card']");
  await expect(addOnCards).toHaveCount(3);
  await expect(addOnCards.locator("[data-slot='card-description'] sup")).toHaveText(["2", "2", "2"]);
  await expect(addOnCards.getByText("valid for 12 months")).toHaveCount(0);
  await expect(page.locator("#pricing-addons-validity")).toContainText("Valid for 12 months");

  await (await primaryNavigationItem(page, "Home")).click();
  await expect(page).toHaveURL("/");
});

// Mutation captured: moving the trial link back into the Pro footer puts it
// inside card-footer and makes that footer taller than the Free one.
test("trial is a link in the Pro card, with note 3, and both plan footers match", async ({ page }) => {
  await page.route("**/api/pricing", (route) => route.fulfill({ json: { ...BrazilPricing, trialEnabled: true } }));
  await page.goto("/pricing");

  const proCard = page.getByRole("heading", { name: "Pro Yearly" })
    .locator("xpath=ancestor::*[@data-slot='card']");
  const trial = proCard.getByRole("link", { exact: true, name: "Start Cloud trial" });
  await expect(trial).toHaveAttribute("href", "/sign-in?returnTo=%2Fapp");
  await expect(trial).toHaveAttribute("aria-describedby", "pricing-trial-details");
  await expect(trial.locator("sup")).toHaveText("3");
  await expect(trial.getByRole("button")).toHaveCount(0);
  await expect(proCard.locator("[data-slot='card-content']").getByRole("link", { name: "Start Cloud trial" })).toHaveCount(1);
  await expect(proCard.locator("[data-slot='card-footer']").getByRole("link", { name: "Start Cloud trial" })).toHaveCount(0);

  const note = page.getByRole("contentinfo").locator("#pricing-trial-details");
  await expect(note.locator("sup")).toHaveText("3");
  await expect(note).toContainText("14 days of Pinar Cloud, up to 250 MB, no credit card required.");
  await expect(proCard.getByText("14 days of Pinar Cloud")).toHaveCount(0);

  const proFooter = proCard.locator("[data-slot='card-footer']");
  const freeFooter = page.getByRole("link", { exact: true, name: "Install local app" })
    .locator("xpath=ancestor::*[@data-slot='card-footer']");
  const [proBox, freeBox] = await Promise.all([proFooter.boundingBox(), freeFooter.boundingBox()]);
  if (!proBox || !freeBox) throw new Error("Expected both plan footers.");
  expect(proBox.height).toBe(freeBox.height);
  expect(proBox.y).toBe(freeBox.y);
});

// Mutation captured: rendering the badge above the plan grid again leaves the
// Pro card without it, and dropping the regional check shows it outside Brazil.
test("the Brazil price badge sits in the Pro card only for regional pricing", async ({ page }) => {
  const regional = { ...BrazilPricing };
  await page.route("**/api/pricing", (route) => route.fulfill({ json: regional }));
  await page.goto("/pricing");

  const proCard = page.getByRole("heading", { name: "Pro Yearly" })
    .locator("xpath=ancestor::*[@data-slot='card']");
  await expect(proCard.getByText("Exclusive price for Brazil", { exact: true })).toBeVisible();
  await expect(page.getByText("Exclusive price for Brazil", { exact: true })).toHaveCount(1);

  regional.regional = false;
  await page.reload();
  await expect(proCard.getByText("R$99.00", { exact: true })).toBeVisible();
  await expect(page.getByText("Exclusive price for Brazil", { exact: true })).toHaveCount(0);
});

// Mutation captured: wrapping Button with an anchor nests two interactive
// elements, so the semantic assertion finds one button inside the link.
test("Use Free is one accessible link that opens the macOS desktop installer", async ({ context, page }) => {
  await page.route("**/api/pricing", (route) => route.fulfill({ json: BrazilPricing }));
  await context.route(MACOS_DMG_URL, (route) => route.fulfill({
    body: "<h1>Pinar for macOS</h1>",
    contentType: "text/html",
  }));
  await page.goto("/pricing");
  const useFree = page.getByRole("link", { exact: true, name: "Use Free" });

  await expect(useFree.getByRole("button")).toHaveCount(0);
  await expect(useFree).toHaveAttribute("href", MACOS_DMG_URL);
  const popupPromise = page.waitForEvent("popup");
  await useFree.click();
  const popup = await popupPromise;

  await expect(popup).toHaveURL(MACOS_DMG_URL);
  await expect(popup.getByRole("heading", { name: "Pinar for macOS" })).toBeVisible();
});

test("paid checkout sends current consent on the first click", async ({ page }) => {
  const checkoutBodies: Record<string, unknown>[] = [];
  await page.route("**/api/pricing", (route) => route.fulfill({ json: BrazilPricing }));
  await page.route("**/api/stripe/checkout", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    checkoutBodies.push(body);
    const origin = new URL(route.request().url()).origin;
    await route.fulfill({ json: { ok: true, url: `${origin}/pricing?checkout=ready` } });
  });

  await page.goto("/pricing");
  const proCheckout = page.getByRole("button", { name: "Get Pro Yearly — R$99.00/yr" });
  const proFooter = proCheckout
    .locator("xpath=ancestor::*[@data-slot='card-footer']");
  const legalNote = page.locator("#pricing-legal-note");
  const footer = page.getByRole("contentinfo");
  await expect(proFooter.getByText("By continuing, you accept the")).toHaveCount(0);
  await expect(proCheckout).toHaveAttribute("aria-describedby", "pricing-legal-note");
  await expect(proCheckout.locator("sup")).toHaveText("1");
  await expect(footer.locator("#pricing-legal-note")).toBeVisible();
  await expect(footer.locator("#pricing-addons-validity")).toBeVisible();
  await expect(legalNote.locator("sup")).toHaveText("1, 2");
  await expect(footer.getByText("By continuing, you accept the")).toHaveCount(1);
  const notesPrecedeSupport = await footer.evaluate((element) => {
    const support = element.querySelector("section");
    const legal = element.querySelector("#pricing-legal-note");
    const validity = element.querySelector("#pricing-addons-validity");
    return Boolean(support && legal && validity
      && (legal.compareDocumentPosition(support) & Node.DOCUMENT_POSITION_FOLLOWING)
      && (validity.compareDocumentPosition(support) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(notesPrecedeSupport).toBe(true);
  await expect(legalNote.getByRole("link", { name: "Terms of Service", exact: true }))
    .toHaveAttribute("href", "/legal/terms");
  await expect(legalNote.getByText(`Version ${CURRENT_LEGAL_VERSION}.`)).toBeVisible();
  await expect(legalNote.getByText(`Version ${CURRENT_LEGAL_VERSION}.`)).toHaveCSS("display", "inline");
  const freeFooter = page.getByRole("link", { exact: true, name: "Use Free" })
    .locator("xpath=ancestor::*[@data-slot='card-footer']");
  await expect(freeFooter.getByText("By continuing, you accept the")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect(proCheckout).toBeEnabled();
  await proCheckout.click();
  await expect(page).toHaveURL(/\/pricing\?checkout=ready$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  expect(checkoutBodies).toHaveLength(1);
  assertCheckoutConsent(checkoutBodies[0]);
});

test("pricing footer keeps Stripe checkout note above legal links", async ({ page }) => {
  await page.route("**/api/pricing", (route) => route.fulfill({ json: BrazilPricing }));
  await page.goto("/pricing");

  const footer = page.getByRole("contentinfo");
  const checkoutNote = footer.getByText("Secure checkout powered by Stripe", { exact: false });
  const copyright = footer.getByText(/^© \d{4}$/);
  const legalNav = footer.getByRole("navigation", { name: "Legal documents" });
  const [checkoutNoteBox, copyrightBox, legalNavBox] = await Promise.all([
    checkoutNote.boundingBox(),
    copyright.boundingBox(),
    legalNav.boundingBox(),
  ]);
  if (!checkoutNoteBox || !copyrightBox || !legalNavBox) {
    throw new Error("Expected the pricing footer checkout note, copyright, and legal navigation.");
  }
  expect(copyrightBox.y - (checkoutNoteBox.y + checkoutNoteBox.height)).toBeGreaterThanOrEqual(16);
});

function assertCheckoutConsent(body: Record<string, unknown> | null) {
  expect(body).not.toBeNull();
  expect(body?.offer).toBe("pro_year");
  expect(body?.locale).toBe("en");
  expect(body?.legalAcceptance).toEqual({
    acceptableUseVersion: CURRENT_LEGAL_VERSION,
    accepted: true,
    locale: "en",
    privacyVersion: CURRENT_LEGAL_VERSION,
    termsVersion: CURRENT_LEGAL_VERSION,
  });
}
