import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  contentType,
  INSTALLER_ASSETS,
  INSTALLER_MANIFEST,
  installManifestBody,
  publishRelease,
  REQUIRED_FILES,
  SOURCE_ASSETS,
} from "./publish-release-r2.mjs";
import { MANIFEST_NAME } from "./source-archives.mjs";

const env = {
  R2_RELEASES_ACCESS_KEY_ID: "fixture-id",
  R2_RELEASES_SECRET_ACCESS_KEY: "fixture-secret",
  R2_RELEASES_ENDPOINT: "https://r2.example.test",
  R2_RELEASES_BUCKET: "pinar-releases",
  PINAR_RELEASES_PUBLIC_URL: "https://releases.example.test",
};
const platforms = [
  { prefix: "stable-macos-arm64", archive: "stable-macos-arm64-Pinar.app.tar.zst", hashed: (hash: string) => `stable-macos-arm64-Pinar-${hash}.app.tar.zst` },
  { prefix: "stable-win-x64", archive: "stable-win-x64-Pinar.tar.zst", hashed: (hash: string) => `stable-win-x64-Pinar-${hash}.tar.zst` },
];
function manifest(platform = platforms[0], version = "1.2.3", hash = "hash00001") {
  return { schemaVersion: 1, identifier: "dev.pinar.local", channel: "stable", version, hash,
    platform: platform.prefix.includes("macos") ? "macos" : "win", arch: platform.prefix.includes("macos") ? "arm64" : "x64",
    artifact: { file: platform.archive, extra: "preserve artifact metadata" }, extra: { preserve: true } };
}
function installerManifest(tag: string, payload: string) {
  const digest = createHash("sha256").update(payload).digest("hex");
  return `version ${tag}\n${INSTALLER_ASSETS.slice().sort().map((asset) => `${digest}  ${asset}`).join("\n")}\n`;
}
// Fixture bytes for the three corresponding-source archives and the exact
// source-manifest.json (schema pinar/source-manifest/1) that identifies them.
const SOURCE_PAYLOADS: Record<string, string> = {
  "pinar-source-bun.tar.gz": "bun-upstream-source-fixture",
  "pinar-source-webkit.tar.gz": "webkit-upstream-source-fixture",
  "pinar-source-tinycc.tar.gz": "tinycc-upstream-source-fixture",
};
const SOURCE_REPOS: Record<string, string> = {
  bun: "oven-sh/bun",
  webkit: "oven-sh/WebKit",
  tinycc: "oven-sh/tinycc",
};
function sourceManifestBody(version: string) {
  const encoder = new TextEncoder();
  return JSON.stringify({
    schema: "pinar/source-manifest/1",
    productVersion: version,
    statement: "Fixture manifest of the exact fixture bytes",
    sources: (["bun", "webkit", "tinycc"] as const).map((component) => {
      const archive = `pinar-source-${component}.tar.gz`;
      const bytes = encoder.encode(SOURCE_PAYLOADS[archive]);
      return {
        component, repo: SOURCE_REPOS[component], commit: "0".repeat(40), archive,
        bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"), members: [],
      };
    }),
  });
}
async function fixture(run: (dir: string) => Promise<void>, names = REQUIRED_FILES, version = "1.2.3", hash = "hash00001", payload = "fixture") {
  const dir = await mkdtemp(join(tmpdir(), "pinar-publish-"));
  try {
    for (const name of names) {
      const platform = platforms.find((item) => name === `${item.prefix}-update.json`);
      if (platform) {
        await writeFile(join(dir, name), JSON.stringify(manifest(platform, version, hash)));
      } else if (name === MANIFEST_NAME) {
        await writeFile(join(dir, name), sourceManifestBody(version));
      } else if (SOURCE_PAYLOADS[name]) {
        await writeFile(join(dir, name), SOURCE_PAYLOADS[name]);
      } else {
        await writeFile(join(dir, name), payload);
      }
    }
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
function store() {
  const objects = new Map<string, Uint8Array>();
  const requests: Request[] = [];
  let failKey: string | undefined;
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requests.push(request.clone());
    const key = new URL(request.url).pathname.replace(/^\/pinar-releases\//, "").replace(/^\//, "");
    if (request.method === "PUT") {
      if (key === failKey) return new Response(null, { status: 503 });
      if (request.headers.get("if-none-match") === "*" && objects.has(key)) return new Response(null, { status: 412 });
      objects.set(key, new Uint8Array(await request.arrayBuffer()));
      return new Response(null, { status: 200 });
    }
    const body = objects.get(key);
    return new Response(request.method === "HEAD" ? null : body, { status: body ? 200 : 404,
      headers: { "content-length": String(body?.byteLength ?? 0) } });
  };
  return { objects, requests, fetcher, fail: (key: string) => { failKey = key; } };
}
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const publish = (dir: string, storage: ReturnType<typeof store>, tag = "v1.2.3") => publishRelease({ tag, dir, env, fetcher: storage.fetcher, log: () => {}, sleep: async () => {} });

describe("R2 release publication", () => {
  test("refuses different bytes at an existing tag and preserves its pinned assets and latest channel", async () => {
    await fixture(async (dir) => {
      const s = store();
      await publish(dir, s);
      const before = new Map([...s.objects].map(([key, body]) => [key, new Uint8Array(body)]));
      s.requests.length = 0;
      await writeFile(join(dir, "macos-arm64-Pinar.dmg"), "different build of the same tag");
      await expect(publish(dir, s)).rejects.toThrow("Versioned asset differs: tray/v1.2.3/macos-arm64-Pinar.dmg");
      expect(s.objects).toEqual(before);
      expect(s.requests.some((request) => request.method === "PUT" && request.url.includes("/tray/latest/"))).toBe(false);
    });
  });

  test("an identical rerun accepts conditional conflicts only after origin digest verification", async () => {
    await fixture(async (dir) => {
      const s = store();
      await publish(dir, s);
      s.requests.length = 0;
      await publish(dir, s);
      const versionedPuts = s.requests.filter((request) => request.method === "PUT" && request.url.includes("/tray/v1.2.3/"));
      expect(versionedPuts.length).toBe(REQUIRED_FILES.length + 1);
      expect(versionedPuts.every((request) => request.headers.get("if-none-match") === "*")).toBe(true);
      const originReads = s.requests.filter((request) => request.method === "GET" && new URL(request.url).origin === env.R2_RELEASES_ENDPOINT);
      expect(originReads.length).toBe(REQUIRED_FILES.length + 1);
      expect(originReads.every((request) => request.headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256"))).toBe(true);
      expect(s.requests.filter((request) => request.method === "PUT" && request.url.includes("/tray/latest/")).every((request) => !request.headers.has("if-none-match"))).toBe(true);
    });
  });

  test("installManifestBody is deterministic, sorted, and byte-exact", () => {
    const digests = new Map<string, string>([
      ["macos-arm64-Pinar.dmg", "a".repeat(64)],
      ["pinar-linux-arm64", "b".repeat(64)],
      ["pinar-linux-x64", "c".repeat(64)],
      ["win-x64-Pinar-Setup.zip", "d".repeat(64)],
    ]);
    const expected = [
      "version v9.9.9",
      `${"a".repeat(64)}  macos-arm64-Pinar.dmg`,
      `${"b".repeat(64)}  pinar-linux-arm64`,
      `${"c".repeat(64)}  pinar-linux-x64`,
      `${"d".repeat(64)}  win-x64-Pinar-Setup.zip`,
      "",
    ].join("\n");
    expect(installManifestBody("v9.9.9", digests)).toBe(expected);
    expect(installManifestBody("v9.9.9", digests)).toBe(expected);
    expect(expected).not.toContain("\r");
    const missing = new Map(digests);
    missing.delete("pinar-linux-x64");
    expect(() => installManifestBody("v9.9.9", missing)).toThrow("Invalid install manifest input");
    const hostile = new Map(digests).set("pinar-linux-x64", `../${"x".repeat(64)}`);
    expect(() => installManifestBody("v9.9.9", hostile)).toThrow("Invalid install manifest input");
  });

  test("allowlists assets, preserves versioned bytes, hashes latest archives and publishes manifests last", async () => {
    await fixture(async (dir) => {
      const s = store();
      const logs: string[] = [];
      await publishRelease({ tag: "v1.2.3", dir, env, fetcher: s.fetcher, log: (line: string) => logs.push(line), sleep: async () => {} });
      const files = [...REQUIRED_FILES, "stable-macos-arm64-old.patch", "stable-win-x64-old.patch"];
      const puts = s.requests.filter((request) => request.method === "PUT");
      const heads = s.requests.filter((request) => request.method === "HEAD");
      const gets = s.requests.filter((request) => request.method === "GET");
      const versionedCount = files.length + 1; // every versioned artifact + the install manifest
      const latestCount = files.length - SOURCE_ASSETS.length + 1; // every latest object (source assets excluded, install manifest included)
      expect(puts.length).toBe(versionedCount + latestCount);
      expect(heads.length).toBe(latestCount); // one HEAD per latest object
      expect(gets.length).toBe(versionedCount + 5); // versioned digest GETs + latest GETs (2 update.json + manifest + 2 linux)
      for (const file of files) {
        const platform = platforms.find((item) => item.archive === file);
        const metadataPlatform = platforms.find((item) => `${item.prefix}-update.json` === file);
        const isSource = SOURCE_ASSETS.includes(file);
        const latestFile = platform ? platform.hashed("hash00001") : file;
        const versioned = puts.find((request) => new URL(request.url).pathname === `/pinar-releases/tray/v1.2.3/${file}`)!;
        expect(versioned).toBeDefined();
        expect(versioned.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        expect(versioned.headers.get("content-type")).toBe(contentType(file));
        expect(versioned.headers.get("authorization")).toContain("AWS4-HMAC-SHA256");
        expect(await versioned.text()).toBe(file === MANIFEST_NAME ? sourceManifestBody("1.2.3") : SOURCE_PAYLOADS[file] ?? (metadataPlatform ? JSON.stringify(manifest(metadataPlatform)) : "fixture"));
        if (isSource) {
          // versioned-only: no latest PUT and no latest object for the source assets
          expect(puts.some((request) => new URL(request.url).pathname === `/pinar-releases/tray/latest/${file}`)).toBe(false);
        } else {
          const latest = puts.find((request) => new URL(request.url).pathname === `/pinar-releases/tray/latest/${latestFile}`)!;
          expect(latest).toBeDefined();
          expect(latest.headers.get("cache-control")).toBe(file.endsWith("-update.json") ? "no-cache" : "public, max-age=300");
          expect(latest.headers.get("content-type")).toBe(contentType(file));
          expect(heads.some((request) => request.url === `${env.PINAR_RELEASES_PUBLIC_URL}/tray/latest/${latestFile}?v=v1.2.3`)).toBe(true);
        }
      }
      for (const platform of platforms) {
        expect(s.objects.has(`tray/latest/${platform.archive}`)).toBe(false);
        const original = manifest(platform);
        const rewritten = JSON.parse(text(s.objects.get(`tray/latest/${platform.prefix}-update.json`)));
        expect(rewritten).toEqual({ ...original, artifact: { ...original.artifact, file: platform.hashed(original.hash) } });
        expect(text(s.objects.get(`tray/latest/${platform.prefix}-update.json`))).toBe(JSON.stringify(rewritten));
      }
      // The install manifest: exact deterministic bytes at both prefixes, immutable
      // in versioned, no-cache in latest, and uploaded last in each prefix.
      const expectedManifest = installerManifest("v1.2.3", "fixture");
      const versionedManifest = puts.find((request) => new URL(request.url).pathname === `/pinar-releases/tray/v1.2.3/${INSTALLER_MANIFEST}`)!;
      const latestManifest = puts.find((request) => new URL(request.url).pathname === `/pinar-releases/tray/latest/${INSTALLER_MANIFEST}`)!;
      expect(await versionedManifest.text()).toBe(expectedManifest);
      expect(await latestManifest.text()).toBe(expectedManifest);
      expect(versionedManifest.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(latestManifest.headers.get("cache-control")).toBe("no-cache");
      expect(versionedManifest.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      // The whole versioned prefix (uploads AND digest verification) finishes
      // before any latest object is uploaded.
      expect(puts.slice(0, versionedCount).every((request) => request.url.includes("/tray/v1.2.3/"))).toBe(true);
      expect(puts[versionedCount - 1].url.endsWith(`/tray/v1.2.3/${INSTALLER_MANIFEST}`)).toBe(true);
      expect(puts.slice(versionedCount).every((request) => request.url.includes("/tray/latest/"))).toBe(true);
      const firstLatestPut = s.requests.findIndex((request) => request.method === "PUT" && request.url.includes("/tray/latest/"));
      expect(s.requests.slice(0, firstLatestPut).filter((request) => request.method === "GET").length).toBe(versionedCount);
      // Latest sequencing: assets first, update.json next, installer manifest last.
      const latestPuts = puts.slice(versionedCount);
      expect(latestPuts.at(-1)?.url.endsWith(`/tray/latest/${INSTALLER_MANIFEST}`)).toBe(true);
      expect(latestPuts.slice(-3, -1).every((request) => request.url.endsWith("-update.json"))).toBe(true);
      // The flow ends in read-only verification of the latest installer manifest.
      const lastRequest = s.requests.at(-1);
      expect(lastRequest.method).toBe("GET");
      expect(new URL(lastRequest.url).pathname).toBe(`/tray/latest/${INSTALLER_MANIFEST}`);
      expect(logs.filter((line) => line.startsWith("ignored ")).sort()).toEqual([
        "ignored extension.zip", "ignored pinar-linux-riscv64", "ignored stable-macos-x64-other.patch", "ignored stable-win-x64-update.json.bak",
      ]);
      expect(logs.join("\n")).not.toContain(env.R2_RELEASES_SECRET_ACCESS_KEY);
    }, [...REQUIRED_FILES, "stable-macos-arm64-old.patch", "stable-win-x64-old.patch", "extension.zip", "pinar-linux-riscv64", "stable-macos-x64-other.patch", "stable-win-x64-update.json.bak"]);
  });

  test("sets explicit content types", () => {
    expect(REQUIRED_FILES.map(contentType)).toEqual([
      "application/x-apple-diskimage", "application/octet-stream", "application/octet-stream",
      "application/zstd", "application/json", "application/zstd", "application/json", "application/zip",
      "application/octet-stream", "application/octet-stream", "application/octet-stream", "application/json",
    ]);
    expect(contentType(INSTALLER_MANIFEST)).toBe("text/plain; charset=utf-8");
    expect(contentType("stable-win-x64-old.patch")).toBe("application/octet-stream");
  });

  test("publishes a deterministic install manifest hashing the exact asset bytes at both prefixes", async () => {
    await fixture(async (dir) => {
      const payloads: Record<string, string> = {
        "macos-arm64-Pinar.dmg": "dmg-bytes",
        "pinar-linux-arm64": "arm-bytes",
        "pinar-linux-x64": "x64-bytes",
        "win-x64-Pinar-Setup.zip": "zip-bytes",
      };
      for (const [name, payload] of Object.entries(payloads)) {
        await writeFile(join(dir, name), payload);
      }
      const expected = `version v1.2.3\n${INSTALLER_ASSETS.slice().sort().map((asset) => `${createHash("sha256").update(payloads[asset]).digest("hex")}  ${asset}`).join("\n")}\n`;
      const s = store();
      await publish(dir, s);
      expect(text(s.objects.get(`tray/v1.2.3/${INSTALLER_MANIFEST}`))).toBe(expected);
      expect(text(s.objects.get(`tray/latest/${INSTALLER_MANIFEST}`))).toBe(expected);
      expect(expected).not.toContain("\r");
      expect(expected.split("\n").length).toBe(6);
      expect(expected.startsWith("version v1.2.3\n")).toBe(true);
      // The manifest never carries paths or URLs, only the four allowed basenames.
      for (const line of expected.split("\n").slice(1, -1)) {
        const match = /^([a-f0-9]{64})  ([A-Za-z0-9._-]+)$/.exec(line)!;
        expect(INSTALLER_ASSETS).toContain(match[2]);
      }
    });
  });

  for (const missing of REQUIRED_FILES) {
    test(`refuses missing ${missing} before any network effect`, async () => {
      await fixture(async (dir) => {
        const s = store();
        await expect(publish(dir, s)).rejects.toThrow(`Missing required asset: ${missing}`);
        expect(s.requests.length).toBe(0);
      }, REQUIRED_FILES.filter((file: string) => file !== missing));
    });
  }

  test("upload failure stops before touching latest", async () => {
    await fixture(async (dir) => {
      const s = store();
      s.fail("tray/v1.2.3/macos-arm64-Pinar.dmg");
      await expect(publish(dir, s)).rejects.toThrow("Upload failed");
      expect(s.requests.length).toBe(1);
      expect(s.requests[0].url).toContain("/tray/v1.2.3/");
    });
  });

  test("corrupt versioned upload is rejected before any latest object is written", async () => {
    await fixture(async (dir) => {
      const s = store();
      const delays: number[] = [];
      const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const response = await s.fetcher(request);
        if (request.method === "GET" && request.url.includes("/tray/v1.2.3/pinar-linux-x64?")) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          bytes[0] ^= 0xff; // flip one byte in transit
          return new Response(bytes, { status: 200, headers: { "content-length": String(bytes.byteLength) } });
        }
        return response;
      };
      await expect(publishRelease({ tag: "v1.2.3", dir, env, fetcher, log: () => {}, sleep: async (ms: number) => { delays.push(ms); } })).rejects.toThrow("Public verification failed: tray/v1.2.3/pinar-linux-x64");
      expect(delays).toEqual([1000, 2000, 4000, 8000, 15000]);
      expect(s.requests.filter((request) => request.method === "GET" && request.url.includes("/tray/v1.2.3/pinar-linux-x64?")).length).toBe(6);
      // The latest channel was never moved: the installer manifest advertises nothing.
      expect([...s.objects.keys()].some((key) => key.startsWith("tray/latest/"))).toBe(false);
      expect(s.requests.some((request) => request.method === "PUT" && request.url.includes("/tray/latest/"))).toBe(false);
    });
  });

  test("corrupt latest install manifest is rejected after retries", async () => {
    await fixture(async (dir) => {
      const s = store();
      let manifestGets = 0;
      const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const response = await s.fetcher(request);
        if (request.method === "GET" && new URL(request.url).pathname === `/tray/latest/${INSTALLER_MANIFEST}`) {
          manifestGets++;
          const bytes = new Uint8Array(await response.arrayBuffer());
          bytes[bytes.length - 1] = 0x30; // corrupt the trailing byte in transit
          return new Response(bytes, { status: 200 });
        }
        return response;
      };
      await expect(publishRelease({ tag: "v1.2.3", dir, env, fetcher, log: () => {}, sleep: async () => {} })).rejects.toThrow(`Public verification failed: tray/latest/${INSTALLER_MANIFEST}`);
      expect(manifestGets).toBe(6);
      // The versioned manifest is intact and digest-verified.
      expect(text(s.objects.get(`tray/v1.2.3/${INSTALLER_MANIFEST}`))).toBe(installerManifest("v1.2.3", "fixture"));
    });
  });

  for (const mode of ["length", "status", "network"] as const) {
    test(`public HEAD ${mode} failure retries then refuses success`, async () => {
      await fixture(async (dir) => {
        const s = store();
        let heads = 0;
        const delays: number[] = [];
        await expect(publishRelease({ tag: "v1.2.3", dir, env, log: () => {}, sleep: async (ms: number) => { delays.push(ms); }, fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = input instanceof Request ? input : new Request(input, init);
          if (request.method !== "HEAD") return s.fetcher(request);
          heads++;
          if (mode === "network") throw new Error("fixture offline");
          return new Response(null, { status: mode === "status" ? 404 : 200, headers: { "content-length": mode === "length" ? "8" : "7" } });
        } })).rejects.toThrow("Public verification failed");
        expect(heads).toBe(6);
        expect(delays).toEqual([1000, 2000, 4000, 8000, 15000]);
      });
    });
  }

  test("edge mismatch can recover on retry", async () => {
    await fixture(async (dir) => {
      const s = store();
      let heads = 0;
      await publishRelease({ tag: "v1.2.3", dir, env, log: () => {}, sleep: async () => {}, fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (request.method === "HEAD" && ++heads === 1) return new Response(null, { headers: { "content-length": "0" } });
        return s.fetcher(request);
      } });
      expect(heads).toBe(REQUIRED_FILES.length - 2); // every latest object (8 installer assets + install manifest; source assets excluded) + one retried
    });
  });

  test("requests identity HEAD responses so compressed manifests remain verifiable", async () => {
    await fixture(async (dir) => {
      const s = store();
      const heads: Request[] = [];
      const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (request.method === "HEAD") heads.push(request.clone());
        const manifest = new URL(request.url).pathname.endsWith("-update.json");
        // Reproduce the live edge: compressed JSON HEADs omit Content-Length unless identity is requested.
        if (manifest && request.method === "HEAD" && request.headers.get("accept-encoding") !== "identity") {
          return new Response(null, { status: 200, headers: { "content-encoding": "br" } });
        }
        return s.fetcher(request);
      };
      await publishRelease({ tag: "v1.2.3", dir, env, fetcher, log: () => {}, sleep: async () => {} });
      expect(heads.length).toBe(REQUIRED_FILES.length - 3); // every latest object (8 installer assets + install manifest; source assets excluded)
      expect(heads.every((request) => request.headers.get("accept-encoding") === "identity")).toBe(true);
      expect(s.requests.filter((request) => request.method === "GET" && request.url.includes("/tray/latest/")).length).toBe(5);
    });
  });

  for (const platform of platforms) {
    test(`${platform.prefix}: failed replacement leaves both prior manifests and payloads valid`, async () => {
      await fixture(async (oldDir) => fixture(async (newDir) => {
        const s = store();
        await publish(oldDir, s, "v1.0.0");
        const before = platforms.map((item) => text(s.objects.get(`tray/latest/${item.prefix}-update.json`)));
        s.fail(`tray/latest/${platform.hashed("newhash00002")}`);
        await expect(publish(newDir, s, "v1.0.1")).rejects.toThrow("Upload failed");
        for (const [index, item] of platforms.entries()) {
          const current = text(s.objects.get(`tray/latest/${item.prefix}-update.json`));
          expect(current).toBe(before[index]);
          const document = JSON.parse(current);
          expect(document.hash).toBe("oldhash00001");
          expect(text(s.objects.get(`tray/latest/${document.artifact.file}`))).toBe("old-release");
        }
        expect(s.requests.filter((request) => request.method === "PUT" && request.url.endsWith(platform.hashed("newhash00002"))).length).toBe(1);
      }, REQUIRED_FILES, "1.0.1", "newhash00002", "new-release"), REQUIRED_FILES, "1.0.0", "oldhash00001", "old-release");
    });
  }

  test("successful two-release transition keeps old hashes and original versioned names and manifests", async () => {
    await fixture(async (oldDir) => fixture(async (newDir) => {
      const s = store();
      await publish(oldDir, s, "v1.0.0");
      await publish(newDir, s, "v1.0.1");
      for (const platform of platforms) {
        const current = JSON.parse(text(s.objects.get(`tray/latest/${platform.prefix}-update.json`)));
        expect(current.hash).toBe("newhash00002");
        expect(current.artifact.file).toBe(platform.hashed("newhash00002"));
        expect(text(s.objects.get(`tray/latest/${current.artifact.file}`))).toBe("new-release");
        expect(text(s.objects.get(`tray/latest/${platform.hashed("oldhash00001")}`))).toBe("old-release");
        expect(s.objects.has(`tray/latest/${platform.archive}`)).toBe(false);
        expect(text(s.objects.get(`tray/v1.0.1/${platform.archive}`))).toBe("new-release");
        expect(text(s.objects.get(`tray/v1.0.1/${platform.prefix}-update.json`))).toBe(JSON.stringify(manifest(platform, "1.0.1", "newhash00002")));
      }
      // The latest installer manifest moves to the new release; the old versioned
      // manifest is preserved untouched.
      expect(text(s.objects.get(`tray/latest/${INSTALLER_MANIFEST}`))).toBe(installerManifest("v1.0.1", "new-release"));
      expect(text(s.objects.get(`tray/v1.0.1/${INSTALLER_MANIFEST}`))).toBe(installerManifest("v1.0.1", "new-release"));
      expect(text(s.objects.get(`tray/v1.0.0/${INSTALLER_MANIFEST}`))).toBe(installerManifest("v1.0.0", "old-release"));
    }, REQUIRED_FILES, "1.0.1", "newhash00002", "new-release"), REQUIRED_FILES, "1.0.0", "oldhash00001", "old-release");
  });

  for (const platform of platforms) {
    test(`${platform.prefix}: invalid manifest metadata is refused before any uploads`, async () => {
      await fixture(async (dir) => {
        const originals = manifest(platform);
        const badHashes = ["", "A123", "a".repeat(14), "../x", "a/b", "a\\b", "a:b", "a?x", "a\n", "a\u0000", 123, null];
        const badArtifacts = ["../other.tar.zst", "stable-win-x64-other.tar.zst", platform.hashed("hash00001"), `${platform.archive}\n`, "https://example.test/a.tar.zst", null];
        const invalid = ["{", "null", "[]", ...badHashes.map((hash) => JSON.stringify({ ...originals, hash })), ...badArtifacts.map((file) => JSON.stringify({ ...originals, artifact: { file } }))];
        for (const body of invalid) {
          await writeFile(join(dir, `${platform.prefix}-update.json`), body);
          const s = store();
          await expect(publish(dir, s)).rejects.toThrow("Invalid update manifest");
          expect(s.requests.length).toBe(0);
        }
        await writeFile(join(dir, `${platform.prefix}-update.json`), JSON.stringify(originals));
        const control = store();
        await publish(dir, control);
        expect(control.objects.has(`tray/latest/${platform.hashed("hash00001")}`)).toBe(true);
      });
    });
  }

  for (const platform of platforms) {
    test(`${platform.prefix}: a manifest version other than the closed tag version is refused before any upload`, async () => {
      await fixture(async (dir) => {
        const original = manifest(platform);
        const missing: Record<string, unknown> = { ...original };
        delete missing.version;
        // Each case: the other platform's manifest stays the valid 1.2.3.
        const bodies = [
          JSON.stringify({ ...original, version: "1.2.3-rc.1" }),
          JSON.stringify({ ...original, version: "1.2.4" }),
          JSON.stringify({ ...original, version: "1.2.3+build" }),
          JSON.stringify(missing),
          JSON.stringify({ ...original, version: null }),
          JSON.stringify({ ...original, version: 123 }),
        ];
        for (const body of bodies) {
          await writeFile(join(dir, `${platform.prefix}-update.json`), body);
          const s = store();
          await expect(publish(dir, s)).rejects.toBeInstanceOf(Error);
          expect(s.requests.length).toBe(0);
        }
        // Control: the exact tag version still publishes, preserving bytes, metadata and order.
        await writeFile(join(dir, `${platform.prefix}-update.json`), JSON.stringify(original));
        const control = store();
        await publish(dir, control);
        expect(control.objects.get(`tray/v1.2.3/${platform.prefix}-update.json`)).toEqual(new TextEncoder().encode(JSON.stringify(original)));
        expect(control.objects.get(`tray/v1.2.3/${platform.archive}`)).toEqual(new TextEncoder().encode("fixture"));
        const rewritten = JSON.parse(text(control.objects.get(`tray/latest/${platform.prefix}-update.json`)));
        expect(rewritten).toEqual({ ...original, artifact: { ...original.artifact, file: platform.hashed(original.hash) } });
        expect(text(control.objects.get(`tray/latest/${platform.hashed(original.hash)}`))).toBe("fixture");
        expect(control.objects.has(`tray/latest/${platform.archive}`)).toBe(false);
        expect(control.requests.slice(0, REQUIRED_FILES.length).every((request) => request.url.includes("/tray/v1.2.3/"))).toBe(true);
        const puts = control.requests.filter((request) => request.method === "PUT");
        expect(puts.slice(-3, -1).every((request) => request.url.endsWith("-update.json"))).toBe(true);
        expect(puts.at(-1)?.url.endsWith(`/tray/latest/${INSTALLER_MANIFEST}`)).toBe(true);
      });
    });
  }

  for (const mode of ["hash", "file", "json", "status", "network"] as const) {
    test(`manifest GET ${mode} failure is retried and rejected`, async () => {
      await fixture(async (dir) => {
        const s = store();
        let gets = 0;
        const delays: number[] = [];
        await expect(publishRelease({ tag: "v1.2.3", dir, env, log: () => {}, sleep: async (ms: number) => { delays.push(ms); }, fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = input instanceof Request ? input : new Request(input, init);
          if (request.method !== "GET") return s.fetcher(request);
          gets++;
          if (mode === "network") throw new Error("offline");
          const expected = JSON.parse(text(s.objects.get(new URL(request.url).pathname.slice(1))));
          if (mode === "hash") expected.hash = "wronghash";
          if (mode === "file") expected.artifact.file = platforms[0].archive;
          return new Response(mode === "json" ? "{" : JSON.stringify(expected), { status: mode === "status" ? 404 : 200 });
        } })).rejects.toThrow("Public verification failed");
        expect(gets).toBe(6);
        expect(delays).toEqual([1000, 2000, 4000, 8000, 15000]);
      });
    });
  }

  test("tag-qualified HEAD and manifest GET bypass a stale bare-URL edge cache across releases", async () => {
    await fixture(async (oldDir) => fixture(async (newDir) => {
      const s = store();
      await publish(oldDir, s, "v1.0.0");
      const cached = new Map(s.objects);
      let bareReads = 0;
      const reads: Request[] = [];
      const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (request.method === "PUT") return s.fetcher(request);
        reads.push(request);
        const url = new URL(request.url);
        if (!url.search) {
          bareReads++;
          const body = cached.get(url.pathname.slice(1));
          return new Response(request.method === "HEAD" ? null : body, { headers: { "content-length": String(body?.byteLength ?? 0) } });
        }
        return s.fetcher(request);
      };
      await publishRelease({ tag: "v1.0.1", dir: newDir, env, fetcher, log: () => {}, sleep: async () => {} });
      expect(bareReads).toBe(0);
      expect(reads.length).toBe(27); // 13 versioned digest GETs + 9 latest HEADs + 5 latest GETs
      expect(reads.every((request) => new URL(request.url).search === "?v=v1.0.1")).toBe(true);
      expect(reads.filter((request) => request.method === "GET").length).toBe(18);
      const dmg = `${env.PINAR_RELEASES_PUBLIC_URL}/tray/latest/macos-arm64-Pinar.dmg`;
      expect(await (await fetcher(dmg, { method: "GET" })).text()).toBe("old");
      expect(await (await fetcher(`${dmg}?v=v1.0.1`, { method: "GET" })).text()).toBe("new-release");
      const metadata = `${env.PINAR_RELEASES_PUBLIC_URL}/tray/latest/stable-macos-arm64-update.json`;
      expect((await (await fetcher(metadata, { method: "GET" })).json()).hash).toBe("oldhash00001");
      expect((await (await fetcher(`${metadata}?v=v1.0.1`, { method: "GET" })).json()).hash).toBe("newhash00002");
    }, REQUIRED_FILES, "1.0.1", "newhash00002", "new-release"), REQUIRED_FILES, "1.0.0", "oldhash00001", "old");
  });

  test("rejects hostile tags before reading or sending", async () => {
    for (const tag of ["../latest", "v1.2.3/../../latest", "v1.2.3?x", "v1.2.3\n", "v1.2.3-rc.1"]) {
      await expect(publishRelease({ tag, dir: "missing", env })).rejects.toThrow("Expected a closed release tag");
    }
  });

  test("rejects leading-zero versions and actual terminal line breaks before reading assets", async () => {
    for (const tag of ["v01.2.3", "v1.02.3", "v1.2.03", "v1.2.3\n", "v1.2.3\r", "v1.2.3\u2028", "v1.2.3\u2029"]) {
      await expect(publishRelease({ tag, dir: "missing", env })).rejects.toThrow("Expected a closed release tag");
    }
  });
});

