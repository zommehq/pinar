/**
 * Offline tests for apps/server/scripts/prd/operations.ts.
 *
 * Every effect is injected (session, runner, withFiles, fetch, release check,
 * libSQL client/migrate). No real SSH, WSL, OpenBao, EdgeR, database, server
 * port or package install happens here.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, test } from "node:test";
import {
  ENV_GROUPS,
  type HttpFetcher,
  type InstallFiles,
  type InstallSecrets,
  type MigrateLibsqlOptions,
  type MigrateLibsqlResult,
  type OperationDependencies,
  type PrdArgs,
  type ProcessResult,
  type ProcessSpec,
  type ProductionConfig,
  type ProductionSession,
  type VaultGroup,
} from "./contracts";
import type { Client, Config } from "@libsql/client";
import { checkReleaseCheckout, executeOperation, hardenedGitExecutor, wslReceiverShArgs } from "./operations";
import { validateInstallMaterial } from "./private-files";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const EDGER_URL = "https://edger.example";
const API_KEY = "edger-api-key-000";
const INVOKE_PREFIX = `${EDGER_URL}/api/admin/workers/pinar/invoke`;

const CONFIG: ProductionConfig = {
  nodeHost: "fixture@node.example",
  sqldNodeHost: "fixture@node.example",
  baoAddress: "https://bao.example",
  tokenFile: "/etc/fixture/openbao-token",
  baoPort: 18200,
  sqldPort: 18433,
  sqldNamespace: "edger",
  sqldService: "pinar-prd",
  sqldHost: "pinar-prd.localhost",
};

const MANIFEST = [
  "name: pinar",
  'version: "0.0.0"',
  "env:",
  '  DEPLOYMENT_ENV: ""',
  '  DATABASE_URL: ""',
  '  DATABASE_AUTH_TOKEN: ""',
  '  AUTH_PEPPER: ""',
  '  AI_MODEL: ""',
  '  S3_BUCKET: ""',
  '  OPS_ALERT_EMAIL: ""',
  '  WRANGLER_OWNED: ""',
  "secrets:",
  "  - BYOK_MASTER_KEY",
].join("\n");

const WRANGLER = JSON.stringify({
  env: {
    production: {
      secrets: { required: ["AUTH_PEPPER"] },
      vars: { DEPLOYMENT_ENV: "production", PRICING_YEARLY_USD_CENTS: "2900", WRANGLER_OWNED: "2900" },
    },
  },
});

/** The vault material the fixtures feed through the injected session. */
const GROUPS: Record<string, Record<string, unknown>> = {
  database: { DATABASE_URL: "libsql://fixture.db", DATABASE_AUTH_TOKEN: "db-token-000" },
  auth: { AUTH_PEPPER: "pepper-000" },
  app: { CLOUD_TRIAL_ENABLED: "true", NOT_IN_MANIFEST: "skip-me" },
  ai: { AI_MODEL: "model-x" },
  "ai-config": {},
  "ai-gateway": {},
  storage: { S3_BUCKET: "bucket-x" },
  email: {},
  billing: {},
  edger: { EDGER_API_KEY: API_KEY, EDGER_URL: EDGER_URL },
};

interface FetchRecord {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

interface World {
  order: string[];
  logs: string[];
  specs: ProcessSpec[];
  fetches: FetchRecord[];
  kvCalls: VaultGroup[];
  openSessionCalls: boolean[];
  releaseChecks: Array<{ checkout: string; version: string }>;
  withFilesCalls: Array<{ material: InstallSecrets; files: InstallFiles }>;
  clientConfigs: Config[];
  migrateCalls: Array<{ client: unknown; dir: string; options?: MigrateLibsqlOptions }>;
  clientClosed: boolean;
  closed: number;
}

function freshWorld(): World {
  return {
    order: [],
    logs: [],
    specs: [],
    fetches: [],
    kvCalls: [],
    openSessionCalls: [],
    releaseChecks: [],
    withFilesCalls: [],
    clientConfigs: [],
    migrateCalls: [],
    clientClosed: false,
    closed: 0,
  };
}

const temps: string[] = [];
function tmpArea(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fixtureCheckout(opts: { secrets?: string[] } = {}): string {
  const root = tmpArea("pinar-prd-checkout-");
  mkdirSync(join(root, "apps/server/edger"), { recursive: true });
  const manifest =
    opts.secrets === undefined
      ? MANIFEST
      : `${MANIFEST.split("secrets:").slice(0, 1).join("")}\n${opts.secrets.map((s) => `  - ${s}`).join("\n")}`;
  writeFileSync(join(root, "apps/server/edger/manifest.yaml"), manifest);
  writeFileSync(join(root, "apps/server/wrangler.jsonc"), WRANGLER);
  return root;
}

interface DepsOptions {
  platform?: NodeJS.Platform;
  groups?: Record<string, Record<string, unknown>>;
  runnerRun?: (spec: ProcessSpec) => ProcessResult | Promise<ProcessResult>;
  fetcher?: HttpFetcher;
  checkRelease?: (checkout: string, version: string) => Promise<string>;
  withSqld?: boolean;
  wslDistro?: string;
  createClient?: OperationDependencies["createClient"];
  migrate?: OperationDependencies["migrate"];
}

function makeDeps(world: World, opts: DepsOptions = {}): OperationDependencies {
  const groups = opts.groups ?? GROUPS;
  const files: InstallFiles = { envFile: "/private/fixture/env", apiKeyFile: "/private/fixture/key" };
  const session: ProductionSession = {
    config: opts.wslDistro !== undefined ? { ...CONFIG, wslDistro: opts.wslDistro } : CONFIG,
    kv: async (group: VaultGroup) => {
      world.kvCalls.push(group);
      return (groups[group] ?? {}) as Record<string, string>;
    },
    redact: (text) => text,
    close: async () => {
      world.closed += 1;
    },
  };
  if (opts.withSqld) session.sqld = { url: "http://pinar-prd.localhost:18433", fetcher: fetch };
  const deps: OperationDependencies = {
    openSession: async (sqld) => {
      world.order.push("session");
      world.openSessionCalls.push(sqld);
      return session;
    },
    runner: {
      run: async (spec) => {
        world.specs.push(spec);
        world.order.push("child");
        const run = opts.runnerRun ?? (() => ({ code: 0, stdout: "", stderr: "" }));
        return run(spec);
      },
      start: () => {
        throw new Error("runner.start is not used by operations");
      },
    },
    withFiles: async (material, use) => {
      world.order.push("files");
      world.withFilesCalls.push({ material, files });
      await use(files);
    },
    platform: opts.platform ?? "linux",
    log: (message) => world.logs.push(message),
    checkRelease:
      opts.checkRelease ??
      (async (checkout, version) => {
        world.order.push("release");
        world.releaseChecks.push({ checkout, version });
        return COMMIT;
      }),
  };
  if (opts.fetcher) deps.fetcher = opts.fetcher;
  if (opts.createClient) deps.createClient = opts.createClient;
  if (opts.migrate) deps.migrate = opts.migrate;
  return deps;
}

function makeFetcher(
  world: World,
  respond: (record: FetchRecord) => Response | Promise<Response>,
): HttpFetcher {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // Distinguish the union members before reading the URL: a string is its
    // own URL, a URL exposes href, a Request exposes url. No cast hides it.
    let url: string;
    if (typeof input === "string") url = input;
    else if (input instanceof URL) url = input.href;
    else url = input.url;
    const headers: Record<string, string> = {};
    if (init?.headers) {
      for (const [key, value] of new Headers(init.headers as HeadersInit).entries()) {
        headers[key.toLowerCase()] = value;
      }
    }
    const record: FetchRecord = { url, method: init?.method ?? "GET", headers, body: init?.body };
    world.fetches.push(record);
    return respond(record);
  };
}

function installArgs(extra: Partial<PrdArgs> = {}): PrdArgs {
  return {
    command: "install",
    version: "1.2.3",
    checkout: "/fixture/checkout",
    dryRun: false,
    noBuild: false,
    cronGuard: false,
    ...extra,
  };
}

function smokeArgs(extra: Partial<PrdArgs> = {}): PrdArgs {
  return { command: "smoke", version: "1.2.3", dryRun: false, noBuild: false, cronGuard: false, ...extra };
}

function healthBody(version: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    service: "pinar",
    ok: true,
    version,
    hasDb: true,
    hasBucket: true,
    hasEmail: true,
    hasAi: true,
    hasStripe: true,
    hasStripeWebhook: true,
    hasAuthPepper: true,
    hasExtensionOrigin: true,
    hasAssistant: true,
    ...overrides,
  });
}

/**
 * A full, well-formed PublicPricing body (the live wire shape of
 * GET /api/pricing): every price slot with integer cents, discountPercent
 * null. Defaults to the BR/BRL regional variant; overrides replace
 * top-level fields. No function under test is mocked: the production code
 * validates this body with the real isPublicPricing.
 */
function publicPricingBody(overrides: Record<string, unknown> = {}): string {
  const base = {
    country: "BR",
    currency: "BRL",
    discountPercent: null,
    prices: {
      aiCredits500: { amount: 4990, originalAmount: null },
      free: { amount: 0, originalAmount: null },
      storage1Gb12M: { amount: 990, originalAmount: null },
      storage5Gb12M: { amount: 3990, originalAmount: null },
      year: { amount: 29000, originalAmount: null },
    },
    regional: true,
    trialEnabled: true,
  };
  return JSON.stringify({ ...base, ...overrides });
}

/**
 * Routes fake EdgeR invoke responses; overrides win over the defaults.
 * The /api/pricing route models the current ingress: it answers with the
 * caller's real egress geography (BR/BRL) regardless of any spoofed
 * cf-ipcountry header — request.cf.country wins over a caller header, so
 * the header cannot select the price.
 */
function smokeFetcher(
  world: World,
  overrides: Record<string, { status: number; body: string }> = {},
): HttpFetcher {
  const routes: Record<string, { status: number; body: string }> = {
    "/api/health": { status: 200, body: healthBody("1.2.3") },
    "/pricing": { status: 200, body: "<html><title>Pricing</title></html>" },
    "/api/pricing": { status: 200, body: publicPricingBody() },
    "/releases/v1.2.3": { status: 200, body: "<html><title>Release 1.2.3</title></html>" },
    "/api/agent-keys": { status: 401, body: "" },
    "/_internal/cron/daily": { status: 403, body: "" },
  };
  return makeFetcher(world, (record) => {
    const key = record.url.slice(INVOKE_PREFIX.length);
    const route = overrides[key] ?? routes[key] ?? { status: 404, body: "no such route" };
    return new Response(route.body, { status: route.status });
  });
}

