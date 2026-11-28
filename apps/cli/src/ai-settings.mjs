import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensurePinarHome, pinarHome } from "./paths.mjs";

// The local server runs without a console; without windowsHide every vault
// call would flash a PowerShell window on Windows.
export const VAULT_COMMAND_SPAWN_OPTIONS = Object.freeze({ stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, VAULT_COMMAND_SPAWN_OPTIONS);
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stderr, stdout });
      else reject(Object.assign(new Error(stderr || `${command} exited with ${code}`), { code }));
    });
    child.stdin.end(typeof options.input === "string" ? options.input : undefined);
  });
}
const SETTINGS_FILE = "ai.json";
const SERVICE = "dev.pinar.ai";
const ACCOUNT = "local-server";
const MODES = new Set(["disabled", "local", "byok"]);
// `security` exit status for errSecItemNotFound.
const KEYCHAIN_ITEM_NOT_FOUND = 44;
// HRESULT 0x80070490 (ERROR_NOT_FOUND) from PasswordVault.Retrieve.
const PASSWORD_VAULT_NOT_FOUND = -2147023728;

/** Code for an explicit key removal the vault could not prove. */
export const AI_SETTINGS_SAVE_FAILED = "ai_settings_save_failed";

export function isAiMode(value) {
  return MODES.has(value);
}

/**
 * The base URL the OpenAI-compatible provider really calls. It mirrors
 * endpointUrl in apps/server/src/server/ai/inference.ts: repeated and trailing
 * slashes, the query and the fragment do not change the destination.
 */
export function aiEndpointDestination(endpoint) {
  const value = typeof endpoint === "string" ? endpoint.trim() : "";
  let url;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  url.pathname = url.pathname.replace(/\/+/g, "/").replace(/\/$/, "");
  url.search = "";
  url.hash = "";
  return url.toString();
}

/** Whether a stored key may be sent to `endpoint`: only to the destination it was saved for. */
export function sameAiEndpoint(endpoint, other) {
  return aiEndpointDestination(endpoint) === aiEndpointDestination(other);
}

function settingsPath(root) {
  return join(root, SETTINGS_FILE);
}

const TRANSCRIPTION_MODEL_MAX_LENGTH = 200;

function metadata(value) {
  const mode = MODES.has(value?.mode) ? value.mode : "disabled";
  return {
    // Stored and read as the canonical destination, so every consumer (the
    // provider, the assistant, indexing, voice) calls the same URL the key is
    // bound to.
    endpoint: typeof value?.endpoint === "string" ? aiEndpointDestination(value.endpoint) : "",
    mode,
    model: typeof value?.model === "string" ? value.model.trim() : "",
    transcriptionModel: typeof value?.transcriptionModel === "string"
      ? value.transcriptionModel.trim().slice(0, TRANSCRIPTION_MODEL_MAX_LENGTH)
      : "",
  };
}

function powershellEncoded(script) {
  return Buffer.from(script, "utf16le").toString("base64");
}

function psLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function createAiCredentialVault({ platform = process.platform, run = runCommand } = {}) {
  if (platform === "darwin") {
    return {
      async get() {
        try {
          const result = await run("security", ["find-generic-password", "-a", ACCOUNT, "-s", SERVICE, "-w"]);
          return String(result.stdout || "").trim() || null;
        } catch {
          return null;
        }
      },
      async set(secret) {
        await run("security", ["add-generic-password", "-a", ACCOUNT, "-s", SERVICE, "-w", secret, "-U"]);
      },
      async clear() {
        try {
          await run("security", ["delete-generic-password", "-a", ACCOUNT, "-s", SERVICE]);
        } catch (error) {
          // Deleting an absent credential is already the desired state; any
          // other failure leaves the key in place and must reach the caller.
          if (error?.code !== KEYCHAIN_ITEM_NOT_FOUND) throw error;
        }
      },
    };
  }
  if (platform === "win32") {
    const invoke = async (script) => run("powershell.exe", [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", powershellEncoded(script),
    ]);
    const preamble = "[void][Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime];$v=New-Object Windows.Security.Credentials.PasswordVault;";
    return {
      async get() {
        try {
          const result = await invoke(`${preamble}$c=$v.Retrieve(${psLiteral(SERVICE)},${psLiteral(ACCOUNT)});$c.RetrievePassword();[Console]::Out.Write($c.Password)`);
          return String(result.stdout || "").trim() || null;
        } catch {
          return null;
        }
      },
      async set(secret) {
        await invoke(`${preamble}try{$old=$v.Retrieve(${psLiteral(SERVICE)},${psLiteral(ACCOUNT)});$v.Remove($old)}catch{};$v.Add([Windows.Security.Credentials.PasswordCredential]::new(${psLiteral(SERVICE)},${psLiteral(ACCOUNT)},${psLiteral(secret)}))`);
      },
      async clear() {
        // Deleting an absent credential is already the desired state, so only
        // ERROR_NOT_FOUND from Retrieve exits cleanly; any other failure makes
        // PowerShell exit non-zero and reaches the caller.
        await invoke(`${preamble}try{$c=$v.Retrieve(${psLiteral(SERVICE)},${psLiteral(ACCOUNT)})}catch{$e=$_.Exception;while($e){if($e.HResult -eq ${PASSWORD_VAULT_NOT_FOUND}){exit 0};$e=$e.InnerException};throw};$v.Remove($c)`);
      },
    };
  }
  return {
    async get() {
      try {
        const result = await run("secret-tool", ["lookup", "service", SERVICE, "account", ACCOUNT]);
        return String(result.stdout || "").trim() || null;
      } catch {
        return null;
      }
    },
    async set(secret) {
      await run("secret-tool", ["store", "--label=Pinar AI", "service", SERVICE, "account", ACCOUNT], { input: secret });
    },
    async clear() {
      // `secret-tool clear` exits 0 when nothing matches, so every failure is
      // real, a missing secret-tool (ENOENT) included: the tool can disappear
      // after a key was saved, and the key comes back when it returns.
      await run("secret-tool", ["clear", "service", SERVICE, "account", ACCOUNT]);
    },
  };
}

function readStoredFile(root) {
  try {
    if (existsSync(settingsPath(root))) return JSON.parse(readFileSync(settingsPath(root), "utf8"));
  } catch {
    // An unreadable file is the same as no settings.
  }
  return {};
}

/** The stored mode, canonical endpoint and models, without touching the credential vault. */
export function readAiSettingsMetadata(root = pinarHome()) {
  return metadata(readStoredFile(root));
}

// Settings writes read and then replace both ai.json and the vault entry.
// Running them one at a time keeps interleaved requests from mixing halves.
let settingsQueue = Promise.resolve();

/**
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
function serialized(task) {
  const result = settingsQueue.then(() => task());
  settingsQueue = result.then(() => undefined, () => undefined);
  return result;
}

// The vault holds the key and the destination it was saved for as one record,
// so a key can never be read with another request's destination.
function encodeKeyRecord(endpoint, key) {
  return JSON.stringify({ endpoint: aiEndpointDestination(endpoint), key });
}

// A plain-string value predates the record format. It belongs to the
// destination ai.json names for it: keyEndpoint once a newer save wrote one,
// otherwise the endpoint of a BYOK ai.json written before the binding existed.
function plainKeyEndpoint(stored) {
  const bound = typeof stored?.keyEndpoint === "string" ? stored.keyEndpoint
    : stored?.mode === "byok" ? stored.endpoint
      : "";
  return typeof bound === "string" ? aiEndpointDestination(bound) : "";
}

function decodeKeyRecord(raw, stored) {
  if (typeof raw !== "string" || !raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  if (typeof parsed === "object" && parsed !== null) {
    // A record that does not name its destination is never trusted.
    return typeof parsed.endpoint === "string" && typeof parsed.key === "string" && parsed.key
      ? { endpoint: aiEndpointDestination(parsed.endpoint), key: parsed.key, legacy: false }
      : null;
  }
  return { endpoint: plainKeyEndpoint(stored), key: raw, legacy: true };
}

function boundTo(record, endpoint) {
  return Boolean(record?.endpoint) && sameAiEndpoint(endpoint, record.endpoint);
}

/** The stored key, only when it was saved for `endpoint`. */
export async function readAiKeyFor(endpoint, root = pinarHome(), vault = createAiCredentialVault()) {
  const record = decodeKeyRecord(await vault.get(), readStoredFile(root));
  return boundTo(record, endpoint) ? record.key : null;
}

