// Adapted from AI Elements conversation.tsx (https://ui.shadcn.com/docs/ai-elements/conversation).
import type { ComponentProps, ReactNode } from "react";
import { StickToBottom, useStickToBottomContext } from "use-stick-to-bottom";
import ArrowDownIcon from "~icons/lucide/arrow-down";
import { cn } from "../../lib/utils.js";
import { Button } from "../button.js";

export interface ConversationProps extends ComponentProps<typeof StickToBottom> {}
export function Conversation({ className, ...props }: ConversationProps) {
  return <StickToBottom className={cn("relative flex min-h-0 flex-1 flex-col overflow-hidden", className)} data-slot="conversation" initial="instant" resize="smooth" role="log" {...props} />;
}
export interface ConversationContentProps extends ComponentProps<typeof StickToBottom.Content> {}
export function ConversationContent({ className, scrollClassName, ...props }: ConversationContentProps) {
  return <StickToBottom.Content className={cn("flex flex-col gap-8 p-4", className)} data-slot="conversation-content" scrollClassName={cn("min-h-0 flex-1 overflow-y-auto", scrollClassName)} {...props} />;
}
export interface ConversationEmptyStateProps extends ComponentProps<"div"> {
  title?: string;
  description?: string;
  icon?: ReactNode;
}
export function ConversationEmptyState({ children, className, description, icon, title, ...props }: ConversationEmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 p-8 text-center", className)} data-slot="conversation-empty-state" {...props}>
      {children ?? <>{icon}<div className="space-y-1"><h3 className="text-sm font-medium">{title}</h3>{description ? <p className="text-sm text-muted-foreground">{description}</p> : null}</div></>}
    </div>
  );
}
export interface ConversationScrollButtonProps extends ComponentProps<typeof Button> {}
export function ConversationScrollButton({ children, className, onClick, ...props }: ConversationScrollButtonProps) {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  return (
    <Button
      className={cn("absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full", isAtBottom && "hidden", className)}
      data-slot="conversation-scroll-button"
      hidden={isAtBottom}
      size="icon"
      type="button"
      variant="outline"
      {...props}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) void scrollToBottom();
      }}
    >
      {children ?? <ArrowDownIcon aria-hidden="true" className="size-4" />}
    </Button>
  );
}
