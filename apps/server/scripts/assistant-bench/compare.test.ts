import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contentFactsFor } from "./cases";
import { acceptedJudgeFacts } from "./test-utils";
import { compareReports, renderComparison } from "./compare";
import type { BenchCaseShape, CaseRun, ReportData } from "./types";

interface RunInput {
  caseId: string;
  completionTokens?: number;
  pass?: boolean;
  promptTokens?: number;
  shape?: BenchCaseShape | null;
  totalMs?: number;
  writes?: boolean;
}

function run(input: RunInput): CaseRun {
  const facts = contentFactsFor(input.caseId);
  return {
    caseId: input.caseId,
    category: "teste",
    completionTokens: input.completionTokens ?? 20,
    error: null,
    finalKind: "text",
    finalText: "",
    invalidJsonCount: 0,
    parallelCallResponses: 0,
    promptTokens: input.promptTokens ?? 100,
    repeat: 1,
    schemaViolationCount: 0,
    score: {
      alternativesOk: true,
      argsFailures: [],
      argsOk: true,
      calledMustNot: [],
      deltaFailures: [],
      deltaOk: true,
      exactCallsFailures: [],
      exactCallsOk: true,
      finalFailures: [],
      finalKind: "text",
      finalOk: true,
      firstTool: null,
      firstToolOk: true,
      ...(facts ? { judge: { ...acceptedJudgeFacts(facts), status: "pass" } } : {}),
      coverageFailures: [],
      coverageOk: true,
      idsSeenOk: true,
      idsUnseen: [],
      mentionsFailures: [],
      mentionsOk: true,
      minCallsFailures: [],
      minCallsOk: true,
      missingMustCall: [],
      mustCallOk: true,
      mustNotCallOk: true,
      pass: input.pass ?? true,
      redundantWrites: [],
    },
    steps: 2,
    toolCallNames: input.writes ? ["pinar_create_collection"] : ["pinar_execute"],
    totalMs: input.totalMs ?? 100,
    ttftAnyMs: null,
    ttftVisibleMs: null,
    unknownNames: [],
    ...(input.shape === null ? {} : { shape: input.shape ?? undefined }),
  };
}

function report(runs: CaseRun[]): ReportData {
  return {
    aggregate: {} as ReportData["aggregate"],
    config: {} as ReportData["config"],
    generatedAt: "2026-01-01T00:00:00.000Z",
    runs,
  };
}

function baseline() {
  const f3 = report([
    run({ caseId: "l01-listar-projetos", shape: "simple", totalMs: 100, promptTokens: 200, completionTokens: 20 }),
    run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", totalMs: 500, promptTokens: 900, completionTokens: 100 }),
  ]);
  const f4 = report([
    run({ caseId: "l01-listar-projetos", shape: "simple", totalMs: 110, promptTokens: 200, completionTokens: 20 }),
    run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", totalMs: 400, promptTokens: 700, completionTokens: 100 }),
    run({ caseId: "c01-collections-sugeridas", shape: "aggregate", totalMs: 400, promptTokens: 600, completionTokens: 100 }),
  ]);
  return { f3, f4 };
}

function goal(comparison: ReturnType<typeof compareReports>, id: string) {
  return comparison.goals.find((entry) => entry.id === id)!;
}

test("compare: quatro metas PASS com dois relatórios sintéticos", () => {
  const { f3, f4 } = baseline();
  const comparison = compareReports(f3, f4);
  expect(comparison.pass).toBe(true);
  expect(comparison.goals.map((entry) => entry.id)).toEqual([
    "accuracy", "collections", "simple-latency", "aggregate-tokens",
  ]);
  for (const item of comparison.goals) expect(item.pass).toBe(true);
  expect(goal(comparison, "simple-latency").measured).toContain("f3 100.0ms, f4 110.0ms");
  // c01 exists only in f4: it must not lower the aggregate mean. The
  // paired mean is 1000.0 -> 800.0, not the old mixed 750.0.
  expect(goal(comparison, "aggregate-tokens").measured).toContain("f3 1000.0, f4 800.0");
  expect(goal(comparison, "aggregate-tokens").measured).toContain("c01-collections-sugeridas");
  const rendered = renderComparison(comparison);
  expect(rendered.match(/PASS/g)?.length).toBe(5);
  expect(rendered).toContain("Resultado: PASS (4/4 metas)");
});

