import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CloudEnv } from "./cloud-api";
import { workersEnv } from "./workers-env";

const HTTP = {
  AI_API_KEY: "ai-key",
  AI_BASE_URL: "https://ai.example.invalid/v1",
  AI_MODEL: "chat",
  AI_TRANSCRIPTION_MODEL: "stt",
  CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
  CLOUDFLARE_EMAIL_API_TOKEN: "email-token",
  S3_ACCESS_KEY_ID: "id",
  S3_BUCKET: "bucket",
  S3_ENDPOINT: "https://s3.example.invalid",
  S3_SECRET_ACCESS_KEY: "secret",
};
const source = (fields: Record<string, unknown>) => fields as CloudEnv;

describe("workersEnv", () => {
  test("a binding wins over the variables, even over incomplete ones", () => {
    const bindings = { AI: { run() {} }, DB: {}, EMAIL: { send() {} }, PINAR_BUCKET: { get() {} } };
    const broken = { AI_BASE_URL: HTTP.AI_BASE_URL, CLOUDFLARE_ACCOUNT_ID: "wrong", S3_BUCKET: "bucket" };
    for (const variables of [{}, HTTP, broken]) {
      const env = workersEnv(source({ ...variables, ...bindings })) as Record<string, unknown>;
      for (const [name, binding] of Object.entries(bindings)) assert.equal(env[name], binding, name);
    }
  });

  test("without bindings each service goes over HTTP with its own credential", async () => {
    const calls: Request[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      calls.push(request);
      if (request.url.startsWith(HTTP.AI_BASE_URL)) {
        return Response.json({ choices: [{ message: { content: "ok" } }] });
      }
      if (request.url.startsWith(HTTP.S3_ENDPOINT)) return new Response("image");
      return Response.json({ success: true, errors: [], messages: [], result: { delivered: ["a@b.test"], permanent_bounces: [], queued: [] } });
    }) as typeof fetch;
    try {
      const database = {};
      const env = workersEnv(source({ ...HTTP, DB: database }));
      assert.equal(env.DB, database);
      const object = await env.PINAR_BUCKET!.get("shots/a.png");
      assert.equal(await new Response(object!.body).text(), "image");
      await env.EMAIL!.send({ from: "noreply@pinar.test", html: "<p>x</p>", subject: "x", text: "x", to: "a@b.test" });
      await env.AI!.run("any" as never, { messages: [{ content: "x", role: "user" }] } as never);
    } finally {
      globalThis.fetch = original;
    }
    const [bucket, email, ai] = calls;
    assert.equal(calls.length, 3);
    assert.match(bucket!.url, /^https:\/\/s3\.example\.invalid\/bucket\/shots\/a\.png$/);
    assert.match(bucket!.headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256 Credential=id\//);
    assert.ok(email!.url.includes(HTTP.CLOUDFLARE_ACCOUNT_ID));
    assert.equal(email!.headers.get("authorization"), "Bearer email-token");
    assert.ok(ai!.url.startsWith(HTTP.AI_BASE_URL));
    assert.equal(ai!.headers.get("authorization"), "Bearer ai-key");
  });

  test("a service with no binding and no variable is absent, and a partial group is an error", () => {
    const env = workersEnv(source({}));
    assert.deepEqual([env.AI, env.EMAIL, env.PINAR_BUCKET], [undefined, undefined, undefined]);
    assert.throws(
      () => workersEnv(source({ S3_BUCKET: "bucket" })),
      /^Error: incomplete S3 configuration: missing S3_ACCESS_KEY_ID, S3_ENDPOINT, S3_SECRET_ACCESS_KEY$/,
    );
  });
});
