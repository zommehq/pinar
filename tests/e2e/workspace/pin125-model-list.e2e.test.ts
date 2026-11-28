// PIN-125: the settings model fields read the provider's /v1/models list
// through the local server. The provider is a loopback fake and ai.json is
// written into PINAR_HOME directly: no test writes /api/ai/settings.
import { createServer, type Server } from "node:http";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";
import { openWorkspaceAccountMenu } from "../helpers/ui";

const home = e2eHomeDir();
const run = Date.now().toString(36);
const shots = process.env.PINAR_MODEL_SHOTS;
let fake: FakeModel;
let failing: { endpoint: string; stop: () => Promise<void> };

interface FailingEndpoint {
  endpoint: string;
  stop: () => Promise<void>;
}

// The dialog reads the typed list the local server now returns. Stubs default
// to `language` so the existing discovery scenarios stay about discovery.
function asModels(...ids: string[]) {
  return ids.map((id) => ({ id, kind: "language" as const }));
}

async function startFailingEndpoint(): Promise<FailingEndpoint> {
  const server: Server = createServer((request, response) => {
    if (request.method === "GET" && new URL(request.url ?? "/", "http://127.0.0.1").pathname === "/v1/models") {
      response.writeHead(401, { "content-type": "application/json" });
      response.end('{"error":"provider-secret-detail"}');
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("failing provider did not bind");
  return {
    endpoint: `http://127.0.0.1:${address.port}/v1`,
    stop: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

test.skip(home === null, "the model-list suite needs the local e2e server and its PINAR_HOME");

test.beforeAll(async () => {
  fake = await startFakeModel({ embeddings: true });
  failing = await startFailingEndpoint();
  if (shots) mkdirSync(shots, { recursive: true });
});

test.afterAll(async () => {
  if (home) removeLocalAiSettings(home);
  await fake?.stop();
  await failing?.stop();
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("pinar-e2e-storage-ready")) return;
    localStorage.clear();
    sessionStorage.setItem("pinar-e2e-storage-ready", "true");
  });
});

async function stubSettings(page: Page, endpoint: string, model: string, saved: { hasApiKey?: boolean; mode?: "byok" | "local" } = {}) {
  const writes: string[] = [];
  await page.route("**/api/ai/settings", (route) => {
    if (route.request().method() !== "GET") {
      writes.push(route.request().method());
      return route.abort("blockedbyclient");
    }
    return route.fulfill({
      contentType: "application/json",
      json: {
        apiKeyPreview: saved.hasApiKey ? "sk-p••••cdef" : "",
        endpoint,
        hasApiKey: saved.hasApiKey === true,
        mode: saved.mode ?? "local",
        model,
        ok: true,
        transcriptionModel: "",
      },
    });
  });
  return writes;
}

// BYOK settings route with captured writes: the browser never reaches a
// real settings endpoint, and the fixture answers only with fake data.
async function stubWritableSettings(page: Page, endpoint: string, options: { tested?: boolean } = {}) {
  const written: Array<Record<string, unknown>> = [];
  await page.route("**/api/ai/settings", async (route) => {
    const request = route.request();
    if (request.method() === "PATCH") {
      const input = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
      written.push(input);
      const answer: Record<string, unknown> = {
        apiKeyPreview: "sk-t••••ekey",
        endpoint: input.endpoint,
        hasApiKey: true,
        mode: input.mode === "disabled" ? "disabled" : "byok",
        model: "fake-model",
        ok: true,
        transcriptionModel: "",
      };
      // The server omits `tested` when it stores a BYOK aimed at a new
      // endpoint without probing it (the caveat toast), and when the AI is
      // turned off (nothing to test).
      if (options.tested !== false && input.mode !== "disabled") answer.tested = { ok: true, model: "fake-model" };
      await route.fulfill({ json: answer });
      return;
    }
    if (request.method() !== "GET") {
      await route.abort("blockedbyclient");
      return;
    }
    await route.fulfill({ json: {
      apiKeyPreview: "",
      endpoint,
      hasApiKey: false,
      mode: "byok",
      model: "fake-model",
      ok: true,
      transcriptionModel: "",
    } });
  });
  return written;
}

// Holds the FIRST discovery request for `key` — the one already in flight
// when Test or Save runs — and answers it late with a stale list. Every later
// request (including the re-run caused by the Test/Save status change) gets
// the current list right away. The stale answer has a matching key, so only
// the dialog's in-flight guard can keep it from replacing the current list.
function holdDiscoveryForKey(page: Page, key: string, currentModels: string[]) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const bodies: string[] = [];
  let held = false;
  let lateFulfilled = false;
  let keyRequests = 0;
  void page.route("**/api/ai/models", async (route) => {
    const body = route.request().postData() ?? "{}";
    bodies.push(body);
    if (body.includes(key)) {
      keyRequests += 1;
      if (keyRequests === 1) {
        held = true;
        await gate;
        await route.fulfill({ json: { models: asModels("stale-model"), ok: true } });
        lateFulfilled = true;
        return;
      }
    }
    await route.fulfill({ json: { models: asModels(...currentModels), ok: true } });
  });
  return { bodies, isHeld: () => held, release, lateFulfilled: () => lateFulfilled };
}

// Aborted discovery fetches do not emit a Playwright response event. Keep the
// transport alive (the dialog's own abort flag still guards the answer) and
// mark the document when the client actually parses the late stale body.
async function trackLateModelBodyRead(page: Page) {
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (input !== "/api/ai/models") return original(input, init);
      init?.signal?.addEventListener("abort", () => document.documentElement.setAttribute("data-list-aborted", "true"), { once: true });
      return original(input, { ...init, signal: undefined }).then((answer) => {
        const read = answer.json.bind(answer);
        answer.json = (async () => {
          const data = await read() as { models?: unknown };
          if (Array.isArray(data.models) && data.models.some((model: unknown) => typeof model === "object" && model !== null && "id" in model && model.id === "stale-model")) {
            document.documentElement.setAttribute("data-late-body-read", "true");
          }
          return data;
        }) as typeof answer.json;
        return answer;
      });
    }) as typeof window.fetch;
  });
}

