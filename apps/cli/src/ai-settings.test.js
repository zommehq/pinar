import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  createAiCredentialVault,
  readAiKeyFor,
  readAiSettings,
  readAiSettingsMetadata,
  sameAiEndpoint,
  VAULT_COMMAND_SPAWN_OPTIONS,
  writeAiSettings,
} from "./ai-settings.mjs";

// Suite-owned temp fixtures are removed by the runner's after hook, on pass and on failure.
const tempDirs = [];
function tempFixture(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
after(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The darwin vault over a simulated `security` keychain that keeps one value.
function fakeKeychain({ failDelete = false, value = null } = {}) {
  const state = { calls: [], value };
  const missing = () => Object.assign(new Error("The specified item could not be found in the keychain."), { code: 44 });
  const vault = createAiCredentialVault({
    platform: "darwin",
    run: async (command, args) => {
      state.calls.push([command, args]);
      if (args[0] === "add-generic-password") state.value = args[args.indexOf("-w") + 1];
      if (args[0] === "delete-generic-password") {
        if (failDelete) throw Object.assign(new Error("keychain locked"), { code: 1 });
        if (state.value === null) throw missing();
        state.value = null;
      }
      if (args[0] === "find-generic-password") {
        if (state.value === null) throw missing();
        return { stdout: `${state.value}\n` };
      }
      return { stdout: "" };
    },
  });
  return { state, vault };
}

function legacySettings(root, mode = "byok") {
  writeFileSync(join(root, "ai.json"), JSON.stringify({ endpoint: "https://api.example.test/v1", mode, model: "model-a" }));
}

describe("local AI settings", () => {
  test("hides the console window of every vault command", () => {
    assert.equal(VAULT_COMMAND_SPAWN_OPTIONS.windowsHide, true);
  });

  test("reads the stored metadata without asking the vault", async () => {
    const root = tempFixture("pinar-ai-meta-");
    const stored = {
      endpoint: "https://api.example.test/v1",
      mode: "byok",
      model: "model-a",
      transcriptionModel: "parakeet",
    };
    writeFileSync(join(root, "ai.json"), JSON.stringify(stored));
    // readAiSettingsMetadata takes no vault at all, so it cannot spawn one.
    assert.equal(readAiSettingsMetadata.length, 0);
    assert.deepEqual(readAiSettingsMetadata(root), stored);
  });

  test("stores endpoint and model on disk but keeps the API key in the OS vault", async () => {
    // Arrange
    const root = tempFixture("pinar-ai-");
    const { state, vault } = fakeKeychain();

    // Act
    await writeAiSettings({
      apiKey: "sk-stored",
      endpoint: "https://api.example.test/v1",
      mode: "byok",
      model: "model-a",
      transcriptionModel: "whisper-large-v3",
    }, root, vault);

    // Assert
    const stored = readFileSync(join(root, "ai.json"), "utf8");
    assert.doesNotMatch(stored, /sk-stored/);
    assert.match(stored, /api\.example\.test/);
    assert.match(stored, /whisper-large-v3/);
    assert.equal(state.calls[0][0], "security");
    assert.deepEqual(JSON.parse(state.value), { endpoint: "https://api.example.test/v1", key: "sk-stored" });
    assert.deepEqual(await readAiSettings(root, vault), {
      apiKey: "sk-stored",
      endpoint: "https://api.example.test/v1",
      hasApiKey: true,
      mode: "byok",
      model: "model-a",
      transcriptionModel: "whisper-large-v3",
    });
  });

  test("local mode works without a key and clearing BYOK removes the vault entry", async () => {
    const root = tempFixture("pinar-ai-");
    const calls = [];
    let stored = "sk-old";
    const vault = createAiCredentialVault({
      platform: "darwin",
      run: async (command, args) => {
        calls.push([command, args]);
        if (args[0] === "delete-generic-password") stored = null;
        if (args[0] === "find-generic-password" && !stored) throw Object.assign(new Error("missing"), { code: 44 });
        return { stdout: args[0] === "find-generic-password" ? `${stored}\n` : "" };
      },
    });
    await writeAiSettings({ endpoint: "http://localhost:11434/v1", mode: "local", model: "llama3.2" }, root, vault);
    assert.deepEqual(await readAiSettings(root, vault), {
      endpoint: "http://localhost:11434/v1",
      hasApiKey: false,
      mode: "local",
      model: "llama3.2",
      transcriptionModel: "",
    });
    assert.ok(calls.some(([, args]) => args[0] === "delete-generic-password"));
  });

  test("reads an empty transcriptionModel from an ai.json written before the field existed", async () => {
    const root = tempFixture("pinar-ai-");
    writeFileSync(join(root, "ai.json"), JSON.stringify({
      endpoint: "http://localhost:11434/v1",
      mode: "local",
      model: "llama3.2",
    }));
    const vault = createAiCredentialVault({ platform: "darwin", run: async () => ({ stdout: "" }) });
    assert.deepEqual(await readAiSettings(root, vault), {
      endpoint: "http://localhost:11434/v1",
      hasApiKey: false,
      mode: "local",
      model: "llama3.2",
      transcriptionModel: "",
    });
  });

  test("stores a trimmed transcriptionModel capped at 200 characters", async () => {
    const root = tempFixture("pinar-ai-");
    const vault = createAiCredentialVault({ platform: "darwin", run: async () => ({ stdout: "" }) });
    const long = "m".repeat(205);
    const saved = await writeAiSettings({
      endpoint: "http://localhost:11434/v1",
      mode: "local",
      model: "llama3.2",
      transcriptionModel: `  ${long}  `,
    }, root, vault);
    assert.equal(saved.transcriptionModel, "m".repeat(200));
    const stored = JSON.parse(readFileSync(join(root, "ai.json"), "utf8"));
    assert.equal(stored.transcriptionModel, "m".repeat(200));
    assert.equal((await readAiSettings(root, vault)).transcriptionModel, "m".repeat(200));
  });

  test("uses the Windows credential vault rather than writing a secret file", async () => {
    const calls = [];
    const vault = createAiCredentialVault({
      platform: "win32",
      run: async (command, args) => {
        calls.push([command, args]);
        return { stdout: "" };
      },
    });
    await vault.set("secret");
    assert.match(calls[0][0], /powershell/i);
    assert.ok(calls[0][1].includes("-EncodedCommand"));
    assert.equal(calls[0][1].some((part) => part === "secret"), false);
  });

  test("darwin vault treats an absent credential as cleared", async () => {
    // Arrange
    const missing = Object.assign(new Error("The specified item could not be found in the keychain."), { code: 44 });
    const vault = createAiCredentialVault({ platform: "darwin", run: async () => { throw missing; } });

    // Act + Assert
    await vault.clear();
  });

  for (const platform of ["darwin", "linux", "win32"]) {
    test(`${platform} vault reports a failed delete`, async () => {
      // Arrange
      const failure = Object.assign(new Error("access denied"), { code: 1 });
      const vault = createAiCredentialVault({ platform, run: async () => { throw failure; } });

      // Act + Assert
      await assert.rejects(vault.clear(), failure);
    });
  }

  test("linux vault does not take a missing secret-tool as proof the key is gone", async () => {
    // Arrange
    const missingTool = Object.assign(new Error("spawn secret-tool ENOENT"), { code: "ENOENT" });
    const vault = createAiCredentialVault({ platform: "linux", run: async () => { throw missingTool; } });

    // Act + Assert
    await assert.rejects(vault.clear(), missingTool);
    assert.equal(await vault.get(), null, "an unreadable vault yields no key to send");
  });

  test("keeps the old key bound to its endpoint when the vault cannot delete it", async () => {
    // Arrange
    const root = tempFixture("pinar-ai-");
    const { vault } = fakeKeychain({
      failDelete: true,
      value: JSON.stringify({ endpoint: "https://api.example.test/v1", key: "sk-old" }),
    });
    legacySettings(root);

    // Act
    const saved = await writeAiSettings({ endpoint: "https://other.example.test/v1", mode: "byok", model: "model-a" }, root, vault);

    // Assert
    assert.equal(saved.hasApiKey, false);
    assert.equal(readAiSettingsMetadata(root).endpoint, "https://other.example.test/v1");
    assert.equal((await readAiSettings(root, vault)).hasApiKey, false);
    assert.equal(await readAiKeyFor("https://other.example.test/v1", root, vault), null);
    assert.equal(await readAiKeyFor("https://api.example.test/v1/", root, vault), "sk-old");
  });

  test("keeps a legacy plain-string key bound to its endpoint when the vault cannot delete it", async () => {
    // Arrange
    const root = tempFixture("pinar-ai-");
    const { vault } = fakeKeychain({ failDelete: true, value: "sk-old" });
    legacySettings(root);

    // Act
    await writeAiSettings({ endpoint: "https://other.example.test/v1", mode: "byok", model: "model-a" }, root, vault);

    // Assert
    assert.equal(await readAiKeyFor("https://other.example.test/v1", root, vault), null);
    assert.equal(await readAiKeyFor("https://api.example.test/v1", root, vault), "sk-old");
  });

  test("saves local mode when the Secret Service daemon is unreachable", async () => {
    // Arrange
    const root = tempFixture("pinar-ai-");
    legacySettings(root);
    const vault = createAiCredentialVault({
      platform: "linux",
      run: async () => { throw Object.assign(new Error("Cannot autolaunch D-Bus without X11 $DISPLAY"), { code: 1 }); },
    });

    // Act
    const saved = await writeAiSettings({ endpoint: "http://localhost:11434/v1", mode: "local", model: "llama3.2" }, root, vault);

    // Assert
    assert.equal(saved.mode, "local");
    assert.equal(readAiSettingsMetadata(root).endpoint, "http://localhost:11434/v1");
  });

  test("never reads a key record bound to another destination", async () => {
    // Arrange: ai.json names B, the vault record belongs to C.
    const root = tempFixture("pinar-ai-");
    writeFileSync(join(root, "ai.json"), JSON.stringify({
      endpoint: "https://b.example.test/v1", keyEndpoint: "https://b.example.test/v1", mode: "byok", model: "model-a",
    }));
    const { vault } = fakeKeychain({ value: JSON.stringify({ endpoint: "https://c.example.test/v1", key: "sk-c" }) });

    // Act
    const settings = await readAiSettings(root, vault);

    // Assert
    assert.equal(settings.hasApiKey, false);
    assert.equal(await readAiKeyFor("https://b.example.test/v1", root, vault), null);
    assert.equal(await readAiKeyFor("https://c.example.test/v1", root, vault), "sk-c");
  });

  for (const value of ['{"key":"sk-x"}', '{"endpoint":"https://api.example.test/v1"}', "[]"]) {
    test(`never trusts a malformed key record ${value}`, async () => {
      // Arrange
      const root = tempFixture("pinar-ai-");
      legacySettings(root);
      const { vault } = fakeKeychain({ value });

      // Act + Assert
      assert.equal(await readAiKeyFor("https://api.example.test/v1", root, vault), null);
    });
  }

  test("stores the key and its canonical destination as one record", async () => {
    // Arrange
    const root = tempFixture("pinar-ai-");
    const { state, vault } = fakeKeychain();

    // Act
    await writeAiSettings({ apiKey: "sk-new", endpoint: "https://other.example.test//v1/", mode: "byok", model: "model-a" }, root, vault);

    // Assert
    assert.deepEqual(JSON.parse(state.value), { endpoint: "https://other.example.test/v1", key: "sk-new" });
    assert.equal(readAiSettingsMetadata(root).endpoint, "https://other.example.test/v1");
  });

  test("hands every backend the same key record", async () => {
    // Arrange
    const record = JSON.stringify({ endpoint: "https://api.example.test/v1", key: "sk-a" });
    const written = {};
    const capture = (platform) => createAiCredentialVault({
      platform,
      run: async (_command, args, options) => {
        if (platform === "darwin" && args[0] === "add-generic-password") written.darwin = args[args.indexOf("-w") + 1];
        if (platform === "linux" && args[0] === "store") written.linux = options.input;
        if (platform === "win32") {
          const script = Buffer.from(args[args.indexOf("-EncodedCommand") + 1], "base64").toString("utf16le");
          const match = /PasswordCredential\]::new\('[^']*','[^']*','(.*)'\)\)$/.exec(script);
          if (match) written.win32 = match[1];
        }
        return { stdout: "" };
      },
    });

    // Act
    for (const platform of ["darwin", "linux", "win32"]) {
      const root = tempFixture("pinar-ai-");
      await writeAiSettings({ apiKey: "sk-a", endpoint: "https://api.example.test/v1/", mode: "byok", model: "model-a" }, root, capture(platform));
    }

    // Assert
    assert.deepEqual(written, { darwin: record, linux: record, win32: record });
  });

  for (const [mode, expected] of [["byok", "sk-old"], ["local", null], ["disabled", null]]) {
    test(`binds a plain-string key to a legacy ${mode} ai.json`, async () => {
      // Arrange
      const root = tempFixture("pinar-ai-");
      legacySettings(root, mode);
      const { vault } = fakeKeychain({ value: "sk-old" });

      // Act + Assert
      assert.equal(await readAiKeyFor("https://api.example.test/v1", root, vault), expected);
    });
  }

  test("rewrites a legacy plain-string key as a record when only a trailing slash changes the endpoint", async () => {
    // Arrange
    const root = tempFixture("pinar-ai-");
    legacySettings(root);
    const { state, vault } = fakeKeychain({ value: "sk-old" });

    // Act
    const saved = await writeAiSettings({ endpoint: "https://api.example.test/v1/", mode: "byok", model: "model-a" }, root, vault);

    // Assert
    assert.equal(saved.hasApiKey, true);
    assert.equal(state.calls.some(([, args]) => args[0] === "delete-generic-password"), false);
    assert.deepEqual(JSON.parse(state.value), { endpoint: "https://api.example.test/v1", key: "sk-old" });
  });

  test("stores and reads the canonical destination", async () => {
    // Arrange
    const root = tempFixture("pinar-ai-");
    writeFileSync(join(root, "ai.json"), JSON.stringify({ endpoint: " https://api.example.test/tenant//v1/?x=1 ", mode: "local", model: "m" }));
    const { vault } = fakeKeychain();

    // Act
    const legacy = readAiSettingsMetadata(root).endpoint;
    await writeAiSettings({ endpoint: "https://API.example.test:443/tenant//v1/", mode: "local", model: "m" }, root, vault);

    // Assert
    assert.equal(legacy, "https://api.example.test/tenant/v1");
    assert.equal(JSON.parse(readFileSync(join(root, "ai.json"), "utf8")).endpoint, "https://api.example.test/tenant/v1");
  });

  test("compares endpoints by the destination the provider calls", () => {
    // Arrange
    const base = "https://api.example.test/v1";

    // Act + Assert
    for (const same of [`${base}/`, `${base}//`, ` ${base}?x=1#y `, "HTTPS://API.EXAMPLE.TEST:443/v1"]) {
      assert.equal(sameAiEndpoint(base, same), true, same);
    }
    for (const other of [`${base}/beta`, "https://api.example.test/v2", "http://api.example.test/v1", "https://api.example.test:8443/v1"]) {
      assert.equal(sameAiEndpoint(base, other), false, other);
    }
  });
});
