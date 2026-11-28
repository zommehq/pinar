import { useEffect, useRef, useState } from "react";
import { ASSISTANT_PROPOSAL_READ_TIMEOUT_MS, pollAssistantProposal, type AssistantPublicProposal } from "./assistant-client";

const REFRESH_INTERVAL_MS = 5_000;
const MAX_TIMER_DELAY = 2_147_483_647;

export interface AssistantStepProposalRefreshTarget {
  id: string;
  expiresAt?: string;
  focusOnly?: boolean;
  missing?: boolean;
}

interface AssistantStepProposalRefreshInput {
  generation: { current: number };
  onRefresh: (proposal: AssistantPublicProposal) => void;
  targets: readonly AssistantStepProposalRefreshTarget[];
}

/** Reconcile open steps with the server. Local expiry only affects rendering. */
export function useAssistantStepProposalRefresh({ generation, onRefresh, targets }: AssistantStepProposalRefreshInput) {
  const [, setClockTick] = useState(0);
  const latest = useRef(onRefresh);
  latest.current = onRefresh;
  const key = JSON.stringify(targets);
  const currentGeneration = generation.current;
  const syncTargets = useRef<(entries: typeof targets) => void>(() => {});
  const cancelTarget = useRef<(id: string) => void>(() => {});

  useEffect(() => {
    let entries: typeof targets = [];
    const returned = new Set<string>();
    const inFlight = new Map<string, { controller: AbortController; timeout: ReturnType<typeof setTimeout> }>();
    let interval: ReturnType<typeof setInterval> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;

    function updateClock() {
      clearTimeout(expiryTimer);
      setClockTick((tick) => tick + 1);
      const now = Date.now();
      const deadlines = entries.map(({ expiresAt }) => Date.parse(expiresAt ?? ""));
      const deadline = Math.min(...deadlines.filter((value) => value > now));
      if (Number.isFinite(deadline)) expiryTimer = setTimeout(updateClock, Math.min(MAX_TIMER_DELAY, deadline - now));
    }

    function cancelRead(id: string) {
      const read = inFlight.get(id);
      if (read === undefined) return;
      inFlight.delete(id);
      clearTimeout(read.timeout);
      read.controller.abort();
    }

    async function refresh(id: string) {
      if (inFlight.has(id) || document.visibilityState === "hidden" || generation.current !== currentGeneration) return;
      const controller = new AbortController();
      const timeout = setTimeout(() => cancelRead(id), ASSISTANT_PROPOSAL_READ_TIMEOUT_MS);
      inFlight.set(id, { controller, timeout });
      try {
        const proposal = await pollAssistantProposal(id, controller.signal);
        if (controller.signal.aborted || generation.current !== currentGeneration) return;
        if (proposal !== null) latest.current(proposal);
      } catch {
        // Keep this target's last known state and retry on the interval or return.
      } finally {
        if (inFlight.get(id)?.controller === controller) {
          clearTimeout(timeout);
          inFlight.delete(id);
        }
      }
    }

    function periodicEntries() {
      return entries.filter((entry) => !entry.focusOnly);
    }

    function onBlur() {
      returned.clear();
      for (const { id, focusOnly } of entries) {
        if (focusOnly) cancelRead(id);
      }
    }

    function onReturn() {
      if (document.visibilityState === "hidden") {
        onBlur();
        for (const id of inFlight.keys()) cancelRead(id);
        return;
      }
      if (entries.length === 0) return;
      updateClock();
      const now = Date.now();
      for (const { id, expiresAt, focusOnly } of entries) {
        const eligible = !focusOnly || expiresAt === undefined || Date.parse(expiresAt) > now;
        if (returned.has(id) || !eligible) continue;
        returned.add(id);
        void refresh(id);
      }
    }

    syncTargets.current = (next) => {
      const oldMissing = new Set(entries.filter((entry) => entry.missing).map(({ id }) => id));
      entries = next;
      const ids = new Set(next.map(({ id }) => id));
      for (const id of inFlight.keys()) {
        if (!ids.has(id)) cancelRead(id);
      }
      if (entries.length === 0) returned.clear();
      updateClock();
      if (periodicEntries().length === 0) {
        clearInterval(interval);
        interval = undefined;
      } else {
        interval ??= setInterval(() => {
          for (const { id } of periodicEntries()) void refresh(id);
        }, REFRESH_INTERVAL_MS);
      }
      for (const { id, missing } of next) {
        if (missing && !oldMissing.has(id)) void refresh(id);
      }
    };

    cancelTarget.current = cancelRead;
    window.addEventListener("focus", onReturn);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onReturn);
      clearInterval(interval);
      clearTimeout(expiryTimer);
      for (const id of inFlight.keys()) cancelRead(id);
    };
  }, [currentGeneration, generation]);

  useEffect(() => {
    syncTargets.current(JSON.parse(key) as typeof targets);
  }, [currentGeneration, key]);

  return (id: string) => cancelTarget.current(id);
}
