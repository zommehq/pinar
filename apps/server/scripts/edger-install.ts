/**
 * Installs the Pinar Workers artifact (`bun run build` output: `dist/server`
 * and `dist/client`, plus `migrations/`) on a remote EdgeR control plane, as
 * one worker per environment:
 *
 *   bun run edger:install -- \
 *     --url <edger admin url> --env staging|production --env-file <file> \
 *     [--api-key-file <file>] [--version <semver>] [--artifact-dir <dir>] \
 *     [--no-build] [--no-promote]
 *
 * `staging` installs the worker `pinar-stg` on stg.pinar.dev; `production`
 * installs the worker `pinar` on pinar.dev and www.pinar.dev. The install is
 * always staged; the promote follows right after, unless `--no-promote` is
 * given. With `--env production`, `releaseProblems({ requireTag: true })`
 * from `scripts/release-check.mjs` must pass before anything else.
 *
 * `--artifact-dir <dir>` installs from the given directory instead of
 * building: the installer never runs `bun run build` with it, and the
 * directory must contain `server/index.js` (a usage error otherwise).
 * Without the flag the default is `<rootDir>/apps/server/dist`.
 *
 * The env file carries only variables: `wrangler.jsonc` vars plus the
 * closed production extra list (see `workers-package.ts`). Secrets are
 * names only in the package; their values live in the installation
 * vault, so a secret carrying a value in the env file is refused.
 * `DATABASE_URL` and `DATABASE_AUTH_TOKEN` no longer exist in this path.
 *
 * The API key and the env values never reach the log: every printed line
 * is redacted against the key and every non-empty env-file value. The
 * generated package exists only under a 0700 temporary directory and is
 * removed afterwards. Before any install, the same zip goes through
 * `POST /api/admin/workers/inspect`; anything but a 200 stops the run.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assembleWorkersVars,
  assertProductionRequiredVars,
  createWorkersPackage,
  readCompatibility,
  type WorkersEnvName,
} from "./workers-package";

/**
 * The project tsconfig types `src` against node + workerd (no Bun types),
 * and `scripts` is outside its `include`. The script itself runs on Bun,
 * so the two Bun APIs it uses are declared module-locally: no Bun types
 * leak into the program, and the runtime global satisfies them.
 */
declare const Bun: {
  JSONC: { parse: (text: string) => unknown };
};

const defaultRoot = fileURLToPath(new URL("../../..", import.meta.url));
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const USAGE =
  "usage: bun run edger:install -- --url <edger admin url> --env staging|production --env-file <file> [--api-key-file <file>] [--version <semver>] [--artifact-dir <dir>] [--no-build] [--no-promote]";

/** EdgeR worker per environment (the wrangler names are a different thing). */
export const WORKERS = {
  production: { hosts: ["pinar.dev", "www.pinar.dev"], name: "pinar" },
  staging: { hosts: ["stg.pinar.dev"], name: "pinar-stg" },
} as const;

export type EdgerEnvName = WorkersEnvName;

export interface InstallArgs {
  apiKeyFile?: string;
  /** The prebuilt Workers root (`--artifact-dir`); never built when present. */
  artifactDir?: string;
  build: boolean;
  env: EdgerEnvName;
  envFile: string;
  noPromote: boolean;
  url: string;
  version?: string;
}

export interface ReleaseProblemsResult {
  problems: string[];
  tag: string;
  version: string;
}

export type ReleaseProblems = (options: { requireTag?: boolean }) => ReleaseProblemsResult;

export interface RunOptions {
  /** Prebuilt Workers root; defaults to `<rootDir>/apps/server/dist`. */
  artifactDir?: string;
  fetch?: typeof fetch;
  log?: (line: string) => void;
  releaseProblems?: ReleaseProblems;
  /** The repository root; defaults to the checkout the script lives in. */
  rootDir?: string;
  tempParent?: string;
}

export interface InstallPackage {
  manifestPath: string;
  name: string;
  parent: string;
  version: string;
  zipPath: string;
}

