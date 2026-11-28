import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile, chmod, symlink, link, copyFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { prepareMacApp } from "./macos-app-bundle.mjs";
import { zstdCompressSync } from "node:zlib";
import {
  desktopInstallPath,
  extractWindowsTrayArchive,
  findBuiltDesktopApp,
  findBuiltWindowsApp,
  installMacDesktopApp,
  installWindowsDesktopApp,
  isRunnableWindowsApp,
  windowsBuildFolderNames,
  windowsInstallPath,
  waitForMacDesktopVersion,
} from "./install-desktop.mjs";

async function writeMacApp(bundle, { version = "0.9.8", hash = "fixturehash", channel = "stable" } = {}) {
  await mkdir(join(bundle, "Contents", "MacOS"), { recursive: true });
  await mkdir(join(bundle, "Contents", "Resources"), { recursive: true });
  await writeFile(join(bundle, "Contents", "MacOS", "launcher"), "normal-launcher");
  await writeFile(join(bundle, "Contents", "MacOS", "bun"), "runtime");
  await chmod(join(bundle, "Contents", "MacOS", "launcher"), 0o755);
  await chmod(join(bundle, "Contents", "MacOS", "bun"), 0o755);
  await writeFile(join(bundle, "Contents", "Resources", "version.json"), JSON.stringify({ identifier: "dev.pinar.local", name: "Pinar", version, hash, channel }));
  await writeFile(join(bundle, "Contents", "Info.plist"), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dev.pinar.local</string><key>CFBundleExecutable</key><string>launcher</string><key>CFBundleVersion</key><string>${version}</string><key>LSUIElement</key><true/></dict></plist>`);
}

describe("install-desktop", () => {
  test("desktopInstallPath is ~/Applications/Pinar.app", () => {
    assert.equal(desktopInstallPath("/tmp/home"), join("/tmp/home", "Applications", "Pinar.app"));
  });

  test("findBuiltDesktopApp prefers stable over dev", async () => {
    const source = await mkdtemp(join(tmpdir(), "pinar-desk-"));
    assert.equal(findBuiltDesktopApp(source, "arm64"), null);
    const devRoot = join(source, "apps", "tray", "build", "dev-macos-arm64", "Pinar-dev.app");
    await mkdir(devRoot, { recursive: true });
    assert.equal(findBuiltDesktopApp(source, "arm64"), devRoot);
    const stableRoot = join(source, "apps", "tray", "build", "stable-macos-arm64", "Pinar.app");
    await mkdir(stableRoot, { recursive: true });
    assert.equal(findBuiltDesktopApp(source, "arm64"), stableRoot);
  });

  test("installMacDesktopApp copies the bundle without opening", async () => {
    if (process.platform !== "darwin") return;
    const source = await mkdtemp(join(tmpdir(), "pinar-desk-src-"));
    const home = await mkdtemp(join(tmpdir(), "pinar-desk-home-"));
    const from = join(source, "apps", "tray", "build", "dev-macos-arm64", "Pinar-dev.app");
    await writeMacApp(from);
    const originalPlist = await readFile(join(from, "Contents", "Info.plist"), "utf8");
    const result = await installMacDesktopApp({
      source,
      home,
      log: () => {},
      open: false,
    });
    assert.equal(result.installed, true);
    assert.equal(result.dest, join(home, "Applications", "Pinar.app"));
    assert.equal(await readFile(join(result.dest, "Contents", "Info.plist"), "utf8"), originalPlist);
  });

  test("windowsInstallPath is %LOCALAPPDATA%\\Programs\\Pinar", () => {
    assert.equal(
      windowsInstallPath("/tmp/home", "/tmp/home/AppData/Local"),
      join("/tmp/home/AppData/Local", "Programs", "Pinar"),
    );
  });

  test("findBuiltWindowsApp prefers stable Pinar.exe", async () => {
    const source = await mkdtemp(join(tmpdir(), "pinar-win-desk-"));
    assert.equal(findBuiltWindowsApp(source), null);
    const folder = windowsBuildFolderNames("stable")[0];
    const root = join(source, "apps", "tray", "build", folder);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "Pinar.exe"), "");
    const found = findBuiltWindowsApp(source);
    assert.equal(found.root, root);
    assert.equal(found.exe, join(root, "Pinar.exe"));
  });

  test("findBuiltWindowsApp ignores the Electrobun setup stub without bun.exe", async () => {
    const source = await mkdtemp(join(tmpdir(), "pinar-win-stub-"));
    const folder = windowsBuildFolderNames("stable")[0];
    const app = join(source, "apps", "tray", "build", folder, "Pinar");
    await mkdir(join(app, "bin"), { recursive: true });
    await writeFile(join(app, "bin", "launcher.exe"), "stub");
    assert.equal(isRunnableWindowsApp(app), false);
    assert.equal(findBuiltWindowsApp(source), null);
  });

  test("findBuiltWindowsApp prefers a runnable extracted app over Setup.exe", async () => {
    const source = await mkdtemp(join(tmpdir(), "pinar-win-runnable-"));
    const folder = windowsBuildFolderNames("stable")[0];
    const root = join(source, "apps", "tray", "build", folder);
    const app = join(root, "Pinar");
    await mkdir(join(app, "bin"), { recursive: true });
    await writeFile(join(app, "bin", "launcher.exe"), "launcher");
    await writeFile(join(app, "bin", "bun.exe"), "runtime");
    await writeFile(join(root, "Pinar-Setup.exe"), "setup");
    await writeFile(join(root, "Pinar-Setup.tar.zst"), "archive");
    const found = findBuiltWindowsApp(source);
    assert.equal(found.root, app);
    assert.equal(found.exe, join(app, "bin", "launcher.exe"));
    assert.equal(found.archive, null);
  });

  test("findBuiltWindowsApp uses Pinar-Setup.tar.zst when the app is still packed", async () => {
    const source = await mkdtemp(join(tmpdir(), "pinar-win-setup-"));
    const folder = windowsBuildFolderNames("stable")[0];
    const root = join(source, "apps", "tray", "build", folder);
    await mkdir(join(root, "Pinar", "bin"), { recursive: true });
    await writeFile(join(root, "Pinar", "bin", "launcher.exe"), "stub");
    await writeFile(join(root, "Pinar-Setup.exe"), "setup");
    await writeFile(join(root, "Pinar-Setup.tar.zst"), "archive");
    const found = findBuiltWindowsApp(source);
    assert.equal(found.root, root);
    assert.equal(found.archive, join(root, "Pinar-Setup.tar.zst"));
    assert.equal(found.exe, join(root, "Pinar-Setup.exe"));
  });

  test("extractWindowsTrayArchive unwraps the Pinar prefix", async () => {
    const tmp = await mkdtemp(join(tmpdir(), "pinar-win-extract-"));
    const src = join(tmp, "src");
    await mkdir(join(src, "Pinar", "bin"), { recursive: true });
    await writeFile(join(src, "Pinar", "bin", "launcher.exe"), "launcher");
    await writeFile(join(src, "Pinar", "bin", "bun.exe"), "runtime");
    const tarPath = join(tmp, "app.tar");
    execFileSync("tar", ["-cf", tarPath, "Pinar"], { cwd: src, windowsHide: true });
    const archive = join(tmp, "app.tar.zst");
    await writeFile(archive, zstdCompressSync(await readFile(tarPath)));
    const dest = join(tmp, "dest");
    await extractWindowsTrayArchive(archive, dest);
    assert.equal(await readFile(join(dest, "bin", "launcher.exe"), "utf8"), "launcher");
    assert.equal(await readFile(join(dest, "bin", "bun.exe"), "utf8"), "runtime");
    assert.equal(existsSync(join(dest, "Pinar")), false);
  });

  test("installWindowsDesktopApp copies the build without opening", async () => {
    if (process.platform !== "win32") return;
    const source = await mkdtemp(join(tmpdir(), "pinar-win-src-"));
    const home = await mkdtemp(join(tmpdir(), "pinar-win-home-"));
    const localAppData = join(home, "AppData", "Local");
    const folder = windowsBuildFolderNames("dev")[0];
    const from = join(source, "apps", "tray", "build", folder);
    await mkdir(from, { recursive: true });
    await writeFile(join(from, "Pinar-dev.exe"), "exe");
    const result = await installWindowsDesktopApp({
      home,
      localAppData,
      log: () => {},
      open: false,
      source,
    });
    assert.equal(result.installed, true);
    assert.equal(result.dest, join(localAppData, "Programs", "Pinar"));
    assert.equal(result.destExe, join(result.dest, "Pinar-dev.exe"));
    assert.equal(await readFile(join(result.dest, "Pinar-dev.exe"), "utf8"), "exe");
  });
});

describe("macOS activation confirmation", () => {
  test("waits through the old version and accepts only the installed version", async () => {
    let round = 0;
    const result = await waitForMacDesktopVersion("0.9.8", {
      attempts: 3,
      wait: async () => { round += 1; },
      fetchHealth: async (url) => ({
        ok: url.includes(":17373/"),
        json: async () => ({ ok: true, service: "pinar", version: round ? "0.9.8" : "0.9.7" }),
      }),
    });
    assert.equal(result, undefined);
    assert.equal(round, 1);
  });

  test("does not declare success with an old helper or a launcher without health", async () => {
    for (const kind of ["old", "missing", "foreign", "not-ok", "malformed", "http-error", "mixed"]) {
      let calls = 0;
      await assert.rejects(waitForMacDesktopVersion("0.9.8", {
        attempts: 2,
        wait: async () => {},
        fetchHealth: async (url) => {
          calls += 1;
          if (!url.includes(":17373/") && !(kind === "mixed" && url.includes(":17382/"))) throw new Error("ECONNREFUSED");
          if (kind === "missing") throw new Error("ECONNREFUSED");
          return {
            ok: kind !== "http-error",
            json: async () => {
              if (kind === "malformed") throw new SyntaxError("invalid JSON");
              return {
                ok: kind !== "not-ok",
                service: kind === "foreign" ? "other" : "pinar",
                version: kind === "old" || (kind === "mixed" && url.includes(":17382/")) ? "0.9.7" : "0.9.8",
              };
            },
          };
        },
      }), /pinar desktop activation failed.*0\.9\.8/);
      assert.equal(calls, 20, kind);
    }
  });

  test("probes the supported loopback ports and bounds every request", async () => {
    const urls = [];
    await waitForMacDesktopVersion("0.9.8", {
      attempts: 1,
      fetchHealth: async (url, options) => {
        urls.push(url);
        assert.ok(options.signal instanceof AbortSignal);
        return { ok: url.includes(":17373/"), json: async () => ({ ok: true, service: "pinar", version: "0.9.8" }) };
      },
    });
    assert.deepEqual(urls, Array.from({ length: 10 }, (_, i) => `http://127.0.0.1:${17373 + i}/api/health`));
  });
});

