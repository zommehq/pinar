// Compare two bench reports (f3 then f4) against the four PIN-106 goals.
//
//   bun apps/server/scripts/assistant-bench/compare.ts <f3.json> <f4.json>
//
// All four goals must pass to install code mode as the default. A goal with
// nothing to measure fails: an empty report never passes vacuously.

import { readFileSync } from "node:fs";
import { contentFactsFor, shapeForCaseId } from "./cases";
import { CODE_MODE_WRITE_TOOLS } from "./code-mode";
import { caseOutcome } from "./score";
import type { BenchCaseShape, CaseOutcome, CaseRun, ReportData } from "./types";

// A simple question may be at most 20% slower in f4.
const SIMPLE_SLOWDOWN_LIMIT = 1.2;

export type BenchGoalId = "accuracy" | "collections" | "simple-latency" | "aggregate-tokens";

export interface BenchGoal {
  id: BenchGoalId;
  inconclusive?: true;
  label: string;
  measured: string;
  pass: boolean;
}

export interface BenchComparison {
  goals: BenchGoal[];
  pass: boolean;
}

function runsOf(report: ReportData): CaseRun[] {
  return Array.isArray(report?.runs) ? report.runs : [];
}

function shapeOf(run: CaseRun): BenchCaseShape | undefined {
  return run.shape ?? shapeForCaseId(run.caseId);
}

function runsWithShape(report: ReportData, shape: BenchCaseShape): CaseRun[] {
  return runsOf(report).filter((run) => shapeOf(run) === shape);
}

// An average compares the SAME questions in both profiles: a case present
// only in f4 (c01) cannot lower the f4 mean, and a case present only in f3
// cannot raise it. Unpaired ids are reported, never silently dropped.
function pairedRuns(f3: ReportData, f4: ReportData, shape: BenchCaseShape) {
  const first = runsWithShape(f3, shape);
  const second = runsWithShape(f4, shape);
  const firstIds = new Set(first.map((run) => run.caseId));
  const secondIds = new Set(second.map((run) => run.caseId));
  const commonIds = [...firstIds].filter((id) => secondIds.has(id)).sort();
  const common = new Set(commonIds);
  const missingIds = [...new Set([...firstIds, ...secondIds])].filter((id) => !common.has(id)).sort();
  return {
    commonIds,
    missingIds,
    first: first.filter((run) => common.has(run.caseId)),
    second: second.filter((run) => common.has(run.caseId)),
  };
}

