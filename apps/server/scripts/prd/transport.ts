/**
 * Transport foundation for the owner's versioned production tooling.
 *
 * Everything here is offline code: SSH, OpenBao and the libSQL forward are
 * driven through an injected `ProcessRunner`/`fetch` so the tests never
 * touch a node. Real operations run from a POSIX controller; the remote
 * side is a Linux SSH node, so POSIX quoting and `stat`-based private-file
 * mode checks are the specified protocol.
 *
 * Secret boundary:
 * - The OpenBao token travels as a remote `cat` over an owned SSH stdout
 *   pipe and lands only in memory. It never appears in argv, env, child
 *   output logging or a controller file.
 * - Child processes get an allowlisted env (PATH/HOME/... and LC_*) plus
 *   the local SSH agent's socket/PID metadata, which are not credential
 *   values; nothing else crosses the boundary.
 * - `Session.redact` masks known credential values (raw, JSON-escaped and
 *   URI-escaped forms) in any text the operator asks to see.
 * - No raw child or HTTP output is ever forwarded to logs.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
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

/** Per-stream capture budget: over it a `run` child is reaped and the result fails. */
export const CHILD_OUTPUT_BUDGET = 64 * 1024;
/** Bounded readiness: at most N attempts, sleeping between them. */
export const READINESS_ATTEMPTS = 30;
export const READINESS_INTERVAL_MS = 1000;
/** Per-attempt HTTP timeout while waiting for readiness. */
export const READINESS_FETCH_TIMEOUT_MS = 5000;
/** A long-lived tunnel is still a bounded process. */
export const TUNNEL_TIMEOUT_MS = 1_800_000;
/** Bounded read of the remote token file. */
export const TOKEN_TIMEOUT_MS = 30_000;
/** Bounded bound for a single KV read. */
export const KV_TIMEOUT_MS = 15_000;
/** Bounded child reap during session cleanup. */
export const STOP_TIMEOUT_MS = 5000;
/** Bounded body size for a successful KV read. */
export const KV_BODY_BUDGET = 256 * 1024;
/** Bounded wait for owned pipe streams to close after a child exit. */
export const STREAM_SETTLE_TIMEOUT_MS = 5000;

const PORT_MIN = 1024;
const PORT_MAX = 65535;
/** The local Pinar product band; tunnel ports must stay out of it. */
const FORBIDDEN_PORT_MIN = 17373;
const FORBIDDEN_PORT_MAX = 17384;
/** The service port of the sqld workload, as in the copied reference forward. */
const SQLD_SERVICE_PORT = 8080;

/**
 * Every owned SSH spec carries these: no agent forwarding (the local agent's
 * socket metadata is passed by env only, never forwarded over the channel),
 * no prompts, no trust acceptance, no key reads.
 */
const SSH_BASE_OPTS = ["-o", "ForwardAgent=no", "-o", "BatchMode=yes"] as const;
/** The default: no TTY on the node either. */
const SSH_OPTS = ["-T", ...SSH_BASE_OPTS] as const;
/**
 * For the sqld forward only. sshd signals a remote program when the connection
 * ends only if the program holds a TTY: without one, kubectl outlives the
 * session as an orphan and keeps the node's port, which fails the next session.
 * The TTY is on the node. The local child still has pipes, and BatchMode still
 * refuses ssh's own prompts. No secret reaches the TTY: the database token
 * crosses only the TCP traffic forwarded over this connection.
 */
const SSH_FORWARD_OPTS = ["-tt", ...SSH_BASE_OPTS] as const;

const SSH_USER = /^[A-Za-z0-9._-]{1,64}$/;
const HOST_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const K8S_LABEL = /^[a-z0-9](?:-?[a-z0-9]){0,61}$/;
const SQLD_HOSTNAME = /^[a-z0-9](?:-?[a-z0-9])*(?:\.[a-z0-9](?:-?[a-z0-9])*)*\.localhost$/;
const POSIX_PATH = /^\/[A-Za-z0-9._/-]+$/;
/** Control characters (C0 + DEL + C1); a space is legal in a distro name. */
const WSL_DISTRO_CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
/**
 * A distro name travels as a single native argv element (no local shell),
 * so ordinary names with spaces are legal. Refused: option-like values,
 * control characters and empty/whitespace-only values.
 */
function validWslDistro(distro: string): boolean {
  return distro.trim() !== "" && !distro.startsWith("-") && !WSL_DISTRO_CONTROL.test(distro);
}
/** KV reads are limited to the declared production groups plus the EdgeR group. */
const KV_GROUPS: ReadonlySet<string> = new Set<string>([...ENV_GROUPS, "edger"]);

