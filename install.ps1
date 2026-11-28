# Pinar Windows installer - official desktop installer.
#
# Contract (PIN-88):
#   * Official base is https://releases.pinar.dev/tray. PINAR_RELEASES_URL may
#     override it for test or custom channels and must be HTTPS.
#   * PINAR_REF selects the channel: "latest" (default) or a closed vX.Y.Z.
#     Anything else is rejected before any download.
#   * Downloads <base>/<ref>/install-manifest.txt ONCE into a private fresh
#     tempdir and parses it strictly:
#       line 1:  version vX.Y.Z
#       then 4 entries in sorted order, each "<sha256>  <basename>":
#         macos-arm64-Pinar.dmg, pinar-linux-arm64, pinar-linux-x64,
#         win-x64-Pinar-Setup.zip (64 lowercase hex, two spaces, no CR).
#   * Fetches the artifact from <base>/<manifest version>/<name> (the
#     immutable versioned prefix) and checks its sha256 with Get-FileHash
#     BEFORE anything is extracted, launched or replaced. On download
#     failure or hash mismatch the existing install, data and hooks are
#     left untouched.
#   * The zip central directory is validated BEFORE extraction: entry names
#     (no traversal, absolute, drive-relative or backslash names; no
#     duplicates or case collisions), explicit size/count bounds, and the
#     exact production layout (Pinar-Setup.exe beside a .installer directory
#     holding Pinar-Setup.metadata.json and Pinar-Setup.tar.zst). Setup is
#     launched from the archive root, beside .installer.
#   * The hash is integrity against the HTTPS official origin, not an
#     independent publisher signature. The setup is unsigned by design; no
#     Authenticode signature is claimed or required here.
#   * PINAR_HOME is not used on Windows: the official installer chooses its
#     own location under %LOCALAPPDATA%. No helper .cmd, no PATH mutation.
#   * Only x64 is supported: the native setup cannot run elsewhere.

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Fail([string]$Message) {
  [Console]::Error.WriteLine("pinar: $Message")
  exit 1
}

# Separator-aware, case-insensitive containment of an extracted item under a
# canonical extraction root. Both sides go through Path.GetFullPath, which
# normalizes separators ('/' vs '\' on Windows), '.'/'..' segments and
# trailing separators, so a sibling such as "<root>-evil" or a ".." walk
# never passes the prefix test.
function Test-PinarContained([string]$Root, [string]$Path) {
  $rootFull = [System.IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
  $pathFull = [System.IO.Path]::GetFullPath($Path)
  $prefix = $rootFull + [System.IO.Path]::DirectorySeparatorChar
  return $pathFull.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
}

$Ref = if ($env:PINAR_REF) { $env:PINAR_REF } else { "latest" }
if ($Ref -cne "latest") {
  if ($Ref -cnotmatch '\Av(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z') {
    Fail "PINAR_REF must be 'latest' or a closed vX.Y.Z"
  }
}

$ReleasesUrl = if ($env:PINAR_RELEASES_URL) { $env:PINAR_RELEASES_URL } else { "https://releases.pinar.dev/tray" }
$ReleasesUrl = $ReleasesUrl.TrimEnd('/')
if ($ReleasesUrl -notmatch '^https://') {
  Fail "PINAR_RELEASES_URL must be an HTTPS URL"
}

# Reject unsupported architectures before any fetch: the native setup is x64.
if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
  Fail "the official Windows installer requires x64 (found: $($env:PROCESSOR_ARCHITECTURE))"
}

