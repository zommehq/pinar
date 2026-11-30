import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { afterAll, afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { MessageActionProps } from "@pinar/ui";
import type { Translate } from "@/lib/i18n";
import type {
  AssistantMessage,
  AssistantProposalErrorKey,
  AssistantPublicProposal,
  AssistantThreadDetail,
} from "./assistant-client";
import type {
  AssistantConversation,
  AssistantConversationHooks,
  AssistantConversationStore,
  AssistantProposalActionStore,
  AssistantProposalCardStates,
} from "./assistant-conversation";
import type { AssistantCopyState } from "./AssistantMessages";
import type { MinuteClockScheduler } from "./AssistantProposalCard";
import { mockIconModules } from "../../../tests/helpers/icon-modules";

// Headless rendering (same approach as pin-discussion.test.tsx and
// pages/releases.test.tsx): the icon virtual modules and a few parts of the
// UI package's barrel are replaced by minimal structural stand-ins, so the
// assertions observe the assistant markup itself. t is the identity so the rendered
// labels are the i18n keys. The chat components the panel composes (the
// Message, Bubble, Conversation, Trace, ChatMarkdown, InputGroup
// and the tooltips) are the real ones from packages/ui: the assertions read
// what they render, not a stand-in.
//
// Bun shares module mocks with every later file of the run: each mocked
// module keeps its real exports under the stand-ins, and the real modules are
// put back after this file.
mockIconModules();
for (const icon of [
  "arrow-down",
  "arrow-up",
  "check",
  "chevron-right",
  "circle-alert",
  "coins",
  "copy",
  "history",
  "loader-circle",
  "mic",
  "plus",
  "rotate-ccw",
  "sparkles",
  "square",
  "trash-2",
  "x",
]) {
  // The icon renders its name and classes (the spinner's animate-spin).
  mock.module(`~icons/lucide/${icon}`, () => ({
    default: ({ className }: { className?: string }) => createElement("svg", { className, "data-icon": icon }),
  }));
}
const UI = "../../../../../packages/ui/src/components";
const scrollArea = { ...(await import(`${UI}/scroll-area.tsx`)) };
// The kit's ScrollArea (Base UI) is the one stand-in among the chat parts:
// alone this file renders the real one, but in the full server run (one
// process, one module cache shared with the other files' mocks) the real
// ScrollArea of a code block threw "ScrollAreaRootContext is missing". The
// markup the assertions read (a code block or a table inside a scroll
// region) does not depend on the ScrollArea internals.
mock.module(`${UI}/scroll-area.tsx`, () => ({
  ...scrollArea,
  ScrollArea: ({ children, className }: { children?: ReactNode; className?: string }) =>
    createElement("div", { className, "data-slot": "scroll-area" }, children),
  ScrollBar: () => null,
}));
const realChatUi = {
  ...(await import(`${UI}/bubble.tsx`)),
  ...(await import(`${UI}/chat-markdown.tsx`)),
  ...(await import(`${UI}/input-group.tsx`)),
  ...(await import(`${UI}/message.tsx`)),
  ...(await import(`${UI}/ai-elements/conversation.tsx`)),
  ...(await import(`${UI}/ai-elements/suggestion.tsx`)),
  ...(await import(`${UI}/ai-elements/confirmation.tsx`)),
  ...(await import(`${UI}/ai-elements/loader.tsx`)),
  ...(await import(`${UI}/ai-elements/shimmer.tsx`)),
  ...(await import(`${UI}/ai-elements/prompt-input.tsx`)),
  ...(await import(`${UI}/spinner.tsx`)),
  ...(await import(`${UI}/tooltip.tsx`)),
  ...(await import(`${UI}/tooltip-button.tsx`)),
  ...(await import(`${UI}/trace.tsx`)),
};
// The real MessageAction, wrapped to keep the props of each one rendered:
// without a DOM, a test clicks a button by calling the onClick it got. The
// assistant passes a handler without the event, so the captured one takes none.
interface CapturedMessageActionProps extends Omit<MessageActionProps, "onClick"> {
  onClick?: () => void;
}
const messageActions: CapturedMessageActionProps[] = [];
const ui = { ...(await import("@pinar/ui")) };
const globalSettingsDialog = { ...(await import("@/components/GlobalSettingsDialog")) };
const i18n = { ...(await import("@/lib/i18n")) };
const router = { ...(await import("@tanstack/react-router")) };
mock.module("@pinar/ui", () => ({
  ...ui,
  ...realChatUi,
  MessageAction: (props: CapturedMessageActionProps) => {
    messageActions.push(props);
    return createElement(realChatUi.MessageAction, props);
  },
  AlertDialog: ({ children, open }: { children?: ReactNode; open?: boolean }) =>
    open ? createElement("div", { "data-slot": "alert-dialog" }, children) : null,
  AlertDialogAction: ({ children }: { children?: ReactNode }) =>
    createElement("button", { "data-slot": "alert-dialog-action", type: "button" }, children),
  AlertDialogCancel: ({ children }: { children?: ReactNode }) =>
    createElement("button", { "data-slot": "alert-dialog-cancel", type: "button" }, children),
  AlertDialogContent: ({ children }: { children?: ReactNode }) =>
    createElement("div", { "data-slot": "alert-dialog-content" }, children),
  AlertDialogFooter: ({ children }: { children?: ReactNode }) =>
    createElement("div", { "data-slot": "alert-dialog-footer" }, children),
  AlertDialogHeader: ({ children }: { children?: ReactNode }) =>
    createElement("div", { "data-slot": "alert-dialog-header" }, children),
  AlertDialogTitle: ({ children }: { children?: ReactNode }) =>
    createElement("h2", { "data-slot": "alert-dialog-title" }, children),
  Badge: ({ children, variant }: { children?: ReactNode; variant?: string }) =>
    createElement("span", { "data-slot": "badge", "data-variant": variant }, children),
  Button: ({
    children,
    render,
    ...rest
  }: {
    children?: ReactNode;
    render?: ReactElement;
  } & Record<string, unknown>) =>
    render
      ? cloneElement(render, {}, children)
      : createElement("button", { type: "button", ...rest }, children),
  cn: (...classes: Array<string | false | null | undefined>) =>
    classes.filter((value): value is string => value !== undefined && value !== null && value !== false).join(" "),
}));
mock.module("@/components/GlobalSettingsDialog", () => ({
  ...globalSettingsDialog,
  useGlobalSettings: () => () => undefined,
}));
mock.module("@/lib/i18n", () => ({
  ...i18n,
  useServerI18n: () => ({ language: "en", t: (key: string) => key }),
}));
mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children, to }: { children?: ReactNode; to: string }) =>
    createElement("a", { href: typeof to === "string" ? to : "" }, children),
}));
afterAll(() => {
  // The barrel was loaded with the ScrollArea stand-in in place.
  mock.module("@pinar/ui", () => ({ ...ui, ...scrollArea }));
  mock.module(`${UI}/scroll-area.tsx`, () => scrollArea);
  mock.module("@/components/GlobalSettingsDialog", () => globalSettingsDialog);
  mock.module("@/lib/i18n", () => i18n);
  mock.module("@tanstack/react-router", () => router);
});

const { default: englishMessages } = await import("@/lib/ui-locales/en");
const { formatMessage } = i18n;
const { AssistantComposer, yieldVoiceToTurn } = await import("./AssistantComposer");
const { createVoiceRecorder } = await import("../voice/voice-recorder");
const { threadMessagesToUiMessages } = await import("./assistant-client");
const { AssistantCopyActionView, AssistantMessages, copyAssistantMessage } = await import("./AssistantMessages");
const { AssistantProposalCard, nextMinuteTick, proposalDeadline, watchMinutesLeft } = await import(
  "./AssistantProposalCard"
);
const { AssistantPanel } = await import("./AssistantPanel");
const { AssistantThreadList } = await import("./AssistantThreadList");
const { AssistantToggle } = await import("./AssistantToggle");
const { AssistantPanelContext } = await import("./assistant-panel-state");
const {
  applyAssistantProposalAction,
  createAssistantConversation,
  openAssistantConversation,
  sendAssistantQuestion,
  startAssistantConversation,
  stopAssistantTurn,
} = await import("./assistant-conversation");

// The i18n keys are rendered verbatim so assertions stay stable.
const t: Translate = (key) => key as string;

// The props AssistantMessages needs besides the messages.
const messageProps = {
  status: "ready" as const,
  interruptedIds: new Set<string>(),
  onAsk: () => undefined,
  onProposalAction: () => undefined,
  onProposalRevise: (_proposal: AssistantPublicProposal, _removedItemKeys: string[]) => undefined,
  onRetry: () => undefined,

  proposalStates: {},
  t,
};

describe("assistant messages", () => {
  test("the assistant answer renders safe Markdown: list, code and link with rel", () => {
    const markdown = "- one\n- two\n\n```js\nconst x = 1;\n```\n\n[docs](https://example.com)";
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{ id: "m1", parts: [{ text: markdown, type: "text" }], role: "assistant" }],
      ...messageProps,
    }));
    expect(markup).toContain("<ul");
    expect(markup).toContain("list-disc");
    expect(markup).toContain("<pre");
    expect(markup).toContain("<code");
    expect(markup).toContain('href="https://example.com"');
    // ChatMarkdown (packages/ui) writes the same pair in the other order.
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('target="_blank"');
  });

  test("PIN-126: a claim notice renders muted under the answer, never as an error", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{
        id: "m1",
        metadata: { notice: "proposal-claim-unverified" },
        parts: [{ text: "Já propus 4 propostas.", type: "text" }],
        role: "assistant",
      }],
      ...messageProps,
    }));
    const answerPos = markup.indexOf("Já propus 4 propostas.");
    const noticePos = markup.indexOf("assistant.proposalClaimUnverified");
    expect(answerPos).toBeGreaterThanOrEqual(0);
    expect(noticePos).toBeGreaterThan(answerPos);
    expect(markup).toContain('data-testid="assistant-claim-notice"');
    expect(markup).toContain("text-muted-foreground");
    expect(markup).not.toContain('data-testid="assistant-turn-error"');
  });

  test("PIN-126: a normal answer has no claim notice", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{ id: "m1", parts: [{ text: "Duas sessões.", type: "text" }], role: "assistant" }],
      ...messageProps,
    }));
    expect(markup).not.toContain('data-testid="assistant-claim-notice"');
    expect(markup).not.toContain("assistant.proposalClaimUnverified");
  });

  test("unsafe link protocols are neutralized: the label stays as text, with no link at all", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{
        id: "m1",
        parts: [{ text: "[click](javascript:alert(1))", type: "text" }],
        role: "assistant",
      }],
      ...messageProps,
    }));
    // ChatMarkdown allows only http:, https: and mailto: links; any other
    // protocol leaves the label as text, without an <a> or an href.
    expect(markup).toContain("click");
    expect(markup).not.toMatch(/<a\b/);
    expect(markup).not.toMatch(/\shref=/);
    expect(markup).not.toContain("javascript:");
  });

  test("user messages stay plain text (no Markdown, no links)", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{
        id: "m1",
        parts: [{ text: "**not bold** [nope](https://example.com)", type: "text" }],
        role: "user",
      }],
      ...messageProps,
    }));
    expect(markup).toContain("**not bold**");
    expect(markup).not.toContain("<strong>");
    expect(markup).not.toContain('href="https://example.com"');
  });

  test("an in-flight tool part shows its step label on the live Trace, without name or arguments", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{
        id: "m1",
        parts: [{
          input: { limit: 5, query: "nope" },
          state: "input-available",
          toolCallId: "call_1",
          toolName: "pinar_list_sessions",
          type: "dynamic-tool",
        }],
        role: "assistant",
      }],
      ...messageProps,
      // The working line exists only while the chat is working.
      status: "streaming" as const,
    }));
    expect(markup).toContain('data-testid="assistant-trace"');
    expect(markup).toContain("assistant.step.list_sessions");
    expect(markup).toContain("animate-spin");
    expect(markup).not.toContain("pinar_list_sessions");
    expect(markup).not.toContain('"query":"nope"');
  });

  test("after an error or an abort (chat not working) a tool part left in progress shows no working line", () => {
    const toolMessage = {
      id: "m1",
      parts: [{
        input: {},
        state: "input-available" as const,
        toolCallId: "call_1",
        toolName: "pinar_list_sessions",
        type: "dynamic-tool" as const,
      }],
      role: "assistant" as const,
    };
    const stopped = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{ id: "u1", parts: [{ text: "?", type: "text" }], role: "user" }, toolMessage],
      ...messageProps,
      status: "ready" as const,
    }));
    expect(stopped).not.toContain("assistant.working");
    expect(stopped).not.toContain('data-testid="assistant-trace"');
    expect(stopped).not.toContain("animate-spin");
    const working = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{ id: "u1", parts: [{ text: "?", type: "text" }], role: "user" }, toolMessage],
      ...messageProps,
      status: "streaming" as const,
    }));
    expect(working).toContain('data-testid="assistant-trace"');
    expect(working).toContain("assistant.step.list_sessions");
  });

  test("a new turn does not revive the working line of an earlier answer that stopped mid-tool", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [
        { id: "u1", parts: [{ text: "?", type: "text" }], role: "user" },
        {
          id: "m1",
          parts: [{ input: {}, state: "input-available", toolCallId: "call_1", toolName: "pinar_list_sessions", type: "dynamic-tool" }],
          role: "assistant",
        },
        { id: "u2", parts: [{ text: "de novo", type: "text" }], role: "user" },
      ],
      ...messageProps,
      status: "streaming" as const,
    }));
    expect(markup).not.toContain("assistant.working");
  });

  test("a stored error message renders the mapped error note and the retry action", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      messages: [{
        id: "m1",
        metadata: { errorCode: "ASSISTANT_TURN_TIMEOUT" },
        parts: [],
        role: "assistant",
      }],
      ...messageProps,
    }));
    expect(markup).toContain("assistant.errorTimeout");
    expect(markup).toContain("assistant.retry");
  });
});

