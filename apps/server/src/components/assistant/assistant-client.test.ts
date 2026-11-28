import { afterAll, describe, expect, mock, test } from "bun:test";
import { formatMessage } from "@/lib/i18n";
import englishMessages from "@/lib/ui-locales/en";
import {
  ASSISTANT_PREFERENCE_KEYS,
  ASSISTANT_PROPOSAL_ACTIONS,
  ASSISTANT_RESOURCE_TYPES,
  assistantCreditsFromChatError,
  assistantErrorFromChatError,
  assistantErrorMessageKey,
  isAssistantAsk,
  assistantMessageAsk,
  assistantMessageProposals,
  assistantProposalErrorKey,
  assistantRunningTurn,
  buildTurnRequestBody,
  confirmAssistantProposal,
  deleteAssistantThread,
  fetchAssistantStatus,
  fetchAssistantThread,
  fetchAssistantThreads,
  normalizeAssistantAsk,
  rejectAssistantProposal,
  requestAssistantTurnStop,
  runAssistantProposalAction,
  threadMessagesToUiMessages,
  undoAssistantProposal,
  type AssistantMessage,
  type AssistantProposalAction,
  type AssistantPublicProposal,
  type AssistantUIMessage,
} from "./assistant-client";

const originalFetch = globalThis.fetch;

