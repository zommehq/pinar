import { type ComponentProps, createElement, type ReactNode } from "react";
import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_DELIVERY_PREFERENCES, type DeliveryPreferences, type ProjectTreeProject } from "@pinar/shared";
import { onAiSettingsChanged } from "@/lib/ai-settings-signal";
import { ServerI18nProvider } from "@/lib/i18n";
import deUi from "@/lib/ui-locales/de";
import enUi from "@/lib/ui-locales/en";
import esUi from "@/lib/ui-locales/es";
import frUi from "@/lib/ui-locales/fr";
import jaUi from "@/lib/ui-locales/ja";
import ptUi from "@/lib/ui-locales/pt";
import zhUi from "@/lib/ui-locales/zh";

// Headless rendering of the real components (same approach as
// lib/auth-session-ssr.test.tsx): only the icon virtual modules, which
// resolve under Vite alone, become empty components. Bun's module mocks are
// shared by every file of the run, so the two modules wrapped here keep their
// real exports, only observe the props, and are put back after this file.
const ROOTS = [fileURLToPath(new URL("..", import.meta.url)), fileURLToPath(new URL("../../../../packages/ui/src", import.meta.url))];
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
for (const spec of new Set(ROOTS.flatMap(sourceFiles).flatMap((file) => readFileSync(file, "utf8").match(/~icons\/[a-z0-9-]+\/[a-z0-9-]+/g) ?? []))) {
  mock.module(spec, () => ({ default: () => null }));
}

const ui = { ...(await import("@pinar/ui")) };
type SwitchProps = ComponentProps<typeof ui.Switch>;
type CascaderProps = ComponentProps<typeof ui.Cascader>;
type ButtonProps = ComponentProps<typeof ui.Button>;
type InputProps = ComponentProps<typeof ui.Input>;
type ComboboxProps = ComponentProps<typeof ui.Combobox>;
const switches = new Map<string, SwitchProps>();
const cascaders = new Map<string, CascaderProps>();
const buttons: ButtonProps[] = [];
const inputs: InputProps[] = [];
const comboboxes: ComboboxProps[] = [];
type ComboboxDetails = Parameters<NonNullable<ComboboxProps["onInputValueChange"]>>[1];
type ComboboxInputProps = {
  "aria-label"?: string;
  disabled?: boolean;
  onInputValueChange?: ComboboxProps["onInputValueChange"];
  onValueChange?: ComboboxProps["onValueChange"];
  onKeyDownCapture?: unknown;
  placeholder?: string;
  triggerLabel?: string;
};
const comboboxInputs: ComboboxInputProps[] = [];
// A dialog portal renders nothing on the server, so its parts become plain
// containers for this file and the whole settings body is in the markup.
const container = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
mock.module("@pinar/ui", () => ({
  ...ui,
  Button: (props: ButtonProps) => {
    buttons.push(props);
    return createElement(ui.Button, props);
  },
  Dialog: container,
  DialogClose: container,
  DialogContent: container,
  DialogDescription: container,
  DialogTitle: container,
  Input: (props: InputProps) => {
    inputs.push(props);
    return createElement(ui.Input, props);
  },
  Combobox: (props: ComboboxProps) => {
    comboboxes.push(props);
    return createElement("div", null, props.children);
  },
  ComboboxContent: container,
  ComboboxList: ({ children }: { children?: ReactNode }) => createElement("div", null, typeof children === "function" ? null : children),
  ComboboxItem: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
  ComboboxInput: (props: ComboboxInputProps) => {
    comboboxInputs.push(props);
    return createElement("input", {
      "aria-label": props["aria-label"],
      disabled: props.disabled,
      placeholder: props.placeholder,
    });
  },
  Cascader: (props: CascaderProps) => {
    cascaders.set(props["aria-label"], props);
    return createElement(ui.Cascader, props);
  },
  Switch: (props: SwitchProps) => {
    switches.set(String(props["aria-label"]), props);
    return createElement(ui.Switch, props);
  },
}));

type PreferencesValue = DeliveryPreferences & {
  autoCaptureDestinationAvailable: boolean;
  available: boolean;
  patch: (partial: Partial<DeliveryPreferences>) => Promise<void>;
  refresh: () => Promise<void>;
};
const deliveryPreferences = { ...(await import("@/lib/delivery-preferences")) };
const patches: Array<Partial<DeliveryPreferences>> = [];
let preferences: PreferencesValue | null = null;
mock.module("@/lib/delivery-preferences", () => ({
  ...deliveryPreferences,
  useDeliveryPreferences: () => preferences ?? deliveryPreferences.useDeliveryPreferences(),
}));

