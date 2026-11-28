// PIN-88 — extractable helper object builder.
//
// Builds the exact runnable Pinar JS object (the original CLI bundled to a
// single ESM file) into a fixed output directory and writes a deterministic
// manifest beside it. The result is what the compiled helper
// (scripts/helper-entry.mjs, built with `bun build --compile`) embeds: no
// extra installer download, no strict-manifest change.
//
// Contract (fixed for the assembly author):
//   - outputDir (the helper directory, e.g. <root>/dist/legal/helper) holds,
//     BEFORE the build, the canonical legal input texts supplied by the
//     assembly author:
//       EULA.md THIRD-PARTY-NOTICES.md LEGACY-LICENSE.txt RELINKING.md
//     plus the assembly's own legal-manifest.json. This builder READS them
//     from outputDir and never writes, recopies or overwrites them (no
//     file-onto-itself copy, no conflicting ownership, no clobber of
//     canonical inputs); missing material is a hard error before compile.
//   - after a successful build outputDir also holds:
//       pinar.mjs                        (the runnable ESM object)
//       manifest.json                    (deterministic hashes/sizes; compiler
//                                         name/version/hash only — the
//                                         operational Bun path belongs in the
//                                         .soho build receipt, never in the
//                                         shipped artifact)
//   - the caller must have built the local Nitro server output first:
//       <root>/apps/server/.output must exist (verified before compile;
//       build it with: bun run build:local).
//
// Safety: all subprocesses use execFile with argument arrays (never shell
// interpolation); no hardcoded user paths — the Bun executable is the
// explicit `bun` argument or process.execPath (the runtime running this
// module). The minimum Bun version defaults to 1.4.0 and is
// checked before anything is written; `requiredVersion` is parameterized so
// tests run against the current tool version without silently skipping.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export const HELPER_OBJECT_NAME = "pinar.mjs";
export const MANIFEST_NAME = "manifest.json";
export const MANIFEST_FORMAT = "pinar-helper-object-v1";
/** Legal materials required in the helper directory (exact dist names). */
export const LEGAL_MATERIALS = [
  "EULA.md",
  "THIRD-PARTY-NOTICES.md",
  "LEGACY-LICENSE.txt",
  "RELINKING.md",
];

export function bunVersionSatisfies(version, minimum) {
  const parse = (value) => {
    if (typeof value !== "string" || !/^\d+\.\d+\.\d+$/.test(value)) return null;
    return value.split(".").map(BigInt);
  };
  const actual = parse(version);
  const required = parse(minimum);
  if (!actual || !required) return false;
  for (let i = 0; i < 3; i++) {
    if (actual[i] !== required[i]) return actual[i] > required[i];
  }
  return true;
}

function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function run(bun, args, cwd) {
  return new Promise((resolveP, rejectP) => {
    execFile(bun, args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        rejectP(
          new Error(
            `bun ${args[0] ?? ""} failed (exit ${error.code ?? "unknown"}): ${stderr || error.message}`.trim(),
          ),
        );
      } else {
        resolveP({ stdout, stderr });
      }
    });
  });
}

/**
 * Build the helper object into `outputDir`.
 *
 * @param {object} params
 * @param {string} params.root        Repo root (absolute). Source CLI lives at
 *                                   <root>/apps/cli/src/cli.mjs; the local
 *                                   Nitro output at <root>/apps/server/.output.
 * @param {string} [params.bun]       Bun executable (absolute). Defaults to
 *                                   process.execPath — the Bun runtime that is
 *                                   running this module. Never a hardcoded user path.
 * @param {string} params.outputDir   Fixed helper directory (absolute), e.g.
 *                                   <root>/dist/legal/helper.
 * @param {string} [params.requiredVersion="1.4.0"]
 *                                   Minimum Bun version for the object build.
 *                                   Checked before any compile/write.
 * @returns {Promise<{objectPath: string, manifestPath: string, manifest: object, version: string}>}
 */
export async function buildHelperObject(params) {
  const { root, bun = process.execPath, outputDir, requiredVersion = "1.4.0" } = params ?? {};
  for (const [label, value] of [
    ["root", root],
    ["outputDir", outputDir],
    ["bun", bun],
  ]) {
    if (typeof value !== "string" || !isAbsolute(value)) {
      throw new Error(`${label} must be an absolute path (got ${JSON.stringify(value)})`);
    }
  }
  if (!existsSync(root) || !existsSync(bun)) {
    throw new Error(`missing root or bun executable: ${root} / ${bun}`);
  }

  // Check the minimum Bun version before any compile or write.
  const { stdout: versionOut } = await run(bun, ["--version"], root);
  const version = versionOut.trim();
  if (!bunVersionSatisfies(version, requiredVersion)) {
    throw new Error(
      `helper object builds require Bun ${requiredVersion} or newer; found ${version} (${bun})`,
    );
  }

  const cliSource = join(root, "apps", "cli", "src", "cli.mjs");
  const nitroOutput = join(root, "apps", "server", ".output");
  if (!existsSync(cliSource)) {
    throw new Error(`CLI source missing: ${cliSource}`);
  }
  if (!existsSync(nitroOutput)) {
    throw new Error(
      `local Nitro server output missing: ${nitroOutput} — build the local server first (bun run build:local)`,
    );
  }
  // The canonical legal input texts live in the helper directory, supplied
  // by the assembly author. They are read from here, never recopied; missing
  // material is a hard error before compile and nothing is faked.
  const missing = LEGAL_MATERIALS.filter((name) => !existsSync(join(outputDir, name)));
  if (missing.length) {
    throw new Error(
      `missing legal material(s) in the helper directory (assembly-supplied): ${missing.join(", ")}`,
    );
  }

  mkdirSync(outputDir, { recursive: true });
  const objectPath = join(outputDir, HELPER_OBJECT_NAME);
  const previousObject = existsSync(objectPath);
  if (previousObject) rmSync(objectPath);
  try {
    await run(
      bun,
      ["build", "--target=bun", "--format=esm", "--minify", cliSource, "--outfile", objectPath],
      root,
    );
  } catch (error) {
    throw new Error(`failed to build the helper object: ${error.message}`);
  }
  if (!existsSync(objectPath)) {
    throw new Error(`object was not emitted: ${objectPath}`);
  }

  const materials = LEGAL_MATERIALS.map((name) => {
    const target = join(outputDir, name);
    return { name, sha256: sha256File(target), bytes: readFileSync(target).length };
  }).sort((a, b) => (a.name < b.name ? -1 : 1));

  const manifest = {
    format: MANIFEST_FORMAT,
    object: { name: HELPER_OBJECT_NAME, sha256: sha256File(objectPath), bytes: readFileSync(objectPath).length },
    materials,
    // Shipped manifest is a public deterministic artifact: compiler
    // name/version/hash only. The operational Bun path is recorded in the
    // .soho build receipt, never in the artifact (no absolute user or
    // worktree paths in shipped JSON).
    compiler: { name: "bun", version, sha256: sha256File(bun) },
  };
  const manifestPath = join(outputDir, MANIFEST_NAME);
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { objectPath, manifestPath, manifest, version };
}
