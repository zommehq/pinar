import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { beforeEach, describe, test } from "node:test";
import { FREE_STORAGE_BYTES, PAID_STORAGE_BYTES, STORAGE_1GB_BYTES } from "../lib/entitlements";
import { CURRENT_LEGAL_VERSION } from "../lib/legal-documents";
import { parseVisualCapture, sessionFromCapture, type Session } from "@pinar/shared";
import {
  authorizeCloudAppRequest,
  type CloudEnv,
  cleanupOldRecords,
  handleCloudApiRequest,
  handleCloudPublicRequest,
  persistSession,
  resetCloudMemoryStateForTests,
  sendStorageExpiryNotices,
  seedCloudAccountForTests,
  seedCloudWebSessionForTests,
  seedCloudStorageGrantForTests,
  seedCloudStorageUsageForTests,
  setCloudMigrationFailureForTests,
  setCloudNowForTests,
} from "./cloud-api";
import { runtimeEnv } from "./cloud-env";
import { exerciseProjectApiContract } from "./project-api.contract";
import { exerciseVisualContextContract } from "./visual-context.contract";
import { exerciseAgentResultsContract, exerciseAgentResultsIsolation } from "./agent-results.contract";
import { exercisePinReviewContract, exercisePinReviewIsolation } from "./pin-review.contract";
import { exerciseClosedLoopContract, exerciseClosedLoopIsolation } from "./closed-loop.contract";

const identityA = { id: `ins_${"A".repeat(24)}`, token: `pit_${"a".repeat(43)}` };
const identityB = { id: `ins_${"B".repeat(24)}`, token: `pit_${"b".repeat(43)}` };
const identityC = { id: `ins_${"C".repeat(24)}`, token: `pit_${"c".repeat(43)}` };
const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const ACCEPTED_CHECKOUT_CONSENT = { terms_of_service: "accepted" };
const CHECKOUT_LEGAL_VERSION = CURRENT_LEGAL_VERSION;
const REMOTE_FREE_LEGAL_ACCEPTANCE = {
  acceptableUseVersion: CURRENT_LEGAL_VERSION,
  accepted: true,
  locale: "en",
  privacyVersion: CURRENT_LEGAL_VERSION,
  termsVersion: CURRENT_LEGAL_VERSION,
};

function checkoutRequest(fields: Record<string, unknown>) {
  const locale = fields.locale === "pt" ? "pt" : "en";
  return {
    ...fields,
    legalAcceptance: { ...REMOTE_FREE_LEGAL_ACCEPTANCE, locale },
    locale,
  };
}

