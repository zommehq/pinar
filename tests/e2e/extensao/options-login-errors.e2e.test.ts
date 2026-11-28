import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from "../../../packages/shared/src/types/index";
import { translations } from "../../../packages/shared/src/i18n/index";

const extensionDist = resolve(process.cwd(), "extension", "dist");

const contentTypes: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
};

// The three stable codes the verify endpoint can answer, with the catalog key
// the extension must display for each of them (never the raw server text).
const LOGIN_ERROR_CODES = [
  { code: "invalid_code", key: "account_code_invalid" },
  { code: "code_expired", key: "account_code_expired" },
  { code: "too_many_attempts", key: "account_code_too_many_attempts" },
] as const;

async function installOptionsHarness(page: Page) {
  await page.addInitScript(() => {
    const SETTINGS_KEY = "pinar-e2e-extension-settings";
    const IDENTITY_KEY = "pinar-e2e-extension-identity";
    const LOCAL_STORAGE_KEY = "pinar-e2e-extension-local";
    const settings = () => JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    const identity = () => localStorage.getItem(IDENTITY_KEY) || "installation";
    const localValues = () => JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEY) || "{}");
    const authSession = () => identity() === "account" || identity() === "free-account"
      ? { email: "contato@pinar.dev", kind: "account", plan: identity() === "account" ? "pro" : "free", userId: "user-pro" }
      : null;
    const destination = () => {
      const now = "2026-08-18T00:00:00.000Z";
      return {
        destination: { collectionId: "inbox", projectId: "project" },
        tree: {
          projects: [{
            collections: [{
              createdAt: now,
              id: "inbox",
              isProtected: true,
              name: "Inbox",
              ownerId: "installation",
              parentId: null,
              position: 0,
              projectId: "project",
              sessions: [],
              updatedAt: now,
            }],
            createdAt: now,
            icon: "folder",
            id: "project",
            isProtected: false,
            name: "Installation",
            ownerId: "installation",
            position: 0,
            updatedAt: now,
          }],
        },
      };
    };

    (globalThis as any).chrome = {
      runtime: {
        getManifest: () => ({ version: "0.2.0-e2e" }),
        getPlatformInfo: async () => ({ os: "mac" }),
        id: "pinar-e2e",
        sendMessage: async (message: any) => {
          if (message.type === "destination:get") return { ok: true, ...destination() };
          if (message.type === "preferences:get") {
            return {
              handoffMode: settings().handoffMode === "full" ? "full" : "compact",
              includeScreenshot: settings().includeScreenshot !== false,
              ok: true,
            };
          }
          if (message.type === "preferences:set") {
            return {
              handoffMode: message.handoffMode === "full" ? "full" : "compact",
              includeScreenshot: message.includeScreenshot !== false,
              ok: true,
            };
          }
          if (message.type === "auth:get") {
            return { ok: true, session: authSession() };
          }
          if (message.type === "voice:availability") {
            return identity() === "installation"
              ? { available: false, ok: true, reason: "sign_in_required" }
              : { available: true, ok: true, reason: null };
          }
          if (message.type === "storage:status") {
            return { mode: "cloud", ok: true };
          }
          if (message.type === "auth:logout") {
            localStorage.setItem(IDENTITY_KEY, "installation");
            return { ok: true, session: authSession() };
          }
          if (message.type === "auth:email-code:request") {
            localStorage.setItem("pinar-e2e-email", String(message.email));
            return { ok: true };
          }
          if (message.type === "auth:email-code:verify") {
            const failCode = localStorage.getItem("pinar-e2e-email-verify-fail-code");
            if (failCode) {
              // Mirrors the server contract: stable English text plus the stable code.
              return { code: failCode, error: "Invalid or expired code", ok: false };
            }
            if (message.code !== "123456") return { error: "Invalid code", ok: false };
            localStorage.setItem(IDENTITY_KEY, "account");
            return { ok: true, session: authSession() };
          }
          return { ok: true };
        },
      },
      storage: {
        local: {
          get: async (keys: Record<string, unknown> | string[]) => {
            const current = localValues();
            if (Array.isArray(keys)) {
              return Object.fromEntries(keys.filter((key) => key in current).map((key) => [key, current[key]]));
            }
            return { ...keys, ...current };
          },
          remove: async (keys: string | string[]) => {
            const current = localValues();
            for (const key of Array.isArray(keys) ? keys : [keys]) delete current[key];
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(current));
          },
          set: async (values: Record<string, unknown>) => {
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({ ...localValues(), ...values }));
          },
        },
        sync: {
          get: async (defaults: Record<string, unknown>) => ({ ...defaults, ...settings() }),
          set: async (values: Record<string, unknown>) => {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings(), ...values }));
          },
        },
      },
    };
  });

  await page.route("**/api/legal/current", (route) => route.fulfill({
    json: {
      acceptableUseUrl: "/legal/acceptable-use",
      privacyUrl: "/legal/privacy",
      termsUrl: "/legal/terms",
      version: "2026-08-18",
    },
  }));

  await page.route("**/extension-options/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const relative = decodeURIComponent(pathname.slice("/extension-options/".length)) || "options.html";
    const file = resolve(extensionDist, relative);
    if (file !== extensionDist && !file.startsWith(`${extensionDist}${sep}`)) {
      await route.abort("blockedbyclient");
      return;
    }
    try {
      await route.fulfill({
        body: await readFile(file),
        contentType: contentTypes[extname(file)] || "application/octet-stream",
      });
    } catch {
      await route.fulfill({ body: "Not found", status: 404 });
    }
  });
  await page.goto("/extension-options/options.html");
  // The version badge comes from the mocked manifest, so it is a
  // language-independent ready check (the page title is localized).
  await expect(page.getByText("v0.2.0-e2e", { exact: true })).toBeVisible();
}

