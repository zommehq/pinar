import { createContext, useContext, useEffect, useRef, useState } from "react";

// Escape inside a composer cancels its voice session (cancelVoiceOnEscape).
// Focus can still leave the composer during a session (Tab to the dialog
// header, the tabs, the close button), and the dialog or sheet that owns the
// composer then closes on Escape and drops the session with it. The owner
// provides this guard; the active session registers its cancel here, and the
// owner's onOpenChange asks the guard before an Escape-driven close.

export interface VoiceEscapeGuard {
  /** Cancels every registered voice session; false when none is active. */
  cancelActive: () => boolean;
  register: (cancel: () => void) => () => void;
}

/** The part of Base UI's change event details the guard reads. */
export interface VoiceEscapeChangeDetails {
  cancel: () => void;
  reason: string;
}

export function createVoiceEscapeGuard(): VoiceEscapeGuard {
  const sessions = new Set<() => void>();
  return {
    cancelActive: () => {
      if (!sessions.size) return false;
      [...sessions].forEach((cancel) => cancel());
      return true;
    },
    register: (cancel) => {
      sessions.add(cancel);
      return () => { sessions.delete(cancel); };
    },
  };
}

export const VoiceEscapeGuardContext = createContext<VoiceEscapeGuard | null>(null);

/** The owner's guard: one per dialog or sheet, stable across renders. */
export function useVoiceEscapeGuard(): VoiceEscapeGuard {
  const [guard] = useState(createVoiceEscapeGuard);
  return guard;
}

/**
 * Called first in the owner's onOpenChange. While a voice session is active,
 * an Escape-driven close only cancels the session: Base UI's change is
 * vetoed and the panel stays open. Returns true when the change was vetoed.
 * Other reasons (the close button, an outside press) and an idle session
 * keep the normal behavior.
 */
export function keepOpenForVoiceEscape(guard: VoiceEscapeGuard, open: boolean, details: VoiceEscapeChangeDetails): boolean {
  if (open || details.reason !== "escape-key" || !guard.cancelActive()) return false;
  details.cancel();
  return true;
}

/** Registers the mounted voice session with the nearest owner guard. */
export function useVoiceEscapeRegistration(cancel: () => void) {
  const guard = useContext(VoiceEscapeGuardContext);
  const latest = useRef(cancel);
  latest.current = cancel;
  useEffect(() => guard?.register(() => latest.current()), [guard]);
}
