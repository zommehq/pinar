// PIN-121 owner corrections, measured in the real panel at its default 24rem
// width. The local server and the scripted model are the same ones the other
// assistant e2e specs use; ai.json is written into PINAR_HOME, never through
// /api/ai/settings (that route clears the real keychain key).
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  expectVoiceMeterStopped,
  expectWebVoiceFixtureStopped,
  holdVoiceUploads,
  installVoiceMeterProbe,
  installWebVoice,
  waveBarContrast,
} from "../helpers/web-voice";
import {
  e2eHomeDir,
  removeLocalAiSettings,
  startFakeModel,
  writeLocalAiSettings,
  type FakeModel,
} from "../helpers/assistant-fake-model";

const home = e2eHomeDir();
const run = Date.now().toString(36);
const shots = "/tmp/pin121-shots";
let fake: FakeModel;

test.skip(home === null, "the assistant suite needs the local e2e server and its PINAR_HOME");
test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  fake = await startFakeModel();
});
test.afterAll(async () => { if (home) removeLocalAiSettings(home); await fake?.stop(); });
test.beforeEach(async ({ page }) => {
  fake.reset();
  if (home) writeLocalAiSettings(home, fake.endpoint);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("pinar-e2e-storage-ready")) return;
    localStorage.clear();
    sessionStorage.setItem("pinar-e2e-storage-ready", "true");
  });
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
async function ask(page: Page, question: string) {
  const input = panel(page).getByRole("textbox", { name: "Ask the assistant…" });
  await input.fill(question);
  await input.press("Enter");
}
async function waitForStoredMessages(page: Page, title: string, count: number) {
  await expect.poll(() => page.evaluate(async (threadTitle) => {
    const threads = (await (await fetch("/api/assistant/threads")).json()) as { threads: Array<{ id: string; title: string }> };
    const thread = threads.threads.find((item) => item.title === threadTitle);
    if (!thread) return 0;
    return ((await (await fetch(`/api/assistant/threads/${thread.id}`)).json()) as { messages: unknown[] }).messages.length;
  }, title)).toBe(count);
}
async function theme(page: Page, value: "light" | "dark") {
  await page.evaluate((mode) => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.classList.toggle("dark", mode === "dark");
  }, value);
}
function askTool(question: string, options: string[], multiSelect: boolean) {
  return {
    args: { questions: [{ multiSelect, options: options.map((label) => ({ label })), question }] },
    kind: "tool",
    name: "pinar_ask",
  };
}
interface Metrics {
  width: number;
  clientHeight: number;
  scrollHeight: number;
  rows: number[];
}
async function surface(footer: Locator) {
  return footer.evaluate((element) => {
    const group = element.querySelector('[data-slot="input-group"]');
    const style = getComputedStyle(group ?? element);
    return { group: group !== null, border: style.borderTopWidth, bg: style.backgroundColor };
  });
}
/** WCAG contrast of text against the nearest opaque surface behind it. */
async function textContrast(locator: Locator) {
  return locator.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { colorSpace: "srgb" })!;
    const alpha = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    };
    const foreground = getComputedStyle(element).color;
    let node: HTMLElement | null = element;
    let background = "rgba(0, 0, 0, 0)";
    while (node !== null) {
      const candidate = getComputedStyle(node).backgroundColor;
      if (alpha(candidate) === 255) {
        background = candidate;
        break;
      }
      node = node.parentElement;
    }
    const luminance = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const channel = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => channel(value / 255));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = luminance(foreground);
    const b = luminance(background);
    return { foreground, background, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
  });
}
/** WCAG contrast of the quote text against its own bubble surface. */
async function quoteContrast(quote: Locator) {
  return quote.evaluate((element) => {
    const background = getComputedStyle(element.closest('[data-slot="bubble-content"]')!).backgroundColor;
    const foreground = getComputedStyle(element).color;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { colorSpace: "srgb" })!;
    const luminance = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const channel = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => channel(value / 255));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = luminance(foreground);
    const b = luminance(background);
    return { foreground, background, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
  });
}
async function measure(page: Page): Promise<Metrics> {
  return page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('[data-testid="assistant-ask-step"]')!;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-ask-option]")].map((row) => row.getBoundingClientRect().height);
    return {
      clientHeight: list.clientHeight,
      rows,
      scrollHeight: list.scrollHeight,
      width: list.clientWidth,
    };
  });
}

