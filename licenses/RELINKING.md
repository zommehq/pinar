# Relinking the Pinar JS object

Technical instructions for extracting and re-running the Pinar helper object.
The rights and limits that apply to the object are defined by the EULA
(`pinar --license`) and the third-party notices
(`pinar --third-party-notices`); where third-party rights conflict with the
EULA, they override it. The technical limits of what this document can
guarantee are stated at the end.

## What the object is

`pinar.mjs` (served by `pinar --relink-object`) is the **object
representation** of the Pinar CLI/server: a single compiled ESM bundle
produced by a pinned Bun toolchain. It is not the original TypeScript/ESM
source, and it does not expose source maps that reconstruct it. Pinar's
source code is public under the FSL-1.1-MIT license (see LICENSE). The pinned upstream sources (Bun and its WebKit/
JavaScriptCore fork, listed below) remain publicly available at the pinned
commit IDs. Closed product releases that include this document provide the
matching source archives beside their official release assets, at

    https://releases.pinar.dev/tray/v<product-version>/<basename>

where `<product-version>` is that release's product version and `<basename>`
is one of

    pinar-source-bun.tar.gz
    pinar-source-tinycc.tar.gz
    pinar-source-webkit.tar.gz
    source-manifest.json

These mirrored URLs become available when the release is published. The
filenames do not imply that earlier releases already have these assets.
For an unpublished local or development build, use the pinned upstream
commit links below.

`source-manifest.json` records, for each archive, the exact upstream
commit (and, for the WebKit fork, the exact tree), the archive sha256 and
byte count, and the license classification, so the published bytes can be
checked against the pins above.

## Extracting the object and its expected hashes

From an installed helper binary (the compiled helper, see the product
distribution):

```sh
pinar --relink-manifest > manifest.json
pinar --relink-object > pinar.mjs
```

Both commands write exact bytes to stdout and exit 0; neither initializes
storage or a server. `manifest.json` is the builder's manifest embedded in
the same helper — it records the expected `sha256` of the object and of each
legal material, so you can verify the extraction **without access to any
build machine or private path**:

```sh
shasum -a 256 pinar.mjs        # compare with the "object" sha256 in manifest.json
```

Portable verification: the expected hashes travel with the binary itself
(`pinar --relink-manifest`), so the same check works from an installed copy
on any platform.

**Windows:** use native `cmd.exe` redirection for the extraction
(`cmd.exe /d /s /c "pinar --relink-manifest > manifest.json"`,
`cmd.exe /d /s /c "pinar --relink-object > pinar.mjs"`), or a verified PowerShell 7.4+:
older PowerShell can transcode the native stdout stream on `>`, which breaks
byte-exactness. Verify with `Get-FileHash -Algorithm SHA256 pinar.mjs`
against the manifest. These Windows redirection paths are documented here;
they are **not** part of the isolated operational proof below and are not
claimed as executed by it.

The same helper exposes the companion texts for inspection:

```sh
pinar --license            # EULA
pinar --third-party-notices
pinar --legacy-license
pinar --relinking          # this document
```

## Running the extracted object

Rebuild or obtain the pinned runtime **separately** — the pinned Bun release
is 1.4.0, and the final release builds require that exact version. The
pinned sources are identified by their exact commits (40-character Git
commit IDs, not sha256 hashes), with the primary URLs:

- Bun 1.4.0 source, commit `34cbb9a40b4bd1bd767d134a7065e66c2432a676`:
  <https://github.com/oven-sh/bun/commit/34cbb9a40b4bd1bd767d134a7065e66c2432a676>
- Bun's WebKit/JavaScriptCore fork (oven-sh/WebKit), commit
  `0f966e81b78c84bb23213e391bc679c4ef83e56b`:
  <https://github.com/oven-sh/WebKit/commit/0f966e81b78c84bb23213e391bc679c4ef83e56b>
- TinyCC (oven-sh/tinycc), commit `05f0fafaa3be31e31d7b4b5c17dc60f62c991171`:
  <https://github.com/oven-sh/tinycc/commit/05f0fafaa3be31e31d7b4b5c17dc60f62c991171>
- License and build/relink terms: <https://bun.com/docs/project/license>

With a verified `bun` (1.4.0) on PATH, the documented operational proof
from an isolated extraction covers:

```sh
bun pinar.mjs serve
bun pinar.mjs status
bun pinar.mjs stop
bun pinar.mjs --version
```

`install` and `install-hooks` from an extracted isolated object are **not**
covered by that operational proof and are not claimed to work standalone;
use them from the documented full environment (the installed helper /
normal CLI).

Behavior, storage layout and defaults are exactly those of the CLI named
above; the object owns them.

## The corresponding-source archives

- The Bun and TinyCC archives are the exact upstream codeload tarballs of
  the pinned commits. The WebKit archive is a deterministic archive of the
  pinned commit's tracked source: stable member order, normalized ownership
  and the commit timestamp, with the original file content untouched.
- The WebKit archive omits optional test and site content: `LayoutTests`,
  `JSTests`, `PerformanceTests`, `ManualTests`, `WebDriverTests`, and
  `Websites`. Build inputs are retained: `Source`, `Tools`,
  `Configurations`, `icu`, `metadata`, `resources`, `scripts`, and the root
  build files. The omission is optional content only; it does not remove
  anything the upstream build definitions reference by name.
- Building a runtime from these sources requires the upstream build
  dependencies and network access to the dependencies those upstream
  build definitions declare. No offline-build capability is claimed.
- The archives are available at the URL pattern above for releases built
  by the release workflow's source job. For a tag whose release predates
  that job, the archives may not yet be present at the URL; the pinned
  upstream commit URLs above are the canonical public pointers in that
case. No Pinar development files are made public by that location, and no
  Pinar source is included in the archives.

## Guarantees and limits

- A separately rebuilt JavaScriptCore (JSC) runtime is **not** guaranteed:
  no JSC rebuild has been tested against this object, and no offline-build
  proof is claimed. The supported path is the pinned Bun binary built from
  the pinned commits above.
- The upstream pinned sources remain available at the commit URLs above.
  The matching release source archives are published beside the official
  release at the parameterized URL above for tags built with the release
  workflow's source job; the pinned commit URLs remain the canonical
  public source in every case.
- Third-party rights listed in `pinar --third-party-notices` **override**
  any EULA restriction where they conflict.
