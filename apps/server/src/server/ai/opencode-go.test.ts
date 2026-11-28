import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isOpenCodeGoEndpoint, OPENCODE_SESSION_HEADER, opencodeSessionId } from "./opencode-go";

describe("isOpenCodeGoEndpoint", () => {
  test("accepts https on the exact host opencode.ai under /inference/go/", () => {
    for (const url of [
      "https://opencode.ai/inference/go/openai/v1",
      "https://opencode.ai/inference/go/",
      "https://opencode.ai:443/inference/go/v1",
      "https://OPENCODE.AI/inference/go/v1",
    ]) {
      assert.equal(isOpenCodeGoEndpoint(url), true, url);
    }
  });

  test("refuses other hosts, lookalikes, http, other paths and malformed URLs", () => {
    for (const url of [
      "https://opencode.ai.evil.com/inference/go/v1",
      "https://evil-opencode.ai/inference/go/v1",
      "https://other.example/v1",
      "http://opencode.ai/inference/go/v1",
      "ftp://opencode.ai/inference/go/v1",
      "https://opencode.ai/v1",
      "https://opencode.ai/inference/other/v1",
      "https://opencode.ai/inference/go",
      "not a url",
      "",
    ]) {
      assert.equal(isOpenCodeGoEndpoint(url), false, url);
    }
  });
});

describe("opencodeSessionId", () => {
  test("prefers a stable id when one is at hand", () => {
    assert.equal(opencodeSessionId("https://opencode.ai/inference/go/v1", "conv-7"), "conv-7");
  });

  test("generates a fresh non-empty id for one-off calls", () => {
    const first = opencodeSessionId("https://opencode.ai/inference/go/v1");
    const second = opencodeSessionId("https://opencode.ai/inference/go/v1");
    assert.ok(first);
    assert.ok(second);
    assert.match(first!, /^[0-9a-f-]{36}$/);
    assert.notEqual(first, second);
    assert.equal(OPENCODE_SESSION_HEADER, "x-opencode-session");
  });

  test("returns nothing for other endpoints", () => {
    for (const url of ["https://opencode.ai.evil.com/inference/go/v1", "https://other.example/v1", "http://opencode.ai/inference/go/v1"]) {
      assert.equal(opencodeSessionId(url), undefined, url);
      assert.equal(opencodeSessionId(url, "conv-7"), undefined, url);
    }
  });
});