test("multiSelect rows keep their size and the list never scrolls while content fits", async ({ page }) => {
  const question = `Which formats ${run}?`;
  fake.enqueue(askTool(question, ["Screenshots", "Markdown", "Annotations"], true));
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E geometry ${run}`);
  const card = panel(page).getByTestId("assistant-ask-card");
  const list = card.getByTestId("assistant-ask-step");
  await expect(list).toBeVisible();
  for (const mode of ["light", "dark"] as const) {
    await theme(page, mode);
    const hint = await textContrast(card.getByTestId("assistant-ask-header").locator("span.text-muted-foreground"));
    expect(hint.ratio, `${mode} hint ${JSON.stringify(hint)}`).toBeGreaterThanOrEqual(4.5);
  }
  const before = await measure(page);
  console.log("pin121 geometry before", JSON.stringify(before));
  expect(before.scrollHeight).toBeLessThanOrEqual(before.clientHeight);
  await page.evaluate(() => {
    const element = document.querySelector<HTMLElement>('[data-testid="assistant-ask-step"]')!;
    (window as unknown as { pinarFrames: Array<{ ch: number; rows: number[]; sh: number }> }).pinarFrames = [];
    const sample = () => {
      const rows = [...element.querySelectorAll<HTMLElement>("[data-ask-option]")].map((row) => row.getBoundingClientRect().height);
      (window as unknown as { pinarFrames: Array<{ ch: number; rows: number[]; sh: number }> }).pinarFrames.push({ ch: element.clientHeight, rows, sh: element.scrollHeight });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  for (const themeName of ["light", "dark"] as const) {
    await theme(page, themeName);
    await list.getByRole("checkbox", { name: "Screenshots" }).click();
    const checked = await measure(page);
    console.log(`pin121 geometry ${themeName} checked`, JSON.stringify(checked));
    expect(checked.scrollHeight).toBeLessThanOrEqual(checked.clientHeight);
    expect(checked.rows).toEqual(before.rows);
    await list.getByRole("checkbox", { name: "Markdown" }).hover();
    const highlighted = await measure(page);
    console.log(`pin121 geometry ${themeName} highlighted`, JSON.stringify(highlighted));
    expect(highlighted.scrollHeight).toBeLessThanOrEqual(highlighted.clientHeight);
    expect(highlighted.rows).toEqual(before.rows);
  }
  const frames = await page.evaluate(() => (window as unknown as { pinarFrames: Array<{ ch: number; rows: number[]; sh: number }> }).pinarFrames);
  console.log("pin121 transient frames", JSON.stringify({
    count: frames.length,
    maxDelta: Math.max(...frames.map((frame) => frame.sh - frame.ch)),
    distinctRows: [...new Set(frames.map((frame) => frame.rows.join(",")))],
  }));
  expect(Math.max(...frames.map((frame) => frame.sh - frame.ch))).toBe(0);
  await theme(page, "light");
  await card.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-ask-idle-light.png` });
  await theme(page, "dark");
  await card.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-ask-idle-dark.png` });
});

test("a genuinely long options list scrolls with the conversation's dark scrollbar", async ({ page }) => {
  const question = `Which long formats ${run}?`;
  const options = Array.from({ length: 6 }, (_, index) => ({
    description: "This option keeps the annotations together for the team and preserves the context of this review. ".repeat(2),
    label: `Option ${index + 1} follows the project conventions for mobile and desktop annotation`,
  }));
  fake.enqueue(askTool(question, options.map((option) => option.label), true));
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E scrollbar ${run}`);
  const list = panel(page).getByTestId("assistant-ask-step");
  await expect(list).toBeVisible();
  await theme(page, "dark");
  const metrics = await list.evaluate((element) => {
    const style = getComputedStyle(element);
    return { scrollHeight: element.scrollHeight, clientHeight: element.clientHeight, scrollbarWidth: style.scrollbarWidth, scrollbarGutter: style.scrollbarGutter, scrollbarColor: style.scrollbarColor };
  });
  console.log("pin121 dark scrollbar", JSON.stringify(metrics));
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
  // Firefox reports overlay scrollbars as `none`; the computed treatment is
  // asserted where the property is exposed.
  if (test.info().project.name === "chromium") {
    expect(metrics.scrollbarWidth).toBe("thin");
    expect(metrics.scrollbarGutter).toBe("auto");
    expect(metrics.scrollbarColor).toContain("rgba(0, 0, 0, 0)"); // transparent track, token thumb
  }
  await list.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-ask-scrollbar-dark.png` });
});

test("single-select highlight never changes a row's box", async ({ page }) => {
  const question = `Which plan ${run}?`;
  const options = [
    { description: "Keep every annotation and screenshot of this review in one collected place for the whole team.", label: "Collect the review in a dedicated collection" },
    { description: "Move the annotated sessions to the archive while the release is prepared for publication.", label: "Archive the annotated sessions for this release" },
    { description: "Share the annotated pages with everyone who took part in the review, without changing them.", label: "Share the review with the whole team" },
  ];
  fake.enqueue(askTool(question, options.map((option) => option.label), false));
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E highlight ${run}`);
  const list = panel(page).getByTestId("assistant-ask-step");
  await expect(list).toBeVisible();
  const rows = async () => list.evaluate((element) =>
    [...element.querySelectorAll<HTMLElement>("[data-ask-option]")].map((row) => ({
      height: row.getBoundingClientRect().height,
      width: row.getBoundingClientRect().width,
    })),
  );
  await list.getByRole("radio").first().hover();
  const before = await rows();
  await list.getByRole("radio").last().hover();
  const after = await rows();
  console.log("pin121 single-select rows", JSON.stringify({ before, after }));
  expect(after).toEqual(before);
});

