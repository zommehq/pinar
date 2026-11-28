import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { zstdDecompressSync } from "node:zlib";

const MAC_IDENTIFIER = "dev.pinar.local";
const MAC_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;

const MAX_TAR_BYTES = 512 * 1024 * 1024;

// PAX may carry names/times/xattrs, never alternate data layouts or sizes.
// Validate byte-counted records without decoding binary xattr values.
function validatePaxMetadata(bytes, fail) {
  if (!bytes.length || bytes.length > 1024 * 1024) fail("PAX metadata length");
  const allowed = new Set(["path", "mtime", "atime", "ctime", "uid", "gid", "uname", "gname", "charset", "hdrcharset", "comment", "SCHILY.dev", "SCHILY.ino", "SCHILY.nlink", "SCHILY.fflags", "SCHILY.acl.access", "SCHILY.acl.default", "LIBARCHIVE.creationtime"]);
  for (let offset = 0; offset < bytes.length;) {
    const space = bytes.indexOf(32, offset);
    if (space < offset + 1 || space > offset + 7) fail("PAX record length");
    const digits = bytes.subarray(offset, space).toString("latin1");
    if (!/^[1-9][0-9]*$/.test(digits)) fail("PAX record length");
    const length = Number(digits);
    const end = offset + length;
    const equal = bytes.indexOf(61, space + 1);
    if (end > bytes.length || end <= space + 2 || bytes[end - 1] !== 10 ||
        equal <= space + 1 || equal >= end - 1 || equal - space > 257) fail("PAX record boundary");
    const key = bytes.subarray(space + 1, equal).toString("latin1");
    if (!/^[A-Za-z0-9_.-]+$/.test(key) ||
        !(allowed.has(key) || key.startsWith("LIBARCHIVE.xattr.") || key.startsWith("SCHILY.xattr."))) {
      fail("sparse, size override or unsupported PAX attribute");
    }
    offset = end;
  }
}

// Scan headers only. With sparse/types/size overrides refused, file lengths
// equal their bounded stored sizes. The platform tar remains the extractor.
function validateBoundedTar(bytes) {
  const fail = (reason) => { throw new Error(`pinar desktop unsafe TAR: ${reason}`); };
  const octal = (field) => {
    // latin1 preserves high bits: base-256 fields must not alias ASCII octal.
    const text = field.toString("latin1");
    if (/^[\0 ]*$/.test(text)) return 0;
    const match = /^ *([0-7]+)[\0 ]*$/.exec(text);
    if (!match) fail("unsupported numeric field");
    const value = Number.parseInt(match[1], 8);
    if (!Number.isSafeInteger(value)) fail("numeric overflow");
    return value;
  };
  if (bytes.length < 1024 || bytes.length % 512 !== 0 || bytes.length > MAX_TAR_BYTES) fail("stream length");
  let total = 0;
  for (let offset = 0; offset + 512 <= bytes.length;) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      if (bytes.length - offset < 1024 || !bytes.subarray(offset).every((byte) => byte === 0)) fail("invalid end marker");
      return;
    }
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    if (octal(header.subarray(148, 156)) !== checksum) fail("header checksum");
    if (![0, 48, 53, 120, 103].includes(header[156])) fail("sparse or unsupported extension/type");
    if (!header.subarray(257, 265).equals(Buffer.from("ustar\0" + "00")) ||
        !header.subarray(500).every((byte) => byte === 0) ||
        !header.subarray(157, 257).every((byte) => byte === 0)) fail("unsupported header format");
    const size = octal(header.subarray(124, 136));
    total += size;
    if (size > MAX_TAR_BYTES || total > MAX_TAR_BYTES) fail("logical size budget");
    if (header[156] === 53 && size !== 0) fail("directory with data");
    const next = offset + 512 + Math.ceil(size / 512) * 512;
    if (!Number.isSafeInteger(next) || next > bytes.length) fail("truncated member");
    if (header[156] === 120 || header[156] === 103) {
      validatePaxMetadata(bytes.subarray(offset + 512, offset + 512 + size), fail);
    }
    offset = next;
  }
  fail("missing end marker");
}

