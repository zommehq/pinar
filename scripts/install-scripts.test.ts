// PIN-88 phase 2 — installer consumer contract tests for install.sh.
//
// EXECUTES install.sh through mocked curl/wget/uname/open/sha tools and a
// mock hook helper inside a private temp fixture. Manifest hashes are real
// (node:crypto) over the fixture bytes, including deliberately bad bytes.
//
// Shared fixture/manifest/bootstrap support lives in install-script-fixtures.ts;
// the PowerShell (install.ps1) cases live in install-powershell.test.ts.
// Native Windows/DMG proof stays on the zomme runners.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import {
  BASE,
  LATEST,
  PINNED,
  DMG,
  X64,
  defaultArtifacts,
  manifestLines,
  manifestBuffer,
  layoutStandard,
  createFixture,
  destroyFixture,
  logLines,
  leftoverTempdirs,
  restrictedPath,
  failCase,
  writeMock,
  type Fixture,
  type RunResult,
} from "./install-script-fixtures.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const installSh = join(repoRoot, "install.sh");

// Absolute bash path: the full-PATH assertions run with a restricted env
// PATH, where spawnSync could not resolve "bash".
const bashPath =
  (spawnSync("which", ["bash"], { encoding: "utf8" }).stdout ?? "").trim().split("\n")[0] ||
  "bash";