test("the free-text row stays bordered through voice and dictation keeps the selection", async ({ page }) => {
  const question = `Where to file ${run}?`;
  fake.enqueue(askTool(question, ["Alpha", "Beta"], false));
  await installWebVoice(page);
  await installVoiceMeterProbe(page);
  const uploads = await holdVoiceUploads(page);
  try {
    await page.goto("/app");
    await openPanel(page);
    await ask(page, `E2E footer ${run}`);
    const card = panel(page).getByTestId("assistant-ask-card");
    await expect(card).toBeVisible();
    const input = card.getByTestId("assistant-ask-text");
    const footer = card.getByTestId("assistant-ask-footer");
    const mic = panel(page).getByRole("button", { name: "Record voice" });
    const stop = panel(page).getByRole("button", { name: "Stop recording" });
    const bars = card.getByTestId("voice-wave-bar");
    const wave = card.getByTestId("voice-wave");
    const barHeights = () => bars.evaluateAll((elements) => elements.map((element) => (element as HTMLElement).style.height));
    const panelWidth = await panel(page).evaluate((element) => element.getBoundingClientRect().width);
    expect(panelWidth).toBeLessThanOrEqual(400);
    await expect(card.locator('[data-icon="pencil"]')).toHaveCount(0);
    await expect(card.getByTestId("assistant-ask-pill")).toBeVisible();
    await expect(card.getByTestId("assistant-ask-send")).toHaveCount(0);
    await theme(page, "light");
    await card.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-ask-idle-composer-light.png` });
    await input.fill("A custom answer");
    await expect(card.getByTestId("assistant-ask-send")).toBeVisible();
    await expect(card.getByTestId("assistant-ask-pill")).toHaveCount(0);
    await card.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-ask-free-text-arrow-light.png` });
    await theme(page, "dark");
    await card.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-ask-free-text-arrow-dark.png` });

    for (const mode of ["light", "dark"] as const) {
      await theme(page, mode);
      await input.fill("before SWAP after");
      await input.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(7, 11));
      const idle = await surface(footer);
      await mic.click();
      await expect(wave).toBeVisible();
      await expect(bars).toHaveCount(48);
      await expect(card.getByTestId("voice-duration")).toHaveText(/^\d+s \/ 120s$/);
      await expect(input).toBeDisabled();
      await expect.poll(async () => new Set(await barHeights()).size).toBeGreaterThanOrEqual(6);
      await expect.poll(async () => {
        const heights = (await barHeights()).map((height) => Number.parseFloat(height));
        return Math.max(...heights) - Math.min(...heights) > 3;
      }).toBe(true);
      const cancelX = await panel(page).getByRole("button", { name: "Cancel recording" })
        .evaluate((element) => element.getBoundingClientRect().left);
      const textX = await input.evaluate((element) => element.getBoundingClientRect().left
        + Number.parseFloat(getComputedStyle(element).paddingLeft));
      expect(Math.abs(cancelX - textX)).toBeLessThanOrEqual(6);
      const opacities = await bars.evaluateAll((elements) => elements.map((element) => Number(getComputedStyle(element).opacity)));
      expect(Math.max(...opacities)).toBeGreaterThan(0.9);
      expect(Math.min(...opacities)).toBeLessThan(0.3);
      const fullContrast = await waveBarContrast(bars.nth(opacities.indexOf(Math.max(...opacities))));
      const restContrast = await waveBarContrast(bars.nth(opacities.indexOf(Math.min(...opacities))));
      expect(fullContrast.ratio).toBeGreaterThanOrEqual(3);
      expect(restContrast.ratio).toBeGreaterThan(1.1);
      const recording = await surface(footer);
      const footerBox = await footer.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
      expect(footerBox.scroll).toBeLessThanOrEqual(footerBox.client + 1);
      await card.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin123-voice-wave-recording-${mode}.png` });
      const upload = page.waitForRequest("**/api/ai/voice-pin");
      await stop.click();
      await upload;
      await expect(stop).toBeDisabled();
      await expect(card.getByText("Transcribing…")).toBeVisible();
      await expect(card.getByTestId("voice-duration")).toHaveText("Transcribing…");
      await expect(input).toBeDisabled();
      await expect.poll(async () => bars.first().evaluate((element) => getComputedStyle(element).animationName))
        .toBe("pinar-voice-processing-wave");
      expect(Number.parseFloat((await barHeights()).at(-1) ?? "0")).toBeGreaterThan(3);
      const transcribing = await surface(footer);
      await card.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin123-voice-wave-transcribing-${mode}.png` });
      await card.screenshot({ animations: "allow", caret: "hide", path: `${shots}/pin123-voice-wave-processing-${mode}.png` });
      await expectVoiceMeterStopped(page, `step processing ${mode}`);
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await bars.first().evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
      expect(await bars.first().evaluate((element) => getComputedStyle(element).transitionDuration)).toBe("0s");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await uploads.answer("DICTATED");
      await expect(input).toBeEnabled();
      await expectVoiceMeterStopped(page, `step idle ${mode}`);
      await expectWebVoiceFixtureStopped(page, `step idle ${mode}`);
      await expect(input).toHaveValue("before DICTATED after");
      await expect(input).toBeFocused();
      const caret = await input.evaluate((field: HTMLTextAreaElement) => field.selectionStart);
      console.log("pin121 voice surface", JSON.stringify({ mode, idle, recording, transcribing, caret }));
      for (const stage of [idle, recording, transcribing]) {
        expect(stage.group).toBe(true);
        expect(stage.border).toBe("1px");
        expect(stage.bg).not.toBe("rgba(0, 0, 0, 0)");
      }
      expect(caret).toBe(15);
    }

    // A collapsed caret inserts at the caret; the field is still the same
    // mounted composer input after two voice sessions.
    await theme(page, "light");
    await input.fill("before  after");
    await input.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(7, 7));
    await mic.click();
    await expect(wave).toBeVisible();
    const secondUpload = page.waitForRequest("**/api/ai/voice-pin");
    await stop.click();
    await secondUpload;
    await uploads.answer("DICTATED");
    await expect(input).toHaveValue("before DICTATED after");
    await expect(input).toHaveCount(1);
    await expectWebVoiceFixtureStopped(page, "step after second recording");
  } finally {
    await uploads.answer("A dictated answer");
  }
});

test("the composer voice bar has a live wave and an X at the text inset", async ({ page }) => {
  await installWebVoice(page);
  await installVoiceMeterProbe(page);
  const uploads = await holdVoiceUploads(page);
  try {
    await page.goto("/app");
    await openPanel(page);
    const composer = panel(page).getByRole("textbox", { name: "Ask the assistant…" });
    const surfaceLocator = panel(page).locator('[data-slot="prompt-input"]').first();
    const bars = panel(page).getByTestId("voice-wave-bar");
    const heights = () => bars.evaluateAll((elements) => elements.map((element) => (element as HTMLElement).style.height));
    for (const mode of ["light", "dark"] as const) {
      await theme(page, mode);
      await composer.fill(`Composer voice ${mode}`);
      await panel(page).getByRole("button", { name: "Record voice" }).click();
      await expect(panel(page).getByTestId("voice-wave")).toBeVisible();
      await expect.poll(async () => new Set(await heights()).size).toBeGreaterThanOrEqual(6);
      const cancelX = await panel(page).getByRole("button", { name: "Cancel recording" })
        .evaluate((element) => element.getBoundingClientRect().left);
      const textX = await composer.evaluate((element) => element.getBoundingClientRect().left
        + Number.parseFloat(getComputedStyle(element).paddingLeft));
      expect(Math.abs(cancelX - textX)).toBeLessThanOrEqual(6);
      await surfaceLocator.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin123-composer-recording-${mode}.png` });
      const upload = page.waitForRequest("**/api/ai/voice-pin");
      await panel(page).getByRole("button", { name: "Stop recording" }).click();
      await upload;
      await expect(panel(page).getByText("Transcribing…")).toBeVisible();
      await expectVoiceMeterStopped(page, `composer processing ${mode}`);
      await surfaceLocator.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin123-composer-transcribing-${mode}.png` });
      await uploads.answer("DICTATED");
      await expect(composer).toBeEnabled();
      await expectVoiceMeterStopped(page, `composer idle ${mode}`);
      await expectWebVoiceFixtureStopped(page, `composer idle ${mode}`);
    }
  } finally {
    await uploads.answer("DICTATED");
  }
});

test("wave contrast composites a translucent input surface", async ({ page }) => {
  const question = `Where to file ${run}?`;
  fake.enqueue(askTool(question, ["Alpha", "Beta"], false));
  await installWebVoice(page);
  const uploads = await holdVoiceUploads(page);
  try {
    await page.goto("/app");
    await openPanel(page);
    await ask(page, `E2E contrast ${run}`);
    const card = panel(page).getByTestId("assistant-ask-card");
    const bars = card.getByTestId("voice-wave-bar");
    await theme(page, "light");
    await panel(page).getByRole("button", { name: "Record voice" }).click();
    await expect.poll(async () => bars.evaluateAll((elements) =>
      Math.max(...elements.map((element) => Number(getComputedStyle(element).opacity))),
    )).toBeGreaterThan(0.95);
    const opacities = await bars.evaluateAll((elements) => elements.map((element) => Number(getComputedStyle(element).opacity)));
    const target = bars.nth(opacities.indexOf(Math.max(...opacities)));
    await target.evaluate((element) => (element as HTMLElement).style.setProperty("opacity", "1", "important"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const mode of ["light", "dark"] as const) {
      await theme(page, mode);
      const baseline = await waveBarContrast(target);
      expect(baseline.ratio, `${mode} baseline ${JSON.stringify(baseline)}`).toBeGreaterThanOrEqual(3);
      await target.evaluate((element) => {
        const foreground = getComputedStyle(element).backgroundColor;
        const surface = element.closest<HTMLElement>('[data-slot="input-group"]')!;
        surface.style.setProperty("transition", "none", "important");
        surface.style.setProperty("background-color", `color-mix(in srgb, ${foreground} 99%, transparent)`, "important");
      });
      const mutant = await waveBarContrast(target);
      console.log("PIN123 contrast", JSON.stringify({ mode, baseline: baseline.ratio, mutant: mutant.ratio }));
      expect(mutant.ratio, `${mode} translucent surface ${JSON.stringify(mutant)}`).toBeLessThan(1.1);
      await target.evaluate((element) =>
        element.closest<HTMLElement>('[data-slot="input-group"]')!.style.removeProperty("background-color"));
    }
  } finally {
    await panel(page).getByRole("button", { name: "Cancel recording" }).click().catch(() => {});
    await uploads.answer("A dictated answer");
  }
});

/**
 * Alpha (0-255) of each CSS color, drawn on a cleared 1x1 canvas, so any
 * translucent syntax (rgba, oklch / a, color-mix, transparent) is caught.
 * A color the canvas rejects keeps the previous fill and returns -1.
 */
function canvasAlpha(page: Page, colors: string[]) {
  return page.evaluate((values) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { colorSpace: "srgb" })!;
    return values.map((color) => {
      const sentinel = "#010203";
      context.fillStyle = sentinel;
      context.fillStyle = color;
      if (context.fillStyle === sentinel) return -1;
      context.clearRect(0, 0, 1, 1);
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });
  }, colors);
}

test("card shortcuts never consume keys from the textarea or voice controls", async ({ page }) => {
  const question = `Which target ${run}?`;
  // Answering the card runs one more model call. Script its reply now and
  // wait for it before queueing the next card: queued earlier, that card was
  // consumed by the answer's call and the composer stayed disabled (PIN-129).
  const answerReply = `Noted the keyboard answer ${run}`;
  fake.enqueue(askTool(question, ["Alpha", "Beta"], false), { kind: "text", text: answerReply });
  await installWebVoice(page);
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E keyboard ${run}`);
  const card = panel(page).getByTestId("assistant-ask-card");
  const input = card.getByTestId("assistant-ask-text");
  await input.fill("first line");
  await input.press("Shift+Enter");
  await expect(input).toHaveValue("first line\n");
  await expect(card).toHaveCount(1);
  await expect(panel(page).locator('[data-align="end"]').filter({ hasText: "first line" })).toHaveCount(0);
  await input.press("1");
  await input.press("9");
  await input.press("ArrowUp");
  await input.press("ArrowDown");
  await input.evaluate((field) => field.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Enter", isComposing: true, bubbles: true, cancelable: true,
  })));
  await expect(input).toHaveValue("first line\n19");
  await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(input).toBeFocused();
  await input.press("Enter");
  await expect(card).toHaveCount(0);
  await expect(panel(page).locator('[data-align="end"]').filter({ hasText: "first line" })).toHaveCount(1);
  await expect(panel(page).getByText(answerReply)).toBeVisible();
  await expect(panel(page).getByRole("textbox", { name: "Ask the assistant…" })).toBeEnabled();
  expect(fake.requests).toHaveLength(2);

  fake.enqueue(askTool("Another question?", ["Alpha", "Beta"], false));
  await ask(page, `E2E voice control keys ${run}`);
  const secondCard = panel(page).getByTestId("assistant-ask-card");
  const mic = panel(page).getByRole("button", { name: "Record voice" });
  const stop = panel(page).getByRole("button", { name: "Stop recording" });
  await mic.click();
  await expect(stop).toBeFocused();
  await expect(waveFor(secondCard)).toBeVisible();
  for (const key of ["1", "9", "ArrowUp", "ArrowDown"]) await stop.press(key);
  // Synthetic Enter events reach the card's bubbling handler without the
  // trusted default action that would activate the native button.
  for (const shiftKey of [false, true]) {
    await stop.evaluate((element, shift) => element.dispatchEvent(new KeyboardEvent("keydown", {
      bubbles: true, cancelable: true, key: "Enter", shiftKey: shift,
    })), shiftKey);
  }
  await expect(secondCard).toHaveCount(1);
  await expect(stop).toBeFocused();
  await expect(secondCard.getByTestId("assistant-ask-text")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(mic).toBeVisible();
  await expect(secondCard.getByTestId("assistant-ask-text")).toBeEnabled();
});

