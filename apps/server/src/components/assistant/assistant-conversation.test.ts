// Review finding 1 and 2 (rev-f1): conversation switching must isolate the
// in-flight stream, and turn errors must keep their HTTP error code and the
// network distinction. The scenarios below reuse the reviewer's probe
// (rev-f1-20261016T233144.probe.sdk.ts): a real SDK Chat plus a real
// DefaultChatTransport, with a controllable SSE stream that keeps delivering
// events even after the switch.
import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  assistantErrorFromChatError,
  assistantErrorMessageKey,
  assistantMessageAsk,
  assistantMessageProposals,
  pollAssistantThread,
  type AssistantMessage,
  type AssistantPublicProposal,
  type AssistantThreadDetail,
} from "./assistant-client";
import {
  ASSISTANT_RUNNING_POLL_DEADLINE_MS,
  ASSISTANT_RUNNING_POLL_MS,
  ASSISTANT_RUNNING_POLL_REQUEST_TIMEOUT_MS,
  ASSISTANT_STOP_WAIT_MS,
  assistantSendBlocked,
  createAssistantConversation,
  openAssistantConversation,
  sendAssistantQuestion,
  startAssistantConversation,
  stopAssistantConversation,
  stopAssistantTurn,
  watchAssistantRunningTurn,
  type AssistantConversation,
  type AssistantTimerScheduler,
  type AssistantConversationHooks,
  type AssistantConversationStore,
} from "./assistant-conversation";
import { assistantInterruptedMessageId } from "./assistant-trace";

interface StreamedConversation {
  close: () => void;
  conversation: AssistantConversation;
  emit: (chunk: Record<string, unknown>) => void;
  send: Promise<void>;
}

/**
 * A conversation whose turn stream is a controllable SSE response, exactly
 * the shape the reviewer's probe used: the fetch never closes on its own, so
 * events emitted after the switch are "late" events.
 */