function validPort(port: number): boolean {
  return (
    Number.isInteger(port) &&
    port >= PORT_MIN &&
    port <= PORT_MAX &&
    (port < FORBIDDEN_PORT_MIN || port > FORBIDDEN_PORT_MAX)
  );
}

/**
 * Validates an SSH destination of the form `host` or `user@host`.
 * Refuses option-like values, whitespace, control characters and anything
 * shell-shaped; only the characters a real destination needs survive.
 */
function assertSshDestination(name: string, value: string): string {
  if (typeof value !== "string" || value === "" || value.startsWith("-")) {
    throw new PrdError(`${name} must be a plain SSH destination (host or user@host)`);
  }
  const at = value.indexOf("@");
  if (at === 0) {
    throw new PrdError(`${name} must be a plain SSH destination (host or user@host)`);
  }
  const user = at === -1 ? "" : value.slice(0, at);
  const host = at === -1 ? value : value.slice(at + 1);
  if (host === "" || host.includes("@")) {
    throw new PrdError(`${name} must be a plain SSH destination (host or user@host)`);
  }
  if (user !== "" && !SSH_USER.test(user)) {
    throw new PrdError(`${name} must be a plain SSH destination (host or user@host)`);
  }
  const labels = host.split(".");
  if (labels.length > 63 || labels.some((label) => !HOST_LABEL.test(label))) {
    throw new PrdError(`${name} must be a plain SSH destination (host or user@host)`);
  }
  return value;
}

/**
 * Parses the remote OpenBao origin: `http://` goes through the owned SSH
 * local forward, `https://` is used directly. No userinfo, path, query or
 * hash; the host must be a plain label form.
 */
function parseBaoOrigin(
  name: string,
  value: string,
): { host: string; port: number; scheme: "http" | "https" } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PrdError(`${name} must be an http(s) origin (scheme, host and optional port only)`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PrdError(`${name} must be an http(s) origin (scheme, host and optional port only)`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new PrdError(`${name} must not carry credentials`);
  }
  if (url.hostname === "" || url.hostname.split(".").some((label) => !HOST_LABEL.test(label))) {
    throw new PrdError(`${name} must carry a plain host name`);
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new PrdError(`${name} must be an origin (no path, query or hash)`);
  }
  const port = url.port !== "" ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > PORT_MAX) {
    throw new PrdError(`${name} must carry a valid port`);
  }
  return { host: url.hostname, port, scheme: url.protocol === "http:" ? "http" : "https" };
}

function assertPosixPath(name: string, value: string): string {
  if (typeof value !== "string" || !POSIX_PATH.test(value)) {
    throw new PrdError(`${name} must be an absolute POSIX path`);
  }
  return value;
}

function parsePort(name: string, value: string | undefined, dflt: number): number {
  if (value === undefined) return dflt;
  if (!/^[0-9]+$/.test(value)) throw new PrdError(`${name} must be an integer port`);
  const port = Number(value);
  if (!validPort(port)) {
    throw new PrdError(
      `${name} must be a port between ${PORT_MIN} and ${PORT_MAX}, outside the local product band`,
    );
  }
  return port;
}

function assertLabel(name: string, value: string): string {
  if (typeof value !== "string" || !K8S_LABEL.test(value)) {
    throw new PrdError(`${name} must be a DNS label`);
  }
  return value;
}

function assertSqldHost(value: string): string {
  if (typeof value !== "string" || !SQLD_HOSTNAME.test(value)) {
    throw new PrdError("PINAR_SQLD_HOST must stay a .localhost name");
  }
  return value;
}

/**
 * Reads and validates the production configuration from the environment.
 * Only owner-started operations carry these; every message is controlled
 * text (variable name and expectation, never the value).
 */
