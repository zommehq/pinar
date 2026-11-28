import { describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FIXED_RUNTIME,
  NativeNoticesError,
  REQUIRED_BUNDLED,
  buildInventory,
  generate,
  hutchElectrobunVersion,
  isPinnedSourceUrl,
  looksLikeFullNotice,
  sha256hex,
  validateRegistry,
} from "./native-notices.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(here);
const registryPath = join(repoRoot, "licenses", "native-notices.json");
const registry = JSON.parse(readFileSync(registryPath, "utf8"));
const hutchConfig = readFileSync(join(repoRoot, "apps", "tray", "hutch.config.ts"), "utf8");
const byId = Object.fromEntries(registry.components.map((c) => [c.id, c]));

function loadRegistry() {
  return JSON.parse(readFileSync(registryPath, "utf8"));
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "native-notices-test-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Independent byte fixtures. These constants were recorded from ACTUAL byte
 * reads of the fetched upstream files during the amend1 task (shasum over
 * the raw cache bytes), NOT transcribed from the registry:
 *
 *   WebKit COPYING.LIB @ 0f966e81…: 25,584 raw bytes, sha256
 *     5094ecb9c9dcd0eadc34f3c11511d9b5535063032bc150164ecd1a5d5a445547
 *     (matches the scout/brief value; original trailing newline present).
 *   The previously-trimmed 25,583-byte variant hashed 409efcdd… — that
 *     trimmed value must NOT appear as the notice hash (regression guard
 *     for the amend1 "trimmed bytes" defect).
 *   zig-bsdiff LICENSE @ v0.1.26: 1,085 raw bytes, sha256
 *     232fc1a8f657d2c803e5ca03be53d5e45a6b05957457fdfdbe1cff5d15cbe814
 *     (identical to the electrobun root MIT LICENSE 89501a31…, 1,084 B,
 *     plus one trailing newline; the trimmed variant hashed 89501a31…).
 *   Bun LICENSE.md @ bun-v1.4.0: 5,613 raw bytes, no trailing newline,
 *     sha256 b9caf52728691b4057e371232c221a132883198be2f3d2ddf92c90404c984b1a.
 *   Electrobun LICENSE @ v2.0.4: 1,084 raw bytes, ends "RE.", sha256
 *     89501a3146809de20e626255576d513ff89777d29a6f7e659d07be59b0ce2d91.
 */
const FIXTURES = {
  "webkit-jsc": {
    sha: "5094ecb9c9dcd0eadc34f3c11511d9b5535063032bc150164ecd1a5d5a445547",
    bytes: 25584,
    endsWith: "\n",
    trimmedSha: "409efcdd016bbdea4a6c357161ba31e0bf19cf1c37b9fb5742fb85aba6610c7c",
  },
  "zig-bsdiff": {
    sha: "232fc1a8f657d2c803e5ca03be53d5e45a6b05957457fdfdbe1cff5d15cbe814",
    bytes: 1085,
    endsWith: "\n",
    trimmedSha: "89501a3146809de20e626255576d513ff89777d29a6f7e659d07be59b0ce2d91",
  },
  bun: {
    sha: "b9caf52728691b4057e371232c221a132883198be2f3d2ddf92c90404c984b1a",
    bytes: 5613,
    endsWith: "",
  },
  electrobun: {
    sha: "89501a3146809de20e626255576d513ff89777d29a6f7e659d07be59b0ce2d91",
    bytes: 1084,
    endsWith: "RE.",
  },
};

describe("native-notices registry v2 — schema and completeness gate", () => {
  test("registry is schema v2 with the real component set and an honest gate", () => {
    expect(registry.schema).toBe("pinar/native-notices/2");
    const bundled = registry.components.filter((c) => c.status === "bundled");
    const declared = registry.components.filter((c) => c.status === "declared");
    const unresolved = registry.components.filter((c) => c.status === "unresolved");
    expect(bundled.length).toBe(51);
    expect(declared.length).toBe(3);
    expect(unresolved.length).toBe(0);
    expect(registry.excluded.length).toBe(4);
    expect(registry.provenance_limitations.length).toBe(6);
    // amend3: the gate is empty ONLY because the exact nine validated records
    // exist — no generic bypass, no relabel. complete is true and must agree
    // with the empty gate (refused otherwise).
    expect(registry.unresolved.length).toBe(0);
    expect(registry.complete).toBe(true);
  });

  test("runtime pins match the fixed pins and hutch.config.ts", () => {
    expect(registry.runtime_pins.bun.version).toBe(FIXED_RUNTIME.bun);
    expect(registry.runtime_pins.bun.commit).toBe(FIXED_RUNTIME.bunCommit);
    expect(registry.runtime_pins.webkit.commit).toBe(FIXED_RUNTIME.webkitCommit);
    expect(registry.runtime_pins.electrobun.version).toBe(FIXED_RUNTIME.electrobun);
    expect(hutchElectrobunVersion(hutchConfig)).toBe(FIXED_RUNTIME.electrobun);
    expect(registry.runtime_pins.shipped_subdeps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "zig-bsdiff", version: "0.1.26" }),
        expect.objectContaining({ name: "zig-zstd", version: "0.1.9" }),
        expect.objectContaining({ name: "zig-asar", version: "0.2.8" }),
      ]),
    );
  });

  test("real registry passes full validation", () => {
    expect(validateRegistry(loadRegistry()).components.length).toBe(54);
  });
});

