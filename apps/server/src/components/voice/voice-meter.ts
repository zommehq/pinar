import { useEffect, useState } from "react";
import type { VoiceRecorder } from "./voice-recorder";

/** Ported from extension/voice.js; the web app does not import extension files. */
export const MAX_VOICE_SECONDS = 120;
export const VOICE_WAVE_BARS = 48;
const WAVE_SAMPLE_MS = 80;
const WAVE_ATTACK = 0.55;
const WAVE_RELEASE = 0.18;
const WAVE_FLOOR = 0.015;

export function appendVoiceWaveLevel(history: readonly number[], level: number, maxSamples = 64): number[] {
  const limit = Math.max(1, Math.trunc(maxSamples) || 1);
  const sample = Math.max(0, Math.min(1, Number(level) || 0));
  const previous = Array.isArray(history) ? history : [];
  return [...previous.slice(-(limit - 1)), sample];
}

export function voiceSignalLevel(samples: ArrayLike<number> | null | undefined): number {
  if (!samples?.length) return 0;
  let energy = 0;
  for (let index = 0; index < samples.length; index++) {
    const centered = (Number(samples[index]) - 128) / 128;
    energy += centered * centered;
  }
  const rms = Math.sqrt(energy / samples.length);
  return Math.max(0, Math.min(1, (rms - 0.02) / 0.18));
}

interface VoiceAudioSource {
  connect: (target: unknown) => void;
  disconnect: () => void;
}

interface VoiceAnalyser {
  fftSize: number;
  getByteTimeDomainData: (array: Uint8Array) => void;
  disconnect: () => void;
}

interface VoiceAudioContext {
  createMediaStreamSource: (stream: MediaStream) => VoiceAudioSource;
  createAnalyser: () => VoiceAnalyser;
  resume?: () => Promise<void>;
  close: () => Promise<void>;
}

export type VoiceAudioContextFactory = () => VoiceAudioContext | null;

export interface VoiceMeterOptions {
  /** Null while `getUserMedia` is pending: the wave stays flat until then. */
  stream: MediaStream | null;
  onLevels: (levels: readonly number[]) => void;
  barCount?: number;
  /** Injectable for tests; returning null simulates a browser with no Web Audio. */
  audioContext?: VoiceAudioContextFactory;
  requestFrame?: (callback: (timestamp: number) => void) => number;
  cancelFrame?: (handle: number) => void;
}

function defaultAudioContext(): VoiceAudioContext | null {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext };
  const AudioContextClass = globalThis.AudioContext ?? scope.webkitAudioContext;
  if (!AudioContextClass) return null;
  return new AudioContextClass() as unknown as VoiceAudioContext;
}

/** A live level meter over the recorder's own stream; stop() is idempotent. */
export function createVoiceMeter({
  stream,
  onLevels,
  barCount = VOICE_WAVE_BARS,
  audioContext = defaultAudioContext,
  requestFrame = (callback) => globalThis.requestAnimationFrame(callback),
  cancelFrame = (handle) => globalThis.cancelAnimationFrame(handle),
}: VoiceMeterOptions) {
  const flat = Array.from({ length: barCount }, () => 0);
  let frame = 0;
  let history: number[] = [];
  let level = 0;
  let lastSampleAt = 0;
  let disposed = false;
  let context: VoiceAudioContext | null = null;
  let source: VoiceAudioSource | null = null;
  let analyser: VoiceAnalyser | null = null;
  let data: Uint8Array | null = null;

  const stop = () => {
    if (disposed) return;
    disposed = true;
    if (frame) cancelFrame(frame);
    frame = 0;
    try { source?.disconnect(); } catch { /* already disconnected */ }
    try { analyser?.disconnect(); } catch { /* already disconnected */ }
    const closing = context;
    source = null;
    analyser = null;
    data = null;
    context = null;
    if (closing) void Promise.resolve(closing.close()).catch(() => null);
  };

  if (!stream) {
    onLevels(flat);
    return { stop };
  }
  try {
    context = audioContext();
    if (!context) {
      onLevels(flat);
      return { stop };
    }
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    data = new Uint8Array(analyser.fftSize);
    void Promise.resolve(context.resume?.()).catch(() => null);
    const sample = (timestamp: number) => {
      if (disposed || !analyser || !data) return;
      analyser.getByteTimeDomainData(data);
      const measured = voiceSignalLevel(data);
      const smoothing = measured > level ? WAVE_ATTACK : WAVE_RELEASE;
      level += (measured - level) * smoothing;
      if (level < WAVE_FLOOR) level = 0;
      if (timestamp - lastSampleAt >= WAVE_SAMPLE_MS) {
        lastSampleAt = timestamp;
        history = appendVoiceWaveLevel(history, level, barCount);
        // The frame is always full width, with the newest sample at the right.
        onLevels([...Array(barCount - history.length).fill(0), ...history]);
      }
      frame = requestFrame(sample);
    };
    frame = requestFrame(sample);
  } catch {
    stop();
    onLevels(flat);
  }
  return { stop };
}

/** Bars stay flat until the stream exists; teardown happens on every phase change. */
export function useVoiceWave(voice: Pick<VoiceRecorder, "phase" | "stream">) {
  const [levels, setLevels] = useState<readonly number[]>(() => Array.from({ length: VOICE_WAVE_BARS }, () => 0));
  useEffect(() => {
    const flat = Array.from({ length: VOICE_WAVE_BARS }, () => 0);
    if (voice.phase === "idle") {
      setLevels(flat);
      return;
    }
    // Transcribing keeps the last frame so the processing animation has a
    // visible wave; the meter itself is already torn down.
    if (voice.phase !== "listening" || !voice.stream) {
      if (voice.phase !== "transcribing") setLevels(flat);
      return;
    }
    const meter = createVoiceMeter({ stream: voice.stream, onLevels: setLevels });
    return () => meter.stop();
  }, [voice.phase, voice.stream]);
  return levels;
}
