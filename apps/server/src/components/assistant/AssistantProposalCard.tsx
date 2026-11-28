import { type ReactNode, useEffect, useState } from "react";
import { translations } from "@pinar/shared";
import { Badge, Confirmation, ConfirmationAction, ConfirmationActions, ConfirmationTitle } from "@pinar/ui";
import IconLoader from "~icons/lucide/loader-circle";
import type { MessageValues, ServerMessageKey, Translate } from "@/lib/i18n";
import { isSupportedLanguage } from "@/lib/language";
import {
  ASSISTANT_PREFERENCE_KEYS,
  ASSISTANT_RESOURCE_TYPES,
  assistantProposalErrorKey,
  type AssistantPreferenceKey,
  type AssistantProposalActionKind,
  type AssistantProposalDisplay,
  type AssistantProposalErrorKey,
  type AssistantPublicProposal,
  type AssistantResourceType,
} from "./assistant-client";

const MINUTE_MS = 60_000;

/** Whole minutes left until `deadline` (ms), rounded up; 0 once it passed or when it is not a date. */
export function minutesLeft(deadline: number | null, now: number): number {
  if (deadline === null || !(deadline > now)) return 0;
  return Math.ceil((deadline - now) / MINUTE_MS);
}

export function parseTimestamp(value: string | null): number | null {
  if (value === null) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/** The deadline the card counts down to: the expiry while proposed, the undo window once executed. */
export function proposalDeadline(proposal: AssistantPublicProposal): number | null {
  if (proposal.status === "proposed") return parseTimestamp(proposal.expiresAt);
  if (proposal.status === "executed") return parseTimestamp(proposal.undoExpiresAt);
  return null;
}

/**
 * The delay (ms) until the whole minutes left before `deadline` change next;
 * null when there is no deadline or it already passed (no timer needed).
 */
export function nextMinuteTick(deadline: number | null, now: number): number | null {
  if (deadline === null) return null;
  const left = deadline - now;
  if (!(left > 0)) return null;
  return left % MINUTE_MS || MINUTE_MS;
}

/** The clock and timers the countdown runs on. */
export interface MinuteClockScheduler<Timer> {
  clearTimeout: (timer: Timer) => void;
  now: () => number;
  setTimeout: (callback: () => void, delay: number) => Timer;
}

const browserScheduler: MinuteClockScheduler<ReturnType<typeof setTimeout>> = {
  clearTimeout: (timer) => clearTimeout(timer),
  now: () => Date.now(),
  setTimeout: (callback, delay) => setTimeout(callback, delay),
};

/**
 * Call `onTick` each time the whole minutes left before `deadline` change,
 * the last time when it passes. Returns the cancel: it clears the pending
 * timer, and no tick runs after it.
 */
export function watchMinutesLeft<Timer>(
  deadline: number | null,
  onTick: () => void,
  scheduler: MinuteClockScheduler<Timer>,
): () => void {
  let active = true;
  let timer: Timer | null = null;
  const arm = () => {
    const delay = nextMinuteTick(deadline, scheduler.now());
    if (delay === null) return;
    timer = scheduler.setTimeout(() => {
      timer = null;
      onTick();
      // A tick that cancelled the countdown (a re-render that unmounted the card) arms nothing.
      if (active) arm();
    }, delay);
  };
  arm();
  return () => {
    active = false;
    if (timer !== null) scheduler.clearTimeout(timer);
    timer = null;
  };
}

/**
 * The current time, read on every render. While `deadline` is ahead, a timer
 * re-renders the card each time the whole minutes left change, and stops
 * once it passed; a new deadline (the proposal changed state) or the unmount
 * cancels it.
 */
export function useMinuteClock(deadline: number | null): number {
  const [, setTick] = useState(0);
  useEffect(() => watchMinutesLeft(deadline, () => setTick((value) => value + 1), browserScheduler), [deadline]);
  return Date.now();
}

function isResourceType(value: string): value is AssistantResourceType {
  return (ASSISTANT_RESOURCE_TYPES as readonly string[]).includes(value);
}

/** The display params, with the share `kind` translated by `assistant.resource.<kind>`. */
function proposalValues(proposal: AssistantPublicProposal, t: Translate): MessageValues {
  const values: MessageValues = { ...proposal.display.params };
  const kind = values.kind;
  if (typeof kind === "string" && isResourceType(kind)) values.kind = t(`assistant.resource.${kind}`);
  return values;
}

const SWITCH_VALUES: Readonly<Record<string, ServerMessageKey>> = {
  off: "assistant.preferenceValue.off",
  on: "assistant.preferenceValue.on",
};

// The message of each known value token of a preference (see
// ASSISTANT_PREFERENCE_KEYS); "" is the preference without a value.
const PREFERENCE_VALUES: Record<AssistantPreferenceKey, Readonly<Record<string, ServerMessageKey>>> = {
  autoCaptureDestination: SWITCH_VALUES,
  captureDestination: { "": "assistant.preferenceValue.serverDefault" },
  componentTarget: {
    "": "assistant.preferenceValue.default",
    html: "assistant.preferenceValue.html",
    "preact-htm": "assistant.preferenceValue.preactHtm",
    "react-tailwind": "assistant.preferenceValue.reactTailwind",
  },
  copyOnFinishBatch: {
    link: "assistant.preferenceValue.link",
    off: "assistant.preferenceValue.off",
    prompt: "assistant.preferenceValue.prompt",
  },
  copyViewerContent: SWITCH_VALUES,
  handoffMode: { compact: "assistant.preferenceValue.compact", full: "assistant.preferenceValue.full" },
  includeScreenshot: SWITCH_VALUES,
  includeViewer: SWITCH_VALUES,
  language: { "": "assistant.preferenceValue.automatic" },
  voicePostProcessing: SWITCH_VALUES,
};

/** A preference value as the person reads it: translated, the language by its own name, the destination by its collection's name. */
function preferenceValue(key: AssistantPreferenceKey, token: string, t: Translate): string {
  const values = PREFERENCE_VALUES[key];
  if (Object.hasOwn(values, token)) return t(values[token]);
  if (key === "captureDestination") return t("assistant.preferenceValue.collection", { name: token });
  if (key === "language" && isSupportedLanguage(token)) return translations[token].name;
  return token;
}

export interface AssistantPreferenceChange {
  key: AssistantPreferenceKey;
  text: string;
}

/**
 * One line per preference an `update_preferences` proposal changes, in the
 * order of ASSISTANT_PREFERENCE_KEYS: its translated label with the old and
 * the new value. Params of any other name are never shown.
 */
export function preferenceChanges(params: AssistantProposalDisplay["params"], t: Translate): AssistantPreferenceChange[] {
  return ASSISTANT_PREFERENCE_KEYS.flatMap((key) => {
    const from = params[`${key}.from`];
    const to = params[`${key}.to`];
    if (typeof from !== "string" || typeof to !== "string") return [];
    return [{
      key,
      text: t("assistant.preferenceChange", {
        from: preferenceValue(key, from, t),
        label: t(`assistant.preference.${key}`),
        to: preferenceValue(key, to, t),
      }),
    }];
  });
}

export interface AssistantProposalCardProps {
  /** A note for the last action that did not settle the proposal (network, 404, ...). */
  errorKey: AssistantProposalErrorKey | null;
  onAction: (kind: AssistantProposalActionKind) => void;
  /** An action of this card is in flight: its buttons are disabled. */
  pending: boolean;
  /** The most recent state of the proposal the client received. */
  proposal: AssistantPublicProposal;
  t: Translate;
}

/**
 * A write the assistant proposed (contract section 4): the translated action,
 * the risk badge and the state; Confirm and Reject while it is proposed, Undo
 * while the undo window is open. Ids never reach the markup: the text comes
 * only from the action key and its params (names and counts).
 */
export function AssistantProposalCard({ errorKey, onAction, pending, proposal, t }: AssistantProposalCardProps) {
  const expiresAt = parseTimestamp(proposal.expiresAt);
  const undoExpiresAt = parseTimestamp(proposal.undoExpiresAt);
  const now = useMinuteClock(proposalDeadline(proposal));
  const expiresInMinutes = minutesLeft(expiresAt, now);
  const undoMinutes = minutesLeft(undoExpiresAt, now);
  // A proposal whose expiry passed while the card was open reads as expired,
  // the same lazy status the server applies.
  const status = proposal.status === "proposed" && expiresInMinutes === 0 ? "expired" : proposal.status;
  const showRisk = status === "proposed" || status === "executing" || status === "executed";

  let state: ReactNode;
  switch (status) {
    case "proposed":
      state = (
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
          <span className="text-xs text-muted-foreground">
            {t("assistant.proposalExpiresIn", { minutes: expiresInMinutes })}
          </span>
        </ConfirmationActions>
      );
      break;
    case "executing":
    case "undoing":
      state = (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <IconLoader aria-hidden="true" className="size-3 animate-spin" />
          {t("assistant.proposalExecuting")}
        </p>
      );
      break;
    case "executed":
      state = (
        <div className="flex flex-col items-start gap-2">
          <ConfirmationActions>
            <span className="text-xs font-medium text-foreground">{t("assistant.proposalExecuted")}</span>
            {undoMinutes > 0 ? (
              <>
                <ConfirmationAction disabled={pending} size="sm" type="button" variant="outline" onClick={() => onAction("undo")}>
                  {t("assistant.proposalUndo")}
                </ConfirmationAction>
                <span className="text-xs text-muted-foreground">
                  {t("assistant.proposalUndoIn", { minutes: undoMinutes })}
                </span>
              </>
            ) : null}
          </ConfirmationActions>
          {proposal.errorCode !== null ? (
            <p className="text-xs text-muted-foreground">{t(assistantProposalErrorKey(proposal.errorCode))}</p>
          ) : null}
        </div>
      );
      break;
    case "failed":
      state = (
        <p className="text-xs text-destructive">
          {t(assistantProposalErrorKey(proposal.errorCode ?? "proposal_failed"))}
        </p>
      );
      break;
    case "rejected":
      state = <p className="text-xs text-muted-foreground">{t("assistant.proposalRejected")}</p>;
      break;
    case "expired":
      state = <p className="text-xs text-muted-foreground">{t("assistant.proposalExpired")}</p>;
      break;
    case "undone":
      state = <p className="text-xs text-muted-foreground">{t("assistant.proposalUndone")}</p>;
      break;
  }

  return (
    <Confirmation aria-busy={pending} className="p-3" data-testid="assistant-proposal" role="group" state={status === "proposed" ? "requested" : status === "rejected" || status === "expired" ? "rejected" : "accepted"}>
      <ConfirmationTitle className="[overflow-wrap:anywhere]">
        {t(`assistant.proposal.${proposal.display.action}`, proposalValues(proposal, t))}
      </ConfirmationTitle>
      {proposal.display.action === "update_preferences" ? (
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]" data-testid="assistant-proposal-preferences">
          {preferenceChanges(proposal.display.params, t).map((change) => <li key={change.key}>{change.text}</li>)}
        </ul>
      ) : null}
      {showRisk && proposal.risk === "irreversible" ? (
        <Badge variant="warning">{t("assistant.proposalIrreversible")}</Badge>
      ) : null}
      {showRisk && proposal.risk === "external" ? (
        <Badge variant="outline">{t("assistant.proposalExternal")}</Badge>
      ) : null}
      {state}
      {errorKey !== null ? (
        <p className="text-xs text-destructive" role="alert">{t(errorKey)}</p>
      ) : null}
    </Confirmation>
  );
}
