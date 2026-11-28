// Adapted from AI Elements confirmation.tsx (https://ui.shadcn.com/docs/ai-elements/confirmation).
import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { cn } from "../../lib/utils.js";
import { Alert, AlertDescription } from "../alert.js";
import { Button } from "../button.js";

export type ConfirmationState = "requested" | "accepted" | "rejected";
const ConfirmationContext = createContext<ConfirmationState | null>(null);
function useConfirmation() {
  const state = useContext(ConfirmationContext);
  if (state === null) throw new Error("Confirmation components must be used within Confirmation");
  return state;
}
export interface ConfirmationProps extends ComponentProps<typeof Alert> { state: ConfirmationState }
export function Confirmation({ className, state, ...props }: ConfirmationProps) {
  return <ConfirmationContext.Provider value={state}><Alert className={cn("flex min-w-0 flex-col gap-2", className)} data-state={state} {...props} /></ConfirmationContext.Provider>;
}
export interface ConfirmationTitleProps extends ComponentProps<typeof AlertDescription> {}
export function ConfirmationTitle({ className, ...props }: ConfirmationTitleProps) {
  return <AlertDescription className={cn("inline text-foreground", className)} {...props} />;
}
export interface ConfirmationBranchProps { children?: ReactNode }
export function ConfirmationRequest({ children }: ConfirmationBranchProps) {
  return useConfirmation() === "requested" ? children : null;
}
export function ConfirmationAccepted({ children }: ConfirmationBranchProps) {
  return useConfirmation() === "accepted" ? children : null;
}
export function ConfirmationRejected({ children }: ConfirmationBranchProps) {
  return useConfirmation() === "rejected" ? children : null;
}
export interface ConfirmationActionsProps extends ComponentProps<"div"> {}
export function ConfirmationActions({ className, ...props }: ConfirmationActionsProps) {
  return <div className={cn("flex flex-wrap items-center gap-2", className)} data-slot="confirmation-actions" {...props} />;
}
export interface ConfirmationActionProps extends ComponentProps<typeof Button> {}
export function ConfirmationAction(props: ConfirmationActionProps) {
  return <Button size="sm" type="button" {...props} />;
}