afterAll(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubFetch(handler: (input: string, init?: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = mock(handler) as typeof fetch;
}

const askV2 = { questions: [{ question: "Which collection?", multiSelect: false, options: [{ label: "Design", recommended: true }, { label: "Inbox", description: "All the others" }] }] };
const askLegacy = { question: "Which collection?", options: ["Design", "Inbox"] };

function uiMessage(
  message: Partial<AssistantUIMessage> & {
    id: string;
    parts: AssistantUIMessage["parts"];
    role: "assistant" | "user";
  },
): AssistantUIMessage {
  return message as AssistantUIMessage;
}

describe("buildTurnRequestBody", () => {
  test("sends only the last user text without a thread", () => {
    const messages: AssistantUIMessage[] = [
      uiMessage({ id: "m1", parts: [{ text: "first", type: "text" }], role: "user" }),
      uiMessage({ id: "m2", parts: [{ text: "answer", type: "text" }], role: "assistant" }),
      uiMessage({ id: "m3", parts: [{ text: "second", type: "text" }], role: "user" }),
    ];
    expect(buildTurnRequestBody(null, messages)).toEqual({ text: "second" });
    expect(buildTurnRequestBody(undefined, messages)).toEqual({ text: "second" });
  });

  test("carries the threadId of an existing conversation", () => {
    const messages: AssistantUIMessage[] = [
      uiMessage({ id: "m1", parts: [{ text: "hi", type: "text" }], role: "user" }),
    ];
    expect(buildTurnRequestBody("ath_123", messages)).toEqual({ text: "hi", threadId: "ath_123" });
  });

  test("joins the text parts of the last user message", () => {
    const messages: AssistantUIMessage[] = [
      uiMessage({
        id: "m1",
        parts: [
          { text: "part one ", type: "text" },
          { text: "part two", type: "text" },
        ],
        role: "user",
      }),
    ];
    expect(buildTurnRequestBody(null, messages)).toEqual({ text: "part one part two" });
  });

  test("ignores trailing assistant messages when locating the last user message", () => {
    const messages: AssistantUIMessage[] = [
      uiMessage({ id: "m1", parts: [{ text: "question", type: "text" }], role: "user" }),
      uiMessage({ id: "m2", parts: [{ text: "answer", type: "text" }], role: "assistant" }),
    ];
    expect(buildTurnRequestBody(null, messages)).toEqual({ text: "question" });
  });

  test("returns an empty text when there is no user message", () => {
    expect(buildTurnRequestBody(null, [])).toEqual({ text: "" });
  });
});

describe("assistantErrorMessageKey", () => {
  test("maps every contract code", () => {
    expect(assistantErrorMessageKey("ASSISTANT_TURN_TIMEOUT")).toBe("assistant.errorTimeout");
    expect(assistantErrorMessageKey("ASSISTANT_TURN_INCOMPLETE")).toBe("assistant.errorIncomplete");
    expect(assistantErrorMessageKey("ASSISTANT_STREAM_FAILED")).toBe("assistant.errorFailed");
    expect(assistantErrorMessageKey("assistant_unavailable")).toBe("assistant.errorFailed");
    expect(assistantErrorMessageKey("assistant_rate_limited")).toBe("assistant.errorRateLimited");
    expect(assistantErrorMessageKey("assistant_requires_pro")).toBe("assistant.requiresPro");
    expect(assistantErrorMessageKey("insufficient_ai_credits")).toBe("assistant.errorNoCredits");
  });

  test("unknown codes and empty input fall back to the generic failure note", () => {
    expect(assistantErrorMessageKey("SOMETHING_ELSE")).toBe("assistant.errorFailed");
    expect(assistantErrorMessageKey("")).toBe("assistant.errorFailed");
    expect(assistantErrorMessageKey(null)).toBe("assistant.errorFailed");
    expect(assistantErrorMessageKey(undefined)).toBe("assistant.errorFailed");
  });
});

describe("assistantCreditsFromChatError", () => {
  const body402 = { aiCredits: { balance: 2, nextExpiryAt: null }, code: "insufficient_ai_credits", creditsRequired: 3, error: "Not enough AI credits" };

  test("reads the balance and the price of the 402 body the transport puts in the message", () => {
    const error = new Error(JSON.stringify(body402));
    expect(assistantErrorFromChatError(error)).toBe("insufficient_ai_credits");
    expect(assistantCreditsFromChatError(error)).toEqual({ balance: 2, required: 3 });
  });

  test("the note renders the balance and the price in the 7 languages", async () => {
    for (const language of ["de", "en", "es", "fr", "ja", "pt", "zh"] as const) {
      const messages = (await import(`@/lib/ui-locales/${language}`)).default as typeof englishMessages;
      const note = formatMessage(messages["assistant.errorNoCredits"], language, { count: 2, required: 3 });
      expect(note).toContain("2");
      expect(note).toContain("3");
      expect(note).not.toMatch(/[{}#]/);
      expect(messages["assistant.buyCredits"].length).toBeGreaterThan(0);
      expect(messages["settings.aiUsageAssistantTurn"].length).toBeGreaterThan(0);
    }
    expect(formatMessage(englishMessages["assistant.errorNoCredits"], "en", { count: 1, required: 3 }))
      .toBe("Not enough AI credits: a message uses 3 and you have 1 credit left.");
  });

  test("anything else is null: other codes, malformed numbers, plain text", () => {
    const cases = [
      { ...body402, code: "assistant_rate_limited" },
      { ...body402, aiCredits: { balance: "2" } },
      { ...body402, aiCredits: { balance: -1 } },
      { ...body402, aiCredits: { balance: 1.5 } },
      { ...body402, creditsRequired: 0 },
      { ...body402, aiCredits: null },
    ];
    for (const body of cases) expect(assistantCreditsFromChatError(new Error(JSON.stringify(body)))).toBeNull();
    expect(assistantCreditsFromChatError(new Error("ASSISTANT_STREAM_FAILED"))).toBeNull();
    expect(assistantCreditsFromChatError(new Error("not json {"))).toBeNull();
  });
});

describe("threadMessagesToUiMessages", () => {
  test("maps final messages to single text parts", () => {
    const messages: AssistantMessage[] = [
      {
        ask: null,
        createdAt: "2026-10-01T00:00:00.000Z",
        errorCode: null,
        id: "amg_1",
        role: "user",
        status: "final",
        text: "hello",
        threadId: "ath_1",
      },
      {
        ask: null,
        createdAt: "2026-10-01T00:00:01.000Z",
        errorCode: null,
        id: "amg_2",
        role: "assistant",
        status: "final",
        text: "hi there",
        threadId: "ath_1",
      },
    ];
    expect(threadMessagesToUiMessages(messages, [])).toEqual([
      { id: "amg_1", parts: [{ text: "hello", type: "text" }], role: "user" },
      { id: "amg_2", parts: [{ text: "hi there", type: "text" }], role: "assistant" },
    ]);
  });

  test("a stored error becomes an assistant message without text and with errorCode metadata", () => {
    const messages: AssistantMessage[] = [
      {
        ask: null,
        createdAt: "2026-10-01T00:00:00.000Z",
        errorCode: "ASSISTANT_TURN_TIMEOUT",
        id: "amg_3",
        role: "assistant",
        status: "error",
        text: "",
        threadId: "ath_1",
      },
    ];
    expect(threadMessagesToUiMessages(messages, [])).toEqual([
      {
        id: "amg_3",
        metadata: { errorCode: "ASSISTANT_TURN_TIMEOUT" },
        parts: [],
        role: "assistant",
      },
    ]);
  });

  test("PIN-126: a restored claim notice becomes notice metadata, never errorCode", () => {
    const messages: AssistantMessage[] = [{
      ask: null,
      createdAt: "2026-10-01T00:00:01.000Z",
      errorCode: null,
      id: "amg_claim",
      notice: "proposal-claim-unverified",
      role: "assistant",
      status: "final",
      text: "Já propus 4 propostas.",
      threadId: "ath_1",
    }];
    expect(threadMessagesToUiMessages(messages, [])).toEqual([
      {
        id: "amg_claim",
        metadata: { notice: "proposal-claim-unverified" },
        parts: [{ text: "Já propus 4 propostas.", type: "text" }],
        role: "assistant",
      },
    ]);
  });
});

describe("assistant fetch functions", () => {
  test("fetchAssistantStatus: 200 returns the parsed status", async () => {
    stubFetch((input) => {
      if (input !== "/api/assistant/status") throw new Error(`unexpected: ${input}`);
      return jsonResponse({ available: true, reason: null, surface: "local" });
    });
    await expect(fetchAssistantStatus()).resolves.toEqual({
      available: true,
      reason: null,
      surface: "local",
    });
  });

  test("fetchAssistantStatus: 404 before the route lands returns null", async () => {
    stubFetch(() => jsonResponse({ error: "not found" }, 404));
    await expect(fetchAssistantStatus()).resolves.toBeNull();
  });

  test("fetchAssistantStatus: a network failure rejects", async () => {
    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(fetchAssistantStatus()).rejects.toThrow("fetch failed");
  });

  test("fetchAssistantThreads: 200 returns the list", async () => {
    const threads = [{
      createdAt: "2026-10-01T00:00:00.000Z",
      id: "ath_1",
      title: "About pins",
      updatedAt: "2026-10-01T00:00:00.000Z",
    }];
    stubFetch((input) => {
      if (input !== "/api/assistant/threads") throw new Error(`unexpected: ${input}`);
      return jsonResponse({ threads });
    });
    await expect(fetchAssistantThreads()).resolves.toEqual(threads);
  });

  test("fetchAssistantThreads: 404 returns null and a network failure rejects", async () => {
    stubFetch(() => jsonResponse({ error: "not found" }, 404));
    await expect(fetchAssistantThreads()).resolves.toBeNull();

    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(fetchAssistantThreads()).rejects.toThrow("fetch failed");
  });

  test("fetchAssistantThreads: rejects the whole answer when one entry is malformed", async () => {
    stubFetch(() =>
      jsonResponse({ threads: [{ createdAt: "x", id: 7, title: "y", updatedAt: "z" }] }));
    await expect(fetchAssistantThreads()).resolves.toBeNull();
  });

  test("fetchAssistantThread: 200 returns thread and messages", async () => {
    stubFetch((input, init) => {
      if (input !== "/api/assistant/threads/ath_1") throw new Error(`unexpected: ${input}`);
      if (init?.method !== undefined && init.method !== "GET") throw new Error("unexpected method");
      return jsonResponse({
        messages: [{
          ask: null,
          createdAt: "2026-10-01T00:00:00.000Z",
          errorCode: null,
          id: "amg_1",
          role: "user",
          status: "final",
          text: "hello",
          threadId: "ath_1",
        }],
        proposals: [],
        thread: {
          createdAt: "2026-10-01T00:00:00.000Z",
          id: "ath_1",
          title: "About pins",
          updatedAt: "2026-10-01T00:00:00.000Z",
        },
      });
    });
    const detail = await fetchAssistantThread("ath_1");
    expect(detail?.thread.id).toBe("ath_1");
    expect(detail?.messages).toHaveLength(1);
  });

  test("fetchAssistantThread accepts a claim notice and keeps errorCode null on the wire", async () => {
    stubFetch(() =>
      jsonResponse({
        messages: [{
          ask: null,
          createdAt: "2026-10-01T00:00:01.000Z",
          errorCode: null,
          id: "amg_claim",
          notice: "proposal-claim-unverified",
          role: "assistant",
          status: "final",
          text: "Já propus 4 propostas.",
          threadId: "ath_1",
        }],
        proposals: [],
        thread: {
          createdAt: "2026-10-01T00:00:00.000Z",
          id: "ath_1",
          title: "Claim",
          updatedAt: "2026-10-01T00:00:01.000Z",
        },
      }));
    const detail = await fetchAssistantThread("ath_1");
    expect(detail?.messages[0].notice).toBe("proposal-claim-unverified");
    expect(detail?.messages[0].errorCode).toBeNull();
    expect(threadMessagesToUiMessages(detail!.messages, [])[0].metadata).toEqual({ notice: "proposal-claim-unverified" });
  });

  test("fetchAssistantThread: 404 thread_not_found returns null", async () => {
    stubFetch(() =>
      jsonResponse({ code: "thread_not_found", error: "thread not found" }, 404));
    await expect(fetchAssistantThread("ath_missing")).resolves.toBeNull();
  });

  test("deleteAssistantThread: 200 { ok: true } resolves true", async () => {
    stubFetch((input, init) => {
      if (input !== "/api/assistant/threads/ath_1") throw new Error(`unexpected: ${input}`);
      if (init?.method !== "DELETE") throw new Error("unexpected method");
      return jsonResponse({ ok: true });
    });
    await expect(deleteAssistantThread("ath_1")).resolves.toBe(true);
  });

  test("deleteAssistantThread: 404 resolves false and a network failure rejects", async () => {
    stubFetch(() =>
      jsonResponse({ code: "thread_not_found", error: "thread not found" }, 404));
    await expect(deleteAssistantThread("ath_missing")).resolves.toBe(false);

    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(deleteAssistantThread("ath_1")).rejects.toThrow("fetch failed");
  });
});

const PROPOSAL_ID = "apr_ABCDEFGHIJKLMNOPQRSTUVWX";

function proposal(overrides: Partial<AssistantPublicProposal> = {}): AssistantPublicProposal {
  return {
    createdAt: "2026-10-01T00:00:00.000Z",
    display: { action: "move_session", params: { collection: "Design", session: "Checkout" } },
    errorCode: null,
    executedAt: null,
    expiresAt: "2026-10-01T00:10:00.000Z",
    id: PROPOSAL_ID,
    messageId: "amg_2",
    risk: "reversible",
    status: "proposed",
    threadId: "ath_1",
    tool: "pinar.move_session",
    undoExpiresAt: null,
    ...overrides,
  };
}

function threadBody(proposals: unknown[], messages: unknown[] = []) {
  return {
    messages,
    proposals,
    thread: {
      createdAt: "2026-10-01T00:00:00.000Z",
      id: "ath_1",
      title: "About pins",
      updatedAt: "2026-10-01T00:00:00.000Z",
    },
  };
}

function storedMessage(overrides: Partial<AssistantMessage>): AssistantMessage {
  return {
    ask: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    errorCode: null,
    id: "amg_1",
    role: "user",
    status: "final",
    text: "hello",
    threadId: "ath_1",
    ...overrides,
  };
}

describe("proposal actions (fetch stubbed)", () => {
  test("confirm: 200 { proposal } resolves ok with the proposal, by POST to the confirm route", async () => {
    const executed = proposal({ executedAt: "2026-10-01T00:01:00.000Z", status: "executed" });
    const calls: Array<{ input: string; method: string | undefined }> = [];
    stubFetch((input, init) => {
      calls.push({ input, method: init?.method });
      return jsonResponse({ proposal: executed });
    });
    await expect(confirmAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ ok: true, proposal: executed });
    expect(calls).toEqual([{ input: `/api/assistant/proposals/${PROPOSAL_ID}/confirm`, method: "POST" }]);
  });

  test("reject and undo post to their own routes", async () => {
    const calls: string[] = [];
    stubFetch((input, init) => {
      calls.push(`${init?.method} ${input}`);
      return jsonResponse({ proposal: proposal({ status: input.endsWith("/reject") ? "rejected" : "undone" }) });
    });
    const rejected = await rejectAssistantProposal(PROPOSAL_ID);
    const undone = await undoAssistantProposal(PROPOSAL_ID);
    expect(rejected.ok && rejected.proposal.status).toBe("rejected");
    expect(undone.ok && undone.proposal.status).toBe("undone");
    expect(calls).toEqual([
      `POST /api/assistant/proposals/${PROPOSAL_ID}/reject`,
      `POST /api/assistant/proposals/${PROPOSAL_ID}/undo`,
    ]);
  });

  test("409 proposal_expired resolves { ok: false, code } from the JSON error body", async () => {
    stubFetch(() => jsonResponse({ code: "proposal_expired", error: "Proposal expired" }, 409));
    await expect(confirmAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "proposal_expired", ok: false });
  });

  test("a rejected fetch resolves code network (never rejects)", async () => {
    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(confirmAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "network", ok: false });
    await expect(rejectAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "network", ok: false });
    await expect(undoAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "network", ok: false });
  });

  test("an error answer without a code, or a 2xx answer with an invalid or other proposal, is unknown", async () => {
    stubFetch(() => new Response("internal error", { status: 500 }));
    await expect(confirmAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "unknown", ok: false });

    stubFetch(() => jsonResponse({ proposal: { ...proposal(), status: "done" } }));
    await expect(confirmAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "unknown", ok: false });

    stubFetch(() => jsonResponse({ proposal: proposal({ id: "apr_OTHERPROPOSALIDXXXXXXXXX" }) }));
    await expect(confirmAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "unknown", ok: false });

    stubFetch(() => jsonResponse({
      proposal: proposal({ display: { action: "drop_everything" as AssistantProposalAction, params: {} } }),
    }));
    await expect(confirmAssistantProposal(PROPOSAL_ID)).resolves.toEqual({ code: "unknown", ok: false });
  });

  test("the id is encoded into the route path", async () => {
    const calls: string[] = [];
    stubFetch((input) => {
      calls.push(input);
      return jsonResponse({ code: "proposal_not_found" }, 404);
    });
    await expect(confirmAssistantProposal("../threads/ath_1")).resolves.toEqual({
      code: "proposal_not_found",
      ok: false,
    });
    expect(calls).toEqual(["/api/assistant/proposals/..%2Fthreads%2Fath_1/confirm"]);
  });
});

