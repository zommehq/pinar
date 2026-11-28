// @ts-expect-error -- bun:test resolves only under the Bun runtime
import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Suggestion, Suggestions } from "./suggestion.js";

describe("Suggestions", () => {
  it("keeps the named group and the real disabled attribute", () => {
    const html = renderToStaticMarkup(<Suggestions aria-label="Which project?" role="group"><Suggestion disabled suggestion="Design" /></Suggestions>);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Which project?"');
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain("Design");
  });
  it("uses suggestion text by default and permits custom children", () => {
    expect(renderToStaticMarkup(<Suggestion suggestion="Inbox" />)).toContain(">Inbox</button>");
    const html = renderToStaticMarkup(<Suggestion suggestion="Inbox"><strong>Custom</strong></Suggestion>);
    expect(html).toContain("<strong>Custom</strong>");
    expect(html).not.toContain("Inbox");
    expect(html).not.toContain('disabled=""');
  });
});
