import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

import {
  ALLOWLIST,
  MANIFEST_NAME,
  REQUIRED_WEBKIT_EXCLUSIONS,
  buildManifest,
  buildWebkitSource,
  codeloadUrl,
  main,
  memberPrefix,
  parseArgs,
  preparePinnedCheckout,
  readRecipe,
  validateRecipe,
  verifyArchive,
  verifyPinnedCheckout,
} from "./source-archives.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function sha256hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function gitIn(dir, args, env = {}) {
  return new Promise<string>((resolvePromise, reject) => {
    execFile(
      "git",
      ["-C", dir, ...args],
      {
        maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_SYSTEM: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
          GIT_AUTHOR_NAME: "fixture",
          GIT_AUTHOR_EMAIL: "fixture@example.com",
          GIT_COMMITTER_NAME: "fixture",
          GIT_COMMITTER_EMAIL: "fixture@example.com",
          GIT_AUTHOR_DATE: "2026-01-02T03:04:05Z",
          GIT_COMMITTER_DATE: "2026-01-02T03:04:05Z",
          ...env,
        },
      },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`git ${args[0]} failed: ${String(stderr ?? error.message).trim()}`));
        else resolvePromise(String(stdout).trim());
      },
    );
  });
}

function pyRun(args, program) {
  return new Promise<string>((resolvePromise, reject) => {
    const child = spawn("python3", ["-", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
      reject(new Error("python3 timed out after 30000ms"));
    }, 30000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`python3 failed to start: ${error.message}`));
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolvePromise(stdout.trim());
      else reject(new Error(`python3 failed (exit ${code}): ${stderr.trim().split("\n").slice(-5).join(" | ")}`));
    });
    child.stdin.on("error", () => {
      /* EPIPE if the program exits early */
    });
    child.stdin.end(program);
  });
}

function makeTarWithMembers(file, entries) {
  // entries: [{ name, kind: "file" | "symlink", content | target }] — minimal
  // ustar/gzip fixture archives with unsafe members, for the verify-mode
  // negative tests.
  const lines = entries
    .map((entry) =>
      entry.kind === "symlink" ? `sym(${JSON.stringify(entry.name)}, ${JSON.stringify(entry.target)})` : `reg(${JSON.stringify(entry.name)}, ${JSON.stringify(entry.content)})`,
    )
    .join("\n");
  const program = `
import gzip, io, tarfile
out = open(${JSON.stringify(file)}, "wb")
gz = gzip.GzipFile(filename="", mode="wb", fileobj=out, mtime=0, compresslevel=9)
tf = tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT)
root = tarfile.TarInfo("fx-pref/")
root.type = tarfile.DIRTYPE
root.mode = 0o755
tf.addfile(root)
def reg(name, content):
    info = tarfile.TarInfo(name)
    info.size = len(content)
    tf.addfile(info, io.BytesIO(content.encode("utf-8")))
def sym(name, target):
    info = tarfile.TarInfo(name)
    info.type = tarfile.SYMTYPE
    info.linkname = target
    tf.addfile(info)
${lines}
tf.close(); gz.close(); out.close()
print("OK")
`;
  return pyRun([file], program);
}

