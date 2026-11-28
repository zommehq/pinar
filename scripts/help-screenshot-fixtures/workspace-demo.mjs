// Fixture content for the help-screenshot workspace covers (capture-workspace,
// workspace-table, workspace-nested, workspace-review, workspace-security,
// capture-viewer, sharing-markdown). The covers must never show a real
// workspace, so every page, name, URL, comment and timestamp here is invented
// and neutral: domains are .test only, and no real person, company or product
// appears. The pages are rendered by renderFixtureShot, not captured.

// Renders one fictional page to a PNG data URL for a fixture capture.
export async function renderFixtureShot(browser, { accent, blocks, title }) {
  const page = await browser.newPage({ viewport: { height: 800, width: 1280 } });
  try {
    await page.setContent(`<!doctype html><html><head><style>
      body{margin:0;font-family:-apple-system,Segoe UI,sans-serif;background:#f6f7f9;color:#111827}
      header{height:64px;background:#fff;border-bottom:1px solid #e5e7eb;display:flex;align-items:center;gap:32px;padding:0 48px}
      .logo{width:96px;height:22px;border-radius:6px;background:${accent}}
      nav span{display:inline-block;width:72px;height:10px;margin-right:18px;border-radius:5px;background:#d1d5db}
      main{padding:40px 48px} h1{font-size:30px;margin:0 0 24px}
      .grid{display:grid;grid-template-columns:2fr 1fr;gap:24px}
      .block{background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:22px;min-height:120px;font-size:16px}
      .field{height:42px;border:1px solid #d1d5db;border-radius:8px;margin:10px 0}
      .button{height:46px;border-radius:10px;background:${accent};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;margin-top:16px}
    </style></head><body><header><div class="logo"></div><nav><span></span><span></span><span></span></nav></header>
    <main><h1>${title}</h1><div class="grid">${blocks.map((block) => `<div class="block">${block}</div>`).join("")}</div></main></body></html>`);
    return `data:image/png;base64,${(await page.screenshot({ type: "png" })).toString("base64")}`;
  } finally {
    await page.close();
  }
}

// The fictional pages the fixture shots show, keyed by name.
export const FIXTURE_SHOT_PAGES = {
  checkout: {
    accent: "#2563eb",
    blocks: [
      'Card number<div class="field"></div>Name on card<div class="field"></div>Card details<div class="field"></div>',
      'Order total<div class="field"></div><div class="button">Pay now</div>',
    ],
    title: "Checkout",
  },
  home: {
    accent: "#7c3aed",
    blocks: [
      'Featured<div class="field"></div><div class="field"></div>',
      'Cart<div class="field"></div>',
    ],
    title: "Home",
  },
  label: {
    accent: "#0f766e",
    blocks: [
      'Label preview<div class="field"></div><div class="field"></div>',
      'Print<div class="button">Print label</div>',
    ],
    title: "Shipping label",
  },
  notices: {
    accent: "#e11d48",
    blocks: [
      'About the season<div class="field"></div>',
      'Subscribe<div class="button">Join the list</div>',
    ],
    title: "Spring notices",
  },
  returns: {
    accent: "#4f46e5",
    blocks: [
      'Reason<div class="field"></div><div class="field"></div>',
      'Upload<div class="button">Attach photo</div>',
    ],
    title: "Returns",
  },
  summary: {
    accent: "#059669",
    blocks: [
      '2 items<div class="field"></div><div class="field"></div>',
      'Discount<div class="field"></div>',
    ],
    title: "Order summary",
  },
  tickets: {
    accent: "#0891b2",
    blocks: [
      'Open<div class="field"></div><div class="field"></div><div class="field"></div>',
      'Snoozed<div class="field"></div>',
    ],
    title: "Tickets",
  },
  tracking: {
    accent: "#b45309",
    blocks: [
      'Timeline<div class="field"></div><div class="field"></div>',
      'Carrier<div class="field"></div>',
    ],
    title: "Tracking",
  },
};

// The nested collection `workspace-nested` selects in the sidebar.
export const FIXTURE_NESTED_COLLECTION = "Fulfillment";

