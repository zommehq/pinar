import { parsePinCommentBody, pinIdsFromPins, type Pin, type PinReviewStatus, type Session } from "@pinar/shared";
import { MCP_MAX_ARGUMENT_LENGTH, MCP_MAX_LIST_SIZE } from "../../mcp-tools-cloud";
import {
  mcpInvalidArgument, mcpIsRecord, mcpLimitArg, mcpOffsetArg, mcpOptionalTextArg,
  mcpPinResourceIdArg, mcpResourceIdArg,
} from "./args";
import { mcpNotFound, mcpPinSession, mcpRequireRead, mcpRequireSessionMutation } from "./access";
import { mcpContentTools } from "./content-errors";
import type { CloudMcpPinInput, CloudMcpReviewActor, CloudMcpTool, CloudMcpToolContext } from "./types";

export const PINS_READ_TOOLS: CloudMcpTool[] = [
  {
    name: "pinar.list_pins",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      await mcpRequireRead(context, "session", sessionId);
      if (Object.keys(args).some((key) => key !== "sessionId" && key !== "limit" && key !== "offset")) {
        mcpInvalidArgument("Unexpected argument");
      }
      const session = await mcpPinSession(context, sessionId);
      if (!session) mcpNotFound("session");
      const limit = mcpLimitArg(args, "limit", MCP_MAX_LIST_SIZE);
      const offset = mcpOffsetArg(args);
      const reviews = await context.services.listPinReviews(sessionId);
      const statusByPinId = new Map<string, PinReviewStatus>(reviews.map((review) => [review.pinId, review.status]));
      const pins = session.pins.slice(offset, offset + limit).map((pin) => {
        const pinId = pin.pinId || pin.id || "";
        return mcpPinView(pin, statusByPinId.get(pinId) || "open");
      });
      return { limit, offset, pins };
    },
  },
  {
    name: "pinar.get_pin",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const pinId = mcpPinResourceIdArg(args, "pinId");
      await mcpRequireRead(context, "session", sessionId);
      if (Object.keys(args).some((key) => key !== "sessionId" && key !== "pinId")) {
        mcpInvalidArgument("Unexpected argument");
      }
      const session = await mcpPinSession(context, sessionId);
      const pin = session?.pins.find((item) => (item.pinId || item.id) === pinId);
      if (!session) mcpNotFound("session");
      if (!pin) mcpNotFound("pin");
      const reviews = await context.services.listPinReviews(sessionId);
      return { ok: true, pin: mcpPinView(pin, reviews.find((review) => review.pinId === pinId)?.status || "open") };
    },
  },
];

function mcpPinView(pin: Pin, reviewStatus: PinReviewStatus) {
  return {
    comment: pin.comment || "",
    id: pin.pinId || pin.id || "",
    location: pin.location || null,
    locator: {
      cssSelector: pin.selector || null,
      domPath: pin.domPath || null,
      innerText: pin.innerText || null,
    },
    number: pin.number,
    reviewStatus,
  };
}

