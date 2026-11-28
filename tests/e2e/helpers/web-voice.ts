import { expect, type Locator, type Page, type Request } from "@playwright/test";

/**
 * Voice in the web app composers without a microphone: getUserMedia returns
 * an oscillator-driven MediaStream so the live wave has a real signal,
 * MediaRecorder is a stand-in (stopping yields one small chunk), and
 * /api/ai/status reports voiceReady so the microphone shows.
 */
export async function installWebVoice(page: Page) {
  await page.addInitScript(() => {
    const signalContexts: AudioContext[] = [];
    Object.assign(window, { readWebVoiceFixture: () => signalContexts.map((context) => context.state) });
    const signalStream = async (): Promise<MediaStream> => {
      const context = new AudioContext();
      signalContexts.push(context);
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const destination = context.createMediaStreamDestination();
      oscillator.frequency.value = 440;
      gain.gain.value = 0.5;
      oscillator.connect(gain);
      gain.connect(destination);
      oscillator.start();
      await context.resume();
      let phase = 0;
      const timer = window.setInterval(() => {
        phase += 1;
        gain.gain.value = 0.08 + 0.85 * (0.5 + 0.5 * Math.sin(phase * 0.9));
      }, 60);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        window.clearInterval(timer);
        try { oscillator.stop(); } catch { /* already stopped */ }
        void context.close().catch(() => {});
      };
      for (const track of destination.stream.getTracks()) {
        track.addEventListener("ended", cleanup);
        // The recorder calls stop() directly; `ended` may never fire on a
        // locally stopped generated track. Both paths must be idempotent.
        const stop = track.stop.bind(track);
        Object.defineProperty(track, "stop", {
          configurable: true,
          value: () => { stop(); cleanup(); },
        });
      }
      return destination.stream;
    };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => signalStream() },
    });
    class FakeMediaRecorder {
      static isTypeSupported() { return true; }
      mimeType = "audio/webm";
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onerror: (() => void) | null = null;
      onstop: (() => void) | null = null;
      start() { this.state = "recording"; }
      stop() {
        if (this.state === "inactive") return;
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["voice"], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }
    Object.defineProperty(window, "MediaRecorder", { configurable: true, value: FakeMediaRecorder });
  });
  await page.route("**/api/ai/status", async (route) => {
    const response = await route.fetch().catch(() => null);
    const body: unknown = response?.ok() ? await response.json().catch(() => ({})) : {};
    await route.fulfill({ json: { ...(typeof body === "object" && body !== null ? body : {}), voiceReady: true } });
  });
}

/**
 * WCAG contrast of a wave bar composited with every ancestor background,
 * including translucent ones, down to an opaque base. Picking the first
 * opaque ancestor misses the input surface when it uses alpha.
 */
export async function waveBarContrast(bar: Locator) {
  return bar.evaluate((element) => {
    const style = getComputedStyle(element);
    const foreground = style.backgroundColor;
    const opacity = Number(style.opacity);
    const layers: string[] = [];
    for (let node = element.parentElement; node; node = node.parentElement) {
      layers.push(getComputedStyle(node).backgroundColor);
    }
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { colorSpace: "srgb" })!;
    const channel = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    const luminanceOfPixel = () => {
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => channel(value / 255));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    context.fillStyle = "white";
    context.fillRect(0, 0, 1, 1);
    for (const color of layers.reverse()) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    const [red, green, blue] = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
    const background = `rgb(${red}, ${green}, ${blue})`;
    const surface = luminanceOfPixel();
    context.globalAlpha = opacity;
    context.fillStyle = foreground;
    context.fillRect(0, 0, 1, 1);
    context.globalAlpha = 1;
    const composite = luminanceOfPixel();
    return {
      foreground, background, layers, opacity,
      ratio: (Math.max(surface, composite) + 0.05) / (Math.min(surface, composite) + 0.05),
    };
  });
}

