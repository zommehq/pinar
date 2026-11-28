// The per-request runtime context a server entry hands to TanStack Start
// (`handler(request, { context })`), which the API route passes on to the
// cloud API. The Worker entry fills `waitUntil` from its ExecutionContext;
// a runtime without one (EdgeR, the local server) leaves it out.
export interface PinarRequestContext {
  waitUntil?: (promise: Promise<unknown>) => void;
}

declare module "@tanstack/react-start" {
  interface Register {
    server: {
      requestContext: PinarRequestContext;
    };
  }
}
