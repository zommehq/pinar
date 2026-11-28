import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import vm from "node:vm";
import { collectionDestination, defaultDestination, destinationKey, resolveDestinationPreference } from "./destination.js";

const backgroundSrc = readFileSync(new URL("./background.js", import.meta.url), "utf8");
const contentSrc = readFileSync(new URL("./content.js", import.meta.url), "utf8");
const optionsSrc = readFileSync(new URL("../apps/extension/src/options/OptionsApp.tsx", import.meta.url), "utf8");
const i18nSrc = readFileSync(new URL("../packages/shared/src/i18n/index.ts", import.meta.url), "utf8");
const cloudFailureSrc = readFileSync(new URL("../apps/extension/src/options/cloud-failure-message.ts", import.meta.url), "utf8");

const tree = {
  projects: [{
    collections: [{ id: "inbox", isProtected: true }, { id: "review", isProtected: false }],
    id: "personal",
  }],
};

describe("capture destination", () => {
  test("keeps local and each configured cloud server in separate preference buckets", () => {
    assert.equal(destinationKey({ storageMode: "local" }, "http://127.0.0.1:17373"), "local");
    assert.equal(destinationKey({ storageMode: "local" }), "local:unavailable");
    assert.equal(destinationKey({ cloudUrl: "", storageMode: "cloud" }), "cloud:https://pinar.dev");
    assert.equal(destinationKey({ cloudUrl: "https://pinar.dev/", storageMode: "cloud" }), "cloud:https://pinar.dev");
    assert.equal(destinationKey({ cloudUrl: "https://staging.pinar.dev", storageMode: "cloud" }), "cloud:https://staging.pinar.dev");
  });

  test("falls back to the protected collection when a saved destination disappeared", () => {
    assert.deepEqual(resolveDestinationPreference(tree, { collectionId: "review" }), {
      collectionId: "review",
      projectId: "personal",
    });
    assert.deepEqual(resolveDestinationPreference(tree, { collectionId: "deleted" }), {
      collectionId: "inbox",
      projectId: "personal",
    });
  });

  // Mutation captured: removing the first-collection fallback leaves valid legacy trees without a destination.
  test("uses the first collection only when a tree has no protected destination", () => {
    const legacyTree = {
      projects: [{ collections: [{ id: "legacy" }], id: "project-legacy" }],
    };
    assert.deepEqual(defaultDestination(legacyTree), {
      collectionId: "legacy",
      projectId: "project-legacy",
    });
    assert.equal(defaultDestination({ projects: [] }), null);
    assert.equal(collectionDestination(null, "missing"), null);
  });

  test("resolves the destination in the background and sends the effective collection with captures", () => {
    assert.doesNotMatch(contentSrc, /data-ref="projectSelect"|data-ref="collectionSelect"|message\.destination/);
    // Options pick the destination through the background, which syncs it with the server.
    assert.match(optionsSrc, /type: "destination:get"/);
    assert.match(optionsSrc, /type: "destination:set"/);
    assert.doesNotMatch(optionsSrc, /captureDestinations/);
    // A single cascader replaces the project/collection combobox pair.
    assert.match(optionsSrc, /<Cascader[\s\S]*?searchPlaceholder=\{t\.destination_search_placeholder\}[\s\S]*?\/>/);
    assert.doesNotMatch(optionsSrc, /flattenDestinationCollections|Combobox/);
    assert.match(backgroundSrc, /getCaptureDestinationContext\(settings\)/);
    assert.match(backgroundSrc, /JSON\.stringify\(payload\)/);
    assert.match(backgroundSrc, /includeScreenshot,/);
    assert.match(backgroundSrc, /collectionId: draft\.collectionId/);
    assert.match(backgroundSrc, /privacy,/);
    assert.match(backgroundSrc, /storeDestination\(settings, "", body\.destination\)/);
    assert.match(backgroundSrc, /localFetch\(base, "\/api\/shots"/);
    assert.match(backgroundSrc, /localFetch\(localBase, "\/api\/project-tree"\)/);
    assert.match(backgroundSrc, /\/api\/preferences/);
    assert.match(backgroundSrc, /preferences:get/);
    assert.match(backgroundSrc, /preferences:set/);
    assert.match(backgroundSrc, /\$\{base\}\/api\/local\/capability/);
    assert.match(backgroundSrc, /"x-pinar-capability": token/);
    assert.doesNotMatch(backgroundSrc, /\/api\/local\/capability\?/);
    assert.doesNotMatch(backgroundSrc, /console\.(?:log|info|debug|warn)\([^)]*token/);
  });

  test("keeps account sign-in in general preferences without a separate account tab", () => {
    assert.match(optionsSrc, /<TabsTrigger value="preferences">\{t\.tab_preferences\}<\/TabsTrigger>/);
    assert.match(optionsSrc, /<TabsTrigger value="capture">\{t\.tab_capture\}<\/TabsTrigger>/);
    assert.match(optionsSrc, /<TabsTrigger value="shortcuts">\{t\.tab_shortcuts\}<\/TabsTrigger>/);
    assert.doesNotMatch(optionsSrc, /<TabsTrigger value="account"/);
    assert.doesNotMatch(optionsSrc, /type: "auth:extension-code"/);
    assert.match(optionsSrc, /type: "auth:email-code:verify"/);
    assert.match(optionsSrc, /type: "auth:logout"/);
    assert.match(optionsSrc, /authSession\?\.kind === "account"/);
    assert.doesNotMatch(optionsSrc, /authSession\?\.kind === "installation"/);
    assert.match(optionsSrc, /t\.screenshot_label/);
    assert.match(optionsSrc, /t\.handoff_mode_label/);
    assert.match(optionsSrc, /type: "preferences:get"/);
    assert.match(optionsSrc, /type: "preferences:set"/);
    assert.match(optionsSrc, /copyOnFinishBatch: settings\.copyOnFinishBatch/);
    assert.match(optionsSrc, /includeViewer: settings\.includeViewer/);
    assert.match(optionsSrc, /includeScreenshot: settings\.includeScreenshot/);
    assert.match(backgroundSrc, /patch\.handoffMode = message\.handoffMode === "full" \? "full" : "compact"/);
    assert.match(optionsSrc, /\{t\.account_email_title\}[\s\S]*type: "auth:email-code:verify"|type: "auth:email-code:verify"[\s\S]*\{t\.account_email_title\}/);
    assert.match(optionsSrc, /hostedSignInUrl\(settings\.cloudUrl, lang\)/);
    assert.doesNotMatch(optionsSrc, /t\.btn_upgrade_pro/);
    assert.doesNotMatch(optionsSrc, /t\.btn_subscription/);
    assert.doesNotMatch(optionsSrc, /license|identity:regenerate|installationId/i);
  });

  test("language and theme each occupy a full settings row like the workspace dialog", () => {
    const interfaceSection = optionsSrc.slice(
      optionsSrc.indexOf("{t.section_interface}"),
      optionsSrc.indexOf("</TabsContent>", optionsSrc.indexOf("{t.section_interface}")),
    );
    assert.match(interfaceSection, /<SettingRow size="xs" description=\{t\.language_desc\} title=\{t\.language_label\}>/);
    assert.match(interfaceSection, /<SettingRow size="xs" description=\{t\.theme_desc\} title=\{t\.theme_label\}>/);
    assert.match(optionsSrc, /<SettingRow size="xs" description=\{t\.handoff_mode_desc\}/);
    const handoffSection = optionsSrc.slice(optionsSrc.indexOf("{t.section_handoff}"), optionsSrc.indexOf("{t.section_privacy}"));
    assert.match(handoffSection, /<SettingRow size="xs" description=\{t\.copy_on_finish_batch_desc\} title=\{t\.copy_on_finish_batch_label\}>/);
    for (const value of ["prompt", "link", "off"]) assert.match(handoffSection, new RegExp(`<SelectItem value="${value}">\\{t\\.copy_on_finish_batch_${value}\\}`));
    assert.match(optionsSrc, /<SettingRow layout="stack" size="xs" description=\{t\.privacy_query_keys_desc\} title=\{t\.privacy_query_keys_label\}>/);
    // Mutation captured: w-52 + w-full stretches the trigger; the menu then inherits --anchor-width and looks padded.
    assert.doesNotMatch(optionsSrc, /controlClassName="w-52"/);
    assert.match(interfaceSection, /SelectTrigger aria-label=\{t\.language_label\}><SelectValue \/>/);
    assert.match(interfaceSection, /SelectContent align="end" alignItemWithTrigger=\{false\} className="w-max min-w-min"/);
    assert.match(optionsSrc, /SelectContent align="end" alignItemWithTrigger=\{false\} className="w-max min-w-min"/);
    assert.match(interfaceSection, /variant="segmented"/);
    assert.match(interfaceSection, /aria-label=\{t\.theme_system\}/);
    assert.match(interfaceSection, /aria-label=\{t\.theme_light\}/);
    assert.match(interfaceSection, /aria-label=\{t\.theme_dark\}/);
    assert.doesNotMatch(interfaceSection, /sm:grid-cols-2/);
    assert.doesNotMatch(interfaceSection, /\{t\.theme_system\}<\/TabsTrigger>/);
    assert.doesNotMatch(interfaceSection, /\{t\.theme_light\}<\/TabsTrigger>/);
    assert.doesNotMatch(interfaceSection, /\{t\.theme_dark\}<\/TabsTrigger>/);
    // Mutation captured: dropping the separators leaves preference sections as an undifferentiated stack.
    assert.match(optionsSrc, /\{t\.storage_title\}[\s\S]*<\/section>\s*<Separator \/>\s*<section[\s\S]*\{t\.section_interface\}/);
    assert.match(optionsSrc, /\{t\.section_handoff\}[\s\S]*<\/section>\s*<Separator \/>\s*<section[\s\S]*\{t\.section_privacy\}/);
    assert.doesNotMatch(optionsSrc, /\{t\.storage_status_title\}/);
    // The capture section has its own header; the destination is a row like the other preferences.
    assert.match(optionsSrc, /\{t\.section_capture\}<\/span>\s*<p className=\{SECTION_DESC\}>\{t\.section_capture_desc\}<\/p>\s*<div className="flex flex-col gap-3">/);
    assert.match(optionsSrc, /<SettingRow controlClassName="min-w-0 max-w-60" size="xs" description=\{t\.capture_destination_desc\} title=\{t\.capture_destination_label\}>[\s\S]*?<Cascader[\s\S]*?<\/SettingRow>/);
    assert.match(optionsSrc, /\{t\.section_capture\}[\s\S]*<\/section>\s*<Separator \/>\s*<section[\s\S]*\{t\.section_handoff\}/);
    assert.match(optionsSrc, /\{t\.shortcuts_browser_title\}[\s\S]*<\/section>\s*\{commands\.length \? <Separator \/> : null\}\s*<section[\s\S]*\{t\.shortcuts_overlay_title\}/);
    assert.match(optionsSrc, /<label className="text-xs font-semibold" htmlFor="account-email">\{t\.account_email_title\}<\/label>/);
    assert.doesNotMatch(optionsSrc, /t\.account_email_description/);
    // Mutation captured: mb-8 under the section description is larger than the gap-5 between preference rows.
    assert.match(optionsSrc, /const SECTION_DESC = "mt-0\.5 mb-5 text-xs text-muted-foreground"/);
    assert.match(optionsSrc, /\{t\.section_interface_desc\}<\/p>\s*<div className="flex flex-col gap-3">/);
    assert.match(optionsSrc, /\{t\.section_handoff_desc\}<\/p>\s*<div className="flex flex-col gap-3">/);
    assert.match(optionsSrc, /\{t\.section_privacy_desc\}<\/p>\s*<div className="flex flex-col gap-3">/);
    assert.doesNotMatch(optionsSrc, /SECTION_LEAD/);
    // The voice preference follows the background voice:availability RPC, not a local rule copy.
    assert.match(optionsSrc, /const \[voiceAvailable, setVoiceAvailable\] = useState\(false\)/);
    assert.match(optionsSrc, /type: "voice:availability"/);
    assert.match(optionsSrc, /response\.ok === true && response\.available === true/);
    // The voice cleanup toggle lives once, in the Capture tab's handoff section.
    assert.match(optionsSrc, /\{t\.section_handoff_desc\}<\/p>\s*<div className="flex flex-col gap-3">\s*\{authReady && voiceAvailable \? \(/);
    assert.doesNotMatch(optionsSrc, /settings\.storageMode === "local" && authReady && voiceAvailable/);
    assert.equal(optionsSrc.match(/title=\{t\.voice_post_processing_label\}/g)?.length, 1);
    assert.match(optionsSrc, /\{t\.section_interface_desc\}/);
    assert.match(optionsSrc, /\{t\.section_handoff_desc\}/);
    assert.match(optionsSrc, /\{t\.section_privacy_desc\}/);
    assert.match(optionsSrc, /\{t\.storage_title_desc\}/);
    assert.match(optionsSrc, /\{t\.storage_title_desc\}<\/p>\s*<div className="flex flex-col gap-2">/);
    assert.match(optionsSrc, /px-3 py-2 hover:bg-muted\/50">\s*<input checked=\{settings\.storageMode === "local"\}/);
    assert.match(optionsSrc, /className="h-8 shrink-0 text-xs" disabled=\{emailCodeRequestLoading\} size="sm" type="submit"/);
    assert.match(optionsSrc, /<form className="flex flex-wrap gap-2" onSubmit=\{requestEmailCode\}>[\s\S]*\{t\.btn_send_code\}<\/Button>\s*<\/form>/);
    assert.match(i18nSrc, /account_email_title: "Entrar com e-mail"/);
    assert.match(i18nSrc, /account_create_on_web: 'Criar conta'/);
    assert.doesNotMatch(optionsSrc, /\{t\.storage_status_title_desc\}/);
    assert.doesNotMatch(optionsSrc, /\{t\.capture_destination_desc\}<\/p>/);
  });

  test("extension setting rows stay compact xs while the workspace dialog stays sm", () => {
    const settingsSrc = readFileSync(new URL("../packages/ui/src/components/settings.tsx", import.meta.url), "utf8");
    const dialogSrc = readFileSync(new URL("../apps/server/src/components/GlobalSettingsDialog.tsx", import.meta.url), "utf8");
    // Mutation captured: omitting size="xs" or switching compact titles to text-sm makes Options larger than the rest of the page.
    assert.match(settingsSrc, /compact \? "text-xs font-semibold" : "text-sm font-medium"/);
    assert.match(settingsSrc, /min-w-0 flex-1/);
    // Mutation captured: leading-5 on text-xs descriptions opens line-height to 20px; mt-1 keeps the subtitle away from the title.
    assert.match(settingsSrc, /compact \? "mt-0\.5 text-xs" : "mt-0\.5 text-sm leading-5"/);
    const optionRows = [...optionsSrc.matchAll(/<SettingRow\b[^>]*>/g)].map((match) => match[0]);
    assert.ok(optionRows.length >= 10);
    for (const row of optionRows) {
      assert.match(row, /\ssize="xs"/);
    }
    assert.doesNotMatch(dialogSrc, /<SettingRow[^>]*\ssize="xs"/);
    assert.match(settingsSrc, /layout === "stack"/);
    assert.doesNotMatch(optionsSrc, /controlClassName="w-52"/);
    assert.match(optionsSrc, /<p className=\{commands\.length \? SECTION_DESC : "mt-0\.5 text-xs text-muted-foreground"\}>\{t\.shortcuts_browser_desc\}<\/p>/);
    assert.match(optionsSrc, /<p className=\{SECTION_DESC\}>\{t\.shortcuts_overlay_desc\}<\/p>/);
    assert.doesNotMatch(optionsSrc, /text-xs leading-5/);
    assert.doesNotMatch(optionsSrc, /mt-1 block text-xs/);
  });

  test("opens the default workspace", () => {
    assert.match(optionsSrc, /type: "app:open"/);
    assert.match(backgroundSrc, /withLanguage\(`\$\{base\}\/app`\)/);
    assert.doesNotMatch(backgroundSrc, /withLanguage\(`\$\{base\}\/`\)/);
    const openApp = backgroundSrc.slice(backgroundSrc.indexOf("async function openApp()"), backgroundSrc.indexOf("async function saveShot"));
    assert.doesNotMatch(openApp, /browser-ticket|\/history/);
  });

  test("uses website acceptance and verifies an existing account directly by email code", () => {
    assert.doesNotMatch(optionsSrc, /legalAcceptance|acceptLegal|legalConsent/);
    assert.doesNotMatch(backgroundSrc, /registerRemoteInstallation|registerInstallationOnce/);
    assert.match(backgroundSrc, /installationId: identity\.id/);
    assert.match(backgroundSrc, /installationToken: identity\.token/);
    assert.doesNotMatch(backgroundSrc, /legalAcceptance,/);
  });

  test("forwards the server code when the email code delivery fails", () => {
    const requestHandler = backgroundSrc.slice(
      backgroundSrc.indexOf('message.type === "auth:email-code:request"'),
      backgroundSrc.indexOf('message.type === "auth:email-code:verify"'),
    );
    assert.match(requestHandler, /requestAccountEmailCode\(message\.email\)/);
    // Same failure shape as the verify handler: the server code travels alongside the error.
    assert.match(requestHandler, /sendResponse\(\{ code: error\.code, error: String\(error\.message \|\| error\), ok: false \}\)/);
    assert.doesNotMatch(requestHandler, /sendResponse\(\{ error: String\(error\), ok: false \}\)/);
    const requestCode = backgroundSrc.slice(
      backgroundSrc.indexOf("async function requestAccountEmailCode("),
      backgroundSrc.indexOf("async function verifyAccountEmailCode("),
    );
    assert.match(requestCode, /error\.code = body\.code/);
    assert.match(requestCode, /throw error/);
    // The pre-code shape (a bare throw without a code) must stay gone.
    assert.doesNotMatch(requestCode, /if \(!response\.ok\) throw new Error\(body\.error/);
    const optionsRequest = optionsSrc.slice(
      optionsSrc.indexOf('{ email, type: "auth:email-code:request" }'),
      optionsSrc.indexOf("setEmailCodeRequested(true)"),
    );
    assert.match(optionsRequest, /response\.code === "email_delivery_failed"\) throw new Error\(t\.account_email_delivery_failed\)/);
    assert.match(optionsRequest, /response\.code === "email_not_configured"\) throw new Error\(t\.account_email_unavailable\)/);
    // Any other failure goes through the Cloud failure mapping: the
    // invalid_request_origin code first, the old server text as a fallback.
    assert.match(optionsRequest, /throw new Error\(cloudFailureMessage\(response, t\.account_unavailable, t\)\)/);
    assert.match(cloudFailureSrc, /failure\.code === "invalid_request_origin" \|\| ORIGIN_REJECTED_TEXT\.test\(failure\.error \|\| ""\)/);
    assert.match(cloudFailureSrc, /const ORIGIN_REJECTED_TEXT = \/Invalid request origin\/i;/);
    assert.match(cloudFailureSrc, /return failure\.error \|\| fallback;/);
    assert.match(i18nSrc, /account_email_delivery_failed: "Não conseguimos enviar o código agora\. Tente novamente em alguns minutos\."/);
    assert.match(i18nSrc, /account_email_unavailable: "O login por e-mail não está disponível no momento\."/);
  });

  test("exposes voice to signed-in Pro accounts and to local mode with configured local AI", () => {
    assert.match(backgroundSrc, /resolveVoiceAvailability\(settings\.storageMode, session, localAi\)/);
    assert.match(backgroundSrc, /async function localAiAvailability\(\)/);
    assert.match(contentSrc, /ui\.voice\.hidden = false/);
    assert.match(contentSrc, /ui\.voice\.disabled = !voiceAvailable \|\| active/);
    assert.match(contentSrc, /class="voice-tooltip"/);
  });

  test("uses the build-authorized environment in extension settings", () => {
    assert.match(optionsSrc, /cloudEnvironment\(manifest, settings\.cloudUrl\)/);
    assert.match(optionsSrc, /environment === "local-cloud" \? t\.local_cloud_title : t\.remote_title/);
    assert.match(optionsSrc, /environment === "local-cloud" \? t\.local_cloud_desc : t\.remote_desc/);
  });

  test("uses a Windows-specific local storage path description", () => {
    assert.match(optionsSrc, /installPlatform === "win" \? t\.local_desc_windows : t\.local_desc/);
    assert.match(optionsSrc, /\{localStorageDescription\}/);
    assert.equal(i18nSrc.includes('$HOME\\\\.pinar\\\\shots'), true);
  });

  test("requires a device token for Cloud requests and never falls back to an anonymous installation", () => {
    const remote = backgroundSrc.slice(
      backgroundSrc.indexOf("async function remoteFetch("),
      backgroundSrc.indexOf("function audioBlobFromDataUrl("),
    );
    assert.match(remote, /if \(!deviceToken\) throw new Error/);
    assert.match(remote, /deviceAuthHeaders\(deviceToken\)/);
    assert.match(remote, /if \(response.status === 401\) await clearDeviceToken\(storage\)/);
    assert.doesNotMatch(remote, /installationAuthHeaders|resetToFreshInstallation/);
    assert.match(backgroundSrc, /if \(!device\) throw new Error\("Sign in with email/);
  });

  test("reconciles delivery preferences from the server and PATCHes on save", () => {
    assert.match(backgroundSrc, /includeViewer/);
    assert.match(backgroundSrc, /copyOnFinishBatch/);
    assert.match(backgroundSrc, /captureDestination/);
    assert.match(optionsSrc, /type: "preferences:get"/);
    assert.match(optionsSrc, /applyDeliveryResponse\(current, response\)/);
    assert.match(optionsSrc, /merged\.language \?\? current\.language/);
    assert.match(backgroundSrc, /await cacheDeliveryPreferences\(remote, settings\)/);
    assert.match(backgroundSrc, /if \(preferences\.language\) syncPatch\.language = preferences\.language/);
    assert.match(backgroundSrc, /await storeDestination\(resolved, localBase, preferences\.captureDestination\)/);
    assert.match(optionsSrc, /copyOnFinishBatch: settings\.copyOnFinishBatch/);
    assert.match(optionsSrc, /copyViewerContent: settings\.copyViewerContent/);
    assert.match(optionsSrc, /includeViewer: settings\.includeViewer/);
    assert.match(optionsSrc, /language: settings\.language/);
    assert.match(optionsSrc, /sensitiveQueryKeys: settings\.sensitiveQueryKeys/);
    assert.match(optionsSrc, /type: "preferences:set"/);
    assert.match(backgroundSrc, /method: "PATCH"/);
    assert.match(backgroundSrc, /setDeliveryPreferences\(\{ captureDestination: destination \}\)/);
    assert.match(backgroundSrc, /mode: remotePrefs\?\.copyOnFinishBatch \?\? settings\.copyOnFinishBatch/);
    assert.match(backgroundSrc, /includeViewer = remotePrefs\?\.includeViewer \?\? settings\.includeViewer !== false/);
  });

  test("passes the automatic destination from the server answer to the options page", () => {
    // The real preference helpers of background.js, from the language set to
    // the patch merge that both the GET and the PATCH answers go through.
    const helpers = backgroundSrc.slice(
      backgroundSrc.indexOf("const SUPPORTED_PREF_LANGUAGES"),
      backgroundSrc.indexOf("function deliveryPatchFromMessage"),
    );
    const context = vm.createContext({});
    vm.runInContext(`${helpers}\nglobalThis.prefs = { localDeliveryPreferences, mergeDeliveryPreferencesPatch };`, context);
    const { localDeliveryPreferences, mergeDeliveryPreferencesPatch } = context.prefs;
    const fromServer = (body) => mergeDeliveryPreferencesPatch(localDeliveryPreferences({}), { includeScreenshot: true, ...body });

    // Without the server (or before it answers) the extension is manual.
    assert.equal(localDeliveryPreferences({}).autoCaptureDestination, false);
    assert.equal(fromServer({ autoCaptureDestination: true }).autoCaptureDestination, true);
    assert.equal(fromServer({ autoCaptureDestination: false }).autoCaptureDestination, false);
    // An older server without the field, and malformed values, stay manual.
    assert.equal(fromServer({}).autoCaptureDestination, false);
    assert.equal(fromServer({ autoCaptureDestination: "yes" }).autoCaptureDestination, false);
    assert.equal(fromServer({ autoCaptureDestination: null }).autoCaptureDestination, false);
    // preferences:get answers with these preferences, and the options page reads the field.
    assert.match(backgroundSrc, /getDeliveryPreferences\(\)\s*\.then\(\(prefs\) => sendResponse\(\{ \.\.\.prefs, ok: true \}\)\)/);
    assert.match(optionsSrc, /setAutoCaptureDestination\(response\.autoCaptureDestination === true\)/);
  });
});