// t that also renders the values, so the minutes and params can be asserted.
const tv: Translate = (key, values) =>
  values === undefined
    ? key
    : `${key}[${Object.entries(values).map(([name, value]) => `${name}=${value}`).join(";")}]`;

const LEAK_IDS = {
  id: "apr_LEAKCHECKPROPOSALID00001",
  messageId: "amg_LEAKCHECKMESSAGE",
  threadId: "ath_LEAKCHECKTHREAD",
  tool: "pinar.move_session",
};

function inMinutes(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function cardProposal(overrides: Partial<AssistantPublicProposal> = {}): AssistantPublicProposal {
  return {
    createdAt: inMinutes(-1),
    display: { action: "move_session", params: { collection: "Design", session: "Checkout" } },
    errorCode: null,
    executedAt: null,
    expiresAt: inMinutes(4.5),
    risk: "reversible",
    status: "proposed",
    undoExpiresAt: null,
    ...LEAK_IDS,
    ...overrides,
  };
}

function renderCard(
  overrides: Partial<AssistantPublicProposal> = {},
  extra: { errorKey?: AssistantProposalErrorKey | null; pending?: boolean } = {},
): string {
  return renderToStaticMarkup(createElement(AssistantProposalCard, {
    errorKey: extra.errorKey ?? null,
    onAction: () => undefined,
    pending: extra.pending ?? false,
    proposal: cardProposal(overrides),
    t: tv,
  }));
}

// A button by its text and its real disabled state. The kit's buttons carry
// Tailwind disabled: variants in their class list, so the state is read from
// the attributes themselves: the native disabled attribute when disabled; no
// disabled, aria-disabled="true" or data-disabled attribute when enabled.
function button(label: string, disabled: boolean): RegExp {
  const name = label.replaceAll(".", "\\.");
  return disabled
    ? new RegExp(`<button(?=[^>]*\\sdisabled="")[^>]*>${name}</button>`)
    : new RegExp(`<button(?![^>]*\\s(?:disabled=|aria-disabled="true"|data-disabled=))[^>]*>${name}</button>`);
}

// The markup of the element that carries the data-testid, up to its matching
// closing tag (the assertions read what is inside that element).
function elementByTestId(markup: string, testId: string): string {
  const attribute = markup.indexOf(`data-testid="${testId}"`);
  expect(attribute).toBeGreaterThan(-1);
  const start = markup.lastIndexOf("<", attribute);
  const tag = /^<([a-z][a-z0-9]*)/.exec(markup.slice(start))?.[1] ?? "";
  const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  tags.lastIndex = start;
  let depth = 0;
  for (let match = tags.exec(markup); match !== null; match = tags.exec(markup)) {
    depth += match[1] === "/" ? -1 : 1;
    if (depth === 0) return markup.slice(start, tags.lastIndex);
  }
  throw new Error(`unclosed <${tag}> for data-testid="${testId}"`);
}

function expectNoIds(markup: string) {
  for (const value of Object.values(LEAK_IDS)) expect(markup).not.toContain(value);
  for (const prefix of ["apr_", "amg_", "ath_", "pinar."]) expect(markup).not.toContain(prefix);
}

describe("assistant proposal card", () => {
  test("proposed: the action text, Confirm and Reject enabled and the minutes until it expires", () => {
    const markup = renderCard();
    expect(markup).toContain("assistant.proposal.move_session[collection=Design;session=Checkout]");
    expect(markup).toMatch(button("assistant.proposalConfirm", false));
    expect(markup).toMatch(button("assistant.proposalReject", false));
    expect(markup).toContain("assistant.proposalExpiresIn[minutes=5]");
    expect(markup).not.toContain("assistant.proposalUndo");
    expect(markup).not.toContain("assistant.proposalExpired");
    expectNoIds(markup);
  });

  test("proposed while an action is in flight: both buttons are disabled", () => {
    const markup = renderCard({}, { pending: true });
    expect(markup).toMatch(button("assistant.proposalConfirm", true));
    expect(markup).toMatch(button("assistant.proposalReject", true));
    expect(markup).toContain('aria-busy="true"');
  });

  test("proposed past its expiry reads as expired, without buttons", () => {
    const markup = renderCard({ expiresAt: inMinutes(-0.5) });
    expect(markup).toContain("assistant.proposalExpired");
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain("assistant.proposalExpiresIn");
  });

  test("executing: the loading label, no buttons", () => {
    const markup = renderCard({ status: "executing" });
    expect(markup).toContain("assistant.proposalExecuting");
    expect(markup).not.toContain("<button");
    expectNoIds(markup);
  });

  test("executed with an open undo window: done, Undo and the minutes left to undo", () => {
    const markup = renderCard({
      executedAt: inMinutes(-5.5),
      status: "executed",
      undoExpiresAt: inMinutes(4.5),
    });
    expect(markup).toContain("assistant.proposalExecuted");
    expect(markup).toMatch(button("assistant.proposalUndo", false));
    expect(markup).toContain("assistant.proposalUndoIn[minutes=5]");
    expect(renderCard({ status: "executed", undoExpiresAt: inMinutes(4.5) }, { pending: true }))
      .toMatch(button("assistant.proposalUndo", true));
    expectNoIds(markup);
  });

  test("executed without undo (no window, or a window that closed): done only", () => {
    for (const undoExpiresAt of [null, inMinutes(-0.5)]) {
      const markup = renderCard({ executedAt: inMinutes(-11), status: "executed", undoExpiresAt });
      expect(markup).toContain("assistant.proposalExecuted");
      expect(markup).not.toContain("assistant.proposalUndo");
      expect(markup).not.toContain("<button");
    }
  });

  test("executed after a refused or failed undo: the undo errorCode note", () => {
    expect(renderCard({ errorCode: "undo_stale", status: "executed" })).toContain("assistant.undoStale");
    expect(renderCard({ errorCode: "undo_failed", status: "executed" })).toContain("assistant.undoFailed");
  });

  test("failed: the key of each errorCode", () => {
    const cases: Array<[AssistantPublicProposal["errorCode"], string]> = [
      ["proposal_stale", "assistant.proposalStale"],
      ["proposal_failed", "assistant.proposalFailed"],
      ["proposal_unknown_outcome", "assistant.proposalUnknownOutcome"],
      [null, "assistant.proposalFailed"],
    ];
    for (const [errorCode, key] of cases) {
      const markup = renderCard({ errorCode, status: "failed" });
      expect(markup).toContain(key);
      expect(markup).not.toContain("<button");
      expectNoIds(markup);
    }
  });

  test("rejected, expired and undone: only the label", () => {
    const cases: Array<[AssistantPublicProposal["status"], string]> = [
      ["rejected", "assistant.proposalRejected"],
      ["expired", "assistant.proposalExpired"],
      ["undone", "assistant.proposalUndone"],
    ];
    for (const [status, key] of cases) {
      const markup = renderCard({ status });
      expect(markup).toContain(key);
      expect(markup).not.toContain("<button");
      expectNoIds(markup);
    }
  });

  test("risk badges: irreversible and external warn, reversible does not; a settled card drops them", () => {
    const irreversible = renderCard({
      display: { action: "delete_collection", params: { name: "Old", sessions: 3 } },
      risk: "irreversible",
    });
    expect(irreversible).toContain("assistant.proposalIrreversible");
    expect(irreversible).toContain('data-variant="warning"');
    const external = renderCard({
      display: { action: "publish_share", params: { kind: "collection", resource: "Design" } },
      risk: "external",
    });
    expect(external).toContain("assistant.proposalExternal");
    const reversible = renderCard();
    expect(reversible).not.toContain("assistant.proposalIrreversible");
    expect(reversible).not.toContain("assistant.proposalExternal");
    expect(renderCard({ risk: "irreversible", status: "rejected" })).not.toContain("assistant.proposalIrreversible");
  });

  test("a share kind is translated by assistant.resource.<kind>", () => {
    const markup = renderCard({
      display: { action: "revoke_share", params: { kind: "project", resource: "Website" } },
      risk: "external",
    });
    expect(markup).toContain("assistant.proposal.revoke_share[kind=assistant.resource.project;resource=Website]");
  });

  test("a batch card shows the count only", () => {
    const markup = renderCard({
      display: { action: "move_sessions", params: { collection: "Design", count: 120 } },
      tool: "pinar.move_sessions",
    });
    expect(markup).toContain("assistant.proposal.move_sessions[collection=Design;count=120]");
    expectNoIds(markup);
  });

  // An update_preferences card: three changed preferences, plus a param no
  // preference has (the card never shows it).
  const PREFERENCE_PARAMS = {
    "captureDestination.from": "Checkout",
    "captureDestination.to": "",
    count: 3,
    "includeScreenshot.from": "on",
    "includeScreenshot.to": "off",
    "language.from": "",
    "language.to": "pt",
    "sensitiveQueryKeys.from": "secret_key",
    "sensitiveQueryKeys.to": "other_key",
  };

  test("update_preferences: one translated line per changed preference, old value then new", () => {
    // ARRANGE
    const display = { action: "update_preferences" as const, params: PREFERENCE_PARAMS };

    // ACT
    const markup = renderCard({ display, tool: "pinar.update_preferences" });

    // ASSERT
    expect(markup).toContain("assistant.proposal.update_preferences[");
    const list = elementByTestId(markup, "assistant-proposal-preferences");
    expect([...list.matchAll(/<li>(.*?)<\/li>/g)].map((match) => match[1])).toEqual([
      "assistant.preferenceChange[from=assistant.preferenceValue.collection[name=Checkout];label=assistant.preference.captureDestination;to=assistant.preferenceValue.serverDefault]",
      "assistant.preferenceChange[from=assistant.preferenceValue.on;label=assistant.preference.includeScreenshot;to=assistant.preferenceValue.off]",
      "assistant.preferenceChange[from=assistant.preferenceValue.automatic;label=assistant.preference.language;to=Português]",
    ]);
    expect(list).not.toContain("sensitiveQueryKeys");
    expect(list).not.toContain("secret_key");
    expectNoIds(markup);
  });

  test("update_preferences in English reads as labels and values, never raw JSON", () => {
    // ARRANGE
    const english: Translate = (key, values) => formatMessage(englishMessages[key], "en", values);

    // ACT
    const markup = renderToStaticMarkup(createElement(AssistantProposalCard, {
      errorKey: null,
      onAction: () => undefined,
      pending: false,
      proposal: cardProposal({ display: { action: "update_preferences", params: PREFERENCE_PARAMS }, tool: "pinar.update_preferences" }),
      t: english,
    }));

    // ASSERT
    const list = elementByTestId(markup, "assistant-proposal-preferences");
    const lines = [...list.matchAll(/<li>(.*?)<\/li>/g)].map((match) => match[1]);
    expect(lines).toEqual([
      "Capture destination: “Checkout” → Server default",
      "Include screenshot in agent copy: On → Off",
      "Language: Automatic → Português",
    ]);
    expect(markup).toContain("Change 3 preferences");
    expect(lines.join("")).not.toMatch(/[{}"]|&quot;/);
  });

  test("a card of another action has no preference list", () => {
    expect(renderCard()).not.toContain("assistant-proposal-preferences");
  });

  test("an action note renders as an alert under the state", () => {
    const markup = renderCard({}, { errorKey: "assistant.errorNetwork" });
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("assistant.errorNetwork");
  });
});

describe("proposal card countdown (injected clock and scheduler)", () => {
  const T0 = Date.parse("2026-10-17T12:00:00.000Z");
  const at = (ms: number) => new Date(T0 + ms).toISOString();

  afterEach(() => {
    setSystemTime();
  });

  /** Timers that only fire when the test moves the clock, in deadline order. */
  function manualClock() {
    let now = T0;
    let nextId = 0;
    const pending = new Map<number, { at: number; callback: () => void }>();
    const cleared: number[] = [];
    const scheduler: MinuteClockScheduler<number> = {
      clearTimeout: (timer) => {
        cleared.push(timer);
        pending.delete(timer);
      },
      now: () => now,
      setTimeout: (callback, delay) => {
        nextId += 1;
        pending.set(nextId, { at: now + delay, callback });
        return nextId;
      },
    };
    function advanceTo(target: number) {
      for (;;) {
        const due = [...pending]
          .filter(([, timer]) => timer.at <= target)
          .sort(([, left], [, right]) => left.at - right.at)[0];
        if (due === undefined) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].callback();
      }
      now = target;
    }
    return { advanceTo, cleared, pending, scheduler };
  }

  // The card as a re-render at `time` draws it: the hook reads Date.now().
  function renderAt(time: number, proposal: AssistantPublicProposal): string {
    setSystemTime(new Date(time));
    return renderToStaticMarkup(createElement(AssistantProposalCard, {
      errorKey: null,
      onAction: () => undefined,
      pending: false,
      proposal,
      t: tv,
    }));
  }

  // Mutation captured: a tick every whole minute from now (ignoring the minute
  // boundary) fires at +60 s instead of +30 s.
  test("expires in: the text changes when the minute turns, and the label goes at the deadline", () => {
    const proposal = cardProposal({ expiresAt: at(150_000) });
    const clock = manualClock();
    const renders: Array<{ markup: string; time: number }> = [];
    const cancel = watchMinutesLeft(
      proposalDeadline(proposal),
      () => renders.push({ markup: renderAt(clock.scheduler.now(), proposal), time: clock.scheduler.now() }),
      clock.scheduler,
    );
    expect(renderAt(T0, proposal)).toContain("assistant.proposalExpiresIn[minutes=3]");

    clock.advanceTo(T0 + 29_999);
    expect(renders).toEqual([]);
    clock.advanceTo(T0 + 30_000);
    expect(renders.map((render) => render.time)).toEqual([T0 + 30_000]);
    expect(renders[0].markup).toContain("assistant.proposalExpiresIn[minutes=2]");

    clock.advanceTo(T0 + 90_000);
    expect(renders.map((render) => render.time)).toEqual([T0 + 30_000, T0 + 90_000]);
    expect(renders[1].markup).toContain("assistant.proposalExpiresIn[minutes=1]");
    expect(renders[1].markup).toMatch(button("assistant.proposalConfirm", false));

    clock.advanceTo(T0 + 150_000);
    expect(renders.map((render) => render.time)).toEqual([T0 + 30_000, T0 + 90_000, T0 + 150_000]);
    expect(renders[2].markup).toContain("assistant.proposalExpired");
    expect(renders[2].markup).not.toContain("assistant.proposalExpiresIn");
    expect(renders[2].markup).not.toContain("<button");
    // Past the deadline nothing is scheduled any more.
    expect(clock.pending.size).toBe(0);
    clock.advanceTo(T0 + 3_600_000);
    expect(renders).toHaveLength(3);
    cancel();
  });

  // Mutation captured: counting an executed card down to its expiry instead of
  // its undo window, or ignoring the minute boundary.
  test("can undo: the minutes change when the minute turns, and Undo and its label go at the deadline", () => {
    const proposal = cardProposal({ executedAt: at(-60_000), status: "executed", undoExpiresAt: at(75_000) });
    const clock = manualClock();
    const renders: string[] = [];
    const cancel = watchMinutesLeft(
      proposalDeadline(proposal),
      () => renders.push(renderAt(clock.scheduler.now(), proposal)),
      clock.scheduler,
    );
    expect(renderAt(T0, proposal)).toContain("assistant.proposalUndoIn[minutes=2]");

    clock.advanceTo(T0 + 15_000);
    expect(renders).toHaveLength(1);
    expect(renders[0]).toContain("assistant.proposalUndoIn[minutes=1]");
    expect(renders[0]).toMatch(button("assistant.proposalUndo", false));

    clock.advanceTo(T0 + 74_999);
    expect(renders).toHaveLength(1);
    clock.advanceTo(T0 + 75_000);
    expect(renders).toHaveLength(2);
    expect(renders[1]).toContain("assistant.proposalExecuted");
    expect(renders[1]).not.toContain("assistant.proposalUndo");
    expect(renders[1]).not.toContain("<button");
    expect(clock.pending.size).toBe(0);
    cancel();
  });

  // Mutation captured: a cancel that does not clear the pending timer lets it tick.
  test("the unmount cancels the pending timer: no tick after it", () => {
    const clock = manualClock();
    let ticks = 0;
    const cancel = watchMinutesLeft(T0 + 150_000, () => {
      ticks += 1;
    }, clock.scheduler);
    const [timer] = [...clock.pending.keys()];
    expect(clock.pending.get(timer)?.at).toBe(T0 + 30_000);

    cancel();
    expect(clock.cleared).toEqual([timer]);
    expect(clock.pending.size).toBe(0);
    clock.advanceTo(T0 + 3_600_000);
    expect(ticks).toBe(0);
  });

  // Mutation captured: a cancel without clearTimeout, or the undo deadline read from expiresAt.
  test("a state change moves the deadline: the old timer is cancelled and only the new deadline counts", () => {
    // The hook's effect depends on proposalDeadline(proposal): each state
    // change below changes it, so the effect cleanup (the cancel) runs and a
    // new countdown starts for the new deadline.
    const clock = manualClock();
    let ticks: number[] = [];
    const onTick = () => {
      ticks.push(clock.scheduler.now());
    };
    const proposed = cardProposal({ expiresAt: at(150_000) });
    let cancel = watchMinutesLeft(proposalDeadline(proposed), onTick, clock.scheduler);
    const [proposedTimer] = [...clock.pending.keys()];

    // proposed → executing: no deadline, nothing scheduled.
    const executing = { ...proposed, status: "executing" as const };
    expect(proposalDeadline(executing)).toBeNull();
    cancel();
    cancel = watchMinutesLeft(proposalDeadline(executing), onTick, clock.scheduler);
    expect(clock.cleared).toEqual([proposedTimer]);
    expect(clock.pending.size).toBe(0);
    clock.advanceTo(T0 + 40_000);
    expect(ticks).toEqual([]);

    // executing → executed: the undo window is the new deadline.
    const executed = { ...proposed, executedAt: at(40_000), status: "executed" as const, undoExpiresAt: at(160_000) };
    expect(proposalDeadline(executed)).toBe(T0 + 160_000);
    cancel();
    cancel = watchMinutesLeft(proposalDeadline(executed), onTick, clock.scheduler);
    const [executedTimer] = [...clock.pending.keys()];
    expect(clock.pending.get(executedTimer)?.at).toBe(T0 + 100_000);

    // executed → undone: cancelled again; neither deadline ticks any more.
    const undone = { ...executed, status: "undone" as const };
    expect(proposalDeadline(undone)).toBeNull();
    cancel();
    cancel = watchMinutesLeft(proposalDeadline(undone), onTick, clock.scheduler);
    expect(clock.cleared).toEqual([proposedTimer, executedTimer]);
    expect(clock.pending.size).toBe(0);
    clock.advanceTo(T0 + 3_600_000);
    expect(ticks).toEqual([]);
    cancel();
  });

  // Mutation captured: re-arming after the tick without checking the cancel.
  test("a tick that cancels the countdown arms nothing", () => {
    const clock = manualClock();
    let ticks = 0;
    const cancel = watchMinutesLeft(T0 + 150_000, () => {
      ticks += 1;
      cancel();
    }, clock.scheduler);
    clock.advanceTo(T0 + 3_600_000);
    expect(ticks).toBe(1);
    expect(clock.pending.size).toBe(0);
  });

  // Mutation captured: the executed deadline read from expiresAt.
  test("proposalDeadline: the expiry while proposed, the undo window once executed, none otherwise", () => {
    const proposal = cardProposal({ expiresAt: at(60_000), undoExpiresAt: at(120_000) });
    expect(proposalDeadline(proposal)).toBe(T0 + 60_000);
    expect(proposalDeadline({ ...proposal, status: "executed" })).toBe(T0 + 120_000);
    expect(proposalDeadline({ ...proposal, status: "executed", undoExpiresAt: null })).toBeNull();
    expect(proposalDeadline({ ...proposal, expiresAt: "not a date" })).toBeNull();
    for (const status of ["executing", "undoing", "failed", "rejected", "expired", "undone"] as const) {
      expect(proposalDeadline({ ...proposal, status })).toBeNull();
    }
  });

  // Mutation captured: a fixed one-minute delay instead of the time to the next minute boundary.
  test("nextMinuteTick: the delay until the whole minutes left change; none at or past the deadline", () => {
    expect(nextMinuteTick(null, T0)).toBeNull();
    expect(nextMinuteTick(T0, T0)).toBeNull();
    expect(nextMinuteTick(T0 - 1, T0)).toBeNull();
    expect(nextMinuteTick(T0 + 1, T0)).toBe(1);
    expect(nextMinuteTick(T0 + 30_000, T0)).toBe(30_000);
    expect(nextMinuteTick(T0 + 60_000, T0)).toBe(60_000);
    expect(nextMinuteTick(T0 + 60_001, T0)).toBe(1);
    expect(nextMinuteTick(T0 + 150_000, T0)).toBe(30_000);
  });
});

describe("assistant messages with proposals and asks", () => {
  const ask = { options: ["Design", "Inbox"], question: "Which collection?" };

  test("data-proposal parts become cards above the assistant message; the panel state wins", () => {
    const proposed = cardProposal();
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [{
        id: "m1",
        parts: [
          { text: "I proposed the move.", type: "text" },
          { data: proposed, type: "data-proposal" },
          { data: cardProposal({ display: { action: "create_batch", params: { label: "QA" } }, id: "apr_SECONDCARDXXXXXXXXXXXX" }), type: "data-proposal" },
        ],
        role: "assistant",
      }],
      proposalStates: {
        [proposed.id]: {
          errorKey: null,
          pending: false,
          proposal: { ...proposed, status: "executed", undoExpiresAt: inMinutes(9.5) },
        },
      },
    }));
    // PIN-99: the cards sit above the whole answer bubble, whatever the
    // order of the parts that carried them. Both sides must exist: a
    // missing card or text is -1 and must not satisfy the order below.
    const cardPos = markup.indexOf("assistant.proposal.move_session");
    const textPos = markup.indexOf("I proposed the move.");
    expect(cardPos).toBeGreaterThanOrEqual(0);
    expect(textPos).toBeGreaterThanOrEqual(0);
    expect(cardPos).toBeLessThan(textPos);
    expect(markup).toContain("assistant.proposalExecuted");
    expect(markup).toContain("assistant.proposal.create_batch");
    expect(markup).toContain("assistant.proposalConfirm");
    expectNoIds(markup);
  });

  test("text, then a proposal, then more text while the turn is running: the card is above both text segments", () => {
    const proposed = cardProposal();
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      status: "streaming" as const,
      messages: [{
        id: "m1",
        parts: [
          { text: "I will move the session first.", type: "text" },
          { data: proposed, type: "data-proposal" },
          // Text that arrives after the proposal: it streams below the card.
          { text: "That completes the proposal.", type: "text" },
        ],
        role: "assistant",
      }],
    }));
    // Both the card and the two text segments must exist: a missing side
    // is -1 and must not satisfy the order comparisons below.
    const cardPos = markup.indexOf("assistant.proposal.move_session");
    const headPos = markup.indexOf("I will move the session first.");
    const tailPos = markup.indexOf("That completes the proposal.");
    expect(cardPos).toBeGreaterThanOrEqual(0);
    expect(headPos).toBeGreaterThanOrEqual(0);
    expect(tailPos).toBeGreaterThanOrEqual(0);
    expect(cardPos).toBeLessThan(headPos);
    expect(tailPos).toBeGreaterThan(cardPos);
    // The live work line still leads the answer while the turn runs.
    expect(markup).toContain('data-testid="assistant-working"');
    expectNoIds(markup);
  });

  test("a stored stopped answer with proposals keeps the card above the text, with the interrupted mark", () => {
    const proposed = cardProposal();
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [{
        id: "m1",
        metadata: { stopped: true },
        parts: [
          { text: "I proposed the move.", type: "text" },
          { data: proposed, type: "data-proposal" },
        ],
        role: "assistant",
      }],
    }));
    const cardPos = markup.indexOf("assistant.proposal.move_session");
    const textPos = markup.indexOf("I proposed the move.");
    expect(cardPos).toBeGreaterThanOrEqual(0);
    expect(textPos).toBeGreaterThanOrEqual(0);
    expect(cardPos).toBeLessThan(textPos);
    expect(markup).toContain('data-testid="assistant-interrupted"');
    expect(markup).toContain("assistant.proposalConfirm");
    expectNoIds(markup);
  });

  test("a restored message: the stored part order (text first, proposals after) still renders the card above", () => {
    const stored: AssistantMessage[] = [{
      ask: null,
      createdAt: "2026-11-08T12:00:01.000Z",
      errorCode: null,
      id: LEAK_IDS.messageId,
      role: "assistant",
      status: "final",
      text: "I proposed the move; the card is above this sentence.",
      threadId: LEAK_IDS.threadId,
    }];
    const restored = threadMessagesToUiMessages(stored, [cardProposal()]);
    // The restore path puts the text part before the proposal parts.
    expect(restored[0]?.parts[0]?.type).toBe("text");
    expect(restored[0]?.parts.at(-1)?.type).toBe("data-proposal");
    const markup = renderToStaticMarkup(createElement(AssistantMessages, { ...messageProps, messages: restored }));
    const cardPos = markup.indexOf("assistant.proposal.move_session");
    const textPos = markup.indexOf("I proposed the move;");
    expect(cardPos).toBeGreaterThanOrEqual(0);
    expect(textPos).toBeGreaterThanOrEqual(0);
    expect(cardPos).toBeLessThan(textPos);
    expect(markup).toContain("assistant.proposalConfirm");
    expectNoIds(markup);
  });

  test("a message without proposals renders the bubble and no card container", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [{ id: "m1", parts: [{ text: "No actions needed.", type: "text" }], role: "assistant" }],
    }));
    expect(markup).toContain('data-slot="bubble"');
    expect(markup).toContain("No actions needed.");
    expect(markup).not.toContain('data-testid="assistant-proposal"');
  });

  test("a card-only message renders the card without a text bubble", () => {
    const proposed = cardProposal();
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [{ id: "m1", parts: [{ data: proposed, type: "data-proposal" }], role: "assistant" }],
    }));
    expect(markup).toContain('data-testid="assistant-proposal"');
    expect(markup).toContain("assistant.proposal.move_session");
    expect(markup).not.toContain('data-slot="bubble"');
    expectNoIds(markup);
  });

  test("a pending entry disables the card's buttons", () => {
    const proposed = cardProposal();
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [{ id: "m1", parts: [{ data: proposed, type: "data-proposal" }], role: "assistant" }],
      proposalStates: { [proposed.id]: { errorKey: null, pending: true, proposal: null } },
    }));
    expect(markup).toMatch(button("assistant.proposalConfirm", true));
  });

  test("a data-ask keeps the question text in the thread; the options live in the step card", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [
        { id: "m1", parts: [{ text: "Move it", type: "text" }], role: "user" },
        { id: "m2", parts: [{ data: ask, type: "data-ask" }], role: "assistant" },
      ],
    }));
    expect(markup).toContain("Which collection?");
    expect(markup).not.toMatch(button("Design", false));
    expect(markup).not.toMatch(button("Inbox", false));
    expect(markup).not.toContain("assistant-ask-card");
  });

  test("while a turn is in flight the thread has no ask option buttons", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      status: "streaming" as const,
      messages: [{ id: "m2", parts: [{ data: ask, type: "data-ask" }], role: "assistant" }],
    }));
    expect(markup).not.toMatch(button("Design", true));
    expect(markup).not.toMatch(button("Inbox", true));
  });

  test("the question text survives a later answer; no inline options anywhere", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [
        { id: "m2", parts: [{ data: ask, type: "data-ask" }], role: "assistant" },
        { id: "m3", parts: [{ text: "Design", type: "text" }], role: "user" },
      ],
    }));
    expect(markup).toContain("Which collection?");
    // The only button left is the scroller's "go to the end".
    expect(markup.match(/<button\b/g)?.length).toBe(1);
    expect(markup).toContain('data-testid="assistant-scroll-to-end"');
    expect(markup).not.toContain('aria-label="Which collection?"');
    expect(markup).not.toMatch(/<button[^>]*>Design<\/button>/);
    expect(markup).not.toMatch(/<button[^>]*>Inbox<\/button>/);
  });

  test("a stored question (text part plus ask) shows the question once, without an inline group", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: [{
        id: "m2",
        parts: [{ text: "Which collection?", type: "text" }, { data: ask, type: "data-ask" }],
        role: "assistant",
      }],
    }));
    expect(markup).not.toContain('aria-label="Which collection?"');
    expect(markup).not.toMatch(button("Inbox", false));
    expect(markup.match(/Which collection\?/g)).toHaveLength(1);
  });
  for (const [format, text] of [
    ["emphasis", "I have one detail. Which **collection**?"],
    ["link", "I have one detail. Which [collection](https://example.test/)?"],
    ["code", "I have one detail. Which `collection`?"],
    ["heading, case and whitespace", "I have one detail.\n\n### WHICH   collection?"],
    ["strikethrough", "Which ~~collection~~?"],
  ]) {
    test(`a question already visible in Markdown ${format} appears once`, () => {
      const markup = renderToStaticMarkup(createElement(AssistantMessages, {
        ...messageProps,
        messages: [{
          id: "m2",
          parts: [{ text, type: "text" }, { data: ask, type: "data-ask" }],
          role: "assistant",
        }],
      }));
      const visibleText = markup.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").toLowerCase();
      expect(visibleText.match(/which collection\?/g)).toHaveLength(1);
    });
  }

});