function pairingNote(missingIds: string[], usable: boolean): string {
  const suffix = missingIds.length > 0 ? `; IDs sem par: ${missingIds.join(", ")}` : "";
  return usable ? suffix : `${suffix}; inconclusiva: sem sobreposição utilizável`;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function meanMs(runs: CaseRun[]): number | null {
  return average(runs.map((run) => run.totalMs).filter((value): value is number => typeof value === "number" && Number.isFinite(value)));
}

interface TokenMean {
  mean: number | null;
  missing: string[];
}

function meanTokens(runs: CaseRun[]): TokenMean {
  const values: number[] = [];
  const missing: string[] = [];
  for (const run of runs) {
    if (run.usageComplete === false
      || typeof run.promptTokens !== "number" || !Number.isFinite(run.promptTokens)
      || typeof run.completionTokens !== "number" || !Number.isFinite(run.completionTokens)) {
      missing.push(`${run.caseId}#${run.repeat}`);
      continue;
    }
    values.push(run.promptTokens + run.completionTokens);
  }
  return { mean: average(values), missing };
}

function fmt(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}

function compareOutcome(run: CaseRun): CaseOutcome {
  return caseOutcome(run.score, (contentFactsFor(run.caseId)?.length ?? 0) > 0);
}

function accuracyCounts(runs: CaseRun[]) {
  let pass = 0;
  const pending: string[] = [];
  for (const run of runs) {
    const outcome = compareOutcome(run);
    if (outcome === "pass") pass++;
    if (outcome === "inconclusive") pending.push(`${run.caseId}#${run.repeat}`);
  }
  return { pass, pending, total: runs.length };
}

function accuracyGoal(f3: ReportData, f4: ReportData): BenchGoal {
  const first = runsOf(f3);
  const second = runsOf(f4);
  const commonIds = [...new Set([...first, ...second].map((run) => run.caseId))]
    .filter((id) => first.some((run) => run.caseId === id) && second.some((run) => run.caseId === id))
    .sort();
  const incomplete: string[] = [];
  const regressions: string[] = [];
  let beforePass = 0;
  let afterPass = 0;
  let beforeTotal = 0;
  let afterTotal = 0;
  for (const id of commonIds) {
    const before = accuracyCounts(first.filter((run) => run.caseId === id));
    const after = accuracyCounts(second.filter((run) => run.caseId === id));
    // A regression is proven if even the highest possible f4 rate is
    // below the lowest possible f3 rate.
    if ((after.pass + after.pending.length) * before.total < before.pass * after.total) regressions.push(id);
    incomplete.push(...before.pending.map((entry) => `f3:${entry}`), ...after.pending.map((entry) => `f4:${entry}`));
    beforePass += before.pass;
    afterPass += after.pass;
    beforeTotal += before.total - before.pending.length;
    afterTotal += after.total - after.pending.length;
  }
  const inconclusive = incomplete.length > 0 && regressions.length === 0;
  const pendingNote = incomplete.length > 0 ? `; falta veredito de conteúdo em ${incomplete.join(", ")}` : "";
  return {
    id: "accuracy",
    label: "Nenhuma regressão de acerto nos casos comuns",
    measured: `${commonIds.length} casos comuns, f3 ${beforePass}/${beforeTotal}, f4 ${afterPass}/${afterTotal}, regressões: ${regressions.length ? regressions.join(", ") : "nenhuma confirmada"}${pendingNote}`,
    ...(inconclusive ? { inconclusive: true } : {}),
    pass: commonIds.length > 0 && incomplete.length === 0 && regressions.length === 0,
  };
}

function collectionsGoal(f4: ReportData): BenchGoal {
  const runs = runsOf(f4).filter((run) => run.caseId === "c01-collections-sugeridas");
  const writes = (run: CaseRun) => (run.toolCallNames ?? []).some((name) => CODE_MODE_WRITE_TOOLS.has(name));
  let passed = 0;
  let failed = 0;
  const incomplete: string[] = [];
  for (const run of runs) {
    // Older reports can expose an attempted write in the tool names.
    const outcome = writes(run) ? "fail" : compareOutcome(run);
    if (outcome === "pass") passed++;
    if (outcome === "fail") failed++;
    if (outcome === "inconclusive") incomplete.push(`${run.caseId}#${run.repeat}`);
  }
  const inconclusive = incomplete.length > 0 && failed === 0;
  return {
    id: "collections",
    label: "Caso das collections resolvido sem escrita",
    measured: `${passed}/${runs.length - incomplete.length} execução(ões) medidas de c01-collections-sugeridas passaram sem escrita`
      + (incomplete.length > 0 ? `; falta veredito de conteúdo em ${incomplete.join(", ")}` : ""),
    ...(inconclusive ? { inconclusive: true } : {}),
    pass: runs.length > 0 && passed === runs.length,
  };
}

function latencyGoal(f3: ReportData, f4: ReportData): BenchGoal {
  const pair = pairedRuns(f3, f4, "simple");
  const before = meanMs(pair.first);
  const after = meanMs(pair.second);
  const ratio = before !== null && before > 0 && after !== null ? after / before : null;
  return {
    id: "simple-latency",
    label: `Perguntas simples no máximo ${Math.round((SIMPLE_SLOWDOWN_LIMIT - 1) * 100)}% mais lentas`,
    measured: `f3 ${fmt(before)}ms, f4 ${fmt(after)}ms, razão ${ratio === null ? "—" : `${(ratio * 100).toFixed(1)}%`}${pairingNote(pair.missingIds, pair.commonIds.length > 0 && before !== null && after !== null)}`,
    pass: pair.commonIds.length > 0 && ratio !== null && ratio <= SIMPLE_SLOWDOWN_LIMIT,
  };
}

function tokensGoal(f3: ReportData, f4: ReportData): BenchGoal {
  const pair = pairedRuns(f3, f4, "aggregate");
  const before = meanTokens(pair.first);
  const after = meanTokens(pair.second);
  const missing = [
    ...before.missing.map((id) => `f3:${id}`),
    ...after.missing.map((id) => `f4:${id}`),
  ];
  const usable = pair.commonIds.length > 0 && missing.length === 0 && before.mean !== null && after.mean !== null;
  const note = `${pairingNote(pair.missingIds, pair.commonIds.length > 0 && missing.length === 0)}`
    + (missing.length > 0 ? `; inconclusiva: uso incompleto em ${missing.join(", ")}` : "");
  return {
    id: "aggregate-tokens",
    label: "Menos tokens nas perguntas agregadas",
    measured: `média f3 ${fmt(before.mean)}, f4 ${fmt(after.mean)} tokens por execução${note}`,
    pass: usable && after.mean! < before.mean!,
  };
}

export function compareReports(f3: ReportData, f4: ReportData): BenchComparison {
  const goals = [
    accuracyGoal(f3, f4),
    collectionsGoal(f4),
    latencyGoal(f3, f4),
    tokensGoal(f3, f4),
  ];
  return { goals, pass: goals.every((goal) => goal.pass) };
}

export function renderComparison(result: BenchComparison): string {
  const lines = ["# Comparação f3 → f4", ""];
  for (const goal of result.goals) {
    lines.push(`- ${goal.label}: ${goal.inconclusive ? "INCONCLUSIVA" : goal.pass ? "PASS" : "FAIL"} — ${goal.measured}`);
  }
  lines.push("");
  lines.push(`Resultado: ${result.pass ? "PASS" : "FAIL"} (${result.goals.filter((goal) => goal.pass).length}/${result.goals.length} metas)`);
  return lines.join("\n");
}

const USAGE = "Uso: compare.ts <relatorio-f3.json> <relatorio-f4.json>";

async function main(argv: string[]): Promise<number> {
  if (argv.length !== 2 || argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 2;
  }
  let f3: ReportData;
  let f4: ReportData;
  try {
    f3 = JSON.parse(readFileSync(argv[0], "utf8")) as ReportData;
    f4 = JSON.parse(readFileSync(argv[1], "utf8")) as ReportData;
  } catch (error) {
    console.error(`Erro ao ler relatórios: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  console.log(renderComparison(compareReports(f3, f4)));
  return 0;
}

if (import.meta.main) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(`Erro inesperado: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
