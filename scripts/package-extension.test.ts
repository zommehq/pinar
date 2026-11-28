import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { readZipDirectory, readZipEntry } from "../packages/shared/src/archive/stored-zip.ts";
import {
  DEVELOPMENT_EXTENSION_ID,
  DEVELOPMENT_EXTENSION_KEY,
  LOCAL_CLOUD_URL,
  resolveCloudUrl,
} from "../extension/environment.js";
import {
  OFFICIAL_EXTENSION_PUBLIC_KEY,
  collectExtensionEntries,
  extensionVersions,
  packageExtension,
  parseOptions,
  releaseManifest,
  validateEntryPaths,
  validateExtensionLegalMaterial,
  validateManifestFiles,
  validateReleaseTag,
} from "./package-extension.mjs";

const root = join(import.meta.dir, "..");
const OFFICIAL_EXTENSION_ID = "idpeaokdndjedekacfdfbilcolpholbo";

function chromeExtensionId(publicKey: string) {
  const digest = createHash("sha256").update(Buffer.from(publicKey, "base64")).digest();
  return [...digest.subarray(0, 16)]
    .map((byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15)))
    .join("");
}

function createPackagingFixture(rootDirectory: string, version: string, key?: string) {
  const extension = join(rootDirectory, "extension");
  mkdirSync(join(extension, "_locales"), { recursive: true });
  mkdirSync(join(extension, "dist"), { recursive: true });
  mkdirSync(join(extension, "icons"), { recursive: true });
  mkdirSync(join(rootDirectory, "apps/extension"), { recursive: true });
  const fixtureKey = arguments.length < 3 ? DEVELOPMENT_EXTENSION_KEY : key;
  writeFileSync(join(extension, "manifest.json"), JSON.stringify({
    background: { service_worker: "background.js" },
    ...(fixtureKey === undefined ? {} : { key: fixtureKey }),
    manifest_version: 3,
    options_ui: { page: "dist/options.html" },
    version,
  }));
  writeFileSync(join(extension, "background.js"), "// fixture service worker\n");
  writeFileSync(join(extension, "background.test.js"), "// excluded test fixture\n");
  writeFileSync(join(extension, "offscreen.html"), "<!doctype html><html></html>\n");
  writeFileSync(join(extension, "dist/options.html"), "<!doctype html><html></html>\n");
  writeFileSync(join(rootDirectory, "apps/extension/package.json"), JSON.stringify({ version }));
  createLegalStaging(rootDirectory);
  return rootDirectory;
}

// Stages a fixture legal package matching the canonical legal-manifest schema
// (pinar/software-legal, scope extension) with matching sizes and SHA-256.
const LEGAL_FIXTURE_FILES: Record<string, string> = {
  "EULA.md": "# Fixture EULA\nfixture end-user license text.\n",
  "LEGACY-LICENSE.txt": "fixture legacy license text.\n",
  "THIRD-PARTY-NOTICES.md": "# Fixture third-party notices\nfixture notices.\n",
  "npm-inventory.json": '{"packages":[],"generator":"fixture"}\n',
};

