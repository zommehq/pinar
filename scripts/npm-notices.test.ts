import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildNpmNotices,
  decodeUtf8Fatal,
  isConventionalNoticeFile,
  isLabelOnlyText,
  NpmNoticesError,
  OVERRIDES_RELATIVE_PATH,
  parseBunPackagePath,
  readPackageFromDisk,
  sha256Text,
} from "./npm-notices.mjs";

const MIT_FULL = `The MIT License (MIT)

Copyright (c) 2024 Fixture Author <fixture@example.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.`;

const NOTICE_FULL =
  "fixture-mit notice (kept intact): this software bundles the Fixture Widget, Copyright (c) 2024 Widget Corp.";

const MULTI_V1 = "Multi v1 license text. Copyright (c) 2020 V1 Author. All rights reserved, full prose.";
const MULTI_V2 = "Multi v2 license text. Copyright (c) 2021 V2 Author. All rights reserved, full prose.";
const PEER_TEXT = "Peer text. Copyright (c) 2022 Peer Author. Full prose, kept verbatim.";
const FP_TEXT = "First-party-ish text. Copyright (c) 2019 Other Scope Author. Full prose.";

const OVERRIDE_TEXT =
  "MIT License (upstream override text). Copyright (c) 2023 Override Author. Full upstream prose kept verbatim.";
const NOLICENSE_TEXT =
  "Apache-2.0 style override text. Copyright 2023 Nolicense, Inc. Full upstream prose kept verbatim.";
const OVERRIDE_REF = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef";

const LOCKFILE_SHA = "a".repeat(64);
const PLATFORM = "test-platform";

function makeFixture(tag: string): string {
  return mkdtempSync(join(tmpdir(), `npm-notices-${tag}-`));
}

function writeFixtureFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}

function bunStoreRelPath(encodedDir: string, name: string): string {
  return join("node_modules", ".bun", encodedDir, "node_modules", ...name.split("/"));
}

function bunStorePath(root: string, encodedDir: string, name: string): string {
  return join(root, bunStoreRelPath(encodedDir, name));
}

/** Standard fixture tree: one package per scenario, plus a workspace package. */
const PL_PKG_JSON = String.raw`{
  "name": "promise-limit",
  "version": "2.7.0",
  "description": "limits calls to functions that return promises",
  "main": "index.js",
  "dependencies": {},
  "devDependencies": {
    "chai": "4.1.2",
    "chai-as-promised": "7.1.1",
    "eslint": "*",
    "eslint-config-standard": "11.0.0",
    "eslint-plugin-es5": "1.3.1",
    "eslint-plugin-import": "*",
    "eslint-plugin-node": "7.0.1",
    "eslint-plugin-promise": "3.8.0",
    "eslint-plugin-standard": "3.1.0",
    "fs-promise": "2.0.3",
    "lowscore": "1.17.0",
    "mocha": "*"
  },
  "scripts": {
    "test": "mocha && eslint ."
  },
  "repository": {
    "type": "git",
    "url": "git+https://github.com/featurist/promise-limit.git"
  },
  "keywords": [
    "limit",
    "promise",
    "semaphore"
  ],
  "author": "Tim Macfarlane <timmacfarlane@gmail.com>",
  "license": "ISC",
  "bugs": {
    "url": "https://github.com/featurist/promise-limit/issues"
  },
  "homepage": "https://github.com/featurist/promise-limit#readme"
}
`;

const PL_PKG_SHA = "dc438c2d05deb0ba521b02cdfe4c7b840c94d11134353357d772dbaad53ff0a9";

const PL_DECLARATION_JSON = String.raw`{
  "author": "Tim Macfarlane <timmacfarlane@gmail.com>",
  "declaredLicense": "ISC",
  "installedPackageJsonSha256": "dc438c2d05deb0ba521b02cdfe4c7b840c94d11134353357d772dbaad53ff0a9",
  "label": "Declaration-only resolution. The upstream package declares the ISC license, but upstream distributes no copyright/license text for this package: no conventional license/notice file in the installed package, no LICENSE file in the repository at the pinned v2.7.0 ref, and no LICENSE file anywhere in the repository history. The standard license text below is the canonical ISC text (SPDX License List Data) referenced by that declaration, NOT an upstream-supplied original notice. No copyright year or holder is invented or asserted.",
  "limitations": [
    "Upstream distributes no copyright/license text for this package (installed package, repository at pinned v2.7.0 ref, and full repository history checked 2026-11-09).",
    "The author field is npm package metadata preserved verbatim from the installed package.json; it is not an asserted copyright notice.",
    "No copyright year or holder is invented or asserted; the canonical ISC template's \"Copyright <year> <owner>\" placeholder is retained verbatim in the text below.",
    "Standard license text provenance: SPDX License List Data v3.29.0, text/ISC.txt @ 31ba1a50e5397e00a304dbadc76531740e89ee48."
  ],
  "repository": "git+https://github.com/featurist/promise-limit.git",
  "standardLicense": {
    "identifier": "ISC",
    "provenance": "SPDX License List Data v3.29.0, text/ISC.txt",
    "provenanceRef": "31ba1a50e5397e00a304dbadc76531740e89ee48",
    "provenanceSourceUrl": "https://raw.githubusercontent.com/spdx/license-list-data/31ba1a50e5397e00a304dbadc76531740e89ee48/text/ISC.txt",
    "sha256": "521c6f0ed8e64736684f89843d16a4df6b4b7449acbcfc6ca6630a3037ca8c53"
  },
  "text": "ISC License\n\nCopyright <year> <owner> \n\nPermission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.\n",
  "upstreamCommit": "5b911ce33253ec0a7ea9cf079d8c0434efbe3244",
  "upstreamPackageJsonSha256": "dc438c2d05deb0ba521b02cdfe4c7b840c94d11134353357d772dbaad53ff0a9",
  "upstreamRef": "3ad52ad891c97159247b8184bf116953ff5ef305",
  "upstreamSourceUrl": "https://raw.githubusercontent.com/featurist/promise-limit/5b911ce33253ec0a7ea9cf079d8c0434efbe3244/package.json"
}`;

const PL_DECLARATION = JSON.parse(PL_DECLARATION_JSON) as {
  declaredLicense: string;
  author: string;
  repository: string;
  upstreamRef: string;
  upstreamCommit: string;
  upstreamSourceUrl: string;
  upstreamPackageJsonSha256: string;
  installedPackageJsonSha256: string;
  label: string;
  limitations: string[];
  standardLicense: { identifier: string; provenance: string; provenanceRef: string; provenanceSourceUrl: string; sha256: string };
  text: string;
};

/** The repo records file sha256 at the pre-fix HEAD (56fd095) — the "old records" baseline. */
const OLD_RECORDS_SHA = "59fe752176a056a2e44168a0829f23280f07983fcf6c785a6f40eb26016d79ff";
/** The repo records file sha256 after the platform-variant additions (this delivery). */
const NEW_RECORDS_SHA = "c00701f209be6b1c9f909bb2fd810e8076a1d65bf6711bef577e0ade197612f4";

/**
 * The four shipped-target platform families. Each family's pinned darwin-arm64
 * record (ref = the exact release commit) carries the full upstream license
 * text; the new platform-variant override records reuse that text/ref/hash
 * byte-exactly. Homepages mirror the primary source each installed platform
 * package declares (CI missing-notice lines / pinned registry metadata).
 */