afterAll(() => {
  mock.module("@pinar/ui", () => ui);
  mock.module("@/lib/delivery-preferences", () => deliveryPreferences);
});

const { AiModelField, aiKeyForRequest, aiModelOptions, aiUsageHistory, boundAiKey, canonicalAiEndpoint, CaptureDestinationSettings, GlobalSettingsDialog, modelFieldValue, modelIdsForKind, transcriptionModelIds } = await import("./GlobalSettingsDialog");
const { agentKeyDateValue, agentKeyExpiryIso, agentKeyExpiryLabel } = await import("./AgentAccessSettings");

const STAMP = { createdAt: "2026-10-17T00:00:00.000Z", ownerId: "owner", updatedAt: "2026-10-17T00:00:00.000Z" };
const PROJECTS: ProjectTreeProject[] = [{
  ...STAMP,
  collections: [
    { ...STAMP, id: "inbox", isProtected: true, name: "Inbox", parentId: null, position: 0, projectId: "personal", sessions: [] },
    { ...STAMP, id: "design", isProtected: false, name: "Design", parentId: null, position: 1, projectId: "personal", sessions: [] },
  ],
  icon: "folder",
  id: "personal",
  isProtected: true,
  name: "Personal",
  position: 0,
}];

const AUTO_LABEL = enUi["settings.autoCaptureDestination"];
const DESTINATION_LABEL = enUi["settings.captureDestination"];
const UNAVAILABLE = enUi["settings.autoCaptureDestinationUnavailable"];
const INBOX_FALLBACK = enUi["settings.autoCaptureDestinationInboxFallback"];

function render(overrides: Partial<DeliveryPreferences & { autoCaptureDestinationAvailable: boolean; available: boolean }> = {}) {
  preferences = {
    ...DEFAULT_DELIVERY_PREFERENCES,
    autoCaptureDestinationAvailable: true,
    available: true,
    ...overrides,
    patch: async (partial) => {
      patches.push(partial);
    },
    refresh: async () => {},
  };
  switches.clear();
  cascaders.clear();
  inputs.length = 0;
  comboboxes.length = 0;
  comboboxInputs.length = 0;
  const html = renderToStaticMarkup(
    <ServerI18nProvider initialLanguage="en" initialMessages={enUi}>
      <CaptureDestinationSettings projects={PROJECTS} />
    </ServerI18nProvider>,
  );
  const toggle = switches.get(AUTO_LABEL);
  const destination = cascaders.get(DESTINATION_LABEL);
  if (!toggle || !destination) throw new Error("the section rendered without its two controls");
  // The real trigger carries the disabled attribute, not only a style.
  const trigger = html.match(new RegExp(`<button[^>]*aria-label="${DESTINATION_LABEL}"[^>]*>`))?.[0] ?? "";
  return { destination, destinationDisabledAttribute: / disabled=""/.test(trigger), html, toggle };
}

afterEach(() => {
  patches.length = 0;
  preferences = null;
  inputs.length = 0;
  comboboxes.length = 0;
  comboboxInputs.length = 0;
});

