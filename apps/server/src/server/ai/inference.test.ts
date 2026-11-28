import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { OPENCODE_SESSION_HEADER } from "./opencode-go";
import {
  AiInferenceError,
  openAiCompatibleProvider,
  silentWav,
  type AiPrompt,
  type AiProviderConfig,
} from "./inference";

const prompt: AiPrompt = {
  jsonObject: true,
  messages: [
    { role: "system", content: "Return JSON." },
    { role: "user", content: "Hello" },
  ],
  temperature: 0.1,
};

const config: AiProviderConfig = {
  endpoint: "http://127.0.0.1:11434/v1",
  mode: "local",
  model: "qwen2.5-coder:7b",
};

// Mimics the real fetch redirect contract: with redirect: "error" the 3xx
// answer rejects instead of following; the default mode follows to the
// location, so a provider that omits redirect: "error" issues a second
// request and answers from the stolen endpoint.
function redirectingFetcher() {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (url === "http://127.0.0.1:11434/stolen") {
      return Response.json({ choices: [{ message: { content: "leaked" } }], data: [{ id: config.model }], text: "leaked" });
    }
    if (init?.redirect === "error") throw new TypeError("fetch failed");
    return fetcher("http://127.0.0.1:11434/stolen", init);
  };
  return { calls, fetcher };
}

describe("OpenAI-compatible inference provider", () => {
  test("runs chat completions and reports provider and model", async () => {
    let requested = "";
    const provider = openAiCompatibleProvider(config, {
      fetch: async (input, init) => {
        requested = String(input);
        assert.equal(new Headers(init?.headers).has("Authorization"), false);
        const body = JSON.parse(String(init?.body));
        assert.equal(body.model, config.model);
        assert.deepEqual(body.response_format, { type: "json_object" });
        return Response.json({
          choices: [{ message: { content: '{"ok":true}' } }],
          model: "qwen2.5-coder:7b-q4",
          usage: { completion_tokens: 3, prompt_tokens: 4 },
        });
      },
    });

    const result = await provider.run(prompt, { maxTokens: 128, timeoutMs: 1_000 });
    assert.equal(requested, "http://127.0.0.1:11434/v1/chat/completions");
    assert.equal(result.text, '{"ok":true}');
    assert.equal(result.provider, "local");
    assert.equal(result.model, "qwen2.5-coder:7b-q4");
    assert.deepEqual(result.usage, { inputTokens: 4, outputTokens: 3 });
  });

  test("uses a bearer key for BYOK without exposing it in errors", async () => {
    const provider = openAiCompatibleProvider({ ...config, apiKey: "sk-secret", mode: "byok" }, {
      fetch: async (_input, init) => {
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer sk-secret");
        return Response.json({ error: { message: "key sk-secret rejected" } }, { status: 401 });
      },
    });
    await assert.rejects(
      provider.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError
        && error.code === "ai_auth_failed"
        && !error.message.includes("sk-secret"),
    );
  });

  test("classifies timeout and malformed replies", async () => {
    const timedOut = openAiCompatibleProvider(config, {
      fetch: async () => { throw new DOMException("timed out", "TimeoutError"); },
    });
    await assert.rejects(
      timedOut.run(prompt, { maxTokens: 128, timeoutMs: 1 }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_timeout",
    );

    const malformed = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ choices: [] }),
    });
    await assert.rejects(
      malformed.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "invalid_ai_response",
    );
  });

  test("classifies a scope denied 403 separately from other 403 and 401", async () => {
    const scopeDenied = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ error: { message: "chave sem escopo 'audio'", type: "scope_denied" } }, { status: 403 }),
    });
    await assert.rejects(
      scopeDenied.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError
        && error.code === "ai_scope_denied"
        && error.message === "The API key is not allowed to use this AI route"
        && !error.message.includes("chave sem escopo"),
    );

    const plainForbidden = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ error: { message: "forbidden" } }, { status: 403 }),
    });
    await assert.rejects(
      plainForbidden.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed",
    );

    const notJson = openAiCompatibleProvider(config, {
      fetch: async () => new Response("<html>forbidden</html>", { status: 403 }),
    });
    await assert.rejects(
      notJson.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed",
    );

    const unauthorized = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ error: "invalid key" }, { status: 401 }),
    });
    await assert.rejects(
      unauthorized.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed",
    );
  });

  test("only reads the first 4096 bytes of a 403 body when classifying it", async () => {
    // The scope_denied marker sits past the 4096-byte read limit, so the
    // truncated prefix is not valid JSON and the refusal stays ai_auth_failed.
    const filler = { padding: "x".repeat(4_200) };
    const padded = openAiCompatibleProvider(config, {
      fetch: async () => new Response(
        JSON.stringify({ ...filler, error: { message: "late", type: "scope_denied" } }),
        { status: 403 },
      ),
    });
    await assert.rejects(
      padded.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed",
    );
  });

  test("tests endpoint model compatibility through the models API", async () => {
    const provider = openAiCompatibleProvider(config, {
      fetch: async (input) => {
        assert.equal(String(input), "http://127.0.0.1:11434/v1/models");
        return Response.json({ data: [{ id: "other" }, { id: config.model }] });
      },
    });
    assert.deepEqual(await provider.testConnection(), {
      model: config.model,
      ok: true,
      provider: "local",
    });
  });

  test("lists sorted, de-duplicated models with the kind from their metadata", async () => {
    const provider = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ data: [
        { id: "zeta" },
        {
          id: "parakeet-tdt-0.6b-v3",
          type: "transcription",
          scope: "audio",
          endpoint: "/v1/audio/transcriptions",
          modalities: { input: ["audio"], output: ["text"] },
          available: true,
        },
        { id: "embeddinggemma-300m", type: "embedding", scope: "embeddings", endpoint: "/v1/embeddings" },
        { id: "zeta" },
        { id: "embed-labelled-chat", type: "language", scope: "llm", available: true, experimental: true },
        { id: "" },
        { id: 7 },
      ] }),
    });
    assert.deepEqual(await provider.listModels(), [
      { id: "embed-labelled-chat", kind: "language" },
      { id: "embeddinggemma-300m", kind: "embedding" },
      { id: "parakeet-tdt-0.6b-v3", kind: "transcription" },
      { id: "zeta", kind: "language" },
    ]);
  });

  test("rejects a redirect on chat completions instead of following it", async () => {
    const { calls, fetcher } = redirectingFetcher();
    const provider = openAiCompatibleProvider({ ...config, apiKey: "sk-secret", mode: "byok" }, { fetch: fetcher });
    await assert.rejects(
      provider.run(prompt, { maxTokens: 128, timeoutMs: 1_000 }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_endpoint_unavailable",
    );
    assert.deepEqual(calls, ["http://127.0.0.1:11434/v1/chat/completions"]);
  });

  test("rejects a redirect on the connection test instead of following it", async () => {
    const { calls, fetcher } = redirectingFetcher();
    const provider = openAiCompatibleProvider({ ...config, apiKey: "sk-secret", mode: "byok" }, { fetch: fetcher });
    await assert.rejects(
      provider.testConnection(),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_endpoint_unavailable",
    );
    assert.deepEqual(calls, ["http://127.0.0.1:11434/v1/models"]);
  });
});

