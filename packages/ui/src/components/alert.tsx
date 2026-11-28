// Adapted from shadcn base-nova alert (https://ui.shadcn.com/docs/components/alert).
import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils.js";

const alertVariants = cva("relative grid w-full gap-y-1 rounded-lg border px-4 py-3 text-sm has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4", {
  variants: { variant: { default: "bg-card text-card-foreground", destructive: "bg-card text-destructive [&_[data-slot=alert-description]]:text-destructive/90" } },
  defaultVariants: { variant: "default" },
});
export interface AlertProps extends ComponentProps<"div">, VariantProps<typeof alertVariants> {}
export function Alert({ className, variant, ...props }: AlertProps) {
  return <div className={cn(alertVariants({ variant }), className)} data-slot="alert" role="alert" {...props} />;
}
export interface AlertTitleProps extends ComponentProps<"div"> {}
export function AlertTitle({ className, ...props }: AlertTitleProps) {
  return <div className={cn("col-start-2 font-medium tracking-tight", className)} data-slot="alert-title" {...props} />;
}
export interface AlertDescriptionProps extends ComponentProps<"div"> {}
export function AlertDescription({ className, ...props }: AlertDescriptionProps) {
  return <div className={cn("col-start-2 text-sm text-muted-foreground", className)} data-slot="alert-description" {...props} />;
}