export function readProductionConfig(env: NodeJS.ProcessEnv): ProductionConfig {
  const required = (name: string): string => {
    const value = env[name];
    if (typeof value !== "string" || value === "") {
      throw new PrdError(`${name} is required for a production operation`);
    }
    return value;
  };
  const optional = (name: string): string | undefined => {
    const value = env[name];
    if (value === undefined) return undefined;
    if (value === "") throw new PrdError(`${name} must not be empty`);
    return value;
  };
  const baoRaw = required("PINAR_BAO_ADDR");
  parseBaoOrigin("PINAR_BAO_ADDR", baoRaw);
  const nodeHost = assertSshDestination("PINAR_NODE_HOST", required("PINAR_NODE_HOST"));
  const config: ProductionConfig = {
    nodeHost,
    sqldNodeHost: assertSshDestination("PINAR_SQLD_NODE_HOST", optional("PINAR_SQLD_NODE_HOST") ?? nodeHost),
    baoAddress: baoRaw,
    tokenFile: assertPosixPath("PINAR_BAO_TOKEN_FILE", required("PINAR_BAO_TOKEN_FILE")),
    baoPort: parsePort("PINAR_BAO_FORWARD_PORT", optional("PINAR_BAO_FORWARD_PORT"), 18200),
    sqldPort: parsePort("PINAR_SQLD_FORWARD_PORT", optional("PINAR_SQLD_FORWARD_PORT"), 18433),
    sqldNamespace: assertLabel("PINAR_SQLD_NAMESPACE", optional("PINAR_SQLD_NAMESPACE") ?? "edger"),
    sqldService: assertLabel("PINAR_SQLD_SERVICE", optional("PINAR_SQLD_SERVICE") ?? "pinar-prd"),
    sqldHost: assertSqldHost(optional("PINAR_SQLD_HOST") ?? "pinar-prd.localhost"),
  };
  const kubeconfig = optional("PINAR_KUBECONFIG");
  if (kubeconfig !== undefined) config.kubeconfig = assertPosixPath("PINAR_KUBECONFIG", kubeconfig);
  const wslDistro = optional("PINAR_WSL_DISTRO");
  if (wslDistro !== undefined) {
    if (!validWslDistro(wslDistro)) throw new PrdError("PINAR_WSL_DISTRO must be a plain distro name");
    config.wslDistro = wslDistro;
  }
  if (config.baoPort === config.sqldPort) {
    throw new PrdError("PINAR_BAO_FORWARD_PORT and PINAR_SQLD_FORWARD_PORT must be distinct");
  }
  return config;
}

/**
 * The only environment a child may see: OS/runtime basics and locale.
 * No BAO tokens, API keys, NODE_OPTIONS/BUN_OPTIONS or other ambient
 * secrets. `ProcessSpec` has no env field, so nothing else can get in.
 */
export function safeChildEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const base = [
    "PATH",
    "HOME",
    "USERPROFILE",
    "TEMP",
    "TMP",
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "APPDATA",
    "LOCALAPPDATA",
    "BUN_INSTALL",
    "TERM",
    "LANG",
    "SSH_AUTH_SOCK",
    "SSH_AGENT_PID",
  ] as const;
  const out: NodeJS.ProcessEnv = {};
  for (const key of base) {
    const value = env[key];
    if (typeof value === "string") out[key] = value;
  }
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith("LC_") && typeof value === "string") out[key] = value;
  }
  return out;
}

interface BoundedStream {
  push(chunk: Buffer): void;
  take(): string;
}

/**
 * Accumulates a pipe up to the budget. In strict mode (a `run`) over budget
 * the child is reaped and the result fails, because a truncated capture is
 * corrupt data. In drain mode (a `start`) the rest is discarded while the
 * pipe keeps draining, so a long-lived child never blocks on a full pipe.
 */