function startStreamingConversation(
  hooks: AssistantConversationHooks,
  generation: number,
): StreamedConversation {
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const conversation = createAssistantConversation({
    chatId: "assistant:new:0",
    fetch: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(streamController) {
            controller = streamController;
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
    generation,
    hooks,
    messages: [],
    threadId: null,
  });
  const send = conversation.chat.sendMessage({ text: "question A" });
  return {
    close: () => controller.close(),
    conversation,
    emit: (chunk) => {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
    },
    send,
  };
}

function textParts(conversation: AssistantConversation): string[] {
  return conversation.chat.messages.flatMap((message) =>
    message.parts
      .filter((part): part is { text: string; type: "text" } => part.type === "text")
      .map((part) => part.text),
  );
}

describe("switching conversations isolates the in-flight stream (real SDK Chat)", () => {
  test("a late delta of a switched-away stream never reaches the new conversation", async () => {
    const cell = { current: 0 };
    let activeThreadId: string | null = null;
    const hooks: AssistantConversationHooks = {
      generation: cell,
      onActiveThreadCreated: (id) => {
        activeThreadId = id;
      },
      onThreadEntry: () => undefined,
    };
    const a = startStreamingConversation(hooks, 0);
    const store: AssistantConversationStore = {
      current: a.conversation,
      hooks,
      newThreadCountRef: { current: 0 },
      requestedThreadRef: { current: null },
    };

    await Bun.sleep(20);
    a.emit({ messageId: "answerA", type: "start" });
    a.emit({ data: { id: "ath_A", title: "A" }, type: "data-thread" });
    a.emit({ id: "t", type: "text-start" });
    a.emit({ delta: "first A", id: "t", type: "text-delta" });
    await Bun.sleep(20);
    expect(activeThreadId).toBe("ath_A"); // while conversation A was active

    // The panel's "new conversation" switch: stop first, then the fresh chat.
    const next = await startAssistantConversation(store);
    activeThreadId = null; // the panel resets the active thread id

    // A's stream delivers a late delta after the switch.
    a.emit({ delta: " late A", id: "t", type: "text-delta" });
    a.emit({ id: "t", type: "text-end" });
    a.emit({ type: "finish" });
    a.close();
    await a.send;

    // The new conversation is still empty and its thread id is still null.
    expect(next.chatId).toBe("assistant:new:1");
    expect(next.threadId.current).toBeNull();
    expect(next.chat.messages).toEqual([]);
    expect(activeThreadId).toBeNull();
    // The old answer stays on the old conversation, without the late delta.
    const answerA = a.conversation.chat.messages.find((message) => message.id === "answerA");
    expect(
      answerA?.parts
        .filter((part): part is { text: string; type: "text" } => part.type === "text")
        .map((part) => part.text),
    ).toEqual(["first A"]);
  });

  test("a data-thread that arrives after the switch does not re-associate the active thread id", async () => {
    const cell = { current: 0 };
    let activeThreadId: string | null = null;
    const threadEntries: Array<{ id: string; title: string }> = [];
    const hooks: AssistantConversationHooks = {
      generation: cell,
      onActiveThreadCreated: (id) => {
        activeThreadId = id;
      },
      onThreadEntry: (entry) => {
        threadEntries.push({ id: entry.id, title: entry.title });
      },
    };
    // Conversation A is created with generation 0; the panel has since
    // switched (the active generation is now 1) while A's stream was still
    // delivering its first parts.
    const a = startStreamingConversation(hooks, 0);
    await Bun.sleep(20);
    cell.current = 1;
    a.emit({ messageId: "answerA", type: "start" });
    a.emit({ data: { id: "ath_A", title: "A" }, type: "data-thread" });
    a.emit({ id: "t", type: "text-start" });
    a.emit({ delta: "first A", id: "t", type: "text-delta" });
    a.emit({ id: "t", type: "text-end" });
    a.emit({ type: "finish" });
    a.close();
    await a.send;

    // The generation guard drops the stale data-thread for the panel, while
    // the conversation itself still knows its own thread id.
    expect(activeThreadId).toBeNull();
    expect(threadEntries).toEqual([]);
    expect(a.conversation.threadId.current).toBe("ath_A");
  });

  test("opening a stored conversation while A streams: a late delta of A never reaches B", async () => {
    const cell = { current: 0 };
    let activeThreadId: string | null = null;
    const hooks: AssistantConversationHooks = {
      generation: cell,
      onActiveThreadCreated: (id) => {
        activeThreadId = id;
      },
      onThreadEntry: () => undefined,
    };
    const a = startStreamingConversation(hooks, 0);
    const store: AssistantConversationStore = {
      current: a.conversation,
      hooks,
      newThreadCountRef: { current: 0 },
      requestedThreadRef: { current: null },
    };

    await Bun.sleep(20);
    a.emit({ messageId: "answerA", type: "start" });
    a.emit({ id: "t", type: "text-start" });
    a.emit({ delta: "first A", id: "t", type: "text-delta" });
    await Bun.sleep(20);

    const detailB: AssistantThreadDetail = {
      messages: [
        {
          ask: null,
          createdAt: "2026-10-01T00:00:00.000Z",
          errorCode: null,
          id: "amg_1",
          role: "user",
          status: "final",
          text: "hello B",
          threadId: "ath_B",
        },
        {
          ask: null,
          createdAt: "2026-10-01T00:00:01.000Z",
          errorCode: null,
          id: "amg_2",
          role: "assistant",
          status: "final",
          text: "hi there",
          threadId: "ath_B",
        },
      ],
      proposals: [],
      thread: {
        createdAt: "2026-10-01T00:00:00.000Z",
        id: "ath_B",
        title: "B",
        updatedAt: "2026-10-01T00:00:01.000Z",
      },
    };
    const result = await openAssistantConversation(store, "ath_B", async () => detailB);
    expect(result.kind).toBe("switched");
    const b = result.conversation;
    activeThreadId = "ath_B"; // the panel

    // A's stream delivers a late delta after the switch.
    a.emit({ delta: " late A", id: "t", type: "text-delta" });
    a.emit({ id: "t", type: "text-end" });
    a.emit({ type: "finish" });
    a.close();
    await a.send;

    // B keeps exactly its stored messages: nothing of A was attached.
    expect(b.chatId).toBe("assistant:ath_B");
    expect(b.threadId.current).toBe("ath_B");
    expect(cell.current).toBe(1);
    expect(textParts(b)).toEqual(["hello B", "hi there"]);
    expect(activeThreadId).toBe("ath_B");
  });

  test("out-of-order thread answers: a late response for an earlier open is discarded", async () => {
    const cell = { current: 0 };
    const hooks: AssistantConversationHooks = {
      generation: cell,
      onActiveThreadCreated: () => undefined,
      onThreadEntry: () => undefined,
    };
    const a = startStreamingConversation(hooks, 0);
    const store: AssistantConversationStore = {
      current: a.conversation,
      hooks,
      newThreadCountRef: { current: 0 },
      requestedThreadRef: { current: null },
    };

    const detailC: AssistantThreadDetail = {
      messages: [
        {
          ask: null,
          createdAt: "2026-10-02T00:00:00.000Z",
          errorCode: null,
          id: "amg_9",
          role: "user",
          status: "final",
          text: "hi C",
          threadId: "ath_C",
        },
      ],
      proposals: [],
      thread: {
        createdAt: "2026-10-02T00:00:00.000Z",
        id: "ath_C",
        title: "C",
        updatedAt: "2026-10-02T00:00:00.000Z",
      },
    };
    let resolveB: () => void = () => undefined;
    const gateB = new Promise<void>((resolve) => {
      resolveB = resolve;
    });
    const fetchThread = (id: string): Promise<AssistantThreadDetail | null> =>
      id === "ath_B"
        ? gateB.then(() => ({ ...detailC, thread: { ...detailC.thread, id: "ath_B", title: "B" } }))
        : Promise.resolve(detailC);

    // Open B, then C before B's answer arrives.
    const openB = openAssistantConversation(store, "ath_B", fetchThread);
    const openC = openAssistantConversation(store, "ath_C", fetchThread);
    await Bun.sleep(10);
    resolveB();
    const [resultB, resultC] = await Promise.all([openB, openC]);

    expect(resultB.kind).toBe("superseded");
    expect(resultC.kind).toBe("switched");
    expect(resultC.conversation.chatId).toBe("assistant:ath_C");
    expect(resultC.conversation.threadId.current).toBe("ath_C");
    expect(textParts(resultC.conversation)).toEqual(["hi C"]);
    // Only the winning open bumped the generation.
    expect(cell.current).toBe(1);
  });
});

describe("turn errors through the real DefaultChatTransport", () => {
  async function captureTurnError(
    fetchImpl: typeof globalThis.fetch,
  ): Promise<Error> {
    const cell = { current: 0 };
    const errors: Error[] = [];
    const conversation = createAssistantConversation({
      chatId: "assistant:new:0",
      fetch: fetchImpl,
      generation: 0,
      hooks: {
        generation: cell,
        onTurnError: (error) => {
          errors.push(error);
        },
      },
      messages: [],
      threadId: null,
    });
    // The transport delivers the JSON error body as the error message
    // (APICallError); the SDK surfaces it through onError without rejecting
    // sendMessage.
    await conversation.chat.sendMessage({ text: "q" });
    expect(errors).toHaveLength(1);
    return errors[0];
  }

  test("429 with code assistant_rate_limited maps to assistant.errorRateLimited", async () => {
    const error = await captureTurnError(async () => new Response(JSON.stringify({
      code: "assistant_rate_limited",
      error: "Too many requests",
    }), { status: 429 }));
    expect(assistantErrorFromChatError(error)).toBe("assistant_rate_limited");
    expect(assistantErrorMessageKey(assistantErrorFromChatError(error))).toBe("assistant.errorRateLimited");
  });

  test("409 with code turn_in_progress maps to its own assistant.errorTurnInProgress (#159)", async () => {
    // ARRANGE
    const fetchBusy = async () => new Response(JSON.stringify({
      code: "turn_in_progress",
      error: "A turn is already in progress for this thread",
    }), { status: 409 });

    // ACT
    const error = await captureTurnError(fetchBusy);

    // ASSERT
    expect(assistantErrorFromChatError(error)).toBe("turn_in_progress");
    expect(assistantErrorMessageKey(assistantErrorFromChatError(error))).toBe("assistant.errorTurnInProgress");
  });

  test("403 with code assistant_requires_pro maps to assistant.requiresPro", async () => {
    const error = await captureTurnError(async () => new Response(JSON.stringify({
      code: "assistant_requires_pro",
      error: "Pro required",
    }), { status: 403 }));
    expect(assistantErrorFromChatError(error)).toBe("assistant_requires_pro");
    expect(assistantErrorMessageKey(assistantErrorFromChatError(error))).toBe("assistant.requiresPro");
  });

  test("a rejected fetch maps to assistant.errorNetwork", async () => {
    const error = await captureTurnError(async () => {
      throw new TypeError("fetch failed");
    });
    expect(assistantErrorFromChatError(error)).toBe("network");
    expect(assistantErrorMessageKey(assistantErrorFromChatError(error))).toBe("assistant.errorNetwork");
  });

  test("a non-JSON error body falls back to assistant.errorFailed", async () => {
    const error = await captureTurnError(async () => new Response("internal error", { status: 500 }));
    expect(assistantErrorFromChatError(error)).toBe("unknown");
    expect(assistantErrorMessageKey(assistantErrorFromChatError(error))).toBe("assistant.errorFailed");
  });
});

describe("assistantErrorFromChatError", () => {
  test("extracts the string code of a JSON error body", () => {
    expect(
      assistantErrorFromChatError(new Error('{"error":"Too many requests","code":"assistant_rate_limited"}')),
    ).toBe("assistant_rate_limited");
  });

  test("classifies fetch rejections as network, in the forms the transport really uses", () => {
    // Node/Chromium, Firefox and Safari rejections.
    expect(assistantErrorFromChatError(new TypeError("fetch failed"))).toBe("network");
    expect(
      assistantErrorFromChatError(new TypeError("NetworkError when attempting to fetch resource.")),
    ).toBe("network");
    expect(assistantErrorFromChatError(new TypeError("load failed"))).toBe("network");
    expect(assistantErrorFromChatError(new Error("Failed to fetch"))).toBe("network");
  });

  test("anything else is unknown (never the raw error text)", () => {
    expect(assistantErrorFromChatError(new Error("internal error"))).toBe("unknown");
    expect(assistantErrorFromChatError(new Error('{"code":429}'))).toBe("unknown");
    expect(assistantErrorFromChatError(new Error('"just a string"'))).toBe("unknown");
  });
});

describe("in-stream error codes (real Chat + DefaultChatTransport)", () => {
  // The reviewer's probe (s4-stream-error.probe.ts) scenario: an SSE stream
  // `start` + `error` part. The SDK delivers the part to onError as
  // `new Error(errorText)`, so the code arrives as the whole message.
  const cases: Array<[code: string, key: string]> = [
    ["ASSISTANT_TURN_TIMEOUT", "assistant.errorTimeout"],
    ["ASSISTANT_TURN_INCOMPLETE", "assistant.errorIncomplete"],
    ["ASSISTANT_STREAM_FAILED", "assistant.errorFailed"],
  ];

  for (const [code, key] of cases) {
    test(`a stream error part ${code} maps to ${key}`, async () => {
      const cell = { current: 0 };
      const errors: Error[] = [];
      const encoder = new TextEncoder();
      const conversation = createAssistantConversation({
        chatId: "assistant:new:0",
        fetch: async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                for (const chunk of [{ type: "start" }, { errorText: code, type: "error" }]) {
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
                }
                controller.close();
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
        generation: 0,
        hooks: {
          generation: cell,
          onTurnError: (error) => {
            errors.push(error);
          },
        },
        messages: [],
        threadId: null,
      });
      await conversation.chat.sendMessage({ text: "q" });
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toBe(code);
      expect(assistantErrorFromChatError(errors[0])).toBe(code);
      expect(assistantErrorMessageKey(assistantErrorFromChatError(errors[0]))).toBe(key);
    });
  }
});

describe("stopping the current conversation's stream on unmount", () => {
  test("stopAssistantConversation stops a real Chat that is streaming", async () => {
    const cell = { current: 0 };
    const hooks: AssistantConversationHooks = {
      generation: cell,
      onActiveThreadCreated: () => undefined,
      onThreadEntry: () => undefined,
    };
    const a = startStreamingConversation(hooks, 0);
    await Bun.sleep(20);
    a.emit({ messageId: "answerA", type: "start" });
    a.emit({ id: "t", type: "text-start" });
    a.emit({ delta: "first", id: "t", type: "text-delta" });
    await Bun.sleep(20);
    expect(a.conversation.chat.status).toBe("streaming");
    // The panel's unmount cleanup.
    stopAssistantConversation(a.conversation);
    a.close();
    await a.send;
    expect(a.conversation.chat.status).toBe("ready");
  });
});

describe("an aborted turn reaches onTurnAborted (the interrupted mark)", () => {
  test("Stop mid-answer passes the messages as the turn left them; the answer with text carries the mark", async () => {
    const aborted: string[][] = [];
    const hooks: AssistantConversationHooks = {
      generation: { current: 0 },
      onTurnAborted: (messages) => aborted.push(messages.map((message) => message.id)),
    };
    const a = startStreamingConversation(hooks, 0);
    await Bun.sleep(20);
    a.emit({ messageId: "answerA", type: "start" });
    a.emit({ id: "t", type: "text-start" });
    a.emit({ delta: "partial", id: "t", type: "text-delta" });
    await Bun.sleep(20);
    await a.conversation.chat.stop();
    a.close();
    await a.send;
    expect(aborted).toHaveLength(1);
    expect(aborted[0]?.at(-1)).toBe("answerA");
    expect(assistantInterruptedMessageId(a.conversation.chat.messages)).toBe("answerA");
  });

  test("control: a turn that finishes normally is not aborted", async () => {
    let aborted = 0;
    const a = startStreamingConversation({ generation: { current: 0 }, onTurnAborted: () => { aborted += 1; } }, 0);
    await Bun.sleep(20);
    a.emit({ messageId: "answerA", type: "start" });
    a.emit({ id: "t", type: "text-start" });
    a.emit({ delta: "done", id: "t", type: "text-delta" });
    a.emit({ id: "t", type: "text-end" });
    a.emit({ type: "finish" });
    a.close();
    await a.send;
    expect(a.conversation.chat.status).toBe("ready");
    expect(aborted).toBe(0);
  });

  test("the stop of a conversation already switched away from never marks the current one", async () => {
    let aborted = 0;
    const cell = { current: 0 };
    const a = startStreamingConversation({ generation: cell, onTurnAborted: () => { aborted += 1; } }, 0);
    await Bun.sleep(20);
    a.emit({ messageId: "answerA", type: "start" });
    await Bun.sleep(20);
    cell.current = 1;
    await a.conversation.chat.stop();
    a.close();
    await a.send;
    expect(aborted).toBe(0);
  });
});

describe("proposal and ask parts through the real Chat + DefaultChatTransport", () => {
  const streamedProposal: AssistantPublicProposal = {
    createdAt: "2026-10-01T00:00:00.000Z",
    display: { action: "move_sessions", params: { collection: "Design", count: 3 } },
    errorCode: null,
    executedAt: null,
    expiresAt: "2026-10-01T00:10:00.000Z",
    id: "apr_STREAMEDPROPOSALXXXXXXX",
    messageId: "answerP",
    risk: "reversible",
    status: "proposed",
    threadId: "ath_P",
    tool: "pinar.move_sessions",
    undoExpiresAt: null,
  };

  function conversationStreaming(chunks: Array<Record<string, unknown>>): AssistantConversation {
    const encoder = new TextEncoder();
    return createAssistantConversation({
      chatId: "assistant:new:0",
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const chunk of chunks) {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
              }
              controller.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
      generation: 0,
      hooks: { generation: { current: 0 }, onActiveThreadCreated: () => undefined, onThreadEntry: () => undefined },
      messages: [],
      threadId: null,
    });
  }

  test("a data-proposal part stays on the assistant message of the turn", async () => {
    const conversation = conversationStreaming([
      { messageId: "answerP", type: "start" },
      { data: { id: "ath_P", title: "Move" }, type: "data-thread" },
      { id: "t", type: "text-start" },
      { delta: "I proposed moving 3 sessions.", id: "t", type: "text-delta" },
      { id: "t", type: "text-end" },
      { data: streamedProposal, type: "data-proposal" },
      { type: "finish" },
    ]);
    await conversation.chat.sendMessage({ text: "move them to Design" });
    const answer = conversation.chat.messages.at(-1);
    expect(answer?.role).toBe("assistant");
    expect(answer?.id).toBe("answerP");
    expect(answer?.parts.filter((part) => part.type === "data-proposal")).toEqual([
      { data: streamedProposal, type: "data-proposal" },
    ]);
    expect(answer === undefined ? [] : assistantMessageProposals(answer)).toEqual([streamedProposal]);
    expect(conversation.threadId.current).toBe("ath_P");
  });

  test("a data-ask part leaves the question and its options on the assistant message", async () => {
    const ask = {
      questions: [{
        multiSelect: false,
        options: [{ label: "Design" }, { label: "Inbox" }, { label: "Archive" }],
        question: "Which collection?",
      }],
    };
    const conversation = conversationStreaming([
      { messageId: "answerQ", type: "start" },
      { data: ask, type: "data-ask" },
      { type: "finish" },
    ]);
    await conversation.chat.sendMessage({ text: "move it" });
    const answer = conversation.chat.messages.at(-1);
    expect(answer?.role).toBe("assistant");
    expect(answer === undefined ? null : assistantMessageAsk(answer)).toEqual(ask);
  });

  test("opening a stored conversation seeds the proposals and the ask under their messages", async () => {
    const hooks: AssistantConversationHooks = {
      generation: { current: 0 },
      onActiveThreadCreated: () => undefined,
      onThreadEntry: () => undefined,
    };
    const ask = {
      questions: [{
        multiSelect: false,
        options: [{ label: "Design" }, { label: "Inbox" }],
        question: "Which collection?",
      }],
    };
    const stored = { ...streamedProposal, messageId: "amg_2", status: "executed" as const };
    const store: AssistantConversationStore = {
      current: createAssistantConversation({ chatId: "assistant:new:0", generation: 0, hooks, messages: [], threadId: null }),
      hooks,
      newThreadCountRef: { current: 0 },
      requestedThreadRef: { current: null },
    };
    const detail: AssistantThreadDetail = {
      messages: [
        { ask: null, createdAt: "2026-10-01T00:00:00.000Z", errorCode: null, id: "amg_1", role: "user", status: "final", text: "move them", threadId: "ath_P" },
        { ask: null, createdAt: "2026-10-01T00:00:01.000Z", errorCode: null, id: "amg_2", role: "assistant", status: "final", text: "Proposed.", threadId: "ath_P" },
        { ask, createdAt: "2026-10-01T00:00:02.000Z", errorCode: null, id: "amg_3", role: "assistant", status: "final", text: "Which collection?", threadId: "ath_P" },
      ],
      proposals: [stored],
      thread: { createdAt: "2026-10-01T00:00:00.000Z", id: "ath_P", title: "Move", updatedAt: "2026-10-01T00:00:02.000Z" },
    };
    const result = await openAssistantConversation(store, "ath_P", async () => detail);
    expect(result.kind).toBe("switched");
    if (result.kind !== "switched") return;
    const [user, proposed, asked] = result.conversation.chat.messages;
    expect(assistantMessageProposals(user)).toEqual([]);
    expect(assistantMessageProposals(proposed)).toEqual([stored]);
    expect(assistantMessageAsk(proposed)).toBeNull();
    expect(assistantMessageAsk(asked)).toEqual(ask);
    expect(assistantMessageProposals(asked)).toEqual([]);
  });
});