describe("Settings → Capture: automatic collection", () => {
  test("the switch saves the setting through the preferences patch", () => {
    const off = render();
    expect(off.toggle.checked).toBe(false);
    off.toggle.onCheckedChange?.(true, {} as Parameters<NonNullable<SwitchProps["onCheckedChange"]>>[1]);
    expect(patches).toEqual([{ autoCaptureDestination: true }]);

    const on = render({ autoCaptureDestination: true });
    on.toggle.onCheckedChange?.(false, {} as Parameters<NonNullable<SwitchProps["onCheckedChange"]>>[1]);
    expect(patches).toEqual([{ autoCaptureDestination: true }, { autoCaptureDestination: false }]);
  });

  test("on, the destination selector is disabled; off, it stays editable", () => {
    const on = render({ autoCaptureDestination: true });
    expect(on.toggle.checked).toBe(true);
    expect(on.destination.disabled).toBe(true);
    expect(on.destinationDisabledAttribute).toBe(true);

    const off = render({ autoCaptureDestination: false });
    expect(off.toggle.checked).toBe(false);
    expect(off.destination.disabled).toBe(false);
    expect(off.destinationDisabledAttribute).toBe(false);
  });

  // The switch shows the saved setting in every state; the selector is locked
  // whenever the setting is on, since the server keeps filing automatically.
  test("unavailable and off: the switch cannot be turned on, with the reason; the selector stays editable", () => {
    const { destination, html, toggle } = render({ autoCaptureDestination: false, autoCaptureDestinationAvailable: false });
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    expect(destination.disabled).toBe(false);
    expect(html).toContain(UNAVAILABLE);
    expect(html).not.toContain(INBOX_FALLBACK);
  });

  test("unavailable and on: the switch shows on and can only be turned off; the selector stays locked", () => {
    const { destination, destinationDisabledAttribute, html, toggle } = render({ autoCaptureDestination: true, autoCaptureDestinationAvailable: false });
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(false);
    expect(destination.disabled).toBe(true);
    expect(destinationDisabledAttribute).toBe(true);
    expect(html).toContain(INBOX_FALLBACK);
    expect(html).not.toContain(UNAVAILABLE);
    toggle.onCheckedChange?.(false, {} as Parameters<NonNullable<SwitchProps["onCheckedChange"]>>[1]);
    expect(patches).toEqual([{ autoCaptureDestination: false }]);
  });

  test("available and off: the switch can be turned on and the selector stays editable", () => {
    const { destination, html, toggle } = render({ autoCaptureDestination: false, autoCaptureDestinationAvailable: true });
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(false);
    expect(destination.disabled).toBe(false);
    expect(html).not.toContain(UNAVAILABLE);
    expect(html).not.toContain(INBOX_FALLBACK);
  });

  test("available and on: the switch shows on and the selector is locked", () => {
    const { destination, html, toggle } = render({ autoCaptureDestination: true, autoCaptureDestinationAvailable: true });
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(false);
    expect(destination.disabled).toBe(true);
    expect(html).not.toContain(UNAVAILABLE);
    expect(html).not.toContain(INBOX_FALLBACK);
  });

  test("preferences that did not load keep both controls disabled", () => {
    const { destination, toggle } = render({ available: false });
    expect(toggle.disabled).toBe(true);
    expect(destination.disabled).toBe(true);
  });
});

describe("Settings → AI usage: voice, assistant, capture filing, and reproduction", () => {
  test("lists the voice pin, the assistant turn, capture filing, and reproduction, and drops other features and malformed items", () => {
    const entry = (feature: string, extra: Record<string, unknown> = {}) => ({
      completedAt: "2026-10-01T12:00:01.000Z",
      createdAt: "2026-10-01T12:00:00.000Z",
      credits: feature === "assistant_turn" ? 3 : 1,
      feature,
      status: "succeeded",
      ...extra,
    });
    expect(aiUsageHistory({
      aiUsage: [
        entry("assistant_turn"),
        entry("voice_pin", { status: "refunded" }),
        entry("capture_filing"),
        entry("reproduction"),
        entry("session_summary"),
        entry("assistant_turn", { credits: 0 }),
        entry("assistant_turn", { status: "lost" }),
      ],
    }) as unknown[]).toEqual([
      entry("assistant_turn"),
      entry("voice_pin", { status: "refunded" }),
      entry("capture_filing"),
      entry("reproduction"),
    ]);
    expect(aiUsageHistory({})).toBeNull();
    expect(enUi["settings.aiUsageAssistantTurn"]).toBe("Assistant message");
    expect(enUi["settings.aiUsageCaptureFiling"]).toBe("Automatic collection choice");
    expect(enUi["settings.aiUsageReproduction"]).toBe("Written reproduction steps");
  });
});

