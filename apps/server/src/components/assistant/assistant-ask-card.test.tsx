// PIN-116 stepper: pure rules (order, shortcuts, exact answer text) plus
// headless markup of the card and of the inline proposal cards it replaces.
// The real key/typing/click path is proved by the workspace e2e files.
import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { afterAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Translate } from "@/lib/i18n";
import type { VoiceRecorder } from "../voice/voice-recorder";
import type {
  AssistantAskQuestion,
  AssistantPublicProposal,
  AssistantUIMessage,
} from "./assistant-client";
import { mockIconModules } from "../../../tests/helpers/icon-modules";

mockIconModules();
for (const icon of ["arrow-right", "chevron-left", "chevron-right", "loader-circle", "pencil", "send", "x"]) {
  mock.module(`~icons/lucide/${icon}`, () => ({
    default: ({ className }: { className?: string }) => createElement("svg", { className, "data-icon": icon }),
  }));
}

const UI = "../../../../../packages/ui/src/components";
const scrollArea = { ...(await import(`${UI}/scroll-area.tsx`)) };
mock.module(`${UI}/scroll-area.tsx`, () => ({
  ...scrollArea,
  ScrollArea: ({ children, className }: { children?: ReactNode; className?: string }) =>
    createElement("div", { className, "data-slot": "scroll-area" }, children),
  ScrollBar: () => null,
}));
const realChatUi = {
  ...(await import(`${UI}/bubble.tsx`)),
  ...(await import(`${UI}/chat-markdown.tsx`)),
  ...(await import(`${UI}/message.tsx`)),
  ...(await import(`${UI}/ai-elements/conversation.tsx`)),
  ...(await import(`${UI}/ai-elements/confirmation.tsx`)),
  ...(await import(`${UI}/tooltip.tsx`)),
};
const ui = { ...(await import("@pinar/ui")) };
const i18n = { ...(await import("@/lib/i18n")) };
const identityT = (key: string) => key;
const capturedActions: Array<{ onClick?: () => void }> = [];
mock.module("@pinar/ui", () => ({
  ...ui,
  ...realChatUi,
  Badge: ({ children }: { children?: ReactNode }) => createElement("span", {}, children),
  Button: ({ children, render, ...rest }: { children?: ReactNode; render?: ReactElement } & Record<string, unknown>) =>
    render ? cloneElement(render, {}, children) : createElement("button", { type: "button", ...rest }, children),
  Checkbox: ({ checked }: { checked?: boolean }) =>
    createElement("span", { "data-slot": "checkbox", "data-checked": checked === true ? "true" : undefined }),
  MessageAction: (props: { onClick?: () => void }) => {
    capturedActions.push(props);
    return createElement("button", { type: "button" });
  },
  cn: (...classes: Array<string | false | null | undefined>) =>
    classes.filter((value): value is string => value !== undefined && value !== null && value !== false).join(" "),
}));
mock.module("@/lib/i18n", () => ({
  ...i18n,
  useServerI18n: () => ({ language: "en", t: identityT }),
}));
afterAll(() => {
  mock.module("@pinar/ui", () => ({ ...ui, ...scrollArea }));
  mock.module(`${UI}/scroll-area.tsx`, () => scrollArea);
  mock.module("@/lib/i18n", () => i18n);
});

const { default: englishMessages } = await import("@/lib/ui-locales/en");
const { formatMessage } = i18n;
const { AssistantAskCard } = await import("./AssistantAskCard");
const { AssistantMessages } = await import("./AssistantMessages");
const {
  assistantAskFooterControl,
  assistantCardAnswerMessage,
  assistantCardChooseOption,
  assistantCardHasAnswer,
  assistantCardKeyIntent,
  assistantCardProposalChoice,
  assistantCardMessage,
  assistantCardSteps,
  assistantOrderedOptions,
  assistantProposalExpired,
  assistantQuestionAnswerText,
  emptyAssistantQuestionAnswer,
  finishAssistantCard,
} = await import("./assistant-ask-card");

const t: Translate = (key, values) =>
  formatMessage(englishMessages[key as keyof typeof englishMessages], "en", values);