export const PINS_WRITE_TOOLS: CloudMcpTool[] = mcpContentTools([
  {
    name: "pinar.create_pin",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      await mcpRequireSessionMutation(context, sessionId);
      if (Object.keys(args).some((key) => key !== "sessionId" && key !== "comment" && key !== "locator")) {
        mcpInvalidArgument("Unexpected argument");
      }
      let locator: Omit<CloudMcpPinInput, "comment"> = {
        cssSelector: null,
        domPath: null,
        innerText: null,
      };
      if (args.locator !== undefined) {
        if (!mcpIsRecord(args.locator)) mcpInvalidArgument("locator is invalid");
        const rawLocator = args.locator;
        if (Object.keys(rawLocator).some((key) => key !== "cssSelector" && key !== "domPath" && key !== "innerText")) {
          mcpInvalidArgument("locator is invalid");
        }
        locator = {
          cssSelector: mcpOptionalTextArg(rawLocator, "cssSelector", MCP_MAX_ARGUMENT_LENGTH),
          domPath: mcpOptionalTextArg(rawLocator, "domPath", MCP_MAX_ARGUMENT_LENGTH),
          innerText: mcpOptionalTextArg(rawLocator, "innerText", MCP_MAX_ARGUMENT_LENGTH),
        };
      }
      let comment: string;
      try {
        comment = parsePinCommentBody(args.comment);
      } catch {
        mcpInvalidArgument("comment is invalid");
      }
      const pin = await context.services.createMcpPin(sessionId, { comment, ...locator });
      return { ok: true, pin: mcpPinView(pin, "open"), sessionId };
    },
  },
  {
    name: "pinar.delete_pin",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const pinId = mcpPinResourceIdArg(args, "pinId");
      await mcpRequireSessionMutation(context, sessionId);
      if (Object.keys(args).some((key) => key !== "sessionId" && key !== "pinId")) {
        mcpInvalidArgument("Unexpected argument");
      }
      if (!(await context.services.deleteMcpPin(sessionId, pinId))) {
        mcpNotFound("pin");
      }
      return { ok: true, pinId, sessionId };
    },
  },
  {
    name: "pinar.edit_pin_note",
    async run(context, args) {
      const sessionId = mcpResourceIdArg(args, "sessionId");
      const pinId = mcpPinResourceIdArg(args, "pinId");
      await mcpRequireSessionMutation(context, sessionId);
      const session = await context.services.findOwnedSession(sessionId);
      if (!session) mcpNotFound("session");
      const pin = session.pins.find((item) => (item.pinId || item.id) === pinId);
      if (!pin) mcpNotFound("pin");
      let comment: string;
      try {
        comment = parsePinCommentBody(args.comment);
      } catch {
        mcpInvalidArgument("comment is invalid");
      }
      const patched: Session = {
        ...session,
        pins: session.pins.map((item) => ((item.pinId || item.id) === pinId ? { ...item, comment } : item)),
      };
      if (!(await context.services.persistSession(patched, session.batchId ?? null, { keepPlacement: true }))) {
        mcpNotFound("session");
      }
      const updatedPin = patched.pins.find((item) => (item.pinId || item.id) === pinId);
      if (!updatedPin) mcpNotFound("pin");
      return { ok: true, pin: updatedPin };
    },
  },
  { name: "pinar.conclude_pin", run: (context, args) => mcpPinReviewTransition(context, args, "accept") },
  { name: "pinar.reopen_pin", run: (context, args) => mcpPinReviewTransition(context, args, "reopen") },
]);

// The review actor: the agent key as an agent result, or the person as a
// human action, the way the web reviewPin route records it.
function mcpReviewActor(context: CloudMcpToolContext): CloudMcpReviewActor {
  if (context.actor.kind === "user") return { actorId: context.principal.id, actorType: "human", origin: "human" };
  return { actorId: context.actor.key.id, actorType: "agent", origin: "agent_result" };
}

// Pin review transitions driven by an agent key or by the person (a
// confirmed proposal). An agent key is recorded as the actor (never a
// human), so the human-only REST review path and the "human action"
// semantics are preserved; the person is recorded as a human action, like
// the web reviewPin route. The state machine itself is shared.
async function mcpPinReviewTransition(
  context: CloudMcpToolContext,
  args: Record<string, unknown>,
  action: "accept" | "reopen",
) {
  const sessionId = mcpResourceIdArg(args, "sessionId");
  const pinId = mcpPinResourceIdArg(args, "pinId");
  await mcpRequireSessionMutation(context, sessionId);
  const session = await context.services.findOwnedSession(sessionId);
  if (!session) mcpNotFound("session");
  if (!pinIdsFromPins(session.pins).has(pinId)) mcpNotFound("pin");
  const result = await context.services.applyCloudPinReview(session, pinId, action, mcpReviewActor(context));
  return { changed: result.changed, ok: true, review: result.review };
}