/** A small public-style Git repository that mirrors the WebKit layout. */
async function makeFixtureRepo(base) {
  const dir = await mkdtemp(join(base, "fixture-src-"));
  await mkdir(join(dir, "Source/JavaScriptCore/runtime"), { recursive: true });
  await mkdir(join(dir, "Source/WebKit/cocoa"), { recursive: true });
  await mkdir(join(dir, "Tools"), { recursive: true });
  await mkdir(join(dir, "Configurations"), { recursive: true });
  await mkdir(join(dir, "icu"), { recursive: true });
  await mkdir(join(dir, "metadata"), { recursive: true });
  await mkdir(join(dir, "resources"), { recursive: true });
  await mkdir(join(dir, "scripts"), { recursive: true });
  await mkdir(join(dir, "Websites"), { recursive: true });
  await mkdir(join(dir, "LayoutTests"), { recursive: true });
  await writeFile(join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.0)\nproject(Fixture)\n");
  await writeFile(join(dir, "Makefile"), "all:\n\techo fixture\n");
  await writeFile(join(dir, "release.sh"), "#!/bin/sh\necho fixture-release\n");
  await writeFile(join(dir, "ReadMe.md"), "# fixture\n");
  await writeFile(join(dir, "Source/JavaScriptCore/runtime/jsc.h"), "/* jsc fixture header */\n");
  await writeFile(join(dir, "Source/WebKit/cocoa/wk.mm"), "// webkit fixture\n");
  await writeFile(join(dir, "Tools/tool.c"), "/* tool */\n");
  await writeFile(join(dir, "Configurations/c.txt"), "fixture-config\n");
  await writeFile(join(dir, "icu/i.txt"), "fixture-icu\n");
  await writeFile(join(dir, "metadata/m.txt"), "fixture-metadata\n");
  await writeFile(join(dir, "resources/r.txt"), "fixture-resource\n");
  await writeFile(join(dir, "scripts/s.sh"), "#!/bin/sh\necho fixture-script\n");
  await writeFile(join(dir, "Websites/site.html"), "<html>fixture site</html>\n");
  await writeFile(join(dir, "LayoutTests/t.html"), "<html>fixture test</html>\n");
  // A tracked relative symlink: the archive must record it, never follow it.
  await symlink("JavaScriptCore", join(dir, "Source/alias"));
  await gitIn(dir, ["init", "--template="]);
  await gitIn(dir, ["config", "core.hooksPath", "/dev/null"]);
  await gitIn(dir, ["add", "-A"]);
  await gitIn(dir, ["commit", "-m", "fixture"]);
  const commit = await gitIn(dir, ["rev-parse", "HEAD"]);
  const tree = await gitIn(dir, ["rev-parse", "HEAD^{tree}"]);
  const mtime = Number(await gitIn(dir, ["log", "-1", "--format=%ct", "HEAD"]));
  const origin = `file://${dir}`;
  await gitIn(dir, ["remote", "add", "origin", origin]);
  return { dir, commit, tree, mtime, origin };
}

function webkitSpec(fx) {
  return {
    component: "webkit",
    repo: ALLOWLIST.webkit.repo,
    commit: fx.commit,
    tree: fx.tree,
    origin: fx.origin,
    archive: "pinar-source-webkit.tar.gz",
    requiredMembers: [
      "CMakeLists.txt",
      "Makefile",
      "release.sh",
      "Configurations",
      "Source",
      "Source/JavaScriptCore",
      "Source/WebKit",
      "Tools",
      "icu",
      "metadata",
      "resources",
      "scripts",
    ],
    excludedTopLevel: [...REQUIRED_WEBKIT_EXCLUSIONS],
    license: { classification: "fixture", note: "fixture license" },
  };
}

async function testCtx(base, { webkitCheckout = null } = {}) {
  const tempDir = await mkdtemp(join(base, "run-"));
  const outDir = await mkdtemp(join(base, "out-"));
  const ctx = {
    tempDir,
    outDir,
    cacheDir: null,
    webkitCheckout,
    timeouts: { download: 30000, webkitFetch: 30000, webkitCheckout: 30000, tarBuild: 60000, tarVerify: 30000 },
    fetcher: undefined,
    log: () => {},
  };
  return { ctx, tempDir, outDir };
}

