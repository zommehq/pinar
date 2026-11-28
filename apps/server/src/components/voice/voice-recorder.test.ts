import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createVoiceRecorder, voiceError, type VoiceCapture, type VoiceEnvironment, type VoiceOptions } from "./voice-recorder";
import { formatVoiceComment } from "./format-voice-comment";
import { browserVoiceEnvironment, voiceBrowserSupported } from "./useVoiceRecorder";
import { probeVoice } from "./voice-availability";

const cleanups: Array<() => void> = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((cleanup) => cleanup()); });

function fixture() {
  let time = 0;
  let tick = () => {};
  let hidden = () => {};
  let chunk: (value: Blob) => void = () => {};
  let stopped = () => {};
  let resolve: (value: Response) => void = () => {};
  let parsed: () => void = () => {};
  const responseConsumed = new Promise<void>((accept) => { parsed = accept; });
  class ControlledResponse extends Response {
    override async json(): Promise<unknown> {
      const data: unknown = await super.json();
      // Resolve only after the recorder's await continuation has run.
      queueMicrotask(() => queueMicrotask(parsed));
      return data;
    }
  }
  const pending = new Promise<Response>((accept) => { resolve = accept; });
  const events: string[] = [];
  const inserted: string[] = [];
  const uploads: Array<{ body: FormData; signal: AbortSignal }> = [];
  const capture: VoiceCapture = {
    mimeType: "audio/webm;codecs=opus",
    stream: { getTracks: () => [] } as unknown as MediaStream,
    release: () => { events.push("release"); },
    start: (onChunk, onStop) => { chunk = onChunk; stopped = onStop; events.push("start"); },
    stop: () => { events.push("stop"); },
  };
  const environment: VoiceEnvironment = {
    capture: async () => capture,
    every: (callback) => { tick = callback; return () => { tick = () => {}; }; },
    hidden: (callback) => { hidden = callback; return () => { hidden = () => {}; }; },
    now: () => time,
    requestId: () => "0123456789abcdef0123456789abcdef",
    upload: (body, signal) => { events.push("upload"); uploads.push({ body, signal }); return pending; },
  };
  const options: VoiceOptions = {
    acceptanceLabel: "Criteria",
    language: "pt",
    onFinished: () => { events.push("finished"); },
    onTranscript: (text) => { inserted.push(text); },
  };
  const recorder = createVoiceRecorder(environment, () => options);
  cleanups.push(() => recorder.cancel(false));
  return {
    capture, environment, events, inserted, recorder, uploads,
    advance: (seconds: number) => { time = seconds * 1000; tick(); },
    hide: () => hidden(),
    deliver: (audio = new Blob(["audio"])) => { chunk(audio); stopped(); },
    responseConsumed,
    reply: (body: unknown, status = 200) => resolve(new ControlledResponse(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })),
  };
}

function idle(recorder: ReturnType<typeof createVoiceRecorder>) {
  return new Promise<void>((resolve) => {
    const unsubscribe = recorder.subscribe(() => {
      if (recorder.getSnapshot().phase === "idle") { unsubscribe(); resolve(); }
    });
    cleanups.push(unsubscribe);
  });
}

const result = { result: { acceptanceCriteria: ["Check it"], comment: "Fix it", transcript: "Fix it", detectedLanguage: "pt" } };

