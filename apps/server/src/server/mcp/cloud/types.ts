import type { RedactedCategory } from "@pinar/shared/privacy";
import type {
  AgentExecution, Collection, CollectionPlacement, DeliveryPreferences, PinComment, PinReview,
  Pin, Project, ProjectTreeProject, Session,
} from "@pinar/shared";
import type { AgentScope } from "../../../lib/agent-scopes";
import type { AgentKeyAuditOptions, AgentKeyAuditPage, AgentKeyRecord, AgentKeyResourceType, CreateAgentKeyInput, CreatedAgentKey } from "../../agent-keys";

export type CloudMcpActor =
  | { kind: "agent_key"; key: AgentKeyRecord }
  | { kind: "user"; scopes: AgentScope[]; writes: boolean };

export interface CloudMcpBatch {
  finishedAt: string | null;
  id: string;
  label: string;
  sessionCount: number;
  startedAt: string;
}

export interface CloudMcpSessionInput {
  collectionId: string;
  description: string | null;
  redacted: RedactedCategory[];
  title: string;
  url: string;
}

export interface CloudMcpSessionChanges {
  description: string | null;
  redacted: RedactedCategory[] | null;
  reproduction: unknown;
  title: string | null;
  url: string | null;
}

export interface CloudMcpPinInput {
  comment: string;
  cssSelector: string | null;
  domPath: string | null;
  innerText: string | null;
}

export interface CloudMcpCommentActor {
  actorId: string;
  actorLabel: string;
  actorType: PinComment["actorType"];
}

export interface CloudMcpReviewActor {
  actorId: string;
  actorType: "agent" | "human";
  origin: "agent_result" | "human";
}

export interface CloudMcpSessionPersistenceOptions {
  keepPlacement: boolean;
}

export interface CloudMcpReviewResult {
  changed: boolean;
  review: PinReview | undefined;
}

export interface CloudMcpShareToken {
  expiresAt: string | null;
  token: string;
}

