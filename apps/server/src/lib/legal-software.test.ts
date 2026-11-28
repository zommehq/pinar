import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  eulaBody,
  LEGACY_LICENSE_SHA256,
  LEGACY_LICENSE_SOURCE_COMMIT,
  legacyLicenseText,
} from "./legal-software";

function readRepoFile(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// Independent extractor for the tests: the canonical EULA.md holds one shared
// version header, then a `## English` section and a `## Português` section.
// Each language's document body is exactly its own section, nothing else.
function canonicalSection(source: string, header: string, nextHeader: string | null): string {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line === header);
  assert.ok(start >= 0, `EULA.md must contain the ${header} section`);
  const end = nextHeader === null
    ? lines.length
    : lines.findIndex((line, index) => index > start && line === nextHeader);
  assert.ok(end > start, `EULA.md must contain ${nextHeader} after ${header}`);
  return lines.slice(start, end).join("\n").trimEnd();
}

describe("canonical software license adapter", () => {
  const eulaSource = readRepoFile("../../../../EULA.md");

  it("selects exactly the canonical English and Portuguese sections, without duplicated text or wrong-language contact", () => {
    const english = eulaBody("en");
    const portuguese = eulaBody("pt");
    assert.equal(english, canonicalSection(eulaSource, "## English", "## Português"));
    assert.equal(portuguese, canonicalSection(eulaSource, "## Português", null));
    // One section per document: no duplicated claims, no language mixing.
    assert.doesNotMatch(english, /## Português/);
    assert.doesNotMatch(portuguese, /## English/);
    assert.ok(!english.includes(portuguese));
    assert.ok(!portuguese.includes(english));
    // Each language keeps its own contact, and only that one.
    assert.match(english, /contact@pinar\.dev/);
    assert.doesNotMatch(english, /contato@pinar\.dev/);
    assert.match(portuguese, /contato@pinar\.dev/);
    assert.doesNotMatch(portuguese, /contact@pinar\.dev/);
  });

  it("exposes the archived legacy license byte-for-byte against the known prior hash", () => {
    const archive = readRepoFile("../../../../licenses/legacy-license.txt");
    // The archive is the exact LICENSE bytes from the source commit; the hash
    // is the known value, so the test never needs to invoke git.
    assert.match(LEGACY_LICENSE_SOURCE_COMMIT, /^[0-9a-f]{40}$/);
    assert.equal(sha256(archive), LEGACY_LICENSE_SHA256);
    assert.equal(sha256(legacyLicenseText()), LEGACY_LICENSE_SHA256);
    assert.equal(legacyLicenseText(), archive);
    assert.match(archive, /^Functional Source License, Version 1\.1, MIT Conversion/);
    assert.match(archive, /Change Date and Change License/);
  });
});
