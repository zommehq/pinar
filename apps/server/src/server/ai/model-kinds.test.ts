import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { classifyModel, type ModelKind } from "./model-kinds";

describe("classifyModel", () => {
  test("classifies the ids from the settings screenshot by name", () => {
    const cases: Array<[string, ModelKind]> = [
      ["embeddinggemma-300m", "embedding"],
      ["google/embeddinggemma-2", "embedding"],
      ["text-embedding-3-small", "embedding"],
      ["parakeet-tdt-0.6b-v3", "transcription"],
      ["whisper-1", "transcription"],
      ["gpt-transcribe", "transcription"],
      ["openai/gpt-transcribe", "transcription"],
      ["microsoft/mai-transcribe-2", "transcription"],
      ["qwen3.8-27b", "language"],
      ["deepseek-v4.1-flash", "language"],
      ["hy4-flash-free", "language"],
      ["glm-5.3", "language"],
      ["anthropic/claude-haiku-5.5", "language"],
      ["tts-1", "speech"],
      ["bge-reranker-v2", "rerank"],
    ];
    for (const [id, kind] of cases) assert.equal(classifyModel(id), kind, id);
    for (const [id, kind] of cases) assert.equal(classifyModel({ id }), kind, id);
  });

  test("appliance catalog: type first, scope second, name only as a fallback", () => {
    assert.equal(classifyModel({ id: "qwen3.8-27b", type: "language", scope: "llm", available: true }), "language");
    assert.equal(classifyModel({ id: "embeddinggemma-300m", type: "embedding", scope: "embeddings", endpoint: "/v1/embeddings", available: true }), "embedding");
    assert.equal(classifyModel({ id: "google/embeddinggemma-2", type: "embedding", scope: "embeddings", endpoint: "/v1/media/embeddings", available: true }), "embedding");
    assert.equal(classifyModel({ id: "parakeet-tdt-0.6b-v3", type: "transcription", scope: "audio", endpoint: "/v1/audio/transcriptions", modalities: { input: ["audio"], output: ["text"] }, available: true }), "transcription");
    // Misleading ids: the catalog label wins over the name and the scope.
    assert.equal(classifyModel({ id: "embed-labelled-chat", type: "language", scope: "llm" }), "language");
    assert.equal(classifyModel({ id: "whisper-labelled-chat", type: "language", scope: "llm" }), "language");
    assert.equal(classifyModel({ id: "qwen-labelled-asr", type: "transcription", scope: "audio" }), "transcription");
  });

  test("metadata overrides a misleading name for task, object, capabilities and endpoint", () => {
    assert.equal(classifyModel({ id: "chat-model", task: "text-embedding" }), "embedding");
    assert.equal(classifyModel({ id: "chat-model", object: "embedding" }), "embedding");
    assert.equal(classifyModel({ id: "chat-model", capabilities: ["speech-to-text"] }), "transcription");
    assert.equal(classifyModel({ id: "chat-model", capabilities: { textToSpeech: true } }), "speech");
    assert.equal(classifyModel({ id: "chat-model", capabilities: { rerank: true } }), "rerank");
    assert.equal(classifyModel({ id: "embedding-named", type: "chat" }), "language");
    assert.equal(classifyModel({ id: "embedding-named", type: "text-generation" }), "language");
  });

  test("modality pairs and unlabelled metadata classify a model without a telling id", () => {
    assert.equal(classifyModel({ id: "mystery-1", modalities: { input: ["audio"], output: ["text"] } }), "transcription");
    assert.equal(classifyModel({ id: "mystery-2", modalities: { input: ["text"], output: ["audio"] } }), "speech");
    assert.equal(classifyModel({ id: "mystery-3", modalities: { input: ["text"], output: ["embeddings"] } }), "embedding");
    assert.equal(classifyModel({ id: "mystery-4", architecture: { input_modalities: ["audio"], output_modalities: ["text"] } }), "transcription");
    assert.equal(classifyModel({ id: "mystery-5", architecture: { output_modalities: ["embedding"] } }), "embedding");
    assert.equal(classifyModel({ id: "mystery-6" }), "language");
  });

  test("availability flags do not change the kind", () => {
    const base = { id: "parakeet-tdt-0.6b-v3", type: "transcription", scope: "audio" };
    assert.equal(classifyModel({ ...base, available: false, experimental: true }), "transcription");
    assert.equal(classifyModel({ ...base, available: true, experimental: false }), "transcription");
  });
});

describe("classifyModel on the Vercel AI Gateway catalog (public /v1/models, 2026-11-27)", () => {
  const catalog = (JSON.parse(readFileSync(join(import.meta.dir, "fixtures/vercel-gateway-models-20261127.json"), "utf8")) as {
    data: { id: string; type: string }[];
  }).data;

  test("every catalog type maps to its kind, and unknown types to other", () => {
    const expected: Record<string, ModelKind> = {
      embedding: "embedding",
      evaluation: "other",
      extraction: "other",
      image: "other",
      language: "language",
      realtime: "other",
      reranking: "rerank",
      speech: "speech",
      transcription: "transcription",
      video: "other",
    };
    for (const model of catalog) {
      assert.equal(`${model.id} ${classifyModel(model)}`, `${model.id} ${expected[model.type] ?? "other"}`);
    }
  });

  test("the language field gets exactly the language models, and transcription exactly the transcription models", () => {
    const language = catalog.filter((model) => classifyModel(model) === "language").map((model) => model.id);
    const transcription = catalog.filter((model) => classifyModel(model) === "transcription").map((model) => model.id);
    assert.deepEqual(language, catalog.filter((model) => model.type === "language").map((model) => model.id));
    assert.deepEqual(transcription, catalog.filter((model) => model.type === "transcription").map((model) => model.id));
    assert.ok(language.length > 100);
    assert.ok(transcription.length > 5);
  });

  test("an explicit unknown type never falls back to the name", () => {
    assert.equal(classifyModel({ id: "openai/gpt-image-2-chat", type: "image" }), "other");
    assert.equal(classifyModel({ id: "whisper-realtime", type: "realtime" }), "other");
  });
});

describe("classifyModel metadata edge cases", () => {
  test("a capability switched off is not a signal", () => {
    assert.equal(classifyModel({ id: "llama", capabilities: { chat: true, embeddings: false } }), "language");
    assert.equal(classifyModel({ id: "llama", capabilities: { embeddings: true } }), "embedding");
  });

  test("a multimodal language model that also takes audio stays a language model", () => {
    assert.equal(classifyModel({ id: "omni", architecture: { input_modalities: ["text", "image", "audio"], output_modalities: ["text"] } }), "language");
    assert.equal(classifyModel({ id: "asr-x", architecture: { input_modalities: ["audio"], output_modalities: ["text"] } }), "transcription");
    assert.equal(classifyModel({ id: "voice-x", architecture: { input_modalities: ["text"], output_modalities: ["audio"] } }), "speech");
    assert.equal(classifyModel({ id: "talker", architecture: { input_modalities: ["text", "audio"], output_modalities: ["text", "audio"] } }), "language");
  });
});
