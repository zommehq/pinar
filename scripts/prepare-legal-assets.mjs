/**
 * scripts/prepare-legal-assets.mjs — Pinar legal asset preparation + staging.
 *
 * Prepares the canonical legal package for a build scope and stages it where
 * the build consumes it:
 *
 *   scope      assembled from        staged into (relative to the repo root)
 *   web        dist/legal/web/       apps/server/public/licenses/  (EdgeR + cloud Vite builds)
 *   helper     dist/legal/helper/    apps/server/public/licenses/  (local server build)
 *   extension  dist/legal/extension/ extension/licenses/           (extension build)
 *
 * Flow (per scope — ALL materials are validated before anything is staged):
 *
 *   1. Resolve the repository root: from an explicit VERIFIED `root`
 *      parameter (must be a directory containing package.json) or from this
 *      module's own import.meta.url (scripts/.. = repo root). process.cwd is
 *      never guessed.
 *   2. Helper scope only: run the offline native-notices producer
 *      (scripts/native-notices.mjs, its stable exported `generate(repoRoot,
 *      outDir)` API — pure file I/O + crypto, NO network) into
 *      dist/legal/native/. Any producer failure (missing registry, hash
 *      drift, validation refusal) refuses the preparation — success is never
 *      faked while the native writer is unresolved. The assembly step then
 *      still enforces the agreed native contract (complete === true AND
 *      unresolved empty) — an incomplete native inventory is refused, no
 *      placeholder green.
 *   3. Assemble the scope through scripts/software-legal.mjs's assembleScope:
 *      the npm notices are REGENERATED ON EVERY invocation (no cache); an
 *      assembly failure stops the preparation (no stale fallback).
 *      SoftwareLegalError codes (missing-material, npm-material-unavailable,
 *      native-inventory-unresolved, …) propagate unchanged — the refusal is
 *      honest and specific.
 *   4. Validate the assembled scope dir against its own legal-manifest.json
 *      (every contract file present, bytes and sha256 match).
 *   5. Inspect the staging destination before writing anything: an entry that
 *      is not a regular file with a name in the current scope's contract file
 *      set, and not a known GENERATED file owned by another scope (the
 *      helper-generated RELINKING.md on a web/extension staging, or the
 *      web/extension-generated npm-inventory.json on a helper staging), is
 *      REFUSED — symlinks and directories are always refused. No recursive
 *      unknown cleanup, ever: user assets, symlinks and subdirectories are
 *      never deleted, and the destination's prior bytes are preserved
 *      untouched on refusal.
 *   6. Stage the exact assembled contract files (only generated known file
 *      names, no arbitrary input file copy). These are SEQUENTIAL writes,
 *      not a transaction: a crash mid-sequence can leave the destination
 *      partially updated; re-running converges because the content is
 *      deterministic.
 *   7. Only after step 6 fully succeeds: remove the obsolete generated file
 *      of the other scope family (helper <-> web/extension transitions), so
 *      no stale generated file of the wrong scope remains.
 *
 * Vite adapter (prepareLegalAssetsVitePlugin): a minimal Vite-compatible
 * plugin object that prepares in `configResolved`, before Vite snapshots
 * publicDir for development or copies it into the build output. Omitting
 * apply enables both commands. Deliberately: no watch loop on public files
 * (no addWatchFile), no provider integration, no Vite-context usage — the
 * hook is `this`-independent and root resolution comes from step 1. No new
 * dependencies and no child CLI at all (the native producer runs in-process
 * through its exported API), so process.execPath is never assumed to be Bun
 * and no user path or shell string is involved.
 *
 * No network at runtime (the npm regeneration reads the installed closure +
 * tracked records; the native producer is offline by design). No env-based
 * bypass: every override is a function parameter (root, distDir, destDir,
 * regenerateNpm, runNativeProducer, runtime) — the production gates are not
 * bypassable through the environment.
 *
 * Usage:
 *   bun scripts/prepare-legal-assets.mjs --scope web --scope extension [--root <repo>] [--dist <dir>]
 *
 * Exit codes: 0 when every requested scope was staged; 1 when any requested
 * scope failed (a failed scope stages nothing; successful sibling scopes
 * keep their staged outputs).
 */

import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

import { SCOPES, SoftwareLegalError, assembleScope } from './software-legal.mjs';
import { sha256Hex } from './npm-notices.mjs';
import { generate as generateNativeNotices } from './native-notices.mjs';

export const PLUGIN_NAME = 'pinar-prepare-legal-assets';

/** Staging destination (relative to the repo root) per build scope. */
export const DEST_DIR_BY_SCOPE = {
  web: join('apps', 'server', 'public', 'licenses'),
  helper: join('apps', 'server', 'public', 'licenses'),
  extension: join('extension', 'licenses'),
};

