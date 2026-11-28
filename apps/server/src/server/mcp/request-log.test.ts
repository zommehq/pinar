import { expect, test } from "bun:test";
import { logMcpRequest, logMcpTool } from "./request-log";

test("quotes and bounds untrusted fields without logging arguments or credentials", () => {
  const lines: string[] = [];
  const original = console.info;
  console.info = (line: string) => { lines.push(line); };
  try {
    const summary = {
      method: "tools/call\nforged=true",
      tool: 'pinar.echo\r\n"injected"',
      client: "x".repeat(100),
      protocol: "2025-11-25",
      arguments: { secret: "secret-argument" },
      token: "pinar_ak_secret-token",
      hash: "secret-hash",
      keyName: "secret-name",
    };
    logMcpRequest(summary, "key-id", "req\nforged", "core,pins\nforged");
    logMcpTool("pinar.echo\nforged", "timeout", 25_000);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('mcp request toolsets="core,pins\\nforged" method="tools/call\\nforged=true" tool="pinar.echo\\r\\n\\\"injected\\\"" key="key-id" client="' + "x".repeat(80) + '" protocol="2025-11-25" request="req\\nforged"');
    expect(lines[1]).toBe('mcp tool "pinar.echo\\nforged" timeout 25000');
    for (const line of lines) {
      expect(line).not.toMatch(/[\r\n]/);
      expect(line).not.toMatch(/secret-|arguments|token|hash|keyName/);
    }
  } finally {
    console.info = original;
  }
});

test("logs an empty toolset selection when the URL does not restrict the catalog", () => {
  const lines: string[] = [];
  const original = console.info;
  console.info = (line: string) => { lines.push(line); };
  try {
    logMcpRequest({}, "key-id", null);
    expect(lines).toEqual(['mcp request toolsets="" method="" tool="" key="key-id" client="" protocol="" request=""']);
  } finally {
    console.info = original;
  }
});
