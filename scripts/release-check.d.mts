/**
 * Type declarations for scripts/release-check.mjs (the JavaScript release
 * gate). TypeScript consumers see these declarations; the runtime module is
 * the .mjs file itself.
 */
export const SHIPPED_PACKAGES: readonly string[];
export const RELEASE_LOCALES: readonly string[];
export const SEMVER: RegExp;
/**
 * Runs the release checks against `root`. `git` is an optional executor of
 * the form `(...args) => trimmedStdout` (throwing on a non-zero exit)
 * already bound to the repository; without it the module executes `git`
 * with `cwd: root` (the original behavior).
 */
export function releaseProblems(
  options?: { requireTag?: boolean; root?: string },
  git?: (...args: string[]) => string,
): { problems: string[]; tag: string; version: string };