/** The card-state map of the test panel and every write the actions made to it. */
interface PanelCardStates {
  states: AssistantProposalCardStates;
  writes: AssistantProposalCardStates[];
}

describe("a card action answer from an earlier conversation generation", () => {
  // Review rev-f2 P2, the scenario of its probe through the real conversation
  // switch (openAssistantConversation bumps the generation) and the real
  // action client (fetch stubbed): the panel resets the card states on every
  // switch, exactly as AssistantPanel does.
  const originalFetch = globalThis.fetch;
  const threadA = LEAK_IDS.threadId;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function threadDetail(threadId: string, proposals: AssistantPublicProposal[]): AssistantThreadDetail {
    return {
      messages: [
        { ask: null, createdAt: "2026-10-17T12:00:00.000Z", errorCode: null, id: `amg_${threadId}_1`, role: "user", status: "final", text: "move it", threadId },
        { ask: null, createdAt: "2026-10-17T12:00:01.000Z", errorCode: null, id: LEAK_IDS.messageId, role: "assistant", status: "final", text: "Proposed.", threadId },
      ],
      proposals,
      thread: { createdAt: "2026-10-17T12:00:00.000Z", id: threadId, title: threadId, updatedAt: "2026-10-17T12:00:01.000Z" },
    };
  }

  /** The panel pieces: its conversation store, its card-state map and the action store over both. */
  function panel() {
    const hooks: AssistantConversationHooks = { generation: { current: 0 } };
    const conversations: AssistantConversationStore = {
      current: createAssistantConversation({ chatId: "assistant:new:0", generation: 0, hooks, messages: [], threadId: null }),
      hooks,
      newThreadCountRef: { current: 0 },
      requestedThreadRef: { current: null },
    };
    const state: PanelCardStates = { states: {}, writes: [] };
    const actions: AssistantProposalActionStore = {
      generation: hooks.generation,
      inFlight: new Set<string>(),
      setProposalStates: (update) => {
        state.states = update(state.states);
        state.writes.push(state.states);
      },
    };
    async function open(id: string, detail: AssistantThreadDetail): Promise<AssistantConversation> {
      const result = await openAssistantConversation(conversations, id, async () => detail);
      if (result.kind !== "switched") throw new Error(`open ${id}: ${result.kind}`);
      conversations.current = result.conversation;
      state.states = {};
      return result.conversation;
    }
    function cards(conversation: AssistantConversation): string {
      return renderToStaticMarkup(createElement(AssistantMessages, {
        ...messageProps,
        messages: conversation.chat.messages,
        proposalStates: state.states,
        t: tv,
      }));
    }
    return { actions, cards, conversations, open, state };
  }

  /** The POST of the action stays pending until the test settles it. */
  function pendingPost() {
    const posts: string[] = [];
    let reject: (error: Error) => void = () => undefined;
    let resolve: (response: Response) => void = () => undefined;
    globalThis.fetch = Object.assign(
      (input: Parameters<typeof fetch>[0]) => {
        posts.push(String(input));
        return new Promise<Response>((settleResolve, settleReject) => {
          reject = settleReject;
          resolve = settleResolve;
        });
      },
      { preconnect: originalFetch.preconnect },
    );
    const settle = {
      fail: (error: Error) => reject(error),
      succeed: (response: Response) => resolve(response),
    };
    return { posts, settle };
  }

  // Mutation captured: without the generation check (the e18472b handler) the
  // late failure writes the proposed proposal and the network note back.
  test("pending confirm → switch to B → reopen A with the executed GET → the late POST fails: Done with Undo stays", async () => {
    const proposed = cardProposal();
    const executed = cardProposal({ executedAt: inMinutes(0), status: "executed", undoExpiresAt: inMinutes(9.5) });
    const { actions, cards, open, state } = panel();
    const { posts, settle } = pendingPost();

    const a = await open(threadA, threadDetail(threadA, [proposed]));
    const action = applyAssistantProposalAction(actions, "confirm", proposed);
    expect(posts).toEqual([`/api/assistant/proposals/${proposed.id}/confirm`]);
    expect(cards(a)).toMatch(button("assistant.proposalConfirm", true));

    await open("ath_B", threadDetail("ath_B", []));
    const reopened = await open(threadA, threadDetail(threadA, [executed]));
    const before = cards(reopened);
    expect(before).toContain("assistant.proposalExecuted");
    expect(before).toMatch(button("assistant.proposalUndo", false));
    expect(before).not.toContain("assistant.proposalConfirm");

    // The write committed, then the connection broke before the answer.
    settle.fail(new TypeError("Failed to fetch"));
    await action;

    const after = cards(reopened);
    expect(after).toContain("assistant.proposalExecuted");
    expect(after).toMatch(button("assistant.proposalUndo", false));
    expect(after).toContain("assistant.proposalUndoIn[minutes=10]");
    expect(after).not.toContain("assistant.proposalConfirm");
    expect(after).not.toContain("assistant.proposalReject");
    expect(after).not.toContain("assistant.errorNetwork");
    expect(after).not.toContain('role="alert"');
    // Only the pending write ever happened; the late answer wrote nothing.
    expect(state.writes).toHaveLength(1);
    expect(state.states).toEqual({});
    expect(actions.inFlight.size).toBe(0);
    expect(posts).toHaveLength(1);
  });

  // Mutation captured: without the generation check the late answer is written.
  test("a late success after starting a new conversation is dropped too", async () => {
    const proposed = cardProposal();
    const { actions, conversations, open, state } = panel();
    const { settle } = pendingPost();

    await open(threadA, threadDetail(threadA, [proposed]));
    const action = applyAssistantProposalAction(actions, "confirm", proposed);
    conversations.current = await startAssistantConversation(conversations);
    state.states = {};

    settle.succeed(new Response(JSON.stringify({ proposal: { ...proposed, status: "executed" } }), {
      headers: { "content-type": "application/json" },
      status: 200,
    }));
    await action;
    expect(state.writes).toHaveLength(1);
    expect(state.states).toEqual({});
    expect(actions.inFlight.size).toBe(0);
  });

  // Mutation captured: a check that drops every answer leaves the card pending.
  test("control: without a switch the same network failure keeps the proposal and shows the note", async () => {
    const proposed = cardProposal();
    const { actions, cards, open, state } = panel();
    const { settle } = pendingPost();

    const a = await open(threadA, threadDetail(threadA, [proposed]));
    const action = applyAssistantProposalAction(actions, "confirm", proposed);
    settle.fail(new TypeError("Failed to fetch"));
    await action;

    expect(state.writes).toHaveLength(2);
    expect(state.states).toEqual({
      [proposed.id]: { errorKey: "assistant.errorNetwork", pending: false, proposal: proposed },
    });
    const markup = cards(a);
    expect(markup).toMatch(button("assistant.proposalConfirm", false));
    expect(markup).toContain("assistant.errorNetwork");
    expect(actions.inFlight.size).toBe(0);
  });

  // Mutation captured: without the in-flight check the second click sends a second POST.
  test("control: a second click while the action is in flight sends no second POST", async () => {
    const proposed = cardProposal();
    const { actions, open } = panel();
    const { posts, settle } = pendingPost();

    await open(threadA, threadDetail(threadA, [proposed]));
    const first = applyAssistantProposalAction(actions, "confirm", proposed);
    await applyAssistantProposalAction(actions, "confirm", proposed);
    expect(posts).toHaveLength(1);
    settle.fail(new TypeError("Failed to fetch"));
    await first;
    expect(actions.inFlight.size).toBe(0);
  });
});

