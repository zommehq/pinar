/**
 * Private install material for the production receiver.
 *
 * The secrets (the env values and the EdgeR API key) land in a newly
 * created 0700 temporary directory, one file per material item, written
 * with exclusive create in mode 0600 and verified by a mode check. The
 * directory is removed in a `finally` on success, on error and on a
 * handled abort; an uncatchable SIGKILL is never claimed to be cleaned.
 *
 * The shared contract forbids native Windows secret files: on win32 this
 * helper refuses before any filesystem effect. Real materialization, mode
 * checks and cleanup therefore run only on POSIX; the native Windows
 * controller never calls this helper (it sends only the `InstallPayload`
 * JSON on the WSL stdin pipe).
 */
import { chmodSync, closeSync, lstatSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { PrdError, type InstallFiles, type InstallSecrets } from "./contracts";

/** Env key: uppercase word, no control characters. */
const ENV_KEY = /^[A-Z][A-Z0-9_]{0,127}$/;
/**
 * Env value: one line, no CR/LF, bounded; MAY BE EMPTY — the manifest
 * documents optional variables that are valid when empty (the consumer
 * treats them as absent, e.g. OPS_ALERT_EMAIL=""). The API key is a
 * different contract and stays non-empty by its own explicit check below.
 */
const ENV_VALUE = /^[^\r\n]{0,65536}$/u;
/** Control characters (C0 + DEL + C1): NUL, tab, ESC, ... The env file has no quoting, so a value that could confuse a parser is refused. */
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
const MAX_ENV_ENTRIES = 512;
const IS_POSIX = process.platform !== "win32";

/**
 * Validates the install material before any file exists: names must be
 * plain uppercase keys, values must be one line without control
 * characters (the env file has no quoting) and may be empty (the manifest
 * documents empty optionals), and the API key must be a single non-empty
 * line. Invalid key names are never echoed; value errors name the
 * (already validated) key, never the value.
 *
 * This is the pure validation entry (no filesystem effect, every
 * platform): `withInstallFiles` reuses it, and the Windows controller
 * path proves the same validation without materializing secret files.
 */
export function validateInstallMaterial(material: InstallSecrets): void {
  if (!material || typeof material !== "object") {
    throw new PrdError("install material is missing");
  }
  const env = material.env;
  if (env === null || typeof env !== "object" || Array.isArray(env)) {
    throw new PrdError("install env material is missing");
  }
  const entries = Object.entries(env);
  if (entries.length > MAX_ENV_ENTRIES) {
    throw new PrdError("install env material is too large");
  }
  for (const [key, value] of entries) {
    if (!ENV_KEY.test(key)) throw new PrdError("install env key is invalid");
    if (typeof value !== "string") throw new PrdError(`install env value is not a string: ${key}`);
    if (CONTROL.test(value)) {
      throw new PrdError(`install env value contains a control character: ${key}`);
    }
    if (!ENV_VALUE.test(value)) {
      throw new PrdError(`install env value must be one line: ${key}`);
    }
  }
  const apiKey = material.apiKey;
  if (typeof apiKey !== "string" || apiKey === "") {
    throw new PrdError("install api key is missing");
  }
  if (CONTROL.test(apiKey)) {
    throw new PrdError("install api key contains a control character");
  }
  if (!ENV_VALUE.test(apiKey)) {
    throw new PrdError("install api key must be one line");
  }
}

/** The temp parent must be an existing, non-symlink directory. */
function assertExistingDir(path: string): void {
  let st;
  try {
    st = lstatSync(path);
  } catch {
    throw new PrdError("temp parent is not an existing directory");
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new PrdError("temp parent must be an existing directory");
  }
}

/**
 * The owned directory must still be a plain directory at cleanup time:
 * a swapped-in symlink or file is refused, never removed.
 */
function assertCleanupTarget(dir: string, parent: string): void {
  // The computed target must still sit at its own component boundary
  // under the resolved parent it was created in (never a deeper or
  // sibling path).
  if (resolve(dir) !== join(parent, basename(dir))) {
    throw new PrdError("owned temp directory is missing or unsafe");
  }
  let parentSt;
  try {
    parentSt = lstatSync(parent);
  } catch {
    throw new PrdError("owned temp parent is missing or unsafe");
  }
  if (parentSt.isSymbolicLink() || !parentSt.isDirectory()) {
    throw new PrdError("owned temp parent is missing or unsafe");
  }
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    throw new PrdError("owned temp directory is missing or unsafe");
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new PrdError("owned temp directory is missing or unsafe");
  }
}

function assertDirMode(path: string, expected: number): void {
  const st = lstatSync(path);
  const mode = st.mode & 0o7777;
  if (mode !== expected) {
    throw new PrdError(`owned temp directory is mode ${mode.toString(8)}, expected ${expected.toString(8)}`);
  }
}

/**
 * Exclusive-create a mode-0600 file and verify the mode. `wx` fails if the
 * path exists in any form (regular file or symlink), so an existing file
 * is never followed or overwritten.
 */
function writePrivateFile(path: string, contents: string): void {
  // A validated Buffer keeps the write byte-exact and complete: the loop
  // rewrites from the returned offset until every byte is on disk.
  const data = Buffer.from(contents, "utf8");
  const fd = openSync(path, "wx", 0o600);
  try {
    let written = 0;
    while (written < data.byteLength) {
      written += writeSync(fd, data, written);
    }
  } finally {
    closeSync(fd);
  }
  if (IS_POSIX) {
    chmodSync(path, 0o600);
    const mode = lstatSync(path).mode & 0o7777;
    if (mode !== 0o600) {
      throw new PrdError(`${basename(path)} is mode ${mode.toString(8)}, expected 0600`);
    }
  }
}

/**
 * `KEY=VALUE` lines, one per entry, no quoting (the values are validated
 * to be one line). The installer's env-file parser is the consumer.
 */
function serializeEnv(env: Record<string, string>): string {
  const entries = Object.entries(env);
  if (entries.length === 0) return "";
  return entries.map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
}

/**
 * Materializes the install secrets in a fresh 0700 private directory,
 * runs `use` with the file paths, and removes the directory in a
 * `finally` on success, on error and on a handled abort.
 */
export function withInstallFiles(
  material: InstallSecrets,
  use: (files: InstallFiles) => Promise<void>,
  options?: { tempParent?: string },
): Promise<void> {
  return (async () => {
    // The shared contract forbids native Windows secret files: refuse
    // before any filesystem effect (before validation, mkdtemp or open).
    if (!IS_POSIX) {
      throw new PrdError("private secret files are only written on POSIX");
    }
    validateInstallMaterial(material);
    const parent = resolve(options?.tempParent ?? tmpdir());
    assertExistingDir(parent);
    let dir = "";
    try {
      const previousUmask = process.umask(0o077);
      try {
        dir = mkdtempSync(join(parent, "pinar-install-"));
      } finally {
        process.umask(previousUmask);
      }
      if (IS_POSIX) {
        chmodSync(dir, 0o700);
        assertDirMode(dir, 0o700);
      }
      const envFile = join(dir, "env");
      const apiKeyFile = join(dir, "api-key");
      writePrivateFile(envFile, serializeEnv(material.env));
      writePrivateFile(apiKeyFile, material.apiKey);
      await use({ apiKeyFile, envFile });
    } finally {
      if (dir !== "") {
        assertCleanupTarget(dir, parent);
        rmSync(dir, { force: true, recursive: true });
      }
    }
  })();
}