export interface CloudMcpListedShare {
  id: string;
  resourceType: string;
  resourceId: string;
  ownerId: string;
  status: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CloudMcpCollaborator {
  id: string;
  email: string;
  status: "pending" | "accepted";
  createdAt: string | null;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface CloudMcpInvitationCreated {
  createdAt: string;
  email: string;
  id: string;
  role: string;
  status: "pending";
}

interface CloudMcpInvitationSuccess {
  ok: true;
  collaborator: CloudMcpInvitationCreated;
}

interface CloudMcpInvitationFailure {
  ok: false;
  reason: "not_found" | "subscription" | "invalid_email" | "self" | "duplicate" | "rate_limited";
  retryAfter?: number;
}

export type CloudMcpInvitationResult = CloudMcpInvitationSuccess | CloudMcpInvitationFailure;

// Bound once to the request's environment and principal by cloud-api.ts.
// Only database-facing operations used by the registered tools belong here.
export interface CloudMcpServices {
  listShareTokens(): Promise<CloudMcpListedShare[]>;
  writeOwnerDeliveryPreferences(patch: Partial<DeliveryPreferences>): Promise<DeliveryPreferences>;
  listAgentKeys(): Promise<AgentKeyRecord[]>;
  listAgentKeyAuditEvents(options: AgentKeyAuditOptions): Promise<AgentKeyAuditPage>;
  createAgentKey(input: Omit<CreateAgentKeyInput, "accountId" | "id" | "now" | "permission">): Promise<CreatedAgentKey | null>;
  revokeAgentKey(id: string): Promise<boolean>;
  canCreateAgentKeyForResource(resourceType: AgentKeyResourceType, resourceId: string | null): Promise<boolean>;
  listCollaborators(collectionId: string): Promise<CloudMcpCollaborator[]>;
  inviteCollaborator(collectionId: string, email: string, keyId: string | null): Promise<CloudMcpInvitationResult>;
  revokeCollaborator(collectionId: string, collaboratorId: string, keyId: string | null): Promise<boolean>;
  createShareToken(resourceType: Exclude<AgentKeyResourceType, "account">, resourceId: string, expiresAt: string | null): Promise<CloudMcpShareToken | null>;
  revokeShareToken(resourceType: Exclude<AgentKeyResourceType, "account">, resourceId: string): Promise<boolean>;
  findOwnedCollection(collectionId: string): Promise<Collection | null>;
  moveSession(sessionId: string, collectionId: string): Promise<Session | null>;
  reorderSessionIds(collectionId: string, ids: string[]): Promise<Session[]>;
  createMcpSession(input: CloudMcpSessionInput, batchId: string | null): Promise<Session>;
  updateMcpSession(sessionId: string, changes: CloudMcpSessionChanges): Promise<Session | null>;
  deleteMcpSession(sessionId: string): Promise<boolean>;
  createMcpPin(sessionId: string, input: CloudMcpPinInput): Promise<Pin>;
  deleteMcpPin(sessionId: string, pinId: string): Promise<boolean>;
  persistSession(session: Session, batchId: string | null, options: CloudMcpSessionPersistenceOptions): Promise<boolean>;
  findPinComment(sessionId: string, commentId: string): Promise<PinComment | null>;
  insertPinComment(session: Session, pinId: string, actor: CloudMcpCommentActor, body: string): Promise<PinComment>;
  updatePinCommentBody(sessionId: string, pinId: string, commentId: string, body: string): Promise<PinComment | null>;
  deletePinComment(sessionId: string, pinId: string, commentId: string): Promise<boolean>;
  applyCloudPinReview(session: Session, pinId: string, action: "accept" | "reopen", actor: CloudMcpReviewActor): Promise<CloudMcpReviewResult>;

  createProject(name: string): Promise<Project>;
  renameProject(projectId: string, name: string): Promise<Project | null>;
  reorderProjects(ids: string[]): Promise<Project[]>;
  deleteProjectContainer(projectId: string): Promise<boolean>;
  createCollection(projectId: string, name: string, parentId: string | null): Promise<Collection | null>;
  renameCollection(collectionId: string, name: string): Promise<Collection | null>;
  reorderCollections(projectId: string, items: CollectionPlacement[]): Promise<Collection[] | null>;
  deleteCollectionContainer(collectionId: string): Promise<boolean>;
  createBatch(label: string): Promise<CloudMcpBatch | null>;
  renameBatch(batchId: string, label: string): Promise<CloudMcpBatch | null>;
  finishBatch(batchId: string): Promise<CloudMcpBatch | null>;
  deleteBatch(batchId: string): Promise<boolean>;
  agentKeyCoversResource(key: AgentKeyRecord, resourceType: Exclude<AgentKeyResourceType, "account">, resourceId: string): Promise<boolean>;
  listProjects(): Promise<Project[]>;
  listCollections(projectId: string): Promise<Collection[]>;
  getRawCollection(collectionId: string): Promise<Collection | null>;
  getRawSession(sessionId: string): Promise<Session | null>;
  listSessions(query: string, limit: string, collectionId: string, batchId: string, offset: string): Promise<Session[]>;
  sessionSummaries(query: string, limit: number, collectionId: string, batchId: string, offset: number): Promise<Record<string, unknown>[]>;
  requireAggregateLimit(query: string, ...values: string[]): Promise<void>;
  findPrivateProject(projectId: string): Promise<ProjectTreeProject | null>;
  findAccessibleCollection(collectionId: string): Promise<Collection | null>;
  listCollectionSessions(collectionId: string): Promise<Session[]>;
  readOwnerDeliveryPreferences(): Promise<DeliveryPreferences>;
  findAccessibleSession(sessionId: string): Promise<Session | null>;
  findOwnedSession(sessionId: string): Promise<Session | null>;
  decorateCloudSession(session: Session): Promise<Session>;
  listAgentExecutions(sessionId: string): Promise<AgentExecution[]>;
  listPinReviews(sessionId: string): Promise<PinReview[]>;
  listPinComments(sessionId: string): Promise<PinComment[]>;
  getBatch(batchId: string): Promise<CloudMcpBatch | null>;
  listBatches(): Promise<CloudMcpBatch[]>;
}

interface CloudMcpPrincipal {
  id: string;
  email?: string;
}

export interface CloudMcpToolContext {
  now?: () => number;
  actor: CloudMcpActor;
  principal: CloudMcpPrincipal;
  origin: string;
  services: CloudMcpServices;
}

export interface CloudMcpTool {
  name: string;
  run(context: CloudMcpToolContext, args: Record<string, unknown>): Promise<unknown>;
}
