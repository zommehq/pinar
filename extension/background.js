import { pinBox, pinPoint, renderPinsCrop } from "./crop.js";
import {
  addCapture,
  batchSummary,
  copyFinishedBatch,
  markFailed,
  planCapturePersistence,
  savedCount,
} from "./batch.js";
import { CAPTURE_TILE_DELAY_MS, planFullPageCapture, shiftMaskRegions, shiftPinsToCapture } from "./full-page.js";
import { collectionDestination, destinationKey, resolveDestinationPreference } from "./destination.js";
import { resolveCloudUrl } from "./environment.js";
import { formatClipboardPayload } from "./format.js";
import { getBestLanguage, translations } from "./i18n.js";
import { getPinColor } from "./pin-colors.js";
import { remoteProfileStorage } from "./remote-profile.js";
import {
  clearDeviceToken,
  deviceAuthHeaders,
  ensureInstallationIdentity,
  getDeviceToken,
  storeDeviceToken,
} from "./identity.js";
import { pinarPorts } from "./ports.js";
import {
  appendStep,
  attachThumbnail,
  createRecording,
  finishRecording,
  navigationStep,
  recordingStatus,
  wantsThumbnail,
} from "./recorder.js";
import {
  canInjectInto,
  CONTENT_INJECTION_FILES,
  EVIDENCE_HOOK_FILES,
  endTabPins,
  pinFrameIds,
  planSessionEnd,
} from "./session.js";
import { createSingleFlight } from "./single-flight.js";
import { resolveVoiceAvailability } from "./voice-access.js";
import { cloudSubscriptionRequired, normalizeCloudTrial } from "./cloud-trial.js";
import { createContinuousSession, continuousSummary, indexedDraftStore, restoreEntriesForPage, reviewErrorKey, copyReviewHandoff } from "./continuous-session.js";
import { MAX_VIEWER_MARKDOWN_BYTES, readOptionalViewerMarkdown } from "./viewer-markdown.js";
import "./privacy.js";

const tabPins = new Map();
// Reproduction recordings live here so a navigation mid-recording keeps the
// steps; content scripts are re-injected and told to carry on.
const tabRecordings = new Map();
const concludeReviewOnce = createSingleFlight();
// Keeping the original command id preserves every shortcut a user already bound;
// Chrome keys bindings by name, so renaming it to "toggle-batch" would drop them.
const CANCEL_BATCH_COMMAND = "cancel-batch";
const PANEL_COMMAND = "open-panel";
const OPEN_PANEL_MENU_ID = "pinar-open-panel";
const BATCH_MENU_ID = "pinar-batch-toggle";
const CANCEL_BATCH_MENU_ID = "pinar-cancel-batch";
const draftStore = indexedDraftStore(globalThis.indexedDB);
const TOOLBAR_VISIBLE_KEY = "toolbarVisible";
const continuous = createContinuousSession({
  ...draftStore,
  create: createReviewDraft,
  capture: captureReviewEvidence,
  save: saveReviewEvidence,
  remove: removeReviewEvidence,
  finish: finishReviewDraft,
  publish: copyReviewDraft,
  changed: () => syncBatchSurfaces().catch((error) => console.warn("Unable to refresh session controls", error)),
});
const reviewTabs = new Set();

async function reviewScope(settings) {
  if (settings.storageMode !== "cloud") return "local";
  const endpoint = cloudEndpoint(settings);
  const storage = remoteProfileStorage(chrome.storage.local, endpoint);
  const installation = await ensureInstallationIdentity(storage);
  const device = await getDeviceToken(storage);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(device || installation.id));
  const identity = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `cloud:${endpoint}:${identity}`;
}

async function createReviewDraft() {
  const settings = await getSettings();
  const remote = await fetchDeliveryPreferences(settings);
  if (settings.storageMode === "cloud" && settings.enableHistory === false) throw new Error("session_history_required");
  const destination = await getCaptureDestinationContext(settings).then((context) => context.destination).catch(async () => {
    const stored = await chrome.storage.local.get({ captureDestinations: {} });
    return stored.captureDestinations[settings.storageMode === "cloud" ? destinationKey(settings) : "local"] || null;
  });
  const startedAt = new Date().toISOString();
  const language = getBestLanguage(remote?.language ?? settings.language);
  return {
    id: crypto.randomUUID(), startedAt,
    label: translations[language].batch_label.replace("{when}", new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "short" }).format(new Date(startedAt))),
    scope: await reviewScope(settings),
    collectionId: destination?.collectionId || "",
    includeScreenshot: remote?.includeScreenshot ?? settings.includeScreenshot !== false,
  };
}

async function reviewDestination(draft) {
  const settings = await getSettings();
  if (await reviewScope(settings) !== draft.scope) throw new Error("session_destination_changed");
  const base = settings.storageMode === "cloud" ? cloudEndpoint(settings) : await findShotBase();
  if (!base) throw new Error("helper_unavailable");
  let request = (path, init) => localFetch(base, path, init);
  if (settings.storageMode === "cloud") {
    const storage = remoteProfileStorage(chrome.storage.local, base);
    const device = await getDeviceToken(storage);
    if (!device) throw new Error("Sign in with email before saving to Pinar Cloud");
    const authHeaders = deviceAuthHeaders(device);
    request = (path, init = {}) => cloudFetch(`${base}${path}`, { ...init, headers: { ...authHeaders, ...(init.headers || {}) } });
  }
  return { base, settings, request };
}

async function saveReviewEvidence(entry, draft) {
  const { base, request } = await reviewDestination(draft);
  const payload = {
    id: entry.captureId, captureId: entry.captureId, createdAt: entry.createdAt,
    page: entry.page, pins: [entry.pin], privacy: entry.privacy, warnings: entry.warnings, reproduction: entry.reproduction,
    schemaVersion: 1, includeScreenshot: draft.includeScreenshot,
    collectionId: draft.collectionId, batch: { id: draft.id, label: draft.label, startedAt: draft.startedAt },
    ...(entry.shot ? { image: entry.shot } : {}),
  };
  const response = await request(entry.shot ? "/api/shots" : "/api/history", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (cloudSubscriptionRequired(response.status, body)) {
      const error = new Error("cloud_subscription_required");
      error.code = "cloud_subscription_required";
      throw error;
    }
    throw new Error(`save_failed_${response.status}`);
  }
  return { path: body.path || body.shotUrl || null, viewerUrl: `${base}/v/${entry.captureId}.md` };
}

async function removeReviewEvidence(entry, draft) {
  const { request } = await reviewDestination(draft);
  const response = await request(`/api/history/${encodeURIComponent(entry.captureId)}`, { method: "DELETE" });
  if (!response.ok && response.status !== 404) throw new Error(`delete_failed_${response.status}`);
}

async function finishReviewDraft(draft) {
  const { request } = await reviewDestination(draft);
  const response = await request(`/api/batches/${encodeURIComponent(draft.id)}/finish`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ finishedAt: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error(`finish_failed_${response.status}`);
}

async function copyReviewDraft(draft) {
  const { base, request, settings } = await reviewDestination(draft);
  // Same precedence as the legacy batch: the account's saved mode wins over the local one.
  const remotePrefs = await fetchDeliveryPreferences(settings);
  if (remotePrefs) await cacheDeliveryPreferences(remotePrefs, settings);
  await copyReviewHandoff(draft, {
    base,
    fetchMarkdown: async () => {
      const response = await request(`/api/batches/${encodeURIComponent(draft.id)}/markdown`, { cache: "no-store" });
      if (!response.ok) throw new Error(`copy_failed_${response.status}`);
      return response.text();
    },
    mode: remotePrefs?.copyOnFinishBatch ?? settings.copyOnFinishBatch,
    writeClipboard: writeClipboardPlain,
  });
}

function toolbarVisibilityMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const map = {};
  for (const [key, visible] of Object.entries(value)) {
    if (visible === true) map[key] = true;
  }
  return map;
}

async function readToolbarVisibility() {
  const stored = await chrome.storage.session.get({ [TOOLBAR_VISIBLE_KEY]: {} });
  return toolbarVisibilityMap(stored[TOOLBAR_VISIBLE_KEY]);
}

async function toolbarVisibleForTab(tabId) {
  const map = await readToolbarVisibility();
  return map[String(tabId)] === true;
}

async function setToolbarVisible(tabId, visible) {
  const map = await readToolbarVisibility();
  const key = String(tabId);
  if (visible) map[key] = true;
  else delete map[key];
  await chrome.storage.session.set({ [TOOLBAR_VISIBLE_KEY]: map });
}

async function prepareInitialToolbarVisibility(tabId, visible) {
  await chrome.scripting.executeScript({
    args: [visible],
    func: (nextVisible) => { globalThis.__pinarInitialVisible = nextVisible; },
    target: { allFrames: true, tabId },
  });
}

async function endReviewTabs(feedback = "finished") {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(async (tab) => {
    tabPins.delete(tab.id);
    tabRecordings.delete(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: "review:ended", feedback }).catch(() => null);
  }));
  reviewTabs.clear();
  await chrome.storage.session.set({ reviewTabs: [], [TOOLBAR_VISIBLE_KEY]: {} });
}

async function performConcludeReview(options) {
  for (const [tabId, recording] of tabRecordings) {
    const reproduction = finishRecording(recording);
    const sanitized = globalThis.__pinarPrivacy.sanitizeCapture({ pins: [], page: {}, reproduction });
    await continuous.attachReproduction(tabId, sanitized.reproduction);
  }
  const result = await continuous.finish(options);
  if (!result && await readBatch()) {
    const legacy = await finishBatch(options);
    if (legacy.failed) throw new Error("session_pending");
  }
  if (result) await endReviewTabs("finished");
  return { ok: true };
}

function concludeReview(options) {
  return concludeReviewOnce("active-review", () => performConcludeReview(options));
}

async function cancelReview() {
  const draft = await continuous.abandon();
  if (draft?.entries.some((entry) => entry.status === "saved" && !entry.deleted)) {
    await finishReviewDraft(draft).catch((error) => console.warn("Unable to close the cancelled session on the server", error));
  }
  await writeBatch(null);
  await endReviewTabs("cancelled");
  return { ok: true };
}

async function removeReviewPin(captureId) {
  const draft = await continuous.read();
  const pin = draft?.entries.find((entry) => entry.captureId === captureId)?.pin;
  await continuous.remove(captureId);
  if (!pin) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: "review:pin-removed", pinId: pin.pinId || pin.id }).catch(() => null)));
}

// Runs in every frame and returns immediately. Hidden iframes pause
// requestAnimationFrame, so this must not wait for a frame.
function hidePinarHostsForCapture() {
  globalThis.__pinarSetHidden?.(true);
}

