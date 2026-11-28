/**
 * Focused tests for the production transport foundation. Everything is
 * driven by injected fixtures (fake runner/fetch, synthetic credentials);
 * the only real processes are bounded local children proving the native
 * runner's env filtering, timeout, budget, abort/stop and stdin wiring,
 * plus the ephemeral loopback listener of the port-check test.
 * No network, no live SSH/WSL/OpenBao.
 */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { describe, test } from "node:test";
import {
  ENV_GROUPS,
  PrdError,
  type HttpFetcher,
  type ManagedProcess,
  type ProductionConfig,
  type ProductionSession,
  type ProcessResult,
  type ProcessRunner,
  type ProcessSpec,
  type SessionOptions,
  type VaultGroup,
} from "./contracts";
import {
  CHILD_OUTPUT_BUDGET,
  READINESS_ATTEMPTS,
  TUNNEL_TIMEOUT_MS,
  createProcessRunner,
  createSqldFetch,
  defaultCheckPortFree,
  openProductionSession,
  readProductionConfig,
  redactValues,
  safeChildEnvironment,
  type CheckPortFree,
} from "./transport";

const TOKEN = "fixture-bao-token-000000000000000000000000";
const API_KEY = "fixture-edger-key-000000000000000000";

function validConfig(): ProductionConfig {
  return {
    nodeHost: "prod-node.example",
    sqldNodeHost: "prod-node.example",
    baoAddress: "http://10.0.0.10:8200",
    tokenFile: "/run/secrets/bao.token",
    baoPort: 18200,
    sqldPort: 18433,
    sqldNamespace: "edger",
    sqldService: "pinar-prd",
    sqldHost: "pinar-prd.localhost",
  };
}

function validEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PINAR_NODE_HOST: "prod-node.example",
    PINAR_BAO_ADDR: "http://10.0.0.10:8200",
    PINAR_BAO_TOKEN_FILE: "/run/secrets/bao.token",
    ...overrides,
  };
}

interface FetchCall {
  body?: string | null;
  headers?: Record<string, string>;
  init?: RequestInit;
  input?: RequestInfo | URL;
  method?: string;
  signal?: AbortSignal;
  url: string;
}

type FetchResponse =
  | { body?: string | ReadableStream; status?: number }
  | { error: string }
  | { raw: Response }
  | undefined;

class FakeFetch {
  calls: FetchCall[] = [];
  fetcher: HttpFetcher;
  respond: (url: string) => FetchResponse;
  private delayMs: number;
  constructor(respond?: (url: string) => FetchResponse, options: { delayMs?: number } = {}) {
    this.respond = respond ?? (() => undefined);
    this.delayMs = options.delayMs ?? 0;
    this.fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      const signal =
        init?.signal ?? (typeof input === "string" || input instanceof URL ? undefined : input.signal);
      this.calls.push({ init, input, signal, url });
      if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
      if (signal?.aborted) throw new Error("fetch aborted");
      const response = this.respond(url);
      if (response === undefined) throw new Error(`unexpected fetch: ${url}`);
      if ("raw" in response) return response.raw;
      if ("error" in response) throw new Error(response.error);
      return new Response(response.body ?? "", { status: response.status ?? 200 });
    };
  }
}

class FakeRunner implements ProcessRunner {
  started: { settle: (result: ProcessResult) => void; settleError: (error: Error) => void; spec: ProcessSpec; stopped: boolean }[] = [];
  specs: ProcessSpec[] = [];
  constructor(private token: { code?: number; stdout?: string } = {}) {}
  run(spec: ProcessSpec): Promise<ProcessResult> {
    this.specs.push(spec);
    const program = spec.args[spec.args.length - 1] ?? "";
    if (spec.command === "ssh" && program.includes("cat --")) {
      const code = this.token.code ?? 0;
      return Promise.resolve({
        code,
        stderr: "",
        stdout: code === 0 ? (this.token.stdout ?? `${TOKEN}\n`) : "",
      });
    }
    return Promise.reject(new Error(`unexpected run spec: ${spec.command}`));
  }
  start(spec: ProcessSpec): ManagedProcess {
    this.specs.push(spec);
    const entry = { settle: (_result: ProcessResult) => {}, settleError: (_error: Error) => {}, spec, stopped: false };
    this.started.push(entry);
    const result = new Promise<ProcessResult>((resolve, reject) => {
      entry.settle = resolve;
      entry.settleError = reject;
    });
    return {
      result,
      stop: async () => {
        if (entry.stopped) return;
        entry.stopped = true;
        entry.settleError(new PrdError("process stopped"));
      },
    };
  }
}

/** Polls a condition (test-only, bounded); the tunnel start is synchronous but the test must not assume event-loop order. */
async function until(condition: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error(`timed out waiting for: ${label}`);
}

function open(
  config: ProductionConfig,
  runner: FakeRunner,
  fetcher: FakeFetch,
  options: { sleeps?: number[]; signal?: AbortSignal; sqld?: boolean; checkPortFree?: CheckPortFree } = {},
): Promise<ProductionSession> {
  // The tests must not depend on the machine's ports: the default port
  // check is replaced by a fixture unless a test asks for the real
  // default (defaultCheckPortFree).
  const sessionOptions: SessionOptions & { checkPortFree?: CheckPortFree } = {
    fetcher: fetcher.fetcher,
    runner,
    sleep: async (ms: number) => {
      options.sleeps?.push(ms);
    },
    checkPortFree: options.checkPortFree ?? (async () => true),
  };
  if (options.signal !== undefined) sessionOptions.signal = options.signal;
  if (options.sqld !== undefined) sessionOptions.sqld = options.sqld;
  return openProductionSession(config, sessionOptions);
}

const SSH_OPTS_PREFIX = ["-T", "-o", "ForwardAgent=no", "-o", "BatchMode=yes"];

