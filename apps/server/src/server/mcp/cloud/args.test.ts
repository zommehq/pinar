import { expect, test } from "bun:test";
import { mcpLimitArg, mcpOffsetArg, mcpOptionalResourceIdArg, mcpPinResourceIdArg, mcpResourceIdArg, mcpTextArg } from "./args";

test("accepts pagination boundaries and defaults", () => {
  expect(mcpLimitArg({}, "limit", 100)).toBe(100);
  for (const limit of [1, 100]) expect(mcpLimitArg({ limit }, "limit", 100)).toBe(limit);
  expect(mcpOffsetArg({})).toBe(0);
  for (const offset of [0, 10_000]) expect(mcpOffsetArg({ offset })).toBe(offset);
});

test("rejects invalid pagination with stable validation errors", () => {
  for (const limit of [0, 101, -1, 1.5, "1", null, NaN, Infinity]) {
    expect(() => mcpLimitArg({ limit }, "limit", 100)).toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
  for (const offset of [-1, 10_001, 0.5, "0", null, NaN, Infinity]) {
    expect(() => mcpOffsetArg({ offset })).toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
});

test("keeps resource ids strict and accepts only the bounded legacy pin form", () => {
  expect(mcpPinResourceIdArg({ pinId: "session_legacy:p123456" }, "pinId")).toBe("session_legacy:p123456");
  for (const value of ["../secret", "session_legacy:p1x", "session_legacy:p1234567"]) {
    expect(() => mcpPinResourceIdArg({ pinId: value }, "pinId")).toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
  expect(() => mcpResourceIdArg({ sessionId: "session_legacy:p1" }, "sessionId")).toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  for (const value of [undefined, "", "  ", "\u0000", "x".repeat(513)]) {
    expect(() => mcpTextArg({ query: value }, "query")).toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  }
});

test("text bounds and optional resource ids preserve omission and reject malformed ids", () => {
  expect(mcpTextArg({ query: "x".repeat(256) }, "query")).toHaveLength(256);
  expect(() => mcpTextArg({ query: "x".repeat(257) }, "query")).toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
  for (const value of [undefined, null, ""]) expect(mcpOptionalResourceIdArg({ collectionId: value }, "collectionId")).toBeNull();
  expect(mcpOptionalResourceIdArg({ collectionId: " collection_read " }, "collectionId")).toBe("collection_read");
  expect(() => mcpOptionalResourceIdArg({ batchId: "../batch" }, "batchId")).toThrow(JSON.stringify({ code: "VALIDATION", key: "errors.mcp.invalidArgument" }));
});
