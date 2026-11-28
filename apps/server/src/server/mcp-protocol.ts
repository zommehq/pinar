import { createMCPServer, type MCPServer, type MCPHandleOptions } from "@tanstack/ai-mcp/server";
import { toolDefinition, type SchemaInput } from "@tanstack/ai";

export interface McpToolDefinition {
  description: string;
  inputSchema: {
    properties?: Record<string, unknown>;
    required?: string[];
    type: "object";
  };
  name: string;
}

export interface McpCallerIdentity {
  clientId: string;
  principalId?: string | null;
}

export interface McpProtocolHandlers {
  callTool: (name: string, args: Record<string, unknown>, deadlineSignal?: AbortSignal) => Promise<unknown>;
  caller?: McpCallerIdentity;
  instructions?: string;
  portableLegacySessions?: boolean;
  tools: McpToolDefinition[];
  deadlineMs?: number;
  onRequest?: (summary: McpRequestSummary) => void;
  onTool?: (name: string, outcome: "ok" | "error" | "timeout", milliseconds: number) => void;
  // Structured error for an unexpected tool failure; without it the text stays generic.
  internalError?: McpErrorCode;
  unknownToolError?: McpErrorCode;
  toolAvailable?: (name: string) => boolean;
}

export interface McpRequestSummary {
  method?: string;
  tool?: string;
  client?: string;
  protocol?: string;
}

export interface McpErrorCode {
  code: string;
  key: string;
}

export class McpToolError extends Error {
  readonly code?: string;
  readonly key?: string;

  constructor(message: string, details?: McpErrorCode) {
    super(details ? JSON.stringify(details) : message);
    this.name = "McpToolError";
    this.code = details?.code;
    this.key = details?.key;
  }
}

