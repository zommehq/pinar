/**
 * Entry point of the owner's portable production tool (install / smoke /
 * promote / migrate).
 *
 * `parsePrdArgs` is a pure argv parser: it rejects unknown, duplicated,
 * irrelevant, empty, option-shaped and control-shaped input with controlled
 * messages (exit 2) and never echoes argv or values. `runPrd` maps that to
 * `executeOperation` with the injected `CliDependencies` (defaults lazy:
 * the production env is read, and the session/runner are built, only when a
 * real operation opens a session — help and dry-runs stay fully offline).
 *
 * Only `main` (direct run) registers SIGINT/SIGTERM/SIGHUP, aborts the
 * injected controller and maps the interrupt to 130/143/129 through the
 * operation layer; `runPrd` registers no global listeners. Unexpected
 * failures never reach the sinks: the operation layer already sanitizes
 * them, and anything that escapes as a non-PrdError is reduced to a fixed
 * message.
 */
import { assertSemver } from "../edger-install";
import {
  PrdError,
  type CliDependencies,
  type OperationDependencies,
  type ParsedPrdArgs,
  type PrdArgs,
  type PrdCommand,
  type ProductionSession,
} from "./contracts";
import { executeOperation } from "./operations";
import { withInstallFiles } from "./private-files";
import { createProcessRunner, openProductionSession, readProductionConfig } from "./transport";

const COMMANDS: PrdCommand[] = ["install", "smoke", "promote", "migrate"];

const OPTION_FLAGS = ["--version", "--checkout", "--wsl-checkout", "--migrations-dir"] as const;

interface BooleanOption {
  flag: string;
  key: "dryRun" | "noBuild" | "cronGuard";
}
const BOOLEAN_OPTIONS: BooleanOption[] = [
  { flag: "--dry-run", key: "dryRun" },
  { flag: "--no-build", key: "noBuild" },
  { flag: "--cron-guard", key: "cronGuard" },
];

interface Relevance {
  options: string[];
  flags: string[];
}
const RELEVANT: Record<PrdCommand, Relevance> = {
  install: { options: ["--version", "--checkout", "--wsl-checkout"], flags: ["--dry-run", "--no-build"] },
  smoke: { options: ["--version"], flags: ["--dry-run", "--cron-guard"] },
  promote: { options: ["--version"], flags: ["--dry-run"] },
  migrate: { options: ["--version", "--checkout", "--migrations-dir"], flags: ["--dry-run"] },
};

/** Relevance per command and platform: --wsl-checkout is install-on-Windows only. */
function relevantFor(command: PrdCommand, platform: NodeJS.Platform): Relevance {
  if (command === "install" && platform !== "win32") {
    return { options: ["--version", "--checkout"], flags: ["--dry-run", "--no-build"] };
  }
  return RELEVANT[command];
}

/** Control characters (including newlines) that may never ride a one-line value. */
const CONTROL = /[\u0000-\u001F\u007F]/;

const HELP = `pinar prd — production operations

usage: bun apps/server/scripts/prd/cli.ts <command> [options]

commands:
  install   staged production install from a verified release checkout
  smoke     GET-only health and behavior checks
  promote   promote the staged version (one-shot; the previous version stays the rollback)
  migrate   apply the pending database migrations

options:
  --version <semver>      release version (required for install, promote and migrate; optional for smoke)
  --checkout <path>       verified release checkout (required for install and migrate)
  --wsl-checkout <posix>  existing Linux checkout inside WSL (required for install on Windows)
  --migrations-dir <dir>  migrations directory inside the checkout (migrate only)
  --no-build              reuse the staged build artifacts (install only)
  --dry-run               print the operation plan and do nothing (all commands)
  --cron-guard            run the explicit forged-cron guard (smoke only)
  -h, --help              show this help

all options are validated before any session, process or network effect;
help and dry-run work without any production environment.`;

