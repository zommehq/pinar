#!/usr/bin/env bun
/**
 * Build the public corresponding-source archives for a Pinar release.
 *
 * Writes exactly four outputs into --out (default dist/legal-sources):
 *
 *   pinar-source-bun.tar.gz      oven-sh/bun at the pinned commit (verified codeload tarball)
 *   pinar-source-tinycc.tar.gz   oven-sh/tinycc at the pinned commit (verified codeload tarball)
 *   pinar-source-webkit.tar.gz   oven-sh/WebKit at the pinned commit (deterministic tar of a
 *                                pinned public checkout; optional test and site trees omitted)
 *   source-manifest.json         versioned manifest of the exact bytes above
 *
 * Security properties:
 * - Only the three allowlisted public upstream repositories are ever read
 *   (oven-sh/bun, oven-sh/tinycc, oven-sh/WebKit). The recipe JSON
 *   (licenses/source-archives.json) supplies data — pins, expected digests,
 *   member checks — and is strictly validated: it cannot name another
 *   repository, origin, or command. The Pinar repository is never read or
 *   archived.
 * - Downloads are streamed (never loaded whole), bounded by size and time,
 *   and verified against the pinned sha256 before any output is written.
 * - The WebKit checkout is created in this script's own temporary directory
 *   with Git global/system config, hooks, and credential prompts disabled;
 *   origin, HEAD, and tree are checked exactly. A verified checkout can be
 *   reused read-only via --webkit-checkout.
 * - Tar members have stable order, normalized uid/gid/uname/gname, the
 *   pinned commit timestamp as mtime, and a fixed gzip header. Only tracked
 *   source is archived; symlinks are recorded, never followed.
 * - The manifest is written last, so a failed run never declares complete.
 * - The script's own temporary directory is always removed; nothing else is
 *   touched.
 *
 * Usage:
 *   bun scripts/source-archives.mjs [--out dist/legal-sources]
 *     [--cache-dir <dir>]        read-only cache of verified codeload tarballs
 *     [--webkit-checkout <dir>]  reuse a verified pinned checkout (read-only)
 *     [--only bun,tinycc,webkit]
 *     [--temp-dir <base>]        base for this run's own temporary directory
 *     [--product-version <v>]    override the version read from package.json
 *     [--expect-version <vX.Y.Z>] assert the product version equals the tag
 *     [--recipe <path>]          non-default recipe (used by tests)
 */

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";

export const RECIPE_PATH = "licenses/source-archives.json";
export const RECIPE_SCHEMA = "pinar/source-archives/1";
export const MANIFEST_SCHEMA = "pinar/source-manifest/1";
export const MANIFEST_NAME = "source-manifest.json";
export const OUTPUT_NAMES = [
  "pinar-source-bun.tar.gz",
  "pinar-source-webkit.tar.gz",
  "pinar-source-tinycc.tar.gz",
  MANIFEST_NAME,
];
export const ALLOWLIST = {
  bun: { repo: "oven-sh/bun", codeloadOrigin: "https://codeload.github.com" },
  tinycc: { repo: "oven-sh/tinycc", codeloadOrigin: "https://codeload.github.com" },
  webkit: { repo: "oven-sh/WebKit", origin: "https://github.com/oven-sh/WebKit.git" },
};
export const REQUIRED_WEBKIT_EXCLUSIONS = [
  "JSTests",
  "LayoutTests",
  "ManualTests",
  "PerformanceTests",
  "WebDriverTests",
  "Websites",
];

const MANIFEST_STATEMENT =
  "Public upstream corresponding-source archives published alongside the Pinar release. " +
  "Each entry is the complete public source of an upstream project at its pinned commit " +
  "(Bun and TinyCC are exact upstream codeload tarballs; the WebKit fork is a deterministic " +
  "archive of the pinned commit's tracked source, omitting optional test and site trees). " +
  "These archives are upstream sources only; Pinar's own source is published separately " +
  "under FSL-1.1-MIT (see LICENSE). Original upstream license notices are preserved inside " +
  "each archive as of the pinned commit and prevail over any Pinar document.";

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;

const DEFAULT_TIMEOUTS = {
  download: 10 * 60 * 1000,
  webkitFetch: 30 * 60 * 1000,
  webkitCheckout: 30 * 60 * 1000,
  tarBuild: 30 * 60 * 1000,
  tarVerify: 10 * 60 * 1000,
};

const USAGE = `Usage: bun scripts/source-archives.mjs [options]
  --out <dir>               output directory (default: dist/legal-sources)
  --cache-dir <dir>         read-only cache of verified codeload tarballs
  --webkit-checkout <dir>   reuse a verified pinned WebKit checkout (read-only)
  --only <components>       comma-separated subset of bun,tinycc,webkit
  --temp-dir <base>         base directory for this run's own temporary directory
  --product-version <v>     override the product version (default: root package.json)
  --expect-version <vX.Y.Z> assert the product version equals this tag
  --recipe <path>           non-default recipe path (tests)
  -h, --help                show this help`;

