// @ts-expect-error -- bun:test resolves only under the Bun runtime
import { expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Shimmer } from "./shimmer.js";
it("retains readable text, custom duration and reduced-motion styling without motion", () => {
  const html = renderToStaticMarkup(<Shimmer duration={3}>Thinking</Shimmer>);
  expect(html).toContain('data-slot="shimmer"');
  expect(html).toContain("Thinking");
  expect(html).toContain("animation-duration:3s");
  expect(html).toContain("motion-reduce:text-muted-foreground");
});