// Runs in the top frame only. Resolves true after the host has been out of
// layout for two frames. A paused top frame must not wait forever: the timer
// resolves false and the caller skips the shutter.
function confirmPinarHostConcealed() {
  return new Promise((resolve) => {
    let frames = 0;
    let settled = false;
    const timer = setTimeout(() => finish(false), 1000);
    function finish(ok) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    }
    const tick = () => {
      if (settled) return;
      frames += 1;
      const node = document.querySelector('[data-pinar="host"]');
      const removed = !node || node.getClientRects().length === 0;
      if (removed && frames >= 2) finish(true);
      else requestAnimationFrame(tick);
    };
    const host = document.querySelector('[data-pinar="host"]');
    if (host) void host.getClientRects();
    requestAnimationFrame(tick);
  });
}

// The shutter hides every Pinar host, which would steal focus from an open
// composer and send the user's next keystrokes to the page. A capture that
// starts while any frame still has a composer open must wait for it to close;
// the wait is bounded so an abandoned composer can never hang the capture,
// and the host is only hidden once every frame reports the composer closed.
const COMPOSER_WAIT_POLL_MS = 120;
const COMPOSER_WAIT_LIMIT_MS = 10_000;
async function waitComposerClosed(tabId) {
  const started = Date.now();
  for (;;) {
    let frames;
    try {
      frames = await chrome.scripting.executeScript({
        func: () => Boolean(globalThis.__pinarComposerOpen?.()),
        target: { allFrames: true, tabId },
      });
    } catch {
      return; // Frames that cannot be probed cannot report an open composer.
    }
    if (frames.every((frame) => !frame?.result)) return;
    if (Date.now() - started >= COMPOSER_WAIT_LIMIT_MS) return;
    await wait(COMPOSER_WAIT_POLL_MS);
  }
}

// Resolves true as soon as any frame reports an open composer, or false after
// the limit when none opens. The shutter it races against always settles the
// capture one way or the other, so this poller never outlives the capture.
const COMPOSER_OPEN_POLL_MS = 60;
const COMPOSER_OPEN_LIMIT_MS = 5_000;
function watchComposerOpen(tabId) {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    let timer = 0;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(open);
    };
    const check = () => {
      if (settled) return;
      chrome.scripting
        .executeScript({
          func: () => Boolean(globalThis.__pinarComposerOpen?.()),
          target: { allFrames: true, tabId },
        })
        .then((frames) => {
          if (settled) return;
          if (frames.some((frame) => Boolean(frame?.result))) return finish(true);
          if (Date.now() - started >= COMPOSER_OPEN_LIMIT_MS) return finish(false);
          timer = setTimeout(check, COMPOSER_OPEN_POLL_MS);
        })
        .catch(() => finish(false));
    };
    timer = setTimeout(check, COMPOSER_OPEN_POLL_MS);
  });
}

async function concealPinarForCapture(tabId) {
  await waitComposerClosed(tabId);
  await chrome.scripting.executeScript({
    func: hidePinarHostsForCapture,
    target: { allFrames: true, tabId },
  });
  const [confirmed] = await chrome.scripting.executeScript({
    func: confirmPinarHostConcealed,
    target: { frameIds: [0], tabId },
  });
  if (confirmed?.result !== true) throw new Error("screenshot_missing");
}

let lastReviewShot = 0;
async function captureReviewEvidence(entry, input) {
  const { tabId, documentId } = input;
  // Rate-limit the shutter, then verify the document and active tab again.
  await wait(Math.max(0, 550 - (Date.now() - lastReviewShot)));
  const [active] = await chrome.tabs.query({ active: true, windowId: input.windowId });
  if (active?.id !== tabId) throw new Error("screenshot_tab_changed");
  const target = { tabId, frameIds: [0] };
  const [context] = await chrome.scripting.executeScript({ target, func: () => globalThis.__pinarReviewContext?.() });
  if (!context?.result || context.result.documentId !== documentId) throw new Error("screenshot_page_changed");
  const snapshot = context.result;
  const point = pinPoint(entry.pin);
  if (point.x < snapshot.scroll.x || point.y < snapshot.scroll.y || point.x > snapshot.scroll.x + snapshot.width || point.y > snapshot.scroll.y + snapshot.height) throw new Error("screenshot_pin_not_visible");
  try {
    await concealPinarForCapture(tabId);
    lastReviewShot = Date.now();
    // The shutter's frame must stay screenshot-free. If the user opens a
    // composer while the host is hidden, the frame is discarded and the pin
    // stays pending for the next sync instead of stealing the user's focus:
    // the reveal wins, the typed text is preserved, and nothing is lost.
    const shutter = chrome.tabs.captureVisibleTab(input.windowId, { format: "png" });
    const race = await Promise.race([
      shutter.then(() => "shot"),
      watchComposerOpen(tabId).then((open) => (open ? "composer" : null)),
    ]);
    if (race === "composer") throw new Error("screenshot_composer_open");
    const dataUrl = await shutter;
    const [after] = await chrome.scripting.executeScript({ target, func: () => globalThis.__pinarReviewContext?.() });
    const [stillActive] = await chrome.tabs.query({ active: true, windowId: input.windowId });
    if (stillActive?.id !== tabId || after?.result?.documentId !== documentId || after.result.url !== snapshot.url || after.result.scroll.x !== snapshot.scroll.x || after.result.scroll.y !== snapshot.scroll.y) throw new Error("screenshot_page_changed");
    const bitmap = await dataUrlBitmap(dataUrl);
    try {
      const dpr = bitmap.width / snapshot.width;
      const blob = await renderPinsCrop(bitmap, shiftPinsToCapture([entry.pin], snapshot.scroll), dpr, shiftMaskRegionsToReview([...snapshot.masks, ...(input.masks || [])], snapshot.scroll));
      return blob ? await blobToDataUrl(blob) : null;
    } finally { bitmap.close(); }
  } finally {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => globalThis.__pinarSetHidden?.(false) }).catch(() => null);
  }
}

function shiftMaskRegionsToReview(masks, origin) {
  return masks.map((mask) => ({ ...mask, box: { ...mask.box, x: mask.box.x - origin.x, y: mask.box.y - origin.y } }));
}

async function reportReviewError(error) {
  console.warn("Pinar session is still pending", error);
  const settings = await getSettings();
  const messages = translations[getBestLanguage(settings.language)];
  const draft = await draftStore.read().catch(() => null);
  const subscriptionRequired = error?.message === "cloud_subscription_required"
    || draft?.entries?.some((entry) => entry.status !== "saved" && entry.error === "cloud_subscription_required");
  const reason = subscriptionRequired ? "cloud_subscription_required" : draft?.entries?.find((entry) => entry.status !== "saved")?.error;
  const toast = messages[reviewErrorKey(reason)] || messages.overlay_session_pending;
  await syncBatchSurfaces({ toast, toastKind: "error" }).catch(() => null);
}

// Resume the session content on a review tab after navigation. Chains for a
// tab are serialized and the injection is skipped when the document already
// runs content.js: fast consecutive navigations queue several chains for the
// same tab, and without this the later chain can inject content.js into the
// same document the earlier chain just loaded - a duplicate instance whose
// host starts visible, breaking the hidden-persists-across-navigation state.
const resumeChains = new Map();
function resumeReviewTab(tabId) {
  const run = async () => {
    const stored = await chrome.storage.session.get({ reviewTabs: [] });
    if (!reviewTabs.has(tabId) && !stored.reviewTabs.includes(tabId)) return;
    if (!await draftStore.read()) return;
    const [probe] = await chrome.scripting.executeScript({
      func: () => Boolean(globalThis.__pinarToggle),
      target: { frameIds: [0], tabId },
    }).catch(() => []);
    const recording = tabRecordings.get(tabId);
    const visible = recording && !recording.finished ? false : await toolbarVisibleForTab(tabId);
    if (probe?.result) {
      // A late files injection from an earlier chain (requested by tab only)
      // can land in this tab's newer document without its
      // __pinarInitialVisible flag, so the instance it left behind mounted
      // default-visible. Reconcile it to the persisted state: a resume must
      // never unhide, so only the hidden direction runs, and the expected
      // stale-document rejection is swallowed.
      if (!visible) await chrome.scripting.executeScript({
        func: () => globalThis.__pinarReconcileHidden?.(),
        target: { frameIds: [0], tabId },
      }).catch(() => null);
      return;
    }
    await installEvidenceHook(tabId, true);
    await prepareInitialToolbarVisibility(tabId, visible);
    await chrome.scripting.executeScript({ files: CONTENT_INJECTION_FILES, target: { tabId, allFrames: true } });
  };
  const chain = (resumeChains.get(tabId) ?? Promise.resolve()).then(run, run);
  resumeChains.set(tabId, chain.catch(() => null));
  return chain;
}

async function persistReviewPins(message, sender, pins) {
  const tabId = sender.tab.id;
  reviewTabs.add(tabId);
  const stored = await chrome.storage.session.get({ reviewTabs: [] });
  await chrome.storage.session.set({ reviewTabs: [...new Set([...stored.reviewTabs, tabId])] });
  const [context] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: () => globalThis.__pinarReviewContext?.() });
  if (!context?.result) throw new Error("screenshot_page_changed");
  const snapshot = context.result;
  const settings = await getSettings();
  const sanitized = globalThis.__pinarPrivacy.sanitizeCapture({
    fields: message.fields, pins, page: snapshot.page,
    unevaluated: message.unevaluated || snapshot.unevaluated,
  }, { extraQueryKeys: globalThis.__pinarPrivacy.parseExtraKeys(settings.sensitiveQueryKeys) });
  const draft = await continuous.sync({
    ...sanitized, tabId, windowId: sender.tab.windowId,
    source: `${tabId}:${sender.documentId || ""}:${message.documentId}:${sender.frameId || 0}`,
    documentId: sender.frameId ? snapshot.documentId : message.documentId,
    masks: message.masks,
    refreshShot: message.refreshShot === true,
    workspaceView: snapshot.workspaceView,
  });
  const subscriptionRequired = draft?.entries.some((entry) => entry.error === "cloud_subscription_required");
  // screenshot_composer_open is a transient shutter abort: the user opened the
  // next composer while this capture was in flight. The pin stays pending for
  // the next sync, which recaptures it, and reporting it here would only push
  // a confirm bar (data-confirm) that hides the composer the user just opened
  // and steals its focus. Real failures and the subscription gate still report.
  if (draft?.entries.some((entry) => entry.status === "pending" && entry.error !== "screenshot_composer_open")) {
    await reportReviewError(new Error(subscriptionRequired ? "cloud_subscription_required" : "session_pending"));
  }
}

function normalizePins(pins = []) {
  return pins.map((pin, index) => {
    const number = pin.number || index + 1;
    const pinId = pin.pinId || pin.id;
    return {
      ...pin,
      areaBox: pin.kind === "area" ? pinBox(pin) : undefined,
      color: getPinColor(number),
      coords: pinPoint(pin),
      domPath: pin.path,
      fingerprint: pin.fingerprint,
      id: pinId,
      innerText: pin.text,
      location: pin.location,
      number,
      pinId,
      tag: pin.label,
      type: pin.kind === "area" ? "area" : "point",
    };
  });
}

async function initializeInstallationIdentity(endpoint) {
  try {
    await chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
  } catch {
    /* Older Chromium versions do not expose storage access levels. */
  }
  const remoteEndpoint = endpoint || cloudEndpoint(await getSettings());
  return ensureInstallationIdentity(remoteProfileStorage(chrome.storage.local, remoteEndpoint));
}

