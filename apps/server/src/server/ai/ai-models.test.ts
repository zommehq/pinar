import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { readAiSettingsMetadata, writeAiSettings } from "@pinar/cli/ai-settings";
import { handleLocalAiRequest, resetLocalAiForTests, setLocalAiDependenciesForTests } from "./local-ai";

const ENDPOINT = "https://api.example.test/v1";
const NEW_ENDPOINT = "https://other.example.test/v1";
const KEY = "sk-list-secret-123456";
const MODEL = "model-a";

interface ProviderCall {
  authorization: string | null;
  url: string;
}

describe("POST /api/ai/models", () => {
  let root: string;
  let secret: string | null;
  let calls: ProviderCall[];
  let vaultWrites: string[];
  const vault = {
    clear: async () => { vaultWrites.push("clear"); secret = null; },
    get: async () => secret,
    set: async (value: string) => { vaultWrites.push("set"); secret = value; },
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pinar-ai-models-"));
    secret = null;
    calls = [];
    vaultWrites = [];
    await writeAiSettings({ apiKey: KEY, endpoint: ENDPOINT, mode: "byok", model: MODEL }, root, vault);
    setLocalAiDependenciesForTests({ vault, fetch: async () => Response.json({ data: [{ id: MODEL }] }) });
    vaultWrites.length = 0;
  });

  afterEach(() => {
    resetLocalAiForTests();
    rmSync(root, { recursive: true, force: true });
  });

  async function settingsRequest(path: string, method: string, input: Record<string, unknown>) {
    const response = await handleLocalAiRequest(new Request(`https://pinar.test${path}`, {
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json" },
      method,
    }), root, {
      getSession: () => null,
      saveSession: () => { throw new Error("settings requests never save a session"); },
    });
    assert.ok(response);
    const body: unknown = await response.json();
    assert.ok(typeof body === "object" && body !== null);
    return { body: body as Record<string, unknown>, status: response.status };
  }

  async function models(input: Record<string, unknown>) {
    const before = readFileSync(join(root, "ai.json"), "utf8");
    const response = await handleLocalAiRequest(new Request("https://pinar.test/api/ai/models", {
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }), root, {
      getSession: () => null,
      saveSession: () => { throw new Error("listing models never saves a session"); },
    });
    assert.ok(response);
    const body: unknown = await response.json();
    assert.ok(typeof body === "object" && body !== null);
    assert.equal(readFileSync(join(root, "ai.json"), "utf8"), before, "the route never writes settings");
    assert.deepEqual(vaultWrites, [], "the route never writes the vault");
    assert.equal(JSON.stringify(body).includes(KEY), false, "the route never leaks the key");
    return { body, status: response.status };
  }

  test("lists sorted, de-duplicated ids with the key resolved for the saved endpoint", async () => {
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
        return Response.json({ data: [{ id: "zeta" }, { id: "alpha" }, { id: "zeta" }, { id: 7 }, { id: "" }] });
      },
    });

    const response = await models({ endpoint: ENDPOINT, mode: "byok" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { models: [{ id: "alpha", kind: "language" }, { id: "zeta", kind: "language" }], ok: true });
    assert.deepEqual(calls, [{ authorization: `Bearer ${KEY}`, url: `${ENDPOINT}/models` }]);
  });

  test("accepts an explicit key for a new endpoint without saving it", async () => {
    const newKey = "sk-form-only-654321";
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
        return Response.json({ data: [{ id: MODEL }] });
      },
    });

    const response = await models({ apiKey: newKey, apiKeyEndpoint: `${NEW_ENDPOINT}/`, endpoint: NEW_ENDPOINT, mode: "byok" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { models: [{ id: MODEL, kind: "language" }], ok: true });
    assert.deepEqual(calls, [{ authorization: `Bearer ${newKey}`, url: `${NEW_ENDPOINT}/models` }]);
    assert.equal(readAiSettingsMetadata(root).endpoint, ENDPOINT);
  });

  test("never sends a supplied key to a changed endpoint without a binding", async () => {
    const newKey = "sk-unbound-654321";
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
        return Response.json({ data: [{ id: MODEL }] });
      },
    });

    const unbound = await models({ apiKey: newKey, endpoint: NEW_ENDPOINT, mode: "byok" });
    const wrongBinding = await models({ apiKey: newKey, apiKeyEndpoint: ENDPOINT, endpoint: NEW_ENDPOINT, mode: "byok" });

    for (const response of [unbound, wrongBinding]) {
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { models: [], ok: true, reason: "ai_auth_failed" });
    }
    assert.deepEqual(calls, [], "no provider request carries an unbound key");
  });

  test("Test and Save accept a typed key bound to the endpoint in the request", async () => {
    const newKey = "sk-explicit-654321";
    const payload = { apiKey: newKey, apiKeyEndpoint: NEW_ENDPOINT, endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL };
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
        return Response.json({ data: [{ id: MODEL }] });
      },
    });

    const tested = await settingsRequest("/api/ai/settings/test", "POST", payload);
    assert.equal(tested.status, 200);
    assert.equal(tested.body.ok, true);
    assert.deepEqual(calls, [{ authorization: `Bearer ${newKey}`, url: `${NEW_ENDPOINT}/models` }]);
    assert.deepEqual(vaultWrites, [], "Test never writes settings");

    const saved = await settingsRequest("/api/ai/settings", "PATCH", payload);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.ok, true);
    assert.equal(saved.body.hasApiKey, true);
    assert.equal(saved.body.endpoint, NEW_ENDPOINT);
    assert.ok(saved.body.tested, "Save reports a connection probe with the supplied key");
    assert.deepEqual(calls, [
      { authorization: `Bearer ${newKey}`, url: `${NEW_ENDPOINT}/models` },
      { authorization: `Bearer ${newKey}`, url: `${NEW_ENDPOINT}/models` },
    ]);
    assert.deepEqual(vaultWrites, ["set"]);
    assert.deepEqual(JSON.parse(secret!), { endpoint: NEW_ENDPOINT, key: newKey });
  });

  test("Test and Save refuse a key with a stale binding", async () => {
    const newKey = "sk-stale-654321";
    const payload = { apiKey: newKey, apiKeyEndpoint: ENDPOINT, endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL };
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
        return Response.json({ data: [{ id: MODEL }] });
      },
    });

    for (const [path, method] of [["/api/ai/settings/test", "POST"], ["/api/ai/settings", "PATCH"]] as const) {
      const response = await settingsRequest(path, method, payload);
      assert.equal(response.status, 502);
      assert.equal(response.body.code, "ai_auth_failed");
    }
    assert.deepEqual(calls, [], "no provider request carries a stale key");
    assert.deepEqual(vaultWrites, []);
  });

  test("never sends the stored key to a changed endpoint without a typed key", async () => {
    const response = await models({ endpoint: NEW_ENDPOINT, mode: "byok" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { models: [], ok: true, reason: "ai_auth_failed" });
    assert.deepEqual(calls, []);
  });

  test("lists a local OpenAI-compatible endpoint without a key", async () => {
    writeFileSync(join(root, "ai.json"), JSON.stringify({ endpoint: ENDPOINT, mode: "local", model: MODEL }));
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
        return Response.json({ data: [{ id: MODEL }, { id: "second" }] });
      },
    });

    const response = await models({ endpoint: ENDPOINT, mode: "local" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { models: [{ id: MODEL, kind: "language" }, { id: "second", kind: "language" }], ok: true });
    assert.deepEqual(calls, [{ authorization: null, url: `${ENDPOINT}/models` }]);
  });

  for (const [name, fetch, reason] of [
    ["empty list", async () => Response.json({ data: [] }), "ai_models_empty"],
    ["HTTP 401", async () => new Response('{"error":"provider-secret-detail"}', { status: 401 }), "ai_auth_failed"],
    ["timeout", async () => { throw new DOMException("timed out", "TimeoutError"); }, "ai_timeout"],
    ["non-JSON", async () => new Response("provider-secret-detail", { status: 200 }), "invalid_ai_response"],
    ["oversized body", async () => Response.json({ data: [{ id: "x".repeat(1_100_000) }] }), "ai_response_too_large"],
    ["unexpected shape", async () => Response.json({ data: { id: MODEL } }), "invalid_ai_response"],
    ["non-OpenAI-compatible route", async () => new Response("not found", { status: 404 }), "ai_model_unavailable"],
  ] as const) {
    test(`falls back with a reason on ${name}`, async () => {
      setLocalAiDependenciesForTests({ vault, fetch });
      const response = await models({ endpoint: ENDPOINT, mode: "byok" });

      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { models: [], ok: true, reason });
      assert.equal(JSON.stringify(response.body).includes("provider-secret-detail"), false);
    });
  }

  test("rejects an unknown mode without probing", async () => {
    const response = await models({ endpoint: ENDPOINT, mode: "bogus" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { models: [], ok: true, reason: "invalid_request" });
    assert.deepEqual(calls, []);
  });
});
