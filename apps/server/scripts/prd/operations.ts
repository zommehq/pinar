/**
 * Production operations for the owner's portable production tool
 * (install / smoke / promote / migrate) and the pure planning layer around
 * the existing `edger-install.ts`, `migrate-libsql.ts` and
 * `scripts/release-check.mjs` helpers.
 *
 * The module is driven entirely by injected effects (`OperationDependencies`):
 * a production session (owned by the transport layer), a native process
 * runner, the private-file helper and a fetcher. `executeOperation` never
 * opens SSH/WSL, reads token files or touches the network itself: it plans,
 * gates and orchestrates, and only the session's `kv`/`sqld` channels and
 * the injected runner/fetcher produce live effects.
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
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, posix, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ENV_GROUPS,
  PrdError,
  type InstallFiles,
  type InstallPayload,
  type OperationDependencies,
  type PrdArgs,
  type PrdCommand,
  type ProcessSpec,
  type ProductionSession,
} from "./contracts";
import {
  adminEndpoint,
  assertSemver,
  loadWranglerEnv,
  manifestEnvKeys,
  manifestSecretNames,
  parseAdminUrl,
} from "../edger-install";
import { releaseProblems } from "../../../../scripts/release-check.mjs";
import { isPublicPricing } from "../../src/lib/pricing";
import { safeChildEnvironment } from "./transport";
import type { Client, Config } from "@libsql/client";
import type { MigrateLibsqlResult } from "../migrate-libsql";

/** The worker's health flags the smoke expects to be on in production. */
const HEALTH_FLAGS = [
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
      case "migrate":
        return await doMigrate(args, deps);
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
  if (args.command === "install" || args.command === "migrate" || args.command === "promote") {
    assertVersion(args.version, "--version");
  }
  if (args.command === "smoke" && args.version !== undefined) {
    assertVersion(args.version, "--version");
  }
  if (args.command === "install" || args.command === "migrate") {
    required(args.checkout, "--checkout");
  }
  if (args.command === "install" && platform === "win32") {
    required(args.wslCheckout, "--wsl-checkout");
    if (!args.wslCheckout!.startsWith("/") || CONTROL_CHARS.test(args.wslCheckout!)) {
      throw new PrdError("--wsl-checkout must be a non-control absolute POSIX path", 2);
    }
  }
  if (args.command === "migrate" && args.migrationsDir !== undefined && args.checkout !== undefined) {
    resolveMigrationsDir(args.checkout, args.migrationsDir);
  }
}

/**
 * Resolves `--migrations-dir` from `--checkout` and contains it there.
 * `realpathSync` follows symlinks/junctions, so a link that points outside
 * the checkout is refused before any session is opened. Relative paths
 * resolve against the checkout, never the process cwd.
 */
function resolveMigrationsDir(checkout: string, migrationsDir: string): string {
  const candidate = isAbsolute(migrationsDir) ? migrationsDir : join(checkout, migrationsDir);
  let rootReal: string;
  let dirReal: string;
  try {
    rootReal = realpathSync(checkout);
    dirReal = realpathSync(candidate);
  } catch {
    throw new PrdError("--migrations-dir must resolve to a directory inside the --checkout", 2);
  }
  if (dirReal !== rootReal && !dirReal.startsWith(rootReal + sep)) {
    throw new PrdError("--migrations-dir must resolve inside the --checkout", 2);
  }
  return dirReal;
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
      "materialize the env from OpenBao",
      "run the staged installer (no promote)",
    ],
    smoke: ["open the production session", "run the GET-only health/pricing/agent-keys checks"],
    promote: ["open the production session", "POST the one-shot promote"],
    migrate: [
      "validate the release checkout",
      "open the production session with the sqld channel",
      "apply the pending migrations",
    ],
  };
  const phases = [...plan[args.command]];
  if (args.cronGuard) phases.push("run the explicit cron guard");
  log(`dry-run ${args.command} ${args.version ?? "(active)"}: ${phases.join(" -> ")}`);
}

/** The EdgeR control-plane key and admin origin, from the session's edger group. */
async function readEdgerGroup(session: ProductionSession): Promise<{ apiKey: string; edgerUrl: string }> {
  const edger = await session.kv("edger");
  const apiKey = edger["EDGER_API_KEY"];
  if (typeof apiKey !== "string" || apiKey === "") {
    throw new PrdError("the edger group has no EDGER_API_KEY");
  }
  const edgerUrl = edger["EDGER_URL"];
  if (typeof edgerUrl !== "string" || edgerUrl === "") {
    throw new PrdError("the edger group has no EDGER_URL");
  }
  parseAdminUrl(edgerUrl); // refuses malformed or credentialed admin URLs
  return { apiKey, edgerUrl };
}

