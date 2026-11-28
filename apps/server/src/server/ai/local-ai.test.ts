import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  createAiCredentialVault,
  readAiSettings,
  readAiSettingsMetadata,
  writeAiSettings,
} from "@pinar/cli/ai-settings";
import { resetThinkingControlCacheForTests } from "../assistant/models";
import { localAssistantEndpoint } from "../assistant/retrieval/runtime-local";
import { AiInferenceError } from "./inference";
import { configuredProvider, handleLocalAiRequest, resetLocalAiForTests, setLocalAiDependenciesForTests } from "./local-ai";
import { OPENCODE_SESSION_HEADER } from "./opencode-go";

const ENDPOINT = "https://api.example.test/v1";
const NEW_ENDPOINT = "https://other.example.test/v1";
const TENANT_ENDPOINT = "https://api.example.test/tenant/v1";
const MODEL = "model-a";
const OLD_KEY = "sk-stored-key";

interface KeyRecord {
  endpoint: string;
  key: string;
}

function isKeyRecord(value: unknown): value is KeyRecord {
  return typeof value === "object" && value !== null && "endpoint" in value && "key" in value
    && typeof value.endpoint === "string" && typeof value.key === "string";
}

// Lets pending work run without waiting on a clock.
async function ticks(count: number) {
  for (let index = 0; index < count; index += 1) await new Promise((resolve) => setImmediate(resolve));
}

interface ProviderCall {
  authorization: string | null;
  url: string;
}

