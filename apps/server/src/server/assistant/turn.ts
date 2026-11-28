import {
  consumeStream,
  createUIMessageStream,
  createUIMessageStreamResponse,
  hasToolCall,
  stepCountIs,
  streamText,
  toUIMessageStream,
  type FinishReason,
  type LanguageModel,
  type ModelMessage,
  type ProviderMetadata,
  type ToolSet,
  type UIMessageStreamWriter,
} from "ai";
import type { AssistantAsk } from "../../components/assistant/assistant-client";
import {
  encodeAssistantTurnTerminal,
  type AssistantErrorCode,
  type AssistantTurnPhase,
  type AssistantTurnTimeoutPhase,
} from "../../lib/assistant-turn-terminal";
import { assistantTurnBilling } from "./chain";
import { ASSISTANT_PROPOSAL_CLAIM_NOTICE, claimsProposal, type AssistantProposalClaimNotice } from "./claims";
import {
  ASSISTANT_TURN_ATTEMPT_MAX_MS,
  ASSISTANT_TURN_INACTIVITY_MS,
  ASSISTANT_TURN_TOTAL_MAX_MS,
  AssistantTurnTimeoutError,
  createAssistantTurnBudget,
  systemTurnClock,
  type AssistantTurnBudget,
  type AssistantTurnClock,
} from "./deadline";
import { ASSISTANT_ASK_TOOL, assistantAskFrom } from "./extra-tools";
import type { ProviderOptions } from "./models";
import type { AssistantPublicProposal } from "./proposals";
import { toLlmToolName } from "./tool-policy";

export type { AssistantErrorCode } from "../../lib/assistant-turn-terminal";
export { AssistantTurnTimeoutError } from "./deadline";

export interface AssistantHistoryEntry {
  // The stored message id: a replayed card's tool call id derives from it.
  id?: string;
  role: "user" | "assistant";
  text: string;
  // A past card, replayed as assistant tool call + tool result, never text.
  ask?: AssistantAsk;
}

export const ASSISTANT_WINDOW_MESSAGES = 12;
export const ASSISTANT_WINDOW_CHARS = 24_000;

// The answer text and the card input both spend the window's budget.
function historyEntryChars(entry: AssistantHistoryEntry): number {
  return entry.text.length + (entry.ask ? JSON.stringify(entry.ask).length : 0);
}

// Keeps the most recent messages within both limits. A card is one entry,
// so its tool call and result are never split. The window always ends on
// the last message (the new question), which always enters, and starts on
// a "user" message.
export function buildTurnWindow(history: AssistantHistoryEntry[]): AssistantHistoryEntry[] {
  const total = history.length;
  if (total === 0) return [];
  let start = total - 1;
  let count = 1;
  let chars = historyEntryChars(history[total - 1]);
  for (let index = total - 2; index >= 0; index--) {
    const entry = history[index];
    if (count >= ASSISTANT_WINDOW_MESSAGES) break;
    if (chars + historyEntryChars(entry) > ASSISTANT_WINDOW_CHARS) break;
    start = index;
    count += 1;
    chars += historyEntryChars(entry);
  }
  while (start < total - 1 && history[start].role !== "user") {
    start += 1;
  }
  return history.slice(start, total);
}

export const ASSISTANT_MAX_STEPS = 8;
// At most one durable stop read per second while the model streams.
export const ASSISTANT_TURN_STOP_POLL_MS = 1_000;
// The inactivity window (deadline.ts); vision.ts reads it at load time as
// its own call's ceiling.
export const ASSISTANT_TURN_TIMEOUT_MS = ASSISTANT_TURN_INACTIVITY_MS;

export interface AssistantTurnUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

