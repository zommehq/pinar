// The selection review of a batch proposal (contract amendment 1): the
// person removes items from the baseline and "Update the proposal" sends
// ONLY the removed item keys to the revise route — no confirmation, no
// effect. Baseline: a proposed parent starts with all items; an executed
// partial parent starts only with the proven failed/skipped items (succeeded
// never, unknown with a warning and no retry). The selection is keyed by the
// stable itemKey, never an index: the filter only hides rows and never
// unchecks what is hidden.
import { useMemo, useState } from "react";
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, ScrollArea } from "@pinar/ui";
import type { Translate } from "@/lib/i18n";
import { batchItemReasonText } from "./AssistantBatchProposalCard";
import {
  type AssistantProposalBatch,
  type AssistantProposalErrorKey,
} from "./assistant-client";

/** The review mode: the proposed parent's selection, or the executed parent's proven leftovers. */
export type AssistantBatchReviewMode = "pending" | "selection";

/**
 * The baseline a review starts from: every item of a proposed parent; only
 * the proven failed/skipped items of an executed partial one (succeeded never
 * return to the selection, and unknowns are not retry targets).
 */
export function batchReviewBaseline(batch: AssistantProposalBatch, mode: AssistantBatchReviewMode) {
  if (mode === "selection") return batch.items;
  return batch.items.filter((item) => item.status === "failed" || item.status === "skipped");
}

/** The unknown items an executed partial review warns about (never selectable). */
export function batchReviewUnknowns(batch: AssistantProposalBatch, mode: AssistantBatchReviewMode) {
  if (mode !== "pending") return [];
  return batch.items.filter((item) => item.status === "unknown");
}

/**
 * The rows visible under a filter (of the baseline): matching is a
 * case-insensitive substring on the label. The selection never depends on
 * the visibility — hiding a row neither unchecks nor rechecks it.
 */
export function batchReviewVisible(batch: AssistantProposalBatch, mode: AssistantBatchReviewMode, filter: string) {
  const baseline = batchReviewBaseline(batch, mode);
  const needle = filter.trim().toLowerCase();
  return needle === "" ? baseline : baseline.filter((item) => item.label.toLowerCase().includes(needle));
}

/**
 * The removal list sent on update: the removed keys in baseline order
 * (deterministic, independent of the Set's insertion order; a removed key
 * outside the baseline is not sent).
 */
export function batchReviewRemoved(batch: AssistantProposalBatch, mode: AssistantBatchReviewMode, removed: ReadonlySet<string>) {
  return batchReviewBaseline(batch, mode)
    .filter((item) => removed.has(item.itemKey))
    .map((item) => item.itemKey);
}

export interface AssistantBatchReviewContentProps {
  /** The update request is in flight (the card's pending): the buttons wait. */
  busy: boolean;
  /** The batch DTO (the baseline and the unknowns derive from it and the mode). */
  batch: AssistantProposalBatch;
  /** The last update failure (the card's errorKey), shown inside the dialog. */
  errorKey: AssistantProposalErrorKey | null;
  mode: AssistantBatchReviewMode;
  /** Keys already unchecked before the dialog opened (tests restore a mid-edit selection). */
  defaultRemoved?: readonly string[];
  onCancel: () => void;
  /** The update: the removed keys only, in the order they were removed from the baseline. */
  onUpdate: (removedItemKeys: string[]) => void;
  t: Translate;
}

/**
 * The review body (plain, portal-free: the dialog wrapper renders it, the
 * headless tests render it directly). The selection state survives the
 * filter: rows hide, keys stay selected.
 */
export function AssistantBatchReviewContent({ batch, busy, defaultRemoved, errorKey, mode, onCancel, onUpdate, t }: AssistantBatchReviewContentProps) {
  const baseline = useMemo(() => batchReviewBaseline(batch, mode), [batch, mode]);
  const unknowns = useMemo(() => batchReviewUnknowns(batch, mode), [batch, mode]);
  const [filter, setFilter] = useState("");
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set(defaultRemoved ?? []));
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle === "" ? baseline : baseline.filter((item) => item.label.toLowerCase().includes(needle));
  }, [baseline, filter]);
  const kept = baseline.length - removed.size;
  const toggle = (itemKey: string, checked: boolean) => {
    setRemoved((current) => {
      const next = new Set(current);
      if (checked) next.delete(itemKey);
      else next.add(itemKey);
      return next;
    });
  };
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Input
        aria-label={t("assistant.batch.reviewFilterPlaceholder")}
        placeholder={t("assistant.batch.reviewFilterPlaceholder")}
        value={filter}
        onChange={(event) => setFilter(event.currentTarget.value)}
      />
      <p className="text-xs text-muted-foreground">
        {t("assistant.batch.reviewRemaining", { kept, total: baseline.length })}
      </p>
      {kept === 0 ? (
        <p className="text-xs text-destructive">{t("assistant.batch.reviewKeepAtLeastOne")}</p>
      ) : null}
      <ScrollArea className="max-h-80">
        <ul className="flex min-w-0 flex-col gap-1 pr-2" data-testid="assistant-batch-review-items">
          {visible.map((item) => (
            <li key={item.itemKey}>
              <label className="flex cursor-pointer items-start gap-2 rounded-md text-sm hover:bg-accent/40">
                <Checkbox
                  className="mt-0.5"
                  checked={!removed.has(item.itemKey)}
                  onCheckedChange={(checked) => toggle(item.itemKey, checked === true)}
                />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {item.label}
                  {item.reason !== undefined ? (
                    <span className="text-muted-foreground"> — {batchItemReasonText(item.reason, t)}</span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
          {visible.length === 0 ? (
            <li className="text-xs text-muted-foreground">{t("assistant.batch.reviewNoMatch")}</li>
          ) : null}
        </ul>
      </ScrollArea>
      {unknowns.length > 0 ? (
        <p className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {unknowns.map((item) => (
            <span key={item.itemKey} className="[overflow-wrap:anywhere]">
              {item.label} — {t("assistant.proposalUnknownOutcome")}
            </span>
          ))}
        </p>
      ) : null}
      {errorKey !== null ? (
        <p className="text-xs text-destructive" role="alert">{t(errorKey)}</p>
      ) : null}
      <DialogFooter>
        <Button size="sm" type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button
          data-testid="assistant-batch-update"
          disabled={busy || kept === 0}
          size="sm"
          type="button"
          onClick={() => onUpdate(batchReviewRemoved(batch, mode, removed))}
        >
          {t("assistant.batch.reviewUpdate")}
        </Button>
      </DialogFooter>
    </div>
  );
}

export interface AssistantBatchReviewProps extends Omit<AssistantBatchReviewContentProps, "onCancel"> {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * The review dialog (the kit's Dialog on both breakpoints: centered, bounded
 * width, the list scrolling inside; focus lands on the filter — never on the
 * container). Opening, filtering and closing send nothing; only Update posts
 * the removed keys.
 */
export function AssistantBatchReview({ onOpenChange, open, ...content }: AssistantBatchReviewProps) {
  const title = content.mode === "pending" ? content.t("assistant.batch.reviewPending") : content.t("assistant.batch.reviewSelection");
  const description = content.mode === "pending"
    ? content.t("assistant.batch.reviewPendingDescription")
    : content.t("assistant.batch.reviewSelectionDescription");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="assistant-batch-review">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <AssistantBatchReviewContent
          batch={content.batch}
          busy={content.busy}
          errorKey={content.errorKey}
          mode={content.mode}
          t={content.t}
          onUpdate={content.onUpdate}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
