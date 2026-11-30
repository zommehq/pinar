import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
	APP_IDENTIFIER,
	PINAR_RELEASES_LATEST_URL,
	appVersion,
	checkRemoteUpdate,
	downloadUpdateArtifact,
	parseUpdateManifest,
	platformPrefix,
	shouldOfferUpdate,
	updateArtifactUrl,
	updateManifestUrl,
	idleUpdateUi,
	updateMenuItem,
	versionMenuItem,
} from "./update";

// Suite-owned temp fixtures are removed by the runner's afterEach hook, on pass and on failure.
const tempDirs: string[] = [];
async function tempFixture(prefix: string) {
	const dir = await mkdtemp(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}
afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const LOCAL = {
	arch: "arm64",
	channel: "stable" as const,
	hash: "oldhash00001",
	identifier: APP_IDENTIFIER,
	platform: "macos",
};

const MANIFEST = {
	arch: "arm64",
	artifact: { file: "stable-macos-arm64-Pinar.app.tar.zst" },
	channel: "stable",
	hash: "newhash00002",
	identifier: APP_IDENTIFIER,
	platform: "macos",
	schemaVersion: 1 as const,
	version: "0.1.2",
};

const ARTIFACTS = join(import.meta.dir, "../../artifacts");
const REAL_MANIFEST = join(ARTIFACTS, "stable-macos-arm64-update.json");
const REAL_TARBALL = join(ARTIFACTS, "stable-macos-arm64-Pinar.app.tar.zst");
// The single product version: the root package.json. The local build in
// apps/tray/artifacts must embed it exactly — closed or prerelease.
const ROOT_VERSION: string = (
	JSON.parse(readFileSync(join(import.meta.dir, "../../../../package.json"), "utf8")) as { version: string }
).version;

function releaseDownloadPath(file: string) {
	return `/tray/latest/${file}`;
}

async function serveReleaseLayout(files: Record<string, string | Uint8Array<ArrayBuffer> | Blob>) {
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const file = decodeURIComponent(url.pathname.split("/").pop() ?? "");
			const body = files[file];
			if (body == null) return new Response("not found", { status: 404 });
			if (request.method === "HEAD") {
				const size =
					typeof body === "string"
						? Buffer.byteLength(body)
						: body instanceof Blob
							? body.size
							: body.byteLength;
				return new Response(null, {
					headers: { "content-length": String(size) },
					status: 200,
				});
			}
			return new Response(body);
		},
	});
	const baseUrl = `http://127.0.0.1:${server.port}/tray/latest`;
	return { baseUrl, server };
}

async function makeTinyTarball() {
	const root = await tempFixture("pinar-update-");
	const app = join(root, "Pinar.app", "Contents");
	await mkdir(app, { recursive: true });
	await writeFile(join(app, "Info.plist"), "<plist><string>0.1.2</string></plist>\n");
	const dest = join(root, "stable-macos-arm64-Pinar.app.tar.zst");
	const tar = Bun.spawn(["tar", "-c", "Pinar.app"], { cwd: root, stdout: "pipe" });
	const zstd = Bun.spawn(["zstd", "-q", "-o", dest], { stdin: tar.stdout, stdout: "ignore" });
	const tarCode = await tar.exited;
	const zstdCode = await zstd.exited;
	if (tarCode !== 0 || zstdCode !== 0) throw new Error("failed to create fixture tar.zst");
	return dest;
}

