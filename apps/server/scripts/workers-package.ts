/**
 * The Workers package installed on EdgeR: a generated `manifest.yaml` and
 * `wrangler.json`, the `bun run build` output (`server/` and `client/`)
 * and the SQL migrations, zipped under the 64 MiB install cap.
 *
 * Secrets never enter the package: they travel only as names in
 * `secrets.required`, their values already live in the installation
 * vault. Variables are a closed list: the `wrangler.jsonc` vars of the
 * environment plus, for production, the non-secret variables read from
 * the OpenBao groups. Anything else with a value is refused, naming only
 * the variable.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

declare const Bun: {
  YAML: { parse: (text: string) => unknown; stringify: (value: unknown) => string };
};

export type WorkersEnvName = "production" | "staging";

export const ZIP_CAP = 64 * 1024 * 1024;

export const CRON_SCHEDULES = ["0 3 * * *", "*/5 * * * *"] as const;

/** Secrets whose values already live in the installation vault, per env. */
export const WORKERS_SECRET_NAMES: Record<WorkersEnvName, readonly string[]> = {
  production: [
    "AI_GATEWAY_API_KEY",
    "AUTH_PEPPER",
    "CLOUDFLARE_EMAIL_API_TOKEN",
    "CLOUDFLARE_ORIGIN_SECRET",
    "EXTENSION_ORIGIN",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
  ],
  staging: ["AUTH_PEPPER", "EXTENSION_ORIGIN", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
};

/**
 * Non-secret, non-wrangler variables that may enter `vars` from the
 * OpenBao groups (production only). Staging takes `vars` only from
 * `wrangler.jsonc`.
 */
/**
 * Names that are secrets for `vars` purposes but stay out of
 * `secrets.required`: they live in the EdgeR vault, so a value in an
 * env file is refused as a secret, naming only the variable.
 */
export const PRODUCTION_SECRET_NAMES: ReadonlySet<string> = new Set([
  ...WORKERS_SECRET_NAMES.production,
  "ADMIN_API_KEY",
  "AI_API_KEY",
]);

export const PRODUCTION_EXTRA_VAR_NAMES: ReadonlySet<string> = new Set([
  "AI_BASE_URL",
  "AI_EMBEDDING_MODEL",
  "AI_GATEWAY_ZERO_DATA_RETENTION",
  "AI_MODEL",
  "AI_TEXT_CHAIN",
  "AI_TRANSCRIPTION_CHAIN",
  "AI_TRANSCRIPTION_MODEL",
  "ASSISTANT_CHAIN",
  "ASSISTANT_ENABLED",
  "CLOUDFLARE_ACCOUNT_ID",
  "COMPLIMENTARY_PRO_USER_IDS",
  "FILING_SIMILARITY_MARGIN",
  "FILING_SIMILARITY_MIN",
  "OPS_ALERT_EMAIL",
  "PINAR_ASSISTANT_CODE_MODE",
  "PINAR_MCP_CODE_MODE",
  "S3_BUCKET",
  "S3_ENDPOINT",
  "S3_REGION",
]);

const CONTROL = /[\u0000-\u001F\u007F]/;

export interface WorkersEnvSpec {
  name: string;
  databaseId: string;
  hosts: readonly string[];
  r2Bucket?: string;
}

/**
 * Identity per environment: name, D1 id, hosts and the R2 bucket.
 * The `databaseId` is the EdgeR data-folder name (the worker name), not
 * a Cloudflare D1 id: the `database_id` values in `wrangler.jsonc` are
 * Cloudflare ids, and using one here makes EdgeR open an empty database.
 */
export const WORKERS_ENV: Record<WorkersEnvName, WorkersEnvSpec> = {
  production: {
    name: "pinar",
    databaseId: "pinar",
    hosts: ["pinar.dev", "www.pinar.dev"],
  },
  staging: {
    name: "pinar-stg",
    databaseId: "pinar-stg",
    hosts: ["stg.pinar.dev"],
    r2Bucket: "pinar-stg",
  },
};

export function secretNamesFor(env: WorkersEnvName): readonly string[] {
  return WORKERS_SECRET_NAMES[env];
}

/**
 * Assembles `vars`: the `wrangler.jsonc` vars of the environment, plus
 * the closed extra list (production only). The env file must declare
 * `DEPLOYMENT_ENV` equal to the environment; a secret name carrying a
 * value, a wrangler var repeated, or an unknown name with a value is
 * refused naming only the variable. Empty values stay out.
 */
export function assembleWorkersVars(
  env: WorkersEnvName,
  wranglerVars: Record<string, string>,
  extra: ReadonlyMap<string, string>,
): Record<string, string> {
  const declared = extra.get("DEPLOYMENT_ENV");
  if (declared === undefined) throw new Error(`env file must declare DEPLOYMENT_ENV=${env}`);
  if (declared !== env) throw new Error("DEPLOYMENT_ENV in env file does not match --env");
  const secrets = env === "production" ? PRODUCTION_SECRET_NAMES : new Set(WORKERS_SECRET_NAMES.staging);
  const result: Record<string, string> = { ...wranglerVars };
  for (const [key, value] of extra) {
    if (key === "DEPLOYMENT_ENV") continue;
    if (value === "") continue;
    if (CONTROL.test(value)) throw new Error(`${key} has an invalid value`);
    if (secrets.has(key)) throw new Error(`secret ${key} must not carry a value in the env file`);
    if (wranglerVars[key] !== undefined) {
      throw new Error(`${key} comes from wrangler.jsonc vars; remove it from the env file`);
    }
    if (env !== "production" || !PRODUCTION_EXTRA_VAR_NAMES.has(key)) {
      throw new Error(`unknown key in env file: ${key}`);
    }
    result[key] = value;
  }
  result.DEPLOYMENT_ENV = env;
  return result;
}

/** Production vars the worker cannot run without; checked before any build. */
export const PRODUCTION_REQUIRED_VARS: readonly string[] = [
  "S3_BUCKET",
  "S3_ENDPOINT",
  "S3_REGION",
  "CLOUDFLARE_ACCOUNT_ID",
];

export function assertProductionRequiredVars(vars: Record<string, string>): void {
  for (const name of PRODUCTION_REQUIRED_VARS) {
    if (vars[name] === undefined || vars[name] === "") {
      throw new Error(`missing required var: ${name}`);
    }
  }
}

export interface WorkersWranglerOptions {
  env: WorkersEnvName;
  vars: Record<string, string>;
  compatibilityDate: string;
  compatibilityFlags: readonly string[];
}

/** The package `wrangler.json`: only the fields the EdgeR workerd run needs. */
export function workersWranglerJson(options: WorkersWranglerOptions): Record<string, unknown> {
  const spec = WORKERS_ENV[options.env];
  const config: Record<string, unknown> = {
    name: spec.name,
    main: "server/index.js",
    no_bundle: true,
    compatibility_date: options.compatibilityDate,
    compatibility_flags: [...options.compatibilityFlags],
    assets: { directory: "client" },
    vars: { ...options.vars },
    secrets: { required: [...WORKERS_SECRET_NAMES[options.env]] },
    triggers: { crons: [...CRON_SCHEDULES] },
    d1_databases: [{ binding: "DB", database_id: spec.databaseId, migrations_dir: "migrations" }],
  };
  if (spec.r2Bucket !== undefined) {
    config.r2_buckets = [{ binding: "PINAR_BUCKET", bucket_name: spec.r2Bucket }];
  }
  return config;
}

export function workersWranglerJsonText(options: WorkersWranglerOptions): string {
  return `${JSON.stringify(workersWranglerJson(options), null, 2)}\n`;
}

export interface WorkersManifestOptions {
  env: WorkersEnvName;
  version: string;
  vars: Record<string, string>;
}

function s3HostPort(endpoint: string | undefined): string | undefined {
  if (endpoint === undefined || endpoint.trim() === "") return undefined;
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error("invalid S3_ENDPOINT");
  }
  if (parsed.protocol !== "https:" || parsed.hostname === "") throw new Error("invalid S3_ENDPOINT");
  return `${parsed.hostname}:${parsed.port !== "" ? parsed.port : "443"}`;
}