const voice: VoiceRecorder = {
  available: false, cancel: () => {}, error: null, phase: "idle", seconds: 0,
  start: async () => {}, stop: () => {},
};

function question(label: string, options: string[], multiSelect = false): AssistantAskQuestion {
  return {
    question: label,
    multiSelect,
    options: options.map((text) => ({ label: text })),
  };
}

function proposalOf(id: string, overrides: Partial<AssistantPublicProposal> = {}): AssistantPublicProposal {
  return {
    createdAt: "2026-11-26T10:00:00.000Z",
    display: { action: "move_session", params: { collection: "Beta", session: "Checkout" } },
    errorCode: null,
    executedAt: null,
    expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    id,
    messageId: "amg_a1B2c3D4e5F6g7H8i9J0kLmN",
    risk: "reversible",
    status: "proposed",
    threadId: "ath_b1B2c3D4e5F6g7H8i9J0kLmN",
    tool: "pinar.move_session",
    undoExpiresAt: null,
    ...overrides,
  };
}

function answerMessage(parts: unknown[]): AssistantUIMessage {
  return { id: "am2_final", parts, role: "assistant" } as AssistantUIMessage;
}

function askPart(data: unknown) {
  return { data, type: "data-ask" };
}

function proposalPart(proposal: AssistantPublicProposal) {
  return { data: proposal, type: "data-proposal" };
}

function renderCard(steps: ReturnType<typeof assistantCardSteps>, extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(AssistantAskCard, {
    onClose: () => undefined,
    onProposalAction: async () => true,
    onSend: () => undefined,
    proposalStates: {},
    steps,
    t,
    voiceRecorder: voice,
    ...extra,
  }));
}

describe("the step sequence", () => {
  test("proposals first, then the questions; decided/superseded proposals are not steps", () => {
    const first = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
    const second = proposalOf("apr_b1B2c3D4e5F6g7H8i9J0kLmN");
    const message = answerMessage([
      proposalPart(second),
      { text: "Choose and confirm", type: "text" },
      askPart({ questions: [question("Which one?", ["Alpha", "Beta"]), question("Any notes?", ["Yes", "No"])] }),
      proposalPart(first),
    ]);
    const steps = assistantCardSteps(message, {});
    expect(steps.map((step) => step.kind)).toEqual(["proposal", "proposal", "question", "question"]);
    expect(steps.map((step) => step.key)).toEqual([
      "proposal:apr_b1B2c3D4e5F6g7H8i9J0kLmN",
      "proposal:apr_a1B2c3D4e5F6g7H8i9J0kLmN",
      "question:2",
      "question:3",
    ]);
    const decided = assistantCardSteps(message, {
      [second.id]: { errorKey: null, pending: false, proposal: { ...second, status: "executed" } },
      [first.id]: { errorKey: null, pending: false, proposal: { ...first, supersededBy: "apr_c1B2c3D4e5F6g7H8i9J0kLm" } },
    });
    expect(decided.map((step) => step.key)).toEqual(["question:0", "question:1"]);
    const refreshed = assistantCardSteps(message, {
      [second.id]: { errorKey: null, pending: false, proposal: { ...second, status: "executed" } },
    }, steps);
    expect(refreshed).toBe(steps);
    const answers = { "question:2": { freeText: "Earlier answer", selected: [], skipped: false } };
    expect(assistantCardAnswerMessage(refreshed, answers, t)).toContain("> Step 3 of 4 — Which one?\nEarlier answer");
  });

  test("a stored legacy ask becomes one single-select step with its labels", () => {
    const steps = assistantCardSteps(answerMessage([askPart({ question: "Which collection?", options: ["Alpha", "Beta", "Gamma"] })]), {});
    expect(steps).toHaveLength(1);
    expect(steps[0]!.kind).toBe("question");
    if (steps[0]!.kind !== "question") return;
    expect(steps[0]!.question.multiSelect).toBe(false);
    expect(assistantOrderedOptions(steps[0]!.question).map((option) => option.label)).toEqual(["Alpha", "Beta", "Gamma"]);
    const markup = renderCard(steps);
    expect(markup).toContain('data-testid="assistant-ask-card"');
    expect(markup).toContain("Which collection?");
    expect(markup.match(/data-ask-option=/g)).toHaveLength(3);
    expect(markup).toContain("Choose an option");
    expect(markup).not.toContain("Select as many as you like");

    const deduped = assistantCardSteps(answerMessage([askPart({ question: "Stays visible?", options: ["Only", "Only"] })]), {});
    expect(renderCard(deduped).match(/data-ask-option=/g)).toHaveLength(1);
    expect(renderCard(deduped)).toContain("Stays visible?");
  });

  test("no card for a busy, stopped, interrupted or superseded-by-user last message", () => {
    const stopped = answerMessage([{ text: "Answer", type: "text" }]);
    stopped.metadata = { stopped: true };
    const errored = answerMessage([{ text: "Answer", type: "text" }]);
    errored.metadata = { errorCode: "network" };
    const messages = [answerMessage([{ text: "Answer", type: "text" }])];
    const final = assistantCardMessage(messages, new Set(), false, false);
    expect(final?.id).toBe("am2_final");
    expect(assistantCardMessage(messages, new Set(), true, false)).toBeNull();
    expect(assistantCardMessage(messages, new Set(), false, true)).toBeNull();
    expect(assistantCardMessage(messages, new Set(["am2_final"]), false, false)).toBeNull();
    expect(assistantCardMessage([stopped], new Set(), false, false)).toBeNull();
    expect(assistantCardMessage([errored], new Set(), false, false)).toBeNull();
    expect(assistantCardMessage([...messages, { id: "u3", parts: [{ text: "Thanks", type: "text" }], role: "user" }], new Set(), false, false)).toBeNull();
  });
});