export interface WranglerEnv {
  required: string[];
  vars: Record<string, string>;
}

class UsageError extends Error {}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "edger:install failed";
}

/**
 * Env-file keys whose values are not secrets and are short, common words
 * (`pinar-stg`, `auto`, `staging`, `true`) or model ids: redacting them
 * would mask the worker name and the version in the installer's own output.
 */
export const NON_SECRET_ENV_KEYS: ReadonlySet<string> = new Set([
  "AI_EMBEDDING_MODEL",
  "AI_GATEWAY_ZERO_DATA_RETENTION",
  "AI_MODEL",
  "AI_TEXT_CHAIN",
  "AI_TRANSCRIPTION_CHAIN",
  "AI_TRANSCRIPTION_MODEL",
  "ASSISTANT_CHAIN",
  "ASSISTANT_ENABLED",
  "DEPLOYMENT_ENV",
  "FILING_SIMILARITY_MARGIN",
  "FILING_SIMILARITY_MIN",
  "PINAR_ASSISTANT_CODE_MODE",
  "PINAR_MCP_CODE_MODE",
  "S3_BUCKET",
  "S3_REGION",
]);

/**
 * Replaces every occurrence of every known secret with `<redacted>`.
 * Empty secrets and the ones shorter than 4 characters are ignored;
 * longer secrets go first so a secret that contains another is masked
 * whole.
 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  const needles = [...new Set(secrets)].filter((secret) => secret.length >= 4);
  needles.sort((left, right) => right.length - left.length);
  let out = text;
  for (const needle of needles) out = out.split(needle).join("<redacted>");
  return out;
}

function failUsage(message: string): never {
  throw new UsageError(message);
}

export function assertSemver(version: string): string {
  if (!SEMVER.test(version)) throw new UsageError("--version must be a semver");
  return version;
}

export function parseAdminUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError("--url must be an absolute http(s) URL without credentials");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UsageError("--url must be an absolute http(s) URL without credentials");
  }
  if (url.username !== "" || url.password !== "") {
    throw new UsageError("--url must be an absolute http(s) URL without credentials");
  }
  return url;
}

export function parseInstallArgs(argv: readonly string[]): InstallArgs {
  const options: {
    apiKeyFile?: string;
    artifactDir?: string;
    env?: EdgerEnvName;
    envFile?: string;
    url?: string;
    version?: string;
  } = {};
  let build = true;
  let noPromote = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--") continue;
    if (arg === "--no-build") {
      build = false;
      continue;
    }
    if (arg === "--no-promote") {
      noPromote = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    let value = eq === -1 ? undefined : arg.slice(eq + 1);
    const valued =
      flag === "--url" ||
      flag === "--env" ||
      flag === "--env-file" ||
      flag === "--api-key-file" ||
      flag === "--version" ||
      flag === "--artifact-dir";
    if (!valued) failUsage(`unknown argument: ${arg}`);
    if (value === undefined) {
      index += 1;
      value = argv[index];
    }
    if (value === undefined || value.startsWith("--")) {
      failUsage(`${flag} requires a value`);
    }
    if (flag === "--url") {
      parseAdminUrl(value);
      options.url = value;
    } else if (flag === "--env") {
      if (value !== "staging" && value !== "production") {
        failUsage("--env must be staging or production");
      }
      options.env = value;
    } else if (flag === "--env-file") {
      options.envFile = value;
    } else if (flag === "--api-key-file") {
      options.apiKeyFile = value;
    } else if (flag === "--artifact-dir") {
      // A given directory is used as-is, never built: a missing
      // server/index.js is a usage error, like the other bad arguments.
      if (!existsSync(join(value, "server", "index.js"))) {
        failUsage(`--artifact-dir ${value} has no server/index.js`);
      }
      options.artifactDir = value;
      build = false;
    } else {
      options.version = assertSemver(value);
    }
  }
  if (!options.url) failUsage("--url is required");
  if (!options.env) failUsage("--env is required");
  if (!options.envFile) failUsage("--env-file is required");
  const args: InstallArgs = {
    build,
    env: options.env,
    envFile: options.envFile,
    noPromote,
    url: options.url,
  };
  if (options.apiKeyFile !== undefined) args.apiKeyFile = options.apiKeyFile;
  if (options.artifactDir !== undefined) args.artifactDir = options.artifactDir;
  if (options.version !== undefined) args.version = options.version;
  return args;
}

/**
 * `0600` or stricter: every granted bit must be one of owner read/write.
 * The path, never the content, goes into the error.
 */
