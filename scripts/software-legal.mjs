/**
 * Pinar deterministic software legal assembly (phase 1).
 *
 * Assembles the canonical legal package for the three shipped scopes
 * (`web`, `extension`, `helper`) into the git-ignored `dist/legal/<scope>/`
 * directories from:
 *
 *   - `EULA.md` (repo root) and `licenses/legacy-license.txt` — copied with
 *     EXACT canonical bytes (never re-serialized or re-wrapped);
 *   - the npm full notices + inventory (`dist/legal/npm/`, produced by
 *     `scripts/npm-notices.mjs`) — REGENERATED ON EVERY assembly invocation
 *     from the exact installed closure and the tracked records, through that
 *     producer's tested exported functions (no subprocess of this script's
 *     own; the npm producer's `collectBunLicenses` already uses an argv
 *     array, no shell interpolation). There is deliberately NO cache-
 *     freshness branch: a cache keyed on the lockfile alone would ignore
 *     changed records, generator version, platform and corrupted notice
 *     bytes. A regeneration failure is a hard refusal — stale material on
 *     disk is never accepted as a fallback.
 *   - (helper only) the native full notices + inventory
 *     (`dist/legal/native/`, produced by the native notices producer) and
 *     `licenses/RELINKING.md`.
 *
 * Per-scope contracts (exact file sets, written only after ALL required
 * materials for the scope have been validated — no partial package is ever
 * labelled complete):
 *
 *   web / extension:
 *     { EULA.md, THIRD-PARTY-NOTICES.md, LEGACY-LICENSE.txt,
 *       npm-inventory.json, legal-manifest.json }
 *     — the notices label the conservative declared npm production closure
 *       and state explicitly that the scope does NOT ship the Bun/native
 *       runtime.
 *
 *   helper:
 *     { EULA.md, THIRD-PARTY-NOTICES.md, LEGACY-LICENSE.txt,
 *       RELINKING.md, legal-manifest.json }
 *     — THIRD-PARTY-NOTICES.md concatenates the npm and native notices with
 *       explicit section separators (original notice bytes are never
 *       rewritten). `pinar.mjs` is NOT part of this assembly (it is built
 *       separately by the helper-object author after the local Nitro build).
 *       The helper scope REFUSES (no placeholder green) while the native
 *       inventory is missing, unparseable, or reports unresolved
 *       components, and while `licenses/RELINKING.md` is missing.
 *
 * `legal-manifest.json` (per scope) carries portable hashes/sizes of every
 * written file and of every source material (relative paths only), the
 * bun.lock fingerprint, the npm generator/records fingerprints, and the
 * scope/runtime provenance (bun version + platform). No timestamps, no
 * absolute/private paths, no environment values.
 *
 * Deterministic: same inputs ⇒ byte-identical outputs (stable key order,
 * no clock, no environment).
 *
 * Usage:
 *   bun scripts/software-legal.mjs --all [--root <repo>] [--dist <dir>]
 *   bun scripts/software-legal.mjs --scope web --scope extension [...]
 *
 * Exit codes: 0 when every requested scope assembled; 1 when any requested
 * scope fails (successful scopes keep their complete outputs; a failed
 * scope writes nothing).
 */

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  LOCKFILE_NAME,
  OVERRIDES_RELATIVE_PATH,
  buildNpmNotices,
  collectBunLicenses,
  readPackageFromDisk,
  resolveWorkspaceIdentities,
  sha256Hex,
  sha256Text,
} from './npm-notices.mjs';

export const GENERATOR_NAME = 'pinar/software-legal';
export const GENERATOR_VERSION = '1';

