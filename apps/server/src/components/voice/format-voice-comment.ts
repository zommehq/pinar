import { isRecord } from "@/lib/api-data";

export function formatVoiceComment(result: unknown, acceptanceLabel: string): string {
  if (!isRecord(result)) return "";
  const comment = typeof result.comment === "string" ? result.comment.trim() : "";
  const criteria = Array.isArray(result.acceptanceCriteria)
    ? result.acceptanceCriteria.filter((item): item is string => typeof item === "string" && !!item.trim()).slice(0, 8)
    : [];
  return criteria.length
    ? `${comment}\n\n${acceptanceLabel}:\n${criteria.map((item) => `- ${item.trim()}`).join("\n")}`
    : comment;
}
