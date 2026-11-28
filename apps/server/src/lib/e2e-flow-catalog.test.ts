import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const FLOWS_DIR = join(ROOT, "e2e", "flows");

function listMarkdown(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listMarkdown(path);
    return entry.isFile() && entry.name.endsWith(".md") ? [path] : [];
  });
}

function parseId(path: string) {
  return readFileSync(path, "utf8").match(/^id:\s*(\S+)\s*$/m)?.[1] || "";
}

describe("E2E flow catalog", () => {
  test("keeps 61 unique categorized flows with complete frontmatter", () => {
    const paths = listMarkdown(FLOWS_DIR);
    const ids = paths.map(parseId);

    assert.equal(paths.length, 61);
    assert.equal(new Set(ids).size, 61);
    for (const path of paths) {
      const body = readFileSync(path, "utf8");
      assert.match(body, /^name:\s*.+$/m, basename(path));
      assert.match(body, /^persona:\s*.+$/m, basename(path));
      assert.match(body, /^entry:\s*.+$/m, basename(path));
      assert.match(body, /^## User goal$/m, basename(path));
      assert.match(body, /^## Steps$/m, basename(path));
      assert.match(body, /^## Expected result$/m, basename(path));
    }
  });

  // The automated-coverage and product-surface catalogs live under e2e/coverage/,
  // which moved out of the public tree during open-source preparation. Their
  // cross-reference tests were removed with those private files; the public
  // flow catalog above still checks that every shipped flow is well formed.
});