export const EULA_SOURCE = 'EULA.md';
// Slash literals on purpose (never join()): these labels are embedded in the
// generated legal-manifest.json / THIRD-PARTY-NOTICES.md and in refusal
// messages, and must be byte-identical on every platform. FS reads use
// join(distDir, ...) with the relative parts, which Node accepts on Windows.
export const LEGACY_SOURCE = 'licenses/legacy-license.txt';
// display/fingerprint labels for the produced scope dirs (relative to the repo root);
// absolute paths are derived as join(distDir, 'legal', <scope>) where distDir is the dist dir itself.
export const NPM_SCOPE_DIR = 'dist/legal/npm';
export const NATIVE_SCOPE_DIR = 'dist/legal/native';
export const NPM_NOTICES_FILE = 'npm-notices.md';
export const NPM_INVENTORY_FILE = 'npm-inventory.json';
export const NATIVE_NOTICES_FILE = 'native-notices.md';
export const NATIVE_INVENTORY_FILE = 'native-inventory.json';
export const RELINKING_SOURCE = 'licenses/RELINKING.md';

export const SCOPES = ['web', 'extension', 'helper'];

const SCOPE_SPECS = {
  web: {
    note:
      'Web application scope. Ships the web application only; it does NOT ship the Bun/native runtime, so no native runtime coverage is claimed in this scope.',
    files: ['EULA.md', 'THIRD-PARTY-NOTICES.md', 'LEGACY-LICENSE.txt', 'npm-inventory.json', 'legal-manifest.json'],
    native: false,
    relinking: false,
  },
  extension: {
    note:
      'Browser extension scope. Ships the extension only; it does NOT ship the Bun/native runtime, so no native runtime coverage is claimed in this scope.',
    files: ['EULA.md', 'THIRD-PARTY-NOTICES.md', 'LEGACY-LICENSE.txt', 'npm-inventory.json', 'legal-manifest.json'],
    native: false,
    relinking: false,
  },
  helper: {
    note:
      'Helper scope. Includes the npm production closure and the native runtime materials produced by the native notices producer; the native section carries its own scope notes and limitations.',
    files: ['EULA.md', 'THIRD-PARTY-NOTICES.md', 'LEGACY-LICENSE.txt', 'RELINKING.md', 'legal-manifest.json'],
    native: true,
    relinking: true,
  },
};

/** Fatal, human-readable assembly failure with a stable machine code. */
export class SoftwareLegalError extends Error {
  constructor(code, details) {
    super(details[0]);
    this.name = 'SoftwareLegalError';
    this.code = code;
    this.details = details;
    this.message = `software-legal: ${code}\n${details.join('\n')}`;
  }
}

function isRegularFile(absPath) {
  try {
    return statSync(absPath).isFile();
  } catch {
    return false;
  }
}

function readRequiredFile(root, relPath, what) {
  const abs = join(root, relPath);
  if (!isRegularFile(abs)) {
    throw new SoftwareLegalError('missing-material', [
      `required ${what} is missing: ${relPath}`,
      '  all required materials are validated before any output is written.',
    ]);
  }
  const buf = readFileSync(abs);
  if (buf.byteLength === 0) {
    throw new SoftwareLegalError('empty-material', [`required ${what} is empty: ${relPath}`]);
  }
  return { relPath, buffer: buf, bytes: buf.byteLength, sha256: sha256Hex(buf) };
}

/** Deterministic JSON with sorted object keys (stable across runs). */
function stableStringify(value, indent = 0, finalIndent = 0) {
  const pad = ' '.repeat(indent);
  const inner = ' '.repeat(indent + 2);
  const tail = ' '.repeat(finalIndent);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => `${inner}${stableStringify(item, indent + 2, indent)}`);
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    if (keys.length === 0) return '{}';
    const items = keys.map((key) => `${inner}${JSON.stringify(key)}: ${stableStringify(value[key], indent + 2, indent)}`);
    return `{\n${items.join(',\n')}\n${pad}}`;
  }
  return JSON.stringify(value);
}

function jsonDocument(value) {
  return `${stableStringify(value)}\n`;
}

/* ------------------------------------------------------------------ *
 * npm material: regenerated on EVERY invocation through the npm producer's
 * tested exported functions (no cache-freshness branch, no fallback to
 * stale material on regeneration failure).
 * ------------------------------------------------------------------ */