function createBoundedStream(strict: boolean, onOverflow: () => void): BoundedStream {
  const chunks: Buffer[] = [];
  let size = 0;
  let overflow = false;
  return {
    push(chunk: Buffer): void {
      if (overflow) return;
      if (size + chunk.length <= CHILD_OUTPUT_BUDGET) {
        chunks.push(chunk);
        size += chunk.length;
        return;
      }
      overflow = true;
      if (strict) onOverflow();
    },
    take(): string {
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

type Settlement = "exit" | "timeout" | "abort" | "stop" | "budget" | "spawn-error";

function settlementMessage(settlement: Settlement): string {
  switch (settlement) {
    case "timeout":
      return "process timed out";
    case "abort":
      return "process aborted";
    case "budget":
      return "process output exceeds the capture budget";
    case "spawn-error":
      return "process failed to start";
    default:
      return "process stopped";
  }
}

/**
 * The native runner: real argv (no local shell), `windowsHide`, captured
 * pipes with a bounded budget and exact owned child handles. Every process
 * is bounded by `spec.timeoutMs`; on timeout, abort or `stop()` the child
 * is reaped by handle (SIGKILL) — never by pid-list scans or killall.
 */
export function createProcessRunner(env?: NodeJS.ProcessEnv): ProcessRunner {
  const childEnv = safeChildEnvironment(env ?? process.env);

  function start(spec: ProcessSpec): ManagedProcess {
    if (spec.signal?.aborted) {
      return {
        result: Promise.reject(new PrdError("process aborted before start")),
        stop: async () => {},
      };
    }
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
      // No local TTY, ever: a child that gets a TTY can prompt for trust or a
      // passphrase. The runner has no interactive surface by construction.
      windowsHide: true,
    });
    let done = false;
    let reapDone = false;
    let reapedResolve: () => void = () => {};
    const reaped = new Promise<void>((resolve) => {
      reapedResolve = resolve;
    });
    const markReaped = (): void => {
      if (reapDone) return;
      reapDone = true;
      reapedResolve();
    };
    // The settlement sink: assigned synchronously by the executor below and
    // reachable from the overflow hooks and from `stop()`.
    let settle: (kind: Settlement) => void = () => {};
    const stdout = createBoundedStream(true, () => settle("budget"));
    const stderr = createBoundedStream(true, () => settle("budget"));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => settle("abort");
    // The `exit` event can fire before the pipes finish flushing; the
    // captured result is only complete once both owned pipes are closed.
    let closedStreams = 0;
    const onStreamClosed = (): void => {
      closedStreams += 1;
    };
    const waitStreamsClosed = (): Promise<void> =>
      new Promise<void>((resolve) => {
        const check = (): void => {
          if (closedStreams >= 2) resolve();
        };
        child.stdout?.once("close", check);
        child.stderr?.once("close", check);
        check();
      });
    const bounded = (ms: number): Promise<void> =>
      new Promise<void>((resolve) => {
        const cap = setTimeout(resolve, ms);
        cap.unref?.();
      });
    const result = new Promise<ProcessResult>((resolve, reject) => {
      const finish = async (kind: Settlement): Promise<void> => {
        if (done) return;
        done = true;
        if (timer !== undefined) clearTimeout(timer);
        spec.signal?.removeEventListener("abort", onAbort);
        if (kind === "exit") {
          const code = child.exitCode;
          if (code === null || code === undefined) {
            reject(new PrdError("process ended without an exit code"));
            return;
          }
          // Wait for the pipes to close so a small result is captured
          // whole; the wait is bounded so a grandchild holding a pipe
          // cannot hang the result (partial capture over a dead child).
          if (closedStreams < 2) {
            await Promise.race([waitStreamsClosed(), bounded(STREAM_SETTLE_TIMEOUT_MS)]);
          }
          resolve({ code, stdout: stdout.take(), stderr: stderr.take() });
          return;
        }
        try {
          child.kill("SIGKILL");
        } catch {
          // Already dead; the exit/error events (or their absence) settle it.
        }
        reject(new PrdError(settlementMessage(kind)));
      };
      settle = (kind) => {
        void finish(kind);
      };
      spec.signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => settle("timeout"), spec.timeoutMs);
      timer.unref?.();
      child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
      child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.stdout?.on("close", onStreamClosed);
      child.stderr?.on("close", onStreamClosed);
      if (spec.stdin !== undefined) {
        child.stdin?.on("error", () => {});
        child.stdin?.write(spec.stdin);
      }
      child.stdin?.end();
      child.once("error", () => {
        markReaped();
        finish("spawn-error");
      });
      child.once("exit", (code) => {
        markReaped();
        // `code` is null for a signal exit: a kill we issued is already
        // routed through its own settlement; anything else is a controlled
        // failure rather than trusted streams.
        if (code === null) {
          finish("stop");
          return;
        }
        finish("exit");
      });
    });
    return {
      result,
      stop: async (): Promise<void> => {
        // Idempotent: the SIGKILL goes out at most once, by handle. The
        // owned reap is bounded: a hung child never blocks the caller.
        settle("stop");
        await Promise.race([reaped, bounded(STOP_TIMEOUT_MS)]);
      },
    };
  }

  async function run(spec: ProcessSpec): Promise<ProcessResult> {
    return start(spec).result;
  }

  return { run, start };
}

/**
 * Masks known credential values in arbitrary text: raw, JSON-escaped and
 * URI-escaped forms. Values shorter than four characters are left alone
 * (redacting them would mask ordinary words). Longer needles go first so a
 * value that contains another is masked whole.
 */
export function redactValues(text: string, secrets: readonly string[]): string {
  const needles: string[] = [];
  for (const secret of secrets) {
    if (typeof secret !== "string" || secret.length < 4) continue;
    needles.push(secret);
    needles.push(JSON.stringify(secret).slice(1, -1));
    needles.push(encodeURIComponent(secret));
  }
  const unique = [...new Set(needles)].sort((left, right) => right.length - left.length);
  let out = text;
  for (const needle of unique) out = out.split(needle).join("<redacted>");
  return out;
}

/**
 * Builds the scoped libSQL fetcher. The client keeps the
 * `pinar-prd.localhost:<port>` authority in its URL and Host header; the
 * wire connection goes to `127.0.0.1:<port>` (the owned SSH forward).
 * A `Request` input honors `RequestInit` overrides the same way native
 * `fetch` does, delegated to the native Request constructor: init headers
 * REPLACE the request's headers (never a per-header merge), init signal
 * replaces the request's signal, and without init members the request's
 * own values are preserved. Redirects are forced manual and the session
 * signal is combined with the resulting signal; an already-aborted
 * combined signal rejects before the backing fetcher runs. Any other
 * target authority is refused: the database token must never be forwarded
 * elsewhere.
 */