function waveFor(card: Locator) {
  return card.getByTestId("voice-wave");
}

test("a multi-line draft grows with its lines, then scrolls, and shrinks when cleared", async ({ page }) => {
  const question = `Which multiline ${run}?`;
  fake.enqueue(askTool(question, ["Alpha", "Beta"], false));
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E multiline ${run}`);
  const input = panel(page).getByTestId("assistant-ask-card").getByTestId("assistant-ask-text");
  const metrics = () => input.evaluate((field) => ({
    client: field.clientHeight,
    scroll: field.scrollHeight,
    top: field.scrollTop,
    overflowY: getComputedStyle(field).overflowY,
  }));
  const single = await metrics();
  await input.fill("one");
  for (const line of ["two", "three", "four"]) {
    await input.press("Shift+Enter");
    await input.pressSequentially(line);
  }
  const four = await metrics();
  console.log("pin121 multiline four", JSON.stringify({ single, four }));
  // Four lines fit: the box grew and nothing is clipped.
  expect(four.client).toBeGreaterThan(single.client);
  expect(four.scroll).toBeLessThanOrEqual(four.client + 1);
  for (const line of ["five", "six", "seven", "eight", "nine"]) {
    await input.press("Shift+Enter");
    await input.pressSequentially(line);
  }
  const nine = await metrics();
  // Past the composer's six-line cap the box stops growing and scrolls.
  expect(nine.overflowY).toBe("auto");
  expect(nine.scroll).toBeGreaterThan(nine.client);
  expect(nine.top).toBeGreaterThan(0);
  const box = await input.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.wheel(0, -1000);
  await expect.poll(async () => (await metrics()).top).toBe(0);
  console.log("pin121 multiline nine", JSON.stringify({ nine, afterWheel: await metrics() }));
  await input.fill("");
  await expect.poll(async () => (await metrics()).client).toBe(single.client);
});

test("a failed transcription returns the mounted field to an editable state", async ({ page }) => {
  const question = `Where to retry ${run}?`;
  fake.enqueue(askTool(question, ["Alpha", "Beta"], false));
  await installWebVoice(page);
  await page.route("**/api/ai/voice-pin", async (route) => {
    // Keep transcription in flight long enough to see the mounted, disabled
    // field, then fail the upload.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fulfill({
      body: JSON.stringify({ error: { code: "ai_unavailable" } }),
      contentType: "application/json",
      status: 503,
    });
  });
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E failed voice ${run}`);
  const card = panel(page).getByTestId("assistant-ask-card");
  const input = card.getByTestId("assistant-ask-text");
  await input.fill("keep this draft");
  await panel(page).getByRole("button", { name: "Record voice" }).click();
  await expect(waveFor(card)).toBeVisible();
  await expect(input).toBeDisabled();
  await panel(page).getByRole("button", { name: "Stop recording" }).click();
  await expect(card.getByText("Transcribing…")).toBeVisible();
  await expect.poll(() => card.getByTestId("assistant-ask-text").isEnabled()).toBe(true);
  await expect(input).toHaveValue("keep this draft");
  await expect(panel(page).getByRole("button", { name: "Record voice" })).toBeVisible();
  expect((await surface(card.getByTestId("assistant-ask-footer"))).border).toBe("1px");
});

