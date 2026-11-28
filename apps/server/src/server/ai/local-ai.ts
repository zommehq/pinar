import {
  applySessionPatch,
  type Session,
} from "@pinar/shared";
import {
  AI_SETTINGS_SAVE_FAILED,
  aiEndpointDestination,
  clearAiKey,
  createAiCredentialVault,
  isAiMode,
  readAiKeyFor,
  readAiSettings,
  readAiSettingsMetadata,
  sameAiEndpoint,
  writeAiSettings,
} from "@pinar/cli/ai-settings";
import {
  AiInferenceError,
  openAiCompatibleProvider,
  type AiInferenceProvider,
  type AiProviderConfig,
  type AiProviderKind,
  type AiPrompt,
  type OpenAiCompatibleProvider,
} from "./inference";
import {
  REPRODUCTION_INSTRUCTIONS,
  parseGenerated,
  reproductionPromptInput,
} from "./reproduction";
import { handleLocalVoiceRequest } from "./local-voice";

interface LocalSession extends Session {
  shotPath?: string | null;
}

export interface LocalAiDatabase {
  getSession(id: string): LocalSession | null;
  saveSession(input: Record<string, unknown>): LocalSession;
}

interface CredentialVault {
  clear(): Promise<void>;
  get(): Promise<string | null>;
  set(secret: string): Promise<void>;
}

const LIMITS = {
  reproduction: { maxTokens: 2_048, timeoutMs: 60_000 },
} as const;

const OUTPUT_LANGUAGES = new Set(["de", "en", "es", "fr", "ja", "pt", "zh"]);

let fetchOverride: typeof fetch | undefined;
let vaultOverride: CredentialVault | undefined;

export function setLocalAiDependenciesForTests(value: { fetch?: typeof fetch; vault?: CredentialVault }) {
  fetchOverride = value.fetch;
  vaultOverride = value.vault;
}

export function resetLocalAiForTests() {
  fetchOverride = undefined;
  vaultOverride = undefined;
}

