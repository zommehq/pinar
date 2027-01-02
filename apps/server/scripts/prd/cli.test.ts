/**
 * Boundary tests for the production CLI (cli.ts): pure argv parsing with
 * hostile inputs as a class (unknown/duplicate/irrelevant options, empty or
 * option-shaped values, control characters, hostile semver), the offline
 * guarantee of help and dry-runs (empty env, effects that throw if used,
 * no path echoed), the real wiring of the injected/default dependencies,
 * the controlled failure surface (no raw stack/HTTP/child text, no argv
 * echo), signal exit codes, the real entry's SIGINT/SIGTERM/SIGHUP dispatch
 * driven in-process with injected effects (no real operation, SSH or
 * network), and the real entry point exercised through bounded local
 * subprocesses — help, dry-run and invalid arguments only.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  PrdError,
  type CliDependencies,
  type HttpFetcher,
  type PrdArgs,
  type ProductionSession,
  type ProcessRunner,
  type WithInstallFiles,
} from "./contracts";
import { main, parsePrdArgs, runPrd } from "./cli";

const CLI_PATH = fileURLToPath(new URL("./cli.ts", import.meta.url));

/** Effects that must never run on an offline path: they throw if called. */
function unusedEffects(): Pick<CliDependencies, "runner" | "withFiles" | "openSession" | "fetcher" | "checkRelease"> {
  const boom = (name: string): never => {
    throw new Error(`${name} used on an offline path`);
  };
  const runner: ProcessRunner = {
    run: () => boom("runner.run"),
    start: () => boom("runner.start"),
  };
  const withFiles: WithInstallFiles = () => boom("withFiles");
  const openSession: CliDependencies["openSession"] = () => boom("openSession");
  const fetcher: HttpFetcher = () => boom("fetcher");
  const checkRelease = () => boom("checkRelease");
  return { runner, withFiles, openSession, fetcher, checkRelease };
}

interface RunResult {
  code: number;
  logs: string[];
  errors: string[];
}

/** runPrd with an empty env and captured sinks; caller deps win per key. */
async function run(argv: readonly string[], deps: CliDependencies = {}): Promise<RunResult> {
  const logs: string[] = [];
  const errors: string[] = [];
  const code = await runPrd(argv, {
    env: {},
    log: (message) => {
      logs.push(message);
    },
    error: (message) => {
      errors.push(message);
    },
    ...deps,
  });
  return { code, logs, errors };
}

describe("cli module import", () => {
  test("importing the module registers no global signal listeners and no effects", async () => {
    const before = {
      SIGINT: process.listenerCount("SIGINT"),
      SIGTERM: process.listenerCount("SIGTERM"),
    };
    await import("./cli");
    assert.equal(process.listenerCount("SIGINT"), before.SIGINT);
    assert.equal(process.listenerCount("SIGTERM"), before.SIGTERM);
  });
});

