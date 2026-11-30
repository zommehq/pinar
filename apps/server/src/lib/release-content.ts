import type { SupportedLanguage } from "@pinar/shared";
import englishReleaseLocale from "./release-locales/en";

export type ReleaseTag = (typeof releaseDefinitions)[number]["tag"];
export type ReleaseChangeId =
  (typeof releaseDefinitions)[number]["changes"][number];

/**
 * Unreleased work shown above the published history. It has no tag and no
 * date, so it must never be looked up through the tag-based release routes.
 * Empty while there is no prepared release; the v0.9.4 changes shipped.
 */
export const upcomingChanges: readonly string[] = [];
export type UpcomingChangeId = (typeof upcomingChanges)[number];

export interface ReleaseChange {
  description: string;
  id: ReleaseChangeId;
  title: string;
}

export interface ProductRelease {
  changes: ReleaseChange[];
  date: string;
  summary: string;
  tag: ReleaseTag;
  title: string;
}

export interface UpcomingRelease {
  changes: {
    description: string;
    id: UpcomingChangeId;
    title: string;
  }[];
  summary: string;
  title: string;
}

export interface ReleaseUi {
  allReleases: string;
  upcomingRelease?: string;
  backToReleases: string;
  firstRelease: string;
  historyDescription: string;
  latestRelease: string;
  metaDescription: string;
  next: string;
  pageDescription: string;
  pageTitle: string;
  previous: string;
  releaseNavigation: string;
  releaseNotFound: string;
  releaseNotFoundDescription: string;
  viewDetails: string;
  whatChanged: string;
}

export interface ReleaseLocale {
  releases: {
    [Definition in (typeof releaseDefinitions)[number] as Definition["tag"]]: {
      changes: Record<
        Definition["changes"][number],
        { description: string; title: string }
      >;
      summary: string;
      title: string;
    };
  };
  ui: ReleaseUi;
  upcoming?: {
    changes: Record<
      UpcomingChangeId,
      { description: string; title: string }
    >;
    summary: string;
    title: string;
  };
}

export interface ReleaseContent {
  language: SupportedLanguage;
  releases: ProductRelease[];
  ui: ReleaseUi;
  upcoming?: UpcomingRelease;
}

