/**
 * scripts/npm-notice-records.mjs — shared leaf module for the deterministic
 * NPM notice producer (no FS, no network, no clock).
 *
 * Responsibility: the shared primitives and the EXACT validation of the
 * pinned npm-notice records (`licenses/npm-notice-overrides.json`):
 *
 *   - `NpmNoticesError` — the producer's stable error type (code + details);
 *   - digests — `sha256Hex` / `sha256Text` (byte- and text-level sha256);
 *   - `decodeUtf8Fatal` — strict UTF-8 decoding (throws on invalid bytes
 *     instead of silently substituting U+FFFD);
 *   - predicates — `isConventionalNoticeFile` (filename) and
 *     `isLabelOnlyText` (text), plus `parseBunPackagePath` (bun store path
 *     identity);
 *   - producer config constants (generator name/version, lockfile name,
 *     records path, notice size limit, notice bases, license subdirs);
 *   - `validateRecords` — the exact override/declaration record validation
 *     (primary HTTPS sourceUrl, pinned ref/commit, sha256 of the embedded
 *     text, declaration pinning fields), returning every problem found
 *     without throwing (the core turns problems into stable failures).
 */

import { createHash } from 'node:crypto';

/* ------------------------------------------------------------------ *
 * producer config constants
 * ------------------------------------------------------------------ */

export const GENERATOR_NAME = 'pinar/npm-notices';
export const GENERATOR_VERSION = '1';
export const LOCKFILE_NAME = 'bun.lock';
// Slash literal on purpose (never join()): this label is embedded in the
// generated npm inventory/notices files and must be byte-identical on every
// platform. Node FS APIs accept slashes on Windows too.
export const OVERRIDES_RELATIVE_PATH = 'licenses/npm-notice-overrides.json';
export const MAX_NOTICE_FILE_BYTES = 1024 * 1024; // 1 MiB
export const NOTICE_BASES = ['license', 'licence', 'copying', 'notice', 'ofl'];
export const LICENSE_SUBDIRS = ['license', 'licenses'];

/* ------------------------------------------------------------------ *
 * error type
 * ------------------------------------------------------------------ */

export class NpmNoticesError extends Error {
  constructor(code, details) {
    super(`npm-notices: ${code}\n${details.map((d) => `  - ${d}`).join('\n')}`);
    this.name = 'NpmNoticesError';
    this.code = code;
    this.details = details;
  }
}

/* ------------------------------------------------------------------ *
 * digests + strict decoding
 * ------------------------------------------------------------------ */

/** sha256 hex of raw bytes (Uint8Array / Buffer). */
export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** sha256 hex of a UTF-8 string. */
export function sha256Text(text) {
  return sha256Hex(new TextEncoder().encode(text));
}

/**
 * Strict (fatal) UTF-8 decoding: throws on the first invalid byte sequence
 * instead of silently substituting U+FFFD. Callers catch and report a clear,
 * stable failure (package + file), never a dump of the raw bytes.
 */