describe("macOS install activation consumer", () => {
  test("copies before launch, waits for version, and propagates launch and activation failures", async (t) => {
    if (process.platform !== "darwin") return t.skip("macOS install only");
    const root = await mkdtemp(join(tmpdir(), "pinar-activation-"));
    try {
      for (const kind of ["success", "launch-error", "old", "missing", "bad-version", "previous-active"]) {
        await t.test(kind, async () => {
          const source = join(root, kind, "source");
          const home = join(root, kind, "home");
          const cpu = process.arch === "arm64" ? "arm64" : "x64";
          const from = join(source, "apps", "tray", "build", `stable-macos-${cpu}`, "Pinar.app");
          await mkdir(source, { recursive: true });
          await writeFile(join(source, "package.json"), JSON.stringify({ version: kind === "bad-version" ? "" : "0.9.8" }));
          const dest = desktopInstallPath(home);
          await writeMacApp(from);
          await mkdir(dest, { recursive: true });
          await writeFile(join(dest, "previous-bundle"), "preserve until metadata validated");
          let launches = 0;
          let probes = 0;
          const operation = installMacDesktopApp({
            source, home, log: () => {},
            launch: async (path) => {
              launches += 1;
              assert.equal(path, dest);
              assert.equal(existsSync(join(dest, "previous-bundle")), false);
              assert.equal(JSON.parse(await readFile(join(dest, "Contents", "Resources", "version.json"), "utf8")).version, "0.9.8");
              if (kind === "launch-error") throw new Error("open failed");
            },
            activation: {
              attempts: 1,
              fetchHealth: async (url) => {
                probes += 1;
                if (launches === 0) {
                  return { ok: kind === "previous-active" && url.includes(":17373/"), json: async () => ({ ok: true, service: "pinar", version: "0.9.8" }) };
                }
                assert.equal(launches, 1);
                if (kind === "missing") throw new Error("ECONNREFUSED");
                return { ok: url.includes(":17373/"), json: async () => ({ ok: true, service: "pinar", version: kind === "old" ? "0.9.7" : "0.9.8" }) };
              },
            },
          });
          if (kind === "success") {
            assert.deepEqual(await operation, { installed: true, dest, from });
          } else {
            await assert.rejects(operation, kind === "launch-error" ? /open failed/ : kind === "bad-version" ? /valid version/ : kind === "previous-active" ? /quit Pinar before installing/ : /activation failed/);
          }
          assert.equal(launches, ["bad-version", "previous-active"].includes(kind) ? 0 : 1);
          assert.equal(probes, kind === "bad-version" ? 0 : ["launch-error", "previous-active"].includes(kind) ? 10 : 20);
          if (["bad-version", "previous-active"].includes(kind)) assert.equal(await readFile(join(dest, "previous-bundle"), "utf8"), "preserve until metadata validated");
        });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});


describe("macOS expanded installation", () => {
  test("installs the payload app instead of the extractor, preserving sealed content", async (t) => {
    if (process.platform !== "darwin") return t.skip("macOS install only");
    const root = await mkdtemp(join(tmpdir(), "pinar-expanded-"));
    try {
      for (const channel of ["stable", "dev"]) {
        await t.test(channel, async () => {
          const source = join(root, channel, "source with 'quotes'");
          const home = join(root, channel, "home with 'quotes'");
          const cpu = process.arch === "arm64" ? "arm64" : "x64";
          const name = channel === "stable" ? "Pinar.app" : "Pinar-dev.app";
          const wrapper = join(source, "apps", "tray", "build", `${channel}-macos-${cpu}`, name);
          const payloadRoot = join(root, channel, "payload");
          const inner = join(payloadRoot, name);
          await writeMacApp(inner, { channel });
          await mkdir(join(wrapper, "Contents", "Resources"), { recursive: true });
          await mkdir(join(wrapper, "Contents", "MacOS"), { recursive: true });
          await writeFile(join(wrapper, "Contents", "MacOS", "launcher"), "extractor");
          const metadata = { identifier: "dev.pinar.local", name: "Pinar", channel, hash: "fixturehash" };
          await writeFile(join(wrapper, "Contents", "Resources", "metadata.json"), JSON.stringify(metadata));
          const tar = join(root, channel, "app.tar");
          execFileSync("tar", ["-cf", tar, name], { cwd: payloadRoot });
          const compressed = zstdCompressSync(await readFile(tar));
          const archive = join(wrapper, "Contents", "Resources", "fixturehash.tar.zst");
          await writeFile(archive, compressed);
          const dest = desktopInstallPath(home);
          await mkdir(dest, { recursive: true });
          await writeFile(join(dest, "old-bundle"), "old");
          const result = await installMacDesktopApp({ source, home, open: false, log: () => {} });
          assert.deepEqual(result, { installed: true, dest, from: wrapper });
          assert.equal(await readFile(join(dest, "Contents", "MacOS", "launcher"), "utf8"), "normal-launcher");
          assert.equal(await readFile(join(dest, "Contents", "MacOS", "bun"), "utf8"), "runtime");
          for (const file of ["Contents/Info.plist", "Contents/Resources/version.json"]) {
            assert.deepEqual(await readFile(join(dest, file)), await readFile(join(inner, file)));
          }
          assert.equal(existsSync(join(dest, "Contents", "Resources", "metadata.json")), false);
          assert.equal(existsSync(join(dest, "old-bundle")), false);
          assert.deepEqual(await readFile(archive), compressed);
        });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});


test("invalid macOS payloads leave the previous bundle intact", async (t) => {
  if (process.platform !== "darwin") return t.skip("macOS install only");
  const root = await mkdtemp(join(tmpdir(), "pinar-rejected-"));
  try {
    for (const kind of ["metadata", "payload-hash", "payload-id", "plist-id", "missing-runtime", "non-executable", "extractor", "symlink", "hardlink", "traversal", "corrupt", "missing-archive", "signature"]) {
      await t.test(kind, async () => {
        const source = join(root, kind, "source");
        const home = join(root, kind, "home");
        const cpu = process.arch === "arm64" ? "arm64" : "x64";
        const from = join(source, "apps", "tray", "build", `stable-macos-${cpu}`, "Pinar.app");
        const payloadRoot = join(root, kind, "payload");
        const inner = join(payloadRoot, "Pinar.app");
        await writeMacApp(inner);
        await mkdir(join(from, "Contents", "Resources"), { recursive: true });
        await mkdir(join(from, "Contents", "MacOS"), { recursive: true });
        await writeFile(join(from, "Contents", "MacOS", "launcher"), "extractor");
        const meta = { identifier: "dev.pinar.local", name: "Pinar", channel: "stable", hash: "fixturehash" };
        if (kind === "metadata") meta.hash = "../outside";
        await writeFile(join(from, "Contents", "Resources", "metadata.json"), JSON.stringify(meta));
        const versionPath = join(inner, "Contents", "Resources", "version.json");
        const version = JSON.parse(await readFile(versionPath, "utf8"));
        if (kind === "metadata") version.hash = "../outside";
        if (kind === "payload-hash") version.hash = "otherhash";
        if (kind === "payload-id") version.identifier = "dev.other.app";
        await writeFile(versionPath, JSON.stringify(version));
        if (kind === "plist-id") {
          const path = join(inner, "Contents", "Info.plist");
          await writeFile(path, (await readFile(path, "utf8")).replace("dev.pinar.local", "dev.other.app"));
        }
        if (kind === "missing-runtime") await rm(join(inner, "Contents", "MacOS", "bun"));
        if (kind === "non-executable") await chmod(join(inner, "Contents", "MacOS", "bun"), 0o644);
        if (kind === "extractor") await writeFile(join(inner, "Contents", "MacOS", "launcher"), "extractor");
        const outside = join(root, kind, "outside");
        await writeFile(outside, "outside sentinel");
        if (kind === "symlink") await symlink(outside, join(inner, "escape"));
        if (kind === "hardlink") {
          await writeFile(join(inner, "first"), "linked data");
          await link(join(inner, "first"), join(inner, "second"));
        }
        if (kind === "signature") {
          await mkdir(join(inner, "Contents", "_CodeSignature"));
          await writeFile(join(inner, "Contents", "_CodeSignature", "CodeResources"), "broken seal");
        }
        const tar = join(root, kind, "app.tar");
        execFileSync("tar", ["-cf", tar, "Pinar.app"], { cwd: payloadRoot });
        const bytes = await readFile(tar);
        if (kind === "traversal") {
          bytes.fill(0, 0, 100);
          bytes.write("../outside", 0);
          bytes.fill(32, 148, 156);
          const sum = bytes.subarray(0, 512).reduce((a, b) => a + b, 0);
          bytes.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
        }
        if (kind !== "missing-archive") {
          await writeFile(join(from, "Contents", "Resources", `${meta.hash}.tar.zst`), kind === "corrupt" ? Buffer.from("not zstd") : zstdCompressSync(bytes));
        }
        const dest = desktopInstallPath(home);
        await mkdir(dest, { recursive: true });
        await writeFile(join(dest, "old-bundle"), "previous sentinel");
        await assert.rejects(installMacDesktopApp({ source, home, open: false, log: () => {} }));
        assert.equal(await readFile(join(dest, "old-bundle"), "utf8"), "previous sentinel");
        assert.equal(await readFile(outside, "utf8"), "outside sentinel");
      });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("expanded signed app keeps its original seal after installation", async (t) => {
  if (process.platform !== "darwin") return t.skip("macOS signing only");
  const root = await mkdtemp(join(tmpdir(), "pinar-sealed-"));
  try {
    const source = join(root, "source");
    const cpu = process.arch === "arm64" ? "arm64" : "x64";
    const from = join(source, "apps", "tray", "build", `stable-macos-${cpu}`, "Pinar.app");
    const inner = join(root, "payload", "Pinar.app");
    await writeMacApp(inner);
    // Sign only a synthetic fixture. Neither vendor nor installed app is modified.
    await copyFile("/usr/bin/true", join(inner, "Contents", "MacOS", "launcher"));
    await copyFile("/usr/bin/true", join(inner, "Contents", "MacOS", "bun"));
    execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", join(inner, "Contents", "MacOS", "bun")], { stdio: "pipe" });
    execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", inner], { stdio: "pipe" });
    const seal = await readFile(join(inner, "Contents", "_CodeSignature", "CodeResources"));
    const tar = join(root, "signed.tar");
    execFileSync("tar", ["-cf", tar, "Pinar.app"], { cwd: join(root, "payload") });
    await mkdir(join(from, "Contents", "Resources"), { recursive: true });
    await mkdir(join(from, "Contents", "MacOS"), { recursive: true });
    await writeFile(join(from, "Contents", "MacOS", "launcher"), "extractor");
    await writeFile(join(from, "Contents", "Resources", "metadata.json"), JSON.stringify({ identifier: "dev.pinar.local", name: "Pinar", channel: "stable", hash: "fixturehash" }));
    await writeFile(join(from, "Contents", "Resources", "fixturehash.tar.zst"), zstdCompressSync(await readFile(tar)));
    const result = await installMacDesktopApp({ source, home: join(root, "home"), open: false, log: () => {} });
    execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", result.dest], { stdio: "pipe" });
    assert.deepEqual(await readFile(join(result.dest, "Contents", "_CodeSignature", "CodeResources")), seal);
    assert.deepEqual(await readFile(join(result.dest, "Contents", "MacOS", "launcher")), await readFile(join(inner, "Contents", "MacOS", "launcher")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


// Fixture writer only: POSIX header layout and old GNU sparse offsets from
// the local tar(5) manual. Extraction always uses the real consumer/tools.
function sparseHeader(name, data, type = "0", logicalSize = 0) {
  const h = Buffer.alloc(512);
  h.write(name, 0);
  h.write("0000755\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(data.length.toString(8).padStart(11, "0") + "\0", 124);
  h.write("00000000000\0", 136);
  h[156] = type.charCodeAt(0);
  h.write(type === "S" ? "ustar  \0" : "ustar\0" + "00", 257, "latin1");
  if (type === "S") {
    h.write("00000000000\0", 386);
    h.write("00000000001\0", 398);
    h.write(logicalSize.toString(8).padStart(11, "0") + "\0", 483);
  }
  h.fill(32, 148, 156);
  h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0") + "\0 ", 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - data.length % 512) % 512)]);
}
function sparseFixture(kind, logicalSize = 16 * 1024 * 1024) {
  const files = [
    ["Contents/Info.plist", '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dev.pinar.local</string><key>CFBundleExecutable</key><string>launcher</string><key>CFBundleVersion</key><string>0.9.8</string><key>LSUIElement</key><true/></dict></plist>'],
    ["Contents/Resources/version.json", JSON.stringify({ identifier: "dev.pinar.local", name: "Pinar", version: "0.9.8", hash: "fixturehash", channel: "stable" })],
    ["Contents/MacOS/launcher", "normal-launcher"], ["Contents/MacOS/bun", "runtime"],
  ].map(([name, data]) => sparseHeader(`Pinar.app/${name}`, Buffer.from(data)));
  if (kind === "regular-text") {
    const text = Buffer.concat([Buffer.from("GNU.sparse.map SCHILY.realsize SUN.holesdata\n"), sparseHeader("not-an-entry", Buffer.from("x"), "S", logicalSize)]);
    files.push(sparseHeader("Pinar.app/sparse-probe", text));
  } else if (kind === "gnu") {
    files.push(sparseHeader("Pinar.app/sparse-probe", Buffer.from("x"), "S", logicalSize));
  } else {
    let fields = [["GNU.sparse.size", String(logicalSize)], ["GNU.sparse.map", "0,1"]];
    let data = Buffer.from("x");
    if (kind === "pax00") fields = [["GNU.sparse.numblocks", "1"], ["GNU.sparse.offset", "0"], ["GNU.sparse.numbytes", "1"], ["GNU.sparse.size", String(logicalSize)]];
    if (kind === "pax10") {
      fields = [["GNU.sparse.major", "1"], ["GNU.sparse.minor", "0"], ["GNU.sparse.name", "Pinar.app/sparse-probe"], ["GNU.sparse.realsize", String(logicalSize)]];
      data = Buffer.alloc(513); data.write("1\n0\n1\n"); data[512] = 120;
    }
    if (kind === "pax-regular" || kind === "global-regular") {
      fields = [["mtime", "1000000000"], ["comment", "GNU.sparse.map SCHILY.realsize SUN.holesdata"]];
      data = Buffer.from("GNU.sparse.map SCHILY.realsize SUN.holesdata");
    }
    if (kind === "schily") fields = [["SCHILY.realsize", String(logicalSize)]];
    if (kind === "sun") fields = [["SUN.holesdata", " 0 1"]];
    const records = fields.map(([key, value]) => {
      const suffix = ` ${key}=${value}\n`;
      let length = Buffer.byteLength(suffix) + 1;
      while (String(length).length + Buffer.byteLength(suffix) !== length) length = String(length).length + Buffer.byteLength(suffix);
      return `${length}${suffix}`;
    }).join("");
    files.push(sparseHeader("PaxHeader", Buffer.from(records), kind.startsWith("global") ? "g" : "x"));
    files.push(sparseHeader("Pinar.app/sparse-probe", data));
  }
  return Buffer.concat([...files, Buffer.alloc(1024)]);
}


for (const runtime of ["node", "bun"]) {
  test(`sparse TAR is refused before extraction/copy (${runtime})`, async (t) => {
    if (process.platform !== "darwin") return t.skip("macOS consumer only");
    for (const kind of ["gnu", "pax00", "pax01", "pax10", "global", "schily", "sun", "regular-text", "pax-regular", "global-regular"]) {
      await t.test(kind, async () => {
        const root = await mkdtemp(join(tmpdir(), "pinar-sparse-safe-"));
        try {
          const source = join(root, "source");
          const home = join(root, "home");
          const cpu = process.arch === "arm64" ? "arm64" : "x64";
          const from = join(source, "apps/tray/build", `stable-macos-${cpu}`, "Pinar.app");
          await mkdir(join(from, "Contents/Resources"), { recursive: true });
          await mkdir(join(from, "Contents/MacOS"), { recursive: true });
          await writeFile(join(source, "package.json"), '{"version":"0.9.8"}');
          await writeFile(join(from, "Contents/MacOS/launcher"), "extractor");
          await writeFile(join(from, "Contents/Resources/metadata.json"), JSON.stringify({ identifier: "dev.pinar.local", name: "Pinar", channel: "stable", hash: "fixturehash" }));
          const regular = ["regular-text", "pax-regular", "global-regular"].includes(kind);
          const bytes = sparseFixture(kind);
          const tar = join(root, "fixture.tar"); await writeFile(tar, bytes);
          // Valid TAR input: do not mistake a broken archive for sparse refusal.
          const listing = execFileSync("/usr/bin/tar", ["-tvf", tar], { encoding: "utf8", stdio: "pipe" });
          if (["gnu", "pax00", "pax01", "pax10"].includes(kind)) assert.match(listing, /16777216/);
          await writeFile(join(from, "Contents/Resources/fixturehash.tar.zst"), zstdCompressSync(bytes));
          const dest = desktopInstallPath(home); await mkdir(dest, { recursive: true });
          await writeFile(join(dest, "sentinel"), "previous");
          if (runtime === "node") {
            const operation = installMacDesktopApp({ source, home, open: false, log: () => {} });
            if (regular) assert.equal((await operation).installed, true);
            else await assert.rejects(operation, /unsafe TAR/);
          } else {
            const module = pathToFileURL(join(import.meta.dirname, "install-desktop.mjs")).href;
            const code = `import {installMacDesktopApp} from ${JSON.stringify(module)};try {await installMacDesktopApp(${JSON.stringify({ source, home, open: false })});process.exitCode=${regular ? 0 : 9};}catch(error){console.error(error.message);process.exitCode=${regular ? '8' : '/unsafe TAR/.test(error.message)?0:8'};}`;
            const result = spawnSync("bun", ["-e", code], { encoding: "utf8" });
            assert.equal(result.status, 0, result.stderr);
          }
          if (!regular) {
            assert.equal(await readFile(join(dest, "sentinel"), "utf8"), "previous");
            const staging = join(root, "staging"); await mkdir(staging);
            await assert.rejects(prepareMacApp(from, staging, "0.9.8"), /unsafe TAR/);
            assert.deepEqual(await readdir(staging), []);
          } else {
            assert.match(await readFile(join(dest, "sparse-probe"), "utf8"), /GNU.sparse.map SCHILY.realsize SUN.holesdata/);
          }
        } finally { await rm(root, { recursive: true, force: true }); }
      });
    }
  });
}


test("raw TAR framing and large sparse input fail before any extraction", async (t) => {
  if (process.platform !== "darwin") return t.skip("macOS consumer only");
  for (const kind of ["large-sparse", "short-header", "short-member", "checksum", "octal", "base256", "negative", "oversize", "trailer", "magic", "reserved", "directory-size", "pax-malformed", "global-malformed", "pax-zero", "pax-equals", "pax-newline", "pax-size", "global-size", "unknown-pax"]) {
    await t.test(kind, async () => {
      const root = await mkdtemp(join(tmpdir(), "pinar-tar-framing-"));
      try {
        let bytes = sparseFixture("regular-text");
        const checksum = (value) => {
          value.fill(32, 148, 156);
          value.write(value.subarray(0, 512).reduce((a, b) => a + b, 0).toString(8).padStart(6, "0") + "\0 ", 148);
        };
        if (kind === "large-sparse") bytes = sparseFixture("gnu", 513 * 1024 * 1024);
        if (kind === "short-header") bytes = bytes.subarray(0, 111);
        if (kind === "short-member") { bytes = Buffer.concat([sparseHeader("Pinar.app/file", Buffer.alloc(0)), Buffer.alloc(1024)]); bytes.write("00000004000\0", 124); checksum(bytes); }
        if (kind === "checksum") bytes[148] = 49;
        if (kind === "octal") { bytes[124] = 56; checksum(bytes); }
        if (kind === "base256") { bytes[124] = 128; checksum(bytes); }
        if (kind === "negative") { bytes[124] = 45; checksum(bytes); }
        if (kind === "oversize") { bytes.write((513 * 1024 * 1024).toString(8).padStart(11, "0") + "\0", 124); checksum(bytes); }
        if (kind === "trailer") bytes = Buffer.concat([bytes, Buffer.alloc(512, 1)]);
        if (kind === "magic") { bytes[257] = 65; checksum(bytes); }
        if (kind === "reserved") { bytes[508] = 116; checksum(bytes); }
        if (kind === "directory-size") { bytes[156] = 53; checksum(bytes); }
        if (kind === "pax-malformed" || kind === "global-malformed") bytes = Buffer.concat([sparseHeader("PaxHeader", Buffer.from("999 mtime=1\n"), kind === "pax-malformed" ? "x" : "g"), bytes]);
        const records = { "pax-zero": "0 mtime=1\n", "pax-equals": "11 mtime:1\n", "pax-newline": "11 mtime=1X", "pax-size": "10 size=1\n", "global-size": "10 size=1\n", "unknown-pax": "16 VENDOR.foo=1\n" };
        if (records[kind]) bytes = Buffer.concat([sparseHeader("PaxHeader", Buffer.from(records[kind]), kind === "global-size" ? "g" : "x"), bytes]);
        const from = join(root, "wrapper.app"); const staging = join(root, "staging");
        await mkdir(join(from, "Contents/Resources"), { recursive: true }); await mkdir(staging);
        await writeFile(join(from, "Contents/Resources/metadata.json"), JSON.stringify({ identifier: "dev.pinar.local", name: "Pinar", channel: "stable", hash: "fixturehash" }));
        await writeFile(join(from, "Contents/Resources/fixturehash.tar.zst"), zstdCompressSync(bytes));
        await assert.rejects(prepareMacApp(from, staging, "0.9.8"), /unsafe TAR/);
        assert.deepEqual(await readdir(staging), []);
      } finally { await rm(root, { recursive: true, force: true }); }
    });
  }
});
