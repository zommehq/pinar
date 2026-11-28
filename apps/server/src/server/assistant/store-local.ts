import { readStoredAssistantAskRecord } from "../../components/assistant/assistant-client";
import {
  ASSISTANT_TURN_ABANDONED_CODE,
  assistantTurnAbandonedBefore,
  type AssistantListMessagesInput,
  type AssistantMessage,
  type AssistantProposalReceipt,
  type AssistantProposalReceiptPhase,
  type AssistantProposalRecord,
  type AssistantStore,
  type AssistantThread,
  type AssistantTransitionProposalInput,
  type AssistantReviseProposalInput,
} from "./store";

/** Which running turn a new turn may take over, and the code that closes it. */
export interface LocalAssistantTurnTakeover {
  abandonedBefore: string;
  errorCode: string;
}

/**
 * Structural shape of the synchronous assistant methods on `apps/cli/src/history.mjs`
 * (`SqliteHistoryDb` and `JsonHistoryDb`). Both return and accept the camelCase
 * contract objects from `store.ts`.
 */
export interface LocalAssistantDatabase {
  discardAssistantTurn(threadId: string, turnId: string): void;
  startAssistantTurn(message: AssistantMessage, takeover: LocalAssistantTurnTakeover): boolean;
  requestAssistantTurnStop(threadId: string, turnId: string, now: string): boolean;
  isAssistantTurnStopRequested(threadId: string, turnId: string): boolean;
  /** false when the turn's row was no longer running and the answer was ignored. */
  appendAssistantMessage(message: AssistantMessage): boolean;
  createAssistantProposal(record: AssistantProposalRecord): void;
  reviseAssistantProposal(input: AssistantReviseProposalInput): Promise<AssistantProposalRecord | null>;
  createAssistantThread(input: { id: string; now: string; title: string }): AssistantThread;
  deleteAssistantThread(id: string): boolean;
  getAssistantProposal(id: string): AssistantProposalRecord | null;
  getAssistantThread(id: string): AssistantThread | null;
  listAssistantMessages(threadId: string, input: AssistantListMessagesInput): AssistantMessage[];
  listAssistantProposalReceipts(proposalId: string, phase: AssistantProposalReceiptPhase): AssistantProposalReceipt[];
  listAssistantProposals(threadId: string): AssistantProposalRecord[];
  listAssistantThreads(input: { limit: number; offset: number }): AssistantThread[];
  recordAssistantProposalReceipt(receipt: AssistantProposalReceipt, leaseId: string): void;
  /**
   * One transaction around `run`, holding the database alone: its writes
   * commit when it resolves and roll back when it throws.
   */
  runAssistantTransaction<T>(run: () => Promise<T>, afterCommit?: () => Promise<void>): Promise<T>;
  transitionAssistantProposal(input: AssistantTransitionProposalInput): AssistantProposalRecord | null;
  /**
   * Runs `work` as a shared use of the database: it waits for an assistant
   * transaction of another context and holds the next one back until it ends.
   */
  withHistory<T>(work: () => T | Promise<T>): Promise<T>;
}

/**
 * Adapts the synchronous local history db to the `AssistantStore` promise
 * interface. Every call is a shared use of the database (#161): it runs
 * once no assistant transaction of another context runs, and none starts
 * before it ends, so it never reads uncommitted state nor writes into it.
 */
export function localAssistantStore(db: LocalAssistantDatabase): AssistantStore {
  const gated = <T>(call: () => T): Promise<T> => db.withHistory(call);
  return {
    discardTurn: (threadId, turnId) => gated(() => db.discardAssistantTurn(threadId, turnId)),
    startTurn: (message) =>
      gated(() =>
        db.startAssistantTurn(message, {
          abandonedBefore: assistantTurnAbandonedBefore(message.createdAt),
          errorCode: ASSISTANT_TURN_ABANDONED_CODE,
        })),
    requestTurnStop: (threadId, turnId, now) => gated(() => db.requestAssistantTurnStop(threadId, turnId, now)),
    isTurnStopRequested: (threadId, turnId) => gated(() => db.isAssistantTurnStopRequested(threadId, turnId)),
    appendMessage: (message) => gated(() => db.appendAssistantMessage(message)),
    createProposal: (record) => gated(() => db.createAssistantProposal(record)),
    reviseProposal: (input) => db.reviseAssistantProposal(input),
    createThread: (input) => gated(() => db.createAssistantThread(input)),
    deleteThread: (id) => gated(() => db.deleteAssistantThread(id)),
    getProposal: (id) => gated(() => db.getAssistantProposal(id)),
    getThread: (id) => gated(() => db.getAssistantThread(id)),
    listMessages: (threadId, input) => gated(() => db.listAssistantMessages(threadId, input).map((message) => {
      const { ask, fallbackText } = readStoredAssistantAskRecord(message.ask);
      return {
        ...message,
        ask,
        ...(fallbackText === undefined ? {} : { askTextFallback: fallbackText }),
      };
    })),
    listProposalReceipts: (proposalId, phase) => gated(() => db.listAssistantProposalReceipts(proposalId, phase)),
    listProposals: (threadId) => gated(() => db.listAssistantProposals(threadId)),
    listThreads: (input) => gated(() => db.listAssistantThreads(input)),
    recordProposalReceipt: (receipt, leaseId) => gated(() => db.recordAssistantProposalReceipt(receipt, leaseId)),
    transitionProposal: (input) => gated(() => db.transitionAssistantProposal(input)),
  };
}
