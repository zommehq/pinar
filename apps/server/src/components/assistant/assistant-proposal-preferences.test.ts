// A confirmed or undone preferences proposal refreshes the page's
// preferences (review r2, P2): the real DeliveryPreferencesProvider, the
// real card action and a stubbed server; the next copy follows the change.
import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_DELIVERY_PREFERENCES, formatClipboardText, type DeliveryPreferences } from "@pinar/shared";
import { hostProvider } from "../../../tests/helpers/delivery-preferences-host";
import type { AssistantProposalActionKind, AssistantPublicProposal } from "./assistant-client";
import { applyAssistantProposalAction, type AssistantProposalCardStates } from "./assistant-conversation";

const SHOT_URL = "https://pinar.test/shots/private.png";
const PROPOSAL_ID = "apr_ABCDEFGHIJKLMNOPQRSTUVWX";

function preferencesProposal(overrides: Partial<AssistantPublicProposal> = {}): AssistantPublicProposal {
  return {
    createdAt: "2026-10-01T00:00:00.000Z",
    display: { action: "update_preferences", params: { count: 1, "includeScreenshot.from": "on", "includeScreenshot.to": "off" } },
    errorCode: null,
    executedAt: null,
    expiresAt: "2026-10-01T00:10:00.000Z",
    id: PROPOSAL_ID,
    messageId: "amg_2",
    risk: "reversible",
    status: "proposed",
    threadId: "ath_1",
    tool: "pinar.update_preferences",
    undoExpiresAt: null,
    ...overrides,
  };
}

// The handoff copy the history page writes (HistoryDashboard copy).
function copyWith(preferences: Pick<DeliveryPreferences, "handoffMode" | "includeScreenshot" | "language">): string {
  return formatClipboardText(
    { title: "Checkout", url: "https://example.test" },
    [{ comment: "Review", number: 1 }],
    SHOT_URL,
    "/v/capture.md",
    "capture",
    preferences.includeScreenshot,
    preferences.handoffMode,
    preferences.language,
  );
}

interface FakeServer {
  saved: DeliveryPreferences;
}

// The server: /api/preferences reads what is saved; confirm turns the
// screenshot off, undo turns it back on, each answering with `answer`.
function stubServer(answer: (kind: string) => AssistantPublicProposal): FakeServer {
  const server: FakeServer = { saved: { ...DEFAULT_DELIVERY_PREFERENCES, includeScreenshot: true, language: "en" } };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/preferences") return Response.json({ ok: true, ...server.saved });
    const kind = url.split("/").at(-1) ?? "";
    if (kind === "confirm") server.saved = { ...server.saved, includeScreenshot: false };
    if (kind === "undo") server.saved = { ...server.saved, includeScreenshot: true };
    return Response.json({ proposal: answer(kind) });
  }) as typeof fetch;
  return server;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function act(kind: AssistantProposalActionKind, refresh: () => Promise<void>, generation = { current: 0 }) {
  let states: AssistantProposalCardStates = {};
  await applyAssistantProposalAction(
    {
      generation,
      inFlight: new Set(),
      onPreferencesChanged: refresh,
      setProposalStates: (update) => {
        states = update(states);
      },
    },
    kind,
    preferencesProposal(),
  );
  return states;
}

