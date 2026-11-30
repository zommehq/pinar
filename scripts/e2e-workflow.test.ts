import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

const root = join(import.meta.dir, "..");

type Step = { name?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown> };
type Job = { if?: string; steps?: Step[] };

describe("E2E workflow", () => {
  const workflow = readFileSync(join(root, ".github/workflows/e2e.yml"), "utf8");
  const parsed = Bun.YAML.parse(workflow) as {
    on?: {
      pull_request?: { types?: string[] };
      push?: { branches?: string[]; tags?: string[] };
      workflow_dispatch?: unknown;
    };
    permissions?: Record<string, string>;
    concurrency?: { group?: string; "cancel-in-progress"?: boolean };
    jobs: Record<string, Job>;
  };
  const job = Object.values(parsed.jobs)[0] ?? {};
  const steps = job.steps ?? [];

  test("runs on the four PR types and on manual dispatch, never on push", () => {
    expect(parsed.on?.pull_request?.types).toEqual([
      "opened",
      "synchronize",
      "reopened",
      "ready_for_review",
    ]);
    expect(parsed.on?.push).toBeUndefined();
    expect(parsed.on?.workflow_dispatch).not.toBeUndefined();
  });

  test("skips a draft PR and a PR based on any other branch", () => {
    expect(job.if).toBe(
      "github.event_name != 'pull_request' || (github.event.pull_request.draft == false && github.base_ref == 'main')",
    );
  });

  test("cancels the older run on the same PR or ref", () => {
    expect(parsed.concurrency?.group).toBe(
      "e2e-${{ github.event.pull_request.number || github.ref }}",
    );
    expect(parsed.concurrency?.["cancel-in-progress"]).toBe(true);
  });

  test("reads only the repository, writes nothing", () => {
    expect(parsed.permissions?.contents).toBe("read");
    expect(Object.keys(parsed.permissions ?? {})).toEqual(["contents"]);
  });

  test("runs Chromium only and never the cloud suite", () => {
    const runs = steps.map((step) => step.run ?? "");
    expect(runs.some((run) => run.includes("bunx playwright test --project=chromium"))).toBe(true);
    expect(runs.some((run) => run.includes("bunx playwright test --config playwright.session.config.ts"))).toBe(true);
    for (const run of runs) {
      expect(run).not.toMatch(/\bwebkit\b/);
      expect(run).not.toMatch(/\bfirefox\b/);
      expect(run).not.toMatch(/mobile/);
      expect(run).not.toContain("test:e2e:cloud");
    }
    expect(workflow).not.toContain("test:e2e:cloud");
    expect(workflow).not.toMatch(/--project=(webkit|firefox|mobile)/);
  });

  test("uploads only on failure, with a short retention", () => {
    const upload = steps.find((step) => (step.uses ?? "").includes("upload-artifact"));
    expect(upload).toBeDefined();
    expect(upload?.if).toBe("failure()");
    expect(upload?.with?.["retention-days"]).toBe(3);
    expect(String(upload?.with?.path ?? "").trim()).toBe(["playwright-report/", "test-results/"].join("\n"));
  });

  test("builds the server and the extension before the first Playwright suite runs", () => {
    const buildLocal = steps.findIndex((step) => step.run === "bun run build:local");
    const buildExt = steps.findIndex((step) => step.run === "bun run build:ext");
    expect(buildLocal).toBeGreaterThanOrEqual(0);
    expect(buildExt).toBeGreaterThanOrEqual(0);
    const firstPlaywright = steps.findIndex((step) => (step.run ?? "").includes("bunx playwright test"));
    expect(firstPlaywright).toBeGreaterThanOrEqual(0);
    expect(buildLocal).toBeLessThan(firstPlaywright);
    expect(buildExt).toBeLessThan(firstPlaywright);
  });

  test("runs the session suite even when the main suite fails", () => {
    const session = steps.find((step) => (step.run ?? "").includes("playwright.session.config.ts"));
    expect(session).toBeDefined();
    expect(session?.if).toBe("${{ !cancelled() }}");
  });

  test("pins every action to a 40-hex commit SHA", () => {
    const uses = [...workflow.matchAll(/uses: (\S+)/g)].map((match) => match[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
  });

  test("no step reads a secret", () => {
    const SECRET = /\bsecrets\s*(?:\.\s*\w+|\[)/;
    expect(mentionsSecret(parsed)).toBe(false);
    for (const step of steps) {
      expect(mentionsSecret(step)).toBe(false);
    }
    expect(workflow).not.toMatch(/\bsecrets\s*(?:\.|\[)/);
  });

  function mentionsSecret(value: unknown): boolean {
    const SECRET = /\bsecrets\s*(?:\.\s*\w+|\[)/;
    return SECRET.test(JSON.stringify(value ?? null));
  }
});

// PIN-145: the push-to-main duplicate is removed. CI, Design gate and E2E run
// on pull_request and on manual dispatch only; the merge is gated by the
// merge-base check instead of a post-merge push run.
describe("workflow triggers", () => {
  const files = [
    ".github/workflows/ci.yml",
    ".github/workflows/design-gate.yml",
    ".github/workflows/e2e.yml",
  ];

  for (const file of files) {
    test(`${file} triggers on pull_request and workflow_dispatch, never on push`, () => {
      const parsed = Bun.YAML.parse(readFileSync(join(root, file), "utf8")) as {
        on?: Record<string, unknown>;
      };
      const triggers = Object.keys(parsed.on ?? {});
      expect(triggers).not.toContain("push");
      expect(triggers).toContain("pull_request");
      expect(triggers).toContain("workflow_dispatch");
    });
  }
});
