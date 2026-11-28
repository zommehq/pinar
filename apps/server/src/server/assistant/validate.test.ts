import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { validateArgs, type ToolInputSchema } from "./validate";

const schema: ToolInputSchema = {
  properties: {
    limit: { maximum: 50, minimum: 1, type: "integer" },
    name: { maxLength: 80, type: "string" },
  },
  required: ["limit"],
  type: "object",
};

describe("validateArgs (moved from scripts/assistant-bench/tools.ts)", () => {
  test("valid arguments pass", () => {
    assert.deepEqual(validateArgs(schema, { limit: 5, name: "ok" }), []);
  });

  test("required field missing", () => {
    assert.deepEqual(validateArgs(schema, { name: "x" }), ["limit is missing"]);
  });

  test("wrong type and bounds are reported", () => {
    assert.deepEqual(validateArgs(schema, { limit: "five" }), ["limit has invalid type (expected integer)"]);
    assert.deepEqual(validateArgs(schema, { limit: 0 }), ["limit is below minimum 1"]);
    assert.deepEqual(validateArgs(schema, { limit: 51 }), ["limit is above maximum 50"]);
    assert.deepEqual(validateArgs(schema, { limit: 1, name: "n".repeat(81) }), ["name exceeds maxLength 80"]);
  });

  test("undeclared properties are reported", () => {
    assert.deepEqual(validateArgs(schema, { limit: 1, extra: true }), ["extra is not declared"]);
  });

  test("arguments must be a JSON object", () => {
    assert.deepEqual(validateArgs(schema, ["nope"]), ["arguments must be a JSON object"]);
    assert.deepEqual(validateArgs(schema, null), ["arguments must be a JSON object"]);
  });

  test("anyOf accepts one variant and reports when none match", () => {
    // (the top-level arguments are always a JSON object, so the variants
    // are object shapes, as in the real tool inputSchemas)
    const variants: ToolInputSchema = {
      anyOf: [
        { properties: { a: { type: "string" } }, required: ["a"], type: "object" },
        { properties: { n: { type: "integer" } }, required: ["n"], type: "object" },
      ],
    };
    assert.deepEqual(validateArgs(variants, { a: "x" }), []);
    assert.deepEqual(validateArgs(variants, { n: 1 }), []);
    const problems = validateArgs(variants, { n: "x" });
    assert.equal(problems.length, 1);
    assert.ok(problems[0].includes("does not match any allowed variant"), problems[0]);
  });

  test("nested properties and array items", () => {
    const nested: ToolInputSchema = {
      properties: { inner: { properties: { tag: { type: "string" } }, required: ["tag"], type: "object" } },
      required: ["inner"],
      type: "object",
    };
    assert.deepEqual(validateArgs(nested, {}), ["inner is missing"]);
    assert.deepEqual(validateArgs(nested, { inner: {} }), ["inner.tag is missing"]);
    assert.deepEqual(validateArgs(nested, { inner: { tag: 1 } }), ["inner.tag has invalid type (expected string)"]);

    const items: ToolInputSchema = {
      properties: { tags: { items: { type: "string" }, type: "array" } },
      type: "object",
    };
    assert.deepEqual(validateArgs(items, { tags: ["a", 1] }), ["tags[1] has invalid type (expected string)"]);
  });
});

describe("validateArgs: enum, minLength and declared property names", () => {
  test("enum accepts a listed value and cites the allowed values otherwise", () => {
    const resourceType: ToolInputSchema = { enum: ["batch", "collection", "project", "session"], type: "string" };
    const schema: ToolInputSchema = { properties: { resourceType }, required: ["resourceType"], type: "object" };
    assert.deepEqual(validateArgs(schema, { resourceType: "session" }), []);
    assert.deepEqual(validateArgs(schema, { resourceType: "invalid" }), ["resourceType must be one of \"batch\" | \"collection\" | \"project\" | \"session\""]);
    const single: ToolInputSchema = { properties: { flag: { enum: [true], type: "boolean" } }, type: "object" };
    assert.deepEqual(validateArgs(single, { flag: true }), []);
    assert.deepEqual(validateArgs(single, { flag: false }), ["flag must be one of true"]);
  });

  test("a string enum accepts a padded listed value, as the consumers trim it", () => {
    const schema: ToolInputSchema = {
      properties: { resourceType: { enum: ["batch", "collection", "project", "session"], type: "string" } },
      required: ["resourceType"],
      type: "object",
    };
    assert.deepEqual(validateArgs(schema, { resourceType: " session " }), []);
    assert.deepEqual(validateArgs(schema, { resourceType: "\tbatch\n" }), []);
    assert.deepEqual(validateArgs(schema, { resourceType: " sess ion " }), ["resourceType must be one of \"batch\" | \"collection\" | \"project\" | \"session\""]);
    assert.deepEqual(validateArgs(schema, { resourceType: "   " }), ["resourceType must be one of \"batch\" | \"collection\" | \"project\" | \"session\""]);
  });

  test("minLength applies at root, nested objects and array items", () => {
    const schema: ToolInputSchema = {
      properties: {
        inner: { properties: { tag: { minLength: 2, type: "string" } }, type: "object" },
        query: { minLength: 1, type: "string" },
        tags: { items: { minLength: 2, type: "string" }, type: "array" },
      },
      type: "object",
    };
    assert.deepEqual(validateArgs(schema, {}), []);
    assert.deepEqual(validateArgs(schema, { query: "" }), ["query is empty"]);
    assert.deepEqual(validateArgs(schema, { query: " " }), [], "a space has length 1; trimming is a separate, caller-specific rule");
    assert.deepEqual(validateArgs(schema, { inner: { tag: "" } }), ["inner.tag is empty"]);
    assert.deepEqual(validateArgs(schema, { inner: { tag: "x" } }), ["inner.tag is shorter than minLength 2"]);
    assert.deepEqual(validateArgs(schema, { tags: ["ok", ""] }), ["tags[1] is empty"]);
  });

  test("inherited object names are undeclared at root and nested levels", () => {
    const nested: ToolInputSchema = { properties: { inner: { properties: { tag: { type: "string" } }, type: "object" } }, type: "object" };
    for (const name of ["toString", "constructor", "hasOwnProperty"]) {
      assert.deepEqual(validateArgs(schema, { limit: 1, [name]: "unexpected" }), [`${name} is not declared`]);
      assert.deepEqual(validateArgs(nested, { inner: { tag: "ok", [name]: "unexpected" } }), [`inner.${name} is not declared`]);
    }
    const fromJson = JSON.parse('{"limit":1,"__proto__":{"polluted":true}}') as Record<string, unknown>;
    assert.deepEqual(validateArgs(schema, fromJson), ["__proto__ is not declared"]);
  });

  test("a required inherited name is reported missing when absent", () => {
    const requiredInherited: ToolInputSchema = { properties: {}, required: ["toString"], type: "object" };
    assert.deepEqual(validateArgs(requiredInherited, {}), ["toString is missing"]);
    assert.deepEqual(validateArgs(requiredInherited, { toString: "own" }), ["toString is not declared"]);
  });
});
