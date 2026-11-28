import { parsePinCommentBody, pinIdsFromPins, type PinComment } from "@pinar/shared";
import { McpToolError } from "../../mcp-protocol";
import { mcpInvalidArgument, mcpPinResourceIdArg, mcpResourceIdArg } from "./args";
import { mcpNotFound, mcpPinSession, mcpRequireRead, mcpRequireSessionMutation } from "./access";
import { mcpContentTools } from "./content-errors";
import type { CloudMcpCommentActor, CloudMcpTool, CloudMcpToolContext } from "./types";

export const COMMENTS_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_pin_comments",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const pinId = mcpPinResourceIdArg(args, "pinId");
      await mcpRequireRead(context, "session", sessionId);
      // User actors can read accepted collaborations; keys remain owner-only.
      const session = await mcpPinSession(context, sessionId);
      if (!session) mcpNotFound("session");
      if (!pinIdsFromPins(session.pins).has(pinId)) mcpNotFound("pin");
      const comments = (await context.services.listPinComments(sessionId)).filter((item) => item.pinId === pinId);
      return { comments, ok: true };
    },
  },
];

export const COMMENTS_WRITE_TOOLS: CloudMcpTool[] = mcpContentTools([
  {
    name: "pinar.add_pin_comment",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const pinId = mcpPinResourceIdArg(args, "pinId");
      await mcpRequireSessionMutation(context, sessionId);
      const session = await context.services.findOwnedSession(sessionId);
      if (!session) mcpNotFound("session");
      if (!pinIdsFromPins(session.pins).has(pinId)) mcpNotFound("pin");
      let body: string;
      try {
        body = parsePinCommentBody(args.body);
      } catch {
        mcpInvalidArgument("body is invalid");
      }
      // The author is derived from the actor; the caller cannot spoof it.
      const comment = await context.services.insertPinComment(session, pinId, mcpCommentAuthor(context), body);
      return { comment, ok: true };
    },
  },
  {
    name: "pinar.edit_pin_comment",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const pinId = mcpPinResourceIdArg(args, "pinId");
      const commentId = mcpResourceIdArg(args, "commentId");
      await mcpRequireSessionMutation(context, sessionId);
      const session = await context.services.findOwnedSession(sessionId);
      if (!session) mcpNotFound("session");
      const existing = await context.services.findPinComment(sessionId, commentId);
      if (!existing || existing.pinId !== pinId || !mcpOwnsComment(context, existing)) {
        mcpNotFound("comment");
      }
      let body: string;
      try {
        body = parsePinCommentBody(args.body);
      } catch {
        mcpInvalidArgument("body is invalid");
      }
      const comment = await context.services.updatePinCommentBody(sessionId, pinId, commentId, body);
      if (!comment) mcpNotFound("comment");
      return { comment, ok: true };
    },
  },
  {
    name: "pinar.delete_pin_comment",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const pinId = mcpPinResourceIdArg(args, "pinId");
      const commentId = mcpResourceIdArg(args, "commentId");
      await mcpRequireSessionMutation(context, sessionId);
      const session = await context.services.findOwnedSession(sessionId);
      if (!session) mcpNotFound("session");
      const existing = await context.services.findPinComment(sessionId, commentId);
      if (!existing || existing.pinId !== pinId || !mcpOwnsComment(context, existing)) {
        mcpNotFound("comment");
      }
      if (!(await context.services.deletePinComment(sessionId, pinId, commentId))) {
        mcpNotFound("comment");
      }
      return { commentId, ok: true };
    },
  },
]);

// The author of a pin comment: the agent key, or the person exactly as the
// web route createPinComment records them (account id, email label,
// "human"). The caller cannot spoof either.
function mcpCommentAuthor(context: CloudMcpToolContext): CloudMcpCommentActor {
  if (context.actor.kind === "user") {
    const actorLabel = context.principal.email?.trim() || "";
    if (!actorLabel) throw new McpToolError("Unauthorized", { code: "FORBIDDEN", key: "errors.common.forbidden" });
    return { actorId: context.principal.id, actorLabel, actorType: "human" };
  }
  const key = context.actor.key;
  return { actorId: key.id, actorLabel: key.name, actorType: "agent" };
}

// Only the actor's own comments can be edited or deleted: the key's agent
// comments, or the person's human comments (the web editPinComment rule).
function mcpOwnsComment(context: CloudMcpToolContext, comment: PinComment): boolean {
  if (context.actor.kind === "user") return comment.actorType === "human" && comment.actorId === context.principal.id;
  return comment.actorType === "agent" && comment.actorId === context.actor.key.id;
}