/**
 * Deterministic tar builder/verifier, run as `python3 - <args>` with this
 * program on stdin (argv array, no shell, no upstream code execution).
 *
 * Build:  python3 - <root> <out> <prefix> <mtime> <tree> [--excluded NAME]*
 * Verify: python3 - <archive> <prefix> [--required REL]* [--excluded NAME]*
 */
const PYTHON_SOURCE = `
import gzip
import hashlib
import os
import subprocess
import sys
import tarfile

def fail(message):
    sys.stderr.write("source-archives: " + message + "\\n")
    sys.exit(1)

def check_link(member_rel, target):
    # Symlink targets are faithful upstream content, recorded verbatim and
    # never followed: relative targets (including ".." segments) are allowed;
    # empty, absolute, overlong, and root-escaping targets are refused. The
    # target must resolve to a non-empty path inside the archive root.
    if not target or target.startswith("/"):
        fail("unsafe symlink target: " + member_rel + " -> " + target)
    if len(target.encode("utf-8", "surrogateescape")) > 100:
        fail("symlink target too long for ustar: " + member_rel + " -> " + target[:80])
    # Normalize the target against the member's PARENT directory: ".." may
    # pop directory segments only; popping below the archive root escapes.
    parent = member_rel.rsplit("/", 1)[0] if "/" in member_rel else ""
    segs = []
    for seg in (parent + "/" + target).split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if not segs:
                fail("symlink target escapes the archive root: " + member_rel + " -> " + target)
            segs.pop()
        else:
            segs.append(seg)
    if not segs:
        fail("symlink target resolves to the archive root: " + member_rel + " -> " + target)

def parse_flags(argv):
    required = []
    excluded = []
    i = 0
    while i < len(argv):
        flag = argv[i]
        if flag not in ("--required", "--excluded"):
            fail("unexpected flag: " + flag)
        if i + 1 >= len(argv):
            fail(flag + " requires a value")
        (required if flag == "--required" else excluded).append(argv[i + 1])
        i += 2
    return required, excluded

def build(root, out_path, prefix, mtime, rest):
    if not prefix or "/" in prefix or prefix.startswith(".") or prefix in (".", "..") or len(prefix) > 200:
        fail("invalid archive prefix: " + repr(prefix))
    # The declared immutable tree supplies paths, object identities and modes.
    # Neither the mutable index nor working-tree files participate in output.
    tree, rest = rest[0], rest[1:]
    env = dict(os.environ, GIT_NO_REPLACE_OBJECTS="1", GIT_NO_LAZY_FETCH="1")
    proc = subprocess.run(["git", "-C", root, "ls-tree", "-rz", tree], capture_output=True, env=env)
    if proc.returncode != 0:
        fail("git ls-tree failed in the source checkout")
    required, excluded = parse_flags(rest)
    if required:
        fail("build mode does not accept --required")
    entries = {}
    for record in proc.stdout.split(b"\\x00"):
        if not record:
            continue
        meta, path = record.split(b"\\t", 1)
        mode, kind, oid = meta.decode("ascii").split()
        rel = path.decode("utf-8", "surrogateescape")
        if rel.split("/", 1)[0] in excluded:
            continue
        if kind != "blob" or mode not in ("100644", "100755", "120000"):
            fail("unsupported committed member: " + rel)
        entries[rel] = (mode, oid)
    if not entries:
        fail("the source tree has no included blobs")

    dirs = set()
    for rel in entries:
        parts = rel.split("/")
        for depth in range(1, len(parts)):
            dirs.add("/".join(parts[:depth]))
    names = sorted(set(dirs) | set(entries), key=lambda n: (prefix + "/" + n).encode("utf-8", "surrogateescape"))
    root_name = prefix + "/"

    out = open(out_path, "wb")
    # mtime=0 fixes the gzip header; compresslevel fixes the XFL byte, so the
    # archive is byte-identical for identical input.
    gz = gzip.GzipFile(filename="", mode="wb", fileobj=out, mtime=0, compresslevel=9)
    tf = tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT)

    def check_len(name):
        if len(name.encode("utf-8", "surrogateescape")) > 255:
            fail("member name exceeds ustar capacity: " + name)

    def header(name, mode, ftype=None, linkname=None, size=0):
        info = tarfile.TarInfo(name)
        info.mtime = mtime
        info.uid = 0
        info.gid = 0
        info.uname = ""
        info.gname = ""
        info.mode = mode
        info.size = size
        if ftype is not None:
            info.type = ftype
        if linkname is not None:
            info.linkname = linkname
        return info

    check_len(root_name)
    tf.addfile(header(root_name, 0o755, ftype=tarfile.DIRTYPE))
    # One persistent reader streams immutable objects; no per-file process or
    # whole-source buffer. Verify the exact bytes consumed by tarfile, including
    # Git's blob framing, before this scratch archive can be promoted.
    objects = subprocess.Popen(["git", "-C", root, "cat-file", "--batch"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env)
    class BlobReader:
        def __init__(self, size):
            self.remaining = size
            self.digest = hashlib.sha1(b"blob " + str(size).encode("ascii") + b"\\x00")
        def read(self, size):
            data = objects.stdout.read(min(size, self.remaining))
            self.remaining -= len(data)
            self.digest.update(data)
            return data
        def verify(self, oid):
            if self.remaining or objects.stdout.read(1) != b"\\n" or self.digest.hexdigest() != oid:
                fail("committed blob bytes mismatch: " + oid)
    try:
        for rel in names:
            name = prefix + "/" + rel
            check_len(name)
            if rel not in entries:
                tf.addfile(header(name, 0o755, ftype=tarfile.DIRTYPE))
                continue
            mode, oid = entries[rel]
            objects.stdin.write(oid.encode("ascii") + b"\\n")
            objects.stdin.flush()
            fields = objects.stdout.readline().split()
            if len(fields) != 3 or fields[0] != oid.encode("ascii") or fields[1] != b"blob":
                fail("cannot read committed blob: " + oid)
            size = int(fields[2])
            reader = BlobReader(size)
            if mode == "120000":
                if size > 100:
                    fail("symlink target too long for ustar: " + rel)
                target = reader.read(size).decode("utf-8", "surrogateescape")
                reader.verify(oid)
                check_link(rel, target)
                tf.addfile(header(name, 0o777, ftype=tarfile.SYMTYPE, linkname=target))
            else:
                tf.addfile(header(name, int(mode, 8) & 0o777, size=size), reader)
                reader.verify(oid)
    finally:
        objects.stdin.close()
        objects.stdout.close()
        object_exit = objects.wait()
    if object_exit != 0:
        fail("git cat-file failed")
    tf.close()
    gz.close()
    out.close()
    print("BUILT %d" % (len(names) + 1))

def verify(archive, prefix, rest):
    required, excluded = parse_flags(rest)
    if not required:
        fail("verify mode requires at least one --required member")
    count = 0
    present = set()
    with tarfile.open(archive, "r:gz") as tf:
        for member in tf:
            name = member.name
            if name.startswith("/") or ".." in name.split("/"):
                fail("unsafe member path in archive: " + name)
            # Directory members may be reported with or without a trailing
            # slash depending on the tar tool; normalize before comparing.
            norm = name.rstrip("/")
            if norm == prefix:
                count += 1
                continue
            if not norm.startswith(prefix + "/"):
                fail("archive member outside the pinned prefix: " + name)
            if member.issym():
                check_link(norm, member.linkname)
            if not (member.isreg() or member.isdir() or member.issym()):
                fail("unsupported archive member type: " + name)
            count += 1
            rel = norm[len(prefix) + 1:]
            if rel:
                present.add(rel)
                for ex in excluded:
                    if rel == ex or rel.startswith(ex + "/"):
                        fail("excluded member present in archive: " + name)
    for req in required:
        if req not in present and not any(p.startswith(req + "/") for p in present):
            fail("missing required member: " + req)
    print("VERIFIED %d" % count)

def main():
    argv = sys.argv[1:]
    if len(argv) < 2:
        fail("usage: build <root> <out> <prefix> <mtime> [--excluded NAME]* | verify <archive> <prefix> [--required REL]* [--excluded NAME]*")
    if os.path.isdir(argv[0]):
        if len(argv) < 5:
            fail("build mode needs <root> <out> <prefix> <mtime>")
        build(argv[0], argv[1], argv[2], int(argv[3]), argv[4:])
    elif os.path.isfile(argv[0]):
        verify(argv[0], argv[1], argv[2:])
    else:
        fail("first argument must be an existing source directory (build) or archive (verify): " + argv[0])

main()
`;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(obj, allowed, where) {
  const actual = Object.keys(obj).sort().join(",");
  const expected = [...allowed].sort().join(",");
  if (actual !== expected) {
    throw new Error(`unexpected keys in ${where}: expected exactly [${[...allowed].sort().join(", ")}], got [${actual}]`);
  }
}

