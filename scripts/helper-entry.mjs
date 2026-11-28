// PIN-88 — helper entry: legal flags over the embedded CLI object.
//
// Documented build layout (fixed for the assembly author):
//   scripts/helper-entry.mjs            (this file)
//   dist/legal/helper/pinar.mjs         (built by scripts/helper-object.mjs AFTER
//                                        the caller has built the local Nitro
//                                        server output: bun run build:local)
//   dist/legal/helper/EULA.md, THIRD-PARTY-NOTICES.md,
//   dist/legal/helper/LEGACY-LICENSE.txt, dist/legal/helper/RELINKING.md
//                                        (legal input texts supplied IN this
//                                        directory by the assembly author; the
//                                        builder reads them from here and never
//                                        recopies or overwrites them — the
//                                        assembly's legal-manifest.json stays
//                                        untouched beside the builder's
//                                        manifest.json)
//
// Two supported run modes, no mode sniffing required:
//   1. Source mode (uncompiled): `bun scripts/helper-entry.mjs <flag>` — the
//      static imports below resolve to ../dist/legal/helper/ on disk.
//   2. Compiled helper: `bun build --compile --format=esm
//      --outfile dist/legal/helper/helper scripts/helper-entry.mjs` — the
//      object and the legal texts are embedded; `Bun.file(objectUrl)` reads
//      the embedded bytes (executed root proof: byte-exact extraction).
//
// Flags (checked before the object is imported, so no storage/server
// initialization happens):
//   --license              exact EULA.md bytes on stdout, exit 0
//   --third-party-notices  exact THIRD-PARTY-NOTICES.md bytes, exit 0
//   --legacy-license       exact LEGACY-LICENSE.txt bytes, exit 0
//   --relinking            exact RELINKING.md bytes, exit 0
//   --relink-object        exact pinar.mjs bytes on stdout, exit 0
//   --relink-manifest      exact builder manifest.json bytes on stdout,
//                          exit 0 (the portable expected-hash record: object
//                          and material sha256, so an extraction can be
//                          verified without access to any build machine)
//   --help / -h            one discoverability line printed to stderr BEFORE
//                          the object is imported. The original CLI has no
//                          dedicated help support: --help takes the
//                          unknown-arg path (usage to stderr, process.exit(2)),
//                          which the object still owns from the import on.
//                          No process.exit patching — the final await import
//                          below is the single path for all non-flag argv.
// Any other argv (including no args) is forwarded to the object: normal
// serve/status/stop/install/install-hooks/--version behavior stays owned by
// the real CLI (its top-level dispatch runs on import — verified: cli.mjs
// has no import.meta.main guard). Unknown args keep the original exit-2
// usage behavior. Users who want output files redirect stdout; there is no
// arbitrary output-path flag (no destructive path API).

import objectUrl from "../dist/legal/helper/pinar.mjs" with { type: "file" };
import eula from "../dist/legal/helper/EULA.md" with { type: "text" };
import thirdPartyNotices from "../dist/legal/helper/THIRD-PARTY-NOTICES.md" with { type: "text" };
import legacyLicense from "../dist/legal/helper/LEGACY-LICENSE.txt" with { type: "text" };
import relinking from "../dist/legal/helper/RELINKING.md" with { type: "text" };
import manifest from "../dist/legal/helper/manifest.json" with { type: "text" };

const LEGAL_LINE =
  "Legal: pinar --license | --third-party-notices | --legacy-license | --relinking | --relink-object | --relink-manifest";

const legalFlags = new Map([
  ["--license", eula],
  ["--third-party-notices", thirdPartyNotices],
  ["--legacy-license", legacyLicense],
  ["--relinking", relinking],
]);

const userArgs = process.argv.slice(2);
const first = userArgs[0];

async function printAndExit(value) {
  // A pipe can apply backpressure. Exiting immediately after write() loses
  // the buffered tail of large notices or the extracted helper object.
  await new Promise((resolve, reject) => {
    process.stdout.write(value, (error) => error ? reject(error) : resolve());
  });
  process.exit(0);
}

if (legalFlags.has(first)) {
  await printAndExit(legalFlags.get(first));
}

if (first === "--relink-object") {
  await printAndExit(new Uint8Array(await Bun.file(objectUrl).arrayBuffer()));
}

if (first === "--relink-manifest") {
  // The builder's manifest.json (object + material sha256), embedded by the
  // same file/text loader as the legal texts. Exact bytes, exit 0, before any
  // storage or object import — no arbitrary path API, no manifest generator.
  await printAndExit(manifest);
}

if (first === "--help" || first === "-h") {
  // Discoverability only, printed BEFORE the object import. The original
  // CLI has no help support of its own (--help takes its unknown-arg path:
  // usage to stderr, exit 2), so nothing here changes its output or exit
  // code — no process.exit patching, single import path below.
  process.stderr.write(`${LEGAL_LINE}\n`);
}

// Normal argv (including no args, and --help/-h after the line above):
// the real CLI's top-level dispatch runs here and owns everything.
await import(objectUrl);
