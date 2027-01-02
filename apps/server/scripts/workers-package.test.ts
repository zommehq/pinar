import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import {
  assembleWorkersVars,
  assertProductionRequiredVars,
  createWorkersPackage,
  PRODUCTION_SECRET_NAMES,
  PRODUCTION_EXTRA_VAR_NAMES,
  readCompatibility,
  secretNamesFor,
  workersManifest,
  workersManifestYaml,
  workersWranglerJson,
  WORKERS_ENV,
} from "./workers-package";

declare const Bun: {
  YAML: { parse: (text: string) => unknown };
};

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

const WRANGLER_VARS_PRODUCTION: Record<string, string> = {
  DEPLOYMENT_ENV: "production",
  CLOUD_TRIAL_ENABLED: "true",
  PRICING_YEARLY_USD_CENTS: "2900",
};
const WRANGLER_VARS_STAGING: Record<string, string> = {
  DEPLOYMENT_ENV: "staging",
  CLOUD_TRIAL_ENABLED: "true",
  PRICING_YEARLY_USD_CENTS: "2900",
};

describe("identity table", () => {
  test("production pins name, hosts and database_id", () => {
    assert.equal(WORKERS_ENV.production.name, "pinar");
    assert.equal(WORKERS_ENV.production.databaseId, "pinar");
    assert.deepEqual(WORKERS_ENV.production.hosts, ["pinar.dev", "www.pinar.dev"]);
    assert.equal(WORKERS_ENV.production.r2Bucket, undefined);
  });

  test("staging pins name, host, database_id and bucket_name", () => {
    assert.equal(WORKERS_ENV.staging.name, "pinar-stg");
    assert.equal(WORKERS_ENV.staging.databaseId, "pinar-stg");
    assert.deepEqual(WORKERS_ENV.staging.hosts, ["stg.pinar.dev"]);
    assert.equal(WORKERS_ENV.staging.r2Bucket, "pinar-stg");
  });

  test("secret lists are closed per environment", () => {
    assert.deepEqual(secretNamesFor("production"), [
      "AI_GATEWAY_API_KEY",
      "AUTH_PEPPER",
      "CLOUDFLARE_EMAIL_API_TOKEN",
      "CLOUDFLARE_ORIGIN_SECRET",
      "EXTENSION_ORIGIN",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
    ]);
    assert.deepEqual(secretNamesFor("staging"), [
      "AUTH_PEPPER",
      "EXTENSION_ORIGIN",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
    ]);
  });
});

