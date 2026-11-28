import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SCOPES,
  SoftwareLegalError,
  assembleScope,
  buildScopeFiles,
  ensureNpmMaterial,
  findUnresolvedMarkers,
  main,
} from "./software-legal.mjs";
import { sha256Hex, sha256Text } from "./npm-notices.mjs";

const LOCKFILE_FIXTURE = "lockfile-fixture-v1\n";
const EULA_FIXTURE = "PINAR FIXTURE EULA\n\nThis is the canonical fixture EULA text.\nIt must be copied with exact bytes.\n";
const LEGACY_FIXTURE = "FIXTURE LEGACY LICENSE\nLegacy copyright text, verbatim bytes.\n";
const RELINKING_FIXTURE = "FIXTURE RELINKING\nTechnical source/relinking instructions (fixture).\n";
const NATIVE_NOTICES_FIXTURE = "# native runtime notices (fixture)\n\n## `bun@1.4.0`\n\n- Full fixture notice text.\n";

const DECLARATION_LABEL =
  "Declaration-only resolution. The upstream package declares the ISC license, but upstream distributes no copyright/license text for this package.";

const NPM_NOTICES_FIXTURE = `# npm production-closure notices (inventory)

Conservative declared npm production closure (fixture).

- Packages: 2

## \`promise-limit@2.7.0\`

- Notice source: declaration-only — ${DECLARATION_LABEL}

### \`ISC (canonical standard text — not an upstream-supplied notice)\` — sha256 \`${"a".repeat(64)}\`, 737 bytes

\`\`\`text
ISC License

Copyright <year> <owner>
\`\`\`

## \`fixture-mit@1.0.0\`

- Notice source: package files
`;

function npmInventoryFixture(lockfileSha: string, recordsSha: string | null = null): string {
  return `${JSON.stringify(
    {
      generator: "pinar/npm-notices",
      generatorVersion: "1",
      inputs: {
        command: "bun pm licenses --prod --json",
        lockfile: { name: "bun.lock", sha256: lockfileSha },
        records:
          recordsSha === null
            ? null
            : { name: "licenses/npm-notice-overrides.json", sha256: recordsSha, overrideEntries: 0, declarationEntries: 0 },
      },
      platform: "fixture",
      note: "fixture inventory",
      packageCount: 2,
      packages: [],
    },
    null,
    2,
  )}\n`;
}

type NativeFixture = "clean" | "incomplete" | "noComplete" | "emptyUnresolvedOnly" | null;

function makeFixtureRoot(
  name: string,
  opts: { native?: NativeFixture; relinking?: boolean; staleNpm?: boolean; corruptNpm?: boolean; eula?: boolean } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), `software-legal-${name}-`));
  const write = (rel: string, content: string) => {
    const abs = join(root, rel);
    mkdirSync(dirnameOf(abs), { recursive: true });
    writeFileSync(abs, content);
  };
  if (opts.eula !== false) write("EULA.md", EULA_FIXTURE);
  write("bun.lock", LOCKFILE_FIXTURE);
  write("licenses/legacy-license.txt", LEGACY_FIXTURE);
  if (opts.relinking) write("licenses/RELINKING.md", RELINKING_FIXTURE);
  const lockfileSha = sha256Text(LOCKFILE_FIXTURE);
  // Pre-existing dist/legal/npm material ("the cache"). Under the no-cache
  // assembly policy this is only meaningful as "material that a failed
  // regeneration must NOT be accepted as a fallback".
  write("dist/legal/npm/npm-notices.md", NPM_NOTICES_FIXTURE);
  write(
    "dist/legal/npm/npm-inventory.json",
    opts.corruptNpm ? "{ not json" : npmInventoryFixture(opts.staleNpm ? "f".repeat(64) : lockfileSha),
  );
  if (opts.native) {
    write("dist/legal/native/native-notices.md", NATIVE_NOTICES_FIXTURE);
    const inventory =
      opts.native === "clean"
        ? { complete: true, unresolved: [], components: [{ name: "bun", version: "1.4.0", text: "fixture text" }] }
        : opts.native === "incomplete"
          ? { complete: false, unresolved: ["zig-bsdiff@0.1.26", "zig-zstd@0.1.9"], components: [{ name: "bun", version: "1.4.0", text: "fixture text" }] }
          : opts.native === "noComplete"
            ? { unresolved: [], components: [] }
            : { unresolved: [] };
    write("dist/legal/native/native-inventory.json", `${JSON.stringify(inventory, null, 2)}\n`);
  }
  return root;
}