describe("assistantProposalErrorKey", () => {
  test("maps every proposal errorCode and action code", () => {
    expect(assistantProposalErrorKey("proposal_stale")).toBe("assistant.proposalStale");
    expect(assistantProposalErrorKey("proposal_failed")).toBe("assistant.proposalFailed");
    expect(assistantProposalErrorKey("proposal_unknown_outcome")).toBe("assistant.proposalUnknownOutcome");
    expect(assistantProposalErrorKey("undo_stale")).toBe("assistant.undoStale");
    expect(assistantProposalErrorKey("undo_failed")).toBe("assistant.undoFailed");
    expect(assistantProposalErrorKey("proposal_expired")).toBe("assistant.proposalExpired");
    expect(assistantProposalErrorKey("assistant_requires_pro")).toBe("assistant.requiresPro");
    expect(assistantProposalErrorKey("network")).toBe("assistant.errorNetwork");
  });

  test("not found, the other conflicts, unavailable and unknown codes fall back to the generic note", () => {
    for (const code of [
      "proposal_not_found",
      "proposal_not_pending",
      "proposal_in_progress",
      "undo_unavailable",
      "assistant_unavailable",
      "unknown",
      "",
      null,
      undefined,
    ]) {
      expect(assistantProposalErrorKey(code)).toBe("assistant.errorFailed");
    }
  });
});