describe("parsePrdArgs", () => {
  const parse = (argv: readonly string[], platform: NodeJS.Platform = "linux"): PrdArgs | { help: true } =>
    parsePrdArgs(argv, platform);

  test("help flags anywhere and an empty argv parse as help", () => {
    const cases: string[][] = [
      [],
      ["--help"],
      ["-h"],
      ["help"],
      ["smoke", "--help"],
      ["smoke", "-h"],
      ["install", "--version", "1.2.3", "--dry-run", "--help"],
    ];
    for (const argv of cases) {
      assert.deepEqual(parse(argv), { help: true }, JSON.stringify(argv));
    }
  });

  test("migrate is refused with a usage error saying EdgeR applies migrations", async () => {
    const { code, errors } = await run(["migrate", "--version", "1.2.3", "--checkout", "/x"], unusedEffects());
    assert.equal(code, 2);
    assert.match(errors.join("\n"), /migrate is no longer a command/);
    assert.match(errors.join("\n"), /migrations\/ on the first start/);
  });

  test("an unknown or missing command is refused without echoing argv", () => {
    const cases: string[][] = [["deploy"], [""], ["smoke", "extra"], ["-z"]];
    for (const argv of cases) {
      let message = "";
      assert.throws(
        () => parse(argv),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.equal(error.exitCode, 2);
          message = error.message;
          return true;
        },
      );
      for (const piece of argv) {
        if (piece !== "") assert.ok(!message.includes(piece), `no echo of ${JSON.stringify(piece)}`);
      }
    }
  });

  test("unknown options are refused without echoing the option", () => {
    const cases: string[][] = [
      ["smoke", "--bogus"],
      ["smoke", "-x"],
      ["install", "--version", "1.2.3", "--checkout", "/x", "--bogus"],
    ];
    for (const argv of cases) {
      let message = "";
      assert.throws(
        () => parse(argv),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.equal(error.exitCode, 2);
          message = error.message;
          return true;
        },
      );
      assert.match(message, /unknown option/);
      assert.ok(!message.includes("bogus"), "no echo of the option");
    }
  });

  test("duplicated options are refused without echoing the option", () => {
    const cases: string[][] = [
      ["smoke", "--expect", "1.2.3", "--expect", "1.2.4"],
      ["smoke", "--dry-run", "--dry-run"],
      ["install", "--version", "1.2.3", "--checkout", "/a", "--checkout", "/b"],
    ];
    for (const argv of cases) {
      let message = "";
      assert.throws(
        () => parse(argv),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.equal(error.exitCode, 2);
          message = error.message;
          return true;
        },
      );
      assert.match(message, /duplicated/);
      assert.ok(!message.includes("version"), "no echo of the option");
      assert.ok(!message.includes("checkout"), "no echo of the option");
      assert.ok(!message.includes("dry-run"), "no echo of the option");
    }
  });

  test("empty, missing, option-shaped or control values are refused without echoing", () => {
    const missing: string[][] = [
      ["smoke", "--expect"],
      ["install", "--version", "--dry-run"],
      ["install", "--version", "1.2.3", "--checkout", "--version"],
    ];
    for (const argv of missing) {
      assert.throws(
        () => parse(argv),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.match((error as PrdError).message, /option value is missing/);
          return true;
        },
        JSON.stringify(argv),
      );
    }
    const empty: string[][] = [["smoke", "--expect", ""], ["install", "--version", "1.2.3", "--checkout", ""]];
    for (const argv of empty) {
      assert.throws(
        () => parse(argv),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.match((error as PrdError).message, /option value is missing or empty/);
          return true;
        },
        JSON.stringify(argv),
      );
    }
    let message = "";
    assert.throws(
      () => parse(["smoke", "--expect", "a\u0000b"]),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        message = (error as PrdError).message;
        return true;
      },
    );
    assert.match(message, /option value is not one line/);
    assert.ok(!message.includes("a b"), "no echo of the value");
  });

  test("short or unknown flags are refused in the value position without echoing", () => {
    const cases: string[][] = [
      ["install", "--version", "1.2.3", "--checkout", "-x", "--dry-run"],
      ["smoke", "--expect", "-q"],
      ["smoke", "--expect", "-m", "--dry-run"],
    ];
    for (const argv of cases) {
      let message = "";
      assert.throws(
        () => parse(argv),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.equal(error.exitCode, 2);
          message = (error as PrdError).message;
          return true;
        },
        JSON.stringify(argv),
      );
      assert.match(message, /option value is missing/);
      for (const piece of argv) {
        if (piece.startsWith("-")) assert.ok(!message.includes(piece), `no echo of ${JSON.stringify(piece)}`);
      }
    }
  });

  test("option relevance is per command", () => {
    const cases: string[][] = [
      ["smoke", "--no-build"],
      ["smoke", "--checkout", "/x"],
      ["promote", "--version", "1.2.3", "--no-build"],
      ["smoke", "--wsl-checkout", "/w"],
      ["promote", "--checkout", "/x"],
      ["smoke", "--version", "1.2.3"],
      ["smoke", "--staging-checked"],
      ["promote", "--version", "1.2.3", "--expect", "1.2.3"],
      ["install", "--version", "1.2.3", "--checkout", "/x", "--expect", "1.2.3"],
      ["install", "--version", "1.2.3", "--checkout", "/x", "--wsl-checkout", "/w"],
    ];
    for (const argv of cases) {
      assert.throws(
        () => parse(argv),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.match((error as PrdError).message, /not allowed for this command/);
          return true;
        },
        JSON.stringify(argv),
      );
    }
  });

  test("required options are per command and platform", () => {
    assert.throws(() => parse(["promote"]), (error: unknown) => {
      assert.match((error as PrdError).message, /--version is required/);
      return true;
    });
    assert.throws(() => parse(["promote", "--staging-checked"]), (error: unknown) => {
      assert.match((error as PrdError).message, /--version is required/);
      return true;
    });
    assert.throws(() => parse(["install", "--version", "1.2.3"]), (error: unknown) => {
      assert.match((error as PrdError).message, /--checkout is required/);
      return true;
    });
    assert.throws(() => parse(["promote", "--version", "1.2.3", "--env", "production"]), (error: unknown) => {
      assert.match((error as PrdError).message, /--staging-checked is required/);
      return true;
    });
    const stagingPromote = parse(["promote", "--version", "1.2.3", "--env", "staging"]) as PrdArgs;
    assert.equal(stagingPromote.env, "staging");
    assert.equal(stagingPromote.stagingChecked, false);
    assert.throws(
      () => parse(["install", "--version", "1.2.3", "--checkout", "/x"], "win32"),
      (error: unknown) => {
        assert.match((error as PrdError).message, /--wsl-checkout is required/);
        return true;
      },
    );
    assert.throws(
      () => parse(["install", "--version", "1.2.3", "--checkout", "/x", "--wsl-checkout", "relative"], "win32"),
      (error: unknown) => {
        assert.match((error as PrdError).message, /--wsl-checkout/);
        return true;
      },
    );
    assert.throws(
      () => parse(["install", "--version", "1.2.3", "--checkout", "/x", "--wsl-checkout", "/m\tn"], "win32"),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.equal(error.exitCode, 2);
        assert.ok(!error.message.includes("/m"), "no echo of the value");
        return true;
      },
    );
    const ok = parse(["install", "--version", "1.2.3", "--checkout", "/x", "--wsl-checkout", "/mnt/d/repo"], "win32");
    assert.deepEqual(ok, { command: "install", env: "production", version: "1.2.3", checkout: "/x", wslCheckout: "/mnt/d/repo", dryRun: false, noBuild: false, cronGuard: false, stagingChecked: false });
  });

  test("boolean options land on the right fields", () => {
    const install = parse([
      "install",
      "--version",
      "1.2.3",
      "--checkout",
      "/x",
      "--no-build",
      "--dry-run",
    ]) as PrdArgs;
    assert.equal(install.noBuild, true);
    assert.equal(install.dryRun, true);
    assert.equal(install.cronGuard, false);
    const smoke = parse(["smoke", "--cron-guard", "--dry-run"]) as PrdArgs;
    assert.equal(smoke.cronGuard, true);
    assert.equal(smoke.dryRun, true);
    const promote = parse(["promote", "--version", "1.2.3", "--env", "production", "--staging-checked"]) as PrdArgs;
    assert.equal(promote.env, "production");
    assert.equal(promote.stagingChecked, true);
    const expected = parse(["smoke", "--expect", "1.2.3", "--env", "staging"]) as PrdArgs;
    assert.equal(expected.expect, "1.2.3");
    assert.equal(expected.env, "staging");
  });

  test("the version is validated as a semver at parse time", () => {
    assert.equal((parse(["smoke", "--expect", "1.2.3-rc.1"]) as PrdArgs).expect, "1.2.3-rc.1");
    assert.equal((parse(["smoke", "--expect", "1.2.3+build.7"]) as PrdArgs).expect, "1.2.3+build.7");
    // "-1.2.3" is refused earlier by the option-shaped value guard (a dash-led
    // value is a flag, never a semver); the remaining shapes are semver-only.
    for (const bad of ["1.2", "1.2.3.4", "a.b.c", "01.2.3", "1.2.x", "v1.2.3", "1.2.3-rc.", "1.2.3+"]) {
      assert.throws(
        () => parse(["smoke", "--expect", bad]),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.equal(error.exitCode, 2);
          assert.match((error as PrdError).message, /--expect must be a semver/);
          assert.ok(!((error as PrdError).message as string).includes(bad), "no echo of the version");
          return true;
        },
        bad,
      );
    }
  });

  test("a full argument set parses verbatim, including spaces and Unicode", () => {
    const args = parse(
      ["install", "--version", "1.2.3", "--checkout", "/opt/pinar prod/ç", "--wsl-checkout", "/mnt/d/re po/ço", "--no-build", "--dry-run"],
      "win32",
    ) as PrdArgs;
    assert.equal(args.command, "install");
    assert.equal(args.version, "1.2.3");
    assert.equal(args.checkout, "/opt/pinar prod/ç");
    assert.equal(args.wslCheckout, "/mnt/d/re po/ço");
    assert.equal(args.env, "production");
    assert.equal(args.stagingChecked, false);
    assert.equal(args.dryRun, true);
    assert.equal(args.noBuild, true);
    assert.equal(args.cronGuard, false);
  });
});

