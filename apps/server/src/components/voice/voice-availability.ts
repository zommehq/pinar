import { isRecord } from "@/lib/api-data";
import { onAiSettingsChanged } from "@/lib/ai-settings-signal";
import type { PinarRuntime } from "@/lib/server-header";

/**
 * One availability check: "failed" is a transient answer (network error, a
 * non-OK status, an unreadable body) that says nothing about the setting.
 */
export type VoiceProbe = "failed" | "ready" | "unavailable";

export interface VoiceAvailabilityEnvironment {
  later: (run: () => void, delay: number) => () => void;
  probe: (signal: AbortSignal) => Promise<VoiceProbe>;
  /** Calls recheck whenever availability may have changed. */
  watch: (recheck: () => void) => () => void;
}

/** Backoff after a transient failure; focus and a settings save still re-check after it. */
export const VOICE_AVAILABILITY_RETRY_MS = [2_000, 5_000, 15_000];

export async function probeVoice(runtime: PinarRuntime, hasSession: boolean, supported: boolean, signal: AbortSignal): Promise<VoiceProbe> {
  if (!supported) return "unavailable";
  if (runtime === "cloud") return hasSession ? "ready" : "unavailable";
  try {
    const response = await fetch("/api/ai/status", { signal });
    if (!response.ok) return "failed";
    const data: unknown = await response.json();
    return isRecord(data) && data.voiceReady === true ? "ready" : "unavailable";
  } catch { return "failed"; }
}

/** Re-checks after the AI settings change and when the window regains focus. */
export function watchVoiceAvailability(recheck: () => void): () => void {
  const stopSettings = onAiSettingsChanged(recheck);
  window.addEventListener("focus", recheck);
  return () => {
    stopSettings();
    window.removeEventListener("focus", recheck);
  };
}

/**
 * The microphone's availability. A check runs on start, on every watch
 * signal, and again after a transient failure; a newer check supersedes an
 * older one. A transient failure keeps the last known answer.
 */
export function createVoiceAvailability(environment: VoiceAvailabilityEnvironment) {
  let available = false;
  let controller: AbortController | null = null;
  let failures = 0;
  let clearRetry = () => {};
  const listeners = new Set<() => void>();
  const publish = (value: boolean) => {
    if (value === available) return;
    available = value;
    listeners.forEach((listener) => listener());
  };
  const run = () => {
    controller?.abort();
    clearRetry();
    clearRetry = () => {};
    const current = new AbortController();
    controller = current;
    void environment.probe(current.signal).then((probe) => {
      if (current.signal.aborted) return;
      controller = null;
      if (probe !== "failed") {
        failures = 0;
        publish(probe === "ready");
        return;
      }
      const delay = VOICE_AVAILABILITY_RETRY_MS[failures];
      failures += 1;
      if (delay !== undefined) clearRetry = environment.later(run, delay);
    });
  };
  const check = () => {
    failures = 0;
    run();
  };
  return {
    check,
    getSnapshot: () => available,
    /** Starts checking and watching; the returned function stops both. */
    start: () => {
      const stopWatching = environment.watch(check);
      check();
      return () => {
        stopWatching();
        controller?.abort();
        controller = null;
        clearRetry();
        clearRetry = () => {};
      };
    },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

export type VoiceAvailability = ReturnType<typeof createVoiceAvailability>;