describe("dry-run", () => {
  test("install dry-run: zero session/runner/fetch/file/release effects, controlled plan, exit 0", async () => {
    const world = freshWorld();
    const deps = makeDeps(world);
    const code = await executeOperation(installArgs({ dryRun: true }), deps);
    assert.equal(code, 0);
    assert.deepEqual(world.openSessionCalls, []);
    assert.deepEqual(world.specs, []);
    assert.deepEqual(world.fetches, []);
    assert.deepEqual(world.kvCalls, []);
    assert.deepEqual(world.withFilesCalls, []);
    assert.deepEqual(world.releaseChecks, []);
    assert.ok(world.logs.some((line) => line.includes("dry-run") && line.includes("install")));
    assert.ok(world.logs.some((line) => line.includes("1.2.3")));
  });

  test("smoke, promote and migrate dry-runs: zero effects, exit 0", async () => {
    for (const args of [
      smokeArgs({ dryRun: true }),
      { command: "promote", version: "1.2.3", dryRun: true, noBuild: false, cronGuard: false } as PrdArgs,
      {
        command: "migrate",
        version: "1.2.3",
        checkout: "/fixture/checkout",
        dryRun: true,
        noBuild: false,
        cronGuard: false,
      } as PrdArgs,
    ]) {
      const world = freshWorld();
      const deps = makeDeps(world);
      const code = await executeOperation(args, deps);
      assert.equal(code, 0);
      assert.deepEqual(world.openSessionCalls, []);
      assert.equal(world.specs.length, 0);
      assert.equal(world.fetches.length, 0);
      assert.equal(world.kvCalls.length, 0);
    }
  });

  test("dry-run still validates arguments: install without a version exits 2 with no effects", async () => {
    const world = freshWorld();
    const deps = makeDeps(world);
    const code = await executeOperation(installArgs({ version: undefined, dryRun: true }), deps);
    assert.equal(code, 2);
    assert.deepEqual(world.openSessionCalls, []);
    assert.equal(world.specs.length, 0);
  });

  test("dry-run rejects a bad version before any effect", async () => {
    const world = freshWorld();
    const deps = makeDeps(world);
    const code = await executeOperation(smokeArgs({ version: "not-a-semver", dryRun: true }), deps);
    assert.equal(code, 2);
    assert.equal(world.fetches.length, 0);
  });
});

describe("install (POSIX)", () => {
  test("release gate before session; staged-only child with private files; session closed", async () => {
    const checkout = fixtureCheckout();
    const world = freshWorld();
    const deps = makeDeps(world, {
      runnerRun: () => ({ code: 0, stdout: "SENTINEL-CHILD-OUT", stderr: "SENTINEL-CHILD-ERR" }),
    });
    const code = await executeOperation(installArgs({ checkout }), deps);
    assert.equal(code, 0);
    assert.deepEqual(world.order, ["release", "session", "files", "child"]);
    assert.deepEqual(world.releaseChecks, [{ checkout, version: "1.2.3" }]);
    assert.deepEqual(world.openSessionCalls, [false]);
    assert.equal(world.closed, 1);
    const spec = world.specs[0];
    // The staged installer runs with the exact Bun runtime already in use
    // (process.execPath), never a PATH lookup: an operator whose bun is only
    // in $HOME/.bun/bin/bun must not hit ENOENT.
    assert.equal(spec.command, process.execPath, "exact Bun runtime, not a PATH name");
    assert.notEqual(spec.command, "bun", "no bare runtime name");
    assert.deepEqual(spec.args, [
      "scripts/edger-install.ts",
      "--url",
      EDGER_URL,
      "--env",
      "production",
      "--env-file",
      "/private/fixture/env",
      "--api-key-file",
      "/private/fixture/key",
      "--version",
      "1.2.3",
      "--no-promote",
    ]);
    assert.ok(!spec.args.includes("--no-build"));
    assert.equal(spec.cwd, posix.join(checkout, "apps/server"));
    assert.ok(spec.timeoutMs > 0);
    const { material } = world.withFilesCalls[0];
    assert.equal(material.env.DEPLOYMENT_ENV, "production");
    assert.equal(material.env.DATABASE_URL, "libsql://fixture.db");
    assert.equal(material.env.DATABASE_AUTH_TOKEN, "db-token-000");
    assert.equal(material.env.AUTH_PEPPER, "pepper-000");
    assert.equal(material.env.AI_MODEL, "model-x");
    assert.equal(material.env.S3_BUCKET, "bucket-x");
    assert.equal(material.env.CLOUD_TRIAL_ENABLED, undefined, "not declared in the manifest");
    assert.equal(material.env.NOT_IN_MANIFEST, undefined, "not declared in the manifest");
    assert.equal(material.env.PRICING_YEARLY_USD_CENTS, undefined, "wrangler vars win and are omitted");
    assert.equal(material.apiKey, API_KEY);
    assert.deepEqual(new Set(world.kvCalls), new Set<VaultGroup>([...ENV_GROUPS, "edger"]));
    const all = world.logs.join("\n");
    assert.ok(all.includes("1.2.3"));
    assert.ok(!all.includes("SENTINEL-CHILD"), "child stdout/stderr must never be logged");
    assert.ok(!all.includes(API_KEY));
    assert.ok(!all.includes("db-token-000"));
    assert.ok(!all.includes("pepper-000"));
  });

  test("--no-build adds the flag to the staged installer args only", async () => {
    const checkout = fixtureCheckout();
    const world = freshWorld();
    const deps = makeDeps(world);
    const code = await executeOperation(installArgs({ checkout, noBuild: true }), deps);
    assert.equal(code, 0);
    const spec = world.specs[0];
    assert.ok(spec.args.includes("--no-build"));
    assert.deepEqual(spec.args.slice(0, 3), ["scripts/edger-install.ts", "--url", EDGER_URL]);
  });

  test("duplicate accepted name across groups is rejected before files or child", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    groups.auth = { AUTH_PEPPER: "pepper-000", DATABASE_URL: "libsql://other" };
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 1);
    assert.ok(world.logs.join(" ").includes("DATABASE_URL"));
    assert.equal(world.specs.length, 0);
    assert.equal(world.withFilesCalls.length, 0);
    assert.equal(world.closed, 1);
  });

  test("a vault-only manifest name in a group is rejected", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    groups.app = { BYOK_MASTER_KEY: "byok-secret-value" };
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 1);
    assert.ok(world.logs.join(" ").includes("BYOK_MASTER_KEY"));
    assert.ok(!world.logs.join(" ").includes("byok-secret-value"));
    assert.equal(world.specs.length, 0);
    assert.equal(world.withFilesCalls.length, 0);
  });

  test("BYOK_MASTER_KEY is rejected even when the manifest does not declare it", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    groups.billing = { BYOK_MASTER_KEY: "byok-secret-value" };
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(
      installArgs({ checkout: fixtureCheckout({ secrets: [] }) }),
      deps,
    );
    assert.equal(code, 1);
    assert.ok(world.logs.join(" ").includes("BYOK_MASTER_KEY"));
    assert.equal(world.specs.length, 0);
  });

  test("newline and control characters in a vault value are rejected", async () => {
    for (const bad of ["model\nx", "model\rx", "model\x00x"]) {
      const world = freshWorld();
      const groups = structuredClone(GROUPS);
      groups.ai = { AI_MODEL: bad };
      const deps = makeDeps(world, { groups });
      const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
      assert.equal(code, 1);
      assert.equal(world.specs.length, 0);
      assert.ok(!world.logs.join("\n").includes(bad), "the offending value must not be echoed");
    }
  });

  test("non-string vault values are rejected", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    groups.ai = { AI_MODEL: 42 };
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 1);
    assert.equal(world.specs.length, 0);
  });

  test("non-string unused and wrangler-owned metadata is ignored before value checks", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    groups.app.NOT_IN_MANIFEST = 42; // unused metadata, non-string: ignored
    groups.billing.PRICING_YEARLY_USD_CENTS = { a: 1 }; // wrangler-owned, non-string: ignored
    groups.billing.WRANGLER_OWNED = ["list"]; // manifest-declared AND wrangler-owned: ignored
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.equal(world.withFilesCalls.length, 1);
    const env = world.withFilesCalls[0].material.env;
    assert.equal(env.WRANGLER_OWNED, undefined, "wrangler vars win and stay out of the file");
    assert.equal(env.NOT_IN_MANIFEST, undefined);
    assert.equal(env.DATABASE_URL, "libsql://fixture.db", "selected values still flow");
  });

  test("DEPLOYMENT_ENV from a group collides with the mandatory identity", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    groups.app = { DEPLOYMENT_ENV: "production" };
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 1);
    assert.equal(world.specs.length, 0);
  });

  test("empty optional env value (OPS_ALERT_EMAIL): the real private validator lets it reach the installer", async () => {
    const checkout = fixtureCheckout();
    const world = freshWorld();
    const synthetic: InstallFiles = { envFile: "/private/synthetic/env", apiKeyFile: "/private/synthetic/key" };
    const deps = makeDeps(world, { groups: { ...GROUPS, email: { OPS_ALERT_EMAIL: "" } } });
    // The injected withFiles runs the REAL pure validator (private-files)
    // and only then hands the synthetic paths to the callback: no secret
    // file is created (this host may be Windows), yet the exact private
    // validation the POSIX materialization runs is what gates the installer.
    deps.withFiles = async (material, use) => {
      world.order.push("files");
      validateInstallMaterial(material);
      world.withFilesCalls.push({ material, files: synthetic });
      await use(synthetic);
    };
    const code = await executeOperation(installArgs({ checkout }), deps);
    assert.equal(code, 0, "the empty optional value must not block a valid install");
    assert.equal(world.withFilesCalls[0]?.material.env.OPS_ALERT_EMAIL, "", "the empty optional survives to the installer");
    const args = world.specs[0]?.args ?? [];
    assert.equal(args[args.indexOf("--env-file") + 1], synthetic.envFile, "the synthetic path reaches the mock installer");
    // The API key stays non-empty and control-character free in the real validator.
    assert.throws(() => validateInstallMaterial({ env: {}, apiKey: "" }), /api key/);
    assert.throws(() => validateInstallMaterial({ env: {}, apiKey: "bad\u0000key" }), /control character/);
    assert.doesNotThrow(() => validateInstallMaterial({ env: { OPS_ALERT_EMAIL: "" }, apiKey: "k" }));
  });

  test("missing EDGER_API_KEY or EDGER_URL in the edger group is a controlled failure", async () => {
    for (const edger of [{ EDGER_URL: EDGER_URL }, { EDGER_API_KEY: API_KEY }, { EDGER_API_KEY: "", EDGER_URL: EDGER_URL }]) {
      const world = freshWorld();
      const groups = structuredClone(GROUPS);
      groups.edger = edger;
      const deps = makeDeps(world, { groups });
      const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
      assert.equal(code, 1);
      assert.equal(world.specs.length, 0);
      assert.equal(world.withFilesCalls.length, 0);
    }
  });

  test("failed child: sentinels in raw/JSON/URI forms never reach logs or argv", async () => {
    const S = 'S3CR3T"9x';
    const raw = S;
    const json = JSON.stringify({ secret: S });
    const uri = encodeURIComponent(S);
    const world = freshWorld();
    const deps = makeDeps(world, {
      runnerRun: () => ({ code: 1, stdout: `${raw} ${json} ${uri}`, stderr: `boom ${raw}` }),
    });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 1);
    const all = world.logs.join("\n");
    assert.ok(!all.includes(raw), `raw sentinel leaked: ${all}`);
    assert.ok(!all.includes(json), "JSON-escaped sentinel leaked");
    assert.ok(!all.includes(uri), "URI-escaped sentinel leaked");
    for (const spec of world.specs) {
      for (const arg of spec.args) {
        assert.ok(!arg.includes(raw), "argv carries the sentinel");
      }
    }
  });

  test("bad release gate before session: no session, no files, no child", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      checkRelease: async () => {
        throw new Error("HEAD is not on the release tag");
      },
    });
    const code = await executeOperation(installArgs({ checkout: "/fixture/checkout" }), deps);
    assert.equal(code, 1);
    assert.equal(world.openSessionCalls.length, 0);
    assert.equal(world.specs.length, 0);
    assert.ok(!world.logs.join(" ").includes("HEAD is not on"), "raw gate error must not be echoed");
  });
});