describe("PATCH local AI settings credential isolation", () => {
  let root: string;
  let secret: string | null;
  let calls: ProviderCall[];
  let vaultDown: boolean;
  // Like the real vaults: an unreachable backend reads as no key and fails
  // to delete.
  const vault = {
    clear: async () => {
      if (vaultDown) throw new Error("vault unavailable");
      secret = null;
    },
    get: async () => (vaultDown ? null : secret),
    set: async (value: string) => { secret = value; },
  };

  // The vault value: one record with the key and the destination it is bound to.
  function storedRecord(): KeyRecord | null {
    if (secret === null) return null;
    const value: unknown = JSON.parse(secret);
    assert.ok(isKeyRecord(value), "the vault holds a key record");
    return value;
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pinar-byok-endpoint-"));
    secret = null;
    calls = [];
    vaultDown = false;
    await writeAiSettings({ apiKey: OLD_KEY, endpoint: ENDPOINT, mode: "byok", model: MODEL }, root, vault);
    setLocalAiDependenciesForTests({ fetch: recordingFetch, vault });
  });

  async function recordingFetch(input: RequestInfo | URL, init?: RequestInit) {
    calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
    return Response.json({ data: [{ id: MODEL }, { id: "model-b" }], choices: [{ message: { content: "ok" } }] });
  }

  afterEach(() => {
    resetLocalAiForTests();
    rmSync(root, { recursive: true, force: true });
  });

  async function settings(method: string, input?: Record<string, unknown>, path = "/api/ai/settings") {
    const response = await handleLocalAiRequest(new Request(`https://pinar.test${path}`, {
      method,
      ...(input ? { body: JSON.stringify(input), headers: { "Content-Type": "application/json" } } : {}),
    }), root, {
      getSession: () => null,
      saveSession: () => { throw new Error("settings never saves a session"); },
    });
    assert.ok(response);
    const body: unknown = await response.json();
    assert.ok(typeof body === "object" && body !== null);
    return { body, status: response.status };
  }

  for (const apiKey of [undefined, "", "   "]) {
    test(`clears the old key when changing endpoint with apiKey=${JSON.stringify(apiKey)}`, async () => {
      // Arrange
      const input = { endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL, ...(apiKey !== undefined ? { apiKey } : {}) };

      // Act
      const response = await settings("PATCH", input);
      const stored = await readAiSettings(root, vault);

      // Assert
      assert.equal(response.status, 200);
      assert.equal(secret, null);
      assert.deepEqual(response.body, {
        ok: true, apiKeyPreview: "", endpoint: NEW_ENDPOINT, hasApiKey: false,
        mode: "byok", model: MODEL, transcriptionModel: "",
      });
      assert.equal(stored.hasApiKey, false);
      assert.deepEqual((await settings("GET")).body, response.body);
      await assert.rejects(async () => {
        const provider = await configuredProvider(root);
        await provider.run({ messages: [{ role: "user", content: "hello" }] }, { maxTokens: 10, timeoutMs: 1000 });
      }, (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed");
      assert.deepEqual(calls, [], "neither the save probe nor the next inference may send the old key");
    });
  }

  test("clears the old key when changing endpoint and switching to local mode", async () => {
    // Arrange
    const input = { endpoint: NEW_ENDPOINT, mode: "local", model: MODEL };

    // Act
    const response = await settings("PATCH", input);
    const provider = await configuredProvider(root);
    await provider.run({ messages: [{ role: "user", content: "hello" }] }, { maxTokens: 10, timeoutMs: 1000 });

    // Assert
    assert.equal(response.status, 200);
    assert.equal(secret, null);
    assert.equal((await readAiSettings(root, vault)).mode, "local");
    assert.deepEqual(calls, [
      { authorization: null, url: `${NEW_ENDPOINT}/models` },
      { authorization: null, url: `${NEW_ENDPOINT}/chat/completions` },
    ]);
  });

  test("replaces the key when changing endpoint with a new key", async () => {
    // Arrange
    const apiKey = "sk-replacement-key";

    // Act
    const response = await settings("PATCH", { apiKey, endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL });

    // Assert
    assert.equal(response.status, 200);
    assert.deepEqual(storedRecord(), { endpoint: NEW_ENDPOINT, key: apiKey });
    assert.equal((await readAiSettings(root, vault)).apiKey, apiKey);
    assert.ok("apiKeyPreview" in response.body);
    assert.equal(response.body.apiKeyPreview, "sk-r••••-key");
    assert.deepEqual(calls, [{ authorization: `Bearer ${apiKey}`, url: `${NEW_ENDPOINT}/models` }]);
  });

  test("keeps the key for the same normalized endpoint", async () => {
    // Arrange
    const endpoint = `  ${ENDPOINT}  `;

    // Act
    const response = await settings("PATCH", { endpoint, mode: "byok", model: MODEL });

    // Assert
    assert.equal(response.status, 200);
    assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
    assert.equal((await readAiSettings(root, vault)).endpoint, ENDPOINT);
    assert.deepEqual(calls, [{ authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/models` }]);
  });

  test("keeps the key and endpoint when changing only the model", async () => {
    // Arrange
    const model = "model-b";

    // Act
    const response = await settings("PATCH", { model });

    // Assert
    assert.equal(response.status, 200);
    assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
    assert.deepEqual(await readAiSettings(root, vault), {
      apiKey: OLD_KEY, endpoint: ENDPOINT, hasApiKey: true, mode: "byok", model, transcriptionModel: "",
    });
    assert.deepEqual(calls, [{ authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/models` }]);
  });

  for (const endpoint of [`${ENDPOINT}/`, `${ENDPOINT}//`, `${ENDPOINT}?region=eu`, "HTTPS://API.EXAMPLE.TEST:443/v1"]) {
    test(`keeps the key for the same effective destination ${endpoint}`, async () => {
      // Act
      const response = await settings("PATCH", { endpoint, mode: "byok", model: MODEL });

      // Assert
      assert.equal(response.status, 200);
      assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
      assert.equal((await readAiSettings(root, vault)).hasApiKey, true);
      assert.deepEqual(calls, [{ authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/models` }]);
    });
  }

  test("treats another path on the same host as a new destination", async () => {
    // Act
    const response = await settings("PATCH", { endpoint: `${ENDPOINT}/beta`, mode: "byok", model: MODEL });

    // Assert
    assert.equal(response.status, 200);
    assert.equal(secret, null);
    assert.deepEqual(calls, []);
  });

  for (const mode of [null, "bogus", 1, "pinar_cloud"]) {
    test(`rejects mode=${JSON.stringify(mode)} before probing or saving`, async () => {
      // Act
      const response = await settings("PATCH", { endpoint: NEW_ENDPOINT, mode, model: MODEL });

      // Assert
      assert.equal(response.status, 400);
      assert.ok("code" in response.body);
      assert.equal(response.body.code, "invalid_request");
      assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
      assert.equal(readAiSettingsMetadata(root).endpoint, ENDPOINT);
      assert.deepEqual(calls, []);
    });
  }

  test("binds the old key to its endpoint across a vault outage", async () => {
    // Arrange: the vault cannot be read or written, as the real ones report it.
    vaultDown = true;

    // Act: change to B without a key during the outage, then recover.
    const saved = await settings("PATCH", { endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL });
    vaultDown = false;
    const afterRecovery = await settings("GET");
    const inference = configuredProvider(root).then((provider) => provider.run(
      { messages: [{ role: "user", content: "hello" }] },
      { maxTokens: 10, timeoutMs: 1000 },
    ));

    // Assert: B is saved, the key survived the outage but stays bound to A.
    assert.equal(saved.status, 200);
    assert.equal(readAiSettingsMetadata(root).endpoint, NEW_ENDPOINT);
    assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
    assert.ok("hasApiKey" in afterRecovery.body && "apiKeyPreview" in afterRecovery.body);
    assert.equal(afterRecovery.body.hasApiKey, false);
    assert.equal(afterRecovery.body.apiKeyPreview, "");
    await assert.rejects(inference, (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed");
    assert.deepEqual(calls, [], "B never receives the key saved for A");
  });

  test("goes back to the endpoint the key is bound to after a vault outage", async () => {
    // Arrange
    vaultDown = true;
    await settings("PATCH", { endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL });
    vaultDown = false;

    // Act
    const response = await settings("PATCH", { endpoint: ENDPOINT, mode: "byok", model: MODEL });
    const provider = await configuredProvider(root);
    await provider.run({ messages: [{ role: "user", content: "hello" }] }, { maxTokens: 10, timeoutMs: 1000 });

    // Assert
    assert.equal(response.status, 200);
    assert.ok("hasApiKey" in response.body);
    assert.equal(response.body.hasApiKey, true);
    assert.deepEqual(calls, [
      { authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/models` },
      { authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/chat/completions` },
    ]);
  });

  test("asks for a key when saving an unbound endpoint again with a trailing slash", async () => {
    // Arrange: B is saved without a key of its own.
    await settings("PATCH", { endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL });

    // Act
    const response = await settings("PATCH", { endpoint: `${NEW_ENDPOINT}/`, mode: "byok", model: "model-b" });

    // Assert: the same destination goes through the missing-key check, not a silent save.
    assert.equal(response.status, 502);
    assert.ok("code" in response.body);
    assert.equal(response.body.code, "ai_auth_failed");
    assert.equal(readAiSettingsMetadata(root).model, MODEL);
    assert.deepEqual(calls, []);
  });

  test("drops the binding once the vault proves the key is gone", async () => {
    // Act
    const response = await settings("PATCH", { endpoint: NEW_ENDPOINT, mode: "local", model: MODEL });

    // Assert
    assert.equal(response.status, 200);
    assert.equal(secret, null);
  });

  test("switches to local mode during a vault outage and keeps the key bound to its endpoint", async () => {
    // Arrange
    vaultDown = true;

    // Act
    const response = await settings("PATCH", { endpoint: NEW_ENDPOINT, mode: "local", model: MODEL });
    vaultDown = false;
    const provider = await configuredProvider(root);
    await provider.run({ messages: [{ role: "user", content: "hello" }] }, { maxTokens: 10, timeoutMs: 1000 });

    // Assert
    assert.equal(response.status, 200);
    assert.deepEqual(readAiSettingsMetadata(root), { endpoint: NEW_ENDPOINT, mode: "local", model: MODEL, transcriptionModel: "" });
    assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
    assert.deepEqual(calls, [
      { authorization: null, url: `${NEW_ENDPOINT}/models` },
      { authorization: null, url: `${NEW_ENDPOINT}/chat/completions` },
    ]);
  });

  for (const mode of ["local", "disabled"]) {
    test(`saves ${mode} mode when the Secret Service is unreachable`, async () => {
      // Arrange
      const noDaemon = createAiCredentialVault({
        platform: "linux",
        run: async () => { throw Object.assign(new Error("Cannot autolaunch D-Bus without X11 $DISPLAY"), { code: 1 }); },
      });
      setLocalAiDependenciesForTests({ fetch: recordingFetch, vault: noDaemon });

      // Act
      const response = await settings("PATCH", { endpoint: NEW_ENDPOINT, mode, model: MODEL });

      // Assert
      assert.equal(response.status, 200);
      assert.equal(readAiSettingsMetadata(root).mode, mode);
    });
  }

  // The real Linux vault over a simulated secret-tool that shares `secret`
  // and can disappear from PATH.
  function secretToolVault(isMissing: () => boolean) {
    return createAiCredentialVault({
      platform: "linux",
      run: async (_command: string, args: string[], options?: { input?: string }) => {
        if (isMissing()) throw Object.assign(new Error("spawn secret-tool ENOENT"), { code: "ENOENT" });
        if (args[0] === "store") secret = options?.input ?? null;
        if (args[0] === "clear") secret = null;
        if (args[0] === "lookup" && !secret) throw Object.assign(new Error("secret-tool exited with 1"), { code: 1 });
        return { stdout: args[0] === "lookup" ? `${secret}\n` : "" };
      },
    });
  }

  test("refuses to report the key as removed while secret-tool is missing", async () => {
    // Arrange
    let toolMissing = true;
    setLocalAiDependenciesForTests({ fetch: recordingFetch, vault: secretToolVault(() => toolMissing) });

    // Act
    const response = await settings("DELETE", undefined, "/api/ai/settings/key");
    toolMissing = false;
    const afterReturn = await settings("GET");

    // Assert
    assert.equal(response.status, 500);
    assert.ok("code" in response.body);
    assert.equal(response.body.code, "ai_settings_save_failed");
    assert.ok("hasApiKey" in afterReturn.body && "apiKeyPreview" in afterReturn.body);
    assert.equal(afterReturn.body.hasApiKey, true);
    assert.equal(afterReturn.body.apiKeyPreview, "sk-s••••-key");
  });

  test("saves local mode while secret-tool is missing and never sends the old key", async () => {
    // Arrange
    let toolMissing = true;
    setLocalAiDependenciesForTests({ fetch: recordingFetch, vault: secretToolVault(() => toolMissing) });

    // Act
    const response = await settings("PATCH", { endpoint: NEW_ENDPOINT, mode: "local", model: MODEL });
    toolMissing = false;
    const provider = await configuredProvider(root);
    await provider.run({ messages: [{ role: "user", content: "hello" }] }, { maxTokens: 10, timeoutMs: 1000 });

    // Assert
    assert.equal(response.status, 200);
    assert.equal(readAiSettingsMetadata(root).mode, "local");
    assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
    assert.deepEqual(calls, [
      { authorization: null, url: `${NEW_ENDPOINT}/models` },
      { authorization: null, url: `${NEW_ENDPOINT}/chat/completions` },
    ]);
  });

  test("refuses to report the key as removed during a vault outage", async () => {
    // Arrange
    vaultDown = true;

    // Act
    const response = await settings("DELETE", undefined, "/api/ai/settings/key");

    // Assert
    assert.equal(response.status, 500);
    assert.ok("code" in response.body);
    assert.equal(response.body.code, "ai_settings_save_failed");
    assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
  });

  test("binds the key of a legacy ai.json to the endpoint stored with it", async () => {
    // Arrange: written before the binding existed, with a plain-string key.
    writeFileSync(join(root, "ai.json"), JSON.stringify({ endpoint: ENDPOINT, mode: "byok", model: MODEL }));
    secret = OLD_KEY;

    // Act
    const legacy = await settings("GET");
    const changed = await settings("PATCH", { endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL });

    // Assert
    assert.ok("hasApiKey" in legacy.body);
    assert.equal(legacy.body.hasApiKey, true);
    assert.equal(changed.status, 200);
    assert.equal(secret, null);
    assert.equal(JSON.parse(readFileSync(join(root, "ai.json"), "utf8")).keyEndpoint, "");
    assert.deepEqual(calls, []);
  });

  test("applies interleaved saves one at a time, so key and destination stay together", async () => {
    // Arrange: the first vault write is held until the second save is under way.
    const keys = new Map([["https://b.example.test/v1", "sk-b"], ["https://c.example.test/v1", "sk-c"]]);
    let firstSetStarted = () => {};
    let releaseFirstSet = () => {};
    const firstSet = new Promise<void>((resolve) => { firstSetStarted = resolve; });
    let holding = true;
    setLocalAiDependenciesForTests({
      fetch: recordingFetch,
      vault: {
        ...vault,
        set: async (value: string) => {
          secret = value;
          if (!holding) return;
          holding = false;
          firstSetStarted();
          await new Promise<void>((resolve) => { releaseFirstSet = resolve; });
        },
      },
    });

    // Act
    const saveB = settings("PATCH", { apiKey: "sk-b", endpoint: "https://b.example.test/v1", mode: "byok", model: MODEL });
    await firstSet;
    const saveC = settings("PATCH", { apiKey: "sk-c", endpoint: "https://c.example.test/v1", mode: "byok", model: MODEL });
    await Promise.race([saveC, ticks(50)]);
    releaseFirstSet();
    const responses = await Promise.all([saveB, saveC]);
    calls = [];
    const provider = await configuredProvider(root);
    await provider.testConnection();

    // Assert: whichever save landed last owns both halves.
    const endpoint = readAiSettingsMetadata(root).endpoint;
    assert.deepEqual(responses.map((response) => response.status), [200, 200]);
    assert.deepEqual(storedRecord(), { endpoint, key: keys.get(endpoint) });
    assert.deepEqual(calls, [{ authorization: `Bearer ${keys.get(endpoint)}`, url: `${endpoint}/models` }]);
  });

  for (const [label, resavedEndpoint] of [
    ["a doubled slash", "https://api.example.test/tenant//v1"],
    ["a trailing slash", `${TENANT_ENDPOINT}/`],
  ]) {
    test(`the assistant calls the canonical destination when the endpoint is saved again with ${label}`, async () => {
      // Arrange
      resetThinkingControlCacheForTests();
      await settings("PATCH", { apiKey: "sk-tenant", endpoint: TENANT_ENDPOINT, mode: "byok", model: MODEL });
      const resaved = await settings("PATCH", { endpoint: resavedEndpoint, mode: "byok", model: MODEL });
      calls = [];

      // Act
      const endpoint = await localAssistantEndpoint({ fetch: recordingFetch, root });

      // Assert
      assert.equal(resaved.status, 200);
      assert.equal(readAiSettingsMetadata(root).endpoint, TENANT_ENDPOINT);
      assert.equal(endpoint?.baseUrl, TENANT_ENDPOINT);
      assert.equal(endpoint?.apiKey, "sk-tenant");
      assert.deepEqual(calls, [{ authorization: "Bearer sk-tenant", url: `${TENANT_ENDPOINT}/models` }]);
    });
  }

  test("the assistant calls the canonical destination of a legacy ai.json with a doubled slash", async () => {
    // Arrange
    resetThinkingControlCacheForTests();
    writeFileSync(join(root, "ai.json"), JSON.stringify({ endpoint: "https://api.example.test/tenant//v1/", mode: "byok", model: MODEL }));
    secret = "sk-tenant";

    // Act
    const endpoint = await localAssistantEndpoint({ fetch: recordingFetch, root });

    // Assert
    assert.equal(endpoint?.baseUrl, TENANT_ENDPOINT);
    assert.deepEqual(calls, [{ authorization: "Bearer sk-tenant", url: `${TENANT_ENDPOINT}/models` }]);
  });

  test("rewrites a legacy plain-string key as a record on the next save", async () => {
    // Arrange
    writeFileSync(join(root, "ai.json"), JSON.stringify({ endpoint: ENDPOINT, mode: "byok", model: MODEL }));
    secret = OLD_KEY;

    // Act
    const response = await settings("PATCH", { model: "model-b" });

    // Assert
    assert.equal(response.status, 200);
    assert.deepEqual(storedRecord(), { endpoint: ENDPOINT, key: OLD_KEY });
    assert.equal(JSON.parse(readFileSync(join(root, "ai.json"), "utf8")).keyEndpoint, "");
    assert.deepEqual(calls, [{ authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/models` }]);
  });
});

describe("Local AI settings and discovery send x-opencode-session to OpenCode Go", () => {
  const OPENCODE_ENDPOINT = "https://opencode.ai/inference/go/openai/v1";
  let root: string;
  let calls: Array<{ headers: Headers; url: string }>;
  const vault = {
    clear: async () => {},
    get: async () => null,
    set: async () => {},
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pinar-opencode-go-"));
    calls = [];
    await writeAiSettings({ endpoint: OPENCODE_ENDPOINT, mode: "local", model: MODEL }, root, vault);
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ headers: new Headers(init?.headers), url: String(input) });
        return Response.json({ data: [{ id: MODEL }], choices: [{ message: { content: "ok" } }] });
      },
    });
  });

  afterEach(() => {
    resetLocalAiForTests();
    rmSync(root, { recursive: true, force: true });
  });

  async function post(path: string, input: Record<string, unknown>) {
    const response = await handleLocalAiRequest(new Request(`https://pinar.test${path}`, {
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }), root, {
      getSession: () => null,
      saveSession: () => { throw new Error("settings never saves a session"); },
    });
    assert.ok(response);
    return response;
  }

  test("the settings connection test sends a non-empty id", async () => {
    const response = await post("/api/ai/settings/test", { endpoint: OPENCODE_ENDPOINT, mode: "local", model: MODEL });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, `${OPENCODE_ENDPOINT}/models`);
    assert.ok(calls[0]!.headers.get(OPENCODE_SESSION_HEADER));
  });

  test("model discovery sends a non-empty id", async () => {
    const response = await post("/api/ai/models", { endpoint: OPENCODE_ENDPOINT, mode: "local", model: MODEL });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, `${OPENCODE_ENDPOINT}/models`);
    assert.ok(calls[0]!.headers.get(OPENCODE_SESSION_HEADER));
  });

  test("an unrelated local endpoint receives no header", async () => {
    const other = "https://opencode.ai.evil.com/v1";
    const response = await post("/api/ai/models", { endpoint: other, mode: "local", model: MODEL });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.headers.get(OPENCODE_SESSION_HEADER), null);
  });
});

