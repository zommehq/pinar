import { useEffect, useRef, type CSSProperties } from "react";
import { InputGroupButton } from "../../../../../packages/ui/src/components/input-group.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../../../packages/ui/src/components/tooltip.tsx";
import type { Translate } from "@/lib/i18n";
import IconLoaderCircle from "~icons/lucide/loader-circle";
import IconMic from "~icons/lucide/mic";
import IconSquare from "~icons/lucide/square";
import IconX from "~icons/lucide/x";
import { useVoiceEscapeRegistration } from "./voice-escape-guard";
import type { VoiceRecorder } from "./voice-recorder";
import { MAX_VOICE_SECONDS, useVoiceWave, VOICE_WAVE_BARS } from "./voice-meter";

const voiceWaveStyles = `
  @keyframes pinar-voice-processing-wave {
    from { opacity: .35; transform: scaleY(.45); }
    to { opacity: .9; transform: scaleY(1); }
  }
  .voice-wave-bar--processing {
    animation: pinar-voice-processing-wave 900ms ease-in-out infinite alternate;
    animation-delay: calc(var(--voice-bar-index, 0) * -28ms);
  }
  @media (prefers-reduced-motion: reduce) {
    .voice-wave-bar { transition: none; }
    .voice-wave-bar--processing { animation: none; opacity: .6 !important; transform: none; }
  }
`;

interface EscapeEvent {
  key: string;
  preventDefault: () => void;
  stopPropagation: () => void;
}

export function cancelVoiceOnEscape(event: EscapeEvent, voice: Pick<VoiceRecorder, "phase" | "cancel">) {
  if (event.key !== "Escape" || voice.phase === "idle") return;
  event.preventDefault();
  event.stopPropagation();
  voice.cancel();
}

interface VoiceControlProps {
  t: Translate;
  voice: VoiceRecorder;
  /** The step card has no room for a focus tooltip over its options. */
  tooltips?: boolean;
}

interface VoiceMicrophoneProps extends VoiceControlProps {
  disabled: boolean;
}

export function VoiceMicrophone({ disabled, t, voice }: VoiceMicrophoneProps) {
  if (!voice.available) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <InputGroupButton
            aria-label={t("voice.microphone")}
            className="rounded-full"
            disabled={disabled}
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={() => { void voice.start(); }}
          />
        }
      >
        <IconMic aria-hidden="true" className="size-4" />
      </TooltipTrigger>
      <TooltipContent>{t("voice.microphone")}</TooltipContent>
    </Tooltip>
  );
}

export function VoiceSessionBar({ t, tooltips = true, voice }: VoiceControlProps) {
  const stopRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const transcribing = voice.phase === "transcribing";
  const levels = useVoiceWave(voice);
  const cancelButton = (
    <InputGroupButton
      aria-label={t("voice.cancel")}
      className="rounded-full"
      ref={cancelRef}
      size="icon-sm"
      type="button"
      variant="ghost"
      onClick={voice.cancel}
    >
      <IconX aria-hidden="true" className="size-4" />
    </InputGroupButton>
  );
  const stopButton = (
    <InputGroupButton
      aria-label={t("voice.stop")}
      className="rounded-full"
      disabled={transcribing}
      ref={stopRef}
      size="icon-sm"
      type="button"
      variant="default"
      onClick={voice.stop}
    >
      {transcribing
        ? <IconLoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        : <IconSquare aria-hidden="true" className="size-3.5 fill-current" />}
    </InputGroupButton>
  );
  const duration = t("voice.duration", { limit: MAX_VOICE_SECONDS, seconds: voice.seconds });
  // The bar is mounted exactly while a session is active: Escape on the
  // owner dialog or sheet (focus outside the composer) cancels it too.
  useVoiceEscapeRegistration(voice.cancel);

  useEffect(() => {
    (transcribing ? cancelRef : stopRef).current?.focus();
  }, [transcribing]);

  return (
    <div className="flex w-full min-w-0 items-center gap-2 pl-2" onKeyDownCapture={(event) => cancelVoiceOnEscape(event, voice)}>
      {tooltips ? (
        <Tooltip>
          <TooltipTrigger render={cancelButton} />
          <TooltipContent>{t("voice.cancel")}</TooltipContent>
        </Tooltip>
      ) : cancelButton}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="flex shrink-0 items-center gap-1 text-sm tabular-nums" data-testid="voice-duration">
          {transcribing ? null : <IconMic aria-hidden="true" className="size-4" />}
          <span aria-live="polite" role="status">
            {transcribing ? t("voice.transcribing") : duration}
          </span>
        </span>
        <span aria-hidden="true" className="flex min-w-0 flex-1 items-center overflow-hidden" data-testid="voice-wave">
          <span className="flex h-6 min-w-full items-center justify-end gap-0.5" data-testid="voice-wave-track">
            {levels.slice(0, VOICE_WAVE_BARS).map((level, index) => (
              <span
                className={`voice-wave-bar block min-w-px max-w-[3px] flex-1 rounded-[2px] bg-primary dark:bg-sidebar-primary opacity-[var(--voice-bar-opacity)] transition-[height,opacity] duration-[80ms] ease-linear motion-reduce:transition-none${transcribing ? " voice-wave-bar--processing" : ""}`}
                data-testid="voice-wave-bar"
                key={index}
                style={{
                  height: `${Math.round((3 + 12 * level) * 10) / 10}px`,
                  "--voice-bar-index": index,
                  "--voice-bar-opacity": String(0.25 + level * 0.75),
                } as CSSProperties}
              />
            ))}
          </span>
        </span>
      </span>
      <style>{voiceWaveStyles}</style>
      {tooltips ? (
        <Tooltip>
          <TooltipTrigger render={stopButton} />
          <TooltipContent>{t("voice.stop")}</TooltipContent>
        </Tooltip>
      ) : stopButton}
    </div>
  );
}
