/**
 * Production operations for the owner's portable production tool
 * (install / smoke / promote) and the pure planning layer around the
 * existing `edger-install.ts` and `scripts/release-check.mjs` helpers.
 * Migrations are applied by EdgeR on the first start of a version, so
 * there is no migrate command and no sqld channel.
 *
 * The module is driven entirely by injected effects (`OperationDependencies`):
 * a production session (owned by the transport layer), a native process
 * runner, the private-file helper and a fetcher. `executeOperation` never
 * opens SSH/WSL, reads token files or touches the network itself: it plans,
 * gates and orchestrates, and only the session's `kv` channel and the
 * injected runner/fetcher produce live effects.
 *
 * Every log line is controlled phase/version/status/count metadata. Child
 * and remote stdout/stderr, HTTP bodies, error stacks and raw argv are never
 * relayed; secret sentinels in any of those raw/JSON/URI forms must not
 * appear in the logs.
 *
 * Exit codes: 0 ok, 1 operation failure, 2 usage/config error, 130/143 for
 * graceful SIGINT/SIGTERM interrupts.
 */
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EDGER_KEY_GROUPS,
  ENV_GROUPS,
  PrdError,
  type InstallFiles,
  type InstallPayload,
  type OperationDependencies,
  type PrdArgs,
  type PrdCommand,
  type PrdEnvName,
  type ProcessSpec,
  type ProductionSession,
} from "./contracts";
import {
  adminEndpoint,
  assertSemver,
  loadWranglerEnv,
  parseAdminUrl,
  WORKERS,
} from "../edger-install";
import {
  assertProductionRequiredVars,
  PRODUCTION_EXTRA_VAR_NAMES,
  PRODUCTION_SECRET_NAMES,
} from "../workers-package";
import { releaseProblems } from "../../../../scripts/release-check.mjs";
import { isPublicPricing } from "../../src/lib/pricing";
import { safeChildEnvironment } from "./transport";

/**
 * Health flags the smoke requires, per environment. Staging has no AI,
 * email or assistant service behind the workerd package (no AI binding,
 * no Cloudflare email token, no AI gateway secret), so those flags are
 * not required there; every other flag is required in both.
 */
const HEALTH_FLAGS_PRODUCTION = [
  "hasDb",
  "hasBucket",
  "hasEmail",
  "hasAi",
  "hasStripe",
  "hasStripeWebhook",
  "hasAuthPepper",
  "hasExtensionOrigin",
  "hasAssistant",
] as const;
const HEALTH_FLAGS_STAGING = [
  "hasDb",
  "hasBucket",
  "hasStripe",
  "hasStripeWebhook",
  "hasAuthPepper",
  "hasExtensionOrigin",
] as const;
function healthFlagsFor(env: PrdEnvName): readonly string[] {
  return env === "production" ? HEALTH_FLAGS_PRODUCTION : HEALTH_FLAGS_STAGING;
}

/** Build + zip + upload headroom for the staged installer child. */
const INSTALL_TIMEOUT_MS = 60 * 60 * 1000;
const WSLPATH_TIMEOUT_MS = 30_000;
const HTTP_TIMEOUT_MS = 60_000;

/** Control characters (including newlines) that may never ride a one-line value. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
/** Plain closed semver: the only tags with a required release page. */
const CLOSED_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** A full 40-hex git commit. */
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * Constant sh program for the WSL receiver launch: it picks an existing
 * Linux bun (PATH, then $HOME/.bun/bin/bun) and execs the receiver using
 * "$@". Configuration and path data are argv, never interpolated here.
 */
export const WSL_BUN_EXEC_PROGRAM =
  'bun="$(command -v bun 2>/dev/null)"; if [ -z "$bun" ]; then bun="$HOME/.bun/bin/bun"; fi; ' +
  'if [ ! -x "$bun" ]; then echo "no linux bun found" >&2; exit 127; fi; exec "$bun" "$@"';

/** Fixed argv0 so that "$@" in the constant program is never empty. */
export const WSL_RECEIVER_ARGV0 = "pinar-prd-install";

/**
 * The native argv for the WSL receiver launch: the constant sh program, a
 * fixed argv0 and the converted receiver path. No string interpolation of
 * the path into the program; the payload never rides argv.
 */
export function wslReceiverShArgs(receiverPosix: string): string[] {
  return ["sh", "-c", WSL_BUN_EXEC_PROGRAM, WSL_RECEIVER_ARGV0, receiverPosix];
}

/** A single git invocation: trimmed stdout, throwing on a non-zero exit. */
export type GitExecutor = (...args: string[]) => string;

