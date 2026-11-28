import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, mock, test } from "bun:test";
import { createVoiceRecorder, type VoiceEnvironment } from "./voice-recorder";

for (const icon of ["mic", "square", "x", "loader-circle"]) {
  mock.module(`~icons/lucide/${icon}`, () => ({ default: ({ className }: { className?: string }) => createElement("svg", { className, "data-icon": icon }) }));
}
const { cancelVoiceOnEscape, VoiceSessionBar } = await import("./VoiceSessionBar");

const voiceActions = {
  available: true,
  cancel: () => {},
  error: null,
  seconds: 7,
  start: async () => {},
  stop: () => {},
};
const t = (key: string, values?: Record<string, string | number>) => (
  key === "voice.duration" ? `${values?.seconds}s / ${values?.limit}s` : key
);

describe("the shared voice session bar", () => {
  test("shows mic, Ns / 120s, 48 live wave bars and no recording dot while listening", () => {
    const recording = renderToStaticMarkup(createElement(VoiceSessionBar, {
      t, voice: { ...voiceActions, phase: "listening" },
    }));
    expect(recording).not.toMatch(/bg-destructive[^\"]*animate-pulse/);
    expect(recording).toContain('data-icon="mic"');
    expect(recording).toContain("7s / 120s");
    expect(recording).not.toContain("0:07");
    expect(recording.indexOf('data-icon="mic"')).toBeLessThan(recording.indexOf("7s / 120s"));
    expect(recording.match(/data-testid="voice-wave-bar"/g)).toHaveLength(48);
    expect(recording).toMatch(/voice-wave-bar[^"]*bg-primary[^"]*dark:bg-sidebar-primary[^"]*motion-reduce:transition-none/);
    expect(recording).toContain("--voice-bar-opacity");
  });

  test("processing animates the wave without a mic and reduced motion disables both animations", () => {
    const transcribing = renderToStaticMarkup(createElement(VoiceSessionBar, {
      t, voice: { ...voiceActions, phase: "transcribing" },
    }));
    expect(transcribing).not.toContain('data-icon="mic"');
    expect(transcribing).not.toContain("7s / 120s");
    expect(transcribing).toContain("voice.transcribing");
    expect(transcribing.match(/data-testid="voice-wave-bar"/g)).toHaveLength(48);
    expect(transcribing).toMatch(/class="[^"]*voice-wave-bar--processing[^"]*"/);
    expect(transcribing).toContain("@keyframes pinar-voice-processing-wave");
    expect(transcribing).toContain("@media (prefers-reduced-motion: reduce)");
  });
});

describe("voice Escape handling used by both composers", () => {
  test("Escape cancels before the panel can close; other keys keep recording", async () => {
    const effects: string[] = [];
    const environment: VoiceEnvironment = {
      capture: async () => ({ mimeType: "audio/webm", release: () => { effects.push("release"); }, start: () => {}, stop: () => {} }),
      every: () => () => {}, hidden: () => () => {}, now: () => 0,
      requestId: () => "0123456789abcdef", upload: async () => { throw new Error("unexpected upload"); },
    };
    const recorder = createVoiceRecorder(environment, () => ({ acceptanceLabel: "Criteria", language: "en", onFinished: () => {}, onTranscript: () => { throw new Error("unexpected insertion"); } }));
    try {
      await recorder.start();
      const event = { key: "Tab", preventDefault: () => { effects.push("prevent"); }, stopPropagation: () => { effects.push("stopPropagation"); } };
      cancelVoiceOnEscape(event, { ...recorder.getSnapshot(), cancel: recorder.cancel });
      expect(recorder.getSnapshot().phase).toBe("listening");
      expect(effects).toEqual([]);
      event.key = "Escape";
      cancelVoiceOnEscape(event, { ...recorder.getSnapshot(), cancel: recorder.cancel });
      expect(effects).toEqual(["prevent", "stopPropagation", "release"]);
      expect(recorder.getSnapshot().phase).toBe("idle");
      effects.length = 0;
      cancelVoiceOnEscape(event, { ...recorder.getSnapshot(), cancel: recorder.cancel });
      expect(effects).toEqual([]);
      await recorder.start();
      recorder.stop();
      expect(recorder.getSnapshot().phase).toBe("transcribing");
      effects.length = 0;
      cancelVoiceOnEscape(event, { ...recorder.getSnapshot(), cancel: recorder.cancel });
      expect(effects).toEqual(["prevent", "stopPropagation", "release"]);
      expect(recorder.getSnapshot().phase).toBe("idle");
    } finally { recorder.cancel(false); }
  });
});
