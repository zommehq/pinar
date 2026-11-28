#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DEVELOPMENT_EXTENSION_KEY } from "../extension/environment.js";
import { readZipDirectory, readZipEntry, writeStoredZip } from "../packages/shared/src/archive/stored-zip.ts";

// The official Chrome Web Store extension's public key, preserved from the previous
// tracked manifest. Manual --unpacked releases keep this stable production identity.
export const OFFICIAL_EXTENSION_PUBLIC_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAs4GNk+Y7qUYEDxmfXQid38tICmGg81x+EpHftKZ+JsnLjqPE24eWNmyM8muS2hzcT8UjFNWHxAvm0RTDCodMzu0QaE9hWSflU/pLVch8EDzo3y8MSHH5VuBzWsTlCdbxUkM8LoBB7r//B2F5Q62h7CYjaWON1OcJpiFlP7oByMoWwNCdT6lgBU/3IrrgAnCvD3wQMfd9DAwJtalr/uqu8LWgHzmyiHVHRZGww9EUO0jPw2dn9FIpqPM2JbP/r/svJqrC02ygewWASLx83cOjJMDzySGfxCBaB+aFfrk5mC+Vl5Sb8LAJL8aaU0BeNlZrv+bc5u6mBhf9tJIoicQEwwIDAQAB";
const UNPACKED_EXTENSION_ID = "idpeaokdndjedekacfdfbilcolpholbo";
const BASE64_PUBLIC_KEY = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const RUNTIME_DIRECTORIES = ["_locales", "dist", "icons"];
const RUNTIME_FILES = ["manifest.json", "offscreen.html"];
// The extension legal package, staged by the Vite plugin (scope: extension)
// into extension/licenses/ and embedded in both release archives.
const LEGAL_DIRECTORY = "licenses";
const LEGAL_MANIFEST_FILE = "legal-manifest.json";
const LEGAL_SCOPE = "extension";
const LEGAL_GENERATOR = "pinar/software-legal";
const root = fileURLToPath(new URL("..", import.meta.url));

function normalizedPath(path) {
  return path.split(sep).join("/");
}

function walkFiles(directory, base = directory) {
  const entries = [];
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const absolute = join(directory, item.name);
    if (item.isDirectory()) entries.push(...walkFiles(absolute, base));
    if (item.isFile()) entries.push(normalizedPath(relative(base, absolute)));
  }
  return entries;
}