describe("x-opencode-session on local AI calls", () => {
  const opencodeConfig: AiProviderConfig = {
    apiKey: "sk-opencode-key",
    endpoint: "https://opencode.ai/inference/go/openai/v1",
    mode: "byok",
    model: "deepseek-v4.1-flash",
  };

  function recordingFetch() {
    const calls: Array<{ headers: Headers; url: string }> = [];
    const fetch: typeof fetch = async (input, init) => {
      calls.push({ headers: new Headers(init?.headers), url: String(input) });
      return Response.json({
        choices: [{ message: { content: "ok" } }],
        data: [{ id: opencodeConfig.model }],
        text: "ok",
      });
    };
    return { calls, fetch };
  }

  test("chat, model discovery, connection test and transcription each send a fresh non-empty id", async () => {
    const { calls, fetch } = recordingFetch();
    const provider = openAiCompatibleProvider(opencodeConfig, { fetch });
    await provider.run(prompt, { maxTokens: 32, timeoutMs: 1_000 });
    await provider.listModels();
    await provider.testConnection();
    await provider.testTranscription("whisper-large");
    await provider.transcribe(new Blob(["audio"]), { model: "whisper-large" });
    assert.equal(calls.length, 5);
    const ids = calls.map((call) => call.headers.get(OPENCODE_SESSION_HEADER));
    for (const id of ids) {
      assert.ok(id, "every local call must carry x-opencode-session");
      assert.match(id!, /^[0-9a-f-]{36}$/);
    }
    assert.equal(new Set(ids).size, ids.length, "one-off calls use a fresh id each");
    for (const call of calls) assert.equal(call.headers.get("authorization"), "Bearer sk-opencode-key");
  });

  test("does not send the header to an unrelated BYOK host", async () => {
    const { calls, fetch } = recordingFetch();
    const provider = openAiCompatibleProvider({ ...opencodeConfig, endpoint: "https://opencode.ai.evil.com/v1" }, { fetch });
    await provider.run(prompt, { maxTokens: 32, timeoutMs: 1_000 });
    await provider.listModels();
    await provider.testTranscription("whisper-large");
    assert.equal(calls.length, 3);
    for (const call of calls) assert.equal(call.headers.get(OPENCODE_SESSION_HEADER), null);
  });
});

