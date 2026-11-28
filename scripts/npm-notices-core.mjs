/**
 * scripts/npm-notices-core.mjs — pure grouping/resolution core for the
 * deterministic NPM notice producer (no FS, no network, no clock;
 * `readPackage` is the only injected environment boundary).
 *
 * `buildNpmNotices` is an orchestrator over named per-phase helpers, each a
 * closed boundary:
 *
 *   1. `validateBuildInput`      — the stable input checks (rows shape,
 *      readPackage, lockfileSha256, platform);
 *   2. `validateRecords`         — (npm-notice-records.mjs) exact
 *      override/declaration validation, up front, even for packages that do
 *      not need the records;
 *   3. `groupPackages`           — row/entry validation, bun store path
 *      identity derivation (versions/paths arrays are NOT index-aligned —
 *      the identity comes from the path), the three-way package.json
 *      cross-check, and grouping by name@version with conflict collection;
 *   4. `checkFileSetConsistency` — same name@version at multiple locations
 *      must expose the same conventional notice file sets;
 *   5. `resolveNotices`          — first-party exclusion, then per-package
 *      notice resolution (conventional files → full-text upstream override →
 *      declaration-only → missing), with fatal UTF-8 decoding of every
 *      notice text and the `checkDeclarationPins` pinning check;
 *   6. `buildInventory`          — the machine-readable inventory document.
 *
 * Failures: NpmNoticesError with a stable code — bad-input, bad-path,
 * invalid-override, invalid-declaration, declaration-mismatch, conflict,
 * missing-notice, file-too-large, bad-encoding.
 */

import { basename } from 'node:path';

import {
  GENERATOR_NAME,
  GENERATOR_VERSION,
  LOCKFILE_NAME,
  MAX_NOTICE_FILE_BYTES,
  NpmNoticesError,
  OVERRIDES_RELATIVE_PATH,
  SHA256_HEX_RE,
  decodeUtf8Fatal,
  isConventionalNoticeFile,
  isLabelOnlyText,
  parseBunPackagePath,
  sha256Hex,
  validateRecords,
} from './npm-notice-records.mjs';
import { SCOPE_NOTE, jsonDocument, renderMarkdown } from './npm-notices-format.mjs';

/* ------------------------------------------------------------------ *
 * phase 1 — input validation
 * ------------------------------------------------------------------ */

function validateBuildInput({ rows, readPackage, lockfileSha256, platform }) {
  if (rows === null || typeof rows !== 'object' || Array.isArray(rows)) {
    throw new NpmNoticesError('bad-input', ['rows: expected the parsed `bun pm licenses --prod --json` object']);
  }
  if (typeof readPackage !== 'function') {
    throw new NpmNoticesError('bad-input', ['readPackage: function is required']);
  }
  if (typeof lockfileSha256 !== 'string' || !SHA256_HEX_RE.test(lockfileSha256)) {
    throw new NpmNoticesError('bad-input', ['lockfileSha256: 64 lowercase hex chars required']);
  }
  if (typeof platform !== 'string' || platform === '') {
    throw new NpmNoticesError('bad-input', ['platform: non-empty string required']);
  }
}

/* ------------------------------------------------------------------ *
 * phase 3 — row validation + grouping by name@version
 * ------------------------------------------------------------------ */

/**
 * Walk every bun license row, derive the package identity from the bun store
 * path (`versions`/`paths` arrays are NOT index-aligned — the identity is
 * always read from the path), cross-check it against the row declaration and
 * the on-disk package.json (three-way), and group by name@version.
 * Returns `{ groups, conflicts }`; the orchestrator fails on conflicts.
 */
