import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { installerResponse } from "./installers";

describe("installer responses", () => {
  test("serve the build's Unix and PowerShell installers as cacheable plain text", async () => {
    const unix = installerResponse("/install.sh");
    assert.ok(unix);
    assert.equal(unix.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(unix.headers.get("cache-control"), "public, max-age=300");
    const unixBody = await unix.text();
    assert.match(unixBody, /^#!\/bin\/sh/);
    assert.match(unixBody, /macos-arm64-Pinar\.dmg/);

    const powershell = installerResponse("/install.ps1");
    assert.ok(powershell);
    assert.equal(powershell.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.match(await powershell.text(), /ErrorActionPreference|Invoke-WebRequest/i);

    assert.equal(installerResponse("/install.exe"), null);
  });

  test("serve the manifest-verified installer contract", async () => {
    const unix = installerResponse("/install.sh");
    assert.ok(unix);
    const unixBody = await unix.text();
    assert.match(unixBody, /^#!\/bin\/sh/m);
    assert.match(unixBody, /https:\/\/releases\.pinar\.dev\/tray/);
    assert.match(unixBody, /install-manifest\.txt/);
    assert.match(unixBody, /PINAR_REF/);
    assert.match(unixBody, /PINAR_RELEASES_URL/);
    for (const name of [
      "macos-arm64-Pinar.dmg",
      "pinar-linux-arm64",
      "pinar-linux-x64",
      "win-x64-Pinar-Setup.zip",
    ]) {
      assert.ok(unixBody.includes(name), `manifest allowlist carries ${name}`);
    }
    assert.doesNotMatch(unixBody, /\$\{?PINAR_BASE_URL\}?/);
    assert.doesNotMatch(unixBody, /base_url\/bin/);

    const powershell = installerResponse("/install.ps1");
    assert.ok(powershell);
    const psBody = await powershell.text();
    assert.match(psBody, /install-manifest\.txt/);
    assert.match(psBody, /Get-FileHash/);
    assert.match(psBody, /win-x64-Pinar-Setup\.zip/);
    assert.match(psBody, /Start-Process[\s\S]*?-Wait/);
    assert.match(psBody, /PROCESSOR_ARCHITECTURE/);
    assert.doesNotMatch(psBody, /pinar-windows-x64\.exe/);
    assert.doesNotMatch(psBody, /pinar\.cmd/);
    assert.doesNotMatch(psBody, /SetEnvironmentVariable/);
  });
});
