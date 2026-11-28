// One assistant conversation bound to its own SDK Chat. Switching
// conversations never reuses the previous Chat: a stream interrupted mid-way
// (late deltas, a late data-thread) still addresses the Chat it started from,
// so it can never touch the messages of another conversation.
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import {
  assistantRunningTurn,
  buildTurnRequestBody,
  fetchAssistantThread,
  pollAssistantProposal,
  pollAssistantThread,
  readAssistantProposalAfterAction,
  requestAssistantTurnStop,
  reviseAssistantProposal,
  runAssistantProposalAction,
  threadMessagesToUiMessages,
  PROPOSAL_REVISION_CONFLICT_CODES,
  assistantProposalErrorKey,
  isAssistantPublicProposal,
  type AssistantProposalActionKind,
  type AssistantPublicProposal,
  type AssistantThreadDetail,
  type AssistantUIMessage,
} from "./assistant-client";
import type { AssistantProposalCardState } from "./AssistantMessages";

/**
 * A single assistant conversation: the real SDK Chat, the id passed to the
 * SDK (`assistant:new:<n>` or `assistant:<threadId>`), the generation it was
 * created with (bumped on every switch) and the thread id it knows (null
 * until the first turn's `data-thread`). The turn Stop addresses:
 * - `streamTurnId`: the turn this Chat streams, from its `data-thread`; null
 *   once a new question is sent until that question's own `data-thread`;
 * - `turnId`: the latest turn known, from a `data-thread` or a reopened
 *   thread's polling; a send, refused or not, never clears it.
 * And what holds every send back: `remoteRunning` (a turn this Chat does
 * not stream is still answering, a reopened thread's) and `stopPending` (a
 * Stop waits for the server).
 */
export interface AssistantConversation {
  chat: Chat<AssistantUIMessage>;
  chatId: string;
  generation: number;
  remoteRunning: { current: boolean };
  stopPending: { current: boolean };
  streamTurnId: { current: string | null };
  threadId: { current: string | null };
  turnId: { current: string | null };
}

/**
 * The panel hooks shared by the callbacks of every conversation. `generation`
 * is the cell the callbacks check to drop events of a conversation the user
 * already switched away from.
 */
export interface AssistantConversationHooks {
  generation: { current: number };
  /** A `data-thread` arrived on the current conversation: record the list entry. */
  onThreadEntry?: (thread: { id: string; now: string; title: string }) => void;
  /** A `data-thread` arrived on the current conversation: the active thread id changed. */
  onActiveThreadCreated?: (threadId: string) => void;
  onTurnError?: (error: Error) => void;
  /** A turn of the current conversation was aborted (Stop, or the request aborted); the messages as it left them. */
  onTurnAborted?: (messages: AssistantUIMessage[]) => void;
}

export interface AssistantConversationInit {
  chatId: string;
  generation: number;
  threadId: string | null;
  /** The turn a reopened thread found still running (its Stop target). */
  turnId?: string | null;
  messages: AssistantUIMessage[];
  hooks: AssistantConversationHooks;
  /** The fetch used by the transport (the global fetch in production). */
  fetch?: typeof globalThis.fetch;
}