const PLATFORM_FAMILIES = [
  {
    existing: ["@esbuild/darwin-arm64", "0.25.12"],
    homepage: "git+https://github.com/evanw/esbuild.git",
    ref: "208f539945b145e7c9d6d844290f81c3fe5af320",
    sha256: "b40ec5baec7bb34fa5b1c09521fa3cd52d5fad7adafed74932a2010d3612a681",
    sourceUrl: "https://github.com/evanw/esbuild/blob/208f539945b145e7c9d6d844290f81c3fe5af320/LICENSE.md",
    add: [
      ["@esbuild/linux-x64", "0.25.12"],
      ["@esbuild/linux-arm64", "0.25.12"],
      ["@esbuild/win32-x64", "0.25.12"],
    ],
  },
  {
    existing: ["@libsql/darwin-arm64", "0.5.29"],
    homepage: "https://github.com/tursodatabase/libsql-js",
    ref: "55bee86d1c284f1ddf2b9e280e870d2b6cef884a",
    sha256: "81680d013513cf3003b03b7074948609dfb90dfeca0b8292b3c16e0172a189f4",
    sourceUrl: "https://github.com/tursodatabase/libsql-js/blob/55bee86d1c284f1ddf2b9e280e870d2b6cef884a/LICENSE",
    add: [
      ["@libsql/linux-x64-gnu", "0.5.29"],
      ["@libsql/linux-x64-musl", "0.5.29"],
      ["@libsql/linux-arm64-gnu", "0.5.29"],
      ["@libsql/linux-arm64-musl", "0.5.29"],
      ["@libsql/win32-x64-msvc", "0.5.29"],
    ],
  },
  {
    existing: ["@rolldown/binding-darwin-arm64", "1.2.4"],
    homepage: "https://rolldown.rs/",
    ref: "483c64833c0fb0d1b75f1339accf781c0a09b335",
    sha256: "23ecfff35a5a2e80d92142f75228912c3b1abc4b5a8337a821ff4397e2f9f734",
    sourceUrl: "https://github.com/rolldown/rolldown/blob/483c64833c0fb0d1b75f1339accf781c0a09b335/LICENSE",
    add: [
      ["@rolldown/binding-linux-x64-gnu", "1.2.4"],
      ["@rolldown/binding-linux-x64-musl", "1.2.4"],
      ["@rolldown/binding-linux-arm64-gnu", "1.2.4"],
      ["@rolldown/binding-linux-arm64-musl", "1.2.4"],
      ["@rolldown/binding-win32-x64-msvc", "1.2.4"],
    ],
  },
  {
    existing: ["@rollup/rollup-darwin-arm64", "4.62.4"],
    homepage: "https://rollupjs.org/",
    ref: "ddc4ffab628944e45dbb8d66d58aae818015440f",
    sha256: "fa1bd040c5bdeefe65b3821cebf474f2733ce65df13089bd151dda1778e62fe8",
    sourceUrl: "https://github.com/rollup/rollup/blob/ddc4ffab628944e45dbb8d66d58aae818015440f/LICENSE.md",
    add: [
      ["@rollup/rollup-linux-x64-gnu", "4.62.4"],
      ["@rollup/rollup-linux-x64-musl", "4.62.4"],
      ["@rollup/rollup-linux-arm64-gnu", "4.62.4"],
      ["@rollup/rollup-linux-arm64-musl", "4.62.4"],
      ["@rollup/rollup-win32-x64-msvc", "4.62.4"],
      ["@rollup/rollup-win32-x64-gnu", "4.62.4"],
    ],
  },
] as const;

/** Canonical MIT text, SPDX License List Data v3.29.0 text/MIT.txt @ 31ba1a50 (placeholder retained verbatim). */
const LZMA_MIT_TEXT = String.raw`MIT License

Copyright (c) <year> <copyright holders>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
USE OR OTHER DEALINGS IN THE SOFTWARE.
`;

/**
 * Exact installed package.json bytes of the @napi-rs/lzma-linux-x64-gnu@1.5.1
 * registry tarball (package/package.json) — no author field, MIT declared.
 * The declaration record pins these bytes via installedPackageJsonSha256.
 */
const LZMA_INSTALLED_PKG_JSON = String.raw`{
  "name": "@napi-rs/lzma-linux-x64-gnu",
  "version": "1.5.1",
  "cpu": [
    "x64"
  ],
  "main": "lzma.linux-x64-gnu.node",
  "files": [
    "lzma.linux-x64-gnu.node"
  ],
  "description": "lzma / lzma2 / xz compression for Node.js and the browser, backed by pure-Rust lzma-rust2 via https://napi.rs",
  "keywords": [
    "Node-API",
    "napi",
    "lzma",
    "compress",
    "decompress",
    "xz",
    "napi-rs"
  ],
  "license": "MIT",
  "engines": {
    "node": "^22.20 || ^24.12 || >=25"
  },
  "repository": {
    "url": "git+https://github.com/Brooooooklyn/lzma.git",
    "type": "git"
  },
  "publishConfig": {
    "registry": "https://registry.npmjs.org/",
    "access": "public"
  },
  "os": [
    "linux"
  ],
  "libc": [
    "glibc"
  ]
}`;

const LZMA_DECLARATION = {
  author: null,
  declaredLicense: "MIT",
  installedPackageJsonSha256: "578e2a50ae69cd627c2953f8fa677efbf89f3087efeafff2db65aa31b81dc136",
  label:
    "Declaration-only resolution. The upstream package declares the MIT license, but upstream distributes no copyright/license text for this package: the pinned published tarball contains no conventional license/notice file and the full git tree at the pinned v1.5.1 commit contains no license-like file (pinned tarball/tree observations only — no repository-wide historical absence is asserted). The installed package.json supplies no author metadata; the author field is therefore explicitly null (proven absent), never a fabricated holder. The standard license text below is the canonical MIT text (SPDX License List Data) referenced by that declaration, NOT an upstream-supplied original notice. No copyright year or holder is invented or asserted.",
  limitations: [
    "Upstream distributes no copyright/license text for this package. Verified pinned facts: the registry tarball of @napi-rs/lzma-linux-x64-gnu@1.5.1 (sha512 matching bun.lock) contains only package/package.json, package/README.md (101 bytes, no copyright/license text) and the platform binary; the full git tree at the pinned v1.5.1 commit f164df92d83e095f195d628b1a68a141ae2eb638 contains no license-like file. These are pinned tarball/tree observations only — no repository-wide historical absence is asserted.",
    "The author field is explicitly null: the installed package.json supplies no author metadata. No holder is invented, asserted, or substituted from the parent @napi-rs/lzma package metadata.",
    "No copyright year or holder is invented or asserted; the canonical MIT template's \"Copyright (c) <year> <copyright holders>\" placeholder is retained verbatim in the text below.",
    "Standard license text provenance: SPDX License List Data v3.29.0, text/MIT.txt @ 31ba1a50e5397e00a304dbadc76531740e89ee48.",
  ],
  repository: "git+https://github.com/Brooooooklyn/lzma.git",
  standardLicense: {
    identifier: "MIT",
    provenance: "SPDX License List Data v3.29.0, text/MIT.txt",
    provenanceRef: "31ba1a50e5397e00a304dbadc76531740e89ee48",
    provenanceSourceUrl: "https://raw.githubusercontent.com/spdx/license-list-data/31ba1a50e5397e00a304dbadc76531740e89ee48/text/MIT.txt",
    sha256: "b05785f9f18e6716bab63424b11454513b9943a222595b70411009202fc592b5",
  },
  text: LZMA_MIT_TEXT,
  upstreamCommit: "f164df92d83e095f195d628b1a68a141ae2eb638",
  upstreamPackageJsonSha256: "911d4ef16447077d3edea738876b5e9ec2afc2723108bf0dc8dd5120e63438f0",
  upstreamRef: "d615b8ec8caf958b01d90528894c24b45a1c22f6",
  upstreamSourceUrl: "https://raw.githubusercontent.com/Brooooooklyn/lzma/f164df92d83e095f195d628b1a68a141ae2eb638/package.json",
};

function buildStandardFixture(root: string): void {
  writeFixtureFile(root, "package.json", JSON.stringify({ name: "fixture-root", version: "0.0.0", workspaces: ["packages/*"] }));
  writeFixtureFile(root, "packages/fp/package.json", JSON.stringify({ name: "@scope/first-party", version: "9.9.9" }));
  writeFixtureFile(root, "bun.lock", "lockfile-content-v1\n");
  // fixture-mit: full MIT + a second notice file + a non-notice file
  const mit = bunStoreRelPath("fixture-mit@1.0.0", "fixture-mit");
  writeFixtureFile(root, `${mit}/package.json`, JSON.stringify({ name: "fixture-mit", version: "1.0.0", homepage: "https://example.com/fixture-mit" }));
  writeFixtureFile(root, `${mit}/LICENSE.txt`, MIT_FULL);
  writeFixtureFile(root, `${mit}/NOTICE.md`, NOTICE_FULL);
  writeFixtureFile(root, `${mit}/README.md`, "readme prose that must never be treated as a notice file");
  // multi: two versions
  writeFixtureFile(root, `${bunStoreRelPath("multi@1.0.0", "multi")}/package.json`, JSON.stringify({ name: "multi", version: "1.0.0" }));
  writeFixtureFile(root, `${bunStoreRelPath("multi@1.0.0", "multi")}/LICENSE`, MULTI_V1);
  writeFixtureFile(root, `${bunStoreRelPath("multi@2.0.0", "multi")}/package.json`, JSON.stringify({ name: "multi", version: "2.0.0" }));
  writeFixtureFile(root, `${bunStoreRelPath("multi@2.0.0", "multi")}/LICENSE`, MULTI_V2);
  // labelonly: only a label
  writeFixtureFile(root, `${bunStoreRelPath("labelonly@1.0.0", "labelonly")}/package.json`, JSON.stringify({ name: "labelonly", version: "1.0.0" }));
  writeFixtureFile(root, `${bunStoreRelPath("labelonly@1.0.0", "labelonly")}/LICENSE.md`, "MIT");
  // nolicense: no conventional file at all
  writeFixtureFile(root, `${bunStoreRelPath("nolicense@1.0.0", "nolicense")}/package.json`, JSON.stringify({ name: "nolicense", version: "1.0.0", homepage: "https://example.com/nolicense" }));
  writeFixtureFile(root, `${bunStoreRelPath("nolicense@1.0.0", "nolicense")}/README.md`, "readme only");
  // override-pkg: no notice file; resolved only via override
  writeFixtureFile(root, `${bunStoreRelPath("override-pkg@3.2.1", "override-pkg")}/package.json`, JSON.stringify({ name: "override-pkg", version: "3.2.1" }));
  writeFixtureFile(root, `${bunStoreRelPath("override-pkg@3.2.1", "override-pkg")}/README.md`, "readme only");
  // promise-limit: installed package.json only (no conventional notice file) —
  // resolved solely by the declaration-only record (PL_DECLARATION).
  writeFixtureFile(root, `${bunStoreRelPath("promise-limit@2.7.0", "promise-limit")}/package.json`, PL_PKG_JSON);
  // peer: same version, two installs (peer hashes), byte-identical files
  writeFixtureFile(root, `${bunStoreRelPath("peer@1.0.0+aaa111", "peer")}/package.json`, JSON.stringify({ name: "peer", version: "1.0.0" }));
  writeFixtureFile(root, `${bunStoreRelPath("peer@1.0.0+aaa111", "peer")}/LICENSE`, PEER_TEXT);
  writeFixtureFile(root, `${bunStoreRelPath("peer@1.0.0+bbb222", "peer")}/package.json`, JSON.stringify({ name: "peer", version: "1.0.0" }));
  writeFixtureFile(root, `${bunStoreRelPath("peer@1.0.0+bbb222", "peer")}/LICENSE`, PEER_TEXT);
  // @scope/first-party@1.0.0: same name as the workspace, different version
  writeFixtureFile(root, `${bunStoreRelPath("@scope+first-party@1.0.0", "@scope/first-party")}/package.json`, JSON.stringify({ name: "@scope/first-party", version: "1.0.0" }));
  writeFixtureFile(root, `${bunStoreRelPath("@scope+first-party@1.0.0", "@scope/first-party")}/LICENSE`, FP_TEXT);
  // @scope/first-party@9.9.9: exact workspace identity (would be excluded if it appeared as a dependency)
  writeFixtureFile(root, `${bunStoreRelPath("@scope+first-party@9.9.9", "@scope/first-party")}/package.json`, JSON.stringify({ name: "@scope/first-party", version: "9.9.9" }));
  writeFixtureFile(root, `${bunStoreRelPath("@scope+first-party@9.9.9", "@scope/first-party")}/LICENSE`, FP_TEXT);
}