describe("assembleWorkersVars", () => {
  test("production adds closed extra vars over the wrangler vars", () => {
    const vars = assembleWorkersVars(
      "production",
      WRANGLER_VARS_PRODUCTION,
      new Map([
        ["DEPLOYMENT_ENV", "production"],
        ["AI_MODEL", "model-x"],
        ["S3_ENDPOINT", "https://s3.example.test"],
        ["OPS_ALERT_EMAIL", ""],
      ]),
    );
    assert.equal(vars.AI_MODEL, "model-x");
    assert.equal(vars.S3_ENDPOINT, "https://s3.example.test");
    assert.equal(vars.DEPLOYMENT_ENV, "production");
    assert.equal("OPS_ALERT_EMAIL" in vars, false, "empty values stay out");
  });

  test("a secret name carrying a value never enters vars", () => {
    assert.throws(
      () =>
        assembleWorkersVars(
          "production",
          WRANGLER_VARS_PRODUCTION,
          new Map([
            ["DEPLOYMENT_ENV", "production"],
            ["STRIPE_SECRET_KEY", "sk-live-000"],
          ]),
        ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, "secret STRIPE_SECRET_KEY must not carry a value in the env file");
        assert.ok(!error.message.includes("sk-live-000"), "the value is never reported");
        return true;
      },
    );
    // An empty secret entry is dropped, not refused.
    const vars = assembleWorkersVars(
      "production",
      WRANGLER_VARS_PRODUCTION,
      new Map([
        ["DEPLOYMENT_ENV", "production"],
        ["STRIPE_SECRET_KEY", ""],
      ]),
    );
    assert.equal("STRIPE_SECRET_KEY" in vars, false);
  });

  test("ADMIN_API_KEY and AI_API_KEY are secrets, refused by name only", () => {
    for (const name of ["ADMIN_API_KEY", "AI_API_KEY"]) {
      assert.ok(PRODUCTION_SECRET_NAMES.has(name), name);
      assert.throws(
        () =>
          assembleWorkersVars(
            "production",
            WRANGLER_VARS_PRODUCTION,
            new Map([
              ["DEPLOYMENT_ENV", "production"],
              [name, "secret-value-000"],
            ]),
          ),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, `secret ${name} must not carry a value in the env file`);
          assert.ok(!error.message.includes("secret-value-000"));
          return true;
        },
      );
    }
    // And they are not in the extra vars list.
    assert.ok(!PRODUCTION_EXTRA_VAR_NAMES.has("ADMIN_API_KEY"));
    assert.ok(!PRODUCTION_EXTRA_VAR_NAMES.has("AI_API_KEY"));
  });

  test("production requires S3 and Cloudflare account vars, naming the missing one", () => {
    assert.throws(
      () => assertProductionRequiredVars({ S3_BUCKET: "b", S3_ENDPOINT: "https://s3.example.test", S3_REGION: "auto" }),
      /missing required var: CLOUDFLARE_ACCOUNT_ID/,
    );
    assert.throws(
      () => assertProductionRequiredVars({ S3_BUCKET: "", S3_ENDPOINT: "https://s3.example.test", S3_REGION: "auto", CLOUDFLARE_ACCOUNT_ID: "x" }),
      /missing required var: S3_BUCKET/,
    );
    assert.doesNotThrow(() =>
      assertProductionRequiredVars({
        S3_BUCKET: "b",
        S3_ENDPOINT: "https://s3.example.test",
        S3_REGION: "auto",
        CLOUDFLARE_ACCOUNT_ID: "x",
      }),
    );
  });

  test("an unknown name with a value is refused naming only the name", () => {
    assert.throws(
      () =>
        assembleWorkersVars(
          "production",
          WRANGLER_VARS_PRODUCTION,
          new Map([
            ["DEPLOYMENT_ENV", "production"],
            ["DATABASE_URL", "https://db.example.invalid"],
          ]),
        ),
      /unknown key in env file: DATABASE_URL/,
    );
    assert.throws(
      () =>
        assembleWorkersVars(
          "staging",
          WRANGLER_VARS_STAGING,
          new Map([
            ["DEPLOYMENT_ENV", "staging"],
            ["AI_MODEL", "model-x"],
          ]),
        ),
      /unknown key in env file: AI_MODEL/,
    );
  });

  test("a wrangler var repeated in the env file is refused", () => {
    assert.throws(
      () =>
        assembleWorkersVars(
          "production",
          WRANGLER_VARS_PRODUCTION,
          new Map([
            ["DEPLOYMENT_ENV", "production"],
            ["CLOUD_TRIAL_ENABLED", "false"],
          ]),
        ),
      /CLOUD_TRIAL_ENABLED comes from wrangler\.jsonc vars/,
    );
  });

  test("DEPLOYMENT_ENV must be declared and equal the environment", () => {
    assert.throws(
      () => assembleWorkersVars("production", WRANGLER_VARS_PRODUCTION, new Map([["AI_MODEL", "x"]])),
      /env file must declare DEPLOYMENT_ENV=production/,
    );
    assert.throws(
      () =>
        assembleWorkersVars(
          "staging",
          WRANGLER_VARS_STAGING,
          new Map([["DEPLOYMENT_ENV", "production"]]),
        ),
      /DEPLOYMENT_ENV in env file does not match --env/,
    );
  });

  test("a control character in a value is refused naming only the name", () => {
    assert.throws(
      () =>
        assembleWorkersVars(
          "production",
          WRANGLER_VARS_PRODUCTION,
          new Map([
            ["DEPLOYMENT_ENV", "production"],
            ["AI_MODEL", "model\nx"],
          ]),
        ),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes("AI_MODEL"));
        assert.ok(!error.message.includes("model"));
        return true;
      },
    );
  });

  test("the extra list does not contain secrets or database names", () => {
    for (const name of secretNamesFor("production")) {
      assert.ok(!PRODUCTION_EXTRA_VAR_NAMES.has(name), name);
    }
    assert.ok(!PRODUCTION_EXTRA_VAR_NAMES.has("DATABASE_URL"));
    assert.ok(!PRODUCTION_EXTRA_VAR_NAMES.has("DATABASE_AUTH_TOKEN"));
  });
});

