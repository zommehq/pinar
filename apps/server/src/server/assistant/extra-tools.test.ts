import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CLOUD_MCP_TOOLS } from "../mcp-tools-cloud";
import { LOCAL_MCP_TOOLS } from "../mcp-tools-local";
import {
  ASSISTANT_ASK_TOOL,
  assistantAskFromMarkerRow,
  ASSISTANT_DELETE_COLLECTIONS_TOOL,
  ASSISTANT_EXECUTE_TOOL,
  ASSISTANT_MOVE_SESSIONS_TOOL,
  ASSISTANT_PINS_SEARCH_LIMIT_DEFAULT,
  ASSISTANT_PINS_SEARCH_LIMIT_MAX,
  ASSISTANT_PINS_SEARCH_TOOL,
  assistantAskFrom,
  assistantCodeModeEnabled,
  assistantExtraToolProblems,
} from "./extra-tools";
import { ASSISTANT_BULK_MAX } from "./proposals";
import { PIN_SEARCH_MAX_LIMIT } from "./retrieval/index";
import { ASSISTANT_TOOL_POLICY, toLlmToolName } from "./tool-policy";

describe("assistant-only tools", () => {
  test("stay outside the MCP catalogs and the policy table", () => {
    for (const def of [ASSISTANT_MOVE_SESSIONS_TOOL, ASSISTANT_DELETE_COLLECTIONS_TOOL, ASSISTANT_ASK_TOOL, ASSISTANT_PINS_SEARCH_TOOL, ASSISTANT_EXECUTE_TOOL]) {
      assert.ok(!LOCAL_MCP_TOOLS.some((tool) => tool.name === def.name), def.name);
      assert.ok(!CLOUD_MCP_TOOLS.some((tool) => tool.name === def.name), def.name);
      assert.ok(!Object.hasOwn(ASSISTANT_TOOL_POLICY, def.name), def.name);
    }
    assert.equal(toLlmToolName(ASSISTANT_MOVE_SESSIONS_TOOL.name), "pinar_move_sessions");
    assert.equal(toLlmToolName(ASSISTANT_ASK_TOOL.name), "pinar_ask");
    assert.equal(ASSISTANT_PINS_SEARCH_TOOL.name, "pinar.pins_search");
    assert.equal(toLlmToolName(ASSISTANT_PINS_SEARCH_TOOL.name), "pinar_pins_search");
    assert.equal(toLlmToolName(ASSISTANT_EXECUTE_TOOL.name), "pinar_execute");
  });

  test('pinar.execute has one js string of 1..20000 and nothing else', () => {
    assert.deepEqual(ASSISTANT_EXECUTE_TOOL.inputSchema, {
      additionalProperties: false,
      properties: { js: { maxLength: 20_000, minLength: 1, type: "string" } },
      required: ["js"],
      type: "object",
    });
    assert.deepEqual(assistantExtraToolProblems(ASSISTANT_EXECUTE_TOOL, { js: "return 1" }), []);
    assert.deepEqual(assistantExtraToolProblems(ASSISTANT_EXECUTE_TOOL, { js: "x".repeat(20_000) }), []);
    for (const args of [{ js: "" }, { js: "x".repeat(20_001) }, { js: 1 }, { js: "x", tool: "pinar.execute" }, {}, "x"]) {
      assert.ok(assistantExtraToolProblems(ASSISTANT_EXECUTE_TOOL, args).length > 0, JSON.stringify(args).slice(0, 40));
    }
    assert.ok(ASSISTANT_EXECUTE_TOOL.description.length <= 80, ASSISTANT_EXECUTE_TOOL.description);
  });

  test('the code-mode switch is on only for the exact value "on"', () => {
    assert.equal(assistantCodeModeEnabled("on"), true);
    for (const value of [undefined, "off", "", "ON", "true", "1", " yes "]) {
      assert.equal(assistantCodeModeEnabled(value), false, String(value));
    }
  });

  test("pinar.move_sessions: collectionId plus 1..500 unique sessionIds, nothing else", () => {
    assert.deepEqual(ASSISTANT_MOVE_SESSIONS_TOOL.inputSchema, {
      additionalProperties: false,
      properties: {
        collectionId: { type: "string" },
        sessionIds: { items: { type: "string" }, maxItems: ASSISTANT_BULK_MAX, minItems: 1, type: "array", uniqueItems: true },
      },
      required: ["collectionId", "sessionIds"],
      type: "object",
    });
    assert.equal(ASSISTANT_BULK_MAX, 500);
  });

  test("pinar.ask: 1..5 questions, each a 1..300 question and 2..6 options of 1..80, nothing else", () => {
    assert.deepEqual(ASSISTANT_ASK_TOOL.inputSchema, {
      additionalProperties: false,
      properties: {
        questions: {
          items: {
            additionalProperties: false,
            properties: {
              multiSelect: { type: "boolean" },
              options: {
                items: {
                  additionalProperties: false,
                  properties: {
                    description: { maxLength: 160, minLength: 1, type: "string" },
                    label: { maxLength: 80, minLength: 1, type: "string" },
                    recommended: { type: "boolean" },
                  },
                  required: ["label"],
                  type: "object",
                },
                maxItems: 6,
                minItems: 2,
                type: "array",
              },
              question: { maxLength: 300, minLength: 1, type: "string" },
            },
            required: ["question", "options"],
            type: "object",
          },
          maxItems: 5,
          minItems: 1,
          type: "array",
        },
      },
      required: ["questions"],
      type: "object",
    });
  });

  test("pinar.pins_search: a 1..500 query and an optional integer limit 1..50 (default 20), nothing else", () => {
    assert.deepEqual(ASSISTANT_PINS_SEARCH_TOOL.inputSchema, {
      additionalProperties: false,
      properties: {
        limit: { maximum: 50, minimum: 1, type: "integer" },
        query: { maxLength: 500, minLength: 1, type: "string" },
      },
      required: ["query"],
      type: "object",
    });
    assert.equal(ASSISTANT_PINS_SEARCH_LIMIT_MAX, PIN_SEARCH_MAX_LIMIT, "the tool limit follows the search limit");
    assert.equal(ASSISTANT_PINS_SEARCH_LIMIT_DEFAULT, 20);
  });

  test("descriptions are one short sentence without behavior rules", () => {
    for (const def of [ASSISTANT_MOVE_SESSIONS_TOOL, ASSISTANT_DELETE_COLLECTIONS_TOOL, ASSISTANT_ASK_TOOL, ASSISTANT_PINS_SEARCH_TOOL]) {
      assert.ok(def.description.length <= 80, def.description);
      assert.ok(!/\b(only|never|must|always|confirm)\b/i.test(def.description), def.description);
    }
  });

  test("an exactly whole-row marker repairs to a card, with label boundaries and whitespace trimmed", () => {
    const marker = (questions: unknown) => `[choice card shown with pinar_ask, free text and skip available: ${JSON.stringify(questions)}]`;
    const questions = [
      { multiSelect: false, options: ["A | B", "C"], question: "Qual coleção?" },
      { multiSelect: true, options: [{ label: "Sim" }, { label: "Não", recommended: true }], question: "Incluir?" },
    ];
    const expected = { questions: [
      { multiSelect: false, options: [{ label: "A | B" }, { label: "C" }], question: "Qual coleção?" },
      { multiSelect: true, options: [{ label: "Sim" }, { label: "Não", recommended: true }], question: "Incluir?" },
    ] };
    assert.deepEqual(assistantAskFromMarkerRow(marker(questions)), expected);
    assert.deepEqual(assistantAskFromMarkerRow(`  \n${marker(questions)}\n  `), expected, "only whole-row whitespace is trimmed");
    const quoted = marker([{ multiSelect: false, options: ['Diz "oi"', "Linha\nnova"], question: "Q?" }]);
    assert.deepEqual(assistantAskFromMarkerRow(quoted)?.questions[0].options, [{ label: 'Diz "oi"' }, { label: "Linha\nnova" }]);
  });

  test("every near-miss of the exact marker row stays ordinary text", () => {
    const marker = (questions: unknown) => `[choice card shown with pinar_ask, free text and skip available: ${JSON.stringify(questions)}]`;
    const valid = marker([{ multiSelect: false, options: ["A", "B"], question: "Q?" }]);
    for (const echo of [
      "[choice card shown with pinar_ask",
      "[choice card shown with pinar_ask, free text and skip available: not json]",
      "[choice card shown with pinar_ask, free text and skip available: {}]",
      "[]",
      marker([{ question: "Q", options: ["A"] }]),
      marker([{ question: "Q", options: ["A", "A"] }]),
      marker([{ question: "Q", options: ["A", "B"], multiSelect: false, extra: 1 }]),
      `${valid}\nExplicação depois.`,
      `Antes: ${valid}`,
      `${valid}]`,
      valid.replace("free text and skip available", "free text only"),
      valid.replace(": ", ":  "),
    ]) {
      assert.equal(assistantAskFromMarkerRow(echo), null, echo);
    }
    assert.equal(assistantAskFromMarkerRow("Uma resposta normal"), null);
    assert.equal(assistantAskFromMarkerRow(`O marcador é ${valid}. Exemplo de log:`), null);
  });

  test("assistantExtraToolProblems adds unique items and minLength to validateArgs", () => {
    assert.deepEqual(assistantExtraToolProblems(ASSISTANT_MOVE_SESSIONS_TOOL, { collectionId: "c", sessionIds: ["a", "b"] }), []);
    assert.deepEqual(assistantExtraToolProblems(ASSISTANT_MOVE_SESSIONS_TOOL, { collectionId: "c", sessionIds: ["a", "a"] }), ["sessionIds has repeated items"]);
    assert.deepEqual(assistantExtraToolProblems(ASSISTANT_ASK_TOOL, v2Ask([])), ["questions has fewer than 1 item(s)"]);
    assert.ok(assistantExtraToolProblems(ASSISTANT_ASK_TOOL, { options: ["a", "b"], question: "Q" }).some((problem) => problem.includes("questions is missing")));
    assert.ok(assistantExtraToolProblems(ASSISTANT_ASK_TOOL, { ...v2Ask(), extra: 1 }).some((problem) => problem.includes("extra is not declared")));
    assert.deepEqual(assistantExtraToolProblems(ASSISTANT_ASK_TOOL, "not an object"), ["arguments must be a JSON object"]);
  });

  test("assistantExtraToolProblems: pinar.pins_search rejects a query empty after trim and the bounds of validateArgs", () => {
    const tool = ASSISTANT_PINS_SEARCH_TOOL;
    assert.deepEqual(assistantExtraToolProblems(tool, { query: "contraste" }), []);
    assert.deepEqual(assistantExtraToolProblems(tool, { limit: 1, query: "x".repeat(500) }), []);
    assert.deepEqual(assistantExtraToolProblems(tool, { limit: 50, query: "  contraste  " }), []);
    assert.deepEqual(assistantExtraToolProblems(tool, { query: "" }), ["query is empty"]);
    assert.deepEqual(assistantExtraToolProblems(tool, { query: " \t\n " }), ["query is empty"]);
    assert.deepEqual(assistantExtraToolProblems(tool, { query: "x".repeat(501) }), ["query exceeds maxLength 500"]);
    assert.deepEqual(assistantExtraToolProblems(tool, { limit: 0, query: "a" }), ["limit is below minimum 1"]);
    assert.deepEqual(assistantExtraToolProblems(tool, { limit: 51, query: "a" }), ["limit is above maximum 50"]);
    assert.deepEqual(assistantExtraToolProblems(tool, { limit: 2.5, query: "a" }), ["limit has invalid type (expected integer)"]);
    assert.deepEqual(assistantExtraToolProblems(tool, { query: "a", sessionId: "s1" }), ["sessionId is not declared"]);
    assert.deepEqual(assistantExtraToolProblems(tool, {}), ["query is missing"]);
  });

  test("assistantAskFrom returns the v2 object for a valid multi-question call, null otherwise", () => {
    const args = v2Ask();
    const ask = assistantAskFrom(args);
    assert.deepEqual(ask, { questions: [{ question: "Apagar?", multiSelect: false, options: [{ label: "Sim", recommended: true }, { label: "Não", description: "Mantém tudo" }] }] });
    assert.notEqual(ask?.questions, args.questions);
    assert.equal(assistantAskFrom({ options: ["Sim", "Não"], question: "Apagar?" }), null, "the legacy shape is no longer tool input");
    assert.equal(assistantAskFrom(null), null);
  });

  test("pinar.ask refuses every invalid shape, at every nesting level", () => {
    const valid = () => v2Ask();
    const question = (value: unknown) => ({ questions: [{ ...valid().questions[0], question: value }] });
    const options = (value: unknown) => ({ questions: [{ ...valid().questions[0], options: value }] });
    const option = (value: unknown) => options([value, { label: "B" }]);
    const invalid: unknown[] = [
      {}, "not an object",
      v2Ask([]),
      { questions: Array.from({ length: 6 }, () => valid().questions[0]) },
      question(""), question("q".repeat(301)), question(3),
      options([]), options([{ label: "A" }]),
      options(Array.from({ length: 7 }, (_, i) => ({ label: `o${i}` }))),
      option({ label: "" }), option({ label: "x".repeat(81) }), option({ label: 3 }),
      option({ label: "A", description: "" }), option({ label: "A", description: "x".repeat(161) }),
      option({ label: "A", recommended: "yes" }),
      options([{ label: "A" }, { label: "A" }]),
      options([{ label: "A", recommended: true }, { label: "B", recommended: true }]),
      { ...valid(), extra: 1 },
      { questions: [{ ...valid().questions[0], extra: 1 }] },
      option({ label: "A", extra: 1 }),
    ];
    for (const args of invalid) {
      assert.ok(assistantAskFrom(args) === null, JSON.stringify(args).slice(0, 100));
      assert.ok(assistantExtraToolProblems(ASSISTANT_ASK_TOOL, args).length > 0, JSON.stringify(args).slice(0, 100));
    }
    const multi = { questions: [
      { question: "Qual coleção?", multiSelect: true, options: [{ label: "Design", description: "Só design", recommended: true }, { label: "Inbox" }, { label: "Outros" }] },
      { question: "Apagar?", options: [{ label: "Sim" }, { label: "Não" }] },
    ] };
    assert.deepEqual(assistantAskFrom(multi), { questions: [multi.questions[0], { ...multi.questions[1], multiSelect: false }] });
    assert.deepEqual(assistantExtraToolProblems(ASSISTANT_ASK_TOOL, multi), []);
  });
});

function v2Ask(questions: unknown[] = [{ question: "Apagar?", options: [{ label: "Sim", recommended: true }, { label: "Não", description: "Mantém tudo" }] }]): Record<string, unknown> {
  return { questions };
}

test("delete_collections extra tool validates 0/1/500/501, duplicates, whitespace, readonly-shaped and arbitrary arguments", () => {
  const tool = ASSISTANT_DELETE_COLLECTIONS_TOOL;
  for (const count of [1, 500]) assert.deepEqual(assistantExtraToolProblems(tool, { collectionIds: Array.from({ length: count }, (_, i) => `collection-${i}`) }), []);
  for (const args of [{ collectionIds: [] }, { collectionIds: Array.from({ length: 501 }, (_, i) => `collection-${i}`) }, { collectionIds: ["a", "a"] }, { collectionIds: [" a ", "a"] }, { collectionIds: [" "] }, { collectionIds: ["a"], projectId: "forged" }, { collectionIds: ["a"], tool: "pinar.delete_session" }, { collectionIds: ["a"], readonly: true }]) assert.ok(assistantExtraToolProblems(tool, args).length > 0);
});
