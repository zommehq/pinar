/**
 * scripts/npm-notices.mjs — deterministic NPM notice producer (CLI entry).
 *
 * Builds `dist/legal/npm/npm-notices.md` + `dist/legal/npm/npm-inventory.json`
 * from the INSTALLED npm production closure (`bun pm licenses --prod --json`).
 *
 * Scope (deliberately narrow, see the emitted note):
 *   - Conservative DECLARED production closure: may include build-only
 *     dependencies; it is NOT the exact emitted bundle graph.
 *   - NPM-only: no Bun/native runtime coverage and no compliance claim.
 *   - Platform-optional packages are reported as installed on this platform;
 *     do not compare this snapshot to a build from another platform.
 *
 * Module layout (one-way dependencies: entry -> core -> records/format):
 *   - scripts/npm-notice-records.mjs — shared primitives: error type, digests,
 *     strict UTF-8 decoding, filename/text predicates, bun store path
 *     parsing, producer constants, and the exact validation of the pinned
 *     npm-notice records (overrides + declarations);
 *   - scripts/npm-notices-format.mjs — deterministic rendering/serialization
 *     (stable JSON, the scope note, the npm-notices.md document);
 *   - scripts/npm-notices-core.mjs   — the pure grouping/resolution core
 *     (buildNpmNotices + named per-phase helpers);
 *   - this file — the public facade (stable re-exports), the FS adapters
 *     (readPackageFromDisk, resolveWorkspaceIdentities, collectBunLicenses)
 *     and the CLI (main).
 *
 * Behavior (implemented in the core, documented here for the record):
 *   - Splits bun's multi-version rows on the version embedded in each
 *     `node_modules/.bun/<name>@<version>[+<hash>]` path and verifies the
 *     path's package.json name/version matches.
 *   - Reads conventional LICENSE/COPYING/NOTICE/OFL files (case-insensitive,
 *     incl. `LICENCE`, suffixed forms like `LICENSE-MIT.txt` and `LICENSE.BSD`,
 *     plus the bounded `license/` and `licenses/` subdirectories) at each
 *     resolved package root. Full original texts are kept verbatim; multiple
 *     notices stay intact. Label-only files are NOT accepted as notice text.
 *   - The FS adapter filters by conventional name BEFORE reading: native
 *     binaries, fonts and source blobs are never loaded just to be discarded.
 *   - Notice text and package metadata are decoded with fatal UTF-8: invalid
 *     bytes fail the run with a clear, stable error (package + file), never a
 *     silent substitution.
 *   - Dedupes identical data; rejects conflicts (row/path pairing,
 *     name@version metadata, per-file bytes across installs) instead of
 *     guessing.
 *   - First-party packages are excluded by actual workspace identity
 *     (name + version from workspace package.json files), not by namespace.
 *   - Missing / label-only notices fail the run with the exact
 *     name/version/paths and the declared primary source. A pinned override
 *     (`licenses/npm-notice-overrides.json`, keyed by exact installed
 *     version, with primary HTTPS sourceUrl, pinned ref/commit and the
 *     SHA-256 of the embedded upstream text) may resolve them when the
 *     upstream text exists. This producer never fetches or executes anything;
 *     the record carries the text.
 *   - A separate DECLARATION-ONLY resolution category (same file,
 *     `declarations` key) handles the documented case where a package
 *     declares a standard SPDX license but upstream distributes no
 *     copyright/license text at all. It preserves the installed package
 *     metadata verbatim (strictly pinned by the installed package.json
 *     SHA-256 plus the exact declared SPDX identifier and author), adds the
 *     canonical standard license text from a pinned SPDX license-list-data
 *     commit with hash, and is CLEARLY LABELLED as standard text referenced
 *     by the declaration — NOT an upstream-supplied original notice. No
 *     copyright year/holder is ever invented; canonical template
 *     placeholders are retained verbatim. Any installed/declared mismatch
 *     fails the run (declaration-mismatch); a missing notice with no record
 *     still fails (missing-notice).
 *   - Public generated files contain no absolute paths, home paths,
 *     timestamps/mtime or secrets; the lockfile hash and per-notice byte
 *     hashes are recorded. Output is deterministic (stable sort + key order).
 *
 * Usage: bun scripts/npm-notices.mjs --out-dir dist/legal/npm [--root <repo>]
 *
 * No network access is required (frozen install).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';

import {
  LICENSE_SUBDIRS,
  LOCKFILE_NAME,
  NpmNoticesError,
  OVERRIDES_RELATIVE_PATH,
  decodeUtf8Fatal,
  isConventionalNoticeFile,
  sha256Hex,
  sha256Text,
} from './npm-notice-records.mjs';
import { buildNpmNotices } from './npm-notices-core.mjs';

/* Stable public facade: the external export surface is unchanged. */
export {
  GENERATOR_NAME,
  GENERATOR_VERSION,
  LOCKFILE_NAME,
  OVERRIDES_RELATIVE_PATH,
  MAX_NOTICE_FILE_BYTES,
  NOTICE_BASES,
  LICENSE_SUBDIRS,
  NpmNoticesError,
  sha256Hex,
  sha256Text,
  decodeUtf8Fatal,
  isConventionalNoticeFile,
  isLabelOnlyText,
  parseBunPackagePath,
} from './npm-notice-records.mjs';
export { buildNpmNotices } from './npm-notices-core.mjs';

