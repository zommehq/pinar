// The batch DTO parsing (strict: one invalid field invalidates the whole
// proposal and the whole thread answer), the supersededBy validation (the
// real proposal id pattern) and the two read/write clients of the revision
// contract (GET poll and POST revise).
import { afterAll, describe, expect, mock, test } from "bun:test";
import {
  ASSISTANT_BATCH_MAX_ITEMS,
  assistantMessageProposals,
  isAssistantProposalBatch,
  isAssistantPublicProposal,
  pollAssistantProposal,
  reviseAssistantProposal,
  fetchAssistantThread,
  threadMessagesToUiMessages,
  type AssistantBatchItem,
  type AssistantBatchReason,
  type AssistantProposalBatch,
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

const PROPOSAL_ID = `apr_a1B2c3D4e5F6g7H8i9J0kLmN`;
const CHILD_ID = `apr_b2C3d4E5f6G7h8I9j0K1lMnO`;
const MESSAGE_ID = `amg_${"b".repeat(24)}`;
const THREAD_ID = `ath_${"c".repeat(24)}`;

const HEX = "a".repeat(64);
const HEX2 = "b".repeat(64);
const HEX3 = "c".repeat(64);

type ItemStatus = AssistantBatchItem["status"];

function item(key: string, label: string, status: ItemStatus, reason?: AssistantBatchReason): Record<string, unknown> {
  return { itemKey: key, label, status, ...(reason !== undefined ? { reason } : {}) };
}

/** The server's own invariants, so the base fixtures are coherent by construction. */
function coherentBatchOf(items: Array<Record<string, unknown>>, family: "move_sessions" | "delete_collections" = "move_sessions"): AssistantProposalBatch {
  const counts = { succeeded: 0, failed: 0, skipped: 0, unknown: 0 };
  const exceptions = new Map<string, number>();
  for (const raw of items) {
    const status = raw.status as ItemStatus;
    if (status !== "pending") counts[status] += 1;
    if (typeof raw.reason === "string") exceptions.set(raw.reason, (exceptions.get(raw.reason) ?? 0) + 1);
  }
  return {
    atomicity: "per_item",
    counts,
    exceptions: [...exceptions].map(([reason, count]) => ({ count, reason })),
    family,
    items: items as AssistantBatchItem[],
    total: items.length,
  };
}

function proposal(overrides: Record<string, unknown> = {}, batch?: AssistantProposalBatch): Record<string, unknown> {
  return {
    createdAt: "2026-11-08T10:00:00.000Z",
    display: { action: "move_sessions", params: { collection: "Notes", count: 3 } },
    errorCode: null,
    executedAt: null,
    expiresAt: "2026-11-08T10:10:00.000Z",
    id: PROPOSAL_ID,
    messageId: MESSAGE_ID,
    risk: "reversible",
    status: "proposed",
    threadId: THREAD_ID,
    tool: "pinar.move_sessions",
    undoExpiresAt: null,
    ...(batch !== undefined ? { batch } : {}),
    ...overrides,
  };
}

const VALID_ITEMS = [
  item(HEX, "Session one", "pending"),
  item(HEX2, "Session two", "pending"),
  item(HEX3, "Session three", "pending"),
];

describe("isAssistantPublicProposal with the batch DTO (strict)", () => {
  test("a valid batch is accepted, legacy without batch stays valid", () => {
    expect(isAssistantPublicProposal(proposal({}, coherentBatchOf(VALID_ITEMS)))).toBe(true);
    expect(isAssistantPublicProposal(proposal())).toBe(true);
    const withSuperseded = proposal({ supersededBy: CHILD_ID });
    expect(isAssistantPublicProposal(withSuperseded)).toBe(true);
  });

  test("a null batch or supersededBy is not a valid proposal", () => {
    expect(isAssistantPublicProposal(proposal({ batch: null }))).toBe(false);
    expect(isAssistantPublicProposal(proposal({ supersededBy: null }))).toBe(false);
    expect(isAssistantPublicProposal(proposal({ supersededBy: "" }))).toBe(false);
    expect(isAssistantPublicProposal(proposal({ supersededBy: 42 }))).toBe(false);
  });

  test("supersededBy must match the real proposal id pattern", () => {
    expect(isAssistantPublicProposal(proposal({ supersededBy: CHILD_ID }))).toBe(true);
    for (const bad of ["apr_short", CHILD_ID.slice(0, -1), `${CHILD_ID}_`, "amg_a1B2c3D4e5F6g7H8i9J0kLmN", "apr_!1B2c3D4e5F6g7H8i9J0kLm", "APR_a1B2c3D4e5F6g7H8i9J0kLmN"]) {
      expect(isAssistantPublicProposal(proposal({ supersededBy: bad }))).toBe(false);
    }
  });

  const batchVariants: Array<[string, (batch: AssistantProposalBatch) => Record<string, unknown>]> = [
    ["a wrong family", (batch) => ({ ...batch, family: "delete_project" })],
    ["a non-string family", (batch) => ({ ...batch, family: 7 })],
    ["the wrong atomicity", (batch) => ({ ...batch, atomicity: "all_or_nothing" })],
    ["a total that does not match the items", (batch) => ({ ...batch, total: 99 })],
    ["a non-integer total", (batch) => ({ ...batch, total: 2.5 })],
    ["a negative total", (batch) => ({ ...batch, total: -1 })],
    ["more than 500 items", () => {
      const items = Array.from({ length: ASSISTANT_BATCH_MAX_ITEMS + 1 }, (_, index) => item(`key${index}`.padEnd(64, "f"), `Session ${index}`, "pending"));
      return coherentBatchOf(items);
    }],
    ["an empty itemKey", (batch) => ({ ...batch, items: batch.items.map((value, index) => (index === 0 ? { ...value, itemKey: "" } : value)) })],
    ["a duplicated itemKey", (batch) => ({ ...batch, items: batch.items.map((value, index) => (index === 1 ? { ...value, itemKey: batch.items[0].itemKey } : value)) })],
    ["a non-string label", (batch) => ({ ...batch, items: batch.items.map((value, index) => (index === 0 ? { ...value, label: 3 } : value)) })],
    ["an invalid item status", (batch) => ({ ...batch, items: batch.items.map((value, index) => (index === 0 ? { ...value, status: "done" } : value)) })],
    ["a failed item without its refusal reason", (batch) => {
      const items = [item(HEX, "S", "failed")];
      return { ...coherentBatchOf(items), items: items as AssistantBatchItem[] };
    }],
    ["a succeeded item carrying a reason", (batch) => {
      const items = [item(HEX, "S", "succeeded", "refused")];
      return { ...coherentBatchOf(items), items: items as AssistantBatchItem[] };
    }],
    ["an unknown item with the wrong reason", (batch) => {
      const items = [item(HEX, "S", "unknown", "refused")];
      return { ...coherentBatchOf(items), items: items as AssistantBatchItem[] };
    }],
    ["a skipped item with the wrong reason", () => {
      const items = [item(HEX, "S", "skipped", "unknown_outcome")];
      return { ...coherentBatchOf(items), items: items as AssistantBatchItem[] };
    }],
    ["a failed item carrying a rollback reason", () => {
      const items = [item(HEX, "S", "failed", "rolled_back")];
      return { ...coherentBatchOf(items), items: items as AssistantBatchItem[] };
    }],
    ["a succeeded item carrying a rollback reason", () => {
      const items = [item(HEX, "S", "succeeded", "rolled_back")];
      return { ...coherentBatchOf(items), items: items as AssistantBatchItem[] };
    }],
    ["incoherent counts", (batch) => ({ ...batch, counts: { ...batch.counts, succeeded: 5 } })],
    ["negative counts", (batch) => ({ ...batch, counts: { failed: -1, skipped: 0, succeeded: 0, unknown: 0 } })],
    ["float counts", (batch) => ({ ...batch, counts: { failed: 0, skipped: 0, succeeded: 0.5, unknown: 0 } })],
    ["an exception with a foreign reason", (batch) => ({ ...batch, exceptions: [...batch.exceptions, { count: 1, reason: "quota" as never }] })],
    ["an exception count that does not match the items", (batch) => {
      const items = [item(HEX, "S", "failed", "refused"), item(HEX2, "T", "failed", "refused")];
      const batch2 = coherentBatchOf(items);
      return { ...batch2, exceptions: [{ count: 1, reason: "refused" }] };
    }],
    ["an exception for a reason no item carries", (batch) => ({ ...batch, exceptions: [{ count: 0, reason: "refused" }] })],
    ["items that are not an array", (batch) => ({ ...batch, items: "nope" })],
    ["exceptions that is not an array", (batch) => ({ ...batch, exceptions: {} })],
  ];
  for (const [name, variant] of batchVariants) {
    test(`a batch with ${name} invalidates the whole proposal`, () => {
      expect(isAssistantPublicProposal(proposal({}, variant(coherentBatchOf(VALID_ITEMS))))).toBe(false);
    });
  }

  test("isAssistantProposalBatch accepts the 500-item limit and rejects 501", () => {
    const fiveHundred = Array.from({ length: 500 }, (_, index) => item(`k${index}`.padEnd(64, "f"), `S${index}`, "pending"));
    expect(isAssistantProposalBatch(coherentBatchOf(fiveHundred))).toBe(true);
    const fiveHundredOne = Array.from({ length: 501 }, (_, index) => item(`k${index}`.padEnd(64, "f"), `S${index}`, "pending"));
    expect(isAssistantProposalBatch(coherentBatchOf(fiveHundredOne))).toBe(false);
  });

  test("a skipped item may carry either not_attempted or rolled_back (the rollback proof)", () => {
    const batch = coherentBatchOf([
      item(HEX, "Never called", "skipped", "not_attempted"),
      item(HEX2, "Rolled back", "skipped", "rolled_back"),
    ]);
    expect(isAssistantProposalBatch(batch)).toBe(true);
    // A failed parent with this persisted proof is a valid proposal the UI can revise.
    expect(isAssistantPublicProposal(proposal({ errorCode: "proposal_failed", status: "failed" }, batch))).toBe(true);
  });

  test("an executed partial batch (succeeded/failed/unknown) is coherent and accepted", () => {
    const batch = coherentBatchOf([
      item(HEX, "Moved", "succeeded"),
      item(HEX2, "Refused", "failed", "refused"),
      item(HEX3, "Uncertain", "unknown", "unknown_outcome"),
    ]);
    expect(batch.counts).toEqual({ failed: 1, skipped: 0, succeeded: 1, unknown: 1 });
    expect(isAssistantProposalBatch(batch)).toBe(true);
    expect(isAssistantPublicProposal(proposal({ status: "executed" }, batch))).toBe(true);
  });

  test("one malformed batch proposal invalidates the whole thread detail", async () => {
    const bad = proposal({ id: CHILD_ID }, { ...coherentBatchOf(VALID_ITEMS), atomicity: "all_or_nothing" });
    stubFetch(async () => jsonResponse({
      messages: [],
      proposals: [proposal(), bad],
      thread: { createdAt: "2026-11-08T10:00:00.000Z", id: THREAD_ID, title: "A", updatedAt: "2026-11-08T10:00:00.000Z" },
    }));
    await expect(fetchAssistantThread(THREAD_ID)).resolves.toBeNull();
  });

  test("an invalid data-proposal part is dropped where the message is read (the message keeps its valid part)", () => {
    const message = {
      ask: null,
      createdAt: "2026-11-08T10:00:00.000Z",
      errorCode: null,
      id: MESSAGE_ID,
      role: "assistant",
      status: "final",
      text: "done",
      threadId: THREAD_ID,
    };
    const uiMessages = threadMessagesToUiMessages(
      [message],
      [proposal(), { ...proposal({ id: CHILD_ID }), batch: { family: "nope", atomicity: "per_item", total: 0, items: [], counts: { succeeded: 0, failed: 0, skipped: 0, unknown: 0 }, exceptions: [] } }],
    );
    const uiMessage = uiMessages.find((value) => value.id === MESSAGE_ID);
    expect(uiMessage !== undefined).toBe(true);
    // The raw parts carry both proposals; the read path validates and keeps
    // only the valid one — never a partially accepted batch.
    const parts = uiMessage?.parts ?? [];
    expect(parts.filter((part) => part.type === "data-proposal")).toHaveLength(2);
    expect(assistantMessageProposals(uiMessage ?? ({} as never))).toHaveLength(1);
    expect(assistantMessageProposals(uiMessage ?? ({} as never))[0].id).toBe(PROPOSAL_ID);
  });
});

describe("pollAssistantProposal (the read-only polling producer)", () => {
  test("200 with the matching proposal resolves", async () => {
    const batch = coherentBatchOf(VALID_ITEMS);
    stubFetch(async (input) => {
      expect(input).toBe(`/api/assistant/proposals/${PROPOSAL_ID}`);
      return jsonResponse({ proposal: proposal({ batch }) });
    });
    const answer = await pollAssistantProposal(PROPOSAL_ID);
    expect(answer?.status).toBe("proposed");
    expect(answer?.batch?.total).toBe(3);
  });

  test("a definitive 404 resolves null; a 500 and an invalid body reject", async () => {
    stubFetch(async () => jsonResponse({ code: "proposal_not_found", error: "gone" }, 404));
    await expect(pollAssistantProposal(PROPOSAL_ID)).resolves.toBeNull();
    stubFetch(async () => jsonResponse({ code: "assistant_unavailable", error: "down" }, 503));
    await expect(pollAssistantProposal(PROPOSAL_ID)).rejects.toThrow();
    stubFetch(async () => jsonResponse({ proposal: { id: PROPOSAL_ID } }));
    await expect(pollAssistantProposal(PROPOSAL_ID)).rejects.toThrow();
    stubFetch(async () => jsonResponse({ proposal: proposal({ id: CHILD_ID }) }));
    await expect(pollAssistantProposal(PROPOSAL_ID)).rejects.toThrow();
  });

  test("an abort rejects and is visible to the caller", async () => {
    const controller = new AbortController();
    stubFetch(async (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const pending = pollAssistantProposal(PROPOSAL_ID, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
  });
});

describe("reviseAssistantProposal (the revision route)", () => {
  test("posts exactly { removedItemKeys } and returns the new child", async () => {
    let sentBody: unknown;
    let sentUrl = "";
    stubFetch(async (input, init) => {
      sentUrl = input;
      sentBody = JSON.parse(String(init?.body));
      return jsonResponse({ proposal: proposal({ id: CHILD_ID, expiresAt: "2026-11-08T10:20:00.000Z" }) });
    });
    const result = await reviseAssistantProposal(PROPOSAL_ID, [HEX, HEX2]);
    expect(sentUrl).toBe(`/api/assistant/proposals/${PROPOSAL_ID}/revise`);
    expect(sentBody).toEqual({ removedItemKeys: [HEX, HEX2] });
    expect(result).toEqual({ ok: true, proposal: expect.objectContaining({ id: CHILD_ID, status: "proposed" }) });
  });

  test("an empty removal list is a valid request body (remove nothing is the server's call)", async () => {
    let sentBody: unknown;
    stubFetch(async (_input, init) => {
      sentBody = JSON.parse(String(init?.body));
      return jsonResponse({ code: "invalid_request", error: "keep at least one" }, 400);
    });
    const result = await reviseAssistantProposal(PROPOSAL_ID, []);
    expect(sentBody).toEqual({ removedItemKeys: [] });
    expect(result).toEqual({ code: "invalid_request", ok: false });
  });

  test("error codes pass through; a network failure and a bad 2xx use their own codes", async () => {
    stubFetch(async () => jsonResponse({ code: "invalid_request", error: "bad key" }, 400));
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "invalid_request", ok: false });
    stubFetch(async () => jsonResponse({ code: "proposal_not_found", error: "gone" }, 404));
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "proposal_not_found", ok: false });
    stubFetch(async () => jsonResponse({ code: "proposal_stale", error: "moved on" }, 409));
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "proposal_stale", ok: false });
    stubFetch(async () => jsonResponse({ code: "assistant_requires_pro", error: "pro" }, 403));
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "assistant_requires_pro", ok: false });
    stubFetch(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "network", ok: false });
    stubFetch(async () => jsonResponse({ proposal: { id: CHILD_ID } }));
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "unknown", ok: false });
    stubFetch(async () => jsonResponse({ notAProposal: true }));
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "unknown", ok: false });
  });

  test("a 2xx whose child carries an invalid batch is not an accepted proposal", async () => {
    stubFetch(async () => jsonResponse({
      proposal: proposal({ id: CHILD_ID }, { ...coherentBatchOf(VALID_ITEMS), atomicity: "all_or_nothing" }),
    }));
    expect(await reviseAssistantProposal(PROPOSAL_ID, [HEX])).toEqual({ code: "unknown", ok: false });
  });
});