async function openAiSettings(page: Page) {
  await page.goto("/app");
  await openWorkspaceAccountMenu(page);
  await page.getByRole("menuitem", { exact: true, name: "Settings" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { exact: true, name: "AI Assistant" }).click();
  await expect(dialog.getByRole("heading", { exact: true, name: "AI Assistant" })).toBeVisible();
  return dialog;
}

async function setTheme(page: Page, mode: "light" | "dark") {
  await page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
    document.documentElement.classList.toggle("dark", value === "dark");
  }, mode);
}

test("the dialog picks from the endpoint list and keeps a custom id", async ({ page }) => {
  if (!home) return;
  writeLocalAiSettings(home, fake.endpoint);
  const writes = await stubSettings(page, fake.endpoint, "saved-outside-list");
  const dialog = await openAiSettings(page);

  // The real /api/ai/models route reaches the fake endpoint through the local
  // server: the combobox appears only after a successful list.
  const model = dialog.getByLabel("Model", { exact: true });
  await expect(model).toHaveAttribute("role", "combobox");
  await expect(model).toHaveValue("saved-outside-list");

  // The transcription field shares the list and keeps the empty voice-off id.
  const transcription = dialog.getByLabel("Transcription model", { exact: true });
  await expect(transcription).toHaveAttribute("role", "combobox");
  await expect(transcription).toHaveValue("");
  await transcription.locator("..").getByRole("button", { name: "Transcription model options" }).click();
  await expect(page.getByRole("option", { name: "Voice off" })).toBeVisible();
  await expect(page.getByRole("option", { name: "fake-model" })).toBeVisible();
  await page.getByRole("option", { name: "Voice off" }).click();
  await expect(transcription).toHaveValue("");

  await model.locator("..").getByRole("button", { name: "Model options" }).click();
  await expect(page.getByRole("option", { name: "saved-outside-list" })).toBeVisible();
  await expect(page.getByRole("option", { name: "fake-model" })).toBeVisible();
  // The embedding model belongs to no field: the LLM list excludes it, and
  // the transcription list falls back to the full list (asserted below).
  await expect(page.getByRole("option", { name: "fake-embed" })).toHaveCount(0);
  await page.getByRole("option", { name: "fake-model" }).click();
  await expect(model).toHaveValue("fake-model");

  // The shared Base UI combobox is editable: a model the endpoint did not
  // list can still be typed without opening the dropdown.
  await model.fill("custom-model-id");
  await expect(model).toHaveValue("custom-model-id");

  expect(writes).toEqual([]);
});