describe("runPrd offline boundary", () => {
  test("help works with an empty env and zero effects", async () => {
    const { code, logs, errors } = await run(["--help"], unusedEffects());
    assert.equal(code, 0);
    assert.deepEqual(errors, []);
    const text = logs.join("\n");
    for (const word of [
      "install",
      "smoke",
      "promote",
      "--env",
      "--expect",
      "--version",
      "--checkout",
      "--wsl-checkout",
      "--staging-checked",
      "--no-build",
      "--dry-run",
      "--cron-guard",
      "--help",
    ]) {
      assert.ok(text.includes(word), `help mentions ${word}`);
    }
  });

  test("an empty argv behaves like help without effects", async () => {
    const { code, logs } = await run([], unusedEffects());
    assert.equal(code, 0);
    assert.ok(logs.join("\n").includes("promote"));
  });

  test("a valid dry-run is fully offline and never echoes the paths", async () => {
    const { code, logs, errors } = await run(
      ["install", "--version", "1.2.3", "--checkout", "/opt/pinar prod/ç", "--wsl-checkout", "/mnt/d/re po/ço", "--no-build", "--dry-run"],
      { ...unusedEffects(), platform: "win32" },
    );
    assert.equal(code, 0);
    assert.deepEqual(errors, []);
    const text = logs.join("\n");
    assert.ok(text.includes("dry-run install 1.2.3"));
    assert.ok(!text.includes("pinar prod"), "the checkout path is not echoed");
    assert.ok(!text.includes("re po"), "the wsl checkout path is not echoed");
  });

  test("a short flag in the value position is refused before any effect without echoing", async () => {
    const { code, errors } = await run(["install", "--version", "1.2.3", "--checkout", "-x", "--dry-run"], {
      ...unusedEffects(),
      platform: "linux",
    });
    assert.equal(code, 2);
    const text = errors.join("\n");
    assert.match(text, /option value is missing/);
    assert.ok(!text.includes("-x"), "no echo of the flag");
    assert.ok(!text.includes("offline path"), "no effect ran");
  });

  test("invalid arguments are refused before any effect with exit 2", async () => {
    const cases: string[][] = [
      ["smoke", "--bogus"],
      ["promote"],
      ["install", "--version", "1.2.3"],
      ["smoke", "--expect", "nope"],
      ["smoke", "--version", "1.2.3", "--no-build"],
    ];
    for (const argv of cases) {
      const { code, errors } = await run(argv, { ...unusedEffects(), platform: "linux" });
      assert.equal(code, 2, JSON.stringify(argv));
      assert.ok(errors.length >= 1, "a controlled message is emitted");
      const text = errors.join("\n");
      assert.ok(!text.includes("offline path"), "no effect ran");
    }
  });
});

