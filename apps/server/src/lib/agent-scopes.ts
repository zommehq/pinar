export const AGENT_SCOPES = [
  "projects:read", "projects:write",
  "collections:read", "collections:write",
  "batches:read", "batches:write",
  "sessions:read", "sessions:write",
  "pins:read", "pins:write",
  "comments:read", "comments:write",
  "shares:read", "shares:write",
  "collaborators:read", "collaborators:write",
  "preferences:read", "preferences:write",
  "api_keys:read", "api_keys:write",
] as const;

export type AgentScope = typeof AGENT_SCOPES[number];

export const USER_SCOPES: AgentScope[] = AGENT_SCOPES.filter((scope) => !scope.startsWith("api_keys:"));

export function readScopesFor(resourceType: "project" | "collection" | "batch" | "session"): AgentScope[] {
  switch (resourceType) {
    case "project": return ["projects:read", "collections:read", "sessions:read", "pins:read"];
    case "collection": return ["collections:read", "sessions:read", "pins:read"];
    case "batch": return ["batches:read", "sessions:read", "pins:read"];
    case "session": return ["sessions:read", "pins:read"];
  }
}

export const CONTENT_READ_SCOPES: readonly AgentScope[] = [
  "projects:read", "collections:read", "batches:read", "sessions:read", "pins:read", "comments:read",
];

export const CONTENT_WRITE_SCOPES: readonly AgentScope[] = [
  "projects:write", "collections:write", "batches:write", "sessions:write", "pins:write", "comments:write",
];

export const ACCOUNT_ONLY_SCOPES: readonly AgentScope[] = [
  "shares:read", "shares:write", "collaborators:read", "collaborators:write",
  "preferences:read", "preferences:write", "api_keys:read", "api_keys:write",
];

export const PROTECTED_CHILD_SCOPES: readonly AgentScope[] = ["api_keys:write"];

export function normalizeAgentScopes(values: unknown): AgentScope[] {
  if (!Array.isArray(values)) return [];
  return AGENT_SCOPES.filter((scope) => values.includes(scope));
}

export function scopesForLegacyPermission(permission: "read" | "manage" | "share" | "full"): AgentScope[] {
  if (permission === "share") return ["shares:write"];
  if (permission === "read") return [...CONTENT_READ_SCOPES];
  return normalizeAgentScopes([
    ...CONTENT_READ_SCOPES,
    ...CONTENT_WRITE_SCOPES,
    ...(permission === "full" ? ["shares:write"] : []),
  ]);
}

export function isScopeAllowedForResource(scope: AgentScope, resourceType: string): boolean {
  return resourceType === "account" || CONTENT_READ_SCOPES.includes(scope);
}