describe("runAssistantProposalAction", () => {
  test("200: the answer's proposal replaces the card's, without a note", async () => {
    const executed = proposal({ status: "executed", undoExpiresAt: "2026-10-01T00:11:00.000Z" });
    stubFetch(() => jsonResponse({ proposal: executed }));
    await expect(runAssistantProposalAction("confirm", proposal())).resolves.toEqual({
      errorKey: null,
      proposal: executed,
    });
  });

  test("409: fetches the thread again (after the action) and uses the proposal state from there", async () => {
    const calls: string[] = [];
    const expired = proposal({ status: "expired" });
    stubFetch((input, init) => {
      calls.push(`${init?.method ?? "GET"} ${input}`);
      if (input.startsWith("/api/assistant/proposals/")) {
        return jsonResponse({ code: "proposal_expired", error: "expired" }, 409);
      }
      return jsonResponse(threadBody([proposal({ id: "apr_SOMEOTHERPROPOSALXXXXXXX" }), expired]));
    });
    await expect(runAssistantProposalAction("confirm", proposal())).resolves.toEqual({
      errorKey: null,
      proposal: expired,
    });
    expect(calls).toEqual([
      `POST /api/assistant/proposals/${PROPOSAL_ID}/confirm`,
      "GET /api/assistant/threads/ath_1",
    ]);
  });

  test("409 whose refetch fails or lacks the proposal: keeps the proposal and shows the code's key", async () => {
    stubFetch((input) => {
      if (input.startsWith("/api/assistant/proposals/")) {
        return jsonResponse({ code: "undo_stale" }, 409);
      }
      throw new TypeError("fetch failed");
    });
    const card = proposal({ status: "executed", undoExpiresAt: "2026-10-01T00:11:00.000Z" });
    await expect(runAssistantProposalAction("undo", card)).resolves.toEqual({
      errorKey: "assistant.undoStale",
      proposal: card,
    });

    stubFetch((input) => input.startsWith("/api/assistant/proposals/")
      ? jsonResponse({ code: "proposal_expired" }, 409)
      : jsonResponse(threadBody([])));
    await expect(runAssistantProposalAction("confirm", proposal())).resolves.toEqual({
      errorKey: "assistant.proposalExpired",
      proposal: proposal(),
    });
  });

  test("404 and network failures do not refetch: the card keeps its state with the mapped note", async () => {
    const calls: string[] = [];
    stubFetch((input) => {
      calls.push(input);
      return jsonResponse({ code: "proposal_not_found" }, 404);
    });
    await expect(runAssistantProposalAction("reject", proposal())).resolves.toEqual({
      errorKey: "assistant.errorFailed",
      proposal: proposal(),
    });
    expect(calls).toEqual([`/api/assistant/proposals/${PROPOSAL_ID}/reject`]);

    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(runAssistantProposalAction("confirm", proposal())).resolves.toEqual({
      errorKey: "assistant.errorNetwork",
      proposal: proposal(),
    });
  });
});