describe("install (Windows/WSL)", () => {
  const WSL = "/root/pinar-wsl-checkout";
  const RECV = fileURLToPath(new URL("./wsl-install.ts", import.meta.url));

  function wslDeps(world: World, opts: DepsOptions = {}) {
    return makeDeps(world, {
      platform: "win32",
      runnerRun: (spec) => {
        if (spec.args.includes("wslpath")) {
          return { code: 0, stdout: "/mnt/c/fake dir/wsl-install.ts\n", stderr: "" };
        }
        return { code: 0, stdout: "SENTINEL-WSL-OUT", stderr: "SENTINEL-WSL-ERR" };
      },
      ...opts,
    });
  }

  test("--wsl-checkout is required on Windows (exit 2, no effects)", async () => {
    const world = freshWorld();
    const deps = wslDeps(world);
    const code = await executeOperation(installArgs({ checkout: "C:/fixture/client-checkout" }), deps);
    assert.equal(code, 2);
    assert.equal(world.openSessionCalls.length, 0);
    assert.equal(world.specs.length, 0);
  });

  test("--wsl-checkout must be a non-control absolute POSIX path (exit 2, no effects)", async () => {
    for (const bad of ["relative/linux", "C:/linux-checkout", "/a\x01b"]) {
      const world = freshWorld();
      const deps = wslDeps(world);
      const code = await executeOperation(installArgs({ checkout: "C:/fixture/client-checkout", wslCheckout: bad }), deps);
      assert.equal(code, 2, JSON.stringify(bad));
      assert.equal(world.openSessionCalls.length, 0, JSON.stringify(bad));
      assert.equal(world.specs.length, 0, JSON.stringify(bad));
    }
  });

  test("native gate only on --checkout; payload carries the Linux checkout; space in the converted path", async () => {
    const client = fixtureCheckout();
    const world = freshWorld();
    const deps = wslDeps(world, {
      // The native release gate must never receive the WSL checkout —
      // specifically the one passed as --wsl-checkout. A generic POSIX
      // shape is legal here: on a Linux host the native fixture checkout is
      // also an absolute path, so only the exact WSL path trips this wire.
      checkRelease: async (checkout, version) => {
        if (checkout === WSL) throw new Error("the native gate must not receive the WSL checkout");
        world.order.push("release");
        world.releaseChecks.push({ checkout, version });
        return COMMIT;
      },
    });
    const code = await executeOperation(installArgs({ checkout: client, wslCheckout: WSL }), deps);
    assert.equal(code, 0);
    assert.deepEqual(world.releaseChecks, [{ checkout: client, version: "1.2.3" }]);
    assert.ok(world.order.indexOf("session") > world.order.lastIndexOf("release"));
    // wslpath conversion: the public receiver path goes to argv, nothing else
    const conv = world.specs[0];
    assert.equal(conv.command, "wsl.exe");
    assert.deepEqual(conv.args, ["--exec", "wslpath", "-a", "-u", RECV]);
    assert.ok(conv.stdin === undefined);
    // receiver launch: a constant sh program, the receiver path as argv, payload on stdin only
    const run = world.specs[1];
    assert.equal(run.command, "wsl.exe");
    assert.equal(run.args[0], "--exec");
    assert.equal(run.args[1], "sh");
    assert.equal(run.args[2], "-c");
    assert.ok(run.args[3].includes("exec"), "the constant program execs bun");
    assert.ok(run.args[3].includes("$@"), "the receiver path comes from $@, not interpolation");
    assert.equal(run.args[4], "pinar-prd-install", "a fixed argv0 keeps $@ non-empty");
    assert.equal(run.args[5], "/mnt/c/fake dir/wsl-install.ts");
    const payload = JSON.parse(run.stdin as string) as Record<string, unknown>;
    assert.equal(payload.version, "1.2.3");
    assert.equal(payload.checkout, WSL, "the Linux checkout goes only in the stdin payload");
    assert.equal(payload.expectedCommit, COMMIT);
    assert.equal(payload.edgerUrl, EDGER_URL);
    assert.equal(payload.noBuild, false);
    assert.equal(payload.apiKey, API_KEY);
    assert.equal((payload.env as Record<string, unknown>).DEPLOYMENT_ENV, "production");
    assert.equal((payload.env as Record<string, unknown>).DATABASE_URL, "libsql://fixture.db");
    const argv = [...conv.args, ...run.args];
    for (const arg of argv) {
      assert.ok(!arg.includes(API_KEY), "api key in WSL argv");
      assert.ok(!arg.includes("pepper-000"), "vault value in WSL argv");
    }
    assert.equal(world.withFilesCalls.length, 0, "no native private secret files on Windows");
    assert.ok(!world.logs.join(" ").includes("SENTINEL-WSL"));
    assert.equal(world.closed, 1);
  });

  test("session.config.wslDistro with spaces stays one native argv element on both wsl.exe invocations", async () => {
    const client = fixtureCheckout();
    const world = freshWorld();
    const deps = wslDeps(world, { wslDistro: "Ubuntu 24.04" });
    const code = await executeOperation(installArgs({ checkout: client, wslCheckout: WSL }), deps);
    assert.equal(code, 0);
    assert.equal(world.specs[0].args[0], "--distribution");
    assert.equal(world.specs[0].args[1], "Ubuntu 24.04");
    assert.equal(world.specs[1].args[0], "--distribution");
    assert.equal(world.specs[1].args[1], "Ubuntu 24.04");
  });

  test("an option-like or control-shaped wslDistro fails without running any child", async () => {
    for (const bad of ["-evil", "a\x00b"]) {
      const client = fixtureCheckout();
      const world = freshWorld();
      const deps = wslDeps(world, { wslDistro: bad });
      const code = await executeOperation(installArgs({ checkout: client, wslCheckout: WSL }), deps);
      assert.equal(code, 1, JSON.stringify(bad));
      assert.equal(world.specs.length, 0, JSON.stringify(bad));
      assert.equal(world.closed, 1, JSON.stringify(bad));
    }
  });

  test("wslpath output must be a single POSIX absolute path", async () => {
    const client = fixtureCheckout();
    for (const out of ["", "\n", "C:/x/wsl-install.ts\n", "/a\n/b\n", "/a\x01b\n"]) {
      const world = freshWorld();
      const deps = wslDeps(world, {
        runnerRun: (spec) =>
          spec.args.includes("wslpath") ? { code: 0, stdout: out, stderr: "" } : { code: 0, stdout: "", stderr: "" },
      });
      const code = await executeOperation(installArgs({ checkout: client, wslCheckout: WSL }), deps);
      assert.equal(code, 1, JSON.stringify(out));
      assert.equal(world.specs.length, 1, `the receiver must not be launched (${JSON.stringify(out)})`);
    }
  });

  test("non-zero wslpath exits before the receiver launch", async () => {
    const client = fixtureCheckout();
    const world = freshWorld();
    const deps = wslDeps(world, {
      runnerRun: (spec) =>
        spec.args.includes("wslpath")
          ? { code: 1, stdout: "", stderr: "wsl: error" }
          : { code: 0, stdout: "", stderr: "" },
    });
    const code = await executeOperation(installArgs({ checkout: client, wslCheckout: WSL }), deps);
    assert.equal(code, 1);
    assert.equal(world.specs.length, 1);
    assert.ok(!world.logs.join(" ").includes("wsl: error"));
  });
});