describe("POST local AI settings test credential isolation", () => {
  let root: string;
  let calls: ProviderCall[];
  let stored: string | null;
  const vault = {
    clear: async () => { stored = null; },
    get: async () => stored,
    set: async (value: string) => { stored = value; },
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pinar-byok-test-"));
    calls = [];
    stored = null;
    await writeAiSettings({ apiKey: OLD_KEY, endpoint: ENDPOINT, mode: "byok", model: MODEL }, root, vault);
    setLocalAiDependenciesForTests({
      vault,
      fetch: async (input, init) => {
        calls.push({ authorization: new Headers(init?.headers).get("Authorization"), url: String(input) });
        return Response.json({ data: [{ id: MODEL }] });
      },
    });
  });

  afterEach(() => {
    resetLocalAiForTests();
    rmSync(root, { recursive: true, force: true });
  });

  async function testConnection(input: Record<string, unknown>) {
    const response = await handleLocalAiRequest(new Request("https://pinar.test/api/ai/settings/test", {
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }), root, {
      getSession: () => null,
      saveSession: () => { throw new Error("the connection test never saves a session"); },
    });
    assert.ok(response);
    const body: unknown = await response.json();
    assert.ok(typeof body === "object" && body !== null);
    return { body, status: response.status };
  }

  for (const input of [
    { endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL },
    { endpoint: NEW_ENDPOINT, model: MODEL },
    { apiKey: "   ", endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL },
  ]) {
    test(`never sends the stored key to a new endpoint: ${JSON.stringify(input)}`, async () => {
      // Act
      const response = await testConnection(input);

      // Assert
      assert.equal(response.status, 502);
      assert.ok("code" in response.body);
      assert.equal(response.body.code, "ai_auth_failed");
      assert.deepEqual(calls, []);
    });
  }

  test("tests a new endpoint with the key the form sends", async () => {
    // Arrange
    const apiKey = "sk-form-key";

    // Act
    const response = await testConnection({ apiKey, endpoint: NEW_ENDPOINT, mode: "byok", model: MODEL });

    // Assert
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{ authorization: `Bearer ${apiKey}`, url: `${NEW_ENDPOINT}/models` }]);
  });

  test("tests a new local endpoint without any key", async () => {
    // Act
    const response = await testConnection({ endpoint: NEW_ENDPOINT, mode: "local", model: MODEL });

    // Assert
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{ authorization: null, url: `${NEW_ENDPOINT}/models` }]);
  });

  test("tests the saved endpoint, with or without a trailing slash, with the stored key", async () => {
    // Act
    const exact = await testConnection({ endpoint: ENDPOINT, mode: "byok", model: MODEL });
    const slash = await testConnection({ endpoint: `${ENDPOINT}/`, mode: "byok", model: MODEL });

    // Assert
    assert.equal(exact.status, 200);
    assert.equal(slash.status, 200);
    assert.deepEqual(calls, [
      { authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/models` },
      { authorization: `Bearer ${OLD_KEY}`, url: `${ENDPOINT}/models` },
    ]);
  });

  test("rejects mode=null before probing", async () => {
    // Act
    const response = await testConnection({ endpoint: NEW_ENDPOINT, mode: null, model: MODEL });

    // Assert
    assert.equal(response.status, 400);
    assert.ok("code" in response.body);
    assert.equal(response.body.code, "invalid_request");
    assert.deepEqual(calls, []);
  });
});

describe("POST /api/ai/models: typed model list", () => {
  let root: string;
  let secret: string | null;
  const vault = {
    clear: async () => { secret = null; },
    get: async () => secret,
    set: async (value: string) => { secret = value; },
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pinar-model-kinds-"));
    secret = null;
    await writeAiSettings({ apiKey: OLD_KEY, endpoint: ENDPOINT, mode: "byok", model: MODEL }, root, vault);
  });

  afterEach(() => {
    resetLocalAiForTests();
    rmSync(root, { recursive: true, force: true });
  });

  test("answers each discovered model with its catalog type, scope and name as fallback", async () => {
    setLocalAiDependenciesForTests({
      vault,
      fetch: async () => Response.json({ data: [
        { id: "qwen3.8-27b", type: "language", scope: "llm", modalities: { input: ["text"], output: ["text"] }, available: true },
        { id: "embeddinggemma-300m", type: "embedding", scope: "embeddings", endpoint: "/v1/embeddings", modalities: { input: ["text"], output: ["embeddings"] }, available: true },
        { id: "google/embeddinggemma-2", type: "embedding", scope: "embeddings", endpoint: "/v1/media/embeddings", available: true },
        { id: "parakeet-tdt-0.6b-v3", type: "transcription", scope: "audio", endpoint: "/v1/audio/transcriptions", modalities: { input: ["audio"], output: ["text"] }, available: true },
        { id: "embed-labelled-chat", type: "language", scope: "llm", available: true, experimental: true },
      ] }),
    });
    const before = readFileSync(join(root, "ai.json"), "utf8");
    const beforeSecret = secret;
    const response = await handleLocalAiRequest(new Request("https://pinar.test/api/ai/models", {
      body: JSON.stringify({ endpoint: ENDPOINT, mode: "byok" }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }), root, {
      getSession: () => null,
      saveSession: () => { throw new Error("listing models never saves a session"); },
    });
    assert.ok(response);
    assert.deepEqual(await response.json(), {
      models: [
        { id: "embed-labelled-chat", kind: "language" },
        { id: "embeddinggemma-300m", kind: "embedding" },
        { id: "google/embeddinggemma-2", kind: "embedding" },
        { id: "parakeet-tdt-0.6b-v3", kind: "transcription" },
        { id: "qwen3.8-27b", kind: "language" },
      ],
      ok: true,
    });
    assert.equal(readFileSync(join(root, "ai.json"), "utf8"), before, "the route never writes settings");
    assert.equal(secret, beforeSecret, "the route never writes the vault");
  });
});