async function groupPackages({ rows, readPackage }) {
  const groups = new Map(); // id "name@version" -> group
  const conflicts = [];

  const visit = async (name, version, entry, path, where, licenseKey) => {
    const id = `${name}@${version}`;
    let g = groups.get(id);
    if (!g) {
      g = {
        name,
        version,
        paths: new Set(),
        meta: null,
        fileSha: new Map(), // relName -> sha256 (all conventional files, cross-install)
        fileBytes: new Map(), // relName -> bytes (first seen; conflicts checked via sha)
        fileSetByPath: new Map(), // path -> sorted conventional file names
        pkgJsonSha: undefined, // installed package.json sha256 (first seen)
        pkgLicense: undefined, // installed package.json license (first seen)
        pkgAuthor: undefined, // installed package.json author (first seen)
      };
      groups.set(id, g);
    }
    if (g.meta === null) {
      g.meta = {
        license: entry.license ?? licenseKey,
        author: entry.author ?? null,
        description: entry.description ?? null,
        homepage: entry.homepage ?? null,
      };
    } else {
      for (const key of ['license', 'author', 'description', 'homepage']) {
        const expected = key === 'license' ? entry.license ?? licenseKey : entry[key] ?? null;
        if (g.meta[key] !== expected) {
          conflicts.push(
            `conflicting metadata for ${id}: ${key} is ${JSON.stringify(g.meta[key])} in one row and ${JSON.stringify(expected)} in another`,
          );
        }
      }
    }
    g.paths.add(path);
    let read;
    try {
      read = await readPackage(path);
    } catch (err) {
      throw new NpmNoticesError('bad-path', [`${id}: ${err.message}`]);
    }
    const pkg = read.packageJson;
    if (pkg === null || typeof pkg !== 'object' || typeof pkg.name !== 'string' || typeof pkg.version !== 'string') {
      throw new NpmNoticesError('bad-path', [`${id}: unreadable package.json (name/version) at ${path}`]);
    }
    if (pkg.name !== name || pkg.version !== version) {
      conflicts.push(`name/version conflict for ${id}: package.json at ${path} declares ${pkg.name}@${pkg.version}`);
      return;
    }
    const pkgSha = read.packageJsonSha256;
    const pkgLicense = typeof pkg.license === 'string' ? pkg.license : pkg.licenses !== undefined ? JSON.stringify(pkg.licenses) : null;
    const pkgAuthor = typeof pkg.author === 'string' ? pkg.author : pkg.author !== undefined && pkg.author !== null ? JSON.stringify(pkg.author) : null;
    if (pkgSha !== undefined) {
      if (g.pkgJsonSha === undefined) g.pkgJsonSha = pkgSha;
      else if (g.pkgJsonSha !== pkgSha) conflicts.push(`conflicting package.json bytes for ${id} across installs of the same version`);
    }
    if (g.pkgLicense === undefined) g.pkgLicense = pkgLicense;
    else if (g.pkgLicense !== pkgLicense) conflicts.push(`conflicting package.json license for ${id} across installs of the same version`);
    if (g.pkgAuthor === undefined) g.pkgAuthor = pkgAuthor;
    else if (g.pkgAuthor !== pkgAuthor) conflicts.push(`conflicting package.json author for ${id} across installs of the same version`);
    const names = [];
    for (const file of read.files ?? []) {
      if (typeof file.name !== 'string' || !isConventionalNoticeFile(basename(file.name))) continue;
      names.push(file.name);
      const bytes = file.bytes;
      if (bytes == null || bytes.byteLength === undefined || bytes.byteLength === 0) continue;
      if (bytes.byteLength > MAX_NOTICE_FILE_BYTES) {
        throw new NpmNoticesError('file-too-large', [`${id}: notice file ${file.name} is ${bytes.byteLength} bytes (> ${MAX_NOTICE_FILE_BYTES})`]);
      }
      const sha = sha256Hex(bytes);
      const prev = g.fileSha.get(file.name);
      if (prev !== undefined && prev !== sha) {
        conflicts.push(`conflicting file bytes for ${id}: ${file.name} differs between installs of the same version`);
      }
      if (prev === undefined) {
        g.fileSha.set(file.name, sha);
        g.fileBytes.set(file.name, bytes);
      }
    }
    g.fileSetByPath.set(path, [...names].sort());
  };

  for (const [licenseKey, entries] of Object.entries(rows)) {
    if (!Array.isArray(entries)) {
      throw new NpmNoticesError('bad-input', [`rows[${JSON.stringify(licenseKey)}] is not an array`]);
    }
    for (let idx = 0; idx < entries.length; idx++) {
      const entry = entries[idx];
      const where = `rows[${JSON.stringify(licenseKey)}][${idx}]`;
      if (entry === null || typeof entry !== 'object' || typeof entry.name !== 'string' || !Array.isArray(entry.versions) || !Array.isArray(entry.paths)) {
        throw new NpmNoticesError('bad-input', [`${where}: expected { name, versions: string[], paths: string[] }`]);
      }
      if (entry.versions.length !== entry.paths.length) {
        throw new NpmNoticesError(
          'conflict',
          [`${where}: ${entry.name} has ${entry.versions.length} version(s) but ${entry.paths.length} path(s); cannot pair deterministically`],
        );
      }
      for (const path of entry.paths) {
        if (typeof path !== 'string') {
          throw new NpmNoticesError('bad-input', [`${where}: path is not a string`]);
        }
        const derived = parseBunPackagePath(path);
        if (!derived) {
          conflicts.push(`${where}: not a bun store path (node_modules/.bun/<name>@<version>[+hash]/...): ${path}`);
          continue;
        }
        if (derived.name !== entry.name || !entry.versions.includes(derived.version)) {
          conflicts.push(
            `${where}: path implies ${derived.name}@${derived.version} but the row declares ${entry.name}@{${entry.versions.join(', ')}}`,
          );
          continue;
        }
        await visit(entry.name, derived.version, entry, path, where, licenseKey);
      }
    }
  }

  return { groups, conflicts };
}