function createLegalStaging(rootDirectory: string, scope = "extension") {
  const legalDirectory = join(rootDirectory, "extension", "licenses");
  mkdirSync(legalDirectory, { recursive: true });
  const files = Object.entries(LEGAL_FIXTURE_FILES).map(([path, text]) => {
    const bytes = Buffer.from(text, "utf8");
    return { bytes: bytes.length, path, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  for (const [path, text] of Object.entries(LEGAL_FIXTURE_FILES)) writeFileSync(join(legalDirectory, path), text);
  writeFileSync(
    join(legalDirectory, "legal-manifest.json"),
    JSON.stringify({ files, generator: "pinar/software-legal", generatorVersion: "1", scope, note: "fixture" }, null, 2),
  );
  return legalDirectory;
}

describe("extension package", () => {
  test("collects the shared validated runtime file set", () => {
    const fixture = createPackagingFixture(mkdtempSync(join(tmpdir(), "pinar-extension-entries-")), "0.6.5");
    try {
      const entries = collectExtensionEntries(fixture);
      expect(entries).toContain("manifest.json");
      expect(entries).toContain("background.js");
      expect(entries).toContain("dist/options.html");
      // The staged legal package is part of the archive file set.
      expect(entries).toContain("licenses/EULA.md");
      expect(entries).toContain("licenses/LEGACY-LICENSE.txt");
      expect(entries).toContain("licenses/THIRD-PARTY-NOTICES.md");
      expect(entries).toContain("licenses/npm-inventory.json");
      expect(entries).toContain("licenses/legal-manifest.json");
      expect(entries.some((entry) => entry.endsWith(".test.js"))).toBe(false);
      expect(entries.some((entry) => entry.endsWith(".d.ts"))).toBe(false);
      expect(entries.some((entry) => entry.endsWith(".zip"))).toBe(false);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  test("requires manifest and package versions to match", () => {
    const fixture = mkdtempSync(join(tmpdir(), "pinar-extension-version-"));
    mkdirSync(join(fixture, "extension"), { recursive: true });
    mkdirSync(join(fixture, "apps/extension"), { recursive: true });
    writeFileSync(join(fixture, "extension/manifest.json"), JSON.stringify({ version: "0.5.0" }));
    writeFileSync(join(fixture, "apps/extension/package.json"), JSON.stringify({ version: "0.4.0" }));
    expect(() => extensionVersions(fixture)).toThrow("extension version mismatch");
  });

  test("the tracked source manifest is the development identity pinned to the local cloud", () => {
    const { manifest } = extensionVersions(root);
    expect(manifest.key).toBe(DEVELOPMENT_EXTENSION_KEY);
    expect(chromeExtensionId(manifest.key)).toBe(DEVELOPMENT_EXTENSION_ID);
    expect(resolveCloudUrl(manifest)).toBe(LOCAL_CLOUD_URL);
  });

  test("the official unpacked release key is pinned to the official extension ID", () => {
    expect(chromeExtensionId(OFFICIAL_EXTENSION_PUBLIC_KEY)).toBe(OFFICIAL_EXTENSION_ID);
  });

  test("strips the key for Store and pins the unpacked release to the official identity", () => {
    const { manifest } = extensionVersions(root);
    const store = releaseManifest(manifest);
    expect("key" in store).toBe(false);
    const unpacked = releaseManifest(manifest, { unpacked: true });
    expect(unpacked.key).toBe(OFFICIAL_EXTENSION_PUBLIC_KEY);
    expect(chromeExtensionId(unpacked.key)).toBe(OFFICIAL_EXTENSION_ID);
    expect(unpacked.version).toBe(manifest.version);
  });

  test("rejects missing, malformed, and unrecognized source keys without writing archives", async () => {
    const missingMessage = "source manifest.key is missing; the repository extension must carry the recognized development key";
    const unrecognizedMessage = "source manifest.key is not the recognized development key; refusing unrecognized key material";
    const invalidKeys = [
      { key: undefined, message: missingMessage },
      { key: "", message: missingMessage },
      { key: "not base64!", message: unrecognizedMessage },
      { key: "aGVsbG8=", message: unrecognizedMessage },
      // A real, well-formed key that is not the recognized development source key
      // (the official production key misplaced in the source manifest).
      { key: OFFICIAL_EXTENSION_PUBLIC_KEY, message: unrecognizedMessage },
    ];
    for (const { key, message } of invalidKeys) {
      for (const unpacked of [false, true]) {
        const fixture = mkdtempSync(join(tmpdir(), "pinar-extension-invalid-key-"));
        try {
          createPackagingFixture(fixture, "0.6.5", key);
          const archive = join(fixture, `extension/pinar-extension-0.6.5${unpacked ? "-unpacked" : "-chrome-web-store-upload"}.zip`);
          await expect(packageExtension({ rootDirectory: fixture, runBuild: false, unpacked }))
            .rejects.toThrow(message);
          expect(existsSync(archive)).toBe(false);
        } finally {
          rmSync(fixture, { recursive: true, force: true });
        }
      }
    }
  });

  test("creates reproducible archives with explicit Store upload and unpacked filenames", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pinar-extension-artifacts-"));
    try {
      const fixture = join(directory, "repo");
      const { manifest: sourceManifest, version } = extensionVersions(root);
      createPackagingFixture(fixture, version, sourceManifest.key);
      const { manifest } = extensionVersions(fixture);
      const store = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false });
      const unpacked = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false, unpacked: true });
      const storeAgain = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false });
      const unpackedAgain = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false, unpacked: true });
      const inspectArchive = async (path: string) => {
        const archive = new Blob([readFileSync(path)]);
        const directory = await readZipDirectory(archive);
        let manifest;
        for (const entry of directory) {
          const data = await readZipEntry(archive, entry);
          if (entry.name === "manifest.json") manifest = JSON.parse(new TextDecoder().decode(data));
        }
        return { entries: directory.map((entry) => entry.name), manifest };
      };
      const { entries: storeEntries, manifest: storeManifest } = await inspectArchive(store.outputPath);
      const { entries: unpackedEntries, manifest: unpackedManifest } = await inspectArchive(unpacked.outputPath);

      expect(storeEntries).toEqual(store.entries);
      expect(unpackedEntries).toEqual(unpacked.entries);
      expect(store.entries).toEqual(unpacked.entries);
      expect(store.outputPath).toBe(join(fixture, `extension/pinar-extension-${version}-chrome-web-store-upload.zip`));
      expect(unpacked.outputPath).toBe(join(fixture, `extension/pinar-extension-${version}-unpacked.zip`));
      expect(storeManifest.version).toBe(version);
      expect("key" in storeManifest).toBe(false);
      expect(unpackedManifest.version).toBe(version);
      expect(chromeExtensionId(sourceManifest.key)).toBe(DEVELOPMENT_EXTENSION_ID);
      expect(unpackedManifest.key).toBe(OFFICIAL_EXTENSION_PUBLIC_KEY);
      expect(chromeExtensionId(unpackedManifest.key)).toBe(OFFICIAL_EXTENSION_ID);
      expect(store.sha256).toBe(storeAgain.sha256);
      expect(unpacked.sha256).toBe(unpackedAgain.sha256);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("embeds the staged legal package in both archives with bytes matching the inputs", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pinar-extension-legal-"));
    try {
      const fixture = join(directory, "repo");
      const { manifest: sourceManifest, version } = extensionVersions(root);
      createPackagingFixture(fixture, version, sourceManifest.key);
      const legalDirectory = join(fixture, "extension", "licenses");
      const stagedSha = (name: string) => createHash("sha256").update(readFileSync(join(legalDirectory, name))).digest("hex");
      const legalNames = Object.keys(LEGAL_FIXTURE_FILES).concat("legal-manifest.json");
      const { manifest } = extensionVersions(fixture);
      const store = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false });
      const unpacked = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false, unpacked: true });
      const legalEntries = (list: string[]) => list.filter((entry) => entry.startsWith("licenses/"));
      expect(legalEntries(store.entries).sort()).toEqual(legalNames.map((name) => `licenses/${name}`).sort());
      expect(legalEntries(unpacked.entries).sort()).toEqual(legalNames.map((name) => `licenses/${name}`).sort());
      // Read the ACTUAL zip bytes back and compare them to the staged inputs.
      for (const result of [store, unpacked]) {
        const archive = new Blob([readFileSync(result.outputPath)]);
        const entries = await readZipDirectory(archive);
        for (const entry of entries) {
          const data = await readZipEntry(archive, entry);
          if (!entry.name.startsWith("licenses/")) continue;
          const name = entry.name.slice("licenses/".length);
          expect(createHash("sha256").update(data).digest("hex")).toBe(stagedSha(name));
        }
        const manifestEntry = entries.find((entry) => entry.name === "licenses/legal-manifest.json");
        expect(manifestEntry).toBeDefined();
        const embedded = JSON.parse(new TextDecoder().decode(await readZipEntry(archive, manifestEntry!)));
        expect(embedded.scope).toBe("extension");
        expect(embedded.generator).toBe("pinar/software-legal");
        expect(embedded.files).toHaveLength(4);
      }
      expect(manifest.version).toBe(version);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("missing legal material fails before replacing an existing archive", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pinar-extension-legal-missing-"));
    try {
      const fixture = join(directory, "repo");
      const { manifest: sourceManifest, version } = extensionVersions(root);
      createPackagingFixture(fixture, version, sourceManifest.key);
      const first = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false });
      const previousBytes = readFileSync(first.outputPath);
      // Remove the staged legal material: the next run must refuse, and the
      // existing archive must stay byte-for-byte untouched.
      rmSync(join(fixture, "extension", "licenses"), { recursive: true, force: true });
      await expect(packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false }))
        .rejects.toThrow("extension legal material is missing");
      expect(readFileSync(first.outputPath)).toEqual(previousBytes);
      // runBuild:false verifies prepared material rather than silently omitting it.
      await expect(packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false, unpacked: true }))
        .rejects.toThrow("no silent omission");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("a hash-drifted required legal file fails before replacing an existing archive", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pinar-extension-legal-drift-"));
    try {
      const fixture = join(directory, "repo");
      const { manifest: sourceManifest, version } = extensionVersions(root);
      createPackagingFixture(fixture, version, sourceManifest.key);
      const first = await packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false });
      const previousBytes = readFileSync(first.outputPath);
      // Ordinary real-consumer negative control: drift one required file.
      const notices = join(fixture, "extension", "licenses", "THIRD-PARTY-NOTICES.md");
      const drifted = Buffer.concat([readFileSync(notices), Buffer.from("tampered\n")]);
      writeFileSync(notices, drifted);
      await expect(packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false }))
        .rejects.toThrow("legal file sha256 mismatch (stale or corrupt): licenses/THIRD-PARTY-NOTICES.md");
      expect(readFileSync(first.outputPath)).toEqual(previousBytes);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("refuses a legal manifest staged for another scope, a corrupt manifest, symlinks, and extra files", async () => {
    const cases: Array<{ name: string; mutate: (fixture: string) => void; message: string }> = [
      {
        name: "scope mismatch",
        mutate: (fixture) => {
          const manifestPath = join(fixture, "extension", "licenses", "legal-manifest.json");
          const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
          manifest.scope = "web";
          writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
        },
        message: "staged legal manifest scope is \"web\"",
      },
      {
        name: "corrupt manifest",
        mutate: (fixture) => writeFileSync(join(fixture, "extension", "licenses", "legal-manifest.json"), "{ not json"),
        message: "is unparseable",
      },
      {
        name: "symlinked legal file",
        mutate: (fixture) => {
          const target = join(fixture, "eula-source.md");
          writeFileSync(target, readFileSync(join(fixture, "extension", "licenses", "EULA.md")));
          const link = join(fixture, "extension", "licenses", "EULA.md");
          rmSync(link);
          symlinkSync(target, link);
          expect(lstatSync(link).isSymbolicLink()).toBe(true);
        },
        message: "legal file must be a real regular file (symlink refused): licenses/EULA.md",
      },
      {
        name: "unrecognized extra file",
        mutate: (fixture) => writeFileSync(join(fixture, "extension", "licenses", "notes.md"), "user file\n"),
        message: "unrecognized entry in the extension legal staging directory",
      },
      {
        name: "missing required legal file",
        mutate: (fixture) => rmSync(join(fixture, "extension", "licenses", "EULA.md")),
        message: "legal file missing: licenses/EULA.md",
      },
    ];
    const { manifest: sourceManifest, version } = extensionVersions(root);
    for (const { name, mutate, message } of cases) {
      const fixture = mkdtempSync(join(tmpdir(), `pinar-extension-legal-${name.replace(/\s+/g, "-")}-`));
      try {
        createPackagingFixture(fixture, version, sourceManifest.key);
        mutate(fixture);
        // The validator itself refuses with the exact cause...
        expect(() => validateExtensionLegalMaterial(fixture)).toThrow(message);
        // ...and so does the real packaging consumer, before any archive write.
        await expect(packageExtension({ expectedVersion: version, rootDirectory: fixture, runBuild: false }))
          .rejects.toThrow(message);
        expect(existsSync(join(fixture, `extension/pinar-extension-${version}-chrome-web-store-upload.zip`))).toBe(false);
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    }
  });

  test("rejects files that caused the malformed 0.5.0 asset", () => {
    expect(() => validateEntryPaths(["manifest.json", "format.d.ts"])).toThrow("TypeScript declaration is forbidden");
    expect(() => validateEntryPaths(["manifest.json", "pinar-0.4.0.zip"])).toThrow("nested archive is forbidden");
    expect(() => validateEntryPaths(["pinar-extension-0.5.0/manifest.json"])).toThrow("manifest.json must be at the archive root");
  });

  test("requires every manifest runtime reference", () => {
    const fixture = createPackagingFixture(mkdtempSync(join(tmpdir(), "pinar-extension-references-")), "0.6.5");
    try {
      const { manifest } = extensionVersions(fixture);
      const entries = collectExtensionEntries(fixture).filter((entry) => entry !== manifest.background.service_worker);
      expect(() => validateManifestFiles({ entries, manifest, rootDirectory: fixture })).toThrow(manifest.background.service_worker);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  test("keeps extension tags independent from product tags", () => {
    expect(() => validateReleaseTag("ext-v0.5.0", "0.5.0")).not.toThrow();
    expect(() => validateReleaseTag("v0.5.0", "0.5.0")).toThrow("ext-v0.5.0");
    expect(() => validateReleaseTag("extension-v0.5.0", "0.5.0")).toThrow("ext-v0.5.0");
  });

  test("parses the unpacked packaging flag", () => {
    expect(parseOptions(["--expected-version", "0.6.5", "--unpacked"])).toEqual({
      expectedVersion: "0.6.5",
      unpacked: true,
    });
    expect(parseOptions([])).toEqual({ unpacked: false });
    expect(() => parseOptions(["--unpacked", "yes"])).toThrow("unknown option: yes");
  });

  test("requires values for every value-taking packaging option", () => {
    expect(() => parseOptions(["--output"])).toThrow("--output requires a value");
    expect(() => parseOptions(["--output", "--expected-version", "0.5.0"])).toThrow("--output requires a value");
    expect(() => parseOptions(["--expected-version"])).toThrow("--expected-version requires a value");
  });

  test("workflow never replaces the product Latest release", () => {
    const workflow = readFileSync(join(root, ".github/workflows/release-extension.yml"), "utf8");
    expect(workflow).toContain("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1");
    expect(workflow).toContain('tags: ["ext-v*"]');
    expect(workflow).toContain("permissions:\n  contents: write");
    expect(workflow).toContain("--latest=false");
    expect(workflow).toContain('bun run package:ext -- --expected-version "${{ steps.extension.outputs.version }}"');
    expect(workflow).toContain('bun run package:ext -- --expected-version "${{ steps.extension.outputs.version }}" --unpacked');
    expect(workflow).toContain('"extension/pinar-extension-$VERSION-chrome-web-store-upload.zip"');
    expect(workflow).toContain('"extension/pinar-extension-$VERSION-unpacked.zip"');
  });

  test("workflow sets up Node before the extension tests, which run under node --test", () => {
    const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
    expect(scripts["test:ext"]).toContain("node --test");
    const { steps } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/release-extension.yml"), "utf8")).jobs.release;
    const node = steps.findIndex((step: any) => step.uses?.startsWith("actions/setup-node@"));
    const tests = steps.findIndex((step: any) => step.run === "bun run test:ext");
    expect(node).toBeGreaterThanOrEqual(0);
    expect(node).toBeLessThan(tests);
  });
});