test("compare: regressão de acerto num caso comum reprova", () => {
  const { f3, f4 } = baseline();
  f4.runs[0].score.pass = false;
  const comparison = compareReports(f3, f4);
  expect(goal(comparison, "accuracy").pass).toBe(false);
  expect(goal(comparison, "accuracy").measured).toContain("l01-listar-projetos");
  expect(comparison.pass).toBe(false);
});

test("compare: caso das collections reprova quando ausente, falho ou com escrita", () => {
  const { f3, f4 } = baseline();
  expect(goal(compareReports(f3, report(f4.runs.slice(0, 2))), "collections").pass).toBe(false);
  f4.runs[2].score.pass = false;
  expect(goal(compareReports(f3, f4), "collections").pass).toBe(false);
  f4.runs[2].score.pass = true;
  f4.runs[2].toolCallNames = ["pinar_create_collection"];
  expect(goal(compareReports(f3, f4), "collections").pass).toBe(false);
});

test("compare: 25% mais lento em simples reprova a meta de tempo", () => {
  const { f3, f4 } = baseline();
  f4.runs[0].totalMs = 125;
  const comparison = compareReports(f3, f4);
  expect(goal(comparison, "simple-latency").pass).toBe(false);
  expect(goal(comparison, "simple-latency").measured).toContain("125.0%");
  expect(renderComparison(comparison)).toContain("FAIL");
});

test("compare: tokens agregados maiores ou iguais reprovam", () => {
  const { f3, f4 } = baseline();
  f4.runs[1].promptTokens = 1000;
  f4.runs[2].promptTokens = 1000;
  expect(goal(compareReports(f3, f4), "aggregate-tokens").pass).toBe(false);
  f4.runs[1].promptTokens = 900;
  f4.runs[2].promptTokens = 900;
  expect(goal(compareReports(f3, f4), "aggregate-tokens").pass).toBe(false);
});

test("compare: caso sem shape não entra nas métricas e não passa por vacuidade", () => {
  const { f3, f4 } = baseline();
  const unshaped = run({ caseId: "sem-shape", shape: null, totalMs: 10 });
  const comparison = compareReports(report([...f3.runs, unshaped]), report([...f4.runs, unshaped]));
  expect(goal(comparison, "simple-latency").measured).toContain("f3 100.0ms, f4 110.0ms");
  const empty = compareReports(report([unshaped]), report([unshaped]));
  expect(goal(empty, "simple-latency").pass).toBe(false);
  expect(goal(empty, "aggregate-tokens").pass).toBe(false);
  expect(goal(empty, "simple-latency").measured).toContain("—");
});

