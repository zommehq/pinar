import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_AUDIO_BYTES,
  MAX_VOICE_BODY_BYTES,
  MULTIPART_OVERHEAD_BYTES,
  readVoicePinForm,
} from "./voice-common";

for (const withContentLength of [false, true]) {
  test(`accepts a valid multipart at the ceiling ${withContentLength ? "with" : "without"} Content-Length`, async () => {
    const field = (name: string, value: string) =>
      `--voice\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const prefix = field("requestId", "voice_body_boundary_001")
      + field("durationSeconds", "120")
      + field("language", "en")
      + '--voice\r\nContent-Disposition: form-data; name="audio"; filename="pin.webm"\r\n'
      + 'Content-Type: audio/webm\r\n\r\n'
      + "a".repeat(MAX_AUDIO_BYTES) + "\r\n";
    const suffix = "--voice--\r\n";
    const overhead = new TextEncoder().encode(prefix + field("padding", "") + suffix).byteLength;
    const bytes = new TextEncoder().encode(prefix
      + field("padding", "x".repeat(MAX_VOICE_BODY_BYTES - overhead)) + suffix);
    assert.equal(bytes.byteLength, MAX_AUDIO_BYTES + MULTIPART_OVERHEAD_BYTES);
    const headers = new Headers({ "content-type": "multipart/form-data; boundary=voice" });
    if (withContentLength) headers.set("content-length", String(bytes.byteLength));
    const request = new Request("http://localhost/api/ai/voice-pin", {
      body: bytes,
      headers,
      method: "POST",
    });

    const result = await readVoicePinForm(request);

    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.audio.size, MAX_AUDIO_BYTES);
    assert.equal(result.durationSeconds, 120);
    assert.equal(result.requestId, "voice_body_boundary_001");
  });
}

test("counts the stream even when Content-Length understates the body size", async () => {
  let cancelled = false;
  let reads = 0;
  const request = new Request("http://localhost/api/ai/voice-pin", {
    body: new ReadableStream<Uint8Array>({
      cancel() { cancelled = true; },
      pull(controller) {
        reads += 1;
        if (reads > 1) throw new Error("must stop before reading more bytes");
        controller.enqueue(new Uint8Array(MAX_VOICE_BODY_BYTES + 1));
      },
    }, { highWaterMark: 0 }),
    headers: { "content-length": "1", "content-type": "multipart/form-data; boundary=voice" },
    method: "POST",
  });

  const result = await readVoicePinForm(request);

  assert.deepEqual(result, {
    code: "invalid_audio",
    error: "audio file is missing or too large",
    ok: false,
    status: 400,
  });
  assert.equal(cancelled, true);
  assert.equal(reads, 1);
});