describe("assistant ask v2 normalization", () => {
  test("normalizeAssistantAsk keeps a valid v2 sequence", () => {
    expect(normalizeAssistantAsk(askV2)).toEqual(askV2);
    expect(isAssistantAsk(askV2)).toBe(true);
    expect(normalizeAssistantAsk({ questions: [
      { question: "Q1", options: [{ label: "A" }, { label: "B" }] },
      { question: "Q2", multiSelect: true, options: [{ label: "C" }, { label: "D" }] },
    ] })).toEqual({ questions: [
      { question: "Q1", multiSelect: false, options: [{ label: "A" }, { label: "B" }] },
      { question: "Q2", multiSelect: true, options: [{ label: "C" }, { label: "D" }] },
    ] });
  });

  test("normalizeAssistantAsk converts a stored legacy ask to v2; isAssistantAsk refuses legacy", () => {
    expect(normalizeAssistantAsk(askLegacy)).toEqual({ questions: [{ question: "Which collection?", multiSelect: false, options: [{ label: "Design" }, { label: "Inbox" }] }] });
    expect(isAssistantAsk(askLegacy)).toBe(false);
  });

  test("a normalized one-option legacy ask survives detail and UI projection", async () => {
    const normalized = normalizeAssistantAsk({ question: "Q", options: ["B", "A", "B"] });
    expect(normalized?.questions[0]?.options).toEqual([{ label: "B" }, { label: "A" }]);
    const single = { questions: [{ question: "Q", multiSelect: false, options: [{ label: "A" }] }] };
    expect(normalizeAssistantAsk({ question: "Q", options: ["A", "A"] })).toEqual(single);
    stubFetch(() => jsonResponse(threadBody([], [storedMessage({ ask: single, role: "assistant" })])));
    const detail = await fetchAssistantThread("ath_1");
    expect(detail?.messages[0]?.ask).toEqual(single);
    expect(assistantMessageAsk(threadMessagesToUiMessages(detail!.messages, [])[0]!)).toEqual(single);
    expect(isAssistantAsk(single)).toBe(false);
  });

  test("the v2 predicate rejects extra root keys and requires an explicit boolean", () => {
    const { multiSelect, ...input } = askV2.questions[0]!;
    expect(isAssistantAsk({ ...askV2, extra: 1 })).toBe(false);
    expect(normalizeAssistantAsk({ ...askV2, extra: 1 })).toBeNull();
    expect(isAssistantAsk({ questions: [input] })).toBe(false);
    expect(isAssistantAsk({ questions: [{ ...input, multiSelect: String(multiSelect) }] })).toBe(false);
  });

  test("normalizeAssistantAsk returns null for malformed v2 and legacy values", () => {
    const options = [{ label: "A" }, { label: "B" }];
    for (const value of [
      null, "ask", { questions: [] }, { questions: Array.from({ length: 6 }, () => ({ question: "Q", options })) },
      { questions: [{ question: "", options }] }, { questions: [{ question: "q".repeat(301), options }] },
      { questions: [{ question: "Q", options: [] }] }, { questions: [{ question: "Q", options: Array.from({ length: 7 }, (_, i) => ({ label: `o${i}` })) }] },
      { questions: [{ question: "Q", options: [{ label: "" }, { label: "B" }] }] },
      { questions: [{ question: "Q", options: [{ label: "A" }, { label: "A" }] }] },
      { questions: [{ question: "Q", options: [{ label: "A", recommended: true }, { label: "B", recommended: true }] }] },
      { questions: [{ question: "Q", options, extra: 1 }] },
      { question: "Q", options: ["A"] },
      { question: "", options: ["A", "B"] }, { question: "Q", options: ["A"], extra: 1 },
    ]) {
      expect(normalizeAssistantAsk(value)).toBeNull();
      expect(isAssistantAsk(value)).toBe(false);
    }
  });
});

