import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  captureDestinationOptions,
  captureDestinationPath,
  type ProjectTreeProject,
  SUPPORTED_LANGUAGES,
} from "@pinar/shared";
import {
  Badge,
  Button,
  Cascader,
  cn,
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  ProjectIconGlyph,
  SectionHeading,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  toast,
} from "@pinar/ui";
import { AgentAccessSettings } from "@/components/AgentAccessSettings";
import { resolveSettingsSection, showsAiSection, showsAiSettings, type SettingsSection } from "@/components/global-settings-sections";
import { announceAiSettingsChanged } from "@/lib/ai-settings-signal";
import { isProjectTreeProject, isRecord } from "@/lib/api-data";
import { isPaidAuthSession, useAuthSession } from "@/lib/auth-session";
import { useDeliveryPreferences } from "@/lib/delivery-preferences";
import { useServerI18n } from "@/lib/i18n";
import { collectionDisplayName } from "@pinar/shared";
import { isSupportedLanguage } from "@/lib/language";
import { importLocalExport, LocalImportStoppedError, type LocalImportProgress } from "@/lib/local-import";
import { findProductRelease, loadReleaseContent, type ProductRelease } from "@/lib/release-content";
import { pinarRuntime } from "@/lib/server-header";
import { SERVER_BUILD, SERVER_VERSION, SERVER_VERSION_LABEL } from "@/lib/version";
import type { DiscoveredModel, ModelKind } from "@/server/ai/model-kinds";
import DatabaseIcon from "~icons/lucide/database";
import InfoIcon from "~icons/lucide/info";
import ExternalLinkIcon from "~icons/lucide/external-link";
import FolderIcon from "~icons/lucide/folder";
import HistoryIcon from "~icons/lucide/history";
import InboxIcon from "~icons/lucide/inbox";
import KeyRoundIcon from "~icons/lucide/key-round";
import LaptopIcon from "~icons/lucide/laptop";
import MonitorIcon from "~icons/lucide/monitor";
import MoonIcon from "~icons/lucide/moon";
import ShieldCheckIcon from "~icons/lucide/shield-check";
import SlidersHorizontalIcon from "~icons/lucide/sliders-horizontal";
import SunIcon from "~icons/lucide/sun";
import XIcon from "~icons/lucide/x";

type ThemeMode = "dark" | "light" | "system";
type AiUsageStatus = "idle" | "loading" | "ready" | "unavailable";
type AiUsageFeature = "assistant_turn" | "capture_filing" | "reproduction" | "voice_pin";
type AiMode = "byok" | "disabled" | "local";
type AiSettingsStatus = "clearing" | "idle" | "loading" | "ready" | "saving" | "testing";

interface AiUsageHistoryEntry {
  completedAt: string | null;
  createdAt: string;
  credits: number;
  feature: AiUsageFeature;
  status: "refunded" | "reserved" | "succeeded";
}

interface LocalAiSettings {
  apiKey: string;
  apiKeyPreview: string;
  endpoint: string;
  hasApiKey: boolean;
  mode: AiMode;
  model: string;
  transcriptionModel: string;
}

