import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { Link } from "@tanstack/react-router";
import { Button, ConversationEmptyState, cn } from "@pinar/ui";
import { useGlobalSettings } from "@/components/GlobalSettingsDialog";
import { parseAssistantTurnTerminal, type AssistantTurnTerminal } from "@/lib/assistant-turn-terminal";
import { useOptionalDeliveryPreferences } from "@/lib/delivery-preferences";
import type { Translate } from "@/lib/i18n";
import IconHistory from "~icons/lucide/history";
import IconPlus from "~icons/lucide/plus";
import IconSparkles from "~icons/lucide/sparkles";
import IconX from "~icons/lucide/x";
import {
  assistantCreditsFromChatError,
  assistantErrorFromChatError,
  assistantErrorMessageKey,
  assistantMessageProposals,
  buildTurnRequestBody,
  deleteAssistantThread,
  fetchAssistantThreads,
  threadMessagesToUiMessages,
  type AssistantErrorKey,
  type AssistantProposalActionKind,
  type AssistantPublicProposal,
  type AssistantStatus,
  type AssistantThread,
  type AssistantUIMessage,
} from "./assistant-client";
import {
  applyAssistantProposalAction,
  applyAssistantProposalRevise,
  appendAssistantConversationProposal,
  createAssistantConversation,
  openAssistantConversation,
  sendAssistantQuestion,
  startAssistantConversation,
  stopAssistantConversation,
  stopAssistantTurn,
  watchAssistantRunningTurn,
  type AssistantConversation,
  type AssistantConversationHooks,
  type AssistantProposalCardStates,
  type AssistantTimerScheduler,
} from "./assistant-conversation";
import {
  assistantBatchProgressIds,
  watchAssistantBatchProgresses,
} from "./assistant-batch-progress";
import {
  assistantCardMessage,
  assistantCardSteps,
  assistantProposalExpired,
  assistantStepProposalOutstanding,
  type AssistantCardStep,
} from "./assistant-ask-card";
import { useAssistantStepProposalRefresh, type AssistantStepProposalRefreshTarget } from "./useAssistantStepProposalRefresh";
import { AssistantAskCard } from "./AssistantAskCard";
import { batchReviewMode } from "./AssistantBatchProposalCard";
import { useAssistantPanel } from "./assistant-panel-state";
import { AssistantComposer } from "./AssistantComposer";
import { AssistantMessages } from "./AssistantMessages";
import { AssistantNoCreditsCard, AssistantStillAnswering, AssistantTurnErrorText } from "./AssistantNotices";
import { assistantInterruptedMessageId } from "./assistant-trace";
import { AssistantThreadList } from "./AssistantThreadList";

export interface AssistantTurnError {
  credits: { balance: number; required: number } | null;
  key: AssistantErrorKey | AssistantTurnTerminalKey;
}

export type AssistantTurnTerminalKey =
  | "assistant.errorFailed"
  | "assistant.errorIncomplete"
  | "assistant.errorTimeoutInactivity"
  | "assistant.errorTimeoutLimit";

// The typed final error of a turn (lib/assistant-turn-terminal.ts): a
// timeout says which limit ran out — a minute without progress, or the
// attempt's or the turn's ceiling.
export function assistantTurnTerminalMessageKey(terminal: AssistantTurnTerminal): AssistantTurnTerminalKey {
  switch (terminal.code) {
    case "ASSISTANT_TURN_TIMEOUT":
      return terminal.phase === "inactivity" ? "assistant.errorTimeoutInactivity" : "assistant.errorTimeoutLimit";
    case "ASSISTANT_TURN_INCOMPLETE":
      return "assistant.errorIncomplete";
    default:
      return "assistant.errorFailed";
  }
}

export function assistantTurnErrorFromChatError(error: Error): AssistantTurnError {
  const code = assistantErrorFromChatError(error);
  const terminal = parseAssistantTurnTerminal(error);
  const key = terminal !== null ? assistantTurnTerminalMessageKey(terminal) : assistantErrorMessageKey(code);
  return {
    credits: key === "assistant.errorNoCredits" ? assistantCreditsFromChatError(error) : null,
    key,
  };
}

export function AssistantTurnErrorNote({
  disabled = false,
  error,
  onRetry,

  t,
}: {
  disabled?: boolean;
  error: AssistantTurnError;
  onRetry: () => void;

  t: Translate;
}) {
  if (error.key === "assistant.errorNoCredits") {
    return <AssistantNoCreditsCard credits={error.credits} t={t} />;
  }
  return <AssistantTurnErrorText disabled={disabled} message={t(error.key)} onRetry={onRetry} t={t} />;
}

