import {
  cleanupOldRecords,
  reconcileBillingEntitlements,
  refundStaleAiReservations,
  sendStorageExpiryNotices,
  type CloudEnv,
} from "./server/cloud-api";
import { assistantMarginMonitor } from "./server/assistant/margin-monitor";
import { withTrustedOriginHeaders } from "./server/edger/origin-auth";
import { FREQUENT_CRON, runScheduledJobs, type ScheduledJob } from "./server/scheduled-jobs";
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

// The same jobs of the EdgeR build (edger-server-entry.ts).
const dailyJobs: ScheduledJob[] = [
  { name: "cleanupOldRecords", run: (env) => cleanupOldRecords(env, FREE_CLOUD_RETENTION_DAYS) },
  { name: "reconcileBillingEntitlements", run: (env) => reconcileBillingEntitlements(env) },
  { name: "refundStaleAiReservations", run: (env) => refundStaleAiReservations(env) },
  { name: "sendStorageExpiryNotices", run: (env) => sendStorageExpiryNotices(env) },
  { name: "assistantMarginMonitor", run: (env, now) => assistantMarginMonitor(env, now) },
];
// Every 5 minutes: a turn orphaned by a process that died gives its credits back.
const frequentJobs: ScheduledJob[] = [
  { name: "refundStaleAiReservations", run: (env) => refundStaleAiReservations(env) },
];

export default {
  // The ExecutionContext reaches the API routes as the request context: an
  // assistant turn registers its answer write and settlement with waitUntil,
  // so they finish after the client leaves (#160).
  async fetch(request: Request, source: CloudEnv, context: ExecutionContext) {
    const fetch = await getTanstackFetch();
    // Only an EdgeR installation has the secret: on Cloudflare nothing changes.
    const trusted = withTrustedOriginHeaders(request, source.CLOUDFLARE_ORIGIN_SECRET?.trim());
    return fetch(trusted, { context: { waitUntil: (promise) => context.waitUntil(promise) } });
  },
  async scheduled(controller: ScheduledController, source: CloudEnv, context: ExecutionContext) {
    const jobs = controller.cron === FREQUENT_CRON ? frequentJobs : dailyJobs;
    context.waitUntil(runScheduledJobs(jobs, workersEnv(source), new Date()));
  },
};
