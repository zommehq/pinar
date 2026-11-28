// PIN-88 — helper build wiring tests (phase 2).
//
// Real tiny fixture builds with the CURRENT Bun toolchain (process.execPath;
// CI pins 1.4.0; the minimum-version refusal path is still executed against
// the impossible default). Synthetic, clearly labelled legal texts live in
// the fixture's own temp root (assembly-supplied layout: dist/legal/helper).
// Nothing here compiles the real app, uses the network, or starts a
// persistent server; every child is a foreground spawnSync/execFile.
//
// Discriminates: wrapper-compile vs old raw-CLI-compile (a --relinking flag
// only exists on the wrapper build), local-build -> object -> compile
// sequencing (the fixture's stub local build creates the .output the object
// builder requires, and a counter file proves it ran exactly once),
// target subset/default/bad-target/--help contracts, paths with spaces
// (the fixture root itself contains a space), legal-copy completeness in
// the electrobun config, and icon/hooks preservation.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStandaloneBinaries, parseStandaloneTargets, standaloneCompileArgs, targets, usage } from "./build-binaries.mjs";
import { compileHelper } from "./prepare-tray-helper.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUN = process.execPath;
const BUN_VERSION = spawnSync(BUN, ["--version"], { encoding: "utf8" }).stdout.trim();

// A compiled executable must match this host; target zero is Darwin arm64.
const hostPlatform = process.platform === "win32" ? "windows" : process.platform;
const hostName = `pinar-${hostPlatform}-${process.arch}${process.platform === "win32" ? ".exe" : ""}`;
const HOST_TARGET = targets.find((target) => target.name === hostName);
if (!HOST_TARGET) throw new Error(`No native wiring fixture target for ${process.platform}/${process.arch}`);
console.log(`helper-build-wiring fixture toolchain: version=${BUN_VERSION}, target=${HOST_TARGET.name}`);

const FIXTURE_CLI = `const userArgs = process.argv.slice(2);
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

// Clearly labelled synthetic legal texts (fixture bytes, not real texts).
const FIXTURE_MATERIALS: Record<string, string> = {
  "EULA.md": "SYNTHETIC WIRING FIXTURE EULA — marker w-eula-1\n",
  "THIRD-PARTY-NOTICES.md": "SYNTHETIC WIRING FIXTURE NOTICES — marker w-notices-2\n",
  "LEGACY-LICENSE.txt": "SYNTHETIC WIRING FIXTURE LEGACY — marker w-legacy-3\n",
  "RELINKING.md": "SYNTHETIC WIRING FIXTURE RELINKING — marker w-relinking-4\n",
};
const FIXTURE_LEGAL_MANIFEST = `${JSON.stringify({ complete: true, unresolved: [] }, null, 2)}\n`;

/**
 * Creates a fixture repo root whose PATH CONTAINS A SPACE (argv-array
 * handling must work for --outfile and friends). The stub `build:local`
 * script creates the Nitro .output the object builder verifies and appends
 * a line to .build-local-count.txt (single local-build proof).
 */
function createFixtureRoot(opts: { omitMaterial?: string } = {}): string {
  const base = mkdtempSync(join(tmpdir(), "pinar-wiring-"));
  const root = `${base} root`; // space on purpose
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify({ name: "wiring-fixture", scripts: { "build:local": "node scripts/noop-local-build.mjs" } }, null, 2)}\n`,
  );
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(
    join(root, "scripts/noop-local-build.mjs"),
    `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
mkdirSync(join(root, "apps/server/.output/server"), { recursive: true });
writeFileSync(join(root, "apps/server/.output/server/index.mjs"), "export const fixtureServer = true;\\n");
appendFileSync(join(root, ".build-local-count.txt"), "local-build\\n");
`,
  );
  mkdirSync(join(root, "apps/cli/src"), { recursive: true });
  writeFileSync(join(root, "apps/cli/src/cli.mjs"), FIXTURE_CLI);
  // Assembly-supplied legal texts in the helper directory (assembled layout).
  const helper = join(root, "dist/legal/helper");
  mkdirSync(helper, { recursive: true });
  for (const [name, text] of Object.entries(FIXTURE_MATERIALS)) {
    if (name !== opts.omitMaterial) writeFileSync(join(helper, name), text);
  }
  writeFileSync(join(helper, "legal-manifest.json"), FIXTURE_LEGAL_MANIFEST);
  // Byte-identical copy of the real wrapper entry at its documented position.
  writeFileSync(join(root, "scripts/helper-entry.mjs"), readFileSync(join(repoRoot, "scripts/helper-entry.mjs")));
  // Hooks copied by the tray helper preparation.
  mkdirSync(join(root, "hooks"), { recursive: true });
  writeFileSync(join(root, "hooks/pinar.js"), "fixture hook pinar.js\n");
  writeFileSync(join(root, "hooks/ensure.mjs"), "#!/usr/bin/env node\nconsole.log('fixture ensure hook');\n");
  return root;
}