export function createAssistantConversation(init: AssistantConversationInit): AssistantConversation {
  const conversation: AssistantConversation = {
    chat: undefined as unknown as Chat<AssistantUIMessage>,
    chatId: init.chatId,
    generation: init.generation,
    remoteRunning: { current: false },
    stopPending: { current: false },
    streamTurnId: { current: null },
    threadId: { current: init.threadId },
    turnId: { current: init.turnId ?? null },
  };
  conversation.chat = new Chat<AssistantUIMessage>({
    id: init.chatId,
    messages: init.messages,
    transport: new DefaultChatTransport<AssistantUIMessage>({
      api: "/api/assistant/turn",
      fetch: init.fetch,
      prepareSendMessagesRequest: ({ body, messages }) => {
        // A new turn: its stream has no turn id until its data-thread. The
        // latest known turn (turnId) stays: the send may still be refused.
        conversation.streamTurnId.current = null;
        return {
          body: {
            ...buildTurnRequestBody(conversation.threadId.current, messages),
            ...body,
          },
        };
      },
    }),
    onData: (part) => {
      if (part.type !== "data-thread") return;
      const data = part.data;
      if (typeof data !== "object" || data === null || !("id" in data)) return;
      const id = data.id;
      if (typeof id !== "string" || id === "") return;
      const title = "title" in data && typeof data.title === "string" ? data.title : "";
      conversation.threadId.current = id;
      if ("turnId" in data && typeof data.turnId === "string" && data.turnId !== "") {
        conversation.streamTurnId.current = data.turnId;
        conversation.turnId.current = data.turnId;
      }
      // This event belongs to this conversation only: a stream from a
      // switched-away conversation kept the generation it was created with,
      // so its late `data-thread` cannot re-associate the active thread id.
      if (init.hooks.generation.current !== conversation.generation) return;
      init.hooks.onActiveThreadCreated?.(id);
      init.hooks.onThreadEntry?.({ id, now: new Date().toISOString(), title });
    },
    onError: (error) => {
      if (init.hooks.generation.current !== conversation.generation) return;
      init.hooks.onTurnError?.(error);
    },
    onFinish: ({ isAbort, messages }) => {
      // An aborted turn ends without an error: the panel marks the answer
      // as interrupted. Same generation rule as onError: the stop of a
      // conversation switch belongs to the one being left.
      if (!isAbort) return;
      if (init.hooks.generation.current !== conversation.generation) return;
      init.hooks.onTurnAborted?.(messages);
    },
  });
  return conversation;
}

export interface AssistantConversationStore {
  /** The conversation being left. */
  current: AssistantConversation;
  hooks: AssistantConversationHooks;
  /** The id of the most recently requested thread open. */
  requestedThreadRef: { current: string | null };
  /** Counter for the ids of new conversations. */
  newThreadCountRef: { current: number };
}

/**
 * Switch to a fresh (empty) conversation: wait for the current stream to be
 * interrupted, then build the fresh Chat. The returned conversation is the
 * one the panel must activate. A thread open still in flight is invalidated:
 * its answer may no longer switch the panel away from the new conversation.
 */
export async function startAssistantConversation(
  store: AssistantConversationStore,
): Promise<AssistantConversation> {
  await store.current.chat.stop();
  store.requestedThreadRef.current = null;
  const generation = store.hooks.generation.current + 1;
  store.hooks.generation.current = generation;
  store.newThreadCountRef.current += 1;
  return createAssistantConversation({
    chatId: `assistant:new:${store.newThreadCountRef.current}`,
    generation,
    hooks: store.hooks,
    messages: [],
    threadId: null,
  });
}

export type OpenAssistantConversationResult =
  /** `runningTurnId`: the turn the thread is still answering, if any. */
  | { conversation: AssistantConversation; kind: "switched"; runningTurnId: string | null }
  /** The thread is gone (404) or the answer was invalid: refresh the list. */
  | { kind: "gone" }
  /** A newer open request superseded this one: its answer is stale. */
  | { kind: "superseded" };

/**
 * Open a stored conversation: wait for the current stream to be interrupted,
 * fetch the thread, and build the fresh Chat seeded with the stored messages.
 * Out-of-order answers are discarded: only the most recently requested
 * conversation may switch.
 */
export async function openAssistantConversation(
  store: AssistantConversationStore,
  id: string,
  fetchThread: (id: string) => Promise<AssistantThreadDetail | null> = fetchAssistantThread,
): Promise<OpenAssistantConversationResult> {
  store.requestedThreadRef.current = id;
  await store.current.chat.stop();
  const loaded = await fetchThread(id);
  if (store.requestedThreadRef.current !== id) return { kind: "superseded" };
  if (loaded === null) return { kind: "gone" };
  const generation = store.hooks.generation.current + 1;
  store.hooks.generation.current = generation;
  const runningTurnId = assistantRunningTurn(loaded.messages)?.id ?? null;
  const conversation = createAssistantConversation({
    chatId: `assistant:${id}`,
    generation,
    hooks: store.hooks,
    messages: threadMessagesToUiMessages(loaded.messages, loaded.proposals),
    threadId: id,
    turnId: runningTurnId,
  });
  conversation.remoteRunning.current = runningTurnId !== null;
  return { conversation, kind: "switched", runningTurnId };
}

/**
 * Stop the current conversation's in-flight stream. The panel's unmount
 * cleanup uses this: the SDK does not stop a Chat managed outside the hook
 * (isExternallyManaged in @ai-sdk/react), so closing the panel mid-turn must
 * interrupt the stream itself. Conversation switches already stop before
 * switching; this covers the unmount.
 */
