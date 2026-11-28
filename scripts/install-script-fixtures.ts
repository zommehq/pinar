// PIN-88 phase 2 — shared installer test fixtures, manifest support, and
// bootstrap templates.
//
// No test cases live here. The install.sh cases are in
// install-scripts.test.ts (Unix) and the install.ps1 cases are in
// install-powershell.test.ts (PowerShell). Both import this module for the
// shared fixture lifecycles, the artifact/manifest helpers (real sha256 over
// fixture bytes), and the mocked-tool / bootstrap templates they execute.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE = "https://test.local/tray";
export const LATEST = "latest";
export const PINNED = "v1.2.3";

export type ArtifactName =
  | "macos-arm64-Pinar.dmg"
  | "pinar-linux-arm64"
  | "pinar-linux-x64"
  | "win-x64-Pinar-Setup.zip";

export const DMG: ArtifactName = "macos-arm64-Pinar.dmg";
export const ARM: ArtifactName = "pinar-linux-arm64";
export const X64: ArtifactName = "pinar-linux-x64";
export const ZIP: ArtifactName = "win-x64-Pinar-Setup.zip";
export const ENTRY_ORDER: ArtifactName[] = [DMG, ARM, X64, ZIP];

export function sha256hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

// ---------------------------------------------------------------------------
// install.sh — mocked tool templates and fixture

const hashToolMjs = `
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const args = process.argv.slice(2).filter((a) => a !== "-a" && a !== "256");
if (args.length < 1) process.exit(1);
const h = createHash("sha256").update(readFileSync(args[0])).digest("hex");
process.stdout.write(h + "  " + args[0] + "\\n");
`;

const sha256sumMock = `#!/bin/sh
d="$0"
d="\${d%/*}"
[ -d "$d" ] || d="."
exec node "$d/hash-tool.mjs" "$@"
`;

const curlMock = `#!/bin/sh
url=""; out=""
while [ $# -gt 0 ]; do
  case "$1" in
    -fsSL) shift ;;
    --max-filesize) shift 2 ;;
    -o) out="$2"; shift 2 ;;
    -*) shift ;;
    *) if [ -z "$url" ]; then url="$1"; fi; shift ;;
  esac
done
[ -n "$url" ] || exit 2
[ -n "$out" ] || exit 2
printf 'curl|%s|%s\\n' "$url" "$out" >> "$PINAR_MOCK_LOG"
case "$url" in
  "$PINAR_MOCK_BASE"/*) ;;
  *) echo "mock curl: unexpected URL $url" >&2; exit 22 ;;
esac
rel="\${url#"$PINAR_MOCK_BASE"/}"
src="$PINAR_MOCK_FILES/$rel"
if [ ! -f "$src" ]; then
  echo "mock curl: 404 $url" >&2
  exit 22
fi
cp "$src" "$out" || exit 1
`;

const wgetMock = `#!/bin/sh
url=""; out=""
while [ $# -gt 0 ]; do
  case "$1" in
    -q) shift ;;
    -O) out="$2"; shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
[ -n "$url" ] || exit 2
[ -n "$out" ] || exit 2
printf 'wget|%s|%s\\n' "$url" "$out" >> "$PINAR_MOCK_LOG"
case "$url" in
  "$PINAR_MOCK_BASE"/*) ;;
  *) echo "mock wget: unexpected URL $url" >&2; exit 22 ;;
esac
rel="\${url#"$PINAR_MOCK_BASE"/}"
src="$PINAR_MOCK_FILES/$rel"
if [ ! -f "$src" ]; then
  echo "mock wget: 404 $url" >&2
  exit 22
fi
cp "$src" "$out" || exit 1
`;

const unameMock = `#!/bin/sh
case "$1" in
  -s) echo "\${PINAR_UNAME_S:-Linux}" ;;
  -m) echo "\${PINAR_UNAME_M:-x86_64}" ;;
  *) exit 1 ;;
esac
`;