describe("workersWranglerJson", () => {
  test("production has exactly the allowed fields, no r2_buckets", () => {
    const config = workersWranglerJson({
      env: "production",
      vars: WRANGLER_VARS_PRODUCTION,
      compatibilityDate: "2026-08-16",
      compatibilityFlags: ["nodejs_compat"],
    });
    assert.deepEqual(Object.keys(config).sort(), [
      "assets",
      "compatibility_date",
      "compatibility_flags",
      "d1_databases",
      "main",
      "name",
      "no_bundle",
      "secrets",
      "triggers",
      "vars",
    ]);
    assert.equal(config.name, "pinar");
    assert.equal(config.main, "server/index.js");
    assert.equal(config.no_bundle, true);
    assert.equal(config.compatibility_date, "2026-08-16");
    assert.deepEqual(config.compatibility_flags, ["nodejs_compat"]);
    assert.deepEqual(config.assets, { directory: "client" });
    assert.deepEqual(config.secrets, { required: [...secretNamesFor("production")] });
    assert.deepEqual(config.triggers, { crons: ["0 3 * * *", "*/5 * * * *"] });
    assert.deepEqual(config.d1_databases, [
      { binding: "DB", database_id: "pinar", migrations_dir: "migrations" },
    ]);
    assert.deepEqual(config.vars, WRANGLER_VARS_PRODUCTION);
  });

  test("staging adds only the pinned r2_buckets entry", () => {
    const config = workersWranglerJson({
      env: "staging",
      vars: WRANGLER_VARS_STAGING,
      compatibilityDate: "2026-08-16",
      compatibilityFlags: ["nodejs_compat"],
    });
    assert.deepEqual(config.r2_buckets, [{ binding: "PINAR_BUCKET", bucket_name: "pinar-stg" }]);
    assert.deepEqual((config.d1_databases as unknown[])[0], {
      binding: "DB",
      database_id: "pinar-stg",
      migrations_dir: "migrations",
    });
  });
});

describe("workersManifest", () => {
  test("production manifest has only the allowed fields and S3 egress first", () => {
    const manifest = workersManifest({
      env: "production",
      version: "1.2.3",
      vars: { S3_ENDPOINT: "https://pinar-prod.r2.cloudflarestorage.com" },
    });
    assert.deepEqual(Object.keys(manifest), [
      "name",
      "version",
      "hosts",
      "allowNet",
      "memoryMb",
      "maxBodySize",
      "timeout",
      "streamTimeout",
    ]);
    assert.equal(manifest.name, "pinar");
    assert.equal(manifest.version, "1.2.3");
    assert.deepEqual(manifest.hosts, ["pinar.dev", "www.pinar.dev"]);
    assert.deepEqual(manifest.allowNet, [
      "pinar-prod.r2.cloudflarestorage.com:443",
      "api.cloudflare.com:443",
      "api.stripe.com:443",
      "ai-gateway.vercel.sh:443",
    ]);
    assert.equal(manifest.memoryMb, 500);
    assert.equal(manifest.maxBodySize, "16mb");
    assert.equal(manifest.timeout, "60s");
    assert.equal(manifest.streamTimeout, "120s");
    assert.equal("kind" in manifest, false);
    assert.equal("entrypoint" in manifest, false);
    assert.equal("env" in manifest, false);
    assert.equal("secrets" in manifest, false);
  });

  test("staging manifest allowNet is only Stripe", () => {
    const manifest = workersManifest({ env: "staging", version: "1.2.3", vars: {} });
    assert.deepEqual(manifest.allowNet, ["api.stripe.com:443"]);
    assert.deepEqual(manifest.hosts, ["stg.pinar.dev"]);
  });

  test("a non-https S3 endpoint is refused naming only the variable", () => {
    assert.throws(
      () =>
        workersManifest({
          env: "production",
          version: "1.2.3",
          vars: { S3_ENDPOINT: "http://s3-secret.example.invalid" },
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /S3_ENDPOINT/);
        assert.ok(!error.message.includes("s3-secret.example.invalid"));
        return true;
      },
    );
  });

  test("the YAML round-trips to the same manifest", () => {
    const parsed = Bun.YAML.parse(
      workersManifestYaml({ env: "staging", version: "2.0.0", vars: {} }),
    ) as Record<string, unknown>;
    assert.equal(parsed.name, "pinar-stg");
    assert.equal(parsed.version, "2.0.0");
    assert.deepEqual(parsed.allowNet, ["api.stripe.com:443"]);
  });
});

