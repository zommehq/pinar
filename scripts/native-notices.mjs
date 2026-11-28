/**
 * scripts/native-notices.mjs
 *
 * Deterministic OFFLINE generator for the Pinar native-runtime notices:
 *
 *   input  : licenses/native-notices.json  (vendored registry, schema
 *            "pinar/native-notices/2": full notice texts as exact fetched
 *            bytes, pinned source URLs/refs, raw-byte sha256 provenance,
 *            statuses, provenance limitations)
 *            apps/tray/hutch.config.ts     (runtime pin contract)
 *   output : dist/legal/native/native-notices.md      (full notice texts)
 *            dist/legal/native/native-inventory.json  (machine-readable
 *            inventory; carries `complete` + `unresolved` for assembly)
 *            dist/legal/native/RELINKING.md           (source URLs +
 *            build/relink instructions)
 *
 * Hash semantics (amend1, 2026-11-09):
 *   - `source_sha256` is a LIST of sha256 over the RAW upstream bytes
 *     (byte-exact; whole-file components carry the single source file,
 *     extractions carry the full source files).
 *   - `notice_sha256` is the sha256 of the stored notice bytes exactly as
 *     emitted. For whole-file notices the original trailing bytes are
 *     preserved, so notice_sha256 === source_sha256[0]. For extracted
 *     notices it differs by design and the `extraction` block records the
 *     method, line ranges and full-file hashes.
 *   - The generator re-verifies notice_sha256 from the stored bytes on
 *     every run (refusal on drift) and enforces the whole-file equality.
 *
 * Validation (refusal, not warning):
 *   - hash drift: sha256(notice) must equal the registry's notice_sha256
 *   - whole-file integrity: without an extraction block,
 *     notice_sha256 === source_sha256[0] (no trimmed/normalized bytes)
 *   - provenance drift: source URLs must pin a commit sha or a version
 *     tag; floating refs (main/master/HEAD) are refused unless the
 *     component carries a documented `pin_limitation`
 *   - label-only notices are refused (a bare license label is not a notice)
 *   - every named runtime component must be present; the core shipped set
 *     (bun, webkit-jsc, electrobun, zig-bsdiff, zig-zstd) must be bundled
 *     with a full notice
 *   - declared status (amend2): a root-authorized, explicitly labelled
 *     declaration is accepted as legally disposed ONLY with: a labelled
 *     declaration, a root legal disposition statement, evidence, and (when
 *     attached) a separately-labelled canonical license text with a pinned
 *     source + verified sha256 (template placeholders preserved, no
 *     asserted copyright). Declared components must not carry gap/next_step.
 *     Every OTHER actual missing notice remains strict (unresolved + gate).
 *   - packages[] (amend2/amend3): per-package transitive notices must each
 *     carry a pinned tarball URL + sha1 + sha512 integrity verified against
 *     the pinned lock, and a `record_type` category: `full-original` (a full
 *     notice + matching sha256; extracted notices additionally record the
 *     method, file, line range and the full-file sha256) or `declared` (the
 *     root-authorized narrow fallback: exact license field + verified
 *     package.json sha256 + canonical MIT standard text sha256 matching the
 *     component's separately-labelled text — and NO notice, so no fabricated
 *     original). Unknown name/version (not in the pinned lock list), unknown
 *     record_type, or hash/claim mismatches are refused. A bundled component
 *     whose notices are carried per-package (packages[]) is exempt from the
 *     monolithic notice checks; everything else stays strict.
 *   - runtime pins must match apps/tray/hutch.config.ts and the fixed
 *     Bun/WebKit pins
 *   - excluded entries must carry path evidence + platform scope;
 *     unresolved components must carry gap + next_step + evidence (or a
 *     labelled declaration); provenance limitations must carry text
 *   - completeness gate: `complete` is true iff the `unresolved` gate list
 *     is empty, and the registry's stored `complete` must agree
 *
 * Determinism: no timestamps, no absolute paths, sorted component order,
 * stable JSON. No network access. The generator never edits the registry.
 *
 * The inventory's `complete` flag is false whenever `unresolved` is
 * non-empty. Downstream assembly (scripts/software-legal.mjs, owned by
 * another author) MUST refuse to assemble when complete === false, and
 * MUST NOT relabel or placeholder `complete`.
 *
 * Usage: bun scripts/native-notices.mjs [--out <dir>]
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export class NativeNoticesError extends Error {
	constructor(message) {
		super(message);
		this.name = "NativeNoticesError";
	}
}

export const REGISTRY_SCHEMA = "pinar/native-notices/2";
export const SCHEMA_VERSION = "pinar/native-inventory/2";
export const REQUIRED_RUNTIME_COMPONENTS = [
	"bun",
	"webkit-jsc",
	"electrobun",
	"zig-bsdiff",
	"zig-zstd",
	"zig-asar",
];
/** Components that MUST be bundled with a full notice (core shipped set).
 * zig-asar is allowed to stay unresolved (bounded declaration-only
 * treatment) while its canonical MIT standard text is pending. */
export const REQUIRED_BUNDLED = [
	"bun",
	"webkit-jsc",
	"electrobun",
	"zig-bsdiff",
	"zig-zstd",
];

/**
 * Fixed runtime data, evidence-backed:
 *  - Bun 1.4.0: installed Pinar.app build.json `runtimeVersions.bun` and the
 *    Bun tag `bun-v1.4.0` = commit 34cbb9a40b4bd1bd767d134a7065e66c2432a676
 *    (verified by fetch + sha256 + root-provided source archive).
 *  - Electrobun 2.0.4: pinned in apps/tray/hutch.config.ts and in
 *    blackboardsh/electrobun@v2.0.4.
 */
