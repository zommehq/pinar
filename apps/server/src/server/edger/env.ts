import { createClient } from "@libsql/client";
import type { CloudEnv } from "../cloud-api";
import type { FilingThresholdEnv } from "../filing/constants";
import { createLibsqlD1 } from "./libsql-d1";
import { aiOf, bucketOf, emailOf, valueReader } from "./services";

// The CloudEnv string fields read from a variable of the same name.
const STRING_FIELDS = [
  "ADMIN_API_KEY",
  // The assistant chain (F4): optional, outside the all-or-nothing AI group.
  "AI_GATEWAY_API_KEY",
  "AI_GATEWAY_ZERO_DATA_RETENTION",
  // The voice chains (D5): optional, outside the all-or-nothing AI group.
  "AI_TEXT_CHAIN",
  "AI_TRANSCRIPTION_CHAIN",
  "ASSISTANT_CHAIN",
  "ASSISTANT_ENABLED",
  "AUTH_PEPPER",
  "CLOUD_TRIAL_ENABLED",
  "COMPLIMENTARY_PRO_USER_IDS",
  "EXTENSION_ORIGIN",
  // Optional: the ops address of the assistant margin alerts.
  "OPS_ALERT_EMAIL",
  "PINAR_ASSISTANT_CODE_MODE",
  "PINAR_MCP_CODE_MODE",
  "PRICING_AI_CREDITS_500_BRL_CENTS",
  "PRICING_AI_CREDITS_500_USD_CENTS",
  "PRICING_STORAGE_1GB_12M_BRL_CENTS",
  "PRICING_STORAGE_1GB_12M_USD_CENTS",
  "PRICING_STORAGE_5GB_12M_BRL_CENTS",
  "PRICING_STORAGE_5GB_12M_USD_CENTS",
  "PRICING_YEARLY_BRL_CENTS",
  "PRICING_YEARLY_USD_CENTS",
  "STRIPE_PRICE_AI_CREDITS_500",
  "STRIPE_PRICE_BR_AI_CREDITS_500",
  "STRIPE_PRICE_BR_STORAGE_1GB_12M",
  "STRIPE_PRICE_BR_STORAGE_5GB_12M",
  "STRIPE_PRICE_BR_YEARLY",
  "STRIPE_PRICE_STORAGE_1GB_12M",
  "STRIPE_PRICE_STORAGE_5GB_12M",
  "STRIPE_PRICE_YEARLY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
] as const;

// Read only declared deployment fields; errors contain names, never values.
export function edgerCloudEnv(read: (name: string) => string | undefined): CloudEnv {
  const value = valueReader(read);

  const env: CloudEnv & FilingThresholdEnv = {};
  for (const field of STRING_FIELDS) {
    env[field] = value(field);
  }

  const deploymentEnv = value("DEPLOYMENT_ENV");
  if (deploymentEnv !== undefined) {
    if (deploymentEnv !== "local" && deploymentEnv !== "staging" && deploymentEnv !== "production") {
      throw new Error("invalid DEPLOYMENT_ENV");
    }
    env.DEPLOYMENT_ENV = deploymentEnv;
  }

  const databaseUrl = value("DATABASE_URL");
  if (databaseUrl) {
    let client: ReturnType<typeof createClient>;
    try {
      client = createClient({
        url: databaseUrl,
        authToken: value("DATABASE_AUTH_TOKEN"),
        intMode: "number",
      });
    } catch {
      // The client's parse errors quote the whole URL, credentials included.
      throw new Error("invalid DATABASE_URL");
    }
    env.DB = createLibsqlD1(client);
  }

  env.PINAR_BUCKET = bucketOf(value);
  env.EMAIL = emailOf(value);
  env.AI = aiOf(value);

  const aiBaseUrl = value("AI_BASE_URL");
  const aiApiKey = value("AI_API_KEY");
  const aiModel = value("AI_MODEL");
  if (aiBaseUrl !== undefined) env.AI_BASE_URL = aiBaseUrl;
  if (aiApiKey !== undefined) env.AI_API_KEY = aiApiKey;
  if (aiModel !== undefined) env.AI_MODEL = aiModel;
  // Optional and outside the group: its absence never turns the AI off
  // (the pin search is then textual).
  const embeddingModel = value("AI_EMBEDDING_MODEL");
  if (embeddingModel !== undefined) env.AI_EMBEDDING_MODEL = embeddingModel;

  // The filing similarity thresholds (F3.5 §1): raw text, validated where
  // they are read (filing/constants.ts). Optional and outside every group,
  // like AI_EMBEDDING_MODEL: one alone stands, and absence never fails.
  const filingSimilarityMin = value("FILING_SIMILARITY_MIN");
  if (filingSimilarityMin !== undefined) env.FILING_SIMILARITY_MIN = filingSimilarityMin;
  const filingSimilarityMargin = value("FILING_SIMILARITY_MARGIN");
  if (filingSimilarityMargin !== undefined) env.FILING_SIMILARITY_MARGIN = filingSimilarityMargin;

  return env;
}