function assertPrivateMode(path: string): void {
  let mode: number;
  try {
    mode = statSync(path).mode & 0o7777;
  } catch {
    throw new Error(`cannot read ${path}`);
  }
  if ((mode | 0o600) !== 0o600) {
    throw new Error(`${path} must be mode 0600`);
  }
}

export function readApiKey(
  file: string | undefined,
  env: Record<string, string | undefined>,
): string {
  if (file !== undefined) {
    assertPrivateMode(file);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      throw new Error(`cannot read ${file}`);
    }
    const key = text.trim();
    if (key === "") throw new Error(`${file} is empty`);
    return key;
  }
  const fromEnv = typeof env["EDGER_API_KEY"] === "string" ? env["EDGER_API_KEY"].trim() : "";
  if (fromEnv === "") {
    throw new Error("api key is required: --api-key-file or EDGER_API_KEY");
  }
  return fromEnv;
}

/**
 * `KEY=VALUE` lines; `#` lines and blank lines are ignored; the value runs
 * to the end of the line, without special quoting. A later line with the
 * same key overrides the earlier one. A malformed line is reported by its
 * number only: the line itself may carry a secret.
 */
export function parseEnvFile(text: string): Map<string, string> {
  const values = new Map<string, string>();
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) throw new Error(`invalid line in env file: line ${index + 1}`);
    values.set(line.slice(0, eq), line.slice(eq + 1));
  }
  return values;
}

export function loadWranglerEnv(rootDir: string, envName: EdgerEnvName): WranglerEnv {
  const path = join(rootDir, "apps/server/wrangler.jsonc");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`cannot read ${path}`);
  }
  const config = Bun.JSONC.parse(text) as {
    env?: Record<string, { secrets?: { required?: string[] }; vars?: Record<string, unknown> }>;
  };
  const node = config.env?.[envName];
  if (!node) throw new Error(`wrangler.jsonc has no env ${envName}`);
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(node.vars ?? {})) {
    if (typeof value !== "string") {
      throw new Error(`wrangler.jsonc env ${envName} var ${key} is not a string`);
    }
    vars[key] = value;
  }
  return { required: [...(node.secrets?.required ?? [])], vars };
}

function runBuild(serverDir: string): void {
  const built = spawnSync(process.execPath, ["run", "build"], {
    cwd: serverDir,
    stdio: "inherit",
  });
  if (built.error) {
    throw new Error(`bun run build failed: ${built.error.message}`);
  }
  if (built.status !== 0) throw new Error("bun run build failed");
}

function readRootVersion(rootDir: string): string {
  const path = join(rootDir, "package.json");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`cannot read ${path}`);
  }
  const parsed: unknown = JSON.parse(text);
  const version = (parsed as { version?: unknown }).version;
  if (typeof version !== "string" || version === "") {
    throw new Error("root package.json has no version");
  }
  return version;
}

export function adminEndpoint(base: string, path: string): string {
  const url = parseAdminUrl(base);
  const prefix = url.pathname.replace(/\/+$/, "");
  url.pathname = `${prefix}${path}`;
  url.search = "";
  url.hash = "";
  return url.href;
}

function readJsonString(body: string, key: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return undefined;
    }
    const value = (parsed as Record<string, unknown>)[key];
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** A machine error code: uppercase letters, digits and underscores, 2–64. */
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/**
 * The whole response body may echo the manifest, secrets included, so only
 * the status and the `code` field of a JSON body are reported. The `error`
 * field is never printed; a `code` that does not look like a machine code
 * is dropped and the message is just the status.
 */
