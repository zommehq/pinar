import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import ReactMarkdown from "react-markdown";
import { formatClipboardText, getPinColor, PIN_COMMENT_ACTOR_TYPES, type AgentExecution, type Pin, type PinComment, type PinLocation, type PinReview, type PinReviewHumanAction, type Reproduction, type Session } from "@pinar/shared";
import { ImageZoomControls, ImageZoomStage, useImageZoom } from "@/components/ImageZoomStage";
import { PinEvidence } from "@/components/PinEvidence";
import { PinDiscussion } from "@/components/PinDiscussion";
import { keepOpenForVoiceEscape, useVoiceEscapeGuard, VoiceEscapeGuardContext } from "@/components/voice/voice-escape-guard";
import { ReproductionTimeline } from "@/components/ReproductionTimeline";
import { SessionActionsMenu } from "../components/SessionActionsMenu";
import { batchHandoffRevision, batchPromptRevision, copyPromptIfCurrentRevision, createBatchPromptCache, fetchBatchHandoff, fetchSessionHandoff, sessionPromptRevision } from "../lib/session-actions";
import { ServerShell } from "@/components/ServerShell";
import { WorkspaceChrome } from "@/components/WorkspaceChrome";
import { isRecord, isSession } from "@/lib/api-data";
import { isPaidAuthSession, useAuthSession } from "@/lib/auth-session";
import { useDeliveryPreferences } from "@/lib/delivery-preferences";
import { useServerI18n, type ServerMessageKey } from "@/lib/i18n";
import { formatPinMarkdown } from "@/lib/pin-markdown";
import { cardOmitsLocationMethod, pinCardTitle } from "./pin-card-title";
import { cardShowsConcluded, canEditThreadComment, pinConversation, type PinConversationMessage } from "./pin-conversation";
import { applyCommentEditOutcome, commentBodyWithinLimit, discardCommentEditOnPinSwitch, startCommentEdit, updateCommentEditDraft, type CommentEditState } from "../components/pin-comment-editor";
import { pinarRuntime, shouldUseWorkspaceChrome } from "@/lib/server-header";
import { formatSessionDate } from "@/lib/session-date";
import { sessionListingCopy } from "@/lib/session-listing";
import {
  buildShareUrl,
  canManageCloudShare,
  fetchActiveShare,
  publishShare,
  revokeShare,
} from "@/lib/share-links";
import { shareControlState, type ShareOperation } from "@/lib/share-control-state";
import {
  Badge,
  Button,
  ButtonGroup,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  DropdownMenuTrigger,
  PinBadge,
  ScrollArea,
  SidebarInset,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@pinar/ui";
import ArrowLeftIcon from "~icons/lucide/arrow-left";
import CalendarIcon from "~icons/lucide/calendar-days";
import CheckIcon from "~icons/lucide/check";
import ChevronDownIcon from "~icons/lucide/chevron-down";
import ChevronLeftIcon from "~icons/lucide/chevron-left";
import ChevronRightIcon from "~icons/lucide/chevron-right";
import CircleAlertIcon from "~icons/lucide/circle-alert";
import CopyIcon from "~icons/lucide/copy";
import LoaderCircleIcon from "~icons/lucide/loader-circle";
import LayersIcon from "~icons/lucide/layers";
import ExternalLinkIcon from "~icons/lucide/external-link";
import MessageCircleIcon from "~icons/lucide/message-circle";
import ShareIcon from "~icons/lucide/share-2";
import UnlinkIcon from "~icons/lucide/unlink";
import XIcon from "~icons/lucide/x";

interface WebViewerProps {
  captureIds?: string[];
  initialSession?: Session;
  navigationId?: string;
  onClose?: () => void;
  // Moving and deleting need a list to return to, so the standalone /v/ route
  // leaves them out rather than stranding the reader on a dead session.
  onDelete?: (sessionId: string) => void;
  onMove?: (sessionId: string) => void;
  onNavigate?: (sessionId: string) => void;
  onShareChange?: () => Promise<void> | void;
  presentation?: "modal" | "page";
  sessionId: string;
  siblingIds?: string[];
}

function pinNumber(pin: Pin, index: number) {
  return pin.number || index + 1;
}

function OriginalPageAnchor({ className, url }: { className?: string; url: string }) {
  return (
    <a
      className={className}
      href={url}
      rel="noopener noreferrer"
      target="_blank"
      title={url}
    >
      <span className="truncate">{url}</span>
      <ExternalLinkIcon className="size-3 shrink-0" />
    </a>
  );
}

function CapturePrivacyNote({ session, t }: { session: Session; t: (key: ServerMessageKey, values?: Record<string, string | number>) => string }) {
  if (!session.privacy?.unevaluated) return null;
  return (
    <p className="shrink-0 border-b bg-card px-4 py-2 text-xs text-foreground" role="note">
      {t("viewer.privacyUnevaluated")}
    </p>
  );
}

function ViewerPageIdentity({
  isModal,
  session,
  t,
}: {
  isModal: boolean;
  session: Session;
  t: (key: ServerMessageKey, values?: Record<string, string | number>) => string;
}) {
  const copy = sessionListingCopy(session.page);
  const accessibleName = copy.title || copy.url || t("viewer.annotation");
  const titleClassName = "truncate text-sm font-medium";
  // No visible description here: the title and the URL already identify the page.
  const linkClassName = "inline-flex max-w-full min-w-0 items-center gap-1 overflow-hidden text-sm text-muted-foreground hover:text-primary";
  return (
    <div className="min-w-0 flex-1 space-y-0.5">
      {copy.title ? (
        isModal ? (
          <DialogTitle className={titleClassName}>{copy.title}</DialogTitle>
        ) : (
          <h1 className={titleClassName}>{copy.title}</h1>
        )
      ) : isModal ? (
        <DialogTitle className="sr-only">{accessibleName}</DialogTitle>
      ) : (
        <h1 className="sr-only">{accessibleName}</h1>
      )}
      {isModal ? (
        // The dialog still needs an accessible description, just not a visible one.
        <DialogDescription className="sr-only">
          {copy.description || copy.url || t("viewer.annotation")}
        </DialogDescription>
      ) : null}
      {copy.url ? (
        <OriginalPageAnchor className={linkClassName} url={copy.url} />
      ) : null}
    </div>
  );
}

function locationStrategyLabel(
  t: (key: ServerMessageKey, vars?: Record<string, string | number>) => string,
  location: PinLocation,
) {
  if (location.strategy === "stable-selector") return t("viewer.strategyStableSelector");
  if (location.strategy === "structure") return t("viewer.strategyStructure");
  if (location.strategy === "semantic") return t("viewer.strategySemantic");
  if (location.strategy === "geometry") return t("viewer.strategyGeometry");
  return location.strategy;
}

function locationBadge(t: (key: ServerMessageKey, vars?: Record<string, string | number>) => string, location?: PinLocation) {
  if (!location) return null;
  if (location.confidence === "exact") {
    return {
      hint: t("viewer.locationExactHint"),
      label: t("viewer.locationExact"),
      variant: "successSoft" as const,
    };
  }
  if (location.confidence === "probable") {
    return {
      hint: t("viewer.locationProbableHint"),
      label: t("viewer.locationStrategy", { strategy: locationStrategyLabel(t, location) }),
      variant: "warning" as const,
    };
  }
  return {
    hint: t("viewer.locationNeedsReviewHint"),
    label: t("viewer.locationNeedsReview"),
    variant: "destructive" as const,
  };
}

function LocationConfidenceBadge({
  location,
  t,
}: {
  location?: PinLocation;
  t: (key: ServerMessageKey, vars?: Record<string, string | number>) => string;
}) {
  const badge = locationBadge(t, location);
  if (!badge || cardOmitsLocationMethod(location)) return null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex max-w-full" />}>
        <Badge title={badge.hint} variant={badge.variant}>
          {badge.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{badge.hint}</TooltipContent>
    </Tooltip>
  );
}

function pinLookupId(pin: Pin) {
  return pin.pinId || pin.id || "";
}

function asReviews(value: unknown): PinReview[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is PinReview => (
    isRecord(item)
    && typeof item.pinId === "string"
    && typeof item.status === "string"
    && Array.isArray(item.actions)
    && Array.isArray(item.timeline)
  ));
}

