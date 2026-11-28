import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/legal/")({
  beforeLoad: () => {
    throw redirect({ params: { document: "terms" }, replace: true, to: "/legal/$document" });
  },
});
