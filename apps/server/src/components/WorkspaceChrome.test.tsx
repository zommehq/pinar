import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as React from "react";
import type { ReactElement } from "react";
import { mockIconModules } from "../../tests/helpers/icon-modules";

mockIconModules();

// The component runs as a plain function against a minimal hook engine. The
// engine is installed as React's hook dispatcher for the duration of each
// render instead of replacing the "react" module: a module mock does not reach
// libraries that bound React's hooks before this file ran (dnd-kit's
// useSensor, once another file loaded it), and it would be shared with every
// later file of the run.
interface HookDispatcherHost {
  H: unknown;
}
function isHookDispatcherHost(value: unknown): value is HookDispatcherHost {
  return typeof value === "object" && value !== null && "H" in value;
}
function reactHookDispatcherHost(): HookDispatcherHost {
  const internals: unknown = Reflect.get(React, "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE");
  if (!isHookDispatcherHost(internals)) throw new Error("React client internals not found");
  return internals;
}
const reactInternals = reactHookDispatcherHost();

interface Effect {
  cleanup: void | (() => void);
  deps: unknown[] | undefined;
}
interface Memo {
  deps: unknown[] | undefined;
  value: unknown;
}
interface Ref {
  current: unknown;
}
let memos = new Map<number, Memo>();
let refs = new Map<number, Ref>();
let states = new Map<number, unknown>();
let effects = new Map<number, Effect>();
let cursor = 0;
let pendingEffects: Array<() => void> = [];

function depsChanged(next: unknown[] | undefined, previous: unknown[] | undefined): boolean {
  if (next === undefined || previous === undefined) return true;
  return next.length !== previous.length || next.some((value, index) => !Object.is(value, previous[index]));
}

function memo(index: number, compute: () => unknown, deps: unknown[] | undefined): unknown {
  const slot = memos.get(index);
  if (slot !== undefined && !depsChanged(deps, slot.deps)) return slot.value;
  const value = compute();
  memos.set(index, { deps, value });
  return value;
}

const translate = (key: string) => key;
const hookDispatcher = {
  useCallback: (fn: unknown, deps: unknown[]) => memo(cursor++, () => fn, deps),
  // Each context reads its default value; the i18n one (default null)
  // gets the identity t.
  useContext: (context: { _currentValue?: unknown }) => context._currentValue ?? { language: "en", t: translate },
  useEffect(fn: () => void | (() => void), deps?: unknown[]) {
    const index = cursor++;
    const previous = effects.get(index);
    if (previous !== undefined && !depsChanged(deps, previous.deps)) return;
    pendingEffects.push(() => {
      if (typeof previous?.cleanup === "function") previous.cleanup();
      effects.set(index, { cleanup: fn(), deps });
    });
  },
  useMemo: (fn: () => unknown, deps: unknown[]) => memo(cursor++, fn, deps),
  useRef(initial: unknown) {
    const index = cursor++;
    const ref = refs.get(index) ?? { current: initial };
    refs.set(index, ref);
    return ref;
  },
  useState(initial: unknown) {
    const index = cursor++;
    if (!states.has(index)) states.set(index, typeof initial === "function" ? initial() : initial);
    const set = (next: unknown) => {
      states.set(index, typeof next === "function" ? next(states.get(index)) : next);
    };
    return [states.get(index), set];
  },
};

const { WorkspaceChrome } = await import("./WorkspaceChrome");
const { Dialog } = await import("@pinar/ui");
const { HistorySidebar } = await import("@/components/HistorySidebar");


const NOW = "2026-10-19T12:00:00.000Z";
const PROJECT = {
  collections: [],
  createdAt: NOW,
  icon: "folder",
  id: "prj_1",
  isProtected: false,
  name: "Project",
  ownerId: "usr_1",
  position: 0,
  updatedAt: NOW,
};

interface Call { method: string; path: string }
let calls: Call[] = [];
let releaseTree: (() => void) | null = null;
const realFetch = globalThis.fetch;

// The tree either answers at once or waits until releaseTree() is called.
function installFetch(tree: "loaded" | "pending") {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, path });
    if (path === "/api/project-tree") {
      if (tree === "pending") await new Promise<void>((resolve) => { releaseTree = resolve; });
      return Response.json({ tree: { projects: [PROJECT] } });
    }
    if (method === "POST" && path === `/api/projects/${PROJECT.id}/collections`) {
      return Response.json({ collection: { ...PROJECT, icon: undefined, id: "col_1", name: "Roadmap", parentId: null, projectId: PROJECT.id } }, { status: 201 });
    }
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
}