export function createSqldFetch(
  host: string,
  port: number,
  fetcher: HttpFetcher,
  signal?: AbortSignal,
): { url: string; fetcher: HttpFetcher } {
  assertSqldHost(host);
  if (!Number.isInteger(port) || port < PORT_MIN || port > PORT_MAX) {
    throw new PrdError("sqld port must be a valid port");
  }
  const authority = `${host}:${port}`;
  const loopback = `http://127.0.0.1:${port}`;
  const wrapped: HttpFetcher = (input: RequestInfo | URL, init?: RequestInit) => {
    let request: Request;
    if (typeof input === "string" || input instanceof URL) {
      request = new Request(input, init);
    } else if (init === undefined) {
      request = input;
    } else {
      // Native `fetch(request, init)` semantics, delegated to the native
      // Request constructor: init headers REPLACE the request's headers,
      // init signal replaces the request's signal; only the undici-required
      // duplex option is added for stream bodies.
      const streamBody = (init.body !== undefined ? init.body : input.body) instanceof ReadableStream;
      request = new Request(input, streamBody ? ({ ...init, duplex: "half" } as RequestInit) : init);
    }
    const source = new URL(request.url);
    if (source.protocol !== "http:" || source.host !== authority) {
      return Promise.reject(new PrdError("sqld fetch: unexpected target authority"));
    }
    // A `//`-leading path is protocol-relative: a relative-URL build would
    // hand it to that host. Refuse it with the same controlled error and
    // build the target field by field so the loopback host can never be
    // replaced by the path.
    if (source.pathname.startsWith("//")) {
      return Promise.reject(new PrdError("sqld fetch: unexpected target authority"));
    }
    const target = new URL(loopback);
    target.pathname = source.pathname;
    target.search = source.search;
    const headers = new Headers(request.headers);
    headers.set("host", authority);
    const body = request.body;
    const signals: AbortSignal[] = [];
    if (signal !== undefined) signals.push(signal);
    if (request.signal !== undefined) signals.push(request.signal);
    const combined =
      signals.length === 0
        ? undefined
        : signals.length === 1
          ? signals[0]
          : AbortSignal.any(signals);
    if (combined !== undefined && combined.aborted) {
      return Promise.reject(new PrdError("sqld fetch aborted"));
    }
    const forwarded = new Request(target, {
      body: body === null ? undefined : body,
      duplex: "half",
      headers,
      method: request.method,
      redirect: "manual",
      signal: combined,
    } as RequestInit);
    return fetcher(forwarded);
  };
  return { fetcher: wrapped, url: `http://${authority}` };
}

/** POSIX single-quote for a value that already passed the shape checks. */
function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * The constant remote program that reads the token file: refuses symlinks,
 * requires a regular file in mode 0600 or 0400, then cats it. The path is
 * quoted data, never an interpolated command.
 */
function tokenProgram(tokenFile: string): string {
  const quoted = shQuote(tokenFile);
  return (
    `path=${quoted}; ` +
    `if [ -L "$path" ]; then exit 3; fi; ` +
    `if [ ! -f "$path" ]; then exit 4; fi; ` +
    `mode=$(stat -c '%a' -- "$path"); ` +
    `case $mode in 600|400) ;; *) exit 5;; esac; ` +
    `cat -- "$path"`
  );
}

/**
 * The constant remote program for the sqld forward: an optional quoted
 * `KUBECONFIG`, then `exec kubectl port-forward` of the configured service.
 */
function kubectlProgram(config: ProductionConfig): string {
  const prefix =
    config.kubeconfig !== undefined ? `export KUBECONFIG=${shQuote(config.kubeconfig)}; ` : "";
  return (
    `${prefix}exec kubectl -n ${shQuote(config.sqldNamespace)} ` +
    `port-forward --address 127.0.0.1 svc/${shQuote(config.sqldService)} ` +
    `${config.sqldPort}:${SQLD_SERVICE_PORT}`
  );
}

/** Re-checks a `ProductionConfig` shape before any effect is opened. */
function assertConfig(config: ProductionConfig): void {
  assertSshDestination("node host", config.nodeHost);
  assertSshDestination("sqld node host", config.sqldNodeHost);
  parseBaoOrigin("bao address", config.baoAddress);
  assertPosixPath("token file", config.tokenFile);
  if (!validPort(config.baoPort)) throw new PrdError("bao forward port must be a valid port");
  if (!validPort(config.sqldPort)) throw new PrdError("sqld forward port must be a valid port");
  if (config.baoPort === config.sqldPort) {
    throw new PrdError("bao and sqld forward ports must be distinct");
  }
  assertLabel("sqld namespace", config.sqldNamespace);
  assertLabel("sqld service", config.sqldService);
  assertSqldHost(config.sqldHost);
  if (config.kubeconfig !== undefined) assertPosixPath("kubeconfig", config.kubeconfig);
  if (config.wslDistro !== undefined && !validWslDistro(config.wslDistro)) {
    throw new PrdError("wsl distro must be a plain distro name");
  }
}

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const bound = AbortSignal.timeout(ms);
  return signal === undefined ? bound : AbortSignal.any([signal, bound]);
}

