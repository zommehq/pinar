// PIN-88 — helper object + embedded legal CLI tests.
//
// Everything here runs against a TINY FIXTURE CLI (not the real app — the
// whole real app must not be compiled per unit invocation) compiled by the
// current Bun toolchain (process.execPath). CI pins 1.4.0 and the root gate
// uses the pinned PATH; the minimum-version REFUSAL is still executed against an
// impossible requiredVersion, so no case silently skips because of the local
// tool version. Legal texts are clearly labelled synthetic fixture bytes in
// temp roots — the real worktree's missing legal materials must stay missing
// (the build rejects them; this suite never creates placeholders there).
//
// No background children: every bun invocation is a foreground spawnSync.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import {
  buildHelperObject,
  bunVersionSatisfies,
  HELPER_OBJECT_NAME,
  LEGAL_MATERIALS,
  MANIFEST_NAME,
} from "./helper-object.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUN = process.execPath;
// Resolve before the pipe-reader fixture replaces HOME; version-manager shims
// can otherwise lose access to the Node installation.
const nodeResolution = spawnSync("node", ["-p", "process.execPath"], { encoding: "utf8" });
assert.strictEqual(nodeResolution.status, 0, `cannot resolve Node executable: ${nodeResolution.stderr}`);
const NODE = nodeResolution.stdout.trim();
assert.ok(NODE && existsSync(NODE), "resolved Node executable must exist");
const BUN_VERSION = spawnSync(BUN, ["--version"], { encoding: "utf8" }).stdout.trim();
const BUN_SHA = createHash("sha256").update(readFileSync(BUN)).digest("hex");

console.log(`helper-object fixture toolchain: bun=${BUN} version=${BUN_VERSION} sha256=${BUN_SHA}`);

function sha256(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

function run(cmd: string, args: string[], extra: Record<string, string> = {}, cwd?: string) {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    env: { ...process.env, ...extra },
    cwd,
  });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// Tiny fixture CLI mirroring the real cli.mjs shapes this entry depends on:
// top-level dispatch (no import.meta.main guard), --version -> stdout+exit 0,
// unknown args (including --help) -> usage on stderr + exit 2, no args ->
// the ensure path (stubbed to a no-server message here).
// Exceed a pipe buffer so immediate process.exit cannot hide truncated output.
const FIXTURE_CLI = `globalThis.fixturePayload = ${JSON.stringify("SYNTHETIC fixture object payload. ".repeat(8192))};
const userArgs = process.argv.slice(2);
const commands = new Set(["serve", "status"]);
if (userArgs[0] === "--version" || userArgs[0] === "-v" || userArgs[0] === "version") {
  console.log("fixture-cli 0.0.1");
  process.exit(0);
}
if (userArgs.length > 0 && !commands.has(userArgs[0])) {
  console.error("Usage: fixture-cli <serve|status|--version>");
  process.exit(2);
}
if (userArgs[0] === "serve") {
  console.error("fixture serve ready");
  process.exit(0);
}
if (userArgs[0] === "status") {
  console.error("fixture status off");
  process.exit(0);
}
console.error("fixture ensure ok");
process.exit(0);
`;

// Clearly labelled synthetic legal material (fixture bytes, not real texts).
const FIXTURE_EULA = "SYNTHETIC FIXTURE EULA — not legal text — marker eula-0001\n";
const FIXTURE_NOTICES = "SYNTHETIC FIXTURE THIRD-PARTY NOTICES — marker notices-0002\n".repeat(4096);
const FIXTURE_LEGACY = "SYNTHETIC FIXTURE LEGACY LICENSE — marker legacy-0003\n";
const FIXTURE_RELINKING = "SYNTHETIC FIXTURE RELINKING — marker relinking-0004\n";
// The assembly author's canonical manifest (complete/unresolved gate shape),
// which the helper-object builder must never clobber.
const FIXTURE_LEGAL_MANIFEST = `${JSON.stringify({ complete: true, unresolved: [] }, null, 2)}\n`;
const FIXTURE_MATERIALS: Record<string, string> = {
  "EULA.md": FIXTURE_EULA,
  "THIRD-PARTY-NOTICES.md": FIXTURE_NOTICES,
  "LEGACY-LICENSE.txt": FIXTURE_LEGACY,
  "RELINKING.md": FIXTURE_RELINKING,
};

