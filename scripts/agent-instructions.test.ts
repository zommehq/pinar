// The versioned agent instructions are public (PIN-136). Tools that maintain
// local agent setup write managed blocks into the instruction file they find
// (`soho setup` and `ai-memory install-instructions` without a local target),
// and maintainer operations once lived in the same file. This guard keeps
// both out of the published AGENTS.md and the CLAUDE.md that imports it.
// Adapted from Cinzel's guard (CIN-125).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const agents = readFileSync(`${ROOT}AGENTS.md`, "utf8");
const claude = readFileSync(`${ROOT}CLAUDE.md`, "utf8");

const MANAGED_BLOCK_MARKERS = [
  "<!-- ai-memory:start",
  "<!-- ai-memory:end",
  "<!-- soho:start",
  "<!-- soho:end",
];

// Traces of the maintainers' private operation: hosts, secret-store paths,
// private tooling folders and the managed sections' headings.
const PRIVATE_MARKERS = [
  /hostinger/i,
  /secret\/apps\/pinar/,
  /\bopenbao\b/i,
  /djalmajr\.dev/,
  /\.soho\//,
  /^## Long-term memory \(ai-memory\)/m,
  /^## Multi-agent workflow \(soho\)/m,
];

describe("public agent instructions", () => {
  test("AGENTS.md carries no managed block from local agent tooling", () => {
    expect(MANAGED_BLOCK_MARKERS.filter((marker) => agents.includes(marker))).toEqual([]);
  });

  test("AGENTS.md carries no trace of the private operation", () => {
    expect(PRIVATE_MARKERS.filter((marker) => marker.test(agents)).map(String)).toEqual([]);
  });

  test("CLAUDE.md only imports AGENTS.md", () => {
    expect(claude.trim()).toBe("@AGENTS.md");
  });
});