// ---------- Stop (#159) and the running-turn polling (#160) ----------

interface ManualTimer {
  callback: () => void;
  delay: number;
  id: number;
}

/** A scheduler whose timers only run when the test fires them. */
function manualScheduler() {
  let next = 0;
  const timers = new Map<number, ManualTimer>();
  const scheduler: AssistantTimerScheduler<number> = {
    clearTimeout: (id) => {
      timers.delete(id);
    },
    setTimeout: (callback, delay) => {
      next += 1;
      timers.set(next, { callback, delay, id: next });
      return next;
    },
  };
  return {
    /** Fires the oldest pending timer, or the oldest with `delay`. */
    fire(delay?: number) {
      const timer = [...timers.values()].find((item) => delay === undefined || item.delay === delay);
      if (timer === undefined) throw new Error(`no timer pending${delay === undefined ? "" : ` for ${delay} ms`}`);
      timers.delete(timer.id);
      timer.callback();
    },
    pending: () => [...timers.values()].map((timer) => timer.delay).sort((left, right) => left - right),
    scheduler,
  };
}

async function flushMicrotasks() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

function idleConversation(threadId: string | null, turnId: string | null, events: string[]): AssistantConversation {
  const conversation = createAssistantConversation({
    chatId: "assistant:stop",
    generation: 0,
    hooks: { generation: { current: 0 } },
    messages: [],
    threadId,
    turnId,
  });
  conversation.chat.stop = async () => {
    events.push("chat.stop");
  };
  return conversation;
}

