import type { CodeModeSurface } from "./catalog";

/**
 * Standalone TypeScript declarations for the catalog output types. The
 * generated catalog declarations include this text before `declare const
 * pinar`, so they compile without imports or project paths.
 */
export const outputTypeDeclarations = `type PinarPage = {
  limit: number;
  offset: number;
};
type PinarProject = {
  createdAt: string;
  id: string;
  icon: string;
  isProtected: boolean;
  name: string;
  ownerId: string;
  position: number;
  updatedAt: string;
};
type PinarCollection = {
  createdAt: string;
  id: string;
  isProtected: boolean;
  name: string;
  ownerId: string;
  parentId: string | null;
  position: number;
  projectId: string;
  updatedAt: string;
};
type PinarBatch = {
  finishedAt: string | null;
  id: string;
  label: string;
  sessionCount: number;
  startedAt: string;
};
type PinarPinLocation = {
  confidence: "exact" | "probable" | "ambiguous" | "unresolved";
  evidence: string[];
  score: number;
  strategy: "stable-selector" | "structure" | "semantic" | "geometry" | "none";
  warning?: "cross-origin-frame";
};
type PinarPinView = {
  comment: string;
  id: string;
  location: PinarPinLocation | null;
  locator: {
    cssSelector: string | null;
    domPath: string | null;
    innerText: string | null;
  };
  number: number;
  reviewStatus: "accepted" | "correction_ready" | "open" | "reopened";
};
type PinarLocalSessionSummary = {
  batchId: string | null;
  collectionId: string;
  createdAt: string;
  filedBy?: "auto";
  id: string;
  pinCount: number;
  title: string;
  url: string;
};
type PinarCloudSessionSummary = {
  batchId: string | null;
  collectionId: string | null;
  createdAt: string;
  filedBy?: "auto";
  id: string;
  pinCount: number;
  title: string;
  url: string;
};
type PinarListProjectsResult = PinarPage & {
  projects: PinarProject[];
};
type PinarListCollectionsResult = PinarPage & {
  collections: PinarCollection[];
};
type PinarLocalListSessionsResult = PinarPage & {
  sessions: PinarLocalSessionSummary[];
};
type PinarCloudListSessionsResult = PinarPage & {
  sessions: PinarCloudSessionSummary[];
};
type PinarListPinsResult = PinarPage & {
  pins: PinarPinView[];
};
type PinarGetPinResult = {
  ok: true;
  pin: PinarPinView;
};
type PinarListBatchesResult = PinarPage & {
  batches: PinarBatch[];
};
type PinarPinsSearchHit = {
  caption: string | null;
  comment: string;
  pin: number;
  pinId: string;
  score: number;
  session: string;
  sessionId: string;
  url: string;
};
type PinarPinsSearchResult = {
  hits: PinarPinsSearchHit[];
  semantic: boolean;
};
`;

/** Output type name of each typed read, per surface; all other reads stay unknown. */
export const outputTypeNames = {
  "pinar.list_projects": "PinarListProjectsResult",
  "pinar.list_collections": "PinarListCollectionsResult",
  "pinar.list_sessions": { local: "PinarLocalListSessionsResult", cloud: "PinarCloudListSessionsResult" },
  "pinar.list_pins": "PinarListPinsResult",
  "pinar.get_pin": "PinarGetPinResult",
  "pinar.list_batches": "PinarListBatchesResult",
  "pinar.pins_search": "PinarPinsSearchResult",
} as const;