describe("voice recorder", () => {
  test("start → stop inserts formatted text and repeated stop uploads once", async () => {
    // Arrange
    const f = fixture();
    await f.recorder.start();
    expect(f.recorder.getSnapshot().phase).toBe("listening");
    // Act
    f.advance(3);
    f.recorder.stop();
    f.recorder.stop();
    f.deliver();
    f.deliver();
    const finished = idle(f.recorder);
    f.reply(result);
    await finished;
    // Assert
    expect(f.uploads).toHaveLength(1);
    expect(f.uploads[0]?.body.get("durationSeconds")).toBe("3");
    expect(f.uploads[0]?.body.get("language")).toBe("pt");
    expect(f.uploads[0]?.body.get("requestId")).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(f.uploads[0]?.body.get("audio")).toBeInstanceOf(Blob);
    expect(f.events.indexOf("release")).toBeLessThan(f.events.indexOf("upload"));
    expect(f.events.filter((event) => event === "stop")).toHaveLength(1);
    expect(f.inserted).toEqual(["Fix it\n\nCriteria:\n- Check it"]);
    expect(f.recorder.getSnapshot().error).toBeNull();
  });

  test("cancel during transcription aborts and a late response never inserts", async () => {
    const f = fixture();
    await f.recorder.start();
    f.recorder.stop();
    f.deliver();
    expect(f.recorder.getSnapshot().phase).toBe("transcribing");
    f.recorder.cancel();
    expect(f.uploads[0]?.signal.aborted).toBe(true);
    f.reply(result);
    // The upload deliberately ignores abort; wait for its controlled parser.
    await f.responseConsumed;
    expect(f.inserted).toEqual([]);
    expect(f.recorder.getSnapshot().phase).toBe("idle");
    expect(f.events.filter((event) => event === "finished")).toHaveLength(1);
  });

  test("publishes the capture stream for the meter and clears it on cancel, stop and finish", async () => {
    const f = fixture();
    expect(f.recorder.getSnapshot().stream ?? null).toBeNull();
    await f.recorder.start();
    expect(f.recorder.getSnapshot().stream).toBe(f.capture.stream);
    f.recorder.cancel();
    expect(f.recorder.getSnapshot().stream ?? null).toBeNull();
    await f.recorder.start();
    f.recorder.stop();
    expect(f.recorder.getSnapshot().phase).toBe("transcribing");
    expect(f.recorder.getSnapshot().stream ?? null).toBeNull();
    f.deliver();
    const finished = idle(f.recorder);
    f.reply(result);
    await finished;
    expect(f.recorder.getSnapshot().stream ?? null).toBeNull();
  });

  test("auto-stop at 120 seconds keeps the multipart duration bounded", async () => {
    const f = fixture();
    await f.recorder.start();
    f.advance(119);
    expect(f.recorder.getSnapshot().phase).toBe("listening");
    f.advance(120);
    expect(f.recorder.getSnapshot().phase).toBe("transcribing");
    f.deliver();
    expect(f.uploads[0]?.body.get("durationSeconds")).toBe("120");
    const finished = idle(f.recorder);
    f.reply(result);
    await finished;
  });

  test("hiding the page stops recording", async () => {
    const f = fixture();
    await f.recorder.start();
    f.hide();
    expect(f.recorder.getSnapshot().phase).toBe("transcribing");
    expect(f.events).toContain("release");
    f.deliver();
    const finished = idle(f.recorder);
    f.reply(result);
    await finished;
  });

  test("cancel while permission is pending releases late tracks without starting", async () => {
    const f = fixture();
    let acquire: (capture: VoiceCapture) => void = () => {};
    f.environment.capture = () => new Promise((resolve) => { acquire = resolve; });
    const starting = f.recorder.start();
    f.recorder.cancel();
    acquire(f.capture);
    await starting;
    expect(f.events).toEqual(["finished", "release"]);
    expect(f.uploads).toEqual([]);
  });

  for (const [name, expected] of [["NotAllowedError", "voice.errorPermission"], ["NotFoundError", "voice.errorMicrophone"], ["OtherError", "voice.errorGeneric"]]) {
    test(`capture error ${name} maps without inserting`, async () => {
      const f = fixture();
      f.environment.capture = async () => { const error = new Error("capture"); error.name = name ?? ""; throw error; };
      await f.recorder.start();
      expect(f.recorder.getSnapshot().error).toBe(expected);
      expect(f.inserted).toEqual([]);
    });
  }

  const endpointErrors = [
    { code: "ai_unavailable", expected: "voice.errorUnavailable" },
    { code: "insufficient_ai_credits", expected: "voice.errorCredits" },
    { code: "ai_requires_paid", expected: "voice.errorCredits" },
    { code: "invalid_audio", expected: "voice.errorAudio" },
    { code: "unsupported_audio", expected: "voice.errorAudio" },
    { code: "invalid_audio_duration", expected: "voice.errorAudio" },
    { code: "invalid_ai_response", expected: "voice.errorAudio" },
    { code: "other", expected: "voice.errorGeneric" },
  ];
  for (const { code, expected } of endpointErrors) {
    test(`endpoint error ${code} maps without inserting`, async () => {
      const f = fixture();
      await f.recorder.start();
      f.recorder.stop();
      f.deliver();
      const finished = idle(f.recorder);
      f.reply({ code }, 400);
      await finished;
      expect(f.recorder.getSnapshot().error).toBe(expected);
      expect(f.inserted).toEqual([]);
    });
  }

  test("503 without a code is unavailable", () => {
    expect(voiceError(503, null)).toBe("voice.errorUnavailable");
  });

  test("upload transport failure returns to idle without inserting", async () => {
    const f = fixture();
    f.environment.upload = async () => { throw new Error("offline"); };
    await f.recorder.start();
    f.recorder.stop();
    const finished = idle(f.recorder);
    f.deliver();
    await finished;
    expect(f.recorder.getSnapshot().error).toBe("voice.errorGeneric");
    expect(f.inserted).toEqual([]);
  });

  test("empty audio is rejected before upload", async () => {
    const f = fixture();
    await f.recorder.start();
    f.recorder.stop();
    f.deliver(new Blob());
    expect(f.recorder.getSnapshot().error).toBe("voice.errorAudio");
    expect(f.uploads).toEqual([]);
    expect(f.inserted).toEqual([]);
  });

  test("a malformed response rejects the whole result, including mixed criteria", async () => {
    const f = fixture();
    await f.recorder.start();
    f.recorder.stop();
    f.deliver();
    const finished = idle(f.recorder);
    f.reply({ result: { ...result.result, acceptanceCriteria: ["valid", 42] } });
    await finished;
    expect(f.recorder.getSnapshot().error).toBe("voice.errorAudio");
    expect(f.inserted).toEqual([]);
  });
});