/** The exact child options every git run of this module uses (no shell). */
interface GitChildOptions {
  cwd: string;
  encoding: "utf8";
  env: NodeJS.ProcessEnv;
  stdio: ["ignore", "pipe", "ignore"];
}
type GitExecFile = (file: string, args: string[], options: GitChildOptions) => string;

/**
 * The hardened git surface of this module. Every invocation goes through
 * `git -C resolve(checkout)` with the child cwd in the system temp dir,
 * never from inside the checkout: a relative checkout would otherwise
 * resolve against the temp dir (the controller's readers use the operator
 * cwd), and on Windows a child process resolves a bare `git` against its
 * working directory before the `PATH`, so a `git.exe` committed to the
 * checkout would be executed instead of the real git (static inference —
 * this host cannot run Windows, so that path is not executed here). The env
 * sets `GIT_ALLOW_PROTOCOL=none`, which Git documents as overriding any
 * existing configuration — a partial/lazy clone would otherwise fetch
 * during `git status` and run the configured `core.sshCommand`, and a
 * repository `protocol.ssh.allow=always` would beat a
 * `-c protocol.allow=never` policy — and refuses system and global git
 * config; the command line disables fsmonitor and every hook path;
 * GIT_OPTIONAL_LOCKS keeps git from taking index locks. That closes the
 * execution paths known so far and keeps the ambient environment out; Git has
 * no switch to ignore a repository's configuration entirely, so this is not a
 * proof that no other path exists.
 */
