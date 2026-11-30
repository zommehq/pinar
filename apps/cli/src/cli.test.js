import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "cli.mjs");
const version = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version;

// Suite-owned temp fixtures are removed by the runner's after hook, on pass and on failure.
const tempDirs = [];
function tempFixture(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
after(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function runCli(args) {
  const home = tempFixture("pinar-cli-");
  return spawnSync(process.execPath, [cli, ...args], {
    timeout: 15000,
    encoding: "utf8",
    env: {
      ...process.env,
      PINAR_HOME: join(home, ".pinar"),
      // keep the red phase hermetic: if the CLI wrongly starts the server,
      // it cannot bind this port and fails instead of listening
      PINAR_PORT: "1",
    },
  });
}

describe("cli", () => {
  test("--version prints the package version and exits 0 without starting anything", () => {
    const result = runCli(["--version"]);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `pinar ${version}\n`);
    assert.equal(result.stderr, "");
  });

  test("-v and version print the same line", () => {
    for (const flag of ["-v", "version"]) {
      const result = runCli([flag]);
      assert.equal(result.status, 0, flag);
      assert.equal(result.stdout, `pinar ${version}\n`, flag);
      assert.equal(result.stderr, "", flag);
    }
  });

  test("an unknown first argument prints usage to stderr and exits 2", () => {
    const result = runCli(["--bogus"]);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage: pinar <ensure\|serve\|status\|stop\|install\|install-hooks\|--version>/);
  });

  test("serve pins both loopback pairs, overriding inherited NITRO_HOST/HOST/PORT/NITRO_PORT", () => {
    // The local nitro preset prefers NITRO_HOST over HOST and NITRO_PORT over
    // PORT — pinning one pair alone would let an inherited 0.0.0.0 through.
    // The compiled binary cannot be imported by the test, so this asserts the
    // exact lines the serve path exports.
    const source = readFileSync(cli, "utf8");
    assert.match(source, /process\.env\.HOST = "127\.0\.0\.1";/);
    assert.match(source, /process\.env\.NITRO_HOST = "127\.0\.0\.1";/);
    assert.match(source, /process\.env\.PORT = String\(port\);/);
    assert.match(source, /process\.env\.NITRO_PORT = String\(port\);/);
  });

  test("ensure spawns serve with a loopback-only child env", async () => {
    const source = readFileSync(cli, "utf8");
    assert.match(source, /env: localServerChildEnv\(\)/);
    // Behavioral: inherited loopback-host and port values must not survive.
    const { localServerChildEnv } = await import("./process.mjs");
    const env = {
      ...process.env,
      HOST: "0.0.0.0",
      NITRO_HOST: "0.0.0.0",
      PORT: "19009",
      NITRO_PORT: "19009",
      PINAR_HOME: "/tmp/pinar-proof",
      KEEP_ME: "keep",
    };
    const result = localServerChildEnv(env);
    assert.equal(result.HOST, "127.0.0.1");
    assert.equal(result.NITRO_HOST, "127.0.0.1");
    assert.equal(result.PORT, undefined);
    assert.equal(result.NITRO_PORT, undefined);
    assert.equal(result.PINAR_HOME, "/tmp/pinar-proof");
    assert.equal(result.KEEP_ME, "keep");
  });

  test("serve reaches the post-env pid-write step when the server bundle is absent", () => {
    const bundle = join(here, "..", "..", "server", ".output", "server", "index.mjs");
    if (existsSync(bundle)) return; // a built server is present; serve would start a long-lived process
    const home = tempFixture("pinar-cli-serve-");
    const result = spawnSync(process.execPath, [cli, "serve"], {
      timeout: 15000,
      encoding: "utf8",
      env: {
        ...process.env,
        PINAR_HOME: home,
        NITRO_HOST: "0.0.0.0",
        HOST: "0.0.0.0",
        NITRO_PORT: "19009",
        PORT: "19009",
      },
    });
    // The "already on" path means a healthy helper was found (the test's own
    // process is not it); that path does not write a pid file.
    if (/already on/.test(result.stderr ?? "")) return;
    assert.notEqual(result.status, 0, "serve without a bundle must not exit 0");
    const pidFile = join(home, "server.pid");
    assert.ok(existsSync(pidFile), "serve never reached the post-env pid write");
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    assert.ok(Number.isInteger(pid) && pid > 0, "pid file does not hold the server pid");
  });
});
