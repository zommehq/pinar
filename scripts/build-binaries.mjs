import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { buildHelperObject } from "./helper-object.mjs";

export const targets = [
  { name: "pinar-darwin-arm64", target: "bun-darwin-arm64" },
  { name: "pinar-darwin-x64", target: "bun-darwin-x64" },
  { name: "pinar-linux-x64", target: "bun-linux-x64" },
  { name: "pinar-linux-arm64", target: "bun-linux-arm64" },
  { name: "pinar-windows-x64.exe", target: "bun-windows-x64" },
];

export function usage() {
  return [
    "Usage: bun scripts/build-binaries.mjs [-- <target>...]",
    "Builds every standalone binary by default; pass exact target names to build a subset, for example:",
    "  bun run build:bin -- pinar-linux-x64 pinar-linux-arm64",
    "Targets:",
    ...targets.map((item) => `  ${item.name}`),
  ].join("\n");
}

/**
 * Selects standalone targets from CLI args. Same contract as before:
 * no args -> all targets; exact names -> that subset (deduplicated);
 * unknown names -> an error naming them. Pure: no build effects.
 */
export function parseStandaloneTargets(args) {
  const known = new Map(targets.map((item) => [item.name, item]));
  const requested = [...new Set(args)];
  const unknown = requested.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    return { error: `Unknown build target(s): ${unknown.join(", ")}` };
  }
  return { selected: requested.map((name) => known.get(name)) };
}

/**
 * Testable command plan for one standalone compile: executable + argv array
 * (never a shell-interpolated string, so --outfile paths with spaces work).
 * Compiles the HELPER WRAPPER entry (embedded object + legal flags), not the
 * raw CLI source.
 */
export function standaloneCompileArgs(root, target, outfile) {
  return ["build", "--compile", `--target=${target}`, resolve(root, "scripts/helper-entry.mjs"), "--outfile", outfile];
}

function run(bun, args, cwd) {
  return new Promise((resolveP, rejectP) => {
    execFile(bun, args, { cwd, stdio: "inherit" }, (error) => {
      if (error) {
        rejectP(new Error(`bun ${args.join(" ")} failed: ${error.message}`));
      } else {
        resolveP();
      }
    });
  });
}

/**
 * Full standalone build sequence (once per call, never duplicated per
 * target):
 *   1. the existing local server build: `bun run build:local` (argv array);
 *   2. the post-build object snapshot + legal materials via
 *      buildHelperObject (minimum Bun version; refuses honestly when the
 *      assembly has not supplied the legal texts yet);
 *   3. `bun build --compile` of scripts/helper-entry.mjs per selected
 *      target into <root>/dist/bin/<name>.
 *
 * @param {object} params
 * @param {string} params.root        Repo root (absolute).
 * @param {string} [params.bun]       Bun executable (absolute) or process.execPath.
 * @param {Array}  [params.selected]  Subset of `targets` (default: all).
 * @param {string} [params.requiredVersion="1.4.0"]
 *                                   Minimum Bun version for the object build.
 */
export async function buildStandaloneBinaries(params) {
  const { root, bun = process.execPath, selected = targets, requiredVersion = "1.4.0" } = params ?? {};
  const outDir = resolve(root, "dist/bin");
  if (!existsSync(outDir)) {
    mkdirSync(outDir, { recursive: true });
  }

  console.log("⚡ Building standalone Pinar native binaries with Bun...");
  await run(bun, ["run", "build:local"], root);
  const helper = await buildHelperObject({
    root,
    bun,
    outputDir: resolve(root, "dist", "legal", "helper"),
    requiredVersion,
  });
  for (const { name, target } of selected) {
    const outfile = resolve(outDir, name);
    console.log(`🔨 Compiling ${name} (${target})...`);
    await run(bun, standaloneCompileArgs(root, target, outfile), root);
  }
  return { outDir, helper };
}

// CLI entry (only when run directly — importing this module has no effects).
if (process.argv[1] && basename(process.argv[1]) === "build-binaries.mjs") {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(usage());
    process.exit(0);
  }
  let selected = targets;
  if (args.length > 0) {
    const parsed = parseStandaloneTargets(args);
    if (parsed.error) {
      console.error(`${parsed.error}\n${usage()}`);
      process.exit(1);
    }
    selected = parsed.selected;
  }
  buildStandaloneBinaries({ root: process.cwd(), selected })
    .then(() => {
      console.log(selected.length === targets.length
        ? "✅ All binaries built successfully in dist/bin/!"
        : `✅ Built ${selected.map((item) => item.name).join(", ")} in dist/bin/!`);
    })
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}
