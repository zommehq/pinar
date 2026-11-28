import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_DELIVERY_PREFERENCES } from "@pinar/shared";
import { DeliveryPreferencesProvider, deliveryPreferencesFromBody, useDeliveryPreferences } from "@/lib/delivery-preferences";
import { hostProvider } from "../../tests/helpers/delivery-preferences-host";
import { ServerI18nProvider } from "@/lib/i18n";
import enUi from "@/lib/ui-locales/en";

const SERVER_ANSWER = { ...DEFAULT_DELIVERY_PREFERENCES, autoCaptureDestination: true, ok: true };

describe("delivery preferences: automatic destination availability", () => {
  test("reads the availability from a GET or PATCH answer of /api/preferences", () => {
    expect(deliveryPreferencesFromBody({ ...SERVER_ANSWER, autoCaptureDestinationAvailable: false })).toEqual({
      autoCaptureDestinationAvailable: false,
      preferences: { ...DEFAULT_DELIVERY_PREFERENCES, autoCaptureDestination: true },
    });
    expect(deliveryPreferencesFromBody({ ...SERVER_ANSWER, autoCaptureDestinationAvailable: true })?.autoCaptureDestinationAvailable).toBe(true);
  });

  test("an answer without the field, or with anything but false, counts as available", () => {
    expect(deliveryPreferencesFromBody(SERVER_ANSWER)?.autoCaptureDestinationAvailable).toBe(true);
    for (const value of ["false", 0, null, "no"]) {
      expect(deliveryPreferencesFromBody({ ...SERVER_ANSWER, autoCaptureDestinationAvailable: value })?.autoCaptureDestinationAvailable).toBe(true);
    }
  });

  test("a body that is not an object is no answer at all", () => {
    for (const body of [null, "false", 42, undefined]) expect(deliveryPreferencesFromBody(body)).toBeNull();
  });

  test("before the server answers, the provider reports available and the preferences as not loaded", () => {
    let seen: ReturnType<typeof useDeliveryPreferences> | null = null;
    function Probe() {
      seen = useDeliveryPreferences();
      return null;
    }
    renderToStaticMarkup(
      <ServerI18nProvider initialLanguage="en" initialMessages={enUi}>
        <DeliveryPreferencesProvider>
          <Probe />
        </DeliveryPreferencesProvider>
      </ServerI18nProvider>,
    );
    expect(seen).not.toBeNull();
    const value = seen as unknown as ReturnType<typeof useDeliveryPreferences>;
    expect(value.autoCaptureDestinationAvailable).toBe(true);
    expect(value.available).toBe(false);
    expect(value.autoCaptureDestination).toBe(false);
  });

  test("refresh reads GET /api/preferences again", async () => {
    let seen: ReturnType<typeof useDeliveryPreferences> | null = null;
    function Probe() {
      seen = useDeliveryPreferences();
      return null;
    }
    renderToStaticMarkup(
      <ServerI18nProvider initialLanguage="en" initialMessages={enUi}>
        <DeliveryPreferencesProvider>
          <Probe />
        </DeliveryPreferencesProvider>
      </ServerI18nProvider>,
    );
    const value = seen as unknown as ReturnType<typeof useDeliveryPreferences>;
    const realFetch = globalThis.fetch;
    const requests: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ method: init?.method ?? "GET", url: String(input) });
      return new Response(JSON.stringify({ ...SERVER_ANSWER, autoCaptureDestinationAvailable: true }), { status: 200 });
    }) as typeof fetch;
    try {
      await value.refresh();
    } finally {
      globalThis.fetch = realFetch;
    }
    // The server render does not keep state, so this proves the read; the
    // browser e2e (capture-filing) proves the switch follows it.
    expect(requests).toEqual([{ method: "GET", url: "/api/preferences" }]);
  });
});

// fetch answers only when the test says so, in the order the test picks.
function deferredFetch() {
  const calls: Array<{ method: string; reject: (error: Error) => void; resolve: (response: Response) => void }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => calls.push({ method: init?.method ?? "GET", reject, resolve }))) as typeof fetch;
  return {
    answer(index: number, body: Record<string, unknown>) {
      const call = calls[index];
      if (!call) throw new Error(`no request #${index}; sent: ${calls.map((item) => item.method).join(", ")}`);
      call.resolve(Response.json({ ...DEFAULT_DELIVERY_PREFERENCES, ok: true, ...body }));
    },
    // A refusal (500), or no answer at all (the network failed).
    fail(index: number, how: "network" | "refused" = "refused") {
      const call = calls[index];
      if (!call) throw new Error(`no request #${index}; sent: ${calls.map((item) => item.method).join(", ")}`);
      if (how === "network") call.reject(new TypeError("fetch failed"));
      else call.resolve(Response.json({ error: "unavailable" }, { status: 500 }));
    },
    methods: () => calls.map((call) => call.method),
    restore() {
      globalThis.fetch = realFetch;
    },
  };
}

