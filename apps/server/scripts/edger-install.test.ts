import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  adminEndpoint,
  loadWranglerEnv,
  NON_SECRET_ENV_KEYS,
  parseEnvFile,
  parseInstallArgs,
  readApiKey,
  redactSecrets,
  runEdgerInstall,
  type RunOptions,
} from "./edger-install";

declare const Bun: {
  YAML: { parse: (text: string) => unknown };
};

const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REAL_WRANGLER = join(SERVER_DIR, "wrangler.jsonc");

const STAGING_ENV_FILE = "DEPLOYMENT_ENV=staging\n";
const PRODUCTION_ENV_FILE = [
  "DEPLOYMENT_ENV=production",
  "AI_MODEL=model-x",
  "S3_BUCKET=pinar-prod",
  "S3_ENDPOINT=https://s3.example.test",
  "S3_REGION=auto",
  "CLOUDFLARE_ACCOUNT_ID=1427e570ac9806fcc2626c20e0d38b3d",
].join("\n");

interface Capture {
  body: Uint8Array | null;
  headers: Record<string, string>;
  method: string;
  url: string;
}

function fakeFetch(
  captures: Capture[],
  respond: (capture: Capture) => { body?: string; status?: number },
): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    const body =
      init?.body === undefined || init?.body === null
        ? null
        : new Uint8Array(init.body as unknown as ArrayLike<number>);
    const capture: Capture = {
      body,
      headers,
      method: init?.method ?? "GET",
      url: String(input),
    };
    captures.push(capture);
    const result = respond(capture);
    return new Response(result.body ?? "", { status: result.status ?? 200 });
  };
}

function okByUrl(capture: Capture): { status: number } {
  if (capture.url.includes("/inspect")) return { status: 200 };
  if (capture.url.includes("/install")) return { status: 201 };
  return { status: 200 };
}

interface Fixture {
  area: string;
  envFile: string;
  keyFile: string;
  rootDir: string;
  tempParent: string;
}

function installFixture(): Fixture {
  const area = mkdtempSync(join(tmpdir(), "pinar-edger-install-test-"));
  const rootDir = join(area, "root");
  mkdirSync(join(rootDir, "apps/server/dist/server/.vite"), { recursive: true });
  mkdirSync(join(rootDir, "apps/server/dist/client"), { recursive: true });
  mkdirSync(join(rootDir, "apps/server/migrations"), { recursive: true });
  writeFileSync(join(rootDir, "package.json"), JSON.stringify({ name: "pinar", version: "9.9.9" }));
  writeFileSync(join(rootDir, "apps/server/wrangler.jsonc"), readFileSync(REAL_WRANGLER, "utf8"));
  writeFileSync(join(rootDir, "apps/server/dist/server/index.js"), "export default {};\n");
  writeFileSync(join(rootDir, "apps/server/dist/server/assets.js"), "// chunk\n");
  writeFileSync(
    join(rootDir, "apps/server/dist/server/wrangler.json"),
    JSON.stringify({ compatibility_date: "2026-08-16", compatibility_flags: ["nodejs_compat"] }),
  );
  writeFileSync(join(rootDir, "apps/server/dist/server/.vite/manifest.json"), "{}\n");
  writeFileSync(join(rootDir, "apps/server/dist/client/index.html"), "<html></html>\n");
  writeFileSync(join(rootDir, "apps/server/migrations/0001_initial.sql"), "select 1;\n");
  writeFileSync(join(rootDir, "apps/server/migrations/notes.txt"), "not sql\n");
  const keyFile = join(area, "api-key");
  writeFileSync(keyFile, "test-api-key-123\n", { mode: 0o600 });
  const envFile = join(area, "env");
  const tempParent = join(area, "tmp");
  mkdirSync(tempParent);
  return { area, envFile, keyFile, rootDir, tempParent };
}

function writeEnvFile(fixture: Fixture, content: string): void {
  writeFileSync(fixture.envFile, content, { mode: 0o600 });
}

interface RunOutcome {
  code: number;
  lines: string[];
}