describe("native-notices registry v2 — exact bytes (independent fixtures)", () => {
  test.each(Object.entries(FIXTURES))(
    "%s notice keeps the raw upstream bytes (full length, trailing bytes, sha)",
    (id, fx) => {
      const c = byId[id];
      expect(c, `${id} present`).toBeTruthy();
      expect(c.status).toBe("bundled");
      // stored notice bytes == fixture byte count (original trailing bytes restored);
      // compare UTF-8 byte length, not string length (Bun LICENSE.md has multi-byte chars)
      expect(Buffer.byteLength(c.notice, "utf8")).toBe(fx.bytes);
      expect(c.notice_bytes).toBe(fx.bytes);
      if (fx.endsWith) {
        expect(c.notice.endsWith(fx.endsWith), `${id} trailing bytes`).toBe(true);
      }
      // stored sha == fixture sha recorded from the raw upstream bytes
      expect(c.notice_sha256).toBe(fx.sha);
      // independent recomputation from the stored bytes agrees
      expect(sha256hex(c.notice)).toBe(fx.sha);
      // whole-file: notice sha equals the raw source sha
      expect(c.source_sha256).toEqual([fx.sha]);
    },
  );

  test("amend1 regression: trimmed-byte hashes no longer appear as notice hashes", () => {
    // The trimmed (25,583 B) WebKit variant and the trimmed zig-bsdiff text
    // (== electrobun root LICENSE) must NOT be the stored notice hashes.
    expect(byId["webkit-jsc"].notice_sha256).not.toBe(FIXTURES["webkit-jsc"].trimmedSha);
    expect(byId["zig-bsdiff"].notice_sha256).not.toBe(FIXTURES["zig-bsdiff"].trimmedSha);
    // And the electrobun root LICENSE is still 1,084 B / 89501a31… (distinct
    // from zig-bsdiff's 1,085 B raw text).
    expect(byId.electrobun.notice_sha256).toBe(FIXTURES.electrobun.sha);
    expect(byId["zig-bsdiff"].notice_sha256).not.toBe(byId.electrobun.notice_sha256);
  });

  test("every bundled notice is full text and its sha256 is intact (package-carried components validated per-package)", () => {
    for (const c of registry.components) {
      if (c.status !== "bundled") continue;
      const packageCarried = Array.isArray(c.packages) && c.packages.length > 0;
      if (packageCarried) continue;
      expect(looksLikeFullNotice(c.notice), `${c.id} notice substance`).toBe(true);
      expect(c.notice_sha256, `${c.id} sha match`).toBe(sha256hex(c.notice));
      if (!c.extraction) {
        expect(c.notice_sha256, `${c.id} whole-file raw-byte equality`).toBe(c.source_sha256[0]);
      }
    }
  });

  test("bundled source URLs are pinned (commit sha / version tag / documented limitation), never floating", () => {
    for (const c of registry.components) {
      if (c.status !== "bundled") continue;
      expect(
        isPinnedSourceUrl(c.source_url, c.pin_limitation === true),
        `${c.id} pinned: ${c.source_url}`,
      ).toBe(true);
    }
    expect(isPinnedSourceUrl("https://github.com/x/y/blob/main/LICENSE")).toBe(false);
    expect(isPinnedSourceUrl("https://github.com/x/y/blob/master/LICENSE")).toBe(false);
  });
});