function isOptionFlag(token: string): token is (typeof OPTION_FLAGS)[number] {
  return OPTION_FLAGS.some((flag) => flag === token);
}

function assignOption(args: PrdArgs, flag: (typeof OPTION_FLAGS)[number], value: string): void {
  switch (flag) {
    case "--version":
      args.version = value;
      break;
    case "--checkout":
      args.checkout = value;
      break;
    case "--wsl-checkout":
      args.wslCheckout = value;
      break;
    case "--migrations-dir":
      args.migrationsDir = value;
      break;
  }
}

function assertVersion(version: string): void {
  try {
    assertSemver(version);
  } catch {
    throw new PrdError("--version must be a semver", 2);
  }
}

/**
 * Parses argv into a PrdArgs (or the help marker). Help wins over anything
 * else. Every refusal is a PrdError with exit code 2 and fixed text: the
 * raw command, option, value or platform is never echoed.
 */
export function parsePrdArgs(argv: readonly string[], platform: NodeJS.Platform = process.platform): ParsedPrdArgs {
  if (argv.length === 0 || argv[0] === "help" || argv.includes("--help") || argv.includes("-h")) {
    return { help: true };
  }
  const command = COMMANDS.find((entry) => entry === argv[0]);
  if (command === undefined) throw new PrdError("command is not allowed", 2);
  const relevant = relevantFor(command, platform);
  const args: PrdArgs = { command, dryRun: false, noBuild: false, cronGuard: false };
  const taken = new Set<string>();
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    const booleanOption = BOOLEAN_OPTIONS.find((option) => option.flag === token);
    if (booleanOption !== undefined) {
      if (!relevant.flags.includes(token)) throw new PrdError("option is not allowed for this command", 2);
      if (taken.has(token)) throw new PrdError("option is duplicated", 2);
      taken.add(token);
      args[booleanOption.key] = true;
      continue;
    }
    if (isOptionFlag(token)) {
      if (!relevant.options.includes(token)) throw new PrdError("option is not allowed for this command", 2);
      if (taken.has(token)) throw new PrdError("option is duplicated", 2);
      if (i + 1 >= argv.length) throw new PrdError("option value is missing", 2);
      const value = argv[i + 1];
      if (value === "") throw new PrdError("option value is missing or empty", 2);
      // Any option-shaped value (long or short flag) is refused: a real path
      // starting with a hyphen must be written as an absolute or ./- path.
      if (value.startsWith("-")) throw new PrdError("option value is missing", 2);
      if (CONTROL.test(value)) throw new PrdError("option value is not one line", 2);
      taken.add(token);
      assignOption(args, token, value);
      i += 1;
      continue;
    }
    throw new PrdError("unknown option", 2);
  }
  if ((command === "install" || command === "migrate" || command === "promote") && args.version === undefined) {
    throw new PrdError("--version is required", 2);
  }
  if (args.version !== undefined) {
    assertVersion(args.version);
  }
  if ((command === "install" || command === "migrate") && args.checkout === undefined) {
    throw new PrdError("--checkout is required", 2);
  }
  if (command === "install" && platform === "win32") {
    if (args.wslCheckout === undefined) throw new PrdError("--wsl-checkout is required", 2);
    if (!args.wslCheckout.startsWith("/")) {
      throw new PrdError("--wsl-checkout must be a non-control absolute POSIX path", 2);
    }
  }
  return args;
}

/**
 * The lazy default session opener: the production env is read (and the
 * session's owned forwards started) only when a real operation opens a
 * session. A dry-run never calls this, so it never reads the env, opens a
 * process or fetches anything.
 */
async function lazyOpenSession(env: NodeJS.ProcessEnv, deps: CliDependencies, sqld: boolean): Promise<ProductionSession> {
  const config = readProductionConfig(env);
  return openProductionSession(config, {
    runner: deps.runner ?? createProcessRunner(env),
    ...(deps.fetcher !== undefined ? { fetcher: deps.fetcher } : {}),
    ...(deps.signal !== undefined ? { signal: deps.signal } : {}),
    sqld,
  });
}