describe("Public tray release update contract", () => {
	test("Public release URLs are flat Electrobun artifact names", () => {
		const prefix = platformPrefix();
		expect(prefix).toBe("stable-macos-arm64");
		expect(updateManifestUrl(PINAR_RELEASES_LATEST_URL)).toBe(
			`${PINAR_RELEASES_LATEST_URL}/stable-macos-arm64-update.json`,
		);
		expect(updateArtifactUrl(PINAR_RELEASES_LATEST_URL, MANIFEST.artifact.file)).toBe(
			`${PINAR_RELEASES_LATEST_URL}/stable-macos-arm64-Pinar.app.tar.zst`,
		);
		expect(releaseDownloadPath("stable-macos-arm64-update.json")).toBe(
			"/tray/latest/stable-macos-arm64-update.json",
		);
	});

	test("parseUpdateManifest rejects a different app identity", () => {
		expect(() =>
			parseUpdateManifest({ ...MANIFEST, identifier: "app.markdraw" }, LOCAL),
		).toThrow(/identity/);
	});

	test("menu labels follow check → download → apply", () => {
		expect(versionMenuItem("0.1.2")).toEqual({
			enabled: false,
			label: "Pinar 0.1.2",
			type: "normal",
		});
		expect(appVersion(() => ({ version: "9.9.9" }))).toBe("9.9.9");
		expect(appVersion(() => {
			throw new Error("missing");
		})).toMatch(/^\d+\.\d+\.\d+/);
		expect(updateMenuItem(idleUpdateUi()).label).toBe("Check for Updates…");
		expect(updateMenuItem({ ...idleUpdateUi(), checking: true })).toEqual({
			action: "check-update",
			enabled: false,
			label: "Checking for Updates…",
			type: "normal",
		});
		expect(updateMenuItem({ ...idleUpdateUi(), available: true, checking: true, version: "0.1.2" }).label).toBe(
			"Downloading 0.1.2…",
		);
		expect(
			updateMenuItem({ ...idleUpdateUi(), available: true, ready: true, version: "0.1.2" }),
		).toEqual({
			action: "apply-update",
			enabled: true,
			label: "Update to 0.1.2",
			type: "normal",
		});
		expect(updateMenuItem({ ...idleUpdateUi(), failed: true }).label).toBe(
			"Update check failed",
		);
		expect(updateMenuItem({ ...idleUpdateUi(), updated: true }).label).toBe(
			"You're updated",
		);
	});

	test("offers only a newer release version when the installed version is known", () => {
		expect(
			shouldOfferUpdate({
				localHash: "localhash0001",
				localVersion: "0.1.2",
				remoteHash: "remotehash001",
				remoteVersion: "0.1.1",
			}),
		).toBe(false);
		expect(
			shouldOfferUpdate({
				localHash: "localhash0001",
				localVersion: "0.1.2",
				remoteHash: "remotehash001",
				remoteVersion: "0.1.2",
			}),
		).toBe(false);
		expect(
			shouldOfferUpdate({
				localHash: "localhash0001",
				localVersion: "0.1.2",
				remoteHash: "remotehash001",
				remoteVersion: "0.1.3",
			}),
		).toBe(true);
		expect(
			shouldOfferUpdate({
				localHash: "samehash00001",
				localVersion: "0.1.1",
				remoteHash: "samehash00001",
				remoteVersion: "0.1.2",
			}),
		).toBe(false);
	});

	test("checkRemoteUpdate ignores an older latest tray release", async () => {
		const { baseUrl, server } = await serveReleaseLayout({
			"stable-macos-arm64-update.json": JSON.stringify({ ...MANIFEST, version: "0.1.1", hash: "oldrelhash01" }),
		});
		try {
			const newerLocal = await checkRemoteUpdate({
				baseUrl,
				local: { ...LOCAL, version: "0.1.2" },
			});
			expect(newerLocal.updateAvailable).toBe(false);
			expect(newerLocal.version).toBe("0.1.1");
			const olderLocal = await checkRemoteUpdate({
				baseUrl,
				local: { ...LOCAL, version: "0.1.0" },
			});
			expect(olderLocal.updateAvailable).toBe(true);
		} finally {
			server.stop(true);
		}
	});

	test.skipIf(!Bun.which("zstd"))("Release host reports an update when the hash changes (needs zstd)", async () => {
		const tarball = await makeTinyTarball();
		const bytes = await Bun.file(tarball).bytes();
		const { baseUrl, server } = await serveReleaseLayout({
			"stable-macos-arm64-Pinar.app.tar.zst": bytes,
			"stable-macos-arm64-update.json": JSON.stringify(MANIFEST),
		});
		try {
			const stale = await checkRemoteUpdate({ baseUrl, local: LOCAL });
			expect(stale.updateAvailable).toBe(true);
			expect(stale.version).toBe("0.1.2");
			expect(stale.artifactUrl).toBe(`${baseUrl}/stable-macos-arm64-Pinar.app.tar.zst`);

			const dest = join(await tempFixture("pinar-dl-"), "update.tar.zst");
			const size = await downloadUpdateArtifact(stale.artifactUrl, dest);
			expect(size).toBe(bytes.byteLength);

			const listed = Bun.spawn(["zstd", "-dc", dest], { stdout: "pipe", stderr: "ignore" });
			const tar = Bun.spawn(["tar", "-t"], { stdin: listed.stdout, stdout: "pipe" });
			const listing = await new Response(tar.stdout).text();
			expect(await listed.exited).toBe(0);
			expect(await tar.exited).toBe(0);
			expect(listing).toContain("Pinar.app/Contents/Info.plist");

			const current = await checkRemoteUpdate({
				baseUrl,
				local: { ...LOCAL, hash: MANIFEST.hash },
			});
			expect(current.updateAvailable).toBe(false);
		} finally {
			server.stop(true);
		}
	});

	// Live network contract against the public release channel. Opt-in: the
	// default run stays offline; publication is verified separately.
	test.skipIf(process.env.PINAR_LIVE_RELEASE_CONTRACT !== "1")(
		"Public /tray/latest serves a matching stable macos bundle (live network, opt-in with PINAR_LIVE_RELEASE_CONTRACT=1)",
		async () => {
			const response = await fetch(updateManifestUrl(PINAR_RELEASES_LATEST_URL), {
				redirect: "follow",
				signal: AbortSignal.timeout(15_000),
			});
			expect(response.ok).toBe(true);
			const manifest = parseUpdateManifest(await response.json(), {
				arch: "arm64",
				channel: "stable",
				identifier: APP_IDENTIFIER,
				platform: "macos",
			});
			// The public channel serves closed releases only: a prerelease local
			// build can never become the published Latest.
			expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
			const stale = await checkRemoteUpdate({
				baseUrl: PINAR_RELEASES_LATEST_URL,
				local: LOCAL,
			});
			expect(stale.updateAvailable).toBe(true);
			expect(stale.version).toBe(manifest.version);
			const artifact = await fetch(stale.artifactUrl, {
				headers: { Range: "bytes=0-3" },
				redirect: "follow",
				signal: AbortSignal.timeout(15_000),
			});
			expect([200, 206]).toContain(artifact.status);
			expect([...new Uint8Array(await artifact.arrayBuffer())]).toEqual([0x28, 0xb5, 0x2f, 0xfd]);
			const current = await checkRemoteUpdate({
				baseUrl: PINAR_RELEASES_LATEST_URL,
				local: { ...LOCAL, hash: manifest.hash },
			});
			expect(current.updateAvailable).toBe(false);
		},
		20_000,
	);
});

