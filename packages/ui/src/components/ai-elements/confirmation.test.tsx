// @ts-expect-error -- bun:test resolves only under the Bun runtime
import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Confirmation, ConfirmationAccepted, ConfirmationAction, ConfirmationActions, ConfirmationRejected, ConfirmationRequest, ConfirmationTitle, type ConfirmationState } from "./confirmation.js";

describe("Confirmation", () => {
  const states: ConfirmationState[] = ["requested", "accepted", "rejected"];
  for (const state of states) {
    it(`only renders the ${state} branch`, () => {
      const html = renderToStaticMarkup(
        <Confirmation state={state}>
          <ConfirmationTitle>Move session</ConfirmationTitle>
          <ConfirmationRequest><p>request-only</p></ConfirmationRequest>
          <ConfirmationAccepted><p>accepted-only</p></ConfirmationAccepted>
          <ConfirmationRejected><p>rejected-only</p></ConfirmationRejected>
          <ConfirmationActions><ConfirmationAction disabled>Confirm</ConfirmationAction></ConfirmationActions>
        </Confirmation>,
      );
      expect(html).toContain("Move session");
      expect(html).toContain(`data-state="${state}"`);
      expect(html).toContain('data-slot="confirmation-actions"');
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm<\/button>/);
      for (const candidate of states) {
        const marker = candidate === "requested" ? "request-only" : `${candidate}-only`;
        if (candidate === state) expect(html).toContain(marker);
        else expect(html).not.toContain(marker);
      }
    });
  }
  it("rejects branches outside their owning confirmation", () => {
    expect(() => renderToStaticMarkup(<ConfirmationRequest>Orphan</ConfirmationRequest>)).toThrow("within Confirmation");
  });
});