function buildOperationDependencies(deps: CliDependencies, log: (message: string) => void): OperationDependencies {
  const env = deps.env ?? process.env;
  return {
    openSession: deps.openSession ?? ((sqld: boolean): Promise<ProductionSession> => lazyOpenSession(env, deps, sqld)),
    runner: deps.runner ?? createProcessRunner(env),
    withFiles: deps.withFiles ?? withInstallFiles,
    platform: deps.platform ?? process.platform,
    log,
    ...(deps.fetcher !== undefined ? { fetcher: deps.fetcher } : {}),
    ...(deps.signal !== undefined ? { signal: deps.signal } : {}),
    ...(deps.checkRelease !== undefined ? { checkRelease: deps.checkRelease } : {}),
    ...(deps.createClient !== undefined ? { createClient: deps.createClient } : {}),
    ...(deps.migrate !== undefined ? { migrate: deps.migrate } : {}),
  };
}

/**
 * Runs one production operation and returns the exit code instead of
 * exiting: 0 ok, 1 failure, 2 usage error, 130/143/129 graceful interrupts.
 * Registers no global listeners; the injected `signal` is the only abort
 * channel (main owns SIGINT/SIGTERM/SIGHUP). Controlled messages reach the
 * raw stacks, HTTP bodies, child output and argv never do.
 */
export async function runPrd(argv: readonly string[], deps: CliDependencies = {}): Promise<number> {
  const log = deps.log ?? console.log;
  const error = deps.error ?? console.error;
  let args: ParsedPrdArgs;
  try {
    args = parsePrdArgs(argv, deps.platform);
  } catch (failure) {
    if (failure instanceof PrdError) {
      error(failure.message);
      return failure.exitCode;
    }
    error("invalid arguments");
    return 2;
  }
  if ("help" in args) {
    log(HELP);
    return 0;
  }
  try {
    return await executeOperation(args, buildOperationDependencies(deps, log));
  } catch (failure) {
    if (failure instanceof PrdError) {
      error(failure.message);
      return failure.exitCode;
    }
    error("operation failed");
    return 1;
  }
}

/**
 * Direct-run entry: the only place that registers SIGINT/SIGTERM/SIGHUP.
 * The first signal aborts the operation (the session and runner clean up on
 * the abort) and the mapped 130/143/129 comes back through the operation
 * layer; a second signal force-exits with the conventional 128+signal code
 * (SIGINT 130, SIGTERM 143, SIGHUP 129), since it arrived while cleanup was
 * still running. `argv` and `deps` keep the CLI's real defaults, so a test
 * can drive this same entry with injected effects; the abort signal always
 * comes from this entry's own controller, never from outside.
 */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
  deps: CliDependencies = {},
): Promise<void> {
  const controller = new AbortController();
  let interrupted = false;
  const onSignal = (name: "SIGINT" | "SIGTERM" | "SIGHUP"): void => {
    if (interrupted) process.exit(name === "SIGTERM" ? 143 : name === "SIGHUP" ? 129 : 130);
    interrupted = true;
    controller.abort(name);
  };
  const onSigint = (): void => onSignal("SIGINT");
  const onSigterm = (): void => onSignal("SIGTERM");
  const onSighup = (): void => onSignal("SIGHUP");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  process.on("SIGHUP", onSighup);
  try {
    const code = await runPrd(argv, { ...deps, signal: controller.signal });
    process.exitCode = code;
  } finally {
    // The forced second-signal exit never reaches here; on every other
    // outcome the entry's listeners must not outlive the operation.
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    process.off("SIGHUP", onSighup);
  }
}

const isDirectRun =
  typeof (import.meta as ImportMeta & { main?: boolean }).main === "boolean"
    ? (import.meta as ImportMeta & { main?: boolean }).main
    : false;
if (isDirectRun) void main();
