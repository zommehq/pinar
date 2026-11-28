import { env } from "cloudflare:workers";
import {
  authorizeCloudAppRequest,
  handleCloudApiRequest,
  handleCloudPublicRequest,
} from "./cloud-api";
import { runtimeEnv } from "./cloud-env";
import type { PinarRequestContext } from "./request-context";

export function authorizeAppRequest(request: Request) {
  return authorizeCloudAppRequest(request, runtimeEnv(env));
}

export function handleApiRequest(request: Request, context: PinarRequestContext = {}) {
  return handleCloudApiRequest(request, runtimeEnv(env), context);
}

export function handlePublicRequest(request: Request) {
  return handleCloudPublicRequest(request, runtimeEnv(env));
}
