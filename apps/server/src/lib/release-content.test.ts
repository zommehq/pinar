import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { SUPPORTED_LANGUAGES } from "@pinar/shared";
import {
  defaultReleaseContent,
  findProductRelease,
  loadReleaseContent,
  upcomingChanges,
} from "./release-content";

const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/**
 * The repository's `v*` tags, or null when git is unavailable or cannot be
 * spawned (e.g. outside a checkout). The public repository — one fresh commit
 * published with no tags — therefore reports the same empty baseline as a
 * local checkout with no tags: the tag-dependent assertions skip, with an
 * explicit reason, and everything that needs no tags keeps running.
 */
function readVersionTags(sorted: boolean): string[] | null {
  try {
    const out = execFileSync(
      "git",
      sorted
        ? ["tag", "--list", "--sort=-version:refname", "v*"]
        : ["tag", "--list", "v*"],
      { cwd: repositoryRoot, encoding: "utf8" },
    );
    return out.trim().split("\n").filter(Boolean);
  } catch {
    return null;
  }
}

function versionParts(version: string): number[] {
  return version.split(".").map((part) => Number(part));
}

function compareVersionParts(a: number[], b: number[]): number {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

async function loadEveryReleaseLocale() {
  return Promise.all(
    SUPPORTED_LANGUAGES.map((language) => loadReleaseContent(language)),
  );
}

describe("tagged release content", () => {
  test("keeps English synchronous and memoizes lazy locale loads", async () => {
    assert.equal(defaultReleaseContent.language, "en");
    const frenchContent = loadReleaseContent("fr");
    assert.equal(loadReleaseContent("fr"), frenchContent);
    assert.equal((await frenchContent).language, "fr");
  });

  test("documents the published history plus the current closed candidate", async (t) => {
    const english = await loadReleaseContent("en");

    // The non-tag part of the check runs everywhere: the English notes are
    // published and every release in them has a tag.
    assert.ok(english.releases.length > 0, "English notes are empty");
    for (const release of english.releases) {
      assert.match(release.tag, /^v\d+\.\d+\.\d+$/);
    }

    // The tag-dependent part: every closed tag (and, while the root version
    // is closed, the root version itself) must be documented.
    const repositoryTags = readVersionTags(false);
    if (repositoryTags === null || repositoryTags.length === 0) {
      const reason =
        "git is unavailable or the repository has no v* tags — release tags cannot be checked";
      console.log(`SKIP: ${reason}`);
      t.skip(reason);
      return;
    }
    const closedTags = repositoryTags.filter((tag) =>
      /^v\d+\.\d+\.\d+$/.test(tag),
    );
    // Every real closed tag is mandatory. The closed candidate is the one
    // release whose tag is cut after its notes land: while the single root
    // version is closed, its tag is additionally accepted even before the
    // tag exists (the Set drops the duplicate once it does). A prerelease
    // root gets no exception, so arbitrary future or missing notes never
    // pass.
    const expectedTags = new Set(closedTags);
    const rootVersion = (JSON.parse(
      readFileSync(new URL("../../../../package.json", import.meta.url), "utf8"),
    ) as { version: string }).version;
    if (/^\d+\.\d+\.\d+$/.test(rootVersion)) {
      expectedTags.add(`v${rootVersion}`);
    }
    const documentedTags = english.releases.map((release) => release.tag).sort();
    // Every closed tag of this repository is documented.
    const undocumented = [...expectedTags].filter((tag) => !documentedTags.includes(tag));
    assert.deepEqual(undocumented, [], "closed tags without notes");
    // A documented release with no tag here is history from before this
    // repository: the public repository was born from one commit, and the tags
    // up to v0.11.0-rc.4 stayed in zommehq/pinar-old. Such notes must be older
    // than every version tag in this repository, so future or invented notes
    // still fail.
    const oldestTagged = repositoryTags
      .map((tag) => versionParts(tag.slice(1).split("-")[0]))
      .sort(compareVersionParts)[0];
    const untaggedAfterHistory = documentedTags.filter((tag) =>
      !expectedTags.has(tag) && compareVersionParts(versionParts(tag.slice(1)), oldestTagged) >= 0
    );
    assert.deepEqual(untaggedAfterHistory, [], "notes newer than the repository history with no tag");
  });

  test("keeps the newest release aligned with the product package version", async (t) => {
    const packageJson = JSON.parse(
      readFileSync(
        new URL("../../../../package.json", import.meta.url),
        "utf8",
      ),
    ) as { version: string };
    const english = await loadReleaseContent("en");

    const isPrerelease = packageJson.version.includes("-");

    // The version alignment that needs no tags: a prerelease root version
    // must never appear as a published notes tag.
    if (isPrerelease) {
      assert.equal(findProductRelease(english, `v${packageJson.version}`), null);
    }

    // The expected tag comes from git only for a prerelease root: the newest
    // closed release is what the notes must carry as the newest release.
    // A closed root needs no tags at all.
    const repositoryTags = isPrerelease ? readVersionTags(true) : null;
    const expectedReleaseTag = isPrerelease
      ? repositoryTags?.find((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
      : `v${packageJson.version}`;
    if (isPrerelease && !expectedReleaseTag) {
      const reason =
        "git is unavailable or the repository has no v* tags — the newest release cannot be checked";
      console.log(`SKIP: ${reason}`);
      t.skip(reason);
      return;
    }

    assert.ok(expectedReleaseTag);
    assert.equal(english.releases[0]?.tag, expectedReleaseTag);
    assert.equal(
      findProductRelease(english, expectedReleaseTag)?.tag,
      expectedReleaseTag,
    );
    assert.equal(
      findProductRelease(english, expectedReleaseTag.slice(1))?.tag,
      expectedReleaseTag,
    );
  });

  test("ships structurally complete notes in all seven locales", async () => {
    const [english, ...translations] = await loadEveryReleaseLocale();
    const expectedTags = english.releases.map((release) => release.tag);
    const expectedChanges = english.releases.map((release) =>
      release.changes.map((change) => change.id),
    );

    for (const content of [english, ...translations]) {
      assert.deepEqual(
        content.releases.map((release) => release.tag),
        expectedTags,
        content.language,
      );
      assert.deepEqual(
        content.releases.map((release) =>
          release.changes.map((change) => change.id),
        ),
        expectedChanges,
        content.language,
      );
      for (const release of content.releases) {
        assert.match(release.date, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(
          release.title.length > 2,
          `${content.language}:${release.tag}`,
        );
        assert.ok(
          release.summary.length > 10,
          `${content.language}:${release.tag}`,
        );
        assert.ok(release.changes.length >= 1, release.tag);
        for (const change of release.changes) {
          assert.ok(
            change.title.length > 2,
            `${content.language}:${change.id}`,
          );
          assert.ok(
            change.description.length > 10,
            `${content.language}:${change.id}`,
          );
        }
      }
    }

    for (const content of translations) {
      assert.notEqual(
        content.ui.pageTitle,
        english.ui.pageTitle,
        content.language,
      );
      assert.notEqual(
        content.releases.map((release) => release.summary).join("\n"),
        english.releases.map((release) => release.summary).join("\n"),
        content.language,
      );
    }
  });

  test("qualifies AI credit costs as Pinar Cloud usage in every locale", async () => {
    const aiChangeIds = new Set([
      "pin-diagnosis",
      "save-as-component",
      "collection-design-system",
    ]);

    for (const content of await loadEveryReleaseLocale()) {
      const release = findProductRelease(content, "v0.4.0");
      assert.ok(release, content.language);

      for (const change of release.changes) {
        if (!aiChangeIds.has(change.id)) continue;
        assert.match(
          change.title,
          /Pinar Cloud/,
          `${content.language}:${change.id}`,
        );
      }
    }
  });
});

describe("upcoming release content", () => {
  test("keeps upcoming out of the published tag list and lookup", async () => {
    const english = await loadReleaseContent("en");

    // Shipped or not, the upcoming block carries no tag or date, so the
    // tag-based routes can never reach it.
    const upcoming = english.upcoming;
    if (upcoming) {
      assert.deepEqual(
        upcoming.changes.map((change) => change.id),
        upcomingChanges,
      );
    }
    assert.equal("tag" in (upcoming ?? {}), false);
    assert.equal("date" in (upcoming ?? {}), false);

    // The published list and the tag lookup stay tag-only.
    for (const release of english.releases) {
      assert.match(release.tag, /^v\d+\.\d+\.\d+$/);
      assert.match(release.date, /^\d{4}-\d{2}-\d{2}$/);
    }
    assert.equal(findProductRelease(english, "upcoming"), null);
    assert.equal(findProductRelease(english, "assistant"), null);
    assert.equal(findProductRelease(english, "automatic-capture-destination"), null);
    assert.equal(findProductRelease(english, "assistant-credits"), null);
    assert.equal(findProductRelease(english, "legal-update"), null);
    assert.equal(findProductRelease(english, "v0.5.1")?.tag, "v0.5.1");
  });

  test("ships upcoming content, when present, in all seven locales", async () => {
    const [english, ...translations] = await loadEveryReleaseLocale();
    const contents = [english, ...translations];
    const present = contents.map(
      (content) => content.upcoming !== undefined,
    );

    // Upcoming is all-or-nothing: it ships in every locale or in none, so a
    // released version is never left marked as upcoming in one language.
    assert.equal(new Set(present).size, 1, "upcoming present in some locales only");

    if (!present[0]) {
      // The section label ships with the mechanism, not with the content:
      // it stays in every locale while the upcoming block is absent.
      for (const content of contents) {
        assert.equal(
          "upcomingRelease" in content.ui,
          true,
          content.language,
        );
      }
      return;
    }

    const expectedIds = english.upcoming!.changes.map((change) => change.id);
    for (const content of contents) {
      const block = content.upcoming!;
      assert.deepEqual(
        block.changes.map((change) => change.id),
        expectedIds,
        content.language,
      );
      assert.ok(block.title.length > 2, content.language);
      assert.ok(block.summary.length > 10, content.language);
      for (const change of block.changes) {
        assert.ok(change.title.length > 2, `${content.language}:${change.id}`);
        assert.ok(
          change.description.length > 10,
          `${content.language}:${change.id}`,
        );
        // Shipped upcoming wording never names a date or a release number.
        for (const text of [change.title, change.description]) {
          assert.doesNotMatch(text, /v?\d+\.\d+\.\d+/, `${content.language}:${change.id}`);
          assert.doesNotMatch(text, /\b\d{4}-\d{2}-\d{2}\b/, `${content.language}:${change.id}`);
        }
      }
    }

    // Translations are real equivalents, not copies of the English wording.
    for (const content of translations) {
      assert.notEqual(
        content.upcoming!.title,
        english.upcoming!.title,
        content.language,
      );
      assert.notEqual(
        content.upcoming!.changes.map((change) => change.description).join("\n"),
        english.upcoming!.changes.map((change) => change.description).join("\n"),
        content.language,
      );
    }

    // The section label explicitly says the content is not published yet.
    const unreleasedLabel: Record<string, RegExp> = {
      en: /not (yet )?(released|published)/i,
      pt: /a?nda n[ãa]o (publicad|lan[çc]ad)/i,
      de: /noch nicht (ver[öo]ffentlicht|publiziert)/i,
      es: /a[úu]n no publicada/i,
      fr: /pas encore publi[ée]/i,
      zh: /尚未发布/,
      ja: /公開前/,
    };
    for (const content of contents) {
      const label = content.ui.upcomingRelease;
      assert.ok(label, content.language);
      assert.match(label, unreleasedLabel[content.language], content.language);
    }
  });

  test("states the assistant's per-message cost as Pinar Cloud usage in every locale", async () => {
    for (const content of await loadEveryReleaseLocale()) {
      const release = findProductRelease(content, "v0.8.0");
      assert.ok(release, content.language);
      const change = release.changes.find((item) => item.id === "assistant-credits");
      assert.ok(change, content.language);
      assert.match(change.title, /Pinar Cloud/, content.language);
      assert.match(change.description, /Pinar Cloud/, content.language);
      assert.match(change.description, /\b3\b/, content.language);
      assert.match(change.description, /\bPro\b/, content.language);
    }
  });
});