let tree: ReactElement;
function render() {
  cursor = 0;
  const previous = reactInternals.H;
  reactInternals.H = hookDispatcher;
  try {
    tree = WorkspaceChrome({ children: null }) as ReactElement;
  } finally {
    reactInternals.H = previous;
  }
  const run = pendingEffects;
  pendingEffects = [];
  for (const effect of run) effect();
}

async function settle() {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    render();
  }
}

function elements(node: unknown, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) elements(child, found);
  } else if (node && typeof node === "object" && "props" in node) {
    const element = node as ReactElement<Record<string, unknown>>;
    found.push(element);
    for (const value of Object.values(element.props)) elements(value, found);
  }
  return found;
}

function find(predicate: (element: ReactElement<Record<string, unknown>>) => boolean) {
  const match = elements(tree).find((element) => predicate(element as ReactElement<Record<string, unknown>>));
  if (!match) throw new Error("element not found");
  return match as ReactElement<Record<string, unknown>>;
}

const dialog = () => find((element) => element.type === Dialog);
const submitButton = () => find((element) => element.props.type === "submit");
const form = () => find((element) => element.type === "form");
const errorAlert = () => elements(tree).find((element) => (element.props as { role?: string }).role === "alert") as ReactElement<{ children?: unknown }> | undefined;
const collectionPosts = () => calls.filter((call) => call.method === "POST" && call.path.endsWith("/collections"));

async function openNewCollection(name: string) {
  (find((element) => element.type === HistorySidebar).props.onCreate as (kind: string) => void)("collection");
  render();
  (find((element) => element.props["aria-label"] === "dashboard.name").props.onChange as (event: unknown) => void)({ target: { value: name } });
  render();
}

async function forceSubmit() {
  (form().props.onSubmit as (event: unknown) => void)({ preventDefault() {} });
  await settle();
}

// The browser globals the component reads. The page is hidden, so the tree
// poll never arms its interval.
const BROWSER_GLOBALS = ["document", "localStorage", "window"] as const;
function installBrowserGlobals() {
  const storage = new Map<string, string>();
  const listeners = { addEventListener() {}, removeEventListener() {} };
  const values = {
    document: { ...listeners, body: { style: { cursor: "" } }, documentElement: { getAttribute: () => null, removeAttribute() {}, setAttribute() {} }, visibilityState: "hidden" },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => void storage.delete(key),
      setItem: (key: string, value: string) => void storage.set(key, value),
    },
    window: { ...listeners, clearInterval() {}, location: { origin: "http://127.0.0.1" }, setInterval: () => 0 },
  };
  for (const name of BROWSER_GLOBALS) Object.defineProperty(globalThis, name, { configurable: true, value: values[name], writable: true });
}

beforeEach(() => {
  memos = new Map();
  refs = new Map();
  states = new Map();
  effects = new Map();
  pendingEffects = [];
  calls = [];
  releaseTree = null;
  installBrowserGlobals();
});

// A tree left pending stays pending: answering it after the globals are gone
// would run the component against a removed localStorage.
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const name of BROWSER_GLOBALS) delete (globalThis as Record<string, unknown>)[name];
});

describe("WorkspaceChrome new collection before the project tree lands", () => {
  test("keeps Create disabled and the typed name, and sends no POST", async () => {
    installFetch("pending");
    render();
    await settle();
    await openNewCollection("Roadmap");

    expect(dialog().props.open).toBe(true);
    expect(submitButton().props.disabled).toBe(true);
    expect(find((element) => element.props["aria-label"] === "dashboard.name").props.value).toBe("Roadmap");
    expect(collectionPosts()).toEqual([]);

    // The tree lands: the same dialog, with the same name, can now create.
    releaseTree?.();
    await settle();
    expect(submitButton().props.disabled).toBe(false);
    expect(find((element) => element.props["aria-label"] === "dashboard.name").props.value).toBe("Roadmap");
  });

  test("a forced submit without a project keeps the dialog open with the error and sends no POST", async () => {
    installFetch("pending");
    render();
    await settle();
    await openNewCollection("Roadmap");
    await forceSubmit();

    expect(dialog().props.open).toBe(true);
    expect(errorAlert()?.props.children).toBe("dashboard.containerSaveFailed");
    expect(collectionPosts()).toEqual([]);
  });

  test("with the project loaded, Create posts the collection and closes the dialog", async () => {
    installFetch("loaded");
    render();
    await settle();
    await openNewCollection("Roadmap");

    expect(submitButton().props.disabled).toBe(false);
    await forceSubmit();

    expect(collectionPosts()).toEqual([{ method: "POST", path: `/api/projects/${PROJECT.id}/collections` }]);
    expect(dialog().props.open).toBe(false);
    expect(errorAlert()).toBeUndefined();
  });
});
