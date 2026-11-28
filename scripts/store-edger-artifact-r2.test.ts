import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { BUCKET, objectKeys, sha256Hex, storeEdgerArtifact, validTag } from "./store-edger-artifact-r2.mjs";

const env = {
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  PINAR_RELEASE_R2_BUCKET: BUCKET,
  PINAR_RELEASE_R2_ACCESS_KEY_ID: "test-access-key",
  PINAR_RELEASE_R2_SECRET_ACCESS_KEY: "test-secret-key",
};

// In-memory R2 that honors If-None-Match: * like the real one, and can
// corrupt reads to prove the read-back check.
function fakeR2({ corruptReads = false } = {}) {
  const objects = new Map<string, Uint8Array>();
  const calls: string[] = [];
  const fetcher = async (request: Request) => {
    const key = decodeURIComponent(new URL(request.url).pathname);
    calls.push(`${request.method} ${key}`);
    expect(request.headers.get("authorization")).toContain("AWS4-HMAC-SHA256");
    if (request.method === "PUT") {
      expect(request.headers.get("if-none-match")).toBe("*");
      if (objects.has(key)) return new Response(null, { status: 412 });
      objects.set(key, new Uint8Array(await request.arrayBuffer()));
      return new Response(null, { status: 200 });
    }
    const stored = objects.get(key);
    if (!stored) return new Response(null, { status: 404 });
    return new Response(corruptReads ? new Uint8Array([...stored, 0]) : stored, { status: 200 });
  };
  return { objects, calls, fetcher };
}

function zipFile(bytes = "PK\u0003\u0004 fake zip") {
  const dir = mkdtempSync(join(tmpdir(), "edger-r2-"));
  const file = join(dir, "pinar-edger.zip");
  writeFileSync(file, bytes);
  return file;
}