describe("thread detail with proposals and asks", () => {
  test("fetchAssistantThread returns the proposals and each message's ask", async () => {
    stubFetch(() => jsonResponse(threadBody(
      [proposal()],
      [storedMessage({}), storedMessage({ ask: askV2, id: "amg_2", role: "assistant", text: "Which collection?" })],
    )));
    const detail = await fetchAssistantThread("ath_1");
    expect(detail?.proposals).toEqual([proposal()]);
    expect(detail?.messages.map((message) => message.ask)).toEqual([null, askV2]);
  });

  test("fetchAssistantThread normalizes a stored legacy ask", async () => {
    stubFetch(() => jsonResponse(threadBody(
      [],
      [storedMessage({}), storedMessage({ ask: askLegacy, id: "amg_legacy", role: "assistant", text: "Which collection?" })],
    )));
    const detail = await fetchAssistantThread("ath_1");
    expect(detail?.messages[1].ask).toEqual({ questions: [{ question: "Which collection?", multiSelect: false, options: [{ label: "Design" }, { label: "Inbox" }] }] });
  });

  test("a malformed proposal, a missing proposals list or an invalid ask rejects the whole answer", async () => {
    const malformed: unknown[] = [
      threadBody([proposal(), { ...proposal(), risk: "safe" }]),
      threadBody([{ ...proposal(), errorCode: "boom" }]),
      threadBody([{ ...proposal(), display: { action: "move_session", params: { session: { id: "ses_1" } } } }]),
      { ...threadBody([]), proposals: undefined },
      threadBody([], [storedMessage({ ask: { questions: [] } })]),
      threadBody([], [storedMessage({ ask: { questions: [{ question: "Pick", options: [{ label: "a" }, { label: "a" }] }] } })]),
      threadBody([], [{ ...storedMessage({}), ask: undefined }]),
    ];
    for (const body of malformed) {
      stubFetch(() => jsonResponse(body));
      await expect(fetchAssistantThread("ath_1")).resolves.toBeNull();
    }
  });

  test("threadMessagesToUiMessages puts each proposal under the message with its messageId", () => {
    const ask = askV2;
    const first = proposal({ messageId: "amg_2" });
    const second = proposal({ id: "apr_SECONDPROPOSALXXXXXXXXX", messageId: "amg_4" });
    const orphan = proposal({ id: "apr_ORPHANPROPOSALXXXXXXXXX", messageId: "amg_gone" });
    const messages = threadMessagesToUiMessages([
      storedMessage({ id: "amg_1" }),
      storedMessage({ ask, id: "amg_2", role: "assistant", text: "Which collection?" }),
      storedMessage({ id: "amg_3", text: "Design" }),
      storedMessage({ errorCode: "ASSISTANT_TURN_TIMEOUT", id: "amg_4", role: "assistant", status: "error", text: "" }),
    ], [first, second, orphan]);
    expect(messages).toEqual([
      { id: "amg_1", parts: [{ text: "hello", type: "text" }], role: "user" },
      {
        id: "amg_2",
        parts: [
          { text: "Which collection?", type: "text" },
          { data: ask, type: "data-ask" },
          { data: first, type: "data-proposal" },
        ],
        role: "assistant",
      },
      { id: "amg_3", parts: [{ text: "Design", type: "text" }], role: "user" },
      {
        id: "amg_4",
        metadata: { errorCode: "ASSISTANT_TURN_TIMEOUT" },
        parts: [{ data: second, type: "data-proposal" }],
        role: "assistant",
      },
    ]);
    expect(JSON.stringify(messages)).not.toContain("apr_ORPHANPROPOSAL");
  });

  test("assistantMessageProposals: a later part for the same id wins, invalid data is skipped", () => {
    const executed = proposal({ status: "executed" });
    const other = proposal({ id: "apr_SECONDPROPOSALXXXXXXXXX" });
    const message = uiMessage({
      id: "amg_2",
      parts: [
        { data: proposal(), type: "data-proposal" },
        { data: other, type: "data-proposal" },
        { data: { id: "apr_BROKEN" }, type: "data-proposal" },
        { data: executed, type: "data-proposal" },
      ],
      role: "assistant",
    });
    expect(assistantMessageProposals(message)).toEqual([executed, other]);
  });

  test("assistantMessageAsk: the last valid data-ask wins and legacy data is normalized", () => {
    const invalid = { questions: [{ question: "Bad", options: [{ label: "x" }] }] };
    expect(assistantMessageAsk(uiMessage({
      id: "m",
      parts: [{ data: askV2, type: "data-ask" }, { data: invalid, type: "data-ask" }],
      role: "assistant",
    }))).toEqual(askV2);
    expect(assistantMessageAsk(uiMessage({
      id: "m",
      parts: [{ data: invalid, type: "data-ask" }],
      role: "assistant",
    }))).toBeNull();
    expect(assistantMessageAsk(uiMessage({
      id: "m",
      parts: [{ data: askLegacy, type: "data-ask" }],
      role: "assistant",
    }))).toEqual({ questions: [{ question: "Which collection?", multiSelect: false, options: [{ label: "Design" }, { label: "Inbox" }] }] });
    expect(assistantMessageAsk(uiMessage({ id: "m", parts: [{ text: "hi", type: "text" }], role: "assistant" })))
      .toBeNull();
  });
});

