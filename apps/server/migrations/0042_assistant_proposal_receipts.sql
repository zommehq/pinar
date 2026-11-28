-- Receipts of confirmed proposals (#161): each one commits in the same D1
-- batch as the writes it proves, so a proposal whose final write was lost
-- can still be resolved from what its effect left behind. undo_json is the
-- undo plan read right after the effect; without it a recovered proposal
-- offers no undo.
CREATE TABLE assistant_proposal_receipts (
  proposal_id TEXT NOT NULL REFERENCES assistant_proposals(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('execute', 'undo')),
  item TEXT NOT NULL,
  intent_json TEXT,
  undo_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (proposal_id, phase, item)
);

-- The lease of the step running a proposal: a new id with each claim and
-- each recovery; the step's writes only land while it still holds it.
ALTER TABLE assistant_proposals ADD COLUMN lease_id TEXT;

-- Never holds a row: an effect's D1 batch inserts 0 here to abort itself
-- when its step lost the lease or a write it expects changed no row, and 2
-- when the state its step revalidated changed since (the step's
-- preconditions, checked in the same batch as its first write).
CREATE TABLE assistant_effect_guards (
  ok INTEGER NOT NULL
    CONSTRAINT assistant_effect_guard CHECK (ok <> 0)
    CONSTRAINT assistant_state_guard CHECK (ok <> 2)
);
