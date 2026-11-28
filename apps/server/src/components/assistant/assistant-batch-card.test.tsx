// The batch proposal card and the selection review (contract: the two
// homogeneous assistant batches): the headless rendering (same approach as
// assistant-components.test.tsx) asserts the real markup — title, counts,
// preview limit, per-state actions, the superseded note, the a11y roles and
// the review's baseline/selection semantics — and the pure helpers prove the
// baseline and filter rules the brief requires.
import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Translate } from "@/lib/i18n";
import type { AssistantMessagesProps } from "./AssistantMessages";
import type { AssistantPublicProposal } from "./assistant-client";
import { mockIconModules } from "../../../tests/helpers/icon-modules";

mockIconModules();
// The spinner marker (the unit card's countdown and the batch progress use it).
mock.module("~icons/lucide/loader-circle", () => ({
  default: ({ className }: { className?: string }) => createElement("svg", { className, "data-icon": "loader-circle" }),
}));

const UI = "../../../../../packages/ui/src/components";
const scrollArea = { ...(await import(`${UI}/scroll-area.tsx`)) };
// The kit's ScrollArea (Base UI) becomes a plain container: the markup the
// assertions read (the lists inside the scroll region) does not depend on the
// ScrollArea internals, and the real one needs a full module cache.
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
const ui = { ...(await import("@pinar/ui")) };
const i18n = { ...(await import("@/lib/i18n")) };

// What the dialog parts deliver to the assertions (the portal renders nothing
// on the server, so the parts become plain containers that keep the props).
const dialogRootProps: Array<{ open?: boolean; onOpenChange?: (open: boolean) => void }> = [];
const checkboxes: Array<{ checked?: boolean; onCheckedChange?: (checked: boolean) => void }> = [];

