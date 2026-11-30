import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildHelperObject } from "./helper-object.mjs";

export function helperCompilePlan(platform = process.platform, arch = process.arch) {
  if (platform === "darwin") {
    const cpu = arch === "arm64" ? "arm64" : "x64";
    return {
      bunTarget: cpu === "arm64" ? "bun-darwin-arm64" : "bun-darwin-x64",
      outfileName: "pinar",
    };
  }
  if (platform === "win32") {
    return {
      bunTarget: "bun-windows-x64",
      outfileName: "pinar.exe",
    };
  }
  return null;
}

export function pngsToIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const entries = [];
  const images = [];
  let offset = 6 + 16 * count;
  for (const png of pngBuffers) {
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const entry = Buffer.alloc(16);
    entry.writeUInt8(width >= 256 ? 0 : width, 0);
    entry.writeUInt8(height >= 256 ? 0 : height, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    images.push(png);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images]);
}

function writeWindowsIcon(root, outDir) {
  const names = ["icon_16x16.png", "icon_32x32.png", "icon_256x256.png"];
  const pngs = [];
  for (const name of names) {
    const path = join(root, "apps", "tray", "icon.iconset", name);
    pngs.push(readFileSync(path));
  }
  const ico = pngsToIco(pngs);
  const dest = join(outDir, "icon.ico");
  writeFileSync(dest, ico);
  copyFileSync(dest, join(root, "apps", "tray", "icon.ico"));
  return dest;
}

/**
 * Run a bun child from an argv array (never a shell) in `cwd` with its
 * stdout/stderr attached live to this process (`stdio: "inherit"`), so a
 * failing child (for example `build:local`) prints its OWN error lines into
 * the CI log. (The previous execFile call buffered the child's output and
 * silently ignored `stdio: "inherit"`, which hid vite's failure in the
 * v0.11.0 Windows release run.) Resolves on exit code 0; rejects naming the
 * exact exit code or signal otherwise. Exported for the wiring test; the
 * production caller is compileHelper below.
 */
export function run(bun, args, cwd) {
  return new Promise((resolveP, rejectP) => {
    const child = spawn(bun, args, { cwd, stdio: "inherit" });
    child.on("error", (error) => {
      rejectP(new Error(`bun ${args.join(" ")} failed: ${error.message}`));
    });
    child.on("exit", (code, signal) => {
      if (code === 0 && !signal) {
        resolveP();
        return;
      }
      const reason = signal ? `killed by signal ${signal}` : `exit code ${code}`;
      rejectP(new Error(`bun ${args.join(" ")} failed: ${reason}`));
    });
  });
}

/**
 * Tray helper preparation (once per call, never duplicated):
 *   1. the existing local server build: `bun run build:local` (argv array);
 *   2. the post-build object snapshot + legal materials via
 *      buildHelperObject (minimum Bun version; refuses honestly when the
 *      assembly has not supplied the legal texts yet);
 *   3. `bun build --compile` of scripts/helper-entry.mjs (NOT the raw CLI)
 *      for the host plan target into apps/tray/helpers/<pinar|.exe>.
 * Hook/icon generation, naming and the executable bit are preserved. The
 * embedded object is extractable from the helper itself — no second copy.
 *
 * @param {object} [params]
 * @param {string} [params.root]      Repo root (default: this script's repo).
 * @param {string} [params.bun]       Bun executable (default: process.execPath).
 * @param {string} [params.requiredVersion="1.4.0"] Minimum Bun version for the object build.
 */
export async function compileHelper(params = {}) {
  const root = params.root ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const bun = params.bun ?? process.execPath;
  const requiredVersion = params.requiredVersion ?? "1.4.0";
  const plan = helperCompilePlan();
  if (!plan) {
    process.stdout.write(`Skipping tray helper compile (${process.platform}).\n`);
    return null;
  }

  const outDir = resolve(root, "apps/tray/helpers");
  const outfile = resolve(outDir, plan.outfileName);
  mkdirSync(outDir, { recursive: true });
  await run(bun, ["run", "build:local"], root);
  const helper = await buildHelperObject({
    root,
    bun,
    outputDir: resolve(root, "dist", "legal", "helper"),
    requiredVersion,
  });
  await run(
    bun,
    ["build", "--compile", `--target=${plan.bunTarget}`, resolve(root, "scripts", "helper-entry.mjs"), "--outfile", outfile],
    root,
  );
  if (process.platform !== "win32") chmodSync(outfile, 0o755);
  copyFileSync(resolve(root, "hooks/pinar.js"), resolve(outDir, "pinar.js"));
  copyFileSync(resolve(root, "hooks/ensure.mjs"), resolve(outDir, "ensure.mjs"));
  if (process.platform !== "win32") chmodSync(resolve(outDir, "ensure.mjs"), 0o755);
  if (process.platform === "win32") writeWindowsIcon(root, outDir);
  process.stdout.write(`Embedded helper ready at ${outfile}\n`);
  return { outfile, helper };
}

if (process.argv[1] && basename(process.argv[1]) === "prepare-tray-helper.mjs") {
  compileHelper().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
