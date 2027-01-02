import { timingSafeEqual } from "node:crypto";

const ORIGIN_AUTH_HEADER = "x-pinar-origin-auth";

/**
 * Origin defense for the EdgeR path (EDG-27). Cloudflare injects
 * `x-pinar-origin-auth` on every request it proxies (Transform Rule on the
 * pinar.dev zone: "Modify Request Header" → "Set static" →
 * `x-pinar-origin-auth` = <secret>). The EdgeR entry also reaches the app
 * by paths that do not pass the Cloudflare IP allowlist (for example a
 * hostname route that bypasses the allowlist), where a forged
 * `cf-ipcountry: BR` would price in BRL and a forged `cf-connecting-ip`
 * would rate-limit a foreign IP. With the secret set, a request whose
 * `x-pinar-origin-auth` is missing or wrong may have come around the proxy,
 * so it goes on without that header and without any `cf-*` header: the app
 * sees country null (USD price) and IP unknown. With the secret empty —
 * the default until the Transform Rule exists — nothing changes.
 */
function originAuthMatches(secret: string, header: string | null): boolean {
  if (header === null) return false;
  const secretBytes = new TextEncoder().encode(secret);
  const headerBytes = new TextEncoder().encode(header);
  // Equal sizes are checked first: timingSafeEqual throws on different
  // lengths, and a size mismatch is already a non-match.
  if (secretBytes.length !== headerBytes.length) return false;
  return timingSafeEqual(secretBytes, headerBytes);
}

/** Rebuilds the request without `x-pinar-origin-auth`, dropping every `cf-*` header when `trusted` is false. */
function withoutUntrustedOriginHeaders(request: Request, trusted: boolean): Request {
  // Clone, then delete: `new Request(request, { headers })` with an empty
  // Headers keeps the original headers in Bun, while the clone keeps the
  // method, body stream and signal in both Bun and Deno.
  const forwarded = new Request(request);
  for (const name of [...forwarded.headers.keys()]) {
    if (name === ORIGIN_AUTH_HEADER || (!trusted && name.startsWith("cf-"))) {
      forwarded.headers.delete(name);
    }
  }
  return forwarded;
}

/**
 * The request the app may trust. Without a secret (empty or absent) the defense
 * is off and the request passes through untouched.
 */
export function withTrustedOriginHeaders(request: Request, secret: string | undefined): Request {
  if (!secret) return request;
  return withoutUntrustedOriginHeaders(request, originAuthMatches(secret, request.headers.get(ORIGIN_AUTH_HEADER)));
}