mock.module("@pinar/ui", () => ({
  ...ui,
  ...realChatUi,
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
  Checkbox: (props: { checked?: boolean; onCheckedChange?: (checked: boolean) => void; className?: string }) => {
    checkboxes.push(props);
    return createElement("button", {
      role: "checkbox",
      type: "checkbox",
      "aria-checked": props.checked === true,
      "data-slot": "checkbox",
    });
  },
  Dialog: (props: { children?: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) => {
    dialogRootProps.push({ open: props.open, onOpenChange: props.onOpenChange });
    // The real Dialog renders its content only while open (the portal);
    // a closed review contributes nothing to the card's markup.
    return props.open === true ? props.children : null;
  },
  DialogContent: ({ children, className, ...rest }: { children?: ReactNode; className?: string } & Record<string, unknown>) =>
    createElement("div", { "data-slot": "dialog-content", ...rest }, children),
  DialogDescription: ({ children }: { children?: ReactNode }) =>
    createElement("p", { "data-slot": "dialog-description" }, children),
  DialogFooter: ({ children }: { children?: ReactNode }) =>
    createElement("div", { "data-slot": "dialog-footer" }, children),
  DialogHeader: ({ children }: { children?: ReactNode }) =>
    createElement("div", { "data-slot": "dialog-header" }, children),
  DialogTitle: ({ children }: { children?: ReactNode }) =>
    createElement("h2", { "data-slot": "dialog-title" }, children),
  Input: (props: { value?: string; "aria-label"?: string; placeholder?: string }) =>
    createElement("input", { "data-slot": "input", ...props }),
  cn: (...classes: Array<string | false | null | undefined>) =>
    classes.filter((value): value is string => value !== undefined && value !== null && value !== false).join(" "),
}));

afterEach(() => {
  checkboxes.length = 0;
  dialogRootProps.length = 0;
});

afterAll(() => {
  mock.module("@pinar/ui", () => ({ ...ui, ...scrollArea }));
  mock.module(`${UI}/scroll-area.tsx`, () => scrollArea);
  mock.module("@/lib/i18n", () => i18n);
});

const { default: englishMessages } = await import("@/lib/ui-locales/en");
const { formatMessage } = i18n;
const { AssistantBatchProposalCard, AssistantSupersededNote, batchCountsText, batchFullySucceeded, batchItemLine, batchRemainingCount, batchReviewMode } =
  await import("./AssistantBatchProposalCard");
const { AssistantBatchReview, AssistantBatchReviewContent, batchReviewBaseline, batchReviewRemoved, batchReviewUnknowns, batchReviewVisible } =
  await import("./AssistantBatchReview");
const { AssistantMessages } = await import("./AssistantMessages");
const { threadMessagesToUiMessages } = await import("./assistant-client");

// The real English messages, so the assertions read the shipped text.
const t: Translate = (key, values) => formatMessage(englishMessages[key as keyof typeof englishMessages], "en", values);

const HEX = "a".repeat(64);
const HEX2 = "b".repeat(64);
const HEX3 = "c".repeat(64);
const CHILD_ID = `apr_b2C3d4E5f6G7h8I9j0K1lMnO`;

function batchOf(
  items: Array<{ key: string; label: string; status: "pending" | "succeeded" | "failed" | "skipped" | "unknown"; reason?: "refused" | "not_attempted" | "unknown_outcome" | "rolled_back" }>,
  family: "move_sessions" | "delete_collections" = "move_sessions",
): NonNullable<AssistantPublicProposal["batch"]> {
  const typed = items.map((value) => ({
    itemKey: value.key,
    label: value.label,
    status: value.status,
    ...(value.reason !== undefined ? { reason: value.reason } : {}),
  }));
  const counts = { succeeded: 0, failed: 0, skipped: 0, unknown: 0 };
  const exceptions = new Map<string, number>();
  for (const item of typed) {
    if (item.status !== "pending") counts[item.status] += 1;
    if (item.reason !== undefined) exceptions.set(item.reason, (exceptions.get(item.reason) ?? 0) + 1);
  }
  return {
    atomicity: "per_item",
    counts,
    exceptions: [...exceptions].map(([reason, count]) => ({ count, reason: reason as "refused" | "not_attempted" | "unknown_outcome" | "rolled_back" })),
    family,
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
    expiresAt: new Date(Date.now() + 59 * 60_000).toISOString(),
    id: `apr_a1B2c3D4e5F6g7H8i9J0kLmN`,
    messageId: `amg_${"b".repeat(24)}`,
    risk: "reversible",
    status: "proposed",
    threadId: `ath_${"c".repeat(24)}`,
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

function card(proposal: AssistantPublicProposal, extra: Partial<Parameters<typeof AssistantBatchProposalCard>[0]> = {}) {
  return renderToStaticMarkup(createElement(AssistantBatchProposalCard, {
    errorKey: null,
    onAction: () => undefined,
    onRevise: () => undefined,
    pending: false,
    proposal,
    t,
    ...extra,
  }));
}

describe("the batch proposal card (proposed)", () => {
  test("shows title, count, atomicity, preview and the review trigger", () => {
    const markup = card(proposalOf({ batch: THREE }));
    expect(markup).toContain("Move 3 sessions to “Notes”");
    expect(markup).toContain("3 items · per item");
    expect(markup).toContain("data-testid=\"assistant-batch-proposal\"");
    expect(markup).toContain("data-testid=\"assistant-batch-preview\"");
    expect(markup).toContain("Session one");
    expect(markup).toContain("data-testid=\"assistant-batch-review-trigger\"");
    expect(markup).toContain(">Review the selection</button>");
    expect(markup).toContain(">Confirm</button>");
    expect(markup).toContain(">Decline</button>");
    expect(markup).toContain("Expires in 59 min");
    // The ids never reach the visible text (only labels and counts).
    expect(markup).not.toContain(HEX);
    expect(markup).not.toContain("apr_a1B2c3D4e5F6g7H8i9J0kLmN");
  });

  test("the preview is limited to five targets with a \"more\" line", () => {
    const items = Array.from({ length: 7 }, (_, index) => ({ key: `k${index}`.padEnd(64, "f"), label: `Session ${index}`, status: "pending" as const }));
    const markup = card(proposalOf({
      batch: batchOf(items),
      display: { action: "move_sessions", params: { collection: "Notes", count: 7 } },
    }));
    expect(markup).toContain("Session 0");
    expect(markup).toContain("Session 4");
    expect(markup).not.toContain("Session 5");
    expect(markup).toContain(">2 more</li>");
  });

  test("an irreversible batch shows the risk badge and the destructive confirm", () => {
    const markup = card(proposalOf({
      batch: batchOf(
        [
          { key: HEX, label: "Collection one", status: "pending" },
          { key: HEX2, label: "Collection two", status: "pending" },
        ],
        "delete_collections",
      ),
      display: { action: "delete_collections", params: { count: 2, sessions: 5 } },
      risk: "irreversible",
      tool: "pinar.delete_collections",
    }));
    expect(markup).toContain("Delete 2 collections (5 sessions move to the Inbox)");
    expect(markup).toContain("Can’t be undone");
    expect(markup).toContain('variant="destructive"');
  });
});

describe("the batch proposal card (executing)", () => {
  test("shows the persisted progress with an aria-live region, never a percentage", () => {
    const batch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
      { key: HEX3, label: "Still running", status: "pending" },
      { key: `d`.repeat(64), label: "Still running 2", status: "pending" },
      { key: `e`.repeat(64), label: "Still running 3", status: "pending" },
    ]);
    const markup = card(proposalOf({ batch, status: "executing" }));
    expect(markup).toContain("Running…");
    expect(markup).toContain('data-testid="assistant-batch-progress"');
    expect(markup).toContain("1 succeeded · 1 failed · 3 remaining");
    expect(markup).toContain('aria-live="polite"');
    expect(markup).not.toContain("%");
  });
});

describe("the batch proposal card (executed)", () => {
  test("a partial result is never just \"Done\": counts, reasons, undo and the pending review", () => {
    const batch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
      { key: HEX3, label: "Uncertain", status: "unknown", reason: "unknown_outcome" },
    ]);
    const markup = card(proposalOf({
      batch,
      status: "executed",
      executedAt: "2026-11-08T10:01:00.000Z",
      undoExpiresAt: new Date(Date.now() + 9 * 60_000).toISOString(),
    }));
    expect(markup).not.toContain(">Done</span>");
    expect(markup).toContain('data-testid="assistant-batch-result"');
    expect(markup).toContain("1 succeeded · 1 failed · 1 unknown");
    expect(markup).toContain('data-testid="assistant-batch-failures"');
    expect(markup).toContain("Refused — refused");
    expect(markup).toContain(">Undo</button>");
    expect(markup).toContain("You can undo for 9 min");
    expect(markup).toContain("Review the pending items");
    expect(markup).toContain("Couldn’t confirm the result; check before trying again");
  });

  test("a fully successful batch reads as Done, with no pending review", () => {
    const batch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Moved two", status: "succeeded" },
    ]);
    const markup = card(proposalOf({
      batch,
      display: { action: "move_sessions", params: { collection: "Notes", count: 2 } },
      status: "executed",
      tool: "pinar.move_sessions",
    }));
    expect(markup).toContain(">Done</span>");
    expect(markup).not.toContain("data-testid=\"assistant-batch-result\"");
    expect(markup).not.toContain("Review the pending items");
    expect(batchFullySucceeded(batch!)).toBe(true);
  });

  test("the failed items beyond five get a details toggle", () => {
    const items = Array.from({ length: 6 }, (_, index) => ({ key: `f${index}`.padEnd(64, "f"), label: `Refused ${index}`, status: "failed" as const, reason: "refused" as const }));
    const markup = card(proposalOf({
      batch: batchOf(items),
      display: { action: "move_sessions", params: { collection: "Notes", count: 6 } },
      status: "executed",
    }));
    expect(markup).toContain("Refused 0 — refused");
    expect(markup).toContain("Refused 4 — refused");
    expect(markup).not.toContain(">Refused 5 — refused");
    expect(markup).toContain('data-testid="assistant-batch-details-toggle"');
    expect(markup).toContain(">Show details</button>");
  });

  test("unknowns warn without offering a retry", () => {
    const batch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Uncertain", status: "unknown", reason: "unknown_outcome" },
    ]);
    const markup = card(proposalOf({
      batch,
      display: { action: "move_sessions", params: { collection: "Notes", count: 2 } },
      status: "executed",
    }));
    expect(markup).toContain("Couldn’t confirm the result; check before trying again");
    expect(markup).not.toContain("data-testid=\"assistant-batch-review-trigger\"");
    expect(batchReviewMode("executed", batch!)).toBeNull();
  });

  test("the unknown-outcome warning renders once: the errorCode note does not duplicate the unknowns block", () => {
    const batch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Uncertain", status: "unknown", reason: "unknown_outcome" },
    ]);
    const phrase = "Couldn’t confirm the result; check before trying again";
    // failed + unknowns + errorCode=proposal_unknown_outcome (the amend2 case):
    // both blocks would map to the same sentence — it renders exactly once.
    const markup = card(proposalOf({
      batch,
      display: { action: "move_sessions", params: { collection: "Notes", count: 2 } },
      errorCode: "proposal_unknown_outcome",
      status: "failed",
    }));
    expect(markup.split(phrase).length - 1).toBe(1);
    // Control: every other error note still renders alongside the unknowns block.
    const other = card(proposalOf({
      batch,
      display: { action: "move_sessions", params: { collection: "Notes", count: 2 } },
      errorCode: "proposal_failed",
      status: "failed",
    }));
    expect(other).toContain(phrase);
    expect(other).toContain("It didn’t work; nothing was changed");
  });
});

