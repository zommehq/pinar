import { PinReviewError } from "@pinar/shared";
import { McpToolError, type McpErrorCode } from "../../mcp-protocol";
import type { CloudMcpTool } from "./types";

// The database services also serve callers outside the registry. Translate only
// their known legacy domain errors here; structured and infrastructure errors
// retain their identity (including TIMEOUT).
const CONTENT_ERRORS: Record<string, McpErrorCode> = {
  "Cloud subscription required": { code: "FORBIDDEN", key: "errors.billing.subscriptionRequired" },
  "Storage quota exceeded": { code: "FORBIDDEN", key: "errors.storage.quotaExceeded" },
  "Session not found": { code: "NOT_FOUND", key: "errors.session.notFound" },
  "Pin not found": { code: "NOT_FOUND", key: "errors.pin.notFound" },
  "Collection not found": { code: "NOT_FOUND", key: "errors.collection.notFound" },
  "Batch not found": { code: "NOT_FOUND", key: "errors.batch.notFound" },
  "Session id is unavailable": { code: "CONFLICT", key: "errors.session.idUnavailable" },
  "page is invalid": { code: "VALIDATION", key: "errors.mcp.invalidArgument" },
  "reproduction is invalid": { code: "VALIDATION", key: "errors.mcp.invalidArgument" },
};

export function mcpContentTools(tools: CloudMcpTool[]): CloudMcpTool[] {
  return tools.map((tool) => ({
    name: tool.name,
    async run(context, args) {
      try {
        return await tool.run(context, args);
      } catch (error) {
        if (error instanceof PinReviewError) {
          if (error.code === "pin_not_found") {
            throw new McpToolError("Pin not found", { code: "NOT_FOUND", key: "errors.pin.notFound" });
          }
          if (error.code === "invalid_transition") {
            throw new McpToolError("Invalid pin review transition", { code: "CONFLICT", key: "errors.pin.invalidTransition" });
          }
          throw new McpToolError("Invalid pin review", { code: "VALIDATION", key: "errors.mcp.invalidArgument" });
        }
        if (error instanceof McpToolError && !error.code && !error.key
          && Object.hasOwn(CONTENT_ERRORS, error.message)) {
          throw new McpToolError(error.message, CONTENT_ERRORS[error.message]);
        }
        throw error;
      }
    },
  }));
}
