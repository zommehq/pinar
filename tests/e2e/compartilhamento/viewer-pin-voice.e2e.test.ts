import { expect, test } from "@playwright/test";
import { holdVoiceUploads, installWebVoice } from "../helpers/web-voice";

const sessionId = "viewer-voice";

const session = {
  createdAt: "2026-10-24T11:00:00.000Z",
  id: sessionId,
  page: {
    description: "Voice fixture.",
    title: "Voice fixture",
    url: "https://example.test/voice",
  },
  pins: [
    {
      comment: "Original note",
      coords: { x: 24, y: 48 },
      number: 1,
      pinId: "pin_1",
      selector: "button#save",
      tag: "button",
      type: "point",
    },
  ],
  shotId: sessionId,
  shotUrl: `/shots/${sessionId}.svg`,
};

test.beforeEach(async ({ page }) => {
  await installWebVoice(page);
  await page.route("**/api/auth/session", (route) => route.fulfill({
    json: { session: { kind: "local", plan: "free" } },
  }));
  await page.route("**/api/project-tree", (route) => route.fulfill({
    json: {
      tree: {
        projects: [{
          collections: [{
            createdAt: session.createdAt,
            id: "col_voice",
            isProtected: true,
            name: "Inbox",
            ownerId: "local",
            parentId: null,
            position: 0,
            projectId: "prj_voice",
            sessions: [],
            updatedAt: session.createdAt,
          }],
          createdAt: session.createdAt,
          icon: "user-round",
          id: "prj_voice",
          isProtected: true,
          name: "Personal",
          ownerId: "local",
          position: 0,
          updatedAt: session.createdAt,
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

// Mutation captured: without the dialog's voice guard, Escape with focus on
// the dialog header (outside the composer) closes the pin dialog and drops
// the recording or the pending transcription with it.
test("Escape outside the composer cancels the voice comment and keeps the pin dialog open", async ({ page }) => {
  const uploads = await holdVoiceUploads(page);
  await page.getByTitle("Open pin 1").click();
  const dialog = page.getByRole("dialog", { name: "Pin 1" });
  const microphone = dialog.getByRole("button", { name: "Record voice" });
  const stopRecording = dialog.getByRole("button", { name: "Stop recording" });
  const field = dialog.getByRole("textbox", { name: "Comment" });

  // Recording, focus on the Comments tab of the dialog header.
  await microphone.click();
  await expect(stopRecording).toBeVisible();
  await dialog.getByRole("tab", { name: "Comments" }).focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(stopRecording).toHaveCount(0);
  await expect(microphone).toBeVisible();

  // Transcribing, focus on the dialog's Close button: the upload is aborted
  // and its late answer never reaches the comment.
  await microphone.click();
  await stopRecording.click();
  await expect(dialog.getByText("Transcribing…")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).focus();
  const aborted = uploads.failed();
  await page.keyboard.press("Escape");
  await aborted;
  await expect(dialog).toBeVisible();
  await expect(microphone).toBeVisible();
  await uploads.answer("Late transcript");
  await expect(field).not.toContainText("Late transcript");

  // Idle: Escape closes the dialog as before.
  await dialog.getByRole("tab", { name: "Comments" }).focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
