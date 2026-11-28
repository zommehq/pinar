// The card of a batch proposal (contract: the two homogeneous assistant
// batches, move_sessions and delete_collections): the same Confirmation
// shell as the unit card, with the per-item truth from the persisted batch
// DTO — never a guessed percentage. Proposed: the full selection is reviewable
// (the revise route takes only the removed keys) and the unit Confirm/Reject
// stays. Executing: the read-only polling's persisted counts. Executed: the
// counts and the failed/skipped items with their localized reason, a partial
// result is never just "Done", the undo stays when the window allows, and
// the proven leftovers can be revised into a new proposal. A rejected parent
// that a revision replaced is a short note: the current plan is the child.
import { useState, type ReactNode } from "react";
import { Badge, Button, Confirmation, ConfirmationAction, ConfirmationActions, ConfirmationTitle, ScrollArea } from "@pinar/ui";
import IconLoader from "~icons/lucide/loader-circle";
import type { ServerMessageKey, Translate } from "@/lib/i18n";
import {
  assistantProposalErrorKey,
  type AssistantBatchItem,
  type AssistantBatchReason,
  type AssistantProposalActionKind,
  type AssistantProposalBatch,
  type AssistantProposalErrorKey,
  type AssistantPublicProposal,
} from "./assistant-client";
import { AssistantBatchReview, type AssistantBatchReviewMode } from "./AssistantBatchReview";
import { minutesLeft, parseTimestamp, useMinuteClock, proposalDeadline } from "./AssistantProposalCard";

/** How many targets the card previews before the review takes over. */
export const BATCH_PREVIEW_LIMIT = 5;

/** The localized reason note of a settled item (refused, not attempted, unknown outcome, rolled back). */
export function batchItemReasonText(reason: AssistantBatchReason, t: Translate): string {
  switch (reason) {
    case "refused":
      return t("assistant.batch.reason.refused");
    case "not_attempted":
      return t("assistant.batch.reason.notAttempted");
    case "unknown_outcome":
      return t("assistant.batch.reason.unknownOutcome");
    case "rolled_back":
      return t("assistant.batch.reason.rolledBack");
  }
}

/** One preview/result line: the label, and the reason when the item is settled. */
export function batchItemLine(item: AssistantBatchItem, t: Translate): string {
  return item.reason !== undefined ? `${item.label} — ${batchItemReasonText(item.reason, t)}` : item.label;
}

/**
 * The counts of a settled batch as readable segments, skipping the zeros:
 * "3 succeeded · 1 failed".
 */
export function batchCountsText(batch: AssistantProposalBatch, t: Translate): string {
  const segments: string[] = [];
  if (batch.counts.succeeded > 0) segments.push(t("assistant.batch.succeeded", { count: batch.counts.succeeded }));
  if (batch.counts.failed > 0) segments.push(t("assistant.batch.failed", { count: batch.counts.failed }));
  if (batch.counts.skipped > 0) segments.push(t("assistant.batch.skipped", { count: batch.counts.skipped }));
  if (batch.counts.unknown > 0) segments.push(t("assistant.batch.unknown", { count: batch.counts.unknown }));
  return segments.join(" · ");
}

/** The targets not yet proven (the DTO's pending count, never a guess). */
export function batchRemainingCount(batch: AssistantProposalBatch): number {
  const { counts, total } = batch;
  return Math.max(0, total - counts.succeeded - counts.failed - counts.skipped - counts.unknown);
}

/** A batch that succeeded on every target: the only one that reads as "Done" alone. */
export function batchFullySucceeded(batch: AssistantProposalBatch): boolean {
  return batch.counts.succeeded === batch.total
    && batch.counts.failed === 0
    && batch.counts.skipped === 0
    && batch.counts.unknown === 0;
}

function batchProgressText(batch: AssistantProposalBatch, t: Translate): string {
  const remaining = batchRemainingCount(batch);
  return [batchCountsText(batch, t), remaining > 0 ? t("assistant.batch.remaining", { count: remaining }) : ""]
    .filter(Boolean).join(" · ");
}