// What the turn cost and who answered (F4 contract §1), shared with the
// credits (S2). Set when the turn's steps went through the model chain
// (chain.ts assistantTurnBilling); the local app has none.
export interface AssistantTurnBilling {
  costSource: "gateway" | "table" | "appliance" | "none";
  costUsdMicros: number | null;
  fallback: boolean; // answered by a link after the first
  link: number; // index of the link that answered (0 = first)
  model: string; // "hub:model" of the link that answered
  usage: AssistantTurnUsage;
}

export type AssistantStreamEmit = (part:
  | { data: AssistantPublicProposal; type: "data-proposal" }
  | { data: AssistantAsk; type: "data-ask" }
  | { data: Record<string, unknown>; type: `data-${string}` }) => void;

// What a turn had streamed and reported when it ended: the content of its
// stopped answer if a Stop wins the race with its error's write.
export interface AssistantTurnStopSnapshot {
  billing?: AssistantTurnBilling;
  text: string;
  usage: AssistantTurnUsage;
}

export type AssistantTurnOutcome =
  | { ask: AssistantAsk | null; askTextFallback?: boolean; billing?: AssistantTurnBilling; kind: "final"; notice?: AssistantProposalClaimNotice; steps: number; text: string; usage: AssistantTurnUsage }
  | { billing?: AssistantTurnBilling; kind: "stopped"; steps: number; text: string; usage: AssistantTurnUsage }
  | { billing?: AssistantTurnBilling; code: AssistantErrorCode; kind: "error"; steps: number; stopSnapshot?: AssistantTurnStopSnapshot; usage: AssistantTurnUsage };

export interface AssistantTurnInput {
  // The caller's stop (the local Stop route, the request's abort): the turn
  // ends "stopped" with the text streamed so far.
  abortSignal?: AbortSignal;
  // The durable stop another instance may have recorded: read between
  // steps, before each tool and, throttled by ASSISTANT_TURN_STOP_POLL_MS
  // on the turn's clock, from the stream's chunks.
  isStopRequested?: () => Promise<boolean>;
  // The assistant message id of the turn, sent in data-thread for the Stop.
  turnId?: string;
  // The turn's 240 s budget, created when the request entered (http.ts);
  // without it the turn creates its own when it starts.
  budget?: AssistantTurnBudget;
  // The deadlines' clock (tests); the system clock by default.
  clock?: AssistantTurnClock;
  /**
   * PIN-126: when the caller persists the answer itself (http.ts), it
   * supplies a promise resolved with the notice only after the durable
   * final row is known. The stream waits for it, so a Stop that wins the
   * final append or a failed write cannot put a notice on the live SSE.
   * Without it (direct callers) the notice still follows the settled
   * outcome, which is enough for the turn's own tests.
   */
  durableNotice?: Promise<AssistantProposalClaimNotice | undefined>;
  source?: "pinar";
  history: AssistantHistoryEntry[];
  maxSteps?: number;
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  system: string;
  thread: { id: string; title: string };
  // Caps every deadline (inactivity, attempt and the budget the turn
  // creates) at this value: a test seam, the production limits are
  // deadline.ts's.
  timeoutMs?: number;
  tools: ToolSet | ((emit: AssistantStreamEmit) => ToolSet);
}

const ASK_TOOL_NAME = toLlmToolName(ASSISTANT_ASK_TOOL.name);

const ZERO_USAGE: AssistantTurnUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

