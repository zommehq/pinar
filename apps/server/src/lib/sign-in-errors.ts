import { isRecord } from "./api-data";
import type { ServerMessageKey } from "./i18n";

// The sign-in page never shows the server's error text: it is English and
// meant for logs. Each stable code maps to a localized message instead.
const requestCodeKeys = new Map<string, ServerMessageKey>([
  ["email_delivery_failed", "signIn.deliveryFailed"],
  ["email_not_configured", "signIn.unavailable"],
  ["rate_limited", "signIn.rateLimited"],
]);

const verifyCodeKeys = new Map<string, ServerMessageKey>([
  ["account_registration_required", "signIn.registrationRequired"],
  ["code_expired", "signIn.codeExpired"],
  ["email_not_configured", "signIn.unavailable"],
  ["invalid_code", "signIn.codeInvalid"],
  ["legal_acceptance_required", "signIn.legalRequired"],
  ["rate_limited", "signIn.rateLimited"],
  ["sign_in_unavailable", "signIn.unavailable"],
  ["too_many_attempts", "signIn.tooManyAttempts"],
]);

function responseCode(data: unknown) {
  return isRecord(data) && typeof data.code === "string" ? data.code : "";
}

export function requestEmailCodeErrorKey(data: unknown): ServerMessageKey {
  return requestCodeKeys.get(responseCode(data)) ?? "signIn.requestFailed";
}

export function verifyEmailCodeErrorKey(data: unknown): ServerMessageKey {
  return verifyCodeKeys.get(responseCode(data)) ?? "signIn.verifyFailed";
}