let fixtureRoot = "";
let helperDir = "";
let objectPath = "";
let manifest: any = null;
let isolatedDir = "";
let isolatedHome = "";

function createFixtureRoot(omitMaterial: string | null = null): string {
  const root = mkdtempSync(join(tmpdir(), "pinar-helper-object-"));
  mkdirSync(join(root, "apps/cli/src"), { recursive: true });
  writeFileSync(join(root, "apps/cli/src/cli.mjs"), FIXTURE_CLI);
  mkdirSync(join(root, "apps/server/.output/server"), { recursive: true });
  writeFileSync(join(root, "apps/server/.output/server/index.mjs"), "export const fixtureServer = true;\n");
  // Canonical legal input texts are supplied IN the helper directory by the
  // assembly (assembled layout) — the builder reads them from there and must
  // not recopy or overwrite them.
  const helper = join(root, "dist/legal/helper");
  mkdirSync(helper, { recursive: true });
  for (const [name, text] of Object.entries(FIXTURE_MATERIALS)) {
    if (name !== omitMaterial) writeFileSync(join(helper, name), text);
  }
  writeFileSync(join(helper, "legal-manifest.json"), FIXTURE_LEGAL_MANIFEST);
  // Byte-identical copy of the real entry at its documented layout position.
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts", "helper-entry.mjs"), readFileSync(join(repoRoot, "scripts", "helper-entry.mjs")));
  return root;
}

function syntheticHome(): string {
  return mkdtempSync(join(tmpdir(), "pinar-helper-home-"));
}

/**
 * The bun LAUNCHER (running `bun entry.mjs`) may create its own cache
 * directory (e.g. Library/Caches) under the synthetic HOME — that is the
 * launcher's own data, not the helper's. The claim under test is that the
 * helper entry/CLI never initializes pinar storage: assert no pinar-related
 * file or directory anywhere under the home.
 */
function assertNoPinarData(home: string, label: string) {
  const names: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      names.push(e.name);
      if (e.isDirectory()) walk(join(dir, e.name));
    }
  };
  if (existsSync(home)) walk(home);
  const pinarPaths = names.filter((n) => /pinar/i.test(n));
  assert.deepStrictEqual(pinarPaths, [], `${label}: no pinar data written (home contents: ${names.join(",") || "<empty>"})`);
}

before(async () => {
  fixtureRoot = createFixtureRoot();
  helperDir = join(fixtureRoot, "dist/legal/helper");
  const built = await buildHelperObject({
    root: fixtureRoot,
    bun: BUN,
    outputDir: helperDir,
    requiredVersion: BUN_VERSION, // fixtures run on the current tool version; CI pins 1.4.0
  });
  objectPath = built.objectPath;
  manifest = built.manifest;
  const compile = run(BUN, [
    "build",
    "--compile",
    "--format=esm",
    "--outfile",
    join(helperDir, "helper"),
    join(fixtureRoot, "scripts/helper-entry.mjs"),
  ]);
  assert.strictEqual(compile.status, 0, `helper compile failed: ${compile.stderr}`);
  isolatedDir = mkdtempSync(join(tmpdir(), "pinar-helper-isolated-"));
  isolatedHome = syntheticHome();
});