describe("the batch proposal card (failed)", () => {
  test("a failed batch with per-item proof shows the proof and the pending review, without undo or Done", () => {
    const batch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
      { key: HEX3, label: "Rolled back", status: "skipped", reason: "rolled_back" },
    ]);
    const markup = card(proposalOf({ batch, errorCode: "proposal_failed", status: "failed" }));
    expect(markup).not.toContain(">Done</span>");
    expect(markup).toContain('data-testid="assistant-batch-result"');
    expect(markup).toContain("1 succeeded · 1 failed · 1 skipped");
    expect(markup).toContain("Refused — refused");
    expect(markup).toContain("Rolled back — rolled back");
    expect(markup).toContain("Review the pending items");
    expect(markup).toContain("It didn’t work; nothing was changed");
    expect(markup).not.toContain(">Undo</button>");
  });

  test("a failed batch without per-item proof shows only the error note (no review, no counts)", () => {
    const batch = batchOf([
      { key: HEX, label: "Session one", status: "pending" },
      { key: HEX2, label: "Session two", status: "pending" },
    ]);
    const markup = card(proposalOf({ batch, errorCode: "proposal_failed", status: "failed" }));
    expect(markup).toContain("It didn’t work; nothing was changed");
    expect(markup).not.toContain('data-testid="assistant-batch-result"');
    expect(markup).not.toContain("Review the pending items");
    expect(markup).not.toContain(">Undo</button>");
  });
});

