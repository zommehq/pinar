import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, readFileSync, writeFileSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, createServer, loadConfigFromFile, resolveConfig } from "vite";
import { fileURLToPath } from "node:url";
import {
  DEST_DIR_BY_SCOPE,
  PLUGIN_NAME,
  PrepareLegalAssetsError,
  main,
  prepareLegalAssets,
  prepareLegalAssetsVitePlugin,
  resolveRepoRoot,
} from "./prepare-legal-assets.mjs";
import { SoftwareLegalError } from "./software-legal.mjs";
import { sha256Hex, sha256Text } from "./npm-notices.mjs";

const LOCKFILE_FIXTURE = "lockfile-fixture-v1\n";
const EULA_FIXTURE = "PINAR FIXTURE EULA\n\nCanonical fixture EULA text, byte-exact.\n";
const LEGACY_FIXTURE = "FIXTURE LEGACY LICENSE\nVerbatim legacy bytes.\n";
const RELINKING_FIXTURE = "FIXTURE RELINKING\nTechnical source/relinking instructions (tracked fixture).\n";
const NATIVE_NOTICES_FIXTURE = "# native runtime notices (fixture)\n\n## `bun@1.4.0`\n\n- Full fixture notice text.\n";
const NPM_NOTICES_FIXTURE = "# npm production-closure notices (fixture)\n\n- Packages: 1\n\n## `fixture-mit@1.0.0`\n\n- Notice source: package files\n";

function npmInventoryFixture(lockfileSha: string): string {
  return `${JSON.stringify(
    {
      generator: "pinar/npm-notices",
      generatorVersion: "1",
      inputs: {
        command: "bun pm licenses --prod --json",
        lockfile: { name: "bun.lock", sha256: lockfileSha },
        records: null,
      },
      platform: "fixture",
      note: "fixture inventory",
      packageCount: 1,
      packages: [],
    },
    null,
    2,
  )}\n`;
}

type NativeVariant = "clean" | "incomplete";

function makeFixtureRoot(name: string, opts: { relinking?: boolean; withLockfile?: boolean } = {}): string {
  const root = mkdtempSync(join(tmpdir(), `legal-assets-${name}-`));
  const write = (rel: string, content: string) => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  };
  write("package.json", JSON.stringify({ name: "fixture-root", version: "0.0.0", private: true }, null, 2));
  write("EULA.md", EULA_FIXTURE);
  if (opts.withLockfile !== false) write("bun.lock", LOCKFILE_FIXTURE);
  write("licenses/legacy-license.txt", LEGACY_FIXTURE);
  if (opts.relinking) write("licenses/RELINKING.md", RELINKING_FIXTURE);
  // Pre-existing dist/legal/npm material: under the no-cache policy this is
  // only meaningful as material a failed regeneration must NOT be accepted as.
  write("dist/legal/npm/npm-notices.md", NPM_NOTICES_FIXTURE);
  write("dist/legal/npm/npm-inventory.json", npmInventoryFixture(sha256Text(LOCKFILE_FIXTURE)));
  return root;
}

/** Fixture stand-in for the npm producer's regeneration step (same write contract as the real one). */
function fixtureRegenerateNpm() {
  return async ({ distDir }: { root: string; distDir: string }) => {
    const npmDir = join(distDir, "legal", "npm");
    mkdirSync(npmDir, { recursive: true });
    writeFileSync(join(npmDir, "npm-notices.md"), NPM_NOTICES_FIXTURE);
    writeFileSync(join(npmDir, "npm-inventory.json"), npmInventoryFixture(sha256Text(LOCKFILE_FIXTURE)));
    return { markdown: NPM_NOTICES_FIXTURE, inventoryJson: npmInventoryFixture(sha256Text(LOCKFILE_FIXTURE)) };
  };
}

/** Fixture stand-in for the offline native-notices producer (same output contract). */
function fixtureRunNativeProducer(variant: NativeVariant) {
  return (root: string, outDir: string) => {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "native-notices.md"), NATIVE_NOTICES_FIXTURE);
    const inventory =
      variant === "clean"
        ? { complete: true, unresolved: [], components: [{ name: "bun", version: "1.4.0", text: "fixture text" }] }
        : { complete: false, unresolved: ["zig-bsdiff@0.1.26"], components: [] };
    writeFileSync(join(outDir, "native-inventory.json"), `${JSON.stringify(inventory, null, 2)}\n`);
    writeFileSync(join(outDir, "RELINKING.md"), "native-generated relinking (fixture)\n");
  };
}