describe("assistant composer", () => {
  test("idle shows the send action; while a turn is in flight it becomes stop", () => {
    const idle = renderToStaticMarkup(createElement(AssistantComposer, {
      busy: false,
      onSend: () => undefined,
      onStop: () => undefined,
      t,
    }));
    expect(idle).toContain("assistant.placeholder");
    expect(idle).toContain("assistant.send");
    expect(idle).not.toContain("assistant.stop");

    const streaming = renderToStaticMarkup(createElement(AssistantComposer, {
      busy: true,
      onSend: () => undefined,
      onStop: () => undefined,
      t,
    }));
    expect(streaming).toContain("assistant.stop");
    expect(streaming).not.toContain("assistant.send");
  });
});

describe("assistant thread list", () => {
  const thread = {
    createdAt: "2026-10-01T12:00:00.000Z",
    id: "ath_1",
    title: "About the pins",
    updatedAt: "2026-10-02T12:00:00.000Z",
  };

  test("an empty list shows the no-threads note", () => {
    const markup = renderToStaticMarkup(createElement(AssistantThreadList, {
      activeThreadId: null,
      language: "en",
      onDelete: () => undefined,
      onOpen: () => undefined,
      t,
      threads: [],
    }));
    expect(markup).toContain("assistant.noThreads");
    expect(markup).not.toContain("assistant.deleteThread");
  });

  test("items show title, session-style date and the delete action with its aria-label", () => {
    const markup = renderToStaticMarkup(createElement(AssistantThreadList, {
      activeThreadId: "ath_1",
      language: "en",
      onDelete: () => undefined,
      onOpen: () => undefined,
      t,
      threads: [thread],
    }));
    expect(markup).toContain("About the pins");
    expect(markup).toContain("assistant.deleteThread");
    expect(markup).toContain("aria-label=\"assistant.deleteThread\"");
    // The same session date helper the app uses elsewhere (formatSessionDate).
    expect(markup).toContain(
      new Date(thread.updatedAt).toLocaleString("en", {
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
      }),
    );
  });

  test("the active row is marked by background only; the trash sits inside that row", () => {
    const markup = renderToStaticMarkup(createElement(AssistantThreadList, {
      activeThreadId: "ath_1",
      language: "en",
      onDelete: () => undefined,
      onOpen: () => undefined,
      t,
      threads: [thread],
    }));
    expect(markup).not.toContain('data-icon="check"');
    const rows = markup.match(/<li[^>]*data-testid="assistant-thread-row"[^>]*>[\s\S]*?<\/li>/g) ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/class="[^"]* bg-muted(?:"| )/);
    expect(rows[0]).toContain('aria-current="true"');
    expect(rows[0]).toContain('aria-label="assistant.deleteThread"');
    expect(rows[0]).toContain('data-icon="trash-2"');
    // The open action and the delete action are two separate buttons.
    expect(rows[0]!.match(/<button/g) ?? []).toHaveLength(2);
    expect(markup.match(/<button/g) ?? []).toHaveLength(3); // back, open, delete
  });

  test("the trash has its own hover surface, distinct from the row's muted background", () => {
    const markup = renderToStaticMarkup(createElement(AssistantThreadList, {
      activeThreadId: "ath_1",
      language: "en",
      onDelete: () => undefined,
      onOpen: () => undefined,
      t,
      threads: [thread],
    }));
    const trash = markup.match(/<button[^>]*data-testid="assistant-thread-delete"[^>]*>/)?.[0] ?? "";
    expect(trash).toContain('aria-label="assistant.deleteThread"');
    const classes = (trash.match(/class="([^"]*)"/)?.[1] ?? "").split(/\s+/);
    expect(classes).toContain("hover:bg-input");
    expect(classes).toContain("dark:hover:bg-input");
    // The ghost hover (muted) would vanish over the muted row.
    expect(classes).not.toContain("hover:bg-muted");
    expect(classes).not.toContain("dark:hover:bg-muted/50");
  });

  test("inactive rows keep the same full-row hover background", () => {
    const markup = renderToStaticMarkup(createElement(AssistantThreadList, {
      activeThreadId: "ath_other",
      language: "en",
      onDelete: () => undefined,
      onOpen: () => undefined,
      t,
      threads: [thread],
    }));
    const row = markup.match(/<li[^>]*data-testid="assistant-thread-row"[^>]*>/)?.[0] ?? "";
    expect(row).toContain("hover:bg-muted");
    expect(row).toContain("focus-within:bg-muted");
    expect(row).not.toContain('aria-current="true"');
    expect(markup).toContain('aria-label="assistant.deleteThread"');
  });
});

