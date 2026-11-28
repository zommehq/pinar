// Code mode write buffer (PIN-106, slice 4).
//
// Collects the write intents a code mode script makes and, when the script
// ends, turns them into at most one assistant proposal: a single write, or a
// homogeneous batch the proposal layer already supports. Anything else is
// refused with a reason the model can act on (follow-up PIN-107 covers mixed
// writes). Nothing here executes a write.
//
// This file is the contract shared by the slices that run in parallel. The
// signatures below are fixed; slice 4 replaces the body of
// createCodeModeWriteBuffer.

import { ASSISTANT_DELETE_COLLECTIONS_TOOL, ASSISTANT_MOVE_SESSIONS_TOOL, assistantExtraToolProblems } from "../assistant/extra-tools";
import { batchProposalProblems } from "../assistant/proposals";
import { validateArgs, type ToolInputSchema } from "../assistant/validate";
import type { CodeModeCatalog } from "./catalog";

export type CodeModeWriteDecision =
  | { kind: "none" }
  | { kind: "proposal"; mcpName: string; args: Record<string, unknown>; count: number }
  | { kind: "refused"; reason: "mixed_families" | "over_limit" | "not_batchable"; message: string };

export interface CodeModeWriteBuffer {
  /** Validates and records one write intent; never executes it. */
  add(mcpName: string, args: Record<string, unknown>): { ok: true } | { ok: false; problems: string[] };
  /** The single proposal the recorded intents become, or why they cannot. */
  finalize(): CodeModeWriteDecision;
}

export const CODE_MODE_MAX_BATCH_TARGETS = 500;

const MOVE_ONE = "pinar.move_session";
const DELETE_ONE = "pinar.delete_collection";
const MOVE_MANY = "pinar.move_sessions";
const DELETE_MANY = "pinar.delete_collections";

interface WriteIntent {
  args: Record<string, unknown>;
  mcpName: string;
}

function deepCopy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(deepCopy);
  if (value !== null && typeof value === "object") {
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value)) copy[key] = deepCopy((value as Record<string, unknown>)[key]);
    return copy;
  }
  return value;
}

function unsafeValueProblems(value: unknown, path: string): string[] {
  if (Array.isArray(value)) {
    const problems: string[] = [];
    if (Object.getPrototypeOf(value) !== Array.prototype) problems.push(`${path} has an unsafe prototype`);
    for (const key of Object.getOwnPropertyNames(value)) {
      if (key === "__proto__" || (key !== "length" && !/^(0|[1-9][0-9]*)$/.test(key))) problems.push(`${path}.${key} is not allowed`);
    }
    for (let index = 0; index < value.length; index += 1) problems.push(...unsafeValueProblems(value[index], `${path}[${index}]`));
    return problems;
  }
  if (value === null || typeof value !== "object") return [];
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return [`${path} has an unsafe prototype`];
  const problems: string[] = [];
  for (const key of Object.getOwnPropertyNames(value)) {
    const childPath = `${path}.${key}`;
    if (key === "__proto__") problems.push(`${childPath} is not allowed`);
    else problems.push(...unsafeValueProblems((value as Record<string, unknown>)[key], childPath));
  }
  return problems;
}

function uniqueInOrder(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  }
  return result;
}

function batchProblems(definition: typeof ASSISTANT_MOVE_SESSIONS_TOOL, args: Record<string, unknown>): string[] {
  return [...batchProposalProblems(definition.name, args), ...assistantExtraToolProblems(definition, args)];
}

function explicitBatchLimitProblems(name: string, args: Record<string, unknown>, maxTargets: number): string[] {
  const key = name === MOVE_MANY ? "sessionIds" : "collectionIds";
  const ids = args[key];
  if (!Array.isArray(ids)) return [];
  const distinct = uniqueInOrder(ids.filter((id): id is string => typeof id === "string"));
  if (distinct.length <= maxTargets) return [];
  return [`Too many targets for one proposal; propose at most ${maxTargets} ${name === MOVE_MANY ? "sessions" : "collections"} per step.`];
}

