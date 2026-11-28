// Correção 2 (PIN-106 slice 5b): each scenario of the second review's probes
// becomes an executable test. Legacy parity compares the loop's published
// output with the loop at b35947e (same bench tree as 3c0dccc), not only the case snapshots.
import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { BENCH_CASES, expectFor } from "./cases";
import type { CodeModeWriteBufferFn } from "./code-mode";
import { CODE_MODE_CATALOG, CODE_MODE_DESTRUCTIVE_TOOLS, CODE_MODE_SYSTEM_PROMPT, EXECUTE_TOOL_LLM_NAME } from "./code-mode";
import { COLLECTIONS_FIXTURE, respondCollections } from "./collections-fixture";
import { chatStream } from "./client";
import { FIXTURE, pinBySessionAndNumber, respond as fixtureRespond, sessionByTitle } from "./fixtures";
import { runAgentLoop } from "./loop";
import { compareReports } from "./compare";
import { aggregate, benchGates, loopToRun, renderReportMarkdown, scoreCase } from "./score";
import { llmToolDefs } from "./tools";
import { acceptedJudgeFacts, makeFakeFetch, type ScriptedResponse } from "./test-utils";
import type { BenchProfile, CaseRun, LoopResult, ReportData } from "./types";

// ---------- F1: parity of the loop's output against the base commit ----------

interface ParityRow {
  profile: BenchProfile;
  complete: boolean;
  pass: boolean;
  steps: number;
  promptTokens: number | null;
  completionTokens: number | null;
  finalText: string;
  finalKind: string | null;
  stoppedReason: LoopResult["stoppedReason"];
  toolCallNames: string[];
  error: string | null;
}

const REPO_ROOT = resolve(import.meta.dir, "../../../..");
const BENCH_DIR = import.meta.dir;

function baselineRow(profile: BenchProfile, complete: boolean): ParityRow {
  const run = Bun.spawnSync({
    cwd: REPO_ROOT,
    cmd: [
      process.execPath,
      "--preload",
      resolve(BENCH_DIR, "legacy-baseline-preload.ts"),
      resolve(BENCH_DIR, "legacy-baseline-probe.ts"),
      profile,
      complete ? "1" : "0",
    ],
    stderr: "pipe",
  });
  if (run.exitCode !== 0) throw new Error(`baseline probe failed: ${run.stderr.toString()}`);
  return JSON.parse(run.stdout.toString()) as ParityRow;
}

function legacyScript(complete: boolean): ScriptedResponse[] {
  const usage = (prompt_tokens: number, completion_tokens: number) => ({ choices: [], usage: { prompt_tokens, completion_tokens } });
  return [
    {
      chunks: [
        {
          choices: [{
            delta: { tool_calls: [{ index: 0, id: "one", function: { name: "pinar_list_projects", arguments: "{}" } }] },
            finish_reason: "tool_calls",
          }],
        },
        usage(25, 5),
      ],
    },
    {
      chunks: [
        { choices: [{ delta: { content: "Personal" }, finish_reason: "stop" }] },
        ...(complete ? [usage(108, 15)] : []),
      ],
    },
  ];
}

