// OpenCode Go's OpenAI-compatible inference endpoint refuses a chat
// completion without an `x-opencode-session` header ("Request is missing
// x-opencode-session and cannot be routed efficiently"). Every local call
// to that endpoint must carry the header; no other endpoint may receive it.

export const OPENCODE_SESSION_HEADER = "x-opencode-session";

// True only for an https URL whose exact host is opencode.ai and whose path
// starts with /inference/go/. Other hosts (including lookalikes such as
// opencode.ai.evil.com), http, other paths and malformed URLs are false.
export function isOpenCodeGoEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:"
      && parsed.hostname === "opencode.ai"
      && parsed.pathname.startsWith("/inference/go/");
  } catch {
    return false;
  }
}

// The id a local call sends to `url`: the caller's stable id when it has
// one, otherwise a fresh random id for this call. Undefined for every
// endpoint that is not OpenCode Go, so callers never leak the header.
export function opencodeSessionId(url: string, stableId?: string): string | undefined {
  return isOpenCodeGoEndpoint(url) ? (stableId ?? crypto.randomUUID()) : undefined;
}