/**
 * Generated file names owned by a specific scope family. When the current
 * scope belongs to the OTHER family, the leftover file from a previous run
 * is obsolete and is removed only AFTER the new scope is fully staged (never
 * before, never partially). Only these exact generated names are ever
 * removed — no recursive unknown cleanup, ever.
 */
const OBSOLETED_GENERATED_FILES = {
  'RELINKING.md': ['helper'], // only the helper scope generates it
  'npm-inventory.json': ['web', 'extension'], // only the web/extension scopes generate it
};

/** Fatal, human-readable preparation failure with a stable machine code. */
export class PrepareLegalAssetsError extends Error {
  constructor(code, details) {
    super(details[0]);
    this.name = 'PrepareLegalAssetsError';
    this.code = code;
    this.details = details;
    this.message = `prepare-legal-assets: ${code}\n${details.join('\n')}`;
  }
}

function isDirectory(absPath) {
  try {
    return statSync(absPath).isDirectory();
  } catch {
    return false;
  }
}

function isRegularFile(absPath) {
  try {
    return statSync(absPath).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve the repository root: an explicit root must be a directory with a
 * package.json (verified, not trusted); the default is derived from this
 * module's import.meta.url (scripts/.. = repo root), never from process.cwd.
 */
export function resolveRepoRoot(explicitRoot) {
  if (typeof explicitRoot === 'string' && explicitRoot.trim() !== '') {
    if (!isDirectory(explicitRoot)) throw new PrepareLegalAssetsError('bad-root', [`${explicitRoot} is not a directory`]);
    if (!isRegularFile(join(explicitRoot, 'package.json'))) {
      throw new PrepareLegalAssetsError('bad-root', [`${explicitRoot} has no package.json (not a verified repository root)`]);
    }
    return explicitRoot;
  }
  const derived = dirname(dirname(fileURLToPath(import.meta.url))); // scripts/.. = repo root
  if (!isDirectory(derived) || !isRegularFile(join(derived, 'package.json'))) {
    throw new PrepareLegalAssetsError('bad-root', [
      `derived repository root ${derived} (from import.meta.url) is missing package.json; pass an explicit verified root`,
    ]);
  }
  return derived;
}

/**
 * Prepare one scope: (helper) run the offline native producer, assemble the
 * scope (fresh npm regeneration, native contract enforcement), validate the
 * assembled scope against its manifest, inspect the destination (refuse on
 * unrecognized entries), stage the exact contract files sequentially, then
 * remove the obsolete helper-generated RELINKING.md on a helper → non-helper
 * transition. Throws PrepareLegalAssetsError (bad-input, bad-root,
 * native-producer-failed, destination-not-directory, unrecognized-destination,
 * staging-validation-failed) or propagates SoftwareLegalError from the
 * assembly unchanged.
 */
export async function prepareLegalAssets(opts = {}) {
  const scope = opts.scope;
  if (typeof scope !== 'string' || !SCOPES.includes(scope)) {
    throw new PrepareLegalAssetsError('bad-input', [`scope must be one of: ${SCOPES.join(', ')} (got: ${JSON.stringify(scope)})`]);
  }
  const root = resolveRepoRoot(opts.root);
  const distDir = typeof opts.distDir === 'string' && opts.distDir !== '' ? opts.distDir : join(root, 'dist');
  const destDir = typeof opts.destDir === 'string' && opts.destDir !== '' ? opts.destDir : join(root, DEST_DIR_BY_SCOPE[scope]);

  // (2) helper scope: run the offline native-notices producer FIRST, in-process
  // through its stable exported API (no child CLI, no network, no rebuild).
  if (scope === 'helper') {
    const nativeOutDir = join(distDir, 'legal', 'native');
    const run = opts.runNativeProducer ?? ((rootPath, outDir) => generateNativeNotices(rootPath, outDir));
    try {
      run(root, nativeOutDir);
    } catch (err) {
      throw new PrepareLegalAssetsError('native-producer-failed', [
        'the offline native-notices producer failed; the helper scope refuses to prepare (no placeholder green, no fake success):',
        `    ${err?.message ?? String(err)}`,
      ]);
    }
    // The assembly still enforces the complete/unresolved contract below: an
    // incomplete native inventory is refused even when the producer wrote.
  }

  // (3) assemble the scope (npm notices regenerated on this invocation).
  const runtime =
    opts.runtime ?? { bun: typeof Bun !== 'undefined' ? Bun.version : `node/${process.versions.node}`, platform: process.platform };
  const assembled = await assembleScope({ root, distDir, scope, runtime, regenerateNpm: opts.regenerateNpm });

  // (4) validate the assembled scope against its own manifest before staging.
  const scopeDir = join(distDir, 'legal', scope);
  const manifestAbs = join(scopeDir, 'legal-manifest.json');
  if (!isRegularFile(manifestAbs)) throw new PrepareLegalAssetsError('staging-validation-failed', [`assembled scope is missing ${join('dist', 'legal', scope, 'legal-manifest.json')}`]);
  const manifestText = readFileSync(manifestAbs, 'utf8');
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (err) {
    throw new PrepareLegalAssetsError('staging-validation-failed', [`assembled legal-manifest.json is unparseable: ${err.message}`]);
  }
  const staged = [];
  for (const entry of manifest.files) {
    const abs = join(scopeDir, entry.path);
    if (!isRegularFile(abs)) throw new PrepareLegalAssetsError('staging-validation-failed', [`assembled file is missing: ${join('dist', 'legal', scope, entry.path)}`]);
    const buffer = readFileSync(abs);
    if (buffer.byteLength !== entry.bytes || sha256Hex(buffer) !== entry.sha256) {
      throw new PrepareLegalAssetsError('staging-validation-failed', [
        `assembled file does not match its manifest fingerprint: ${entry.path} (bytes ${buffer.byteLength} vs ${entry.bytes}; sha256 ${sha256Hex(buffer)} vs ${entry.sha256})`,
      ]);
    }
    staged.push({ name: entry.path, buffer, bytes: entry.bytes, sha256: entry.sha256 });
  }
  const manifestBuffer = Buffer.from(manifestText, 'utf8');
  staged.push({ name: 'legal-manifest.json', buffer: manifestBuffer, bytes: manifestBuffer.byteLength, sha256: sha256Hex(manifestBuffer) });

  // (5) inspect the destination BEFORE writing anything. The current scope's
  // contract file names may be overwritten; an obsolete generated file of the
  // other scope family (OBSOLETED_GENERATED_FILES) may be removed only after
  // the new scope is fully validated and written. Everything else — user
  // files, symlinks, directories — is refused.
  const knownNames = new Set(staged.map((f) => f.name));
  let destState = 'absent';
  try {
    const st = statSync(destDir);
    destState = st.isDirectory() ? 'directory' : st.isFile() ? 'file' : 'other';
  } catch {
    destState = 'absent';
  }
  if (destState === 'file' || destState === 'other') {
    throw new PrepareLegalAssetsError('destination-not-directory', [`the staging destination is not a directory: ${destDir}`]);
  }
  const obsolete = [];
  const unrecognized = [];
  if (destState === 'directory') {
    for (const entry of readdirSync(destDir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isFile()) {
        unrecognized.push(`${entry.name} (${entry.isSymbolicLink() ? 'symlink' : 'directory or other'})`);
        continue;
      }
      if (knownNames.has(entry.name)) continue;
      const generatingScopes = OBSOLETED_GENERATED_FILES[entry.name];
      if (generatingScopes && !generatingScopes.includes(scope)) {
        obsolete.push(entry.name);
        continue;
      }
      unrecognized.push(entry.name);
    }
  }
  if (unrecognized.length > 0) {
    throw new PrepareLegalAssetsError('unrecognized-destination', [
      `the staging destination ${destDir} contains entries this tool does not own; refusing to stage (prior contents preserved untouched):`,
      ...unrecognized.map((n) => `    ${n}`),
      '  user assets, symlinks and subdirectories are never deleted or overwritten by name; no recursive unknown cleanup.',
    ]);
  }

  // (6) stage: SEQUENTIAL writes of the exact contract file names (not a
  // transaction — see the module doc for the true behavior).
  mkdirSync(destDir, { recursive: true });
  const written = [];
  for (const file of staged) {
    writeFileSync(join(destDir, file.name), file.buffer);
    written.push({ name: file.name, bytes: file.bytes, sha256: file.sha256 });
  }

  // (7) only after every staged file is written: remove the obsolete
  // generated file(s) of the other scope family (helper <-> web/extension).
  const removedObsolete = [];
  for (const name of obsolete) {
    unlinkSync(join(destDir, name));
    removedObsolete.push(name);
  }

  const destLabel = typeof opts.destDir === 'string' && opts.destDir !== '' ? (relative(root, destDir).startsWith('..') ? destDir : relative(root, destDir)) : DEST_DIR_BY_SCOPE[scope];
  return {
    scope,
    stagedInto: destLabel,
    stagedFiles: written,
    removedObsolete,
    nativeProduced: scope === 'helper',
    npmRegenerated: assembled.npmRegenerated,
  };
}

/**
 * Minimal Vite-compatible plugin adapter (no new dependencies, no provider
 * integration). Runs prepareLegalAssets from `configResolved`, before the
 * build copy and development public-file snapshot. The hook is
 * `this`-independent (root/dist come from the explicit
 * verified root or import.meta.url, never the Vite context), and there is no
 * watch loop on the generated public files: preparation happens once per
 * startup, not per file change. A preparation failure fails the build/dev
 * start (build failure stops packaging; no old cached fallback).
 */
export function prepareLegalAssetsVitePlugin(opts = {}) {
  if (typeof opts.scope !== 'string' || !SCOPES.includes(opts.scope)) {
    throw new PrepareLegalAssetsError('bad-input', [`scope must be one of: ${SCOPES.join(', ')} (got: ${JSON.stringify(opts.scope)})`]);
  }
  return {
    name: PLUGIN_NAME,
    // serve + build by default: dev prepares at start, the build prepares
    // before publicDir is copied into the output.
    ...(opts.apply === undefined ? {} : { apply: opts.apply }),
    // Prepare before Vite snapshots publicDir for development or copies it
    // into a production build; buildStart is too late for that dev snapshot.
    async configResolved() {
      await prepareLegalAssets(opts);
    },
  };
}

/* ------------------------------------------------------------------ *
 * CLI.
 * ------------------------------------------------------------------ */

const HELP_TEXT = `Usage: bun scripts/prepare-legal-assets.mjs --scope <web|extension|helper> [...] [--root <repo>] [--dist <dir>]

Prepares and stages the assembled legal package for the requested scopes:
  web / helper -> apps/server/public/licenses/
  extension    -> extension/licenses/
The npm notices are REGENERATED ON EVERY run (no cache; a regeneration
failure is a hard refusal — stale material is never accepted). The helper
scope first runs the offline native-notices producer and refuses while its
inventory is incomplete (complete !== true or unresolved non-empty).
Unrecognized files/symlinks/directories in a staging destination refuse the
run (prior contents preserved untouched); on a helper -> web/extension
transition the obsolete generated RELINKING.md is removed only after the new
scope is fully staged.

Options:
  --scope <scope>  One of: web, extension, helper (repeatable).
  --root <dir>     Repository root (default: derived from this script's location).
  --dist <dir>     Dist directory containing legal/ (default: <root>/dist).
  -h, --help       Show this help.

Exit codes: 0 when every requested scope was staged; 1 when any requested
scope failed (a failed scope stages nothing).`;

function parseArgs(argv) {
  const args = { scopes: [], root: null, dist: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--scope') {
      const value = argv[++i];
      if (!SCOPES.includes(value)) throw new PrepareLegalAssetsError('bad-input', [`--scope must be one of: ${SCOPES.join(', ')} (got: ${value})`]);
      args.scopes.push(value);
    } else if (arg.startsWith('--scope=')) {
      const value = arg.slice('--scope='.length);
      if (!SCOPES.includes(value)) throw new PrepareLegalAssetsError('bad-input', [`--scope must be one of: ${SCOPES.join(', ')} (got: ${value})`]);
      args.scopes.push(value);
    } else if (arg === '--root') args.root = argv[++i];
    else if (arg.startsWith('--root=')) args.root = arg.slice('--root='.length);
    else if (arg === '--dist') args.dist = argv[++i];
    else if (arg.startsWith('--dist=')) args.dist = arg.slice('--dist='.length);
    else throw new PrepareLegalAssetsError('bad-input', [`unknown argument: ${arg} (see --help)`]);
  }
  if (!args.help && args.scopes.length === 0) {
    throw new PrepareLegalAssetsError('bad-input', ['nothing to do: pass at least one --scope <web|extension|helper>']);
  }
  return args;
}

export async function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof PrepareLegalAssetsError) {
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
  const root = resolveRepoRoot(args.root);
  const distDir = args.dist ?? join(root, 'dist');
  const requested = [...new Set(args.scopes)];
  const failures = [];
  for (const scope of requested) {
    try {
      const result = await prepareLegalAssets({ scope, root, distDir });
      console.log(`prepare-legal-assets: ${scope} staged into ${result.stagedInto}: ${result.stagedFiles.map((f) => f.name).join(', ')}`);
      for (const file of result.stagedFiles) console.log(`  ${file.sha256.slice(0, 16)}… ${file.name} (${file.bytes} bytes)`);
      if (result.removedObsolete.length > 0) console.log(`  removed obsolete: ${result.removedObsolete.join(', ')}`);
    } catch (err) {
      if (err instanceof PrepareLegalAssetsError || err instanceof SoftwareLegalError) {
        console.error(err.message);
        failures.push(scope);
        continue;
      }
      throw err;
    }
  }
  if (failures.length > 0) {
    console.error(`prepare-legal-assets: FAILED scopes: ${failures.join(', ')}; successful scopes keep their staged outputs.`);
    return 1;
  }
  return 0;
}

if (import.meta.main) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`prepare-legal-assets: unexpected error\n  - ${err?.stack ?? err}`);
      process.exitCode = 1;
    },
  );
}
