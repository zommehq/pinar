import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { helperCompilePlan, pngsToIco, run } from "./prepare-tray-helper.mjs";

describe("prepare-tray-helper", () => {
	test("compiles a Darwin helper named pinar", () => {
		expect(helperCompilePlan("darwin", "arm64")).toEqual({
			bunTarget: "bun-darwin-arm64",
			outfileName: "pinar",
		});
	});

	test("compiles a Windows helper named pinar.exe", () => {
		expect(helperCompilePlan("win32", "x64")).toEqual({
			bunTarget: "bun-windows-x64",
			outfileName: "pinar.exe",
		});
	});

	test("skips unknown platforms", () => {
		expect(helperCompilePlan("linux", "x64")).toBeNull();
	});

	test("pngsToIco writes an ICO header for one PNG", () => {
		const png = Buffer.alloc(24);
		png.writeUInt32BE(16, 16);
		png.writeUInt32BE(16, 20);
		const ico = pngsToIco([png]);
		expect(ico.readUInt16LE(0)).toBe(0);
		expect(ico.readUInt16LE(2)).toBe(1);
		expect(ico.readUInt16LE(4)).toBe(1);
		expect(ico.readUInt8(6)).toBe(16);
		expect(ico.readUInt32LE(18)).toBe(6 + 16);
	});
});

// PIN-148: run() must forward the child's own stdout/stderr LIVE (vite's
// error lines have to reach the CI log), keep the argv-array/no-shell call,
// keep the cwd, resolve on exit 0 and reject naming the exit code. The child
// runs through a harness process so the inherited stdio lands in a pipe the
// test can assert on.
const BUN_BIN = process.execPath;
const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));

function makeRunFixture(childSource: string): { root: string; fixtureRoot: string; harness: string } {
	const root = mkdtempSync(join(tmpdir(), "pinar-run-"));
	const fixtureRoot = join(root, "repo");
	mkdirSync(join(fixtureRoot, "scripts"), { recursive: true });
	writeFileSync(
		join(fixtureRoot, "package.json"),
		`${JSON.stringify({ name: "pinar-run-fixture", scripts: { "build:local": 'bun scripts/child.mjs "with space"' } }, null, 2)}\n`,
	);
	writeFileSync(join(fixtureRoot, "scripts/child.mjs"), childSource);
	const helperImport = join(SCRIPTS_DIR, "prepare-tray-helper.mjs").split("\\").join("/");
	writeFileSync(
		join(root, "harness.mjs"),
		`import { run } from "${helperImport}";
try {
	await run(process.execPath, ["run", "build:local"], process.argv[2]);
	console.log("PINAR-RUN-RESOLVED");
	process.exit(0);
} catch (error) {
	console.log(\`PINAR-RUN-REJECTED: \${error.message}\`);
	process.exit(7);
}
`,
	);
	return { root, fixtureRoot, harness: join(root, "harness.mjs") };
}

function runHarness(fixtureRoot: string, harness: string) {
	return spawnSync(BUN_BIN, [harness, fixtureRoot], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${dirname(BUN_BIN)}${delimiter}${process.env.PATH ?? ""}` },
	});
}

describe("run() child-process visibility (PIN-148)", () => {
	test("a failing child's own stdout/stderr reach the log live and the promise rejects with its exit code", () => {
		const { root, fixtureRoot, harness } = makeRunFixture(`console.log("PINAR-CHILD-STDOUT-MARKER");
console.error("PINAR-CHILD-STDERR-MARKER");
console.log("PINAR-CHILD-CWD:" + process.cwd());
console.log("PINAR-CHILD-ARGV:" + JSON.stringify(process.argv.slice(2)));
process.exit(1);
`);
		try {
			const r = runHarness(fixtureRoot, harness);
			expect(r.status).toBe(7, "the harness must observe the rejection and exit non-zero");
			const stdout = r.stdout ?? "";
			// The child's stdout is streamed live to our stdout (an execFile
			// with stdio:"inherit" buffers and drops it — the v0.11.0 defect).
			expect(stdout).toContain("PINAR-CHILD-STDOUT-MARKER");
			expect(stdout.indexOf("PINAR-CHILD-STDOUT-MARKER")).toBeLessThan(stdout.indexOf("PINAR-RUN-REJECTED"));
			expect(r.stderr ?? "").toContain("PINAR-CHILD-STDERR-MARKER");
			expect(stdout).toContain("PINAR-RUN-REJECTED: bun run build:local failed: exit code 1");
			// The same cwd and the same argv array (no shell word-splitting).
			expect(stdout).toContain(`PINAR-CHILD-CWD:${realpathSync(fixtureRoot)}`);
			expect(stdout).toContain('PINAR-CHILD-ARGV:["with space"]');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("a successful child streams its output and the promise resolves", () => {
		const { root, fixtureRoot, harness } = makeRunFixture(`console.log("PINAR-CHILD-STDOUT-OK-MARKER");
process.exit(0);
`);
		try {
			const r = runHarness(fixtureRoot, harness);
			expect(r.status).toBe(0);
			expect(r.stdout ?? "").toContain("PINAR-CHILD-STDOUT-OK-MARKER");
			expect(r.stdout ?? "").toContain("PINAR-RUN-RESOLVED");
			expect(r.stdout ?? "").not.toContain("PINAR-RUN-REJECTED");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