export async function regenerateNpmMaterial({ root, distDir }) {
  const rows = collectBunLicenses(root);
  const workspaces = resolveWorkspaceIdentities(root);
  let records = null;
  let recordsSha256 = null;
  const recordsPath = join(root, OVERRIDES_RELATIVE_PATH);
  if (isRegularFile(recordsPath)) {
    const raw = readFileSync(recordsPath, 'utf8');
    recordsSha256 = sha256Text(raw);
    try {
      records = JSON.parse(raw);
    } catch (err) {
      throw new SoftwareLegalError('bad-input', [`${OVERRIDES_RELATIVE_PATH} is unparseable: ${err.message}`]);
    }
  }
  const result = await buildNpmNotices({
    rows,
    workspaces,
    readPackage: readPackageFromDisk,
    records,
    lockfileSha256: sha256Text(readFileSync(join(root, LOCKFILE_NAME), 'utf8')),
    platform: process.platform,
    recordsSha256,
  });
  const npmDir = join(distDir, 'legal', 'npm');
  mkdirSync(npmDir, { recursive: true });
  writeFileSync(join(npmDir, NPM_NOTICES_FILE), result.markdown);
  writeFileSync(join(npmDir, NPM_INVENTORY_FILE), result.inventoryJson);
  return result;
}

/**
 * Establish the npm material for one assembly invocation by REGENERATING it
 * through `regenerateNpm` (default: regenerateNpmMaterial) from the exact
 * installed closure and the tracked records. Deliberately no cache:
 * accepting `dist/legal/npm/` merely because the lockfile is unchanged would
 * miss changed records, generator version drift, platform differences and
 * corrupted notice bytes. If regeneration fails, the pre-existing material
 * is NOT accepted — the caller gets a hard refusal and no scope output.
 */
export async function ensureNpmMaterial(root, distDir, { regenerateNpm = regenerateNpmMaterial } = {}) {
  const npmDir = join(distDir, 'legal', 'npm');
  const noticesPath = join(npmDir, NPM_NOTICES_FILE);
  const inventoryPath = join(npmDir, NPM_INVENTORY_FILE);
  const lockfilePath = join(root, LOCKFILE_NAME);
  if (!isRegularFile(lockfilePath)) {
    throw new SoftwareLegalError('missing-material', [`required lockfile is missing: ${LOCKFILE_NAME}`]);
  }
  try {
    await regenerateNpm({ root, distDir });
  } catch (err) {
    if (err instanceof SoftwareLegalError) throw err;
    throw new SoftwareLegalError('npm-material-unavailable', [
      `npm notices material regeneration failed:`,
      `    ${err?.message ?? String(err)}`,
      '  no scope output is written while the npm material cannot be established (no stale fallback).',
    ]);
  }
  if (!isRegularFile(noticesPath) || !isRegularFile(inventoryPath)) {
    throw new SoftwareLegalError('bad-input', [
      `regeneration did not write the npm material (expected ${NPM_NOTICES_FILE} + ${NPM_INVENTORY_FILE} in the npm scope dir)`,
    ]);
  }
  const inventoryText = readFileSync(inventoryPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(inventoryText);
  } catch (err) {
    throw new SoftwareLegalError('bad-input', [`regenerated ${NPM_INVENTORY_FILE} is unparseable: ${err.message}`]);
  }
  return { notices: readFileSync(noticesPath), inventory: parsed, inventoryText, regenerated: true };
}

/* ------------------------------------------------------------------ *
 * native material (helper only): refuse missing / unresolved.
 * ------------------------------------------------------------------ */

/**
 * Native inventory contract (agreed with the native producer, root-confirmed):
 *   `complete: boolean` — the run resolved every required native component;
 *   `unresolved: []`    — exact names of components whose notice text could
 *                         not be vendored (empty when complete).
 * Incomplete output MAY exist on disk; the helper assembly must REFUSE it.
 * Acceptance is therefore: `complete === true` AND `unresolved` is an array
 * AND `unresolved` is empty. Anything else is refused with the exact reason.
 */