test("the language field lists only language models and the transcription field only ASR models", async ({ page }) => {
  await stubSettings(page, fake.endpoint, "saved-outside-list");
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: [
      { id: "embeddinggemma-300m", kind: "embedding" },
      { id: "google/embeddinggemma-2", kind: "embedding" },
      { id: "parakeet-tdt-0.6b-v3", kind: "transcription" },
      { id: "qwen3.8-27b", kind: "language" },
    ], ok: true } });
  });
  const dialog = await openAiSettings(page);
  const model = dialog.getByRole("combobox", { name: "Model", exact: true });
  await expect(model).toHaveAttribute("role", "combobox");
  await model.locator("..").getByRole("button", { name: "Model options" }).click();
  await expect(page.getByRole("option", { name: "qwen3.8-27b" })).toBeVisible();
  await expect(page.getByRole("option", { name: "saved-outside-list" })).toBeVisible();
  await expect(page.getByRole("option", { name: "embeddinggemma-300m" })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "parakeet-tdt-0.6b-v3" })).toHaveCount(0);
  await model.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);

  const transcription = dialog.getByRole("combobox", { name: "Transcription model", exact: true });
  await transcription.locator("..").getByRole("button", { name: "Transcription model options" }).click();
  await expect(page.getByRole("option", { name: "Voice off" })).toBeVisible();
  await expect(page.getByRole("option", { name: "parakeet-tdt-0.6b-v3" })).toBeVisible();
  await expect(page.getByRole("option", { name: "qwen3.8-27b" })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "embeddinggemma-300m" })).toHaveCount(0);
});

test("a list without transcription models keeps the full list in the transcription field", async ({ page }) => {
  await stubSettings(page, fake.endpoint, "saved-model");
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: [
      { id: "embeddinggemma-300m", kind: "embedding" },
      { id: "qwen3.8-27b", kind: "language" },
    ], ok: true } });
  });
  const dialog = await openAiSettings(page);
  const transcription = dialog.getByRole("combobox", { name: "Transcription model", exact: true });
  await expect(transcription).toHaveAttribute("role", "combobox");
  await transcription.locator("..").getByRole("button", { name: "Transcription model options" }).click();
  await expect(page.getByRole("option", { name: "Voice off" })).toBeVisible();
  await expect(page.getByRole("option", { name: "qwen3.8-27b" })).toBeVisible();
  await expect(page.getByRole("option", { name: "embeddinggemma-300m" })).toBeVisible();
});

test("a saved transcription value outside the filtered list stays visible", async ({ page }) => {
  await stubSettings(page, fake.endpoint, "qwen3.8-27b");
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: [
      { id: "parakeet-tdt-0.6b-v3", kind: "transcription" },
      { id: "qwen3.8-27b", kind: "language" },
    ], ok: true } });
  });
  // Reuse the stubbed settings value for the transcription field by typing it
  // before opening the list: the saved value must not be silently dropped.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (input !== "/api/ai/settings") return original(input, init);
      return original(input, init).then(async (response) => {
        const data = await response.json() as Record<string, unknown>;
        return new Response(JSON.stringify({ ...data, transcriptionModel: "saved-custom-asr" }), {
          headers: { "content-type": "application/json" },
          status: response.status,
        });
      });
    }) as typeof window.fetch;
  });
  const dialog = await openAiSettings(page);
  const transcription = dialog.getByRole("combobox", { name: "Transcription model", exact: true });
  await expect(transcription).toHaveValue("saved-custom-asr");
  await transcription.locator("..").getByRole("button", { name: "Transcription model options" }).click();
  await expect(page.getByRole("option", { name: "saved-custom-asr" })).toBeVisible();
  await expect(page.getByRole("option", { name: "parakeet-tdt-0.6b-v3" })).toBeVisible();
  await expect(page.getByRole("option", { name: "qwen3.8-27b" })).toHaveCount(0);
});

test("light and dark screenshots of both filtered dropdowns at the default dialog width", async ({ page }) => {
  if (!home || !shots) return;
  await stubSettings(page, fake.endpoint, "fake-model");
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: [
      { id: "embeddinggemma-300m", kind: "embedding" },
      { id: "parakeet-tdt-0.6b-v3", kind: "transcription" },
      { id: "qwen3.8-27b", kind: "language" },
    ], ok: true } });
  });
  const dialog = await openAiSettings(page);
  const model = dialog.getByRole("combobox", { name: "Model", exact: true });
  const transcription = dialog.getByRole("combobox", { name: "Transcription model", exact: true });
  await expect(model).toHaveAttribute("role", "combobox");
  for (const mode of ["light", "dark"] as const) {
    await setTheme(page, mode);
    await model.locator("..").getByRole("button", { name: "Model options" }).click();
    await expect(page.getByRole("option", { name: "qwen3.8-27b" })).toBeVisible();
    await page.screenshot({ path: join(shots, `${run}-pin132-${mode}-language-open.png`), animations: "disabled" });
    await model.press("Escape");
    await transcription.locator("..").getByRole("button", { name: "Transcription model options" }).click();
    await expect(page.getByRole("option", { name: "parakeet-tdt-0.6b-v3" })).toBeVisible();
    await page.screenshot({ path: join(shots, `${run}-pin132-${mode}-transcription-open.png`), animations: "disabled" });
    await transcription.press("Escape");
  }
});

