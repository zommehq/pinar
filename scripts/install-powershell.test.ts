// PIN-88 phase 2 — installer consumer contract tests for install.ps1.
//
// Runs install.ps1 through real pwsh with only Invoke-WebRequest and
// Start-Process mocked; Get-FileHash, Expand-Archive and the zip preflight
// run for real. The Windows fixture zip has the EXACT production layout
// (root-inspected central directory): Pinar-Setup.exe beside a .installer
// directory holding Pinar-Setup.metadata.json + Pinar-Setup.tar.zst.
//
// Malicious-archive cases are crafted through System.IO.Compression.ZipArchive
// and come in two classes: hostile entry NAMES (traversal, absolute,
// drive-relative, backslash, case-colliding duplicate) and hostile EXTERNAL
// ATTRIBUTES (Unix symlink 0xA1A40000, DOS reparse point 0x400, Unix special
// type 0xC1A40000). After writing, the bootstrap reopens the zip and records
// "name=XXXXXXXX" per entry — the names and attributes .NET actually
// persisted — so a refused or normalized case is an exact reported gap
// instead of a fake PASS. A positive case asserts the legitimate
// regular-file attrs (0x81A40000, negative as Int32) pass the preflight.
//
// Without pwsh the native cases are explicitly skipped (counts/reason
// printed). PINAR_REQUIRE_PWSH=1 turns the missing-pwsh state into a
// failure for the native Windows CI job.
//
// Shared fixture/manifest/bootstrap support lives in
// install-script-fixtures.ts; the install.sh cases live in
// install-scripts.test.ts. Native Windows proof stays on the Windows CI
// runner.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, test } from "node:test";
import {
  BASE,
  LATEST,
  PINNED,
  DMG,
  ARM,
  X64,
  ZIP,
  defaultArtifacts,
  manifestLines,
  manifestBuffer,
  layoutPsStandard,
  createPsFixture,
  destroyPsFixture,
  buildPsZip,
  buildPsArchiveZip,
  psLines,
  psLeftovers,
  type ArtifactName,
  type PsFixture,
  type RunResult,
} from "./install-script-fixtures.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const installPs1 = join(repoRoot, "install.ps1");

// The executed cases prove the Windows installer on Windows: .NET on Linux and
// macOS writes Unix external attributes into the fixture zips and handles
// newline-bearing env vars differently, so a pwsh on those hosts cannot build
// the hostile fixtures the cases assert on. They run only on win32.
const isWindows = process.platform === "win32";
const pwshInfo = isWindows ? spawnSync("pwsh", ["-NoProfile", "-Command", "$true"], { encoding: "utf8" }) : null;
const hasPwsh = pwshInfo?.status === 0;

const requirePwsh =
  (process.env.PINAR_REQUIRE_PWSH ?? "").trim() === "1" ||
  (process.env.PINAR_REQUIRE_PWSH ?? "").trim().toLowerCase() === "true";

// Executed install.ps1 native cases below
// (9 standard + 9 archive malicious cases + 1 positive attrs case
// + 3 extraction-root canonicalization / post-extract boundary cases).
const PS_EXEC_CASES = 21;

if (!hasPwsh) {
  if (requirePwsh) {
    test("install.ps1 native execution required but pwsh is missing", () => {
      throw new Error(
        `PINAR_REQUIRE_PWSH=${JSON.stringify(process.env.PINAR_REQUIRE_PWSH)} but this host is ${isWindows ? "missing pwsh" : `not Windows (${process.platform})`} — the ${PS_EXEC_CASES} executed install.ps1 cases cannot run here. This job must run on the native Windows runner.`,
      );
    });
  } else {
    test("install.ps1 native execution skipped (explicit)", () => {
      console.log(
        `SKIP: ${isWindows ? "pwsh is not installed on this host" : `not Windows (${process.platform})`} — ${PS_EXEC_CASES} executed install.ps1 cases skipped, no mocked-pass; static source assertions still run. Native Windows proof stays on the Windows CI runner; the CI job sets PINAR_REQUIRE_PWSH=1 to turn this into a failure.`,
      );
    });
  }
}

