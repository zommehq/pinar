// PIN-126 (simple version): detection of a final answer that claims a
// proposal it did not create in this turn. `claimsProposal` and its helpers
// are copied, unchanged in behavior, from the earlier retry attempt
// (3b19b74:apps/server/src/server/assistant/turn.ts). Its known imperfections
// are accepted: an omitted or spurious notice only adds or removes a small
// line under the answer, never changes the answer itself.

/** The code stored in the assistant row's `error_code` when the trigger fires. */
export const ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED = "ASSISTANT_PROPOSAL_CLAIM_UNVERIFIED";

/** The optional `notice` field the browser receives, and the stream metadata value. */
export const ASSISTANT_PROPOSAL_CLAIM_NOTICE = "proposal-claim-unverified";
export type AssistantProposalClaimNotice = typeof ASSISTANT_PROPOSAL_CLAIM_NOTICE;

const PROPOSAL_CLAIM_PATTERNS: readonly RegExp[] = [
  // Portuguese: "propus", "já propus", "preparei/criei a(s) proposta(s)",
  // "proposta(s) criada(s)/pronta(s)/enviada(s)". A short inserted modifier
  // ("Criei, então, a proposta") is still an assertion; the modifier may hold
  // a comma but never a sentence terminator.
  /\b(?:já\s+)?propus\b/i,
  /\bpreparei\b\s*,?\s*(?:[^.!?;\n]{0,40}?\s+)?(?:as?\s+)?propostas?\b/i,
  /\bcriei\b\s*,?\s*(?:[^.!?;\n]{0,40}?\s+)?(?:as?\s+)?propostas?\b/i,
  /\bpropostas?\s+(?:[^.!?;\n]{0,20}?\s+)?(?:criada|criadas|pronta|prontas|enviada|enviadas)\b/i,
  // English: "I (have/'ve) proposed", "I prepared/created the proposal(s)",
  // "proposal(s) (is|are|was|were) ready/created".
  /\bi(?:'ve|\s+have)?\s+proposed\b/i,
  /\bi\s+(?:prepared|created)\b\s*,?\s*(?:[^.!?;\n]{0,40}?\s+)?(?:(?:the|a|an)\s+)?proposals?\b/i,
  /\bproposals?\s+(?:[^.!?;\n]{0,20}?\s+)?(?:(?:is|are|was|were)\s+)?(?:ready|created)\b/i,
];

// A negation vetoes only the clause before a claim verb, inside the same
// sentence: "Não propus nada. Criei a proposta." is a claim, while "não
// propus" alone is not. Only a preceding negation token counts — one after
// the verb does not undo an assertion.
const CLAIM_NEGATIONS: readonly RegExp[] = [
  /\b(?:não|never|nem|not|no)\b/i,
  /\b(?:did\s*not|didn't|do\s*not|don't|have\s*not|haven't)\b/i,
];

// "Se já propus…", "If I proposed…" is a conditional, never an assertion.
const CONDITIONAL_START = /^(?:se|caso|if|in case)\b/i;

/**
 * Remove quoted excerpts and code before matching: a pin comment that quotes
 * the old claim, a fenced block or an inline snippet is not the assistant
 * asserting that it made a proposal. Single quotes are removed only when
 * they hold several words, so contractions ("I've", "don't") survive.
 */
function stripQuotedAndCode(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/^[ \t]*>.*$/gm, " ")
    .replace(/"[^"\n]*"/g, " ")
    .replace(/[“”][^“”\n]*[“”]/g, " ")
    .replace(/«[^»\n]*»/g, " ")
    .replace(/(^|[\s(\[])'([^'\n]*)'(?=$|[\s)\].,;:!?])/g, (whole, lead: string, inner: string) =>
      inner.trim().split(/\s+/).filter(Boolean).length > 1 ? `${lead} ` : whole);
}

/**
 * Split a final answer into sentences. Only `.`, `!`, `?`, `;` and newlines
 * are boundaries — never a comma — so "Criei, então, a proposta" stays whole
 * and "Eu já propus 1, 2 ou 3 alterações?" keeps its trailing question mark.
 * A `.` between digits (a decimal like `1.5`) is protected from the split.
 * Apostrophes normalize so every pattern matches ASCII and curly forms.
 */
function proposalClaimSentences(text: string): string[] {
  const cleaned = stripQuotedAndCode(text).replace(/[’‘]/g, "'");
  const protectedText = cleaned.replace(/(\d)\.(\d)/g, "$1\uE000$2");
  const parts = protectedText.split(/([.!?;\n]+)/);
  const sentences: string[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const separator = parts[index + 1] ?? "";
    const sentence = parts[index].replace(/\uE000/g, ".").trim();
    if (sentence.length === 0) continue;
    if (separator.includes("?")) continue;
    if (CONDITIONAL_START.test(sentence)) continue;
    sentences.push(sentence);
  }
  return sentences;
}

/** True when a final text claims proposals were made (pt or en). */
export function claimsProposal(text: string): boolean {
  return proposalClaimSentences(text).some((sentence) =>
    PROPOSAL_CLAIM_PATTERNS.some((pattern) => {
      const match = pattern.exec(sentence);
      if (match === null) return false;
      // Only a negation in the clause before this verb vetoes it.
      const scope = sentence.slice(0, match.index).split(/,|\b(?:mas|e|ou|but|and|or)\b/i).at(-1) ?? "";
      return !CLAIM_NEGATIONS.some((negation) => negation.test(scope));
    }),
  );
}