export async function readAiSettings(root = pinarHome(), vault = createAiCredentialVault()) {
  const result = readAiSettingsMetadata(root);
  const apiKey = result.mode === "byok" ? await readAiKeyFor(result.endpoint, root, vault) : null;
  return { ...result, ...(apiKey ? { apiKey } : {}), hasApiKey: Boolean(apiKey) };
}

function logVaultFailure(action, error) {
  console.error(`pinar could not ${action} the AI key in the credential vault (${error?.code ?? "unknown"}); it stays bound to its endpoint`);
}

// Removes a key that no longer belongs to the saved endpoint. A failure does
// not block the save: the key stays bound to its own endpoint, so it can never
// be sent anywhere else. Returns the keyEndpoint to write for a plain value.
async function dropStaleKey(vault, stored) {
  try {
    await vault.clear();
    return "";
  } catch (error) {
    logVaultFailure("remove", error);
    return plainKeyEndpoint(stored);
  }
}

// Rewrites a plain-string key as a record bound to the endpoint it belongs to.
async function upgradeLegacyKey(vault, record) {
  try {
    await vault.set(encodeKeyRecord(record.endpoint, record.key));
    return "";
  } catch (error) {
    logVaultFailure("upgrade", error);
    return record.endpoint;
  }
}

async function writeAiSettingsNow(value, root, vault) {
  const next = metadata(value);
  if (next.mode !== "disabled" && (!next.endpoint || !next.model)) {
    throw new Error("endpoint_and_model_required");
  }
  const stored = readStoredFile(root);
  const apiKey = next.mode === "byok" && typeof value?.apiKey === "string" && value.apiKey.trim() ? value.apiKey : "";
  let keyEndpoint = "";
  if (apiKey) {
    await vault.set(encodeKeyRecord(next.endpoint, apiKey));
  } else if (next.mode === "byok") {
    const record = decodeKeyRecord(await vault.get(), stored);
    if (boundTo(record, next.endpoint)) {
      if (record.legacy) keyEndpoint = await upgradeLegacyKey(vault, record);
    } else if (sameAiEndpoint(next.endpoint, metadata(stored).endpoint)) {
      throw new Error("api_key_required");
    } else {
      // A new BYOK destination without a key of its own.
      keyEndpoint = await dropStaleKey(vault, stored);
    }
  } else {
    keyEndpoint = await dropStaleKey(vault, stored);
  }
  ensurePinarHome(root);
  writeFileSync(settingsPath(root), `${JSON.stringify({ ...next, keyEndpoint }, null, 2)}\n`, { mode: 0o600 });
  return { ...next, hasApiKey: next.mode === "byok" && Boolean(await readAiKeyFor(next.endpoint, root, vault)) };
}

export function writeAiSettings(value, root = pinarHome(), vault = createAiCredentialVault()) {
  return serialized(() => writeAiSettingsNow(value, root, vault));
}

/** Removes the stored key; rejects unless the vault proves it is gone. */
export function clearAiKey(root = pinarHome(), vault = createAiCredentialVault()) {
  return serialized(async () => {
    await vault.clear();
    if (!existsSync(settingsPath(root))) return;
    const next = { ...metadata(readStoredFile(root)), keyEndpoint: "" };
    writeFileSync(settingsPath(root), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  });
}
