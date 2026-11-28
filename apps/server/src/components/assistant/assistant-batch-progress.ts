// The read-only progress polling of the batch proposals still executing
// (contract: GET /api/assistant/proposals/:id never executes or recovers a
// write). One request at a time, round-robin over the ids, an interval
// between requests and a deadline overall. The cancel aborts the request in
// flight and clears the timers: nothing is fetched or reported after it. A
// generation cell drops the answers of a conversation the user already
// switched away from (a late answer never overwrites a new conversation).
import {
  ASSISTANT_PROPOSAL_READ_TIMEOUT_MS,
  assistantMessageProposals,
  type AssistantPublicProposal,
  type AssistantUIMessage,
  pollAssistantProposal,
} from "./assistant-client";

/** The card state the ids helper reads (the panel's per-proposal state). */
export interface AssistantBatchProgressCardState {
  pending: boolean;
  proposal: AssistantPublicProposal | null;
}

/**
 * The batch proposals the progress polling must track: the ones still
 * executing, and the ones still proposed whose card action is in flight —
 * the confirm POST is blocking, so the client state stays proposed+pending
 * while it runs, and the read-only GET is what shows the persisted progress
 * meanwhile. The effective proposal is the card state's when there is one.
 * Sorted, de-duplicated: the stable key the panel's effect re-arms on.
 */
export function assistantBatchProgressIds(
  messages: readonly AssistantUIMessage[],
  proposalStates: Readonly<Record<string, AssistantBatchProgressCardState | undefined>>,
): string[] {
  const ids = new Set<string>();
  for (const message of messages) {
    for (const proposal of assistantMessageProposals(message)) {
      if (proposal.batch === undefined) continue;
      const state = proposalStates[proposal.id];
      const current = state?.proposal ?? proposal;
      if (current.status === "executing" || (current.status === "proposed" && state?.pending === true)) {
        ids.add(proposal.id);
      }
    }
  }
  return [...ids].sort();
}

/** The timers of the progress polling; tests inject a manual clock. */
export interface AssistantBatchProgressScheduler<Timer> {
  clearTimeout: (timer: Timer) => void;
  setTimeout: (callback: () => void, delay: number) => Timer;
}

/** How often the progress polling asks the read-only producer. */
export const ASSISTANT_BATCH_PROGRESS_INTERVAL_MS = 2_000;
/** One progress request's limit: past it the request is aborted and the next round retries. */
export const ASSISTANT_BATCH_PROGRESS_REQUEST_TIMEOUT_MS = ASSISTANT_PROPOSAL_READ_TIMEOUT_MS;
/**
 * The polling's overall limit, whatever the requests do: 10 minutes, past
 * the longest a per-item batch of at most 500 targets may run.
 */
export const ASSISTANT_BATCH_PROGRESS_DEADLINE_MS = 10 * 60_000;

export interface WatchAssistantBatchProgressInput<Timer> {
  /** False suspends network requests while the document is hidden. */
  canPoll?: () => boolean;
  deadlineMs?: number;
  /** The read-only polling producer (pollAssistantProposal in production): null is definitive (a 404, say); a rejection is retried. */
  fetchProposal?: (id: string, signal: AbortSignal) => Promise<AssistantPublicProposal | null>;
  /** The conversation generation cell: an answer of a switched-away conversation is dropped. */
  generation: { current: number };
  /** The ids of the batch proposals still executing. */
  ids: string[];
  intervalMs?: number;
  /** Called with each settled-or-progressing answer, once per request, never after the cancel. */
  onProgress: (proposal: AssistantPublicProposal) => void;
  requestTimeoutMs?: number;
  scheduler: AssistantBatchProgressScheduler<Timer>;
}

/**
 * Poll the given batch proposals every `intervalMs` until each one
 * settles (a status other than proposed or executing), answers definitively
 * (null) or the polling gives up (the deadline). A `proposed` answer is not
 * settled while this loop tracks the id: the confirm POST is blocking, so
 * the first read may still answer proposed before the server claims it —
 * the loop keeps asking until the claim (executing), the card settles (the
 * panel cancels through the ids key) or the deadline. Returns the cancel,
 * which the panel runs on unmount and on a conversation switch: it aborts
 * the request in flight, clears the timers, and nothing is fetched or
 * reported after it.
 */
export function watchAssistantBatchProgresses<Timer>({
  canPoll,
  deadlineMs = ASSISTANT_BATCH_PROGRESS_DEADLINE_MS,
  fetchProposal = pollAssistantProposal,
  generation,
  ids,
  intervalMs = ASSISTANT_BATCH_PROGRESS_INTERVAL_MS,
  onProgress,
  requestTimeoutMs = ASSISTANT_BATCH_PROGRESS_REQUEST_TIMEOUT_MS,
  scheduler,
}: WatchAssistantBatchProgressInput<Timer>): () => void {
  const generationAtStart = generation.current;
  // Round-robin queue; duplicates collapse, the order is the one given.
  const queue = [...new Set(ids)];
  let done = false;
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
  const deadlineTimer = scheduler.setTimeout(finish, deadlineMs);
  const schedule = () => {
    nextTimer = scheduler.setTimeout(() => {
      nextTimer = null;
      void tick();
    }, intervalMs);
  };
  const tick = async () => {
    if (done) return;
    if (generation.current !== generationAtStart) {
      finish();
      return;
    }
    if (canPoll?.() === false) {
      schedule();
      return;
    }
    const id = queue.shift();
    if (id === undefined) {
      finish();
      return;
    }
    const controller = new AbortController();
    request = controller;
    const timedOut = new Promise<undefined>((resolve) => {
      requestTimer = scheduler.setTimeout(() => {
        requestTimer = null;
        controller.abort();
        resolve(undefined);
      }, requestTimeoutMs);
    });
    let answer: AssistantPublicProposal | null | undefined;
    try {
      answer = await Promise.race([fetchProposal(id, controller.signal), timedOut]);
    } catch {
      // A failed, timed out or aborted request: this id retries on the next round.
      answer = undefined;
    }
    if (done) return;
    const aborted = controller.signal.aborted;
    clearRequest();
    if (generation.current !== generationAtStart) {
      finish();
      return;
    }
    if (aborted || answer === undefined || canPoll?.() === false) {
      // Retry failed requests and answers delivered while hidden.
      queue.push(id);
    } else if (answer === null) {
      // Definitive (the proposal or its thread is gone): stop tracking this id.
    } else {
      onProgress(answer);
      // The confirm POST is blocking: a proposed answer is not settled while
      // the loop tracks the id (it got in because the card is proposed and
      // pending, or already executing). The loop keeps asking until the claim
      // lands or the card settles — the panel cancels through the ids key.
      if (answer.status === "executing" || answer.status === "proposed") queue.push(id);
    }
    if (queue.length === 0) {
      finish();
      return;
    }
    schedule();
  };
  schedule();
  return finish;
}