describe("the superseded and settled states", () => {
  for (const status of ["executed", "failed"] as const) {
    test(`${status} with proof unmounts its review only when superseded, preserving its results`, () => {
      const batch = batchOf([
        { key: HEX, label: "Moved", status: "succeeded" },
        { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
        { key: HEX3, label: "Uncertain", status: "unknown", reason: "unknown_outcome" },
      ]);
      const parent = proposalOf({
        batch,
        status,
        executedAt: "2026-11-08T10:01:00.000Z",
        undoExpiresAt: new Date(Date.now() + 9 * 60_000).toISOString(),
      });
      const onAction = mock(() => undefined);
      const onRevise = mock(() => undefined);
      // A failed revision has no child: eligibility and the same Dialog
      // stay mounted, so its local open/selection state is not discarded.
      for (const errorKey of [null, "assistant.errorNetwork", "assistant.proposalStale"] as const) {
        dialogRootProps.length = 0;
        const control = card(parent, { errorKey, onAction, onRevise });
        expect(control).toContain('data-testid="assistant-batch-review-trigger"');
        expect(dialogRootProps).toHaveLength(1);
      }
      dialogRootProps.length = 0;
      const markup = card({ ...parent, supersededBy: CHILD_ID }, { onAction, onRevise });
      expect(markup).not.toContain('data-testid="assistant-batch-review-trigger"');
      // Assert absence of the wrapper, not just its initially closed content:
      // even a previously open Dialog must be removed from the React tree.
      expect(dialogRootProps).toHaveLength(0);
      expect(markup).toContain("1 succeeded · 1 failed · 1 unknown");
      expect(markup).toContain("Refused — refused");
      expect(markup).toContain("Couldn’t confirm the result; check before trying again");
      expect(markup).not.toContain('data-superseded="true"');
      if (status === "executed") expect(markup).toContain(">Undo</button>");
      else expect(markup).not.toContain(">Undo</button>");
      expect(onAction).not.toHaveBeenCalled();
      expect(onRevise).not.toHaveBeenCalled();
    });
  }

  test("a rejected parent a revision replaced is a short note, not a card", () => {
    const markup = card(proposalOf({ batch: THREE, status: "rejected", supersededBy: CHILD_ID }));
    expect(markup).toContain("Proposal updated");
    expect(markup).toContain('data-superseded="true"');
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain(">Confirm</button>");
    expect(markup).not.toContain("Review the selection");
  });

  test("a rejected parent without a revision keeps the declined note", () => {
    const markup = card(proposalOf({ batch: THREE, status: "rejected" }));
    expect(markup).toContain(">Declined</p>");
    expect(markup).not.toContain("Proposal updated");
  });

  test("an executed partial parent that was revised keeps its state, its undo and the child note", () => {
    const batch = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
    ]);
    const markup = card(proposalOf({
      batch,
      status: "executed",
      executedAt: "2026-11-08T10:01:00.000Z",
      supersededBy: CHILD_ID,
      undoExpiresAt: new Date(Date.now() + 9 * 60_000).toISOString(),
    }));
    // The parent is not replaced: the full card (counts + undo) stays.
    expect(markup).toContain("1 succeeded · 1 failed");
    expect(markup).toContain(">Undo</button>");
    expect(markup).not.toContain(">Proposal updated");
  });

  test("AssistantSupersededNote renders the note on its own", () => {
    const markup = renderToStaticMarkup(createElement(AssistantSupersededNote, { t }));
    expect(markup).toContain("Proposal updated");
    expect(markup).toContain('data-testid="assistant-batch-proposal"');
  });

  test("a card action error shows the mapped note with role=alert", () => {
    const markup = card(proposalOf({ batch: THREE }), { errorKey: "assistant.proposalExpired" });
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Expired; ask again");
  });
});