export function decodeUtf8Fatal(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/* ------------------------------------------------------------------ *
 * shared predicates
 * ------------------------------------------------------------------ */

const CONVENTIONAL_BASE_RE = /^(license|licence|copying|notice|ofl)(.*)$/;
const SUFFIX_RE = /^[.-][a-z0-9][a-z0-9.+-]*$/;
// Suffix tokens that are code/binary/other file kinds, never license identifiers:
// e.g. `license.mjs` or `license.json` are source files, not notices.
const NON_NOTICE_SUFFIX_RE =
  /^(js|mjs|cjs|jsx|ts|tsx|json|html?|sh|bash|zsh|py|rb|go|rs|c|h|cpp|hpp|css|scss|less|lock|ya?ml|toml|xml|csv|pdf|png|jpe?g|gif|webp|svg|woff2?|ttf|otf|eot|wasm|bin|exe|dll|dylib|so|o|a|lib|map|sum|md5)$/;
const TEXT_EXTENSIONS = ['.markdown', '.md', '.txt'];
const LABEL_ONLY_TEXT_RE = /^[\w.+()\-/ ]+$/;
const MIN_PROSE_BYTES = 32;
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

/**
 * Case-insensitive conventional notice-file name: LICENSE / LICENCE / COPYING /
 * NOTICE / OFL, with an optional license-identifier suffix (`-MIT`, `.BSD`, ...)
 * and an optional `.md` / `.txt` / `.markdown` extension. Suffixes that are
 * code/binary file kinds (`.mjs`, `.json`, ...) do not count.
 */
export function isConventionalNoticeFile(fileName) {
  const match = CONVENTIONAL_BASE_RE.exec(String(fileName).toLowerCase());
  if (!match) return false;
  let rest = match[2];
  for (const ext of TEXT_EXTENSIONS) {
    if (rest.endsWith(ext)) {
      rest = rest.slice(0, -ext.length);
      break;
    }
  }
  if (rest === '') return true;
  if (!SUFFIX_RE.test(rest)) return false;
  const tokens = rest.slice(1).split(/[.+-]/);
  const last = tokens[tokens.length - 1];
  return !NON_NOTICE_SUFFIX_RE.test(last);
}

/**
 * A label-only file is not accepted as notice text: empty, shorter than
 * MIN_PROSE_BYTES, or a bare license-identifier-like token (e.g. "MIT",
 * "Apache-2.0", "(MIT OR ISC)"). A short line that states a copyright is
 * notice material, not a label.
 */
export function isLabelOnlyText(text) {
  const t = text.trim();
  if (t.length === 0) return true;
  if (t.length < MIN_PROSE_BYTES) return true;
  if (t.length < 64 && !/copyright/i.test(t) && LABEL_ONLY_TEXT_RE.test(t)) return true;
  return false;
}

/**
 * Derive the package identity embedded in a bun store path
 * `.../node_modules/.bun/<encoded-name>@<version>[+<peer-hash>]/...`.
 * Accepts both `/` and `\` separators (bun reports OS-native absolute paths;
 * on Windows they carry drive letters and backslashes, sometimes mixed).
 * Returns null when the path is not a bun store path.
 */
export function parseBunPackagePath(absPath) {
  const parts = String(absPath).split(/[\\/]/);
  const i = parts.indexOf('.bun');
  if (i === -1 || i + 1 >= parts.length) return null;
  const dir = parts[i + 1];
  const at = dir.lastIndexOf('@');
  if (at === -1) return null;
  const name = dir.slice(0, at).replace(/\+/g, '/');
  const version = dir.slice(at + 1).split('+')[0];
  if (!name || !version) return null;
  return { name, version };
}

/* ------------------------------------------------------------------ *
 * exact validation of the pinned npm-notice records
 * ------------------------------------------------------------------ */

function validateOverride(name, version, spec) {
  const problems = [];
  const label = `${name}@${version}`;
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
    problems.push(`invalid-override ${label}: entry is not an object`);
    return problems;
  }
  if (typeof spec.sourceUrl !== 'string' || !/^https:\/\/\S+$/.test(spec.sourceUrl)) {
    problems.push(`invalid-override ${label}: sourceUrl must be a public https:// URL, got ${JSON.stringify(spec.sourceUrl)}`);
  }
  if (typeof spec.ref !== 'string' || spec.ref.trim() === '') {
    problems.push(`invalid-override ${label}: ref (pinned tag/commit) is required`);
  }
  if (typeof spec.sha256 !== 'string' || !SHA256_HEX_RE.test(spec.sha256)) {
    problems.push(`invalid-override ${label}: sha256 must be 64 lowercase hex chars, got ${JSON.stringify(spec.sha256)}`);
  }
  if (typeof spec.text !== 'string' || spec.text.trim() === '') {
    problems.push(`invalid-override ${label}: text (full upstream license/notice text) is required`);
  } else if (SHA256_HEX_RE.test(spec.sha256 ?? '') && sha256Text(spec.text) !== spec.sha256) {
    problems.push(`invalid-override ${label}: sha256 mismatch — declared ${spec.sha256} but text hashes to ${sha256Text(spec.text)}`);
  }
  return problems;
}