test("a saved BYOK config lists on open and re-lists after a key edit", async ({ page }) => {
  const writes = await stubSettings(page, fake.endpoint, "saved-model", { hasApiKey: true, mode: "byok" });
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/ai/models", async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    await route.fulfill({ json: { models: asModels("byok-model"), ok: true } });
  });
  const dialog = await openAiSettings(page);
  const model = dialog.getByLabel("Model", { exact: true });
  await expect(model).toHaveAttribute("role", "combobox");
  await expect.poll(() => bodies.length).toBeGreaterThan(0);
  expect(bodies[0]).toMatchObject({ endpoint: fake.endpoint, mode: "byok" });
  expect(bodies[0]).not.toHaveProperty("apiKey");
  await model.locator("..").getByRole("button", { name: "Model options" }).click();
  await expect(page.getByRole("option", { name: "byok-model" })).toBeVisible();
  await page.keyboard.press("Escape");

  const initial = bodies.length;
  await dialog.getByLabel("API key", { exact: true }).fill("sk-typed-in-form");
  await expect.poll(() => bodies.length).toBe(initial + 1);
  expect(bodies.at(-1)).toMatchObject({ apiKey: "sk-typed-in-form", endpoint: fake.endpoint, mode: "byok" });
  expect(writes).toEqual([]);
});

test("a provider refusal leaves both model fields as free text", async ({ page }) => {
  if (!home) return;
  writeLocalAiSettings(home, failing.endpoint);
  const writes = await stubSettings(page, failing.endpoint, "saved-model");
  let modelRequests = 0;
  page.on("response", (response) => {
    if (response.url().endsWith("/api/ai/models")) modelRequests += 1;
  });
  const dialog = await openAiSettings(page);

  // Wait for the route to answer, then prove the fallback is the original
  // input, with the saved value still visible and no error toast.
  await expect.poll(() => modelRequests).toBe(1);
  await expect(dialog.getByRole("textbox", { name: "Model", exact: true })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: "Model", exact: true })).toHaveValue("saved-model");
  await expect(dialog.getByRole("textbox", { name: "Transcription model", exact: true })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Transcription model", exact: true })).toHaveCount(0);
  await expect(page.getByText("provider-secret-detail")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("a late answer for an old endpoint does not replace the current list", async ({ page }) => {
  if (!home) return;
  writeLocalAiSettings(home, fake.endpoint);
  const writes = await stubSettings(page, fake.endpoint, "fake-model");
  const bodies: string[] = [];
  let staleRoute: Route | null = null;
  let releaseStale!: () => void;
  const staleGate = new Promise<void>((resolve) => { releaseStale = resolve; });
  // Aborted fetches do not emit a Playwright response event. Observe the
  // abort and the late body read at the transport instead.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (input !== "/api/ai/models") return original(input, init);
      init?.signal?.addEventListener("abort", () => document.documentElement.setAttribute("data-list-aborted", "true"), { once: true });
      return original(input, { ...init, signal: undefined }).then((answer) => {
        const read = answer.json.bind(answer);
        answer.json = (async () => {
          const data = await read() as { models?: unknown };
          if (Array.isArray(data.models) && data.models.some((model: unknown) => typeof model === "object" && model !== null && "id" in model && model.id === "stale-model")) {
            document.documentElement.setAttribute("data-late-body-read", "true");
          }
          return data;
        }) as typeof answer.json;
        return answer;
      });
    }) as typeof window.fetch;
  });
  await page.route("**/api/ai/models", async (route) => {
    const body = route.request().postData() ?? "{}";
    bodies.push(body);
    if (body.includes(fake.endpoint)) {
      staleRoute = route;
      await staleGate;
      await route.fulfill({ json: { models: asModels("stale-model"), ok: true } });
      return;
    }
    await route.fulfill({ json: { models: asModels("fresh-model"), ok: true } });
  });
  try {
    const dialog = await openAiSettings(page);
    const model = dialog.getByLabel("Model", { exact: true });
    // The old request is still in flight: the production picker has not
    // appeared yet, so there is no earlier response to wait for.
    await expect.poll(() => bodies.length).toBe(1);
    await expect(dialog.getByRole("textbox", { name: "Model", exact: true })).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Model", exact: true })).toHaveCount(0);

    const fresh = page.waitForResponse((response) => response.url().endsWith("/api/ai/models")
      && (response.request().postData() ?? "").includes("127.0.0.1:9"));
    await dialog.getByLabel("Endpoint", { exact: true }).fill("http://127.0.0.1:9/v1");
    const answer = await (await fresh).json() as { models: Array<{ id: string; kind: string }> };
    expect(answer.models).toEqual(asModels("fresh-model"));
    await expect(model).toHaveAttribute("role", "combobox");
    const trigger = model.locator("..").getByRole("button", { name: "Model options" });
    await trigger.click();
    await expect(page.getByRole("option", { name: "fresh-model" })).toBeVisible();
    await model.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    expect(staleRoute).not.toBeNull();

    await expect(page.locator("html")).toHaveAttribute("data-list-aborted", "true");
    releaseStale();
    await expect(page.locator("html")).toHaveAttribute("data-late-body-read", "true");
    await trigger.click();
    await expect(page.getByRole("option", { name: "fresh-model" })).toBeVisible();
    await expect(page.getByRole("option", { name: "stale-model" })).toHaveCount(0);
    expect(writes).toEqual([]);
  } finally {
    releaseStale();
  }
});