export function stopAssistantConversation(conversation: AssistantConversation): void {
  void conversation.chat.stop();
}

/** The timers of the Stop cap and the running-turn polling; tests inject a manual clock. */
export interface AssistantTimerScheduler<Timer> {
  clearTimeout: (timer: Timer) => void;
  setTimeout: (callback: () => void, delay: number) => Timer;
}

/** How long Stop waits for the server's answer before it stops the stream anyway. */
export const ASSISTANT_STOP_WAIT_MS = 3_000;

export interface StopAssistantTurnOptions<Timer> {
  /** The stop request (requestAssistantTurnStop in production). */
  requestStop?: (threadId: string, turnId: string) => Promise<boolean | null>;
  scheduler: AssistantTimerScheduler<Timer>;
  waitMs?: number;
}

function chatBusy(conversation: AssistantConversation): boolean {
  return conversation.chat.status === "submitted" || conversation.chat.status === "streaming";
}

/** Whether a question may not be sent now: a remote turn still answers, or a Stop is pending. */
export function assistantSendBlocked(conversation: AssistantConversation): boolean {
  return conversation.remoteRunning.current || conversation.stopPending.current;
}

/**
 * Send a question (the composer, Try again, an ask option), unless
 * assistantSendBlocked: then nothing is posted and false is returned.
 */
export function sendAssistantQuestion(conversation: AssistantConversation, text: string): boolean {
  if (assistantSendBlocked(conversation)) return false;
  void conversation.chat.sendMessage({ text });
  return true;
}

// The turn Stop addresses: the streamed one while this Chat streams, else
// the latest known (a reopened thread's running turn).
function stopTarget(conversation: AssistantConversation, streaming: boolean): string | null {
  return streaming ? conversation.streamTurnId.current : conversation.turnId.current;
}

/**
 * Stop the conversation's turn (#159): ask the server to stop the turn the
 * stream named, wait up to `waitMs` for its answer, then stop the stream.
 * The stream stop is bound to that turn: after the wait it only runs while
 * the Chat still runs the same turn (the same turn id and, when the turn was
 * streaming, still streaming), so a late answer never aborts the next turn.
 * Resolves with the server's answer: `true` when it stopped the turn (its
 * partial is stored as stopped), `false` when the turn had already ended,
 * null without a turn id, a failed request or no answer in time.
 */
export async function stopAssistantTurn<Timer>(
  conversation: AssistantConversation,
  { requestStop = requestAssistantTurnStop, scheduler, waitMs = ASSISTANT_STOP_WAIT_MS }: StopAssistantTurnOptions<Timer>,
): Promise<boolean | null> {
  const threadId = conversation.threadId.current;
  const streaming = chatBusy(conversation);
  const turnId = stopTarget(conversation, streaming);
  let stopped: boolean | null = null;
  conversation.stopPending.current = true;
  try {
    if (threadId !== null && turnId !== null) {
      let cancelWait = () => {};
      const wait = new Promise<null>((resolve) => {
        const timer = scheduler.setTimeout(() => resolve(null), waitMs);
        cancelWait = () => scheduler.clearTimeout(timer);
      });
      try {
        stopped = await Promise.race([requestStop(threadId, turnId).catch(() => null), wait]);
      } finally {
        cancelWait();
      }
    }
    const sameTurn = stopTarget(conversation, streaming) === turnId && (!streaming || chatBusy(conversation));
    if (sameTurn) await conversation.chat.stop();
  } finally {
    conversation.stopPending.current = false;
  }
  return stopped;
}

/** The polling interval of a turn still answering on a reopened thread. */
export const ASSISTANT_RUNNING_POLL_MS = 2_000;
/** Polls before giving up (failed and timed-out requests included). */
export const ASSISTANT_RUNNING_POLL_MAX_ATTEMPTS = 150;
/**
 * The polling's overall limit, whatever the requests do: 5 minutes, past
 * the server's abandonment limit (ASSISTANT_TURN_ABANDONED_AFTER_MS, 270 s),
 * when the next turn may take the thread over.
 */
export const ASSISTANT_RUNNING_POLL_DEADLINE_MS = 5 * 60_000;
/** One thread request's limit: past it the request is aborted and counts as failed. */
export const ASSISTANT_RUNNING_POLL_REQUEST_TIMEOUT_MS = 10_000;

