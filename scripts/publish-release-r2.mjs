import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { ALLOWLIST, MANIFEST_NAME, MANIFEST_SCHEMA, OUTPUT_NAMES } from "./source-archives.mjs";

// Use the workspace that owns the pinned aws4fetch dependency.
const { AwsClient } = createRequire(new URL("../apps/server/package.json", import.meta.url))("aws4fetch");

export const REQUIRED_FILES = [
  "macos-arm64-Pinar.dmg",
  "pinar-linux-arm64",
  "pinar-linux-x64",
  "stable-macos-arm64-Pinar.app.tar.zst",
  "stable-macos-arm64-update.json",
  "stable-win-x64-Pinar.tar.zst",
  "stable-win-x64-update.json",
  "win-x64-Pinar-Setup.zip",
  // The four corresponding-source assets built by scripts/source-archives.mjs:
  // the three public upstream source archives plus the source-manifest.json
  // that identifies exactly those three. They publish ONLY under the
  // immutable tag prefix (see SOURCE_ASSETS).
  ...OUTPUT_NAMES,
];

// The four corresponding-source assets never enter the mutable latest channel.
export const SOURCE_ASSETS = [...OUTPUT_NAMES];

// Plain-text install manifest over the authenticated HTTPS origin. It lists
// the exact sha256 of each installer asset so consumers can verify artifact
// bytes before open/extract/chmod/execute. It is integrity material for the
// public origin, not an independent publisher signature.
export const INSTALLER_MANIFEST = "install-manifest.txt";
export const INSTALLER_ASSETS = [
  "macos-arm64-Pinar.dmg",
  "pinar-linux-arm64",
  "pinar-linux-x64",
  "win-x64-Pinar-Setup.zip",
];

export function contentType(file) {
  if (file.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (file.endsWith(".zst")) return "application/zstd";
  if (file.endsWith(".json")) return "application/json";
  if (file.endsWith(".zip")) return "application/zip";
  if (file.endsWith(".txt")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// Deterministic body: a "version vX.Y.Z" line, then one
// "<lowercase sha256>  <basename>" line per installer asset in sorted
// filename order. LF only: no CR, no paths, no URLs.
export function installManifestBody(tag, digests) {
  const lines = [`version ${tag}`];
  for (const asset of [...INSTALLER_ASSETS].sort()) {
    const digest = digests.get(asset);
    if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
      throw new Error(`Invalid install manifest input for ${asset}`);
    }
    lines.push(`${digest}  ${asset}`);
  }
  return `${lines.join("\n")}\n`;
}

function isSafeArtifactFileName(value, prefix) {
  return value.length > ".tar.zst".length && value.length <= 1024 &&
    value.endsWith(".tar.zst") && value.startsWith(`${prefix}-`) &&
    !/[\u0000-\u001f\u007f/\\:]/.test(value);
}

// The real source-manifest.json (schema pinar/source-manifest/1, built by
// scripts/source-archives.mjs) must identify the same product version and the
// exact three allowlisted public upstream archives with sha256 and byte sizes
// matching the actual local bytes. A Pinar source archive/name is never
// accepted. Runs before any R2 mutation.
function validateSourceManifest(document, productVersion, originals) {
  const fail = (reason) => {
    throw new Error(`Invalid source manifest: ${reason}`);
  };
  if (!document || typeof document !== "object" || Array.isArray(document)) fail("top level must be an object");
  if (document.schema !== MANIFEST_SCHEMA) fail(`schema must be ${MANIFEST_SCHEMA}`);
  if (document.productVersion !== productVersion) fail(`productVersion must equal the published product version ${productVersion}`);
  const sources = document.sources;
  if (!Array.isArray(sources) || sources.length !== Object.keys(ALLOWLIST).length)
    fail(`sources must list exactly the ${Object.keys(ALLOWLIST).length} allowlisted public upstream archives`);
  const seen = new Set();
  for (const entry of sources) {
    if (!entry || typeof entry !== "object") fail("a source entry must be an object");
    const { component, repo, archive, sha256, bytes } = entry;
    if (typeof component !== "string" || !(component in ALLOWLIST)) fail(`unknown source component ${JSON.stringify(component)}`);
    if (seen.has(component)) fail(`duplicate source component ${component}`);
    if (typeof repo !== "string" || repo !== ALLOWLIST[component].repo)
      fail(`component ${component} must reference the public upstream repo ${ALLOWLIST[component].repo}`);
    const expectedArchive = `pinar-source-${component}.tar.gz`;
    if (typeof archive !== "string" || archive !== expectedArchive)
      fail(`component ${component} archive must be ${expectedArchive}`);
    if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256))
      fail(`component ${component} sha256 must be a lowercase 64-hex digest`);
    if (!Number.isInteger(bytes) || bytes <= 0) fail(`component ${component} bytes must be a positive integer`);
    const local = originals.get(expectedArchive);
    if (!local) fail(`local archive bytes missing for ${expectedArchive}`);
    if (sha256Hex(local) !== sha256) fail(`component ${component} sha256 does not match the local archive bytes`);
    if (local.byteLength !== bytes) fail(`component ${component} bytes ${bytes} do not match the local archive size ${local.byteLength}`);
    seen.add(component);
  }
}

