import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseVisualCapture, VISUAL_CONTEXT_FIXTURES } from "@pinar/shared";
import { CURRENT_LEGAL_VERSION } from "../lib/legal-documents";
import { handleApiRequest, handlePublicRequest, resetLocalApiForTests } from "./api.local";
import { handleCloudApiRequest, handleCloudPublicRequest, resetCloudMemoryStateForTests } from "./cloud-api";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

for (const mode of ["local", "cloud"]) test(`${mode}: progressive screenshots form one session and combined handoff`, async () => {
  const previousHome = process.env.PINAR_HOME;
  const origin = mode === "local" ? "http://127.0.0.1:17373" : "https://pinar.test";
  const identity = { id: `ins_${"C".repeat(24)}`, token: `pit_${"c".repeat(43)}` };
  const headers = mode === "cloud" ? { authorization: `Bearer ${identity.token}`, "x-pinar-installation-id": identity.id } : {};
  const env = { AUTH_PEPPER: "isolated-session-contract" };
  const home = mkdtempSync(join(tmpdir(), "pinar-session-contract-"));
  process.env.PINAR_HOME = home;
  resetLocalApiForTests();
  resetCloudMemoryStateForTests();
  const request = (path: string, body?: unknown, method = body ? "POST" : "GET") => {
    const req = new Request(`${origin}${path}`, { method, headers: { ...headers, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return mode === "local" ? handleApiRequest(req) : handleCloudApiRequest(req, env);
  };
  try {
    if (mode === "cloud") {
      const registered = await request("/api/installations", { installationId: identity.id, installationToken: identity.token, legalAcceptance: { accepted: true, locale: "en", termsVersion: CURRENT_LEGAL_VERSION, privacyVersion: CURRENT_LEGAL_VERSION, acceptableUseVersion: CURRENT_LEGAL_VERSION } });
      expect(registered.status).toBe(201);
    }
    const capture = parseVisualCapture(VISUAL_CONTEXT_FIXTURES.elementV0);
    const batch = { id: "review_contract", label: "Review session", startedAt: new Date().toISOString() };
    for (let index = 0; index < 3; index++) {
      const id = `review_capture_${index}`;
      const uploaded = await request("/api/shots", { ...capture, id, captureId: id, image: png, batch, page: { title: `Page ${index}`, url: `${origin}/page/${index > 0 ? 2 : 1}` }, pins: [{ ...capture.pins[0], id: `pin_${index}`, pinId: `pin_${index}`, comment: `Comment ${index}` }] });
      expect(uploaded.status).toBe(201);
    }
    const history = await (await request("/api/history?batchId=review_contract")).json() as any;
    expect(history.sessions).toHaveLength(3);
    expect(new Set(history.sessions.map((session: any) => session.batchId)).size).toBe(1);
    expect(new Set(history.sessions.map((session: any) => session.shotUrl)).size).toBe(3);
    const finished = await request("/api/batches/review_contract/finish", { finishedAt: new Date().toISOString() });
    expect(finished.status).toBe(200);
    const response = await request("/api/batches/review_contract/markdown");
    expect(response.status).toBe(200);
    const markdown = await response.text();
    expect(markdown).not.toContain("Complementary history");
    for (let index = 0; index < 3; index++) {
      expect(markdown).toContain(`Comment ${index}`);
      expect(markdown).toContain(`review_capture_${index}`);
      expect(markdown).toContain(`pin_${index}`);
    }
    const heading = "Complementary history (not actionable)";
    const fenceCount = (text: string) => text.match(/```pinar-visual-context/g)?.length ?? 0;
    // Three open pins without history: nothing to add, so the preference never duplicates them.
    const explicitDetailedResponse = await request("/api/batches/review_contract/markdown?includeViewerContent=1");
    expect(explicitDetailedResponse.status).toBe(200);
    const explicitDetailed = await explicitDetailedResponse.text();
    expect(explicitDetailed).toBe(markdown);
    expect(fenceCount(explicitDetailed)).toBe(3);
    const preferencePatch = await request(
      "/api/preferences",
      { copyViewerContent: true },
      "PATCH",
    );
    expect(preferencePatch.status).toBe(200);
    const detailedResponse = await request("/api/batches/review_contract/markdown");
    expect(detailedResponse.status).toBe(200);
    const detailed = await detailedResponse.text();
    expect(detailed).toBe(markdown);
    expect(detailed).not.toContain("full viewer Markdown");
    expect(detailed).not.toContain("pinar-viewer-reference");
    expect(detailed).not.toContain(heading);
    expect(detailed.match(/Comment 0/g)).toHaveLength(1);
    expect(detailed).toContain("captureId\":\"review_capture_0\"");
    expect(detailed).toContain("pinId\":\"pin_0\"");
    expect(detailed).not.toContain("token=");
    // An accepted pin leaves the actionable copy and appears once, concisely, as complementary history.
    const accepted = await request("/api/sessions/review_capture_1/pins/pin_1/review", { action: "accept" });
    expect(accepted.status).toBe(200);
    const withHistory = await (await request("/api/batches/review_contract/markdown")).text();
    expect(fenceCount(withHistory)).toBe(2);
    expect(withHistory).toContain(heading);
    expect(withHistory).toContain("### Page 1");
    expect(withHistory).toContain("- #1 (pin_1): Comment 1 — accepted");
    expect(withHistory.match(/Comment 1/g)).toHaveLength(1);
    expect(withHistory.split(heading)[0]).not.toContain("review_capture_1\"");
    expect(withHistory).not.toContain("pinar-viewer-reference");
    const withoutHistory = await (await request("/api/batches/review_contract/markdown?includeViewerContent=0")).text();
    expect(fenceCount(withoutHistory)).toBe(2);
    expect(withoutHistory).not.toContain(heading);
    expect(withoutHistory).not.toContain("Comment 1");
    const acceptedPage = await (await request("/api/sessions/review_capture_1/markdown")).text();
    expect(acceptedPage).toContain("\"pins\":[]");
    expect(acceptedPage.match(/Comment 1/g)).toHaveLength(1);
    expect(acceptedPage.split(heading)[0]).not.toContain("Comment 1");
    const acceptedPageOff = await (await request("/api/sessions/review_capture_1/markdown?includeViewerContent=0")).text();
    expect(acceptedPageOff).not.toContain("Comment 1");
    expect(acceptedPageOff).not.toContain(heading);
    const pageResponse = await request("/api/sessions/review_capture_0/markdown");
    expect(pageResponse.status).toBe(200);
    const pageMarkdown = await pageResponse.text();
    expect(pageMarkdown).toContain("captureId\":\"review_capture_0\"");
    expect(pageMarkdown).toContain("pinId\":\"pin_0\"");
    expect(pageMarkdown).not.toContain("token=");
    const includeViewerOff = await request(
      "/api/preferences",
      { includeViewer: false },
      "PATCH",
    );
    expect(includeViewerOff.status).toBe(200);
    const compactAfterViewerOff = await request("/api/batches/review_contract/markdown");
    expect(compactAfterViewerOff.status).toBe(200);
    expect(await compactAfterViewerOff.text()).not.toContain("Complementary history");
    const explicitAfterViewerOff = await request("/api/batches/review_contract/markdown?includeViewerContent=1");
    expect(explicitAfterViewerOff.status).toBe(200);
    expect(await explicitAfterViewerOff.text()).not.toContain("Complementary history");
    const pageAfterViewerOff = await request("/api/sessions/review_capture_0/markdown");
    expect(pageAfterViewerOff.status).toBe(200);
    expect(await pageAfterViewerOff.text()).not.toContain("Complementary history");
    if (mode === "cloud") {
      const anonymous = await handleCloudApiRequest(new Request(`${origin}/api/batches/review_contract/markdown`), env);
      expect(anonymous.status).toBe(401);
      const anonymousPage = await handleCloudApiRequest(new Request(`${origin}/api/sessions/review_capture_0/markdown`), env);
      expect(anonymousPage.status).toBe(401);
      const publicResponse = await handleCloudPublicRequest(new Request(`${origin}/b/review_contract.md`), env);
      expect(publicResponse.status).toBe(404);
      const other = { id: `ins_${"D".repeat(24)}`, token: `pit_${"d".repeat(43)}` };
      expect((await request("/api/installations", { installationId: other.id, installationToken: other.token, legalAcceptance: { accepted: true, locale: "en", termsVersion: CURRENT_LEGAL_VERSION, privacyVersion: CURRENT_LEGAL_VERSION, acceptableUseVersion: CURRENT_LEGAL_VERSION } })).status).toBe(201);
      const denied = await handleCloudApiRequest(new Request(`${origin}/api/batches/review_contract/markdown`, { headers: { authorization: `Bearer ${other.token}`, "x-pinar-installation-id": other.id } }), env);
      expect(denied.status).toBe(404);
      const deniedPage = await handleCloudApiRequest(new Request(`${origin}/api/sessions/review_capture_0/markdown`, { headers: { authorization: `Bearer ${other.token}`, "x-pinar-installation-id": other.id } }), env);
      expect(deniedPage.status).toBe(404);
    } else {
      const publicResponse = await handlePublicRequest(new Request(`${origin}/b/review_contract.md`));
      expect(publicResponse.status).toBe(200);
      expect(await publicResponse.text()).not.toContain("Complementary history");
    }
    expect((await request("/api/history/review_capture_1", undefined, "DELETE")).status).toBe(200);
    expect((await (await request("/api/history?batchId=review_contract")).json() as any).sessions).toHaveLength(2);
  } finally {
    resetLocalApiForTests();
    resetCloudMemoryStateForTests();
    if (previousHome === undefined) delete process.env.PINAR_HOME;
    else process.env.PINAR_HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
  }
});

// The batch handoff is work in the order the user captured the pages: the
// cloud feed lists newest-first and local filings follow the collection
// position, but the agent must read the oldest capture first, with pins in
// their creation sequence. The fixture uploads newest-first, so both listing
// orders disagree with the creation order.
for (const mode of ["local", "cloud"]) test(`${mode}: batch handoff lists captures oldest-created first`, async () => {
  const previousHome = process.env.PINAR_HOME;
  const previousMcpCodeMode = process.env.PINAR_MCP_CODE_MODE;
  const origin = mode === "local" ? "http://127.0.0.1:17373" : "https://pinar.test";
  const identity = { id: `ins_${"O".repeat(24)}`, token: `pit_${"o".repeat(43)}` };
  const headers = mode === "cloud" ? { authorization: `Bearer ${identity.token}`, "x-pinar-installation-id": identity.id } : {};
  const env = { AUTH_PEPPER: "isolated-session-ordering" };
  const home = mkdtempSync(join(tmpdir(), "pinar-session-ordering-"));
  process.env.PINAR_HOME = home;
  resetLocalApiForTests();
  resetCloudMemoryStateForTests();
  const request = (path: string, body?: unknown, method = body ? "POST" : "GET") => {
    const req = new Request(`${origin}${path}`, { method, headers: { ...headers, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return mode === "local" ? handleApiRequest(req) : handleCloudApiRequest(req, env);
  };
  const fenceOrder = (markdown: string) => [...markdown.matchAll(/```pinar-visual-context\n([\s\S]*?)\n```/g)].map((match) => (JSON.parse(match[1]) as any).captureId);
  const assertOldestFirst = (markdown: string, label: string) => {
    expect(fenceOrder(markdown), `${label} capture order: ${fenceOrder(markdown).join(", ")}`).toEqual(["order_capture_a", "order_capture_b", "order_capture_c"]);
    expect(markdown, `${label} viewer links`).toContain(`1. ${origin}/v/order_capture_a.md\n2. ${origin}/v/order_capture_b.md\n3. ${origin}/v/order_capture_c.md`);
  };
  try {
    if (mode === "local") {
      // Default code-mode catalog coverage lives in local-mcp.test.ts.
      process.env.PINAR_MCP_CODE_MODE = "off";
    }
    if (mode === "cloud") {
      const registered = await request("/api/installations", { installationId: identity.id, installationToken: identity.token, legalAcceptance: { accepted: true, locale: "en", termsVersion: CURRENT_LEGAL_VERSION, privacyVersion: CURRENT_LEGAL_VERSION, acceptableUseVersion: CURRENT_LEGAL_VERSION } });
      expect(registered.status).toBe(201);
    }
    const capture = parseVisualCapture(VISUAL_CONTEXT_FIXTURES.elementV0);
    const batch = { id: "order_batch", label: "Order batch", startedAt: new Date().toISOString() };
    // Revisits of one page, newest uploaded first: the cloud feed and the
    // local filing position both start from order_capture_c.
    const uploads = [
      { createdAt: "2026-01-06T12:00:00.000Z", comment: "Order C", id: "order_capture_c" },
      { createdAt: "2026-01-06T11:00:00.000Z", comment: "Order B", id: "order_capture_b" },
      { createdAt: "2026-01-06T10:00:00.000Z", comment: "Order A", id: "order_capture_a" },
    ];
    for (const upload of uploads) {
      const uploaded = await request("/api/shots", { ...capture, id: upload.id, captureId: upload.id, createdAt: upload.createdAt, image: png, batch, page: { title: "Order page", url: `${origin}/page/order` }, pins: [{ ...capture.pins[0], id: `pin_${upload.id}`, pinId: `pin_${upload.id}`, comment: upload.comment }] });
      expect(uploaded.status).toBe(201);
    }
    const privateMarkdown = await (await request("/api/batches/order_batch/markdown")).text();
    assertOldestFirst(privateMarkdown, "private markdown route");
    expect(privateMarkdown).not.toContain("Complementary history");
    expect(privateMarkdown).toContain("pinId\":\"pin_order_capture_a\"");
    if (mode === "local") {
      const publicResponse = await handlePublicRequest(new Request(`${origin}/b/order_batch.md`));
      expect(publicResponse.status).toBe(200);
      assertOldestFirst(await publicResponse.text(), "/b/ bundle");
      // The local MCP consumer funnels the same tree order through the formatter.
      const mcpInit = await request("/api/mcp", { id: 0, jsonrpc: "2.0", method: "initialize", params: { capabilities: {}, clientInfo: { name: "order-contract", version: "0.0.0" }, protocolVersion: "2025-11-25" } });
      expect(mcpInit.status).toBe(200);
      const mcpSessionId = mcpInit.headers.get("mcp-session-id");
      expect(mcpSessionId).toBeTruthy();
      const mcpBody = await handleApiRequest(new Request(`${origin}/api/mcp`, {
        body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/call", params: { arguments: { batchId: "order_batch" }, name: "pinar.get_batch_markdown" } }),
        headers: { "content-type": "application/json", ...(mcpSessionId ? { "mcp-session-id": mcpSessionId } : {}) },
        method: "POST",
      })).then((response) => response.json()) as any;
      expect(mcpBody.result?.isError ?? false, JSON.stringify(mcpBody)).toBe(false);
      assertOldestFirst(String(mcpBody.result?.content?.[0]?.text || ""), "MCP get_batch_markdown");
    }
  } finally {
    if (mode === "local") {
      if (previousMcpCodeMode === undefined) delete process.env.PINAR_MCP_CODE_MODE;
      else process.env.PINAR_MCP_CODE_MODE = previousMcpCodeMode;
    }
    resetLocalApiForTests();
    resetCloudMemoryStateForTests();
    if (previousHome === undefined) delete process.env.PINAR_HOME;
    else process.env.PINAR_HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
  }
});

// PIN100 F1 consumer regression: two captures of the same URL reuse one pin
// id, so a review recorded on one capture must not resolve the other
// capture's same-id pin. The newer capture is uploaded first, so the cloud
// feed (newest-first) and the local filing position both list it before the
// older one. The review action vocabulary is the shared pin-review human
// action (accept/reopen); an unreviewed pin's effective status is open.
//
// Recorded pre-existing boundaries, not fixed here:
// - With history off, the repeated id resolves only from the caller's
//   flattened global status map, so the older capture's accepted row wins the
//   flattening and the newer capture's duplicated pin stays out of the
//   canonical fences; only the unique open pin is guaranteed actionable.
// - With history on, the explicit per-capture review array is authoritative
//   even when empty: the untriaged duplicate stays open, never suppressed by
//   another capture's accepted fallback.
for (const mode of ["local", "cloud"]) test(`${mode}: repeated pin id across captures keeps per-capture review state`, async () => {
  const previousHome = process.env.PINAR_HOME;
  const origin = mode === "local" ? "http://127.0.0.1:17373" : "https://pinar.test";
  const identity = { id: `ins_${"R".repeat(24)}`, token: `pit_${"r".repeat(43)}` };
  const headers = mode === "cloud" ? { authorization: `Bearer ${identity.token}`, "x-pinar-installation-id": identity.id } : {};
  const env = { AUTH_PEPPER: "isolated-repeat-pin-contract" };
  const home = mkdtempSync(join(tmpdir(), "pinar-repeat-pin-contract-"));
  process.env.PINAR_HOME = home;
  resetLocalApiForTests();
  resetCloudMemoryStateForTests();
  const request = (path: string, body?: unknown, method = body ? "POST" : "GET") => {
    const req = new Request(`${origin}${path}`, { method, headers: { ...headers, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return mode === "local" ? handleApiRequest(req) : handleCloudApiRequest(req, env);
  };
  const fences = (markdown: string) => [...markdown.matchAll(/```pinar-visual-context\n([\s\S]*?)\n```/g)].map((match) => JSON.parse(match[1]) as any);
  const heading = "Complementary history (not actionable)";
  try {
    if (mode === "cloud") {
      const registered = await request("/api/installations", { installationId: identity.id, installationToken: identity.token, legalAcceptance: { accepted: true, locale: "en", termsVersion: CURRENT_LEGAL_VERSION, privacyVersion: CURRENT_LEGAL_VERSION, acceptableUseVersion: CURRENT_LEGAL_VERSION } });
      expect(registered.status).toBe(201);
    }
    const capture = parseVisualCapture(VISUAL_CONTEXT_FIXTURES.elementV0);
    const batch = { id: "collision_batch", label: "Collision batch", startedAt: new Date().toISOString() };
    const page = { title: "Collision page", url: `${origin}/page/collision` };
    const uploads = [
      { createdAt: "2026-01-07T11:00:00.000Z", id: "collision_recent", pins: [{ id: "dup_pin", comment: "Recent duplicate open" }, { id: "fresh_pin", comment: "Recent unique open" }] },
      { createdAt: "2026-01-07T10:00:00.000Z", id: "collision_old", pins: [{ id: "dup_pin", comment: "Old duplicate accepted" }] },
    ];
    for (const upload of uploads) {
      const uploaded = await request("/api/shots", { ...capture, id: upload.id, captureId: upload.id, createdAt: upload.createdAt, image: png, batch, page, pins: upload.pins.map((pin) => ({ ...capture.pins[0], id: pin.id, pinId: pin.id, comment: pin.comment })) });
      expect(uploaded.status).toBe(201);
    }
    // The human accept action concludes only the older capture's repeated pin.
    const accepted = await request("/api/sessions/collision_old/pins/dup_pin/review", { action: "accept" });
    expect(accepted.status).toBe(200);
    // Single-capture export of the older capture: its accepted pin never
    // enters the canonical block, with or without the complementary history.
    const oldOff = await request("/api/sessions/collision_old/markdown?includeViewerContent=0");
    expect(oldOff.status).toBe(200);
    const oldOffText = await oldOff.text();
    expect(oldOffText).toContain("\"pins\":[]");
    expect(oldOffText).not.toContain("Old duplicate accepted");
    const oldOn = await (await request("/api/sessions/collision_old/markdown?includeViewerContent=1")).text();
    expect(oldOn).toContain("\"pins\":[]");
    expect(oldOn.match(/Old duplicate accepted/g)).toHaveLength(1);
    expect(oldOn.split(heading)[0]).not.toContain("Old duplicate accepted");
    for (const flag of [0, 1]) {
      const response = await request(`/api/batches/collision_batch/markdown?includeViewerContent=${flag}`);
      expect(response.status).toBe(200);
      const markdown = await response.text();
      const batchFences = fences(markdown);
      const canonical = markdown.split(heading)[0];
      // The accepted pin never becomes canonical and the older capture never
      // re-enters the handoff as work, with or without the history preference.
      expect(batchFences.map((f) => f.captureId), `history=${flag}`).not.toContain("collision_old");
      expect(canonical, `history=${flag}`).not.toContain("Old duplicate accepted");
      // The unique open pin is always actionable.
      const recent = batchFences.find((f) => f.captureId === "collision_recent");
      expect(recent, `history=${flag} recent capture`).toBeTruthy();
      expect(recent.pins.map((pin: any) => pin.pinId)).toContain("fresh_pin");
      if (flag === 0) {
        // No-history flattened fallback: the repeated id resolves only from
        // the caller's flattened map, so the duplicated pin stays out of the
        // canonical fences as well. Pre-existing ambiguity, recorded here.
        expect(markdown).not.toContain("dup_pin");
        expect(markdown).not.toContain(heading);
      } else {
        expect(markdown).toContain(heading);
        expect(markdown.match(/Old duplicate accepted/g)).toHaveLength(1);
        expect(markdown).toContain("- #1 (dup_pin): Old duplicate accepted — accepted");
        expect(batchFences).toHaveLength(1);
        // An explicit own review array is authoritative even when empty: the
        // newer capture's untriaged pins stay open, never flattened away.
        expect(recent.pins.map((pin: any) => pin.pinId)).toEqual(["dup_pin", "fresh_pin"]);
      }
    }
  } finally {
    resetLocalApiForTests();
    resetCloudMemoryStateForTests();
    if (previousHome === undefined) delete process.env.PINAR_HOME;
    else process.env.PINAR_HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
  }
});
