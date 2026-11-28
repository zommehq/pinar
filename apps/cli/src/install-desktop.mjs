import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { zstdDecompressSync } from "node:zlib";

import { prepareMacApp, validateMacApp } from "./macos-app-bundle.mjs";

export function desktopInstallPath(home = homedir()) {
  return join(home, "Applications", "Pinar.app");
}

export function macosCpu(arch = process.arch) {
  return arch === "arm64" ? "arm64" : "x64";
}

export function findBuiltDesktopApp(source, arch = process.arch) {
  const cpu = macosCpu(arch);
  for (const env of ["stable", "canary", "dev"]) {
    const root = join(source, "apps", "tray", "build", `${env}-macos-${cpu}`);
    const stable = join(root, "Pinar.app");
    if (existsSync(stable)) return stable;
    const dev = join(root, "Pinar-dev.app");
    if (existsSync(dev)) return dev;
  }
  return null;
}

async function macDesktopVersions(fetchHealth = fetch) {
  const versions = await Promise.all(Array.from({ length: 10 }, async (_, index) => {
    try {
      const response = await fetchHealth(`http://127.0.0.1:${17373 + index}/api/health`, {
        signal: AbortSignal.timeout(500),
        redirect: "error",
      });
      if (!response.ok) return null;
      const body = await response.json();
      if (body?.ok !== true || body.service !== "pinar") return null;
      return typeof body.version === "string" && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(body.version)
        ? body.version
        : "unknown";
    } catch {
      // A closed port, timeout, or invalid response cannot confirm activation.
      return null;
    }
  }));
  return versions.filter((version) => version !== null);
}

export async function waitForMacDesktopVersion(expectedVersion, {
  fetchHealth = fetch,
  wait = () => delay(250),
  attempts = 40,
} = {}) {
  let observed = "no healthy Pinar helper";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const active = await macDesktopVersions(fetchHealth);
    if (active.length === 1 && active[0] === expectedVersion) return;
    observed = active.length ? `healthy helper versions: ${active.join(", ")}` : "no healthy Pinar helper";
    if (attempt + 1 < attempts) await wait();
  }
  throw new Error(`pinar desktop activation failed: expected ${expectedVersion}; ${observed}`);
}

async function launchMacDesktopApp(dest) {
  await promisify(execFile)("/usr/bin/open", ["-ga", dest], { timeout: 15_000 });
}

export async function installMacDesktopApp({
  source,
  home = homedir(),
  log = console.error,
  open = true,
  launch = launchMacDesktopApp,
  activation,
} = {}) {
  if (process.platform !== "darwin") return { installed: false, reason: "not-darwin" };
  const from = findBuiltDesktopApp(source);
  if (!from) {
    log("pinar desktop app not built (apps/tray). Skipping macOS app copy.");
    return { installed: false, reason: "missing-build" };
  }
  const dest = desktopInstallPath(home);
  let expectedVersion;
  if (open) {
    const info = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
    if (typeof info.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(info.version)) {
      throw new Error("pinar desktop build is missing a valid version");
    }
    expectedVersion = info.version;
    if ((await macDesktopVersions(activation?.fetchHealth)).length > 0) {
      throw new Error("pinar desktop is already running; quit Pinar before installing");
    }
  }
  const staging = await mkdtemp(join(tmpdir(), "pinar-macos-install-"));
  try {
    const app = await prepareMacApp(from, staging, expectedVersion);
    await mkdir(join(home, "Applications"), { recursive: true });
    await rm(dest, { recursive: true, force: true });
    // ditto preserves the payload's permissions, resource forks and extended
    // attributes; never edit the expanded bundle or re-sign vendor content.
    execFileSync("/usr/bin/ditto", [app, dest], { stdio: "pipe" });
    await validateMacApp(dest, null, expectedVersion);
    log(`pinar desktop -> ${dest}`);
    if (open) {
      await launch(dest);
      await waitForMacDesktopVersion(expectedVersion, activation);
    }
    return { installed: true, dest, from };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function windowsInstallPath(home = homedir(), localAppData = process.env.LOCALAPPDATA) {
  const base = localAppData || join(home, "AppData", "Local");
  return join(base, "Programs", "Pinar");
}

export function windowsBuildFolderNames(env, arch = "x64") {
  return [`${env}-win-${arch}`, `${env}-windows-${arch}`, `${env}-win32-${arch}`];
}

export function isRunnableWindowsApp(root) {
  return existsSync(join(root, "bin", "launcher.exe")) && existsSync(join(root, "bin", "bun.exe"));
}

export function windowsTrayExe(root) {
  return join(root, "bin", "launcher.exe");
}

export async function extractWindowsTrayArchive(archive, dest) {
  const staging = `${dest}.pinar-extract`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  const tarPath = join(staging, "app.tar");
  try {
    await writeFile(tarPath, zstdDecompressSync(await readFile(archive)));
    execFileSync("tar", ["-xf", tarPath, "-C", staging], { windowsHide: true });
    await rm(tarPath, { force: true });
    const nested = join(staging, "Pinar");
    const from = isRunnableWindowsApp(nested) ? nested : staging;
    if (!isRunnableWindowsApp(from)) {
      throw new Error(`pinar tray archive is missing launcher.exe and bun.exe: ${archive}`);
    }
    await rm(dest, { recursive: true, force: true });
    await mkdir(join(dest, ".."), { recursive: true });
    await cp(from, dest, { recursive: true, force: true });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function findBuiltWindowsApp(source) {
  for (const env of ["stable", "canary", "dev"]) {
    for (const folder of windowsBuildFolderNames(env)) {
      const root = join(source, "apps", "tray", "build", folder);
      const extracted = join(root, "Pinar");
      if (isRunnableWindowsApp(extracted)) {
        return { archive: null, exe: windowsTrayExe(extracted), root: extracted };
      }
      if (isRunnableWindowsApp(root)) {
        return { archive: null, exe: windowsTrayExe(root), root };
      }
      const setupTar = join(root, "Pinar-Setup.tar.zst");
      if (existsSync(setupTar)) {
        return { archive: setupTar, exe: join(root, "Pinar-Setup.exe"), root };
      }
      for (const name of ["Pinar.exe", "Pinar-dev.exe"]) {
        const exe = join(root, name);
        if (existsSync(exe)) return { archive: null, exe, root };
      }
    }
  }
  return null;
}

export async function installWindowsDesktopApp({
  home = homedir(),
  localAppData = process.env.LOCALAPPDATA,
  log = console.error,
  open = true,
  source,
} = {}) {
  if (process.platform !== "win32") return { installed: false, reason: "not-win32" };
  const built = findBuiltWindowsApp(source);
  if (!built) {
    log("pinar desktop app not built (apps/tray). Skipping Windows app copy.");
    return { installed: false, reason: "missing-build" };
  }
  const dest = windowsInstallPath(home, localAppData);
  await mkdir(join(dest, ".."), { recursive: true });
  let destExe;
  if (built.archive) {
    log(`pinar desktop extracting ${built.archive}`);
    await extractWindowsTrayArchive(built.archive, dest);
    destExe = windowsTrayExe(dest);
  } else {
    await rm(dest, { recursive: true, force: true });
    await cp(built.root, dest, { recursive: true, force: true });
    destExe = join(dest, relative(built.root, built.exe));
  }
  log(`pinar desktop -> ${destExe}`);
  if (open) {
    if (!existsSync(destExe)) throw new Error(`pinar desktop executable missing: ${destExe}`);
    const child = spawn(destExe, [], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
  }
  return { dest, destExe, from: built.archive ?? built.root, installed: true };
}