/**
 * Bounded readiness: up to `READINESS_ATTEMPTS` GETs, sleeping between them,
 * expecting exactly HTTP 200. Every response body is cancelled (it is
 * never read), including non-200 attempts; failures never surface the
 * response body.
 */
async function waitReady(
  url: string,
  fetcher: HttpFetcher,
  sleep: (ms: number) => Promise<void>,
  signal: AbortSignal | undefined,
): Promise<void> {
  for (let attempt = 1; attempt <= READINESS_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) throw new PrdError("session aborted");
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "GET",
        redirect: "manual",
        signal: withTimeout(signal, READINESS_FETCH_TIMEOUT_MS),
      });
    } catch {
      // Connection refused while the tunnel settles: try again.
      if (attempt < READINESS_ATTEMPTS) await sleep(READINESS_INTERVAL_MS);
      continue;
    }
    // The body is never diagnostics worth keeping: cancel it on every
    // attempt, 200 or not.
    try {
      await response.body?.cancel();
    } catch {
      // Cancel is best-effort cleanup of an unread body.
    }
    if (response.status === 200) return;
    if (attempt < READINESS_ATTEMPTS) await sleep(READINESS_INTERVAL_MS);
  }
  throw new PrdError("service readiness timed out");
}

/**
 * Reads the remote token file over an owned SSH stdout pipe. The value lands
 * in memory only: never in argv, env, logs or a controller file.
 */
async function readToken(config: ProductionConfig, options: SessionOptions): Promise<string> {
  const result = await options.runner.run({
    command: "ssh",
    args: [...SSH_OPTS, "-o", "ExitOnForwardFailure=yes", config.nodeHost, tokenProgram(config.tokenFile)],
    timeoutMs: TOKEN_TIMEOUT_MS,
    signal: options.signal,
  });
  if (result.code !== 0) throw new PrdError("token file could not be read on the node");
  const token = result.stdout.replace(/\s+$/u, "");
  if (token === "" || /\s/u.test(token)) {
    throw new PrdError("token file must hold a single-line token");
  }
  return token;
}

/**
 * Bounded, reverse-order, idempotent shutdown of the owned children. Each
 * stop is capped; a hung reap is abandoned (the child was SIGKILL'd) rather
 * than blocking the session. Popping the typed queue keeps the storage
 * free of `undefined` holes.
 */