async function run(
  fixture: Fixture,
  argv: string[],
  fetchImpl: typeof fetch,
  extra: Partial<RunOptions> = {},
): Promise<RunOutcome> {
  const lines: string[] = [];
  const code = await runEdgerInstall(argv, {
    fetch: fetchImpl,
    log: (line) => {
      lines.push(line);
    },
    rootDir: fixture.rootDir,
    tempParent: fixture.tempParent,
    ...extra,
  });
  return { code, lines };
}

function stagingArgs(fixture: Fixture, extra: string[] = []): string[] {
  return [
    "--url",
    "https://stg.pinar.dev",
    "--env",
    "staging",
    "--env-file",
    fixture.envFile,
    "--api-key-file",
    fixture.keyFile,
    "--no-build",
    ...extra,
  ];
}

function productionArgs(fixture: Fixture, extra: string[] = []): string[] {
  return [
    "--url",
    "https://pinar.dev",
    "--env",
    "production",
    "--env-file",
    fixture.envFile,
    "--api-key-file",
    fixture.keyFile,
    "--no-build",
    ...extra,
  ];
}

function noTempLeftovers(fixture: Fixture): void {
  const leftovers = readdirSync(fixture.tempParent).filter((name) =>
    name.startsWith("pinar-edger-install-"),
  );
  assert.deepEqual(leftovers, []);
}

function unzipEntry(zipFile: string, entry: string): string {
  return execFileSync("unzip", ["-p", zipFile, entry], { encoding: "utf8" });
}
function unzipList(zipFile: string): string {
  return execFileSync("unzip", ["-l", zipFile], { encoding: "utf8" });
}
const POSIX_FILE_MODES = { skip: process.platform === "win32" };

describe("parseInstallArgs", () => {
  test("parses the staging form", () => {
    assert.deepEqual(
      parseInstallArgs(["--url", "https://stg.pinar.dev", "--env", "staging", "--env-file", "env.txt"]),
      { build: true, env: "staging", envFile: "env.txt", noPromote: false, url: "https://stg.pinar.dev" },
    );
  });
  test("parses --flag=value forms and the booleans", () => {
    const args = parseInstallArgs([
      "--url=https://pinar.dev",
      "--env=production",
      "--env-file=env.txt",
      "--api-key-file=key.txt",
      "--version=1.2.3-rc.1",
      "--no-build",
      "--no-promote",
    ]);
    assert.equal(args.build, false);
    assert.equal(args.env, "production");
    assert.equal(args.noPromote, true);
    assert.equal(args.apiKeyFile, "key.txt");
    assert.equal(args.version, "1.2.3-rc.1");
  });
  test("rejects a non-http(s), relative or credentialed url", () => {
    for (const url of ["ftp://stg.pinar.dev", "stg.pinar.dev", "https://user:pass@stg.pinar.dev"]) {
      assert.throws(
        () => parseInstallArgs(["--url", url, "--env", "staging", "--env-file", "env.txt"]),
        /--url must be an absolute http\(s\) URL without credentials/,
      );
    }
  });
  test("rejects an unknown --env and a non-semver --version", () => {
    assert.throws(
      () => parseInstallArgs(["--url", "https://stg.pinar.dev", "--env", "prod", "--env-file", "env.txt"]),
      /--env must be staging or production/,
    );
    assert.throws(
      () =>
        parseInstallArgs(["--url", "https://stg.pinar.dev", "--env", "staging", "--env-file", "env.txt", "--version", "1.2"]),
      /--version must be a semver/,
    );
  });
  test("requires url, env and env-file and rejects unknown flags", () => {
    assert.throws(() => parseInstallArgs(["--env", "staging", "--env-file", "e.txt"]), /--url is required/);
    assert.throws(
      () => parseInstallArgs(["--url", "https://stg.pinar.dev", "--env-file", "e.txt"]),
      /--env is required/,
    );
    assert.throws(
      () => parseInstallArgs(["--url", "https://stg.pinar.dev", "--env", "staging"]),
      /--env-file is required/,
    );
    assert.throws(
      () =>
        parseInstallArgs(["--url", "https://stg.pinar.dev", "--env", "staging", "--env-file", "e.txt", "--bogus"]),
      /unknown argument: --bogus/,
    );
  });
  test("parses --artifact-dir and disables the build", () => {
    const area = mkdtempSync(join(tmpdir(), "pinar-edger-artifact-test-"));
    try {
      mkdirSync(join(area, "server"), { recursive: true });
      writeFileSync(join(area, "server/index.js"), "export default {};\n");
      const args = parseInstallArgs([
        "--url",
        "https://stg.pinar.dev",
        "--env",
        "staging",
        "--env-file",
        "env.txt",
        "--artifact-dir",
        area,
      ]);
      assert.equal(args.artifactDir, area);
      assert.equal(args.build, false);
    } finally {
      rmSync(area, { recursive: true, force: true });
    }
  });
  test("rejects --artifact-dir without server/index.js", () => {
    const area = mkdtempSync(join(tmpdir(), "pinar-edger-artifact-test-"));
    try {
      writeFileSync(join(area, "server.js"), "export default {};\n");
      assert.throws(
        () =>
          parseInstallArgs([
            "--url",
            "https://stg.pinar.dev",
            "--env",
            "staging",
            "--env-file",
            "env.txt",
            "--artifact-dir",
            area,
          ]),
        new RegExp(`--artifact-dir ${area} has no server/index\\.js`),
      );
    } finally {
      rmSync(area, { recursive: true, force: true });
    }
  });
});