describe("the review baseline and filter rules (pure)", () => {
  const PARTIAL = batchOf([
    { key: HEX, label: "Moved", status: "succeeded" },
    { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
    { key: HEX3, label: "Skipped", status: "skipped", reason: "not_attempted" },
    { key: `d`.repeat(64), label: "Uncertain", status: "unknown", reason: "unknown_outcome" },
  ]);

  test("proposed starts with all items; executed partial only with the proven failed/skipped", () => {
    expect(batchReviewBaseline(THREE!, "selection").map((item) => item.label)).toEqual(["Session one", "Session two", "Session three"]);
    expect(batchReviewBaseline(PARTIAL!, "selection").length).toBe(4);
    expect(batchReviewBaseline(PARTIAL!, "pending").map((item) => item.label)).toEqual(["Refused", "Skipped"]);
    expect(batchReviewUnknowns(PARTIAL!, "pending").map((item) => item.label)).toEqual(["Uncertain"]);
    expect(batchReviewUnknowns(PARTIAL!, "selection")).toEqual([]);
  });

  test("the filter hides rows without touching the selection", () => {
    const visible = batchReviewVisible(PARTIAL!, "pending", "refus");
    expect(visible.map((item) => item.label)).toEqual(["Refused"]);
    // The selection lives in a key set independent of the visibility:
    // hiding \"Skipped\" neither unchecks nor rechecks it.
    expect(batchReviewVisible(PARTIAL!, "pending", "").length).toBe(2);
    expect(batchReviewVisible(PARTIAL!, "selection", "moved").map((item) => item.label)).toEqual(["Moved"]);
    expect(batchReviewVisible(PARTIAL!, "pending", "no match at all").length).toBe(0);
  });

  test("a failed batch with proven leftovers revises too; without proof it cannot", () => {
    const PARTIAL = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
    ]);
    expect(batchReviewMode("failed", PARTIAL!)).toBe("pending");
    const NO_PROOF = batchOf([
      { key: HEX, label: "Session one", status: "pending" },
      { key: HEX2, label: "Session two", status: "pending" },
    ]);
    expect(batchReviewMode("failed", NO_PROOF!)).toBeNull();
    expect(batchReviewMode("executed", NO_PROOF!)).toBeNull();
    expect(batchReviewMode("executed", PARTIAL!)).toBe("pending");
  });

  test("batchCountsText skips the zero counts", () => {
    expect(batchCountsText(PARTIAL!, t)).toBe("1 succeeded · 1 failed · 1 skipped · 1 unknown");
    expect(batchCountsText(THREE!, t)).toBe("");
    expect(batchRemainingCount(PARTIAL!)).toBe(0);
    expect(batchRemainingCount(THREE!)).toBe(3);
    expect(batchItemLine(PARTIAL!.items[1], t)).toBe("Refused — refused");
    expect(batchItemLine(THREE!.items[0], t)).toBe("Session one");
  });
});

