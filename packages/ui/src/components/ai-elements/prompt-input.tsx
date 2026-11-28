// Adapted from AI Elements prompt-input.tsx (https://ui.shadcn.com/docs/ai-elements/prompt-input).
// Pinar keeps text submission and delegates voice capture to its own recorder.
import type { ComponentProps } from "react";
import ArrowUpIcon from "~icons/lucide/arrow-up";
import SquareIcon from "~icons/lucide/square";
import { cn } from "../../lib/utils.js";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "../input-group.js";

export interface PromptInputProps extends Omit<ComponentProps<"form">, "onSubmit"> {
  onSubmit: (text: string) => void;
}

export function PromptInput({ children, className, onSubmit, ...props }: PromptInputProps) {
  return (
    <form
      className={cn("w-full", className)}
      data-slot="prompt-input"
      {...props}
      onSubmit={(event) => {
        event.preventDefault();
        const text = new FormData(event.currentTarget).get("message");
        onSubmit(typeof text === "string" ? text : "");
      }}
    >
      <InputGroup className="bg-muted has-disabled:opacity-100">{children}</InputGroup>
    </form>
  );
}

export interface PromptInputBodyProps extends ComponentProps<"div"> {}
export function PromptInputBody({ className, ...props }: PromptInputBodyProps) {
  return <div className={cn("contents", className)} data-slot="prompt-input-body" {...props} />;
}

export interface PromptInputTextareaProps extends ComponentProps<typeof InputGroupTextarea> {}
export function PromptInputTextarea({ onKeyDown, ...props }: PromptInputTextareaProps) {
  return (
    <InputGroupTextarea
      name="message"
      {...props}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        const form = event.currentTarget.form;
        const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
        // A stop action or a voice session must never become a text submit.
        if (!submit || submit.disabled || event.currentTarget.disabled) return;
        form?.requestSubmit(submit);
      }}
    />
  );
}

export interface PromptInputFooterProps extends Omit<ComponentProps<typeof InputGroupAddon>, "align"> {}
export function PromptInputFooter({ className, ...props }: PromptInputFooterProps) {
  return <InputGroupAddon align="block-end" className={cn("justify-end p-1.5", className)} {...props} />;
}

export interface PromptInputToolsProps extends ComponentProps<"div"> {}
export function PromptInputTools({ className, ...props }: PromptInputToolsProps) {
  return <div className={cn("flex items-center gap-2", className)} data-slot="prompt-input-tools" {...props} />;
}

export interface PromptInputButtonProps extends ComponentProps<typeof InputGroupButton> {}
export function PromptInputButton({ size = "icon-sm", ...props }: PromptInputButtonProps) {
  return <InputGroupButton size={size} {...props} />;
}

export interface PromptInputSubmitProps extends Omit<PromptInputButtonProps, "type"> {
  status?: "ready" | "submitted" | "streaming" | "error";
  onStop?: () => void;
}
export function PromptInputSubmit({ children, className, onClick, onStop, status = "ready", variant = "default", ...props }: PromptInputSubmitProps) {
  const stopping = status === "submitted" || status === "streaming";
  return (
    <PromptInputButton
      aria-label={stopping ? "Stop response" : "Submit"}
      className={cn("rounded-full data-disabled:opacity-50", className)}
      variant={variant}
      {...props}
      type={stopping ? "button" : "submit"}
      onClick={(event) => {
        onClick?.(event);
        if (stopping && !event.defaultPrevented) onStop?.();
      }}
    >
      {children ?? (stopping
        ? <SquareIcon aria-hidden="true" className="size-3.5 fill-current" />
        : <ArrowUpIcon aria-hidden="true" className="size-4" />)}
    </PromptInputButton>
  );
}
