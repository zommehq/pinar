import { mock } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// unplugin-icons virtual modules (`~icons/<set>/<name>`) resolve under Vite
// only. A test file that loads real components must stand them in itself:
// relying on the stand-ins another file of the run happened to install makes
// the result depend on the file order.
const SOURCE_ROOTS = [
  fileURLToPath(new URL("../../src", import.meta.url)),
  fileURLToPath(new URL("../../../../packages/ui/src", import.meta.url)),
];
const ICON_SPECIFIER = /~icons\/[a-z0-9-]+\/[a-z0-9-]+/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

let iconSpecifiers: string[] | null = null;

function allIconSpecifiers(): string[] {
  iconSpecifiers ??= [
    ...new Set(SOURCE_ROOTS.flatMap(sourceFiles).flatMap((file) => readFileSync(file, "utf8").match(ICON_SPECIFIER) ?? [])),
  ];
  return iconSpecifiers;
}

// Every icon used by the server app and the UI package becomes an empty
// component. A file that asserts on a given icon mocks it again afterwards.
export function mockIconModules() {
  for (const specifier of allIconSpecifiers()) {
    mock.module(specifier, () => ({ default: () => null }));
  }
}