function psArtifacts(zipBytes: Buffer): Record<ArtifactName, Buffer> {
  return {
    [DMG]: Buffer.from("FAKEDMG-PS\n"),
    [ARM]: Buffer.from("LINUX-ARM-PS\n"),
    [X64]: Buffer.from("LINUX-X64-PS\n"),
    [ZIP]: zipBytes,
  };
}

function runPs(fx: PsFixture, extra: Record<string, string> = {}, script = installPs1): RunResult {
  const r = spawnSync("pwsh", ["-NoProfile", "-File", join(fx.root, "bootstrap", "run.ps1")], {
    encoding: "utf8",
    env: {
      ...process.env,
      PINAR_MOCK_LOG: fx.log,
      PINAR_MOCK_BASE: BASE,
      PINAR_MOCK_FILES: fx.files,
      PINAR_MOCK_TEMP: fx.psTmp,
      PINAR_SCRIPT: script,
      PINAR_RELEASES_URL: BASE,
      ...extra,
    },
  });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

test("PowerShell event reader accepts LF and CRLF without trimming event data", () => {
  const fx = createPsFixture();
  try {
    for (const eol of ["\n", "\r\n"]) {
      writeFileSync(fx.log, `fetch|${BASE}/latest/install-manifest.txt${eol}payload| spaced ${eol}${eol}`);
      assert.deepStrictEqual(psLines(fx), [`fetch|${BASE}/latest/install-manifest.txt`, "payload| spaced "]);
    }
    writeFileSync(fx.log, "payload|embedded\rcarriage\n");
    assert.deepStrictEqual(psLines(fx), ["payload|embedded\rcarriage"]);
  } finally {
    destroyPsFixture(fx);
  }
});

if (hasPwsh) {
  test("PowerShell bootstrap preserves real child script exits and terminating errors", () => {
    const fx = createPsFixture();
    try {
      const script = join(fx.root, "exit control.ps1");
      for (const code of [0, 7]) {
        writeFileSync(script, `Write-Output 'before-exit'\nexit ${code}\nWrite-Output 'after-exit'\n`);
        const res = runPs(fx, {}, script);
        assert.strictEqual(res.status, code, JSON.stringify(res));
        assert.match(res.stdout, /before-exit/);
        assert.doesNotMatch(res.stdout, /after-exit/);
      }
      writeFileSync(script, "throw 'bootstrap-control-error'\n");
      const res = runPs(fx, {}, script);
      assert.strictEqual(res.status, 1, JSON.stringify(res));
      assert.match(res.stderr, /bootstrap-control-error/);
      assert.deepStrictEqual(psLines(fx), [], "controls must not fetch or launch");
      assert.deepStrictEqual(psLeftovers(fx), []);
    } finally {
      destroyPsFixture(fx);
    }
  });
}

/** Bounded recursive search inside the fixture for a file by exact name. */
function findUnder(root: string, name: string): string[] {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === name) hits.push(p);
    }
  };
  if (existsSync(root)) walk(root);
  return hits;
}

/**
 * Fixture layout where the pinned artifact is a custom zip: builds the zip
 * first, then writes a manifest that hashes its ACTUAL bytes, so the hash
 * check passes and the pre-expansion archive validation is the gate under
 * test. Returns the marker text ("name=XXXXXXXX" lines with the names and
 * external attributes .NET actually persisted).
 */
function layoutPsCustomZip(fx: PsFixture, variant: string): string {
  const built = buildPsArchiveZip(fx, variant);
  const man = manifestBuffer(manifestLines(psArtifacts(readFileSync(join(fx.files, PINNED, ZIP)))));
  writeFileSync(join(fx.files, LATEST, "install-manifest.txt"), man);
  writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), man);
  return built;
}