function runSh(fx: Fixture, extra: Record<string, string> = {}, pathOverride: string | null = null): RunResult {
  const env: Record<string, string> = {
    PATH: pathOverride ?? `${fx.mocks}:${process.env.PATH ?? ""}`,
    HOME: fx.home,
    TMPDIR: fx.tmp,
    PINAR_MOCK_LOG: fx.log,
    PINAR_MOCK_BASE: BASE,
    PINAR_MOCK_FILES: fx.files,
    PINAR_HELPER_LOG: fx.log,
    PINAR_RELEASES_URL: BASE,
    ...extra,
  };
  const r = spawnSync("sh", [installSh], { env, cwd: repoRoot, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const shInfo = spawnSync("sh", ["-c", "true"]);
const hasSh = shInfo.status === 0;

// Executed install.sh cases below (including the strict-manifest false inputs).
const SH_EXEC_CASES = 57;

if (!hasSh) {
  test("install.sh native execution skipped (explicit)", () => {
    console.log(
      `SKIP: sh is not available on this host (Windows runner) — ${SH_EXEC_CASES} executed install.sh cases skipped, no mocked-pass; static source assertions still run. Native Unix proof stays on the unix runners`,
    );
  });
}

if (hasSh) {
  describe("install.sh (mocked execution)", () => {
  test("Linux x64: latest flow fetches manifest once, verifies, installs, hooks, PATH", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      writeFileSync(join(fx.home, ".zshrc"), "# existing user line\n");
      const res = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_UNAME_M: "x86_64" });
      assert.strictEqual(res.status, 0, res.stderr);
      const lines = logLines(fx);
      const manifestFetches = lines.filter((l) => l.includes("/install-manifest.txt"));
      assert.strictEqual(manifestFetches.length, 1, "manifest fetched exactly once");
      assert.ok(
        manifestFetches[0].startsWith(`curl|${BASE}/latest/install-manifest.txt|`),
        `manifest from latest/: ${manifestFetches[0]}`,
      );
      assert.ok(manifestFetches[0].includes(fx.tmp + "/"), `manifest into the private tempdir: ${manifestFetches[0]}`);
      const artifactFetch = lines.find((l) => l.includes(`/v1.2.3/${X64}`));
      assert.ok(artifactFetch, `artifact fetched from versioned prefix: ${lines.join("\n")}`);
      assert.ok(!lines.some((l) => l.includes(`/${LATEST}/${X64}`)), "no mutable re-fetch");
      const helperRun = lines.find((l) => l === "helper|x64|install-hooks");
      assert.ok(helperRun, `hook helper ran install-hooks: ${lines.join("\n")}`);
      // sequence: manifest < artifact < hooks
      assert.ok(
        lines.indexOf(manifestFetches[0]) < lines.indexOf(artifactFetch) &&
          lines.indexOf(artifactFetch) < lines.indexOf(helperRun),
        "manifest before artifact before hooks",
      );
      const helper = join(fx.home, ".pinar", "bin", "pinar");
      assert.ok(existsSync(helper), "helper installed at $HOME/.pinar/bin/pinar");
      assert.strictEqual(readFileSync(helper, "utf8"), defaultArtifacts()[X64].toString("utf8"));
      const profile = readFileSync(join(fx.home, ".zshrc"), "utf8");
      assert.ok(profile.startsWith("# existing user line"), "profile history preserved");
      assert.ok(profile.includes("export PATH='"), "quoted PATH line written");
      assert.ok(!leftoverTempdirs(fx).length, "own tempdir cleaned up");
      assert.match(res.stderr, /installed at .*\.pinar\/bin\/pinar/);
    } finally {
      destroyFixture(fx);
    }
  });

  test("Linux arm64: selects pinar-linux-arm64", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_UNAME_M: "aarch64" });
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(logLines(fx).includes("helper|arm64|install-hooks"));
      assert.ok(existsSync(join(fx.home, ".pinar", "shots")), "data prefix created");
    } finally {
      destroyFixture(fx);
    }
  });

  test("pinned PINAR_REF fetches manifest from the pinned prefix and verifies the version", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, {
        PINAR_UNAME_S: "Linux",
        PINAR_UNAME_M: "x86_64",
        PINAR_REF: PINNED,
      });
      assert.strictEqual(res.status, 0, res.stderr);
      const lines = logLines(fx);
      assert.ok(
        lines.some((l) => l.startsWith(`curl|${BASE}/v1.2.3/install-manifest.txt|`)),
        `pinned manifest URL: ${lines.join("\n")}`,
      );
      assert.ok(!lines.some((l) => l.includes(`/${LATEST}/`)), "no latest lookup when pinned");
    } finally {
      destroyFixture(fx);
    }
  });

  test("pinned PINAR_REF that does not match the manifest version fails before the artifact", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      mkdirSync(join(fx.files, "v9.9.9"), { recursive: true });
      writeFileSync(
        join(fx.files, "v9.9.9", "install-manifest.txt"),
        manifestBuffer(manifestLines(defaultArtifacts())),
      );
      const res = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_REF: "v9.9.9" });
      failCase(fx, res, "does not match PINAR_REF");
      const lines = logLines(fx);
      assert.strictEqual(lines.filter((l) => l.endsWith("install-manifest.txt")).length, 1);
      assert.ok(!lines.some((l) => l.includes("/pinar-linux-")), "no artifact fetch");
    } finally {
      destroyFixture(fx);
    }
  });

  for (const badRef of [
    "1.2.3",
    "v1.2",
    "v1.2.3-rc.1",
    "V1.2.3",
    "latest ",
    "v01.2.3",
    "v1.2.3.4",
    "v1.2.3 ",
    "latest/x",
  ]) {
    test(`rejects PINAR_REF=${JSON.stringify(badRef)} before any download`, () => {
      const fx = createFixture();
      try {
        layoutStandard(fx);
        const res = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_REF: badRef });
        failCase(fx, res, "PINAR_REF");
        assert.strictEqual(logLines(fx).length, 0, "nothing downloaded");
      } finally {
        destroyFixture(fx);
      }
    });
  }

  test("rejects a non-HTTPS PINAR_RELEASES_URL before any download", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_RELEASES_URL: "http://test.local/tray" });
      failCase(fx, res, "HTTPS");
      assert.strictEqual(logLines(fx).length, 0, "nothing downloaded");
    } finally {
      destroyFixture(fx);
    }
  });

  test("strips one trailing slash from PINAR_RELEASES_URL", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, {
        PINAR_UNAME_S: "Linux",
        PINAR_RELEASES_URL: `${BASE}/`,
      });
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(
        logLines(fx).some((l) => l.startsWith(`curl|${BASE}/latest/install-manifest.txt|`)),
        `no double slash: ${logLines(fx).join("\n")}`,
      );
    } finally {
      destroyFixture(fx);
    }
  });

  test("hash mismatch preserves the existing helper, data, profile and hooks", () => {
    const fx = createFixture();
    try {
      const arts = defaultArtifacts();
      const badManifest = manifestBuffer([
        ...manifestLines(arts).slice(0, 3),
        `${"f".repeat(64)}  ${X64}`,
        manifestLines(arts)[4],
      ]);
      layoutStandard(fx, arts, badManifest);
      const oldHelper = Buffer.from("#!/bin/sh\nOLD HELPER SENTINEL\n");
      const binDir = join(fx.home, ".pinar", "bin");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(join(binDir, "pinar"), oldHelper);
      const shots = join(fx.home, ".pinar", "shots");
      mkdirSync(shots, { recursive: true });
      writeFileSync(join(shots, "keep.png"), "evidence");
      writeFileSync(join(fx.home, ".bashrc"), "# existing user line\n");
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" });
      failCase(fx, res, "sha256");
      assert.strictEqual(readFileSync(join(binDir, "pinar"), "utf8"), oldHelper.toString("utf8"));
      assert.ok(existsSync(join(shots, "keep.png")), "data untouched");
      assert.strictEqual(readFileSync(join(fx.home, ".bashrc"), "utf8"), "# existing user line\n");
      assert.ok(!logLines(fx).some((l) => l.startsWith("helper|")), "no hook run");
      assert.ok(!leftoverTempdirs(fx).length, "tempdir cleaned up");
    } finally {
      destroyFixture(fx);
    }
  });

  test("download 404 preserves the existing install and cleans up", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      rmSync(join(fx.files, PINNED, X64));
      const oldHelper = Buffer.from("OLD HELPER\n");
      const binDir = join(fx.home, ".pinar", "bin");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(join(binDir, "pinar"), oldHelper);
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" });
      failCase(fx, res, "could not download");
      assert.strictEqual(readFileSync(join(binDir, "pinar"), "utf8"), "OLD HELPER\n");
      assert.ok(!leftoverTempdirs(fx).length);
    } finally {
      destroyFixture(fx);
    }
  });

  test("macOS arm64: retains the verified DMG under Downloads, opens it; still readable after exit", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, { PINAR_UNAME_S: "Darwin", PINAR_UNAME_M: "arm64" });
      assert.strictEqual(res.status, 0, res.stderr);
      const lines = logLines(fx);
      const openLine = lines.find((l) => l.startsWith("open|"));
      assert.ok(openLine, `open called: ${lines.join("\n")}`);
      const opened = openLine.slice("open|".length);
      assert.ok(
        opened.startsWith(fx.home + "/"),
        `opens from the user's retained download, not the temp workspace: ${opened}`,
      );
      assert.ok(opened.endsWith(`/${DMG}`) || /Pinar-\d+-\d+\.dmg$/.test(opened), `dmg name: ${opened}`);
      assert.match(res.stderr, /disk image saved at/);
      // `open` is asynchronous: the image must outlive the script (lifetime).
      assert.ok(existsSync(opened), "retained disk image still present after the script exited");
      assert.strictEqual(
        readFileSync(opened).toString(),
        defaultArtifacts()[DMG].toString(),
        "verified bytes readable after exit",
      );
      assert.ok(!leftoverTempdirs(fx).length, "temporary workspace cleaned");
    } finally {
      destroyFixture(fx);
    }
  });

  test("macOS second run never overwrites the retained download", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      assert.strictEqual(
        runSh(fx, { PINAR_UNAME_S: "Darwin", PINAR_UNAME_M: "arm64" }).status,
        0,
      );
      const first = logLines(fx).find((l) => l.startsWith("open|"))!.slice("open|".length);
      assert.strictEqual(readFileSync(first).toString(), defaultArtifacts()[DMG].toString());
      assert.strictEqual(
        runSh(fx, { PINAR_UNAME_S: "Darwin", PINAR_UNAME_M: "arm64" }).status,
        0,
      );
      const second = logLines(fx).filter((l) => l.startsWith("open|")).slice(-1)[0].slice("open|".length);
      assert.notStrictEqual(second, first, "new unique download path");
      assert.ok(existsSync(first), "first retained download untouched");
      assert.ok(existsSync(second), "second retained download present");
    } finally {
      destroyFixture(fx);
    }
  });

  test("macOS open failure keeps the retained download and is actionable", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, { PINAR_UNAME_S: "Darwin", PINAR_UNAME_M: "arm64", PINAR_MOCK_OPEN_FAIL: "1" });
      failCase(fx, res, "open it manually");
      assert.ok(existsSync(join(fx.home, "Downloads", DMG)), "retained path usable for manual open");
    } finally {
      destroyFixture(fx);
    }
  });

  test("macOS bad hash: no retained download", () => {
    const fx = createFixture();
    try {
      const arts = defaultArtifacts();
      const lines = manifestLines(arts);
      lines[1] = `${"f".repeat(64)}  ${DMG}`;
      layoutStandard(fx, arts, manifestBuffer(lines));
      const res = runSh(fx, { PINAR_UNAME_S: "Darwin", PINAR_UNAME_M: "arm64" });
      failCase(fx, res, "sha256");
      const dl = join(fx.home, "Downloads");
      assert.ok(!existsSync(dl) || readdirSync(dl).length === 0, "no retained download on failure");
    } finally {
      destroyFixture(fx);
    }
  });

  test("macOS x86_64 is rejected before any fetch", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, { PINAR_UNAME_S: "Darwin", PINAR_UNAME_M: "x86_64" });
      failCase(fx, res, "Apple silicon");
      assert.strictEqual(logLines(fx).length, 0, "nothing downloaded");
    } finally {
      destroyFixture(fx);
    }
  });

  test("macOS unsupported arch is rejected before any fetch", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, { PINAR_UNAME_S: "Darwin", PINAR_UNAME_M: "i386" });
      failCase(fx, res, "unsupported architecture");
      assert.strictEqual(logLines(fx).length, 0);
    } finally {
      destroyFixture(fx);
    }
  });

  test("Linux unsupported arch and unsupported OS fail before any fetch", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      let res = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_UNAME_M: "riscv64" });
      failCase(fx, res, "unsupported architecture");
      res = runSh(fx, { PINAR_UNAME_S: "SunOS" });
      failCase(fx, res, "install.ps1");
      assert.strictEqual(logLines(fx).length, 0, "nothing downloaded");
    } finally {
      destroyFixture(fx);
    }
  });

  test("rejects PINAR_HOME with LF/CR control characters before any effect", () => {
    for (const ch of ["\n", "\r"]) {
      const fx = createFixture();
      try {
        layoutStandard(fx);
        const evil = `${fx.home}/evil${ch}injection`;
        writeFileSync(join(fx.home, ".zshrc"), "existing line\n");
        const res = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_HOME: evil });
        failCase(fx, res, "control characters");
        assert.ok(!existsSync(join(evil, "bin")), "no helper install");
        assert.strictEqual(
          readFileSync(join(fx.home, ".zshrc"), "utf8"),
          "existing line\n",
          "profile untouched",
        );
      } finally {
        destroyFixture(fx);
      }
    }
  });

  test("rejects musl libc (ldd reports musl) before any download", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      writeMock("ldd", "#!/bin/sh\necho 'musl libc (x86_64)'\n", fx.mocks);
      const path = restrictedPath(fx);
      assert.ok(path, "restricted PATH could not be built (a required tool is missing)");
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" }, path);
      failCase(fx, res, "musl");
      assert.ok(!existsSync(join(fx.home, ".pinar", "bin", "pinar")), "no helper install");
    } finally {
      destroyFixture(fx);
    }
  });

  test("glibc ldd output passes the preflight", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      writeMock("ldd", "#!/bin/sh\necho 'GNU C Library 2.39'\n", fx.mocks);
      const path = restrictedPath(fx);
      assert.ok(path, "restricted PATH could not be built (a required tool is missing)");
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" }, path);
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(existsSync(join(fx.home, ".pinar", "bin", "pinar")));
    } finally {
      destroyFixture(fx);
    }
  });

  // ---- strict manifest parsing -------------------------------------------

  function badManifestCase(name: string, mutate: (lines: string[]) => string | Buffer) {
    test(`rejects manifest ${name}`, () => {
      const fx = createFixture();
      try {
        layoutStandard(fx);
        const arts = defaultArtifacts();
        const mutated = mutate(manifestLines(arts));
        const buf = typeof mutated === "string" ? Buffer.from(mutated, "utf8") : mutated;
        writeFileSync(join(fx.files, LATEST, "install-manifest.txt"), buf);
        const res = runSh(fx, { PINAR_UNAME_S: "Linux" });
        failCase(fx, res, "invalid");
        const lines = logLines(fx);
        assert.ok(!lines.some((l) => l.includes("/pinar-linux-")), "no artifact fetch");
        assert.ok(!leftoverTempdirs(fx).length);
      } finally {
        destroyFixture(fx);
      }
    });
  }

  badManifestCase("with CRLF line endings", (lines) => Buffer.from(lines.join("\r\n") + "\r\n"));
  badManifestCase("with a NUL byte", () => {
    const lines = manifestLines(defaultArtifacts());
    const hash = lines[1].slice(0, 64);
    return Buffer.from(
      `version v1.2.3\n${hash.slice(0, 10)}\u0000${hash.slice(10)}  macos-arm64-Pinar.dmg\n${lines.slice(2).join("\n")}\n`,
      "binary",
    );
  });
  badManifestCase("with binary bytes", (lines) => {
    const buf = Buffer.from(lines.join("\n") + "\n");
    buf[20] = 0xff;
    return buf;
  });
  badManifestCase("first line missing the v", (lines) => lines.map((l, i) => (i === 0 ? "version 1.2.3" : l)).join("\n") + "\n");
  badManifestCase("first line with two component versions", (lines) => lines.map((l, i) => (i === 0 ? "version v1.2" : l)).join("\n") + "\n");
  badManifestCase("first line with a prerelease", (lines) => lines.map((l, i) => (i === 0 ? "version v1.2.3-beta" : l)).join("\n") + "\n");
  badManifestCase("first line with an uppercase V", (lines) => lines.map((l, i) => (i === 0 ? "version V1.2.3" : l)).join("\n") + "\n");
  badManifestCase("first line with a leading zero", (lines) => lines.map((l, i) => (i === 0 ? "version v01.2.3" : l)).join("\n") + "\n");
  badManifestCase("first line with four components", (lines) => lines.map((l, i) => (i === 0 ? "version v1.2.3.4" : l)).join("\n") + "\n");
  badManifestCase("first line with a trailing space", (lines) => lines.map((l, i) => (i === 0 ? "version v1.2.3 " : l)).join("\n") + "\n");
  badManifestCase("with a missing entry (3 entries)", (lines) => lines.slice(0, 4).join("\n") + "\n");
  badManifestCase("with a trailing injected line", (lines) => lines.join("\n") + `\n${"a".repeat(64)}  evil-entry\n`);
  badManifestCase("with a duplicate entry", (lines) =>
    [lines[0], lines[1], lines[2], lines[4], lines[4]].join("\n") + "\n",
  );
  badManifestCase("with an unknown entry name", (lines) =>
    [lines[0], lines[1], lines[2], lines[3], `${"b".repeat(64)}  pinar-windows-x64.exe`].join("\n") + "\n",
  );
  badManifestCase("with a traversal entry name", (lines) =>
    [lines[0], `${"c".repeat(64)}  ../evil`, lines[2], lines[3], lines[4]].join("\n") + "\n",
  );
  badManifestCase("with out-of-order entries", (lines) => [lines[0], lines[4], lines[2], lines[3], lines[1]].join("\n") + "\n");
  badManifestCase("with an uppercase hash", (lines) => lines.map((l, i) => (i === 1 ? l.toUpperCase() : l)).join("\n") + "\n");
  badManifestCase("with a non-hex hash char", (lines) => lines.map((l, i) => (i === 1 ? l.replace(/a/g, "g").replace(/^g{64}/, "g".repeat(64)) : l)).join("\n") + "\n");
  badManifestCase("with a single space separator", (lines) => lines.map((l, i) => (i === 1 ? l.replace("  ", " ") : l)).join("\n") + "\n");
  badManifestCase("with a triple space separator", (lines) => lines.map((l, i) => (i === 1 ? l.replace("  ", "   ") : l)).join("\n") + "\n");
  badManifestCase("with a trailing space after the name", (lines) => lines.map((l, i) => (i === 1 ? `${l} ` : l)).join("\n") + "\n");
  badManifestCase("with an inner empty line", (lines) => lines.map((l, i) => (i === 2 ? "" : l)).join("\n") + "\n");
  badManifestCase("with a 63 char hash", (lines) => lines.map((l, i) => (i === 1 ? l.slice(0, 65) : l)).join("\n") + "\n");
  badManifestCase("with a 65 char hash", (lines) => lines.map((l, i) => (i === 1 ? l.slice(0, 66) + "0" : l)).join("\n") + "\n");
  badManifestCase("that is empty", () => "");

  test("accepts a manifest without a trailing newline", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx, undefined, manifestBuffer(manifestLines(defaultArtifacts()), "\n", false));
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" });
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(logLines(fx).includes("helper|x64|install-hooks"));
    } finally {
      destroyFixture(fx);
    }
  });

  // ---- wget / shasum fallbacks, profiles, PINAR_HOME -----------------------

  test("falls back to wget when curl is unavailable", () => {
    const fx = createFixture(false);
    try {
      layoutStandard(fx);
      const path = restrictedPath(fx);
      assert.ok(path, "restricted PATH could not be built (a required tool is missing)");
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" }, path);
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(
        logLines(fx).some((l) => l.startsWith("wget|")),
        `wget used: ${logLines(fx).join("\n")}`,
      );
    } finally {
      destroyFixture(fx);
    }
  });

  test("falls back to shasum when sha256sum is unavailable", () => {
    const fx = createFixture(true, false);
    try {
      layoutStandard(fx);
      const path = restrictedPath(fx);
      assert.ok(path, "restricted PATH could not be built (a required tool is missing)");
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" }, path);
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(logLines(fx).includes("helper|x64|install-hooks"));
    } finally {
      destroyFixture(fx);
    }
  });

  test("succeeds without any shell profile file", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const res = runSh(fx, { PINAR_UNAME_S: "Linux" });
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(existsSync(join(fx.home, ".pinar", "bin", "pinar")));
    } finally {
      destroyFixture(fx);
    }
  });

  test("quotes PINAR_HOME with spaces/quotes/$/backticks in the profile line", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const evil = `${fx.home}/we ird'$(reboot)` + "`tick`" + `/"q"`;
      writeFileSync(join(fx.home, ".zshrc"), "");
      const res = runSh(fx, {
        PINAR_UNAME_S: "Linux",
        PINAR_HOME: evil,
      });
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(existsSync(join(evil, "bin", "pinar")), "helper installed under the odd prefix");
      const zshrc = join(fx.home, ".zshrc");
      const content = readFileSync(zshrc, "utf8");
      // The hostile value must be single-quote escaped (each ' becomes \'\')
      // so it can never run as shell text inside the profile.
      assert.ok(content.includes("'\\''"), `escaped quote sequence present: ${content}`);
      const r = spawnSync("bash", ["-n", zshrc], { encoding: "utf8" });
      assert.strictEqual(r.status, 0, `profile must parse: ${r.stderr}`);
      // The FULL resulting PATH after sourcing: the quoted literal prefix
      // exactly, plus every prior PATH entry intact ($PATH expanded at
      // runtime, never literal).
      const prior = "/sent/with space:/sent two";
      const sourced = spawnSync(bashPath, ["-c", `. ${JSON.stringify(zshrc)}; printf '%s' "$PATH"`], {
        env: { PATH: prior, HOME: fx.home },
        encoding: "utf8",
      });
      assert.strictEqual(sourced.status, 0, sourced.stderr);
      assert.strictEqual(sourced.stdout, `${evil}/bin:${prior}`);
    } finally {
      destroyFixture(fx);
    }
  });

  test("profile append is idempotent and never rewrites existing lines", () => {
    const fx = createFixture();
    try {
      layoutStandard(fx);
      const evil = `${fx.home}/we ird'$(reboot)` + "`tick`" + `/"q"`;
      writeFileSync(join(fx.home, ".zshrc"), "existing line\n");
      const res1 = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_HOME: evil });
      assert.strictEqual(res1.status, 0, res1.stderr);
      const res2 = runSh(fx, { PINAR_UNAME_S: "Linux", PINAR_HOME: evil });
      assert.strictEqual(res2.status, 0, res2.stderr);
      const zshrc = join(fx.home, ".zshrc");
      const content = readFileSync(zshrc, "utf8");
      assert.strictEqual(content.split("# pinar-path:").length - 1, 1, "still one marker line");
      assert.ok(
        content.startsWith("existing line\n"),
        "existing line preserved, not rewritten",
      );
      const sourced = spawnSync(bashPath, ["-c", `. ${JSON.stringify(zshrc)}; printf '%s' "$PATH"`], {
        env: { PATH: "/prior one", HOME: fx.home },
        encoding: "utf8",
      });
      assert.strictEqual(sourced.stdout, `${evil}/bin:/prior one`, "idempotent full PATH");
    } finally {
      destroyFixture(fx);
    }
  });
  });
}