test("light and dark dialog screenshots with the list open and closed at the narrow width", async ({ page }) => {
  if (!home || !shots) return;
  writeLocalAiSettings(home, fake.endpoint);
  await stubSettings(page, fake.endpoint, "fake-model");
  await page.setViewportSize({ width: 420, height: 900 });
  const dialog = await openAiSettings(page);
  const model = dialog.getByLabel("Model", { exact: true });
  await expect(model).toHaveAttribute("role", "combobox");
  for (const mode of ["light", "dark"] as const) {
    await setTheme(page, mode);
    await page.waitForTimeout(200);
    await model.press("ArrowDown");
    const list = page.getByRole("listbox");
    await expect(list).toBeVisible();
    const box = (await list.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(420);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(420);
    await page.screenshot({ path: join(shots, `${run}-pin125-${mode}-open.png`), animations: "disabled" });
    await model.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: join(shots, `${run}-pin125-${mode}-closed.png`), animations: "disabled" });
  }
});

test("a typed BYOK key follows the endpoint where it was typed, not a later one", async ({ page }) => {
  const writes = await stubSettings(page, fake.endpoint, "saved-model", { hasApiKey: true, mode: "byok" });
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/ai/models", async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    await route.fulfill({ json: { models: asModels("byok-model"), ok: true } });
  });
  const dialog = await openAiSettings(page);
  await dialog.getByLabel("API key", { exact: true }).fill("sk-typed-for-original");
  await expect.poll(() => bodies.length).toBeGreaterThan(0);
  expect(bodies[0]).toMatchObject({
    apiKey: "sk-typed-for-original",
    apiKeyEndpoint: fake.endpoint,
    endpoint: fake.endpoint,
    mode: "byok",
  });

  const initial = bodies.length;
  await dialog.getByLabel("Endpoint", { exact: true }).fill("http://127.0.0.1:9/v1");
  await expect.poll(() => bodies.length).toBe(initial + 1);
  expect(bodies.at(-1)).not.toHaveProperty("apiKey");
  expect(bodies.at(-1)).not.toHaveProperty("apiKeyEndpoint");
  expect(bodies.at(-1)).toMatchObject({ endpoint: "http://127.0.0.1:9/v1", mode: "byok" });
  expect(writes).toEqual([]);
});