/**
 * Builds the env-file material from the vault groups: the manifest-declared
 * names only (vault-only secrets and BYOK_MASTER_KEY refused, duplicates and
 * multi-line values refused), wrangler vars winning and staying out of the
 * file, and the mandatory DEPLOYMENT_ENV=production identity.
 */
async function materializeInstall(
  session: ProductionSession,
  checkout: string,
): Promise<InstallMaterial> {
  const manifestKeys = manifestEnvKeys(checkout);
  const vaultOnly = new Set(manifestSecretNames(checkout));
  const wrangler = loadWranglerEnv(checkout, "production");
  const env = new Map<string, string>([["DEPLOYMENT_ENV", "production"]]);
  for (const group of ENV_GROUPS) {
    const values = await session.kv(group);
    for (const [name, raw] of Object.entries(values)) {
      if (name === "BYOK_MASTER_KEY") {
        throw new PrdError("BYOK_MASTER_KEY must not be read from the vault");
      }
      if (vaultOnly.has(name)) {
        throw new PrdError(`${name} is a vault secret; it must not go to the env file`);
      }
      if (!manifestKeys.includes(name)) continue; // undeclared metadata is ignored, any type
      if (env.has(name)) throw new PrdError(`${name} appears in two groups`);
      if (wrangler.vars[name] !== undefined) continue; // wrangler vars win, before value checks
      if (typeof raw !== "string") throw new PrdError(`${name} is not a string value`);
      if (CONTROL_CHARS.test(raw)) throw new PrdError(`${name} has an invalid value`);
      env.set(name, raw);
    }
  }
  const { apiKey, edgerUrl } = await readEdgerGroup(session);
  return { env: Object.fromEntries(env), apiKey, edgerUrl };
}

interface InstallMaterial {
  env: Record<string, string>;
  apiKey: string;
  edgerUrl: string;
}

