# licenses/ — tracked legal input materials

The files in this directory are the **tracked source inputs** for Pinar's
deterministic legal assembly (`scripts/software-legal.mjs`) and the notice
producers they feed. The generators consume these inputs and the installed
closure; they never rewrite the original license bytes (notices may only be
concatenated with explicit section separators).

## Contents

| File | Role |
|---|---|
| `legacy-license.txt` | Canonical legacy license text. Copied into every assembled scope as `LEGACY-LICENSE.txt` with exact bytes. |
| `npm-notice-overrides.json` | Pinned npm records consumed by `scripts/npm-notices.mjs`: `overrides` — full upstream notice text keyed to the exact installed version, with primary HTTPS `sourceUrl`, pinned ref/commit, and SHA-256 of the embedded text; and `declarations` — **declaration-only** records for packages that declare a standard SPDX license but distribute no copyright/license text (currently `promise-limit@2.7.0`). A declaration embeds the **canonical standard license text** (SPDX License List Data, ref- and hash-pinned), separately sourced and clearly labelled — it is **not** an upstream-supplied original notice, and no copyright year/holder is ever invented (canonical template placeholders are retained verbatim). The producer re-verifies each record against the installed bytes on every run; any drift fails the run. |
| `native-notices.json` | (owned by the native notices producer) vendored native provenance registry for the Bun/Electrobun runtime materials. |
| `RELINKING.md` | (owned by the helper-object author) technical source/relinking instructions; copied into the helper scope as `RELINKING.md`. |

## npm vs native scopes

- **npm** — `scripts/npm-notices.mjs` → ignored `dist/legal/npm/`
  (`npm-notices.md` + `npm-inventory.json`). Conservative declared npm
  production closure (`bun pm licenses --prod`) as installed: it may include
  build-only dependencies and is **not** the exact emitted bundle graph.
  NPM-only: **no Bun/native runtime coverage and no compliance claim.**
- **native** — `scripts/native-notices.mjs` → ignored `dist/legal/native/`
  (`native-notices.md` + `native-inventory.json` + `RELINKING.md` copy).
  Vendored full original copyright/LICENSE/NOTICE texts and pinned
  source/relink registry for the shipped native runtime. Contract
  (root-confirmed): the inventory carries `complete: boolean` and
  `unresolved: []` (exact names of components whose notice text could not be
  vendored). Incomplete output may exist on disk; consumers must refuse it.