describe("source-archives recipe (committed pins)", () => {
  test("pins the three public upstream sources exactly", async () => {
    const recipe = await readRecipe(join(root, "licenses/source-archives.json"));
    expect(recipe.sources.map((source) => source.component).sort()).toEqual(["bun", "tinycc", "webkit"]);
    const bun = recipe.sources.find((source) => source.component === "bun");
    expect(bun.commit).toBe("34cbb9a40b4bd1bd767d134a7065e66c2432a676");
    expect(bun.fetch.url).toBe(codeloadUrl("bun", bun.commit));
    expect(bun.fetch.expectedSha256).toBe("d44cad3fc8a3ab2e59308af42b022d2401b3425b98ffde535bfc02387dac4771");
    expect(bun.fetch.expectedBytes).toBe(64069192);
    expect(bun.archive).toBe("pinar-source-bun.tar.gz");
    const tinycc = recipe.sources.find((source) => source.component === "tinycc");
    expect(tinycc.commit).toBe("05f0fafaa3be31e31d7b4b5c17dc60f62c991171");
    expect(tinycc.fetch.expectedSha256).toBe("50750680312923a59fdd36ae41f7091d8e35e51909d0e0b25b0b33ea9534bc08");
    expect(tinycc.fetch.expectedBytes).toBe(1036641);
    const webkit = recipe.sources.find((source) => source.component === "webkit");
    expect(webkit.commit).toBe("0f966e81b78c84bb23213e391bc679c4ef83e56b");
    expect(webkit.tree).toBe("e9590edf1ab6c32e20f83b70daec7314e0bfe261");
    expect(webkit.origin).toBe("https://github.com/oven-sh/WebKit.git");
    for (const name of ["LayoutTests", "JSTests", "PerformanceTests", "ManualTests", "WebDriverTests", "Websites"]) {
      expect(webkit.excludedTopLevel).toContain(name);
    }
  });

  test("rejects repositories outside the three-repo allowlist, including the private Pinar repo", () => {
    const recipe = JSON.parse(readFileSync(join(root, "licenses/source-archives.json"), "utf8"));
    const bad = structuredClone(recipe);
    bad.sources[0].repo = "djalmajr/pinar";
    expect(() => validateRecipe(bad)).toThrow(/allowlist/);
    const bad2 = structuredClone(recipe);
    bad2.sources[0].repo = "oven-sh/other";
    expect(() => validateRecipe(bad2)).toThrow(/allowlist/);
    const bad3 = structuredClone(recipe);
    bad3.sources[2].component = "pinar";
    expect(() => validateRecipe(bad3)).toThrow(/three public upstream/);
  });

  test("rejects non-pinned URLs, non-40-hex commits, unsafe members, and unknown fields", () => {
    const base = JSON.parse(readFileSync(join(root, "licenses/source-archives.json"), "utf8"));
    const url = structuredClone(base);
    url.sources[0].fetch.url = "https://codeload.example.com/oven-sh/bun/tar.gz/34cbb9a40b4bd1bd767d134a7065e66c2432a676";
    expect(() => validateRecipe(url)).toThrow(/pinned codeload URL/);

    const commit = structuredClone(base);
    commit.sources[0].commit = "34cbb9a";
    expect(() => validateRecipe(commit)).toThrow(/40-char lowercase hex commit/);

    const member = structuredClone(base);
    member.sources[0].requiredMembers = ["../etc/passwd"];
    expect(() => validateRecipe(member)).toThrow(/unsafe path/);

    const keys = structuredClone(base);
    keys.sources[0].command = ["sh", "evil.sh"];
    expect(() => validateRecipe(keys)).toThrow(/unexpected keys/);

    const topKeys = structuredClone(base);
    topKeys.hooks = {};
    expect(() => validateRecipe(topKeys)).toThrow(/unexpected keys/);

    const origin = structuredClone(base);
    origin.sources[2].origin = "https://github.com/oven-sh/webkit.git";
    expect(() => validateRecipe(origin)).toThrow(/pinned public origin/);

    const excluded = structuredClone(base);
    excluded.sources[2].excludedTopLevel = ["LayoutTests"];
    expect(() => validateRecipe(excluded)).toThrow(/must include (JSTests|ManualTests|PerformanceTests|WebDriverTests|Websites)/);

    const archive = structuredClone(base);
    archive.sources[0].archive = "evil.tar.gz";
    expect(() => validateRecipe(archive)).toThrow(/must be pinar-source-bun/);
  });
});