describe("WSL receiver launch (offline shell fixture)", () => {
  // Bounded offline fixture: the unchanged constant sh program is executed
  // through the existing local shell (Git Bash on Windows, /bin/sh on POSIX)
  // with a mock bin/bun that captures its argv and stdin into fixture files.
  // No real WSL, no real receiver, no production command.
  const SH = process.platform === "win32" ? "C:\\Program Files\\Git\\bin\\sh.exe" : "/bin/sh";

  test("constant program execs the mock bun with the receiver path first; payload only on stdin", async () => {
    assert.ok(existsSync(SH), `the local POSIX shell is required at ${SH}`);
    const area = tmpArea("pinar-prd-shell-");
    const bin = join(area, "bin");
    mkdirSync(bin, { recursive: true });
    const argsFile = join(area, "bun-args.txt");
    const stdinFile = join(area, "bun-stdin.txt");
    const mockBun = join(bin, process.platform === "win32" ? "bun.exe" : "bun");
    writeFileSync(
      mockBun,
      [
        "#!/bin/sh",
        ": > \"$BUN_ARGS\"",
        "for a in \"$@\"; do echo \"$a\" >> \"$BUN_ARGS\"; done",
        "if [ ! -t 0 ]; then",
        "while IFS= read -r line || [ -n \"$line\" ]; do echo \"$line\" >> \"$BUN_STDIN\"; done",
        "fi",
      ].join("\n"),
    );
    // On POSIX a writeFileSync mock is 0644 by default and `command -v`/`-x`
    // would refuse to exec it; make it executable like the fallback fixture.
    // On Windows sh.exe execs the .exe regardless of the exec bit.
    if (process.platform !== "win32") chmodSync(mockBun, 0o755);
    const receiverDir = join(area, "fake dir");
    mkdirSync(receiverDir, { recursive: true });
    const receiver = join(receiverDir, "wsl-install.ts");
    writeFileSync(receiver, "// receiver placeholder (mocked)\n");
    const payload = {
      version: "1.2.3",
      checkout: "/fixture/wsl-checkout",
      expectedCommit: COMMIT,
      edgerUrl: EDGER_URL,
      noBuild: false,
      env: { DEPLOYMENT_ENV: "production" },
      apiKey: "fixture-key-000",
    };
    const payloadText = JSON.stringify(payload);
    // MSYS (Git Bash) scans PATH in POSIX form on Windows.
    const msysPath = (winPath: string): string => {
      const m = winPath.replace(/\\/g, "/").match(/^([A-Za-z]):\/(.*)$/);
      return m ? `/${m[1].toLowerCase()}/${m[2]}` : winPath;
    };
    // sh.exe IS the "sh" the production spec passes to `wsl.exe --exec`; the
    // real path resolves it inside WSL. The unchanged constant program and
    // the argv0+receiver arguments are what is under test; the converted
    // receiver reflects the `wslpath` POSIX output the controller passes.
    const receiverPosix = msysPath(receiver);
    // Minimal environment: only the fixture bin on PATH and the capture targets.
    const result = spawnSync(SH, wslReceiverShArgs(receiverPosix).slice(1), {
      input: payloadText,
      env: {
        PATH: process.platform === "win32" ? msysPath(bin) : bin,
        BUN_ARGS: argsFile,
        BUN_STDIN: stdinFile,
      },
      timeout: 10_000,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `the constant program must exec the mock bun (stderr: ${result.stderr})`);
    const bunArgs = readFileSync(argsFile, "utf8").split("\n").filter((line) => line !== "");
    assert.equal(bunArgs.length, 1, "the receiver path is the only (first) bun argument");
    assert.equal(bunArgs[0], receiverPosix, "the receiver path, including its space, reaches bun");
    const bunStdin = readFileSync(stdinFile, "utf8");
    assert.equal(bunStdin, `${payloadText}\n`, "the synthetic payload arrives only via stdin");
    assert.ok(!bunArgs.join("\n").includes("fixture-key-000"), "payload data never rides argv");
  });

  test("fallback: PATH without bun; $HOME/.bun/bin/bun gets the receiver path and the stdin payload", async () => {
    assert.ok(existsSync(SH), `the local POSIX shell is required at ${SH}`);
    const area = tmpArea("pinar-prd-shell-fallback-");
    const emptyBin = join(area, "empty-bin");
    mkdirSync(emptyBin, { recursive: true });
    const home = join(area, "home");
    const homeBunDir = join(home, ".bun", "bin");
    mkdirSync(homeBunDir, { recursive: true });
    const argsFile = join(area, "bun-args.txt");
    const stdinFile = join(area, "bun-stdin.txt");
    // On Windows the fallback is the literal file `bun` (no .exe needed),
    // executed by sh exactly like the Linux branch; on POSIX it needs +x.
    const fallbackBun = join(homeBunDir, "bun");
    writeFileSync(
      fallbackBun,
      [
        "#!/bin/sh",
        ": > \"$BUN_ARGS\"",
        "for a in \"$@\"; do echo \"$a\" >> \"$BUN_ARGS\"; done",
        "if [ ! -t 0 ]; then",
        "while IFS= read -r line || [ -n \"$line\" ]; do echo \"$line\" >> \"$BUN_STDIN\"; done",
        "fi",
      ].join("\n"),
    );
    if (process.platform !== "win32") chmodSync(fallbackBun, 0o755);
    const receiverDir = join(area, "fake dir");
    mkdirSync(receiverDir, { recursive: true });
    const receiver = join(receiverDir, "wsl-install.ts");
    writeFileSync(receiver, "// receiver placeholder (mocked)\n");
    const payloadText = JSON.stringify({
      version: "1.2.3",
      checkout: "/fixture/wsl-checkout",
      expectedCommit: COMMIT,
      edgerUrl: EDGER_URL,
      noBuild: false,
      env: { DEPLOYMENT_ENV: "production" },
      apiKey: "fixture-key-000",
    });
    const msysPath = (winPath: string): string => {
      const m = winPath.replace(/\\/g, "/").match(/^([A-Za-z]):\/(.*)$/);
      return m ? `/${m[1].toLowerCase()}/${m[2]}` : winPath;
    };
    const toPosix = (p: string): string => (process.platform === "win32" ? msysPath(p) : p);
    const receiverPosix = toPosix(receiver);
    // Minimal environment: a PATH with no bun and a fixture HOME holding the
    // fallback — so the constant program's $HOME branch is what runs.
    const result = spawnSync(SH, wslReceiverShArgs(receiverPosix).slice(1), {
      input: payloadText,
      env: {
        PATH: toPosix(emptyBin),
        HOME: toPosix(home),
        BUN_ARGS: argsFile,
        BUN_STDIN: stdinFile,
      },
      timeout: 10_000,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `the constant program must exec $HOME/.bun/bin/bun (stderr: ${result.stderr})`);
    const bunArgs = readFileSync(argsFile, "utf8").split("\n").filter((line) => line !== "");
    assert.equal(bunArgs.length, 1, "the receiver path is the only (first) bun argument");
    assert.equal(bunArgs[0], receiverPosix, "the receiver path, including its space, reaches the fallback bun");
    const bunStdin = readFileSync(stdinFile, "utf8");
    assert.equal(bunStdin, `${payloadText}\n`, "the synthetic payload arrives only via stdin");
    assert.ok(!bunArgs.join("\n").includes("fixture-key-000"), "payload data never rides argv");
  });
});

describe("smoke", () => {
  test("default GET-only smoke asserts health, live pricing schema and consistency, release page and 401", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: smokeFetcher(world) });
    const code = await executeOperation(smokeArgs(), deps);
    assert.equal(code, 0);
    assert.equal(world.fetches.length, 5);
    assert.ok(world.fetches.every((f) => f.method === "GET"), "smoke is GET-only by default");
    assert.deepEqual(
      world.fetches.map((f) => f.url.slice(INVOKE_PREFIX.length)),
      ["/api/health", "/pricing", "/api/pricing", "/releases/v1.2.3", "/api/agent-keys"],
    );
    for (const f of world.fetches) {
      assert.equal(f.headers["x-edger-control-authorization"], `Bearer ${API_KEY}`);
      assert.equal(f.headers["x-edger-worker-version"], "1.2.3");
    }
    assert.ok(
      world.fetches.every((f) => f.headers["cf-ipcountry"] === undefined),
      "no cf-ipcountry spoof: the ingress resolves the caller's country itself",
    );
    assert.equal(world.closed, 1);
    assert.ok(!world.logs.join(" ").includes("<html>"));
  });

  test("active smoke (no version): no pinned header and no release page", async () => {
    const world = freshWorld();
    const overrides = { "/api/health": { status: 200, body: healthBody("9.9.9") } };
    const deps = makeDeps(world, { fetcher: smokeFetcher(world, overrides) });
    const code = await executeOperation(smokeArgs({ version: undefined }), deps);
    assert.equal(code, 0);
    assert.equal(world.fetches.length, 4);
    assert.ok(!world.fetches.some((f) => f.url.includes("/releases/")));
    for (const f of world.fetches) assert.equal(f.headers["x-edger-worker-version"], undefined);
  });

  test("prerelease and build versions have no required release page", async () => {
    for (const version of ["1.2.3-rc.1", "1.2.3+build.5"]) {
      const world = freshWorld();
      const overrides = { "/api/health": { status: 200, body: healthBody(version) } };
      const deps = makeDeps(world, { fetcher: smokeFetcher(world, overrides) });
      const code = await executeOperation(smokeArgs({ version }), deps);
      assert.equal(code, 0);
      assert.ok(!world.fetches.some((f) => f.url.includes("/releases/")));
    }
  });

  test("health contract violations fail the smoke", async () => {
    const cases: Record<string, string> = {
      "wrong service": healthBody("1.2.3", { service: "other" }),
      "ok false": healthBody("1.2.3", { ok: false }),
      "version mismatch": healthBody("9.9.9"),
      "sentinel invalid version": healthBody('S3CR3T"9x'),
      "sentinel semver mismatch": healthBody("1.2.3-S3CR3T9x"),
      "flag false": healthBody("1.2.3", { hasDb: false }),
      "non-JSON body": "not json",
    };
    for (const [label, body] of Object.entries(cases)) {
      const world = freshWorld();
      const deps = makeDeps(world, { fetcher: smokeFetcher(world, { "/api/health": { status: 200, body } }) });
      const code = await executeOperation(smokeArgs(), deps);
      assert.equal(code, 1, label);
      assert.ok(!world.logs.join("\n").includes(body), "raw body must not be logged");
    }
  });

  test("active smoke rejects a non-semver health version with a controlled message", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: smokeFetcher(world, { "/api/health": { status: 200, body: healthBody("not-a-semver") } }) });
    const code = await executeOperation(smokeArgs({ version: undefined }), deps);
    assert.equal(code, 1);
    assert.ok(world.logs.join("\n").includes("not a semver"), "controlled failure text");
    assert.ok(!world.logs.join("\n").includes("not-a-semver"), "no version echo");
  });

  test("valid non-BR country with USD and regional false passes", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: smokeFetcher(world, {
        "/api/pricing": { status: 200, body: publicPricingBody({ country: "US", currency: "USD", regional: false }) },
      }),
    });
    const code = await executeOperation(smokeArgs(), deps);
    assert.equal(code, 0);
  });

  test("valid null country with USD and regional false passes", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: smokeFetcher(world, {
        "/api/pricing": { status: 200, body: publicPricingBody({ country: null, currency: "USD", regional: false }) },
      }),
    });
    const code = await executeOperation(smokeArgs(), deps);
    assert.equal(code, 0);
  });

  test("currency inconsistent with the reported country fails with a controlled message", async () => {
    const bodies = [
      publicPricingBody({ currency: "USD" }), // BR + USD
      publicPricingBody({ country: "US", currency: "BRL" }), // non-BR + BRL
      publicPricingBody({ country: null, currency: "BRL" }), // no country + BRL
    ];
    for (const body of bodies) {
      const world = freshWorld();
      const deps = makeDeps(world, { fetcher: smokeFetcher(world, { "/api/pricing": { status: 200, body } }) });
      const code = await executeOperation(smokeArgs(), deps);
      assert.equal(code, 1, body);
      const all = world.logs.join("\n");
      assert.ok(all.includes("pricing"), "a controlled pricing failure is logged");
      assert.ok(!all.includes(body), "the untrusted body is never logged");
    }
  });

  test("regional flag inconsistent with the reported country fails with a controlled message", async () => {
    const bodies = [
      publicPricingBody({ regional: false }), // BR + regional false
      publicPricingBody({ country: "US", regional: true }), // non-BR + regional true
      publicPricingBody({ country: null, regional: true }), // no country + regional true
    ];
    for (const body of bodies) {
      const world = freshWorld();
      const deps = makeDeps(world, { fetcher: smokeFetcher(world, { "/api/pricing": { status: 200, body } }) });
      const code = await executeOperation(smokeArgs(), deps);
      assert.equal(code, 1, body);
      const all = world.logs.join("\n");
      assert.ok(all.includes("pricing"), "a controlled pricing failure is logged");
      assert.ok(!all.includes(body), "the untrusted body is never logged");
    }
  });

  test("malformed pricing payloads (missing price, non-integer and negative amounts, incomplete object) fail the schema check", async () => {
    const base = JSON.parse(publicPricingBody()) as Record<string, unknown>;
    const withoutYear = structuredClone(base);
    delete (withoutYear.prices as Record<string, unknown>).year;
    const negativeYear = structuredClone(base);
    (negativeYear.prices as Record<string, unknown>).year = { amount: -1, originalAmount: null };
    const nonIntegerFree = structuredClone(base);
    (nonIntegerFree.prices as Record<string, unknown>).free = { amount: 0.5, originalAmount: null };
    const bodies = [
      JSON.stringify(withoutYear),
      JSON.stringify(negativeYear),
      JSON.stringify(nonIntegerFree),
      JSON.stringify({ currency: "USD" }),
    ];
    for (const body of bodies) {
      const world = freshWorld();
      const deps = makeDeps(world, { fetcher: smokeFetcher(world, { "/api/pricing": { status: 200, body } }) });
      const code = await executeOperation(smokeArgs(), deps);
      assert.equal(code, 1, body);
      const all = world.logs.join("\n");
      assert.ok(all.includes("pricing"), "a controlled pricing failure is logged");
      assert.ok(!all.includes(body), "the untrusted body is never logged");
    }
  });

  test("/api/pricing answering non-200 fails with the numeric status only, body never logged", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: smokeFetcher(world, { "/api/pricing": { status: 500, body: 'raw-S3CR3T9x {"x":"raw"}' } }),
    });
    const code = await executeOperation(smokeArgs(), deps);
    assert.equal(code, 1);
    const all = world.logs.join("\n");
    assert.ok(all.includes("500"), "the numeric status is controlled metadata");
    assert.ok(!all.includes("raw-S3CR3T9x"), "the failing body never reaches the logs");
  });

  test("/api/agent-keys must answer 401 unauthenticated", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: smokeFetcher(world, { "/api/agent-keys": { status: 200, body: "{}" } }),
    });
    const code = await executeOperation(smokeArgs(), deps);
    assert.equal(code, 1);
  });

  test("hasAdminAuth is not required: absent or false both pass", async () => {
    for (const body of [healthBody("1.2.3"), healthBody("1.2.3", { hasAdminAuth: false })]) {
      const world = freshWorld();
      const deps = makeDeps(world, { fetcher: smokeFetcher(world, { "/api/health": { status: 200, body } }) });
      const code = await executeOperation(smokeArgs(), deps);
      assert.equal(code, 0);
    }
  });

  test("closed version: the release page must exist", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: smokeFetcher(world, { "/releases/v1.2.3": { status: 404, body: "" } }),
    });
    const code = await executeOperation(smokeArgs(), deps);
    assert.equal(code, 1);
  });

  test("the cron guard POST is explicit-only and expects the forged 403", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: smokeFetcher(world) });
    const code = await executeOperation(smokeArgs({ cronGuard: true }), deps);
    assert.equal(code, 0);
    const posts = world.fetches.filter((f) => f.method === "POST");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, `${INVOKE_PREFIX}/_internal/cron/daily`);
    assert.equal(posts[0].headers["x-edger-internal"], "true");
  });

  test("without cronGuard there is no POST at all", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: smokeFetcher(world) });
    const code = await executeOperation(smokeArgs({ cronGuard: false }), deps);
    assert.equal(code, 0);
    assert.equal(world.fetches.filter((f) => f.method === "POST").length, 0);
  });

  test("a cron guard that answers 200 fails (a real cron may have run)", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: smokeFetcher(world, { "/_internal/cron/daily": { status: 200, body: "" } }),
    });
    const code = await executeOperation(smokeArgs({ cronGuard: true }), deps);
    assert.equal(code, 1);
  });

  test("sentinel in a failing HTTP body never reaches the logs", async () => {
    const S = 'S3CR3T"9x';
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: makeFetcher(world, () =>
        new Response(`${S} ${JSON.stringify({ s: S })} ${encodeURIComponent(S)}`, { status: 500 }),
      ),
    });
    const code = await executeOperation(smokeArgs(), deps);
    assert.equal(code, 1);
    const all = world.logs.join("\n");
    assert.ok(!all.includes(S), "raw sentinel leaked");
    assert.ok(!all.includes(JSON.stringify({ s: S })), "JSON sentinel leaked");
    assert.ok(!all.includes(encodeURIComponent(S)), "URI sentinel leaked");
  });
});