test("answer quotes, grouped trace and history rows render in both themes", async ({ page }) => {
  const question = `Which label ${run}?`;
  // The server's turn loop allows eight steps: the last one is reserved for
  // the final text, so six identical reads and the ask tool fit before it.
  // Each read is delayed so the live grouped row is observable.
  fake.enqueue(
    ...Array.from({ length: 6 }, () => ({ args: {}, delayMs: 400, kind: "tool" as const, name: "pinar_list_sessions" })),
    { ...askTool(question, ["Alpha", "Beta"], false), delayMs: 3000 },
    { kind: "text", text: "All recorded." },
  );
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E trace and answer ${run}`);
  const grouped = panel(page).getByTestId("assistant-trace-step").filter({ hasText: "Listing sessions" });
  // The six reads finish one by one; on a phone the live trace may already
  // have collapsed by the time the assertion runs, so open it if needed.
  const toggle = panel(page).getByTestId("assistant-trace-toggle");
  await expect.poll(async () => {
    const rows = await grouped.all();
    if (rows.length === 1 && (await rows[0].innerText()).includes("×6")) return true;
    return await toggle.isVisible().catch(() => false);
  }, { timeout: 20_000 }).toBe(true);
  if (await toggle.count() > 0 && (await grouped.all()).length === 0) await toggle.click();
  await expect.poll(async () => {
    const rows = await grouped.all();
    return rows.length === 1 ? await rows[0].innerText() : "";
  }).toContain("×6");
  await theme(page, "light");
  await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-grouped-trace-light.png` });
  await theme(page, "dark");
  await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-grouped-trace-dark.png` });
  const card = panel(page).getByTestId("assistant-ask-card");
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole("radio", { name: "Alpha" }).click();
  await expect(toggle).toBeVisible();
  if (await panel(page).getByTestId("assistant-trace-count").count() === 0) await toggle.click();
  await expect(panel(page).getByTestId("assistant-trace-count")).toContainText("×6");
  for (const mode of ["light", "dark"] as const) {
    await theme(page, mode);
    const count = await textContrast(panel(page).getByTestId("assistant-trace-count").first());
    console.log("pin121 trace count contrast", JSON.stringify({ mode, ...count }));
    expect(count.ratio).toBeGreaterThanOrEqual(4.5);
  }
  await expect(card).toHaveCount(0);
  const userQuote = panel(page).locator('[data-align="end"] [data-testid="assistant-user-quote"]');
  await expect(userQuote.first()).toBeVisible();
  await expect(userQuote.first()).toContainText(question);
  await theme(page, "light");
  const lightContrast = await quoteContrast(userQuote.first());
  await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-answer-quotes-light.png` });
  await theme(page, "dark");
  const darkContrast = await quoteContrast(userQuote.first());
  await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-answer-quotes-dark.png` });
  console.log("pin121 quote contrast", JSON.stringify({ light: lightContrast, dark: darkContrast }));
  expect(lightContrast.ratio).toBeGreaterThanOrEqual(4.5);
  expect(darkContrast.ratio).toBeGreaterThanOrEqual(4.5);
  await panel(page).getByRole("button", { exact: true, name: "Conversations" }).click();
  await expect(panel(page).getByRole("button", { name: new RegExp(`E2E trace and answer ${run}`) })).toBeVisible();
  await theme(page, "light");
  await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-history-row-light.png` });
  await theme(page, "dark");
  await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-history-row-dark.png` });
  // The trash gets its own hover surface over the active (muted) row.
  const row = panel(page).getByTestId("assistant-thread-row").filter({ hasText: `E2E trace and answer ${run}` });
  const trash = row.getByTestId("assistant-thread-delete");
  for (const mode of ["light", "dark"] as const) {
    await theme(page, mode);
    // The ghost button transitions its background: let it settle first.
    const settle = () => trash.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
    await page.mouse.move(0, 0);
    await settle();
    const rest = await trash.evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(rest, `${mode} trash at rest`).toBe("rgba(0, 0, 0, 0)");
    await trash.hover();
    await settle();
    const sample = () => trash.evaluate((node) => {
      const rowBackground = getComputedStyle(node.closest("li")!).backgroundColor;
      const trashBackground = getComputedStyle(node).backgroundColor;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { colorSpace: "srgb" })!;
      const paint = (...layers: string[]) => {
        context.clearRect(0, 0, 1, 1);
        for (const layer of layers) {
          context.fillStyle = layer;
          context.fillRect(0, 0, 1, 1);
        }
        const channel = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => channel(value / 255));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const page = getComputedStyle(document.body).backgroundColor;
      const under = paint(page, rowBackground);
      const over = paint(page, rowBackground, trashBackground);
      return { rowBackground, trashBackground, ratio: (Math.max(under, over) + 0.05) / (Math.min(under, over) + 0.05) };
    });
    const surfaces = await sample();
    await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-history-trash-hover-${mode}.png` });
    console.log("pin121 trash hover", JSON.stringify({ mode, rest, ...surfaces }));
    expect(surfaces.ratio).toBeGreaterThan(1.08);
  }
});

