/** A live executor knows which items it never called. A receipt-only crash
 * recovery cannot reconstruct that proof and must keep missing items unknown. */
export class AssistantBatchInterruptedError extends Error {
  constructor(readonly original: unknown, readonly refusedIds: string[], readonly notAttemptedIds: string[]) {
    super("Assistant batch interrupted");
    this.name = "AssistantBatchInterruptedError";
  }
}
