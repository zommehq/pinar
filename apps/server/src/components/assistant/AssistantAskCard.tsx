// PIN-116: one card in place of the composer for the pending steps of the
// last answer (proposals first, then the questions). It owns only the
// in-progress answers; writes still go through the existing proposal action
// POST, and the answers are one plain user message built by
// assistantCardAnswerMessage.
import { useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  Button,
  Checkbox,
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from "@pinar/ui";
import { useServerI18n, type Translate } from "@/lib/i18n";
import IconArrowRight from "~icons/lucide/arrow-right";
import IconChevronLeft from "~icons/lucide/chevron-left";
import IconChevronRight from "~icons/lucide/chevron-right";
import IconLoader from "~icons/lucide/loader-circle";
import IconX from "~icons/lucide/x";
import { useVoiceRecorder } from "../voice/useVoiceRecorder";
import { cancelVoiceOnEscape, VoiceMicrophone, VoiceSessionBar } from "../voice/VoiceSessionBar";
import { VoiceEscapeGuardContext } from "../voice/voice-escape-guard";
import type { VoiceRecorder } from "../voice/voice-recorder";
import { autosize } from "./AssistantComposer";
import { AssistantBatchStepOutcome, BATCH_PREVIEW_LIMIT, batchItemLine } from "./AssistantBatchProposalCard";
import { assistantProposalErrorKey, type AssistantProposalActionKind, type AssistantPublicProposal } from "./assistant-client";
import type { AssistantProposalCardState } from "./AssistantMessages";
import {
  assistantAskFooterControl,
  assistantCardAnswerMessage,
  assistantCardChooseOption,
  assistantCardHasAnswer,
  assistantCardKeyIntent,
  assistantCardProposalChoice,
  assistantOrderedOptions,
  assistantProposalExpired,
  emptyAssistantQuestionAnswer,
  finishAssistantCard,
  type AssistantCardStep,
  type AssistantQuestionAnswer,
} from "./assistant-ask-card";

const proposalStatusLabels = {
  executing: "assistant.proposalExecuting",
  executed: "assistant.proposalExecuted",
  expired: "assistant.proposalExpired",
  rejected: "assistant.proposalRejected",
  undone: "assistant.proposalUndone",
  undoing: "assistant.proposalExecuting",
} as const;

function stepProposalStatus(proposal: AssistantPublicProposal): AssistantPublicProposal["status"] {
  return proposal.status === "proposed" && assistantProposalExpired(proposal) ? "expired" : proposal.status;
}

type ProposalChoice = Extract<AssistantProposalActionKind, "confirm" | "reject">;

export interface AssistantAskCardProps {
  /** The last answer's steps, computed by the panel from the current messages. */
  steps: readonly AssistantCardStep[];
  /** Live per-proposal state: a polling update or a retry error changes this step. */
  proposalStates: Readonly<Record<string, AssistantProposalCardState>>;
  revisions?: ReadonlyMap<string, AssistantPublicProposal>;
  onClose: () => void;
  /** Resolves true only when the POST settled without an error. */
  onProposalAction: (kind: ProposalChoice, proposal: AssistantPublicProposal) => Promise<boolean>;
  onSend: (text: string) => void;
  t: Translate;
  voiceRecorder?: VoiceRecorder;
}

/**
 * The step card. Keyboard handlers live on this element (never on the
 * document or the panel): once it unmounts, no shortcut survives it.
 */
export function AssistantAskCard({
  steps,
  proposalStates,
  revisions,
  onClose,
  onProposalAction,
  onSend,
  t,
  voiceRecorder,
}: AssistantAskCardProps) {
  const [active, setActive] = useState(0);
  const [answers, setAnswers] = useState<Record<string, AssistantQuestionAnswer>>({});
  const [choices, setChoices] = useState<Record<string, ProposalChoice>>({});
  const [highlight, setHighlight] = useState(0);
  const [acting, setActing] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState<string | null>(null);
  const actingRef = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const insertedCursor = useRef<number | null>(null);
  const restoreFocus = useRef(false);

  const step = steps[Math.min(active, steps.length - 1)];
  const stepKey = step?.key ?? "";
  const { language } = useServerI18n();
  const freeText = answers[stepKey]?.freeText ?? "";
  const freeRef = useRef(freeText);
  freeRef.current = freeText;
  const ownVoice = useVoiceRecorder({
    acceptanceLabel: t("voice.acceptanceCriteria"),
    language,
    onFinished: () => { restoreFocus.current = true; },
    onTranscript: (text) => {
      const field = inputRef.current;
      const start = field?.selectionStart ?? freeRef.current.length;
      const end = field?.selectionEnd ?? freeRef.current.length;
      const next = `${freeRef.current.slice(0, start)}${text}${freeRef.current.slice(end)}`;
      insertedCursor.current = start + text.length;
      setFreeText(next);
    },
  }, stepKey);
  const voice = voiceRecorder ?? ownVoice;
  const voiceActive = voice.phase !== "idle";

  // Base UI may request an Escape close at the document before the card's
  // React handler runs. Use the sheet's existing veto while focus is here.
  const escapeGuard = useContext(VoiceEscapeGuardContext);
  useEffect(() => {
    if (!focusWithin || voiceActive) return;
    return escapeGuard?.register(() => {});
  }, [escapeGuard, focusWithin, voiceActive]);

  useEffect(() => {
    if (stepKey !== "") optionRefs.current[0]?.focus();
  }, [stepKey]);

  useEffect(() => {
    if (!restoreFocus.current || voice.phase !== "idle") return;
    restoreFocus.current = false;
    inputRef.current?.focus();
    if (insertedCursor.current !== null) {
      inputRef.current?.setSelectionRange(insertedCursor.current, insertedCursor.current);
      insertedCursor.current = null;
    }
  }, [voice.phase]);

  // The free-text row grows with a multi-line draft (Shift+Enter, dictation)
  // up to the composer's limit, then scrolls; it shrinks back when cleared.
  useEffect(() => {
    if (inputRef.current) autosize(inputRef.current);
  }, [freeText]);

  if (step === undefined) return null;
  const total = steps.length;
  const index = Math.min(active, total - 1);
  const isQuestion = step.kind === "question";
  const state = step.kind === "proposal" ? proposalStates[step.proposal.id] : undefined;
  const proposal = step.kind === "proposal" ? state?.proposal ?? step.proposal : null;
  const errorKey = state?.errorKey ?? null;
  const pending = state?.pending ?? false;
  const status = proposal === null ? undefined : stepProposalStatus(proposal);
  const readOnly = proposal !== null && (status !== "proposed" || proposal.supersededBy !== undefined);
  const busy = pending || acting;
  const childId = proposal?.supersededBy;
  const child = proposal === null ? undefined : revisions?.get(proposal.id);
  const statusLabel = status === "failed" ? assistantProposalErrorKey(proposal?.errorCode ?? "proposal_failed")
    : status !== undefined && status !== "proposed" ? proposalStatusLabels[status] : null;
  const ordered = isQuestion ? assistantOrderedOptions(step.question) : [];
  const choice = choices[step.key];
  const answer = answers[stepKey];
  const hasAnswer = isQuestion ? assistantCardHasAnswer(step, answer) : choice !== undefined;
  const canAdvance = isQuestion ? hasAnswer || freeText.trim() !== "" : choice !== undefined && !readOnly;
  const footerControl = assistantAskFooterControl(freeText, voiceActive);
  const pillLabel = !canAdvance
    ? (readOnly ? "assistant.askNextStep" : "assistant.askSkip")
    : isQuestion
      ? (index === total - 1 ? "assistant.send" : "assistant.askNextStep")
      : (choice === "reject" ? "assistant.proposalReject" : "assistant.proposalConfirm");

  function setFreeText(value: string) {
    setAnswers((current) => ({
      ...current,
      [stepKey]: {
        ...(current[stepKey] ?? emptyAssistantQuestionAnswer()),
        ...(step?.kind === "question" && !step.question.multiSelect && value !== "" ? { selected: [] } : {}),
        freeText: value,
        skipped: false,
      },
    }));
  }

  function advance(nextAnswers: Record<string, AssistantQuestionAnswer> = answers) {
    if (index < total - 1) {
      setActive(index + 1);
      setHighlight(0);
      return;
    }
    finishAssistantCard(assistantCardAnswerMessage(steps, nextAnswers, t), onSend, onClose);
  }

  // The arrow of the composer-style footer submits exactly what Enter
  // submits: the current step's answer, or a plain text turn on a proposal.
  function submitFreeText(value: string) {
    const text = value.trim();
    if (text === "" || readOnly || busy) return;
    if (step.kind === "proposal") {
      finishAssistantCard(text, onSend, onClose);
      return;
    }
    const next = {
      ...answers,
      [step.key]: { ...(answer ?? emptyAssistantQuestionAnswer()), freeText: value, skipped: false },
    };
    setAnswers(next);
    advance(next);
  }

  function chooseOption(optionIndex: number) {
    if (step.kind !== "question" || optionIndex < 0 || optionIndex >= ordered.length) return;
    const next = assistantCardChooseOption(step, answers[step.key], optionIndex);
    const nextAnswers = { ...answers, [step.key]: next };
    setAnswers(nextAnswers);
    setHighlight(optionIndex);
    // Single select answers the step at once; multi select waits for Enter.
    if (!step.question.multiSelect) advance(nextAnswers);
  }

  async function runChoice() {
    if (proposal === null || choice === undefined || readOnly || actingRef.current || pending) return;
    actingRef.current = true;
    setActing(true);
    try {
      const ok = await onProposalAction(choice, proposal);
      if (ok) advance();
    } finally {
      actingRef.current = false;
      setActing(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      return;
    }
    if (event.defaultPrevented || event.nativeEvent.isComposing || busy || actingRef.current) return;
    // The textarea is the shared PromptInput field: it owns Enter,
    // Shift+Enter, composition, numbers and caret arrows. The card must not
    // consume a key that bubbled out of it.
    if (event.target === inputRef.current) return;
    const optionIndex = optionRefs.current.findIndex((option) => option !== null && option === event.target);
    const target = optionIndex !== -1 ? "option"
      : event.target === event.currentTarget ? "card" : "control";
    if (event.key === "Enter" && isQuestion && !step.question.multiSelect && (target === "card" || target === "option")) {
      event.preventDefault();
      chooseOption(optionIndex === -1 ? highlight : optionIndex);
      return;
    }
    const intent = assistantCardKeyIntent({
      canAdvance,
      choice,
      expired: readOnly,
      freeText,
      key: event.key,
      optionCount: ordered.length,
      step,
      target,
    });
    if (intent.type === "none") return;
    event.preventDefault();
    switch (intent.type) {
      case "highlight": {
        const next = (highlight + intent.delta + ordered.length) % ordered.length;
        setHighlight(next);
        optionRefs.current[next]?.focus();
        return;
      }
      case "choose":
        chooseOption(intent.index);
        return;
      case "selectProposal":
        toggleProposalChoice(intent.choice);
        return;
      case "advance": {
        const next = { ...answers, [step.key]: { ...(answer ?? emptyAssistantQuestionAnswer()), freeText } };
        setAnswers(next);
        advance(next);
        return;
      }
      case "send":
        // A typed change to a proposal is an ordinary question; the
        // proposal stays pending and the card closes with this message.
        finishAssistantCard(intent.text, onSend, onClose);
        return;
      case "act":
        void runChoice();
        return;
    }
  }

  function toggleProposalChoice(next: ProposalChoice) {
    setChoices((current) => {
      const updated = { ...current };
      const choice = assistantCardProposalChoice(current[stepKey], next, errorKey !== null);
      if (choice === undefined) delete updated[stepKey];
      else updated[stepKey] = choice;
      return updated;
    });
  }

  function handlePill() {
    if (busy || actingRef.current) return;
    if (isQuestion) {
      if (!canAdvance) {
        const next = {
          ...answers,
          [step.key]: { ...(answer ?? emptyAssistantQuestionAnswer()), skipped: true },
        };
        setAnswers(next);
        advance(next);
        return;
      }
      advance();
      return;
    }
    if (!canAdvance) {
      advance(); // Pular leaves the proposal pending.
      return;
    }
    void runChoice();
  }

  const header = isQuestion
    ? total > 1
      ? `${t("assistant.askStep", { m: total, n: index + 1 })} — ${step.question.question}`
      : step.question.question
    : total > 1
      ? `${t("assistant.askStep", { m: total, n: index + 1 })} — ${t(`assistant.proposal.${step.proposal.display.action}`, step.proposal.display.params)}`
      : t(`assistant.proposal.${step.proposal.display.action}`, step.proposal.display.params);
  const hint = isQuestion ? t(step.question.multiSelect ? "assistant.askMultiHint" : "assistant.askChoose") : null;
  const irreversible = proposal?.risk === "irreversible" && choice === "confirm" && canAdvance;
  const mutedAction = !canAdvance || (isQuestion && index < total - 1);
  const batch = proposal?.batch;
  const preview = detailsOpen === step.key && batch !== undefined;

  return (
    <div
      aria-label={t("assistant.askTitle")}
      className="mx-2 mb-2 flex max-h-3/5 min-h-0 shrink-0 flex-col gap-2 rounded-xl border bg-card p-2 text-card-foreground"
      data-testid="assistant-ask-card"
      onFocus={() => setFocusWithin(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusWithin(false);
      }}
      onKeyDown={handleKeyDown}
      onKeyDownCapture={(event) => cancelVoiceOnEscape(event, voice)}
    >
      <div className="flex min-w-0 shrink-0 items-start gap-2">
        <p className="line-clamp-3 min-w-0 flex-1 text-sm font-medium wrap-anywhere" data-testid="assistant-ask-header">
          {header}
          {hint !== null ? <> <span className="font-normal text-muted-foreground">{hint}</span></> : null}
        </p>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            aria-label={t("assistant.askPrevious")}
            disabled={busy || index === 0}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={() => { setHighlight(0); setActive(index - 1); }}
          >
            <IconChevronLeft aria-hidden="true" className="size-4" />
          </Button>
          <span className="text-xs text-muted-foreground" data-testid="assistant-ask-pager">
            {t("assistant.askPager", { m: total, n: index + 1 })}
          </span>
          <Button
            aria-label={t("assistant.askNext")}
            disabled={busy || index === total - 1}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={() => { setHighlight(0); setActive(index + 1); }}
          >
            <IconChevronRight aria-hidden="true" className="size-4" />
          </Button>
          <Button
            aria-label={t("assistant.askClose")}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={onClose}
          >
            <IconX aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 min-w-0 scrollbar-thin scrollbar-gutter-auto! scrollbar-thumb-muted-foreground scrollbar-track-transparent overflow-y-auto overscroll-contain" data-kind={step.kind} data-step={index + 1} data-total={total} data-testid="assistant-ask-step">
        {batch !== undefined && proposal !== null ? (
          <>
            <Button
              aria-expanded={preview}
              className="self-start"
              data-testid="assistant-ask-batch-toggle"
              size="sm"
              type="button"
              variant="ghost"
              onClick={() => setDetailsOpen(preview ? null : step.key)}
            >
              {t("assistant.askBatchPreview", { n: batch.total })}
            </Button>
            {preview ? (
              <ul className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground" data-testid="assistant-batch-preview">
                {batch.items.slice(0, BATCH_PREVIEW_LIMIT).map((item) => (
                  <li className="wrap-anywhere" key={item.itemKey}>{batchItemLine(item, t)}</li>
                ))}
                {batch.total > BATCH_PREVIEW_LIMIT ? (
                  <li>{t("assistant.batch.more", { count: batch.total - BATCH_PREVIEW_LIMIT })}</li>
                ) : null}
              </ul>
            ) : null}
          </>
        ) : null}

        {isQuestion ? (
          <div aria-label={step.question.question} role={step.question.multiSelect ? "group" : "radiogroup"}>
            {ordered.map((option, optionIndex) => {
              const selected = answer?.selected.includes(option.label) ?? false;
              return (
                <Button
                  aria-checked={selected}
                  className={cn(
                    "h-auto w-full min-w-0 items-start justify-start gap-2 px-2 py-1.5 text-left font-normal whitespace-normal hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset",
                    (selected || highlight === optionIndex) && "bg-muted",
                  )}
                  data-ask-option={optionIndex + 1}
                  data-highlighted={highlight === optionIndex || undefined}
                  key={option.label}
                  ref={(element) => { optionRefs.current[optionIndex] = element; }}
                  role={step.question.multiSelect ? "checkbox" : "radio"}
                  type="button"
                  variant="ghost"
                  onClick={() => chooseOption(optionIndex)}
                  onFocus={() => setHighlight(optionIndex)}
                  onMouseEnter={() => setHighlight(optionIndex)}
                >
                  <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded border text-xs text-muted-foreground">
                    {optionIndex + 1}
                  </span>
                  {step.question.multiSelect ? <Checkbox aria-hidden="true" checked={selected} className="pointer-events-none after:hidden" tabIndex={-1} /> : null}
                  <span className="flex min-w-0 flex-col">
                    <span className="wrap-anywhere">{option.label}</span>
                    {option.description !== undefined ? (
                      <span className="text-xs text-muted-foreground wrap-anywhere">{option.description}</span>
                    ) : null}
                  </span>
                  {!step.question.multiSelect ? (
                    <IconArrowRight
                      aria-hidden="true"
                      className={cn("ml-auto size-4 self-center text-muted-foreground", highlight !== optionIndex && "invisible")}
                    />
                  ) : null}
                </Button>
              );
            })}
          </div>
        ) : (
          <div aria-label={header} role="radiogroup">
            <Button
              className={cn(
                "h-auto w-full min-w-0 items-start justify-start gap-2 px-2 py-1.5 text-left font-normal whitespace-normal hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset",
                choice === "confirm" && "bg-muted",
              )}
              data-ask-option={1}
              data-highlighted={choice === "confirm" || undefined}
              disabled={readOnly || busy}
              ref={(element) => { optionRefs.current[0] = element; }}
              role="radio"
              type="button"
              aria-checked={choice === "confirm"}
              variant="ghost"
              onClick={() => toggleProposalChoice("confirm")}
            >
              <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded border text-xs text-muted-foreground">1</span>
              <span className="flex min-w-0 flex-col">
                <span className={cn(step.proposal.risk === "irreversible" && "text-destructive")}>{t("assistant.proposalConfirm")}</span>
                {batch !== undefined ? <span className="text-xs text-muted-foreground">{t("assistant.batch.totalItems", { count: batch.total })}</span> : null}
                {step.proposal.risk === "irreversible" ? (
                  <span className="text-xs text-muted-foreground">{t("assistant.proposalIrreversible")}</span>
                ) : null}
              </span>
            </Button>
            <Button
              className={cn(
                "h-auto w-full min-w-0 items-start justify-start gap-2 px-2 py-1.5 text-left font-normal whitespace-normal hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset",
                choice === "reject" && "bg-muted",
              )}
              data-ask-option={2}
              data-highlighted={choice === "reject" || undefined}
              disabled={readOnly || busy}
              ref={(element) => { optionRefs.current[1] = element; }}
              role="radio"
              type="button"
              aria-checked={choice === "reject"}
              variant="ghost"
              onClick={() => toggleProposalChoice("reject")}
            >
              <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded border text-xs text-muted-foreground">2</span>
              <span>{t("assistant.proposalReject")}</span>
            </Button>
          </div>
        )}

        {proposal?.batch !== undefined && status !== undefined ? (
          <AssistantBatchStepOutcome proposal={proposal} status={status} t={t} />
        ) : statusLabel !== null && statusLabel !== errorKey ? (
          <p className="text-xs text-muted-foreground" role="status">{t(statusLabel)}</p>
        ) : null}
        {childId !== undefined ? (
          <div className="text-xs text-muted-foreground" data-testid="assistant-ask-revision">
            {status !== "rejected" ? <p>{t("assistant.batch.updated")}</p> : null}
            {child !== undefined ? (
              <>
                <p>{t(`assistant.proposal.${child.display.action}`, child.display.params)}</p>
                <AssistantBatchStepOutcome proposal={child} status={stepProposalStatus(child)} t={t} />
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-col gap-1">
        {errorKey !== null ? <p className="text-xs text-destructive" role="alert">{t(errorKey)}</p> : null}
        {busy ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <IconLoader aria-hidden="true" className="size-3 animate-spin" />
            {t("assistant.proposalExecuting")}
          </p>
        ) : null}

        <PromptInput className="shrink-0" data-testid="assistant-ask-footer" onSubmit={submitFreeText}>
          <PromptInputBody>
            <PromptInputTextarea
              aria-label={isQuestion ? t("assistant.askOtherPlaceholder") : t("assistant.askChangePlaceholder")}
              className="min-h-0 flex-none resize-none overflow-y-auto px-3 py-1.5 text-sm"
              data-testid="assistant-ask-text"
              disabled={readOnly || busy || voiceActive}
              placeholder={isQuestion ? t("assistant.askOtherPlaceholder") : t("assistant.askChangePlaceholder")}
              ref={inputRef}
              rows={1}
              value={freeText}
              onChange={(event) => setFreeText(event.target.value)}
            />
          </PromptInputBody>
          <PromptInputFooter className="px-1 py-0.5">
            {footerControl === "voice" ? (
              <VoiceSessionBar t={t} tooltips={false} voice={voice} />
            ) : (
              <>
                <PromptInputTools>
                  <VoiceMicrophone disabled={readOnly || busy} t={t} voice={voice} />
                </PromptInputTools>
                {errorKey !== null && canAdvance && !isQuestion && !busy ? (
                  <Button className="rounded-full" size="sm" type="button" variant="secondary" onClick={() => advance()}>
                    {t("assistant.askSkip")}
                  </Button>
                ) : null}
                {footerControl === "submit" ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <PromptInputSubmit
                          aria-label={t("assistant.send")}
                          data-testid="assistant-ask-send"
                          disabled={readOnly || busy}
                          status="ready"
                        />
                      }
                    />
                    <TooltipContent>{t("assistant.send")}</TooltipContent>
                  </Tooltip>
                ) : (
                  <Button
                    aria-busy={busy || undefined}
                    className={cn("max-w-1/2 rounded-full", irreversible && "bg-destructive text-background hover:bg-destructive/90 dark:bg-destructive dark:hover:bg-destructive/90")}
                    data-testid="assistant-ask-pill"
                    disabled={busy}
                    size="sm"
                    type="button"
                    variant={irreversible ? "destructive" : mutedAction ? "secondary" : "default"}
                    onClick={handlePill}
                  >
                    {acting || pending ? <IconLoader aria-hidden="true" className="size-4 animate-spin" /> : null}
                    <span className="truncate">{t(pillLabel)}</span>
                  </Button>
                )}
              </>
            )}
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  );
}