- **assembly** — `scripts/software-legal.mjs` → ignored
  `dist/legal/{web,extension,helper}/`:

  | Scope | Files | Ships Bun/native runtime? |
  |---|---|---|
  | `web` ([EdgeR](https://github.com/djalmajr/edger)/web build) | `EULA.md`, `THIRD-PARTY-NOTICES.md`, `LEGACY-LICENSE.txt`, `npm-inventory.json`, `legal-manifest.json` | No — stated explicitly in the output. |
  | `extension` (ext build) | same as `web` | No — stated explicitly in the output. |
  | `helper` (local server build) | `EULA.md`, `THIRD-PARTY-NOTICES.md`, `LEGACY-LICENSE.txt`, `RELINKING.md`, `legal-manifest.json` | Yes — the helper `THIRD-PARTY-NOTICES.md` concatenates the npm and native notices with explicit section separators. `pinar.mjs` is NOT part of this assembly (built separately by the helper-object author after the local Nitro build). |

  Every scope's `legal-manifest.json` carries portable hashes/sizes of all
  written files and source fingerprints (relative paths only, no
  timestamps/absolute paths/env values).

## Preparation & staging

`scripts/prepare-legal-assets.mjs` (CLI + minimal Vite-compatible plugin
adapter, `prepareLegalAssetsVitePlugin`) prepares a scope and stages the
assembled package where the build consumes it:

| Scope | Staged into (relative to the repo root) | Build |
|---|---|---|
| `web` | `apps/server/public/licenses/` | EdgeR + cloud Vite builds |
| `helper` | `apps/server/public/licenses/` | local server build |
| `extension` | `extension/licenses/` | extension build |

Both staging directories are git-ignored. The plugin is wired into all four
real Vite configs, registered first in each `plugins` array (the wiring is
settled; a typed declaration bridge, `scripts/prepare-legal-assets.d.mts`,
keeps the `.mjs` utility importable under strict/noImplicitAny without
`allowJs`):

| Config file | Scope | Consumer |
|---|---|---|
| `apps/server/vite.config.ts` (cloud) | `web` | EdgeR/cloud Vite build |
| `apps/server/vite.config.edger.ts` (EdgeR) | `web` | EdgeR artifact build |
| `apps/server/vite.local.config.ts` (local server) | `helper` | local server build |
| `apps/extension/vite.config.ts` | `extension` | extension build |

The preparation runs from the plugin's `configResolved` hook — before Vite
snapshots `publicDir` for development or copies it into a production build
(`buildStart` is too late for the dev snapshot) — so it runs once at dev
start and once per build. The plugin declares no `apply` (Vite 6 filters
`apply === command`, so an `apply` value would silently skip the other
command). The project root is derived from the utility's own
`import.meta.url`, never from the consumer's CWD. No watch loop on the
generated public files, no Vite-context dependency, no new dependencies, no
child CLI (the native producer runs in-process through its exported API).

The extension staging directory has a real archive consumer:
`scripts/package-extension.mjs` validates the staged package against the
canonical legal-manifest schema before any archive is written — scope
(`extension`), generator (`pinar/software-legal`), size and SHA-256 of every
manifest-listed file, real regular files only (symlinks and directories
refused), and exactly the manifest's file set in the staging directory — and
then embeds `licenses/*` in BOTH the Store upload and the unpacked release
archives. Missing, stale, corrupt or foreign-scope material fails the run
before replacing an existing archive (no silent omission), including with
`runBuild:false`, where prepared material is verified rather than skipped.

Staging safety rules:

- The npm notices are REGENERATED ON EVERY preparation (no cache): a
  regeneration failure is a hard refusal — stale `dist/legal/npm/` material is
  never accepted, and a failed scope stages nothing (prior staged bytes stay
  untouched).
- The helper scope runs the offline native-notices producer first; an
  incomplete native inventory (`complete !== true` or non-empty
  `unresolved`) is refused — no placeholder green.
- The destination is inspected before writing: an entry that is not a regular
  file in the current scope's contract file set, and not a known generated
  file of the other scope family, is refused (user assets, symlinks and
  directories are never deleted or overwritten by name; no recursive unknown
  cleanup).
- On a `helper` <-> `web`/`extension` transition, the obsolete generated file
  of the other family (`RELINKING.md` for helper; `npm-inventory.json` for
  web/extension) is removed ONLY after the new scope is fully staged — never
  before, never on a refused run.
- Staging writes are sequential (not a transaction): a crash mid-sequence can
  leave the destination partially updated; re-running converges because the
  content is deterministic.

```sh
bun scripts/prepare-legal-assets.mjs --scope web --scope extension   # stages the real packages
bun scripts/prepare-legal-assets.mjs --scope helper                  # runs the native producer, then assembles (refuses while incomplete)
```

## Native state (current)

The native-notices producer (`scripts/native-notices.mjs`, offline, in-process
via its exported `generate` API) is delivered, and its inventory currently
reports `complete: true` with an empty `unresolved` list:

- **54 components** (51 bundled, 3 declared, 4 excluded) of the pinned
  Bun/Electrobun runtime materials, with vendored full original
  copyright/LICENSE/NOTICE texts and pinned source refs (Bun 1.4.0 @
  `34cbb9a4…`, Electrobun 2.0.4, the oven-sh WebKit/JSC fork @ `0f966e81…`).
- **80 transitive polyfill packages** (Bun's in-tree polyfill closure)
  carry full-original notice records extracted from the verified publisher
  tarballs: the pinned-lock sha512, the registry sha1 and the sha512
  integrity are cross-checked per package before the text is accepted
  (`record_type: full-original`; `declaration_only` records are the
  exception and are labelled as such).

Because the inventory is complete, the helper scope assembles and stages
normally (npm + native notices, `RELINKING.md`); an incomplete inventory
would still be refused honestly (`native-inventory-unresolved`, the exact
components named) — no placeholder green, and the web/extension staged
outputs stay untouched on a refused helper run.

### Recorded provenance limitations

The native inventory (`provenance_limitations`) records these limits; they
are stated in the generated helper output too and are NOT resolved by this
assembly:

1. **zig artifact sidecars** — no publisher checksum sidecars exist for the
   zig-bsdiff/zig-zstd/zig-asar darwin-arm64 artifacts; the recorded artifact
   hashes are self-attested (computed from the downloaded bytes).
2. **uucode pin** — the exact compiled uucode revision is not published in
   the pinned Bun tree; the MIT text is carried from the upstream repo's
   default branch (identified by Bun's LICENSE.md table).
3. **libbase64 revision** — the pinned tree commits a precompiled object with
   no published source revision; tag `v0.5.0` is the nearest published ref,
   recorded as such, not as a verified source pin.
4. **Windows/Linux provenance** — provenance was verified on macOS only;
   Windows/Linux artifact inspection remains an explicit limitation.
5. **domain-browser** — Bun's LICENSE.md table lists it as MIT, but the
   resolved published package is Artistic-2.0; the real published text is
   carried, and the discrepancy is recorded.
6. **acorn vendored/minified** — the recorded hashes are of the in-tree
   vendored (minified) files; the upstream grant text is the acorn@8.16.0 npm
   LICENSE (identical copyright line to the vendored header).

## Source archives and relinking

The helper scope ships `RELINKING.md` (tracked input owned by the
helper-object author) as the technical source/relinking instructions. The
`pinar.mjs` object is the **object representation** of the CLI/server (a
compiled bundle), not the original source; Pinar's source code is public
under the FSL-1.1-MIT license (see LICENSE).
The pinned upstream sources (Bun, its WebKit/JSC fork) remain publicly
available at the pinned commits, and the matching release source archives
are published with each closed product release beside the official release
assets at

    https://releases.pinar.dev/tray/v<product-version>/<basename>

(`pinar-source-bun.tar.gz`, `pinar-source-tinycc.tar.gz`,
`pinar-source-webkit.tar.gz`, `source-manifest.json`), where
`source-manifest.json` records each archive's exact upstream commit/tree,
sha256 and byte count so the published bytes can be checked against the
pins. `pinar.mjs` itself is NOT part of the legal assembly (it is built
separately by the helper-object author after the local Nitro build).

## Regenerating

```sh
bun scripts/npm-notices.mjs --out-dir dist/legal/npm # npm notices + inventory (dist/ is git-ignored)
bun scripts/software-legal.mjs --all                  # web + extension (+ helper when the native inventory is complete)
bun scripts/software-legal.mjs --scope web --scope extension
bun scripts/prepare-legal-assets.mjs --scope web --scope extension --scope helper
```

No network at generation and no reinstall. The npm notices are REGENERATED ON
EVERY assembly/preparation invocation from the exact installed closure and the
tracked records — deliberately no cache: accepting `dist/legal/npm/` merely
because the lockfile is unchanged would miss changed records, generator
drift, platform differences and corrupted notice bytes, so a regeneration
failure is a hard refusal rather than a stale fallback. The native notices are
produced by the native producer's controlled offline vendoring task only.

## Compliance

These files and their generators are **technical provenance and assembly
only**. Nothing in this directory, in the generated outputs, or in the
generator run is a compliance approval; the root legal review is separate.
No public upload, native execution or distribution claim is made by any file
here; the recorded state is local preparation and staging only. Where
third-party license terms apply, they are reproduced verbatim; nothing here
restates or grants rights beyond what the reproduced texts say.