describe("keyboard and answer text", () => {
  const q1 = question("Which collection?", ["Alpha", "Beta", "Gamma"]);
  const q2 = question("What else?", ["Fast", "Cheap"], true);
  const q3 = question("Anything to add?", ["No", "Later"]);
  const steps = assistantCardSteps(answerMessage([askPart({ questions: [q1, q2, q3] })]), {});
  const single = steps[0]!;
  const multi = steps[1]!;
  const skipped = steps[2]!;

  test("a number key picks a single option, Enter advances, and M=1 has no step prefix", () => {
    const intent = assistantCardKeyIntent({
      canAdvance: false, choice: undefined, expired: false, freeText: "", key: "2",
      optionCount: 3, step: single, target: "option",
    });
    expect(intent).toEqual({ type: "choose", index: 1 });
    const picked = assistantCardChooseOption(single, undefined, 1);
    expect(picked.selected).toEqual(["Beta"]);
    expect(assistantCardHasAnswer(single, picked)).toBe(true);
    expect(assistantCardKeyIntent({
      canAdvance: true, choice: undefined, expired: false, freeText: "", key: "Enter",
      optionCount: 3, step: single, target: "option",
    })).toEqual({ type: "advance" });
    const one = assistantCardSteps(answerMessage([askPart({ questions: [q1] })]), {});
    const answers = { [one[0]!.key]: picked };
    expect(assistantCardAnswerMessage(one, answers, t)).toBe("> Which collection?\nBeta");
  });

  test("picking a single option supersedes an earlier free-text answer", () => {
    const picked = assistantCardChooseOption(single, { selected: [], freeText: "Old", skipped: false }, 0);
    expect(assistantQuestionAnswerText(single, picked, t)).toBe("Alpha");
  });

  test("multi-select toggles, combines free text and leaves an explicit skip in a 3-step answer", () => {
    const firstPick = assistantCardChooseOption(multi, undefined, 0);
    const both = assistantCardChooseOption(multi, firstPick, 1);
    const untoggled = assistantCardChooseOption(multi, both, 0);
    expect(untoggled.selected).toEqual(["Cheap"]);
    const withText = { ...untoggled, freeText: "and a screenshot" };
    expect(assistantQuestionAnswerText(multi, withText, t)).toBe("Cheap, and a screenshot");
    // Going back to step 1 and picking again replaces that step's answer
    // without touching the later ones.
    const revised = assistantCardChooseOption(single, undefined, 0);
    const answers = {
      [single.key]: revised,
      [multi.key]: withText,
      [skipped.key]: { ...emptyAssistantQuestionAnswer(), skipped: true },
    };
    expect(assistantCardAnswerMessage(steps, answers, t)).toBe(
      "> Step 1 of 3 — Which collection?\nAlpha\n\n"
      + "> Step 2 of 3 — What else?\nCheap, and a screenshot\n\n"
      + "> Step 3 of 3 — Anything to add?\n(skipped)",
    );
  });

  test("typing in a question field is not a number shortcut; Enter in it answers", () => {
    const base = { canAdvance: false, choice: undefined, expired: false, key: "1", optionCount: 3, step: single };
    expect(assistantCardKeyIntent({ ...base, target: "text", freeText: "" })).toEqual({ type: "none" });
    expect(assistantCardKeyIntent({ ...base, key: "Enter", target: "text", freeText: "  my own answer  " })).toEqual({ type: "advance" });
  });

  test("a proposal number only selects; Enter or the pill runs the action by id", () => {
    const proposal = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
    const step = assistantCardSteps(answerMessage([proposalPart(proposal)]), {})[0]!;
    const context = {
      canAdvance: false, choice: undefined, expired: false, freeText: "", optionCount: 0,
      step, target: "option" as const,
    };
    expect(assistantCardKeyIntent({ ...context, key: "1" })).toEqual({ type: "selectProposal", choice: "confirm" });
    expect(assistantCardKeyIntent({ ...context, key: "2" })).toEqual({ type: "selectProposal", choice: "reject" });
    expect(assistantCardKeyIntent({ ...context, key: "Enter" })).toEqual({ type: "none" });
    expect(assistantCardKeyIntent({ ...context, key: "Enter", choice: "reject" })).toEqual({ type: "act" });
    expect(assistantCardKeyIntent({ ...context, key: "Enter", choice: "confirm", target: "text", freeText: "Change the target" }))
      .toEqual({ type: "send", text: "Change the target" });
  });

  test("proposal-only completion closes the card without sending a turn", () => {
    const proposal = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
    const onlyProposals = assistantCardSteps(answerMessage([proposalPart(proposal)]), {});
    const events: string[] = [];
    const send = (message: string) => events.push(`send:${message}`);
    const close = () => events.push("close");
    finishAssistantCard(assistantCardAnswerMessage(onlyProposals, {}, t), send, close);
    expect(events).toEqual(["close"]);
    finishAssistantCard(assistantCardAnswerMessage([single], {}, t), send, close);
    expect(events).toEqual(["close", "send:> Which collection?\n(skipped)", "close"]);
  });

  test("keyboard shortcuts preserve native Enter and numbers on card controls", () => {
    const proposal = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
    const step = assistantCardSteps(answerMessage([proposalPart(proposal)]), {})[0]!;
    const context = { canAdvance: true, choice: "confirm" as const, expired: false, freeText: "", optionCount: 0, step };
    expect(assistantCardKeyIntent({ ...context, key: "Enter", target: "control" })).toEqual({ type: "none" });
    expect(assistantCardKeyIntent({ ...context, key: "1", target: "control" })).toEqual({ type: "none" });
    expect(assistantCardKeyIntent({ ...context, key: "Enter", target: "option" })).toEqual({ type: "act" });
  });

  test("after a failed proposal action the same option can be unselected and reselected", () => {
    expect(assistantCardProposalChoice("confirm", "confirm", false)).toBe("confirm");
    expect(assistantCardProposalChoice("confirm", "confirm", true)).toBeUndefined();
    expect(assistantCardProposalChoice("reject", "reject", true)).toBeUndefined();
    expect(assistantCardProposalChoice(undefined, "confirm", true)).toBe("confirm");
  });

  test("an expired proposal step allows no action", () => {
    const expired = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN", { expiresAt: "2020-01-01T00:00:00.000Z" });
    expect(assistantProposalExpired(expired)).toBe(true);
    const step = assistantCardSteps(answerMessage([proposalPart(expired)]), {})[0]!;
    expect(assistantCardKeyIntent({
      canAdvance: false, choice: "confirm", expired: true, freeText: "", key: "Enter",
      optionCount: 0, step, target: "option",
    })).toEqual({ type: "none" });
    expect(renderCard([step])).toContain("Expired; ask again");
  });
});

