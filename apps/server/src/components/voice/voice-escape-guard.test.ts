import { describe, expect, test } from "bun:test";
import { createVoiceEscapeGuard, keepOpenForVoiceEscape, type VoiceEscapeChangeDetails } from "./voice-escape-guard";
import { createVoiceRecorder, type VoiceEnvironment } from "./voice-recorder";

// Base UI's onOpenChange details: the reason, and cancel() that vetoes the change.
function changeDetails(reason: string) {
  const details: VoiceEscapeChangeDetails & { canceled: boolean } = {
    canceled: false,
    cancel: () => { details.canceled = true; },
    reason,
  };
  return details;
}

// The owner wiring of the pin dialog (WebViewer) and the assistant sheet
// (AppShell): the guard answers first, then the panel's own close.
function owner() {
  const guard = createVoiceEscapeGuard();
  const closes: boolean[] = [];
  const onOpenChange = (open: boolean, details: VoiceEscapeChangeDetails) => {
    if (keepOpenForVoiceEscape(guard, open, details)) return;
    closes.push(open);
  };
  return { closes, guard, onOpenChange };
}

function recorder() {
  const uploads: AbortSignal[] = [];
  const inserted: string[] = [];
  let stopped = () => {};
  const environment: VoiceEnvironment = {
    capture: async () => ({
      mimeType: "audio/webm",
      release: () => {},
      start: (chunk, onStopped) => { chunk(new Blob(["audio"])); stopped = onStopped; },
      stop: () => stopped(),
    }),
    every: () => () => {},
    hidden: () => () => {},
    now: () => 0,
    requestId: () => "0123456789abcdef",
    upload: (_body, signal) => { uploads.push(signal); return new Promise<Response>(() => {}); },
  };
  const voice = createVoiceRecorder(environment, () => ({
    acceptanceLabel: "Criteria",
    language: "en",
    onFinished: () => {},
    onTranscript: (text) => { inserted.push(text); },
  }));
  return { inserted, uploads, voice };
}

describe("Escape on the dialog or sheet that owns a composer", () => {
  test("while recording, Escape outside the composer only cancels the session and keeps the panel open", async () => {
    const panel = owner();
    const f = recorder();
    await f.voice.start();
    const unregister = panel.guard.register(() => f.voice.cancel());
    const escape = changeDetails("escape-key");
    panel.onOpenChange(false, escape);
    expect(escape.canceled).toBe(true);
    expect(panel.closes).toEqual([]);
    expect(f.voice.getSnapshot().phase).toBe("idle");

    // The session bar unmounts with the session: the next Escape closes.
    unregister();
    const next = changeDetails("escape-key");
    panel.onOpenChange(false, next);
    expect(next.canceled).toBe(false);
    expect(panel.closes).toEqual([false]);
  });

  test("while transcribing, Escape cancels the upload and the panel stays open", async () => {
    const panel = owner();
    const f = recorder();
    await f.voice.start();
    f.voice.stop();
    expect(f.voice.getSnapshot().phase).toBe("transcribing");
    panel.guard.register(() => f.voice.cancel());
    const escape = changeDetails("escape-key");
    panel.onOpenChange(false, escape);
    expect(escape.canceled).toBe(true);
    expect(panel.closes).toEqual([]);
    expect(f.uploads[0]?.aborted).toBe(true);
    expect(f.voice.getSnapshot().phase).toBe("idle");
    expect(f.inserted).toEqual([]);
  });

  test("an idle composer leaves Escape to the panel", () => {
    const panel = owner();
    const escape = changeDetails("escape-key");
    panel.onOpenChange(false, escape);
    expect(escape.canceled).toBe(false);
    expect(panel.closes).toEqual([false]);
  });

  test("the close button, an outside press, and opening are never vetoed", async () => {
    const panel = owner();
    const f = recorder();
    await f.voice.start();
    panel.guard.register(() => f.voice.cancel());
    const changes: Array<[boolean, string]> = [[false, "close-press"], [false, "outside-press"], [true, "trigger-press"]];
    for (const [open, reason] of changes) {
      const details = changeDetails(reason);
      panel.onOpenChange(open, details);
      expect(details.canceled).toBe(false);
    }
    expect(panel.closes).toEqual([false, false, true]);
    expect(f.voice.getSnapshot().phase).toBe("listening");
    f.voice.cancel(false);
  });
});