/* ------------------------------------------------------------------ *
 * phase 4 — cross-install file-set consistency
 * ------------------------------------------------------------------ */

function checkFileSetConsistency(groups) {
  for (const [id, g] of groups) {
    const sets = [...g.fileSetByPath.values()].map((s) => s.join('\n'));
    const first = sets[0];
    for (const s of sets) {
      if (s !== first) {
        throw new NpmNoticesError('conflict', [`conflicting notice file sets for ${id} across installs of the same version`]);
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * phase 5 — notice resolution
 * ------------------------------------------------------------------ */

/**
 * The pinned declaration-only semantics: the record's pins are re-verified
 * against the installed package's source-of-truth metadata (installed
 * package.json sha256, declared SPDX identifier, author). Returns the list of
 * mismatched fields (empty = the pins hold); the caller fails the run with
 * `declaration-mismatch` when it is non-empty.
 */
function checkDeclarationPins({ g, decl }) {
  const declProblems = [];
  if (g.pkgJsonSha !== decl.installedPackageJsonSha256) {
    declProblems.push(
      `installed package.json sha256 ${JSON.stringify(g.pkgJsonSha)} does not match the pinned declaration ${JSON.stringify(decl.installedPackageJsonSha256)}`,
    );
  }
  if (g.pkgLicense !== decl.declaredLicense) {
    declProblems.push(
      `installed license ${JSON.stringify(g.pkgLicense)} does not match the declared SPDX identifier ${JSON.stringify(decl.declaredLicense)}`,
    );
  }
  if (g.pkgAuthor !== decl.author) {
    declProblems.push(
      `installed author ${JSON.stringify(g.pkgAuthor)} does not match the declaration ${JSON.stringify(decl.author)}`,
    );
  }
  return declProblems;
}

/**
 * Exclude first-party workspace packages, then resolve the notice for every
 * remaining package: conventional notice files → full-text upstream override
 * → declaration-only record → `missing-notice`. Every notice text is decoded
 * with fatal UTF-8: invalid bytes fail with a clear, stable error (package +
 * file), never a silent substitution and never a content dump.
 */
async function resolveNotices({ groups, overrides, declarations, workspaceIds }) {
  const firstPartyExcluded = [];
  const packages = [];
  const missing = [];

  for (const [id, g] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (workspaceIds.has(id)) {
      firstPartyExcluded.push({ name: g.name, version: g.version });
      continue;
    }
    const allNames = [...g.fileSha.keys()].sort();
    const fullTextFiles = [];
    for (const file of allNames) {
      let text;
      try {
        text = decodeUtf8Fatal(g.fileBytes.get(file));
      } catch {
        throw new NpmNoticesError('bad-encoding', [
          `${g.name}@${g.version}: notice file ${file} contains invalid UTF-8 bytes`,
        ]);
      }
      if (isLabelOnlyText(text)) continue;
      fullTextFiles.push({ file, text });
    }

    let noticeFiles;
    let noticeSource = 'package-files';
    let override = undefined;
    let declaration = undefined;
    if (fullTextFiles.length > 0) {
      noticeFiles = fullTextFiles.map((f) => ({
        file: f.file,
        bytes: g.fileBytes.get(f.file).byteLength,
        sha256: g.fileSha.get(f.file),
        text: f.text,
      }));
    } else {
      const spec = overrides?.[g.name]?.[g.version];
      if (spec !== undefined) {
        noticeSource = 'upstream-override';
        override = { sourceUrl: spec.sourceUrl, ref: spec.ref, sha256: spec.sha256 };
        noticeFiles = [
          {
            file: 'LICENSE (upstream override)',
            bytes: new TextEncoder().encode(spec.text).length,
            sha256: spec.sha256,
            text: spec.text,
          },
        ];
      } else {
        const decl = declarations?.[g.name]?.[g.version];
        if (decl === undefined) {
          const reason = allNames.length > 0 ? 'label-only files are not accepted' : 'no conventional license/notice file';
          missing.push(
            `missing-notice ${g.name}@${g.version}: ${reason}; path(s): ${[...g.paths].sort().join(', ')}; primary source (declared): ${g.meta.homepage ?? 'unknown'}`,
          );
          continue;
        }
        // Declaration-only resolution: the record is strictly pinned; verify
        // it against the INSTALLED source before anything else.
        const declProblems = checkDeclarationPins({ g, decl });
        if (declProblems.length > 0) {
          throw new NpmNoticesError('declaration-mismatch', [
            `declaration-mismatch ${g.name}@${g.version}: the declaration-only record does not match the installed package:`,
            ...declProblems.map((d) => `    ${d}`),
            `  record: ${OVERRIDES_RELATIVE_PATH} declarations[${JSON.stringify(g.name)}][${JSON.stringify(g.version)}]`,
          ]);
        }
        noticeSource = 'declaration-only';
        declaration = {
          declaredLicense: decl.declaredLicense,
          author: decl.author,
          repository: decl.repository,
          upstreamRef: decl.upstreamRef,
          upstreamCommit: decl.upstreamCommit,
          upstreamSourceUrl: decl.upstreamSourceUrl,
          upstreamPackageJsonSha256: decl.upstreamPackageJsonSha256,
          installedPackageJsonSha256: decl.installedPackageJsonSha256,
          standardLicense: {
            identifier: decl.standardLicense.identifier,
            provenance: decl.standardLicense.provenance,
            provenanceRef: decl.standardLicense.provenanceRef,
            provenanceSourceUrl: decl.standardLicense.provenanceSourceUrl,
            sha256: decl.standardLicense.sha256,
          },
          label: decl.label,
          limitations: [...decl.limitations],
        };
        noticeFiles = [
          {
            file: `${decl.standardLicense.identifier} (canonical standard text — not an upstream-supplied notice)`,
            bytes: new TextEncoder().encode(decl.text).length,
            sha256: decl.standardLicense.sha256,
            text: decl.text,
          },
        ];
      }
    }

    const parts = [...noticeFiles].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    const noticeSha256 = sha256Hex(Buffer.concat(parts.map((f) => Buffer.from(f.text, 'utf8'))));
    packages.push({
      name: g.name,
      version: g.version,
      license: g.meta.license,
      author: g.meta.author,
      description: g.meta.description,
      homepage: g.meta.homepage,
      installLocations: g.paths.size,
      noticeSource,
      override,
      declaration,
      noticeFiles,
      noticeSha256,
    });
  }

  return { packages, firstPartyExcluded, missing };
}

/* ------------------------------------------------------------------ *
 * phase 6 — machine-readable inventory
 * ------------------------------------------------------------------ */

function buildInventory({ packages, firstPartyExcluded, lockfileSha256, platform, recordsSha256, overrides, declarations }) {
  const countEntries = (map) => {
    if (map === null || typeof map !== 'object' || Array.isArray(map)) return 0;
    return Object.values(map).reduce(
      (n, versions) => n + (versions !== null && typeof versions === 'object' ? Object.keys(versions).length : 0),
      0,
    );
  };
  return {
    generator: GENERATOR_NAME,
    generatorVersion: GENERATOR_VERSION,
    inputs: {
      command: 'bun pm licenses --prod --json',
      lockfile: { name: LOCKFILE_NAME, sha256: lockfileSha256 },
      records:
        recordsSha256 === null
          ? null
          : {
              name: OVERRIDES_RELATIVE_PATH,
              sha256: recordsSha256,
              overrideEntries: countEntries(overrides),
              declarationEntries: countEntries(declarations),
            },
    },
    platform,
    note: SCOPE_NOTE,
    packageCount: packages.length,
    declarationOnlyCount: packages.filter((p) => p.noticeSource === 'declaration-only').length,
    firstPartyExcluded,
    packages: packages.map((p) => {
      const out = {
        name: p.name,
        version: p.version,
        license: p.license,
        installLocations: p.installLocations,
        noticeSource: p.noticeSource,
        noticeFiles: p.noticeFiles.map(({ file, bytes, sha256 }) => ({ file, bytes, sha256 })),
        noticeSha256: p.noticeSha256,
      };
      if (p.author !== null) out.author = p.author;
      if (p.description !== null) out.description = p.description;
      if (p.homepage !== null) out.homepage = p.homepage;
      if (p.noticeSource === 'upstream-override') out.override = p.override;
      if (p.noticeSource === 'declaration-only') out.declaration = p.declaration;
      return out;
    }),
  };
}

/* ------------------------------------------------------------------ *
 * orchestrator
 * ------------------------------------------------------------------ */

/**
 * Build the notice inventory and markdown from a parsed
 * `bun pm licenses --prod --json` document. Pure core: no FS, no network,
 * no clock. `readPackage(absPath)` is injected (CLI: readPackageFromDisk,
 * tests: fixture reader).
 *
 * @returns {{ packages: Array<object>, firstPartyExcluded: Array<{name:string,version:string}>,
 *             inventory: object, markdown: string, inventoryJson: string }}
 * @throws {NpmNoticesError} on conflicts, missing/label-only notices without a
 *   valid override or declaration, invalid records, unreadable/mismatched
 *   packages, or invalid UTF-8 in notice text.
 */
export async function buildNpmNotices({
  rows,
  workspaces = [],
  readPackage,
  records = null, // { overrides?: {name: {version: spec}}, declarations?: {name: {version: decl}} }
  lockfileSha256,
  platform,
  recordsSha256 = null,
}) {
  validateBuildInput({ rows, readPackage, lockfileSha256, platform });

  // Validate every override and declaration up front: a pinned file with
  // drifted text or a broken record must be detected even for packages that
  // do not currently need it.
  const { overrides, declarations, problems } = validateRecords(records);
  if (problems.overrides.length > 0) throw new NpmNoticesError('invalid-override', problems.overrides);
  if (problems.declarations.length > 0) throw new NpmNoticesError('invalid-declaration', problems.declarations);

  const workspaceIds = new Set(workspaces.map((w) => `${w.name}@${w.version}`));
  const { groups, conflicts } = await groupPackages({ rows, readPackage });
  if (conflicts.length > 0) throw new NpmNoticesError('conflict', conflicts);
  checkFileSetConsistency(groups);
  const { packages, firstPartyExcluded, missing } = await resolveNotices({ groups, overrides, declarations, workspaceIds });
  if (missing.length > 0) throw new NpmNoticesError('missing-notice', missing);

  packages.sort((a, b) => {
    const ka = `${a.name}@${a.version}`;
    const kb = `${b.name}@${b.version}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  firstPartyExcluded.sort((a, b) => {
    const ka = `${a.name}@${a.version}`;
    const kb = `${b.name}@${b.version}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  const inventory = buildInventory({ packages, firstPartyExcluded, lockfileSha256, platform, recordsSha256, overrides, declarations });
  return {
    packages,
    firstPartyExcluded,
    inventory,
    inventoryJson: jsonDocument(inventory),
    markdown: renderMarkdown(inventory, packages),
  };
}
