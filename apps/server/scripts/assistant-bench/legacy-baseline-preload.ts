// Test-only preload: loads the loop from the integration base commit so the
// parity test compares the loop's published output, not only case snapshots.
//
// The baseline is the tracked fixture `fixtures/legacy-loop-b35947e.ts.txt`,
// generated once with:
//   git show b35947e318d969dbf87ea527ca09c49200266067:apps/server/scripts/assistant-bench/loop.ts \
//     > apps/server/scripts/assistant-bench/fixtures/legacy-loop-b35947e.ts.txt
// (source commit b35947e318d969dbf87ea527ca09c49200266067). No git history is
// needed to run the parity test: the fixture is a tracked file.
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASELINE = fileURLToPath(
  new URL("./fixtures/legacy-loop-b35947e.ts.txt", import.meta.url),
);

plugin({
  name: "pinar-legacy-loop-baseline",
  setup(build) {
    build.onLoad({ filter: /\/assistant-bench\/loop\.ts$/ }, ({ path }) => {
      return { contents: readFileSync(BASELINE, "utf8"), loader: "ts" as const, path };
    });
  },
});