function readDir(abs: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  if (statSync(abs).isDirectory()) {
    for (const entry of readdirSync(abs)) {
      const p = join(abs, entry);
      if (statSync(p).isFile()) out.set(entry, readFileSync(p));
    }
  }
  return out;
}

describe("prepare-legal-assets", () => {
  test("Vite can bundle a config importing the real preparation module", async () => {
    const root = realpathSync(makeFixtureRoot("bundled-config"));
    const modulePath = fileURLToPath(new URL("./prepare-legal-assets.mjs", import.meta.url));
    try {
      const configPath = join(root, "vite.config.mjs");
      writeFileSync(configPath, `import { prepareLegalAssetsVitePlugin } from ${JSON.stringify(modulePath)};\nexport default { plugins: [prepareLegalAssetsVitePlugin({ scope: "web" })] };\n`);
      const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configPath, root, "silent");
      expect(loaded).not.toBeNull();
      expect(loaded!.config.plugins?.[0]).toMatchObject({ name: PLUGIN_NAME });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  for (const command of ["build", "serve"] as const) {
    test(`actual Vite ${command} invokes preparation before serving or copying public files`, async () => {
      const root = realpathSync(makeFixtureRoot(`vite-consumer-${command}`));
      let server: Awaited<ReturnType<typeof createServer>> | undefined;
      try {
        writeFileSync(join(root, "index.html"), '<script type="module" src="/main.js"></script>');
        writeFileSync(join(root, "main.js"), 'document.title = "Legal fixture";');
        const plugin = prepareLegalAssetsVitePlugin({ scope: "web", root, regenerateNpm: fixtureRegenerateNpm() });
        const config = {
          configFile: false as const,
          root,
          publicDir: join(root, "apps/server/public"),
          plugins: [plugin],
          logLevel: "silent" as const,
        };
        // Historical defect as a fixture-only control: Vite ignores an
        // unsupported apply value, so calling the hook directly proves less.
        const excluded = await resolveConfig({ ...config, plugins: [{ ...plugin, apply: "all" } as any] }, command);
        expect(excluded.plugins.some((item) => item.name === PLUGIN_NAME)).toBe(false);
        expect(() => readFileSync(join(root, "apps/server/public/licenses/EULA.md"))).toThrow();
        if (command === "build") {
          await build({ ...config, build: { outDir: join(root, "dist/site") } });
          expect(readFileSync(join(root, "dist/site/licenses/EULA.md"), "utf8")).toBe(EULA_FIXTURE);
        } else {
          server = await createServer({ ...config, server: { host: "127.0.0.1", port: 0 } });
          await server.listen();
          const address = server.httpServer!.address();
          expect(address && typeof address !== "string").toBe(true);
          const port = (address as { port: number }).port;
          expect(port < 17373 || port > 17382).toBe(true);
          const response = await fetch(`http://127.0.0.1:${port}/licenses/EULA.md`);
          expect(response.status).toBe(200);
          expect(await response.text()).toBe(EULA_FIXTURE);
        }
      } finally {
        await server?.close();
        rmSync(root, { recursive: true, force: true });
      }
    }, 60000);
  }

  test("resolveRepoRoot: verified explicit root; refuses missing package.json and nonexistent paths; derives from import.meta.url", () => {
    const root = makeFixtureRoot("resolve");
    try {
      expect(resolveRepoRoot(root)).toBe(root);
      expect(() => resolveRepoRoot(join(root, "does-not-exist"))).toThrow(PrepareLegalAssetsError);
      const noPackage = mkdtempSync(join(tmpdir(), "legal-assets-nopkg-"));
      try {
        expect(() => resolveRepoRoot(noPackage)).toThrow(/no package.json/);
      } finally {
        rmSync(noPackage, { recursive: true, force: true });
      }
      const defaultRoot = resolveRepoRoot(undefined);
      expect(realpathSync(defaultRoot)).toBe(realpathSync(join(dirname(fileURLToPath(import.meta.url)), "..")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("web: correct destination label + byte-parity staging (exact contract file set)", async () => {
    const root = makeFixtureRoot("web");
    try {
      const result = await prepareLegalAssets({ scope: "web", root, distDir: join(root, "dist"), regenerateNpm: fixtureRegenerateNpm() });
      expect(result.stagedInto).toBe("apps/server/public/licenses");
      expect(DEST_DIR_BY_SCOPE.web).toBe(join("apps", "server", "public", "licenses"));
      expect(DEST_DIR_BY_SCOPE.extension).toBe(join("extension", "licenses"));
      expect(DEST_DIR_BY_SCOPE.helper).toBe(DEST_DIR_BY_SCOPE.web);
      const staged = readDir(join(root, DEST_DIR_BY_SCOPE.web));
      const assembled = readDir(join(root, "dist", "legal", "web"));
      expect([...staged.keys()].sort()).toEqual(["EULA.md", "LEGACY-LICENSE.txt", "THIRD-PARTY-NOTICES.md", "legal-manifest.json", "npm-inventory.json"]);
      for (const [name, buf] of staged) expect(buf.equals(assembled.get(name)!)).toBe(true); // staged == assembled bytes
      expect(staged.get("EULA.md")!.equals(Buffer.from(EULA_FIXTURE, "utf8"))).toBe(true);
      expect(result.stagedFiles.map((f) => f.sha256).sort()).toEqual([...staged.entries()].map(([, b]) => sha256Hex(b)).sort());
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("extension: staged into extension/licenses with the extension contract set", async () => {
    const root = makeFixtureRoot("ext");
    try {
      const result = await prepareLegalAssets({ scope: "extension", root, distDir: join(root, "dist"), regenerateNpm: fixtureRegenerateNpm() });
      expect(result.stagedInto).toBe("extension/licenses");
      const staged = readDir(join(root, DEST_DIR_BY_SCOPE.extension));
      expect([...staged.keys()].sort()).toEqual(["EULA.md", "LEGACY-LICENSE.txt", "THIRD-PARTY-NOTICES.md", "legal-manifest.json", "npm-inventory.json"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("helper: staged into the web public dir with RELINKING.md and no npm-inventory.json", async () => {
    const root = makeFixtureRoot("helper", { relinking: true });
    try {
      const result = await prepareLegalAssets({
        scope: "helper",
        root,
        distDir: join(root, "dist"),
        regenerateNpm: fixtureRegenerateNpm(),
        runNativeProducer: fixtureRunNativeProducer("clean"),
      });
      expect(result.stagedInto).toBe("apps/server/public/licenses");
      expect(result.nativeProduced).toBe(true);
      const staged = readDir(join(root, DEST_DIR_BY_SCOPE.helper));
      expect([...staged.keys()].sort()).toEqual(["EULA.md", "LEGACY-LICENSE.txt", "RELINKING.md", "THIRD-PARTY-NOTICES.md", "legal-manifest.json"]);
      expect(staged.get("RELINKING.md")!.equals(Buffer.from(RELINKING_FIXTURE, "utf8"))).toBe(true);
      expect(staged.has("npm-inventory.json")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("helper <-> web transitions: each scope family's generated leftover is removed only after the other scope stages successfully", async () => {
    const root = makeFixtureRoot("transition", { relinking: true });
    try {
      const distDir = join(root, "dist");
      const destDir = join(root, DEST_DIR_BY_SCOPE.web);
      await prepareLegalAssets({
        scope: "helper",
        root,
        distDir,
        regenerateNpm: fixtureRegenerateNpm(),
        runNativeProducer: fixtureRunNativeProducer("clean"),
      });
      expect(readDir(destDir).has("RELINKING.md")).toBe(true);
      // helper -> web: the obsolete helper-generated RELINKING.md goes after a successful web staging.
      const webResult = await prepareLegalAssets({ scope: "web", root, distDir, regenerateNpm: fixtureRegenerateNpm() });
      expect(webResult.removedObsolete).toEqual(["RELINKING.md"]);
      const afterWeb = readDir(destDir);
      expect(afterWeb.has("RELINKING.md")).toBe(false);
      expect(afterWeb.has("npm-inventory.json")).toBe(true);
      expect(afterWeb.get("EULA.md")!.equals(Buffer.from(EULA_FIXTURE, "utf8"))).toBe(true);
      // web -> helper: the obsolete web-generated npm-inventory.json goes after a successful helper staging.
      const helperResult = await prepareLegalAssets({
        scope: "helper",
        root,
        distDir,
        regenerateNpm: fixtureRegenerateNpm(),
        runNativeProducer: fixtureRunNativeProducer("clean"),
      });
      expect(helperResult.removedObsolete).toEqual(["npm-inventory.json"]);
      const afterHelper = readDir(destDir);
      expect(afterHelper.has("npm-inventory.json")).toBe(false);
      expect(afterHelper.has("RELINKING.md")).toBe(true);
      // Failure path: a refused web staging must NOT remove the prior helper RELINKING.md.
      const failing = async () => {
        throw new Error("regeneration-disabled-in-test");
      };
      await prepareLegalAssets({ scope: "web", root, distDir, regenerateNpm: failing }).then(
        () => {
          throw new Error("expected npm-material-unavailable");
        },
        (err) => {
          expect(err).toBeInstanceOf(SoftwareLegalError);
          expect(err.code).toBe("npm-material-unavailable");
        },
      );
      expect(readDir(destDir).has("RELINKING.md")).toBe(true); // still present after a refused staging
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("unrecognized destination entries are refused (user file, symlink, directory); prior bytes preserved; clean re-stage succeeds", async () => {
    const root = makeFixtureRoot("unrecognized");
    try {
      const destDir = join(root, DEST_DIR_BY_SCOPE.web);
      await prepareLegalAssets({ scope: "web", root, distDir: join(root, "dist"), regenerateNpm: fixtureRegenerateNpm() });
      const priorEula = readDir(destDir).get("EULA.md")!;
      const userAsset = "user asset that must be preserved\n";
      writeFileSync(join(destDir, "user-asset.txt"), userAsset);
      symlinkSync(join(root, "EULA.md"), join(destDir, "link-eula"));
      mkdirSync(join(destDir, "nested"), { recursive: true });
      let err;
      try {
        await prepareLegalAssets({ scope: "web", root, distDir: join(root, "dist"), regenerateNpm: fixtureRegenerateNpm() });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(PrepareLegalAssetsError);
      expect(err.code).toBe("unrecognized-destination");
      expect(err.message).toContain("user-asset.txt");
      expect(err.message).toContain("link-eula");
      expect(err.message).toContain("nested");
      // prior contents preserved untouched
      expect(readFileSync(join(destDir, "user-asset.txt"), "utf8")).toBe(userAsset);
      expect(readDir(destDir).get("EULA.md")!.equals(priorEula)).toBe(true);
      // with the foreign entries gone, staging converges
      rmSync(join(destDir, "user-asset.txt"));
      rmSync(join(destDir, "link-eula"));
      rmSync(join(destDir, "nested"), { recursive: true });
      const again = await prepareLegalAssets({ scope: "web", root, distDir: join(root, "dist"), regenerateNpm: fixtureRegenerateNpm() });
      expect(readDir(destDir).get("EULA.md")!.equals(priorEula)).toBe(true);
      expect(again.removedObsolete).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("helper native gates: incomplete native inventory refuses (honest, no dest); a producer failure refuses; web is unaffected", async () => {
    const root = makeFixtureRoot("native-gates", { relinking: true });
    try {
      const distDir = join(root, "dist");
      let incompleteErr;
      try {
        await prepareLegalAssets({
          scope: "helper",
          root,
          distDir,
          regenerateNpm: fixtureRegenerateNpm(),
          runNativeProducer: fixtureRunNativeProducer("incomplete"),
        });
      } catch (e) {
        incompleteErr = e;
      }
      expect(incompleteErr).toBeInstanceOf(SoftwareLegalError);
      expect(incompleteErr.code).toBe("native-inventory-unresolved");
      expect(incompleteErr.message).toContain("no placeholder green");
      expect(incompleteErr.message).toContain("zig-bsdiff@0.1.26");
      let helperDir = true;
      try {
        helperDir = statSync(join(root, DEST_DIR_BY_SCOPE.helper)).isDirectory();
      } catch {
        helperDir = false;
      }
      expect(helperDir).toBe(false); // nothing staged for the helper scope
      // a producer that fails (e.g. missing registry material) is wrapped
      const failing = () => {
        throw new Error("missing native material (fixture refusal)");
      };
      let producerErr;
      try {
        await prepareLegalAssets({ scope: "helper", root, distDir, regenerateNpm: fixtureRegenerateNpm(), runNativeProducer: failing });
      } catch (e) {
        producerErr = e;
      }
      expect(producerErr).toBeInstanceOf(PrepareLegalAssetsError);
      expect(producerErr.code).toBe("native-producer-failed");
      expect(producerErr.message).toContain("missing native material (fixture refusal)");
      // web/extension assembly does not depend on the native producer
      const web = await prepareLegalAssets({ scope: "web", root, distDir, regenerateNpm: fixtureRegenerateNpm() });
      expect(web.stagedInto).toBe("apps/server/public/licenses");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("staged public JSON is leak-free (no repo root, no absolute user paths, no timestamps)", async () => {
    const root = makeFixtureRoot("leak");
    try {
      await prepareLegalAssets({ scope: "web", root, distDir: join(root, "dist"), regenerateNpm: fixtureRegenerateNpm() });
      const staged = readDir(join(root, DEST_DIR_BY_SCOPE.web));
      const combined = [...staged.values()].map((b) => b.toString("utf8")).join("\n");
      expect(combined).not.toContain(root);
      expect(combined).not.toContain("/Users/");
      expect(combined).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      expect(combined).not.toContain(process.env.HOME ?? "__no-home__");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("Vite adapter: configResolved runs the same preparation before the public snapshot (context-independent, idempotent)", async () => {
    const root = makeFixtureRoot("vite");
    try {
      expect(() => prepareLegalAssetsVitePlugin({ scope: "bogus" })).toThrow(PrepareLegalAssetsError);
      const plugin = prepareLegalAssetsVitePlugin({
        scope: "extension",
        root,
        distDir: join(root, "dist"),
        regenerateNpm: fixtureRegenerateNpm(),
      });
      expect(plugin.name).toBe(PLUGIN_NAME);
      expect(plugin.apply).toBeUndefined();
      // invoked exactly like a Vite hook: no context argument, no `this`.
      expect(await plugin.configResolved()).toBeUndefined();
      const destDir = join(root, DEST_DIR_BY_SCOPE.extension);
      const one = readDir(destDir);
      expect(await plugin.configResolved()).toBeUndefined();
      const two = readDir(destDir);
      for (const [name, buf] of one) expect(two.get(name)?.equals(buf)).toBe(true);
      // `apply: 'build'` is honored when given
      expect(prepareLegalAssetsVitePlugin({ scope: "web", apply: "build" }).apply).toBe("build");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a failed regeneration stops the preparation: the previously staged bytes stay untouched (no stale fallback, no partial overwrite)", async () => {
    const root = makeFixtureRoot("stale-stop");
    try {
      const distDir = join(root, "dist");
      const destDir = join(root, DEST_DIR_BY_SCOPE.web);
      await prepareLegalAssets({ scope: "web", root, distDir, regenerateNpm: fixtureRegenerateNpm() });
      const before = readDir(destDir);
      const failing = async () => {
        throw new Error("regeneration-disabled-in-test");
      };
      let err;
      try {
        await prepareLegalAssets({ scope: "web", root, distDir, regenerateNpm: failing });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SoftwareLegalError);
      expect(err.code).toBe("npm-material-unavailable");
      const after = readDir(destDir);
      expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
      for (const [name, buf] of before) expect(after.get(name)?.equals(buf)).toBe(true); // bytes untouched
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("CLI: --help exits 0; no args and a bad scope exit 1; a fixture root without bun.lock exits 1 without staging", async () => {
    expect(await main(["--help"])).toBe(0);
    expect(await main([])).toBe(1);
    expect(await main(["--scope", "bogus"])).toBe(1);
    const root = makeFixtureRoot("cli", { withLockfile: false });
    try {
      expect(await main(["--scope", "web", "--root", root, "--dist", join(root, "dist")])).toBe(1);
      let cliDir = true;
      try {
        cliDir = statSync(join(root, DEST_DIR_BY_SCOPE.web)).isDirectory();
      } catch {
        cliDir = false;
      }
      expect(cliDir).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