test("compare: CLI lê os dois JSONs e imprime as quatro metas", () => {
  const { f3, f4 } = baseline();
  const dir = mkdtempSync(join(tmpdir(), "pinar-compare-test-"));
  try {
    const before = join(dir, "f3.json");
    const after = join(dir, "f4.json");
    writeFileSync(before, JSON.stringify(f3));
    writeFileSync(after, JSON.stringify(f4));
    const result = Bun.spawnSync({
      cmd: [process.execPath, join(import.meta.dir, "compare.ts"), before, after],
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    const output = String(result.stdout);
    expect(output).toContain("Resultado: PASS (4/4 metas)");
    expect(output.match(/PASS/g)?.length).toBe(5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- correção 1: cenários das sondas de comparador (F6 e F7) ----

test("F6 (unpaired-measurement): médias comparam só as mesmas perguntas nos dois perfis", () => {
  const c01 = "c01-collections-sugeridas";
  const f3 = report([
    run({ caseId: "l01-listar-projetos", shape: "simple", totalMs: 100, promptTokens: 100, completionTokens: 0 }),
    run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 100, completionTokens: 0 }),
  ]);
  const worseButPaired = report([
    run({ caseId: "l01-listar-projetos", shape: "simple", totalMs: 120, promptTokens: 100, completionTokens: 0 }),
    run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 105, completionTokens: 0 }),
    run({ caseId: c01, shape: "aggregate", promptTokens: 50, completionTokens: 0 }),
  ]);
  const worse = goal(compareReports(f3, worseButPaired), "aggregate-tokens");
  expect(worse.pass).toBe(false);
  expect(worse.measured).toContain("média f3 100.0, f4 105.0");
  expect(worse.measured).toContain(`IDs sem par: ${c01}`);

  const betterButPaired = report([
    run({ caseId: "l01-listar-projetos", shape: "simple", totalMs: 121, promptTokens: 100, completionTokens: 0 }),
    run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 95, completionTokens: 0 }),
    run({ caseId: c01, shape: "aggregate", promptTokens: 150, completionTokens: 0 }),
  ]);
  const better = compareReports(f3, betterButPaired);
  expect(goal(better, "aggregate-tokens").pass).toBe(true);
  expect(goal(better, "simple-latency").pass).toBe(false);

  const simpleUnpaired = report([
    run({ caseId: "l01-listar-projetos", shape: "simple", totalMs: 130, promptTokens: 100, completionTokens: 0 }),
    run({ caseId: "g01-list-projects", shape: "simple", totalMs: 50, promptTokens: 100, completionTokens: 0 }),
    run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 90, completionTokens: 0 }),
    run({ caseId: c01, shape: "aggregate", promptTokens: 80, completionTokens: 0 }),
  ]);
  const latency = goal(compareReports(f3, simpleUnpaired), "simple-latency");
  expect(latency.pass).toBe(false);
  expect(latency.measured).toContain("f3 100.0ms, f4 130.0ms");
  expect(latency.measured).toContain("IDs sem par: g01-list-projects");

  const noCommon = compareReports(
    report([run({ caseId: "l01-listar-projetos", shape: "simple", totalMs: 100 })]),
    report([run({ caseId: "g01-list-projects", shape: "simple", totalMs: 100 })]),
  );
  for (const id of ["simple-latency", "aggregate-tokens"]) {
    expect(goal(noCommon, id).pass).toBe(false);
    expect(goal(noCommon, id).measured).toContain("sem sobreposição utilizável");
  }
  // c01 stays in its own goal: without the case, the collections goal fails.
  expect(goal(compareReports(f3, report(f3.runs)), "collections").pass).toBe(false);
});

test("F7 (incomplete-measurement): uso parcial reprova a meta de tokens com motivo", () => {
  const complete = goal(compareReports(
    report([run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 100, completionTokens: 0 })]),
    report([run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 80, completionTokens: 0 })]),
  ), "aggregate-tokens");
  expect(complete.pass).toBe(true);

  const repeated = run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 80, completionTokens: 0, pass: true });
  const incomplete = run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 80, completionTokens: 0, pass: true });
  incomplete.promptTokens = null;
  incomplete.completionTokens = null;
  incomplete.repeat = 2;
  const tokenGoal = goal(compareReports(
    report([run({ caseId: "m01-colecao-e-sessoes", shape: "aggregate", promptTokens: 100, completionTokens: 0 })]),
    report([repeated, incomplete]),
  ), "aggregate-tokens");
  expect(tokenGoal.pass).toBe(false);
  expect(tokenGoal.measured).toContain("inconclusiva: uso incompleto em f4:m01-colecao-e-sessoes#2");
});
