import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import vm from "node:vm";
import { cloudFailureMessage } from "../apps/extension/src/options/cloud-failure-message.ts";

const backgroundSrc = readFileSync(new URL("./background.js", import.meta.url), "utf8");
const optionsSrc = readFileSync(new URL("../apps/extension/src/options/OptionsApp.tsx", import.meta.url), "utf8");
const i18nSrc = readFileSync(new URL("../packages/shared/src/i18n/index.ts", import.meta.url), "utf8");

// The real logout request and the real auth:logout handler of background.js,
// run against a Cloud that answers the given status and body.
function backgroundLogout(status, body) {
  const logoutAccount = backgroundSrc.slice(
    backgroundSrc.indexOf("async function logoutAccount()"),
    backgroundSrc.indexOf("async function openBillingPortal()"),
  );
  const handlerStart = backgroundSrc.indexOf('  if (message.type === "auth:logout") {');
  const handler = backgroundSrc.slice(handlerStart, backgroundSrc.indexOf("\n  }\n", handlerStart) + 4);
  const cleared = [];
  const context = vm.createContext({
    chrome: { storage: { local: {} } },
    clearDeviceToken: async (storage) => cleared.push(storage),
    cloudEndpoint: () => "https://pinar.test",
    cloudFetch: async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status }),
    deviceAuthHeaders: (token) => ({ authorization: `Bearer ${token}` }),
    getDeviceToken: async () => "dev_token",
    getSettings: async () => ({ storageMode: "cloud" }),
    remoteProfileStorage: () => "profile",
    responseBody: async (response) => response.json().catch(() => ({})),
  });
  vm.runInContext(`${logoutAccount}\nglobalThis.handle = (message, sendResponse) => {\n${handler}\n};`, context);
  return new Promise((resolve) => {
    context.handle({ type: "auth:logout" }, (response) => resolve({ cleared, response }));
  });
}

function englishMessage(key) {
  const english = i18nSrc.slice(i18nSrc.indexOf("  en: {"), i18nSrc.indexOf("  pt: {"));
  const match = english.match(new RegExp(`${key}: "([^"]+)"`));
  assert.ok(match, `${key} is missing in English`);
  return match[1];
}

describe("account logout failures", () => {
  test("turns an invalid_request_origin logout into the localized reinstall message", async () => {
    // ARRANGE
    const t = { extension_origin_rejected: englishMessage("extension_origin_rejected") };

    // ACT
    const { cleared, response } = await backgroundLogout(403, { code: "invalid_request_origin", error: "Forbidden" });
    const shown = cloudFailureMessage(response, "Account service is unavailable.", t);

    // ASSERT
    assert.deepEqual({ ...response }, { code: "invalid_request_origin", error: "Forbidden", ok: false });
    assert.equal(cleared.length, 0);
    assert.equal(shown, t.extension_origin_rejected);
    assert.match(shown, /Chrome Web Store/);
    assert.match(shown, /-unpacked\.zip/);
    assert.match(optionsSrc, /type: "auth:logout" \}[\s\S]{0,200}cloudFailureMessage\(response, t\.account_unavailable, t\)/);
  });

  test("keeps the server error and no code when the Cloud answers without one", async () => {
    // ARRANGE
    const body = { error: "Unable to revoke the session" };

    // ACT
    const { response } = await backgroundLogout(500, body);

    // ASSERT
    assert.deepEqual({ ...response }, { code: undefined, error: "Unable to revoke the session", ok: false });
  });
});