function dirnameOf(abs: string): string {
  return abs.slice(0, abs.lastIndexOf("/"));
}

function dirExists(abs: string): boolean {
  try {
    return statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Fixture stand-in for the npm producer's regeneration step: writes the
 * fixture npm material into <distDir>/legal/npm/ (the same write contract the
 * real regenerateNpmMaterial honors) and returns a producer-like result.
 * Injected through assembleScope's existing `regenerateNpm` parameter — the
 * tests never fake a global node_modules.
 */
function fixtureRegenerateNpm(
  notices: string = NPM_NOTICES_FIXTURE,
  inventory: string = npmInventoryFixture(sha256Text(LOCKFILE_FIXTURE)),
) {
  return async ({ distDir }: { root: string; distDir: string }) => {
    const npmDir = join(distDir, "legal", "npm");
    mkdirSync(npmDir, { recursive: true });
    writeFileSync(join(npmDir, "npm-notices.md"), notices);
    writeFileSync(join(npmDir, "npm-inventory.json"), inventory);
    return { markdown: notices, inventoryJson: inventory };
  };
}

function readScopeFiles(root: string, distDir: string, scope: string): Map<string, Buffer> {
  const dir = join(distDir, "legal", scope);
  const out = new Map<string, Buffer>();
  for (const entry of readdirSync(dir)) {
    if (statSync(join(dir, entry)).isFile()) out.set(entry, readFileSync(join(dir, entry)));
  }
  return out;
}

function expectSoftwareError(promise: Promise<unknown>, code: string): Promise<SoftwareLegalError> {
  return promise.then(
    () => {
      throw new Error(`expected SoftwareLegalError (${code}), nothing thrown`);
    },
    (err) => {
      if (err instanceof SoftwareLegalError && err.code === code) return err;
      throw new Error(`expected SoftwareLegalError (${code}), got: ${err?.message ?? String(err)}`);
    },
  );
}

describe("software-legal", () => {
  test("CLI: --help exits 0; no args and a bad scope exit 1; a regeneration failure exits 1 without scope output", async () => {
    expect(await main(["--help"])).toBe(0);
    expect(await main([])).toBe(1);
    expect(await main(["--scope", "bogus"])).toBe(1);
    const root = makeFixtureRoot("cli");
    const distDir = join(root, "dist");
    try {
      // The fixture root has no installed closure: the real npm regeneration
      // (bun pm licenses --prod --json) fails, and the CLI must exit 1 with no
      // scope output — the pre-existing dist/legal/npm material is NOT
      // accepted as a fallback (no cache).
      expect(await main(["--scope", "web", "--root", root, "--dist", distDir])).toBe(1);
      expect(dirExists(join(distDir, "legal", "web"))).toBe(false);
      expect(dirExists(join(distDir, "legal", "extension"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("exports the exact scope set", () => {
    expect(SCOPES).toEqual(["web", "extension", "helper"]);
  });

  test("findUnresolvedMarkers implements the agreed native contract", () => {
    expect(findUnresolvedMarkers({ complete: true, unresolved: [] })).toEqual([]);
    expect(findUnresolvedMarkers({ complete: true, unresolved: [], components: [] })).toEqual([]);
    const incomplete = findUnresolvedMarkers({ complete: false, unresolved: ["zig-bsdiff@0.1.26"] });
    expect(incomplete.some((m) => m.includes("complete=false"))).toBe(true);
    expect(incomplete.some((m) => m.includes("zig-bsdiff@0.1.26"))).toBe(true);
    const noComplete = findUnresolvedMarkers({ unresolved: [] });
    expect(noComplete.some((m) => m.includes("complete is missing or not a boolean"))).toBe(true);
    const contradictory = findUnresolvedMarkers({ complete: true, unresolved: ["x"] });
    expect(contradictory.some((m) => m.includes("1 unresolved component"))).toBe(true);
    const badType = findUnresolvedMarkers({ complete: true, unresolved: "nope" });
    expect(badType.some((m) => m.includes("not an array"))).toBe(true);
    expect(findUnresolvedMarkers(null).length).toBeGreaterThan(0);
  });

  test("web assembly: copied canonical byte parity + exact contract file set", async () => {
    const root = makeFixtureRoot("web");
    const distDir = join(root, "dist");
    try {
      await assembleScope({ root, distDir, scope: "web", regenerateNpm: fixtureRegenerateNpm() });
      const files = readScopeFiles(root, distDir, "web");
      expect([...files.keys()].sort()).toEqual(["EULA.md", "LEGACY-LICENSE.txt", "THIRD-PARTY-NOTICES.md", "legal-manifest.json", "npm-inventory.json"]);
      // exact canonical bytes (never re-wrapped or re-serialized)
      expect(files.get("EULA.md")?.equals(Buffer.from(EULA_FIXTURE, "utf8"))).toBe(true);
      expect(files.get("LEGACY-LICENSE.txt")?.equals(Buffer.from(LEGACY_FIXTURE, "utf8"))).toBe(true);
      // npm inventory copied byte-exact from the regenerated material
      const srcInventory = readFileSync(join(root, "dist/legal/npm/npm-inventory.json"));
      expect(files.get("npm-inventory.json")?.equals(srcInventory)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("manifest carries complete hashes/sizes of written files and source fingerprints", async () => {
    const root = makeFixtureRoot("manifest");
    const distDir = join(root, "dist");
    try {
      await assembleScope({ root, distDir, scope: "web", regenerateNpm: fixtureRegenerateNpm() });
      const files = readScopeFiles(root, distDir, "web");
      const manifest = JSON.parse(files.get("legal-manifest.json")?.toString("utf8") ?? "null") as {
        scope: string;
        runtime: { bun: string; platform: string };
        inputs: Record<string, { bytes: number; sha256: string }>;
        files: Array<{ path: string; bytes: number; sha256: string }>;
      };
      expect(manifest.scope).toBe("web");
      expect(typeof manifest.runtime.bun).toBe("string");
      expect(typeof manifest.runtime.platform).toBe("string");
      // every written file (the manifest cannot fingerprint itself) is fingerprinted
      // correctly and in sorted order
      const nonManifest = [...files.keys()].filter((n) => n !== "legal-manifest.json").sort();
      expect(manifest.files.map((f) => f.path)).toEqual(nonManifest);
      expect(files.has("legal-manifest.json")).toBe(true);
      for (const entry of manifest.files) {
        const buf = files.get(entry.path);
        expect(buf?.byteLength).toBe(entry.bytes);
        expect(sha256Hex(buf!)).toBe(entry.sha256);
      }
      // source fingerprints match the fixture sources
      expect(manifest.inputs["EULA.md"].sha256).toBe(sha256Text(EULA_FIXTURE));
      expect(manifest.inputs["licenses/legacy-license.txt"].sha256).toBe(sha256Text(LEGACY_FIXTURE));
      expect(manifest.inputs["dist/legal/npm/npm-notices.md"].sha256).toBe(sha256Text(NPM_NOTICES_FIXTURE));
      expect(manifest.inputs["dist/legal/npm/npm-inventory.json"].sha256).toBe(
        sha256Text(npmInventoryFixture(sha256Text(LOCKFILE_FIXTURE))),
      );
      expect(manifest.inputs["dist/legal/npm/npm-inventory.json"].lockfileSha256).toBe(sha256Text(LOCKFILE_FIXTURE));
      // the embedded section separator records the exact sha of the embedded material
      const thirdParty = files.get("THIRD-PARTY-NOTICES.md")?.toString("utf8") ?? "";
      expect(thirdParty).toContain(`source: dist/legal/npm/npm-notices.md; sha256 ${sha256Text(NPM_NOTICES_FIXTURE)}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("npm declaration-only resolution stays visibly separate in the assembled notices", async () => {
    const root = makeFixtureRoot("decl");
    const distDir = join(root, "dist");
    try {
      await assembleScope({ root, distDir, scope: "extension", regenerateNpm: fixtureRegenerateNpm() });
      const thirdParty = readScopeFiles(root, distDir, "extension").get("THIRD-PARTY-NOTICES.md")?.toString("utf8") ?? "";
      expect(thirdParty).toContain("# Third-Party Notices — Pinar extension");
      expect(thirdParty).toContain("does NOT ship the Bun/native runtime");
      expect(thirdParty).toContain("conservative declared npm production closure");
      // the declaration-only section is present verbatim and labelled
      expect(thirdParty).toContain("- Notice source: declaration-only — " + DECLARATION_LABEL);
      expect(thirdParty).toContain("ISC (canonical standard text — not an upstream-supplied notice)");
      expect(thirdParty).toContain("Copyright <year> <owner>");
      // the verbatim npm document is embedded (original bytes, not rewritten)
      expect(thirdParty).toContain(NPM_NOTICES_FIXTURE.trim());
      expect(thirdParty).toContain("BEGIN section: npm production closure");
      expect(thirdParty).toContain("END section: npm production closure");
      // web/extension must NOT embed a native section
      expect(thirdParty).not.toContain("BEGIN section: native runtime");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("npm material is regenerated on EVERY invocation: changed tracked records change the output (no stale cache accepted)", async () => {
    const root = makeFixtureRoot("transition");
    const distDir = join(root, "dist");
    try {
      // The regeneration step reads the tracked records file on every call
      // (mirroring the real producer: the inventory carries the records sha).
      const recordsPath = join(root, "licenses", "npm-notice-overrides.json");
      writeFileSync(recordsPath, JSON.stringify({ overrides: {} }));
      const regenFromRecords = async ({ distDir: d }: { root: string; distDir: string }) => {
        const recordsSha = sha256Text(readFileSync(recordsPath, "utf8"));
        const md = `${NPM_NOTICES_FIXTURE}\n\n(records fingerprint: ${recordsSha})\n`;
        const npmDir = join(d, "legal", "npm");
        mkdirSync(npmDir, { recursive: true });
        writeFileSync(join(npmDir, "npm-notices.md"), md);
        writeFileSync(join(npmDir, "npm-inventory.json"), npmInventoryFixture(sha256Text(LOCKFILE_FIXTURE), recordsSha));
        return { markdown: md, inventoryJson: npmInventoryFixture(sha256Text(LOCKFILE_FIXTURE), recordsSha) };
      };
      const a = await assembleScope({ root, distDir, scope: "web", regenerateNpm: regenFromRecords });
      const first = readScopeFiles(root, distDir, "web");
      const firstSha = sha256Text(readFileSync(recordsPath, "utf8"));
      // Change the tracked records input; the next call must regenerate from
      // the new data — the previously written (cached) material is NOT reused.
      writeFileSync(recordsPath, JSON.stringify({ overrides: { "fixture-mit": { "1.0.0": {} } } }));
      const secondSha = sha256Text(readFileSync(recordsPath, "utf8"));
      expect(secondSha).not.toBe(firstSha);
      const b = await assembleScope({ root, distDir, scope: "web", regenerateNpm: regenFromRecords });
      const second = readScopeFiles(root, distDir, "web");
      expect(second.get("legal-manifest.json")?.equals(first.get("legal-manifest.json")!)).toBe(false);
      const secondNotices = second.get("THIRD-PARTY-NOTICES.md")?.toString("utf8") ?? "";
      expect(secondNotices).toContain(`(records fingerprint: ${secondSha})`);
      expect(secondNotices).not.toContain(`(records fingerprint: ${firstSha})`);
      const secondManifest = JSON.parse(second.get("legal-manifest.json")?.toString("utf8") ?? "null") as {
        inputs: Record<string, { recordsSha256?: string | null }>;
      };
      expect(secondManifest.inputs["dist/legal/npm/npm-inventory.json"].recordsSha256).toBe(secondSha);
      // and the first run's manifest carried the first fingerprint
      const firstManifest = JSON.parse(first.get("legal-manifest.json")?.toString("utf8") ?? "null") as {
        inputs: Record<string, { recordsSha256?: string | null }>;
      };
      expect(firstManifest.inputs["dist/legal/npm/npm-inventory.json"].recordsSha256).toBe(firstSha);
      expect(a.npmRegenerated).toBe(true);
      expect(b.npmRegenerated).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("helper refuses while the native material is missing, while web succeeds", async () => {
    const root = makeFixtureRoot("helper-missing", { relinking: true });
    const distDir = join(root, "dist");
    try {
      await assembleScope({ root, distDir, scope: "web", regenerateNpm: fixtureRegenerateNpm() });
      expect(readScopeFiles(root, distDir, "web").has("EULA.md")).toBe(true);
      const err = await expectSoftwareError(
        assembleScope({ root, distDir, scope: "helper", regenerateNpm: fixtureRegenerateNpm() }),
        "helper-missing-native",
      );
      expect(err.message).toContain("dist/legal/native/native-notices.md");
      expect(err.message).toContain("dist/legal/native/native-inventory.json");
      expect(err.message).toContain("no placeholder green");
      // nothing written for the helper scope
      expect(dirExists(join(distDir, "legal/helper"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("helper refuses incomplete native output (complete=false or unresolved entries, or contract drift)", async () => {
    for (const native of ["incomplete", "noComplete", "emptyUnresolvedOnly"] as const) {
      const root = makeFixtureRoot(`helper-${native}`, { native, relinking: true });
      const distDir = join(root, "dist");
      try {
        const err = await expectSoftwareError(
          assembleScope({ root, distDir, scope: "helper", regenerateNpm: fixtureRegenerateNpm() }),
          "native-inventory-unresolved",
        );
        expect(err.message).toContain("helper scope refuses (no placeholder green)");
        expect(dirExists(join(distDir, "legal/helper"))).toBe(false);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
    // the exact component names are reported for an incomplete run
    const root2 = makeFixtureRoot("helper-names", { native: "incomplete", relinking: true });
    const distDir2 = join(root2, "dist");
    try {
      const err = await expectSoftwareError(
        assembleScope({ root: root2, distDir: distDir2, scope: "helper", regenerateNpm: fixtureRegenerateNpm() }),
        "native-inventory-unresolved",
      );
      expect(err.message).toContain("zig-bsdiff@0.1.26");
      expect(err.message).toContain("zig-zstd@0.1.9");
    } finally {
      rmSync(root2, { recursive: true, force: true });
    }
  });

  test("helper assembles only on a complete native inventory + RELINKING.md (byte parity, both sections)", async () => {
    const root = makeFixtureRoot("helper-ok", { native: "clean", relinking: true });
    const distDir = join(root, "dist");
    try {
      const result = await assembleScope({ root, distDir, scope: "helper", regenerateNpm: fixtureRegenerateNpm() });
      const files = readScopeFiles(root, distDir, "helper");
      expect([...files.keys()].sort()).toEqual(["EULA.md", "LEGACY-LICENSE.txt", "RELINKING.md", "THIRD-PARTY-NOTICES.md", "legal-manifest.json"]);
      expect(files.get("RELINKING.md")?.equals(Buffer.from(RELINKING_FIXTURE, "utf8"))).toBe(true);
      expect(files.get("EULA.md")?.equals(Buffer.from(EULA_FIXTURE, "utf8"))).toBe(true);
      // helper does NOT copy the npm inventory as a standalone file (contract file set)
      expect(files.has("npm-inventory.json")).toBe(false);
      const thirdParty = files.get("THIRD-PARTY-NOTICES.md")?.toString("utf8") ?? "";
      expect(thirdParty).toContain("BEGIN section: npm production closure");
      expect(thirdParty).toContain("END section: npm production closure");
      expect(thirdParty).toContain("BEGIN section: native runtime");
      expect(thirdParty).toContain("END section: native runtime");
      expect(thirdParty).toContain(NPM_NOTICES_FIXTURE.trim());
      expect(thirdParty).toContain(NATIVE_NOTICES_FIXTURE.trim());
      expect(thirdParty).toContain("RELINKING.md` (same directory)");
      expect(thirdParty).not.toContain("does NOT ship the Bun/native runtime");
      // native fingerprint present in the manifest
      const manifest = JSON.parse(files.get("legal-manifest.json")?.toString("utf8") ?? "null") as { inputs: Record<string, { sha256: string }> };
      expect(manifest.inputs["dist/legal/native/native-notices.md"].sha256).toBe(sha256Text(NATIVE_NOTICES_FIXTURE));
      expect(manifest.inputs["licenses/RELINKING.md"].sha256).toBe(sha256Text(RELINKING_FIXTURE));
      expect(result.files.map((f) => f.name).sort()).toEqual([...files.keys()].sort());
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a missing RELINKING.md refuses the helper scope (no placeholder)", async () => {
    const root = makeFixtureRoot("helper-no-relink", { native: "clean" });
    const distDir = join(root, "dist");
    try {
      const err = await expectSoftwareError(
        assembleScope({ root, distDir, scope: "helper", regenerateNpm: fixtureRegenerateNpm() }),
        "missing-material",
      );
      expect(err.message).toContain("licenses/RELINKING.md");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a regeneration failure refuses before any output: pre-existing npm material on disk is never accepted (fresh, stale or corrupt)", async () => {
    const disabled = async () => {
      throw new Error("regeneration-disabled-in-test");
    };
    // Fresh, stale and corrupt pre-existing dist/legal/npm material must ALL
    // be refused when regeneration fails — the assembly has no cache branch.
    for (const opts of [{}, { staleNpm: true }, { corruptNpm: true }] as const) {
      const root = makeFixtureRoot("nogen", opts);
      const distDir = join(root, "dist");
      try {
        const err = await expectSoftwareError(assembleScope({ root, distDir, scope: "web", regenerateNpm: disabled }), "npm-material-unavailable");
        expect(err.message).toContain("regeneration-disabled-in-test");
        expect(err.message).toContain("no stale fallback");
        expect(dirExists(join(distDir, "legal/web"))).toBe(false);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
    // ensureNpmMaterial exposes the same policy directly
    const root2 = makeFixtureRoot("nogen-direct");
    const distDir2 = join(root2, "dist");
    try {
      await expectSoftwareError(ensureNpmMaterial(root2, distDir2, { regenerateNpm: disabled }), "npm-material-unavailable");
    } finally {
      rmSync(root2, { recursive: true, force: true });
    }
  });

  test("a missing canonical EULA refuses before output", async () => {
    const root = makeFixtureRoot("no-eula", { eula: false });
    const distDir = join(root, "dist");
    try {
      const err = await expectSoftwareError(
        assembleScope({ root, distDir, scope: "web", regenerateNpm: fixtureRegenerateNpm() }),
        "missing-material",
      );
      expect(err.message).toContain("EULA.md");
      expect(dirExists(join(distDir, "legal/web"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a missing lockfile refuses before any npm regeneration attempt", async () => {
    const root = makeFixtureRoot("no-lock");
    rmSync(join(root, "bun.lock"));
    const distDir = join(root, "dist");
    let attempted = false;
    try {
      const err = await expectSoftwareError(
        assembleScope({
          root,
          distDir,
          scope: "web",
          regenerateNpm: async () => {
            attempted = true;
          },
        }),
        "missing-material",
      );
      expect(err.message).toContain("bun.lock");
      expect(attempted).toBe(false); // the lockfile precondition is checked before regeneration
      expect(dirExists(join(distDir, "legal/web"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("output is deterministic and leak-free across runs and fixture locations", async () => {
    const root = makeFixtureRoot("det1");
    const distDir = join(root, "dist");
    try {
      const a = await assembleScope({ root, distDir, scope: "web", regenerateNpm: fixtureRegenerateNpm() });
      const first = readScopeFiles(root, distDir, "web");
      const again = await assembleScope({ root, distDir, scope: "web", regenerateNpm: fixtureRegenerateNpm() });
      const second = readScopeFiles(root, distDir, "web");
      expect(again.files.map((f) => f.sha256).join()).toBe(a.files.map((f) => f.sha256).join());
      for (const [name, buf] of first) expect(second.get(name)?.equals(buf!)).toBe(true);
      // a second fixture location with identical content produces identical bytes
      const root2 = makeFixtureRoot("det2");
      const distDir2 = join(root2, "dist");
      try {
        await assembleScope({ root: root2, distDir: distDir2, scope: "web", regenerateNpm: fixtureRegenerateNpm() });
        const third = readScopeFiles(root2, distDir2, "web");
        for (const [name, buf] of first) expect(third.get(name)?.equals(buf!)).toBe(true);
        const combined = [...third.values()].map((b) => b.toString("utf8")).join("\n");
        expect(combined).not.toContain(root);
        expect(combined).not.toContain(root2);
        expect(combined).not.toContain("/Users/");
        expect(combined).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
        expect(combined).not.toContain(process.env.HOME ?? "__no-home__");
      } finally {
        rmSync(root2, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("pure buildScopeFiles: no FS, deterministic, refuses contract violations", () => {
    const eula = Buffer.from(EULA_FIXTURE, "utf8");
    const legacy = Buffer.from(LEGACY_FIXTURE, "utf8");
    const npmMd = Buffer.from(NPM_NOTICES_FIXTURE, "utf8");
    const npmInv = Buffer.from(npmInventoryFixture("e".repeat(64)), "utf8");
    const native = Buffer.from(NATIVE_NOTICES_FIXTURE, "utf8");
    const relinking = Buffer.from(RELINKING_FIXTURE, "utf8");
    const runtime = { bun: "1.4.4", platform: "fixture" };
    const web1 = buildScopeFiles({ scope: "web", eula, legacy, npmNotices: npmMd, npmInventory: npmInv, runtime });
    const web2 = buildScopeFiles({ scope: "web", eula, legacy, npmNotices: npmMd, npmInventory: npmInv, runtime });
    expect(web1.manifestText).toBe(web2.manifestText);
    expect(web1.files.map((f) => f.sha256).join()).toBe(web2.files.map((f) => f.sha256).join());
    const helper = buildScopeFiles({ scope: "helper", eula, legacy, npmNotices: npmMd, npmInventory: npmInv, nativeNotices: native, relinking, runtime });
    expect(helper.files.map((f) => f.name).sort()).toEqual(["EULA.md", "LEGACY-LICENSE.txt", "RELINKING.md", "THIRD-PARTY-NOTICES.md"]);
    const manifest = JSON.parse(web1.manifestText);
    expect(manifest.generator).toBe("pinar/software-legal");
    expect(manifest.runtime).toEqual(runtime);
    expect(() => buildScopeFiles({ scope: "web", eula, legacy, npmNotices: npmMd, npmInventory: npmInv, nativeNotices: native, runtime })).toThrow(SoftwareLegalError);
    expect(() => buildScopeFiles({ scope: "helper", eula, legacy, npmNotices: npmMd, npmInventory: npmInv, runtime })).toThrow(SoftwareLegalError);
    expect(() => buildScopeFiles({ scope: "unknown", eula, legacy, npmNotices: npmMd, npmInventory: npmInv, runtime })).toThrow(SoftwareLegalError);
  });
});
