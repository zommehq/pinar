import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyLocalApiRequest } from "./local-api-trust";

test("assistant batch polling is sensitive and revision is mutable, both workspace-only", () => {
  const poll = classifyLocalApiRequest("GET", "/api/assistant/proposals/apr_example");
  const revise = classifyLocalApiRequest("POST", "/api/assistant/proposals/apr_example/revise");
  assert.equal(poll?.class, "sensitive-read");
  assert.equal(revise?.class, "mutable");
  assert.deepEqual(poll?.intendedClients, ["workspace"]);
  assert.deepEqual(revise?.intendedClients, ["workspace"]);
  assert.equal(classifyLocalApiRequest("GET", "/api/assistant/proposals/apr_example/revise"), null);
  assert.equal(classifyLocalApiRequest("POST", "/api/assistant/proposals/apr_example"), null);
});