export function extensionVersions(rootDirectory = root) {
  const manifest = JSON.parse(readFileSync(join(rootDirectory, "extension/manifest.json"), "utf8"));
  const extensionPackage = JSON.parse(readFileSync(join(rootDirectory, "apps/extension/package.json"), "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error(`invalid extension version: ${manifest.version}`);
  if (manifest.version !== extensionPackage.version) {
    throw new Error(`extension version mismatch: manifest=${manifest.version}, package=${extensionPackage.version}`);
  }
  return { manifest, version: manifest.version };
}

function extensionIdFromManifestKey(key) {
  if (typeof key !== "string" || !key || key.trim() !== key || !BASE64_PUBLIC_KEY.test(key)) {
    throw new Error("manifest key is not valid base64 public key material");
  }
  const publicKey = Buffer.from(key, "base64");
  if (!publicKey.length || publicKey.toString("base64") !== key) {
    throw new Error("manifest key is not valid base64 public key material");
  }
  const digest = createHash("sha256").update(publicKey).digest();
  return [...digest.subarray(0, 16)]
    .map((byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15)))
    .join("");
}

function assertDevelopmentSourceKey(manifest) {
  // The tracked repository manifest must carry the recognized development key.
  // Any other material (missing, malformed, or an unrecognized/foreign key) is
  // rejected outright instead of being packaged.
  if (typeof manifest.key !== "string" || manifest.key.length === 0) {
    throw new Error("source manifest.key is missing; the repository extension must carry the recognized development key");
  }
  if (manifest.key !== DEVELOPMENT_EXTENSION_KEY) {
    throw new Error("source manifest.key is not the recognized development key; refusing unrecognized key material");
  }
}

export function releaseManifest(manifest, { unpacked = false } = {}) {
  assertDevelopmentSourceKey(manifest);
  const release = { ...manifest };
  if (!unpacked) {
    delete release.key;
    return release;
  }
  release.key = OFFICIAL_EXTENSION_PUBLIC_KEY;
  if (extensionIdFromManifestKey(release.key) !== UNPACKED_EXTENSION_ID) {
    throw new Error("official unpacked extension key does not derive the expected extension ID");
  }
  return release;
}

export function collectExtensionEntries(rootDirectory = root) {
  const extensionDirectory = join(rootDirectory, "extension");
  const entries = [...RUNTIME_FILES];
  for (const item of readdirSync(extensionDirectory, { withFileTypes: true })) {
    if (item.isFile() && item.name.endsWith(".js") && !item.name.endsWith(".test.js")) entries.push(item.name);
  }
  for (const directory of RUNTIME_DIRECTORIES) {
    entries.push(...walkFiles(join(extensionDirectory, directory)).map((entry) => `${directory}/${entry}`));
  }
  // The staged legal package, when present; its required-ness, integrity and
  // exact file set are enforced by validateExtensionLegalMaterial, which
  // packageExtension always runs before any archive is written.
  const legalDirectory = join(extensionDirectory, LEGAL_DIRECTORY);
  if (existsSync(legalDirectory)) {
    entries.push(...walkFiles(legalDirectory).map((entry) => `${LEGAL_DIRECTORY}/${entry}`));
  }
  return [...new Set(entries)].sort();
}

// Validates the staged extension legal package against the canonical
// legal-manifest schema (pinar/software-legal): scope, generator, and every
// listed file's size and SHA-256, with real regular files required (symlinks
// and directories refused) and exactly the manifest's file set in the
// staging directory. Any failure throws BEFORE an archive is written, so a
// missing, stale or corrupt legal package never replaces an existing archive.
export function validateExtensionLegalMaterial(rootDirectory = root) {
  const legalDirectory = join(rootDirectory, "extension", LEGAL_DIRECTORY);
  const manifestPath = join(legalDirectory, LEGAL_MANIFEST_FILE);
  let manifestStat;
  try {
    manifestStat = lstatSync(manifestPath);
  } catch {
    manifestStat = null;
  }
  if (!manifestStat || !manifestStat.isFile()) {
    throw new Error(
      "extension legal material is missing: extension/licenses/legal-manifest.json must be a real regular file. " +
        "The production build prepares the extension legal scope via the Vite plugin " +
        `(scope: ${LEGAL_SCOPE}); with runBuild:false the already-prepared material must be present. ` +
        "Refusing to package an archive without the legal package (no silent omission).",
    );
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (err) {
    throw new Error(`extension legal material is corrupt: ${LEGAL_DIRECTORY}/${LEGAL_MANIFEST_FILE} is unparseable (${err.message})`);
  }
  if (manifest?.scope !== LEGAL_SCOPE) {
    throw new Error(
      `extension legal material is stale: staged legal manifest scope is ${JSON.stringify(manifest?.scope)} (expected ${JSON.stringify(LEGAL_SCOPE)}); refusing material staged for another scope`,
    );
  }
  if (manifest?.generator !== LEGAL_GENERATOR) {
    throw new Error(
      `extension legal material is stale: staged legal manifest generator is ${JSON.stringify(manifest?.generator)} (expected ${JSON.stringify(LEGAL_GENERATOR)})`,
    );
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error(`extension legal material is stale: staged legal manifest lists no files`);
  }

  const problems = [];
  const expectedFiles = new Set([LEGAL_MANIFEST_FILE]);
  for (const file of manifest.files) {
    if (typeof file?.path !== "string" || !file.path || file.path !== file.path.trim() || file.path.includes("/") || file.path.includes("\\") || file.path.includes("..")) {
      problems.push(`unsafe legal manifest entry (flat file names only): ${JSON.stringify(file?.path)}`);
      continue;
    }
    expectedFiles.add(file.path);
    const filePath = join(legalDirectory, file.path);
    let stat;
    try {
      stat = lstatSync(filePath);
    } catch {
      stat = null;
    }
    if (!stat) {
      problems.push(`legal file missing: ${LEGAL_DIRECTORY}/${file.path}`);
      continue;
    }
    if (stat.isSymbolicLink()) {
      problems.push(`legal file must be a real regular file (symlink refused): ${LEGAL_DIRECTORY}/${file.path}`);
      continue;
    }
    if (!stat.isFile()) {
      problems.push(`legal file must be a real regular file: ${LEGAL_DIRECTORY}/${file.path}`);
      continue;
    }
    if (typeof file.bytes !== "number" || stat.size !== file.bytes) {
      problems.push(`legal file size mismatch (stale or corrupt): ${LEGAL_DIRECTORY}/${file.path} has ${stat.size} bytes, manifest expects ${JSON.stringify(file.bytes)}`);
    }
    const sha256 = createHash("sha256").update(readFileSync(filePath)).digest("hex");
    if (typeof file.sha256 !== "string" || sha256 !== file.sha256) {
      problems.push(`legal file sha256 mismatch (stale or corrupt): ${LEGAL_DIRECTORY}/${file.path}`);
    }
  }

  let directoryEntries = [];
  try {
    directoryEntries = readdirSync(legalDirectory);
  } catch {
    directoryEntries = [];
  }
  for (const name of directoryEntries) {
    if (expectedFiles.has(name)) continue;
    let stat;
    try {
      stat = lstatSync(join(legalDirectory, name));
    } catch {
      stat = null;
    }
    const kind = stat?.isSymbolicLink() ? "symlink" : stat?.isDirectory() ? "directory" : "entry";
    problems.push(`unrecognized ${kind} in the extension legal staging directory (it must contain exactly the manifest files): ${LEGAL_DIRECTORY}/${name}`);
  }

  if (problems.length) {
    throw new Error(
      `extension legal material failed validation:\n${problems.join("\n")}\n  ` +
        "no archive is written or replaced while the legal material is missing, stale, corrupt or unsafe.",
    );
  }
  return { manifest, files: [...expectedFiles].sort() };
}

export function validateEntryPaths(entries) {
  const problems = [];
  if (!entries.includes("manifest.json")) problems.push("manifest.json must be at the archive root");
  for (const entry of entries) {
    if (entry.startsWith("/") || entry.split("/").includes("..")) problems.push(`unsafe archive path: ${entry}`);
    if (/\.test\.[cm]?[jt]s$/i.test(entry)) problems.push(`test file is forbidden: ${entry}`);
    if (/\.d\.ts$/i.test(entry)) problems.push(`TypeScript declaration is forbidden: ${entry}`);
    if (/\.map$/i.test(entry)) problems.push(`source map is forbidden: ${entry}`);
    if (/\.zip$/i.test(entry)) problems.push(`nested archive is forbidden: ${entry}`);
  }
  if (problems.length) throw new Error(problems.join("\n"));
}

export function validateManifestFiles({ entries, manifest, rootDirectory = root }) {
  const available = new Set(entries);
  const required = [manifest.background?.service_worker, manifest.options_ui?.page];
  for (const contentScript of manifest.content_scripts ?? []) required.push(...(contentScript.js ?? []));
  for (const icon of Object.values(manifest.action?.default_icon ?? {})) required.push(icon);
  for (const icon of Object.values(manifest.icons ?? {})) required.push(icon);
  if (manifest.default_locale) required.push(`_locales/${manifest.default_locale}/messages.json`);
  const missing = required.filter(Boolean).filter((entry) => !available.has(entry));

  const optionsPage = manifest.options_ui?.page;
  if (optionsPage && available.has(optionsPage)) {
    const html = readFileSync(join(rootDirectory, "extension", optionsPage), "utf8");
    for (const match of html.matchAll(/(?:href|src)="([^"?#]+)"/g)) {
      if (/^(?:data:|https?:)/.test(match[1])) continue;
      const referenced = normalizedPath(join(dirname(optionsPage), match[1]));
      if (!available.has(referenced)) missing.push(referenced);
    }
  }

  if (missing.length) throw new Error(`runtime files missing from archive:\n${[...new Set(missing)].sort().join("\n")}`);
}

export function validateReleaseTag(tag, version) {
  const expected = `ext-v${version}`;
  if (tag !== expected) throw new Error(`extension release tag must be ${expected}; received ${tag}`);
}

export function parseOptions(args) {
  const options = { unpacked: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--unpacked") {
      options.unpacked = true;
      continue;
    }
    if (argument !== "--expected-version" && argument !== "--output") {
      throw new Error(`unknown option: ${argument}`);
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${argument} requires a value`);
    if (argument === "--expected-version") options.expectedVersion = value;
    if (argument === "--output") options.output = value;
    index += 1;
  }
  return options;
}

export async function packageExtension({ expectedVersion, output, unpacked = false, rootDirectory = root, runBuild = true } = {}) {
  if (runBuild) execFileSync("bun", ["run", "build:ext"], { cwd: rootDirectory, stdio: "inherit" });
  const { manifest, version } = extensionVersions(rootDirectory);
  if (expectedVersion && expectedVersion !== version) {
    throw new Error(`expected extension ${expectedVersion}; source is ${version}`);
  }

  const packagedManifest = releaseManifest(manifest, { unpacked });
  // Hard gate on the staged legal package BEFORE any archive is created or
  // replaced: real regular files, scope, generator, size and SHA-256 of every
  // manifest-listed file, exact file set. Applies to runBuild:false too —
  // prepared material is verified, never silently omitted.
  const legal = validateExtensionLegalMaterial(rootDirectory);
  const entries = collectExtensionEntries(rootDirectory);
  const expectedLegalEntries = legal.files.map((name) => `${LEGAL_DIRECTORY}/${name}`);
  const collectedLegalEntries = entries.filter((entry) => entry.startsWith(`${LEGAL_DIRECTORY}/`));
  if (collectedLegalEntries.join("\n") !== expectedLegalEntries.join("\n")) {
    throw new Error("archive legal entries differ from the validated legal manifest file list");
  }
  validateEntryPaths(entries);
  validateManifestFiles({ entries, manifest, rootDirectory });

  const suffix = unpacked ? "-unpacked" : "-chrome-web-store-upload";
  const outputPath = resolve(rootDirectory, output ?? `extension/pinar-extension-${version}${suffix}.zip`);
  const outputDirectory = dirname(outputPath);
  mkdirSync(outputDirectory, { recursive: true });
  const temporaryArchive = join(outputDirectory, `.pinar-extension-${version}-${process.pid}.zip`);

  try {
    function* archiveContents() {
      for (const entry of entries) {
        const data = entry === "manifest.json"
          ? Buffer.from(`${JSON.stringify(packagedManifest, null, 2)}\n`)
          : readFileSync(join(rootDirectory, "extension", entry));
        yield { name: entry, data };
      }
    }
    const chunks = [];
    for await (const chunk of writeStoredZip(archiveContents())) chunks.push(chunk);
    writeFileSync(temporaryArchive, Buffer.concat(chunks));
    const archive = new Blob([readFileSync(temporaryArchive)]);
    const directory = await readZipDirectory(archive);
    const archiveEntries = directory.map((entry) => entry.name);
    validateEntryPaths(archiveEntries);
    if (archiveEntries.join("\n") !== entries.join("\n")) throw new Error("archive entries differ from the validated runtime file list");
    for (const entry of directory) await readZipEntry(archive, entry);
    renameSync(temporaryArchive, outputPath);
  } finally {
    rmSync(temporaryArchive, { force: true });
  }

  const bytes = readFileSync(outputPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { entries, outputPath, sha256, size: statSync(outputPath).size, version };
}

if (import.meta.main) {
  const result = await packageExtension(parseOptions(process.argv.slice(2)));
  console.log(`package-extension: ${result.version}`);
  console.log(`file: ${result.outputPath}`);
  console.log(`entries: ${result.entries.length}`);
  console.log(`size: ${result.size}`);
  console.log(`sha256: ${result.sha256}`);
}