export async function validateMacApp(bundle, metadata, expectedVersion) {
  for (const file of ["Contents/Info.plist", "Contents/Resources/version.json", "Contents/MacOS/launcher", "Contents/MacOS/bun"]) {
    const stat = await lstat(join(bundle, file));
    if (!stat.isFile() || (file.includes("MacOS/") && !(stat.mode & 0o111))) {
      throw new Error(`pinar desktop invalid app file: ${file}`);
    }
  }
  const info = JSON.parse(await readFile(join(bundle, "Contents", "Resources", "version.json"), "utf8"));
  if (info.identifier !== MAC_IDENTIFIER || info.name !== "Pinar" ||
      !["stable", "canary", "dev"].includes(info.channel) ||
      typeof info.version !== "string" || !MAC_VERSION.test(info.version) ||
      (expectedVersion && info.version !== expectedVersion) ||
      (metadata && (info.channel !== metadata.channel || info.hash !== metadata.hash))) {
    throw new Error("pinar desktop payload identity or version mismatch");
  }
  const plist = join(bundle, "Contents", "Info.plist");
  for (const [key, expected] of [["CFBundleIdentifier", MAC_IDENTIFIER], ["CFBundleExecutable", "launcher"], ["CFBundleVersion", info.version]]) {
    const value = execFileSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, plist], { encoding: "utf8" }).trim();
    if (value !== expected) throw new Error(`pinar desktop plist mismatch: ${key}`);
  }
  if (existsSync(join(bundle, "Contents", "_CodeSignature", "CodeResources"))) {
    execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "pipe" });
  }
}

export async function prepareMacApp(from, staging, expectedVersion, { requireWrapper = false, expectedChannel } = {}) {
  const resources = join(from, "Contents", "Resources");
  const metadataPath = join(resources, "metadata.json");
  if (!existsSync(metadataPath)) {
    if (requireWrapper) throw new Error("pinar desktop distribution metadata is missing");
    await validateMacApp(from, null, expectedVersion);
    return from;
  }
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  if (metadata.identifier !== MAC_IDENTIFIER || metadata.name !== "Pinar" ||
      (expectedChannel && metadata.channel !== expectedChannel) ||
      !["stable", "canary", "dev"].includes(metadata.channel) ||
      typeof metadata.hash !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(metadata.hash)) {
    throw new Error("pinar desktop invalid distribution metadata");
  }
  const bundleName = `Pinar${metadata.channel === "stable" ? "" : `-${metadata.channel}`}.app`;
  const archive = join(staging, "payload.tar");
  const compressed = await readFile(join(resources, `${metadata.hash}.tar.zst`));
  const tarBytes = zstdDecompressSync(compressed, { maxOutputLength: MAX_TAR_BYTES });
  validateBoundedTar(tarBytes);
  await writeFile(archive, tarBytes);
  const entries = execFileSync("/usr/bin/tar", ["-tf", archive], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }).trim().split("\n");
  if (!entries.length || entries.some((entry) => {
    const parts = entry.replace(/\/$/, "").split("/");
    return parts[0] !== bundleName || parts.some((part) => !part || part === "." || part === "..") || /[\\\x00-\x1f\x7f]/.test(entry);
  })) {
    throw new Error("pinar desktop unsafe archive path");
  }
  // This distribution contains only directories and regular files. Refuse link
  // entries before extraction rather than permitting writes through a link.
  const listing = execFileSync("/usr/bin/tar", ["-tvf", archive], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  if (listing.trim().split("\n").some((entry) => !/^[d-]/.test(entry))) {
    throw new Error("pinar desktop unsupported archive entry");
  }
  execFileSync("/usr/bin/tar", ["-xf", archive, "-C", staging], { stdio: "pipe" });
  const bundle = join(staging, bundleName);
  await validateMacApp(bundle, metadata, expectedVersion);
  const [outer, inner] = await Promise.all([
    readFile(join(from, "Contents", "MacOS", "launcher")),
    readFile(join(bundle, "Contents", "MacOS", "launcher")),
  ]);
  if (inner.equals(outer)) throw new Error("pinar desktop payload still contains the extractor");
  return bundle;
}

/** Replace only the build wrapper, before Hutch's final signing/DMG step. */
export async function expandMacAppBundle(bundle, { expectedVersion, expectedChannel } = {}) {
  const target = resolve(bundle);
  if (!(await lstat(target)).isDirectory() || !target.endsWith(".app")) {
    throw new Error("pinar desktop invalid wrapper directory");
  }
  const staging = await mkdtemp(join(dirname(target), "pinar-postwrap-"));
  const backup = join(staging, "wrapper-backup.app");
  let retainStaging = false;
  try {
    const app = await prepareMacApp(target, staging, expectedVersion, { requireWrapper: true, expectedChannel });
    await rename(target, backup);
    try {
      await rename(app, target);
    } catch (error) {
      try {
        await rename(backup, target);
      } catch (rollbackError) {
        retainStaging = true;
        throw new AggregateError([error, rollbackError], `pinar desktop restore failed; wrapper retained at ${backup}`);
      }
      throw error;
    }
  } finally {
    if (!retainStaging) await rm(staging, { recursive: true, force: true });
  }
}
