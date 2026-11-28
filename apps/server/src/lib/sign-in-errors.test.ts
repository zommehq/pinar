import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { requestEmailCodeErrorKey, verifyEmailCodeErrorKey } from "./sign-in-errors";
import englishMessages from "./ui-locales/en";

describe("sign-in error messages", () => {
  test("maps each verify code to its localized message", () => {
    // ARRANGE
    const expected = {
      account_registration_required: "signIn.registrationRequired",
      code_expired: "signIn.codeExpired",
      email_not_configured: "signIn.unavailable",
      invalid_code: "signIn.codeInvalid",
      legal_acceptance_required: "signIn.legalRequired",
      rate_limited: "signIn.rateLimited",
      sign_in_unavailable: "signIn.unavailable",
      too_many_attempts: "signIn.tooManyAttempts",
    };

    // ACT
    const actual = Object.fromEntries(Object.keys(expected).map((code) => [code, verifyEmailCodeErrorKey({ code, error: "Invalid or expired code" })]));

    // ASSERT
    assert.deepEqual(actual, expected);
  });

  test("never shows the server text for an unknown or missing verify code", () => {
    // ARRANGE
    const answers: unknown[] = [{ error: "Account migration failed" }, { code: "constructor", error: "Raw" }, { code: 42 }, null, "Invalid"];

    // ACT
    const keys = answers.map(verifyEmailCodeErrorKey);

    // ASSERT
    assert.deepEqual(keys, answers.map(() => "signIn.verifyFailed"));
    assert.equal(englishMessages["signIn.verifyFailed"], "Unable to verify the code. Try again.");
  });

  test("maps the request codes and falls back to the request failure", () => {
    // ARRANGE
    const answers: unknown[] = [
      { code: "email_delivery_failed" },
      { code: "email_not_configured" },
      { code: "rate_limited", error: "Too many requests" },
      { error: "Too many requests" },
    ];

    // ACT
    const keys = answers.map(requestEmailCodeErrorKey);

    // ASSERT
    assert.deepEqual(keys, ["signIn.deliveryFailed", "signIn.unavailable", "signIn.rateLimited", "signIn.requestFailed"]);
  });
});