describe("card markup and the inline cards it replaces", () => {
  test("a recommended option comes first and is highlighted; descriptions stay muted", () => {
    const q = question("Where?", ["Plain", "Recommended", "Last"]);
    q.options[1]!.recommended = true;
    q.options[1]!.description = "The safest choice";
    const steps = assistantCardSteps(answerMessage([askPart({ questions: [q] })]), {});
    const markup = renderCard(steps);
    expect(assistantOrderedOptions(q).map((option) => option.label)).toEqual(["Recommended", "Plain", "Last"]);
    expect(markup).toMatch(/data-ask-option="1"[^>]*data-highlighted="true"/);
    expect(markup).toContain("The safest choice");
    const classes = [...markup.matchAll(/class="([^"]*)"/g)].flatMap((match) => match[1]!.split(/\s+/));
    expect(classes.filter((token) => /(?:^|:)!?\[[\w-]+:/.test(token))).toEqual([]);
    expect(markup).toContain("Where? <span");
    expect(markup).toContain("bg-muted");
    expect(markup).toContain("rounded-xl");
    expect(markup).toContain("max-h-3/5");
    expect(markup).toContain("overflow-y-auto");
    expect(markup).toContain("text-muted-foreground");
    expect(markup).toContain('data-testid="assistant-ask-text"');
    expect(markup).toContain('placeholder="Describe another answer"');
  });

  test("a proposal step shows confirm/reject, the irreversible note and the batch preview toggle", () => {
    const batch = {
      atomicity: "per_item" as const,
      counts: { failed: 0, skipped: 0, succeeded: 0, unknown: 0 },
      exceptions: [],
      family: "move_sessions" as const,
      items: [{ itemKey: "a".repeat(64), label: "Session one", status: "pending" as const }],
      total: 1,
    };
    const proposal = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN", { batch, risk: "irreversible" });
    const steps = assistantCardSteps(answerMessage([proposalPart(proposal)]), {});
    const markup = renderCard(steps);
    expect(markup).toContain("Move the session “Checkout” to “Beta”");
    expect(markup).toContain("Confirm");
    expect(markup).toContain("Can’t be undone");
    expect(markup).toContain('data-testid="assistant-ask-batch-toggle"');
    expect(markup).toContain("View the 1 items");
  });

  test("a revisited batch step shares the inline counts, progress and unknown projection", () => {
    const batch = {
      atomicity: "per_item" as const,
      counts: { failed: 0, skipped: 0, succeeded: 0, unknown: 0 },
      exceptions: [],
      family: "move_sessions" as const,
      items: [
        { itemKey: "a".repeat(64), label: "First", status: "pending" as const },
        { itemKey: "b".repeat(64), label: "Second", status: "pending" as const },
      ],
      total: 2,
    };
    const parent = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN", { batch });
    const message = answerMessage([proposalPart(parent)]);
    const steps = assistantCardSteps(message, {});
    expect(steps).toHaveLength(1);
    const cases = [
      { status: "executing", item: "pending", expected: ["Running…", "1 succeeded · 1 remaining"] },
      { status: "undoing", item: "pending", expected: ["Running…", "1 succeeded · 1 remaining"] },
      { status: "executed", item: "succeeded", expected: ["Done"] },
      { status: "executed", item: "failed", reason: "refused", expected: ["1 succeeded · 1 failed"] },
      { status: "executed", item: "skipped", reason: "not_attempted", expected: ["1 succeeded · 1 skipped"] },
      { status: "failed", item: "unknown", reason: "unknown_outcome", expected: ["1 succeeded · 1 unknown", "Couldn’t confirm the result; check before trying again"] },
      { status: "rejected", item: "pending", expected: ["Declined"] },
      { status: "expired", item: "pending", expected: ["Expired; ask again"] },
      { status: "undone", item: "pending", expected: ["Undone"] },
    ] as const;
    for (const entry of cases) {
      const { status, item, expected } = entry;
      const reason = "reason" in entry ? entry.reason : undefined;
      const counts = { ...batch.counts, succeeded: item === "succeeded" ? 2 : 1 };
      if (item === "failed" || item === "skipped" || item === "unknown") counts[item] = 1;
      const proposal = {
        ...parent,
        status,
        batch: {
          ...batch,
          counts,
          exceptions: reason === undefined ? [] : [{ count: 1, reason }],
          items: [
            { ...batch.items[0]!, status: "succeeded" as const },
            { ...batch.items[1]!, status: item, reason },
          ],
        },
      };
      const proposalStates = { [parent.id]: { errorKey: null, pending: false, proposal } };
      const step = renderCard(steps, { proposalStates });
      const inline = renderToStaticMarkup(createElement(AssistantMessages, {
        interruptedIds: new Set<string>(),
        messages: [message],
        onProposalAction: () => undefined,
        onProposalRevise: () => undefined,
        onRetry: () => undefined,
        proposalStates,
        status: "ready",
        t,
      }));
      for (const text of expected) {
        expect(step).toContain(text);
        expect(inline).toContain(text);
      }
      if (item !== "succeeded") expect(step).not.toContain(">Done<");
    }
  });

  test("an in-flight proposal action busy-locks the pill; a failed one shows the retryable error", () => {
    const proposal = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
    const steps = assistantCardSteps(answerMessage([proposalPart(proposal)]), {});
    const pending = renderCard(steps, {
      proposalStates: { [proposal.id]: { errorKey: null, pending: true, proposal: null } },
    });
    expect(pending).toContain('aria-busy="true"');
    expect(pending).toContain("Running…");
    expect(pending).toMatch(/<button[^>]*data-testid="assistant-ask-pill"[^>]*disabled/);
    const failed = renderCard(steps, {
      proposalStates: { [proposal.id]: { errorKey: "assistant.proposalFailed", pending: false, proposal: null } },
    });
    expect(failed).toContain("It didn’t work; nothing was changed");
    expect(failed).not.toContain('aria-busy="true"');
    expect(failed).not.toMatch(/<button[^>]*data-testid="assistant-ask-pill"[^>]*disabled/);
  });

  test("a fresh terminal proposal remains visible at its captured step and becomes read-only", () => {
    const proposal = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
    const steps = assistantCardSteps(answerMessage([proposalPart(proposal), askPart({ questions: [question("Which one?", ["A", "B"])] })]), {});
    const markup = renderCard(steps, {
      proposalStates: { [proposal.id]: { errorKey: null, pending: false, proposal: { ...proposal, status: "executed" } } },
    });
    expect(markup).toContain('data-step="1" data-total="2"');
    expect(markup).toContain('role="status">Done');
    expect(markup).toMatch(/data-ask-option="1"[^>]*disabled/);
  });

  test("ask text shows every missing question and omits the one already in the answer", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      interruptedIds: new Set<string>(),
      messages: [answerMessage([
        { text: "I need two details. Which collection?", type: "text" },
        askPart({ questions: [
          question("Which collection?", ["Alpha", "Beta"]),
          question("What is the title?", ["First", "Second"]),
          question("Who owns it?", ["Me", "Someone else"]),
        ] }),
      ])],
      onProposalAction: () => undefined,
      onProposalRevise: () => undefined,
      onRetry: () => undefined,
      proposalStates: {},
      status: "ready",
      t,
    }));
    expect(markup.match(/Which collection\?/g)).toHaveLength(1);
    expect(markup).toContain("What is the title?");
    expect(markup).toContain("Who owns it?");
  });

  test("inline proposal cards hide while the stepper owns them and return after close", () => {
    const proposal = proposalOf("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
    const message = answerMessage([{ text: "I proposed a move", type: "text" }, proposalPart(proposal)]);
    const props = {
      hiddenProposalIds: new Set([proposal.id]),
      interruptedIds: new Set<string>(),
      messages: [message],
      onProposalAction: () => undefined,
      onProposalRevise: () => undefined,
      onRetry: () => undefined,
      proposalStates: {},
      status: "ready" as const,
      t,
    };
    const hidden = renderToStaticMarkup(createElement(AssistantMessages, props));
    expect(hidden).not.toContain('data-testid="assistant-proposal"');
    const restored = renderToStaticMarkup(createElement(AssistantMessages, { ...props, hiddenProposalIds: undefined }));
    expect(restored).toContain('data-testid="assistant-proposal"');
    expect(restored).toContain("I proposed a move");
  });
});

