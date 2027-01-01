import type { CloudEnv } from "./cloud-api";

/** The frequent cron of the Workers build. Any other one is the daily cron. */
export const FREQUENT_CRON = "*/5 * * * *";

export type ScheduledJob = { name: string; run: (env: CloudEnv, now: Date) => Promise<unknown> };

/**
 * Runs the jobs of a cron, each one to its end: a job that fails does not stop
 * the others, and the cron fails after all of them.
 */
export async function runScheduledJobs(jobs: readonly ScheduledJob[], env: CloudEnv, now: Date): Promise<void> {
  const results = await Promise.allSettled(jobs.map(async (job) => job.run(env, now)));
  const failed = jobs.filter((_, index) => results[index].status === "rejected").map((job) => job.name);
  const reasons = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  if (failed.length > 0) throw new AggregateError(reasons, `cron jobs failed: ${failed.join(", ")}`);
}
