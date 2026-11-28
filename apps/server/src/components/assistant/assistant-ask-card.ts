// PIN-116: the pending steps of the last assistant answer and the answer
// text the stepper sends. Pure, React-free rules so the order, shortcuts and
// exact answer format can be proved without a browser; AssistantAskCard and
// AssistantPanel only render/route them.
import type { Translate } from "@/lib/i18n";
import {
  assistantMessageAsk,
  assistantMessageProposals,
  type AssistantAskOption,
  type AssistantAskQuestion,
  type AssistantPublicProposal,
  type AssistantUIMessage,
} from "./assistant-client";
import type { AssistantProposalCardStates } from "./assistant-conversation";

export type AssistantCardStep =
  | { kind: "proposal"; key: string; proposal: AssistantPublicProposal }
  | { kind: "question"; key: string; question: AssistantAskQuestion };

export interface AssistantQuestionAnswer {
  /** Labels, in the order the person picked them. */
  selected: readonly string[];
  freeText: string;
  skipped: boolean;
}

export function emptyAssistantQuestionAnswer(): AssistantQuestionAnswer {
  return { freeText: "", selected: [], skipped: false };
}

/** The single control that occupies the ask-card footer's action slot. */
export function assistantAskFooterControl(freeText: string, voiceActive: boolean): "voice" | "submit" | "pill" {
  if (voiceActive) return "voice";
  if (freeText.trim() !== "") return "submit";
  return "pill";
}

export function assistantQuestionStepKey(index: number): string {
  return `question:${index}`;
}

export function assistantProposalStepKey(proposal: AssistantPublicProposal): string {
  return `proposal:${proposal.id}`;
}

/** A proposed card whose expiry passed is still a step, but only advances. */
export function assistantProposalExpired(proposal: AssistantPublicProposal): boolean {
  const deadline = Date.parse(proposal.expiresAt);
  return !Number.isFinite(deadline) || deadline <= Date.now();
}

export function assistantStepProposalOutstanding({ status }: AssistantPublicProposal): boolean {
  return status === "proposed" || status === "executing" || status === "undoing";
}

/**
 * Pending proposals of the last assistant answer first (state from polling
 * or from the last action wins over the streamed part), then its questions.
 * Superseded, decided and stopped proposals are no longer steps.
 */
export function assistantCardSteps(
  message: AssistantUIMessage,
  proposalStates: Readonly<AssistantProposalCardStates>,
  openedSteps?: AssistantCardStep[],
): AssistantCardStep[] {
  if (openedSteps !== undefined) return openedSteps;
  const steps: AssistantCardStep[] = [];
  for (const part of assistantMessageProposals(message)) {
    const proposal = proposalStates[part.id]?.proposal ?? part;
    if (!assistantStepProposalOutstanding(proposal) || proposal.supersededBy !== undefined) continue;
    steps.push({ kind: "proposal", key: assistantProposalStepKey(proposal), proposal });
  }
  const ask = assistantMessageAsk(message);
  const proposalCount = steps.length;
  ask?.questions.forEach((question, questionIndex) => {
    // Numbering follows the whole sequence, proposals included.
    const index = proposalCount + questionIndex;
    steps.push({ kind: "question", key: assistantQuestionStepKey(index), question });
  });
  return steps;
}

/** The message the card replaces: final, not stopped, and the last one. */
export function assistantCardMessage(
  messages: readonly AssistantUIMessage[],
  interruptedIds: ReadonlySet<string>,
  busy: boolean,
  sendLocked: boolean,
): AssistantUIMessage | null {
  const last = messages.at(-1);
  if (last === undefined || last.role !== "assistant" || busy || sendLocked) return null;
  if (interruptedIds.has(last.id) || last.metadata?.stopped === true || last.metadata?.errorCode !== undefined) return null;
  return last;
}

/** Recommended options go first; ties keep the tool's order. */
export function assistantOrderedOptions(question: AssistantAskQuestion): AssistantAskOption[] {
  return question.options
    .map((option, index) => ({ option, index }))
    .sort((a, b) => Number(b.option.recommended === true) - Number(a.option.recommended === true) || a.index - b.index)
    .map(({ option }) => option);
}

export type AssistantCardProposalChoice = "confirm" | "reject";

export type AssistantCardKeyIntent =
  | { type: "none" }
  | { type: "highlight"; delta: -1 | 1 }
  | { type: "choose"; index: number }
  | { type: "selectProposal"; choice: AssistantCardProposalChoice }
  | { type: "advance" }
  | { type: "send"; text: string }
  | { type: "act" };