function isSafeMemberPath(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1024 &&
    !value.startsWith("/") &&
    !value.endsWith("/") &&
    !value.includes("\\") &&
    !value.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  );
}

/** Derive the exact pinned codeload URL from the allowlist and the commit. */
export function codeloadUrl(component, commit) {
  const entry = ALLOWLIST[component];
  if (!entry?.codeloadOrigin) throw new Error(`unknown source component: ${component}`);
  return `${entry.codeloadOrigin}/${entry.repo}/tar.gz/${commit}`;
}

/** The member-prefix root of a source archive, e.g. `bun-<commit>`. */
export function memberPrefix(component, commit) {
  const entry = ALLOWLIST[component];
  if (!entry) throw new Error(`unknown source component: ${component}`);
  return `${entry.repo.split("/")[1]}-${commit}`;
}

/**
 * Strictly validate a recipe. The recipe is data: every field is checked
 * against the code-owned allowlist, so a tampered or extended recipe cannot
 * select another repository, origin, commit shape, or smuggle a command.
 */
export function validateRecipe(recipe) {
  if (!isPlainObject(recipe)) throw new Error("recipe must be a JSON object");
  exactKeys(recipe, ["schema", "statement", "sources"], "recipe");
  if (recipe.schema !== RECIPE_SCHEMA) throw new Error(`unsupported recipe schema: ${JSON.stringify(recipe.schema)}`);
  if (typeof recipe.statement !== "string" || recipe.statement.length === 0) throw new Error("recipe statement must be a non-empty string");
  if (!Array.isArray(recipe.sources) || recipe.sources.length !== 3) throw new Error("recipe must pin exactly three sources");
  const seen = new Set();
  const sources = recipe.sources.map((source, index) => {
    const where = `sources[${index}]`;
    if (!isPlainObject(source)) throw new Error(`${where} must be an object`);
    const component = source.component;
    if (typeof component !== "string" || !(component in ALLOWLIST)) {
      throw new Error(
        `${where}.component must be one of bun, tinycc, webkit (the three public upstream repos); got ${JSON.stringify(component)}. The Pinar repository is never archived.`,
      );
    }
    if (seen.has(component)) throw new Error(`duplicate source component: ${component}`);
    seen.add(component);
    if (typeof source.repo !== "string" || source.repo !== ALLOWLIST[component].repo) {
      throw new Error(`${where}.repo must be ${ALLOWLIST[component].repo} (allowlist)`);
    }
    const commit = source.commit;
    if (typeof commit !== "string" || !HEX40.test(commit)) throw new Error(`${where}.commit must be a 40-char lowercase hex commit`);
    const archive = `pinar-source-${component}.tar.gz`;
    if (source.archive !== archive) throw new Error(`${where}.archive must be ${archive}`);
    if (!isPlainObject(source.license)) throw new Error(`${where}.license must be an object`);
    exactKeys(source.license, ["classification", "note"], `${where}.license`);
    if (typeof source.license.classification !== "string" || source.license.classification.length === 0) {
      throw new Error(`${where}.license.classification is required`);
    }
    if (typeof source.license.note !== "string" || source.license.note.length === 0) throw new Error(`${where}.license.note is required`);
    const requiredMembers = source.requiredMembers;
    if (!Array.isArray(requiredMembers) || requiredMembers.length === 0) throw new Error(`${where}.requiredMembers must be a non-empty array`);
    for (const member of requiredMembers) {
      if (!isSafeMemberPath(member)) throw new Error(`${where}.requiredMembers contains an unsafe path: ${JSON.stringify(member)}`);
    }
    if (component === "webkit") {
      exactKeys(
        source,
        ["archive", "commit", "component", "excludedTopLevel", "license", "origin", "repo", "requiredMembers", "tree"],
        where,
      );
      if (typeof source.tree !== "string" || !HEX40.test(source.tree)) throw new Error(`${where}.tree must be a 40-char lowercase hex tree`);
      if (source.origin !== ALLOWLIST.webkit.origin) {
        throw new Error(`${where}.origin must be the pinned public origin ${ALLOWLIST.webkit.origin}`);
      }
      const excluded = source.excludedTopLevel;
      if (!Array.isArray(excluded) || excluded.length === 0) throw new Error(`${where}.excludedTopLevel must be a non-empty array`);
      for (const name of excluded) {
        if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
          throw new Error(`${where}.excludedTopLevel contains an unsafe top-level name: ${JSON.stringify(name)}`);
        }
      }
      for (const required of REQUIRED_WEBKIT_EXCLUSIONS) {
        if (!excluded.includes(required)) throw new Error(`${where}.excludedTopLevel must include ${required}`);
      }
      return {
        component,
        repo: source.repo,
        commit,
        tree: source.tree,
        origin: source.origin,
        archive,
        requiredMembers: [...requiredMembers],
        excludedTopLevel: [...new Set(excluded)].sort(),
        license: { classification: source.license.classification, note: source.license.note },
      };
    }
    exactKeys(source, ["archive", "commit", "component", "fetch", "license", "repo", "requiredMembers"], where);
    const fetchSpec = source.fetch;
    if (!isPlainObject(fetchSpec)) throw new Error(`${where}.fetch must be an object`);
    exactKeys(fetchSpec, ["expectedBytes", "expectedSha256", "url"], `${where}.fetch`);
    const url = codeloadUrl(component, commit);
    if (fetchSpec.url !== url) throw new Error(`${where}.fetch.url must be the pinned codeload URL ${url}`);
    if (typeof fetchSpec.expectedSha256 !== "string" || !HEX64.test(fetchSpec.expectedSha256)) {
      throw new Error(`${where}.fetch.expectedSha256 must be a 64-char lowercase hex sha256`);
    }
    if (!Number.isSafeInteger(fetchSpec.expectedBytes) || fetchSpec.expectedBytes <= 0) {
      throw new Error(`${where}.fetch.expectedBytes must be a positive integer`);
    }
    return {
      component,
      repo: source.repo,
      commit,
      tree: null,
      origin: null,
      archive,
      requiredMembers: [...requiredMembers],
      excludedTopLevel: [],
      license: { classification: source.license.classification, note: source.license.note },
      fetch: { url: fetchSpec.url, expectedSha256: fetchSpec.expectedSha256, expectedBytes: fetchSpec.expectedBytes },
    };
  });
  return { schema: recipe.schema, statement: recipe.statement, sources };
}

