import type { CloudEnv } from "./cloud-api";
import { runtimeEnv } from "./cloud-env";
import { aiOf, bucketOf, emailOf, valueReader } from "./edger/services";

/**
 * The environment of the Workers entry. On Cloudflare the AI, the e-mail and the
 * bucket are bindings, and nothing else is read. EdgeR runs the same bundle on
 * workerd without them, and there they are reached over HTTP, with the same
 * variables of the EdgeR build on Deno.
 */
export function workersEnv(source: CloudEnv): CloudEnv {
  const value = valueReader((name) => {
    const raw: unknown = Reflect.get(source, name);
    return typeof raw === "string" ? raw : undefined;
  });
  return {
    ...runtimeEnv(source),
    AI: source.AI ?? aiOf(value),
    EMAIL: source.EMAIL ?? emailOf(value),
    PINAR_BUCKET: source.PINAR_BUCKET ?? bucketOf(value),
  };
}
