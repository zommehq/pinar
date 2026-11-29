// Pure classifier shared by the local server and the settings UI. It must stay
// free of Node-only imports: the browser bundle imports it for the model list.
// "other" is a model the catalog labels with a type no settings field uses
// (image, video, realtime, evaluation, extraction, moderation): it is offered
// nowhere. A `type` outside the known vocabulary and this list is ignored as
// a signal: some OpenAI-compatible endpoints (Mistral returns "base") reuse
// `type` for something else.
export type ModelKind = "language" | "embedding" | "transcription" | "speech" | "rerank" | "other";

export interface DiscoveredModel {
  id: string;
  kind: ModelKind;
}

// Catalog `type` values (the Vercel AI Gateway catalog, which the appliance's
// apigate follows, uses language, embedding, transcription, speech and
// reranking) and common synonyms.
const TYPE_KINDS: Record<string, ModelKind> = {
  chat: "language",
  completion: "language",
  embedding: "embedding",
  embeddings: "embedding",
  language: "language",
  llm: "language",
  rerank: "rerank",
  reranking: "rerank",
  speech: "speech",
  "text-generation": "language",
  "text-to-speech": "speech",
  transcription: "transcription",
  tts: "speech",
};
// Catalog `type` values that no settings field offers: they are "other" and
// the name is never consulted for them. The Vercel fixture uses evaluation,
// extraction, image, realtime and video; moderation is the same class of
// catalog label the appliance does not offer either. Matching is
// case-insensitive.
const UNUSED_TYPES = new Set(["evaluation", "extraction", "image", "moderation", "realtime", "video"]);
// The appliance catalog uses these three scopes next to its `type` field.
const SCOPE_KINDS: Record<string, ModelKind> = {
  audio: "transcription",
  embeddings: "embedding",
  llm: "language",
};

const EMBEDDING = /\bembed/;
const TRANSCRIPTION = /\b(transcri\w*|asr|stt|speech-to-text|speech_to_text)\b/;
const SPEECH = /\b(tts|text[-_]?to[-_]?speech|texttospeech|speech-synthesis|speech)\b/;
// The name-only fallback is broader than the catalog metadata: appliance ids
// such as parakeet/canary carry no label at all.
const ID_TRANSCRIPTION = /whisper|transcri|parakeet|canary|\bstt\b|\basr\b|speech-to-text/;
const RERANK = /\bre-?rank\w*\b/;
const LANGUAGE = /\b(chat|language|text-generation|text_generation|llm|completion|instruct)\b/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// capabilities may be an array of names or an object whose keys name them;
// walking both keeps either shape from depending on a provider's choice.
function hasSignal(value: unknown, pattern: RegExp): boolean {
  if (typeof value === "string") return pattern.test(value.toLowerCase());
  if (Array.isArray(value)) return value.some((item) => hasSignal(item, pattern));
  if (isRecord(value)) {
    // An object key counts only when its value does not switch it off
    // (`{ embeddings: false }` is not an embedding signal).
    return Object.entries(value).some(([key, item]) =>
      (item !== false && item !== null && item !== undefined && pattern.test(key.toLowerCase())) || hasSignal(item, pattern));
  }
  return false;
}

function modalities(entry: unknown): { input: string[]; output: string[] } {
  if (!isRecord(entry)) return { input: [], output: [] };
  // The appliance item carries `modalities: { input, output }`; other
  // OpenAI-compatible providers put the same pair under `architecture`.
  const source = isRecord(entry.modalities) ? entry.modalities : entry.architecture;
  if (!isRecord(source)) return { input: [], output: [] };
  const read = (key: string) => Array.isArray(source[key])
    ? source[key].filter((item): item is string => typeof item === "string").map((item) => item.toLowerCase())
    : [];
  return { input: read("input_modalities").concat(read("input")), output: read("output_modalities").concat(read("output")) };
}

// `type` and `scope` are explicit catalog labels and win before any other
// signal: the appliance pairs them with ids such as "embed-labelled-chat".
export function classifyModel(entry: unknown): ModelKind {
  let id = "";
  if (typeof entry === "string") {
    id = entry;
  } else if (isRecord(entry)) {
    id = typeof entry.id === "string" ? entry.id : "";
    const type = typeof entry.type === "string" ? entry.type.trim().toLowerCase() : "";
    if (type) {
      const known = TYPE_KINDS[type];
      if (known) return known;
      if (UNUSED_TYPES.has(type)) return "other";
      // Any other type is not a catalog label: ignore it and classify from
      // scope, other metadata and the name, as if `type` were absent.
    }
    if (typeof entry.scope === "string") {
      const scoped = SCOPE_KINDS[entry.scope.toLowerCase()];
      if (scoped) return scoped;
    }
  }

  // Other metadata (task/object/capabilities/endpoint) still outranks the
  // name. `available` and `experimental` are not
  // kind signals and are deliberately ignored in this slice.
  const metadata = isRecord(entry)
    ? [entry.task, entry.object, entry.capabilities, entry.endpoint]
    : [];
  for (const pattern of [EMBEDDING, TRANSCRIPTION, SPEECH, RERANK]) {
    if (metadata.some((value) => hasSignal(value, pattern))) {
      if (pattern === EMBEDDING) return "embedding";
      if (pattern === TRANSCRIPTION) return "transcription";
      if (pattern === SPEECH) return "speech";
      return "rerank";
    }
  }

  const { input, output } = modalities(entry);
  // A multimodal language model also takes audio next to text; only audio
  // without text input is a transcription model, and only audio without text
  // output is a speech model.
  if (input.includes("audio") && !input.includes("text") && output.includes("text")) return "transcription";
  if (input.includes("text") && output.includes("audio") && !output.includes("text")) return "speech";
  if (output.some((value) => EMBEDDING.test(value))) return "embedding";

  if (metadata.some((value) => hasSignal(value, LANGUAGE))) return "language";

  const name = id.toLowerCase();
  if (EMBEDDING.test(name)) return "embedding";
  if (ID_TRANSCRIPTION.test(name)) return "transcription";
  if (/\btts\b|text-to-speech/.test(name)) return "speech";
  if (/rerank/.test(name)) return "rerank";
  return "language";
}