interface GlobalSettingsDialogProps {
  initialSection?: SettingsSection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface AiModelFieldProps {
  allowEmpty?: boolean;
  disabled: boolean;
  label: string;
  models: string[];
  offLabel?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  toggleLabel?: string;
  value: string;
}

interface AiModelList {
  key: string;
  loading: boolean;
  models: DiscoveredModel[];
}

const EMPTY_AI_MODELS: AiModelList = { key: "", loading: false, models: [] };

// A saved model outside the provider's list stays available as an extra
// option, so choosing from the list never silently rewrites the saved value.
export function aiModelOptions(models: string[], value: string, allowEmpty = false): string[] {
  const options = allowEmpty ? [""] : [];
  for (const model of models) {
    if (!options.includes(model)) options.push(model);
  }
  if (value && !options.includes(value)) options.splice(allowEmpty ? 1 : 0, 0, value);
  return options;
}

// The server classifies every discovered id. The language field offers only
// language models; the transcription field offers only transcription models,
// with the full list as a fallback when the endpoint has none so an unusual
// name can still be selected. A saved value is added by aiModelOptions.
export function modelIdsForKind(models: DiscoveredModel[], kind: ModelKind): string[] {
  return models.filter((model) => model.kind === kind).map((model) => model.id);
}

export function transcriptionModelIds(models: DiscoveredModel[]): string[] {
  const ids = modelIdsForKind(models, "transcription");
  return ids.length ? ids : models.map((model) => model.id);
}

// Mirrors aiEndpointDestination from @pinar/cli/ai-settings without pulling
// its Node-only vault imports into the browser bundle. A typed key is bound
// to this canonical destination, never to the raw text of the endpoint field.
export function canonicalAiEndpoint(endpoint: string): string {
  const value = endpoint.trim();
  let url: URL;
  try { url = new URL(value); } catch { return value; }
  url.pathname = url.pathname.replace(/\/+/g, "/").replace(/\/$/, "");
  url.search = "";
  url.hash = "";
  return url.toString();
}

// A draft key is sent only while the endpoint still names the destination
// where the user typed it. Leaving it unset after an endpoint edit is what
// prevents automatic discovery from carrying the key to the new host.
export function boundAiKey(key: string, keyEndpoint: string, endpoint: string): string | undefined {
  if (!key || !keyEndpoint) return undefined;
  return canonicalAiEndpoint(keyEndpoint) === canonicalAiEndpoint(endpoint) ? key : undefined;
}

// Discovery only forwards a key while its binding still matches. Test and
// Save are explicit actions: they send the populated draft to the endpoint
// currently in the field, so a reported success never drops the typed key.
export function aiKeyForRequest(key: string, keyEndpoint: string, endpoint: string, explicit: boolean) {
  if (explicit) {
    return key.trim() ? { apiKey: key, apiKeyEndpoint: canonicalAiEndpoint(endpoint) } : undefined;
  }
  const bound = boundAiKey(key, keyEndpoint, endpoint);
  return bound ? { apiKey: bound, apiKeyEndpoint: canonicalAiEndpoint(keyEndpoint) } : undefined;
}

// Base UI reports a closed-picker Escape as a null value change. That is a
// dismissal, not a request to clear the saved model or turn voice off.
export function modelFieldValue(next: string | null, reason: string | undefined, current: string): string {
  if (reason === "escape-key") return current;
  return typeof next === "string" ? next : "";
}

// The shared Base UI Combobox is the select-with-custom-value path: its input
// is editable, so a model id the endpoint did not list can still be typed.
export function AiModelField({ allowEmpty = false, disabled, label, models, offLabel = "", onChange, placeholder, toggleLabel = label, value }: AiModelFieldProps) {
  const items = useMemo(() => aiModelOptions(models, value, allowEmpty), [allowEmpty, models, value]);
  const containerRef = useRef<HTMLDivElement>(null);
  const hadModelsRef = useRef(models.length > 0);
  const focusTransferRef = useRef<{ start: number; end: number } | null>(null);
  const hasModels = models.length > 0;
  // Read the outgoing control before React replaces it: the browser has not
  // rendered the new branch yet, so its focus and selection are still live.
  if (typeof document !== "undefined" && hasModels && !hadModelsRef.current) {
    const active = containerRef.current?.querySelector("input");
    if (active instanceof HTMLInputElement && document.activeElement === active) {
      focusTransferRef.current = { start: active.selectionStart ?? active.value.length, end: active.selectionEnd ?? active.value.length };
    }
  }
  useLayoutEffect(() => {
    hadModelsRef.current = hasModels;
    const pending = focusTransferRef.current;
    if (!pending) return;
    focusTransferRef.current = null;
    const input = containerRef.current?.querySelector("input");
    if (input instanceof HTMLInputElement) {
      input.focus();
      input.setSelectionRange(pending.start, pending.end);
    }
  }, [hasModels]);
  const field = hasModels ? (
    <Combobox
      autoComplete="none"
      disabled={disabled}
      itemToStringLabel={(item) => String(item)}
      itemToStringValue={(item) => String(item)}
      items={items}
      value={value}
      onInputValueChange={(input, details) => {
        // A closed picker turns Escape into a null value change and an input
        // clear. Cancel both so the draft survives, and allow the key to
        // reach the dialog so it dismisses through its normal close path.
        // An open popup is handled by Base UI's own dismissal: it closes the
        // list without emitting this change.
        if (details.reason === "escape-key") {
          details.cancel();
          details.allowPropagation();
          return;
        }
        // Typing is the only input-value change the form owns. Base UI also
        // resets the field on dismissal and selection; onValueChange handles
        // the latter, and a dismissal must not clear the draft.
        if (details.reason === "input-change" && input !== value) onChange(input);
      }}
      onValueChange={(next, details) => {
        const selected = modelFieldValue(next, details.reason, value);
        if (selected !== value) onChange(selected);
      }}
    >
      <ComboboxInput
        aria-label={label}
        className="w-full"
        disabled={disabled}
        placeholder={placeholder}
        triggerLabel={toggleLabel}
      />
      <ComboboxContent align="end">
        <ComboboxList>
          {(item) => (
            <ComboboxItem key={String(item)} value={String(item)}>
              {allowEmpty && item === "" ? offLabel : String(item)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  ) : (
    <Input
      aria-label={label}
      disabled={disabled}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
  return <div className="w-full" ref={containerRef}>{field}</div>;
}

type OpenGlobalSettings = (section?: SettingsSection) => void;

const GlobalSettingsContext = createContext<OpenGlobalSettings | null>(null);

const THEME_STORAGE_KEY = "pinar-theme";
const PINAR_GITHUB_URL = "https://github.com/zommehq/pinar";
const PINAR_WEBSITE_URL = "https://pinar.dev";
const MODEL_LIST_DEBOUNCE_MS = 300;
const AI_USAGE_FEATURES = new Set<AiUsageFeature>([
  "assistant_turn",
  "capture_filing",
  "reproduction",
  "voice_pin",
]);
const AI_USAGE_FEATURE_LABELS = {
  assistant_turn: "settings.aiUsageAssistantTurn",
  capture_filing: "settings.aiUsageCaptureFiling",
  reproduction: "settings.aiUsageReproduction",
  voice_pin: "settings.aiUsageVoicePin",
} as const;

// The entries of GET /api/account/entitlements the usage section lists: the
// voice pin, the assistant turn, the automatic capture filing, and the
// reproduction steps; other features and malformed items are dropped. null
// when the answer has no aiUsage list.
export function aiUsageHistory(value: unknown): AiUsageHistoryEntry[] | null {
  if (!isRecord(value) || !Array.isArray(value.aiUsage)) return null;
  const entries: AiUsageHistoryEntry[] = [];
  for (const item of value.aiUsage) {
    if (!isRecord(item)
      || !AI_USAGE_FEATURES.has(item.feature as AiUsageFeature)
      || typeof item.credits !== "number"
      || !Number.isFinite(item.credits)
      || Number(item.credits) <= 0
      || typeof item.createdAt !== "string"
      || Number.isNaN(Date.parse(item.createdAt))
      || (item.status !== "refunded" && item.status !== "reserved" && item.status !== "succeeded")
      || (item.completedAt !== null && typeof item.completedAt !== "string")) continue;
    entries.push({
      completedAt: item.completedAt,
      createdAt: item.createdAt,
      credits: Number(item.credits),
      feature: item.feature as AiUsageFeature,
      status: item.status,
    });
  }
  return entries;
}

// Mirrors the extension's defaultDestination: the first project's inbox.
function serverDefaultDestination(projects: ProjectTreeProject[]) {
  const ordered = [...projects].sort((left, right) => left.position - right.position);
  for (const project of ordered) {
    const inbox = project.collections.find((collection) => collection.isProtected);
    if (inbox) return { collectionId: inbox.id, projectId: project.id };
  }
  return null;
}

export function CaptureDestinationSettings({ projects }: { projects: ProjectTreeProject[] }) {
  const {
    autoCaptureDestination,
    autoCaptureDestinationAvailable: autoAvailable,
    available,
    captureDestination,
    patch,
  } = useDeliveryPreferences();
  const { t } = useServerI18n();
  // The switch shows the saved setting. Unavailable and off, it cannot be
  // turned on; unavailable and on, it can still be turned off, and the
  // manual destination stays locked until it is.
  const automatic = autoCaptureDestination;
  const inboxLabel = t("dashboard.protectedInbox");
  const destinationOptions = useMemo(
    () => captureDestinationOptions({
      collectionIcon: (collection) => collection.isProtected ? <InboxIcon /> : <FolderIcon />,
      collectionLabel: (collection) => collectionDisplayName(collection, inboxLabel),
      projectIcon: (project) => <ProjectIconGlyph icon={project.icon} />,
      tree: { projects },
    }),
    [inboxLabel, projects],
  );
  // Without an explicit choice the server uses the first project's inbox;
  // show that path so the field never reads as empty.
  const destinationPath = useMemo(
    () => captureDestinationPath({ projects }, captureDestination ?? serverDefaultDestination(projects)),
    [captureDestination, projects],
  );

  function selectCaptureDestination(path: string[]) {
    const projectId = path[0];
    const collectionId = path.at(-1);
    if (!projectId || !collectionId || path.length < 2) return;
    if (captureDestination?.collectionId === collectionId && captureDestination.projectId === projectId) return;
    void patch({ captureDestination: { collectionId, projectId } });
  }

  return (
    <div className="flex flex-col gap-5">
      <SectionHeading>{t("settings.captureHeading")}</SectionHeading>
      <SettingRow
        description={autoAvailable ? t("settings.autoCaptureDestinationDescription") : (
          <>
            {t("settings.autoCaptureDestinationDescription")}
            <span className="block">
              {automatic ? t("settings.autoCaptureDestinationInboxFallback") : t("settings.autoCaptureDestinationUnavailable")}
            </span>
          </>
        )}
        title={t("settings.autoCaptureDestination")}
      >
        <Switch
          aria-label={t("settings.autoCaptureDestination")}
          checked={automatic}
          disabled={!available || (!autoAvailable && !automatic)}
          onCheckedChange={(value) => void patch({ autoCaptureDestination: value })}
        />
      </SettingRow>
      <SettingRow controlClassName="min-w-0 max-w-72" description={t("settings.captureDestinationDescription")} title={t("settings.captureDestination")}>
        <Cascader
          aria-label={t("settings.captureDestination")}
          disabled={!available || automatic || destinationOptions.length === 0}
          emptyText={t("dashboard.noCollectionsFound")}
          options={destinationOptions}
          placeholder={t("settings.collection")}
          searchPlaceholder={t("dashboard.search")}
          value={destinationPath}
          onValueChange={selectCaptureDestination}
        />
      </SettingRow>
    </div>
  );
}

function currentThemeMode(): ThemeMode {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === "dark" || stored === "light") return stored;
  return "system";
}

function resolveDarkTheme(theme: ThemeMode) {
  return theme === "dark"
    || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
}

function applyTheme(theme: ThemeMode) {
  const dark = resolveDarkTheme(theme);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  if (theme === "system") localStorage.removeItem(THEME_STORAGE_KEY);
  else localStorage.setItem(THEME_STORAGE_KEY, theme);
}

// Every link in About reads the same way the rest of the workspace shows a
// page URL: title, then the address itself as the link, with the new-tab mark.
function AboutLink({ description, href, title }: { description?: string; href: string; title: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-sm font-medium">{title}</span>
      {description ? <span className="text-sm leading-5 text-muted-foreground">{description}</span> : null}
      <a
        className="inline-flex max-w-full items-center gap-1 text-sm text-muted-foreground hover:text-primary"
        href={href}
        rel="noopener noreferrer"
        target="_blank"
      >
        <span className="min-w-0 truncate">{href}</span>
        <ExternalLinkIcon className="size-3.5 shrink-0" />
      </a>
    </div>
  );
}

function absoluteUrl(path: string) {
  return typeof window === "undefined" ? path : new URL(path, window.location.origin).toString();
}

function settingsNavButtonClass(isActive: boolean) {
  return cn(
    // The label is translated, so its length is unbounded: let it wrap instead of
    // spilling past the sidebar. `hyphens-auto` uses the dictionary for <html lang>.
    "h-auto w-full justify-start gap-2 rounded-md px-2 py-1.5 text-left font-normal hyphens-auto whitespace-normal hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-sidebar-ring [&>span]:min-w-0",
    isActive && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
  );
}

export function GlobalSettingsDialog({ initialSection = "general", open, onOpenChange }: GlobalSettingsDialogProps) {
  const {
    available,
    copyViewerContent,
    handoffMode,
    includeScreenshot,
    includeViewer,
    patch,
    refresh: refreshPreferences,
    sensitiveQueryKeys,
    voicePostProcessing,
  } = useDeliveryPreferences();
  const { language, languageName, setLanguage, t } = useServerI18n();
  const [section, setSection] = useState<SettingsSection>("general");
  const [aiSettings, setAiSettings] = useState<LocalAiSettings>({ apiKey: "", apiKeyPreview: "", endpoint: "", hasApiKey: false, mode: "disabled", model: "", transcriptionModel: "" });
  const [aiKeyEndpoint, setAiKeyEndpoint] = useState("");
  const [aiSettingsStatus, setAiSettingsStatus] = useState<AiSettingsStatus>("idle");
  const [aiModels, setAiModels] = useState<AiModelList>(EMPTY_AI_MODELS);
  const [importProgress, setImportProgress] = useState<LocalImportProgress | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const aiFeedbackToastId = useRef<string | number | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);
  const importFeedbackToastId = useRef<string | number | null>(null);
  const [aiUsage, setAiUsage] = useState<AiUsageHistoryEntry[]>([]);
  const [aiUsageStatus, setAiUsageStatus] = useState<AiUsageStatus>("idle");
  const [theme, setTheme] = useState<ThemeMode>("system");
  const [projects, setProjects] = useState<ProjectTreeProject[]>([]);
  const [sensitiveQueryKeysDraft, setSensitiveQueryKeysDraft] = useState("");
  const runtime = pinarRuntime();
  const authSession = useAuthSession();
  const showPaidAi = runtime === "cloud" && isPaidAuthSession(authSession);
  const showAiSettings = showsAiSettings(runtime, isPaidAuthSession(authSession));
  const showLocalAi = showsAiSection(runtime);
  const showAgentAccess = runtime === "cloud";
  const [currentRelease, setCurrentRelease] = useState<ProductRelease | null>();

  useEffect(() => {
    if (!open) return;
    setSection(resolveSettingsSection(initialSection, { runtime, showAgentAccess }));
    setTheme(currentThemeMode());
    setSensitiveQueryKeysDraft(sensitiveQueryKeys);
  }, [initialSection, open, runtime, sensitiveQueryKeys, showAgentAccess]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/project-tree");
        const body: unknown = await response.json().catch(() => null);
        if (cancelled) return;
        if (!response.ok || !isRecord(body) || !isRecord(body.tree) || !Array.isArray(body.tree.projects)) {
          setProjects([]);
          return;
        }
        setProjects(body.tree.projects.filter(isProjectTreeProject));
      } catch {
        if (!cancelled) setProjects([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !showPaidAi) return undefined;
    const controller = new AbortController();
    setAiUsage([]);
    setAiUsageStatus("loading");
    void fetch("/api/account/entitlements", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() as Promise<unknown> : null)
      .then((value) => {
        if (controller.signal.aborted) return;
        const history = aiUsageHistory(value);
        if (history === null) {
          setAiUsageStatus("unavailable");
          return;
        }
        setAiUsage(history);
        setAiUsageStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setAiUsageStatus("unavailable");
      });
    return () => controller.abort();
  }, [open, showPaidAi]);

  useEffect(() => {
    if (!open || runtime !== "local") return undefined;
    const controller = new AbortController();
    setAiSettingsStatus("loading");
    void fetch("/api/ai/settings", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const value: unknown = await response.json().catch(() => null);
        if (!response.ok || !isRecord(value)) throw new Error(t("settings.aiUnavailable"));
        if (value.mode !== "disabled" && value.mode !== "local" && value.mode !== "byok") throw new Error(t("settings.aiUnavailable"));
        setAiKeyEndpoint("");
        setAiSettings({
          apiKey: "",
          apiKeyPreview: typeof value.apiKeyPreview === "string" ? value.apiKeyPreview : "",
          endpoint: typeof value.endpoint === "string" ? value.endpoint : "",
          hasApiKey: value.hasApiKey === true,
          mode: value.mode,
          model: typeof value.model === "string" ? value.model : "",
          transcriptionModel: typeof value.transcriptionModel === "string" ? value.transcriptionModel : "",
        });
        setAiSettingsStatus("ready");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        aiFeedbackToastId.current = toast.error(error instanceof Error ? error.message : t("settings.aiUnavailable"));
        setAiSettingsStatus("ready");
      });
    return () => controller.abort();
  }, [open, runtime, t]);

  // The model ids come from the local server: the browser never sees the
  // stored key. A debounced, abortable POST re-runs on endpoint and key edits;
  // every failure leaves the list empty, which keeps the free-text field.
  const modelListInput = useMemo(() => JSON.stringify({
    endpoint: aiSettings.endpoint,
    key: boundAiKey(aiSettings.apiKey, aiKeyEndpoint, aiSettings.endpoint) ?? "",
    mode: aiSettings.mode,
  }), [aiKeyEndpoint, aiSettings.apiKey, aiSettings.endpoint, aiSettings.mode]);
  useEffect(() => {
    if (!open || runtime !== "local" || aiSettingsStatus === "loading") return undefined;
    const input = JSON.parse(modelListInput) as { endpoint: string; key: string; mode: AiMode };
    const keyEndpoint = input.key ? canonicalAiEndpoint(aiKeyEndpoint) : "";
    if (input.mode === "disabled" || !input.endpoint) {
      setAiModels(EMPTY_AI_MODELS);
      return undefined;
    }
    const controller = new AbortController();
    let active = true;
    setAiModels({ key: modelListInput, loading: true, models: [] });
    const timer = setTimeout(() => {
      void fetch("/api/ai/models", {
        body: JSON.stringify({
          endpoint: input.endpoint,
          mode: input.mode,
          ...(input.key ? { apiKey: input.key, apiKeyEndpoint: keyEndpoint } : {}),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: controller.signal,
      })
        .then(async (response) => {
          const value: unknown = await response.json().catch(() => null);
          if (!active || controller.signal.aborted) return;
          const models = response.ok && isRecord(value) && value.ok === true && Array.isArray(value.models)
            ? value.models.flatMap((model): DiscoveredModel[] => {
                if (!isRecord(model)
                  || typeof model.id !== "string"
                  || !model.id
                  || (model.kind !== "language" && model.kind !== "embedding" && model.kind !== "transcription" && model.kind !== "speech" && model.kind !== "rerank")) return [];
                return [{ id: model.id, kind: model.kind }];
              })
            : [];
          setAiModels({ key: modelListInput, loading: false, models });
        })
        .catch(() => {
          if (!active || controller.signal.aborted) return;
          setAiModels({ key: modelListInput, loading: false, models: [] });
        });
    }, MODEL_LIST_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [aiKeyEndpoint, modelListInput, open, runtime, aiSettingsStatus]);

  // A closing dialog or an unmounted component stops a running import, so the
  // progress state cannot outlive the UI that shows it.
  useEffect(() => {
    return () => {
      importAbortRef.current?.abort();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void loadReleaseContent(language)
      .then((content) => {
        if (!cancelled) setCurrentRelease(findProductRelease(content, SERVER_VERSION));
      })
      .catch(() => {
        if (!cancelled) setCurrentRelease(null);
      });
    return () => {
      cancelled = true;
    };
  }, [language, open]);

  useEffect(() => {
    if (theme !== "system") return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => applyTheme("system");
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, [theme]);

  const sectionLabel = section === "about"
    ? t("settings.aboutTitle")
    : section === "agentAccess"
      ? t("settings.agentAccess")
    : section === "ai" || section === "aiUsage"
      ? t("settings.ai")
    : section === "capture"
      ? t("settings.capture")
    : section === "data"
      ? t("settings.data")
      : section === "interface"
        ? t("settings.interface")
        : t("settings.general");
  const sectionDescription = section === "about"
    ? t("settings.aboutDescription")
    : section === "agentAccess"
      ? t("settings.agentAccessDescription")
    : section === "aiUsage"
      ? t("settings.aiUsageDescription")
    : section === "ai"
      ? t("settings.aiDescription")
    : section === "capture"
      ? t("settings.captureDescription")
      : section === "data"
        ? t("settings.dataDescription")
      : section === "interface"
        ? t("settings.interfaceDescription")
        : t("settings.generalDescription");
  // The form is locked while the initial load has not finished or a request is
  // in flight; the fields themselves stay editable while only the load is pending.
  const aiFormBusy = aiSettingsStatus !== "ready" && aiSettingsStatus !== "idle";
  const aiWriteBusy = aiSettingsStatus === "saving" || aiSettingsStatus === "clearing" || aiSettingsStatus === "testing";
  const discoveredModels = aiModels.key === modelListInput ? aiModels.models : EMPTY_AI_MODELS.models;
  const languageIds = useMemo(() => modelIdsForKind(discoveredModels, "language"), [discoveredModels]);
  const transcriptionIds = useMemo(() => transcriptionModelIds(discoveredModels), [discoveredModels]);

  function aiSettingsPayload(explicit = false) {
    const suppliedKey = aiKeyForRequest(aiSettings.apiKey, aiKeyEndpoint, aiSettings.endpoint, explicit);
    return {
      endpoint: aiSettings.endpoint,
      mode: aiSettings.mode,
      model: aiSettings.model,
      transcriptionModel: aiSettings.transcriptionModel,
      ...(suppliedKey ?? {}),
    };
  }

  // Sonner deletes a toast by id in a later animation frame, so a new toast with the
  // same id created within that window is the one that gets deleted. Result toasts
  // therefore never reuse a fixed id; the previous id is tracked to clear stale feedback.
  function clearAiFeedback() {
    if (aiFeedbackToastId.current !== null) {
      toast.dismiss(aiFeedbackToastId.current);
      aiFeedbackToastId.current = null;
    }
  }
  function clearImportFeedback() {
    if (importFeedbackToastId.current !== null) {
      toast.dismiss(importFeedbackToastId.current);
      importFeedbackToastId.current = null;
    }
  }

  // Maps a transcription probe failure to a translated reason without
  // exposing the provider's raw error text.
  function aiTranscriptionReason(code: unknown) {
    if (code === "ai_scope_denied") return t("settings.aiReasonScope");
    if (code === "ai_auth_failed") return t("settings.aiReasonAuth");
    if (code === "ai_model_unavailable") return t("settings.aiReasonModel");
    return t("settings.aiReasonEndpoint");
  }

  async function testAiConnection() {
    setAiSettingsStatus("testing");
    clearAiFeedback();
    try {
      const response = await fetch("/api/ai/settings/test", {
        body: JSON.stringify(aiSettingsPayload(true)),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const value: unknown = await response.json().catch(() => null);
      if (!response.ok || !isRecord(value) || value.ok !== true) {
        throw new Error(isRecord(value) && typeof value.error === "string" ? value.error : t("settings.aiUnavailable"));
      }
      const testedModel = typeof value.model === "string" ? value.model : aiSettings.model;
      const transcription = isRecord(value.transcription) ? value.transcription : null;
      const transcriptionModel = transcription && typeof transcription.model === "string"
        ? transcription.model
        : aiSettings.transcriptionModel;
      if (transcription) {
        aiFeedbackToastId.current = transcription.ok === true
          ? toast.success(t("settings.aiConnectionOkWithTranscription", { model: testedModel, transcriptionModel }))
          : toast.warning(t("settings.aiTranscriptionFailed", {
              model: testedModel,
              reason: aiTranscriptionReason(transcription.code),
              transcriptionModel,
            }));
      } else {
        aiFeedbackToastId.current = toast.success(t("settings.aiConnectionOk", { model: testedModel }));
      }
    } catch (error) {
      aiFeedbackToastId.current = toast.error(error instanceof Error ? error.message : t("settings.aiUnavailable"));
    } finally {
      setAiSettingsStatus("ready");
    }
  }

  async function saveAiSettings() {
    setAiSettingsStatus("saving");
    clearAiFeedback();
    try {
      const response = await fetch("/api/ai/settings", {
        body: JSON.stringify(aiSettingsPayload(true)),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
      });
      const value: unknown = await response.json().catch(() => null);
      if (!response.ok || !isRecord(value)) {
        throw new Error(isRecord(value) && typeof value.error === "string" ? value.error : t("settings.aiUnavailable"));
      }
      setAiKeyEndpoint("");
      setAiSettings((current) => ({
        ...current,
        apiKey: "",
        apiKeyPreview: typeof value.apiKeyPreview === "string" ? value.apiKeyPreview : current.apiKeyPreview,
        hasApiKey: value.hasApiKey === true,
      }));
      const tested = isRecord(value.tested) ? value.tested : null;
      const testedModel = tested && typeof tested.model === "string" ? tested.model : aiSettings.model;
      const transcription = tested && isRecord(tested.transcription) ? tested.transcription : null;
      const transcriptionModel = transcription && typeof transcription.model === "string"
        ? transcription.model
        : aiSettings.transcriptionModel;
      if (value.mode === "disabled") {
        // Turning the AI off also answers without `tested`: there is no
        // connection to test, so neither the tested nor the untested-key
        // message applies.
        aiFeedbackToastId.current = toast.success(t("settings.aiDisabledSaved"));
      } else if (transcription) {
        aiFeedbackToastId.current = transcription.ok === true
          ? toast.success(t("settings.aiSavedWithTranscription", { model: testedModel, transcriptionModel }))
          : toast.warning(t("settings.aiSavedTranscriptionFailed", {
              model: testedModel,
              reason: aiTranscriptionReason(transcription.code),
              transcriptionModel,
            }));
      } else if (!tested) {
        // A BYOK save aimed at a new endpoint can be stored without a key of
        // its own. The server then answers without `tested`: the connection
        // was never probed, so a "tested" toast would be a lie.
        aiFeedbackToastId.current = toast.warning(t("settings.aiSavedUntested", { model: testedModel }));
      } else {
        aiFeedbackToastId.current = toast.success(t("settings.aiSaved", { model: testedModel }));
      }
      // The saved AI decides whether the server can choose a capture's
      // collection and whether the composers offer the microphone.
      void refreshPreferences();
      announceAiSettingsChanged();
    } catch (error) {
      aiFeedbackToastId.current = toast.error(error instanceof Error ? error.message : t("settings.aiUnavailable"));
    } finally {
      setAiSettingsStatus("ready");
    }
  }

  async function clearAiKey() {
    setAiSettingsStatus("clearing");
    clearAiFeedback();
    try {
      const response = await fetch("/api/ai/settings/key", { method: "DELETE" });
      const value: unknown = await response.json().catch(() => null);
      if (!response.ok || !isRecord(value)) {
        throw new Error(isRecord(value) && typeof value.error === "string" ? value.error : t("settings.aiUnavailable"));
      }
      setAiKeyEndpoint("");
      setAiSettings((current) => ({
        ...current,
        apiKey: "",
        apiKeyPreview: "",
        hasApiKey: false,
      }));
      aiFeedbackToastId.current = toast.success(t("settings.aiKeyRemoved"));
      void refreshPreferences();
      announceAiSettingsChanged();
    } catch (error) {
      aiFeedbackToastId.current = toast.error(error instanceof Error ? error.message : t("settings.aiUnavailable"));
    } finally {
      setAiSettingsStatus("ready");
    }
  }

  // Cloud-only data row: the local export is a plain file, so the browser does
  // the whole job; the importer reports progress per session and stops on a
  // fatal answer (auth, trial, quota) or an invalid file.
  async function importLocalFile(file: File) {
    clearImportFeedback();
    setImportProgress({ done: 0, failed: 0, total: 0 });
    const controller = new AbortController();
    importAbortRef.current = controller;
    try {
      const result = await importLocalExport(file, { onProgress: (progress) => setImportProgress(progress), signal: controller.signal });
      if (result.failed.length > 0) {
        importFeedbackToastId.current = toast.error(t("settings.importPartial", { count: result.imported, failed: result.failed.length }));
      } else {
        importFeedbackToastId.current = toast.success(t("settings.importDone", { count: result.imported }));
      }
    } catch (error) {
      if (error instanceof LocalImportStoppedError && error.invalidFile) {
        importFeedbackToastId.current = toast.error(t("settings.importInvalid"));
      } else {
        importFeedbackToastId.current = toast.error(t("settings.importStopped", { error: error instanceof Error ? error.message : String(error) }));
      }
    } finally {
      setImportProgress(null);
      if (importAbortRef.current === controller) importAbortRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function selectTheme(nextTheme: ThemeMode) {
    setTheme(nextTheme);
    applyTheme(nextTheme);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(44rem,calc(100dvh-2rem))] w-[min(68rem,calc(100vw-2rem))] max-w-none gap-0 overflow-hidden rounded-xl p-0 sm:max-w-none">
        <DialogDescription className="sr-only">{t("settings.description")}</DialogDescription>
        <div className="flex min-h-0 min-w-0 flex-1">
          <aside className="hidden h-full w-[210px] shrink-0 flex-col border-r border-sidebar-border bg-muted/20 p-2 sm:flex">
            <div className="px-2 py-3">
              <DialogTitle>{t("settings.title")}</DialogTitle>
              <span className="block text-xs text-muted-foreground">Pinar</span>
            </div>
            <nav aria-label={t("settings.title")} className="mt-2 flex flex-col gap-1">
              <Button
                aria-current={section === "general" ? "page" : undefined}
                className={settingsNavButtonClass(section === "general")}
                variant="ghost"
                onClick={() => setSection("general")}
              >
                <SlidersHorizontalIcon />
                {t("settings.general")}
              </Button>
              <Button
                aria-current={section === "capture" ? "page" : undefined}
                className={settingsNavButtonClass(section === "capture")}
                variant="ghost"
                onClick={() => setSection("capture")}
              >
                <ShieldCheckIcon />
                {t("settings.captureNav")}
              </Button>
              {showAgentAccess ? (
                <Button
                  aria-current={section === "agentAccess" ? "page" : undefined}
                  className={settingsNavButtonClass(section === "agentAccess")}
                  variant="ghost"
                  onClick={() => setSection("agentAccess")}
                >
                  <KeyRoundIcon />
                  {t("settings.agentAccess")}
                </Button>
              ) : null}
              <Button
                aria-current={section === "interface" ? "page" : undefined}
                className={settingsNavButtonClass(section === "interface")}
                variant="ghost"
                onClick={() => setSection("interface")}
              >
                <MonitorIcon />
                {t("settings.interfaceNav")}
              </Button>
              {showLocalAi ? (
                <Button
                  aria-current={section === "ai" ? "page" : undefined}
                  className={settingsNavButtonClass(section === "ai")}
                  variant="ghost"
                  onClick={() => setSection("ai")}
                >
                  <HistoryIcon />
                  {t("settings.ai")}
                </Button>
              ) : null}
              <Button
                aria-current={section === "data" ? "page" : undefined}
                className={settingsNavButtonClass(section === "data")}
                variant="ghost"
                onClick={() => setSection("data")}
              >
                <DatabaseIcon />
                {t("settings.data")}
              </Button>
              {showAiSettings ? (
                <Button
                  aria-current={section === "aiUsage" ? "page" : undefined}
                  className={settingsNavButtonClass(section === "aiUsage")}
                  variant="ghost"
                  onClick={() => setSection("aiUsage")}
                >
                  <HistoryIcon />
                  {t("settings.ai")}
                </Button>
              ) : null}
              <Button
                aria-current={section === "about" ? "page" : undefined}
                className={settingsNavButtonClass(section === "about")}
                variant="ghost"
                onClick={() => setSection("about")}
              >
                <InfoIcon />
                {t("settings.about")}
              </Button>
            </nav>
          </aside>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex min-h-20 shrink-0 items-start justify-between gap-4 border-b p-4">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">{sectionLabel}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{sectionDescription}</p>
              </div>
              <DialogClose
                aria-label={t("settings.close")}
                className="flex size-8 shrink-0 items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground shadow-none outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <XIcon className="size-4" />
              </DialogClose>
            </header>
            <nav aria-label={t("settings.title")} className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 sm:hidden">
              <Button size="sm" variant={section === "general" ? "secondary" : "ghost"} onClick={() => setSection("general")}>{t("settings.general")}</Button>
              <Button size="sm" variant={section === "capture" ? "secondary" : "ghost"} onClick={() => setSection("capture")}>{t("settings.captureNav")}</Button>
              {showAgentAccess ? <Button size="sm" variant={section === "agentAccess" ? "secondary" : "ghost"} onClick={() => setSection("agentAccess")}><KeyRoundIcon />{t("settings.agentAccess")}</Button> : null}
              <Button size="sm" variant={section === "interface" ? "secondary" : "ghost"} onClick={() => setSection("interface")}>{t("settings.interfaceNav")}</Button>
              {showLocalAi ? <Button size="sm" variant={section === "ai" ? "secondary" : "ghost"} onClick={() => setSection("ai")}><HistoryIcon />{t("settings.ai")}</Button> : null}
              <Button size="sm" variant={section === "data" ? "secondary" : "ghost"} onClick={() => setSection("data")}><DatabaseIcon />{t("settings.data")}</Button>
              {showAiSettings ? <Button size="sm" variant={section === "aiUsage" ? "secondary" : "ghost"} onClick={() => setSection("aiUsage")}>{t("settings.ai")}</Button> : null}
              <Button size="sm" variant={section === "about" ? "secondary" : "ghost"} onClick={() => setSection("about")}>{t("settings.about")}</Button>
            </nav>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 max-sm:scroll-pb-24 max-sm:pb-28">
              <section className={cn("flex flex-col gap-5", section !== "general" && "hidden")}>
                <SettingRow controlClassName="w-36" description={t("settings.languageDescription")} title={t("common.language")}>
                  <Select
                    items={SUPPORTED_LANGUAGES.map((candidate) => ({ label: languageName(candidate), value: candidate }))}
                    value={language}
                    onValueChange={(value) => {
                      if (value && isSupportedLanguage(value)) {
                        setLanguage(value);
                        void patch({ language: value });
                      }
                    }}
                  >
                    <SelectTrigger aria-label={t("common.language")} className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent align="end">
                      <SelectGroup>
                        {SUPPORTED_LANGUAGES.map((candidate) => <SelectItem key={candidate} value={candidate}>{languageName(candidate)}</SelectItem>)}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </SettingRow>
              </section>
              <section className={cn("flex flex-col gap-5", section !== "capture" && "hidden")}>
                <CaptureDestinationSettings projects={projects} />
                <div className="flex flex-col gap-5">
                  <SectionHeading>{t("settings.handoffHeading")}</SectionHeading>
                  <SettingRow description={t("settings.handoffModeDescription")} title={t("settings.handoffMode")}>
                    <Switch
                      aria-label={t("settings.handoffMode")}
                      checked={handoffMode === "full"}
                      disabled={!available}
                      onCheckedChange={(checked) => void patch({ handoffMode: checked ? "full" : "compact" })}
                    />
                  </SettingRow>
                  <SettingRow description={t("dashboard.includeScreenshotHint")} title={t("dashboard.includeScreenshot")}>
                    <Switch
                      aria-label={t("dashboard.includeScreenshot")}
                      checked={includeScreenshot}
                      disabled={!available}
                      onCheckedChange={(value) => void patch({ includeScreenshot: value })}
                    />
                  </SettingRow>
                  <SettingRow description={t("settings.includeViewerDescription")} title={t("settings.includeViewer")}>
                    <Switch
                      aria-label={t("settings.includeViewer")}
                      checked={includeViewer}
                      disabled={!available}
                      onCheckedChange={(value) => void patch({ includeViewer: value })}
                    />
                  </SettingRow>
                  <SettingRow description={t("settings.copyViewerContentDescription")} title={t("settings.copyViewerContent")}>
                    <Switch
                      aria-label={t("settings.copyViewerContent")}
                      checked={copyViewerContent}
                      disabled={!available || !includeViewer}
                      onCheckedChange={(value) => void patch({ copyViewerContent: value })}
                    />
                  </SettingRow>
                </div>
                <div className="flex flex-col gap-5">
                  <SectionHeading>{t("settings.privacyHeading")}</SectionHeading>
                  <SettingRow layout="stack" description={t("settings.privacyQueryKeysDescription")} title={t("settings.privacyQueryKeys")}>
                    <Input
                      aria-label={t("settings.privacyQueryKeys")}
                      disabled={!available}
                      maxLength={2000}
                      value={sensitiveQueryKeysDraft}
                      onBlur={() => {
                        if (sensitiveQueryKeysDraft !== sensitiveQueryKeys) {
                          void patch({ sensitiveQueryKeys: sensitiveQueryKeysDraft });
                        }
                      }}
                      onChange={(event) => setSensitiveQueryKeysDraft(event.target.value)}
                    />
                  </SettingRow>
                </div>
              </section>
              <section className={cn("flex flex-col gap-5", section !== "interface" && "hidden")}>
                <SettingRow description={t("settings.themeDescription")} title={t("settings.theme")}>
                  <Tabs
                    value={theme}
                    onValueChange={(value) => {
                      if (value === "system" || value === "light" || value === "dark") selectTheme(value);
                    }}
                  >
                    <TabsList aria-label={t("settings.theme")} variant="segmented">
                      <TabsTrigger aria-label={t("settings.themeSystem")} title={t("settings.themeSystem")} value="system"><LaptopIcon /></TabsTrigger>
                      <TabsTrigger aria-label={t("settings.themeLight")} title={t("settings.themeLight")} value="light"><SunIcon className="text-amber-500" /></TabsTrigger>
                      <TabsTrigger aria-label={t("settings.themeDark")} title={t("settings.themeDark")} value="dark"><MoonIcon className="text-blue-500" /></TabsTrigger>
                    </TabsList>
                  </Tabs>
                </SettingRow>
              </section>
              {showAgentAccess ? <section className={cn("flex flex-col gap-5", section !== "agentAccess" && "hidden")}>
                <AgentAccessSettings canCreate={showPaidAi} open={open && section === "agentAccess"} projects={projects} />
              </section> : null}
              {showLocalAi ? (
                <section className={cn("flex flex-col gap-5", section !== "ai" && "hidden")}>
                  <SettingRow controlClassName="w-72" description={t("settings.aiModeDescription")} title={t("settings.aiMode")}>
                    <Select
                      disabled={aiFormBusy}
                      items={[
                        { label: t("settings.aiDisabled"), value: "disabled" },
                        { label: t("settings.aiLocal"), value: "local" },
                        { label: t("settings.aiByok"), value: "byok" },
                      ]}
                      value={aiSettings.mode}
                      onValueChange={(value) => {
                        if (value !== "disabled" && value !== "local" && value !== "byok") return;
                        setAiSettings((current) => ({
                          ...current,
                          endpoint: value === "local" && !current.endpoint ? "http://127.0.0.1:11434/v1" : current.endpoint,
                          mode: value,
                        }));
                      }}
                    >
                      <SelectTrigger aria-label={t("settings.aiMode")} className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent align="end">
                        <SelectGroup>
                          <SelectItem value="disabled">{t("settings.aiDisabled")}</SelectItem>
                          <SelectItem value="local">{t("settings.aiLocal")}</SelectItem>
                          <SelectItem value="byok">{t("settings.aiByok")}</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </SettingRow>
                  {aiSettings.mode !== "disabled" ? (
                    <>
                      <SettingRow controlClassName="w-72" description={t("settings.aiEndpointDescription")} title={t("settings.aiEndpoint")}>
                        <Input
                          aria-label={t("settings.aiEndpoint")}
                          autoComplete="url"
                          disabled={aiWriteBusy}
                          placeholder="http://127.0.0.1:11434/v1"
                          value={aiSettings.endpoint}
                          onChange={(event) => {
                            setAiSettings((current) => ({ ...current, endpoint: event.target.value }));
                          }}
                        />
                      </SettingRow>
                      <SettingRow controlClassName="w-72" description={t("settings.aiModelDescription")} title={t("settings.aiModel")}>
                        <AiModelField
                          disabled={aiWriteBusy}
                          label={t("settings.aiModel")}
                          models={languageIds}
                          placeholder="llama3.2"
          toggleLabel={t("settings.aiModelToggle")}
                          value={aiSettings.model}
                          onChange={(model) => setAiSettings((current) => ({ ...current, model }))}
                        />
                      </SettingRow>
                      <SettingRow controlClassName="w-72" description={t("settings.aiTranscriptionModelDescription")} title={t("settings.aiTranscriptionModel")}>
                        <AiModelField
                          allowEmpty
                          disabled={aiWriteBusy}
                          label={t("settings.aiTranscriptionModel")}
                          models={transcriptionIds}
                          offLabel={t("settings.aiVoiceOff")}
          toggleLabel={t("settings.aiTranscriptionModelToggle")}
                          value={aiSettings.transcriptionModel}
                          onChange={(transcriptionModel) => setAiSettings((current) => ({ ...current, transcriptionModel }))}
                        />
                      </SettingRow>
                      {aiSettings.mode === "byok" ? (
                        <SettingRow controlClassName="w-72" description={t("settings.aiKeyDescription")} title={t("settings.aiKey")}>
                          <div className="relative w-full">
                            <Input
                              aria-label={t("settings.aiKey")}
                              autoComplete="off"
                              className={cn("w-full", aiSettings.hasApiKey && "pr-9")}
                              disabled={aiWriteBusy}
                              placeholder={aiSettings.apiKeyPreview || (aiSettings.hasApiKey ? t("settings.aiKeyStored") : "sk-…")}
                              type="password"
                              value={aiSettings.apiKey}
                              onChange={(event) => {
                                setAiKeyEndpoint(canonicalAiEndpoint(aiSettings.endpoint));
                                setAiSettings((current) => ({ ...current, apiKey: event.target.value }));
                              }}
                            />
                            {aiSettings.hasApiKey ? (
                              <Button
                                aria-label={t("settings.aiKeyRemove")}
                                className="absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                disabled={aiWriteBusy}
                                size="icon-xs"
                                title={t("settings.aiKeyRemove")}
                                type="button"
                                variant="ghost"
                                onClick={() => void clearAiKey()}
                              >
                                <XIcon className="size-3.5" />
                              </Button>
                            ) : null}
                          </div>
                        </SettingRow>
                      ) : null}
                    </>
                  ) : null}
                  <div className="flex justify-end gap-2">
                    <Button
                      disabled={aiFormBusy}
                      type="button"
                      variant="outline"
                      onClick={() => void testAiConnection()}
                    >
                      {aiSettingsStatus === "testing" ? t("settings.aiTesting") : t("settings.aiTestConnection")}
                    </Button>
                    <Button
                      disabled={aiFormBusy}
                      type="button"
                      onClick={() => void saveAiSettings()}
                    >
                      {aiSettingsStatus === "saving" ? t("settings.aiTesting") : t("settings.aiSave")}
                    </Button>
                  </div>
                </section>
              ) : null}
              <section className={cn("flex flex-col gap-5", section !== "data" && "hidden")}>
                {runtime === "local" ? (
                  <SettingRow controlClassName="w-72" description={t("settings.exportDataDescription")} title={t("settings.exportData")}>
                    <Button render={<a download href="/api/export" />}>{t("settings.exportData")}</Button>
                  </SettingRow>
                ) : (
                  <>
                    <SettingRow controlClassName="w-72" description={t("settings.importDataDescription")} title={t("settings.importData")}>
                      <Button disabled={importProgress !== null} type="button" onClick={() => fileInputRef.current?.click()}>
                        {t("settings.importChoose")}
                      </Button>
                      <input
                        accept=".zip,application/zip"
                        aria-hidden="true"
                        className="hidden"
                        ref={fileInputRef}
                        tabIndex={-1}
                        type="file"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) void importLocalFile(file);
                        }}
                      />
                    </SettingRow>
                    {importProgress ? (
                      <div className="flex flex-col gap-1" role="status">
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${importProgress.total === 0 ? 0 : Math.min(100, Math.round((importProgress.done / importProgress.total) * 100))}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm text-muted-foreground">{t("settings.importProgress", { done: importProgress.done, total: importProgress.total })}</p>
                          <Button type="button" onClick={() => importAbortRef.current?.abort()}>
                            {t("settings.importCancel")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </section>
              {showAiSettings ? <section className={cn("flex flex-col gap-3", section !== "aiUsage" && "hidden")}>
                  <div className="flex flex-col gap-3">
                    <SettingRow
                      description={t("settings.voicePostProcessingDescription")}
                      title={t("settings.voicePostProcessing")}
                    >
                      <Switch
                        aria-label={t("settings.voicePostProcessing")}
                        checked={voicePostProcessing}
                        disabled={!available}
                        onCheckedChange={(value) => void patch({ voicePostProcessing: value })}
                      />
                    </SettingRow>
                    {aiUsageStatus === "loading" || aiUsageStatus === "idle" ? (
                  <p className="rounded-lg border bg-card px-3 py-3 text-sm text-muted-foreground">{t("settings.aiUsageLoading")}</p>
                ) : aiUsageStatus === "unavailable" ? (
                  <p className="rounded-lg border bg-card px-3 py-3 text-sm text-muted-foreground">{t("settings.aiUsageUnavailable")}</p>
                ) : aiUsage.length === 0 ? (
                  <p className="rounded-lg border bg-card px-3 py-3 text-sm text-muted-foreground">{t("settings.aiUsageEmpty")}</p>
                ) : aiUsage.map((entry) => (
                  <div className="flex items-center justify-between gap-4 rounded-lg border bg-card px-3 py-3" key={`${entry.createdAt}-${entry.feature}`}>
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{t(AI_USAGE_FEATURE_LABELS[entry.feature])}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.completedAt || entry.createdAt))}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {entry.status === "reserved" ? <Badge variant="secondary">{t("settings.aiUsagePending")}</Badge> : null}
                      {entry.status === "refunded" ? <Badge variant="outline">{t("settings.aiUsageRefunded")}</Badge> : null}
                      <span className="text-sm font-medium tabular-nums">{t("settings.aiUsageCredits", { count: entry.credits })}</span>
                    </div>
                  </div>
                ))}
                  </div>
              </section> : null}
              <section className={cn("flex flex-col gap-5", section !== "about" && "hidden")}>
                <div className="flex flex-col gap-5">
                  <SectionHeading>{t("settings.versionHeading")}</SectionHeading>
                  <SettingRow controlClassName="w-52" title={t("settings.productName")}>
                    <span className="text-sm tabular-nums">{SERVER_VERSION_LABEL}</span>
                  </SettingRow>
                </div>
                <div className="flex flex-col gap-5">
                  <SectionHeading>{t("settings.linksHeading")}</SectionHeading>
                  <AboutLink
                    description={SERVER_BUILD
                      ? t("settings.whatsNewAhead", { version: SERVER_VERSION })
                      : currentRelease
                        ? `${currentRelease.title}. ${currentRelease.summary}`
                        : currentRelease === null
                          ? t("settings.whatsNewUnpublished")
                          : undefined}
                    href={absoluteUrl("/releases")}
                    title={t("settings.whatsNew")}
                  />
                  <AboutLink href={PINAR_WEBSITE_URL} title={t("settings.website")} />
                  <AboutLink href={PINAR_GITHUB_URL} title={t("settings.github")} />
                  <AboutLink href={absoluteUrl("/legal/terms")} title={t("settings.terms")} />
                  <AboutLink href={absoluteUrl("/legal/privacy")} title={t("settings.privacyPolicy")} />
                </div>
              </section>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function GlobalSettingsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [initialSection, setInitialSection] = useState<SettingsSection>("general");
  const openSettings = useCallback<OpenGlobalSettings>((section = "general") => {
    setInitialSection(section);
    setOpen(true);
  }, []);

  return (
    <GlobalSettingsContext.Provider value={openSettings}>
      {children}
      <GlobalSettingsDialog initialSection={initialSection} open={open} onOpenChange={setOpen} />
    </GlobalSettingsContext.Provider>
  );
}

export function useGlobalSettings() {
  const openSettings = useContext(GlobalSettingsContext);
  if (!openSettings) throw new Error("useGlobalSettings must be used within GlobalSettingsProvider");
  return openSettings;
}