describe("Stop asks the server to stop the turn first (#159)", () => {
  test("sends the turn id, waits for the answer, then stops the stream", async () => {
    // ARRANGE
    const events: string[] = [];
    const clock = manualScheduler();
    const conversation = idleConversation("ath_1", "amg_1", events);
    const requestStop = async (threadId: string, turnId: string) => {
      events.push(`stop ${threadId} ${turnId}`);
      return true;
    };

    // ACT
    const stopped = await stopAssistantTurn(conversation, { requestStop, scheduler: clock.scheduler });

    // ASSERT
    expect(stopped).toBe(true);
    expect(events).toEqual(["stop ath_1 amg_1", "chat.stop"]);
    expect(clock.pending()).toEqual([]);
  });

  test("without an answer the stream stops at the 3 s cap, not before", async () => {
    // ARRANGE
    const events: string[] = [];
    const clock = manualScheduler();
    const conversation = idleConversation("ath_1", "amg_1", events);
    const requestStop = () => new Promise<boolean | null>(() => undefined);

    // ACT
    const stopping = stopAssistantTurn(conversation, { requestStop, scheduler: clock.scheduler });
    await flushMicrotasks();
    const beforeCap = [...events];
    const cap = clock.pending();
    clock.fire();
    const stopped = await stopping;

    // ASSERT
    expect(cap).toEqual([ASSISTANT_STOP_WAIT_MS]);
    expect(ASSISTANT_STOP_WAIT_MS).toBe(3_000);
    expect(beforeCap).toEqual([]);
    expect(stopped).toBeNull();
    expect(events).toEqual(["chat.stop"]);
  });

  test("a failed stop request still stops the stream", async () => {
    // ARRANGE
    const events: string[] = [];
    const clock = manualScheduler();
    const conversation = idleConversation("ath_1", "amg_1", events);

    // ACT
    const stopped = await stopAssistantTurn(conversation, {
      requestStop: () => Promise.reject(new TypeError("fetch failed")),
      scheduler: clock.scheduler,
    });

    // ASSERT
    expect(stopped).toBeNull();
    expect(events).toEqual(["chat.stop"]);
  });

  test("before the turn id arrives no request is sent and the stream stops at once", async () => {
    // ARRANGE
    const events: string[] = [];
    const clock = manualScheduler();
    const conversation = idleConversation("ath_1", null, events);
    const requestStop = async () => {
      events.push("stop");
      return true;
    };

    // ACT
    const stopped = await stopAssistantTurn(conversation, { requestStop, scheduler: clock.scheduler });

    // ASSERT
    expect(stopped).toBeNull();
    expect(events).toEqual(["chat.stop"]);
  });

  test("the stream turn id comes from data-thread; a new question clears it but keeps the latest known turn", async () => {
    // ARRANGE
    const encoder = new TextEncoder();
    const turnIdsAtRequest: Array<[string | null, string | null]> = [];
    const parts = [
      { messageId: "answer", type: "start" },
      { data: { id: "ath_1", title: "T", turnId: "amg_new" }, type: "data-thread" },
      { type: "finish" },
    ];
    const sse = parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join("");
    const conversation: AssistantConversation = createAssistantConversation({
      chatId: "assistant:ath_1",
      fetch: async () => {
        turnIdsAtRequest.push([conversation.streamTurnId.current, conversation.turnId.current]);
        return new Response(encoder.encode(sse), { headers: { "content-type": "text/event-stream" } });
      },
      generation: 0,
      hooks: { generation: { current: 0 } },
      messages: [],
      threadId: "ath_1",
      turnId: "amg_old",
    });

    // ACT
    await conversation.chat.sendMessage({ text: "q" });

    // ASSERT
    expect(turnIdsAtRequest).toEqual([[null, "amg_old"]]);
    expect(conversation.streamTurnId.current).toBe("amg_new");
    expect(conversation.turnId.current).toBe("amg_new");
  });
});

