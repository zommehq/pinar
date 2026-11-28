// PIN-123 visual proof for the pin discussion voice bar: the viewer fixture
// and fake microphone are local; the transcription upload is held by the test.
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  expectVoiceMeterStopped,
  expectWebVoiceFixtureStopped,
  holdVoiceUploads,
  installVoiceMeterProbe,
  installWebVoice,
} from "../helpers/web-voice";

const sessionId = "pin123-voice";
const shots = "/tmp/pin121-shots";
const createdAt = "2026-10-24T11:00:00.000Z";
const session = {
  createdAt,
  id: sessionId,
  page: { description: "Voice discussion fixture.", title: "Voice discussion fixture", url: "https://example.test/voice" },
  pins: [{
    comment: "Original note",
    coords: { x: 24, y: 48 },
    number: 1,
    pinId: "pin_1",
    selector: "button#save",
    tag: "button",
    type: "point",
  }],
  shotId: sessionId,
  shotUrl: `/shots/${sessionId}.svg`,
};

async function theme(page: Page, value: "light" | "dark") {
  await page.evaluate((mode) => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.classList.toggle("dark", mode === "dark");
  }, value);
}

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); });

test.beforeEach(async ({ page }) => {
  await installWebVoice(page);
  await installVoiceMeterProbe(page);
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { session: { kind: "local", plan: "free" } },
  }));
  await page.route("**/api/project-tree", (route) => route.fulfill({
    json: {
      tree: {
        projects: [{
          collections: [{
            createdAt,
            id: "col_voice",
            isProtected: true,
            name: "Inbox",
            ownerId: "local",
            parentId: null,
            position: 0,
            projectId: "prj_voice",
            sessions: [],
            updatedAt: createdAt,
          }],
          createdAt,
          icon: "user-round",
          id: "prj_voice",
          isProtected: true,
          name: "Personal",
          ownerId: "local",
          position: 0,
        }],
      },
    },
  }));
  await page.route(`**/shots/${sessionId}.svg`, (route) => route.fulfill({
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"></svg>',
    contentType: "image/svg+xml",
  }));
  await page.route(`**/api/sessions/${sessionId}**`, (route) => route.fulfill({
    json: { comments: [], executions: [], ok: true, reviews: [], session },
  }));
  await page.goto(`/v/${sessionId}`);
});

/** The wave must be a footer row inside the bordered comment editor. */
async function expectEditorContainsWave(dialog: Locator, stage: string) {
  const geometry = await dialog.getByTestId("voice-wave").evaluate((element) => {
    const editor = element.closest<HTMLElement>('[data-slot="pin-comment-editor"]');
    if (!editor) return null;
    const waveBox = element.getBoundingClientRect();
    const editorBox = editor.getBoundingClientRect();
    return {
      contained: waveBox.left >= editorBox.left - 1 && waveBox.right <= editorBox.right + 1
        && waveBox.top >= editorBox.top - 1 && waveBox.bottom <= editorBox.bottom + 1,
      editorBottom: editorBox.bottom,
      waveTop: waveBox.top,
      waveBottom: waveBox.bottom,
      footer: !!element.closest('[data-slot="pin-comment-editor-footer"]'),
    };
  });
  expect(geometry, `${stage}: editor surface missing`).not.toBeNull();
  expect(geometry?.footer, `${stage}: wave is not in the editor footer`).toBe(true);
  expect(geometry?.contained, `${stage}: ${JSON.stringify(geometry)}`).toBe(true);
}

for (const width of [384, 1280] as const) {
  test.describe(`pin discussion voice bar at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("pin discussion voice bar has a live wave and an X at the comment inset", async ({ page }) => {
      const uploads = await holdVoiceUploads(page);
      try {
        await page.getByTitle("Open pin 1").click();
        const dialog = page.getByRole("dialog", { name: "Pin 1" });
        await expect(dialog).toBeVisible();
        const bars = dialog.getByTestId("voice-wave-bar");
        const heights = () => bars.evaluateAll((elements) => elements.map((element) => (element as HTMLElement).style.height));
        for (const mode of ["light", "dark"] as const) {
          await theme(page, mode);
          await dialog.getByRole("button", { name: "Record voice" }).click();
          await expect(dialog.getByTestId("voice-wave")).toBeVisible();
          await expect.poll(async () => new Set(await heights()).size).toBeGreaterThanOrEqual(6);
          const cancelX = await dialog.getByRole("button", { name: "Cancel recording" })
            .evaluate((element) => element.getBoundingClientRect().left);
          const field = dialog.getByRole("textbox", { name: "Comment" });
          await expect(field).toHaveAttribute("contenteditable", "false");
          const textX = await field.evaluate((element) => {
            const inner = element.querySelector<HTMLElement>(".tiptap") ?? element;
            return inner.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(inner).paddingLeft);
          });
          expect(Math.abs(cancelX - textX)).toBeLessThanOrEqual(6);
          await expectEditorContainsWave(dialog, `recording ${width}/${mode}`);
          await dialog.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin123-pin-discussion-recording-${width}-${mode}.png` });
          const upload = page.waitForRequest("**/api/ai/voice-pin");
          await dialog.getByRole("button", { name: "Stop recording" }).click();
          await upload;
          await expect(dialog.getByText("Transcribing…")).toBeVisible();
          await expectVoiceMeterStopped(page, `pin processing ${width}/${mode}`);
          await expectEditorContainsWave(dialog, `processing ${width}/${mode}`);
          await dialog.screenshot({ animations: "disabled", caret: "hide", path: `${shots}/pin123-pin-discussion-transcribing-${width}-${mode}.png` });
          await dialog.screenshot({ animations: "allow", caret: "hide", path: `${shots}/pin123-pin-discussion-processing-${width}-${mode}.png` });
          await uploads.answer("DICTATED");
          await expect(dialog.getByRole("button", { name: "Record voice" })).toBeVisible();
          await expectVoiceMeterStopped(page, `pin idle ${width}/${mode}`);
          await expectWebVoiceFixtureStopped(page, `pin idle ${width}/${mode}`);
        }
        await expectWebVoiceFixtureStopped(page, `pin after all recordings ${width}`);
      } finally {
        await uploads.answer("DICTATED");
      }
    });
  });
}