// Malicious-archive variants. Name variants inject a hostile fourth entry;
// attribute variants keep a normal fourth name (evil-entry) and set a hostile
// ExternalAttributes — the name checks pass and the attribute check is the
// gate. The marker assertion below verifies the constructed entry carries
// exactly the intended name+attrs pair (a refused/normalized payload fails
// here with the exact persisted values: an exact reported gap, not a PASS).
const maliciousNames: Record<string, string> = {
  dotdot: "../evil.txt",
  absolute: "/abs/evil.txt",
  drive: "C:evil.txt",
  backslash: "sub\\evil.txt",
  "case-dup": "pinar-setup.exe",
  symlink: "evil-entry",
  reparse: "evil-entry",
  special: "evil-entry",
};
const maliciousAttrs: Record<string, string> = {
  symlink: "A1A40000", // Unix S_IFLNK mode 0120644
  reparse: "00000400", // DOS FILE_ATTRIBUTE_REPARSE_POINT
  special: "C1A40000", // Unix char-device type 0xC000
};

function maliciousCase(name: string, variant: string, expected: RegExp) {
  test(`malicious zip ${name} is rejected before extraction with no outside writes`, () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      const built = layoutPsCustomZip(fx, variant);
      const expectLine = `${maliciousNames[variant]}=${maliciousAttrs[variant] ?? "00000000"}`;
      assert.ok(
        built.split(/\r?\n/).includes(expectLine),
        `the hostile entry was not persisted as intended — exact gap, .NET wrote: ${built.trim()}`,
      );
      const res = runPs(fx, { PINAR_REF: PINNED });
      assert.notStrictEqual(res.status, 0, `should reject the archive: ${res.stderr}`);
      assert.match(res.stderr, expected);
      assert.ok(!psLines(fx).some((l) => l.startsWith("launch|")), "no launch");
      assert.ok(!psLines(fx).some((l) => l.startsWith("cwd-files|")), "no extraction");
      const probeNames = ["evil.txt", "evil-entry"];
      if (variant === "case-dup") probeNames.push("pinar-setup.exe");
      for (const probe of probeNames) {
        assert.strictEqual(findUnder(fx.root, probe).length, 0, `nothing written named ${probe}`);
      }
      assert.strictEqual(psLeftovers(fx).length, 0, "own tempdir cleaned");
    } finally {
      destroyPsFixture(fx);
    }
  });
}

