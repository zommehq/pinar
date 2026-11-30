import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { trayImageOptions, windowsAppIconPath, windowsTrayIconPath } from "./tray-image";

// Suite-owned temp fixtures are removed by the runner's afterEach hook, on pass and on failure.
const tempDirs: string[] = [];
function tempFixture(prefix: string) {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("tray image", () => {
	test("macOS uses the template PDF", () => {
		expect(trayImageOptions({ platform: "darwin" })).toEqual({
			height: 22,
			image: "views://assets/tray-on.pdf",
			template: true,
			title: "",
			width: 22,
		});
	});

	test("Windows prefers the dedicated tray glyph over the app icon", () => {
		const root = tempFixture("pinar-tray-glyph-");
		mkdirSync(join(root, "Resources", "app", "views", "assets"), { recursive: true });
		writeFileSync(join(root, "Resources", "app.ico"), "ico");
		const glyph = join(root, "Resources", "app", "views", "assets", "tray-win.ico");
		writeFileSync(glyph, "ico");
		const execPath = join(root, "bin", "launcher.exe");
		expect(windowsTrayIconPath(execPath)).toBe(glyph);
		expect(trayImageOptions({ execPath, platform: "win32" })).toEqual({
			height: 16,
			image: glyph,
			template: false,
			title: "Pinar",
			width: 16,
		});
		expect(trayImageOptions({ execPath, platform: "win32", smallIconSize: 24 })).toMatchObject({
			height: 24,
			image: glyph,
			width: 24,
		});
	});

	test("Windows falls back to the packaged app.ico when the glyph is missing", () => {
		const root = tempFixture("pinar-tray-ico-");
		mkdirSync(join(root, "Resources"), { recursive: true });
		const ico = join(root, "Resources", "app.ico");
		writeFileSync(ico, "ico");
		const execPath = join(root, "bin", "launcher.exe");
		expect(windowsAppIconPath(execPath)).toBe(ico);
		expect(trayImageOptions({ execPath, platform: "win32" })).toEqual({
			height: 16,
			image: ico,
			template: false,
			title: "Pinar",
			width: 16,
		});
	});

	test("Windows falls back to the colored PNG when app.ico is missing", () => {
		const execPath = join(tmpdir(), "missing-pinar", "bin", "launcher.exe");
		expect(trayImageOptions({ execPath, platform: "win32" })).toEqual({
			height: 16,
			image: "views://assets/tray-win.png",
			template: false,
			title: "Pinar",
			width: 16,
		});
	});

	test("Linux keeps the outline PNG", () => {
		expect(trayImageOptions({ platform: "linux" })).toEqual({
			height: 16,
			image: "views://assets/tray-on.png",
			template: false,
			title: "",
			width: 16,
		});
	});
});