describe("the selection review (rendered)", () => {
  function reviewContent(batch: NonNullable<AssistantPublicProposal["batch"]>, extra: Partial<Parameters<typeof AssistantBatchReviewContent>[0]> = {}) {
    return renderToStaticMarkup(createElement(AssistantBatchReviewContent, {
      batch,
      busy: false,
      errorKey: null,
      mode: "selection",
      onCancel: () => undefined,
      onUpdate: () => undefined,
      t,
      ...extra,
    }));
  }

  test("selection mode starts with every item checked and the update enabled", () => {
    const markup = reviewContent(THREE!);
    expect(checkboxes).toHaveLength(3);
    expect(checkboxes.every((checkbox) => checkbox.checked === true)).toBe(true);
    expect(markup).toContain("3 of 3 items selected");
    const update = markup.match(/data-testid="assistant-batch-update"[^>]*>/)?.[0] ?? "";
    expect(update).not.toContain("disabled");
    expect(markup).toContain(">Update the proposal</button>");
    expect(markup).toContain(">Cancel</button>");
  });

  test("a mid-edit selection (defaultRemoved) keeps the removed keys unchecked and the update enabled", () => {
    const markup = reviewContent(THREE!, { defaultRemoved: [HEX2] });
    expect(markup).toContain("2 of 3 items selected");
    expect(checkboxes.map((checkbox) => checkbox.checked)).toEqual([true, false, true]);
    const update = markup.match(/data-testid="assistant-batch-update"[^>]*>/)?.[0] ?? "";
    expect(update).not.toContain("disabled");
    // The request is the removed keys in baseline order, no matter how the
    // Set was built; a key outside the baseline never leaves the review.
    expect(batchReviewRemoved(THREE!, "selection", new Set([HEX3, HEX2]))).toEqual([HEX2, HEX3]);
    expect(batchReviewRemoved(THREE!, "selection", new Set([HEX2, "x".repeat(64)]))).toEqual([HEX2]);
  });

  test("removing every item disables the update and shows the guidance", () => {
    const markup = reviewContent(THREE!, { defaultRemoved: [HEX, HEX2, HEX3] });
    expect(markup).toContain("0 of 3 items selected");
    expect(markup).toContain("Keep at least one item to update the proposal.");
    const update = markup.match(/data-testid="assistant-batch-update"[^>]*>/)?.[0] ?? "";
    expect(update).toContain("disabled");
  });

  test("pending mode lists only the proven failed/skipped and warns about the unknowns", () => {
    const PARTIAL = batchOf([
      { key: HEX, label: "Moved", status: "succeeded" },
      { key: HEX2, label: "Refused", status: "failed", reason: "refused" },
      { key: HEX3, label: "Uncertain", status: "unknown", reason: "unknown_outcome" },
    ]);
    const markup = reviewContent(PARTIAL, { mode: "pending" });
    expect(checkboxes).toHaveLength(1);
    expect(checkboxes[0].checked).toBe(true);
    expect(markup).toContain(">Refused<span");
    expect(markup).toContain(" — refused</span>");
    expect(markup).toContain("1 of 1 items selected");
    expect(markup).not.toContain("Moved");
    expect(markup).toContain("Uncertain — Couldn’t confirm the result; check before trying again");
  });

  test("an in-flight update disables the dialog and a failure shows the actionable note", () => {
    const markup = reviewContent(THREE!, { busy: true, errorKey: "assistant.errorNetwork" });
    const update = markup.match(/data-testid="assistant-batch-update"[^>]*>/)?.[0] ?? "";
    expect(update).toContain("disabled");
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Could not reach Pinar. Check your connection.");
  });
});