describe("assistant toggle", () => {
  test("the button exposes the panel expansion state (aria-expanded) open and closed", () => {
    const base = { setOpen: () => undefined, toggle: () => undefined };
    const closed = renderToStaticMarkup(createElement(
      AssistantPanelContext.Provider,
      { value: { open: false, ...base } },
      createElement(AssistantToggle),
    ));
    expect(closed).toContain('aria-expanded="false"');
    const opened = renderToStaticMarkup(createElement(
      AssistantPanelContext.Provider,
      { value: { open: true, ...base } },
      createElement(AssistantToggle),
    ));
    expect(opened).toContain('aria-expanded="true"');
  });
});

describe("assistant turn error note (F4/S2 credits)", () => {
  test("a 402 shows the balance, the price and a link to buy credits, without retry", async () => {
    const { AssistantTurnErrorNote } = await import("./AssistantPanel");
    const markup = renderToStaticMarkup(createElement(AssistantTurnErrorNote, {
      error: { credits: { balance: 2, required: 3 }, key: "assistant.errorNoCredits" },
      onRetry: () => {},

      t: tv,
    }));
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("assistant.errorNoCredits[count=2;required=3]");
    expect(markup).toContain('href="/pricing"');
    expect(markup).toContain("assistant.buyCredits");
    expect(markup).not.toContain("assistant.retry");
  });

  test("a 402 without a readable balance still links to /pricing with the generic note", async () => {
    const { AssistantTurnErrorNote } = await import("./AssistantPanel");
    const markup = renderToStaticMarkup(createElement(AssistantTurnErrorNote, {
      error: { credits: null, key: "assistant.errorNoCredits" },
      onRetry: () => {},

      t: tv,
    }));
    expect(markup).toContain("viewer.aiNoCredits");
    expect(markup).toContain('href="/pricing"');
  });

  test("any other failure keeps the retry action and no pricing link", async () => {
    const { AssistantTurnErrorNote } = await import("./AssistantPanel");
    const markup = renderToStaticMarkup(createElement(AssistantTurnErrorNote, {
      error: { credits: null, key: "assistant.errorRateLimited" },
      onRetry: () => {},

      t: tv,
    }));
    expect(markup).toContain("assistant.errorRateLimited");
    expect(markup).toContain("assistant.retry");
    expect(markup).not.toContain("/pricing");
  });
});

describe("assistant panel states", () => {
  test("not_configured: the note and the AI-settings action, no composer", () => {
    const markup = renderToStaticMarkup(createElement(AssistantPanel, {
      language: "en",
      status: { available: false, reason: "not_configured", surface: "local" },
      t,
    }));
    expect(markup).toContain("assistant.notConfigured");
    expect(markup).toContain("assistant.openSettings");
    expect(markup).not.toContain("assistant.placeholder");
  });

  test("requires_pro: the note and the /plans link action, no composer", () => {
    const markup = renderToStaticMarkup(createElement(AssistantPanel, {
      language: "en",
      status: { available: false, reason: "requires_pro", surface: "cloud" },
      t,
    }));
    expect(markup).toContain("assistant.requiresPro");
    expect(markup).toContain("assistant.seePlans");
    expect(markup).toContain('href="/pricing"');
    expect(markup).not.toContain("assistant.placeholder");
  });

  test("available without messages: the empty state, the read-only note and the composer", () => {
    const markup = renderToStaticMarkup(createElement(AssistantPanel, {
      language: "en",
      status: { available: true, reason: null, surface: "local" },
      t,
    }));
    expect(markup).toContain("assistant.empty");
    expect(markup).toContain("assistant.readOnlyNote");
    expect(markup).toContain("assistant.placeholder");
  });

  test("available with messages: the thread content renders in the panel", () => {
    // A preloaded conversation is loaded with setMessages (effect-driven), so
    // the static render covers the states above; this case asserts the panel
    // header actions the conversation depends on.
    const markup = renderToStaticMarkup(createElement(AssistantPanel, {
      language: "en",
      status: { available: true, reason: null, surface: "local" },
      t,
    }));
    expect(markup).toContain("assistant.title");
    expect(markup).toContain("assistant.newThread");
    expect(markup).toContain("assistant.history");
    expect(markup).toContain("assistant.close");
  });
});

describe("assistant turn error note (typed final error)", () => {
  const terminal = (code: string, phase: string) => new Error(JSON.stringify({ code, phase, retryable: true }));

  test("each code and phase of the terminal has its own message key", async () => {
    const { assistantTurnErrorFromChatError } = await import("./AssistantPanel");
    const cases: Array<[Error, string]> = [
      [terminal("ASSISTANT_TURN_TIMEOUT", "inactivity"), "assistant.errorTimeoutInactivity"],
      [terminal("ASSISTANT_TURN_TIMEOUT", "attempt"), "assistant.errorTimeoutLimit"],
      [terminal("ASSISTANT_TURN_TIMEOUT", "turn"), "assistant.errorTimeoutLimit"],
      [terminal("ASSISTANT_TURN_INCOMPLETE", "model"), "assistant.errorIncomplete"],
      [terminal("ASSISTANT_STREAM_FAILED", "model"), "assistant.errorFailed"],
      [terminal("ASSISTANT_STREAM_FAILED", "tool"), "assistant.errorFailed"],
      // The 504 before the stream: the transport puts the JSON body in the message.
      [new Error(JSON.stringify({ code: "ASSISTANT_TURN_TIMEOUT", error: "The assistant took too long to answer", phase: "turn", retryable: true })), "assistant.errorTimeoutLimit"],
      // The older plain codes still map as before.
      [new Error("ASSISTANT_TURN_TIMEOUT"), "assistant.errorTimeout"],
    ];
    for (const [error, key] of cases) {
      expect(assistantTurnErrorFromChatError(error)).toEqual({ credits: null, key: key as never });
    }
  });

  test("a timeout note shows its message and the retry action", async () => {
    const { AssistantTurnErrorNote, assistantTurnErrorFromChatError } = await import("./AssistantPanel");
    let retried = 0;
    const markup = renderToStaticMarkup(createElement(AssistantTurnErrorNote, {
      error: assistantTurnErrorFromChatError(terminal("ASSISTANT_TURN_TIMEOUT", "inactivity")),
      onRetry: () => {
        retried += 1;
      },

      t,
    }));
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("assistant.errorTimeoutInactivity");
    expect(markup).toContain("assistant.retry");
    expect(retried).toBe(0);
  });

  test("every new key has a message in the seven languages", async () => {
    for (const language of ["de", "en", "es", "fr", "ja", "pt", "zh"]) {
      const messages = (await import(`@/lib/ui-locales/${language}.ts`)).default as Record<string, string>;
      for (const key of ["assistant.errorTimeoutInactivity", "assistant.errorTimeoutLimit"]) {
        expect(typeof messages[key]).toBe("string");
        expect(messages[key].length).toBeGreaterThan(0);
      }
    }
  });
});

describe("assistant toggle variant", () => {
  test("the header button is the ghost variant, exposing the panel expansion state", () => {
    // The open-state highlight is the variant's own aria-expanded:bg-muted
    // from the kit's Button; the toggle no longer overrides it with a
    // transparent background. The real computed-background difference is
    // asserted in the e2e (tests/e2e/workspace/assistant.e2e.test.ts).
    const base = { setOpen: () => undefined, toggle: () => undefined };
    for (const open of [false, true]) {
      const markup = renderToStaticMarkup(createElement(
        AssistantPanelContext.Provider,
        { value: { open, ...base } },
        createElement(AssistantToggle),
      ));
      expect(markup).toContain('variant="ghost"');
      expect(markup).toContain(`aria-expanded="${open}"`);
    }
  });
});

// The Skia's behavior on the Pinar panel (skedly skia-message-list.tsx,
// skia-trace.tsx, skia-chat-ready.tsx and use-slow-flag.ts).
const {
  ASSISTANT_SLOW_WORKING_MS,
  assistantCollapsedTraces,
  assistantInterruptedMessageId,
  groupAssistantTraceSteps,
  assistantStepLabel,
  assistantTurnProgressKey,
  assistantTurnTraceSteps,
  assistantWorkingState,
  watchSlowFlag,
} = await import("./assistant-trace");
const { AssistantCollapsedTrace, AssistantLiveTrace, AssistantTraceStepList } = await import("./AssistantTrace");

type TestMessage = Parameters<typeof AssistantMessages>[0]["messages"][number];

function userMessage(id: string, text: string): TestMessage {
  return { id, parts: [{ text, type: "text" }], role: "user" };
}

function toolPart(toolCallId: string, toolName: string, state: string) {
  return {
    input: { query: "SECRET_ARGUMENT" },
    ...(state === "output-available" ? { output: { rows: ["SECRET_OUTPUT"] } } : {}),
    ...(state === "output-error" ? { errorText: "SECRET_ERROR_TEXT" } : {}),
    state,
    toolCallId,
    toolName,
    type: "dynamic-tool",
  } as unknown as TestMessage["parts"][number];
}

function renderMessages(messages: TestMessage[], extra: Partial<Parameters<typeof AssistantMessages>[0]> = {}): string {
  return renderToStaticMarkup(createElement(AssistantMessages, { ...messageProps, messages, ...extra }));
}

