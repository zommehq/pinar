import { API_KEYS_READ_TOOLS, API_KEYS_WRITE_TOOLS } from "./api-keys";
import { BATCHES_READ_TOOLS, BATCHES_WRITE_TOOLS } from "./batches";
import { COLLECTIONS_READ_TOOLS, COLLECTIONS_WRITE_TOOLS } from "./collections";
import { COLLABORATORS_READ_TOOLS, COLLABORATORS_WRITE_TOOLS } from "./collaborators";
import { COMMENTS_READ_TOOLS, COMMENTS_WRITE_TOOLS } from "./comments";
import { CORE_READ_TOOLS } from "./core";
import { PINS_READ_TOOLS, PINS_WRITE_TOOLS } from "./pins";
import { PROJECTS_READ_TOOLS, PROJECTS_WRITE_TOOLS } from "./projects";
import { SESSIONS_READ_TOOLS, SESSIONS_WRITE_TOOLS } from "./sessions";
import { SHARES_READ_TOOLS, SHARES_WRITE_TOOLS } from "./shares";
import { PREFERENCES_READ_TOOLS, PREFERENCES_WRITE_TOOLS } from "./preferences";
import type { CloudMcpTool } from "./types";

export const CLOUD_READ_TOOLS: Record<string, CloudMcpTool> = Object.fromEntries([
  ...CORE_READ_TOOLS,
  ...SHARES_READ_TOOLS,
  ...PREFERENCES_READ_TOOLS,
  ...API_KEYS_READ_TOOLS,
  ...COLLABORATORS_READ_TOOLS,
  ...PROJECTS_READ_TOOLS,
  ...COLLECTIONS_READ_TOOLS,
  ...SESSIONS_READ_TOOLS,
  ...BATCHES_READ_TOOLS,
  ...PINS_READ_TOOLS,
  ...COMMENTS_READ_TOOLS,
].map((tool) => [tool.name, tool]));

export const CLOUD_WRITE_TOOLS: Record<string, CloudMcpTool> = Object.fromEntries([
  ...API_KEYS_WRITE_TOOLS,
  ...PROJECTS_WRITE_TOOLS,
  ...COLLECTIONS_WRITE_TOOLS,
  ...BATCHES_WRITE_TOOLS,
  ...SESSIONS_WRITE_TOOLS,
  ...PINS_WRITE_TOOLS,
  ...COMMENTS_WRITE_TOOLS,
  ...SHARES_WRITE_TOOLS,
  ...PREFERENCES_WRITE_TOOLS,
  ...COLLABORATORS_WRITE_TOOLS,
].map((tool) => [tool.name, tool]));