test("Escape closes an open popup or dismisses Settings from either picker, keeping drafts", async ({ page }) => {
  await stubSettings(page, fake.endpoint, "saved-outside-list");
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  // Keep a handle on the live input and read it after the event has run:
  // the dialog unmounts in the same dispatch, but the element keeps its value.
  const recordValue = async (picker: ReturnType<Page["getByLabel"]>) => {
    await picker.evaluate((node) => {
      const input = node as HTMLInputElement;
      document.addEventListener("keydown", () => {
        setTimeout(() => document.documentElement.setAttribute("data-escape-value", input.value), 0);
      }, { capture: true, once: true });
    });
  };

  let dialog = await openAiSettings(page);
  const model = dialog.getByRole("combobox", { name: "Model", exact: true });
  await expect(model).toHaveValue("saved-outside-list");
  await expect(model).toHaveAttribute("aria-expanded", "false");
  await model.press("ArrowDown");
  await expect(page.getByRole("listbox")).toBeVisible();
  await model.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(model).toHaveValue("saved-outside-list");
  await recordValue(model);
  await model.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-escape-value", "saved-outside-list");

  dialog = await openAiSettings(page);
  const transcription = dialog.getByRole("combobox", { name: "Transcription model", exact: true });
  await transcription.fill("fake-embed");
  await expect(transcription).toHaveValue("fake-embed");
  await transcription.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(transcription).toHaveValue("fake-embed");
  await recordValue(transcription);
  await transcription.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-escape-value", "fake-embed");
});

test("Escape from the endpoint, API key and provider dismisses Settings", async ({ page }) => {
  const writes = await stubSettings(page, fake.endpoint, "saved-model", { hasApiKey: true, mode: "byok" });
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  let dialog = await openAiSettings(page);
  for (const label of ["Endpoint", "API key", "Provider"]) {
    const input = dialog.getByLabel(label, { exact: true });
    await input.focus();
    await expect(input).toBeFocused();
    await input.press("Escape");
    await expect(dialog).toHaveCount(0);
    dialog = await openAiSettings(page);
  }
  expect(writes).toEqual([]);
});

test("Test and Save send a draft key to the endpoint currently in the field", async ({ page }) => {
  const written = await stubWritableSettings(page, "");
  const tested: Array<Record<string, unknown>> = [];
  await page.route("**/api/ai/settings/test", async (route) => {
    tested.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    await route.fulfill({ json: { ok: true, model: "fake-model", provider: "byok" } });
  });
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  const dialog = await openAiSettings(page);
  const key = dialog.getByLabel("API key", { exact: true });
  const endpoint = dialog.getByLabel("Endpoint", { exact: true });
  await dialog.getByLabel("Model", { exact: true }).fill("custom-model");
  await dialog.getByLabel("Transcription model", { exact: true }).fill("custom-asr");
  await key.fill("sk-draft-typed-first");
  await expect(key).toHaveValue("sk-draft-typed-first");
  await endpoint.fill(fake.endpoint);

  await dialog.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect.poll(() => tested.length).toBe(1);
  expect(tested[0]).toMatchObject({
    apiKey: "sk-draft-typed-first",
    apiKeyEndpoint: fake.endpoint,
    endpoint: fake.endpoint,
    model: "custom-model",
    transcriptionModel: "custom-asr",
  });

  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => written.length).toBe(1);
  expect(written[0]).toMatchObject({
    apiKey: "sk-draft-typed-first",
    apiKeyEndpoint: fake.endpoint,
    endpoint: fake.endpoint,
    model: "custom-model",
    transcriptionModel: "custom-asr",
  });
  await expect(key).toHaveValue("");
  await expect(page.getByText("Connection tested and settings saved for fake-model.", { exact: true })).toBeVisible();
});

test("saving the Disabled provider confirms the AI is off, with no key advice", async ({ page }) => {
  const written = await stubWritableSettings(page, fake.endpoint);
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  const dialog = await openAiSettings(page);
  await dialog.getByLabel("Provider", { exact: true }).click();
  await page.getByRole("option", { name: "Disabled", exact: true }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => written.length).toBe(1);
  expect(written[0]).toMatchObject({ mode: "disabled" });
  await expect(page.getByText("AI turned off. Settings saved.", { exact: true })).toBeVisible();
  await expect(page.getByText(/The connection was not tested|Connection tested and settings saved/)).toHaveCount(0);
});

test("an untested Save says the connection was not tested", async ({ page }) => {
  const written = await stubWritableSettings(page, fake.endpoint, { tested: false });
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  const dialog = await openAiSettings(page);
  await dialog.getByLabel("Model", { exact: true }).fill("draft-model");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => written.length).toBe(1);
  await expect(page.getByText("Settings saved for draft-model. The connection was not tested: add an API key for this endpoint, then test it.", { exact: true })).toBeVisible();
  await expect(page.getByText("Connection tested and settings saved for draft-model.", { exact: true })).toHaveCount(0);
});

