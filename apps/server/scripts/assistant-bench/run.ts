// CLI: runs the assistant bench against one OpenAI-compatible model.
//
//   bun apps/server/scripts/assistant-bench/run.ts --model <id> [--judge-model <id>] \
//     [--profile f0|f2|f3|f4] [--thinking on|off|omit] [--strict on|off] \
//     [--parallel on|off|omit] [--repeat N] [--cases id1,id2] [--out <dir>]
//
// --profile f0 (default) is the F0 bench: its own prompt, the 36 MCP tools
// and the cases of every profile. --profile f2 measures the assistant as
// F2 runs it: ASSISTANT_SYSTEM_PROMPT, the catalog plus pinar_move_sessions
// and pinar_ask, and the f2-only cases too. --profile f3 is f2 plus
// pinar_pins_search and the pin content cases, with a fifth gate (search
// chosen in those cases). f4 is code mode: pinar_execute and pinar_ask only,
// scripts run against the same fixtures, and the collections case is added.
//
// Configuration comes from the environment:
//   ASSISTANT_BENCH_BASE_URL  (HTTPS base, e.g. https://appliance/v1)
//   ASSISTANT_BENCH_API_KEY   (never printed, never stored in reports)
//
// Output: <out>/bench-<model>-<variante>-<timestamp>.md and .json, without
// the key. Exit codes: 0 ok, 2 bad configuration/environment.

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ASSISTANT_SYSTEM_PROMPT } from "../../src/server/assistant/prompt";
import { casesForProfile, expectFor } from "./cases";
import { CODE_MODE_SYSTEM_PROMPT } from "./code-mode";
import { respondCollections } from "./collections-fixture";
import { redactSecret } from "./client";
import { respond as fixtureRespond } from "./fixtures";
import { createContentJudge, unjudged, type ContentJudge } from "./judge";
import { runAgentLoop, SYSTEM_PROMPT, type BenchLoopOptions } from "./loop";
import { aggregate, caseOutcome, formatAccuracy, loopToRun, renderReportJson, renderReportMarkdown, scoreCase } from "./score";
import { benchTools, llmToolDefs } from "./tools";
import type { BenchCase, BenchConfig, BenchProfile, CaseOutcome, CaseRun, FinalResponseEvidence } from "./types";

const CASE_OUTCOME_LABEL: Record<CaseOutcome, string> = {
  pass: "ok",
  fail: "falha",
  inconclusive: "inconclusivo",
};

interface ParsedArgs {
  cases?: string[];
  model?: string;
  judgeModel?: string;
  out: string;
  parallel: "off" | "omit" | "on";
  profile: BenchProfile;
  repeat: number;
  strict: boolean;
  thinking: "off" | "omit" | "on";
}

export function parseArgs(argv: string[]): { args?: ParsedArgs; error?: string } {
  const out: ParsedArgs = {
    out: join(tmpdir(), "assistant-bench-out"),
    parallel: "omit",
    profile: "f0",
    repeat: 1,
    strict: false,
    thinking: "omit",
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    switch (flag) {
      case "--model":
        if (!value) return { error: "--model exige um valor" };
        out.model = value;
        i += 1;
        break;
      case "--judge-model":
        if (!value?.trim() || value.startsWith("-")) return { error: "--judge-model exige um valor" };
        out.judgeModel = value;
        i += 1;
        break;
      case "--profile":
        if (value !== "f0" && value !== "f2" && value !== "f3" && value !== "f4") {
          return { error: "--profile aceita f0, f2, f3 ou f4" };
        }
        out.profile = value;
        i += 1;
        break;
      case "--thinking":
        if (value !== "on" && value !== "off" && value !== "omit") return { error: "--thinking aceita on, off ou omit" };
        out.thinking = value;
        i += 1;
        break;
      case "--strict":
        if (value !== "on" && value !== "off") return { error: "--strict aceita on ou off" };
        out.strict = value === "on";
        i += 1;
        break;
      case "--parallel":
        if (value !== "on" && value !== "off" && value !== "omit") return { error: "--parallel aceita on, off ou omit" };
        out.parallel = value;
        i += 1;
        break;
      case "--repeat": {
        if (!value || !/^[1-9][0-9]*$/.test(value)) return { error: "--repeat exige um inteiro >= 1" };
        out.repeat = Number(value);
        i += 1;
        break;
      }
      case "--cases": {
        if (!value) return { error: "--cases exige uma lista separada por vírgula" };
        out.cases = value.split(",").map((id) => id.trim()).filter((id) => id.length > 0);
        i += 1;
        break;
      }
      case "--out":
        if (!value) return { error: "--out exige um diretório" };
        out.out = value;
        i += 1;
        break;
      case "--help":
      case "-h":
        return { error: HELP };
      default:
        return { error: `flag desconhecida: ${flag}\n\n${HELP}` };
    }
  }
  return { args: out };
}

