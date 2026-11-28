import { expect, test, type Page } from "@playwright/test";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";
import { holdVoiceUploads, installWebVoice } from "../helpers/web-voice";

// Voice in the assistant composer against the real local server and the fake
// model; the microphone and the transcription upload are stand-ins.
const home = e2eHomeDir();
const run = Date.now().toString(36);
let fake: FakeModel;

test.skip(home === null, "the assistant suite needs the local e2e server and its PINAR_HOME");

test.beforeAll(async () => {
  fake = await startFakeModel();
});

test.afterAll(async () => {
  if (home) removeLocalAiSettings(home);
  await fake?.stop();
});

test.beforeEach(async ({ page }) => {
  fake.reset();
  if (home) writeLocalAiSettings(home, fake.endpoint);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("pinar-e2e-storage-ready")) return;
    localStorage.clear();
    sessionStorage.setItem("pinar-e2e-storage-ready", "true");
  });
  await installWebVoice(page);
});

function panel(page: Page) {
  return page.getByRole("region", { name: "Assistant" });
}

async function openPanel(page: Page) {
  const toggle = page.getByRole("button", { exact: true, name: "Assistant" });
  await expect(toggle.or(panel(page)).first()).toBeVisible();
  if (!(await panel(page).isVisible())) await toggle.click();
  await expect(panel(page)).toBeVisible();
}

// The first turn is stored before the option starts the next one.
async function waitForStoredMessages(page: Page, title: string, count: number) {
  await expect.poll(() => page.evaluate(async (threadTitle) => {
    const list: unknown = await (await fetch("/api/assistant/threads")).json();
    const threads: unknown[] = typeof list === "object" && list !== null && "threads" in list && Array.isArray(list.threads) ? list.threads : [];
    const thread = threads.find((item) => typeof item === "object" && item !== null && "title" in item && item.title === threadTitle);
    if (typeof thread !== "object" || thread === null || !("id" in thread) || typeof thread.id !== "string") return 0;
    const detail: unknown = await (await fetch(`/api/assistant/threads/${thread.id}`)).json();
    return typeof detail === "object" && detail !== null && "messages" in detail && Array.isArray(detail.messages) ? detail.messages.length : 0;
  }, title)).toBe(count);
}

// Mutation captured: without the sheet's voice guard, Escape with focus on
// the sheet header closes the phone assistant and drops the recording.
test("phone sheet: Escape outside the composer cancels the voice message and keeps the assistant open", async ({ page }) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto("/app");
  await openPanel(page);
  const microphone = panel(page).getByRole("button", { name: "Record voice" });
  await microphone.click();
  await expect(panel(page).getByRole("button", { name: "Stop recording" })).toBeVisible();

  await panel(page).getByRole("button", { name: "New conversation" }).focus();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Stop recording" })).toHaveCount(0);
  await expect(microphone).toBeVisible();

  await panel(page).getByRole("button", { name: "New conversation" }).focus();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
});