describe("parseEnvFile", () => {
  test("skips comments and blanks, keeps the value to the end of the line", () => {
    assert.deepEqual([...parseEnvFile("# comment\n\nA=1\nB= spaced # kept\n").entries()], [
      ["A", "1"],
      ["B", " spaced # kept"],
    ]);
  });
  test("a later line with the same key wins", () => {
    assert.deepEqual([...parseEnvFile("A=1\nA=2\n").entries()], [["A", "2"]]);
  });
  test("rejects a line without = without echoing it", () => {
    assert.throws(() => parseEnvFile("JUSTAKEY"), /invalid line in env file: line 1/);
    assert.throws(() => parseEnvFile("A=1\nJUSTAKEY\n"), /invalid line in env file: line 2/);
  });
});

describe("readApiKey", () => {
  let area: string;
  beforeEach(() => {
    area = mkdtempSync(join(tmpdir(), "pinar-edger-key-"));
  });
  afterEach(() => {
    rmSync(area, { recursive: true, force: true });
  });
  test("reads a 0600 file (POSIX file modes)", POSIX_FILE_MODES, () => {
    const file = join(area, "key");
    writeFileSync(file, " file-key \n", { mode: 0o600 });
    assert.equal(readApiKey(file, {}), "file-key");
  });
  test("rejects a 0644 file (POSIX file modes)", POSIX_FILE_MODES, () => {
    const file = join(area, "key");
    writeFileSync(file, "file-key\n");
    assert.throws(() => readApiKey(file, {}), new RegExp(`${file} must be mode 0600`));
  });
  test("falls back to EDGER_API_KEY and requires one", () => {
    assert.equal(readApiKey(undefined, { EDGER_API_KEY: " env-key " }), "env-key");
    assert.throws(() => readApiKey(undefined, {}), /api key is required: --api-key-file or EDGER_API_KEY/);
  });
});

describe("redactSecrets", () => {
  test("replaces every occurrence, longest first", () => {
    assert.equal(redactSecrets("a sk_live_12345 and sk_live_12345 again", ["sk_live_12345"]), "a <redacted> and <redacted> again");
    assert.equal(redactSecrets("the token xab12y end", ["ab12", "xab12y"]), "the token <redacted> end");
    assert.equal(redactSecrets("abc ab and ", ["", "ab", " "]), "abc ab and ");
  });
  test("model names are not secrets", () => {
    for (const key of ["AI_MODEL", "AI_EMBEDDING_MODEL", "ASSISTANT_CHAIN"]) assert.ok(NON_SECRET_ENV_KEYS.has(key), key);
    assert.ok(!NON_SECRET_ENV_KEYS.has("AI_GATEWAY_API_KEY"));
  });
});

describe("loadWranglerEnv", () => {
  test("staging vars and required secret names come from wrangler.jsonc", () => {
    const env = loadWranglerEnv(resolve(SERVER_DIR, "..", ".."), "staging");
    assert.equal(env.vars.DEPLOYMENT_ENV, "staging");
    assert.equal(env.vars.CLOUD_TRIAL_ENABLED, "true");
    assert.deepEqual(env.required, ["AUTH_PEPPER", "EXTENSION_ORIGIN", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]);
  });
  test("production required includes the origin secret", () => {
    const env = loadWranglerEnv(resolve(SERVER_DIR, "..", ".."), "production");
    assert.equal(env.vars.DEPLOYMENT_ENV, "production");
    assert.ok(env.required.includes("CLOUDFLARE_ORIGIN_SECRET"));
  });
});