test("a late discovery answer for the current key is ignored while Test runs", async ({ page }) => {
  const written = await stubWritableSettings(page, fake.endpoint);
  const tested: Array<Record<string, unknown>> = [];
  await page.route("**/api/ai/settings/test", async (route) => {
    tested.push(JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>);
    await route.fulfill({ json: { ok: true, model: "fake-model", provider: "byok" } });
  });
  const discovery = holdDiscoveryForKey(page, "sk-overlap-test", ["fresh-model"]);
  await trackLateModelBodyRead(page);
  try {
    const dialog = await openAiSettings(page);
    await dialog.getByLabel("API key", { exact: true }).fill("sk-overlap-test");
    await expect.poll(() => discovery.isHeld()).toBe(true);
    // The held request belongs to the current key and is still in flight.
    await dialog.getByRole("button", { name: "Test connection", exact: true }).click();
    await expect.poll(() => tested.length).toBe(1);
    expect(tested[0]).toMatchObject({ apiKey: "sk-overlap-test", apiKeyEndpoint: fake.endpoint });
    await expect(page.getByText("Connection works with fake-model.", { exact: true })).toBeVisible();

    const model = dialog.getByRole("combobox", { name: "Model", exact: true });
    await expect(model).toHaveAttribute("role", "combobox");
    const trigger = model.locator("..").getByRole("button", { name: "Model options" });
    await trigger.click();
    await expect(page.getByRole("option", { name: "fresh-model" })).toBeVisible();
    await model.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);

    // Only responses emitted after arming count, so this is the held one.
    let armed = false;
    const lateResponse = page.waitForResponse((response) => armed
      && response.url().endsWith("/api/ai/models")
      && (response.request().postData() ?? "").includes("sk-overlap-test"));
    armed = true;
    discovery.release();
    const answer = await lateResponse;
    expect(answer.ok()).toBe(true);
    await expect.poll(() => discovery.lateFulfilled()).toBe(true);
    await expect(page.locator("html")).toHaveAttribute("data-late-body-read", "true");

    // The late body was read by the client but must not replace or duplicate
    // the list, nor return the picker to its loading (textbox) state.
    await trigger.click();
    await expect(page.getByRole("option", { name: "fresh-model" })).toBeVisible();
    await expect(page.getByRole("option", { name: "fresh-model" })).toHaveCount(1);
    await expect(page.getByRole("option", { name: "stale-model" })).toHaveCount(0);
    await expect(model).toHaveAttribute("role", "combobox");
    expect(written).toEqual([]);
  } finally {
    discovery.release();
  }
});

test("a late discovery answer for the current key is ignored while Save runs", async ({ page }) => {
  const written = await stubWritableSettings(page, fake.endpoint);
  const discovery = holdDiscoveryForKey(page, "sk-overlap-save", ["fresh-model"]);
  await trackLateModelBodyRead(page);
  try {
    const dialog = await openAiSettings(page);
    await dialog.getByLabel("API key", { exact: true }).fill("sk-overlap-save");
    await expect.poll(() => discovery.isHeld()).toBe(true);
    // Save clears the typed key, so its re-run discovery has no key; the held
    // request is the one sent for the key that was actually saved.
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => written.length).toBe(1);
    expect(written[0]).toMatchObject({
      apiKey: "sk-overlap-save",
      apiKeyEndpoint: fake.endpoint,
      endpoint: fake.endpoint,
    });
    await expect(page.getByText("Connection tested and settings saved for fake-model.", { exact: true })).toBeVisible();

    const model = dialog.getByRole("combobox", { name: "Model", exact: true });
    await expect(model).toHaveAttribute("role", "combobox");
    const trigger = model.locator("..").getByRole("button", { name: "Model options" });
    await trigger.click();
    await expect(page.getByRole("option", { name: "fresh-model" })).toBeVisible();
    await model.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);

    let armed = false;
    const lateResponse = page.waitForResponse((response) => armed
      && response.url().endsWith("/api/ai/models")
      && (response.request().postData() ?? "").includes("sk-overlap-save"));
    armed = true;
    discovery.release();
    const answer = await lateResponse;
    expect(answer.ok()).toBe(true);
    await expect.poll(() => discovery.lateFulfilled()).toBe(true);
    await expect(page.locator("html")).toHaveAttribute("data-late-body-read", "true");

    await trigger.click();
    await expect(page.getByRole("option", { name: "fresh-model" })).toBeVisible();
    await expect(page.getByRole("option", { name: "fresh-model" })).toHaveCount(1);
    await expect(page.getByRole("option", { name: "stale-model" })).toHaveCount(0);
    await expect(model).toHaveAttribute("role", "combobox");
  } finally {
    discovery.release();
  }
});