function storedMessage(overrides: Partial<AssistantMessage> & Pick<AssistantMessage, "id" | "role" | "status">): AssistantMessage {
  return { ask: null, createdAt: "2026-10-01T00:00:00.000Z", errorCode: null, text: "", threadId: "ath_1", ...overrides };
}

function threadDetail(messages: AssistantMessage[]): AssistantThreadDetail {
  return {
    messages,
    proposals: [],
    thread: { createdAt: "2026-10-01T00:00:00.000Z", id: "ath_1", title: "T", updatedAt: "2026-10-01T00:00:00.000Z" },
  };
}

const QUESTION = storedMessage({ id: "amg_q", role: "user", status: "final", text: "Still there?" });
const RUNNING = storedMessage({ id: "amg_turn", role: "assistant", status: "running" });
const ANSWERED = storedMessage({ id: "amg_turn", role: "assistant", status: "final", text: "Here." });

describe("a reopened thread whose turn is still answering is polled (#160)", () => {
  test("opening it reports the running turn, which Stop then addresses", async () => {
    // ARRANGE
    const hooks: AssistantConversationHooks = { generation: { current: 0 } };
    const store: AssistantConversationStore = {
      current: idleConversation(null, null, []),
      hooks,
      newThreadCountRef: { current: 0 },
      requestedThreadRef: { current: null },
    };

    // ACT
    const result = await openAssistantConversation(store, "ath_1", async () => threadDetail([QUESTION, RUNNING]));

    // ASSERT
    expect(result.kind).toBe("switched");
    if (result.kind !== "switched") return;
    expect(result.runningTurnId).toBe("amg_turn");
    expect(result.conversation.turnId.current).toBe("amg_turn");
    expect(result.conversation.chat.messages.map((message) => message.id)).toEqual(["amg_q"]);
  });

  test("polls every 2 s until the answer is stored, then reports the thread", async () => {
    // ARRANGE
    const clock = manualScheduler();
    const answers = [threadDetail([QUESTION, RUNNING]), threadDetail([QUESTION, ANSWERED])];
    const fetched: string[] = [];
    const settled: (AssistantThreadDetail | null)[] = [];

    // ACT
    watchAssistantRunningTurn({
      fetchThread: async (id) => {
        fetched.push(id);
        return answers.shift() ?? null;
      },
      onSettled: (detail) => settled.push(detail),
      scheduler: clock.scheduler,
      threadId: "ath_1",
    });
    const firstWait = clock.pending();
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();
    const secondWait = clock.pending();
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();

    // ASSERT
    expect(firstWait).toEqual([ASSISTANT_RUNNING_POLL_MS, ASSISTANT_RUNNING_POLL_DEADLINE_MS]);
    expect(ASSISTANT_RUNNING_POLL_MS).toBe(2_000);
    expect(secondWait).toEqual([ASSISTANT_RUNNING_POLL_MS, ASSISTANT_RUNNING_POLL_DEADLINE_MS]);
    expect(fetched).toEqual(["ath_1", "ath_1"]);
    expect(settled).toHaveLength(1);
    expect(settled[0]?.messages.at(-1)?.status).toBe("final");
    expect(clock.pending()).toEqual([]);
  });

  test("the cancel (unmount, panel closed, switch) aborts the request in flight: nothing is reported after it", async () => {
    // ARRANGE
    const clock = manualScheduler();
    let fetches = 0;
    let signal: AbortSignal | null = null;
    let release!: (detail: AssistantThreadDetail) => void;
    const settled: (AssistantThreadDetail | null)[] = [];
    const cancel = watchAssistantRunningTurn({
      fetchThread: (_id, requestSignal) => {
        fetches += 1;
        signal = requestSignal;
        return new Promise((resolve) => {
          release = resolve;
        });
      },
      onSettled: (detail) => settled.push(detail),
      scheduler: clock.scheduler,
      threadId: "ath_1",
    });
    clock.fire(ASSISTANT_RUNNING_POLL_MS);

    // ACT: cancelled while a request is in flight
    cancel();
    release(threadDetail([QUESTION, ANSWERED]));
    await flushMicrotasks();

    // ASSERT
    expect(fetches).toBe(1);
    expect(signal?.aborted).toBe(true);
    expect(settled).toEqual([]);
    expect(clock.pending()).toEqual([]);
  });

  test("a cancel before the first tick clears its timers", () => {
    // ARRANGE
    const clock = manualScheduler();
    const cancel = watchAssistantRunningTurn({
      fetchThread: async () => threadDetail([QUESTION, RUNNING]),
      onSettled: () => undefined,
      scheduler: clock.scheduler,
      threadId: "ath_1",
    });

    // ACT
    cancel();

    // ASSERT
    expect(clock.pending()).toEqual([]);
  });

  test("it is bounded: after maxAttempts still running (failed requests included) it gives up with null", async () => {
    // ARRANGE
    const clock = manualScheduler();
    let calls = 0;
    const settled: (AssistantThreadDetail | null)[] = [];
    watchAssistantRunningTurn({
      fetchThread: async () => {
        calls += 1;
        if (calls === 2) throw new TypeError("fetch failed");
        return threadDetail([QUESTION, RUNNING]);
      },
      maxAttempts: 3,
      onSettled: (detail) => settled.push(detail),
      scheduler: clock.scheduler,
      threadId: "ath_1",
    });

    // ACT
    for (let attempt = 0; attempt < 3; attempt += 1) {
      clock.fire(ASSISTANT_RUNNING_POLL_MS);
      await flushMicrotasks();
    }

    // ASSERT
    expect(calls).toBe(3);
    expect(settled).toEqual([null]);
    expect(clock.pending()).toEqual([]);
  });
});