export function assistantCardProposalChoice(
  current: AssistantCardProposalChoice | undefined,
  next: AssistantCardProposalChoice,
  failed: boolean,
): AssistantCardProposalChoice | undefined {
  return failed && current === next ? undefined : next;
}

export interface AssistantCardKeyInput {
  key: string;
  target: "card" | "control" | "option" | "text";
  step: AssistantCardStep;
  choice: AssistantCardProposalChoice | undefined;
  canAdvance: boolean;
  freeText: string;
  expired: boolean;
  optionCount: number;
}

/**
 * The card's keyboard rules, kept separate from React so number keys on a
 * proposal step are proved to select only (Enter/click runs the action).
 */
export function assistantCardKeyIntent(input: AssistantCardKeyInput): AssistantCardKeyIntent {
  const { choice, expired, freeText, key, optionCount, step, target } = input;
  const typing = target === "text";
  if (target === "control" || key === "Escape" || key.length === 0) return { type: "none" };
  if (key === "ArrowDown" || key === "ArrowUp") {
    if (typing || step.kind !== "question" || optionCount === 0) return { type: "none" };
    return { type: "highlight", delta: key === "ArrowDown" ? 1 : -1 };
  }
  if (key === "Enter") {
    if (typing) {
      if (expired) return { type: "none" };
      return step.kind === "question"
        ? (freeText.trim() === "" ? { type: "none" } : { type: "advance" })
        : (freeText.trim() === "" ? { type: "none" } : { type: "send", text: freeText.trim() });
    }
    if (step.kind === "question") return input.canAdvance ? { type: "advance" } : { type: "none" };
    return choice !== undefined && !expired ? { type: "act" } : { type: "none" };
  }
  if (typing || !/^[1-9]$/.test(key)) return { type: "none" };
  const index = Number(key) - 1;
  if (step.kind === "question") return index < optionCount ? { type: "choose", index } : { type: "none" };
  if (expired || index > 1) return { type: "none" };
  return { type: "selectProposal", choice: index === 0 ? "confirm" : "reject" };
}

export function assistantCardHasAnswer(step: AssistantCardStep, answer: AssistantQuestionAnswer | undefined): boolean {
  if (step.kind !== "question") return false;
  return answer !== undefined && (answer.selected.length > 0 || answer.freeText.trim() !== "");
}

/** Pick (single select) or toggle (multi select) the option at `index`. */
export function assistantCardChooseOption(
  step: AssistantCardStep,
  answer: AssistantQuestionAnswer | undefined,
  index: number,
): AssistantQuestionAnswer {
  const current = answer ?? emptyAssistantQuestionAnswer();
  const options = step.kind === "question" ? assistantOrderedOptions(step.question) : [];
  const label = options[index]?.label;
  if (step.kind !== "question" || label === undefined) return current;
  if (!step.question.multiSelect) return { freeText: "", selected: [label], skipped: false };
  const selected = current.selected.includes(label)
    ? current.selected.filter((item) => item !== label)
    : [...current.selected, label];
  return { freeText: current.freeText, selected, skipped: false };
}

/** The text of one answer block, including a skipped step. */
export function assistantQuestionAnswerText(
  step: AssistantCardStep,
  answer: AssistantQuestionAnswer | undefined,
  t: Translate,
): string {
  if (step.kind !== "question") return "";
  const freeText = answer?.freeText.trim() ?? "";
  const selected = answer?.selected ?? [];
  if (answer?.skipped === true || (selected.length === 0 && freeText === "")) return t("assistant.askSkipped");
  if (step.question.multiSelect) return [...selected, ...(freeText === "" ? [] : [freeText])].join(", ");
  // A single-select option is picked on click/number key, so typed text is
  // the answer when the person writes instead of picking.
  return freeText === "" ? selected.join(", ") : freeText;
}

/**
 * One plain user message for the whole sequence. M is every step (proposal
 * steps included); only question steps contribute answer blocks. One step
 * needs no "Etapa" prefix — the question itself is the quote.
 */
export function assistantCardAnswerMessage(
  steps: readonly AssistantCardStep[],
  answers: Readonly<Record<string, AssistantQuestionAnswer>>,
  t: Translate,
): string {
  const total = steps.length;
  return steps.flatMap((step, index) => {
    if (step.kind !== "question") return [];
    const question = step.question.question;
    const answer = assistantQuestionAnswerText(step, answers[step.key], t);
    const header = total > 1 ? `${t("assistant.askStep", { m: total, n: index + 1 })} — ${question}` : question;
    return [`> ${header}\n${answer}`];
  }).join("\n\n");
}

/** Close a completed card, posting a turn only when the person supplied a message. */
export function finishAssistantCard(text: string, send: (text: string) => void, close: () => void) {
  if (text !== "") send(text);
  close();
}