function identityHeaders(identity: typeof identityA, extra: HeadersInit = {}) {
  return new Headers({
    authorization: `Bearer ${identity.token}`,
    "x-pinar-installation-id": identity.id,
    ...Object.fromEntries(new Headers(extra)),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function jsonBody(response: Response) {
  const body: unknown = await response.json();
  assert.ok(isRecord(body));
  return body;
}

function sessionIds(body: Record<string, unknown>) {
  assert.ok(Array.isArray(body.sessions));
  return body.sessions.map((session) => {
    assert.ok(isRecord(session));
    assert.equal(typeof session.id, "string");
    return session.id;
  });
}

const TEST_ENV: CloudEnv = {
  AUTH_PEPPER: "test-auth-pepper",
  EXTENSION_ORIGIN: "chrome-extension://pinar-test",
  PRICING_AI_CREDITS_500_BRL_CENTS: "990",
  PRICING_AI_CREDITS_500_USD_CENTS: "299",
  PRICING_STORAGE_5GB_12M_BRL_CENTS: "2990",
  PRICING_STORAGE_5GB_12M_USD_CENTS: "799",
  PRICING_STORAGE_1GB_12M_BRL_CENTS: "990",
  PRICING_STORAGE_1GB_12M_USD_CENTS: "299",
  PRICING_YEARLY_BRL_CENTS: "9900",
  PRICING_YEARLY_USD_CENTS: "2900",
};

function api(path: string, init: RequestInit = {}, env: CloudEnv = TEST_ENV) {
  return handleCloudApiRequest(new Request(`https://pinar.test${path}`, init), env);
}

function requestForCountry(path: string, country: string, init: RequestInit = {}) {
  const request = new Request(`https://pinar.test${path}`, init);
  Object.defineProperty(request, "cf", { value: { country } });
  return request;
}

function register(identity: typeof identityA) {
  return api("/api/installations", {
    body: JSON.stringify({
      installationId: identity.id,
      installationToken: identity.token,
      legalAcceptance: REMOTE_FREE_LEGAL_ACCEPTANCE,
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

function upload(identity: typeof identityA, id: string, title: string, createdAt?: string) {
  return api("/api/shots", {
    body: JSON.stringify({
      createdAt,
      id,
      image: VALID_PNG,
      page: { title, url: `https://example.test/${id}` },
      pins: [{ comment: `Pin for ${title}`, number: 1 }],
    }),
    headers: identityHeaders(identity, { "content-type": "application/json" }),
    method: "POST",
  });
}

function uploadWithCookie(cookie: string, id: string, title: string, env: CloudEnv) {
  return api("/api/shots", {
    body: JSON.stringify({
      id,
      image: VALID_PNG,
      page: { title, url: `https://example.test/${id}` },
      pins: [{ comment: `Pin for ${title}`, number: 1 }],
    }),
    headers: { cookie, "content-type": "application/json" },
    method: "POST",
  }, env);
}

async function paidProCookie(env: CloudEnv, email = "ai-pro@example.test") {
  const mail = emailBinding();
  const signed = { ...env, EMAIL: mail.binding };
  seedCloudAccountForTests({ billingStatus: "active", email, plan: "pro" });
  await requestEmailCode(email, signed);
  const response = await verifyEmailCode(email, mail.codes[0], signed);
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0] || "";
  assert.match(cookie, /^pinar_session=/);
  return { cookie, env: signed };
}

function aiEnv(run: (model: string, input: unknown) => Promise<unknown>): CloudEnv {
  return {
    ...TEST_ENV,
    AI: { run } as unknown as Ai,
  };
}

function emailBinding() {
  const codes: string[] = [];
  const binding = {
    async send(message: unknown) {
      if (!isRecord(message) || typeof message.text !== "string") throw new Error("email text missing");
      const code = message.text.match(/\b\d{6}\b/)?.[0];
      if (code) codes.push(code);
      return { messageId: `test-${codes.length}` };
    },
  } as unknown as NonNullable<CloudEnv["EMAIL"]>;
  return { binding, codes };
}

function failingEmailBinding(code: string | null) {
  const codes: string[] = [];
  const binding = {
    async send(message: unknown) {
      // Keep the code the server tried to send, so a test can prove the
      // challenge was dropped.
      if (isRecord(message) && typeof message.text === "string") {
        const sent = message.text.match(/\b\d{6}\b/)?.[0];
        if (sent) codes.push(sent);
      }
      throw code ? Object.assign(new Error("delivery refused"), { code }) : new Error("delivery refused");
    },
  } as unknown as NonNullable<CloudEnv["EMAIL"]>;
  return { binding, codes };
}

async function capturedLines(stream: "error" | "log", run: () => Promise<void>) {
  const lines: string[] = [];
  const original = console[stream];
  console[stream] = (...values: unknown[]) => { lines.push(values.map(String).join(" ")); };
  try {
    await run();
  } finally {
    console[stream] = original;
  }
  return lines;
}

function bucketBinding() {
  const deletedKeys: string[] = [];
  const getKeys: string[] = [];
  const objects = new Map<string, Uint8Array>();
  const putKeys: string[] = [];
  const binding = {
    async delete(key: string) {
      deletedKeys.push(key);
      objects.delete(key);
    },
    async get(key: string) {
      getKeys.push(key);
      const value = objects.get(key);
      if (!value) return null;
      return {
        body: new Response(new Uint8Array(value)).body,
        httpEtag: `etag-${key}`,
        writeHttpMetadata() {},
      };
    },
    async put(key: string, value: Uint8Array) {
      putKeys.push(key);
      objects.set(key, value);
    },
  } as unknown as NonNullable<CloudEnv["PINAR_BUCKET"]>;
  return { binding, deletedKeys, getKeys, putKeys };
}

async function requestEmailCode(email: string, env: CloudEnv) {
  return api("/api/auth/email-codes", {
    body: JSON.stringify({ email }),
    headers: { "content-type": "application/json" },
    method: "POST",
  }, env);
}

async function verifyEmailCode(
  email: string,
  code: string,
  env: CloudEnv,
  identity?: typeof identityA,
  includeLegalAcceptance = true,
) {
  return api("/api/auth/email-codes/verify", {
    body: JSON.stringify({
      code,
      email,
      installationId: identity?.id,
      installationToken: identity?.token,
      legalAcceptance: includeLegalAcceptance ? REMOTE_FREE_LEGAL_ACCEPTANCE : undefined,
      returnTo: "/app",
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  }, env);
}

async function hmacSha256(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function acceptedCheckoutMetadata(
  checkoutClaim: string,
  extra: Record<string, string> = {},
) {
  return {
    pinar_acceptable_use_version: CHECKOUT_LEGAL_VERSION,
    pinar_checkout_claim_hash: await sha256(checkoutClaim),
    pinar_locale: "en",
    pinar_privacy_version: CHECKOUT_LEGAL_VERSION,
    pinar_terms_version: CHECKOUT_LEGAL_VERSION,
    ...extra,
  };
}

async function postStripeWebhook(event: Record<string, unknown>, env: CloudEnv) {
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) throw new Error("STRIPE_WEBHOOK_SECRET is required for the test");
  assert.equal(typeof event.created, "number");
  const body = JSON.stringify(event);
  const timestamp = String(event.created);
  const signature = await hmacSha256(webhookSecret, `${timestamp}.${body}`);
  return api("/api/stripe/webhook", {
    body,
    headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
    method: "POST",
  }, env);
}

describe("remote installation isolation", () => {
  beforeEach(() => resetCloudMemoryStateForTests());

  test("requires and records the current legal bundle before remote Free registration", async () => {
    setCloudNowForTests("2026-08-18T02:53:00.000Z");
    const current = await api("/api/legal/current");
    assert.equal(current.status, 200);
    assert.deepEqual(await jsonBody(current), {
      acceptableUseUrl: "/legal/acceptable-use",
      privacyUrl: "/legal/privacy",
      termsUrl: "/legal/terms",
      version: CURRENT_LEGAL_VERSION,
    });

    const rejected = await api("/api/installations", {
      body: JSON.stringify({ installationId: identityA.id, installationToken: identityA.token }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    assert.equal(rejected.status, 428);
    assert.equal((await jsonBody(rejected)).code, "legal_acceptance_required");

    assert.equal((await register(identityA)).status, 201);
    const entitlements = await jsonBody(await api("/api/account/entitlements", {
      headers: identityHeaders(identityA),
    }));
    assert.deepEqual(entitlements.legalAcceptance, {
      acceptableUseVersion: CURRENT_LEGAL_VERSION,
      acceptedAt: "2026-08-18T02:53:00.000Z",
      evidenceId: `remote-free:${identityA.id}:${CURRENT_LEGAL_VERSION}`,
      locale: "en",
      ownerId: identityA.id,
      ownerType: "installation",
      privacyVersion: CURRENT_LEGAL_VERSION,
      source: "remote_free",
      termsVersion: CURRENT_LEGAL_VERSION,
    });
  });

  test("staging permits registration but requires an email account for Cloud access", async () => {
    const env: CloudEnv = { ...TEST_ENV, DEPLOYMENT_ENV: "staging" };
    const registered = await api("/api/installations", {
      body: JSON.stringify({ installationId: identityA.id, installationToken: identityA.token }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }, env);
    assert.equal(registered.status, 201);

    const entitlements = await api("/api/account/entitlements", {
      headers: identityHeaders(identityA),
    }, env);
    assert.equal(entitlements.status, 401);
  });

  test("installation bearer is used when the website session cookie cannot authorize", async () => {
    assert.equal((await register(identityA)).status, 201);
    assert.equal((await register(identityB)).status, 201);
    const codeResponse = await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    });
    assert.equal(codeResponse.status, 201);
    const exchange = await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: (await jsonBody(codeResponse)).code }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const sessionCookie = exchange.headers.get("set-cookie")?.split(";", 1)[0] || "";
    assert.match(sessionCookie, /^pinar_session=pws_/);

    const tree = await jsonBody(await api("/api/project-tree", {
      headers: identityHeaders(identityB, { cookie: sessionCookie }),
    }));
    assert.ok(isRecord(tree.tree));
    assert.ok(Array.isArray(tree.tree.projects));
    assert.equal(tree.tree.projects.length, 1);
    assert.ok(isRecord(tree.tree.projects[0]));
    assert.equal(tree.tree.projects[0].ownerId, identityB.id);

    const session = await jsonBody(await api("/api/auth/session", {
      headers: identityHeaders(identityB, { cookie: sessionCookie }),
    }));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.installationId, identityB.id);
    assert.equal(session.session.kind, "installation");
  });

  test("data and extension-code web sessions remain installation-scoped", async () => {
    assert.equal((await register(identityA)).status, 201);
    assert.equal((await register(identityB)).status, 201);
    assert.equal((await register(identityA)).status, 200);

    assert.equal((await upload(identityA, "session_A_001", "Owner A")).status, 201);
    assert.equal((await upload(identityB, "session_B_001", "Owner B")).status, 201);
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({ id: "broken_session", image: "data:image/png;base64,iVBORw==" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    })).status, 400);

    assert.equal((await api("/api/history")).status, 401);
    assert.equal(await authorizeCloudAppRequest(new Request("https://pinar.test/app"), TEST_ENV), false);

    const historyA = await api("/api/history", { headers: identityHeaders(identityA) });
    assert.deepEqual(sessionIds(await jsonBody(historyA)), ["session_A_001"]);
    const historyB = await api("/api/history", { headers: identityHeaders(identityB) });
    assert.deepEqual(sessionIds(await jsonBody(historyB)), ["session_B_001"]);
    assert.equal((await upload(identityB, "session_A_001", "Overwrite A")).status, 409);

    const codeResponse = await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    });
    assert.equal(codeResponse.status, 201);
    const codeBody = await jsonBody(codeResponse);
    assert.match(String(codeBody.code), /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    const exchange = await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: codeBody.code, returnTo: "/app" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    assert.equal(exchange.status, 200);
    assert.equal((await jsonBody(exchange)).redirectTo, "/app");
    const sessionCookie = exchange.headers.get("set-cookie")?.split(";", 1)[0] || "";
    assert.match(sessionCookie, /^pinar_session=pws_/);
    assert.match(exchange.headers.get("set-cookie") || "", /HttpOnly; Secure; SameSite=Lax/);
    assert.equal((await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: codeBody.code }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 400);

    const appRequest = new Request("https://pinar.test/app", { headers: { cookie: sessionCookie } });
    assert.equal(await authorizeCloudAppRequest(appRequest, TEST_ENV), true);
    const webHistory = await api("/api/history", { headers: { cookie: sessionCookie } });
    assert.deepEqual(sessionIds(await jsonBody(webHistory)), ["session_A_001"]);

    const anonymousSession = await api("/api/sessions/session_A_001");
    assert.equal(anonymousSession.status, 404);
    const ownerSession = await api("/api/sessions/session_A_001", { headers: identityHeaders(identityA) });
    assert.equal(ownerSession.status, 200);
    assert.equal(ownerSession.headers.get("cache-control"), "private, no-store");
    const ownerMarkdown = await handleCloudPublicRequest(
      new Request("https://pinar.test/v/session_A_001.md", { headers: identityHeaders(identityA) }),
      TEST_ENV,
    );
    assert.equal(ownerMarkdown.status, 200);
    assert.doesNotMatch(await ownerMarkdown.text(), /\?token=/);
    const ownerWithToken = await handleCloudPublicRequest(
      new Request("https://pinar.test/v/session_A_001.md?token=sh_not_for_clipboard", { headers: identityHeaders(identityA) }),
      TEST_ENV,
    );
    assert.equal(ownerWithToken.status, 200);
    assert.doesNotMatch(await ownerWithToken.text(), /\?token=sh_not_for_clipboard/);
    const markdown = await handleCloudPublicRequest(new Request("https://pinar.test/v/session_A_001.md"), {});
    assert.equal(markdown.status, 404);
    assert.equal(await markdown.text(), "Not found");
    assert.equal(markdown.headers.get("cache-control"), null);

    assert.equal(
      (await api("/api/history/session_A_001", { headers: identityHeaders(identityB), method: "DELETE" })).status,
      404,
    );
    assert.equal(
      (await api("/api/history/session_A_001", { headers: identityHeaders(identityA), method: "DELETE" })).status,
      200,
    );
    assert.deepEqual(
      sessionIds(await jsonBody(await api("/api/history", { headers: identityHeaders(identityA) }))),
      [],
    );
    assert.equal((await api("/api/auth/browser-ticket", { method: "POST" })).status, 404);
    assert.equal((await api("/api/installations/rotate", { method: "POST" })).status, 404);
    assert.equal((await api("/api/auth/verify")).status, 404);
  });

  test("lets authenticated owners load GET /api/sessions/:id without a share token", async () => {
    await register(identityA);
    await register(identityB);
    assert.equal((await upload(identityA, "session_owner_get_001", "Owner GET")).status, 201);

    const anonymous = await api("/api/sessions/session_owner_get_001");
    assert.equal(anonymous.status, 404);
    assert.deepEqual(await jsonBody(anonymous), { error: "Session not found" });

    const other = await api("/api/sessions/session_owner_get_001", { headers: identityHeaders(identityB) });
    assert.equal(other.status, 404);
    assert.deepEqual(await jsonBody(other), { error: "Session not found" });

    const bogusToken = await api("/api/sessions/session_owner_get_001?token=sh_notarealtoken");
    assert.equal(bogusToken.status, 404);

    const owner = await api("/api/sessions/session_owner_get_001", { headers: identityHeaders(identityA) });
    assert.equal(owner.status, 200);
    assert.equal(owner.headers.get("cache-control"), "private, no-store");
    const body = await jsonBody(owner);
    assert.ok(isRecord(body.session));
    assert.equal(body.session.id, "session_owner_get_001");
  });

  test("authorized content reads answer private, no-store (PIN-139 B sweep)", async () => {
    await register(identityA);
    const headers = (extra: HeadersInit = {}) => identityHeaders(identityA, extra);
    const createdProject = await jsonBody(await api("/api/projects", {
      body: JSON.stringify({ name: "Cache sweep" }),
      headers: headers({ "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(createdProject.project));
    const projectId = String(createdProject.project.id);
    const createdCollection = await jsonBody(await api(`/api/projects/${projectId}/collections`, {
      body: JSON.stringify({ name: "Cache sweep collection" }),
      headers: headers({ "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(createdCollection.collection));
    const collectionId = String(createdCollection.collection.id);
    assert.equal((await upload(identityA, "cache_sweep_001", "Cache sweep session")).status, 201);

    const authorizedReads: Array<[string, Response]> = [
      ["GET /api/preferences", await api("/api/preferences", { headers: headers() })],
      ["GET /api/loop-metrics", await api("/api/loop-metrics", { headers: headers() })],
      ["GET /api/projects", await api("/api/projects", { headers: headers() })],
      ["GET /api/projects/:id/collections", await api(`/api/projects/${projectId}/collections`, { headers: headers() })],
      ["GET /api/collections/:id", await api(`/api/collections/${collectionId}`, { headers: headers() })],
      ["GET /api/shares", await api("/api/shares", { headers: headers() })],
    ];
    for (const [name, response] of authorizedReads) {
      assert.equal(response.status, 200, `${name} should serve (got ${response.status})`);
      assert.equal(response.headers.get("cache-control"), "private, no-store", `${name} must not be publicly cacheable`);
    }
  });

  test("stores shots under the shots prefix inside the environment bucket", async () => {
    const bucket = bucketBinding();
    const env = { ...TEST_ENV, PINAR_BUCKET: bucket.binding };
    assert.equal((await register(identityA)).status, 201);

    const uploaded = await api("/api/shots", {
      body: JSON.stringify({
        id: "prefixed_shot_001",
        image: VALID_PNG,
        page: { title: "Prefixed shot", url: "https://example.test/prefixed" },
        pins: [],
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }, env);
    assert.equal(uploaded.status, 201);
    assert.deepEqual(bucket.putKeys, ["shots/prefixed_shot_001.png"]);

    const served = await handleCloudPublicRequest(
      new Request("https://pinar.test/shots/prefixed_shot_001.png"),
      env,
    );
    assert.equal(served.status, 404);

    const ownerShot = await handleCloudPublicRequest(
      new Request("https://pinar.test/shots/prefixed_shot_001.png", { headers: identityHeaders(identityA) }),
      env,
    );
    assert.equal(ownerShot.status, 200);
    assert.equal(ownerShot.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(bucket.getKeys, ["shots/prefixed_shot_001.png"]);

    assert.equal((await api("/api/history/prefixed_shot_001", {
      headers: identityHeaders(identityA),
      method: "DELETE",
    }, env)).status, 200);
    assert.deepEqual(bucket.deletedKeys, ["shots/prefixed_shot_001.png"]);
  });

  test("omits session markdown screenshots from the live owner preference", async () => {
    assert.equal((await register(identityA)).status, 201);
    assert.equal((await register(identityB)).status, 201);
    assert.equal((await api("/api/preferences")).status, 401);
    const defaults = await jsonBody(await api("/api/preferences", { headers: identityHeaders(identityA) }));
    assert.equal(defaults.ok, true);
    assert.equal(defaults.handoffMode, "compact");
    assert.equal(defaults.includeScreenshot, true);

    const uploaded = await api("/api/shots", {
      body: JSON.stringify({
        id: "session_live_pref_001",
        image: VALID_PNG,
        page: { title: "Login", url: "https://example.test/login" },
        pins: [{ comment: "Fix the form", number: 1 }],
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    });
    assert.equal(uploaded.status, 201);
    const ownerSession = await jsonBody(await api("/api/sessions/session_live_pref_001", {
      headers: identityHeaders(identityA),
    }));
    assert.ok(isRecord(ownerSession.session));
    assert.equal(ownerSession.session.includeScreenshot, true);
    assert.match(String(ownerSession.session.shotUrl), /\/shots\/session_live_pref_001\.png/);
    const anonymousMarkdown = await handleCloudPublicRequest(
      new Request("https://pinar.test/v/session_live_pref_001.md"),
      {},
    );
    assert.equal(anonymousMarkdown.status, 404);

    const patched = await jsonBody(await api("/api/preferences", {
      body: JSON.stringify({ includeScreenshot: false }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "PATCH",
    }));
    assert.equal(patched.includeScreenshot, false);
    assert.equal(patched.handoffMode, "compact");
    const detailed = await jsonBody(await api("/api/preferences", {
      body: JSON.stringify({ handoffMode: "full" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "PATCH",
    }));
    assert.equal(detailed.handoffMode, "full");
    assert.equal(detailed.includeScreenshot, false);
    const emptyPatch = await jsonBody(await api("/api/preferences", {
      body: JSON.stringify({}),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "PATCH",
    }));
    assert.equal(emptyPatch.handoffMode, "full");
    assert.equal(emptyPatch.includeScreenshot, false);
    const otherOwner = await jsonBody(await api("/api/preferences", { headers: identityHeaders(identityB) }));
    assert.equal(otherOwner.handoffMode, "compact");
    assert.equal(otherOwner.includeScreenshot, true);

    const stillOwner = await api("/api/sessions/session_live_pref_001", {
      headers: identityHeaders(identityA),
    });
    assert.equal(stillOwner.status, 200);
    const markdown = await handleCloudPublicRequest(
      new Request("https://pinar.test/v/session_live_pref_001.md"),
      {},
    );
    assert.equal(markdown.status, 404);
  });

  test("falls back to captureDestination when a shot omits a collection", async () => {
    assert.equal((await register(identityA)).status, 201);
    const defaults = await jsonBody(await api("/api/preferences", { headers: identityHeaders(identityA) }));
    assert.deepEqual(defaults, {
      ok: true,
      autoCaptureDestination: false,
      autoCaptureDestinationAvailable: false,
      captureDestination: null,
      componentTarget: null,
      copyOnFinishBatch: "prompt",
      copyViewerContent: false,
      handoffMode: "compact",
      includeScreenshot: true,
      includeViewer: true,
      language: null,
      sensitiveQueryKeys: "",
      voicePostProcessing: false,
    });

    const tree = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityA) }));
    assert.ok(isRecord(tree.tree));
    assert.ok(Array.isArray(tree.tree.projects));
    const personal = tree.tree.projects[0];
    assert.ok(isRecord(personal));
    assert.ok(Array.isArray(personal.collections));
    const inbox = personal.collections[0];
    assert.ok(isRecord(inbox));

    const projectBody = await jsonBody(await api("/api/projects", {
      body: JSON.stringify({ name: "Preferred" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(projectBody.project));
    const projectId = String(projectBody.project.id);
    const collectionBody = await jsonBody(await api(`/api/projects/${projectId}/collections`, {
      body: JSON.stringify({ name: "Review" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(collectionBody.collection));
    const collectionId = String(collectionBody.collection.id);

    const patched = await jsonBody(await api("/api/preferences", {
      body: JSON.stringify({
        captureDestination: { collectionId, projectId },
        copyOnFinishBatch: "link",
        voicePostProcessing: true,
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "PATCH",
    }));
    assert.deepEqual(patched.captureDestination, { collectionId, projectId });
    assert.equal(patched.copyOnFinishBatch, "link");
    assert.equal(patched.includeScreenshot, true);
    assert.equal(patched.voicePostProcessing, true);

    const preferred = await jsonBody(await api("/api/shots", {
      body: JSON.stringify({
        id: "pref_dest_session",
        image: VALID_PNG,
        page: { title: "Preferred dest", url: "https://example.test/pref" },
        pins: [],
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(preferred.destination));
    assert.deepEqual(preferred.destination, { collectionId, projectId });

    const explicit = await jsonBody(await api("/api/shots", {
      body: JSON.stringify({
        collectionId: String(inbox.id),
        id: "explicit_dest_session",
        image: VALID_PNG,
        page: { title: "Explicit dest", url: "https://example.test/explicit" },
        pins: [],
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(explicit.destination));
    assert.equal(explicit.destination.collectionId, inbox.id);

    await api("/api/preferences", {
      body: JSON.stringify({
        captureDestination: { collectionId: "missing-collection", projectId },
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "PATCH",
    });
    const missing = await jsonBody(await api("/api/shots", {
      body: JSON.stringify({
        id: "missing_dest_session",
        image: VALID_PNG,
        page: { title: "Missing dest", url: "https://example.test/missing" },
        pins: [],
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(missing.destination));
    assert.equal(missing.destination.collectionId, inbox.id);

    const unknown = await jsonBody(await api("/api/preferences", {
      body: JSON.stringify({ unknownKey: true }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "PATCH",
    }));
    assert.equal("unknownKey" in unknown, false);
    assert.deepEqual(unknown.captureDestination, { collectionId: "missing-collection", projectId });
  });

  test("round-trips autoCaptureDestination in memory without touching the other preferences", async () => {
    assert.equal((await register(identityA)).status, 201);
    assert.equal((await register(identityB)).status, 201);
    const patch = (identity: typeof identityA, body: Record<string, unknown>) => api("/api/preferences", {
      body: JSON.stringify(body),
      headers: identityHeaders(identity, { "content-type": "application/json" }),
      method: "PATCH",
    }).then(jsonBody);
    const read = (identity: typeof identityA) => api("/api/preferences", { headers: identityHeaders(identity) }).then(jsonBody);

    assert.equal((await read(identityA)).autoCaptureDestination, false);
    assert.equal((await patch(identityA, { autoCaptureDestination: true })).autoCaptureDestination, true);
    assert.equal((await read(identityA)).autoCaptureDestination, true);
    assert.equal((await read(identityB)).autoCaptureDestination, false);
    const partial = await patch(identityA, { copyOnFinishBatch: "link" });
    assert.equal(partial.autoCaptureDestination, true);
    assert.equal(partial.copyOnFinishBatch, "link");
    const off = await patch(identityA, { autoCaptureDestination: false });
    assert.equal(off.autoCaptureDestination, false);
    assert.equal(off.copyOnFinishBatch, "link");
    assert.equal((await read(identityA)).autoCaptureDestination, false);
  });

  test("keeps the automatic-filing mark in memory on edits and clears it on moves", async () => {
    const web = await seedCloudWebSessionForTests({ email: "filing@example.test", plan: "pro" }, TEST_ENV);
    const call = async (path: string, init: { body?: unknown; method?: string } = {}) => {
      const response = await api(path, {
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        headers: { cookie: web.cookie, "content-type": "application/json", origin: "https://pinar.test" },
        method: init.method || "GET",
      });
      return { body: await jsonBody(response), status: response.status };
    };
    const project = (await call("/api/projects", { body: { name: "Filing" }, method: "POST" })).body.project as { id: string };
    const collection = async (name: string) => (
      (await call(`/api/projects/${project.id}/collections`, { body: { name }, method: "POST" })).body.collection as { id: string }
    ).id;
    const review = await collection("Review");
    const ready = await collection("Ready");
    const autoFiled = (collectionId: string): Session => sessionFromCapture(parseVisualCapture({
      captureId: "mem_auto",
      createdAt: "2026-10-17T00:00:00.000Z",
      page: { title: "Auto filed", url: "https://example.test/auto" },
      pins: [{ comment: "auto note", kind: "element", number: 1 }],
      screenshot: { missing: true },
    }, "mem_auto"), {
      byteSize: 1,
      collectionId,
      filedBy: "auto",
      id: "mem_auto",
      includeScreenshot: false,
      plan: "pro",
      position: 0,
      shotUrl: null,
      userId: web.accountId,
    });
    const mark = async () => {
      const read = await call("/api/sessions/mem_auto");
      assert.equal(read.status, 200);
      return (read.body.session as Session).filedBy ?? null;
    };

    await persistSession(TEST_ENV, autoFiled(review));
    assert.equal(await mark(), "auto");
    const listed = (await call(`/api/history?collectionId=${review}`)).body.sessions as Session[];
    assert.equal(listed[0]?.filedBy, "auto");
    const pinId = String(listed[0]?.pins[0]?.pinId);

    assert.equal((await call(`/api/sessions/mem_auto/pins/${encodeURIComponent(pinId)}`, {
      body: { comment: "edited note" },
      method: "PATCH",
    })).status, 200);
    assert.equal((await call(`/api/sessions/mem_auto/pins/${encodeURIComponent(pinId)}/comments`, {
      body: { body: "a comment" },
      method: "POST",
    })).status, 200);
    assert.equal((await call("/api/sessions/mem_auto", { body: { reproduction: null }, method: "PATCH" })).status, 200);
    assert.equal(await mark(), "auto");

    const moved = await call("/api/sessions/mem_auto/move", { body: { collectionId: ready }, method: "POST" });
    assert.equal(moved.status, 200);
    assert.equal(Object.hasOwn(moved.body.session as Session, "filedBy"), false);
    assert.equal(await mark(), null);

    await persistSession(TEST_ENV, autoFiled(ready));
    assert.equal(await mark(), "auto");
    assert.equal((await call(`/api/collections/${ready}`, { method: "DELETE" })).status, 200);
    assert.equal(await mark(), null);
    assert.notEqual(((await call("/api/sessions/mem_auto")).body.session as Session).collectionId, ready);
  });

  test("in memory, an edit keeps a re-save into another collection that lands while it reads its body (keepPlacement)", async () => {
    const web = await seedCloudWebSessionForTests({ email: "placement@example.test", plan: "pro" }, TEST_ENV);
    const headers = { cookie: web.cookie, "content-type": "application/json", origin: "https://pinar.test" };
    const call = async (path: string, init: { body?: unknown; method?: string } = {}) => {
      const response = await api(path, {
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        headers,
        method: init.method || "GET",
      });
      return { body: await jsonBody(response), status: response.status };
    };
    const project = (await call("/api/projects", { body: { name: "Placement" }, method: "POST" })).body.project as { id: string };
    const collection = async (name: string) => (
      (await call(`/api/projects/${project.id}/collections`, { body: { name }, method: "POST" })).body.collection as { id: string }
    ).id;
    const from = await collection("From");
    const to = await collection("To");
    await persistSession(TEST_ENV, sessionFromCapture(parseVisualCapture({
      captureId: "mem_place",
      createdAt: "2026-10-17T00:00:00.000Z",
      page: { title: "Placement", url: "https://example.test/placement" },
      pins: [{ comment: "first", kind: "element", number: 1 }],
      screenshot: { missing: true },
    }, "mem_place"), {
      byteSize: 1,
      collectionId: from,
      filedBy: "auto",
      id: "mem_place",
      includeScreenshot: false,
      plan: "pro",
      position: 0,
      shotUrl: null,
      userId: web.accountId,
    }));
    // A session already in To, so a re-save there gets another position.
    await persistSession(TEST_ENV, sessionFromCapture(parseVisualCapture({
      captureId: "mem_filler",
      createdAt: "2026-10-16T00:00:00.000Z",
      page: { title: "Filler", url: "https://example.test/filler" },
      pins: [{ comment: "filler", kind: "element", number: 1 }],
      screenshot: { missing: true },
    }, "mem_filler"), {
      byteSize: 1,
      collectionId: to,
      id: "mem_filler",
      includeScreenshot: false,
      plan: "pro",
      position: 0,
      shotUrl: null,
      userId: web.accountId,
    }));
    const read = async () => (await call("/api/sessions/mem_place")).body.session as Session;
    const pinId = String((await read()).pins[0]?.pinId);

    // Both routes read the session, then wait for the body: the body is held
    // until a re-save by POST /api/history (a capture write, which places the
    // session and replaces its in-memory entry) has moved it. The move route
    // edits the entry in place, so it would not exercise the stale read.
    const heldEdit = (path: string, body: unknown) => {
      let reading!: () => void;
      const started = new Promise<void>((resolve) => {
        reading = resolve;
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          reading();
          await gate;
          controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
          controller.close();
        },
      }, { highWaterMark: 0 });
      const response = api(path, { body: stream, duplex: "half", headers, method: "PATCH" } as RequestInit);
      return { release, response, started };
    };
    const raced = async (path: string, body: unknown, target: string, batchId: string | null) => {
      const before = await read();
      const edit = heldEdit(path, body);
      await edit.started;
      const resaved = await call("/api/history", {
        body: {
          collectionId: target,
          createdAt: "2026-10-17T00:00:00.000Z",
          id: "mem_place",
          page: { title: "Placement", url: "https://example.test/placement" },
          pins: [{ comment: "first", number: 1 }],
          ...(batchId ? { batch: { id: batchId, label: "Batch", startedAt: "2026-10-17T00:00:00.000Z" } } : {}),
        },
        method: "POST",
      });
      assert.equal(resaved.status, 201, JSON.stringify(resaved.body));
      const moved = await read();
      assert.equal(moved.collectionId, target);
      assert.notEqual(moved.position, before.position, "the re-save changes the position too");
      edit.release();
      const response = await edit.response;
      assert.equal(response.status, 200, await response.clone().text());
      const after = await read();
      assert.equal(after.collectionId, target, "the move survives the edit");
      assert.equal(after.position, moved.position);
      assert.equal(Object.hasOwn(after, "filedBy"), false, "the move's cleared mark survives too");
      assert.equal((after as Session & { batchId?: string | null }).batchId ?? null, batchId, "the re-save's batch survives too");
      return after;
    };

    const noted = await raced(`/api/sessions/mem_place/pins/${encodeURIComponent(pinId)}`, { comment: "edited note" }, to, "mem_place_batch");
    assert.equal(noted.pins[0]?.comment, "edited note");
    const diagnosis = {
      acceptedAt: "2026-10-17T00:00:00.000Z",
      cause: "Flex container lacks align-items",
      confidence: "high",
      fix: ".row { align-items: center; }",
      properties: ["align-items"],
      version: 1,
    };
    const patched = await raced("/api/sessions/mem_place", { pins: [{ diagnosis, pinId }] }, from, null);
    assert.equal(patched.pins[0]?.diagnosis?.cause, "Flex container lacks align-items");
    assert.equal(patched.pins[0]?.comment, "edited note");
  });

  test("in memory, an edit of a session deleted while it reads its body answers 404 and brings nothing back (keepPlacement)", async () => {
    const web = await seedCloudWebSessionForTests({ email: "deleted@example.test", plan: "pro" }, TEST_ENV);
    const headers = { cookie: web.cookie, "content-type": "application/json", origin: "https://pinar.test" };
    const project = (await jsonBody(await api("/api/projects", { body: JSON.stringify({ name: "Deleted" }), headers, method: "POST" }))).project as { id: string };
    const collection = (await jsonBody(await api(`/api/projects/${project.id}/collections`, {
      body: JSON.stringify({ name: "Kept" }),
      headers,
      method: "POST",
    }))).collection as { id: string };
    const stored = (id: string) => sessionFromCapture(parseVisualCapture({
      captureId: id,
      createdAt: "2026-10-17T00:00:00.000Z",
      page: { title: "Doomed", url: "https://example.test/doomed" },
      pins: [{ comment: "first", kind: "element", number: 1 }],
      screenshot: { missing: true },
    }, id), {
      byteSize: 1,
      collectionId: collection.id,
      id,
      includeScreenshot: false,
      plan: "pro",
      position: 0,
      shotUrl: null,
      userId: web.accountId,
    });

    // Both routes read the session, then wait for the body: it is held until
    // DELETE /api/history/:id has removed the session.
    const raced = async (id: string, path: string, body: unknown) => {
      await persistSession(TEST_ENV, stored(id));
      let reading!: () => void;
      const started = new Promise<void>((resolve) => {
        reading = resolve;
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          reading();
          await gate;
          controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
          controller.close();
        },
      }, { highWaterMark: 0 });
      const response = api(path, { body: stream, duplex: "half", headers, method: "PATCH" } as RequestInit);
      await started;
      assert.equal((await api(`/api/history/${id}`, { headers, method: "DELETE" })).status, 200);
      release();
      const answered = await response;
      assert.equal(answered.status, 404);
      assert.deepEqual(await answered.json(), { error: "Session not found" });
      assert.equal((await api(`/api/sessions/${id}`, { headers })).status, 404, "the session is not brought back");
    };
    await raced("mem_doomed_note", "/api/sessions/mem_doomed_note/pins/mem_doomed_note%3Ap1", { comment: "too late" });
    await raced("mem_doomed_patch", "/api/sessions/mem_doomed_patch", { reproduction: null });

    // persistSession itself: no entry, or another owner's entry, is not written.
    assert.equal(await persistSession(TEST_ENV, stored("mem_never"), null, { keepPlacement: true }), false);
    assert.equal((await api("/api/sessions/mem_never", { headers })).status, 404);
    await persistSession(TEST_ENV, stored("mem_owned"));
    const foreign = { ...stored("mem_owned"), page: { title: "Theirs", url: "https://example.test/theirs" }, userId: "usr_someone_else" };
    assert.equal(await persistSession(TEST_ENV, foreign, null, { keepPlacement: true }), false);
    const kept = (await jsonBody(await api("/api/sessions/mem_owned", { headers }))).session as Session;
    assert.equal(kept.page.title, "Doomed");
  });

  test("expires extension codes, validates origins and constrains returnTo", async () => {
    setCloudNowForTests("2026-08-16T12:00:00.000Z");
    await register(identityA);
    const created = await jsonBody(await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    }));
    assert.equal((await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA, { origin: "https://attacker.test" }),
      method: "POST",
    })).status, 403);
    assert.equal((await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA, { origin: "chrome-extension://attacker" }),
      method: "POST",
    })).status, 403);
    assert.equal((await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA, { origin: TEST_ENV.EXTENSION_ORIGIN || "" }),
      method: "POST",
    })).status, 201);

    setCloudNowForTests("2026-08-16T12:05:01.000Z");
    assert.equal((await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: created.code }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 400);

    setCloudNowForTests("2026-08-16T12:06:00.000Z");
    const fresh = await jsonBody(await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    }));
    const exchange = await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: fresh.code, returnTo: "//attacker.test" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    assert.equal((await jsonBody(exchange)).redirectTo, "/app");
  });

  test("invalidates earlier unused extension codes when another code is created", async () => {
    await register(identityA);
    const first = await jsonBody(await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    }));
    const second = await jsonBody(await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    }));

    assert.notEqual(first.code, second.code);
    // Mutation captured: retaining the previous unused code makes this exchange succeed.
    assert.equal((await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: first.code }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 400);
    assert.equal((await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: second.code }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 200);
  });

  test("removes consumed extension codes and expired web sessions during cleanup", async () => {
    setCloudNowForTests("2026-08-16T12:00:00.000Z");
    await register(identityA);
    const created = await jsonBody(await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    }));
    assert.equal((await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: created.code }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 200);

    setCloudNowForTests("2026-09-16T12:00:01.000Z");
    const result = await cleanupOldRecords({});

    // Mutation captured: omitting either auth-table cleanup leaves its count at zero.
    assert.equal(result.deletedExtensionCodeCount, 1);
    assert.equal(result.deletedWebSessionCount, 1);
  });

  test("keeps Free cloud captures for 30 days even when cleanup requests a shorter window", async () => {
    setCloudNowForTests("2026-09-01T12:00:00.000Z");
    assert.equal((await register(identityA)).status, 201);
    assert.equal((await upload(identityA, "free_retention_30_days", "Free retention", "2026-09-01T12:00:00.000Z")).status, 201);

    setCloudNowForTests("2026-09-30T12:00:00.000Z");
    assert.equal((await cleanupOldRecords({}, 7)).deletedCount, 0);
    assert.equal((await api("/api/sessions/free_retention_30_days", {
      headers: identityHeaders(identityA),
    })).status, 200);

    setCloudNowForTests("2026-10-01T12:00:01.000Z");
    assert.equal((await cleanupOldRecords({})).deletedCount, 1);
    assert.equal((await api("/api/sessions/free_retention_30_days", {
      headers: identityHeaders(identityA),
    })).status, 404);
  });

  test("cleans D1 auth records without touching capture objects in R2", async () => {
    type FakeStatement = {
      all(): Promise<{ results: Record<string, unknown>[] }>;
      bind(...values: unknown[]): FakeStatement;
      first(): Promise<Record<string, unknown> | null>;
      query: string;
      run(): Promise<unknown>;
      values: unknown[];
    };
    const batchedStatements: FakeStatement[] = [];
    const db = {
      async batch(statements: FakeStatement[]) {
        batchedStatements.push(...statements);
        return [{ meta: { changes: 2 } }, { meta: { changes: 3 } }, { meta: { changes: 4 } }, { meta: { changes: 5 } }];
      },
      prepare(query: string) {
        const statement: FakeStatement = {
          async all() { return { results: [] }; },
          bind(...values: unknown[]) { statement.values = values; return statement; },
          async first() { return null; },
          query,
          async run() { return { meta: { changes: 0 } }; },
          values: [],
        };
        return statement;
      },
    };
    const bucket = bucketBinding();
    setCloudNowForTests("2026-09-16T12:00:01.000Z");

    const result = await cleanupOldRecords({
      DB: db,
      PINAR_BUCKET: bucket.binding,
    } as unknown as CloudEnv);

    assert.equal(result.deletedExtensionCodeCount, 2);
    assert.equal(result.deletedWebSessionCount, 3);
    // The assistant cleanup batches its own four DELETEs; the fake returns
    // changes 5 for the fourth statement of every batch, so the count must
    // come from the threads DELETE, not the receipts (changes 2), the
    // proposals (changes 3) or the messages (changes 4) DELETEs.
    assert.equal(result.assistantThreads, 5);
    assert.deepEqual(bucket.deletedKeys, []);
    assert.deepEqual(batchedStatements.map((statement) => statement.query), [
      "DELETE FROM extension_codes WHERE expires_at <= ? OR used_at IS NOT NULL",
      "DELETE FROM web_sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)",
      "DELETE FROM assistant_proposal_receipts WHERE proposal_id IN (SELECT id FROM assistant_proposals WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?))",
      "DELETE FROM assistant_proposals WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?)",
      "DELETE FROM assistant_messages WHERE thread_id IN (SELECT id FROM assistant_threads WHERE updated_at < ?)",
      "DELETE FROM assistant_threads WHERE updated_at < ?",
    ]);
  });

  test("rate limits temporary extension codes by installation and IP", async () => {
    await register(identityA);
    for (let index = 0; index < 10; index += 1) {
      assert.equal((await api("/api/auth/extension-codes", {
        headers: identityHeaders(identityA, { "cf-connecting-ip": "192.0.2.10" }),
        method: "POST",
      })).status, 201);
    }
    assert.equal((await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA, { "cf-connecting-ip": "192.0.2.10" }),
      method: "POST",
    })).status, 429);
  });

  test("does not reveal blocked disposable signups and rejects a sixth email-code attempt", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    seedCloudAccountForTests({ email: "paid@example.test", plan: "pro" });
    const known = await requestEmailCode("paid@example.test", env);
    const unknown = await requestEmailCode("unknown@mailinator.com", env);
    const subdomain = await requestEmailCode("unknown@sub.mailinator.com", env);
    assert.equal(known.status, 202);
    assert.equal(subdomain.status, 202);
    assert.equal(unknown.status, 202);
    assert.deepEqual(await jsonBody(known), await jsonBody(unknown));
    assert.equal(mail.codes.length, 1);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      assert.equal((await verifyEmailCode("paid@example.test", "000000", env)).status, 400);
    }
    const locked = await verifyEmailCode("paid@example.test", mail.codes[0], env);
    assert.equal(locked.status, 400);
    assert.equal(locked.headers.get("set-cookie"), null);
  });

  test("answers each refused email code with a stable code and the same compatible error", async () => {
    // ARRANGE
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    await requestEmailCode("wrong@studio.example", env);
    const wrongCode = mail.codes[0] === "000000" ? "111111" : "000000";

    // ACT
    const wrong = await verifyEmailCode("wrong@studio.example", wrongCode, env);
    const malformed = await verifyEmailCode("wrong@studio.example", "12ab", env);

    // ASSERT
    for (const response of [wrong, malformed]) {
      assert.equal(response.status, 400);
      assert.deepEqual(await jsonBody(response), { code: "invalid_code", error: "Invalid or expired code" });
    }
  });

  test("answers code_expired once the challenge expired", async () => {
    // ARRANGE
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    setCloudNowForTests("2026-10-28T12:00:00.000Z");
    try {
      await requestEmailCode("late@studio.example", env);
      setCloudNowForTests("2026-10-28T12:10:01.000Z");

      // ACT
      const response = await verifyEmailCode("late@studio.example", mail.codes[0], env);

      // ASSERT
      assert.equal(response.status, 400);
      assert.deepEqual(await jsonBody(response), { code: "code_expired", error: "Invalid or expired code" });
    } finally {
      setCloudNowForTests(null);
    }
  });

  test("answers too_many_attempts after five wrong codes, even for the right one", async () => {
    // ARRANGE
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    await requestEmailCode("guess@studio.example", env);
    const wrongCode = mail.codes[0] === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < 5; attempt += 1) await verifyEmailCode("guess@studio.example", wrongCode, env);

    // ACT
    const response = await verifyEmailCode("guess@studio.example", mail.codes[0], env);

    // ASSERT
    assert.equal(response.status, 400);
    assert.deepEqual(await jsonBody(response), { code: "too_many_attempts", error: "Invalid or expired code" });
  });

  test("answers a wrong code the same on an expired, a locked and a missing challenge", async () => {
    // ARRANGE
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    const wrongFor = (code: string) => code === "000000" ? "111111" : "000000";
    setCloudNowForTests("2026-10-28T12:00:00.000Z");
    try {
      await requestEmailCode("locked@studio.example", env);
      for (let attempt = 0; attempt < 6; attempt += 1) await verifyEmailCode("locked@studio.example", wrongFor(mail.codes[0]), env);
      await requestEmailCode("late@studio.example", env);
      setCloudNowForTests("2026-10-28T12:10:01.000Z");

      // ACT
      const responses = [
        await verifyEmailCode("locked@studio.example", wrongFor(mail.codes[0]), env),
        await verifyEmailCode("late@studio.example", wrongFor(mail.codes[1]), env),
        await verifyEmailCode("nobody@studio.example", "123456", env),
      ];

      // ASSERT
      const answers = await Promise.all(responses.map(async (response) => ({ body: await jsonBody(response), status: response.status })));
      assert.deepEqual(answers, Array(3).fill({ body: { code: "invalid_code", error: "Invalid or expired code" }, status: 400 }));
    } finally {
      setCloudNowForTests(null);
    }
  });

  test("answers a disposable address the same with or without an account, even with the right code", async () => {
    // ARRANGE
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    const wrongFor = (code: string) => code === "000000" ? "111111" : "000000";
    const answer = async (email: string, code: string) => {
      const json = await verifyEmailCode(email, code, env);
      const form = await emailForm("/api/auth/email-codes/verify", { code, email }, env);
      return { body: await jsonBody(json), cookies: form.headers.getSetCookie(), location: formLocation(form).href, status: json.status };
    };
    seedCloudAccountForTests({ email: "locked@mailinator.com", plan: "free" });
    seedCloudAccountForTests({ email: "late@mailinator.com", plan: "free" });
    setCloudNowForTests("2026-10-28T12:00:00.000Z");
    try {
      await requestEmailCode("locked@mailinator.com", env);
      await requestEmailCode("late@mailinator.com", env);
      await requestEmailCode("ghost@mailinator.com", env);
      for (let attempt = 0; attempt < 5; attempt += 1) await verifyEmailCode("locked@mailinator.com", wrongFor(mail.codes[0]), env);

      // ACT
      const locked = await answer("Locked@Mailinator.com", mail.codes[0]);
      const lockedGhost = await answer("ghost@mailinator.com", mail.codes[0]);
      setCloudNowForTests("2026-10-28T12:10:01.000Z");
      const expired = await answer("LATE@mailinator.com", mail.codes[1]);
      const expiredGhost = await answer("ghost@mailinator.com", mail.codes[1]);

      // ASSERT
      assert.equal(mail.codes.length, 2);
      const generic = {
        body: { code: "invalid_code", error: "Invalid or expired code" },
        cookies: [],
        location: "https://pinar.test/sign-in?returnTo=%2Fapp&step=verify&error=invalid_code",
        status: 400,
      };
      assert.deepEqual([locked, lockedGhost, expired, expiredGhost], Array(4).fill(generic));
    } finally {
      setCloudNowForTests(null);
    }
  });

  test("answers rate_limited when the email-code limiters refuse", async () => {
    // ARRANGE
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    for (let count = 0; count < 5; count += 1) await requestEmailCode("busy@studio.example", env);
    for (let count = 0; count < 10; count += 1) await verifyEmailCode("busy@studio.example", "000000", env);

    // ACT
    const requested = await requestEmailCode("busy@studio.example", env);
    const verified = await verifyEmailCode("busy@studio.example", "000000", env);

    // ASSERT
    for (const response of [requested, verified]) {
      assert.equal(response.status, 429);
      assert.deepEqual(await jsonBody(response), { code: "rate_limited", error: "Too many requests" });
    }
  });

  test("answers invalid_request_origin when a mutation comes from an origin the server does not allow", async () => {
    // ARRANGE
    const unofficial = { "content-type": "application/json", origin: "chrome-extension://unofficialextensionid" };

    // ACT
    const signIn = await api("/api/auth/email-codes", {
      body: JSON.stringify({ email: "person@studio.example" }),
      headers: unofficial,
      method: "POST",
    });
    const agentKeys = await api("/api/agent-keys", { body: "{}", headers: { "content-type": "application/json" }, method: "POST" });

    // ASSERT
    for (const response of [signIn, agentKeys]) {
      assert.equal(response.status, 403);
      assert.deepEqual(await jsonBody(response), { code: "invalid_request_origin", error: "Invalid request origin" });
    }
  });

  test("answers 503 email_delivery_failed when the email cannot be sent and drops the challenge", async () => {
    const mail = failingEmailBinding("E_RECIPIENT_SUPPRESSED");
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    const email = "person@hotmail.example";
    let response: Response | undefined;
    const errors = await capturedLines("error", async () => {
      response = await requestEmailCode(email, env);
    });
    assert.ok(response);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await jsonBody(response);
    assert.equal(body.code, "email_delivery_failed");
    assert.equal(typeof body.error, "string");
    assert.equal(mail.codes.length, 1);
    // The challenge is gone: the code that never arrived cannot sign in.
    assert.equal((await verifyEmailCode(email, mail.codes[0], env)).status, 400);

    const line = errors.find((item) => item.includes("email_code_delivery_failed"));
    assert.ok(line);
    const logged = JSON.parse(line);
    assert.equal(logged.message, "email_code_delivery_failed");
    assert.equal(logged.errorCode, "E_RECIPIENT_SUPPRESSED");
    assert.equal(logged.recipientDomain, "hotmail.example");
    assert.match(String(logged.challengeId), /^emc_/);
    assert.ok(!line.includes(email));
    assert.ok(!line.includes(mail.codes[0]));
  });

  test("answers the same delivery failure with or without an account", async () => {
    const mail = failingEmailBinding(null);
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    seedCloudAccountForTests({ email: "member@example.test", plan: "pro" });
    let known: Response | undefined;
    let unknown: Response | undefined;
    const errors = await capturedLines("error", async () => {
      known = await requestEmailCode("member@example.test", env);
      unknown = await requestEmailCode("stranger@example.test", env);
    });
    assert.ok(known && unknown);
    assert.equal(known.status, unknown.status);
    assert.deepEqual(await jsonBody(known), await jsonBody(unknown));
    assert.deepEqual(errors.map((item) => JSON.parse(item).errorCode), [null, null]);
  });

  test("logs a sent code without the address or the code", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    const email = "logged@studio.example";
    let response: Response | undefined;
    const logs = await capturedLines("log", async () => {
      response = await requestEmailCode(email, env);
    });
    assert.ok(response);
    assert.equal(response.status, 202);
    assert.deepEqual(await jsonBody(response), { accepted: true, expiresInSeconds: 600 });
    const line = logs.find((item) => item.includes("email_code_sent"));
    assert.ok(line);
    const logged = JSON.parse(line);
    assert.equal(logged.messageId, "test-1");
    assert.equal(logged.recipientDomain, "studio.example");
    assert.match(String(logged.challengeId), /^emc_/);
    assert.ok(!line.includes(email));
    assert.ok(!line.includes(mail.codes[0]));
  });

  test("reports a missing email binding only in a deployed environment", async () => {
    const email = "nobody@studio.example";
    for (const deployment of ["staging", "production"] as const) {
      resetCloudMemoryStateForTests();
      let response: Response | undefined;
      const errors = await capturedLines("error", async () => {
        response = await requestEmailCode(email, { ...TEST_ENV, DEPLOYMENT_ENV: deployment, EMAIL: undefined });
      });
      assert.ok(response);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal((await jsonBody(response)).code, "email_not_configured");
      assert.ok(errors.some((item) => item.includes("email_code_not_configured") && !item.includes(email)));
    }
    resetCloudMemoryStateForTests();
    const local = await requestEmailCode(email, { ...TEST_ENV, DEPLOYMENT_ENV: undefined, EMAIL: undefined });
    assert.equal(local.status, 202);
  });

  test("creates a Free account only after verifying a custom-domain email", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    const email = "person@studio.example";
    assert.equal((await requestEmailCode(email, env)).status, 202);
    assert.equal(mail.codes.length, 1);
    assert.equal((await verifyEmailCode(email, "000000", env)).status, 400);
    const response = await verifyEmailCode(email, mail.codes[0], env);
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie")?.split(";", 1)[0] || "";
    const session = await jsonBody(await api("/api/auth/session", {
      headers: { cookie },
    }, env));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.kind, "account");
    assert.equal(session.session.plan, "free");
    assert.equal(session.session.email, email);
    assert.equal((await verifyEmailCode(email, mail.codes[0], env)).status, 400);
    await requestEmailCode(email, env);
    assert.equal(mail.codes.length, 2);
  });

  test("grants standard Pro entitlements to a verified complimentary account ID", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    const email = "owner@example.test";
    assert.equal((await requestEmailCode(email, env)).status, 202);
    assert.equal((await api("/api/account/entitlements", {}, env)).status, 401);
    const verified = await verifyEmailCode(email, mail.codes[0], env);
    assert.equal(verified.status, 200);
    const cookie = verified.headers.get("set-cookie")?.split(";", 1)[0] || "";
    const freeSession = await jsonBody(await api("/api/auth/session", { headers: { cookie } }, env));
    assert.ok(isRecord(freeSession.session));
    assert.equal(freeSession.session.plan, "free");
    const userId = freeSession.session.userId;
    assert.equal(typeof userId, "string");
    const grantedEnv = runtimeEnv({ ...env, COMPLIMENTARY_PRO_USER_IDS: `usr_other, ${userId}` });
    const session = await jsonBody(await api("/api/auth/session", { headers: { cookie } }, grantedEnv));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.plan, "pro");
    assert.equal(session.session.billingAvailable, false);
    const entitlements = await jsonBody(await api("/api/account/entitlements", { headers: { cookie } }, grantedEnv));
    assert.equal(entitlements.plan, "pro");
    assert.ok(isRecord(entitlements.aiCredits));
    assert.equal(entitlements.aiCredits.balance, 500);
    assert.ok(isRecord(entitlements.storage));
    assert.equal(entitlements.storage.baseBytes, PAID_STORAGE_BYTES);

    const downgraded = await jsonBody(await api("/api/auth/session", { headers: { cookie } }, env));
    assert.ok(isRecord(downgraded.session));
    assert.equal(downgraded.session.plan, "free");
  });

  test("keeps a complimentary Pro grant when Stripe cancels a subscription", async () => {
    const mail = emailBinding();
    const userId = "usr_complimentary_owner";
    const env: CloudEnv = {
      ...TEST_ENV,
      COMPLIMENTARY_PRO_USER_IDS: userId,
      EMAIL: mail.binding,
      STRIPE_WEBHOOK_SECRET: "whsec_complimentary_test",
    };
    seedCloudAccountForTests({
      email: "owner@example.test",
      id: userId,
      plan: "pro",
      stripeCustomerId: "cus_complimentary",
      stripeSubscriptionId: "sub_complimentary",
    });
    await requestEmailCode("owner@example.test", env);
    const verified = await verifyEmailCode("owner@example.test", mail.codes[0], env);
    const cookie = verified.headers.get("set-cookie")?.split(";", 1)[0] || "";
    assert.equal((await postStripeWebhook({
      created: Math.floor(Date.now() / 1000),
      data: { object: { customer: "cus_complimentary", id: "sub_complimentary", status: "canceled" } },
      id: "evt_complimentary_canceled",
      type: "customer.subscription.deleted",
    }, env)).status, 200);
    const session = await jsonBody(await api("/api/auth/session", { headers: { cookie } }, env));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.plan, "pro");
  });

  test("hosted Cloud requires verified email before an installation can save", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, DEPLOYMENT_ENV: "production", EMAIL: mail.binding };
    assert.equal((await api("/api/installations", {
      body: JSON.stringify({
        installationId: identityA.id,
        installationToken: identityA.token,
        legalAcceptance: REMOTE_FREE_LEGAL_ACCEPTANCE,
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }, env)).status, 201);
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "anonymous_capture",
        image: VALID_PNG,
        page: { title: "Before login", url: "https://example.test" },
        pins: [],
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }, env)).status, 401);
    assert.equal(await authorizeCloudAppRequest(new Request("https://pinar.test/app", {
      headers: identityHeaders(identityA),
    }), env), false);
    assert.equal((await api("/api/auth/extension-codes", {
      headers: identityHeaders(identityA),
      method: "POST",
    }, env)).status, 410);
    assert.equal((await api("/api/auth/extension-codes/exchange", {
      body: JSON.stringify({ code: "ABCDEFGH" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }, env)).status, 410);

    const email = "free@studio.example";
    await requestEmailCode(email, env);
    const unregistered = await verifyEmailCode(email, mail.codes[0], env, identityB, false);
    assert.equal(unregistered.status, 403);
    assert.equal((await jsonBody(unregistered)).code, "account_registration_required");
    assert.equal((await verifyEmailCode(email, mail.codes[0], env)).status, 200);
    await requestEmailCode(email, env);
    const verified = await verifyEmailCode(email, mail.codes.at(-1) || "", env, identityB, false);
    assert.equal(verified.status, 200);
    const body = await jsonBody(verified);
    assert.ok(isRecord(body.session));
    assert.equal(body.session.kind, "account");
    assert.equal(body.session.plan, "free");
    assert.ok(isRecord(body.device));
    assert.equal(typeof body.device.token, "string");
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "verified_capture",
        image: VALID_PNG,
        page: { title: "After login", url: "https://example.test" },
        pins: [],
      }),
      headers: {
        authorization: `Bearer ${body.device.token}`,
        "content-type": "application/json",
      },
      method: "POST",
    }, env)).status, 201);

    await requestEmailCode(email, env);
    const repeated = await verifyEmailCode(email, mail.codes.at(-1) || "", env, identityB, false);
    assert.equal(repeated.status, 200);
    assert.ok(isRecord((await jsonBody(repeated)).device));
  });

  test("requires current policies on first activation and reuses acceptance on later logins", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    seedCloudAccountForTests({ email: "owner@example.test", plan: "pro" });
    await requestEmailCode("OWNER@example.test", env);
    const required = await verifyEmailCode("owner@example.test", mail.codes[0], env, undefined, false);
    assert.equal(required.status, 428);
    assert.deepEqual(await jsonBody(required), {
      acceptableUseUrl: "/legal/acceptable-use",
      code: "legal_acceptance_required",
      error: "Current legal acceptance is required",
      privacyUrl: "/legal/privacy",
      termsUrl: "/legal/terms",
      version: CURRENT_LEGAL_VERSION,
    });
    assert.equal(required.headers.get("set-cookie"), null);
    const extensionWithoutWebsiteAcceptance = await verifyEmailCode("owner@example.test", mail.codes[0], env, identityB, false);
    assert.equal(extensionWithoutWebsiteAcceptance.status, 428);
    assert.equal((await jsonBody(extensionWithoutWebsiteAcceptance)).code, "legal_acceptance_required");

    const response = await verifyEmailCode("owner@example.test", mail.codes[0], env);
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie")?.split(";", 1)[0] || "";
    assert.match(cookie, /^pinar_session=pws_/);
    const session = await jsonBody(await api("/api/auth/session", { headers: { cookie } }, env));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.kind, "account");
    assert.equal(session.session.plan, "pro");
    assert.equal((await verifyEmailCode("owner@example.test", mail.codes[0], env)).status, 400);

    await requestEmailCode("owner@example.test", env);
    const extensionAfterWebsiteAcceptance = await verifyEmailCode("owner@example.test", mail.codes.at(-1) || "", env, identityB, false);
    assert.equal(extensionAfterWebsiteAcceptance.status, 200);
    await requestEmailCode("owner@example.test", env);
    const laterLogin = await verifyEmailCode("owner@example.test", mail.codes.at(-1) || "", env, undefined, false);
    assert.equal(laterLogin.status, 200);
    const entitlements = await jsonBody(await api("/api/account/entitlements", {
      headers: { cookie: laterLogin.headers.get("set-cookie")?.split(";", 1)[0] || "" },
    }, env));
    assert.ok(isRecord(entitlements.legalAcceptance));
    assert.equal(entitlements.legalAcceptance.source, "account");
    assert.equal(entitlements.legalAcceptance.termsVersion, CURRENT_LEGAL_VERSION);
  });

  test("expires email codes after ten minutes", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    setCloudNowForTests("2026-08-16T12:00:00.000Z");
    seedCloudAccountForTests({ email: "expires@example.test", plan: "pro" });
    await requestEmailCode("expires@example.test", env);
    setCloudNowForTests("2026-08-16T12:10:01.000Z");
    const response = await verifyEmailCode("expires@example.test", mail.codes[0], env);
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("set-cookie"), null);
  });

  test("atomically migrates a Free tree before issuing a device token", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    await register(identityA);
    const project = await jsonBody(await api("/api/projects", {
      body: JSON.stringify({ name: "Website" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }, env));
    assert.ok(isRecord(project.project));
    const projectId = String(project.project.id);
    const collection = await jsonBody(await api(`/api/projects/${projectId}/collections`, {
      body: JSON.stringify({ name: "Review" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }, env));
    assert.ok(isRecord(collection.collection));
    const collectionId = String(collection.collection.id);
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({ collectionId, id: "migrated_session", image: VALID_PNG, page: {}, pins: [] }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }, env)).status, 201);

    seedCloudAccountForTests({ email: "migrate@example.test", plan: "pro" });
    await requestEmailCode("migrate@example.test", env);
    const verified = await verifyEmailCode("migrate@example.test", mail.codes[0], env, identityA);
    assert.equal(verified.status, 200);
    const verifiedBody = await jsonBody(verified);
    assert.ok(isRecord(verifiedBody.device));
    const deviceToken = String(verifiedBody.device.token);
    assert.match(deviceToken, /^pdt_/);

    const deviceHeaders = { authorization: `Bearer ${deviceToken}` };
    const tree = await jsonBody(await api("/api/project-tree", { headers: deviceHeaders }, env));
    assert.ok(isRecord(tree.tree));
    assert.ok(Array.isArray(tree.tree.projects));
    assert.equal(tree.tree.projects.some((item) => isRecord(item) && item.id === projectId), true);
    const migratedProject = tree.tree.projects.find((item) => isRecord(item) && item.id === projectId);
    assert.ok(isRecord(migratedProject));
    assert.ok(Array.isArray(migratedProject.collections));
    assert.equal(migratedProject.collections.some((item) => isRecord(item) && item.id === collectionId), true);
    assert.equal((await api("/api/project-tree", { headers: identityHeaders(identityA) }, env)).status, 401);
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({ id: "account_capture", image: VALID_PNG, page: {}, pins: [] }),
      headers: { ...deviceHeaders, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 201);
  });

  test("keeps Free data intact and emits no token when migration fails", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    await register(identityA);
    await upload(identityA, "atomic_session", "Atomic");
    seedCloudAccountForTests({ email: "atomic@example.test", plan: "pro" });
    await requestEmailCode("atomic@example.test", env);
    setCloudMigrationFailureForTests(true);
    const response = await verifyEmailCode("atomic@example.test", mail.codes[0], env, identityA);
    assert.equal(response.status, 409);
    const body = await jsonBody(response);
    assert.equal("device" in body, false);
    assert.equal(body.code, "sign_in_unavailable");
    assert.equal(body.error, "Account migration failed");
    assert.deepEqual(
      sessionIds(await jsonBody(await api("/api/history", { headers: identityHeaders(identityA) }, env))),
      ["atomic_session"],
    );
  });

  test("supports multiple devices, logout and 180-day expiry independently", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    setCloudNowForTests("2026-01-01T00:00:00.000Z");
    seedCloudAccountForTests({ email: "devices@example.test", plan: "pro" });
    await register(identityB);
    await register(identityC);
    await requestEmailCode("devices@example.test", env);
    const first = await jsonBody(await verifyEmailCode("devices@example.test", mail.codes.at(-1) || "", env, identityB));
    assert.ok(isRecord(first.device));
    await requestEmailCode("devices@example.test", env);
    const second = await jsonBody(await verifyEmailCode("devices@example.test", mail.codes.at(-1) || "", env, identityC));
    assert.ok(isRecord(second.device));
    const firstHeaders = { authorization: `Bearer ${String(first.device.token)}` };
    const secondHeaders = { authorization: `Bearer ${String(second.device.token)}` };
    assert.equal((await api("/api/auth/session", { headers: firstHeaders }, env)).status, 200);
    assert.equal((await api("/api/auth/session", { headers: secondHeaders }, env)).status, 200);
    assert.equal((await api("/api/auth/logout", { headers: firstHeaders, method: "POST" }, env)).status, 200);
    assert.equal((await api("/api/auth/session", { headers: firstHeaders }, env)).status, 401);
    assert.equal((await api("/api/auth/session", { headers: secondHeaders }, env)).status, 200);
    setCloudNowForTests("2026-07-01T00:00:01.000Z");
    assert.equal((await api("/api/auth/session", { headers: secondHeaders }, env)).status, 401);
  });

  test("keeps login while a signed Stripe cancellation changes the plan to Free", async () => {
    const mail = emailBinding();
    const webhookSecret = "whsec_test";
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding, STRIPE_WEBHOOK_SECRET: webhookSecret };
    const now = "2026-08-16T12:00:00.000Z";
    setCloudNowForTests(now);
    seedCloudAccountForTests({
      email: "cancel@example.test",
      plan: "pro",
      stripeCustomerId: "cus_cancel",
      stripeSubscriptionId: "sub_cancel",
    });
    await register(identityA);
    await requestEmailCode("cancel@example.test", env);
    const login = await jsonBody(await verifyEmailCode("cancel@example.test", mail.codes[0], env, identityA));
    assert.ok(isRecord(login.device));
    const headers = { authorization: `Bearer ${String(login.device.token)}` };
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "cancel_retention_session",
        image: VALID_PNG,
        page: { title: "Cancellation retention", url: "https://example.test/cancel-retention" },
        pins: [],
      }),
      headers: { ...headers, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 201);
    const eventCreated = Math.floor(new Date(now).getTime() / 1000);
    const event = JSON.stringify({
      created: eventCreated,
      data: { object: { customer: "cus_cancel", id: "sub_cancel", status: "canceled" } },
      id: "evt_cancel",
      type: "customer.subscription.deleted",
    });
    const timestamp = String(eventCreated);
    const signature = await hmacSha256(webhookSecret, `${timestamp}.${event}`);
    const webhook = await api("/api/stripe/webhook", {
      body: event,
      headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
      method: "POST",
    }, env);
    assert.equal(webhook.status, 200);
    const session = await jsonBody(await api("/api/auth/session", { headers }, env));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.plan, "free");
    assert.equal((await api("/api/stripe/webhook", {
      body: event,
      headers: { "stripe-signature": `t=${timestamp},v1=invalid` },
      method: "POST",
    }, env)).status, 400);
    setCloudNowForTests("2026-11-14T11:59:59.000Z");
    assert.equal((await cleanupOldRecords(env)).deletedCount, 0);
    assert.equal((await api("/api/sessions/cancel_retention_session", { headers }, env)).status, 200);
    setCloudNowForTests("2026-11-14T12:00:01.000Z");
    assert.equal((await cleanupOldRecords(env)).deletedCount, 1);
    assert.equal((await api("/api/sessions/cancel_retention_session", { headers }, env)).status, 404);
  });

  test("keeps a cancellation terminal when an older active event arrives later", async () => {
    const mail = emailBinding();
    const env: CloudEnv = {
      ...TEST_ENV,
      EMAIL: mail.binding,
      STRIPE_WEBHOOK_SECRET: "whsec_ordering_test",
    };
    const canceledAt = 1_787_000_200;
    setCloudNowForTests(new Date(canceledAt * 1000).toISOString());
    seedCloudAccountForTests({
      email: "ordering@example.test",
      plan: "pro",
      stripeCustomerId: "cus_ordering",
      stripeSubscriptionId: "sub_ordering",
    });
    await register(identityA);
    await requestEmailCode("ordering@example.test", env);
    const login = await jsonBody(await verifyEmailCode("ordering@example.test", mail.codes[0], env, identityA));
    assert.ok(isRecord(login.device));
    const headers = { authorization: `Bearer ${String(login.device.token)}` };
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "ordering_reactivated_session",
        image: VALID_PNG,
        page: { title: "Reactivated retention", url: "https://example.test/reactivated-retention" },
        pins: [],
      }),
      headers: { ...headers, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 201);

    assert.equal((await postStripeWebhook({
      created: canceledAt,
      data: { object: { customer: "cus_ordering", id: "sub_ordering", status: "canceled" } },
      id: "evt_ordering_canceled",
      type: "customer.subscription.deleted",
    }, env)).status, 200);
    assert.equal((await postStripeWebhook({
      created: canceledAt - 60,
      data: { object: { customer: "cus_ordering", id: "sub_ordering", status: "active" } },
      id: "evt_ordering_stale_active",
      type: "customer.subscription.updated",
    }, env)).status, 200);
    assert.equal((await postStripeWebhook({
      created: canceledAt,
      data: { object: { customer: "cus_ordering", id: "sub_ordering", status: "active" } },
      id: "evt_ordering_same_second_active",
      type: "customer.subscription.updated",
    }, env)).status, 200);

    const session = await jsonBody(await api("/api/auth/session", { headers }, env));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.plan, "free");

    assert.equal((await postStripeWebhook({
      created: canceledAt + 60,
      data: { object: { customer: "cus_ordering", id: "sub_ordering", status: "active" } },
      id: "evt_ordering_newer_active",
      type: "customer.subscription.updated",
    }, env)).status, 200);
    const reactivated = await jsonBody(await api("/api/auth/session", { headers }, env));
    assert.ok(isRecord(reactivated.session));
    assert.equal(reactivated.session.plan, "pro");

    setCloudNowForTests(new Date((canceledAt + 60) * 1000 + 91 * 24 * 60 * 60 * 1000).toISOString());
    assert.equal((await cleanupOldRecords(env)).deletedCount, 0);
    assert.equal((await api("/api/sessions/ordering_reactivated_session", { headers }, env)).status, 200);
  });

  test("keeps Pro and does not regrant initial credits through cancellation changes", async () => {
    const checkoutClaim = "checkout_claim_flexible_cancel_reactivate";
    const email = "flexible-cycle@example.test";
    const env: CloudEnv = {
      ...TEST_ENV,
      STRIPE_SECRET_KEY: "sk_test_example",
      STRIPE_WEBHOOK_SECRET: "whsec_flexible_cycle_test",
    };
    const originalFetch = globalThis.fetch;
    setCloudNowForTests("2026-08-18T02:53:00.000Z");
    globalThis.fetch = async () => Response.json({
      consent: ACCEPTED_CHECKOUT_CONSENT,
      customer: "cus_flexible_cycle",
      customer_details: { email },
      id: "cs_flexible_cycle",
      metadata: await acceptedCheckoutMetadata(checkoutClaim, {
        pinar_offer: "pro_year",
      }),
      mode: "subscription",
      payment_status: "paid",
      status: "complete",
      subscription: "sub_flexible_cycle",
    });

    let cookie = "";
    try {
      const success = await api(
        `/api/stripe/success?session_id=cs_flexible_cycle&claim=${checkoutClaim}`,
        {},
        env,
      );
      assert.equal(success.status, 200);
      cookie = success.headers.get("set-cookie")?.split(";", 1)[0] || "";
    } finally {
      globalThis.fetch = originalFetch;
    }

    const initial = await jsonBody(await api("/api/account/entitlements", {
      headers: { cookie },
    }, env));
    assert.equal(initial.plan, "pro");
    assert.ok(isRecord(initial.aiCredits));
    assert.equal(initial.aiCredits.balance, 500);

    const canceledAt = 1_787_023_324;
    const cancelAt = 1_818_557_602;
    setCloudNowForTests(new Date(canceledAt * 1000).toISOString());
    assert.equal((await postStripeWebhook({
      created: canceledAt,
      data: {
        object: {
          cancel_at: cancelAt,
          cancel_at_period_end: false,
          canceled_at: canceledAt,
          cancellation_details: { feedback: null, reason: "cancellation_requested" },
          customer: "cus_flexible_cycle",
          id: "sub_flexible_cycle",
          status: "active",
        },
        previous_attributes: {
          cancel_at: null,
          canceled_at: null,
          cancellation_details: { reason: null },
        },
      },
      id: "evt_flexible_cancel_schedule",
      type: "customer.subscription.updated",
    }, env)).status, 200);

    setCloudNowForTests(new Date((canceledAt + 1) * 1000).toISOString());
    assert.equal((await postStripeWebhook({
      created: canceledAt + 1,
      data: {
        object: {
          cancel_at: cancelAt,
          cancel_at_period_end: false,
          canceled_at: canceledAt,
          cancellation_details: { feedback: "other", reason: "cancellation_requested" },
          customer: "cus_flexible_cycle",
          id: "sub_flexible_cycle",
          status: "active",
        },
        previous_attributes: { cancellation_details: { feedback: null } },
      },
      id: "evt_flexible_cancel_feedback",
      type: "customer.subscription.updated",
    }, env)).status, 200);

    const scheduled = await jsonBody(await api("/api/account/entitlements", {
      headers: { cookie },
    }, env));
    assert.equal(scheduled.plan, "pro");
    assert.ok(isRecord(scheduled.aiCredits));
    assert.equal(scheduled.aiCredits.balance, 500);

    const reactivatedAt = 1_787_023_745;
    setCloudNowForTests(new Date(reactivatedAt * 1000).toISOString());
    assert.equal((await postStripeWebhook({
      created: reactivatedAt,
      data: {
        object: {
          cancel_at: null,
          cancel_at_period_end: false,
          canceled_at: null,
          cancellation_details: { feedback: null, reason: null },
          customer: "cus_flexible_cycle",
          id: "sub_flexible_cycle",
          status: "active",
        },
        previous_attributes: {
          cancel_at: cancelAt,
          canceled_at: canceledAt,
          cancellation_details: { feedback: "other", reason: "cancellation_requested" },
        },
      },
      id: "evt_flexible_reactivated",
      type: "customer.subscription.updated",
    }, env)).status, 200);

    const reactivated = await jsonBody(await api("/api/account/entitlements", {
      headers: { cookie },
    }, env));
    assert.equal(reactivated.plan, "pro");
    assert.ok(isRecord(reactivated.aiCredits));
    assert.equal(reactivated.aiCredits.balance, 500);
  });

  test("does not let an old subscription cancellation demote the current subscription", async () => {
    const mail = emailBinding();
    const env: CloudEnv = {
      ...TEST_ENV,
      EMAIL: mail.binding,
      STRIPE_WEBHOOK_SECRET: "whsec_subscription_switch_test",
    };
    const eventCreated = 1_787_100_000;
    setCloudNowForTests(new Date(eventCreated * 1000).toISOString());
    seedCloudAccountForTests({
      email: "switch@example.test",
      plan: "pro",
      stripeCustomerId: "cus_switch",
      stripeSubscriptionId: "sub_current",
    });
    await register(identityA);
    await requestEmailCode("switch@example.test", env);
    const login = await jsonBody(await verifyEmailCode("switch@example.test", mail.codes[0], env, identityA));
    assert.ok(isRecord(login.device));
    const headers = { authorization: `Bearer ${String(login.device.token)}` };

    assert.equal((await postStripeWebhook({
      created: eventCreated,
      data: { object: { customer: "cus_switch", id: "sub_previous", status: "canceled" } },
      id: "evt_previous_subscription_canceled",
      type: "customer.subscription.deleted",
    }, env)).status, 200);

    const session = await jsonBody(await api("/api/auth/session", { headers }, env));
    assert.ok(isRecord(session.session));
    assert.equal(session.session.plan, "pro");
  });

  test("creates subscription checkout with dynamic payment methods", async () => {
    const originalFetch = globalThis.fetch;
    let stripeInit: RequestInit | undefined;
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      stripeInit = init;
      return Response.json({ url: "https://checkout.stripe.test/session" });
    };
    try {
      const response = await handleCloudApiRequest(
        new Request("https://pinar.test/api/stripe/checkout", {
          body: JSON.stringify(checkoutRequest({ checkoutClaim: "checkout_claim_year_0001", interval: "year" })),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
        {
          STRIPE_PRICE_YEARLY: "price_yearly_test",
          STRIPE_SECRET_KEY: "sk_test_example",
        },
      );
      assert.equal(response.status, 200);
      assert.equal((await jsonBody(response)).url, "https://checkout.stripe.test/session");
    } finally {
      globalThis.fetch = originalFetch;
    }

    const params = new URLSearchParams(String(stripeInit?.body));
    assert.equal(params.get("mode"), "subscription");
    assert.equal(params.get("line_items[0][price]"), "price_yearly_test");
    assert.equal(params.get("metadata[pinar_offer]"), "pro_year");
    assert.equal(params.get("subscription_data[metadata][pinar_offer]"), "pro_year");
    assert.equal(
      params.get("metadata[pinar_checkout_claim_hash]"),
      await sha256("checkout_claim_year_0001"),
    );
    assert.equal(
      params.get("success_url"),
      "https://pinar.test/success?session_id={CHECKOUT_SESSION_ID}&claim=checkout_claim_year_0001",
    );
    assert.equal(params.has("payment_method_types[0]"), false);
    assert.match(params.get("integration_identifier") || "", /^pinar_web_[a-z]{8}$/);
    const stripeHeaders = new Headers(stripeInit?.headers);
    assert.match(stripeHeaders.get("idempotency-key") || "", /^pinar:checkout:pro_year:[A-Za-z0-9_-]{24}$/);
    assert.equal(stripeHeaders.get("stripe-version"), "2026-07-29.dahlia");
  });

  test("rejects checkout before Stripe without the current app consent bundle", async () => {
    let stripeCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      stripeCalls += 1;
      return Response.json({ url: "https://checkout.stripe.test/unexpected" });
    };
    try {
      const response = await api("/api/stripe/checkout", {
        body: JSON.stringify({ checkoutClaim: "checkout_without_legal_0001", interval: "year" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }, {
        STRIPE_PRICE_YEARLY: "price_yearly_test",
        STRIPE_SECRET_KEY: "sk_test_example",
      });
      const body = await jsonBody(response);

      assert.equal(response.status, 400);
      assert.equal(body.code, "legal_acceptance_required");
      assert.equal(body.version, CURRENT_LEGAL_VERSION);
      assert.equal(body.termsUrl, "/legal/terms");
      assert.equal(body.privacyUrl, "/legal/privacy");
      assert.equal(body.acceptableUseUrl, "/legal/acceptable-use");
      assert.equal(stripeCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("opens checkout directly for an account with the current policy acceptance", async () => {
    const mail = emailBinding();
    const env: CloudEnv = {
      ...TEST_ENV,
      EMAIL: mail.binding,
      STRIPE_PRICE_YEARLY: "price_yearly_test",
      STRIPE_SECRET_KEY: "sk_test_example",
    };
    seedCloudAccountForTests({ email: "accepted@example.test", plan: "pro" });
    await requestEmailCode("accepted@example.test", env);
    const login = await verifyEmailCode("accepted@example.test", mail.codes[0], env);
    const cookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";

    const originalFetch = globalThis.fetch;
    let stripeInit: RequestInit | undefined;
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      stripeInit = init;
      return Response.json({ url: "https://checkout.stripe.test/current-acceptance" });
    };
    try {
      const response = await api("/api/stripe/checkout", {
        body: JSON.stringify({ checkoutClaim: "checkout_existing_acceptance_0001", interval: "year" }),
        headers: { "content-type": "application/json", cookie },
        method: "POST",
      }, env);
      assert.equal(response.status, 200);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const params = new URLSearchParams(String(stripeInit?.body));
    assert.equal(params.get("metadata[pinar_legal_acceptance_source]"), "account");
    assert.equal(params.get("metadata[pinar_terms_version]"), CURRENT_LEGAL_VERSION);
  });

  test("uses the Cloudflare country for Brazil pricing and checkout", async () => {
    // Mutation captured: trusting a client header or body lets callers select another regional price.
    const pricingResponse = await handleCloudApiRequest(
      requestForCountry("/api/pricing?country=US", "BR", {
        headers: { "cf-ipcountry": "US" },
      }),
      TEST_ENV,
    );
    assert.equal(pricingResponse.status, 200);
    assert.equal(pricingResponse.headers.get("cache-control"), "private, no-store");
    assert.equal(pricingResponse.headers.get("vary"), "CF-IPCountry");
    const pricing = await jsonBody(pricingResponse);
    assert.equal(pricing.country, "BR");
    assert.equal(pricing.currency, "BRL");
    assert.equal("founderState" in pricing, false);
    assert.ok(isRecord(pricing.prices));
    assert.equal("founder" in pricing.prices, false);
    assert.deepEqual(pricing.prices.year, { amount: 9_900, originalAmount: null });
    assert.deepEqual(pricing.prices.aiCredits500, { amount: 990, originalAmount: null });

    const originalFetch = globalThis.fetch;
    let stripeInit: RequestInit | undefined;
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      stripeInit = init;
      return Response.json({ url: "https://checkout.stripe.test/brazil" });
    };
    try {
      const checkoutResponse = await handleCloudApiRequest(
        requestForCountry("/api/stripe/checkout", "BR", {
          body: JSON.stringify(checkoutRequest({
            checkoutClaim: "checkout_claim_brazil_0001",
            country: "US",
            interval: "year",
          })),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
        {
          ...TEST_ENV,
          STRIPE_PRICE_BR_YEARLY: "price_br_yearly_test",
          STRIPE_PRICE_YEARLY: "price_us_yearly_test",
          STRIPE_SECRET_KEY: "sk_test_example",
        },
      );
      assert.equal(checkoutResponse.status, 200);
    } finally {
      globalThis.fetch = originalFetch;
    }
    const params = new URLSearchParams(String(stripeInit?.body));
    assert.equal(params.get("line_items[0][price]"), "price_br_yearly_test");
  });

  test("falls back to the cf-ipcountry header for Brazil pricing when request.cf is absent", async () => {
    // Behind the Cloudflare proxy `request.cf` does not exist; the proxy
    // reports the visitor country in the cf-ipcountry header instead.
    const response = await handleCloudApiRequest(
      new Request("https://pinar.test/api/pricing", { headers: { "cf-ipcountry": " br " } }),
      TEST_ENV,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("vary"), "CF-IPCountry");
    const pricing = await jsonBody(response);
    assert.equal(pricing.country, "BR");
    assert.equal(pricing.currency, "BRL");
    assert.equal(pricing.regional, true);
    assert.deepEqual(pricing.prices.year, { amount: 9_900, originalAmount: null });
    assert.deepEqual(pricing.prices.aiCredits500, { amount: 990, originalAmount: null });
  });

  test("treats unknown (XX) and Tor (T1) cf-ipcountry values as no country", async () => {
    for (const country of ["XX", "T1"]) {
      const response = await handleCloudApiRequest(
        new Request("https://pinar.test/api/pricing", { headers: { "cf-ipcountry": country } }),
        TEST_ENV,
      );
      assert.equal(response.status, 200);
      const pricing = await jsonBody(response);
      assert.equal(pricing.country, null);
      assert.equal(pricing.currency, "USD");
      assert.equal(pricing.regional, false);
      assert.deepEqual(pricing.prices.year, { amount: 2_900, originalAmount: null });
      assert.deepEqual(pricing.prices.aiCredits500, { amount: 299, originalAmount: null });
    }
  });

  test("does not silently charge USD when the Brazil Stripe price is missing", async () => {
    // Mutation captured: falling back to the global price makes the UI show BRL while Stripe charges USD.
    const response = await handleCloudApiRequest(
      requestForCountry("/api/stripe/checkout", "BR", {
        body: JSON.stringify(checkoutRequest({ checkoutClaim: "checkout_claim_missing_price", offer: "pro_year" })),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
      {
        ...TEST_ENV,
        STRIPE_PRICE_YEARLY: "price_us_yearly_test",
        STRIPE_SECRET_KEY: "sk_test_example",
      },
    );
    assert.equal(response.status, 500);
    assert.equal((await jsonBody(response)).error, "Stripe price is not configured");
  });

  test("creates one-time add-on checkout with stable offer metadata and idempotency", async () => {
    const originalFetch = globalThis.fetch;
    let stripeInit: RequestInit | undefined;
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      stripeInit = init;
      return Response.json({ url: "https://checkout.stripe.test/storage" });
    };
    try {
      const response = await api("/api/stripe/checkout", {
        body: JSON.stringify(checkoutRequest({
          offer: "storage_5gb_12m",
          checkoutClaim: "checkout_claim_storage_0001",
          requestId: "checkout_request_123456",
        })),
        headers: { "content-type": "application/json" },
        method: "POST",
      }, {
        STRIPE_PRICE_STORAGE_5GB_12M: "price_storage_5_test",
        STRIPE_SECRET_KEY: "sk_test_example",
      });
      assert.equal(response.status, 200);
    } finally {
      globalThis.fetch = originalFetch;
    }
    const params = new URLSearchParams(String(stripeInit?.body));
    assert.equal(params.get("customer_creation"), "always");
    assert.equal(params.get("line_items[0][price]"), "price_storage_5_test");
    assert.equal(params.get("metadata[pinar_offer]"), "storage_5gb_12m");
    assert.equal(params.get("mode"), "payment");
    assert.equal(
      new Headers(stripeInit?.headers).get("idempotency-key"),
      "pinar:checkout:storage_5gb_12m:checkout_request_123456",
    );
    assert.equal((await api("/api/stripe/checkout", {
      body: JSON.stringify({ offer: "unknown_offer" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }, { STRIPE_SECRET_KEY: "sk_test_example" })).status, 400);
  });

  test("rejects retired offers and intervals before contacting Stripe", async () => {
    const originalFetch = globalThis.fetch;
    let stripeCalls = 0;
    globalThis.fetch = async () => { stripeCalls++; throw new Error("Unexpected Stripe request"); };
    try {
      for (const value of [
        "ai_credits_1000",
        "founder",
        "lifetime_founder",
        "lifetime",
        "storage_20gb_12m",
        "unknown",
      ]) {
        for (const field of ["offer", "interval"]) {
          const response = await api("/api/stripe/checkout", {
            method: "POST",
            body: JSON.stringify(checkoutRequest({ [field]: value, checkoutClaim: "retired_offer_claim_0001" })),
          }, { ...TEST_ENV, STRIPE_SECRET_KEY: "sk_test_example" });
          assert.equal(response.status, 400);
          assert.equal((await jsonBody(response)).error, "Invalid checkout offer");
        }
      }
      assert.equal(stripeCalls, 0);
    } finally { globalThis.fetch = originalFetch; }
  });

  test("paid retired or unidentified one-time sessions cannot grant access", async () => {
    const originalFetch = globalThis.fetch;
    const claim = "retired_session_claim_0001";
    try {
      for (const offer of ["founder", "lifetime_founder", "lifetime", "unknown", undefined]) {
        for (const mode of offer ? ["payment", "subscription"] : ["payment"]) {
          globalThis.fetch = async () => Response.json({
            customer: "cus_retired", customer_details: { email: "retired@example.test" },
            id: "cs_retired", mode, payment_status: "paid", status: "complete",
            consent: ACCEPTED_CHECKOUT_CONSENT,
            metadata: {
              pinar_offer: offer,
              pinar_checkout_claim_hash: await sha256(claim),
              pinar_terms_version: CURRENT_LEGAL_VERSION,
              pinar_privacy_version: CURRENT_LEGAL_VERSION,
              pinar_acceptable_use_version: CURRENT_LEGAL_VERSION,
              pinar_locale: "en",
            },
          });
          const response = await api(`/api/stripe/success?session_id=cs_retired&claim=${claim}`, {}, {
            ...TEST_ENV, STRIPE_SECRET_KEY: "sk_test_example",
          });
          assert.equal(response.status, 503);
          assert.equal(response.headers.get("set-cookie"), null);
        }
      }
    } finally { globalThis.fetch = originalFetch; }
  });

  test("does not activate a paid Checkout without versioned Terms acceptance", async () => {
    const checkoutClaim = "checkout_claim_without_terms_0001";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json({
      customer: "cus_without_terms",
      customer_details: { email: "without-terms@example.test" },
      id: "cs_without_terms",
      metadata: {
        pinar_checkout_claim_hash: await sha256(checkoutClaim),
        pinar_offer: "pro_year",
      },
      mode: "subscription",
      payment_status: "paid",
      status: "complete",
      subscription: "sub_without_terms",
    });
    try {
      const response = await api(
        `/api/stripe/success?session_id=cs_without_terms&claim=${checkoutClaim}`,
        {},
        { ...TEST_ENV, STRIPE_SECRET_KEY: "sk_test_example" },
      );

      assert.equal(response.status, 503);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("routes Pro and add-on offers to their BRL and USD Stripe prices", async () => {
    const offers: Array<{
      brlPrice: string;
      mode: "payment" | "subscription";
      offer: string;
      usdPrice: string;
    }> = [
      { brlPrice: "price_br_year", mode: "subscription", offer: "pro_year", usdPrice: "price_us_year" },
      { brlPrice: "price_br_ai", mode: "payment", offer: "ai_credits_500", usdPrice: "price_us_ai" },
      { brlPrice: "price_br_storage_1", mode: "payment", offer: "storage_1gb_12m", usdPrice: "price_us_storage_1" },
      { brlPrice: "price_br_storage_5", mode: "payment", offer: "storage_5gb_12m", usdPrice: "price_us_storage_5" },
    ];
    const env: CloudEnv = {
      ...TEST_ENV,
      STRIPE_PRICE_AI_CREDITS_500: "price_us_ai",
      STRIPE_PRICE_BR_AI_CREDITS_500: "price_br_ai",
      STRIPE_PRICE_BR_STORAGE_5GB_12M: "price_br_storage_5",
      STRIPE_PRICE_BR_STORAGE_1GB_12M: "price_br_storage_1",
      STRIPE_PRICE_BR_YEARLY: "price_br_year",
      STRIPE_PRICE_STORAGE_5GB_12M: "price_us_storage_5",
      STRIPE_PRICE_STORAGE_1GB_12M: "price_us_storage_1",
      STRIPE_PRICE_YEARLY: "price_us_year",
      STRIPE_SECRET_KEY: "sk_test_example",
    };
    const stripeRequests: RequestInit[] = [];
    // AI credits are sold only to a Pro account (A42); the other offers go
    // through without one.
    const pro = await seedCloudWebSessionForTests({ email: "catalog-pro@example.test", plan: "pro" }, env);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      stripeRequests.push(init || {});
      return Response.json({ url: "https://checkout.stripe.test/catalog" });
    };
    try {
      for (const country of ["US", "BR"]) {
        for (const offer of offers) {
          const requestId = `checkout_${country}_${offer.offer}_0001`;
          const checkoutClaim = `${requestId}_claim`;
          const response = await handleCloudApiRequest(requestForCountry("/api/stripe/checkout", country, {
            body: JSON.stringify(checkoutRequest({ checkoutClaim, offer: offer.offer, requestId })),
            headers: {
              "content-type": "application/json",
              ...(offer.offer === "ai_credits_500" ? { cookie: pro.cookie } : {}),
            },
            method: "POST",
          }), env);
          assert.equal(response.status, 200);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
    }

    assert.equal(stripeRequests.length, 8);
    let requestIndex = 0;
    for (const country of ["US", "BR"]) {
      for (const offer of offers) {
        const request = stripeRequests[requestIndex];
        const params = new URLSearchParams(String(request.body));
        const headers = new Headers(request.headers);
        const expectedPrice = country === "BR" ? offer.brlPrice : offer.usdPrice;
        assert.equal(params.get("line_items[0][price]"), expectedPrice);
        assert.equal(params.get("metadata[pinar_offer]"), offer.offer);
        assert.equal(
          params.get("metadata[pinar_checkout_claim_hash]"),
          await sha256(`checkout_${country}_${offer.offer}_0001_claim`),
        );
        assert.equal(params.get("mode"), offer.mode);
        assert.equal(
          headers.get("idempotency-key"),
          `pinar:checkout:${offer.offer}:checkout_${country}_${offer.offer}_0001`,
        );
        if (offer.mode === "subscription") {
          assert.equal(params.get("subscription_data[metadata][pinar_offer]"), offer.offer);
          assert.equal(params.has("customer_creation"), false);
        } else {
          assert.equal(params.get("customer_creation"), "always");
          assert.equal(params.has("subscription_data[metadata][pinar_offer]"), false);
        }
        requestIndex += 1;
      }
    }
  });

  test("AI credits are sold only to Pro (A42): free and anonymous get 402, the other offers do not change", async () => {
    const env: CloudEnv = {
      ...TEST_ENV,
      COMPLIMENTARY_PRO_USER_IDS: "usr_gift_pro_checkout",
      STRIPE_PRICE_AI_CREDITS_500: "price_us_ai",
      STRIPE_PRICE_STORAGE_1GB_12M: "price_us_storage_1",
      STRIPE_PRICE_YEARLY: "price_us_year",
      STRIPE_SECRET_KEY: "sk_test_example",
    };
    const free = await seedCloudWebSessionForTests({ email: "a42-free@example.test", plan: "free" }, env);
    const pro = await seedCloudWebSessionForTests({ email: "a42-pro@example.test", plan: "pro" }, env);
    const gift = await seedCloudWebSessionForTests({ email: "a42-gift@example.test", id: "usr_gift_pro_checkout", plan: "free" }, env);
    let stripeCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      stripeCalls += 1;
      return Response.json({ url: "https://checkout.stripe.test/a42" });
    };
    let sequence = 0;
    const checkout = (offer: string, cookie?: string) => {
      sequence += 1;
      const requestId = `checkout_a42_${offer}_${String(sequence).padStart(4, "0")}`;
      return handleCloudApiRequest(requestForCountry("/api/stripe/checkout", "US", {
        body: JSON.stringify(checkoutRequest({ checkoutClaim: `${requestId}_claim`, offer, requestId })),
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        method: "POST",
      }), env);
    };
    try {
      for (const cookie of [undefined, free.cookie]) {
        const denied = await checkout("ai_credits_500", cookie);
        assert.equal(denied.status, 402);
        assert.deepEqual(await jsonBody(denied), {
          code: "cloud_pro_required_for_addon",
          error: "Pro subscription required for add-ons",
        });
      }
      assert.equal(stripeCalls, 0, "a refused purchase never reaches Stripe");
      assert.equal((await checkout("ai_credits_500", pro.cookie)).status, 200);
      assert.equal((await checkout("ai_credits_500", gift.cookie)).status, 200, "a complimentary Pro buys too");
      assert.equal(stripeCalls, 2);
      // Without the trial the other offers stay open to everyone.
      assert.equal((await checkout("pro_year")).status, 200);
      assert.equal((await checkout("pro_year", free.cookie)).status, 200);
      assert.equal((await checkout("storage_1gb_12m", free.cookie)).status, 200);
      assert.equal(stripeCalls, 5);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("turns a confirmed checkout into an account and a 30-day web session", async () => {
    const checkoutClaim = "checkout_claim_success_0001";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json({
      consent: ACCEPTED_CHECKOUT_CONSENT,
      customer: "cus_checkout",
      customer_details: { email: "checkout@example.test" },
      id: "cs_test",
      metadata: await acceptedCheckoutMetadata(checkoutClaim),
      mode: "subscription",
      payment_status: "paid",
      status: "complete",
      subscription: "sub_checkout",
    });
    try {
      assert.equal((await api("/api/stripe/success?session_id=cs_test", {}, {
        ...TEST_ENV,
        STRIPE_SECRET_KEY: "sk_test_example",
      })).status, 400);
      assert.equal((await api("/api/stripe/success?session_id=cs_test&claim=checkout_claim_wrong_0001", {}, {
        ...TEST_ENV,
        STRIPE_SECRET_KEY: "sk_test_example",
      })).status, 400);
      const response = await api(`/api/stripe/success?session_id=cs_test&claim=${checkoutClaim}`, {}, {
        ...TEST_ENV,
        STRIPE_SECRET_KEY: "sk_test_example",
      });
      assert.equal(response.status, 200);
      const body = await jsonBody(response);
      assert.ok(isRecord(body.account));
      assert.equal(body.account.email, "checkout@example.test");
      assert.equal(body.account.plan, "pro");
      const cookieHeader = response.headers.get("set-cookie") || "";
      assert.match(cookieHeader, /Max-Age=2592000/);
      const cookie = cookieHeader.split(";", 1)[0];
      assert.equal((await api("/api/auth/session", { headers: { cookie } })).status, 200);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("honors a cancellation that arrives before its checkout session", async () => {
    const checkoutClaim = "checkout_claim_canceled_first";
    const eventCreated = 1_788_000_000;
    const env: CloudEnv = {
      ...TEST_ENV,
      STRIPE_SECRET_KEY: "sk_test_example",
      STRIPE_WEBHOOK_SECRET: "whsec_checkout_order_test",
    };
    setCloudNowForTests(new Date(eventCreated * 1000).toISOString());
    assert.equal((await postStripeWebhook({
      created: eventCreated,
      data: { object: { customer: "cus_canceled_first", id: "sub_canceled_first", status: "canceled" } },
      id: "evt_canceled_before_checkout",
      type: "customer.subscription.deleted",
    }, env)).status, 200);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json({
      consent: ACCEPTED_CHECKOUT_CONSENT,
      customer: "cus_canceled_first",
      customer_details: { email: "canceled-first@example.test" },
      id: "cs_canceled_first",
      metadata: await acceptedCheckoutMetadata(checkoutClaim, {
        pinar_offer: "pro_month",
      }),
      mode: "subscription",
      payment_status: "paid",
      status: "complete",
      subscription: "sub_canceled_first",
    });
    try {
      const response = await api(
        `/api/stripe/success?session_id=cs_canceled_first&claim=${checkoutClaim}`,
        {},
        env,
      );
      assert.equal(response.status, 200);
      const body = await jsonBody(response);
      assert.ok(isRecord(body.account));
      assert.equal(body.account.plan, "free");
      const cookie = response.headers.get("set-cookie")?.split(";", 1)[0] || "";
      const entitlements = await jsonBody(await api("/api/account/entitlements", {
        headers: { cookie },
      }, env));
      assert.equal(entitlements.plan, "free");
      assert.ok(isRecord(entitlements.aiCredits));
      assert.equal(entitlements.aiCredits.balance, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("does not grant AI credits on Free and blocks new Free storage above 250 MB", async () => {
    await register(identityA);
    const initial = await jsonBody(await api("/api/account/entitlements", {
      headers: identityHeaders(identityA),
    }));
    assert.ok(isRecord(initial.aiCredits));
    assert.equal(initial.aiCredits.balance, 0);
    assert.ok(isRecord(initial.storage));
    assert.equal(initial.storage.baseBytes, FREE_STORAGE_BYTES);
    assert.equal(initial.storage.quotaBytes, FREE_STORAGE_BYTES);

    seedCloudStorageUsageForTests({
      byteSize: FREE_STORAGE_BYTES - 10,
      ownerId: identityA.id,
    });
    const blocked = await upload(identityA, "new_storage_overage", "Over quota");
    assert.equal(blocked.status, 413);
    assert.equal((await jsonBody(blocked)).code, "storage_quota_exceeded");
    const replacement = await upload(identityA, "seeded_storage_usage", "Smaller replacement");
    assert.equal(replacement.status, 201);
  });

  test("does not expose retired AI generation endpoints", async () => {
    const requests = [
      ["/api/ai/session-summary", "POST"],
      ["/api/ai/pin-diagnosis", "POST"],
      ["/api/ai/component-export", "POST"],
      ["/api/ai/design-system", "POST"],
      ["/api/collections/retired_collection/design-system", "GET"],
    ] as const;

    for (const [path, method] of requests) {
      const response = await api(path, { method });
      assert.equal(response.status, 404, `${method} ${path}`);
    }
  });

  test("grants 500 Pro credits once without renewal or reactivation grants", async () => {
    const checkoutClaim = "checkout_claim_annual_0001";
    const originalFetch = globalThis.fetch;
    setCloudNowForTests("2026-01-31T12:30:00.000Z");
    globalThis.fetch = async () => Response.json({
      consent: ACCEPTED_CHECKOUT_CONSENT,
      customer: "cus_annual",
      customer_details: { email: "annual@example.test" },
      id: "cs_annual",
      metadata: await acceptedCheckoutMetadata(checkoutClaim, {
        pinar_offer: "pro_year",
      }),
      mode: "subscription",
      payment_status: "paid",
      status: "complete",
      subscription: "sub_annual",
    });
    let cookie = "";
    try {
      const response = await api(`/api/stripe/success?session_id=cs_annual&claim=${checkoutClaim}`, {}, {
        ...TEST_ENV,
        STRIPE_SECRET_KEY: "sk_test_example",
      });
      assert.equal(response.status, 200);
      cookie = response.headers.get("set-cookie")?.split(";", 1)[0] || "";
    } finally {
      globalThis.fetch = originalFetch;
    }
    const first = await jsonBody(await api("/api/account/entitlements", { headers: { cookie } }));
    assert.ok(isRecord(first.aiCredits));
    assert.equal(first.aiCredits.balance, 500);
    assert.equal(first.aiCredits.nextExpiryAt, "2027-01-31T12:30:00.000Z");
    assert.equal(first.aiCredits.nextRefillAt, null);

    setCloudNowForTests("2026-02-28T12:30:00.000Z");
    const renewed = await jsonBody(await api("/api/account/entitlements", { headers: { cookie } }));
    assert.ok(isRecord(renewed.aiCredits));
    assert.equal(renewed.aiCredits.balance, 500);
    assert.equal(renewed.aiCredits.nextExpiryAt, "2027-01-31T12:30:00.000Z");
    assert.equal(renewed.aiCredits.nextRefillAt, null);
    const duplicate = await jsonBody(await api("/api/account/entitlements", { headers: { cookie } }));
    assert.ok(isRecord(duplicate.aiCredits));
    assert.equal(duplicate.aiCredits.balance, 500);
  });

  test("fulfills a storage add-on once across webhook retries and success polling", async () => {
    const checkoutClaim = "checkout_claim_storage_success";
    const webhookSecret = "whsec_test";
    const now = "2026-03-01T00:00:00.000Z";
    setCloudNowForTests(now);
    seedCloudAccountForTests({
      email: "storage@example.test",
      everPaid: false,
      id: "usr_storage_existing",
      plan: "free",
    });
    seedCloudStorageUsageForTests({
      byteSize: 1024,
      ownerId: "usr_storage_existing",
      sessionId: "storage_existing_session",
    });
    const checkoutSession = {
      consent: ACCEPTED_CHECKOUT_CONSENT,
      customer: "cus_storage",
      customer_details: { email: "storage@example.test" },
      id: "cs_storage",
      metadata: await acceptedCheckoutMetadata(checkoutClaim, {
        pinar_offer: "storage_1gb_12m",
      }),
      mode: "payment",
      payment_status: "paid",
      status: "complete",
    };
    const event = JSON.stringify({
      data: { object: checkoutSession },
      id: "evt_storage",
      type: "checkout.session.completed",
    });
    const timestamp = String(Math.floor(new Date(now).getTime() / 1000));
    const signature = await hmacSha256(webhookSecret, `${timestamp}.${event}`);
    const env: CloudEnv = { ...TEST_ENV, STRIPE_WEBHOOK_SECRET: webhookSecret };
    assert.equal((await api("/api/stripe/webhook", {
      body: event,
      headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
      method: "POST",
    }, env)).status, 200);
    const duplicateWebhook = await jsonBody(await api("/api/stripe/webhook", {
      body: event,
      headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
      method: "POST",
    }, env));
    assert.equal(duplicateWebhook.duplicate, true);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json(checkoutSession);
    let cookie = "";
    try {
      const success = await api(`/api/stripe/success?session_id=cs_storage&claim=${checkoutClaim}`, {}, {
        ...env,
        STRIPE_SECRET_KEY: "sk_test_example",
      });
      assert.equal(success.status, 200);
      cookie = success.headers.get("set-cookie")?.split(";", 1)[0] || "";
    } finally {
      globalThis.fetch = originalFetch;
    }
    const entitlements = await jsonBody(await api("/api/account/entitlements", { headers: { cookie } }));
    assert.equal(entitlements.plan, "free");
    assert.ok(isRecord(entitlements.storage));
    assert.equal(entitlements.storage.activeAddOnBytes, STORAGE_1GB_BYTES);
    assert.equal(entitlements.storage.nextExpiryAt, "2027-03-01T00:00:00.000Z");
    assert.equal(entitlements.storage.quotaBytes, FREE_STORAGE_BYTES + STORAGE_1GB_BYTES);
    const preserved = await jsonBody(await api("/api/sessions/storage_existing_session", {
      headers: { cookie },
    }));
    assert.ok(isRecord(preserved.session));
    assert.equal(preserved.session.isPermanent, true);

    const addedDuringPack = await api("/api/shots", {
      body: JSON.stringify({
        id: "storage_pack_session",
        image: VALID_PNG,
        page: { title: "Stored during pack", url: "https://example.test/storage-pack" },
        pins: [],
      }),
      headers: { "content-type": "application/json", cookie },
      method: "POST",
    }, env);
    assert.equal(addedDuringPack.status, 201);
    assert.equal((await jsonBody(addedDuringPack)).isPermanent, true);
  });

  test("sends storage expiry notices at 30, 7 and 1 days with the recovery deadline", async () => {
    const userId = "usr_storage_notice";
    const expiresAt = "2027-06-30T12:00:00.000Z";
    setCloudNowForTests("2027-05-31T12:00:00.000Z");
    seedCloudAccountForTests({
      email: "storage-notice@example.test",
      id: userId,
      plan: "pro",
    });
    seedCloudStorageGrantForTests({ expiresAt, userId });
    seedCloudStorageUsageForTests({
      byteSize: 1024,
      ownerId: userId,
      sessionId: "storage_notice_session",
    });
    const mail = emailBinding();
    const sent: Array<Record<string, unknown>> = [];
    const env: CloudEnv = {
      ...TEST_ENV,
      EMAIL: {
        async send(message: unknown) {
          assert.ok(isRecord(message));
          sent.push(message);
          return mail.binding.send(message);
        },
      } as unknown as NonNullable<CloudEnv["EMAIL"]>,
    };

    assert.deepEqual(await sendStorageExpiryNotices(env), { delivered: 1, failed: 0, pending: 0 });
    assert.match(String(sent[0].subject), /30 days/);
    assert.match(String(sent[0].text), /recoverable until day 90/i);
    assert.equal((await sendStorageExpiryNotices(env)).delivered, 0);

    setCloudNowForTests("2027-06-23T12:00:00.000Z");
    assert.equal((await sendStorageExpiryNotices(env)).delivered, 1);
    assert.match(String(sent[1].subject), /7 days/);

    setCloudNowForTests("2027-06-29T12:00:00.000Z");
    assert.equal((await sendStorageExpiryNotices(env)).delivered, 1);
    assert.match(String(sent[2].subject), /1 day$/);

    setCloudNowForTests("2027-07-01T12:00:00.000Z");
    assert.equal((await sendStorageExpiryNotices(env)).delivered, 0);
    assert.equal(sent.length, 3);
    await requestEmailCode("storage-notice@example.test", env);
    const login = await verifyEmailCode(
      "storage-notice@example.test",
      mail.codes.at(-1) || "",
      env,
    );
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";", 1)[0] || "";
    assert.equal((await api("/api/sessions/storage_notice_session", { headers: { cookie } }, env)).status, 200);
  });

  test("keeps the subscription customer when a signed-out account buys an add-on", async () => {
    const checkoutClaim = "checkout_claim_existing_addon";
    const email = "existing@example.test";
    seedCloudAccountForTests({
      email,
      plan: "pro",
      stripeCustomerId: "cus_subscription",
      stripeSubscriptionId: "sub_existing",
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json({
      consent: ACCEPTED_CHECKOUT_CONSENT,
      customer: "cus_addon_checkout",
      customer_details: { email },
      id: "cs_existing_addon",
      metadata: await acceptedCheckoutMetadata(checkoutClaim, {
        pinar_offer: "ai_credits_500",
      }),
      mode: "payment",
      payment_status: "paid",
      status: "complete",
    });
    let cookie = "";
    try {
      const success = await api(`/api/stripe/success?session_id=cs_existing_addon&claim=${checkoutClaim}`, {}, {
        ...TEST_ENV,
        STRIPE_SECRET_KEY: "sk_test_example",
      });
      cookie = success.headers.get("set-cookie")?.split(";", 1)[0] || "";
    } finally {
      globalThis.fetch = originalFetch;
    }

    const webhookSecret = "whsec_test";
    const now = "2026-08-17T12:00:00.000Z";
    setCloudNowForTests(now);
    const eventCreated = Math.floor(new Date(now).getTime() / 1000);
    const event = JSON.stringify({
      created: eventCreated,
      data: { object: { customer: "cus_subscription", id: "sub_existing", status: "canceled" } },
      id: "evt_existing_cancel",
      type: "customer.subscription.deleted",
    });
    const timestamp = String(eventCreated);
    const signature = await hmacSha256(webhookSecret, `${timestamp}.${event}`);
    assert.equal((await api("/api/stripe/webhook", {
      body: event,
      headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
      method: "POST",
    }, { ...TEST_ENV, STRIPE_WEBHOOK_SECRET: webhookSecret })).status, 200);
    const auth = await jsonBody(await api("/api/auth/session", { headers: { cookie } }));
    assert.ok(isRecord(auth.session));
    assert.equal(auth.session.plan, "free");
  });

  test("grants purchased AI credits without duplicate grants", async () => {
    const aiClaim = "checkout_claim_ai_credits_0001";
    const originalFetch = globalThis.fetch;
    setCloudNowForTests("2026-04-30T12:30:00.000Z");
    globalThis.fetch = async () => Response.json({
      consent: ACCEPTED_CHECKOUT_CONSENT,
      customer: "cus_ai",
      customer_details: { email: "ai@example.test" },
      id: "cs_ai",
      metadata: await acceptedCheckoutMetadata(aiClaim, {
        pinar_offer: "ai_credits_500",
      }),
      mode: "payment",
      payment_status: "paid",
      status: "complete",
    });
    try {
      const ai = await api(`/api/stripe/success?session_id=cs_ai&claim=${aiClaim}`, {}, {
        ...TEST_ENV,
        STRIPE_SECRET_KEY: "sk_test_example",
      });
      const aiCookie = ai.headers.get("set-cookie")?.split(";", 1)[0] || "";
      assert.equal((await api(`/api/stripe/success?session_id=cs_ai&claim=${aiClaim}`, {}, {
        ...TEST_ENV,
        STRIPE_SECRET_KEY: "sk_test_example",
      })).status, 200);
      const aiEntitlements = await jsonBody(await api(
        "/api/account/entitlements",
        { headers: { cookie: aiCookie } },
      ));
      assert.ok(isRecord(aiEntitlements.aiCredits));
      assert.equal(aiEntitlements.aiCredits.balance, 500);
      assert.equal(aiEntitlements.aiCredits.nextExpiryAt, "2027-04-30T12:30:00.000Z");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("isolates project trees and safely resolves foreign capture destinations", async () => {
    // Mutation captured: resolving a collection by id without owner scope lets installation B write into A's tree.
    await register(identityA);
    await register(identityB);

    const treeA = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityA) }));
    assert.ok(isRecord(treeA.tree));
    assert.ok(Array.isArray(treeA.tree.projects));
    const personalA = treeA.tree.projects[0];
    assert.ok(isRecord(personalA));
    assert.ok(Array.isArray(personalA.collections));
    const inboxA = personalA.collections[0];
    assert.ok(isRecord(inboxA));

    const projectResponse = await api("/api/projects", {
      body: JSON.stringify({ name: "Website" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    });
    assert.equal(projectResponse.status, 201);
    const projectBody = await jsonBody(projectResponse);
    assert.ok(isRecord(projectBody.project));
    const projectId = String(projectBody.project.id);

    const collectionResponse = await api(`/api/projects/${projectId}/collections`, {
      body: JSON.stringify({ name: "Review" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    });
    assert.equal(collectionResponse.status, 201);
    const collectionBody = await jsonBody(collectionResponse);
    assert.ok(isRecord(collectionBody.collection));
    const collectionId = String(collectionBody.collection.id);

    assert.equal((await api(`/api/projects/${projectId}/collections`, {
      body: JSON.stringify({ name: "Foreign" }),
      headers: identityHeaders(identityB, { "content-type": "application/json" }),
      method: "POST",
    })).status, 404);

    const uploadA = await api("/api/shots", {
      body: JSON.stringify({ collectionId, id: "session_A_tree", image: VALID_PNG, page: {}, pins: [] }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    });
    const uploadABody = await jsonBody(uploadA);
    assert.ok(isRecord(uploadABody.destination));
    assert.equal(uploadABody.destination.collectionId, collectionId);
    const projectMarkdown = await handleCloudPublicRequest(
      new Request(`https://pinar.test/p/${projectId}.md`),
      {},
    );
    assert.equal(projectMarkdown.status, 404);

    const uploadB = await api("/api/shots", {
      body: JSON.stringify({ collectionId, id: "session_B_tree", image: VALID_PNG, page: {}, pins: [] }),
      headers: identityHeaders(identityB, { "content-type": "application/json" }),
      method: "POST",
    });
    const uploadBBody = await jsonBody(uploadB);
    assert.ok(isRecord(uploadBBody.destination));
    assert.notEqual(uploadBBody.destination.collectionId, collectionId);

    assert.equal((await api("/api/sessions/session_B_tree/move", {
      body: JSON.stringify({ collectionId }),
      headers: identityHeaders(identityB, { "content-type": "application/json" }),
      method: "POST",
    })).status, 404);

    const privateTreeB = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityB) }));
    assert.ok(isRecord(privateTreeB.tree));
    assert.ok(Array.isArray(privateTreeB.tree.projects));
    assert.equal(privateTreeB.tree.projects.some((project) => isRecord(project) && project.id === projectId), false);

    assert.equal((await api(`/api/projects/${projectId}`, {
      headers: identityHeaders(identityA),
      method: "DELETE",
    })).status, 200);
    const preserved = await jsonBody(await api("/api/sessions/session_A_tree", {
      headers: identityHeaders(identityA),
    }));
    assert.ok(isRecord(preserved.session));
    assert.equal(preserved.session.collectionId, inboxA.id);
  });

  test("expiration removes sessions from live aggregates but keeps empty containers", async () => {
    await register(identityA);
    const projectBody = await jsonBody(await api("/api/projects", {
      body: JSON.stringify({ name: "Archive" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(projectBody.project));
    const projectId = String(projectBody.project.id);
    const collectionBody = await jsonBody(await api(`/api/projects/${projectId}/collections`, {
      body: JSON.stringify({ name: "Expired" }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    }));
    assert.ok(isRecord(collectionBody.collection));
    const collectionId = String(collectionBody.collection.id);

    const response = await api("/api/shots", {
      body: JSON.stringify({
        collectionId,
        createdAt: "2020-01-01T00:00:00.000Z",
        id: "expired_session",
        image: VALID_PNG,
        page: { title: "Expired session" },
        pins: [],
      }),
      headers: identityHeaders(identityA, { "content-type": "application/json" }),
      method: "POST",
    });
    assert.equal(response.status, 201);
    assert.equal((await cleanupOldRecords({}, 7)).deletedCount, 1);

    const treeBody = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityA) }));
    assert.ok(isRecord(treeBody.tree));
    assert.ok(Array.isArray(treeBody.tree.projects));
    const project = treeBody.tree.projects.find((item) => isRecord(item) && item.id === projectId);
    assert.ok(isRecord(project));
    assert.ok(Array.isArray(project.collections));
    const collection = project.collections.find((item) => isRecord(item) && item.id === collectionId);
    assert.ok(isRecord(collection));
    assert.deepEqual(collection.sessions, []);

    const markdown = await handleCloudPublicRequest(
      new Request(`https://pinar.test/c/${collectionId}.md`),
      {},
    );
    assert.equal(markdown.status, 404);
    assert.equal(await markdown.text(), "Not found");
    assert.equal(markdown.headers.get("cache-control"), null);
  });

  test("matches the shared projects and collections API contract", async () => {
    await register(identityA);
    await exerciseProjectApiContract((path, init = {}) => api(path, {
      ...init,
      headers: identityHeaders(identityA, init.headers),
    }));
  });

  test("matches the shared visual context contract", async () => {
    await register(identityA);
    await exerciseVisualContextContract(
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityA, init.headers),
      }),
    );
  });

  test("matches the shared agent results contract", async () => {
    await register(identityA);
    assert.equal((await api("/api/agent-executions", {
      body: JSON.stringify({ captureId: "visual_contract_element" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 401);
    await exerciseAgentResultsContract(
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityA, init.headers),
      }),
    );
  });

  test("keeps agent results isolated between installations", async () => {
    await register(identityA);
    await register(identityB);
    await exerciseAgentResultsIsolation(
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityA, init.headers),
      }),
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityB, init.headers),
      }),
    );
  });

  test("matches the shared pin review contract", async () => {
    await register(identityA);
    assert.equal((await api("/api/sessions/pin_review_element/pins/pin_cta/review", {
      body: JSON.stringify({ action: "accept" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 401);
    await exercisePinReviewContract(
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityA, init.headers),
      }),
    );
  });

  test("keeps pin review actions isolated between installations", async () => {
    await register(identityA);
    await register(identityB);
    await exercisePinReviewIsolation(
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityA, init.headers),
      }),
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityB, init.headers),
      }),
    );
  });

  test("matches the closed-loop pin, handoff, review and opt-in metrics contract", async () => {
    await register(identityA);
    assert.equal((await api("/api/loop-metrics", {
      body: JSON.stringify({ events: [{ event: "handoff" }], optIn: true }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })).status, 401);
    await exerciseClosedLoopContract(
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityA, init.headers),
      }),
    );
  });

  test("patches viewer-owned pin fields on an owned session only", async () => {
    await register(identityA);
    await register(identityB);
    assert.equal((await upload(identityA, "patch_session_001", "Patchable")).status, 201);
    const listed = await jsonBody(await api("/api/sessions/patch_session_001", {
      headers: identityHeaders(identityA),
    }));
    assert.ok(isRecord(listed.session) && Array.isArray(listed.session.pins) && isRecord(listed.session.pins[0]));
    const pinId = String(listed.session.pins[0].pinId);
    const diagnosis = {
      acceptedAt: "2026-09-08T00:00:00.000Z",
      cause: "Flex container lacks align-items",
      confidence: "high",
      fix: ".row { align-items: center; }",
      properties: ["align-items"],
      version: 1,
    };
    const patch = (identity: typeof identityA, body: unknown) => api("/api/sessions/patch_session_001", {
      body: JSON.stringify(body),
      headers: identityHeaders(identity, { "content-type": "application/json" }),
      method: "PATCH",
    });
    assert.equal((await patch(identityB, { pins: [{ diagnosis, pinId }] })).status, 404);
    assert.equal((await patch(identityA, { pins: [{ diagnosis: { cause: "", version: 1 }, pinId }] })).status, 400);
    assert.equal((await patch(identityA, { pins: [{ diagnosis, pinId: "unknown_pin" }] })).status, 400);

    const patched = await jsonBody(await patch(identityA, {
      pins: [{
        diagnosis,
        evidence: {
          items: [{ at: "2026-09-08T00:00:01.000Z", grade: "same_page", kind: "error", message: "boom", origin: "https://example.test" }],
          version: 1,
        },
        pinId,
      }],
      reproduction: {
        steps: [{ at: "2026-09-08T00:00:00.000Z", kind: "navigate", url: "https://example.test/patch_session_001" }],
        version: 1,
      },
    }));
    assert.equal(patched.ok, true);
    const stored = await jsonBody(await api("/api/sessions/patch_session_001", {
      headers: identityHeaders(identityA),
    }));
    assert.ok(isRecord(stored.session) && Array.isArray(stored.session.pins) && isRecord(stored.session.pins[0]));
    assert.ok(isRecord(stored.session.pins[0].diagnosis));
    assert.equal(stored.session.pins[0].diagnosis.cause, "Flex container lacks align-items");
    assert.ok(isRecord(stored.session.pins[0].evidence) && Array.isArray(stored.session.pins[0].evidence.items));
    assert.equal(stored.session.pins[0].evidence.items.length, 1);
    assert.ok(isRecord(stored.session.reproduction) && Array.isArray(stored.session.reproduction.steps));
    assert.equal(stored.session.reproduction.steps.length, 1);

    const cleared = await jsonBody(await patch(identityA, { pins: [{ evidence: null, pinId }], reproduction: null }));
    assert.ok(isRecord(cleared.session) && Array.isArray(cleared.session.pins) && isRecord(cleared.session.pins[0]));
    assert.equal(cleared.session.pins[0].evidence, undefined);
    assert.equal(cleared.session.reproduction, undefined);
    assert.ok(isRecord(cleared.session.pins[0].diagnosis));
  });

  test("keeps loop metrics isolated between installations", async () => {
    await register(identityA);
    await register(identityB);
    await exerciseClosedLoopIsolation(
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityA, init.headers),
      }),
      (path, init = {}) => api(path, {
        ...init,
        headers: identityHeaders(identityB, init.headers),
      }),
    );
  });

  test("stores human pin comments for the signed-in account and hides them from everyone else", async () => {
    const ownerMail = "comments-owner@example.test";
    const owner = await paidProCookie(TEST_ENV, ownerMail);
    const other = await paidProCookie(owner.env, "comments-other@example.test");
    const env = other.env;
    const auth = await jsonBody(await api("/api/auth/session", { headers: { cookie: owner.cookie } }, env));
    assert.ok(isRecord(auth.session));
    assert.equal(auth.session.email, ownerMail);
    const actorId = auth.session.userId;
    assert.equal(typeof actorId, "string");

    const secret = "owner only text";
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "comment_capture_a",
        image: VALID_PNG,
        page: { title: "Comments", url: "https://example.test/comments" },
        pins: [
          { comment: "One", kind: "element", pinId: "pin_one" },
          { comment: "Two", kind: "element", pinId: "pin_two" },
        ],
      }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 201);
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "comment_capture_b",
        image: VALID_PNG,
        page: { title: "Other comments", url: "https://example.test/comments-b" },
        pins: [{ comment: "Other", kind: "element", pinId: "pin_one" }],
      }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 201);

    const created = await api("/api/sessions/comment_capture_a/pins/pin_one/comments", {
      body: JSON.stringify({
        actorId: "browser-user",
        actorLabel: "Spoofed",
        actorType: "agent",
        body: `  ${secret}  `,
      }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env);
    assert.equal(created.status, 200);
    const createdBody = await jsonBody(created);
    assert.equal(createdBody.ok, true);
    assert.ok(isRecord(createdBody.comment));
    assert.equal(createdBody.comment.body, secret);
    assert.equal(createdBody.comment.actorId, actorId);
    assert.equal(createdBody.comment.actorLabel, ownerMail);
    assert.equal(createdBody.comment.actorType, "human");
    assert.equal(createdBody.comment.pinId, "pin_one");
    assert.equal(createdBody.comment.captureId, "comment_capture_a");

    assert.equal((await api("/api/sessions/comment_capture_a/pins/pin_two/comments", {
      body: JSON.stringify({ body: "second note" }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 200);
    assert.equal((await api("/api/sessions/comment_capture_a/pins/pin_one/comments", {
      body: JSON.stringify({ body: "   " }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 400);
    assert.equal((await api("/api/sessions/comment_capture_a/pins/pin_one/comments", {
      body: JSON.stringify({ body: "a".repeat(2001) }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 400);
    const missingPin = await api("/api/sessions/comment_capture_a/pins/pin_missing/comments", {
      body: JSON.stringify({ body: "does not belong" }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env);
    assert.equal(missingPin.status, 404);
    assert.equal(JSON.stringify(await missingPin.json()).includes("does not belong"), false);

    const listed = await jsonBody(await api("/api/sessions/comment_capture_a", {
      headers: { cookie: owner.cookie },
    }, env));
    assert.ok(Array.isArray(listed.comments));
    assert.deepEqual(listed.comments.map((item) => {
      assert.ok(isRecord(item));
      return item.body;
    }), [secret, "second note"]);
    assert.deepEqual(listed.comments.map((item) => {
      assert.ok(isRecord(item));
      return item.pinId;
    }), ["pin_one", "pin_two"]);
    const isolated = await jsonBody(await api("/api/sessions/comment_capture_b", {
      headers: { cookie: owner.cookie },
    }, env));
    assert.deepEqual(isolated.comments, []);

    const denied = await api("/api/sessions/comment_capture_a", { headers: { cookie: other.cookie } }, env);
    assert.equal(denied.status, 404);
    assert.equal(JSON.stringify(await denied.json()).includes(secret), false);
    const anonymous = await api("/api/sessions/comment_capture_a/pins/pin_one/comments", {
      body: JSON.stringify({ body: secret }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }, env);
    assert.equal(anonymous.status, 401);
    assert.equal(JSON.stringify(await anonymous.json()).includes(secret), false);

    assert.equal((await api("/api/history/comment_capture_a", {
      headers: { cookie: owner.cookie },
      method: "DELETE",
    }, env)).status, 200);
    assert.equal((await api("/api/shots", {
      body: JSON.stringify({
        id: "comment_capture_a",
        image: VALID_PNG,
        page: { title: "Comments", url: "https://example.test/comments" },
        pins: [{ comment: "One", kind: "element", pinId: "pin_one" }],
      }),
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      method: "POST",
    }, env)).status, 201);
    const afterDelete = await jsonBody(await api("/api/sessions/comment_capture_a", {
      headers: { cookie: owner.cookie },
    }, env));
    assert.deepEqual(afterDelete.comments, []);
  });
});

describe("local export import", () => {
  beforeEach(() => resetCloudMemoryStateForTests());

  function exportManifest(overrides: Record<string, unknown> = {}) {
    return {
      batches: [],
      collections: [
        { createdAt: "2026-10-01T00:00:00.000Z", id: "localInbox01", isProtected: true, name: "Inbox", parentId: null, position: 0, projectId: "localPersonal", updatedAt: "2026-10-01T00:00:00.000Z" },
        { createdAt: "2026-10-01T00:00:00.000Z", id: "workRoot0001", isProtected: false, name: "Root", parentId: null, position: 0, projectId: "workProject1", updatedAt: "2026-10-01T00:00:00.000Z" },
        { createdAt: "2026-10-01T00:00:00.000Z", id: "workChild001", isProtected: false, name: "Child", parentId: "workRoot0001", position: 0, projectId: "workProject1", updatedAt: "2026-10-01T00:00:00.000Z" },
      ],
      exportedAt: "2026-10-07T00:00:00.000Z",
      format: "pinar-local-export",
      projects: [
        { createdAt: "2026-10-01T00:00:00.000Z", icon: "user-round", id: "localPersonal", isProtected: true, name: "Personal", position: 0, updatedAt: "2026-10-01T00:00:00.000Z" },
        { createdAt: "2026-10-01T00:00:00.000Z", icon: "briefcase", id: "workProject1", isProtected: false, name: "Work", position: 1, updatedAt: "2026-10-01T00:00:00.000Z" },
      ],
      schemaVersion: 1,
      sessions: [],
      source: { runtime: "local", version: "0.7.0" },
      ...overrides,
    };
  }

  function importStructureRequest(identity: typeof identityA | null, body: unknown) {
    return api("/api/import/structure", {
      body: JSON.stringify(body),
      headers: identity ? identityHeaders(identity, { "content-type": "application/json" }) : { "content-type": "application/json" },
      method: "POST",
    });
  }

  function importBody(overrides: Record<string, unknown> = {}) {
    return { ...exportManifest(), sessionIds: ["localSession01"], ...overrides };
  }

  test("imports projects and collections under owner-derived ids and maps personal and inbox onto the account's", async () => {
    assert.equal((await register(identityA)).status, 201);
    const response = await importStructureRequest(identityA, importBody());
    assert.equal(response.status, 200);
    const body = await jsonBody(response);
    assert.ok(isRecord(body.projectIds) && isRecord(body.collectionIds) && isRecord(body.sessionIds) && isRecord(body.batchIds));
    const workId = body.projectIds.workProject1;
    assert.ok(typeof workId === "string" && workId !== "workProject1");
    assert.match(String(body.sessionIds.localSession01), /^[A-Za-z0-9_-]{22}$/);
    const tree = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityA) }));
    assert.ok(isRecord(tree.tree) && Array.isArray(tree.tree.projects));
    const personal = tree.tree.projects.find((project: Record<string, unknown>) => project.isProtected);
    const work = tree.tree.projects.find((project: Record<string, unknown>) => project.id === workId);
    assert.ok(isRecord(personal) && isRecord(work));
    assert.equal(body.projectIds.localPersonal, personal.id);
    assert.ok(Array.isArray(personal.collections) && isRecord(personal.collections[0]));
    assert.equal(body.collectionIds.localInbox01, personal.collections[0].id);
    assert.ok(Array.isArray(work.collections));
    const child = work.collections.find((collection: Record<string, unknown>) => collection.id === body.collectionIds.workChild001);
    assert.ok(isRecord(child));
    assert.equal(child.parentId, body.collectionIds.workRoot0001);

    const again = await jsonBody(await importStructureRequest(identityA, importBody()));
    assert.deepEqual(again, body);
    const treeAgain = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityA) }));
    assert.ok(isRecord(treeAgain.tree) && Array.isArray(treeAgain.tree.projects));
    assert.equal(treeAgain.tree.projects.length, 2);
  });

  test("gives another account its own stable ids for the same export", async () => {
    await register(identityA);
    await register(identityB);
    const mine = await jsonBody(await importStructureRequest(identityA, importBody()));
    const first = await jsonBody(await importStructureRequest(identityB, importBody()));
    const second = await jsonBody(await importStructureRequest(identityB, importBody()));
    assert.deepEqual(second, first);
    assert.ok(isRecord(mine.projectIds) && isRecord(first.projectIds) && isRecord(mine.sessionIds) && isRecord(first.sessionIds));
    assert.notEqual(first.projectIds.workProject1, mine.projectIds.workProject1);
    assert.notEqual(first.sessionIds.localSession01, mine.sessionIds.localSession01);
    const tree = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityB) }));
    assert.ok(isRecord(tree.tree) && Array.isArray(tree.tree.projects));
    assert.equal(tree.tree.projects.length, 2);
  });

  test("cannot reach the account's protected inbox through a forged collection id", async () => {
    await register(identityA);
    const tree = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityA) }));
    assert.ok(isRecord(tree.tree) && Array.isArray(tree.tree.projects));
    const personal = tree.tree.projects.find((project: Record<string, unknown>) => project.isProtected);
    assert.ok(isRecord(personal) && Array.isArray(personal.collections) && isRecord(personal.collections[0]));
    const inboxId = String(personal.collections[0].id);
    const forged = exportManifest();
    forged.collections[1] = { ...forged.collections[1], id: inboxId, name: "Renamed" };
    forged.collections[2] = { ...forged.collections[2], parentId: inboxId };
    assert.equal((await importStructureRequest(identityA, { ...forged, sessionIds: [] })).status, 200);
    const after = await jsonBody(await api("/api/project-tree", { headers: identityHeaders(identityA) }));
    assert.ok(isRecord(after.tree) && Array.isArray(after.tree.projects));
    const personalAfter = after.tree.projects.find((project: Record<string, unknown>) => project.isProtected);
    assert.ok(isRecord(personalAfter) && Array.isArray(personalAfter.collections));
    const inbox = personalAfter.collections.find((collection: Record<string, unknown>) => collection.id === inboxId);
    assert.ok(isRecord(inbox));
    assert.equal(inbox.name, personal.collections[0].name);
  });

  test("refuses sessions in the structure call and malformed session ids", async () => {
    await register(identityA);
    const withSessions = await importStructureRequest(identityA, importBody({ sessions: [{ id: "x" }] }));
    assert.equal(withSessions.status, 400);
    assert.equal((await importStructureRequest(identityA, importBody({ sessionIds: ["../bad"] }))).status, 400);
    assert.equal((await importStructureRequest(identityA, importBody({ sessionIds: ["dup", "dup"] }))).status, 400);
    assert.equal((await importStructureRequest(identityA, importBody({ sessionIds: undefined }))).status, 400);
  });

  test("refuses anonymous requests and invalid exports", async () => {
    await register(identityA);
    assert.equal((await importStructureRequest(null, importBody())).status, 401);
    const invalid = await importStructureRequest(identityA, importBody({ format: "other" }));
    assert.equal(invalid.status, 400);
    assert.equal((await jsonBody(invalid)).code, "invalid_export");
  });
});


function emailForm(path: string, fields: Record<string, string>, env: CloudEnv, headers: HeadersInit = { origin: "https://pinar.test" }) {
  return api(path, {
    body: new URLSearchParams(fields),
    headers: { "content-type": "application/x-www-form-urlencoded", ...Object.fromEntries(new Headers(headers)) },
    method: "POST",
  }, env);
}

function emailFormLegalFields() {
  return Object.fromEntries(Object.entries(REMOTE_FREE_LEGAL_ACCEPTANCE)
    .map(([key, value]) => [`legalAcceptance[${key}]`, String(value)]));
}

function authSqlite(db: Database): NonNullable<CloudEnv["DB"]> {
  return {
    async batch(statements) { return Promise.all(statements.map((statement) => statement.run())); },
    prepare(query) {
      let params: (string | number | null)[] = [];
      const statement = {
        async all() { return { results: db.query<Record<string, unknown>, (string | number | null)[]>(query).all(...params) }; },
        bind(...values: unknown[]) {
          params = values.map((value) => {
            if (typeof value === "string" || typeof value === "number" || value === null) return value;
            throw new Error("Unsupported auth test binding");
          });
          return statement;
        },
        async first() { return db.query<Record<string, unknown>, (string | number | null)[]>(query).get(...params); },
        async run() { return { meta: { changes: db.query(query).run(...params).changes } }; },
      };
      return statement;
    },
  };
}

async function withAuthDatabase(run: (db: Database, env: CloudEnv, codes: string[]) => Promise<void>) {
  const db = new Database(":memory:");
  db.exec(readFileSync(new URL("../../schema.sql", import.meta.url), "utf8"));
  const mail = emailBinding();
  try {
    await run(db, { ...TEST_ENV, DB: authSqlite(db), EMAIL: mail.binding }, mail.codes);
  } finally {
    db.close();
  }
}

function formLocation(response: Response) {
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return new URL(response.headers.get("location") || "", "https://pinar.test");
}

describe("native email sign-in and durable auth history", () => {
  beforeEach(() => {
    resetCloudMemoryStateForTests();
    setCloudNowForTests("2026-10-28T12:00:00.000Z");
  });

  test("requests and verifies with an HttpOnly email cookie, internal redirect and session cookie", async () => {
    await withAuthDatabase(async (db, env, codes) => {
      const email = "native@studio.example";
      const requested = await emailForm("/api/auth/email-codes", { email, returnTo: "/app?view=all" }, env);
      const location = formLocation(requested);
      const cookie = requested.headers.get("set-cookie") || "";
      assert.equal(location.searchParams.get("step"), "verify");
      assert.equal(location.searchParams.get("returnTo"), "/app?view=all");
      assert.ok(!location.href.includes("native"));
      for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=600"]) assert.ok(cookie.includes(attribute));
      const challenge = db.query<Record<string, unknown>, []>("SELECT * FROM email_challenges").get();
      assert.equal(challenge?.email, email);

      const verified = await emailForm("/api/auth/email-codes/verify", {
        code: codes[0], returnTo: "/app?view=all", ...emailFormLegalFields(),
      }, env, { cookie: cookie.split(";", 1)[0], origin: "https://pinar.test" });

      assert.equal(formLocation(verified).pathname, "/app");
      assert.equal(verified.headers.get("location"), "/app?view=all");
      const cookies = verified.headers.getSetCookie();
      const sessionCookie = cookies.find((value) => value.startsWith("pinar_session="));
      assert.ok(sessionCookie);
      assert.ok(cookies.some((value) => value.startsWith("pinar_signin_email=;") && value.includes("Max-Age=0")));
      const session = await jsonBody(await api("/api/auth/session", {
        headers: { cookie: sessionCookie.split(";", 1)[0] },
      }, env));
      assert.ok(isRecord(session.session));
      assert.equal(session.session.email, email);
      const events = db.query<Record<string, unknown>, []>("SELECT * FROM auth_events ORDER BY rowid").all();
      assert.deepEqual(events.map((event) => event.event), ["email_code_requested", "email_code_sent", "email_code_verified"]);
      for (const event of events) {
        assert.equal(event.transport, "form");
        assert.equal(event.recipient_domain, "studio.example");
        assert.match(String(event.id), /^aev_/);
        assert.equal(event.created_at, challenge?.created_at);
      }
      assert.equal(events[1].challenge_id, challenge?.id);
      assert.equal(events[2].challenge_id, challenge?.id);
      assert.ok(events[2].user_id);
      const serialized = JSON.stringify(events);
      assert.ok(!serialized.includes(email));
      assert.ok(!serialized.includes(codes[0]));
      assert.ok(!serialized.includes("user_agent"));
      assert.ok(events.every((event) => !Object.hasOwn(event, "ip") && !Object.hasOwn(event, "user_agent")));
    });
  });

  test("rejects foreign, missing and null origins before any side effect, with same-origin Referer fallback", async () => {
    await withAuthDatabase(async (db, env) => {
      for (const path of ["/api/auth/email-codes", "/api/auth/email-codes/verify"]) {
        const rejectedHeaders: HeadersInit[] = [
          { origin: "https://foreign.test", referer: "https://pinar.test/sign-in" },
          { referer: "https://foreign.test/sign-in" },
          { origin: "null", referer: "https://pinar.test/sign-in" },
          {},
        ];
        for (const headers of rejectedHeaders) {
          const response = await emailForm(path, { email: "csrf@studio.example", code: "123456" }, env, headers);
          assert.equal(response.status, 403);
        }
      }
      for (const table of ["email_challenges", "auth_events", "auth_rate_limits"]) {
        assert.deepEqual(db.query(`SELECT * FROM ${table}`).all(), []);
      }
      const accepted = await emailForm("/api/auth/email-codes", { email: "referer@studio.example" }, env, { referer: "https://pinar.test/sign-in" });
      assert.equal(accepted.status, 303);
    });
  });

  test("redirects wrong codes and legal failures without consuming a valid challenge", async () => {
    await withAuthDatabase(async (db, env, codes) => {
      const email = "retry@studio.example";
      await emailForm("/api/auth/email-codes", { email }, env);
      const headers = { cookie: `pinar_signin_email=${encodeURIComponent(email)}`, origin: "https://pinar.test" };
      const wrongCode = codes[0] === "000000" ? "111111" : "000000";

      const invalid = await emailForm("/api/auth/email-codes/verify", { code: wrongCode }, env, headers);
      assert.equal(formLocation(invalid).searchParams.get("error"), "invalid_code");
      assert.equal(formLocation(invalid).searchParams.get("step"), "verify");
      const legal = await emailForm("/api/auth/email-codes/verify", { code: codes[0] }, env, headers);
      assert.equal(formLocation(legal).searchParams.get("error"), "legal_required");
      const verified = await emailForm("/api/auth/email-codes/verify", {
        code: codes[0], returnTo: "//evil.test", ...emailFormLegalFields(),
      }, env, headers);
      assert.equal(verified.headers.get("location"), "/app");
      const invalidEvent = db.query<Record<string, unknown>, []>("SELECT * FROM auth_events WHERE event = 'email_code_invalid'").get();
      assert.equal(invalidEvent?.recipient_domain, "studio.example");
      assert.equal(invalidEvent?.transport, "form");
      assert.ok(invalidEvent?.challenge_id);
    });
  });

  test("redirects a locked or expired form challenge with its own error only for the right code", async () => {
    await withAuthDatabase(async (_db, env, codes) => {
      // ARRANGE
      const headers = (email: string) => ({ cookie: `pinar_signin_email=${encodeURIComponent(email)}`, origin: "https://pinar.test" });
      const wrongFor = (code: string) => code === "000000" ? "111111" : "000000";
      await emailForm("/api/auth/email-codes", { email: "locked@studio.example" }, env);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await emailForm("/api/auth/email-codes/verify", { code: wrongFor(codes[0]) }, env, headers("locked@studio.example"));
      }
      await emailForm("/api/auth/email-codes", { email: "late@studio.example" }, env);
      setCloudNowForTests("2026-10-28T12:10:01.000Z");

      // ACT
      const wrong = [
        await emailForm("/api/auth/email-codes/verify", { code: wrongFor(codes[0]) }, env, headers("locked@studio.example")),
        await emailForm("/api/auth/email-codes/verify", { code: wrongFor(codes[1]) }, env, headers("late@studio.example")),
        await emailForm("/api/auth/email-codes/verify", { code: "123456" }, env, headers("nobody@studio.example")),
      ];
      const locked = await emailForm("/api/auth/email-codes/verify", { code: codes[0] }, env, headers("locked@studio.example"));
      const expired = await emailForm("/api/auth/email-codes/verify", { code: codes[1] }, env, headers("late@studio.example"));

      // ASSERT
      const wrongAnswers = wrong.map((response) => ({ cookies: response.headers.getSetCookie(), location: formLocation(response).href }));
      assert.deepEqual(wrongAnswers, Array(3).fill({ cookies: [], location: "https://pinar.test/sign-in?returnTo=%2Fapp&step=verify&error=invalid_code" }));
      assert.equal(formLocation(locked).searchParams.get("error"), "too_many_attempts");
      assert.equal(formLocation(expired).searchParams.get("error"), "code_expired");
      assert.equal(formLocation(expired).searchParams.get("step"), "verify");
    });
  });

  test("uses the same request and verify rate limits for forms", async () => {
    await withAuthDatabase(async (db, env) => {
      const email = "limited@studio.example";
      for (let count = 0; count < 5; count += 1) {
        assert.equal((await emailForm("/api/auth/email-codes", { email }, env)).status, 303);
      }
      const limited = await emailForm("/api/auth/email-codes", { email }, env);
      assert.equal(formLocation(limited).searchParams.get("error"), "rate_limited");
      for (let count = 0; count < 10; count += 1) {
        await emailForm("/api/auth/email-codes/verify", { email, code: "000000" }, env);
      }
      const verifyLimited = await emailForm("/api/auth/email-codes/verify", { email, code: "000000" }, env);
      assert.equal(formLocation(verifyLimited).searchParams.get("error"), "rate_limited");
      assert.equal(formLocation(verifyLimited).searchParams.get("step"), "verify");
      const events = db.query<Record<string, unknown>, []>("SELECT * FROM auth_events WHERE event = 'email_code_rate_limited'").all();
      assert.equal(events.length, 2);
      assert.ok(events.every((event) => event.transport === "form" && event.recipient_domain === "studio.example"));
    });
  });

  test("refuses control characters in returnTo and writes no history for malformed input or past the global budget", async () => {
    await withAuthDatabase(async (db, env, codes) => {
      const email = "budget@studio.example";
      assert.equal((await emailForm("/api/auth/email-codes", { email }, env)).status, 303);
      // URL parsing strips the tab, and dot segments collapse to "//", so each of
      // these would otherwise leave the site after a legitimate sign-in.
      const payloads = ["/" + String.fromCharCode(9) + "/evil.test", "/.//evil.test", "/a/..//evil.test", "/%2e//evil.test"];
      for (const [index, returnTo] of payloads.entries()) {
        if (index > 0) assert.equal((await emailForm("/api/auth/email-codes", { email }, env)).status, 303);
        const verified = await emailForm("/api/auth/email-codes/verify", {
          code: codes[index], email, returnTo, ...emailFormLegalFields(),
        }, env);
        const location = verified.headers.get("location") ?? "";
        assert.ok(location.startsWith("/") && !location.startsWith("//"), JSON.stringify(returnTo));
        assert.equal(new URL(location, "https://pinar.test").origin, "https://pinar.test");
      }

      db.exec("DELETE FROM auth_events");
      for (let count = 0; count < 40; count += 1) {
        await requestEmailCode("not-an-email", env);
        await verifyEmailCode("not-an-email", "1", env);
      }
      assert.equal(db.query<{ total: number }, []>("SELECT COUNT(*) AS total FROM auth_events").get()?.total, 0);

      assert.equal((await requestEmailCode("second@studio.example", env)).status, 202);
      const recorded = db.query<{ total: number }, []>("SELECT COUNT(*) AS total FROM auth_events").get()?.total ?? 0;
      assert.ok(recorded > 0);
      db.exec("UPDATE auth_rate_limits SET attempts = 600 WHERE action = 'auth-events'");
      assert.equal((await requestEmailCode("third@studio.example", env)).status, 202);
      assert.equal(db.query<{ total: number }, []>("SELECT COUNT(*) AS total FROM auth_events").get()?.total, recorded);
    });
  });

  test("keeps JSON responses and records fetch events, even when auth event storage fails", async () => {
    await withAuthDatabase(async (db, env, codes) => {
      const email = "fetch@studio.example";
      const requested = await requestEmailCode(email, env);
      assert.equal(requested.status, 202);
      assert.deepEqual(await jsonBody(requested), { accepted: true, expiresInSeconds: 600 });
      const verified = await verifyEmailCode(email, codes[0], env);
      assert.equal(verified.status, 200);
      assert.equal((await jsonBody(verified)).redirectTo, "/app");
      assert.deepEqual(db.query<Record<string, unknown>, []>("SELECT DISTINCT transport FROM auth_events").all(), [{ transport: "fetch" }]);
      db.exec("DROP TABLE auth_events");

      const errors = await capturedLines("error", async () => {
        assert.equal((await requestEmailCode(email, env)).status, 202);
        assert.equal((await verifyEmailCode(email, codes[1], env)).status, 200);
        assert.equal((await emailForm("/api/auth/email-codes", { email }, env)).status, 303);
        assert.equal((await emailForm("/api/auth/email-codes/verify", { email, code: codes[2] }, env)).status, 303);
      });
      assert.ok(errors.length > 0);
      assert.ok(errors.every((line) => line === "auth_event_write_failed"));
    });
  });

  test("records delivery failure and missing configuration without exposing recipient addresses", async () => {
    await withAuthDatabase(async (db, env) => {
      const email = "delivery@studio.example";
      const failed = failingEmailBinding(null);
      await capturedLines("error", async () => {
        const delivery = await emailForm("/api/auth/email-codes", { email }, { ...env, EMAIL: failed.binding });
        assert.equal(formLocation(delivery).searchParams.get("error"), "delivery_failed");
        assert.equal((await verifyEmailCode(email, failed.codes[0], env)).status, 400);
        const unavailable = await emailForm("/api/auth/email-codes", { email }, { ...env, DEPLOYMENT_ENV: "production", EMAIL: undefined });
        assert.equal(formLocation(unavailable).searchParams.get("error"), "unavailable");
      });
      const events = db.query<Record<string, unknown>, []>("SELECT * FROM auth_events ORDER BY rowid").all();
      assert.ok(events.some((event) => event.event === "email_code_delivery_failed" && event.challenge_id && event.transport === "form"));
      assert.ok(events.some((event) => event.event === "email_code_not_configured" && event.transport === "form"));
      assert.ok(!JSON.stringify(events).includes(email));
    });
  });

  test("keeps generic form responses for known, unknown and disposable addresses", async () => {
    const mail = emailBinding();
    const env: CloudEnv = { ...TEST_ENV, EMAIL: mail.binding };
    seedCloudAccountForTests({ email: "known@studio.example", plan: "pro" });
    const locations: string[] = [];
    for (const email of ["known@studio.example", "unknown@studio.example", "unknown@mailinator.com"]) {
      const response = await emailForm("/api/auth/email-codes", { email }, env);
      locations.push(formLocation(response).href);
    }
    assert.equal(new Set(locations).size, 1);
    assert.equal(mail.codes.length, 2);
  });

  test("redirects unexpected form failures with closed error codes", async () => {
    await withAuthDatabase(async (db, env) => {
      db.exec("DROP TABLE email_challenges");
      const fields = { email: "failure@studio.example", returnTo: "/app", code: "123456" };

      const requested = await emailForm("/api/auth/email-codes", fields, env);
      const verified = await emailForm("/api/auth/email-codes/verify", fields, env);

      assert.equal(formLocation(requested).searchParams.get("error"), "request_failed");
      assert.equal(formLocation(verified).searchParams.get("error"), "unavailable");
      assert.equal(formLocation(verified).searchParams.get("step"), "verify");
      assert.ok(!formLocation(requested).href.includes("failure"));
      assert.ok(!formLocation(verified).href.includes("123456"));
    });
  });

  test("the daily cleanup deletes only auth events older than 90 days", async () => {
    await withAuthDatabase(async (db, env) => {
      setCloudNowForTests("2026-10-28T12:00:00.000Z");
      const cutoff = new Date(Date.parse("2026-10-28T12:00:00.000Z") - 90 * 24 * 60 * 60 * 1000);
      const insert = db.query("INSERT INTO auth_events (id, created_at, event, transport) VALUES (?, ?, 'email_code_invalid', 'form')");
      insert.run("old", new Date(cutoff.getTime() - 1).toISOString());
      insert.run("boundary", cutoff.toISOString());
      insert.run("recent", "2026-10-28T12:00:00.000Z");

      await cleanupOldRecords(env);

      assert.deepEqual(db.query<{ id: string }, []>("SELECT id FROM auth_events ORDER BY id").all(), [{ id: "boundary" }, { id: "recent" }]);
    });
  });
});