function httpFailure(step: string, status: number, body: string): Error {
  const code = readJsonString(body, "code");
  const label = code !== undefined && ERROR_CODE.test(code) ? `${status} ${code}` : `${status}`;
  return new Error(`${step} failed: ${label}`);
}

interface HttpResult {
  body: string;
  status: number;
}

async function postZip(
  url: string,
  apiKey: string,
  zipPath: string,
  fetchImpl: typeof fetch,
): Promise<HttpResult> {
  const response = await fetchImpl(url, {
    body: new Uint8Array(readFileSync(zipPath)),
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/zip",
    },
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(120_000),
  });
  return { body: await response.text(), status: response.status };
}

async function postPromote(
  url: string,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<HttpResult> {
  const response = await fetchImpl(url, {
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/zip",
    },
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  });
  return { body: await response.text(), status: response.status };
}

/**
 * Remove the temporary install package when the operator hits Ctrl-C
 * (SIGINT, exit 130) or the process is terminated (SIGTERM, exit 143).
 * The normal `finally` never runs on a signal, so the handler removes the
 * directory itself. Registered only while the package exists; the caller
 * removes the listeners in its `finally`.
 */
function watchTempForSignals(parent: string): () => void {
  const cleanup = () => {
    try {
      rmSync(parent, { recursive: true, force: true });
    } catch {
      // Best effort on the signal path; the process is exiting.
    }
  };
  const onSigint = () => {
    cleanup();
    process.exit(130);
  };
  const onSigterm = () => {
    cleanup();
    process.exit(143);
  };
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  return () => {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  };
}

/**
 * Runs the install. Returns the exit code (0 ok, 1 failure, 2 usage error)
 * instead of exiting, so the tests drive it; every line the operator sees
 * goes through `log`.
 */