describe("a running-turn GET that never answers (#160 review)", () => {
  // A request that never resolves nor rejects, even when aborted.
  function hangingFetch(signals: AbortSignal[]) {
    return (_id: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<AssistantThreadDetail | null>(() => undefined);
    };
  }

  test("the overall deadline ends the still-answering state and aborts the request", async () => {
    // ARRANGE
    const clock = manualScheduler();
    const signals: AbortSignal[] = [];
    const settled: (AssistantThreadDetail | null)[] = [];
    watchAssistantRunningTurn({
      fetchThread: hangingFetch(signals),
      onSettled: (detail) => settled.push(detail),
      requestTimeoutMs: ASSISTANT_RUNNING_POLL_DEADLINE_MS * 2,
      scheduler: clock.scheduler,
      threadId: "ath_1",
    });
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();

    // ACT
    clock.fire(ASSISTANT_RUNNING_POLL_DEADLINE_MS);
    await flushMicrotasks();

    // ASSERT
    expect(ASSISTANT_RUNNING_POLL_DEADLINE_MS).toBe(300_000);
    expect(settled).toEqual([null]);
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(clock.pending()).toEqual([]);
  });

  test("the unmount aborts the hanging request and reports nothing", async () => {
    // ARRANGE
    const clock = manualScheduler();
    const signals: AbortSignal[] = [];
    const settled: (AssistantThreadDetail | null)[] = [];
    const cancel = watchAssistantRunningTurn({
      fetchThread: hangingFetch(signals),
      onSettled: (detail) => settled.push(detail),
      scheduler: clock.scheduler,
      threadId: "ath_1",
    });
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();

    // ACT
    cancel();
    await flushMicrotasks();

    // ASSERT
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(settled).toEqual([]);
    expect(clock.pending()).toEqual([]);
  });

  test("with maxAttempts 1 the request timeout still ends it", async () => {
    // ARRANGE
    const clock = manualScheduler();
    const signals: AbortSignal[] = [];
    const settled: (AssistantThreadDetail | null)[] = [];
    watchAssistantRunningTurn({
      fetchThread: hangingFetch(signals),
      maxAttempts: 1,
      onSettled: (detail) => settled.push(detail),
      scheduler: clock.scheduler,
      threadId: "ath_1",
    });
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();

    // ACT
    clock.fire(ASSISTANT_RUNNING_POLL_REQUEST_TIMEOUT_MS);
    await flushMicrotasks();

    // ASSERT
    expect(settled).toEqual([null]);
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(clock.pending()).toEqual([]);
  });
});