export function findUnresolvedMarkers(inventory) {
  const found = [];
  if (inventory === null || typeof inventory !== 'object' || Array.isArray(inventory)) {
    found.push('inventory: not a JSON object');
    return found;
  }
  if (typeof inventory.complete !== 'boolean') {
    found.push('inventory.complete is missing or not a boolean (agreed contract: complete:boolean, unresolved:[])');
  } else if (inventory.complete === false) {
    found.push('inventory.complete=false (incomplete native output; no placeholder green)');
  }
  if (inventory.unresolved !== undefined && !Array.isArray(inventory.unresolved)) {
    found.push('inventory.unresolved is not an array (agreed contract: unresolved:[])');
  } else if (Array.isArray(inventory.unresolved) && inventory.unresolved.length > 0) {
    const names = inventory.unresolved
      .map((v) => (typeof v === 'string' ? v : v?.name ? String(v.name) : JSON.stringify(v)))
      .slice(0, 12)
      .join(', ');
    found.push(
      `inventory.unresolved has ${inventory.unresolved.length} unresolved component${inventory.unresolved.length === 1 ? '' : 's'}${names ? ` (${names})` : ''}`,
    );
  }
  return found;
}

function readNativeMaterial(root, distDir) {
  void root;
  const nativeDir = join(distDir, 'legal', 'native');
  const missing = [];
  if (!isRegularFile(join(nativeDir, NATIVE_NOTICES_FILE))) missing.push(`${NATIVE_SCOPE_DIR}/${NATIVE_NOTICES_FILE}`);
  if (!isRegularFile(join(nativeDir, NATIVE_INVENTORY_FILE))) missing.push(`${NATIVE_SCOPE_DIR}/${NATIVE_INVENTORY_FILE}`);
  if (missing.length > 0) {
    throw new SoftwareLegalError('helper-missing-native', [
      'the helper scope requires the native notices output (producer: scripts/native-notices.mjs; not yet delivered):',
      ...missing.map((m) => `    missing: ${m}`),
      '  the helper scope refuses to assemble without it (no placeholder green).',
    ]);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(readFileSync(join(nativeDir, NATIVE_INVENTORY_FILE), 'utf8'));
  } catch (err) {
    throw new SoftwareLegalError('native-inventory-unresolved', [
      `native inventory is unparseable: ${NATIVE_SCOPE_DIR}/${NATIVE_INVENTORY_FILE}: ${err.message}`,
      '  the helper scope refuses to assemble on an unreadable native inventory.',
    ]);
  }
  const markers = findUnresolvedMarkers(parsed);
  if (markers.length > 0) {
    throw new SoftwareLegalError('native-inventory-unresolved', [
      'the native inventory reports unresolved components; the helper scope refuses (no placeholder green):',
      ...markers.map((m) => `    ${m}`),
    ]);
  }
  return {
    notices: readFileSync(join(nativeDir, NATIVE_NOTICES_FILE)),
    inventory: parsed,
  };
}

/* ------------------------------------------------------------------ *
 * pure core: build the scope file set + manifest (no FS, no clock).
 * ------------------------------------------------------------------ */

function npmSectionHeader(scope) {
  const lines = [
    '- NPM section: conservative declared npm production closure (`bun pm licenses --prod`) as installed on this platform. It may include build-only dependencies; it is NOT the exact emitted bundle graph. NPM-only: no native runtime coverage is claimed in this section and no compliance approval is implied.',
  ];
  if (!SCOPE_SPECS[scope].native) {
    lines.push('- This scope does NOT ship the Bun/native runtime.');
  } else {
    lines.push('- Native section: produced by the native notices producer; its own scope notes and limitations apply to it.');
    lines.push('- Source/relinking instructions: `RELINKING.md` (same directory).');
  }
  return lines;
}