describe("R2 release publication — corresponding-source assets", () => {
  test("refuses a wrong source-manifest product version, hash, size, or name before any PUT", async () => {
    await fixture(async (dir) => {
      const variant = (fn: (document: any) => void) => {
        const document = JSON.parse(sourceManifestBody("1.2.3"));
        fn(document);
        return JSON.stringify(document);
      };
      const bodies = [
        variant((document) => { document.productVersion = "1.2.4"; }),
        variant((document) => { document.productVersion = "v1.2.3"; }),
        variant((document) => { delete document.productVersion; }),
        variant((document) => { document.schema = "pinar/source-manifest/9"; }),
        // A Pinar source archive/name is never accepted: a fourth entry naming
        // Pinar's own repository is refused by the exact-three rule.
        variant((document) => {
          document.sources.push({ component: "pinar", repo: "djalmajr/pinar", archive: "pinar-source.tar.gz", sha256: "a".repeat(64), bytes: 1 });
        }),
        variant((document) => { document.sources = document.sources.slice(0, 2); }),
        variant((document) => { document.sources.push({ ...document.sources[0] }); }),
        variant((document) => { document.sources[0] = { ...document.sources[0], component: "pinar" }; }),
        variant((document) => { document.sources[0] = { ...document.sources[0], repo: "djalmajr/pinar" }; }),
        variant((document) => { document.sources[0] = { ...document.sources[0], archive: "pinar-source.tar.gz" }; }),
      ];
      for (const body of bodies) {
        await writeFile(join(dir, MANIFEST_NAME), body);
        const s = store();
        await expect(publish(dir, s)).rejects.toThrow("Invalid source manifest");
        expect(s.requests.length).toBe(0);
      }
      // Wrong sha256 / wrong byte size against the actual local bytes, plus a
      // malformed manifest body.
      const wrongSha = JSON.parse(sourceManifestBody("1.2.3"));
      wrongSha.sources[0].sha256 = "f".repeat(64);
      const wrongSize = JSON.parse(sourceManifestBody("1.2.3"));
      wrongSize.sources[1].bytes = wrongSize.sources[1].bytes + 1;
      for (const body of [JSON.stringify(wrongSha), JSON.stringify(wrongSize), "{ not json"]) {
        await writeFile(join(dir, MANIFEST_NAME), body);
        const s = store();
        await expect(publish(dir, s)).rejects.toThrow("Invalid source manifest");
        expect(s.requests.length).toBe(0);
      }
      // Control: the exact manifest against the exact local bytes publishes, and
      // the source assets stay out of latest.
      await writeFile(join(dir, MANIFEST_NAME), sourceManifestBody("1.2.3"));
      const control = store();
      await publish(dir, control);
      for (const file of SOURCE_ASSETS) {
        expect(control.objects.has(`tray/latest/${file}`)).toBe(false);
      }
    });
  });

  test("source assets publish only under the tag prefix and stay out of the mutable latest channel", async () => {
    await fixture(async (dir) => {
      const s = store();
      await publish(dir, s);
      for (const file of SOURCE_ASSETS) {
        const expected = file === MANIFEST_NAME ? sourceManifestBody("1.2.3") : SOURCE_PAYLOADS[file];
        expect(s.objects.get(`tray/v1.2.3/${file}`)).toEqual(new TextEncoder().encode(expected));
        const versioned = s.requests.find((request) => request.method === "PUT" && new URL(request.url).pathname === `/pinar-releases/tray/v1.2.3/${file}`);
        expect(versioned?.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        expect(s.requests.some((request) => request.method === "PUT" && new URL(request.url).pathname === `/pinar-releases/tray/latest/${file}`)).toBe(false);
      }
      expect([...s.objects.keys()].filter((key) => key.startsWith("tray/latest/")).every((key) => !key.startsWith("tray/latest/pinar-source-") && key !== `tray/latest/${MANIFEST_NAME}`)).toBe(true);
      // The strict install-manifest format is unchanged: exactly the four
      // installer assets / five LF-terminated lines, source assets excluded.
      const manifest = text(s.objects.get(`tray/latest/${INSTALLER_MANIFEST}`));
      expect(manifest.split("\n")).toHaveLength(6); // five lines + the trailing empty element
      for (const line of manifest.split("\n").slice(1, 5)) {
        expect(INSTALLER_ASSETS).toContain(line.split("  ")[1]);
      }
      expect(manifest).not.toContain("pinar-source-");
      expect(manifest).not.toContain("source-manifest.json");
    });
  });

  test("a different existing versioned source archive (412 mismatch) prevents any latest move", async () => {
    await fixture(async (dir) => {
      const s = store();
      s.objects.set("tray/v1.2.3/pinar-source-bun.tar.gz", new TextEncoder().encode("stale bytes from another build"));
      await expect(publish(dir, s)).rejects.toThrow("Versioned asset differs: tray/v1.2.3/pinar-source-bun.tar.gz");
      expect(s.requests.some((request) => request.method === "PUT" && request.url.includes("/tray/latest/"))).toBe(false);
    });
  });

  test("a matching rerun is accepted for the source assets only after authenticated origin digest parity", async () => {
    await fixture(async (dir) => {
      const s = store();
      await publish(dir, s);
      s.requests.length = 0;
      await publish(dir, s);
      const originReads = s.requests.filter((request) => request.method === "GET" && new URL(request.url).origin === env.R2_RELEASES_ENDPOINT);
      for (const file of SOURCE_ASSETS) {
        const read = originReads.find((request) => new URL(request.url).pathname === `/pinar-releases/tray/v1.2.3/${file}`);
        expect(read?.headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256")).toBe(true);
      }
      for (const file of SOURCE_ASSETS) {
        expect(s.objects.has(`tray/latest/${file}`)).toBe(false);
      }
    });
  });
});
