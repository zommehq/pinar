import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  type AuthSession,
  type CaptureDestination,
  captureDestinationOptions,
  captureDestinationPath,
  collectionDisplayName,
  type CopyOnFinishBatch,
  getBestLanguage,
  type HandoffMode,
  macosDesktopDmgUrl,
  mergeDeliveryPreferences,
  type PinarSettings,
  type ProjectTree,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
  type ThemeMode,
  type TranslationDictionary,
  translations,
  windowsDesktopSetupUrl,
} from "@pinar/shared";
import {
  Button,
  Cascader,
  type CascaderOption,
  Input,
  PinarMark,
  ProjectIconGlyph,
  ScrollArea,
  ScrollBar,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  SettingRow,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toaster,
  toast,
} from "@pinar/ui";
import IconCheck from "~icons/lucide/check";
import IconCoffee from "~icons/lucide/coffee";
import IconCopy from "~icons/lucide/copy";
import IconExternalLink from "~icons/lucide/external-link";
import IconFolder from "~icons/lucide/folder";
import IconGithub from "~icons/radix-icons/github-logo";
import IconHeart from "~icons/lucide/heart";
import IconInbox from "~icons/lucide/inbox";
import IconLaptop from "~icons/lucide/laptop";
import IconLoaderCircle from "~icons/lucide/loader-circle";
import IconLogOut from "~icons/lucide/log-out";
import IconMail from "~icons/lucide/mail";
import IconMoon from "~icons/lucide/moon";
import IconSave from "~icons/lucide/save";
import IconSun from "~icons/lucide/sun";
import extensionPackage from "../../package.json";
import "../../../../extension/keyboard.js";
import { accountTypeLabel, normalizeCloudTrial } from "../../../../extension/cloud-trial.js";
import { cloudFailureMessage } from "./cloud-failure-message";
import { beginTrialLoad, decideAuthLoad, decideTrialLoad, type TrialLoadClock } from "./cloud-trial-load";
import {
  cloudEnvironment,
  resolveCloudUrl,
} from "../../../../extension/environment.js";
import {
  type ExtensionResponseBase,
  withExtensionResponseFallback,
} from "./extension-response";

const LANGUAGE_OPTIONS = SUPPORTED_LANGUAGES.map((code) => ({ code, label: translations[code].name }));

const SECTION_HEADER = "text-[11px] font-semibold uppercase leading-none tracking-wider text-muted-foreground";
const SECTION_DESC = "mt-0.5 mb-5 text-xs text-muted-foreground";

const OVERLAY_SHORTCUTS = [
  { description: "shortcut_pin_element_desc", keys: "Enter", label: "shortcut_pin_element" },
  { description: "shortcut_walk_dom_desc", keys: "↑ / ↓", label: "shortcut_walk_dom" },
  { description: "shortcut_mask_desc", keys: "M", label: "shortcut_mask" },
  { description: "shortcut_toggle_regions_desc", keys: "R", label: "shortcut_toggle_regions" },
  { description: "shortcut_cancel_desc", keys: "Esc", label: "shortcut_cancel" },
  { description: "shortcut_copy_desc", keys: "copy", label: "shortcut_copy" },
] as const satisfies ReadonlyArray<{ description: keyof TranslationDictionary; keys: string; label: keyof TranslationDictionary }>;

function ShortcutRow({ description, editLabel, keys, label, onEdit }: { description: string; editLabel?: string; keys: string; label: string; onEdit?: () => void }) {
  const chip = <kbd className="block rounded border bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground transition-colors group-hover/shortcut:border-primary group-hover/shortcut:text-foreground">{keys}</kbd>;
  return (
    <li>
      <SettingRow description={description} size="xs" title={label}>
        {onEdit ? (
          <button aria-label={editLabel} className="group/shortcut shrink-0 cursor-pointer rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/30" title={editLabel} type="button" onClick={onEdit}>{chip}</button>
        ) : (
          chip
        )}
      </SettingRow>
    </li>
  );
}

const COMMAND_TEXT = {
  _execute_action: { description: "shortcuts_toggle_desc", label: "shortcuts_toggle_label" },
  "finish-batch": { description: "shortcuts_finish_batch_desc", label: "shortcuts_finish_batch_label" },
  "cancel-batch": { description: "shortcuts_cancel_batch_desc", label: "shortcuts_cancel_batch_label" },
  "open-panel": { description: "shortcuts_open_panel_desc", label: "shortcuts_open_panel_label" },
} as const satisfies Record<string, { description: keyof TranslationDictionary; label: keyof TranslationDictionary }>;

function commandText(command: chrome.commands.Command, t: TranslationDictionary) {
  const keys = COMMAND_TEXT[command.name as keyof typeof COMMAND_TEXT];
  // Chrome only knows the English manifest description; our own UI must not.
  if (!keys) return { description: "", label: command.description || command.name || "" };
  return { description: t[keys.description], label: t[keys.label] };
}