function embedSection(title, sourceRel, buffer) {
  const sha = sha256Hex(buffer);
  return [
    `<!-- ===== BEGIN section: ${title} (source: ${sourceRel}; sha256 ${sha}; ${buffer.byteLength} bytes) ===== -->`,
    buffer.toString('utf8'),
    `<!-- ===== END section: ${title} ===== -->`,
  ].join('\n');
}

export function buildScopeFiles({
  scope,
  eula,
  legacy,
  npmNotices,
  npmInventory,
  nativeNotices = null,
  relinking = null,
  runtime,
}) {
  const spec = SCOPE_SPECS[scope];
  if (!spec) throw new SoftwareLegalError('bad-input', [`unknown scope: ${scope} (expected one of: ${SCOPES.join(', ')})`]);
  if (spec.native && (nativeNotices === null || relinking === null)) {
    throw new SoftwareLegalError('missing-material', ['the helper scope requires the native notices and RELINKING.md materials']);
  }
  if (!spec.native && (nativeNotices !== null || relinking !== null)) {
    throw new SoftwareLegalError('bad-input', [`scope ${scope} does not take native/RELINKING materials`]);
  }
  for (const [what, material] of [
    ['EULA.md', eula],
    [LEGACY_SOURCE, legacy],
    [NPM_NOTICES_FILE, npmNotices],
    [NPM_INVENTORY_FILE, npmInventory],
  ]) {
    if (material === null || material.byteLength === 0) {
      throw new SoftwareLegalError('missing-material', [`required material is missing/empty: ${what}`]);
    }
  }

  const noticesParts = [
    `# Third-Party Notices — Pinar ${scope}`,
    '',
    `- Scope: \`${scope}\` — ${spec.note}`,
    ...npmSectionHeader(scope),
    '',
    embedSection('npm production closure', `${NPM_SCOPE_DIR}/${NPM_NOTICES_FILE}`, npmNotices),
  ];
  if (spec.native) {
    noticesParts.push('');
    noticesParts.push(embedSection('native runtime', `${NATIVE_SCOPE_DIR}/${NATIVE_NOTICES_FILE}`, nativeNotices));
  }
  const thirdParty = Buffer.from(`${noticesParts.join('\n')}\n`, 'utf8');

  const files = [
    { name: 'EULA.md', buffer: eula },
    { name: 'THIRD-PARTY-NOTICES.md', buffer: thirdParty },
    { name: 'LEGACY-LICENSE.txt', buffer: legacy },
    ...(spec.native ? [{ name: 'RELINKING.md', buffer: relinking }] : []),
    ...(spec.native ? [] : [{ name: 'npm-inventory.json', buffer: npmInventory }]),
  ];
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (files.map((f) => f.name).join(',') !== [...spec.files].filter((f) => f !== 'legal-manifest.json').sort().join(',')) {
    throw new SoftwareLegalError('bad-input', ['internal contract file-set mismatch']);
  }

  let npmInventoryParsed;
  try {
    npmInventoryParsed = JSON.parse(npmInventory.toString('utf8'));
  } catch (err) {
    throw new SoftwareLegalError('bad-input', [`npm inventory material is unparseable JSON: ${err.message}`]);
  }
  const manifest = {
    generator: GENERATOR_NAME,
    generatorVersion: GENERATOR_VERSION,
    scope,
    note: spec.note,
    runtime: { bun: runtime.bun, platform: runtime.platform },
    inputs: {
      [EULA_SOURCE]: { bytes: eula.byteLength, sha256: sha256Hex(eula) },
      [`${NPM_SCOPE_DIR}/${NPM_INVENTORY_FILE}`]: {
        bytes: npmInventory.byteLength,
        sha256: sha256Hex(npmInventory),
        generator: npmInventoryParsed?.generator ?? null,
        lockfileSha256: npmInventoryParsed?.inputs?.lockfile?.sha256 ?? null,
        recordsSha256: npmInventoryParsed?.inputs?.records?.sha256 ?? null,
      },
      [`${NPM_SCOPE_DIR}/${NPM_NOTICES_FILE}`]: { bytes: npmNotices.byteLength, sha256: sha256Hex(npmNotices) },
      [LEGACY_SOURCE]: { bytes: legacy.byteLength, sha256: sha256Hex(legacy) },
      ...(spec.native
        ? {
            [`${NATIVE_SCOPE_DIR}/${NATIVE_NOTICES_FILE}`]: {
              bytes: nativeNotices.byteLength,
              sha256: sha256Hex(nativeNotices),
            },
          }
        : {}),
      ...(spec.native && relinking !== null ? { [RELINKING_SOURCE]: { bytes: relinking.byteLength, sha256: sha256Hex(relinking) } } : {}),
    },
    files: files.map((f) => ({ path: f.name, bytes: f.buffer.byteLength, sha256: sha256Hex(f.buffer) })),
  };
  const manifestBuffer = Buffer.from(jsonDocument(manifest), 'utf8');

  return {
    scope,
    files: files.map((f) => ({ name: f.name, buffer: f.buffer, bytes: f.buffer.byteLength, sha256: sha256Hex(f.buffer) })),
    manifest,
    manifestText: manifestBuffer.toString('utf8'),
    manifestBuffer,
  };
}