export const releaseDefinitions = [
  {
    tag: "v0.11.2",
    date: "2026-11-30",
    changes: ["release-integration-checks", "test-directory-cleanup"],
  },
  {
    tag: "v0.11.1",
    date: "2026-11-30",
    changes: ["desktop-release-windows"],
  },
  {
    tag: "v0.11.0",
    date: "2026-11-29",
    changes: [
      "public-source-licensing",
      "assistant-code-mode",
      "assistant-sequence-cards",
      "assistant-history-polish",
      "ai-settings-model-list",
      "voice-recording-bar",
      "cloud-shot-privacy",
      "local-collections-api",
    ],
  },
  {
    tag: "v0.10.1",
    date: "2026-11-08",
    changes: ["assistant-history-view", "assistant-history-preservation"],
  },
  {
    tag: "v0.10.0",
    date: "2026-11-08",
    changes: [
      "assistant-batches",
      "assistant-batch-results",
      "assistant-response-order",
      "capture-export-order",
    ],
  },
  {
    tag: "v0.9.8",
    date: "2026-11-07",
    changes: ["macos-install-launcher", "agent-session-start"],
  },
  {
    tag: "v0.9.7",
    date: "2026-11-07",
    changes: [
      "collection-access",
      "assistant-state",
      "pricing-clarity",
      "agent-connections",
      "desktop-updates",
      "legal-links",
    ],
  },
  {
    tag: "v0.9.6",
    date: "2026-10-30",
    changes: [
      "assistant-stop",
      "assistant-preferences",
      "api-key-scope-picker",
      "cloud-mcp-account-tools",
      "sign-in-errors",
      "security-hardening",
      "desktop-downloads",
    ],
  },
  {
    tag: "v0.9.5",
    date: "2026-10-28",
    changes: [
      "sign-in-without-js",
      "api-keys",
      "api-key-scopes",
      "voice-web",
      "assistant-panel",
      "extension-voice",
      "windows-tray",
    ],
  },
  {
    tag: "v0.9.4",
    date: "2026-10-22",
    changes: ["cloud-own-endpoint-removed", "ai-legal-shorter", "mobile-viewer-settings"],
  },
  {
    tag: "v0.9.3",
    date: "2026-10-20",
    changes: ["collection-create-waits", "byok-own-address-ignored"],
  },
  {
    tag: "v0.9.2",
    date: "2026-10-19",
    changes: ["assistant-panel-steps", "sidebar-count-cap"],
  },
  {
    tag: "v0.9.1",
    date: "2026-10-19",
    changes: ["byok-test-before-save", "assistant-slow-models"],
  },
  {
    tag: "v0.9.0",
    date: "2026-10-19",
    changes: [
      "own-ai-endpoint",
      "own-endpoint-legal-update",
      "sidebar-count-on-phones",
    ],
  },
  {
    tag: "v0.8.1",
    date: "2026-10-17",
    changes: ["cloud-voice-restored"],
  },
  {
    tag: "v0.8.0",
    date: "2026-10-17",
    changes: [
      "assistant",
      "automatic-capture-destination",
      "assistant-credits",
      "legal-update",
    ],
  },
  {
    tag: "v0.7.4",
    date: "2026-10-16",
    changes: ["signed-in-header"],
  },
  {
    tag: "v0.7.3",
    date: "2026-10-16",
    changes: ["desktop-updates", "local-voice-checks", "help-center"],
  },
  {
    tag: "v0.7.2",
    date: "2026-10-15",
    changes: ["cloud-hosting"],
  },
  {
    tag: "v0.7.1",
    date: "2026-10-08",
    changes: ["tray-reliability", "tray-memory-guard"],
  },
  {
    tag: "v0.7.0",
    date: "2026-10-07",
    changes: ["local-ai-voice", "local-to-cloud-import", "capture-destination-picker", "sign-in-delivery-errors", "windows-desktop"],
  },
  {
    tag: "v0.6.0",
    date: "2026-10-01",
    changes: ["mcp-crud", "focused-handoff", "viewer-technical-tabs-removed"],
  },
  {
    tag: "v0.5.1",
    date: "2026-09-26",
    changes: ["cloud-agent-access", "agent-mcp-operations", "viewer-sharing-followups"],
  },
  {
    tag: "v0.5.0",
    date: "2026-09-25",
    changes: [
      "cloud-offer-eligibility",
      "collection-reviewers",
      "viewer-prompt-ready",
      "quieter-workspace-refresh",
    ],
  },
  {
    tag: "v0.4.7",
    date: "2026-09-23",
    changes: ["extension-cloud-account-settings"],
  },
  {
    tag: "v0.4.6",
    date: "2026-09-23",
    changes: ["sign-in-and-complimentary-pro"],
  },
  {
    tag: "v0.4.5",
    date: "2026-09-23",
    changes: ["landing-footer-and-account-menu"],
  },
  {
    tag: "v0.4.4",
    date: "2026-09-23",
    changes: ["email-first-cloud", "annual-only-pricing"],
  },
  {
    tag: "v0.4.3",
    date: "2026-09-22",
    changes: ["version-without-runtime-badge"],
  },
  {
    tag: "v0.4.2",
    date: "2026-09-22",
    changes: ["extension-session-isolation"],
  },
  {
    tag: "v0.4.1",
    date: "2026-09-22",
    changes: ["sustainable-ai-credits", "right-sized-storage", "storage-expiry-protection"],
  },
  {
    tag: "v0.4.0",
    date: "2026-09-17",
    changes: [
      "continuous-capture-session",
      "unified-session-review",
      "founder-retired",
      "element-structure",
      "technical-evidence",
      "pin-diagnosis",
      "save-as-component",
      "step-recording",
      "collection-design-system",
      "windows-tray-icon",
    ],
  },
  {
    tag: "v0.3.6",
    date: "2026-09-05",
    changes: ["tray-update-status"],
  },
  {
    tag: "v0.3.5",
    date: "2026-09-05",
    changes: ["account-tab-options", "lifetime-folded-into-founder", "capture-copy-sooner"],
  },
  {
    tag: "v0.3.4",
    date: "2026-09-04",
    changes: ["checkout-policy-acceptance", "sign-in-policy-acceptance"],
  },
  {
    tag: "v0.3.3",
    date: "2026-09-04",
    changes: ["local-account-menu", "free-without-ai"],
  },
  {
    tag: "v0.3.2",
    date: "2026-09-04",
    changes: ["windows-setup-zip", "windows-help-links"],
  },
  {
    tag: "v0.3.1",
    date: "2026-09-04",
    changes: ["windows-desktop-app", "unique-help-covers", "windows-first-run-help"],
  },
  {
    tag: "v0.3.0",
    date: "2026-09-02",
    changes: ["workspace-organization", "global-settings", "capture-feedback", "help-center"],
  },
  {
    tag: "v0.2.0",
    date: "2026-09-02",
    changes: ["capture-batches", "server-preferences", "localized-everywhere", "progress-toolbar", "about-and-versioning"],
  },
  {
    tag: "v0.1.5",
    date: "2026-08-28",
    changes: ["idempotent-login-setup", "preference-preserved"],
  },
  {
    tag: "v0.1.4",
    date: "2026-08-28",
    changes: ["single-app-instance", "coordinated-hooks"],
  },
  {
    tag: "v0.1.3",
    date: "2026-08-28",
    changes: [
      "nested-iframe-locators",
      "single-flight-uploads",
      "account-clarity",
      "duplicate-launch-guard",
    ],
  },
  {
    tag: "v0.1.2",
    date: "2026-08-24",
    changes: [
      "native-menu-bar-app",
      "bundled-local-helper",
      "automatic-updates",
      "unified-macos-installer",
    ],
  },
  {
    tag: "v0.1.1",
    date: "2026-08-23",
    changes: [
      "element-and-area-capture",
      "local-helper-and-agent-hooks",
      "cloud-workspace-and-sharing",
      "plans-ai-and-storage",
      "privacy-and-legal-controls",
    ],
  },
] as const;