export async function readRecipe(path) {
  let parsed;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(`cannot read the source-archives recipe: ${error.message}`);
  }
  return validateRecipe(parsed);
}

/** Hermetic Git environment: no global/system config, no hooks, no prompts. */
function gitEnv() {
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_REPLACE_OBJECTS: "1",
  };
}

/** Run a fixed git argv (no shell). dir null = no -C. */
export function git(dir, args, { timeout = 120000, label = "" } = {}) {
  const argv = dir ? ["-C", dir, ...args] : [...args];
  return new Promise((resolvePromise, reject) => {
    execFile(
      "git",
      argv,
      { timeout, maxBuffer: 64 * 1024 * 1024, env: gitEnv() },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr ?? "").trim() || String(error.message).trim();
          reject(new Error(`git ${label || args.slice(0, 3).join(" ")} failed: ${detail.split("\n").slice(0, 5).join(" | ")}`));
        } else {
          resolvePromise(String(stdout).trim());
        }
      },
    );
  });
}

/**
 * Run the embedded Python tar tool: argv array, the program written to the
 * child's stdin and closed (no shell), bounded stdout/stderr, and a bounded
 * timeout that kills only this child. Never waits unbounded.
 */
function py(args, { timeout, label }) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("python3", ["-", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
      reject(new Error(`source-archives ${label} timed out after ${timeout}ms`));
    }, timeout);
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 16 * 1024 * 1024) stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 16 * 1024 * 1024) stderr += chunk;
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`source-archives ${label} failed to start: ${error.message}`));
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolvePromise(stdout.trim());
      } else {
        const detail = (stderr.trim() || stdout.trim()).split("\n").slice(-5).join(" | ");
        reject(new Error(`source-archives ${label} failed (exit ${code}): ${detail}`));
      }
    });
    child.stdin.on("error", () => {
      /* EPIPE if the program exits before the program text is flushed */
    });
    child.stdin.end(PYTHON_SOURCE);
  });
}