export interface WatchAssistantRunningTurnInput<Timer> {
  deadlineMs?: number;
  /** null: the thread is gone (definitive); a rejection is retried. */
  fetchThread?: (id: string, signal: AbortSignal) => Promise<AssistantThreadDetail | null>;
  intervalMs?: number;
  maxAttempts?: number;
  requestTimeoutMs?: number;
  scheduler: AssistantTimerScheduler<Timer>;
  threadId: string;
  /**
   * The turn Stop addresses (the conversation's turnId): kept on the turn
   * the polling sees running, which may be a newer one another tab started.
   * A Stop already in flight keeps the id it captured.
   */
  turnId?: { current: string | null };
  /**
   * Called once: with the thread detail when no turn is running any more
   * (final, error or stopped), or null when the thread is gone or the
   * polling gave up (attempts or deadline). Never after the cancel.
   */
  onSettled: (detail: AssistantThreadDetail | null) => void;
}

/**
 * Poll a thread whose turn is still answering (#160) every `intervalMs`, one
 * request at a time, each aborted after `requestTimeoutMs`. It gives up
 * after `maxAttempts` requests or at `deadlineMs`, even while a request
 * hangs. Returns the cancel, which the panel runs on unmount and on a
 * conversation switch: it aborts the request in flight, and nothing is
 * fetched or reported after it.
 */
export function watchAssistantRunningTurn<Timer>({
  deadlineMs = ASSISTANT_RUNNING_POLL_DEADLINE_MS,
  fetchThread = pollAssistantThread,
  intervalMs = ASSISTANT_RUNNING_POLL_MS,
  maxAttempts = ASSISTANT_RUNNING_POLL_MAX_ATTEMPTS,
  onSettled,
  requestTimeoutMs = ASSISTANT_RUNNING_POLL_REQUEST_TIMEOUT_MS,
  scheduler,
  threadId,
  turnId,
}: WatchAssistantRunningTurnInput<Timer>): () => void {
  let done = false;
  let attempts = 0;
  let nextTimer: Timer | null = null;
  let requestTimer: Timer | null = null;
  let request: AbortController | null = null;
  const clearRequest = () => {
    if (requestTimer !== null) scheduler.clearTimeout(requestTimer);
    requestTimer = null;
    request?.abort();
    request = null;
  };
  const finish = () => {
    done = true;
    scheduler.clearTimeout(deadlineTimer);
    if (nextTimer !== null) scheduler.clearTimeout(nextTimer);
    nextTimer = null;
    clearRequest();
  };
  const settle = (detail: AssistantThreadDetail | null) => {
    if (done) return;
    finish();
    onSettled(detail);
  };
  const deadlineTimer = scheduler.setTimeout(() => settle(null), deadlineMs);
  const schedule = () => {
    nextTimer = scheduler.setTimeout(() => {
      nextTimer = null;
      void tick();
    }, intervalMs);
  };
  const tick = async () => {
    attempts += 1;
    const controller = new AbortController();
    request = controller;
    const timedOut = new Promise<undefined>((resolve) => {
      requestTimer = scheduler.setTimeout(() => {
        requestTimer = null;
        controller.abort();
        resolve(undefined);
      }, requestTimeoutMs);
    });
    let detail: AssistantThreadDetail | null | undefined;
    try {
      detail = await Promise.race([fetchThread(threadId, controller.signal), timedOut]);
    } catch {
      // A failed or aborted request: try again on the next tick.
      detail = undefined;
    }
    if (done) return;
    clearRequest();
    if (detail === null) {
      settle(null);
      return;
    }
    if (detail !== undefined) {
      const running = assistantRunningTurn(detail.messages);
      if (running === null) {
        settle(detail);
        return;
      }
      if (turnId !== undefined) turnId.current = running.id;
    }
    if (attempts >= maxAttempts) {
      settle(null);
      return;
    }
    schedule();
  };
  schedule();
  return finish;
}

/**
 * Attach the revision to its assistant turn using persisted proposal identity:
 * live SDK message ids can differ from the server's messageId. Restored turns
 * carry the same proposal metadata. Refuse missing/ambiguous targets and keep
 * attachment idempotent by child id, without changing SDK/protocol ids.
 */