const BACKOFF = [1000, 2000, 4000, 8000, 15000];

export async function publishRelease({
  tag,
  dir,
  env = process.env,
  fetcher = fetch,
  log = console.log,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  attempts = 6,
}) {
  // Match the complete string: JavaScript's $ also accepts a final newline.
  if (typeof tag !== "string" || /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.exec(tag)?.[0] !== tag) {
    throw new Error("Expected a closed release tag vX.Y.Z");
  }
  if (!dir) throw new Error("An assets directory is required");
  const entries = await readdir(dir, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  for (const file of REQUIRED_FILES) {
    if (!names.includes(file)) throw new Error(`Missing required asset: ${file}`);
  }
  const allowed = (name) => REQUIRED_FILES.includes(name) || /^stable-(?:macos-arm64|win-x64)-[A-Za-z0-9._-]+\.patch$/.test(name);
  const files = names.filter(allowed).sort();
  for (const entry of entries) {
    if (!entry.isFile() || !allowed(entry.name)) log(`ignored ${entry.name}`);
  }
  const originals = new Map(await Promise.all(files.map(async (file) => [file, await readFile(join(dir, file))])));
  // The real source-manifest.json must identify this exact product version and
  // the three allowlisted public upstream archives, byte-verified against the
  // actual local bytes, before any R2 mutation.
  let sourceManifest;
  try {
    sourceManifest = JSON.parse(originals.get(MANIFEST_NAME).toString("utf8"));
  } catch {
    throw new Error(`Invalid source manifest: ${MANIFEST_NAME} is not valid JSON`);
  }
  validateSourceManifest(sourceManifest, tag.slice(1), originals);
  // Deterministic manifest over the exact bytes the versioned prefix will carry.
  const manifestBytes = Buffer.from(installManifestBody(tag, new Map(INSTALLER_ASSETS.map((asset) => [asset, sha256Hex(originals.get(asset))]))), "utf8");
  const latest = new Map(originals);
  // The four corresponding-source assets are versioned-only: they stay out of
  // the mutable latest channel entirely.
  for (const name of SOURCE_ASSETS) latest.delete(name);
  const manifests = new Map();
  for (const [prefix, archive, hashedArchive] of [
    ["stable-macos-arm64", "stable-macos-arm64-Pinar.app.tar.zst", (hash) => `stable-macos-arm64-Pinar-${hash}.app.tar.zst`],
    ["stable-win-x64", "stable-win-x64-Pinar.tar.zst", (hash) => `stable-win-x64-Pinar-${hash}.tar.zst`],
  ]) {
    const file = `${prefix}-update.json`;
    let manifest;
    try {
      manifest = JSON.parse(originals.get(file).toString("utf8"));
    } catch {
      throw new Error(`Invalid update manifest: ${file}`);
    }
    if (!manifest || Array.isArray(manifest) || typeof manifest.hash !== "string" ||
      !/^[a-z0-9]{1,13}$/.test(manifest.hash) || /[^a-z0-9]/.test(manifest.hash) ||
      manifest.artifact?.file !== archive || manifest.version !== tag.slice(1)) {
      throw new Error(`Invalid update manifest: ${file}`);
    }
    const name = hashedArchive(manifest.hash);
    if (!isSafeArtifactFileName(name, prefix)) throw new Error(`Invalid update artifact filename: ${file}`);
    const rewritten = { ...manifest, artifact: { ...manifest.artifact, file: name } };
    latest.delete(archive);
    latest.set(name, originals.get(archive));
    latest.set(file, Buffer.from(JSON.stringify(rewritten)));
    manifests.set(file, rewritten);
  }
  // The installer manifest lands in both prefixes as the last object so it
  // never advertises an incomplete upload.
  originals.set(INSTALLER_MANIFEST, manifestBytes);
  latest.delete(INSTALLER_MANIFEST);
  latest.set(INSTALLER_MANIFEST, manifestBytes);
  for (const name of ["R2_RELEASES_ACCESS_KEY_ID", "R2_RELEASES_SECRET_ACCESS_KEY", "R2_RELEASES_ENDPOINT", "R2_RELEASES_BUCKET", "PINAR_RELEASES_PUBLIC_URL"]) {
    if (!env[name]) throw new Error(`Missing environment variable: ${name}`);
  }
  const endpoint = new URL(env.R2_RELEASES_ENDPOINT);
  const publicUrl = new URL(env.PINAR_RELEASES_PUBLIC_URL);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) {
    throw new Error("Expected an HTTPS R2 endpoint origin");
  }
  if (publicUrl.protocol !== "https:" || publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash) {
    throw new Error("Expected an HTTPS public release URL");
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(env.R2_RELEASES_BUCKET)) throw new Error("Invalid R2 bucket");
  const signer = new AwsClient({ accessKeyId: env.R2_RELEASES_ACCESS_KEY_ID, secretAccessKey: env.R2_RELEASES_SECRET_ACCESS_KEY, service: "s3", region: "auto" });
  // Upload ordering inside each prefix: assets first, auto-updater update.json
  // next, the install manifest last.
  const rank = (file) => (file === INSTALLER_MANIFEST ? 2 : file.endsWith("-update.json") ? 1 : 0);
  const orderFiles = (iterable) => [...iterable].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const publicUrlFor = (key) => {
    const url = new URL(`${publicUrl.href.replace(/\/$/, "")}/${key}`);
    url.searchParams.set("v", tag);
    return url.href;
  };
  const pause = async (attempt) => {
    if (attempt + 1 < attempts) await sleep(BACKOFF[Math.min(attempt, 4)]);
  };
  const putAll = async (prefix, objects) => {
    for (const file of orderFiles(objects.keys())) {
      const body = objects.get(file);
      const key = `${prefix}/${file}`;
      const cacheControl = prefix === "tray/latest"
        ? file === INSTALLER_MANIFEST || file.endsWith("-update.json") ? "no-cache" : "public, max-age=300"
        : "public, max-age=31536000, immutable";
      const request = await signer.sign(`${endpoint.origin}/${env.R2_RELEASES_BUCKET}/${key}`, {
        method: "PUT",
        headers: {
          "Content-Type": contentType(file), "Cache-Control": cacheControl,
          // R2 evaluates this atomically: a tag-qualified path must never
          // acquire different bytes, including during concurrent retries.
          ...(prefix === "tray/latest" ? {} : { "If-None-Match": "*" }),
        },
        body,
      });
      // Sign separately so injected fetch covers every request, including PUTs.
      const response = await fetcher(request);
      log(`${key} ${body.byteLength} PUT ${response.status}`);
      if (response.status === 412 && prefix !== "tray/latest") {
        // An idempotent retry may reuse an existing object, but compare the
        // authenticated origin, not a potentially stale immutable edge cache.
        const read = await signer.sign(`${endpoint.origin}/${env.R2_RELEASES_BUCKET}/${key}`, { method: "GET" });
        const existing = await fetcher(read);
        if (existing.status !== 200 || sha256Hex(new Uint8Array(await existing.arrayBuffer())) !== sha256Hex(body)) {
          throw new Error(`Versioned asset differs: ${key}`);
        }
        log(`${key} ${body.byteLength} unchanged`);
        continue;
      }
      if (!response.ok) throw new Error(`Upload failed: ${key} HTTP ${response.status}`);
    }
  };

  // Finish the versioned prefix completely — every artifact uploaded AND
  // publicly digest-verified — before moving the latest channel. Old
  // hash-named archives intentionally accumulate in latest for previous manifests.
  const versionedPrefix = `tray/${tag}`;
  await putAll(versionedPrefix, originals);
  for (const file of orderFiles(originals.keys())) {
    const body = originals.get(file);
    const key = `${versionedPrefix}/${file}`;
    const url = publicUrlFor(key);
    let verified = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const response = await fetcher(url, { method: "GET", cache: "no-store" });
        verified = response.status === 200 && sha256Hex(new Uint8Array(await response.arrayBuffer())) === sha256Hex(body);
        log(`${key} ${body.byteLength} GET ${response.status}${verified ? " verified" : " mismatch"}`);
      } catch {
        verified = false;
        log(`${key} ${body.byteLength} verification failed`);
      }
      if (verified) break;
      await pause(attempt);
    }
    if (!verified) throw new Error(`Public verification failed: ${key}`);
  }

  // Move the latest channel. The new install manifest and standalone binaries
  // are content-digest verified, not only HEAD length.
  await putAll("tray/latest", latest);
  const digestChecked = new Set([INSTALLER_MANIFEST, "pinar-linux-arm64", "pinar-linux-x64"]);
  for (const [file, body] of latest) {
    const key = `tray/latest/${file}`;
    const url = publicUrlFor(key);
    let verified = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const response = await fetcher(url, { method: "HEAD", cache: "no-store", headers: { "accept-encoding": "identity" } });
        const length = response.headers.get("content-length");
        verified = response.status === 200 && length === String(body.byteLength);
        log(`${key} ${body.byteLength} HEAD ${response.status}${verified ? " verified" : " mismatch"}`);
        if (verified && (manifests.has(file) || digestChecked.has(file))) {
          const followUp = await fetcher(url, { method: "GET", cache: "no-store" });
          verified = false;
          if (followUp.status === 200) {
            if (manifests.has(file)) {
              const document = await followUp.json();
              const expected = manifests.get(file);
              verified = document?.artifact?.file === expected.artifact.file && document?.hash === expected.hash;
            } else {
              verified = sha256Hex(new Uint8Array(await followUp.arrayBuffer())) === sha256Hex(body);
            }
          }
          log(`${key} ${body.byteLength} GET ${followUp.status}${verified ? " verified" : " mismatch"}`);
        }
      } catch {
        verified = false;
        log(`${key} ${body.byteLength} verification failed`);
      }
      if (verified) break;
      await pause(attempt);
    }
    if (!verified) throw new Error(`Public verification failed: ${key}`);
  }
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 4 || args[0] !== "--tag" || args[2] !== "--dir") throw new Error("Usage: bun scripts/publish-release-r2.mjs --tag vX.Y.Z --dir <assets dir>");
    await publishRelease({ tag: args[1], dir: args[3] });
  } catch (error) {
    // Network errors may embed signed requests; never print their details.
    console.error(error instanceof Error && /^(Expected|Missing|Invalid|An assets|Upload failed|Versioned asset differs:|Public verification failed|Usage:)/.test(error.message) ? error.message : "Release publication failed");
    process.exitCode = 1;
  }
}