function moveDecision(intents: WriteIntent[], maxTargets: number): CodeModeWriteDecision {
  const sessionIds = uniqueInOrder(intents.map((intent) => intent.args.sessionId as string));
  if (sessionIds.length > maxTargets) return { kind: "refused", reason: "over_limit", message: `Too many targets for one proposal; propose at most ${maxTargets} sessions per step.` };
  const destinations = new Set(intents.map((intent) => intent.args.collectionId));
  if (destinations.size !== 1) return { kind: "refused", reason: "not_batchable", message: "Move sessions to one destination per proposal; split the other moves into a separate step." };
  const args = { collectionId: intents[0].args.collectionId, sessionIds };
  if (batchProblems(ASSISTANT_MOVE_SESSIONS_TOOL, args).length > 0) return { kind: "refused", reason: "not_batchable", message: "The sessions cannot be moved together; propose them one at a time with valid ids." };
  return { kind: "proposal", mcpName: MOVE_MANY, args, count: sessionIds.length };
}

function deleteDecision(intents: WriteIntent[], maxTargets: number): CodeModeWriteDecision {
  const collectionIds = uniqueInOrder(intents.map((intent) => intent.args.collectionId as string));
  if (collectionIds.length > maxTargets) return { kind: "refused", reason: "over_limit", message: `Too many targets for one proposal; propose at most ${maxTargets} collections per step.` };
  const args = { collectionIds };
  if (batchProblems(ASSISTANT_DELETE_COLLECTIONS_TOOL, args).length > 0) return { kind: "refused", reason: "not_batchable", message: "The collections cannot be deleted together; propose them one at a time with valid ids." };
  return { kind: "proposal", mcpName: DELETE_MANY, args, count: collectionIds.length };
}

function decide(intents: WriteIntent[], maxTargets: number): CodeModeWriteDecision {
  if (intents.length === 0) return { kind: "none" };
  if (intents.length === 1) return { kind: "proposal", mcpName: intents[0].mcpName, args: intents[0].args, count: 1 };

  const names = new Set(intents.map((intent) => intent.mcpName));
  if (names.size === 1) {
    if (intents[0].mcpName === MOVE_ONE) return moveDecision(intents, maxTargets);
    if (intents[0].mcpName === DELETE_ONE) return deleteDecision(intents, maxTargets);
    return { kind: "refused", reason: "not_batchable", message: "These writes repeat one tool without a batch; propose one write per step." };
  }
  const counts = new Map<string, number>();
  for (const intent of intents) counts.set(intent.mcpName, (counts.get(intent.mcpName) ?? 0) + 1);
  for (const [name, count] of counts) {
    if (count > 1 && name !== MOVE_ONE && name !== DELETE_ONE) {
      return { kind: "refused", reason: "not_batchable", message: "These writes repeat one tool without a batch; propose one write per step." };
    }
  }
  return { kind: "refused", reason: "mixed_families", message: "Mixed write tools cannot be combined; propose one kind of write per step (PIN-107)." };
}

export function createCodeModeWriteBuffer(input: {
  catalog: CodeModeCatalog;
  maxTargets?: number;
}): CodeModeWriteBuffer {
  const maxTargets = input.maxTargets ?? CODE_MODE_MAX_BATCH_TARGETS;
  const intents: WriteIntent[] = [];
  let decision: CodeModeWriteDecision | undefined;

  return {
    add(mcpName, args) {
      if (decision !== undefined) return { ok: false, problems: ["The script is already finalized; start a new script to propose another write."] };
      const entry = input.catalog.entries.find((candidate) => candidate.mcpName === mcpName && candidate.kind === "write");
      if (entry === undefined) return { ok: false, problems: [`${mcpName} is not a write tool in this session; call a listed write tool instead.`] };
      const problems = [...unsafeValueProblems(args, "arguments")];
      if (mcpName === MOVE_MANY || mcpName === DELETE_MANY) {
        const definition = mcpName === MOVE_MANY ? ASSISTANT_MOVE_SESSIONS_TOOL : ASSISTANT_DELETE_COLLECTIONS_TOOL;
        problems.push(...batchProblems(definition, args), ...explicitBatchLimitProblems(mcpName, args, maxTargets));
      } else {
        problems.push(...validateArgs(entry.inputSchema as unknown as ToolInputSchema, args));
      }
      if (problems.length > 0) return { ok: false, problems };
      intents.push({ mcpName, args: deepCopy(args) as Record<string, unknown> });
      return { ok: true };
    },
    finalize() {
      if (decision === undefined) decision = decide(intents, maxTargets);
      return decision;
    },
  };
}
