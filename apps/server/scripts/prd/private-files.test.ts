/**
 * Focused tests for the private install-file helper. All material is
 * synthetic fixture data; nothing here is a live credential. The shared
 * contract forbids native Windows secret files, so on win32
 * `withInstallFiles` is refused before any filesystem effect and only the
 * win32 refusal test runs; real materialization, modes and cleanup run
 * only on POSIX.
 */
import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { PrdError } from "./contracts";
import { parseEnvFile } from "../edger-install";
import { validateInstallMaterial, withInstallFiles } from "./private-files";

const IS_POSIX = process.platform !== "win32";

interface Area {
  parent: string;
  root: string;
  cleanup: () => Promise<void>;
}

async function makeArea(): Promise<Area> {
  const root = await mkdtemp(join(tmpdir(), "pinar-private-files-test-"));
  const parent = join(root, "parent");
  await mkdir(parent, { recursive: true });
  return {
    parent,
    root,
    cleanup: () => rm(root, { force: true, recursive: true }),
  };
}

function material() {
  return {
    env: {
      AUTH_PEPPER: "fixture-pepper-0000000000000000",
      DATABASE_URL: "https://pinar-prd.localhost:8443",
      DEPLOYMENT_ENV: "production",
      STRIPE_SECRET_KEY: "sk_live_fixture_0000000000000000",
    },
    apiKey: "fixture-edger-api-key-000000000000000000",
  };
}

const EXPECTED_ENV_TEXT = [
  "AUTH_PEPPER=fixture-pepper-0000000000000000",
  "DATABASE_URL=https://pinar-prd.localhost:8443",
  "DEPLOYMENT_ENV=production",
  "STRIPE_SECRET_KEY=sk_live_fixture_0000000000000000",
].join("\n") + "\n";

/** The owned temp directory is the parent of the env file. */
function ownedDir(envFile: string): string {
  return envFile.slice(0, envFile.length - "env".length - 1);
}