describe("proposal i18n keys (contract 1.3 and 4.1)", () => {
  const PLACEHOLDER = /\{(\w+)(?:,\s*plural[^}]*)?\}/g;
  // The params of each action, from the contract table 1.3.
  const CONTRACT_PARAMS: Record<AssistantProposalAction, string[]> = {
    add_pin_comment: ["body", "pin", "session"],
    conclude_pin: ["pin", "session"],
    create_batch: ["label"],
    create_collection: ["name", "project"],
    create_pin: ["comment", "session"],
    create_project: ["name"],
    create_session: ["title"],
    delete_batch: ["label"],
    delete_collection: ["name", "sessions"],
    delete_collections: ["count", "sessions"],
    delete_pin: ["pin", "session"],
    delete_pin_comment: ["pin", "session"],
    delete_project: ["collections", "name"],
    delete_session: ["pins", "session"],
    edit_pin_comment: ["body", "pin", "session"],
    edit_pin_note: ["comment", "pin", "session"],
    finish_batch: ["label"],
    move_session: ["collection", "session"],
    move_sessions: ["collection", "count"],
    publish_share: ["kind", "resource"],
    rename_batch: ["from", "to"],
    rename_collection: ["from", "to"],
    rename_project: ["from", "to"],
    reopen_pin: ["pin", "session"],
    reorder_collections: ["count", "project"],
    reorder_projects: ["count"],
    reorder_sessions: ["collection", "count"],
    revoke_share: ["kind", "resource"],
    // Each changed preference adds <key>.from and <key>.to, which the card
    // lists under the title (AssistantProposalCard preferenceChanges).
    update_preferences: ["count"],
    update_session: ["session"],
  };

  test("the 30 actions each have a key whose placeholders are the contract params", () => {
    // 28 before update_preferences, 29 before delete_collections joined the proposals.
    expect(ASSISTANT_PROPOSAL_ACTIONS).toHaveLength(30);
    const messages: Record<string, string> = englishMessages;
    for (const action of ASSISTANT_PROPOSAL_ACTIONS) {
      const message = messages[`assistant.proposal.${action}`];
      expect(typeof message).toBe("string");
      const names = [...new Set([...message.matchAll(PLACEHOLDER)].map((match) => match[1]))].sort();
      expect({ action, names }).toEqual({ action, names: CONTRACT_PARAMS[action] });
    }
  });

  test("every preference has its label in the 7 languages, and a change line renders without placeholders", async () => {
    for (const language of ["de", "en", "es", "fr", "ja", "pt", "zh"] as const) {
      // ARRANGE
      const messages: Record<string, string> = (await import(`@/lib/ui-locales/${language}`)).default;

      // ACT
      const line = formatMessage(messages["assistant.preferenceChange"], language, { from: "A", label: "L", to: "B" });
      const title = formatMessage(messages["assistant.proposal.update_preferences"], language, { count: 2 });

      // ASSERT
      for (const key of ASSISTANT_PREFERENCE_KEYS) expect(messages[`assistant.preference.${key}`]?.length ?? 0).toBeGreaterThan(0);
      expect(line).toContain("L");
      expect(line.indexOf("A")).toBeLessThan(line.indexOf("B"));
      expect(`${line}${title}`).not.toMatch(/[{}#]/);
    }
  });

  test("every resource type has an assistant.resource key", () => {
    const messages: Record<string, string> = englishMessages;
    expect([...ASSISTANT_RESOURCE_TYPES]).toEqual(["batch", "collection", "project", "session"]);
    for (const kind of ASSISTANT_RESOURCE_TYPES) {
      expect(typeof messages[`assistant.resource.${kind}`]).toBe("string");
    }
  });
});


test("a reopened stopped message keeps its partial text", async () => {
  const message: AssistantMessage = { ask: null, createdAt: "2026-10-01T00:00:00.000Z", errorCode: null, id: "amg_stopped", role: "assistant", status: "stopped", text: "Partial answer", threadId: "ath_1" };
  stubFetch(() => jsonResponse({ messages: [message], proposals: [], thread: { createdAt: message.createdAt, id: "ath_1", title: "Stopped", updatedAt: message.createdAt } }));

  const detail = await fetchAssistantThread("ath_1");

  expect(detail?.messages).toEqual([message]);
  expect(threadMessagesToUiMessages(detail!.messages, [])[0].parts).toEqual([{ text: "Partial answer", type: "text" }]);
});

describe("Stop and running turns over HTTP (#159, #160)", () => {
  const thread = { createdAt: "2026-10-01T00:00:00.000Z", id: "ath_1", title: "T", updatedAt: "2026-10-01T00:00:00.000Z" };
  const question: AssistantMessage = { ask: null, createdAt: thread.createdAt, errorCode: null, id: "amg_q", role: "user", status: "final", text: "Q", threadId: "ath_1" };
  const running: AssistantMessage = { ...question, id: "amg_turn", role: "assistant", status: "running", text: "" };

  test("the stop request posts the turn id to the thread's stop route and returns the server's answer", async () => {
    // ARRANGE
    const calls: Array<{ body: unknown; input: string; method: string | undefined }> = [];
    stubFetch((input, init) => {
      calls.push({ body: JSON.parse(String(init?.body)), input, method: init?.method });
      return jsonResponse({ stopped: true });
    });

    // ACT
    const stopped = await requestAssistantTurnStop("ath_1", "amg_turn");

    // ASSERT
    expect(stopped).toBe(true);
    expect(calls).toEqual([{ body: { turnId: "amg_turn" }, input: "/api/assistant/threads/ath_1/stop", method: "POST" }]);
  });

  test("the stop request resolves null on an error answer or a network failure, never rejects", async () => {
    // ARRANGE
    stubFetch(() => jsonResponse({ code: "thread_not_found", error: "Thread not found" }, 404));
    const refused = await requestAssistantTurnStop("ath_1", "amg_turn");
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));

    // ACT
    const failed = await requestAssistantTurnStop("ath_1", "amg_turn");

    // ASSERT
    expect(refused).toBeNull();
    expect(failed).toBeNull();
  });

  test("the thread detail accepts a running turn; the UI leaves it out and names it as the running turn", async () => {
    // ARRANGE
    stubFetch(() => jsonResponse({ messages: [question, running], proposals: [], thread }));

    // ACT
    const detail = await fetchAssistantThread("ath_1");

    // ASSERT
    expect(detail?.messages).toEqual([question, running]);
    expect(assistantRunningTurn(detail!.messages)?.id).toBe("amg_turn");
    expect(threadMessagesToUiMessages(detail!.messages, []).map((message) => message.id)).toEqual(["amg_q"]);
  });

  test("a stored stopped answer carries the stopped metadata; a final one does not", () => {
    // ARRANGE
    const stopped: AssistantMessage = { ...running, status: "stopped", text: "Partial" };
    const final: AssistantMessage = { ...running, id: "amg_final", status: "final", text: "Done" };

    // ACT
    const [stoppedUi, finalUi] = threadMessagesToUiMessages([stopped, final], []);

    // ASSERT
    expect(stoppedUi.metadata).toEqual({ stopped: true });
    expect(finalUi.metadata).toBeUndefined();
    expect(assistantRunningTurn([question, stopped, final])).toBeNull();
  });

  test("409 turn_in_progress has its own message, distinct from the generic failure", () => {
    // ARRANGE
    const code = "turn_in_progress";

    // ACT
    const key = assistantErrorMessageKey(code);

    // ASSERT
    expect(key).toBe("assistant.errorTurnInProgress");
    expect(key).not.toBe(assistantErrorMessageKey("unknown"));
  });
});
