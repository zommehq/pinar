// Isolated browser harness: real local APIs/history/MCP, controlled transport faults.
// No fault setting is read by production. The drop scenario uses the existing
// per-item writer contract; the normal local whole-step transaction is tested separately.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const mode = process.env.PINAR_E2E_BATCH_FAULT;
const home = process.env.PINAR_HOME;
const port = Number(process.env.PORT);
if ((mode !== "refuse" && mode !== "drop") || !home || !Number.isInteger(port) || port < 1 || port > 65534 || (port >= 17373 && port <= 17382)) {
  throw new Error("batch fault harness requires an isolated home, port and explicit fault mode");
}
const resolvedHome = realpathSync(home);
const tempRoot = realpathSync(tmpdir());
if (!resolvedHome.startsWith(tempRoot + sep) || !basename(resolvedHome).startsWith("pinar-e2e-")) {
  throw new Error("batch fault harness refuses a non-fixture PINAR_HOME");
}
const built = resolve(root, "apps/server/.output/server/index.mjs");
if (!existsSync(built)) throw new Error("build:local must run before the batch browser harness");
const started = new Date().toISOString();

const reserve = createServer();
await new Promise<void>((ready) => reserve.listen(0, "127.0.0.1", ready));
const upstreamPort = (reserve.address() as { port: number }).port;
await new Promise<void>((done, reject) => reserve.close((error) => error ? reject(error) : done()));
const upstream = `http://127.0.0.1:${upstreamPort}`;
const child = spawn(process.execPath, [built], { cwd: root, env: { ...process.env, PORT: String(upstreamPort), PINAR_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
child.stdout?.on("data", (data) => process.stdout.write(data));
child.stderr?.on("data", (data) => process.stderr.write(data));
const identity = () => {
  try { return execFileSync("ps", ["-p", String(child.pid), "-o", "lstart=,comm="], { encoding: "utf8" }).trim(); }
  catch { return null; }
};
const childIdentity = identity();
writeFileSync(join(home, "batch-harness.json"), JSON.stringify({ mode, port, root, started, upstreamPort, childPid: child.pid, childIdentity }));
const stalledCalls: Array<() => void> = [];
let closing = false;
let server: ReturnType<typeof Bun.serve> | undefined;
async function shutdown() {
  if (closing) return;
  closing = true;
  for (const release of stalledCalls.splice(0)) release();
  await server?.stop(true);
  if (child.exitCode === null && child.signalCode === null && childIdentity && identity() === childIdentity) child.kill("SIGTERM");
  if (child.exitCode === null && child.signalCode === null) await Promise.race([new Promise<void>((done) => child.once("exit", () => done())), Bun.sleep(5000)]);
  if (child.exitCode === null && child.signalCode === null && childIdentity && identity() === childIdentity) child.kill("SIGKILL");
  if (child.exitCode === null && child.signalCode === null) await Promise.race([new Promise<void>((done) => child.once("exit", () => done())), Bun.sleep(5000)]);
  const ended = child.exitCode !== null || child.signalCode !== null;
  writeFileSync(join(home, "batch-harness-stop.json"), JSON.stringify({ stopped: new Date().toISOString(), childPid: child.pid, childExit: child.exitCode, childSignal: child.signalCode, childObservedEnded: ended }));
  return ended;
}
process.on("SIGTERM", () => { void shutdown().then((ended) => process.exit(ended ? 0 : 1)); });
process.on("SIGINT", () => { void shutdown().then((ended) => process.exit(ended ? 0 : 1)); });
child.once("exit", (code) => { if (!closing) { console.error(`fixture web server exited (${code})`); void shutdown().then(() => process.exit(1)); } });

try {
  let ready = false;
  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    try { if ((await fetch(upstream + "/api/health")).ok) { ready = true; break; } } catch { /* startup */ }
    await Bun.sleep(100);
  }
  if (!ready) throw new Error("fixture web server did not become healthy");
  // Dynamic imports happen only after the guarded PINAR_HOME is established.
  const { handleApiRequest, handlePublicRequest } = await import("../../../apps/server/src/server/api.local");
  const { localAssistantDeps } = await import("../../../apps/server/src/server/assistant/local-deps");
  const { handleAssistantRequest } = await import("../../../apps/server/src/server/assistant/http");
  const { denyUnauthorizedLocalApi, localApiPreflightResponse, withLocalApiHeaders } = await import("../../../apps/server/src/server/local-api-policy");
  const { McpToolError } = await import("../../../apps/server/src/server/mcp-protocol");
  const faulted = new Set<string>();
  server = Bun.serve({
    hostname: "127.0.0.1", port, idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/assistant/")) {
        if (request.method === "OPTIONS") return localApiPreflightResponse(request);
        const denied = await denyUnauthorizedLocalApi(request);
        if (denied) return denied;
        const deps = localAssistantDeps(request);
        const match = request.method === "POST" ? url.pathname.match(/^\/api\/assistant\/proposals\/([^/]+)\/confirm$/) : null;
        if (match && deps.proposalWriter) {
          const proposal = await deps.store.getProposal(match[1]);
          const ids = proposal?.tool === "pinar.move_sessions" && Array.isArray(proposal.args.sessionIds) ? proposal.args.sessionIds : [];
          const target = typeof ids[1] === "string" ? ids[1] : null;
          const writer = deps.proposalWriter;
          const inject = async <T>(tool: string, args: Record<string, unknown>, call: () => Promise<T>): Promise<T> => {
            const key = `${match[1]}:${target}`;
            if (target && tool === "pinar.move_session" && args.sessionId === target && !faulted.has(key)) {
              faulted.add(key);
              if (mode === "refuse") throw new McpToolError("synthetic handler refusal");
              // An unavailable executor has no live catch/finally evidence about
              // later items. Keep this transport unresolved until teardown so
              // the real read-only stale projection must rely on receipts.
              return new Promise<T>((_resolve, reject) => {
                stalledCalls.push(() => reject(new Error("synthetic transport closed at fixture teardown")));
              });
            }
            return call();
          };
          deps.proposalWriter = mode === "refuse" ? {
            atomicStep: true,
            run: (step, body) => writer.run(step, (scope) => body({ ...scope, host: {
              callTool: (tool, args, receipt) => inject(tool, args, () => scope.host.callTool(tool, args, receipt)),
            } })),
          } : {
            atomicStep: false,
            run: (step, body) => body({ reader: deps.reader, store: deps.store, host: {
              callTool: (tool, args, receipt) => inject(tool, args, () => writer.run(step, (scope) => scope.host.callTool(tool, args, receipt))),
            } }),
          };
        }
        const response = await handleAssistantRequest(request, deps) ?? new Response("Not found", { status: 404 });
        return withLocalApiHeaders(request, response);
      }
      if (url.pathname.startsWith("/api/")) {
        const response = await handleApiRequest(request);
        if (response) return response;
      }
      if (request.method === "GET" && (/^\/(shots|v|p|c|b)\//.test(url.pathname) || url.pathname === "/install.sh" || url.pathname === "/install.ps1")) {
        return handlePublicRequest(request);
      }
      const destination = new URL(url.pathname + url.search, upstream);
      return fetch(new Request(destination, request));
    },
  });
  console.log(JSON.stringify({ fixtureReady: true, port, upstreamPort, mode, home }));
} catch (error) {
  await shutdown();
  throw error;
}