// Mock `open` records the path it was asked to open. PINAR_MOCK_OPEN_FAIL=1
// makes it exit nonzero (open failure case). It returns immediately: the
// real `open` is asynchronous (it does not wait for the mount).
const openMock = `#!/bin/sh
printf 'open|%s\\n' "$1" >> "$PINAR_MOCK_LOG"
if [ "\${PINAR_MOCK_OPEN_FAIL:-0}" = "1" ]; then
  exit 1
fi
exit 0
`;

export function writeMock(name: string, body: string, dir: string) {
  const p = join(dir, name);
  writeFileSync(p, body);
  chmodSync(p, 0o755);
}

export interface Fixture {
  root: string;
  mocks: string;
  home: string;
  tmp: string;
  files: string;
  log: string;
}

export function createFixture(withCurl = true, withSha256sum = true): Fixture {
  // Resolve the actual executable before replacing HOME and PATH: version-manager
  // shims may depend on the caller's HOME or on tools absent from restrictedPath.
  const node = spawnSync("node", ["-p", "process.execPath"], { encoding: "utf8" });
  assert.strictEqual(node.status, 0, `cannot resolve Node executable: ${node.stderr}`);
  const nodePath = node.stdout.trim();
  assert.ok(nodePath && existsSync(nodePath), "resolved Node executable must exist");
  const root = mkdtempSync(join(tmpdir(), "pinar-installers-"));
  const mocks = join(root, "mocks");
  const home = join(root, "home");
  const tmp = join(root, "tmp area");
  const files = join(root, "files");
  const log = join(root, "mock.log");
  mkdirSync(mocks, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  mkdirSync(join(files, LATEST), { recursive: true });
  mkdirSync(join(files, PINNED), { recursive: true });
  writeFileSync(log, "");
  symlinkSync(nodePath, join(mocks, "node"));
  writeMock("hash-tool.mjs", hashToolMjs, mocks);
  if (withCurl) writeMock("curl", curlMock, mocks);
  writeMock("wget", wgetMock, mocks);
  writeMock("uname", unameMock, mocks);
  writeMock("open", openMock, mocks);
  if (withSha256sum) writeMock("sha256sum", sha256sumMock, mocks);
  writeMock("shasum", sha256sumMock, mocks);
  return { root, mocks, home, tmp, files, log };
}

export function destroyFixture(fx: Fixture) {
  rmSync(fx.root, { recursive: true, force: true });
}

// Artifact fixture bytes. The linux "binaries" are shell scripts acting as
// the hook helper: they record their argv, proving what was executed.
export function defaultArtifacts(): Record<ArtifactName, Buffer> {
  return {
    [DMG]: Buffer.from("FAKEDMG-BYTES\n"),
    [ARM]: Buffer.from('#!/bin/sh\nprintf \'helper|arm64|%s\\n\' "$*" >> "$PINAR_HELPER_LOG"\n'),
    [X64]: Buffer.from('#!/bin/sh\nprintf \'helper|x64|%s\\n\' "$*" >> "$PINAR_HELPER_LOG"\n'),
    [ZIP]: Buffer.from("MOCKZIP-BYTES\n"),
  };
}

export function manifestLines(artifacts: Record<ArtifactName, Buffer>, version = PINNED): string[] {
  return [
    `version ${version}`,
    ...ENTRY_ORDER.map((name) => `${sha256hex(artifacts[name])}  ${name}`),
  ];
}

export function manifestBuffer(lines: string[], eol = "\n", trailingNewline = true): Buffer {
  return Buffer.from(lines.join(eol) + (trailingNewline ? eol : ""), "utf8");
}

/**
 * Lay out a standard fixture: artifacts only under files/<PINNED>/ (the
 * immutable versioned prefix); the manifest under files/latest/ and
 * files/<PINNED>/. files/latest/ intentionally has no artifacts, so a script
 * that fetched an artifact from latest/ would 404.
 */
export function layoutStandard(fx: Fixture, artifacts?: Record<ArtifactName, Buffer>, manifest?: Buffer) {
  const arts = artifacts ?? defaultArtifacts();
  for (const name of ENTRY_ORDER) {
    writeFileSync(join(fx.files, PINNED, name), arts[name]);
  }
  const man = manifest ?? manifestBuffer(manifestLines(arts));
  writeFileSync(join(fx.files, LATEST, "install-manifest.txt"), man);
  writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), man);
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export function logLines(fx: Fixture): string[] {
  try {
    return readFileSync(fx.log, "utf8").split("\n").filter((l) => l.length > 0);
  } catch {
    return [];
  }
}