// Mutation captured: an ask option clicked while recording or transcribing
// starts a turn whose Stop response stays hidden behind the voice bar.
const phases: Array<"recording" | "transcribing"> = ["recording", "transcribing"];
for (const phase of phases) {
  test(`an ask option clicked while ${phase} starts the turn with Stop response and ends the voice message`, async ({ page }) => {
    const askQuestion = `Which collection, ${run} ${phase}?`;
    fake.enqueue(
      {
        args: { questions: [{ multiSelect: false, options: [{ label: "Alpha" }, { label: "Beta" }], question: askQuestion }] },
        kind: "tool",
        name: "pinar_ask",
      },
      { kind: "text", text: `Beta it is, ${phase}.` },
    );
    const question = `E2E voice ask ${run} ${phase} ${test.info().project.name}`;
    const uploads = await holdVoiceUploads(page);
    await page.goto("/app");
    await openPanel(page);
    const composer = panel(page).getByRole("textbox", { name: "Ask the assistant…" });
    await composer.fill(question);
    await composer.press("Enter");
    const steps = panel(page).getByTestId("assistant-ask-card");
    await expect(steps.getByRole("radio", { exact: true, name: "Beta" })).toBeVisible();
    await waitForStoredMessages(page, question, 2);

    // The next turn waits until the test has seen its busy state.
    let releaseTurn = () => {};
    const turnHeld = new Promise<void>((resolve) => { releaseTurn = resolve; });
    await page.route("**/api/assistant/turn", async (route) => {
      await turnHeld;
      await route.continue();
    });

    await steps.getByRole("button", { name: "Record voice" }).click();
    const stopRecording = panel(page).getByRole("button", { name: "Stop recording" });
    await expect(stopRecording).toBeVisible();
    const aborted = phase === "transcribing" ? uploads.failed() : null;
    if (phase === "transcribing") {
      await stopRecording.click();
      await expect(panel(page).getByText("Transcribing…")).toBeVisible();
    }

    await steps.getByRole("radio", { exact: true, name: "Beta" }).click();
    await expect(panel(page).getByTestId("assistant-stop")).toBeVisible();
    await expect(stopRecording).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: "Cancel recording" })).toHaveCount(0);
    if (aborted) {
      await aborted;
      await uploads.answer("Late transcript");
    }

    releaseTurn();
    await expect(panel(page).getByText(`Beta it is, ${phase}.`)).toBeVisible();
    await expect(composer).toHaveValue("");
  });
}

for (const phase of phases) {
  test(`changing steps cancels dictation while ${phase} and keeps the origin draft`, async ({ page }) => {
    fake.enqueue({
      args: { questions: [
        { question: "First question?", options: [{ label: "Alpha" }, { label: "Beta" }] },
        { question: "Second question?", options: [{ label: "Gamma" }, { label: "Delta" }] },
      ] },
      kind: "tool",
      name: "pinar_ask",
    });
    const uploads = await holdVoiceUploads(page);
    await page.goto("/app");
    await openPanel(page);
    const composer = panel(page).getByRole("textbox", { name: "Ask the assistant…" });
    await composer.fill(`Voice step ownership ${run} ${phase}`);
    await composer.press("Enter");
    const steps = panel(page).getByTestId("assistant-ask-card");
    const textbox = steps.getByRole("textbox");
    const next = steps.getByRole("button", { name: "Next question" });
    const previous = steps.getByRole("button", { name: "Previous question" });
    const record = steps.getByRole("button", { name: "Record voice" });
    const stop = steps.getByRole("button", { name: "Stop recording" });

    await expect(steps.getByTestId("assistant-ask-header")).toContainText("First question?");
    await next.click();
    await textbox.fill("Second draft ");
    await previous.click();
    await textbox.fill("First draft ");
    await record.click();
    await expect(stop).toBeVisible();
    const voiceUrl = "/api/ai/voice-pin";
    let uploadsStarted = 0;
    let uploadsAborted = 0;
    page.on("request", (request) => { if (request.url().endsWith(voiceUrl)) uploadsStarted++; });
    page.on("requestfailed", (request) => { if (request.url().endsWith(voiceUrl)) uploadsAborted++; });
    try {
      if (phase === "transcribing") {
        await stop.click();
        await expect(steps.getByText("Transcribing…")).toBeVisible();
        await expect.poll(() => uploadsStarted).toBe(1);
      }
      await next.click();
      await expect(record).toBeVisible();
      if (phase === "transcribing") {
        await expect.poll(() => uploadsAborted).toBe(1);
        await uploads.answer("Late transcript");
      } else {
        expect(uploadsStarted).toBe(0);
      }
      await expect(textbox).toHaveValue("Second draft ");
      await previous.click();
      await expect(textbox).toHaveValue("First draft ");
    } finally {
      await uploads.answer("Late transcript");
    }
  });
}
