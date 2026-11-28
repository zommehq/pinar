// @ts-expect-error -- bun:test resolves only under the Bun runtime
import { describe, expect, it, mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
mock.module("~icons/lucide/arrow-down", () => ({ default: () => <svg data-icon="arrow-down" /> }));
const { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } = await import("./conversation.js");

describe("Conversation", () => {
  it("renders one content scroller and retains consumer accessibility hooks", () => {
    const html = renderToStaticMarkup(
      <Conversation aria-label="Messages" data-testid="assistant-messages" role="region">
        <ConversationContent><p>Answer</p></ConversationContent>
        <ConversationScrollButton aria-label="Latest" data-testid="assistant-scroll-to-end" />
      </Conversation>,
    );
    expect(html).toContain('data-slot="conversation"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Messages"');
    expect(html).toContain('data-testid="assistant-messages"');
    expect(html.match(/data-slot="conversation-content"/g)?.length).toBe(1);
    expect(html).toContain('data-testid="assistant-scroll-to-end"');
    expect(html).toContain('aria-label="Latest"');
    expect(html).toContain("Answer");
  });
  it("renders the supplied empty-state text or custom children", () => {
    const html = renderToStaticMarkup(<ConversationEmptyState description="Read only" title="Ask Pinar" />);
    expect(html).toContain("Ask Pinar");
    expect(html).toContain("Read only");
    const custom = renderToStaticMarkup(<ConversationEmptyState title="Hidden"><p>Custom</p></ConversationEmptyState>);
    expect(custom).toContain("Custom");
    expect(custom).not.toContain("Hidden");
  });
});