describe("the review dialog wrapper", () => {
  test("wires the kit Dialog with the open state and renders the content", () => {
    const markup = renderToStaticMarkup(createElement(AssistantBatchReview, {
      batch: THREE!,
      busy: false,
      errorKey: null,
      mode: "selection",
      open: true,
      onOpenChange: () => undefined,
      onUpdate: () => undefined,
      t,
    }));
    expect(markup).toContain('data-testid="assistant-batch-review"');
    expect(markup).toContain("Review the selection");
    expect(markup).toContain("Uncheck the items to remove them, then update the proposal.");
    expect(dialogRootProps.at(-1)?.open).toBe(true);
    expect(typeof dialogRootProps.at(-1)?.onOpenChange).toBe("function");
  });
});

describe("the conversation dispatch (AssistantMessages)", () => {
  const messageProps = {
    status: "ready" as const,
    interruptedIds: new Set<string>(),
    onAsk: () => undefined,
    onProposalAction: () => undefined,
    onProposalRevise: () => undefined,
    onRetry: () => undefined,

    proposalStates: {},
    t,
  };

  function messageWith(proposals: AssistantPublicProposal[], text = "Here are the changes"): AssistantMessagesProps {
    const uiMessages = threadMessagesToUiMessages(
      [{
        ask: null,
        createdAt: "2026-11-08T10:00:00.000Z",
        errorCode: null,
        id: `amg_${"b".repeat(24)}`,
        role: "assistant",
        status: "final",
        text,
        threadId: `ath_${"c".repeat(24)}`,
      }],
      proposals,
    );
    return { ...messageProps, messages: uiMessages };
  }

  test("a superseded parent renders the note, the child renders the full card, both under the same message", () => {
    const parent = proposalOf({ batch: THREE, status: "rejected", supersededBy: CHILD_ID });
    const child = proposalOf({ batch: THREE, id: CHILD_ID });
    const markup = renderToStaticMarkup(createElement(AssistantMessages, messageWith([parent, child])));
    const note = markup.indexOf("Proposal updated");
    const childCard = markup.indexOf("Review the selection");
    expect(note).toBeGreaterThan(-1);
    expect(childCard).toBeGreaterThan(note); // the current plan comes after the note
    expect(markup).toContain("data-superseded=\"true\"");
    expect(markup).not.toContain(">Declined</p>");
  });

  test("a legacy proposal without a batch keeps the unit card and its testid", () => {
    const legacy = proposalOf({});
    const markup = renderToStaticMarkup(createElement(AssistantMessages, messageWith([legacy])));
    expect(markup).toContain("data-testid=\"assistant-proposal\"");
    expect(markup).not.toContain("data-testid=\"assistant-batch-proposal\"");
    expect(markup).toContain(">Confirm</button>");
  });

  test("the batch card sits above the answer text (the card→text order)", () => {
    const markup = renderToStaticMarkup(createElement(AssistantMessages, messageWith([proposalOf({ batch: THREE })], "Here are the changes")));
    const card = markup.indexOf("data-testid=\"assistant-batch-proposal\"");
    const text = markup.lastIndexOf("Here are the changes");
    expect(card).toBeGreaterThan(-1);
    expect(text).toBeGreaterThan(-1);
    expect(card).toBeLessThan(text);
  });
});