describe("a late Stop never aborts the next turn (#159 review, real SDK Chat)", () => {
  // Yields to the event loop until the condition holds (no fixed delay).
  async function until(condition: () => boolean) {
    for (let round = 0; round < 200 && !condition(); round += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(condition()).toBe(true);
  }

  test("Stop of turn 1 pending, turn 1 ends, turn 2 starts, the old answer arrives: turn 2 keeps streaming", async () => {
    // ARRANGE
    const encoder = new TextEncoder();
    const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
    const aborted: number[] = [];
    const sse = (part: Record<string, unknown>) => encoder.encode(`data: ${JSON.stringify(part)}\n\n`);
    const conversation = createAssistantConversation({
      chatId: "assistant:ath_1",
      fetch: async (_input, init) => {
        const turn = streams.length + 1;
        init?.signal?.addEventListener("abort", () => aborted.push(turn));
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            streams.push(controller);
            controller.enqueue(sse({ messageId: `answer${turn}`, type: "start" }));
            controller.enqueue(sse({ data: { id: "ath_1", title: "T", turnId: `amg_turn${turn}` }, type: "data-thread" }));
          },
        }), { headers: { "content-type": "text/event-stream" } });
      },
      generation: 0,
      hooks: { generation: { current: 0 } },
      messages: [],
      threadId: "ath_1",
    });
    const first = conversation.chat.sendMessage({ text: "Q1" });
    await until(() => conversation.turnId.current === "amg_turn1");
    let answerOldStop!: (stopped: boolean) => void;
    const stopping = stopAssistantTurn(conversation, {
      requestStop: () => new Promise<boolean>((resolve) => {
        answerOldStop = resolve;
      }),
      scheduler: manualScheduler().scheduler,
    });
    streams[0].enqueue(sse({ type: "finish" }));
    streams[0].close();
    await first;
    const second = conversation.chat.sendMessage({ text: "Q2" });
    await until(() => conversation.turnId.current === "amg_turn2");

    // ACT
    answerOldStop(false);
    const stopped = await stopping;

    // ASSERT
    expect(stopped).toBe(false);
    expect(aborted).toEqual([]);
    expect(conversation.chat.status).toBe("streaming");
    streams[1].enqueue(sse({ type: "finish" }));
    streams[1].close();
    await second;
  });

  test("control: an answer for the turn still streaming stops it", async () => {
    // ARRANGE
    const encoder = new TextEncoder();
    const aborted: number[] = [];
    const sse = (part: Record<string, unknown>) => encoder.encode(`data: ${JSON.stringify(part)}\n\n`);
    const conversation = createAssistantConversation({
      chatId: "assistant:ath_1",
      fetch: async (_input, init) => {
        init?.signal?.addEventListener("abort", () => aborted.push(1));
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(sse({ messageId: "answer1", type: "start" }));
            controller.enqueue(sse({ data: { id: "ath_1", title: "T", turnId: "amg_turn1" }, type: "data-thread" }));
          },
        }), { headers: { "content-type": "text/event-stream" } });
      },
      generation: 0,
      hooks: { generation: { current: 0 } },
      messages: [],
      threadId: "ath_1",
    });
    const first = conversation.chat.sendMessage({ text: "Q1" });
    await until(() => conversation.turnId.current === "amg_turn1");

    // ACT
    const stopped = await stopAssistantTurn(conversation, { requestStop: async () => true, scheduler: manualScheduler().scheduler });
    await first;

    // ASSERT
    expect(stopped).toBe(true);
    expect(aborted).toEqual([1]);
  });
});

