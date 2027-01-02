/**
 * The private WSL receiver for the owner's portable production install.
 *
 * The Windows controller (see operations.ts) converts this file's public
 * path with `wslpath` and execs it inside WSL with a constant sh program.
 * The InstallPayload (env material, the EdgeR key, the expected release
 * commit) arrives on stdin only: never on argv, env or stdout.
 *
 * `runWslInstall` validates the payload, revalidates the exact release
 * commit in the existing Linux checkout, writes fresh private files and
 * launches the existing staged installer. Every log line is controlled
 * metadata; child stdout/stderr and payload data never reach the log.
 *
 * The main-only stdin entry maps SIGINT/SIGTERM/SIGHUP to abort/cleanup and
 * imports the production runner and the private-file helper lazily, so the
 * operations slice can test this module while those foundation files are
 * still being implemented. A SIGKILL cannot be caught: it is never claimed
 * as cleaned up.
 */
import {
  PrdError,
  type InstallPayload,
  type InstallSecrets,
  type ReceiverDependencies,
} from "./contracts";
import { assertSemver, parseAdminUrl } from "../edger-install";
import { checkReleaseCheckout } from "./operations";
import { posix } from "node:path";
import { Readable } from "node:stream";

/** Hard bound for the payload pipe: the material is small by construction. */
const STDIN_BOUND_BYTES = 1024 * 1024;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A full one-shot timeout for the staged installer child inside WSL. */
const INSTALL_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * Validates the raw pipe JSON into an InstallPayload. Throws PrdError (exit
 * 2) on anything malformed; the payload is data, never a command, so the
 * checks are strict and total.
 */
export function validateInstallPayload(payload: unknown): InstallPayload {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new PrdError("the install payload is not an object", 2);
  }
  const record = payload as Record<string, unknown>;
  const version = record["version"];
  if (typeof version !== "string") throw new PrdError("the install payload has no version", 2);
  try {
    assertSemver(version);
  } catch {
    throw new PrdError("the install payload version is not a semver", 2);
  }
  const checkout = record["checkout"];
  if (typeof checkout !== "string" || !checkout.startsWith("/")) {
    throw new PrdError("the install payload checkout is not a POSIX path", 2);
  }
  const expectedCommit = record["expectedCommit"];
  if (typeof expectedCommit !== "string" || !COMMIT_SHA.test(expectedCommit)) {
    throw new PrdError("the install payload has no valid expected commit", 2);
  }
  const edgerUrl = record["edgerUrl"];
  if (typeof edgerUrl !== "string") throw new PrdError("the install payload has no edger url", 2);
  try {
    parseAdminUrl(edgerUrl);
  } catch {
    throw new PrdError("the install payload edger url is invalid", 2);
  }
  const noBuild = record["noBuild"];
  if (typeof noBuild !== "boolean") throw new PrdError("the install payload noBuild is not a boolean", 2);
  const envName = record["envName"];
  if (envName !== "production" && envName !== "staging") {
    throw new PrdError("the install payload envName is not production or staging", 2);
  }
  const envRaw = record["env"];
  if (typeof envRaw !== "object" || envRaw === null || Array.isArray(envRaw)) {
    throw new PrdError("the install payload has no env object", 2);
  }
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(envRaw as Record<string, unknown>)) {
    if (!ENV_NAME.test(name)) throw new PrdError("the install payload env has an invalid name", 2);
    if (typeof value !== "string") throw new PrdError("the install payload env has a non-string value", 2);
    if (CONTROL_CHARS.test(value)) throw new PrdError("the install payload env has a multi-line value", 2);
    env[name] = value;
  }
  // The env material carries its own identity, like the emitted env file.
  if (env["DEPLOYMENT_ENV"] !== envName) {
    throw new PrdError("the install payload env must declare DEPLOYMENT_ENV matching envName", 2);
  }
  const apiKey = record["apiKey"];
  if (typeof apiKey !== "string" || apiKey === "") {
    throw new PrdError("the install payload has no api key", 2);
  }
  if (CONTROL_CHARS.test(apiKey)) {
    throw new PrdError("the install payload api key has control characters", 2);
  }
  return { version, checkout, expectedCommit, edgerUrl, noBuild, env, apiKey, envName };
}

/**
 * Reads a bounded pipe to completion. Refuses TTYs, refuses (and destroys)
 * streams over the bound, and surfaces stream errors. The bound keeps a
 * hostile pipe from pinning memory; the payload is small by construction.
 * The parameter is the real `node:stream` Readable (destroy/on declared) plus
 * the optional isTTY flag declared on ReadStream (`process.stdin`) and on the
 * synthetic fixtures: `process.stdin` and `new Readable(...)` are both
 * structurally assignable. No cast hides the union.
 */
type StdinLike = Readable & { isTTY?: boolean };

export async function readBoundedStdin(stream: StdinLike, maxBytes: number): Promise<string> {
  if (stream.isTTY) throw new PrdError("stdin is a TTY; the payload must come from a pipe", 2);
  const chunks: Buffer[] = [];
  let total = 0;
  await new Promise<void>((resolve, reject) => {
    stream.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        stream.destroy();
        reject(new PrdError("stdin exceeds the payload bound", 2));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => resolve());
    stream.on("error", (error) => reject(error));
  });
  return Buffer.concat(chunks).toString("utf8");
}