async function closeChildren(children: ManagedProcess[]): Promise<void> {
  while (children.length > 0) {
    const proc = children.pop();
    if (proc === undefined) break;
    try {
      await Promise.race([
        proc.stop(),
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, STOP_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
    } catch {
      // Controlled: cleanup never escalates into a new error.
    }
  }
}

function parseKvBody(text: string, group: VaultGroup): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PrdError(`kv group ${group} returned invalid JSON`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PrdError(`kv group ${group} returned an unexpected shape`);
  }
  const outer: unknown = (parsed as Record<string, unknown>).data;
  if (outer === undefined || outer === null || typeof outer !== "object" || Array.isArray(outer)) {
    throw new PrdError(`kv group ${group} returned an unexpected shape`);
  }
  // KV v2 wraps the values as `data.data`; a flat `data` map is accepted.
  const asOuter = outer as Record<string, unknown>;
  const inner: unknown = asOuter.data !== undefined ? asOuter.data : outer;
  if (inner === undefined || inner === null || typeof inner !== "object" || Array.isArray(inner)) {
    throw new PrdError(`kv group ${group} returned an unexpected shape`);
  }
  // The record is preserved verbatim: KV-v2 may hold non-string operator
  // metadata (numbers, objects). Consumers validate the keys and values they
  // actually use and skip undeclared metadata; error text never carries the
  // body.
  return inner as Record<string, unknown>;
}

/**
 * Reads a bounded response body as text. Over the budget, or an
 * unreadable stream, is a controlled error — never a raw network or
 * decoder failure, and never raw body text.
 */
async function readBoundedBody(response: Response, group: VaultGroup): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    total += value.byteLength;
    if (total > KV_BODY_BUDGET) {
      try {
        await reader.cancel();
      } catch {
        // The cancel is best-effort cleanup on the overflow path.
      }
      throw new PrdError(`kv group ${group} body exceeds the budget`);
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

/**
 * Watches an owned forward's terminal state: any exit code (a code-0 exit
 * still terminates the handle), any start failure or a bounded timeout all
 * count as terminal. No process scanning: only the exact handles we
 * started are watched.
 */
function watchTerminal(proc: ManagedProcess): {
  dead: Promise<void>;
  isDead: () => boolean;
} {
  let resolveDead: () => void = () => {};
  const dead = new Promise<void>((resolve) => {
    resolveDead = resolve;
  });
  let terminal = false;
  const mark = (): void => {
    if (terminal) return;
    terminal = true;
    resolveDead();
  };
  void proc.result.then(mark, mark);
  return { dead, isDead: () => terminal };
}

/**
 * Confirms a local forward port is free on loopback. The default attempts a
 * real TCP bind on `127.0.0.1`; the promise settles only in the
 * `server.close` callback, after the port is released again, so a bind
 * issued right after the check cannot race the check's own socket. The
 * check is injectable (like `options.fetcher`) so tests never depend on the
 * machine's ports. The race with the ssh bind is a declared limitation: the
 * local port can be taken between the check and the `ssh` bind. The window
 * is short, but it is not fully closed: within it, the token can reach
 * whoever took the port before the forward dies.
 */
export type CheckPortFree = (port: number) => Promise<boolean>;

export const defaultCheckPortFree: CheckPortFree = (port) =>
  new Promise<boolean>((resolve) => {
    const server = createServer();
    let settled = false;
    let closing = false;
    let free: boolean | null = null;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    // Settle in the `close` callback: the port is free only after it.
    const release = (): void => {
      if (closing) return;
      closing = true;
      server.close(() => finish(free ?? false));
    };
    // A local bind cannot legitimately hang; bound the attempt (and the
    // release) like every other session step and fail closed: a close that
    // never settles is force-settled with the bind outcome, already known.
    const timer = setTimeout(() => {
      release();
      finish(free ?? false);
    }, STOP_TIMEOUT_MS);
    timer.unref?.();
    server.once("error", () => {
      free = false;
      release();
    });
    server.listen({ port, host: "127.0.0.1" }, () => {
      free = true;
      release();
    });
  });

/**
 * Opens the production session: the owned SSH forwards (Bao tunnel for an
 * `http:` origin, and the kubectl port-forward when `sqld` is requested),
 * bounded readiness, the token pipe, and a scoped KV reader. A failure at
 * any step stops only the exact children started here, in reverse order.
 *
 * Fail-closed on the owned handles: every required forward's terminal
 * state (any exit code, or a start/readiness failure) aborts the session
 * signal and is checked before readiness settles, before the token is
 * read, and before every KV read and SQL fetch. A successful HTTP 200 is
 * never evidence while its owned SSH handle is already terminal.
 */
export async function openProductionSession(
  config: ProductionConfig,
  options: SessionOptions & { checkPortFree?: CheckPortFree },
): Promise<ProductionSession> {
  assertConfig(config);
  const fetcher: HttpFetcher = options.fetcher ?? fetch;
  const checkPortFree: CheckPortFree = options.checkPortFree ?? defaultCheckPortFree;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const origin = parseBaoOrigin("bao address", config.baoAddress);
  const children: ManagedProcess[] = [];
  const sessionAbort = new AbortController();
  // The signal that guards readiness, the token pipe, KV reads and the SQL
  // adapter: the caller's signal (if any) plus the fail-closed abort that
  // fires when any owned forward is terminal.
  const internalSignal: AbortSignal =
    options.signal !== undefined
      ? AbortSignal.any([options.signal, sessionAbort.signal])
      : sessionAbort.signal;
  const runnerOptions: SessionOptions = { ...options, signal: internalSignal };
  let closed = false;
  const closeAll = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await closeChildren(children);
  };
  try {
    // The loopback ports this session will actually bind, in use order.
    // An occupied port is a controlled refusal before any forward, token
    // read or fetch. The declared race window: the local port can be taken
    // between the check and the `ssh` bind. The window is short, but it is
    // not fully closed: within it, the token can reach whoever took the
    // port before the forward dies.
    const localPorts: number[] = [];
    if (origin.scheme === "http") localPorts.push(config.baoPort);
    if (options.sqld) localPorts.push(config.sqldPort);
    for (const port of localPorts) {
      if (!(await checkPortFree(port))) {
        throw new PrdError("a local forward port is already in use");
      }
    }
    if (origin.scheme === "http") {
      const proc = options.runner.start({
        command: "ssh",
        args: [
          ...SSH_OPTS,
          "-o",
          "ExitOnForwardFailure=yes",
          "-N",
          "-L",
          `127.0.0.1:${config.baoPort}:${origin.host}:${origin.port}`,
          config.nodeHost,
        ],
        timeoutMs: TUNNEL_TIMEOUT_MS,
        signal: internalSignal,
      });
      void proc.result.catch(() => {});
      children.push(proc);
    }
    if (options.sqld) {
      const proc = options.runner.start({
        command: "ssh",
        args: [
          ...SSH_FORWARD_OPTS,
          "-o",
          "ExitOnForwardFailure=yes",
          "-L",
          `127.0.0.1:${config.sqldPort}:127.0.0.1:${config.sqldPort}`,
          config.sqldNodeHost,
          kubectlProgram(config),
        ],
        timeoutMs: TUNNEL_TIMEOUT_MS,
        signal: internalSignal,
      });
      void proc.result.catch(() => {});
      children.push(proc);
    }
    // Fail-closed: any owned forward reaching a terminal state aborts the
    // session signal. Only the exact handles started here are watched.
    const watches = children.map((proc) => watchTerminal(proc));
    const forwardDead: Promise<void> =
      watches.length === 0
        ? new Promise<void>(() => {})
        : Promise.race(watches.map((watch) => watch.dead));
    const anyDead = (): boolean => watches.some((watch) => watch.isDead());
    void forwardDead.then(() => {
      sessionAbort.abort();
    });
    const readyOrDie = async (url: string): Promise<void> => {
      const ready = waitReady(url, fetcher, sleep, internalSignal);
      ready.catch(() => {});
      // Race readiness against the owned handles going terminal: an
      // unrelated listener answering 200 is not evidence.
      const raced = await Promise.race([
        ready.then(() => "ready" as const),
        forwardDead.then(() => "dead" as const),
      ]).catch((error: unknown): "ready" | "dead" => {
        if (error instanceof PrdError && error.message === "session aborted" && anyDead()) {
          return "dead";
        }
        throw error;
      });
      if (raced === "dead" || anyDead()) {
        throw new PrdError("owned forward terminated");
      }
    };
    const baoBase =
      origin.scheme === "http"
        ? `http://127.0.0.1:${config.baoPort}`
        : `https://${origin.host}:${origin.port}`;
    await readyOrDie(`${baoBase}/v1/sys/health`);
    if (options.sqld) {
      await readyOrDie(`http://127.0.0.1:${config.sqldPort}/health`);
    }
    let token: string;
    try {
      token = await readToken(config, runnerOptions);
    } catch (error) {
      // A forward that died mid-read is a controlled session failure, not
      // a raw child error.
      if (anyDead()) throw new PrdError("owned forward terminated");
      throw error;
    }
    // Redaction needles: the token plus every direct (top-level) string value
    // of a KV record read through this session. Nested metadata is never
    // stringified into the set, and non-string values are not needles.
    const redaction: string[] = [token];
    const session: ProductionSession = {
      config,
      redact: (text: string) => redactValues(text, redaction),
      close: closeAll,
      kv: async (group: VaultGroup): Promise<Record<string, unknown>> => {
        // Closed and fail-closed guards run before any backing fetch.
        if (closed) throw new PrdError("session is closed");
        if (anyDead()) throw new PrdError("owned forward terminated");
        if (!KV_GROUPS.has(group)) throw new PrdError("kv group is not allowed");
        const url = `${baoBase}/v1/secret/data/apps/pinar/production/${group}`;
        let response: Response;
        try {
          response = await fetcher(url, {
            headers: { accept: "application/json", "x-vault-token": token },
            method: "GET",
            redirect: "manual",
            signal: withTimeout(internalSignal, KV_TIMEOUT_MS),
          });
        } catch {
          throw new PrdError(`kv group ${group} is unreachable`);
        }
        // The status is decided before the body is read: error bodies are
        // arbitrary and are never parsed or surfaced.
        if (response.status === 404) throw new PrdError(`kv group ${group} not found`);
        if (response.status < 200 || response.status >= 300) {
          throw new PrdError(`kv group ${group} read failed with status ${response.status}`);
        }
        let text: string;
        try {
          text = await readBoundedBody(response, group);
        } catch (error) {
          if (error instanceof PrdError) throw error;
          throw new PrdError(`kv group ${group} body read failed`);
        }
        const record = parseKvBody(text, group);
        for (const value of Object.values(record)) {
          if (typeof value === "string") redaction.push(value);
        }
        return record;
      },
    };
    if (options.sqld) {
      // The adapter is guarded for the whole session: a later tunnel exit
      // (or the caller's abort) rejects before the backing fetch runs.
      session.sqld = createSqldFetch(config.sqldHost, config.sqldPort, fetcher, internalSignal);
    }
    return session;
  } catch (error) {
    await closeAll();
    throw error;
  }
}
