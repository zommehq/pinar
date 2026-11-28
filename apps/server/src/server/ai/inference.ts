import { classifyModel, type DiscoveredModel } from "./model-kinds";
import { opencodeSessionId, OPENCODE_SESSION_HEADER } from "./opencode-go";

export interface AiPromptMessage {
  content: string;
  role: "system" | "user";
}

export interface AiPrompt {
  jsonObject?: boolean;
  messages: AiPromptMessage[];
  temperature?: number;
}

export type AiProviderKind = "byok" | "local" | "pinar_cloud";

export interface AiProviderConfig {
  apiKey?: string;
  endpoint: string;
  mode: Exclude<AiProviderKind, "pinar_cloud">;
  model: string;
}

export interface AiInferenceLimits {
  maxTokens: number;
  timeoutMs: number;
}

export interface AiInferenceResult {
  model: string;
  provider: AiProviderKind;
  text: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
}

export interface AiInferenceProvider {
  readonly model: string;
  readonly provider: AiProviderKind;
  run(prompt: AiPrompt, limits: AiInferenceLimits): Promise<AiInferenceResult>;
  testConnection(): Promise<{ model: string; ok: true; provider: AiProviderKind }>;
  // Optional: the Pinar Cloud provider has no transcription route.
  testTranscription?(model: string): Promise<{ model: string; ok: true }>;
}

function cloudflareResponseText(output: unknown) {
  if (typeof output === "string") return output;
  if (!record(output)) return "";
  if (typeof output.response === "string") return output.response;
  if (Array.isArray(output.choices) && record(output.choices[0])) {
    const message = output.choices[0].message;
    return record(message) && typeof message.content === "string" ? message.content : "";
  }
  if (typeof output.output_text === "string") return output.output_text;
  if (Array.isArray(output.output)) {
    const texts: string[] = [];
    for (const item of output.output) {
      if (!record(item) || item.type !== "message" || !Array.isArray(item.content)) continue;
      for (const part of item.content) {
        if (record(part) && part.type === "output_text" && typeof part.text === "string") texts.push(part.text);
      }
    }
    return texts.join("\n");
  }
  return "";
}

export function cloudflareAiProvider(ai: Ai, model: string): AiInferenceProvider {
  return {
    model,
    provider: "pinar_cloud",
    async run(prompt, limits) {
      const responsesApi = model.startsWith("@cf/openai/gpt-oss");
      const input = responsesApi
        ? {
            input: prompt.messages.filter((message) => message.role === "user").map((message) => message.content).join("\n\n"),
            instructions: prompt.messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n"),
            max_output_tokens: limits.maxTokens,
            reasoning: { effort: "low" },
          }
        : {
            max_tokens: limits.maxTokens,
            messages: prompt.messages,
            ...(prompt.jsonObject ? { response_format: { type: "json_object" } } : {}),
            temperature: prompt.temperature ?? 0.1,
          };
      let output: unknown;
      try {
        output = await ai.run(
          model as Parameters<Ai["run"]>[0],
          input as Parameters<Ai["run"]>[1],
          { signal: AbortSignal.timeout(limits.timeoutMs) },
        );
      } catch (error) {
        if (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) {
          throw new AiInferenceError("ai_timeout", "Pinar Cloud AI timed out");
        }
        throw new AiInferenceError("ai_endpoint_unavailable", "Pinar Cloud AI is unavailable");
      }
      const text = cloudflareResponseText(output);
      if (!text) throw new AiInferenceError("invalid_ai_response", "Pinar Cloud AI returned an empty completion");
      const usage = record(output) && record(output.usage) ? output.usage : {};
      const content = prompt.messages.map((message) => message.content).join("\n");
      return {
        model,
        provider: "pinar_cloud",
        text,
        usage: {
          inputTokens: positiveNumber(usage.prompt_tokens) || positiveNumber(usage.input_tokens) || Math.ceil(content.length / 4),
          outputTokens: positiveNumber(usage.completion_tokens) || positiveNumber(usage.output_tokens) || Math.ceil(text.length / 4),
        },
      };
    },
    async testConnection() {
      return { model, ok: true, provider: "pinar_cloud" };
    },
  };
}

export type AiInferenceErrorCode =
  | "ai_auth_failed"
  | "ai_endpoint_unavailable"
  | "ai_model_unavailable"
  | "ai_scope_denied"
  | "ai_timeout"
  | "ai_response_too_large"
  | "invalid_ai_response";

export class AiInferenceError extends Error {
  constructor(readonly code: AiInferenceErrorCode, message: string) {
    super(message);
    this.name = "AiInferenceError";
  }
}

interface OpenAiCompatibleDependencies {
  fetch?: typeof fetch;
}

export interface AiTranscriptionOptions {
  filename?: string;
  language?: string;
  model: string;
  signal?: AbortSignal;
}

export interface AiTranscriptionResult {
  duration?: number;
  language?: string;
  text: string;
  truncated?: boolean;
}

export interface OpenAiCompatibleProvider extends AiInferenceProvider {
  listModels(): Promise<DiscoveredModel[]>;
  testTranscription(model: string): Promise<{ model: string; ok: true }>;
  transcribe(audio: Blob, options: AiTranscriptionOptions): Promise<AiTranscriptionResult>;
}