export function leftoverTempdirs(fx: Fixture): string[] {
  return readdirSync(fx.tmp).filter((n) => n.startsWith("pinar-install"));
}

/**
 * A PATH where the real curl/sha256sum/shasum/uname/open cannot interfere:
 * the mocks dir first, then a rebin dir of symlinks to the real tools the
 * script still needs (resolved via `which` at test time). Returns null when a
 * required tool cannot be resolved (environment gap, reported by the caller).
 */
export function restrictedPath(fx: Fixture): string | null {
  const rebin = join(fx.root, "rebin");
  mkdirSync(rebin, { recursive: true });
  const required = ["sh", "mktemp", "cp", "mv", "rm", "mkdir", "chmod", "grep", "tr", "wc", "node"];
  for (const name of required) {
    const w = spawnSync("which", [name], { encoding: "utf8" });
    const p = (w.stdout ?? "").trim().split("\n")[0];
    if (w.status !== 0 || !p || !existsSync(p)) return null;
    try {
      symlinkSync(p, join(rebin, name));
    } catch {
      return null;
    }
  }
  return `${fx.mocks}:${rebin}`;
}

export function failCase(fx: Fixture, res: RunResult, expected: string) {
  assert.notStrictEqual(res.status, 0, `expected failure, stderr: ${res.stderr}`);
  assert.match(res.stderr, /pinar:/, `stderr should carry a pinar: reason: ${res.stderr}`);
  assert.ok(res.stderr.includes(expected), `stderr missing ${expected}: ${res.stderr}`);
}

// ---------------------------------------------------------------------------
// install.ps1 — bootstrap templates and fixture