async function batchState() {
  const settings = await getSettings();
  const messages = translations[getBestLanguage(settings.language)];
  const review = continuousSummary(await draftStore.read());
  const platform = await chrome.runtime.getPlatformInfo().catch(() => ({ os: "" }));
  if (review.active) return {
    ...review,
    label: messages.overlay_session_summary.replace("{pages}", String(review.count)).replace("{pins}", String(review.pins)) + (review.pending ? ` · ${messages.overlay_session_pending}` : ""),
    shortcut: platform.os === "mac" ? "Command+Enter" : "Alt+Enter",
  };
  const batch = await readBatch();
  const count = batch ? savedCount(batch) : 0;
  return {
    active: Boolean(batch),
    count,
    label: batch ? (count > 0 ? messages.batch_active.replace("{count}", String(count)) : messages.batch_on) : messages.batch_idle,
    shortcut: "",
    summary: batchSummary(batch),
  };
}

// Every surface that shows batch state refreshes from one snapshot: the action
// badge and the overlay pill. The keyboard commands replaced the action context
// menu, which could never be localized - Chrome shows one title to everyone.
async function syncBatchSurfaces(extra = {}) {
  const state = await batchState();
  await syncActionMenu(state).catch(() => null);
  // The badge shows the review workload: "on" while empty, then the pin count.
  const badge = state.active ? (state.pins > 0 ? String(state.pins) : "on") : "";
  await chrome.action.setBadgeText({ text: badge }).catch(() => null);
  await chrome.action.setBadgeBackgroundColor({ color: "#5794FF" }).catch(() => null);
  await chrome.action.setBadgeTextColor({ color: "#FFFFFF" }).catch(() => null);
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.all(tabs.map((tab) => (tab.id == null
    ? null
    : chrome.tabs.sendMessage(tab.id, { type: "batch:changed", ...state, ...extra }).catch(() => null))));
}

function overlayMessages(language) {
  const catalog = translations[language] || translations.en;
  const messages = {};
  for (const key of Object.keys(catalog)) {
    if (key.startsWith("overlay_")) messages[key] = catalog[key];
  }
  return messages;
}

async function uiMessagesState() {
  const settings = await getSettings();
  const language = getBestLanguage(settings.language);
  return { language, messages: overlayMessages(language) };
}

// Same fan-out as the batch pill: every open tab gets a fresh overlay dictionary
// when the Options language changes. Missing content scripts are ignored.
async function syncUiMessages() {
  const state = await uiMessagesState();
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.all(tabs.map((tab) => (tab.id == null
    ? null
    : chrome.tabs.sendMessage(tab.id, { type: "ui:messages", ...state }).catch(() => null))));
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "sync" && changes.storageMode) {
    // A mode switch must not let the local positive cache survive into the
    // other mode; the next availability check re-asks the server.
    localAiPositivelyConfigured = false;
  }
  if (areaName !== "sync" || !changes.language) return;
  void syncUiMessages();
  void batchState().then(syncActionMenu).catch(() => null);
});

chrome.runtime.onStartup?.addListener(() => void batchState().then(syncActionMenu).catch(() => null));

chrome.runtime.onInstalled.addListener(() => {
  void initializeInstallationIdentity();
  void batchState().then(syncActionMenu).catch(() => null);
});

void initializeInstallationIdentity();

chrome.action.onClicked.addListener(async (tab) => {
  // Chrome refuses injection on its own surfaces (chrome://, the Web Store,
  // extension pages); there is nothing to annotate there, so the click is a
  // deliberate no-op. Any other rejection is a real defect and stays visible.
  if (!tab.id || !canInjectInto(tab.url)) return;
  try {
    const [probe] = await chrome.scripting.executeScript({
      func: () => Boolean(globalThis.__pinarToggle),
      target: { frameIds: [0], tabId: tab.id },
    }).catch(() => []);
    if (probe?.result) {
      await chrome.scripting.executeScript({
        func: () => { globalThis.__pinarToggle?.(); },
        target: { frameIds: [0], tabId: tab.id },
      });
      return;
    }
    await setToolbarVisible(tab.id, true);
    await prepareInitialToolbarVisibility(tab.id, true);
    await installEvidenceHook(tab.id, true);
    await chrome.scripting.executeScript({
      files: CONTENT_INJECTION_FILES,
      target: { allFrames: true, tabId: tab.id },
    });
  } catch (error) {
    console.error("Unable to open the Pinar toolbar on this tab", tab.url, error);
  }
});

async function resumeRecordingOnTab(tabId) {
  const [probe] = await chrome.scripting.executeScript({
    func: () => Boolean(globalThis.__pinarResumeRecording),
    target: { frameIds: [0], tabId },
  }).catch(() => []);
  if (!probe?.result) {
    await installEvidenceHook(tabId, true);
    await prepareInitialToolbarVisibility(tabId, false);
    await chrome.scripting.executeScript({
      files: CONTENT_INJECTION_FILES,
      target: { allFrames: true, tabId },
    });
  }
  const status = recordingStatus(tabRecordings.get(tabId));
  await chrome.scripting.executeScript({
    args: [status],
    func: (recordingState) => globalThis.__pinarResumeRecording?.(recordingState),
    target: { frameIds: [0], tabId },
  });
}

// A small JPEG per step keeps the viewer's timeline readable without turning
// the capture into a video. captureVisibleTab needs the active tab; a step
// taken while another tab is focused simply has no thumbnail.
async function recordingThumbnail(windowId) {
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 45 });
  const bitmap = await dataUrlBitmap(dataUrl);
  try {
    const width = 320;
    const height = Math.max(1, Math.round(bitmap.height * (width / bitmap.width)));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ quality: 0.55, type: "image/jpeg" });
    return blobToDataUrl(blob);
  } finally {
    bitmap.close();
  }
}

// Idempotent: the hook guards itself, so re-injection on toggle is harmless.
// A page that refuses the MAIN world (a strict CSP sandbox) keeps working
// without technical evidence rather than without Pinar.
async function installEvidenceHook(tabId, allFrames) {
  try {
    await chrome.scripting.executeScript({
      files: EVIDENCE_HOOK_FILES,
      target: { allFrames, tabId },
      world: "MAIN",
    });
  } catch (error) {
    console.warn("Pinar technical evidence hook unavailable on this tab", error);
  }
}

chrome.commands?.onCommand.addListener((command) => {
  if (command === PANEL_COMMAND) {
    void openApp().catch((error) => console.error("Unable to open Pinar app", error));
    return;
  }
  if (command === CANCEL_BATCH_COMMAND) {
    void cancelReview().catch(reportReviewError);
    return;
  }
});

// The action's context menu mirrors every command except _execute_action
// (the toolbar click already is that command): open the panel, start or
// finish the batch, and close it without copying. Titles are our own strings
// set at runtime in the language chosen in Options and refreshed whenever the
// language or the batch changes; Chrome never sees a fixed English label.
function menuItem(id, props) {
  return new Promise((resolve) => chrome.contextMenus.update(id, props, () => {
    if (!chrome.runtime.lastError) return resolve();
    chrome.contextMenus.create({ id, ...props }, () => { void chrome.runtime.lastError; resolve(); });
  }));
}

async function syncActionMenu(state) {
  if (!chrome.contextMenus) return;
  const settings = await getSettings();
  const messages = translations[getBestLanguage(settings.language)];
  const contexts = ["action"];
  const active = Boolean(state?.active);
  for (const id of ["toolbar-fixed", "toolbar-auto-hide", "review-session"]) {
    chrome.contextMenus.remove(id, () => { void chrome.runtime.lastError; });
  }
  await menuItem(OPEN_PANEL_MENU_ID, { contexts, title: messages.context_open_panel });
  await menuItem(BATCH_MENU_ID, { contexts, title: messages.batch_finish, enabled: active });
  // Keep the command visible to match chrome://extensions/shortcuts, but only
  // allow cancelling while a session is active. visible: true also unhides the
  // item for installs that previously hid it (update() keeps omitted properties).
  await menuItem(CANCEL_BATCH_MENU_ID, { contexts, title: messages.batch_close_menu, enabled: active, visible: true });
}

