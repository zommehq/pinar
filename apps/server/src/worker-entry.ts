import {
  cleanupOldRecords,
  reconcileBillingEntitlements,
  refundStaleAiReservations,
  sendStorageExpiryNotices,
  type CloudEnv,
} from "./server/cloud-api";
import { workersEnv } from "./server/workers-env";
import { FREE_CLOUD_RETENTION_DAYS } from "./lib/retention";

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

export default {
  // The ExecutionContext reaches the API routes as the request context: an
  // assistant turn registers its answer write and settlement with waitUntil,
  // so they finish after the client leaves (#160).
  async fetch(request: Request, _env: CloudEnv, context: ExecutionContext) {
    const fetch = await getTanstackFetch();
    return fetch(request, { context: { waitUntil: (promise) => context.waitUntil(promise) } });
  },
  async scheduled(_controller: ScheduledController, source: CloudEnv, context: ExecutionContext) {
    const env = workersEnv(source);
    context.waitUntil(Promise.all([
      cleanupOldRecords(env, FREE_CLOUD_RETENTION_DAYS),
      reconcileBillingEntitlements(env),
      refundStaleAiReservations(env),
      sendStorageExpiryNotices(env),
    ]));
  },
};