const HELP = [
  "Uso: run.ts --model <id> [--judge-model <id>] [--profile f0|f2|f3|f4] [--thinking on|off|omit] [--strict on|off] [--parallel on|off|omit] [--repeat N] [--cases id1,id2] [--out <dir>]",
  "Perfis: f0 (padrão) = prompt e catálogo da F0; f2 = ASSISTANT_SYSTEM_PROMPT, catálogo + pinar_move_sessions e pinar_ask; f3 = f2 + pinar_pins_search e os casos de busca nos pins; f4 = code mode com pinar_execute e pinar_ask.",
  "Sem --judge-model, casos de conteúdo que passam nas checagens determinísticas ficam inconclusivos.",
  "Ambiente: ASSISTANT_BENCH_BASE_URL (HTTPS) e ASSISTANT_BENCH_API_KEY.",
].join("\n");

function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "-");
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

export async function measureCase(
  benchCase: BenchCase,
  repeat: number,
  options: BenchLoopOptions,
  judge?: ContentJudge,
): Promise<CaseRun> {
  const profile = options.profile ?? "f0";
  const expectation = expectFor(benchCase, profile);
  const expectedFacts = expectation.judgeFacts ?? [];
  let evidence: FinalResponseEvidence | undefined;
  const loop = await runAgentLoop({
    ...options,
    onFinalResponse: expectedFacts.length > 0 ? (value) => { evidence = value; } : undefined,
  });
  let assessment;
  if (expectedFacts.length > 0) {
    if (loop.stoppedReason !== "text" || !evidence?.finalAnswer.trim()) {
      assessment = unjudged("fail", "Sem resposta final de texto.");
    } else if (!evidence.toolResults.some(({ successfulRead }) => successfulRead)) {
      assessment = unjudged("fail", "Nenhum resultado de leitura bem-sucedida entregue antes da resposta final.");
    } else if (judge) {
      assessment = await judge({ ...evidence, question: options.casePrompt, expectedFacts });
    }
  }
  const score = scoreCase(expectation, loop, profile, assessment);
  const run = loopToRun(benchCase, loop, repeat, score, profile);
  // The executor can decode strings from JS before proposals and delta
  // diagnostics serialize them. Redact at the report boundary after scoring.
  const { apiKey } = options.client;
  const serializedKey = JSON.stringify(apiKey).slice(1, -1);
  run.score.deltaFailures = run.score.deltaFailures.map((failure) => redactSecret(failure, serializedKey));
  run.finalText = redactSecret(redactSecret(run.finalText, serializedKey), apiKey);
  run.error = run.error === null ? null : redactSecret(run.error, apiKey);
  return run;
}

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    if (parsed.error.startsWith("Uso:")) {
      console.log(parsed.error);
      return 2;
    }
    console.error(`Erro: ${parsed.error}`);
    return 2;
  }
  const args = parsed.args as ParsedArgs;
  if (!args.model) {
    console.error(`Erro: --model é obrigatório.\n\n${HELP}`);
    return 2;
  }
  const apiKey = process.env["ASSISTANT_BENCH_API_KEY"];
  const baseUrl = process.env["ASSISTANT_BENCH_BASE_URL"];
  if (!apiKey || !baseUrl) {
    console.error(
      "Erro: defina ASSISTANT_BENCH_BASE_URL (HTTPS) e ASSISTANT_BENCH_API_KEY no ambiente antes de rodar o bench.",
    );
    return 2;
  }
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    console.error("Erro: ASSISTANT_BENCH_BASE_URL não é uma URL válida.");
    return 2;
  }
  if (base.protocol !== "https:") {
    console.error("Erro: ASSISTANT_BENCH_BASE_URL deve usar HTTPS.");
    return 2;
  }
  const profileCases = casesForProfile(args.profile);
  let cases: BenchCase[];
  if (args.cases) {
    const known = new Map(profileCases.map((benchCase) => [benchCase.id, benchCase]));
    const missing = args.cases.filter((id) => !known.has(id));
    if (missing.length > 0) {
      console.error(`Erro: casos desconhecidos no perfil ${args.profile}: ${missing.join(", ")}`);
      return 2;
    }
    cases = profileCases.filter((benchCase) => args.cases?.includes(benchCase.id));
  } else {
    cases = profileCases;
  }
  const systemPrompt = args.profile === "f0"
    ? SYSTEM_PROMPT
    : args.profile === "f4" ? CODE_MODE_SYSTEM_PROMPT : ASSISTANT_SYSTEM_PROMPT;

  const config: BenchConfig = {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    model: args.model,
    ...(args.judgeModel ? { judgeModel: redactSecret(args.judgeModel, apiKey) } : {}),
    parallel: args.parallel,
    profile: args.profile,
    repeat: args.repeat,
    strict: args.strict,
    systemPrompt,
    thinking: args.thinking,
    toolCount: benchTools(args.profile).length,
  };
  const tools = llmToolDefs(args.strict, args.profile);

  const judge = args.judgeModel
    ? createContentJudge({ apiKey, baseUrl: config.baseUrl, model: args.judgeModel })
    : undefined;
  const runs: CaseRun[] = [];
  // One request at a time, always: cases and repeats run strictly in order.
  for (const benchCase of cases) {
    for (let repeat = 1; repeat <= args.repeat; repeat++) {
      const run = await measureCase(benchCase, repeat, {
        casePrompt: benchCase.prompt,
        client: {
          apiKey,
          baseUrl: config.baseUrl,
          conversationId: randomUUID(),
          model: args.model,
          parallelToolCalls: args.parallel === "omit" ? undefined : args.parallel === "on",
          thinking: args.thinking,
          tools,
        },
        profile: args.profile,
        respond: args.profile === "f4" && benchCase.id === "c01-collections-sugeridas"
          ? respondCollections
          : fixtureRespond,
        systemPrompt,
      }, judge);
      runs.push(run);
      const mark = CASE_OUTCOME_LABEL[caseOutcome(run.score)];
      console.error(`[${repeat}/${args.repeat}] ${benchCase.id}: ${mark}${run.error ? ` (erro: ${run.error})` : ""}`);
    }
  }

  const aggregateResult = aggregate(runs, config);
  const generatedAt = new Date().toISOString();
  const reportData = { aggregate: aggregateResult, config, generatedAt, runs };
  // f0 keeps its file names; other profiles add a suffix.
  const variant = `think-${args.thinking}_strict-${args.strict ? "on" : "off"}_parallel-${args.parallel}_r${args.repeat}${args.profile === "f0" ? "" : `_profile-${args.profile}`}`;
  const stamp = timestamp();
  mkdirSync(args.out, { recursive: true });
  const baseName = `bench-${safeName(args.model)}-${safeName(variant)}-${stamp}`;
  const markdownPath = join(args.out, `${baseName}.md`);
  const jsonPath = join(args.out, `${baseName}.json`);
  writeFileSync(markdownPath, renderReportMarkdown(reportData));
  writeFileSync(jsonPath, renderReportJson(reportData));
  console.error(`Relatório: ${markdownPath}`);
  console.error(`JSON:      ${jsonPath}`);
  console.log(`Bench ${args.model}: taxa de acerto ${formatAccuracy(aggregateResult.totalPass, aggregateResult.totalRuns, aggregateResult.totalInconclusive)}.`);
  for (const gate of aggregateResult.gates) {
    console.log(`Gate ${gate.label}: ${gate.measured} — ${gate.pass ? "pass" : "fail"}`);
  }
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
