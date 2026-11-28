// Adapted from AI Elements loader.tsx (https://ui.shadcn.com/docs/ai-elements/loader).
import type { ComponentProps } from "react";
import LoaderIcon from "~icons/lucide/loader-circle";
import { cn } from "../../lib/utils.js";
export interface LoaderProps extends ComponentProps<"div"> { size?: number }
export function Loader({ className, size = 16, ...props }: LoaderProps) {
  return <div className={cn("inline-flex shrink-0 items-center justify-center", className)} data-slot="loader" {...props}><LoaderIcon aria-hidden="true" className="animate-spin motion-reduce:animate-none" height={size} width={size} /></div>;
}
