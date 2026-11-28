// Keeps the EdgeR zip of a product tag in the private R2 bucket
// zomme-pinar-release-prd (the zommehq release-artifact convention), instead
// of a GitHub Actions artifact: the org's Actions storage quota is shared.
//
// Objects: pinar/production/90d/edger/<tag>.zip and <tag>.zip.sha256. The
// bucket expires and locks that prefix for 90 days. A write never overwrites
// (If-None-Match: *) and is read back byte for byte. A rerun of the same tag
// rebuilds the zip, whose bytes differ (zip records file times): the zip that
// is already stored wins, and the .sha256 always describes the stored zip, so
// a rerun after a failed .sha256 write completes it. A stored .sha256 that
// does not match the stored zip fails.
//
// Usage: bun scripts/store-edger-artifact-r2.mjs --tag v1.2.3 --file apps/server/dist/pinar-edger.zip
// Env: PINAR_RELEASE_R2_ACCESS_KEY_ID, PINAR_RELEASE_R2_SECRET_ACCESS_KEY,
//      PINAR_RELEASE_R2_BUCKET, CLOUDFLARE_ACCOUNT_ID.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

// Use the workspace that owns the pinned aws4fetch dependency.
const { AwsClient } = createRequire(new URL("../apps/server/package.json", import.meta.url))("aws4fetch");

export const BUCKET = "zomme-pinar-release-prd";
export const PREFIX = "pinar/production/90d/edger";

// Any valid semver product tag: vX.Y.Z, vX.Y.Z-rc.1, vX.Y.Z+build.1.
const TAG = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function validTag(tag) {
  // Match the complete string: JavaScript's $ also accepts a final newline.
  return typeof tag === "string" && TAG.exec(tag)?.[0] === tag;
}

export function objectKeys(tag) {
  if (!validTag(tag)) throw new Error("Expected a product tag vX.Y.Z[-pre][+build]");
  const zip = `${PREFIX}/${tag}.zip`;
  return { zip, sha: `${zip}.sha256` };
}

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function config(env) {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID ?? "";
  if (!/^[0-9a-f]{32}$/.test(accountId)) throw new Error("CLOUDFLARE_ACCOUNT_ID must be 32 hex digits");
  if (env.PINAR_RELEASE_R2_BUCKET !== BUCKET) throw new Error(`PINAR_RELEASE_R2_BUCKET must be ${BUCKET}`);
  const accessKeyId = env.PINAR_RELEASE_R2_ACCESS_KEY_ID ?? "";
  const secretAccessKey = env.PINAR_RELEASE_R2_SECRET_ACCESS_KEY ?? "";
  if (!accessKeyId || !secretAccessKey) throw new Error("PINAR_RELEASE_R2_ACCESS_KEY_ID and PINAR_RELEASE_R2_SECRET_ACCESS_KEY are required");
  return { base: `https://${accountId}.r2.cloudflarestorage.com/${BUCKET}`, accessKeyId, secretAccessKey };
}

function objectUrl(base, key) {
  return `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

async function readBack(client, url) {
  const response = await client.fetch(url);
  if (response.status !== 200) throw new Error(`Read-back failed: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

// Creates the object and returns the stored bytes. When the object already
// exists, returns its bytes untouched: the caller decides whether they must
// equal the ones it tried to write.
async function putOnce(client, url, bytes, contentType, log, name) {
  const response = await client.fetch(url, {
    method: "PUT",
    body: bytes,
    headers: { "content-type": contentType, "if-none-match": "*" },
  });
  if (response.status === 412) {
    const existing = await readBack(client, url);
    const same = sha256Hex(existing) === sha256Hex(bytes);
    log(same ? `kept ${name} (already stored, same bytes)` : `kept ${name} (already stored by an earlier run; this build differs)`);
    return { bytes: existing, created: false, same };
  }
  if (response.status !== 200) throw new Error(`Upload of ${name} failed: HTTP ${response.status}`);
  const stored = await readBack(client, url);
  if (sha256Hex(stored) !== sha256Hex(bytes)) throw new Error(`Read-back of ${name} does not match the uploaded bytes`);
  log(`stored ${name}`);
  return { bytes: stored, created: true, same: true };
}

export async function storeEdgerArtifact({ tag, file, env = process.env, fetcher, log = console.log }) {
  const keys = objectKeys(tag);
  if (!file) throw new Error("A zip file is required");
  const { base, accessKeyId, secretAccessKey } = config(env);
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
  if (fetcher) client.fetch = async (input, init) => fetcher(await client.sign(input, init));
  const zip = new Uint8Array(await readFile(file));
  if (zip.byteLength === 0) throw new Error("The zip file is empty");
  // The zip first: a .sha256 never points at a zip that is not stored. It
  // describes the zip actually stored, which a rerun may not have built.
  const storedZip = await putOnce(client, objectUrl(base, keys.zip), zip, "application/zip", log, keys.zip);
  const digest = sha256Hex(storedZip.bytes);
  const shaBody = new TextEncoder().encode(`${digest}  ${tag}.zip\n`);
  const storedSha = await putOnce(client, objectUrl(base, keys.sha), shaBody, "text/plain; charset=utf-8", log, keys.sha);
  if (!storedSha.same) throw new Error(`${keys.sha} does not match the stored ${keys.zip}`);
  return { keys, sha256: digest, bytes: storedZip.bytes.byteLength, rebuilt: !storedZip.same };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const value = (flag) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  try {
    const result = await storeEdgerArtifact({ tag: value("--tag"), file: value("--file") });
    console.log(`sha256 ${result.sha256} (${result.bytes} bytes)`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