const browserTimerScheduler: AssistantTimerScheduler<ReturnType<typeof setTimeout>> = {
  clearTimeout: (timer) => clearTimeout(timer),
  setTimeout: (callback, delay) => setTimeout(callback, delay),
};

function AssistantBatchProgressWatch({
  generation,
  id,
  setProposalStates,
}: {
  generation: { current: number };
  id: string;
  setProposalStates: (update: (current: AssistantProposalCardStates) => AssistantProposalCardStates) => void;
}) {
  useEffect(() => watchAssistantBatchProgresses({
    canPoll: () => document.visibilityState !== "hidden",
    generation,
    ids: [id],
    onProgress: (proposal) => {
      setProposalStates((current) => {
        const previous = current[id];
        if (previous !== undefined) {
          const status = previous.proposal?.status;
          const awaitingClaim = previous.pending && (status === undefined || status === "proposed");
          if (status !== "executing" && !awaitingClaim) return current;
          if (status === "executing" && proposal.status === "proposed") return current;
        }
        return {
          ...current,
          [id]: {
            errorKey: null,
            pending: previous?.pending ?? false,
            proposal,
          },
        };
      });
    },
    scheduler: browserTimerScheduler,
  }), [generation, id, setProposalStates]);
  return null;
}

// The interrupted marks with the one Stop (or an abort) leaves on the turn.
function withInterruptedMark(current: ReadonlySet<string>, messages: readonly AssistantUIMessage[]): ReadonlySet<string> {
  const id = assistantInterruptedMessageId(messages);
  if (id === null || current.has(id)) return current;
  return new Set(current).add(id);
}

export interface AssistantPanelProps {
  className?: string;
  language: string;
  /** `null` = the status is still unknown (loading or unreachable). */
  status: AssistantStatus | null;
  t: Translate;
}

