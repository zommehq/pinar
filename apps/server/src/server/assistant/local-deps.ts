// Local-app dependencies for handleAssistantRequest (contract sections 2
// and 5). The local app is a single-person app: there is no rate limit and
// no plan gate; availability is the ai.json configuration, read with the
// same functions the rest of the local AI surface uses (readAiSettings and
// localAiVault).
//
// Proposals (F2 contract section 3): the state reader reads the same
// history database, and confirm/undo run through the same local MCP
// handlers as the turn's reads, because the local app already writes.
// Each confirm or undo step runs in one transaction of the history database
// (#161, localAssistantProposalWriter).
//
// Pin search (F3 contract §3.2): the runtime attached to the history
// database (retrieval/runtime-local.ts), only while the AI is configured.

import { historyDatabase } from "../api.local";
import { localMcpHandlers } from "../local-mcp";
import { assistantCodeModeEnabled } from "./extra-tools";
import type { AssistantRequestDeps } from "./http";
import { receiptingScope, type AssistantProposalWriter } from "./proposals";
import { localAiConfigured, localAiSettings, localAssistantEndpoint, localPinSearch, type LocalHistoryGate } from "./retrieval/runtime-local";
import type { AssistantStateReader } from "./state-reader";
import { localAssistantStateReader } from "./state-reader-local";
import { localAssistantStore, type LocalAssistantDatabase } from "./store-local";
import type { AssistantToolHost } from "./tools";

type LocalMcpStore = Parameters<typeof localMcpHandlers>[0];

/**
 * Runs each confirm or undo step in one transaction of the history database
 * (history.mjs runAssistantTransaction): the revalidation, the MCP calls,
 * their receipts and the final write commit together, or a throw rolls all
 * of them back. The screenshot file of a deleted session is the one effect
 * outside the database: it is removed after the commit, never on a rollback,
 * and before the database is released, so an upload waiting to save the same
 * capture again cannot land in between; the cleanup also keeps a file that a
 * live session still references.
 */
export function localAssistantProposalWriter(input: {
  database: LocalAssistantDatabase & LocalMcpStore;
  origin: string;
  reader: AssistantStateReader;
}): AssistantProposalWriter {
  const store = localAssistantStore(input.database);
  return {
    atomicStep: true,
    async run(step, body) {
      const cleanups: Array<() => Promise<void>> = [];
      const handlers = localMcpHandlers(input.database, input.origin, { deferFileCleanup: (cleanup) => cleanups.push(cleanup) });
      const host: AssistantToolHost = { callTool: (name, args) => handlers.callTool(name, args) };
      return input.database.runAssistantTransaction(
        () => body(receiptingScope({ host, reader: input.reader, store }, step)),
        async () => {
          for (const cleanup of cleanups) {
            try {
              await cleanup();
            } catch {
              // The row is gone; a file left behind is only an orphan.
            }
          }
        },
      );
    },
  };
}

// The state reader with each read a shared use of the history database.
function gatedStateReader(reader: AssistantStateReader, gate: LocalHistoryGate): AssistantStateReader {
  return {
    batch: (id) => gate.withHistory(() => reader.batch(id)),
    collection: (id) => gate.withHistory(() => reader.collection(id)),
    collectionPlacements: (projectId) => gate.withHistory(() => reader.collectionPlacements(projectId)),
    comment: (sessionId, pinId, commentId) => gate.withHistory(() => reader.comment(sessionId, pinId, commentId)),
    pin: (sessionId, pinId) => gate.withHistory(() => reader.pin(sessionId, pinId)),
    preferences: (keys) => gate.withHistory(() => reader.preferences(keys)),
    project: (id) => gate.withHistory(() => reader.project(id)),
    projectOrder: () => gate.withHistory(() => reader.projectOrder()),
    session: (id) => gate.withHistory(() => reader.session(id)),
    sessionOrder: (collectionId) => gate.withHistory(() => reader.sessionOrder(collectionId)),
    share: (resourceType, resourceId) => gate.withHistory(() => reader.share(resourceType, resourceId)),
  };
}

export function localAssistantDeps(request: Request): AssistantRequestDeps {
  // The same origin /api/mcp uses for tool results and links.
  const origin = new URL(request.url).origin;
  const database = historyDatabase();
  // The turn's MCP calls and state reads are shared uses of the history
  // database (#161): they wait for a confirmed proposal's transaction.
  const mcpHost: AssistantToolHost = {
    callTool: (name, args) => database.withHistory(() => localMcpHandlers(database, origin).callTool(name, args)),
  };
  const pinSearch = localAiConfigured() ? localPinSearch(database) : undefined;
  const reader = gatedStateReader(localAssistantStateReader(database), database);
  return {
    codeMode: assistantCodeModeEnabled(process.env.PINAR_ASSISTANT_CODE_MODE),
    endpoint: () => localAssistantEndpoint(),
    ...(pinSearch ? { pinSearch } : {}),
    proposalWriter: localAssistantProposalWriter({ database, origin, reader }),
    async status() {
      const settings = await localAiSettings();
      return settings ? { available: true, reason: null } : { available: false, reason: "not_configured" };
    },
    reader,
    store: localAssistantStore(database),
    surface: "local",
    toolHost: mcpHost,
    writeHost: mcpHost,
  };
}
