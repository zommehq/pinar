import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuthSession } from "@/lib/auth-session";
import { pinarRuntime } from "@/lib/server-header";
import { createVoiceAvailability, probeVoice, watchVoiceAvailability } from "./voice-availability";
import { createVoiceRecorder, type VoiceEnvironment, type VoiceOptions, type VoiceRecorder } from "./voice-recorder";

export function voiceBrowserSupported() {
  return typeof MediaRecorder !== "undefined" && typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";
}

/** The availability the hook reads: /api/ai/status (local) or the session (cloud). */
export function browserVoiceAvailability(hasSession: () => boolean) {
  return createVoiceAvailability({
    later: (run, delay) => { const timer = setTimeout(run, delay); return () => clearTimeout(timer); },
    probe: (signal) => probeVoice(pinarRuntime(), hasSession(), voiceBrowserSupported(), signal),
    watch: watchVoiceAvailability,
  });
}

export const browserVoiceEnvironment: VoiceEnvironment = {
  capture: async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    try {
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      return {
        mimeType: recorder.mimeType,
        stream,
        release: () => stream.getTracks().forEach((track) => track.stop()),
        start: (chunk, stopped, failed) => {
          recorder.ondataavailable = (event) => chunk(event.data);
          recorder.onstop = stopped;
          recorder.onerror = failed;
          recorder.start();
        },
        stop: () => { if (recorder.state !== "inactive") recorder.stop(); },
      };
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      throw error;
    }
  },
  every: (tick) => { const timer = setInterval(tick, 250); return () => clearInterval(timer); },
  hidden: (stop) => {
    const listener = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", listener);
    if (document.hidden) queueMicrotask(listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  now: () => Date.now(),
  requestId: () => crypto.randomUUID().replaceAll("-", ""),
  upload: (body, signal) => fetch("/api/ai/voice-pin", { body, method: "POST", signal }),
};

export function useVoiceRecorder(options: VoiceOptions, identity?: string): VoiceRecorder {
  const latest = useRef(options);
  latest.current = options;
  const [recorder] = useState(() => createVoiceRecorder(browserVoiceEnvironment, () => latest.current));
  const snapshot = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot, recorder.getSnapshot);
  const hasSession = !!useAuthSession();
  const sessionRef = useRef(hasSession);
  sessionRef.current = hasSession;
  const [availability] = useState(() => browserVoiceAvailability(() => sessionRef.current));
  const available = useSyncExternalStore(availability.subscribe, availability.getSnapshot, () => false);

  // Checks on mount and on a session change, then re-checks after an AI
  // settings save, on window focus, and after a transient failure.
  useEffect(() => availability.start(), [availability, hasSession]);

  useEffect(() => () => recorder.cancel(false), [identity, recorder]);

  return { ...snapshot, available, cancel: () => recorder.cancel(), start: recorder.start, stop: recorder.stop };
}