export async function raceDeadline<T>(operation: (signal?: AbortSignal) => Promise<T>, deadlineMs?: number): Promise<T> {
  if (deadlineMs === undefined) return operation();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The database does not receive an abort signal: a write may finish after TIMEOUT.
    return await Promise.race([
      Promise.resolve().then(() => operation(controller.signal)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new McpToolError("Timeout", { code: "TIMEOUT", key: "errors.common.timeout" });
          reject(error);
          controller.abort(error);
        }, deadlineMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const MAX_REQUEST_BYTES = 256 * 1024;
const MAX_TOOL_RESPONSE_BYTES = 1024 * 1024;
const MCP_ACCEPT = "application/json, text/event-stream";
const PORTABLE_SESSION_LIMIT = 1024;
const PORTABLE_SESSION_OWNER_LIMIT = 64;
const DEFAULT_CLOUD_INSTRUCTIONS = "Pinar Cloud tools act only within the authenticated user's current permissions.";

const serverCache = new WeakMap<McpToolDefinition[], MCPServer>();

interface PortableAssociation {
  account: string | null;
  local: string;
  owner: string | null;
}

interface PortableSessions {
  associations: Map<string, PortableAssociation>;
  opening: Map<string, Promise<string | null>>;
}

interface PortableRequest {
  caller?: McpCallerIdentity;
  headers: Headers;
  method?: string;
  options: MCPHandleOptions;
  raw: string;
  request: Request;
  server: MCPServer;
}

const portableSessions = new WeakMap<MCPServer, PortableSessions>();

function sessionsFor(server: MCPServer): PortableSessions {
  let state = portableSessions.get(server);
  if (!state) {
    state = { associations: new Map(), opening: new Map() };
    portableSessions.set(server, state);
  }
  return state;
}

/** The oldest association of the account holding the most; ties go to the account with the oldest entry. */
function oldestOfLargestAccount(associations: Map<string, PortableAssociation>): string | undefined {
  const accounts = new Map<string | null, { count: number; oldest: string }>();
  for (const [key, { account }] of associations) {
    const entry = accounts.get(account);
    if (entry) entry.count += 1;
    else accounts.set(account, { count: 1, oldest: key });
  }
  let largest: { count: number; oldest: string } | undefined;
  for (const entry of accounts.values()) {
    if (!largest || entry.count > largest.count) largest = entry;
  }
  return largest?.oldest;
}

/**
 * Evicts the key's own oldest association first, so one key opening many
 * sessions cannot push out another key's association on the same catalog. At
 * the global cap the largest account gives one up, so an account with many keys
 * loses its own before any smaller account does. An evicted library session is
 * left to the library's idle sweep.
 */
function associate(state: PortableSessions, token: string, local: string, account: string | null) {
  const owner = tokenOwner(token);
  let own = 0;
  let oldestOwn: string | undefined;
  for (const [key, association] of state.associations) {
    if (association.owner !== owner) continue;
    own += 1;
    oldestOwn ??= key;
  }
  if (own >= PORTABLE_SESSION_OWNER_LIMIT && oldestOwn !== undefined) {
    state.associations.delete(oldestOwn);
  } else if (state.associations.size >= PORTABLE_SESSION_LIMIT) {
    const evicted = oldestOfLargestAccount(state.associations);
    if (evicted !== undefined) state.associations.delete(evicted);
  }
  state.associations.set(token, { account, local, owner });
}

async function ownerDigest(caller?: McpCallerIdentity): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([caller?.clientId ?? null, caller?.principalId ?? null]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function tokenOwner(token: string): string | null {
  if (token.length > 128 || !token.startsWith("pms1.") || !/^[A-Za-z0-9_-]+$/.test(token.slice(5))) return null;
  try {
    const parsed: unknown = JSON.parse(atob(token.slice(5).replace(/-/g, "+").replace(/_/g, "/")));
    if (!isRecord(parsed) || Object.keys(parsed).length !== 2 || typeof parsed.o !== "string" || typeof parsed.s !== "string") return null;
    if (!/^[0-9a-f]{32}$/.test(parsed.o) || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(parsed.s)) return null;
    return parsed.o;
  } catch {
    return null;
  }
}

function withSession(response: Response, token: string): Response {
  if (!response.headers.has("mcp-session-id")) return response;
  const headers = new Headers(response.headers);
  headers.set("mcp-session-id", token);
  return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
}

async function openPortableSession(input: PortableRequest, token: string): Promise<string | null> {
  const state = sessionsFor(input.server);
  const cached = state.associations.get(token);
  if (cached) return cached.local;
  const pending = state.opening.get(token);
  if (pending) return pending;
  const opening = (async () => {
    const initialized = await input.server.handle(new Request(input.request.url, {
      body: JSON.stringify({ id: "pinar-resume", jsonrpc: "2.0", method: "initialize", params: {
        capabilities: {}, clientInfo: { name: "pinar-session-resume", version: "1" }, protocolVersion: "2025-11-25",
      } }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json" },
      method: "POST",
    }), input.options);
    const local = initialized.headers.get("mcp-session-id");
    await initialized.text();
    if (initialized.status !== 200 || !local) return null;
    const notified = await input.server.handle(new Request(input.request.url, {
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      headers: { accept: MCP_ACCEPT, "content-type": "application/json", "mcp-session-id": local, "mcp-protocol-version": "2025-11-25" },
      method: "POST",
    }), input.options);
    await notified.text();
    associate(state, token, local, input.caller?.principalId ?? null);
    return local;
  })();
  state.opening.set(token, opening);
  try {
    return await opening;
  } finally {
    state.opening.delete(token);
  }
}

async function isMissingSession(response: Response): Promise<boolean> {
  if (response.status !== 404) return false;
  try {
    const body: unknown = await response.clone().json();
    return isRecord(body) && isRecord(body.error) && body.error.code === -32001;
  } catch {
    return false;
  }
}

async function handlePortableRequest(input: PortableRequest): Promise<Response> {
  const send = (local?: string) => {
    const headers = new Headers(input.headers);
    if (local) headers.set("mcp-session-id", local);
    return input.server.handle(new Request(input.request.url, { body: input.raw, headers, method: "POST" }), input.options);
  };
  const token = input.headers.get("mcp-session-id");
  if (!token && input.method === "initialize") {
    const response = await send();
    const local = response.headers.get("mcp-session-id");
    if (response.status !== 200 || !local) return response;
    const portable = `pms1.${btoa(JSON.stringify({ o: await ownerDigest(input.caller), s: crypto.randomUUID() })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
    associate(sessionsFor(input.server), portable, local, input.caller?.principalId ?? null);
    return withSession(response, portable);
  }
  const owner = token ? tokenOwner(token) : null;
  if (!token || owner === null || owner !== await ownerDigest(input.caller)) return send();
  const state = sessionsFor(input.server);
  const associated = state.associations.get(token)?.local;
  let local = associated ?? await openPortableSession(input, token);
  if (!local) return send();
  let response = await send(local);
  if (associated && await isMissingSession(response)) {
    await response.text();
    if (state.associations.get(token)?.local === local) state.associations.delete(token);
    local = await openPortableSession(input, token);
    response = await send(local ?? undefined);
  }
  return withSession(response, token);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function serverFor(tools: McpToolDefinition[]): MCPServer {
  const cached = serverCache.get(tools);
  if (cached) return cached;
  const server = createMCPServer({
    name: "pinar",
    sessions: "memory",
    tools: tools.map((tool) =>
      toolDefinition({
        description: tool.description,
        inputSchema: tool.inputSchema as SchemaInput,
        name: tool.name,
      }).server(async (input, ctx) => {
        const handlers = (ctx?.context as { handlers?: McpProtocolHandlers } | null | undefined)?.handlers;
        if (!handlers) throw new McpToolError("Tool failed");
        let text: string;
        const started = performance.now();
        let outcome: "ok" | "error" | "timeout" = "ok";
        try {
          const result = await raceDeadline(
            (signal) => handlers.callTool(tool.name, isRecord(input) ? input : {}, signal),
            handlers.deadlineMs,
          );
          text = typeof result === "string" ? result : JSON.stringify(result);
          if (typeof text !== "string") throw new McpToolError("Tool failed", handlers.internalError);
          if (new TextEncoder().encode(text).byteLength > MAX_TOOL_RESPONSE_BYTES) {
            throw new McpToolError("Tool result is too large; narrow the request or query individual sessions");
          }
        } catch (caught) {
          outcome = caught instanceof McpToolError && caught.code === "TIMEOUT" ? "timeout" : "error";
          throw caught instanceof McpToolError ? caught : new McpToolError("Tool failed", handlers.internalError);
        } finally {
          handlers.onTool?.(tool.name, outcome, Math.round(performance.now() - started));
        }
        return text;
      }),
    ),
    version: import.meta.env.VITE_PINAR_VERSION ?? "0.5.0",
  });
  serverCache.set(tools, server);
  return server;
}

function authInfoFor(handlers: McpProtocolHandlers): MCPHandleOptions["authInfo"] {
  const caller = handlers.caller;
  if (!caller) return undefined;
  return {
    clientId: caller.clientId,
    extra: { sub: caller.principalId ?? null },
    scopes: [],
    token: "",
  };
}

async function readBody(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(next.value, { stream: true });
    }
    body += decoder.decode();
    return body;
  } catch {
    return "";
  } finally {
    reader.releaseLock();
  }
}

function rpcError(id: number | string | null, code: number, message: string) {
  return { error: { code, message }, id: id ?? null, jsonrpc: "2.0" };
}

function guardResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    headers: { "Cache-Control": "private, no-store", "Content-Type": "application/json; charset=utf-8" },
    status,
  });
}

export async function handleMcpProtocolRequest(request: Request, handlers: McpProtocolHandlers): Promise<Response> {
  if (request.method === "GET" || request.method === "DELETE") {
    return new Response(null, { headers: { Allow: "POST", "Cache-Control": "private, no-store" }, status: 405 });
  }
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return guardResponse(rpcError(null, -32000, "Forbidden"), 403);
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return guardResponse(rpcError(null, -32600, "Content-Type must be application/json"), 415);
  }
  const raw = await readBody(request);
  if (raw === null) return guardResponse(rpcError(null, -32600, "Request too large"), 413);
  const headers = new Headers(request.headers);
  if (headers.get("accept") === null) headers.set("accept", MCP_ACCEPT);
  let isHandshake = headers.get("mcp-method") === "server/discover";
  let isToolCall = headers.get("mcp-method") === "tools/call";
  let isBatch = false;
  let unsupportedSubscription = false;
  let unknownTool = false;
  let requestId: number | string | null = null;
  const summary: McpRequestSummary = { protocol: headers.get("mcp-protocol-version") ?? undefined };
  try {
    const message: unknown = JSON.parse(raw);
    if (Array.isArray(message)) {
      isBatch = true;
    } else if (isRecord(message)) {
      if (typeof message.id === "number" || typeof message.id === "string") requestId = message.id;
      if (typeof message.method === "string") summary.method = message.method;
      const params = isRecord(message.params) ? message.params : null;
      if (message.method === "tools/call" && typeof params?.name === "string") {
        summary.tool = params.name;
        unknownTool = !handlers.tools.some((tool) => tool.name === params.name)
          || handlers.toolAvailable?.(params.name) === false;
      }
      if ((message.method === "initialize" || message.method === "server/discover") && params) {
        const meta = isRecord(params._meta) ? params._meta : {};
        const rawClient = params.clientInfo ?? meta["io.modelcontextprotocol/clientInfo"];
        const clientInfo = isRecord(rawClient) ? rawClient : null;
        if (typeof clientInfo?.name === "string") summary.client = clientInfo.name;
        const protocol = params.protocolVersion ?? meta["io.modelcontextprotocol/protocolVersion"];
        if (typeof protocol === "string") summary.protocol = protocol;
      }
      unsupportedSubscription = typeof message.method === "string" && (
        message.method.startsWith("subscriptions/") || message.method === "resources/subscribe" || message.method === "resources/unsubscribe"
      );
      if (message.method === "initialize") isHandshake = true;
      if (message.method === "tools/call") isToolCall = true;
    }
  } catch {
    // The library reports malformed bodies with its own parse error.
  }
  if (isBatch) return guardResponse(rpcError(null, -32600, "Batch requests are not supported"), 400);
  handlers.onRequest?.(summary);
  if (unsupportedSubscription) return guardResponse(rpcError(requestId, -32601, "Method not found"), 200);
  if (unknownTool && handlers.unknownToolError) {
    handlers.onTool?.(summary.tool ?? "", "error", 0);
    return guardResponse({ id: requestId, jsonrpc: "2.0", result: {
      ...(headers.get("mcp-protocol-version")?.startsWith("2026-") ? { resultType: "complete" } : {}),
      content: [{ type: "text", text: JSON.stringify(handlers.unknownToolError) }], isError: true,
    } }, 200);
  }
  let toolLogged = false;
  const started = performance.now();
  const requestHandlers: McpProtocolHandlers = {
    ...handlers,
    onTool: (name, outcome, milliseconds) => {
      toolLogged = true;
      handlers.onTool?.(name, outcome, milliseconds);
    },
  };
  let response: Response;
  try {
    const server = serverFor(handlers.tools);
    const options: MCPHandleOptions = {
      authInfo: authInfoFor(handlers),
      context: { handlers: requestHandlers },
    };
    response = handlers.portableLegacySessions && !headers.get("mcp-protocol-version")?.startsWith("2026-")
      ? await handlePortableRequest({ caller: handlers.caller, headers, method: summary.method, options, raw, request, server })
      : await server.handle(new Request(request.url, { body: raw, headers, method: "POST" }), options);
  } finally {
    // Schema and transport refusals do not enter the registered tool callback.
    if (summary.tool && !toolLogged) handlers.onTool?.(summary.tool, "error", Math.round(performance.now() - started));
  }
  const finalHeaders = new Headers(response.headers);
  finalHeaders.set("Cache-Control", "private, no-store");
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
    return new Response(response.body, { headers: finalHeaders, status: response.status, statusText: response.statusText });
  }
  const body = await response.text();
  let finalBody = body;
  if (isHandshake) {
    try {
      const parsed: unknown = JSON.parse(body);
      if (isRecord(parsed) && isRecord(parsed.result) && typeof (parsed.result as Record<string, unknown>).instructions !== "string") {
        const result = parsed.result as Record<string, unknown>;
        const meta = isRecord(result._meta) ? result._meta : null;
        const hasServerInfo = isRecord(result.serverInfo) || (meta !== null && isRecord(meta["io.modelcontextprotocol/serverInfo"]));
        if (hasServerInfo) {
          result.instructions = handlers.instructions ?? DEFAULT_CLOUD_INSTRUCTIONS;
          finalBody = JSON.stringify(parsed);
        }
      }
    } catch {
      // Non-JSON or unexpected handshake bodies pass through unchanged.
    }
  }
  if (isToolCall && response.status === 200 && new TextEncoder().encode(finalBody).byteLength > MAX_TOOL_RESPONSE_BYTES) {
    let id: number | string | null = null;
    let hasResultType = false;
    try {
      const parsed: unknown = JSON.parse(finalBody);
      if (isRecord(parsed)) {
        if (typeof parsed.id === "string" || typeof parsed.id === "number") id = parsed.id;
        const result = isRecord(parsed.result) ? parsed.result : null;
        hasResultType = result !== null && typeof result.resultType === "string";
      }
    } catch {
      // Keep the null id when the oversized envelope is not parseable.
    }
    finalBody = JSON.stringify({
      id: id ?? null,
      jsonrpc: "2.0",
      result: {
        ...(hasResultType ? { resultType: "complete" } : {}),
        content: [{ text: "Tool result is too large; narrow the request or query individual sessions", type: "text" }],
        isError: true,
      },
    });
  }
  return new Response(finalBody, { headers: finalHeaders, status: response.status, statusText: response.statusText });
}