test("the scroll-to-end button stays opaque at rest, hover, focus and active", async ({ page }) => {
  fake.enqueue({ kind: "text", text: "Long answer. ".repeat(240), delayMs: 1500 });
  await page.goto("/app");
  await openPanel(page);
  await ask(page, `E2E scroll button ${run}`);
  await expect(page.getByText("Long answer. Long answer.", { exact: false }).first()).toBeVisible();
  const scrollToTop = () => page.evaluate(() => {
    const candidate = [...document.querySelectorAll<HTMLElement>('[data-testid="assistant-messages"] *')]
      .find((element) => element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY));
    if (candidate) candidate.scrollTop = 0;
    return candidate !== undefined;
  });
  const button = panel(page).getByTestId("assistant-scroll-to-end");
  const color = () => button.evaluate((element) => getComputedStyle(element).backgroundColor);
  for (const mode of ["light", "dark"] as const) {
    await theme(page, mode);
    expect(await scrollToTop()).toBe(true);
    await expect(button).toBeVisible();
    await page.mouse.move(0, 0);
    const rest = await color();
    await button.hover();
    const hovered = await color();
    if (mode === "dark") {
      await panel(page).screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin121-scroll-button-dark-hover.png` });
    }
    // Keyboard focus measured on its own: pointer away, :focus-visible on,
    // :hover off, so a focus-only translucent state cannot hide behind hover.
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await button.focus();
    const focusState = await button.evaluate((node) => ({
      focusVisible: node.matches(":focus-visible"),
      hovered: node.matches(":hover"),
    }));
    expect(focusState, `${mode} keyboard focus state`).toEqual({ focusVisible: true, hovered: false });
    const focused = await color();
    const box = await button.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    const active = await color();
    await page.mouse.up();
    console.log("pin121 scroll button colors", JSON.stringify({ mode, rest, hovered, focused, active }));
    const states = { rest, hovered, focused, active };
    const alphas = await canvasAlpha(page, Object.values(states));
    Object.entries(states).forEach(([state, value], index) => {
      expect(alphas[index], `${mode} ${state} ${value} alpha`).toBe(255);
    });
  }
  await expect(button).toBeHidden();
});