test("switching provider mode keeps every typed draft in the form", async ({ page }) => {
  const written = await stubWritableSettings(page, fake.endpoint);
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  const dialog = await openAiSettings(page);
  await dialog.getByLabel("API key", { exact: true }).fill("sk-mode-draft");
  await dialog.getByLabel("Endpoint", { exact: true }).fill("https://mode.example/v1");
  await dialog.getByLabel("Model", { exact: true }).fill("mode-model");
  await dialog.getByLabel("Transcription model", { exact: true }).fill("mode-asr");
  const mode = dialog.getByLabel("Provider", { exact: true });
  await mode.click();
  await page.getByRole("option", { name: "Disabled", exact: true }).click();
  await expect(dialog.getByLabel("API key", { exact: true })).toHaveCount(0);
  await mode.click();
  await page.getByRole("option", { name: "BYOK", exact: true }).click();
  await expect(dialog.getByLabel("API key", { exact: true })).toHaveValue("sk-mode-draft");
  await expect(dialog.getByLabel("Endpoint", { exact: true })).toHaveValue("https://mode.example/v1");
  await expect(dialog.getByLabel("Model", { exact: true })).toHaveValue("mode-model");
  await expect(dialog.getByLabel("Transcription model", { exact: true })).toHaveValue("mode-asr");
  expect(written).toEqual([]);
});

test("a key typed before the endpoint is still sent by Save to that endpoint", async ({ page }) => {
  const written = await stubWritableSettings(page, fake.endpoint);
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  const dialog = await openAiSettings(page);
  await dialog.getByLabel("API key", { exact: true }).fill("sk-draft-second");
  await dialog.getByLabel("Endpoint", { exact: true }).fill("https://PROVIDER.example:443/v1/");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => written.length).toBe(1);
  expect(written[0]).toMatchObject({ apiKey: "sk-draft-second", apiKeyEndpoint: "https://provider.example/v1", endpoint: "https://PROVIDER.example:443/v1/" });
});

test("focus and caret survive the model list arriving while Model is edited", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await stubSettings(page, fake.endpoint, "saved-outside-list");
  await page.route("**/api/ai/models", async (route) => {
    await gate;
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  try {
    const dialog = await openAiSettings(page);
    const input = dialog.getByRole("textbox", { name: "Model", exact: true });
    await expect(input).toBeVisible();
    await input.fill("draft-model");
    await input.evaluate((node) => (node as HTMLInputElement).setSelectionRange(2, 2));
    await expect(input).toBeFocused();
    release();
    const model = dialog.getByRole("combobox", { name: "Model", exact: true });
    await expect(model).toHaveValue("draft-model");
    await expect(model).toBeFocused();
    expect(await model.evaluate((node) => (node as HTMLInputElement).selectionStart)).toBe(2);
  } finally {
    release();
  }
});

test("focus and caret survive the model list arriving while Transcription model is edited", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await stubSettings(page, fake.endpoint, "saved-model");
  await page.route("**/api/ai/models", async (route) => {
    await gate;
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  try {
    const dialog = await openAiSettings(page);
    const input = dialog.getByRole("textbox", { name: "Transcription model", exact: true });
    await expect(input).toBeVisible();
    await input.fill("draft-asr");
    await input.evaluate((node) => (node as HTMLInputElement).setSelectionRange(3, 3));
    await expect(input).toBeFocused();
    release();
    const transcription = dialog.getByRole("combobox", { name: "Transcription model", exact: true });
    await expect(transcription).toHaveValue("draft-asr");
    await expect(transcription).toBeFocused();
    expect(await transcription.evaluate((node) => (node as HTMLInputElement).selectionStart)).toBe(3);
  } finally {
    release();
  }
});

test("both model picker buttons carry localized labels", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "pinar-language", value: "pt", url: baseURL! }]);
  await stubSettings(page, fake.endpoint, "fake-model");
  await page.route("**/api/ai/models", async (route) => {
    await route.fulfill({ json: { models: asModels("fake-model"), ok: true } });
  });
  await page.goto("/app");
  await openWorkspaceAccountMenu(page, "Menu da conta");
  await page.getByRole("menuitem", { exact: true, name: "Configurações" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { exact: true, name: "Assistente de IA" }).click();
  await expect(dialog.getByRole("combobox", { name: "Modelo", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Opções do modelo", exact: true })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Opções do modelo de transcrição", exact: true })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Toggle options", exact: true })).toHaveCount(0);
});