describe("assistant live Trace (only while the chat works)", () => {
  const turn: TestMessage[] = [
    userMessage("u1", "?"),
    { id: "a1", parts: [toolPart("c1", "pinar_list_projects", "input-available")], role: "assistant" },
  ];

  // Mutation captured: assistantWorkingState without the status check shows
  // the live Trace of a turn that already ended (ready, error).
  test("submitted and streaming show it; ready and error never do, even with a tool part left without output", () => {
    for (const status of ["submitted", "streaming"] as const) {
      const markup = renderMessages(turn, { status });
      expect(markup).toContain('data-testid="assistant-trace"');
      expect(markup).toContain("assistant.step.list_projects");
    }
    for (const status of ["ready", "error"] as const) {
      const markup = renderMessages(turn, { status });
      expect(markup).not.toContain('data-testid="assistant-trace"');
      expect(markup).not.toContain('data-testid="assistant-working"');
      expect(markup).not.toContain("animate-spin");
      expect(assistantWorkingState(status, turn)).toBeNull();
    }
  });

  test("before any answer the Trace sits where the answer will appear, with the phase as its title", () => {
    const waiting = renderMessages([userMessage("u1", "?")], { status: "submitted" });
    // Its own start-aligned message right after the question, in the thread
    // content, holding the working Trace with the phase as its title.
    expect(waiting).toMatch(
      /data-slot="conversation-content"(?:(?!data-slot="message").)*data-slot="message" data-align="end"(?:(?!data-slot="message").)*data-slot="message" data-align="start"(?:(?!data-slot="message").)*data-testid="assistant-working"/,
    );
    expect(elementByTestId(waiting, "assistant-working")).toContain("assistant.phaseThinking");
    expect(renderMessages([userMessage("u1", "?")], { status: "ready" })).not.toContain("assistant.phaseThinking");
  });

  test("the title follows the phase: the running step, then analyzing, then writing", () => {
    expect(assistantWorkingState("streaming", turn)).toBe("tool");
    const analyzing = renderMessages([
      userMessage("u1", "?"),
      { id: "a1", parts: [toolPart("c1", "pinar_list_projects", "output-available")], role: "assistant" },
    ], { status: "streaming" });
    expect(analyzing).toContain("assistant.phaseAnalyzing");
    const writing = renderMessages([
      userMessage("u1", "?"),
      { id: "a1", parts: [toolPart("c1", "pinar_list_projects", "output-available"), { text: "You have", type: "text" }], role: "assistant" },
    ], { status: "streaming" });
    expect(writing).toContain("assistant.phaseWriting");
  });

  test("a done step has the check, a failed one the alert and \"not completed\"; never the name, arguments, output or error text", () => {
    const markup = renderMessages([
      userMessage("u1", "?"),
      {
        id: "a1",
        parts: [
          toolPart("c1", "pinar_list_projects", "output-available"),
          toolPart("c2", "pinar_get_session_markdown", "output-error"),
          toolPart("c3", "pinar_pins_search", "input-available"),
        ],
        role: "assistant",
      },
    ], { status: "streaming" });
    expect(markup).toMatch(/data-status="done"[^>]*>(?:(?!data-status).)*data-icon="check"/);
    expect(markup).toMatch(/data-status="error"[^>]*>(?:(?!data-status).)*data-icon="circle-alert"(?:(?!data-status).)*assistant\.stepFailed/);
    expect(markup).toMatch(/data-status="running"[^>]*>(?:(?!data-status=").)*animate-spin(?:(?!data-status=").)*assistant\.step\.pins_search/);
    for (const leak of ["pinar_", "SECRET_ARGUMENT", "SECRET_OUTPUT", "SECRET_ERROR_TEXT"]) {
      expect(markup).not.toContain(leak);
    }
  });

  test("the model's reasoning is never shown", () => {
    const markup = renderMessages([
      userMessage("u1", "?"),
      { id: "a1", parts: [{ state: "done", text: "SECRET_REASONING", type: "reasoning" }, { text: "Answer", type: "text" }], role: "assistant" },
    ] as TestMessage[], { status: "streaming" });
    expect(markup).toContain("Answer");
    expect(markup).not.toContain("SECRET_REASONING");
  });

  test("each Pinar tool has its label; a write prepares a proposal; ask is no step; anything else is \"Consultando…\"", () => {
    expect(assistantStepLabel("pinar_list_sessions")).toBe("assistant.step.list_sessions");
    expect(assistantStepLabel("pinar_get_pin")).toBe("assistant.step.get_pin");
    expect(assistantStepLabel("pinar_pins_search")).toBe("assistant.step.pins_search");
    expect(assistantStepLabel("pinar_execute")).toBe("assistant.step.execute");
    expect(assistantStepLabel("pinar_move_sessions")).toBe("assistant.step.propose");
    expect(assistantStepLabel("pinar_delete_project")).toBe("assistant.step.propose");
    expect(assistantStepLabel("pinar_ask")).toBeNull();
    expect(assistantStepLabel("pinar_not_a_tool")).toBe("assistant.working");
    const fallback = renderMessages([
      userMessage("u1", "?"),
      { id: "a1", parts: [toolPart("c1", "pinar_not_a_tool", "input-available")], role: "assistant" },
    ], { status: "streaming" });
    expect(fallback).toContain("assistant.working");
  });

  test("a pinar_execute step has a localized label in every language, never its script, arguments or data", async () => {
    const executePart = (toolCallId: string, state: string) => ({
      input: { js: "SECRET_SCRIPT" },
      ...(state === "output-available" ? { output: { data: "SECRET_DATA" } } : {}),
      state,
      toolCallId,
      toolName: "pinar_execute",
      type: "dynamic-tool",
    }) as unknown as TestMessage["parts"][number];
    const executing: TestMessage[] = [
      userMessage("u1", "?"),
      {
        id: "a1",
        parts: [executePart("c1", "input-available"), executePart("c2", "output-available")],
        role: "assistant",
      },
    ];
    const steps = assistantTurnTraceSteps(executing);
    expect(steps).toEqual([
      { id: "a1:c1", label: "assistant.step.execute", status: "running" },
      { id: "a1:c2", label: "assistant.step.execute", status: "done" },
    ]);
    const labels: Record<string, string> = {
      de: "Daten werden analysiert",
      en: "Analyzing the data",
      es: "Analizando los datos",
      fr: "Analyse des données",
      ja: "データを分析中",
      pt: "Analisando os dados",
      zh: "正在分析数据",
    };
    for (const [language, label] of Object.entries(labels)) {
      const messages = (await import(`@/lib/ui-locales/${language}.ts`)).default as Record<string, string>;
      const translate: Translate = (key) => messages[key] ?? key;
      // The running and done steps share the same line: spinner, then check.
      const markup = renderToStaticMarkup(createElement(AssistantLiveTrace, {
        current: "assistant.working",
        description: null,
        steps,
        t: translate,
      }));
      expect(markup.split(label)).toHaveLength(3);
      expect(markup).toMatch(/data-status="running"(?:(?!data-status=").)*animate-spin/);
      expect(markup).toMatch(/data-status="done"(?:(?!data-status=").)*data-icon="check"/);
      for (const leak of ["pinar_execute", "SECRET_SCRIPT", "SECRET_DATA"]) {
        expect(markup).not.toContain(leak);
      }
    }
  });

  test("a failed pinar_execute step renders as failed, never as done", () => {
    const executePart = (toolCallId: string, state: string) => ({
      input: { js: "SECRET_SCRIPT" },
      ...(state === "output-error" ? { errorText: "SECRET_ERROR_TEXT" } : {}),
      state,
      toolCallId,
      toolName: "pinar_execute",
      type: "dynamic-tool",
    }) as unknown as TestMessage["parts"][number];
    const failed = [
      userMessage("u1", "?"),
      { id: "a1", parts: [executePart("c1", "output-error")], role: "assistant" },
    ] as TestMessage[];
    expect(assistantTurnTraceSteps(failed)).toEqual([
      { id: "a1:c1", label: "assistant.step.execute", status: "error" },
    ]);
    const markup = renderToStaticMarkup(createElement(AssistantLiveTrace, {
      current: "assistant.working",
      description: null,
      steps: assistantTurnTraceSteps(failed),
      t,
    }));
    expect(markup).toMatch(/data-status="error"(?:(?!data-status=").)*data-icon="circle-alert"/);
    expect(markup).toContain("assistant.stepFailed");
    for (const leak of ["pinar_execute", "SECRET_SCRIPT", "SECRET_ERROR_TEXT"]) {
      expect(markup).not.toContain(leak);
    }
  });

  test("consecutive steps with the same label and status render one row with a muted count", () => {
    const steps = [
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `a:c${index}`, label: "assistant.step.list_sessions" as const, status: "done" as const,
      })),
      { id: "a:running", label: "assistant.step.list_sessions" as const, status: "running" as const },
      { id: "a:pins", label: "assistant.step.list_pins" as const, status: "done" as const },
      ...Array.from({ length: 2 }, (_, index) => ({
        id: `a:again${index}`, label: "assistant.step.list_sessions" as const, status: "done" as const,
      })),
    ];
    const groups = groupAssistantTraceSteps(steps);
    expect(groups.map(({ label, status, count }) => ({ label, status, count }))).toEqual([
      { count: 12, label: "assistant.step.list_sessions", status: "done" },
      { count: 1, label: "assistant.step.list_sessions", status: "running" },
      { count: 1, label: "assistant.step.list_pins", status: "done" },
      { count: 2, label: "assistant.step.list_sessions", status: "done" },
    ]);
    const live = renderToStaticMarkup(createElement(AssistantLiveTrace, {
      current: "assistant.working", description: null, steps, t,
    }));
    // The collapsed trace renders the same step list; SSR keeps its closed
    // content unmounted, so render the shared list directly for its rows.
    const collapsedSteps = renderToStaticMarkup(createElement(AssistantTraceStepList, { steps, t }));
    const collapsed = renderToStaticMarkup(createElement(AssistantCollapsedTrace, { steps, t }));
    expect(collapsed).toContain('data-testid="assistant-trace-toggle"');
    for (const markup of [live, collapsedSteps]) {
      expect(markup.match(/data-testid="assistant-trace-step"/g) ?? []).toHaveLength(4);
      expect(markup).toContain('aria-label="assistant.step.list_sessions ×12"');
      expect(markup).toContain('aria-label="assistant.step.list_sessions ×2"');
      expect(markup).toMatch(/data-testid="assistant-trace-count">×12<\/span>/);
      expect(markup).not.toContain("assistant.step.list_sessions ×13");
    }
  });
});

describe("assistant collapsed Trace (\"N passos\" of a turn that ended)", () => {
  // Mutation captured: without `ended`, a step left in input-available when
  // the turn died reads as still running in the collapsed Trace.
  test("a step left without output when the turn ended is not completed, never running", () => {
    const messages: TestMessage[] = [
      userMessage("u1", "?"),
      {
        id: "a1",
        parts: [toolPart("c1", "pinar_list_projects", "output-available"), toolPart("c2", "pinar_list_sessions", "input-available")],
        role: "assistant",
      },
    ];
    const traces = assistantCollapsedTraces(messages, false);
    expect(traces.get("a1")).toEqual([
      { id: "a1:c1", label: "assistant.step.list_projects", status: "done" },
      { id: "a1:c2", label: "assistant.step.list_sessions", status: "error" },
    ]);
    // The collapsed line counts the steps; nothing spins after the end.
    const markup = renderToStaticMarkup(createElement(AssistantMessages, { ...messageProps, messages, t: tv }));
    expect(markup).toContain('data-testid="assistant-trace-collapsed"');
    expect(markup).toContain("assistant.steps[count=2]");
    expect(markup).not.toContain("animate-spin");
  });

  test("the turn in flight has no collapsed line (its steps are on the live Trace); earlier turns keep theirs on their last answer", () => {
    const messages: TestMessage[] = [
      userMessage("u1", "?"),
      { id: "a1", parts: [toolPart("c1", "pinar_list_projects", "output-available")], role: "assistant" },
      { id: "a2", parts: [{ text: "One project.", type: "text" }], role: "assistant" },
      userMessage("u2", "and sessions?"),
      { id: "a3", parts: [toolPart("c2", "pinar_list_sessions", "input-available")], role: "assistant" },
    ];
    const live = assistantCollapsedTraces(messages, true);
    expect([...live.keys()]).toEqual(["a2"]);
    const ended = assistantCollapsedTraces(messages, false);
    expect([...ended.keys()]).toEqual(["a2", "a3"]);
    expect(ended.get("a3")?.[0]?.status).toBe("error");
  });

  test("a turn with only an ask or text has no collapsed line", () => {
    const messages: TestMessage[] = [
      userMessage("u1", "?"),
      { id: "a1", parts: [toolPart("c1", "pinar_ask", "output-available"), { text: "Which?", type: "text" }], role: "assistant" },
    ];
    expect(assistantCollapsedTraces(messages, false).size).toBe(0);
  });

  test("the collapsed line opens on a click (its trigger), the steps live in the collapsible", () => {
    const markup = renderToStaticMarkup(createElement(AssistantCollapsedTrace, {
      steps: [{ id: "a:c", label: "assistant.step.list_pins", status: "done" }],
      t: tv,
    }));
    expect(markup).toContain('data-testid="assistant-trace-toggle"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("assistant.steps[count=1]");
  });
});

describe("assistant slow notice (20 s without visible progress)", () => {
  function manualTimers() {
    let now = 0;
    let nextId = 0;
    const pending = new Map<number, { at: number; callback: () => void; delay: number }>();
    return {
      advanceTo(target: number) {
        for (const [id, timer] of [...pending].sort(([, a], [, b]) => a.at - b.at)) {
          if (timer.at > target) continue;
          pending.delete(id);
          now = timer.at;
          timer.callback();
        }
        now = target;
      },
      pending,
      scheduler: {
        clearTimeout: (timer: number) => {
          pending.delete(timer);
        },
        setTimeout: (callback: () => void, delay: number) => {
          nextId += 1;
          pending.set(nextId, { at: now + delay, callback, delay });
          return nextId;
        },
      },
    };
  }

  // Mutation captured: a wait without the 20 s limit (an immediate notice,
  // or another delay) turns slow before 20 s.
  test("the notice comes at 20 s exactly, not before; progress restarts the count; an idle chat arms nothing", () => {
    expect(ASSISTANT_SLOW_WORKING_MS).toBe(20_000);
    const timers = manualTimers();
    const changes: boolean[] = [];
    let cancel = watchSlowFlag(true, ASSISTANT_SLOW_WORKING_MS, (slow) => changes.push(slow), timers.scheduler);
    expect([...timers.pending.values()].map((timer) => timer.delay)).toEqual([20_000]);
    timers.advanceTo(19_999);
    expect(changes).toEqual([false]);
    // Progress (a new key) cancels the wait and starts another.
    cancel();
    cancel = watchSlowFlag(true, ASSISTANT_SLOW_WORKING_MS, (slow) => changes.push(slow), timers.scheduler);
    timers.advanceTo(39_998);
    expect(changes).toEqual([false, false]);
    timers.advanceTo(39_999);
    expect(changes).toEqual([false, false, true]);
    cancel();
    const idle: boolean[] = [];
    watchSlowFlag(false, ASSISTANT_SLOW_WORKING_MS, (slow) => idle.push(slow), timers.scheduler);
    expect(idle).toEqual([false]);
    expect(timers.pending.size).toBe(0);
  });

  test("the first render of a working turn has no notice; the notice is the Trace title's description", () => {
    const working = renderMessages([userMessage("u1", "?")], { status: "streaming" });
    expect(working).not.toContain("assistant.slowNotice");
    const slow = renderToStaticMarkup(createElement(AssistantLiveTrace, {
      current: "assistant.working",
      description: "assistant.slowNotice",
      steps: [],
      t,
    }));
    // The notice lives inside the current line, after its title.
    const current = elementByTestId(slow, "assistant-trace-current");
    expect(current).toMatch(/data-slot="trace-title"(?:(?!<\/span>).)*assistant\.working(?:.)*data-testid="assistant-trace-slow"[^>]*>assistant\.slowNotice</);
  });

  test("the progress key changes with each part, its state and its text, only in the current turn", () => {
    const base: TestMessage[] = [userMessage("u1", "?"), { id: "a1", parts: [{ text: "ab", type: "text" }], role: "assistant" }];
    const key = assistantTurnProgressKey(base);
    expect(assistantTurnProgressKey([base[0], { id: "a1", parts: [{ text: "abc", type: "text" }], role: "assistant" }])).not.toBe(key);
    expect(assistantTurnProgressKey([userMessage("u0", "old"), ...base])).toBe(key);
  });
});

describe("assistant interrupted answer (Stop or an abort)", () => {
  test("the mark goes on the answer with text; on the question when nothing was written; nowhere when a proposal or ask is shown", () => {
    expect(assistantInterruptedMessageId([
      userMessage("u1", "?"),
      { id: "a1", parts: [{ text: "Partial", type: "text" }], role: "assistant" },
    ])).toBe("a1");
    expect(assistantInterruptedMessageId([
      userMessage("u1", "?"),
      { id: "a1", parts: [toolPart("c1", "pinar_list_projects", "input-available")], role: "assistant" },
    ])).toBe("u1");
    expect(assistantInterruptedMessageId([userMessage("u1", "?")])).toBe("u1");
    expect(assistantInterruptedMessageId([
      userMessage("u1", "?"),
      { id: "a1", parts: [{ data: cardProposal(), type: "data-proposal" }], role: "assistant" },
    ])).toBeNull();
    expect(assistantInterruptedMessageId([])).toBeNull();
  });

  // Mutation captured: the interrupted mark without its retry action.
  test("the last interrupted message shows \"Resposta interrompida\" with the retry icon (tooltip and aria-label)", () => {
    const messages: TestMessage[] = [
      userMessage("u1", "?"),
      { id: "a1", parts: [{ text: "Partial", type: "text" }], role: "assistant" },
    ];
    const markup = renderMessages(messages, { interruptedIds: new Set(["a1"]) });
    expect(markup).toMatch(/data-testid="assistant-interrupted"[^>]*>(?:(?!assistant-interrupted).)*assistant\.interrupted(?:(?!assistant-interrupted).)*<button[^>]*aria-label="assistant\.retry"[^>]*data-testid="assistant-retry"/);
    expect(markup).toContain('data-icon="rotate-ccw"');
    // A question stopped before any answer carries the mark itself.
    const question = renderMessages([userMessage("u1", "?")], { interruptedIds: new Set(["u1"]) });
    expect(question).toContain("assistant.interrupted");
    expect(question).toContain('aria-label="assistant.retry"');
  });

  test("a question stopped during a lookup keeps its retry while the tool's message follows it", () => {
    const messages: TestMessage[] = [
      userMessage("u1", "?"),
      { id: "a1", parts: [toolPart("c1", "pinar_list_projects", "input-available")], role: "assistant" },
    ];
    const marked = assistantInterruptedMessageId(messages);
    expect(marked).toBe("u1");
    const markup = renderMessages(messages, { interruptedIds: new Set([marked!]) });
    expect(markup).toContain("assistant.interrupted");
    expect(markup.match(/aria-label="assistant\.retry"/g)).toHaveLength(1);
    // A later question still moves on: the old mark loses its retry.
    const later = renderMessages([...messages, userMessage("u2", "next")], { interruptedIds: new Set(["u1"]) });
    expect(later).toContain("assistant.interrupted");
    expect(later).not.toContain('aria-label="assistant.retry"');
  });

  test("an interrupted answer that a later question followed keeps the mark without the retry", () => {
    const markup = renderMessages([
      userMessage("u1", "?"),
      { id: "a1", parts: [{ text: "Partial", type: "text" }], role: "assistant" },
      userMessage("u2", "next"),
      { id: "a2", parts: [{ text: "Done.", type: "text" }], role: "assistant" },
    ], { interruptedIds: new Set(["a1"]) });
    expect(markup).toContain("assistant.interrupted");
    expect(markup).not.toContain('aria-label="assistant.retry"');
  });

  test("while a turn runs the retry is disabled", () => {
    const markup = renderMessages([userMessage("u1", "?")], { interruptedIds: new Set(["u1"]), status: "streaming" });
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*aria-label="assistant\.retry"|<button[^>]*aria-label="assistant\.retry"[^>]*disabled=""/);
  });
});

describe("assistant turn error in the Skia's shape", () => {
  test("a timeout: the destructive text and only the retry icon, with its tooltip trigger and aria-label", async () => {
    const { AssistantTurnErrorNote } = await import("./AssistantPanel");
    const markup = renderToStaticMarkup(createElement(AssistantTurnErrorNote, {
      error: { credits: null, key: "assistant.errorTimeoutLimit" },
      onRetry: () => {},

      t,
    }));
    expect(markup).toMatch(/<p class="[^"]*text-destructive[^"]*">assistant\.errorTimeoutLimit<\/p>/);
    expect(markup).toMatch(/<button[^>]*aria-label="assistant\.retry"[^>]*data-base-ui-tooltip-trigger/);
    // No visible retry text: the label is the tooltip's.
    expect(markup).not.toMatch(/>assistant\.retry</);
  });

  test("no credits: its own card with the balance and the /pricing link", async () => {
    const { AssistantTurnErrorNote } = await import("./AssistantPanel");
    const markup = renderToStaticMarkup(createElement(AssistantTurnErrorNote, {
      error: { credits: { balance: 0, required: 1 }, key: "assistant.errorNoCredits" },
      onRetry: () => {},

      t: tv,
    }));
    expect(markup).toContain('data-testid="assistant-no-credits"');
    expect(markup).toContain("assistant.errorNoCredits[count=0;required=1]");
    expect(markup).toContain('href="/pricing"');
    expect(markup).not.toContain("assistant.retry");
  });
});

describe("assistant thread layout (Skia components)", () => {
  test("messages: the scroller with the localized go-to-end button, user bubble at the end, Markdown answer with a code block", () => {
    const markup = renderMessages([
      userMessage("u1", "show code"),
      { id: "a1", parts: [{ text: "Here:\n\n```ts\nconst x = 1;\n```", type: "text" }], role: "assistant" },
    ]);
    expect(markup).toContain('data-slot="conversation"');
    // The thread is its own region, named apart from the panel's "Assistant".
    expect(markup).toContain('role="region"');
    expect(markup).toContain('aria-label="assistant.messagesLabel"');
    expect(markup).not.toContain('aria-label="assistant.title"');
    expect(markup).toContain('data-testid="assistant-scroll-to-end"');
    expect(markup).toContain('aria-label="assistant.scrollToEnd"');
    expect(markup).not.toContain("Scroll to end");
    expect(markup).toMatch(/data-slot="message" data-align="end"(?:(?!data-slot="message").)*show code/);
    expect(markup).toContain('data-slot="code-block"');
    expect(markup).toContain('aria-label="assistant.copyCode"');
    expect(markup).not.toContain("Copiar");
  });

  test("composer: PromptInput with the Textarea and icon actions (send, then stop), labels from the i18n", () => {
    const idle = renderToStaticMarkup(createElement(AssistantComposer, { busy: false, onSend: () => undefined, onStop: () => undefined, t }));
    expect(idle).toContain('data-slot="prompt-input"');
    expect(idle).toContain('data-slot="input-group"');
    expect(idle).toMatch(/<textarea[^>]*data-slot="input-group-control"/);
    expect(idle).toMatch(/<button[^>]*type="submit"[^>]*aria-label="assistant\.send"|<button[^>]*aria-label="assistant\.send"[^>]*type="submit"/);
    // An empty draft cannot be sent.
    expect(idle).toMatch(/<button[^>]*aria-label="assistant\.send"[^>]*disabled=""|<button[^>]*disabled=""[^>]*aria-label="assistant\.send"/);
    const busy = renderToStaticMarkup(createElement(AssistantComposer, { busy: true, onSend: () => undefined, onStop: () => undefined, t }));
    expect(busy).toMatch(/<textarea[^>]*disabled=""/);
    expect(busy).toMatch(/<button(?![^>]*disabled="")[^>]*aria-label="assistant\.stop"/);
  });

  test("every new assistant key has a message in the seven languages", async () => {
    const keys = [
      "assistant.copy",
      "assistant.copied",
      "assistant.copyCode",
      "assistant.copyCodeFailed",
      "assistant.copyFailed",
      "assistant.interrupted",
      "assistant.messagesLabel",
      "assistant.phaseAnalyzing",
      "assistant.phaseThinking",
      "assistant.phaseWriting",
      "assistant.scrollToEnd",
      "assistant.slowNotice",
      "assistant.stepFailed",
      "assistant.steps",
      "assistant.step.execute",
      "assistant.step.get_batch_markdown",
      "assistant.step.get_collection_markdown",
      "assistant.step.get_pin",
      "assistant.step.get_project_markdown",
      "assistant.step.get_session_markdown",
      "assistant.step.list_batches",
      "assistant.step.list_collections",
      "assistant.step.list_pin_comments",
      "assistant.step.list_pins",
      "assistant.step.list_projects",
      "assistant.step.list_sessions",
      "assistant.step.pins_search",
      "assistant.step.propose",
    ];
    const english = (await import("@/lib/ui-locales/en.ts")).default as Record<string, string>;
    for (const language of ["de", "en", "es", "fr", "ja", "pt", "zh"]) {
      const messages = (await import(`@/lib/ui-locales/${language}.ts`)).default as Record<string, string>;
      for (const key of keys) {
        expect(typeof messages[key]).toBe("string");
        expect(messages[key].length).toBeGreaterThan(0);
        if (language !== "en") expect(messages[key]).not.toBe(english[key]);
      }
    }
  });
});

describe("assistant AI Elements integration", () => {
  test("only final assistant text gets the copy action", () => {
    const messages: TestMessage[] = [userMessage("copy-user", "Question"), { id: "copy-answer", parts: [{ text: "**Markdown answer**", type: "text" }], role: "assistant" }];
    const final = renderMessages(messages);
    expect(final).toContain('data-slot="message-actions"');
    expect(final.match(/aria-label="assistant.copy"/g)?.length).toBe(1);
    expect(renderMessages(messages, { status: "streaming" })).not.toContain('data-slot="message-actions"');
    expect(renderMessages([userMessage("only-user", "Question")])).not.toContain('data-slot="message-actions"');
  });
  test("working keeps its live region and uses Loader and Shimmer", () => {
    const markup = renderMessages([userMessage("working-user", "Question")], { status: "submitted" });
    expect(markup).toContain('data-testid="assistant-working"');
    expect(markup).toContain('data-slot="loader"');
    expect(markup).toContain('data-slot="shimmer"');
    expect(markup).toContain('aria-live="polite"');
  });
  test("proposal has a stable locator around its title and actions", () => {
    const markup = renderCard();
    expect(markup).toContain('data-testid="assistant-proposal"');
    expect(markup).toContain('data-slot="alert-description"');
    expect(markup).toContain('data-slot="confirmation-actions"');
    expect(markup).toMatch(button("assistant.proposalConfirm", false));
  });
});

describe("assistant copy action: the button reports the clipboard's answer", () => {
  const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  /** Replaces the global navigator until the next afterEach. */
  function stubClipboard(writeText: (text: string) => Promise<void>) {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText } }, writable: true });
  }

  afterEach(() => {
    if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
    messageActions.length = 0;
  });

  function renderCopy(state: AssistantCopyState): string {
    return renderToStaticMarkup(createElement(AssistantCopyActionView, { onCopy: () => undefined, state, t }));
  }

  /** The copy button rendered for `state`, clicked: resolves the state the copy reported. */
  async function clickCopy(state: AssistantCopyState, text: string): Promise<AssistantCopyState | null> {
    let next: AssistantCopyState | null = null;
    let copying: Promise<void> | null = null;
    messageActions.length = 0;
    renderToStaticMarkup(
      createElement(AssistantCopyActionView, {
        onCopy: () => {
          copying = copyAssistantMessage(text, (value) => {
            next = value;
          });
        },
        state,
        t,
      }),
    );
    expect(messageActions.length).toBe(1);
    messageActions[0].onClick?.();
    await copying;
    return next;
  }

  test("the answer's copy button writes the message text to the clipboard", async () => {
    const writeText = mock(async (_text: string) => undefined);
    stubClipboard(writeText);
    messageActions.length = 0;
    renderMessages([userMessage("copy-user", "Question"), { id: "copy-answer", parts: [{ text: "**Markdown answer**", type: "text" }], role: "assistant" }]);
    const copy = messageActions.find((props) => props.tooltip === "assistant.copy");
    expect(copy?.onClick).toBeDefined();
    copy?.onClick?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("**Markdown answer**");
  });

  test("idle: the Copy label and an empty announcement", () => {
    const markup = renderCopy("idle");
    expect(markup).toContain('aria-label="assistant.copy"');
    expect(markup).toContain('<span aria-live="polite" class="sr-only"></span>');
    expect(markup).not.toContain("data-copied");
    expect(markup).not.toContain("data-copy-failed");
  });

  test("a click whose copy succeeds shows and announces Copied", async () => {
    const writeText = mock(async (_text: string) => undefined);
    stubClipboard(writeText);
    const state = await clickCopy("idle", "answer");
    expect(writeText).toHaveBeenCalledWith("answer");
    expect(state).toBe("copied");
    const markup = renderCopy("copied");
    expect(markup).toContain('aria-label="assistant.copied"');
    expect(markup).toContain('data-copied="true"');
    expect(markup).toContain('<span aria-live="polite" class="sr-only">assistant.copied</span>');
    expect(markup).toContain('data-icon="check"');
  });

  test("a click whose copy is refused shows and announces the failure, and the button stays to retry", async () => {
    const writeText = mock(async (_text: string) => undefined)
      .mockRejectedValueOnce(new Error("denied"))
      .mockResolvedValueOnce(undefined);
    stubClipboard(writeText);
    const state = await clickCopy("idle", "answer");
    expect(state).toBe("failed");
    const markup = renderCopy("failed");
    expect(markup).toContain('aria-label="assistant.copyFailed"');
    expect(markup).toContain('data-copy-failed="true"');
    expect(markup).not.toContain("data-copied");
    expect(markup).toContain('<span aria-live="polite" class="sr-only">assistant.copyFailed</span>');
    expect(markup).not.toContain('disabled=""');
    // The failed state keeps the action: a second click copies.
    expect(await clickCopy("failed", "answer")).toBe("copied");
    expect(writeText).toHaveBeenCalledTimes(2);
  });
});

// Explicit recorder injection keeps SSR assertions independent of build runtime.
describe("assistant voice session", () => {
  test("recording and transcription remove send and response-stop actions", () => {
    const phases: import("../voice/voice-recorder").VoicePhase[] = ["listening", "transcribing"];
    for (const phase of phases) {
      const voice: import("../voice/voice-recorder").VoiceRecorder = {
        available: true, cancel: () => {}, error: null, phase, seconds: 3,
        start: async () => {}, stop: () => {},
      };
      const html = renderToStaticMarkup(<AssistantComposer busy={false} onSend={() => { throw new Error("unexpected send"); }} onStop={() => {}} t={t} voiceRecorder={voice} />);
      expect(html).not.toContain('data-testid="assistant-send"');
      expect(html).not.toContain('data-testid="assistant-stop"');
      expect(html).toContain('aria-label="voice.stop"');
      expect(html).toContain('aria-label="voice.cancel"');
      expect(html).not.toContain('type="submit"');
    }
  });

  test("unavailable voice hides the microphone and busy disables an available microphone", () => {
    const voice: import("../voice/voice-recorder").VoiceRecorder = {
      available: false, cancel: () => {}, error: null, phase: "idle", seconds: 0,
      start: async () => {}, stop: () => {},
    };
    const hidden = renderToStaticMarkup(<AssistantComposer busy={false} onSend={() => {}} onStop={() => {}} t={t} voiceRecorder={voice} />);
    expect(hidden).not.toContain('aria-label="voice.microphone"');
    const busy = renderToStaticMarkup(<AssistantComposer busy onSend={() => {}} onStop={() => {}} t={t} voiceRecorder={{ ...voice, available: true }} />);
    const mic = busy.match(/<button[^>]*aria-label="voice.microphone"[^>]*>/)?.[0];
    expect(mic).toBeDefined();
    expect(mic).toMatch(/\sdisabled(?:="")?(?:\s|>)/);
    expect(busy).toContain('data-testid="assistant-stop"');
  });

  // An ask option or Try again starts a turn while the session is active:
  // the composer renders busy and the session yields, so Stop response is
  // reachable and a pending transcription never lands in the draft.
  test("a turn that starts during a voice session shows Stop response instead of the voice bar", () => {
    const phases: import("../voice/voice-recorder").VoicePhase[] = ["listening", "transcribing"];
    for (const phase of phases) {
      const voice: import("../voice/voice-recorder").VoiceRecorder = {
        available: true, cancel: () => {}, error: null, phase, seconds: 3,
        start: async () => {}, stop: () => {},
      };
      const html = renderToStaticMarkup(<AssistantComposer busy onSend={() => { throw new Error("unexpected send"); }} onStop={() => {}} t={t} voiceRecorder={voice} />);
      expect(html).toContain('data-testid="assistant-stop"');
      expect(html).not.toContain('aria-label="voice.stop"');
      expect(html).not.toContain('aria-label="voice.cancel"');
      expect(html).not.toContain('data-testid="assistant-send"');
    }
  });

  test("the turn ends the recording and discards a pending transcription", async () => {
    const uploads: AbortSignal[] = [];
    const inserted: string[] = [];
    let answer: (response: Response) => void = () => {};
    let stopped = () => {};
    const recorder = createVoiceRecorder({
      capture: async () => ({
        mimeType: "audio/webm",
        release: () => {},
        start: (chunk, onStopped) => { chunk(new Blob(["audio"])); stopped = onStopped; },
        stop: () => stopped(),
      }),
      every: () => () => {},
      hidden: () => () => {},
      now: () => 0,
      requestId: () => "0123456789abcdef",
      upload: (_body, signal) => {
        uploads.push(signal);
        return new Promise((resolve) => { answer = resolve; });
      },
    }, () => ({ acceptanceLabel: "Criteria", language: "en", onFinished: () => {}, onTranscript: (text) => { inserted.push(text); } }));
    const voice = () => ({ ...recorder.getSnapshot(), cancel: () => recorder.cancel() });
    try {
      // Idle composer: a turn has nothing to end; no turn: the session stays.
      yieldVoiceToTurn(true, voice());
      await recorder.start();
      yieldVoiceToTurn(false, voice());
      expect(recorder.getSnapshot().phase).toBe("listening");
      yieldVoiceToTurn(true, voice());
      expect(recorder.getSnapshot().phase).toBe("idle");

      await recorder.start();
      recorder.stop();
      expect(recorder.getSnapshot().phase).toBe("transcribing");
      expect(uploads).toHaveLength(1);
      yieldVoiceToTurn(true, voice());
      expect(recorder.getSnapshot().phase).toBe("idle");
      expect(uploads[0]?.aborted).toBe(true);
      answer(Response.json({ result: { acceptanceCriteria: [], comment: "Late transcript", transcript: "Late transcript" } }));
      for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      expect(inserted).toEqual([]);
      expect(recorder.getSnapshot()).toEqual({ error: null, phase: "idle", seconds: 0 });
    } finally { recorder.cancel(false); }
  });
});

describe("stopped and still-answering states (#159, #160)", () => {
  test("a reopened stopped answer shows the interrupted mark without being in interruptedIds", () => {
    // ARRANGE
    const messages = [
      { id: "q", parts: [{ text: "Q", type: "text" as const }], role: "user" as const },
      { id: "a", metadata: { stopped: true }, parts: [{ text: "Partial", type: "text" as const }], role: "assistant" as const },
    ];

    // ACT
    const markup = renderToStaticMarkup(createElement(AssistantMessages, { ...messageProps, messages }));

    // ASSERT
    expect(markup).toContain("Partial");
    expect(markup).toContain('data-testid="assistant-interrupted"');
    expect(markup).toContain("assistant.interrupted");
  });

  test("control: a final answer has no mark", () => {
    // ARRANGE
    const messages = [
      { id: "q", parts: [{ text: "Q", type: "text" as const }], role: "user" as const },
      { id: "a", parts: [{ text: "Done", type: "text" as const }], role: "assistant" as const },
    ];

    // ACT
    const markup = renderToStaticMarkup(createElement(AssistantMessages, { ...messageProps, messages }));

    // ASSERT
    expect(markup).not.toContain("assistant-interrupted");
  });

  test("the still-answering notice is a status line with its key", async () => {
    // ARRANGE
    const { AssistantStillAnswering } = await import("./AssistantNotices");

    // ACT
    const markup = renderToStaticMarkup(createElement(AssistantStillAnswering, { t }));

    // ASSERT
    expect(markup).toContain('data-testid="assistant-still-answering"');
    expect(markup).toContain('role="status"');
    expect(markup).toContain("assistant.stillAnswering");
  });

  test("the new keys have a message in the seven languages", async () => {
    for (const language of ["de", "en", "es", "fr", "ja", "pt", "zh"]) {
      // ARRANGE
      const messages: Record<string, string> = (await import(`@/lib/ui-locales/${language}.ts`)).default;

      // ACT
      const missing = ["assistant.errorTurnInProgress", "assistant.stillAnswering"].filter(
        (key) => typeof messages[key] !== "string" || messages[key].length === 0,
      );

      // ASSERT
      expect(missing).toEqual([]);
    }
  });
});

describe("a reopened running thread keeps its Stop target (#159/#160 review r3, real components and Chat)", () => {
  const at = "2026-10-01T00:00:00.000Z";
  const stored = (id: string, role: "assistant" | "user", status: "error" | "final" | "running", text = "", errorCode: string | null = null) =>
    ({ ask: null, createdAt: at, errorCode, id, role, status, text, threadId: "ath_1" });
  const detail: AssistantThreadDetail = {
    messages: [
      stored("amg_old_q", "user", "final", "Old question"),
      stored("amg_old_error", "assistant", "error", "", "ASSISTANT_TURN_TIMEOUT"),
      stored("amg_q", "user", "final", "Still there?"),
      stored("amg_running", "assistant", "running"),
    ],
    proposals: [],
    thread: { createdAt: at, id: "ath_1", title: "T", updatedAt: at },
  };
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("reopen running → old retry → Stop: the retry is disabled and a no-op, and Stop posts the running turn", async () => {
    // ARRANGE
    const posts: string[] = [];
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        posts.push(String(input));
        return new Response("{}", { status: 409 });
      },
      { preconnect: originalFetch.preconnect },
    );
    const hooks = { generation: { current: 0 } };
    const opened = await openAssistantConversation(
      {
        current: createAssistantConversation({ chatId: "assistant:new:0", generation: 0, hooks, messages: [], threadId: null }),
        hooks,
        newThreadCountRef: { current: 0 },
        requestedThreadRef: { current: null },
      },
      "ath_1",
      async () => detail,
    );
    if (opened.kind !== "switched") throw new Error("the thread did not open");
    const conversation = opened.conversation;
    const stopPosts: string[] = [];

    // ACT
    const markup = renderToStaticMarkup(createElement(AssistantMessages, {
      ...messageProps,
      messages: conversation.chat.messages,
      sendLocked: true,
      status: conversation.chat.status,
    }));
    const retried = sendAssistantQuestion(conversation, "Old question");
    await stopAssistantTurn(conversation, {
      requestStop: async (_threadId, turnId) => {
        stopPosts.push(turnId);
        return true;
      },
      scheduler: { clearTimeout: () => undefined, setTimeout: () => 0 },
    });

    // ASSERT
    expect(markup).toMatch(/<button(?=[^>]*data-testid="assistant-retry")(?=[^>]*\sdisabled="")[^>]*>/);
    expect(retried).toBe(false);
    expect(posts).toEqual([]);
    expect(conversation.turnId.current).toBe("amg_running");
    expect(stopPosts).toEqual(["amg_running"]);
  });

  test("control: without the lock the stored error's retry is enabled", () => {
    // ARRANGE
    const messages = [
      { id: "q", parts: [{ text: "Q", type: "text" as const }], role: "user" as const },
      { id: "e", metadata: { errorCode: "ASSISTANT_TURN_TIMEOUT" }, parts: [], role: "assistant" as const },
    ];

    // ACT
    const markup = renderToStaticMarkup(createElement(AssistantMessages, { ...messageProps, messages }));

    // ASSERT
    expect(markup).toMatch(/<button(?=[^>]*data-testid="assistant-retry")(?![^>]*\sdisabled="")[^>]*>/);
  });
});