chrome.contextMenus?.onClicked.addListener((info) => {
  if (info.menuItemId === OPEN_PANEL_MENU_ID) {
    void openApp().catch((error) => console.error("Unable to open Pinar app", error));
    return;
  }
  if (info.menuItemId === BATCH_MENU_ID) {
    void concludeReview().catch(reportReviewError);
    return;
  }
  if (info.menuItemId !== CANCEL_BATCH_MENU_ID) return;
  void cancelReview().catch(reportReviewError);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabPins.delete(tabId);
  tabRecordings.delete(tabId);
  resumeChains.delete(tabId);
  void setToolbarVisible(tabId, false);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    tabPins.delete(tabId);
    // A stable wipe id lets each frame recognize the top frame's FRAME_CLEAR
    // re-broadcast of the very same navigated wipe it already processed.
    void chrome.tabs.sendMessage(tabId, { type: "review:navigated", wipeId: crypto.randomUUID() }).catch(() => null);
  }
  if (changeInfo.status === "loading") tabPins.delete(tabId);
  if (changeInfo.status === "complete" && canInjectInto(tab.url)) {
    void resumeReviewTab(tabId).catch(reportReviewError);
  }
  const recording = tabRecordings.get(tabId);
  if (recording && !recording.finished && changeInfo.url) {
    appendStep(recording, navigationStep(changeInfo.url, tab.title));
  }
  if (recording && !recording.finished && changeInfo.status === "complete" && canInjectInto(tab.url)) {
    void resumeRecordingOnTab(tabId).catch((error) => {
      console.warn("Unable to resume the Pinar recording after navigation", error);
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "toolbar:visibility") {
    if (sender.frameId !== 0 || sender.tab?.id == null) {
      sendResponse({ ok: true });
      return false;
    }
    setToolbarVisible(sender.tab.id, message.visible)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  // A content script may ask for the persisted visibility of its own tab. The
  // resume reconcile uses it to re-check its (possibly stale) read before
  // hiding: the read is fresh enough to be trusted here, unlike a value the
  // worker cached at chain start.
  if (message.type === "toolbar:visibility:get") {
    if (sender.frameId !== 0 || sender.tab?.id == null) {
      sendResponse({ ok: false });
      return false;
    }
    toolbarVisibleForTab(sender.tab.id)
      .then((visible) => sendResponse({ ok: true, visible }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === "app:language") {
    let trusted = false;
    try {
      const url = new URL(sender.url);
      trusted = Boolean(sender.tab) && sender.frameId === 0 && (
        (url.protocol === "https:" && (url.hostname === "pinar.dev" || url.hostname.endsWith(".pinar.dev")))
        || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
      );
    } catch { /* invalid sender */ }
    if (!trusted || !SUPPORTED_PREF_LANGUAGES.has(message.language)) {
      sendResponse({ ok: false });
      return false;
    }
    chrome.storage.sync.set({ language: message.language })
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === "voice:availability") {
    Promise.all([getSettings(), getAuthSession()])
      .then(async ([settings, session]) => {
        const localAi = settings.storageMode === "local" ? await localAiAvailability() : undefined;
        sendResponse({
          ...resolveVoiceAvailability(settings.storageMode, session, localAi),
          ok: true,
        });
      })
      .catch((error) => sendResponse({ available: false, error: String(error), ok: false, reason: "unavailable" }));
    return true;
  }
  if (message.type === "voice:copy-transcript") {
    const transcript = typeof message.text === "string" ? message.text.trim() : "";
    if (!transcript) {
      sendResponse({ error: "missing transcript", ok: false });
      return false;
    }
    writeClipboardPlain(transcript)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }
  if (message.type === "voice:transcribe") {
    transcribeVoiceComment(message)
      .then((result) => sendResponse({ ok: true, result }))
      .catch(async (error) => {
        const settings = await getSettings();
        const retryAfter = Number(error?.retryAfter);
        sendResponse({
          // F5/S4b: the BYOK cause rides to the overlay only when present —
          // the "use Pinar credits" action reads canUseCredits from it.
          ...(typeof error?.cause === "string" ? { cause: error.cause } : {}),
          ...(error?.canUseCredits === true ? { canUseCredits: true } : {}),
          ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfter } : {}),
          code: typeof error?.code === "string" ? error.code : "network_error",
          error: String(error?.message || error),
          ok: false,
          status: Number(error?.status) || 0,
          storageMode: settings.storageMode,
        });
      });
    return true;
  }
  if (message.type === "review:preview") {
    continuous.read().then(async (draft) => {
      const entry = draft?.entries.find((item) => item.captureId === message.captureId && !item.deleted);
      if (!entry?.shot) return sendResponse({ ok: true, preview: null });
      const bitmap = await dataUrlBitmap(entry.shot);
      try {
        const scale = Math.min(1, 320 / bitmap.width, 180 / bitmap.height);
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        sendResponse({ ok: true, preview: await blobToDataUrl(await canvas.convertToBlob({ type: "image/png" })) });
      } finally { bitmap.close(); }
    }).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === "review:edit") {
    const sanitized = globalThis.__pinarPrivacy.sanitizeCapture({ page: {}, pins: [{ comment: message.comment }] });
    continuous.edit(message.captureId, sanitized.pins[0]?.comment).then(async (draft) => {
      const entry = draft.entries.find((item) => item.captureId === message.captureId);
      const pinId = entry.pin.pinId || entry.pin.id;
      for (const pins of tabPins.values()) for (const pin of pins) if ((pin.pinId || pin.id) === pinId) pin.comment = entry.pin.comment;
      const tabs = await chrome.tabs.query({});
      await Promise.all(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: "review:pin-edited", pinId, comment: entry.pin.comment }).catch(() => null)));
      sendResponse({ ok: entry.status === "saved" });
    }).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === "review:finish" || message.type === "review:discard" || message.type === "review:remove") {
    const operation = message.type === "review:finish" ? concludeReview()
      : message.type === "review:discard" ? continuous.discard().then(() => endReviewTabs("cancelled"))
      : removeReviewPin(message.captureId);
    operation.then(
      () => sendResponse({ ok: true }),
      async (error) => {
        const draft = await draftStore.read().catch(() => null);
        const pending = draft?.entries.find((entry) => entry.status !== "saved");
        sendResponse({
          error: String(error?.message || error),
          ok: false,
          reasonKey: reviewErrorKey(pending?.error || error?.message),
        });
      },
    );
    return true;
  }
  if (message.type === "app:open") {
    openApp()
      .then((url) => sendResponse({ ok: true, url }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "auth:get") {
    getAuthSession()
      .then((session) => sendResponse({ ok: true, session }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "auth:email-code:request") {
    requestAccountEmailCode(message.email)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ code: error.code, error: String(error.message || error), ok: false }));
    return true;
  }

  if (message.type === "auth:email-code:verify") {
    verifyAccountEmailCode(message.email, message.code)
      .then((session) => sendResponse({ ok: true, session }))
      .catch((error) => sendResponse({ code: error.code, error: String(error.message || error), ok: false }));
    return true;
  }

  if (message.type === "auth:logout") {
    logoutAccount()
      .then((session) => sendResponse({ ok: true, session }))
      .catch((error) => sendResponse({ code: error.code, error: String(error.message || error), ok: false }));
    return true;
  }

  if (message.type === "auth:billing") {
    openBillingPortal()
      .then((url) => sendResponse({ ok: true, url }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "destination:get") {
    getCaptureDestinationContext()
      .then((context) => sendResponse({ ...context, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "storage:status") {
    getStorageStatus()
      .then((status) => sendResponse({ ...status, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "batch:get") {
    batchState()
      .then((state) => sendResponse({ ...state, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  // Trusted page-identity restore: the sender's own URL (never the page's
  // claim) is sanitized with the current privacy settings and matched against
  // the durable draft's sanitized entry URLs, the Pinar workspace view and the
  // requesting frame's stable identity. A child frame is matched by the top
  // tab URL and the top frame's workspace view (its own claims must not
  // decide what a child sees), and only the entries of that exact frame are
  // projected back. Screenshots stay in the draft store. A finished or
  // discarded draft replies with an empty list.
  if (message.type === "review:restore") {
    const tabId = sender.tab?.id;
    const requestId = typeof message.requestId === "string" && message.requestId ? message.requestId : null;
    // The top frame sends the empty prefix; any frame sends a stable string.
    const framePath = typeof message.framePath === "string" ? message.framePath : "";
    if (tabId == null || !requestId) {
      sendResponse({ ok: false });
      return false;
    }
    void (async () => {
      const draft = await draftStore.read().catch(() => null);
      const isTopFrame = (sender.frameId ?? 0) === 0;
      let senderUrl = null;
      let workspaceView = typeof message.workspaceView === "string" ? message.workspaceView : null;
      if (isTopFrame) {
        // The top frame reports its own live URL with the request: sender.url
        // stays stale across same-document (SPA) navigations, and matching
        // against the stale URL would restore another page's pins here. Only
        // trust sender.url (or the top-context probe below) as fallbacks.
        if (typeof message.pageUrl === "string" && message.pageUrl) senderUrl = message.pageUrl;
        else if (typeof sender.url === "string" && sender.url) senderUrl = sender.url;
      }
      if (!senderUrl) {
        // Child frames restore against the trusted top context, and the top
        // frame falls back to it when Chrome does not expose the URL.
        const [context] = await chrome.scripting.executeScript({
          func: () => globalThis.__pinarReviewContext?.(),
          target: { frameIds: [0], tabId },
        }).catch(() => []);
        if (typeof context?.result?.url === "string" && context.result.url) senderUrl = context.result.url;
        if (typeof context?.result?.workspaceView === "string" && context.result.workspaceView) workspaceView = context.result.workspaceView;
        if (!senderUrl) senderUrl = typeof sender.tab?.url === "string" ? sender.tab.url : null;
      }
      if (!senderUrl) {
        sendResponse({ ok: false });
        return;
      }
      const settings = await getSettings();
      const pageUrl = globalThis.__pinarPrivacy.sanitizeUrl(
        senderUrl,
        globalThis.__pinarPrivacy.parseExtraKeys(settings.sensitiveQueryKeys),
      ).url;
      const pins = restoreEntriesForPage(draft, { pageUrl, workspaceView, framePath });
      sendResponse({ ok: true, pins, requestId });
    })().catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "ui:messages") {
    uiMessagesState()
      .then((state) => sendResponse({ ...state, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "batch:start") {
    sendResponse({ ok: false, error: "Sessions start automatically with the first pin" });
    return false;
  }

  if (message.type === "batch:finish") {
    concludeReview()
      .then((result) => sendResponse({ ...result, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "batch:cancel") {
    cancelReview()
      .then((result) => sendResponse({ ...result, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "destination:set") {
    setCaptureDestination(message.collectionId)
      .then((context) => sendResponse({ ...context, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "preferences:get") {
    getDeliveryPreferences()
      .then((prefs) => sendResponse({ ...prefs, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "preferences:set") {
    setDeliveryPreferences(deliveryPatchFromMessage(message))
      .then((prefs) => sendResponse({ ...prefs, ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "pins:sync") {
    const tabId = sender.tab?.id;
    const frameId = sender.frameId ?? 0;
    if (tabId == null) {
      sendResponse({ ok: false, error: "missing tab" });
      return false;
    }
    const existing = tabPins.get(tabId) ?? [];
    const next = normalizePins([
      ...existing.filter((pin) => pin.frameId !== frameId),
      ...(message.pins ?? []).map((pin) => ({ ...pin, frameId })),
    ]);
    tabPins.set(tabId, next);
    if (message.persist) {
      persistReviewPins(message, sender, next.filter((pin) => pin.frameId === frameId))
        .then(() => sendResponse({ ok: true, pins: next }))
        .catch((error) => { reportReviewError(error); sendResponse({ ok: false, pins: next, error: String(error.message || error), reasonKey: reviewErrorKey(error?.message) }); });
      return true;
    }
    sendResponse({ ok: true, pins: next });
    return false;
  }

  if (message.type === "pins:list") {
    sendResponse({ ok: true, pins: normalizePins(tabPins.get(sender.tab?.id) ?? []) });
    return false;
  }

  if (message.type === "pins:refresh") {
    const tabId = sender.tab?.id;
    if (tabId == null) {
      sendResponse({ error: "missing tab", ok: false });
      return false;
    }
    const frameIds = pinFrameIds(tabPins.get(tabId));
    if (frameIds.length === 0) {
      sendResponse({ ok: true });
      return false;
    }
    Promise.all(frameIds.map((frameId) => chrome.scripting.executeScript({
      func: () => globalThis.__pinarSyncPins?.(),
      target: { frameIds: [frameId], tabId },
    })))
      .then((results) => {
        const synced = results.every(([result]) => result?.result === true);
        sendResponse(synced
          ? { ok: true }
          : { error: "pin positions could not be refreshed", ok: false });
      })
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "pins:clear") {
    if (sender.tab?.id != null) tabPins.delete(sender.tab.id);
    sendResponse({ ok: true, pins: [] });
    return false;
  }

  if (message.type === "overlays:hidden") {
    const tabId = sender.tab?.id;
    if (tabId == null) {
      sendResponse({ ok: false });
      return false;
    }
    chrome.scripting
      .executeScript({
        args: [message.hidden === true],
        func: (hidden) => {
          globalThis.__pinarSetHidden?.(hidden);
        },
        target: { allFrames: true, tabId },
      })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "recorder:start") {
    const tabId = sender.tab?.id;
    if (tabId == null) {
      sendResponse({ error: "missing tab", ok: false });
      return false;
    }
    tabRecordings.set(tabId, createRecording());
    sendResponse({ ok: true, ...recordingStatus(tabRecordings.get(tabId)) });
    return false;
  }

  if (message.type === "recorder:status") {
    sendResponse({ ok: true, ...recordingStatus(tabRecordings.get(sender.tab?.id)) });
    return false;
  }

  if (message.type === "recorder:cancel") {
    if (sender.tab?.id != null) tabRecordings.delete(sender.tab.id);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "recorder:finish") {
    const reproduction = finishRecording(tabRecordings.get(sender.tab?.id));
    sendResponse({ ok: true, reproduction });
    return false;
  }

  if (message.type === "recorder:step") {
    const tabId = sender.tab?.id;
    const recording = tabRecordings.get(tabId);
    if (!recording) {
      sendResponse({ error: "not recording", ok: false });
      return false;
    }
    const step = appendStep(recording, message.step);
    if (step && wantsThumbnail(recording, step) && sender.tab?.windowId != null) {
      recordingThumbnail(sender.tab.windowId)
        .then((thumbnail) => attachThumbnail(step, thumbnail))
        .catch(() => null)
        .finally(() => sendResponse({ ok: true, ...recordingStatus(recording) }));
      return true;
    }
    sendResponse({ ok: true, ...recordingStatus(recording) });
    return false;
  }

  if (message.type === "session:end") {
    const plan = planSessionEnd(sender.tab?.id);
    if (!plan.ok) {
      sendResponse({ ok: false, error: plan.error });
      return false;
    }
    if (plan.clearPins) {
      endTabPins(tabPins, plan.tabId);
      tabRecordings.delete(plan.tabId);
    }
    chrome.scripting
      .executeScript({
        func: () => {
          globalThis.__pinarDismiss?.();
        },
        target: { allFrames: true, tabId: plan.tabId },
      })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "capture") {
    const windowId = sender.tab?.windowId;
    const tabId = sender.tab?.id;
    const pins = message.pins ?? [];
    if (tabId == null) {
      sendResponse({ error: "missing tab", ok: false });
      return false;
    }
    captureTabBundle(tabId, windowId, pins, message.maskRegions)
      .then(sendResponse)
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  if (message.type === "clipboard") {
    copyBundle(message, sender.tab?.id)
      .then(sendResponse)
      .catch((error) => sendResponse({ error: String(error), ok: false }));
    return true;
  }

  return false;
});

async function getSettings() {
  let settings;
  try {
    settings = await chrome.storage.sync.get({
      cloudUrl: "https://pinar.dev",
      copyOnFinishBatch: "prompt",
      copyViewerContent: false,
      enableHistory: true,
      handoffMode: "compact",
      includeScreenshot: true,
      includeViewer: true,
      language: "",
      sensitiveQueryKeys: "",
      storageMode: "local",
      voicePostProcessing: false,
    });
  } catch {
    settings = {
      cloudUrl: "https://pinar.dev",
      copyOnFinishBatch: "prompt",
      copyViewerContent: false,
      enableHistory: true,
      handoffMode: "compact",
      includeScreenshot: true,
      includeViewer: true,
      language: "",
      sensitiveQueryKeys: "",
      storageMode: "local",
      voicePostProcessing: false,
    };
  }

  const cloudUrl = resolveCloudUrl(chrome.runtime.getManifest(), settings.cloudUrl);
  if (settings.cloudUrl !== cloudUrl) {
    settings.cloudUrl = cloudUrl;
    try {
      chrome.storage.sync.set({ cloudUrl });
    } catch {}
  }

  return settings;
}

const SUPPORTED_PREF_LANGUAGES = new Set(["de", "en", "es", "fr", "ja", "pt", "zh"]);

function booleanPref(value, fallback) {
  if (typeof value === "boolean") return value;
  if (value === 0 || value === "0" || value === "false") return false;
  if (value === 1 || value === "1" || value === "true") return true;
  return fallback;
}

function parseCaptureDestinationPref(value) {
  if (value === null) return null;
  if (typeof value !== "object") return undefined;
  if (typeof value.projectId !== "string" || typeof value.collectionId !== "string") return undefined;
  if (!value.projectId || !value.collectionId) return undefined;
  return { collectionId: value.collectionId, projectId: value.projectId };
}

function localDeliveryPreferences(settings) {
  return {
    autoCaptureDestination: false,
    captureDestination: null,
    copyOnFinishBatch: settings.copyOnFinishBatch === "off" || settings.copyOnFinishBatch === "link" || settings.copyOnFinishBatch === "prompt"
      ? settings.copyOnFinishBatch
      : "prompt",
    copyViewerContent: settings.copyViewerContent === true,
    handoffMode: settings.handoffMode === "full" ? "full" : "compact",
    includeScreenshot: settings.includeScreenshot !== false,
    includeViewer: settings.includeViewer !== false,
    language: SUPPORTED_PREF_LANGUAGES.has(settings.language) ? settings.language : null,
    sensitiveQueryKeys: typeof settings.sensitiveQueryKeys === "string" ? settings.sensitiveQueryKeys.slice(0, 2000) : "",
    voicePostProcessing: settings.voicePostProcessing === true,
  };
}

function mergeDeliveryPreferencesPatch(current, patch) {
  if (!patch || typeof patch !== "object") return current;
  const captureDestination = "captureDestination" in patch
    ? parseCaptureDestinationPref(patch.captureDestination)
    : current.captureDestination;
  return {
    autoCaptureDestination: "autoCaptureDestination" in patch
      ? booleanPref(patch.autoCaptureDestination, current.autoCaptureDestination)
      : current.autoCaptureDestination,
    captureDestination: captureDestination === undefined ? current.captureDestination : captureDestination,
    copyOnFinishBatch: "copyOnFinishBatch" in patch
      ? (patch.copyOnFinishBatch === "off" || patch.copyOnFinishBatch === "link" || patch.copyOnFinishBatch === "prompt"
        ? patch.copyOnFinishBatch
        : current.copyOnFinishBatch)
      : current.copyOnFinishBatch,
    copyViewerContent: "copyViewerContent" in patch
      ? booleanPref(patch.copyViewerContent, current.copyViewerContent)
      : current.copyViewerContent,
    handoffMode: "handoffMode" in patch
      ? (patch.handoffMode === "full" || patch.handoffMode === "compact" ? patch.handoffMode : current.handoffMode)
      : current.handoffMode,
    includeScreenshot: "includeScreenshot" in patch
      ? booleanPref(patch.includeScreenshot, current.includeScreenshot)
      : current.includeScreenshot,
    includeViewer: "includeViewer" in patch
      ? booleanPref(patch.includeViewer, current.includeViewer)
      : current.includeViewer,
    language: "language" in patch
      ? (patch.language === null ? null : (SUPPORTED_PREF_LANGUAGES.has(patch.language) ? patch.language : current.language))
      : current.language,
    sensitiveQueryKeys: "sensitiveQueryKeys" in patch
      ? (typeof patch.sensitiveQueryKeys === "string" ? patch.sensitiveQueryKeys.slice(0, 2000) : current.sensitiveQueryKeys)
      : current.sensitiveQueryKeys,
    voicePostProcessing: "voicePostProcessing" in patch
      ? booleanPref(patch.voicePostProcessing, current.voicePostProcessing)
      : current.voicePostProcessing,
  };
}

function deliveryPatchFromMessage(message) {
  const patch = {};
  if ("captureDestination" in message) {
    const destination = parseCaptureDestinationPref(message.captureDestination);
    if (destination !== undefined) patch.captureDestination = destination;
  }
  if ("copyOnFinishBatch" in message) {
    patch.copyOnFinishBatch = message.copyOnFinishBatch === "off" || message.copyOnFinishBatch === "link" || message.copyOnFinishBatch === "prompt"
      ? message.copyOnFinishBatch
      : "prompt";
  }
  if ("copyViewerContent" in message) patch.copyViewerContent = message.copyViewerContent === true;
  if ("handoffMode" in message) patch.handoffMode = message.handoffMode === "full" ? "full" : "compact";
  if ("includeScreenshot" in message) patch.includeScreenshot = message.includeScreenshot !== false;
  if ("includeViewer" in message) patch.includeViewer = message.includeViewer !== false;
  if ("language" in message) {
    patch.language = message.language === null
      ? null
      : (SUPPORTED_PREF_LANGUAGES.has(message.language) ? message.language : undefined);
    if (patch.language === undefined) delete patch.language;
  }
  if ("sensitiveQueryKeys" in message) {
    patch.sensitiveQueryKeys = typeof message.sensitiveQueryKeys === "string" ? message.sensitiveQueryKeys.slice(0, 2000) : "";
  }
  if ("voicePostProcessing" in message) patch.voicePostProcessing = message.voicePostProcessing === true;
  return patch;
}

async function preferencesFetch(settings, init = {}) {
  if (settings.storageMode === "cloud") {
    return remoteFetch(cloudEndpoint(settings), "/api/preferences", init);
  }
  const base = await findShotBase();
  if (!base) return null;
  return localFetch(base, "/api/preferences", init);
}

async function fetchDeliveryPreferences(settings) {
  try {
    const response = await preferencesFetch(settings);
    if (!response) return null;
    const body = await responseBody(response);
    if (!response.ok || typeof body.includeScreenshot !== "boolean") return null;
    return mergeDeliveryPreferencesPatch(localDeliveryPreferences(settings), body);
  } catch {
    return null;
  }
}

async function cacheDeliveryPreferences(preferences, settings) {
  const syncPatch = {
    copyOnFinishBatch: preferences.copyOnFinishBatch,
    copyViewerContent: preferences.copyViewerContent,
    handoffMode: preferences.handoffMode,
    includeScreenshot: preferences.includeScreenshot,
    includeViewer: preferences.includeViewer,
    sensitiveQueryKeys: preferences.sensitiveQueryKeys,
    voicePostProcessing: preferences.voicePostProcessing,
  };
  if (preferences.language) syncPatch.language = preferences.language;
  try {
    await chrome.storage.sync.set(syncPatch);
  } catch {
    /* ignore cache write */
  }
  if (!preferences.captureDestination) return;
  const resolved = settings || await getSettings();
  const localBase = resolved.storageMode === "cloud" ? "" : (await findShotBase() || "");
  await storeDestination(resolved, localBase, preferences.captureDestination);
}

async function getDeliveryPreferences() {
  const settings = await getSettings();
  const local = localDeliveryPreferences(settings);
  const remote = await fetchDeliveryPreferences(settings);
  if (!remote) return local;
  await cacheDeliveryPreferences(remote, settings);
  return remote;
}

async function setDeliveryPreferences(preferences) {
  const settings = await getSettings();
  const response = await preferencesFetch(settings, {
    body: JSON.stringify(preferences),
    headers: { "content-type": "application/json" },
    method: "PATCH",
  });
  if (!response) throw new Error("Local Pinar server is not running");
  const body = await responseBody(response);
  if (!response.ok || typeof body.includeScreenshot !== "boolean") {
    throw new Error(body.error || "Unable to save preferences");
  }
  const next = mergeDeliveryPreferencesPatch(localDeliveryPreferences(settings), body);
  await cacheDeliveryPreferences(next, settings);
  return next;
}

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-";
function generateNanoId(size = 12) {
  const bytes = new Uint8Array(size);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < size; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let id = "";
  for (let i = 0; i < size; i++) id += ALPHABET[bytes[i] & 63];
  return id;
}

async function reportCopyProgress(tabId, progress) {
  if (tabId == null) return;
  await chrome.tabs.sendMessage(tabId, { progress, type: "copy:progress" }).catch(() => null);
}

export async function copyBundle(message, tabId) {
  const id = message.captureId || generateNanoId(12);
  const settings = await getSettings();
  const remotePrefs = await fetchDeliveryPreferences(settings);
  if (remotePrefs) await cacheDeliveryPreferences(remotePrefs, settings);
  const includeScreenshot = remotePrefs?.includeScreenshot ?? settings.includeScreenshot !== false;
  const includeViewer = remotePrefs?.includeViewer ?? settings.includeViewer !== false;
  const copyViewerContent = remotePrefs?.copyViewerContent ?? settings.copyViewerContent === true;
  const handoffMode = remotePrefs?.handoffMode ?? (settings.handoffMode === "full" ? "full" : "compact");
  const privacyApi = globalThis.__pinarPrivacy;
  if (!privacyApi) throw new Error("privacy sanitizer is unavailable");
  const extraQueryKeys = privacyApi.parseExtraKeys(remotePrefs?.sensitiveQueryKeys ?? settings.sensitiveQueryKeys);
  const sanitized = privacyApi.sanitizeCapture({
    fields: message.fields,
    page: message.page,
    pins: message.pins ?? [],
    reproduction: message.reproduction,
    unevaluated: message.privacy?.unevaluated === true,
    warnings: message.warnings,
  }, { extraQueryKeys });
  const pins = sanitized.pins;
  const page = sanitized.page;
  const reproduction = sanitized.reproduction || undefined;
  const privacy = sanitized.privacy;
  const warnings = [...(sanitized.warnings || [])];
  const activeBatch = await readBatch();
  const destination = await getCaptureDestinationContext(settings)
    .then((context) => context.destination)
    .catch(() => null);

  // History can only be declined for the remote server; local captures always persist on-device.
  const plan = planCapturePersistence({
    enableHistory: settings.enableHistory,
    hasShot: Boolean(message.shot),
    includeScreenshot,
    storageMode: settings.storageMode,
  });
  const language = getBestLanguage(remotePrefs?.language ?? settings.language);

  async function publishClipboard(shot, viewerUrl, viewerContent = null) {
    const uniqueWarnings = [...new Set(warnings)];
    const payload = formatClipboardPayload({
      captureId: id,
      createdAt: message.createdAt,
      handoffMode,
      includeScreenshot,
      messages: translations[language],
      page,
      pins,
      privacy,
      reproduction,
      schemaVersion: message.schemaVersion || 1,
      shot,
      viewerContent,
      viewerUrl,
      viewport: message.viewport,
      warnings: uniqueWarnings,
    });
    const degraded = uniqueWarnings.some((warning) => (
      warning === "screenshot_missing" || warning === "helper_unavailable" || warning === "viewer_unavailable"
      || warning === "viewer_content_unavailable"
    ));
    try {
      await ensureOffscreen();
      const written = await chrome.runtime.sendMessage({
        html: payload.html,
        plain: payload.plain,
        type: "clipboard:write",
      });
      if (!written?.ok) throw new Error(written?.error || "clipboard write failed");
      return { degraded, ok: true, payload, uniqueWarnings };
    } catch (error) {
      return { degraded, error: String(error), ok: false, payload, uniqueWarnings };
    }
  }

  // Compact/full handoffs go on the clipboard first so paste is ready while
  // the helper stores the screenshot. Markdown-only handoffs must remain
  // exclusive: do not leave Visual Context behind if fetching or writing the
  // saved Markdown later fails.
  let published = copyViewerContent ? null : await publishClipboard(null, null);
  await reportCopyProgress(tabId, 0.86);

  let savedResult = null;
  if (plan.persist) {
    savedResult = await saveShot(
      message.shot,
      id,
      page,
      pins,
      settings,
      destination?.collectionId,
      privacy,
      warnings,
      includeScreenshot,
      activeBatch,
      reproduction,
    );
    if (!savedResult) warnings.push("helper_unavailable");
  } else if (plan.warnScreenshotMissing) {
    warnings.push("screenshot_missing");
  }
  if (activeBatch) {
    const updated = savedResult
      ? addCapture(activeBatch, { captureId: id, title: page?.title, url: page?.url })
      : markFailed(activeBatch, id, warnings.at(-1) || "not_saved");
    await writeBatch(updated);
    await syncBatchSurfaces();
  }

  const shot = includeScreenshot ? (savedResult?.path || null) : null;
  const viewerUrl = (includeViewer && savedResult?.viewerUrl) ? savedResult.viewerUrl : null;
  if (plan.historyAllowed && includeViewer && !viewerUrl) warnings.push("viewer_unavailable");
  let viewerContent = null;
  if (copyViewerContent) {
    if (!includeViewer || !savedResult) {
      return {
        degraded: true,
        error: "viewer_content_unavailable",
        ok: false,
        warning: "viewer_content_unavailable",
        warnings: [...new Set([...warnings, "viewer_content_unavailable"])],
      };
    }
    try {
      viewerContent = await fetchSavedViewerMarkdown(settings, id);
    } catch (error) {
      return {
        degraded: true,
        error: String(error),
        ok: false,
        warning: "viewer_content_unavailable",
        warnings: [...new Set([...warnings, "viewer_content_unavailable"])],
      };
    }
  }
  await reportCopyProgress(tabId, 0.94);
  const final = await publishClipboard(shot, viewerUrl, viewerContent);
  if (copyViewerContent || final.ok || !published?.ok) published = final;

  if (published.ok) {
    return {
      degraded: published.degraded,
      ok: true,
      warning: published.uniqueWarnings[0] || null,
      warnings: published.uniqueWarnings,
    };
  }
  return {
    degraded: published.degraded,
    error: published.error,
    ok: false,
    plain: published.payload.plain,
    warning: published.uniqueWarnings[0] || null,
    warnings: published.uniqueWarnings,
  };
}

async function ensureOffscreen() {
  try {
    const existing = await chrome.runtime.getContexts?.({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
    });
    if (existing?.some((ctx) => ctx.documentUrl?.includes("offscreen.html"))) return;
  } catch {
    /* getContexts is missing on older Chrome */
  }
  try {
    await chrome.offscreen.createDocument({
      justification: "Write visual feedback to the clipboard",
      reasons: ["CLIPBOARD"],
      url: "offscreen.html",
    });
  } catch (error) {
    if (!/already exists|Only a single offscreen/i.test(String(error))) throw error;
  }
}

// Markdown is not HTML. Offering it as `text/html` would let a contenteditable
// composer pick that flavor, collapse the newlines and swallow anything shaped
// like a tag, so this path publishes `text/plain` alone.
async function ensureContentOnActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (!tab?.id || !canInjectInto(tab.url)) return;
  // content.js no longer toggles on reinjection. Probe first so a finish toast
  // does not replace a live session, and seed this tab's intent when it is missing.
  const [probe] = await chrome.scripting.executeScript({
    func: () => Boolean(globalThis.__pinarToggle),
    target: { frameIds: [0], tabId: tab.id },
  }).catch(() => []);
  if (probe?.result) return;
  await prepareInitialToolbarVisibility(tab.id, await toolbarVisibleForTab(tab.id));
  await installEvidenceHook(tab.id, false);
  await chrome.scripting.executeScript({
    files: CONTENT_INJECTION_FILES,
    target: { allFrames: false, tabId: tab.id },
  }).catch(() => null);
}

async function writeClipboardPlain(text) {
  await ensureOffscreen();
  const written = await chrome.runtime.sendMessage({
    plain: text,
    type: "clipboard:write",
  });
  if (!written?.ok) throw new Error(written?.error || "clipboard write failed");
}

async function runInTopFrame(tabId, func, args = []) {
  const [injection] = await chrome.scripting.executeScript({
    args,
    func,
    target: { frameIds: [0], tabId },
  });
  return injection?.result;
}

async function captureMetrics(tabId) {
  return runInTopFrame(tabId, () => globalThis.__pinarCaptureMetrics?.());
}

async function prepareCapture(tabId, scrollY) {
  return runInTopFrame(
    tabId,
    (targetY) => globalThis.__pinarPrepareCapture?.(targetY),
    [scrollY],
  );
}

async function scrollCapture(tabId, scrollY) {
  return runInTopFrame(
    tabId,
    (targetY) => globalThis.__pinarScrollCapture?.(targetY),
    [scrollY],
  );
}

async function restoreCapture(tabId) {
  return runInTopFrame(tabId, () => globalThis.__pinarRestoreCapture?.());
}

function wait(delay) {
  return new Promise((resolve) => setTimeout(resolve, delay));
}

async function dataUrlBitmap(dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  return createImageBitmap(blob);
}

async function renderCaptureFrames(frames, pins, metrics, maskRegions = []) {
  const bitmaps = await Promise.all(frames.map((frame) => dataUrlBitmap(frame.dataUrl)));
  try {
    const first = bitmaps[0];
    const dpr = first.width / metrics.viewportWidth;
    const captureStart = Math.min(...frames.map((frame) => frame.scrollY));
    const captureEnd = Math.min(
      metrics.documentHeight,
      Math.max(...frames.map((frame) => frame.scrollY + metrics.viewportHeight)),
    );
    const canvas = new OffscreenCanvas(
      first.width,
      Math.max(1, Math.round((captureEnd - captureStart) * dpr)),
    );
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Unable to compose full-page screenshot");

    frames.forEach((frame, index) => {
      const bitmap = bitmaps[index];
      const intersectionStart = Math.max(captureStart, frame.scrollY);
      const intersectionEnd = Math.min(captureEnd, frame.scrollY + metrics.viewportHeight);
      const sourceY = Math.round((intersectionStart - frame.scrollY) * dpr);
      const targetY = Math.round((intersectionStart - captureStart) * dpr);
      const height = Math.max(1, Math.round((intersectionEnd - intersectionStart) * dpr));
      ctx.drawImage(bitmap, 0, sourceY, bitmap.width, height, 0, targetY, first.width, height);
    });

    const origin = { x: 0, y: captureStart };
    const shiftedPins = shiftPinsToCapture(pins, origin);
    const shiftedMasks = shiftMaskRegions(maskRegions, origin);
    const crop = await renderPinsCrop(canvas, shiftedPins, dpr, shiftedMasks);
    return { ok: true, shot: crop ? await blobToDataUrl(crop) : null };
  } finally {
    bitmaps.forEach((bitmap) => bitmap.close());
  }
}

async function revealTopOverlay(tabId) {
  await chrome.scripting.executeScript({
    func: () => { globalThis.__pinarSetHidden?.(false); },
    target: { allFrames: true, tabId },
  }).catch(() => null);
}

async function captureTabBundle(tabId, windowId, pins, maskRegions = []) {
  const metrics = await captureMetrics(tabId);
  if (!metrics) throw new Error("Unable to read page dimensions");
  const plan = planFullPageCapture(pins, metrics);
  const frames = [];

  // One tile at the current scroll position - the common case - needs none of
  // the full-page machinery: no fixed-to-absolute rewrite of the page, no
  // scrolling. The host still has to leave the composited frame before the shutter.
  const currentY = metrics.originalScroll?.y ?? 0;
  let revealed = false;
  const reveal = async () => {
    if (revealed) return;
    revealed = true;
    await revealTopOverlay(tabId);
  };
  try {
    await concealPinarForCapture(tabId);
    if (plan.scrollYs.length === 1 && Math.abs(plan.scrollYs[0] - currentY) < 1) {
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
      await reveal();
      return renderCaptureFrames([{ dataUrl, scrollY: currentY }], pins, metrics, maskRegions);
    }
    await prepareCapture(tabId, plan.scrollYs[0]);
    for (let index = 0; index < plan.scrollYs.length; index += 1) {
      if (index > 0) await wait(CAPTURE_TILE_DELAY_MS);
      const actualScroll = await scrollCapture(tabId, plan.scrollYs[index]);
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
      frames.push({ dataUrl, scrollY: actualScroll?.y ?? plan.scrollYs[index] });
    }
    // The shutter is closed: only the pixels needed the overlay out of the
    // frame. Badges, masks and the scroll restore that follow can run with the
    // status back on screen, which is most of the perceived gap.
    await reveal();
    return await renderCaptureFrames(frames, pins, metrics, maskRegions);
  } finally {
    await reveal();
    await restoreCapture(tabId).catch(() => {});
  }
}

function parsePort(body) {
  const text = String(body);
  const match = text.match(/http:\/\/127\.0\.0\.1:(\d+)/);
  return match ? Number(match[1]) : null;
}

async function findShotBase() {
  const found = await Promise.all(
    pinarPorts().map(async (port) => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`);
        const body = await response.json();
        if (response.ok && body.ok === true && body.service === "pinar") return port;
      } catch {
        /* port empty or not Pinar */
      }
      return null;
    }),
  );
  const bases = found.filter((port) => port != null).map((port) => `http://127.0.0.1:${port}`);
  // Read trust only after the health checks: a capability accepted while they
  // were pending must count. The trusted base outlives its token and the
  // service worker, so a 401, a failed renewal or a restart cannot reopen
  // first-contact discovery.
  const trustedBase = await trustedLocalBase();
  // Preserve first-contact discovery until a helper has supplied a capability.
  if (!trustedBase) return bases[0] || null;
  if (bases.includes(trustedBase)) return trustedBase;
  // A health response alone cannot replace a helper we have already paired with.
  for (const base of bases) {
    try {
      await getLocalCapability(base, true);
      return base;
    } catch {
      /* Candidate did not supply a valid capability; keep looking. */
    }
  }
  return null;
}

function cloudEndpoint(settings) {
  return resolveCloudUrl(chrome.runtime.getManifest(), settings.cloudUrl);
}

function cloudFetch(url, init = {}) {
  // Chrome attaches the pinar.dev website cookie to extension requests. The
  // bearer is the extension credential; omit cookies so a stale session cannot
  // be selected ahead of it by an older server.
  return fetch(url, { ...init, credentials: "omit" });
}

async function storeDestination(settings, localBase, destination) {
  if (!destination) return;
  const key = destinationKey(settings, localBase);
  const stored = await chrome.storage.local.get({ captureDestinations: {} });
  await chrome.storage.local.set({
    captureDestinations: { ...stored.captureDestinations, [key]: destination },
  });
}

// `base` is the last port that supplied a valid capability. It is replaced
// only when another port supplies one; invalidating the token keeps it.
let localCapabilityCache = { base: "", token: "" };

// The trusted base (never the token) survives service worker restarts in
// session storage, which content scripts cannot read or write by default.
const TRUSTED_LOCAL_BASE_KEY = "trustedLocalBase";

async function trustedLocalBase() {
  if (localCapabilityCache.base) return localCapabilityCache.base;
  let stored = "";
  try {
    const value = await chrome.storage.session.get({ [TRUSTED_LOCAL_BASE_KEY]: "" });
    stored = value[TRUSTED_LOCAL_BASE_KEY];
  } catch {
    /* No session storage: behave as a first contact. */
  }
  const valid = pinarPorts().some((port) => stored === `http://127.0.0.1:${port}`);
  // A capability accepted while storage was being read takes precedence.
  if (valid && !localCapabilityCache.base) localCapabilityCache = { base: stored, token: "" };
  return localCapabilityCache.base;
}

async function getLocalCapability(base, forceRefresh = false) {
  if (!forceRefresh && localCapabilityCache.base === base && localCapabilityCache.token) {
    return localCapabilityCache.token;
  }
  const response = await fetch(`${base}/api/local/capability`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.token !== "string" || !body.token) {
    throw new Error("Local Pinar server is not running");
  }
  localCapabilityCache = { base, token: body.token };
  try {
    await chrome.storage.session.set({ [TRUSTED_LOCAL_BASE_KEY]: base });
  } catch {
    /* The in-memory trust still applies until the worker restarts. */
  }
  return body.token;
}

async function localFetch(base, path, init = {}) {
  const send = async (forceRefresh = false) => {
    const token = await getLocalCapability(base, forceRefresh);
    return fetch(`${base}${path}`, {
      ...init,
      headers: {
        ...(init.headers || {}),
        "x-pinar-capability": token,
      },
    });
  };
  let response = await send();
  if (response.status === 401) {
    localCapabilityCache = { base: localCapabilityCache.base, token: "" };
    response = await send(true);
  }
  return response;
}

// Last positive answer from the local AI availability check, kept in the
// service worker memory. A negative or unknown answer is never cached: the
// next check must re-ask the server so the microphone lights up as soon as
// the user configures a transcription model. A local transcription failure
// that proves the AI or the helper is down, and a storage mode change,
// drop the cached answer.
let localAiPositivelyConfigured = false;

// Local transcription failures that prove the AI is down. Other failures
// (network, invalid audio) must not drop the cached answer.
const LOCAL_AI_DOWN_CODES = new Set(["ai_auth_failed", "ai_endpoint_unavailable", "ai_timeout", "ai_unavailable"]);

// Local AI status for the voice availability check. A network failure or a
// non-OK response means the status is unknown (null), not "not configured".
// The light status route never reads the OS credential store; the settings
// route (which does) is a one-shot fallback for servers that predate it.
async function localAiAvailability() {
  if (localAiPositivelyConfigured) return { configured: true };
  try {
    const base = await findShotBase();
    if (!base) return null;
    let response = await localFetch(base, "/api/ai/status");
    if (response.status === 404) response = await localFetch(base, "/api/ai/settings");
    const body = await responseBody(response);
    if (!response.ok) return null;
    const configured = typeof body.voiceReady === "boolean"
      ? body.voiceReady
      : body.mode !== "disabled"
        && typeof body.transcriptionModel === "string"
        && body.transcriptionModel.trim() !== "";
    if (configured) localAiPositivelyConfigured = true;
    return { configured };
  } catch {
    return null;
  }
}

async function fetchSavedViewerMarkdown(settings, captureId) {
  const path = `/v/${encodeURIComponent(captureId)}.md`;
  const response = settings.storageMode === "cloud"
    ? await remoteFetch(cloudEndpoint(settings), path, { cache: "no-store", redirect: "error" })
    : await (async () => {
      const base = await findShotBase();
      if (!base) throw new Error("helper_unavailable");
      return localFetch(base, path, { cache: "no-store", redirect: "error" });
    })();
  if (!response.ok) throw new Error(`viewer_content_${response.status}`);
  const result = await readOptionalViewerMarkdown(response, MAX_VIEWER_MARKDOWN_BYTES);
  if (result.warning) throw new Error(result.warning);
  return result.content;
}

async function fetchDestinationTree(settings, localBase) {
  if (settings.storageMode === "cloud") {
    const endpoint = cloudEndpoint(settings);
    const response = await remoteFetch(endpoint, "/api/project-tree");
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.tree) throw new Error(body.error || "Remote destinations are unavailable");
    return body.tree;
  }
  if (!localBase) throw new Error("Local Pinar server is not running");
  const response = await localFetch(localBase, "/api/project-tree");
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.tree) throw new Error(body.error || "Local destinations are unavailable");
  return body.tree;
}

async function getCaptureDestinationContext(providedSettings) {
  const settings = providedSettings || await getSettings();
  const localBase = settings.storageMode === "cloud" ? "" : await findShotBase();
  const key = destinationKey(settings, localBase || "");
  // The server owns the destination; a choice made in the workspace dialog
  // must win over whatever this browser cached. Unreachable server: keep the
  // cache, same as every other preference.
  await getDeliveryPreferences().catch(() => null);
  const tree = await fetchDestinationTree(settings, localBase);
  const stored = await chrome.storage.local.get({ captureDestinations: {} });
  const destination = resolveDestinationPreference(tree, stored.captureDestinations[key]);
  if (!destination) throw new Error("No capture destination is available");
  await storeDestination(settings, localBase, destination);
  const messages = translations[getBestLanguage(settings.language)];
  return {
    destination,
    key,
    labels: {
      captureDestination: messages.capture_destination_label,
      collection: messages.collection_label,
      destinationUnavailable: messages.destination_unavailable,
      project: messages.project_label,
    },
    tree,
  };
}

async function setCaptureDestination(collectionId) {
  const context = await getCaptureDestinationContext();
  const destination = collectionDestination(context.tree, collectionId);
  if (!destination) throw new Error("Capture destination no longer exists");
  const settings = await getSettings();
  const localBase = settings.storageMode === "cloud" ? "" : await findShotBase();
  await storeDestination(settings, localBase, destination);
  try {
    await setDeliveryPreferences({ captureDestination: destination });
  } catch {
    /* Local destination already saved. */
  }
  return { ...context, destination };
}

async function remoteFetch(endpoint, path, init = {}) {
  const storage = remoteProfileStorage(chrome.storage.local, endpoint);
  const deviceToken = await getDeviceToken(storage);
  if (!deviceToken) throw new Error("Sign in with email before using Pinar Cloud");
  const response = await cloudFetch(`${endpoint}${path}`, {
    ...init,
    headers: {
      ...deviceAuthHeaders(deviceToken),
      ...(init.headers || {}),
    },
  });
  if (response.status === 401) await clearDeviceToken(storage);
  return response;
}

function audioBlobFromDataUrl(value) {
  const match = typeof value === "string" ? value.match(/^data:((?:audio|video)\/[a-z0-9.+-]+(?:;[^,]*)?);base64,([A-Za-z0-9+/=]+)$/i) : null;
  if (!match) throw new Error("Invalid voice recording");
  const mimeType = match[1].split(";", 1)[0].toLowerCase();
  const binary = atob(match[2]);
  if (!binary.length || binary.length > 5 * 1024 * 1024) throw new Error("Voice recording is empty or too large");
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mimeType });
}

async function transcribeVoiceComment(message) {
  const settings = await getSettings();
  const durationSeconds = Number(message.durationSeconds);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 120) {
    throw new Error("Voice recording must be between 1 and 120 seconds");
  }
  const audio = audioBlobFromDataUrl(message.audioDataUrl);
  const form = new FormData();
  form.set("audio", audio, `pin.${audio.type.includes("ogg") ? "ogg" : audio.type.includes("mp4") ? "m4a" : "webm"}`);
  form.set("durationSeconds", String(durationSeconds));
  form.set("language", getBestLanguage(settings.language));
  form.set("requestId", typeof message.requestId === "string" ? message.requestId : "");
  // F5/S4b: useCredits takes this one voice request over the Pinar gateway
  // (the "use Pinar credits" action after a BYOK failure); only the requested
  // send gets the field.
  if (message.useCredits === true) form.set("useCredits", "true");
  try {
    const response = settings.storageMode === "cloud"
      ? await remoteFetch(cloudEndpoint(settings), "/api/ai/voice-pin", { body: form, method: "POST" })
      : await (async () => {
        const base = await findShotBase();
        if (!base) throw new Error("helper_unavailable");
        return localFetch(base, "/api/ai/voice-pin", { body: form, method: "POST" });
      })();
    const body = await responseBody(response);
    if (!response.ok || !body.result) {
      const error = new Error(body.error || "Voice transcription failed");
      error.code = typeof body.code === "string" ? body.code : "voice_transcription_failed";
      error.status = response.status;
      // F5/S4b: the BYOK failure keeps the Cloud's cause classification
      // (which of the user's own endpoint problems hit) and whether Pinar
      // credits can take the request over; the overlay speaks from these.
      if (error.code === "byok_error") {
        error.canUseCredits = body.canUseCredits === true;
        if (typeof body.cause === "string") error.cause = body.cause;
        const retryAfter = Number(body.retryAfter);
        if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = retryAfter;
      }
      throw error;
    }
    return body.result;
  } catch (error) {
    // A local failure that proves the AI or the helper is down drops the
    // positive availability cache; the next check re-asks the local server.
    if (settings.storageMode === "local"
      && (error?.message === "helper_unavailable" || LOCAL_AI_DOWN_CODES.has(error?.code))) {
      localAiPositivelyConfigured = false;
    }
    throw error;
  }
}

async function responseBody(response) {
  return response.json().catch(() => ({}));
}

const BATCH_STORAGE_KEY = "captureBatch";

// Session storage, not memory: the service worker hibernates between captures.
async function readBatch() {
  const stored = await chrome.storage.session.get({ [BATCH_STORAGE_KEY]: null });
  return stored[BATCH_STORAGE_KEY] || null;
}

async function writeBatch(batch) {
  if (batch) await chrome.storage.session.set({ [BATCH_STORAGE_KEY]: batch });
  else await chrome.storage.session.remove(BATCH_STORAGE_KEY);
  return batch;
}

async function finishBatch({ copy = true } = {}) {
  const batch = await readBatch();
  if (!batch) return { summary: null };
  const settings = await getSettings();
  const remotePrefs = await fetchDeliveryPreferences(settings);
  if (remotePrefs) await cacheDeliveryPreferences(remotePrefs, settings);
  const path = `/api/batches/${encodeURIComponent(batch.id)}/finish`;
  const init = {
    body: JSON.stringify({ finishedAt: new Date().toISOString() }),
    headers: { "content-type": "application/json" },
    method: "POST",
  };
  const helperBase = settings.storageMode === "cloud"
    ? cloudEndpoint(settings)
    : await findShotBase();
  // A missing server must not keep the batch open, but the user must hear
  // about it: the row stays open server-side until the next finish.
  let serverError = null;
  try {
    if (settings.storageMode === "cloud") {
      await remoteFetch(helperBase, path, init);
    } else if (helperBase) {
      await localFetch(helperBase, path, init);
    } else {
      serverError = new Error("helper unavailable");
    }
  } catch (error) {
    serverError = error;
  }
  await writeBatch(null);
  const summary = batchSummary(batch);
  // A batch row only exists once a capture landed in it, so an empty batch has
  // nothing to hand over and its bundle URL would legitimately 404.
  let copied = null;
  let copyError = null;
  if (copy && summary.saved > 0) {
    try {
      const result = await copyFinishedBatch({
        base: helperBase,
        batchId: batch.id,
        fetchText: async (url) => {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`batch markdown ${response.status}`);
          return response.text();
        },
        mode: remotePrefs?.copyOnFinishBatch ?? settings.copyOnFinishBatch,
        writeClipboard: writeClipboardPlain,
      });
      copied = result.copied;
    } catch (error) {
      copyError = error;
      console.error("Unable to copy the finished batch", error);
    }
  }
  const language = getBestLanguage(remotePrefs?.language ?? settings.language);
  const messages = translations[language];
  const failed = Boolean(serverError || copyError);
  const toastKey = serverError ? "batch_finish_failed" : copyError ? "batch_copy_failed" : copy ? "batch_finished" : "batch_closed";
  const toast = messages[toastKey].replace("{count}", String(summary.saved));
  await ensureContentOnActiveTab();
  await syncBatchSurfaces({ toast, toastKind: failed ? "error" : "ok" });
  return { copied, failed, summary, toast };
}

async function getAuthSession() {
  const settings = await getSettings();
  if (settings.storageMode !== "cloud") return { kind: "local", plan: "free" };
  const endpoint = cloudEndpoint(settings);
  if (!await getDeviceToken(remoteProfileStorage(chrome.storage.local, endpoint))) return null;
  const response = await remoteFetch(endpoint, "/api/auth/session");
  const body = await responseBody(response);
  if (response.status === 401) return null;
  if (!response.ok || !body.session) throw new Error(body.error || "Account session is unavailable");
  return body.session;
}

async function getStorageStatus() {
  const settings = await getSettings();
  if (settings.storageMode !== "cloud") {
    const base = await findShotBase();
    return { mode: "local", port: base ? new URL(base).port : null, reachable: Boolean(base) };
  }
  const response = await remoteFetch(cloudEndpoint(settings), "/api/account/entitlements");
  const body = await responseBody(response);
  const storage = body.storage || {};
  const status = {
    mode: "cloud",
    quotaBytes: Number(storage.quotaBytes || 0),
    reachable: response.ok,
    uploadAllowed: storage.uploadAllowed !== false,
    usedBytes: Number(storage.usedBytes || 0),
  };
  const trial = response.ok ? normalizeCloudTrial(body.trial) : null;
  if (trial) status.trial = trial;
  return status;
}

async function requestAccountEmailCode(email) {
  const settings = await getSettings();
  const endpoint = cloudEndpoint(settings);
  const response = await cloudFetch(`${endpoint}/api/auth/email-codes`, {
    body: JSON.stringify({ email }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  const body = await responseBody(response);
  if (!response.ok) {
    const error = new Error(body.error || "Unable to request an email code");
    error.code = body.code;
    throw error;
  }
}

async function verifyAccountEmailCode(email, code) {
  const settings = await getSettings();
  const endpoint = cloudEndpoint(settings);
  const identity = await initializeInstallationIdentity(endpoint);
  const response = await cloudFetch(`${endpoint}/api/auth/email-codes/verify`, {
    body: JSON.stringify({
      code,
      email,
      installationId: identity.id,
      installationToken: identity.token,
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  const body = await responseBody(response);
  if (!response.ok || !body.device?.token || !body.session) {
    const error = new Error(body.error || "The code is invalid or expired");
    error.code = typeof body.code === "string" ? body.code : "account_code_invalid";
    throw error;
  }
  await storeDeviceToken(remoteProfileStorage(chrome.storage.local, endpoint), body.device.token);
  return body.session;
}

async function logoutAccount() {
  const settings = await getSettings();
  const endpoint = cloudEndpoint(settings);
  const token = await getDeviceToken(remoteProfileStorage(chrome.storage.local, endpoint));
  if (token) {
    const response = await cloudFetch(`${endpoint}/api/auth/logout`, {
      headers: deviceAuthHeaders(token),
      method: "POST",
    });
    if (!response.ok && response.status !== 401) {
      const body = await responseBody(response);
      // The code rides along so the options page can map it (for example
      // invalid_request_origin to the reinstall hint).
      const error = new Error(body.error || "Unable to sign out");
      if (typeof body.code === "string") error.code = body.code;
      throw error;
    }
  }
  await clearDeviceToken(remoteProfileStorage(chrome.storage.local, endpoint));
  return null;
}

async function openBillingPortal() {
  const settings = await getSettings();
  const endpoint = cloudEndpoint(settings);
  const response = await remoteFetch(endpoint, "/api/stripe/portal", { method: "POST" });
  const body = await responseBody(response);
  if (!response.ok || !body.url) throw new Error(body.error || "Billing portal is unavailable");
  await chrome.tabs.create({ url: body.url });
  return body.url;
}

async function openApp() {
  const settings = await getSettings();
  const withLanguage = (value) => {
    const url = new URL(value);
    if (settings.language) url.searchParams.set("lang", settings.language);
    return url.toString();
  };
  const base = settings.storageMode === "cloud" ? cloudEndpoint(settings) : await findShotBase();
  if (!base) throw new Error("Local Pinar server is not running");
  const url = withLanguage(`${base}/app`);
  await chrome.tabs.create({ url });
  return url;
}

async function saveShot(dataUrl, id, page = {}, pins = [], settings = {}, collectionId = "", privacy = null, warnings = [], includeScreenshot = true, batch = null, reproduction = undefined) {
  const payload = {
    captureId: id,
    collectionId,
    id,
    image: dataUrl,
    includeScreenshot,
    page,
    pins,
    privacy,
    reproduction,
    schemaVersion: 1,
    warnings,
  };
  if (batch) payload.batch = { id: batch.id, label: batch.label, startedAt: batch.startedAt };
  // 1. Cloudflare Worker mode
  if (settings.storageMode === "cloud") {
    const endpoint = cloudEndpoint(settings);
    try {
      const init = {
        body: JSON.stringify(payload),
        headers: { "content-type": "application/json" },
        method: "POST",
      };
      const response = await remoteFetch(endpoint, "/api/shots", init);
      const body = await response.json();
      if (response.ok && (body.path || body.shotUrl)) {
        await storeDestination(settings, "", body.destination);
        return {
          destination: body.destination,
          path: body.path || body.shotUrl,
          shotUrl: body.shotUrl,
          viewerUrl: `${endpoint}/v/${id}.md`,
        };
      }
    } catch {
      /* Cloud failed */
    }
    return null;
  }

  // 2. Local Helper mode (default)
  const base = await findShotBase();
  if (base) {
    try {
      const response = await localFetch(base, "/api/shots", {
        body: JSON.stringify(payload),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      const body = await response.json();
      if (response.ok && body.path) {
        await storeDestination(settings, base, body.destination);
        return {
          destination: body.destination,
          path: body.path,
          shotUrl: `${base}/shots/${id}.png`,
          viewerUrl: `${base}/v/${id}.md`,
        };
      }
    } catch {
      /* Local helper failed */
    }
  }

  return null;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}