describe("delivery preferences: reads and patches keep their order", () => {
  // Lets the timers and answers already due run (the read again a patch asks for).
  const settle = async () => {
    for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  test("a read that started before a patch never overwrites what the patch saved", async () => {
    const server = deferredFetch();
    const host = hostProvider();
    try {
      // Mount: the first read answers "off".
      let value = host.render();
      server.answer(0, { autoCaptureDestination: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
      value = host.render();
      expect(value.available).toBe(true);
      expect(value.autoCaptureDestination).toBe(false);

      // A refresh is pending when the person turns the switch on.
      const staleRead = value.refresh();
      const write = value.patch({ autoCaptureDestination: true });
      expect(server.methods()).toEqual(["GET", "GET", "PATCH"]);
      server.answer(2, { autoCaptureDestination: true });
      await write;
      expect(host.render().autoCaptureDestination).toBe(true);

      // The refresh answers last, with what it read before the write.
      server.answer(1, { autoCaptureDestination: false });
      await staleRead;
      value = host.render();
      expect(value.autoCaptureDestination).toBe(true);
      expect(value.available).toBe(true);
    } finally {
      host.unmount();
      server.restore();
    }
  });

  test("control: between two reads the newest wins, whichever answers first", async () => {
    const server = deferredFetch();
    const host = hostProvider();
    try {
      let value = host.render();
      server.answer(0, { autoCaptureDestination: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
      value = host.render();

      // The newer read answers first; the older one, later, is dropped.
      const older = value.refresh();
      const newer = value.refresh();
      server.answer(2, { autoCaptureDestination: true });
      await newer;
      server.answer(1, { autoCaptureDestination: false });
      await older;
      expect(host.render().autoCaptureDestination).toBe(true);

      // The older read answers first; the newer one still decides.
      const first = host.render().refresh();
      const second = host.render().refresh();
      server.answer(3, { autoCaptureDestination: true });
      await first;
      server.answer(4, { autoCaptureDestination: false });
      await second;
      expect(host.render().autoCaptureDestination).toBe(false);
      expect(server.methods()).toEqual(["GET", "GET", "GET", "GET", "GET"]);
    } finally {
      host.unmount();
      server.restore();
    }
  });

  test("control: a read sent after a patch still updates the state", async () => {
    const server = deferredFetch();
    const host = hostProvider();
    try {
      host.render();
      server.answer(0, { autoCaptureDestination: false });
      await new Promise((resolve) => setTimeout(resolve, 0));

      const write = host.render().patch({ autoCaptureDestination: true });
      server.answer(1, { autoCaptureDestination: true });
      await write;
      const read = host.render().refresh();
      server.answer(2, { autoCaptureDestination: true, autoCaptureDestinationAvailable: false });
      await read;
      const value = host.render();
      expect(value.autoCaptureDestination).toBe(true);
      expect(value.autoCaptureDestinationAvailable).toBe(false);
      expect(server.methods()).toEqual(["GET", "PATCH", "GET"]);
    } finally {
      host.unmount();
      server.restore();
    }
  });

  // Review r4, P2: a settings patch still in flight when a newer read (the
  // assistant's refresh after a confirmed preferences proposal) applied the
  // server's state must not bring the older values back.
  test("a patch answering after a newer read never overwrites it", async () => {
    // ARRANGE: screenshots on; the settings turn the viewer off.
    const server = deferredFetch();
    const host = hostProvider();
    try {
      host.render();
      server.answer(0, { includeScreenshot: true, includeViewer: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const write = host.render().patch({ includeViewer: false });
      const read = host.render().refresh();

      // ACT: the read answers with the screenshot turned off meanwhile, then
      // the patch answers with what the server had when it wrote.
      server.answer(2, { includeScreenshot: false, includeViewer: false });
      await read;
      server.answer(1, { includeScreenshot: true, includeViewer: false });
      await write;

      // ASSERT
      const value = host.render();
      expect(server.methods()).toEqual(["GET", "PATCH", "GET"]);
      expect(value.includeScreenshot).toBe(false);
      expect(value.includeViewer).toBe(false);
    } finally {
      host.unmount();
      server.restore();
    }
  });

  for (const how of ["refused", "network"] as const) {
    test(`a patch that fails (${how}) after a newer read does not roll back over it`, async () => {
      // ARRANGE
      const server = deferredFetch();
      const host = hostProvider();
      try {
        host.render();
        server.answer(0, { includeScreenshot: true, includeViewer: true });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const write = host.render().patch({ includeViewer: false });
        const read = host.render().refresh();

        // ACT
        server.answer(2, { includeScreenshot: false, includeViewer: false });
        await read;
        server.fail(1, how);
        await write;
        const value = host.render();
        await settle();

        // ASSERT: and, as the patch may still have written, the page reads again.
        expect(value.includeScreenshot).toBe(false);
        expect(value.includeViewer).toBe(false);
        expect(server.methods()).toEqual(["GET", "PATCH", "GET", "GET"]);
      } finally {
        host.unmount();
        server.restore();
      }
    });
  }

  test("control: a lone patch applies the server's answer, and a lone failure rolls back", async () => {
    // ARRANGE
    const server = deferredFetch();
    const host = hostProvider();
    try {
      host.render();
      server.answer(0, { handoffMode: "compact", includeViewer: true });
      await new Promise((resolve) => setTimeout(resolve, 0));

      // ACT
      const applied = host.render().patch({ includeViewer: false });
      server.answer(1, { handoffMode: "full", includeViewer: false });
      await applied;
      const afterAnswer = host.render();
      const refused = host.render().patch({ includeViewer: true });
      const optimistic = host.render().includeViewer;
      server.fail(2);
      await refused;
      const afterRefusal = host.render().includeViewer;
      const lost = host.render().patch({ includeViewer: true });
      server.fail(3, "network");
      await lost;

      // ASSERT
      expect(afterAnswer.handoffMode).toBe("full");
      expect(afterAnswer.includeViewer).toBe(false);
      expect(optimistic).toBe(true);
      expect(afterRefusal).toBe(false);
      expect(host.render().includeViewer).toBe(false);
    } finally {
      host.unmount();
      server.restore();
    }
  });

  // Review r5, P2: the overtaken patch wrote after the newer read: the page
  // reads the server again once that patch settles.

  test("a patch whose write lands after a newer read makes the page read again and end on the server's value", async () => {
    // ARRANGE: screenshots on; the settings turn them off.
    const server = deferredFetch();
    const host = hostProvider();
    try {
      host.render();
      server.answer(0, { includeScreenshot: true });
      await settle();
      const write = host.render().patch({ includeScreenshot: false });
      const read = host.render().refresh();

      // ACT: the read answers before the patch wrote; the patch writes and answers after.
      server.answer(2, { includeScreenshot: true });
      await read;
      const beforeWrite = host.render().includeScreenshot;
      server.answer(1, { includeScreenshot: false });
      await write;
      await settle();
      const methods = server.methods();
      server.answer(3, { includeScreenshot: false });
      await settle();

      // ASSERT
      expect(beforeWrite).toBe(true);
      expect(methods).toEqual(["GET", "PATCH", "GET", "GET"]);
      expect(host.render().includeScreenshot).toBe(false);
      expect(server.methods()).toHaveLength(4);
    } finally {
      host.unmount();
      server.restore();
    }
  });

  test("several overtaken patches settling together read the server once, and that read asks for nothing more", async () => {
    // ARRANGE: three settings patches, then a newer read.
    const server = deferredFetch();
    const host = hostProvider();
    try {
      host.render();
      server.answer(0, {});
      await settle();
      const writes = [
        host.render().patch({ includeViewer: false }),
        host.render().patch({ handoffMode: "full" }),
        host.render().patch({ includeScreenshot: false }),
      ];
      const read = host.render().refresh();
      server.answer(4, {});
      await read;

      // ACT
      server.answer(1, { includeViewer: false });
      server.answer(2, { handoffMode: "full", includeViewer: false });
      server.fail(3, "network");
      await Promise.all(writes);
      await settle();
      server.answer(5, { handoffMode: "full", includeScreenshot: false, includeViewer: false });
      await settle();

      // ASSERT
      expect(server.methods()).toEqual(["GET", "PATCH", "PATCH", "PATCH", "GET", "GET"]);
      const value = host.render();
      expect([value.handoffMode, value.includeScreenshot, value.includeViewer]).toEqual(["full", false, false]);
    } finally {
      host.unmount();
      server.restore();
    }
  });

  test("control: a lone patch, and an overtaken one followed by a newer read, ask for no read again", async () => {
    // ARRANGE
    const server = deferredFetch();
    const host = hostProvider();
    try {
      host.render();
      server.answer(0, {});
      await settle();

      // ACT: a lone patch; then a patch overtaken by a read that starts
      // after it settled (that read already sees its write).
      const lone = host.render().patch({ includeViewer: false });
      server.answer(1, { includeViewer: false });
      await lone;
      await settle();
      const overtaken = host.render().patch({ handoffMode: "full" });
      const firstRead = host.render().refresh();
      server.answer(3, { includeViewer: false });
      await firstRead;
      server.answer(2, { handoffMode: "full", includeViewer: false });
      await overtaken;
      const laterRead = host.render().refresh();
      server.answer(4, { handoffMode: "full", includeViewer: false });
      await laterRead;
      await settle();

      // ASSERT
      expect(server.methods()).toEqual(["GET", "PATCH", "PATCH", "GET", "GET"]);
      expect(host.render().handoffMode).toBe("full");
    } finally {
      host.unmount();
      server.restore();
    }
  });
});
