import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";

// Shared lifecycle helpers for the three Playwright configs.
//
// trackOwnedE2eHome is called by the config only in the process that called
// mkdtempSync itself (workers inherit the memoized home and never create one).
// It records the home for the runner's globalTeardown and registers a
// synchronous exit fallback for the lifecycles that never reach a run:
// --list exits and discovery-phase exits do not call globalTeardown. The
// normal teardown still removes the home first, on pass and on failure; the
// exit handler then repeats the removal with force:true, so it is a no-op
// after a normal run.
export function trackOwnedE2eHome(owned: string) {
  process.env.PINAR_E2E_OWNED_HOME = owned;
  process.on("exit", () => {
    rmSync(owned, { recursive: true, force: true });
  });
}

// Global teardown shared by the three Playwright configs. Playwright only accepts a
// globalTeardown path, so a config hands the home it created itself to this teardown
// through PINAR_E2E_OWNED_HOME; a caller-provided PINAR_E2E_HOME is never recorded
// and stays under the caller's semantics. The runner calls this teardown after the
// last test, on pass and on failure. The guard refuses anything that is not a
// pinar-* directory directly under the temp dir, so a stray value cannot delete a
// real directory.
export default async function cleanupE2eHome() {
  const owned = process.env.PINAR_E2E_OWNED_HOME;
  delete process.env.PINAR_E2E_OWNED_HOME;
  if (!owned) return;
  if (dirname(owned) !== tmpdir() || !basename(owned).startsWith("pinar-")) {
    throw new Error(`refusing to remove PINAR_E2E_OWNED_HOME outside the temp dir: ${owned}`);
  }
  rmSync(owned, { recursive: true, force: true });
}
