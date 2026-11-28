import { describe, expect, test } from "bun:test";
import { ASSISTANT_DELETE_COLLECTIONS_TOOL, ASSISTANT_MOVE_SESSIONS_TOOL, assistantExtraToolProblems } from "../assistant/extra-tools";
import { validateArgs, type ToolInputSchema } from "../assistant/validate";
import { buildCodeModeCatalog } from "./catalog";
import { CODE_MODE_MAX_BATCH_TARGETS, createCodeModeWriteBuffer, type CodeModeWriteDecision } from "./write-buffer";

function proposal(decision: CodeModeWriteDecision) {
  if (decision.kind !== "proposal") throw new Error(`Expected a proposal, got ${JSON.stringify(decision)}`);
  return decision;
}

function refusal(decision: CodeModeWriteDecision, reason: "mixed_families" | "over_limit" | "not_batchable") {
  if (decision.kind !== "refused") throw new Error(`Expected a refusal, got ${JSON.stringify(decision)}`);
  expect(decision.reason).toBe(reason);
  expect(decision.message.length).toBeGreaterThan(0);
  return decision;
}

for (const surface of ["local", "cloud"] as const) {
  describe(`${surface} code mode write buffer`, () => {
    const catalog = buildCodeModeCatalog({ surface, kinds: ["read", "write"] });
    const originalCatalog = JSON.stringify(catalog);
    const buffer = () => createCodeModeWriteBuffer({ catalog });

    test("rule 1: no intents, stable repeated finalize, catalog untouched", () => {
      const instance = buffer();
      const decision = instance.finalize();
      expect(decision).toEqual({ kind: "none" });
      expect(instance.finalize()).toBe(decision);
      expect(JSON.stringify(catalog)).toBe(originalCatalog);
    });

    test("rule 2: one intent and a deep copy of its args", () => {
      const instance = buffer();
      const args: Record<string, unknown> = { projectId: "p-1", items: [{ id: "c-1", parentId: null }] };
      expect(instance.add("pinar.reorder_collections", args)).toEqual({ ok: true });
      const items = args.items as Array<{ id: string; parentId: string | null }>;
      items[0].id = "changed";
      items.push({ id: "c-2", parentId: null });
      expect(instance.finalize()).toEqual({ kind: "proposal", mcpName: "pinar.reorder_collections", args: { projectId: "p-1", items: [{ id: "c-1", parentId: null }] }, count: 1 });
    });

    test("rule 3: repeated moves to one destination, unique ids in first-seen order", () => {
      const instance = buffer();
      for (const sessionId of ["s-1", "s-2", "s-1", "s-3", "s-2"]) {
        expect(instance.add("pinar.move_session", { sessionId, collectionId: "c-1" })).toEqual({ ok: true });
      }
      const decision = proposal(instance.finalize());
      expect(decision).toEqual({ kind: "proposal", mcpName: "pinar.move_sessions", args: { collectionId: "c-1", sessionIds: ["s-1", "s-2", "s-3"] }, count: 3 });
      expect(assistantExtraToolProblems(ASSISTANT_MOVE_SESSIONS_TOOL, decision.args)).toEqual([]);
      expect(validateArgs(ASSISTANT_MOVE_SESSIONS_TOOL.inputSchema as unknown as ToolInputSchema, decision.args)).toEqual([]);
      expect(JSON.stringify(catalog)).toBe(originalCatalog);
    });

    test("rule 4: repeated collection deletions, unique ids in first-seen order", () => {
      const instance = buffer();
      for (const collectionId of ["c-2", "c-1", "c-2"]) {
        expect(instance.add("pinar.delete_collection", { collectionId })).toEqual({ ok: true });
      }
      const decision = proposal(instance.finalize());
      expect(decision).toEqual({ kind: "proposal", mcpName: "pinar.delete_collections", args: { collectionIds: ["c-2", "c-1"] }, count: 2 });
      expect(assistantExtraToolProblems(ASSISTANT_DELETE_COLLECTIONS_TOOL, decision.args)).toEqual([]);
      expect(validateArgs(ASSISTANT_DELETE_COLLECTIONS_TOOL.inputSchema as unknown as ToolInputSchema, decision.args)).toEqual([]);
    });

    test("rule 5: 500 targets batch, 501 targets refuse without splitting", () => {
      const limit = CODE_MODE_MAX_BATCH_TARGETS;
      const exact = buffer();
      const ids = Array.from({ length: limit }, (_, index) => `s-${index}`);
      for (const sessionId of ids) expect(exact.add("pinar.move_session", { sessionId, collectionId: "c-1" })).toEqual({ ok: true });
      const accepted = proposal(exact.finalize());
      expect(accepted.count).toBe(limit);
      expect(accepted.args).toEqual({ collectionId: "c-1", sessionIds: ids });
      expect(assistantExtraToolProblems(ASSISTANT_MOVE_SESSIONS_TOOL, accepted.args)).toEqual([]);

      const over = buffer();
      for (const sessionId of [...ids, "s-500"]) expect(over.add("pinar.move_session", { sessionId, collectionId: "c-1" })).toEqual({ ok: true });
      const refusedOver = refusal(over.finalize(), "over_limit");
      expect(refusedOver.message).toContain(`at most ${limit}`);
      expect(over.finalize()).toEqual(refusedOver);

      const deletions = buffer();
      for (let index = 0; index <= limit; index += 1) expect(deletions.add("pinar.delete_collection", { collectionId: `c-${index}` })).toEqual({ ok: true });
      expect(deletions.finalize().kind).toBe("refused");
      refusal(deletions.finalize(), "over_limit");
    });

    test("rule 6: different destinations and repeated non-batchable tools", () => {
      const moves = buffer();
      expect(moves.add("pinar.move_session", { sessionId: "s-1", collectionId: "c-1" })).toEqual({ ok: true });
      expect(moves.add("pinar.move_session", { sessionId: "s-2", collectionId: "c-2" })).toEqual({ ok: true });
      expect(refusal(moves.finalize(), "not_batchable").message).toContain("one destination");

      const repeats = buffer();
      expect(repeats.add("pinar.rename_collection", { collectionId: "c-1", name: "A" })).toEqual({ ok: true });
      expect(repeats.add("pinar.rename_collection", { collectionId: "c-2", name: "B" })).toEqual({ ok: true });
      expect(refusal(repeats.finalize(), "not_batchable").message).toContain("one write per step");
    });

    test("rule 7: different write tools cite the mixed-writes follow-up", () => {
      const instance = buffer();
      expect(instance.add("pinar.move_session", { sessionId: "s-1", collectionId: "c-1" })).toEqual({ ok: true });
      expect(instance.add("pinar.delete_collection", { collectionId: "c-2" })).toEqual({ ok: true });
      expect(refusal(instance.finalize(), "mixed_families").message).toContain("PIN-107");
    });

    test("add refuses reads, invalid args, extra fields and hostile values", () => {
      const instance = buffer();
      const read = instance.add("pinar.pins_search", { query: "draft" });
      expect(read.ok).toBe(false);
      if (!read.ok) expect(read.problems.join(" ")).toContain("not a write tool");

      const missing = instance.add("pinar.move_session", { sessionId: "s-1" });
      expect(missing.ok).toBe(false);
      const extra = instance.add("pinar.move_session", { sessionId: "s-1", collectionId: "c-1", extra: true });
      expect(extra.ok).toBe(false);
      if (!extra.ok) expect(extra.problems.join(" ")).toContain("extra is not declared");
      const nonString = instance.add("pinar.move_session", { sessionId: 7, collectionId: "c-1" });
      expect(nonString.ok).toBe(false);

      const pollutedJson = JSON.parse('{"sessionId":"s-1","collectionId":"c-1","__proto__":{"polluted":true}}') as Record<string, unknown>;
      expect(instance.add("pinar.move_session", pollutedJson).ok).toBe(false);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      const pollutedPrototype = Object.assign(Object.create({ injected: true }), { sessionId: "s-1", collectionId: "c-1" }) as Record<string, unknown>;
      expect(instance.add("pinar.move_session", pollutedPrototype).ok).toBe(false);
      expect(instance.finalize()).toEqual({ kind: "none" });
    });

    test("add after finalize reports a clear problem and keeps the decision", () => {
      const instance = buffer();
      expect(instance.add("pinar.delete_collection", { collectionId: "c-1" })).toEqual({ ok: true });
      const decision = instance.finalize();
      const late = instance.add("pinar.delete_collection", { collectionId: "c-2" });
      expect(late.ok).toBe(false);
      if (!late.ok) expect(late.problems.join(" ")).toContain("already finalized");
      expect(instance.finalize()).toBe(decision);
    });

    test("maxTargets overrides the default limit", () => {
      const instance = createCodeModeWriteBuffer({ catalog, maxTargets: 2 });
      for (const collectionId of ["c-1", "c-2", "c-3"]) expect(instance.add("pinar.delete_collection", { collectionId })).toEqual({ ok: true });
      expect(refusal(instance.finalize(), "over_limit").message).toContain("at most 2");
    });

    test("F2: inherited property names are not declared arguments", () => {
      for (const key of ["toString", "constructor", "hasOwnProperty"]) {
        const args: Record<string, unknown> = { sessionId: "s-1", collectionId: "c-1", [key]: "unexpected" };
        const result = buffer().add("pinar.move_session", args);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.problems).toContain(`${key} is not declared`);
      }
      expect(buffer().add("pinar.move_session", { sessionId: "s-1", collectionId: "c-1" })).toEqual({ ok: true });
    });

    test("F3: the target limit wins over different destinations, including custom limits", () => {
      const limit = CODE_MODE_MAX_BATCH_TARGETS;
      const over = buffer();
      const ids = Array.from({ length: limit + 1 }, (_, index) => `s-${index}`);
      ids.forEach((sessionId, index) => expect(over.add("pinar.move_session", { sessionId, collectionId: index === ids.length - 1 ? "c-2" : "c-1" })).toEqual({ ok: true }));
      expect(refusal(over.finalize(), "over_limit").message).toContain(`at most ${limit}`);

      const atLimit = buffer();
      ids.slice(0, limit).forEach((sessionId, index) => expect(atLimit.add("pinar.move_session", { sessionId, collectionId: index === limit - 1 ? "c-2" : "c-1" })).toEqual({ ok: true }));
      refusal(atLimit.finalize(), "not_batchable");

      const custom = createCodeModeWriteBuffer({ catalog, maxTargets: 2 });
      for (const [index, sessionId] of ["s-1", "s-2", "s-3"].entries()) expect(custom.add("pinar.move_session", { sessionId, collectionId: index === 2 ? "c-2" : "c-1" })).toEqual({ ok: true });
      expect(refusal(custom.finalize(), "over_limit").message).toContain("at most 2");

      const explicit = createCodeModeWriteBuffer({ catalog, maxTargets: 1 });
      const rejected = explicit.add("pinar.move_sessions", { sessionIds: ["s-1", "s-2"], collectionId: "c-1" });
      expect(rejected.ok).toBe(false);
      if (!rejected.ok) expect(rejected.problems.join(" ")).toContain("at most 1 sessions per step");
      expect(explicit.finalize()).toEqual({ kind: "none" });
    });

    test("F4: a hostile items array is refused as a whole", () => {
      const item = () => ({ id: "c-1", parentId: null });
      expect(buffer().add("pinar.reorder_collections", { projectId: "p-1", items: [item()] })).toEqual({ ok: true });
      const foreignPrototype = Object.setPrototypeOf([item()], Object.create(Array.prototype));
      const ownProtoKey = Object.defineProperty([item()], "__proto__", { value: {}, enumerable: true });
      for (const [label, items, fragment] of [
        ["foreign prototype", foreignPrototype, "arguments.items has an unsafe prototype"],
        ["own __proto__", ownProtoKey, "arguments.items.__proto__ is not allowed"],
      ] as const) {
        const result = buffer().add("pinar.reorder_collections", { projectId: "p-1", items });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.problems, label).toContain(fragment);
      }
    });
  });
}