/** The package `manifest.yaml`: identity, hosts and egress only. */
export function workersManifest(options: WorkersManifestOptions): Record<string, unknown> {
  const spec = WORKERS_ENV[options.env];
  const allowNet: string[] =
    options.env === "production"
      ? [
          ...(s3HostPort(options.vars["S3_ENDPOINT"]) !== undefined
            ? [s3HostPort(options.vars["S3_ENDPOINT"])!]
            : []),
          "api.cloudflare.com:443",
          "api.stripe.com:443",
          "ai-gateway.vercel.sh:443",
        ]
      : ["api.stripe.com:443"];
  return {
    name: spec.name,
    version: options.version,
    hosts: [...spec.hosts],
    allowNet: [...new Set(allowNet)],
    memoryMb: 500,
    maxBodySize: "16mb",
    timeout: "60s",
    streamTimeout: "120s",
  };
}

export function workersManifestYaml(options: WorkersManifestOptions): string {
  return Bun.YAML.stringify(workersManifest(options));
}

/** Reads compatibility_date / compatibility_flags from `dist/server/wrangler.json`. */
export function readCompatibility(serverDir: string): {
  compatibilityDate: string;
  compatibilityFlags: string[];
} {
  const path = join(serverDir, "wrangler.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("dist/server/wrangler.json is missing or invalid");
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.compatibility_date !== "string" || record.compatibility_date === "") {
    throw new Error("dist/server/wrangler.json has no compatibility_date");
  }
  if (
    !Array.isArray(record.compatibility_flags) ||
    record.compatibility_flags.some((flag) => typeof flag !== "string")
  ) {
    throw new Error("dist/server/wrangler.json has no compatibility_flags");
  }
  return {
    compatibilityDate: record.compatibility_date,
    compatibilityFlags: [...(record.compatibility_flags as string[])],
  };
}