describe("runPrd real wiring and failure surface", () => {
  test("an injected session failure comes back as its controlled message and code", async () => {
    const { code, logs, errors } = await run(["smoke"], {
      openSession: () => Promise.reject(new PrdError("fixture open session failed", 3)),
    });
    assert.equal(code, 3);
    assert.deepEqual(errors, [], "the operation layer reports through the log sink");
    assert.ok(logs.includes("fixture open session failed"), "the controlled message reaches the log");
    const joined = logs.join("\n");
    assert.ok(!joined.includes("\nfixture"), "one controlled line");
    assert.ok(!joined.includes("RAW"), "no raw text in the log");
  });

  test("an unexpected failure exposes only a controlled message", async () => {
    const { code, logs, errors } = await run(["smoke"], {
      openSession: () => Promise.reject(new Error("RAW-MARKER child stderr http 500 at line 12")),
    });
    assert.equal(code, 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(logs, ["operation failed"]);
    assert.ok(!logs.join("\n").includes("RAW-MARKER"));
    assert.ok(!logs.join("\n").includes("at line 12"));
  });

  test("an aborted signal maps to the conventional exit codes", async () => {
    for (const [reason, expected] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
      const controller = new AbortController();
      controller.abort(reason);
      const { code, logs, errors } = await run(["smoke"], {
        signal: controller.signal,
        openSession: async () => {
          await new Promise((resolve) => setTimeout(resolve, 1));
          throw new Error("never sanitized");
        },
      });
      assert.equal(code, expected, reason);
      assert.deepEqual(errors, [], reason);
      assert.deepEqual(logs, ["interrupted"], reason);
    }
  });

  test("the default openSession is lazy: an empty env is refused before any effect", async () => {
    // runner/withFiles/fetcher/checkRelease are the boom effects; openSession
    // is deliberately not injected so the default lazy opener is exercised.
    const all = unusedEffects();
    const effects: CliDependencies = {
      runner: all.runner,
      withFiles: all.withFiles,
      fetcher: all.fetcher,
      checkRelease: all.checkRelease,
    };
    const { code, logs, errors } = await run(["smoke"], effects);
    assert.equal(code, 1);
    assert.deepEqual(errors, []);
    assert.match(logs.join("\n"), /required for a production operation/);
  });

  test("a dry-run never touches the config or any injected hook", async () => {
    const opened: boolean[] = [];
    const { code, logs } = await run(["smoke", "--expect", "1.2.3", "--dry-run"], {
      openSession: async () => {
        opened.push(true);
        throw new PrdError("session must not be opened on a dry-run");
      },
    });
    assert.equal(code, 0);
    assert.deepEqual(opened, []);
    assert.ok(logs.join("\n").includes("dry-run smoke 1.2.3"));
  });
});

describe("cli subprocess (bounded; help, dry-run and invalid arguments only)", () => {
  function spawnCli(argv: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI_PATH, ...argv], { env: {} });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error("subprocess timed out"));
      }, 30_000);
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }

  test("--help exits 0 and prints the usage without a production env", async () => {
    const { code, stdout, stderr } = await spawnCli(["--help"]);
    assert.equal(code, 0);
    for (const word of ["install", "smoke", "promote", "--env", "--expect", "--version", "--dry-run"]) {
      assert.ok(stdout.includes(word), `usage mentions ${word}`);
    }
    assert.ok(!/^\s+at /m.test(stderr), "no stack trace on the happy path");
  });

  test("a valid dry-run exits 0 without a production env", async () => {
    const { code, stdout } = await spawnCli(["smoke", "--expect", "1.2.3", "--dry-run"]);
    assert.equal(code, 0);
    assert.ok(stdout.includes("dry-run smoke 1.2.3"));
  });

  test("an invalid argument exits 2 with a controlled message only", async () => {
    for (const argv of [["deploy"], ["smoke", "--expect", "nope"]]) {
      const { code, stderr } = await spawnCli(argv);
      assert.equal(code, 2, JSON.stringify(argv));
      assert.ok(!/^\s+at /m.test(stderr), "no stack trace");
      assert.ok(!stderr.includes("deploy"), "no argv echo");
      assert.ok(!stderr.includes("nope"), "no argv echo");
    }
  });
});