export async function hashFileStreaming(path) {
  const hash = createHash("sha256");
  const stream = createReadStream(path);
  for await (const chunk of stream) hash.update(chunk);
  const size = (await stat(path)).size;
  return { sha256: hash.digest("hex"), bytes: size };
}

/**
 * Stream a download into dest while hashing and counting; bounded by size and
 * time; the final origin must still be the pinned HTTPS origin.
 */
export async function streamDownload(url, dest, { fetcher = fetch, origin, timeoutMs, maxBytes, label }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const finish = () => clearTimeout(timer);
  let response;
  try {
    response = await fetcher(url, { signal: controller.signal, redirect: "follow" });
  } catch (error) {
    finish();
    throw new Error(`download ${label} failed: ${controller.signal.aborted ? `timeout after ${timeoutMs}ms` : error.message}`);
  }
  if (!response.ok) {
    finish();
    throw new Error(`download ${label} failed: HTTP ${response.status}`);
  }
  const rawUrl = response.url ?? "";
  if (rawUrl && rawUrl !== "about:blank") {
    const finalUrl = new URL(rawUrl);
    if (finalUrl.origin !== origin || finalUrl.protocol !== "https:") {
      finish();
      throw new Error(`download ${label} left the pinned origin (final ${finalUrl.origin})`);
    }
  }
  const body = response.body;
  if (!body) {
    finish();
    throw new Error(`download ${label}: empty response body`);
  }
  const hash = createHash("sha256");
  const out = createWriteStream(dest);
  let bytes = 0;
  try {
    const readable = Readable.fromWeb(body);
    for await (const chunk of readable) {
      bytes += chunk.length ?? chunk.byteLength ?? 0;
      if (bytes > maxBytes) throw new Error(`download ${label} exceeded the size bound of ${maxBytes} bytes`);
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((drain) => out.once("drain", drain));
    }
    out.end();
    await new Promise((resolvePromise, reject) => {
      out.once("finish", resolvePromise);
      out.once("error", reject);
    });
  } catch (error) {
    controller.abort();
    throw new Error(`download ${label} failed: ${controller.signal.aborted && error.code !== "ERR_STREAM_PREMATURE_CLOSE" ? `timeout after ${timeoutMs}ms` : error.message}`);
  } finally {
    finish();
  }
  return { sha256: hash.digest("hex"), bytes };
}