export function outputTypeFor(mcpName: string, surface: CodeModeSurface): string {
  const name = outputTypeNames[mcpName as keyof typeof outputTypeNames];
  if (name === undefined) return "unknown";
  return typeof name === "string" ? name : name[surface];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(value: unknown, choices: readonly T[]): boolean {
  return typeof value === "string" && (choices as readonly string[]).includes(value);
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isPage(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.limit === "number" && typeof value.offset === "number";
}

function isListOf(value: unknown, key: string, isItem: (item: unknown) => boolean): boolean {
  return isPage(value) && Array.isArray(value[key]) && value[key].every(isItem);
}

function isPinarProject(value: unknown): boolean {
  return isRecord(value)
    && typeof value.createdAt === "string" && typeof value.id === "string"
    && typeof value.icon === "string" && typeof value.isProtected === "boolean"
    && typeof value.name === "string" && typeof value.ownerId === "string"
    && typeof value.position === "number" && typeof value.updatedAt === "string";
}

function isPinarCollection(value: unknown): boolean {
  return isRecord(value)
    && typeof value.createdAt === "string" && typeof value.id === "string"
    && typeof value.isProtected === "boolean" && typeof value.name === "string"
    && typeof value.ownerId === "string" && isNullableString(value.parentId)
    && typeof value.position === "number" && typeof value.projectId === "string"
    && typeof value.updatedAt === "string";
}

function isPinarBatch(value: unknown): boolean {
  return isRecord(value)
    && isNullableString(value.finishedAt) && typeof value.id === "string"
    && typeof value.label === "string" && typeof value.sessionCount === "number"
    && typeof value.startedAt === "string";
}

function isPinarPinLocation(value: unknown): boolean {
  return isRecord(value)
    && isOneOf(value.confidence, ["exact", "probable", "ambiguous", "unresolved"])
    && Array.isArray(value.evidence) && value.evidence.every((item: unknown) => typeof item === "string")
    && typeof value.score === "number"
    && isOneOf(value.strategy, ["stable-selector", "structure", "semantic", "geometry", "none"])
    && (value.warning === undefined || value.warning === "cross-origin-frame");
}

function isPinarPinView(value: unknown): boolean {
  if (!isRecord(value) || typeof value.comment !== "string" || typeof value.id !== "string") return false;
  if (value.location !== null && !isPinarPinLocation(value.location)) return false;
  if (!isRecord(value.locator) || !isNullableString(value.locator.cssSelector)
    || !isNullableString(value.locator.domPath) || !isNullableString(value.locator.innerText)) return false;
  return typeof value.number === "number"
    && isOneOf(value.reviewStatus, ["accepted", "correction_ready", "open", "reopened"]);
}

function isSessionSummary(value: unknown, local: boolean): boolean {
  if (!isRecord(value) || (typeof value.batchId !== "string" && value.batchId !== null)) return false;
  if (local ? typeof value.collectionId !== "string" : !isNullableString(value.collectionId)) return false;
  if (typeof value.createdAt !== "string" || typeof value.id !== "string") return false;
  if (!(value.filedBy === undefined || value.filedBy === "auto")) return false;
  return typeof value.pinCount === "number" && typeof value.title === "string" && typeof value.url === "string";
}

export function isPinarListProjectsResult(value: unknown): boolean {
  return isListOf(value, "projects", isPinarProject);
}

export function isPinarListCollectionsResult(value: unknown): boolean {
  return isListOf(value, "collections", isPinarCollection);
}

export function isPinarLocalListSessionsResult(value: unknown): boolean {
  return isListOf(value, "sessions", (item) => isSessionSummary(item, true));
}

export function isPinarCloudListSessionsResult(value: unknown): boolean {
  return isListOf(value, "sessions", (item) => isSessionSummary(item, false));
}

export function isPinarListPinsResult(value: unknown): boolean {
  return isListOf(value, "pins", isPinarPinView);
}

export function isPinarGetPinResult(value: unknown): boolean {
  return isRecord(value) && value.ok === true && isPinarPinView(value.pin);
}

export function isPinarListBatchesResult(value: unknown): boolean {
  return isListOf(value, "batches", isPinarBatch);
}

export function isPinarPinsSearchResult(value: unknown): boolean {
  if (!isRecord(value) || typeof value.semantic !== "boolean" || !Array.isArray(value.hits)) return false;
  return value.hits.every((hit: unknown) => isRecord(hit)
    && isNullableString(hit.caption) && typeof hit.comment === "string"
    && typeof hit.pin === "number" && typeof hit.pinId === "string"
    && typeof hit.score === "number" && typeof hit.session === "string"
    && typeof hit.sessionId === "string" && typeof hit.url === "string");
}

/** Runtime validators keyed by the output type names used in the declarations. */
export const outputTypeValidators: Record<string, (value: unknown) => boolean> = {
  PinarListProjectsResult: isPinarListProjectsResult,
  PinarListCollectionsResult: isPinarListCollectionsResult,
  PinarLocalListSessionsResult: isPinarLocalListSessionsResult,
  PinarCloudListSessionsResult: isPinarCloudListSessionsResult,
  PinarListPinsResult: isPinarListPinsResult,
  PinarGetPinResult: isPinarGetPinResult,
  PinarListBatchesResult: isPinarListBatchesResult,
  PinarPinsSearchResult: isPinarPinsSearchResult,
};