describe("readProductionConfig", () => {
  test("defaults: ports, namespace, service and host come from the contract", () => {
    const config = readProductionConfig(validEnv());
    assert.deepEqual(config, validConfig());
  });

  test("sqldNodeHost: defaults to the validated nodeHost", () => {
    // Mutation captured: removing the resolved nodeHost fallback.
    const config = readProductionConfig(validEnv());
    assert.equal(config.sqldNodeHost, config.nodeHost);
  });

  test("sqldNodeHost: explicit destination preserves the Bao node", () => {
    // Mutation captured: ignoring PINAR_SQLD_NODE_HOST.
    const config = readProductionConfig(validEnv({ PINAR_SQLD_NODE_HOST: "sqld-node.example" }));
    assert.equal(config.sqldNodeHost, "sqld-node.example");
    assert.equal(config.nodeHost, "prod-node.example");
  });

  test("sqldNodeHost: empty, option-like, injection-shaped and control values are rejected", () => {
    // Mutation captured: removing PINAR_SQLD_NODE_HOST validation.
    const hostile = [
      "",
      "-",
      "-o",
      "root@",
      "@host",
      "roo t@host",
      "root@host with space",
      "root@host.example; rm -rf /",
      "root@host.example$(reboot)",
      "root@host:2222",
      "root@host\n",
      "root@host\r",
      "root@ho st",
      "root@-bad",
      "root@host..x",
      "root@host\n\x00x",
    ];
    for (const value of hostile) {
      assert.throws(
        () => readProductionConfig(validEnv({ PINAR_SQLD_NODE_HOST: value })),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.ok(error.message.startsWith("PINAR_SQLD_NODE_HOST "));
          const expected = value === ""
            ? "PINAR_SQLD_NODE_HOST must not be empty"
            : "PINAR_SQLD_NODE_HOST must be a plain SSH destination (host or user@host)";
          // Exact controlled text also covers inputs such as "@host", which
          // already occur in the fixed expectation's "user@host" example.
          assert.equal(error.message, expected);
          if (value !== "" && !expected.includes(value)) assert.ok(!error.message.includes(value));
          return true;
        },
      );
    }
  });

  test("options: explicit ports, namespace, service, host, kubeconfig and distro", () => {
    const config = readProductionConfig(
      validEnv({
        PINAR_BAO_FORWARD_PORT: "19000",
        PINAR_BAO_TOKEN_FILE: "/home/op/.token",
        PINAR_KUBECONFIG: "/etc/rancher/k3s/k3s.yaml",
        PINAR_SQLD_FORWARD_PORT: "19001",
        PINAR_SQLD_HOST: "db.pinar-prd.localhost",
        PINAR_SQLD_NAMESPACE: "prod",
        PINAR_SQLD_SERVICE: "pinar-db",
        PINAR_WSL_DISTRO: "Ubuntu-22.04",
      }),
    );
    assert.equal(config.baoPort, 19000);
    assert.equal(config.sqldPort, 19001);
    assert.equal(config.sqldNamespace, "prod");
    assert.equal(config.sqldService, "pinar-db");
    assert.equal(config.sqldHost, "db.pinar-prd.localhost");
    assert.equal(config.kubeconfig, "/etc/rancher/k3s/k3s.yaml");
    assert.equal(config.wslDistro, "Ubuntu-22.04");
  });

  test("required values: each one missing or empty is rejected with controlled text", () => {
    for (const name of ["PINAR_NODE_HOST", "PINAR_BAO_ADDR", "PINAR_BAO_TOKEN_FILE"] as const) {
      const env = validEnv();
      delete env[name];
      assert.throws(() => readProductionConfig(env), PrdError);
      env[name] = "";
      assert.throws(() => readProductionConfig(env), PrdError);
    }
  });

  test("nodeHost: option-like, injection-shaped and control values are rejected", () => {
    const hostile = [
      "",
      "-",
      "-o",
      "root@",
      "@host",
      "roo t@host",
      "root@host with space",
      "root@1.2.3.4; rm -rf /",
      "root@1.2.3.4$(reboot)",
      "root@host:2222",
      "root@host\n",
      "root@host\r",
      "root@ho st",
      "root@-bad",
      "root@host..x",
      "root@host\n\x00x",
    ];
    for (const value of hostile) {
      assert.throws(
        () => readProductionConfig(validEnv({ PINAR_NODE_HOST: value })),
        PrdError,
        `expected ${JSON.stringify(value)} to be rejected`,
      );
    }
  });

  test("baoAddress: non-http(s), userinfo, path/query/hash and bad ports are rejected", () => {
    const hostile = [
      "ssh://10.0.0.10:8200",
      "file:///token",
      "not a url",
      "http://user:pass@10.0.0.10:8200",
      "http://10.0.0.10:8200/path",
      "http://10.0.0.10:8200?x=1",
      "http://10.0.0.10:8200#frag",
      "http://*.example:8200",
      "http://-bad.example:8200",
      "http://10.0.0.10:99999",
      "https://10.0.0.10:8200 extra",
    ];
    for (const value of hostile) {
      assert.throws(
        () => readProductionConfig(validEnv({ PINAR_BAO_ADDR: value })),
        PrdError,
        `expected ${JSON.stringify(value)} to be rejected`,
      );
    }
    // The remote origin's own port is unconstrained by the local forward
    // band (a node-side Bao on port 80 is a valid forward target).
    assert.doesNotThrow(() =>
      readProductionConfig(validEnv({ PINAR_BAO_ADDR: "http://10.0.0.10:80" })),
    );
    // https is a valid origin shape (direct access, no tunnel).
    assert.doesNotThrow(() =>
      readProductionConfig(validEnv({ PINAR_BAO_ADDR: "https://bao.prod.example:8200" })),
    );
  });

  test("tokenFile/kubeconfig: relative, windows, whitespace and control values are rejected", () => {
    for (const value of [
      "relative/path",
      "C:\\secrets\\token",
      "/root/token with space",
      "/root/token\n",
      "/root/t\x00oken",
      "-/token",
    ]) {
      assert.throws(
        () => readProductionConfig(validEnv({ PINAR_BAO_TOKEN_FILE: value })),
        PrdError,
        `expected ${JSON.stringify(value)} to be rejected`,
      );
    }
    assert.throws(
      () => readProductionConfig(validEnv({ PINAR_KUBECONFIG: "relative/kubeconfig" })),
      PrdError,
    );
  });

  test("ports: below/above range, non-integer, forbidden band and duplicates are rejected", () => {
    const badPorts: Array<[string, string]> = [
      ["PINAR_BAO_FORWARD_PORT", "80"],
      ["PINAR_BAO_FORWARD_PORT", "70000"],
      ["PINAR_BAO_FORWARD_PORT", "17373"],
      ["PINAR_BAO_FORWARD_PORT", "17384"],
      ["PINAR_BAO_FORWARD_PORT", "18200.5"],
      ["PINAR_BAO_FORWARD_PORT", "-1"],
      ["PINAR_BAO_FORWARD_PORT", "abc"],
      ["PINAR_SQLD_FORWARD_PORT", "17380"],
    ];
    for (const [name, value] of badPorts) {
      assert.throws(
        () => readProductionConfig(validEnv({ [name]: value })),
        PrdError,
        `expected ${name}=${value} to be rejected`,
      );
    }
    // Distinctness across the two forward ports.
    assert.throws(
      () =>
        readProductionConfig(
          validEnv({ PINAR_BAO_FORWARD_PORT: "18433", PINAR_SQLD_FORWARD_PORT: "18433" }),
        ),
      PrdError,
    );
    // An explicit empty optional port is a usage error, not a silent default.
    assert.throws(() => readProductionConfig(validEnv({ PINAR_BAO_FORWARD_PORT: "" })), PrdError);
    // Just outside the forbidden band is fine.
    assert.doesNotThrow(() =>
      readProductionConfig(validEnv({ PINAR_SQLD_FORWARD_PORT: "17385" })),
    );
    assert.doesNotThrow(() =>
      readProductionConfig(validEnv({ PINAR_SQLD_FORWARD_PORT: "17372" })),
    );
  });

  test("sqld labels/host and wsl distro: hostile shapes are rejected", () => {
    const cases: Array<[string, string]> = [
      ["PINAR_SQLD_NAMESPACE", "Edger"],
      ["PINAR_SQLD_NAMESPACE", "edger_ns"],
      ["PINAR_SQLD_NAMESPACE", "edger;rm"],
      ["PINAR_SQLD_NAMESPACE", "a".repeat(64)],
      ["PINAR_SQLD_SERVICE", "pinar-prd!"],
      ["PINAR_SQLD_SERVICE", "pinar-prd\n"],
      ["PINAR_SQLD_HOST", "pinar-prd.example.com"],
      ["PINAR_SQLD_HOST", "localhost"],
      ["PINAR_SQLD_HOST", "pinar-prd.localhost:8443"],
      ["PINAR_SQLD_HOST", "PINAR-PRD.LOCALHOST"],
      ["PINAR_SQLD_HOST", "pinar-prd.localhost.evil.com"],
      ["PINAR_WSL_DISTRO", "-distro"],
      ["PINAR_WSL_DISTRO", "- distro"],
      ["PINAR_WSL_DISTRO", "\u0000distro"],
      ["PINAR_WSL_DISTRO", "distro\u007F"],
      ["PINAR_WSL_DISTRO", "   "],
      ["PINAR_WSL_DISTRO", ""],
    ];
    for (const [name, value] of cases) {
      assert.throws(
        () => readProductionConfig(validEnv({ [name]: value })),
        PrdError,
        `expected ${name}=${JSON.stringify(value)} to be rejected`,
      );
    }
  });

  test("wsl distro: names with spaces are a single argv item, accepted verbatim", () => {
    for (const value of ["Ubuntu 22.04", "Ubuntu;rm", "My Distro v2"]) {
      const config = readProductionConfig(validEnv({ PINAR_WSL_DISTRO: value }));
      assert.equal(config.wslDistro, value, `${JSON.stringify(value)} must be accepted verbatim`);
    }
  });
});