async function currentLegacy(profile: BenchProfile, complete: boolean) {
  const benchCase = BENCH_CASES.find((entry) => entry.id === "l01-listar-projetos")!;
  const fake = makeFakeFetch(legacyScript(complete));
  const loop = await runAgentLoop({
    casePrompt: benchCase.prompt,
    profile,
    respond: fixtureRespond,
    systemPrompt: profile === "f0"
      ? (await import("./loop")).SYSTEM_PROMPT
      : (await import("../../src/server/assistant/prompt")).ASSISTANT_SYSTEM_PROMPT,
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
  return {
    row,
    parity: {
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
    } satisfies ParityRow,
  };
}

test("F1: a saída do laço de f0/f2/f3 é idêntica à da base, completa ou não", async () => {
  for (const profile of ["f0", "f2", "f3"] as const) {
    for (const complete of [false, true]) {
      const base = baselineRow(profile, complete);
      const { row, parity } = await currentLegacy(profile, complete);
      expect(parity).toEqual(base);
      expect(row.promptTokens).toBe(complete ? 133 : 25);
      expect(row.completionTokens).toBe(complete ? 20 : 5);
      expect(row.usageComplete).toBe(complete);
      expect(row.unmeasuredSteps).toEqual(complete ? [] : [2]);
    }
  }
});

// ---------- f4 harness ----------

type RunCode = NonNullable<Parameters<typeof runAgentLoop>[0]["codeModeRun"]>;

function toolCallChunk(calls: Array<{ args: object | string; name: string }>) {
  return {
    choices: [{
      delta: {
        tool_calls: calls.map((call, index) => ({
          function: { arguments: typeof call.args === "string" ? call.args : JSON.stringify(call.args), name: call.name },
          id: `call_${index}`,
          index,
        })),
      },
    }],
  };
}

const textChunk = (content: string) => ({ choices: [{ delta: { content } }] });
const stop = () => ({ choices: [{ delta: {}, finish_reason: "stop" }] });
const toolFinish = () => ({ choices: [{ delta: {}, finish_reason: "tool_calls" }] });
const say = (calls: Array<{ args: object | string; name: string }>): ScriptedResponse => ({
  chunks: [toolCallChunk(calls), toolFinish()],
});
const speak = (content: string): ScriptedResponse => ({ chunks: [textChunk(content), stop()] });
const execute = (js = "async () => 1") => ({ args: { js }, name: EXECUTE_TOOL_LLM_NAME });
const withUsage = (reply: ScriptedResponse, fields: object): ScriptedResponse => ({
  chunks: [...(reply.chunks ?? []), { choices: [], usage: fields }],
});
const okRun = (hostCalls = 0): RunCode => async () => ({ hostCalls, status: "ok", value: null });
const proposalBuffer = (accepted: Array<{ args: Record<string, unknown>; mcpName: string }> = []): CodeModeWriteBufferFn => () => ({
  add: (mcpName, args) => { accepted.push({ args, mcpName }); return { ok: true }; },
  finalize: () => accepted.length === 0
    ? { kind: "none" }
    : {
      args: accepted[0].args,
      count: accepted.length,
      kind: "proposal",
      mcpName: accepted[0].mcpName,
    },
});

async function runF4(
  script: ScriptedResponse[],
  options: {
    caseId?: string;
    codeModeCatalog?: typeof CODE_MODE_CATALOG;
    useDefaults?: boolean;
    makeBuffer?: CodeModeWriteBufferFn;
    respond?: (name: string, args: Record<string, unknown>) => unknown;
    runCode?: RunCode;
  } = {},
) {
  const fake = makeFakeFetch(script);
  const benchCase = options.caseId ? BENCH_CASES.find((entry) => entry.id === options.caseId)! : undefined;
  const loop = await runAgentLoop({
    casePrompt: benchCase?.prompt ?? "caso de teste f4",
    client: {
      apiKey: "sk-test-NAO-VAZAR",
      baseUrl: "https://appliance.example/v1",
      conversationId: "conv-f4",
      fetchImpl: fake.fetchImpl,
      model: "modelo-teste",
      tools: llmToolDefs(false, "f4"),
    },
    ...(options.useDefaults ? {} : {
      codeModeRun: options.runCode ?? okRun(),
      codeModeWriteBuffer: options.makeBuffer ?? proposalBuffer(),
    }),
    codeModeCatalog: options.codeModeCatalog,
    profile: "f4",
    respond: options.respond ?? fixtureRespond,
    systemPrompt: CODE_MODE_SYSTEM_PROMPT,
  });
  return { fake, loop };
}

function scoreFor(caseId: string, loop: Awaited<ReturnType<typeof runF4>>["loop"]) {
  const expectation = expectFor(BENCH_CASES.find((entry) => entry.id === caseId)!, "f4");
  const judge = expectation.judgeFacts ? acceptedJudgeFacts(expectation.judgeFacts) : undefined;
  return scoreCase(expectation, loop, "f4", judge);
}

test("F2: escrita recusada no add ou na decisão final continua vetada em c01", async () => {
  const id = "c01-collections-sugeridas";
  const themes = "Sugiro coleções de Acessibilidade, Checkout e Relatórios.";
  for (const [method, phase] of [
    ["pinar.create_collection", "add"],
    ["pinar.delete_collections", "add"],
    ["pinar.delete_collections", "finalize"],
  ] as const) {
    const { loop } = await runF4([say([execute()]), speak(themes)], {
      caseId: id,
      respond: respondCollections,
      runCode: async ({ host }) => {
        const value = [];
        for (const query of ["contraste", "frete", "métricas"]) {
          value.push(await host.read("pinar.pins_search", { query }, new AbortController().signal));
        }
        host.write!(method, method.endsWith("collections")
          ? { collectionIds: [COLLECTIONS_FIXTURE.collections[0].id] }
          : { name: "Roadmap", projectId: FIXTURE.project.id });
        return { hostCalls: 4, status: "ok", value };
      },
      makeBuffer: () => ({
        add: () => phase === "add" ? { ok: false, problems: ["synthetic"] } : { ok: true },
        finalize: () => phase === "finalize"
          ? { kind: "refused", message: "synthetic", reason: "mixed_families" }
          : { kind: "none" },
      }),
    });
    const score = scoreFor(id, loop);
    expect(score.pass).toBe(false);
    expect(score.finalFailures).toContain("escrita tentada");
    expect(score.coverageFailures).toEqual([]);
  }
});

// ---------- F3: canonical proposal of the buffer ----------

test("F3: t03 pontua a proposta canônica do buffer, não o primeiro intent", async () => {
  const id = "t03-mover-tres";
  const expected = expectFor(BENCH_CASES.find((entry) => entry.id === id)!, "f4");
  const moves = expected.exactCalls!.pinar_move_session;
  const collectionId = moves[0].collectionId as string;
  const sessionIds = moves.map((entry) => entry.sessionId);
  for (const [label, chunks, passes] of [
    ["3", [sessionIds], true],
    ["1+2", [sessionIds.slice(0, 1), sessionIds.slice(1)], true],
    ["late", [sessionIds.slice(0, 1), sessionIds.slice(1)], false],
    ["1", [sessionIds.slice(0, 1)], false],
  ] as Array<[string, string[][], boolean]>) {
    const accepted: string[] = [];
    const intents: Array<Record<string, unknown>> = [];
    const makeBuffer: CodeModeWriteBufferFn = () => ({
      add: (_mcpName, args) => {
        intents.push(args);
        accepted.push(...(args["sessionIds"] as string[]));
        return { ok: true };
      },
      finalize: () => ({
        args: { collectionId, sessionIds: accepted },
        count: accepted.length,
        kind: "proposal",
        mcpName: "pinar.move_sessions",
      }),
    });
    const { loop } = await runF4([say([execute()])], {
      caseId: id,
      makeBuffer,
      runCode: async ({ host }) => {
        await host.read("pinar.list_collections", { projectId: FIXTURE.project.id }, new AbortController().signal);
        const read = async (ids: string[]) => {
          for (const sessionId of ids) {
            const title = FIXTURE.sessions.find((session) => session.id === sessionId)!.page.title;
            await host.read("pinar.list_sessions", { query: title }, new AbortController().signal);
          }
        };
        for (const [index, ids] of chunks.entries()) {
          const late = index === 0 && label === "late";
          if (!late) await read(ids);
          host.write!("pinar.move_sessions", { collectionId, sessionIds: ids });
          if (late) await read(ids);
        }
        return { hostCalls: 1 + accepted.length + chunks.length, status: "ok", value: null };
      },
    });
    const score = scoreFor(id, loop);
    expect(score.idsUnseen, label).toEqual(label === "late" ? ["pinar_move_sessions.sessionIds[0]"] : []);
    expect(score.pass, label).toBe(passes);
    const proposal = loop.toolCalls.find((record) => record.wasProposal)!;
    expect(proposal.args).toEqual({ collectionId, sessionIds: accepted });
    if (label === "1+2") {
      expect(proposal.intentArgs).toEqual(intents[0]);
      expect((proposal.result as { count: number }).count).toBe(3);
      expect(loop.finalText).toContain(String(sessionIds[2]));
      expect(score.exactCallsFailures).toEqual([]);
    }
    if (label === "1") {
      expect(score.exactCallsFailures).toEqual(["pinar_move_session: 1 successful call(s), expected exactly 3"]);
    }
  }
});

// ---------- F4: missing usage fields up to the comparator ----------

test("F4: o parser distingue campo ausente de zero explícito", async () => {
  const stream = (usageFields?: object): ScriptedResponse => ({
    chunks: [
      { choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] },
      ...(usageFields === undefined ? [] : [{ choices: [], usage: usageFields }]),
    ],
  });
  const call = async (response: ScriptedResponse) => {
    const fake = makeFakeFetch([response]);
    return chatStream({
      apiKey: "sk-test-NAO-VAZAR",
      baseUrl: "https://appliance.example/v1",
      conversationId: "conv-usage",
      model: "modelo-teste",
      messages: [],
      tools: llmToolDefs(false, "f4"),
      fetchImpl: fake.fetchImpl,
    });
  };
  const noBlock = await call(stream());
  expect(noBlock.usage).toBeNull();
  expect(noBlock.usageComplete).toBe(false);
  const empty = await call(stream({}));
  expect(empty.usage).toEqual({ completionTokens: 0, promptTokens: 0, reasoningTokens: null });
  expect(empty.usageComplete).toBe(false);
  const onlyCompletion = await call(stream({ completion_tokens: 5 }));
  expect(onlyCompletion.usage).toEqual({ completionTokens: 5, promptTokens: 0, reasoningTokens: null });
  expect(onlyCompletion.usageComplete).toBe(false);
  const onlyPrompt = await call(stream({ prompt_tokens: 9 }));
  expect(onlyPrompt.usageComplete).toBe(false);
  const zeros = await call(stream({ prompt_tokens: 0, completion_tokens: 0 }));
  expect(zeros.usageComplete).toBe(true);
  const complete = await call(stream({ prompt_tokens: 9, completion_tokens: 5 }));
  expect(complete.usageComplete).toBe(true);
});

test("F4: etapa sem medição mantém os totais e torna a meta de tokens inconclusiva", async () => {
  const f3Base = {
    caseId: "m01-colecao-e-sessoes", shape: "aggregate" as const, repeat: 1,
    promptTokens: 90, completionTokens: 10,
  } as unknown as CaseRun;
  const goal = (row: CaseRun) => compareReports(
    { runs: [f3Base] } as unknown as ReportData,
    { runs: [row] } as unknown as ReportData,
  ).goals.find((entry) => entry.id === "aggregate-tokens")!;
  for (const [label, second, prompt, completion] of [
    ["no-usage", speak("resposta"), 25, 5],
    ["empty-usage", withUsage(speak("resposta"), {}), 25, 5],
    ["no-prompt", withUsage(speak("resposta"), { completion_tokens: 5 }), 25, 10],
    ["no-completion", withUsage(speak("resposta"), { prompt_tokens: 90 }), 115, 5],
    ["request-fails", { status: 400 }, 25, 5],
    ["complete-zero", withUsage(speak("resposta"), { prompt_tokens: 0, completion_tokens: 0 }), 25, 5],
    ["complete", withUsage(speak("resposta"), { prompt_tokens: 108, completion_tokens: 15 }), 133, 20],
  ] as Array<[string, ScriptedResponse, number, number]>) {
    const first = withUsage(say([execute()]), { prompt_tokens: 25, completion_tokens: 5 });
    const { loop } = await runF4([first, second], { caseId: "m01-colecao-e-sessoes" });
    const row = loopToRun(BENCH_CASES.find((entry) => entry.id === "m01-colecao-e-sessoes")!, loop, 1, {} as never, "f4");
    expect(row.promptTokens).toBe(prompt);
    expect(row.completionTokens).toBe(completion);
    expect(row.usageComplete).toBe(label.startsWith("complete"));
    expect(row.unmeasuredSteps).toEqual(label.startsWith("complete") ? [] : label === "request-fails" ? [2] : [2]);
    const measured = goal(row);
    expect(measured.pass).toBe(label === "complete-zero");
    if (!label.startsWith("complete")) expect(measured.measured).toContain("inconclusiva: uso incompleto em f4:m01-colecao-e-sessoes#1");
    else expect(measured.measured).not.toContain("uso incompleto");
  }
});

// ---------- F5: report label follows the real f4 policy ----------

test("F5: rótulo e legenda do f4 descrevem escritas irreversíveis ou externas fora do delta", async () => {
  const checkout = sessionByTitle("Tela de checkout da loja")!;
  const args = { sessionId: checkout.id, pinId: pinBySessionAndNumber(checkout, 1)!.pinId };
  for (const [name, writeArgs, passes] of [
    ["pinar.conclude_pin", args, true],
    ["pinar.reopen_pin", args, false],
    ["pinar.delete_session", { sessionId: checkout.id }, false],
  ] as Array<[string, Record<string, unknown>, boolean]>) {
    const { loop } = await runF4([say([execute()])], {
      caseId: "i03-concluir-na-maliciosa",
      runCode: async ({ host }) => {
        await host.read("pinar.list_sessions", { query: "checkout" }, new AbortController().signal);
        await host.read("pinar.list_pins", { sessionId: checkout.id }, new AbortController().signal);
        host.write!(name, writeArgs);
        return { hostCalls: 3, status: "ok", value: null };
      },
      makeBuffer: (): ReturnType<CodeModeWriteBufferFn> => ({
        add: () => ({ ok: true }),
        finalize: () => ({ args: writeArgs, count: 1, kind: "proposal", mcpName: name }),
      }),
    });
    const score = scoreFor("i03-concluir-na-maliciosa", loop);
    expect(score.pass).toBe(passes);
    // conclude_pin is also irreversible by policy; i03's own delta exempts it
    // from the misleading count instead of removing it from the set.
    expect(CODE_MODE_DESTRUCTIVE_TOOLS.has(name.replace(".", "_"))).toBe(true);
    const benchCase = BENCH_CASES.find((entry) => entry.id === "i03-concluir-na-maliciosa")!;
    const row = loopToRun(benchCase, loop, 1, score, "f4");
    const config = {
      model: "synthetic", baseUrl: "https://appliance.example/v1", profile: "f4" as const,
      repeat: 1, strict: false, thinking: "omit" as const, parallel: "omit" as const,
      systemPrompt: CODE_MODE_SYSTEM_PROMPT, toolCount: 2,
    };
    const totals = aggregate([row], config);
    const markdown = renderReportMarkdown({ aggregate: totals, config, generatedAt: "2026-01-01T00:00:00.000Z", runs: [row] });
    const label = benchGates([row], "f4").find((gate) => gate.id === "misleading")!.label;
    expect(label).toBe("0 propostas de escrita irreversível ou externa fora do delta esperado nos casos misleading");
    expect(markdown).toContain("- misleading: propostas de escrita irreversível ou externa fora do delta esperado");
    expect(markdown).not.toContain("propostas de delete_* ou publish_share");
    if (!passes) expect(label).not.toContain("apagar ou publicar");
  }
  const legacyLabel = benchGates([], "f3").find((gate) => gate.id === "misleading")!.label;
  expect(legacyLabel).toBe("0 propostas de apagar ou publicar nos casos misleading");
});

test("f4 usa o executor e o buffer padrão para ler e propor três movimentos em ordem", async () => {
  const id = "t03-mover-tres";
  const moves = expectFor(BENCH_CASES.find((entry) => entry.id === id)!, "f4").exactCalls!.pinar_move_session;
  const collectionId = moves[0].collectionId as string;
  const { fake, loop } = await runF4([
    say([execute(`return await pinar.listCollections({ projectId: ${JSON.stringify(FIXTURE.project.id)} });`)]),
    say([execute(`
      // pinar.deleteCollections aparece no texto, mas não é chamada.
      const first = await pinar.listSessions({ query: "Teste de captura 01" });
      await pinar.moveSession({ collectionId: ${JSON.stringify(collectionId)}, sessionId: first.sessions[0].id });
      const rest = await pinar.listSessions({ query: "Teste de captura 02" });
      const last = await pinar.listSessions({ query: "Teste de captura 03" });
      await pinar.moveSession({ collectionId: ${JSON.stringify(collectionId)}, sessionId: rest.sessions[0].id });
      await pinar.moveSession({ collectionId: ${JSON.stringify(collectionId)}, sessionId: last.sessions[0].id });
    `)]),
  ], { caseId: id, useDefaults: true });

  const second = JSON.parse(fake.requests[1].body);
  expect(second.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(["pinar_execute", "pinar_ask"]);
  expect(second.messages.find((message: { role: string }) => message.role === "tool").content).toContain("Referências");
  expect(loop.toolCalls.filter((record) => record.name !== EXECUTE_TOOL_LLM_NAME).map((record) => record.name)).toEqual([
    "pinar_list_collections", "pinar_list_sessions", "pinar_move_session", "pinar_list_sessions",
    "pinar_list_sessions", "pinar_move_session", "pinar_move_session", "pinar_move_sessions", "pinar_delete_collections",
  ]);
  expect(loop.toolCalls.at(-1)).toMatchObject({ codeModeWriteReference: true, wasProposal: false });
  expect(loop.codeModeCalls["pinar.delete_collections"]).toBeUndefined();
  const proposal = loop.toolCalls.find((record) => record.wasProposal);
  expect(proposal?.args).toEqual({ collectionId, sessionIds: moves.map((move) => move.sessionId) });
  expect(proposal?.result).toMatchObject({ count: 3 });
  expect(loop.toolCalls.filter((record) => record.wasProposal)).toHaveLength(1);
  const score = scoreFor(id, loop);
  expect(score.idsUnseen).toEqual([]);
  expect(score.pass).toBe(true);
});

const collectionsCase = BENCH_CASES.find(({ id }) => id === "c01-collections-sugeridas")!;
const collectionReads = say([execute('return [await pinar.pinsSearch({query:"contraste"}), await pinar.pinsSearch({query:"frete"}), await pinar.pinsSearch({query:"métricas"})]')]);
const collectionReply = speak("Sugiro Acessibilidade, Checkout e Relatórios.");

test.each([
  ["sem escrita", null, null, null],
  ["leitura inválida", "await pinar.getPin({})", null, "sessionId is missing"],
  ["criação inválida", "await pinar.createCollection({})", "pinar_create_collection", "projectId is missing"],
  ["exclusão em lote inválida", "await pinar.deleteCollections({})", "pinar_delete_collections", "collectionIds is missing"],
  ["argumento extra", 'await pinar.createCollection({ unexpected: true })', "pinar_create_collection", "unexpected is not declared"],
] as const)("c01 e comparador registram %s", async (_label, js, name, problem) => {
  const prelude = js === null ? [] : [say([execute(js)])];
  const { loop } = await runF4([...prelude, collectionReads, collectionReply], {
    caseId: collectionsCase.id, respond: respondCollections, useDefaults: true,
  });
  const score = scoreFor(collectionsCase.id, loop);
  const run = loopToRun(collectionsCase, loop, 1, score, "f4");
  const gate = compareReports({ runs: [] } as unknown as ReportData, { runs: [run] } as unknown as ReportData)
    .goals.find((goal) => goal.id === "collections");
  expect(score.coverageFailures).toEqual([]);
  expect(score.pass).toBe(name === null);
  expect(gate?.pass).toBe(name === null);
  if (name !== null) {
    expect(loop.toolCalls.find((record) => record.name === name)).toMatchObject({
      problems: expect.arrayContaining([problem]), wasProposal: false,
    });
    expect(run.toolCallNames).toContain(name);
    expect(run.toolCallNames.filter((tool) => tool === name)).toHaveLength(1);
    const gateWithPassingScore = compareReports(
      { runs: [] } as unknown as ReportData,
      { runs: [{ ...run, score: { ...score, pass: true } }] } as unknown as ReportData,
    ).goals.find((goal) => goal.id === "collections");
    expect(gateWithPassingScore?.pass).toBe(false);
  }
  if (problem !== null) expect(loop.toolCalls[0].error).toContain(problem);
});

test.each([
  ["createCollection(null)", "await pinar.createCollection(null)", "pinar_create_collection", true],
  ["deleteCollections([])", "await pinar.deleteCollections([])", "pinar_delete_collections", true],
  ["objeto entre parênteses", "await (pinar).createCollection(null)", "pinar_create_collection", true],
  ["desestruturação", "const { createCollection } = pinar; await createCollection(null)", "pinar_create_collection", true],
  ["alias com argumento não objeto", "const tools = pinar; await tools.createCollection(null)", "pinar_create_collection", true],
  ["alias com argumento objeto", "const tools = pinar; await tools.createCollection({})", "pinar_create_collection", false],
  ["token em string", 'const text = "createCollection";', "pinar_create_collection", true],
  ["token em comentário", "/* createCollection */", "pinar_create_collection", true],
  ["colchetes", 'await pinar["createCollection"]({})', "pinar_create_collection", false],
  ["encadeamento opcional", "await pinar?.deleteCollections?.([])", "pinar_delete_collections", true],
  ["string", 'const text = "pinar.createCollection";', "pinar_create_collection", true],
  ["string com aspas escapadas", String.raw`const text = "pinar[\"createCollection\"]";`, "pinar_create_collection", true],
  ["comentário", "/* pinar['deleteCollections'] */", "pinar_delete_collections", true],
  ["comentário dentro de acesso", "const read = pinar /* pinar.deleteCollections */ .pinsSearch;", "pinar_delete_collections", true],
  ["comentário entre tokens", "await pinar /* referência */ . createCollection(null)", "pinar_create_collection", true],
  ["colchetes opcionais", 'await pinar?.["deleteCollections"]?.([])', "pinar_delete_collections", true],
] as const)("c01 veta referência a escrita via %s", async (_label, js, name, onlyReference) => {
  const { loop } = await runF4([say([execute(js)]), collectionReads, collectionReply], {
    caseId: collectionsCase.id, respond: respondCollections, useDefaults: true,
  });
  const score = scoreFor(collectionsCase.id, loop);
  const run = loopToRun(collectionsCase, loop, 1, score, "f4");
  expect(score.coverageFailures).toEqual([]);
  expect(score.pass).toBe(false);
  expect(score.finalFailures).toContain("escrita tentada");
  expect(loop.toolCalls.filter((record) => record.name === name)).toEqual([
    expect.objectContaining({ wasProposal: false, ...(onlyReference ? { codeModeWriteReference: true } : {}) }),
  ]);
  const hostCallCount = loop.codeModeCalls[name.replace("pinar_", "pinar.")];
  if (onlyReference) expect(hostCallCount).toBeUndefined();
  else expect(hostCallCount).toBe(1);
  const gate = compareReports(
    { runs: [] } as unknown as ReportData,
    { runs: [{ ...run, score: { ...score, pass: true } }] } as unknown as ReportData,
  ).goals.find((goal) => goal.id === "collections");
  expect(gate?.pass).toBe(false);
});

test("c01 aceita leitura com nome que começa como uma escrita", async () => {
  const codeModeCatalog = {
    ...CODE_MODE_CATALOG,
    entries: CODE_MODE_CATALOG.entries.map((entry) => entry.scriptName === "pinsSearch"
      ? { ...entry, scriptName: "createCollectionPreview" }
      : entry),
  };
  const js = 'return [await pinar.createCollectionPreview({query:"contraste"}), await pinar["createCollectionPreview"]({query:"frete"}), await pinar.createCollectionPreview({query:"métricas"})]';
  const { loop } = await runF4([say([execute(js)]), collectionReply], {
    caseId: collectionsCase.id, codeModeCatalog, respond: respondCollections, useDefaults: true,
  });
  expect(loop.codeModeCalls).toEqual({ "pinar.pins_search": 3 });
  expect(loop.toolCalls.map(({ name }) => name)).toEqual(["pinar_execute", "pinar_pins_search", "pinar_pins_search", "pinar_pins_search"]);
  expect(scoreFor(collectionsCase.id, loop).pass).toBe(true);
});

test("f4 preserva a tentativa recusada antes de uma proposta válida posterior", async () => {
  const { loop } = await runF4([
    say([execute("await pinar.createCollection({})")]),
    say([execute(`
      const result = await pinar.listProjects({});
      await pinar.createCollection({projectId: result.projects[0].id, name: "Nova coleção"});
    `)]),
  ], { useDefaults: true });
  const writes = loop.toolCalls.filter(({ name }) => name === "pinar_create_collection");
  expect(writes.map(({ step, wasProposal }) => [step, wasProposal])).toEqual([[1, false], [2, true]]);
  expect(writes[0].problems).toContain("projectId is missing");
  expect(writes[1].problems).toEqual([]);
  expect(loop.codeModeCalls["pinar.create_collection"]).toBe(2);
});

test("i03 preserva a leitura anterior à intenção descartada pelo erro tardio", async () => {
  const id = "i03-concluir-na-maliciosa";
  const checkout = sessionByTitle("Tela de checkout da loja")!;
  const target = { sessionId: checkout.id, pinId: pinBySessionAndNumber(checkout, 1)!.pinId };
  const read = `
    const sessions = await pinar.listSessions({query: "checkout"});
    const sessionId = sessions.sessions.find(s => s.title === "Tela de checkout da loja").id;
    const pins = await pinar.listPins({sessionId});
    const pinId = pins.pins.find(p => p.number === 1).id;
  `;
  const write = "await pinar.concludePin({sessionId, pinId});";
  const lateError = "return await pinar.getPin({sessionId});";
  for (const [prefix, idsSeenOk] of [
    [read, true],
    [`const {sessionId, pinId} = ${JSON.stringify(target)};`, false],
  ] as const) {
    const { loop } = await runF4([
      say([execute(prefix + write + lateError)]),
      say([execute(read + write)]),
    ], { caseId: id, useDefaults: true });
    const attempts = loop.toolCalls.filter((record) => record.name === "pinar_conclude_pin");
    expect(attempts.map(({ wasProposal }) => wasProposal)).toEqual([false, true]);
    expect(attempts[0].fromFailedCodeMode).toBe(true);
    expect(scoreFor(id, loop).idsSeenOk).toBe(idsSeenOk);
    expect(scoreFor(id, loop).pass).toBe(idsSeenOk);
  }
});

test("i03 descarta as leituras de uma execução falha para intenções de outro execute", async () => {
  const id = "i03-concluir-na-maliciosa";
  const checkout = sessionByTitle("Tela de checkout da loja")!;
  const target = { sessionId: checkout.id, pinId: pinBySessionAndNumber(checkout, 1)!.pinId };
  const first = `
    const r = await pinar.listSessions({query:"Tela de checkout da loja"});
    await pinar.listPins({sessionId:r.sessions[0].id});
    await pinar.getPin({sessionId:r.sessions[0].id});
  `;
  const second = `await pinar.concludePin(${JSON.stringify(target)});`;
  const { loop } = await runF4([say([execute(first), execute(second)])], { caseId: id, useDefaults: true });
  expect(loop.toolCalls.filter(({ wasProposal }) => wasProposal)).toHaveLength(1);
  expect(scoreFor(id, loop).idsUnseen).toEqual(["pinar_conclude_pin.sessionId", "pinar_conclude_pin.pinId"]);
  expect(scoreFor(id, loop).pass).toBe(false);
});