function isRegularFile(absPath) {
  try {
    return statSync(absPath).isFile();
  } catch {
    return false;
  }
}

/**
 * FS reader for one installed package root (CLI path; tests inject their own).
 * Returns { packageJson, packageJsonSha256, files } where files are the
 * regular files in the package root plus the bounded `license/` /
 * `licenses/` subdirectories (one level), with package-root-relative names.
 *
 * Filenames are filtered by the conventional-notice predicate BEFORE any
 * read: only LICENSE/COPYING/NOTICE/OFL-family files are loaded, and
 * package.json is read separately below. Native binaries, fonts and source
 * blobs are never read just to be discarded. The core re-applies the same
 * predicate on basenames, so injected readers that return unfiltered files
 * are still handled.
 *
 * packageJsonSha256 is the sha256 of the raw package.json bytes
 * (declaration-only pinning). package.json and notice texts are decoded with
 * fatal UTF-8: invalid bytes fail with a clear, stable error (path, no
 * content dump), never a silent substitution.
 */
export function readPackageFromDisk(absPath) {
  if (!existsSync(absPath) || !statSync(absPath).isDirectory()) {
    throw new NpmNoticesError('bad-path', [`not a directory: ${absPath}`]);
  }
  const dirs = [absPath];
  for (const sub of readdirSync(absPath, { withFileTypes: true })) {
    if (sub.isDirectory() && LICENSE_SUBDIRS.includes(sub.name.toLowerCase())) {
      dirs.push(join(absPath, sub.name));
    }
  }
  const files = [];
  for (const d of dirs) {
    const prefix = d === absPath ? '' : `${basename(d).toLowerCase()}/`;
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      // Filter by conventional notice name BEFORE reading the bytes.
      if (!isConventionalNoticeFile(entry.name)) continue;
      const abs = join(d, entry.name);
      files.push({ name: prefix + entry.name, bytes: readFileSync(abs) });
    }
  }
  const packageJsonPath = join(absPath, 'package.json');
  if (!isRegularFile(packageJsonPath)) {
    throw new NpmNoticesError('bad-path', [`no package.json in ${absPath}`]);
  }
  const packageJsonBytes = readFileSync(packageJsonPath);
  let packageJsonText;
  try {
    packageJsonText = decodeUtf8Fatal(packageJsonBytes);
  } catch {
    throw new NpmNoticesError('bad-encoding', [`package.json at ${packageJsonPath} is not valid UTF-8`]);
  }
  let packageJson;
  try {
    packageJson = JSON.parse(packageJsonText);
  } catch (err) {
    throw new NpmNoticesError('bad-path', [`unparseable package.json at ${packageJsonPath}: ${err.message}`]);
  }
  return { packageJson, packageJsonSha256: sha256Hex(packageJsonBytes), files };
}

/**
 * Resolve first-party workspace identities (name + version) from the root
 * package.json `workspaces` globs. Supports single-segment `*` globs, which
 * covers this repository's layout.
 */
export function resolveWorkspaceIdentities(rootDir) {
  const rootPkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  const identities = [];
  const seen = new Set();
  const globs = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : [];
  for (const glob of globs) {
    if (typeof glob !== 'string') continue;
    const candidates = [];
    if (glob.includes('*')) {
      const parts = glob.split('/');
      if (parts.some((p) => p !== '*' && !p.includes('*')) && parts.filter((p) => p === '*').length !== 1) continue;
      const head = parts.slice(0, parts.indexOf('*')).join('/');
      const tail = parts.slice(parts.indexOf('*') + 1).join('/');
      const base = head ? join(rootDir, head) : rootDir;
      if (!existsSync(base)) continue;
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = tail ? join(base, entry.name, tail) : join(base, entry.name);
        if (isRegularFile(join(candidate, 'package.json'))) candidates.push(candidate);
      }
    } else if (isRegularFile(join(rootDir, glob, 'package.json'))) {
      candidates.push(join(rootDir, glob));
    }
    for (const dir of candidates.sort()) {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      if (typeof pkg.name === 'string' && typeof pkg.version === 'string') {
        const id = `${pkg.name}@${pkg.version}`;
        if (!seen.has(id)) {
          seen.add(id);
          identities.push({ name: pkg.name, version: pkg.version });
        }
      }
    }
  }
  return identities;
}