function asExecutions(value: unknown): AgentExecution[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is AgentExecution => (
    isRecord(item)
    && typeof item.id === "string"
    && typeof item.agent === "string"
    && Array.isArray(item.results)
  ));
}

function reviewForPin(reviews: PinReview[], pin: Pin) {
  const pinId = pinLookupId(pin);
  return reviews.find((review) => review.pinId === pinId);
}

function asComments(value: unknown): PinComment[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is PinComment => (
    isRecord(item)
    && typeof item.id === "string"
    && typeof item.captureId === "string"
    && typeof item.pinId === "string"
    && typeof item.actorId === "string"
    && typeof item.actorLabel === "string"
    && typeof item.actorType === "string" && (PIN_COMMENT_ACTOR_TYPES as readonly string[]).includes(item.actorType)
    && typeof item.body === "string"
    && typeof item.createdAt === "string"
  ));
}

function ViewerFrame({ children, className }: { children: ReactNode; className?: string }) {
  if (shouldUseWorkspaceChrome(pinarRuntime())) {
    return (
      <WorkspaceChrome className={className} navigateOnCollectionSelect>
        <SidebarInset className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {children}
        </SidebarInset>
      </WorkspaceChrome>
    );
  }
  return <ServerShell className={className}>{children}</ServerShell>;
}

interface ViewerNavigationProps {
  siblingCount: number;
  siblingIndex: number;
  t: (key: ServerMessageKey, values?: Record<string, string | number>) => string;
  onStep: (delta: number) => void;
}

function ViewerNavigation({ siblingCount, siblingIndex, t, onStep }: ViewerNavigationProps) {
  if (siblingIndex < 0 || siblingCount <= 1) return null;
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className="text-xs text-muted-foreground tabular-nums" role="status">
        {t("viewer.capturePosition", { current: siblingIndex + 1, total: siblingCount })}
      </span>
      <ButtonGroup aria-label={t("viewer.captureNavigation")}>
        <Button
          aria-label={t("viewer.previousCapture")}
          disabled={siblingIndex <= 0}
          size="icon"
          title={t("viewer.previousCapture")}
          type="button"
          variant="outline"
          onClick={() => onStep(-1)}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          aria-label={t("viewer.nextCapture")}
          disabled={siblingIndex >= siblingCount - 1}
          size="icon"
          title={t("viewer.nextCapture")}
          type="button"
          variant="outline"
          onClick={() => onStep(1)}
        >
          <ChevronRightIcon />
        </Button>
      </ButtonGroup>
    </div>
  );
}

function ViewerCloseButton() {
  return (
    <DialogClose render={<Button aria-label="Close" size="icon" title="Close" variant="outline" />}>
      <XIcon />
      <span className="sr-only">Close</span>
    </DialogClose>
  );
}

interface ViewerLoadingStateProps {
  isModal: boolean;
  shareState: "hidden" | "shared" | "unshared";
  siblingCount: number;
  siblingIndex: number;
  t: (key: ServerMessageKey, values?: Record<string, string | number>) => string;
  onStep: (delta: number) => void;
}