describe("a preferences proposal refreshes the page's preferences", () => {
  test("confirm turns the screenshot off for the next copy, and undo brings it back", async () => {
    // ARRANGE
    stubServer((kind) => preferencesProposal({ status: kind === "undo" ? "undone" : "executed" }));
    const host = hostProvider();
    try {
      host.render();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const loaded = host.render();
      expect(loaded.includeScreenshot).toBe(true);
      expect(copyWith(loaded)).toContain(SHOT_URL);

      // ACT
      await act("confirm", loaded.refresh);
      const confirmed = host.render();
      await act("undo", confirmed.refresh);
      const undone = host.render();

      // ASSERT
      expect(confirmed.includeScreenshot).toBe(false);
      expect(copyWith(confirmed)).not.toContain(SHOT_URL);
      expect(undone.includeScreenshot).toBe(true);
      expect(copyWith(undone)).toContain(SHOT_URL);
    } finally {
      host.unmount();
    }
  });

  test("a confirm answered after a conversation switch still refreshes the preferences", async () => {
    // ARRANGE: the person opens another conversation while the confirm runs.
    stubServer(() => preferencesProposal({ status: "executed" }));
    const server = globalThis.fetch;
    const generation = { current: 0 };
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/confirm")) generation.current += 1;
      return server(input, init);
    }) as typeof fetch;
    const host = hostProvider();
    try {
      host.render();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const loaded = host.render();

      // ACT
      const states = await act("confirm", loaded.refresh, generation);

      // ASSERT
      expect(states).toEqual({ [PROPOSAL_ID]: { errorKey: null, pending: true, proposal: null } });
      expect(host.render().includeScreenshot).toBe(false);
    } finally {
      host.unmount();
    }
  });

  test("a confirm whose answer is lost to a conflict, settled executed by the thread read, refreshes too", async () => {
    // ARRANGE: the confirm ran (a recovery settled it); the click gets a 409.
    const saved = { ...DEFAULT_DELIVERY_PREFERENCES, includeScreenshot: false, language: "en" };
    const thread = { createdAt: "2026-10-01T00:00:00.000Z", id: "ath_1", title: "T", updatedAt: "2026-10-01T00:00:00.000Z" };
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/preferences") return Response.json({ ok: true, ...saved });
      if (url.endsWith("/confirm")) return Response.json({ code: "proposal_not_pending" }, { status: 409 });
      return Response.json({ messages: [], proposals: [preferencesProposal({ status: "executed" })], thread });
    }) as typeof fetch;
    let refreshes = 0;

    // ACT
    const states = await act("confirm", async () => {
      refreshes += 1;
    });

    // ASSERT
    expect(states[PROPOSAL_ID]?.proposal?.status).toBe("executed");
    expect(refreshes).toBe(1);
  });

  test("a settings patch answering after the confirm's refresh leaves the screenshot off (review r4)", async () => {
    // ARRANGE: the settings turn the viewer off; their answer arrives late.
    let saved: DeliveryPreferences = { ...DEFAULT_DELIVERY_PREFERENCES, includeScreenshot: true, includeViewer: true, language: "en" };
    let answerPatch: () => void = () => undefined;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/preferences" && init?.method === "PATCH") {
        saved = { ...saved, includeViewer: false };
        const older = { ok: true, ...saved };
        return new Promise<Response>((resolve) => {
          answerPatch = () => resolve(Response.json(older));
        });
      }
      if (url.endsWith("/confirm")) {
        saved = { ...saved, includeScreenshot: false };
        return Response.json({ proposal: preferencesProposal({ status: "executed" }) });
      }
      return Response.json({ ok: true, ...saved });
    }) as typeof fetch;
    const host = hostProvider();
    try {
      host.render();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const loaded = host.render();
      const settingsPatch = loaded.patch({ includeViewer: false });

      // ACT
      await act("confirm", loaded.refresh);
      const confirmed = host.render().includeScreenshot;
      answerPatch();
      await settingsPatch;

      // ASSERT
      const value = host.render();
      expect(confirmed).toBe(false);
      expect(value.includeScreenshot).toBe(false);
      expect(value.includeViewer).toBe(false);
      expect(copyWith(value)).not.toContain(SHOT_URL);
    } finally {
      host.unmount();
    }
  });

  test("control: a failed confirm, a reject and another tool leave the preferences unread", async () => {
    // ARRANGE
    const cases: Array<[AssistantProposalActionKind, Partial<AssistantPublicProposal>]> = [
      ["confirm", { errorCode: "proposal_stale", status: "failed" }],
      ["reject", { status: "rejected" }],
      ["confirm", { status: "executed", tool: "pinar.move_session" }],
    ];
    for (const [kind, answer] of cases) {
      stubServer(() => preferencesProposal(answer));
      let refreshes = 0;

      // ACT
      await act(kind, async () => {
        refreshes += 1;
      });

      // ASSERT
      expect({ answer, refreshes }).toEqual({ answer, refreshes: 0 });
    }
  });
});