export async function runEdgerInstall(
  argv: readonly string[],
  options: RunOptions = {},
): Promise<number> {
  const baseLog = options.log ?? console.log;
  // Every line the operator sees is redacted against the secrets known so
  // far: the api key, then every non-empty env-file value. Errors raised
  // before a secret is read still pass through with the current list.
  let secrets: string[] = [];
  const log = (line: string): void => baseLog(redactSecrets(line, secrets));
  const fetchImpl = options.fetch ?? fetch;
  const rootDir = options.rootDir ?? defaultRoot;

  let args: InstallArgs;
  try {
    args = parseInstallArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      log(errorMessage(error));
      log(USAGE);
      return 2;
    }
    log(errorMessage(error));
    return 1;
  }

  const artifactDir = args.artifactDir ?? options.artifactDir;
  const serverDir = artifactDir !== undefined ? join(artifactDir, "server") : join(rootDir, "apps/server/dist/server");
  const clientDir = artifactDir !== undefined ? join(artifactDir, "client") : join(rootDir, "apps/server/dist/client");
  const migrationsDir = artifactDir !== undefined ? join(artifactDir, "migrations") : join(rootDir, "apps/server/migrations");

  const worker = WORKERS[args.env];
  try {
    if (args.env === "production") {
      const releaseProblems =
        options.releaseProblems ??
        (await import(`file://${join(rootDir, "scripts/release-check.mjs")}`)).releaseProblems;
      const { problems } = releaseProblems({ requireTag: true });
      if (problems.length > 0) {
        log("edger:install: production release check failed:");
        for (const problem of problems) log(`  - ${problem}`);
        return 1;
      }
    }

    const apiKey = readApiKey(args.apiKeyFile, process.env);
    secrets = [apiKey];

    const envFileText = (() => {
      assertPrivateMode(args.envFile);
      try {
        return readFileSync(args.envFile, "utf8");
      } catch {
        throw new Error(`cannot read ${args.envFile}`);
      }
    })();
    const envFileEntries = parseEnvFile(envFileText);
    secrets = [
      apiKey,
      ...[...envFileEntries]
        .filter(([key, value]) => value !== "" && !NON_SECRET_ENV_KEYS.has(key))
        .map(([, value]) => value),
    ];
    const wrangler = loadWranglerEnv(rootDir, args.env);
    const vars = assembleWorkersVars(args.env, wrangler.vars, envFileEntries);
    if (args.env === "production") assertProductionRequiredVars(vars);
    const version = args.version ?? readRootVersion(rootDir);

    if (args.build) runBuild(join(rootDir, "apps/server"));
    if (!existsSync(join(serverDir, "index.js"))) {
      throw new Error("dist/server/index.js is missing; run bun run build");
    }
    if (!existsSync(clientDir)) {
      throw new Error("dist/client is missing; run bun run build");
    }
    if (!existsSync(migrationsDir)) {
      throw new Error("migrations directory is missing");
    }

    let pkg: InstallPackage | undefined;
    let stopWatching: (() => void) | undefined;
    try {
      const { compatibilityDate, compatibilityFlags } = readCompatibility(serverDir);
      const created = createWorkersPackage({
        env: args.env,
        version,
        serverDir,
        clientDir,
        migrationsDir,
        vars,
        compatibilityDate,
        compatibilityFlags,
        tempParent: options.tempParent,
      });
      pkg = {
        manifestPath: created.manifestPath,
        name: created.name,
        parent: created.parent,
        version: created.version,
        zipPath: created.zipPath,
      };
      stopWatching = watchTempForSignals(pkg.parent);
      const inspected = await postZip(
        adminEndpoint(args.url, "/api/admin/workers/inspect"),
        apiKey,
        pkg.zipPath,
        fetchImpl,
      );
      if (inspected.status !== 200) {
        throw httpFailure("inspect", inspected.status, inspected.body);
      }
      const installUrl = new URL(adminEndpoint(args.url, "/api/admin/workers/install"));
      installUrl.searchParams.set("staged", "true");
      const installed = await postZip(installUrl.href, apiKey, pkg.zipPath, fetchImpl);
      if (installed.status < 200 || installed.status >= 300) {
        throw httpFailure("install", installed.status, installed.body);
      }
      log(`installed ${worker.name}@${version} (staged)`);
      if (args.noPromote) {
        // The worker declares `hosts`, so its name route answers 404 since
        // EdgeR EDG-27; a staged version is reached through the
        // control-plane invoke, an internal request.
        const invokeUrl = adminEndpoint(
          args.url,
          `/api/admin/workers/${encodeURIComponent(worker.name)}/invoke/`,
        );
        log(
          `not promoted (--no-promote): test it at ${invokeUrl}<path> with headers x-edger-worker-version: ${version} and x-edger-control-authorization: Bearer <key with workers:invoke>`,
        );
        return 0;
      }
      const promoteUrl = new URL(
        adminEndpoint(args.url, `/api/admin/workers/${encodeURIComponent(worker.name)}/promote`),
      );
      promoteUrl.searchParams.set("version", version);
      const promoted = await postPromote(promoteUrl.href, apiKey, fetchImpl);
      if (promoted.status < 200 || promoted.status >= 300) {
        throw httpFailure("promote", promoted.status, promoted.body);
      }
      log(`promoted ${worker.name}@${version}`);
      return 0;
    } finally {
      stopWatching?.();
      if (pkg) rmSync(pkg.parent, { recursive: true, force: true });
    }
  } catch (error) {
    log(errorMessage(error));
    return 1;
  }
}

function isDirectRun(): boolean {
  const meta = import.meta as ImportMeta & { main?: boolean };
  if (meta.main === true) return true;
  const invoked = process.argv[1];
  if (!invoked) return false;
  return fileURLToPath(import.meta.url) === invoked;
}

async function main(): Promise<void> {
  const code = await runEdgerInstall(process.argv.slice(2));
  if (code !== 0) process.exitCode = code;
}

if (isDirectRun()) void main();
