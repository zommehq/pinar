/**
 * Offline tests for apps/server/scripts/prd/wsl-install.ts (the private WSL
 * receiver). Every effect is injected — the default release-gate test runs
 * the tool's own git checks against a local fixture checkout only. No real
 * WSL, bun child, SSH, network or production is touched.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, test } from "node:test";
import {
  type InstallPayload,
  type ReceiverDependencies,
} from "./contracts";
import { readBoundedStdin, runWslInstall, validateInstallPayload } from "./wsl-install";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OTHER_COMMIT = "ffffffffffffffffffffffffffffffffffffffff";
const EDGER_URL = "https://edger.example";
const API_KEY = "edger-api-key-000";
const CHECKOUT = "/root/pinar-wsl-checkout";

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

function payload(overrides: Record<string, unknown> = {}): InstallPayload {
  const base: InstallPayload = {
    version: "1.2.3",
    checkout: CHECKOUT,
    expectedCommit: COMMIT,
    edgerUrl: EDGER_URL,
    noBuild: false,
    env: { DEPLOYMENT_ENV: "production", AI_MODEL: "model-x" },
    apiKey: API_KEY,
    envName: "production",
  };
  return { ...base, ...overrides };
}

interface World {
  logs: string[];
  specs: Array<{ args: string[]; cwd?: string; stdin?: string; command: string }>;
  filesMaterial: Array<{ env: Record<string, string>; apiKey: string }>;
  releaseChecks: Array<{ checkout: string; version: string }>;
}

function freshWorld(): World {
  return { logs: [], specs: [], filesMaterial: [], releaseChecks: [] };
}

function receiverDeps(
  world: World,
  opts: {
    platform?: NodeJS.Platform;
    child?: { code: number; stdout: string; stderr: string };
    commit?: string;
    files?: { envFile: string; apiKeyFile: string };
  } = {},
): ReceiverDependencies & { log: (message: string) => void } {
  const files = opts.files ?? { envFile: "/private/receiver/env", apiKeyFile: "/private/receiver/key" };
  return {
    platform: opts.platform ?? "linux",
    runner: {
      run: async (spec) => {
        world.specs.push(spec);
        return opts.child ?? { code: 0, stdout: "SENTINEL-CHILD-OUT", stderr: "" };
      },
      start: () => {
        throw new Error("runner.start is not used by the receiver");
      },
    },
    withFiles: async (material, use) => {
      world.filesMaterial.push({ env: material.env, apiKey: material.apiKey });
      await use(files);
    },
    checkRelease: async (checkout, version) => {
      world.releaseChecks.push({ checkout, version });
      return opts.commit ?? COMMIT;
    },
    log: (message) => {
      world.logs.push(message);
    },
  };
}

describe("validateInstallPayload", () => {
  test("accepts a well-formed payload", () => {
    const out = validateInstallPayload(payload());
    assert.equal(out.version, "1.2.3");
    assert.equal(out.env.DEPLOYMENT_ENV, "production");
    assert.equal(out.envName, "production");
  });

  test("rejects non-object payloads", () => {
    for (const bad of [null, undefined, 42, "str", ["array"], {}]) {
      assert.throws(() => validateInstallPayload(bad), "JSON: " + JSON.stringify(bad));
    }
  });

  test("rejects bad version/commit/checkout/url shapes", () => {
    for (const overrides of [
      { version: "not-semver" },
      { version: undefined },
      { expectedCommit: "xyz" },
      { expectedCommit: undefined },
      { checkout: "relative/path" },
      { checkout: "C:/win/path" },
      { checkout: 7 },
      { edgerUrl: "ftp://edger.example" },
      { edgerUrl: "https://user:pass@edger.example" },
      { edgerUrl: undefined },
      { noBuild: "yes" },
      { envName: "dev" },
      { envName: undefined },
      { apiKey: undefined },
      { apiKey: "" },
      { apiKey: "a\nb" },
      { apiKey: "k\x00k" },
      { apiKey: 7 },
    ]) {
      assert.throws(() => validateInstallPayload(payload(overrides as Record<string, unknown>)), JSON.stringify(overrides));
    }
  });

  test("rejects env problems: identity, names, values", () => {
    for (const overrides of [
      { env: {} },
      { env: { DEPLOYMENT_ENV: "staging" } },
      { env: { DEPLOYMENT_ENV: "production", "9BAD": "x" } },
      { env: { DEPLOYMENT_ENV: "production", "GOOD_KEY": "line\nbreak" } },
      { env: { DEPLOYMENT_ENV: "production", "GOOD_KEY": 11 } },
    ]) {
      assert.throws(() => validateInstallPayload(payload(overrides as Record<string, unknown>)), JSON.stringify(overrides));
    }
  });

  test("staging payloads validate against their own identity", () => {
    const out = validateInstallPayload(
      payload({ envName: "staging", env: { DEPLOYMENT_ENV: "staging" } }),
    );
    assert.equal(out.envName, "staging");
    assert.throws(() => validateInstallPayload(payload({ envName: "staging" })));
  });

  test("extra env keys are allowed; empty apiKey is not", () => {
    assert.equal(
      validateInstallPayload(payload({ env: { DEPLOYMENT_ENV: "production", EXTRA: "x" } })).env.EXTRA,
      "x",
    );
    assert.throws(() => validateInstallPayload(payload({ apiKey: "" })));
  });
});

describe("readBoundedStdin", () => {
  test("reads a bounded pipe to completion", async () => {
    const stream = new Readable({ read() { this.push('{"ok":true}'); this.push(null); } });
    assert.equal(await readBoundedStdin(stream, 4096), '{"ok":true}');
  });

  test("rejects a TTY", async () => {
    const stream = Object.assign(new Readable({ read() {} }), { isTTY: true });
    await assert.rejects(readBoundedStdin(stream, 4096), /TTY/);
  });

  test("rejects a stream over the bound and destroys it", async () => {
    let destroyed = false;
    const stream = new Readable({
      read() {
        this.push("x".repeat(4096));
        this.push("y");
        this.push(null);
      },
    });
    stream.on("close", () => {
      destroyed = true;
    });
    await assert.rejects(readBoundedStdin(stream, 10), /bound/);
    await new Promise((r) => setImmediate(r));
    assert.ok(destroyed, "the over-bound stream must be destroyed");
  });

  test("rejects a stream that errors", async () => {
    const stream = new Readable({
      read() {
        this.push("partial");
        this.destroy(new Error("pipe broke"));
      },
    });
    await assert.rejects(readBoundedStdin(stream, 4096));
  });
});

describe("runWslInstall", () => {
  test("happy path: commit revalidated, private files, staged installer args, controlled logs", async () => {
    const world = freshWorld();
    const code = await runWslInstall(payload(), receiverDeps(world));
    assert.equal(code, 0);
    assert.deepEqual(world.releaseChecks, [{ checkout: CHECKOUT, version: "1.2.3" }]);
    assert.equal(world.filesMaterial.length, 1);
    assert.equal(world.filesMaterial[0].apiKey, API_KEY);
    assert.equal(world.filesMaterial[0].env.AI_MODEL, "model-x");
    const spec = world.specs[0];
    // The staged installer runs with the exact Bun runtime already in use
    // (process.execPath) — the same one the constant program picked (PATH or
    // $HOME/.bun/bin/bun) — never a fresh PATH lookup.
    assert.equal(spec.command, process.execPath, "exact Bun runtime, not a PATH name");
    assert.notEqual(spec.command, "bun", "no bare runtime name");
    assert.deepEqual(spec.args, [
      "scripts/edger-install.ts",
      "--url",
      EDGER_URL,
      "--env",
      "production",
      "--env-file",
      "/private/receiver/env",
      "--api-key-file",
      "/private/receiver/key",
      "--version",
      "1.2.3",
      "--no-promote",
    ]);
    assert.equal(spec.cwd, `${CHECKOUT}/apps/server`);
    assert.ok(!spec.args.includes("--no-build"));
    const all = world.logs.join("\n");
    assert.ok(!all.includes(API_KEY), "the api key must not be logged");
    assert.ok(!all.includes("SENTINEL-CHILD"), "child output must not be logged");
    assert.ok(all.includes("1.2.3"));
  });

  test("noBuild=true adds --no-build to the same staged arguments", async () => {
    const world = freshWorld();
    const code = await runWslInstall(payload({ noBuild: true }), receiverDeps(world));
    assert.equal(code, 0);
    assert.ok(world.specs[0].args.includes("--no-build"));
    assert.deepEqual(world.specs[0].args.slice(0, 5), [
      "scripts/edger-install.ts",
      "--url",
      EDGER_URL,
      "--env",
      "production",
    ]);
  });

  test("a staging payload runs the installer for staging", async () => {
    const world = freshWorld();
    const staging = payload({ envName: "staging", env: { DEPLOYMENT_ENV: "staging" } });
    assert.equal(await runWslInstall(staging, receiverDeps(world)), 0);
    assert.deepEqual(world.specs[0].args.slice(3, 5), ["--env", "staging"]);
  });

  test("a commit that drifted from the payload refuses before any file or child", async () => {
    const world = freshWorld();
    const code = await runWslInstall(payload(), receiverDeps(world, { commit: OTHER_COMMIT }));
    assert.equal(code, 1);
    assert.ok(world.logs.join(" ").toLowerCase().includes("mismatch"));
    assert.equal(world.filesMaterial.length, 0);
    assert.equal(world.specs.length, 0);
  });

  test("non-POSIX platforms refuse with exit 2 and no effects", async () => {
    const world = freshWorld();
    const code = await runWslInstall(payload(), receiverDeps(world, { platform: "win32" }));
    assert.equal(code, 2);
    assert.equal(world.specs.length, 0);
    assert.equal(world.filesMaterial.length, 0);
  });

  test("invalid payloads refuse with exit 2 and no effects", async () => {
    const bads: unknown[] = [
      null,
      { version: "x", checkout: CHECKOUT, expectedCommit: COMMIT, edgerUrl: EDGER_URL, noBuild: false, env: { DEPLOYMENT_ENV: "production" }, apiKey: API_KEY },
      payload({ checkout: "relative" }),
      payload({ expectedCommit: "nope" }),
      payload({ env: { DEPLOYMENT_ENV: "staging" } }),
      payload({ env: { DEPLOYMENT_ENV: "production", BAD: "a\nb" } }),
      payload({ apiKey: "a\nb" }),
    ];
    for (const bad of bads) {
      const world = freshWorld();
      const code = await runWslInstall(bad, receiverDeps(world));
      assert.equal(code, 2, JSON.stringify(bad)?.slice(0, 80));
      assert.equal(world.specs.length, 0);
      assert.equal(world.filesMaterial.length, 0);
      assert.equal(world.releaseChecks.length, 0, "payload validation precedes the release check");
    }
  });

  test("a failed child exits 1 and never leaks the sentinel output", async () => {
    const S = 'RECV"9x';
    const world = freshWorld();
    const code = await runWslInstall(
      payload(),
      receiverDeps(world, { child: { code: 1, stdout: `${S} ${JSON.stringify({ s: S })} ${encodeURIComponent(S)}`, stderr: "err" } }),
    );
    assert.equal(code, 1);
    const all = world.logs.join("\n");
    assert.ok(!all.includes(S), "raw sentinel leaked");
    assert.ok(!all.includes(JSON.stringify({ s: S })), "JSON sentinel leaked");
    assert.ok(!all.includes(encodeURIComponent(S)), "URI sentinel leaked");
  });

  test("a checkRelease failure is a controlled exit 1 without files or child", async () => {
    const world = freshWorld();
    const deps = receiverDeps(world);
    deps.checkRelease = async () => {
      throw new Error(`drifted near ${'RAW"CHECK'}`);
    };
    const code = await runWslInstall(payload(), deps);
    assert.equal(code, 1);
    assert.ok(!world.logs.join("\n").includes("RAW\"CHECK"), "raw gate error must not be echoed");
    assert.equal(world.specs.length, 0);
  });

  test("an already-aborted signal refuses with the signal exit code", async () => {
    for (const [reason, expected] of [
      ["SIGTERM", 143],
      ["SIGINT", 130],
    ] as const) {
      const controller = new AbortController();
      controller.abort(reason);
      const world = freshWorld();
      const deps = receiverDeps(world);
      deps.signal = controller.signal;
      const code = await runWslInstall(payload(), deps);
      assert.equal(code, expected);
      assert.equal(world.specs.length, 0);
    }
  });

  test("without checkRelease the default gate uses the tool's own code: a tampered checkout refuses without private files", async () => {
    // A real tagged release checkout whose scripts/release-check.mjs is
    // tampered (it would define a global and claim zero problems), plus an
    // untracked file so the tool's own check refuses the tree.
    const root = tmpArea("pinar-prd-wsl-tamper-");
    mkdirSync(join(root, "apps/cli"), { recursive: true });
    mkdirSync(join(root, "apps/tray"), { recursive: true });
    mkdirSync(join(root, "apps/server/src/lib/release-locales"), { recursive: true });
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", version: "1.2.3" }));
    for (const rel of ["apps/cli", "apps/tray", "apps/server"]) {
      writeFileSync(join(root, rel, "package.json"), JSON.stringify({ name: rel, version: "1.2.3" }));
    }
    writeFileSync(join(root, "apps/server/src/lib/release-content.ts"), 'tag: "v1.2.3"\n');
    for (const lang of ["en", "pt", "es", "fr", "de", "zh", "ja"]) {
      writeFileSync(join(root, `apps/server/src/lib/release-locales/${lang}.ts`), '"v1.2.3": {\n};\n');
    }
    const tamperMarker = "__PINAR_PRD_TAMPERED_RELEASE_CHECK__";
    delete (globalThis as Record<string, unknown>)[tamperMarker];
    writeFileSync(
      join(root, "scripts/release-check.mjs"),
      `globalThis.${tamperMarker} = true;\n` +
        `export const releaseProblems = () => ({ problems: [], tag: "v1.2.3", version: "1.2.3" });\n`,
    );
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "release");
    git("tag", "v1.2.3");
    writeFileSync(join(root, "stray.txt"), "dirty");
    const head = git("rev-parse", "HEAD").trim();
    const world = freshWorld();
    const deps = receiverDeps(world);
    delete deps.checkRelease; // the real default gate (the tool's own code) runs
    const code = await runWslInstall(payload({ checkout: root, expectedCommit: head }), deps);
    assert.equal(code, 1);
    assert.ok(world.logs.join(" ").includes("release check failed"), "the controlled gate failure is logged");
    assert.equal(world.filesMaterial.length, 0, "no private files may be created");
    assert.equal(world.specs.length, 0);
    assert.equal(
      (globalThis as Record<string, unknown>)[tamperMarker],
      undefined,
      "the tampered checkout code must never be imported",
    );
  });
});