describe("Settings → AI: saving reads the preferences again", () => {
  const ENV = import.meta.env as Record<string, unknown>;
  const savedRuntime = ENV.VITE_PINAR_RUNTIME;
  const realFetch = globalThis.fetch;
  const requests: Array<{ method: string; url: string }> = [];
  let refreshes = 0;

  // The fetch of this file alone: it answers the AI settings PATCH and never
  // reaches a server.
  function answerAiSettings(status: number, body: unknown) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ method: init?.method ?? "GET", url: String(input) });
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status });
    }) as typeof fetch;
  }

  // The real Save button of the local AI section, rendered with the real dialog.
  function saveButton() {
    ENV.VITE_PINAR_RUNTIME = "local";
    preferences = {
      ...DEFAULT_DELIVERY_PREFERENCES,
      autoCaptureDestinationAvailable: false,
      available: true,
      patch: async () => {},
      refresh: async () => {
        refreshes += 1;
      },
    };
    buttons.length = 0;
    renderToStaticMarkup(
      <ServerI18nProvider initialLanguage="en" initialMessages={enUi}>
        <GlobalSettingsDialog open onOpenChange={() => {}} />
      </ServerI18nProvider>,
    );
    const save = buttons.find((props) => props.children === enUi["settings.aiSave"]);
    if (!save?.onClick) throw new Error("the AI section rendered no Save button");
    return () => save.onClick?.({} as Parameters<NonNullable<ButtonProps["onClick"]>>[0]);
  }

  // The click starts the save without returning it: let its awaits run.
  async function settle() {
    for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  afterEach(() => {
    globalThis.fetch = realFetch;
    ENV.VITE_PINAR_RUNTIME = savedRuntime;
    requests.length = 0;
    refreshes = 0;
  });

  test("a save that succeeds refreshes the preferences once and tells the composers to check voice again", async () => {
    let announced = 0;
    const stop = onAiSettingsChanged(() => { announced += 1; });
    try {
      answerAiSettings(200, { hasApiKey: false, ok: true });
      saveButton()();
      await settle();
      expect(requests).toEqual([{ method: "PATCH", url: "/api/ai/settings" }]);
      expect(refreshes).toBe(1);
      expect(announced).toBe(1);
    } finally { stop(); }
  });

  test("a save that fails does not refresh them nor announce a change", async () => {
    let announced = 0;
    const stop = onAiSettingsChanged(() => { announced += 1; });
    try {
      answerAiSettings(400, { error: "Endpoint unreachable" });
      saveButton()();
      await settle();
      expect(requests).toEqual([{ method: "PATCH", url: "/api/ai/settings" }]);
      expect(refreshes).toBe(0);
      expect(announced).toBe(0);
    } finally { stop(); }
  });
});


