import { createFileRoute } from "@tanstack/react-router";
import { handleApiRequest } from "@/server/api";

export const Route = createFileRoute("/api/$")({
  server: {
    handlers: {
      // The context carries the Worker's waitUntil (worker-entry.ts).
      ANY: ({ context, request }) => handleApiRequest(request, context),
    },
  },
});