describe("safeChildEnvironment", () => {
  test("keeps OS/runtime basics, locale and the local SSH agent metadata", () => {
    const env: NodeJS.ProcessEnv = {
      APPDATA: "c:\\app",
      BUN_INSTALL: "c:\\bun",
      COMSPEC: "c:\\windows\\system32\\cmd.exe",
      HOME: "c:\\u",
      LANG: "en_US.UTF-8",
      LC_ALL: "pt_BR.UTF-8",
      LOCALAPPDATA: "c:\\local",
      PATH: "c:\\bin",
      PATHEXT: ".EXE;.CMD",
      SSH_AGENT_PID: "4242",
      SSH_AUTH_SOCK: "/tmp/fixture-agent.sock",
      SystemRoot: "c:\\windows",
      TEMP: "c:\\temp",
      TERM: "xterm-256color",
      TMP: "c:\\temp",
      USERPROFILE: "c:\\u",
      WINDIR: "c:\\windows",
    };
    const out = safeChildEnvironment(env);
    assert.deepEqual(out, env);
  });

  test("drops BAO/API tokens, NODE/BUN options and arbitrary ambient values", () => {
    const env: NodeJS.ProcessEnv = {
      AI_API_KEY: "fixture-ai-key-00000000",
      API_KEY: "fixture-api-key-00000000",
      BAO_ROOT_TOKEN: "fixture-bao-root-00000000",
      BAO_TOKEN: "fixture-bao-token-00000000",
      BUN_OPTIONS: "--preload=/x",
      DATABASE_AUTH_TOKEN: "fixture-db-token-000000",
      EDGER_API_KEY: "fixture-edger-key-00000000",
      HOME: "c:\\u",
      NODE_OPTIONS: "--require=/x",
      PATH: "c:\\bin",
      STRIPE_SECRET_KEY: "sk_live_fixture_00000000",
      X_ARBITRARY: "value",
    };
    const out = safeChildEnvironment(env);
    assert.deepEqual(out, { HOME: "c:\\u", PATH: "c:\\bin" });
    for (const value of [
      "fixture-ai-key-00000000",
      "fixture-bao-root-00000000",
      "fixture-db-token-000000",
      "fixture-edger-key-00000000",
    ]) {
      assert.ok(!JSON.stringify(out).includes(value), `${value} must not survive`);
    }
  });

  test("the input env object is not mutated", () => {
    const env: NodeJS.ProcessEnv = { BAO_TOKEN: "fixture-bao-token-00000000", PATH: "c:\\bin" };
    const before = { ...env };
    const out = safeChildEnvironment(env);
    assert.deepEqual(env, before);
    assert.notEqual(out, env);
    assert.deepEqual(Object.keys(out), ["PATH"]);
  });
});

describe("createProcessRunner (native, bounded local children)", () => {
  const EXEC = process.execPath;

  test("agent metadata survives, synthetic credential values stay absent", async () => {
    const runner = createProcessRunner({
      BAO_ROOT_TOKEN: "fixture-bao-secret-00000000",
      BUN_OPTIONS: "--preload=/x",
      EDGER_API_KEY: "fixture-edger-secret-00000000",
      LANG: "fixture-lang",
      LC_ALL: "fixture-lc",
      MARKER: "ambient",
      NODE_OPTIONS: "--require=/x",
      SSH_AGENT_PID: "4242",
      SSH_AUTH_SOCK: "/tmp/fixture-agent.sock",
      SSH_KNOWN_HOSTS: "/etc/ssh/ssh_known_hosts",
    });
    const script =
      'console.log([process.env.MARKER ?? "-", process.env.BAO_ROOT_TOKEN ?? "-", process.env' +
      '.EDGER_API_KEY ?? "-", process.env.NODE_OPTIONS ?? "-", process.env.LANG ?? "-", process.env' +
      '.LC_ALL ?? "-", process.env.SSH_AUTH_SOCK ?? "-", process.env.SSH_AGENT_PID ?? "-", process.env' +
      '.SSH_KNOWN_HOSTS ?? "-"].join(","))';
    const result = await runner.run({
      args: ["-e", script],
      command: EXEC,
      timeoutMs: 20000,
    });
    assert.equal(result.code, 0);
    // MARKER, BAO token, EDGER key, NODE_OPTIONS and known-hosts are
    // filtered; LANG, LC_* and the SSH agent socket/PID metadata survive.
    assert.equal(
      result.stdout.trim(),
      "-,-,-,-,fixture-lang,fixture-lc,/tmp/fixture-agent.sock,4242,-",
    );
    assert.ok(!result.stdout.includes("fixture-bao-secret"));
    assert.ok(!result.stdout.includes("fixture-edger-secret"));
    assert.ok(!result.stdout.includes("ambient"));
  });

  test("no local shell: argv is passed through literally", async () => {
    const runner = createProcessRunner({});
    const result = await runner.run({
      args: ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", "a b", "$(echo pwned); rm -rf /"],
      command: EXEC,
      timeoutMs: 20000,
    });
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.stdout.trim()), ["a b", "$(echo pwned); rm -rf /"]);
  });

  test("bounded timeout reaps the child with a controlled error", async () => {
    const runner = createProcessRunner({});
    const startedAt = Date.now();
    await assert.rejects(
      runner.run({
        args: ["-e", "setTimeout(() => {}, 30000)"],
        command: EXEC,
        timeoutMs: 300,
      }),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /process timed out/);
        return true;
      },
    );
    assert.ok(Date.now() - startedAt < 5000, "the timeout must be bounded, not 30s");
  });

  test("over-budget output fails the run and reaps the child", async () => {
    const runner = createProcessRunner({});
    await assert.rejects(
      runner.run({
        args: ["-e", `process.stdout.write("a".repeat(${CHILD_OUTPUT_BUDGET * 2}))`],
        command: EXEC,
        timeoutMs: 20000,
      }),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /capture budget/);
        return true;
      },
    );
  });

  test("abort mid-run kills the child with a controlled error", async () => {
    const runner = createProcessRunner({});
    const controller = new AbortController();
    const pending = runner.run({
      args: ["-e", "setTimeout(() => {}, 30000)"],
      command: EXEC,
      signal: controller.signal,
      timeoutMs: 30000,
    });
    setTimeout(() => controller.abort(), 100);
    await assert.rejects(pending, (error: unknown) => {
      assert.ok(error instanceof PrdError);
      assert.match(error.message, /process aborted/);
      return true;
    });
  });

  test("an already-aborted signal fails before spawn", async () => {
    const runner = createProcessRunner({});
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      runner.run({
        args: ["-e", "setTimeout(() => {}, 30000)"],
        command: EXEC,
        signal: controller.signal,
        timeoutMs: 30000,
      }),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /aborted before start/);
        return true;
      },
    );
  });

  test("stop() reaps the child by handle; result and stop settle, stop is idempotent", async () => {
    const runner = createProcessRunner({});
    const managed = runner.start({
      args: ["-e", "setTimeout(() => {}, 30000)"],
      command: EXEC,
      timeoutMs: 60000,
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const first = managed.stop();
    const second = managed.stop();
    await assert.rejects(managed.result, (error: unknown) => {
      assert.ok(error instanceof PrdError);
      assert.match(error.message, /process stopped/);
      return true;
    });
    await first;
    await second;
  });

  test("spec.stdin is delivered to the child", async () => {
    const runner = createProcessRunner({});
    const script =
      "let b='';process.stdin.on('data',d=>b+=d);process.stdin.on('end',()=>{process.stdout.write(b);process.exit(0)})";
    const result = await runner.run({
      args: ["-e", script],
      command: EXEC,
      stdin: "fixture-stdin-payload-000000",
      timeoutMs: 20000,
    });
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "fixture-stdin-payload-000000");
  });

  test("complete small stdout/stderr emitted just before exit are captured whole (no exit-before-pipe resolution)", async () => {
    const runner = createProcessRunner({});
    const tail = "tail-marker-0001";
    // A single large write plus a final line: the `exit` event can fire
    // before the pipes finish flushing; the result must hold the full data.
    const script = [
      `const out="O".repeat(16384)+"\\n"+${JSON.stringify(tail)};`,
      `const err="E".repeat(8192)+"\\n"+${JSON.stringify(tail + "-err")};`,
      "process.stdout.write(out);",
      "process.stderr.write(err);",
      "process.exit(0);",
    ].join(";");
    const result = await runner.run({
      args: ["-e", script],
      command: EXEC,
      timeoutMs: 10000,
    });
    assert.equal(result.code, 0);
    assert.equal(result.stdout, `${"O".repeat(16384)}\n${tail}`);
    assert.equal(result.stderr, `${"E".repeat(8192)}\n${tail}-err`);
  });
});

