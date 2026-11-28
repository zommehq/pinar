import type { TranslationDictionary } from "@pinar/shared";

export interface CloudFailure {
  code?: string;
  error?: string;
}

// Servers before the invalid_request_origin code answered the English text
// alone, so the text still matches as a fallback.
const ORIGIN_REJECTED_TEXT = /Invalid request origin/i;

function isOriginRejection(failure: CloudFailure) {
  return failure.code === "invalid_request_origin" || ORIGIN_REJECTED_TEXT.test(failure.error || "");
}

// A Cloud mutation from an extension ID the server does not allow is refused
// with 403: the user needs the reinstall hint, never the raw server text.
export function cloudFailureMessage(failure: CloudFailure, fallback: string, t: TranslationDictionary) {
  if (isOriginRejection(failure)) return t.extension_origin_rejected;
  // Explicit selection keeps hostile code values (constructor, toString,
  // __proto__) out of property lookups: they are not login codes and must
  // fall through to the raw error or the caller's fallback.
  switch (failure.code) {
    case "invalid_code":
      return t.account_code_invalid;
    case "code_expired":
      return t.account_code_expired;
    case "too_many_attempts":
      return t.account_code_too_many_attempts;
  }
  return failure.error || fallback;
}