describe("Local tray build contract (apps/tray/artifacts)", () => {
	// These prove the local BUILD, not the published Latest: the artifacts are
	// gitignored build outputs, so the tests run only where a build placed
	// them, and the version they embed must equal the root package.json's
	// single version exactly — closed or prerelease.

	test.skipIf(!existsSync(REAL_TARBALL))(
		"local build archive embeds the root package.json version and the public tray channel",
		async () => {
			const extract = await tempFixture("pinar-ver-");
			const listed = Bun.spawn(["zstd", "-dc", REAL_TARBALL], { stdout: "pipe", stderr: "ignore" });
			const tar = Bun.spawn(
				["tar", "-x", "-C", extract, "Pinar.app/Contents/Resources/version.json"],
				{ stdin: listed.stdout, stdout: "ignore" },
			);
			expect(await listed.exited).toBe(0);
			expect(await tar.exited).toBe(0);
			const version = JSON.parse(
				await Bun.file(join(extract, "Pinar.app/Contents/Resources/version.json")).text(),
			) as { baseUrl?: string; identifier?: string; channel?: string; version?: string };
			expect(version.identifier).toBe(APP_IDENTIFIER);
			expect(version.channel).toBe("stable");
			expect(version.version).toBe(ROOT_VERSION);
			expect(version.baseUrl).toBe(PINAR_RELEASES_LATEST_URL);
		},
	);

	test.skipIf(!existsSync(REAL_MANIFEST))(
		"local build manifest matches the root package.json version and the Electrobun public filenames",
		async () => {
			const document = JSON.parse(await Bun.file(REAL_MANIFEST).text()) as unknown;
			const manifest = parseUpdateManifest(document, {
				arch: "arm64",
				channel: "stable",
				identifier: APP_IDENTIFIER,
				platform: "macos",
			});
			expect(manifest.version).toBe(ROOT_VERSION);
			expect(manifest.artifact.file).toBe("stable-macos-arm64-Pinar.app.tar.zst");
			expect(existsSync(join(ARTIFACTS, manifest.artifact.file))).toBe(true);
			expect(updateManifestUrl(PINAR_RELEASES_LATEST_URL)).toBe(
				`${PINAR_RELEASES_LATEST_URL}/stable-macos-arm64-update.json`,
			);
			expect(/^[a-z0-9]{1,13}$/.test(manifest.hash)).toBe(true);
			expect(existsSync(REAL_TARBALL)).toBe(true);
		},
	);
});
