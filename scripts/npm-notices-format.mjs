/**
 * scripts/npm-notices-format.mjs — deterministic rendering/serialization for
 * the npm notice producer (no FS, no network, no clock; pure functions of
 * their inputs).
 *
 * Responsibility: the exact output encoding of the producer:
 *
 *   - `stableStringify` / `jsonDocument` — canonical JSON serialization
 *     (sorted keys, 2-space indent, no absolute paths, no timestamps);
 *   - `SCOPE_NOTE` — the fixed scope note every inventory carries
 *     (conservative declared closure, NPM-only, not a compliance claim);
 *   - `renderMarkdown` — the deterministic `npm-notices.md` document, one
 *     section per package in inventory order, fenced notice texts whose
 *     fence never collides with the embedded content.
 */

/**
 * Deterministic JSON: sorted keys at every level, 2-space indent, stable
 * escaping (JSON.stringify output only). Never embeds absolute paths or
 * timestamps (that is enforced by what callers put into the document).
 */
function stableStringify(value, indent = 0, finalIndent = 0) {
  const pad = '  '.repeat(indent);
  const childPad = '  '.repeat(indent + 1);
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => `${childPad}${stableStringify(item, indent + 1, finalIndent)}`);
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  const keys = Object.keys(value).sort();
  if (keys.length === 0) return '{}';
  const items = keys.map((k) => `${childPad}${JSON.stringify(k)}: ${stableStringify(value[k], indent + 1, finalIndent)}`);
  return `{\n${items.join(',\n')}\n${pad}}`;
}

/** Canonical JSON document with a trailing newline. */
export function jsonDocument(value) {
  return `${stableStringify(value)}\n`;
}

/**
 * Fixed scope note every inventory carries: this producer covers the
 * conservative declared npm production closure as installed on the platform,
 * is NPM-only (no Bun/native coverage) and is not a compliance approval.
 */
export const SCOPE_NOTE =
  'Conservative declared npm production closure (`bun pm licenses --prod`) as installed on ' +
  'this platform. May include build-only dependencies; it is NOT the exact emitted bundle ' +
  'graph. NPM-only inventory: no Bun/native runtime coverage and no compliance claim. ' +
  'First-party workspace packages are excluded by workspace identity (name + version).';

/** Longest run of backticks in the text (so the fence cannot end early). */
function longestBacktickRun(text) {
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) {
    if (run[0].length > longest) longest = run[0].length;
  }
  return longest;
}

/**
 * Fence a block of text with backticks: the fence uses one more backtick than
 * the longest run inside the text, so the embedded notice can never contain a
 * line that looks like the closing fence.
 */
function fenceFor(text) {
  return '`'.repeat(Math.max(3, longestBacktickRun(text) + 1));
}

/**
 * Render the full npm-notices.md document (deterministic for a given
 * inventory + packages array).
 */
export function renderMarkdown(inventory, packages) {
  const lines = [];
  lines.push('# npm production-closure notices (inventory)');
  lines.push('');
  lines.push(SCOPE_NOTE);
  lines.push('');
  // Slash literal on purpose (never join()): the rendered document must be
  // byte-identical on every platform.
  lines.push(`- Generator: \`scripts/npm-notices.mjs\` (\`${inventory.generator}\` v${inventory.generatorVersion})`);
  lines.push(`- Lockfile: \`${inventory.inputs.lockfile.name}\` sha256 \`${inventory.inputs.lockfile.sha256}\``);
  if (inventory.inputs.records !== null) {
    const r = inventory.inputs.records;
    lines.push(
      `- Records: \`${r.name}\` sha256 \`${r.sha256}\` (${r.overrideEntries} full-text overrides, ${r.declarationEntries} declaration-only records)`,
    );
  } else {
    lines.push('- Records: none');
  }
  lines.push(
    `- Platform: \`${inventory.platform}\` — closure as installed; platform-optional packages vary per OS. Do not compare this snapshot against a build from another platform.`,
  );
  if (inventory.declarationOnlyCount > 0) {
    lines.push(
      `- Declaration-only resolutions: ${inventory.declarationOnlyCount} — standard license text referenced by an upstream SPDX declaration; upstream distributes no copyright/license text for these packages. NOT an upstream-supplied notice and no compliance claim.`,
    );
  }
  if (inventory.firstPartyExcluded.length > 0) {
    lines.push(`- First-party excluded (workspace identity): ${inventory.firstPartyExcluded.map((w) => `\`${w.name}@${w.version}\``).join(', ')}`);
  }
  lines.push(`- Packages: ${inventory.packageCount}`);
  for (const pkg of packages) {
    lines.push('');
    lines.push(`## \`${pkg.name}@${pkg.version}\``);
    lines.push('');
    lines.push(`- License: \`${pkg.license}\``);
    if (pkg.author != null) lines.push(`- Author: ${pkg.author}`);
    if (pkg.description != null) lines.push(`- Description: ${pkg.description}`);
    if (pkg.homepage != null) lines.push(`- Homepage: \`${pkg.homepage}\``);
    lines.push(`- Installed at: ${pkg.installLocations} location(s)`);
    if (pkg.noticeSource === 'upstream-override') {
      lines.push(`- Notice source: upstream override \`${pkg.override.sourceUrl}\` @ \`${pkg.override.ref}\``);
    } else if (pkg.noticeSource === 'declaration-only') {
      const d = pkg.declaration;
      lines.push(`- Notice source: declaration-only — ${d.label}`);
      lines.push(`- Declared license (SPDX identifier, from installed package.json): \`${d.declaredLicense}\``);
      if (d.author === null) {
        lines.push(
          '- Author: not supplied by the upstream package metadata (absent in the installed package.json; no holder is invented or asserted)',
        );
      } else {
        lines.push(`- Author (npm package metadata, preserved verbatim — not an asserted copyright notice): ${d.author}`);
      }
      lines.push(`- Repository: \`${d.repository}\``);
      lines.push(
        `- Upstream pinned ref: \`${d.upstreamRef}\` (commit \`${d.upstreamCommit}\`); upstream package.json sha256 \`${d.upstreamPackageJsonSha256}\``,
      );
      lines.push(`- Installed package.json sha256: \`${d.installedPackageJsonSha256}\``);
      lines.push(
        `- Standard license text: canonical \`${d.standardLicense.identifier}\` — ${d.standardLicense.provenance} @ \`${d.standardLicense.provenanceRef}\` (sha256 \`${d.standardLicense.sha256}\`)`,
      );
      lines.push('- Limitations:');
      for (const l of d.limitations) lines.push(`  - ${l}`);
    } else {
      lines.push('- Notice source: package files');
    }
    for (const f of pkg.noticeFiles) {
      lines.push('');
      lines.push(`### \`${f.file}\` — sha256 \`${f.sha256}\`, ${f.bytes} bytes`);
      lines.push('');
      const fence = fenceFor(f.text);
      lines.push(fence + 'text');
      lines.push(f.text.replace(/\n+$/, ''));
      lines.push(fence);
    }
  }
  lines.push('');
  return lines.join('\n');
}