describe("createWorkersPackage", () => {
  function buildFixture(): { root: string; serverDir: string; clientDir: string; migrationsDir: string } {
    const root = tmpArea("pinar-workers-package-");
    const serverDir = join(root, "dist/server");
    const clientDir = join(root, "dist/client");
    const migrationsDir = join(root, "migrations");
    mkdirSync(join(serverDir, ".vite"), { recursive: true });
    mkdirSync(join(serverDir, "assets"), { recursive: true });
    mkdirSync(clientDir, { recursive: true });
    mkdirSync(migrationsDir, { recursive: true });
    writeFileSync(join(serverDir, "index.js"), "export default {};\n");
    writeFileSync(join(serverDir, "assets", "chunk.js"), "// chunk\n");
    writeFileSync(
      join(serverDir, "wrangler.json"),
      JSON.stringify({ compatibility_date: "2026-08-16", compatibility_flags: ["nodejs_compat"], main: "index.js" }),
    );
    writeFileSync(join(serverDir, ".vite", "manifest.json"), "{}\n");
    writeFileSync(join(clientDir, "index.html"), "<html></html>\n");
    writeFileSync(join(migrationsDir, "0001_initial.sql"), "select 1;\n");
    writeFileSync(join(migrationsDir, "0002_second.sql"), "select 2;\n");
    writeFileSync(join(migrationsDir, "notes.txt"), "not sql\n");
    writeFileSync(join(migrationsDir, "0001_initial.test.ts"), "test\n");
    return { root, serverDir, clientDir, migrationsDir };
  }

  test("zips server, client and migrations only, with generated manifest and wrangler.json", () => {
    const fixture = buildFixture();
    const tempParent = join(fixture.root, "tmp");
    mkdirSync(tempParent);
    const vars = assembleWorkersVars(
      "production",
      WRANGLER_VARS_PRODUCTION,
      new Map([
        ["DEPLOYMENT_ENV", "production"],
        ["S3_ENDPOINT", "https://s3.example.test"],
      ]),
    );
    const pkg = createWorkersPackage({
      env: "production",
      version: "1.2.3",
      serverDir: fixture.serverDir,
      clientDir: fixture.clientDir,
      migrationsDir: fixture.migrationsDir,
      vars,
      compatibilityDate: "2026-08-16",
      compatibilityFlags: ["nodejs_compat"],
      tempParent,
    });
    try {
      const list = execFileSync("unzip", ["-l", pkg.zipPath], { encoding: "utf8" });
      assert.ok(list.includes("manifest.yaml"));
      assert.ok(list.includes("wrangler.json"));
      assert.ok(list.includes("server/index.js"));
      assert.ok(list.includes("server/assets/chunk.js"));
      assert.ok(list.includes("client/index.html"));
      assert.ok(list.includes("migrations/0001_initial.sql"));
      assert.ok(list.includes("migrations/0002_second.sql"));
      assert.ok(!list.includes("server/wrangler.json"), "build wrangler.json stays out");
      assert.ok(!list.includes(".vite"), ".vite stays out");
      assert.ok(!list.includes("notes.txt"), "non-sql migrations stay out");
      assert.ok(!list.includes(".test.ts"), "test files stay out");
      const manifest = Bun.YAML.parse(
        execFileSync("unzip", ["-p", pkg.zipPath, "manifest.yaml"], { encoding: "utf8" }),
      ) as Record<string, unknown>;
      assert.equal(manifest.name, "pinar");
      assert.equal(manifest.version, "1.2.3");
      assert.equal("env" in manifest, false);
      const wrangler = JSON.parse(
        execFileSync("unzip", ["-p", pkg.zipPath, "wrangler.json"], { encoding: "utf8" }),
      ) as Record<string, unknown>;
      assert.equal(wrangler.main, "server/index.js");
      assert.deepEqual(wrangler.d1_databases, [
        { binding: "DB", database_id: "pinar", migrations_dir: "migrations" },
      ]);
      // No secret value anywhere in the package text.
      const zipText = execFileSync("unzip", ["-p", pkg.zipPath, "wrangler.json"], { encoding: "utf8" });
      assert.ok(!zipText.includes("sk-live"), "no secret value in wrangler.json");
    } finally {
      rmSync(pkg.parent, { recursive: true, force: true });
    }
  });

  test("readCompatibility reads the build wrangler.json", () => {
    const fixture = buildFixture();
    assert.deepEqual(readCompatibility(fixture.serverDir), {
      compatibilityDate: "2026-08-16",
      compatibilityFlags: ["nodejs_compat"],
    });
  });
});
