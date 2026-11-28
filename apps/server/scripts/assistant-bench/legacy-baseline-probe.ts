// Child-process probe for the legacy loop parity test. Run from the repo root:
//   bun --preload <bench>/legacy-baseline-preload.ts <bench>/legacy-baseline-probe.ts <profile> <0|1>
// The preload may swap loop.ts for the base commit's version.
const [profileArg, completeArg] = process.argv.slice(2);
const root = process.cwd() + "/apps/server/scripts/assistant-bench/";
import { BENCH_CASES } from "./cases";
const { respond } = await import(root + "fixtures.ts");
const { SYSTEM_PROMPT, runAgentLoop } = await import(root + "loop.ts");
const { llmToolDefs } = await import(root + "tools.ts");
const { makeFakeFetch } = await import(root + "test-utils.ts");
const { loopToRun, scoreCase } = await import(root + "score.ts");
import type { BenchProfile } from "./types";

const profile = profileArg as BenchProfile;
const complete = completeArg === "1";
const benchCase = BENCH_CASES.find((entry) => entry.id === "l01-listar-projetos")!;
const chunk = (fields: object) => ({ choices: [], usage: fields });
const fake = makeFakeFetch([
  {
    chunks: [
      {
        choices: [{
          delta: { tool_calls: [{ index: 0, id: "one", function: { name: "pinar_list_projects", arguments: "{}" } }] },
          finish_reason: "tool_calls",
        }],
      },
      chunk({ prompt_tokens: 25, completion_tokens: 5 }),
    ],
  },
  {
    chunks: [
      { choices: [{ delta: { content: "Personal" }, finish_reason: "stop" }] },
      ...(complete ? [chunk({ prompt_tokens: 108, completion_tokens: 15 })] : []),
    ],
  },
]);
const loop = await runAgentLoop({
  casePrompt: benchCase.prompt,
  profile,
  respond,
  systemPrompt: SYSTEM_PROMPT,
  client: {
    apiKey: "synthetic",
    baseUrl: "https://fixture.example/v1",
    conversationId: "fixture",
    model: "stub",
    tools: llmToolDefs(false, profile),
    fetchImpl: fake.fetchImpl,
  },
});
const score = scoreCase(benchCase.expect, loop, profile);
const row = loopToRun(benchCase, loop, 1, score, profile);
console.log(JSON.stringify({
  profile,
  complete,
  pass: score.pass,
  steps: loop.steps,
  promptTokens: row.promptTokens,
  completionTokens: row.completionTokens,
  finalText: row.finalText,
  finalKind: row.finalKind,
  stoppedReason: loop.stoppedReason,
  toolCallNames: row.toolCallNames,
  error: row.error,
}));
