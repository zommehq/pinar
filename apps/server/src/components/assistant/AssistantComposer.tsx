import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@pinar/ui";
import { useServerI18n, type Translate } from "@/lib/i18n";
import { useVoiceRecorder } from "../voice/useVoiceRecorder";
import { cancelVoiceOnEscape, VoiceMicrophone, VoiceSessionBar } from "../voice/VoiceSessionBar";
import type { VoiceRecorder } from "../voice/voice-recorder";

const MAX_AUTO_SIZE_LINES = 6;

/**
 * A turn that starts while a voice session is active (an ask option, Try
 * again) takes over the composer: the session ends and a pending
 * transcription is discarded, so Stop response is reachable again.
 */
export function yieldVoiceToTurn(busy: boolean, voice: Pick<VoiceRecorder, "cancel" | "phase">) {
  if (busy && voice.phase !== "idle") voice.cancel();
}

// Grows with the text up to six lines, then scrolls. Shared with the
// free-text row of the step card (AssistantAskCard).
export function autosize(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  const computed = getComputedStyle(el);
  let lineHeight = parseFloat(computed.lineHeight);
  if (!Number.isFinite(lineHeight)) {
    lineHeight = 1.25 * (parseFloat(computed.fontSize) || 14);
  }
  const paddingTop = parseFloat(computed.paddingTop) || 0;
  const paddingBottom = parseFloat(computed.paddingBottom) || 0;
  const borderTop = parseFloat(computed.borderTopWidth) || 0;
  const borderBottom = parseFloat(computed.borderBottomWidth) || 0;
  const max = MAX_AUTO_SIZE_LINES * lineHeight + paddingTop + paddingBottom + borderTop + borderBottom;
  el.style.height = `${Math.min(el.scrollHeight, max)}px`;
}

export interface AssistantComposerProps {
  /** A turn is in flight: the send button becomes the stop action. */
  busy: boolean;
  voiceRecorder?: VoiceRecorder;
  t: Translate;
  onSend: (text: string) => void;
  onStop: () => void;
}

export function AssistantComposer({ busy, t, voiceRecorder, onSend, onStop }: AssistantComposerProps) {
  const [draft, setDraft] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const restoreFocus = useRef(false);
  const insertedCursor = useRef<number | null>(null);
  const { language } = useServerI18n();
  const recorder = useVoiceRecorder({
    acceptanceLabel: t("voice.acceptanceCriteria"),
    language,
    onFinished: () => { restoreFocus.current = true; },
    onTranscript: (text) => {
      const field = textareaRef.current;
      const start = field?.selectionStart ?? draft.length;
      const end = field?.selectionEnd ?? draft.length;
      setDraft((current) => `${current.slice(0, start)}${text}${current.slice(end)}`);
      insertedCursor.current = start + text.length;
    },
  });
  const voice = voiceRecorder ?? recorder;
  const voiceActive = voice.phase !== "idle";
  // A running turn always shows Stop response, even in the render before
  // yieldVoiceToTurn has ended the session.
  const voiceBar = voiceActive && !busy;
  const canSend = !busy && !voiceActive && draft.trim().length > 0;
  useEffect(() => {
    yieldVoiceToTurn(busy, voice);
  }, [busy, voice.phase]);
  useEffect(() => {
    if (voice.phase !== "idle" || !restoreFocus.current) return;
    restoreFocus.current = false;
    textareaRef.current?.focus();
    if (insertedCursor.current !== null) {
      textareaRef.current?.setSelectionRange(insertedCursor.current, insertedCursor.current);
      insertedCursor.current = null;
    }
  }, [voice.phase]);

  function submit(value: string) {
    const text = value.trim();
    if (!text || busy || voiceActive) return;
    setDraft("");
    onSend(text);
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    setDraft(event.target.value);
    autosize(event.target);
  }

  // Re-autosizes after the draft resets (e.g. a sent message). The element
  // is controlled, so the height follows the state, not a manual write.
  useEffect(() => {
    if (textareaRef.current) autosize(textareaRef.current);
  }, [draft]);

  // The Skia's composer (skedly skia-composer.tsx): the field and its
  // actions in one InputGroup, with icon buttons that say what they do in
  // the tooltip and the aria-label. While a turn runs only the field fades:
  // Stop stays active and must not look disabled.
  return (
    <div className="shrink-0 px-4 pt-2 pb-3" onKeyDownCapture={(event) => cancelVoiceOnEscape(event, voice)}>
      <PromptInput onSubmit={submit}>
        <PromptInputBody>
          <PromptInputTextarea
            aria-label={t("assistant.placeholder")}
            className="min-h-10 flex-none overflow-y-auto px-3 py-2 text-sm placeholder:text-foreground/60"
            disabled={busy || voiceActive}
            placeholder={t("assistant.placeholder")}
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={handleChange}
          />
        </PromptInputBody>
        <PromptInputFooter>
          {voiceBar ? (
            <VoiceSessionBar t={t} voice={voice} />
          ) : (
            <>
              <PromptInputTools>
                <VoiceMicrophone disabled={busy} t={t} voice={voice} />
              </PromptInputTools>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <PromptInputSubmit
                      aria-label={t(busy ? "assistant.stop" : "assistant.send")}
                      data-testid={busy ? "assistant-stop" : "assistant-send"}
                      disabled={!busy && !canSend}
                      status={busy ? "streaming" : "ready"}
                      onStop={onStop}
                    />
                  }
                />
                <TooltipContent>{t(busy ? "assistant.stop" : "assistant.send")}</TooltipContent>
              </Tooltip>
            </>
          )}
        </PromptInputFooter>
      </PromptInput>
      {voice.error ? <p className="text-sm text-destructive" role="alert">{t(voice.error)}</p> : null}
    </div>
  );
}
