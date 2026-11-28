import assert from "node:assert/strict";
import { describe, test } from "bun:test";
import { claimsProposal } from "./claims";

// The true/false table is copied unchanged from the earlier attempt
// (3b19b74:apps/server/src/server/assistant/turn.test.ts). The detector's
// behavior is unchanged, so the whole table still passes.
describe("claimsProposal", () => {
  const TRUE = [
    "Já propus 4 propostas.",
    "Propus as collections.",
    "Preparei a proposta.",
    "Preparei as propostas.",
    "Criei a proposta.",
    "Criei as propostas.",
    "Proposta criada.",
    "Propostas prontas.",
    "Proposta enviada.",
    "I proposed 4 proposals.",
    "I've proposed them.",
    "I have proposed the changes.",
    "I prepared the proposal.",
    "I created the proposals.",
    "The proposal is ready.",
    "Proposals are created.",
    "A proposal was created.",
    // F1: a question or a negation vetoes only its own clause.
    "Já propus 4 propostas. Quer que eu detalhe?",
    "Já propus 4 propostas; quer detalhes?",
    "I've proposed it. Want details?",
    "I’ve proposed it. Want details?",
    "Preparei a proposta. Alguma dúvida?",
    "Não propus a lista, mas criei a proposta.",
    "I did not propose the move. I created the proposal.",
    // F2: inserted comma modifiers stay in one sentence; a list item counts.
    "Criei, então, a proposta. Ela aparece no cartão.",
    "Criei, movi e propus as mudanças.",
    "- Já propus a coleção",
    "I created, then, the proposal. It is on the card.",
    "I proposed 1, 2 or 3 changes. They are on the card.",
  ];
  const FALSE = [
    "Vou propor as collections.",
    "Posso propor isso.",
    "Vou criar as propostas.",
    "I can propose that.",
    "I will propose it.",
    "Propus?",
    "Did I propose anything?",
    "Should I create the proposal?",
    "Não propus nada.",
    "Não criei proposta.",
    "I did not propose anything.",
    "No proposal was created.",
    "Nothing was proposed.",
    // F1: the veto stays local to the clause it belongs to.
    "Não propus nada. Quer que eu detalhe?",
    "Quer que eu detalhe?",
    "I did not propose anything. Want details?",
    "Posso propor isso. Quer detalhes?",
    "Vou criar a proposta e propor a mudança amanhã.",
    // F2: a comma enumeration is not a sentence split; a question mark at the
    // end, a conditional, a quoted excerpt and code are never assertions.
    "Eu já propus 1, 2 ou 3 alterações?",
    "Se já propus a mudança, confirme no cartão.",
    '"Já propus isso"',
    "```\nJá propus a proposta.\n```",
    "`Já propus a proposta`",
    "> Já propus a coleção",
    "I proposed, didn't I?",
    "If I proposed the change, confirm on the card.",
  ];
  for (const text of TRUE) test(`true: ${text}`, () => assert.equal(claimsProposal(text), true, text));
  for (const text of FALSE) test(`false: ${text}`, () => assert.equal(claimsProposal(text), false, text));
});

// Documented current behavior — known imperfections of the detector that we
// accept in the simple version. A miss or a false hit only adds or omits a
// small notice under the answer; it never changes the answer or creates a
// proposal. These are NOT goals to fix; they pin the current behavior so a
// future change to the detector is deliberate.
describe("claimsProposal: documented imperfections (current behavior, not goals)", () => {
  test("miss: a claim after 'mas' in a sentence whose earlier clause was negated", () => {
    // Only the first match of each pattern is examined, and the negation in
    // the first clause vetoes it, so "já propus" after "mas" is missed.
    assert.equal(claimsProposal("Não propus ontem, mas hoje já propus a mudança."), false);
  });

  test("false hit: a passive negation still matches the 'proposta criada' pattern", () => {
    assert.equal(claimsProposal("A proposta ainda não foi criada."), true);
  });

  test("false hit: a conditional inside a list item loses its conditional prefix", () => {
    // CONDITIONAL_START is anchored at the sentence start; "- Se …" begins
    // with the list marker, so the conditional is not recognized.
    assert.equal(claimsProposal("- Se já propus a mudança, confirme no cartão."), true);
  });

  test("false hit: double-backtick spans are not stripped (only single backticks are)", () => {
    assert.equal(claimsProposal("``Já propus a proposta``"), true);
  });

  test("false hit: tilde fences are not stripped (only triple-backtick fences are)", () => {
    assert.equal(claimsProposal("~~~\nJá propus a proposta.\n~~~"), true);
  });
});