function rowsFor(root: string) {
  const p = {
    mit: bunStorePath(root, "fixture-mit@1.0.0", "fixture-mit"),
    multi1: bunStorePath(root, "multi@1.0.0", "multi"),
    multi2: bunStorePath(root, "multi@2.0.0", "multi"),
    labelonly: bunStorePath(root, "labelonly@1.0.0", "labelonly"),
    nolicense: bunStorePath(root, "nolicense@1.0.0", "nolicense"),
    override: bunStorePath(root, "override-pkg@3.2.1", "override-pkg"),
    peerA: bunStorePath(root, "peer@1.0.0+aaa111", "peer"),
    peerB: bunStorePath(root, "peer@1.0.0+bbb222", "peer"),
    fp1: bunStorePath(root, "@scope+first-party@1.0.0", "@scope/first-party"),
    fp999: bunStorePath(root, "@scope+first-party@9.9.9", "@scope/first-party"),
    promiseLimit: bunStorePath(root, "promise-limit@2.7.0", "promise-limit"),
  };
  return {
    p,
    rows: {
      MIT: [
        { name: "fixture-mit", versions: ["1.0.0"], paths: [p.mit], license: "MIT", author: "Fixture Author", homepage: "https://example.com/fixture-mit" },
        { name: "multi", versions: ["1.0.0", "2.0.0"], paths: [p.multi2, p.multi1], license: "MIT" },
        { name: "peer", versions: ["1.0.0", "1.0.0"], paths: [p.peerA, p.peerB], license: "MIT" },
        { name: "@scope/first-party", versions: ["1.0.0", "9.9.9"], paths: [p.fp1, p.fp999], license: "MIT" },
      ],
      "(MIT OR UNLICENSED)": [
        { name: "labelonly", versions: ["1.0.0"], paths: [p.labelonly], license: "(MIT OR UNLICENSED)" },
        { name: "nolicense", versions: ["1.0.0"], paths: [p.nolicense], license: "(MIT OR UNLICENSED)", homepage: "https://example.com/nolicense" },
      ],
      "ISC": [
        { name: "override-pkg", versions: ["3.2.1"], paths: [p.override], license: "ISC" },
        { name: "promise-limit", versions: ["2.7.0"], paths: [p.promiseLimit], license: "ISC", author: "Tim Macfarlane <timmacfarlane@gmail.com>", homepage: "https://github.com/featurist/promise-limit#readme" },
      ],
    },
  };
}

function overridesFor(name?: string) {
  const all = {
    "override-pkg": {
      "3.2.1": {
        sourceUrl: `https://github.com/fixture/override-pkg/blob/${OVERRIDE_REF}/LICENSE`,
        ref: OVERRIDE_REF,
        sha256: sha256Text(OVERRIDE_TEXT),
        text: OVERRIDE_TEXT,
      },
    },
    labelonly: {
      "1.0.0": {
        sourceUrl: `https://github.com/fixture/labelonly/blob/${OVERRIDE_REF}/LICENSE`,
        ref: OVERRIDE_REF,
        sha256: sha256Text(OVERRIDE_TEXT),
        text: OVERRIDE_TEXT,
      },
    },
    nolicense: {
      "1.0.0": {
        sourceUrl: `https://github.com/fixture/nolicense/blob/${OVERRIDE_REF}/LICENSE`,
        ref: OVERRIDE_REF,
        sha256: sha256Text(NOLICENSE_TEXT),
        text: NOLICENSE_TEXT,
      },
    },
  };
  if (name === undefined) return all;
  return { [name]: all[name] };
}

function defaultRecords(): unknown {
  return { overrides: overridesFor(), declarations: { "promise-limit": { "2.7.0": PL_DECLARATION } } };
}

async function build(root: string, opts: { records?: unknown; workspaces?: unknown; rows?: unknown } = {}) {
  const { rows: defaultRows } = rowsFor(root);
  return buildNpmNotices({
    rows: (opts.rows as never) ?? defaultRows,
    workspaces: (opts.workspaces as never) ?? [{ name: "@scope/first-party", version: "9.9.9" }],
    readPackage: readPackageFromDisk,
    records: (opts.records as never) ?? defaultRecords(),
    lockfileSha256: LOCKFILE_SHA,
    platform: PLATFORM,
    recordsSha256: "b".repeat(64),
  });
}

async function expectNpmError(promise: Promise<unknown>): Promise<NpmNoticesError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof NpmNoticesError) return err;
    throw new Error(`expected NpmNoticesError, got ${err instanceof Error ? err.message : String(err)}`);
  }
  throw new Error("expected NpmNoticesError, nothing thrown");
}