after(() => {
  for (const dir of [fixtureRoot, isolatedDir, isolatedHome]) {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("bunVersionSatisfies", () => {
  test("compares complete stable versions numerically", () => {
    for (const [version, minimum, expected] of [
      ["1.4.0", "1.4.0", true], ["1.4.4", "1.4.0", true],
      ["1.5.0", "1.4.0", true], ["2.0.0", "1.4.0", true],
      ["1.3.9", "1.4.0", false], ["1.10.0", "1.9.0", true],
      ["1.4", "1.4.0", false], ["1.4.1-canary.3", "1.4.0", false],
      ["", "1.4.0", false], ["1.4.4", "1.4", false],
    ] as const) {
      assert.strictEqual(bunVersionSatisfies(version, minimum), expected, `${version} >= ${minimum}`);
    }
  });
});

describe("buildHelperObject (fixture CLI, current Bun toolchain)", () => {
  test("emits the object, keeps the assembly materials untouched and writes a correct deterministic manifest", () => {
    const manifestText = readFileSync(join(helperDir, MANIFEST_NAME), "utf8");
    assert.ok(existsSync(objectPath), "object emitted");
    assert.doesNotMatch(manifestText, /\/Users\//, "shipped manifest exposes no absolute user paths");
    assert.strictEqual(manifest.object.name, HELPER_OBJECT_NAME);
    assert.strictEqual(manifest.object.sha256, sha256(readFileSync(objectPath)));
    assert.strictEqual(manifest.object.bytes, readFileSync(objectPath).length);
    const names = manifest.materials.map((m: any) => m.name);
    assert.deepStrictEqual(names, [...LEGAL_MATERIALS].sort(), "materials sorted by name");
    for (const m of manifest.materials) {
      const fileBytes = readFileSync(join(helperDir, m.name));
      assert.strictEqual(m.sha256, sha256(fileBytes), `${m.name} hash`);
      assert.strictEqual(m.bytes, fileBytes.length, `${m.name} size`);
      assert.ok(
        fileBytes.equals(Buffer.from(FIXTURE_MATERIALS[m.name], "utf8")),
        `${m.name} canonical assembly input left intact (no recopy/clobber)`,
      );
    }
    // The assembly's own canonical manifest is untouched beside the builder's.
    assert.strictEqual(
      readFileSync(join(helperDir, "legal-manifest.json"), "utf8"),
      FIXTURE_LEGAL_MANIFEST,
      "assembly legal-manifest.json not clobbered",
    );
    assert.strictEqual(manifest.compiler.name, "bun");
    assert.strictEqual(manifest.compiler.version, BUN_VERSION);
    assert.strictEqual(manifest.compiler.sha256, BUN_SHA);
  });

  test("manifest is deterministic across rebuilds into a fresh directory", async () => {
    const secondDir = join(fixtureRoot, "dist/legal/helper2");
    mkdirSync(secondDir, { recursive: true });
    // The assembly supplies the materials in each helper directory it assembles.
    for (const [name, text] of Object.entries(FIXTURE_MATERIALS)) {
      writeFileSync(join(secondDir, name), text);
    }
    const second = await buildHelperObject({
      root: fixtureRoot,
      bun: BUN,
      outputDir: secondDir,
      requiredVersion: BUN_VERSION,
    });
    assert.ok(
      readFileSync(second.manifestPath).equals(Buffer.from(readFileSync(join(helperDir, MANIFEST_NAME), "utf8"))),
      "manifest bytes identical for the same inputs and compiler",
    );
    assert.strictEqual(second.manifest.object.sha256, manifest.object.sha256, "object deterministic");
  });

  test("rejects missing legal material in the helper directory before compile (no object written)", async () => {
    const root = createFixtureRoot("LEGACY-LICENSE.txt"); // assembly left one out
    try {
      const out = join(root, "dist/legal/helper");
      await assert.rejects(
        buildHelperObject({ root, bun: BUN, outputDir: out, requiredVersion: BUN_VERSION }),
        (err: Error) => /missing legal material\(s\) in the helper directory/.test(err.message) && /LEGACY-LICENSE\.txt/.test(err.message),
      );
      assert.ok(!existsSync(join(out, HELPER_OBJECT_NAME)), "no object before the legal check");
      assert.ok(!existsSync(join(out, MANIFEST_NAME)), "no manifest before the legal check");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rejects missing local Nitro .output before compile (recommends bun run build:local)", async () => {
    const root = createFixtureRoot();
    rmSync(join(root, "apps/server/.output"), { recursive: true, force: true });
    try {
      const out = join(root, "dist/legal/helper");
      await assert.rejects(
        buildHelperObject({ root, bun: BUN, outputDir: out, requiredVersion: BUN_VERSION }),
        (err: Error) => /\.output/.test(err.message) && /bun run build:local/.test(err.message),
      );
      assert.ok(!existsSync(join(out, HELPER_OBJECT_NAME)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses the wrong tool version before compile (executed, never skipped)", async () => {
    const root = createFixtureRoot();
    try {
      const out = join(root, "dist/legal/helper");
      await assert.rejects(
        buildHelperObject({ root, bun: BUN, outputDir: out, requiredVersion: "0.1.0-not-a-version" }),
        (err: Error) =>
          /require Bun 0\.1\.0-not-a-version or newer; found/.test(err.message) &&
          err.message.includes(BUN_VERSION),
      );
      assert.ok(!existsSync(join(out, HELPER_OBJECT_NAME)), "no compile on version refusal");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("builder source uses execFile arg arrays only (no shell interpolation, no hardcoded paths); entry patches no process.exit", () => {
    const src = readFileSync(join(repoRoot, "scripts", "helper-object.mjs"), "utf8");
    assert.match(src, /execFile\(/);
    assert.doesNotMatch(src, /shell:\s*true/);
    assert.doesNotMatch(src, /\/Users\//, "no hardcoded user paths in tracked source");
    assert.match(src, /bun run build:local/, "missing .output error recommends the local build");
    const entry = readFileSync(join(repoRoot, "scripts", "helper-entry.mjs"), "utf8");
    assert.doesNotMatch(entry, /\/Users\//, "no hardcoded user paths in tracked source");
    assert.doesNotMatch(entry, /process\.exit\s*=/, "no process.exit monkeypatching in the entry");
    for (const flag of ["--license", "--third-party-notices", "--legacy-license", "--relinking", "--relink-object", "--relink-manifest", "--help"]) {
      assert.ok(entry.includes(flag), `entry handles ${flag}`);
    }
  });
});

describe("helper flags (compiled binary + source entry)", () => {
  for (const flag of ["--third-party-notices", "--relink-object"]) {
    test(`${flag} flushes large output to a delayed native Node pipe reader`, () => {
      // Bun's spawnSync may use a buffered file. A native Node reader with
      // backpressure exercises the actual pipe used by shell consumers.
      const script = `
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const child = spawn(process.argv[1], [process.argv[2]], { stdio: ["ignore", "pipe", "inherit"] });
const chunks = [];
child.stdout.on("data", (chunk) => chunks.push(chunk));
child.stdout.pause();
setTimeout(() => child.stdout.resume(), 100);
child.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.on("close", (code) => {
  const bytes = Buffer.concat(chunks);
  console.log(JSON.stringify({ code, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }));
});`;
      const r = run(NODE, ["-e", script, join(helperDir, "helper"), flag], { HOME: isolatedHome });
      assert.strictEqual(r.status, 0, r.stderr);
      const actual = JSON.parse(r.stdout);
      const expected = flag === "--relink-object" ? readFileSync(objectPath) : Buffer.from(FIXTURE_NOTICES);
      assert.strictEqual(actual.code, 0);
      assert.strictEqual(actual.bytes, expected.length, "all bytes must reach the pipe reader");
      assert.strictEqual(actual.sha256, sha256(expected));
    });
  }

  const flags: Array<[string, string]> = [
    ["--license", FIXTURE_EULA],
    ["--third-party-notices", FIXTURE_NOTICES],
    ["--legacy-license", FIXTURE_LEGACY],
    ["--relinking", FIXTURE_RELINKING],
  ];

  for (const [flag, text] of flags) {
    test(`${flag} prints the exact bytes to stdout, exits 0, with no data side effects (binary)`, () => {
      const home = syntheticHome();
      try {
        const r = run(join(helperDir, "helper"), [flag], { HOME: home });
        assert.strictEqual(r.status, 0, r.stderr);
        assert.ok(Buffer.from(r.stdout, "utf8").equals(Buffer.from(text, "utf8")), "byte-exact stdout");
        assert.strictEqual(r.stdout, text, "no extra output");
        assert.deepStrictEqual(readdirSync(home), [], "synthetic HOME untouched (compiled binary)");
        assertNoPinarData(home, `${flag} (binary)`);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });
  }

  test("--license prints the exact bytes to stdout and exits 0 (source entry, uncompiled)", () => {
    const home = syntheticHome();
    try {
      const r = run(BUN, [join(fixtureRoot, "scripts/helper-entry.mjs"), "--license"], { HOME: home });
      assert.strictEqual(r.status, 0, r.stderr);
      assert.strictEqual(r.stdout, FIXTURE_EULA, "byte-exact stdout");
      assertNoPinarData(home, "--license (source entry)");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("--relink-object extracts the object byte-identically (manifest hash)", () => {
    const r = run(join(helperDir, "helper"), ["--relink-object"], { HOME: isolatedHome });
    assert.strictEqual(r.status, 0, r.stderr);
    const extracted = Buffer.from(r.stdout, "utf8");
    assert.ok(extracted.equals(readFileSync(objectPath)), "byte-identical to the built object");
    assert.strictEqual(sha256(extracted), manifest.object.sha256, "matches the manifest hash");
  });

  function assertManifestBytes(stdout: string, label: string) {
    const expected = readFileSync(join(helperDir, MANIFEST_NAME), "utf8");
    assert.strictEqual(stdout, expected, `byte-exact manifest bytes (${label})`);
    const parsed = JSON.parse(stdout);
    assert.strictEqual(parsed.object.sha256, manifest.object.sha256, "object sha matches the built manifest");
    assert.strictEqual(parsed.object.sha256, sha256(readFileSync(objectPath)), "object sha matches the actual object bytes");
    for (const m of parsed.materials) {
      assert.strictEqual(m.sha256, sha256(readFileSync(join(helperDir, m.name))), `material hash matches for ${m.name}`);
    }
  }

  test("--relink-manifest prints the exact embedded manifest.json bytes, exits 0, with no data side effects (binary)", () => {
    const home = syntheticHome();
    try {
      const r = run(join(helperDir, "helper"), ["--relink-manifest"], { HOME: home });
      assert.strictEqual(r.status, 0, r.stderr);
      assertManifestBytes(r.stdout, "binary");
      assert.deepStrictEqual(readdirSync(home), [], "synthetic HOME untouched (compiled binary)");
      assertNoPinarData(home, "--relink-manifest (binary)");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("--relink-manifest prints the exact manifest.json bytes, exits 0 (source entry, uncompiled)", () => {
    const home = syntheticHome();
    try {
      const r = run(BUN, [join(fixtureRoot, "scripts/helper-entry.mjs"), "--relink-manifest"], { HOME: home });
      assert.strictEqual(r.status, 0, r.stderr);
      assertManifestBytes(r.stdout, "source entry");
      assertNoPinarData(home, "--relink-manifest (source entry)");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("normal argv routes to the object: --version/status/unknown/no-args (source entry)", () => {
    const home = syntheticHome();
    const env = { HOME: home };
    try {
      const entry = join(fixtureRoot, "scripts/helper-entry.mjs");
      const version = run(BUN, [entry, "--version"], env);
      assert.strictEqual(version.status, 0, version.stderr);
      assert.strictEqual(version.stdout, "fixture-cli 0.0.1\n", "object owns --version");
      const status = run(BUN, [entry, "status"], env);
      assert.strictEqual(status.status, 0, status.stderr);
      assert.strictEqual(status.stderr, "fixture status off\n", "object owns status");
      const unknown = run(BUN, [entry, "bogus"], env);
      assert.strictEqual(unknown.status, 2, `original unknown-arg exit preserved: ${unknown.stderr}`);
      assert.match(unknown.stderr, /Usage: fixture-cli/);
      const noargs = run(BUN, [entry], env);
      assert.strictEqual(noargs.status, 0, noargs.stderr);
      assert.match(noargs.stderr, /fixture ensure ok/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("normal argv routes to the object: --version and unknown exit-2 (compiled binary)", () => {
    const home = syntheticHome();
    const env = { HOME: home };
    try {
      const version = run(join(helperDir, "helper"), ["--version"], env);
      assert.strictEqual(version.status, 0, version.stderr);
      assert.strictEqual(version.stdout, "fixture-cli 0.0.1\n");
      const unknown = run(join(helperDir, "helper"), ["bogus"], env);
      assert.strictEqual(unknown.status, 2, `unknown args keep the original exit: ${unknown.stderr}`);
      assert.match(unknown.stderr, /Usage: fixture-cli/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("--help prints the discoverability line to stderr BEFORE the object import; original usage and exit-2 stay owned by the CLI (entry + binary)", () => {
    const home = syntheticHome();
    const env = { HOME: home };
    const legalLine =
      "Legal: pinar --license | --third-party-notices | --legacy-license | --relinking | --relink-object | --relink-manifest";
    try {
      for (const cmd of [
        [BUN, [join(fixtureRoot, "scripts/helper-entry.mjs"), "--help"]],
        [join(helperDir, "helper"), ["-h"]],
      ]) {
        const r = run(cmd[0], cmd[1], env);
        assert.strictEqual(r.status, 2, `original help exit code preserved: ${r.stderr}`);
        assert.match(r.stderr, /Usage: fixture-cli/, "original usage output preserved (owned by the CLI)");
        assert.match(r.stderr, new RegExp(legalLine.replace(/[|+.*()[\]{}]/g, "\\$&")), "discoverability line present");
        // Printed BEFORE the object import: the line precedes the CLI usage.
        assert.ok(
          r.stderr.indexOf(legalLine) !== -1 &&
            r.stderr.indexOf(legalLine) < r.stderr.indexOf("Usage: fixture-cli"),
          `discoverability line precedes the original usage: ${r.stderr}`,
        );
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("isolated executable (embedded, original paths hidden)", () => {
  test("the executable ALONE in an isolated folder serves flags, object and version", () => {
    // Copy ONLY the executable; the fixture sources/object stay at their
    // original path and are unreachable from this directory.
    writeFileSync(join(isolatedDir, "helper"), readFileSync(join(helperDir, "helper")));
    chmodSync(join(isolatedDir, "helper"), 0o755); // writeFileSync drops the exec bit
    const binarySha = sha256(readFileSync(join(isolatedDir, "helper")));
    const env = { HOME: isolatedHome, PINAR_HOME: isolatedHome };
    const license = run(join(isolatedDir, "helper"), ["--license"], env, isolatedDir);
    assert.strictEqual(license.status, 0, license.stderr);
    assert.strictEqual(license.stdout, FIXTURE_EULA, "embedded legal text served");

    const extract = run(join(isolatedDir, "helper"), ["--relink-object"], env, isolatedDir);
    assert.strictEqual(extract.status, 0, extract.stderr);
    writeFileSync(join(isolatedDir, "pinar.mjs"), extract.stdout);
    assert.strictEqual(sha256(readFileSync(join(isolatedDir, "pinar.mjs"))), manifest.object.sha256);

    const m2 = run(join(isolatedDir, "helper"), ["--relink-manifest"], env, isolatedDir);
    assert.strictEqual(m2.status, 0, m2.stderr);
    assert.strictEqual(
      JSON.parse(m2.stdout).object.sha256,
      manifest.object.sha256,
      "isolated executable serves the embedded manifest",
    );

    const version = run(join(isolatedDir, "helper"), ["--version"], env, isolatedDir);
    assert.strictEqual(version.status, 0, version.stderr);
    assert.strictEqual(version.stdout, "fixture-cli 0.0.1\n");

    // The isolated folder holds exactly the executable plus the user's
    // redirect output; the synthetic home stayed empty (no data side effects).
    assert.deepStrictEqual(readdirSync(isolatedDir).sort(), ["helper", "pinar.mjs"].sort());
    assert.deepStrictEqual(readdirSync(isolatedHome), [], "no storage initialized");
    console.log(
      `isolated executable identity: sha256=${binarySha} argv=${join(isolatedDir, "helper")} cwd=${isolatedDir}`,
    );
  });

  test("the extracted object runs under a separate Bun with the original behavior", () => {
    assert.ok(existsSync(join(isolatedDir, "pinar.mjs")), "extraction ran first (test order)");
    const home = syntheticHome();
    const env = { HOME: home };
    try {
      const status = run(BUN, [join(isolatedDir, "pinar.mjs"), "status"], env, isolatedDir);
      assert.strictEqual(status.status, 0, status.stderr);
      assert.strictEqual(status.stderr, "fixture status off\n", "object owns status under separate Bun");
      const version = run(BUN, [join(isolatedDir, "pinar.mjs"), "--version"], env, isolatedDir);
      assert.strictEqual(version.status, 0, version.stderr);
      assert.strictEqual(version.stdout, "fixture-cli 0.0.1\n");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