// Confirmed limit of the reference OpenAI-compatible ASR appliance.
const TRANSCRIPTION_TIMEOUT_MS = 180_000;
// Same bound as the connection probe: a model list is a quick, read-only GET.
const MODELS_TIMEOUT_MS = 10_000;
const MODEL_LIST_MAX_BODY_BYTES = 1_000_000;

// In-memory silent WAV (mono PCM16, 44-byte RIFF header) used as the
// transcription connection probe: no real audio is needed to check the route.
export function silentWav(durationMs: number, sampleRate: number): Uint8Array<ArrayBuffer> {
  const frameCount = Math.max(0, Math.round((durationMs / 1000) * sampleRate));
  const dataLength = frameCount * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataLength, true);
  return new Uint8Array(buffer);
}

function endpointUrl(endpoint: string, suffix: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new AiInferenceError("ai_endpoint_unavailable", "The AI endpoint is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AiInferenceError("ai_endpoint_unavailable", "The AI endpoint must use HTTP or HTTPS");
  }
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${suffix}`.replace(/\/+/g, "/");
  url.search = "";
  url.hash = "";
  return url.toString();
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

async function responseBody(response: Response) {
  try {
    return await response.json() as unknown;
  } catch {
    throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned an invalid JSON response");
  }
}

// Reads at most maxBytes from a response body stream so a huge error body
// cannot stall classification.
async function boundedText(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const keep = Math.min(value.byteLength, maxBytes - length);
      chunks.push(keep === value.byteLength ? value : value.subarray(0, keep));
      length += keep;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

// A successful model list is buffered before JSON.parse; the byte bound is
// applied to the stream itself, so an oversized provider answer cannot grow
// the server's memory or stall behind the time-only AbortSignal.
async function boundedJson(response: Response, maxBytes: number): Promise<unknown> {
  if (!response.body) {
    throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned an invalid JSON response");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (length + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AiInferenceError("ai_response_too_large", "The AI endpoint returned an oversized response");
      }
      chunks.push(value);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned an invalid JSON response");
  }
}

async function classifyHttpError(response: Response): Promise<AiInferenceError> {
  if (response.status === 403) {
    // The reference appliance answers 403 with
    // {"error":{"type":"scope_denied",...}} when the key lacks the audio
    // permission. Keep it separate from a plain rejection so the UI can
    // explain it; the provider's own text is never forwarded.
    let parsed: unknown;
    try {
      if (response.body) parsed = JSON.parse(await boundedText(response.body, 4_096));
    } catch {
      parsed = undefined;
    }
    const error = record(parsed) ? parsed.error : undefined;
    if (record(error) && error.type === "scope_denied") {
      return new AiInferenceError("ai_scope_denied", "The API key is not allowed to use this AI route");
    }
  }
  if (response.status === 401 || response.status === 403) {
    return new AiInferenceError("ai_auth_failed", "The AI endpoint rejected the configured API key");
  }
  if (response.status === 404) {
    return new AiInferenceError("ai_model_unavailable", "The configured model or OpenAI-compatible route was not found");
  }
  return new AiInferenceError("ai_endpoint_unavailable", `The AI endpoint returned HTTP ${response.status}`);
}

async function request(fetcher: typeof fetch, url: string, init: RequestInit, timeoutMs: number) {
  try {
    // redirect: "error" so a Bearer key is never taken to another host by a
    // redirect; the refusal surfaces as the usual endpoint error below.
    return await fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new AiInferenceError("ai_timeout", "The AI endpoint timed out");
    }
    throw new AiInferenceError("ai_endpoint_unavailable", "The AI endpoint could not be reached");
  }
}

// Shared by transcribe and the transcription probe: builds the multipart
// form (a File's own name is replaced by the requested one, so a
// client-controlled name never reaches the provider) and posts it with the
// same redirect refusal, timeout and error classification as the JSON
// routes. The reference ASR appliance only confirmed file, model and
// language; response_format is deliberately not sent.
async function transcriptionRequest(
  fetcher: typeof fetch,
  config: AiProviderConfig,
  file: Blob,
  options: { filename?: string; language?: string; model: string; signal?: AbortSignal },
): Promise<Response> {
  const form = new FormData();
  if (options.filename) {
    if (file instanceof File) {
      // A File keeps its own name in FormData even when append carries a
      // filename, so the bytes of a File go through a plain Blob: the
      // provider sees the requested name, never a client-controlled one.
      form.append("file", new Blob([new Uint8Array(await file.arrayBuffer())], { type: file.type }), options.filename);
    } else {
      form.append("file", file, options.filename);
    }
  } else {
    form.append("file", file);
  }
  form.append("model", options.model);
  if (options.language) form.append("language", options.language);
  const headers = new Headers();
  if (config.apiKey) headers.set("Authorization", `Bearer ${config.apiKey}`);
  // Audio is a one-off call: no stable conversation/thread id is at hand.
  const sessionId = opencodeSessionId(config.endpoint);
  if (sessionId !== undefined) headers.set(OPENCODE_SESSION_HEADER, sessionId);
  let response: Response;
  try {
    response = await fetcher(endpointUrl(config.endpoint, "audio/transcriptions"), {
      body: form,
      headers,
      method: "POST",
      // Same redirect refusal as the JSON routes: the Bearer key must
      // never follow a redirect, so it becomes the endpoint error below.
      redirect: "error",
      signal: options.signal ?? AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new AiInferenceError("ai_timeout", "The AI endpoint timed out");
    }
    throw new AiInferenceError("ai_endpoint_unavailable", "The AI endpoint could not be reached");
  }
  if (!response.ok) throw await classifyHttpError(response);
  return response;
}

export function openAiCompatibleProvider(
  config: AiProviderConfig,
  dependencies: OpenAiCompatibleDependencies = {},
): OpenAiCompatibleProvider {
  const fetcher = dependencies.fetch ?? fetch;
  const headers = () => {
    const value = new Headers({ "Content-Type": "application/json" });
    if (config.apiKey) value.set("Authorization", `Bearer ${config.apiKey}`);
    // Chat completions and the models probes are one-off calls; each gets a
    // fresh id, and no other endpoint receives the header.
    const sessionId = opencodeSessionId(config.endpoint);
    if (sessionId !== undefined) value.set(OPENCODE_SESSION_HEADER, sessionId);
    return value;
  };
  return {
    model: config.model,
    provider: config.mode,
    async run(prompt, limits) {
      const response = await request(fetcher, endpointUrl(config.endpoint, "chat/completions"), {
        body: JSON.stringify({
          max_tokens: limits.maxTokens,
          messages: prompt.messages,
          model: config.model,
          ...(prompt.jsonObject ? { response_format: { type: "json_object" } } : {}),
          temperature: prompt.temperature ?? 0.1,
        }),
        headers: headers(),
        method: "POST",
      }, limits.timeoutMs);
      if (!response.ok) throw await classifyHttpError(response);
      const body = await responseBody(response);
      if (!record(body) || !Array.isArray(body.choices) || !record(body.choices[0])) {
        throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned no completion");
      }
      const message = body.choices[0].message;
      const text = record(message) && typeof message.content === "string" ? message.content : "";
      if (!text) throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned an empty completion");
      const usage = record(body.usage) ? body.usage : {};
      return {
        model: typeof body.model === "string" && body.model ? body.model : config.model,
        provider: config.mode,
        text,
        usage: {
          inputTokens: positiveNumber(usage.prompt_tokens),
          outputTokens: positiveNumber(usage.completion_tokens),
        },
      };
    },
    async listModels() {
      const response = await request(fetcher, endpointUrl(config.endpoint, "models"), {
        headers: headers(),
        method: "GET",
      }, MODELS_TIMEOUT_MS);
      if (!response.ok) throw await classifyHttpError(response);
      const body = await boundedJson(response, MODEL_LIST_MAX_BODY_BYTES);
      if (!record(body) || !Array.isArray(body.data)) {
        throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned an invalid model list");
      }
      // Keep the whole entry until classification: type/scope/modalities are
      // the primary signals, so they must not be dropped with the other fields.
      const models = new Map<string, DiscoveredModel>();
      for (const item of body.data) {
        if (!record(item) || typeof item.id !== "string" || !item.id || models.has(item.id)) continue;
        models.set(item.id, { id: item.id, kind: classifyModel(item) });
      }
      return [...models.values()].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
    },
    async testConnection() {
      const response = await request(fetcher, endpointUrl(config.endpoint, "models"), {
        headers: headers(),
        method: "GET",
      }, MODELS_TIMEOUT_MS);
      if (!response.ok) throw await classifyHttpError(response);
      const body = await responseBody(response);
      const models = record(body) && Array.isArray(body.data)
        ? body.data.flatMap((item) => record(item) && typeof item.id === "string" ? [item.id] : [])
        : [];
      if (!models.includes(config.model)) {
        throw new AiInferenceError("ai_model_unavailable", "The configured model is not available at this endpoint");
      }
      return { model: config.model, ok: true, provider: config.mode };
    },
    async testTranscription(model) {
      const response = await transcriptionRequest(
        fetcher,
        config,
        new Blob([silentWav(1_000, 16_000)], { type: "audio/wav" }),
        { filename: "probe.wav", language: "en", model },
      );
      // A 2xx with a JSON object body is a working route, even when the
      // silence yields an empty transcript.
      const body = await responseBody(response);
      if (!record(body)) {
        throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned an invalid transcription response");
      }
      return { model, ok: true };
    },
    async transcribe(audio, options) {
      const response = await transcriptionRequest(fetcher, config, audio, options);
      const body = await responseBody(response);
      if (!record(body)) {
        throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned an invalid transcription response");
      }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) throw new AiInferenceError("invalid_ai_response", "The AI endpoint returned no transcript");
      return {
        duration: positiveNumber(body.duration) || undefined,
        language: typeof body.language === "string" && body.language ? body.language : undefined,
        text,
        truncated: response.headers.get("x-asr-truncated")?.toLowerCase() === "true" ? true : undefined,
      };
    },
  };
}