export function hardenedGitExecutor(checkout: string, execFile: GitExecFile = execFileSync): GitExecutor {
  const env = {
    ...safeChildEnvironment(process.env),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_ALLOW_PROTOCOL: "none",
  };
  return (...args: string[]): string =>
    execFile(
      "git",
      [
        "-C",
        resolve(checkout),
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      {
        cwd: tmpdir(),
        encoding: "utf8",
        env,
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
}

/**
 * Refuses a checkout that defines any `filter.*` before the gate runs any
 * other git command: git can execute the configured filter commands and Git
 * offers no bulk switch to turn them off. Without `--local`, the query sees
 * exactly what `git status` uses for the repository — `.git/config` plus its
 * `include.path` / `includeIf.*` files and `config.worktree` — while the
 * hardened executor keeps system and global config off. The command exits 1
 * when no filter is defined; any listed name — or any other error — refuses.
 */
function assertNoGitFilters(git: GitExecutor): void {
  try {
    if (git("config", "--name-only", "--get-regexp", "^filter\\.") !== "") {
      throw new PrdError("release check failed for the given checkout");
    }
  } catch (error) {
    if (error instanceof PrdError) throw error;
    if ((error as { status?: number }).status !== 1) {
      throw new PrdError("release check failed for the given checkout");
    }
  }
}

/**
 * Refuses a checkout whose index carries any gitlink (mode `160000`, a
 * submodule): `git status` descends into an initialized submodule and
 * executes whatever configuration the submodule carries, while the filter
 * query and every other gate command only see the main repository. A
 * release checkout of this repository carries no gitlink, so no legitimate
 * use is affected; a command error refuses as well.
 */
function assertNoGitlinks(git: GitExecutor): void {
  let entries: string;
  try {
    entries = git("ls-files", "--stage");
  } catch {
    throw new PrdError("release check failed for the given checkout");
  }
  if (entries.split("\n").some((line) => line.split(" ")[0] === "160000")) {
    throw new PrdError("release check failed for the given checkout");
  }
}

/**
 * Refuses a path that is not the root of its work tree. A directory nested in
 * a release clone has no `.git` of its own, so `git status` and `rev-parse
 * HEAD` describe the enclosing clone while the version and notes are read from
 * the nested directory. A command error refuses as well.
 */
function assertCheckoutIsRoot(git: GitExecutor): void {
  let prefix: string;
  try {
    prefix = git("rev-parse", "--show-prefix");
  } catch {
    throw new PrdError("release check failed for the given checkout");
  }
  if (prefix !== "") throw new PrdError("release check failed for the given checkout");
}

/**
 * The source default release check. Validates the operator's checkout
 * offline with the tool's own `releaseProblems` — the checkout's files are
 * data, never code: nothing under the checkout is imported or executed —
 * confirming the requested root version equality and the exact HEAD commit.
 * Every git call goes through the hardened executor.
 */
export async function checkReleaseCheckout(checkout: string, version: string): Promise<string> {
  let semver: string;
  try {
    semver = assertSemver(version);
  } catch {
    throw new PrdError("--version must be a semver", 2);
  }
  const git = hardenedGitExecutor(checkout);
  assertNoGitFilters(git);
  assertCheckoutIsRoot(git);
  assertNoGitlinks(git);
  let problems: string[];
  let rootVersion: string;
  try {
    const result = releaseProblems({ root: checkout, requireTag: true }, git);
    problems = [...result.problems];
    rootVersion = result.version;
  } catch {
    throw new PrdError("release check failed; run release:check on the checkout for details");
  }
  if (problems.length > 0 || rootVersion !== semver) {
    // The raw problem list and versions stay inside the checkout; the
    // operator gets a controlled pointer instead.
    throw new PrdError("release check failed; run release:check on the checkout for details");
  }
  let head: string;
  try {
    head = git("rev-parse", "HEAD");
  } catch {
    throw new PrdError("release check failed for the given checkout");
  }
  if (!COMMIT_SHA.test(head)) throw new PrdError("release check failed for the given checkout");
  return head;
}

/**
 * Runs one production operation. Returns the exit code instead of exiting:
 * 0 ok, 1 failure, 2 usage/config error, 130/143 graceful interrupts.
 * Bad arguments and the release gate run before any session is opened; a
 * dry-run is a pure offline plan.
 */
export async function executeOperation(args: PrdArgs, deps: OperationDependencies): Promise<number> {
  try {
    validateArgs(args, deps.platform);
    if (args.dryRun) {
      logDryRun(args, deps.log);
      return 0;
    }
    switch (args.command) {
      case "install":
        return await doInstall(args, deps);
      case "smoke":
        return await doSmoke(args, deps);
      case "promote":
        return await doPromote(args, deps);
    }
    return 1; // unreachable: PrdCommand is a closed union
  } catch (error) {
    return handleFailure(error, deps);
  }
}

/** The conventional 128+signal exit code for a graceful interrupt. */
function signalExitCode(reason: unknown): number {
  if (reason === "SIGTERM") return 143;
  if (reason === "SIGHUP") return 129;
  return 130;
}

function handleFailure(error: unknown, deps: OperationDependencies): number {
  const signal = deps.signal;
  if (signal?.aborted) {
    deps.log("interrupted");
    return signalExitCode(signal.reason);
  }
  if (error instanceof PrdError) {
    deps.log(error.message);
    return error.exitCode;
  }
  // A non-PrdError may carry secrets (child output, HTTP bodies): only a
  // controlled message reaches the log.
  deps.log("operation failed");
  return 1;
}

function validateArgs(args: PrdArgs, platform: NodeJS.Platform): void {
  const required = (value: string | undefined, flag: string): void => {
    if (value === undefined || value === "") throw new PrdError(`${flag} is required`, 2);
  };
  if (args.command === "install" || args.command === "promote") {
    assertVersion(args.version, "--version");
  }
  if (args.command === "smoke" && args.expect !== undefined) {
    assertVersion(args.expect, "--expect");
  }
  if (args.command === "install") {
    required(args.checkout, "--checkout");
  }
  if (args.command === "promote" && args.env === "production" && !args.stagingChecked) {
    throw new PrdError("--staging-checked is required for a production promote", 2);
  }
  if (args.command === "install" && platform === "win32") {
    required(args.wslCheckout, "--wsl-checkout");
    if (!args.wslCheckout!.startsWith("/") || CONTROL_CHARS.test(args.wslCheckout!)) {
      throw new PrdError("--wsl-checkout must be a non-control absolute POSIX path", 2);
    }
  }
}

function assertVersion(version: string | undefined, flag: string): void {
  if (version === undefined) throw new PrdError(`${flag} is required`, 2);
  try {
    assertSemver(version);
  } catch {
    throw new PrdError(`${flag} must be a semver`, 2);
  }
}

function logDryRun(args: PrdArgs, log: (message: string) => void): void {
  const plan: Record<PrdCommand, string[]> = {
    install: [
      "validate the release checkout",
      "open the production session",
      "materialize the env from OpenBao (production) or wrangler.jsonc (staging)",
      "run the staged installer (no promote)",
    ],
    smoke: ["open the production session", "run the GET-only health/pricing/agent-keys checks against the live version"],
    promote: [
      "read the current default version",
      "POST the promote",
      "smoke the live version with --expect",
      "roll back to the previous version on smoke failure",
    ],
  };
  const phases = [...plan[args.command]];
  if (args.cronGuard) phases.push("run the explicit cron guard");
  log(`dry-run ${args.command} ${args.version ?? args.expect ?? "(live)"}: ${phases.join(" -> ")}`);
}

/** The EdgeR control-plane key and admin origin, from the session's per-environment key group. */
async function readEdgerGroup(session: ProductionSession, env: PrdEnvName): Promise<{ apiKey: string; edgerUrl: string }> {
  const group = EDGER_KEY_GROUPS[env];
  const edger = await session.kv(group);
  const apiKey = edger["EDGER_API_KEY"];
  if (typeof apiKey !== "string" || apiKey === "") {
    throw new PrdError(`the ${group} group has no EDGER_API_KEY`);
  }
  const edgerUrl = edger["EDGER_URL"];
  if (typeof edgerUrl !== "string" || edgerUrl === "") {
    throw new PrdError(`the ${group} group has no EDGER_URL`);
  }
  parseAdminUrl(edgerUrl); // refuses malformed or credentialed admin URLs
  return { apiKey, edgerUrl };
}

/**
 * Builds the env-file material from the vault groups: only the closed
 * production extra list, with secret names skipped (their values already
 * live in the EdgeR vault, never in the env file), wrangler vars winning
 * and staying out of the file, duplicates and multi-line values refused.
 * Staging takes `vars` only from `wrangler.jsonc`, so no group is read.
 */
async function materializeInstall(
  session: ProductionSession,
  checkout: string,
  env: PrdEnvName,
): Promise<InstallMaterial> {
  const wrangler = loadWranglerEnv(checkout, env);
  const envMap = new Map<string, string>([["DEPLOYMENT_ENV", env]]);
  if (env === "production") {
    const secrets = PRODUCTION_SECRET_NAMES;
    for (const group of ENV_GROUPS) {
      const values = await session.kv(group);
      for (const [name, raw] of Object.entries(values)) {
        if (name === "BYOK_MASTER_KEY") {
          throw new PrdError("BYOK_MASTER_KEY must not be read from the vault");
        }
        if (secrets.has(name)) continue; // in the EdgeR vault already
        if (envMap.has(name)) throw new PrdError(`${name} appears in two groups`);
        if (wrangler.vars[name] !== undefined) continue; // wrangler vars win
        if (!PRODUCTION_EXTRA_VAR_NAMES.has(name)) {
          // Undeclared metadata (non-string, or an empty string) is
          // ignored; a name outside the closed lists with a value is
          // refused, naming only the variable.
          if (typeof raw === "string" && raw !== "") throw new PrdError(`unknown variable: ${name}`);
          continue;
        }
        if (typeof raw !== "string") throw new PrdError(`${name} is not a string value`);
        if (CONTROL_CHARS.test(raw)) throw new PrdError(`${name} has an invalid value`);
        envMap.set(name, raw);
      }
    }
    // Required production vars fail before the staged installer (and its
    // build) runs, naming only the missing variable.
    try {
      assertProductionRequiredVars({ ...wrangler.vars, ...Object.fromEntries(envMap) });
    } catch (error) {
      throw new PrdError(error instanceof Error ? error.message : "missing required var");
    }
  }
  const { apiKey, edgerUrl } = await readEdgerGroup(session, env);
  return { env: Object.fromEntries(envMap), apiKey, edgerUrl };
}

interface InstallMaterial {
  env: Record<string, string>;
  apiKey: string;
  edgerUrl: string;
}

/** The existing installer's staged-only argument list (secret paths only as file paths). */
function stagedInstallerArgs(material: InstallMaterial, env: PrdEnvName, version: string, noBuild: boolean, files: InstallFiles): string[] {
  const args = [
    "scripts/edger-install.ts",
    "--url",
    material.edgerUrl,
    "--env",
    env,
    "--env-file",
    files.envFile,
    "--api-key-file",
    files.apiKeyFile,
    "--version",
    version,
    "--no-promote",
  ];
  if (noBuild) args.push("--no-build");
  return args;
}

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
}

async function doInstall(args: PrdArgs, deps: OperationDependencies): Promise<number> {
  // validateArgs already enforced the required fields and the semver shape.
  const version = args.version!;
  const checkout = args.checkout!;
  const check = deps.checkRelease ?? checkReleaseCheckout;
  // The native release gate runs on the native checkout only. On Windows the
  // Linux --wsl-checkout is validated there (it cannot be read natively) and
  // travels to the receiver through the stdin payload only.
  const expectedCommit = await check(checkout, version);
  deps.log(`release checkout verified ${version} at ${expectedCommit}`);
  const session = await deps.openSession();
  try {
    const material = await materializeInstall(session, checkout, args.env);
    if (deps.platform === "win32") {
      return await installViaWsl(args, material, expectedCommit, deps, session.config.wslDistro);
    }
    await deps.withFiles({ env: material.env, apiKey: material.apiKey }, async (files) => {
      const spec: ProcessSpec = {
        // The exact Bun runtime already running this controller
        // (process.execPath), never a PATH lookup by the name `bun`: an
        // operator whose bun is only $HOME/.bun/bin/bun must not hit ENOENT.
        command: process.execPath,
        args: stagedInstallerArgs(material, args.env, version, args.noBuild, files),
        cwd: posix.join(checkout, "apps/server"),
        timeoutMs: INSTALL_TIMEOUT_MS,
      };
      if (deps.signal) spec.signal = deps.signal;
      const result = await deps.runner.run(spec);
      if (result.code !== 0) {
        // The child's own output stays private; only its controlled status.
        throw new PrdError(`staged install failed (exit ${result.code})`);
      }
      deps.log(`staged install ${version}`);
    });
    return 0;
  } finally {
    await session.close();
  }
}

/**
 * The Windows path: no native private secret files. The InstallPayload goes
 * to the WSL receiver through stdin only; the receiver script path is
 * converted with `wslpath` and every secret value stays out of the argv.
 */
async function installViaWsl(
  args: PrdArgs,
  material: InstallMaterial,
  expectedCommit: string,
  deps: OperationDependencies,
  wslDistro: string | undefined,
): Promise<number> {
  const distroArgs = wslDistroArgs(wslDistro);
  const receiver = fileURLToPath(new URL("./wsl-install.ts", import.meta.url));
  const conversion = await deps.runner.run({
    command: "wsl.exe",
    args: [...distroArgs, "--exec", "wslpath", "-a", "-u", receiver],
    timeoutMs: WSLPATH_TIMEOUT_MS,
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  if (conversion.code !== 0) throw new PrdError("wslpath conversion failed");
  const receiverPosix = singlePosixPath(conversion.stdout);
  const payload: InstallPayload = {
    version: args.version!,
    checkout: args.wslCheckout!,
    expectedCommit,
    edgerUrl: material.edgerUrl,
    noBuild: args.noBuild,
    env: material.env,
    apiKey: material.apiKey,
    envName: args.env,
  };
  const run = await deps.runner.run({
    command: "wsl.exe",
    args: [...distroArgs, "--exec", ...wslReceiverShArgs(receiverPosix)],
    stdin: JSON.stringify(payload),
    timeoutMs: INSTALL_TIMEOUT_MS,
    ...(deps.signal ? { signal: deps.signal } : {}),
  });
  if (run.code !== 0) throw new PrdError(`wsl install failed (exit ${run.code})`);
  deps.log(`staged install ${args.version} via WSL`);
  return 0;
}

/** A single non-empty line that is a POSIX absolute path. */
function singlePosixPath(stdout: string): string {
  const text = stdout.replace(/\r?\n+$/, "");
  if (text === "" || text.includes("\n") || CONTROL_CHARS.test(text) || !text.startsWith("/")) {
    throw new PrdError("wslpath did not return a single POSIX path");
  }
  return text;
}

/**
 * `session.config.wslDistro` as `--distribution <name>` args. Spaces in a
 * valid distro name stay one native argv element; option-shaped or
 * control-shaped names fail before any child runs (the config is already
 * validated by the session layer; this is the last line for the argv).
 */
function wslDistroArgs(wslDistro: string | undefined): string[] {
  if (wslDistro === undefined || wslDistro === "") return [];
  if (wslDistro.startsWith("-") || CONTROL_CHARS.test(wslDistro)) {
    throw new PrdError("the production session has an invalid wslDistro");
  }
  return ["--distribution", wslDistro];
}

/** Waits `ms` through the injected sleep, ending early on abort. */
async function sleepFor(deps: OperationDependencies, ms: number): Promise<void> {
  if (deps.signal?.aborted) throw new Error("aborted");
  await (deps.sleep ?? ((wait: number) => new Promise<void>((resolve) => setTimeout(resolve, wait))))(ms);
  if (deps.signal?.aborted) throw new Error("aborted");
}

/**
 * Waits for `/api/health` to answer the expected version, retrying only
 * on 503 and 409 (the app is still opening its data), every 2 s for at
 * most 120 s total. Any other failure is not retried. Used only after a promote
 * (and after a rollback); a standalone smoke makes a single attempt.
 */
async function waitForHealth(
  invoke: (path: string) => Promise<Response>,
  expect: string | undefined,
  deps: OperationDependencies,
): Promise<{ health: Record<string, unknown>; healthVersion: string }> {
  const now = deps.now ?? Date.now;
  const deadline = now() + 120_000;
  let response = await invoke("/api/health");
  for (;;) {
    if (response.status === 200) {
      const health = parseJsonObject(await response.text());
      const version = health["version"];
      if (typeof version !== "string" || version === "") throw new PrdError("health has no version");
      let healthVersion: string;
      try {
        healthVersion = assertSemver(version);
      } catch {
        throw new PrdError("health version is not a semver");
      }
      if (expect === undefined || healthVersion === expect) return { health, healthVersion };
      // EdgeR moves the default before it answers the promote, so another
      // version here is a wrong package, and waiting would keep it live.
      throw new PrdError("health version does not match --expect");
    }
    if (response.status === 503 || response.status === 409) {
      if (now() >= deadline) throw new PrdError(`health check failed (HTTP ${response.status})`);
      await sleepFor(deps, 2000);
      response = await invoke("/api/health");
      continue;
    }
    throw new PrdError(`health check failed (HTTP ${response.status})`);
  }
}

async function doSmoke(args: PrdArgs, deps: OperationDependencies): Promise<number> {
  const session = await deps.openSession();
  try {
    return await smokeIn(session, args, deps, false);
  } finally {
    await session.close();
  }
}

/**
 * The checks of `smoke` in an open session. `promote` runs them in its own
 * session: opening a second one could fail for a reason that says nothing
 * about the new version, and would roll back a good one.
 */
async function smokeIn(
  session: ProductionSession,
  args: PrdArgs,
  deps: OperationDependencies,
  waitForHealthMode: boolean,
): Promise<number> {
  const { apiKey, edgerUrl } = await readEdgerGroup(session, args.env);
  const fetcher = deps.fetcher ?? fetch;
  const base = adminEndpoint(
    edgerUrl,
    `/api/admin/workers/${encodeURIComponent(WORKERS[args.env].name)}/invoke`,
  );
  const invoke = async (
    path: string,
    extra: Record<string, string> = {},
    method: "GET" | "POST" = "GET",
  ): Promise<Response> => {
    return fetcher(base + path, {
      method,
      headers: { "x-edger-control-authorization": `Bearer ${apiKey}`, ...extra },
      redirect: "manual",
      signal: withTimeout(deps.signal, HTTP_TIMEOUT_MS),
    });
  };

  let health: Record<string, unknown>;
  let healthVersion: string;
  if (waitForHealthMode) {
    const waited = await waitForHealth(invoke, args.expect, deps);
    health = waited.health;
    healthVersion = waited.healthVersion;
  } else {
    const healthRes = await invoke("/api/health");
    if (healthRes.status !== 200) throw new PrdError(`health check failed (HTTP ${healthRes.status})`);
    health = parseJsonObject(await healthRes.text());
    if (health["service"] !== "pinar") throw new PrdError("health service is not pinar");
    if (health["ok"] !== true) throw new PrdError("health ok is not true");
    const version = health["version"];
    if (typeof version !== "string" || version === "") throw new PrdError("health has no version");
    try {
      healthVersion = assertSemver(version);
    } catch {
      // An unexpected version is never echoed; it is only validated.
      throw new PrdError("health version is not a semver");
    }
    if (args.expect && healthVersion !== args.expect) {
      throw new PrdError("health version does not match --expect");
    }
  }
  if (health["service"] !== "pinar") throw new PrdError("health service is not pinar");
  if (health["ok"] !== true) throw new PrdError("health ok is not true");
  for (const flag of healthFlagsFor(args.env)) {
    if (health[flag] !== true) throw new PrdError(`health flag ${flag} is not true`);
  }

  const page = await invoke("/pricing");
  if (page.status !== 200) throw new PrdError(`pricing page failed (HTTP ${page.status})`);
  await page.text(); // drained, never logged

  // One real GET /api/pricing, without any cf-ipcountry spoof: the ingress
  // resolves the caller's country itself (request.cf.country wins over a
  // caller header), so a spoofed header no longer selects the price — the
  // old per-country spoof asserted the opposite of the security control
  // and failed on a healthy BR-egressed deployment. This proves live
  // schema + self-consistency (the reported country matches the currency
  // and the regional flag), not two geographic egresses; the
  // BR/US/XX/T1→currency mapping stays covered by the server unit tests.
  const pricingRes = await invoke("/api/pricing");
  if (pricingRes.status !== 200) throw new PrdError(`pricing failed (HTTP ${pricingRes.status})`);
  const pricing = parseJsonObject(await pricingRes.text());
  if (!isPublicPricing(pricing)) throw new PrdError("pricing payload is not a valid public pricing document");
  // The reported country is untrusted text: it is compared, never echoed.
  const regional = pricing.country === "BR";
  if (pricing.currency !== (regional ? "BRL" : "USD")) {
    throw new PrdError("pricing currency is not consistent with the reported country");
  }
  if (pricing.regional !== regional) {
    throw new PrdError("pricing regional flag is not consistent with the reported country");
  }

  // Only plain closed versions have a required release page; prerelease and
  // build tags have none by contract.
  if (args.expect && CLOSED_SEMVER.test(args.expect)) {
    const release = await invoke(`/releases/v${args.expect}`);
    if (release.status !== 200) {
      throw new PrdError(`release page v${args.expect} missing (HTTP ${release.status})`);
    }
    await release.text();
  }

  const keys = await invoke("/api/agent-keys");
  if (keys.status !== 401) {
    throw new PrdError(`agent-keys answered ${keys.status}; expected 401`);
  }
  await keys.text();

  // GET-only by default; the forged cron POST is explicit-only.
  if (args.cronGuard) {
    const cron = await invoke("/_internal/cron/daily", { "x-edger-internal": "true" }, "POST");
    if (cron.status !== 403) {
      throw new PrdError(`cron guard answered ${cron.status}; expected 403`);
    }
    await cron.text();
    deps.log("cron guard: forged POST /_internal/cron/daily refused (403)");
  }

  deps.log(`smoke ok: ${session.redact(healthVersion)}`);
  return 0;
}

/**
 * The current default version from `GET /api/admin/workers`: the only
 * accepted shape is `{"workers": [{name, version, defaultVersion, ...}]}`,
 * one row per version, all rows of the worker sharing one
 * `defaultVersion`. A missing `workers` array, an absent worker, or a
 * `defaultVersion` that is neither `null` nor semver text is an error
 * before any promote. `defaultVersion: null` means no previous version.
 * Bodies are never echoed.
 */
function parseCurrentVersion(text: string, workerName: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PrdError("current version response is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new PrdError("current version response is not a workers list");
  }
  const workers = (parsed as Record<string, unknown>)["workers"];
  if (!Array.isArray(workers)) {
    throw new PrdError("current version response has no workers list");
  }
  const rows: unknown[] = [];
  for (const entry of workers) {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry) && (entry as Record<string, unknown>)["name"] === workerName) {
      rows.push(entry);
    }
  }
  if (rows.length === 0) {
    throw new PrdError(`current version response has no ${workerName} worker`);
  }
  const first = (rows[0] as Record<string, unknown>)["defaultVersion"];
  for (const row of rows) {
    const value = (row as Record<string, unknown>)["defaultVersion"];
    if (value !== first) throw new PrdError(`current version response has conflicting defaultVersion for ${workerName}`);
  }
  if (first === null) return undefined;
  if (typeof first !== "string") throw new PrdError(`current version response has no semver defaultVersion for ${workerName}`);
  try {
    return assertSemver(first);
  } catch {
    throw new PrdError(`current version response has no semver defaultVersion for ${workerName}`);
  }
}

async function readCurrentVersion(
  edgerUrl: string,
  apiKey: string,
  workerName: string,
  deps: OperationDependencies,
): Promise<string | undefined> {
  const response = await (deps.fetcher ?? fetch)(adminEndpoint(edgerUrl, "/api/admin/workers"), {
    headers: { authorization: `Bearer ${apiKey}` },
    redirect: "manual",
    signal: withTimeout(deps.signal, HTTP_TIMEOUT_MS),
  });
  const body = await response.text();
  if (response.status !== 200) throw new PrdError(`current version check failed: ${response.status}`);
  return parseCurrentVersion(body, workerName);
}

async function postPromoteVersion(
  edgerUrl: string,
  apiKey: string,
  workerName: string,
  version: string,
  deps: OperationDependencies,
): Promise<number> {
  const url = new URL(adminEndpoint(edgerUrl, `/api/admin/workers/${encodeURIComponent(workerName)}/promote`));
  url.searchParams.set("version", version);
  const response = await (deps.fetcher ?? fetch)(url, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}` },
    redirect: "manual",
    signal: withTimeout(deps.signal, HTTP_TIMEOUT_MS),
  });
  await response.text(); // drained, never read or logged
  return response.status;
}

/**
 * Moves the default version and says whether it is live. The answer can be
 * lost after EdgeR applied the change (a timeout, a dropped connection, a
 * proxy error), so then the list of versions decides, never a guess.
 */
async function moveTo(
  edgerUrl: string,
  apiKey: string,
  workerName: string,
  version: string,
  deps: OperationDependencies,
): Promise<{ live: boolean; why: string }> {
  let why: string;
  try {
    const status = await postPromoteVersion(edgerUrl, apiKey, workerName, version, deps);
    if (status === 200) return { live: true, why: "" };
    why = String(status);
    if (status < 500) return { live: false, why };
  } catch (error) {
    if (deps.signal?.aborted) {
      deps.log(`interrupted while promoting ${version}: the live version is unknown; run smoke`);
      throw error;
    }
    why = "no answer";
  }
  let liveNow: string | undefined;
  try {
    liveNow = await readCurrentVersion(edgerUrl, apiKey, workerName, deps);
  } catch (error) {
    if (deps.signal?.aborted) throw error;
    throw new PrdError(`promoting ${version}: ${why}; the live version is unknown, run smoke`);
  }
  deps.log(`promoting ${version}: ${why}; the live version is ${liveNow ?? "none"}`);
  return { live: liveNow === version, why };
}

async function doPromote(args: PrdArgs, deps: OperationDependencies): Promise<number> {
  const version = args.version!;
  const workerName = WORKERS[args.env].name;
  const session = await deps.openSession();
  try {
    const { apiKey, edgerUrl } = await readEdgerGroup(session, args.env);
    const previous = await readCurrentVersion(edgerUrl, apiKey, workerName, deps);
    const previousVersion = previous !== undefined && previous !== version ? previous : undefined;
    const moved = await moveTo(edgerUrl, apiKey, workerName, version, deps);
    if (!moved.live) throw new PrdError(`promote failed: ${moved.why}`);
    let smokeOk = true;
    try {
      await smokeIn(
        session,
        {
          command: "smoke",
          env: args.env,
          expect: version,
          dryRun: false,
          noBuild: false,
          cronGuard: false,
          stagingChecked: false,
        },
        deps,
        true,
      );
    } catch (error) {
      if (deps.signal?.aborted) {
        deps.log(
          `interrupted after promote: ${version} remained live without verification (previous: ${previousVersion ?? "none"})`,
        );
        throw error;
      }
      // Only controlled text says why: anything else may carry a body.
      deps.log(error instanceof PrdError ? error.message : "smoke could not reach the version");
      smokeOk = false;
    }
    if (smokeOk) {
      deps.log(`promoted ${version} (${args.env})`);
      return 0;
    }
    if (previousVersion === undefined) {
      deps.log(
        `smoke failed after promote: ${version} did not pass smoke; no previous version to roll back to`,
      );
      deps.log("migrations are not rolled back");
      return 1;
    }
    let liveNow: string | undefined;
    try {
      liveNow = await readCurrentVersion(edgerUrl, apiKey, workerName, deps);
    } catch {
      deps.log(
        `smoke failed after promote: ${version} did not pass smoke; the live version could not be confirmed; not rolling back to ${previousVersion}`,
      );
      deps.log("migrations are not rolled back");
      return 1;
    }
    if (liveNow !== version) {
      deps.log(
        `smoke failed after promote: ${version} did not pass smoke; the live version changed; not rolling back to ${previousVersion}`,
      );
      deps.log("migrations are not rolled back");
      return 1;
    }
    const back = await moveTo(edgerUrl, apiKey, workerName, previousVersion, deps).catch((error: unknown) => {
      if (deps.signal?.aborted || !(error instanceof PrdError)) throw error;
      return { live: false, why: error.message };
    });
    if (!back.live) {
      deps.log(
        `smoke failed after promote: ${version} did not pass smoke; rollback to ${previousVersion} failed: ${back.why}`,
      );
      deps.log("migrations are not rolled back");
      return 1;
    }
    try {
      const rollbackInvoke = (path: string): Promise<Response> =>
        (deps.fetcher ?? fetch)(
          adminEndpoint(
            edgerUrl,
            `/api/admin/workers/${encodeURIComponent(workerName)}/invoke`,
          ) + path,
          {
            headers: { "x-edger-control-authorization": `Bearer ${apiKey}` },
            redirect: "manual",
            signal: withTimeout(deps.signal, HTTP_TIMEOUT_MS),
          },
        );
      await waitForHealth(rollbackInvoke, undefined, deps);
      deps.log(`rolled back to ${previousVersion}: health responded`);
    } catch (error) {
      if (deps.signal?.aborted) throw error;
      deps.log(`rolled back to ${previousVersion}: health did not respond`);
    }
    deps.log(
      `smoke failed after promote: ${version} did not pass smoke; rolled back to ${previousVersion}`,
    );
    deps.log("migrations are not rolled back");
    return 1;
  } finally {
    await session.close();
  }
}

function parseJsonObject(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PrdError("response body is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new PrdError("response body is not a JSON object");
  }
  return parsed as Record<string, unknown>;
}
