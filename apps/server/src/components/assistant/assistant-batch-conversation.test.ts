// The batch revision wiring and the read-only progress polling (contract
// amendment 1): the revise store function (the child's 200 attaches to the
// original message, the parent adopts its refetched state or the fallback
// projection — an executed partial parent keeps its status, counts and undo
// and only gains supersededBy — a 409 refetches the thread, a generation
// switch drops late answers), and the watcher that must also track the
// proposed+pending card (the blocking confirm POST) until it settles.
import { afterAll, describe, expect, mock, test } from "bun:test";
import {
  appendAssistantProposalPart,
  appendAssistantConversationProposal,
  applyAssistantProposalAction,
  applyAssistantProposalRevise,
  createAssistantConversation,
  type AssistantProposalActionStore,
} from "./assistant-conversation";
import type { AssistantProposalCardState } from "./AssistantMessages";
import {
  watchAssistantBatchProgresses,
  assistantBatchProgressIds,
  type AssistantBatchProgressScheduler,
} from "./assistant-batch-progress";
import type { AssistantPublicProposal, AssistantUIMessage } from "./assistant-client";

const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const PARENT_ID = `apr_a1B2c3D4e5F6g7H8i9J0kLmN`;
const CHILD_ID = `apr_b2C3d4E5f6G7h8I9j0k1lMnO`;
const MESSAGE_ID = `amg_${"b".repeat(24)}`;
const THREAD_ID = `ath_${"c".repeat(24)}`;
const HEX = "a".repeat(64);
const HEX2 = "b".repeat(64);
const HEX3 = "c".repeat(64);

function batchOf(items: Array<{ key: string; label: string; status: "pending" | "succeeded" | "failed" | "skipped" | "unknown"; reason?: "refused" | "not_attempted" | "unknown_outcome" | "rolled_back" }>) {
  const typed = items.map((value) => ({ itemKey: value.key, label: value.label, status: value.status, ...(value.reason !== undefined ? { reason: value.reason } : {}) }));
  const counts = { succeeded: 0, failed: 0, skipped: 0, unknown: 0 };
  const exceptions = new Map<string, number>();
  for (const item of typed) {
    if (item.status !== "pending") counts[item.status] += 1;
    if (item.reason !== undefined) exceptions.set(item.reason, (exceptions.get(item.reason) ?? 0) + 1);
  }
  return {
    atomicity: "per_item" as const,
    counts,
    exceptions: [...exceptions].map(([reason, count]) => ({ count, reason: reason as "refused" | "not_attempted" | "unknown_outcome" | "rolled_back" })),
    family: "move_sessions" as const,
    items: typed,
    total: typed.length,
  };
}

function proposalOf(overrides: Partial<AssistantPublicProposal> = {}): AssistantPublicProposal {
  return {
    createdAt: "2026-11-08T10:00:00.000Z",
    display: { action: "move_sessions", params: { collection: "Notes", count: 3 } },
    errorCode: null,
    executedAt: null,
    expiresAt: "2026-11-08T10:10:00.000Z",
    id: PARENT_ID,
    messageId: MESSAGE_ID,
    risk: "reversible",
    status: "proposed",
    threadId: THREAD_ID,
    tool: "pinar.move_sessions",
    undoExpiresAt: null,
    ...overrides,
  };
}

const THREE = batchOf([
  { key: HEX, label: "Session one", status: "pending" },
  { key: HEX2, label: "Session two", status: "pending" },
  { key: HEX3, label: "Session three", status: "pending" },
]);

function uiMessage(id: string, proposals: AssistantPublicProposal[]): AssistantUIMessage {
  return {
    id,
    role: "assistant",
    parts: [
      { text: "Here are the changes", type: "text" },
      ...proposals.map((data) => ({ data, type: "data-proposal" as const })),
    ],
  } as AssistantUIMessage;
}

// ---------------------------------------------------------------------------
// assistantBatchProgressIds — the watcher's input, per the amendment: the
// executing proposals AND the proposed ones whose card action is in flight.
// ---------------------------------------------------------------------------
describe("assistantBatchProgressIds", () => {
  const EXECUTING = proposalOf({ batch: THREE, status: "executing" });
  const PROPOSED = proposalOf({ id: CHILD_ID, batch: THREE });
  const EXECUTED = proposalOf({ batch: THREE, status: "executed" });
  const UNIT = proposalOf({ id: `apr_${"d".repeat(24)}` });
  const messages = [uiMessage(`m1`, [EXECUTING, PROPOSED, EXECUTED, UNIT]), uiMessage(`m2`, [EXECUTING])];

  test("tracks executing and proposed+pending, nothing else", () => {
    // No card state yet: only the executing proposal.
    expect(assistantBatchProgressIds(messages, {})).toEqual([EXECUTING.id]);
    // The confirm POST is blocking: the card stays proposed+pending while it
    // runs — the read-only GET must track it too.
    expect(assistantBatchProgressIds(messages, {
      [PROPOSED.id]: { errorKey: null, pending: true, proposal: null },
    })).toEqual([EXECUTING.id, PROPOSED.id]);
    // A proposed card without an in-flight action is not tracked.
    expect(assistantBatchProgressIds(messages, {
      [PROPOSED.id]: { errorKey: null, pending: false, proposal: null },
    })).toEqual([EXECUTING.id]);
    // The card state's proposal wins over the part's: a settled card stops
    // the tracking even while the part still says executing.
    expect(assistantBatchProgressIds(messages, {
      [EXECUTING.id]: { errorKey: null, pending: false, proposal: { ...EXECUTING, status: "executed" } },
    })).toEqual([]);
    // And a card state that advanced to executing tracks the id even when the
    // part carried the older proposed state (alongside the still-executing one).
    expect(assistantBatchProgressIds(messages, {
      [PROPOSED.id]: { errorKey: null, pending: false, proposal: { ...PROPOSED, status: "executing" } },
    })).toEqual([EXECUTING.id, PROPOSED.id]);
  });
});

