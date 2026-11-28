import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

const root = join(import.meta.dir, "..");

describe("EdgeR artifact workflow", () => {
  const workflow = readFileSync(join(root, ".github/workflows/edger-artifact.yml"), "utf8");

  test("runs on product tags and never listens for extension tags", () => {
    expect(workflow).toContain('tags:\n      - "v*"');
    expect(workflow).not.toContain("ext-v*\"");
  });

  test("builds the artifact before running it under Deno", () => {
    const build = "run: bun run build:edger";
    const smoke = "run: bun run smoke:edger";
    expect(workflow).toContain(build);
    expect(workflow).toContain(smoke);
    expect(workflow.indexOf(build)).toBeLessThan(workflow.indexOf(smoke));
  });

  test("sets up Node before the build, which runs Vite under it", () => {
    const node = "uses: actions/setup-node@";
    expect(workflow).toContain(node);
    expect(workflow.indexOf(node)).toBeLessThan(workflow.indexOf("run: bun run build:edger"));
  });

  test("installs zip before the build, which packs the artifact with it", () => {
    const zip = "apt-get install --yes --no-install-recommends zip";
    expect(workflow).toContain(zip);
    expect(workflow.indexOf(zip)).toBeLessThan(workflow.indexOf("run: bun run build:edger"));
  });

  // Parsed structure, so a secret at workflow, job or any step level (named or
  // not, dotted or bracketed) is seen.
  type Step = { name?: string; if?: string; run?: string; uses?: string; env?: Record<string, string> };
  type Job = { env?: Record<string, string>; steps?: Step[] };
  const parsed = Bun.YAML.parse(workflow) as { env?: unknown; jobs: Record<string, Job> };
  const SECRET = /\bsecrets\s*(?:\.\s*\w+|\[)/;
  const mentionsSecret = (value: unknown) => SECRET.test(JSON.stringify(value ?? null));
  const jobs = Object.values(parsed.jobs);
  const steps = jobs.flatMap((job) => job.steps ?? []);
  const r2Steps = steps.filter((step) => (step.run ?? "").includes("scripts/store-edger-artifact-r2.mjs"));
  const r2Step = r2Steps[0] ?? {};

  test("installs nothing and reads secrets only in the tag's R2 step", () => {
    expect(workflow).not.toContain("edger:install");
    expect(workflow).not.toContain("/api/admin");
    expect(workflow).toContain("permissions:\n  contents: read");
    expect(r2Steps).toHaveLength(1);
    expect(mentionsSecret(parsed.env)).toBe(false);
    for (const job of jobs) expect(mentionsSecret(job.env)).toBe(false);
    expect(steps.filter(mentionsSecret)).toEqual([r2Step]);
    expect(r2Step.if).toBe("startsWith(github.ref, 'refs/tags/v')");
    expect(Object.values(r2Step.env ?? {}).filter((value) => SECRET.test(value)).sort()).toEqual([
      "${{ secrets.PINAR_RELEASE_R2_WRITE_ACCESS_KEY_ID }}",
      "${{ secrets.PINAR_RELEASE_R2_WRITE_SECRET_ACCESS_KEY }}",
    ]);
    expect(mentionsSecret(r2Step.run)).toBe(false);
  });

  test("keeps the zip of product tags in the private R2 bucket, never as an Actions artifact", () => {
    expect(r2Step.env?.PINAR_RELEASE_R2_BUCKET).toBe("zomme-pinar-release-prd");
    expect(r2Step.run).toContain("--file apps/server/dist/pinar-edger.zip");
    expect("continue-on-error" in r2Step).toBe(false);
    expect(steps.some((step) => (step.uses ?? "").includes("upload-artifact"))).toBe(false);
    expect(workflow).not.toContain("upload-artifact");
    const smoke = steps.findIndex((step) => step.run === "bun run smoke:edger");
    expect(smoke).toBeGreaterThanOrEqual(0);
    expect(smoke).toBeLessThan(steps.indexOf(r2Step));
  });

  test("pins every action to a commit", () => {
    const uses = [...workflow.matchAll(/uses: (\S+)/g)].map((match) => match[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
  });
});