async function expectLoginError(page: Page, lang: SupportedLanguage, code: (typeof LOGIN_ERROR_CODES)[number]["code"]) {
  // Drive the verify response through the same localStorage fixture flags the
  // pattern uses for other mocked background results.
  await page.evaluate((value) => localStorage.setItem("pinar-e2e-email-verify-fail-code", value), code);
  await page.getByPlaceholder("000000").fill("123456");
  await page.getByRole("button", { name: translations[lang].btn_verify_code, exact: true }).click();

  const t = translations[lang];
  const entry = LOGIN_ERROR_CODES.find(({ code: value }) => value === code)!;
  const alert = page.getByRole("alert").getByText(t[entry.key]);
  await expect(alert).toBeVisible();
  // The raw stable English server text must never reach the UI.
  await expect(page.getByText("Invalid or expired code", { exact: true })).toHaveCount(0);
}

for (const lang of SUPPORTED_LANGUAGES) {
  test(`sign-in errors are displayed in ${lang} for the three stable codes`, async ({ page }) => {
    await page.addInitScript(({ language }) => {
      localStorage.setItem("pinar-e2e-extension-settings", JSON.stringify({ language, storageMode: "cloud" }));
      localStorage.setItem("pinar-e2e-extension-identity", "installation");
    }, { language: lang });
    await installOptionsHarness(page);

    await page.getByPlaceholder("you@example.com").fill("contato@pinar.dev");
    await page.getByRole("button", { name: translations[lang].btn_send_code, exact: true }).click();
    await expect(page.getByPlaceholder("000000")).toBeVisible();

    for (const { code } of LOGIN_ERROR_CODES) {
      await expectLoginError(page, lang, code);
    }
  });
}

test("the longest login error stays readable without horizontal overflow in light and dark", async ({ page }) => {
  // The German expired-code text is the longest of the three login errors.
  const text = translations.de.account_code_expired;
  await page.addInitScript(() => {
    localStorage.setItem("pinar-e2e-extension-settings", JSON.stringify({ language: "de", storageMode: "cloud" }));
    localStorage.setItem("pinar-e2e-extension-identity", "installation");
  });
  await installOptionsHarness(page);

  await page.getByPlaceholder("you@example.com").fill("contato@pinar.dev");
  await page.getByRole("button", { name: translations.de.btn_send_code, exact: true }).click();

  for (const theme of [translations.de.theme_light, translations.de.theme_dark] as const) {
    await page.getByRole("tab", { name: theme, exact: true }).click();
    for (const width of [1280, 360] as const) {
      await page.setViewportSize({ width, height: 720 });
      await expectLoginError(page, "de", "code_expired");

      const alert = page.getByRole("alert");
      await expect(alert).toBeVisible();
      expect(await alert.innerText()).toBe(text);
      const geometry = await alert.evaluate((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }));
      // The text may wrap, but it must never be clipped horizontally.
      expect(geometry.scrollWidth, `${theme} at ${width}px`).toBeLessThanOrEqual(geometry.clientWidth);
    }
  }
});