describe("OpenAI-compatible transcription", () => {
  const audio = () => new Blob([new TextEncoder().encode("áudio")], { type: "audio/webm" });

  test("builds a 16 kHz silent WAV probe with a 44-byte RIFF header", () => {
    const wav = silentWav(1_000, 16_000);
    assert.equal(wav.byteLength, 44 + 32_000);
    const ascii = (offset: number, length: number) => new TextDecoder().decode(wav.subarray(offset, offset + length));
    assert.equal(ascii(0, 4), "RIFF");
    assert.equal(ascii(8, 4), "WAVE");
    assert.equal(ascii(36, 4), "data");
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    assert.equal(view.getUint32(4, true), 36 + 32_000);
    assert.equal(view.getUint16(20, true), 1);
    assert.equal(view.getUint16(22, true), 1);
    assert.equal(view.getUint32(24, true), 16_000);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(view.getUint32(40, true), 32_000);
    const data = wav.subarray(44);
    assert.ok(data.every((byte) => byte === 0), "the data chunk is pure silence");
  });

  test("testTranscription posts the silent probe and accepts an empty 200 transcript", async () => {
    let posted: { form: FormData; url: string } | null = null;
    const provider = openAiCompatibleProvider(config, {
      fetch: async (input, init) => {
        posted = { form: init?.body as FormData, url: String(input) };
        return Response.json({ text: "" });
      },
    });
    assert.deepEqual(await provider.testTranscription("parakeet-tdt-0.6b-v3"), {
      model: "parakeet-tdt-0.6b-v3",
      ok: true,
    });
    assert.ok(posted);
    assert.equal(posted.url, "http://127.0.0.1:11434/v1/audio/transcriptions");
    assert.equal(posted.form.get("model"), "parakeet-tdt-0.6b-v3");
    assert.equal(posted.form.get("language"), "en");
    const file = posted.form.get("file");
    assert.ok(file instanceof File);
    assert.equal(file.name, "probe.wav");
    assert.equal(file.type, "audio/wav");
    assert.equal(await file.arrayBuffer().then((bytes) => new Uint8Array(bytes).byteLength), 44 + 32_000);
  });

  test("testTranscription classifies a scope denied probe as ai_scope_denied", async () => {
    const provider = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ error: { message: "chave sem escopo 'audio'", type: "scope_denied" } }, { status: 403 }),
    });
    await assert.rejects(
      provider.testTranscription("parakeet-tdt-0.6b-v3"),
      (error: unknown) => error instanceof AiInferenceError
        && error.code === "ai_scope_denied"
        && error.message === "The API key is not allowed to use this AI route",
    );
  });

  test("rejects a redirect on the transcription endpoint instead of following it", async () => {
    const { calls, fetcher } = redirectingFetcher();
    const provider = openAiCompatibleProvider({ ...config, apiKey: "sk-secret", mode: "byok" }, { fetch: fetcher });
    await assert.rejects(
      provider.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_endpoint_unavailable",
    );
    assert.deepEqual(calls, ["http://127.0.0.1:11434/v1/audio/transcriptions"]);
  });

  test("posts file, model and language as multipart without response_format", async () => {
    const calls: Array<{ body: FormData; headers: Headers; signal?: AbortSignal; url: string }> = [];
    const provider = openAiCompatibleProvider(config, {
      fetch: async (input, init) => {
        calls.push({
          body: init?.body as FormData,
          headers: new Headers(init?.headers),
          signal: init?.signal,
          url: String(input),
        });
        return Response.json({ duration: 3.2, language: "pt", text: "  olá mundo  " });
      },
    });

    const result = await provider.transcribe(audio(), {
      filename: "pin.webm",
      language: "pt",
      model: "parakeet-tdt-0.6b-v3",
    });

    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call.url, "http://127.0.0.1:11434/v1/audio/transcriptions");
    assert.equal(call.headers.get("Authorization"), null);
    assert.ok(call.signal instanceof AbortSignal);
    assert.equal(call.signal.aborted, false);
    assert.equal(call.body.get("response_format"), null);
    assert.equal(call.body.get("model"), "parakeet-tdt-0.6b-v3");
    assert.equal(call.body.get("language"), "pt");
    const file = call.body.get("file");
    assert.ok(file instanceof File);
    assert.equal(file.name, "pin.webm");
    assert.equal(file.type, "audio/webm");
    assert.equal(await file.text(), "áudio");
    assert.equal(result.text, "olá mundo");
    assert.equal(result.duration, 3.2);
    assert.equal(result.language, "pt");
    assert.equal(result.truncated, undefined);
  });

  test("sends the bearer key when configured and omits the optional multipart fields", async () => {
    const provider = openAiCompatibleProvider({ ...config, apiKey: "sk-audio", mode: "byok" }, {
      fetch: async (_input, init) => {
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer sk-audio");
        const form = init?.body as FormData;
        assert.equal(form.get("language"), null);
        const file = form.get("file");
        assert.ok(file instanceof File);
        assert.equal(file.name, undefined);
        return Response.json({ text: "ok" });
      },
    });
    const result = await provider.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" });
    assert.equal(result.text, "ok");
    assert.equal(result.duration, undefined);
    assert.equal(result.language, undefined);
    assert.equal(result.truncated, undefined);
  });

  test("reports a truncated transcription when the appliance sets X-ASR-Truncated", async () => {
    const provider = openAiCompatibleProvider(config, {
      fetch: async () => new Response(JSON.stringify({ text: "texto cortado" }), {
        headers: { "Content-Type": "application/json", "X-ASR-Truncated": "true" },
        status: 200,
      }),
    });
    const result = await provider.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" });
    assert.equal(result.text, "texto cortado");
    assert.equal(result.truncated, true);

    const notTruncated = openAiCompatibleProvider(config, {
      fetch: async () => new Response(JSON.stringify({ text: "texto inteiro" }), {
        headers: { "Content-Type": "application/json", "X-ASR-Truncated": "false" },
        status: 200,
      }),
    });
    const whole = await notTruncated.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" });
    assert.equal(whole.truncated, undefined);
  });

  test("classifies transcription failures with the inference error codes", async () => {
    const rejected = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ error: "bad key" }, { status: 401 }),
    });
    await assert.rejects(
      rejected.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed",
    );

    const forbidden = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ error: "forbidden" }, { status: 403 }),
    });
    await assert.rejects(
      forbidden.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_auth_failed",
    );

    const missing = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ error: "no route" }, { status: 404 }),
    });
    await assert.rejects(
      missing.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_model_unavailable",
    );

    const timedOut = openAiCompatibleProvider(config, {
      fetch: async () => { throw new DOMException("timed out", "TimeoutError"); },
    });
    await assert.rejects(
      timedOut.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_timeout",
    );

    const aborted = openAiCompatibleProvider(config, {
      fetch: async () => { throw new DOMException("aborted", "AbortError"); },
    });
    await assert.rejects(
      aborted.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_timeout",
    );

    const unreachable = openAiCompatibleProvider(config, {
      fetch: async () => { throw new TypeError("fetch failed"); },
    });
    await assert.rejects(
      unreachable.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "ai_endpoint_unavailable",
    );

    const noText = openAiCompatibleProvider(config, {
      fetch: async () => Response.json({ duration: 1, language: "en" }),
    });
    await assert.rejects(
      noText.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "invalid_ai_response",
    );

    const notJson = openAiCompatibleProvider(config, {
      fetch: async () => new Response("<html>oops</html>", { status: 200 }),
    });
    await assert.rejects(
      notJson.transcribe(audio(), { model: "parakeet-tdt-0.6b-v3" }),
      (error: unknown) => error instanceof AiInferenceError && error.code === "invalid_ai_response",
    );
  });
});
