// Adapted from AI Elements shimmer.tsx (https://ui.shadcn.com/docs/ai-elements/shimmer); CSS animation replaces motion.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.js";
export interface ShimmerProps extends ComponentProps<"span"> { duration?: number }
export function Shimmer({ className, duration = 2, style, ...props }: ShimmerProps) {
  return <span className={cn("bg-linear-to-r from-muted-foreground via-foreground to-muted-foreground bg-size-[200%_100%] bg-clip-text text-transparent motion-safe:animate-[pinar-shimmer_2s_linear_infinite] motion-reduce:bg-none motion-reduce:text-muted-foreground", className)} data-slot="shimmer" style={{ animationDuration: `${duration}s`, ...style }} {...props} />;
}