describe("native-notices registry v2 — extractions and root dispositions", () => {
  test("bsdiff-original is a resolved BSD-2-Clause grant with complete headers from both pinned sources", () => {
    const c = byId["bsdiff-original"];
    expect(c.status).toBe("bundled");
    expect(c.license_branch).toBe("BSD-2-Clause");
    // complete copyright + conditions + disclaimer from BOTH actual headers
    expect(c.notice).toContain("Copyright 2003-2005, 2012 Colin Percival");
    expect(c.notice).toContain("Copyright 2003-2005 Colin Percival");
    expect(c.notice).toContain("Redistribution and use in source and binary forms");
    expect(c.notice).toContain("POSSIBILITY OF SUCH DAMAGE");
    // precise extraction: two source files with full-file raw hashes + line ranges
    expect(c.extraction.method).toBe("source-header");
    expect(c.extraction.files.length).toBe(2);
    expect(c.extraction.files.map((f) => f.file).sort()).toEqual([
      "bsdiff/bsdiff.c",
      "bspatch/bspatch.c",
    ]);
    for (const f of c.extraction.files) {
      expect(f.lines).toBe("1-25");
      expect(/^[a-f0-9]{64}$/.test(f.sha256)).toBe(true);
    }
    expect(c.source_sha256).toEqual(c.extraction.files.map((f) => f.sha256));
    // the extracted notice is NOT the full-file hash (by design, recorded)
    expect(c.notice_sha256).not.toBe(c.source_sha256[0]);
    expect(c.notice).toContain("valid license grants");
  });

  test("uucode is resolved with the full MIT copyright and a documented pin limitation", () => {
    const c = byId.uucode;
    expect(c.status).toBe("bundled");
    expect(c.pin_limitation).toBe(true);
    expect(c.source_url).toContain("jacobsandlund/uucode");
    expect(c.notice).toContain("Copyright (c) 2026 Jacob Sandlund");
    expect(c.notice).toContain("Permission is hereby granted");
    expect(c.notes).toContain("FULL pinned Bun tree");
  });

  test("zig-asar: root-authorized declared resolution with labelled README declaration + separately-labelled canonical MIT (no copyright asserted)", () => {
    const c = byId["zig-asar"];
    expect(c.status).toBe("declared");
    expect(c.declaration).toBe("## License\n\nMIT");
    expect(c.legal_disposition).toContain("root legal disposition (2026-11-09, amend2)");
    expect(c.legal_disposition).toContain("no copyright asserted");
    // canonical MIT standard text attached separately-labelled, sha-verified, pinned singular path
    expect(c.canonical_license_sha256).toBe("b05785f9f18e6716bab63424b11454513b9943a222595b70411009202fc592b5");
    expect(sha256hex(c.canonical_license_text)).toBe(c.canonical_license_sha256);
    expect(c.canonical_license_text).toContain("Copyright (c) <year> <copyright holders>");
    expect(c.canonical_license_source_url).toBe("https://raw.githubusercontent.com/spdx/license-list-data/31ba1a50e5397e00a304dbadc76531740e89ee48/text/MIT.txt");
    // exact README hash (component level) + artifact self-attestation, labelled
    expect(c.readme_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(c.artifact.sha256_self_attested).toBe(
      "10e80cae545ef34b7061e2b6a3d074e1a2fbec89d26dc3a9445e58a2bb7b43de",
    );
    expect(c.artifact.attestation).toContain("self-attested");
    // declaration is labelled; no notice stored, no gap/next_step (resolved)
    expect(c.notice).toBeUndefined();
    expect(c.gap).toBeUndefined();
    expect(c.next_step).toBeUndefined();
  });

  test("bun-mit-standard: root-authorized declared resolution (Bun own-code declaration + canonical MIT text)", () => {
    const c = byId["bun-mit-standard"];
    expect(c.status).toBe("declared");
    expect(c.declaration).toContain("Bun itself is MIT-licensed");
    expect(c.legal_disposition).toContain("root legal disposition (2026-11-09, amend2)");
    expect(c.legal_disposition).toContain("no asserted copyright");
    expect(c.canonical_license_sha256).toBe("b05785f9f18e6716bab63424b11454513b9943a222595b70411009202fc592b5");
    expect(sha256hex(c.canonical_license_text)).toBe(c.canonical_license_sha256);
    expect(c.canonical_license_text).toContain("Copyright (c) <year> <copyright holders>");
    expect(c.canonical_license_source_url).toContain("/text/MIT.txt");
    expect(c.evidence.some((e) => e.includes("21,615 members"))).toBe(true);
    expect(c.gap).toBeUndefined();
    expect(c.next_step).toBeUndefined();
  });

  test("icu-78: RESOLVED in amend2 — full Unicode License V3 at tag release-78.3 per pinned WebKit build-icu.ps1:32", () => {
    const c = byId["icu-78"];
    expect(c.status).toBe("bundled");
    // raw-byte fixture (recorded from the actual fetch of the tag file)
    expect(c.source_sha256[0]).toBe("e55522d81edc687a341a4411e0776e54ca654e90147f354a90458aaced4116af");
    expect(c.notice_sha256).toBe("e55522d81edc687a341a4411e0776e54ca654e90147f354a90458aaced4116af");
    expect(Buffer.byteLength(c.notice, "utf8")).toBe(27718);
    expect(c.notice).toContain("UNICODE LICENSE V3");
    expect(c.notice).toContain("Copyright \u00a9 2016-2025 Unicode, Inc.");
    expect(c.source_url).toBe("https://raw.githubusercontent.com/unicode-org/icu/release-78.3/LICENSE");
    expect(c.source_ref).toContain("release-78.3");
    // pin evidence from the root public WebKit checkout (file sha + exact line)
    expect(c.evidence.some((e) => e.includes("d860eada100775972ba93f2033b77a0bc581b3cdf19d403d60f08013ea9c8ce4"))).toBe(true);
    expect(c.evidence.some((e) => e.includes("icu4c-78.3-sources.tgz"))).toBe(true);
    // platform scope retained (macOS system icucore not redistributed)
    expect(c.notes).toContain("SYSTEM icucore");
    expect(c.gap).toBeUndefined();
  });

  test("zig-stdlib-mit: RESOLVED in amend2 — Zig 0.17.0 LICENSE from the official ziglang.org archive (conservative inclusion)", () => {
    const c = byId["zig-stdlib-mit"];
    expect(c.status).toBe("bundled");
    // raw-byte fixture (recorded from the bounded archive-member extraction)
    expect(c.notice_sha256).toBe("5c537d6853e005298a285d508cff9ac7192cea23576c840d485b2b586a7ff177");
    expect(Buffer.byteLength(c.notice, "utf8")).toBe(1080);
    expect(c.notice).toContain("The MIT License (Expat)");
    expect(c.notice).toContain("Copyright (c) Zig contributors");
    // extraction from the official archive, full-archive raw hash recorded
    expect(c.extraction.method).toBe("archive-member");
    expect(c.extraction.files[0].lines).toBe("1-21");
    expect(c.source_sha256).toEqual(["b6c7f1728f043700d6529bac980800792f824256a9d2f1839b3d62beed0b8abd"]);
    expect(c.source_url).toBe("https://ziglang.org/download/0.17.0/zig-0.17.0.tar.xz");
    expect(c.evidence.some((e) => e.includes("conservatively"))).toBe(true);
    expect(c.notes).toContain("labelled limitation");
  });

  test("provenance limitations are recorded and do not block completeness (incl. sidecars as self-attested)", () => {
    const ids = registry.provenance_limitations.map((l) => l.id).sort();
    expect(ids).toEqual(
      [
        "acorn-vendored-minified",
        "domain-browser-license-claim",
        "libbase64-revision",
        "uucode-pin",
        "windows-linux-provenance",
        "zig-artifact-sidecars",
      ].sort(),
    );
    const sidecar = registry.provenance_limitations.find((l) => l.id === "zig-artifact-sidecars");
    expect(sidecar.text).toContain("SELF-ATTESTED");
    expect(sidecar.text).toContain("does not block notice completeness");
    // the gate list does NOT contain the sidecar item (it is a limitation, not a missing notice)
    expect(registry.unresolved.map((u) => u.component)).not.toContain("zig-artifact-sidecars");
  });

  test("excluded components carry evidence + platform scope and need no license texts", () => {
    for (const x of registry.excluded) {
      expect(x.evidence.length).toBeGreaterThanOrEqual(20);
      expect(x.platform_scope.length).toBeGreaterThanOrEqual(3);
      expect(x.license_text_required).toBe(false);
    }
    const toolchain = registry.excluded.find((x) => x.id === "toolchain");
    // root disposition: compiler exclusion does NOT cover the stdlib question
    expect(toolchain.platform_scope).toContain("zig-stdlib-mit");
  });
});

describe("native-notices registry v2 — polyfills with real per-package text", () => {
  const EXPECTED = {
    assert: "2.1.0",
    "browserify-zlib": "0.2.0",
    buffer: "5.0.5",
    "crypto-browserify": "3.12.1",
    "domain-browser": "4.23.0",
    events: "3.3.0",
    "https-browserify": "1.0.0",
    process: "0.11.10",
    punycode: "2.3.1",
    "querystring-es3": "1.0.0-0",
    "react-refresh": "0.17.0",
    "readable-stream": "4.7.0",
    "stream-http": "3.2.0",
    string_decoder: "1.3.0",
    util: "0.12.5",
  };

  test("all 15 top-level polyfills carry real (copyright-bearing) license text at the resolved versions", () => {
    for (const [name, version] of Object.entries(EXPECTED)) {
      const c = byId[`bun-polyfill-${name}`];
      expect(c, `${name} present`).toBeTruthy();
      expect(c.status).toBe("bundled");
      expect(c.version).toBe(version);
      expect(c.provenance.resolved_version).toBe(version);
      expect(c.provenance.repo).toContain("github.com");
      // real text, not generic boilerplate: a copyright line or real license body
      expect(/copyright/i.test(c.notice), `${name} copyright substance`).toBe(true);
      expect(c.notice.length).toBeGreaterThan(500);
      expect(c.source_sha256[0]).toBe(c.notice_sha256);
    }
    // the actual domain-browser@4.23.0 license is Artistic-2.0 (Bun's table says MIT; real text wins)
    expect(byId["bun-polyfill-domain-browser"].license_branch).toBe("Artistic-2.0");
    expect(byId["bun-polyfill-domain-browser"].notice).toContain("Artistic");
    expect(byId["bun-polyfill-domain-browser"].notes).toContain("Artistic-2.0");
    // npm-tarball channel carries the publisher sha1
    for (const name of ["https-browserify", "process", "punycode", "querystring-es3", "react-refresh"]) {
      const p = byId[`bun-polyfill-${name}`].provenance.text_source;
      expect(p.channel).toBe("npm-tarball");
      expect(/^[a-f0-9]{40}$/.test(p.tarball_sha1), `${name} tarball sha1`).toBe(true);
    }
  });

  test("acorn/acorn-walk: in-tree vendored from Node.js v26.3.0 deps, version 8.16.0, sha-verified tarball text", () => {
    const c = byId["bun-polyfill-acorn"];
    expect(c.status).toBe("bundled");
    expect(c.version).toContain("8.16.0");
    expect(c.provenance.resolved_version).toBe("8.16.0");
    expect(c.provenance.text_source.tarball_sha1).toBe("4ce79c89be40afe7afe8f3adb902a1f1ce9ac08a");
    expect(c.notice).toContain("Copyright (C) 2012-2022 by various contributors");
    expect(c.notes).toContain("Node.js v26.3.0");
    expect(c.notes).toContain("e3880055f6885dc584c0a77d284bd835d1959de80cc1134e350caccbfbb0dea4");
    expect(c.notes).toContain("62af3c9ee5b9676a8dbcddc05a16c2090f567e255aadd7c3a5d9a5919f461ea1");
  });

  test("the 8 in-tree fallback names are covered by Bun's own-code declaration (root disposition, not 8 fabricated upstream licenses)", () => {
    const c = byId["bun-polyfill-in-tree"];
    expect(c.status).toBe("declared");
    expect(c.legal_disposition).toContain("root legal disposition (2026-11-09, amend2)");
    expect(c.legal_disposition).toContain("NOT 8 fabricated upstream licenses");
    expect(c.legal_disposition).toContain("bun-mit-standard");
    expect(c.names).toEqual(
      expect.arrayContaining([
        "os-browserify", "path-browserify", "url", "vm-browserify",
        "constants-browserify", "timers-browserify", "tty-browserify", "stream-browserify",
      ]),
    );
    expect(c.names.length).toBe(8);
    expect(c.gap).toBeUndefined();
  });

  test("transitive polyfill packages: 80/80 full-original records (71 license files + 9 verbatim README sections with actual copyright lines)", () => {
    const c = byId["bun-polyfill-transitive"];
    expect(c.status).toBe("bundled");
    expect(c.notice).toBeNull(); // notices carried per-package
    expect(c.source_sha256).toEqual(["f2694f1fbc8689075bf005d90cecaeb393967cf96b735a8315198144278ea11d"]);
    const list = c.transitive_packages;
    expect(list.length).toBe(80);
    const pkgs = c.packages;
    expect(pkgs.length).toBe(80);
    // distinct per-package category: every record is full-original (no declaration fallback used)
    for (const p of pkgs) {
      expect(p.record_type, `${p.name}@${p.version} record_type`).toBe("full-original");
      expect(p.lock_integrity_ok, `${p.name}@${p.version} lock integrity`).toBe(true);
      expect(p.sha1_ok).toBe(true);
      expect(p.sha512_ok).toBe(true);
      expect(p.tarball_url).toContain("registry.npmjs.org");
      expect(/^[a-f0-9]{40}$/.test(p.shasum)).toBe(true);
      expect(/^sha512-[A-Za-z0-9+/=]+$/.test(p.integrity)).toBe(true);
      expect(looksLikeFullNotice(p.notice), `${p.name}@${p.version} substance`).toBe(true);
      expect(p.notice_sha256).toBe(sha256hex(p.notice));
    }
    // the exact nine: verbatim README LICENSE sections with the actual copyright lines
    const NINE = {
      "asn1.js@4.10.1": { sha: "ae3ae0d1d0eb42b7d7a1f61a3c9d853619716d5d4c72453bd09ec9cb51e08e8a", lines: "77-100", readme: "d370e2963b49b85d9a321d5c9973c372f0d212e87ba10009ab2c78683fb0cec3", copyright: "Copyright Fedor Indutny, 2013." },
      "brorand@1.1.0": { sha: "f6ea0899d4a65578f4be7e01b61fa2ffb08268ca06571f4f53d8a82025179982", lines: "3-26", readme: "d506a235e27d2912c7c93be50beaaffaa9cd11e5c3852acc08362005108b61dc", copyright: "Copyright Fedor Indutny, 2014." },
      "des.js@1.1.0": { sha: "444326049d335af6eec2a4e04cca7326efecb155832ab51236699ef8f3480554", lines: "3-26", readme: "7bd8e5c11d17eac3766b25d421e158cdb7bacb0bcc520ac4a614520b7fd56c08", copyright: "Copyright Fedor Indutny, 2015." },
      "elliptic@6.6.1": { sha: "f6ea0899d4a65578f4be7e01b61fa2ffb08268ca06571f4f53d8a82025179982", lines: "209-232", readme: "361389f7c5c5e493c2af0e89333b4dce12cf6f4c8901b30f035475d2c0215473", copyright: "Copyright Fedor Indutny, 2014." },
      "hash.js@1.1.7": { sha: "f6ea0899d4a65578f4be7e01b61fa2ffb08268ca06571f4f53d8a82025179982", lines: "25-48", readme: "5df660fe115c8ddcdb81c5d733c117b94abb706b91c26dac3ab7dc817dd9ba71", copyright: "Copyright Fedor Indutny, 2014." },
      "hmac-drbg@1.0.1": { sha: "35da5a7a6aceea5afbefafe0edf6ec3226201f7f8fc3c852cacddc768f41a058", lines: "23-46", readme: "31de905f4580f7a7f0eef6f2f09be85b261c64560bd072bc58d9b61ae225551f", copyright: "Copyright Fedor Indutny, 2017." },
      "isarray@1.0.0": { sha: "66aa9feab8bb39aceebd69f2a357015d57ceab486d3c7a19ff8d3d4110a6d101", lines: "38-60", readme: "ff138e683771b187f3629c383db72ee7d632009010a36d08e18e8d2a34222ec7", copyright: "Copyright (c) 2013 Julian Gruber" },
      "miller-rabin@4.0.1": { sha: "f6ea0899d4a65578f4be7e01b61fa2ffb08268ca06571f4f53d8a82025179982", lines: "3-26", readme: "cca039d99212195a60c68f10f717c22fb53089df8eefca0aaab77515e858019a", copyright: "Copyright Fedor Indutny, 2014." },
      "minimalistic-crypto-utils@1.0.1": { sha: "35da5a7a6aceea5afbefafe0edf6ec3226201f7f8fc3c852cacddc768f41a058", lines: "18-41", readme: "64608431631207282f74532d8b9eeda5cb42fced09c663f21e1462987270950c", copyright: "Copyright Fedor Indutny, 2017." },
    };
    for (const [spec, fx] of Object.entries(NINE)) {
      const p = pkgs.find((x) => `${x.name}@${x.version}` === spec);
      expect(p, `${spec} present`).toBeTruthy();
      expect(p.extraction, `${spec} extraction`).toBeTruthy();
      expect(p.extraction.method).toBe("readme-section");
      expect(p.extraction.lines).toBe(fx.lines);
      expect(p.extraction.readme_sha256).toBe(fx.readme);
      expect(p.notice_sha256).toBe(fx.sha);
      expect(p.notice).toContain(fx.copyright);
      expect(p.notice).toContain("Permission is hereby granted");
      expect(p.notice_bytes).toBeLessThanOrEqual(p.extraction.readme_bytes);
      expect(p.package_json_sha256).toMatch(/^[a-f0-9]{64}$/);
      // the real published repository (retraction of the abbreviated-metadata claim)
      expect(typeof p.repository).toBe("string");
      expect(p.repository.length).toBeGreaterThan(5);
    }
    // the remaining 71 came from publisher-tarball license files
    const withoutExtraction = pkgs.filter((p) => !p.extraction);
    expect(withoutExtraction.length).toBe(71);
    // none of the 15 resolved top-level names (nor acorn) appears in the transitive list
    const names = new Set(list.map((t) => t.name));
    for (const n of Object.keys(EXPECTED)) expect(names.has(n)).toBe(false);
    expect(names.has("acorn")).toBe(false);
    expect(c.evidence[0]).toContain("f2694f1fbc8689075bf005d90cecaeb393967cf96b735a8315198144278ea11d");
  });

  test("amend3 retraction + root rationale recorded on the transitive component", () => {
    const c = byId["bun-polyfill-transitive"];
    expect(c.notes).toContain("retracted");
    expect(c.notes).toContain("no published repo");
    expect(c.legal_disposition).toContain("root legal disposition (2026-11-09, amend3)");
    expect(c.legal_disposition).toContain("VERBATIM");
    expect(c.legal_disposition.toLowerCase()).toContain("no original notice is fabricated");
    expect(c.legal_disposition).toContain("b05785f9f18e6716bab63424b11454513b9943a222595b70411009202fc592b5");
    expect(c.legal_disposition).toContain("maintainer outreach (NOT authorized)");
    expect(c.gap).toBeUndefined();
    expect(c.next_step).toBeUndefined();
  });

  test("domain-browser@4.23.0: Artistic-2.0 retained with exact tarball URL+integrity and the §5 disposition (no unmodified claim)", () => {
    const c = byId["bun-polyfill-domain-browser"];
    expect(c.license_branch).toBe("Artistic-2.0");
    const ts = c.provenance.text_source;
    expect(ts.tarball_url).toBe("https://registry.npmjs.org/domain-browser/-/domain-browser-4.23.0.tgz");
    expect(ts.tarball_sha1).toBe("427ebb91efcb070f05cffdfb8a4e9a6c25f8c94b");
    expect(ts.tarball_integrity).toBe("sha512-ArzcM/II1wCCujdCNyQjXrAFwS4mrLh4C7DZWlaI8mdh7h3BfKdNd3bKXITfl2PT9FtfQqaGvhi1vPRQPimjGA==");
    expect(c.notes).toContain("Artistic-2.0 retained");
    expect(c.notes).toContain("NOT substituted by Bun's MIT table");
    expect(c.notes).toContain("no claim that Pinar changed");
    expect(c.notice).toContain("Artistic");
  });

  test("clap (Unlicense, in-tree) is a real bundled notice with byte-verified provenance", () => {
    const c = byId.clap;
    expect(c.status).toBe("bundled");
    expect(c.license_branch).toContain("Unlicense");
    expect(c.notice).toContain("free and unencumbered software released into the public domain");
    expect(c.notice_sha256).toBe(sha256hex(c.notice));
    expect(c.notes).toContain("d44cad3fc8a3ab2e59308af42b022d2401b3425b98ffde535bfc02387dac4771");
  });
});

describe("native-notices registry v2 — root-provided source archives", () => {
  test("archive evidence is recorded with verified member hashes and negative in-tree results", () => {
    const arch = registry.source_archives;
    expect(arch.archives.length).toBe(2);
    const bunArch = arch.archives.find((a) => a.file === "pinar-source-bun.tar.gz");
    expect(bunArch.sha256).toBe("d44cad3fc8a3ab2e59308af42b022d2401b3425b98ffde535bfc02387dac4771");
    expect(bunArch.verified_members.some((m) => m.includes("74153ebe4f8569012bfd67d6b958deb286f2f3f6"))).toBe(true);
    expect(bunArch.negative_results.some((m) => m.includes("no uucode"))).toBe(true);
    const tcc = arch.archives.find((a) => a.file === "pinar-source-tinycc.tar.gz");
    expect(tcc.sha256).toBe("50750680312923a59fdd36ae41f7091d8e35e51909d0e0b25b0b33ea9534bc08");
    expect(tcc.verified_members.some((m) => m.includes("512d2d21b6b3384ba64781abb0208a1b87740bc31e2df48e2b206ddb7e4d5779"))).toBe(true);
    // the tinycc component itself is byte-identical to both sources (raw fetch == archive)
    expect(byId.tinycc.notice_sha256).toBe("512d2d21b6b3384ba64781abb0208a1b87740bc31e2df48e2b206ddb7e4d5779");
  });
});

describe("native-notices generator v2", () => {
  test("generate() writes the three artifacts with a v2 inventory and honest gate", () => {
    withTempDir((dir) => {
      const paths = generate(repoRoot, dir);
      const inv = JSON.parse(readFileSync(paths["native-inventory.json"], "utf8"));
      expect(inv.schema).toBe("pinar/native-inventory/2");
      // amend3: the gate is empty and complete is true (validated specific records, not a bypass)
      expect(inv.complete).toBe(true);
      expect(inv.unresolved.length).toBe(0);
      expect(inv.counts).toEqual({
        components: 54,
        bundled: 51,
        declared: 3,
        unresolved_components: 0,
        excluded: 4,
        provenance_limitations: 6,
        unresolved_gate_entries: 0,
      });
      const trans = inv.components.find((c) => c.id === "bun-polyfill-transitive");
      expect(trans.status).toBe("bundled");
      expect(trans.packages.length).toBe(80);
      expect(trans.packages.filter((p) => p.record_type === "full-original").length).toBe(80);
      const isarray = trans.packages.find((p) => p.name === "isarray");
      expect(isarray.notice_sha256).toBe("66aa9feab8bb39aceebd69f2a357015d57ceab486d3c7a19ff8d3d4110a6d101");
      expect(isarray.extraction.lines).toBe("38-60");
      const md = readFileSync(paths["native-notices.md"], "utf8");
      expect(md).toContain("## Provenance limitations");
      expect(md).toContain("## Completeness gate — resolved");
      expect(md).toContain("complete = true");
      expect(md).toContain("Canonical license standard text");
      expect(md).toContain("full-original records from verbatim README LICENSE sections");
      expect(md).toContain("Copyright (c) 2013 Julian Gruber");
      expect(md).toContain("git@github.com:indutny/brorand");
      // every bundled component is rendered with its raw source sha
      for (const c of registry.components.filter((x) => x.status === "bundled")) {
        expect(md).toContain(`### ${c.name} —`);
        expect(md).toContain(c.source_sha256[0]);
      }
      const rel = readFileSync(paths.RELINKING, "utf8");
      expect(rel).toContain("complete = true");
      expect(rel.toLowerCase()).toContain("retracted");
      expect(rel).toContain("self-attested");
      // no absolute paths leaked
      for (const f of Object.values(paths)) {
        const text = readFileSync(f, "utf8");
        expect(/(?:\/Users\/|\/home\/|C:\\|D:\\)/.test(text), `absolute path in ${f}`).toBe(false);
      }
      // determinism: a second run is byte-identical
      const dir2 = mkdtempSync(join(tmpdir(), "native-notices-test-2-"));
      try {
        const paths2 = generate(repoRoot, dir2);
        for (const name of Object.keys(paths)) {
          expect(readFileSync(paths2[name], "utf8")).toBe(readFileSync(paths[name], "utf8"));
        }
      } finally {
        rmSync(dir2, { recursive: true, force: true });
      }
    });
  });

  test("refusal: notice hash drift", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "zstd");
    target.notice = target.notice + "\n[drift]";
    expect(() => validateRegistry(reg)).toThrow(/notice_sha256 drift/);
  });

  test("refusal: trimmed/normalized whole-file bytes (notice sha != raw source sha)", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "webkit-jsc");
    // simulate the amend1 defect: drop the original trailing byte
    target.notice = target.notice.replace(/\n$/, "");
    target.notice_bytes = target.notice.length;
    // the stored hash would match the trimmed bytes, so the whole-file
    // equality gate (not the sha re-check) is what catches this
    target.notice_sha256 = sha256hex(target.notice);
    expect(() => validateRegistry(reg)).toThrow(/whole-file notice must keep the raw source bytes/);
  });

  test("refusal: label-only notice", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "mimalloc");
    target.notice = "MIT";
    expect(() => validateRegistry(reg)).toThrow(/label-only/);
  });

  test("refusal: floating source ref without a documented pin limitation", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "brotli");
    target.source_url = "https://raw.githubusercontent.com/google/brotli/main/LICENSE";
    expect(() => validateRegistry(reg)).toThrow(/source_url is not pinned/);
  });

  test("refusal: missing required runtime component / required bundled core", () => {
    const reg = loadRegistry();
    reg.components = reg.components.filter((c) => c.id !== "bun");
    expect(() => validateRegistry(reg)).toThrow(/missing required runtime component/);
  });

  test("refusal: core shipped component downgraded from bundled", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "zig-zstd");
    target.status = "unresolved";
    target.gap = "made-up gap for the test";
    target.next_step = "made-up next step for the test";
    target.evidence = ["made-up evidence for the test, long enough"];
    expect(() => validateRegistry(reg)).toThrow(/must be present with status "bundled"/);
  });

  test("refusal: runtime pin drift (electrobun)", () => {
    const reg = loadRegistry();
    reg.runtime_pins.electrobun.version = "9.9.9";
    expect(() => validateRegistry(reg)).toThrow(/runtime_pins.electrobun/);
  });

  test("refusal: excluded entry without evidence", () => {
    const reg = loadRegistry();
    reg.excluded[0].evidence = "short";
    expect(() => validateRegistry(reg)).toThrow(/exclusion evidence/);
  });

  test("refusal: declared status without a root legal disposition", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "zig-asar");
    delete target.legal_disposition;
    expect(() => validateRegistry(reg)).toThrow(/root legal disposition/);
  });

  test("refusal: declared canonical-license sha drift", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "bun-mit-standard");
    target.canonical_license_text = target.canonical_license_text + " [drift]";
    expect(() => validateRegistry(reg)).toThrow(/canonical_license_sha256 drift/);
  });

  test("refusal: declared component must not carry gap/next_step", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "bun-polyfill-in-tree");
    target.gap = "stale gap text for the test";
    expect(() => validateRegistry(reg)).toThrow(/must not carry gap\/next_step/);
  });

  test("refusal: transitive package notice hash drift (hash/claim mismatch)", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "bun-polyfill-transitive");
    const p = target.packages.find((x) => x.name === "isarray");
    p.notice = p.notice + " [drift]";
    expect(() => validateRegistry(reg)).toThrow(/notice_sha256 drift \(hash\/claim mismatch refused\)/);
  });

  test("refusal: declared package record with a notice (copyright fabrication)", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "bun-polyfill-transitive");
    const p = target.packages.find((x) => x.name === "asn1.js");
    p.record_type = "declared";
    p.declaration_only = true;
    p.license_field = "MIT";
    // the notice stays -> a declared record must not carry one
    expect(() => validateRegistry(reg)).toThrow(/declared record must not carry a notice \(copyright fabrication refused\)/);
  });

  test("refusal: transitive package with an unknown version (not in the pinned lock list)", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "bun-polyfill-transitive");
    target.packages[0].version = "0.0.0";
    expect(() => validateRegistry(reg)).toThrow(/unknown name\/version refused/);
  });

  test("refusal: transitive package with an unknown record_type category", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "bun-polyfill-transitive");
    target.packages[0].record_type = "fabricated";
    expect(() => validateRegistry(reg)).toThrow(/unknown record_type/);
  });

  test("refusal: packages[] count short of the pinned lock list", () => {
    const reg = loadRegistry();
    const target = reg.components.find((c) => c.id === "bun-polyfill-transitive");
    target.packages = target.packages.slice(1);
    expect(() => validateRegistry(reg)).toThrow(/must equal the pinned lock list/);
  });

  test("completeness gate: complete must agree with the (now empty) gate list", () => {
    const reg = loadRegistry();
    expect(reg.complete).toBe(true);
    expect(reg.unresolved.length).toBe(0);
    // stored complete=false disagrees with the empty gate -> refusal
    reg.complete = false;
    expect(() => validateRegistry(reg)).toThrow(/disagrees with the gate/);
    // a phantom gap entry -> refused (unknown component or gate disagreement)
    const reg2 = loadRegistry();
    reg2.unresolved = [{ component: "made-up", gap: "phantom gap for the test", next_step: "made-up next step for the test", evidence: ["phantom evidence for the test"] }];
    expect(() => validateRegistry(reg2)).toThrow(/gate entry references unknown component|disagrees with the gate/);
    // the resolved inventory reports complete=true with an empty gate
    const inv = buildInventory(loadRegistry());
    expect(inv.complete).toBe(true);
    expect(inv.unresolved.length).toBe(0);
  });
});