# Private fresh tempdir (unique); only this installer's own directory is
# removed, in the finally below.
$WorkDir = Join-Path $env:TEMP ("pinar-install-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $WorkDir | Out-Null

try {
  $ManifestUrl = "$ReleasesUrl/$Ref/install-manifest.txt"
  $ManifestPath = Join-Path $WorkDir "install-manifest.txt"
  Write-Host "⚡ Downloading install manifest ($Ref)..."
  try {
    Invoke-WebRequest -Uri $ManifestUrl -OutFile $ManifestPath -UseBasicParsing
  } catch {
    Fail "could not download install-manifest.txt from $ManifestUrl"
  }

  # Strict parse: LF-only text, exactly 5 lines, exact format.
  $raw = [System.IO.File]::ReadAllBytes($ManifestPath)
  if ($raw -contains [byte]13) { Fail "install-manifest.txt is invalid: CR bytes" }
  $text = [System.Text.Encoding]::UTF8.GetString($raw)
  if ($text.IndexOf([char]0) -ge 0) { Fail "install-manifest.txt is invalid: binary bytes" }
  $lines = $text -split "`n"
  if ($lines.Count -gt 1 -and $lines[$lines.Count - 1] -eq "") {
    $lines = $lines[0..($lines.Count - 2)]
  }
  if ($lines.Count -ne 5) {
    Fail "install-manifest.txt is invalid: expected 5 lines, got $($lines.Count)"
  }
  $vMatch = [regex]::Match($lines[0], '^version (v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))$')
  if (-not $vMatch.Success) {
    Fail "install-manifest.txt is invalid: line 1 must be 'version vX.Y.Z'"
  }
  $Version = $vMatch.Groups[1].Value
  if ($Ref -cne "latest" -and $Version -cne $Ref) {
    Fail "manifest version $Version does not match PINAR_REF $Ref"
  }

  $entryNames = @("macos-arm64-Pinar.dmg", "pinar-linux-arm64", "pinar-linux-x64", "win-x64-Pinar-Setup.zip")
  $hashes = @{}
  for ($i = 0; $i -lt 4; $i++) {
    $m = [regex]::Match($lines[$i + 1], '^([0-9a-f]{64})  (.+)$')
    if (-not $m.Success) {
      Fail "install-manifest.txt is invalid: line $($i + 2) must be '<64 lowercase hex>  <basename>'"
    }
    if ($m.Groups[2].Value -cne $entryNames[$i]) {
      Fail "install-manifest.txt is invalid: line $($i + 2) must name '$($entryNames[$i])'"
    }
    $hashes[$entryNames[$i]] = $m.Groups[1].Value
  }

  $Artifact = "win-x64-Pinar-Setup.zip"
  $ArtifactUrl = "$ReleasesUrl/$Version/$Artifact"
  $ZipPath = Join-Path $WorkDir $Artifact
  Write-Host "⚡ Downloading $Artifact ($Version)..."
  try {
    Invoke-WebRequest -Uri $ArtifactUrl -OutFile $ZipPath -UseBasicParsing
  } catch {
    Fail "could not download $Artifact from $ArtifactUrl"
  }

  # Verified BEFORE extraction or launch: on mismatch nothing below runs and
  # no existing install is touched.
  $expectedHash = $hashes[$Artifact]
  $actualHash = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLower()
  if ($actualHash -ne $expectedHash) {
    Fail "sha256 mismatch for $Artifact; nothing was installed"
  }
  Write-Host "✅ Verified sha256 for $Artifact"

  # --- Pre-expansion archive validation ------------------------------------
  # A malicious or corrupted zip must be rejected by its central directory
  # BEFORE Expand-Archive writes anything: name shape, duplicates, size and
  # count bounds, the required production entries, and the entry EXTERNAL
  # ATTRIBUTES via the public ZipArchiveEntry.ExternalAttributes property
  # (signed Int32: Unix file type in the upper 16 bits, DOS attributes in
  # the lower 16). Unix symlink/special types and DOS reparse points are
  # rejected here, not only by the post-extract link recheck below, which
  # stays as defense in depth.
  if ($null -eq [System.IO.Compression.ZipFile]) {
    try { Add-Type -AssemblyName "System.IO.Compression.FileSystem" | Out-Null } catch { }
  }
  if ($null -eq [System.IO.Compression.ZipArchiveEntry].GetProperty("ExternalAttributes")) {
    Fail "this PowerShell runtime's ZipArchiveEntry lacks ExternalAttributes; run the installer on a .NET (PowerShell 7+) runtime"
  }
  $MaxZipBytes = 4294967296
  $MaxEntries = 10000
  $RequiredEntries = @(
    "Pinar-Setup.exe",
    ".installer/Pinar-Setup.metadata.json",
    ".installer/Pinar-Setup.tar.zst"
  )
  $zipSize = (Get-Item -LiteralPath $ZipPath).Length
  if ($zipSize -gt $MaxZipBytes) {
    Fail "the installer archive exceeds the $MaxZipBytes byte bound"
  }
  $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    $entries = @($zip.Entries)
    if ($entries.Count -lt 3 -or $entries.Count -gt $MaxEntries) {
      Fail "the installer archive has an implausible entry count: $($entries.Count)"
    }
    $seen = @{}
    $totalLength = 0
    foreach ($entry in $entries) {
      $name = $entry.FullName
      if ($name -eq "") {
        Fail "the installer archive has an empty entry name"
      }
      if ($name.EndsWith("/")) {
        Fail "the installer archive contains a directory entry: $name"
      }
      if ($name -like "*\*") {
        Fail "the installer archive entry uses backslashes: $name"
      }
      if ($name.StartsWith("/") -or $name.StartsWith("\")) {
        Fail "the installer archive entry is absolute: $name"
      }
      if ($name -match "^[A-Za-z]:") {
        Fail "the installer archive entry is drive-relative: $name"
      }
      foreach ($segment in ($name -split "/")) {
        if ($segment -eq "" -or $segment -eq "." -or $segment -eq "..") {
          Fail "the installer archive entry escapes the archive root: $name"
        }
      }
      # External attributes: signed Int32, masked so legitimate regular-file
      # values (e.g. 0x81A40000, negative as Int32) never throw or misfire.
      $unixMode = ($entry.ExternalAttributes -shr 16) -band 0xFFFF
      $dosAttrs = $entry.ExternalAttributes -band 0xFFFF
      if ($unixMode -ne 0) {
        $unixType = $unixMode -shr 12
        if ($unixType -ne 0x8 -and $unixType -ne 0x4) {
          Fail ("the installer archive entry has a disallowed Unix file type (symlink/special) 0x{0:X}: {1}" -f $unixType, $name)
        }
      }
      if (($dosAttrs -band 0x400) -ne 0) {
        Fail "the installer archive entry is a DOS reparse point: $name"
      }
      $key = $name.ToLowerInvariant()
      if ($seen.ContainsKey($key)) {
        Fail "the installer archive has duplicate or case-colliding entries: $name"
      }
      $seen[$key] = $true
      $totalLength += $entry.Length
    }
    if ($totalLength -gt $MaxZipBytes) {
      Fail "the installer archive uncompressed size exceeds the $MaxZipBytes byte bound"
    }
    foreach ($required in $RequiredEntries) {
      if (-not $seen.ContainsKey($required.ToLowerInvariant())) {
        Fail "the installer archive is missing the required entry: $required"
      }
    }
  } finally {
    $zip.Dispose()
  }
  Write-Host "✅ Archive layout validated (before extraction)"

  # Extract only into this installer's own tempdir.
  $ExtractDir = Join-Path $WorkDir "extract"
  New-Item -ItemType Directory -Path $ExtractDir | Out-Null
  Expand-Archive -LiteralPath $ZipPath -DestinationPath $ExtractDir -Force

  # Fail-closed recheck after extraction: no links and nothing escaping the
  # extraction directory (defense in depth for the vectors the central
  # directory preflight cannot see, e.g. reparse points).
  # The root is canonicalized through the same FileSystem provider that
  # produces each item's FullName below (Get-Item vs Get-ChildItem on the same
  # literal path), not compared as the raw Join-Path string, whose separators,
  # dot segments or short-name form can differ from the provider's FullName.
  $extractInfo = Get-Item -LiteralPath $ExtractDir -Force
  if (-not $extractInfo.PSIsContainer -or $extractInfo.LinkType -or
      (([int]$extractInfo.Attributes -band [int][System.IO.FileAttributes]::ReparsePoint) -ne 0)) {
    Fail "the extraction directory is not a plain directory: $($extractInfo.FullName)"
  }
  $extractRoot = [System.IO.Path]::GetFullPath($extractInfo.FullName).TrimEnd('\', '/')
  foreach ($item in Get-ChildItem -LiteralPath $ExtractDir -Recurse -Force) {
    if ($item.LinkType -or (([int]$item.Attributes -band [int][System.IO.FileAttributes]::ReparsePoint) -ne 0)) {
      Fail "install archive contains a link: $($item.FullName)"
    }
    if (-not (Test-PinarContained $extractRoot $item.FullName)) {
      Fail "install archive escapes the extraction directory: $($item.FullName) (extraction root: $extractRoot)"
    }
  }

  # The exact production layout: Pinar-Setup.exe beside a .installer
  # directory holding Pinar-Setup.metadata.json and Pinar-Setup.tar.zst.
  $SetupExe = Join-Path $ExtractDir "Pinar-Setup.exe"
  if (-not (Test-Path -LiteralPath $SetupExe -PathType Leaf)) {
    Fail "Pinar-Setup.exe is missing from the archive"
  }
  foreach ($payload in @("Pinar-Setup.metadata.json", "Pinar-Setup.tar.zst")) {
    $payloadPath = Join-Path $ExtractDir ".installer/$payload"
    if (-not (Test-Path -LiteralPath $payloadPath -PathType Leaf)) {
      Fail "the archive payload is incomplete: .installer/$payload is missing"
    }
  }

  # Launch from the archive root, beside .installer (not inside it).
  $SetupWorkDir = $ExtractDir
  Write-Host "Launching Pinar-Setup.exe..."
  $proc = Start-Process -FilePath $SetupExe -WorkingDirectory $SetupWorkDir -Wait -PassThru
  if ($null -eq $proc.ExitCode -or $proc.ExitCode -ne 0) {
    Fail "Pinar-Setup.exe exited with code $($proc.ExitCode)"
  }
  Write-Host "✅ Pinar installed."
}
finally {
  # Only this installer's own unique tempdir is removed.
  if (Test-Path -LiteralPath $WorkDir) {
    Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
Write-Host "🎉 Pinar ready."
