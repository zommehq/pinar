import { codeModeMcpHandlers } from "./code-mode/mcp-surface";
import { CODE_MODE_MAX_WRITES, CodeModeUnauthorizedError } from "./code-mode/executor";
import { publicPreferences } from "./mcp/cloud/preferences";
import { CLOUD_READ_TOOLS, CLOUD_WRITE_TOOLS } from "./mcp/cloud/registry";
import type { CloudMcpActor, CloudMcpServices, CloudMcpToolContext, CloudMcpInvitationResult } from "./mcp/cloud/types";
import { parseToolsets, serverInstructions, toolsForScopes, SERVER_INSTRUCTIONS } from "./mcp/toolsets";
import {
  type ProjectIcon,
  type AccountAuthSession,
  type AccountPlan,
  type AgentExecution,
  type AgentPinResult,
  type AuthSession,
  type CaptureDestination,
  type Collection,
  type CollectionPlacement,
  type Project,
  type ProjectTree,
  type ProjectTreeCollection,
  type ProjectTreeProject,
  type Session,
  AgentResultError,
  PinReviewError,
  agentResultErrorBody,
  agentResultHttpStatus,
  captureFromSession,
  countPinReviews,
  decodeVisualCaptureJson,
  encodeVisualCaptureJson,
  humanActionsForStatus,
  isPinReviewHumanAction,
  isPinReviewStatus,
  parseAgentExecutionInput,
  parseLocalExportManifest,
  parseVisualCapture,
  applySessionPatch,
  normalizePin,
  pinIdsFromPins,
  getPinColor,
  parsePinCommentBody,
  pinReviewErrorBody,
  pinReviewHttpStatus,
  presentAgentExecution,
  resolvePinReviewTransition,
  sessionFromCapture,
  visualContextErrorBody,
  planLoopMetricRequest,
  DEFAULT_DELIVERY_PREFERENCES,
  mergeDeliveryPreferences,
  parseDeliveryPreferences,
  type DeliveryPreferences,
  type LoopMetric,
  type Pin,
  type PinComment,
  type PinReview,
  type PinReviewEvent,
  type PinReviewStatus,
} from "@pinar/shared";
import {
  DEFAULT_PROJECT_ICON,
  PERSONAL_PROJECT_ICON,
  isProjectIcon,
} from "@pinar/shared/project-icons";
import { importStructure, ImportStructureError, type ImportStructureStore, MAX_IMPORTED_SESSIONS } from "./import-structure";
import { mergeCategories, type RedactedCategory } from "@pinar/shared/privacy";
import {
  LEGACY_PURCHASED_AI_CREDITS,
  LEGACY_STORAGE_20GB_BYTES,
  PRO_INITIAL_AI_CREDITS,
  PURCHASED_AI_CREDITS,
  STORAGE_1GB_BYTES,
  STORAGE_5GB_BYTES,
  addUtcYears,
  baseStorageBytes,
  canStoreBytes,
  checkoutOffer,
  isSubscriptionOffer,
  legacyCheckoutOffer,
  planForOffer,
  planIncludesAi,
  purchasableCheckoutOffer,
  storageEntitlement,
  type CheckoutOffer,
  type PurchasableCheckoutOffer,
  type StorageEntitlement,
} from "../lib/entitlements";
import { isDisposableEmail } from "../lib/email-policy";
import { CURRENT_LEGAL_VERSION } from "../lib/legal-documents";
import {
  AGENT_SCOPES, isScopeAllowedForResource, normalizeAgentScopes, readScopesFor, scopesForLegacyPermission, USER_SCOPES,
  type AgentScope,
} from "../lib/agent-scopes";
import { logMcpRequest, logMcpTool } from "./mcp/request-log";
import { generateReproduction } from "./ai/reproduction";
import { transcribeVoicePin } from "./ai/voice-pin";
import { voiceAvailability } from "./ai/voice-chain";
import { AiInferenceError } from "./ai/inference";
import { SESSION_PATCH_MAX_BYTES } from "./session-patch";
import { cloudTrialAccess, newCloudTrialWindow, type CloudTrialAccess } from "../lib/cloud-trial";
import { type PricingConfig, pricingForCountry } from "../lib/pricing";
import { ASSISTANT_RETENTION_DAYS, FREE_CLOUD_RETENTION_DAYS, laterExpiry, paidRetentionExpiresAt } from "../lib/retention";
import { formatBatchMarkdown, formatCollectionMarkdown, formatProjectMarkdown, formatSessionHandoffMarkdown, formatSessionMarkdown, type ViewerContent } from "./markdown";
import { installerResponse } from "./installers";
import { decodePngDataUrl } from "./png";
import {
  AGENT_KEY_NO_EXPIRY,
  authenticateAgentKey,
  consumeAgentKeyRateLimit,
  agentKeyPermission,
  agentKeyResourceType,
  createAgentKey,
  AgentKeyError,
  listAgentKeyAuditEvents,
  isAgentKeyToken,
  listAgentKeys,
  newAgentKeyId,
  readAgentKey,
  recordAgentKeyUse,
  revokeAgentKey,
  type AgentKeyRecord,
  type AgentKeyResourceType,
} from "./agent-keys";
import {
  handleMcpProtocolRequest,
  McpToolError,
  type McpProtocolHandlers,
  type McpRequestSummary,
} from "./mcp-protocol";
import {
  cloudAssistantSettledAnswer,
  cloudAssistantStore,
  cloudAssistantTurnRunning,
  cleanupAssistantThreads,
  closeAbandonedAssistantTurns,
  resetCloudAssistantMemoryForTests,
} from "./assistant/store-cloud";
import type { AssistantMessageUsage } from "./assistant/store";
import {
  CLOUD_CHANGED_ROW_GUARD_SQL,
  CLOUD_EFFECT_GUARD,
  CLOUD_STATE_CHANGED_ROW_GUARD_SQL,
  CLOUD_STATE_GUARD,
  cloudEffectTargets,
  cloudStepState,
  receiptD1,
  recordingStateReader,
  touchedIds,
} from "./assistant/effects-cloud";
import type { AssistantProposalWriter } from "./assistant/proposals";
import { AssistantStateChangedError, type AssistantDecidedValues } from "./assistant/store";
import type { PinarRequestContext } from "./request-context";
import {
  cloudPinIndexReady,
  deleteMemoryPinIndexForSession,
  markCloudPinIndexSessionStale,
  resetCloudPinIndexMemoryForTests,
} from "./assistant/retrieval/store-cloud";
import type { AssistantChainLink, AssistantCircuitBreaker } from "./assistant/chain";
import { cleanupAssistantMarginRecords, recordAssistantIndexCost, type AssistantIndexCostEntry } from "./assistant/margin-monitor";
import { assistantCodeModeEnabled } from "./assistant/extra-tools";
import type { AssistantRequestDeps, AssistantStatus } from "./assistant/http";
import type { AssistantEndpoint } from "./assistant/models";
import type { PinSearchService } from "./assistant/retrieval/index";
import type { FilingThresholdEnv } from "./filing/constants";
import type { CloudPinSessionRow, CloudPinSourceData } from "./assistant/retrieval/source-cloud";
import type { AssistantStateReader } from "./assistant/state-reader";
import type { AssistantToolHost } from "./assistant/tools";
// Types and the constants only: the filing engines pull in the AI SDK and
// are loaded lazily behind the gate (fileCloudShot).
import type { FilingCollection, FilingRecentSession } from "./filing/candidates";
import { FILING_TIMEOUT_MS } from "./filing/constants";
import type { FilingCreditMeter } from "./filing/choose";
import type { FilingCapture, FilingOutcome, FilingSource } from "./filing/runtime";
import {
  CLOUD_MCP_TOOLS,
  CLOUD_TOOL_SCOPES,
  MCP_RESOURCE_TYPES,
} from "./mcp-tools-cloud";
export { CLOUD_MCP_TOOLS } from "./mcp-tools-cloud";
import {
  APPLY_STRIPE_SUBSCRIPTION_STATE_SQL,
  UPSERT_STRIPE_SUBSCRIPTION_STATE_SQL,
  type StripeSubscriptionStatus,
  stripeSubscriptionStateShouldReplace,
  stripeSubscriptionStatus,
} from "./stripe-subscription-state";

interface D1Result {
  meta?: { changes?: number };
  results?: Record<string, unknown>[];
}

interface D1Statement {
  all(): Promise<D1Result>;
  bind(...values: unknown[]): D1Statement;
  first(): Promise<Record<string, unknown> | null>;
  run(): Promise<D1Result>;
}

interface D1Database {
  batch(statements: D1Statement[]): Promise<unknown>;
  prepare(query: string): D1Statement;
}

interface R2Object {
  body: ReadableStream<Uint8Array>;
  httpEtag: string;
  writeHttpMetadata(headers: Headers): void;
}

interface R2Bucket {
  delete(key: string): Promise<unknown>;
  get(key: string): Promise<R2Object | null>;
  put(key: string, value: Uint8Array, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
}

// The filing thresholds (F3.5 §1) are part of the env, so runtimeEnv keeps them.
export interface CloudEnv extends FilingThresholdEnv {
  ADMIN_API_KEY?: string;
  AI?: Ai;
  // Raw AI strings for the assistant appliance (the AI binding stays for the
  // metered features): the assistant reads them directly so a deployment can
  // point the assistant at its own endpoint.
  AI_BASE_URL?: string;
  AI_API_KEY?: string;
  AI_MODEL?: string;
  // Optional embedding model of the same endpoint for the pin search; without
  // it the search is textual. Never part of the all-or-nothing AI group.
  AI_EMBEDDING_MODEL?: string;
  // The Vercel AI Gateway key of the assistant chain's gateway links.
  AI_GATEWAY_API_KEY?: string;
  // "true" asks the gateway for zero data retention on each call; off
  // otherwise (F4 contract §1).
  AI_GATEWAY_ZERO_DATA_RETENTION?: string;
  // The voice transcription chain (D5): a CSV of hub:model links in the
  // ASSISTANT_CHAIN format; without it the transcription uses the AI
  // binding. Never part of the all-or-nothing AI group.
  AI_TRANSCRIPTION_CHAIN?: string;
  // The short text chain (D5): the reproduction steps and the voice-note
  // structuring; without it the text calls use the AI binding. Never part
  // of the all-or-nothing AI group.
  AI_TEXT_CHAIN?: string;
  // The assistant's model chain, a CSV of hub:model links (assistant/
  // chain.ts); without it the chain is appliance:<AI_MODEL>.
  ASSISTANT_CHAIN?: string;
  // "true" switches the assistant on; every other value (or absence) is off.
  ASSISTANT_ENABLED?: string;
  AUTH_PEPPER?: string;
  /** Read only by the entries (edger/origin-auth.ts), never by the API. */
  CLOUDFLARE_ORIGIN_SECRET?: string;
  CLOUD_TRIAL_ENABLED?: string;
  COMPLIMENTARY_PRO_USER_IDS?: string;
  DB?: D1Database;
  DEPLOYMENT_ENV?: "local" | "production" | "staging";
  EMAIL?: SendEmail;
  EXTENSION_ORIGIN?: string;
  // The ops address of the assistant margin alerts (F4 contract §3): at most
  // one email a day, only with an alert. Absent, the alerts are logs only.
  OPS_ALERT_EMAIL?: string;
  // Code mode opt-ins: only the exact value "on" enables each surface. The
  // MCP one replaces direct data reads with the search/execute pair.
  PINAR_ASSISTANT_CODE_MODE?: string;
  PINAR_BUCKET?: R2Bucket;
  PINAR_MCP_CODE_MODE?: string;
  PRICING_AI_CREDITS_500_BRL_CENTS?: string;
  PRICING_AI_CREDITS_500_USD_CENTS?: string;
  PRICING_STORAGE_1GB_12M_BRL_CENTS?: string;
  PRICING_STORAGE_1GB_12M_USD_CENTS?: string;
  PRICING_STORAGE_5GB_12M_BRL_CENTS?: string;
  PRICING_STORAGE_5GB_12M_USD_CENTS?: string;
  PRICING_YEARLY_BRL_CENTS?: string;
  PRICING_YEARLY_USD_CENTS?: string;
  STRIPE_PRICE_AI_CREDITS_500?: string;
  STRIPE_PRICE_BR_AI_CREDITS_500?: string;
  STRIPE_PRICE_BR_STORAGE_1GB_12M?: string;
  STRIPE_PRICE_BR_STORAGE_5GB_12M?: string;
  STRIPE_PRICE_BR_YEARLY?: string;
  STRIPE_PRICE_STORAGE_1GB_12M?: string;
  STRIPE_PRICE_STORAGE_5GB_12M?: string;
  STRIPE_PRICE_YEARLY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}

function requiresLegalAcceptance(env: CloudEnv) {
  return env.DEPLOYMENT_ENV !== "staging";
}

export interface Principal {
  email?: string;
  id: string;
  isPermanent: boolean;
  kind: "account" | "installation";
  plan: AccountPlan;
}

export type CollaboratorStatus = "pending" | "accepted" | "revoked";

export interface CollectionCollaborator {
  acceptedAt?: string | null;
  collectionId: string;
  createdAt: string;
  email: string;
  id: string;
  ownerId: string;
  revokedAt?: string | null;
  role?: string;
  status: CollaboratorStatus;
  updatedAt: string;
  userId?: string | null;
}

export interface CollectionInvitationView {
  collectionId: string;
  collectionName: string;
  createdAt: string;
  id: string;
  ownerEmail: string;
}

export interface SharedCollectionView {
  createdAt?: string;
  id: string;
  isSuspended?: boolean;
  name: string;
  ownerEmail?: string;
  role?: string;
  sessionCount?: number;
  status?: "active" | "suspended";
  updatedAt?: string;
}

export type CloudSession = Session & { batchId: string | null };

interface CaptureBatchInput {
  id: string;
  label: string;
  startedAt: string;
}

interface BatchRecord {
  finishedAt: string | null;
  id: string;
  label: string;
  sessionCount: number;
  startedAt: string;
}

interface MemoryBatch {
  filingCollectionId?: string | null;
  finishedAt: string | null;
  id: string;
  label: string;
  startedAt: string;
  userId: string;
}

interface InstallationRecord {
  migratedToUserId?: string;
  status: "active" | "migrated" | "revoked";
  tokenHash: string;
}

interface AccountRecord {
  aiCreditRefillAt: string;
  billingStatus: StripeSubscriptionStatus;
  cloudTrialEndsAt: string | null;
  cloudTrialStartedAt: string | null;
  complimentaryPro: boolean;
  email: string;
  everPaid: boolean;
  id: string;
  paidEligibilityEndedAt: string;
  plan: AccountPlan;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
}

interface StripeSubscriptionStateRecord {
  customerId: string;
  eventCreated: number;
  eventId: string;
  status: StripeSubscriptionStatus;
  subscriptionId: string;
}

type LegalAcceptanceLocale = "en" | "pt";

interface CheckoutLegalEvidence {
  acceptedAt?: string;
  acceptableUseVersion: string;
  evidenceId: string;
  locale: LegalAcceptanceLocale;
  privacyVersion: string;
  termsVersion: string;
}

interface LegalAcceptanceRecord extends CheckoutLegalEvidence {
  acceptedAt: string;
  ownerId: string;
  ownerType: "account" | "installation";
  source: "account" | "checkout" | "remote_free";
}

type AiCreditSourceType = "free_initial" | "pro_initial" | "pro_monthly" | "purchase";

interface AiCreditGrantRecord {
  consumedCredits: number;
  createdAt: string;
  credits: number;
  expiresAt: string | null;
  id: string;
  ownerId: string;
  ownerType: Principal["kind"];
  sourceId: string;
  sourceType: AiCreditSourceType;
}

interface AiCreditUsageRecord {
  completedAt: string | null;
  costUsdMicros: number | null;
  createdAt: string;
  credits: number;
  errorCode: string | null;
  feature: AiFeature;
  grantId: string;
  id: string;
  inputTokens: number | null;
  model: string;
  outputTokens: number | null;
  ownerId: string;
  ownerType: Principal["kind"];
  requestId: string;
  resourceId: string;
  resultJson: string | null;
  status: "refunded" | "reserved" | "succeeded";
}

interface AiUsageHistoryEntry {
  completedAt: string | null;
  createdAt: string;
  credits: number;
  feature: "assistant_turn" | "capture_filing" | "reproduction" | "voice_pin";
  status: AiCreditUsageRecord["status"];
}

interface StorageGrantRecord {
  byteCount: number;
  createdAt: string;
  expiresAt: string;
  id: string;
  sourceId: string;
  sourceType: "storage_1gb_12m" | "storage_20gb_12m" | "storage_5gb_12m";
  startsAt: string;
  userId: string;
}

interface StorageExpiryNoticeRecord {
  claimedAt: string | null;
  createdAt: string;
  daysBefore: 1 | 7 | 30;
  id: string;
  lastError: string | null;
  scheduledFor: string;
  sentAt: string | null;
  status: "pending" | "sent" | "skipped";
  storageGrantId: string;
  updatedAt: string;
}

interface WebSessionRecord {
  expiresAt: string;
  ownerId: string;
  ownerType: Principal["kind"];
  revokedAt: string | null;
}

interface DeviceSessionRecord {
  expiresAt: string;
  installationId: string;
  revokedAt: string | null;
  userId: string;
}

interface MemoryAgentExecution {
  execution: AgentExecution;
  ownerId: string;
  payloadHash: string;
}

interface ExtensionCodeRecord {
  expiresAt: string;
  ownerId: string;
  ownerType: Principal["kind"];
  usedAt: string | null;
}

interface EmailChallengeRecord {
  attempts: number;
  codeHash: string;
  createdAt: string;
  email: string;
  expiresAt: string;
  id: string;
  usedAt: string | null;
  userId: string | null;
}

interface RateLimitRecord {
  attempts: number;
  windowStartedAt: number;
}

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-";
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const DEVICE_TOKEN_PATTERN = /^pdt_[A-Za-z0-9_-]{43}$/;
const EMAIL_CODE_PATTERN = /^\d{6}$/;
const EXTENSION_CODE_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;
const INSTALLATION_ID_PATTERN = /^ins_[A-Za-z0-9_-]{24}$/;
const INSTALLATION_TOKEN_PATTERN = /^pit_[A-Za-z0-9_-]{43}$/;
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const SHOTS_PREFIX = "shots/";
export type AiFeature =
  | "assistant_turn"
  | "capture_filing"
  | "component_export"
  | "design_system"
  | "pin_diagnosis"
  | "reproduction"
  | "session_summary"
  | "voice_pin";

export interface AiFeatureSpec {
  credits: number;
  feature: AiFeature;
  inputUsdPerMillionTokens: number;
  maxTokens: number;
  model: string;
  outputUsdPerMillionTokens: number;
  timeoutMs: number;
}

// One credit is worth about US$ 0.003. Unit prices are Cloudflare's, in USD
// per million tokens: https://developers.cloudflare.com/workers-ai/platform/pricing/
export const AI_FEATURE_SPECS: Record<"reproduction", AiFeatureSpec> = {
  reproduction: {
    // A53: every Cloud AI call happens inside a charged action; the written
    // reproduction steps charge one credit per generation, like the voice.
    credits: 1,
    feature: "reproduction",
    inputUsdPerMillionTokens: 0.2,
    maxTokens: 2_048,
    model: "@cf/openai/gpt-oss-20b",
    outputUsdPerMillionTokens: 0.3,
    timeoutMs: 60_000,
  },
};
const AI_RESERVATION_TIMEOUT_MS = 5 * 60 * 1000;
// Credits of one assistant turn in the Cloud, staging included (F4 contract
// §2, D1).
export const ASSISTANT_TURN_CREDITS = 3;
// A turn's reservation: request id turn:<assistant message id>, resource
// assistant:<thread id> (F4 contract §2).
const ASSISTANT_TURN_REQUEST_PREFIX = "turn:";
const ASSISTANT_TURN_RESOURCE_PREFIX = "assistant:";
// A53: one credit per capture whose automatic destination calls the engine
// (decisions or similarity), reserved under capture:<capture id> — the
// capture's natural key, the session id.
export const CAPTURE_FILING_CREDITS = 1;
const CAPTURE_FILING_REQUEST_PREFIX = "capture:";
const CAPTURE_FILING_RESOURCE_PREFIX = "capture:";
const AI_FEATURES = new Set<AiFeature>([
  "assistant_turn",
  "capture_filing",
  "component_export",
  "design_system",
  "pin_diagnosis",
  "reproduction",
  "session_summary",
  "voice_pin",
]);

function aiFeatureValue(value: unknown): AiFeature {
  return AI_FEATURES.has(value as AiFeature) ? (value as AiFeature) : "session_summary";
}
const LEGAL_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const WEB_SESSION_COOKIE = "pinar_session";
const WEB_SESSION_PATTERN = /^pws_[A-Za-z0-9_-]{43}$/;

function shotObjectKey(id: string) {
  const filename = id.endsWith(".png") ? id : `${id}.png`;
  return `${SHOTS_PREFIX}${filename}`;
}
const memoryAccounts = new Map<string, AccountRecord>();
const memoryAgentExecutions = new Map<string, MemoryAgentExecution>();
const memoryLoopMetrics: Array<LoopMetric & { createdAt: string; id: string; ownerId: string }> = [];
const memoryOwnerPreferences = new Map<string, DeliveryPreferences>();
const memoryPinReviews = new Map<string, { lastExecutionId: string | null; status: PinReviewStatus; updatedAt: string }>();
const memoryPinReviewEvents: Array<PinReviewEvent & { captureId: string }> = [];
const memoryPinComments: PinComment[] = [];
const memoryAiCreditGrants = new Map<string, AiCreditGrantRecord>();
const memoryAiCreditUsages = new Map<string, AiCreditUsageRecord>();
const memoryCollections = new Map<string, Collection>();
const memoryCollectionCollaborators = new Map<string, CollectionCollaborator>();
interface CollectionInvitationRateWindow {
  attempts: number;
  startedAt: number;
}
const memoryCollectionInviteLimits = new Map<string, CollectionInvitationRateWindow>();
const memoryDeviceSessions = new Map<string, DeviceSessionRecord>();
const memoryEmailChallenges = new Map<string, EmailChallengeRecord>();
const memoryExtensionCodes = new Map<string, ExtensionCodeRecord>();
const memoryInstallations = new Map<string, InstallationRecord>();
const memoryLegalAcceptances = new Map<string, LegalAcceptanceRecord>();
const memoryProjects = new Map<string, Project>();
const memoryRateLimits = new Map<string, RateLimitRecord>();
const memorySessions = new Map<string, Session>();
const memoryBatches = new Map<string, MemoryBatch>();
const memorySessionRetentionExpiresAt = new Map<string, string>();
const memoryStorageGrants = new Map<string, StorageGrantRecord>();
const memoryStorageExpiryNotices = new Map<string, StorageExpiryNoticeRecord>();
const memoryStripeEvents = new Set<string>();
const memoryStripeSubscriptionStates = new Map<string, StripeSubscriptionStateRecord>();
const memoryWebSessions = new Map<string, WebSessionRecord>();
let memoryMigrationFailure = false;
let testNow: number | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringValue(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function numberValue(record: Record<string, unknown>, key: string) {
  const value = Number(record[key]);
  return Number.isFinite(value) ? value : 0;
}

function booleanValue(record: Record<string, unknown>, key: string, fallback = true) {
  const value = record[key];
  if (typeof value === "boolean") return value;
  if (value === 0 || value === "0" || value === "false") return false;
  if (value === 1 || value === "1" || value === "true") return true;
  return fallback;
}

function cloudSessionBatchId(session: Session): string | null {
  const value = (session as CloudSession).batchId;
  return typeof value === "string" && value ? value : null;
}

function withCloudBatchId(session: Session, batchId = cloudSessionBatchId(session)): CloudSession {
  return { ...session, batchId };
}

function parseCaptureBatch(
  body: Record<string, unknown>,
): { ok: true; batch: CaptureBatchInput | null } | { ok: false } {
  if (body.batch == null) return { ok: true, batch: null };
  if (!isRecord(body.batch)) return { ok: false };
  const id = stringValue(body.batch, "id").trim();
  const label = stringValue(body.batch, "label").trim();
  const startedAt = stringValue(body.batch, "startedAt").trim();
  if (!id || !label || !startedAt) return { ok: false };
  return { ok: true, batch: { id, label, startedAt } };
}

function batchFromRow(row: Record<string, unknown>): BatchRecord {
  return {
    finishedAt: typeof row.finished_at === "string" && row.finished_at ? row.finished_at : null,
    id: String(row.id || ""),
    label: String(row.label || ""),
    sessionCount: Number(row.session_count || 0),
    startedAt: String(row.started_at || ""),
  };
}

function deliveryPreferencesFromOwnerRow(row: Record<string, unknown> | null | undefined): DeliveryPreferences {
  if (!row) return { ...DEFAULT_DELIVERY_PREFERENCES };
  const projectId = typeof row.capture_project_id === "string" ? row.capture_project_id : "";
  const collectionId = typeof row.capture_collection_id === "string" ? row.capture_collection_id : "";
  return parseDeliveryPreferences({
    autoCaptureDestination: row.auto_capture_destination,
    captureDestination: projectId && collectionId ? { collectionId, projectId } : null,
    componentTarget: typeof row.component_target === "string" ? row.component_target : null,
    copyOnFinishBatch: row.copy_on_finish_batch,
    copyViewerContent: row.copy_viewer_content,
    handoffMode: row.handoff_mode,
    includeScreenshot: row.include_screenshot,
    includeViewer: row.include_viewer,
    language: row.language,
    sensitiveQueryKeys: row.sensitive_query_keys,
    voicePostProcessing: row.voice_post_processing,
  });
}

// The owner_preferences columns deliveryPreferencesFromOwnerRow parses.
const OWNER_PREFERENCE_ROW = `
          auto_capture_destination,
          capture_collection_id,
          capture_project_id,
          component_target,
          copy_on_finish_batch,
          copy_viewer_content,
          handoff_mode,
          include_screenshot,
          include_viewer,
          language,
          sensitive_query_keys,
          voice_post_processing`;

export async function readOwnerDeliveryPreferences(env: CloudEnv, ownerId: string): Promise<DeliveryPreferences> {
  try {
    return await selectOwnerDeliveryPreferences(env, ownerId);
  } catch {
    return { ...DEFAULT_DELIVERY_PREFERENCES };
  }
}

// The owner's preferences, throwing when D1 fails: the assistant's state
// reader must never take a failed read for the defaults.
async function selectOwnerDeliveryPreferences(env: CloudEnv, ownerId: string): Promise<DeliveryPreferences> {
  if (!ownerId) return { ...DEFAULT_DELIVERY_PREFERENCES };
  if (env.DB) {
    const row = await env.DB.prepare(`
        SELECT ${OWNER_PREFERENCE_ROW}
        FROM owner_preferences
        WHERE owner_id = ?
      `).bind(ownerId).first();
    return deliveryPreferencesFromOwnerRow(row);
  }
  const stored = memoryOwnerPreferences.get(ownerId);
  return stored ? parseDeliveryPreferences(stored) : { ...DEFAULT_DELIVERY_PREFERENCES };
}

function includeViewerContentForRequest(request: Request, preferences: { copyViewerContent: boolean; includeViewer: boolean }) {
  const requested = new URL(request.url).searchParams.get("includeViewerContent");
  const include = requested == null ? preferences.copyViewerContent : requested === "1";
  return preferences.includeViewer && include;
}

// The owner_preferences columns of each preference.
const OWNER_PREFERENCE_COLUMNS: Record<keyof DeliveryPreferences, readonly string[]> = {
  autoCaptureDestination: ["auto_capture_destination"],
  captureDestination: ["capture_project_id", "capture_collection_id"],
  componentTarget: ["component_target"],
  copyOnFinishBatch: ["copy_on_finish_batch"],
  copyViewerContent: ["copy_viewer_content"],
  handoffMode: ["handoff_mode"],
  includeScreenshot: ["include_screenshot"],
  includeViewer: ["include_viewer"],
  language: ["language"],
  sensitiveQueryKeys: ["sensitive_query_keys"],
  voicePostProcessing: ["voice_post_processing"],
};

// An existing row changes only in the columns of the keys the patch names
// (the keys mergeDeliveryPreferences reads): a preference changed by another
// writer since this one read the row keeps its new value instead of the
// value read before. The write answers with the row it left (RETURNING, on
// D1 and libSQL alike), so a caller never reports the values read before.
function patchedPreferenceColumns(patch: unknown): string[] {
  if (!isRecord(patch)) return [];
  return Object.entries(OWNER_PREFERENCE_COLUMNS).flatMap(([key, columns]) => (key in patch ? columns : []));
}

export async function writeOwnerDeliveryPreferences(
  env: CloudEnv,
  ownerId: string,
  patch: unknown,
): Promise<DeliveryPreferences> {
  const next = mergeDeliveryPreferences(await readOwnerDeliveryPreferences(env, ownerId), patch);
  const updatedAt = currentDate().toISOString();
  if (env.DB) {
    const updates = [...patchedPreferenceColumns(patch), "updated_at"].map((column) => `${column} = excluded.${column}`);
    const row = await env.DB.prepare(`
      INSERT INTO owner_preferences (
        owner_id,
        handoff_mode,
        include_screenshot,
        updated_at,
        capture_project_id,
        capture_collection_id,
        copy_on_finish_batch,
        copy_viewer_content,
        include_viewer,
        language,
        sensitive_query_keys,
        component_target,
        voice_post_processing,
        auto_capture_destination
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner_id) DO UPDATE SET ${updates.join(", ")}
      RETURNING ${OWNER_PREFERENCE_ROW}
    `).bind(
      ownerId,
      next.handoffMode,
      next.includeScreenshot ? 1 : 0,
      updatedAt,
      next.captureDestination?.projectId ?? null,
      next.captureDestination?.collectionId ?? null,
      next.copyOnFinishBatch,
      next.copyViewerContent ? 1 : 0,
      next.includeViewer ? 1 : 0,
      next.language,
      next.sensitiveQueryKeys,
      next.componentTarget,
      next.voicePostProcessing ? 1 : 0,
      next.autoCaptureDestination ? 1 : 0,
    ).first();
    // An upsert always leaves its row.
    if (!row) throw new Error("The preferences write returned no row");
    return deliveryPreferencesFromOwnerRow(row);
  }
  memoryOwnerPreferences.set(ownerId, next);
  return next;
}

async function readPreferences(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  return json({
    ok: true,
    ...(await readOwnerDeliveryPreferences(env, principal.id)),
    autoCaptureDestinationAvailable: await cloudAutoCaptureDestinationAvailable(env, principal),
  }, 200, { "Cache-Control": "private, no-store" });
}

async function updatePreferences(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  return json({
    ok: true,
    ...(await writeOwnerDeliveryPreferences(env, principal.id, await readJson(request))),
    autoCaptureDestinationAvailable: await cloudAutoCaptureDestinationAvailable(env, principal),
  });
}

function protectedValue(value: unknown) {
  return isRecord(value) && Boolean(value.isProtected ?? value.is_protected);
}

function stringArrayValue(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function collectionPlacementsValue(record: Record<string, unknown>) {
  const value = record.items;
  if (!Array.isArray(value)) return stringArrayValue(record, "ids");
  return value.flatMap((item): CollectionPlacement[] => {
    if (!isRecord(item) || typeof item.id !== "string") return [];
    return [{
      id: item.id,
      parentId: typeof item.parentId === "string" && item.parentId ? item.parentId : null,
    }];
  });
}

export async function readJson(message: Request | Response) {
  try {
    const value: unknown = await message.json();
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function corsHeaders(initial?: HeadersInit) {
  const headers = new Headers(initial);
  headers.set("Access-Control-Allow-Headers", "authorization, content-type, x-pinar-installation-id");
  headers.set("Access-Control-Allow-Methods", "DELETE, GET, OPTIONS, PATCH, POST");
  headers.set("Access-Control-Allow-Origin", "*");
  return headers;
}

export function json(data: unknown, status = 200, initial?: HeadersInit) {
  return Response.json(data, { headers: corsHeaders(initial), status });
}

function text(body: string, status = 200, initial?: HeadersInit) {
  return new Response(body, { headers: corsHeaders(initial), status });
}

function bearerToken(request: Request) {
  const header = request.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : header.trim();
}

function cookieValue(request: Request, name: string) {
  const cookies = request.headers.get("cookie") || "";
  for (const part of cookies.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return "";
}

function generateNanoId(size = 12) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  let id = "";
  for (let index = 0; index < size; index += 1) id += ALPHABET[bytes[index] & 63];
  return id;
}

function currentDate() {
  return new Date(testNow ?? Date.now());
}

function generateCode(size: number) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte & 31]).join("");
}

function generateEmailCode() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

function randomLetters(size = 8) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function randomCredential(prefix: string, byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `${prefix}${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
}

async function hashCredential(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashCode(env: CloudEnv, purpose: string, value: string) {
  const pepper = env.AUTH_PEPPER;
  if (!pepper) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pepper),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${purpose}:${value}`),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left: string, right: string) {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  if (leftBytes.byteLength !== rightBytes.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < leftBytes.byteLength; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

function accountPlan(value: unknown): AccountPlan {
  return value === "pro" ? "pro" : "free";
}

function complimentaryProUser(env: CloudEnv, userId: string) {
  return env.COMPLIMENTARY_PRO_USER_IDS?.split(",")
    .some((entry) => entry.trim() === userId) || false;
}

function effectiveAccountPlan(account: AccountRecord): AccountPlan {
  return account.complimentaryPro ? "pro" : account.plan;
}

function cloudTrialEnabled(env: CloudEnv) {
  return env.CLOUD_TRIAL_ENABLED === "true";
}

function optionalTimestamp(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

function cloudTrialForAccount(env: CloudEnv, account: AccountRecord): CloudTrialAccess {
  return cloudTrialAccess({
    enabled: cloudTrialEnabled(env),
    endsAt: account.cloudTrialEndsAt,
    now: currentDate(),
    plan: effectiveAccountPlan(account),
    startedAt: account.cloudTrialStartedAt,
  });
}

function newAccountTrial(env: CloudEnv) {
  return cloudTrialEnabled(env) ? newCloudTrialWindow(currentDate()) : null;
}

function accountFromRow(row: Record<string, unknown>, env: CloudEnv): AccountRecord {
  const email = String(row.email || "");
  const id = String(row.id || "");
  return {
    aiCreditRefillAt: String(row.ai_credit_refill_at || ""),
    billingStatus: row.billing_status === "canceled" || row.billing_status === "past_due"
      ? row.billing_status
      : "active",
    cloudTrialEndsAt: optionalTimestamp(row.cloud_trial_ends_at),
    cloudTrialStartedAt: optionalTimestamp(row.cloud_trial_started_at),
    complimentaryPro: complimentaryProUser(env, id),
    email,
    everPaid: Number(row.ever_paid) === 1,
    id,
    paidEligibilityEndedAt: String(row.paid_eligibility_ended_at || ""),
    plan: accountPlan(row.plan),
    stripeCustomerId: String(row.stripe_customer_id || ""),
    stripeSubscriptionId: String(row.stripe_subscription_id || ""),
  };
}

function legalAcceptanceFromRow(row: Record<string, unknown> | null): LegalAcceptanceRecord | null {
  if (!row) return null;
  const locale = row.locale === "pt" ? "pt" : row.locale === "en" ? "en" : null;
  const ownerType = row.owner_type === "account"
    ? "account"
    : row.owner_type === "installation" ? "installation" : null;
  const source = row.source === "account" || row.source === "checkout" || row.source === "remote_free"
    ? row.source
    : null;
  if (!locale || !ownerType || !source
    || typeof row.acceptable_use_version !== "string"
    || typeof row.accepted_at !== "string"
    || typeof row.owner_id !== "string"
    || typeof row.privacy_version !== "string"
    || typeof row.terms_version !== "string") return null;
  return {
    acceptableUseVersion: row.acceptable_use_version,
    acceptedAt: row.accepted_at,
    evidenceId: typeof row.evidence_id === "string" ? row.evidence_id : "",
    locale,
    ownerId: row.owner_id,
    ownerType,
    privacyVersion: row.privacy_version,
    source,
    termsVersion: row.terms_version,
  };
}

function accountAuthSession(account: AccountRecord): AccountAuthSession {
  return {
    billingAvailable: Boolean(account.stripeCustomerId),
    email: account.email,
    kind: "account",
    plan: effectiveAccountPlan(account),
    userId: account.id,
  };
}

function principalForAccount(account: AccountRecord): Principal {
  const plan = effectiveAccountPlan(account);
  return {
    email: account.email,
    id: account.id,
    isPermanent: plan === "pro",
    kind: "account",
    plan,
  };
}

function installationPrincipal(id: string): Principal {
  return { id, isPermanent: false, kind: "installation", plan: "free" };
}

function normalizeEmail(value: string) {
  return value.trim().toLocaleLowerCase("en-US");
}

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function clientIp(request: Request) {
  return request.headers.get("cf-connecting-ip")?.trim() || "unknown";
}

function requestCountry(request: Request) {
  const cfCountry = request.cf?.country;
  if (typeof cfCountry === "string") {
    return cfCountry.trim().toUpperCase();
  }
  // Outside Cloudflare (EdgeR behind the proxy) `request.cf` does not exist;
  // the proxy reports the visitor country in cf-ipcountry instead. XX means
  // unknown and T1 means Tor, both of which count as no country.
  const country = (request.headers.get("cf-ipcountry") ?? "").trim().toUpperCase();
  return country === "" || country === "XX" || country === "T1" ? null : country;
}

function pricingConfig(env: CloudEnv): PricingConfig | null {
  const config: PricingConfig = {
    aiCredits500BrlCents: Number(env.PRICING_AI_CREDITS_500_BRL_CENTS),
    aiCredits500UsdCents: Number(env.PRICING_AI_CREDITS_500_USD_CENTS),
    storage1Gb12MBrlCents: Number(env.PRICING_STORAGE_1GB_12M_BRL_CENTS),
    storage1Gb12MUsdCents: Number(env.PRICING_STORAGE_1GB_12M_USD_CENTS),
    storage5Gb12MBrlCents: Number(env.PRICING_STORAGE_5GB_12M_BRL_CENTS),
    storage5Gb12MUsdCents: Number(env.PRICING_STORAGE_5GB_12M_USD_CENTS),
    yearlyBrlCents: Number(env.PRICING_YEARLY_BRL_CENTS),
    yearlyUsdCents: Number(env.PRICING_YEARLY_USD_CENTS),
  };
  return Object.values(config).every((amount) => Number.isInteger(amount) && amount > 0)
    ? config
    : null;
}

// The extension maps the code to a reinstall hint; error stays for older clients.
function invalidRequestOrigin() {
  return json({ code: "invalid_request_origin", error: "Invalid request origin" }, 403);
}

function validMutationOrigin(request: Request, env: CloudEnv) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  if (origin === new URL(request.url).origin) return true;
  const extensionOrigin = env.EXTENSION_ORIGIN?.trim().replace(/\/+$/, "");
  return Boolean(extensionOrigin && origin === extensionOrigin);
}

// Only a same-origin path survives: control characters are refused because
// URL parsing strips them, so "/\t/evil.test" would resolve to another host.
function internalReturnTo(value: string) {
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) {
    return "/app";
  }
  const base = "https://pinar.invalid";
  try {
    const url = new URL(value, base);
    // Check the normalized path again: "/.//evil.test" normalizes to "//evil.test".
    const path = url.pathname + url.search + url.hash;
    return url.origin === base && path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") ? path : "/app";
  } catch {
    return "/app";
  }
}

function webSessionCookie(token: string, maxAge: number) {
  return `${WEB_SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

async function findAccountById(env: CloudEnv, id: string) {
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
    return row ? accountFromRow(row, env) : null;
  }
  const account = memoryAccounts.get(id);
  if (account) account.complimentaryPro = complimentaryProUser(env, account.id);
  return account || null;
}

async function findAccountByEmail(env: CloudEnv, email: string) {
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE")
      .bind(email).first();
    return row ? accountFromRow(row, env) : null;
  }
  const account = Array.from(memoryAccounts.values()).find((entry) => entry.email === email);
  if (account) account.complimentaryPro = complimentaryProUser(env, account.id);
  return account || null;
}

async function createFreeAccount(env: CloudEnv, email: string) {
  const existing = await findAccountByEmail(env, email);
  if (existing) return existing;
  const now = currentDate().toISOString();
  const userId = "usr_" + generateNanoId(24);
  const trial = newAccountTrial(env);
  const account: AccountRecord = {
    aiCreditRefillAt: "",
    billingStatus: "active",
    cloudTrialEndsAt: trial?.endsAt ?? null,
    cloudTrialStartedAt: trial?.startedAt ?? null,
    complimentaryPro: complimentaryProUser(env, userId),
    email,
    everPaid: false,
    id: userId,
    paidEligibilityEndedAt: "",
    plan: "free",
    stripeCustomerId: "",
    stripeSubscriptionId: "",
  };
  if (env.DB) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, email, plan, ever_paid, billing_status, created_at, updated_at, "
      + "cloud_trial_started_at, cloud_trial_ends_at) "
      + "VALUES (?, ?, 'free', 0, 'active', ?, ?, ?, ?)",
    ).bind(account.id, email, now, now, account.cloudTrialStartedAt, account.cloudTrialEndsAt).run();
    return findAccountByEmail(env, email);
  }
  memoryAccounts.set(account.id, account);
  return account;
}

async function findAccountByStripeCustomer(env: CloudEnv, customerId: string) {
  if (!customerId) return null;
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM users WHERE stripe_customer_id = ?")
      .bind(customerId).first();
    return row ? accountFromRow(row, env) : null;
  }
  const account = Array.from(memoryAccounts.values()).find(
    (account) => account.stripeCustomerId === customerId,
  );
  if (account) account.complimentaryPro = complimentaryProUser(env, account.id);
  return account || null;
}

interface GrantAiCreditsInput {
  credits: number;
  env: CloudEnv;
  expiresAt: string | null;
  ownerId: string;
  ownerType: Principal["kind"];
  sourceId: string;
  sourceType: AiCreditSourceType;
}

async function grantAiCredits(input: GrantAiCreditsInput) {
  const createdAt = currentDate().toISOString();
  if (input.env.DB) {
    await input.env.DB.prepare(
      "INSERT OR IGNORE INTO ai_credit_grants "
      + "(id, owner_type, owner_id, source_type, source_id, credits, consumed_credits, expires_at, created_at) "
      + "VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)",
    ).bind(
      "aic_" + generateNanoId(24),
      input.ownerType,
      input.ownerId,
      input.sourceType,
      input.sourceId,
      input.credits,
      input.expiresAt,
      createdAt,
    ).run();
    return;
  }
  if (memoryAiCreditGrants.has(input.sourceId)) return;
  memoryAiCreditGrants.set(input.sourceId, {
    consumedCredits: 0,
    createdAt,
    credits: input.credits,
    expiresAt: input.expiresAt,
    id: "aic_" + generateNanoId(24),
    ownerId: input.ownerId,
    ownerType: input.ownerType,
    sourceId: input.sourceId,
    sourceType: input.sourceType,
  });
}

async function moveAiCreditsToAccount(env: CloudEnv, installationId: string, userId: string) {
  if (env.DB) {
    await env.DB.prepare(
      "UPDATE ai_credit_grants SET owner_type = 'account', owner_id = ? "
      + "WHERE owner_type = 'installation' AND owner_id = ?",
    ).bind(userId, installationId).run();
    return;
  }
  for (const grant of memoryAiCreditGrants.values()) {
    if (grant.ownerType !== "installation" || grant.ownerId !== installationId) continue;
    grant.ownerId = userId;
    grant.ownerType = "account";
  }
}

async function aiCreditBalance(env: CloudEnv, principal: Principal) {
  const now = currentDate().toISOString();
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT COALESCE(SUM(credits - consumed_credits), 0) AS balance, MIN(expires_at) AS next_expiry_at "
      + "FROM ai_credit_grants WHERE owner_type = ? AND owner_id = ? "
      + "AND (expires_at IS NULL OR expires_at > ?)",
    ).bind(principal.kind, principal.id, now).first();
    return {
      balance: Number(row?.balance || 0),
      nextExpiryAt: typeof row?.next_expiry_at === "string" ? row.next_expiry_at : null,
    };
  }
  const grants = Array.from(memoryAiCreditGrants.values()).filter(
    (grant) => grant.ownerType === principal.kind
      && grant.ownerId === principal.id
      && (!grant.expiresAt || grant.expiresAt > now),
  );
  return {
    balance: grants.reduce((total, grant) => total + grant.credits - grant.consumedCredits, 0),
    nextExpiryAt: grants.map((grant) => grant.expiresAt).filter((value) => value !== null).sort()[0] || null,
  };
}

function aiUsageFromRow(row: Record<string, unknown>): AiCreditUsageRecord {
  return {
    completedAt: typeof row.completed_at === "string" ? row.completed_at : null,
    costUsdMicros: row.cost_usd_micros === null || row.cost_usd_micros === undefined
      ? null
      : numberValue(row, "cost_usd_micros"),
    createdAt: String(row.created_at || ""),
    credits: numberValue(row, "credits"),
    errorCode: typeof row.error_code === "string" ? row.error_code : null,
    feature: aiFeatureValue(row.feature),
    grantId: String(row.grant_id || ""),
    id: String(row.id || ""),
    inputTokens: row.input_tokens === null || row.input_tokens === undefined
      ? null
      : numberValue(row, "input_tokens"),
    model: String(row.model || ""),
    outputTokens: row.output_tokens === null || row.output_tokens === undefined
      ? null
      : numberValue(row, "output_tokens"),
    ownerId: String(row.owner_id || ""),
    ownerType: row.owner_type === "account" ? "account" : "installation",
    requestId: String(row.request_id || ""),
    resourceId: String(row.resource_id || ""),
    resultJson: typeof row.result_json === "string" ? row.result_json : null,
    status: row.status === "succeeded" || row.status === "refunded" ? row.status : "reserved",
  };
}

function aiUsageKey(principal: Principal, requestId: string) {
  return `${principal.kind}:${principal.id}:${requestId}`;
}

async function findAiCreditUsage(env: CloudEnv, principal: Principal, requestId: string) {
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT * FROM ai_credit_usages WHERE owner_type = ? AND owner_id = ? AND request_id = ?",
    ).bind(principal.kind, principal.id, requestId).first();
    return row ? aiUsageFromRow(row) : null;
  }
  return memoryAiCreditUsages.get(aiUsageKey(principal, requestId)) || null;
}

/**
 * The account view is a compact billing history, not inference telemetry. Keep
 * model names, prompts, resource ids, and retired features out of the response
 * that reaches the browser. Voice transcription, assistant turns and the
 * capture's automatic destination (A53) are the credit-bearing AI operations
 * exposed to accounts.
 */
async function listAiUsageHistory(env: CloudEnv, principal: Principal, limit = 25): Promise<AiUsageHistoryEntry[]> {
  const toEntry = (usage: AiCreditUsageRecord): AiUsageHistoryEntry | null => {
    if (usage.feature !== "voice_pin" && usage.feature !== "assistant_turn" && usage.feature !== "capture_filing" && usage.feature !== "reproduction") return null;
    return {
      completedAt: usage.completedAt,
      createdAt: usage.createdAt,
      credits: usage.credits,
      feature: usage.feature,
      status: usage.status,
    };
  };

  if (env.DB) {
    const result = await env.DB.prepare(
      "SELECT * FROM ai_credit_usages WHERE owner_type = ? AND owner_id = ? AND feature IN ('voice_pin', 'assistant_turn', 'capture_filing', 'reproduction') ORDER BY created_at DESC, rowid DESC LIMIT ?",
    ).bind(principal.kind, principal.id, limit).all();
    return (result.results || []).map(aiUsageFromRow).map(toEntry).filter((entry): entry is AiUsageHistoryEntry => entry !== null);
  }

  return Array.from(memoryAiCreditUsages.values()).reverse()
    .filter((usage) => usage.ownerType === principal.kind && usage.ownerId === principal.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, limit)
    .map(toEntry)
    .filter((entry): entry is AiUsageHistoryEntry => entry !== null);
}

async function nextAiCreditGrantId(env: CloudEnv, principal: Principal, credits: number) {
  const now = currentDate().toISOString();
  if (env.DB) {
    const row = await env.DB.prepare(`
      SELECT id FROM ai_credit_grants
      WHERE owner_type = ? AND owner_id = ?
        AND credits - consumed_credits >= ?
        AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY
        CASE WHEN source_type = 'purchase' THEN 1 ELSE 0 END,
        CASE WHEN expires_at IS NULL THEN 1 ELSE 0 END,
        expires_at ASC,
        created_at ASC
      LIMIT 1
    `).bind(principal.kind, principal.id, credits, now).first();
    return typeof row?.id === "string" ? row.id : null;
  }
  return Array.from(memoryAiCreditGrants.values())
    .filter((grant) => grant.ownerType === principal.kind
      && grant.ownerId === principal.id
      && grant.credits - grant.consumedCredits >= credits
      && (!grant.expiresAt || grant.expiresAt > now))
    .sort((left, right) => {
      const leftPurchase = left.sourceType === "purchase" ? 1 : 0;
      const rightPurchase = right.sourceType === "purchase" ? 1 : 0;
      if (leftPurchase !== rightPurchase) return leftPurchase - rightPurchase;
      const leftExpiry = left.expiresAt || "9999";
      const rightExpiry = right.expiresAt || "9999";
      return leftExpiry.localeCompare(rightExpiry) || left.createdAt.localeCompare(right.createdAt);
    })[0]?.id || null;
}

type AiReservation =
  | { kind: "existing"; usage: AiCreditUsageRecord }
  | { kind: "reserved"; usage: AiCreditUsageRecord };

async function reserveAiCreditUsage(
  env: CloudEnv,
  principal: Principal,
  requestId: string,
  resourceId: string,
  spec: Pick<AiFeatureSpec, "credits" | "feature" | "model">,
): Promise<AiReservation | null> {
  const existing = await findAiCreditUsage(env, principal, requestId);
  if (existing) return { kind: "existing", usage: existing };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const grantId = await nextAiCreditGrantId(env, principal, spec.credits);
    if (!grantId) return null;
    const usage: AiCreditUsageRecord = {
      completedAt: null,
      costUsdMicros: null,
      createdAt: currentDate().toISOString(),
      credits: spec.credits,
      errorCode: null,
      feature: spec.feature,
      grantId,
      id: "aiu_" + generateNanoId(24),
      inputTokens: null,
      model: spec.model,
      outputTokens: null,
      ownerId: principal.id,
      ownerType: principal.kind,
      requestId,
      resourceId,
      resultJson: null,
      status: "reserved",
    };
    if (!env.DB) {
      // F4d: re-validate after the grant read — a concurrent reservation of
      // the same request may have recorded or settled its row while this one
      // awaited (the read above is stale). The re-check, the debit and the
      // record are one synchronous section (no await between them), so two
      // reservations of the same id can never debit twice; D1 keeps its
      // UNIQUE (owner, request) guard instead.
      const raced = memoryAiCreditUsages.get(aiUsageKey(principal, requestId));
      if (raced) return { kind: "existing", usage: raced };
      const grant = Array.from(memoryAiCreditGrants.values()).find((item) => item.id === grantId);
      if (!grant || grant.credits - grant.consumedCredits < usage.credits) continue;
      grant.consumedCredits += usage.credits;
      memoryAiCreditUsages.set(aiUsageKey(principal, requestId), usage);
      return { kind: "reserved", usage };
    }
    try {
      await env.DB.prepare(`
        INSERT INTO ai_credit_usages (
          id, request_id, owner_type, owner_id, grant_id, feature, resource_id, model, credits,
          status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?)
      `).bind(
        usage.id,
        usage.requestId,
        usage.ownerType,
        usage.ownerId,
        usage.grantId,
        usage.feature,
        usage.resourceId,
        usage.model,
        usage.credits,
        usage.createdAt,
      ).run();
      return { kind: "reserved", usage };
    } catch (error) {
      const racedUsage = await findAiCreditUsage(env, principal, requestId);
      if (racedUsage) return { kind: "existing", usage: racedUsage };
      if (!String(error).includes("insufficient_ai_credits")) throw error;
    }
  }
  return null;
}

// `model` replaces the reserved one when the model that answered is only
// known at the end (the assistant chain's link); a null cost is unknown.
async function completeAiCreditUsage(
  env: CloudEnv,
  usage: AiCreditUsageRecord,
  resultJson: string,
  inputTokens: number,
  outputTokens: number,
  costUsdMicros: number | null,
  model: string = usage.model,
) {
  const completedAt = currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(`
      UPDATE ai_credit_usages
      SET status = 'succeeded', result_json = ?, input_tokens = ?, output_tokens = ?,
        cost_usd_micros = ?, completed_at = ?, model = ?
      WHERE id = ? AND status = 'reserved'
    `).bind(resultJson, inputTokens, outputTokens, costUsdMicros, completedAt, model, usage.id).run();
    const settled = await findAiCreditUsage(env, {
      id: usage.ownerId,
      isPermanent: false,
      kind: usage.ownerType,
      plan: "free",
    }, usage.requestId);
    if (settled?.status !== "succeeded") throw new Error("ai_usage_settlement_failed");
    return settled;
  }
  if (usage.status !== "reserved") throw new Error("ai_usage_settlement_failed");
  usage.completedAt = completedAt;
  usage.costUsdMicros = costUsdMicros;
  usage.inputTokens = inputTokens;
  usage.model = model;
  usage.outputTokens = outputTokens;
  usage.resultJson = resultJson;
  usage.status = "succeeded";
  return usage;
}

// onlyReserved: the refund only settles a reservation still open (the
// sweeper and an assistant turn, whose consume is final).
async function refundAiCreditUsage(env: CloudEnv, usage: AiCreditUsageRecord, errorCode: string, onlyReserved = false) {
  const completedAt = currentDate().toISOString();
  if (env.DB) {
    // reserved → refunded (the engine never answered) and succeeded →
    // refunded (the result was consumed and then not delivered, as the
    // reproduction's 404 answers) both credit the grant back.
    await env.DB.prepare(`
      UPDATE ai_credit_usages SET status = 'refunded', error_code = ?, completed_at = ?
      WHERE id = ? AND status IN ('reserved', ?)
    `).bind(errorCode, completedAt, usage.id, onlyReserved ? "reserved" : "succeeded").run();
    return;
  }
  if (usage.status !== "reserved" && (onlyReserved || usage.status !== "succeeded")) return;
  const grant = Array.from(memoryAiCreditGrants.values()).find((item) => item.id === usage.grantId);
  if (!grant || grant.consumedCredits < usage.credits) throw new Error("ai_credit_refund_failed");
  grant.consumedCredits -= usage.credits;
  usage.completedAt = completedAt;
  usage.errorCode = errorCode;
  usage.status = "refunded";
}

// The result_json of a turn the sweeper consumes: its run stored the final
// answer but never settled, so the chain's billing is unknown (as in a
// settlement without billing).
const SWEPT_TURN_RESULT_JSON = JSON.stringify({ costSource: "none", fallback: false, link: 0 });

// The refund code of a stopped turn without usage: ASSISTANT_TURN_STOPPED_REFUND
// in assistant/http.ts, which this module only loads lazily.
const ASSISTANT_TURN_STOPPED_REFUND = "assistant_turn_stopped";

// How the sweeper settles an open assistant_turn reservation, from the
// assistant message under its request id (turn:<message id>), owned by the
// reservation's account, exactly as its run would have: a final answer is
// consumed; a stopped turn is consumed with the usage it reported and
// refunded as a stop without one; anything else is a timeout. A turn still
// running is left reserved ("wait"): its executor may still store its answer
// and settle it, or a later sweep settles it once the row is terminal.
type SweptTurnSettlement =
  | { kind: "consume"; usage: AssistantMessageUsage | null }
  | { kind: "refund"; code: string }
  | { kind: "wait" };

async function sweptTurnSettlement(env: CloudEnv, usage: AiCreditUsageRecord): Promise<SweptTurnSettlement> {
  const timeout: SweptTurnSettlement = { code: "reservation_timeout", kind: "refund" };
  if (usage.feature !== "assistant_turn" || usage.ownerType !== "account") return timeout;
  if (!usage.requestId.startsWith(ASSISTANT_TURN_REQUEST_PREFIX)) return timeout;
  const messageId = usage.requestId.slice(ASSISTANT_TURN_REQUEST_PREFIX.length);
  if (await cloudAssistantTurnRunning(env, usage.ownerId, messageId)) return { kind: "wait" };
  const answer = await cloudAssistantSettledAnswer(env, usage.ownerId, messageId);
  if (answer === null) return timeout;
  if (answer.status === "stopped" && answer.usage === null) return { code: ASSISTANT_TURN_STOPPED_REFUND, kind: "refund" };
  return { kind: "consume", usage: answer.usage };
}

// Consumes the reservation of an answered turn from the sweeper, with the
// tokens its turn reported (when stored) and no cost or error; like the
// refund, only while it is still open.
async function consumeAnsweredTurnUsage(env: CloudEnv, usage: AiCreditUsageRecord, tokens: AssistantMessageUsage | null) {
  const completedAt = currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(`
      UPDATE ai_credit_usages
      SET status = 'succeeded', result_json = ?, cost_usd_micros = NULL, error_code = NULL, completed_at = ?,
        input_tokens = COALESCE(?, input_tokens), output_tokens = COALESCE(?, output_tokens)
      WHERE id = ? AND status = 'reserved'
    `).bind(SWEPT_TURN_RESULT_JSON, completedAt, tokens?.inputTokens ?? null, tokens?.outputTokens ?? null, usage.id).run();
    return;
  }
  if (usage.status !== "reserved") return;
  usage.completedAt = completedAt;
  usage.costUsdMicros = null;
  usage.errorCode = null;
  if (tokens) {
    usage.inputTokens = tokens.inputTokens;
    usage.outputTokens = tokens.outputTokens;
  }
  usage.resultJson = SWEPT_TURN_RESULT_JSON;
  usage.status = "succeeded";
}

// The frequent cron (A39): every reservation open past the timeout is
// settled, once: each write only moves a reservation still open. An
// assistant turn is settled by its stored answer (sweptTurnSettlement);
// anything else is refunded as reservation_timeout.
export async function refundStaleAiReservations(env: CloudEnv) {
  // First the assistant turns whose executor died (#160): an abandoned
  // running turn becomes an error, or "stopped" without usage when a Stop
  // was requested, so its reservation (open longer than the abandonment
  // limit) settles below by that row, once. A failure here still lets the
  // other reservations settle (a turn left running waits), and is reported
  // after them.
  let closeFailure: unknown = null;
  try {
    await closeAbandonedAssistantTurns(env, currentDate());
  } catch (error) {
    closeFailure = error;
  }
  const cutoff = new Date(currentDate().getTime() - AI_RESERVATION_TIMEOUT_MS).toISOString();
  let usages: AiCreditUsageRecord[];
  if (env.DB) {
    const result = await env.DB.prepare(
      "SELECT * FROM ai_credit_usages WHERE status = 'reserved' AND created_at <= ?",
    ).bind(cutoff).all();
    usages = (result.results || []).map(aiUsageFromRow);
  } else {
    usages = Array.from(memoryAiCreditUsages.values()).filter(
      (usage) => usage.status === "reserved" && usage.createdAt <= cutoff,
    );
  }
  let consumedReservations = 0;
  let refundedReservations = 0;
  for (const usage of usages) {
    const settlement = await sweptTurnSettlement(env, usage);
    if (settlement.kind === "consume") {
      await consumeAnsweredTurnUsage(env, usage, settlement.usage);
      consumedReservations += 1;
    } else if (settlement.kind === "refund") {
      await refundAiCreditUsage(env, usage, settlement.code, true);
      refundedReservations += 1;
    }
  }
  if (closeFailure !== null) throw closeFailure;
  return { consumedReservations, refundedReservations };
}

interface GrantStorageInput {
  byteCount: number;
  env: CloudEnv;
  expiresAt: string;
  sourceId: string;
  sourceType: StorageGrantRecord["sourceType"];
  startsAt: string;
  userId: string;
}

async function grantStorage(input: GrantStorageInput) {
  const createdAt = currentDate().toISOString();
  if (input.env.DB) {
    await input.env.DB.prepare(
      "INSERT OR IGNORE INTO storage_grants "
      + "(id, user_id, source_type, source_id, byte_count, starts_at, expires_at, created_at) "
      + "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      "stg_" + generateNanoId(24),
      input.userId,
      input.sourceType,
      input.sourceId,
      input.byteCount,
      input.startsAt,
      input.expiresAt,
      createdAt,
    ).run();
    return;
  }
  if (memoryStorageGrants.has(input.sourceId)) return;
  memoryStorageGrants.set(input.sourceId, {
    byteCount: input.byteCount,
    createdAt,
    expiresAt: input.expiresAt,
    id: "stg_" + generateNanoId(24),
    sourceId: input.sourceId,
    sourceType: input.sourceType,
    startsAt: input.startsAt,
    userId: input.userId,
  });
}

async function preserveAccountSessions(env: CloudEnv, userId: string, plan?: AccountPlan) {
  if (env.DB) {
    if (plan) {
      await env.DB.prepare(
        "UPDATE sessions SET is_permanent = 1, plan = ?, retention_expires_at = NULL WHERE user_id = ?",
      )
        .bind(plan, userId).run();
    } else {
      await env.DB.prepare("UPDATE sessions SET is_permanent = 1, retention_expires_at = NULL WHERE user_id = ?")
        .bind(userId).run();
    }
    return;
  }
  for (const session of memorySessions.values()) {
    if (session.userId !== userId) continue;
    session.isPermanent = true;
    if (plan) session.plan = plan;
    memorySessionRetentionExpiresAt.delete(session.id);
  }
}

async function storageGrantSummary(env: CloudEnv, userId: string) {
  const now = currentDate().toISOString();
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT COALESCE(SUM(CASE WHEN expires_at > ? THEN byte_count ELSE 0 END), 0) AS active_bytes, "
      + "MAX(CASE WHEN expires_at <= ? THEN expires_at ELSE NULL END) AS latest_expired_at, "
      + "MIN(CASE WHEN expires_at > ? THEN expires_at ELSE NULL END) AS next_expiry_at "
      + "FROM storage_grants WHERE user_id = ?",
    ).bind(now, now, now, userId).first();
    return {
      activeBytes: Number(row?.active_bytes || 0),
      latestExpiredAt: typeof row?.latest_expired_at === "string" ? row.latest_expired_at : null,
      nextExpiryAt: typeof row?.next_expiry_at === "string" ? row.next_expiry_at : null,
    };
  }
  const grants = Array.from(memoryStorageGrants.values()).filter((grant) => grant.userId === userId);
  return {
    activeBytes: grants
      .filter((grant) => grant.expiresAt > now)
      .reduce((total, grant) => total + grant.byteCount, 0),
    latestExpiredAt: grants
      .filter((grant) => grant.expiresAt <= now)
      .map((grant) => grant.expiresAt)
      .sort()
      .at(-1) || null,
    nextExpiryAt: grants
      .filter((grant) => grant.expiresAt > now)
      .map((grant) => grant.expiresAt)
      .sort()[0] || null,
  };
}

async function storageUsedBytes(env: CloudEnv, ownerId: string) {
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT COALESCE(SUM(CASE WHEN byte_size > 0 THEN byte_size ELSE 0 END), 0) AS used_bytes "
      + "FROM sessions WHERE user_id = ?",
    ).bind(ownerId).first();
    return Number(row?.used_bytes || 0);
  }
  return Array.from(memorySessions.values())
    .filter((session) => session.userId === ownerId)
    .reduce((total, session) => total + Math.max(0, Number(session.byteSize || 0)), 0);
}

async function existingSessionBytes(env: CloudEnv, ownerId: string, sessionId: string) {
  if (env.DB) {
    const row = await env.DB.prepare("SELECT byte_size FROM sessions WHERE user_id = ? AND id = ?")
      .bind(ownerId, sessionId).first();
    return Number(row?.byte_size || 0);
  }
  const session = memorySessions.get(sessionId);
  return session?.userId === ownerId ? Number(session.byteSize || 0) : 0;
}

async function storageForPrincipal(env: CloudEnv, principal: Principal): Promise<StorageEntitlement> {
  const grants = principal.kind === "account"
    ? await storageGrantSummary(env, principal.id)
    : { activeBytes: 0, latestExpiredAt: null, nextExpiryAt: null };
  const account = principal.kind === "account" ? await findAccountById(env, principal.id) : null;
  return storageEntitlement({
    activeAddOnBytes: grants.activeBytes,
    baseBytes: baseStorageBytes(principal.plan),
    latestExpiredAt: laterExpiry(grants.latestExpiredAt, account?.paidEligibilityEndedAt || null),
    nextExpiryAt: grants.nextExpiryAt,
    now: currentDate(),
    usedBytes: await storageUsedBytes(env, principal.id),
  });
}

async function clearLegacyAccountRefill(env: CloudEnv, account: AccountRecord) {
  if (!account.aiCreditRefillAt) return;
  if (env.DB) {
    await env.DB.prepare("UPDATE users SET ai_credit_refill_at = NULL, updated_at = ? WHERE id = ?")
      .bind(currentDate().toISOString(), account.id).run();
  }
  account.aiCreditRefillAt = "";
}

async function ensureInitialProCredits(env: CloudEnv, account: AccountRecord) {
  const eligible = effectiveAccountPlan(account) === "pro"
    && (account.billingStatus === "active" || account.complimentaryPro);
  if (!eligible) return;
  const now = currentDate();
  await grantAiCredits({
    credits: PRO_INITIAL_AI_CREDITS,
    env,
    expiresAt: addUtcYears(now, 1).toISOString(),
    ownerId: account.id,
    ownerType: "account",
    sourceId: `pro_initial:${account.id}`,
    sourceType: "pro_initial",
  });
  await clearLegacyAccountRefill(env, account);
}

async function stripeEventProcessed(env: CloudEnv, eventId: string) {
  if (env.DB) {
    return Boolean(await env.DB.prepare("SELECT id FROM stripe_events WHERE id = ?").bind(eventId).first());
  }
  return memoryStripeEvents.has(eventId);
}

async function recordStripeEvent(env: CloudEnv, eventId: string, eventType: string) {
  const now = currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO stripe_events (id, type, created_at, processed_at) VALUES (?, ?, ?, ?)",
    ).bind(eventId, eventType, now, now).run();
    return;
  }
  memoryStripeEvents.add(eventId);
}

async function authSessionForPrincipal(env: CloudEnv, principal: Principal): Promise<AuthSession | null> {
  if (principal.kind === "installation") {
    return { installationId: principal.id, kind: "installation", plan: "free" };
  }
  const account = await findAccountById(env, principal.id);
  return account ? accountAuthSession(account) : null;
}

async function consumeRateLimit(
  env: CloudEnv,
  action: string,
  scope: string,
  limit: number,
  windowMs: number,
) {
  const scopeHash = await hashCredential(scope);
  const now = currentDate();
  const cutoff = new Date(now.getTime() - windowMs).toISOString();
  if (env.DB) {
    const row = await env.DB.prepare(`
      INSERT INTO auth_rate_limits (action, scope_hash, window_started_at, attempts)
      VALUES (?, ?, ?, 1)
      ON CONFLICT(action, scope_hash) DO UPDATE SET
        attempts = CASE WHEN window_started_at <= ? THEN 1 ELSE attempts + 1 END,
        window_started_at = CASE WHEN window_started_at <= ? THEN excluded.window_started_at ELSE window_started_at END
      RETURNING attempts
    `).bind(action, scopeHash, now.toISOString(), cutoff, cutoff).first();
    return Number(row?.attempts || 0) <= limit;
  }
  const key = `${action}:${scopeHash}`;
  const record = memoryRateLimits.get(key);
  if (!record || record.windowStartedAt <= now.getTime() - windowMs) {
    memoryRateLimits.set(key, { attempts: 1, windowStartedAt: now.getTime() });
    return true;
  }
  record.attempts += 1;
  return record.attempts <= limit;
}

async function withinRateLimits(
  env: CloudEnv,
  action: string,
  scopes: Array<{ limit: number; scope: string }>,
  windowMs: number,
) {
  for (const item of scopes) {
    if (!await consumeRateLimit(env, action, item.scope, item.limit, windowMs)) return false;
  }
  return true;
}

function sessionFromRow(row: Record<string, unknown>): CloudSession {
  const id = String(row.id || "");
  const capture = decodeVisualCaptureJson(String(row.pins_json || "[]"), id);
  return {
    batchId: typeof row.batch_id === "string" && row.batch_id ? row.batch_id : null,
    byteSize: Number(row.byte_size || 0),
    captureId: capture.captureId,
    collectionId: String(row.collection_id || ""),
    createdAt: String(row.created_at || ""),
    ...(row.filed_by === "auto" ? { filedBy: "auto" as const } : {}),
    id,
    isPermanent: Boolean(row.is_permanent),
    page: {
      ...(capture.page.description ? { description: capture.page.description } : {}),
      title: String(row.title || ""),
      url: String(row.url || ""),
      viewport: capture.page.viewport,
    },
    pinCount: Number(row.pin_count || 0),
    pins: capture.pins,
    plan: accountPlan(row.plan),
    position: Number(row.position || 0),
    privacy: capture.privacy,
    reproduction: capture.reproduction,
    schemaVersion: capture.schemaVersion,
    shotId: String(row.shot_id || ""),
    shotUrl: typeof row.shot_url === "string" ? row.shot_url : null,
    includeScreenshot: row.include_screenshot === undefined || row.include_screenshot === null
      ? true
      : Number(row.include_screenshot) !== 0,
    userId: typeof row.user_id === "string" ? row.user_id : null,
  };
}

function sessionMatchesQuery(session: Session, query: string) {
  if (!query) return true;
  const needle = query.toLocaleLowerCase();
  return [session.page?.title, session.page?.description, session.page?.url, JSON.stringify(session.pins || [])].some((value) => {
    return String(value || "").toLocaleLowerCase().includes(needle);
  });
}

// Share token types and functions
interface ShareToken {
  id: string;
  token: string;
  resourceType: "session" | "project" | "collection" | "batch";
  resourceId: string;
  ownerId: string;
  status: "active" | "revoked";
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function shareTokenFromRow(row: Record<string, unknown>): ShareToken {
  return {
    id: String(row.id || ""),
    token: String(row.token || ""),
    resourceType: String(row.resource_type || "") as ShareToken["resourceType"],
    resourceId: String(row.resource_id || ""),
    ownerId: String(row.owner_id || ""),
    status: String(row.status || "active") as ShareToken["status"],
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
    createdAt: String(row.created_at || ""),
    updatedAt: String(row.updated_at || ""),
  };
}

function generateShareToken() {
  return "sh_" + generateNanoId(32);
}

async function findActiveShareToken(
  env: CloudEnv,
  resourceType: ShareToken["resourceType"],
  resourceId: string,
): Promise<ShareToken | null> {
  if (!env.DB) return null;
  const now = currentDate().toISOString();
  const row = await env.DB.prepare(
    `SELECT * FROM share_tokens 
     WHERE resource_type = ? AND resource_id = ? AND status = 'active' 
     AND (expires_at IS NULL OR expires_at > ?)`,
  ).bind(resourceType, resourceId, now).first();
  return row ? shareTokenFromRow(row) : null;
}

async function validateShareToken(
  env: CloudEnv,
  token: string,
): Promise<ShareToken | null> {
  if (!env.DB) return null;
  if (!token.startsWith("sh_")) return null;
  const now = currentDate().toISOString();
  const row = await env.DB.prepare(
    `SELECT * FROM share_tokens 
     WHERE token = ? AND status = 'active' 
     AND (expires_at IS NULL OR expires_at > ?)`,
  ).bind(token, now).first();
  return row ? shareTokenFromRow(row) : null;
}

async function createShareToken(
  env: CloudEnv,
  resourceType: ShareToken["resourceType"],
  resourceId: string,
  ownerId: string,
  expiresAt: string | null = null,
): Promise<ShareToken | null> {
  if (!env.DB) return null;
  
  const existing = await findActiveShareToken(env, resourceType, resourceId);
  if (existing) return existing;
  
  const now = currentDate().toISOString();
  const token = generateShareToken();
  const id = "sht_" + generateNanoId(24);
  
  try {
    // The token and its audit event commit together (#161).
    const eventId = "ste_" + generateNanoId(24);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO share_tokens
         (id, token, resource_type, resource_id, owner_id, status, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      ).bind(id, token, resourceType, resourceId, ownerId, expiresAt, now, now),
      env.DB.prepare(
        `INSERT INTO share_token_events (id, share_token_id, actor_id, action, created_at)
         VALUES (?, ?, ?, 'created', ?)`,
      ).bind(eventId, id, ownerId, now),
    ]);
    
    return {
      id,
      token,
      resourceType,
      resourceId,
      ownerId,
      status: "active",
      expiresAt,
      createdAt: now,
      updatedAt: now,
    };
  } catch {
    return null;
  }
}

async function revokeShareToken(
  env: CloudEnv,
  resourceType: ShareToken["resourceType"],
  resourceId: string,
  ownerId: string,
): Promise<boolean> {
  if (!env.DB) return false;
  const now = currentDate().toISOString();
  
  try {
    // Get the token ID before revoking (for audit)
    const token = await findActiveShareToken(env, resourceType, resourceId);
    if (!token || token.ownerId !== ownerId) return false;
    
    // The revocation and its audit event commit together (#161).
    const eventId = "ste_" + generateNanoId(24);
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE share_tokens
         SET status = 'revoked', updated_at = ?
         WHERE resource_type = ? AND resource_id = ? AND owner_id = ? AND status = 'active'`,
      ).bind(now, resourceType, resourceId, ownerId),
      // A concurrent revoke changed the token first: no event of its own.
      changedRowGuard(env.DB),
      env.DB.prepare(
        `INSERT INTO share_token_events (id, share_token_id, actor_id, action, created_at)
         VALUES (?, ?, ?, 'revoked', ?)`,
      ).bind(eventId, token.id, ownerId, now),
    ]);
    
    return true;
  } catch {
    return false;
  }
}

async function listShareTokens(
  env: CloudEnv,
  ownerId: string,
): Promise<ShareToken[]> {
  if (!env.DB) return [];
  const result = await env.DB.prepare(
    "SELECT * FROM share_tokens WHERE owner_id = ? ORDER BY created_at DESC",
  ).bind(ownerId).all();
  return (result.results || []).map(shareTokenFromRow);
}

interface PublicSessionShare {
  row: Record<string, unknown>;
  token: ShareToken;
}

function shareTokenAuthorizesSession(token: ShareToken, row: Record<string, unknown>) {
  if (token.resourceType === "session") return token.resourceId === String(row.id || "");
  if (token.resourceType === "collection") return token.resourceId === String(row.collection_id || "");
  if (token.resourceType === "project") return token.resourceId === String(row.project_id || "");
  return token.resourceType === "batch" && token.resourceId === String(row.batch_id || "");
}

// PIN-137: the row a share token authorizes is the row whose id the link
// names. There is no second match on `shot_id` any more: one row standing in
// for another session's object is what let a shot be read, deleted or kept by
// a row that never owned it, and a shot is now reachable only through the
// session that owns it (`shot_id === id`, see the `/shots/` route).
async function findPublicSessionShare(
  env: CloudEnv,
  id: string,
  shareToken: string | undefined,
): Promise<PublicSessionShare | null> {
  if (!shareToken || !env.DB) return null;
  const token = await validateShareToken(env, shareToken);
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT s.*, c.project_id AS project_id FROM sessions s LEFT JOIN collections c ON c.id = s.collection_id AND c.owner_id = s.user_id WHERE s.user_id = ? AND s.id = ?",
  ).bind(token.ownerId, id).first();
  if (!row || !shareTokenAuthorizesSession(token, row)) return null;
  return { row, token };
}

async function findPublicSession(env: CloudEnv, id: string, shareToken?: string) {
  if (!SESSION_ID_PATTERN.test(id)) return null;
  try {
    const access = await findPublicSessionShare(env, id, shareToken);
    return access ? sessionFromRow(access.row) : null;
  } catch {
    return null;
  }
}

async function findPublicCollection(env: CloudEnv, id: string, shareToken?: string): Promise<ProjectTreeCollection | null> {
  if (!shareToken || !env.DB) return null;
  const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(id).first();
  if (!row) return null;
  const token = await validateShareToken(env, shareToken);
  const authorized = token && (
    (token.resourceType === "collection" && token.resourceId === id)
    || (token.resourceType === "project" && token.resourceId === String(row.project_id || ""))
  );
  if (!authorized || token.ownerId !== row.owner_id) return null;
  const sessions = await env.DB.prepare(
    "SELECT * FROM sessions WHERE collection_id = ? AND user_id = ? ORDER BY position ASC",
  ).bind(id, row.owner_id).all();
  return { ...collectionFromRow(row), sessions: (sessions.results || []).map(sessionFromRow) };
}

async function findPublicProject(env: CloudEnv, id: string, shareToken?: string): Promise<ProjectTreeProject | null> {
  // Require share token for anonymous access
  if (!shareToken) return null;
  
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first();
    if (!row) return null;
    
    // Validate share token
    const token = await validateShareToken(env, shareToken);
    if (!token || token.resourceType !== "project" || token.resourceId !== id || token.ownerId !== row.owner_id) {
      return null;
    }
    
    const result = await env.DB.prepare(
      "SELECT * FROM collections WHERE project_id = ? AND owner_id = ? ORDER BY position ASC",
    ).bind(id, row.owner_id).all();
    const collections = sortCollections((result.results || []).map(collectionFromRow));
    return {
      ...projectFromRow(row),
      collections: await Promise.all(collections.map(async (collection) => {
        // The project share already authorizes its children. A collection
        // token is a different credential and cannot validate this link.
        const sessions = await env.DB?.prepare(
          "SELECT * FROM sessions WHERE collection_id = ? AND user_id = ? ORDER BY position ASC",
        ).bind(collection.id, row.owner_id).all();
        return { ...collection, sessions: (sessions?.results || []).map(sessionFromRow) };
      })),
    };
  }
  
  // Memory-only mode: share tokens not supported, deny all anonymous access
  return null;
}

async function findPublicBatch(env: CloudEnv, id: string, shareToken?: string) {
  // Require share token for anonymous access
  if (!shareToken) return null;
  
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM batches WHERE id = ?").bind(id).first();
    if (!row) return null;
    
    // Validate share token
    const token = await validateShareToken(env, shareToken);
    if (!token || token.resourceType !== "batch" || token.resourceId !== id || token.ownerId !== row.user_id) {
      return null;
    }
    
    const ownerId = String(row.user_id || "");
    const sessions = await env.DB.prepare(
      "SELECT * FROM sessions WHERE user_id = ? AND batch_id = ? ORDER BY created_at DESC",
    ).bind(ownerId, id).all();
    return {
      batch: batchFromRow(row),
      ownerId,
      sessions: (sessions.results || []).map(sessionFromRow),
    };
  }
  
  // Memory-only mode: share tokens not supported, deny all anonymous access
  return null;
}

async function listSessions(
  env: CloudEnv,
  principal: Principal,
  query: string,
  requestedLimit: string,
  collectionId = "",
  batchId = "",
  requestedOffset = "",
) {
  const limit = Math.min(Math.max(Number(requestedLimit) || 50, 1), 100);
  const offset = Math.max(Number(requestedOffset) || 0, 0);
  const isCollab = collectionId ? await isCollectionCollaborator(env, principal, collectionId) : false;
  if (env.DB) {
    const clauses: string[] = [];
    const values: unknown[] = [];
    if (isCollab) {
      clauses.push("collection_id = ?");
      values.push(collectionId);
    } else {
      clauses.push("user_id = ?");
      values.push(principal.id);
      if (collectionId) {
        clauses.push("collection_id = ?");
        values.push(collectionId);
      }
    }
    if (batchId) {
      clauses.push("batch_id = ?");
      values.push(batchId);
    }
    if (query) {
      clauses.push("(title LIKE ? OR url LIKE ? OR pins_json LIKE ?)");
      values.push(`%${query}%`, `%${query}%`, `%${query}%`);
    }
    const order = collectionId ? "position ASC" : "created_at DESC";
    const statement = env.DB.prepare(
      `SELECT * FROM sessions WHERE ${clauses.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ).bind(...values, limit, offset);
    const result = await statement.all();
    return decorateCloudSessions(env, (result.results || []).map(sessionFromRow));
  }
  return decorateCloudSessions(
    env,
    Array.from(memorySessions.values())
      .filter((session) => {
        const matchesOwnerOrCollab = isCollab
          ? session.collectionId === collectionId
          : session.userId === principal.id && (!collectionId || session.collectionId === collectionId);
        return matchesOwnerOrCollab
          && (!batchId || cloudSessionBatchId(session) === batchId)
          && sessionMatchesQuery(session, query);
      })
      .sort((left, right) => collectionId
        ? Number(left.position) - Number(right.position)
        : right.createdAt.localeCompare(left.createdAt))
      .slice(offset, offset + limit),
  );
}

export async function listCollectionSessions(env: CloudEnv, principal: Principal, collectionId: string) {
  const isCollab = await isCollectionCollaborator(env, principal, collectionId);
  if (env.DB) {
    const query = isCollab
      ? "SELECT * FROM sessions WHERE collection_id = ? ORDER BY position ASC"
      : "SELECT * FROM sessions WHERE user_id = ? AND collection_id = ? ORDER BY position ASC";
    const statement = isCollab
      ? env.DB.prepare(query).bind(collectionId)
      : env.DB.prepare(query).bind(principal.id, collectionId);
    const result = await statement.all();
    return (result.results || []).map(sessionFromRow);
  }
  return Array.from(memorySessions.values())
    .filter((session) => (isCollab ? session.collectionId === collectionId : session.userId === principal.id && session.collectionId === collectionId))
    .sort((left, right) => Number(left.position) - Number(right.position))
    .map((session) => withCloudBatchId(session));
}

export async function findOwnedCollection(env: CloudEnv, principal: Principal, id: string): Promise<Collection | null> {
  if (!id) return null;
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ? AND owner_id = ?")
      .bind(id, principal.id).first();
    return row ? collectionFromRow(row) : null;
  }
  const collection = memoryCollections.get(id);
  return collection?.ownerId === principal.id ? collection : null;
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function isOwnerPro(env: CloudEnv, ownerId: string): Promise<boolean> {
  if (!ownerId) return false;
  const owner = await findAccountById(env, ownerId);
  return owner ? effectiveAccountPlan(owner) === "pro" : false;
}

async function getRawCollection(env: CloudEnv, collectionId: string): Promise<Collection | null> {
  if (!collectionId) return null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(collectionId).first();
      return row ? collectionFromRow(row) : null;
    } catch {
      return null;
    }
  }
  return memoryCollections.get(collectionId) || null;
}

async function getRawSession(env: CloudEnv, sessionId: string): Promise<Session | null> {
  if (!sessionId) return null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT * FROM sessions WHERE id = ?").bind(sessionId).first();
      return row ? sessionFromRow(row) : null;
    } catch {
      return null;
    }
  }
  return memorySessions.get(sessionId) || null;
}

async function suspendedCollectionResponse(env: CloudEnv, principal: Principal, sessionId: string) {
  if (principal.kind !== "account") return null;
  const session = await getRawSession(env, sessionId);
  if (!session?.collectionId) return null;
  const collab = await findAcceptedCollaborator(env, principal.id, session.collectionId);
  if (!collab || await isOwnerPro(env, collab.ownerId)) return null;
  return json({ code: "collection_suspended", error: "Collection access is suspended" }, 403);
}

async function findAcceptedCollaborator(
  env: CloudEnv,
  userId: string,
  collectionId: string,
): Promise<{ collectionId: string; id: string; ownerId: string; status: string; userId?: string } | null> {
  if (!userId || !collectionId) return null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare(`
        SELECT id, collection_id, owner_id, status, user_id
        FROM collection_collaborators
        WHERE collection_id = ? AND user_id = ? AND status = 'accepted'
        LIMIT 1
      `).bind(collectionId, userId).first();
      if (!row) return null;
      return {
        collectionId: String(row.collection_id),
        id: String(row.id),
        ownerId: String(row.owner_id),
        status: String(row.status),
        userId: typeof row.user_id === "string" ? row.user_id : undefined,
      };
    } catch {
      return null;
    }
  }
  for (const collab of memoryCollectionCollaborators.values()) {
    if (
      collab.collectionId === collectionId
      && collab.status === "accepted"
      && collab.userId === userId
    ) {
      return {
        collectionId: collab.collectionId,
        id: collab.id,
        ownerId: collab.ownerId,
        status: collab.status,
        userId: collab.userId || undefined,
      };
    }
  }
  return null;
}

export async function isCollectionCollaborator(
  env: CloudEnv,
  principal: Principal,
  collectionId: string,
): Promise<boolean> {
  if (!collectionId || principal.kind !== "account") return false;
  let ownerId: string | null = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare(`
        SELECT owner_id FROM collection_collaborators
        WHERE collection_id = ?
          AND user_id = ?
          AND status = 'accepted'
        LIMIT 1
      `).bind(collectionId, principal.id).first();
      if (!row) return false;
      ownerId = typeof row.owner_id === "string" ? row.owner_id : null;
    } catch {
      return false;
    }
  } else {
    for (const collab of memoryCollectionCollaborators.values()) {
      if (
        collab.collectionId === collectionId
        && collab.status === "accepted"
        && collab.userId === principal.id
      ) {
        ownerId = collab.ownerId;
        break;
      }
    }
  }
  if (!ownerId) return false;
  return await isOwnerPro(env, ownerId);
}

export async function findAccessibleCollection(
  env: CloudEnv,
  principal: Principal,
  collectionId: string,
): Promise<Collection | null> {
  if (!collectionId) return null;
  const owned = await findOwnedCollection(env, principal, collectionId);
  if (owned) return owned;
  const isCollab = await isCollectionCollaborator(env, principal, collectionId);
  if (!isCollab) return null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(collectionId).first();
      return row ? collectionFromRow(row) : null;
    } catch {
      return null;
    }
  }
  return memoryCollections.get(collectionId) || null;
}

export async function findAccessibleSession(
  env: CloudEnv,
  principal: Principal,
  sessionId: string,
): Promise<Session | null> {
  if (!sessionId) return null;
  const owned = await findOwnedSession(env, principal, sessionId);
  if (owned) return owned;
  let session: Session | null = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT * FROM sessions WHERE id = ?").bind(sessionId).first();
      session = row ? sessionFromRow(row) : null;
    } catch {
      return null;
    }
  } else {
    session = memorySessions.get(sessionId) || null;
  }
  if (session && session.collectionId) {
    const isCollab = await isCollectionCollaborator(env, principal, session.collectionId);
    if (isCollab) return session;
  }
  return null;
}

async function listCollectionCollaborators(
  env: CloudEnv,
  collectionId: string,
): Promise<Array<{ createdAt?: string; email: string; id: string; role?: string; status: "accepted" | "pending"; userId?: string }>> {
  if (env.DB) {
    const result = await env.DB.prepare(`
      SELECT id, email, status, created_at, user_id
      FROM collection_collaborators
      WHERE collection_id = ? AND status IN ('pending', 'accepted')
      ORDER BY created_at ASC
    `).bind(collectionId).all();
    return (result.results || []).map((row) => ({
      createdAt: typeof row.created_at === "string" ? row.created_at : undefined,
      email: String(row.email || ""),
      id: String(row.id || ""),
      role: "reviewer",
      status: row.status === "accepted" ? "accepted" : "pending",
      userId: typeof row.user_id === "string" ? row.user_id : undefined,
    }));
  }
  return Array.from(memoryCollectionCollaborators.values())
    .filter((collab) => collab.collectionId === collectionId && (collab.status === "pending" || collab.status === "accepted"))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((collab) => ({
      createdAt: collab.createdAt,
      email: collab.email,
      id: collab.id,
      role: "reviewer",
      status: collab.status as "accepted" | "pending",
      userId: collab.userId || undefined,
    }));
}

type CollectionInvitationAdmission =
  | { admitted: true; windowStartedAt: string }
  | { admitted: false; retryAfter: number };

async function consumeCollectionInvitationRateLimit(env: CloudEnv, accountId: string): Promise<CollectionInvitationAdmission> {
  if (!env.DB) {
    const now = currentDate().getTime();
    const window = memoryCollectionInviteLimits.get(accountId);
    if (!window || window.startedAt <= now - 3_600_000 || window.startedAt > now + 3_600_000) {
      memoryCollectionInviteLimits.set(accountId, { attempts: 1, startedAt: now });
      return { admitted: true, windowStartedAt: new Date(now).toISOString() };
    }
    if (window.attempts >= 20) {
      return { admitted: false, retryAfter: Math.min(3600, Math.max(1, Math.ceil((window.startedAt + 3_600_000 - now) / 1000))) };
    }
    window.attempts++;
    return { admitted: true, windowStartedAt: new Date(window.startedAt).toISOString() };
  }
  const now = currentDate();
  const row = await env.DB.prepare(`
    INSERT INTO auth_rate_limits (action, scope_hash, window_started_at, attempts)
    VALUES ('collection_invite', ?1, ?2, 1)
    ON CONFLICT(action, scope_hash) DO UPDATE SET
      attempts = CASE WHEN window_started_at <= ?3 OR window_started_at > ?4 THEN 1 ELSE attempts + 1 END,
      window_started_at = CASE WHEN window_started_at <= ?3 OR window_started_at > ?4 THEN excluded.window_started_at ELSE window_started_at END
    WHERE window_started_at <= ?3 OR window_started_at > ?4 OR attempts < 20
    RETURNING window_started_at
  `).bind(accountId, now.toISOString(), new Date(now.getTime() - 3_600_000).toISOString(), new Date(now.getTime() + 3_600_000).toISOString()).first();
  if (row && typeof row.window_started_at === "string") return { admitted: true, windowStartedAt: row.window_started_at };
  const window = await env.DB.prepare(
    "SELECT window_started_at FROM auth_rate_limits WHERE action = 'collection_invite' AND scope_hash = ?",
  ).bind(accountId).first();
  const start = typeof window?.window_started_at === "string" ? Date.parse(window.window_started_at) : now.getTime();
  return { admitted: false, retryAfter: Math.min(3600, Math.max(1, Math.ceil((start + 3_600_000 - now.getTime()) / 1000) || 3600)) };
}

// An invitation that loses the race on the unique index sent nothing, so its
// admission is returned to the same window (a newer window is left alone).
async function refundCollectionInvitationRateLimit(env: CloudEnv, accountId: string, windowStartedAt: string) {
  if (!env.DB) {
    const window = memoryCollectionInviteLimits.get(accountId);
    if (window && new Date(window.startedAt).toISOString() === windowStartedAt && window.attempts > 0) window.attempts--;
    return;
  }
  await env.DB.prepare(`
    UPDATE auth_rate_limits SET attempts = attempts - 1
    WHERE action = 'collection_invite' AND scope_hash = ? AND window_started_at = ? AND attempts > 0
  `).bind(accountId, windowStartedAt).run();
}

async function inviteCollectionCollaborator(
  env: CloudEnv,
  principal: Principal,
  collectionId: string,
  rawEmail: string,
  invitedByKeyId: string | null,
): Promise<CloudMcpInvitationResult> {
  const collection = await findOwnedCollection(env, principal, collectionId);
  if (!collection) return { ok: false, reason: "not_found" };
  if (principal.kind !== "account" || principal.plan !== "pro") return { ok: false, reason: "subscription" };
  if (!isEmail(rawEmail.trim())) return { ok: false, reason: "invalid_email" };
  const email = normalizeEmail(rawEmail.trim());
  if (principal.email && email === normalizeEmail(principal.email)) return { ok: false, reason: "self" };
  const existing = env.DB
    ? await env.DB.prepare(`
      SELECT id FROM collection_collaborators
      WHERE collection_id = ? AND email = ? AND status IN ('pending', 'accepted')
    `).bind(collectionId, email).first()
    : Array.from(memoryCollectionCollaborators.values()).find(
      (item) => item.collectionId === collectionId && normalizeEmail(item.email) === email && (item.status === "pending" || item.status === "accepted"),
    );
  if (existing) return { ok: false, reason: "duplicate" };
  const admission = await consumeCollectionInvitationRateLimit(env, principal.id);
  if (!admission.admitted) return { ok: false, reason: "rate_limited", retryAfter: admission.retryAfter };
  try {
    const collaborator = await createCollectionInvitation(env, collection, principal, email, invitedByKeyId);
    return { ok: true, collaborator };
  } catch (error) {
    // The partial unique index also arbitrates simultaneous invitations.
    if (error instanceof Error && /UNIQUE constraint failed: collection_collaborators\.collection_id, collection_collaborators\.email/i.test(error.message)) {
      await refundCollectionInvitationRateLimit(env, principal.id, admission.windowStartedAt);
      return { ok: false, reason: "duplicate" };
    }
    throw error;
  }
}

async function createCollectionInvitation(
  env: CloudEnv,
  collection: Collection,
  ownerPrincipal: Principal,
  email: string,
  invitedByKeyId: string | null,
): Promise<{ createdAt: string; email: string; id: string; role: string; status: "pending" }> {
  const normalizedEmail = normalizeEmail(email);
  const id = "collab_" + generateNanoId(24);
  const now = currentDate().toISOString();

  if (env.DB) {
    await env.DB.prepare(`
      INSERT INTO collection_collaborators (id, collection_id, owner_id, email, status, created_at, updated_at, invited_by_key_id)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
    `).bind(id, collection.id, ownerPrincipal.id, normalizedEmail, now, now, invitedByKeyId).run();
  } else {
    memoryCollectionCollaborators.set(id, {
      collectionId: collection.id,
      createdAt: now,
      email: normalizedEmail,
      id,
      ownerId: ownerPrincipal.id,
      status: "pending",
      updatedAt: now,
    });
  }

  if (env.EMAIL) {
    try {
      await env.EMAIL.send({
        from: { email: "noreply@pinar.dev", name: "Pinar" },
        html: `<p>You have been invited to collaborate on collection <strong>${escapeHtml(collection.name)}</strong>.</p>`,
        subject: `Invitation to collaborate on ${collection.name}`,
        text: `You have been invited to collaborate on collection ${collection.name}.`,
        to: normalizedEmail,
      });
    } catch {
      console.error(JSON.stringify({
        collectionId: collection.id,
        collaboratorId: id,
        keyId: invitedByKeyId,
        message: "collection_invitation_email_failed",
      }));
    }
  }

  return {
    createdAt: now,
    email: normalizedEmail,
    id,
    role: "reviewer",
    status: "pending",
  };
}

async function revokeCollectionCollaborator(
  env: CloudEnv,
  collectionId: string,
  membershipId: string,
  ownerId: string,
  revokedByKeyId: string | null,
): Promise<boolean> {
  const now = currentDate().toISOString();
  if (env.DB) {
    const result = await env.DB.prepare(`
      UPDATE collection_collaborators
      SET status = 'revoked', revoked_at = ?, updated_at = ?, revoked_by_key_id = ?
      WHERE id = ? AND collection_id = ? AND owner_id = ? AND status IN ('pending', 'accepted')
    `).bind(now, now, revokedByKeyId, membershipId, collectionId, ownerId).run();
    return (result.meta?.changes ?? 0) > 0;
  }
  const collab = memoryCollectionCollaborators.get(membershipId);
  if (!collab || collab.collectionId !== collectionId || collab.ownerId !== ownerId || (collab.status !== "pending" && collab.status !== "accepted")) {
    return false;
  }
  collab.status = "revoked";
  collab.revokedAt = now;
  collab.updatedAt = now;
  return true;
}

async function listPendingInvitationsForEmail(
  env: CloudEnv,
  email: string,
): Promise<CollectionInvitationView[]> {
  const normalized = normalizeEmail(email);
  if (env.DB) {
    const result = await env.DB.prepare(`
      SELECT
        cc.id,
        cc.collection_id AS collectionId,
        c.name AS collectionName,
        u.email AS ownerEmail,
        cc.created_at AS createdAt
      FROM collection_collaborators cc
      JOIN collections c ON c.id = cc.collection_id
      JOIN users u ON u.id = cc.owner_id
      WHERE cc.email = ? AND cc.status = 'pending'
      ORDER BY cc.created_at DESC
    `).bind(normalized).all();
    return (result.results || []).map((row) => ({
      collectionId: String(row.collectionId || ""),
      collectionName: String(row.collectionName || "Coleção"),
      createdAt: String(row.createdAt || ""),
      id: String(row.id || ""),
      ownerEmail: String(row.ownerEmail || ""),
    }));
  }
  const invitations: CollectionInvitationView[] = [];
  for (const item of memoryCollectionCollaborators.values()) {
    if (normalizeEmail(item.email) === normalized && item.status === "pending") {
      const collection = memoryCollections.get(item.collectionId);
      const owner = memoryAccounts.get(item.ownerId);
      invitations.push({
        collectionId: item.collectionId,
        collectionName: collection?.name || "Coleção",
        createdAt: item.createdAt,
        id: item.id,
        ownerEmail: owner?.email || "",
      });
    }
  }
  return invitations.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function acceptCollectionInvitation(
  env: CloudEnv,
  invitationId: string,
  principal: Principal,
): Promise<{ collection: Collection | null; collectionId: string } | null> {
  const now = currentDate().toISOString();
  if (env.DB) {
    const existing = await env.DB.prepare(`
      SELECT * FROM collection_collaborators WHERE id = ?
    `).bind(invitationId).first();
    if (!existing || existing.status !== "pending") return null;
    const invEmail = normalizeEmail(String(existing.email || ""));
    const userEmail = normalizeEmail(principal.email || "");
    if (invEmail !== userEmail) {
      const err = new Error("forbidden_email_mismatch");
      (err as unknown as { code: string }).code = "forbidden_email_mismatch";
      throw err;
    }
    const updateResult = await env.DB.prepare(`
      UPDATE collection_collaborators
      SET status = 'accepted', user_id = ?, accepted_at = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'
    `).bind(principal.id, now, now, invitationId).run();
    if ((updateResult.meta?.changes ?? 0) === 0) {
      return null;
    }
    const colRow = await env.DB.prepare("SELECT * FROM collections WHERE id = ?")
      .bind(existing.collection_id).first();
    return {
      collection: colRow ? collectionFromRow(colRow) : null,
      collectionId: String(existing.collection_id),
    };
  }
  const item = memoryCollectionCollaborators.get(invitationId);
  if (!item || item.status !== "pending") return null;
  const invEmail = normalizeEmail(item.email);
  const userEmail = normalizeEmail(principal.email || "");
  if (invEmail !== userEmail) {
    const err = new Error("forbidden_email_mismatch");
    (err as unknown as { code: string }).code = "forbidden_email_mismatch";
    throw err;
  }
  if (item.status !== "pending") return null;
  item.status = "accepted";
  item.userId = principal.id;
  item.acceptedAt = now;
  item.updatedAt = now;
  const col = memoryCollections.get(item.collectionId) || null;
  return {
    collection: col,
    collectionId: item.collectionId,
  };
}

async function listSharedCollectionsForUser(
  env: CloudEnv,
  principal: Principal,
): Promise<SharedCollectionView[]> {
  if (principal.kind !== "account") return [];
  if (env.DB) {
    const result = await env.DB.prepare(`
      SELECT
        c.id,
        c.name,
        c.owner_id AS ownerId,
        c.created_at AS createdAt,
        c.updated_at AS updatedAt,
        u.email AS ownerEmail,
        COUNT(s.id) AS sessionCount
      FROM collection_collaborators cc
      JOIN collections c ON c.id = cc.collection_id
      JOIN users u ON u.id = cc.owner_id
      LEFT JOIN sessions s ON s.collection_id = c.id
      WHERE cc.user_id = ? AND cc.status = 'accepted'
      GROUP BY c.id
      ORDER BY c.updated_at DESC
    `).bind(principal.id).all();
    const rows = result.results || [];
    const shared: SharedCollectionView[] = [];
    for (const row of rows) {
      const ownerId = String(row.ownerId || "");
      const pro = await isOwnerPro(env, ownerId);
      shared.push({
        createdAt: typeof row.createdAt === "string" ? row.createdAt : undefined,
        id: String(row.id || ""),
        isSuspended: !pro,
        name: String(row.name || "Coleção compartilhada"),
        ownerEmail: typeof row.ownerEmail === "string" ? row.ownerEmail : undefined,
        role: "reviewer",
        sessionCount: Number(row.sessionCount || 0),
        status: pro ? "active" : "suspended",
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : undefined,
      });
    }
    return shared;
  }
  const collections: SharedCollectionView[] = [];
  const seenIds = new Set<string>();
  for (const item of memoryCollectionCollaborators.values()) {
    if (
      item.status === "accepted"
      && item.userId === principal.id
      && !seenIds.has(item.collectionId)
    ) {
      seenIds.add(item.collectionId);
      const collection = memoryCollections.get(item.collectionId);
      if (!collection) continue;
      const owner = memoryAccounts.get(collection.ownerId);
      const pro = await isOwnerPro(env, collection.ownerId);
      const sessionCount = Array.from(memorySessions.values()).filter(
        (session) => session.collectionId === collection.id,
      ).length;
      collections.push({
        createdAt: collection.createdAt,
        id: collection.id,
        isSuspended: !pro,
        name: collection.name,
        ownerEmail: owner?.email,
        role: "reviewer",
        sessionCount,
        status: pro ? "active" : "suspended",
        updatedAt: collection.updatedAt,
      });
    }
  }
  return collections.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export interface AgentKeySharedSession {
  id: string;
  title: string;
}

export interface AgentKeySharedCollection {
  id: string;
  name: string;
  ownerEmail?: string;
  sessions: AgentKeySharedSession[];
}

async function listAgentKeySharedResources(
  env: CloudEnv,
  principal: Principal,
): Promise<AgentKeySharedCollection[]> {
  if (principal.kind !== "account") return [];
  const shared = (await listSharedCollectionsForUser(env, principal))
    .filter((collection) => collection.status === "active" && !collection.isSuspended);
  if (shared.length === 0) return [];
  const activeIds = new Set(shared.map((collection) => collection.id));
  // Single lightweight metadata query across all active shared collections:
  // no pins_json, no per-collection query, no silent LIMIT truncation.
  let rows: Array<{ collectionId: string; id: string; title: string }> = [];
  if (env.DB) {
    const ids = shared.map((collection) => collection.id);
    const placeholders = ids.map(() => "?").join(", ");
    try {
      const result = await env.DB.prepare(
        `SELECT id, collection_id AS collectionId, title FROM sessions `
        + `WHERE collection_id IN (${placeholders}) ORDER BY position ASC, rowid ASC`,
      ).bind(...ids).all();
      rows = (result.results || []).flatMap((row) => {
        const id = String(row.id || "");
        const collectionId = String(row.collectionId || "");
        if (!id || !activeIds.has(collectionId)) return [];
        return [{ collectionId, id, title: String(row.title || "") }];
      });
    } catch {
      rows = [];
    }
  } else {
    rows = Array.from(memorySessions.values())
      .filter((session): session is typeof session & { collectionId: string } => typeof session.collectionId === "string" && activeIds.has(session.collectionId))
      .sort((left, right) => Number(left.position) - Number(right.position))
      .map((session) => ({
        collectionId: session.collectionId,
        id: session.id,
        title: session.page?.title || "",
      }));
  }
  const sessionsByCollection = new Map<string, AgentKeySharedSession[]>();
  for (const row of rows) {
    const list = sessionsByCollection.get(row.collectionId) || [];
    list.push({ id: row.id, title: row.title });
    sessionsByCollection.set(row.collectionId, list);
  }
  return shared.map((collection) => ({
    id: collection.id,
    name: collection.name,
    ownerEmail: collection.ownerEmail,
    sessions: sessionsByCollection.get(collection.id) || [],
  }));
}

async function readAgentKeySharedResources(request: Request, env: CloudEnv) {
  // Consistent with agent-key management: web session only, pak_ never accesses.
  if (explicitAgentKeyToken(request) !== null) return json({ error: "Unauthorized" }, 401);
  const account = await managementAccount(request, env);
  if (!account) return json({ error: "Unauthorized" }, 401);
  if (effectiveAccountPlan(account) !== "pro") return json({ error: "Pro plan required" }, 403);
  return json(
    { ok: true, shared: await listAgentKeySharedResources(env, principalForAccount(account)) },
    200,
    { "Cache-Control": "no-store" },
  );
}

const BATCH_SELECT = `
  SELECT
    b.id,
    b.label,
    b.started_at,
    b.finished_at,
    COUNT(s.id) AS session_count
  FROM batches b
  LEFT JOIN sessions s ON s.batch_id = b.id AND s.user_id = b.user_id
`;

function memoryBatchRecord(batch: MemoryBatch): BatchRecord {
  return {
    finishedAt: batch.finishedAt,
    id: batch.id,
    label: batch.label,
    sessionCount: Array.from(memorySessions.values()).filter(
      (session) => session.userId === batch.userId && cloudSessionBatchId(session) === batch.id,
    ).length,
    startedAt: batch.startedAt,
  };
}

async function listBatches(env: CloudEnv, principal: Principal): Promise<BatchRecord[]> {
  if (env.DB) {
    const result = await env.DB.prepare(`
      ${BATCH_SELECT}
      WHERE b.user_id = ?
      GROUP BY b.id
      ORDER BY b.started_at DESC
    `).bind(principal.id).all();
    return (result.results || []).map(batchFromRow);
  }
  return Array.from(memoryBatches.values())
    .filter((batch) => batch.userId === principal.id)
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .map(memoryBatchRecord);
}

async function getBatch(env: CloudEnv, principal: Principal, id: string): Promise<BatchRecord | null> {
  if (env.DB) {
    const row = await env.DB.prepare(`
      ${BATCH_SELECT}
      WHERE b.id = ? AND b.user_id = ?
      GROUP BY b.id
    `).bind(id, principal.id).first();
    return row ? batchFromRow(row) : null;
  }
  const batch = memoryBatches.get(id);
  if (!batch || batch.userId !== principal.id) return null;
  return memoryBatchRecord(batch);
}

async function upsertBatch(env: CloudEnv, principal: Principal, input: CaptureBatchInput) {
  if (env.DB) {
    await env.DB.prepare(`
      INSERT INTO batches (id, user_id, label, started_at, finished_at)
      VALUES (?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO NOTHING
    `).bind(input.id, principal.id, input.label, input.startedAt).run();
    const row = await env.DB.prepare(
      "SELECT id FROM batches WHERE id = ? AND user_id = ?",
    ).bind(input.id, principal.id).first();
    return Boolean(row);
  }
  const existing = memoryBatches.get(input.id);
  if (!existing) {
    memoryBatches.set(input.id, {
      finishedAt: null,
      id: input.id,
      label: input.label,
      startedAt: input.startedAt,
      userId: principal.id,
    });
    return true;
  }
  return existing.userId === principal.id;
}

async function resolveCaptureBatchId(
  env: CloudEnv,
  principal: Principal,
  body: Record<string, unknown>,
): Promise<string | null | Response> {
  const parsed = parseCaptureBatch(body);
  if (!parsed.ok) return json({ error: "invalid batch" }, 400);
  if (!parsed.batch) return null;
  if (!(await upsertBatch(env, principal, parsed.batch))) return json({ error: "invalid batch" }, 409);
  return parsed.batch.id;
}

async function finishBatch(
  env: CloudEnv,
  principal: Principal,
  id: string,
  finishedAt: string,
): Promise<BatchRecord | null> {
  if (env.DB) {
    const existing = await env.DB.prepare(
      "SELECT id FROM batches WHERE id = ? AND user_id = ?",
    ).bind(id, principal.id).first();
    if (!existing) return null;
    await env.DB.prepare(
      "UPDATE batches SET finished_at = ? WHERE id = ? AND user_id = ?",
    ).bind(finishedAt, id, principal.id).run();
    return getBatch(env, principal, id);
  }
  const batch = memoryBatches.get(id);
  if (!batch || batch.userId !== principal.id) return null;
  batch.finishedAt = finishedAt;
  return memoryBatchRecord(batch);
}

async function deleteBatch(env: CloudEnv, principal: Principal, id: string) {
  if (env.DB) {
    const existing = await env.DB.prepare(
      "SELECT id FROM batches WHERE id = ? AND user_id = ?",
    ).bind(id, principal.id).first();
    if (!existing) return false;
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE sessions SET batch_id = NULL WHERE batch_id = ? AND user_id = ?",
      ).bind(id, principal.id),
      env.DB.prepare("DELETE FROM batches WHERE id = ? AND user_id = ?").bind(id, principal.id),
    ]);
    return true;
  }
  const batch = memoryBatches.get(id);
  if (!batch || batch.userId !== principal.id) return false;
  for (const session of memorySessions.values()) {
    if (session.userId === principal.id && cloudSessionBatchId(session) === id) {
      (session as CloudSession).batchId = null;
    }
  }
  memoryBatches.delete(id);
  return true;
}

async function createBatch(env: CloudEnv, principal: Principal, label: string, presetId?: string): Promise<BatchRecord | null> {
  const id = presetId ?? generateNanoId();
  const startedAt = currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(
      "INSERT INTO batches (id, user_id, label, started_at, finished_at) VALUES (?, ?, ?, ?, NULL)",
    ).bind(id, principal.id, label, startedAt).run();
  } else {
    memoryBatches.set(id, { finishedAt: null, id, label, startedAt, userId: principal.id });
  }
  return getBatch(env, principal, id);
}

async function renameBatch(env: CloudEnv, principal: Principal, id: string, label: string): Promise<BatchRecord | null> {
  if (env.DB) {
    const existing = await env.DB.prepare(
      "SELECT id FROM batches WHERE id = ? AND user_id = ?",
    ).bind(id, principal.id).first();
    if (!existing) return null;
    await env.DB.prepare(
      "UPDATE batches SET label = ? WHERE id = ? AND user_id = ?",
    ).bind(label, id, principal.id).run();
    return getBatch(env, principal, id);
  }
  const batch = memoryBatches.get(id);
  if (!batch || batch.userId !== principal.id) return null;
  batch.label = label;
  return memoryBatchRecord(batch);
}

// MCP session creation is metadata-only: a server-generated id, zero image
// bytes, no shotId/shotUrl and includeScreenshot false, so the stored capture
// honestly reports screenshot_missing. Trial, quota and batch/collection
// ownership are validated before anything is written.
export async function createMcpSession(
  env: CloudEnv,
  principal: Principal,
  input: {
    collectionId: string;
    description: string | null;
    redacted: RedactedCategory[];
    title: string;
    url: string;
  },
  batchId: string | null,
  // The id a confirmed assistant proposal named before the write (#161).
  presetId?: string,
  // Told the collection the session lands in before the write (#161).
  onDecided?: (values: AssistantDecidedValues) => void,
) {
  const trialDenied = await cloudTrialWriteResponse(env, principal);
  if (trialDenied) throw new McpToolError("Cloud subscription required");
  const storage = await storageForPrincipal(env, principal);
  if (!canStoreBytes(storage, 0, 0)) throw new McpToolError("Storage quota exceeded");
  if (batchId && !(await getBatch(env, principal, batchId))) throw new McpToolError("Batch not found");
  let destination: CaptureDestination;
  if (input.collectionId) {
    // An explicitly requested destination must exist and be owned; unknown
    // or foreign collections reject before any write instead of the REST
    // helper's default fallback.
    if (env.DB) {
      const collection = await env.DB.prepare(
        "SELECT id, project_id FROM collections WHERE id = ? AND owner_id = ?",
      ).bind(input.collectionId, principal.id).first();
      if (!collection) throw new McpToolError("Collection not found");
      destination = { collectionId: String(collection.id), projectId: String(collection.project_id) };
    } else {
      const collection = memoryCollections.get(input.collectionId);
      if (!collection || collection.ownerId !== principal.id) throw new McpToolError("Collection not found");
      destination = { collectionId: collection.id, projectId: collection.projectId };
    }
  } else {
    destination = await resolveDestination(env, principal, "");
  }
  onDecided?.({ collectionId: destination.collectionId });
  const id = presetId ?? generateNanoId();
  if (!(await assertSessionOwner(env, id, principal))) throw new McpToolError("Session id is unavailable");
  const createdAt = currentDate().toISOString();
  let capture;
  try {
    capture = parseVisualCapture({
      captureId: id,
      createdAt,
      page: {
        ...(input.description ? { description: input.description } : {}),
        title: input.title,
        url: input.url,
      },
      pins: [],
      privacy: { redacted: input.redacted, unevaluated: true },
      screenshot: { missing: true },
    }, id);
  } catch {
    throw new McpToolError("page is invalid");
  }
  const session = sessionFromCapture(capture, {
    byteSize: 0,
    collectionId: destination.collectionId,
    id,
    includeScreenshot: false,
    isPermanent: principal.isPermanent || storage.activeAddOnBytes > 0,
    plan: principal.plan,
    position: await nextSessionPosition(env, principal, destination.collectionId),
    shotUrl: null,
    userId: principal.id,
  });
  await persistSession(env, session, batchId);
  return decorateCloudSession(env, session);
}

// MCP session updates are limited to the page title/url/description and the
// reproduction (shared validation). The session is loaded and patched, so
// owner, plan, bytes, permanence, createdAt, batch and position survive.
export async function updateMcpSession(
  env: CloudEnv,
  principal: Principal,
  id: string,
  changes: {
    description: string | null;
    redacted: RedactedCategory[] | null;
    reproduction: unknown;
    title: string | null;
    url: string | null;
  },
): Promise<CloudSession | null> {
  const session = await findOwnedSession(env, principal, id);
  if (!session) return null;
  const trialDenied = await cloudTrialWriteResponse(env, principal);
  if (trialDenied) throw new McpToolError("Cloud subscription required");
  const storage = await storageForPrincipal(env, principal);
  if (!canStoreBytes(storage, 0, Number(session.byteSize || 0))) throw new McpToolError("Storage quota exceeded");
  let next: Session = { ...session, page: { ...session.page } };
  if (changes.title !== null) next.page.title = changes.title;
  if (changes.description !== null) {
    if (changes.description) next.page.description = changes.description;
    else delete next.page.description;
  }
  if (changes.url !== null) {
    next.page.url = changes.url;
    // The new URL's categories join the report already stored for the
    // screenshot/pins (which did not change); the new URL itself is only
    // sanitized, never inspected, so unevaluated stays true.
    next.privacy = { redacted: mergeCategories([...(session.privacy?.redacted || []), ...(changes.redacted || []), "unevaluated"]), unevaluated: true };
  }
  if (changes.reproduction !== undefined) {
    const withReproduction = applySessionPatch(next, { reproduction: changes.reproduction });
    if (!withReproduction) throw new McpToolError("reproduction is invalid");
    next = withReproduction;
  }
  // Deleted since the read: the same answer as a session never found.
  if (!(await persistSession(env, next, session.batchId ?? null, { keepPlacement: true }))) return null;
  const stored = await findOwnedSession(env, principal, id);
  return decorateCloudSession(env, stored || next);
}

// Agent-created pins are notes: a server-generated UUID id, the next
// noncolliding number (remaining numbers are never renumbered), the palette
// color at that number unless it would collide, and an explicitly unresolved
// location (no measured geometry, no 0,0 marker claim, no screenshot).
async function createMcpPin(
  env: CloudEnv,
  principal: Principal,
  sessionId: string,
  input: {
    comment: string;
    cssSelector: string | null;
    domPath: string | null;
    innerText: string | null;
  },
  // The id a confirmed assistant proposal named before the write (#161).
  presetId?: string,
  // Told the number the pin gets before the write (#161).
  onDecided?: (values: AssistantDecidedValues) => void,
): Promise<Pin> {
  const session = await findOwnedSession(env, principal, sessionId);
  if (!session) throw new McpToolError("Session not found");
  const trialDenied = await cloudTrialWriteResponse(env, principal);
  if (trialDenied) throw new McpToolError("Cloud subscription required");
  const storage = await storageForPrincipal(env, principal);
  if (!canStoreBytes(storage, 0, Number(session.byteSize || 0))) throw new McpToolError("Storage quota exceeded");
  const number = Math.max(0, ...session.pins.map((pin) => (Number.isFinite(pin.number) ? pin.number : 0))) + 1;
  onDecided?.({ pinNumber: number });
  const paletteColor = getPinColor(number);
  const colorCollides = session.pins.some((pin) => pin.color && pin.color === paletteColor);
  const pinId = presetId ?? crypto.randomUUID();
  const pin = normalizePin({
    comment: input.comment,
    id: pinId,
    kind: "element",
    location: { confidence: "unresolved", score: 0, strategy: "none" },
    locator: {
      ...(input.cssSelector ? { cssSelector: input.cssSelector } : {}),
      ...(input.domPath ? { domPath: input.domPath } : {}),
      ...(input.innerText ? { innerText: input.innerText } : {}),
    },
    number,
    ...(colorCollides ? {} : { color: paletteColor }),
  }, session.id, session.pins.length);
  const next: Session = { ...session, pins: [...session.pins, pin] };
  if (!(await persistSession(env, next, session.batchId ?? null, { keepPlacement: true }))) {
    throw new McpToolError("Session not found");
  }
  const stored = await findOwnedSession(env, principal, sessionId);
  const created = stored?.pins.find((item) => (item.pinId || item.id) === pinId);
  if (!created) throw new McpToolError("Pin not found");
  return created;
}

// Delete the pin (in the session row) plus its current reviews, events and
// comments in one D1 batch; the execution audit rows are preserved and no
// read path resurrects the removed pin. Other pins keep their numbers/ids.
async function deleteMcpPin(env: CloudEnv, principal: Principal, sessionId: string, pinId: string): Promise<boolean> {
  const session = await findOwnedSession(env, principal, sessionId);
  if (!session) throw new McpToolError("Session not found");
  const index = session.pins.findIndex((pin) => (pin.pinId || pin.id) === pinId);
  if (index < 0) return false;
  const next: Session = { ...session, pins: session.pins.filter((_, item) => item !== index) };
  if (env.DB) {
    const capture = captureFromSession(next);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM pin_review_events WHERE capture_id = ? AND pin_id = ?").bind(session.id, pinId),
      env.DB.prepare("DELETE FROM pin_reviews WHERE capture_id = ? AND pin_id = ?").bind(session.id, pinId),
      env.DB.prepare("DELETE FROM pin_comments WHERE capture_id = ? AND pin_id = ?").bind(session.id, pinId),
      // Only the pin columns: a move or a deletion that lands meanwhile keeps
      // its collection, position and claim, and a deleted session stays gone.
      env.DB.prepare("UPDATE sessions SET pin_count = ?, pins_json = ? WHERE id = ? AND user_id = ?").bind(
        capture.pins.length,
        encodeVisualCaptureJson(capture),
        session.id,
        principal.id,
      ),
    ]);
  } else {
    // Only the pins, as in D1: the current row keeps its collection and position.
    const current = memorySessions.get(session.id);
    if (current) memorySessions.set(session.id, { ...current, pins: next.pins });
    memoryPinReviews.delete(pinReviewKey(session.id, pinId));
    for (let item = memoryPinReviewEvents.length - 1; item >= 0; item -= 1) {
      const event = memoryPinReviewEvents[item];
      if (event?.captureId === session.id && event.pinId === pinId) memoryPinReviewEvents.splice(item, 1);
    }
    for (let item = memoryPinComments.length - 1; item >= 0; item -= 1) {
      if (memoryPinComments[item]?.captureId === session.id && memoryPinComments[item]?.pinId === pinId) {
        memoryPinComments.splice(item, 1);
      }
    }
  }
  // The pin and its conversation left the session: its index is stale.
  await markCloudPinIndexSessionStale(env, session.id);
  return true;
}

async function principalFromOwner(env: CloudEnv, ownerType: Principal["kind"], ownerId: string) {
  if (ownerType === "account") {
    const account = await findAccountById(env, ownerId);
    return account ? principalForAccount(account) : null;
  }
  if (env.DB) {
    const installation = await env.DB.prepare(
      "SELECT id FROM installations WHERE id = ? AND status = 'active'",
    ).bind(ownerId).first();
    if (!installation || (requiresLegalAcceptance(env) && !await hasCurrentRemoteFreeLegalAcceptance(env, ownerId))) return null;
    return installationPrincipal(String(installation.id));
  }
  return memoryInstallations.get(ownerId)?.status === "active"
    && (!requiresLegalAcceptance(env) || await hasCurrentRemoteFreeLegalAcceptance(env, ownerId))
    ? installationPrincipal(ownerId)
    : null;
}

async function webSessionPrincipal(request: Request, env: CloudEnv, now: string) {
  const webToken = cookieValue(request, WEB_SESSION_COOKIE);
  if (!WEB_SESSION_PATTERN.test(webToken)) return null;
  const tokenHash = await hashCredential(webToken);
  if (env.DB) {
    try {
      const session = await env.DB.prepare(`
        SELECT owner_id, owner_type FROM web_sessions
        WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?
      `).bind(tokenHash, now).first();
      if (session && (session.owner_type === "account" || session.owner_type === "installation")) {
        return principalFromOwner(env, session.owner_type, String(session.owner_id));
      }
    } catch {
      return null;
    }
    return null;
  }
  const session = memoryWebSessions.get(tokenHash);
  if (!session || session.revokedAt || session.expiresAt <= now) return null;
  return principalFromOwner(env, session.ownerType, session.ownerId);
}

async function bearerPrincipal(request: Request, env: CloudEnv, now: string) {
  const token = bearerToken(request);
  if (DEVICE_TOKEN_PATTERN.test(token)) {
    const tokenHash = await hashCredential(token);
    if (env.DB) {
      try {
        const session = await env.DB.prepare(`
          SELECT user_id FROM device_sessions
          WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?
        `).bind(tokenHash, now).first();
        if (!session) return null;
        await env.DB.prepare("UPDATE device_sessions SET last_seen_at = ? WHERE token_hash = ?")
          .bind(now, tokenHash).run();
        return principalFromOwner(env, "account", String(session.user_id));
      } catch {
        return null;
      }
    }
    const session = memoryDeviceSessions.get(tokenHash);
    if (!session || session.revokedAt || session.expiresAt <= now) return null;
    return principalFromOwner(env, "account", session.userId);
  }

  const installationId = request.headers.get("x-pinar-installation-id") || "";
  if (!INSTALLATION_ID_PATTERN.test(installationId) || !INSTALLATION_TOKEN_PATTERN.test(token)) return null;
  const tokenHash = await hashCredential(token);
  if (env.DB) {
    try {
      const installation = await env.DB.prepare(
        "SELECT id FROM installations WHERE id = ? AND token_hash = ? AND status = 'active'",
      ).bind(installationId, tokenHash).first();
      if (!installation || (requiresLegalAcceptance(env) && !await hasCurrentRemoteFreeLegalAcceptance(env, installationId))) return null;
      await env.DB.prepare("UPDATE installations SET last_seen_at = ?, updated_at = ? WHERE id = ?")
        .bind(now, now, installationId).run();
      return installationPrincipal(String(installation.id));
    } catch {
      return null;
    }
  }
  const installation = memoryInstallations.get(installationId);
  if (!installation
    || installation.status !== "active"
    || installation.tokenHash !== tokenHash
    || (requiresLegalAcceptance(env) && !await hasCurrentRemoteFreeLegalAcceptance(env, installationId))) return null;
  return installationPrincipal(installationId);
}

export async function resolvePrincipal(request: Request, env: CloudEnv): Promise<Principal | null> {
  // An explicit agent credential is never a browser session, including when
  // the browser attaches a valid cookie to the same request.
  if (explicitAgentKeyToken(request) !== null) return null;
  const now = currentDate().toISOString();
  // Chrome may attach a website cookie alongside an extension bearer. Prefer
  // verified accounts and reject installation identities in Cloud deployments.
  const bearer = await bearerPrincipal(request, env, now);
  if (bearer?.kind === "account") return bearer;
  const web = await webSessionPrincipal(request, env, now);
  if (web?.kind === "account") return web;
  // In-memory legacy fixtures omit both the deployment marker and D1.
  return env.DEPLOYMENT_ENV || env.DB ? null : bearer || web;
}

export interface AgentKeyReadContext {
  key: AgentKeyRecord;
  principal: Principal;
  scopes: AgentScope[];
}

function explicitAgentKeyToken(request: Request) {
  const authorization = request.headers.get("authorization")?.trim() || "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!bearer) return null;
  const token = bearer[1].trim();
  return token.startsWith("pak_") || token.startsWith("pinar_ak_") ? token : null;
}

function agentCredentialError(code: "UNAUTHORIZED" | "RATE_LIMITED", retryAfter?: number) {
  return json({ code, key: code === "UNAUTHORIZED" ? "errors.common.unauthorized" : "errors.common.rateLimited" },
    code === "UNAUTHORIZED" ? 401 : 429, {
      "Cache-Control": "private, no-store",
      ...(retryAfter === undefined ? {} : { "Retry-After": String(retryAfter) }),
    });
}

async function authenticateAgentActor(
  request: Request,
  env: CloudEnv,
  scriptRuntime?: PinarRequestContext,
): Promise<AgentKeyReadContext | null> {
  const token = explicitAgentKeyToken(request);
  if (!token || !isAgentKeyToken(token)) return null;
  const now = () => currentDate().toISOString();
  const key = scriptRuntime
    ? (await readAgentKey(env, token, now))?.key
    : await authenticateAgentKey(env, token, now());
  if (!key) return null;
  const account = await findAccountById(env, key.accountId);
  if (!account || effectiveAccountPlan(account) !== "pro") return null;
  const principal = principalForAccount(account);
  if (!scriptRuntime) return { key, principal, scopes: key.scopes };

  // The account lookup can outlive the credential state seen on the first read.
  const live = await readAgentKey(env, token, now);
  if (!live || live.key.accountId !== account.id) return null;
  const usage = recordAgentKeyUse(env, live.key, live.checkedAt);
  scriptRuntime.waitUntil?.(usage);
  return { key: live.key, principal, scopes: live.key.scopes };
}

/** Rebuild the actor from live credential and account state on every request. */
export async function resolveAgentActor(
  request: Request,
  env: CloudEnv,
  action: "agent_key_mcp" | "agent_key_read" = "agent_key_mcp",
): Promise<{ ok: true; context: AgentKeyReadContext } | Response> {
  const context = await authenticateAgentActor(request, env);
  if (!context) return agentCredentialError("UNAUTHORIZED");
  // Read the clock again at admission so the lookups above do not age the timestamp.
  const retryAfter = await consumeAgentKeyRateLimit(env, context.key.id, action, currentDate());
  if (retryAfter !== null) return agentCredentialError("RATE_LIMITED", retryAfter);
  return { ok: true, context };
}

/** Authenticate a credential with at least one private Markdown read capability. */
export async function authenticateAgentKeyRead(
  request: Request,
  env: CloudEnv,
): Promise<AgentKeyReadContext | null> {
  const actor = await resolveAgentActor(request, env, "agent_key_read");
  if (actor instanceof Response) return null;
  return ["project", "collection", "batch", "session"].some((type) => {
    const resource = agentKeyResourceType(type);
    return resource !== null && resource !== "account"
      && readScopesFor(resource).every((scope) => actor.context.key.scopes.includes(scope));
  }) ? actor.context : null;
}

export async function agentKeyAllowsRead(
  env: CloudEnv,
  context: Pick<AgentKeyReadContext, "key" | "principal">,
  resourceType: Exclude<AgentKeyResourceType, "account">,
  resourceId: string,
) {
  return readScopesFor(resourceType).every((scope) => context.key.scopes.includes(scope))
    && agentKeyCoversResource(env, context, resourceType, resourceId);
}

async function agentKeyCoversResource(
  env: CloudEnv,
  context: Pick<AgentKeyReadContext, "key" | "principal">,
  resourceType: Exclude<AgentKeyResourceType, "account">,
  resourceId: string,
) {
  const { key } = context;
  if (key.resourceType === "account") return true;
  if (key.resourceType === resourceType && key.resourceId === resourceId) return true;
  if (!env.DB || !resourceId) return false;
  if (key.resourceType === "project" && resourceType === "collection") {
    const row = await env.DB.prepare(
      "SELECT id FROM collections WHERE id = ? AND project_id = ?",
    ).bind(resourceId, key.resourceId).first();
    return Boolean(row);
  }
  if (key.resourceType === "project" && resourceType === "session") {
    const row = await env.DB.prepare(
      "SELECT s.id FROM sessions s JOIN collections c ON c.id = s.collection_id "
        + "WHERE s.id = ? AND c.project_id = ?",
    ).bind(resourceId, key.resourceId).first();
    return Boolean(row);
  }
  if (key.resourceType === "collection" && resourceType === "session") {
    const row = await env.DB.prepare(
      "SELECT id FROM sessions WHERE id = ? AND collection_id = ?",
    ).bind(resourceId, key.resourceId).first();
    return Boolean(row);
  }
  if (key.resourceType === "batch" && resourceType === "session") {
    const row = await env.DB.prepare(
      "SELECT id FROM sessions WHERE id = ? AND batch_id = ?",
    ).bind(resourceId, key.resourceId).first();
    return Boolean(row);
  }
  return false;
}

interface CloudReadAccess {
  agentKey: AgentKeyReadContext | null;
  explicitAgentKey: boolean;
  response?: Response;
  principal: Principal | null;
}

async function readAccessForRequest(request: Request, env: CloudEnv): Promise<CloudReadAccess> {
  const explicitAgentKey = explicitAgentKeyToken(request) !== null;
  if (explicitAgentKey) {
    const actor = await resolveAgentActor(request, env, "agent_key_read");
    if (actor instanceof Response) {
      return { agentKey: null, explicitAgentKey: true, principal: null, response: actor.status === 429 ? actor : undefined };
    }
    return { agentKey: actor.context, explicitAgentKey: true, principal: actor.context.principal };
  }
  return { agentKey: null, explicitAgentKey: false, principal: await resolvePrincipal(request, env) };
}

async function managementAccount(request: Request, env: CloudEnv) {
  if (explicitAgentKeyToken(request) !== null) return null;
  const principal = await webSessionPrincipal(request, env, currentDate().toISOString());
  if (!principal || principal.kind !== "account") return null;
  return findAccountById(env, principal.id);
}

function agentKeyResponse(key: AgentKeyRecord) {
  const now = currentDate().toISOString();
  return {
    createdAt: key.createdAt,
    expiresAt: key.expiresAt === AGENT_KEY_NO_EXPIRY ? null : key.expiresAt,
    id: key.id,
    label: key.name,
    lastUsedAt: key.lastUsedAt,
    name: key.name,
    parentKeyId: key.parentKeyId,
    permission: key.permission,
    prefix: key.prefix,
    resourceId: key.resourceId,
    resourceType: key.resourceType,
    revokedAt: key.revokedAt,
    scopes: key.scopes,
    status: key.revokedAt ? "revoked" : key.expiresAt <= now ? "expired" : "active",
  };
}

async function canCreateAgentKeyForResource(
  env: CloudEnv,
  account: AccountRecord,
  resourceType: AgentKeyResourceType,
  resourceId: string | null,
) {
  if (resourceType === "account") return true;
  if (!resourceId) return false;
  const principal = principalForAccount(account);
  if (resourceType === "project") {
    return (await listProjects(env, principal)).some((project) => project.id === resourceId);
  }
  if (resourceType === "collection") return Boolean(await findAccessibleCollection(env, principal, resourceId));
  if (resourceType === "session") return Boolean(await findAccessibleSession(env, principal, resourceId));
  return Boolean(await getBatch(env, principal, resourceId));
}

async function manageAgentKeys(request: Request, env: CloudEnv, pathId = "") {
  if ((request.method === "POST" || request.method === "DELETE")
    && request.headers.get("origin") !== new URL(request.url).origin) {
    return invalidRequestOrigin();
  }
  const account = await managementAccount(request, env);
  if (!account) return json({ error: "Unauthorized" }, 401);
  if (!env.DB) return json({ error: "Agent keys are unavailable" }, 503, { "Cache-Control": "no-store" });
  const now = currentDate();
  if (request.method === "GET") {
    if (pathId === "audit") {
      const url = new URL(request.url);
      const limitParam = url.searchParams.get("limit");
      const limit = limitParam === null ? undefined : Number(limitParam);
      try {
        const page = await listAgentKeyAuditEvents(env, account.id, { cursor: url.searchParams.get("cursor"), limit });
        return json({ events: page.events, nextCursor: page.nextCursor, ok: true }, 200, { "Cache-Control": "no-store" });
      } catch (error) {
        if (error instanceof AgentKeyError && error.code === "VALIDATION") {
          return json({ error: "Invalid cursor or limit" }, 400, { "Cache-Control": "no-store" });
        }
        throw error;
      }
    }
    return json({ keys: (await listAgentKeys(env, account.id)).map(agentKeyResponse), ok: true }, 200, {
      "Cache-Control": "no-store",
    });
  }
  if (request.method === "POST") {
    if (effectiveAccountPlan(account) !== "pro") return json({ error: "Pro plan required" }, 403);
    const body = await readJson(request);
    const resourceType = agentKeyResourceType(body.resourceType);
    const resourceId = stringValue(body, "resourceId").trim() || null;
    const expiresAt = typeof body.expiresAt === "string" ? body.expiresAt.trim() : "";
    const permission = agentKeyPermission(body.permission === undefined ? "read" : body.permission);
    const parsedExpiry = Date.parse(expiresAt);
    const validExpiry = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(expiresAt)
      && Number.isFinite(parsedExpiry)
      && new Date(`${expiresAt.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) === expiresAt.slice(0, 10);
    if (!resourceType) return json({ error: "Invalid resourceType" }, 400);
    if (resourceType === "account" ? resourceId !== null : resourceId === null) {
      return json({ error: "resourceId is required only for non-account scopes" }, 400);
    }
    if (!permission) return json({ error: "Invalid permission" }, 400);
    if (permission !== "read" && resourceType !== "account") {
      return json({ error: "Write and share permissions require account scope" }, 400);
    }
    // Explicit scopes replace the legacy permission; any unknown entry is refused.
    let scopes = scopesForLegacyPermission(permission);
    if (body.scopes !== undefined) {
      // The catalog has 20 scopes; a longer list is never needed and only costs work.
      const requested = Array.isArray(body.scopes) && body.scopes.length <= 64 ? body.scopes : null;
      const known = normalizeAgentScopes(requested);
      if (!requested || !requested.every((scope) => AGENT_SCOPES.some((item) => item === scope)) || known.length === 0) {
        return json({ error: "scopes must be a non-empty list of known scopes" }, 400);
      }
      if (!known.every((scope) => isScopeAllowedForResource(scope, resourceType))) {
        return json({ error: "Resource keys only accept content read scopes" }, 400);
      }
      scopes = known;
    }
    if (resourceId && (resourceId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(resourceId))) {
      return json({ error: "Invalid resourceId" }, 400);
    }
    if (!await canCreateAgentKeyForResource(env, account, resourceType, resourceId)) {
      return json({ error: "Resource not found" }, 404);
    }
    if (body.expiresAt !== null && (!validExpiry
      // Stored dates compare as text, so a date must normalize strictly before the
      // sentinel: past it, toISOString() switches to the expanded +0YYYYY form.
      || parsedExpiry <= now.getTime() || parsedExpiry >= Date.parse(AGENT_KEY_NO_EXPIRY))) {
      return json({ error: "expiresAt must be null or a future ISO date; the no-expiry sentinel is reserved" }, 400);
    }
    const name = stringValue(body, "name").trim() || stringValue(body, "label").trim() || "API key";
    if (name.length > 120) return json({ error: "name is too long" }, 400);
    const created = await createAgentKey(env, {
      accountId: account.id,
      expiresAt: body.expiresAt === null ? null : new Date(parsedExpiry).toISOString(),
      id: newAgentKeyId(),
      name,
      now: now.toISOString(),
      permission,
      parentKeyId: null,
      scopes,
      resourceId,
      resourceType,
    });
    if (!created) return json({ error: "Maximum of 20 active keys reached or key storage unavailable" }, 409);
    return json({ key: created.token, metadata: agentKeyResponse(created.key), ok: true }, 201, {
      "Cache-Control": "no-store",
    });
  }
  if (request.method === "DELETE") {
    const body = await readJson(request);
    const url = new URL(request.url);
    const id = pathId || stringValue(body, "id").trim() || url.searchParams.get("id")?.trim() || "";
    if (!id) return json({ error: "id required" }, 400);
    const revoked = await revokeAgentKey(env, account.id, id, now.toISOString());
    return revoked
      ? json({ ok: true }, 200, { "Cache-Control": "no-store" })
      : json({ error: "Agent key not found" }, 404, { "Cache-Control": "no-store" });
  }
  return json({ error: "Method not allowed" }, 405);
}

async function registerInstallation(request: Request, env: CloudEnv) {
  const body = await readJson(request);
  const installationId = stringValue(body, "installationId");
  const installationToken = stringValue(body, "installationToken");
  if (!INSTALLATION_ID_PATTERN.test(installationId) || !INSTALLATION_TOKEN_PATTERN.test(installationToken)) {
    return json({ error: "Invalid installation identity" }, 400);
  }
  const legalEvidence = remoteFreeLegalEvidence(body, installationId);
  if (requiresLegalAcceptance(env) && !legalEvidence) {
    return json({
      acceptableUseUrl: "/legal/acceptable-use",
      code: "legal_acceptance_required",
      error: "Accept the current Terms, Privacy Policy, and Acceptable Use Policy before using remote Free",
      privacyUrl: "/legal/privacy",
      termsUrl: "/legal/terms",
      version: CURRENT_LEGAL_VERSION,
    }, 428);
  }
  const tokenHash = await hashCredential(installationToken);
  const now = currentDate().toISOString();
  if (env.DB) {
    try {
      const existing = await env.DB.prepare("SELECT token_hash, status FROM installations WHERE id = ?")
        .bind(installationId).first();
      if (existing) {
        if (existing.token_hash !== tokenHash || existing.status !== "active") {
          return json({ error: "Installation identity already exists" }, 409);
        }
        await env.DB.prepare("UPDATE installations SET last_seen_at = ?, updated_at = ? WHERE id = ?")
          .bind(now, now, installationId).run();
        if (legalEvidence && !await recordRemoteFreeLegalAcceptance(env, installationId, legalEvidence)) {
          return json({ error: "Legal acceptance unavailable" }, 503);
        }
        return json({ installationId, ok: true });
      }
      await env.DB.prepare(
        "INSERT INTO installations (id, token_hash, status, created_at, updated_at, last_seen_at) VALUES (?, ?, 'active', ?, ?, ?)",
      ).bind(installationId, tokenHash, now, now, now).run();
      if (legalEvidence && !await recordRemoteFreeLegalAcceptance(env, installationId, legalEvidence)) {
        return json({ error: "Legal acceptance unavailable" }, 503);
      }
    } catch {
      return json({ error: "Installation registration unavailable" }, 503);
    }
  } else {
    const existing = memoryInstallations.get(installationId);
    if (existing && (existing.tokenHash !== tokenHash || existing.status !== "active")) {
      return json({ error: "Installation identity already exists" }, 409);
    }
    if (existing) {
      if (legalEvidence && !await recordRemoteFreeLegalAcceptance(env, installationId, legalEvidence)) {
        return json({ error: "Legal acceptance unavailable" }, 503);
      }
      return json({ installationId, ok: true });
    }
    memoryInstallations.set(installationId, { status: "active", tokenHash });
    if (legalEvidence && !await recordRemoteFreeLegalAcceptance(env, installationId, legalEvidence)) {
      return json({ error: "Legal acceptance unavailable" }, 503);
    }
  }
  return json({ installationId, ok: true }, 201);
}

async function issueWebSession(env: CloudEnv, principal: Principal) {
  const token = randomCredential("pws_");
  const tokenHash = await hashCredential(token);
  const now = currentDate();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  if (env.DB) {
    await env.DB.prepare(
      "INSERT INTO web_sessions (token_hash, owner_type, owner_id, expires_at, revoked_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)",
    ).bind(tokenHash, principal.kind, principal.id, expiresAt, now.toISOString()).run();
  } else {
    memoryWebSessions.set(tokenHash, {
      expiresAt,
      ownerId: principal.id,
      ownerType: principal.kind,
      revokedAt: null,
    });
  }
  return { expiresAt, token };
}

async function authSession(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ session: null }, 401, { "Cache-Control": "no-store" });
  return json(
    { session: await authSessionForPrincipal(env, principal) },
    200,
    { "Cache-Control": "no-store" },
  );
}

async function createExtensionCode(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const allowed = await withinRateLimits(
    env,
    "extension-code",
    [
      { limit: 10, scope: "ip:" + clientIp(request) },
      { limit: 10, scope: principal.kind + ":" + principal.id },
    ],
    5 * 60 * 1000,
  );
  if (!allowed) return json({ error: "Too many requests" }, 429);
  const code = generateCode(8);
  const codeHash = await hashCode(env, "extension-code", code);
  if (!codeHash) return json({ error: "Authentication is not configured" }, 503);
  const now = currentDate();
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
  if (env.DB) {
    await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM extension_codes WHERE owner_type = ? AND owner_id = ? AND used_at IS NULL",
      ).bind(principal.kind, principal.id),
      env.DB.prepare(
        "INSERT INTO extension_codes (code_hash, owner_type, owner_id, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)",
      ).bind(codeHash, principal.kind, principal.id, expiresAt, now.toISOString()),
    ]);
  } else {
    for (const [existingHash, existingCode] of memoryExtensionCodes) {
      if (existingCode.ownerType === principal.kind && existingCode.ownerId === principal.id && !existingCode.usedAt) {
        memoryExtensionCodes.delete(existingHash);
      }
    }
    memoryExtensionCodes.set(codeHash, {
      expiresAt,
      ownerId: principal.id,
      ownerType: principal.kind,
      usedAt: null,
    });
  }
  return json({ code, expiresAt, ok: true }, 201, { "Cache-Control": "no-store" });
}

async function exchangeExtensionCode(request: Request, env: CloudEnv) {
  const body = await readJson(request);
  const code = stringValue(body, "code").replace(/[\s-]/g, "").toUpperCase();
  if (!EXTENSION_CODE_PATTERN.test(code)) return json({ error: "Invalid or expired code" }, 400);
  const allowed = await withinRateLimits(
    env,
    "extension-code-exchange",
    [{ limit: 20, scope: "ip:" + clientIp(request) }],
    5 * 60 * 1000,
  );
  if (!allowed) return json({ error: "Too many requests" }, 429);
  const codeHash = await hashCode(env, "extension-code", code);
  if (!codeHash) return json({ error: "Authentication is not configured" }, 503);
  const now = currentDate().toISOString();
  let ownerId = "";
  let ownerType: Principal["kind"] | null = null;
  if (env.DB) {
    const claimed = await env.DB.prepare(
      "UPDATE extension_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING owner_id, owner_type",
    ).bind(now, codeHash, now).first();
    if (claimed && (claimed.owner_type === "account" || claimed.owner_type === "installation")) {
      ownerId = String(claimed.owner_id);
      ownerType = claimed.owner_type;
    }
  } else {
    const record = memoryExtensionCodes.get(codeHash);
    if (record && !record.usedAt && record.expiresAt > now) {
      record.usedAt = now;
      ownerId = record.ownerId;
      ownerType = record.ownerType;
    }
  }
  if (!ownerType) return json({ error: "Invalid or expired code" }, 400);
  const principal = await principalFromOwner(env, ownerType, ownerId);
  if (!principal) return json({ error: "Invalid or expired code" }, 400);
  const session = await authSessionForPrincipal(env, principal);
  if (!session) return json({ error: "Invalid or expired code" }, 400);
  const issued = await issueWebSession(env, principal);
  const redirectTo = internalReturnTo(stringValue(body, "returnTo"));
  return json({ ok: true, redirectTo, session }, 200, {
    "Cache-Control": "no-store",
    "Set-Cookie": webSessionCookie(issued.token, 30 * 24 * 60 * 60),
  });
}

type SignInFormError = "request_failed" | "delivery_failed" | "unavailable" | "rate_limited" | "invalid_code" | "code_expired" | "too_many_attempts" | "legal_required" | "registration_required";
type EmailCodeRefusal = "invalid_code" | "code_expired" | "too_many_attempts";
type AuthEvent = "email_code_requested" | "email_code_sent" | "email_code_delivery_failed" | "email_code_not_configured" | "email_code_rate_limited" | "email_code_verified" | "email_code_invalid";

interface AuthEventContext {
  challengeId?: string;
  email: string;
  form: boolean;
  userId?: string | null;
}

// Global write budget for the history: a flood of sign-in requests from many
// addresses stops adding rows instead of filling the shared database.
const AUTH_EVENT_BUDGET = { limit: 600, windowMs: 15 * 60 * 1000 };

async function recordAuthEvent(env: CloudEnv, event: AuthEvent, context: AuthEventContext) {
  if (!env.DB) return;
  try {
    if (!await consumeRateLimit(env, "auth-events", "global", AUTH_EVENT_BUDGET.limit, AUTH_EVENT_BUDGET.windowMs)) return;
    await env.DB.prepare(
      "INSERT INTO auth_events (id, created_at, event, challenge_id, recipient_domain, transport, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      "aev_" + generateNanoId(24), currentDate().toISOString(), event,
      context.challengeId || null,
      isEmail(context.email) ? context.email.slice(context.email.lastIndexOf("@") + 1) : null,
      context.form ? "form" : "fetch", context.userId || null,
    ).run();
  } catch {
    console.error("auth_event_write_failed");
  }
}

function isSignInForm(request: Request) {
  return request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() === "application/x-www-form-urlencoded";
}

function sameOriginSignInForm(request: Request) {
  const origin = request.headers.get("origin");
  if (origin !== null) return origin === new URL(request.url).origin;
  try {
    return new URL(request.headers.get("referer") || "").origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readSignInBody(request: Request, form: boolean): Promise<Record<string, unknown>> {
  if (!form) return readJson(request);
  const fields = new URLSearchParams(await request.text());
  return {
    code: fields.get("code") || "",
    email: fields.get("email") || "",
    legalAcceptance: {
      acceptableUseVersion: fields.get("legalAcceptance[acceptableUseVersion]"),
      accepted: fields.get("legalAcceptance[accepted]") === "true",
      locale: fields.get("legalAcceptance[locale]"),
      privacyVersion: fields.get("legalAcceptance[privacyVersion]"),
      termsVersion: fields.get("legalAcceptance[termsVersion]"),
    },
    returnTo: fields.get("returnTo") || "",
  };
}

function signInEmailCookie(email: string, maxAge = 600) {
  return `pinar_signin_email=${encodeURIComponent(email)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function signInFormRedirect(body: Record<string, unknown>, verify: boolean, error?: SignInFormError, email?: string) {
  const query = new URLSearchParams({ returnTo: internalReturnTo(stringValue(body, "returnTo")) });
  if (verify) query.set("step", "verify");
  if (error) query.set("error", error);
  const headers = new Headers({ "Cache-Control": "no-store", Location: "/sign-in?" + query });
  if (email !== undefined) headers.append("Set-Cookie", signInEmailCookie(email));
  return new Response(null, { headers, status: 303 });
}

async function requestEmailCode(request: Request, env: CloudEnv) {
  const form = isSignInForm(request);
  if (form && !sameOriginSignInForm(request)) return new Response(null, { status: 403 });
  const body = await readSignInBody(request, form);
  try {
    const email = normalizeEmail(stringValue(body, "email"));
    const context: AuthEventContext = { email, form };
    const accepted = () => form
      ? signInFormRedirect(body, true, undefined, email)
      : json({ accepted: true, expiresInSeconds: 600 }, 202, { "Cache-Control": "no-store" });
    if (!isEmail(email)) return accepted();
    const allowed = await withinRateLimits(
      env,
      "email-code",
      [
        { limit: 10, scope: "ip:" + clientIp(request) },
        { limit: 5, scope: "email:" + email },
      ],
      15 * 60 * 1000,
    );
    if (!allowed) {
      await recordAuthEvent(env, "email_code_rate_limited", context);
      return form ? signInFormRedirect(body, false, "rate_limited") : json({ code: "rate_limited", error: "Too many requests" }, 429);
    }
    await recordAuthEvent(env, "email_code_requested", context);
    const account = await findAccountByEmail(env, email);
    if (!account && isDisposableEmail(email)) {
      return accepted();
    }
    const code = generateEmailCode();
    const codeHash = await hashCode(env, "email-code", email + ":" + code);
    const recipientDomain = email.slice(email.lastIndexOf("@") + 1);
    if (!codeHash || !env.EMAIL) {
      await recordAuthEvent(env, "email_code_not_configured", context);
      // Local runs and tests seed the challenge straight into the database, so
      // only a deployed environment reports the missing binding or pepper.
      if (env.DEPLOYMENT_ENV === "staging" || env.DEPLOYMENT_ENV === "production") {
        console.error(JSON.stringify({ message: "email_code_not_configured", recipientDomain }));
        return form ? signInFormRedirect(body, false, "unavailable") : json({
          code: "email_not_configured",
          error: "Sign-in by email is not available right now.",
        }, 503, { "Cache-Control": "no-store" });
      }
      return accepted();
    }
    const now = currentDate();
    const challenge: EmailChallengeRecord = {
      attempts: 0,
      codeHash,
      createdAt: now.toISOString(),
      email,
      expiresAt: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
      id: "emc_" + generateNanoId(24),
      usedAt: null,
      userId: account?.id || null,
    };
    if (env.DB) {
      await env.DB.prepare(
        "INSERT INTO email_challenges (id, email, user_id, code_hash, attempts, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, 0, ?, NULL, ?)",
      ).bind(
        challenge.id,
        challenge.email,
        challenge.userId,
        challenge.codeHash,
        challenge.expiresAt,
        challenge.createdAt,
      ).run();
    } else {
      memoryEmailChallenges.set(challenge.id, challenge);
    }
    context.challengeId = challenge.id;
    context.userId = challenge.userId;
    try {
      const sent: unknown = await env.EMAIL.send({
        from: { email: "noreply@pinar.dev", name: "Pinar" },
        html: "<p>Your Pinar sign-in code is:</p><p><strong>" + code + "</strong></p><p>This code expires in 10 minutes.</p>",
        subject: "Your Pinar sign-in code",
        text: "Your Pinar sign-in code is " + code + ". It expires in 10 minutes.",
        to: email,
      });
      await recordAuthEvent(env, "email_code_sent", context);
      console.log(JSON.stringify({
        challengeId: challenge.id,
        message: "email_code_sent",
        messageId: isRecord(sent) && typeof sent.messageId === "string" ? sent.messageId : null,
        recipientDomain,
      }));
    } catch (error) {
      await recordAuthEvent(env, "email_code_delivery_failed", context);
      // Never log the full address or the code: the domain and the challenge id
      // are enough to find the attempt.
      const errorCode = isRecord(error) && typeof error.code === "string" ? error.code : null;
      console.error(JSON.stringify({
        challengeId: challenge.id,
        error: error instanceof Error ? error.message : String(error),
        errorCode,
        message: "email_code_delivery_failed",
        recipientDomain,
      }));
      if (env.DB) {
        await env.DB.prepare("DELETE FROM email_challenges WHERE id = ?").bind(challenge.id).run();
      } else {
        memoryEmailChallenges.delete(challenge.id);
      }
      // The same answer with or without an account, so it reveals nothing.
      return form ? signInFormRedirect(body, false, "delivery_failed") : json({
        code: "email_delivery_failed",
        error: "We could not send the sign-in code. Try again in a few minutes.",
      }, 503, { "Cache-Control": "no-store" });
    }
    return accepted();
  } catch (error) {
    if (!form) throw error;
    return signInFormRedirect(body, false, "request_failed");
  }
}

async function latestEmailChallenge(env: CloudEnv, email: string) {
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT * FROM email_challenges WHERE email = ? COLLATE NOCASE AND used_at IS NULL ORDER BY created_at DESC LIMIT 1",
    ).bind(email).first();
    return row
      ? {
        attempts: Number(row.attempts || 0),
        codeHash: String(row.code_hash || ""),
        createdAt: String(row.created_at || ""),
        email: String(row.email || ""),
        expiresAt: String(row.expires_at || ""),
        id: String(row.id || ""),
        usedAt: typeof row.used_at === "string" ? row.used_at : null,
        userId: typeof row.user_id === "string" ? row.user_id : null,
      } satisfies EmailChallengeRecord
      : null;
  }
  return Array.from(memoryEmailChallenges.values())
    .filter((challenge) => challenge.email === email && !challenge.usedAt)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0] || null;
}

async function recordWrongEmailCode(env: CloudEnv, challenge: EmailChallengeRecord) {
  if (env.DB) {
    const row = await env.DB.prepare(
      "UPDATE email_challenges SET attempts = attempts + 1 WHERE id = ? AND used_at IS NULL RETURNING attempts",
    ).bind(challenge.id).first();
    return Number(row?.attempts || 0);
  }
  challenge.attempts += 1;
  return challenge.attempts;
}

async function claimEmailChallenge(env: CloudEnv, challenge: EmailChallengeRecord) {
  const now = currentDate().toISOString();
  if (env.DB) {
    const row = await env.DB.prepare(
      "UPDATE email_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL AND attempts < 5 AND expires_at > ? RETURNING id",
    ).bind(now, challenge.id, now).first();
    return Boolean(row);
  }
  if (challenge.usedAt || challenge.attempts >= 5 || challenge.expiresAt <= now) return false;
  challenge.usedAt = now;
  return true;
}

async function prepareInstallationForAccountLogin(
  env: CloudEnv,
  account: AccountRecord,
  installationId: string,
  installationToken: string,
): Promise<"active" | "migrated" | null> {
  if (!INSTALLATION_ID_PATTERN.test(installationId) || !INSTALLATION_TOKEN_PATTERN.test(installationToken)) return null;
  const tokenHash = await hashCredential(installationToken);
  if (env.DB) {
    const existing = await env.DB.prepare(
      "SELECT token_hash, status, migrated_to_user_id FROM installations WHERE id = ?",
    ).bind(installationId).first();
    if (existing) {
      if (existing.token_hash !== tokenHash) return null;
      if (existing.status === "active") return "active";
      return existing.status === "migrated" && existing.migrated_to_user_id === account.id ? "migrated" : null;
    }
    const now = currentDate().toISOString();
    try {
      await env.DB.prepare(
        "INSERT INTO installations (id, token_hash, status, created_at, updated_at, last_seen_at) VALUES (?, ?, 'active', ?, ?, ?)",
      ).bind(installationId, tokenHash, now, now, now).run();
    } catch {
      return null;
    }
    return "active";
  }
  const existing = memoryInstallations.get(installationId);
  if (existing) {
    if (existing.tokenHash !== tokenHash) return null;
    if (existing.status === "active") return "active";
    return existing.status === "migrated" && existing.migratedToUserId === account.id ? "migrated" : null;
  }
  memoryInstallations.set(installationId, { status: "active", tokenHash });
  return "active";
}

async function issueAccountDeviceSession(env: CloudEnv, account: AccountRecord, installationId: string) {
  const token = randomCredential("pdt_");
  const tokenHash = await hashCredential(token);
  const now = currentDate();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();
  if (env.DB) {
    try {
      await env.DB.prepare(
        "INSERT INTO device_sessions (id, token_hash, user_id, installation_id, expires_at, revoked_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)",
      ).bind("dev_" + generateNanoId(24), tokenHash, account.id, installationId, expiresAt, nowIso, nowIso).run();
    } catch {
      return null;
    }
  } else {
    memoryDeviceSessions.set(tokenHash, { expiresAt, installationId, revokedAt: null, userId: account.id });
  }
  return { expiresAt, session: accountAuthSession(account), token };
}

// Moves the installation's Inbox sessions to the account's Inbox without
// touching batch claims (A36): an installation is Free, and only a Pro
// capture with automatic filing claims a batch, so it has none to update.
async function migrateInstallationToAccount(
  env: CloudEnv,
  account: AccountRecord,
  installationId: string,
) {
  const accountPrincipal = principalForAccount(account);
  const sourcePrincipal = installationPrincipal(installationId);
  const source = await ensureDefaultDestination(env, sourcePrincipal);
  const target = await ensureDefaultDestination(env, accountPrincipal);
  const token = randomCredential("pdt_");
  const tokenHash = await hashCredential(token);
  const now = currentDate();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();
  const deviceId = "dev_" + generateNanoId(24);

  if (env.DB) {
    const projectPosition = await env.DB.prepare(
      "SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM projects WHERE owner_id = ?",
    ).bind(account.id).first();
    const collectionPosition = await env.DB.prepare(
      "SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM collections WHERE owner_id = ? AND project_id = ?",
    ).bind(account.id, target.projectId).first();
    const inboxPosition = await env.DB.prepare(
      "SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM sessions WHERE user_id = ? AND collection_id = ?",
    ).bind(account.id, target.collectionId).first();
    try {
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE sessions SET collection_id = ?, position = position + ? WHERE user_id = ? AND collection_id = ?",
        ).bind(target.collectionId, Number(inboxPosition?.next_position || 0), installationId, source.collectionId),
        env.DB.prepare(
          "UPDATE sessions SET user_id = ?, plan = ?, is_permanent = ? WHERE user_id = ?",
        ).bind(account.id, effectiveAccountPlan(account), effectiveAccountPlan(account) === "free" ? 0 : 1, installationId),
        env.DB.prepare("UPDATE batches SET user_id = ? WHERE user_id = ?")
          .bind(account.id, installationId),
        env.DB.prepare(
          "UPDATE collections SET parent_id = ? WHERE owner_id = ? AND parent_id = ?",
        ).bind(target.collectionId, installationId, source.collectionId),
        env.DB.prepare(
          "UPDATE collections SET owner_id = ?, project_id = ?, position = position + ?, updated_at = ? WHERE owner_id = ? AND project_id = ? AND id <> ?",
        ).bind(
          account.id,
          target.projectId,
          Number(collectionPosition?.next_position || 0),
          nowIso,
          installationId,
          source.projectId,
          source.collectionId,
        ),
        env.DB.prepare(
          "UPDATE projects SET owner_id = ?, position = position + ?, updated_at = ? WHERE owner_id = ? AND id <> ?",
        ).bind(
          account.id,
          Number(projectPosition?.next_position || 0),
          nowIso,
          installationId,
          source.projectId,
        ),
        env.DB.prepare("DELETE FROM collections WHERE id = ? AND owner_id = ?")
          .bind(source.collectionId, installationId),
        env.DB.prepare(
          "UPDATE collections SET owner_id = ?, updated_at = ? WHERE owner_id = ?",
        ).bind(account.id, nowIso, installationId),
        env.DB.prepare("DELETE FROM projects WHERE id = ? AND owner_id = ?")
          .bind(source.projectId, installationId),
        env.DB.prepare(
          "UPDATE ai_credit_grants SET owner_type = 'account', owner_id = ? "
          + "WHERE owner_type = 'installation' AND owner_id = ?",
        ).bind(account.id, installationId),
        env.DB.prepare(
          "UPDATE installations SET status = 'migrated', migrated_to_user_id = ?, updated_at = ? WHERE id = ? AND status = 'active'",
        ).bind(account.id, nowIso, installationId),
        env.DB.prepare(
          "UPDATE web_sessions SET revoked_at = ? WHERE owner_type = 'installation' AND owner_id = ? AND revoked_at IS NULL",
        ).bind(nowIso, installationId),
        env.DB.prepare(
          "DELETE FROM extension_codes WHERE owner_type = 'installation' AND owner_id = ?",
        ).bind(installationId),
        env.DB.prepare(
          "INSERT INTO device_sessions (id, token_hash, user_id, installation_id, expires_at, revoked_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)",
        ).bind(deviceId, tokenHash, account.id, installationId, expiresAt, nowIso, nowIso),
      ]);
    } catch {
      return null;
    }
  } else {
    if (memoryMigrationFailure) return null;
    const inboxPosition = Array.from(memorySessions.values()).reduce(
      (position, session) => session.userId === account.id && session.collectionId === target.collectionId
        ? Math.max(position, Number(session.position || 0) + 1)
        : position,
      0,
    );
    const projectPosition = Array.from(memoryProjects.values()).reduce(
      (position, project) => project.ownerId === account.id
        ? Math.max(position, project.position + 1)
        : position,
      0,
    );
    const collectionPosition = Array.from(memoryCollections.values()).reduce(
      (position, collection) => collection.ownerId === account.id && collection.projectId === target.projectId
        ? Math.max(position, collection.position + 1)
        : position,
      0,
    );
    for (const session of memorySessions.values()) {
      if (session.userId !== installationId) continue;
      session.userId = account.id;
      session.plan = effectiveAccountPlan(account);
      session.isPermanent = effectiveAccountPlan(account) !== "free";
      if (session.collectionId === source.collectionId) {
        session.collectionId = target.collectionId;
        session.position = Number(session.position || 0) + inboxPosition;
      }
    }
    for (const batch of memoryBatches.values()) {
      if (batch.userId === installationId) batch.userId = account.id;
    }
    for (const project of memoryProjects.values()) {
      if (project.ownerId !== installationId || project.id === source.projectId) continue;
      project.ownerId = account.id;
      project.position += projectPosition;
      project.updatedAt = nowIso;
    }
    for (const collection of memoryCollections.values()) {
      if (collection.ownerId !== installationId || collection.id === source.collectionId) continue;
      collection.ownerId = account.id;
      collection.updatedAt = nowIso;
      if (collection.projectId === source.projectId) {
        collection.projectId = target.projectId;
        collection.position += collectionPosition;
      }
      if (collection.parentId === source.collectionId) collection.parentId = target.collectionId;
    }
    memoryCollections.delete(source.collectionId);
    memoryProjects.delete(source.projectId);
    await moveAiCreditsToAccount(env, installationId, account.id);
    const installation = memoryInstallations.get(installationId);
    if (installation) {
      installation.status = "migrated";
      installation.migratedToUserId = account.id;
    }
    for (const session of memoryWebSessions.values()) {
      if (session.ownerType === "installation" && session.ownerId === installationId) {
        session.revokedAt = nowIso;
      }
    }
    for (const [codeHash, code] of memoryExtensionCodes) {
      if (code.ownerType === "installation" && code.ownerId === installationId) {
        memoryExtensionCodes.delete(codeHash);
      }
    }
    memoryDeviceSessions.set(tokenHash, {
      expiresAt,
      installationId,
      revokedAt: null,
      userId: account.id,
    });
  }

  return {
    expiresAt,
    session: accountAuthSession(account),
    token,
  };
}

async function verifyEmailCode(request: Request, env: CloudEnv) {
  const form = isSignInForm(request);
  if (form && !sameOriginSignInForm(request)) return new Response(null, { status: 403 });
  const body = await readSignInBody(request, form);
  try {
    const code = stringValue(body, "code").trim();
    let cookieEmail = "";
    if (form && !stringValue(body, "email")) {
      try { cookieEmail = cookieValue(request, "pinar_signin_email"); } catch { /* Treat malformed cookies as missing. */ }
    }
    const email = normalizeEmail(stringValue(body, "email") || cookieEmail);
    const context: AuthEventContext = { email, form };
    // Every refusal keeps the same status and error text; only the code tells
    // the sign-in page which message to show.
    const refuse = (reason: EmailCodeRefusal = "invalid_code") => form
      ? signInFormRedirect(body, true, reason)
      : json({ code: reason, error: "Invalid or expired code" }, 400);
    const invalid = async (reason?: EmailCodeRefusal) => {
      await recordAuthEvent(env, "email_code_invalid", context);
      return refuse(reason);
    };
    // Malformed input is refused before the limiter and leaves no history row.
    if (!isEmail(email) || !EMAIL_CODE_PATTERN.test(code)) return refuse();
    const allowed = await withinRateLimits(
      env,
      "email-code-verify",
      [
        { limit: 20, scope: "ip:" + clientIp(request) },
        { limit: 10, scope: "email:" + email },
      ],
      15 * 60 * 1000,
    );
    if (!allowed) {
      await recordAuthEvent(env, "email_code_rate_limited", context);
      return form ? signInFormRedirect(body, true, "rate_limited") : json({ code: "rate_limited", error: "Too many requests" }, 429);
    }
    let account = await findAccountByEmail(env, email);
    const challenge = await latestEmailChallenge(env, email);
    context.challengeId = challenge?.id;
    context.userId = account?.id;
    const now = currentDate().toISOString();
    if (!challenge || challenge.usedAt) return invalid();
    const candidateHash = await hashCode(env, "email-code", email + ":" + code);
    const matches = candidateHash ? timingSafeEqual(candidateHash, challenge.codeHash) : false;
    // A locked or expired challenge stays refused. Only the right code learns
    // why: a wrong code answers invalid_code in every state, with or without a
    // challenge, so guessing reveals nothing about the sign-in activity. A
    // disposable inbox is often public and gets a challenge only when it has
    // an account, so it always answers invalid_code.
    const explainRefusal = matches && !isDisposableEmail(email);
    if (challenge.attempts >= 5) return invalid(explainRefusal ? "too_many_attempts" : "invalid_code");
    if (challenge.expiresAt <= now) return invalid(explainRefusal ? "code_expired" : "invalid_code");
    if (!candidateHash) {
      return form ? signInFormRedirect(body, true, "unavailable") : json({
        code: "email_not_configured",
        error: "Authentication is not configured",
      }, 503);
    }
    if (!matches) {
      await recordWrongEmailCode(env, challenge);
      return invalid();
    }

    const installationId = stringValue(body, "installationId");
    const installationToken = stringValue(body, "installationToken");
    const extensionLogin = Boolean(installationId || installationToken);
    if (extensionLogin && (!INSTALLATION_ID_PATTERN.test(installationId) || !INSTALLATION_TOKEN_PATTERN.test(installationToken))) return invalid();

    const currentAcceptance = account
      ? await latestLegalAcceptance(env, principalForAccount(account))
      : null;
    const evidence = currentAppLegalEvidence(
      body,
      account
        ? `account:${account.id}:${CURRENT_LEGAL_VERSION}`
        : `signup:${challenge.id}:${CURRENT_LEGAL_VERSION}`,
    );
    if (extensionLogin && !account) {
      return form ? signInFormRedirect(body, true, "registration_required") : json({ code: "account_registration_required", error: "Create an account on the Pinar website before signing in to the extension" }, 403);
    }
    if (requiresLegalAcceptance(env) && !isCurrentLegalAcceptance(currentAcceptance)) {
      if (!evidence) return form ? signInFormRedirect(body, true, "legal_required") : legalAcceptanceRequiredResponse(428);
    }
    const installationState = extensionLogin && account
      ? await prepareInstallationForAccountLogin(env, account, installationId, installationToken)
      : null;
    if (extensionLogin && !installationState) return invalid();

    if (!await claimEmailChallenge(env, challenge)) return invalid();
    if (!account) {
      account = await createFreeAccount(env, email);
      if (!account) {
        return form ? signInFormRedirect(body, true, "unavailable") : json({
          code: "sign_in_unavailable",
          error: "Account registration unavailable",
        }, 503);
      }
    }
    if (requiresLegalAcceptance(env) && !isCurrentLegalAcceptance(currentAcceptance) && evidence) {
      if (!await recordAccountLegalAcceptance(env, account, evidence, "account")) {
        return form ? signInFormRedirect(body, true, "unavailable") : json({
          code: "sign_in_unavailable",
          error: "Unable to record legal acceptance",
        }, 503);
      }
    }

    if (installationId || installationToken) {
      const device = installationState === "migrated"
        ? await issueAccountDeviceSession(env, account, installationId)
        : await migrateInstallationToAccount(env, account, installationId);
      if (device) await recordAuthEvent(env, "email_code_verified", { ...context, userId: account.id });
      return device
        ? json({ device, ok: true, session: device.session }, 200, { "Cache-Control": "no-store" })
        : json({ code: "sign_in_unavailable", error: "Account migration failed" }, 409);
    }

    const principal = principalForAccount(account);
    const issued = await issueWebSession(env, principal);
    await recordAuthEvent(env, "email_code_verified", { ...context, userId: account.id });
    if (form) {
      const headers = new Headers({ "Cache-Control": "no-store", Location: internalReturnTo(stringValue(body, "returnTo")) });
      headers.append("Set-Cookie", webSessionCookie(issued.token, 30 * 24 * 60 * 60));
      headers.append("Set-Cookie", signInEmailCookie("", 0));
      return new Response(null, { headers, status: 303 });
    }
    return json({ ok: true, redirectTo: internalReturnTo(stringValue(body, "returnTo")), session: accountAuthSession(account) }, 200, {
      "Cache-Control": "no-store",
      "Set-Cookie": webSessionCookie(issued.token, 30 * 24 * 60 * 60),
    });
  } catch (error) {
    if (!form) throw error;
    return signInFormRedirect(body, true, "unavailable");
  }
}

async function logout(request: Request, env: CloudEnv) {
  const now = currentDate().toISOString();
  const webToken = cookieValue(request, WEB_SESSION_COOKIE);
  if (WEB_SESSION_PATTERN.test(webToken)) {
    const tokenHash = await hashCredential(webToken);
    if (env.DB) {
      await env.DB.prepare("UPDATE web_sessions SET revoked_at = ? WHERE token_hash = ?")
        .bind(now, tokenHash).run();
    } else {
      const session = memoryWebSessions.get(tokenHash);
      if (session) session.revokedAt = now;
    }
  }
  const deviceToken = bearerToken(request);
  if (DEVICE_TOKEN_PATTERN.test(deviceToken)) {
    const tokenHash = await hashCredential(deviceToken);
    if (env.DB) {
      await env.DB.prepare("UPDATE device_sessions SET revoked_at = ? WHERE token_hash = ?")
        .bind(now, tokenHash).run();
    } else {
      const session = memoryDeviceSessions.get(tokenHash);
      if (session) session.revokedAt = now;
    }
  }
  return json({ ok: true }, 200, {
    "Cache-Control": "no-store",
    "Set-Cookie": webSessionCookie("", 0),
  });
}

function stripePriceForOffer(env: CloudEnv, offer: PurchasableCheckoutOffer, isBrazil: boolean) {
  if (offer === "ai_credits_500") {
    return isBrazil ? env.STRIPE_PRICE_BR_AI_CREDITS_500 : env.STRIPE_PRICE_AI_CREDITS_500;
  }
  if (offer === "pro_year") {
    return isBrazil ? env.STRIPE_PRICE_BR_YEARLY : env.STRIPE_PRICE_YEARLY;
  }
  if (offer === "storage_1gb_12m") {
    return isBrazil ? env.STRIPE_PRICE_BR_STORAGE_1GB_12M : env.STRIPE_PRICE_STORAGE_1GB_12M;
  }
  return isBrazil ? env.STRIPE_PRICE_BR_STORAGE_5GB_12M : env.STRIPE_PRICE_STORAGE_5GB_12M;
}

async function createCheckout(request: Request, env: CloudEnv) {
  if (!env.STRIPE_SECRET_KEY) return json({ error: "STRIPE_SECRET_KEY not configured" }, 500);
  const body = await readJson(request);
  const explicitOffer = purchasableCheckoutOffer(body.offer);
  if (body.offer !== undefined && !explicitOffer) return json({ error: "Invalid checkout offer" }, 400);
  const offer = explicitOffer || legacyCheckoutOffer(body.interval);
  if (!offer) return json({ error: "Invalid checkout offer" }, 400);
  const requestIdInput = stringValue(body, "requestId");
  if (requestIdInput && !REQUEST_ID_PATTERN.test(requestIdInput)) {
    return json({ error: "Invalid checkout request id" }, 400);
  }
  const checkoutClaim = stringValue(body, "checkoutClaim");
  if (!REQUEST_ID_PATTERN.test(checkoutClaim)) {
    return json({ error: "Invalid checkout claim" }, 400);
  }
  const requestId = requestIdInput || generateNanoId(24);
  const checkoutClaimHash = await hashCredential(checkoutClaim);
  const now = currentDate();
  const origin = new URL(request.url).origin;
  const subscription = isSubscriptionOffer(offer);
  const priceId = stripePriceForOffer(env, offer, requestCountry(request) === "BR");
  if (!priceId) return json({ error: "Stripe price is not configured" }, 500);
  const principal = await resolvePrincipal(request, env);
  const account = principal?.kind === "account" ? await findAccountById(env, principal.id) : null;
  // AI credits are sold only to an account whose plan includes AI (Pro or
  // complimentary Pro), trial or not (decision A42): everything that spends
  // them is Pro only.
  if (offer === "ai_credits_500" && !(account && planIncludesAi(effectiveAccountPlan(account)))) {
    return json({
      code: "cloud_pro_required_for_addon",
      error: "Pro subscription required for add-ons",
    }, 402);
  }
  if (!subscription && cloudTrialEnabled(env)) {
    const trial = account ? cloudTrialForAccount(env, account) : null;
    if (!trial || trial.state === "active" || trial.state === "expired") {
      return json({
        code: "cloud_pro_required_for_addon",
        error: "Pro subscription required for add-ons",
      }, 402);
    }
  }
  const storedAcceptance = account ? await latestLegalAcceptance(env, principalForAccount(account)) : null;
  const legalLocale: LegalAcceptanceLocale = body.locale === "pt" ? "pt" : "en";
  const submittedEvidence = currentAppLegalEvidence(body, `checkout:${checkoutClaimHash}`);
  const legalEvidence = isCurrentLegalAcceptance(storedAcceptance)
    ? storedAcceptance
    : submittedEvidence?.locale === legalLocale ? submittedEvidence : null;
  if (!legalEvidence) return legalAcceptanceRequiredResponse(400);
  const legalAcceptedAt = legalEvidence.acceptedAt || now.toISOString();
  const legalSource = isCurrentLegalAcceptance(storedAcceptance) ? "account" : "app";
  const params = new URLSearchParams({
    allow_promotion_codes: "true",
    cancel_url: `${origin}/pricing`,
    integration_identifier: `pinar_web_${randomLetters()}`,
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    "metadata[pinar_acceptable_use_version]": CURRENT_LEGAL_VERSION,
    "metadata[pinar_checkout_claim_hash]": checkoutClaimHash,
    "metadata[pinar_legal_acceptance_source]": legalSource,
    "metadata[pinar_legal_accepted_at]": legalAcceptedAt,
    "metadata[pinar_locale]": legalEvidence.locale,
    "metadata[pinar_offer]": offer,
    "metadata[pinar_privacy_version]": CURRENT_LEGAL_VERSION,
    "metadata[pinar_terms_version]": CURRENT_LEGAL_VERSION,
    mode: subscription ? "subscription" : "payment",
    success_url: `${origin}/success?session_id={CHECKOUT_SESSION_ID}&claim=${encodeURIComponent(checkoutClaim)}`,
  });
  const email = normalizeEmail(stringValue(body, "email"));
  if (account) {
    params.set("client_reference_id", account.id);
    params.set("metadata[pinar_user_id]", account.id);
  }
  if (subscription) {
    params.set("subscription_data[metadata][pinar_offer]", offer);
    if (account) params.set("subscription_data[metadata][pinar_user_id]", account.id);
  }
  if (account?.stripeCustomerId) params.set("customer", account.stripeCustomerId);
  else {
    if (isEmail(email)) params.set("customer_email", email);
    if (!subscription) params.set("customer_creation", "always");
  }

  let response: Response;
  try {
    response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      body: params,
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        "Idempotency-Key": `pinar:checkout:${offer}:${requestId}`,
        "Stripe-Version": "2026-07-29.dahlia",
      },
      method: "POST",
    });
  } catch {
    return json({ error: "Checkout unavailable" }, 503);
  }
  const data = await readJson(response);
  if (!response.ok) {
    const error = isRecord(data.error) ? stringValue(data.error, "message") : "";
    return json({ error: error || "Checkout failed" }, 400);
  }
  const checkoutUrl = stringValue(data, "url");
  return json({ offer, ok: true, url: checkoutUrl });
}

async function createPortal(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal || principal.kind !== "account") return json({ error: "Unauthorized" }, 401);
  const account = await findAccountById(env, principal.id);
  if (!account?.stripeCustomerId) return json({ error: "No Stripe customer found" }, 404);
  if (!env.STRIPE_SECRET_KEY) return json({ error: "STRIPE_SECRET_KEY not configured" }, 500);
  const origin = new URL(request.url).origin;
  const response = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    body: new URLSearchParams({
      customer: account.stripeCustomerId,
      return_url: origin + "/app",
    }),
    headers: {
      Authorization: "Bearer " + env.STRIPE_SECRET_KEY,
      "Stripe-Version": "2026-07-29.dahlia",
    },
    method: "POST",
  });
  const data = await readJson(response);
  if (!response.ok) {
    const error = isRecord(data.error) ? stringValue(data.error, "message") : "";
    return json({ error: error || "Portal session failed" }, 400);
  }
  return json({ ok: true, url: stringValue(data, "url") });
}

interface UpsertStripeAccountInput {
  env: CloudEnv;
  plan: AccountPlan | null;
  session: Record<string, unknown>;
}

async function upsertStripeAccount(input: UpsertStripeAccountInput) {
  const { env, plan, session } = input;
  const customerId = stringValue(session, "customer");
  const customerDetails = isRecord(session.customer_details) ? session.customer_details : {};
  const email = normalizeEmail(
    stringValue(customerDetails, "email") || stringValue(session, "customer_email"),
  );
  if (!customerId || !isEmail(email)) return null;
  const metadata = isRecord(session.metadata) ? session.metadata : {};
  const referencedUserId = stringValue(metadata, "pinar_user_id") || stringValue(session, "client_reference_id");
  const subscriptionId = stringValue(session, "subscription");
  const now = currentDate().toISOString();
  const existing = referencedUserId
    ? await findAccountById(env, referencedUserId)
    : await findAccountByStripeCustomer(env, customerId) || await findAccountByEmail(env, email);
  if (env.DB) {
    if (existing) {
      const nextPlan = plan || existing.plan;
      const nextCustomerId = plan || !existing.stripeCustomerId
        ? customerId
        : existing.stripeCustomerId;
      await env.DB.prepare(
        "UPDATE users SET email = ?, plan = ?, ever_paid = 1, "
        + "billing_status = CASE WHEN ? IS NOT NULL THEN 'active' ELSE billing_status END, "
        + "stripe_customer_id = ?, stripe_subscription_id = COALESCE(NULLIF(?, ''), stripe_subscription_id), "
        + "ai_credit_refill_at = CASE WHEN ? = 'pro' THEN ai_credit_refill_at ELSE NULL END, "
        + "paid_eligibility_ended_at = CASE WHEN ? IS NOT NULL THEN NULL ELSE paid_eligibility_ended_at END, "
        + "updated_at = ? "
        + "WHERE id = ?",
      ).bind(email, nextPlan, plan, nextCustomerId, subscriptionId, nextPlan, plan, now, existing.id).run();
      return findAccountById(env, existing.id);
    }
    const trial = newAccountTrial(env);
    try {
      await env.DB.prepare(
        "INSERT INTO users "
        + "(id, email, plan, ever_paid, billing_status, stripe_customer_id, stripe_subscription_id, created_at, updated_at, "
        + "cloud_trial_started_at, cloud_trial_ends_at) "
        + "VALUES (?, ?, ?, 1, ?, ?, NULLIF(?, ''), ?, ?, ?, ?)",
      ).bind(
        "usr_" + generateNanoId(24),
        email,
        plan || "free",
        plan ? "active" : "canceled",
        customerId,
        subscriptionId,
        now,
        now,
        trial?.startedAt ?? null,
        trial?.endsAt ?? null,
      ).run();
    } catch {
      const concurrent = await findAccountByEmail(env, email);
      if (!concurrent) return null;
      await env.DB.prepare(
        "UPDATE users SET ever_paid = 1, stripe_customer_id = COALESCE(stripe_customer_id, ?), "
        + "updated_at = ? WHERE id = ?",
      ).bind(customerId, now, concurrent.id).run();
    }
    return findAccountByEmail(env, email);
  }
  let account = existing;
  if (!account) {
    const userId = "usr_" + generateNanoId(24);
    const trial = newAccountTrial(env);
    account = {
      aiCreditRefillAt: "",
      billingStatus: plan ? "active" : "canceled",
      cloudTrialEndsAt: trial?.endsAt ?? null,
      cloudTrialStartedAt: trial?.startedAt ?? null,
      complimentaryPro: complimentaryProUser(env, userId),
      email,
      everPaid: true,
      id: userId,
      paidEligibilityEndedAt: "",
      plan: plan || "free",
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
    };
    memoryAccounts.set(account.id, account);
  } else {
    account.everPaid = true;
    account.email = email;
    account.complimentaryPro = complimentaryProUser(env, account.id);
    if (plan) {
      account.billingStatus = "active";
      account.paidEligibilityEndedAt = "";
      account.plan = plan;
    }
    if (plan || !account.stripeCustomerId) account.stripeCustomerId = customerId;
    if (subscriptionId) account.stripeSubscriptionId = subscriptionId;
    if (account.plan !== "pro") account.aiCreditRefillAt = "";
  }
  return account;
}

type FulfillableCheckoutOffer = CheckoutOffer | "pro_month";

function offerFromCheckoutSession(session: Record<string, unknown>): FulfillableCheckoutOffer | null {
  const metadata = isRecord(session.metadata) ? session.metadata : {};
  if (metadata.pinar_offer === "pro_month") return "pro_month";
  if (metadata.pinar_offer !== undefined) return checkoutOffer(metadata.pinar_offer);
  return session.mode === "subscription" ? "pro_month" : null;
}

function checkoutIsPaid(session: Record<string, unknown>) {
  return session.payment_status === "paid" || session.payment_status === "no_payment_required";
}

function checkoutLegalEvidence(session: Record<string, unknown>): CheckoutLegalEvidence | null {
  const consent = isRecord(session.consent) ? session.consent : {};
  const metadata = isRecord(session.metadata) ? session.metadata : {};
  const acceptableUseVersion = stringValue(metadata, "pinar_acceptable_use_version");
  const acceptedAt = stringValue(metadata, "pinar_legal_accepted_at");
  const acceptedInPinar = (metadata.pinar_legal_acceptance_source === "app"
    || metadata.pinar_legal_acceptance_source === "account")
    && Number.isFinite(Date.parse(acceptedAt));
  const evidenceId = stringValue(session, "id");
  const locale = metadata.pinar_locale === "pt" ? "pt" : metadata.pinar_locale === "en" ? "en" : null;
  const privacyVersion = stringValue(metadata, "pinar_privacy_version");
  const termsVersion = stringValue(metadata, "pinar_terms_version");
  if ((consent.terms_of_service !== "accepted" && !acceptedInPinar)
    || !locale
    || !evidenceId
    || !LEGAL_VERSION_PATTERN.test(acceptableUseVersion)
    || !LEGAL_VERSION_PATTERN.test(privacyVersion)
    || !LEGAL_VERSION_PATTERN.test(termsVersion)) return null;
  return {
    acceptedAt: acceptedInPinar ? acceptedAt : undefined,
    acceptableUseVersion,
    evidenceId,
    locale,
    privacyVersion,
    termsVersion,
  };
}

function legalAcceptanceKey(ownerType: "account" | "installation", ownerId: string, termsVersion: string) {
  return `${ownerType}:${ownerId}:${termsVersion}`;
}

function currentAppLegalEvidence(
  body: Record<string, unknown>,
  evidenceId: string,
): CheckoutLegalEvidence | null {
  const acceptance = body.legalAcceptance;
  if (!isRecord(acceptance) || acceptance.accepted !== true) return null;
  const acceptableUseVersion = stringValue(acceptance, "acceptableUseVersion");
  const locale = acceptance.locale === "pt" ? "pt" : acceptance.locale === "en" ? "en" : null;
  const privacyVersion = stringValue(acceptance, "privacyVersion");
  const termsVersion = stringValue(acceptance, "termsVersion");
  if (!locale
    || acceptableUseVersion !== CURRENT_LEGAL_VERSION
    || privacyVersion !== CURRENT_LEGAL_VERSION
    || termsVersion !== CURRENT_LEGAL_VERSION) return null;
  return {
    acceptableUseVersion,
    evidenceId,
    locale,
    privacyVersion,
    termsVersion,
  };
}

function remoteFreeLegalEvidence(body: Record<string, unknown>, installationId: string) {
  return currentAppLegalEvidence(body, `remote-free:${installationId}:${CURRENT_LEGAL_VERSION}`);
}

function isCurrentLegalAcceptance(
  acceptance: LegalAcceptanceRecord | null | undefined,
): acceptance is LegalAcceptanceRecord {
  return acceptance?.termsVersion === CURRENT_LEGAL_VERSION
    && acceptance.privacyVersion === CURRENT_LEGAL_VERSION
    && acceptance.acceptableUseVersion === CURRENT_LEGAL_VERSION;
}

function legalAcceptanceRequiredResponse(status: number) {
  return json({
    acceptableUseUrl: "/legal/acceptable-use",
    code: "legal_acceptance_required",
    error: "Current legal acceptance is required",
    privacyUrl: "/legal/privacy",
    termsUrl: "/legal/terms",
    version: CURRENT_LEGAL_VERSION,
  }, status);
}

async function recordRemoteFreeLegalAcceptance(
  env: CloudEnv,
  installationId: string,
  evidence: CheckoutLegalEvidence,
) {
  const acceptedAt = currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO legal_acceptances "
      + "(id, owner_type, owner_id, terms_version, privacy_version, acceptable_use_version, "
      + "locale, source, evidence_id, accepted_at, created_at) "
      + "VALUES (?, 'installation', ?, ?, ?, ?, ?, 'remote_free', ?, ?, ?)",
    ).bind(
      `lga_${generateNanoId(24)}`,
      installationId,
      evidence.termsVersion,
      evidence.privacyVersion,
      evidence.acceptableUseVersion,
      evidence.locale,
      evidence.evidenceId,
      acceptedAt,
      acceptedAt,
    ).run();
    return legalAcceptanceFromRow(await env.DB.prepare(
      "SELECT owner_type, owner_id, terms_version, privacy_version, acceptable_use_version, "
      + "locale, source, evidence_id, accepted_at FROM legal_acceptances "
      + "WHERE owner_type = 'installation' AND owner_id = ? AND terms_version = ? LIMIT 1",
    ).bind(installationId, evidence.termsVersion).first());
  }
  const key = legalAcceptanceKey("installation", installationId, evidence.termsVersion);
  const existing = memoryLegalAcceptances.get(key);
  if (existing) return existing;
  const acceptance: LegalAcceptanceRecord = {
    ...evidence,
    acceptedAt,
    ownerId: installationId,
    ownerType: "installation",
    source: "remote_free",
  };
  memoryLegalAcceptances.set(key, acceptance);
  return acceptance;
}

async function recordAccountLegalAcceptance(
  env: CloudEnv,
  account: AccountRecord,
  evidence: CheckoutLegalEvidence,
  source: "account" | "checkout",
) {
  const acceptedAt = evidence.acceptedAt || currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO legal_acceptances "
      + "(id, owner_type, owner_id, terms_version, privacy_version, acceptable_use_version, "
      + "locale, source, evidence_id, accepted_at, created_at) "
      + "VALUES (?, 'account', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      `lga_${generateNanoId(24)}`,
      account.id,
      evidence.termsVersion,
      evidence.privacyVersion,
      evidence.acceptableUseVersion,
      evidence.locale,
      source,
      evidence.evidenceId,
      acceptedAt,
      acceptedAt,
    ).run();
    return legalAcceptanceFromRow(await env.DB.prepare(
      "SELECT owner_type, owner_id, terms_version, privacy_version, acceptable_use_version, "
      + "locale, source, evidence_id, accepted_at FROM legal_acceptances "
      + "WHERE owner_type = 'account' AND owner_id = ? AND terms_version = ? LIMIT 1",
    ).bind(account.id, evidence.termsVersion).first());
  }
  const key = legalAcceptanceKey("account", account.id, evidence.termsVersion);
  const existing = memoryLegalAcceptances.get(key);
  if (existing) return existing;
  const acceptance: LegalAcceptanceRecord = {
    ...evidence,
    acceptedAt,
    ownerId: account.id,
    ownerType: "account",
    source,
  };
  memoryLegalAcceptances.set(key, acceptance);
  return acceptance;
}

async function recordCheckoutLegalAcceptance(
  env: CloudEnv,
  account: AccountRecord,
  evidence: CheckoutLegalEvidence,
) {
  return recordAccountLegalAcceptance(env, account, evidence, "checkout");
}

async function latestLegalAcceptance(env: CloudEnv, principal: Principal) {
  if (env.DB) {
    return legalAcceptanceFromRow(await env.DB.prepare(
      "SELECT owner_type, owner_id, terms_version, privacy_version, acceptable_use_version, "
      + "locale, source, evidence_id, accepted_at FROM legal_acceptances "
      + "WHERE owner_type = ? AND owner_id = ? ORDER BY accepted_at DESC LIMIT 1",
    ).bind(principal.kind, principal.id).first());
  }
  return Array.from(memoryLegalAcceptances.values())
    .filter((acceptance) => acceptance.ownerType === principal.kind && acceptance.ownerId === principal.id)
    .sort((left, right) => right.acceptedAt.localeCompare(left.acceptedAt))[0] || null;
}

async function hasCurrentRemoteFreeLegalAcceptance(env: CloudEnv, installationId: string) {
  if (env.DB) {
    return Boolean(await env.DB.prepare(
      "SELECT id FROM legal_acceptances WHERE owner_type = 'installation' AND owner_id = ? "
      + "AND terms_version = ? AND privacy_version = ? AND acceptable_use_version = ? LIMIT 1",
    ).bind(
      installationId,
      CURRENT_LEGAL_VERSION,
      CURRENT_LEGAL_VERSION,
      CURRENT_LEGAL_VERSION,
    ).first());
  }
  const acceptance = memoryLegalAcceptances.get(
    legalAcceptanceKey("installation", installationId, CURRENT_LEGAL_VERSION),
  );
  return acceptance?.termsVersion === CURRENT_LEGAL_VERSION
    && acceptance.privacyVersion === CURRENT_LEGAL_VERSION
    && acceptance.acceptableUseVersion === CURRENT_LEGAL_VERSION;
}

async function fulfillCheckout(env: CloudEnv, session: Record<string, unknown>) {
  if (!checkoutIsPaid(session)) return null;
  const evidence = checkoutLegalEvidence(session);
  if (!evidence) return null;
  const offer = offerFromCheckoutSession(session);
  if (!offer) return null;
  const plan = offer === "pro_month" ? "pro" : planForOffer(offer);
  let account = await upsertStripeAccount({ env, plan, session });
  if (!account) return null;
  if (!await recordCheckoutLegalAcceptance(env, account, evidence)) return null;
  const sessionId = stringValue(session, "id");
  if (offer === "pro_month" || offer === "pro_year") {
    const subscriptionId = stringValue(session, "subscription");
    if (subscriptionId) {
      account = await applyStripeSubscriptionState(env, account.stripeCustomerId, subscriptionId) || account;
    }
    await ensureInitialProCredits(env, account);
    if (effectiveAccountPlan(account) === "pro" && (account.billingStatus === "active" || account.complimentaryPro)) {
      await preserveAccountSessions(env, account.id, "pro");
    }
  } else if (offer === "ai_credits_500" || offer === "ai_credits_1000") {
    if (!sessionId) return null;
    await grantAiCredits({
      credits: offer === "ai_credits_1000" ? LEGACY_PURCHASED_AI_CREDITS : PURCHASED_AI_CREDITS,
      env,
      expiresAt: addUtcYears(currentDate(), 1).toISOString(),
      ownerId: account.id,
      ownerType: "account",
      sourceId: `checkout:${sessionId}:ai`,
      sourceType: "purchase",
    });
  } else {
    if (!sessionId) return null;
    const startsAt = currentDate().toISOString();
    await grantStorage({
      byteCount: offer === "storage_1gb_12m"
        ? STORAGE_1GB_BYTES
        : offer === "storage_20gb_12m"
          ? LEGACY_STORAGE_20GB_BYTES
          : STORAGE_5GB_BYTES,
      env,
      expiresAt: addUtcYears(currentDate(), 1).toISOString(),
      sourceId: `checkout:${sessionId}:storage`,
      sourceType: offer,
      startsAt,
      userId: account.id,
    });
    await preserveAccountSessions(env, account.id);
  }
  return { account, offer };
}

async function completeCheckout(request: Request, env: CloudEnv) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") || "";
  const checkoutClaim = url.searchParams.get("claim") || "";
  if (!sessionId || !REQUEST_ID_PATTERN.test(checkoutClaim) || !env.STRIPE_SECRET_KEY) {
    return json({ error: "Checkout session unavailable" }, 400);
  }
  const response = await fetch(
    "https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(sessionId),
    {
      headers: {
        Authorization: "Bearer " + env.STRIPE_SECRET_KEY,
        "Stripe-Version": "2026-07-29.dahlia",
      },
    },
  );
  const session = await readJson(response);
  if (!response.ok || session.status !== "complete" || !checkoutIsPaid(session)) {
    return json({ error: "Checkout session unavailable" }, 400);
  }
  const metadata = isRecord(session.metadata) ? session.metadata : {};
  const expectedClaimHash = stringValue(metadata, "pinar_checkout_claim_hash");
  const checkoutClaimHash = await hashCredential(checkoutClaim);
  if (!expectedClaimHash || !timingSafeEqual(checkoutClaimHash, expectedClaimHash)) {
    return json({ error: "Checkout session unavailable" }, 400);
  }
  const fulfilled = await fulfillCheckout(env, session);
  if (!fulfilled) return json({ error: "Checkout activation unavailable" }, 503);
  const issued = await issueWebSession(env, principalForAccount(fulfilled.account));
  return json({
    account: accountAuthSession(fulfilled.account),
    offer: fulfilled.offer,
    ok: true,
  }, 200, {
    "Cache-Control": "no-store",
    "Set-Cookie": webSessionCookie(issued.token, 30 * 24 * 60 * 60),
  });
}

async function hmacHex(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyStripeWebhook(
  body: string,
  signatureHeader: string,
  secret: string,
) {
  const entries = signatureHeader.split(",").map((entry) => entry.trim().split("=", 2));
  const timestamp = entries.find(([key]) => key === "t")?.[1] || "";
  const signatures = entries.filter(([key]) => key === "v1").map(([, value]) => value || "");
  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber)) return false;
  if (Math.abs(Math.floor(currentDate().getTime() / 1000) - timestampNumber) > 300) return false;
  const expected = await hmacHex(secret, timestamp + "." + body);
  return signatures.some((signature) => timingSafeEqual(signature, expected));
}

interface RecordStripeSubscriptionStateInput {
  customerId: string;
  env: CloudEnv;
  eventCreated: number;
  eventId: string;
  status: StripeSubscriptionStatus;
  subscriptionId: string;
}

async function recordStripeSubscriptionState(input: RecordStripeSubscriptionStateInput) {
  const { customerId, env, eventCreated, eventId, status, subscriptionId } = input;
  const updatedAt = currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(UPSERT_STRIPE_SUBSCRIPTION_STATE_SQL)
      .bind(subscriptionId, customerId, status, eventCreated, eventId, updatedAt).run();
    return;
  }
  const existing = memoryStripeSubscriptionStates.get(subscriptionId);
  if (stripeSubscriptionStateShouldReplace(existing, { eventCreated, status })) {
    memoryStripeSubscriptionStates.set(subscriptionId, {
      customerId,
      eventCreated,
      eventId,
      status,
      subscriptionId,
    });
  }
}

async function applyPaidRetentionTransition(env: CloudEnv, account: AccountRecord) {
  if (effectiveAccountPlan(account) === "pro" && (account.billingStatus === "active" || account.complimentaryPro)) {
    if (env.DB) {
      await env.DB.prepare("UPDATE users SET paid_eligibility_ended_at = NULL WHERE id = ?")
        .bind(account.id).run();
    }
    account.paidEligibilityEndedAt = "";
    await preserveAccountSessions(env, account.id, "pro");
    return;
  }
  const eligibilityEndedAt = account.paidEligibilityEndedAt || currentDate().toISOString();
  const retentionExpiresAt = paidRetentionExpiresAt(eligibilityEndedAt);
  if (!retentionExpiresAt) return;
  if (env.DB) {
    await env.DB.prepare(
      "UPDATE users SET paid_eligibility_ended_at = COALESCE(paid_eligibility_ended_at, ?) WHERE id = ?",
    ).bind(eligibilityEndedAt, account.id).run();
    await env.DB.prepare(
      "UPDATE sessions SET retention_expires_at = COALESCE(retention_expires_at, ?) "
      + "WHERE user_id = ? AND plan = 'pro'",
    ).bind(retentionExpiresAt, account.id).run();
  } else {
    account.paidEligibilityEndedAt = eligibilityEndedAt;
    for (const session of memorySessions.values()) {
      if (session.userId === account.id && session.plan === "pro") {
        memorySessionRetentionExpiresAt.set(session.id, retentionExpiresAt);
      }
    }
  }
}

async function applyStripeSubscriptionState(env: CloudEnv, customerId: string, subscriptionId: string) {
  const account = await findAccountByStripeCustomer(env, customerId);
  if (!account || (account.stripeSubscriptionId && account.stripeSubscriptionId !== subscriptionId)) {
    return account;
  }
  if (env.DB) {
    await env.DB.prepare(APPLY_STRIPE_SUBSCRIPTION_STATE_SQL).bind(
      subscriptionId,
      subscriptionId,
      subscriptionId,
      currentDate().toISOString(),
      customerId,
      subscriptionId,
      subscriptionId,
    ).run();
  } else {
    const state = memoryStripeSubscriptionStates.get(subscriptionId);
    if (!state || state.customerId !== customerId) return account;
    account.billingStatus = state.status;
    account.everPaid = true;
    account.plan = state.status === "active" ? "pro" : "free";
    account.stripeSubscriptionId ||= subscriptionId;
  }
  const updated = await findAccountById(env, account.id);
  if (!updated) return null;
  await applyPaidRetentionTransition(env, updated);
  await ensureInitialProCredits(env, updated);
  return updated;
}

async function handleWebhook(request: Request, env: CloudEnv) {
  if (!env.STRIPE_WEBHOOK_SECRET) return json({ error: "Webhook is not configured" }, 503);
  const body = await request.text();
  const signature = request.headers.get("stripe-signature") || "";
  if (!await verifyStripeWebhook(body, signature, env.STRIPE_WEBHOOK_SECRET)) {
    return json({ error: "Invalid webhook signature" }, 400);
  }
  let event: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) event = parsed;
  } catch {
    return json({ error: "Invalid webhook payload" }, 400);
  }
  const eventId = stringValue(event, "id");
  const eventType = stringValue(event, "type");
  if (!eventId || !eventType) return json({ error: "Invalid webhook event" }, 400);
  if (await stripeEventProcessed(env, eventId)) {
    return json({ duplicate: true, received: true });
  }
  const data = isRecord(event.data) && isRecord(event.data.object) ? event.data.object : {};
  if (eventType === "checkout.session.completed" || eventType === "checkout.session.async_payment_succeeded") {
    if (checkoutIsPaid(data) && !await fulfillCheckout(env, data)) {
      return json({ error: "Checkout fulfillment unavailable" }, 503);
    }
  } else if (eventType === "customer.subscription.deleted" || eventType === "customer.subscription.updated") {
    const customerId = stringValue(data, "customer");
    const eventCreated = numberValue(event, "created");
    const status = stripeSubscriptionStatus(eventType, stringValue(data, "status"));
    const subscriptionId = stringValue(data, "id");
    if (!customerId || eventCreated <= 0 || !status || !subscriptionId) {
      return json({ error: "Invalid subscription event" }, 400);
    }
    await recordStripeSubscriptionState({ customerId, env, eventCreated, eventId, status, subscriptionId });
    await applyStripeSubscriptionState(env, customerId, subscriptionId);
  }
  await recordStripeEvent(env, eventId, eventType);
  return json({ received: true });
}

async function assertSessionOwner(env: CloudEnv, id: string, principal: Principal) {
  if (env.DB) {
    const existing = await env.DB.prepare("SELECT user_id FROM sessions WHERE id = ?").bind(id).first();
    return !existing || existing.user_id === principal.id;
  }
  const existing = memorySessions.get(id);
  return !existing || existing.userId === principal.id;
}

// PIN-139: the claim of a client-chosen session id is a write, not a read.
// `assertSessionOwner` answers for the row that exists at that moment; two
// accounts can both pass it for a fresh id before either has one, and the
// capture upsert then handed the row — and the bucket key under it — to
// whoever wrote last. The claim inserts the row for the caller before any
// bucket effect (put, delete, orphan delete), so exactly one account can reach
// `shots/<id>.png` for a new id; the loser answers 409 and touches nothing.
//
// `claimed`: this call created the row. `owned`: the caller already had it (a
// repeat save or upload). `taken`: another account has it. In D1 the insert
// and the ownership question are one statement plus a read-back that the
// upsert below can never invalidate (it does not move a row to another
// account); without D1 the check and the set are one synchronous step.
type SessionClaim = "claimed" | "owned" | "taken";

async function claimSessionId(env: CloudEnv, id: string, userId: string): Promise<SessionClaim> {
  const createdAt = currentDate().toISOString();
  if (env.DB) {
    const result = await env.DB.prepare(
      "INSERT INTO sessions (id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
    ).bind(id, userId, createdAt).run();
    if (Number(result.meta?.changes ?? 0) > 0) return "claimed";
    const row = await env.DB.prepare("SELECT user_id FROM sessions WHERE id = ?").bind(id).first();
    return row && String(row.user_id) === userId ? "owned" : "taken";
  }
  const existing = memorySessions.get(id);
  if (!existing) {
    memorySessions.set(id, sessionFromRow({ created_at: createdAt, id, user_id: userId }));
    return "claimed";
  }
  return existing.userId === userId ? "owned" : "taken";
}

// PIN-137: the bucket object `shotObjectKey(X)` belongs to session `X` and to
// nothing else — the upload is its only writer and it always files it under
// the uploader's own gated session id. So a row owns its shot exactly when
// its `shot_id` is its own id, and every read, delete and shot URL is derived
// from that, never from a reference a row could point somewhere else. A
// legacy row whose `shot_id` names another session reads as having no
// screenshot; it is never followed to that other session's object.
//
// The stored shot and byte size of the owner's own row, when it exists: a
// metadata edit keeps both, so an edit can neither drop the shot the row owns
// nor change the size the server measured (PIN-137).
async function storedSessionShotState(env: CloudEnv, ownerId: string, sessionId: string) {
  if (env.DB) {
    const row = await env.DB.prepare("SELECT shot_id, byte_size FROM sessions WHERE id = ? AND user_id = ?")
      .bind(sessionId, ownerId).first();
    return row ? { byteSize: Number(row.byte_size || 0), shotId: String(row.shot_id || "") } : null;
  }
  const session = memorySessions.get(sessionId);
  if (!session || session.userId !== ownerId) return null;
  return { byteSize: Number(session.byteSize || 0), shotId: String(session.shotId || "") };
}

function projectFromRow(row: Record<string, unknown>): Project {
  return {
    createdAt: String(row.created_at || ""),
    id: String(row.id || ""),
    icon: isProjectIcon(row.icon)
      ? row.icon
      : row.is_protected
        ? PERSONAL_PROJECT_ICON
        : DEFAULT_PROJECT_ICON,
    isProtected: Boolean(row.is_protected),
    name: String(row.name || ""),
    ownerId: String(row.owner_id || ""),
    position: Number(row.position || 0),
    updatedAt: String(row.updated_at || ""),
  };
}

function collectionFromRow(row: Record<string, unknown>): Collection {
  return {
    createdAt: String(row.created_at || ""),
    id: String(row.id || ""),
    isProtected: Boolean(row.is_protected),
    name: String(row.name || ""),
    ownerId: String(row.owner_id || ""),
    parentId: typeof row.parent_id === "string" && row.parent_id ? row.parent_id : null,
    position: Number(row.position || 0),
    projectId: String(row.project_id || ""),
    updatedAt: String(row.updated_at || ""),
  };
}

function sortCollections(collections: Collection[]) {
  const byId = new Map(collections.map((collection) => [collection.id, collection]));
  const children = new Map<string | null, Collection[]>();
  for (const collection of collections) {
    const parentId = collection.parentId && byId.has(collection.parentId)
      ? collection.parentId
      : null;
    const siblings = children.get(parentId) || [];
    siblings.push(collection);
    children.set(parentId, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort((left, right) => left.position - right.position
      || left.createdAt.localeCompare(right.createdAt));
  }
  const result: Collection[] = [];
  const visited = new Set<string>();
  function visit(parentId: string | null) {
    for (const collection of children.get(parentId) || []) {
      if (visited.has(collection.id)) continue;
      visited.add(collection.id);
      result.push(collection);
      visit(collection.id);
    }
  }
  visit(null);
  for (const collection of collections) {
    if (!visited.has(collection.id)) result.push(collection);
  }
  return result;
}

function planCollectionPlacements(
  collections: Collection[],
  requested: Array<CollectionPlacement | string>,
) {
  if (requested.length !== collections.length) return null;
  const byId = new Map(collections.map((collection) => [collection.id, collection]));
  const seen = new Set<string>();
  const parentById = new Map<string, string | null>();
  for (const item of requested) {
    const id = typeof item === "string" ? item : item.id;
    const collection = byId.get(id);
    if (!collection || seen.has(id)) return null;
    seen.add(id);
    const parentId = typeof item === "string" ? collection.parentId : item.parentId;
    if (collection.isProtected && parentId) return null;
    if (parentId === id || (parentId && !byId.has(parentId))) return null;
    parentById.set(id, parentId);
  }
  for (const id of parentById.keys()) {
    const ancestors = new Set([id]);
    let parentId = parentById.get(id) || null;
    while (parentId) {
      if (ancestors.has(parentId)) return null;
      ancestors.add(parentId);
      parentId = parentById.get(parentId) || null;
    }
  }
  const positions = new Map<string | null, number>();
  return requested.map((item) => {
    const id = typeof item === "string" ? item : item.id;
    const parentId = parentById.get(id) || null;
    const position = positions.get(parentId) || 0;
    positions.set(parentId, position + 1);
    return { id, parentId, position };
  });
}

async function ensureDefaultDestination(env: CloudEnv, principal: Principal): Promise<CaptureDestination> {
  if (env.DB) {
    let project = await env.DB.prepare(
      "SELECT * FROM projects WHERE owner_id = ? AND is_protected = 1 LIMIT 1",
    ).bind(principal.id).first();
    const timestamp = new Date().toISOString();
    if (!project) {
      const projectId = generateNanoId();
      await env.DB.prepare(`
        INSERT INTO projects (id, owner_id, name, icon, position, is_protected, created_at, updated_at)
        VALUES (?, ?, 'Personal', ?, 0, 1, ?, ?)
      `).bind(projectId, principal.id, PERSONAL_PROJECT_ICON, timestamp, timestamp).run();
      project = await env.DB.prepare("SELECT * FROM projects WHERE id = ?").bind(projectId).first();
    }
    let collection = await env.DB.prepare(
      "SELECT * FROM collections WHERE owner_id = ? AND is_protected = 1 LIMIT 1",
    ).bind(principal.id).first();
    if (!collection) {
      const collectionId = generateNanoId();
      await env.DB.prepare(`
        INSERT INTO collections (
          id, project_id, owner_id, parent_id, name, position, is_protected, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, 'Inbox', 0, 1, ?, ?)
      `).bind(collectionId, String(project?.id || ""), principal.id, timestamp, timestamp).run();
      collection = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(collectionId).first();
    }
    if (!project || !collection) throw new Error("Default destination is unavailable");
    return { collectionId: String(collection.id), projectId: String(project.id) };
  }
  let project = Array.from(memoryProjects.values()).find(
    (item) => item.ownerId === principal.id && item.isProtected,
  );
  const timestamp = new Date().toISOString();
  if (!project) {
    project = {
      createdAt: timestamp,
      id: generateNanoId(),
      icon: PERSONAL_PROJECT_ICON,
      isProtected: true,
      name: "Personal",
      ownerId: principal.id,
      position: 0,
      updatedAt: timestamp,
    };
    memoryProjects.set(project.id, project);
  }
  let collection = Array.from(memoryCollections.values()).find(
    (item) => item.ownerId === principal.id && item.isProtected,
  );
  if (!collection) {
    collection = {
      createdAt: timestamp,
      id: generateNanoId(),
      isProtected: true,
      name: "Inbox",
      ownerId: principal.id,
      parentId: null,
      position: 0,
      projectId: project.id,
      updatedAt: timestamp,
    };
    memoryCollections.set(collection.id, collection);
  }
  return { collectionId: collection.id, projectId: project.id };
}

async function resolveDestination(
  env: CloudEnv,
  principal: Principal,
  collectionId: string,
): Promise<CaptureDestination> {
  const fallback = await ensureDefaultDestination(env, principal);
  if (!collectionId) return fallback;
  if (env.DB) {
    const collection = await env.DB.prepare(
      "SELECT id, project_id FROM collections WHERE id = ? AND owner_id = ?",
    ).bind(collectionId, principal.id).first();
    return collection
      ? { collectionId: String(collection.id), projectId: String(collection.project_id) }
      : fallback;
  }
  const collection = memoryCollections.get(collectionId);
  return collection?.ownerId === principal.id
    ? { collectionId: collection.id, projectId: collection.projectId }
    : fallback;
}

async function nextSessionPosition(env: CloudEnv, principal: Principal, collectionId: string) {
  if (env.DB) {
    const row = await env.DB.prepare(`
      SELECT COALESCE(MAX(position), -1) + 1 AS next_position
      FROM sessions WHERE user_id = ? AND collection_id = ?
    `).bind(principal.id, collectionId).first();
    return Number(row?.next_position || 0);
  }
  return Array.from(memorySessions.values()).reduce(
    (result, session) => session.userId === principal.id && session.collectionId === collectionId
      ? Math.max(result, Number(session.position) + 1 || 1)
      : result,
    0,
  );
}

async function listProjects(env: CloudEnv, principal: Principal) {
  await ensureDefaultDestination(env, principal);
  if (env.DB) {
    const result = await env.DB.prepare(
      "SELECT * FROM projects WHERE owner_id = ? ORDER BY position ASC, created_at ASC",
    ).bind(principal.id).all();
    return (result.results || []).map(projectFromRow);
  }
  return Array.from(memoryProjects.values())
    .filter((project) => project.ownerId === principal.id)
    .sort((left, right) => left.position - right.position);
}

async function listCollections(env: CloudEnv, principal: Principal, projectId: string) {
  await ensureDefaultDestination(env, principal);
  if (env.DB) {
    const result = await env.DB.prepare(`
      SELECT * FROM collections
      WHERE project_id = ? AND owner_id = ?
      ORDER BY position ASC, created_at ASC
    `).bind(projectId, principal.id).all();
    return sortCollections((result.results || []).map(collectionFromRow));
  }
  return sortCollections(Array.from(memoryCollections.values())
    .filter((collection) => collection.ownerId === principal.id && collection.projectId === projectId));
}

async function projectTree(env: CloudEnv, principal: Principal): Promise<ProjectTree> {
  const projects = await listProjects(env, principal);
  return {
    projects: await Promise.all(projects.map(async (project) => ({
      ...project,
      collections: await Promise.all((await listCollections(env, principal, project.id)).map(
        async (collection) => ({
          ...collection,
          sessions: await decorateCloudSessions(
            env,
            await listCollectionSessions(env, principal, collection.id),
          ),
        }),
      )),
    }))),
  };
}

async function createProject(
  env: CloudEnv,
  principal: Principal,
  name: string,
  icon: ProjectIcon,
  // The id a confirmed assistant proposal named before the write (#161).
  presetId?: string,
) {
  const projects = await listProjects(env, principal);
  const timestamp = new Date().toISOString();
  const project: Project = {
    createdAt: timestamp,
    id: presetId ?? generateNanoId(),
    icon,
    isProtected: false,
    name,
    ownerId: principal.id,
    position: projects.length,
    updatedAt: timestamp,
  };
  if (env.DB) {
    await env.DB.prepare(`
      INSERT INTO projects (id, owner_id, name, icon, position, is_protected, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?)
    `).bind(
      project.id,
      principal.id,
      name,
      icon,
      project.position,
      timestamp,
      timestamp,
    ).run();
  } else {
    memoryProjects.set(project.id, project);
  }
  return project;
}

async function createCollection(
  env: CloudEnv,
  principal: Principal,
  projectId: string,
  name: string,
  parentId: string | null,
  // The id a confirmed assistant proposal named before the write (#161).
  presetId?: string,
) {
  const project = (await listProjects(env, principal)).find((item) => item.id === projectId);
  if (!project) return null;
  const collections = await listCollections(env, principal, projectId);
  if (parentId && !collections.some((item) => item.id === parentId)) return null;
  const timestamp = new Date().toISOString();
  const collection: Collection = {
    createdAt: timestamp,
    id: presetId ?? generateNanoId(),
    isProtected: false,
    name,
    ownerId: principal.id,
    parentId,
    position: collections.filter((item) => item.parentId === parentId).length,
    projectId,
    updatedAt: timestamp,
  };
  if (env.DB) {
    await env.DB.prepare(`
      INSERT INTO collections (
        id, project_id, owner_id, parent_id, name, position, is_protected, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).bind(
      collection.id,
      projectId,
      principal.id,
      parentId,
      name,
      collection.position,
      timestamp,
      timestamp,
    ).run();
  } else {
    memoryCollections.set(collection.id, collection);
  }
  return collection;
}

function cloudImportStore(env: CloudEnv, principal: Principal): ImportStructureStore {
  const icon = (value: string): ProjectIcon => (isProjectIcon(value) ? value : DEFAULT_PROJECT_ICON);
  // Imported ids are derived from the owner (see importedId), so a conflict
  // means the row is not ours to touch: never update another account's row or
  // a protected one, and answer whether the row is now our own.
  const ownedRow = (row: Record<string, unknown> | null) =>
    Boolean(row) && String(row?.owner_id) === principal.id && Number(row?.is_protected) === 0;
  return {
    protectedDestination: () => ensureDefaultDestination(env, principal),
    async upsertCollection(collection) {
      if (env.DB) {
        await env.DB.prepare(`
          INSERT INTO collections (
            id, project_id, owner_id, parent_id, name, position, is_protected, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            project_id = excluded.project_id, parent_id = excluded.parent_id, name = excluded.name,
            position = excluded.position, updated_at = excluded.updated_at
          WHERE collections.owner_id = excluded.owner_id AND collections.is_protected = 0
        `).bind(
          collection.id, collection.projectId, principal.id, collection.parentId, collection.name,
          collection.position, collection.createdAt, collection.updatedAt,
        ).run();
        return ownedRow(await env.DB.prepare("SELECT owner_id, is_protected FROM collections WHERE id = ?").bind(collection.id).first());
      }
      const existing = memoryCollections.get(collection.id);
      if (existing && (existing.ownerId !== principal.id || existing.isProtected)) return false;
      memoryCollections.set(collection.id, { ...collection, isProtected: false, ownerId: principal.id });
      return true;
    },
    async upsertProject(project) {
      if (env.DB) {
        await env.DB.prepare(`
          INSERT INTO projects (id, owner_id, name, icon, position, is_protected, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 0, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name, icon = excluded.icon, position = excluded.position, updated_at = excluded.updated_at
          WHERE projects.owner_id = excluded.owner_id AND projects.is_protected = 0
        `).bind(
          project.id, principal.id, project.name, icon(project.icon), project.position, project.createdAt, project.updatedAt,
        ).run();
        return ownedRow(await env.DB.prepare("SELECT owner_id, is_protected FROM projects WHERE id = ?").bind(project.id).first());
      }
      const existing = memoryProjects.get(project.id);
      if (existing && (existing.ownerId !== principal.id || existing.isProtected)) return false;
      memoryProjects.set(project.id, { ...project, icon: icon(project.icon), isProtected: false, ownerId: principal.id });
      return true;
    },
  };
}

// The structure call carries the projects, collections and batches of an
// export plus the bare session ids; the sessions themselves follow one by one.
const MAX_IMPORT_STRUCTURE_BYTES = 8 * 1024 * 1024;
const IMPORTED_SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function importedSessionIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_IMPORTED_SESSIONS) return null;
  const ids = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !IMPORTED_SESSION_ID_PATTERN.test(item) || ids.has(item)) return null;
    ids.add(item);
  }
  return [...ids];
}

/**
 * Creates or updates the projects and collections of a Pinar local export
 * for the signed-in owner and answers the cloud id of every imported record.
 * Sessions follow through the existing idempotent /api/shots and /api/history
 * routes, using the returned id maps.
 */
async function importLocalStructure(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const trialDenied = await cloudTrialWriteResponse(env, principal);
  if (trialDenied) return trialDenied;
  const invalid = (error: string) => json({ code: "invalid_export", error }, 400);
  const declaredBytes = Number(request.headers.get("content-length") ?? 0);
  if (declaredBytes > MAX_IMPORT_STRUCTURE_BYTES) return json({ code: "invalid_export", error: "export structure too large" }, 413);
  const text = await request.text();
  if (text.length > MAX_IMPORT_STRUCTURE_BYTES) return json({ code: "invalid_export", error: "export structure too large" }, 413);
  let body: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) return invalid("invalid export");
    body = value;
  } catch {
    return invalid("invalid export");
  }
  // Sessions are not part of this call: refuse them before parsing anything.
  if (!Array.isArray(body.sessions) || body.sessions.length > 0) return invalid("sessions must be sent one by one");
  const sessionIds = importedSessionIds(body.sessionIds);
  if (!sessionIds) return invalid("invalid sessionIds");
  let manifest;
  try {
    manifest = parseLocalExportManifest(body);
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "invalid export");
  }
  try {
    const result = await importStructure(cloudImportStore(env, principal), principal.id, {
      batchIds: manifest.batches.map((batch) => batch.id),
      collections: manifest.collections,
      projects: manifest.projects,
      sessionIds,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof ImportStructureError) return json({ code: "invalid_export", error: error.message }, error.status);
    throw error;
  }
}

async function renameProject(
  env: CloudEnv,
  principal: Principal,
  id: string,
  name: string,
  icon?: ProjectIcon,
) {
  if (env.DB) {
    const timestamp = new Date().toISOString();
    if (icon) {
      await env.DB.prepare(
        "UPDATE projects SET name = ?, icon = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
      ).bind(name, icon, timestamp, id, principal.id).run();
    } else {
      await env.DB.prepare(
        "UPDATE projects SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
      ).bind(name, timestamp, id, principal.id).run();
    }
    const row = await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND owner_id = ?")
      .bind(id, principal.id).first();
    return row ? projectFromRow(row) : null;
  }
  const project = memoryProjects.get(id);
  if (!project || project.ownerId !== principal.id) return null;
  if (icon) project.icon = icon;
  project.name = name;
  project.updatedAt = new Date().toISOString();
  return project;
}

async function renameCollection(env: CloudEnv, principal: Principal, id: string, name: string) {
  if (env.DB) {
    const timestamp = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE collections SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
    ).bind(name, timestamp, id, principal.id).run();
    const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ? AND owner_id = ?")
      .bind(id, principal.id).first();
    return row ? collectionFromRow(row) : null;
  }
  const collection = memoryCollections.get(id);
  if (!collection || collection.ownerId !== principal.id) return null;
  collection.name = name;
  collection.updatedAt = new Date().toISOString();
  return collection;
}

async function reorderProjects(env: CloudEnv, principal: Principal, ids: string[]) {
  const timestamp = new Date().toISOString();
  if (env.DB) {
    await env.DB.batch(ids.map((id, position) => env.DB?.prepare(
      "UPDATE projects SET position = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
    ).bind(position, timestamp, id, principal.id)).filter((item): item is D1Statement => Boolean(item)));
  } else {
    ids.forEach((id, position) => {
      const project = memoryProjects.get(id);
      if (project?.ownerId === principal.id) project.position = position;
    });
  }
  return listProjects(env, principal);
}

async function reorderCollections(
  env: CloudEnv,
  principal: Principal,
  projectId: string,
  requested: Array<CollectionPlacement | string>,
) {
  const collections = await listCollections(env, principal, projectId);
  const placements = planCollectionPlacements(collections, requested);
  if (!placements) return null;
  const timestamp = new Date().toISOString();
  if (env.DB) {
    await env.DB.batch(placements.map(({ id, parentId, position }) => env.DB?.prepare(`
      UPDATE collections SET parent_id = ?, position = ?, updated_at = ?
      WHERE id = ? AND project_id = ? AND owner_id = ?
    `).bind(parentId, position, timestamp, id, projectId, principal.id)).filter(
      (item): item is D1Statement => Boolean(item),
    ));
  } else {
    placements.forEach(({ id, parentId, position }) => {
      const collection = memoryCollections.get(id);
      if (collection?.ownerId === principal.id && collection.projectId === projectId) {
        collection.parentId = parentId;
        collection.position = position;
        collection.updatedAt = timestamp;
      }
    });
  }
  return listCollections(env, principal, projectId);
}

async function moveSession(
  env: CloudEnv,
  principal: Principal,
  sessionId: string,
  collectionId: string,
) {
  const destination = env.DB
    ? await env.DB.prepare("SELECT id FROM collections WHERE id = ? AND owner_id = ?")
      .bind(collectionId, principal.id).first()
    : memoryCollections.get(collectionId)?.ownerId === principal.id;
  if (!destination) return null;
  const position = await nextSessionPosition(env, principal, collectionId);
  if (env.DB) {
    const existing = await env.DB.prepare("SELECT id FROM sessions WHERE id = ? AND user_id = ?")
      .bind(sessionId, principal.id).first();
    if (!existing) return null;
    // The session's batch claim follows the move in the same D1 batch (A36).
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE sessions SET collection_id = ?, position = ?, filed_by = NULL WHERE id = ? AND user_id = ?",
      ).bind(collectionId, position, sessionId, principal.id),
      env.DB.prepare(`
        UPDATE batches SET filing_collection_id = ?
        WHERE user_id = ? AND filing_collection_id IS NOT NULL
          AND id = (SELECT batch_id FROM sessions WHERE id = ? AND user_id = ?)
      `).bind(collectionId, principal.id, sessionId, principal.id),
    ]);
    const row = await env.DB.prepare("SELECT * FROM sessions WHERE id = ? AND user_id = ?")
      .bind(sessionId, principal.id).first();
    return row ? sessionFromRow(row) : null;
  }
  const session = memorySessions.get(sessionId);
  if (!session || session.userId !== principal.id) return null;
  session.collectionId = collectionId;
  delete session.filedBy;
  session.position = position;
  claimFollowsMemoryMove(principal, session, collectionId);
  return session;
}

// A36: a move is the batch's current destination. The claim of a moved
// session's batch, once a first capture made one, becomes the collection
// the session moved to; a batch without a claim keeps none. In D1 this runs
// in the move's own batch (moveSession, deleteCollectionContainer); this is
// the in-memory equivalent.
function claimFollowsMemoryMove(principal: Principal, session: Session, collectionId: string) {
  claimFollowsMemoryBatch(principal.id, cloudSessionBatchId(session), collectionId);
}

// The in-memory claim of `batchId` becomes `collectionId` when `ownerId`
// owns the batch and a first capture already claimed it.
function claimFollowsMemoryBatch(ownerId: string, batchId: string | null | undefined, collectionId: string) {
  const batch = batchId ? memoryBatches.get(batchId) : undefined;
  if (batch && batch.userId === ownerId && batch.filingCollectionId) batch.filingCollectionId = collectionId;
}

async function reorderSessionIds(
  env: CloudEnv,
  principal: Principal,
  collectionId: string,
  ids: string[],
) {
  if (env.DB) {
    await env.DB.batch(ids.map((id, position) => env.DB?.prepare(`
      UPDATE sessions SET position = ?
      WHERE id = ? AND collection_id = ? AND user_id = ?
    `).bind(position, id, collectionId, principal.id)).filter(
      (item): item is D1Statement => Boolean(item),
    ));
  } else {
    ids.forEach((id, position) => {
      const session = memorySessions.get(id);
      if (session?.userId === principal.id && session.collectionId === collectionId) {
        session.position = position;
      }
    });
  }
  return decorateCloudSessions(env, await listCollectionSessions(env, principal, collectionId));
}

async function deleteCollectionContainer(env: CloudEnv, principal: Principal, id: string) {
  const collection = env.DB
    ? await env.DB.prepare("SELECT * FROM collections WHERE id = ? AND owner_id = ?")
      .bind(id, principal.id).first()
    : memoryCollections.get(id);
  if (!collection || protectedValue(collection) || (!env.DB && (collection as Collection).ownerId !== principal.id)) return false;
  const current = env.DB
    ? collectionFromRow(collection as Record<string, unknown>)
    : collection as Collection;
  const collections = await listCollections(env, principal, current.projectId);
  const siblings = collections.filter((item) => item.parentId === current.parentId);
  const children = collections.filter((item) => item.parentId === id);
  const promoted = siblings.flatMap((item) => item.id === id ? children : [item]);
  const fallback = await ensureDefaultDestination(env, principal);
  const sessions = await listCollectionSessions(env, principal, id);
  if (env.DB) {
    const start = await nextSessionPosition(env, principal, fallback.collectionId);
    const timestamp = new Date().toISOString();
    // Exactly the sessions listed above go to the Inbox (#161): each move
    // takes its session only from this collection, and the batch aborts as
    // a changed state when one of them left it since (the move changed no
    // row) or another session entered it (it would be left behind).
    const db = env.DB;
    const sessionMoves = sessions.flatMap((session, index) => [
      db.prepare(`
        UPDATE sessions SET collection_id = ?, position = ?, filed_by = NULL WHERE id = ? AND user_id = ? AND collection_id = ?
      `).bind(fallback.collectionId, start + index, session.id, principal.id, id),
      stateChangedRowGuard(db),
    ]);
    const statements: D1Statement[] = [
      // The claims of the moved sessions' batches go to the Inbox with them
      // (A36), read before the sessions leave the collection.
      env.DB.prepare(`
        UPDATE batches SET filing_collection_id = ?
        WHERE user_id = ? AND filing_collection_id IS NOT NULL
          AND id IN (SELECT batch_id FROM sessions WHERE collection_id = ? AND user_id = ? AND batch_id IS NOT NULL)
      `).bind(fallback.collectionId, principal.id, id, principal.id),
      ...sessionMoves,
      db.prepare(`
        INSERT INTO assistant_effect_guards (ok) SELECT 2 WHERE EXISTS (SELECT 1 FROM sessions WHERE collection_id = ? AND user_id = ?)
      `).bind(id, principal.id),
      ...promoted.map((item, index) => env.DB?.prepare(`
        UPDATE collections SET parent_id = ?, position = ?, updated_at = ?
        WHERE id = ? AND owner_id = ?
      `).bind(current.parentId, index, timestamp, item.id, principal.id)).filter(
        (item): item is D1Statement => Boolean(item),
      ),
      env.DB.prepare("DELETE FROM collection_collaborators WHERE collection_id = ?").bind(id),
      env.DB.prepare("DELETE FROM collections WHERE id = ? AND owner_id = ?").bind(id, principal.id),
    ];
    try {
      await db.batch(statements);
    } catch (error) {
      // Its sessions changed since the listing: nothing was moved nor
      // deleted (REST 409, MCP not found).
      if (stateGuardAborted(error)) return false;
      throw error;
    }
  } else {
    let position = await nextSessionPosition(env, principal, fallback.collectionId);
    for (const session of sessions) {
      const stored = memorySessions.get(session.id) || session;
      stored.collectionId = fallback.collectionId;
      delete stored.filedBy;
      stored.position = position;
      position += 1;
      claimFollowsMemoryMove(principal, stored, fallback.collectionId);
    }
    const timestamp = new Date().toISOString();
    promoted.forEach((item, index) => {
      item.parentId = current.parentId;
      item.position = index;
      item.updatedAt = timestamp;
    });
    for (const [collabId, collab] of memoryCollectionCollaborators) {
      if (collab.collectionId === id) memoryCollectionCollaborators.delete(collabId);
    }
    memoryCollections.delete(id);
  }
  return true;
}

// Aborts its D1 batch when the statement before it changed no row (#161):
// its INSERT is refused by the CHECK of assistant_effect_guards, which never
// holds a row.
function changedRowGuard(db: D1Database): D1Statement {
  return db.prepare(CLOUD_CHANGED_ROW_GUARD_SQL);
}

// Whether a D1 batch was aborted by a guard on assistant_effect_guards.
function effectGuardAborted(error: unknown): boolean {
  return error instanceof Error && error.message.includes(CLOUD_EFFECT_GUARD);
}

// Aborts its D1 batch as a changed state when the statement before it
// changed no row (a row a concurrent change took away, #161).
function stateChangedRowGuard(db: D1Database): D1Statement {
  return db.prepare(CLOUD_STATE_CHANGED_ROW_GUARD_SQL);
}

// Whether a D1 batch was aborted by a changed state (assistant_state_guard).
function stateGuardAborted(error: unknown): boolean {
  return error instanceof Error && error.message.includes(CLOUD_STATE_GUARD);
}

async function deleteProjectContainer(env: CloudEnv, principal: Principal, id: string) {
  const project = env.DB
    ? await env.DB.prepare("SELECT * FROM projects WHERE id = ? AND owner_id = ?")
      .bind(id, principal.id).first()
    : memoryProjects.get(id);
  if (!project || protectedValue(project) || (!env.DB && (project as Project).ownerId !== principal.id)) return false;
  const collections = await listCollections(env, principal, id);
  if (env.DB) {
    // One D1 batch (#161): every session of the project's collections goes
    // to the Inbox (with its batch's claim, A36), then the collections, their
    // collaborators and the project go, all committed together or not at all.
    const fallback = await ensureDefaultDestination(env, principal);
    let position = await nextSessionPosition(env, principal, fallback.collectionId);
    const statements: D1Statement[] = [];
    const ids = collections.map((collection) => collection.id);
    const listed = ids.map(() => "?").join(", ");
    for (const collection of collections) {
      statements.push(env.DB.prepare(`
        UPDATE batches SET filing_collection_id = ?
        WHERE user_id = ? AND filing_collection_id IS NOT NULL
          AND id IN (SELECT batch_id FROM sessions WHERE collection_id = ? AND user_id = ? AND batch_id IS NOT NULL)
      `).bind(fallback.collectionId, principal.id, collection.id, principal.id));
      // Each listed session moves only from one of the project's listed
      // collections (#161): one moved out of the project since is not pulled
      // into the Inbox, and its move changing no row aborts the batch as a
      // changed state.
      for (const session of await listCollectionSessions(env, principal, collection.id)) {
        statements.push(
          env.DB.prepare(`
            UPDATE sessions SET collection_id = ?, position = ?, filed_by = NULL WHERE id = ? AND user_id = ? AND collection_id IN (${listed})
          `).bind(fallback.collectionId, position, session.id, principal.id, ...ids),
          stateChangedRowGuard(env.DB),
        );
        position += 1;
      }
    }
    // The sessions moved are exactly the ones listed: one that entered a
    // listed collection since would be left behind, so the batch aborts.
    if (ids.length > 0) {
      statements.push(env.DB.prepare(`
        INSERT INTO assistant_effect_guards (ok) SELECT 2 WHERE EXISTS (SELECT 1 FROM sessions WHERE user_id = ? AND collection_id IN (${listed}))
      `).bind(principal.id, ...ids));
    }
    // Only the collections listed above go (#161): the batch aborts when
    // the project gained another one since (the guard's CHECK refuses its row).
    statements.push(env.DB.prepare(`
      INSERT INTO assistant_effect_guards (ok) SELECT 0 WHERE EXISTS (
        SELECT 1 FROM collections WHERE project_id = ? AND owner_id = ?${ids.length > 0 ? ` AND id NOT IN (${listed})` : ""}
      )
    `).bind(id, principal.id, ...ids));
    if (ids.length > 0) {
      statements.push(
        // Children reference their parent: detach them before the deletes.
        env.DB.prepare(`UPDATE collections SET parent_id = NULL WHERE owner_id = ? AND id IN (${listed})`).bind(principal.id, ...ids),
        env.DB.prepare(`DELETE FROM collection_collaborators WHERE collection_id IN (${listed})`).bind(...ids),
        env.DB.prepare(`DELETE FROM collections WHERE owner_id = ? AND id IN (${listed})`).bind(principal.id, ...ids),
      );
    }
    statements.push(env.DB.prepare("DELETE FROM projects WHERE id = ? AND owner_id = ?").bind(id, principal.id));
    try {
      await env.DB.batch(statements);
    } catch (error) {
      // The project gained a collection, or its sessions changed, since the
      // listing: nothing was deleted (REST 409, MCP not found, as for a
      // protected project).
      if (effectGuardAborted(error) || stateGuardAborted(error)) return false;
      throw error;
    }
    return true;
  }
  for (const collection of collections) {
    await deleteCollectionContainer(env, principal, collection.id);
  }
  memoryProjects.delete(id);
  return true;
}

// The columns of a session row an upsert rewrites, without its place. The
// account is not one of them: a row never moves to another owner (PIN-139),
// and the upsert below writes only the row the account already has.
const SESSION_CONTENT_UPDATE = `url=excluded.url, title=excluded.title, shot_id=excluded.shot_id,
       shot_url=excluded.shot_url, pin_count=excluded.pin_count, pins_json=excluded.pins_json,
       created_at=excluded.created_at, plan=excluded.plan,
       is_permanent=excluded.is_permanent, byte_size=excluded.byte_size,
       include_screenshot=excluded.include_screenshot`;
// The session's place: its collection, position, batch and automatic-filing mark.
const SESSION_PLACEMENT_UPDATE = `collection_id=excluded.collection_id, position=excluded.position,
       batch_id=excluded.batch_id, filed_by=excluded.filed_by`;

// The session's content over the stored entry's place (the in-memory twin of
// keepPlacement): its collection, position and automatic-filing mark.
function withStoredPlacement(session: Session, stored: Session): Session {
  const next: Session = { ...session, collectionId: stored.collectionId, position: stored.position };
  if (stored.filedBy === "auto") next.filedBy = "auto";
  else delete next.filedBy;
  return next;
}

// Writes the whole row, `filedBy` included: an edit keeps the automatic-filing
// mark because it starts from the stored session; a new capture is marked by
// passing `filedBy: "auto"` on the session it saves.
//
// A36: every write of a batch session also moves the batch's claim, once a
// first capture made one, to the session's collection: the claim is the
// collection of the batch session written last, as the batch rule (A27)
// reads it. In D1 the claim's UPDATE runs in the upsert's own batch, for the
// session's owner only (`user_id`); without a batch, or without a claim, no
// claim is written. moveSession and deleteCollectionContainer update the
// claim on their own paths.
//
// `keepPlacement` is for edits of a stored session (its title, URL, pins or
// notes), which start from a read of the row: only the owner's existing row
// is updated (UPDATE … WHERE id AND user_id), with its content alone. It keeps
// the collection, position, batch and filing mark it has at the write, so a
// move that lands between that read and the write is not undone, and the
// claim is not touched (the place did not change); a row deleted since the
// read is not brought back. Only the capture writes (uploadShot, saveHistory,
// createMcpSession) place the session.
//
// Resolves to whether the row was written: always for a capture write, and
// for an edit only when the owner's row still existed. A row of another
// account is never written (PIN-139): the update keeps it where it is and
// reports false. The pin index mark and the open reviews follow a written row
// only.
export async function persistSession(
  env: CloudEnv,
  session: Session,
  batchId: string | null = null,
  options: { keepPlacement?: boolean } = {},
): Promise<boolean> {
  const capture = captureFromSession(session);
  const claimCollectionId = batchId && !options.keepPlacement ? session.collectionId || "" : "";
  let written = true;
  if (env.DB && options.keepPlacement) {
    const result = await env.DB.prepare(`
      UPDATE sessions SET url = ?, title = ?, shot_id = ?, shot_url = ?, pin_count = ?, pins_json = ?,
        created_at = ?, plan = ?, is_permanent = ?, byte_size = ?, include_screenshot = ?
      WHERE id = ? AND user_id = ?
    `).bind(
      session.page.url || "",
      session.page.title || "",
      session.shotId || "",
      session.shotUrl || "",
      capture.pins.length,
      encodeVisualCaptureJson(capture),
      session.createdAt,
      session.plan || "free",
      session.isPermanent ? 1 : 0,
      session.byteSize || 0,
      session.includeScreenshot === false ? 0 : 1,
      session.id,
      session.userId || "",
    ).run();
    written = Number(result.meta?.changes ?? 0) > 0;
  } else if (env.DB) {
    const update = `${SESSION_CONTENT_UPDATE},\n       ${SESSION_PLACEMENT_UPDATE}`;
    // PIN-139: the upsert never rewrites the account of a row another account
    // owns. It only claims a fresh id or updates the caller's own row, and a
    // lost race writes nothing (`changes` 0) instead of taking the row.
    const upsert = env.DB.prepare(
      `INSERT INTO sessions (
         id, url, title, shot_id, shot_url, pin_count, pins_json, created_at, user_id,
         plan, is_permanent, byte_size, collection_id, position, include_screenshot, batch_id, filed_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET ${update} WHERE sessions.user_id = excluded.user_id`,
    ).bind(
      session.id,
      session.page.url || "",
      session.page.title || "",
      session.shotId || "",
      session.shotUrl || "",
      capture.pins.length,
      encodeVisualCaptureJson(capture),
      session.createdAt,
      session.userId || "",
      session.plan || "free",
      session.isPermanent ? 1 : 0,
      session.byteSize || 0,
      session.collectionId || "",
      session.position || 0,
      session.includeScreenshot === false ? 0 : 1,
      batchId,
      session.filedBy === "auto" ? "auto" : null,
    );
    if (claimCollectionId) {
      const results = await env.DB.batch([
        upsert,
        env.DB.prepare(
          "UPDATE batches SET filing_collection_id = ? WHERE id = ? AND user_id = ? AND filing_collection_id IS NOT NULL",
        ).bind(claimCollectionId, batchId, session.userId || ""),
      ]) as Array<{ meta?: { changes?: number } }>;
      written = Number(results[0]?.meta?.changes ?? 0) > 0;
    } else {
      const result = await upsert.run();
      written = Number(result.meta?.changes ?? 0) > 0;
    }
  } else if (options.keepPlacement) {
    const stored = memorySessions.get(session.id);
    written = Boolean(stored && stored.userId === session.userId);
    if (stored && written) {
      memorySessions.set(session.id, withCloudBatchId(sessionFromCapture(capture, withStoredPlacement(session, stored)), cloudSessionBatchId(stored)));
    }
  } else {
    const stored = memorySessions.get(session.id);
    // PIN-139: the in-memory twin of the upsert's owner guard.
    if (stored && stored.userId !== (session.userId ?? null)) {
      written = false;
    } else {
      memorySessions.set(session.id, withCloudBatchId(sessionFromCapture(capture, session), batchId));
      if (claimCollectionId) claimFollowsMemoryBatch(session.userId || "", batchId, claimCollectionId);
    }
  }
  if (!written) return false;
  // Title, URL, notes or pins may have changed: the pin index of the session
  // is stale for its next pass (best effort, never fails the write).
  await markCloudPinIndexSessionStale(env, session.id);
  await ensureOpenPinReviews(env, session);
  return true;
}

function parseFilesJson(value: unknown) {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  try {
    const parsed = JSON.parse(typeof value === "string" ? value : "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function agentPinResultFromRow(row: Record<string, unknown>): AgentPinResult {
  const commit = String(row.commit_ref || "");
  const pullRequest = String(row.pull_request || "");
  const reason = String(row.reason || "");
  return {
    commit: commit || undefined,
    createdAt: String(row.created_at || ""),
    files: parseFilesJson(row.files_json),
    pinId: String(row.pin_id || ""),
    pullRequest: pullRequest || undefined,
    reason: reason || undefined,
    status: row.status as AgentPinResult["status"],
    summary: String(row.summary || ""),
  };
}

function agentExecutionFromParts(
  row: Record<string, unknown>,
  results: AgentPinResult[],
): AgentExecution {
  return presentAgentExecution({
    agent: row.agent as AgentExecution["agent"],
    captureId: String(row.capture_id || ""),
    createdAt: String(row.created_at || ""),
    id: String(row.id || ""),
    idempotencyKey: String(row.idempotency_key || ""),
    results,
  });
}

function deleteMemoryExecutionsForCapture(captureId: string, ownerId?: string) {
  for (const [id, stored] of memoryAgentExecutions) {
    if (stored.execution.captureId !== captureId) continue;
    if (ownerId && stored.ownerId !== ownerId) continue;
    memoryAgentExecutions.delete(id);
  }
}

async function listAgentExecutions(env: CloudEnv, captureId: string): Promise<AgentExecution[]> {
  if (env.DB) {
    const executions = await env.DB.prepare(
      "SELECT * FROM agent_executions WHERE capture_id = ? ORDER BY created_at ASC",
    ).bind(captureId).all();
    const rows = executions.results || [];
    const result = [];
    for (const row of rows) {
      const pins = await env.DB.prepare(
        "SELECT * FROM agent_pin_results WHERE execution_id = ? ORDER BY pin_id ASC",
      ).bind(String(row.id || "")).all();
      result.push(agentExecutionFromParts(row, (pins.results || []).map(agentPinResultFromRow)));
    }
    return result;
  }
  return Array.from(memoryAgentExecutions.values())
    .filter((item) => item.execution.captureId === captureId)
    .sort((left, right) => left.execution.createdAt.localeCompare(right.execution.createdAt))
    .map((item) => presentAgentExecution(item.execution));
}

async function mapCloudBatch<T, R>(items: T[], worker: (item: T) => Promise<R>, concurrency = 8): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function consume() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => consume()));
  return results;
}

async function persistAgentExecution(
  env: CloudEnv,
  principal: Principal,
  draft: ReturnType<typeof parseAgentExecutionInput>,
) {
  const timestamp = currentDate().toISOString();
  if (env.DB) {
    const existing = await env.DB.prepare(
      "SELECT * FROM agent_executions WHERE owner_id = ? AND idempotency_key = ?",
    ).bind(principal.id, draft.idempotencyKey).first();
    if (existing) {
      if (String(existing.payload_hash || "") !== draft.fingerprint) {
        throw new AgentResultError("idempotency_conflict");
      }
      const pins = await env.DB.prepare(
        "SELECT * FROM agent_pin_results WHERE execution_id = ? ORDER BY pin_id ASC",
      ).bind(String(existing.id || "")).all();
      return {
        created: false,
        execution: agentExecutionFromParts(existing, (pins.results || []).map(agentPinResultFromRow)),
      };
    }
    const id = generateNanoId();
    const statements = [
      env.DB.prepare(`
        INSERT INTO agent_executions (
          id, idempotency_key, capture_id, agent, created_at, owner_id, payload_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id,
        draft.idempotencyKey,
        draft.captureId,
        draft.agent,
        timestamp,
        principal.id,
        draft.fingerprint,
      ),
      ...draft.results.map((result) => env.DB?.prepare(`
        INSERT INTO agent_pin_results (
          id, execution_id, pin_id, status, summary, reason, files_json, commit_ref, pull_request, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        generateNanoId(),
        id,
        result.pinId,
        result.status,
        result.summary,
        result.reason || null,
        JSON.stringify(result.files),
        result.commit || null,
        result.pullRequest || null,
        timestamp,
      )),
    ].filter((item): item is D1Statement => Boolean(item));
    try {
      await env.DB.batch(statements);
    } catch {
      const raced = await env.DB.prepare(
        "SELECT * FROM agent_executions WHERE owner_id = ? AND idempotency_key = ?",
      ).bind(principal.id, draft.idempotencyKey).first();
      if (raced && String(raced.payload_hash || "") === draft.fingerprint) {
        const pins = await env.DB.prepare(
          "SELECT * FROM agent_pin_results WHERE execution_id = ? ORDER BY pin_id ASC",
        ).bind(String(raced.id || "")).all();
        return {
          created: false,
          execution: agentExecutionFromParts(raced, (pins.results || []).map(agentPinResultFromRow)),
        };
      }
      if (raced) throw new AgentResultError("idempotency_conflict");
      throw new AgentResultError("invalid_payload");
    }
    const executions = await listAgentExecutions(env, draft.captureId);
    const execution = executions.find((item) => item.id === id);
    if (!execution) throw new AgentResultError("invalid_payload");
    return { created: true, execution };
  }
  for (const stored of memoryAgentExecutions.values()) {
    if (stored.ownerId !== principal.id || stored.execution.idempotencyKey !== draft.idempotencyKey) continue;
    if (stored.payloadHash !== draft.fingerprint) throw new AgentResultError("idempotency_conflict");
    return { created: false, execution: presentAgentExecution(stored.execution) };
  }
  const execution = presentAgentExecution({
    agent: draft.agent,
    captureId: draft.captureId,
    createdAt: timestamp,
    id: generateNanoId(),
    idempotencyKey: draft.idempotencyKey,
    results: draft.results.map((result) => ({ ...result, createdAt: timestamp })),
  });
  memoryAgentExecutions.set(execution.id, {
    execution,
    ownerId: principal.id,
    payloadHash: draft.fingerprint,
  });
  return { created: true, execution };
}

function pinReviewKey(captureId: string, pinId: string) {
  return `${captureId}:${pinId}`;
}

function presentPinReview(
  pinId: string,
  status: PinReviewStatus,
  updatedAt: string,
  timeline: PinReviewEvent[],
): PinReview {
  return { actions: humanActionsForStatus(status), pinId, status, timeline, updatedAt };
}

function reviewEventFromRow(row: Record<string, unknown>): PinReviewEvent {
  return {
    actorId: String(row.actor_id || ""),
    actorType: row.actor_type === "agent" ? "agent" : "human",
    createdAt: String(row.created_at || ""),
    executionId: String(row.execution_id || "") || undefined,
    fromStatus: isPinReviewStatus(row.from_status) ? row.from_status : "open",
    id: String(row.id || ""),
    origin: row.origin === "agent_result" ? "agent_result" : "human",
    pinId: String(row.pin_id || ""),
    toStatus: isPinReviewStatus(row.to_status) ? row.to_status : "open",
  };
}

async function ensureOpenPinReviews(env: CloudEnv, session: Session) {
  const timestamp = currentDate().toISOString();
  const pinIds = [...pinIdsFromPins(session.pins)];
  if (!pinIds.length) return;
  if (env.DB) {
    await env.DB.batch(pinIds.map((pinId) => env.DB!.prepare(`
      INSERT INTO pin_reviews (capture_id, pin_id, status, updated_at, last_execution_id)
      VALUES (?, ?, 'open', ?, NULL)
      ON CONFLICT(capture_id, pin_id) DO NOTHING
    `).bind(session.id, pinId, timestamp)));
    return;
  }
  for (const pinId of pinIds) {
    const key = pinReviewKey(session.id, pinId);
    if (!memoryPinReviews.has(key)) {
      memoryPinReviews.set(key, { lastExecutionId: null, status: "open", updatedAt: timestamp });
    }
  }
}

async function reviewCountsForSession(env: CloudEnv, session: Session) {
  const pinIds = pinIdsFromPins(session.pins);
  if (env.DB) {
    const rows = await env.DB.prepare("SELECT pin_id, status FROM pin_reviews WHERE capture_id = ?")
      .bind(session.id).all();
    return countPinReviews(pinIds, new Map(
      (rows.results || []).map((row) => [
        String(row.pin_id || ""),
        isPinReviewStatus(row.status) ? row.status : "open",
      ]),
    ));
  }
  const map = new Map<string, PinReviewStatus>();
  for (const pinId of pinIds) {
    const stored = memoryPinReviews.get(pinReviewKey(session.id, pinId));
    if (stored) map.set(pinId, stored.status);
  }
  return countPinReviews(pinIds, map);
}

export async function decorateCloudSession(env: CloudEnv, session: Session): Promise<CloudSession> {
  return {
    ...session,
    batchId: cloudSessionBatchId(session),
    reviewCounts: await reviewCountsForSession(env, session),
  };
}

async function decorateCloudSessions(env: CloudEnv, sessions: Session[]) {
  return Promise.all(sessions.map((session) => decorateCloudSession(env, session)));
}

async function listPinReviews(env: CloudEnv, captureId: string): Promise<PinReview[]> {
  // This is an internal helper - fetch session directly without share token requirement
  if (!SESSION_ID_PATTERN.test(captureId)) return [];
  let session: Session | null = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT * FROM sessions WHERE id = ?").bind(captureId).first();
      session = row ? sessionFromRow(row) : null;
    } catch {
      return [];
    }
  } else {
    session = memorySessions.get(captureId) || null;
  }
  if (!session) return [];
  const pinIds = [...pinIdsFromPins(session.pins)];
  if (env.DB) {
    const reviewRows = await env.DB.prepare("SELECT * FROM pin_reviews WHERE capture_id = ?").bind(captureId).all();
    const eventRows = await env.DB.prepare(
      "SELECT * FROM pin_review_events WHERE capture_id = ? ORDER BY created_at ASC",
    ).bind(captureId).all();
    const byPin = new Map((reviewRows.results || []).map((row) => [String(row.pin_id || ""), row]));
    const events = (eventRows.results || []).map(reviewEventFromRow);
    return pinIds.map((pinId) => {
      const row = byPin.get(pinId);
      return presentPinReview(
        pinId,
        isPinReviewStatus(row?.status) ? row.status : "open",
        String(row?.updated_at || ""),
        events.filter((event) => event.pinId === pinId),
      );
    });
  }
  return pinIds.map((pinId) => {
    const stored = memoryPinReviews.get(pinReviewKey(captureId, pinId));
    return presentPinReview(
      pinId,
      stored?.status || "open",
      stored?.updatedAt || "",
      memoryPinReviewEvents
        .filter((event) => event.captureId === captureId && event.pinId === pinId)
        .map(({ captureId: _captureId, ...event }) => event),
    );
  });
}

async function applyCloudPinReview(
  env: CloudEnv,
  session: Session,
  pinId: string,
  action: "accept" | "reopen" | "agent_changed",
  actor: { actorId: string; actorType: "agent" | "human"; executionId?: string; origin: "agent_result" | "human" },
) {
  if (!pinIdsFromPins(session.pins).has(pinId)) throw new PinReviewError("pin_not_found");
  await ensureOpenPinReviews(env, session);
  const timestamp = currentDate().toISOString();
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM pin_reviews WHERE capture_id = ? AND pin_id = ?")
      .bind(session.id, pinId).first();
    if (!row) throw new PinReviewError("pin_not_found");
    const current = isPinReviewStatus(row.status) ? row.status : "open";
    if (
      action === "agent_changed"
      && actor.executionId
      && String(row.last_execution_id || "") === actor.executionId
      && current === "correction_ready"
    ) {
      const reviews = await listPinReviews(env, session.id);
      return { changed: false, review: reviews.find((item) => item.pinId === pinId) };
    }
    const transition = resolvePinReviewTransition(current, action);
    if (transition.changed) {
      // The event and the move from the status read commit together: when a
      // concurrent review moved the pin first, the CAS changes no row, the
      // guard aborts the batch (the event goes with it), and the caller gets
      // invalid_transition (REST 409, MCP CONFLICT), as for any transition
      // the current status refuses (#161).
      try {
        await env.DB.batch([
          env.DB.prepare(`
            INSERT INTO pin_review_events (
              id, capture_id, pin_id, actor_type, actor_id, origin, from_status, to_status, execution_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            generateNanoId(),
            session.id,
            pinId,
            actor.actorType,
            actor.actorId,
            actor.origin,
            current,
            transition.next,
            actor.executionId || null,
            timestamp,
          ),
          env.DB.prepare(`
            UPDATE pin_reviews SET status = ?, updated_at = ?, last_execution_id = COALESCE(?, last_execution_id)
            WHERE capture_id = ? AND pin_id = ? AND status = ?
          `).bind(transition.next, timestamp, actor.executionId || null, session.id, pinId, current),
          changedRowGuard(env.DB),
        ]);
      } catch (error) {
        if (effectGuardAborted(error)) throw new PinReviewError("invalid_transition");
        throw error;
      }
    } else if (actor.executionId) {
      await env.DB.prepare("UPDATE pin_reviews SET last_execution_id = ? WHERE capture_id = ? AND pin_id = ?")
        .bind(actor.executionId, session.id, pinId).run();
    }
    const reviews = await listPinReviews(env, session.id);
    return { changed: transition.changed, review: reviews.find((item) => item.pinId === pinId) };
  }
  const key = pinReviewKey(session.id, pinId);
  const stored = memoryPinReviews.get(key);
  if (!stored) throw new PinReviewError("pin_not_found");
  if (
    action === "agent_changed"
    && actor.executionId
    && stored.lastExecutionId === actor.executionId
    && stored.status === "correction_ready"
  ) {
    const reviews = await listPinReviews(env, session.id);
    return { changed: false, review: reviews.find((item) => item.pinId === pinId) };
  }
  const transition = resolvePinReviewTransition(stored.status, action);
  if (transition.changed) {
    memoryPinReviewEvents.push({
      actorId: actor.actorId,
      actorType: actor.actorType,
      captureId: session.id,
      createdAt: timestamp,
      executionId: actor.executionId,
      fromStatus: stored.status,
      id: generateNanoId(),
      origin: actor.origin,
      pinId,
      toStatus: transition.next,
    });
    stored.status = transition.next;
    stored.updatedAt = timestamp;
  }
  if (actor.executionId) stored.lastExecutionId = actor.executionId;
  const reviews = await listPinReviews(env, session.id);
  return { changed: transition.changed, review: reviews.find((item) => item.pinId === pinId) };
}

async function applyChangedAgentResults(env: CloudEnv, session: Session, execution: AgentExecution) {
  for (const result of execution.results) {
    if (result.status !== "changed") continue;
    try {
      await applyCloudPinReview(env, session, result.pinId, "agent_changed", {
        actorId: execution.agent,
        actorType: "agent",
        executionId: execution.id,
        origin: "agent_result",
      });
    } catch (error) {
      if (error instanceof PinReviewError && error.code === "invalid_transition") continue;
      throw error;
    }
  }
}

function deleteMemoryReviewsForCapture(captureId: string) {
  for (const key of [...memoryPinReviews.keys()]) {
    if (key.startsWith(`${captureId}:`)) memoryPinReviews.delete(key);
  }
  for (let index = memoryPinReviewEvents.length - 1; index >= 0; index -= 1) {
    if (memoryPinReviewEvents[index]?.captureId === captureId) memoryPinReviewEvents.splice(index, 1);
  }
  for (let index = memoryPinComments.length - 1; index >= 0; index -= 1) {
    if (memoryPinComments[index]?.captureId === captureId) memoryPinComments.splice(index, 1);
  }
}

function commentFromRow(row: Record<string, unknown>): PinComment {
  return {
    actorId: String(row.actor_id || ""),
    actorLabel: String(row.actor_label || ""),
    actorType: row.actor_type === "agent" ? "agent" : "human",
    body: String(row.body || ""),
    captureId: String(row.capture_id || ""),
    createdAt: String(row.created_at || ""),
    id: String(row.id || ""),
    pinId: String(row.pin_id || ""),
  };
}

async function listPinComments(env: CloudEnv, captureId: string): Promise<PinComment[]> {
  if (env.DB) {
    const rows = await env.DB.prepare(
      "SELECT * FROM pin_comments WHERE capture_id = ? ORDER BY created_at ASC, rowid ASC",
    ).bind(captureId).all();
    return (rows.results || []).map(commentFromRow);
  }
  return memoryPinComments
    .filter((comment) => comment.captureId === captureId)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

async function insertPinComment(
  env: CloudEnv,
  session: Session,
  pinId: string,
  actor: { actorId: string; actorLabel: string; actorType: PinComment["actorType"] },
  body: string,
  // The id a confirmed assistant proposal named before the write (#161).
  presetId?: string,
): Promise<PinComment> {
  if (!pinIdsFromPins(session.pins).has(pinId)) throw new PinReviewError("pin_not_found");
  const comment: PinComment = {
    actorId: actor.actorId,
    actorLabel: actor.actorLabel,
    actorType: actor.actorType,
    body,
    captureId: session.id,
    createdAt: currentDate().toISOString(),
    id: presetId ?? generateNanoId(),
    pinId,
  };
  if (env.DB) {
    await env.DB.prepare(`
      INSERT INTO pin_comments (
        id, capture_id, pin_id, actor_id, actor_label, actor_type, body, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      comment.id,
      comment.captureId,
      comment.pinId,
      comment.actorId,
      comment.actorLabel,
      comment.actorType,
      comment.body,
      comment.createdAt,
    ).run();
  } else {
    memoryPinComments.push(comment);
  }
  // A conversation comment is part of the pin document.
  await markCloudPinIndexSessionStale(env, session.id);
  return comment;
}

async function findPinComment(env: CloudEnv, captureId: string, commentId: string): Promise<PinComment | null> {
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT * FROM pin_comments WHERE id = ? AND capture_id = ?",
    ).bind(commentId, captureId).first();
    return row ? commentFromRow(row) : null;
  }
  return memoryPinComments.find((comment) => comment.id === commentId && comment.captureId === captureId) || null;
}

async function updatePinCommentBody(
  env: CloudEnv,
  captureId: string,
  pinId: string,
  commentId: string,
  body: string,
): Promise<PinComment | null> {
  if (env.DB) {
    const result = await env.DB.prepare(
      "UPDATE pin_comments SET body = ? WHERE id = ? AND capture_id = ? AND pin_id = ?",
    ).bind(body, commentId, captureId, pinId).run();
    if (Number(result.meta?.changes ?? 0) < 1) return null;
  } else {
    const comment = memoryPinComments.find(
      (item) => item.id === commentId && item.captureId === captureId && item.pinId === pinId,
    );
    if (!comment) return null;
    comment.body = body;
  }
  // A conversation comment is part of the pin document.
  await markCloudPinIndexSessionStale(env, captureId);
  return findPinComment(env, captureId, commentId);
}

async function deletePinComment(
  env: CloudEnv,
  captureId: string,
  pinId: string,
  commentId: string,
): Promise<boolean> {
  if (env.DB) {
    const result = await env.DB.prepare(
      "DELETE FROM pin_comments WHERE id = ? AND capture_id = ? AND pin_id = ?",
    ).bind(commentId, captureId, pinId).run();
    if (Number(result.meta?.changes ?? 0) < 1) return false;
  } else {
    const index = memoryPinComments.findIndex(
      (item) => item.id === commentId && item.captureId === captureId && item.pinId === pinId,
    );
    if (index < 0) return false;
    memoryPinComments.splice(index, 1);
  }
  await markCloudPinIndexSessionStale(env, captureId);
  return true;
}

async function reviewPin(request: Request, env: CloudEnv, captureId: string, pinId: string) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const session = await findAccessibleSession(env, principal, captureId);
  if (!session) {
    const suspended = await suspendedCollectionResponse(env, principal, captureId);
    if (suspended) return suspended;
    return json({ error: "Not found" }, 404);
  }
  const body = await readJson(request);
  if (!isPinReviewHumanAction(body.action)) {
    return json(pinReviewErrorBody(new PinReviewError("invalid_payload")), 400);
  }
  try {
    const saved = await applyCloudPinReview(env, session, pinId, body.action, {
      actorId: principal.id,
      actorType: "human",
      origin: "human",
    });
    return json({ ok: true, review: saved.review });
  } catch (error) {
    if (error instanceof PinReviewError) {
      return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    }
    throw error;
  }
}

async function publishAgentExecution(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const body = await readJson(request);
  const captureId = stringValue(body, "captureId");
  const session = await findOwnedSession(env, principal, captureId);
  if (!session) return json(agentResultErrorBody(new AgentResultError("capture_not_found")), 404);
  try {
    const draft = parseAgentExecutionInput(body, pinIdsFromPins(session.pins));
    const saved = await persistAgentExecution(env, principal, draft);
    await applyChangedAgentResults(env, session, saved.execution);
    return json({ created: saved.created, execution: saved.execution, ok: true }, saved.created ? 201 : 200);
  } catch (error) {
    if (error instanceof AgentResultError) {
      return json(agentResultErrorBody(error), agentResultHttpStatus(error));
    }
    throw error;
  }
}

function presentStoredLoopMetric(row: LoopMetric & { createdAt: string; id: string }) {
  return {
    agent: row.agent,
    createdAt: row.createdAt,
    degraded: row.degraded,
    durationMs: row.durationMs,
    event: row.event,
    id: row.id,
    locationConfidence: row.locationConfidence,
  };
}

async function persistLoopMetrics(env: CloudEnv, principal: Principal, events: LoopMetric[]) {
  const timestamp = currentDate().toISOString();
  const stored = events.map((event) => ({
    ...event,
    createdAt: timestamp,
    id: generateNanoId(),
    ownerId: principal.id,
  }));
  if (env.DB) {
    const statements = stored.map((row) => env.DB?.prepare(`
      INSERT INTO loop_metrics (
        id, owner_id, event, duration_ms, agent, location_confidence, degraded, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      row.id,
      principal.id,
      row.event,
      row.durationMs ?? null,
      row.agent ?? null,
      row.locationConfidence ?? null,
      row.degraded ? 1 : 0,
      row.createdAt,
    )).filter((item): item is D1Statement => Boolean(item));
    await env.DB.batch(statements);
  } else {
    memoryLoopMetrics.push(...stored);
  }
  return stored.map(presentStoredLoopMetric);
}

async function listOwnedLoopMetrics(env: CloudEnv, principal: Principal) {
  if (env.DB) {
    const rows = await env.DB.prepare(
      "SELECT * FROM loop_metrics WHERE owner_id = ? ORDER BY created_at ASC",
    ).bind(principal.id).all();
    return (rows.results || []).map((row) => presentStoredLoopMetric({
      agent: typeof row.agent === "string" ? row.agent as LoopMetric["agent"] : undefined,
      createdAt: String(row.created_at || ""),
      degraded: Boolean(Number(row.degraded)),
      durationMs: row.duration_ms == null ? undefined : Number(row.duration_ms),
      event: row.event as LoopMetric["event"],
      id: String(row.id || ""),
      locationConfidence: typeof row.location_confidence === "string"
        ? row.location_confidence as LoopMetric["locationConfidence"]
        : undefined,
    }));
  }
  return memoryLoopMetrics
    .filter((row) => row.ownerId === principal.id)
    .map(presentStoredLoopMetric);
}

async function publishLoopMetrics(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const body = await readJson(request);
  const planned = planLoopMetricRequest(body.optIn, body.events);
  if (!planned.send) {
    if (planned.reason === "opt_in_off") return json({ events: [], ok: true, stored: 0 });
    return json({ error: planned.reason, ok: false }, 400);
  }
  const stored = await persistLoopMetrics(env, principal, planned.events);
  return json({ events: stored, ok: true, stored: stored.length }, 201);
}

async function queryLoopMetrics(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  return json({ events: await listOwnedLoopMetrics(env, principal), ok: true }, 200, {
    "Cache-Control": "private, no-store",
  });
}

async function sessionApiPayload(env: CloudEnv, session: Session) {
  return {
    comments: await listPinComments(env, session.id),
    executions: await listAgentExecutions(env, session.id),
    ok: true,
    reviews: await listPinReviews(env, session.id),
    session: await decorateCloudSession(env, session),
  };
}

async function createPinComment(request: Request, env: CloudEnv, captureId: string, pinId: string) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const actorLabel = principal.email?.trim() || "";
  if (!actorLabel) return json({ error: "Unauthorized" }, 401);
  const session = await findAccessibleSession(env, principal, captureId);
  if (!session) {
    const suspended = await suspendedCollectionResponse(env, principal, captureId);
    if (suspended) return suspended;
    return json({ error: "Not found" }, 404);
  }
  const payload = await readJson(request);
  try {
    const comment = await insertPinComment(
      env,
      session,
      pinId,
      { actorId: principal.id, actorLabel, actorType: "human" },
      parsePinCommentBody(payload.body),
    );
    return json({ comment, ok: true });
  } catch (error) {
    if (error instanceof PinReviewError) {
      return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    }
    throw error;
  }
}

async function editPinComment(
  request: Request,
  env: CloudEnv,
  captureId: string,
  pinId: string,
  commentId: string,
): Promise<Response> {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const session = await findAccessibleSession(env, principal, captureId);
  if (!session) return json({ error: "Not found" }, 404);
  const existing = await findPinComment(env, captureId, commentId);
  if (!existing || existing.pinId !== pinId
    || existing.actorType !== "human" || existing.actorId !== principal.id) {
    return json({ error: "Not found" }, 404);
  }
  const payload = await readJson(request);
  try {
    const comment = await updatePinCommentBody(env, captureId, pinId, commentId, parsePinCommentBody(payload.body));
    if (!comment) return json({ error: "Not found" }, 404);
    return json({ comment, ok: true });
  } catch (error) {
    if (error instanceof PinReviewError) {
      return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    }
    throw error;
  }
}

async function editPinNote(request: Request, env: CloudEnv, captureId: string, pinId: string): Promise<Response> {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const session = await findOwnedSession(env, principal, captureId);
  if (!session) return json({ error: "Session not found" }, 404);
  const payload = await readJson(request);
  let comment: string;
  try {
    comment = parsePinCommentBody(payload.comment);
  } catch (error) {
    if (error instanceof PinReviewError) return json(pinReviewErrorBody(error), pinReviewHttpStatus(error));
    throw error;
  }
  const pin = session.pins.find((item) => (item.pinId || item.id) === pinId);
  if (!pin) return json({ error: "Pin not found" }, 404);
  const patched: Session = {
    ...session,
    pins: session.pins.map((item) => ((item.pinId || item.id) === pinId ? { ...item, comment } : item)),
  };
  try {
    if (!(await persistSession(env, patched, session.batchId ?? null, { keepPlacement: true }))) {
      return json({ error: "Session not found" }, 404);
    }
  } catch {
    return json({ error: "Session persistence failed" }, 503);
  }
  const stored = await findOwnedSession(env, principal, captureId);
  const updatedPin = stored?.pins.find((item) => (item.pinId || item.id) === pinId)
    || patched.pins.find((item) => (item.pinId || item.id) === pinId);
  if (!updatedPin) return json({ error: "Pin not found" }, 404);
  return json({ ok: true, pin: updatedPin }, 200, { "Cache-Control": "no-store" });
}

async function accountEntitlements(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  if (principal.kind === "account") {
    const account = await findAccountById(env, principal.id);
    if (account) {
      if (account.complimentaryPro) await applyPaidRetentionTransition(env, account);
      await ensureInitialProCredits(env, account);
    }
  }
  const aiCredits = await aiCreditBalance(env, principal);
  const account = principal.kind === "account" ? await findAccountById(env, principal.id) : null;
  const trial = account ? cloudTrialForAccount(env, account) : null;
  const storage = await storageForPrincipal(env, principal);
  if (trial) storage.uploadAllowed = storage.uploadAllowed && trial.uploadAllowed;
  return json({
    aiCredits: { ...aiCredits, nextRefillAt: null },
    aiUsage: await listAiUsageHistory(env, principal),
    legalAcceptance: await latestLegalAcceptance(env, principal),
    ok: true,
    plan: principal.plan,
    storage,
    ...(trial ? { trial } : {}),
  }, 200, { "Cache-Control": "no-store" });
}

async function cloudTrialWriteResponse(env: CloudEnv, principal: Principal) {
  if (principal.kind !== "account") return null;
  const account = await findAccountById(env, principal.id);
  if (!account) return null;
  const trial = cloudTrialForAccount(env, account);
  if (trial.uploadAllowed) return null;
  return json({
    code: "cloud_subscription_required",
    error: "Cloud subscription required",
    trial,
  }, 402);
}

const AI_OUTPUT_LANGUAGES = new Set(["de", "en", "es", "fr", "ja", "pt", "zh"]);

export function aiOutputLanguage(requested: string) {
  return AI_OUTPUT_LANGUAGES.has(requested) ? requested : "en";
}

/** Lenient JSON object extraction from a model reply that may wrap it in prose or fences. */
export function extractJsonObject(value: string): Record<string, unknown> | null {
  const firstBrace = value.indexOf("{");
  const lastBrace = value.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    const parsed: unknown = JSON.parse(value.slice(firstBrace, lastBrace + 1));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function findOwnedSession(env: CloudEnv, principal: Principal, id: string) {
  if (!SESSION_ID_PATTERN.test(id)) return null;
  if (env.DB) {
    const row = await env.DB.prepare("SELECT * FROM sessions WHERE id = ? AND user_id = ?")
      .bind(id, principal.id).first();
    return row ? sessionFromRow(row) : null;
  }
  const session = memorySessions.get(id);
  return session?.userId === principal.id ? session : null;
}

export interface AiFeatureTelemetry {
  costUsdMicros: number;
  inputTokens: number;
  outputTokens: number;
}

export interface RunMeteredAiFeatureInput<T> {
  env: CloudEnv;
  execute: () => Promise<{ result: T; telemetry: AiFeatureTelemetry }>;
  /**
   * Runs after the inference and the settlement: the credit is already
   * consumed when it runs (F4d: a result written to the session always has
   * a consumed usage). It may return a Response to short-circuit the 200 (a
   * 404 when the write did not persist, as the other session edits answer):
   * the result was not delivered, so the consumed credit is refunded and the
   * response is returned.
   */
  onSuccess?: (result: T, usage: AiCreditUsageRecord) => Promise<Response | undefined | void>;
  parse: (text: string) => T | null;
  principal: Principal;
  request: Request;
  requestId: string;
  resourceId: string;
  spec: AiFeatureSpec;
  unavailableMessage: string;

  unavailable?: () => Promise<Response | null>;
}

export async function runMeteredAiFeature<T>(input: RunMeteredAiFeatureInput<T>): Promise<Response> {
  const { env, principal, request, spec } = input;
  if (principal.kind !== "account" || !planIncludesAi(principal.plan)) {
    return json({
      code: "ai_requires_paid",
      error: "AI features require a paid plan",
    }, 403);
  }
  const allowed = await withinRateLimits(env, `ai-${spec.feature.replaceAll("_", "-")}`, [
    { limit: 10, scope: `${principal.kind}:${principal.id}` },
    { limit: 30, scope: `ip:${clientIp(request)}` },
  ], 60_000);
  if (!allowed) return json({ code: "ai_rate_limited", error: "Too many AI requests" }, 429);
  return runMeteredAiFeaturePath(input);
}

async function runMeteredAiFeaturePath<T>(input: RunMeteredAiFeatureInput<T>): Promise<Response> {
  const { env, principal, requestId, resourceId, spec } = input;
  const gate = input.unavailable !== undefined
    ? await input.unavailable()
    : (!env.AI && !(await voiceAvailability(env)).any ? json({ code: "ai_unavailable", error: "AI is not configured" }, 503) : null);
  if (gate !== null) return gate;
  const account = await findAccountById(env, principal.id);
  if (account) await ensureInitialProCredits(env, account);

  const reservation = await reserveAiCreditUsage(env, principal, requestId, resourceId, spec);
  if (!reservation) {
    return json({
      aiCredits: await aiCreditBalance(env, principal),
      code: "insufficient_ai_credits",
      creditsRequired: spec.credits,
      error: "Not enough AI credits",
    }, 402);
  }
  if (reservation.usage.resourceId !== resourceId || reservation.usage.feature !== spec.feature) {
    return json({ code: "request_id_conflict", error: "requestId belongs to another resource" }, 409);
  }
  if (reservation.kind === "existing") {
    if (reservation.usage.status === "reserved"
      && new Date(reservation.usage.createdAt).getTime()
        <= currentDate().getTime() - AI_RESERVATION_TIMEOUT_MS) {
      try {
        await refundAiCreditUsage(env, reservation.usage, "reservation_timeout");
        return json({
          code: "ai_request_refunded",
          error: "Stale AI request was refunded; retry with a new requestId",
        }, 503);
      } catch {
        return json({
          code: "ai_refund_pending",
          error: "Stale AI request refund is pending",
        }, 503);
      }
    }
    if (reservation.usage.status === "succeeded" && reservation.usage.resultJson) {
      const result = input.parse(reservation.usage.resultJson);
      if (result) {
        return json({
          aiCredits: await aiCreditBalance(env, principal),
          creditsCharged: reservation.usage.credits,
          idempotent: true,
          ok: true,
          result,
          source: "pinar",
          usage: {
            costUsdMicros: reservation.usage.costUsdMicros,
            inputTokens: reservation.usage.inputTokens,
            model: reservation.usage.model,
            outputTokens: reservation.usage.outputTokens,
            provider: "pinar_cloud",
          },
        }, 200, { "Cache-Control": "no-store" });
      }
    }
    const status = reservation.usage.status === "reserved" ? 409 : 503;
    return json({
      code: reservation.usage.status === "reserved" ? "ai_request_in_progress" : "ai_request_refunded",
      error: reservation.usage.status === "reserved" ? "AI request is in progress" : "AI request failed and was refunded",
    }, status);
  }

  try {
    const { result, telemetry } = await input.execute();
    // F4d: the credit is consumed before the result is persisted — a result
    // written to the session always has a consumed usage. When the
    // persistence fails below (the 404 of a session deleted between the
    // read and the write), the already-consumed usage is refunded (the
    // ledger's succeeded → refunded transition), so a consumed usage without
    // a persisted result never stays charged.
    await completeAiCreditUsage(
      env,
      reservation.usage,
      JSON.stringify(result),
      telemetry.inputTokens,
      telemetry.outputTokens,
      telemetry.costUsdMicros,
    );
    console.info("ai_inference", JSON.stringify({
      costUsdMicros: telemetry.costUsdMicros,
      feature: spec.feature,
      inputTokens: telemetry.inputTokens,
      model: spec.model,
      outputTokens: telemetry.outputTokens,
      status: "succeeded",
      usageId: reservation.usage.id,
    }));
    if (input.onSuccess) {
      const shortCircuit = await input.onSuccess(result, reservation.usage);
      if (shortCircuit instanceof Response) {
        // The write did not persist (the session is gone): the result was
        // not delivered, so the consumed credit goes back with the
        // short-circuit.
        let refunded = false;
        try {
          await refundAiCreditUsage(env, reservation.usage, "ai_result_not_stored");
          refunded = true;
        } catch (refundError) {
          console.error("ai_credit_refund_failed", JSON.stringify({
            error: String(refundError),
            usageId: reservation.usage.id,
          }));
        }
        console.error("ai_inference", JSON.stringify({
          errorCode: "ai_result_not_stored",
          feature: spec.feature,
          model: spec.model,
          status: refunded ? "refunded" : "refund_pending",
          usageId: reservation.usage.id,
        }));
        return shortCircuit;
      }
    }
    // F4d round 2: by here the result is persisted (or, without
    // `onSuccess`, it is delivered in this very answer) — the auxiliary
    // balance read of the answer must not be able to refund a consumed
    // usage. A failure preserves the debit: 200 with the result and a null
    // balance (the client reads only the result).
    let aiCredits: Awaited<ReturnType<typeof aiCreditBalance>> | null;
    try {
      aiCredits = await aiCreditBalance(env, principal);
    } catch (balanceError) {
      console.error("ai_credit_balance_failed", JSON.stringify({
        error: String(balanceError),
        feature: spec.feature,
        usageId: reservation.usage.id,
      }));
      aiCredits = null;
    }
    return json({
      aiCredits,
      creditsCharged: reservation.usage.credits,
      idempotent: false,
      ok: true,
      result,
      source: "pinar",
      usage: { ...telemetry, model: spec.model, provider: "pinar_cloud" },
    }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    const errorCode = (error instanceof Error && error.message === "invalid_ai_response")
      || (error instanceof AiInferenceError && error.code === "invalid_ai_response")
      ? "invalid_ai_response"
      : "ai_inference_failed";
    let refunded = false;
    try {
      await refundAiCreditUsage(env, reservation.usage, errorCode);
      refunded = true;
    } catch (refundError) {
      console.error("ai_credit_refund_failed", JSON.stringify({
        error: String(refundError),
        usageId: reservation.usage.id,
      }));
    }
    console.error("ai_inference", JSON.stringify({
      errorCode,
      feature: spec.feature,
      model: spec.model,
      status: refunded ? "refunded" : "refund_pending",
      usageId: reservation.usage.id,
    }));
    return json({
      code: refunded ? errorCode : "ai_refund_pending",
      error: refunded
        ? `${input.unavailableMessage}; credit refunded`
        : `${input.unavailableMessage}; credit refund pending`,
    }, 503);
  }
}

export interface AiSessionScope {
  body: Record<string, unknown>;
  principal: Principal;
  requestId: string;
  response?: undefined;
  session: CloudSession;
}

export type AiSessionRequestResult = AiSessionScope | { response: Response };

/** Shared preamble: body validation and session ownership for pin/session scoped AI features. */
export async function aiSessionRequest(request: Request, env: CloudEnv): Promise<AiSessionRequestResult> {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return { response: json({ error: "Unauthorized" }, 401) };
  const body = await readJson(request);
  const requestId = stringValue(body, "requestId");
  const sessionId = stringValue(body, "sessionId");
  if (!REQUEST_ID_PATTERN.test(requestId) || !SESSION_ID_PATTERN.test(sessionId)) {
    return { response: json({ error: "valid requestId and sessionId required" }, 400) };
  }
  const session = await findOwnedSession(env, principal, sessionId);
  if (!session) return { response: json({ error: "Session not found" }, 404) };
  return { body, principal, requestId, session: withCloudBatchId(session) };
}

/**
 * PATCH /api/sessions/:id — the viewer persists what it produced or pruned on
 * a capture the account owns: a trimmed evidence list or an edited
 * reproduction. Legacy diagnosis and component fields remain parseable so old
 * captures are not damaged. `null` clears a field.
 */
async function updateSessionFields(request: Request, env: CloudEnv, id: string) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const session = await findOwnedSession(env, principal, id);
  if (!session) return json({ error: "Session not found" }, 404);
  const raw = await request.text();
  if (raw.length > SESSION_PATCH_MAX_BYTES) return json({ error: "payload too large" }, 413);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return json({ error: "invalid payload" }, 400);
    body = parsed;
  } catch {
    return json({ error: "invalid payload" }, 400);
  }
  const patched = applySessionPatch(session, body);
  if (!patched) return json({ error: "invalid session patch" }, 400);
  try {
    if (!(await persistSession(env, patched, session.batchId ?? null, { keepPlacement: true }))) {
      return json({ error: "Session not found" }, 404);
    }
  } catch {
    return json({ error: "Session persistence failed" }, 503);
  }
  const stored = await findOwnedSession(env, principal, id);
  return json({ ok: true, session: stored ? await decorateCloudSession(env, stored) : patched }, 200, { "Cache-Control": "no-store" });
}

// ---------- capture filing (F3.5 contract §3.1) ----------

// What the capture filing reads of the owner: the collections without the
// protected Inbox (project then collection position), the most recent
// sessions of each collection (one window query on D1), and the collection
// and mark of a batch's most recent session.
function cloudFilingSource(env: CloudEnv, principal: Principal): Omit<FilingSource, "entriesFor"> {
  return {
    async batchSession(batchId, excludeId) {
      if (env.DB) {
        const row = await env.DB.prepare(
          "SELECT collection_id, filed_by FROM sessions WHERE user_id = ? AND batch_id = ? AND id <> ? AND collection_id IS NOT NULL ORDER BY created_at DESC, id ASC LIMIT 1",
        ).bind(principal.id, batchId, excludeId).first();
        return row && typeof row.collection_id === "string" && row.collection_id
          ? { collectionId: row.collection_id, filedBy: row.filed_by === "auto" ? "auto" : null }
          : null;
      }
      const latest = Array.from(memorySessions.values())
        .filter((session) => session.userId === principal.id && session.id !== excludeId
          && cloudSessionBatchId(session) === batchId && Boolean(session.collectionId))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))[0];
      return latest?.collectionId ? { collectionId: latest.collectionId, filedBy: latest.filedBy === "auto" ? "auto" : null } : null;
    },
    async collections(): Promise<FilingCollection[]> {
      if (env.DB) {
        const rows = await env.DB.prepare(`
          SELECT c.id AS id, c.name AS name, p.name AS project_name
          FROM collections c
          JOIN projects p ON p.id = c.project_id
          WHERE c.owner_id = ? AND c.is_protected = 0
          ORDER BY p.position ASC, p.created_at ASC, p.id ASC, c.position ASC, c.created_at ASC, c.id ASC
        `).bind(principal.id).all();
        return (rows.results || []).map((row) => ({
          collectionId: String(row.id || ""),
          collectionName: String(row.name || ""),
          projectName: String(row.project_name || ""),
        }));
      }
      const projects = new Map(Array.from(memoryProjects.values()).map((project) => [project.id, project]));
      return Array.from(memoryCollections.values())
        .filter((collection) => collection.ownerId === principal.id && !collection.isProtected && projects.has(collection.projectId))
        .map((collection) => ({ collection, project: projects.get(collection.projectId)! }))
        .sort((left, right) =>
          left.project.position - right.project.position
          || left.project.createdAt.localeCompare(right.project.createdAt)
          || (left.project.id < right.project.id ? -1 : left.project.id > right.project.id ? 1 : 0)
          || left.collection.position - right.collection.position
          || left.collection.createdAt.localeCompare(right.collection.createdAt)
          || (left.collection.id < right.collection.id ? -1 : left.collection.id > right.collection.id ? 1 : 0))
        .map(({ collection, project }) => ({ collectionId: collection.id, collectionName: collection.name, projectName: project.name }));
    },
    async recentSessions({ collectionIds, excludeId, perCollection }): Promise<FilingRecentSession[]> {
      const wanted = new Set(collectionIds);
      if (wanted.size === 0) return [];
      if (env.DB) {
        const rows = await env.DB.prepare(`
          SELECT id, title, created_at, collection_id FROM (
            SELECT id, title, created_at, collection_id,
              ROW_NUMBER() OVER (PARTITION BY collection_id ORDER BY created_at DESC, id ASC) AS recent
            FROM sessions
            WHERE user_id = ? AND collection_id IS NOT NULL AND id <> ?
          )
          WHERE recent <= ?
          ORDER BY collection_id ASC, recent ASC
        `).bind(principal.id, excludeId, perCollection).all();
        return (rows.results || [])
          .map((row) => ({
            collectionId: String(row.collection_id || ""),
            createdAt: String(row.created_at || ""),
            id: String(row.id || ""),
            title: typeof row.title === "string" ? row.title : "",
          }))
          .filter((session) => wanted.has(session.collectionId));
      }
      const counts = new Map<string, number>();
      return Array.from(memorySessions.values())
        .filter((session) => session.userId === principal.id && session.id !== excludeId
          && Boolean(session.collectionId) && wanted.has(session.collectionId!))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
        .filter((session) => {
          const count = counts.get(session.collectionId!) ?? 0;
          counts.set(session.collectionId!, count + 1);
          return count < perCollection;
        })
        .map((session) => ({ collectionId: session.collectionId!, createdAt: session.createdAt, id: session.id, title: session.page.title || "" }));
    },
  };
}

// The Inbox, unmarked, when no engine could answer: the gate is closed (A45)
// or the engines failed to load.
function inboxWithoutEngine(): FilingOutcome {
  return { filedBy: null, filing: { collectionId: null, confidence: 0, engine: "none", reason: "error" } };
}

// The filing of a new capture of the principal (behind the gate). The
// engines are loaded here, lazily: they pull in the AI SDK. The budget
// (FILING_TIMEOUT_MS) counts the module load; a load that fails files the
// capture in the Inbox.
async function fileCloudShot(
  env: CloudEnv,
  principal: Principal,
  capture: FilingCapture,
  batchId: string | null,
): Promise<FilingOutcome> {
  const startedAt = Date.now();
  try {
    // F5/S3c (contract §5): the user's retrieval endpoints (their
    // capabilities ok) make the capture's embedding run on the user's
    // endpoint — one link, without a reservation and without a credit;
    // without them the gateway's path is unchanged (1 credit).

    const { fileCloudCapture } = await import("./filing/runtime-cloud");
    return await fileCloudCapture({
      batchId,

      capture,
      env,
      meter: cloudCaptureFilingMeter(env, principal, capture.captureId),
      ownerId: principal.id,
      recordIndexCost: cloudIndexCostRecorder(env),
      source: cloudFilingSource(env, principal),
      timeoutMs: FILING_TIMEOUT_MS - (Date.now() - startedAt),
    });
  } catch {
    return inboxWithoutEngine();
  }
}

// A53 (F4d hardened): the capture's automatic destination charges one
// credit when it calls the engine (decisions or the similarity's
// embedding). The meter is asked by the filing right before the engine
// call (chooseCollection): a capture that never calls the engine (the
// batch rule, no engine, no candidates) is never reserved and never
// charged. The reservation is under capture:<capture id> — the capture's
// natural key, the session id. One credit is consumed when the engine
// answers — even when it chooses the Inbox — and refunded when the engine
// fails or the filing's deadline fires (the sweeper settles whatever stays
// open past the reservation timeout). The engine is only called by the run
// that created the reservation (F4d): a settled run of the capture replays
// the stored choice without the engine and without a charge, and a re-
// upload with an open or a refunded usage keeps the destination the
// session already has (a refund is not a payment). Every failure of the
// meter is a logged error that leaves the capture in the Inbox: the
// capture never fails because of the billing.
export function cloudCaptureFilingMeter(env: CloudEnv, principal: Principal, captureId: string): FilingCreditMeter {
  let usage: AiCreditUsageRecord | null = null;
  let replayedJson: string | null = null;
  return {
    async reserve(model) {
      try {
        const account = await findAccountById(env, principal.id);
        if (account) await ensureInitialProCredits(env, account);
        const reservation = await reserveAiCreditUsage(
          env,
          principal,
          CAPTURE_FILING_REQUEST_PREFIX + captureId,
          CAPTURE_FILING_RESOURCE_PREFIX + captureId,
          { credits: CAPTURE_FILING_CREDITS, feature: "capture_filing", model },
        );
        if (!reservation) return "no_credits";
        if (reservation.kind === "existing") {
          // F4d: the engine is only called by the run that created the
          // reservation. A settled run of this capture replays the stored
          // choice without the engine and without a charge; an open or a
          // refunded usage keeps the destination the session already has
          // (the earlier run left it in the Inbox when it did not settle).
          if (reservation.usage.status === "succeeded") {
            replayedJson = reservation.usage.resultJson;
            return "replayed";
          }
          return "existing";
        }
        usage = reservation.usage;
        return "reserved";
      } catch (error) {
        console.error("filing_credit_reserve_failed", JSON.stringify({ captureId, error: String(error) }));
        return "error";
      }
    },
    replayChoice() {
      return replayedJson;
    },
    async consume(resultJson) {
      if (usage === null) return true;
      try {
        await completeAiCreditUsage(env, usage, resultJson, 0, 0, null);
        console.info("filing_inference", JSON.stringify({
          costUsdMicros: null,
          feature: "capture_filing",
          inputTokens: 0,
          model: usage.model,
          outputTokens: 0,
          status: "succeeded",
          usageId: usage.id,
        }));
       return true;
      } catch (error) {
        console.error("filing_credit_settle_failed", JSON.stringify({
          captureId,
          error: String(error),
          usageId: usage.id,
        }));
        return false;
      }
    },
    async refund(errorCode) {
      if (usage === null) return;
      try {
        await refundAiCreditUsage(env, usage, errorCode);
      } catch (error) {
        console.error("filing_credit_refund_failed", JSON.stringify({
          captureId,
          error: String(error),
          usageId: usage.id,
        }));
      }
    },
  };
}

// A36: the first filed capture of a batch claims the batch's destination
// (the collection it resolved, the Inbox included); a concurrent first
// capture of the same batch, which also found the batch without a session,
// reads the claim back and follows it. The UPDATE only writes an empty
// claim, so the first one wins; afterwards every move of a batch session
// (moveSession, claimFollowsMemoryMove) and every write of one
// (persistSession) updates it, so it is the batch's current one. Returns
// the batch's destination after the claim, or null when the batch is not
// the owner's.
async function claimBatchDestination(
  env: CloudEnv,
  principal: Principal,
  batchId: string,
  collectionId: string,
): Promise<string | null> {
  if (env.DB) {
    await env.DB.prepare(
      "UPDATE batches SET filing_collection_id = ? WHERE id = ? AND user_id = ? AND filing_collection_id IS NULL",
    ).bind(collectionId, batchId, principal.id).run();
    const row = await env.DB.prepare(
      "SELECT filing_collection_id FROM batches WHERE id = ? AND user_id = ?",
    ).bind(batchId, principal.id).first();
    return typeof row?.filing_collection_id === "string" && row.filing_collection_id ? row.filing_collection_id : null;
  }
  const batch = memoryBatches.get(batchId);
  if (!batch || batch.userId !== principal.id) return null;
  batch.filingCollectionId ||= collectionId;
  return batch.filingCollectionId;
}

// The capture follows the destination another capture claimed for the
// batch, as the batch rule follows a session (A27): the "auto" mark for a
// collection, none for the Inbox. A claimed collection gone since then
// leaves the capture in the Inbox, unmarked.
async function followClaimedBatch(
  env: CloudEnv,
  principal: Principal,
  claimed: string,
): Promise<{ destination: CaptureDestination; filed: FilingOutcome }> {
  const inbox = await ensureDefaultDestination(env, principal);
  const destination = await resolveDestination(env, principal, claimed);
  if (destination.collectionId !== claimed) {
    return { destination, filed: { filedBy: null, filing: { collectionId: null, confidence: 0, engine: "none", reason: "error" } } };
  }
  const candidate = claimed !== inbox.collectionId;
  return {
    destination,
    filed: {
      filedBy: candidate ? "auto" : null,
      filing: { collectionId: candidate ? claimed : null, confidence: 0, engine: "none", reason: "chosen" },
    },
  };
}

// The capture follows the batch's most recent session, at its current
// collection and with its mark, as the batch rule does (A27): unmarked when
// that session is in the Inbox, and in the Inbox, unmarked, when its
// collection is gone before the save.
async function followBatchSession(
  env: CloudEnv,
  principal: Principal,
  session: { collectionId: string; filedBy: "auto" | null },
): Promise<{ destination: CaptureDestination; filed: FilingOutcome }> {
  const collections = await cloudFilingSource(env, principal).collections();
  const candidate = collections.some((collection) => collection.collectionId === session.collectionId);
  const destination = await resolveDestination(env, principal, candidate ? session.collectionId : "");
  if (candidate && destination.collectionId !== session.collectionId) {
    return { destination, filed: { filedBy: null, filing: { collectionId: null, confidence: 0, engine: "none", reason: "error" } } };
  }
  return {
    destination,
    filed: {
      filedBy: candidate ? session.filedBy : null,
      filing: { collectionId: candidate ? session.collectionId : null, confidence: 0, engine: "none", reason: "chosen" },
      followedBatch: true,
    },
  };
}

// A re-upload: the owner already has a session with this id in this batch.
async function ownSessionInBatch(env: CloudEnv, principal: Principal, id: string, batchId: string): Promise<boolean> {
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT id FROM sessions WHERE id = ? AND user_id = ? AND batch_id = ?",
    ).bind(id, principal.id, batchId).first();
    return row !== null;
  }
  const session = memorySessions.get(id);
  return Boolean(session && session.userId === principal.id && cloudSessionBatchId(session) === batchId);
}

// The batch's destination becomes this one, whatever was claimed before.
async function replaceBatchDestination(env: CloudEnv, principal: Principal, batchId: string, collectionId: string) {
  if (env.DB) {
    await env.DB.prepare(
      "UPDATE batches SET filing_collection_id = ? WHERE id = ? AND user_id = ?",
    ).bind(collectionId, batchId, principal.id).run();
    return;
  }
  const batch = memoryBatches.get(batchId);
  if (batch && batch.userId === principal.id) batch.filingCollectionId = collectionId;
}

// After the engine chose for a batch that had no session when it was asked
// (A36), in this order:
// 1. A session saved in the batch during the wait decides, read again as
//    the batch rule reads it (without this capture): the capture follows
//    its current collection and mark, so a move made meanwhile still
//    corrects the batch.
// 2. A re-upload of the batch's own session keeps the new decision, which
//    becomes the batch's destination; the earlier claim is not applied.
// 3. Otherwise the capture claims the batch's destination, or follows the
//    current one: claimed by a concurrent first capture, or moved since.
async function settleBatchDestination(
  env: CloudEnv,
  principal: Principal,
  input: { batchId: string; destination: CaptureDestination; filed: FilingOutcome; id: string },
): Promise<{ destination: CaptureDestination; filed: FilingOutcome }> {
  const latest = await cloudFilingSource(env, principal).batchSession(input.batchId, input.id);
  if (latest) return followBatchSession(env, principal, latest);
  if (await ownSessionInBatch(env, principal, input.id, input.batchId)) {
    await replaceBatchDestination(env, principal, input.batchId, input.destination.collectionId);
    return { destination: input.destination, filed: input.filed };
  }
  const claimed = await claimBatchDestination(env, principal, input.batchId, input.destination.collectionId);
  if (claimed !== null && claimed !== input.destination.collectionId) return followClaimedBatch(env, principal, claimed);
  return { destination: input.destination, filed: input.filed };
}

// GET and PATCH /api/preferences: the automatic destination can be turned
// on, inside the assistant gate (A33) and with an engine. Outside the gate
// nothing is loaded nor fetched.
async function cloudAutoCaptureDestinationAvailable(env: CloudEnv, principal: Principal): Promise<boolean> {
  if (!(await cloudAssistantStatus(env, principal)).available) return false;
  const startedAt = Date.now();
  try {
    const filing = await import("./filing/runtime-cloud");

    return await filing.cloudAutoCaptureDestinationAvailable(env, FILING_TIMEOUT_MS - (Date.now() - startedAt));
  } catch {
    return false;
  }
}

async function uploadShot(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const trialDenied = await cloudTrialWriteResponse(env, principal);
  if (trialDenied) return trialDenied;
  const body = await readJson(request);
  const id = stringValue(body, "id") || stringValue(body, "captureId");
  const image = stringValue(body, "image");
  if (!SESSION_ID_PATTERN.test(id) || !image) return json({ error: "valid id and image required" }, 400);
  if (!(await assertSessionOwner(env, id, principal))) return json({ error: "Session id is unavailable" }, 409);
  let capture;
  try {
    capture = parseVisualCapture({ ...body, captureId: id }, id);
  } catch (error) {
    return json(visualContextErrorBody(error), 400);
  }
  let imageBytes: Uint8Array;
  try {
    imageBytes = decodePngDataUrl(image);
  } catch {
    return json({ error: "invalid PNG image" }, 400);
  }
  const storage = await storageForPrincipal(env, principal);
  const replacedBytes = await existingSessionBytes(env, principal.id, id);
  if (!canStoreBytes(storage, imageBytes.byteLength, replacedBytes)) {
    return json({
      code: "storage_quota_exceeded",
      error: "Storage quota exceeded",
      storage,
    }, 413);
  }
  const origin = new URL(request.url).origin;
  const shotUrl = `${origin}/shots/${id}.png`;
  const preferences = await readOwnerDeliveryPreferences(env, principal.id);
  // F3.5: with the automatic destination on, the server files the new
  // capture and the body's collectionId is ignored (A27); without an
  // engine, or in doubt, it goes to the Inbox (A29). Outside the assistant
  // gate (A33) it goes there too, without loading the engines (A45).
  const automatic = preferences.autoCaptureDestination;
  const manualDestination = automatic
    ? null
    : await resolveDestination(
      env,
      principal,
      stringValue(body, "collectionId") || preferences.captureDestination?.collectionId || "",
    );
  const batchId = await resolveCaptureBatchId(env, principal, body);
  if (batchId instanceof Response) return batchId;
  let filed: FilingOutcome | null = null;
  let destination: CaptureDestination;
  if (manualDestination) {
    destination = manualDestination;
  } else if (!(await cloudAssistantStatus(env, principal)).available) {
    filed = inboxWithoutEngine();
    destination = await resolveDestination(env, principal, "");
  } else {
    filed = await fileCloudShot(env, principal, capture, batchId);
    if (filed.keepDestination) {
      // F4d round 2: the capture already has an open or a refunded usage —
      // this run made no decision, so a session that already exists and
      // belongs to the owner keeps the collection and the mark it already
      // has (a re-upload must not send a moved capture back to the Inbox).
      // Only a session that does not exist yet goes to the Inbox, with the
      // choice's reason.
      let current: Session | null = null;
      if (env.DB) {
        const row = await env.DB.prepare("SELECT * FROM sessions WHERE id = ? AND user_id = ?")
          .bind(id, principal.id).first();
        current = row ? sessionFromRow(row) : null;
      } else {
        const session = memorySessions.get(id);
        current = session && session.userId === principal.id ? session : null;
      }
      if (current) {
        destination = await resolveDestination(env, principal, current.collectionId ?? "");
        filed = { filedBy: current.filedBy === "auto" ? "auto" : null, filing: filed.filing };
      } else {
        destination = await resolveDestination(env, principal, "");
      }
    } else {
      destination = await resolveDestination(env, principal, filed.filing.collectionId ?? "");
      // A chosen collection that disappeared before the save leaves the
      // capture in the Inbox, unmarked.
      if (filed.filing.collectionId !== null && filed.filing.collectionId !== destination.collectionId) {
        filed = { filedBy: null, filing: { ...filed.filing, collectionId: null, reason: "error" } };
      }
    }
    // A batch that had no session when the engine was asked (A36).
    if (batchId && !filed.followedBatch) {
      ({ destination, filed } = await settleBatchDestination(env, principal, { batchId, destination, filed, id }));
    }
  }
  const session = sessionFromCapture(capture, {
    byteSize: imageBytes.byteLength,
    collectionId: destination.collectionId,
    createdAt: stringValue(body, "createdAt") || capture.createdAt || new Date().toISOString(),
    id,
    isPermanent: principal.isPermanent || storage.activeAddOnBytes > 0,
    plan: principal.plan,
    position: await nextSessionPosition(env, principal, destination.collectionId),
    shotId: id,
    shotUrl,
    includeScreenshot: booleanValue(
      body,
      "includeScreenshot",
      preferences.includeScreenshot,
    ),
    userId: principal.id,
    // persistSession writes NULL without a mark, so a re-upload never keeps
    // an earlier one.
    ...(filed?.filedBy ? { filedBy: filed.filedBy } : {}),
  });
  // PIN-139: the id is claimed for this account before the object exists, so
  // a second account racing the same fresh id is refused here instead of
  // after it has already overwritten (or deleted) this upload's object.
  const claim = await claimSessionId(env, id, principal.id);
  if (claim === "taken") return json({ error: "Session id is unavailable" }, 409);
  if (env.PINAR_BUCKET) {
    await env.PINAR_BUCKET.put(shotObjectKey(id), imageBytes, { httpMetadata: { contentType: "image/png" } });
  }
  try {
    await persistSession(env, session, batchId);
  } catch {
    return json({ error: "Session persistence failed" }, 503);
  }
  return json({
    destination,
    ...(filed ? { filing: filed.filing } : {}),
    isPermanent: session.isPermanent,
    markdownUrl: `${origin}/v/${id}.md`,
    ok: true,
    path: shotUrl,
    plan: session.plan,
    shotUrl,
    storage: await storageForPrincipal(env, principal),
    viewerUrl: `${origin}/v/${id}.md`,
  }, 201);
}

async function saveHistory(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const trialDenied = await cloudTrialWriteResponse(env, principal);
  if (trialDenied) return trialDenied;
  const body = await readJson(request);
  const id = stringValue(body, "id") || stringValue(body, "captureId") || generateNanoId();
  if (!SESSION_ID_PATTERN.test(id)) return json({ error: "invalid session id" }, 400);
  if (!(await assertSessionOwner(env, id, principal))) return json({ error: "Session id is unavailable" }, 409);
  let capture;
  try {
    capture = parseVisualCapture({ ...body, captureId: id }, id);
  } catch (error) {
    return json(visualContextErrorBody(error), 400);
  }
  const origin = new URL(request.url).origin;
  const clientShotId = stringValue(body, "shotId");
  // PIN-137: a session's shot is its own id or nothing. The upload is the only
  // writer of `shots/<id>.png` and it always files it under the id it was
  // gated for, so a stored `shot_id` is either the session's own id (set
  // there) or empty. Any other client reference is refused the way a taken
  // session id is, and nothing is stored. The same reference also arrives as
  // the capture fence's `screenshot.id`, which the parser defaults to the
  // capture id, so a save that names nothing still names its own id.
  const referencedShotId = clientShotId || capture.screenshot.id;
  const storedShot = await storedSessionShotState(env, principal.id, id);
  // PIN-139: a legacy row whose stored `shot_id` names another session
  // delivers a fence naming that id (the pre-PIN-137 viewer built it from the
  // row). Posting the row's own document back under its own id is this row's
  // own reference, so it is ignored rather than refused: the save stores
  // `shot_id` empty and `byte_size` 0, exactly as for a row that owns no
  // shot. Every other non-self reference keeps the 409 below.
  const legacyOwnReference = Boolean(storedShot)
    && referencedShotId === storedShot!.shotId
    && referencedShotId !== id;
  if (referencedShotId && referencedShotId !== id && !legacyOwnReference) return json({ error: "Shot is unavailable" }, 409);
  // An existing row keeps the shot and the byte size the server gave it; a row
  // that owns no shot of its own — a new row, or an older row left pointing at
  // another session — has neither, because only an upload creates a shot and
  // only the object under its own id counts. This is also what keeps
  // `byte_size` server-owned and single-counted through any metadata edit.
  const ownsStoredShot = Boolean(storedShot) && storedShot!.shotId === id;
  const shotId = ownsStoredShot ? id : "";
  const byteSize = ownsStoredShot ? storedShot!.byteSize : 0;
  // The client never names a shot URL either: it is derived from the shot the
  // row really owns, so a row with no shot has none and an older row that had
  // kept an external URL stops carrying one.
  const shotUrl = shotId === id && shotId ? `${origin}/shots/${id}.png` : null;
  const destination = await resolveDestination(env, principal, stringValue(body, "collectionId"));
  const storage = await storageForPrincipal(env, principal);
  const session = {
    // `sessionFromCapture` falls back to the capture's own screenshot id, so
    // the server's decision is applied after it: an id with no shot stores an
    // empty `shot_id`, never the id it could be read under.
    ...sessionFromCapture(capture, {
      byteSize,
      collectionId: destination.collectionId,
      createdAt: stringValue(body, "createdAt") || capture.createdAt || new Date().toISOString(),
      id,
      isPermanent: principal.isPermanent || storage.activeAddOnBytes > 0,
      plan: principal.plan,
      position: await nextSessionPosition(env, principal, destination.collectionId),
      shotId,
      shotUrl,
      includeScreenshot: booleanValue(
        body,
        "includeScreenshot",
        (await readOwnerDeliveryPreferences(env, principal.id)).includeScreenshot,
      ),
      userId: principal.id,
    }),
    shotId,
  };
  const replacedBytes = await existingSessionBytes(env, principal.id, id);
  if (!canStoreBytes(storage, Number(session.byteSize || 0), replacedBytes)) {
    return json({
      code: "storage_quota_exceeded",
      error: "Storage quota exceeded",
      storage,
    }, 413);
  }
  const batchId = await resolveCaptureBatchId(env, principal, body);
  if (batchId instanceof Response) return batchId;
  // PIN-139: the row is claimed for this account before any bucket effect, so
  // an id that was free a moment ago cannot be taken by another account
  // between this claim and the leftover delete below.
  const claim = await claimSessionId(env, id, principal.id);
  if (claim === "taken") return json({ error: "Session id is unavailable" }, 409);
  // PIN-137: no orphan resurrection. An id that no row owns can still name a
  // `shots/<id>.png` an earlier row of the same id left behind (a failed
  // bucket delete). This row owns that key from now on, so the leftover goes
  // away before the row is written: the id is this caller's at the claim
  // above, so the key is the caller's own and never another account's object,
  // and only a row this call created (`claimed`) can have a leftover — an
  // `owned` row may carry the object of a concurrent write of its own.
  // Best effort and awaited; a failure leaves the object unreadable anyway,
  // because a row that owns a missing shot serves nothing and the next upload
  // overwrites the key.
  if (claim === "claimed" && env.PINAR_BUCKET) {
    await env.PINAR_BUCKET.delete(shotObjectKey(id)).catch(() => undefined);
  }
  try {
    await persistSession(env, session, batchId);
  } catch {
    return json({ error: "Session persistence failed" }, 503);
  }
  return json({ destination, ok: true, session: withCloudBatchId(session, batchId) }, 201);
}

async function queryHistory(request: Request, env: CloudEnv) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  const url = new URL(request.url);
  try {
    const sessions = await listSessions(
      env,
      principal,
      url.searchParams.get("q") || "",
      url.searchParams.get("limit") || "",
      url.searchParams.get("collectionId") || "",
      url.searchParams.get("batchId") || "",
      url.searchParams.get("offset") || "",
    );
    return json({ ok: true, sessions }, 200, { "Cache-Control": "no-store" });
  } catch {
    return json({ error: "History unavailable" }, 503);
  }
}

async function deleteHistory(request: Request, env: CloudEnv, id: string) {
  const principal = await resolvePrincipal(request, env);
  if (!principal) return json({ error: "Unauthorized" }, 401);
  if (!SESSION_ID_PATTERN.test(id)) return json({ error: "Session not found" }, 404);
  // PIN-137: deleting session X always removes `shots/<X>.png` — the object
  // its own id names — whatever its stored shot reference says. A row can no
  // longer point at another session's shot, and a legacy pointer neither
  // leaves its own object behind nor reaches the other session's.
  if (env.DB) {
    try {
      const existing = await env.DB.prepare("SELECT id FROM sessions WHERE id = ? AND user_id = ?")
        .bind(id, principal.id).first();
      if (!existing) return json({ error: "Session not found" }, 404);
      const pinIndex = await cloudPinIndexReady(env.DB);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM agent_executions WHERE capture_id = ? AND owner_id = ?")
          .bind(id, principal.id),
        env.DB.prepare("DELETE FROM pin_review_events WHERE capture_id = ?").bind(id),
        env.DB.prepare("DELETE FROM pin_reviews WHERE capture_id = ?").bind(id),
        env.DB.prepare("DELETE FROM pin_comments WHERE capture_id = ?").bind(id),
        ...(pinIndex ? [env.DB.prepare("DELETE FROM pin_index WHERE session_id = ?").bind(id)] : []),
        env.DB.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").bind(id, principal.id),
      ]);
    } catch {
      return json({ error: "Session deletion failed" }, 503);
    }
  } else {
    const existing = memorySessions.get(id);
    if (!existing || existing.userId !== principal.id) return json({ error: "Session not found" }, 404);
    memorySessions.delete(id);
    deleteMemoryExecutionsForCapture(id, principal.id);
    deleteMemoryReviewsForCapture(id);
    deleteMemoryPinIndexForSession(id);
  }
  if (env.PINAR_BUCKET) await env.PINAR_BUCKET.delete(shotObjectKey(id)).catch(() => undefined);
  return json({ ok: true });
}

function checkAdminAuth(request: Request, env: CloudEnv) {
  const secret = env.ADMIN_API_KEY;
  if (!secret) return false;
  return bearerToken(request) === secret;
}

export async function reconcileBillingEntitlements(env: CloudEnv) {
  let accounts: AccountRecord[];
  if (env.DB) {
    const result = await env.DB.prepare(
      "SELECT * FROM users WHERE plan = 'pro' AND billing_status = 'active'",
    ).all();
    accounts = (result.results || []).map((row) => accountFromRow(row, env));
  } else {
    accounts = Array.from(memoryAccounts.values()).filter(
      (account) => effectiveAccountPlan(account) === "pro" && (account.billingStatus === "active" || account.complimentaryPro),
    );
  }
  for (const account of accounts) await ensureInitialProCredits(env, account);
  return { creditedAccounts: accounts.length };
}

interface StorageNoticeCandidate {
  daysBefore: 1 | 7 | 30;
  email: string;
  expiresAt: string;
  notice: StorageExpiryNoticeRecord;
  sourceType: StorageGrantRecord["sourceType"];
}

function storageGrantSourceType(value: unknown): StorageGrantRecord["sourceType"] {
  if (value === "storage_1gb_12m" || value === "storage_20gb_12m") return value;
  return "storage_5gb_12m";
}

function storagePackLabel(sourceType: StorageGrantRecord["sourceType"]) {
  if (sourceType === "storage_1gb_12m") return "1 GB";
  if (sourceType === "storage_20gb_12m") return "20 GB";
  return "5 GB";
}

function storageNoticeFromRow(row: Record<string, unknown>): StorageExpiryNoticeRecord {
  return {
    claimedAt: typeof row.claimed_at === "string" ? row.claimed_at : null,
    createdAt: String(row.created_at || ""),
    daysBefore: Number(row.days_before) === 30 ? 30 : Number(row.days_before) === 7 ? 7 : 1,
    id: String(row.id || ""),
    lastError: typeof row.last_error === "string" ? row.last_error : null,
    scheduledFor: String(row.scheduled_for || ""),
    sentAt: typeof row.sent_at === "string" ? row.sent_at : null,
    status: row.status === "sent" || row.status === "skipped" ? row.status : "pending",
    storageGrantId: String(row.storage_grant_id || ""),
    updatedAt: String(row.updated_at || ""),
  };
}

function storageNoticeKey(storageGrantId: string, daysBefore: number) {
  return `${storageGrantId}:${daysBefore}`;
}

async function ensureStorageNoticeSchedule(
  env: CloudEnv,
  grant: StorageGrantRecord,
  now: Date,
) {
  const createdAt = now.toISOString();
  const missedCutoff = now.getTime() - 25 * 60 * 60 * 1000;
  for (const daysBefore of [30, 7, 1] as const) {
    const scheduledFor = new Date(
      new Date(grant.expiresAt).getTime() - daysBefore * 24 * 60 * 60 * 1000,
    ).toISOString();
    const status: StorageExpiryNoticeRecord["status"] = new Date(scheduledFor).getTime() <= missedCutoff
      ? "skipped"
      : "pending";
    if (env.DB) {
      await env.DB.prepare(`
        INSERT OR IGNORE INTO storage_expiry_notices (
          id, storage_grant_id, days_before, scheduled_for, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).bind(
        "sen_" + generateNanoId(24),
        grant.id,
        daysBefore,
        scheduledFor,
        status,
        createdAt,
        createdAt,
      ).run();
      continue;
    }
    const key = storageNoticeKey(grant.id, daysBefore);
    if (memoryStorageExpiryNotices.has(key)) continue;
    memoryStorageExpiryNotices.set(key, {
      claimedAt: null,
      createdAt,
      daysBefore,
      id: "sen_" + generateNanoId(24),
      lastError: null,
      scheduledFor,
      sentAt: null,
      status,
      storageGrantId: grant.id,
      updatedAt: createdAt,
    });
  }
}

async function dueStorageNoticeCandidates(env: CloudEnv, now: string): Promise<StorageNoticeCandidate[]> {
  if (env.DB) {
    const result = await env.DB.prepare(`
      SELECT n.*, g.expires_at, g.source_type, u.email
      FROM storage_expiry_notices n
      JOIN storage_grants g ON g.id = n.storage_grant_id
      JOIN users u ON u.id = g.user_id
      WHERE n.status = 'pending' AND n.scheduled_for <= ? AND g.expires_at > ?
      ORDER BY n.scheduled_for ASC
      LIMIT 100
    `).bind(now, now).all();
    return (result.results || []).flatMap((row): StorageNoticeCandidate[] => {
      const sourceType = storageGrantSourceType(row.source_type);
      const email = String(row.email || "");
      const expiresAt = String(row.expires_at || "");
      if (!isEmail(email) || !expiresAt) return [];
      const notice = storageNoticeFromRow(row);
      return [{ daysBefore: notice.daysBefore, email, expiresAt, notice, sourceType }];
    });
  }
  return Array.from(memoryStorageExpiryNotices.values()).flatMap((notice): StorageNoticeCandidate[] => {
    if (notice.status !== "pending" || notice.scheduledFor > now) return [];
    const grant = Array.from(memoryStorageGrants.values()).find((item) => item.id === notice.storageGrantId);
    if (!grant || grant.expiresAt <= now) return [];
    const account = memoryAccounts.get(grant.userId);
    if (!account || !isEmail(account.email)) return [];
    return [{
      daysBefore: notice.daysBefore,
      email: account.email,
      expiresAt: grant.expiresAt,
      notice,
      sourceType: grant.sourceType,
    }];
  }).sort((left, right) => left.notice.scheduledFor.localeCompare(right.notice.scheduledFor)).slice(0, 100);
}

async function claimStorageNotice(env: CloudEnv, notice: StorageExpiryNoticeRecord) {
  const now = currentDate();
  const nowIso = now.toISOString();
  const staleClaim = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
  if (env.DB) {
    const row = await env.DB.prepare(`
      UPDATE storage_expiry_notices SET claimed_at = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'
        AND (claimed_at IS NULL OR claimed_at <= ?)
      RETURNING id
    `).bind(nowIso, nowIso, notice.id, staleClaim).first();
    return Boolean(row);
  }
  if (notice.status !== "pending" || (notice.claimedAt && notice.claimedAt > staleClaim)) return false;
  notice.claimedAt = nowIso;
  notice.updatedAt = nowIso;
  return true;
}

async function finishStorageNotice(
  env: CloudEnv,
  notice: StorageExpiryNoticeRecord,
  error: string | null,
) {
  const now = currentDate().toISOString();
  if (env.DB) {
    await env.DB.prepare(`
      UPDATE storage_expiry_notices
      SET status = ?, claimed_at = NULL, sent_at = ?, last_error = ?, updated_at = ?
      WHERE id = ?
    `).bind(error ? "pending" : "sent", error ? null : now, error, now, notice.id).run();
    return;
  }
  notice.claimedAt = null;
  notice.lastError = error;
  notice.sentAt = error ? null : now;
  notice.status = error ? "pending" : "sent";
  notice.updatedAt = now;
}

export async function sendStorageExpiryNotices(env: CloudEnv) {
  const now = currentDate();
  const nowIso = now.toISOString();
  const discoveryEnd = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000).toISOString();
  let grants: StorageGrantRecord[];
  if (env.DB) {
    const result = await env.DB.prepare(`
      SELECT * FROM storage_grants WHERE expires_at > ? AND expires_at <= ?
      ORDER BY expires_at ASC LIMIT 100
    `).bind(nowIso, discoveryEnd).all();
    grants = (result.results || []).map((row) => ({
      byteCount: numberValue(row, "byte_count"),
      createdAt: String(row.created_at || ""),
      expiresAt: String(row.expires_at || ""),
      id: String(row.id || ""),
      sourceId: String(row.source_id || ""),
      sourceType: storageGrantSourceType(row.source_type),
      startsAt: String(row.starts_at || ""),
      userId: String(row.user_id || ""),
    }));
  } else {
    grants = Array.from(memoryStorageGrants.values()).filter(
      (grant) => grant.expiresAt > nowIso && grant.expiresAt <= discoveryEnd,
    );
  }
  for (const grant of grants) await ensureStorageNoticeSchedule(env, grant, now);
  const candidates = await dueStorageNoticeCandidates(env, nowIso);
  if (!env.EMAIL) return { delivered: 0, failed: 0, pending: candidates.length };
  let delivered = 0;
  let failed = 0;
  for (const candidate of candidates) {
    if (!await claimStorageNotice(env, candidate.notice)) continue;
    const pack = storagePackLabel(candidate.sourceType);
    const days = candidate.daysBefore;
    const dayLabel = days === 1 ? "day" : "days";
    try {
      await env.EMAIL.send({
        from: { email: "noreply@pinar.dev", name: "Pinar" },
        html: `<p>Your Pinar ${pack} storage add-on expires in <strong>${days} ${dayLabel}</strong>.</p><p>If usage remains above the quota, uploads pause at expiry. Overage gets 30 days of grace and remains recoverable until day 90 before becoming eligible for deletion.</p><p>Seu adicional de armazenamento de ${pack} expira em <strong>${days} dia${days === 1 ? "" : "s"}</strong>. Se o uso continuar acima da cota, os uploads pausam; o excedente tem 30 dias de carência e permanece recuperável até o dia 90.</p>`,
        subject: `Pinar storage expires in ${days} ${dayLabel}`,
        text: `Your Pinar ${pack} storage add-on expires in ${days} ${dayLabel} (${candidate.expiresAt}). If usage remains above the quota, uploads pause at expiry. Overage gets 30 days of grace and remains recoverable until day 90 before becoming eligible for deletion.\n\nSeu adicional de ${pack} expira em ${days} dia${days === 1 ? "" : "s"}. Se o uso continuar acima da cota, os uploads pausam; o excedente tem 30 dias de carência e permanece recuperável até o dia 90.`,
        to: candidate.email,
      });
      await finishStorageNotice(env, candidate.notice, null);
      delivered += 1;
    } catch {
      await finishStorageNotice(env, candidate.notice, "delivery_failed");
      failed += 1;
    }
  }
  const pending = Math.max(0, candidates.length - delivered);
  console.info("storage_expiry_notices", JSON.stringify({ delivered, failed, pending }));
  return { delivered, failed, pending };
}

export async function cleanupOldRecords(env: CloudEnv, days = FREE_CLOUD_RETENTION_DAYS) {
  const now = currentDate();
  const nowIso = now.toISOString();
  const retentionDays = Number.isFinite(days)
    ? Math.max(FREE_CLOUD_RETENTION_DAYS, days)
    : FREE_CLOUD_RETENTION_DAYS;
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  let deletedCount = 0;
  let deletedExtensionCodeCount = 0;
  let deletedWebSessionCount = 0;
  if (env.DB) {
    const result = await env.DB.prepare(
      "SELECT id FROM sessions WHERE "
      + "(retention_expires_at IS NOT NULL AND retention_expires_at <= ?) OR "
      + "(retention_expires_at IS NULL AND created_at < ? "
      + "AND (is_permanent = 0 OR is_permanent IS NULL))",
    ).bind(nowIso, cutoff).all();
    const sessions = result.results || [];
    // PIN-137: a swept row always removes `shots/<own id>.png`, the object its
    // own id names, and never the object another session's id names — whatever
    // its stored shot reference says. No holder lookup is needed any more:
    // only the row that owns a shot can ever have pointed at it.
    if (env.PINAR_BUCKET) {
      await Promise.all(sessions.map((session) => env.PINAR_BUCKET?.delete(shotObjectKey(String(session.id || "")))));
    }
    await env.DB.prepare(
      "DELETE FROM sessions WHERE "
      + "(retention_expires_at IS NOT NULL AND retention_expires_at <= ?) OR "
      + "(retention_expires_at IS NULL AND created_at < ? "
      + "AND (is_permanent = 0 OR is_permanent IS NULL))",
    ).bind(nowIso, cutoff).run();
    await env.DB.prepare(
      "DELETE FROM agent_executions WHERE capture_id NOT IN (SELECT id FROM sessions)",
    ).run();
    await env.DB.prepare(
      "DELETE FROM pin_review_events WHERE capture_id NOT IN (SELECT id FROM sessions)",
    ).run();
    await env.DB.prepare(
      "DELETE FROM pin_reviews WHERE capture_id NOT IN (SELECT id FROM sessions)",
    ).run();
    await env.DB.prepare(
      "DELETE FROM pin_comments WHERE capture_id NOT IN (SELECT id FROM sessions)",
    ).run();
    if (await cloudPinIndexReady(env.DB)) {
      await env.DB.prepare(
        "DELETE FROM pin_index WHERE session_id NOT IN (SELECT id FROM sessions)",
      ).run();
    }
    deletedCount = sessions.length;
    const cleanupResults = await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM extension_codes WHERE expires_at <= ? OR used_at IS NOT NULL",
      ).bind(nowIso),
      env.DB.prepare(
        "DELETE FROM web_sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)",
      ).bind(nowIso, cutoff),
    ]) as { meta?: { changes?: number } }[];
    deletedExtensionCodeCount = Number(cleanupResults[0]?.meta?.changes || 0);
    deletedWebSessionCount = Number(cleanupResults[1]?.meta?.changes || 0);
  } else {
    const expired = Array.from(memorySessions.values()).filter((session) => {
      const retentionExpiresAt = memorySessionRetentionExpiresAt.get(session.id);
      return retentionExpiresAt
        ? retentionExpiresAt <= nowIso
        : !session.isPermanent && session.createdAt < cutoff;
    });
    // PIN-137: same rule as the SQL sweep — a swept session always removes the
    // object its own id names, never the object another session's id names.
    if (env.PINAR_BUCKET) {
      await Promise.all(expired.map((session) => env.PINAR_BUCKET?.delete(shotObjectKey(session.id))));
    }
    for (const session of expired) {
      memorySessions.delete(session.id);
      memorySessionRetentionExpiresAt.delete(session.id);
      deleteMemoryExecutionsForCapture(session.id);
      deleteMemoryReviewsForCapture(session.id);
      deleteMemoryPinIndexForSession(session.id);
    }
    deletedCount = expired.length;
    for (const [codeHash, code] of memoryExtensionCodes) {
      if (!code.usedAt && code.expiresAt > nowIso) continue;
      memoryExtensionCodes.delete(codeHash);
      deletedExtensionCodeCount += 1;
    }
    for (const [tokenHash, session] of memoryWebSessions) {
      if (session.expiresAt > nowIso && (!session.revokedAt || session.revokedAt > cutoff)) continue;
      memoryWebSessions.delete(tokenHash);
      deletedWebSessionCount += 1;
    }
  }
  if (env.DB) {
    const authCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("DELETE FROM auth_events WHERE created_at < ?").bind(authCutoff).run();
  }
  const assistantCutoff = new Date(now.getTime() - ASSISTANT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const assistantThreads = await cleanupAssistantThreads(env, assistantCutoff);
  // The margin monitor's records: index costs and claimed email days, after 30 days.
  const assistantMargin = await cleanupAssistantMarginRecords(env, now);
  return { assistantMargin, assistantThreads, cutoff, deletedCount, deletedExtensionCodeCount, deletedWebSessionCount };
}

export async function authorizeCloudAppRequest(request: Request, env: CloudEnv) {
  return Boolean(await resolvePrincipal(request, env));
}

const MCP_MAX_AGGREGATE_SESSIONS = 200;
const MCP_MAX_AGGREGATE_PINS_BYTES = 512 * 1024;

// Actor of a Cloud MCP tool call: an authenticated agent key (the /api/mcp
// endpoint) or the logged-in web user (the assistant, which runs the tools
// as the person themselves, never with an agent key). The user behaves like
// an account-scoped key: with `writes: false` (the assistant turn) it reads
// and every write is refused; with `writes: true` (only the confirm and
// undo of a proposal, F2 contract section 3) it passes the write guards
// like a `full` key, still under each handler's owner checks, and its
// writes are recorded as the person, the way the web app records them.
interface CloudMcpContext {
  actor: CloudMcpActor;
  env: CloudEnv;
  origin: string;
  // The id the call's creation uses (a confirmed assistant proposal names
  // it before the write, #161); absent, each creation generates its own.
  presetId?: string;
  // Told the values a creation decides itself (a pin's number, a session's
  // collection) before its write, so a confirmed proposal's receipt holds
  // them in that write's batch (#161).
  onDecided?: (values: AssistantDecidedValues) => void;
  principal: Principal;
}

function isMcpResourceType(value: string): value is ShareToken["resourceType"] {
  return MCP_RESOURCE_TYPES.some((resourceType) => resourceType === value);
}

async function mcpRequireAggregateLimit(env: CloudEnv, query: string, ...values: string[]) {
  if (!env.DB) throw new McpToolError("Cloud storage unavailable", { code: "INTERNAL", key: "errors.common.internal" });
  const row = await env.DB.prepare(query).bind(...values).first();
  if (Number(row?.count || 0) > MCP_MAX_AGGREGATE_SESSIONS
    || Number(row?.bytes || 0) > MCP_MAX_AGGREGATE_PINS_BYTES) {
    throw new McpToolError("Aggregate is too large; list and read individual sessions instead", {
      code: "TOO_LARGE",
      key: "errors.mcp.aggregateTooLarge",
    });
  }
}

async function mcpSessionSummaries(
  context: CloudMcpContext,
  query: string,
  limit: number,
  collectionId: string,
  batchId: string,
  offset: number,
) {
  if (!context.env.DB) {
    const sessions = await listSessions(context.env, context.principal, query, String(limit), collectionId, batchId, String(offset));
    return sessions.map((session) => ({
      batchId: session.batchId,
      collectionId: session.collectionId,
      createdAt: session.createdAt,
      ...(session.filedBy === "auto" ? { filedBy: "auto" as const } : {}),
      id: session.id,
      pinCount: session.pinCount ?? session.pins.length,
      title: session.page.title,
      url: session.page.url,
    }));
  }
  const collaborator = collectionId ? await isCollectionCollaborator(context.env, context.principal, collectionId) : false;
  const clauses = [collaborator ? "collection_id = ?" : "user_id = ?"];
  const values: Array<number | string> = [collaborator ? collectionId : context.principal.id];
  if (collectionId && !collaborator) {
    clauses.push("collection_id = ?");
    values.push(collectionId);
  }
  if (batchId) {
    clauses.push("batch_id = ?");
    values.push(batchId);
  }
  if (query) {
    clauses.push("(title LIKE ? OR url LIKE ? OR pins_json LIKE ?)");
    values.push(`%${query}%`, `%${query}%`, `%${query}%`);
  }
  const order = collectionId ? "position ASC" : "created_at DESC";
  const rows = await context.env.DB.prepare(
    `SELECT id, title, url, pin_count, created_at, collection_id, batch_id, filed_by FROM sessions WHERE ${clauses.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`,
  ).bind(...values, limit, offset).all();
  return (rows.results || []).map((row) => ({
    batchId: row.batch_id || null,
    collectionId: row.collection_id || null,
    createdAt: row.created_at,
    ...(row.filed_by === "auto" ? { filedBy: "auto" as const } : {}),
    id: row.id,
    pinCount: row.pin_count,
    title: row.title,
    url: row.url,
  }));
}

function cloudMcpServices(context: CloudMcpContext): CloudMcpServices {
  const { env, onDecided, presetId, principal } = context;
  return {
    listShareTokens: () => listShareTokens(env, principal.id),
    writeOwnerDeliveryPreferences: (patch) => writeOwnerDeliveryPreferences(env, principal.id, patch),
    listAgentKeys: () => listAgentKeys(env, principal.id),
    listAgentKeyAuditEvents: (options) => listAgentKeyAuditEvents(env, principal.id, options),
    createAgentKey: (input) => createAgentKey(env, {
      ...input, accountId: principal.id, id: newAgentKeyId(), now: currentDate().toISOString(), permission: "read",
    }),
    revokeAgentKey: (id) => revokeAgentKey(env, principal.id, id, currentDate().toISOString()),
    canCreateAgentKeyForResource: async (resourceType, resourceId) => {
      const account = await findAccountById(env, principal.id);
      return Boolean(account && await canCreateAgentKeyForResource(env, account, resourceType, resourceId));
    },
    listCollaborators: async (collectionId) => {
      if (env.DB) {
        const rows = await env.DB.prepare(`
          SELECT id, email, status, created_at, accepted_at, revoked_at FROM collection_collaborators
          WHERE collection_id = ? AND status IN ('pending', 'accepted') ORDER BY created_at ASC
        `).bind(collectionId).all();
        return (rows.results || []).map((row) => ({
          id: String(row.id), email: String(row.email), status: row.status === "accepted" ? "accepted" : "pending",
          createdAt: typeof row.created_at === "string" ? row.created_at : null,
          acceptedAt: typeof row.accepted_at === "string" ? row.accepted_at : null,
          revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
        }));
      }
      return Array.from(memoryCollectionCollaborators.values())
        .filter((item) => item.collectionId === collectionId && (item.status === "pending" || item.status === "accepted"))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((item) => ({
          id: item.id, email: item.email, status: item.status === "accepted" ? "accepted" : "pending",
          createdAt: item.createdAt, acceptedAt: item.acceptedAt ?? null, revokedAt: item.revokedAt ?? null,
        }));
    },
    inviteCollaborator: (collectionId, email, keyId) => inviteCollectionCollaborator(env, principal, collectionId, email, keyId),
    revokeCollaborator: (collectionId, collaboratorId, keyId) => revokeCollectionCollaborator(env, collectionId, collaboratorId, principal.id, keyId),
    createShareToken: (resourceType, resourceId, expiresAt) => createShareToken(env, resourceType, resourceId, principal.id, expiresAt),
    revokeShareToken: (resourceType, resourceId) => revokeShareToken(env, resourceType, resourceId, principal.id),
    findOwnedCollection: (collectionId) => findOwnedCollection(env, principal, collectionId),
    moveSession: (sessionId, collectionId) => moveSession(env, principal, sessionId, collectionId),
    reorderSessionIds: (collectionId, ids) => reorderSessionIds(env, principal, collectionId, ids),
    createMcpSession: (input, batchId) => createMcpSession(env, principal, input, batchId, presetId, onDecided),
    updateMcpSession: (sessionId, changes) => updateMcpSession(env, principal, sessionId, changes),
    createMcpPin: (sessionId, input) => createMcpPin(env, principal, sessionId, input, presetId, onDecided),
    deleteMcpPin: (sessionId, pinId) => deleteMcpPin(env, principal, sessionId, pinId),
    persistSession: (session, batchId, options) => persistSession(env, session, batchId, options),
    findPinComment: (sessionId, commentId) => findPinComment(env, sessionId, commentId),
    insertPinComment: (session, pinId, actor, body) => insertPinComment(env, session, pinId, actor, body, presetId),
    updatePinCommentBody: (sessionId, pinId, commentId, body) => updatePinCommentBody(env, sessionId, pinId, commentId, body),
    deletePinComment: (sessionId, pinId, commentId) => deletePinComment(env, sessionId, pinId, commentId),
    applyCloudPinReview: (session, pinId, action, actor) => applyCloudPinReview(env, session, pinId, action, actor),
    deleteMcpSession: async (sessionId) => {
      if (!SESSION_ID_PATTERN.test(sessionId)) throw new McpToolError("Session not found");
      // PIN-137: same rule as the REST delete — deleting session X always
      // removes `shots/<X>.png`, the object its own id names, whatever its
      // stored shot reference says.
      if (env.DB) {
        const existing = await env.DB.prepare("SELECT id FROM sessions WHERE id = ? AND user_id = ?")
          .bind(sessionId, principal.id).first();
        if (!existing) throw new McpToolError("Session not found");
        try {
          const pinIndex = await cloudPinIndexReady(env.DB);
          await env.DB.batch([
            env.DB.prepare("DELETE FROM agent_executions WHERE capture_id = ? AND owner_id = ?")
              .bind(sessionId, principal.id),
            env.DB.prepare("DELETE FROM pin_review_events WHERE capture_id = ?").bind(sessionId),
            env.DB.prepare("DELETE FROM pin_reviews WHERE capture_id = ?").bind(sessionId),
            env.DB.prepare("DELETE FROM pin_comments WHERE capture_id = ?").bind(sessionId),
            ...(pinIndex ? [env.DB.prepare("DELETE FROM pin_index WHERE session_id = ?").bind(sessionId)] : []),
            env.DB.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").bind(sessionId, principal.id),
          ]);
        } catch (error) {
          if (error instanceof McpToolError) throw error;
          throw new McpToolError("Session deletion failed", { code: "INTERNAL", key: "errors.common.internal" });
        }
      } else {
        const existing = memorySessions.get(sessionId);
        if (!existing || existing.userId !== principal.id) throw new McpToolError("Session not found");
        memorySessions.delete(sessionId);
        deleteMemoryExecutionsForCapture(sessionId, principal.id);
        deleteMemoryReviewsForCapture(sessionId);
        deleteMemoryPinIndexForSession(sessionId);
      }
      if (env.PINAR_BUCKET) await env.PINAR_BUCKET.delete(shotObjectKey(sessionId)).catch(() => undefined);
      return true;
    },
    agentKeyCoversResource: (key, resourceType, resourceId) => agentKeyCoversResource(env, { key, principal }, resourceType, resourceId),
    createProject: (name) => createProject(env, principal, name, DEFAULT_PROJECT_ICON, presetId),
    renameProject: (projectId, name) => renameProject(env, principal, projectId, name),
    reorderProjects: (ids) => reorderProjects(env, principal, ids),
    deleteProjectContainer: (projectId) => deleteProjectContainer(env, principal, projectId),
    createCollection: (projectId, name, parentId) => createCollection(env, principal, projectId, name, parentId, presetId),
    renameCollection: (collectionId, name) => renameCollection(env, principal, collectionId, name),
    reorderCollections: (projectId, items) => reorderCollections(env, principal, projectId, items),
    deleteCollectionContainer: (collectionId) => deleteCollectionContainer(env, principal, collectionId),
    createBatch: (label) => createBatch(env, principal, label, presetId),
    renameBatch: (batchId, label) => renameBatch(env, principal, batchId, label),
    finishBatch: (batchId) => finishBatch(env, principal, batchId, currentDate().toISOString()),
    deleteBatch: (batchId) => deleteBatch(env, principal, batchId),
    listProjects: () => listProjects(env, principal),
    listCollections: (projectId) => listCollections(env, principal, projectId),
    getRawCollection: (collectionId) => getRawCollection(env, collectionId),
    getRawSession: (sessionId) => getRawSession(env, sessionId),
    listSessions: (query, limit, collectionId, batchId, offset) => listSessions(env, principal, query, limit, collectionId, batchId, offset),
    sessionSummaries: (query, limit, collectionId, batchId, offset) => mcpSessionSummaries(context, query, limit, collectionId, batchId, offset),
    requireAggregateLimit: (query, ...values) => mcpRequireAggregateLimit(env, query, ...values),
    findPrivateProject: (projectId) => findPrivateProject(env, principal, projectId),
    findAccessibleCollection: (collectionId) => findAccessibleCollection(env, principal, collectionId),
    listCollectionSessions: (collectionId) => listCollectionSessions(env, principal, collectionId),
    readOwnerDeliveryPreferences: () => readOwnerDeliveryPreferences(env, principal.id),
    findAccessibleSession: (sessionId) => findAccessibleSession(env, principal, sessionId),
    findOwnedSession: (sessionId) => findOwnedSession(env, principal, sessionId),
    decorateCloudSession: (session) => decorateCloudSession(env, session),
    listAgentExecutions: (sessionId) => listAgentExecutions(env, sessionId),
    listPinReviews: (sessionId) => listPinReviews(env, sessionId),
    listPinComments: (sessionId) => listPinComments(env, sessionId),
    getBatch: (batchId) => getBatch(env, principal, batchId),
    listBatches: () => listBatches(env, principal),
  };
}

// A script call is logged as a request of its own, with `via` appended to
// the line logMcpRequest writes. The formatter in mcp/request-log.ts is
// shared with direct calls and cannot be changed here; patching console.info
// only for this synchronous call keeps direct-call lines byte for byte.
function logCodeModeCall(summary: McpRequestSummary, keyId: string, requestId: string | null, toolsets: string) {
  const info = console.info;
  console.info = (message?: unknown, ...args: unknown[]) => {
    info.call(console, `${String(message)} via=${JSON.stringify("pinar.execute")}`, ...args);
  };
  try {
    logMcpRequest(summary, keyId, requestId, toolsets);
  } finally {
    console.info = info;
  }
}

function mcpHandlers(context: CloudMcpContext): McpProtocolHandlers {
  const toolContext: CloudMcpToolContext = {
    now: () => currentDate().getTime(),
    actor: context.actor,
    origin: context.origin,
    principal: context.principal,
    services: cloudMcpServices(context),
  };
  return {
    async callTool(name, args) {
      const required = Object.hasOwn(CLOUD_TOOL_SCOPES, name) ? CLOUD_TOOL_SCOPES[name] : undefined;
      const actor = context.actor;
      if (!required || (actor.kind === "agent_key" && !required.every((scope) => actor.key.scopes.includes(scope)))) {
        throw new McpToolError("Unknown tool", { code: "NOT_FOUND", key: "errors.mcp.unknownTool" });
      }
      if (Object.hasOwn(CLOUD_READ_TOOLS, name)) return CLOUD_READ_TOOLS[name].run(toolContext, args);
      if (Object.hasOwn(CLOUD_WRITE_TOOLS, name)) return CLOUD_WRITE_TOOLS[name].run(toolContext, args);
      throw new McpToolError("Unknown tool", { code: "NOT_FOUND", key: "errors.mcp.unknownTool" });
    },
    caller: { clientId: context.actor.kind === "agent_key" ? context.actor.key.id : context.principal.id, principalId: context.principal.id },
    tools: CLOUD_MCP_TOOLS,
    deadlineMs: 25_000,
    internalError: { code: "INTERNAL", key: "errors.common.internal" },
    unknownToolError: { code: "NOT_FOUND", key: "errors.mcp.unknownTool" },
    toolAvailable: (name) => {
      const required = Object.hasOwn(CLOUD_TOOL_SCOPES, name) ? CLOUD_TOOL_SCOPES[name] : undefined;
      const actor = context.actor;
      return required !== undefined && (actor.kind === "user" || required.every((scope) => actor.key.scopes.includes(scope)));
    },
    onTool: logMcpTool,
  };
}

export const CODE_MODE_SERVER_INSTRUCTIONS = serverInstructions(CODE_MODE_MAX_WRITES);

// The assistant's tool host: the logged-in web user calls the Cloud MCP
// tools as themselves (no agent key). `origin` is the app origin of the
// assistant request, used by the markdown tools for viewer links, exactly
// like the /api/mcp endpoint. `writes` stays false for the turn; only the
// confirm and undo of a proposal pass true.
export function cloudAssistantToolHost(
  env: CloudEnv,
  principal: Principal,
  origin: string,
  options: { writes?: boolean } = {},
): AssistantToolHost {
  const writes = options.writes === true;
  return {
    callTool: (name, args) =>
      mcpHandlers({ actor: { kind: "user", scopes: USER_SCOPES, writes }, env, origin, principal }).callTool(name, args),
  };
}

// The id a confirmed proposal names before its creation runs (#161), in
// the format the creation generates itself.
function assistantPresetId(tool: string): string {
  return tool === "pinar.create_pin" ? crypto.randomUUID() : generateNanoId();
}

/**
 * The confirm and undo steps of the assistant's proposals over D1 (#161):
 * each MCP call writes as the person (like the writes host) over a D1
 * binding that commits the proposal's receipt in the same batch as every
 * write proving the effect (effects-cloud.ts); a creation names its id
 * first, so the receipt's intent holds it. Without D1 there is no writer:
 * the route receipts each call after it returns.
 */
export function cloudAssistantProposalWriter(env: CloudEnv, principal: Principal, origin: string): AssistantProposalWriter | undefined {
  const db = env.DB;
  if (!db) return undefined;
  const store = cloudAssistantStore(env, principal.id);
  return {
    run: (step, body) => {
      // The intent goes with the receipts until one of them committed.
      let intentWritten = false;
      // The step's preconditions (effects-cloud.ts): what its revalidation
      // read, snapshotted in the same transaction as each read and guarded
      // in each of its writes.
      const state = cloudStepState(db);
      let stateChanged = false;
      const stepReader = recordingStateReader(
        (callDb) => cloudAssistantStateReader({ ...env, DB: callDb }, principal),
        db,
        principal.id,
        (snapshots) => state.observe(snapshots),
      );
      return body({
        host: {
          async callTool(tool, args, receipt) {
            const presetId = receipt.createdKey ? assistantPresetId(tool) : undefined;
            const targetIds = cloudEffectTargets(tool, args, principal.id);
            // What the handler decides itself (a pin's number, a session's
            // collection) reaches the receipt before the batch that writes
            // it, where the intent and the expected undo plan are computed.
            const decided: AssistantDecidedValues = {};
            const effectDb = receiptD1(db, {
              createdId: presetId ?? null,
              deadlineAt: step.deadlineAt,
              leaseId: step.leaseId,
              now: step.now,
              onIntentCommitted: () => {
                intentWritten = true;
              },
              onStateChanged: () => {
                stateChanged = true;
              },
              ownerId: principal.id,
              preconditions: () => state.pass([...touchedIds(args), ...targetIds, ...(presetId ? [presetId] : [])]),
              receipt: {
                async contents() {
                  const contents = await receipt.contents(presetId ?? null, decided);
                  return { intent: intentWritten ? null : contents.intent, undo: contents.undo };
                },
                item: receipt.item,
                phase: step.phase,
                proposalId: step.proposalId,
              },
              targetIds,
              tool,
            });
            const handlers = mcpHandlers({
              actor: { kind: "user", scopes: USER_SCOPES, writes: true },
              env: { ...env, DB: effectDb },
              onDecided: (values) => {
                Object.assign(decided, values);
              },
              origin,
              ...(presetId ? { presetId } : {}),
              principal,
            });
            try {
              return await handlers.callTool(tool, args);
            } catch (error) {
              // Whatever the handler made of the aborted batch, it is a
              // changed state, never the handler's refusal.
              if (stateChanged) throw new AssistantStateChangedError();
              throw error;
            }
          },
        },
        reader: stepReader,
        store,
      });
    },
  };
}

// The assistant's state reader in the Cloud (F2 contract 1.1): only the
// person's own entities, through the owner-scoped access functions the
// write handlers use (findOwnedSession, findOwnedCollection, getBatch,
// listProjects, listCollections, listCollectionSessions, the pin comment
// reads). An entity of another account, or one only shared with the
// person, reads as null: the person cannot write there. share() resolves
// the resource like publish_share/revoke_share (mcpOwnedResource) and reads
// the active token the same way (findActiveShareToken, owned by the
// person, as revokeShareToken requires). preferences() reads the account's
// own row, like pinar.get_preferences.
export function cloudAssistantStateReader(env: CloudEnv, principal: Principal): AssistantStateReader {
  const ownedProject = async (projectId: string) =>
    (await listProjects(env, principal)).find((project) => project.id === projectId) ?? null;
  const ownedPin = async (sessionId: string, pinId: string) => {
    const session = await findOwnedSession(env, principal, sessionId);
    return session?.pins.find((pin) => (pin.pinId || pin.id) === pinId) ?? null;
  };
  const ownedResourceName = async (resourceType: ShareToken["resourceType"], resourceId: string) => {
    if (resourceType === "session") return (await findOwnedSession(env, principal, resourceId))?.page.title ?? null;
    if (resourceType === "collection") return (await findOwnedCollection(env, principal, resourceId))?.name ?? null;
    if (resourceType === "batch") return (await getBatch(env, principal, resourceId))?.label ?? null;
    return (await ownedProject(resourceId))?.name ?? null;
  };
  return {
    async batch(id) {
      const batch = await getBatch(env, principal, id);
      return batch ? { finishedAt: batch.finishedAt, id: batch.id, label: batch.label, sessionCount: batch.sessionCount } : null;
    },
    async collection(id) {
      const collection = await findOwnedCollection(env, principal, id);
      if (!collection) return null;
      return {
        id: collection.id,
        name: collection.name,
        parentId: collection.parentId ?? null,
        projectId: collection.projectId,
        sessionCount: (await listCollectionSessions(env, principal, collection.id)).length,
      };
    },
    // listCollections returns the hierarchy parents-first with siblings in
    // position order: handed back to reorder_collections as `items`, it
    // rebuilds the same parents and positions.
    async collectionPlacements(projectId) {
      if (!(await ownedProject(projectId))) return null;
      return (await listCollections(env, principal, projectId)).map((collection) => ({ id: collection.id, parentId: collection.parentId ?? null }));
    },
    async comment(sessionId, pinId, commentId) {
      if (!(await ownedPin(sessionId, pinId))) return null;
      const comment = await findPinComment(env, sessionId, commentId);
      return comment && comment.pinId === pinId ? { body: comment.body, id: comment.id } : null;
    },
    async pin(sessionId, pinId) {
      const pin = await ownedPin(sessionId, pinId);
      if (!pin) return null;
      const commentCount = (await listPinComments(env, sessionId)).filter((comment) => comment.pinId === pinId).length;
      return { comment: pin.comment || "", commentCount, id: pinId, number: pin.number };
    },
    // The person's own preferences (the public whitelist), read strictly:
    // a failed read fails the step instead of reading as the defaults.
    async preferences() {
      return publicPreferences(await selectOwnerDeliveryPreferences(env, principal.id));
    },
    async project(id) {
      const project = await ownedProject(id);
      return project ? { collectionCount: (await listCollections(env, principal, id)).length, id: project.id, name: project.name } : null;
    },
    async projectOrder() {
      return (await listProjects(env, principal)).map((project) => project.id);
    },
    async session(id) {
      const session = await findOwnedSession(env, principal, id);
      if (!session) return null;
      return {
        batchId: cloudSessionBatchId(session),
        collectionId: session.collectionId ?? "",
        id: session.id,
        pinCount: session.pinCount ?? session.pins.length,
        title: session.page.title,
      };
    },
    // The person's sessions of the collection in position order: the set
    // reorder_sessions updates (reorderSessionIds).
    async sessionOrder(collectionId) {
      if (!(await findOwnedCollection(env, principal, collectionId))) return null;
      return (await listCollectionSessions(env, principal, collectionId)).map((session) => session.id);
    },
    async share(resourceType, resourceId) {
      if (!isMcpResourceType(resourceType)) return null;
      const name = await ownedResourceName(resourceType, resourceId);
      if (name === null) return null;
      const token = await findActiveShareToken(env, resourceType, resourceId);
      return { active: Boolean(token && token.ownerId === principal.id), name };
    },
  };
}

export async function handleCloudMcpRequest(request: Request, env: CloudEnv, runtime: PinarRequestContext = {}) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  if (origin && origin !== url.origin) {
    return json({ code: "FORBIDDEN", key: "errors.common.forbiddenOrigin" }, 403, { "Cache-Control": "private, no-store" });
  }
  const actor = await resolveAgentActor(request, env);
  if (actor instanceof Response) return actor;
  const toolsets = parseToolsets(url);
  if (toolsets instanceof Response) return toolsets;
  const context = actor.context;
  const handlers = mcpHandlers({
    actor: { key: context.key, kind: "agent_key" },
    env,
    origin: url.origin,
    principal: context.principal,
  });
  const tools = toolsForScopes(context.key.scopes, toolsets);
  handlers.tools = tools;
  if (env.PINAR_MCP_CODE_MODE === "on") {
    const directCallTool = handlers.callTool;
    const requestId = request.headers.get("x-request-id");
    const selectedToolsets = toolsets?.join(",") ?? "";
    const protocol = request.headers.get("mcp-protocol-version") ?? undefined;
    const scriptCallTool: McpProtocolHandlers["callTool"] = async (name, args, signal) => {
      logCodeModeCall({ method: "tools/call", protocol, tool: name }, context.key.id, requestId, selectedToolsets);
      const started = performance.now();
      let outcome: "ok" | "error" | "timeout" = "ok";
      try {
        signal?.throwIfAborted();
        const live = await authenticateAgentActor(request, env, runtime);
        signal?.throwIfAborted();
        if (!live) throw new CodeModeUnauthorizedError();
        return await mcpHandlers({
          actor: { key: live.key, kind: "agent_key" },
          env,
          origin: url.origin,
          principal: live.principal,
        }).callTool(name, args);
      } catch (error) {
        outcome = error instanceof McpToolError && error.code === "TIMEOUT" ? "timeout" : "error";
        throw error;
      } finally {
        handlers.onTool?.(name, outcome, Math.round(performance.now() - started));
      }
    };
    const codeMode = codeModeMcpHandlers({
      tools,
      isRead: (name) => Object.hasOwn(CLOUD_READ_TOOLS, name),
      callTool: directCallTool,
      scriptCallTool,
      surface: "cloud",
    });
    handlers.tools = codeMode.tools;
    handlers.callTool = codeMode.callTool;
    handlers.toolAvailable = (name) => codeMode.tools.some((tool) => tool.name === name);
    handlers.instructions = CODE_MODE_SERVER_INSTRUCTIONS;
  } else {
    handlers.instructions = SERVER_INSTRUCTIONS;
  }
  handlers.portableLegacySessions = true;
  let logged = false;
  handlers.onRequest = (summary) => {
    logged = true;
    logMcpRequest(summary, context.key.id, request.headers.get("x-request-id"), toolsets?.join(",") ?? "");
  };
  try {
    return await handleMcpProtocolRequest(request, handlers);
  } finally {
    if (!logged) logMcpRequest({}, context.key.id, request.headers.get("x-request-id"), toolsets?.join(",") ?? "");
  }
}

// ---------- assistant model chain (F4 contract §1 and §4) ----------

// One circuit breaker per process, shared by every turn (F4 contract §1).
// Created on first use: chain.ts pulls in the AI SDK and is loaded lazily.
let cloudAssistantBreaker: AssistantCircuitBreaker | null = null;
// An invalid ASSISTANT_CHAIN is logged once per process.
let cloudAssistantChainErrorLogged = false;

// The deployment half of the Cloud assistant gate (decisions A3 and A46,
// F4 contract §4), with the chain it opens; null when it is off. The
// environment never decides the provider (A46): the same chain and the
// same configuration answer the same in every environment, and
// - ASSISTANT_ENABLED is "true";
// - the chain, ASSISTANT_CHAIN or else appliance:<AI_MODEL>, is valid;
// - a chain with an appliance link has the OpenAI-compatible endpoint of
//   AI_BASE_URL (AI_BASE_URL and AI_API_KEY);
// - a chain with a gateway link has AI_GATEWAY_API_KEY.
// An invalid chain turns the assistant off and logs
// assistant_chain_config_error with the reason only, never a value. The
// chain module is imported lazily (it pulls in the AI SDK), only once the
// switch is on.
async function cloudAssistantChain(env: CloudEnv): Promise<AssistantChainLink[] | null> {
  if (env.ASSISTANT_ENABLED !== "true") return null;
  const csv = env.ASSISTANT_CHAIN?.trim() ? env.ASSISTANT_CHAIN : env.AI_MODEL ? `appliance:${env.AI_MODEL}` : "";
  if (!csv) return null;
  let chainModule: typeof import("./assistant/chain");
  try {
    chainModule = await import("./assistant/chain");
  } catch {
    return null;
  }
  const { AssistantChainConfigError, parseAssistantChain } = chainModule;
  let chain: AssistantChainLink[];
  try {
    chain = parseAssistantChain(csv);
  } catch (error) {
    if (!cloudAssistantChainErrorLogged) {
      cloudAssistantChainErrorLogged = true;
      console.error(JSON.stringify({
        message: "assistant_chain_config_error",
        reason: error instanceof AssistantChainConfigError ? error.reason : "invalid",
      }));
    }
    return null;
  }
  if (chain.some((link) => link.hub === "appliance") && !(env.AI_BASE_URL && env.AI_API_KEY)) return null;
  if (chain.some((link) => link.hub === "gateway") && !env.AI_GATEWAY_API_KEY) return null;
  return chain;
}

async function cloudAssistantDeploymentEnabled(env: CloudEnv): Promise<boolean> {
  return (await cloudAssistantChain(env)) !== null;
}

// The Cloud assistant gate (decision A3): the deployment gate (its chain),
// then the Pro plan. The order matters: a disabled deployment reports
// "disabled" even for a non-Pro principal.
function assistantStatusFor(chain: AssistantChainLink[] | null, principal: Principal): AssistantStatus {
  if (!chain) return { available: false, reason: "disabled" };
  if (!planIncludesAi(principal.plan)) return { available: false, reason: "requires_pro" };
  return { available: true, reason: null };
}

async function cloudAssistantStatus(env: CloudEnv, principal: Principal): Promise<AssistantStatus> {
  return assistantStatusFor(await cloudAssistantChain(env), principal);
}

// ---------- pin search (F3 contract §3.3) ----------

// D1 caps one query at 100 bound parameters; the IN lists are cut below it.
const PIN_SEARCH_IN_CHUNK = 90;

function pinSessionRow(row: Record<string, unknown>): CloudPinSessionRow {
  return { createdAt: String(row.created_at || ""), id: String(row.id || ""), ownerId: String(row.user_id || "") };
}

function memoryPinSessionRows(filter: (session: Session) => boolean, limit: number): CloudPinSessionRow[] {
  return Array.from(memorySessions.values())
    .filter((session) => session.pins.length > 0 && filter(session))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .slice(0, limit)
    .map((session) => ({ createdAt: session.createdAt, id: session.id, ownerId: session.userId || "" }));
}

// What a pin source of the principal reads (CloudPinSourceData), through
// the Cloud's own access rules. `shared: true` (a search) adds the
// collections where the principal collaborates: every collaboration row of
// the person is a candidate and isCollectionCollaborator keeps the accepted
// ones of an owner on Pro, the rule of mcpSessionSummaries; session(id)
// asks findAccessibleSession. `shared: false` (the cron, as the owner) sees
// only the owner's sessions (findOwnedSession). Exported for the ownership
// tests of its `shot()` (PIN-139): the assistant's own access to a screenshot
// is this function's, not a stub's.
export function cloudPinSourceData(env: CloudEnv, principal: Principal, options: { shared: boolean }): CloudPinSourceData {
  return {
    async ownedSessions(limit) {
      if (env.DB) {
        const rows = await env.DB.prepare(
          "SELECT id, user_id, created_at FROM sessions WHERE user_id = ? AND pin_count > 0 ORDER BY created_at DESC, id ASC LIMIT ?",
        ).bind(principal.id, limit).all();
        return (rows.results || []).map(pinSessionRow);
      }
      return memoryPinSessionRows((session) => session.userId === principal.id, limit);
    },
    async sharedSessions(limit) {
      if (!options.shared || principal.kind !== "account") return [];
      let candidates: string[];
      if (env.DB) {
        const rows = await env.DB.prepare(
          "SELECT DISTINCT collection_id FROM collection_collaborators WHERE user_id = ?",
        ).bind(principal.id).all();
        candidates = (rows.results || []).map((row) => String(row.collection_id || ""));
      } else {
        candidates = [...new Set(Array.from(memoryCollectionCollaborators.values())
          .filter((collab) => collab.userId === principal.id)
          .map((collab) => collab.collectionId))];
      }
      const collectionIds: string[] = [];
      for (const id of candidates) {
        if (await isCollectionCollaborator(env, principal, id)) collectionIds.push(id);
      }
      if (collectionIds.length === 0) return [];
      if (!env.DB) {
        const allowed = new Set(collectionIds);
        return memoryPinSessionRows((session) => Boolean(session.collectionId) && allowed.has(session.collectionId!), limit);
      }
      const sessions: CloudPinSessionRow[] = [];
      for (let start = 0; start < collectionIds.length; start += PIN_SEARCH_IN_CHUNK) {
        const chunk = collectionIds.slice(start, start + PIN_SEARCH_IN_CHUNK);
        const rows = await env.DB.prepare(
          `SELECT id, user_id, created_at FROM sessions WHERE collection_id IN (${chunk.map(() => "?").join(", ")}) AND pin_count > 0 ORDER BY created_at DESC, id ASC LIMIT ?`,
        ).bind(...chunk, limit).all();
        sessions.push(...(rows.results || []).map(pinSessionRow));
      }
      return sessions;
    },
    session(id) {
      return options.shared ? findAccessibleSession(env, principal, id) : findOwnedSession(env, principal, id);
    },
    comments(sessionId) {
      return listPinComments(env, sessionId);
    },
    async shot(sessionId) {
      if (!env.PINAR_BUCKET) return null;
      // PIN-137: the object is read under the session's own id, so the row has
      // to own it. A row whose stored shot names another session (a legacy
      // pointer) indexes no screenshot, exactly as every other reader of
      // `shots/<id>.png` answers for such a row.
      const stored = options.shared
        ? await findAccessibleSession(env, principal, sessionId)
        : await findOwnedSession(env, principal, sessionId);
      if (!stored || stored.shotId !== sessionId) return null;
      const object = await env.PINAR_BUCKET.get(shotObjectKey(sessionId));
      if (!object) return null;
      return new Uint8Array(await new Response(object.body).arrayBuffer());
    },
  };
}

/**
 * The pin search of the principal for the assistant turn, only while the
 * assistant is available to them (A3); undefined otherwise, so the tool is
 * not offered and nothing is indexed.
 */
export async function cloudPinSearch(
  env: CloudEnv,
  principal: Principal,
  options: { fetch?: typeof fetch } = {},
): Promise<PinSearchService | undefined> {
  if (!(await cloudAssistantStatus(env, principal)).available) return undefined;
  // Loaded lazily, like the assistant HTTP layer: it pulls in the AI SDK.
  const { createCloudPinSearch } = await import("./assistant/retrieval/runtime-cloud");

  return createCloudPinSearch({
    data: cloudPinSourceData(env, principal, { shared: true }),
    env,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    now: currentDate,
    recordIndexCost: cloudIndexCostRecorder(env),
  });
}

// The index-cost recorder of the retrieval calls through the gateway (F4
// contract §3): each cost becomes a row of assistant_index_costs at the
// Cloud's clock, for the margin monitor. Only the gateway calls use it; a
// failure is caught there (recordIndexCost in retrieval/gateway.ts).
function cloudIndexCostRecorder(env: CloudEnv): (entry: AssistantIndexCostEntry) => Promise<void> {
  return (entry) => recordAssistantIndexCost(env, entry, currentDate());
}

// The credits of a Cloud turn (F4 contract §2, decision A39): the turn
// reserves ASSISTANT_TURN_CREDITS under turn:<assistant message id> for the
// resource assistant:<thread id>, with the model the chain starts from; the
// UNIQUE (owner, request id) keeps a second reservation of the same message
// from charging again. A refund is not a payment (F4d): a refunded row is
// not re-reserved by a retry of the same request — the metered gate finds
// it and answers 503 without a new charge. Only the run that created the
// reservation settles it: one that finds it open or settled gets inProgress
// (409), with no ending of its own. Consuming records the model that
// answered, the tokens, the cost and result_json; a refund that fails is
// logged and left to the sweeper.
export function cloudAssistantTurnMeter(
  env: CloudEnv,
  principal: Principal,
  model: string,
): NonNullable<AssistantRequestDeps["meterTurn"]> {
  return async ({ messageId, threadId }) => {
    const account = await findAccountById(env, principal.id);
    if (account) await ensureInitialProCredits(env, account);
    const reservation = await reserveAiCreditUsage(
      env,
      principal,
      ASSISTANT_TURN_REQUEST_PREFIX + messageId,
      ASSISTANT_TURN_RESOURCE_PREFIX + threadId,
      { credits: ASSISTANT_TURN_CREDITS, feature: "assistant_turn", model },
    );
    if (!reservation) {
      return { aiCredits: await aiCreditBalance(env, principal), creditsRequired: ASSISTANT_TURN_CREDITS, reserved: false };
    }
    if (reservation.kind === "existing") return { inProgress: true, reserved: false };
    const usage = reservation.usage;
    return {
      consume: (charge) => completeAiCreditUsage(
        env,
        usage,
        charge.resultJson,
        charge.inputTokens,
        charge.outputTokens,
        charge.costUsdMicros,
        charge.model,
      ),
      refund: async (errorCode) => {
        try {
          // Never after the sweeper consumed it: one settlement per turn.
          await refundAiCreditUsage(env, usage, errorCode, true);
        } catch (error) {
          console.error("ai_credit_refund_failed", JSON.stringify({ error: String(error), usageId: usage.id }));
          throw error;
        }
      },
      reserved: true,
    };
  };
}

// The AssistantEndpoint of a chain link: the appliance as before, or the
// gateway's OpenAI-compatible endpoint (F4 contract §4) with its key.
function cloudAssistantEndpoint(env: CloudEnv, link: AssistantChainLink): AssistantEndpoint {
  return link.hub === "gateway"
    ? {
        apiKey: env.AI_GATEWAY_API_KEY,
        baseUrl: "https://ai-gateway.vercel.sh/v1",
        kind: "openai-compatible",
        model: link.model,
        thinkingControl: false,
      }
    : {
        apiKey: env.AI_API_KEY,
        baseUrl: env.AI_BASE_URL ?? "",
        kind: "appliance",
        model: link.model,
        thinkingControl: true,
      };
}

// /api/assistant/* for the logged-in web user (contract section 2): only an
// account principal is admitted; the global mutation-origin check in
// handleCloudApiRequest already guards the POST and the DELETE.
async function cloudAssistantRoutes(request: Request, env: CloudEnv, runtime: PinarRequestContext): Promise<Response> {
  try {
    return await cloudAssistantRoutesUnguarded(request, env, runtime);
  } catch {
    // Any failure before or around the assistant layer (session lookup,
    // config, the lazy SDK import) gets the defined unavailable answer; the
    // original error may carry internals and is not logged. Built here
    // because the assistant module itself may be what failed to load.
    return Response.json(
      { code: "assistant_unavailable", error: "The assistant is unavailable" },
      { headers: { "Cache-Control": "no-store" }, status: 503 },
    );
  }
}

async function cloudAssistantRoutesUnguarded(request: Request, env: CloudEnv, runtime: PinarRequestContext): Promise<Response> {
  const principal = await resolvePrincipal(request, env);
  if (!principal || principal.kind !== "account") {
    return json({ code: "unauthorized", error: "Unauthorized" }, 401);
  }
  const chain = await cloudAssistantChain(env);
  const status = assistantStatusFor(chain, principal);
  // The assistant HTTP layer pulls in the AI SDK: loaded lazily so the
  // worker's initial module graph and cold start stay free of it. (On EdgeR
  // the SDK's @vercel/oidc dependency is replaced by a stub, see
  // vite.config.edger.ts.)
  const { handleAssistantRequest } = await import("./assistant/http");
  const { assistantChainLinkName, assistantChainModel, assistantChainOpen, createAssistantCircuitBreaker } = await import("./assistant/chain");
  const breaker = cloudAssistantBreaker ??= createAssistantCircuitBreaker();
  const origin = new URL(request.url).origin;
  const pinSearch = await cloudPinSearch(env, principal);
  const proposalWriter = cloudAssistantProposalWriter(env, principal, origin);
  const deps: Parameters<typeof handleAssistantRequest>[1] = {
    codeMode: assistantCodeModeEnabled(env.PINAR_ASSISTANT_CODE_MODE),
    // The endpoint of the chain's first link, which the turn starts from;
    // null (503 assistant_unavailable) with the gate off or every link's
    // breaker open.
    endpoint: async () => (chain && !assistantChainOpen(chain, breaker) ? cloudAssistantEndpoint(env, chain[0]) : null),
    model: (_endpoint, context) =>
      assistantChainModel({
        appliance: env.AI_BASE_URL && env.AI_API_KEY ? { apiKey: env.AI_API_KEY, baseUrl: env.AI_BASE_URL } : null,
        breaker,
        chain: chain ?? [],
        context,
        gateway: env.AI_GATEWAY_API_KEY
          ? { apiKey: env.AI_GATEWAY_API_KEY, zeroDataRetention: env.AI_GATEWAY_ZERO_DATA_RETENTION === "true" }
          : null,
      }),
    // 3 credits a turn (F4 contract §2); the model the chain starts from is
    // the reservation's until the link that answered replaces it.
    meterTurn: cloudAssistantTurnMeter(env, principal, chain ? assistantChainLinkName(chain[0]) : ""),
    ...(pinSearch ? { pinSearch } : {}),
    rateLimitTurn: () =>
      withinRateLimits(env, "assistant-turn", [
        { limit: 20, scope: `account:${principal.id}` },
        { limit: 60, scope: `ip:${clientIp(request)}` },
      ], 60_000),
    reader: cloudAssistantStateReader(env, principal),
    status: async () => status,
    store: cloudAssistantStore(env, principal.id),
    surface: "cloud",
    // The turn reads only (defense in depth: it never calls a write); the
    // confirm and undo routes write as the person.
    toolHost: cloudAssistantToolHost(env, principal, origin),
    writeHost: cloudAssistantToolHost(env, principal, origin, { writes: true }),
    // Confirm and undo commit each write with its receipt (#161).
    ...(proposalWriter ? { proposalWriter } : {}),
    // The Worker keeps the turn's answer write and settlement alive after
    // the client leaves (#160).
    ...(runtime.waitUntil ? { waitUntil: runtime.waitUntil } : {}),
  };
  const response = await handleAssistantRequest(request, deps);
  // The assistant path was matched above, so null (a different route) is
  // unreachable; the fallback keeps the contract total.
  return response ?? json({ code: "invalid_request", error: "Not found" }, 404);
}

export async function handleCloudApiRequest(request: Request, env: CloudEnv, runtime: PinarRequestContext = {}) {
  const url = new URL(request.url);
  const { method } = request;
  const path = url.pathname;
  // MCP owns its Origin -> actor -> protocol boundary, including preflight.
  if (path === "/api/mcp") return handleCloudMcpRequest(request, env, runtime);
  if (method === "OPTIONS") return new Response(null, { headers: corsHeaders(), status: 204 });
  if (["DELETE", "PATCH", "POST", "PUT"].includes(method) && !validMutationOrigin(request, env)) {
    return invalidRequestOrigin();
  }
  if (method === "GET" && path === "/api/health") {
    return json({
      hasAdminAuth: Boolean(env.ADMIN_API_KEY),
      // D5: the AI binding, or a configured and usable voice/text chain.
      hasAi: (await voiceAvailability(env)).any,
      hasAssistant: await cloudAssistantDeploymentEnabled(env),
      hasAuthPepper: Boolean(env.AUTH_PEPPER),
      hasBucket: Boolean(env.PINAR_BUCKET),
      hasDb: Boolean(env.DB),
      hasEmail: Boolean(env.EMAIL),
      hasExtensionOrigin: Boolean(env.EXTENSION_ORIGIN),
      hasStripe: Boolean(env.STRIPE_SECRET_KEY),
      hasStripeWebhook: Boolean(env.STRIPE_WEBHOOK_SECRET),
      ok: true,
      runtime: "cloud",
      service: "pinar",
      version: import.meta.env.VITE_PINAR_VERSION ?? "",
    });
  }
  if (method === "GET" && path === "/api/pricing") {
    const config = pricingConfig(env);
    if (!config) return json({ code: "pricing_unavailable", error: "Pricing is not configured" }, 503);
    return json(pricingForCountry(requestCountry(request), config, cloudTrialEnabled(env)), 200, {
      "Cache-Control": "private, no-store",
      Vary: "CF-IPCountry",
    });
  }
  if (method === "GET" && path === "/api/legal/current") {
    return json({
      acceptableUseUrl: "/legal/acceptable-use",
      privacyUrl: "/legal/privacy",
      termsUrl: "/legal/terms",
      version: CURRENT_LEGAL_VERSION,
    }, 200, { "Cache-Control": "public, max-age=300" });
  }
  if (method === "POST" && path === "/api/installations") return registerInstallation(request, env);
  if (method === "GET" && path === "/api/auth/session") return authSession(request, env);
  const agentKeysMatch = path.match(/^\/api\/agent-keys(?:\/([^/]+))?$/);
  if (agentKeysMatch && ["DELETE", "GET", "POST"].includes(method)) {
    if (agentKeysMatch[1] && method !== "DELETE" && !(agentKeysMatch[1] === "audit" && method === "GET")) {
      return json({ error: "Not found" }, 404);
    }
    return manageAgentKeys(request, env, agentKeysMatch[1] ? decodeURIComponent(agentKeysMatch[1]) : "");
  }
  if (method === "GET" && path === "/api/preferences") return readPreferences(request, env);
  if (method === "PATCH" && path === "/api/preferences") return updatePreferences(request, env);
  if (method === "POST" && (path === "/api/auth/extension-codes" || path === "/api/auth/extension-codes/exchange")) {
    if (env.DEPLOYMENT_ENV || env.DB) return json({ error: "Sign in with an email code" }, 410);
    return path.endsWith("/exchange") ? exchangeExtensionCode(request, env) : createExtensionCode(request, env);
  }
  if (method === "POST" && path === "/api/auth/email-codes") return requestEmailCode(request, env);
  if (method === "POST" && path === "/api/auth/email-codes/verify") return verifyEmailCode(request, env);
  if (method === "POST" && path === "/api/auth/logout") return logout(request, env);
  if (method === "GET" && path === "/api/account/entitlements") return accountEntitlements(request, env);
  if (path === "/api/assistant" || path.startsWith("/api/assistant/")) return cloudAssistantRoutes(request, env, runtime);
  if (method === "POST" && path === "/api/ai/reproduction") return generateReproduction(request, env);
  if (method === "POST" && path === "/api/ai/voice-pin") return transcribeVoicePin(request, env);
  if (method === "POST" && path === "/api/stripe/checkout") return createCheckout(request, env);
  if (method === "POST" && path === "/api/stripe/portal") return createPortal(request, env);
  if (method === "POST" && path === "/api/stripe/webhook") return handleWebhook(request, env);
  if (method === "GET" && path === "/api/stripe/success") return completeCheckout(request, env);
  if (method === "POST" && path === "/api/shots") return uploadShot(request, env);
  if (method === "POST" && path === "/api/history") return saveHistory(request, env);
  if (method === "POST" && path === "/api/agent-executions") return publishAgentExecution(request, env);
  if (method === "POST" && path === "/api/loop-metrics") return publishLoopMetrics(request, env);
  if (method === "GET" && path === "/api/loop-metrics") return queryLoopMetrics(request, env);
  if (method === "GET" && path === "/api/history") return queryHistory(request, env);
  if (method === "GET" && path === "/api/batches") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    return json({ ok: true, batches: await listBatches(env, principal) }, 200, { "Cache-Control": "no-store" });
  }
  const batchFinishMatch = path.match(/^\/api\/batches\/([^/]+)\/finish$/);
  const batchMarkdownMatch = path.match(/^\/api\/batches\/([^/]+)\/markdown$/);
  if (batchMarkdownMatch && method === "GET") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const id = decodeURIComponent(batchMarkdownMatch[1]);
    const batch = await getBatch(env, principal, id);
    if (!batch) return json({ error: "Session not found" }, 404);
    const sessions: Session[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await listSessions(env, principal, "", "100", "", id, String(offset));
      sessions.push(...page);
      if (page.length < 100) break;
    }
    const preferences = await readOwnerDeliveryPreferences(env, principal.id);
    const includeViewerContent = includeViewerContentForRequest(request, preferences);
    const pageData = await mapCloudBatch(sessions, async (session) => {
      const [reviews, executions] = await Promise.all([
        listPinReviews(env, session.id),
        includeViewerContent ? listAgentExecutions(env, session.id) : Promise.resolve([] as AgentExecution[]),
      ]);
      return { executions, reviews, session };
    });
    const statusByPinId: Record<string, PinReviewStatus> = {};
    for (const { reviews } of pageData) {
      for (const review of reviews) statusByPinId[review.pinId] = review.status;
    }
    const viewerContent: ViewerContent | undefined = includeViewerContent
      ? { executions: {}, reviews: {} }
      : undefined;
    if (viewerContent) {
      for (const { executions, reviews, session } of pageData) {
        viewerContent.executions[session.id] = executions;
        viewerContent.reviews[session.id] = reviews;
      }
    }
    return text(formatBatchMarkdown(batch, sessions, statusByPinId, new URL(request.url).origin, {
      ...preferences,
      includeViewerContent,
      language: preferences.language ?? "en",
      viewerContent,
    }), 200, { "Cache-Control": "no-store", "Content-Type": "text/markdown; charset=utf-8" });
  }
  if (batchFinishMatch && method === "POST") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const finishedAt = stringValue(body, "finishedAt").trim();
    if (!finishedAt) return json({ error: "finishedAt required" }, 400);
    const batch = await finishBatch(env, principal, decodeURIComponent(batchFinishMatch[1]), finishedAt);
    return batch ? json({ ok: true, batch }) : json({ error: "batch not found" }, 404);
  }
  const batchMatch = path.match(/^\/api\/batches\/([^/]+)$/);
  if (batchMatch && method === "DELETE") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const deleted = await deleteBatch(env, principal, decodeURIComponent(batchMatch[1]));
    return deleted ? json({ ok: true }) : json({ error: "batch not found" }, 404);
  }
  if (method === "GET" && path.startsWith("/api/public/projects/")) {
    const url = new URL(request.url);
    const shareToken = url.searchParams.get("token") || undefined;
    const project = await findPublicProject(
      env,
      decodeURIComponent(path.slice("/api/public/projects/".length)),
      shareToken,
    );
    // PIN-139: like every other token route, the public project JSON is
    // authorized per caller; no shared cache may keep either answer.
    return project
      ? json({ ok: true, project }, 200, { "Cache-Control": "private, no-store" })
      : json({ error: "Not found" }, 404, { "Cache-Control": "private, no-store" });
  }
  if (method === "GET" && path.startsWith("/api/public/collections/")) {
    const url = new URL(request.url);
    const shareToken = url.searchParams.get("token") || undefined;
    const collection = await findPublicCollection(
      env,
      decodeURIComponent(path.slice("/api/public/collections/".length)),
      shareToken,
    );
    // PIN-139: same as the public project answer.
    return collection
      ? json({ collection, ok: true }, 200, { "Cache-Control": "private, no-store" })
      : json({ error: "Not found" }, 404, { "Cache-Control": "private, no-store" });
  }
  if (method === "GET" && path === "/api/project-tree") {
    const principal = await resolvePrincipal(request, env);
    return principal
      ? json({ ok: true, tree: await projectTree(env, principal) }, 200, { "Cache-Control": "no-store" })
      : json({ error: "Unauthorized" }, 401);
  }
  if (method === "POST" && path === "/api/import/structure") return importLocalStructure(request, env);
  if (method === "GET" && path === "/api/projects") {
    const principal = await resolvePrincipal(request, env);
    return principal
      ? json({ ok: true, projects: await listProjects(env, principal) }, 200, { "Cache-Control": "private, no-store" })
      : json({ error: "Unauthorized" }, 401);
  }
  if (method === "POST" && path === "/api/projects") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const name = stringValue(body, "name").trim();
    return name
      ? json({
          ok: true,
          project: await createProject(
            env,
            principal,
            name,
            isProjectIcon(body.icon) ? body.icon : DEFAULT_PROJECT_ICON,
          ),
        }, 201)
      : json({ error: "name required" }, 400);
  }
  if (method === "POST" && path === "/api/projects/reorder") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    return json({ ok: true, projects: await reorderProjects(env, principal, stringArrayValue(body, "ids")) });
  }
  const projectCollectionsMatch = path.match(/^\/api\/projects\/([^/]+)\/collections$/);
  if (projectCollectionsMatch && method === "GET") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const projectId = decodeURIComponent(projectCollectionsMatch[1]);
    return json({ collections: await listCollections(env, principal, projectId), ok: true }, 200, {
      "Cache-Control": "private, no-store",
    });
  }
  if (projectCollectionsMatch && method === "POST") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const name = stringValue(body, "name").trim();
    if (!name) return json({ error: "name required" }, 400);
    const collection = await createCollection(
      env,
      principal,
      decodeURIComponent(projectCollectionsMatch[1]),
      name,
      stringValue(body, "parentId") || null,
    );
    return collection ? json({ collection, ok: true }, 201) : json({ error: "project not found" }, 404);
  }
  const collectionReorderMatch = path.match(/^\/api\/projects\/([^/]+)\/collections\/reorder$/);
  if (collectionReorderMatch && method === "POST") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const projectId = decodeURIComponent(collectionReorderMatch[1]);
    const collections = await reorderCollections(
      env,
      principal,
      projectId,
      collectionPlacementsValue(body),
    );
    return collections
      ? json({ collections, ok: true })
      : json({ error: "invalid collection hierarchy" }, 400);
  }
  const projectMatch = path.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch && method === "PATCH") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const name = stringValue(body, "name").trim();
    if (!name) return json({ error: "name required" }, 400);
    const project = await renameProject(
      env,
      principal,
      decodeURIComponent(projectMatch[1]),
      name,
      isProjectIcon(body.icon) ? body.icon : undefined,
    );
    return project ? json({ ok: true, project }) : json({ error: "project not found" }, 404);
  }
  if (projectMatch && method === "DELETE") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const deleted = await deleteProjectContainer(env, principal, decodeURIComponent(projectMatch[1]));
    return deleted ? json({ deleted, ok: true }) : json({ error: "protected or not found" }, 409);
  }
  if (method === "GET" && path === "/api/collection-invitations") {
    const principal = await resolvePrincipal(request, env);
    if (!principal || principal.kind !== "account" || !principal.email) {
      return json({ error: "Unauthorized" }, 401);
    }
    const invitations = await listPendingInvitationsForEmail(env, principal.email);
    return json({ invitations, ok: true }, 200, { "Cache-Control": "no-store" });
  }
  const invitationAcceptMatch = path.match(/^\/api\/collection-invitations\/([^/]+)\/accept$/);
  if (invitationAcceptMatch && method === "POST") {
    const principal = await resolvePrincipal(request, env);
    if (!principal || principal.kind !== "account") return json({ error: "Unauthorized" }, 401);
    const invitationId = decodeURIComponent(invitationAcceptMatch[1]);
    try {
      const result = await acceptCollectionInvitation(env, invitationId, principal);
      if (!result) return json({ error: "Invitation not found" }, 404);
      return json({ collection: result.collection, collectionId: result.collectionId, ok: true });
    } catch (error) {
      if ((error as { code?: string })?.code === "forbidden_email_mismatch") {
        return json({ error: "Email mismatch" }, 403);
      }
      throw error;
    }
  }
  if (method === "GET" && path === "/api/agent-key-shared-resources") {
    return readAgentKeySharedResources(request, env);
  }
  if (method === "GET" && path === "/api/shared-collections") {
    const principal = await resolvePrincipal(request, env);
    if (!principal || principal.kind !== "account") return json({ error: "Unauthorized" }, 401);
    const collections = await listSharedCollectionsForUser(env, principal);
    return json({ collections, ok: true }, 200, { "Cache-Control": "no-store" });
  }
  const collectionCollaboratorsMatch = path.match(/^\/api\/collections\/([^/]+)\/collaborators$/);
  if (collectionCollaboratorsMatch && method === "GET") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const collectionId = decodeURIComponent(collectionCollaboratorsMatch[1]);
    const collection = await findOwnedCollection(env, principal, collectionId);
    if (!collection) return json({ error: "Collection not found" }, 404);
    const collaborators = await listCollectionCollaborators(env, collectionId);
    return json({ collaborators, ok: true }, 200, { "Cache-Control": "no-store" });
  }
  if (collectionCollaboratorsMatch && method === "POST") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const collectionId = decodeURIComponent(collectionCollaboratorsMatch[1]);
    const body = await readJson(request);
    const result = await inviteCollectionCollaborator(env, principal, collectionId, stringValue(body, "email"), null);
    if (result.ok) return json({ collaborator: result.collaborator, ok: true }, 201);
    switch (result.reason) {
      case "not_found": return json({ error: "Collection not found" }, 404);
      case "subscription": return json({ error: "Pro plan required to invite collaborators" }, 403);
      case "invalid_email": return json({ error: "Valid email required" }, 400);
      case "self": return json({ error: "Cannot invite yourself" }, 400);
      case "duplicate": return json({ error: "Collaborator already invited or accepted" }, 409);
      case "rate_limited": return json({ code: "invitation_rate_limited", error: "Too many invitations" }, 429, { "Retry-After": String(result.retryAfter) });
    }
  }
  const collectionCollaboratorDeleteMatch = path.match(/^\/api\/collections\/([^/]+)\/collaborators\/([^/]+)$/);
  if (collectionCollaboratorDeleteMatch && method === "DELETE") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const collectionId = decodeURIComponent(collectionCollaboratorDeleteMatch[1]);
    const membershipId = decodeURIComponent(collectionCollaboratorDeleteMatch[2]);
    const collection = await findOwnedCollection(env, principal, collectionId);
    if (!collection) return json({ error: "Collection not found" }, 404);
    const revoked = await revokeCollectionCollaborator(env, collectionId, membershipId, principal.id, null);
    return revoked ? json({ ok: true }) : json({ error: "Collaborator not found" }, 404);
  }
  const collectionMatch = path.match(/^\/api\/collections\/([^/]+)$/);
  if (collectionMatch && method === "GET") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const collectionId = decodeURIComponent(collectionMatch[1]);
    const collection = await findAccessibleCollection(env, principal, collectionId);
    if (!collection) {
      if (principal.kind === "account") {
        const rawCollection = await getRawCollection(env, collectionId);
        if (rawCollection) {
          const acceptedCollab = await findAcceptedCollaborator(env, principal.id, collectionId);
          if (acceptedCollab) {
            const ownerPro = await isOwnerPro(env, rawCollection.ownerId);
            if (!ownerPro) {
              return json({ code: "collection_suspended", error: "Collection access is suspended" }, 403);
            }
          }
        }
      }
      return json({ error: "Collection not found" }, 404);
    }
    const sessions = await listCollectionSessions(env, principal, collectionId);
    return json({ collection: { ...collection, sessions }, ok: true }, 200, { "Cache-Control": "private, no-store" });
  }
  if (collectionMatch && method === "PATCH") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const name = stringValue(body, "name").trim();
    if (!name) return json({ error: "name required" }, 400);
    const collection = await renameCollection(env, principal, decodeURIComponent(collectionMatch[1]), name);
    return collection ? json({ collection, ok: true }) : json({ error: "collection not found" }, 404);
  }
  if (collectionMatch && method === "DELETE") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const deleted = await deleteCollectionContainer(env, principal, decodeURIComponent(collectionMatch[1]));
    return deleted ? json({ deleted, ok: true }) : json({ error: "protected or not found" }, 409);
  }
  const pinCommentMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)\/comments$/);
  if (pinCommentMatch && method === "POST") {
    return createPinComment(
      request,
      env,
      decodeURIComponent(pinCommentMatch[1]),
      decodeURIComponent(pinCommentMatch[2]),
    );
  }
  const pinCommentEditMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)\/comments\/([^/]+)$/);
  if (pinCommentEditMatch && method === "PATCH") {
    return editPinComment(
      request,
      env,
      decodeURIComponent(pinCommentEditMatch[1]),
      decodeURIComponent(pinCommentEditMatch[2]),
      decodeURIComponent(pinCommentEditMatch[3]),
    );
  }
  const pinNoteMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)$/);
  if (pinNoteMatch && method === "PATCH") {
    return editPinNote(
      request,
      env,
      decodeURIComponent(pinNoteMatch[1]),
      decodeURIComponent(pinNoteMatch[2]),
    );
  }
  const pinReviewMatch = path.match(/^\/api\/sessions\/([^/]+)\/pins\/([^/]+)\/review$/);
  if (pinReviewMatch && method === "POST") {
    return reviewPin(
      request,
      env,
      decodeURIComponent(pinReviewMatch[1]),
      decodeURIComponent(pinReviewMatch[2]),
    );
  }
  const sessionMoveMatch = path.match(/^\/api\/sessions\/([^/]+)\/move$/);
  if (sessionMoveMatch && method === "POST") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const collectionId = stringValue(body, "collectionId");
    if (!collectionId) return json({ error: "collectionId required" }, 400);
    const session = await moveSession(
      env,
      principal,
      decodeURIComponent(sessionMoveMatch[1]),
      collectionId,
    );
    return session ? json({ ok: true, session }) : json({ error: "session or collection not found" }, 404);
  }
  const sessionReorderMatch = path.match(/^\/api\/collections\/([^/]+)\/sessions\/reorder$/);
  if (sessionReorderMatch && method === "POST") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const collectionId = decodeURIComponent(sessionReorderMatch[1]);
    const owned = await findOwnedCollection(env, principal, collectionId);
    if (!owned) return json({ error: "Collection not found" }, 404);
    const body = await readJson(request);
    return json({
      ok: true,
      sessions: await reorderSessionIds(env, principal, collectionId, stringArrayValue(body, "ids")),
    });
  }
  const sessionMatch = path.match(/^\/api\/sessions\/([^/]+)$/);
  if (sessionMatch && method === "PATCH") {
    return updateSessionFields(request, env, decodeURIComponent(sessionMatch[1]));
  }
  const sessionMarkdownMatch = path.match(/^\/api\/sessions\/([^/]+)\/markdown$/);
  if (sessionMarkdownMatch && method === "GET") {
    const access = await readAccessForRequest(request, env);
    if (access.response) return access.response;
    const principal = access.principal;
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const id = decodeURIComponent(sessionMarkdownMatch[1]);
    if (access.agentKey && !await agentKeyAllowsRead(env, access.agentKey, "session", id)) {
      return json({ error: "Session not found" }, 404);
    }
    const accessible = await findAccessibleSession(env, principal, id);
    if (!accessible) {
      const suspended = await suspendedCollectionResponse(env, principal, id);
      if (suspended) return suspended;
      return json({ error: "Session not found" }, 404);
    }
    const session = await decorateCloudSession(env, accessible);
    const preferences = await readOwnerDeliveryPreferences(env, principal.id);
    return text(
      formatSessionHandoffMarkdown(
        session,
        `${new URL(request.url).origin}/v/${id}`,
        await listAgentExecutions(env, id),
        await listPinReviews(env, id),
        { ...preferences, includeViewerContent: includeViewerContentForRequest(request, preferences) },
      ),
      200,
      { "Cache-Control": "private, no-store", "Content-Type": "text/markdown; charset=utf-8" },
    );
  }
  if (method === "GET" && path.startsWith("/api/sessions/")) {
    const url = new URL(request.url);
    const shareToken = url.searchParams.get("token") || undefined;
    const id = decodeURIComponent(path.slice("/api/sessions/".length));
    const principal = await resolvePrincipal(request, env);
    if (principal) {
      const accessible = await findAccessibleSession(env, principal, id);
      if (accessible) {
        return json(await sessionApiPayload(env, accessible), 200, { "Cache-Control": "private, no-store" });
      }
    }
    const session = await findPublicSession(env, id, shareToken);
    if (session) {
      // F5 (PIN-137): reached through a revocable share token, so it is not
      // publicly cacheable.
      return json(await sessionApiPayload(env, session), 200, { "Cache-Control": "private, no-store" });
    }
    if (principal) {
      const suspended = await suspendedCollectionResponse(env, principal, id);
      if (suspended) return suspended;
    }
    return json({ error: "Session not found" }, 404);
  }
  if (method === "DELETE" && path.startsWith("/api/history/")) {
    return deleteHistory(request, env, decodeURIComponent(path.slice("/api/history/".length)));
  }
  if (method === "POST" && path === "/api/cleanup") {
    if (!checkAdminAuth(request, env)) return json({ error: "Unauthorized" }, 401);
    return json({ ok: true, ...(await cleanupOldRecords(env, Number(url.searchParams.get("days")) || FREE_CLOUD_RETENTION_DAYS)) });
  }
  // Share token management endpoints
  if (method === "POST" && path.startsWith("/api/shares/publish")) {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const resourceType = stringValue(body, "resourceType") as ShareToken["resourceType"];
    const resourceId = stringValue(body, "resourceId");
    const expiresAt = typeof body.expiresAt === "string" ? body.expiresAt : null;
    
    if (!resourceType || !resourceId) {
      return json({ error: "resourceType and resourceId required" }, 400);
    }
    if (!["session", "project", "collection", "batch"].includes(resourceType)) {
      return json({ error: "Invalid resourceType" }, 400);
    }
    
    // Verify ownership using authenticated internal lookups (not public access paths)
    let ownerId: string | null = null;
    if (resourceType === "session") {
      // Direct DB lookup for ownership check (bypass public access gate)
      if (env.DB && SESSION_ID_PATTERN.test(resourceId)) {
        try {
          const row = await env.DB.prepare("SELECT user_id FROM sessions WHERE id = ?").bind(resourceId).first();
          ownerId = row ? String(row.user_id) : null;
        } catch {
          ownerId = null;
        }
      } else if (!env.DB) {
        const session = memorySessions.get(resourceId);
        ownerId = session?.userId || null;
      }
    } else if (resourceType === "project") {
      if (env.DB) {
        const row = await env.DB.prepare("SELECT owner_id FROM projects WHERE id = ?").bind(resourceId).first();
        ownerId = row ? String(row.owner_id) : null;
      } else {
        const project = memoryProjects.get(resourceId);
        ownerId = project?.ownerId || null;
      }
    } else if (resourceType === "collection") {
      if (env.DB) {
        const row = await env.DB.prepare("SELECT owner_id FROM collections WHERE id = ?").bind(resourceId).first();
        ownerId = row ? String(row.owner_id) : null;
      } else {
        const collection = memoryCollections.get(resourceId);
        ownerId = collection?.ownerId || null;
      }
    } else if (resourceType === "batch") {
      if (env.DB) {
        const row = await env.DB.prepare("SELECT user_id FROM batches WHERE id = ?").bind(resourceId).first();
        ownerId = row ? String(row.user_id) : null;
      } else {
        const batch = memoryBatches.get(resourceId);
        ownerId = batch?.userId || null;
      }
    }
    
    if (!ownerId || ownerId !== principal.id) {
      return json({ error: "Not found or unauthorized" }, 404);
    }
    
    const shareToken = await createShareToken(env, resourceType, resourceId, principal.id, expiresAt);
    return shareToken
      ? json({ ok: true, shareToken: { token: shareToken.token, expiresAt: shareToken.expiresAt } }, 201)
      : json({ error: "Failed to create share token" }, 500);
  }
  if (method === "POST" && path.startsWith("/api/shares/revoke")) {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const body = await readJson(request);
    const resourceType = stringValue(body, "resourceType") as ShareToken["resourceType"];
    const resourceId = stringValue(body, "resourceId");
    
    if (!resourceType || !resourceId) {
      return json({ error: "resourceType and resourceId required" }, 400);
    }
    
    const revoked = await revokeShareToken(env, resourceType, resourceId, principal.id);
    return revoked
      ? json({ ok: true })
      : json({ error: "Share token not found" }, 404);
  }
  if (method === "GET" && path === "/api/shares") {
    const principal = await resolvePrincipal(request, env);
    if (!principal) return json({ error: "Unauthorized" }, 401);
    const tokens = await listShareTokens(env, principal.id);
    return json({ ok: true, tokens }, 200, { "Cache-Control": "private, no-store" });
  }
  return json({ error: "Not found" }, 404);
}

async function findPrivateProject(
  env: CloudEnv,
  principal: Principal,
  projectId: string,
): Promise<ProjectTreeProject | null> {
  const project = (await listProjects(env, principal)).find((item) => item.id === projectId);
  if (!project) return null;
  const collections = await listCollections(env, principal, projectId);
  return {
    ...project,
    collections: await Promise.all(collections.map(async (collection) => ({
      ...collection,
      sessions: await listCollectionSessions(env, principal, collection.id),
    }))),
  };
}

async function findPrivateBatch(
  env: CloudEnv,
  principal: Principal,
  batchId: string,
) {
  const batch = await getBatch(env, principal, batchId);
  if (!batch) return null;
  const sessions: Session[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await listSessions(env, principal, "", "100", "", batchId, String(offset));
    sessions.push(...page);
    if (page.length < 100) break;
  }
  return { batch, ownerId: principal.id, sessions };
}

export async function handleCloudPublicRequest(request: Request, env: CloudEnv) {
  const url = new URL(request.url);
  const shareToken = url.searchParams.get("token") || undefined;
  
  if (request.method === "GET" && url.pathname.startsWith("/shots/")) {
    // PIN-139: a not-found shot must never be stored by a browser or the CDN.
    // The zone adds a Browser Cache TTL to answers without `Cache-Control`
    // (production answered 404 with `max-age=14400`), so a visitor kept a
    // missing shot for hours after it was uploaded or shared. Every 404 of
    // this route states `no-store` for itself.
    const filename = decodeURIComponent(url.pathname.slice("/shots/".length));
    if (!filename.endsWith(".png")) return text("Not found", 404, { "Cache-Control": "no-store" });
    const id = filename.slice(0, -".png".length);
    const access = await readAccessForRequest(request, env);
    if (access.response) return access.response;
    const principal = access.principal;
    if (access.explicitAgentKey && !access.agentKey) return text("Not found", 404, { "Cache-Control": "no-store" });
    if (access.agentKey && !await agentKeyAllowsRead(env, access.agentKey, "session", id)) {
      return text("Not found", 404, { "Cache-Control": "no-store" });
    }
    const accessible = principal ? await findAccessibleSession(env, principal, id) : null;

    const publicSessionShare = !accessible && !access.explicitAgentKey
      ? await findPublicSessionShare(env, id, shareToken)
      : null;
    if (!accessible && !publicSessionShare) {
      return text("Not found", 404, { "Cache-Control": "no-store" });
    }
    // PIN-137: an authorized row is not yet an owner. `shots/<X>.png` belongs
    // to session `X` alone, so the row the caller reached must carry its own
    // id as its shot; a legacy row whose shot reference names another session
    // reads as having no screenshot, and the bucket is never read for it.
    const storedShotId = accessible ? accessible.shotId : String(publicSessionShare?.row.shot_id || "");
    if (storedShotId !== id) return text("Not found", 404, { "Cache-Control": "no-store" });

    const key = shotObjectKey(id);
    const object = env.PINAR_BUCKET ? await env.PINAR_BUCKET.get(key) : null;
    if (!object) return json({ error: "shot not found" }, 404, { "Cache-Control": "no-store" });
    const headers = corsHeaders({
      // F5 (PIN-137): the answer is authorized by a cookie, an agent key or a
      // revocable share token, so no shared cache may hold it — a cached copy
      // would outlive the revocation or the token's expiry.
      "Cache-Control": "private, no-store",
      "Content-Type": "image/png",
    });
    object.writeHttpMetadata(headers);
    // F5 (PIN-137): the copy's own HTTP metadata can name a public lifetime (an
    // object stored with a cache-control, a bucket that answers with one), and
    // `writeHttpMetadata` writes it over the response. This answer is authorized
    // per caller, so it keeps its own decision whatever the object carries.
    headers.set("Cache-Control", "private, no-store");
    headers.set("ETag", object.httpEtag);
    return new Response(object.body, { headers });
  }
  if (request.method === "GET" && url.pathname.startsWith("/v/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/v/".length));
    if (!rawId.endsWith(".md")) return json({ error: "Not found" }, 404);
    const id = rawId.slice(0, -3);
    const access = await readAccessForRequest(request, env);
    if (access.response) return access.response;
    const principal = access.principal;
    if (access.explicitAgentKey && !access.agentKey) return text("Not found", 404);
    if (access.agentKey && !await agentKeyAllowsRead(env, access.agentKey, "session", id)) {
      return text("Not found", 404);
    }
    const accessible = principal ? await findAccessibleSession(env, principal, id) : null;
    const session = accessible ?? (access.explicitAgentKey ? null : await findPublicSession(env, id, shareToken));
    if (!session) return text("Not found", 404);
    const viewerUrl = !accessible && shareToken
      ? `${url.origin}/v/${id}?token=${shareToken}`
      : `${url.origin}/v/${id}`;
    return text(
      formatSessionMarkdown(
        session,
        viewerUrl,
        await listAgentExecutions(env, id),
        await listPinReviews(env, id),
        {
          ...(await readOwnerDeliveryPreferences(env, session.userId || "")),
          shareToken: !accessible ? shareToken : undefined,
        },
      ),
      200,
      {
        // F5 (PIN-137): token-authorized session markdown is never publicly
        // cacheable; an authorized copy must not outlive the token.
        "Cache-Control": "private, no-store",
        "Content-Type": "text/markdown; charset=utf-8",
      },
    );
  }
  if (request.method === "GET" && url.pathname.startsWith("/p/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/p/".length));
    if (!rawId.endsWith(".md")) return json({ error: "Not found" }, 404);
    const id = rawId.slice(0, -3);
    const access = await readAccessForRequest(request, env);
    if (access.response) return access.response;
    if (access.explicitAgentKey && !access.agentKey) return text("Not found", 404);
    const scoped = access.agentKey && await agentKeyAllowsRead(env, access.agentKey, "project", id);
    if (access.agentKey && !scoped) return text("Not found", 404);
    const project = access.agentKey && access.principal
      ? await findPrivateProject(env, access.principal, id)
      : await findPublicProject(env, id, shareToken);
    return project
      ? text(
        formatProjectMarkdown(
          project,
          url.origin,
          {
            ...(await readOwnerDeliveryPreferences(env, project.ownerId)),
            shareToken: access.agentKey ? undefined : shareToken,
          },
        ),
        200,
        {
        // F5 (PIN-137): the project tree is authorized by the agent key or by
        // a revocable share token, so it is never publicly cacheable.
        "Cache-Control": "private, no-store",
        "Content-Type": "text/markdown; charset=utf-8",
      })
      : text("Not found", 404);
  }
  if (request.method === "GET" && url.pathname.startsWith("/c/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/c/".length));
    if (!rawId.endsWith(".md")) return json({ error: "Not found" }, 404);
    const id = rawId.slice(0, -3);
    const access = await readAccessForRequest(request, env);
    if (access.response) return access.response;
    if (access.explicitAgentKey && !access.agentKey) return text("Not found", 404);
    if (access.agentKey && !await agentKeyAllowsRead(env, access.agentKey, "collection", id)) {
      return text("Not found", 404);
    }
    const principal = access.principal;
    let collection: ProjectTreeCollection | null = null;
    let authorizedCollection = false;
    if (principal) {
      const accessible = await findAccessibleCollection(env, principal, id);
      if (accessible) {
        const sessions = await listCollectionSessions(env, principal, id);
        collection = { ...accessible, sessions };
        authorizedCollection = true;
      }
    }
    if (!collection && !access.explicitAgentKey) {
      collection = await findPublicCollection(env, id, shareToken);
    }
    return collection
      ? text(
        formatCollectionMarkdown(
          collection,
          url.origin,
          {
            ...(await readOwnerDeliveryPreferences(env, collection.ownerId)),
            shareToken: authorizedCollection ? undefined : shareToken,
          },
        ),
        200,
        {
        // F5 (PIN-137): same as the project tree — the collection is reached
        // through the session, the agent key or a revocable share token.
        "Cache-Control": "private, no-store",
        "Content-Type": "text/markdown; charset=utf-8",
      })
      : text("Not found", 404);
  }
  if (request.method === "GET" && url.pathname.startsWith("/b/")) {
    const rawId = decodeURIComponent(url.pathname.slice("/b/".length));
    if (!rawId.endsWith(".md")) return json({ error: "Not found" }, 404);
    const id = rawId.slice(0, -3);
    const access = await readAccessForRequest(request, env);
    if (access.response) return access.response;
    if (access.explicitAgentKey && !access.agentKey) return text("Not found", 404);
    if (access.agentKey && !await agentKeyAllowsRead(env, access.agentKey, "batch", id)) {
      return text("Not found", 404);
    }
    const bundle = access.agentKey && access.principal
      ? await findPrivateBatch(env, access.principal, id)
      : await findPublicBatch(env, id, shareToken);
    if (!bundle) return text("Not found", 404);
    const statusByPinId: Record<string, PinReviewStatus> = {};
    for (const session of bundle.sessions) {
      for (const review of await listPinReviews(env, session.id)) {
        statusByPinId[review.pinId] = review.status;
      }
    }
    const preferences = await readOwnerDeliveryPreferences(env, bundle.ownerId);
    return text(
      formatBatchMarkdown(
        bundle.batch,
        bundle.sessions,
        statusByPinId,
        url.origin,
        {
          ...preferences,
          includeViewerContent: false,
          language: preferences.language ?? "en",
          shareToken: access.agentKey ? undefined : shareToken,
        },
      ),
      200,
      {
        "Cache-Control": "no-store",
        "Content-Type": "text/markdown; charset=utf-8",
      },
    );
  }
  if (request.method === "GET" && (url.pathname === "/install.sh" || url.pathname === "/install.ps1")) {
    return installerResponse(url.pathname) || json({ error: "Not found" }, 404);
  }
  return json({ error: "Not found" }, 404);
}

export function resetCloudMemoryStateForTests() {
  memoryAccounts.clear();
  memoryAgentExecutions.clear();
  memoryLoopMetrics.length = 0;
  memoryOwnerPreferences.clear();
  memoryPinReviews.clear();
  memoryPinReviewEvents.length = 0;
  memoryPinComments.length = 0;
  memoryAiCreditGrants.clear();
  memoryAiCreditUsages.clear();
  memoryCollections.clear();
  memoryCollectionCollaborators.clear();
  memoryCollectionInviteLimits.clear();
  memoryDeviceSessions.clear();
  memoryEmailChallenges.clear();
  memoryExtensionCodes.clear();
  memoryInstallations.clear();
  memoryLegalAcceptances.clear();
  memoryProjects.clear();
  memoryRateLimits.clear();
  memorySessions.clear();
  memoryBatches.clear();
  memorySessionRetentionExpiresAt.clear();
  memoryStorageGrants.clear();
  memoryStorageExpiryNotices.clear();
  memoryStripeEvents.clear();
  memoryStripeSubscriptionStates.clear();
  memoryWebSessions.clear();
  resetCloudAssistantMemoryForTests();
  resetCloudPinIndexMemoryForTests();
  cloudAssistantBreaker = null;
  cloudAssistantChainErrorLogged = false;
  memoryMigrationFailure = false;
  testNow = null;
}

export function seedCloudAccountForTests(input: {
  aiCreditRefillAt?: string;
  billingStatus?: AccountRecord["billingStatus"];
  cloudTrialEndsAt?: string | null;
  cloudTrialStartedAt?: string | null;
  email: string;
  everPaid?: boolean;
  id?: string;
  paidEligibilityEndedAt?: string;
  plan?: AccountPlan;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
}) {
  const account: AccountRecord = {
    aiCreditRefillAt: input.aiCreditRefillAt || "",
    billingStatus: input.billingStatus || "active",
    cloudTrialEndsAt: input.cloudTrialEndsAt ?? null,
    cloudTrialStartedAt: input.cloudTrialStartedAt ?? null,
    complimentaryPro: false,
    email: normalizeEmail(input.email),
    everPaid: input.everPaid ?? true,
    id: input.id || "usr_" + generateNanoId(24),
    paidEligibilityEndedAt: input.paidEligibilityEndedAt || "",
    plan: input.plan || "pro",
    stripeCustomerId: input.stripeCustomerId || "",
    stripeSubscriptionId: input.stripeSubscriptionId || "",
  };
  memoryAccounts.set(account.id, account);
  return accountAuthSession(account);
}

export function seedCloudStorageUsageForTests(input: {
  byteSize: number;
  ownerId: string;
  sessionId?: string;
}) {
  const id = input.sessionId || "seeded_storage_usage";
  memorySessions.set(id, {
    byteSize: input.byteSize,
    collectionId: "",
    createdAt: currentDate().toISOString(),
    id,
    isPermanent: false,
    page: { title: "Seeded storage usage", url: "https://example.test/storage" },
    pins: [],
    plan: "free",
    position: 0,
    shotId: id,
    shotUrl: `https://pinar.test/shots/${id}.png`,
    userId: input.ownerId,
  });
}

export function seedCloudStorageGrantForTests(input: {
  byteCount?: number;
  expiresAt: string;
  sourceId?: string;
  sourceType?: StorageGrantRecord["sourceType"];
  startsAt?: string;
  userId: string;
}) {
  const sourceId = input.sourceId || "seeded_storage_grant";
  memoryStorageGrants.set(sourceId, {
    byteCount: input.byteCount || STORAGE_5GB_BYTES,
    createdAt: currentDate().toISOString(),
    expiresAt: input.expiresAt,
    id: "stg_" + generateNanoId(24),
    sourceId,
    sourceType: input.sourceType || "storage_5gb_12m",
    startsAt: input.startsAt || currentDate().toISOString(),
    userId: input.userId,
  });
}

export function setCloudMigrationFailureForTests(value: boolean) {
  memoryMigrationFailure = value;
}

export function setCloudNowForTests(value: string | number | null) {
  testNow = value === null ? null : new Date(value).getTime();
}

export function seedCloudCollaboratorForTests(input: {
  acceptedAt?: string;
  collectionId: string;
  createdAt?: string;
  email: string;
  id?: string;
  ownerId: string;
  role?: string;
  status?: CollaboratorStatus;
  updatedAt?: string;
  userId?: string;
}) {
  const id = input.id || "collab_" + generateNanoId(24);
  const now = currentDate().toISOString();
  const item: CollectionCollaborator = {
    acceptedAt: input.acceptedAt !== undefined ? input.acceptedAt : input.status === "accepted" ? now : null,
    collectionId: input.collectionId,
    createdAt: input.createdAt || now,
    email: normalizeEmail(input.email),
    id,
    ownerId: input.ownerId,
    revokedAt: input.status === "revoked" ? now : null,
    role: input.role || "reviewer",
    status: input.status || "pending",
    updatedAt: input.updatedAt || now,
    userId: input.userId || null,
  };
  memoryCollectionCollaborators.set(id, item);
  return item;
}

export async function seedCloudWebSessionForTests(
  account: { email: string; id?: string; plan?: AccountPlan },
  env: CloudEnv = {},
) {
  const accountId = account.id || "usr_" + generateNanoId(24);
  const normalizedEmail = normalizeEmail(account.email);
  seedCloudAccountForTests({
    billingStatus: "active",
    email: normalizedEmail,
    id: accountId,
    plan: account.plan || "free",
  });
  const principal: Principal = {
    email: normalizedEmail,
    id: accountId,
    isPermanent: account.plan === "pro",
    kind: "account",
    plan: account.plan || "free",
  };
  const { token } = await issueWebSession(env, principal);
  return {
    accountId,
    cookie: `pinar_session=${token}`,
    email: normalizedEmail,
    principal,
    token,
  };
}
