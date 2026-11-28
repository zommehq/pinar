import { describe, expect, test } from "bun:test";
import {
  appendVoiceWaveLevel,
  createVoiceMeter,
  MAX_VOICE_SECONDS,
  voiceSignalLevel,
  VOICE_WAVE_BARS,
} from "./voice-meter";

const speech = new Uint8Array(256);
for (let index = 0; index < speech.length; index++) speech[index] = index % 2 ? 168 : 88;

function meterFixture(samples: Uint8Array = new Uint8Array(256).fill(128)) {
  const calls = {
    contexts: 0,
    closes: 0,
    resumes: 0,
    sourceDisconnects: 0,
    analyserDisconnects: 0,
  };
  const frames = new Map<number, (timestamp: number) => void>();
  const scheduled: Array<(timestamp: number) => void> = [];
  let next = 1;
  const levels: Array<readonly number[]> = [];

  let analyser: FakeAnalyser | null = null;
  class FakeSource {
    connect(target: unknown) { expect(target).toBe(analyser); }
    disconnect() { calls.sourceDisconnects++; }
  }
  class FakeAnalyser {
    fftSize = 0;
    getByteTimeDomainData(data: Uint8Array) { data.set(samples); }
    disconnect() { calls.analyserDisconnects++; }
  }
  class FakeContext {
    createMediaStreamSource() { return new FakeSource(); }
    createAnalyser() {
      analyser = new FakeAnalyser();
      return analyser;
    }
    resume() { calls.resumes++; return Promise.resolve(); }
    close() { calls.closes++; return Promise.resolve(); }
  }
  const meter = createVoiceMeter({
    stream: {} as MediaStream,
    onLevels: (value) => { levels.push(value); },
    audioContext: () => { calls.contexts++; return new FakeContext(); },
    requestFrame: (callback) => {
      const handle = next++;
      frames.set(handle, callback);
      scheduled.push(callback);
      return handle;
    },
    cancelFrame: (handle) => { frames.delete(handle); },
  });
  return {
    calls,
    levels,
    meter,
    get analyserFftSize() { return analyser?.fftSize ?? 0; },
    flush(timestamp: number) {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(timestamp);
    },
    lateFrame() { scheduled[0]?.(10_000); },
  };
}

describe("voice wave helpers ported from extension/voice.js", () => {
  test("keeps the extension limits and speech/silence mapping", () => {
    expect(MAX_VOICE_SECONDS).toBe(120);
    expect(VOICE_WAVE_BARS).toBe(48);
    expect(voiceSignalLevel(null)).toBe(0);
    expect(voiceSignalLevel(new Uint8Array(256).fill(128))).toBe(0);
    expect(voiceSignalLevel(speech) > 0.9).toBe(true);
  });

  test("keeps a bounded, right-aligned history", () => {
    const first = appendVoiceWaveLevel([], 0.2, 3);
    const second = appendVoiceWaveLevel(first, 0.6, 3);
    const third = appendVoiceWaveLevel(second, 1.4, 3);
    const fourth = appendVoiceWaveLevel(third, -1, 3);
    expect([...first]).toEqual([0.2]);
    expect([...fourth]).toEqual([0.6, 1, 0]);
    expect(appendVoiceWaveLevel([], 0.5, 0)).toHaveLength(1);
  });
});

describe("voice meter lifecycle", () => {
  test("samples the analyser every 80 ms with 48 right-aligned bars", () => {
    const f = meterFixture(speech);
    f.flush(1_000);
    f.flush(1_079);
    expect(f.levels).toHaveLength(1);
    f.flush(1_080);
    expect(f.levels).toHaveLength(2);
    expect(f.levels[0]).toHaveLength(VOICE_WAVE_BARS);
    expect(f.levels[0]?.slice(0, -1).every((level) => level === 0)).toBe(true);
    expect(f.levels[0]?.at(-1)).toBeGreaterThan(0.4);
    expect(f.levels[1]?.at(-1)).toBeGreaterThan(f.levels[0]?.at(-1) ?? 0);
    expect(f.analyserFftSize).toBe(256);
    expect(f.calls.resumes).toBe(1);
    f.meter.stop();
  });

  test("stop cancels the frame, disconnects nodes, closes the context and ignores late frames", () => {
    const f = meterFixture(speech);
    f.flush(0);
    f.meter.stop();
    f.meter.stop();
    expect(f.calls.sourceDisconnects).toBe(1);
    expect(f.calls.analyserDisconnects).toBe(1);
    expect(f.calls.closes).toBe(1);
    const before = f.levels.length;
    f.flush(160);
    f.lateFrame();
    expect(f.levels).toHaveLength(before);
  });

  test("no AudioContext or no stream leaves flat bars and schedules no frames", () => {
    const levels: Array<readonly number[]> = [];
    const withoutAudio = createVoiceMeter({
      stream: {} as MediaStream,
      onLevels: (value) => { levels.push(value); },
      audioContext: () => null,
    });
    const withoutStream = createVoiceMeter({
      stream: null,
      onLevels: (value) => { levels.push(value); },
      audioContext: () => { throw new Error("must not create a context"); },
    });
    expect(levels).toEqual([
      Array(VOICE_WAVE_BARS).fill(0),
      Array(VOICE_WAVE_BARS).fill(0),
    ]);
    withoutAudio.stop();
    withoutStream.stop();
  });

  test("a failed meter setup leaves flat bars instead of breaking the caller", () => {
    const levels: Array<readonly number[]> = [];
    const meter = createVoiceMeter({
      stream: {} as MediaStream,
      onLevels: (value) => { levels.push(value); },
      audioContext: () => { throw new Error("no Web Audio"); },
    });
    expect(levels).toEqual([Array(VOICE_WAVE_BARS).fill(0)]);
    meter.stop();
  });
});