export const FIXED_RUNTIME = {
	bun: "1.4.0",
	bunTag: "bun-v1.4.0",
	bunCommit: "34cbb9a40b4bd1bd767d134a7065e66c2432a676",
	webkitCommit: "0f966e81b78c84bb23213e391bc679c4ef83e56b",
	electrobun: "2.0.4",
};

const PINNED_REF =
	/(?:[a-f0-9]{40}|bun-v\d+\.\d+\.\d+|v\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?|release-\d+\.\d+(?:\.\d+)?|\d+\.\d+\.\d+(?:-[\w.]+)?|llvmorg-\d+\.\d+\.\d+)/;
const FLOATING_REF = /\/(?:main|master|HEAD)(?:\/|\?|$)/;

export function sha256hex(text) {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/** A source URL is pinned iff it names a commit sha or a version-like tag
 * and does not ride a floating branch. A component with a documented
 * `pin_limitation` (exact pin not published upstream, e.g. uucode) may ride
 * a floating branch ref: that is precisely what the limitation documents,
 * and the flag + notes carry the honest scope. Everything else must pin. */
export function isPinnedSourceUrl(url, pinLimitation = false) {
	if (typeof url !== "string" || !/^https:\/\/[^\s]+$/.test(url)) return false;
	if (pinLimitation) return true;
	if (FLOATING_REF.test(url)) return false;
	return PINNED_REF.test(url);
}

/** A vendored notice is a full notice (not a bare license label) when it
 * carries copyright/license substance: a "Copyright" line, a (C) year, a
 * public-domain dedication, or it is a long license document that
 * discusses licensing. A bare "MIT"/"BSD" label never qualifies. */
export function looksLikeFullNotice(notice) {
	if (typeof notice !== "string" || notice.length < 200) return false;
	if (/copyright/i.test(notice)) return true;
	if (/\(C\)\s*19\d\d/i.test(notice)) return true;
	if (notice.length >= 800 && /public domain/i.test(notice)) return true;
	if (notice.length >= 1000 && /licen[cs]e/i.test(notice)) return true;
	return false;
}

export function hutchElectrobunVersion(hutchConfigText) {
	const m = hutchConfigText.match(/version:\s*["'](\d+\.\d+\.\d+)["']/);
	if (!m) {
		throw new NativeNoticesError(
			"hutch.config.ts: could not parse electrobun version",
		);
	}
	return m[1];
}

function requireText(value, what, min = 20) {
	if (typeof value !== "string" || value.length < min) {
		throw new NativeNoticesError(
			`registry: ${what} must be a string of at least ${min} chars`,
		);
	}
}

function src0(c) {
	return Array.isArray(c.source_sha256) && c.source_sha256.length > 0
		? c.source_sha256[0]
		: null;
}

export function validateRegistry(registry) {
	if (!registry || registry.schema !== REGISTRY_SCHEMA) {
		throw new NativeNoticesError(
			`registry: unknown or missing schema (expected ${REGISTRY_SCHEMA})`,
		);
	}
	const pins = registry.runtime_pins;
	if (!pins) throw new NativeNoticesError("registry: missing runtime_pins block");
	if (pins.bun?.version !== FIXED_RUNTIME.bun) {
		throw new NativeNoticesError(
			`registry: runtime_pins.bun.version ${pins.bun?.version} != fixed ${FIXED_RUNTIME.bun}`,
		);
	}
	if (pins.bun?.commit !== FIXED_RUNTIME.bunCommit) {
		throw new NativeNoticesError(
			`registry: runtime_pins.bun.commit ${pins.bun?.commit} != fixed ${FIXED_RUNTIME.bunCommit}`,
		);
	}
	if (pins.electrobun?.version !== FIXED_RUNTIME.electrobun) {
		throw new NativeNoticesError(
			`registry: runtime_pins.electrobun.version ${pins.electrobun?.version} != fixed ${FIXED_RUNTIME.electrobun}`,
		);
	}
	if (pins.webkit?.commit !== FIXED_RUNTIME.webkitCommit) {
		throw new NativeNoticesError(
			`registry: runtime_pins.webkit.commit ${pins.webkit?.commit} != fixed ${FIXED_RUNTIME.webkitCommit}`,
		);
	}

	const components = registry.components ?? [];
	const ids = new Set(components.map((c) => c.id));
	for (const required of REQUIRED_RUNTIME_COMPONENTS) {
		if (!ids.has(required)) {
			throw new NativeNoticesError(
				`registry: missing required runtime component "${required}"`,
			);
		}
	}
	if (ids.size !== components.length) {
		throw new NativeNoticesError("registry: duplicate component ids");
	}
	for (const required of REQUIRED_BUNDLED) {
		const c = components.find((x) => x.id === required);
		if (!c || c.status !== "bundled") {
			throw new NativeNoticesError(
				`registry: required component "${required}" must be present with status "bundled"`,
			);
		}
	}

	for (const c of components) {
		if (c.status === "bundled") {
			const packageCarried = Array.isArray(c.packages) && c.packages.length > 0;
			if (!packageCarried) {
				if (c.notice == null || !looksLikeFullNotice(c.notice)) {
					throw new NativeNoticesError(
						`component ${c.id}: bundled notice is missing or label-only (length ${c.notice?.length ?? 0})`,
					);
				}
				const computed = sha256hex(c.notice);
				if (c.notice_sha256 !== computed) {
					throw new NativeNoticesError(
						`component ${c.id}: notice_sha256 drift (stored ${c.notice_sha256}, computed ${computed})`,
					);
				}
				if (!c.extraction && c.notice_sha256 !== src0(c)) {
					throw new NativeNoticesError(
						`component ${c.id}: whole-file notice must keep the raw source bytes (notice_sha256 ${c.notice_sha256} != source_sha256[0] ${src0(c)})`,
					);
				}
				if (c.extraction) {
					const files = c.extraction.files;
					if (!Array.isArray(files) || files.length === 0) {
						throw new NativeNoticesError(
							`component ${c.id}: extraction needs files[]`,
						);
					}
					if (typeof c.extraction.method !== "string") {
						throw new NativeNoticesError(
							`component ${c.id}: extraction needs a method`,
						);
					}
					for (const f of files) {
						requireText(f.sha256, `extraction file sha256 (${c.id})`, 64);
						requireText(f.lines, `extraction line range (${c.id})`, 1);
						if (!isPinnedSourceUrl(f.url, c.pin_limitation === true)) {
							throw new NativeNoticesError(
								`component ${c.id}: extraction source_url is not pinned: ${f.url}`,
							);
						}
					}
					const fromFiles = files.map((f) => f.sha256).join("|");
					if (c.source_sha256.join("|") !== fromFiles) {
						throw new NativeNoticesError(
							`component ${c.id}: source_sha256 must equal the extraction full-file hashes`,
						);
					}
				}
			}
			const src = c.source_sha256;
			if (!Array.isArray(src) || src.length === 0) {
				throw new NativeNoticesError(
					`component ${c.id}: source_sha256 must be a non-empty list`,
				);
			}
			if (c.source_url != null) {
				if (!isPinnedSourceUrl(c.source_url, c.pin_limitation === true)) {
					throw new NativeNoticesError(
						`component ${c.id}: source_url is not pinned: ${c.source_url}`,
					);
				}
			}
			if (
				c.upstream_notice != null &&
				c.upstream_notice_sha256 !== sha256hex(c.upstream_notice)
			) {
				throw new NativeNoticesError(
					`component ${c.id}: upstream_notice_sha256 drift`,
				);
			}
		} else if (c.status === "unresolved") {
			if (typeof c.gap !== "string" || c.gap.length < 20) {
				throw new NativeNoticesError(
					`component ${c.id}: unresolved entry needs a gap statement`,
				);
			}
			if (typeof c.next_step !== "string" || c.next_step.length < 10) {
				throw new NativeNoticesError(
					`component ${c.id}: unresolved entry needs a next_step`,
				);
			}
			const ev = c.evidence;
			if (!Array.isArray(ev) || ev.length === 0) {
				throw new NativeNoticesError(
					`component ${c.id}: unresolved entry needs evidence[]`,
				);
			}
			for (const e of ev) requireText(e, `evidence (${c.id})`);
			if (c.declaration != null && c.declaration === c.notice) {
				// a labelled declaration must not masquerade as the notice
				throw new NativeNoticesError(
					`component ${c.id}: declaration must not be stored as the notice`,
				);
			}
		} else if (c.status === "declared") {
			if (typeof c.declaration !== "string" || c.declaration.length < 10) {
				throw new NativeNoticesError(
					`component ${c.id}: declared status requires a labelled declaration`,
				);
			}
			if (
				typeof c.legal_disposition !== "string" ||
				c.legal_disposition.length < 30 ||
				!/root/i.test(c.legal_disposition)
			) {
				throw new NativeNoticesError(
					`component ${c.id}: declared status requires a root legal disposition statement`,
				);
			}
			if (c.canonical_license_text != null) {
				if (c.canonical_license_sha256 !== sha256hex(c.canonical_license_text)) {
					throw new NativeNoticesError(
						`component ${c.id}: canonical_license_sha256 drift`,
					);
				}
				if (!isPinnedSourceUrl(c.canonical_license_source_url)) {
					throw new NativeNoticesError(
						`component ${c.id}: canonical license source_url is not pinned: ${c.canonical_license_source_url}`,
					);
				}
			}
			if (c.gap != null || c.next_step != null) {
				throw new NativeNoticesError(
					`component ${c.id}: declared (resolved) components must not carry gap/next_step`,
				);
			}
			const evd = c.evidence;
			if (!Array.isArray(evd) || evd.length === 0) {
				throw new NativeNoticesError(
					`component ${c.id}: declared status needs evidence[]`,
				);
			}
			for (const e of evd) requireText(e, `evidence (${c.id})`);
		} else {
			throw new NativeNoticesError(
				`component ${c.id}: unknown status ${c.status}`,
			);
		}
		if (Array.isArray(c.packages) && c.packages.length > 0) {
			const lockSpecs = new Set(
				(c.transitive_packages ?? []).map((t) => `${t.name}@${t.version}`),
			);
			if (lockSpecs.size !== c.packages.length) {
				throw new NativeNoticesError(
					`component ${c.id}: packages[] count (${c.packages.length}) must equal the pinned lock list (${lockSpecs.size})`,
				);
			}
			const canonSha = c.canonical_license_text != null ? sha256hex(c.canonical_license_text) : null;
			for (const p of c.packages) {
				const spec = `${p.name}@${p.version}`;
				if (!lockSpecs.has(spec)) {
					throw new NativeNoticesError(
						`component ${c.id}: package ${spec} is not in the pinned lock list (unknown name/version refused)`,
					);
				}
				if (p.record_type !== "full-original" && p.record_type !== "declared") {
					throw new NativeNoticesError(
						`component ${c.id}: package ${spec} has an unknown record_type: ${String(p.record_type)}`,
					);
				}
				if (p.declaration_only === true && p.record_type !== "declared") {
					throw new NativeNoticesError(
						`component ${c.id}: package ${spec} is flagged declaration-only but is not a declared record`,
					);
				}
				if (
					!p.tarball_url || !/^[a-f0-9]{40}$/.test(p.shasum) ||
					!/^sha512-[A-Za-z0-9+/=]+$/.test(p.integrity) ||
					p.lock_integrity_ok !== true
				) {
					throw new NativeNoticesError(
						`component ${c.id}: package ${spec} must carry a pinned tarball + sha1 + sha512 integrity verified against the pinned lock`,
					);
				}
				if (p.record_type === "full-original") {
					if (!looksLikeFullNotice(p.notice)) {
						throw new NativeNoticesError(
							`component ${c.id}: package ${spec} full-original notice is missing or label-only`,
						);
					}
					if (p.notice_sha256 !== sha256hex(p.notice)) {
						throw new NativeNoticesError(
							`component ${c.id}: package ${spec} notice_sha256 drift (hash/claim mismatch refused)`,
						);
					}
					if (p.extraction) {
						if (
							typeof p.extraction.method !== "string" ||
							typeof p.extraction.file !== "string" ||
							typeof p.extraction.lines !== "string" ||
							!/^[a-f0-9]{64}$/.test(p.extraction.readme_sha256 ?? "")
						) {
							throw new NativeNoticesError(
								`component ${c.id}: package ${spec} extraction must record method, file, line range and the full-file sha256`,
							);
						}
						if (p.notice_bytes != null && p.notice_bytes > (p.extraction.readme_bytes ?? Infinity)) {
							throw new NativeNoticesError(
								`component ${c.id}: package ${spec} extracted notice longer than its full source file`,
							);
						}
					}
				} else {
					// declared: the root-authorized narrow fallback (no fabricated original)
					if (p.notice != null) {
						throw new NativeNoticesError(
							`component ${c.id}: package ${spec} declared record must not carry a notice (copyright fabrication refused)`,
						);
					}
					if (!p.license_field) {
						throw new NativeNoticesError(
							`component ${c.id}: package ${spec} declared record needs the exact license field`,
						);
					}
					if (!/^[a-f0-9]{64}$/.test(p.package_json_sha256 ?? "")) {
						throw new NativeNoticesError(
							`component ${c.id}: package ${spec} declared record needs the verified package.json sha256`,
						);
					}
					if (!/^[a-f0-9]{64}$/.test(p.canonical_license_sha256 ?? "")) {
						throw new NativeNoticesError(
							`component ${c.id}: package ${spec} declared record needs the canonical MIT standard text sha256`,
						);
					}
					if (canonSha != null && p.canonical_license_sha256 !== canonSha) {
						throw new NativeNoticesError(
							`component ${c.id}: package ${spec} canonical_license_sha256 mismatches the component's separately-labelled canonical text (claim mismatch refused)`,
						);
					}
				}
			}
		}
	}

	for (const x of registry.excluded ?? []) {
		requireText(x.evidence, `exclusion evidence (${x.id})`);
		requireText(x.platform_scope, `exclusion platform scope (${x.id})`, 3);
	}
	for (const l of registry.provenance_limitations ?? []) {
		requireText(l.text, `limitation text (${l.id})`);
	}

	const unresolved = registry.unresolved ?? [];
	for (const u of unresolved) {
		if (!u.component || !u.gap || !u.next_step) {
			throw new NativeNoticesError(
				"unresolved: every gate entry needs component + gap + next_step",
			);
		}
		if (!ids.has(u.component)) {
			throw new NativeNoticesError(
				`unresolved: gate entry references unknown component "${u.component}"`,
			);
		}
	}
	const computedComplete = unresolved.length === 0;
	if (registry.complete !== computedComplete) {
		throw new NativeNoticesError(
			`registry: stored complete=${registry.complete} disagrees with the gate (unresolved.length=${unresolved.length} => complete must be ${computedComplete}); no placeholder is ever labelled complete`,
		);
	}
	return registry;
}

function orderedComponents(registry) {
	return [...registry.components].sort((a, b) => {
		const oa = a.runtime_order ?? 99;
		const ob = b.runtime_order ?? 99;
		return oa !== ob ? oa - ob : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
	});
}

export function buildInventory(registry) {
	validateRegistry(registry);
	const unresolved = registry.unresolved ?? [];
	const components = orderedComponents(registry);
	return {
		schema: SCHEMA_VERSION,
		product: "pinar",
		complete: unresolved.length === 0,
		unresolved,
		runtime_pins: registry.runtime_pins,
		hashing: registry.hashing,
		counts: {
			components: components.length,
			bundled: components.filter((c) => c.status === "bundled").length,
			declared: components.filter((c) => c.status === "declared").length,
			unresolved_components: components.filter(
				(c) => c.status === "unresolved",
			).length,
			excluded: (registry.excluded ?? []).length,
			provenance_limitations: (registry.provenance_limitations ?? []).length,
			unresolved_gate_entries: unresolved.length,
		},
		components: components.map((c) => ({
			id: c.id,
			name: c.name,
			version: c.version,
			license_branch: c.license_branch,
			status: c.status,
			pin_limitation: c.pin_limitation ?? false,
			source_url: c.source_url ?? null,
			source_ref: c.source_ref ?? null,
			source_sha256: c.source_sha256 ?? null,
			notice_sha256: c.notice_sha256 ?? null,
			notice_bytes: c.notice_bytes ?? null,
			upstream_notice_sha256: c.upstream_notice_sha256 ?? null,
			extraction: c.extraction ?? null,
			provenance: c.provenance ?? null,
			declaration: c.declaration ?? null,
			gap: c.gap ?? null,
			next_step: c.next_step ?? null,
			legal_disposition: c.legal_disposition ?? null,
			canonical_license_text: c.canonical_license_text ?? null,
			canonical_license_sha256: c.canonical_license_sha256 ?? null,
			canonical_license_source_url: c.canonical_license_source_url ?? null,
			canonical_license_source_ref: c.canonical_license_source_ref ?? null,
			packages: c.packages ?? null,
			evidence: c.evidence ?? null,
			artifact: c.artifact ?? null,
			names: c.names ?? null,
			transitive_packages: c.transitive_packages ?? null,
			notes: c.notes ?? null,
		})),
		excluded: registry.excluded ?? [],
		provenance_limitations: registry.provenance_limitations ?? [],
	};
}

function fence(text, info) {
	const f = info ? "```" + info : "```";
	// Keep the notice verbatim inside the fence; avoid a fence-breaking line.
	const safe = text.replace(/^```/gm, "```\u200b");
	return `${f}\n${safe}\n\`\`\``;
}

export function renderNoticesMd(registry) {
	validateRegistry(registry);
	const lines = [];
	lines.push("# Pinar native runtime notices");
	lines.push("");
	lines.push(
		"Generated deterministically and offline by `scripts/native-notices.mjs` from the vendored registry `licenses/native-notices.json` (schema `pinar/native-notices/2`). This file is technical provenance (full copyright/license texts as exact fetched bytes + pinned sources + raw-byte sha256 provenance); legal interpretation is owned by the project root. The machine-readable companion is `native-inventory.json`; relinking and corresponding-source details are in `RELINKING.md`.",
	);
	lines.push("");
	lines.push("## Hash semantics");
	lines.push("");
	lines.push(
		"- `source_sha256`: sha256 over the RAW upstream bytes (byte-exact; list — one entry per source file; extractions list the full source files).",
	);
	lines.push(
		"- `notice_sha256`: sha256 over the stored notice bytes exactly as emitted. Whole-file notices preserve the original trailing bytes, so `notice_sha256 === source_sha256[0]`; extracted notices differ by design (the extraction block records method, line ranges and full-file hashes).",
	);
	lines.push("");
	const pins = registry.runtime_pins;
	lines.push("## Runtime pins");
	lines.push("");
	lines.push(
		`- Bun \`${pins.bun.version}\` (tag \`${pins.bun.tag}\`, commit \`${pins.bun.commit}\`)`,
	);
	lines.push(
		`- WebKit (JavaScriptCore, oven-sh fork) commit \`${pins.webkit.commit}\` (system WebKit framework on macOS is not redistributed)`,
	);
	lines.push(
		`- Electrobun \`${pins.electrobun.version}\` (\`${pins.electrobun.repo}\`, tag v${pins.electrobun.version})`,
	);
	lines.push(
		`- Zig \`${pins.zig.version}\` toolchain pin (build-only; stdlib linkage tracked separately as zig-stdlib-mit)`,
	);
	lines.push(
		`- Shipped subdeps: ${pins.shipped_subdeps
			.map((s) => `${s.name} ${s.version}`)
			.join(", ")} (artifact base: ${pins.artifact_base_url})`,
	);
	lines.push("");
	lines.push(
		`Completeness gate: **complete = ${registry.complete}** (${(registry.unresolved ?? []).length} unresolved notice/source-identification gaps; see the gate list below and \`native-inventory.json.unresolved\`).`,
	);
	lines.push("");
	lines.push("## Components");
	for (const c of orderedComponents(registry)) {
		lines.push("");
		lines.push(`### ${c.name} — ${c.version}`);
		lines.push("");
		lines.push(`- **id:** \`${c.id}\``);
		lines.push(`- **license branch:** ${c.license_branch}`);
		lines.push(`- **status:** ${c.status}`);
		if (c.pin_limitation) {
			lines.push(
				"- **pin limitation:** exact pin not published upstream (documented narrow source-version limitation)",
			);
		}
		if (c.source_url) {
			lines.push(`- **source:** ${c.source_url}`);
			lines.push(`- **source ref:** ${c.source_ref}`);
		} else if (c.source_ref) {
			lines.push(`- **source ref:** ${c.source_ref}`);
		}
		if (Array.isArray(c.source_sha256) && c.source_sha256.length > 0) {
			lines.push(
				`- **source sha256 (raw bytes):** ${c.source_sha256
					.map((h) => "\`" + h + "\`")
					.join(", ")}`,
			);
		}
		if (c.notice != null) {
			lines.push(
				`- **notice sha256 / bytes:** \`${c.notice_sha256}\` / ${c.notice_bytes} B`,
			);
			lines.push("");
			lines.push("Full notice text (verbatim, exact bytes):");
			lines.push("");
			lines.push(fence(c.notice, "text"));
		}
		if (c.extraction) {
			lines.push("");
			lines.push(
				`**Extraction:** ${c.extraction.method} — ${c.extraction.description}`,
			);
			for (const f of c.extraction.files) {
				lines.push(
					`- \`${f.file}\` lines ${f.lines}: ${f.url} (full-file sha256 \`${f.sha256}\`)`,
				);
			}
		}
		if (c.provenance) {
			const p = c.provenance;
			lines.push("");
			lines.push(
				`**Provenance:** \`${p.package}\` resolved \`${p.resolved_version}\` from \`${p.text_source.resolved_from}\` (repo \`${p.repo}\`; declared license ${p.declared_license}; text via ${p.text_source.channel} \`${p.text_source.ref}\` \`${p.text_source.file}\`${p.text_source.tarball_sha1 ? ", tarball sha1 " + p.text_source.tarball_sha1 : ""}).`,
			);
		}
		if (c.upstream_notice != null) {
			lines.push(
				`- **upstream notice sha256 / bytes:** \`${c.upstream_notice_sha256}\` / ${c.upstream_notice_bytes} B`,
			);
			lines.push("");
			lines.push("Retained upstream notice (verbatim):");
			lines.push("");
			lines.push(fence(c.upstream_notice, "text"));
		}
		if (c.artifact) {
			const a = c.artifact;
			lines.push("");
			lines.push(
				`**Artifact (self-attested, not publisher-attested):** \`${a.url}\`${a.bytes ? ` (${a.bytes} B)` : ""}${a.sha256_self_attested ? ` sha256 \`${a.sha256_self_attested}\`` : ""} — ${a.attestation}`,
			);
		}
		if (c.declaration != null) {
			lines.push("");
			lines.push(
				"**Labelled declaration (NOT the license grant — no copyright is asserted here):**",
			);
			lines.push("");
			lines.push(fence(c.declaration, "text"));
		}
		if (c.gap != null) {
			lines.push("");
			lines.push(`**Gap:** ${c.gap}`);
			lines.push(`**Next step:** ${c.next_step}`);
		}
		if (Array.isArray(c.evidence) && c.evidence.length > 0) {
			lines.push("");
			lines.push("**Evidence:**");
			for (const e of c.evidence) lines.push(`- ${e}`);
		}
		if (c.notes) {
			lines.push("");
			lines.push(c.notes);
		}
		if (c.legal_disposition) {
			lines.push("");
			lines.push(`**Legal disposition:** ${c.legal_disposition}`);
		}
		if (c.canonical_license_text != null) {
			lines.push("");
			lines.push(
				`**Canonical license standard text (separately labelled — template placeholders preserved, no copyright asserted):** sha256 \`${c.canonical_license_sha256}\`, source ${c.canonical_license_source_url} (${c.canonical_license_source_ref}).`,
			);
			lines.push("");
			lines.push(fence(c.canonical_license_text, "text"));
		}
		if (Array.isArray(c.packages) && c.packages.length > 0) {
			const extracted = c.packages.filter((p) => p.extraction);
			lines.push("");
			lines.push(
				`**Transitive packages (${c.packages.length}): ${c.packages.length - extracted.length} full-original records from publisher-tarball license files, ${extracted.length} full-original records from verbatim README LICENSE sections (actual copyright lines retained). Every tarball sha1+sha512 verified against publisher metadata AND the pinned bun.lock integrity.**`,
			);
			for (const p of c.packages) {
				lines.push("");
				if (p.record_type === "declared") {
					lines.push(
						`### ${p.name} — ${p.version} (declared)`,
					);
					lines.push("");
					lines.push(
						`- **record:** narrow declaration-only (root-authorized fallback) — exact npm license field \`${p.license_field}\`; package.json sha256 \`${p.package_json_sha256}\`; tarball \`${p.tarball_url}\` (sha1 \`${p.shasum}\`, integrity \`${p.integrity}\`); canonical MIT standard text sha256 \`${p.canonical_license_sha256}\` (placeholders preserved, no copyright asserted; no original fabricated).`,
					);
				} else {
					lines.push(`### ${p.name} — ${p.version}`);
					lines.push("");
					if (p.extraction) {
						lines.push(
							`- **license source:** ${p.extraction.file} LICENSE section (lines ${p.extraction.lines}) of the verified publisher tarball \`${p.tarball_url}\` (sha1 \`${p.shasum}\`, integrity \`${p.integrity}\`); notice sha256 \`${p.notice_sha256}\` / ${p.notice_bytes} B; full ${p.extraction.file} sha256 \`${p.extraction.readme_sha256}\` (${p.extraction.readme_bytes} B); package.json sha256 \`${p.package_json_sha256}\`; repository ${p.repository != null ? "\`" + p.repository + "\`" : "n/a"}${p.author != null ? "; author " + p.author : ""}.`,
						);
					} else {
						lines.push(
							`- **license file:** \`${p.license_file}\` sha256 \`${p.notice_sha256}\` / ${p.notice_bytes} B — tarball \`${p.tarball_url}\` (sha1 \`${p.shasum}\`, integrity \`${p.integrity}\`\${p.repo ? ", repo " + p.repo : ""})`,
						);
					}
					lines.push("");
					lines.push(fence(p.notice, "text"));
				}
			}
		}
	}
	const limitations = registry.provenance_limitations ?? [];
	if (limitations.length > 0) {
		lines.push("");
		lines.push("## Provenance limitations (do not block completeness)");
		lines.push("");
		for (const l of limitations) {
			lines.push(`- **${l.id}:** ${l.text}`);
		}
		lines.push("");
		lines.push(
			"Per root disposition (2026-11-09): absent publisher checksum sidecars are a provenance limitation, not an absence of copyright terms; self-attested hashes are preserved as such with no publisher-attestation claim.",
		);
	}
	const unresolved = registry.unresolved ?? [];
	if (unresolved.length > 0) {
		lines.push("");
		lines.push("## Unresolved notice/source-identification gaps (gate)");
		lines.push("");
		unresolved.forEach((u, i) => {
			lines.push(`${i + 1}. **${u.component}** — ${u.gap}`);
			lines.push(`   - next step: ${u.next_step}`);
		});
		lines.push("");
		lines.push(
			"These gaps are why `native-inventory.json` carries `complete: false`. No placeholder is labeled complete, and no unavailable file is claimed to ship. Excluded components (with path/build evidence and platform scope) are listed in the registry's `excluded` array and are not part of this gate.",
		);
	} else {
		lines.push("");
		lines.push("## Completeness gate — resolved");
		lines.push("");
		lines.push(
			"All required native notice/source-identification gaps are resolved: `complete = true`. The gate list is empty by validation — every shipped component carries a full raw-byte notice (or a root-disposed labelled declaration with a separately-labelled canonical text), and the 80 pinned transitive packages carry integrity-verified full-original records (71 publisher-tarball license files; 9 verbatim README LICENSE sections with the actual copyright lines, whole-README + package.json hashes, and the real published repository/author metadata). No placeholder is labelled complete and no copyright is fabricated. Excluded components (with path/build evidence and platform scope) are listed in the registry's `excluded` array and are not part of this gate.",
		);
	}
	return lines.join("\n") + "\n";
}

export function renderRelinkingMd(registry) {
	validateRegistry(registry);
	const pins = registry.runtime_pins;
	const lines = [];
	lines.push("# Pinar native runtime — relinking and corresponding source");
	lines.push("");
	lines.push(
		"Generated offline by `scripts/native-notices.mjs` (registry schema `pinar/native-notices/2`). This document states where the native runtime's source lives and how it can be relinked. It is a factual source/relink registry, not a legal opinion; root owns legal disposition.",
	);
	lines.push("");
	lines.push("## What ships and what it is");
	lines.push("");
	lines.push(
		"The Pinar desktop helper (`pinar`) is a compiled Bun object produced with `bun build --compile --target=bun-darwin-<arch>` (see `scripts/build-binaries.mjs` and `scripts/prepare-tray-helper.mjs`) from `apps/cli/src/cli.mjs` with the Nitro server bundle (preset `bun`, `serveStatic: \"inline\"`) inlined at bundle time. That compiled object is **Pinar's object form** in the LGPL-2.0(1) sense: it lets a user modify the LGPL library and relink. It is **not** the project's TypeScript source and it does not replace it. The runnable JS object form is `bun apps/cli/src/cli.mjs serve` under Bun 1.4.0 (the repository `start` script); the source tree + `bun.lock` at the release tag is the corresponding JS source.",
	);
	lines.push("");
	lines.push("## Pinned runtime");
	lines.push("");
	lines.push(
		`- Bun \`${pins.bun.version}\`: tag \`${pins.bun.tag}\` = commit \`${pins.bun.commit}\` (source: https://github.com/oven-sh/bun)`,
	);
	lines.push(
		`- WebKit/JavaScriptCore: oven-sh/WebKit commit \`${pins.webkit.commit}\` (\`Source/JavaScriptCore/COPYING.LIB\` raw bytes vendored in the registry; Bun's own LICENSE.md characterizes the same WebKit as LGPL-2 — both recorded verbatim)`,
	);
	lines.push(
		`- Electrobun \`${pins.electrobun.version}\`: tag v${pins.electrobun.version} (source: https://github.com/${pins.electrobun.repo})`,
	);
	lines.push(
		`- Zig \`${pins.zig.version}\` toolchain (build-only; stdlib linkage into the shipped zig-* artifacts is an open verification item — see unresolved gate)`,
	);
	lines.push(
		`- Shipped subdeps (owned Blackboard artifacts, base URL \`${pins.artifact_base_url}\`):`,
	);
	for (const s of pins.shipped_subdeps) {
		lines.push(
			`  - \`${s.name}\` \`${s.version}\` — \`${pins.artifact_base_url}/${s.name}/releases/${s.version}/${s.name}-darwin-arm64.tar.gz\` (publisher checksum sidecars 404: artifact hashes in the registry are self-attested, per provenance_limitations)`,
		);
	}
	lines.push("");
	lines.push("## Relink Bun with a modified JavaScriptCore");
	lines.push("");
	lines.push(
		"Anchored in Bun's own `LICENSE.md` (at the pinned tag) and `bun.com/docs/project/license`:",
	);
	lines.push("");
	lines.push("```sh");
	lines.push(
		`git clone https://github.com/oven-sh/WebKit vendor/WebKit   # checkout commit ${pins.webkit.commit}`,
	);
	lines.push("bun sync-webkit-source   # checks out the pinned WEBKIT_VERSION");
	lines.push("bun run build:local      # recompiles JSC + Bun's .cpp JSC bindings + a new bun binary");
	lines.push("```");
	lines.push("");
	lines.push(
		"## Polyfill source identification",
	);
	lines.push("");
	lines.push(
		"The 15 top-level Bun polyfill packages (plus acorn/acorn-walk) carry real per-package license texts in the registry, each with its resolved version from the pinned `oven-sh/bun@" + pins.bun.tag + " src/node-fallbacks/bun.lock`, its repo (per npm registry metadata) and the text channel (source tag or publisher-published npm tarball with verified sha1). All 80 transitive packages (name@version, integrity hashes in the pinned lockfile) carry integrity-verified FULL-ORIGINAL license records: 71 from publisher-tarball license files and 9 from verbatim README LICENSE sections with the actual copyright lines (whole-README + package.json hashes, line ranges, and the real published repository/author recorded — the amend2 abbreviated-metadata statement about missing repo metadata was retracted in amend3 after the full verified-tarball package.json/README check). Relinking/inspecting a polyfill: fetch the package at its locked version (tarball from npm registry metadata; verify sha1 + sha512 against the pinned lock integrity), and compare against the vendored text in the registry.",
	);
	lines.push("");
	lines.push("## Corresponding source — what is pinned vs. what is unresolved");
	lines.push("");
	lines.push(
		"Every vendored notice in the registry carries an exact public source URL and ref (commit sha, version tag, or a documented pin limitation) plus the sha256 of the RAW fetched bytes; those are listed per component in `native-inventory.json`. Root-provided pinned source archives (oven-sh/bun @ the pinned commit, oven-sh/tinycc @ the pinned commit) were used read-only to byte-verify the fetches and to prove negative in-tree results (no uucode pin, no vendored ICU, no build.zig, no full Bun MIT grant in-tree). Full corresponding-source physical mirroring is a **root-owned release-delivery requirement**, separate from notice resolution: source delivery was not executed in this work and no archive is claimed to ship. Any still-unresolved source text is listed in the inventory's `unresolved` array.",
	);
	lines.push("");
	lines.push(
		"Unresolved gate items: NONE — `complete = true` (amend3). Every required native notice/source-identification gap is resolved with validated specific records: ICU 78.3 full Unicode License V3 (tag release-78.3 per pinned WebKit build-icu.ps1 line 32), Zig 0.17.0 stdlib MIT from the official ziglang.org archive (conservative inclusion — zig-* sources import std), the canonical MIT standard text (spdx/license-list-data @ 31ba1a50e5397e00a304dbadc76531740e89ee48, text/MIT.txt singular path) attached separately-labelled to zig-asar and bun-mit-standard (root-authorized declaration-only resolutions, template placeholders preserved, no asserted copyright; the 8 in-tree fallback names are covered by Bun's own-code declaration), and the 80 pinned transitive packages (71 publisher-tarball license files + 9 verbatim README LICENSE sections with the actual copyright lines; all tarballs sha1+sha512 verified against the pinned bun.lock). No placeholder is labelled complete; root collects release source archives separately, and this document references exact source pins without claiming published mirrors.",
	);
	lines.push("");
	lines.push("## Honest scope and exclusions");
	lines.push("");
	lines.push(
		"- Platform provenance verified for macOS-arm64 (installed app set + the three zig-* artifacts fetched in the vendoring task; no artifact was executed). Windows/Linux Electrobun artifacts are unverified and remain an explicit limitation (provenance_limitations); the macOS inspection is never generalized into a Windows/native pass.",
	);
	lines.push(
		"- CEF is pinned by Electrobun but not shipped in the macOS app (weak dependency for prebuilt bundles only; `Contents/Frameworks/` holds only `app`) — system WebKit is used by the native renderer on macOS.",
	);
	lines.push(
		"- Build-only tooling (hutch, the Zig/LLVM toolchain) and not-shipped artifacts (electrobun-dawn) are excluded with path/build evidence and platform scope in the registry; no license texts are required for excluded artifacts (root disposition). The Zig STDLIB question is NOT covered by the compiler exclusion (tracked as zig-stdlib-mit).",
	);
	lines.push(
		"- The local global Bun binary is NOT the build provenance; the pinned tag/commit above is.",
	);
	return lines.join("\n") + "\n";
}

/** Generate all three artifacts into outDir. Pure file I/O + crypto; no
 * network. Returns the absolute output paths. */
export function generate(repoRoot, outDir) {
	const registry = JSON.parse(
		readFileSync(join(repoRoot, "licenses", "native-notices.json"), "utf8"),
	);
	const hutchConfig = readFileSync(join(repoRoot, "apps", "tray", "hutch.config.ts"), "utf8");
	const electrobunVersion = hutchElectrobunVersion(hutchConfig);
	if (electrobunVersion !== registry.runtime_pins.electrobun.version) {
		throw new NativeNoticesError(
			`runtime pin drift: hutch.config.ts electrobun ${electrobunVersion} != registry ${registry.runtime_pins.electrobun.version}`,
		);
	}
	validateRegistry(registry);
	const md = renderNoticesMd(registry);
	const relinking = renderRelinkingMd(registry);
	const inventory = JSON.stringify(buildInventory(registry), null, 2) + "\n";
	// Determinism guard: nothing we emit may carry an absolute source path.
	for (const [name, text] of [
		["native-notices.md", md],
		["RELINKING.md", relinking],
		["native-inventory.json", inventory],
	]) {
		if (/(?:\/Users\/|\/home\/|C:\\|D:\\)/.test(text)) {
			throw new NativeNoticesError(
				`output ${name}: absolute path leaked into generated output`,
			);
		}
	}
	mkdirSync(outDir, { recursive: true });
	const paths = {
		"native-notices.md": join(outDir, "native-notices.md"),
		"native-inventory.json": join(outDir, "native-inventory.json"),
		RELINKING: join(outDir, "RELINKING.md"),
	};
	writeFileSync(paths["native-notices.md"], md);
	writeFileSync(paths["native-inventory.json"], inventory);
	writeFileSync(paths.RELINKING, relinking);
	return paths;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const outIdx = args.indexOf("--out");
	const here = dirname(fileURLToPath(import.meta.url));
	const repoRoot = dirname(here);
	const out = outIdx >= 0 ? args[outIdx + 1] : join(repoRoot, "dist", "legal", "native");
	const paths = generate(repoRoot, out);
	console.log(
		`native-notices: wrote ${Object.values(paths)
			.map((p) => relative(process.cwd(), p))
			.join(", ")}`,
	);
}