// Builds archive fixtures by writing central-directory entries directly with
// System.IO.Compression.ZipArchive: arbitrary entry NAMES are not available
// through Compress-Archive, and arbitrary EXTERNAL ATTRIBUTES (symlink /
// reparse / special Unix types) require CreateEntry + the public
// ZipArchiveEntry.ExternalAttributes property. After writing, it reopens the
// zip and records "name=XXXXXXX8" per entry — the attributes .NET actually
// persisted — so a refused or normalized case is an exact reported gap,
// never a fake PASS. Variants: name-based (dotdot, absolute, drive,
// backslash, case-dup), attribute-based (symlink, reparse, special), and the
// positive unix-regular (production layout with 0x81A40000 regular-file
// attrs, which must pass).
const zipArchiveBootstrap = `
$ErrorActionPreference = "Stop"
$out = $env:PINAR_MOCK_ZIP_OUT
$variant = $env:PINAR_MOCK_ZIP_VARIANT
$prod = @("Pinar-Setup.exe", ".installer/Pinar-Setup.metadata.json", ".installer/Pinar-Setup.tar.zst")
if ($null -eq [System.IO.Compression.ZipFile]) {
  try { Add-Type -AssemblyName "System.IO.Compression.FileSystem" | Out-Null } catch { }
}
$fs = [System.IO.File]::Create($out)
$za = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  $names = @()
  switch ($variant) {
    "full" { $names = @($prod) }
    # Keep three entries so missing-layout cases reach the required-name gate.
    "no-exe" { $names = @("unrelated.txt", $prod[1], $prod[2]) }
    "no-payload" { $names = @($prod[0], "unrelated-one.txt", "unrelated-two.txt") }
    "dotdot"     { $names = @($prod + "../evil.txt") }
    "absolute"   { $names = @($prod + "/abs/evil.txt") }
    "drive"      { $names = @($prod + "C:evil.txt") }
    "backslash"  { $names = @($prod + "sub\\evil.txt") }
    "case-dup"   { $names = @($prod + "pinar-setup.exe") }
    "symlink"    { $names = @($prod + "evil-entry") }
    "reparse"    { $names = @($prod + "evil-entry") }
    "special"    { $names = @($prod + "evil-entry") }
    "unix-regular" { $names = @($prod) }
  }
  $attrs = @{}
  if ($variant -eq "symlink") { $attrs["evil-entry"] = [Convert]::ToInt32("A1A40000", 16) }
  if ($variant -eq "reparse") { $attrs["evil-entry"] = [Convert]::ToInt32("400", 16) }
  if ($variant -eq "special") { $attrs["evil-entry"] = [Convert]::ToInt32("C1A40000", 16) }
  if ($variant -eq "unix-regular") { foreach ($n in $prod) { $attrs[$n] = [Convert]::ToInt32("81A40000", 16) } }
  foreach ($n in $names) {
    $e = $za.CreateEntry($n)
    if ($attrs.ContainsKey($n)) { $e.ExternalAttributes = $attrs[$n] }
    $s = $e.Open()
    $b = [System.Text.Encoding]::UTF8.GetBytes("payload: $n")
    $s.Write($b, 0, $b.Length)
    $s.Dispose()
  }
} finally {
  $za.Dispose()
  $fs.Dispose()
}
$check = [System.IO.Compression.ZipFile]::OpenRead($out)
try {
  $lines = @($check.Entries | ForEach-Object { "{0}={1:X8}" -f $_.FullName, ($_.ExternalAttributes -band 0xFFFFFFFF) })
} finally {
  $check.Dispose()
}
Set-Content -LiteralPath $env:PINAR_MOCK_BUILT -Value ($lines -join "\`n")
`;

const psRunBootstrap = `
$ErrorActionPreference = "Stop"
function Mock-Log([string]$s) { Add-Content -LiteralPath $env:PINAR_MOCK_LOG -Value $s }

function Invoke-WebRequest {
  param([string]$Uri, [string]$OutFile = "", [switch]$UseBasicParsing)
  Mock-Log "fetch|$Uri"
  $parts = $Uri.Substring($env:PINAR_MOCK_BASE.Length + 1) -split '/'
  $src = $env:PINAR_MOCK_FILES
  foreach ($p in $parts) { $src = Join-Path $src $p }
  if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { throw "404: $Uri" }
  Copy-Item -LiteralPath $src -Destination $OutFile -Force
}

function Start-Process {
  param([string]$FilePath, [string]$WorkingDirectory = "", [switch]$Wait, [switch]$PassThru)
  Mock-Log "launch|$FilePath|$WorkingDirectory"
  Mock-Log "cwd-files|$((Get-ChildItem -LiteralPath $WorkingDirectory -Name -Force) -join ';')"
  try {
    Mock-Log "payload-files|$((Get-ChildItem -LiteralPath (Join-Path $WorkingDirectory '.installer') -Name -Force) -join ';')"
  } catch {
    Mock-Log "payload-files|missing"
  }
  $code = 0
  if ($env:PINAR_MOCK_EXITCODE) { $code = [int]$env:PINAR_MOCK_EXITCODE }
  [pscustomobject]@{ ExitCode = $code }
}

$env:PROCESSOR_ARCHITECTURE = if ($env:PINAR_MOCK_ARCH) { $env:PINAR_MOCK_ARCH } else { "AMD64" }
$env:TEMP = $env:PINAR_MOCK_TEMP
$global:LASTEXITCODE = 0
& $env:PINAR_SCRIPT
exit $LASTEXITCODE
`;