describe("cloud code mode write buffer: catalog schemas and explicit batches", () => {
  const catalog = buildCodeModeCatalog({ surface: "cloud", kinds: ["write"] });
  const buffer = () => createCodeModeWriteBuffer({ catalog });

  test("F1: enum and minLength from the cloud catalog are enforced before recording", () => {
    for (const name of ["pinar.publish_share", "pinar.revoke_share"]) {
      const invalid = buffer().add(name, { resourceType: "invalid", resourceId: "s-1" });
      expect(invalid.ok).toBe(false);
      if (!invalid.ok) {
        expect(invalid.problems.join(" "), name).toContain("must be one of");
        expect(invalid.problems.join(" "), name).toContain('"session"');
      }
      expect(buffer().add(name, { resourceType: "session", resourceId: "s-1" })).toEqual({ ok: true });
    }
    const language = buffer().add("pinar.update_preferences", { language: "invalid" });
    expect(language.ok).toBe(false);
    if (!language.ok) expect(language.problems.join(" ")).toContain("language must be one of");
    const destination = buffer().add("pinar.update_preferences", { captureDestination: { collectionId: "", projectId: "" } });
    expect(destination.ok).toBe(false);
    if (!destination.ok) {
      expect(destination.problems.join(" ")).toContain("captureDestination.collectionId is empty");
      expect(destination.problems.join(" ")).toContain("captureDestination.projectId is empty");
    }
    expect(buffer().add("pinar.update_preferences", { language: "pt" })).toEqual({ ok: true });
  });

  test("F1: explicit batches use the same checks as prepareProposal on add", () => {
    const invalid = [
      { name: "pinar.move_sessions", args: { sessionIds: ["s-1", "s-1"], collectionId: "c-1" }, fragment: "sessionIds has repeated items" },
      { name: "pinar.move_sessions", args: { sessionIds: [""], collectionId: "c-1" }, fragment: "Batch requires 1..500" },
      { name: "pinar.move_sessions", args: { sessionIds: ["s-1"], collectionId: " " }, fragment: "Batch requires 1..500" },
      { name: "pinar.delete_collections", args: { collectionIds: ["c-1", "c-1"] }, fragment: "collectionIds has repeated items" },
      { name: "pinar.move_sessions", args: { sessionIds: ["s-1", "extra"], collectionId: "c-1", unexpected: true }, fragment: "unexpected is not declared" },
    ];
    for (const item of invalid) {
      const result = buffer().add(item.name, item.args);
      expect(result.ok, item.fragment).toBe(false);
      if (!result.ok) expect(result.problems.join(" "), item.fragment).toContain(item.fragment);
    }
    expect(buffer().add("pinar.move_sessions", { sessionIds: ["s-1", "s-2"], collectionId: "c-1" })).toEqual({ ok: true });
    expect(buffer().add("pinar.delete_collections", { collectionIds: ["c-1", "c-2"] })).toEqual({ ok: true });
  });
});
