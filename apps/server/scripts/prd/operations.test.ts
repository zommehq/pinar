/**
 * Offline tests for apps/server/scripts/prd/operations.ts.
 *
 * Every effect is injected (session, runner, withFiles, fetch, release check,
 * No real SSH, WSL, OpenBao, EdgeR, database, server
 * port or package install happens here.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, test } from "node:test";
import {
  ENV_GROUPS,
  type HttpFetcher,
  type InstallFiles,
  type InstallSecrets,
  type OperationDependencies,
  type PrdArgs,
  type ProcessResult,
  type ProcessSpec,
  type ProductionConfig,
  type ProductionSession,
  type VaultGroup,
} from "./contracts";
import { executeOperation, wslReceiverShArgs } from "./operations";
import { validateInstallMaterial } from "./private-files";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const EDGER_URL = "https://edger.example";
const API_KEY = "edger-api-key-000";
const INVOKE_PREFIX = `${EDGER_URL}/api/admin/workers/pinar/invoke`;

const CONFIG: ProductionConfig = {
  nodeHost: "fixture@node.example",
  baoAddress: "https://bao.example",
  tokenFile: "/etc/fixture/openbao-token",
  baoPort: 18200,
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
      vars: { DEPLOYMENT_ENV: "production", CLOUD_TRIAL_ENABLED: "true", PRICING_YEARLY_USD_CENTS: "2900", WRANGLER_OWNED: "2900" },
    },
    staging: {
      secrets: { required: ["AUTH_PEPPER"] },
      vars: { DEPLOYMENT_ENV: "staging", CLOUD_TRIAL_ENABLED: "true", PRICING_YEARLY_USD_CENTS: "2900", WRANGLER_OWNED: "2900" },
    },
  },
});

/** The vault material the fixtures feed through the injected session. */
const GROUPS: Record<string, Record<string, unknown>> = {
  database: {},
  auth: { AUTH_PEPPER: "pepper-000" },
  app: { CLOUD_TRIAL_ENABLED: "true" },
  ai: { AI_MODEL: "model-x" },
  "ai-config": {},
  "ai-gateway": {},
  storage: { S3_BUCKET: "bucket-x", S3_ENDPOINT: "https://s3.example.test", S3_REGION: "auto" },
  email: { CLOUDFLARE_ACCOUNT_ID: "account-x" },
  billing: {},
  "edger-workerd": { EDGER_API_KEY: API_KEY, EDGER_URL: EDGER_URL },
  "edger-workerd-stg": { EDGER_API_KEY: "staging-key-000", EDGER_URL: EDGER_URL },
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
  openSessionCalls: number[];
  releaseChecks: Array<{ checkout: string; version: string }>;
  withFilesCalls: Array<{ material: InstallSecrets; files: InstallFiles }>;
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
  wslDistro?: string;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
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
  const deps: OperationDependencies = {
    openSession: async () => {
      world.order.push("session");
      world.openSessionCalls.push(1);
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
  if (opts.signal) deps.signal = opts.signal;
  if (opts.sleep) deps.sleep = opts.sleep;
  if (opts.now) deps.now = opts.now;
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
    env: "production",
    version: "1.2.3",
    checkout: "/fixture/checkout",
    dryRun: false,
    noBuild: false,
    cronGuard: false,
    stagingChecked: false,
    ...extra,
  };
}

function smokeArgs(extra: Partial<PrdArgs> = {}): PrdArgs {
  return { command: "smoke", env: "production", expect: "1.2.3", dryRun: false, noBuild: false, cronGuard: false, stagingChecked: false, ...extra };
}

function promoteArgs(extra: Partial<PrdArgs> = {}): PrdArgs {
  return { command: "promote", env: "production", version: "1.2.3", dryRun: false, noBuild: false, cronGuard: false, stagingChecked: true, ...extra };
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

  test("smoke and promote dry-runs: zero effects, exit 0", async () => {
    for (const args of [
      smokeArgs({ dryRun: true }),
      promoteArgs({ dryRun: true }),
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
    const code = await executeOperation(smokeArgs({ expect: "not-a-semver", dryRun: true }), deps);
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
    assert.deepEqual(world.openSessionCalls, [1]);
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
    assert.equal(material.env.DATABASE_URL, undefined, "no database variable in the Workers path");
    assert.equal(material.env.AUTH_PEPPER, undefined, "secrets stay in the EdgeR vault, out of the env file");
    assert.equal(material.env.AI_MODEL, "model-x");
    assert.equal(material.env.S3_BUCKET, "bucket-x");
    assert.equal(material.env.CLOUD_TRIAL_ENABLED, undefined, "wrangler vars win and are omitted");
    assert.equal(material.env.PRICING_YEARLY_USD_CENTS, undefined, "wrangler vars win and are omitted");
    assert.equal(material.apiKey, API_KEY);
    assert.deepEqual(new Set(world.kvCalls), new Set<VaultGroup>([...ENV_GROUPS, "edger-workerd"]));
    const all = world.logs.join("\n");
    assert.ok(all.includes("1.2.3"));
    assert.ok(!all.includes("SENTINEL-CHILD"), "child stdout/stderr must never be logged");
    assert.ok(!all.includes(API_KEY));
    assert.ok(!all.includes("pepper-000"), "secret values never reach the logs");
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
    groups.billing.WRANGLER_OWNED = ["list"]; // wrangler-owned: ignored
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.equal(world.withFilesCalls.length, 1);
    const env = world.withFilesCalls[0].material.env;
    assert.equal(env.WRANGLER_OWNED, undefined, "wrangler vars win and stay out of the file");
    assert.equal(env.NOT_IN_MANIFEST, undefined);
    assert.equal(env.AI_MODEL, "model-x", "selected values still flow");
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
    const deps = makeDeps(world, { groups: { ...GROUPS, email: { CLOUDFLARE_ACCOUNT_ID: "account-x", OPS_ALERT_EMAIL: "" } } });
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
      groups["edger-workerd"] = edger;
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

  test("staging install reads only the staging key group", async () => {
    const checkout = fixtureCheckout();
    const world = freshWorld();
    const deps = makeDeps(world);
    const code = await executeOperation(installArgs({ checkout, env: "staging" }), deps);
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.deepEqual(world.kvCalls, ["edger-workerd-stg"]);
    assert.equal(world.specs[0].args[world.specs[0].args.indexOf("--env") + 1], "staging");
    assert.deepEqual(world.withFilesCalls[0].material.env, { DEPLOYMENT_ENV: "staging" });
    assert.equal(world.withFilesCalls[0].material.apiKey, "staging-key-000");
  });

  test("production install without a required var fails before the child, naming the var", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    delete groups.storage.S3_ENDPOINT;
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 1);
    assert.equal(world.specs.length, 0);
    assert.equal(world.withFilesCalls.length, 0);
    assert.ok(world.logs.join(" ").includes("S3_ENDPOINT"));
  });

  test("AI and admin keys in the vault stay out of the env file", async () => {
    const world = freshWorld();
    const groups = structuredClone(GROUPS);
    groups.ai = { ...groups.ai, AI_API_KEY: "ai-key-000", ADMIN_API_KEY: "admin-key-000" };
    const deps = makeDeps(world, { groups });
    const code = await executeOperation(installArgs({ checkout: fixtureCheckout() }), deps);
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.equal(world.withFilesCalls[0].material.env.AI_API_KEY, undefined);
    assert.equal(world.withFilesCalls[0].material.env.ADMIN_API_KEY, undefined);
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
    assert.equal(payload.envName, "production");
    assert.equal((payload.env as Record<string, unknown>).DEPLOYMENT_ENV, "production");
    assert.equal((payload.env as Record<string, unknown>).DATABASE_URL, undefined);
    const argv = [...conv.args, ...run.args];
    for (const arg of argv) {
      assert.ok(!arg.includes(API_KEY), "api key in WSL argv");
      assert.ok(!arg.includes("pepper-000"), "vault value in WSL argv");
    }
    assert.equal(world.withFilesCalls.length, 0, "no native private secret files on Windows");
    assert.ok(!world.logs.join(" ").includes("SENTINEL-WSL"));
    assert.equal(world.closed, 1);
  });

  test("a staging install keeps its environment on the way to WSL", async () => {
    const world = freshWorld();
    const code = await executeOperation(
      installArgs({ checkout: fixtureCheckout(), wslCheckout: WSL, env: "staging" }),
      wslDeps(world),
    );
    assert.equal(code, 0, JSON.stringify(world.logs));
    const payload = JSON.parse(world.specs[1].stdin as string) as { envName: string; env: Record<string, string> };
    assert.equal(payload.envName, "staging");
    assert.deepEqual(payload.env, { DEPLOYMENT_ENV: "staging" });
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
      assert.equal(f.headers["x-edger-worker-version"], undefined, "smoke always tests the live version");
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
    const code = await executeOperation(smokeArgs({ expect: undefined }), deps);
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
      const code = await executeOperation(smokeArgs({ expect: version }), deps);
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
    const code = await executeOperation(smokeArgs({ expect: undefined }), deps);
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

  test("staging smoke uses the staging worker, key group and health flags", async () => {
    const world = freshWorld();
    const fetcher = makeFetcher(world, (record) => {
      if (!record.url.includes("/api/admin/workers/pinar-stg/invoke")) {
        return new Response("", { status: 404 });
      }
      const suffix = record.url.slice(record.url.indexOf("/invoke") + "/invoke".length);
      if (suffix === "/api/health") {
        return new Response(healthBody("1.2.3", { hasEmail: false, hasAi: false, hasAssistant: false }), { status: 200 });
      }
      if (suffix === "/pricing") return new Response("<html></html>", { status: 200 });
      if (suffix === "/api/pricing") return new Response(publicPricingBody(), { status: 200 });
      if (suffix === "/releases/v1.2.3") return new Response("<html></html>", { status: 200 });
      if (suffix === "/api/agent-keys") return new Response("", { status: 401 });
      return new Response("", { status: 404 });
    });
    const code = await executeOperation(smokeArgs({ env: "staging" }), makeDeps(world, { fetcher }));
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.deepEqual(world.kvCalls, ["edger-workerd-stg"]);
    assert.ok(world.fetches.every((f) => f.url.includes("/api/admin/workers/pinar-stg/invoke")));
  });
});

describe("promote", () => {
  /** Stateful fake: the live version moves with every promote POST. */
  function promoteFetcher(
    world: World,
    options: {
      previous?: string;
      healthOverrides?: Record<string, unknown>;
      promoteStatus?: number;
      secondRead?: string;
      workersStatus?: number;
      /** What happens to each promote, in order; the rest answer 200. */
      answers?: ("lost-after" | "lost-before" | "proxy-error-after")[];
      /** The list of versions stops answering after this many reads. */
      readsBeforeFailure?: number;
    } = {},
  ): HttpFetcher {
    let current = options.previous ?? "1.2.2";
    let reads = 0;
    const answers = [...(options.answers ?? [])];
    return makeFetcher(world, (record) => {
      if (record.url === `${EDGER_URL}/api/admin/workers`) {
        reads += 1;
        if (reads > (options.readsBeforeFailure ?? Infinity)) throw new TypeError("connection reset RAW");
        if (options.workersStatus !== undefined && options.workersStatus !== 200) {
          return new Response("", { status: options.workersStatus });
        }
        const live = reads === 2 && options.secondRead !== undefined ? options.secondRead : current;
        return new Response(JSON.stringify({ workers: [{ name: "pinar", defaultVersion: live }] }), { status: 200 });
      }
      if (record.url.includes("/promote?version=")) {
        if (options.promoteStatus !== undefined && options.promoteStatus !== 200) {
          return new Response('{"error":"denied: RAW","code":"BAD_STATE"}', { status: options.promoteStatus });
        }
        const answer = answers.shift();
        if (answer === "lost-before") throw new TypeError("connection reset RAW");
        current = record.url.split("version=")[1] ?? current;
        if (answer === "lost-after") throw new TypeError("connection reset RAW");
        return new Response("", { status: answer === "proxy-error-after" ? 502 : 200 });
      }
      const suffix = record.url.slice(INVOKE_PREFIX.length);
      const routes: Record<string, { status: number; body: string }> = {
        "/api/health": { status: 200, body: healthBody(current, options.healthOverrides ?? {}) },
        "/pricing": { status: 200, body: "<html></html>" },
        "/api/pricing": { status: 200, body: publicPricingBody() },
        "/releases/v1.2.3": { status: 200, body: "<html></html>" },
        "/api/agent-keys": { status: 401, body: "" },
      };
      const route = routes[suffix] ?? { status: 404, body: "" };
      return new Response(route.body, { status: route.status });
    });
  }

  test("reads the current version, promotes, and smokes the live version", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: promoteFetcher(world) });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 0);
    assert.equal(world.fetches[0].method, "GET");
    assert.equal(world.fetches[0].url, `${EDGER_URL}/api/admin/workers`);
    assert.equal(world.fetches[0].headers["authorization"], `Bearer ${API_KEY}`);
    const promote = world.fetches[1];
    assert.equal(promote.method, "POST");
    assert.equal(promote.url, `${EDGER_URL}/api/admin/workers/pinar/promote?version=1.2.3`);
    assert.equal(promote.headers["authorization"], `Bearer ${API_KEY}`);
    assert.equal(promote.headers["content-type"], undefined);
    // Smoke ran against the live version (health, pricing, release, keys).
    assert.ok(world.fetches.some((f) => f.url === `${INVOKE_PREFIX}/api/health`));
    assert.ok(world.logs.some((line) => line.includes("promoted 1.2.3 (production)")));
    assert.equal(world.closed, 1, "one session for the promote and its smoke");
  });

  test("a smoke failure rolls back to the previous version and says migrations stay", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: promoteFetcher(world, { healthOverrides: { hasDb: false } }) });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 1);
    const promotes = world.fetches.filter((f) => f.url.includes("/promote?version="));
    assert.equal(promotes.length, 2);
    assert.equal(promotes[1].url, `${EDGER_URL}/api/admin/workers/pinar/promote?version=1.2.2`);
    assert.ok(world.logs.some((line) => line.includes("rolled back to 1.2.2")));
    assert.ok(world.logs.some((line) => line.includes("migrations are not rolled back")));
    assert.ok(world.logs.includes("health flag hasDb is not true"), "the operator sees why");
    assert.equal(world.openSessionCalls.length, 1, "the smoke uses the session of the promote");
  });

  const promoted = (world: World): string[] =>
    world.fetches.flatMap((f) => f.url.split("/promote?version=")[1] ?? []);

  for (const answer of ["lost-after", "proxy-error-after"] as const) {
    test(`a promote with its answer lost is still checked (${answer})`, async () => {
      const good = freshWorld();
      assert.equal(await executeOperation(promoteArgs(), makeDeps(good, { fetcher: promoteFetcher(good, { answers: [answer] }) })), 0);
      assert.deepEqual(promoted(good), ["1.2.3"]);
      assert.ok(good.logs.some((line) => line.includes("the live version is 1.2.3")));
      assert.ok(good.logs.includes("promoted 1.2.3 (production)"));

      const bad = freshWorld();
      const fetcher = promoteFetcher(bad, { answers: [answer], healthOverrides: { hasDb: false } });
      assert.equal(await executeOperation(promoteArgs(), makeDeps(bad, { fetcher })), 1);
      assert.deepEqual(promoted(bad), ["1.2.3", "1.2.2"], "the bad version is rolled back");
      assert.ok(!bad.logs.join(" ").includes("RAW"));
    });
  }

  test("a promote that never arrived says which version is live and changes nothing else", async () => {
    const world = freshWorld();
    const code = await executeOperation(promoteArgs(), makeDeps(world, { fetcher: promoteFetcher(world, { answers: ["lost-before"] }) }));
    assert.equal(code, 1);
    assert.deepEqual(promoted(world), ["1.2.3"]);
    assert.ok(world.logs.some((line) => line.includes("the live version is 1.2.2")));
    assert.ok(!world.fetches.some((f) => f.url.endsWith("/api/health")));
  });

  test("a promote and a list that both go unanswered leave the live version unknown, and say so", async () => {
    const world = freshWorld();
    const fetcher = promoteFetcher(world, { answers: ["lost-after"], readsBeforeFailure: 1 });
    assert.equal(await executeOperation(promoteArgs(), makeDeps(world, { fetcher })), 1);
    assert.ok(world.logs.some((line) => line.includes("the live version is unknown")));
    assert.ok(!world.logs.join(" ").includes("RAW"));
  });

  test("a rollback with its answer lost is confirmed by the list of versions", async () => {
    for (const [answer, outcome] of [["lost-after", "rolled back to 1.2.2: health responded"], ["lost-before", "rollback to 1.2.2 failed"]] as const) {
      const world = freshWorld();
      const healthOverrides = { hasDb: false };
      const fetcher = promoteFetcher(world, { answers: [undefined as never, answer], healthOverrides });
      assert.equal(await executeOperation(promoteArgs(), makeDeps(world, { fetcher })), 1);
      assert.ok(world.logs.some((line) => line.includes(outcome)), JSON.stringify(world.logs));
      assert.ok(world.logs.includes("migrations are not rolled back"));
    }
  });

  test("a version that was already live is not rolled back to itself", async () => {
    const world = freshWorld();
    const fetcher = promoteFetcher(world, { previous: "1.2.3", healthOverrides: { hasDb: false } });
    assert.equal(await executeOperation(promoteArgs(), makeDeps(world, { fetcher })), 1);
    assert.deepEqual(promoted(world), ["1.2.3"]);
    assert.ok(world.logs.some((line) => line.includes("no previous version to roll back to")));
  });

  test("no previous version: a smoke failure says there is no rollback", async () => {
    const world = freshWorld();
    const fetcher = makeFetcher(world, (record) => {
      if (record.url === `${EDGER_URL}/api/admin/workers`) {
        return new Response(
          JSON.stringify({ workers: [{ name: "pinar", version: "1.2.3", defaultVersion: null, staged: false, status: "live", namespace: "edger" }] }),
          { status: 200 },
        );
      }
      if (record.url.includes("/promote?version=")) return new Response("", { status: 200 });
      const suffix = record.url.slice(INVOKE_PREFIX.length);
      if (suffix === "/api/health") return new Response(healthBody("1.2.3", { hasDb: false }), { status: 200 });
      if (suffix === "/pricing") return new Response("<html></html>", { status: 200 });
      if (suffix === "/api/pricing") return new Response(publicPricingBody(), { status: 200 });
      if (suffix === "/api/agent-keys") return new Response("", { status: 401 });
      return new Response("", { status: 404 });
    });
    const deps = makeDeps(world, { fetcher });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 1);
    assert.equal(world.fetches.filter((f) => f.url.includes("/promote?version=")).length, 1);
    assert.ok(world.logs.some((line) => line.includes("no previous version to roll back to")));
    assert.ok(world.logs.some((line) => line.includes("migrations are not rolled back")));
  });

  test("a live version that changed after the promote is not rolled back", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: promoteFetcher(world, { healthOverrides: { hasDb: false }, secondRead: "1.2.9" }),
    });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 1);
    assert.equal(world.fetches.filter((f) => f.url.includes("/promote?version=")).length, 1);
    assert.ok(world.logs.some((line) => line.includes("live version changed")));
  });

  test("a failed promote is one-shot, status only, and runs no smoke", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: promoteFetcher(world, { promoteStatus: 500 }) });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 1);
    assert.deepEqual(promoted(world), ["1.2.3"], "one POST, never repeated");
    assert.equal(world.fetches.length, 3, "the list is read before and after a server error");
    assert.ok(!world.fetches.some((f) => f.url.includes("/invoke")));
    const all = world.logs.join("\n");
    assert.ok(all.includes("500"));
    assert.ok(!all.includes("denied"));
    assert.ok(!all.includes("BAD_STATE"));
  });

  test("a current-version read failure stops before the promote", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: promoteFetcher(world, { workersStatus: 503 }) });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 1);
    assert.equal(world.fetches.length, 1);
    assert.ok(world.logs.some((line) => line.includes("current version check failed: 503")));
  });

  test("production promote without --staging-checked is refused before any fetch", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: promoteFetcher(world) });
    const code = await executeOperation(promoteArgs({ stagingChecked: false }), deps);
    assert.equal(code, 2);
    assert.equal(world.fetches.length, 0);
    assert.equal(world.openSessionCalls.length, 0);
  });

  test("promote requires --version (exit 2)", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, { fetcher: promoteFetcher(world) });
    const code = await executeOperation(promoteArgs({ version: undefined }), deps);
    assert.equal(code, 2);
    assert.equal(world.fetches.length, 0);
  });
  test("unknown workers-list shapes stop before the promote", async () => {
    const bodies: Array<[string, string]> = [
      ["missing workers", "{}"],
      ["empty workers", JSON.stringify({ workers: [] })],
      ["other app only", JSON.stringify({ workers: [{ name: "pinar-stg", defaultVersion: "1.2.2" }] })],
      ["non-semver defaultVersion", JSON.stringify({ workers: [{ name: "pinar", defaultVersion: "not-semver" }] })],
      ["numeric defaultVersion", JSON.stringify({ workers: [{ name: "pinar", defaultVersion: 123 }] })],
      [
        "conflicting defaultVersion",
        JSON.stringify({
          workers: [
            { name: "pinar", defaultVersion: "1.2.2" },
            { name: "pinar", defaultVersion: "1.2.1" },
          ],
        }),
      ],
      ["non-JSON body", "SECRET-BODY"],
    ];
    for (const [label, body] of bodies) {
      const world = freshWorld();
      const fetcher = makeFetcher(world, (record) => {
        if (record.url === `${EDGER_URL}/api/admin/workers`) return new Response(body, { status: 200 });
        return new Response("", { status: 200 });
      });
      const code = await executeOperation(promoteArgs(), makeDeps(world, { fetcher }));
      assert.equal(code, 1, label);
      assert.equal(world.fetches.filter((f) => f.url.includes("/promote?version=")).length, 0, label);
      assert.ok(!world.logs.join("\n").includes("SECRET-BODY"), label);
    }
  });

  test("promote waits out initial 503s and does not roll back for them", async () => {
    const world = freshWorld();
    let clock = 0;
    const sleeps: number[] = [];
    let healthCalls = 0;
    const fetcher = makeFetcher(world, (record) => {
      if (record.url === `${EDGER_URL}/api/admin/workers`) {
        return new Response(JSON.stringify({ workers: [{ name: "pinar", defaultVersion: "1.2.2" }] }), { status: 200 });
      }
      if (record.url.includes("/promote?version=")) return new Response("", { status: 200 });
      if (record.url.endsWith("/api/health")) {
        healthCalls += 1;
        if (healthCalls <= 2) return new Response("", { status: 503 });
        return new Response(healthBody("1.2.3"), { status: 200 });
      }
      if (record.url.endsWith("/api/pricing")) return new Response(publicPricingBody(), { status: 200 });
      if (record.url.endsWith("/pricing")) return new Response("<html></html>", { status: 200 });
      if (record.url.endsWith("/releases/v1.2.3")) return new Response("<html></html>", { status: 200 });
      if (record.url.endsWith("/api/agent-keys")) return new Response("", { status: 401 });
      return new Response("", { status: 404 });
    });
    const deps = makeDeps(world, {
      fetcher,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 0, JSON.stringify(world.logs));
    assert.equal(healthCalls, 3);
    assert.deepEqual(sleeps, [2000, 2000]);
    assert.equal(world.fetches.filter((f) => f.url.includes("/promote?version=")).length, 1, "no rollback");
  });

  test("a package that answers another version is rolled back at once", async () => {
    const world = freshWorld();
    const sleeps: number[] = [];
    // The installed name of the previous version may differ from what its
    // build reports: the rollback only needs its health to answer.
    let current = "1.2.2-edger.1";
    const fetcher = makeFetcher(world, (record) => {
      if (record.url === `${EDGER_URL}/api/admin/workers`) {
        return new Response(JSON.stringify({ workers: [{ name: "pinar", defaultVersion: current }] }), { status: 200 });
      }
      if (record.url.includes("/promote?version=")) {
        current = record.url.split("version=")[1] ?? current;
        return new Response("", { status: 200 });
      }
      if (record.url.endsWith("/api/health")) return new Response(healthBody("1.2.2"), { status: 200 });
      return new Response("", { status: 404 });
    });
    const deps = makeDeps(world, {
      fetcher,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.equal(await executeOperation(promoteArgs(), deps), 1);
    assert.deepEqual(sleeps, []);
    assert.equal(current, "1.2.2-edger.1");
    assert.ok(world.logs.includes("health version does not match --expect"));
    assert.ok(world.logs.includes("rolled back to 1.2.2-edger.1: health responded"));
  });

  test("a 503 that never ends runs out the 120 s wait and rolls back", async () => {
    const world = freshWorld();
    let clock = 0;
    let healthCalls = 0;
    let current = "1.2.2";
    const fetcher = makeFetcher(world, (record) => {
      if (record.url === `${EDGER_URL}/api/admin/workers`) {
        return new Response(JSON.stringify({ workers: [{ name: "pinar", defaultVersion: current }] }), { status: 200 });
      }
      if (record.url.includes("/promote?version=")) {
        current = record.url.split("version=")[1] ?? current;
        return new Response("", { status: 200 });
      }
      if (record.url.endsWith("/api/health")) {
        healthCalls += 1;
        return new Response("", { status: 503 });
      }
      return new Response("", { status: 404 });
    });
    const deps = makeDeps(world, {
      fetcher,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    const code = await executeOperation(promoteArgs(), deps);
    assert.equal(code, 1);
    assert.ok(healthCalls > 60, "the smoke wait ran out its 120 s before rolling back");
    const promotes = world.fetches.filter((f) => f.url.includes("/promote?version="));
    assert.equal(promotes.length, 2);
    assert.equal(promotes[1].url, `${EDGER_URL}/api/admin/workers/pinar/promote?version=1.2.2`);
    assert.ok(world.logs.some((line) => line.includes("health did not respond")), "rollback confirmation logged");
  });

  test("a non-retryable health status is not waited out", async () => {
    const world = freshWorld();
    let healthCalls = 0;
    let current = "1.2.2";
    const fetcher = makeFetcher(world, (record) => {
      if (record.url === `${EDGER_URL}/api/admin/workers`) {
        return new Response(JSON.stringify({ workers: [{ name: "pinar", defaultVersion: current }] }), { status: 200 });
      }
      if (record.url.includes("/promote?version=")) {
        current = record.url.split("version=")[1] ?? current;
        return new Response("", { status: 200 });
      }
      if (record.url.endsWith("/api/health")) {
        healthCalls += 1;
        return new Response("", { status: 500 });
      }
      return new Response("", { status: 404 });
    });
    const code = await executeOperation(promoteArgs(), makeDeps(world, { fetcher }));
    assert.equal(code, 1);
    // One smoke attempt (no wait on 500) plus one post-rollback confirmation.
    assert.equal(healthCalls, 2);
    assert.ok(world.logs.some((line) => line.includes("health did not respond")));
    assert.equal(world.fetches.filter((f) => f.url.includes("/promote?version=")).length, 2, "rollback still runs");
  });

  test("a standalone smoke does not wait on a 503", async () => {
    const world = freshWorld();
    const deps = makeDeps(world, {
      fetcher: smokeFetcher(world, { "/api/health": { status: 503, body: "" } }),
    });
    assert.equal(await executeOperation(smokeArgs(), deps), 1);
    assert.equal(world.fetches.length, 1, "single health attempt");
  });

  test("an interrupt after the promote says the new version stayed live", async () => {
    const world = freshWorld();
    const controller = new AbortController();
    const fetcher = makeFetcher(world, (record) => {
      if (record.url === `${EDGER_URL}/api/admin/workers`) {
        return new Response(JSON.stringify({ workers: [{ name: "pinar", defaultVersion: "1.2.2" }] }), { status: 200 });
      }
      if (record.url.includes("/promote?version=")) return new Response("", { status: 200 });
      if (record.url.endsWith("/api/health")) {
        controller.abort("SIGINT");
        throw new Error("aborted");
      }
      return new Response("", { status: 404 });
    });
    const code = await executeOperation(promoteArgs(), makeDeps(world, { fetcher, signal: controller.signal }));
    assert.equal(code, 130);
    assert.ok(
      world.logs.some((line) =>
        line.includes("interrupted after promote: 1.2.3 remained live without verification (previous: 1.2.2)"),
      ),
      JSON.stringify(world.logs),
    );
    assert.ok(world.logs.includes("interrupted"));
  });

});
