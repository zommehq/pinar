import { createFileRoute } from "@tanstack/react-router";
import { localCloudRedirectOrNext, throwIfLocalCloudLocation } from "@/lib/local-cloud-redirect";
import { signInError, SignInPage, type SignInError } from "@/pages/SignIn";

// Mirrors the server check: a same-origin path only, never control characters.
function internalReturnTo(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")
    || /[\u0000-\u001f\u007f]/.test(value)) {
    return "/app";
  }
  const base = "https://pinar.invalid";
  try {
    const url = new URL(value, base);
    // Check the normalized path again: "/.//evil.test" normalizes to "//evil.test".
    const path = url.pathname + url.search + url.hash;
    return url.origin === base && path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") ? path : "/app";
  } catch {
    return "/app";
  }
}

interface SignInSearch {
  error?: SignInError;
  returnTo: string;
  step?: "request" | "verify";
}

function signInStep(value: unknown): "request" | "verify" | undefined {
  return value === "request" || value === "verify" ? value : undefined;
}

function SignInRoute() {
  const search = Route.useSearch();
  return <SignInPage error={search.error} returnTo={search.returnTo} step={search.step} />;
}

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): SignInSearch => ({
    error: signInError(search.error),
    returnTo: internalReturnTo(search.returnTo),
    step: signInStep(search.step),
  }),
  beforeLoad: ({ location }) => {
    throwIfLocalCloudLocation(location.href, location.pathname);
  },
  component: SignInRoute,
  server: {
    handlers: {
      GET: ({ next, request }) => localCloudRedirectOrNext(request, next),
    },
  },
});