export function AssistantPanel({ className, language, status, t }: AssistantPanelProps) {
  const openSettings = useGlobalSettings();
  const { setOpen } = useAssistantPanel();
  const [threads, setThreads] = useState<AssistantThread[] | null>(null);
  // The last list fetch failed: while `threads` is still null the history
  // view shows the error note + retry instead of the loading skeleton.
  // View-only state — never persisted; the retry refetches the same list.
  const [threadsError, setThreadsError] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [turnError, setTurnError] = useState<AssistantTurnError | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  // The answers marked "Resposta interrompida" by Stop or an abort, for as
  // long as the conversation stays open (the Skia's interruptedMessageIds);
  // reset on every conversation switch.
  const [interruptedIds, setInterruptedIds] = useState<ReadonlySet<string>>(() => new Set());
  // The turn a reopened thread is still answering (#160): shown as still
  // answering and polled until it is stored; null otherwise.
  const [runningTurnId, setRunningTurnId] = useState<string | null>(null);
  // A Stop waiting for the server (up to 3 s): no question may start until
  // it ends, so its stream stop can only meet the turn it was meant for (the
  // conversation's stopPending holds the handlers back; this renders it).
  const [stopPending, setStopPending] = useState(false);
  // Card state per proposal id: the most recent proposal an action answer
  // (or a 409 refetch) returned, the in-flight flag and the action note.
  // Reset on every conversation switch: a reopened thread brings its own
  // fresher proposals, and an answer that arrives after a switch (even back
  // to the same thread) is dropped by the generation check.
  const [proposalStates, setProposalStates] = useState<AssistantProposalCardStates>({});
  // The answer whose card the person closed with ×: the composer comes back
  // until a different message owns the conversation.
  const [closedCardFor, setClosedCardFor] = useState<string | null>(null);
  const [cardSequence, setCardSequence] = useState<{ messageId: string; steps: AssistantCardStep[] } | null>(null);
  const proposalsInFlightRef = useRef(new Set<string>());
  const proposalReadLifetime = useRef<AbortSignal | undefined>(undefined);
  // The page's preferences, refreshed after a preferences proposal ran or
  // was undone (/app and /v/* mount the provider around the panel).
  const deliveryPreferences = useOptionalDeliveryPreferences();

  // The generation cell and the refs the conversation callbacks consult. The
  // hook closures only touch stable setters, so one memoized set of hooks
  // serves every conversation the panel creates.
  const generationRef = useRef(0);
  const requestedThreadRef = useRef<string | null>(null);
  const newThreadCountRef = useRef(0);
  const hooks = useMemo<AssistantConversationHooks>(
    () => ({
      generation: generationRef,
      onThreadEntry: (entry) => {
        setThreads((current) => {
          const item: AssistantThread = {
            createdAt: entry.now,
            id: entry.id,
            title: entry.title,
            updatedAt: entry.now,
          };
          return [item, ...(current ?? []).filter((existing) => existing.id !== entry.id)];
        });
      },
      onActiveThreadCreated: (id) => {
        setActiveThreadId(id);
      },
      onTurnError: (error) => {
        setTurnError(assistantTurnErrorFromChatError(error));
      },
      onTurnAborted: (messages) => {
        setInterruptedIds((current) => withInterruptedMark(current, messages));
      },
    }),
    [],
  );

  // One real SDK Chat per conversation: a stream that is switched away from
  // still addresses the Chat it started from, so a late event of it can never
  // reach the messages of the conversation the user moved to.
  const [conversation, setConversation] = useState<AssistantConversation>(() =>
    createAssistantConversation({
      chatId: "assistant:new:0",
      generation: 0,
      hooks,
      messages: [],
      threadId: null,
    }),
  );

  const {
    messages,
    status: chatStatus,
  } = useChat({ chat: conversation.chat });

  // The SDK does not stop a chat managed outside the hook (isExternallyManaged
  // in @ai-sdk/react): closing the panel mid-turn must interrupt the stream
  // itself. Conversation switches already stop before switching; this cleanup
  // covers the unmount.
  useEffect(() => {
    return () => {
      stopAssistantConversation(conversation);
    };
  }, [conversation]);

  // Poll the turn a reopened thread is still answering; a conversation
  // switch, the unmount or the stored answer ends it.
  useEffect(() => {
    const threadId = conversation.threadId.current;
    if (runningTurnId === null || threadId === null) return;
    return watchAssistantRunningTurn({
      scheduler: browserTimerScheduler,
      threadId,
      // Stop targets the turn the polling sees, even one another tab started.
      turnId: conversation.turnId,
      onSettled: (detail) => {
        if (detail !== null) conversation.chat.messages = threadMessagesToUiMessages(detail.messages, detail.proposals);
        conversation.remoteRunning.current = false;
        setRunningTurnId(null);
      },
    });
  }, [conversation, runningTurnId]);

  const busy = chatStatus === "submitted" || chatStatus === "streaming";
  // The composer offers Stop while this chat streams or a reopened thread
  // still answers; a new question would get 409 turn_in_progress.
  // Retry and the ask options too: no send path is open meanwhile.
  const sendLocked = runningTurnId !== null || stopPending;
  const composerBusy = busy || sendLocked;
  const available = status !== null && status.available;

  const refreshThreads = useCallback(async () => {
    const value = await fetchAssistantThreads().catch(() => null);
    setThreads(value);
    setThreadsError(value === null);
  }, []);

  useEffect(() => {
    if (!available) return;
    void refreshThreads();
  }, [available, refreshThreads]);

  // "New conversation" waits for the in-flight stream to be interrupted
  // before the switch, so a late event of the previous conversation can never
  // reach the fresh one.
  async function startNewThread() {
    const next = await startAssistantConversation({
      current: conversation,
      hooks,
      newThreadCountRef,
      requestedThreadRef,
    });
    setActiveThreadId(null);
    setTurnError(null);
    setInterruptedIds(new Set());
    setRunningTurnId(null);
    setProposalStates({});
    setClosedCardFor(null);
    setCardSequence(null);
    setHistoryOpen(false);
    setConversation(next);
  }

  // "Open conversation" does the same, then fetches the thread; a response
  // that arrives after a newer request was made is discarded.
  async function openThread(id: string) {
    if (id === activeThreadId) {
      // (41b) The already-open conversation: just fold the history view back
      // — no stop, no fetch, no conversation switch.
      handleHistoryBack();
      return;
    }
    const result = await openAssistantConversation(
      { current: conversation, hooks, newThreadCountRef, requestedThreadRef },
      id,
    );
    if (result.kind === "superseded") return;
    if (result.kind === "gone") {
      // The thread vanished (deleted elsewhere): refresh the list.
      void refreshThreads();
      return;
    }
    setActiveThreadId(id);
    setTurnError(null);
    setInterruptedIds(new Set());
    setRunningTurnId(result.runningTurnId);
    setProposalStates({});
    setClosedCardFor(null);
    setCardSequence(null);
    setHistoryOpen(false);
    setConversation(result.conversation);
  }

  async function removeThread(id: string) {
    const deleted = await deleteAssistantThread(id).catch(() => false);
    if (!deleted) {
      void refreshThreads();
      return;
    }
    setThreads((current) => (current ?? []).filter((item) => item.id !== id));
    if (id === activeThreadId) void startNewThread();
  }

  // (41b) "Back" from the history view: fold it back to the mounted
  // conversation — no request, no switch — and put the focus on a persistent
  // header control (never the panel container).
  const historyToggleRef = useRef<HTMLButtonElement>(null);

  function handleHistoryBack() {
    setHistoryOpen(false);
    historyToggleRef.current?.focus();
  }

  // The history list's retry: refetch the list only — it never sends a turn.
  function handleHistoryRetry() {
    setThreads(null);
    setThreadsError(false);
    void refreshThreads();
  }

  // Stop (#159): the server stops the turn and stores its partial (up to
  // 3 s), then the stream stops anyway. A turn the server stopped carries
  // the mark even when its stream already ended on its own; a reopened
  // thread's turn gets it from the stored answer the polling brings.
  async function handleStop() {
    const current = conversation;
    if (current.stopPending.current) return;
    const remote = runningTurnId !== null;
    setStopPending(true);
    let stopped: boolean | null;
    try {
      stopped = await stopAssistantTurn(current, { scheduler: browserTimerScheduler });
    } finally {
      setStopPending(false);
    }
    if (stopped !== true || remote || generationRef.current !== current.generation) return;
    setInterruptedIds((ids) => withInterruptedMark(ids, current.chat.messages));
  }

  // Every send path goes through sendAssistantQuestion: refused while a
  // remote turn still answers or a Stop is pending.
  function handleSend(text: string) {
    if (!sendAssistantQuestion(conversation, text)) return;
    setTurnError(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    proposalReadLifetime.current = controller.signal;
    return () => controller.abort();
  }, [conversation]);

  // One action per proposal at a time, applied only to the conversation
  // generation it started in.
  function handleProposalAction(kind: AssistantProposalActionKind, proposal: AssistantPublicProposal) {
    cancelStepProposalRead(proposal.id);
    return applyAssistantProposalAction(
      {
        generation: generationRef,
        inFlight: proposalsInFlightRef.current,
        onPreferencesChanged: deliveryPreferences?.refresh,
        readLifetime: proposalReadLifetime.current,
        setProposalStates,
      },
      kind,
      proposal,
    );
  }

  // The batch selection revision: the removed keys only go to the revise
  // route (no confirmation, no effect); the accepted child is attached to the
  // original message as its own `data-proposal` part (idempotent by id).
  async function handleProposalRevise(proposal: AssistantPublicProposal, removedItemKeys: string[]) {
    cancelStepProposalRead(proposal.id);
    const child = await applyAssistantProposalRevise(
      {
        generation: generationRef,
        inFlight: proposalsInFlightRef.current,
        onPreferencesChanged: deliveryPreferences?.refresh,
        readLifetime: proposalReadLifetime.current,
        setProposalStates,
      },
      proposal,
      removedItemKeys,
    );
    if (child === null) return;
    appendAssistantConversationProposal(conversation, child);
  }

  function handleRetry() {
    const text = buildTurnRequestBody(null, messages).text;
    if (!text || !sendAssistantQuestion(conversation, text)) return;
    setTurnError(null);
  }

  const footer = runningTurnId !== null || turnError !== null ? (
    <>
      {runningTurnId !== null ? <AssistantStillAnswering t={t} /> : null}
      {turnError !== null ? (
        <AssistantTurnErrorNote
          disabled={composerBusy}
          error={turnError}
          onRetry={handleRetry}

          t={t}
        />
      ) : null}
    </>
  ) : null;

  // Capture membership when a message first opens. State updates change
  // what a proposal step can do while its position and answers stay intact.
  const cardMessage = assistantCardMessage(messages, interruptedIds, composerBusy, sendLocked);
  const canOpenCard = available && cardMessage !== null && closedCardFor !== cardMessage.id;
  const cardSteps = canOpenCard
    ? assistantCardSteps(cardMessage, proposalStates, cardSequence?.messageId === cardMessage.id ? cardSequence.steps : undefined)
    : [];
  if (canOpenCard && cardSequence?.messageId !== cardMessage.id && cardSteps.length > 0) {
    setCardSequence({ messageId: cardMessage.id, steps: cardSteps });
  }
  const cardVisible = cardSteps.length > 0;
  const stepProposals = cardSteps.flatMap((step) => step.kind === "proposal"
    ? [proposalStates[step.proposal.id]?.proposal ?? step.proposal]
    : []);
  const stepMessageProposals = cardVisible && cardMessage !== null ? assistantMessageProposals(cardMessage) : [];
  const proposalForStep = (id: string) => proposalStates[id]?.proposal ?? stepMessageProposals.find((part) => part.id === id);
  const refreshTargets = new Map<string, AssistantStepProposalRefreshTarget>();
  const revisionParents = new Map<string, AssistantPublicProposal>();
  const latestRevisions = new Map<string, AssistantPublicProposal>();
  for (const stepProposal of stepProposals) {
    let proposal = stepProposal;
    const visited = new Set([proposal.id]);
    while (true) {
      if (!proposalStates[proposal.id]?.pending) {
        if (assistantStepProposalOutstanding(proposal)) {
          refreshTargets.set(proposal.id, {
            id: proposal.id,
            expiresAt: proposal.status === "proposed" ? proposal.expiresAt : undefined,
          });
        } else if (proposal.batch && proposal.supersededBy === undefined && batchReviewMode(proposal.status, proposal.batch) !== null) {
          refreshTargets.set(proposal.id, { id: proposal.id, focusOnly: true });
        } else if (proposal.status === "executed" && proposal.undoExpiresAt !== null) {
          // The deadline gates new reads, while an admitted read keeps its own timeout.
          refreshTargets.set(proposal.id, { id: proposal.id, expiresAt: proposal.undoExpiresAt, focusOnly: true });
        }
      }
      const childId = proposal.supersededBy;
      if (childId === undefined || visited.has(childId)) break;
      visited.add(childId);
      const child = proposalForStep(childId);
      if (child === undefined) {
        revisionParents.set(childId, proposal);
        refreshTargets.set(childId, { id: childId, missing: true });
        break;
      }
      latestRevisions.set(stepProposal.id, child);
      proposal = child;
    }
  }
  const cancelStepProposalRead = useAssistantStepProposalRefresh({
    targets: [...refreshTargets.values()],
    generation: generationRef,
    onRefresh(proposal) {
      if (proposalsInFlightRef.current.has(proposal.id)) return;
      const parent = revisionParents.get(proposal.id);
      if (parent !== undefined) {
        if (proposal.threadId !== parent.threadId || proposal.messageId !== parent.messageId
          || proposal.tool !== parent.tool || proposal.display.action !== parent.display.action) return;
        appendAssistantConversationProposal(conversation, proposal);
      }
      setProposalStates((current) => {
        const previous = current[proposal.id];
        if (previous?.pending) return current;
        const prior = previous?.proposal;
        if (prior && !assistantStepProposalOutstanding(prior)) {
          const canUndo = prior.status === "executed" && (proposal.status === "undoing" || proposal.status === "undone");
          const sameStatus = prior.status === proposal.status && (prior.supersededBy === undefined || prior.supersededBy === proposal.supersededBy);
          if (!canUndo && !sameStatus) return current;
        }
        return {
          ...current,
          [proposal.id]: {
            errorKey: proposal.status === "proposed" ? previous?.errorKey ?? null : null,
            pending: false,
            proposal,
          },
        };
      });
    },
  });
  const hiddenProposalIds = cardVisible
    ? new Set(stepProposals.filter((proposal) => proposal.status === "proposed"
      && proposal.supersededBy === undefined && !assistantProposalExpired(proposal)).map((proposal) => proposal.id))
    : undefined;

  // Batch progress still needs a GET while the confirm POST blocks. Each
  // watcher follows one id, so a slow or settled batch cannot restart a peer.
  const batchProgressIds = assistantBatchProgressIds(messages, proposalStates).filter((id) => !refreshTargets.has(id));

  const hasThread = status !== null && status.available && messages.length > 0;
  const body =
    status === null || (status !== null && status.reason === "disabled") ? (
      <p className="px-4 py-6 text-sm text-muted-foreground">
        {status === null ? t("assistant.errorNetwork") : t("assistant.errorFailed")}
      </p>
    ) : status.reason === "not_configured" ? (
      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <p className="text-sm text-muted-foreground">{t("assistant.notConfigured")}</p>
        <Button size="sm" type="button" variant="outline" onClick={() => openSettings("ai")}>
          {t("assistant.openSettings")}
        </Button>
      </div>
    ) : status.reason === "requires_pro" ? (
      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <p className="text-sm text-muted-foreground">{t("assistant.requiresPro")}</p>
        <Button render={<Link to="/pricing" />} size="sm" type="button">
          {t("assistant.seePlans")}
        </Button>
      </div>
    ) : messages.length === 0 ? (
      <ConversationEmptyState description={t("assistant.readOnlyNote")} title={t("assistant.empty")} />
    ) : (
      <AssistantMessages
          footer={footer}
          hiddenProposalIds={hiddenProposalIds}
          interruptedIds={interruptedIds}
          messages={messages}
          onProposalAction={(kind, proposal) => {
            void handleProposalAction(kind, proposal);
          }}
          onProposalRevise={(proposal, removedItemKeys) => {
            void handleProposalRevise(proposal, removedItemKeys);
          }}
          onRetry={handleRetry}

          proposalStates={proposalStates}
          sendLocked={sendLocked}
          status={chatStatus}
          t={t}
        />
    );

  return (
    <section
      aria-label={t("assistant.title")}
      className={cn("flex h-full min-h-0 w-full flex-col bg-background", className)}
      onKeyDown={(event) => {
        // (41b) Esc in the history view goes back to the conversation without
        // closing the panel (on phones the sheet would); the delete dialog is
        // portaled, so its Escape never bubbles here.
        if (event.key !== "Escape" || event.defaultPrevented || !historyOpen) return;
        event.stopPropagation();
        handleHistoryBack();
      }}
    >
      {batchProgressIds.map((id) => (
        <AssistantBatchProgressWatch
          key={`${conversation.generation}:${id}`}
          generation={generationRef}
          id={id}
          setProposalStates={setProposalStates}
        />
      ))}
      <header className="flex h-14 shrink-0 items-center gap-1 border-b px-4">
        <IconSparkles aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{t("assistant.title")}</h2>
        <Button
          aria-label={t("assistant.newThread")}
          size="icon-sm"
          title={t("assistant.newThread")}
          type="button"
          variant="ghost"
          onClick={() => {
            void startNewThread();
          }}
        >
          <IconPlus aria-hidden="true" className="size-4" />
        </Button>
        <Button
          aria-label={t("assistant.history")}
          aria-expanded={historyOpen}
          ref={historyToggleRef}
          size="icon-sm"
          title={t("assistant.history")}
          type="button"
          variant={historyOpen ? "secondary" : "ghost"}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          <IconHistory aria-hidden="true" className="size-4" />
        </Button>
        <Button
          aria-label={t("assistant.close")}
          size="icon-sm"
          title={t("assistant.close")}
          type="button"
          variant="ghost"
          onClick={() => setOpen(false)}
        >
          <IconX aria-hidden="true" className="size-4" />
        </Button>
      </header>

      <div className="grid min-h-0 min-w-0 flex-1">
        {historyOpen ? (
          <div className="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col">
            <AssistantThreadList
              activeThreadId={activeThreadId}
              language={language}
              onBack={handleHistoryBack}
              onDelete={(id) => {
                void removeThread(id);
              }}
              onOpen={(id) => {
                void openThread(id);
              }}
              onRetry={handleHistoryRetry}
              t={t}
              threads={threads}
              threadsError={threadsError}
            />
          </div>
        ) : null}

        {/* Keep the conversation's dimensions while history is visible:
            collapsing it would reinitialize the message scroller. */}
        <div
          aria-hidden={historyOpen || undefined}
          className={cn("col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col", historyOpen && "invisible pointer-events-none")}
          inert={historyOpen || undefined}
        >
          {/* The thread scrolls in its own Conversation; the other states
              scroll here. */}
          <div className={cn("flex min-h-0 flex-1 flex-col", hasThread ? null : "overflow-y-auto")}>{body}</div>

          {available ? (
            cardVisible && cardMessage !== null ? (
              <AssistantAskCard
                key={cardMessage.id}
                proposalStates={proposalStates}
                revisions={latestRevisions}
                steps={cardSteps}
                t={t}
                onClose={() => setClosedCardFor(cardMessage.id)}
                onProposalAction={(kind, proposal) => handleProposalAction(kind, proposal)}
                onSend={handleSend}
              />
            ) : (
              <AssistantComposer
                busy={composerBusy}
                t={t}
                onSend={handleSend}
                onStop={() => {
                  void handleStop();
                }}
              />
            )
          ) : null}
        </div>
      </div>
    </section>
  );
}