if (hasPwsh) {
  describe("install.ps1 (real pwsh execution)", () => {
  test("x64: verifies sha256, validates the archive, extracts into own tempdir, launches setup from the archive root", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      layoutPsStandard(fx);
      const res = runPs(fx, { PINAR_REF: PINNED });
      assert.strictEqual(res.status, 0, `stderr: ${res.stderr}\nstdout: ${res.stdout}`);
      const lines = psLines(fx);
      const manFetch = lines.find((l) => l === `fetch|${BASE}/v1.2.3/install-manifest.txt`);
      assert.ok(manFetch, `manifest fetched once: ${lines.join("\n")}`);
      assert.strictEqual(lines.filter((l) => l.endsWith("install-manifest.txt")).length, 1);
      const zipFetch = lines.find((l) => l === `fetch|${BASE}/v1.2.3/win-x64-Pinar-Setup.zip`);
      assert.ok(zipFetch, `zip fetched from the versioned prefix: ${lines.join("\n")}`);
      const launch = lines.find((l) => l.startsWith("launch|"));
      assert.ok(launch, `setup launched: ${lines.join("\n")}`);
      const norm = (s: string) => s.replace(/\\/g, "/");
      assert.ok(
        /^pinar-install-[0-9a-f]{32}\/extract$/.test(norm(relative(fx.psTmp, launch.split("|")[2]))),
        `working dir is the extraction dir (archive root): ${launch}`,
      );
      // The archive root holds the setup exe BESIDE the .installer directory
      // (exact production layout), and the payload directory holds both files.
      const cwdFiles = lines.find((l) => l.startsWith("cwd-files|"))!.slice("cwd-files|".length).split(";");
      assert.ok(cwdFiles.includes("Pinar-Setup.exe"), `setup exe in the archive root: ${cwdFiles.join(";")}`);
      assert.ok(cwdFiles.includes(".installer"), `.installer directory beside the exe: ${cwdFiles.join(";")}`);
      const payloadFiles = lines.find((l) => l.startsWith("payload-files|"))!.slice("payload-files|".length).split(";");
      assert.ok(payloadFiles.includes("Pinar-Setup.metadata.json"), `payload: ${payloadFiles.join(";")}`);
      assert.ok(payloadFiles.includes("Pinar-Setup.tar.zst"), `payload: ${payloadFiles.join(";")}`);
      assert.strictEqual(psLeftovers(fx).length, 0, "own tempdir cleaned up");
      assert.match(res.stdout + res.stderr, /Pinar installed/);
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("latest: reads latest manifest once, fetches the artifact from the manifest version", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      layoutPsStandard(fx);
      const res = runPs(fx);
      assert.strictEqual(res.status, 0, res.stderr);
      const lines = psLines(fx);
      assert.ok(lines.includes(`fetch|${BASE}/latest/install-manifest.txt`));
      assert.ok(lines.includes(`fetch|${BASE}/v1.2.3/win-x64-Pinar-Setup.zip`));
      assert.ok(!lines.some((l) => l.includes(`/${LATEST}/win-x64`)), "no mutable re-fetch");
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("hash mismatch fails before extraction and launch", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      const zipBytes = buildPsZip(fx);
      const arts = psArtifacts(zipBytes);
      const lines = manifestLines(arts);
      lines[4] = `${"0".repeat(64)}  win-x64-Pinar-Setup.zip`;
      writeFileSync(join(fx.files, PINNED, ZIP), zipBytes);
      writeFileSync(join(fx.files, LATEST, "install-manifest.txt"), manifestBuffer(lines));
      writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), manifestBuffer(lines));
      const res = runPs(fx, { PINAR_REF: PINNED });
      assert.notStrictEqual(res.status, 0);
      const l = psLines(fx);
      assert.ok(!l.some((x) => x.startsWith("launch|")), "no launch on mismatch");
      assert.ok(!l.some((x) => x.startsWith("cwd-files|")));
      assert.match(res.stderr, /sha256 mismatch/);
      assert.strictEqual(psLeftovers(fx).length, 0);
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("CRLF manifest is rejected before the artifact download", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      const zipBytes = buildPsZip(fx);
      const bad = Buffer.from(manifestLines(psArtifacts(zipBytes)).join("\r\n") + "\r\n", "utf8");
      writeFileSync(join(fx.files, PINNED, ZIP), zipBytes);
      writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), bad);
      writeFileSync(join(fx.files, LATEST, "install-manifest.txt"), bad);
      const res = runPs(fx, { PINAR_REF: PINNED });
      assert.notStrictEqual(res.status, 0);
      const l = psLines(fx);
      assert.ok(!l.some((x) => x.includes("win-x64-Pinar-Setup.zip")), "no artifact fetch");
      assert.match(res.stderr, /CR/);
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("unknown entry name, wrong-case basename and out-of-order entries are rejected", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      const zipBytes = buildPsZip(fx);
      writeFileSync(join(fx.files, PINNED, ZIP), zipBytes);
      const good = manifestLines(psArtifacts(zipBytes));
      const unknown = [good[0], good[1], good[2], good[3], `${"d".repeat(64)}  evil.zip`].join("\n") + "\n";
      const outOfOrder = [good[0], good[4], good[2], good[3], good[1]].join("\n") + "\n";
      writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), unknown);
      let res = runPs(fx, { PINAR_REF: PINNED });
      assert.notStrictEqual(res.status, 0);
      assert.ok(!psLines(fx).some((x) => x.includes("win-x64-Pinar-Setup.zip")));
      writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), outOfOrder);
      res = runPs(fx, { PINAR_REF: PINNED });
      assert.notStrictEqual(res.status, 0);
      assert.ok(!psLines(fx).some((x) => x.startsWith("launch|")));
      const wrongCase = [...good];
      wrongCase[4] = wrongCase[4].replace("win-x64-Pinar-Setup.zip", "WIN-x64-Pinar-Setup.zip");
      writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), manifestBuffer(wrongCase));
      res = runPs(fx, { PINAR_REF: PINNED });
      assert.notStrictEqual(res.status, 0, JSON.stringify(res));
      assert.match(res.stderr, /must name 'win-x64-Pinar-Setup.zip'/);
      assert.ok(!psLines(fx).some((x) => x.includes("win-x64-Pinar-Setup.zip")), "no artifact fetch");
      assert.ok(!psLines(fx).some((x) => x.startsWith("launch|")), "no launch");
      assert.strictEqual(psLeftovers(fx).length, 0, "own tempdir cleaned");
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("pinned ref that does not match the manifest version fails before the artifact", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      layoutPsStandard(fx);
      mkdirSync(join(fx.files, "v9.9.9"), { recursive: true });
      writeFileSync(
        join(fx.files, "v9.9.9", "install-manifest.txt"),
        manifestBuffer(manifestLines(defaultArtifacts())),
      );
      const res = runPs(fx, { PINAR_REF: "v9.9.9" });
      assert.notStrictEqual(res.status, 0);
      assert.match(res.stderr, /does not match PINAR_REF/);
      assert.ok(!psLines(fx).some((x) => x.includes("win-x64-Pinar-Setup.zip")));
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("rejects bad refs, non-x64, and non-HTTPS base before any download", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      layoutPsStandard(fx);
      for (const ref of [
        "1.2.3", "v1.2", "v1.2.3-rc.1", "V1.2.3", "LATEST", "Latest",
        "v1.2.3\n", "v1.2.3\r\n", "\nv1.2.3", "junkv1.2.3", "v1.2.3junk",
        " v1.2.3", "v1.2.3 ", "latest\n", "latest\r\n", "latestjunk",
      ]) {
        const res = runPs(fx, { PINAR_REF: ref });
        assert.notStrictEqual(res.status, 0, `ref ${JSON.stringify(ref)}: ${JSON.stringify(res)}`);
        assert.match(res.stderr, /PINAR_REF must be/);
      }
      assert.strictEqual(psLines(fx).length, 0, "nothing downloaded for bad refs");
      const resArch = runPs(fx, { PINAR_MOCK_ARCH: "x86" });
      assert.notStrictEqual(resArch.status, 0);
      assert.match(resArch.stderr, /x64/);
      assert.strictEqual(psLines(fx).length, 0, "nothing downloaded for x86");
      const resHttp = runPs(fx, { PINAR_RELEASES_URL: "http://test.local/tray" });
      assert.notStrictEqual(resHttp.status, 0);
      assert.match(resHttp.stderr, /HTTPS/);
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("nonzero setup exit code fails the install and still cleans up", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      layoutPsStandard(fx);
      const res = runPs(fx, { PINAR_REF: PINNED, PINAR_MOCK_EXITCODE: "1" });
      assert.notStrictEqual(res.status, 0);
      assert.ok(psLines(fx).some((l) => l.startsWith("launch|")));
      assert.match(res.stderr, /exited with code 1/);
      assert.strictEqual(psLeftovers(fx).length, 0, "tempdir cleaned up after failure");
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("missing Pinar-Setup.exe or missing .installer payload fails closed at the preflight", () => {
    if (!hasPwsh) return;
    for (const variant of ["no-exe", "no-payload"]) {
      const fx = createPsFixture();
      try {
        layoutPsStandard(fx, variant);
        const res = runPs(fx, { PINAR_REF: PINNED });
        assert.notStrictEqual(res.status, 0, `${variant}: ${res.stderr}`);
        assert.match(res.stderr, /missing the required entry/);
        const l = psLines(fx);
        assert.ok(!l.some((x) => x.startsWith("launch|")), `${variant}: no launch`);
        assert.ok(!l.some((x) => x.startsWith("cwd-files|")), `${variant}: no extraction`);
        assert.strictEqual(psLeftovers(fx).length, 0, `${variant}: tempdir cleaned`);
      } finally {
        destroyPsFixture(fx);
      }
    }
  });

  // ---- malicious archive fixtures (preflight gate) ------------------------

  maliciousCase("zip-slip traversal entry", "dotdot", /escapes the archive root/);
  maliciousCase("absolute path entry", "absolute", /is absolute/);
  maliciousCase("drive-relative entry", "drive", /drive-relative/);
  maliciousCase("backslash entry name", "backslash", /backslashes/);
  maliciousCase("case-colliding duplicate entry", "case-dup", /duplicate or case-colliding/);
  maliciousCase("Unix symlink external attributes", "symlink", /disallowed Unix file type/);
  maliciousCase("DOS reparse point external attributes", "reparse", /DOS reparse point/);
  maliciousCase("Unix special (non-regular) file type", "special", /disallowed Unix file type/);

  test("Unix regular-file external attributes (0x81A40000) pass the preflight", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      const built = layoutPsCustomZip(fx, "unix-regular");
      for (const n of [
        "Pinar-Setup.exe",
        ".installer/Pinar-Setup.metadata.json",
        ".installer/Pinar-Setup.tar.zst",
      ]) {
        assert.ok(
          built.split(/\r?\n/).includes(`${n}=81A40000`),
          `regular attrs not persisted for ${n} — exact gap, .NET wrote: ${built.trim()}`,
        );
      }
      const res = runPs(fx, { PINAR_REF: PINNED });
      assert.strictEqual(res.status, 0, `legit Unix regular-file attrs must pass: ${res.stderr}`);
      assert.ok(psLines(fx).some((l) => l.startsWith("launch|")), "setup launched");
      assert.strictEqual(psLeftovers(fx).length, 0);
    } finally {
      destroyPsFixture(fx);
    }
  });

  // ---- extraction-root canonicalization (post-extract containment) --------

  test("TEMP with forward slashes, a dot segment and spaces still extracts and launches (root canonicalized)", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      layoutPsStandard(fx);
      // The raw Join-Path root keeps "/", "./" and a trailing separator; the
      // provider's FullName of every extracted item is normalized. The old
      // raw-string prefix check rejected the archive's own .installer here.
      const rawTemp = `${fx.psTmp.split(sep).join("/")}/./`;
      const res = runPs(fx, { PINAR_REF: PINNED, PINAR_MOCK_TEMP: rawTemp });
      assert.strictEqual(res.status, 0, `rawTemp=${JSON.stringify(rawTemp)} ${JSON.stringify(res)}`);
      assert.doesNotMatch(res.stderr, /escapes the extraction directory/);
      const l = psLines(fx);
      const launch = l.find((x) => x.startsWith("launch|"));
      assert.ok(launch, `setup launched: ${JSON.stringify(l)}`);
      assert.ok(l.includes("payload-files|Pinar-Setup.metadata.json;Pinar-Setup.tar.zst"), JSON.stringify(l));
      assert.strictEqual(psLeftovers(fx).length, 0, "own tempdir cleaned");
    } finally {
      destroyPsFixture(fx);
    }
  });

  // Consumer boundary: the real install.ps1 run, with Expand-Archive wrapped
  // so the REAL Expand-Archive runs and then (plant=1) a directory link to an
  // outside folder appears inside the extraction dir. plant=0 is the control
  // through the very same wrapper. A junction on Windows (no privilege
  // needed), a symlink elsewhere.
  function runWithPlantedLink(fx: PsFixture, plant: boolean) {
    const outside = join(fx.root, "outside dir");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "keep.txt"), "keep");
    const wrapper = join(fx.root, "plant wrapper.ps1");
    writeFileSync(
      wrapper,
      [
        "function Expand-Archive {",
        "  param([string]$LiteralPath, [string]$DestinationPath, [switch]$Force)",
        "  Microsoft.PowerShell.Archive\\Expand-Archive -LiteralPath $LiteralPath -DestinationPath $DestinationPath -Force:$Force",
        "  if ($env:PINAR_TEST_PLANT -eq '1') {",
        "    $type = if ($IsWindows -or $env:OS -eq 'Windows_NT') { 'Junction' } else { 'SymbolicLink' }",
        "    New-Item -ItemType $type -Path (Join-Path $DestinationPath 'planted') -Value $env:PINAR_TEST_OUTSIDE | Out-Null",
        "  }",
        "}",
        "& $env:PINAR_TEST_REAL_SCRIPT",
        "exit $LASTEXITCODE",
      ].join("\n"),
    );
    const res = runPs(
      fx,
      {
        PINAR_REF: PINNED,
        PINAR_TEST_PLANT: plant ? "1" : "0",
        PINAR_TEST_OUTSIDE: outside,
        PINAR_TEST_REAL_SCRIPT: installPs1,
      },
      wrapper,
    );
    return { res, outside };
  }

  test("post-extract directory link is rejected by the real installer before launch (control: same wrapper, no link)", () => {
    if (!hasPwsh) return;
    const control = createPsFixture();
    try {
      layoutPsStandard(control);
      const { res } = runWithPlantedLink(control, false);
      assert.strictEqual(res.status, 0, `control must pass through the wrapper: ${JSON.stringify(res)}`);
      assert.ok(psLines(control).some((l) => l.startsWith("launch|")), "control launched");
      assert.strictEqual(psLeftovers(control).length, 0);
    } finally {
      destroyPsFixture(control);
    }
    const fx = createPsFixture();
    try {
      layoutPsStandard(fx);
      const { res, outside } = runWithPlantedLink(fx, true);
      assert.notStrictEqual(res.status, 0, `planted link must be rejected: ${JSON.stringify(res)}`);
      assert.match(res.stderr, /install archive contains a link: .*planted/);
      assert.ok(!psLines(fx).some((l) => l.startsWith("launch|")), "no launch");
      assert.strictEqual(psLeftovers(fx).length, 0, "own tempdir cleaned");
      assert.deepStrictEqual(readdirSync(outside), ["keep.txt"], "cleanup did not follow the link outside");
      assert.strictEqual(readFileSync(join(outside, "keep.txt"), "utf8"), "keep");
    } finally {
      destroyPsFixture(fx);
    }
  });

  test("containment helper from install.ps1 rejects sibling-prefix and traversal paths, accepts children", () => {
    if (!hasPwsh) return;
    const fx = createPsFixture();
    try {
      const root = join(fx.root, "ps tmp area", "pinar-install-x", "extract");
      const fwd = (p: string) => p.split(sep).join("/");
      const cases: Array<[string, string, boolean]> = [
        [root, join(root, ".installer"), true],
        [root, join(root, ".installer", "Pinar-Setup.tar.zst"), true],
        [`${root}${sep}`, join(root, "Pinar-Setup.exe"), true],
        [fwd(root), join(root, ".installer"), true],
        [root, `${fwd(root)}/./.installer`, true],
        [root.toUpperCase(), join(root, "Pinar-Setup.exe"), true],
        [root, `${root}-evil${sep}Pinar-Setup.exe`, false],
        [root, `${root}evil`, false],
        [root, join(root, "..", "extract-evil", "a"), false],
        [root, `${root}${sep}..${sep}outside.txt`, false],
        [root, root, false],
        [root, dirname(root), false],
      ];
      const casesFile = join(fx.root, "contain cases.json");
      writeFileSync(casesFile, JSON.stringify(cases.map(([r, p]) => ({ r, p }))));
      const script = join(fx.root, "contain probe.ps1");
      writeFileSync(
        script,
        [
          '$ErrorActionPreference = "Stop"',
          "$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:PINAR_SCRIPT, [ref]$null, [ref]$null)",
          "$fn = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-PinarContained' }, $false)",
          "if (@($fn).Count -ne 1) { throw 'Test-PinarContained not found exactly once' }",
          ". ([scriptblock]::Create(@($fn)[0].Extent.Text))",
          "$cases = Get-Content -Raw -LiteralPath $env:PINAR_CASES | ConvertFrom-Json",
          "foreach ($c in $cases) { Write-Output ([string](Test-PinarContained $c.r $c.p)) }",
        ].join("\n"),
      );
      const r = spawnSync("pwsh", ["-NoProfile", "-File", script], {
        encoding: "utf8",
        env: { ...process.env, PINAR_SCRIPT: installPs1, PINAR_CASES: casesFile },
      });
      assert.strictEqual(r.status, 0, JSON.stringify(r));
      const got = r.stdout.split(/\r?\n/).filter(Boolean);
      assert.deepStrictEqual(
        got,
        cases.map(([, , want]) => (want ? "True" : "False")),
        `cases=${JSON.stringify(cases)}`,
      );
    } finally {
      destroyPsFixture(fx);
    }
  });
  });
}