function ViewerLoadingState({
  isModal,
  shareState,
  siblingCount,
  siblingIndex,
  t,
  onStep,
}: ViewerLoadingStateProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-viewer-loading>
      {isModal ? (
        <DialogHeader className="sr-only">
          <DialogTitle>{t("viewer.loading")}</DialogTitle>
        </DialogHeader>
      ) : null}
      <header className="relative z-20 flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b bg-card px-3 py-2 sm:gap-4 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isModal ? null : (
            <Button
              aria-label={t("viewer.backHistory")}
              render={<Link preload="intent" search={{ session: undefined }} to="/app" />}
              size="icon-sm"
              title={t("viewer.backHistory")}
              variant="ghost"
            >
              <ArrowLeftIcon />
            </Button>
          )}
          <div className="min-w-0 flex-1 space-y-1.5" data-viewer-loading-identity>
            <Skeleton className="h-4 w-40 max-w-2/3" />
            <Skeleton className="h-3 w-64 max-w-4/5" />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <ViewerNavigation
            siblingCount={siblingCount}
            siblingIndex={siblingIndex}
            t={t}
            onStep={onStep}
          />
          {shareState === "shared" ? (
            <ButtonGroup aria-label={t("dashboard.share")}>
              <Button aria-label={t("share.copyLink")} disabled type="button" variant="outline">
                <CopyIcon data-icon="inline-start" />
                <span className="hidden sm:inline">{t("share.copyLink")}</span>
              </Button>
              <Button aria-label={t("share.revoke")} disabled type="button" variant="outline">
                <UnlinkIcon data-icon="inline-start" />
                <span className="hidden sm:inline">{t("share.revoke")}</span>
              </Button>
            </ButtonGroup>
          ) : shareState === "unshared" ? (
            <Button aria-label={t("share.publish")} disabled type="button" variant="outline">
              <ShareIcon data-icon="inline-start" />
              <span className="hidden sm:inline">{t("share.publish")}</span>
            </Button>
          ) : null}
          <ButtonGroup aria-label={t("viewer.pageActions")}>
            <Button aria-label={t("dashboard.copyPrompt")} disabled size="icon" title={t("dashboard.copyPrompt")} type="button" variant="outline">
              <CopyIcon />
            </Button>
            <Button
              aria-label={t("viewer.moreActions")}
              disabled
              size="icon"
              title={t("viewer.moreActions")}
              type="button"
              variant="outline"
            >
              <ChevronDownIcon />
            </Button>
          </ButtonGroup>
          {isModal ? <ViewerCloseButton /> : null}
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,3fr)_minmax(12rem,2fr)] md:grid-cols-[minmax(0,1fr)_22rem] md:grid-rows-1">
        <div className="min-h-0 min-w-0 bg-muted/20 p-6" data-viewer-loading-stage>
          <Skeleton className="size-full rounded-lg" />
        </div>
        <aside className="flex min-h-0 flex-col border-t bg-card md:border-t-0 md:border-l" data-viewer-loading-sidebar>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
            <div className="flex items-center gap-1.5">
              <CalendarIcon className="shrink-0 text-primary" />
              <Skeleton className="h-3 w-24" />
            </div>
            <div className="flex items-center gap-1.5">
              <MessageCircleIcon className="text-primary" />
              <Skeleton className="h-3 w-12" />
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
            {[0, 1, 2].map((item) => (
              <Card className="w-full gap-3 py-3" key={item}>
                <CardHeader className="grid grid-cols-[auto_1fr] items-start gap-x-2 px-3">
                  <Skeleton className="size-6 rounded-full" />
                  <div className="min-w-0 space-y-2">
                    <Skeleton className="h-4 w-2/5" />
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-4/5" />
                  </div>
                </CardHeader>
                <CardContent className="px-3">
                  <Skeleton className="h-6 w-full rounded-md" />
                </CardContent>
              </Card>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

type CopyPromptPhase = "idle" | "preparing" | "copied" | "error";

export function WebViewer({
  captureIds = [],
  initialSession,
  navigationId,
  onClose,
  onDelete,
  onMove,
  onNavigate,
  onShareChange,
  presentation = "page",
  sessionId,
  siblingIds = [],
}: WebViewerProps) {
  const { language, t } = useServerI18n();
  const { copyViewerContent, handoffMode, includeScreenshot, includeViewer } = useDeliveryPreferences();
  const viewerContentEnabled = includeViewer && copyViewerContent;
  const authSession = useAuthSession();
  const isLocalViewer = pinarRuntime() === "local";
  // Local settings have no AI assistant, so only Cloud accounts can be offered generation.
  const showAiReproduction = !isLocalViewer && isPaidAuthSession(authSession);
  const [loading, setLoading] = useState(true);
  const [pageCopied, setPageCopied] = useState(false);
  const [pageCopyError, setPageCopyError] = useState(false);
  const [batchCopyPhase, setBatchCopyPhase] = useState<CopyPromptPhase>("idle");
  const [copyPhase, setCopyPhase] = useState<CopyPromptPhase>("idle");
  const promptCache = useMemo(() => createBatchPromptCache(), []);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [reviews, setReviews] = useState<PinReview[]>([]);
  const [comments, setComments] = useState<PinComment[]>([]);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  // Bumped after each successful send so the Tiptap editor re-creates from
  // the (cleared) draft; switching pins already re-creates it via editorKey.
  const [draftVersion, setDraftVersion] = useState(0);
  const [commentErrors, setCommentErrors] = useState<Record<string, string>>({});
  const [commentBusy, setCommentBusy] = useState(false);
  // Inline edit of an existing thread message (original note or stored
  // comment): one message at a time, draft separate from the new-comment
  // drafts, discarded when the pin changes.
  const [commentEdit, setCommentEdit] = useState<CommentEditState | null>(null);
  const [commentEditBusy, setCommentEditBusy] = useState(false);
  const [commentEditError, setCommentEditError] = useState("");
  const [executions, setExecutions] = useState<AgentExecution[]>([]);
  const [selectedPin, setSelectedPin] = useState<Pin | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [shareOperation, setShareOperation] = useState<ShareOperation>(null);
  const [revokeSettled, setRevokeSettled] = useState(false);
  const [shareError, setShareError] = useState("");
  const [shareLinkCopied, setShareLinkCopied] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const shareControls = shareControlState({
    operation: shareOperation,
    revokeSettled,
    token: shareToken,
  });
  const [captures, setCaptures] = useState<Session[]>([]);
  const [highlightedCapture, setHighlightedCapture] = useState<string | null>(null);
  const imageRefs = useRef(new Map<string, HTMLDivElement>());
  const captureKey = (presentation === "modal" && captureIds.length ? captureIds : [sessionId]).join(",");
  const pinOwner = (pin: Pin) => captures.find((capture) => capture.pins.some((item) => pinLookupId(item) === pinLookupId(pin))) || session;
  const selectedCapture = selectedPin ? pinOwner(selectedPin) : session;
  const showShareControls = canManageCloudShare(pinarRuntime(), authSession, session);
  const canEditPins = pinarRuntime() === "local" || canManageCloudShare(pinarRuntime(), authSession, session);
  const [pinPatchBusy, setPinPatchBusy] = useState(false);
  const [pinPatchError, setPinPatchError] = useState("");
  // Escape anywhere in the pin dialog cancels an active voice comment first.
  const voiceEscape = useVoiceEscapeGuard();
  const zoom = useImageZoom(captureKey);
  const isModal = presentation === "modal";
  const activeNavigationId = navigationId ?? sessionId;
  const siblingIndex = siblingIds.indexOf(activeNavigationId);
  const loadingShareState = initialSession && canManageCloudShare(pinarRuntime(), authSession, initialSession)
    ? initialSession.isShared ? "shared" : "unshared"
    : "hidden";

  const stepCapture = useCallback((delta: number) => {
    const next = siblingIds[siblingIds.indexOf(activeNavigationId) + delta];
    if (next) onNavigate?.(next);
  }, [activeNavigationId, onNavigate, siblingIds]);

  useEffect(() => {
    if (!isModal || siblingIds.length < 2) return;
    function onKey(event: KeyboardEvent) {
      // Pin details and form controls keep their own arrow-key behavior.
      if (selectedPin) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select, [contenteditable='true'], [role='menu'], [role='listbox'], [role='combobox']")) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      stepCapture(event.key === "ArrowLeft" ? -1 : 1);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isModal, selectedPin, siblingIds, stepCapture]);

  async function loadSession(isCurrent: () => boolean = () => true) {
    const localViewer = pinarRuntime() === "local";
    const results = await Promise.all(captureKey.split(",").map(async (id) => {
      const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
      const data: unknown = await response.json();
      if (!response.ok || !isRecord(data) || !isSession(data.session)) throw new Error("Capture unavailable");
      return {
        comments: asComments(data.comments),
        // Pinar Local never loads agent feedback, even when older rows exist.
        executions: localViewer ? [] : asExecutions(data.executions),
        reviews: asReviews(data.reviews),
        session: data.session,
      };
    }));
    if (!isCurrent()) return;
    setCaptures(results.map((item) => item.session));
    setSession(results.find((item) => item.session.id === sessionId)?.session || results[0].session);
    setReviews(results.flatMap((item) => item.reviews));
    setComments(results.flatMap((item) => item.comments));
    setExecutions(localViewer ? [] : results.flatMap((item) => item.executions));
    setSelectedPin((current) => current ? results.flatMap((item) => item.session.pins).find((pin) => pinLookupId(pin) === pinLookupId(current)) || null : null);
  }

  useEffect(() => {
    let current = true;
    setLoading(true);
    void loadSession(() => current)
      .catch(() => { if (current) setSession(null); })
      .finally(() => { if (current) setLoading(false); });
    return () => {
      current = false;
    };
  }, [captureKey]);

  // Switching pins never carries the in-progress edit text to another pin.
  const selectedPinKey = selectedPin ? pinLookupId(selectedPin) : null;
  useEffect(() => {
    setCommentEdit((current) => discardCommentEditOnPinSwitch(current));
    setCommentEditError("");
  }, [selectedPinKey]);

  useEffect(() => {
    setShareOperation(null);
    setRevokeSettled(false);
    setShareError("");
    setShareLinkCopied(false);
    setShareToken(null);
    if (!showShareControls) return;
    let cancelled = false;
    void fetchActiveShare("session", sessionId)
      .then((token) => {
        if (!cancelled) setShareToken(token);
      })
      .catch(() => {
        if (!cancelled) setShareToken(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, showShareControls]);

  async function submitReview(pin: Pin, action: PinReviewHumanAction) {
    const pinId = pinLookupId(pin);
    if (!pinId || reviewBusy) return;
    setReviewBusy(true);
    setReviewError("");
    try {
      const response = await fetch(
        `/api/sessions/${encodeURIComponent(pinOwner(pin)?.id || sessionId)}/pins/${encodeURIComponent(pinId)}/review`,
        {
          body: JSON.stringify({ action }),
          headers: { "content-type": "application/json" },
          method: "POST",
        },
      );
      if (!response.ok) {
        setReviewError(t("viewer.reviewActionFailed"));
        return;
      }
      await loadSession();
    } catch {
      setReviewError(t("viewer.reviewActionFailed"));
    } finally {
      setReviewBusy(false);
    }
  }

  async function sendComment(pin: Pin) {
    const pinId = pinLookupId(pin);
    const draft = commentDrafts[pinId] ?? "";
    if (!pinId || commentBusy || !draft.trim()) return;
    setCommentBusy(true);
    setCommentErrors((current) => ({ ...current, [pinId]: "" }));
    try {
      const response = await fetch(
        `/api/sessions/${encodeURIComponent(pinOwner(pin)?.id || sessionId)}/pins/${encodeURIComponent(pinId)}/comments`,
        {
          body: JSON.stringify({ body: draft }),
          headers: { "content-type": "application/json" },
          method: "POST",
        },
      );
      if (!response.ok) {
        setCommentErrors((current) => ({ ...current, [pinId]: t("viewer.commentFailed") }));
        return;
      }
      setCommentDrafts((current) => ({ ...current, [pinId]: "" }));
      setDraftVersion((version) => version + 1);
      await loadSession();
    } catch {
      setCommentErrors((current) => ({ ...current, [pinId]: t("viewer.commentFailed") }));
    } finally {
      setCommentBusy(false);
    }
  }

  // Inline edit of a stored thread message. The note patches the pin itself;
  // stored comments patch the comment by id. captureId is always the pin's
  // owner (also for multi-capture batches), never the batch id. Success
  // reloads the session (the conversation refreshes and the edit closes);
  // failure keeps the draft for retry.
  function startThreadEdit(message: PinConversationMessage) {
    if (commentEditBusy) return;
    setCommentEditError("");
    setCommentEdit(startCommentEdit(message.kind === "pin" ? "pin" : "comment", message.id, message.text));
  }

  function cancelThreadEdit() {
    if (commentEditBusy) return;
    setCommentEdit(null);
    setCommentEditError("");
  }

  async function saveThreadEdit() {
    const editing = commentEdit;
    if (!editing || commentEditBusy || !selectedPin) return;
    if (!commentBodyWithinLimit(editing.draft)) return;
    const pinId = pinLookupId(selectedPin);
    const captureId = pinOwner(selectedPin)?.id;
    if (!pinId || !captureId) return;
    const path = editing.target === "pin"
      ? `/api/sessions/${encodeURIComponent(captureId)}/pins/${encodeURIComponent(pinId)}`
      : `/api/sessions/${encodeURIComponent(captureId)}/pins/${encodeURIComponent(pinId)}/comments/${encodeURIComponent(editing.messageId)}`;
    const body = editing.target === "pin" ? { comment: editing.draft } : { body: editing.draft };
    setCommentEditBusy(true);
    setCommentEditError("");
    try {
      const response = await fetch(path, {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      });
      const data: unknown = await response.json();
      if (!response.ok || !isRecord(data) || data.ok !== true) {
        setCommentEditError(t("viewer.commentEditFailed"));
        return;
      }
      // Success leaves the edit (applyCommentEditOutcome: null) and the
      // reload refreshes the conversation with the saved text.
      setCommentEdit(applyCommentEditOutcome(editing, "success"));
      await loadSession();
    } catch {
      // Failure keeps the draft for retry — unless the pin changed in the
      // meantime, in which case the edit was already discarded.
      setCommentEdit((current) => current?.messageId === editing.messageId ? applyCommentEditOutcome(editing, "failure") : current);
      setCommentEditError(t("viewer.commentEditFailed"));
    } finally {
      setCommentEditBusy(false);
    }
  }

  // Viewer edits on a pin (a trimmed evidence list, an accepted diagnosis, a
  // generated component) are stored on the capture through one PATCH.
  async function patchPin(pin: Pin, fields: Record<string, unknown>, failureMessage: ServerMessageKey) {
    const pinId = pinLookupId(pin);
    if (!pinId || pinPatchBusy) return false;
    setPinPatchBusy(true);
    setPinPatchError("");
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(pinOwner(pin)?.id || sessionId)}`, {
        body: JSON.stringify({ pins: [{ ...fields, pinId }] }),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      });
      if (!response.ok) {
        setPinPatchError(t(failureMessage));
        return false;
      }
      await loadSession();
      return true;
    } catch {
      setPinPatchError(t(failureMessage));
      return false;
    } finally {
      setPinPatchBusy(false);
    }
  }

  async function persistReproduction(reproduction: Reproduction | null, captureId = sessionId) {
    if (pinPatchBusy) return false;
    setPinPatchBusy(true);
    setPinPatchError("");
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(captureId)}`, {
        body: JSON.stringify({ reproduction }),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      });
      if (!response.ok) return false;
      await loadSession();
      return true;
    } catch {
      return false;
    } finally {
      setPinPatchBusy(false);
    }
  }

  async function removeEvidenceItem(pin: Pin, index: number) {
    if (!pin.evidence) return;
    const items = pin.evidence.items.filter((_item, position) => position !== index);
    await patchPin(pin, { evidence: items.length ? { ...pin.evidence, items } : null }, "viewer.evidenceRemoveFailed");
  }

  function clipboardViewerUrl() {
    return new URL(`/v/${encodeURIComponent(sessionId)}`, window.location.origin).toString();
  }

  async function copyShareLink() {
    if (!shareControls.copyEnabled || !shareToken) return;
    await navigator.clipboard.writeText(buildShareUrl(sessionId, shareToken, window.location.origin));
    setShareLinkCopied(true);
    window.setTimeout(() => setShareLinkCopied(false), 2_000);
  }

  async function publishShareLink() {
    if (shareOperation) return;
    setShareOperation("publish");
    setRevokeSettled(false);
    setShareError("");
    try {
      setShareToken(await publishShare("session", sessionId));
      await onShareChange?.();
    } catch {
      setShareError(t("share.error"));
    } finally {
      setShareOperation(null);
    }
  }

  async function revokeShareLink() {
    if (shareOperation) return;
    setShareOperation("revoke");
    setRevokeSettled(false);
    setShareError("");
    try {
      await revokeShare("session", sessionId);
      setRevokeSettled(true);
      setShareToken(null);
      await onShareChange?.();
    } catch {
      setShareError(t("share.error"));
    } finally {
      setShareOperation(null);
      setRevokeSettled(false);
    }
  }

  const aggregateBatchId = isModal && session?.batchId ? session.batchId : null;
  // Local prompts never carry agent feedback; Cloud keeps the current behavior.
  const visibleExecutions = isLocalViewer ? [] : executions;
  const promptRevision = aggregateBatchId
    ? batchPromptRevision(captures, reviews, visibleExecutions, {
      copyViewerContent: viewerContentEnabled,
      handoffMode,
      includeScreenshot,
      language,
    })
    : "";
  const promptRevisionRef = useRef(promptRevision);
  promptRevisionRef.current = promptRevision;
  const singlePromptRevision = sessionPromptRevision(session, reviews, visibleExecutions, {
    copyViewerContent: viewerContentEnabled,
    handoffMode,
    includeScreenshot,
    language,
  }, captureKey);
  const singlePromptRevisionRef = useRef(singlePromptRevision);
  singlePromptRevisionRef.current = singlePromptRevision;
  const batchCopyRevision = session?.batchId
    ? batchHandoffRevision(session.batchId, session, reviews, visibleExecutions, {
      copyViewerContent: viewerContentEnabled,
      handoffMode,
      includeScreenshot,
      language,
    }, captureKey)
    : "";
  const batchCopyRevisionRef = useRef(batchCopyRevision);
  batchCopyRevisionRef.current = batchCopyRevision;

  useEffect(() => {
    if (!aggregateBatchId) return;
    void promptCache.prepare(aggregateBatchId, promptRevision, viewerContentEnabled).catch(() => undefined);
  }, [aggregateBatchId, promptCache, promptRevision, viewerContentEnabled]);

  useEffect(() => {
    setCopyPhase("idle");
    setBatchCopyPhase("idle");
    setPageCopyError(false);
  }, [aggregateBatchId, batchCopyRevision, promptRevision, sessionId, singlePromptRevision, viewerContentEnabled]);

  async function copyBatch(batchId: string) {
    if (batchCopyPhase === "preparing") return;
    if (!session || session.batchId !== batchId) return;
    const revision = batchCopyRevision;
    if (!revision) return;
    setBatchCopyPhase("preparing");
    try {
      const result = await copyPromptIfCurrentRevision(
        () => fetchBatchHandoff(batchId, viewerContentEnabled),
        revision,
        () => batchCopyRevisionRef.current,
        (text) => navigator.clipboard.writeText(text),
      );
      if (result === "stale" || batchCopyRevisionRef.current !== revision) return;
      setBatchCopyPhase("copied");
      window.setTimeout(() => {
        setBatchCopyPhase((phase) => phase === "copied" ? "idle" : phase);
      }, 2_000);
    } catch {
      if (batchCopyRevisionRef.current !== revision) return;
      setBatchCopyPhase("error");
    }
  }

  async function copyPage() {
    if (!session) return;
    if (aggregateBatchId) {
      if (copyPhase === "preparing") return;
      const revision = promptRevision;
      const waiting = promptCache.prepared(aggregateBatchId, revision) === undefined;
      if (waiting) setCopyPhase("preparing");
      try {
        const text = await promptCache.prepare(aggregateBatchId, revision, viewerContentEnabled);
        if (promptRevisionRef.current !== revision) return;
        await navigator.clipboard.writeText(text);
        if (promptRevisionRef.current !== revision) return;
        setCopyPhase("copied");
        window.setTimeout(() => setCopyPhase((phase) => phase === "copied" ? "idle" : phase), 2_000);
      } catch {
        if (promptRevisionRef.current !== revision) return;
        setCopyPhase("error");
      }
      return;
    }
    if (viewerContentEnabled) {
      if (session.id !== sessionId) return;
      if (copyPhase === "preparing") return;
      const requestedSessionId = session.id;
      const revision = singlePromptRevision;
      setCopyPhase("preparing");
      try {
        const result = await copyPromptIfCurrentRevision(
          () => fetchSessionHandoff(requestedSessionId, true),
          revision,
          () => singlePromptRevisionRef.current,
          (text) => navigator.clipboard.writeText(text),
        );
        if (result === "stale" || singlePromptRevisionRef.current !== revision) return;
        setCopyPhase("copied");
        window.setTimeout(() => setCopyPhase((phase) => phase === "copied" ? "idle" : phase), 2_000);
      } catch {
        if (singlePromptRevisionRef.current !== revision) return;
        setCopyPhase("error");
      }
      return;
    }
    setPageCopyError(false);
    setPageCopied(false);
    try {
      await navigator.clipboard.writeText(formatClipboardText(
        session.page,
        session.pins,
        session.shotUrl,
        clipboardViewerUrl(),
        session.captureId || session.id,
        session.includeScreenshot !== false,
        handoffMode,
        language,
      ));
      setPageCopied(true);
      window.setTimeout(() => setPageCopied(false), 2_000);
    } catch {
      setPageCopyError(true);
    }
  }

  const copyPromptLabel = aggregateBatchId || viewerContentEnabled
    ? copyPhase === "preparing"
      ? t("dashboard.copyPromptPreparing")
      : copyPhase === "copied"
        ? t("common.copied")
        : copyPhase === "error"
          ? t("dashboard.copyPromptFailed")
          : t("dashboard.copyPrompt")
    : pageCopied ? t("common.copied") : pageCopyError ? t("dashboard.copyPromptFailed") : t("dashboard.copyPrompt");
  const copyPromptCopied = aggregateBatchId || viewerContentEnabled ? copyPhase === "copied" : pageCopied;
  const copyPromptPreparing = aggregateBatchId || viewerContentEnabled ? copyPhase === "preparing" : false;
  const copyPromptFailed = aggregateBatchId || viewerContentEnabled ? copyPhase === "error" : pageCopyError;
  const batchCopyLabel = batchCopyPhase === "preparing"
    ? t("dashboard.copyPromptPreparing")
    : batchCopyPhase === "copied"
      ? t("common.copied")
      : batchCopyPhase === "error"
        ? t("dashboard.copyPromptFailed")
        : t("dashboard.copyBatch");


  function wrapFrame(body: ReactNode, frameClassName?: string) {
    if (!isModal) {
      return <ViewerFrame className={frameClassName}>{body}</ViewerFrame>;
    }
    return (
      <Dialog open onOpenChange={(open) => { if (!open) onClose?.(); }}>
        <DialogContent className="flex h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[calc(100vw-2rem)]">
          {body}
        </DialogContent>
      </Dialog>
    );
  }

  if (loading) {
    return wrapFrame(
      <ViewerLoadingState
        isModal={isModal}
        shareState={loadingShareState}
        siblingCount={siblingIds.length}
        siblingIndex={siblingIndex}
        t={t}
        onStep={stepCapture}
      />,
    );
  }

  if (!session) {
    return wrapFrame(
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
        {isModal ? (
          <DialogTitle className="text-lg font-semibold">{t("viewer.notFound")}</DialogTitle>
        ) : (
          <h1 className="text-lg font-semibold">{t("viewer.notFound")}</h1>
        )}
        <Button render={<Link preload="intent" search={{ session: undefined }} to="/app" />} variant="outline">
          <ArrowLeftIcon data-icon="inline-start" />
          {t("viewer.backHistory")}
        </Button>
      </div>,
      "bg-muted/40",
    );
  }

  const selectedIndex = selectedPin ? (selectedCapture?.pins || []).indexOf(selectedPin) : -1;
  const selectedNumber = selectedPin ? pinNumber(selectedPin, Math.max(0, selectedIndex)) : 0;
  const selectedColor = selectedPin?.color || getPinColor(selectedNumber);
  const selectedMarkdown = selectedPin ? formatPinMarkdown(selectedPin, selectedNumber) : "";
  const batchId = session.batchId ?? null;

  return (
    <TooltipProvider delay={200}>
    {wrapFrame(
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="relative z-20 flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b bg-card px-3 py-2 sm:gap-4 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isModal ? null : (
            <Button
              aria-label={t("viewer.backHistory")}
              render={<Link preload="intent" search={{ session: undefined }} to="/app" />}
              size="icon-sm"
              title={t("viewer.backHistory")}
              variant="ghost"
            >
              <ArrowLeftIcon />
            </Button>
          )}
          <ViewerPageIdentity
            isModal={isModal}
            session={session}
            t={t}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <ViewerNavigation
            siblingCount={siblingIds.length}
            siblingIndex={siblingIndex}
            t={t}
            onStep={stepCapture}
          />
          {showShareControls ? (
            shareControls.branch === "shared" ? (
              <>
                <ButtonGroup aria-label={t("dashboard.share")}>
                  <Button
                    aria-label={shareLinkCopied ? t("share.linkCopied") : t("share.copyLink")}
                    disabled={!shareControls.copyEnabled}
                    title={shareError || t("share.copyLink")}
                    type="button"
                    variant="outline"
                    onClick={() => void copyShareLink()}
                  >
                    {shareLinkCopied ? <CheckIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
                    <span className="hidden sm:inline">{shareLinkCopied ? t("share.linkCopied") : t("share.copyLink")}</span>
                  </Button>
                  <Button
                    aria-label={shareControls.revokeLabel === "revoking" ? t("share.revoking") : t("share.revoke")}
                    disabled={shareControls.revokeDisabled}
                    title={shareError || t("share.revoke")}
                    type="button"
                    variant="outline"
                    onClick={() => void revokeShareLink()}
                  >
                    <UnlinkIcon data-icon="inline-start" />
                    <span className="hidden sm:inline">{shareControls.revokeLabel === "revoking" ? t("share.revoking") : t("share.revoke")}</span>
                  </Button>
                </ButtonGroup>
              </>
            ) : (
              <Button
                aria-label={shareControls.publishLabel === "publishing" ? t("share.publishing") : t("share.publish")}
                disabled={shareControls.publishDisabled}
                title={shareError || t("share.publish")}
                type="button"
                variant="outline"
                onClick={() => void publishShareLink()}
              >
                <ShareIcon data-icon="inline-start" />
                <span className="hidden sm:inline">{shareControls.publishLabel === "publishing" ? t("share.publishing") : t("share.publish")}</span>
              </Button>
            )
          ) : null}
          <ButtonGroup aria-label={t("viewer.pageActions")}>
            <Button
              aria-busy={copyPromptPreparing ? true : undefined}
              aria-invalid={copyPromptFailed ? true : undefined}
              aria-label={copyPromptLabel}
              disabled={copyPromptPreparing}
              size="icon"
              title={copyPromptLabel}
              type="button"
              variant="outline"
              onClick={() => void copyPage()}
            >
              {copyPromptCopied ? <CheckIcon /> : copyPromptPreparing ? <LoaderCircleIcon className="animate-spin" /> : copyPromptFailed ? <CircleAlertIcon /> : <CopyIcon />}
            </Button>
            {batchId && !isModal ? (
              <Button
                aria-busy={batchCopyPhase === "preparing" ? true : undefined}
                aria-invalid={batchCopyPhase === "error" ? true : undefined}
                aria-label={batchCopyLabel}
                disabled={batchCopyPhase === "preparing"}
                type="button"
                variant="outline"
                onClick={() => void copyBatch(batchId)}
              >
                {batchCopyPhase === "copied" ? <CheckIcon data-icon="inline-start" /> : batchCopyPhase === "preparing" ? <LoaderCircleIcon className="animate-spin" data-icon="inline-start" /> : batchCopyPhase === "error" ? <CircleAlertIcon data-icon="inline-start" /> : <LayersIcon data-icon="inline-start" />}
                <span className="hidden sm:inline">{batchCopyLabel}</span>
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={t("viewer.moreActions")}
                    size="icon"
                    title={t("viewer.moreActions")}
                    variant="outline"
                  />
                }
              >
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <SessionActionsMenu
                batchCopied={batchCopyPhase === "copied"}
                batchCopyFailed={batchCopyPhase === "error"}
                batchCopying={batchCopyPhase === "preparing"}
                copied={copyPromptCopied}
                copyFailed={copyPromptFailed}
                copying={copyPromptPreparing}
                privateMarkdown={pinarRuntime() === "local" || showShareControls}
                session={session}
                shareToken={shareToken}
                t={t}
                onDelete={onDelete}
                onMove={onMove}
              />
            </DropdownMenu>
          </ButtonGroup>
          {isModal ? <ViewerCloseButton /> : null}
        </div>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,3fr)_minmax(12rem,2fr)] md:grid-cols-[minmax(0,1fr)_22rem] md:grid-rows-1">
        {captures.some((capture) => capture.shotUrl) ? (
          <div className="relative flex min-h-0 min-w-0 flex-col">
            <CapturePrivacyNote session={session} t={t} />
            <ImageZoomStage
              alt={t("viewer.annotatedScreenshot")}
              src={session.shotUrl || ""}
              stageRef={zoom.stageRef}
              transform={zoom.transform}
              onDoubleClick={() => zoom.transform.scale <= 1 ? zoom.zoomBy(2) : zoom.resetZoom()}
              onPointerCancel={zoom.handlePointerUp}
              onPointerDown={zoom.handlePointerDown}
              onPointerMove={zoom.handlePointerMove}
              onPointerUp={zoom.handlePointerUp}
              onWheel={zoom.handleWheel}
            >
              {captures.length > 1 ? (
                <div className="grid w-full gap-6 p-8" style={{ gridTemplateColumns: `repeat(${Math.ceil(Math.sqrt(captures.length))}, minmax(0, 1fr))` }}>
                  {captures.map((capture) => (
                    <div key={capture.id} data-capture-image={capture.id} ref={(node) => { if (node) imageRefs.current.set(capture.id, node); else imageRefs.current.delete(capture.id); }} className={`overflow-hidden rounded-lg border bg-card shadow-sm ${highlightedCapture === capture.id ? "ring-2 ring-primary" : ""}`}>
                      <div className="truncate border-b px-3 py-2 text-xs font-medium">{capture.page.title || capture.page.url}</div>
                      {capture.shotUrl ? <img alt={capture.page.title || t("viewer.annotatedScreenshot")} src={capture.shotUrl} draggable={false} className="pointer-events-none block w-full select-none" /> : <p className="p-6 text-xs">{t("viewer.screenshotUnavailable")}</p>}
                    </div>
                  ))}
                </div>
              ) : undefined}
            </ImageZoomStage>
            <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
              <div className="pointer-events-auto">
                <ImageZoomControls scale={zoom.transform.scale} onReset={zoom.resetZoom} onZoomBy={zoom.zoomBy} />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 items-center justify-center bg-muted/40 p-6">
            <Card className="w-full max-w-[min(48rem,100%)] p-0 shadow-lg">
              <CardContent className="flex min-h-80 items-center justify-center text-sm text-muted-foreground">
                {t("viewer.screenshotUnavailable")}
              </CardContent>
            </Card>
          </div>
        )}
        <aside className="flex min-h-0 flex-col border-t bg-card md:border-t-0 md:border-l">
            <div className="shrink-0 border-b px-4 py-3">
              <div className="flex min-w-0 items-center justify-between gap-3 text-xs font-medium text-muted-foreground">
                <time className="inline-flex min-w-0 items-center gap-1.5" dateTime={session.createdAt}>
                  <CalendarIcon className="shrink-0 text-primary" />
                  <span className="truncate">{formatSessionDate(session, language)}</span>
                </time>
                <h2 className="inline-flex shrink-0 items-center gap-1.5">
                  <MessageCircleIcon className="text-primary" />
                  {t("dashboard.pinCount", { count: captures.reduce((count, capture) => count + capture.pins.length, 0) })}
                </h2>
              </div>
            </div>
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-3 p-4">
                {captures.filter((capture) => capture.reproduction).map((capture) => (
                  <ReproductionTimeline
                    canEdit={canEditPins}
                    key={capture.id}
                    reproduction={capture.reproduction!}
                    sessionId={capture.id}
                    showAi={showAiReproduction && canEditPins}
                    onPersist={(value) => persistReproduction(value, capture.id)}
                  />
                ))}
                {captures.flatMap((capture) => capture.pins.map((pin, index) => ({ capture, pin, index }))).map(({ capture, pin, index }) => {
                  const number = pinNumber(pin, index);
                  const color = pin.color || getPinColor(number);
                  const review = reviewForPin(reviews, pin);
                  return (
                    <div className="flex flex-col gap-2" key={`${capture.id}-${pinLookupId(pin)}`}>
                    <Button
                      className="h-auto w-full justify-start p-0 text-left whitespace-normal"
                      title={t("viewer.openPin", { number })}
                      variant="ghost"
                      onClick={() => { setHighlightedCapture(capture.id); const image = imageRefs.current.get(capture.id); if (image) zoom.focusElement(image); setSelectedPin(pin); }}
                    >
                      <Card className="w-full gap-3 py-3 transition-colors hover:ring-primary/35">
                        <CardHeader className="grid grid-cols-[auto_1fr] items-start gap-x-2 px-3">
                          <PinBadge color={color} number={number} />
                          <div className="min-w-0">
                            <CardTitle className="text-sm">
                              {pinCardTitle(pin, { area: t("viewer.areaSelection"), element: t("viewer.element") })}
                            </CardTitle>
                            <CardDescription className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-foreground">
                              {pin.comment}
                            </CardDescription>
                            {captures.length > 1 ? <p className="mt-1 truncate text-xs text-muted-foreground">{capture.page.title || capture.page.url}</p> : null}
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {review && cardShowsConcluded(review.status) ? (
                                <Badge variant="successSoft">{t("viewer.pinConcluded")}</Badge>
                              ) : null}
                              <LocationConfidenceBadge location={pin.location} t={t} />
                            </div>
                          </div>
                        </CardHeader>
                        {(pin.selector || pin.domPath || pin.path) && (
                          <CardContent className="px-3">
                            <code className="block truncate rounded-md bg-muted px-2 py-1.5 text-[10px] text-muted-foreground">
                              {pin.selector || pin.domPath || pin.path}
                            </code>
                          </CardContent>
                        )}
                      </Card>
                    </Button>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          </aside>
      </div>
      </div>,
    )}
      <Dialog
        open={Boolean(selectedPin)}
        onOpenChange={(open, details) => {
          if (keepOpenForVoiceEscape(voiceEscape, open, details)) return;
          if (!open) setSelectedPin(null);
        }}
      >
        <DialogContent className="min-w-0 max-w-[calc(100vw-2rem)] overflow-x-hidden sm:max-w-5xl" outsideScroll>
          {selectedPin && (
            <Tabs className="min-w-0" defaultValue="comments">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <DialogHeader className="min-w-0">
                  <div className="flex items-center gap-3">
                    <PinBadge color={selectedColor} number={selectedNumber} />
                    <div>
                      <DialogTitle>{t("viewer.pinTitle", { number: selectedNumber })}</DialogTitle>
                      <DialogDescription>
                        {selectedPin.location
                          ? locationBadge(t, selectedPin.location)?.hint
                          : t("viewer.completeContext")}
                      </DialogDescription>
                    </div>
                  </div>
                </DialogHeader>
                <div className="flex min-w-0 items-center gap-2">
                  <TabsList className="min-w-0 flex-1 overflow-hidden sm:flex-none" variant="segmented">
                    <TabsTrigger value="comments">{t("viewer.comments")}</TabsTrigger>
                    <TabsTrigger value="preview">{t("viewer.preview")}</TabsTrigger>
                  </TabsList>
                  <DialogClose
                    render={<Button aria-label="Close" className="shrink-0" size="icon-sm" title="Close" variant="ghost" />}
                  >
                    <XIcon />
                    <span className="sr-only">Close</span>
                  </DialogClose>
                </div>
              </div>
              <TabsContent className="min-w-0" value="comments">
                {(() => {
                  const review = reviewForPin(reviews, selectedPin);
                  const concluded = cardShowsConcluded(review?.status);
                  const pinId = pinLookupId(selectedPin);
                  const owner = pinOwner(selectedPin);
                  const thread = pinConversation({
                    agentExecutions: isLocalViewer ? [] : executions,
                    captureCreatedAt: owner?.createdAt || "",
                    captureId: owner?.id || sessionId,
                    comments,
                    pin: selectedPin,
                    pinAuthor: t("viewer.originalPinComment"),
                  });
                  const draft = commentDrafts[pinId] ?? "";
                  // Note edits need canEditPins; stored comments follow the
                  // thread rules (local: any real comment; cloud: author only).
                  const canEditMessage = (message: PinConversationMessage) =>
                    message.kind === "pin"
                      ? canEditPins
                      : canEditThreadComment(message, {
                          cloud: !isLocalViewer,
                          isCommentAuthor:
                            message.actorId != null &&
                            authSession !== null &&
                            authSession.kind === "account" &&
                            authSession.userId === message.actorId,
                        });
                  return (
                    <VoiceEscapeGuardContext.Provider value={voiceEscape}>
                      <PinDiscussion
                        busyLoader={<LoaderCircleIcon className="animate-spin" />}
                        canEdit={canEditPins}
                        canEditMessage={canEditMessage}
                        concluded={concluded}
                        draft={draft}
                        editBusy={commentEditBusy}
                        editDraft={commentEdit}
                        editError={commentEditError}
                        editorKey={`${pinId}:${draftVersion}`}
                        language={language}
                        onDraftChange={(value) => setCommentDrafts((current) => ({ ...current, [pinId]: value }))}
                        onEditCancel={cancelThreadEdit}
                        onEditDraftChange={(value) =>
                          setCommentEdit((current) => (current ? updateCommentEditDraft(current, value) : current))
                        }
                        onEditSave={() => void saveThreadEdit()}
                        onEditStart={startThreadEdit}
                        onReview={(action) => void submitReview(selectedPin, action)}
                        onSend={() => void sendComment(selectedPin)}
                        pinId={pinId}
                        reviewBusy={reviewBusy}
                        reviewError={reviewError}
                        sendBusy={commentBusy}
                        sendError={commentErrors[pinId] ?? ""}
                        shot={owner?.shotUrl ? { alt: owner.page?.title || owner.page?.url || t("viewer.annotatedScreenshot"), href: owner.shotUrl } : null}
                        thread={thread}
                        t={t}
                      />
                    </VoiceEscapeGuardContext.Provider>
                  );
                })()}
              </TabsContent>
              <TabsContent className="min-w-0 flex flex-col gap-3" value="preview">
                {selectedPin.evidence ? (
                  <PinEvidence
                    busy={pinPatchBusy}
                    canEdit={canEditPins}
                    evidence={selectedPin.evidence}
                    onRemove={(index) => void removeEvidenceItem(selectedPin, index)}
                  />
                ) : null}
                {pinPatchError ? <p className="text-xs text-destructive">{pinPatchError}</p> : null}
                <div className="min-w-0 overflow-hidden rounded-lg border bg-card">
                  <article className="min-w-0 flex flex-col gap-4 p-5 text-sm leading-relaxed">
                    <ReactMarkdown
                      components={{
                        h1: (props) => <h1 className="text-xl font-semibold tracking-tight" {...props} />,
                        h2: (props) => <h2 className="border-b pb-2 text-sm font-semibold" {...props} />,
                        p: (props) => <p className="whitespace-pre-wrap text-foreground" {...props} />,
                        ul: (props) => <ul className="flex list-disc flex-col gap-2 pl-5" {...props} />,
                        code: (props) => <code className="break-words font-mono text-xs [overflow-wrap:anywhere]" {...props} />,
                        pre: (props) => <pre className="whitespace-pre-wrap break-words rounded-md border bg-muted p-3 text-xs [overflow-wrap:anywhere]" {...props} />,
                      }}
                    >
                      {selectedMarkdown}
                    </ReactMarkdown>
                  </article>
                </div>
              </TabsContent>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
