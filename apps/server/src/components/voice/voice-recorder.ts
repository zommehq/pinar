import type { ServerMessageKey } from "@/lib/i18n";
import { isRecord } from "@/lib/api-data";
import { formatVoiceComment } from "./format-voice-comment";

export type VoicePhase = "idle" | "listening" | "transcribing";

export interface VoiceSnapshot {
  error: ServerMessageKey | null;
  phase: VoicePhase;
  seconds: number;
  /** Set once getUserMedia resolves; optional for injected test recorders. */
  stream?: MediaStream | null;
}

export interface VoiceCapture {
  mimeType: string;
  /** The same stream the recorder captures; exposed for the live level meter. */
  stream?: MediaStream | null;
  release: () => void;
  start: (chunk: (value: Blob) => void, stopped: () => void, failed: () => void) => void;
  stop: () => void;
}

export interface VoiceEnvironment {
  capture: () => Promise<VoiceCapture>;
  every: (tick: () => void) => () => void;
  hidden: (stop: () => void) => () => void;
  now: () => number;
  requestId: () => string;
  upload: (body: FormData, signal: AbortSignal) => Promise<Response>;
}

export interface VoiceOptions {
  acceptanceLabel: string;
  language: string;
  onFinished: () => void;
  onTranscript: (text: string) => void;
}

export interface VoiceRecorder extends VoiceSnapshot {
  available: boolean;
  cancel: () => void;
  start: () => Promise<void>;
  stop: () => void;
}

export function voiceError(status: number, code: unknown): ServerMessageKey {
  if (code === "insufficient_ai_credits" || code === "ai_requires_paid") return "voice.errorCredits";
  if (code === "ai_unavailable" || status === 503) return "voice.errorUnavailable";
  if (["invalid_audio", "unsupported_audio", "invalid_audio_duration", "invalid_ai_response"].includes(String(code))) return "voice.errorAudio";
  return "voice.errorGeneric";
}

export function createVoiceRecorder(environment: VoiceEnvironment, options: () => VoiceOptions) {
  let snapshot: VoiceSnapshot = { error: null, phase: "idle", seconds: 0 };
  let generation = 0;
  let capture: VoiceCapture | null = null;
  let abort: AbortController | null = null;
  let clearClock = () => {};
  let clearHidden = () => {};
  const listeners = new Set<() => void>();
  const publish = (update: Partial<VoiceSnapshot>) => {
    const next = { ...snapshot, ...update };
    // Keeping the key out of idle snapshots preserves the recorder's
    // published shape for existing consumers.
    if (update.stream === null) delete next.stream;
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const release = () => {
    clearClock();
    clearHidden();
    capture?.release();
  };
  const finish = (error: ServerMessageKey | null = null) => {
    release();
    capture = null;
    abort = null;
    options().onFinished();
    publish({ error, phase: "idle", stream: null });
  };
  const cancel = (restoreFocus = true) => {
    generation++;
    abort?.abort();
    const previous = capture;
    release();
    capture = null;
    abort = null;
    previous?.stop();
    if (restoreFocus) options().onFinished();
    publish({ error: null, phase: "idle", stream: null });
  };
  const stop = () => {
    if (snapshot.phase !== "listening") return;
    if (!capture) { cancel(); return; }
    publish({ phase: "transcribing", stream: null });
    clearClock();
    clearHidden();
    capture.stop();
    capture?.release();
  };
  const start = async () => {
    if (snapshot.phase !== "idle") return;
    const current = ++generation;
    const requestOptions = options();
    publish({ error: null, phase: "listening", seconds: 0, stream: null });
    try {
      const acquired = await environment.capture();
      if (current !== generation) { acquired.release(); return; }
      capture = acquired;
      publish({ stream: acquired.stream ?? null });
      const chunks: Blob[] = [];
      const startedAt = environment.now();
      let uploaded = false;
      acquired.start((chunk) => {
        if (current === generation && chunk.size) chunks.push(chunk);
      }, () => {
        if (current !== generation || uploaded) return;
        uploaded = true;
        publish({ phase: "transcribing" });
        release();
        const audio = new Blob(chunks, { type: acquired.mimeType });
        if (!audio.size || audio.size > 5 * 1024 * 1024) { finish("voice.errorAudio"); return; }
        const body = new FormData();
        body.append("audio", audio, audio.type.startsWith("audio/ogg") ? "voice.ogg" : "voice.webm");
        body.append("durationSeconds", String(Math.max(1, Math.min(120, Math.ceil((environment.now() - startedAt) / 1000)))));
        body.append("language", requestOptions.language);
        body.append("requestId", environment.requestId());
        const controller = new AbortController();
        abort = controller;
        void (async () => {
          try {
            const response = await environment.upload(body, controller.signal);
            const data: unknown = await response.json();
            if (current !== generation) return;
            if (!response.ok) { finish(voiceError(response.status, isRecord(data) ? data.code : null)); return; }
            const result = isRecord(data) ? data.result : null;
            const valid = isRecord(result) && typeof result.comment === "string" && !!result.comment.trim()
              && typeof result.transcript === "string" && !!result.transcript.trim()
              && Array.isArray(result.acceptanceCriteria) && result.acceptanceCriteria.every((item) => typeof item === "string");
            if (!valid) { finish("voice.errorAudio"); return; }
            requestOptions.onTranscript(formatVoiceComment(result, requestOptions.acceptanceLabel));
            finish();
          } catch {
            if (current === generation) finish("voice.errorGeneric");
          }
        })();
      }, () => {
        if (current !== generation) return;
        generation++;
        acquired.stop();
        finish("voice.errorAudio");
      });
      clearClock = environment.every(() => {
        if (current !== generation || snapshot.phase !== "listening") return;
        const seconds = Math.min(120, Math.floor((environment.now() - startedAt) / 1000));
        publish({ seconds });
        if (seconds >= 120) stop();
      });
      clearHidden = environment.hidden(stop);
    } catch (error) {
      if (current !== generation) return;
      const name = error instanceof Error ? error.name : "";
      finish(name === "NotAllowedError" ? "voice.errorPermission" : name === "NotFoundError" ? "voice.errorMicrophone" : "voice.errorGeneric");
    }
  };
  return {
    cancel,
    getSnapshot: () => snapshot,
    start,
    stop,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