describe("the polling over the real client fetch (#160 review r2)", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  // The transport answers each GET with the next response of the list.
  function scriptedTransport(responses: Array<() => Response>) {
    const requests: string[] = [];
    const transport = async (input: string | URL | Request) => {
      requests.push(String(input));
      const next = responses.shift();
      if (next === undefined) throw new Error("no response scripted");
      return next();
    };
    return { requests, transport };
  }

  const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status });

  test("running → 503 → final: the 503 is retried and the answer is reported", async () => {
    // ARRANGE
    const clock = manualScheduler();
    const settled: (AssistantThreadDetail | null)[] = [];
    const { requests, transport } = scriptedTransport([
      json(threadDetail([QUESTION, RUNNING])),
      json({ code: "assistant_unavailable", error: "The assistant is unavailable" }, 503),
      json(threadDetail([QUESTION, ANSWERED])),
    ]);
    globalThis.fetch = mock(transport);
    watchAssistantRunningTurn({ onSettled: (detail) => settled.push(detail), scheduler: clock.scheduler, threadId: "ath_1" });

    // ACT
    for (let attempt = 0; attempt < 3; attempt += 1) {
      clock.fire(ASSISTANT_RUNNING_POLL_MS);
      await flushMicrotasks();
    }

    // ASSERT
    expect(requests).toEqual(["/api/assistant/threads/ath_1", "/api/assistant/threads/ath_1", "/api/assistant/threads/ath_1"]);
    expect(settled).toHaveLength(1);
    expect(settled[0]?.messages.at(-1)?.status).toBe("final");
  });

  test("a 404 is definitive: the thread is gone and the polling ends with null", async () => {
    // ARRANGE
    const clock = manualScheduler();
    const settled: (AssistantThreadDetail | null)[] = [];
    const { transport } = scriptedTransport([json({ code: "thread_not_found", error: "Thread not found" }, 404)]);
    globalThis.fetch = mock(transport);
    watchAssistantRunningTurn({ onSettled: (detail) => settled.push(detail), scheduler: clock.scheduler, threadId: "ath_1" });

    // ACT
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();

    // ASSERT
    expect(settled).toEqual([null]);
    expect(clock.pending()).toEqual([]);
  });

  test("pollAssistantThread rejects on 5xx, 429 and an invalid body, and resolves null on 404 and 401", async () => {
    // ARRANGE
    const { transport } = scriptedTransport([
      json({}, 502),
      json({}, 429),
      json({ messages: "invalid" }),
      json({ code: "thread_not_found" }, 404),
      json({ code: "unauthorized" }, 401),
    ]);
    globalThis.fetch = mock(transport);
    const signal = new AbortController().signal;

    // ACT
    const outcomes: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      outcomes.push(await pollAssistantThread("ath_1", signal).then((detail) => String(detail), () => "retry"));
    }

    // ASSERT
    expect(outcomes).toEqual(["retry", "retry", "retry", "null", "null"]);
  });
});

describe("Stop follows the running turn the polling sees (#159 review r2)", () => {
  const RUNNING_B = storedMessage({ createdAt: "2026-10-01T00:05:00.000Z", id: "amg_turn_b", role: "assistant", status: "running" });
  const STOPPED_A = storedMessage({ id: "amg_turn", role: "assistant", status: "stopped", text: "" });

  test("running A → running B (another tab): Stop posts B; a Stop in flight keeps A", async () => {
    // ARRANGE
    const clock = manualScheduler();
    const conversation = idleConversation("ath_1", "amg_turn", []);
    const answers = [threadDetail([QUESTION, RUNNING]), threadDetail([QUESTION, STOPPED_A, QUESTION, RUNNING_B])];
    const posted: string[] = [];
    let answerFirstStop!: (stopped: boolean) => void;
    const firstStop = stopAssistantTurn(conversation, {
      requestStop: (_threadId, turnId) => {
        posted.push(turnId);
        return new Promise<boolean>((resolve) => {
          answerFirstStop = resolve;
        });
      },
      scheduler: manualScheduler().scheduler,
    });
    watchAssistantRunningTurn({
      fetchThread: async () => answers.shift() ?? null,
      onSettled: () => undefined,
      scheduler: clock.scheduler,
      threadId: "ath_1",
      turnId: conversation.turnId,
    });

    // ACT
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();
    const afterA = conversation.turnId.current;
    clock.fire(ASSISTANT_RUNNING_POLL_MS);
    await flushMicrotasks();
    answerFirstStop(false);
    await firstStop;
    await stopAssistantTurn(conversation, {
      requestStop: async (_threadId, turnId) => {
        posted.push(turnId);
        return true;
      },
      scheduler: manualScheduler().scheduler,
    });

    // ASSERT
    expect(afterA).toBe("amg_turn");
    expect(conversation.turnId.current).toBe("amg_turn_b");
    expect(posted).toEqual(["amg_turn", "amg_turn_b"]);
  });
});

describe("a refused send keeps the Stop target (#159 review r3)", () => {
  test("a 409 turn_in_progress leaves the latest known turn, and Stop posts it", async () => {
    // ARRANGE
    const conversation = createAssistantConversation({
      chatId: "assistant:ath_1",
      fetch: async () => new Response(JSON.stringify({ code: "turn_in_progress", error: "busy" }), { status: 409 }),
      generation: 0,
      hooks: { generation: { current: 0 } },
      messages: [],
      threadId: "ath_1",
      turnId: "amg_running",
    });
    const posted: string[] = [];

    // ACT
    await conversation.chat.sendMessage({ text: "Again?" });
    await stopAssistantTurn(conversation, {
      requestStop: async (_threadId, turnId) => {
        posted.push(turnId);
        return true;
      },
      scheduler: manualScheduler().scheduler,
    });

    // ASSERT
    expect(conversation.chat.status).toBe("error");
    expect(conversation.turnId.current).toBe("amg_running");
    expect(posted).toEqual(["amg_running"]);
  });
});

describe("no question while a Stop is pending (#159 review r3)", () => {
  test("Stop pending: sends are refused; once it answers they are allowed again", async () => {
    // ARRANGE
    const conversation = idleConversation("ath_1", "amg_turn", []);
    let answer!: (stopped: boolean) => void;
    const stopping = stopAssistantTurn(conversation, {
      requestStop: () => new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
      scheduler: manualScheduler().scheduler,
    });

    // ACT
    const whilePending = [assistantSendBlocked(conversation), sendAssistantQuestion(conversation, "Next?")];
    answer(true);
    await stopping;
    const afterwards = assistantSendBlocked(conversation);

    // ASSERT
    expect(whilePending).toEqual([true, false]);
    expect(conversation.chat.messages).toEqual([]);
    expect(afterwards).toBe(false);
  });
});