describe("native-notices v2 — required bundled set", () => {
  test("REQUIRED_BUNDLED covers the core shipped set (zig-asar resolved by declared treatment)", () => {
    expect(REQUIRED_BUNDLED).toEqual([
      "bun",
      "webkit-jsc",
      "electrobun",
      "zig-bsdiff",
      "zig-zstd",
    ]);
    expect(byId["zig-asar"].status).toBe("declared");
  });
});

describe("native-notices amend2 — source archive evidence", () => {
  test("amend2 metadata recorded in the registry", () => {
    expect(registry.amendments.some((a) => a.startsWith("amend2 (2026-11-09)"))).toBe(true);
    const zigLim = registry.provenance_limitations.find((l) => l.id === "zig-artifact-sidecars");
    expect(zigLim.text).toContain("b6c7f1728f043700d6529bac980800792f824256a9d2f1839b3d62beed0b8abd");
  });

  test("amend3 metadata recorded in the registry (root disposition + retraction)", () => {
    expect(registry.amendments.some((a) => a.startsWith("amend3 (2026-11-09)"))).toBe(true);
    const c = byId["bun-polyfill-transitive"];
    expect(c.status).toBe("bundled");
    expect(c.packages.every((p) => p.record_type === "full-original")).toBe(true);
  });
});