describe("Settings → AI: model choices from the endpoint", () => {
  function field(props: ComponentProps<typeof AiModelField>) {
    inputs.length = 0;
    comboboxes.length = 0;
    comboboxInputs.length = 0;
    renderToStaticMarkup(
      <ServerI18nProvider initialLanguage="en" initialMessages={enUi}>
        <AiModelField {...props} />
      </ServerI18nProvider>,
    );
  }

  test("an empty or failed list keeps the original free-text input", () => {
    field({ disabled: false, label: enUi["settings.aiModel"], models: [], onChange: () => {}, value: "saved-model" });
    expect(comboboxes).toHaveLength(0);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]!["aria-label"]).toBe(enUi["settings.aiModel"]);
    expect(inputs[0]!.value).toBe("saved-model");
  });

  test("a list uses the shared combobox, keeps a missing saved value and still accepts a typed id", () => {
    const changes: string[] = [];
    field({
      disabled: false,
      label: enUi["settings.aiModel"],
      models: ["zeta", "alpha", "zeta"],
      onChange: (value) => changes.push(value),
      value: "saved-outside-list",
    });
    expect(inputs).toHaveLength(0);
    expect(comboboxes).toHaveLength(1);
    expect(comboboxes[0]!.items).toEqual(["saved-outside-list", "zeta", "alpha"]);
    comboboxes[0]!.onInputValueChange?.("custom-id", { reason: "input-change" } as Parameters<NonNullable<ComboboxProps["onInputValueChange"]>>[1]);
    comboboxes[0]!.onValueChange?.("alpha", {} as Parameters<NonNullable<ComboboxProps["onValueChange"]>>[1]);
    expect(changes).toEqual(["custom-id", "alpha"]);
  });

  test("the transcription field adds an explicit voice-off option without hiding custom ids", () => {
    field({
      allowEmpty: true,
      disabled: false,
      label: enUi["settings.aiTranscriptionModel"],
      models: ["whisper-1"],
      offLabel: enUi["settings.aiVoiceOff"],
      onChange: () => {},
      value: "custom-asr",
    });
    expect(comboboxes[0]!.items).toEqual(["", "custom-asr", "whisper-1"]);
    expect(enUi["settings.aiVoiceOff"]).toBe("Voice off");
  });

  test("options de-duplicate the provider list and keep an empty transcription value empty", () => {
    expect(aiModelOptions(["b", "a", "b"], "a")).toEqual(["b", "a"]);
    expect(aiModelOptions(["whisper-1"], "", true)).toEqual(["", "whisper-1"]);
  });

  test("each field offers only its own kind of model", () => {
    const models = [
      { id: "embeddinggemma-300m", kind: "embedding" as const },
      { id: "parakeet-tdt-0.6b-v3", kind: "transcription" as const },
      { id: "qwen3.8-27b", kind: "language" as const },
    ];
    expect(modelIdsForKind(models, "language")).toEqual(["qwen3.8-27b"]);
    expect(modelIdsForKind(models, "transcription")).toEqual(["parakeet-tdt-0.6b-v3"]);
    expect(transcriptionModelIds(models)).toEqual(["parakeet-tdt-0.6b-v3"]);
  });

  test("no transcription model means the transcription field keeps the full list", () => {
    const models = [
      { id: "embeddinggemma-300m", kind: "embedding" as const },
      { id: "qwen3.8-27b", kind: "language" as const },
    ];
    expect(transcriptionModelIds(models)).toEqual(["embeddinggemma-300m", "qwen3.8-27b"]);
    expect(transcriptionModelIds([...models, { id: "whisper-1", kind: "transcription" as const }])).toEqual(["whisper-1"]);
  });

  test("a saved value outside a filtered list stays visible in either field", () => {
    expect(aiModelOptions(modelIdsForKind([{ id: "qwen3.8-27b", kind: "language" }], "language"), "parakeet-tdt-0.6b-v3"))
      .toEqual(["parakeet-tdt-0.6b-v3", "qwen3.8-27b"]);
    expect(aiModelOptions(transcriptionModelIds([{ id: "qwen3.8-27b", kind: "language" }]), "my-asr", true))
      .toEqual(["", "my-asr", "qwen3.8-27b"]);
  });

  test("a typed key is bound to its canonical endpoint, not to a later destination", () => {
    const endpoint = "https://api.example.test/v1";
    expect(canonicalAiEndpoint(`${endpoint}/?token=secret#hash`)).toBe(endpoint);
    expect(boundAiKey("sk-draft", `${endpoint}/`, endpoint)).toBe("sk-draft");
    expect(boundAiKey("sk-draft", endpoint, "https://other.example.test/v1")).toBeUndefined();
    expect(boundAiKey("sk-draft", "", endpoint)).toBeUndefined();
    expect(boundAiKey("", endpoint, endpoint)).toBeUndefined();
  });

  test("Escape on a closed picker keeps the current value while an explicit empty selection clears it", () => {
    expect(modelFieldValue(null, "escape-key", "saved-outside-list")).toBe("saved-outside-list");
    expect(modelFieldValue(null, "escape-key", "fake-embed")).toBe("fake-embed");
    expect(modelFieldValue("", "itemPress", "fake-embed")).toBe("");
    expect(modelFieldValue("alpha", "inputChange", "saved-outside-list")).toBe("alpha");
  });

  test("a closed-picker Escape cancels Base UI's clear and lets the dialog receive the key", () => {
    const changes: string[] = [];
    field({
      disabled: false,
      label: enUi["settings.aiModel"],
      models: ["fake-model"],
      onChange: (value) => changes.push(value),
      value: "saved-outside-list",
    });
    const fieldProps = comboboxes[0]!;
    expect(comboboxInputs[0]!.onKeyDownCapture).toBeUndefined();
    let canceled = 0;
    let propagated = 0;
    const details = {
      reason: "escape-key",
      cancel: () => { canceled += 1; },
      allowPropagation: () => { propagated += 1; },
    } as unknown as ComboboxDetails;
    fieldProps.onInputValueChange?.("", details);
    fieldProps.onValueChange?.(null, details);
    expect(changes).toEqual([]);
    expect(canceled).toBe(1);
    expect(propagated).toBe(1);

    // Typing and explicit selection still reach the form.
    fieldProps.onInputValueChange?.("typed-model", { reason: "input-change" } as unknown as ComboboxDetails);
    fieldProps.onValueChange?.("fake-model", { reason: "itemPress" } as unknown as ComboboxDetails);
    expect(changes).toEqual(["typed-model", "fake-model"]);
  });

  test("Test and Save send a populated draft key to the endpoint in the field", () => {
    const endpoint = "https://api.example.test/v1";
    const next = "https://other.example.test/v1";
    expect(aiKeyForRequest("sk-draft", endpoint, next, true)).toEqual({
      apiKey: "sk-draft",
      apiKeyEndpoint: next,
    });
    expect(aiKeyForRequest("sk-draft", "", "", true)).toEqual({
      apiKey: "sk-draft",
      apiKeyEndpoint: "",
    });
    expect(aiKeyForRequest("  ", endpoint, next, true)).toBeUndefined();
    // Discovery keeps the round-1 binding rule.
    expect(aiKeyForRequest("sk-draft", endpoint, next, false)).toBeUndefined();
    expect(aiKeyForRequest("sk-draft", `${endpoint}/?token=secret`, endpoint, false)).toEqual({
      apiKey: "sk-draft",
      apiKeyEndpoint: endpoint,
    });
  });

  test("the picker trigger carries a translated label in every locale", () => {
    for (const messages of [deUi, enUi, esUi, frUi, jaUi, ptUi, zhUi]) {
      expect(typeof messages["settings.aiModelToggle"]).toBe("string");
      expect(typeof messages["settings.aiTranscriptionModelToggle"]).toBe("string");
    }
    field({
      disabled: false,
      label: enUi["settings.aiModel"],
      models: ["fake-model"],
      onChange: () => {},
      toggleLabel: ptUi["settings.aiModelToggle"],
      value: "fake-model",
    });
    expect(comboboxInputs[0]!.triggerLabel).toBe("Opções do modelo");
    expect(enUi["settings.aiModelToggle"]).toBe("Model options");
  });
});