describe("install.ps1 (source contract)", () => {
  const body = readFileSync(installPs1, "utf8");
  test("implements the manifest-verified installer contract", () => {
    assert.match(body, /install-manifest\.txt/);
    assert.match(body, /Get-FileHash/);
    assert.match(body, /win-x64-Pinar-Setup\.zip/);
    assert.match(body, /Expand-Archive/);
    assert.match(body, /Start-Process[^\n]*-Wait/);
    assert.match(body, /PROCESSOR_ARCHITECTURE/);
    assert.match(body, /https:\/\/releases\.pinar\.dev\/tray/);
    assert.match(body, /NewGuid/);
  });
  test("validates the archive before extraction and requires the production layout", () => {
    assert.match(body, /ZipArchive/);
    assert.match(body, /Pinar-Setup\.metadata\.json/);
    assert.match(body, /Pinar-Setup\.tar\.zst/);
    assert.match(body, /MaxZipBytes/);
    assert.match(body, /MaxEntries/);
  });
  test("validates entry external attributes before extraction (no permissive fallback)", () => {
    assert.match(body, /GetProperty\("ExternalAttributes"\)/, "must fail safely when the runtime lacks the property");
    assert.match(body, /ExternalAttributes -shr 16/, "must read the Unix type bits from the upper 16");
    assert.match(body, /0x400/, "must reject the DOS reparse point attribute (0x400)");
    assert.match(body, /\$unixType -ne 0x8 -and \$unixType -ne 0x4/, "must allow only regular/directory Unix types");
    assert.match(body, /EndsWith\("\/"\)/, "must reject directory entries (the production archive has none)");
  });
  test("no home helper .cmd, no PATH mutation, no retired /bin channel", () => {
    assert.doesNotMatch(body, /pinar\.cmd/);
    assert.doesNotMatch(body, /SetEnvironmentVariable/);
    assert.doesNotMatch(body, /pinar-windows-x64\.exe/);
    assert.doesNotMatch(body, /\/bin\//);
    assert.doesNotMatch(body, /env:PINAR_BASE_URL/);
    assert.doesNotMatch(body, /env:PINAR_HOME/);
  });
});
