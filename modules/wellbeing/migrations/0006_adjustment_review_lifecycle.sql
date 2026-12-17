-- BL-240 (adjustments pre-review F7, ADR-034): a review reaches what was
-- sent. The hand-off outbox holds one row per decision, not one per case:
-- 'record' sends an approved outcome to core (F-WELL-SIS-01); 'withdraw'
-- ends a core adjustment under this case's authority (POST
-- /students/:personId/adjustments/:adjustmentId/withdrawal). A modified
-- outcome records its replacement, then withdraws the old one as
-- superseded; a rejection or closure after approval withdraws it. A record
-- never delivered when the case is rejected or closed is cancelled.
ALTER TABLE wellbeing.srs_handoff_outbox
  ADD COLUMN IF NOT EXISTS handoff_kind_code      text NOT NULL DEFAULT 'record',
  ADD COLUMN IF NOT EXISTS target_adjustment_id   text,
  ADD COLUMN IF NOT EXISTS withdrawal_reason_code text,
  ADD COLUMN IF NOT EXISTS replacement_outbox_id  uuid;
ALTER TABLE wellbeing.srs_handoff_outbox
  ADD CONSTRAINT srs_handoff_outbox_kind_ck CHECK (handoff_kind_code IN ('record', 'withdraw')),
  ADD CONSTRAINT srs_handoff_outbox_status_ck CHECK (status_code IN ('pending', 'sent', 'failed', 'cancelled')),
  ADD CONSTRAINT srs_handoff_outbox_withdraw_ck CHECK (
    handoff_kind_code = 'record' OR (target_adjustment_id IS NOT NULL AND withdrawal_reason_code IS NOT NULL));
CREATE INDEX IF NOT EXISTS srs_handoff_outbox_case_idx ON wellbeing.srs_handoff_outbox (adjustment_case_id, created_at);

-- Temporary and anticipatory adjustments carry their own review date (A1.1);
-- the due-for-review list reads it.
ALTER TABLE wellbeing.adjustment_case ADD COLUMN IF NOT EXISTS review_date date;