describe("createSqldFetch", () => {
  function capturingFetch(calls: FetchCall[]): HttpFetcher {
    return async (input: RequestInfo | URL, init?: RequestInit) => {
      const request =
        typeof input === "string" || input instanceof URL ? new Request(input, init) : input;
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => {
        headers[key] = value;
      });
      let body: string | null = null;
      if (request.body !== null) {
        body = await request.clone().text();
      }
      calls.push({ body, headers, method: request.method, signal: request.signal, url: request.url });
      return new Response("{}", { status: 200 });
    };
  }

  test("a libsql-style Request is rewritten to loopback with the authority preserved", async () => {
    const calls: FetchCall[] = [];
    const { fetcher, url } = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(calls));
    assert.equal(url, "http://pinar-prd.localhost:18433");
    const outgoing = new Request("http://pinar-prd.localhost:18433/v2/pipeline", {
      body: JSON.stringify({ requests: [{ type: "execute" }] }),
      headers: { authorization: `Bearer ${API_KEY}`, "content-type": "application/json" },
      method: "POST",
    });
    await fetcher(outgoing);
    assert.equal(calls.length, 1);
    const call = calls[0]!;
    assert.equal(call.url, "http://127.0.0.1:18433/v2/pipeline");
    assert.equal(call.headers?.["host"], "pinar-prd.localhost:18433");
    assert.equal(call.headers?.["authorization"], `Bearer ${API_KEY}`);
    assert.equal(call.headers?.["content-type"], "application/json");
    assert.equal(call.body, JSON.stringify({ requests: [{ type: "execute" }] }));
  });

  test("string inputs keep method, query, headers and body; redirect is forced manual", async () => {
    const calls: FetchCall[] = [];
    const { fetcher } = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(calls));
    await fetcher("http://pinar-prd.localhost:18433/v2/pipeline?verbose=true", {
      body: "body-data-0000",
      headers: { authorization: `Bearer ${API_KEY}` },
      method: "POST",
      redirect: "follow",
    });
    const call = calls[0]!;
    assert.equal(call.url, "http://127.0.0.1:18433/v2/pipeline?verbose=true");
    assert.equal(call.headers?.["host"], "pinar-prd.localhost:18433");
    assert.equal(call.headers?.["authorization"], `Bearer ${API_KEY}`);
    assert.equal(call.body, "body-data-0000");
  });

  test("unexpected target authorities are refused before the fetcher runs", async () => {
    const calls: FetchCall[] = [];
    const { fetcher } = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(calls));
    const hostile = [
      "http://127.0.0.1:18433/v2/pipeline",
      "http://pinar-prd.localhost:9999/v2/pipeline",
      "http://other-service.localhost:18433/v2/pipeline",
      "https://pinar-prd.localhost:18433/v2/pipeline",
      "http://pinar-prd.example.com:18433/v2/pipeline",
    ];
    for (const target of hostile) {
      await assert.rejects(fetcher(target), (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /unexpected target authority/);
        return true;
      });
    }
    assert.equal(calls.length, 0, "the underlying fetcher must never see a refused target");
  });

  test("protocol-relative and backslash path targets are refused; percent-encoding stays on loopback", async () => {
    const calls: FetchCall[] = [];
    const { fetcher } = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(calls));
    // `//host` paths are protocol-relative and a backslash normalizes to
    // `/` in the http path: both would escape the loopback host in a
    // relative-URL build.
    for (const path of ["//attacker.example/v3/pipeline", "/\\attacker.example/v3/pipeline"]) {
      await assert.rejects(fetcher(`http://pinar-prd.localhost:18433${path}`), (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /unexpected target authority/);
        return true;
      });
    }
    assert.equal(calls.length, 0, "the underlying fetcher must never see a refused target");
    // Percent-encoding is opaque to the parser: the target stays on loopback.
    await fetcher("http://pinar-prd.localhost:18433/%2F%2Fattacker.example/x");
    assert.equal(calls[0]?.url, "http://127.0.0.1:18433/%2F%2Fattacker.example/x");
    assert.equal(calls[0]?.headers?.["host"], "pinar-prd.localhost:18433");
    // A normal path is rewritten to loopback exactly as before.
    await fetcher("http://pinar-prd.localhost:18433/v2/pipeline?verbose=1");
    assert.equal(calls[1]?.url, "http://127.0.0.1:18433/v2/pipeline?verbose=1");
    assert.equal(calls[1]?.headers?.["host"], "pinar-prd.localhost:18433");
  });

  test("invalid host or port at creation is rejected", () => {
    const fetcher: HttpFetcher = async () => new Response("", { status: 200 });
    assert.throws(() => createSqldFetch("pinar-prd.example.com", 18433, fetcher), PrdError);
    assert.throws(() => createSqldFetch("pinar-prd.localhost", 80, fetcher), PrdError);
  });

  test("abort signals propagate to the forwarded request", async () => {
    const calls: FetchCall[] = [];
    const controller = new AbortController();
    const { fetcher } = createSqldFetch(
      "pinar-prd.localhost",
      18433,
      capturingFetch(calls),
      controller.signal,
    );
    await fetcher("http://pinar-prd.localhost:18433/v2/pipeline");
    // A plain Request carries its own fresh signal, so the forwarded request
    // gets the combined signal; aborting either one aborts the request.
    assert.notEqual(calls[0]?.signal, undefined);
    assert.equal(calls[0]?.signal?.aborted, false);
    const outgoing = new Request("http://pinar-prd.localhost:18433/v2/pipeline", {
      method: "POST",
    });
    await fetcher(outgoing);
    assert.notEqual(calls[1]?.signal, undefined);
    assert.equal(calls[1]?.signal?.aborted, false);
    controller.abort();
    assert.equal(calls[1]?.signal?.aborted, true, "aborting the session signal aborts the request");
  });

  test("Request input honors RequestInit overrides (method, body, headers, signal) like native fetch", async () => {
    const calls: FetchCall[] = [];
    const sessionController = new AbortController();
    const requestController = new AbortController();
    const { fetcher } = createSqldFetch(
      "pinar-prd.localhost",
      18433,
      capturingFetch(calls),
      sessionController.signal,
    );
    const outgoing = new Request("http://pinar-prd.localhost:18433/v2/pipeline", {
      body: "original-body",
      headers: { "content-type": "text/plain", "x-orig": "a" },
      method: "POST",
      signal: requestController.signal,
    });
    await fetcher(outgoing, { body: "override-body", headers: { "x-added": "c", "x-orig": "b" } });
    const call = calls[0]!;
    assert.equal(call.url, "http://127.0.0.1:18433/v2/pipeline");
    assert.equal(call.headers?.["host"], "pinar-prd.localhost:18433");
    assert.equal(call.headers?.["x-orig"], "b", "init header present");
    assert.equal(call.headers?.["x-added"], "c", "init header present");
    assert.equal(call.headers?.["content-type"], undefined, "init headers replace the request headers");
    assert.equal(call.body, "override-body", "init body replaces the request body");
    assert.equal(call.method, "POST");
    assert.notEqual(call.signal, undefined);
    requestController.abort();
    assert.equal(call.signal?.aborted, true, "without init.signal the original request signal is kept");
    // No init body: the original request body is preserved.
    await fetcher(
      new Request("http://pinar-prd.localhost:18433/v2/pipeline", { body: "kept-body", method: "POST" }),
    );
    assert.equal(calls[1]?.body, "kept-body");
    // No init at all: the request passes through unchanged.
    await fetcher(new Request("http://pinar-prd.localhost:18433/v2/pipeline?verbose=1", { method: "GET" }));
    assert.equal(calls[2]?.url, "http://127.0.0.1:18433/v2/pipeline?verbose=1");
    assert.equal(calls[2]?.method, "GET");
    assert.equal(calls[2]?.body, null);
    // init method overrides the request method.
    await fetcher(new Request("http://pinar-prd.localhost:18433/v2/pipeline"), { body: "posted", method: "POST" });
    assert.equal(calls[3]?.method, "POST");
    assert.equal(calls[3]?.body, "posted");
    sessionController.abort();
    assert.equal(calls[3]?.signal?.aborted, true, "the session signal aborts the combined signal");
  });

  test("init headers REPLACE the request's headers, exactly like the native Request control", async () => {
    const calls: FetchCall[] = [];
    const { fetcher } = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(calls));
    const outgoing = new Request("http://pinar-prd.localhost:18433/v2/pipeline", {
      body: "original-body",
      headers: { authorization: `Bearer ${API_KEY}`, "x-original": "old" },
      method: "POST",
    });
    const init = { headers: { "x-replacement": "new" } };
    await fetcher(outgoing, init);
    const call = calls[0]!;
    // Native control: what `new Request(input, init)` really does.
    const nativeControl = new Request(outgoing, init);
    const nativeHeaders: Record<string, string> = {};
    nativeControl.headers.forEach((value, key) => {
      nativeHeaders[key] = value;
    });
    for (const [key, value] of Object.entries(nativeHeaders)) {
      assert.equal(call.headers?.[key], value, `the adapter must match the native control on ${key}`);
    }
    assert.equal(call.headers?.["x-replacement"], "new");
    assert.equal(call.headers?.["authorization"], undefined, "unrepeated Authorization is discarded");
    assert.equal(call.headers?.["x-original"], undefined, "unrepeated original header is discarded");
    assert.equal(call.body, "original-body", "no init body: the original body is preserved");
    assert.equal(call.method, "POST");
  });

  test("without init headers the request's own headers are preserved", async () => {
    const calls: FetchCall[] = [];
    const { fetcher } = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(calls));
    const outgoing = new Request("http://pinar-prd.localhost:18433/v2/pipeline", {
      body: "kept",
      headers: { authorization: `Bearer ${API_KEY}`, "x-own": "kept" },
      method: "POST",
    });
    await fetcher(outgoing, { method: "POST" });
    const call = calls[0]!;
    assert.equal(call.headers?.["authorization"], `Bearer ${API_KEY}`);
    assert.equal(call.headers?.["x-own"], "kept");
    assert.equal(call.body, "kept");
  });

  test("init.signal replaces the request's original signal, like native", async () => {
    const calls: FetchCall[] = [];
    const sessionController = new AbortController();
    const { fetcher } = createSqldFetch(
      "pinar-prd.localhost",
      18433,
      capturingFetch(calls),
      sessionController.signal,
    );
    const originalController = new AbortController();
    const initController = new AbortController();
    const outgoing = new Request("http://pinar-prd.localhost:18433/v2/pipeline", {
      method: "POST",
      signal: originalController.signal,
    });
    await fetcher(outgoing, { signal: initController.signal });
    const call = calls[0]!;
    assert.notEqual(call.signal, undefined);
    assert.equal(call.signal?.aborted, false);
    originalController.abort();
    assert.equal(call.signal?.aborted, false, "the replaced original signal no longer aborts the request");
    initController.abort();
    assert.equal(call.signal?.aborted, true, "init.signal aborts the request");
    // The session signal keeps aborting the combined signal even when
    // init carries its own signal.
    const secondCalls: FetchCall[] = [];
    const second = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(secondCalls), sessionController.signal);
    await second.fetcher(
      new Request("http://pinar-prd.localhost:18433/v2/pipeline", { method: "POST" }),
      { signal: new AbortController().signal },
    );
    sessionController.abort();
    assert.equal(secondCalls[0]?.signal?.aborted, true, "the session signal aborts the combined signal");
  });

  test("an already-aborted combined signal rejects before the backing fetcher runs", async () => {
    const calls: FetchCall[] = [];
    const controller = new AbortController();
    controller.abort();
    const { fetcher } = createSqldFetch("pinar-prd.localhost", 18433, capturingFetch(calls), controller.signal);
    await assert.rejects(
      fetcher(new Request("http://pinar-prd.localhost:18433/v2/pipeline", { body: "x", method: "POST" })),
      /sqld fetch aborted/,
    );
    assert.equal(calls.length, 0, "the backing fetcher must never see an aborted request");
  });
});

