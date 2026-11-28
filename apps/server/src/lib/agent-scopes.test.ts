import { expect, test } from "bun:test";
import {
  ACCOUNT_ONLY_SCOPES,
  AGENT_SCOPES,
  CONTENT_READ_SCOPES,
  CONTENT_WRITE_SCOPES,
  PROTECTED_CHILD_SCOPES,
  isScopeAllowedForResource,
  normalizeAgentScopes,
  scopesForLegacyPermission,
  readScopesFor,
  USER_SCOPES,
} from "./agent-scopes";
import { CLOUD_MCP_TOOLS, CLOUD_TOOL_SCOPES } from "../server/mcp-tools-cloud";

// The catalog size and content are pinned by the hash in assistant/tool-policy.test.ts.
test("covers every tool exactly once and gives the user every non-key scope", () => {
  expect(Object.keys(CLOUD_TOOL_SCOPES).sort()).toEqual(CLOUD_MCP_TOOLS.map((tool) => tool.name).sort());
  expect(USER_SCOPES).toEqual(AGENT_SCOPES.filter((scope) => !scope.startsWith("api_keys:")));
  for (const scopes of Object.values(CLOUD_TOOL_SCOPES)) {
    expect(scopes.every((scope) => AGENT_SCOPES.includes(scope))).toBe(true);
  }
  expect(CLOUD_TOOL_SCOPES["pinar.key_scope"]).toEqual([]);
});

test("REST reads require every scope of the matching Markdown tool", () => {
  expect(readScopesFor("project")).toEqual(["projects:read", "collections:read", "sessions:read", "pins:read"]);
  expect(readScopesFor("collection")).toEqual(["collections:read", "sessions:read", "pins:read"]);
  expect(readScopesFor("batch")).toEqual(["batches:read", "sessions:read", "pins:read"]);
  expect(readScopesFor("session")).toEqual(["sessions:read", "pins:read"]);
  for (const resource of ["project", "collection", "batch", "session"] satisfies Array<"project" | "collection" | "batch" | "session">) {
    expect(readScopesFor(resource)).toEqual(CLOUD_TOOL_SCOPES[`pinar.get_${resource}_markdown`]);
  }
});

const reads = ["projects:read", "collections:read", "batches:read", "sessions:read", "pins:read", "comments:read"];
const writes = ["projects:write", "collections:write", "batches:write", "sessions:write", "pins:write", "comments:write"];
const manage = [
  "projects:read", "projects:write", "collections:read", "collections:write",
  "batches:read", "batches:write", "sessions:read", "sessions:write",
  "pins:read", "pins:write", "comments:read", "comments:write",
];

test("defines the closed scope catalog and groups in canonical order", () => {
  expect(AGENT_SCOPES).toEqual([
    ...manage, "shares:read", "shares:write", "collaborators:read", "collaborators:write",
    "preferences:read", "preferences:write", "api_keys:read", "api_keys:write",
  ]);
  expect(CONTENT_READ_SCOPES).toEqual(reads);
  expect(CONTENT_WRITE_SCOPES).toEqual(writes);
  expect(ACCOUNT_ONLY_SCOPES).toEqual([
    "shares:read", "shares:write", "collaborators:read", "collaborators:write",
    "preferences:read", "preferences:write", "api_keys:read", "api_keys:write",
  ]);
  expect(PROTECTED_CHILD_SCOPES).toEqual(["api_keys:write"]);
});

test("normalizes known strings once in canonical order and rejects non-array input", () => {
  expect(normalizeAgentScopes([
    "comments:write", "projects:read", "unknown:read", "projects:read", null, 1,
    {}, ["pins:read"], "PROJECTS:read", "projects:read ", "api_keys:write",
  ])).toEqual(["projects:read", "comments:write", "api_keys:write"]);
  for (const value of [null, undefined, {}, "projects:read", 1, true]) {
    expect(normalizeAgentScopes(value)).toEqual([]);
  }
});

test("allows every catalog scope for accounts and only content reads for resource keys", () => {
  for (const scope of AGENT_SCOPES) {
    expect(isScopeAllowedForResource(scope, "account")).toBe(true);
    for (const resource of ["project", "collection", "batch", "session"]) {
      expect(isScopeAllowedForResource(scope, resource)).toBe(reads.includes(scope));
    }
  }
});

const legacyCases = [
  { permission: "read", expected: reads },
  { permission: "manage", expected: manage },
  { permission: "share", expected: ["shares:write"] },
  { permission: "full", expected: [...manage, "shares:write"] },
] satisfies { permission: "read" | "manage" | "share" | "full"; expected: string[] }[];

for (const { permission, expected } of legacyCases) {
  test(`maps legacy ${permission} exactly without granting account administration`, () => {
    const scopes = scopesForLegacyPermission(permission);
    expect(scopes).toEqual(expected);
    expect(scopes.some((scope) => /^(api_keys|collaborators|preferences):/.test(scope) || scope === "shares:read")).toBe(false);
  });
}