function validateDeclaration(name, version, spec) {
  const problems = [];
  const label = `declaration ${name}@${version}`;
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
    problems.push(`invalid-declaration ${label}: entry is not an object`);
    return problems;
  }
  for (const field of [
    'declaredLicense',
    'repository',
    'upstreamRef',
    'upstreamCommit',
    'upstreamSourceUrl',
    'upstreamPackageJsonSha256',
    'installedPackageJsonSha256',
    'label',
  ]) {
    if (typeof spec[field] !== 'string' || spec[field].trim() === '') {
      problems.push(`invalid-declaration ${label}: ${field} (non-empty string) is required`);
    }
  }
  // author: the key must be present explicitly and must be EITHER a non-empty
  // string OR null (proven absent metadata). A missing key, empty string, or a
  // number/object/array stays invalid — a null author must never become an
  // implicit or fabricated holder.
  if (!Object.prototype.hasOwnProperty.call(spec, 'author')) {
    problems.push(`invalid-declaration ${label}: author (non-empty string or explicit null) is required`);
  } else if (spec.author !== null && (typeof spec.author !== 'string' || spec.author.trim() === '')) {
    problems.push(`invalid-declaration ${label}: author must be a non-empty string or null, got ${JSON.stringify(spec.author)}`);
  }
  if (typeof spec.upstreamSourceUrl === 'string' && !/^https:\/\/\S+$/.test(spec.upstreamSourceUrl)) {
    problems.push(`invalid-declaration ${label}: upstreamSourceUrl must be a public https:// URL, got ${JSON.stringify(spec.upstreamSourceUrl)}`);
  }
  for (const field of ['upstreamPackageJsonSha256', 'installedPackageJsonSha256']) {
    if (typeof spec[field] === 'string' && !SHA256_HEX_RE.test(spec[field])) {
      problems.push(`invalid-declaration ${label}: ${field} must be 64 lowercase hex chars, got ${JSON.stringify(spec[field])}`);
    }
  }
  const sl = spec.standardLicense;
  const slOk = sl !== null && typeof sl === 'object' && !Array.isArray(sl);
  if (!slOk) {
    problems.push(`invalid-declaration ${label}: standardLicense object is required`);
  } else {
    for (const field of ['identifier', 'provenance', 'provenanceRef', 'provenanceSourceUrl']) {
      if (typeof sl[field] !== 'string' || sl[field].trim() === '') {
        problems.push(`invalid-declaration ${label}: standardLicense.${field} (non-empty string) is required`);
      }
    }
    if (typeof sl.provenanceSourceUrl === 'string' && !/^https:\/\/\S+$/.test(sl.provenanceSourceUrl)) {
      problems.push(`invalid-declaration ${label}: standardLicense.provenanceSourceUrl must be a public https:// URL`);
    }
    if (typeof sl.sha256 !== 'string' || !SHA256_HEX_RE.test(sl.sha256)) {
      problems.push(`invalid-declaration ${label}: standardLicense.sha256 must be 64 lowercase hex chars, got ${JSON.stringify(sl.sha256)}`);
    }
  }
  if (typeof spec.text !== 'string' || spec.text.trim() === '') {
    problems.push(`invalid-declaration ${label}: text (full standard license text) is required`);
  } else if (
    slOk &&
    typeof sl.sha256 === 'string' &&
    SHA256_HEX_RE.test(sl.sha256) &&
    sha256Text(spec.text) !== sl.sha256
  ) {
    problems.push(`invalid-declaration ${label}: standardLicense.sha256 mismatch — declared ${sl.sha256} but text hashes to ${sha256Text(spec.text)}`);
  }
  if (!Array.isArray(spec.limitations) || spec.limitations.length === 0 || spec.limitations.some((l) => typeof l !== 'string' || l.trim() === '')) {
    problems.push(`invalid-declaration ${label}: limitations (non-empty string[]) is required`);
  }
  return problems;
}

/**
 * Validate the whole pinned records document
 * (`{ overrides?: {name: {version: spec}}, declarations?: {name: {version: decl}} }`).
 * Never throws: returns `{ overrides, declarations, problems: { overrides: string[],
 * declarations: string[] } }` so the caller can fail with the stable
 * `invalid-override` / `invalid-declaration` codes. `null` records mean "no
 * records" (no problems); `undefined`/non-object roots are problems.
 */
export function validateRecords(records) {
  const overrideProblems = [];
  const declarationProblems = [];
  let ov;
  let dc;
  if (records !== null) {
    if (records === undefined || typeof records !== 'object' || Array.isArray(records)) {
      overrideProblems.push('invalid-override: records root is not an object');
    } else {
      if (records.overrides !== undefined && records.overrides !== null && typeof records.overrides !== 'object') {
        overrideProblems.push('invalid-override: records.overrides is not an object');
      } else if (records.overrides !== undefined && records.overrides !== null) {
        ov = records.overrides;
        for (const [name, versions] of Object.entries(ov)) {
          if (versions === null || typeof versions !== 'object' || Array.isArray(versions)) {
            overrideProblems.push(`invalid-override ${name}: version map is not an object`);
            continue;
          }
          for (const [version, spec] of Object.entries(versions)) {
            overrideProblems.push(...validateOverride(name, version, spec));
          }
        }
      }
      if (records.declarations !== undefined && records.declarations !== null && typeof records.declarations !== 'object') {
        declarationProblems.push('invalid-declaration: records.declarations is not an object');
      } else if (records.declarations !== undefined && records.declarations !== null) {
        dc = records.declarations;
        for (const [name, versions] of Object.entries(dc)) {
          if (versions === null || typeof versions !== 'object' || Array.isArray(versions)) {
            declarationProblems.push(`invalid-declaration ${name}: version map is not an object`);
            continue;
          }
          for (const [version, spec] of Object.entries(versions)) {
            declarationProblems.push(...validateDeclaration(name, version, spec));
          }
        }
      }
    }
  }
  return {
    overrides: records?.overrides ?? {},
    declarations: records?.declarations ?? {},
    problems: { overrides: overrideProblems, declarations: declarationProblems },
  };
}