describe("openProductionSession", () => {
  const HEALTH = "http://127.0.0.1:18200/v1/sys/health";

  function baoFetch(fetcher: FakeFetch): void {
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      const match = url.match(
        /^http:\/\/127\.0\.0\.1:18200\/v1\/secret\/data\/apps\/pinar\/production\/([a-z-]+)$/,
      );
      if (match?.[1] === "database") {
        return {
          body: JSON.stringify({
            data: {
              data: {
                DATABASE_AUTH_TOKEN: "fixture-db-token-0000000000000000",
                DATABASE_URL: "https://pinar-prd.localhost:8443",
              },
            },
          }),
          status: 200,
        };
      }
      return { status: 404 };
    };
  }

  test("hostile config is rejected before any runner or fetch effect", async () => {
    // Mutation captured: removing sqldNodeHost revalidation before effects.
    const hostileConfigs: Array<[string, ProductionConfig]> = [
      ["option sqld node host", { ...validConfig(), sqldNodeHost: "-oProxyCommand=x" }],
      ["shell node host", { ...validConfig(), nodeHost: "root@1.2.3.4; rm -rf /" }],
      ["external sqld host", { ...validConfig(), sqldHost: "pinar-prd.example.com" }],
      ["bao address with path", { ...validConfig(), baoAddress: "http://10.0.0.10:8200/v1" }],
      ["forbidden port", { ...validConfig(), baoPort: 17380 }],
      ["duplicate ports", { ...validConfig(), sqldPort: 18200 }],
      ["relative token file", { ...validConfig(), tokenFile: "relative/token" }],
      ["injection namespace", { ...validConfig(), sqldNamespace: "edger;rm" }],
    ];
    for (const [label, config] of hostileConfigs) {
      const runner = new FakeRunner();
      const fetcher = new FakeFetch();
      await assert.rejects(open(config, runner, fetcher), PrdError, label);
      assert.equal(runner.specs.length, 0, `${label}: no child may be started`);
      assert.equal(runner.started.length, 0, `${label}: no forward may be started`);
      assert.equal(fetcher.calls.length, 0, `${label}: no fetch may happen`);
    }
  });

  test("an occupied local port refuses before any forward, token read or fetch (default check)", async () => {
    // A real listener on an ephemeral port, and the real default check.
    const holder = createServer();
    await new Promise<void>((resolve, reject) => {
      holder.once("error", reject);
      holder.listen({ port: 0, host: "127.0.0.1" }, resolve);
    });
    const address = holder.address();
    assert.ok(address !== null && typeof address === "object", "the holder must own a port");
    try {
      const config = { ...validConfig(), baoPort: address.port, sqldPort: 18433 };
      const runner = new FakeRunner();
      const fetcher = new FakeFetch();
      await assert.rejects(
        open(config, runner, fetcher, { checkPortFree: defaultCheckPortFree }),
        (error: unknown) => {
          assert.ok(error instanceof PrdError);
          assert.match(error.message, /local forward port is already in use/);
          return true;
        },
      );
      assert.equal(runner.specs.length, 0, "no process may be started");
      assert.equal(fetcher.calls.length, 0, "no fetch may happen");
    } finally {
      await new Promise<void>((resolve) => {
        holder.close(() => resolve());
      });
    }
  });

  test("defaultCheckPortFree settles after the port is released: a real bind follows", async () => {
    // A real listener gives an ephemeral port that is free once it closes.
    const probe = createServer();
    await new Promise<void>((resolve, reject) => {
      probe.once("error", reject);
      probe.listen({ port: 0, host: "127.0.0.1" }, resolve);
    });
    const address = probe.address();
    assert.ok(address !== null && typeof address === "object", "the probe must own a port");
    const port = address.port;
    await new Promise<void>((resolve) => {
      probe.close(() => resolve());
    });
    assert.equal(await defaultCheckPortFree(port), true, "a free ephemeral port checks as free");
    // The check's own socket must already be released: a real bind works right after.
    const rebound = createServer();
    await new Promise<void>((resolve, reject) => {
      rebound.once("error", reject);
      rebound.listen({ port, host: "127.0.0.1" }, resolve);
    });
    await new Promise<void>((resolve) => {
      rebound.close(() => resolve());
    });
  });

  test("http bao: owned tunnel argv, readiness, token pipe and scoped kv", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    baoFetch(fetcher);
    const sleeps: number[] = [];
    const session = await open(validConfig(), runner, fetcher, { sleeps });

    // Exactly two effects: the tunnel (start) and the token read (run).
    assert.equal(runner.specs.length, 2);
    const tunnel = runner.specs[0]!;
    assert.equal(tunnel.command, "ssh");
    assert.deepEqual(tunnel.args, [
      ...SSH_OPTS_PREFIX,
      "-o",
      "ExitOnForwardFailure=yes",
      "-N",
      "-L",
      "127.0.0.1:18200:10.0.0.10:8200",
      "prod-node.example",
    ]);
    assert.equal(tunnel.timeoutMs, TUNNEL_TIMEOUT_MS);
    const token = runner.specs[1]!;
    const program = token.args[token.args.length - 1]!;
    assert.equal(token.command, "ssh");
    assert.deepEqual(token.args.slice(0, 5), [...SSH_OPTS_PREFIX]);
    assert.equal(token.args[5], "-o");
    assert.equal(token.args[6], "ExitOnForwardFailure=yes");
    assert.equal(token.args[7], "prod-node.example");
    // The path is quoted data inside a constant program; the symlink and
    // mode guards are present.
    assert.ok(program.includes("'/run/secrets/bao.token'"));
    assert.ok(program.includes("[ -L \"$path\" ]"));
    assert.ok(program.includes("600|400"));
    assert.ok(program.includes("cat -- \"$path\""));
    // The token never travels in argv.
    assert.ok(!JSON.stringify(runner.specs).includes(TOKEN));

    // Readiness ran through the owned forward.
    assert.equal(fetcher.calls[0]?.url, HEALTH);
    assert.equal(fetcher.calls[0]?.init?.method, "GET");
    assert.equal(fetcher.calls[0]?.init?.redirect, "manual");
    assert.ok(fetcher.calls[0]?.init?.signal instanceof AbortSignal);

    // KV: scoped URL, x-vault-token header, manual redirect.
    const values = await session.kv("database");
    assert.equal(values["DATABASE_URL"], "https://pinar-prd.localhost:8443");
    const kvCall = fetcher.calls[fetcher.calls.length - 1]!;
    assert.equal(
      kvCall.url,
      "http://127.0.0.1:18200/v1/secret/data/apps/pinar/production/database",
    );
    const kvHeaders = kvCall.init?.headers as Record<string, string>;
    assert.equal(kvHeaders["x-vault-token"], TOKEN);
    assert.equal(kvCall.init?.redirect, "manual");

    // Redaction masks the token in every form.
    assert.equal(session.redact(`token ${TOKEN} here`), "token <redacted> here");
    assert.equal(
      session.redact(`"tok":"${JSON.stringify(TOKEN).slice(1, -1)}"`),
      '"tok":"<redacted>"',
    );
    assert.equal(session.redact(`tok=${encodeURIComponent(TOKEN)}`), "tok=<redacted>");

    assert.equal(session.sqld, undefined);
    // No sleeps on a first-attempt success.
    assert.deepEqual(sleeps, []);
    await session.close();
    assert.ok(runner.started[0]!.stopped, "close must stop the owned tunnel");
  });

  test("all allowed KV groups are readable and scoped to the production path", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    const groups = [...ENV_GROUPS, "edger" as const];
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      const match = url.match(
        /^http:\/\/127\.0\.0\.1:18200\/v1\/secret\/data\/apps\/pinar\/production\/(.+)$/,
      );
      if (match) {
        return {
          body: JSON.stringify({ data: { data: { MARKER: `value-for-${match[1]}` } } }),
          status: 200,
        };
      }
      return { status: 404 };
    };
    const session = await open(validConfig(), runner, fetcher);
    for (const group of groups) {
      const values = await session.kv(group);
      assert.equal(values["MARKER"], `value-for-${group}`);
    }
    await session.close();
  });

  test("kv negatives: disallowed group, 404, 500, invalid JSON, bad envelope; metadata is preserved", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      if (url.endsWith("/database")) {
        return { body: JSON.stringify({ data: { data: { DATABASE_URL: "u" } } }), status: 200 };
      }
      if (url.endsWith("/auth")) return { status: 404 };
      if (url.endsWith("/app")) return { body: '{"error":"SECRET-BODY-MARKER"}', status: 500 };
      if (url.endsWith("/stripe")) return { body: "not json", status: 200 };
      if (url.endsWith("/ai")) return { body: '{"data":{"data":{"X":123}}}', status: 200 };
      if (url.endsWith("/ai-config")) return { body: '{"data":{"data":{"bad_key":"x"}}}', status: 200 };
      if (url.endsWith("/ai-gateway")) {
        return { body: '{"data":{"data":{"OK":"x","lower":"y"}}}', status: 200 };
      }
      if (url.endsWith("/storage")) return { body: '{"data":{"data":{"OK":"x"}}}', status: 200 };
      if (url.endsWith("/email")) return { body: '{"data":{"data":{"OK":"x"}}}', status: 200 };
      if (url.endsWith("/billing")) return { body: '{"data":{"data":{"OK":"x"}}}', status: 200 };
      if (url.endsWith("/edger")) return { body: '{"data":{"data":{"EDGER_URL":"u"}}}', status: 200 };
      return { status: 404 };
    };
    const session = await open(validConfig(), runner, fetcher);
    const before = fetcher.calls.length;
    await assert.rejects(session.kv("byok" as VaultGroup), /kv group is not allowed/);
    assert.equal(fetcher.calls.length, before, "a disallowed group must not reach the network");
    await assert.rejects(session.kv("auth"), /not found/);
    await assert.rejects(session.kv("app"), (error: unknown) => {
      assert.match((error as Error).message, /read failed with status 500/);
      assert.ok(
        !(error as Error).message.includes("SECRET-BODY-MARKER"),
        "response bodies never reach the message",
      );
      return true;
    });
    await assert.rejects(session.kv("stripe"), /invalid JSON/);
    // KV-v2 operator metadata is preserved, not rejected: numbers and
    // lowercase keys pass through; consumers validate the keys they use.
    assert.deepEqual(await session.kv("ai"), { X: 123 });
    assert.deepEqual(await session.kv("ai-config"), { bad_key: "x" });
    assert.deepEqual(await session.kv("ai-gateway"), { OK: "x", lower: "y" });
    assert.equal((await session.kv("storage"))["OK"], "x");
    assert.equal((await session.kv("email"))["OK"], "x");
    assert.equal((await session.kv("billing"))["OK"], "x");
    assert.equal((await session.kv("edger"))["EDGER_URL"], "u");
    await session.close();
  });

  test("kv: a string credential plus non-string operator metadata returns intact while bad envelopes and unauthorized groups stay rejected", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      if (url.endsWith("/edger")) {
        return {
          body: JSON.stringify({
            data: {
              data: {
                EDGER_API_KEY: "fixture-edger-api-key",
                deploy: { worker: 3, attempt: 2 },
                install_ts: 1761200000,
              },
            },
          }),
          status: 200,
        };
      }
      // A malformed envelope that carries a credential-looking value: it must
      // be rejected and never surface in the message.
      if (url.endsWith("/app")) {
        return { body: '{"data":null,"leak":"fixture-edger-api-key SECRET-BODY-MARKER"}', status: 200 };
      }
      return { status: 404 };
    };
    const session = await open(validConfig(), runner, fetcher);
    const values = await session.kv("edger");
    // The non-string operator metadata is preserved verbatim.
    assert.deepStrictEqual(values, {
      EDGER_API_KEY: "fixture-edger-api-key",
      deploy: { worker: 3, attempt: 2 },
      install_ts: 1761200000,
    });
    // Direct string values (used or not) feed redaction in raw and
    // JSON-escaped form...
    assert.equal(session.redact("key=fixture-edger-api-key"), "key=<redacted>");
    assert.equal(
      session.redact(`"EDGER_API_KEY":"${JSON.stringify("fixture-edger-api-key").slice(1, -1)}"`),
      '"EDGER_API_KEY":"<redacted>"',
    );
    // ...while non-string metadata never becomes a needle and is never stringified.
    assert.equal(session.redact("ts=1761200000"), "ts=1761200000");
    assert.equal(session.redact("worker=3 attempt=2"), "worker=3 attempt=2");
    // Unauthorized groups stay rejected without a network call...
    const calls = fetcher.calls.length;
    await assert.rejects(session.kv("byok" as VaultGroup), /kv group is not allowed/);
    assert.equal(fetcher.calls.length, calls, "a disallowed group must not reach the network");
    // ...malformed envelopes are rejected without logging the body.
    await assert.rejects(session.kv("app"), (error: unknown) => {
      const message = (error as Error).message;
      assert.match(message, /kv group app returned an unexpected shape/);
      assert.ok(!message.includes("SECRET-BODY-MARKER"), "no body text in the message");
      assert.ok(!message.includes("fixture-edger-api-key"), "no credential text in the message");
      return true;
    });
    await session.close();
  });

  test("token guards: non-zero code, empty and multi-line tokens are refused", async () => {
    const cases: Array<[string, { code?: number; stdout?: string }]> = [
      ["remote guard exit 3 (symlink)", { code: 3 }],
      ["remote guard exit 4 (missing)", { code: 4 }],
      ["remote guard exit 5 (mode)", { code: 5 }],
      ["empty token", { stdout: "\n" }],
      ["multi-line token", { stdout: `${TOKEN}\nsecond-line\n` }],
      ["internal whitespace token", { stdout: `${TOKEN}x ${TOKEN}\n` }],
    ];
    for (const [label, token] of cases) {
      const runner = new FakeRunner(token);
      const fetcher = new FakeFetch();
      baoFetch(fetcher);
      await assert.rejects(open(validConfig(), runner, fetcher), PrdError, label);
      assert.ok(runner.started[0]!.stopped, `${label}: the tunnel must be stopped on failure`);
    }
  });

  test("readiness timeout: bounded attempts, controlled error, reverse-order partial cleanup", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch(() => ({ status: 500 }));
    const sleeps: number[] = [];
    await assert.rejects(
      open(validConfig(), runner, fetcher, { sqld: true, sleeps }),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /service readiness timed out/);
        assert.ok(!error.message.includes("18433"), "no raw output in the message");
        return true;
      },
    );
    // The Bao readiness exhausted its bounded attempts and nothing ran on.
    assert.equal(fetcher.calls.length, READINESS_ATTEMPTS);
    assert.equal(fetcher.calls.every((call) => call.url === HEALTH), true);
    assert.equal(sleeps.length, READINESS_ATTEMPTS - 1);
    // Both owned children are stopped (reverse order; the fake records per child).
    assert.equal(runner.started.length, 2);
    assert.ok(runner.started[1]!.stopped);
    assert.ok(runner.started[0]!.stopped);
    // The token was never read: no run spec.
    assert.equal(runner.specs.length, 2, "only the two start specs, no token read");
  });

  test("sqld readiness failure after bao success: both children stopped, token never read", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse =>
      url === HEALTH ? { body: "{}", status: 200 } : { status: 500 };
    const sleeps: number[] = [];
    await assert.rejects(
      open(validConfig(), runner, fetcher, { sqld: true, sleeps }),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /service readiness timed out/);
        return true;
      },
    );
    // Bao succeeded on the first attempt; sqld exhausted its own attempts.
    assert.equal(fetcher.calls.length, 1 + READINESS_ATTEMPTS);
    assert.equal(sleeps.length, READINESS_ATTEMPTS - 1);
    assert.ok(runner.started[1]!.stopped);
    assert.ok(runner.started[0]!.stopped);
    assert.equal(runner.specs.length, 2, "no token read after a partial setup failure");
  });

  test("abort during readiness stops the owned children", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      open(validConfig(), runner, fetcher, { signal: controller.signal }),
      (error: unknown) => {
        assert.ok(error instanceof PrdError);
        assert.match(error.message, /session aborted/);
        return true;
      },
    );
    assert.ok(runner.started[0]!.stopped);
  });

  test("sqld: owned kubectl forward argv, readiness and a scoped client URL", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      if (url === "http://127.0.0.1:18433/health") return { body: "{}", status: 200 };
      if (url.endsWith("/v1/secret/data/apps/pinar/production/database")) {
        return { body: JSON.stringify({ data: { data: { DATABASE_URL: "u" } } }), status: 200 };
      }
      return { status: 404 };
    };
    const config: ProductionConfig = {
      ...validConfig(),
      kubeconfig: "/etc/rancher/k3s/k3s.yaml",
    };
    const session = await open(config, runner, fetcher, { sqld: true });
    const sqldTunnel = runner.started[1]!.spec;
    const program = sqldTunnel.args[sqldTunnel.args.length - 1]!;
    // A TTY on the node, so sshd signals kubectl when the connection ends. The
    // Bao tunnel, which runs no remote program, stays without one.
    assert.deepEqual(sqldTunnel.args.slice(0, 5), ["-tt", ...SSH_OPTS_PREFIX.slice(1)]);
    assert.deepEqual(runner.started[0]!.spec.args.slice(0, 5), [...SSH_OPTS_PREFIX]);
    assert.equal(sqldTunnel.args[5], "-o");
    assert.equal(sqldTunnel.args[6], "ExitOnForwardFailure=yes");
    assert.equal(sqldTunnel.args[7], "-L");
    assert.equal(sqldTunnel.args[8], "127.0.0.1:18433:127.0.0.1:18433");
    assert.equal(sqldTunnel.args[9], "prod-node.example");
    assert.ok(program.startsWith("export KUBECONFIG='/etc/rancher/k3s/k3s.yaml'; "), program);
    assert.ok(
      program.includes(
        "exec kubectl -n 'edger' port-forward --address 127.0.0.1 svc/'pinar-prd' 18433:8080",
      ),
      program,
    );
    assert.equal(session.sqld?.url, "http://pinar-prd.localhost:18433");
    await session.close();
    // Reverse order: the sqld child (started last) is stopped first.
    assert.ok(runner.started[1]!.stopped);
    assert.ok(runner.started[0]!.stopped);
  });

  test("sqld: distinct nodes route the forward, Bao tunnel and token pipe independently", async () => {
    // Mutation captured: sqld forward uses nodeHost; token pipe uses sqldNodeHost.
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH || url === "http://127.0.0.1:18433/health") {
        return { body: "{}", status: 200 };
      }
      return { status: 404 };
    };
    const config = { ...validConfig(), nodeHost: "bao-node.example", sqldNodeHost: "sqld-node.example" };
    const session = await open(config, runner, fetcher, { sqld: true });
    try {
      assert.equal(runner.started[1]!.spec.args.at(-2), "sqld-node.example");
      assert.equal(runner.started[0]!.spec.args.at(-1), "bao-node.example");
      const tokenPipe = runner.specs.find((spec) => spec.args.at(-1)?.includes("cat --"));
      assert.ok(tokenPipe, "the token program must run through an owned SSH pipe");
      assert.equal(tokenPipe.command, "ssh");
      assert.equal(tokenPipe.args.at(-2), "bao-node.example");
    } finally {
      await session.close();
    }
  });

  test("sqld without a kubeconfig: no export, same exec program", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      if (url === "http://127.0.0.1:18433/health") return { body: "{}", status: 200 };
      return { status: 404 };
    };
    const session = await open(validConfig(), runner, fetcher, { sqld: true });
    await session.close();
    const program =
      runner.started[1]!.spec.args[runner.started[1]!.spec.args.length - 1]!;
    assert.ok(!program.includes("KUBECONFIG"), program);
    assert.ok(
      program.startsWith(
        "exec kubectl -n 'edger' port-forward --address 127.0.0.1 svc/'pinar-prd' 18433:8080",
      ),
      program,
    );
  });

  test("https bao: no tunnel child, direct readiness and direct kv origin", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    const direct = "https://bao.prod.example:8200";
    fetcher.respond = (url: string): FetchResponse => {
      if (url === `${direct}/v1/sys/health`) return { body: "{}", status: 200 };
      if (url === `${direct}/v1/secret/data/apps/pinar/production/database`) {
        return { body: JSON.stringify({ data: { data: { DATABASE_URL: "u" } } }), status: 200 };
      }
      return { status: 404 };
    };
    const config: ProductionConfig = { ...validConfig(), baoAddress: direct };
    const session = await open(config, runner, fetcher);
    assert.equal(runner.started.length, 0, "no Bao tunnel for an https origin");
    const values = await session.kv("database");
    assert.equal(values["DATABASE_URL"], "u");
    assert.equal(fetcher.calls[0]?.url, `${direct}/v1/sys/health`);
    await session.close();
  });

  test("close() is idempotent and stops only what it started", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    baoFetch(fetcher);
    const session = await open(validConfig(), runner, fetcher);
    await session.close();
    await session.close();
    assert.equal(runner.started.length, 1);
    assert.ok(runner.started[0]!.stopped);
  });

  test("owned tunnel exits (code 0) while readiness says 200: open fails closed, no token read, no credential traffic", async () => {
    const runner = new FakeRunner();
    // An unrelated listener answers 200 on the forward's port: HTTP success
    // is not evidence while the owned handle is terminal.
    const fetcher = new FakeFetch(() => ({ body: "{}", status: 200 }), { delayMs: 25 });
    const pending = open(validConfig(), runner, fetcher);
    await until(() => runner.started.length === 1, "the owned tunnel to start");
    // A code-0 exit still terminates the owned forward.
    runner.started[0]!.settle({ code: 0, stderr: "", stdout: "" });
    await assert.rejects(pending, (error: unknown) => {
      assert.ok(error instanceof PrdError);
      assert.match(error.message, /owned forward terminated/);
      assert.ok(!error.message.includes("200"), "no raw remote/child diagnostics in the message");
      return true;
    });
    // Readiness 200s did not open the door: only readiness fetches happened,
    // the token was never read, so no x-vault-token / DB credential was sent.
    assert.ok(fetcher.calls.every((call) => call.url === HEALTH), "only readiness fetches may happen");
    assert.equal(runner.specs.length, 1, "the token read must not have run");
    assert.ok(runner.started[0]!.stopped, "cleanup still stops the owned handle");
  });

  test("tunnel exits after a valid session: KV and SQL requests reject before the backing fetch", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      if (url === "http://127.0.0.1:18433/health") return { body: "{}", status: 200 };
      if (url === "http://127.0.0.1:18200/v1/secret/data/apps/pinar/production/database") {
        return { body: JSON.stringify({ data: { data: { DATABASE_URL: "u" } } }), status: 200 };
      }
      return { status: 404 };
    };
    const session = await open(validConfig(), runner, fetcher, { sqld: true });
    const values = await session.kv("database");
    assert.equal(values["DATABASE_URL"], "u", "the session works while the forward is alive");
    // Both owned forwards die (any required forward is enough to fail closed).
    runner.started[0]!.settle({ code: 0, stderr: "", stdout: "" });
    runner.started[1]!.settle({ code: 1, stderr: "", stdout: "" });
    // A real request arrives in a later task, after the watches have
    // settled on the result's microtask; settle the queue first.
    await new Promise((resolve) => setTimeout(resolve, 1));
    const before = fetcher.calls.length;
    await assert.rejects(session.kv("database"), /owned forward terminated/);
    // The SQL adapter is guarded after a later tunnel exit, not only at setup.
    await assert.rejects(
      session.sqld!.fetcher(
        new Request("http://pinar-prd.localhost:18433/v2/pipeline", { body: "x", method: "POST" }),
      ),
      PrdError,
    );
    assert.equal(fetcher.calls.length, before, "no backing fetch after a required forward is terminal");
    await session.close();
  });

  test("kv: a closed session rejects before any fetch", async () => {
    const runner = new FakeRunner();
    const fetcher = new FakeFetch();
    baoFetch(fetcher);
    const session = await open(validConfig(), runner, fetcher);
    const before = fetcher.calls.length;
    await session.close();
    await assert.rejects(session.kv("database"), /session is closed/);
    assert.equal(fetcher.calls.length, before, "a closed session must not fetch");
  });

  test("kv: status is checked before the body is read; success bodies are bounded with controlled errors", async () => {
    const runner = new FakeRunner();
    const touched = { body: false, text: false };
    const fetcher = new FakeFetch();
    fetcher.respond = (url: string): FetchResponse => {
      if (url === HEALTH) return { body: "{}", status: 200 };
      if (url.endsWith("/app")) {
        // A Response-shaped object: any body access (text or body) is
        // recorded. The status must decide before any of them runs.
        return {
          raw: {
            status: 500,
            get body() {
              touched.body = true;
              return null;
            },
            text: async () => {
              touched.text = true;
              return "SECRET-BODY-MARKER";
            },
          } as unknown as Response,
        };
      }
      if (url.endsWith("/storage")) {
        const big = "A".repeat(300 * 1024);
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new TextEncoder().encode(big));
          },
        });
        return {
          raw: {
            status: 200,
            get body() {
              touched.body = true;
              return stream;
            },
            text: async () => {
              touched.text = true;
              return big;
            },
          } as unknown as Response,
        };
      }
      if (url.endsWith("/email")) {
        const broken = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error("RAW-STREAM-ERROR"));
          },
        });
        return {
          raw: {
            status: 200,
            get body() {
              touched.body = true;
              return broken;
            },
            text: async () => {
              throw new Error("RAW-TEXT-ERROR");
            },
          } as unknown as Response,
        };
      }
      if (url.endsWith("/billing")) return { body: '{"data":{"data":{"OK":"x"}}}', status: 200 };
      return { status: 404 };
    };
    const session = await open(validConfig(), runner, fetcher);
    // A non-2xx body is never read: the status decides first.
    await assert.rejects(session.kv("app"), (error: unknown) => {
      assert.match((error as Error).message, /kv group app read failed with status 500/);
      assert.ok(!(error as Error).message.includes("SECRET-BODY-MARKER"));
      return true;
    });
    assert.equal(touched.body, false, "the body getter must not be touched on a 500");
    assert.equal(touched.text, false, "text() must not be called on a 500");
    // A successful body over the budget is a controlled error without raw text.
    await assert.rejects(session.kv("storage"), (error: unknown) => {
      assert.match((error as Error).message, /kv group storage body exceeds the budget/);
      assert.ok(!(error as Error).message.includes("AAAA"));
      return true;
    });
    assert.equal(touched.body, true, "a 200 body is read through the bounded reader");
    assert.equal(touched.text, false, "the bounded reader does not call text()");
    // An unreadable stream is a controlled error, not a raw network/decoder failure.
    await assert.rejects(session.kv("email"), (error: unknown) => {
      assert.match((error as Error).message, /kv group email body read failed/);
      assert.ok(!(error as Error).message.includes("RAW-STREAM-ERROR"));
      return true;
    });
    // A normal successful body still parses.
    assert.equal((await session.kv("billing"))["OK"], "x");
    await session.close();
  });

  test("readiness: every response body is cancelled, including non-200 attempts", async () => {
    const canceled: number[] = [];
    const hangingBody = (index: number): ReadableStream<Uint8Array> =>
      new ReadableStream<Uint8Array>({
        pull() {
          /* never ends: only a cancel releases it */
        },
        cancel() {
          canceled.push(index);
        },
      });
    let attempt = 0;
    const fetcher = new FakeFetch((url: string): FetchResponse =>
      url === HEALTH ? { body: hangingBody(attempt++), status: 500 } : { status: 404 },
    );
    const runner = new FakeRunner();
    await assert.rejects(open(validConfig(), runner, fetcher), /service readiness timed out/);
    assert.equal(canceled.length, READINESS_ATTEMPTS, "every non-200 body must be cancelled");
  });
});

describe("redactValues", () => {
  test("raw, JSON-escaped and URI-escaped forms are all masked", () => {
    const secret = "secret with/space";
    const text = [
      `raw ${secret}`,
      `json ${JSON.stringify(secret).slice(1, -1)}`,
      `uri ${encodeURIComponent(secret)}`,
    ].join(" | ");
    const out = redactValues(text, [secret]);
    assert.ok(!out.includes(secret));
    assert.ok(!out.includes(encodeURIComponent(secret)));
    assert.ok(out.includes("<redacted>"));
  });

  test("short values and empty secrets are left alone; longer needles win", () => {
    assert.equal(redactValues("ab cd ab", ["ab"]), "ab cd ab");
    assert.equal(redactValues("x", []), "x");
    // A secret that contains another: the longer one masks the whole span.
    const out = redactValues("inner outer", ["inner", "inner outer"]);
    assert.equal(out, "<redacted>");
  });
});