/** The conventional 128+signal exit code for a graceful interrupt. */
function signalExitCode(reason: unknown): number {
  if (reason === "SIGTERM") return 143;
  if (reason === "SIGHUP") return 129;
  return 130;
}

/**
 * The WSL receiver. Validates the payload and the platform, revalidates the
 * exact release commit in the existing Linux checkout, writes fresh private
 * files and runs the same staged installer arguments the POSIX path uses.
 * Returns 0 ok, 1 failure, 2 bad input, and the mapped signal code for
 * graceful interrupts. The optional typed `log` sink gets the controlled
 * messages; the return value carries the exit code.
 */
export async function runWslInstall(payload: unknown, deps: ReceiverDependencies): Promise<number> {
  const log = deps.log;
  try {
    if (deps.signal?.aborted) {
      return signalExitCode(deps.signal.reason);
    }
    if (deps.platform !== "linux" && deps.platform !== "darwin") {
      throw new PrdError("the receiver requires a POSIX platform", 2);
    }
    const material = validateInstallPayload(payload);
    const check = deps.checkRelease ?? defaultCheckRelease;
    const commit = await check(material.checkout, material.version);
    if (commit !== material.expectedCommit) {
      throw new PrdError("release commit mismatch between the payload and the checkout");
    }
    await deps.withFiles(
      { env: material.env, apiKey: material.apiKey } satisfies InstallSecrets,
      async (files) => {
        const spec = {
          // The exact Bun runtime running this Windows controller
          // (process.execPath), never a PATH lookup by the name `bun`: an
          // operator whose bun is only $HOME/.bun/bin/bun must not hit ENOENT.
          command: process.execPath,
          args: [
            "scripts/edger-install.ts",
            "--url",
            material.edgerUrl,
            "--env",
            material.envName,
            "--env-file",
            files.envFile,
            "--api-key-file",
            files.apiKeyFile,
            "--version",
            material.version,
            "--no-promote",
            ...(material.noBuild ? ["--no-build"] : []),
          ],
          cwd: posix.join(material.checkout, "apps/server"),
          timeoutMs: INSTALL_TIMEOUT_MS,
          ...(deps.signal ? { signal: deps.signal } : {}),
        };
        const result = await deps.runner.run(spec);
        if (result.code !== 0) {
          // The child's own output stays private; only its controlled status.
          throw new PrdError(`staged install failed (exit ${result.code})`);
        }
      },
    );
    log?.(`staged install ${material.version}`);
    return 0;
  } catch (error) {
    if (deps.signal?.aborted) {
      log?.("interrupted");
      return signalExitCode(deps.signal.reason);
    }
    if (error instanceof PrdError) {
      log?.(error.message);
      return error.exitCode;
    }
    log?.("receiver failed");
    return 1;
  }
}

/**
 * The default release check for the receiver: the source default from
 * operations.ts, which validates the checkout with the tool's own
 * release-check code (the checkout's files are data, never code) plus root
 * version equality and exact HEAD. Tests inject their own checkRelease.
 */
const defaultCheckRelease = checkReleaseCheckout;

/**
 * Main-only entry: reads the bounded JSON stdin pipe, maps SIGINT/SIGTERM/
 * SIGHUP to abort (so the runner and the private-file helper clean up), and
 * runs the receiver with the production runner and the private-file helper
 * (lazy imports, so tests never load the foundation modules). The mapped
 * signal exit code comes back through runWslInstall's abort handling.
 * A SIGKILL cannot be intercepted and is never claimed as cleaned up.
 */
async function main(): Promise<void> {
  const controller = new AbortController();
  const onSignal = (name: "SIGINT" | "SIGTERM" | "SIGHUP"): void => {
    if (!controller.signal.aborted) controller.abort(name);
  };
  process.on("SIGINT", () => onSignal("SIGINT"));
  process.on("SIGTERM", () => onSignal("SIGTERM"));
  process.on("SIGHUP", () => onSignal("SIGHUP"));

  let payload: unknown;
  try {
    const text = await readBoundedStdin(process.stdin, STDIN_BOUND_BYTES);
    try {
      payload = JSON.parse(text);
    } catch {
      throw new PrdError("stdin is not a single JSON value", 2);
    }
  } catch (error) {
    if (controller.signal.aborted) {
      process.exit(signalExitCode(controller.signal.reason));
      return;
    }
    const code = error instanceof PrdError ? error.exitCode : 1;
    console.error(error instanceof PrdError ? error.message : "receiver failed to read stdin");
    process.exit(code);
    return;
  }

  // Lazy foundation imports: only the main entry needs the real runner and
  // the private-file helper; tests inject their own.
  const transport = (await import("./transport.ts")) as {
    createProcessRunner: (env?: NodeJS.ProcessEnv) => import("./contracts").ProcessRunner;
  };
  const privateFiles = (await import("./private-files.ts")) as {
    withInstallFiles: import("./contracts").WithInstallFiles;
  };

  const code = await runWslInstall(payload, {
    runner: transport.createProcessRunner(),
    withFiles: privateFiles.withInstallFiles,
    platform: process.platform,
    signal: controller.signal,
    log: (message) => console.log(message),
  });
  process.exitCode = code;
}

const isDirectRun =
  typeof (import.meta as ImportMeta & { main?: boolean }).main === "boolean"
    ? (import.meta as ImportMeta & { main?: boolean }).main
    : false;
if (isDirectRun) void main();
