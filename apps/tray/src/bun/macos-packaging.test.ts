import { afterEach, describe, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { zstdCompressSync } from "node:zlib";

// Suite-owned temp fixtures are removed by the runner's afterEach hook, on pass and
// on failure, including a throw between mkdtemp and the try/finally of a test body.
const tempDirs: string[] = [];
async function tempFixture(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const hook = resolve(import.meta.dir, "../../scripts/post-build.mjs");
const hookEnv = (build: string, extra: Record<string, string> = {}) => ({
  ...process.env,
  ELECTROBUN_OS: "macos",
  ELECTROBUN_BUILD_ENV: "stable",
  ELECTROBUN_BUILD_DIR: build,
  ELECTROBUN_APP_VERSION: "0.9.8",
  ELECTROBUN_WRAPPER_BUNDLE_PATH: "",
  ...extra,
});
function runHook(runtime: string, build: string, extra: Record<string, string> = {}) {
  execFileSync(runtime, [hook], { env: hookEnv(build, extra), stdio: "pipe" });
}
async function app(bundle: string, agent = "", channel = "stable") {
  await mkdir(join(bundle, "Contents/MacOS"), { recursive: true });
  await mkdir(join(bundle, "Contents/Resources"), { recursive: true });
  await writeFile(join(bundle, "Contents/Info.plist"), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dev.pinar.local</string><key>CFBundleExecutable</key><string>launcher</string><key>CFBundleVersion</key><string>0.9.8</string>${agent}</dict></plist>`);
  for (const name of ["launcher", "bun", "bspatch", "zig-zstd"]) {
    await copyFile("/usr/bin/true", join(bundle, "Contents/MacOS", name));
    await chmod(join(bundle, "Contents/MacOS", name), 0o755);
  }
  await writeFile(join(bundle, "Contents/Resources/version.json"), JSON.stringify({ identifier: "dev.pinar.local", name: "Pinar", channel, version: "0.9.8", hash: "fixturehash", baseUrl: "https://releases.pinar.dev/tray/latest" }));
  await writeFile(join(bundle, "Contents/Resources/uninstall"), "extractor retained as resource");
}
async function wrap(bundle: string, payload: Buffer, metadata: Record<string, string> = {}) {
  await mkdir(join(bundle, "Contents/MacOS"), { recursive: true });
  await mkdir(join(bundle, "Contents/Resources"), { recursive: true });
  await writeFile(join(bundle, "Contents/Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict/></plist>');
  await writeFile(join(bundle, "Contents/MacOS/launcher"), "extractor");
  await writeFile(join(bundle, "Contents/Resources/metadata.json"), JSON.stringify({ identifier: "dev.pinar.local", name: "Pinar", channel: "stable", hash: "fixturehash", ...metadata }));
  await writeFile(join(bundle, "Contents/Resources/fixturehash.tar.zst"), payload);
}
function sign(bundle: string) {
  for (const name of ["bun", "bspatch", "zig-zstd"]) {
    execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", join(bundle, "Contents/MacOS", name)], { stdio: "pipe" });
  }
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", bundle], { stdio: "pipe" });
}
function verify(bundle: string) {
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "pipe" });
}

describe.skipIf(process.platform !== "darwin")("real macOS packaging hook", () => {
  for (const [runtime, channel] of [["node", "stable"], [process.execPath, "stable"], ["node", "canary"]]) {
    test(`postBuild -> postWrap -> postPackage preserves signed payload (${runtime}, ${channel})`, async () => {
      const root = await tempFixture("pinar-hook-pipeline-");
      try {
        const build = join(root, "build");
        const name = channel === "stable" ? "Pinar.app" : "Pinar-canary.app";
        const bundle = join(build, name);
        await app(bundle, "", channel);
        runHook(runtime, build, { ELECTROBUN_BUILD_ENV: channel });
        const plist = join(bundle, "Contents/Info.plist");
        assert.equal(execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :LSUIElement", plist], { encoding: "utf8" }).trim(), "true");
        sign(bundle);
        const publicTar = join(root, "Pinar.app.tar");
        execFileSync("/usr/bin/tar", ["--no-xattrs", "--no-mac-metadata", "-cf", publicTar, name], { cwd: build });
        const payload = zstdCompressSync(await readFile(publicTar));
        const updater = join(root, `${channel}-macos-arm64-${name}.tar.zst`);
        const manifest = join(root, `${channel}-macos-arm64-update.json`);
        const patch = `${updater}.patch`;
        await writeFile(updater, payload);
        const manifestBytes = JSON.stringify({ hash: "fixturehash", channel, artifact: { file: `${channel}-macos-arm64-${name}.tar.zst` } });
        await writeFile(manifest, manifestBytes);
        await writeFile(patch, "delta bytes");
        const reference = join(root, "reference.app");
        await rename(bundle, reference);
        await wrap(bundle, payload, { channel });
        runHook(runtime, build, { ELECTROBUN_WRAPPER_BUNDLE_PATH: bundle, ELECTROBUN_BUILD_ENV: channel });
        assert.equal(createHash("sha256").update(await readFile(join(bundle, "Contents/MacOS/launcher"))).digest("hex"), createHash("sha256").update(await readFile(join(reference, "Contents/MacOS/launcher"))).digest("hex"));
        for (const file of ["Info.plist", "Resources/version.json", "Resources/uninstall", "MacOS/bspatch", "MacOS/zig-zstd", "_CodeSignature/CodeResources"]) {
          assert.deepEqual(await readFile(join(bundle, "Contents", file)), await readFile(join(reference, "Contents", file)), file);
        }
        assert.equal(existsSync(join(bundle, "Contents/Resources/metadata.json")), false);
        assert.equal(existsSync(join(bundle, "Contents/Resources/fixturehash.tar.zst")), false);
        assert.deepEqual(await readFile(updater), payload);
        assert.equal(await readFile(manifest, "utf8"), manifestBytes);
        assert.equal(await readFile(patch, "utf8"), "delta bytes");
        verify(bundle);
        // Mimic finishRelease signing before postPackage; the hook must not
        // write even the same value back into the sealed plist.
        sign(bundle);
        await utimes(plist, 1000000000, 1000000000);
        const before = await stat(plist);
        const bytes = await readFile(plist);
        runHook(runtime, build, { ELECTROBUN_BUILD_ENV: channel });
        assert.deepEqual(await readFile(plist), bytes);
        assert.equal((await stat(plist)).mtimeMs, before.mtimeMs);
        verify(bundle);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }

  test("postPackage never rewrites an already true plist", async () => {
    const root = await tempFixture("pinar-hook-idempotent-");
    try {
      const bundle = join(root, "Pinar.app");
      await app(bundle, "<key>LSUIElement</key><true/>");
      const plist = join(bundle, "Contents/Info.plist");
      await utimes(plist, 1000000000, 1000000000);
      const bytes = await readFile(plist);
      runHook("node", root);
      assert.deepEqual(await readFile(plist), bytes);
      assert.equal((await stat(plist)).mtimeMs, 1000000000000);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("invalid postWrap never replaces the input bundle", async () => {
    const root = await tempFixture("pinar-hook-invalid-");
    try {
      for (const kind of ["missing", "expanded", "metadata", "archive", "channel"]) {
        const build = join(root, kind);
        const bundle = join(build, "Pinar.app");
        await mkdir(build, { recursive: true });
        if (kind === "expanded") await app(bundle);
        else if (kind !== "missing") await wrap(bundle, Buffer.from("invalid zstd"), kind === "metadata" ? { identifier: "other" } : kind === "channel" ? { channel: "canary" } : {});
        const original = existsSync(bundle) ? await readFile(join(bundle, "Contents/MacOS/launcher")) : null;
        const originalPlist = original && await readFile(join(bundle, "Contents/Info.plist"));
        assert.throws(() => runHook("node", build, { ELECTROBUN_WRAPPER_BUNDLE_PATH: bundle }));
        if (original) {
          assert.deepEqual(await readFile(join(bundle, "Contents/MacOS/launcher")), original);
          assert.deepEqual(await readFile(join(bundle, "Contents/Info.plist")), originalPlist);
        }
        else assert.equal(existsSync(bundle), false);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("dev skips expansion and Windows keeps its existing setup-copy branch", async () => {
    const root = await tempFixture("pinar-hook-platform-");
    try {
      const bundle = join(root, "Pinar.app");
      await wrap(bundle, Buffer.from("invalid zstd"));
      runHook("node", root, { ELECTROBUN_BUILD_ENV: "dev", ELECTROBUN_WRAPPER_BUNDLE_PATH: bundle });
      assert.equal(await readFile(join(bundle, "Contents/MacOS/launcher"), "utf8"), "extractor");
      const before = await readFile(join(bundle, "Contents/Info.plist"));
      // Exact consumer source in an isolated synthetic tray root; simulate
      // Windows platform without writing build/artifacts in the checkout.
      const isolatedHook = join(root, "tray/scripts/post-build.mjs");
      await mkdir(dirname(isolatedHook), { recursive: true });
      await copyFile(hook, isolatedHook);
      const setup = join(root, "tray/build/stable-win-x64/Pinar-Setup.exe");
      await mkdir(dirname(setup), { recursive: true });
      await writeFile(setup, "windows setup");
      execFileSync("node", ["--input-type=module", "-e", `Object.defineProperty(process, 'platform', {value: 'win32'}); await import(${JSON.stringify(pathToFileURL(isolatedHook).href)});`], { env: hookEnv(root, { ELECTROBUN_WRAPPER_BUNDLE_PATH: bundle }), stdio: "pipe" });
      assert.equal(await readFile(join(root, "tray/artifacts/win-x64-Pinar-Setup.exe"), "utf8"), "windows setup");
      assert.deepEqual(await readFile(join(bundle, "Contents/Info.plist")), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

// Fixture writer only: POSIX header layout and old GNU sparse offsets from
// the local tar(5) manual. Extraction always uses the real consumer/tools.
function sparseHeader(name: string, data: Buffer, type = "0", logicalSize = 0) {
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
function sparseFixture(kind: string, logicalSize = 16 * 1024 * 1024) {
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
    if (kind === "schily") fields = [["SCHILY.realsize", String(logicalSize)]];
    if (kind === "sun") fields = [["SUN.holesdata", " 0 1"]];
    const records = fields.map(([key, value]) => {
      const suffix = ` ${key}=${value}\n`;
      let length = Buffer.byteLength(suffix) + 1;
      while (String(length).length + Buffer.byteLength(suffix) !== length) length = String(length).length + Buffer.byteLength(suffix);
      return `${length}${suffix}`;
    }).join("");
    files.push(sparseHeader("PaxHeader", Buffer.from(records), kind === "global" ? "g" : "x"));
    files.push(sparseHeader("Pinar.app/sparse-probe", data));
  }
  return Buffer.concat([...files, Buffer.alloc(1024)]);
}




describe.skipIf(process.platform !== "darwin")("sparse input through the real packaging hook", () => {
  for (const runtime of ["node", process.execPath]) {
    test(`refuses sparse before replacing the wrapper (${runtime})`, async () => {
      const cases: Array<[string, number]> = [["gnu", 16], ["gnu", 513], ["pax00", 16], ["pax01", 16], ["pax10", 16], ["global", 16], ["schily", 16], ["sun", 16]];
      for (const [kind, megabytes] of cases) {
        const root = await tempFixture("pinar-hook-sparse-");
        try {
          const bundle = join(root, "Pinar.app");
          const bytes = sparseFixture(kind, megabytes * 1024 * 1024);
          const tar = join(root, "fixture.tar"); await writeFile(tar, bytes);
          const listing = execFileSync("/usr/bin/tar", ["-tvf", tar], { encoding: "utf8", stdio: "pipe" });
          if (kind === "gnu") assert.ok(listing.includes(String(megabytes * 1024 * 1024)));
          const compressed = zstdCompressSync(bytes);
          await wrap(bundle, compressed);
          const plist = await readFile(join(bundle, "Contents/Info.plist"));
          assert.throws(() => runHook(runtime, root, { ELECTROBUN_WRAPPER_BUNDLE_PATH: bundle }), /unsafe TAR/);
          assert.equal(await readFile(join(bundle, "Contents/MacOS/launcher"), "utf8"), "extractor");
          assert.deepEqual(await readFile(join(bundle, "Contents/Info.plist")), plist);
          assert.deepEqual(await readFile(join(bundle, "Contents/Resources/fixturehash.tar.zst")), compressed);
          assert.deepEqual((await readdir(root)).sort(), ["Pinar.app", "fixture.tar"]);
        } finally { await rm(root, { recursive: true, force: true }); }
      }
    });
  }
});