/** Run `bun pm licenses --prod --json` in the repository root (frozen install: no network). */
export function collectBunLicenses(rootDir, bunBin = 'bun') {
  let stdout;
  try {
    stdout = execFileSync(bunBin, ['pm', 'licenses', '--prod', '--json'], {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const detail = typeof err?.stderr === 'string' && err.stderr.trim() !== '' ? err.stderr.trim() : err.message;
    throw new NpmNoticesError('bun-pm-failed', [`bun pm licenses --prod --json failed: ${detail}`]);
  }
  try {
    return JSON.parse(stdout);
  } catch (err) {
    throw new NpmNoticesError('bad-input', [`bun pm licenses --prod --json returned unparseable JSON: ${err.message}`]);
  }
}

function parseArgs(argv) {
  const args = { outDir: null, root: process.cwd(), help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--out-dir') args.outDir = argv[++i];
    else if (arg.startsWith('--out-dir=')) args.outDir = arg.slice('--out-dir='.length);
    else if (arg === '--root') args.root = argv[++i];
    else if (arg.startsWith('--root=')) args.root = arg.slice('--root='.length);
    else throw new NpmNoticesError('bad-input', [`unknown argument: ${arg} (see --help)`]);
  }
  return args;
}

const HELP_TEXT = `Usage: bun scripts/npm-notices.mjs --out-dir dist/legal/npm [--root <repo>]

Options:
  --out-dir <dir>  Directory that receives npm-notices.md and npm-inventory.json (created if missing).
  --root <dir>     Repository root containing package.json, bun.lock and node_modules (default: cwd).
  -h, --help       Show this help.

Exit codes: 0 on success; 1 on conflict / missing notice / invalid override /
invalid declaration / declaration mismatch / bad input
(no output files are written when the run fails).`;

export async function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof NpmNoticesError) {
      console.error(HELP_TEXT);
      console.error(`\n${err.message}`);
      return 1;
    }
    throw err;
  }
  if (args.help) {
    console.log(HELP_TEXT);
    return 0;
  }
  if (args.outDir === null || args.outDir === '') {
    console.error(HELP_TEXT);
    console.error('\nerror: --out-dir is required');
    return 1;
  }
  const root = args.root;
  if (!isRegularFile(join(root, 'package.json'))) {
    console.error(`npm-notices: bad-input\n  - no package.json in repo root: ${root}`);
    return 1;
  }
  const lockfilePath = join(root, LOCKFILE_NAME);
  if (!isRegularFile(lockfilePath)) {
    console.error(`npm-notices: bad-input\n  - no ${LOCKFILE_NAME} in repo root: ${root}`);
    return 1;
  }
  let records = null;
  let recordsSha256 = null;
  const recordsPath = join(root, OVERRIDES_RELATIVE_PATH);
  if (isRegularFile(recordsPath)) {
    const raw = readFileSync(recordsPath, 'utf8');
    recordsSha256 = sha256Text(raw);
    try {
      records = JSON.parse(raw);
    } catch (err) {
      console.error(`npm-notices: invalid-override\n  - ${OVERRIDES_RELATIVE_PATH}: unparseable JSON: ${err.message}`);
      return 1;
    }
  }
  let workspaces;
  try {
    workspaces = resolveWorkspaceIdentities(root);
  } catch (err) {
    console.error(`npm-notices: bad-input\n  - ${err.message}`);
    return 1;
  }
  const rows = collectBunLicenses(root);
  try {
    const result = await buildNpmNotices({
      rows,
      workspaces,
      readPackage: readPackageFromDisk,
      records,
      lockfileSha256: sha256Text(readFileSync(lockfilePath, 'utf8')),
      platform: process.platform,
      recordsSha256,
    });
    mkdirSync(args.outDir, { recursive: true });
    writeFileSync(join(args.outDir, 'npm-notices.md'), result.markdown);
    writeFileSync(join(args.outDir, 'npm-inventory.json'), result.inventoryJson);
    const overridden = result.packages.filter((p) => p.noticeSource === 'upstream-override').length;
    const declared = result.packages.filter((p) => p.noticeSource === 'declaration-only').length;
    console.log(
      `npm-notices: ${result.packages.length} packages (${overridden} via upstream override, ${declared} declaration-only), ` +
        `${result.firstPartyExcluded.length} first-party excluded; wrote ${join(args.outDir, 'npm-notices.md')} and ${join(args.outDir, 'npm-inventory.json')}`,
    );
    return 0;
  } catch (err) {
    if (err instanceof NpmNoticesError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
}

if (import.meta.main) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`npm-notices: unexpected error\n  - ${err?.stack ?? err}`);
      process.exitCode = 1;
    },
  );
}