// The fixture workspace itself: collections under the Personal project the
// server seeds (plus one nested), one side project, and the sessions with
// their shots, pins and reviews. Timestamps are fixed so every run draws the
// same dates.
export const WORKSPACE_FIXTURE = {
  personalCollections: [
    { key: "harbor", name: "Harbor Supply" },
    { key: "fulfillment", name: "Fulfillment", parent: "harbor" },
    { key: "support", name: "Support Desk" },
  ],
  sideProject: {
    collections: [{ key: "notices", name: "Notices" }],
    name: "Meadow Market",
  },
  shots: [
    {
      collection: "harbor",
      createdAt: "2026-10-19T18:12:00.000Z",
      id: "help_ws_payment",
      image: "checkout",
      page: { title: "Payment | Harbor Supply", url: "https://shop.example.test/checkout/payment" },
      pins: [
        { comment: "Pay now sits under the order total on narrow screens", coords: { x: 905, y: 330 }, id: "p_ws_pay_1", kind: "element" },
        { comment: "The card number field has no label", coords: { x: 420, y: 250 }, id: "p_ws_pay_2", kind: "element" },
        { comment: "Card details overflow the card panel", coords: { x: 610, y: 392 }, id: "p_ws_pay_3", kind: "element" },
      ],
    },
    {
      batch: { id: "help_ws_batch_checkout", label: "Checkout review", startedAt: "2026-10-19T17:55:00.000Z" },
      collection: "harbor",
      createdAt: "2026-10-19T18:05:00.000Z",
      id: "help_ws_checkout",
      image: "checkout",
      page: { title: "Checkout | Harbor Supply", url: "https://shop.example.test/checkout" },
      pins: [
        { comment: "Promo code field is cut in half", coords: { x: 350, y: 430 }, id: "p_ws_chk_1", kind: "element" },
      ],
    },
    {
      batch: { id: "help_ws_batch_checkout", label: "Checkout review", startedAt: "2026-10-19T17:55:00.000Z" },
      collection: "harbor",
      createdAt: "2026-10-19T17:58:00.000Z",
      id: "help_ws_summary",
      image: "summary",
      page: { title: "Order summary | Harbor Supply", url: "https://shop.example.test/checkout/summary" },
      pins: [
        { comment: "Discount line drops the currency symbol", coords: { x: 880, y: 340 }, id: "p_ws_sum_1", kind: "element" },
        { comment: "Item count does not update", coords: { x: 380, y: 260 }, id: "p_ws_sum_2", kind: "element" },
      ],
    },
    {
      collection: "fulfillment",
      createdAt: "2026-10-19T17:41:00.000Z",
      id: "help_ws_label",
      image: "label",
      page: { title: "Shipping label | Harbor Supply", url: "https://ship.example.test/labels/4821" },
      pins: [
        { comment: "Label text clips at the right margin", coords: { x: 990, y: 300 }, id: "p_ws_lab_1", kind: "element" },
      ],
    },
    {
      collection: "fulfillment",
      createdAt: "2026-10-19T17:36:00.000Z",
      id: "help_ws_tracking",
      image: "tracking",
      page: { title: "Tracking | Harbor Supply", url: "https://ship.example.test/tracking" },
      pins: [
        { comment: "Tracking link is not underlined", coords: { x: 470, y: 300 }, id: "p_ws_trk_1", kind: "element" },
        { comment: "Status chip is too light to read", coords: { x: 880, y: 260 }, id: "p_ws_trk_2", kind: "element" },
      ],
    },
    {
      collection: "fulfillment",
      createdAt: "2026-10-19T17:22:00.000Z",
      id: "help_ws_returns",
      image: "returns",
      page: { title: "Returns | Harbor Supply", url: "https://ship.example.test/returns" },
      pins: [
        { comment: "Reason dropdown lists a single option", coords: { x: 410, y: 280 }, id: "p_ws_ret_1", kind: "element" },
      ],
    },
    {
      collection: "fulfillment",
      createdAt: "2026-10-19T17:05:00.000Z",
      id: "help_ws_slip",
      image: "label",
      page: { title: "Packing slip | Harbor Supply", url: "https://ship.example.test/slips/4822" },
      pins: [
        { comment: "Slip hides the item column", coords: { x: 520, y: 320 }, id: "p_ws_slp_1", kind: "element" },
      ],
    },
    {
      collection: "fulfillment",
      createdAt: "2026-10-19T16:58:00.000Z",
      id: "help_ws_pickup",
      image: "tracking",
      page: { title: "Carrier pickup | Harbor Supply", url: "https://ship.example.test/pickup" },
      pins: [
        { comment: "Slot picker defaults to a past date", coords: { x: 430, y: 300 }, id: "p_ws_pku_1", kind: "element" },
        { comment: "Confirm button has no focus ring", coords: { x: 880, y: 330 }, id: "p_ws_pku_2", kind: "element" },
      ],
    },
    {
      collection: "support",
      createdAt: "2026-10-19T16:48:00.000Z",
      id: "help_ws_tickets",
      image: "tickets",
      page: { title: "Tickets | Harbor Supply", url: "https://support.example.test/tickets" },
      pins: [
        { comment: "Search icon is too faint", coords: { x: 300, y: 240 }, id: "p_ws_tkt_1", kind: "element" },
        { comment: "Rows are hard to scan apart", coords: { x: 520, y: 340 }, id: "p_ws_tkt_2", kind: "element" },
      ],
    },
    {
      collection: "support",
      createdAt: "2026-10-19T16:12:00.000Z",
      id: "help_ws_macro",
      image: "tickets",
      page: { title: "Reply templates | Harbor Supply", url: "https://support.example.test/templates" },
      pins: [
        { comment: "Save is disabled with no hint", coords: { x: 900, y: 320 }, id: "p_ws_tpl_1", kind: "element" },
      ],
    },
    {
      collection: "inbox",
      createdAt: "2026-10-19T15:52:00.000Z",
      id: "help_ws_home",
      image: "home",
      page: { title: "Home | Harbor Supply", url: "https://shop.example.test/" },
      pins: [
        { comment: "Hero headline wraps to three lines", coords: { x: 640, y: 180 }, id: "p_ws_hom_1", kind: "element" },
        { comment: "Menu collapses at the wrong width", coords: { x: 980, y: 40 }, id: "p_ws_hom_2", kind: "element" },
      ],
    },
    {
      collection: "inbox",
      createdAt: "2026-10-19T15:20:00.000Z",
      id: "help_ws_cart",
      image: "summary",
      page: { title: "Cart | Harbor Supply", url: "https://shop.example.test/cart" },
      pins: [
        { comment: "Empty cart message is too quiet", coords: { x: 400, y: 280 }, id: "p_ws_crt_1", kind: "element" },
      ],
    },
    {
      collection: "notices",
      createdAt: "2026-10-19T14:52:00.000Z",
      id: "help_ws_notice",
      image: "notices",
      page: { title: "Spring notices | Meadow Market", url: "https://notices.example.test/spring" },
      pins: [
        { comment: "Subscribe form overlaps the footer", coords: { x: 900, y: 360 }, id: "p_ws_ntc_1", kind: "element" },
      ],
    },
    {
      collection: "notices",
      createdAt: "2026-10-19T14:05:00.000Z",
      id: "help_ws_calendar",
      image: "notices",
      page: { title: "Events | Meadow Market", url: "https://notices.example.test/events" },
      pins: [
        { comment: "Date chips wrap mid-word", coords: { x: 380, y: 270 }, id: "p_ws_evt_1", kind: "element" },
      ],
    },
  ],
  // Human review actions on fixture pins, so the review column and badges
  // show the mix a worked-in workspace has: accepted, reopened and open.
  reviews: [
    { actions: ["accept"], captureId: "help_ws_payment", pinId: "p_ws_pay_2" },
    { actions: ["accept"], captureId: "help_ws_label", pinId: "p_ws_lab_1" },
    { actions: ["accept", "reopen"], captureId: "help_ws_tickets", pinId: "p_ws_tkt_1" },
  ],
};