/* ------------------------------------------------------------------ *
 * scope assembly (disk layer).
 * ------------------------------------------------------------------ */

export async function assembleScope({ root, distDir, scope, runtime = { bun: Bun.version, platform: process.platform }, npmMaterial = null, regenerateNpm = regenerateNpmMaterial }) {
  const spec = SCOPE_SPECS[scope];
  if (!spec) throw new SoftwareLegalError('bad-input', [`unknown scope: ${scope} (expected one of: ${SCOPES.join(', ')})`]);

  // Validate EVERY required material before writing anything.
  const npm = npmMaterial ?? (await ensureNpmMaterial(root, distDir, { regenerateNpm }));
  const eula = readRequiredFile(root, EULA_SOURCE, 'canonical EULA');
  const legacy = readRequiredFile(root, LEGACY_SOURCE, 'legacy license text');
  let native = null;
  let relinking = null;
  if (spec.native) {
    native = readNativeMaterial(root, distDir);
    relinking = readRequiredFile(root, RELINKING_SOURCE, 'relinking instructions');
  }

  const built = buildScopeFiles({
    scope,
    eula: eula.buffer,
    legacy: legacy.buffer,
    npmNotices: npm.notices,
    npmInventory: Buffer.from(npm.inventoryText, 'utf8'),
    nativeNotices: native?.notices ?? null,
    relinking: relinking?.buffer ?? null,
    runtime,
  });

  // Write: only the exact contract file names, only into the known scope dir.
  const scopeDir = join(distDir, 'legal', scope);
  mkdirSync(scopeDir, { recursive: true });
  const written = [];
  for (const file of built.files) {
    writeFileSync(join(scopeDir, file.name), file.buffer);
    written.push({ name: file.name, bytes: file.bytes, sha256: file.sha256 });
  }
  writeFileSync(join(scopeDir, 'legal-manifest.json'), built.manifestBuffer);
  return {
    scope,
    dir: `dist/legal/${scope}`,
    files: [...written, { name: 'legal-manifest.json', bytes: built.manifestBuffer.byteLength, sha256: sha256Hex(built.manifestBuffer) }],
    manifest: built.manifest,
    npmRegenerated: npm.regenerated,
  };
}

/* ------------------------------------------------------------------ *
 * CLI.
 * ------------------------------------------------------------------ */

