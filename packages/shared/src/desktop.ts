export const PINAR_RELEASES_LATEST_URL = "https://releases.pinar.dev/tray/latest";
export const WINDOWS_HELPER_INSTALL_URL = "https://pinar.dev/install.ps1";
export const LINUX_HELPER_INSTALL_URL = "https://pinar.dev/install.sh";

export function macosDesktopDmgFile(arch = "arm64") {
  return `macos-${arch}-Pinar.dmg`;
}

export function macosDesktopDmgUrl(arch = "arm64") {
  return `${PINAR_RELEASES_LATEST_URL}/${macosDesktopDmgFile(arch)}`;
}

export function windowsDesktopSetupFile() {
  return "win-x64-Pinar-Setup.zip";
}

export function windowsDesktopSetupUrl() {
  return `${PINAR_RELEASES_LATEST_URL}/${windowsDesktopSetupFile()}`;
}

export function freeInstallUrl(userAgent = "") {
  if (/Windows NT/i.test(userAgent)) return windowsDesktopSetupUrl();
  if (/Linux/i.test(userAgent) && !/Android/i.test(userAgent)) return LINUX_HELPER_INSTALL_URL;
  return macosDesktopDmgUrl();
}
