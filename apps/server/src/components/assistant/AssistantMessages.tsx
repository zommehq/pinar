import { isValidElement, useEffect, useMemo, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import {
  Bubble,
  BubbleContent,
  Conversation,
  ConversationContent,
  ConversationScrollButton,
  MessageActions,
  MessageAction,
  ChatMarkdown,
  Message,
  MessageContent,
} from "@pinar/ui";
import type { Translate } from "@/lib/i18n";
import IconCopy from "~icons/lucide/copy";
import IconCheck from "~icons/lucide/check";
import {
  assistantErrorMessageKey,
  assistantMessageAsk,
  assistantMessageProposals,
  type AssistantProposalActionKind,
  type AssistantProposalErrorKey,
  type AssistantPublicProposal,
  type AssistantUIMessage,
} from "./assistant-client";
import {
  ASSISTANT_SLOW_WORKING_MS,
  assistantCollapsedTraces,
  assistantTurnProgressKey,
  assistantTurnTraceSteps,
  assistantWorkingState,
  watchSlowFlag,
  type AssistantWorkingState,
} from "./assistant-trace";
import { AssistantClaimNotice, AssistantInterruptedMark, AssistantNoCreditsCard, AssistantTurnErrorText } from "./AssistantNotices";
import { AssistantProposalCard } from "./AssistantProposalCard";
import { AssistantSupersededNote, AssistantBatchProposalCard } from "./AssistantBatchProposalCard";
import { AssistantCollapsedTrace, AssistantLiveTrace } from "./AssistantTrace";

/** The chat status the panel gets from useChat. */
export type AssistantChatStatus = "error" | "ready" | "streaming" | "submitted";

/** What the panel knows about a proposal beyond the message part that carried it. */
export interface AssistantProposalCardState {
  errorKey: AssistantProposalErrorKey | null;
  pending: boolean;
  /** The proposal of the last action answer (or refetch); null until there is one. */
  proposal: AssistantPublicProposal | null;
}

export interface AssistantMessagesProps {
  /** Rendered after the messages, inside the scroller (the failed turn's note). */
  footer?: ReactNode;
  /** Proposals currently shown in the stepper card: their inline cards stay hidden. */
  hiddenProposalIds?: ReadonlySet<string>;
  /** The messages marked "Resposta interrompida" by Stop or an abort (a stored stopped answer carries the mark itself). */
  interruptedIds: ReadonlySet<string>;
  messages: readonly AssistantUIMessage[];
  onProposalAction: (kind: AssistantProposalActionKind, proposal: AssistantPublicProposal) => void;
  /** A batch review removed these keys: the revise route's body (only the removed ones). */
  onProposalRevise: (proposal: AssistantPublicProposal, removedItemKeys: string[]) => void;
  onRetry: () => void;

  /** Per proposal id; a proposal without an entry shows the state its part carried. */
  proposalStates: Readonly<Record<string, AssistantProposalCardState>>;
  /** No question may be sent (a remote turn still answers, or a Stop is pending): retry and ask options are disabled. */
  sendLocked?: boolean;
  status: AssistantChatStatus;
  t: Translate;
}

const browserSlowScheduler = {
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
  setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay),
};

/**
 * True once the turn has worked `delayMs` without visible progress (the
 * Skia's useSlowFlag). Any progress, and the end of the wait, clear it and
 * restart the count.
 */
export function useAssistantSlowFlag(active: boolean, progressKey: string, delayMs = ASSISTANT_SLOW_WORKING_MS): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => watchSlowFlag(active, delayMs, setSlow, browserSlowScheduler), [active, delayMs, progressKey]);
  return active && slow;
}

// The current action of the live turn (the Skia's title of the running
// Trace): the running step's label; without one, by phase.
function currentActionKey(working: Exclude<AssistantWorkingState, null>, stepCount: number) {
  if (working === "tool") return "assistant.working" as const;
  if (working === "writing") return "assistant.phaseWriting" as const;
  return stepCount > 0 ? ("assistant.phaseAnalyzing" as const) : ("assistant.phaseThinking" as const);
}

