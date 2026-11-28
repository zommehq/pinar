// @ts-expect-error -- bun:test resolves only under the Bun runtime
import { expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
mock.module("~icons/lucide/loader-circle", () => ({ default: (props: object) => <svg {...props} /> }));
const { Loader } = await import("./loader.js");
it("renders the loader size and leaves its accessible name to the consumer", () => {
  const html = renderToStaticMarkup(<Loader aria-label="Working" role="status" size={24} />);
  expect(html).toContain('data-slot="loader"');
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-label="Working"');
  expect(html).toContain('height="24"');
  expect(html).toContain('width="24"');
  expect(html).toContain("motion-reduce:animate-none");
});
