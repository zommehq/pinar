import type { CloudEnv } from "../cloud-api";
import { createRestEmail } from "./email-rest";
import { createOpenAiCompatibleAi } from "./openai-compatible-ai";
import { createS3Bucket } from "./s3-bucket";

// The storage, the e-mail and the AI over HTTP, from deployment variables, for
// an EdgeR that does not have the bindings of Cloudflare. No database here: the
// Workers bundle imports this file and must not carry its client.

const CLOUDFLARE_ACCOUNT_ID = /^[0-9a-f]{32}$/;

export type ReadValue = (name: string) => string | undefined;

/** Blank counts as absent. */
export function valueReader(read: ReadValue): ReadValue {
  return (name) => {
    const raw = read(name);
    return raw === undefined || raw.trim() === "" ? undefined : raw;
  };
}

export function bucketOf(value: ReadValue): CloudEnv["PINAR_BUCKET"] {
  const s3 = requiredGroup(
    "S3",
    {
      S3_ACCESS_KEY_ID: value("S3_ACCESS_KEY_ID"),
      S3_BUCKET: value("S3_BUCKET"),
      S3_ENDPOINT: value("S3_ENDPOINT"),
      S3_SECRET_ACCESS_KEY: value("S3_SECRET_ACCESS_KEY"),
    },
    ["S3_ACCESS_KEY_ID", "S3_BUCKET", "S3_ENDPOINT", "S3_SECRET_ACCESS_KEY"],
  );
  if (Object.keys(s3).length === 0) return undefined;
  return createS3Bucket({
    accessKeyId: s3.S3_ACCESS_KEY_ID,
    bucket: s3.S3_BUCKET,
    endpoint: s3.S3_ENDPOINT,
    region: value("S3_REGION"),
    secretAccessKey: s3.S3_SECRET_ACCESS_KEY,
  });
}

export function emailOf(value: ReadValue): CloudEnv["EMAIL"] {
  const accountId = value("CLOUDFLARE_ACCOUNT_ID");
  if (accountId !== undefined && !CLOUDFLARE_ACCOUNT_ID.test(accountId)) {
    // It enters the URL of an authenticated request, so it must be exactly
    // a 32-char lowercase hex account id.
    throw new Error("invalid CLOUDFLARE_ACCOUNT_ID");
  }
  const email = requiredGroup(
    "email",
    {
      CLOUDFLARE_ACCOUNT_ID: accountId,
      CLOUDFLARE_EMAIL_API_TOKEN: value("CLOUDFLARE_EMAIL_API_TOKEN"),
    },
    ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_EMAIL_API_TOKEN"],
  );
  if (Object.keys(email).length === 0) return undefined;
  return createRestEmail({
    accountId: email.CLOUDFLARE_ACCOUNT_ID,
    apiToken: email.CLOUDFLARE_EMAIL_API_TOKEN,
  });
}

export function aiOf(value: ReadValue): CloudEnv["AI"] {
  // The assistant reads the raw strings (its own endpoint); they stand
  // alone, so an explicit appliance chain needs no AI_MODEL (A46).
  const aiBaseUrl = value("AI_BASE_URL");
  const aiApiKey = value("AI_API_KEY");
  const aiModel = value("AI_MODEL");
  const transcriptionModel = value("AI_TRANSCRIPTION_MODEL");
  if (aiModel !== undefined || transcriptionModel !== undefined) {
    // The metered AI binding (transcription and reproduction) uses AI_MODEL
    // and AI_TRANSCRIPTION_MODEL for real, so it needs its full group.
    const ai = requiredGroup(
      "AI",
      {
        AI_API_KEY: aiApiKey,
        AI_BASE_URL: aiBaseUrl,
        AI_MODEL: aiModel,
        AI_TRANSCRIPTION_MODEL: transcriptionModel,
      },
      ["AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "AI_TRANSCRIPTION_MODEL"],
    );
    // The runner implements only the run() calls cloud-api and voice-pin make.
    return createOpenAiCompatibleAi({
      apiKey: ai.AI_API_KEY,
      baseUrl: ai.AI_BASE_URL,
      chatModel: ai.AI_MODEL,
      transcriptionModel: ai.AI_TRANSCRIPTION_MODEL,
    }) as unknown as Ai;
  }
  if ((aiBaseUrl !== undefined) !== (aiApiKey !== undefined)) {
    // Without the models the URL and the key are a pair: with one of them
    // present (blank counts as absent), the other must be too, so a broken
    // pair fails loudly instead of booting with hasAssistant: false (A46).
    throw new Error(`incomplete AI configuration: missing ${aiBaseUrl === undefined ? "AI_BASE_URL" : "AI_API_KEY"}`);
  }
  return undefined;
}

/**
 * Returns the values when every required name is present, nothing when the
 * whole group is absent, and throws `incomplete <group> configuration:
 * missing <names>` (alphabetical, names only) when only part of the group is
 * present.
 */
function requiredGroup(
  group: "S3" | "email" | "AI",
  values: Record<string, string | undefined>,
  names: readonly string[],
): Record<string, string> {
  const present: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of names) {
    const value = values[name];
    if (value !== undefined) present[name] = value;
    else missing.push(name);
  }
  if (missing.length === names.length) return {};
  if (missing.length > 0) {
    throw new Error(`incomplete ${group} configuration: missing ${missing.join(", ")}`);
  }
  return present;
}