/** The existing installer's staged-only argument list (secret paths only as file paths). */
function stagedInstallerArgs(material: InstallMaterial, version: string, noBuild: boolean, files: InstallFiles): string[] {
  const args = [
    "scripts/edger-install.ts",
    "--url",
    material.edgerUrl,
    "--env",
    "production",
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
  const session = await deps.openSession(false);
  try {
    const material = await materializeInstall(session, checkout);
    if (deps.platform === "win32") {
      return await installViaWsl(args, material, expectedCommit, deps, session.config.wslDistro);
    }
    await deps.withFiles({ env: material.env, apiKey: material.apiKey }, async (files) => {
      const spec: ProcessSpec = {
        // The exact Bun runtime already running this controller
        // (process.execPath), never a PATH lookup by the name `bun`: an
        // operator whose bun is only $HOME/.bun/bin/bun must not hit ENOENT.
        command: process.execPath,
        args: stagedInstallerArgs(material, version, args.noBuild, files),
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

async function doSmoke(args: PrdArgs, deps: OperationDependencies): Promise<number> {
  const session = await deps.openSession(false);
  try {
    const { apiKey, edgerUrl } = await readEdgerGroup(session);
    const fetcher = deps.fetcher ?? fetch;
    const base = adminEndpoint(edgerUrl, "/api/admin/workers/pinar/invoke");
    const pinned: Record<string, string> = args.version ? { "x-edger-worker-version": args.version } : {};
    const invoke = async (
      path: string,
      extra: Record<string, string> = {},
      method: "GET" | "POST" = "GET",
    ): Promise<Response> => {
      return fetcher(base + path, {
        method,
        headers: { "x-edger-control-authorization": `Bearer ${apiKey}`, ...pinned, ...extra },
        redirect: "manual",
        signal: withTimeout(deps.signal, HTTP_TIMEOUT_MS),
      });
    };

    const healthRes = await invoke("/api/health");
    if (healthRes.status !== 200) throw new PrdError(`health check failed (HTTP ${healthRes.status})`);
    const health = parseJsonObject(await healthRes.text());
    if (health["service"] !== "pinar") throw new PrdError("health service is not pinar");
    if (health["ok"] !== true) throw new PrdError("health ok is not true");
    const version = health["version"];
    if (typeof version !== "string" || version === "") throw new PrdError("health has no version");
    let healthVersion: string;
    try {
      healthVersion = assertSemver(version);
    } catch {
      // An unexpected version is never echoed; it is only validated.
      throw new PrdError("health version is not a semver");
    }
    if (args.version && healthVersion !== args.version) {
      throw new PrdError("health version does not match the requested version");
    }
    for (const flag of HEALTH_FLAGS) {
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
    if (args.version && CLOSED_SEMVER.test(args.version)) {
      const release = await invoke(`/releases/v${args.version}`);
      if (release.status !== 200) {
        throw new PrdError(`release page v${args.version} missing (HTTP ${release.status})`);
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
  } finally {
    await session.close();
  }
}

async function doPromote(args: PrdArgs, deps: OperationDependencies): Promise<number> {
  const version = args.version!;
  const session = await deps.openSession(false);
  try {
    const { apiKey, edgerUrl } = await readEdgerGroup(session);
    const url = new URL(adminEndpoint(edgerUrl, "/api/admin/workers/pinar/promote"));
    url.searchParams.set("version", version);
    // One-shot: the previous installed version is the rollback; never retry.
    // The body is drained but never parsed or logged: a failure prints the
    // controlled phase text and the numeric status only.
    const response = await (deps.fetcher ?? fetch)(url, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}` },
      redirect: "manual",
      signal: withTimeout(deps.signal, HTTP_TIMEOUT_MS),
    });
    await response.text(); // drained, never read or logged
    if (response.status !== 200) throw new PrdError(`promote failed: ${response.status}`);
    deps.log(`promoted ${version} (previous installed version remains the rollback)`);
    return 0;
  } finally {
    await session.close();
  }
}

async function doMigrate(args: PrdArgs, deps: OperationDependencies): Promise<number> {
  const version = args.version!;
  const checkout = args.checkout!;
  const check = deps.checkRelease ?? checkReleaseCheckout;
  const expectedCommit = await check(checkout, version);
  deps.log(`release checkout verified ${version} at ${expectedCommit}`);
  const session = await deps.openSession(true);
  try {
    const database = await session.kv("database");
    const authToken = database["DATABASE_AUTH_TOKEN"];
    if (typeof authToken !== "string" || authToken === "") {
      throw new PrdError("the database group has no DATABASE_AUTH_TOKEN");
    }
    const sqld = session.sqld;
    if (!sqld) throw new PrdError("the production session has no sqld channel");
    const migrationsDir =
      args.migrationsDir !== undefined
        ? resolveMigrationsDir(checkout, args.migrationsDir)
        : join(checkout, "apps/server", "migrations");
    // The default HTTP client module is imported only when no createClient
    // is injected. The Host-preserving fetcher comes from the session
    // (see createSqldFetch in the transport layer); no token handoff.
    const createClient: NonNullable<OperationDependencies["createClient"]> =
      deps.createClient ??
      (async (config: Config): Promise<Client> => (await import("@libsql/client/http")).createClient(config));
    const client = await createClient({ url: sqld.url, authToken, fetch: sqld.fetcher });
    try {
      const result = await runMigrate(client, migrationsDir, deps);
      deps.log(`migrate ${result.applied.length} applied, ${result.alreadyApplied.length} already applied`);
      return 0;
    } finally {
      client.close();
    }
  } finally {
    await session.close();
  }
}

/**
 * Runs the migration through the tool's own helper (or the injected test
 * double): SQL execution, history and transactions stay owned by
 * `apps/server/scripts/migrate-libsql.ts` of the tool; the checkout only
 * supplies the migration files as data, never the code that applies them.
 * The helper's own log lines are never forwarded: raw SQL/JSON/URI text
 * would leak; the controlled applied/already-applied counts are logged by
 * the caller.
 */
async function runMigrate(
  client: Client,
  migrationsDir: string,
  deps: OperationDependencies,
): Promise<MigrateLibsqlResult> {
  const log = () => undefined;
  if (deps.migrate) return deps.migrate(client, migrationsDir, { log });
  // The tool's own helper, imported lazily so help and dry-run stay free of
  // the libSQL client dependency.
  const helper = await import("../migrate-libsql");
  return helper.migrateLibsql(client, migrationsDir, { log });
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