describe("the composer-style ask-card footer", () => {
  const steps = assistantCardSteps(answerMessage([askPart({ questions: [question("Where?", ["Alpha", "Beta"])] })]), {});

  test("without free text the pill stays, and there is no pencil", () => {
    const markup = renderCard(steps);
    expect(markup).not.toContain('data-icon="pencil"');
    expect(markup).toContain('data-testid="assistant-ask-text"');
    expect(markup).toContain('data-testid="assistant-ask-pill"');
    expect(markup).not.toContain('data-testid="assistant-ask-send"');
  });

  test("free text replaces the pill with the arrow submit; voice stays in the same input surface", () => {
    expect(assistantAskFooterControl("   ", false)).toBe("pill");
    expect(assistantAskFooterControl("an answer", false)).toBe("submit");
    expect(assistantAskFooterControl("an answer", true)).toBe("voice");
    const recording = renderCard(steps, { voiceRecorder: { ...voice, phase: "listening" } });
    expect(recording).toContain('data-testid="voice-wave"');
    // The field and its border stay mounted while the voice bar takes the
    // footer's action slot; a disabled selection survives the transcript.
    expect(recording).toContain('data-testid="assistant-ask-text"');
    expect(recording).toMatch(/<textarea[^>]*disabled[^>]*data-testid="assistant-ask-text"|<textarea[^>]*data-testid="assistant-ask-text"[^>]*disabled/);
    expect(recording).toContain('data-slot="input-group"');
    expect(recording).not.toContain('data-testid="assistant-ask-pill"');
    expect(recording).not.toContain('data-testid="assistant-ask-send"');
    const transcribing = renderCard(steps, { voiceRecorder: { ...voice, phase: "transcribing" } });
    expect(transcribing).toContain('data-testid="assistant-ask-text"');
    expect(transcribing).toContain("Transcribing…");
  });
});