function batchSettledResult(proposal: AssistantPublicProposal, batch: AssistantProposalBatch, t: Translate) {
  const complete = batchFullySucceeded(batch);
  const unknown = batch.items.some((item) => item.status === "unknown");
  const error = proposal.errorCode === null ? null : assistantProposalErrorKey(proposal.errorCode);
  return {
    done: proposal.status === "executed" && complete,
    counts: complete ? "" : batchCountsText(batch, t),
    unknown,
    error: unknown && error === "assistant.proposalUnknownOutcome" ? null : error,
  };
}

const batchStatusMessages = {
  executing: "assistant.proposalExecuting",
  undoing: "assistant.proposalExecuting",
  rejected: "assistant.proposalRejected",
  expired: "assistant.proposalExpired",
  undone: "assistant.proposalUndone",
} as const satisfies Partial<Record<AssistantPublicProposal["status"], ServerMessageKey>>;

/** Compact read-only outcome for a batch in the stepper. */
export function AssistantBatchStepOutcome({ proposal, status, t }: {
  proposal: AssistantPublicProposal;
  status: AssistantPublicProposal["status"];
  t: Translate;
}) {
  const batch = proposal.batch;
  if (batch === undefined || status === "proposed") return null;
  if (status === "rejected" && proposal.supersededBy !== undefined) {
    return <p className="text-xs text-muted-foreground" role="status">{t("assistant.batch.updated")}</p>;
  }
  if (status === "executed" || status === "failed") {
    const { done, counts, unknown, error } = batchSettledResult(proposal, batch, t);
    return (
      <div className="text-xs text-muted-foreground" role="status">
        {done ? <p>{t("assistant.proposalExecuted")}</p> : null}
        {counts !== "" ? <p data-testid="assistant-batch-result">{counts}</p> : null}
        {unknown ? <p>{t("assistant.proposalUnknownOutcome")}</p> : null}
        {error !== null ? <p>{t(error)}</p> : null}
      </div>
    );
  }
  const progress = status === "executing" || status === "undoing" ? batchProgressText(batch, t) : "";
  return (
    <div className="text-xs text-muted-foreground" role="status">
      <p>{t(batchStatusMessages[status])}</p>
      {progress !== "" ? <p data-testid="assistant-batch-progress">{progress}</p> : null}
    </div>
  );
}

/**
 * The mode a review opens in from a given state, or null when there is no
 * revisable baseline: the proposed parent starts with all items; an executed
 * partial, or a failed batch with persisted per-item proof, only with the
 * proven failed/skipped items (a failed legacy or uncertain-only batch has
 * no proof and cannot be revised).
 */
export function batchReviewMode(status: AssistantPublicProposal["status"], batch: AssistantProposalBatch): AssistantBatchReviewMode | null {
  if (status === "proposed") return "selection";
  if ((status === "executed" || status === "failed") && (batch.counts.failed > 0 || batch.counts.skipped > 0)) return "pending";
  return null;
}

/** A superseded batch parent: the short note; the current plan is the child card. */
export function AssistantSupersededNote({ t }: { t: Translate }) {
  return (
    <p className="text-xs text-muted-foreground" data-superseded="true" data-testid="assistant-batch-proposal" role="status">
      {t("assistant.batch.updated")}
    </p>
  );
}

export interface AssistantBatchProposalCardProps {
  /** A note for the last action that did not settle the proposal (network, 404, ...). */
  errorKey: AssistantProposalErrorKey | null;
  onAction: (kind: AssistantProposalActionKind) => void;
  /** The revision: the removed keys only (the revise route's body). */
  onRevise: (removedItemKeys: string[]) => void;
  /** An action of this card (confirm, reject, undo or revise) is in flight: the buttons are disabled. */
  pending: boolean;
  /** The most recent state of the proposal the client received. */
  proposal: AssistantPublicProposal;
  t: Translate;
}