export function appendAssistantProposalPart(
  messages: readonly AssistantUIMessage[],
  child: AssistantPublicProposal,
): AssistantUIMessage[] | null {
  const targets = messages.filter((message) => message.role === "assistant" && message.parts.some(
    (part) => part.type === "data-proposal" && "data" in part && isAssistantPublicProposal(part.data)
      && part.data.messageId === child.messageId
      && part.data.threadId === child.threadId
      && part.data.tool === child.tool
      && part.data.display.action === child.display.action,
  ));
  if (targets.length !== 1) return null;
  return messages.map((message) => {
    if (message !== targets[0]) return message;
    const already = message.parts.some(
      (part) => part.type === "data-proposal" && "data" in part && isAssistantPublicProposal(part.data) && part.data.id === child.id,
    );
    if (already) return message;
    return { ...message, parts: [...message.parts, { data: child, type: "data-proposal" as const }] };
  });
}

// The SDK owns a separate in-flight message snapshot. A later delta can
// replace chat.messages after a revision's local append. Keep accepted children
// on this Chat only, and reconcile them after each SDK write, by persisted turn
// identity. Weak ownership lets the Chat and its subscription be collected.
const revisionChildren = new WeakMap<Chat<AssistantUIMessage>, Map<string, AssistantPublicProposal>>();

/** The Panel's attachment path, including revisions accepted during streaming. */
export function appendAssistantConversationProposal(
  conversation: AssistantConversation,
  child: AssistantPublicProposal,
): void {
  const chat = conversation.chat;
  // Refuse a foreign/missing target before remembering anything to reconcile.
  if (appendAssistantProposalPart(chat.messages, child) === null) return;
  let children = revisionChildren.get(chat);
  if (children === undefined) {
    children = new Map();
    revisionChildren.set(chat, children);
    const accepted = children;
    chat["~registerMessagesCallback"](() => {
      let messages = chat.messages;
      for (const proposal of accepted.values()) {
        messages = appendAssistantProposalPart(messages, proposal) ?? messages;
      }
      // Existing parts retain their references: avoid a recursive SDK write
      // when every accepted child is already present (or has no target).
      if (messages.some((message, index) => message !== chat.messages[index])) chat.messages = messages;
    });
  }
  children.set(child.id, child);
  const attached = appendAssistantProposalPart(chat.messages, child);
  if (attached !== null) chat.messages = attached;
}

/** The card states of the current conversation, per proposal id. */
export type AssistantProposalCardStates = Record<string, AssistantProposalCardState>;

/** What a card action needs from the panel. */
export interface AssistantProposalActionStore {
  /** The conversation generation cell (the one in the conversation hooks). */
  generation: { current: number };
  /** The ids of the proposals with an action in flight. */
  inFlight: Set<string>;
  /**
   * Reads the person's preferences again (DeliveryPreferencesProvider
   * refresh): called once a preferences proposal ends executed or undone,
   * so the open page stops using the values it had before.
   */
  onPreferencesChanged?: () => Promise<void>;
  /** Cancels proposal reconciliation when the panel leaves this conversation. */
  readLifetime?: AbortSignal;
  setProposalStates: (update: (current: AssistantProposalCardStates) => AssistantProposalCardStates) => void;
}

// A preferences proposal whose answer says it ran or was undone, whether the
// action itself settled it or the thread read after a conflict did.
function changedPreferences(kind: AssistantProposalActionKind, proposal: AssistantPublicProposal): boolean {
  return kind !== "reject"
    && proposal.tool === "pinar.update_preferences"
    && (proposal.status === "executed" || proposal.status === "undone");
}

/**
 * Run one card action for the current conversation. One action per proposal
 * at a time: `inFlight` drops a second click before the disabled buttons
 * render. The answer is applied only while the generation the action started
 * in is still current: after any switch (even back to the same thread, whose
 * reopening loaded fresher proposals) a late answer is discarded.
 */