// Creates the fixture workspace on a freshly seeded Pinar through the public
// workspace routes: the Personal project and its Inbox come from the server,
// everything else is created here. `page` must be on the demo server's origin
// so these fetch calls are same-origin.
export async function seedWorkspaceDemo(page, images) {
  await page.evaluate(async (data) => {
    const get = async (path) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      return response.json();
    };
    const post = async (path, body) => {
      const response = await fetch(path, {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      return response.json();
    };
    const tree = (await get("/api/project-tree")).tree;
    const personal = tree.projects.find((project) => project.name === "Personal") ?? tree.projects[0];
    const collections = { inbox: personal.collections.find((collection) => collection.name === "Inbox").id };
    for (const wanted of data.personalCollections) {
      const { collection } = await post(`/api/projects/${personal.id}/collections`, {
        ...(wanted.parent ? { parentId: collections[wanted.parent] } : {}),
        name: wanted.name,
      });
      collections[wanted.key] = collection.id;
    }
    const { project: side } = await post("/api/projects", { name: data.sideProject.name });
    for (const wanted of data.sideProject.collections) {
      const { collection } = await post(`/api/projects/${side.id}/collections`, { name: wanted.name });
      collections[wanted.key] = collection.id;
    }
    for (const shot of data.shots) {
      await post("/api/shots", {
        ...(shot.batch ? { batch: shot.batch } : {}),
        collectionId: collections[shot.collection],
        createdAt: shot.createdAt,
        id: shot.id,
        image: data.images[shot.image],
        page: shot.page,
        pins: shot.pins,
      });
    }
    for (const review of data.reviews) {
      for (const action of review.actions) {
        await post(`/api/sessions/${review.captureId}/pins/${review.pinId}/review`, { action });
      }
    }
  }, { ...WORKSPACE_FIXTURE, images });
}
