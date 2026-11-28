// @ts-expect-error -- bun:test resolves only under the Bun runtime
import { describe, expect, it, mock } from "bun:test";
import type { ComponentProps, ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { InputGroupTextarea } from "../input-group.js";

mock.module("~icons/lucide/arrow-up", () => ({ default: () => <svg data-icon="arrow-up" /> }));
mock.module("~icons/lucide/square", () => ({ default: () => <svg data-icon="square" /> }));
const { PromptInput, PromptInputBody, PromptInputButton, PromptInputFooter, PromptInputSubmit, PromptInputTextarea, PromptInputTools } = await import("./prompt-input.js");

describe("PromptInput", () => {
  it("renders a form, named textarea, tools and a real disabled submit", () => {
    const html = renderToStaticMarkup(
      <PromptInput onSubmit={() => {}}>
        <PromptInputBody><PromptInputTextarea aria-label="Ask the assistant…" defaultValue="Question" rows={1} /></PromptInputBody>
        <PromptInputFooter>
          <PromptInputTools><PromptInputButton aria-label="Microphone">Mic</PromptInputButton></PromptInputTools>
          <PromptInputSubmit aria-label="Send" data-testid="assistant-send" disabled />
        </PromptInputFooter>
      </PromptInput>,
    );
    expect(html).toMatch(/<form[^>]*data-slot="prompt-input"/);
    expect(html).toContain('data-slot="input-group"');
    expect(html).toContain('data-slot="prompt-input-body"');
    expect(html).toContain('data-slot="prompt-input-tools"');
    expect(html).toMatch(/<textarea[^>]*aria-label="Ask the assistant…"[^>]*name="message"|<textarea[^>]*name="message"[^>]*aria-label="Ask the assistant…"/);
    expect(html).toContain("Question</textarea>");
    const send = html.match(/<button[^>]*data-testid="assistant-send"[^>]*>/)?.[0];
    expect(send).toBeDefined();
    expect(send).toContain('type="submit"');
    expect(send).toContain('disabled=""');
    const mic = html.match(/<button[^>]*aria-label="Microphone"[^>]*>/)?.[0];
    expect(mic).toContain('type="button"');
  });

  function press(options: { composing?: boolean; disabled?: boolean; fieldDisabled?: boolean; key?: string; noSubmit?: boolean; prevented?: boolean; shift?: boolean } = {}) {
    const requestSubmit = mock(() => {});
    const preventDefault = mock(() => {});
    const submit = { disabled: options.disabled ?? false };
    const element: ReactElement<ComponentProps<typeof InputGroupTextarea>> = PromptInputTextarea({});
    const handler = element.props.onKeyDown;
    expect(handler).toBeDefined();
    // Invoke the actual textarea prop without a DOM, as in the assistant's
    // SSR action tests. The fixture supplies only the event fields it reads.
    if (handler) Reflect.apply(handler, undefined, [{
      currentTarget: {
        disabled: options.fieldDisabled ?? false,
        form: {
          querySelector: (selector: string) => {
            expect(selector).toBe('button[type="submit"]');
            return options.noSubmit ? null : submit;
          },
          requestSubmit,
        },
      },
      defaultPrevented: options.prevented ?? false,
      key: options.key ?? "Enter",
      nativeEvent: { isComposing: options.composing ?? false },
      preventDefault,
      shiftKey: options.shift ?? false,
    }]);
    return { preventDefault, requestSubmit, submit };
  }

  it("Enter submits through the owning form with its submit button", () => {
    const { preventDefault, requestSubmit, submit } = press();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(requestSubmit).toHaveBeenCalledWith(submit);
  });
  it("Shift+Enter preserves a line break", () => {
    const { preventDefault, requestSubmit } = press({ shift: true });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(requestSubmit).not.toHaveBeenCalled();
  });
  it("IME composition never submits", () => {
    const { preventDefault, requestSubmit } = press({ composing: true });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(requestSubmit).not.toHaveBeenCalled();
  });
  it("ignores other keys and a consumer-prevented Enter", () => {
    expect(press({ key: "a" }).requestSubmit).not.toHaveBeenCalled();
    expect(press({ prevented: true }).requestSubmit).not.toHaveBeenCalled();
    const onKeyDown = mock(() => {});
    const element: ReactElement<ComponentProps<typeof InputGroupTextarea>> = PromptInputTextarea({ onKeyDown });
    if (element.props.onKeyDown) Reflect.apply(element.props.onKeyDown, undefined, [{ defaultPrevented: true }]);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });
  it("blocks Enter for disabled submits, disabled fields and missing submits (voice/stop)", () => {
    expect(press({ disabled: true }).requestSubmit).not.toHaveBeenCalled();
    expect(press({ fieldDisabled: true }).requestSubmit).not.toHaveBeenCalled();
    expect(press({ noSubmit: true }).requestSubmit).not.toHaveBeenCalled();
    expect(press().requestSubmit).toHaveBeenCalledTimes(1);
  });

  for (const status of ["ready", "submitted", "streaming", "error"] satisfies Array<NonNullable<ComponentProps<typeof PromptInputSubmit>["status"]>>) {
    it(`${status} renders the correct button and only running turns call onStop`, () => {
      const stopping = status === "submitted" || status === "streaming";
      const onStop = mock(() => {});
      const onClick = mock(() => {});
      const props = { onClick, onStop, status };
      const html = renderToStaticMarkup(<PromptInputSubmit {...props} />);
      expect(html).toContain(`type="${stopping ? "button" : "submit"}"`);
      expect(html).toContain(`aria-label="${stopping ? "Stop response" : "Submit"}"`);
      expect(html).toContain(`data-icon="${stopping ? "square" : "arrow-up"}"`);
      const element = PromptInputSubmit(props);
      Reflect.apply(element.props.onClick, undefined, [{ defaultPrevented: false }]);
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(onStop).toHaveBeenCalledTimes(stopping ? 1 : 0);
      Reflect.apply(element.props.onClick, undefined, [{ defaultPrevented: true }]);
      expect(onStop).toHaveBeenCalledTimes(stopping ? 1 : 0);
    });
  }
});
