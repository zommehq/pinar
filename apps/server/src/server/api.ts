import { env } from "cloudflare:workers";
import {
  authorizeCloudAppRequest,
  handleCloudApiRequest,
  handleCloudPublicRequest,
} from "./cloud-api";
import type { PinarRequestContext } from "./request-context";
import { workersEnv } from "./workers-env";

export function authorizeAppRequest(request: Request) {
  return authorizeCloudAppRequest(request, workersEnv(env));
}

export function handleApiRequest(request: Request, context: PinarRequestContext = {}) {
  return handleCloudApiRequest(request, workersEnv(env), context);
}

export function handlePublicRequest(request: Request) {
  return handleCloudPublicRequest(request, workersEnv(env));
}
