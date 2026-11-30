import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { applyAgentAppFromEnv, findAppBundle, infoPlistPath, setAgentApp } from "./macos-agent-app.mjs";

// Suite-owned temp fixtures are removed by the runner's afterEach hook, on pass and on failure.
const tempDirs: string[] = [];
function tempFixture(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const MINIMAL_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>Pinar</string>
</dict>
</plist>
`;

describe.skipIf(process.platform !== "darwin")("macos agent Info.plist (macOS PlistBuddy)", () => {
  test("marks the bundle as an LSUIElement agent app", () => {
    const root = tempFixture("pinar-agent-");
    const app = join(root, "Pinar.app");
    mkdirSync(join(app, "Contents"), { recursive: true });
    writeFileSync(infoPlistPath(app), MINIMAL_PLIST);
    expect(findAppBundle(root)).toBe(app);
    setAgentApp(app);
    const printed = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :LSUIElement", infoPlistPath(app)], {
      encoding: "utf8",
    }).trim();
    expect(printed).toBe("true");
    setAgentApp(app);
    const again = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :LSUIElement", infoPlistPath(app)], {
      encoding: "utf8",
    }).trim();
    expect(again).toBe("true");
  });

  test("applyAgentAppFromEnv patches the bundle Electrobun points at", () => {
    const root = tempFixture("pinar-agent-env-");
    const app = join(root, "Pinar.app");
    mkdirSync(join(app, "Contents"), { recursive: true });
    writeFileSync(infoPlistPath(app), MINIMAL_PLIST);
    expect(applyAgentAppFromEnv({ ELECTROBUN_BUILD_DIR: root }, ["bun"])).toBe(true);
    const printed = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :LSUIElement", infoPlistPath(app)], {
      encoding: "utf8",
    }).trim();
    expect(printed).toBe("true");
    expect(applyAgentAppFromEnv({}, ["bun"])).toBe(false);
  });
});