const HELP_TEXT = `Usage: bun scripts/software-legal.mjs --all | --scope <web|extension|helper> [...] [--root <repo>] [--dist <dir>]

Deterministically assembles dist/legal/<scope>/ for the requested scopes:
  web / extension: EULA.md, THIRD-PARTY-NOTICES.md, LEGACY-LICENSE.txt,
                   npm-inventory.json, legal-manifest.json
  helper:          EULA.md, THIRD-PARTY-NOTICES.md, LEGACY-LICENSE.txt,
                   RELINKING.md, legal-manifest.json
The npm notices/inventory (dist/legal/npm/) is REGENERATED ON EVERY run from
the exact installed closure and the tracked records (no cache; a
regeneration failure is a hard refusal — stale material is never accepted). The helper scope refuses while the
native notices/inventory (dist/legal/native/) is missing or unresolved, or
while licenses/RELINKING.md is missing.

Options:
  --all              Assemble web + extension + helper (helper may honestly
                     fail while native/RELINKING materials are pending).
  --scope <scope>    One of: web, extension, helper (repeatable).
  --root <dir>       Repository root containing EULA.md, licenses/, bun.lock
                     and dist/ (default: cwd).
  --dist <dir>       Dist directory containing legal/ (default: <root>/dist).
  -h, --help         Show this help.

Exit codes: 0 when every requested scope assembled; 1 when any requested
scope failed (successful scopes keep their complete outputs).`;

function parseArgs(argv) {
  const args = { scopes: [], all: false, root: process.cwd(), dist: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--all') args.all = true;
    else if (arg === '--scope') {
      const value = argv[++i];
      if (!SCOPES.includes(value)) throw new SoftwareLegalError('bad-input', [`--scope must be one of: ${SCOPES.join(', ')} (got: ${value})`]);
      args.scopes.push(value);
    } else if (arg.startsWith('--scope=')) {
      const value = arg.slice('--scope='.length);
      if (!SCOPES.includes(value)) throw new SoftwareLegalError('bad-input', [`--scope must be one of: ${SCOPES.join(', ')} (got: ${value})`]);
      args.scopes.push(value);
    } else if (arg === '--root') args.root = argv[++i];
    else if (arg.startsWith('--root=')) args.root = arg.slice('--root='.length);
    else if (arg === '--dist') args.dist = argv[++i];
    else if (arg.startsWith('--dist=')) args.dist = arg.slice('--dist='.length);
    else throw new SoftwareLegalError('bad-input', [`unknown argument: ${arg} (see --help)`]);
  }
  if (!args.help && !args.all && args.scopes.length === 0) {
    throw new SoftwareLegalError('bad-input', ['nothing to do: pass --all or at least one --scope <web|extension|helper>']);
  }
  return args;
}

export async function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof SoftwareLegalError) {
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
  const distDir = args.dist ?? join(args.root, 'dist');
  const root = args.root;
  const requested = args.all ? SCOPES : [...new Set(args.scopes)];
  // One npm regeneration per CLI invocation (fresh, never cached); every
  // requested scope is assembled from that same material.
  let npm;
  try {
    npm = await ensureNpmMaterial(root, distDir);
  } catch (err) {
    if (err instanceof SoftwareLegalError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
  const failures = [];
  for (const scope of requested) {
    try {
      const result = await assembleScope({ root, distDir, scope, npmMaterial: npm });
      console.log(`software-legal: ${scope} assembled into ${join('dist', 'legal', scope)}: ${result.files.map((f) => f.name).join(', ')} (npm material regenerated this run)`);
      for (const file of result.files) console.log(`  ${file.sha256.slice(0, 16)}… ${file.name} (${file.bytes} bytes)`);
    } catch (err) {
      if (err instanceof SoftwareLegalError) {
        console.error(err.message);
        failures.push(scope);
        continue;
      }
      throw err;
    }
  }
  if (failures.length > 0) {
    console.error(`software-legal: FAILED scopes: ${failures.join(', ')}; successful scopes keep their complete outputs.`);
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
      console.error(`software-legal: unexpected error\n  - ${err?.stack ?? err}`);
      process.exitCode = 1;
    },
  );
}
