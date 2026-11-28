import { classifyLocalApiRequest } from "./local-api-trust";
import {
  LOCAL_CAPABILITY_HEADER,
  capabilitySecretFromRequest,
  localCapabilityMatches,
} from "./local-capability";

export const LOCAL_UNAUTHORIZED_BODY = { error: "unauthorized" } as const;
export const LOCAL_FORBIDDEN_BODY = { error: "forbidden" } as const;

const LOCAL_CORS_ALLOW_HEADERS = `authorization, content-type, x-pinar-installation-id, ${LOCAL_CAPABILITY_HEADER}`;
const LOCAL_CORS_ALLOW_METHODS = "DELETE, GET, OPTIONS, PATCH, POST";

export function requestOrigin(request: Request) {
  return request.headers.get("origin")?.trim() || "";
}

export function isLoopbackOrigin(origin: string) {
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:") return false;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    return host === "127.0.0.1" || host === "localhost" || host === "::1";
  } catch {
    return false;
  }
}

export function isChromeExtensionOrigin(origin: string) {
  try {
    const url = new URL(origin);
    return url.protocol === "chrome-extension:" && /^[a-z0-9-]+$/i.test(url.hostname);
  } catch {
    return false;
  }
}

export function isAllowedCorsOrigin(origin: string) {
  return isLoopbackOrigin(origin) || isChromeExtensionOrigin(origin);
}

function isHostileOrigin(origin: string) {
  return origin.length > 0 && !isAllowedCorsOrigin(origin);
}

function applyLocalCorsHeaders(request: Request, headers: Headers) {
  headers.set("Vary", "Origin");
  const origin = requestOrigin(request);
  if (!origin || !isAllowedCorsOrigin(origin)) return;
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Headers", LOCAL_CORS_ALLOW_HEADERS);
  headers.set("Access-Control-Allow-Methods", LOCAL_CORS_ALLOW_METHODS);
}

function localSecurityHeaders() {
  return new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
}

/**
 * The peer address the runtime reports for the request. The local server
 * runs on srvx/bun (vite.local.config.ts, nitro's `bun` preset), where the
 * request carries `ip` — the srvx/bun adapter defines it from the Bun
 * server's requestIP, and h3 reads the same property (with
 * `context.clientAddress` as its preferred fallback). A request without one
 * (a plain Request in tests, or another runtime) reports null: the bind
 * fix remains the primary guard, and the peer check only rejects what it
 * can see — it never guesses.
 */
export function peerAddress(request: Request): string | null {
  const context = (request as { context?: { clientAddress?: unknown } }).context;
  const client = context?.clientAddress;
  if (typeof client === "string" && client.trim() !== "") return client.trim();
  const ip = (request as { ip?: unknown }).ip;
  return typeof ip === "string" && ip.trim() !== "" ? ip.trim() : null;
}

/**
 * Loopback peers: 127.0.0.0/8, ::1, and the IPv4-mapped IPv6 forms
 * (canonical dotted or 32-bit hex). Anything else — including a string that
 * is not an IP at all — is rejected by the caller. A null peer (not
 * reported by this runtime) is accepted.
 */
export function isLoopbackPeer(address: string | null): boolean {
  if (address === null || address.trim() === "") return true;
  const value = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (value === "::1" || value === "0:0:0:0:0:0:0:1") return true;
  const dotted = value.startsWith("::ffff:0:")
    ? value.slice("::ffff:0:".length)
    : value.startsWith("::ffff:")
      ? value.slice("::ffff:".length)
      : value;
  if (/^127\./.test(dotted)) return true;
  const hex = value.match(/^::ffff:(?:0:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const bits = (parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16);
    return bits >>> 24 === 127;
  }
  return false;
}

function forbiddenLocalApiResponse(request: Request) {
  const headers = localSecurityHeaders();
  applyLocalCorsHeaders(request, headers);
  return Response.json(LOCAL_FORBIDDEN_BODY, { headers, status: 403 });
}

/**
 * The loopback peer gate, shared by every local API path: requests whose
 * peer address is reported and is not loopback get a 403 with the standard
 * security headers. Returns null when the request may proceed.
 */
export function loopbackPeerViolation(request: Request): Response | null {
  if (isLoopbackPeer(peerAddress(request))) return null;
  return forbiddenLocalApiResponse(request);
}

export function localApiPreflightResponse(request: Request) {
  const denied = loopbackPeerViolation(request);
  if (denied) return denied;
  const headers = localSecurityHeaders();
  applyLocalCorsHeaders(request, headers);
  return new Response(null, { headers, status: 204 });
}

export function unauthorizedLocalApiResponse(request: Request) {
  const headers = localSecurityHeaders();
  applyLocalCorsHeaders(request, headers);
  return Response.json(LOCAL_UNAUTHORIZED_BODY, { headers, status: 401 });
}

export function withLocalApiHeaders(request: Request, response: Response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  applyLocalCorsHeaders(request, headers);
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

function pairingKind(method: string, path: string) {
  if (method === "GET" && path === "/api/local/capability") return "bootstrap" as const;
  if (method === "POST" && path === "/api/local/capability/rotate") return "rotate" as const;
  if (method === "POST" && path === "/api/local/capability/revoke") return "revoke" as const;
  return null;
}

export async function denyUnauthorizedLocalApi(request: Request) {
  const deniedPeer = loopbackPeerViolation(request);
  if (deniedPeer) return deniedPeer;
  const url = new URL(request.url);
  const origin = requestOrigin(request);
  const pairing = pairingKind(request.method, url.pathname);
  if (pairing === "bootstrap") {
    return isHostileOrigin(origin) ? unauthorizedLocalApiResponse(request) : null;
  }
  if (pairing === "rotate" || pairing === "revoke") {
    if (isHostileOrigin(origin)) return unauthorizedLocalApiResponse(request);
    return (await localCapabilityMatches(capabilitySecretFromRequest(request)))
      ? null
      : unauthorizedLocalApiResponse(request);
  }

  const entry = classifyLocalApiRequest(request.method, url.pathname);
  const trustClass = entry?.class ?? "sensitive-read";
  if (trustClass === "public-min" || trustClass === "local-public-projection") return null;
  if (isHostileOrigin(origin)) return unauthorizedLocalApiResponse(request);
  if (isLoopbackOrigin(origin) || !origin) return null;
  if (isChromeExtensionOrigin(origin) && await localCapabilityMatches(capabilitySecretFromRequest(request))) {
    return null;
  }
  return unauthorizedLocalApiResponse(request);
}

export async function localApiRequestAllowed(request: Request) {
  return (await denyUnauthorizedLocalApi(request)) === null;
}