describe("voice formatting and availability", () => {
  test("formatting matches extension with and without criteria and caps at eight", () => {
    expect(formatVoiceComment({ comment: "  Fix it  " }, "Criteria")).toBe("Fix it");
    expect(formatVoiceComment({ comment: "Fix", acceptanceCriteria: [" A ", "", null, "B"] }, "Criteria")).toBe("Fix\n\nCriteria:\n- A\n- B");
    const text = formatVoiceComment({ comment: "Fix", acceptanceCriteria: Array.from({ length: 10 }, (_, i) => String(i)) }, "Criteria");
    expect(text.split("\n- ")).toHaveLength(9);
  });

  test("local requires voiceReady true, cloud requires a session and browser support", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ voiceReady: false }));
    cleanups.push(() => fetch.mockRestore());
    const signal = new AbortController().signal;
    expect(await probeVoice("local", true, true, signal)).toBe("unavailable");
    fetch.mockResolvedValue(Response.json({ voiceReady: true }));
    expect(await probeVoice("local", false, true, signal)).toBe("ready");
    expect(await probeVoice("cloud", false, true, signal)).toBe("unavailable");
    expect(await probeVoice("cloud", true, true, signal)).toBe("ready");
    expect(await probeVoice("cloud", true, false, signal)).toBe("unavailable");
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockResolvedValue(Response.json({ error: "down" }, { status: 503 }));
    expect(await probeVoice("local", false, true, signal)).toBe("failed");
    fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await probeVoice("local", false, true, signal)).toBe("failed");
  });

  test("browser without MediaRecorder is unsupported", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder");
    Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: undefined });
    cleanups.push(() => { if (descriptor) Object.defineProperty(globalThis, "MediaRecorder", descriptor); else Reflect.deleteProperty(globalThis, "MediaRecorder"); });
    expect(voiceBrowserSupported()).toBe(false);
  });

  test("browser adapter requests audio and chooses the first supported recorder type", async () => {
    const savedRecorder = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder");
    const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const requests: unknown[] = [];
    const types: string[] = [];
    let released = 0;
    let instance: FakeMediaRecorder | null = null;
    class FakeMediaRecorder {
      static isTypeSupported = (type: string) => type === "audio/webm";
      mimeType = "audio/webm";
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_stream: unknown, options?: { mimeType: string }) { types.push(options?.mimeType ?? ""); instance = this; }
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["audio"]) }); this.onstop?.(); }
    }
    Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: FakeMediaRecorder });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async (constraints: unknown) => { requests.push(constraints); return { getTracks: () => [{ stop: () => { released++; } }] }; } } } });
    cleanups.push(() => {
      if (savedRecorder) Object.defineProperty(globalThis, "MediaRecorder", savedRecorder); else Reflect.deleteProperty(globalThis, "MediaRecorder");
      if (savedNavigator) Object.defineProperty(globalThis, "navigator", savedNavigator); else Reflect.deleteProperty(globalThis, "navigator");
    });
    const capture = await browserVoiceEnvironment.capture();
    cleanups.push(capture.release);
    const chunks: Blob[] = [];
    let stopped = false;
    capture.start((blob) => chunks.push(blob), () => { stopped = true; }, () => {});
    capture.stop();
    capture.release();
    expect(requests).toEqual([{ audio: true }]);
    expect(types).toEqual(["audio/webm"]);
    expect(instance).not.toBeNull();
    expect(chunks[0]?.size).toBe(5);
    expect(stopped).toBe(true);
    expect(released).toBe(1);
  });
});


test("browser upload uses the existing voice-pin multipart endpoint and abort signal", async () => {
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}));
  cleanups.push(() => fetch.mockRestore());
  const body = new FormData();
  const signal = new AbortController().signal;
  await browserVoiceEnvironment.upload(body, signal);
  expect(fetch).toHaveBeenCalledWith("/api/ai/voice-pin", { body, method: "POST", signal });
});