describe("withInstallFiles", () => {
  const POSIX_ONLY = IS_POSIX ? false : "win32: the shared contract forbids native Windows secret files";

  test(
    "success: fresh 0700 dir, exclusive 0600 files, exact contents, removed after",
    { skip: POSIX_ONLY },
    async () => {
    const area = await makeArea();
    try {
      await withInstallFiles(
        material(),
        async (files) => {
          assert.equal(await readFile(files.envFile, "utf8"), EXPECTED_ENV_TEXT);
          assert.equal(await readFile(files.apiKeyFile, "utf8"), material().apiKey);
          const dirName = ownedDir(files.envFile);
          assert.ok(dirName.startsWith(area.parent), "the dir must live under the given parent");
          if (IS_POSIX) {
            assert.equal((await lstat(files.envFile)).mode & 0o7777, 0o600);
            assert.equal((await lstat(files.apiKeyFile)).mode & 0o7777, 0o600);
            assert.equal((await lstat(dirName)).mode & 0o7777, 0o700);
            // The fresh directory holds exactly the two files.
            assert.deepEqual((await readdir(dirName)).sort(), ["api-key", "env"]);
          }
        },
        { tempParent: area.parent },
      );
      // The owned directory is gone after the call.
      assert.deepEqual(await readdir(area.parent), []);
    } finally {
      await area.cleanup();
    }
  });

  test(
    "error inside use: the error propagates and the directory is removed",
    { skip: POSIX_ONLY },
    async () => {
    const area = await makeArea();
    try {
      const boom = new Error("use failed");
      await assert.rejects(
        withInstallFiles(material(), async () => {
          throw boom;
        }, { tempParent: area.parent }),
        (error: unknown) => error === boom,
      );
      assert.deepEqual(await readdir(area.parent), []);
    } finally {
      await area.cleanup();
    }
  });

  test(
    "handled abort inside use: rejection propagates and the directory is removed",
    { skip: POSIX_ONLY },
    async () => {
    const area = await makeArea();
    try {
      const abortError = new PrdError("operation aborted");
      await assert.rejects(
        withInstallFiles(
          material(),
          async () => {
            throw abortError;
          },
          { tempParent: area.parent },
        ),
        (error: unknown) => error === abortError,
      );
      assert.deepEqual(await readdir(area.parent), []);
    } finally {
      await area.cleanup();
    }
  });

  test(
    "round-trip: the materialized env file parses with the real consumer parser, empty optional included",
    { skip: POSIX_ONLY },
    async () => {
    const area = await makeArea();
    try {
      let envText = "";
      await withInstallFiles(
        { env: { DEPLOYMENT_ENV: "production", OPS_ALERT_EMAIL: "" }, apiKey: material().apiKey },
        async (files) => {
          envText = await readFile(files.envFile, "utf8");
        },
        { tempParent: area.parent },
      );
      // The env file carries the empty optional as a bare `KEY=` line...
      assert.equal(envText, "DEPLOYMENT_ENV=production\nOPS_ALERT_EMAIL=\n");
      // ...and the real consumer parser (edger-install parseEnvFile) keeps it.
      const parsed = parseEnvFile(envText);
      assert.equal(parsed.get("DEPLOYMENT_ENV"), "production");
      assert.ok(parsed.has("OPS_ALERT_EMAIL"), "the empty optional is present for the consumer");
      assert.equal(parsed.get("OPS_ALERT_EMAIL"), "", "the real consumer parser keeps the empty value");
    } finally {
      await area.cleanup();
    }
  });

  test("validateInstallMaterial: empty optional env values are valid; the api key must stay non-empty and control-free", () => {
    // The pure validator is platform-independent: on win32 withInstallFiles
    // refuses before any file, but the validation itself proves the same
    // rules without materializing secret files.
    assert.doesNotThrow(() => validateInstallMaterial({ env: { OPS_ALERT_EMAIL: "", OTHER: "" }, apiKey: "k" }));
    assert.throws(() => validateInstallMaterial({ env: {}, apiKey: "" }), /api key is missing/);
    assert.throws(() => validateInstallMaterial({ env: {}, apiKey: "bad\u0000key" }), /control character/);
    // The pre-existing guards still hold: control chars, newlines, names...
    assert.throws(() => validateInstallMaterial({ env: { A: "x\ny" }, apiKey: "k" }), PrdError);
    assert.throws(() => validateInstallMaterial({ env: { "bad": "x" }, apiKey: "k" }), PrdError);
    // ...and the 65536 max is preserved (65536 ok, 65537 refused).
    assert.doesNotThrow(() => validateInstallMaterial({ env: { A: "x".repeat(65536) }, apiKey: "k" }));
    assert.throws(() => validateInstallMaterial({ env: { A: "x".repeat(65537) }, apiKey: "k" }), PrdError);
  });

  test("material validation: bad keys and values are rejected before any file exists", async () => {
    const area = await makeArea();
    try {
      const base = material();
      const bad: Array<[string, unknown]> = [
        ["lowercase key", { ...base, env: { ...base.env, database_url: "x" } }],
        ["control char in key", { ...base, env: { ...base.env, "BAD\x00KEY": "x" } }],
        ["newline in value", { ...base, env: { ...base.env, DEPLOYMENT_ENV: "prod\nction" } }],
        ["CR in value", { ...base, env: { ...base.env, DEPLOYMENT_ENV: "prod\r" } }],
        ["non-string value", { ...base, env: { ...base.env, DEPLOYMENT_ENV: 42 } }],
        ["empty apiKey", { ...base, apiKey: "" }],
        ["newline apiKey", { ...base, apiKey: "a\nb" }],
        ["missing env", { apiKey: base.apiKey }],
      ];
      for (const [label, mat] of bad) {
        await assert.rejects(
          withInstallFiles(mat as never, async () => {}, { tempParent: area.parent }),
          PrdError,
          `expected ${label} to be rejected`,
        );
      }
      // Nothing was created: no temp directory, no file anywhere.
      assert.deepEqual(await readdir(area.parent), []);
    } finally {
      await area.cleanup();
    }
  });

  test("temp parent: missing or symlinked parents are refused", async () => {
    const area = await makeArea();
    try {
      await assert.rejects(
        withInstallFiles(material(), async () => {}, {
          tempParent: join(area.root, "does-not-exist"),
        }),
        PrdError,
      );
      const target = join(area.root, "real");
      await mkdir(target, { recursive: true });
      const link = join(area.root, "link");
      await symlink(target, link, "dir");
      await assert.rejects(
        withInstallFiles(material(), async () => {}, { tempParent: link }),
        PrdError,
      );
      // The real target was never written through the link.
      assert.deepEqual(await readdir(target), []);
    } finally {
      await area.cleanup();
    }
  });

  test(
    "two concurrent calls get distinct fresh directories and both clean up",
    { skip: POSIX_ONLY },
    async () => {
    const area = await makeArea();
    try {
      const dirs: string[] = [];
      await Promise.all([
        withInstallFiles(material(), async (files) => {
          dirs.push(ownedDir(files.envFile));
        }, { tempParent: area.parent }),
        withInstallFiles(material(), async (files) => {
          dirs.push(ownedDir(files.envFile));
        }, { tempParent: area.parent }),
      ]);
      assert.equal(new Set(dirs).size, 2);
      assert.deepEqual(await readdir(area.parent), []);
    } finally {
      await area.cleanup();
    }
  });

  test(
    "win32: refused before any filesystem effect (no callback, no directory)",
    { skip: IS_POSIX ? "POSIX: the materializing platform" : false },
    async () => {
      const area = await makeArea();
      try {
        let called = false;
        await assert.rejects(
          withInstallFiles(material(), async () => {
            called = true;
          }, { tempParent: area.parent }),
          /only written on POSIX/,
        );
        assert.equal(called, false, "the callback must never run");
        assert.deepEqual(await readdir(area.parent), [], "no directory may be created");
      } finally {
        await area.cleanup();
      }
    },
  );

  test(
    "material validation: NUL and control characters in env values and the api key are rejected",
    { skip: IS_POSIX ? false : "win32: the platform refusal fires before validation" },
    async () => {
      const area = await makeArea();
      try {
        const base = material();
        const bad: Array<[string, unknown]> = [
          ["NUL in value", { ...base, env: { ...base.env, DEPLOYMENT_ENV: "prod\u0000uction" } }],
          ["tab in value", { ...base, env: { ...base.env, DEPLOYMENT_ENV: "prod\tction" } }],
          ["ESC in value", { ...base, env: { ...base.env, DEPLOYMENT_ENV: "prod\u001Bction" } }],
          ["DEL in value", { ...base, env: { ...base.env, DEPLOYMENT_ENV: "prod\u007Fction" } }],
          ["NUL in apiKey", { ...base, apiKey: "key\u0000" }],
          ["C1 control in apiKey", { ...base, apiKey: "key\u009C" }],
        ];
        for (const [label, mat] of bad) {
          await assert.rejects(
            withInstallFiles(mat as never, async () => {}, { tempParent: area.parent }),
            PrdError,
            `expected ${label} to be rejected`,
          );
        }
        assert.deepEqual(await readdir(area.parent), []);
      } finally {
        await area.cleanup();
      }
    },
  );

  test(
    "material validation: invalid key names are never echoed in errors",
    { skip: IS_POSIX ? false : "win32: the platform refusal fires before validation" },
    async () => {
      const area = await makeArea();
      try {
        const hostile = ["BAD\u0000KEY", "bad key", "\u0001\u0002", "x".repeat(200)];
        for (const key of hostile) {
          await assert.rejects(
            withInstallFiles({ env: { [key]: "value" }, apiKey: material().apiKey }, async () => {}, {
              tempParent: area.parent,
            }),
            (error: unknown) => {
              assert.ok(error instanceof PrdError);
              assert.match(error.message, /install env key is invalid/);
              assert.ok(!error.message.includes(key), `the key must not be echoed: ${JSON.stringify(key)}`);
              return true;
            },
          );
        }
        assert.deepEqual(await readdir(area.parent), []);
      } finally {
        await area.cleanup();
      }
    },
  );

  test(
    "cleanup: only the owned directory is removed; a sibling decoy in the parent survives",
    { skip: POSIX_ONLY },
    async () => {
      const area = await makeArea();
      try {
        const decoy = join(area.parent, "decoy");
        await mkdir(decoy, { recursive: true });
        await writeFile(join(decoy, "keep"), "keep-me", "utf8");
        await withInstallFiles(material(), async () => {}, { tempParent: area.parent });
        assert.deepEqual(await readdir(area.parent), ["decoy"]);
        assert.equal(await readFile(join(decoy, "keep"), "utf8"), "keep-me");
      } finally {
        await area.cleanup();
      }
    },
  );

  test("error messages never carry a material value", async () => {
    const area = await makeArea();
    try {
      const secret = "fixture-secret-value-000000000000";
      // The key is invalid (space); the value is the secret under test.
      await assert.rejects(
        withInstallFiles({ env: { "BAD KEY": secret }, apiKey: secret }, async () => {}, {
          tempParent: area.parent,
        }),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.ok(!error.message.includes(secret), "the value must not leak");
          return true;
        },
      );
      assert.deepEqual(await readdir(area.parent), []);
    } finally {
      await area.cleanup();
    }
  });

  test("POSIX modes: dir 0700 and both files 0600 are observed inside use", {
    skip: IS_POSIX ? false : "win32: chmod is a no-op",
  }, async () => {
    const area = await makeArea();
    try {
      let observed = { dir: -1, env: -1, key: -1 };
      await withInstallFiles(material(), async (files) => {
        const dirName = ownedDir(files.envFile);
        observed = {
          dir: (await lstat(dirName)).mode & 0o7777,
          env: (await lstat(files.envFile)).mode & 0o7777,
          key: (await lstat(files.apiKeyFile)).mode & 0o7777,
        };
      }, { tempParent: area.parent });
      assert.deepEqual(observed, { dir: 0o700, env: 0o600, key: 0o600 });
    } finally {
      await area.cleanup();
    }
  });

  test("umask: a restrictive ambient umask still yields 0700/0600", {
    skip: IS_POSIX ? false : "win32: umask/chmod are no-ops",
  }, async () => {
    const area = await makeArea();
    const previous = process.umask(0o027);
    try {
      let observed = { dir: -1, env: -1 };
      await withInstallFiles(material(), async (files) => {
        const dirName = ownedDir(files.envFile);
        observed = {
          dir: (await lstat(dirName)).mode & 0o7777,
          env: (await lstat(files.envFile)).mode & 0o7777,
        };
      }, { tempParent: area.parent });
      assert.deepEqual(observed, { dir: 0o700, env: 0o600 });
    } finally {
      process.umask(previous);
      await area.cleanup();
    }
  });
});