function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`## \`${heading}\``);
  expect(start).toBeGreaterThan(-1);
  const rest = markdown.slice(start);
  const next = rest.indexOf("\n## ", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("parseBunPackagePath", () => {
  test("derives scoped names with peer hashes", () => {
    expect(parseBunPackagePath("/x/node_modules/.bun/@ai-sdk+provider-utils@5.0.62+68a1e3a0c4588df3/node_modules/@ai-sdk/provider-utils")).toEqual({
      name: "@ai-sdk/provider-utils",
      version: "5.0.62",
    });
    expect(parseBunPackagePath("/x/node_modules/.bun/tslib@2.8.1/node_modules/tslib")).toEqual({ name: "tslib", version: "2.8.1" });
    expect(parseBunPackagePath("/x/packages/shared")).toBeNull();
  });

  test("derives identity from Windows store paths (drive letter, backslashes)", () => {
    expect(parseBunPackagePath("C:\\a\\node_modules\\.bun\\tslib@2.8.1\\node_modules\\tslib")).toEqual({ name: "tslib", version: "2.8.1" });
  });

  test("derives scoped names from Windows store paths with peer-hash suffixes", () => {
    expect(parseBunPackagePath("C:\\a\\node_modules\\.bun\\@ai-sdk+provider-utils@5.0.62+68a1e\\node_modules\\@ai-sdk\\provider-utils")).toEqual({
      name: "@ai-sdk/provider-utils",
      version: "5.0.62",
    });
  });

  test("accepts mixed separators and UNC paths", () => {
    expect(parseBunPackagePath("/x/node_modules\\.bun/tslib@2.8.1\\node_modules/tslib")).toEqual({ name: "tslib", version: "2.8.1" });
    expect(parseBunPackagePath("\\\\server\\share\\node_modules\\.bun\\@scope+pkg@1.2.3+abc\\node_modules\\@scope\\pkg")).toEqual({
      name: "@scope/pkg",
      version: "1.2.3",
    });
  });

  test("returns null for non-store paths, including Windows forms", () => {
    expect(parseBunPackagePath("C:\\a\\node_modules\\tslib")).toBeNull();
    expect(parseBunPackagePath("\\\\server\\share\\packages\\shared")).toBeNull();
    // a `.bunx` segment is not the `.bun` store directory
    expect(parseBunPackagePath("C:\\a\\node_modules\\.bunx\\tslib@2.8.1\\node_modules\\tslib")).toBeNull();
  });
});

describe("buildNpmNotices with Windows-shaped store paths (PIN-148)", () => {
  const WIN_STORE = "C:\\a\\node_modules\\.bun";
  const WIN_TSLIB = `${WIN_STORE}\\tslib@2.8.1\\node_modules\\tslib`;
  const WIN_SCOPED = `${WIN_STORE}\\@ai-sdk+provider-utils@5.0.62+68a1e\\node_modules\\@ai-sdk\\provider-utils`;

  function windowsReadPackage(absPath: string) {
    const pkg = absPath.includes("@ai-sdk")
      ? { name: "@ai-sdk/provider-utils", version: "5.0.62", license: "MIT" }
      : { name: "tslib", version: "2.8.1", license: "MIT" };
    return Promise.resolve({
      packageJson: pkg,
      packageJsonSha256: sha256Text(JSON.stringify(pkg)),
      files: [{ name: "LICENSE", bytes: Buffer.from(MIT_FULL) }],
    });
  }

  test("resolves Windows backslash store paths without a not-a-store-path conflict", async () => {
    const rows = {
      MIT: [
        { name: "tslib", versions: ["2.8.1"], paths: [WIN_TSLIB], license: "MIT" },
        { name: "@ai-sdk/provider-utils", versions: ["5.0.62"], paths: [WIN_SCOPED], license: "MIT" },
      ],
    };
    const result = await buildNpmNotices({
      rows: rows as never,
      workspaces: [],
      readPackage: windowsReadPackage as never,
      records: {},
      lockfileSha256: LOCKFILE_SHA,
      platform: PLATFORM,
      recordsSha256: "b".repeat(64),
    });
    expect(result.packages.map((p) => `${p.name}@${p.version}`).sort()).toEqual(["@ai-sdk/provider-utils@5.0.62", "tslib@2.8.1"]);
    for (const p of result.packages) expect(p.noticeSource).toBe("package-files");
    // Generated-file path labels must stay slash-separated on every platform.
    expect(result.inventory.inputs.records.name).toBe("licenses/npm-notice-overrides.json");
    expect(result.markdown).toContain("- Generator: `scripts/npm-notices.mjs`");
    expect(result.inventoryJson).not.toContain("\\\\");
    expect(result.markdown).not.toContain("\\\\");
  });

  test("still refuses Windows paths that are not bun store paths", async () => {
    for (const badPath of ["C:\\a\\node_modules\\tslib", `${WIN_STORE.replace("\\.bun", "\\.bunx")}\\tslib@2.8.1\\node_modules\\tslib`]) {
      const rows = { MIT: [{ name: "tslib", versions: ["2.8.1"], paths: [badPath], license: "MIT" }] };
      let err: NpmNoticesError | null = null;
      try {
        await buildNpmNotices({
          rows: rows as never,
          workspaces: [],
          readPackage: windowsReadPackage as never,
          records: null,
          lockfileSha256: LOCKFILE_SHA,
          platform: PLATFORM,
        });
      } catch (caught) {
        err = caught as NpmNoticesError;
      }
      expect(err, `expected refusal for ${badPath}`).not.toBeNull();
      expect(err!.code).toBe("conflict");
      expect(err!.details.join("\n")).toContain("not a bun store path");
      expect(err!.details.join("\n")).toContain(badPath);
    }
  });

  test("the pinned records label is a platform-stable slash literal", () => {
    expect(OVERRIDES_RELATIVE_PATH).toBe("licenses/npm-notice-overrides.json");
  });
});

describe("conventional notice-file predicate", () => {
  test("accepts conventional forms case-insensitively, including suffixed names", () => {
    for (const name of ["LICENSE", "license.md", "LICENSE.txt", "LICENSE-MIT", "LICENSE-MIT.txt", "LICENSE.BSD", "LICENCE", "OFL.txt", "oFL.TXT", "COPYING", "NOTICE.md", "license-history.md", "notice"]) {
      expect(isConventionalNoticeFile(name), name).toBe(true);
    }
  });

  test("rejects non-conventional names", () => {
    for (const name of ["notes.txt", "license.mjs", "LICENSES", "LICENSED.md", "mylicense", "LICENSE copy.txt"]) {
      expect(isConventionalNoticeFile(name), name).toBe(false);
    }
  });
});

describe("label-only detection", () => {
  test("labels are not accepted as notice text", () => {
    expect(isLabelOnlyText("")).toBe(true);
    expect(isLabelOnlyText("MIT")).toBe(true);
    expect(isLabelOnlyText("Apache-2.0")).toBe(true);
    expect(isLabelOnlyText("(MIT OR ISC)")).toBe(true);
    expect(isLabelOnlyText("aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii")).toBe(true);
    expect(isLabelOnlyText(MIT_FULL)).toBe(false);
    expect(isLabelOnlyText("Copyright (c) 2024 Acme Inc. All rights reserved.")).toBe(false);
  });
});

describe("strict UTF-8 decoding", () => {
  test("decodeUtf8Fatal throws on invalid bytes and round-trips multi-byte text", () => {
    expect(() => decodeUtf8Fatal(Buffer.from([0xff, 0xfe, 0xfd]))).toThrow();
    expect(decodeUtf8Fatal(Buffer.from([0x4d, 0x49, 0x54]))).toBe("MIT");
    expect(decodeUtf8Fatal(new TextEncoder().encode("café — 日本語 © 2020"))).toBe("café — 日本語 © 2020");
  });
});

describe("readPackageFromDisk (FS adapter)", () => {
  test("filters by conventional notice name BEFORE reading: non-notice artifacts are never loaded", () => {
    const root = makeFixture("adapter");
    try {
      const pkgDir = join(root, "pkg");
      mkdirSync(join(pkgDir, "licenses"), { recursive: true });
      writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "adapter-pkg", version: "1.0.0" }));
      // bounded conventional notice files (kept):
      writeFileSync(join(pkgDir, "LICENSE"), MIT_FULL);
      writeFileSync(join(pkgDir, "COPYING"), "Copying prose. Copyright (c) 2024 Copy Author. Full prose kept verbatim.");
      writeFileSync(join(pkgDir, "NOTICE.md"), NOTICE_FULL);
      writeFileSync(join(pkgDir, "OFL-1.1.txt"), "OFL prose. Copyright (c) 2024 OFL Author. Full prose kept verbatim.");
      writeFileSync(join(pkgDir, "licenses/LICENSE-BSD.txt"), "BSD prose. Copyright (c) 2024 BSD Author. Full prose kept verbatim.");
      // non-notice artifacts (excluded by name, never read):
      writeFileSync(join(pkgDir, "index.js"), "module.exports = 1;");
      writeFileSync(join(pkgDir, "license.mjs"), "export {}; // code file, never a notice");
      writeFileSync(join(pkgDir, "data.bin"), Buffer.from([0xff, 0xfe, 0xfd, 0xff])); // invalid UTF-8
      writeFileSync(join(pkgDir, "font.woff2"), Buffer.alloc(1100 * 1024)); // > 1 MiB hostile blob
      writeFileSync(join(pkgDir, "README.md"), "readme prose");
      const res = readPackageFromDisk(pkgDir);
      expect(res.files.map((f: { name: string }) => f.name).sort()).toEqual([
        "COPYING",
        "LICENSE",
        "NOTICE.md",
        "OFL-1.1.txt",
        "licenses/LICENSE-BSD.txt",
      ]);
      expect(res.packageJson).toEqual({ name: "adapter-pkg", version: "1.0.0" });
      expect(res.packageJsonSha256).toBe(sha256Text(JSON.stringify({ name: "adapter-pkg", version: "1.0.0" })));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails with bad-encoding (clear, bounded) on an invalid-UTF-8 package.json", () => {
    const root = makeFixture("adapter-bad");
    try {
      const pkgDir = join(root, "pkg");
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, "package.json"), Buffer.from([0x7b, 0xff, 0xfe, 0x7d]));
      let err: unknown;
      try {
        readPackageFromDisk(pkgDir);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(NpmNoticesError);
      expect((err as NpmNoticesError).code).toBe("bad-encoding");
      expect((err as Error).message).toContain("package.json at");
      expect((err as Error).message).toContain(join(pkgDir, "package.json"));
      expect((err as Error).message.length).toBeLessThan(400); // no content dump
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("buildNpmNotices", () => {
  test("keeps full copyright/license text from multiple notice files", async () => {
    const root = makeFixture("full");
    try {
      buildStandardFixture(root);
      const { packages, markdown, inventoryJson } = await build(root);
      const pkg = packages.find((p) => p.name === "fixture-mit");
      expect(pkg).toBeDefined();
      expect(pkg?.noticeSource).toBe("package-files");
      expect(pkg?.installLocations).toBe(1);
      expect(pkg?.noticeFiles.map((f) => f.file)).toEqual(["LICENSE.txt", "NOTICE.md"]);
      expect(markdown).toContain(MIT_FULL);
      expect(markdown).toContain(NOTICE_FULL);
      expect(markdown).toContain("Copyright (c) 2024 Fixture Author");
      expect(markdown).not.toContain("readme prose that must never be treated as a notice file");
      const licenseEntry = pkg?.noticeFiles.find((f) => f.file === "LICENSE.txt");
      expect(licenseEntry?.sha256).toBe(sha256Text(MIT_FULL));
      expect(licenseEntry?.bytes).toBe(Buffer.byteLength(MIT_FULL, "utf8"));
      expect(pkg?.noticeSha256).toBe(sha256Text(MIT_FULL + NOTICE_FULL));
      expect(inventoryJson).toContain(LOCKFILE_SHA);
      expect(inventoryJson).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("splits multi-version groups by the path-embedded version, not row order", async () => {
    const root = makeFixture("multi");
    try {
      buildStandardFixture(root);
      const { packages, markdown } = await build(root);
      const v1 = packages.find((p) => p.name === "multi" && p.version === "1.0.0");
      const v2 = packages.find((p) => p.name === "multi" && p.version === "2.0.0");
      expect(v1?.noticeFiles[0]?.sha256).toBe(sha256Text(MULTI_V1));
      expect(v2?.noticeFiles[0]?.sha256).toBe(sha256Text(MULTI_V2));
      const s1 = sectionOf(markdown, "multi@1.0.0");
      const s2 = sectionOf(markdown, "multi@2.0.0");
      expect(s1).toContain(MULTI_V1);
      expect(s1).not.toContain(MULTI_V2);
      expect(s2).toContain(MULTI_V2);
      expect(s2).not.toContain(MULTI_V1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("dedupes identical data: repeated rows and same-version peer installs", async () => {
    const root = makeFixture("dedupe");
    try {
      buildStandardFixture(root);
      const { packages, markdown, inventoryJson } = await build(root);
      const peers = packages.filter((p) => p.name === "peer");
      expect(peers).toHaveLength(1);
      expect(peers[0]?.installLocations).toBe(2);
      expect(peers[0]?.noticeFiles).toHaveLength(1);
      expect(peers[0]?.noticeFiles[0]?.sha256).toBe(sha256Text(PEER_TEXT));
      // Repeating an identical row end-to-end must not change the output.
      const { rows } = rowsFor(root);
      const repeated = { ...rows };
      repeated.MIT = [...rows.MIT, rows.MIT[0]];
      const again = await build(root, { rows: repeated });
      expect(again.markdown).toBe(markdown);
      expect(again.inventoryJson).toBe(inventoryJson);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails with exact name/version/paths and primary source on a missing notice", async () => {
    const root = makeFixture("missing");
    try {
      buildStandardFixture(root);
      const { rows } = rowsFor(root);
      const err = await expectNpmError(
        build(root, { rows: { "(MIT OR UNLICENSED)": [rows["(MIT OR UNLICENSED)"][1]] }, records: {} }),
      );
      expect(err.code).toBe("missing-notice");
      expect(err.message).toContain("nolicense@1.0.0");
      expect(err.message).toContain(bunStorePath(root, "nolicense@1.0.0", "nolicense"));
      expect(err.message).toContain("no conventional license/notice file");
      expect(err.message).toContain("primary source (declared): https://example.com/nolicense");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses a label-only license file (unless a pinned override supplies text)", async () => {
    const root = makeFixture("label");
    try {
      buildStandardFixture(root);
      const { rows } = rowsFor(root);
      const labelRows = { "(MIT OR UNLICENSED)": [rows["(MIT OR UNLICENSED)"][0]] };
      const err = await expectNpmError(build(root, { rows: labelRows, records: {} }));
      expect(err.code).toBe("missing-notice");
      const labelLines = err.details.filter((d) => d.includes("labelonly@1.0.0"));
      expect(labelLines).toHaveLength(1);
      expect(labelLines[0]).toContain("label-only files are not accepted");
      expect(labelLines[0]).toContain(bunStorePath(root, "labelonly@1.0.0", "labelonly"));
      // With a valid pinned override the same package resolves.
      const { packages } = await build(root, { rows: labelRows, records: { overrides: overridesFor("labelonly") } });
      const resolved = packages.find((p) => p.name === "labelonly");
      expect(resolved?.noticeSource).toBe("upstream-override");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rejects a path whose package.json name/version does not match", async () => {
    const root = makeFixture("mismatch");
    try {
      buildStandardFixture(root);
      const { p } = rowsFor(root);
      const rowsWithBadVersion = {
        MIT: [{ name: "fixture-mit", versions: ["2.0.0"], paths: [p.mit], license: "MIT" }],
      };
      const err = await expectNpmError(build(root, { rows: rowsWithBadVersion }));
      expect(err.code).toBe("conflict");
      expect(err.message).toContain("path implies fixture-mit@1.0.0 but the row declares fixture-mit@{2.0.0}");
      // package.json that disagrees with the row
      const rowsPkgMismatch = {
        MIT: [{ name: "fixture-mit", versions: ["1.0.0"], paths: [p.mit], license: "MIT" }],
      };
      writeFileSync(join(root, "node_modules/.bun/fixture-mit@1.0.0/node_modules/fixture-mit/package.json"), JSON.stringify({ name: "fixture-mit", version: "2.0.0" }));
      const err2 = await expectNpmError(build(root, { rows: rowsPkgMismatch }));
      expect(err2.code).toBe("conflict");
      expect(err2.message).toContain("package.json at");
      expect(err2.message).toContain("declares fixture-mit@2.0.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rejects conflicting metadata for the same name@version", async () => {
    const root = makeFixture("metameta");
    try {
      buildStandardFixture(root);
      const { p } = rowsFor(root);
      const conflicting = {
        MIT: [{ name: "fixture-mit", versions: ["1.0.0"], paths: [p.mit], license: "MIT", author: "Fixture Author" }],
        ISC: [{ name: "fixture-mit", versions: ["1.0.0"], paths: [p.mit], license: "ISC", author: "Someone Else" }],
      };
      const err = await expectNpmError(build(root, { rows: conflicting }));
      expect(err.code).toBe("conflict");
      expect(err.message).toContain("fixture-mit@1.0.0");
      expect(err.message).toContain("license");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rejects differing notice file bytes or file sets across installs of the same version", async () => {
    const root = makeFixture("xinstall");
    try {
      buildStandardFixture(root);
      writeFileSync(join(root, "node_modules/.bun/peer@1.0.0+bbb222/node_modules/peer/LICENSE"), "Different bytes. Copyright (c) 2022 Peer Author B. Full prose.");
      const err = await expectNpmError(build(root));
      expect(err.code).toBe("conflict");
      expect(err.message).toContain("peer@1.0.0");
      expect(err.message).toContain("differs between installs of the same version");
      // file-set mismatch
      const root2 = makeFixture("xset");
      try {
        buildStandardFixture(root2);
        writeFileSync(join(root2, "node_modules/.bun/peer@1.0.0+bbb222/node_modules/peer/NOTICE.md"), "Extra notice. Copyright (c) 2022 Peer Author B. Full prose.");
        const err2 = await expectNpmError(build(root2));
        expect(err2.code).toBe("conflict");
        expect(err2.message).toContain("notice file sets");
      } finally {
        rmSync(root2, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("validates pinned override hash, source URL and ref", async () => {
    const root = makeFixture("override");
    try {
      buildStandardFixture(root);
      const base = overridesFor() as NonNullable<ReturnType<typeof overridesFor>>;
      const bad = JSON.parse(JSON.stringify(base));
      bad["override-pkg"]["3.2.1"].sha256 = "c".repeat(64);
      const err = await expectNpmError(build(root, { records: { overrides: bad } }));
      expect(err.code).toBe("invalid-override");
      expect(err.message).toContain("sha256 mismatch");
      expect(err.message).toContain("override-pkg@3.2.1");
      const badUrl = JSON.parse(JSON.stringify(base));
      badUrl["override-pkg"]["3.2.1"].sourceUrl = "http://insecure.example.com/LICENSE";
      const err2 = await expectNpmError(build(root, { records: { overrides: badUrl } }));
      expect(err2.code).toBe("invalid-override");
      expect(err2.message).toContain("sourceUrl must be a public https:// URL");
      const badRef = JSON.parse(JSON.stringify(base));
      badRef["override-pkg"]["3.2.1"].ref = "";
      const err3 = await expectNpmError(build(root, { records: { overrides: badRef } }));
      expect(err3.code).toBe("invalid-override");
      expect(err3.message).toContain("ref");
      // A valid override resolves the missing package with its provenance.
      const { packages, markdown, inventoryJson } = await build(root);
      const pkg = packages.find((p) => p.name === "override-pkg");
      expect(pkg?.noticeSource).toBe("upstream-override");
      expect(pkg?.override).toEqual({
        sourceUrl: base["override-pkg"]["3.2.1"].sourceUrl,
        ref: OVERRIDE_REF,
        sha256: sha256Text(OVERRIDE_TEXT),
      });
      expect(markdown).toContain(OVERRIDE_TEXT);
      expect(markdown).toContain(`@ \`${OVERRIDE_REF}\``);
      expect(inventoryJson).toContain(base["override-pkg"]["3.2.1"].sourceUrl);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("excludes first-party packages by exact workspace identity, not by namespace", async () => {
    const root = makeFixture("firstparty");
    try {
      buildStandardFixture(root);
      const { packages, firstPartyExcluded, inventoryJson } = await build(root);
      expect(firstPartyExcluded).toEqual([{ name: "@scope/first-party", version: "9.9.9" }]);
      const fp = packages.find((p) => p.name === "@scope/first-party");
      expect(fp?.version).toBe("1.0.0");
      expect(fp?.noticeFiles[0]?.sha256).toBe(sha256Text(FP_TEXT));
      expect(inventoryJson).toContain("@scope/first-party");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("output is byte-stable under reordered rows, entries and paths", async () => {
    const root = makeFixture("stable");
    try {
      buildStandardFixture(root);
      const base = await build(root);
      const { rows } = rowsFor(root);
      const reordered = {
        "ISC": [...rows["ISC"].slice().reverse()],
        MIT: [...rows.MIT.slice().reverse(), ...rows.MIT].map((entry) => ({
          ...entry,
          paths: [...entry.paths].reverse(),
        })),
        "(MIT OR UNLICENSED)": [...rows["(MIT OR UNLICENSED)"].slice().reverse()],
      };
      const again = await build(root, { rows: reordered });
      expect(again.markdown).toBe(base.markdown);
      expect(again.inventoryJson).toBe(base.inventoryJson);
      // and against a second absolute fixture location with identical content
      const root2 = makeFixture("stable2");
      try {
        buildStandardFixture(root2);
        const moved = await build(root2);
        expect(moved.markdown).toBe(base.markdown);
        expect(moved.inventoryJson).toBe(base.inventoryJson);
        expect(moved.markdown).not.toContain(root);
        expect(moved.markdown).not.toContain(root2);
        expect(base.inventoryJson).not.toContain(root);
      } finally {
        rmSync(root2, { recursive: true, force: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("generated files leak no absolute or home paths", async () => {
    const root = makeFixture("leak");
    try {
      buildStandardFixture(root);
      const { markdown, inventoryJson } = await build(root);
      const combined = markdown + inventoryJson;
      expect(combined).not.toContain(root);
      expect(combined).not.toContain("/Users/");
      expect(combined).not.toMatch(/\/home\//);
      expect(markdown).toContain("Packages:");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("resolves promise-limit@2.7.0 via a separate declaration-only resolution, clearly labelled", async () => {
    const root = makeFixture("decl");
    try {
      buildStandardFixture(root);
      // the embedded fixture package.json must be the exact installed bytes
      expect(sha256Text(PL_PKG_JSON)).toBe(PL_PKG_SHA);
      expect(sha256Text(PL_DECLARATION.text)).toBe(PL_DECLARATION.standardLicense.sha256);
      const { markdown, inventoryJson, packages } = await build(root);
      const inv = JSON.parse(inventoryJson) as {
        declarationOnlyCount: number;
        packages: Array<{
          name: string;
          version: string;
          noticeSource: string;
          declaration?: Record<string, unknown>;
          noticeFiles: Array<{ file: string; bytes: number; sha256: string }>;
          noticeSha256: string;
        }>;
      };
      expect(inv.declarationOnlyCount).toBe(1);
      const pl = packages.find((p) => p.name === "promise-limit");
      expect(pl?.noticeSource).toBe("declaration-only");
      expect(pl?.noticeFiles[0]?.file).toBe("ISC (canonical standard text — not an upstream-supplied notice)");
      expect(pl?.noticeFiles[0]?.sha256).toBe(PL_DECLARATION.standardLicense.sha256);
      expect(pl?.noticeFiles[0]?.bytes).toBe(737);
      expect(pl?.noticeSha256).toBe(PL_DECLARATION.standardLicense.sha256);
      // machine-readable pins survive into the inventory (the full text lives in
      // the markdown; the inventory carries the pins, like noticeFiles entries)
      const invDecl = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      delete invDecl.text;
      expect(inv.packages.find((p) => p.name === "promise-limit")?.declaration).toEqual(invDecl);
      // the markdown section is separately labelled and visible
      const start = markdown.indexOf("## `promise-limit@2.7.0`");
      expect(start).toBeGreaterThanOrEqual(0);
      const end = markdown.indexOf("\n## `", start + 1);
      const section = markdown.slice(start, end === -1 ? undefined : end);
      expect(section).toContain("NOT an upstream-supplied original notice");
      expect(section).toContain("not an asserted copyright notice");
      expect(section).toContain("Declared license (SPDX identifier, from installed package.json): `ISC`");
      expect(section).toContain("Tim Macfarlane <timmacfarlane@gmail.com>");
      expect(section).toContain("3ad52ad891c97159247b8184bf116953ff5ef305");
      expect(section).toContain("5b911ce33253ec0a7ea9cf079d8c0434efbe3244");
      expect(section).toContain(PL_PKG_SHA);
      expect(section).toContain("SPDX License List Data v3.29.0");
      expect(section).toContain("31ba1a50e5397e00a304dbadc76531740e89ee48");
      expect(section).toContain("- Limitations:");
      // the canonical template placeholder is retained verbatim; no copyright
      // year/holder is invented anywhere in the section
      expect(section).toContain("Copyright <year> <owner>");
      expect(section).not.toMatch(/\(c\)\s*20\d{2}/i);
      expect(section).not.toMatch(/Copyright \(c\)/i);
      // header surfaces the category
      expect(markdown).toContain("Declaration-only resolutions: 1");
      expect(markdown).toContain("NOT an upstream-supplied notice and no compliance claim");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a declaration-only record does not resolve any other missing notice", async () => {
    const root = makeFixture("decl-other");
    try {
      buildStandardFixture(root);
      const { rows } = rowsFor(root);
      // records carry ONLY the promise-limit declaration (no overrides):
      // the declaration must not resolve nolicense, which has none of its own
      const err = await expectNpmError(
        build(root, {
          rows: { "(MIT OR UNLICENSED)": [rows["(MIT OR UNLICENSED)"][1]] },
          records: { declarations: { "promise-limit": { "2.7.0": PL_DECLARATION } } },
        }),
      );
      expect(err.code).toBe("missing-notice");
      expect(err.message).toContain("nolicense@1.0.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a declaration-only record is strictly pinned to the exact installed version", async () => {
    const root = makeFixture("decl-pinned");
    try {
      buildStandardFixture(root);
      const { rows } = rowsFor(root);
      const err = await expectNpmError(
        build(root, {
          rows: { ISC: [rows.ISC[1]] },
          records: { overrides: overridesFor(), declarations: { "promise-limit": { "2.7.1": PL_DECLARATION } } },
        }),
      );
      expect(err.code).toBe("missing-notice");
      expect(err.message).toContain("promise-limit@2.7.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails with declaration-mismatch when the installed package.json hash drifts", async () => {
    const root = makeFixture("decl-sha");
    try {
      buildStandardFixture(root);
      const { rows } = rowsFor(root);
      const drifted = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      drifted.installedPackageJsonSha256 = "0".repeat(64);
      const err = await expectNpmError(
        build(root, {
          rows: { ISC: [rows.ISC[1]] },
          records: { overrides: overridesFor(), declarations: { "promise-limit": { "2.7.0": drifted } } },
        }),
      );
      expect(err.code).toBe("declaration-mismatch");
      expect(err.message).toContain("promise-limit@2.7.0");
      expect(err.message).toContain(PL_PKG_SHA);
      expect(err.message).toContain("0".repeat(64));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails with declaration-mismatch when the declared SPDX identifier or author drifts", async () => {
    const root = makeFixture("decl-meta");
    try {
      buildStandardFixture(root);
      const { rows } = rowsFor(root);
      const badLicense = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      badLicense.declaredLicense = "MIT";
      const err1 = await expectNpmError(
        build(root, {
          rows: { ISC: [rows.ISC[1]] },
          records: { overrides: overridesFor(), declarations: { "promise-limit": { "2.7.0": badLicense } } },
        }),
      );
      expect(err1.code).toBe("declaration-mismatch");
      expect(err1.message).toContain("MIT");
      const badAuthor = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      badAuthor.author = "Someone Else <else@example.com>";
      const err2 = await expectNpmError(
        build(root, {
          rows: { ISC: [rows.ISC[1]] },
          records: { overrides: overridesFor(), declarations: { "promise-limit": { "2.7.0": badAuthor } } },
        }),
      );
      expect(err2.code).toBe("declaration-mismatch");
      expect(err2.message).toContain("Someone Else");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rejects structurally invalid declaration records up front", async () => {
    const root = makeFixture("decl-invalid");
    try {
      buildStandardFixture(root);
      const missingText = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      delete missingText.text;
      const err1 = await expectNpmError(
        build(root, { records: { declarations: { "promise-limit": { "2.7.0": missingText } } } }),
      );
      expect(err1.code).toBe("invalid-declaration");
      expect(err1.message).toContain("promise-limit@2.7.0");
      expect(err1.message).toContain("text (full standard license text) is required");
      const badSha = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      (badSha.standardLicense as Record<string, unknown>).sha256 = "f".repeat(64);
      const err2 = await expectNpmError(
        build(root, { records: { declarations: { "promise-limit": { "2.7.0": badSha } } } }),
      );
      expect(err2.code).toBe("invalid-declaration");
      expect(err2.message).toContain("standardLicense.sha256 mismatch");
      const badUrl = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      (badUrl.standardLicense as Record<string, unknown>).provenanceSourceUrl = "http://example.com/ISC.txt";
      const err3 = await expectNpmError(
        build(root, { records: { declarations: { "promise-limit": { "2.7.0": badUrl } } } }),
      );
      expect(err3.code).toBe("invalid-declaration");
      expect(err3.message).toContain("provenanceSourceUrl must be a public https:// URL");
      const noLimitations = JSON.parse(JSON.stringify(PL_DECLARATION)) as Record<string, unknown>;
      noLimitations.limitations = [];
      const err4 = await expectNpmError(
        build(root, { records: { declarations: { "promise-limit": { "2.7.0": noLimitations } } } }),
      );
      expect(err4.code).toBe("invalid-declaration");
      expect(err4.message).toContain("limitations (non-empty string[]) is required");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("repo records file stays in sync: 28 exact overrides (9 original + 19 platform variants) and 2 exact declarations", () => {
    const file = readFileSync(new URL("../licenses/npm-notice-overrides.json", import.meta.url), "utf8");
    // the records file is pinned byte-exactly (and demonstrably changed from the pre-fix baseline)
    expect(sha256Text(file)).toBe(NEW_RECORDS_SHA);
    expect(sha256Text(file)).not.toBe(OLD_RECORDS_SHA);
    const parsed = JSON.parse(file) as {
      overrides: Record<string, Record<string, { ref: string; sha256: string; sourceUrl: string; text: string }>>;
      declarations: Record<string, Record<string, unknown>>;
    };
    expect(Object.keys(parsed).sort()).toEqual(["declarations", "overrides"]);
    // exact identity set: the 9 original entries plus exactly the 19 platform
    // variants of the four shipped targets (no wildcard, no extra versions)
    const expectedOverrides = [
      "@ai-sdk/provider-utils",
      "@esbuild/darwin-arm64",
      "@iconify-json/lucide",
      "@libsql/client",
      "@libsql/core",
      "@libsql/darwin-arm64",
      "@libsql/isomorphic-ws",
      "@rolldown/binding-darwin-arm64",
      "@rollup/rollup-darwin-arm64",
      ...PLATFORM_FAMILIES.flatMap((f) => f.add.map((e) => e[0])),
    ].sort();
    expect(Object.keys(parsed.overrides).sort()).toEqual(expectedOverrides);
    // every family pin carries its exact release-commit provenance and text hash;
    // every new platform variant reuses that pin byte-exactly (text and hash included)
    for (const fam of PLATFORM_FAMILIES) {
      const pin = parsed.overrides[fam.existing[0]]?.[fam.existing[1]];
      expect(pin?.ref).toBe(fam.ref);
      expect(pin?.sha256).toBe(fam.sha256);
      expect(pin?.sourceUrl).toBe(fam.sourceUrl);
      expect(sha256Text(pin?.text ?? "")).toBe(fam.sha256);
      for (const [name, version] of fam.add) {
        expect(parsed.overrides[name]?.[version]).toEqual(pin);
      }
    }
    // declarations: promise-limit untouched, lzma exactly pinned with explicit absent author
    expect(Object.keys(parsed.declarations).sort()).toEqual(["@napi-rs/lzma-linux-x64-gnu", "promise-limit"]);
    expect(parsed.declarations["promise-limit"]["2.7.0"]).toEqual(PL_DECLARATION);
    expect(parsed.declarations["@napi-rs/lzma-linux-x64-gnu"]["1.5.1"]).toEqual(LZMA_DECLARATION);
    // the canonical MIT text embeds byte-exactly under its pinned hash; the
    // fixture tarball bytes pin the installed package.json hash
    expect(sha256Text(LZMA_MIT_TEXT)).toBe(LZMA_DECLARATION.standardLicense.sha256);
    expect(sha256Text(LZMA_INSTALLED_PKG_JSON)).toBe(LZMA_DECLARATION.installedPackageJsonSha256);
  });

  test("Linux/Windows platform identities fail on the old records and resolve on the exact new records", async () => {
    const root = makeFixture("platforms");
    try {
      // Synthetic install tree for the shipped-target platform identities
      // (macOS arm64 records already exist; these are the Linux x64/arm64 and
      // Windows x64 lock entries). Each package mirrors the pinned registry
      // tarball shape: package.json + README, NO conventional notice file.
      const ids: Array<[string, string, string]> = [
        ...PLATFORM_FAMILIES.flatMap((f) => f.add.map(([name, version]) => [name, version, f.homepage] as [string, string, string])),
        ["@napi-rs/lzma-linux-x64-gnu", "1.5.1", "git+https://github.com/Brooooooklyn/lzma.git"],
      ];
      const rows: Record<string, unknown> = { MIT: [] };
      for (const [name, version, homepage] of ids) {
        const pkg = JSON.stringify({ name, version, license: "MIT", homepage });
        writeFixtureFile(root, `${bunStoreRelPath(`${name.replace("/", "+")}@${version}`, name)}/package.json`, pkg);
        writeFixtureFile(root, `${bunStoreRelPath(`${name.replace("/", "+")}@${version}`, name)}/README.md`, "readme only");
        (rows.MIT as unknown[]).push({ name, versions: [version], paths: [bunStorePath(root, `${name.replace("/", "+")}@${version}`, name)], license: "MIT", homepage });
      }
      // lzma gets the EXACT installed package.json bytes (the declaration pins their sha)
      writeFixtureFile(root, `${bunStoreRelPath("@napi-rs+lzma-linux-x64-gnu@1.5.1", "@napi-rs/lzma-linux-x64-gnu")}/package.json`, LZMA_INSTALLED_PKG_JSON);
      const file = readFileSync(new URL("../licenses/npm-notice-overrides.json", import.meta.url), "utf8");
      const records = JSON.parse(file) as { overrides: Record<string, Record<string, unknown>>; declarations: Record<string, Record<string, unknown>> };

      // OLD records (pre-fix HEAD): strip exactly the new platform entries.
      const old = JSON.parse(JSON.stringify(records)) as typeof records;
      for (const fam of PLATFORM_FAMILIES) for (const [name] of fam.add) delete old.overrides[name];
      delete old.declarations["@napi-rs/lzma-linux-x64-gnu"];

      // red: on the old records every platform identity is a missing-notice
      const err = await expectNpmError(build(root, { rows: rows as never, records: old }));
      expect(err.code).toBe("missing-notice");
      for (const [name, version] of ids) expect(err.message, `${name}@${version}`).toContain(`${name}@${version}`);
      expect(err.message).toContain("primary source (declared): git+https://github.com/Brooooooklyn/lzma.git");

      // green: on the exact new records every identity resolves with its exact provenance
      const { packages, markdown, inventoryJson } = await build(root, { rows: rows as never, records });
      const inv = JSON.parse(inventoryJson) as { inputs: { records: { overrideEntries: number; declarationEntries: number } }; declarationOnlyCount: number };
      expect(inv.inputs.records.overrideEntries).toBe(28);
      expect(inv.inputs.records.declarationEntries).toBe(2);
      expect(inv.declarationOnlyCount).toBe(1);
      for (const fam of PLATFORM_FAMILIES) {
        const pin = JSON.parse(file).overrides[fam.existing[0]][fam.existing[1]];
        for (const [name, version] of fam.add) {
          const pkg = packages.find((p: { name: string; version: string }) => p.name === name && p.version === version);
          expect(pkg?.noticeSource, name).toBe("upstream-override");
          expect(pkg?.override).toEqual({ sourceUrl: fam.sourceUrl, ref: fam.ref, sha256: fam.sha256 });
          expect(markdown).toContain(pin.text);
        }
      }
      // lzma resolves as a separately labelled declaration-only record, never as an upstream override
      const lzma = packages.find((p: { name: string }) => p.name === "@napi-rs/lzma-linux-x64-gnu");
      expect(lzma?.noticeSource).toBe("declaration-only");
      const lzmaSection = (() => {
        const start = markdown.indexOf("## `@napi-rs/lzma-linux-x64-gnu@1.5.1`");
        expect(start).toBeGreaterThanOrEqual(0);
        const end = markdown.indexOf("\n## `", start + 1);
        return markdown.slice(start, end === -1 ? undefined : end);
      })();
      expect(lzmaSection).toContain("NOT an upstream-supplied original notice");
      expect(lzmaSection).toContain("- Author: not supplied by the upstream package metadata (absent in the installed package.json; no holder is invented or asserted)");
      expect(lzmaSection).not.toContain("preserved verbatim — not an asserted copyright notice): null");
      expect(lzmaSection).toContain("Copyright (c) <year> <copyright holders>");
      expect(lzmaSection).toContain("578e2a50ae69cd627c2953f8fa677efbf89f3087efeafff2db65aa31b81dc136");
      expect(lzmaSection).toContain("d615b8ec8caf958b01d90528894c24b45a1c22f6");
      expect(lzmaSection).toContain("f164df92d83e095f195d628b1a68a141ae2eb638");
      expect(lzmaSection).not.toMatch(/\(c\)\s*20\d{2}/i);
      expect(markdown).toContain("Declaration-only resolutions: 1");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("declaration author: explicit null resolves proven-absent metadata; missing/empty/wrong-type rejected; null never matches an installed author", async () => {
    const base = (installedSha: string) => ({
      author: null,
      declaredLicense: "MIT",
      installedPackageJsonSha256: installedSha,
      label: "Declaration-only resolution. The upstream package declares the MIT license, but upstream distributes no copyright/license text for this package. The standard license text below is the canonical MIT text (SPDX License List Data) referenced by that declaration, NOT an upstream-supplied original notice. No copyright year or holder is invented or asserted.",
      limitations: ["Upstream distributes no copyright/license text for this package (fixture).", "The author field is explicitly null: the installed package.json supplies no author metadata."],
      repository: "git+https://github.com/fixture/lzma.git",
      standardLicense: {
        identifier: "MIT",
        provenance: "SPDX License List Data v3.29.0, text/MIT.txt",
        provenanceRef: "31ba1a50e5397e00a304dbadc76531740e89ee48",
        provenanceSourceUrl: "https://raw.githubusercontent.com/spdx/license-list-data/31ba1a50e5397e00a304dbadc76531740e89ee48/text/MIT.txt",
        sha256: sha256Text(LZMA_MIT_TEXT),
      },
      text: LZMA_MIT_TEXT,
      upstreamCommit: "a".repeat(40),
      upstreamPackageJsonSha256: "b".repeat(64),
      upstreamRef: "c".repeat(40),
      upstreamSourceUrl: "https://raw.githubusercontent.com/fixture/lzma/a/package.json",
    });

    // (a) author:null + an installed package.json with NO author field resolves (this case
    // fails on the old non-nullable schema with invalid-declaration)
    const root = makeFixture("authnull");
    try {
      const pkgJson = JSON.stringify({ name: "auth-null", version: "1.0.0", license: "MIT" });
      writeFixtureFile(root, `${bunStoreRelPath("auth-null@1.0.0", "auth-null")}/package.json`, pkgJson);
      const rows = { MIT: [{ name: "auth-null", versions: ["1.0.0"], paths: [bunStorePath(root, "auth-null@1.0.0", "auth-null")], license: "MIT" }] };
      const { packages, markdown } = await build(root, {
        rows: rows as never,
        records: { declarations: { "auth-null": { "1.0.0": base(sha256Text(pkgJson)) } } },
      });
      expect(packages[0]?.noticeSource).toBe("declaration-only");
      expect(markdown).toContain("- Author: not supplied by the upstream package metadata (absent in the installed package.json; no holder is invented or asserted)");
      expect(markdown).not.toContain("): null");

      // (b) an installed package.json WITH a real author cannot match a null declaration,
      // even when the declaration's hash pins exactly that installed metadata
      const realPkgJson = JSON.stringify({ name: "auth-real", version: "1.0.0", license: "MIT", author: "Real Author <real@example.com>" });
      writeFixtureFile(root, `${bunStoreRelPath("auth-real@1.0.0", "auth-real")}/package.json`, realPkgJson);
      const rowsReal = { MIT: [{ name: "auth-real", versions: ["1.0.0"], paths: [bunStorePath(root, "auth-real@1.0.0", "auth-real")], license: "MIT", author: "Real Author <real@example.com>" }] };
      const errM = await expectNpmError(
        build(root, { rows: rowsReal as never, records: { declarations: { "auth-real": { "1.0.0": base(sha256Text(realPkgJson)) } } } }),
      );
      expect(errM.code).toBe("declaration-mismatch");
      expect(errM.message).toContain("auth-real@1.0.0");
      expect(errM.message).toContain("Real Author <real@example.com>");

      // (c) author key: missing, empty string, number, object or array stay invalid
      for (const [label, mutate] of [
        ["missing", (d: Record<string, unknown>) => delete d.author],
        ["empty-string", (d: Record<string, unknown>) => (d.author = "")],
        ["number", (d: Record<string, unknown>) => (d.author = 123)],
        ["object", (d: Record<string, unknown>) => (d.author = { name: "Real Author <real@example.com>" })],
        ["array", (d: Record<string, unknown>) => (d.author = ["Real Author"])]
      ] as Array<[string, (d: Record<string, unknown>) => void]>) {
        const bad = base(sha256Text(pkgJson)) as Record<string, unknown>;
        mutate(bad);
        const errI = await expectNpmError(
          build(root, { rows: { MIT: [{ name: "auth-null", versions: ["1.0.0"], paths: [bunStorePath(root, "auth-null@1.0.0", "auth-null")], license: "MIT" }] } as never, records: { declarations: { "auth-null": { "1.0.0": bad } } } }),
        );
        expect(errI.code, label).toBe("invalid-declaration");
        expect(errI.message, label).toContain("auth-null@1.0.0");
        expect(errI.message, label).toContain("author");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails with bad-encoding on invalid-UTF-8 notice text, naming package and file", async () => {
    const root = makeFixture("badutf");
    try {
      const rel = bunStoreRelPath("badutf@1.0.0", "badutf");
      writeFixtureFile(root, `${rel}/package.json`, JSON.stringify({ name: "badutf", version: "1.0.0" }));
      writeFileSync(join(root, rel, "LICENSE"), Buffer.from([0xff, 0xfe, 0xfd, 0x4d, 0x49, 0x54]));
      const err = await expectNpmError(
        build(root, {
          rows: { MIT: [{ name: "badutf", versions: ["1.0.0"], paths: [bunStorePath(root, "badutf@1.0.0", "badutf")], license: "MIT" }] },
          records: {},
        }),
      );
      expect(err.code).toBe("bad-encoding");
      expect(err.message).toContain("badutf@1.0.0");
      expect(err.message).toContain("LICENSE");
      expect(err.message).toContain("invalid UTF-8");
      expect(err.message.length).toBeLessThan(300); // stable and bounded: no content dump
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("keeps multi-byte UTF-8 notice text byte-exact (no substitution, exact hashes)", async () => {
    const root = makeFixture("unicode");
    try {
      const uni = "Café — 日本語 © 2020 Unified Widgets. Copyright (c) 2020 Unified Widgets. All rights reserved, full prose.";
      const rel = bunStoreRelPath("uni-pkg@1.0.0", "uni-pkg");
      writeFixtureFile(root, `${rel}/package.json`, JSON.stringify({ name: "uni-pkg", version: "1.0.0" }));
      writeFixtureFile(root, `${rel}/LICENSE`, uni);
      const { packages, markdown } = await build(root, {
        rows: { MIT: [{ name: "uni-pkg", versions: ["1.0.0"], paths: [bunStorePath(root, "uni-pkg@1.0.0", "uni-pkg")], license: "MIT" }] },
        records: {},
      });
      const pkg = packages.find((p) => p.name === "uni-pkg");
      expect(pkg?.noticeFiles[0]?.sha256).toBe(sha256Text(uni));
      expect(pkg?.noticeFiles[0]?.bytes).toBe(Buffer.byteLength(uni, "utf8"));
      const section = sectionOf(markdown, "uni-pkg@1.0.0");
      expect(section).toContain(uni);
      expect(markdown).not.toContain("\uFFFD");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("enforces the 1 MiB notice-file bound: exact bound embeds, one byte over fails", async () => {
    const root = makeFixture("big");
    try {
      const exact = "b".repeat(1024 * 1024);
      const rel1 = bunStoreRelPath("big1@1.0.0", "big1");
      writeFixtureFile(root, `${rel1}/package.json`, JSON.stringify({ name: "big1", version: "1.0.0" }));
      writeFileSync(join(root, rel1, "LICENSE"), exact);
      const { packages } = await build(root, {
        rows: { MIT: [{ name: "big1", versions: ["1.0.0"], paths: [bunStorePath(root, "big1@1.0.0", "big1")], license: "MIT" }] },
        records: {},
      });
      expect(packages[0]?.noticeFiles[0]?.bytes).toBe(1024 * 1024);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    const root2 = makeFixture("bigger");
    try {
      const over = "b".repeat(1024 * 1024 + 1);
      const rel2 = bunStoreRelPath("big2@1.0.0", "big2");
      writeFixtureFile(root2, `${rel2}/package.json`, JSON.stringify({ name: "big2", version: "1.0.0" }));
      writeFileSync(join(root2, rel2, "LICENSE"), over);
      const err = await expectNpmError(
        build(root2, {
          rows: { MIT: [{ name: "big2", versions: ["1.0.0"], paths: [bunStorePath(root2, "big2@1.0.0", "big2")], license: "MIT" }] },
          records: {},
        }),
      );
      expect(err.code).toBe("file-too-large");
      expect(err.message).toContain("big2@1.0.0");
      expect(err.message).toContain(String(1024 * 1024));
    } finally {
      rmSync(root2, { recursive: true, force: true });
    }
  });
});