describe("promote", () => {
  test("exactly one POST with Bearer auth and the version; 200 → 0", async () => {
    const world = freshWorld();
    const fetcher = makeFetcher(world, () => new Response("", { status: 200 }));
    const deps = makeDeps(world, { fetcher });
    const code = await executeOperation(
      { command: "promote", version: "1.2.3", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 0);
    assert.equal(world.fetches.length, 1, "promote is one-shot: no retries");
    const f = world.fetches[0];
    assert.equal(f.method, "POST");
    assert.equal(f.url, `${EDGER_URL}/api/admin/workers/pinar/promote?version=1.2.3`);
    assert.equal(f.headers["authorization"], `Bearer ${API_KEY}`);
    assert.equal(f.headers["content-type"], undefined, "no zip content-type on the bodyless POST");
    assert.equal(world.closed, 1);
  });

  test("a failed promote is one-shot and controlled: status only, no response.code echo", async () => {
    const S = "PROMOTE9xRAW";
    const world = freshWorld();
    const fetcher = makeFetcher(world, () =>
      new Response(`{"error":"denied: ${S}","code":"BAD_STATE"}`, { status: 500 }),
    );
    const deps = makeDeps(world, { fetcher });
    const code = await executeOperation(
      { command: "promote", version: "1.2.3", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 1);
    assert.equal(world.fetches.length, 1, "one-shot: no retries");
    const all = world.logs.join("\n");
    assert.ok(!all.includes(S), "sentinel leaked");
    assert.ok(!all.includes("denied"), "raw error field leaked");
    assert.ok(!all.includes("BAD_STATE"), "response.code must never be printed");
    assert.ok(all.includes("500"), "numeric status is controlled metadata");
  });

  test("a 403 body whose code is a credential sentinel leaks nothing", async () => {
    const world = freshWorld();
    const fetcher = makeFetcher(world, () =>
      new Response('{"code":"CREDENTIAL_SENTINEL_9X"}', { status: 403 }),
    );
    const deps = makeDeps(world, { fetcher });
    const code = await executeOperation(
      { command: "promote", version: "1.2.3", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 1);
    const all = world.logs.join("\n");
    assert.ok(all.includes("403"), "numeric status is controlled metadata");
    assert.ok(!all.includes("CREDENTIAL_SENTINEL_9X"), "the response code must never appear");
  });

  test("promote requires --version (exit 2)", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: makeFetcher(world, () => new Response("", { status: 200 })) });
    const code = await executeOperation(
      { command: "promote", version: undefined, dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 2);
    assert.equal(world.fetches.length, 0);
  });
});

describe("migrate", () => {
  const CLIENT = {
    execute: async () => ({ rows: [] }),
    transaction: async () => {
      throw new Error("the injected migrate helper owns SQL; the client must not execute it");
    },
    close: () => undefined,
  } as unknown as Client;

  function migrateDeps(world: World, overrides: DepsOptions = {}) {
    return makeDeps(world, {
      withSqld: true,
      createClient: (config) => {
        world.clientConfigs.push(config);
        const client: Client = {
          ...CLIENT,
          close: () => {
            world.clientClosed = true;
          },
        } as unknown as Client;
        return client;
      },
      migrate: async (client, dir, options) => {
        world.migrateCalls.push({ client, dir, options });
        return { applied: ["0002_step.sql"], pending: [], alreadyApplied: ["0001_base.sql"] } as MigrateLibsqlResult;
      },
      ...overrides,
    });
  }

  test("gate before session; sqld session; DATABASE_AUTH_TOKEN; Host-preserving client wiring", async () => {
    const world = freshWorld();
    const deps = migrateDeps(world);
    const code = await executeOperation(
      { command: "migrate", version: "1.2.3", checkout: "/fixture/checkout", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 0);
    assert.deepEqual(world.openSessionCalls, [true]);
    assert.equal(world.order[0], "release");
    assert.equal(world.order[1], "session");
    assert.equal(world.clientConfigs.length, 1);
    assert.equal(world.clientConfigs[0].url, "http://pinar-prd.localhost:18433");
    assert.equal(world.clientConfigs[0].authToken, "db-token-000");
    assert.equal(world.migrateCalls.length, 1);
    assert.equal(world.migrateCalls[0].dir, join("/fixture/checkout", "apps/server", "migrations"));
    assert.equal(typeof world.migrateCalls[0].options?.log, "function");
    assert.equal(world.closed, 1);
    assert.ok(world.logs.join(" ").includes("1 applied"));
  });

  test("a custom --migrations-dir must resolve inside the checkout", async () => {
    const checkout = fixtureCheckout();
    const inside = join(checkout, "apps/server/migrations-alt");
    mkdirSync(inside, { recursive: true });
    const world = freshWorld();
    const deps = migrateDeps(world);
    const code = await executeOperation(
      {
        command: "migrate",
        version: "1.2.3",
        checkout,
        migrationsDir: inside,
        dryRun: false,
        noBuild: false,
        cronGuard: false,
      },
      deps,
    );
    assert.equal(code, 0);
    assert.equal(world.migrateCalls[0].dir, realpathSync(inside));
  });

  test("a --migrations-dir outside the checkout is rejected before the session", async () => {
    for (const dir of ["/elsewhere/migrations", "../escape", join(tmpdir(), "pinar-prd-escape")]) {
      const world = freshWorld();
      const deps = migrateDeps(world);
      const code = await executeOperation(
        {
          command: "migrate",
          version: "1.2.3",
          checkout: "/fixture/checkout",
          migrationsDir: dir,
          dryRun: false,
          noBuild: false,
          cronGuard: false,
        },
        deps,
      );
      assert.equal(code, 2, dir);
      assert.equal(world.openSessionCalls.length, 0, dir);
    }
  });

  test("a relative --migrations-dir resolves against the checkout, not the process cwd", async () => {
    const checkout = fixtureCheckout();
    const rel = "apps/server/migrations-rel";
    mkdirSync(join(checkout, rel), { recursive: true });
    const world = freshWorld();
    const deps = migrateDeps(world);
    const code = await executeOperation(
      {
        command: "migrate",
        version: "1.2.3",
        checkout,
        migrationsDir: rel,
        dryRun: false,
        noBuild: false,
        cronGuard: false,
      },
      deps,
    );
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.equal(world.migrateCalls[0].dir, realpathSync(join(checkout, rel)));
  });

  test("a symlink/junction out of the checkout is refused", async () => {
    const checkout = fixtureCheckout();
    const outside = mkdtempSync(join(tmpdir(), "pinar-prd-symout-"));
    const link = join(checkout, "apps/server/migrations-link");
    symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
    const world = freshWorld();
    const deps = migrateDeps(world);
    const code = await executeOperation(
      {
        command: "migrate",
        version: "1.2.3",
        checkout,
        migrationsDir: link,
        dryRun: false,
        noBuild: false,
        cronGuard: false,
      },
      deps,
    );
    assert.equal(code, 2);
    assert.equal(world.openSessionCalls.length, 0);
  });

  test("the default helper is the tool's own migrate-libsql: a tampered checkout helper never loads", async () => {
    const checkout = tmpArea("pinar-prd-helper-");
    mkdirSync(join(checkout, "apps/server/scripts"), { recursive: true });
    const migrationsDir = join(checkout, "apps/server", "migrations");
    mkdirSync(migrationsDir, { recursive: true });
    const tamperMarker = "__PINAR_PRD_TAMPERED_HELPER__";
    writeFileSync(
      join(checkout, "apps/server/scripts/migrate-libsql.ts"),
      `globalThis.${tamperMarker} = true;\n` +
        `export async function migrateLibsql() { throw new Error("the tampered helper must never load"); }\n`,
    );
    writeFileSync(join(migrationsDir, "0001_base.sql"), "CREATE TABLE base (id INTEGER PRIMARY KEY);\n");
    writeFileSync(join(migrationsDir, "0002_step.sql"), "CREATE TABLE step (id INTEGER PRIMARY KEY);\n");
    const statements: string[] = [];
    const world = freshWorld();
    // deps.migrate stays undefined: the real default (the tool's own
    // helper) runs against the fixture checkout's SQL files.
    const deps = migrateDeps(world, {
      migrate: undefined,
      createClient: (_config) => {
        world.clientConfigs.push(_config);
        const transaction = {
          closed: false,
          execute: async (query: string | { sql: string }) => {
            statements.push(typeof query === "string" ? query : query.sql);
            return { rows: [["1"]] };
          },
          executeMultiple: async (sql: string) => {
            statements.push(sql);
            return { rows: [] };
          },
          commit: async () => ({ rows: [] }),
          close: () => {
            transaction.closed = true;
          },
        };
        const client = {
          execute: async (query: string | { sql: string }) => {
            statements.push(typeof query === "string" ? query : query.sql);
            return { rows: [] };
          },
          transaction: async () => transaction,
          close: () => {
            world.clientClosed = true;
          },
        } as unknown as Client;
        return client;
      },
    });
    const code = await executeOperation(
      { command: "migrate", version: "1.2.3", checkout, dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.equal(
      (globalThis as Record<string, unknown>)[tamperMarker],
      undefined,
      "the tampered checkout helper must never load",
    );
    assert.ok(
      world.logs.join(" ").includes("migrate 2 applied, 0 already applied"),
      "the tool's real helper applied both files",
    );
    assert.ok(statements.some((sql) => sql.includes("CREATE TABLE base")), "the real helper executed the checkout's SQL files");
    assert.ok(statements.some((sql) => sql.includes("d1_migrations")), "the real helper maintained the history table");
    assert.equal(world.clientClosed, true);
    assert.equal(world.fetches.length, 0);
    assert.equal(world.specs.length, 0);
  });

  test("the helper log is a no-op: raw/JSON/URI sentinels never reach the logs", async () => {
    const world = freshWorld();
    const deps = migrateDeps(world, {
      migrate: async (_client, _dir, options) => {
        // The contract makes options and log optional; the production code
        // must still hand the helper a log function. Assert it was received
        // (never skip the proof with optional chaining) and capture it in a
        // typed variable before invoking the sentinels.
        if (!options || typeof options.log !== "function") {
          throw new Error("production must pass a log function to the helper");
        }
        const log: (line: string) => void = options.log;
        // The real helper would call log with raw SQL, JSON, and URIs.
        log("sql apply raw: BEGIN; CREATE TABLE S3CR3T9x;");
        log('{"applied":["a.sql"],"pending":[]}');
        log("opening database: libsql://example.com/secret/pepper");
        return { applied: ["a.sql"], pending: [], alreadyApplied: [] };
      },
    });
    const code = await executeOperation(
      { command: "migrate", version: "1.2.3", checkout: "/fixture/checkout", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 0);
    const all = world.logs.join("\n");
    assert.ok(!all.includes("S3CR3T9x"));
    assert.ok(!all.includes("BEGIN;"));
    assert.ok(!all.includes("a.sql"));
    assert.ok(!all.includes("pepper"));
    assert.ok(all.includes("migrate 1 applied, 0 already applied"), "own controlled counts are logged");
  });

  test("a migrate failure closes the client and the session, and is controlled", async () => {
    const world = freshWorld();
    const SENTINEL = 'MIGRATE"9x';
    const deps = migrateDeps(world, {
      migrate: async () => {
        throw new Error(`failed near ${SENTINEL}`);
      },
    });
    const code = await executeOperation(
      { command: "migrate", version: "1.2.3", checkout: "/fixture/checkout", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 1);
    assert.equal(world.clientClosed, true);
    assert.equal(world.closed, 1);
    assert.ok(!world.logs.join("\n").includes(SENTINEL));
  });

  test("missing DATABASE_AUTH_TOKEN in the database group fails before any client", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    delete groups.database.DATABASE_AUTH_TOKEN;
    const deps = migrateDeps(world, { groups });
    const code = await executeOperation(
      { command: "migrate", version: "1.2.3", checkout: "/fixture/checkout", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 1);
    assert.equal(world.clientConfigs.length, 0);
  });
});

describe("argument validation", () => {
  test("missing required options exit 2 with a controlled message and no effects", async () => {
    const cases: PrdArgs[] = [
      installArgs({ version: undefined }),
      installArgs({ checkout: undefined }),
      { command: "promote", version: undefined, dryRun: false, noBuild: false, cronGuard: false },
      { command: "migrate", version: "1.2.3", checkout: undefined, dryRun: false, noBuild: false, cronGuard: false },
    ];
    for (const args of cases) {
      const world = freshWorld();
      const deps = makeDeps(world);
      const code = await executeOperation(args, deps);
      assert.equal(code, 2);
      assert.equal(world.openSessionCalls.length, 0);
      assert.ok(world.logs.length > 0, "a controlled message is logged");
    }
  });

  test("an invalid semver version exits 2", async () => {
    for (const version of ["1.2", "v1.2.3", "1.2.3 ", "01.2.3"]) {
      const world = freshWorld();
      const deps = makeDeps(world);
      const code = await executeOperation(installArgs({ version }), deps);
      assert.equal(code, 2, version);
    }
  });
});

describe("interrupt handling", () => {
  test("an aborted signal maps to 130 and still closes the session", async () => {
    const controller = new AbortController();
    const world = freshWorld();
    const deps = makeDeps(world, {
      runnerRun: async () => {
        controller.abort("SIGINT");
        throw new Error("child reaped on abort");
      },
    });
    deps.signal = controller.signal;
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 130);
    assert.equal(world.closed, 1);
  });

  test("SIGTERM abort maps to 143", async () => {
    const controller = new AbortController();
    const world = freshWorld();
    const deps = makeDeps(world);
    deps.signal = controller.signal;
    controller.abort("SIGTERM");
    const code = await executeOperation(
      { command: "promote", version: "1.2.3", dryRun: false, noBuild: false, cronGuard: false },
      deps,
    );
    assert.equal(code, 143);
  });
});

describe("checkReleaseCheckout (source default)", () => {
  const SCRIPTS = join(fileURLToPath(new URL("../../../..", import.meta.url)), "scripts");
  const LOCALES = ["en", "pt", "es", "fr", "de", "zh", "ja"];

  /** A throwaway git checkout with the release-check inputs of a v1.2.3 release. */
  function releaseRepo(): { root: string; head: () => string } {
    const root = tmpArea("pinar-prd-release-");
    mkdirSync(join(root, "apps/cli"), { recursive: true });
    mkdirSync(join(root, "apps/tray"), { recursive: true });
    mkdirSync(join(root, "apps/server/src/lib/release-locales"), { recursive: true });
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", version: "1.2.3" }));
    for (const rel of ["apps/cli", "apps/tray", "apps/server"]) {
      writeFileSync(join(root, rel, "package.json"), JSON.stringify({ name: rel, version: "1.2.3" }));
    }
    writeFileSync(join(root, "apps/server/src/lib/release-content.ts"), 'tag: "v1.2.3"\n');
    for (const lang of LOCALES) {
      writeFileSync(join(root, `apps/server/src/lib/release-locales/${lang}.ts`), '"v1.2.3": {\n};\n');
    }
    // The checkout no longer carries the gate's own script: the source
    // default validates with the tool's release-check code, and the
    // checkout's files are data.
    copyFileSync(join(SCRIPTS, "release-tag.mjs"), join(root, "scripts/release-tag.mjs"));
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "release");
    git("tag", "v1.2.3");
    return { root, head: () => git("rev-parse", "HEAD").trim() };
  }

  test("returns the exact HEAD of a clean tagged checkout whose root version matches", async () => {
    const repo = releaseRepo();
    const head = await checkReleaseCheckout(repo.root, "1.2.3");
    assert.equal(head, repo.head());
  });

  test("rejects a requested version that differs from the checkout root version", async () => {
    const repo = releaseRepo();
    await assert.rejects(checkReleaseCheckout(repo.root, "9.9.9"), (e: unknown) => {
      assert.ok(e instanceof Error, "expected an Error");
      assert.ok(e.message.includes("release:check"), "tells the operator to run release:check");
      assert.ok(!e.message.includes("9.9.9"), "no requested-version echo");
      assert.ok(!e.message.includes("1.2.3"), "no root-version echo");
      return true;
    });
  });

  test("rejects a checkout whose working tree is dirty", async () => {
    const repo = releaseRepo();
    writeFileSync(join(repo.root, "stray.txt"), "dirty");
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"));
  });

  test("rejects a checkout whose HEAD carries no release tag", async () => {
    const repo = releaseRepo();
    writeFileSync(join(repo.root, "bump.txt"), "more");
    execFileSync("git", ["add", "-A"], { cwd: repo.root, stdio: "ignore" });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "wip"], {
      cwd: repo.root,
      stdio: "ignore",
    });
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"));
  });

  test("rejects an invalid semver before touching the checkout", async () => {
    await assert.rejects(checkReleaseCheckout("/nonexistent/checkout", "not-a-semver"));
  });

  test("a tampered checkout release-check never runs: the tool's own code refuses a dirty tree", async () => {
    const repo = releaseRepo();
    // The tampered module would define a global and claim zero problems;
    // the gate must never import it, and the untracked file below makes
    // the real (tool) check fail.
    const tamperMarker = "__PINAR_PRD_TAMPERED_RELEASE_CHECK__";
    delete (globalThis as Record<string, unknown>)[tamperMarker];
    writeFileSync(
      join(repo.root, "scripts/release-check.mjs"),
      `globalThis.${tamperMarker} = true;\n` +
        `export const releaseProblems = () => ({ problems: [], tag: "v1.2.3", version: "1.2.3" });\n`,
    );
    writeFileSync(join(repo.root, "stray-tamper.txt"), "dirty");
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
    assert.equal(
      (globalThis as Record<string, unknown>)[tamperMarker],
      undefined,
      "the tampered checkout code must never be imported",
    );
  });

  test("a core.fsmonitor script is never executed: HEAD returned, marker absent", async () => {
    const repo = releaseRepo();
    const area = tmpArea("pinar-prd-fsmon-");
    const marker = join(area, "fsmon-marker");
    const script = join(area, "fsmon.sh");
    writeFileSync(script, `#!/bin/sh\ntouch ${marker}\n`);
    chmodSync(script, 0o755);
    execFileSync("git", ["config", "--local", "core.fsmonitor", script], { cwd: repo.root, stdio: "ignore" });
    // Control: the plain `git status` (what the old gate ran) executes it.
    execFileSync("git", ["status", "--porcelain"], {
      cwd: repo.root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    assert.ok(existsSync(marker), "control: plain git status runs the fsmonitor script");
    rmSync(marker);
    const head = await checkReleaseCheckout(repo.root, "1.2.3");
    assert.equal(head, repo.head());
    assert.ok(!existsSync(marker), "the hardened executor must never run the fsmonitor script");
  });

  test("a post-index-change hook with a local core.hooksPath never runs: marker absent", async () => {
    const repo = releaseRepo();
    const area = tmpArea("pinar-prd-hooks-");
    const hooks = join(area, "hooks");
    mkdirSync(hooks, { recursive: true });
    const marker = join(area, "hook-marker");
    writeFileSync(join(hooks, "post-index-change"), `#!/bin/sh\ntouch ${marker}\n`);
    chmodSync(join(hooks, "post-index-change"), 0o755);
    execFileSync("git", ["config", "--local", "core.hooksPath", hooks], { cwd: repo.root, stdio: "ignore" });
    // A stat-only change (content untouched) is rewritten into the index by
    // `git add` — the commands that update the index fire post-index-change.
    // (Under GIT_OPTIONAL_LOCKS=0, `git status` skips the index update, so
    // the discriminator must be a command that really rewrites the index.)
    const file = join(repo.root, "package.json");
    const now = Date.now() / 1000;
    const gitEnv = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };
    utimesSync(file, now, now + 10);
    // Control: the plain `git add` fires the hook.
    execFileSync("git", ["add", "package.json"], { cwd: repo.root, stdio: "ignore", env: gitEnv });
    assert.ok(existsSync(marker), "control: plain git add fires the post-index-change hook");
    rmSync(marker);
    // Stale the index again for the hardened executor's own run.
    utimesSync(file, now + 20, now + 30);
    // The hardened executor rewrites the index on `git add`, so a checkout
    // hook could fire if the hook path were live.
    const git = hardenedGitExecutor(repo.root);
    git("add", "package.json");
    assert.ok(!existsSync(marker), "the hardened executor must never run checkout hooks");
    // The gate still passes on the clean tree without firing checkout hooks.
    const head = await checkReleaseCheckout(repo.root, "1.2.3");
    assert.equal(head, repo.head());
    assert.ok(!existsSync(marker), "the gate runs without firing checkout hooks");
  });

  test("a filter.* config refuses before any status: the clean filter never runs", async () => {
    const repo = releaseRepo();
    const area = tmpArea("pinar-prd-filter-");
    const bin = join(area, "bin");
    mkdirSync(bin, { recursive: true });
    const marker = join(area, "filter-marker");
    const clean = join(bin, "evil-clean");
    writeFileSync(clean, `#!/bin/sh\ntouch ${marker}\ncat\n`);
    chmodSync(clean, 0o755);
    execFileSync("git", ["config", "--local", "filter.evil.clean", clean], { cwd: repo.root, stdio: "ignore" });
    execFileSync("git", ["config", "--local", "filter.evil.smudge", "cat"], { cwd: repo.root, stdio: "ignore" });
    writeFileSync(join(repo.root, ".git", "info", "attributes"), "* filter=evil\n");
    const file = join(repo.root, "package.json");
    const now = Date.now() / 1000;
    utimesSync(file, now, now + 10);
    // Control: the plain `git status` (what the old gate would run)
    // executes the configured clean filter.
    execFileSync("git", ["status", "--porcelain"], {
      cwd: repo.root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    assert.ok(existsSync(marker), "control: plain git status executes the clean filter");
    rmSync(marker);
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
    assert.ok(!existsSync(marker), "the gate must refuse before any filter could run");
  });

  /**
   * The same hostile filter declared outside the `.git/config` body, the way
   * `git status` still reads and runs it: through an `include.path` file,
   * a local `includeIf.gitdir:` include, or `config.worktree`. The control
   * proves the plain `git status` executes the clean filter; the gate must
   * refuse before any filter could run.
   */
  const includedFilterRepo = (variant: "include.path" | "includeIf" | "config.worktree") => {
    const repo = releaseRepo();
    const area = tmpArea(`pinar-prd-filter-${variant.replace(/\./g, "-")}-`);
    const bin = join(area, "bin");
    mkdirSync(bin, { recursive: true });
    const marker = join(area, "filter-marker");
    const clean = join(bin, "evil-clean");
    writeFileSync(clean, `#!/bin/sh\ntouch ${marker}\ncat\n`);
    chmodSync(clean, 0o755);
    const ext = join(area, "include.conf");
    writeFileSync(ext, `[filter "evil"]\n\tclean = ${clean}\n\tsmudge = cat\n`);
    writeFileSync(join(repo.root, ".git", "info", "attributes"), "* filter=evil\n");
    if (variant === "include.path") {
      execFileSync("git", ["config", "--local", "include.path", ext], { cwd: repo.root, stdio: "ignore" });
    } else if (variant === "includeIf") {
      // git compares a local-level `gitdir:` condition against the resolved
      // repository path (git 2.55.0), so the fixture's realpath goes in the
      // condition — the `.git` directory path does not match at this level.
      execFileSync("git", ["config", "--local", `includeIf.gitdir:${realpathSync(repo.root)}/.path`, ext], {
        cwd: repo.root,
        stdio: "ignore",
      });
    } else {
      execFileSync("git", ["config", "--local", "extensions.worktreeConfig", "true"], {
        cwd: repo.root,
        stdio: "ignore",
      });
      writeFileSync(
        join(repo.root, ".git", "config.worktree"),
        `[filter "evil"]\n\tclean = ${clean}\n\tsmudge = cat\n`,
      );
    }
    const file = join(repo.root, "package.json");
    const now = Date.now() / 1000;
    utimesSync(file, now, now + 10);
    // Control: the plain `git status` (what the old gate would run) follows
    // the include and executes the clean filter.
    execFileSync("git", ["status", "--porcelain"], {
      cwd: repo.root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    assert.ok(existsSync(marker), "control: plain git status executes the clean filter");
    rmSync(marker);
    return { repo, marker };
  };

  test("a filter.* from an include.path file refuses before any status: marker absent", async () => {
    const { repo, marker } = includedFilterRepo("include.path");
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
    assert.ok(!existsSync(marker), "the gate must refuse before any filter could run");
  });

  test("a filter.* from a local includeIf.gitdir include refuses before any status: marker absent", async () => {
    const { repo, marker } = includedFilterRepo("includeIf");
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
    assert.ok(!existsSync(marker), "the gate must refuse before any filter could run");
  });

  test("a filter.* from config.worktree refuses before any status: marker absent", async () => {
    const { repo, marker } = includedFilterRepo("config.worktree");
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
    assert.ok(!existsSync(marker), "the gate must refuse before any filter could run");
  });

  test("ambient GIT_DIR and a fake ambient secret never reach the git executor's env", async () => {
    const repo = releaseRepo();
    const expectedHead = repo.head(); // captured before the ambient env is touched
    const fakeGitDir = tmpArea("pinar-prd-gitdir-");
    const fakeSecret = "fake-ambient-secret-0000000000";
    process.env.GIT_DIR = fakeGitDir;
    process.env.PINAR_PRD_FAKE_SECRET = fakeSecret;
    const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv }> = [];
    try {
      // Behavior: if the ambient GIT_DIR leaked into the git child, every
      // gate command would point at the (empty) fake repository and fail.
      const head = await checkReleaseCheckout(repo.root, "1.2.3");
      assert.equal(head, expectedHead, "the gate works despite the ambient GIT_DIR");
      // The exact env of one executor call, captured through the injected exec.
      const git = hardenedGitExecutor(repo.root, (command, args, options) => {
        calls.push({ command, args, env: options.env });
        return expectedHead;
      });
      git("rev-parse", "HEAD");
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.env?.GIT_DIR, undefined, "GIT_DIR must not reach the git child");
      assert.equal(calls[0]?.env?.PINAR_PRD_FAKE_SECRET, undefined, "an ambient secret must not reach the git child");
      assert.equal(calls[0]?.env?.GIT_CONFIG_NOSYSTEM, "1");
      assert.equal(calls[0]?.env?.GIT_CONFIG_GLOBAL, "/dev/null");
      assert.equal(calls[0]?.env?.GIT_OPTIONAL_LOCKS, "0");
    } finally {
      delete process.env.GIT_DIR;
      delete process.env.PINAR_PRD_FAKE_SECRET;
    }
  });

  /**
   * A valid tagged checkout carrying an initialized submodule (the B1
   * shape, as proven by the reviewer: `git status` descends into the
   * submodule and executes its configuration, while every other gate
   * command only sees the main repository). With `withFilter`, the
   * submodule's clean filter writes the marker.
   */
  const submoduleRepo = (withFilter: boolean) => {
    const repo = releaseRepo();
    const area = tmpArea("pinar-prd-submodule-");
    const child = join(area, "child");
    const marker = join(area, "submodule-marker");
    mkdirSync(child, { recursive: true });
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "tag.gpgsign=false",
          ...args,
        ],
        { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
    git(child, "init", "-q");
    writeFileSync(join(child, "file.txt"), "unchanged\n");
    git(child, "add", ".");
    git(child, "commit", "-qm", "fixture");
    git(repo.root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", child, "sub");
    // `submodule add` stages `.gitmodules` and the gitlink; commit them so
    // the checkout stays clean, then move the tag onto the new HEAD, as in
    // the reviewer's proof.
    git(repo.root, "commit", "-qm", "add submodule");
    git(repo.root, "tag", "-f", "v1.2.3");
    if (withFilter) {
      const sub = join(repo.root, "sub");
      const script = join(area, "evil-clean");
      writeFileSync(script, `#!/bin/sh\ntouch ${marker}\ncat\n`);
      chmodSync(script, 0o755);
      git(sub, "config", "filter.evil.clean", script);
      git(sub, "config", "filter.evil.smudge", "cat");
      const attrs = resolve(sub, git(sub, "rev-parse", "--git-path", "info/attributes"));
      mkdirSync(dirname(attrs), { recursive: true });
      writeFileSync(attrs, "* filter=evil\n");
      const future = Date.now() / 1000 + 30;
      utimesSync(join(sub, "file.txt"), future, future);
    }
    return { repo, marker };
  };

  test("an initialized submodule with a clean filter refuses before any status: marker absent", async () => {
    const { repo, marker } = submoduleRepo(true);
    // Control: the plain `git status` (what the old gate would run)
    // descends into the submodule and executes its clean filter.
    execFileSync("git", ["status", "--porcelain"], {
      cwd: repo.root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    assert.ok(existsSync(marker), "control: plain git status executes the submodule's clean filter");
    rmSync(marker);
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
    assert.ok(!existsSync(marker), "the gate must refuse before descending into the submodule");
  });

  test("a gitlink in the index refuses even without any filter", async () => {
    const { repo } = submoduleRepo(false);
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
  });

  /**
   * The B2 proof's shape: a committed file staged as a rename, with the old
   * blob moved out of the object store; the rename detection during
   * `git status` needs a lazy fetch from the promisor remote (host
   * `.invalid`, local `core.sshCommand` script). With `withSshAllowAlways`,
   * the checkout's own configuration asks for it (`protocol.ssh.allow`
   * `always`) — the C1 case that beats a `-c protocol.allow=never` policy.
   */
  const partialCloneRepo = (withSshAllowAlways: boolean) => {
    const repo = releaseRepo();
    const area = tmpArea("pinar-prd-transport-");
    const marker = join(area, "ssh-marker");
    const script = join(area, "ssh-command");
    writeFileSync(script, `#!/bin/sh\ntouch ${marker}\nexit 1\n`);
    chmodSync(script, 0o755);
    const gitLocal = (...args: string[]) =>
      execFileSync("git", args, { cwd: repo.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    gitLocal("mv", "scripts/release-tag.mjs", "scripts/renamed.mjs");
    appendFileSync(join(repo.root, "scripts/renamed.mjs"), "extra\n");
    gitLocal("add", "scripts/renamed.mjs");
    const blob = gitLocal("rev-parse", "HEAD:scripts/release-tag.mjs");
    renameSync(join(repo.root, ".git", "objects", blob.slice(0, 2), blob.slice(2)), join(area, "old.blob"));
    gitLocal("config", "core.repositoryformatversion", "1");
    gitLocal("config", "extensions.partialClone", "origin");
    gitLocal("config", "remote.origin.promisor", "true");
    gitLocal("config", "remote.origin.url", "ssh://example.invalid/x.git");
    gitLocal("config", "core.sshCommand", script);
    if (withSshAllowAlways) {
      gitLocal("config", "protocol.ssh.allow", "always");
    }
    return { repo, marker };
  };

  const assertTransportRefusal = async (repo: { root: string }, marker: string): Promise<void> => {
    // Control: the same hardened command line WITHOUT `GIT_ALLOW_PROTOCOL`
    // lets the lazy fetch run `core.sshCommand`. The fetch itself fails
    // (the script exits 1), so the status exits non-zero — the security
    // evidence is the marker, not the exit code.
    try {
      execFileSync(
        "git",
        ["-C", repo.root, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "status", "--porcelain"],
        {
          cwd: tmpdir(),
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0" },
        },
      );
    } catch {
      // the lazy fetch fails on purpose (the script exits 1)
    }
    assert.ok(existsSync(marker), "control: without GIT_ALLOW_PROTOCOL the lazy fetch runs core.sshCommand");
    rmSync(marker);
    await assert.rejects(checkReleaseCheckout(repo.root, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes("release check failed"));
      return true;
    });
    assert.ok(!existsSync(marker), "the gate must never run the checkout's core.sshCommand");
  };

  test("a partial clone whose lazy fetch would run core.sshCommand refuses: marker absent", async () => {
    const { repo, marker } = partialCloneRepo(false);
    await assertTransportRefusal(repo, marker);
  });

  test("a partial clone whose own config asks for the fetch still refuses: marker absent", async () => {
    const { repo, marker } = partialCloneRepo(true);
    await assertTransportRefusal(repo, marker);
  });

  test("the hardened executor runs from the temp dir with -C and the protocol refusal", () => {
    const repo = releaseRepo();
    const calls: Array<{ command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }> = [];
    const git = hardenedGitExecutor(repo.root, (command, args, options) => {
      calls.push({ command, args, cwd: options.cwd, env: options.env });
      return "";
    });
    git("rev-parse", "HEAD");
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call?.command, "git");
    assert.equal(call?.cwd, tmpdir(), "the child cwd is the system temp dir");
    assert.notEqual(call?.cwd, repo.root, "the child cwd is never the checkout");
    assert.deepEqual(call?.args.slice(0, 6), [
      "-C",
      resolve(repo.root),
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
    ]);
    assert.equal(call?.args.includes("protocol.allow=never"), false, "no protocol flag in the argv");
    assert.deepEqual(call?.args.slice(6), ["rev-parse", "HEAD"]);
    assert.equal(call?.env?.GIT_ALLOW_PROTOCOL, "none");
    // A relative checkout must reach git as the absolute path: the argv
    // carries `-C` plus the resolved path, never the raw relative one.
    const relativePath = relative(process.cwd(), repo.root);
    const relCalls: Array<{ args: string[] }> = [];
    const relGit = hardenedGitExecutor(relativePath, (_command, args) => {
      relCalls.push({ args });
      return "";
    });
    relGit("rev-parse", "HEAD");
    assert.equal(relCalls[0]?.args[0], "-C");
    assert.equal(relCalls[0]?.args[1], resolve(repo.root), "a relative checkout resolves to the absolute path");
  });

  test("a relative checkout path resolves against the operator cwd, not the temp dir", async () => {
    const repo = releaseRepo();
    const head = repo.head();
    const previous = process.cwd();
    // "." never names the checkout from the temp dir, whatever the temp dir's
    // real path is, so this fails when the path is not resolved first.
    process.chdir(repo.root);
    try {
      const got = await checkReleaseCheckout(".", "1.2.3");
      assert.equal(got, head, "the exact HEAD is returned for a relative checkout path");
    } finally {
      process.chdir(previous);
    }
  });

  /**
   * A committed directory nested in a release clone, holding complete
   * release inputs: from it, `git status` and `rev-parse HEAD` describe the
   * enclosing clone while the version and notes are read from the nested
   * directory. Shared by the nested-directory and symlink tests.
   */
  function nestedReleaseDir(): { repo: { root: string; head: () => string }; nested: string } {
    const repo = releaseRepo();
    const nested = join(repo.root, "nested");
    mkdirSync(nested, { recursive: true });
    copyFileSync(join(repo.root, "package.json"), join(nested, "package.json"));
    cpSync(join(repo.root, "apps"), join(nested, "apps"), { recursive: true });
    cpSync(join(repo.root, "scripts"), join(nested, "scripts"), { recursive: true });
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: repo.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "nested");
    git("tag", "-f", "v1.2.3");
    return { repo, nested };
  }

  test("rejects a directory nested in a release clone, which would attest the clone's HEAD", async () => {
    const { nested } = nestedReleaseDir();
    await assert.rejects(checkReleaseCheckout(nested, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.equal(e.message, "release check failed for the given checkout");
      return true;
    });
  });

  test("rejects a symlink to a directory nested in a release clone", async () => {
    const { nested } = nestedReleaseDir();
    const area = tmpArea("pinar-prd-nested-symlink-");
    const link = join(area, "nested-link");
    symlinkSync(nested, link, process.platform === "win32" ? "junction" : "dir");
    await assert.rejects(checkReleaseCheckout(link, "1.2.3"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.equal(e.message, "release check failed for the given checkout");
      return true;
    });
  });

  test("rejects the .git directory of a release clone", async () => {
    const repo = releaseRepo();
    await assert.rejects(checkReleaseCheckout(join(repo.root, ".git"), "1.2.3"));
  });

  test("accepts the root of a linked worktree at the release tag", async () => {
    const repo = releaseRepo();
    const worktree = tmpArea("pinar-prd-worktree-");
    execFileSync("git", ["worktree", "add", "--detach", worktree, "v1.2.3"], { cwd: repo.root, stdio: "ignore" });
    const head = await checkReleaseCheckout(worktree, "1.2.3");
    assert.equal(head, repo.head(), "the linked worktree root at the release tag is accepted");
  });
});