export function createReleaseContent(
  language: SupportedLanguage,
  locale: ReleaseLocale,
): ReleaseContent {
  const releases = releaseDefinitions.map((definition) => {
    const copy = locale.releases[definition.tag];
    const changes: Partial<
      Record<ReleaseChangeId, { description: string; title: string }>
    > = copy.changes;
    return {
      date: definition.date,
      tag: definition.tag,
      title: copy.title,
      summary: copy.summary,
      changes: definition.changes.map((id) => {
        const change = changes[id];
        if (!change) {
          throw new Error(`Missing ${definition.tag} release change: ${id}`);
        }
        return { id, ...change };
      }),
    };
  });
  let upcoming: UpcomingRelease | undefined;
  if (locale.upcoming) {
    const changes: Partial<
      Record<UpcomingChangeId, { description: string; title: string }>
    > = locale.upcoming.changes;
    upcoming = {
      title: locale.upcoming.title,
      summary: locale.upcoming.summary,
      changes: upcomingChanges.map((id) => {
        const change = changes[id];
        if (!change) {
          throw new Error(`Missing upcoming release change: ${id}`);
        }
        return { id, ...change };
      }),
    };
  }
  return {
    language,
    releases,
    ui: locale.ui,
    ...(upcoming ? { upcoming } : {}),
  };
}

export const defaultReleaseContent = createReleaseContent(
  "en",
  englishReleaseLocale,
);

export function findProductRelease(content: ReleaseContent, version: string) {
  const tag = version.startsWith("v") ? version : `v${version}`;
  return content.releases.find((release) => release.tag === tag) ?? null;
}

type ReleaseLocaleModule = { default: ReleaseLocale };

const releaseLocaleLoaders = {
  en: () => Promise.resolve({ default: englishReleaseLocale }),
  pt: () => import("./release-locales/pt"),
  es: () => import("./release-locales/es"),
  fr: () => import("./release-locales/fr"),
  de: () => import("./release-locales/de"),
  zh: () => import("./release-locales/zh"),
  ja: () => import("./release-locales/ja"),
} satisfies Record<SupportedLanguage, () => Promise<ReleaseLocaleModule>>;

const releaseContentPromises = new Map<
  SupportedLanguage,
  Promise<ReleaseContent>
>();

export function loadReleaseContent(language: SupportedLanguage) {
  const cached = releaseContentPromises.get(language);
  if (cached) return cached;
  const promise = releaseLocaleLoaders[language]().then((module) =>
    createReleaseContent(language, module.default),
  );
  releaseContentPromises.set(language, promise);
  return promise;
}
