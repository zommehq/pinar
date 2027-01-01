import { expect, test } from "bun:test";
import type { CloudEnv } from "./cloud-api";
import { runScheduledJobs } from "./scheduled-jobs";

const env = {} as CloudEnv;
const now = new Date("2027-01-01T03:00:00Z");

test("a job that fails, also before its promise, lets the others end and fails the cron", async () => {
  const done: string[] = [];
  const run = runScheduledJobs(
    [
      { name: "throws", run: () => { throw new Error("no env"); } },
      { name: "rejects", run: () => Promise.reject(new Error("no answer")) },
      { name: "late", run: async (_, at) => { await Bun.sleep(5); done.push(at.toISOString()); } },
    ],
    env,
    now,
  );
  await expect(run).rejects.toThrow("cron jobs failed: throws, rejects");
  expect(done).toEqual(["2027-01-01T03:00:00.000Z"]);
});

test("a cron with every job done does not fail", async () => {
  await runScheduledJobs([{ name: "ok", run: async () => 1 }], env, now);
});