export interface PsFixture {
  root: string;
  files: string;
  log: string;
  psTmp: string;
}

export function createPsFixture(): PsFixture {
  const root = mkdtempSync(join(tmpdir(), "pinar-ps-"));
  const files = join(root, "files");
  const log = join(root, "mock.log");
  const psTmp = join(root, "ps tmp area");
  mkdirSync(join(files, LATEST), { recursive: true });
  mkdirSync(join(files, PINNED), { recursive: true });
  mkdirSync(psTmp, { recursive: true });
  writeFileSync(log, "");
  const bootstrapDir = join(root, "bootstrap");
  mkdirSync(bootstrapDir, { recursive: true });
  writeFileSync(join(bootstrapDir, "zip-archive.ps1"), zipArchiveBootstrap);
  writeFileSync(join(bootstrapDir, "run.ps1"), psRunBootstrap);
  return { root, files, log, psTmp };
}

export function destroyPsFixture(fx: PsFixture) {
  rmSync(fx.root, { recursive: true, force: true });
}

export function buildPsZip(fx: PsFixture, variant = "full"): Buffer {
  const built = buildPsArchiveZip(fx, variant);
  const names = built.split(/\r?\n/).filter(Boolean).map((line) => line.split("=")[0]);
  const expected = variant === "no-exe"
    ? ["unrelated.txt", ".installer/Pinar-Setup.metadata.json", ".installer/Pinar-Setup.tar.zst"]
    : variant === "no-payload"
      ? ["Pinar-Setup.exe", "unrelated-one.txt", "unrelated-two.txt"]
      : ["Pinar-Setup.exe", ".installer/Pinar-Setup.metadata.json", ".installer/Pinar-Setup.tar.zst"];
  assert.deepStrictEqual(names, expected, `exact fixture ZIP entries (${variant}): ${built}`);
  return readFileSync(join(fx.files, PINNED, ZIP));
}

/**
 * Builds a custom archive fixture at the pinned fixture path and returns the
 * marker text: one "name=XXXXXXXX" line per entry (the external attributes
 * .NET actually persisted). Variant is passed through to the bootstrap.
 */
export function buildPsArchiveZip(fx: PsFixture, variant: string): string {
  const zipOut = join(fx.files, PINNED, ZIP);
  const marker = join(fx.root, "bootstrap", "malicious-built.txt");
  const r = spawnSync(
    "pwsh",
    ["-NoProfile", "-File", join(fx.root, "bootstrap", "zip-archive.ps1")],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PINAR_MOCK_TEMP: fx.psTmp,
        PINAR_MOCK_ZIP_OUT: zipOut,
        PINAR_MOCK_ZIP_VARIANT: variant,
        PINAR_MOCK_BUILT: marker,
      },
    },
  );
  assert.strictEqual(r.status, 0, `archive fixture build failed (${variant}): ${r.stderr}`);
  return readFileSync(marker, "utf8");
}

export function layoutPsStandard(fx: PsFixture, variant = "full", manifest?: Buffer) {
  const zipBytes = buildPsZip(fx, variant);
  const arts: Record<ArtifactName, Buffer> = {
    [DMG]: Buffer.from("FAKEDMG-PS\n"),
    [ARM]: Buffer.from("LINUX-ARM-PS\n"),
    [X64]: Buffer.from("LINUX-X64-PS\n"),
    [ZIP]: zipBytes,
  };
  const man = manifest ?? manifestBuffer(manifestLines(arts));
  writeFileSync(join(fx.files, LATEST, "install-manifest.txt"), man);
  writeFileSync(join(fx.files, PINNED, "install-manifest.txt"), man);
}

export function psLines(fx: PsFixture): string[] {
  return readFileSync(fx.log, "utf8").split(/\r?\n/).filter((l) => l.length > 0);
}

export function psLeftovers(fx: PsFixture): string[] {
  return readdirSync(fx.psTmp).filter((n) => n.startsWith("pinar-install-"));
}