/**
 * Fetch (or reuse a verified cache entry of) the pinned codeload tarball.
 * The cache is never trusted by filename: a cache entry is reused only when
 * its bytes match the pinned digest.
 */
async function acquireCodeload(spec, ctx) {
  const staged = join(ctx.tempDir, `${spec.component}.tar.gz`);
  if (ctx.cacheDir) {
    const candidates = [`${spec.component}-${spec.commit}.tar.gz`, spec.archive].map((name) => join(ctx.cacheDir, name));
    for (const cachePath of candidates) {
      try {
        const cached = await hashFileStreaming(cachePath);
        if (cached.sha256 === spec.fetch.expectedSha256 && cached.bytes === spec.fetch.expectedBytes) {
          ctx.log(`${spec.component}: reusing verified cache entry ${cachePath}`);
          await copyFile(cachePath, staged);
          return staged;
        }
        ctx.log(`${spec.component}: cache entry ${cachePath} does not match the pinned digest; not reusing it`);
      } catch {
        /* candidate absent or unreadable: try the next, then download fresh */
      }
    }
  }
  ctx.log(`${spec.component}: downloading ${spec.fetch.url}`);
  const result = await streamDownload(spec.fetch.url, staged, {
    fetcher: ctx.fetcher,
    origin: ALLOWLIST[spec.component].codeloadOrigin,
    timeoutMs: ctx.timeouts.download,
    maxBytes: spec.fetch.expectedBytes,
    label: spec.component,
  });
  if (result.sha256 !== spec.fetch.expectedSha256 || result.bytes !== spec.fetch.expectedBytes) {
    throw new Error(
      `${spec.component}: downloaded archive does not match the pinned digest (got sha256=${result.sha256} bytes=${result.bytes}; expected sha256=${spec.fetch.expectedSha256} bytes=${spec.fetch.expectedBytes})`,
    );
  }
  return staged;
}

/**
 * Verify a checkout's exact origin, HEAD commit, and tree. This
 * establishes provenance only; archive bytes come from the declared tree blobs.
 */
export async function verifyPinnedCheckout(dir, spec) {
  const st = await stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`webkit checkout is not a directory: ${dir}`);
  const origin = await git(dir, ["remote", "get-url", "origin"], { label: "remote get-url" });
  if (origin !== spec.origin) throw new Error(`webkit checkout origin is ${origin}; expected the pinned public origin ${spec.origin}`);
  const head = await git(dir, ["rev-parse", "HEAD"], { label: "rev-parse HEAD" });
  if (head !== spec.commit) throw new Error(`webkit checkout HEAD is ${head}; expected the pinned commit ${spec.commit}`);
  const tree = await git(dir, ["rev-parse", "HEAD^{tree}"], { label: "rev-parse HEAD^{tree}" });
  if (tree !== spec.tree) throw new Error(`webkit checkout tree is ${tree}; expected the pinned tree ${spec.tree}`);
}

/** Commit timestamp (unix) of the pinned HEAD — the normalized mtime. */
async function pinnedCommitTime(dir, commit) {
  const mtime = Number(await git(dir, ["log", "-1", "--format=%ct", commit], { label: "commit time" }));
  if (!Number.isSafeInteger(mtime) || mtime <= 0) throw new Error("cannot determine the pinned commit timestamp");
  return mtime;
}

/**
 * Create the pinned public checkout in dir (which must be an empty own
 * directory): hermetic git, pinned origin, shallow blobless fetch of the
 * exact commit, sparse checkout without the excluded top-level trees.
 */
export async function preparePinnedCheckout(dir, spec, ctx) {
  const st = await stat(dir).catch(() => null);
  if (st && st.isDirectory()) {
    const listing = await readdir(dir);
    if (listing.length > 0) throw new Error(`refusing to init into a non-empty directory: ${dir}`);
  }
  await git(null, ["init", "--template=", dir], { label: "init" });
  await git(dir, ["config", "core.hooksPath", "/dev/null"], { label: "config core.hooksPath" });
  await git(dir, ["remote", "add", "origin", spec.origin], { label: "remote add origin" });
  const origin = await git(dir, ["remote", "get-url", "origin"], { label: "remote get-url" });
  if (origin !== spec.origin) throw new Error(`origin mismatch after remote add: ${origin}`);
  await git(dir, ["fetch", "--depth=1", "--filter=blob:none", "origin", spec.commit], {
    timeout: ctx.timeouts.webkitFetch,
    label: "fetch",
  });
  await git(dir, ["sparse-checkout", "init", "--no-cone"], { label: "sparse-checkout init" });
  await git(dir, ["sparse-checkout", "set", "--no-cone", "/*", ...spec.excludedTopLevel.map((name) => `!/${name}/`)], {
    timeout: ctx.timeouts.webkitCheckout,
    label: "sparse-checkout set",
  });
  await git(dir, ["checkout", "--detach", "FETCH_HEAD"], { timeout: ctx.timeouts.webkitCheckout, label: "checkout" });
  await verifyPinnedCheckout(dir, spec);
  return pinnedCommitTime(dir, spec.commit);
}

