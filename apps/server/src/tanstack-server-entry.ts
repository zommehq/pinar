import type { Register } from "@tanstack/react-start";
import type { RequestHandler } from "@tanstack/react-start/server";

// Typed with the app's Register, so the request context (request-context.ts)
// is part of the handler's options; ReturnType of the generic
// createStartHandler would lose it.
type TanstackFetch = RequestHandler<Register>;

let cachedFetch: TanstackFetch | null = null;

async function getTanstackFetch(): Promise<TanstackFetch> {
  if (cachedFetch) return cachedFetch;
  const module = await import("@tanstack/react-start/server");
  cachedFetch = module.createStartHandler<Register>(module.defaultStreamHandler);
  return cachedFetch;
}

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    cachedFetch = null;
  });
}

const fetch = async (...args: Parameters<TanstackFetch>) => {
  const handler = await getTanstackFetch();
  return handler(...args);
};

export default { fetch };