describe("install.sh (source contract)", () => {
  const body = readFileSync(installSh, "utf8");
  test("implements the manifest-verified contract", () => {
    assert.match(body, /https:\/\/releases\.pinar\.dev\/tray/);
    assert.match(body, /PINAR_REF/);
    assert.match(body, /PINAR_RELEASES_URL/);
    assert.match(body, /https/);
    assert.match(body, /mktemp/);
    assert.match(body, /-fsSL/);
    assert.match(body, /sha256sum/);
    assert.match(body, /install-hooks/);
    assert.match(body, /PINAR_HOME/);
  });
  test("no retired /bin channel, no PINAR_BASE_URL use", () => {
    assert.doesNotMatch(body, /\$\{?PINAR_BASE_URL\}?/);
    assert.doesNotMatch(body, /pinar\.dev\/bin/);
  });
  test("manifest is parsed strictly (exact entries, order, spacing)", () => {
    assert.match(body, /macos-arm64-Pinar\.dmg/);
    assert.match(body, /pinar-linux-arm64/);
    assert.match(body, /pinar-linux-x64/);
    assert.match(body, /win-x64-Pinar-Setup\.zip/);
  });
  test("hash is checked before use", () => {
    const hashCheck = body.indexOf('[ "$actual_hash" = "$expected_hash" ]');
    const firstChmod = body.indexOf("chmod +x");
    assert.ok(hashCheck > -1, "hash comparison present");
    assert.ok(firstChmod > -1, "chmod present");
    assert.ok(hashCheck < firstChmod, "hash verified before chmod");
  });
  test("cleanup removes only the own tempdir", () => {
    assert.match(body, /rm -rf -- "\$workdir"/);
    assert.doesNotMatch(body, /rm -rf -- "\$HOME/);
  });
  test("downloads are bounded and silent", () => {
    assert.match(body, /--max-filesize/);
  });
  test("refuses to replace a non-file at the install path", () => {
    assert.match(body, /non-file/);
  });
});