/** Build the deterministic tar of the checkout (in the own temp dir). */
async function buildTarFromCheckout(root, outPath, prefix, mtime, tree, excluded, ctx) {
  const args = [root, outPath, prefix, String(mtime), tree, ...excluded.flatMap((name) => ["--excluded", name])];
  await py(args, { timeout: ctx.timeouts.tarBuild, label: "tar build" });
}

/**
 * Stream-verify an archive: safe member paths, pinned prefix only, required
 * members present, excluded top-level trees absent. Returns the member count.
 */
export async function verifyArchive(archive, prefix, required, excluded, ctx) {
  const args = [archive, prefix, ...required.flatMap((member) => ["--required", member]), ...excluded.flatMap((name) => ["--excluded", name])];
  const out = await py(args, { timeout: ctx.timeouts.tarVerify, label: "tar verify" });
  const match = out.match(/^VERIFIED (\d+)$/);
  if (!match) throw new Error(`unexpected tar verify output: ${out.slice(0, 200)}`);
  return Number(match[1]);
}

/** Build one codeload-backed source (bun or tinycc). */
export async function buildCodeloadSource(spec, ctx) {
  const staged = await acquireCodeload(spec, ctx);
  const members = await verifyArchive(staged, memberPrefix(spec.component, spec.commit), spec.requiredMembers, [], ctx);
  const finalPath = join(ctx.outDir, spec.archive);
  await copyFile(staged, finalPath);
  await rm(staged, { force: true });
  const { sha256, bytes } = await hashFileStreaming(finalPath);
  if (sha256 !== spec.fetch.expectedSha256 || bytes !== spec.fetch.expectedBytes) {
    throw new Error(`${spec.component}: staged output does not match the pinned digest`);
  }
  return {
    component: spec.component,
    repo: spec.repo,
    commit: spec.commit,
    tree: null,
    strategy: "verified-codeload-tarball",
    url: spec.fetch.url,
    archive: spec.archive,
    bytes,
    sha256,
    members,
    excludedTopLevel: [],
    license: spec.license,
  };
}

/** Build the WebKit source from a verified pinned checkout (fresh or reused). */
export async function buildWebkitSource(spec, ctx) {
  let root;
  let mtime;
  if (ctx.webkitCheckout) {
    root = resolve(ctx.webkitCheckout);
    await verifyPinnedCheckout(root, spec);
    mtime = await pinnedCommitTime(root, spec.commit);
  } else {
    root = await mkdtemp(join(ctx.tempDir, "webkit-"));
    mtime = await preparePinnedCheckout(root, spec, ctx);
  }
  const staged = join(ctx.tempDir, "pinar-source-webkit.tar.gz");
  await buildTarFromCheckout(root, staged, memberPrefix("webkit", spec.commit), mtime, spec.tree, spec.excludedTopLevel, ctx);
  const members = await verifyArchive(staged, memberPrefix("webkit", spec.commit), spec.requiredMembers, spec.excludedTopLevel, ctx);
  const finalPath = join(ctx.outDir, spec.archive);
  await copyFile(staged, finalPath);
  await rm(staged, { force: true });
  const { sha256, bytes } = await hashFileStreaming(finalPath);
  return {
    component: "webkit",
    repo: spec.repo,
    commit: spec.commit,
    tree: spec.tree,
    strategy: "deterministic-tar-of-pinned-public-checkout",
    url: spec.origin,
    archive: spec.archive,
    bytes,
    sha256,
    members,
    excludedTopLevel: spec.excludedTopLevel,
    license: spec.license,
  };
}