function ShortcutsTab({ platform, t }: { platform: "mac" | "win" | "other"; t: TranslationDictionary }) {
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);

  useEffect(() => {
    const read = () => chrome.commands?.getAll?.((all) => setCommands(all ?? []));
    read();
    // Chrome fires no event when a binding changes on chrome://extensions/shortcuts,
    // so re-read whenever the user comes back to this page.
    const onVisibility = () => { if (document.visibilityState === "visible") read(); };
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <div className={`flex flex-col ${commands.length ? "gap-5" : "gap-2"}`}>
      <section className="flex flex-col">
        <span className={SECTION_HEADER}>{t.shortcuts_browser_title}</span>
        <p className={commands.length ? SECTION_DESC : "mt-0.5 text-xs text-muted-foreground"}>{t.shortcuts_browser_desc}</p>
        {commands.length ? (
          <ul className="flex flex-col gap-2">
            {commands.map((command) => (
              <ShortcutRow editLabel={t.shortcuts_customize} key={command.name} keys={command.shortcut || t.shortcuts_unassigned} {...commandText(command, t)} onEdit={() => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" })} />
            ))}
          </ul>
        ) : null}
      </section>
      {commands.length ? <Separator /> : null}
      <section className="flex flex-col">
        <span className={SECTION_HEADER}>{t.shortcuts_overlay_title}</span>
        <p className={SECTION_DESC}>{t.shortcuts_overlay_desc}</p>
        <ul className="flex flex-col gap-2">
          {OVERLAY_SHORTCUTS.map((item) => (
            <ShortcutRow
              description={t[item.description]}
              key={item.keys}
              keys={item.keys === "copy" ? globalThis.__pinarKeyboardEvents.copyShortcutLabel(platform === "mac") : item.keys}
              label={t[item.label]}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

const DEFAULT_LANGUAGE: SupportedLanguage = "en";
const SETTINGS_KEYS: (keyof PinarSettings)[] = [
  "cloudUrl",
  "copyOnFinishBatch",
  "copyViewerContent",
  "enableHistory",
  "handoffMode",
  "includeScreenshot",
  "includeViewer",
  "language",
  "loopMetricsOptIn",
  "sensitiveQueryKeys",
  "storageMode",
  "theme",
  "voicePostProcessing",
];

const DEFAULT_SETTINGS: PinarSettings = {
  cloudUrl: "https://pinar.dev",
  copyOnFinishBatch: "prompt",
  copyViewerContent: false,
  enableHistory: true,
  handoffMode: "compact",
  includeScreenshot: true,
  includeViewer: true,
  language: DEFAULT_LANGUAGE,
  loopMetricsOptIn: false,
  sensitiveQueryKeys: "",
  storageMode: "local",
  theme: "system",
  voicePostProcessing: false,
};

interface ExtensionResponse extends ExtensionResponseBase {
  autoCaptureDestination?: boolean;
  available?: boolean;
  code?: string;
  copyOnFinishBatch?: CopyOnFinishBatch;
  copyViewerContent?: boolean;
  destination?: CaptureDestination;
  error?: string;
  handoffMode?: HandoffMode;
  includeScreenshot?: boolean;
  includeViewer?: boolean;
  language?: SupportedLanguage | null;
  ok?: boolean;
  sensitiveQueryKeys?: string;
  voicePostProcessing?: boolean;
  mode?: string;
  session?: AuthSession;
  trial?: unknown;
  tree?: ProjectTree;
  url?: string;
}

function extensionVersion() {
  return typeof chrome !== "undefined" && chrome.runtime?.getManifest
    ? chrome.runtime.getManifest().version
    : extensionPackage.version;
}

function isExtensionContext() {
  return typeof chrome !== "undefined" && Boolean(chrome.runtime?.id) && Boolean(chrome.runtime?.sendMessage);
}

function hostedAccountUrl(cloudUrl: string, path: "/sign-in" | "/pricing") {
  return new URL(`${(cloudUrl || "https://pinar.dev").replace(/\/+$/, "")}${path}`);
}

function hostedSignInUrl(cloudUrl: string, language: SupportedLanguage) {
  const url = hostedAccountUrl(cloudUrl, "/sign-in");
  url.searchParams.set("returnTo", "/app");
  if (language) url.searchParams.set("lang", language);
  return url.toString();
}

function hostedPricingUrl(cloudUrl: string, language: SupportedLanguage) {
  const url = hostedAccountUrl(cloudUrl, "/pricing");
  if (language) url.searchParams.set("lang", language);
  return url.toString();
}

async function extensionMessage(
  message: Record<string, unknown>,
  unavailableMessage: string,
): Promise<ExtensionResponse> {
  if (!isExtensionContext()) return { error: unavailableMessage, ok: false };
  const response: ExtensionResponse | undefined = await chrome.runtime.sendMessage(message).catch(() => undefined);
  return withExtensionResponseFallback(response, unavailableMessage);
}

function areSettingsEqual(left: PinarSettings, right: PinarSettings) {
  return SETTINGS_KEYS.every((key) => left[key] === right[key]);
}

function applyDeliveryResponse(current: PinarSettings, patch: unknown): PinarSettings {
  const language = (SUPPORTED_LANGUAGES as readonly string[]).includes(current.language)
    ? current.language as SupportedLanguage
    : null;
  const merged = mergeDeliveryPreferences({
    autoCaptureDestination: false,
    captureDestination: null,
    componentTarget: null,
    copyOnFinishBatch: current.copyOnFinishBatch,
    copyViewerContent: Boolean(current.copyViewerContent),
    handoffMode: current.handoffMode === "full" ? "full" : "compact",
    includeScreenshot: current.includeScreenshot !== false,
    includeViewer: current.includeViewer !== false,
    language,
    sensitiveQueryKeys: typeof current.sensitiveQueryKeys === "string" ? current.sensitiveQueryKeys : "",
    voicePostProcessing: current.voicePostProcessing === true,
  }, patch);
  return {
    ...current,
    copyOnFinishBatch: merged.copyOnFinishBatch,
    copyViewerContent: merged.copyViewerContent,
    handoffMode: merged.handoffMode,
    includeScreenshot: merged.includeScreenshot,
    includeViewer: merged.includeViewer,
    language: merged.language ?? current.language,
    sensitiveQueryKeys: merged.sensitiveQueryKeys,
    voicePostProcessing: merged.voicePostProcessing,
  };
}

function applyTheme(mode: ThemeMode) {
  const dark = mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.classList.toggle("light", !dark);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

// With automatic filing on, the server picks the collection of each new
// capture: the field is disabled and reads "Automatic". The background still
// sends the cached collection with each capture, and the server ignores it.
export function CaptureDestinationField({ automatic, empty, loading, options, t, value, onSelect }: {
  automatic: boolean;
  empty: boolean;
  loading: boolean;
  options: CascaderOption[];
  t: TranslationDictionary;
  value: string[] | null;
  onSelect: (collectionId: string) => void;
}) {
  return (
    <SettingRow controlClassName="min-w-0 max-w-60" size="xs" description={t.capture_destination_desc} title={t.capture_destination_label}>
      <Cascader
        aria-label={t.capture_destination_label}
        className="w-full"
        disabled={automatic || loading || empty}
        emptyText={t.no_collections_found}
        options={options}
        placeholder={automatic ? t.capture_destination_automatic : loading ? "…" : t.collection_label}
        searchPlaceholder={t.destination_search_placeholder}
        value={automatic ? null : value}
        onValueChange={(path) => { const collectionId = path.at(-1); if (collectionId) onSelect(collectionId); }}
      />
    </SettingRow>
  );
}

export function OptionsApp() {
  const [settings, setSettings] = useState<PinarSettings>(DEFAULT_SETTINGS);
  const [savedSettings, setSavedSettings] = useState<PinarSettings>(DEFAULT_SETTINGS);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [storageModeSaving, setStorageModeSaving] = useState(false);
  const [lang, setLang] = useState<SupportedLanguage>(DEFAULT_LANGUAGE);
  const [installPlatform, setInstallPlatform] = useState<"mac" | "win" | "other">("mac");
  const [copiedInstall, setCopiedInstall] = useState(false);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [cloudTrial, setCloudTrial] = useState<ReturnType<typeof normalizeCloudTrial>>(null);
  const trialLoad = useRef<TrialLoadClock>({ id: 0 });
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState("");
  const [email, setEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [emailCodeRequested, setEmailCodeRequested] = useState(false);
  const [emailCodeRequestLoading, setEmailCodeRequestLoading] = useState(false);
  const [emailCodeVerificationLoading, setEmailCodeVerificationLoading] = useState(false);
  const [logoutLoading, setLogoutLoading] = useState(false);
  const [captureDestination, setCaptureDestination] = useState<CaptureDestination | null>(null);
  const [autoCaptureDestination, setAutoCaptureDestination] = useState(false);
  const [destinationTree, setDestinationTree] = useState<ProjectTree | null>(null);
  const [destinationLoading, setDestinationLoading] = useState(true);
  const [destinationError, setDestinationError] = useState("");
  const destinationLoad = useRef(0);
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  const voiceLoad = useRef(0);

  const t = translations[lang] || translations.en;
  const manifest = isExtensionContext() ? chrome.runtime.getManifest() : {};
  const environment = cloudEnvironment(manifest, settings.cloudUrl);
  const hasUnsavedChanges = !areSettingsEqual(settings, savedSettings);
  const installCommand = "curl -fsSL https://pinar.dev/install.sh | sh";
  const desktopInstallUrl =
    installPlatform === "win" ? windowsDesktopSetupUrl() : macosDesktopDmgUrl();
  const localStorageDescription = installPlatform === "win" ? t.local_desc_windows : t.local_desc;
  const destinationOptions = destinationTree
    ? captureDestinationOptions({
        collectionIcon: (collection) => (collection.isProtected ? <IconInbox /> : <IconFolder />),
        collectionLabel: (collection) => collectionDisplayName(collection, t.protected_inbox_label),
        projectIcon: (project) => <ProjectIconGlyph icon={project.icon} />,
        tree: destinationTree,
      })
    : [];
  const destinationValue = destinationTree ? captureDestinationPath(destinationTree, captureDestination) : null;

  // The background owns the sync: destination:get refreshes the server
  // preferences first, so a choice made in the Pinar app wins over this
  // browser's cache; destination:set saves locally and on the server.
  async function loadCaptureDestination() {
    const loadId = ++destinationLoad.current;
    setDestinationLoading(true);
    setDestinationError("");
    try {
      const response = await extensionMessage({ type: "destination:get" }, t.destination_unavailable);
      if (loadId !== destinationLoad.current) return;
      if (!response.ok || !response.destination || !response.tree) {
        throw new Error(cloudFailureMessage(response, t.destination_unavailable, t));
      }
      setCaptureDestination(response.destination);
      setDestinationTree(response.tree);
    } catch (cause) {
      if (loadId !== destinationLoad.current) return;
      setCaptureDestination(null);
      setDestinationTree(null);
      setDestinationError(cloudFailureMessage({ error: cause instanceof Error ? cause.message : String(cause) }, t.destination_unavailable, t));
    } finally {
      if (loadId === destinationLoad.current) setDestinationLoading(false);
    }
  }

  async function saveCaptureDestination(collectionId: string) {
    const loadId = ++destinationLoad.current;
    setDestinationLoading(true);
    setDestinationError("");
    try {
      const response = await extensionMessage({ collectionId, type: "destination:set" }, t.destination_unavailable);
      if (loadId !== destinationLoad.current) return;
      if (!response.ok || !response.destination || !response.tree) {
        throw new Error(response.error || t.destination_unavailable);
      }
      setCaptureDestination(response.destination);
      setDestinationTree(response.tree);
      toast.success(t.status_saved);
    } catch {
      if (loadId !== destinationLoad.current) return;
      toast.error(t.destination_unavailable);
      await loadCaptureDestination();
    } finally {
      if (loadId === destinationLoad.current) setDestinationLoading(false);
    }
  }

  async function syncDeliveryPreferences(current: PinarSettings): Promise<PinarSettings> {
    const response = await extensionMessage({ type: "preferences:get" }, "");
    if (!response.ok || typeof response.includeScreenshot !== "boolean") return current;
    setAutoCaptureDestination(response.autoCaptureDestination === true);
    const next = applyDeliveryResponse(current, response);
    if (areSettingsEqual(next, current)) return current;
    if (typeof chrome !== "undefined" && chrome.storage?.sync) {
      await chrome.storage.sync.set({
        copyOnFinishBatch: next.copyOnFinishBatch,
        copyViewerContent: next.copyViewerContent,
        handoffMode: next.handoffMode,
        includeScreenshot: next.includeScreenshot,
        includeViewer: next.includeViewer,
        language: next.language,
        sensitiveQueryKeys: next.sensitiveQueryKeys,
        voicePostProcessing: next.voicePostProcessing,
      });
    }
    return next;
  }

  function startTrialLoad() {
    const requestId = beginTrialLoad(trialLoad.current);
    setCloudTrial(null);
    return requestId;
  }

  function commitTrial(decision: ReturnType<typeof decideTrialLoad>) {
    if (decision.type === "ignore") return;
    setCloudTrial(decision.type === "apply" ? decision.trial : null);
  }

  async function loadCloudTrial(
    storageMode: PinarSettings["storageMode"],
    session: AuthSession | null,
    requestId: number,
  ) {
    if (storageMode !== "cloud" || session?.kind !== "account") {
      commitTrial(decideTrialLoad({
        activeId: trialLoad.current.id,
        requestId,
        sessionKind: session?.kind ?? null,
        storageMode,
      }));
      return;
    }
    try {
      const response = await extensionMessage({ type: "storage:status" }, "");
      commitTrial(decideTrialLoad({
        activeId: trialLoad.current.id,
        requestId,
        responseMode: response.mode,
        responseOk: response.ok === true,
        sessionKind: session.kind,
        storageMode,
        trial: response.trial,
      }));
    } catch {
      commitTrial(decideTrialLoad({
        activeId: trialLoad.current.id,
        failed: true,
        requestId,
        sessionKind: session.kind,
        storageMode,
      }));
    }
  }

  // The background owns the voice entitlement rule (cloud Pro or local AI
  // configured); Options renders only what the voice:availability RPC answers.
  async function loadVoiceAvailability() {
    const loadId = ++voiceLoad.current;
    const response = await extensionMessage({ type: "voice:availability" }, "");
    if (loadId === voiceLoad.current) {
      setVoiceAvailable(response.ok === true && response.available === true);
    }
  }

  async function loadAuthSession(storageMode: PinarSettings["storageMode"] = settings.storageMode) {
    const requestId = startTrialLoad();
    setAuthReady(false);
    setAuthError("");
    try {
      const response = await extensionMessage({ type: "auth:get" }, t.account_unavailable);
      const auth = decideAuthLoad({
        activeId: trialLoad.current.id,
        ok: response.ok === true,
        requestId,
        session: response.ok ? response.session ?? null : null,
      });
      if (auth.type === "ignore") return;
      if (!response.ok) throw new Error(response.error || t.account_unavailable);
      const session = auth.session;
      setAuthSession(session);
      void loadVoiceAvailability();
      await loadCloudTrial(storageMode, session, requestId);
    } catch {
      if (requestId !== trialLoad.current.id) return;
      setAuthSession(null);
      setCloudTrial(null);
      setVoiceAvailable(false);
    } finally {
      if (requestId === trialLoad.current.id) setAuthReady(true);
    }
  }

  async function selectStorageMode(storageMode: PinarSettings["storageMode"]) {
    if (storageModeSaving || settingsSaving || storageMode === settings.storageMode) return;
    const previousMode = settings.storageMode;
    setStorageModeSaving(true);
    setAuthReady(false);
    setAuthError("");
    setSettings((current) => ({ ...current, storageMode }));
    try {
      await chrome.storage.sync.set({ storageMode });
      setSavedSettings((current) => ({ ...current, storageMode }));
      await Promise.all([loadCaptureDestination(), loadAuthSession(storageMode)]);
    } catch (cause) {
      setSettings((current) => ({ ...current, storageMode: previousMode }));
      setAuthError(cause instanceof Error ? cause.message : String(cause));
      setAuthReady(true);
      void loadVoiceAvailability();
    } finally {
      setStorageModeSaving(false);
    }
  }

  useEffect(() => {
    async function initialize() {
      setInstallPlatform(typeof chrome !== "undefined" && chrome.runtime?.getPlatformInfo
        ? ((os) => (os === "win" ? "win" : os === "mac" ? "mac" : "other"))((await chrome.runtime.getPlatformInfo()).os)
        : /win/i.test(navigator.userAgent) ? "win" : /mac/i.test(navigator.userAgent) ? "mac" : "other");
      let loaded: PinarSettings = DEFAULT_SETTINGS;
      if (typeof chrome !== "undefined" && chrome.storage?.sync) {
        const items = await chrome.storage.sync.get(DEFAULT_SETTINGS);
        const cloudUrl = resolveCloudUrl(chrome.runtime.getManifest(), items.cloudUrl);
        loaded = {
          cloudUrl,
          copyOnFinishBatch: items.copyOnFinishBatch === "off" || items.copyOnFinishBatch === "link" ? items.copyOnFinishBatch : "prompt",
          copyViewerContent: Boolean(items.copyViewerContent),
          enableHistory: Boolean(items.enableHistory),
          handoffMode: items.handoffMode === "full" ? "full" : "compact",
          includeScreenshot: items.includeScreenshot !== false,
          includeViewer: Boolean(items.includeViewer),
          language: getBestLanguage(items.language || DEFAULT_LANGUAGE, []),
          loopMetricsOptIn: items.loopMetricsOptIn === true,
          sensitiveQueryKeys: typeof items.sensitiveQueryKeys === "string" ? items.sensitiveQueryKeys : "",
          storageMode: items.storageMode === "cloud" ? "cloud" : "local",
          theme: items.theme === "dark" || items.theme === "light" ? items.theme : "system",
          voicePostProcessing: items.voicePostProcessing === true,
        };
        if (cloudUrl !== items.cloudUrl) await chrome.storage.sync.set({ cloudUrl });
      }
      loaded = await syncDeliveryPreferences(loaded);
      applyTheme(loaded.theme || "system");
      setLang(loaded.language as SupportedLanguage);
      setSettings(loaded);
      setSavedSettings(loaded);
      await Promise.all([loadCaptureDestination(), loadAuthSession(loaded.storageMode)]);
    }
    void initialize();
  }, []);

  async function saveSettings() {
    if (!hasUnsavedChanges || settingsSaving || storageModeSaving) return;
    setSettingsSaving(true);
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.sync) await chrome.storage.sync.set(settings);
      const prefs = await extensionMessage({
        copyOnFinishBatch: settings.copyOnFinishBatch,
        copyViewerContent: settings.copyViewerContent,
        handoffMode: settings.handoffMode,
        includeScreenshot: settings.includeScreenshot,
        includeViewer: settings.includeViewer,
        language: settings.language,
        sensitiveQueryKeys: settings.sensitiveQueryKeys,
        voicePostProcessing: settings.voicePostProcessing === true,
        type: "preferences:set",
      }, "");
      const saved = prefs.ok && typeof prefs.includeScreenshot === "boolean"
        ? applyDeliveryResponse(settings, prefs)
        : settings;
      if (!areSettingsEqual(saved, settings) && typeof chrome !== "undefined" && chrome.storage?.sync) {
        await chrome.storage.sync.set({
          copyOnFinishBatch: saved.copyOnFinishBatch,
          copyViewerContent: saved.copyViewerContent,
          handoffMode: saved.handoffMode,
          includeScreenshot: saved.includeScreenshot,
          includeViewer: saved.includeViewer,
          language: saved.language,
          sensitiveQueryKeys: saved.sensitiveQueryKeys,
          voicePostProcessing: saved.voicePostProcessing,
        });
      }
      setSettings(saved);
      setSavedSettings(saved);
      toast.success(t.status_saved);
      await loadAuthSession(saved.storageMode);
    } finally {
      setSettingsSaving(false);
    }
  }

  async function openApp() {
    setAuthError("");
    const response = await extensionMessage({ type: "app:open" }, t.account_unavailable);
    if (!response.ok) setAuthError(cloudFailureMessage(response, t.account_unavailable, t));
  }

  async function requestEmailCode(event: FormEvent) {
    event.preventDefault();
    setEmailCodeRequestLoading(true);
    setAuthError("");
    try {
      const response = await extensionMessage(
        { email, type: "auth:email-code:request" },
        t.account_unavailable,
      );
      if (!response.ok) {
        if (response.code === "email_delivery_failed") throw new Error(t.account_email_delivery_failed);
        if (response.code === "email_not_configured") throw new Error(t.account_email_unavailable);
        throw new Error(cloudFailureMessage(response, t.account_unavailable, t));
      }
      setEmailCodeRequested(true);
    } catch (cause) {
      setAuthError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setEmailCodeRequestLoading(false);
    }
  }

  async function verifyEmailCode(event: FormEvent) {
    event.preventDefault();
    setEmailCodeVerificationLoading(true);
    setAuthError("");
    let requestId: number | null = null;
    try {
      const response = await extensionMessage(
        { code: emailCode, email, type: "auth:email-code:verify" },
        t.account_code_invalid,
      );
      if (!response.ok || !response.session) {
        if (response.code === "account_registration_required") throw new Error(t.account_registration_required);
        if (response.code === "legal_acceptance_required") throw new Error(t.account_legal_update_required);
        throw new Error(cloudFailureMessage(response, t.account_code_invalid, t));
      }
      requestId = startTrialLoad();
      setAuthReady(false);
      setAuthSession(response.session);
      void loadVoiceAvailability();
      setEmailCode("");
      setEmailCodeRequested(false);
      await Promise.all([loadCaptureDestination(), loadCloudTrial(settings.storageMode, response.session, requestId)]);
    } catch (cause) {
      setAuthError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (requestId === trialLoad.current.id) setAuthReady(true);
      setEmailCodeVerificationLoading(false);
    }
  }

  async function logout() {
    const requestId = startTrialLoad();
    setLogoutLoading(true);
    setAuthReady(false);
    setAuthError("");
    try {
      const response = await extensionMessage({ type: "auth:logout" }, t.account_unavailable);
      if (requestId !== trialLoad.current.id) return;
      if (!response.ok) throw new Error(cloudFailureMessage(response, t.account_unavailable, t));
      setAuthSession(null);
      setCloudTrial(null);
      void loadVoiceAvailability();
      await loadCaptureDestination();
    } catch (cause) {
      if (requestId !== trialLoad.current.id) return;
      setAuthError(cause instanceof Error ? cause.message : String(cause));
      await loadCloudTrial(settings.storageMode, authSession, requestId);
    } finally {
      if (requestId === trialLoad.current.id) setAuthReady(true);
      setLogoutLoading(false);
    }
  }

  const signedInCloud = authReady && authSession?.kind === "account" && settings.storageMode === "cloud";
  const trialForAccount = signedInCloud ? cloudTrial : null;
  const accountLabel = signedInCloud
    ? `${authSession.email} (${accountTypeLabel(authSession.plan, trialForAccount, t, lang)})`
    : "";

  return (
    <div className="h-screen w-full overflow-hidden bg-muted/50 font-sans text-foreground dark:bg-background">
      <ScrollArea className="h-full w-full">
        <div className="flex min-h-full items-center justify-center p-4">
          <div className="relative flex w-full max-w-[640px] flex-col gap-5 rounded-2xl border border-border bg-card p-6">
            <header className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <PinarMark />
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-bold tracking-tight">
                    {t.header_title}
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                      v{extensionVersion()}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{t.header_desc}</div>
                </div>
              </div>
              <Button aria-label="GitHub" render={<a href="https://github.com/zommehq/pinar" rel="noopener noreferrer" target="_blank" />} size="icon" title="GitHub" variant="outline">
                <IconGithub className="size-4" />
              </Button>
            </header>

            <Tabs className="gap-4" defaultValue="preferences">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="preferences">{t.tab_preferences}</TabsTrigger>
                <TabsTrigger value="capture">{t.tab_capture}</TabsTrigger>
                <TabsTrigger value="shortcuts">{t.tab_shortcuts}</TabsTrigger>
              </TabsList>

              <TabsContent className="flex flex-col gap-5" value="preferences">
                <section className="flex flex-col">
                  <span className={SECTION_HEADER}>{t.storage_title}</span>
                  <p className={SECTION_DESC}>{t.storage_title_desc}</p>
                  <div className="flex flex-col gap-2">
                    <div className="overflow-hidden rounded-lg border">
                      <label className="flex cursor-pointer items-start gap-2 px-3 py-2 hover:bg-muted/50">
                        <input checked={settings.storageMode === "local"} className="mt-0.5 accent-primary" disabled={settingsSaving || storageModeSaving} name="storageMode" type="radio" onChange={() => void selectStorageMode("local")} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold">{t.local_title}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{localStorageDescription}</span>
                          {installPlatform === "other" ? (
                            <span className="mt-2 flex items-center gap-1.5 rounded-lg border bg-muted/60 p-1.5 font-mono text-[11px]">
                              <ScrollArea className="min-w-0 flex-1"><code className="block whitespace-nowrap px-1 text-muted-foreground">{installCommand}</code><ScrollBar orientation="horizontal" /></ScrollArea>
                              <button className="shrink-0 rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground" title={t.btn_copy} type="button" onClick={async (event) => { event.preventDefault(); await navigator.clipboard.writeText(installCommand); setCopiedInstall(true); window.setTimeout(() => setCopiedInstall(false), 2_000); }}>
                                {copiedInstall ? <IconCheck className="size-3.5 text-emerald-500" /> : <IconCopy className="size-3.5" />}
                              </button>
                            </span>
                          ) : null}
                        </span>
                        {installPlatform === "other" ? null : <Button className="h-7 shrink-0 self-center text-xs" render={<a href={desktopInstallUrl} rel="noopener noreferrer" target="_blank" />} size="sm" variant="outline" onClick={(event) => event.stopPropagation()}>{t.btn_download_macos}<IconExternalLink data-icon="inline-end" /></Button>}
                      </label>
                    </div>
                    <div className="overflow-hidden rounded-lg border">
                      <div className="flex items-center gap-2 px-3 py-2">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                          <input checked={settings.storageMode === "cloud"} className="mt-0.5 accent-primary" disabled={settingsSaving || storageModeSaving} name="storageMode" type="radio" onChange={() => void selectStorageMode("cloud")} />
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold">{environment === "local-cloud" ? t.local_cloud_title : t.remote_title}</span>
                            <span className={`mt-0.5 block text-xs text-muted-foreground${signedInCloud ? " truncate" : ""}`}>
                              {signedInCloud
                                ? accountLabel
                                : environment === "local-cloud" ? t.local_cloud_desc : t.remote_desc}
                            </span>
                            {trialForAccount?.state === "expired" ? (
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                {t.account_trial_expired}{" "}
                                <a className="font-semibold text-foreground underline" href={hostedPricingUrl(settings.cloudUrl, lang)} rel="noopener noreferrer" target="_blank" onClick={(event) => event.stopPropagation()}>{t.account_trial_subscribe}</a>
                              </span>
                            ) : null}
                          </span>
                        </label>
                        {authReady && authSession?.kind === "account" && settings.storageMode === "cloud" ? (
                          <Button className="h-7 shrink-0 text-xs" disabled={logoutLoading} size="sm" type="button" variant="outline" onClick={() => void logout()}><IconLogOut data-icon="inline-start" />{t.btn_sign_out}</Button>
                        ) : authReady ? (
                          <Button className="h-7 shrink-0 text-xs" render={<a href={hostedSignInUrl(settings.cloudUrl, lang)} rel="noopener noreferrer" target="_blank" />} size="sm" variant="outline">{t.account_create_on_web}<IconExternalLink data-icon="inline-end" /></Button>
                        ) : null}
                      </div>
                      {settings.storageMode === "cloud" ? (
                        <div className="flex flex-col gap-4 border-t p-3">
                          {authReady && authSession?.kind === "account" ? (
                            <SettingRow size="xs" description={t.history_desc} title={t.history_label}>
                              <Switch aria-label={t.history_label} checked={settings.enableHistory} onCheckedChange={(value) => setSettings((current) => ({ ...current, enableHistory: value }))} />
                            </SettingRow>
                          ) : null}
                          {!authReady ? <p aria-live="polite" className="flex items-center gap-2 text-xs text-muted-foreground" role="status"><IconLoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />{t.account_session_loading}</p> : authSession?.kind === "account" ? null : (
                        <section className="flex flex-col gap-0.5">
                          {!emailCodeRequested ? (
                            <>
                              <label className="text-xs font-semibold" htmlFor="account-email">{t.account_email_title}</label>
                              <form className="flex flex-wrap gap-2" onSubmit={requestEmailCode}>
                                <Input autoComplete="email" className="h-8 min-w-[11rem] flex-1 text-xs" id="account-email" placeholder="you@example.com" required type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
                                <Button aria-busy={emailCodeRequestLoading || undefined} className="h-8 shrink-0 text-xs" disabled={emailCodeRequestLoading} size="sm" type="submit" variant="outline">{emailCodeRequestLoading ? <IconLoaderCircle className="animate-spin" data-icon="inline-start" /> : <IconMail data-icon="inline-start" />}{t.btn_send_code}</Button>
                              </form>
                            </>
                          ) : (
                            <>
                              <p className="text-xs text-muted-foreground">{t.account_email_sent}</p>
                              <form className="space-y-2" onSubmit={verifyEmailCode}>
                                <label className="block text-xs font-semibold" htmlFor="account-email-code">{t.account_email_code_label}</label>
                                <div className="flex gap-2">
                                  <Input autoComplete="one-time-code" className="h-8 text-xs" id="account-email-code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" placeholder="000000" required value={emailCode} onChange={(event) => setEmailCode(event.target.value.replace(/\D/g, ""))} />
                                  <Button className="h-8 shrink-0 text-xs" disabled={emailCodeVerificationLoading} size="sm" type="button" variant="outline" onClick={() => { setEmailCode(""); setEmailCodeRequested(false); }}>{t.btn_cancel}</Button>
                                  <Button aria-busy={emailCodeVerificationLoading || undefined} className="h-8 shrink-0 text-xs" disabled={emailCodeVerificationLoading || emailCode.length !== 6} size="sm" type="submit">{emailCodeVerificationLoading ? <IconLoaderCircle className="animate-spin" data-icon="inline-start" /> : <IconCheck data-icon="inline-start" />}{t.btn_verify_code}</Button>
                                </div>
                              </form>
                            </>
                          )}
                        </section>
                          )}
                          {authReady && authError && <p className="text-xs font-medium text-destructive" role="alert">{authError}</p>}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </section>
                <Separator />
                <section className="flex flex-col">
                  <span className={SECTION_HEADER}>{t.section_interface}</span>
                  <p className={SECTION_DESC}>{t.section_interface_desc}</p>
                  <div className="flex flex-col gap-3">
                  <SettingRow size="xs" description={t.language_desc} title={t.language_label}>
                    <Select items={LANGUAGE_OPTIONS.map((option) => ({ label: option.label, value: option.code }))} value={lang} onValueChange={(value) => { const next = value as SupportedLanguage; setLang(next); setSettings((current) => ({ ...current, language: next })); }}><SelectTrigger aria-label={t.language_label}><SelectValue /></SelectTrigger><SelectContent align="end" alignItemWithTrigger={false} className="w-max min-w-min"><SelectGroup>{LANGUAGE_OPTIONS.map((option) => <SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>)}</SelectGroup></SelectContent></Select>
                  </SettingRow>
                  <SettingRow size="xs" description={t.theme_desc} title={t.theme_label}>
                    <Tabs value={settings.theme || "system"} onValueChange={(value) => { const theme = value as ThemeMode; applyTheme(theme); setSettings((current) => ({ ...current, theme })); }}><TabsList aria-label={t.theme_label} variant="segmented"><TabsTrigger aria-label={t.theme_system} title={t.theme_system} value="system"><IconLaptop /></TabsTrigger><TabsTrigger aria-label={t.theme_light} title={t.theme_light} value="light"><IconSun className="text-amber-500" /></TabsTrigger><TabsTrigger aria-label={t.theme_dark} title={t.theme_dark} value="dark"><IconMoon className="text-blue-500" /></TabsTrigger></TabsList></Tabs>
                  </SettingRow>
                  </div>
                </section>
              </TabsContent>

              <TabsContent className="flex flex-col gap-5" value="capture">
                <section className="flex flex-col">
                  <span className={SECTION_HEADER}>{t.section_capture}</span>
                  <p className={SECTION_DESC}>{t.section_capture_desc}</p>
                  <div className="flex flex-col gap-3">
                    <CaptureDestinationField
                      automatic={autoCaptureDestination}
                      empty={!destinationTree?.projects.length}
                      loading={destinationLoading}
                      options={destinationOptions}
                      t={t}
                      value={destinationValue}
                      onSelect={(collectionId) => { if (collectionId !== captureDestination?.collectionId) void saveCaptureDestination(collectionId); }}
                    />
                  </div>
                  {destinationError ? <p className="mt-2 text-xs font-medium text-destructive" role="alert">{destinationError}</p> : null}
                </section>
                <Separator />
                <section className="flex flex-col">
                  <span className={SECTION_HEADER}>{t.section_handoff}</span>
                  <p className={SECTION_DESC}>{t.section_handoff_desc}</p>
                  <div className="flex flex-col gap-3">
                  {authReady && voiceAvailable ? (
                    <SettingRow description={t.voice_post_processing_desc} size="xs" title={t.voice_post_processing_label}>
                      <Switch
                        aria-label={t.voice_post_processing_label}
                        checked={settings.voicePostProcessing}
                        onCheckedChange={(value) => setSettings((current) => ({ ...current, voicePostProcessing: value }))}
                      />
                    </SettingRow>
                  ) : null}
                  <SettingRow size="xs" description={t.handoff_mode_desc} title={`${t.handoff_mode_label}: ${settings.handoffMode === "full" ? t.handoff_mode_full : t.handoff_mode_compact}`}>
                    <Switch aria-label={t.handoff_mode_label} checked={settings.handoffMode === "full"} onCheckedChange={(checked) => setSettings((current) => ({ ...current, handoffMode: checked ? "full" : "compact" }))} />
                  </SettingRow>
                  <SettingRow size="xs" description={t.viewer_desc} title={t.viewer_label}>
                    <Switch aria-label={t.viewer_label} checked={settings.includeViewer} onCheckedChange={(value) => setSettings((current) => ({ ...current, includeViewer: value }))} />
                  </SettingRow>
                  <SettingRow size="xs" description={t.viewer_content_desc} title={t.viewer_content_label}>
                    <Switch aria-label={t.viewer_content_label} checked={settings.copyViewerContent} disabled={!settings.includeViewer} onCheckedChange={(value) => setSettings((current) => ({ ...current, copyViewerContent: value }))} />
                  </SettingRow>
                  <SettingRow size="xs" description={t.screenshot_desc} title={t.screenshot_label}>
                    <Switch aria-label={t.screenshot_label} checked={settings.includeScreenshot} onCheckedChange={(value) => setSettings((current) => ({ ...current, includeScreenshot: value }))} />
                  </SettingRow>
                  <SettingRow size="xs" description={t.copy_on_finish_batch_desc} title={t.copy_on_finish_batch_label}>
                    <Select items={[{ label: t.copy_on_finish_batch_prompt, value: "prompt" }, { label: t.copy_on_finish_batch_link, value: "link" }, { label: t.copy_on_finish_batch_off, value: "off" }]} value={settings.copyOnFinishBatch || "prompt"} onValueChange={(value) => setSettings((current) => ({ ...current, copyOnFinishBatch: (value === "off" || value === "link" ? value : "prompt") as CopyOnFinishBatch }))}><SelectTrigger aria-label={t.copy_on_finish_batch_label}><SelectValue /></SelectTrigger><SelectContent align="end" alignItemWithTrigger={false} className="w-max min-w-min"><SelectGroup><SelectItem value="prompt">{t.copy_on_finish_batch_prompt}</SelectItem><SelectItem value="link">{t.copy_on_finish_batch_link}</SelectItem><SelectItem value="off">{t.copy_on_finish_batch_off}</SelectItem></SelectGroup></SelectContent></Select>
                  </SettingRow>
                  </div>
                </section>
                <Separator />
                <section className="flex flex-col">
                  <span className={SECTION_HEADER}>{t.section_privacy}</span>
                  <p className={SECTION_DESC}>{t.section_privacy_desc}</p>
                  <div className="flex flex-col gap-3">
                  <SettingRow size="xs" description={t.loop_metrics_desc} title={t.loop_metrics_label}>
                    <Switch aria-label={t.loop_metrics_label} checked={settings.loopMetricsOptIn === true} onCheckedChange={(value) => setSettings((current) => ({ ...current, loopMetricsOptIn: value }))} />
                  </SettingRow>
                  <SettingRow layout="stack" size="xs" description={t.privacy_query_keys_desc} title={t.privacy_query_keys_label}>
                    <Input aria-label={t.privacy_query_keys_label} value={settings.sensitiveQueryKeys || ""} onChange={(event) => setSettings((current) => ({ ...current, sensitiveQueryKeys: event.target.value }))} />
                  </SettingRow>
                  </div>
                </section>

              </TabsContent>

              <TabsContent value="shortcuts">
                <ShortcutsTab platform={installPlatform} t={t} />
              </TabsContent>
            </Tabs>

            <footer className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2"><Button aria-busy={settingsSaving || undefined} className="h-8 text-xs" disabled={settingsSaving || storageModeSaving || !hasUnsavedChanges} size="sm" onClick={() => void saveSettings()}>{settingsSaving ? <IconLoaderCircle className="size-3.5 animate-spin" /> : <IconSave className="size-3.5" />}{t.btn_save}</Button><Button className="h-8 text-xs" disabled={storageModeSaving} size="sm" variant="outline" onClick={() => void openApp()}>{t.btn_open_app}<IconExternalLink data-icon="inline-end" /></Button></div>
              <div className="flex gap-2"><Button className="h-8 text-xs" render={<a href="https://buymeacoffee.com/djalmajr" rel="noopener noreferrer" target="_blank" />} size="sm" variant="coffee"><IconCoffee />{t.btn_coffee}</Button><Button className="h-8 text-xs" render={<a href="https://github.com/sponsors/djalmajr" rel="noopener noreferrer" target="_blank" />} size="sm" variant="sponsor"><IconHeart className="fill-current" />{t.btn_sponsor}</Button></div>
            </footer>
          </div>
        </div>
      </ScrollArea>
      <Toaster theme={settings.theme} />
    </div>
  );
}