describe("source-archives build (fixtures, no live downloads)", () => {
  test("builds a deterministic WebKit-style fixture archive and a stable manifest", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const fx = await makeFixtureRepo(base);
      const spec = webkitSpec(fx);
      const first = await testCtx(base, { webkitCheckout: fx.dir });
      const entry1 = await buildWebkitSource(spec, { ...first.ctx, webkitCheckout: fx.dir });
      const second = await testCtx(base, { webkitCheckout: fx.dir });
      const entry2 = await buildWebkitSource(spec, { ...second.ctx, webkitCheckout: fx.dir });
      expect(entry1.sha256).toBe(entry2.sha256);
      expect(entry1.members).toBe(entry2.members);
      expect(entry1.members).toBeGreaterThan(0);
      // The manifest is byte-stable for identical inputs and leak-free.
      const manifest1 = buildManifest({ productVersion: "9.9.9", entries: [entry1] });
      const manifest2 = buildManifest({ productVersion: "9.9.9", entries: [entry2] });
      expect(manifest1).toBe(manifest2);
      const doc = JSON.parse(manifest1);
      expect(Object.keys(doc).sort()).toEqual(["productVersion", "schema", "sources", "statement"]);
      expect(doc.schema).toBe("pinar/source-manifest/1");
      for (const source of doc.sources) {
        expect(Object.keys(source).sort()).toEqual([
          "archive",
          "bytes",
          "commit",
          "component",
          "excludedTopLevel",
          "license",
          "members",
          "repo",
          "sha256",
          "strategy",
          "tree",
          "url",
        ]);
      }
      // No run-local or host-local material may leak into the manifest.
      expect(manifest1).not.toContain("pinar-source-archives-");
      expect(manifest1).not.toContain("/Users/");
      expect(manifest1).not.toContain("mtime");
      expect(manifest1).not.toContain("generatedAt");
      // Symlink member recorded (never followed): the fixture's relative link.
      const symlinkList = await pyRun([join(first.outDir, "pinar-source-webkit.tar.gz")], `
import sys, tarfile
with tarfile.open(sys.argv[1], "r:gz") as tf:
    for m in tf:
        if m.issym():
            print(m.name + " -> " + m.linkname)
`);
      expect(symlinkList).toContain(`${memberPrefix("webkit", fx.commit)}/Source/alias -> JavaScriptCore`);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  for (const dirty of ["unstaged", "staged", "staged-private", "symlink-mode"]) {
    test(`archives only committed bytes and modes with ${dirty} changes and unchanged pins`, async () => {
      const base = await mkdtemp(join(tmpdir(), "src-archives-dirty-"));
      try {
        const fx = await makeFixtureRepo(base);
        const spec = webkitSpec(fx);
        const clean = await testCtx(base, { webkitCheckout: fx.dir });
        const expected = await buildWebkitSource(spec, clean.ctx);
        if (dirty === "unstaged" || dirty === "staged") {
          await writeFile(join(fx.dir, "CMakeLists.txt"), "PRIVATE changed build input\n");
          if (dirty === "staged") await gitIn(fx.dir, ["add", "CMakeLists.txt"]);
          expect(await readFile(join(fx.dir, "CMakeLists.txt"), "utf8")).toContain("PRIVATE");
        } else if (dirty === "staged-private") {
          await writeFile(join(fx.dir, "private-uncommitted.txt"), "PRIVATE staged source\n");
          await gitIn(fx.dir, ["add", "private-uncommitted.txt"]);
        } else {
          await rm(join(fx.dir, "Source/alias"));
          await symlink("../Tools", join(fx.dir, "Source/alias"));
          await chmod(join(fx.dir, "release.sh"), 0o755);
          await gitIn(fx.dir, ["add", "Source/alias", "release.sh"]);
        }
        expect(await gitIn(fx.dir, ["status", "--porcelain"])).not.toBe("");
        await verifyPinnedCheckout(fx.dir, spec);
        expect(await gitIn(fx.dir, ["rev-parse", "HEAD"])).toBe(fx.commit);
        expect(await gitIn(fx.dir, ["rev-parse", "HEAD^{tree}"])).toBe(fx.tree);
        expect(await gitIn(fx.dir, ["remote", "get-url", "origin"])).toBe(fx.origin);
        const dirtyRun = await testCtx(base, { webkitCheckout: fx.dir });
        const actual = await buildWebkitSource(spec, dirtyRun.ctx);
        const members = JSON.parse(await pyRun([join(dirtyRun.outDir, spec.archive)], `
import json, sys, tarfile
with tarfile.open(sys.argv[1], "r:gz") as tf:
    print(json.dumps({m.name.split("/", 1)[1]: {"mode": m.mode, "link": m.linkname,
        "body": tf.extractfile(m).read().decode() if m.isfile() else None}
        for m in tf if "/" in m.name}))
`));
        expect(members["CMakeLists.txt"].body).toBe("cmake_minimum_required(VERSION 3.0)\nproject(Fixture)\n");
        expect(members["private-uncommitted.txt"]).toBeUndefined();
        expect(members["Source/alias"].link).toBe("JavaScriptCore");
        expect(members["release.sh"].mode).toBe(0o644);
        expect(actual.sha256).toBe(expected.sha256);
        expect(await gitIn(fx.dir, ["rev-parse", "HEAD^{tree}"])).toBe(fx.tree);
      } finally {
        await rm(base, { recursive: true, force: true });
      }
    });
  }

  test("omits the excluded top-level trees and keeps the required build inputs", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const fx = await makeFixtureRepo(base);
      const spec = webkitSpec(fx);
      const { ctx, outDir } = await testCtx(base, { webkitCheckout: fx.dir });
      const entry = await buildWebkitSource(spec, ctx);
      const archive = join(outDir, "pinar-source-webkit.tar.gz");
      // Verification of the built archive passes with the recipe pins:
      const members = await verifyArchive(archive, memberPrefix("webkit", fx.commit), spec.requiredMembers, spec.excludedTopLevel, ctx);
      expect(members).toBe(entry.members);
      // Member listing: no excluded tree, all required inputs present.
      const listing = await pyRun([archive], `
import sys, tarfile
with tarfile.open(sys.argv[1], "r:gz") as tf:
    for m in tf:
        print(m.name)
`);
      const names = listing.split("\n").filter(Boolean);
      for (const name of names) {
        for (const excluded of spec.excludedTopLevel) {
          expect(name.startsWith(`${memberPrefix("webkit", fx.commit)}/${excluded}/`)).toBe(false);
        }
      }
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/CMakeLists.txt`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/Source/alias`);
      expect(listing).not.toContain(`${memberPrefix("webkit", fx.commit)}/Websites/site.html`);
      expect(listing).not.toContain(`${memberPrefix("webkit", fx.commit)}/LayoutTests/t.html`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/Source/JavaScriptCore/runtime/jsc.h`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/Tools/tool.c`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/icu/i.txt`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/metadata/m.txt`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/resources/r.txt`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/scripts/s.sh`);
      expect(listing).toContain(`${memberPrefix("webkit", fx.commit)}/Source/WebKit/cocoa/wk.mm`);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("refuses an archive containing an excluded tree, unsafe paths, or an absolute symlink", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const ctx = (await testCtx(base)).ctx;
      const prefix = "fx-pref";
      const withExcluded = join(base, "excluded.tar.gz");
      await makeTarWithMembers(withExcluded, [
        { name: "fx-pref/CMakeLists.txt", kind: "file", content: "cmake\n" },
        { name: "fx-pref/Websites/site.html", kind: "file", content: "<html></html>\n" },
      ]);
      await expect(verifyArchive(withExcluded, prefix, ["CMakeLists.txt"], ["Websites"], ctx)).rejects.toThrow(/excluded member present/);
      const unsafe = join(base, "unsafe.tar.gz");
      await makeTarWithMembers(unsafe, [
        { name: "fx-pref/CMakeLists.txt", kind: "file", content: "cmake\n" },
        { name: "../evil", kind: "file", content: "bad\n" },
      ]);
      await expect(verifyArchive(unsafe, prefix, ["CMakeLists.txt"], [], ctx)).rejects.toThrow(/unsafe member path/);
      const absLink = join(base, "abslink.tar.gz");
      await makeTarWithMembers(absLink, [
        { name: "fx-pref/CMakeLists.txt", kind: "file", content: "cmake\n" },
        { name: "fx-pref/abs", kind: "symlink", target: "/etc/passwd" },
      ]);
      await expect(verifyArchive(absLink, prefix, ["CMakeLists.txt"], [], ctx)).rejects.toThrow(/unsafe symlink target/);
      // A symlink whose normalized target escapes the archive prefix.
      const escapeLink = join(base, "escapelink.tar.gz");
      await makeTarWithMembers(escapeLink, [
        { name: "fx-pref/CMakeLists.txt", kind: "file", content: "cmake\n" },
        { name: "fx-pref/top.txt", kind: "symlink", target: "../../outside.txt" },
      ]);
      await expect(verifyArchive(escapeLink, prefix, ["CMakeLists.txt"], [], ctx)).rejects.toThrow(/escapes the archive root/);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("keeps relative symlink targets (including ..) when they stay inside the prefix, verbatim", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const ctx = (await testCtx(base)).ctx;
      const prefix = "fx-pref";
      const ok = join(base, "oklink.tar.gz");
      await makeTarWithMembers(ok, [
        { name: "fx-pref/CMakeLists.txt", kind: "file", content: "cmake\n" },
        { name: "fx-pref/subdir/input.txt", kind: "file", content: "in\n" },
        { name: "fx-pref/subdir/input_link.txt", kind: "symlink", target: "../input.txt" },
        { name: "fx-pref/outside.txt", kind: "file", content: "out\n" },
        { name: "fx-pref/subdir/outside.txt", kind: "symlink", target: "../../outside.txt" },
      ]);
      // Both relative ".." targets normalize inside the prefix, so verify passes.
      await expect(verifyArchive(ok, prefix, ["CMakeLists.txt", "subdir/input.txt"], [], ctx)).resolves.toBeDefined();
      // The original target bytes are preserved in the archive, not rewritten.
      const linknames = await pyRun([ok], [
        "import sys, tarfile",
        "with tarfile.open(sys.argv[1], 'r:gz') as tf:",
        "  for m in tf:",
        "    if m.issym():",
        "      print(m.name + ' -> ' + m.linkname)",
      ].join("\n"));
      expect(linknames.split("\n").sort()).toEqual([
        "fx-pref/subdir/input_link.txt -> ../input.txt",
        "fx-pref/subdir/outside.txt -> ../../outside.txt",
      ]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("refuses a reused checkout whose origin, HEAD, or tree do not match the pins", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const fx = await makeFixtureRepo(base);
      const spec = webkitSpec(fx);
      // HEAD moved beyond the pinned commit:
      await writeFile(join(fx.dir, "late.txt"), "later\n");
      await gitIn(fx.dir, ["add", "-A"]);
      await gitIn(fx.dir, ["commit", "-m", "later"]);
      await expect(verifyPinnedCheckout(fx.dir, spec)).rejects.toThrow(/expected the pinned commit/);
      // Origin differs from the pin:
      const wrongOrigin = webkitSpec({ ...fx, origin: "file:///somewhere/else" });
      const fx2 = await makeFixtureRepo(base);
      await expect(verifyPinnedCheckout(fx2.dir, wrongOrigin)).rejects.toThrow(/expected the pinned public origin/);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("fresh pinned checkout path (fetch + sparse + verify) works on a public-style fixture", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const fx = await makeFixtureRepo(base);
      const spec = webkitSpec(fx);
      const { ctx, outDir } = await testCtx(base);
      const clone = await mkdtemp(join(ctx.tempDir, "webkit-"));
      const mtime = await preparePinnedCheckout(clone, spec, ctx);
      expect(mtime).toBe(fx.mtime);
      await verifyPinnedCheckout(clone, spec);
      const entry = await buildWebkitSource(spec, { ...ctx, webkitCheckout: clone });
      expect(entry.members).toBeGreaterThan(0);
      expect(entry.sha256).toHaveLength(64);
      // Sparse checkout did not materialize the excluded trees:
      const { stat } = await import("node:fs/promises");
      await expect(stat(join(clone, "Websites"))).rejects.toThrow();
      await expect(stat(join(clone, "LayoutTests"))).rejects.toThrow();
      await expect(stat(join(clone, "Source/JavaScriptCore"))).resolves.toBeTruthy();
      expect(outDir).toBeDefined();
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe("source-archives codeload path (fixture tarballs, injected fetcher)", () => {
  async function fixtureCodeload(base, component, { wrongHash = false, extraRequired = false } = {}) {
    // A tiny git repo whose tracked content is archived under the codeload
    // member prefix, standing in for the pinned codeload tarball bytes.
    const fx = await mkdtemp(join(base, `${component}-src-`));
    await writeFile(join(fx, "LICENSE.md"), "fixture license\n");
    await writeFile(join(fx, "package.json"), '{"name":"fixture"}\n');
    await gitIn(fx, ["init", "--template="]);
    await gitIn(fx, ["config", "core.hooksPath", "/dev/null"]);
    await gitIn(fx, ["add", "-A"]);
    await gitIn(fx, ["commit", "-m", "fixture"]);
    const tar = join(base, `${component}-fixture.tar.gz`);
    const recipe = JSON.parse(readFileSync(join(root, "licenses/source-archives.json"), "utf8"));
    const spec = recipe.sources.find((source) => source.component === component);
    const commit = spec.commit;
    const prefix = memberPrefix(component, commit);
    await pyRun([fx, tar, prefix, "1"], `
import os, sys, tarfile, gzip, subprocess, stat as statmod
root, out_path, prefix, mtime = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
proc = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True)
tracked = {p.decode("utf-8") for p in proc.stdout.split(b"\\x00") if p}
entries = {}
for rel in sorted(tracked):
    entries[rel] = os.path.join(root, rel)
names = sorted(entries)
out = open(out_path, "wb")
gz = gzip.GzipFile(filename="", mode="wb", fileobj=out, mtime=0, compresslevel=9)
tf = tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT)
info = tarfile.TarInfo(prefix + "/"); info.type = tarfile.DIRTYPE; info.mode = 0o755; tf.addfile(info)
for rel in names:
    name = prefix + "/" + rel
    st = os.lstat(os.path.join(root, rel))
    info = tarfile.TarInfo(name)
    info.mode = st.st_mode & 0o7777
    info.size = st.st_size
    with open(os.path.join(root, rel), "rb") as fh:
        tf.addfile(info, fh)
tf.close(); gz.close(); out.close()
print("BUILT")
`);
    const bytes = await readFile(tar);
    const sha = sha256hex(bytes);
    const index = recipe.sources.findIndex((source) => source.component === component);
    recipe.sources[index].fetch.expectedSha256 = wrongHash ? "0".repeat(64) : sha;
    recipe.sources[index].fetch.expectedBytes = bytes.length;
    if (extraRequired) recipe.sources[index].requiredMembers.push("NOT_THERE.md");
    const recipePath = join(base, `${component}-recipe.json`);
    await writeFile(recipePath, JSON.stringify(recipe), "utf8");
    return { tar, bytes, sha, recipePath, url: codeloadUrl(component, commit) };
  }

  test("main() writes the selected outputs and the manifest, using the pinned recipe pins", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const bun = await fixtureCodeload(base, "bun");
      const outDir = join(base, "out");
      const entries = await main(
        ["--only", "bun", "--out", outDir, "--recipe", bun.recipePath, "--temp-dir", base, "--product-version", "9.9.9"],
        {
          repoRoot: root,
          fetcher: async (url) => {
            if (url === bun.url) return new Response(bun.bytes);
            throw new Error(`unexpected fetch URL: ${url}`);
          },
          log: () => {},
        },
      );
      expect(entries.length).toBe(1);
      expect(entries[0].sha256).toBe(bun.sha);
      const names = (await readdir(outDir)).sort();
      expect(names).toEqual(["pinar-source-bun.tar.gz", MANIFEST_NAME]);
      const manifest = JSON.parse(await readFile(join(outDir, MANIFEST_NAME), "utf8"));
      expect(manifest.productVersion).toBe("9.9.9");
      expect(manifest.sources.length).toBe(1);
      expect(manifest.sources[0].component).toBe("bun");
      expect(manifest.sources[0].sha256).toBe(bun.sha);
      expect(manifest.sources[0].bytes).toBe(bun.bytes.length);
      expect(manifest.sources[0].members).toBe(3);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("refuses a known-hash mismatch before any output, and cleans its own temp dir", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const bun = await fixtureCodeload(base, "bun", { wrongHash: true });
      const outDir = join(base, "out");
      await expect(
        main(
          ["--only", "bun", "--out", outDir, "--recipe", bun.recipePath, "--temp-dir", base],
          { repoRoot: root, fetcher: async () => new Response(bun.bytes), log: () => {} },
        ),
      ).rejects.toThrow(/pinned digest/);
      expect(await readdir(outDir)).toEqual([]);
      // Only the run's own unique temp directory is removed; the base is clean.
      const leftover = (await readdir(base)).filter((name) => name.startsWith("pinar-source-archives-"));
      expect(leftover).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("refuses a missing required member before any output", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const bun = await fixtureCodeload(base, "bun", { extraRequired: true });
      const outDir = join(base, "out");
      await expect(
        main(
          ["--only", "bun", "--out", outDir, "--recipe", bun.recipePath, "--temp-dir", base],
          { repoRoot: root, fetcher: async () => new Response(bun.bytes), log: () => {} },
        ),
      ).rejects.toThrow(/missing required member/);
      expect(await readdir(outDir)).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("unknown --only component, unknown flag, and fetch failure are hard errors with no output", async () => {
    const base = await mkdtemp(join(tmpdir(), "src-archives-test-"));
    try {
      const recipePath = join(base, "recipe.json");
      await writeFile(recipePath, readFileSync(join(root, "licenses/source-archives.json"), "utf8"), "utf8");
      const outDir = join(base, "out");
      await expect(
        main(["--only", "pinar", "--out", outDir, "--recipe", recipePath, "--temp-dir", base], { repoRoot: root, log: () => {} }),
      ).rejects.toThrow(/unknown source component/);
      expect(() => parseArgs(["--frobnicate"])).toThrow(/unknown argument/);
      const recipe2 = JSON.parse(readFileSync(join(base, "recipe.json"), "utf8"));
      const bunUrl = codeloadUrl("bun", recipe2.sources[0].commit);
      await expect(
        main(["--only", "bun", "--out", outDir, "--recipe", recipePath, "--temp-dir", base], {
          repoRoot: root,
          fetcher: async () => {
            throw new Error("network down");
          },
          log: () => {},
        }),
      ).rejects.toThrow(/download bun failed/);
      expect(bunUrl).toBe("https://codeload.github.com/oven-sh/bun/tar.gz/34cbb9a40b4bd1bd767d134a7065e66c2432a676");
      expect(await readdir(outDir)).toEqual([]);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe("release-app.yml source job", () => {
  const workflow = readFileSync(join(root, ".github/workflows/release-app.yml"), "utf8");
  const jobs = Bun.YAML.parse(workflow).jobs;

  test("legal-sources builds the four assets on the Linux runner after the draft exists", () => {
    const legal = jobs["legal-sources"];
    expect(legal).toBeDefined();
    expect(legal["runs-on"]).toBe("${{ vars.CI_RUNNER || 'ubuntu-latest' }}");
    expect(legal.if).toBe("needs.classify.outputs.kind == 'closed'");
    expect(legal.needs).toEqual(["classify", "create-release"]);
    const steps = legal.steps;
    expect(
      steps.some((step) => typeof step.uses === "string" && step.uses.startsWith("actions/checkout@") && step.with?.ref === "${{ needs.classify.outputs.tag }}"),
    ).toBe(true);
    expect(
      steps.some((step) => typeof step.uses === "string" && step.uses.startsWith("oven-sh/setup-bun@") && step.with?.["bun-version"] === "1.4.0"),
    ).toBe(true);
    const build = steps.find((step) => (step.run ?? "").includes("bun scripts/source-archives.mjs"));
    expect(build.run).toContain("--out dist/legal-sources");
    expect(build.run).toContain("--expect-version");
  });

  test("legal-sources uploads exactly the four asset names to the draft release, after installing gh", () => {
    const steps = jobs["legal-sources"].steps;
    const ghInstall = steps.findIndex((step) => step.uses === "./.github/actions/setup-gh");
    const upload = steps.findIndex((step) => /\bgh release upload\b/.test(step.run ?? ""));
    expect(ghInstall).toBeGreaterThanOrEqual(0);
    expect(upload).toBeGreaterThanOrEqual(0);
    expect(ghInstall).toBeLessThan(upload);
    const uploadRun = steps[upload].run;
    expect(uploadRun).toContain("--clobber");
    for (const name of ["pinar-source-bun.tar.gz", "pinar-source-webkit.tar.gz", "pinar-source-tinycc.tar.gz", "source-manifest.json"]) {
      expect(uploadRun).toContain(`dist/legal-sources/${name}`);
    }
  });

  test("finalize needs the source job and the workflow leaks no private paths", () => {
    expect(jobs.finalize.needs).toContain("legal-sources");
    expect(workflow).not.toContain(".soho");
    expect(workflow).not.toContain("/Users/");
  });
});