function assertMode(path: string, expected: number): void {
  const mode = statSync(path).mode & 0o777;
  if (mode !== expected) {
    throw new Error(`temporary directory mode is ${mode.toString(8)}, expected ${expected.toString(8)}`);
  }
}

function writePrivateFile(path: string, contents: string): void {
  rmSync(path, { force: true });
  writeFileSync(path, contents, { mode: 0o600, flag: "wx" });
  chmodSync(path, 0o600);
  assertMode(path, 0o600);
}

function copyDirectory(source: string, target: string, skipTopLevel: (name: string) => boolean): void {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (relative(source, join(source, entry.name)) === entry.name && skipTopLevel(entry.name)) continue;
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) copyDirectory(from, to, () => false);
    else if (entry.isFile()) cpSync(from, to);
  }
}

export interface CreateWorkersPackageOptions {
  env: WorkersEnvName;
  version: string;
  serverDir: string;
  clientDir: string;
  migrationsDir: string;
  vars: Record<string, string>;
  compatibilityDate: string;
  compatibilityFlags: readonly string[];
  tempParent?: string;
}

export interface WorkersPackage {
  manifestPath: string;
  name: string;
  parent: string;
  version: string;
  wranglerPath: string;
  zipPath: string;
}

export function createWorkersPackage(options: CreateWorkersPackageOptions): WorkersPackage {
  const previousUmask = process.umask(0o077);
  let parent = "";
  try {
    parent = mkdtempSync(join(options.tempParent ?? tmpdir(), "pinar-edger-install-"));
  } finally {
    process.umask(previousUmask);
  }
  try {
    chmodSync(parent, 0o700);
    assertMode(parent, 0o700);
    const workerDir = join(parent, "worker");
    mkdirSync(workerDir, { recursive: true });
    // server/ from dist/server, without the build wrangler.json or .vite/.
    copyDirectory(options.serverDir, join(workerDir, "server"), (name) => name === "wrangler.json" || name === ".vite");
    copyDirectory(options.clientDir, join(workerDir, "client"), () => false);
    const migrationsTarget = join(workerDir, "migrations");
    mkdirSync(migrationsTarget, { recursive: true });
    for (const entry of readdirSync(options.migrationsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".sql")) {
        cpSync(join(options.migrationsDir, entry.name), join(migrationsTarget, entry.name));
      }
    }
    const spec = WORKERS_ENV[options.env];
    const manifestPath = join(workerDir, "manifest.yaml");
    writePrivateFile(
      manifestPath,
      workersManifestYaml({ env: options.env, version: options.version, vars: options.vars }),
    );
    const wranglerPath = join(workerDir, "wrangler.json");
    writePrivateFile(
      wranglerPath,
      workersWranglerJsonText({
        env: options.env,
        vars: options.vars,
        compatibilityDate: options.compatibilityDate,
        compatibilityFlags: options.compatibilityFlags,
      }),
    );
    const zipPath = join(parent, "pinar-edger.zip");
    const zip = spawnSync("zip", ["-r", "-X", zipPath, ".", "-x", "*.DS_Store"], {
      cwd: workerDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    if (zip.error) throw new Error(`zip failed: ${zip.error.message}`);
    if (zip.status !== 0) throw new Error(`zip failed: ${zip.stderr.trim()}`);
    const size = statSync(zipPath).size;
    if (size >= ZIP_CAP) throw new Error(`zip is ${size} bytes; cap is ${ZIP_CAP}`);
    return { manifestPath, name: spec.name, parent, version: options.version, wranglerPath, zipPath };
  } catch (error) {
    rmSync(parent, { recursive: true, force: true });
    throw error;
  }
}