/**
 * SIGHUP regression at the real entry point (`main`): drives the exact
 * signal listeners the entry registers and its own AbortController, with
 * injected effects only — no real operation, SSH or network. A manual
 * AbortSignal is never passed to `runPrd`: the abort always comes from the
 * entry's own controller. The captured listeners are invoked directly
 * instead of emitting OS signal events: native `process.kill(pid, "SIGHUP")`
 * is unavailable on this platform (ENOSYS), and `process.emit` of signal
 * events proved non-deterministic under `bun test` in the full-file context
 * (the suite exited 130 after green runs); the captured listener is the
 * real dispatcher closure `main` installed. Windows and Linux gates use
 * this headless dispatch; native OS signal delivery is not exercised.
 */
describe("entry signal dispatch (SIGHUP regression)", () => {
  function waitUntil(predicate: () => boolean, label: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const tick = (): void => {
        if (predicate()) {
          resolve();
          return;
        }
        if (Date.now() - started > 2000) {
          reject(new Error(`timed out waiting for ${label}`));
          return;
        }
        setTimeout(tick, 1);
      };
      tick();
    });
  }

  /**
   * Runs the real entry (`main`) while capturing the signal listeners it
   * registers; restores `process.on`/`process.removeListener` once the
   * entry settles. Invoking a captured listener exercises the real
   * abort/cleanup chain without emitting an OS signal event.
   */
  function entryWithCapturedSignals(
    signals: Record<string, unknown>,
    argv: readonly string[],
    deps: CliDependencies,
  ): Promise<void> {
    const realOn = process.on.bind(process) as (
      event: string,
      listener: (...listenerArgs: unknown[]) => void,
    ) => unknown;
    const realRemoveListener = process.removeListener.bind(process) as (
      event: string,
      listener: (...listenerArgs: unknown[]) => void,
    ) => unknown;
    const capture = (event: string, listener: (...listenerArgs: unknown[]) => void): unknown => {
      if (event === "SIGHUP" || event === "SIGINT" || event === "SIGTERM") {
        signals[event] = listener;
      }
      return realOn(event, listener);
    };
    const remove = (event: string, listener: (...listenerArgs: unknown[]) => void): unknown => {
      delete signals[event];
      return realRemoveListener(event, listener);
    };
    const p = process as unknown as { on: typeof capture; removeListener: typeof remove };
    p.on = capture;
    p.removeListener = remove;
    return main(argv, deps).finally(() => {
      p.on = realOn;
      p.removeListener = realRemoveListener;
    });
  }

  /** A smoke session whose lifecycle is observable; `holdClose` parks cleanup. */
  function fakeSmokeSession(
    events: string[],
    options: { holdClose?: boolean } = {},
  ): { session: ProductionSession; releaseClose: () => void } {
    let releaseClose: () => void = () => {};
    const closeGate: Promise<void> = new Promise<void>((resolve) => {
      releaseClose = resolve;
    });
    const session: ProductionSession = {
      config: {
        nodeHost: "127.0.0.1",
        baoAddress: "127.0.0.1",
        tokenFile: "/tmp/prd-sighup-test-token",
        baoPort: 8200,
      },
      kv: async () => ({ EDGER_API_KEY: "test-key", EDGER_URL: "https://pinar.dev" }),
      redact: (text: string) => text,
      close: async () => {
        events.push("close-started");
        await closeGate;
        events.push("closed");
      },
    };
    if (!options.holdClose) releaseClose();
    return { session, releaseClose };
  }

  /** Hangs at the fetcher until the operation's signal aborts it. */
  function hangingFetcher(events: string[]): HttpFetcher {
    return (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
      new Promise<Response>((_resolve, reject) => {
        events.push("fetch");
        const signal = init?.signal;
        if (signal === undefined || signal === null) return;
        const onAbort = (): void => {
          reject(new DOMException("Aborted", "AbortError"));
        };
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      });
  }

  test("first SIGHUP reaches the entry's abort and the operation cleanup; exit 129", async () => {
    const events: string[] = [];
    const logs: string[] = [];
    const signals: Record<string, unknown> = {};
    const { session } = fakeSmokeSession(events);
    const baselineHup = process.listenerCount("SIGHUP");
    const savedExitCode = process.exitCode;
    try {
      const done = entryWithCapturedSignals(signals, ["smoke"], {
        platform: "linux",
        openSession: async () => {
          events.push("opened");
          return session;
        },
        fetcher: hangingFetcher(events),
        log: (message: string) => logs.push(message),
        error: () => {},
      });
      // The operation started and is in flight before the signal lands.
      await waitUntil(() => events.includes("opened"), "session open");
      await waitUntil(() => events.includes("fetch"), "fetch start");
      for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        assert.equal(typeof signals[name], "function", `the entry registered a real ${name} listener`);
      }
      (signals["SIGHUP"] as () => void)(); // the listener main registered: the real dispatcher
      await done;
      assert.equal(process.exitCode, 129, "SIGHUP maps to 129 through the operation layer");
      assert.deepEqual(events, ["opened", "fetch", "close-started", "closed"], "open -> abort -> finally cleanup order");
      assert.ok(logs.includes("interrupted"), "the operation layer reports the interrupt");
      assert.equal(process.listenerCount("SIGHUP"), baselineHup, "the entry's listeners do not leak");
    } finally {
      // Bun's exitCode setter ignores `undefined`, so a prior `undefined` is
      // restored as 0.
      process.exitCode = savedExitCode === undefined ? 0 : savedExitCode;
    }
  });

  test("a second signal during cleanup force-exits: SIGHUP 129, SIGINT 130, SIGTERM 143", async () => {
    const events: string[] = [];
    const signals: Record<string, unknown> = {};
    const { session, releaseClose } = fakeSmokeSession(events, { holdClose: true });
    const forced: number[] = [];
    const realExit: typeof process.exit = process.exit;
    process.exit = ((code?: number): void => {
      forced.push(code === undefined ? -1 : code);
    }) as unknown as typeof process.exit;
    const savedExitCode = process.exitCode;
    try {
      const done = entryWithCapturedSignals(signals, ["smoke"], {
        platform: "linux",
        openSession: async () => {
          events.push("opened");
          return session;
        },
        fetcher: hangingFetcher(events),
        log: () => {},
        error: () => {},
      });
      await waitUntil(() => events.includes("fetch"), "fetch start");
      (signals["SIGINT"] as () => void)(); // first signal: graceful abort
      // Cleanup is in progress (the session close is held) before the second.
      await waitUntil(() => events.includes("close-started"), "cleanup in progress");
      (signals["SIGHUP"] as () => void)();
      (signals["SIGINT"] as () => void)();
      (signals["SIGTERM"] as () => void)();
      assert.deepEqual(forced, [129, 130, 143], "second-signal exit codes");
      releaseClose();
      await done;
    } finally {
      process.exit = realExit;
      releaseClose();
      process.exitCode = savedExitCode === undefined ? 0 : savedExitCode;
    }
  });
});