export interface VoiceMeterLifecycle {
  meters: AudioContextState[];
  pending: number;
  signals: AudioContextState[];
  tracks: MediaStreamTrackState[];
}

/**
 * Observes the product meter only: contexts used by createMediaStreamSource
 * and meter rAF callbacks. The oscillator fixture's own contexts and frames
 * are counted separately so teardown cannot hide behind fake signal state.
 */
export async function installVoiceMeterProbe(page: Page) {
  await page.addInitScript(() => {
    const meters: AudioContext[] = [];
    const signals: AudioContext[] = [];
    const tracks: MediaStreamTrack[] = [];
    const raf = window.requestAnimationFrame.bind(window);
    const cancelRaf = window.cancelAnimationFrame.bind(window);
    const pending = new Set<number>();
    const BaseAudioContext = window.AudioContext;
    class ObservedContext extends BaseAudioContext {
      createMediaStreamSource(stream: MediaStream) {
        meters.push(this);
        tracks.push(...stream.getAudioTracks());
        return super.createMediaStreamSource(stream);
      }
      createMediaStreamDestination() {
        signals.push(this);
        return super.createMediaStreamDestination();
      }
    }
    window.AudioContext = ObservedContext;
    window.requestAnimationFrame = (callback) => {
      if (!Function.prototype.toString.call(callback).includes("getByteTimeDomainData")) return raf(callback);
      const id = raf((timestamp) => {
        pending.delete(id);
        callback(timestamp);
      });
      pending.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      pending.delete(id);
      cancelRaf(id);
    };
    Object.assign(window, {
      readVoiceMeterLifecycle: () => ({
        meters: meters.map((context) => context.state),
        pending: pending.size,
        signals: signals.map((context) => context.state),
        tracks: tracks.map((track) => track.readyState),
      }),
    });
  });
}

export async function readVoiceMeterLifecycle(page: Page): Promise<VoiceMeterLifecycle> {
  return page.evaluate(() => (window as unknown as {
    readVoiceMeterLifecycle: () => VoiceMeterLifecycle;
  }).readVoiceMeterLifecycle());
}

export async function expectVoiceMeterStopped(page: Page, stage: string) {
  const observed = await readVoiceMeterLifecycle(page);
  expect(observed.meters.length, `${stage}: product meter was not observed`).toBeGreaterThan(0);
  await expect.poll(async () => {
    const state = await readVoiceMeterLifecycle(page);
    return { live: state.meters.filter((entry) => entry !== "closed"), pending: state.pending };
  }, { timeout: 2000, message: `${stage}: product meter still running` }).toEqual({ live: [], pending: 0 });
}

export async function expectWebVoiceFixtureStopped(page: Page, stage: string) {
  const observed = await page.evaluate(() => (window as unknown as {
    readWebVoiceFixture: () => AudioContextState[];
  }).readWebVoiceFixture());
  expect(observed.length, `${stage}: fake microphone was not observed`).toBeGreaterThan(0);
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as {
    readWebVoiceFixture: () => AudioContextState[];
  }).readWebVoiceFixture())).filter((entry) => entry !== "closed"), {
    timeout: 2000,
    message: `${stage}: fake microphone context still running`,
  }).toEqual([]);
}

/**
 * Holds every transcription upload until the test answers it. failed()
 * resolves with the upload that the page aborted (a cancelled session).
 */
export async function holdVoiceUploads(page: Page) {
  const answers: Array<(transcript: string) => Promise<void>> = [];
  await page.route("**/api/ai/voice-pin", (route) => new Promise<void>((resolve) => {
    answers.push(async (transcript) => {
      await route.fulfill({
        json: { result: { acceptanceCriteria: [], comment: transcript, transcript } },
      }).catch(() => {});
      resolve();
    });
  }));
  return {
    answer: async (transcript: string) => { await answers.shift()?.(transcript); },
    failed: () => page.waitForEvent("requestfailed", (request: Request) => request.url().endsWith("/api/ai/voice-pin")),
  };
}