describe("Settings → API keys: optional expiration", () => {
  test("converts a chosen date to the last millisecond of that local day", () => {
    const iso = agentKeyExpiryIso("2027-10-28");
    expect(iso).toBe(new Date(2027, 9, 28, 23, 59, 59, 999).toISOString());
    expect(agentKeyExpiryIso("2028-02-29")).toBe(new Date(2028, 1, 29, 23, 59, 59, 999).toISOString());
    for (const invalid of ["", "invalid", "2027-02-29", "2027-02-30", "2027-13-01", "2027-10-28T00:00:00Z"]) {
      expect(agentKeyExpiryIso(invalid)).toBeNull();
    }
  });

  test("uses local calendar days for tomorrow and the 30-day default across month boundaries", () => {
    const now = new Date(2026, 11, 31, 23, 30);
    expect(agentKeyDateValue(1, now)).toBe("2027-01-01");
    expect(agentKeyDateValue(30, now)).toBe("2027-01-30");
    expect(now.getDate()).toBe(31);
  });

  test("shows no expiry for null while keeping dated and unknown expirations distinct", () => {
    expect(agentKeyExpiryLabel(null, "en", "No expiry", "Unknown")).toBe("No expiry");
    expect(agentKeyExpiryLabel(null, "pt", "Sem validade", "Desconhecida")).toBe("Sem validade");
    expect(agentKeyExpiryLabel("invalid", "en", "No expiry", "Unknown")).toBe("Unknown");
    const dated = agentKeyExpiryIso("2027-10-28");
    expect(agentKeyExpiryLabel(dated, "en", "No expiry", "Unknown")).toBe("Oct 28, 2027");
  });
});

describe("Settings → About: GitHub link", () => {
  test("links to the public repository, with the address as the control's accessible name", () => {
    preferences = {
      ...DEFAULT_DELIVERY_PREFERENCES,
      autoCaptureDestinationAvailable: true,
      available: true,
      patch: async () => {},
      refresh: async () => {},
    };
    const html = renderToStaticMarkup(
      <ServerI18nProvider initialLanguage="en" initialMessages={enUi}>
        <GlobalSettingsDialog open onOpenChange={() => {}} />
      </ServerI18nProvider>,
    );
    const link = html.match(/<a\b[^>]*href="https:\/\/github\.com\/zommehq\/pinar"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
    expect(link).toMatch(/^<a\b/);
    expect(link).toContain('rel="noopener noreferrer"');
    expect(link).toContain('target="_blank"');
    // No aria-label on the About link: its accessible name is the visible text.
    expect(link.replace(/<[^>]+>/g, "")).toContain("https://github.com/zommehq/pinar");
    expect(html).toContain(">GitHub<");
  });
});