export async function applyAssistantProposalAction(
  store: AssistantProposalActionStore,
  kind: AssistantProposalActionKind,
  proposal: AssistantPublicProposal,
): Promise<boolean> {
  if (store.inFlight.has(proposal.id)) return false;
  store.inFlight.add(proposal.id);
  const generation = store.generation.current;
  store.setProposalStates((current) => ({
    ...current,
    [proposal.id]: { errorKey: null, pending: true, proposal: current[proposal.id]?.proposal ?? null },
  }));
  try {
    const outcome = await runAssistantProposalAction(kind, proposal, store.readLifetime);
    // The preferences changed whatever conversation is open now.
    const refreshed = changedPreferences(kind, outcome.proposal) ? store.onPreferencesChanged?.() : undefined;
    if (store.generation.current === generation && !store.readLifetime?.aborted) {
      store.setProposalStates((current) => ({
        ...current,
        [proposal.id]: {
          errorKey: outcome.errorKey,
          pending: false,
          proposal: outcome.errorKey === null ? outcome.proposal : current[proposal.id]?.proposal ?? outcome.proposal,
        },
      }));
    }
    await refreshed;
    return outcome.errorKey === null;
  } finally {
    store.inFlight.delete(proposal.id);
  }
}

/**
 * Run the batch selection revision (the contract's POST revise) for the
 * current conversation. The same one-action-per-proposal rule as the other
 * card actions (`inFlight` by proposal id) and the same generation rule: an
 * answer that arrives after a switch is dropped. On success the child gets a
 * fresh entry (its own id, TTL and preview) and is returned so the panel can
 * attach it to the original message; the parent adopts its refetched state
 * (the read-only GET), or the local projection of the atomic replace —
 * rejected+supersededBy for a proposed parent, and only supersededBy added
 * for an executed partial one, which keeps its status, counts and undo. A
 * failed request keeps the parent's proposal and shows the mapped note; a
 * 409 refetches the thread for the parent's real state and returns its
 * matching revision child through the same attachment path as success.
 */
export async function applyAssistantProposalRevise(
  store: AssistantProposalActionStore,
  proposal: AssistantPublicProposal,
  removedItemKeys: string[],
): Promise<AssistantPublicProposal | null> {
  if (store.inFlight.has(proposal.id)) return null;
  store.inFlight.add(proposal.id);
  const generation = store.generation.current;
  store.setProposalStates((current) => ({
    ...current,
    [proposal.id]: { errorKey: null, pending: true, proposal: current[proposal.id]?.proposal ?? proposal },
  }));
  try {
    const result = await reviseAssistantProposal(proposal.id, removedItemKeys);
    if (store.generation.current !== generation || store.readLifetime?.aborted) return null;
    if (!result.ok) {
      let parent = proposal;
      let errorKey = assistantProposalErrorKey(result.code);
      if (PROPOSAL_REVISION_CONFLICT_CODES.has(result.code)) {
        // The parent moved on (or a competing revision won): its real state,
        // and the child of that revision, is in the thread.
        const detail = await readAssistantProposalAfterAction((signal) => pollAssistantThread(proposal.threadId, signal), store.readLifetime);
        if (store.generation.current !== generation || store.readLifetime?.aborted) return null;
        const current = detail?.proposals.find((item) => item.id === proposal.id);
        if (current !== undefined) {
          const child = detail?.proposals.find((item) => item.id === current.supersededBy
            && item.id !== proposal.id
            && item.threadId === proposal.threadId
            && item.messageId === proposal.messageId
            && item.tool === proposal.tool
            && item.display.action === proposal.display.action);
          store.setProposalStates((states) => ({
            ...states,
            [proposal.id]: { errorKey: null, pending: false, proposal: current },
            ...(child !== undefined ? { [child.id]: { errorKey: null, pending: false, proposal: child } } : {}),
          }));
          return child ?? null;
        }
      }
      store.setProposalStates((states) => ({
        ...states,
        [proposal.id]: { errorKey, pending: false, proposal: parent },
      }));
      return null;
    }
    // The 200 child proves the atomic replace. The parent's authoritative
    // state comes from the read-only GET; the fallback projection keeps its
    // own status (an executed partial parent stays executed with its undo)
    // and only adds the child's id.
    const refetched = await readAssistantProposalAfterAction((signal) => pollAssistantProposal(proposal.id, signal), store.readLifetime);
    if (store.generation.current !== generation || store.readLifetime?.aborted) return null;
    const parent = refetched ?? (proposal.status === "proposed"
      ? { ...proposal, status: "rejected" as const, supersededBy: result.proposal.id }
      : { ...proposal, supersededBy: result.proposal.id });
    store.setProposalStates((states) => ({
      ...states,
      [proposal.id]: { errorKey: null, pending: false, proposal: parent },
      [result.proposal.id]: { errorKey: null, pending: false, proposal: result.proposal },
    }));
    return result.proposal;
  } finally {
    store.inFlight.delete(proposal.id);
  }
}
