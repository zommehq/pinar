import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("./background.js", import.meta.url), "utf8");
const base = (port) => `http://127.0.0.1:${port}`;
const response = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

function sessionStorage(initial = {}) {
  const values = { ...initial };
  return {
    values,
    get: async (defaults) => ({ ...defaults, ...values }),
    set: async (items) => {
      Object.assign(values, items);
    },
  };
}

// Each call is a fresh service worker; passing the same storage simulates a restart.
function localBackground(fetch, session = sessionStorage()) {
  const context = vm.createContext({
    chrome: { storage: { session } },
    fetch,
    pinarPorts: () => [17373, 17374, 17375],
    getSettings: async () => ({ storageMode: "local", language: "en" }),
    getBestLanguage: () => "en",
    atob,
    Blob,
    FormData,
  });
  vm.runInContext([
    source.slice(source.indexOf("async function findShotBase()"), source.indexOf("function cloudEndpoint(")),
    source.slice(source.indexOf("let localCapabilityCache ="), source.indexOf("async function fetchSavedViewerMarkdown(")),
    source.slice(source.indexOf("function audioBlobFromDataUrl("), source.indexOf("const BATCH_STORAGE_KEY =")),
  ].join("\n"), context);
  return context;
}

test("prefers the port that supplied a capability over a lower health-only port", async () => {
  // Arrange: both ports claim to be Pinar; only the higher one supplies a capability.
  const calls = [];
  const background = localBackground(async (url) => {
    calls.push(url);
    if (url === `${base(17374)}/api/local/capability`) return response({ token: "paired-token" });
    if (url.endsWith("/api/health")) return response({ ok: true, service: "pinar" });
    return response({}, 403);
  });
  await background.getLocalCapability(base(17374));

  // Act: discover twice with the existing capability in memory.
  const first = await background.findShotBase();
  const second = await background.findShotBase();

  // Assert: neither discovery adopts the lower, unpaired port.
  assert.equal(first, base(17374));
  assert.equal(second, base(17374));
  assert.equal(calls.filter((url) => url.endsWith("/api/local/capability")).length, 1);
});

test("checks a replacement port capability and skips invalid capabilities", async () => {
  // Arrange: the paired port goes away; the lowest remaining port has an invalid token.
  const calls = [];
  const background = localBackground(async (url) => {
    calls.push(url);
    if (url === `${base(17375)}/api/local/capability`) return response({ token: "previous-token" });
    if (url.endsWith("/api/health")) return response({ ok: !url.startsWith(base(17375)), service: "pinar" });
    if (url === `${base(17373)}/api/local/capability`) return response({ token: "" });
    if (url === `${base(17374)}/api/local/capability`) return response({ token: "replacement-token" });
    return response({ ok: true });
  });
  await background.getLocalCapability(base(17375));

  // Act: discover a replacement, then issue a local request.
  const selected = await background.findShotBase();
  await background.localFetch(selected, "/api/ai/status");

  // Assert: adoption required a valid capability and cached it for the next request.
  assert.equal(selected, base(17374));
  assert.ok(calls.includes(`${base(17373)}/api/local/capability`));
  assert.equal(calls.filter((url) => url === `${base(17374)}/api/local/capability`).length, 1);
});

test("keeps first-contact discovery without requesting a capability", async () => {
  // Arrange: no capability has been acquired and all ports claim to be Pinar.
  const calls = [];
  const background = localBackground(async (url) => {
    calls.push(url);
    assert.ok(url.endsWith("/api/health"));
    return response({ ok: true, service: "pinar" });
  });

  // Act.
  const selected = await background.findShotBase();

  // Assert: the existing lowest-port behavior is preserved.
  assert.equal(selected, base(17373));
  assert.equal(calls.length, 3);
});

test("returns no helper when no replacement supplies a valid capability", async () => {
  // Arrange.
  const background = localBackground(async (url) => {
    if (url === `${base(17375)}/api/local/capability`) return response({ token: "previous-token" });
    if (url.endsWith("/api/health")) return response({ ok: !url.startsWith(base(17375)), service: "pinar" });
    return response({}, 403);
  });
  await background.getLocalCapability(base(17375));

  // Act.
  const selected = await background.findShotBase();

  // Assert: discovery must not fall back to a health-only claimant.
  assert.equal(selected, null);
});