function run(cmd: string, args: string[], extra: Record<string, string> = {}, cwd?: string) {
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...extra }, cwd });
  const diagnostic = r.error ? `spawn error: ${r.error.message}` : r.signal ? `signal: ${r.signal}` : "";
  return { status: r.status, stdout: r.stdout ?? "", stderr: [r.stderr ?? "", diagnostic].filter(Boolean).join("\n") };
}

function syntheticHome(): string {
  return mkdtempSync(join(tmpdir(), "pinar-wiring-home-"));
}

function localBuildCount(root: string): number {
  const file = join(root, ".build-local-count.txt");
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8").split("\n").filter(Boolean).length;
}

/** Removes the fixture root and its empty mkdtemp base directory. */
function teardown(root: string) {
  rmSync(root, { recursive: true, force: true });
  rmSync(root.slice(0, -" root".length), { recursive: true, force: true });
}

describe("standalone build wiring (scripts/build-binaries.mjs)", () => {
  let spaceRoot = "";

  test("compile plan is an argv array compiling the wrapper entry, never the raw CLI", () => {
    const argv = standaloneCompileArgs("/some/root", "bun-linux-x64", "/out dir/pinar-linux-x64");
    expect(Array.isArray(argv)).toBe(true);
    expect(argv.slice(0, 3)).toEqual(["build", "--compile", "--target=bun-linux-x64"]);
    expect(argv[3]).toBe("/some/root/scripts/helper-entry.mjs");
    expect(argv[4]).toBe("--outfile");
    expect(argv[5]).toBe("/out dir/pinar-linux-x64"); // path with a space, one argv element
    expect(argv.join(" ")).not.toContain("apps/cli/src/cli.mjs");
  });

  test("target selection keeps the subset/default/unknown contract (pure; default-all is the CLI's job)", () => {
    // The pure parser returns exactly what was requested; main() maps an
    // empty request to all targets before any build effect.
    expect(parseStandaloneTargets([]).selected).toHaveLength(0);
    const one = parseStandaloneTargets(["pinar-linux-x64"]);
    expect(one.selected?.map((t: any) => t.name)).toEqual(["pinar-linux-x64"]);
    const dup = parseStandaloneTargets(["pinar-linux-x64", "pinar-linux-x64"]);
    expect(dup.selected).toHaveLength(1);
    const bad = parseStandaloneTargets(["pinar-nope"]);
    expect(bad.error).toBe("Unknown build target(s): pinar-nope");
  });

  test("--help and a bad target are no-ops (exit + usage, no local build, no dist/bin)", () => {
    const root = createFixtureRoot();
    try {
      const help = run(BUN, [join(repoRoot, "scripts/build-binaries.mjs"), "--help"], {}, root);
      expect(help.status).toBe(0);
      expect(help.stdout).toContain("Usage: bun scripts/build-binaries.mjs");
      expect(localBuildCount(root)).toBe(0);
      expect(existsSync(join(root, "dist/bin"))).toBe(false);
      const bad = run(BUN, [join(repoRoot, "scripts/build-binaries.mjs"), "pinar-nope"], {}, root);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("Unknown build target(s): pinar-nope");
      expect(bad.stderr).toContain(usage().split("\n")[0]);
      expect(localBuildCount(root)).toBe(0, "bad target exits before the local build");
      expect(existsSync(join(root, "dist/bin"))).toBe(false);
    } finally {
      teardown(root);
    }
  });

  test("full sequence: local build once -> object snapshot -> wrapper compile (subset, spaces in paths)", async () => {
    spaceRoot = createFixtureRoot();
    try {
      const result = await buildStandaloneBinaries({
        root: spaceRoot,
        bun: BUN,
        selected: [HOST_TARGET],
        requiredVersion: BUN_VERSION, // fixture runs on the current toolchain
      });
      const binary = join(result.outDir, HOST_TARGET.name);
      expect(existsSync(binary)).toBe(true, "compiled binary emitted into dist/bin");
      expect(binary).toContain(" ", "fixture root with a space survived --outfile");
      expect(statSync(binary).mode & 0o111).not.toBe(0, "binary is executable");
      expect(statSync(binary).size).toBeGreaterThan(1_000_000, "embedded binary, not a stub");
      // Object snapshot accepted once, before the per-target loop.
      expect(localBuildCount(spaceRoot)).toBe(1, "local build ran exactly once (not duplicated)");
      const manifest = JSON.parse(readFileSync(join(spaceRoot, "dist/legal/helper/manifest.json"), "utf8"));
      const objectPath = join(spaceRoot, "dist/legal/helper/pinar.mjs");
      expect(createHash("sha256").update(readFileSync(objectPath)).digest("hex")).toBe(manifest.object.sha256);
      // Discriminates wrapper-compile from the old raw-CLI compile: only the
      // wrapper build carries the embedded legal texts and the legal flags.
      const home = syntheticHome();
      try {
        const relinking = run(binary, ["--relinking"], { HOME: home });
        expect(relinking.status).toBe(0, relinking.stderr);
        expect(relinking.stdout).toBe(FIXTURE_MATERIALS["RELINKING.md"]);
        const version = run(binary, ["--version"], { HOME: home });
        expect(version.status).toBe(0, version.stderr);
        expect(version.stdout).toBe("fixture-cli 0.0.1\n", "normal argv routed to the embedded object");
        expect(existsSync(join(result.outDir, "pinar.mjs"))).toBe(false, "no second object copy next to the binaries");
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    } finally {
      teardown(spaceRoot);
    }
  });

  test("minimum Bun 1.4.0 default builds and works; impossible minimum refuses (executed, never skipped)", async () => {
    const root = createFixtureRoot();
    try {
      const result = await buildStandaloneBinaries({ root, bun: BUN, selected: [HOST_TARGET] });
      const binary = join(result.outDir, HOST_TARGET.name);
      expect(existsSync(binary)).toBe(true, "minimum default builds the binary");
      expect(existsSync(join(root, "dist/legal/helper/manifest.json"))).toBe(true);
      const home = syntheticHome();
      try {
        const version = run(binary, ["--version"], { HOME: home });
        expect(version.status).toBe(0, version.stderr);
        expect(version.stdout).toBe("fixture-cli 0.0.1\n", "the default-built binary routes argv to the object");
      } finally {
        rmSync(home, { recursive: true, force: true });
      }

      // Explicit impossible requiredVersion: mismatch refusal on EVERY
      // runtime, including 1.4.0 — the control that never skips.
      const root2 = createFixtureRoot();
      try {
        await expect(
          buildStandaloneBinaries({ root: root2, bun: BUN, selected: [HOST_TARGET], requiredVersion: "0.1.0-not-a-version" }),
        ).rejects.toThrow(/require Bun 0\.1\.0-not-a-version or newer/);
        expect(existsSync(join(root2, "dist/bin", HOST_TARGET.name))).toBe(false, "no binary on impossible-version refusal");
        expect(existsSync(join(root2, "dist/legal/helper/manifest.json"))).toBe(false, "no manifest on impossible-version refusal");
      } finally {
        teardown(root2);
      }
    } finally {
      teardown(root);
    }
  });

  test("missing assembly legal materials refuse honestly (no faked inputs, no artifacts)", async () => {
    const root = createFixtureRoot({ omitMaterial: "LEGACY-LICENSE.txt" });
    try {
      let refusal: unknown = null;
      try {
        await buildStandaloneBinaries({ root, bun: BUN, selected: [HOST_TARGET], requiredVersion: BUN_VERSION });
      } catch (error) {
        refusal = error;
      }
      expect(refusal).not.toBeNull("missing legal material must refuse the build");
      const message = String((refusal as Error).message ?? refusal);
      expect(message).toMatch(/missing legal material/);
      expect(message).toMatch(/LEGACY-LICENSE\.txt/, "the refusal names the missing assembly file");
      expect(existsSync(join(root, "dist/bin", HOST_TARGET.name))).toBe(false);
      expect(existsSync(join(root, "dist/legal/helper/manifest.json"))).toBe(false);
    } finally {
      teardown(root);
    }
  });
});

describe("tray helper wiring (scripts/prepare-tray-helper.mjs)", () => {
  test("tray host contract: supported compile preserves hooks/object; unsupported host has no build effects", async () => {
    const root = createFixtureRoot();
    try {
      const result = await compileHelper({ root, bun: BUN, requiredVersion: BUN_VERSION });
      const trayExpected = process.platform === "darwin" || process.platform === "win32";
      if (!trayExpected) {
        // Linux intentionally has no tray; exercise the actual no-op contract.
        expect(result).toBeNull();
        expect(localBuildCount(root)).toBe(0);
        expect(existsSync(join(root, "apps/tray/helpers"))).toBe(false);
        expect(existsSync(join(root, "dist/legal/helper/manifest.json"))).toBe(false);
        return;
      }
      expect(result).not.toBeNull();
      const outfile = (result as any).outfile as string;
      expect(outfile.endsWith("pinar") || outfile.endsWith("pinar.exe")).toBe(true, "naming preserved");
      expect(existsSync(outfile)).toBe(true, "helper compiled into apps/tray/helpers");
      if (process.platform !== "win32") expect(statSync(outfile).mode & 0o111).not.toBe(0);
      expect(localBuildCount(root)).toBe(1, "local build ran exactly once");
      // Hook generation preserved.
      expect(readFileSync(join(dirname(outfile), "pinar.js"), "utf8")).toBe("fixture hook pinar.js\n");
      expect(readFileSync(join(dirname(outfile), "ensure.mjs"), "utf8")).toBe(
        "#!/usr/bin/env node\nconsole.log('fixture ensure hook');\n",
      );
      if (process.platform !== "win32") expect(statSync(join(dirname(outfile), "ensure.mjs")).mode & 0o111).not.toBe(0);
      // Embedded object extractable from the helper itself — no second copy.
      const manifest = JSON.parse(readFileSync(join(root, "dist/legal/helper/manifest.json"), "utf8"));
      const home = syntheticHome();
      try {
        const extract = run(outfile, ["--relink-object"], { HOME: home });
        expect(extract.status).toBe(0, extract.stderr);
        expect(createHash("sha256").update(Buffer.from(extract.stdout, "utf8")).digest("hex")).toBe(manifest.object.sha256);
        const version = run(outfile, ["--version"], { HOME: home });
        expect(version.stdout).toBe("fixture-cli 0.0.1\n");
        const helperDir = dirname(outfile);
        expect(existsSync(join(helperDir, "pinar.mjs"))).toBe(false, "no second object copy in the helpers dir");
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    } finally {
      teardown(root);
    }
  });
});

describe("electrobun config legal copy mapping (apps/tray/electrobun.config.ts)", () => {
  test("maps exactly the six helper-scope files into Legal/ and leaves the rest of the config intact", async () => {
    const config = (await import(new URL("../apps/tray/electrobun.config.ts", import.meta.url).href)).default;
    const copy: Record<string, string> = config.build.copy;
    const legalNames = [
      "EULA.md",
      "THIRD-PARTY-NOTICES.md",
      "LEGACY-LICENSE.txt",
      "RELINKING.md",
      "legal-manifest.json",
      "manifest.json", // the object/legal hash manifest
    ];
    for (const name of legalNames) {
      expect(copy[`../../dist/legal/helper/${name}`]).toBe(`Legal/${name}`);
    }
    // No second object copy into the app bundle.
    expect(Object.keys(copy).some((key) => key.endsWith("pinar.mjs"))).toBe(false);
    expect(Object.values(copy).some((value) => value.endsWith("pinar.mjs"))).toBe(false);
    // Pre-existing mappings and product invariants preserved.
    expect(copy["src/assets/tray-on.svg"]).toBe("views/assets/tray-on.svg");
    expect(copy["helpers/pinar.js"]).toBe("Helpers/pinar.js");
    expect(
      copy["helpers/pinar"] === "Helpers/pinar" || copy["helpers/pinar.exe"] === "Helpers/pinar.exe",
    ).toBe(true);
    expect(config.app.identifier).toBe("dev.pinar.local");
    expect(config.build.mainProcess).toBe("bun");
    expect(config.build.bun.entrypoint).toBe("src/bun/index.ts");
    expect(config.release.baseUrl).toContain("releases.pinar.dev/tray/latest");
  });
});
