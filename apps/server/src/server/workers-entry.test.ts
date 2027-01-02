import { describe, expect, test } from "bun:test";
import type { CloudEnv } from "./cloud-api";
import type { ScheduledJob } from "./scheduled-jobs";
import { createWorkersHandlers, dailyJobs, frequentJobs } from "./workers-entry";

const source = (fields: Record<string, unknown> = {}) => fields as CloudEnv;
const names = (jobs: readonly ScheduledJob[]) => jobs.map((job) => job.name);

function setup(fail?: string) {
  const ran: string[] = [];
  const envs: CloudEnv[] = [];
  const seen: Request[] = [];
  const waited: Promise<unknown>[] = [];
  const job = (name: string): ScheduledJob => ({
    name,
    run: async (env) => {
      ran.push(name);
      envs.push(env);
      if (name === fail) throw new Error("no answer");
    },
  });
  const handlers = createWorkersHandlers({
    daily: [job("daily-1"), job("daily-2")],
    frequent: [job("frequent")],
    tanstackFetch: async (request, { context }) => {
      seen.push(request);
      context.waitUntil?.(Promise.resolve("after the answer"));
      return new Response("app");
    },
  });
  return { context: { waitUntil: (promise: Promise<unknown>) => void waited.push(promise) }, envs, handlers, ran, seen, waited };
}

describe("the crons of the Workers entry", () => {
  test("has the jobs of the EdgeR build", () => {
    expect(names(dailyJobs)).toEqual([
      "cleanupOldRecords",
      "reconcileBillingEntitlements",
      "refundStaleAiReservations",
      "sendStorageExpiryNotices",
      "assistantMarginMonitor",
    ]);
    expect(names(frequentJobs)).toEqual(["refundStaleAiReservations"]);
  });

  test.each([["0 3 * * *", ["daily-1", "daily-2"]], ["*/5 * * * *", ["frequent"]]] as const)("%s runs its own list", async (cron, jobs) => {
    const { context, envs, handlers, ran, waited } = setup();
    await handlers.scheduled({ cron }, source({ S3_ACCESS_KEY_ID: "id", S3_BUCKET: "b", S3_ENDPOINT: "https://s3.example.invalid", S3_SECRET_ACCESS_KEY: "k" }), context);
    await Promise.all(waited);
    expect(waited).toHaveLength(1);
    expect(ran).toEqual([...jobs]);
    // A job gets the services over HTTP, as a request does.
    expect(envs.every((env) => env.PINAR_BUCKET !== undefined)).toBe(true);
  });

  test("a job that fails makes the cron fail", async () => {
    const { context, handlers, ran, waited } = setup("daily-1");
    await handlers.scheduled({ cron: "0 3 * * *" }, source(), context);
    await expect(waited[0]!).rejects.toThrow("cron jobs failed: daily-1");
    expect(ran).toEqual(["daily-1", "daily-2"]);
  });
});

describe("a request on the Workers entry", () => {
  const request = (auth?: string) => new Request("https://pinar.test/api/x", {
    body: "text",
    headers: { "cf-connecting-ip": "192.0.2.1", "cf-ipcountry": "BR", "user-agent": "agent", ...(auth === undefined ? {} : { "x-pinar-origin-auth": auth }) },
    method: "POST",
  });

  test.each([undefined, "", "  "])("with the secret %p, as on Cloudflare, it is the same request", async (secret) => {
    const { context, handlers, seen, waited } = setup();
    const sent = request("anything");
    const response = await handlers.fetch(sent, source({ CLOUDFLARE_ORIGIN_SECRET: secret }), context);
    expect(await response.text()).toBe("app");
    expect(seen[0]).toBe(sent);
    expect(await waited[0]).toBe("after the answer");
  });

  test.each([[undefined, null], ["wrong", null], ["secret-of-origin", "BR"]] as const)("with a secret and the header %p the country is %p", async (auth, country) => {
    const { context, handlers, seen } = setup();
    await handlers.fetch(request(auth), source({ CLOUDFLARE_ORIGIN_SECRET: "secret-of-origin" }), context);
    const got = seen[0]!;
    expect(got.headers.get("cf-ipcountry")).toBe(country);
    expect(got.headers.get("cf-connecting-ip")).toBe(country === null ? null : "192.0.2.1");
    expect(got.headers.get("x-pinar-origin-auth")).toBeNull();
    expect([got.method, got.headers.get("user-agent"), await got.text()]).toEqual(["POST", "agent", "text"]);
  });
});
