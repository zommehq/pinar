// legal-build-contract.test.ts — real-config wiring contract for the extension
// legal package (PIN-88). Exercises the ACTUAL Vite config bundling of the
// REAL `apps/extension/vite.config.ts` through Vite's own esbuild pipeline
// (the exact path the historical shebang defect broke), then runs the
// bundled plugin's real configResolved hook and verifies the staged extension
// legal package. Not a grep of the registration, not a fake plugin: the
// resolved plugin object is the one Vite's bundler produced from the real
// config file. Root owns the general utility regression
// (scripts/prepare-legal-assets.test.ts); this file pins the extension
// consumer's real-config contract and does not duplicate it.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { loadConfigFromFile } from "vite";
import { DEST_DIR_BY_SCOPE, PLUGIN_NAME } from "./prepare-legal-assets.mjs";
import { LEGACY_SOURCE, NATIVE_SCOPE_DIR, NPM_SCOPE_DIR, RELINKING_SOURCE } from "./software-legal.mjs";

const root = join(import.meta.dir, "..");

function dirFileShas(directory: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isFile()) out.set(name, createHash("sha256").update(readFileSync(path)).digest("hex"));
  }
  return out;
}

describe("extension legal build contract (real Vite config)", () => {
  test("Vite bundles the real extension config with the legal plugin registered first, no apply", async () => {
    const configPath = join(root, "apps/extension/vite.config.ts");
    const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configPath, root, "silent");
    expect(loaded).not.toBeNull();
    const plugins: any[] = loaded!.config.plugins ?? [];
    expect(plugins.length).toBeGreaterThan(0);
    expect(plugins[0]).toMatchObject({ name: PLUGIN_NAME });
    expect(plugins[0].apply).toBeUndefined();
    expect(typeof plugins[0].configResolved).toBe("function");
  }, 120000);

  test("the bundled plugin's real configResolved stages the extension legal package into extension/licenses", async () => {
    const configPath = join(root, "apps/extension/vite.config.ts");
    const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configPath, root, "silent");
    const plugin = (loaded!.config.plugins ?? [])[0];
    expect(plugin?.name).toBe(PLUGIN_NAME);

    const distLegal = join(root, "dist/legal/extension");
    // A fresh checkout has no ignored dist output; this hook must create it.
    await plugin.configResolved({ command: "build", mode: "production" });

    // Same-run parity: the staged destination is byte-identical to the
    // assembled scope this run wrote. (The manifest itself is
    // runtime-labelled — runtime.bun — so pre/post-run bytes may legitimately
    // differ across Bun versions; the contract is per-run fidelity.)
    const distShas = dirFileShas(distLegal);
    expect(distShas.has("legal-manifest.json")).toBe(true);

    const stagedDir = join(root, DEST_DIR_BY_SCOPE.extension);
    const staged = dirFileShas(stagedDir);
    expect([...staged.keys()].sort()).toEqual([...distShas.keys()].sort());
    for (const [name, sha] of distShas) expect(staged.get(name)).toBe(sha);
    const manifest = JSON.parse(readFileSync(join(stagedDir, "legal-manifest.json"), "utf8"));
    expect(manifest.scope).toBe("extension");
    expect(manifest.generator).toBe("pinar/software-legal");
    expect(manifest.files.map((f: any) => f.path).sort()).toEqual([...staged.keys()].filter((n) => n !== "legal-manifest.json").sort());
    // PIN-148: every relative label inside a generated legal file must stay
    // slash-separated, so the bytes are platform-independent.
    expect(readFileSync(join(stagedDir, "legal-manifest.json"), "utf8")).not.toContain("\\");
  }, 180000);

  test("the generated-file path labels are slash literals, never OS-joined paths (PIN-148)", () => {
    expect(LEGACY_SOURCE).toBe("licenses/legacy-license.txt");
    expect(RELINKING_SOURCE).toBe("licenses/RELINKING.md");
    expect(NPM_SCOPE_DIR).toBe("dist/legal/npm");
    expect(NATIVE_SCOPE_DIR).toBe("dist/legal/native");
    for (const label of [LEGACY_SOURCE, RELINKING_SOURCE, NPM_SCOPE_DIR, NATIVE_SCOPE_DIR]) {
      expect(label).not.toContain("\\");
    }
  });
});
