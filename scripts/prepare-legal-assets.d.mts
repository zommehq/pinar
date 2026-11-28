/**
 * Minimal type bridge for the JS-only `./prepare-legal-assets.mjs` utility.
 *
 * The server tsconfig type-checks `vite.config.ts`/`vite.local.config.ts` with
 * `allowJs: true`; the root tsconfig type-checks `apps/extension/vite.config.ts`
 * WITHOUT `allowJs` (strict, `noImplicitAny`), so a `.d.mts` counterpart is
 * required for the `.mjs` import the configs use. This declaration mirrors the
 * real public export surface of `scripts/prepare-legal-assets.mjs` (kept in
 * sync with it) and adds no runtime code, framework or dependency.
 *
 * Vite 6 note: the returned plugin intentionally declares NO `apply` property
 * — Vite 6 filters plugins with `apply === command` (it does not honor
 * `apply: 'all'`), so the utility omits `apply` by default and the configs
 * must not pass one either; the plugin therefore runs for both `vite build`
 * and `vite dev` via the `configResolved` hook.
 */

import type { Plugin } from "vite";

/** Build scope the preparation stages (mirrors the utility's SCOPES). */
export type LegalScope = "web" | "extension" | "helper";

/**
 * Options accepted by `prepareLegalAssetsVitePlugin` / `prepareLegalAssets`.
 * Only `scope` is required: the repository root is derived from the utility's
 * own `import.meta.url` (scripts/..), never from the consumer's CWD. The
 * remaining overrides exist for test injection (fixtures) — production runs
 * pass no env-based bypass; there is none.
 */
export interface PrepareLegalAssetsOptions {
  /** Required: which scope to prepare and stage. */
  scope: LegalScope;
  /** Verified repository root (a directory containing package.json). Default: derived from the utility's location. */
  root?: string;
  /** Dist directory containing `legal/`. Default: `<root>/dist`. */
  distDir?: string;
  /** Staging destination. Default: the scope's contract destination under the repo root. */
  destDir?: string;
  /** Manifest runtime label. Default: the Bun version (or `node/<version>`) and platform. */
  runtime?: { bun: string; platform: string };
  /** Test-only: replaces the real npm regeneration step (must write both npm output files into `<distDir>/legal/npm/`). */
  regenerateNpm?: (input: { root: string; distDir: string }) => unknown | Promise<unknown>;
  /** Test-only: replaces the real offline native producer (helper scope; writes into `outDir`). */
  runNativeProducer?: (root: string, outDir: string) => void;
}

/** One staged (or assembled) contract file with its portable fingerprint. */
export interface PreparedLegalFile {
  name: string;
  bytes: number;
  sha256: string;
}

/** Result of a successful preparation/staging run. */
export interface PrepareLegalAssetsResult {
  scope: LegalScope;
  /** Destination label (repo-relative for the default destinations, as given otherwise). */
  stagedInto: string;
  stagedFiles: PreparedLegalFile[];
  /** Obsolete generated files of the other scope family removed after a successful staging. */
  removedObsolete: string[];
  /** True when the helper scope ran the offline native producer in this call. */
  nativeProduced: boolean;
  /** The npm material is regenerated on every run (no cache), so this is always true. */
  npmRegenerated: boolean;
}

/**
 * Fatal, human-readable preparation failure with a stable machine `code`
 * (e.g. `bad-input`, `bad-root`, `native-producer-failed`,
 * `destination-not-directory`, `unrecognized-destination`,
 * `staging-validation-failed`).
 */
export class PrepareLegalAssetsError extends Error {
  constructor(code: string, details: string[]);
  readonly code: string;
  readonly details: string[];
}

/**
 * Minimal Vite-compatible plugin: prepares and stages the given scope from
 * the `configResolved` hook — early enough for `vite dev` (before the
 * publicDir snapshot) and for `vite build` (before publicDir is copied into
 * the output). A preparation failure fails the build/dev start (no stale
 * fallback). No `apply` property (see the header note), no watch loop on the
 * generated public files.
 */
export function prepareLegalAssetsVitePlugin(options: PrepareLegalAssetsOptions): Plugin;

/** Prepare one scope (native producer preflight for `helper`) and stage the assembled files. Rejects with `PrepareLegalAssetsError` or the assembly's `SoftwareLegalError`. */
export function prepareLegalAssets(options: PrepareLegalAssetsOptions): Promise<PrepareLegalAssetsResult>;

/** Resolve the repository root: the explicit root must be a directory with a package.json; the default derives from the utility's import.meta.url. */
export function resolveRepoRoot(explicitRoot?: string): string;

/** Staging destination (repo-relative) per build scope. */
export const DEST_DIR_BY_SCOPE: Record<LegalScope, string>;

/** The plugin's registered Vite name. */
export const PLUGIN_NAME: string;

/** CLI entry (used by `bun scripts/prepare-legal-assets.mjs`). Returns the exit code. */
export function main(argv?: string[]): Promise<number>;