test("keeps the trusted port after a 401 whose renewal fails", async () => {
  // Arrange: paired with 17374; 17373 only answers health.
  let capability = "paired-token";
  const calls = [];
  const background = localBackground(async (url, init = {}) => {
    calls.push(url);
    if (url.endsWith("/api/health")) return response({ ok: true, service: "pinar" });
    if (url === `${base(17374)}/api/local/capability`) {
      return capability ? response({ token: capability }) : response({}, 503);
    }
    if (url === `${base(17374)}/api/ai/status`) {
      return init.headers?.["x-pinar-capability"] === "renewed-token" ? response({ ok: true }) : response({}, 401);
    }
    return response({}, 403);
  });
  await background.getLocalCapability(base(17374));

  // Act: a call returns 401, the renewal returns 503, then the helper recovers.
  capability = "";
  await assert.rejects(background.localFetch(base(17374), "/api/ai/status"));
  capability = "renewed-token";
  const selected = await background.findShotBase();
  const recovered = await background.localFetch(selected, "/api/ai/status").catch((error) => error);

  // Assert: discovery stays on the trusted port and never adopts the health-only one.
  assert.equal(selected, base(17374));
  assert.equal(recovered.status, 200);
  assert.ok(!calls.some((url) => url.startsWith(base(17373)) && !url.endsWith("/api/health")));
});

test("keeps the trusted port after the service worker restarts", async () => {
  // Arrange: paired with 17374 while 17373 only answers health.
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.endsWith("/api/health")) return response({ ok: true, service: "pinar" });
    if (url === `${base(17374)}/api/local/capability`) return response({ token: "paired-token" });
    return response({}, 403);
  };
  const session = sessionStorage();
  await localBackground(fetch, session).getLocalCapability(base(17374));

  // Act: a new worker over the same session storage discovers again.
  const restarted = localBackground(fetch, session);
  const selected = await restarted.findShotBase();

  // Assert: only the base was persisted, and the health-only port is never adopted.
  assert.equal(selected, base(17374));
  assert.deepEqual({ ...session.values }, { trustedLocalBase: base(17374) });
  assert.ok(!calls.some((url) => url.startsWith(base(17373)) && !url.endsWith("/api/health")));
});

test("uses a capability accepted while the health checks are pending", async () => {
  // Arrange: no trust yet; health answers are held until released.
  const held = [];
  const background = localBackground((url) => {
    if (url.endsWith("/api/health")) {
      return new Promise((resolve) => held.push(() => resolve(response({ ok: true, service: "pinar" }))));
    }
    if (url === `${base(17374)}/api/local/capability`) return Promise.resolve(response({ token: "paired-token" }));
    return Promise.resolve(response({}, 403));
  });

  // Act: discovery starts, the pairing completes, then health is released on both ports.
  const discovery = background.findShotBase();
  await background.getLocalCapability(base(17374));
  for (const release of held) release();
  const selected = await discovery;

  // Assert: the first-contact branch does not hand back the unverified lower port.
  assert.equal(held.length, 3);
  assert.equal(selected, base(17374));
});

test("ai_auth_failed invalidates positive voice readiness and fetches the next status", async () => {
  // Arrange: the initial status is cached, then the BYOK key is removed.
  let ready = true;
  let statusRequests = 0;
  const background = localBackground(async (url) => {
    if (url.endsWith("/api/health")) return response({ ok: true, service: "pinar" });
    if (url.endsWith("/api/local/capability")) return response({ token: "paired-token" });
    if (url.endsWith("/api/ai/status")) {
      statusRequests += 1;
      return response({ voiceReady: ready });
    }
    if (url.endsWith("/api/ai/voice-pin")) return response({ code: "ai_auth_failed", error: "Missing key" }, 401);
    throw new Error(`Unexpected request: ${url}`);
  });
  assert.equal((await background.localAiAvailability()).configured, true);
  assert.equal((await background.localAiAvailability()).configured, true);
  assert.equal(statusRequests, 1);
  ready = false;

  // Act: transcription fails and the next availability check must re-read status.
  await assert.rejects(background.transcribeVoiceComment({
    audioDataUrl: "data:audio/webm;base64,AQID",
    durationSeconds: 1,
  }), { code: "ai_auth_failed" });
  const availability = await background.localAiAvailability();

  // Assert.
  assert.equal(availability.configured, false);
  assert.equal(statusRequests, 2);
});
