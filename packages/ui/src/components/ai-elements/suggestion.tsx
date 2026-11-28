// Adapted from AI Elements suggestion.tsx (https://ui.shadcn.com/docs/ai-elements/suggestion).
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.js";
import { Button } from "../button.js";

export interface SuggestionsProps extends ComponentProps<"div"> {}
export function Suggestions({ className, ...props }: SuggestionsProps) {
  return <div className={cn("flex flex-wrap items-center gap-2", className)} data-slot="suggestions" {...props} />;
}
export interface SuggestionProps extends Omit<ComponentProps<typeof Button>, "onClick"> {
  suggestion: string;
  onClick?: (suggestion: string) => void;
}
export function Suggestion({ children, className, onClick, size = "sm", suggestion, variant = "outline", ...props }: SuggestionProps) {
  return <Button className={cn("max-w-full rounded-full whitespace-normal", className)} data-slot="suggestion" size={size} type="button" variant={variant} {...props} onClick={() => onClick?.(suggestion)}>{children ?? suggestion}</Button>;
}