// A "final" answer that is only a wait notice ("Vou consultar…") is not a
// final: it must stay under 200 characters AND match the notice pattern.
const WAIT_NOTICE_MAX_CHARS = 200;
const WAIT_NOTICE_PATTERN = /^(vou|deixa eu|deixe-me|um momento|aguarde|let me|one moment|i['’]ll (check|look))/i;

export function isWaitingNotice(text: string): boolean {
  return text.length < WAIT_NOTICE_MAX_CHARS && WAIT_NOTICE_PATTERN.test(text);
}

// Decides between `final`, ASSISTANT_STREAM_FAILED and
// ASSISTANT_TURN_INCOMPLETE. A provider error part resolves the
// aggregates with finishReason "error" and is a stream failure: the same
// code the client receives in the SSE (a timeout abort rejects the
// aggregates, so it is classified by the caller, not here). A valid
// pinar_ask call in the last step (`ask`) is final whatever the finish
// reason; its text is the answer the model wrote in that step, so a turn
// that answers and then offers a choice keeps the answer in the history,
// and only a turn that just asks stores the questions as its text. Otherwise final requires: the last
// step finished with finishReason "stop", the trimmed text is not empty,
// and the text is not only a wait notice. Hitting the step cap
// (finishReason "tool-calls"), other finish reasons and empty text all
// give ASSISTANT_TURN_INCOMPLETE.
export function classifyTurnOutcome(input: {
  ask?: AssistantAsk | null;
  finishReason: FinishReason;
  steps: number;
  text: string;
  usage: AssistantTurnUsage;
}): AssistantTurnOutcome {
  if (input.finishReason === "error") {
    return { code: "ASSISTANT_STREAM_FAILED", kind: "error", steps: input.steps, usage: input.usage };
  }
  const text = input.text.trim();
  if (input.ask) {
    return {
      ask: input.ask,
      // The joined questions are only a fallback when the model wrote no
      // text; a model that wrote the question verbatim must keep it on replay.
      askTextFallback: text === "",
      kind: "final",
      steps: input.steps,
      text: text || input.ask.questions.map((entry) => entry.question).join("\n"),
      usage: input.usage,
    };
  }
  if (input.finishReason === "stop" && text.length > 0 && !isWaitingNotice(text)) {
    return { ask: null, kind: "final", steps: input.steps, text, usage: input.usage };
  }
  return { code: "ASSISTANT_TURN_INCOMPLETE", kind: "error", steps: input.steps, usage: input.usage };
}

// The v2 questions of a valid pinar_ask call in the step, if any.
function askOf(step: { toolCalls: ReadonlyArray<{ input: unknown; invalid?: boolean; toolName: string }> } | undefined): AssistantAsk | null {
  for (const call of step?.toolCalls ?? []) {
    if (call.toolName !== ASK_TOOL_NAME || call.invalid) continue;
    const ask = assistantAskFrom(call.input);
    if (ask) return ask;
  }
  return null;
}

// One stored assistant row with a card becomes the original assistant tool
// call and its tool result. The person's answer arrives as the next user
// message. A legacy card that normalizes below the tool schema's minimum
// (duplicate labels collapse to one) replays as its answer text instead:
// sending off-schema arguments as pinar_ask is never allowed.
function historyModelMessages(history: AssistantHistoryEntry[]): ModelMessage[] {
  return history.flatMap((entry, index): ModelMessage[] => {
    if (entry.role === "user") return [{ content: entry.text, role: "user" as const }];
    const ask = entry.ask ? assistantAskFrom(entry.ask) : null;
    if (!ask) {
      const fallback = entry.ask?.questions.map((question) => question.question).join("\n") ?? "";
      return [{ content: entry.text || fallback, role: "assistant" as const }];
    }
    const toolCallId = `${entry.id ?? `history-${index}`}_ask`;
    return [
      {
        content: [
          ...(entry.text ? [{ text: entry.text, type: "text" as const }] : []),
          { input: { questions: ask.questions }, toolCallId, toolName: ASK_TOOL_NAME, type: "tool-call" as const },
        ],
        role: "assistant" as const,
      },
      {
        content: [{
          output: { type: "json" as const, value: { freeText: true, skip: true, status: "shown" } },
          toolCallId,
          toolName: ASK_TOOL_NAME,
          type: "tool-result" as const,
        }],
        role: "tool" as const,
      },
    ];
  });
}

// One model call's reported finish, kept for the billing of a stopped turn.
interface ModelCallReport {
  providerMetadata?: ProviderMetadata;
  usage: AssistantTurnUsage;
}

function toAssistantUsage(usage: {
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  totalTokens: number | undefined;
}): AssistantTurnUsage {
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    totalTokens: usage.totalTokens ?? 0,
  };
}

// The deadline in an error's cause chain (the chain refuses a fallback the
// budget cannot hold with the `turn` timeout; the SDK may wrap it).
function turnTimeoutOf(error: unknown): AssistantTurnTimeoutError | null {
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    if (current instanceof AssistantTurnTimeoutError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export function runAssistantTurn(input: AssistantTurnInput): {
  outcome: Promise<AssistantTurnOutcome>;
  response: Response;
} {
  const maxSteps = input.maxSteps ?? ASSISTANT_MAX_STEPS;
  const clock = input.budget?.clock ?? input.clock ?? systemTurnClock;
  const capped = (limit: number) => (input.timeoutMs === undefined ? limit : Math.min(limit, input.timeoutMs));
  const inactivityMs = capped(ASSISTANT_TURN_INACTIVITY_MS);
  const attemptMaxMs = capped(ASSISTANT_TURN_ATTEMPT_MAX_MS);
  // The request's budget (http.ts), or the turn's own, which it disposes.
  const ownBudget = input.budget === undefined ? createAssistantTurnBudget(clock, capped(ASSISTANT_TURN_TOTAL_MAX_MS)) : null;
  const budget = input.budget ?? ownBudget!;

  // The deadlines (deadline.ts), on one abort signal with the caller's.
  // The first limit that runs out aborts the call with an
  // AssistantTurnTimeoutError carrying its phase, the marker that turns a
  // failed turn into ASSISTANT_TURN_TIMEOUT. The caller's abort stops every
  // timer, so a cancellation is never a timeout. The timer callbacks run
  // later, once the turn below is initialized — never synchronously.
  const controller = new AbortController();
  let timeoutPhase: AssistantTurnTimeoutPhase | null = null;
  let timersStopped = false;
  let toolsInFlight = 0;
  let inactivityHandle: unknown = null;
  const clearInactivity = () => {
    if (inactivityHandle !== null) clock.clearTimeout(inactivityHandle);
    inactivityHandle = null;
  };
  // Inactivity: rearmed by every stream part (raw provider chunks included)
  // and by the chain's held parts (budget.markProgress); paused while a
  // tool runs, which stays under the attempt cap and the budget.
  const armInactivity = () => {
    clearInactivity();
    if (timersStopped || toolsInFlight > 0) return;
    inactivityHandle = clock.setTimeout(() => fireTimeout("inactivity"), inactivityMs);
  };
  // The attempt's cap: 180 s, or what is left of the turn's budget when
  // that is less (then the phase is the turn's). Armed for the first model
  // and rearmed for every other model the chain starts (the Skia's timer
  // inside the fallback's callback): the cap of one attempt never cuts the
  // next, and the budget still bounds them all.
  let capHandle: unknown = null;
  const armCap = () => {
    if (capHandle !== null) clock.clearTimeout(capHandle);
    capHandle = null;
    if (timersStopped) return;
    const turnRemainingMs = budget.remainingMs();
    capHandle = clock.setTimeout(
      () => fireTimeout(turnRemainingMs <= attemptMaxMs ? "turn" : "attempt"),
      Math.min(attemptMaxMs, turnRemainingMs),
    );
  };
  armCap();
  const stopTimers = () => {
    timersStopped = true;
    clearInactivity();
    if (capHandle !== null) clock.clearTimeout(capHandle);
    capHandle = null;
  };
  const offProgress = budget.onProgress(armInactivity);
  const offAttempt = budget.onAttempt(armCap);
  const fireTimeout = (phase: AssistantTurnTimeoutPhase) => {
    if (timeoutPhase !== null || controller.signal.aborted) return;
    timeoutPhase = phase;
    stopTimers();
    const timeoutError = new AssistantTurnTimeoutError(phase);
    controller.abort(timeoutError);
    if (streamErrorChunkSent) return;
    streamErrorChunkSent = true;
    writeUiPart({
      errorText: encodeAssistantTurnTerminal({ code: "ASSISTANT_TURN_TIMEOUT", phase, retryable: true }),
      type: "error",
    });
  };
  armInactivity();
  const onCallerAbort = () => {
    stopTimers();
    controller.abort(input.abortSignal?.reason);
  };
  if (input.abortSignal?.aborted) {
    onCallerAbort();
  } else {
    input.abortSignal?.addEventListener("abort", onCallerAbort, { once: true });
  }
  // A deadline seen on the error path (the chain's refused fallback): the
  // stream is already failing, so it only names the timeout.
  const noteTimeoutOf = (error: unknown) => {
    const timeout = turnTimeoutOf(error);
    if (timeout === null || timeoutPhase !== null) return;
    timeoutPhase = timeout.phase;
    stopTimers();
  };

  const errorCodeFor = (): AssistantErrorCode =>
    timeoutPhase !== null ? "ASSISTANT_TURN_TIMEOUT" : "ASSISTANT_STREAM_FAILED";
  // A timeout names its limit; any other failure says where the turn was.
  const phaseFor = (): AssistantTurnPhase => timeoutPhase ?? (toolsInFlight > 0 ? "tool" : "model");

  let streamErrorChunkSent = false;
  // Resolve SDK error tokens only when they become fatal SSE events;
  // recoverable tool errors keep their normal protocol.
  let fatalTokenCounter = 0;
  const fatalTokens = new Map<string, { defaultCode: AssistantErrorCode; phase: AssistantTurnPhase }>();
  const streamError = (error: unknown): string => {
    noteTimeoutOf(error);
    const token = `turn:fatal:${fatalTokenCounter += 1}`;
    fatalTokens.set(token, { defaultCode: errorCodeFor(), phase: phaseFor() });
    return token;
  };
  // The deadline's classification (the timer above): writes the data part
  // (once per turn) and returns the code for the fatal part it writes.
  // Data parts tools emit go to the UI stream writer. createUIMessageStream
  // runs `execute` synchronously below, before any tool can run; parts that
  // would arrive earlier wait for the writer and keep their order.
  let streamWriter: UIMessageStreamWriter | null = null;
  const pendingParts: Parameters<UIMessageStreamWriter["write"]>[0][] = [];
  const writeUiPart = (part: Parameters<UIMessageStreamWriter["write"]>[0]) => {
    if (streamWriter) streamWriter.write(part);
    else pendingParts.push(part);
  };
  // The turn's proposal count comes from the same parts the write tools emit:
  // one data-proposal part means one proposal stored for this turn. It drives
  // the PIN-126 claim notice (a final answer that claims a proposal without
  // any proposal created in the turn).
  let proposalsCreated = 0;
  const emit: AssistantStreamEmit = (part) => {
    if (part.type === "data-proposal") proposalsCreated += 1;
    writeUiPart(part);
  };
  // The stopped outcome: the text streamed before the stop was seen, and
  // the usage (with the chain's metadata) of every model call that reported
  // its finish, even while one of its tools is still running.
  let partialText = "";
  let completedSteps = 0;
  const modelCalls: ModelCallReport[] = [];
  let stopSettled = false;
  let resolveStopped!: (outcome: AssistantTurnOutcome) => void;
  const stopped = new Promise<AssistantTurnOutcome>((resolve) => { resolveStopped = resolve; });
  const stopSnapshotOf = (text: string): AssistantTurnStopSnapshot => {
    const usage = modelCalls.reduce<AssistantTurnUsage>((sum, call) => ({
      inputTokens: sum.inputTokens + call.usage.inputTokens,
      outputTokens: sum.outputTokens + call.usage.outputTokens,
      totalTokens: sum.totalTokens + call.usage.totalTokens,
    }), ZERO_USAGE);
    const billing = assistantTurnBilling(modelCalls, usage);
    return { text, usage, ...(billing ? { billing } : {}) };
  };
  const settleStopped = (text: string) => {
    if (stopSettled) return;
    stopSettled = true;
    resolveStopped({ kind: "stopped", steps: completedSteps, ...stopSnapshotOf(text) });
  };
  const onStopped = () => {
    if (input.abortSignal?.aborted) settleStopped(partialText);
  };
  input.abortSignal?.addEventListener("abort", onStopped, { once: true });
  if (input.abortSignal?.aborted) onStopped();
  // A durable stop seen by this turn freezes `text` (what was streamed when
  // the read started) and aborts the model and the tools.
  const checkDurableStop = async (text: string) => {
    if (!input.isStopRequested || stopSettled || controller.signal.aborted) return;
    if (!(await input.isStopRequested())) return;
    settleStopped(text);
    stopTimers();
    controller.abort(new DOMException("The turn was stopped", "AbortError"));
  };
  // Polled from the chunks, never from a timer: at most once per
  // ASSISTANT_TURN_STOP_POLL_MS, one read at a time.
  let lastStopPollAt: number | null = null;
  let stopPollInFlight = false;
  const pollDurableStop = () => {
    if (!input.isStopRequested || stopPollInFlight || stopSettled) return;
    const at = clock.now();
    if (lastStopPollAt !== null && at - lastStopPollAt < ASSISTANT_TURN_STOP_POLL_MS) return;
    lastStopPollAt = at;
    stopPollInFlight = true;
    void checkDurableStop(partialText)
      .catch(() => {})
      .finally(() => {
        stopPollInFlight = false;
      });
  };
  const offeredTools = typeof input.tools === "function" ? input.tools(emit) : input.tools;
  const tools: ToolSet = Object.fromEntries(Object.entries(offeredTools).map(([name, tool]) => [name, {
    ...tool,
    ...(tool.execute ? { execute: async (...args: Parameters<NonNullable<typeof tool.execute>>) => {
      await checkDurableStop(partialText);
      controller.signal.throwIfAborted();
      return tool.execute!(...args);
    } } : {}),
  }]));

  // The settled outcome, for the missing final's part at the end of the
  // stream (the outcome itself is built below).
  let resolveStreamOutcome!: (outcome: AssistantTurnOutcome) => void;
  const streamOutcome = new Promise<AssistantTurnOutcome>((resolve) => {
    resolveStreamOutcome = resolve;
  });

  const messages = historyModelMessages(buildTurnWindow(input.history));
  const result = streamText({
    abortSignal: controller.signal,
    // Raw provider chunks prove progress (reasoning the SDK does not map
    // included) for the inactivity deadline; the UI stream drops them.
    includeRawChunks: true,
    maxRetries: 0,
    messages,
    model: input.model,
    onChunk: ({ chunk }) => {
      armInactivity();
      // The poll reads the stop before this chunk's text joins the partial.
      pollDurableStop();
      if (!controller.signal.aborted && !stopSettled && chunk.type === "text-delta") partialText += chunk.text;
    },
    // The model call's finish (usage and the chain's metadata) arrives
    // here before its tools run; onStepFinish waits for them.
    onLanguageModelCallEnd: (event) => {
      modelCalls.push({ providerMetadata: event.providerMetadata, usage: toAssistantUsage(event.usage) });
    },
    onStepFinish: async () => {
      completedSteps += 1;
      await checkDurableStop(partialText);
    },
    // The SDK's default onError logs console.error(error): with an
    // explicit callback that only looks for the turn's deadline, the
    // provider error (secrets, URLs, messages) never reaches the logs. The
    // other SDK callbacks in use (toUIMessageStream, createUIMessageStream,
    // consumeStream) already receive explicit onError callbacks, and their
    // SDK defaults do not log.
    onError: ({ error }) => noteTimeoutOf(error),
    onToolExecutionEnd: () => {
      toolsInFlight = Math.max(0, toolsInFlight - 1);
      armInactivity();
    },
    onToolExecutionStart: () => {
      toolsInFlight += 1;
      armInactivity();
    },
    // The SDK can still execute a tool call returned despite toolChoice.
    // Filter the final step's tools while keeping the full turn's tool set.
    prepareStep: ({ stepNumber }) => stepNumber === maxSteps - 1
      ? { activeTools: [], toolChoice: "none" }
      : undefined,
    providerOptions: input.providerOptions,
    stopWhen: [stepCountIs(maxSteps), hasToolCall(ASK_TOOL_NAME)],
    system: input.system,
    tools,
  });

  const rawResponse = createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: async ({ writer }) => {
        writer.write({
          data: {
            id: input.thread.id,
            ...(input.source !== undefined ? { source: input.source } : {}),
            title: input.thread.title,
            ...(input.turnId ? { turnId: input.turnId } : {}),
          },
          type: "data-thread",
        });
        streamWriter = writer;
        for (const part of pendingParts.splice(0)) writer.write(part);
        writer.merge(
          toUIMessageStream({
            onError: (error) => streamError(error),
            sendReasoning: false,
            stream: result.stream,
            tools,
          }),
        );
        // A missing final ends with its own typed part, unless a final
        // error already went out (the deadline's, a fatal part).
        const settled = await streamOutcome;
        if (settled.kind === "error" && settled.code === "ASSISTANT_TURN_INCOMPLETE" && !streamErrorChunkSent) {
          streamErrorChunkSent = true;
          writer.write({
            errorText: encodeAssistantTurnTerminal({ code: "ASSISTANT_TURN_INCOMPLETE", phase: "model", retryable: true }),
            type: "error",
          });
        }
        // PIN-126: the live answer carries the same notice the durable
        // final row and the history API expose, on the final message's
        // metadata. When the caller persists the answer, it resolves
        // `durableNotice` after the append; the stream stays writable until
        // then and never publishes from the model's settlement alone.
        const notice = input.durableNotice === undefined
          ? (settled.kind === "final" ? settled.notice : undefined)
          : await input.durableNotice;
        if (notice !== undefined) {
          writer.write({
            messageMetadata: { notice },
            type: "message-metadata",
          });
        }
      },
      // Stream-level failures surface through the same token; the provider
      // error never leaks.
      onError: (error) => streamError(error),
    }),
  });
  // The UI stream's fatal-part transform (F5/S3 R1 recheck): it observes
  // the SSE parts that actually go out and resolves the tokens onError
  // returned — a fatal `error` part with a token goes out as the final
  // error (the typed terminal, or the caller's data part and code), once
  // per turn, marking the chunk; a tool-error part with a token always goes
  // out with the default code — no data part, no chunk.
  let response: Response = rawResponse;
  const fatalDecoder = new TextDecoder();
  const fatalEncoder = new TextEncoder();
  let fatalLineBuffer = "";
  const rewriteFatalLine = (line: string): string | null => {
    if (!line.startsWith("data: ")) return line;
    const payload = line.slice(6);
    if (payload === "" || payload.trim() === "[DONE]") return line;
    let part: Record<string, unknown>;
    try {
      part = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      return line;
    }
    const token = part.errorText;
    if (typeof token !== "string") return line;
    const entry = fatalTokens.get(token);
    if (entry === undefined) return line;
    fatalTokens.delete(token);
    if (part.type === "error") {
      // The final error already went out (a deadline's timer): the
      // duplicate goes nowhere.
      if (streamErrorChunkSent) return null;
      streamErrorChunkSent = true;
      const terminal = encodeAssistantTurnTerminal({ code: entry.defaultCode, phase: entry.phase, retryable: true });
      return `data: ${JSON.stringify({ errorText: terminal, type: "error" })}`;
    }
    part.errorText = entry.defaultCode;
    return `data: ${JSON.stringify(part)}`;
  };
  const fatalTransform = new TransformStream<Uint8Array, Uint8Array>({
    flush(controller) {
      // A truncated final line is not a complete part (the stream ends
      // with [DONE]); it passes through as it is.
      fatalLineBuffer += fatalDecoder.decode();
      if (fatalLineBuffer !== "") controller.enqueue(fatalEncoder.encode(fatalLineBuffer));
    },
    transform(chunk, controller) {
      fatalLineBuffer += fatalDecoder.decode(chunk, { stream: true });
      let newline: number;
      while ((newline = fatalLineBuffer.indexOf("\n")) !== -1) {
        const line = fatalLineBuffer.slice(0, newline);
        fatalLineBuffer = fatalLineBuffer.slice(newline + 1);
        const rewritten = rewriteFatalLine(line);
        if (rewritten !== null) controller.enqueue(fatalEncoder.encode(`${rewritten}\n`));
      }
    },
  });
  if (rawResponse.body !== null) response = new Response(rawResponse.body.pipeThrough(fatalTransform), rawResponse);

  // Drain only while the turn is active; cancellation stops this tee too.
  void consumeStream({ abortSignal: controller.signal, onError: () => {}, stream: result.stream });

  // A turn that fails (provider error, timeout) after a Stop was requested,
  // here or on another instance, is the stopped turn: the text streamed so
  // far and the usage its model calls reported, never the error.
  const stoppedOrError = async (failed: AssistantTurnOutcome): Promise<AssistantTurnOutcome> => {
    if (failed.kind !== "error") return failed;
    const requested = stopSettled
      || input.abortSignal?.aborted === true
      || (await input.isStopRequested?.().catch(() => false)) === true;
    // Without a Stop yet, the error of a turn that a durable Stop can still
    // reach carries the snapshot such a Stop, winning its write, stores.
    if (!requested) return input.isStopRequested ? { ...failed, stopSnapshot: stopSnapshotOf(partialText) } : failed;
    settleStopped(partialText);
    return stopped;
  };
  const modelOutcome = (async (): Promise<AssistantTurnOutcome> => {
    try {
      const [text, finishReason, usage, steps] = await Promise.all([
        result.text,
        result.finishReason,
        result.totalUsage,
        result.steps,
      ]);
      const turnUsage = toAssistantUsage(usage);
      const classified = classifyTurnOutcome({
        ask: askOf(steps.at(-1)),
        finishReason,
        steps: steps.length,
        text,
        usage: turnUsage,
      });
      // A failed turn whose deadline ran out (an aggregate that resolved
      // after the abort, the chain's refused fallback) is the timeout.
      const outcome: AssistantTurnOutcome = classified.kind === "error" && timeoutPhase !== null
        ? { ...classified, code: "ASSISTANT_TURN_TIMEOUT" }
        : classified;
      const billing = assistantTurnBilling(steps, turnUsage);
      const settled = await stoppedOrError(billing ? { ...outcome, billing } : outcome);
      // PIN-126 (simple version): a plain final answer that claims a proposal
      // while this turn created none gets a notice. No retry, no extra model
      // call, no lookup of pending proposals from earlier turns; stop, error
      // and card turns never get it.
      if (settled.kind === "final" && settled.ask === null
        && proposalsCreated === 0 && claimsProposal(settled.text)) {
        return { ...settled, notice: ASSISTANT_PROPOSAL_CLAIM_NOTICE };
      }
      return settled;
    } catch {
      return stoppedOrError({ code: errorCodeFor(), kind: "error", steps: 0, usage: ZERO_USAGE });
    }
  })();
  const outcome = Promise.race([modelOutcome, stopped]).finally(() => {
    stopTimers();
    offProgress();
    offAttempt();
    ownBudget?.dispose();
    input.abortSignal?.removeEventListener("abort", onCallerAbort);
    input.abortSignal?.removeEventListener("abort", onStopped);
  });
  void outcome.then(resolveStreamOutcome);

  return { outcome, response };
}
