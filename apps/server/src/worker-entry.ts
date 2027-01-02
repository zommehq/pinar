import { createWorkersHandlers } from "./server/workers-entry";

type TanstackFetch = typeof import("./tanstack-server-entry")["default"]["fetch"];

let cachedTanstackFetch: TanstackFetch | null = null;

async function getTanstackFetch(): Promise<TanstackFetch> {
  if (cachedTanstackFetch) return cachedTanstackFetch;
  const { default: entry } = await import("./tanstack-server-entry");
  cachedTanstackFetch = entry.fetch;
  return cachedTanstackFetch;
}

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    cachedTanstackFetch = null;
  });
}

export default createWorkersHandlers({
  tanstackFetch: async (request, options) => (await getTanstackFetch())(request, options),
});
