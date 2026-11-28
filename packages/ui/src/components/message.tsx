// Copiado de zommehq/shared src/ui/components/ui/message.tsx no commit c15fd2d (os componentes de chat da Skia), adaptado aos ícones lucide e aos tokens do Pinar.
import * as React from "react";
import { Button } from "./button.js";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip.js";
import { cn } from "../lib/utils.js";

function MessageGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-group"
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
      {...props}
    />
  );
}

function Message({
  className,
  align = "start",
  ...props
}: React.ComponentProps<"div"> & { align?: "start" | "end" }) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn(
        "group/message relative flex w-full min-w-0 gap-1.5 text-sm data-[align=end]:flex-row-reverse",
        className,
      )}
      {...props}
    />
  );
}

function MessageAvatar({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-avatar"
      className={cn(
        "flex w-fit min-w-8 shrink-0 items-center justify-center self-end overflow-hidden rounded-full bg-muted group-has-data-[slot=message-footer]/message:-translate-y-8",
        className,
      )}
      {...props}
    />
  );
}

function MessageContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-content"
      className={cn(
        "flex w-full min-w-0 flex-col gap-2 wrap-break-word group-data-[align=end]/message:*:data-slot:self-end",
        className,
      )}
      {...props}
    />
  );
}

function MessageHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-header"
      className={cn(
        "flex max-w-full min-w-0 items-center px-2.5 text-xs font-medium text-muted-foreground group-has-data-[variant=ghost]/message:px-0",
        className,
      )}
      {...props}
    />
  );
}

function MessageFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="message-footer"
      className={cn(
        "flex max-w-full min-w-0 items-center px-2.5 text-xs font-medium text-muted-foreground group-has-data-[variant=ghost]/message:px-0 group-data-[align=end]/message:justify-end",
        className,
      )}
      {...props}
    />
  );
}

export { Message, MessageAvatar, MessageContent, MessageFooter, MessageGroup, MessageHeader };

// Adapted from AI Elements message.tsx (https://ui.shadcn.com/docs/ai-elements/message), using Base UI render composition.
export interface MessageActionsProps extends React.ComponentProps<"div"> {}
export function MessageActions({ className, ...props }: MessageActionsProps) {
  return <div className={cn("flex items-center gap-1", className)} data-slot="message-actions" {...props} />;
}
export interface MessageActionProps extends React.ComponentProps<typeof Button> {
  label?: string;
  tooltip?: string;
}
export function MessageAction({ children, label, size = "icon-sm", tooltip, variant = "ghost", ...props }: MessageActionProps) {
  const button = <Button aria-label={label ?? tooltip} size={size} type="button" variant={variant} {...props}>{children}<span className="sr-only">{label ?? tooltip}</span></Button>;
  return tooltip ? <TooltipProvider><Tooltip><TooltipTrigger render={button} /><TooltipContent>{tooltip}</TooltipContent></Tooltip></TooltipProvider> : button;
}