describe("answer messages in the conversation", () => {
  function userMarkup(text: string) {
    return renderToStaticMarkup(createElement(AssistantMessages, {
      interruptedIds: new Set<string>(),
      messages: [{ id: "u1", parts: [{ text, type: "text" }], role: "user" } as AssistantUIMessage],
      onProposalAction: () => undefined,
      onProposalRevise: () => undefined,
      onRetry: () => undefined,
      proposalStates: {},
      status: "ready",
      t,
    }));
  }

  test("only `> ` lines of an answer become bordered quotes in the bubble's own foreground", () => {
    const markup = userMarkup("> Step 1 of 2 — Which one?\nAlpha\n\n> Step 2 of 2 — Any notes?\nand a video");
    const quotes = markup.match(/<span[^>]*data-testid="assistant-user-quote"[^>]*>([^<]*)<\/span>/g) ?? [];
    expect(quotes).toHaveLength(2);
    expect(quotes[0]).toContain("Step 1 of 2 — Which one?");
    expect(quotes[1]).toContain("Step 2 of 2 — Any notes?");
    expect(quotes[0]).toContain("border-l-2");
    expect(quotes[0]).toContain("pl-2");
    expect(quotes[0]).not.toContain("text-muted-foreground");
    expect(markup).not.toContain("&gt; Step");
    expect(markup).toContain("Alpha\n\n");
    expect(markup).toContain("and a video");
    // The outline variant's translucent dark hover must not undo the opaque
    // scroll button the conversation puts over long answers.
    expect(markup).toContain("dark:hover:bg-background");
    expect(markup).toContain("dark:active:bg-background");
  });

  test("ordinary user text has no quotes and keeps its exact whitespace", () => {
    const markup = userMarkup("A plain answer\nwith > not a quote\n\nand a blank line");
    expect(markup).not.toContain("assistant-user-quote");
    expect(markup).toContain("A plain answer\nwith &gt; not a quote\n\nand a blank line");
  });
});