function messageText(message: AssistantUIMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

type UserSegment = { kind: "quote" | "text"; text: string };

/**
 * Render-only split of an answer message: a line that starts with "> " is
 * the question it answered, and becomes a quote; everything else keeps its
 * exact text, including blank lines. Ordinary user messages have no quotes.
 */
export function assistantUserSegments(text: string): UserSegment[] {
  const segments: UserSegment[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (line.startsWith("> ")) {
      segments.push({ kind: "quote", text: line.slice(2) });
      return;
    }
    // The line ending belongs to this line, so blank lines and the newline
    // before a quote survive exactly as they were written.
    const raw = line + (index < lines.length - 1 ? "\n" : "");
    const previous = segments.at(-1);
    if (previous?.kind === "text") previous.text += raw;
    else segments.push({ kind: "text", text: raw });
  });
  return segments;
}

function UserBubbleContent({ text }: { text: string }) {
  if (!text.split("\n").some((line) => line.startsWith("> "))) {
    return <BubbleContent className="whitespace-pre-wrap wrap-anywhere">{text}</BubbleContent>;
  }
  return (
    <BubbleContent className="whitespace-pre-wrap wrap-anywhere">
      {assistantUserSegments(text).map((segment, index) => segment.kind === "quote" ? (
        <span
          className="my-1 block border-l-2 border-current/50 pl-2"
          data-testid="assistant-user-quote"
          key={index}
        >
          {segment.text}
        </span>
      ) : (
        <span key={index}>{segment.text}</span>
      ))}
    </BubbleContent>
  );
}

/** The copy action's state; "copied" and "failed" go back to "idle" after a while. */
export type AssistantCopyState = "copied" | "failed" | "idle";

/**
 * Writes the answer to the clipboard and reports the outcome through
 * `onState`: a refused write is "failed", never silent (the same contract as
 * the code block's copy button).
 */
export async function copyAssistantMessage(text: string, onState: (state: AssistantCopyState) => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    onState("copied");
  } catch {
    onState("failed");
  }
}

function copyStateLabelKey(state: AssistantCopyState) {
  if (state === "copied") return "assistant.copied" as const;
  if (state === "failed") return "assistant.copyFailed" as const;
  return "assistant.copy" as const;
}

export interface AssistantCopyActionViewProps {
  state: AssistantCopyState;
  t: Translate;
  onCopy: () => void;
}

/**
 * The copy action for a given state. A failure keeps the button enabled (to
 * retry), shows the error label and announces it in the live region.
 */
export function AssistantCopyActionView({ state, t, onCopy }: AssistantCopyActionViewProps) {
  const label = t(copyStateLabelKey(state));
  return (
    <MessageActions>
      <MessageAction
        data-copied={state === "copied" || undefined}
        data-copy-failed={state === "failed" || undefined}
        tooltip={label}
        onClick={onCopy}
      >
        {state === "copied" ? <IconCheck aria-hidden="true" /> : <IconCopy aria-hidden="true" />}
      </MessageAction>
      <span aria-live="polite" className="sr-only">
        {state === "idle" ? "" : label}
      </span>
    </MessageActions>
  );
}

interface AssistantCopyActionProps {
  t: Translate;
  text: string;
}
function AssistantCopyAction({ t, text }: AssistantCopyActionProps) {
  const [state, setState] = useState<AssistantCopyState>("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return <AssistantCopyActionView state={state} t={t} onCopy={() => void copyAssistantMessage(text, setState)} />;
}

function StoredErrorNotice({
  busy,
  errorCode,
  onRetry,

  t,
}: {
  busy: boolean;
  errorCode: string;
  onRetry: () => void;

  t: Translate;
}) {
  const key = assistantErrorMessageKey(errorCode);
  if (key === "assistant.errorNoCredits") return <AssistantNoCreditsCard credits={null} t={t} />;
  return (
    <AssistantTurnErrorText
      disabled={busy}
      message={t(key)}
      onRetry={onRetry}

      t={t}
    />
  );
}

function markdownNodeText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(markdownNodeText).join("");
  if (!isValidElement<{ alt?: string; children?: ReactNode }>(node)) return "";
  if (node.type === "br") return " ";
  // ChatMarkdown displays the alternative text in place of an image.
  if (node.type === "img") return node.props.alt ?? "";
  return markdownNodeText(node.props.children);
}

