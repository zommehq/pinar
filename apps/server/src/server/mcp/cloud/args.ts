import { sanitizeUrl } from "@pinar/shared/privacy";
import { McpToolError } from "../../mcp-protocol";
import { MCP_MAX_ARGUMENT_LENGTH, MCP_MAX_LIST_SIZE } from "../../mcp-tools-cloud";

export const MCP_MAX_NAME_LENGTH = 200;

export function mcpInvalidArgument(message: string): never {
  throw new McpToolError(message, { code: "VALIDATION", key: "errors.mcp.invalidArgument" });
}

export function mcpTextArg(args: Record<string, unknown>, name: string, maxLength = MCP_MAX_ARGUMENT_LENGTH) {
  const value = args[name];
  if (typeof value !== "string") mcpInvalidArgument(`${name} is required`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    mcpInvalidArgument(`${name} is invalid`);
  }
  return trimmed;
}

export function mcpOptionalTextArg(args: Record<string, unknown>, name: string, maxLength = MCP_MAX_ARGUMENT_LENGTH) {
  const value = args[name];
  if (value === undefined || value === null || value === "") return null;
  return mcpTextArg(args, name, maxLength);
}

export function mcpResourceIdArg(args: Record<string, unknown>, name: string) {
  const value = mcpTextArg(args, name, MCP_MAX_ARGUMENT_LENGTH);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) mcpInvalidArgument(`${name} is invalid`);
  return value;
}

export function mcpPinResourceIdArg(args: Record<string, unknown>, name: string) {
  const value = mcpTextArg(args, name, MCP_MAX_ARGUMENT_LENGTH);
  if (/^[A-Za-z0-9_-]{1,128}$/.test(value) || /^[A-Za-z0-9_-]{8,64}:p\d{1,6}$/.test(value)) return value;
  mcpInvalidArgument(`${name} is invalid`);
}

export function mcpLimitArg(args: Record<string, unknown>, name: string, fallback: number) {
  const value = args[name];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MCP_MAX_LIST_SIZE) {
    mcpInvalidArgument(`${name} must be an integer between 1 and ${MCP_MAX_LIST_SIZE}`);
  }
  return value;
}

export function mcpOffsetArg(args: Record<string, unknown>) {
  const value = args.offset;
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 10_000) {
    mcpInvalidArgument("offset must be an integer between 0 and 10000");
  }
  return value;
}

export function mcpOptionalResourceIdArg(args: Record<string, unknown>, name: string) {
  const value = mcpOptionalTextArg(args, name);
  if (value === null) return null;
  return mcpResourceIdArg(args, name);
}

export function mcpNameArg(args: Record<string, unknown>) {
  return mcpTextArg(args, "name", MCP_MAX_NAME_LENGTH);
}

export function mcpStringArrayArg(args: Record<string, unknown>, name: string, required = true) {
  const raw = args[name];
  if (raw === undefined && !required) return [];
  if (!Array.isArray(raw) || raw.length > MCP_MAX_LIST_SIZE) {
    mcpInvalidArgument(`${name} must contain at most ${MCP_MAX_LIST_SIZE} items`);
  }
  const values = raw.map((value) => {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
      mcpInvalidArgument(`${name} contains an invalid id`);
    }
    return value;
  });
  if (new Set(values).size !== values.length) mcpInvalidArgument(`${name} contains duplicates`);
  return values;
}

export function mcpCollectionPlacementsArg(args: Record<string, unknown>) {
  const raw = args.items;
  if (!Array.isArray(raw) || raw.length > MCP_MAX_LIST_SIZE) {
    mcpInvalidArgument(`items must contain at most ${MCP_MAX_LIST_SIZE} items`);
  }
  const seen = new Set<string>();
  return raw.map((value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      mcpInvalidArgument("items contains an invalid placement");
    }
    const id = value.id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || seen.has(id)) {
      mcpInvalidArgument("items contains an invalid or duplicate id");
    }
    seen.add(id);
    const parentId = value.parentId;
    if (parentId !== null && parentId !== undefined
      && (typeof parentId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(parentId))) {
      mcpInvalidArgument("items contains an invalid parentId");
    }
    return { id, parentId: typeof parentId === "string" ? parentId : null };
  });
}

// Session page URLs must parse, use http(s), and carry no embedded
// credentials; the stored url is the shared sanitizer's redacted form and
// only its category list is kept (never the secret values).
export function mcpSessionUrl(value: unknown, name: string) {
  if (typeof value !== "string") mcpInvalidArgument(`${name} is required`);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    mcpInvalidArgument(`${name} is invalid`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") mcpInvalidArgument(`${name} is invalid`);
  if (parsed.username || parsed.password) mcpInvalidArgument(`${name} is invalid`);
  const sanitized = sanitizeUrl(parsed.toString());
  return { redacted: sanitized.redacted, url: sanitized.url };
}

export function mcpIsRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