// ---------------------------------------------------------------------------
// watchAssistantBatchProgresses — the read-only loop, on a manual clock.
// ---------------------------------------------------------------------------
interface ManualClock {
  advance: (ms: number) => Promise<void>;
  pending: () => number;
  scheduler: AssistantBatchProgressScheduler<number>;
}

function manualClock(): ManualClock {
  let now = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const scheduler: AssistantBatchProgressScheduler<number> = {
    clearTimeout: (id) => {
      timers.delete(id);
    },
    setTimeout: (fn, delay) => {
      const id = ++nextId;
      timers.set(id, { at: now + delay, fn });
      return id;
    },
  };
  const flush = () => new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  return {
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        let fire: { at: number; fn: () => void; id: number } | null = null;
        for (const [id, entry] of timers) {
          if (entry.at <= target && (fire === null || entry.at < fire.at || (entry.at === fire.at && id < fire.id))) fire = { id, ...entry };
        }
        if (fire === null) break;
        timers.delete(fire.id);
        now = fire.at;
        fire.fn();
        await flush();
        await flush();
      }
      now = target;
    },
    pending: () => timers.size,
    scheduler,
  };
}

describe("watchAssistantBatchProgresses", () => {
  const WATCHER_INPUT = { intervalMs: 10, requestTimeoutMs: 100, deadlineMs: 10_000 } as const;

  test("a batch with work in flight waits for visibility before making a GET", async () => {
    let visible = false;
    const clock = manualClock();
    const settled = proposalOf({ batch: THREE, status: "executed" });
    const fetchProposal = mock(async () => settled);
    const onProgress = mock(() => {});
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      canPoll: () => visible,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress,
      scheduler: clock.scheduler,
    });
    try {
      await clock.advance(30);
      expect(fetchProposal).not.toHaveBeenCalled();
      visible = true;
      await clock.advance(10);
      expect(fetchProposal).toHaveBeenCalledTimes(1);
      expect(onProgress).toHaveBeenCalledWith(settled);
      expect(clock.pending()).toBe(0);
    } finally {
      cancel();
    }
  });

  test("the amend1 transition: proposed (card pending) → GET executing → POST settled", async () => {
    // The confirm POST holds the card proposed+pending; the watcher's read-
    // only GET sees the persisted progress mid-POST (executing) and then the
    // settled state. Both answers are reported, then the polling stops.
    const seen: Array<AssistantPublicProposal["status"]> = [];
    let calls = 0;
    const fetchProposal = async (id: string): Promise<AssistantPublicProposal | null> => {
      calls += 1;
      expect(id).toBe(PARENT_ID);
      if (calls === 1) return proposalOf({ batch: THREE, status: "executing" });
      return proposalOf({ batch: THREE, status: "executed", executedAt: "2026-11-08T10:01:00.000Z" });
    };
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress: (proposal) => {
        seen.push(proposal.status);
      },
      scheduler: clock.scheduler,
    });
    await clock.advance(10); // tick 1 → GET executing → requeued
    await clock.advance(10); // tick 2 → GET executed → settled
    expect(seen).toEqual(["executing", "executed"]);
    expect(calls).toBe(2);
    expect(clock.pending()).toBe(0); // settled: no interval, no deadline left
    cancel();
  });

  test("a proposed answer mid-confirm keeps the loop alive: pending → GET proposed → GET executing → GET settled", async () => {
    // The confirm POST is blocking: while it runs the card stays
    // proposed+pending, and the first read-only GET may still answer proposed
    // (the server has not claimed yet). That answer is NOT settled: the loop
    // keeps asking until the claim lands and the POST settles.
    const seen: Array<AssistantPublicProposal["status"]> = [];
    let calls = 0;
    const fetchProposal = async (): Promise<AssistantPublicProposal | null> => {
      calls += 1;
      if (calls === 1) return proposalOf({ batch: THREE, status: "proposed" });
      if (calls === 2) return proposalOf({ batch: THREE, status: "executing" });
      return proposalOf({ batch: THREE, status: "executed", executedAt: "2026-11-08T10:01:00.000Z" });
    };
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress: (proposal) => seen.push(proposal.status),
      scheduler: clock.scheduler,
    });
    await clock.advance(10); // tick 1 → GET proposed → NOT settled, requeued
    expect(seen).toEqual(["proposed"]);
    expect(clock.pending()).toBeGreaterThan(0); // the loop is still armed
    await clock.advance(10); // tick 2 → GET executing → requeued
    expect(seen).toEqual(["proposed", "executing"]);
    await clock.advance(10); // tick 3 → GET executed → settled
    expect(seen).toEqual(["proposed", "executing", "executed"]);
    expect(calls).toBe(3);
    expect(clock.pending()).toBe(0);
    cancel();
  });

  test("a definitive null drops the id; all ids gone stops the loop with no timers", async () => {
    let calls = 0;
    const fetchProposal = async (): Promise<AssistantPublicProposal | null> => {
      calls += 1;
      return calls === 1 ? proposalOf({ batch: THREE, status: "executing" }) : null;
    };
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress: () => undefined,
      scheduler: clock.scheduler,
    });
    await clock.advance(10);
    await clock.advance(10);
    expect(calls).toBe(2);
    expect(clock.pending()).toBe(0);
    await clock.advance(100); // nothing new is fetched
    expect(calls).toBe(2);
    cancel();
  });

  test("a failed request retries on the next round, not in place", async () => {
    const seen: Array<AssistantPublicProposal["status"] | "error"> = [];
    let calls = 0;
    const fetchProposal = async (): Promise<AssistantPublicProposal | null> => {
      calls += 1;
      if (calls === 1) throw new Error("503");
      return proposalOf({ batch: THREE, status: "executing" });
    };
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress: (proposal) => seen.push(proposal.status),
      scheduler: clock.scheduler,
    });
    await clock.advance(10); // tick 1 fails
    expect(seen).toEqual([]);
    await clock.advance(10); // tick 2 retries the same id
    expect(seen).toEqual(["executing"]);
    await clock.advance(10); // tick 3: the executing id is asked again
    expect(seen).toEqual(["executing", "executing"]);
    cancel();
    cancel();
  });

  test("a request timeout aborts the in-flight request and the round retries", async () => {
    const signals: Array<AbortSignal> = [];
    const fetchProposal = (
      _id: string,
      signal: AbortSignal,
    ): Promise<AssistantPublicProposal | null> => new Promise((_resolve, reject) => {
      signals.push(signal);
      signal.addEventListener("abort", () => reject(new Error("aborted")));
    });
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress: () => undefined,
      scheduler: clock.scheduler,
    });
    await clock.advance(10); // tick 1 starts its request
    await clock.advance(100); // the request timeout fires
    expect(signals[0]?.aborted).toBe(true);
    await clock.advance(10); // tick 2: a fresh request
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
    cancel();
  });

  test("a response delivered during the timeout abort cannot settle the watcher", async () => {
    const clock = manualClock();
    const stale = proposalOf({ batch: THREE, status: "rejected" });
    const fresh = proposalOf({ batch: THREE, status: "executed" });
    let requests = 0;
    const onProgress = mock(() => {});
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal: (_id, signal) => {
        if (++requests > 1) return Promise.resolve(fresh);
        return new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve(stale), { once: true });
        });
      },
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress,
      scheduler: clock.scheduler,
    });
    try {
      await clock.advance(110);
      expect(onProgress).not.toHaveBeenCalled();
      await clock.advance(10);
      expect(onProgress).toHaveBeenCalledTimes(1);
      expect(onProgress).toHaveBeenCalledWith(fresh);
      expect(clock.pending()).toBe(0);
    } finally {
      cancel();
    }
  });

  test("the deadline stops the loop and nothing is fetched or reported after it", async () => {
    let calls = 0;
    const seen: Array<AssistantPublicProposal["status"]> = [];
    const fetchProposal = async (): Promise<AssistantPublicProposal | null> => {
      calls += 1;
      return proposalOf({ batch: THREE, status: "executing" });
    };
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      deadlineMs: 40,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      intervalMs: 10,
      onProgress: (proposal) => seen.push(proposal.status),
      requestTimeoutMs: 100,
      scheduler: clock.scheduler,
    });
    await clock.advance(40); // deadline
    const callsAtDeadline = calls;
    const seenAtDeadline = [...seen];
    expect(callsAtDeadline).toBeGreaterThanOrEqual(1);
    expect(clock.pending()).toBe(0);
    await clock.advance(1_000);
    expect(calls).toBe(callsAtDeadline);
    expect(seen).toEqual(seenAtDeadline);
    cancel();
  });

  test("a late answer of a switched conversation writes nothing (generation guard)", async () => {
    // The switch happens while a request is in flight: the answer that
    // arrives after it belongs to the conversation the user already left.
    const seen: Array<AssistantPublicProposal["status"]> = [];
    let release!: () => void;
    let started = false;
    const fetchProposal = (
      _id: string,
    ): Promise<AssistantPublicProposal | null> => new Promise((resolve) => {
      started = true;
      release = () => {
        resolve(proposalOf({ batch: THREE, status: "executing" }));
      };
    });
    const generation = { current: 1 };
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal,
      generation,
      ids: [PARENT_ID],
      onProgress: (proposal) => seen.push(proposal.status),
      scheduler: clock.scheduler,
    });
    await clock.advance(10); // tick 1: the request is in flight
    expect(started).toBe(true);
    generation.current = 2; // the user switched away
    release(); // the answer of the left conversation arrives
    await clock.advance(20);
    expect(seen).toEqual([]); // it writes nothing
    cancel();
  });

  test("the cancel aborts the in-flight request and silences everything after it", async () => {
    const signals: Array<AbortSignal> = [];
    const seen: Array<AssistantPublicProposal["status"]> = [];
    const fetchProposal = (
      _id: string,
      signal: AbortSignal,
    ): Promise<AssistantPublicProposal | null> => new Promise((_resolve, reject) => {
      signals.push(signal);
      signal.addEventListener("abort", () => reject(new Error("aborted")));
    });
    const clock = manualClock();
    const cancel = watchAssistantBatchProgresses({
      ...WATCHER_INPUT,
      fetchProposal,
      generation: { current: 1 },
      ids: [PARENT_ID],
      onProgress: (proposal) => seen.push(proposal.status),
      scheduler: clock.scheduler,
    });
    await clock.advance(10); // tick 1 starts its request
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    cancel();
    expect(signals[0]?.aborted).toBe(true); // the in-flight request is aborted
    expect(clock.pending()).toBe(0);
    await clock.advance(100); // the aborted promise rejects; nothing is reported
    expect(seen).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// applyAssistantProposalRevise — the store wiring around POST revise.
// ---------------------------------------------------------------------------
function makeReviseStore() {
  const cells: Record<string, AssistantProposalCardState> = {};
  const store: AssistantProposalActionStore = {
    generation: { current: 1 },
    inFlight: new Set<string>(),
    setProposalStates: (update) => {
      Object.assign(cells, update(cells));
    },
  };
  return { cells, store };
}

const CHILD = proposalOf({
  batch: batchOf([
    { key: HEX, label: "Session one", status: "pending" },
    { key: HEX2, label: "Session two", status: "pending" },
  ]),
  display: { action: "move_sessions", params: { collection: "Notes", count: 2 } },
  expiresAt: "2026-11-08T10:20:00.000Z",
  id: CHILD_ID,
});

test("a failed confirm reply preserves newer batch progress read during the POST", async () => {
  const { cells, store } = makeReviseStore();
  const parent = proposalOf({ batch: THREE });
  const updated = proposalOf({ batch: THREE, status: "executed" });
  let returnPost!: (response: Response) => void;
  const post = new Promise<Response>((resolve) => { returnPost = resolve; });
  globalThis.fetch = mock(() => post) as typeof fetch;

  try {
    const action = applyAssistantProposalAction(store, "confirm", parent);
    expect(cells[parent.id]?.pending).toBe(true);
    store.setProposalStates((current) => ({
      ...current,
      [parent.id]: { errorKey: null, pending: true, proposal: updated },
    }));
    returnPost(jsonResponse({ code: "assistant_unavailable" }, 503));
    expect(await action).toBe(false);
    expect(cells[parent.id]?.pending).toBe(false);
    expect(cells[parent.id]?.proposal).toBe(updated);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

describe("applyAssistantProposalRevise", () => {
  test("leaving the conversation releases the action guard even if its reconciliation GET stays pending", async () => {
    const { cells, store } = makeReviseStore();
    const lifetime = new AbortController();
    store.readLifetime = lifetime.signal;
    const parent = proposalOf({ batch: THREE });
    const { promise: started, resolve: start } = Promise.withResolvers<AbortSignal>();
    const { promise: held, resolve: release } = Promise.withResolvers<Response>();
    globalThis.fetch = mock(async (url, init) => {
      if (String(url).endsWith("/revise")) return jsonResponse({ proposal: CHILD });
      start(init?.signal as AbortSignal);
      return held;
    }) as typeof fetch;
    const action = applyAssistantProposalRevise(store, parent, [HEX3]);
    try {
      const signal = await started;
      expect(store.inFlight.has(PARENT_ID)).toBe(true);
      lifetime.abort();
      expect(await action).toBeNull();
      expect(signal.aborted).toBe(true);
      expect(store.inFlight.has(PARENT_ID)).toBe(false);
      expect(cells[CHILD_ID]).toBeUndefined();
    } finally {
      release(jsonResponse({ proposal: parent }));
      await action;
      globalThis.fetch = originalFetch;
    }
  });

  for (const responseKind of ["200 parent", "409 thread", "409 child", "409 missing parent"] as const) {
    for (const switched of [false, true]) {
      test(`${responseKind}: a held GET ${switched ? "drops all late writes after a generation switch" : "settles in the same generation"}`, async () => {
        const { cells, store } = makeReviseStore();
        const write = mock(store.setProposalStates);
        store.setProposalStates = write;
        const parent = proposalOf({ batch: THREE });
        const current = proposalOf({ batch: THREE, status: "rejected", supersededBy: CHILD_ID });
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const getStarted = new Promise<void>((resolve) => { entered = resolve; });
        const urls: string[] = [];
        globalThis.fetch = mock(async (input) => {
          const url = String(input);
          urls.push(url);
          if (url.endsWith("/revise")) {
            return responseKind === "200 parent"
              ? jsonResponse({ proposal: CHILD })
              : jsonResponse({ code: "proposal_stale", error: "moved on" }, 409);
          }
          entered();
          await gate;
          if (responseKind === "200 parent") return jsonResponse({ proposal: current });
          if (responseKind === "409 missing parent") return jsonResponse({ code: "thread_not_found", error: "gone" }, 404);
          return jsonResponse({
            messages: [],
            proposals: responseKind === "409 child" ? [current, CHILD] : [current],
            thread: { createdAt: "2026-11-08T10:00:00.000Z", id: THREAD_ID, title: "A", updatedAt: "2026-11-08T10:00:00.000Z" },
          });
        }) as typeof fetch;
        const pending = applyAssistantProposalRevise(store, parent, [HEX3]);
        try {
          await getStarted;
          expect(urls).toEqual([
            `/api/assistant/proposals/${PARENT_ID}/revise`,
            responseKind === "200 parent" ? `/api/assistant/proposals/${PARENT_ID}` : `/api/assistant/threads/${THREAD_ID}`,
          ]);
          expect(store.inFlight.has(PARENT_ID)).toBe(true);
          expect(cells[PARENT_ID]?.pending).toBe(true);
          write.mockClear();
          if (switched) store.generation.current += 1;
          release();
          const child = await pending;
          if (switched) {
            expect(child).toBeNull();
            expect(write).not.toHaveBeenCalled();
            expect(cells[PARENT_ID]?.pending).toBe(true);
            expect(cells[PARENT_ID]?.proposal).toEqual(parent);
            expect(cells[CHILD_ID]).toBeUndefined();
          } else {
            expect(write).toHaveBeenCalledTimes(1);
            expect(cells[PARENT_ID]?.pending).toBe(false);
            if (responseKind === "200 parent" || responseKind === "409 child") {
              expect(child).toEqual(CHILD);
              expect(cells[CHILD_ID]?.proposal).toEqual(CHILD);
            } else expect(child).toBeNull();
            if (responseKind === "409 missing parent") {
              expect(cells[PARENT_ID]?.errorKey).toBe("assistant.proposalStale");
              expect(cells[PARENT_ID]?.proposal).toEqual(parent);
            } else expect(cells[PARENT_ID]?.proposal).toEqual(current);
          }
          expect(store.inFlight.size).toBe(0);
        } finally {
          release();
          await pending;
        }
      });
    }
  }

  test("a 200 child: the parent adopts its refetched state, the child gets a card entry", async () => {
    const { cells, store } = makeReviseStore();
    const parent = proposalOf({ batch: THREE });
    const urls: string[] = [];
    globalThis.fetch = mock(async (input) => {
      urls.push(String(input));
      if (String(input).endsWith("/revise")) return jsonResponse({ proposal: CHILD });
      return jsonResponse({ proposal: proposalOf({ batch: THREE, status: "rejected", supersededBy: CHILD_ID }) });
    }) as typeof fetch;
    const child = await applyAssistantProposalRevise(store, parent, [HEX3]);
    expect(urls).toEqual([`/api/assistant/proposals/${PARENT_ID}/revise`, `/api/assistant/proposals/${PARENT_ID}`]);
    expect(child?.id).toBe(CHILD_ID);
    expect(cells[PARENT_ID]?.pending).toBe(false);
    expect(cells[PARENT_ID]?.errorKey).toBeNull();
    expect(cells[PARENT_ID]?.proposal?.status).toBe("rejected");
    expect(cells[PARENT_ID]?.proposal?.supersededBy).toBe(CHILD_ID);
    expect(cells[CHILD_ID]?.proposal?.id).toBe(CHILD_ID);
    expect(cells[CHILD_ID]?.pending).toBe(false);
    expect(store.inFlight.size).toBe(0);
  });

  test("the refetch failed and the parent was proposed: the local projection is rejected+supersededBy", async () => {
    const { cells, store } = makeReviseStore();
    const parent = proposalOf({ batch: THREE });
    globalThis.fetch = mock(async (input) => {
      if (String(input).endsWith("/revise")) return jsonResponse({ proposal: CHILD });
      return jsonResponse({ code: "assistant_unavailable", error: "down" }, 503);
    }) as typeof fetch;
    const child = await applyAssistantProposalRevise(store, parent, [HEX3]);
    expect(child?.id).toBe(CHILD_ID);
    expect(cells[PARENT_ID]?.proposal?.status).toBe("rejected");
    expect(cells[PARENT_ID]?.proposal?.supersededBy).toBe(CHILD_ID);
  });

  test("the refetch failed and the parent was an executed partial: it keeps its status, counts and undo, and only gains supersededBy", async () => {
    const { cells, store } = makeReviseStore();
    const executedAt = "2026-11-08T10:01:00.000Z";
    const undoExpiresAt = "2026-11-08T10:20:00.000Z";
    const partialBatch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
      { key: HEX3, label: "Still running", status: "pending" },
    ]);
    const parent = proposalOf({
      batch: partialBatch,
      executedAt,
      status: "executed",
      undoExpiresAt,
    });
    globalThis.fetch = mock(async (input) => {
      if (String(input).endsWith("/revise")) return jsonResponse({ proposal: CHILD });
      return jsonResponse({ code: "assistant_unavailable", error: "down" }, 503);
    }) as typeof fetch;
    const child = await applyAssistantProposalRevise(store, parent, [HEX2]);
    expect(child?.id).toBe(CHILD_ID);
    const state = cells[PARENT_ID]?.proposal;
    expect(state?.status).toBe("executed"); // NOT replaced by rejected
    expect(state?.supersededBy).toBe(CHILD_ID);
    expect(state?.executedAt).toBe(executedAt);
    expect(state?.undoExpiresAt).toBe(undoExpiresAt); // the undo stays valid
    expect(state?.batch?.counts).toEqual({ failed: 1, skipped: 0, succeeded: 1, unknown: 0 });
    expect(cells[PARENT_ID]?.pending).toBe(false);
    expect(cells[PARENT_ID]?.errorKey).toBeNull();
  });

  test("the refetch failed and the parent was a failed batch: it keeps its failed status and gains supersededBy", async () => {
    const { cells, store } = makeReviseStore();
    const proofBatch = batchOf([
      { key: HEX, label: "Rolled back", status: "skipped", reason: "rolled_back" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
    ]);
    const parent = proposalOf({ batch: proofBatch, errorCode: "proposal_failed", status: "failed" });
    globalThis.fetch = mock(async (input) => {
      if (String(input).endsWith("/revise")) return jsonResponse({ proposal: CHILD });
      return jsonResponse({ code: "assistant_unavailable", error: "down" }, 503);
    }) as typeof fetch;
    const child = await applyAssistantProposalRevise(store, parent, [HEX2]);
    expect(child?.id).toBe(CHILD_ID);
    const state = cells[PARENT_ID]?.proposal;
    expect(state?.status).toBe("failed"); // NOT rejected: only proposed parents project rejected
    expect(state?.supersededBy).toBe(CHILD_ID);
    expect(state?.errorCode).toBe("proposal_failed");
    expect(state?.batch?.counts).toEqual({ failed: 1, skipped: 1, succeeded: 0, unknown: 0 });
    expect(cells[PARENT_ID]?.pending).toBe(false);
  });

  test("a 400 keeps the parent's proposal and shows the mapped note", async () => {
    const { cells, store } = makeReviseStore();
    const parent = proposalOf({ batch: THREE });
    globalThis.fetch = mock(async () => jsonResponse({ code: "invalid_request", error: "bad key" }, 400)) as typeof fetch;
    const child = await applyAssistantProposalRevise(store, parent, [HEX]);
    expect(child).toBeNull();
    expect(cells[PARENT_ID]?.pending).toBe(false);
    expect(cells[PARENT_ID]?.errorKey).toBe("assistant.errorFailed");
    expect(cells[PARENT_ID]?.proposal?.id).toBe(PARENT_ID);
    expect(cells[CHILD_ID]).toBeUndefined();
    expect(store.inFlight.size).toBe(0);
  });

  test("a 409 refetches the thread and adopts the parent's real state", async () => {
    const { cells, store } = makeReviseStore();
    const parent = proposalOf({ batch: THREE });
    const current = proposalOf({ batch: THREE, status: "executed", executedAt: "2026-11-08T10:01:00.000Z" });
    globalThis.fetch = mock(async (input) => {
      const url = String(input);
      if (url.endsWith("/revise")) return jsonResponse({ code: "proposal_stale", error: "moved on" }, 409);
      return jsonResponse({
        messages: [],
        proposals: [current],
        thread: { createdAt: "2026-11-08T10:00:00.000Z", id: THREAD_ID, title: "A", updatedAt: "2026-11-08T10:00:00.000Z" },
      });
    }) as typeof fetch;
    const child = await applyAssistantProposalRevise(store, parent, [HEX]);
    expect(child).toBeNull();
    expect(cells[PARENT_ID]?.pending).toBe(false);
    expect(cells[PARENT_ID]?.errorKey).toBeNull();
    expect(cells[PARENT_ID]?.proposal?.status).toBe("executed");
  });

  for (const status of ["rejected", "executed", "failed"] as const) {
    test(`a 409 returns the winning child for the Panel append path and preserves the ${status} parent`, async () => {
      const { cells, store } = makeReviseStore();
      const parent = proposalOf({ batch: THREE });
      const current = proposalOf({
        batch: batchOf([
          { key: HEX, label: "Moved", status: "succeeded" },
          { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
        ]),
        executedAt: "2026-11-08T10:01:00.000Z",
        status,
        supersededBy: CHILD_ID,
        undoExpiresAt: "2026-11-08T10:20:00.000Z",
      });
      const calls: Array<{ url: string; method: string; body: unknown }> = [];
      globalThis.fetch = mock(async (input, init) => {
        calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body });
        if (String(input).endsWith("/revise")) return jsonResponse({ code: "proposal_stale", error: "moved on" }, 409);
        return jsonResponse({
          messages: [], proposals: [current, CHILD],
          thread: { createdAt: current.createdAt, id: THREAD_ID, title: "A", updatedAt: current.createdAt },
        });
      }) as typeof fetch;
      let messages = [uiMessage(MESSAGE_ID, [parent]), uiMessage("other", [])];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const child = await applyAssistantProposalRevise(store, parent, [HEX3]);
        expect(child).toEqual(CHILD);
        // The same returned-child branch and append API used by AssistantPanel.
        if (child !== null) messages = appendAssistantProposalPart(messages, child) ?? messages;
        expect(cells[PARENT_ID]).toEqual({ errorKey: null, pending: false, proposal: current });
        expect(cells[CHILD_ID]).toEqual({ errorKey: null, pending: false, proposal: CHILD });
        expect(store.inFlight.size).toBe(0);
      }
      expect(messages[0].parts.filter((part) => part.type === "data-proposal")).toHaveLength(2);
      expect(messages[1].parts).toHaveLength(1);
      expect(calls).toEqual(Array.from({ length: 2 }, () => [
        { url: `/api/assistant/proposals/${PARENT_ID}/revise`, method: "POST", body: JSON.stringify({ removedItemKeys: [HEX3] }) },
        { url: `/api/assistant/threads/${THREAD_ID}`, method: "GET", body: undefined },
      ]).flat()); // No confirm, model request or automatic selection replay.
    });
  }

  for (const mismatch of ["missing", "unlinked", "self", "thread", "message", "tool", "action"] as const) {
    test(`a 409 does not adopt a ${mismatch} revision child`, async () => {
      const { cells, store } = makeReviseStore();
      const parent = proposalOf({ batch: THREE });
      const current = { ...parent, status: "rejected" as const, supersededBy: mismatch === "self" ? PARENT_ID : CHILD_ID };
      const incompatible = {
        ...CHILD,
        ...(mismatch === "unlinked" ? { id: `apr_${"d".repeat(24)}` } : {}),
        ...(mismatch === "thread" ? { threadId: `ath_${"d".repeat(24)}` } : {}),
        ...(mismatch === "message" ? { messageId: `amg_${"d".repeat(24)}` } : {}),
        ...(mismatch === "tool" ? { tool: "pinar.delete_collections" } : {}),
        ...(mismatch === "action" ? { display: { ...CHILD.display, action: "delete_collections" } } : {}),
      };
      globalThis.fetch = mock(async (input) => {
        if (String(input).endsWith("/revise")) return jsonResponse({ code: "proposal_stale", error: "moved on" }, 409);
        return jsonResponse({
          messages: [], proposals: mismatch === "missing" ? [current] : [current, incompatible],
          thread: { createdAt: current.createdAt, id: THREAD_ID, title: "A", updatedAt: current.createdAt },
        });
      }) as typeof fetch;
      expect(await applyAssistantProposalRevise(store, parent, [HEX3])).toBeNull();
      expect(cells[PARENT_ID]).toEqual({ errorKey: null, pending: false, proposal: current });
      expect(Object.keys(cells)).toEqual([PARENT_ID]);
      expect(store.inFlight.size).toBe(0);
    });
  }

  test("a 409 whose refetch does not find the parent falls back to the conflict note", async () => {
    const { cells, store } = makeReviseStore();
    const parent = proposalOf({ batch: THREE });
    globalThis.fetch = mock(async (input) => {
      const url = String(input);
      if (url.endsWith("/revise")) return jsonResponse({ code: "proposal_stale", error: "moved on" }, 409);
      return jsonResponse({ code: "thread_not_found", error: "gone" }, 404);
    }) as typeof fetch;
    await applyAssistantProposalRevise(store, parent, [HEX]);
    expect(cells[PARENT_ID]?.errorKey).toBe("assistant.proposalStale");
    expect(cells[PARENT_ID]?.pending).toBe(false);
    expect(cells[PARENT_ID]?.proposal?.id).toBe(PARENT_ID);
  });

  test("a generation switch drops the late answer: nothing is written, nothing is returned", async () => {
    const { cells, store } = makeReviseStore();
    const parent = proposalOf({ batch: THREE });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = mock(async (input) => {
      if (!String(input).endsWith("/revise")) return jsonResponse({ proposal: parent });
      await gate;
      return jsonResponse({ proposal: CHILD });
    }) as typeof fetch;
    const pending = applyAssistantProposalRevise(store, parent, [HEX3]);
    expect(store.inFlight.has(PARENT_ID)).toBe(true);
    // A second revise of the same proposal is dropped by the in-flight rule.
    expect(await applyAssistantProposalRevise(store, parent, [HEX3])).toBeNull();
    store.generation.current = 2; // the user switched away
    release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(await pending).toBeNull();
    // The settled write was dropped: the child never got a card entry, and
    // the parent's state is still the pending mark the action started with.
    expect(cells[PARENT_ID]?.pending).toBe(true);
    expect(cells[PARENT_ID]?.proposal?.id).toBe(PARENT_ID);
    expect(cells[CHILD_ID]).toBeUndefined();
    expect(store.inFlight.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// appendAssistantProposalPart — the child stays on the original message.
// ---------------------------------------------------------------------------
describe("appendAssistantProposalPart", () => {
  for (const response of [200, 409]) {
    for (const switched of [false, true]) {
      test(`real SDK streaming after ${response} revision: ${switched ? "a switch discards the late revision" : "a later text delta preserves the appended child"}`, async () => {
        const parent = proposalOf({ batch: THREE });
        const current = { ...parent, status: "rejected", supersededBy: CHILD_ID };
        const { cells, store } = makeReviseStore();
        let controller!: ReadableStreamDefaultController<Uint8Array>;
        const conversation = createAssistantConversation({
          chatId: "streaming-revision", generation: 1, messages: [], threadId: null,
          hooks: { generation: store.generation, onActiveThreadCreated: () => undefined, onThreadEntry: () => undefined },
          fetch: async () => new Response(new ReadableStream<Uint8Array>({ start(value) { controller = value; } }),
            { headers: { "content-type": "text/event-stream" } }),
        });
        const emit = (chunk: Record<string, unknown>) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
        const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise<void>((resolve) => setImmediate(resolve)); };
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const getStarted = new Promise<void>((resolve) => { entered = resolve; });
        const send = conversation.chat.sendMessage({ text: "Move these sessions" });
        let pending: Promise<AssistantPublicProposal | null> | undefined;
        try {
          await flush();
          // The server streams proposal.messageId separately from the SDK start.
          emit({ type: "start" });
          emit({ type: "data-thread", data: { id: THREAD_ID, title: "A", turnId: MESSAGE_ID } });
          emit({ type: "data-proposal", data: parent });
          emit({ type: "text-start", id: "t" });
          emit({ type: "text-delta", id: "t", delta: "Before revision" });
          await flush();
          const answer = conversation.chat.messages.find((message) => message.role === "assistant");
          expect(answer?.id).toBeTruthy();
          expect(answer?.id).not.toBe(MESSAGE_ID);
          expect(answer?.parts).toContainEqual({ type: "data-proposal", data: parent });
          globalThis.fetch = mock(async (input) => {
            if (String(input).endsWith("/revise")) return response === 200
              ? jsonResponse({ proposal: CHILD })
              : jsonResponse({ code: "proposal_stale", error: "moved on" }, 409);
            entered();
            await gate;
            return response === 200 ? jsonResponse({ proposal: current }) : jsonResponse({
              messages: [], proposals: [current, CHILD],
              thread: { createdAt: parent.createdAt, id: THREAD_ID, title: "A", updatedAt: parent.createdAt },
            });
          }) as typeof fetch;
          pending = applyAssistantProposalRevise(store, parent, [HEX3]);
          await getStarted;
          if (switched) store.generation.current += 1;
          const next = switched ? createAssistantConversation({
            chatId: "next", generation: store.generation.current, messages: [], threadId: null,
            hooks: { generation: store.generation, onActiveThreadCreated: () => undefined, onThreadEntry: () => undefined },
          }) : conversation;
          release();
          const child = await pending;
          if (child !== null) {
            appendAssistantConversationProposal(conversation, child); // Panel's actual attachment path
          }
          expect(child).toEqual(switched ? null : CHILD);
          if (!switched) expect(conversation.chat.messages.at(-1)?.parts).toContainEqual({ type: "data-proposal", data: CHILD });
          emit({ type: "text-delta", id: "t", delta: " after revision" });
          emit({ type: "text-end", id: "t" });
          emit({ type: "finish" });
          controller.close();
          await send;
          expect(conversation.chat.messages.at(-1)?.parts.filter((part) => part.type === "text").map((part) => part.text)).toEqual(["Before revision after revision"]);
          if (switched) {
            expect(cells[CHILD_ID]).toBeUndefined();
            expect(cells[PARENT_ID]?.pending).toBe(true);
            expect(next.chat.messages).toEqual([]);
          } else {
            const parts = conversation.chat.messages.at(-1)?.parts ?? [];
            expect(parts.filter((part) => part.type === "data-proposal")).toHaveLength(2);
            expect(parts).toContainEqual({ type: "data-proposal", data: CHILD });
          }
          expect(store.inFlight.size).toBe(0);
        } finally {
          release();
          await pending;
          try { controller.close(); } catch { /* stream already closed */ }
          await send;
        }
      });
    }
  }

  for (const response of [200, 409]) {
    test(`a ${response} revision attaches to the live SDK message via its persisted proposal identity`, async () => {
      const parent = proposalOf({ batch: THREE });
      const current = { ...parent, status: "rejected", supersededBy: CHILD_ID };
      const { store } = makeReviseStore();
      globalThis.fetch = mock(async (input) => {
        if (String(input).endsWith("/revise")) return response === 200
          ? jsonResponse({ proposal: CHILD })
          : jsonResponse({ code: "proposal_stale", error: "moved on" }, 409);
        return response === 200 ? jsonResponse({ proposal: current }) : jsonResponse({
          messages: [], proposals: [current, CHILD],
          thread: { createdAt: parent.createdAt, id: THREAD_ID, title: "A", updatedAt: parent.createdAt },
        });
      }) as typeof fetch;
      const live = uiMessage("sdk-generated-id", [parent]);
      const before = [live, uiMessage("other-turn", [])];
      const child = await applyAssistantProposalRevise(store, parent, [HEX3]);
      expect(child).toEqual(CHILD);
      const attached = child === null ? null : appendAssistantProposalPart(before, child);
      expect(attached).not.toBeNull();
      expect(attached?.[0].id).toBe("sdk-generated-id");
      expect(attached?.[0].parts.at(-1)).toEqual({ type: "data-proposal", data: CHILD });
      expect(attached?.[1]).toBe(before[1]);
      expect(live.parts).toHaveLength(2);
      expect(appendAssistantProposalPart(attached ?? [], CHILD)).toEqual(attached);
    });
  }

  for (const mismatch of ["thread", "message", "tool", "action", "user", "missing", "ambiguous"] as const) {
    test(`does not append through an SDK/restored id when persisted target is ${mismatch}`, () => {
      const parent = proposalOf({
        batch: THREE,
        ...(mismatch === "thread" ? { threadId: `ath_${"d".repeat(24)}` } : {}),
        ...(mismatch === "message" ? { messageId: `amg_${"d".repeat(24)}` } : {}),
        ...(mismatch === "tool" ? { tool: "pinar.delete_collections" } : {}),
        ...(mismatch === "action" ? { display: { action: "delete_collections", params: {} } } : {}),
      });
      const message = { ...uiMessage(MESSAGE_ID, mismatch === "missing" ? [] : [parent]),
        ...(mismatch === "user" ? { role: "user" as const } : {}) };
      const messages = mismatch === "ambiguous" ? [message, { ...message, id: "sdk-copy" }] : [message];
      const before = JSON.stringify(messages);
      expect(appendAssistantProposalPart(messages, CHILD)).toBeNull();
      expect(JSON.stringify(messages)).toBe(before);
    });
  }

  test("the child's part is attached to the original message, the input is not mutated", () => {
    const original = uiMessage(MESSAGE_ID, [proposalOf({ batch: THREE })]);
    const other = uiMessage(`m2`, []);
    const before = [original, other];
    const after = appendAssistantProposalPart(before, CHILD);
    expect(after).not.toBeNull();
    expect(after?.[0].parts.filter((part) => part.type === "data-proposal")).toHaveLength(2);
    expect(after?.[1].parts).toHaveLength(1); // the other message is untouched
    expect(before[0].parts.filter((part) => part.type === "data-proposal")).toHaveLength(1); // the input is intact
  });

  test("attaching the same child twice keeps a single part (idempotent by child id)", () => {
    const original = uiMessage(MESSAGE_ID, [proposalOf({ batch: THREE })]);
    const once = appendAssistantProposalPart([original], CHILD);
    const twice = appendAssistantProposalPart(once ?? [], CHILD);
    expect(twice?.[0].parts.filter((part) => part.type === "data-proposal")).toHaveLength(2);
    expect(once?.[0].parts).toEqual(twice?.[0].parts);
  });

  test("no message carries the child's messageId: null, nothing to attach to", () => {
    const other = uiMessage(`m2`, [proposalOf({ batch: THREE, messageId: `amg_${"z".repeat(24)}` })]);
    expect(appendAssistantProposalPart([other], CHILD)).toBeNull();
  });
});