/**
 * The card of a proposal that carries the batch DTO: title, counts, risk and
 * per-item atomicity stay legible in every state; ids never reach the markup
 * (only labels and counts). The review dialog and the detail list use the
 * kit's ScrollArea — bounded, no virtualization.
 */
export function AssistantBatchProposalCard({ errorKey, onAction, onRevise, pending, proposal, t }: AssistantBatchProposalCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const batch = proposal.batch;
  const now = useMinuteClock(proposalDeadline(proposal));
  if (batch === undefined) return null; // the dispatch only sends batch proposals
  const expiresInMinutes = minutesLeft(parseTimestamp(proposal.expiresAt), now);
  const undoMinutes = minutesLeft(parseTimestamp(proposal.undoExpiresAt), now);
  // A proposal whose expiry passed while the card was open reads as expired,
  // the same lazy status the server applies.
  const status = proposal.status === "proposed" && expiresInMinutes === 0 ? "expired" : proposal.status;
  if (status === "rejected" && proposal.supersededBy !== undefined) {
    return <AssistantSupersededNote t={t} />;
  }
  const showRisk = status === "proposed" || status === "executing" || status === "executed" || status === "failed";
  const failures = batch.items.filter((item) => item.status === "failed" || item.status === "skipped");
  const preview = batch.items.slice(0, BATCH_PREVIEW_LIMIT);
  const previewMore = batch.total - preview.length;
  // A revised partial parent keeps its result and undo, but its child now
  // owns the review. Unmount the dialog even if reviewOpen is still true.
  const review = proposal.supersededBy === undefined ? batchReviewMode(status, batch) : null;

  let state: ReactNode;
  switch (status) {
    case "proposed":
      state = (
        <>
          <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground wrap-anywhere" data-testid="assistant-batch-preview">
            {preview.map((item) => <li key={item.itemKey}>{batchItemLine(item, t)}</li>)}
            {previewMore > 0 ? (
              <li className="text-muted-foreground">{t("assistant.batch.more", { count: previewMore })}</li>
            ) : null}
          </ul>
          <ConfirmationActions>
            <ConfirmationAction
              disabled={pending}
              size="sm"
              type="button"
              variant={proposal.risk === "irreversible" ? "destructive" : "default"}
              onClick={() => onAction("confirm")}
            >
              {t("assistant.proposalConfirm")}
            </ConfirmationAction>
            <ConfirmationAction disabled={pending} size="sm" type="button" variant="outline" onClick={() => onAction("reject")}>
              {t("assistant.proposalReject")}
            </ConfirmationAction>
            <ConfirmationAction
              data-testid="assistant-batch-review-trigger"
              disabled={pending}
              size="sm"
              type="button"
              variant="outline"
              onClick={() => setReviewOpen(true)}
            >
              {t("assistant.batch.reviewSelection")}
            </ConfirmationAction>
            <span className="text-xs text-muted-foreground">
              {t("assistant.proposalExpiresIn", { minutes: expiresInMinutes })}
            </span>
          </ConfirmationActions>
        </>
      );
      break;
    case "executing":
    case "undoing": {
      const progress = batchProgressText(batch, t);
      state = (
        <div className="flex flex-col items-start gap-2">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <IconLoader aria-hidden="true" className="size-3 animate-spin" />
            {t(batchStatusMessages.executing)}
          </p>
          {progress !== "" ? (
            <p aria-live="polite" className="text-xs text-muted-foreground" data-testid="assistant-batch-progress">{progress}</p>
          ) : null}
        </div>
      );
      break;
    }
    case "executed":
    case "failed": {
      const { done, counts, unknown, error } = batchSettledResult(proposal, batch, t);
      state = (
        <div className="flex flex-col items-start gap-2">
          <ConfirmationActions>
            {done ? (
              <span className="text-xs font-medium text-foreground">{t("assistant.proposalExecuted")}</span>
            ) : null}
            {status === "executed" && undoMinutes > 0 ? (
              <>
                <ConfirmationAction disabled={pending} size="sm" type="button" variant="outline" onClick={() => onAction("undo")}>
                  {t("assistant.proposalUndo")}
                </ConfirmationAction>
                <span className="text-xs text-muted-foreground">
                  {t("assistant.proposalUndoIn", { minutes: undoMinutes })}
                </span>
              </>
            ) : null}
            {review !== null ? (
              <ConfirmationAction
                data-testid="assistant-batch-review-trigger"
                disabled={pending}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => setReviewOpen(true)}
              >
                {t("assistant.batch.reviewPending")}
              </ConfirmationAction>
            ) : null}
          </ConfirmationActions>
          {counts !== "" ? (
            <p aria-live="polite" className="text-xs text-muted-foreground" data-testid="assistant-batch-result">
              {counts}
            </p>
          ) : null}
          {failures.length > 0 ? (
            <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground wrap-anywhere" data-testid="assistant-batch-failures">
              {failures.slice(0, BATCH_PREVIEW_LIMIT).map((item) => (
                <li key={item.itemKey}>{batchItemLine(item, t)}</li>
              ))}
              {failures.length > BATCH_PREVIEW_LIMIT ? (
                <li>
                  <Button data-testid="assistant-batch-details-toggle" size="sm" type="button" variant="ghost" onClick={() => setDetailsOpen(true)}>
                    {t("assistant.batch.showDetails")}
                  </Button>
                </li>
              ) : null}
            </ul>
          ) : null}
          {detailsOpen && failures.length > BATCH_PREVIEW_LIMIT ? (
            <ScrollArea className="max-h-40">
              <ul className="flex min-w-0 flex-col gap-0.5 pr-2 text-xs text-muted-foreground" data-testid="assistant-batch-details">
                {failures.map((item) => <li key={item.itemKey} className="wrap-anywhere">{batchItemLine(item, t)}</li>)}
              </ul>
            </ScrollArea>
          ) : null}
          {unknown ? (
            <p className="text-xs text-muted-foreground">{t("assistant.proposalUnknownOutcome")}</p>
          ) : null}
          {error !== null ? <p className="text-xs text-muted-foreground">{t(error)}</p> : null}
        </div>
      );
      break;
    }
    case "rejected":
      state = <p className="text-xs text-muted-foreground">{t(batchStatusMessages.rejected)}</p>;
      break;
    case "expired":
      state = <p className="text-xs text-muted-foreground">{t(batchStatusMessages.expired)}</p>;
      break;
    case "undone":
      state = <p className="text-xs text-muted-foreground">{t(batchStatusMessages.undone)}</p>;
      break;
  }

  return (
    <Confirmation
      aria-busy={pending}
      className="p-3"
      data-testid="assistant-batch-proposal"
      role="group"
      state={status === "proposed" ? "requested" : status === "rejected" || status === "expired" ? "rejected" : "accepted"}
    >
      <ConfirmationTitle className="wrap-anywhere">
        {t(`assistant.proposal.${proposal.display.action}`, proposal.display.params)}
      </ConfirmationTitle>
      {showRisk ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {t("assistant.batch.totalItems", { count: batch.total })} · {t("assistant.batch.atomicity")}
          </span>
          {proposal.risk === "irreversible" ? (
            <Badge variant="warning">{t("assistant.proposalIrreversible")}</Badge>
          ) : null}
          {proposal.risk === "external" ? (
            <Badge variant="outline">{t("assistant.proposalExternal")}</Badge>
          ) : null}
        </div>
      ) : null}
      {state}
      {errorKey !== null ? (
        <p className="text-xs text-destructive" role="alert">{t(errorKey)}</p>
      ) : null}
      {review !== null ? (
        <AssistantBatchReview
          batch={batch}
          busy={pending}
          errorKey={errorKey}
          mode={review}
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          onUpdate={onRevise}
          t={t}
        />
      ) : null}
    </Confirmation>
  );
}
