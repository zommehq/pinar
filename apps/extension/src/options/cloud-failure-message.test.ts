import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SUPPORTED_LANGUAGES, translations } from "@pinar/shared";
import { cloudFailureMessage } from "./cloud-failure-message";

describe("cloud failure message", () => {
  test("prefers the invalid_request_origin code over the server text", () => {
    // ARRANGE
    const failure = { code: "invalid_request_origin", error: "Forbidden" };

    // ACT
    const message = cloudFailureMessage(failure, translations.pt.account_unavailable, translations.pt);

    // ASSERT
    assert.equal(message, translations.pt.extension_origin_rejected);
  });

  test("still recognizes the origin text from a server without the code", () => {
    // ARRANGE
    const failure = { error: "Error: Invalid request origin" };

    // ACT
    const message = cloudFailureMessage(failure, translations.en.destination_unavailable, translations.en);

    // ASSERT
    assert.equal(message, translations.en.extension_origin_rejected);
  });

  test("keeps other failures and falls back when the error is empty", () => {
    // ARRANGE
    const t = translations.en;

    // ACT
    const other = cloudFailureMessage({ code: "unauthorized", error: "Unauthorized" }, t.account_unavailable, t);
    const empty = cloudFailureMessage({}, t.account_unavailable, t);

    // ASSERT
    assert.equal(other, "Unauthorized");
    assert.equal(empty, t.account_unavailable);
  });

  test("tells how to reinstall the extension in every language", () => {
    // ARRANGE
    const messages = Object.values(translations).map((dictionary) => dictionary.extension_origin_rejected);

    // ACT
    const missing = messages.filter((message) => !message.includes("-unpacked.zip") || !/Chrome/.test(message));

    // ASSERT
    assert.equal(messages.length, 7);
    assert.deepEqual(missing, []);
  });

  test("translates the three login codes in every language over the raw server text", () => {
    // ARRANGE: the server answers the same stable English text for the three codes.
    const raw = "Invalid or expired code";
    const codes = {
      invalid_code: "account_code_invalid",
      code_expired: "account_code_expired",
      too_many_attempts: "account_code_too_many_attempts",
    } as const;

    // ACT & ASSERT: the localized message wins in all seven languages.
    for (const lang of SUPPORTED_LANGUAGES) {
      const dictionary = translations[lang];
      for (const [code, key] of Object.entries(codes)) {
        const message = cloudFailureMessage({ code, error: raw }, raw, dictionary);

        assert.notEqual(message, raw, `${code}:${key}`);
        assert.equal(message, dictionary[key], `${code}:${key}`);
      }
    }
  });

  test("keeps raw error and caller fallback for prototype keys like constructor, toString and __proto__", () => {
    // ARRANGE: code values that resolve on Object.prototype, not stable login codes.
    const hostileCodes = ["constructor", "toString", "__proto__"];

    // ACT & ASSERT: with an error present, the raw server text is returned, never undefined.
    for (const code of hostileCodes) {
      const message = cloudFailureMessage({ code, error: "Something failed" }, translations.en.account_unavailable, translations.en);
      assert.equal(message, "Something failed", `with-error:${code}`);
    }

    // ACT & ASSERT: with no error, the caller's fallback wins in every language.
    for (const code of hostileCodes) {
      for (const lang of SUPPORTED_LANGUAGES) {
        const dictionary = translations[lang];
        assert.equal(cloudFailureMessage({ code }, dictionary.account_unavailable, dictionary), dictionary.account_unavailable, `fallback:${code}:${lang}`);
      }
    }
  });
});
