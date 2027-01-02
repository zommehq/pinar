import {
  cleanupOldRecords,
  reconcileBillingEntitlements,
  refundStaleAiReservations,
  sendStorageExpiryNotices,
  type CloudEnv,
} from "./cloud-api";
import { assistantMarginMonitor } from "./assistant/margin-monitor";
import { withTrustedOriginHeaders } from "./edger/origin-auth";
import type { PinarRequestContext } from "./request-context";
import { FREQUENT_CRON, runScheduledJobs, type ScheduledJob } from "./scheduled-jobs";
import { workersEnv } from "./workers-env";
import { FREE_CLOUD_RETENTION_DAYS } from "../lib/retention";

// The same jobs of the EdgeR build (edger-server-entry.ts).
export const dailyJobs: readonly ScheduledJob[] = [
  { name: "cleanupOldRecords", run: (env) => cleanupOldRecords(env, FREE_CLOUD_RETENTION_DAYS) },
  { name: "reconcileBillingEntitlements", run: (env) => reconcileBillingEntitlements(env) },
  { name: "refundStaleAiReservations", run: (env) => refundStaleAiReservations(env) },
  { name: "sendStorageExpiryNotices", run: (env) => sendStorageExpiryNotices(env) },
  { name: "assistantMarginMonitor", run: (env, now) => assistantMarginMonitor(env, now) },
];
// Every 5 minutes: a turn orphaned by a process that died gives its credits back.
export const frequentJobs: readonly ScheduledJob[] = [
  { name: "refundStaleAiReservations", run: (env) => refundStaleAiReservations(env) },
];

type WaitUntil = Pick<ExecutionContext, "waitUntil">;

/** The handlers of the Workers entry, apart from it so that a test reaches them. */
export function createWorkersHandlers(deps: {
  daily?: readonly ScheduledJob[];
  frequent?: readonly ScheduledJob[];
  tanstackFetch: (request: Request, options: { context: PinarRequestContext }) => Promise<Response> | Response;
}) {
  const { daily = dailyJobs, frequent = frequentJobs } = deps;
  return {
    // The ExecutionContext reaches the API routes as the request context: an
    // assistant turn registers its answer write and settlement with waitUntil,
    // so they finish after the client leaves (#160).
    async fetch(request: Request, source: CloudEnv, context: WaitUntil): Promise<Response> {
      // Only an EdgeR installation has the secret: on Cloudflare nothing changes.
      const trusted = withTrustedOriginHeaders(request, source.CLOUDFLARE_ORIGIN_SECRET?.trim());
      return deps.tanstackFetch(trusted, { context: { waitUntil: (promise) => context.waitUntil(promise) } });
    },
    async scheduled(controller: Pick<ScheduledController, "cron">, source: CloudEnv, context: WaitUntil): Promise<void> {
      const jobs = controller.cron === FREQUENT_CRON ? frequent : daily;
      context.waitUntil(runScheduledJobs(jobs, workersEnv(source), new Date()));
    },
  };
}