function normalizeQuestionText(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The question text stays in the thread even when an older stored row has
 * only the `data-ask` part. The options themselves live in the step card.
 */
function AssistantAskText({ message, text }: { message: AssistantUIMessage; text: string }) {
  const ask = assistantMessageAsk(message);
  const answer = useMemo(() => ask === null || text === "" ? ""
    : normalizeQuestionText(markdownNodeText(Markdown({ children: text }))), [ask === null, text]);
  if (ask === null) return null;
  const questions = ask.questions.map(({ question }) => question)
    .filter((question) => !answer.includes(normalizeQuestionText(question)));
  if (questions.length === 0) return null;
  return (
    <Bubble variant="muted">
      <BubbleContent className="whitespace-pre-wrap wrap-anywhere">
        {questions.join("\n")}
      </BubbleContent>
    </Bubble>
  );
}

function AssistantProposalCards({
  message,
  onProposalAction,
  onProposalRevise,
  hiddenProposalIds,
  proposalStates,
  t,
}: {
  message: AssistantUIMessage;
  onProposalAction: AssistantMessagesProps["onProposalAction"];
  onProposalRevise: AssistantMessagesProps["onProposalRevise"];
  proposalStates: AssistantMessagesProps["proposalStates"];
  hiddenProposalIds?: ReadonlySet<string>;
  t: Translate;
}) {
  const proposals = assistantMessageProposals(message).filter((part) => hiddenProposalIds?.has(part.id) !== true);
  if (proposals.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {proposals.map((part) => {
        const state = proposalStates[part.id];
        const proposal = state?.proposal ?? part;
        // A rejected parent a revision replaced is a short note: the current
        // plan is the child card under this same message.
        if (proposal.status === "rejected" && proposal.supersededBy !== undefined) {
          return <AssistantSupersededNote key={part.id} t={t} />;
        }
        // A proposal that carries the batch DTO reads as the batch card (the
        // per-item states); everything else, and the legacy records without
        // a preview, keep the unit card.
        if (proposal.batch !== undefined) {
          return (
            <AssistantBatchProposalCard
              errorKey={state?.errorKey ?? null}
              key={part.id}
              onAction={(kind) => onProposalAction(kind, proposal)}
              onRevise={(removedItemKeys) => onProposalRevise(proposal, removedItemKeys)}
              pending={state?.pending ?? false}
              proposal={proposal}
              t={t}
            />
          );
        }
        return (
          <AssistantProposalCard
            errorKey={state?.errorKey ?? null}
            key={part.id}
            onAction={(kind) => onProposalAction(kind, proposal)}
            pending={state?.pending ?? false}
            proposal={proposal}
            t={t}
          />
        );
      })}
    </div>
  );
}

export function AssistantMessages({
  footer,
  hiddenProposalIds,
  interruptedIds,
  messages,
  onProposalAction,
  onProposalRevise,
  onRetry,

  proposalStates,
  sendLocked = false,
  status,
  t,
}: AssistantMessagesProps) {
  const busy = status === "submitted" || status === "streaming";
  // What disables the controls that send a question.
  const sendDisabled = busy || sendLocked;
  // The live Trace exists only while the chat works on the current turn
  // (it starts at the last user message: an earlier answer already ended).
  const working = assistantWorkingState(status, messages);
  const lastUserIndex = messages.findLastIndex((message) => message.role === "user");
  let liveAssistantId: string | null = null;
  if (working !== null) {
    for (let index = messages.length - 1; index > lastUserIndex; index -= 1) {
      if (messages[index].role === "assistant") {
        liveAssistantId = messages[index].id;
        break;
      }
    }
  }
  const liveSteps = working !== null ? assistantTurnTraceSteps(messages.slice(lastUserIndex + 1)) : [];
  const slow = useAssistantSlowFlag(working !== null, assistantTurnProgressKey(messages));
  const runningLabel = liveSteps.filter((step) => step.status === "running").at(-1)?.label ?? null;
  const currentText = working === null ? null : t(runningLabel ?? currentActionKey(working, liveSteps.length));
  const liveWork = working !== null && currentText !== null ? (
    <div className="py-1" data-state={working} data-testid="assistant-working">
      <AssistantLiveTrace
        current={currentText}
        description={slow ? t("assistant.slowNotice") : null}
        steps={liveSteps}
        t={t}
      />
    </div>
  ) : null;
  const collapsedTraces = assistantCollapsedTraces(messages, working !== null);

  function renderMessage(message: AssistantUIMessage, index: number) {
    const fromUser = message.role === "user";
    const text = messageText(message);
    // Stopped now (Stop or an abort), or stored as stopped (a reopened thread).
    const interrupted = interruptedIds.has(message.id) || message.metadata?.stopped === true;
    // The retry of an interrupted turn only in the current turn (the last
    // question or what came after it): a later question already moved on.
    // A question stopped during a lookup carries the mark while the tool's
    // message still follows it.
    const interruptedRetry = interrupted && index >= lastUserIndex ? onRetry : null;
    const errorCode = fromUser ? undefined : message.metadata?.errorCode;
    const collapsed = fromUser ? undefined : collapsedTraces.get(message.id);
    return (
      <div key={message.id}>
        <Message align={fromUser ? "end" : "start"}>
          <MessageContent>
            {message.id === liveAssistantId ? liveWork : null}
            {collapsed !== undefined ? <AssistantCollapsedTrace steps={collapsed} t={t} /> : null}
            {/* PIN-99: the proposal cards sit above the whole answer bubble,
                so text that keeps streaming after a proposal is ready lands
                below them. The same order serves streamed, stopped and
                restored messages: it never follows the part order. */}
            {!fromUser && errorCode === undefined ? (
              <AssistantProposalCards
                hiddenProposalIds={hiddenProposalIds}
                message={message}
                onProposalAction={onProposalAction}
                onProposalRevise={onProposalRevise}
                proposalStates={proposalStates}
                t={t}
              />
            ) : null}
            {errorCode !== undefined ? (
              <StoredErrorNotice
                busy={sendDisabled}
                errorCode={errorCode}
                onRetry={onRetry}

                t={t}
              />
            ) : text.trim() !== "" ? (
              <Bubble variant={fromUser ? "default" : "muted"}>
                {fromUser ? (
                  <UserBubbleContent text={text} />
                ) : (
                  <BubbleContent>
                    <ChatMarkdown
                      copiedLabel={t("common.copied")}
                      copyFailedLabel={t("assistant.copyCodeFailed")}
                      copyLabel={t("assistant.copyCode")}
                      markdown={text}
                    />
                  </BubbleContent>
                )}
              </Bubble>
            ) : null}
            {!fromUser && errorCode === undefined && text.trim() !== "" && !(busy && index > lastUserIndex) ? (
              <AssistantCopyAction t={t} text={text} />
            ) : null}
            {!fromUser && errorCode === undefined && message.metadata?.notice !== undefined ? (
              <AssistantClaimNotice t={t} />
            ) : null}
            {!fromUser && errorCode === undefined ? <AssistantAskText message={message} text={text} /> : null}
            {interrupted ? (
              <AssistantInterruptedMark align={fromUser ? "end" : "start"} disabled={sendDisabled} onRetry={interruptedRetry} t={t} />
            ) : null}
          </MessageContent>
        </Message>
      </div>
    );
  }

  return (
    <Conversation aria-label={t("assistant.messagesLabel")} className="min-h-0 flex-1" data-testid="assistant-messages" role="region" tabIndex={-1}>
      <ConversationContent className="gap-3 px-4 py-3" role="presentation" scrollClassName="scrollbar-gutter-auto!">
        {messages.map(renderMessage)}
        {/* Before the first assistant message, show the work where the answer will appear. */}
        {working !== null && liveAssistantId === null ? (
          <Message align="start">
            <MessageContent>{liveWork}</MessageContent>
          </Message>
        ) : null}
        {footer ? <div>{footer}</div> : null}
      </ConversationContent>
      <ConversationScrollButton
        aria-label={t("assistant.scrollToEnd")}
        className="border border-border bg-background dark:bg-background dark:hover:bg-background dark:focus-visible:bg-background dark:active:bg-background"
        data-testid="assistant-scroll-to-end"
      />
      {/* The screen-reader announcement of the work in progress; the label
          changes only when a new step or phase starts, never per token. */}
      <div aria-live="polite" className="sr-only" role="status">
        {currentText !== null ? (slow ? t("assistant.slowNotice") : currentText) : ""}
      </div>
    </Conversation>
  );
}