describe("store-edger-artifact-r2", () => {
  test("accepts product semver tags and refuses anything else", () => {
    for (const tag of ["v1.2.3", "v0.11.0-rc.3", "v1.0.0+build.1", "v1.0.0-rc.1+sha.abc"]) expect(validTag(tag)).toBe(true);
    for (const tag of ["1.2.3", "v1.2", "ext-v1.2.3", "v01.2.3", "v1.2.3\n", "v1.2.3/../x", "v1.2.3 ", ""]) expect(validTag(tag)).toBe(false);
  });

  test("names objects under the 90-day production prefix", () => {
    expect(objectKeys("v0.11.0-rc.3")).toEqual({
      zip: "pinar/production/90d/edger/v0.11.0-rc.3.zip",
      sha: "pinar/production/90d/edger/v0.11.0-rc.3.zip.sha256",
    });
  });

  test("stores the zip, then its sha256, each read back", async () => {
    const r2 = fakeR2();
    const file = zipFile();
    const result = await storeEdgerArtifact({ tag: "v1.2.3", file, env, fetcher: r2.fetcher, log: () => {} });
    const zipKey = `/${BUCKET}/pinar/production/90d/edger/v1.2.3.zip`;
    expect(r2.calls).toEqual([`PUT ${zipKey}`, `GET ${zipKey}`, `PUT ${zipKey}.sha256`, `GET ${zipKey}.sha256`]);
    const digest = sha256Hex(new TextEncoder().encode("PK\u0003\u0004 fake zip"));
    expect(result.sha256).toBe(digest);
    expect(new TextDecoder().decode(r2.objects.get(`${zipKey}.sha256`))).toBe(`${digest}  v1.2.3.zip\n`);
  });

  test("a rerun with the same bytes succeeds without overwriting", async () => {
    const r2 = fakeR2();
    const file = zipFile();
    await storeEdgerArtifact({ tag: "v1.2.3", file, env, fetcher: r2.fetcher, log: () => {} });
    const logs: string[] = [];
    await storeEdgerArtifact({ tag: "v1.2.3", file, env, fetcher: r2.fetcher, log: (line: string) => logs.push(line) });
    expect(logs.every((line) => line.startsWith("kept "))).toBe(true);
  });

  test("a rerun with a rebuilt zip keeps the stored zip and its sha256", async () => {
    const r2 = fakeR2();
    const first = await storeEdgerArtifact({ tag: "v1.2.3", file: zipFile("first"), env, fetcher: r2.fetcher, log: () => {} });
    const rerun = await storeEdgerArtifact({ tag: "v1.2.3", file: zipFile("rebuilt"), env, fetcher: r2.fetcher, log: () => {} });
    expect(rerun.sha256).toBe(first.sha256);
    expect(rerun.rebuilt).toBe(true);
    const zipKey = `/${BUCKET}/pinar/production/90d/edger/v1.2.3.zip`;
    expect(new TextDecoder().decode(r2.objects.get(zipKey))).toBe("first");
  });

  test("a rerun after a failed sha256 write completes it from the stored zip", async () => {
    const r2 = fakeR2();
    let failSha = true;
    const flaky = async (request: Request) => {
      if (failSha && request.method === "PUT" && request.url.endsWith(".sha256")) return new Response(null, { status: 500 });
      return r2.fetcher(request);
    };
    await expect(storeEdgerArtifact({ tag: "v1.2.3", file: zipFile("first"), env, fetcher: flaky, log: () => {} }))
      .rejects.toThrow("HTTP 500");
    failSha = false;
    const rerun = await storeEdgerArtifact({ tag: "v1.2.3", file: zipFile("rebuilt"), env, fetcher: flaky, log: () => {} });
    const zipKey = `/${BUCKET}/pinar/production/90d/edger/v1.2.3.zip`;
    const digest = sha256Hex(new TextEncoder().encode("first"));
    expect(rerun.sha256).toBe(digest);
    expect(new TextDecoder().decode(r2.objects.get(`${zipKey}.sha256`))).toBe(`${digest}  v1.2.3.zip\n`);
  });

  test("a stored sha256 that does not match the stored zip fails", async () => {
    const r2 = fakeR2();
    const zipKey = `/${BUCKET}/pinar/production/90d/edger/v1.2.3.zip`;
    r2.objects.set(zipKey, new TextEncoder().encode("first"));
    r2.objects.set(`${zipKey}.sha256`, new TextEncoder().encode(`${"0".repeat(64)}  v1.2.3.zip\n`));
    await expect(storeEdgerArtifact({ tag: "v1.2.3", file: zipFile("first"), env, fetcher: r2.fetcher, log: () => {} }))
      .rejects.toThrow("does not match the stored");
  });

  test("a read-back that differs fails", async () => {
    const r2 = fakeR2({ corruptReads: true });
    await expect(storeEdgerArtifact({ tag: "v1.2.3", file: zipFile(), env, fetcher: r2.fetcher, log: () => {} }))
      .rejects.toThrow("Read-back of");
  });

  test("an upload error fails before the sha256 is written", async () => {
    const calls: string[] = [];
    const fetcher = async (request: Request) => {
      calls.push(request.method);
      return new Response(null, { status: 403 });
    };
    await expect(storeEdgerArtifact({ tag: "v1.2.3", file: zipFile(), env, fetcher, log: () => {} }))
      .rejects.toThrow("HTTP 403");
    expect(calls).toEqual(["PUT"]);
  });

  test("refuses another bucket, a bad account id, missing keys and an empty zip", async () => {
    const r2 = fakeR2();
    const run = (overrides: Record<string, string>, file = zipFile()) =>
      storeEdgerArtifact({ tag: "v1.2.3", file, env: { ...env, ...overrides }, fetcher: r2.fetcher, log: () => {} });
    await expect(run({ PINAR_RELEASE_R2_BUCKET: "pinar-releases" })).rejects.toThrow("must be zomme-pinar-release-prd");
    await expect(run({ CLOUDFLARE_ACCOUNT_ID: "nope" })).rejects.toThrow("32 hex digits");
    await expect(run({ PINAR_RELEASE_R2_SECRET_ACCESS_KEY: "" })).rejects.toThrow("are required");
    await expect(run({}, zipFile(""))).rejects.toThrow("empty");
    expect(r2.calls).toEqual([]);
  });
});
