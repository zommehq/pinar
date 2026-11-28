import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { announceAiSettingsChanged } from "@/lib/ai-settings-signal";
import { browserVoiceAvailability } from "./useVoiceRecorder";
import { createVoiceAvailability, VOICE_AVAILABILITY_RETRY_MS, type VoiceProbe } from "./voice-availability";

const cleanups: Array<() => void> = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((cleanup) => cleanup()); });

function stubGlobal(name: string, value: unknown) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
  cleanups.push(() => { if (saved) Object.defineProperty(globalThis, name, saved); else Reflect.deleteProperty(globalThis, name); });
}

// The local web app in a browser that can record: the runtime, the window
// that receives focus, and the recorder APIs voiceBrowserSupported reads.
function localBrowser() {
  const savedRuntime: unknown = Reflect.get(import.meta.env, "VITE_PINAR_RUNTIME");
  Reflect.set(import.meta.env, "VITE_PINAR_RUNTIME", "local");
  cleanups.push(() => { Reflect.set(import.meta.env, "VITE_PINAR_RUNTIME", savedRuntime); });
  const target = new EventTarget();
  stubGlobal("window", target);
  stubGlobal("MediaRecorder", class {});
  stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({}) } });
  return target;
}

// Lets the probe's fetch and json continuations run.
async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

function answerStatus(...answers: Array<() => Response>) {
  const fetch = spyOn(globalThis, "fetch").mockImplementation(async () => {
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (!next) throw new Error("unexpected status request");
    return next();
  });
  cleanups.push(() => fetch.mockRestore());
  return fetch;
}

describe("the composers' microphone availability (what useVoiceRecorder reads)", () => {
  test("hidden while voice is not configured, shown after the AI settings are saved, without a remount", async () => {
    localBrowser();
    const fetch = answerStatus(() => Response.json({ voiceReady: false }), () => Response.json({ voiceReady: true }));
    const availability = browserVoiceAvailability(() => true);
    const seen: boolean[] = [];
    cleanups.push(availability.subscribe(() => seen.push(availability.getSnapshot())));
    cleanups.push(availability.start());
    await settle();
    expect(availability.getSnapshot()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);

    announceAiSettingsChanged();
    await settle();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([url]) => url === "/api/ai/status")).toBe(true);
    expect(availability.getSnapshot()).toBe(true);
    expect(seen).toEqual([true]);
  });

  test("hidden again after the transcription model is removed and the settings are saved", async () => {
    localBrowser();
    answerStatus(() => Response.json({ voiceReady: true }), () => Response.json({ voiceReady: false }));
    const availability = browserVoiceAvailability(() => true);
    cleanups.push(availability.start());
    await settle();
    expect(availability.getSnapshot()).toBe(true);
    announceAiSettingsChanged();
    await settle();
    expect(availability.getSnapshot()).toBe(false);
  });

  test("window focus checks again, and a stopped availability ignores both signals", async () => {
    const window = localBrowser();
    const fetch = answerStatus(() => Response.json({ voiceReady: false }), () => Response.json({ voiceReady: true }));
    const availability = browserVoiceAvailability(() => true);
    const stop = availability.start();
    await settle();
    expect(availability.getSnapshot()).toBe(false);
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(availability.getSnapshot()).toBe(true);
    stop();
    window.dispatchEvent(new Event("focus"));
    announceAiSettingsChanged();
    await settle();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("voice availability checks", () => {
  function controlledEnvironment() {
    const probes: Array<{ resolve: (probe: VoiceProbe) => void; signal: AbortSignal }> = [];
    // Every scheduled retry's delay, and the one still pending.
    const delays: number[] = [];
    let pending: (() => void) | null = null;
    let recheck = () => {};
    const availability = createVoiceAvailability({
      later: (run, delay) => {
        delays.push(delay);
        pending = run;
        return () => { if (pending === run) pending = null; };
      },
      probe: (signal) => new Promise((resolve) => { probes.push({ resolve, signal }); }),
      watch: (callback) => { recheck = callback; return () => { recheck = () => {}; }; },
    });
    return {
      availability,
      delays,
      hasRetry: () => pending !== null,
      probes,
      recheck: () => recheck(),
      retry: () => { const run = pending; pending = null; run?.(); },
    };
  }

  test("a transient failure keeps the last answer and retries with backoff until a check answers", async () => {
    const f = controlledEnvironment();
    cleanups.push(f.availability.start());
    f.probes[0]?.resolve("ready");
    await settle();
    expect(f.availability.getSnapshot()).toBe(true);

    f.recheck();
    f.probes[1]?.resolve("failed");
    await settle();
    expect(f.availability.getSnapshot()).toBe(true);
    expect(f.delays).toEqual(VOICE_AVAILABILITY_RETRY_MS.slice(0, 1));

    f.retry();
    f.probes[2]?.resolve("failed");
    await settle();
    expect(f.delays).toEqual(VOICE_AVAILABILITY_RETRY_MS.slice(0, 2));

    f.retry();
    f.probes[3]?.resolve("unavailable");
    await settle();
    expect(f.availability.getSnapshot()).toBe(false);
    expect(f.probes).toHaveLength(4);
    expect(f.hasRetry()).toBe(false);
  });

  test("the first check failing transiently is retried and can still show the microphone", async () => {
    const f = controlledEnvironment();
    cleanups.push(f.availability.start());
    f.probes[0]?.resolve("failed");
    await settle();
    expect(f.availability.getSnapshot()).toBe(false);
    expect(f.hasRetry()).toBe(true);
    f.retry();
    f.probes[1]?.resolve("ready");
    await settle();
    expect(f.availability.getSnapshot()).toBe(true);
  });

  test("retries stop after the last backoff step; a later signal checks again", async () => {
    const f = controlledEnvironment();
    cleanups.push(f.availability.start());
    for (let index = 0; index <= VOICE_AVAILABILITY_RETRY_MS.length; index += 1) {
      f.probes[index]?.resolve("failed");
      await settle();
      f.retry();
    }
    expect(f.delays).toEqual(VOICE_AVAILABILITY_RETRY_MS);
    expect(f.hasRetry()).toBe(false);
    expect(f.probes).toHaveLength(VOICE_AVAILABILITY_RETRY_MS.length + 1);
    f.recheck();
    expect(f.probes).toHaveLength(VOICE_AVAILABILITY_RETRY_MS.length + 2);
  });

  test("a newer check supersedes an older one that answers late", async () => {
    const f = controlledEnvironment();
    cleanups.push(f.availability.start());
    f.recheck();
    expect(f.probes[0]?.signal.aborted).toBe(true);
    f.probes[1]?.resolve("ready");
    await settle();
    f.probes[0]?.resolve("unavailable");
    await settle();
    expect(f.availability.getSnapshot()).toBe(true);
  });
});
