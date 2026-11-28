import { readFileSync } from "node:fs";
import type { ElectrobunConfig } from "electrobun";

// The product version lives in the root package.json (see AGENTS.md); the app
// bundle carries the same number.
const version: string = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

const helperCopy =
	process.platform === "win32"
		? {
				"helpers/ensure.mjs": "Helpers/ensure.mjs",
				"helpers/pinar.exe": "Helpers/pinar.exe",
				"helpers/pinar.js": "Helpers/pinar.js",
			}
		: {
				"helpers/ensure.mjs": "Helpers/ensure.mjs",
				"helpers/pinar": "Helpers/pinar",
				"helpers/pinar.js": "Helpers/pinar.js",
			};

// Helper-scope legal documents generated into dist/legal/helper (supplied by
// the assembly; the object build writes manifest.json there). They ship
// under the app's Resources/Legal using the same supported copy mapping as
// the helper binaries. The embedded object itself stays extractable from the
// helper binary — no second object copy. Sources are relative to apps/tray
// and must NOT be assumed to exist at the repo root.
const legalCopy = {
	"../../dist/legal/helper/EULA.md": "Legal/EULA.md",
	"../../dist/legal/helper/THIRD-PARTY-NOTICES.md": "Legal/THIRD-PARTY-NOTICES.md",
	"../../dist/legal/helper/LEGACY-LICENSE.txt": "Legal/LEGACY-LICENSE.txt",
	"../../dist/legal/helper/RELINKING.md": "Legal/RELINKING.md",
	"../../dist/legal/helper/legal-manifest.json": "Legal/legal-manifest.json",
	"../../dist/legal/helper/manifest.json": "Legal/manifest.json",
};

export default {
	app: {
		name: "Pinar",
		identifier: "dev.pinar.local",
		version,
	},
	runtime: {
		exitOnLastWindowClosed: false,
	},
	build: {
		mac: {
			bundleCEF: false,
			codesign: Boolean(process.env.ELECTROBUN_DEVELOPER_ID),
			createDmg: true,
			icons: "icon.iconset",
			notarize: Boolean(
				process.env.ELECTROBUN_APPLEAPIKEYPATH ||
					process.env.ELECTROBUN_APPLEID,
			),
		},
		linux: {
			bundleCEF: false,
		},
		win: {
			bundleCEF: false,
			icon: "icon.ico",
		},
		copy: {
			"src/assets/tray-on.svg": "views/assets/tray-on.svg",
			"src/assets/tray-off.svg": "views/assets/tray-off.svg",
			"src/assets/tray-on.pdf": "views/assets/tray-on.pdf",
			"src/assets/tray-on.png": "views/assets/tray-on.png",
			"src/assets/tray-on@2x.png": "views/assets/tray-on@2x.png",
			"src/assets/tray-off.png": "views/assets/tray-off.png",
			"src/assets/tray-win.ico": "views/assets/tray-win.ico",
			"icon.iconset/icon_32x32.png": "views/assets/tray-win.png",
			...helperCopy,
			...legalCopy,
		},
		bun: {
			entrypoint: "src/bun/index.ts",
		},
		mainProcess: "bun",
	},
	scripts: {
		postBuild: "scripts/post-build.mjs",
		postPackage: "scripts/post-build.mjs",
		postWrap: "scripts/post-build.mjs",
	},
	release: {
		baseUrl:
			process.env.PINAR_UPDATE_BASE_URL ??
			"https://releases.pinar.dev/tray/latest",
		generatePatch: true,
	},
} satisfies ElectrobunConfig;
