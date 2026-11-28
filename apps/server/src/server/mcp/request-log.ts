import type { McpRequestSummary } from "../mcp-protocol";

function field(value: string | null | undefined) {
  return JSON.stringify((value ?? "").slice(0, 80));
}

export function logMcpRequest(summary: McpRequestSummary, keyId: string, requestId: string | null, toolsets = "") {
  console.info(`mcp request toolsets=${field(toolsets)} method=${field(summary.method)} tool=${field(summary.tool)} key=${field(keyId)} client=${field(summary.client)} protocol=${field(summary.protocol)} request=${field(requestId)}`);
}

export function logMcpTool(name: string, outcome: "ok" | "error" | "timeout", milliseconds: number) {
  console.info(`mcp tool ${field(name)} ${outcome} ${Math.max(0, Math.round(milliseconds))}`);
}