describe("adminEndpoint", () => {
  test("joins the endpoint onto the base without a trailing slash", () => {
    assert.equal(
      adminEndpoint("https://stg.pinar.dev", "/api/admin/workers/install"),
      "https://stg.pinar.dev/api/admin/workers/install",
    );
    assert.equal(
      adminEndpoint("https://stg.pinar.dev/", "/api/admin/workers/install"),
      "https://stg.pinar.dev/api/admin/workers/install",
    );
    assert.equal(
      adminEndpoint("https://stg.pinar.dev/apps", "/api/admin/workers/install"),
      "https://stg.pinar.dev/apps/api/admin/workers/install",
    );
  });
});

describe("runEdgerInstall", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = installFixture();
  });
  afterEach(() => {
    rmSync(fixture.area, { recursive: true, force: true });
  });

  test("inspects, installs staged and promotes for staging (POSIX file modes)", POSIX_FILE_MODES, async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(fixture, stagingArgs(fixture, ["--version", "1.2.3"]), fakeFetch(captures, okByUrl));
    assert.equal(code, 0);
    assert.equal(captures.length, 3);
    assert.equal(captures[0].url, "https://stg.pinar.dev/api/admin/workers/inspect");
    assert.equal(captures[1].url, "https://stg.pinar.dev/api/admin/workers/install?staged=true");
    assert.equal(captures[0].headers["authorization"], "Bearer test-api-key-123");
    assert.equal(captures[0].headers["content-type"], "application/zip");
    assert.equal(captures[0].body![0], 0x50);
    assert.equal(captures[2].url, "https://stg.pinar.dev/api/admin/workers/pinar-stg/promote?version=1.2.3");
    const zipFile = join(fixture.area, "captured.zip");
    writeFileSync(zipFile, captures[0].body!);
    const list = unzipList(zipFile);
    assert.ok(list.includes("manifest.yaml"));
    assert.ok(list.includes("wrangler.json"));
    assert.ok(list.includes("server/index.js"));
    assert.ok(list.includes("client/index.html"));
    assert.ok(list.includes("migrations/0001_initial.sql"));
    assert.ok(!list.includes("server/wrangler.json"));
    assert.ok(!list.includes(".vite"));
    assert.ok(!list.includes("notes.txt"));
    const manifest = Bun.YAML.parse(unzipEntry(zipFile, "manifest.yaml")) as Record<string, unknown>;
    assert.equal(manifest.name, "pinar-stg");
    assert.equal(manifest.version, "1.2.3");
    assert.deepEqual(manifest.hosts, ["stg.pinar.dev"]);
    assert.equal("env" in manifest, false);
    assert.deepEqual(manifest.allowNet, ["api.stripe.com:443"]);
    const wrangler = JSON.parse(unzipEntry(zipFile, "wrangler.json")) as Record<string, unknown>;
    assert.equal(wrangler.main, "server/index.js");
    assert.equal(wrangler.name, "pinar-stg");
    assert.deepEqual(wrangler.d1_databases, [
      { binding: "DB", database_id: "pinar-stg", migrations_dir: "migrations" },
    ]);
    assert.deepEqual(wrangler.r2_buckets, [{ binding: "PINAR_BUCKET", bucket_name: "pinar-stg" }]);
    assert.deepEqual((wrangler.vars as Record<string, string>).DEPLOYMENT_ENV, "staging");
    assert.deepEqual(lines, ["installed pinar-stg@1.2.3 (staged)", "promoted pinar-stg@1.2.3"]);
    noTempLeftovers(fixture);
  });

  test("a refused inspect stops everything before the install", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      stagingArgs(fixture, ["--version", "1.2.3"]),
      fakeFetch(captures, (capture) =>
        capture.url.includes("/inspect")
          ? { status: 422, body: '{"code":"INVALID_PACKAGE","error":"echo SECRET-BODY"}' }
          : okByUrl(capture),
      ),
    );
    assert.equal(code, 1);
    assert.equal(captures.length, 1, "only the inspect ran");
    assert.deepEqual(lines, ["inspect failed: 422 INVALID_PACKAGE"]);
    noTempLeftovers(fixture);
  });

  test("an inspect that answers 201 is also refused", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      stagingArgs(fixture),
      fakeFetch(captures, (capture) => (capture.url.includes("/inspect") ? { status: 201 } : okByUrl(capture))),
    );
    assert.equal(code, 1);
    assert.equal(captures.length, 1);
    assert.deepEqual(lines, ["inspect failed: 201"]);
  });

  test("skips promote with --no-promote (POSIX file modes)", POSIX_FILE_MODES, async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      stagingArgs(fixture, ["--version", "1.2.3", "--no-promote"]),
      fakeFetch(captures, okByUrl),
    );
    assert.equal(code, 0);
    assert.equal(captures.length, 2);
    assert.deepEqual(lines, [
      "installed pinar-stg@1.2.3 (staged)",
      `not promoted (--no-promote): test it at https://stg.pinar.dev/api/admin/workers/pinar-stg/invoke/<path> with headers x-edger-worker-version: 1.2.3 and x-edger-control-authorization: Bearer <key with workers:invoke>`,
    ]);
    noTempLeftovers(fixture);
  });

  test("defaults the version to the root package.json (POSIX file modes)", POSIX_FILE_MODES, async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(fixture, stagingArgs(fixture), fakeFetch(captures, okByUrl));
    assert.equal(code, 0);
    assert.equal(captures[2].url, "https://stg.pinar.dev/api/admin/workers/pinar-stg/promote?version=9.9.9");
    assert.deepEqual(lines, ["installed pinar-stg@9.9.9 (staged)", "promoted pinar-stg@9.9.9"]);
  });

  test("reports a non-2xx install with the json code and never the body", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      stagingArgs(fixture, ["--version", "1.2.3"]),
      fakeFetch(captures, (capture) =>
        capture.url.includes("/install")
          ? { status: 409, body: '{"code":"DEPLOY_PUBLIC_VERSION_IMMUTABLE","message":"echo S3CRET-BODY-12345"}' }
          : okByUrl(capture),
      ),
    );
    assert.equal(code, 1);
    assert.equal(captures.length, 2);
    assert.deepEqual(lines, ["install failed: 409 DEPLOY_PUBLIC_VERSION_IMMUTABLE"]);
  });

  test("keeps a base url prefix on every endpoint", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      [
        "--url",
        "https://stg.pinar.dev/apps",
        "--env",
        "staging",
        "--env-file",
        fixture.envFile,
        "--api-key-file",
        fixture.keyFile,
        "--no-build",
        "--version",
        "1.2.3",
        "--no-promote",
      ],
      fakeFetch(captures, okByUrl),
    );
    assert.equal(code, 0);
    assert.equal(captures[0].url, "https://stg.pinar.dev/apps/api/admin/workers/inspect");
    assert.equal(captures[1].url, "https://stg.pinar.dev/apps/api/admin/workers/install?staged=true");
    assert.ok(lines[1].includes("https://stg.pinar.dev/apps/api/admin/workers/pinar-stg/invoke/"));
  });

  test("never prints the api key or the env values", async () => {
    writeEnvFile(fixture, PRODUCTION_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      productionArgs(fixture, ["--version", "1.0.0"]),
      fakeFetch(captures, okByUrl),
      { releaseProblems: () => ({ problems: [], tag: "v1.0.0", version: "1.0.0" }) },
    );
    assert.equal(code, 0);
    for (const line of lines) {
      assert.ok(!line.includes("test-api-key-123"));
      assert.ok(!line.includes("https://s3.example.test"));
    }
    noTempLeftovers(fixture);
  });

  test("production with a clean release check installs pinar without r2_buckets", async () => {
    writeEnvFile(fixture, PRODUCTION_ENV_FILE);
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      productionArgs(fixture, ["--version", "1.0.0"]),
      fakeFetch(captures, okByUrl),
      { releaseProblems: () => ({ problems: [], tag: "v1.0.0", version: "1.0.0" }) },
    );
    assert.equal(code, 0);
    assert.equal(captures[1].url, "https://pinar.dev/api/admin/workers/install?staged=true");
    assert.equal(captures[2].url, "https://pinar.dev/api/admin/workers/pinar/promote?version=1.0.0");
    const zipFile = join(fixture.area, "captured.zip");
    writeFileSync(zipFile, captures[0].body!);
    const manifest = Bun.YAML.parse(unzipEntry(zipFile, "manifest.yaml")) as Record<string, unknown>;
    assert.equal(manifest.name, "pinar");
    assert.deepEqual(manifest.hosts, ["pinar.dev", "www.pinar.dev"]);
    assert.deepEqual(manifest.allowNet, [
      "s3.example.test:443",
      "api.cloudflare.com:443",
      "api.stripe.com:443",
      "ai-gateway.vercel.sh:443",
    ]);
    const wrangler = JSON.parse(unzipEntry(zipFile, "wrangler.json")) as Record<string, unknown>;
    assert.equal("r2_buckets" in wrangler, false);
    assert.deepEqual(wrangler.d1_databases, [
      { binding: "DB", database_id: "pinar", migrations_dir: "migrations" },
    ]);
    assert.deepEqual((wrangler.vars as Record<string, string>).AI_MODEL, "model-x");
    assert.deepEqual(lines, ["installed pinar@1.0.0 (staged)", "promoted pinar@1.0.0"]);
  });

  test("refuses production when releaseProblems reports, before anything else", async () => {
    writeEnvFile(fixture, PRODUCTION_ENV_FILE);
    rmSync(join(fixture.rootDir, "apps/server/dist/server"), { recursive: true, force: true });
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      productionArgs(fixture),
      fakeFetch(captures, okByUrl),
      {
        releaseProblems: () => ({
          problems: ["HEAD is not on v9.9.9 (no tag)."],
          tag: "v9.9.9",
          version: "9.9.9",
        }),
      },
    );
    assert.equal(code, 1);
    assert.equal(captures.length, 0);
    assert.ok(lines.some((line) => line === "edger:install: production release check failed:"));
    assert.ok(!lines.some((line) => line.includes("dist/server/index.js is missing")));
  });

  test("staging never calls the release check", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    let calls = 0;
    const { code } = await run(fixture, stagingArgs(fixture), fakeFetch([], okByUrl), {
      releaseProblems: () => {
        calls += 1;
        return { problems: [], tag: "v9.9.9", version: "9.9.9" };
      },
    });
    assert.equal(code, 0);
    assert.equal(calls, 0);
  });

  test("requires dist/server with --no-build", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    rmSync(join(fixture.rootDir, "apps/server/dist/server"), { recursive: true, force: true });
    const captures: Capture[] = [];
    const { code, lines } = await run(fixture, stagingArgs(fixture), fakeFetch(captures, okByUrl));
    assert.equal(code, 1);
    assert.equal(captures.length, 0);
    assert.deepEqual(lines, ["dist/server/index.js is missing; run bun run build"]);
  });

  test("--artifact-dir installs from the given directory, never building", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    const artifactDir = join(fixture.area, "artifact");
    mkdirSync(join(artifactDir, "server"), { recursive: true });
    mkdirSync(join(artifactDir, "client"), { recursive: true });
    mkdirSync(join(artifactDir, "migrations"), { recursive: true });
    writeFileSync(join(artifactDir, "server/index.js"), "export default {};\n");
    writeFileSync(
      join(artifactDir, "server/wrangler.json"),
      JSON.stringify({ compatibility_date: "2026-08-16", compatibility_flags: ["nodejs_compat"] }),
    );
    writeFileSync(join(artifactDir, "server/extra.txt"), "platform-proof\n");
    writeFileSync(join(artifactDir, "client/index.html"), "<html></html>\n");
    writeFileSync(join(artifactDir, "migrations/0001_initial.sql"), "select 1;\n");
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      [
        "--url",
        "https://stg.pinar.dev",
        "--env",
        "staging",
        "--env-file",
        fixture.envFile,
        "--api-key-file",
        fixture.keyFile,
        "--version",
        "1.2.3",
        "--artifact-dir",
        artifactDir,
      ],
      fakeFetch(captures, okByUrl),
    );
    assert.equal(code, 0);
    assert.equal(captures.length, 3);
    const zipFile = join(fixture.area, "captured-artifact.zip");
    writeFileSync(zipFile, captures[0].body!);
    assert.ok(unzipList(zipFile).includes("server/extra.txt"));
    assert.ok(unzipList(zipFile).includes("migrations/0001_initial.sql"));
    assert.deepEqual(lines, ["installed pinar-stg@1.2.3 (staged)", "promoted pinar-stg@1.2.3"]);
  });

  test("rejects a 0644 env file", async () => {
    writeFileSync(fixture.envFile, STAGING_ENV_FILE);
    const { code, lines } = await run(fixture, stagingArgs(fixture), fakeFetch([], okByUrl));
    assert.equal(code, 1);
    assert.deepEqual(lines, [`${fixture.envFile} must be mode 0600`]);
  });

  test("rejects an unknown key, a wrangler var and a secret value in the env file", async () => {
    writeEnvFile(fixture, `${STAGING_ENV_FILE}NOPE=1\n`);
    let result = await run(fixture, stagingArgs(fixture), fakeFetch([], okByUrl));
    assert.equal(result.code, 1);
    assert.deepEqual(result.lines, ["unknown key in env file: NOPE"]);

    writeEnvFile(fixture, `${STAGING_ENV_FILE}CLOUD_TRIAL_ENABLED=false\n`);
    result = await run(fixture, stagingArgs(fixture), fakeFetch([], okByUrl));
    assert.equal(result.code, 1);
    assert.deepEqual(result.lines, [
      "CLOUD_TRIAL_ENABLED comes from wrangler.jsonc vars; remove it from the env file",
    ]);

    writeEnvFile(fixture, `${STAGING_ENV_FILE}AUTH_PEPPER=pepper-secret-000\n`);
    const captures: Capture[] = [];
    result = await run(fixture, stagingArgs(fixture), fakeFetch(captures, okByUrl));
    assert.equal(result.code, 1);
    assert.equal(captures.length, 0);
    assert.deepEqual(result.lines, ["secret AUTH_PEPPER must not carry a value in the env file"]);
    assert.ok(!result.lines.some((line) => line.includes("pepper-secret-000")));
  });

  test("rejects DATABASE_URL in the env file: it no longer exists", async () => {
    writeEnvFile(fixture, `${STAGING_ENV_FILE}DATABASE_URL=https://db.example.invalid\n`);
    const { code, lines } = await run(fixture, stagingArgs(fixture), fakeFetch([], okByUrl));
    assert.equal(code, 1);
    assert.deepEqual(lines, ["unknown key in env file: DATABASE_URL"]);
  });

  test("production without a required var fails before any fetch, naming the var", async () => {
    writeEnvFile(fixture, PRODUCTION_ENV_FILE.replace("\nS3_ENDPOINT=https://s3.example.test", ""));
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      productionArgs(fixture),
      fakeFetch(captures, okByUrl),
      { releaseProblems: () => ({ problems: [], tag: "v1.0.0", version: "1.0.0" }) },
    );
    assert.equal(code, 1);
    assert.equal(captures.length, 0);
    assert.deepEqual(lines, ["missing required var: S3_ENDPOINT"]);
  });

  test("rejects a DEPLOYMENT_ENV that does not match --env", async () => {
    writeEnvFile(fixture, "DEPLOYMENT_ENV=production\n");
    const { code, lines } = await run(fixture, stagingArgs(fixture), fakeFetch([], okByUrl));
    assert.equal(code, 1);
    assert.deepEqual(lines, ["DEPLOYMENT_ENV in env file does not match --env"]);
  });

  test("an error field that echoes a secret is never printed", async () => {
    writeEnvFile(fixture, STAGING_ENV_FILE);
    writeFileSync(fixture.keyFile, "FAKE_API_SENTINEL", { mode: 0o600 });
    const captures: Capture[] = [];
    const { code, lines } = await run(
      fixture,
      stagingArgs(fixture, ["--version", "1.2.3"]),
      fakeFetch(captures, (capture) =>
        capture.url.includes("/inspect")
          ? { status: 400, body: JSON.stringify({ error: "invalid FAKE_API_SENTINEL" }) }
          : okByUrl(capture),
      ),
    );
    assert.equal(code, 1);
    assert.equal(captures.length, 1);
    assert.deepEqual(lines, ["inspect failed: 400"]);
  });
});