export function localAiVault() {
  return vaultOverride ?? createAiCredentialVault();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function body(request: Request) {
  try {
    const value: unknown = await request.json();
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function stringValue(value: Record<string, unknown>, key: string) {
  return typeof value[key] === "string" ? value[key] as string : "";
}

function language(value: string) {
  return OUTPUT_LANGUAGES.has(value) ? value : "en";
}

export function json(value: unknown, status = 200) {
  return Response.json(value, { headers: { "Cache-Control": "no-store" }, status });
}

function apiKeyPreview(apiKey?: string) {
  if (!apiKey) return "";
  if (apiKey.length < 9) return "••••";
  return `${apiKey.slice(0, 4)}••••${apiKey.slice(-4)}`;
}

function publicSettings(settings: Awaited<ReturnType<typeof readAiSettings>>) {
  return {
    apiKeyPreview: apiKeyPreview(settings.apiKey),
    endpoint: settings.endpoint,
    hasApiKey: settings.hasApiKey,
    mode: settings.mode,
    model: settings.model,
    transcriptionModel: settings.transcriptionModel,
  };
}

// Merges a candidate (a settings form, a test probe) with the stored settings.
// The stored key only ever goes to the endpoint it was saved for (its binding
// in ai.json): any other destination needs an explicit key in the candidate.
export async function configuredProvider(
  root: string,
  candidate?: Record<string, unknown>,
  options: { requireKeyBinding?: boolean } = {},
): Promise<OpenAiCompatibleProvider> {
  const stored = readAiSettingsMetadata(root);
  const mode = candidate?.mode === "local" || candidate?.mode === "byok" ? candidate.mode : stored.mode;
  if (mode !== "local" && mode !== "byok") {
    throw new AiInferenceError("ai_endpoint_unavailable", "Configure Local AI or BYOK in Settings before using AI");
  }
  const endpoint = typeof candidate?.endpoint === "string" ? aiEndpointDestination(candidate.endpoint) : stored.endpoint;
  const explicitKey = typeof candidate?.apiKey === "string" && candidate.apiKey.trim() ? candidate.apiKey : undefined;
  if (explicitKey) {
    // A key typed into the form carries the destination it was typed for.
    // Discovery requires that binding; an explicit Test/Save call from an
    // older client without the field keeps its previous behavior.
    const binding = candidate?.apiKeyEndpoint;
    if (typeof binding === "string" && !sameAiEndpoint(binding, endpoint)) {
      throw new AiInferenceError("ai_auth_failed", "The API key belongs to a different endpoint");
    }
    if (typeof binding !== "string" && options.requireKeyBinding) {
      throw new AiInferenceError("ai_auth_failed", "An API key must name the endpoint it was entered for");
    }
  }
  const storedKey = stored.mode === "byok" ? await readAiKeyFor(endpoint, root, localAiVault()) : null;
  const apiKey = explicitKey ?? storedKey ?? undefined;
  if (mode === "byok" && !apiKey) {
    throw new AiInferenceError("ai_auth_failed", "An API key is required for BYOK");
  }
  const config: AiProviderConfig = {
    ...(apiKey ? { apiKey } : {}),
    endpoint,
    mode,
    model: typeof candidate?.model === "string" ? candidate.model : stored.model,
  };
  return openAiCompatibleProvider(config, { fetch: fetchOverride });
}

// An absent mode keeps the stored one; anything else must be a known mode
// before the request may probe an endpoint.
function invalidMode(input: Record<string, unknown>) {
  if (!Object.hasOwn(input, "mode") || isAiMode(input.mode)) return null;
  return json({ code: "invalid_request", error: "Unknown AI mode" }, 400);
}

export function inferenceError(error: unknown) {
  if (!(error instanceof AiInferenceError)) {
    return json({ code: "ai_inference_failed", error: "AI inference failed" }, 503);
  }
  // 401 is reserved for the extension capability (the extension renews it and
  // retries), so provider refusals never reuse it.
  const status = error.code === "ai_auth_failed" || error.code === "ai_scope_denied" ? 502
    : error.code === "ai_model_unavailable" ? 422
      : error.code === "invalid_ai_response" ? 502
        : error.code === "ai_timeout" ? 504
          : 503;
  return json({ code: error.code, error: error.message }, status);
}

type TranscriptionTestResult =
  | { model: string; ok: true }
  | { code: string; error: string; model: string; ok: false };

// A probe failure never fails the route: the transcription result is reported
// next to the (successful) LLM test so the user sees exactly which half broke.
async function testTranscriptionResult(provider: OpenAiCompatibleProvider, model: string): Promise<TranscriptionTestResult> {
  try {
    return await provider.testTranscription(model);
  } catch (error) {
    if (error instanceof AiInferenceError) {
      return { code: error.code, error: error.message, model, ok: false };
    }
    return { code: "ai_inference_failed", error: "AI inference failed", model, ok: false };
  }
}

// The transcription model to probe: the body's field wins, the stored value
// is the fallback when the body has no field, and an empty string turns the
// probe off.
async function transcriptionProbeModel(root: string, input: Record<string, unknown>): Promise<string> {
  if (typeof input.transcriptionModel === "string") return input.transcriptionModel;
  return (await readAiSettings(root, localAiVault())).transcriptionModel;
}

type InferenceOutcome<T> =
  | { ok: true; parsed: T; result: Awaited<ReturnType<AiInferenceProvider["run"]>> }
  | { ok: false; response: Response };

async function infer<T>(root: string, feature: keyof typeof LIMITS, prompt: AiPrompt, parse: (text: string, model: string, provider: AiProviderKind) => T | null): Promise<InferenceOutcome<T>> {
  try {
    const provider = await configuredProvider(root);
    const result = await provider.run(prompt, LIMITS[feature]);
    const parsed = parse(result.text, result.model, result.provider);
    if (!parsed) throw new AiInferenceError("invalid_ai_response", "The model returned a response that Pinar could not understand");
    return { ok: true, parsed, result };
  } catch (error) {
    return { ok: false, response: inferenceError(error) };
  }
}

function persistSession(database: LocalAiDatabase, existing: LocalSession, patched: Session) {
  return database.saveSession({
    batchId: existing.batchId ?? null,
    collectionId: existing.collectionId,
    createdAt: existing.createdAt,
    id: existing.id,
    includeScreenshot: existing.includeScreenshot,
    page: existing.page,
    pins: patched.pins,
    privacy: existing.privacy,
    reproduction: patched.reproduction,
    shotId: existing.shotId ?? null,
    shotPath: existing.shotPath ?? null,
  });
}

function success(parsed: unknown, result: Awaited<ReturnType<AiInferenceProvider["run"]>>) {
  return json({
    creditsCharged: 0,
    ok: true,
    result: parsed,
    usage: {
      inputTokens: result.usage.inputTokens,
      model: result.model,
      outputTokens: result.usage.outputTokens,
      provider: result.provider,
    },
  });
}

async function reproduction(request: Request, root: string, database: LocalAiDatabase) {
  const input = await body(request);
  const session = database.getSession(stringValue(input, "sessionId"));
  if (!session) return json({ error: "Session not found" }, 404);
  const prompt = reproductionPromptInput(session);
  if (!prompt) return json({ code: "reproduction_required", error: "This capture has no recorded steps" }, 422);
  const generated = await infer(root, "reproduction", {
    jsonObject: true,
    messages: [
      { role: "system", content: REPRODUCTION_INSTRUCTIONS },
      { role: "user", content: JSON.stringify({ language: language(stringValue(input, "language")), ...prompt }) },
    ],
    temperature: 0.1,
  }, (text, model, provider) => parseGenerated(model, provider)(text));
  if (!generated.ok) return generated.response;
  if (!session.reproduction) return json({ code: "reproduction_required", error: "This capture has no recorded steps" }, 422);
  const patched = applySessionPatch(session, { reproduction: { ...session.reproduction, generated: generated.parsed } });
  if (!patched) return json({ code: "reproduction_patch_failed", error: "Reproduction could not be saved" }, 500);
  persistSession(database, session, patched);
  return success(generated.parsed, generated.result);
}

export async function handleLocalAiRequest(
  request: Request,
  root: string,
  database: LocalAiDatabase,
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/api/ai/status") {
    // Cheap status for the extension's voice check: never reads the vault.
    const { mode, transcriptionModel } = readAiSettingsMetadata(root);
    return json({ mode, ok: true, transcriptionModel, voiceReady: mode !== "disabled" && transcriptionModel !== "" });
  }
  if (request.method === "GET" && path === "/api/ai/settings") {
    return json({ ok: true, ...publicSettings(await readAiSettings(root, localAiVault())) });
  }
  if (request.method === "DELETE" && path === "/api/ai/settings/key") {
    const credentialVault = localAiVault();
    // Only proven removal counts: an unreachable vault must not report a key
    // as gone when it comes back once the vault recovers.
    try {
      await clearAiKey(root, credentialVault);
    } catch {
      return json({ code: AI_SETTINGS_SAVE_FAILED, error: "AI settings could not be saved" }, 500);
    }
    return json({ ok: true, ...publicSettings(await readAiSettings(root, credentialVault)) });
  }
  if (request.method === "PATCH" && path === "/api/ai/settings") {
    const input = await body(request);
    const rejected = invalidMode(input);
    if (rejected) return rejected;
    try {
      if (input.mode === "disabled") {
        const saved = await writeAiSettings({ mode: "disabled" }, root, localAiVault());
        return json({ ok: true, ...publicSettings(saved) });
      }
      const previous = readAiSettingsMetadata(root);
      const next = {
        ...previous,
        ...input,
        apiKey: typeof input.apiKey === "string" && input.apiKey.trim() ? input.apiKey : undefined,
        endpoint: typeof input.endpoint === "string" ? aiEndpointDestination(input.endpoint) : previous.endpoint,
      };
      const credentialVault = localAiVault();
      // A new destination without a key of its own: save the unconfigured
      // BYOK state without probing it. Going back to the endpoint the stored
      // key is bound to probes with that key.
      const newDestination = !sameAiEndpoint(next.endpoint, previous.endpoint);
      if (next.mode === "byok" && newDestination && !next.apiKey && !(await readAiKeyFor(next.endpoint, root, credentialVault))) {
        await writeAiSettings(next, root, credentialVault);
        return json({ ok: true, ...publicSettings(await readAiSettings(root, credentialVault)) });
      }
      const provider = await configuredProvider(root, next);
      const tested = await provider.testConnection();
      const transcriptionModel = await transcriptionProbeModel(root, input);
      const probe = transcriptionModel ? { transcription: await testTranscriptionResult(provider, transcriptionModel) } : {};
      const saved = await writeAiSettings({
        ...next,
        model: provider.model,
      }, root, credentialVault);
      const stored = saved.mode === "byok" ? await readAiSettings(root, localAiVault()) : saved;
      return json({ ok: true, tested: { ...tested, ...probe }, ...publicSettings(stored) });
    } catch (error) {
      return inferenceError(error);
    }
  }
  if (request.method === "POST" && path === "/api/ai/models") {
    // Read-only listing for the settings dialog: the key is resolved here
    // (never sent by the browser) and no settings or vault write follows.
    // Every failure is a successful empty answer so the dialog can keep its
    // free-text field instead of breaking on a 5xx.
    try {
      const input = await body(request);
      if (invalidMode(input)) return json({ models: [], ok: true, reason: "invalid_request" });
      const provider = await configuredProvider(root, input, { requireKeyBinding: true });
      const models = await provider.listModels();
      return json(models.length ? { models, ok: true } : { models: [], ok: true, reason: "ai_models_empty" });
    } catch (error) {
      const reason = error instanceof AiInferenceError ? error.code : "ai_inference_failed";
      return json({ models: [], ok: true, reason });
    }
  }
  if (request.method === "POST" && path === "/api/ai/settings/test") {
    try {
      const input = await body(request);
      const rejected = invalidMode(input);
      if (rejected) return rejected;
      const provider = await configuredProvider(root, input);
      const tested = await provider.testConnection();
      const transcriptionModel = await transcriptionProbeModel(root, input);
      return json(transcriptionModel ? { ...tested, transcription: await testTranscriptionResult(provider, transcriptionModel) } : tested);
    } catch (error) {
      return inferenceError(error);
    }
  }
  if (request.method === "POST" && path === "/api/ai/reproduction") return reproduction(request, root, database);
  if (request.method === "POST" && path === "/api/ai/voice-pin") return handleLocalVoiceRequest(request, root);
  return null;
}