/** Deterministic manifest body (stable key order; no timestamps or paths). */
export function buildManifest({ productVersion, entries }) {
  const doc = {
    schema: MANIFEST_SCHEMA,
    productVersion,
    statement: MANIFEST_STATEMENT,
    sources: entries.map((entry) => ({
      component: entry.component,
      repo: entry.repo,
      commit: entry.commit,
      tree: entry.tree ?? null,
      strategy: entry.strategy,
      url: entry.url,
      archive: entry.archive,
      bytes: entry.bytes,
      sha256: entry.sha256,
      members: entry.members,
      excludedTopLevel: entry.excludedTopLevel,
      license: {
        classification: entry.license.classification,
        note: entry.license.note,
      },
    })),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

async function repoRoot() {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

async function readProductVersion(root) {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  if (typeof pkg.version !== "string" || !/^\d+\.\d+\.\d+([.-][0-9A-Za-z.-]+)?$/.test(pkg.version)) {
    throw new Error("root package.json version is not a semver string");
  }
  return pkg.version;
}

export function parseArgs(argv) {
  const args = {
    out: null,
    cacheDir: null,
    webkitCheckout: null,
    only: null,
    tempDir: null,
    productVersion: null,
    expectVersion: null,
    recipe: null,
    help: false,
  };
  let i = 0;
  const takeValue = (name) => {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("-")) throw new Error(`${name} requires a value`);
    i += 1;
    return value;
  };
  for (; i < argv.length; i += 1) {
    switch (argv[i]) {
      case "--out":
        args.out = takeValue(argv[i]);
        break;
      case "--cache-dir":
        args.cacheDir = takeValue(argv[i]);
        break;
      case "--webkit-checkout":
        args.webkitCheckout = takeValue(argv[i]);
        break;
      case "--only":
        args.only = takeValue(argv[i]);
        break;
      case "--temp-dir":
        args.tempDir = takeValue(argv[i]);
        break;
      case "--product-version":
        args.productVersion = takeValue(argv[i]);
        break;
      case "--expect-version":
        args.expectVersion = takeValue(argv[i]);
        break;
      case "--recipe":
        args.recipe = takeValue(argv[i]);
        break;
      case "-h":
      case "--help":
        args.help = true;
        break;
      default:
        throw new Error(`unknown argument: ${argv[i]}`);
    }
  }
  return args;
}

/**
 * Build the selected sources and write the manifest last. Returns the
 * per-source manifest entries. The own temporary directory is always removed;
 * on failure no manifest is written, so a partial run never looks complete.
 */
export async function main(argv = process.argv.slice(2), options = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(USAGE);
    return [];
  }
  const root = options.repoRoot ?? (await repoRoot());
  const recipePath = args.recipe ? resolve(args.recipe) : join(root, RECIPE_PATH);
  const recipe = await readRecipe(recipePath);
  const only = args.only ? args.only.split(",").map((part) => part.trim()).filter(Boolean) : null;
  if (only) {
    for (const component of only) {
      if (!(component in ALLOWLIST)) throw new Error(`unknown source component in --only: ${component}`);
    }
  }
  const sources = only ? recipe.sources.filter((source) => only.includes(source.component)) : recipe.sources;
  if (sources.length === 0) throw new Error("--only selected no sources");
  const productVersion = args.productVersion ?? (await readProductVersion(root));
  if (args.expectVersion) {
    const expected = String(args.expectVersion).replace(/^v/, "");
    if (productVersion !== expected) {
      throw new Error(`product version is ${productVersion}; --expect-version asked for ${args.expectVersion}`);
    }
  }
  const base = args.tempDir ? resolve(args.tempDir) : tmpdir();
  // Always a unique own directory: cleanup removes only what this run created.
  const tempDir = await mkdtemp(join(base, "pinar-source-archives-"));
  const outDir = resolve(args.out ?? join(root, "dist", "legal-sources"));
  await mkdir(outDir, { recursive: true });
  const ctx = {
    tempDir,
    outDir,
    cacheDir: args.cacheDir ? resolve(args.cacheDir) : null,
    webkitCheckout: args.webkitCheckout ? resolve(args.webkitCheckout) : null,
    timeouts: { ...DEFAULT_TIMEOUTS, ...(options.timeouts ?? {}) },
    fetcher: options.fetcher,
    log: options.log ?? console.log,
  };
  ctx.log(`source-archives: building ${sources.map((source) => source.component).join(", ")} into ${outDir}`);
  const entries = [];
  try {
    for (const spec of sources) {
      ctx.log(`source-archives: ${spec.component} ...`);
      entries.push(spec.component === "webkit" ? await buildWebkitSource(spec, ctx) : await buildCodeloadSource(spec, ctx));
    }
    // Manifest last: it exists only when every selected archive is complete.
    await writeFile(join(outDir, MANIFEST_NAME), buildManifest({ productVersion, entries }), "utf8");
    for (const entry of entries) {
      ctx.log(`source-archives: ${entry.archive} ${entry.bytes} bytes sha256=${entry.sha256} (${entry.members} members)`);
    }
    ctx.log(`source-archives: ${MANIFEST_NAME} written (productVersion ${productVersion})`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
  return entries;
}

if (import.meta.main) {
  main()
    .then(() => {
      process.exit(0);
    })
    .catch((error) => {
      console.error(`source-archives: ${error.message}`);
      process.exit(1);
    });
}
