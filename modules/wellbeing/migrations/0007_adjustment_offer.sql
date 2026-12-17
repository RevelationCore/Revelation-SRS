-- BL-241 (SME-43, pre-review adjustments F8): an approved adjustment is an
-- offer the student accepts or declines. For an assessment-affecting type
-- (exam arrangements, alternative assessment) the hand-off to the SRS waits
-- for acceptance; any other type is sent at once and is accepted unless the
-- student declines within adjustments.acceptance.deemedAfterWorkingDays (5).
-- Acceptance records the student's agreement to share the type and scope.
ALTER TABLE wellbeing.srs_handoff_outbox DROP CONSTRAINT IF EXISTS srs_handoff_outbox_status_ck;
ALTER TABLE wellbeing.srs_handoff_outbox
  ADD CONSTRAINT srs_handoff_outbox_status_ck CHECK (status_code IN ('pending', 'sent', 'failed', 'cancelled', 'awaiting_acceptance'));

CREATE TABLE IF NOT EXISTS wellbeing."adjustment_offer" (
  "id"                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"             uuid        NOT NULL,
  "adjustment_case_id"    uuid        NOT NULL,
  "person_id"             uuid        NOT NULL,
  -- The record hand-off this offer is for: one offer per approved outcome.
  "record_outbox_id"      uuid        NOT NULL UNIQUE REFERENCES wellbeing.srs_handoff_outbox("id"),
  "adjustment_type_code"  text        NOT NULL,
  "assessment_affecting"  boolean     NOT NULL,
  "offered_at"            timestamptz NOT NULL DEFAULT now(),
  -- Not assessment-affecting: the last day to decline before acceptance is deemed.
  "respond_by"            date,
  "response_code"         text        CHECK ("response_code" IN ('accepted', 'declined', 'deemed-accepted', 'superseded')),
  "share_agreed"          boolean,
  "responded_by"          text,
  "responded_at"          timestamptz,
  CONSTRAINT adjustment_offer_respond_by_ck CHECK ("assessment_affecting" OR "respond_by" IS NOT NULL),
  CONSTRAINT adjustment_offer_accept_share_ck CHECK ("response_code" IS DISTINCT FROM 'accepted' OR "share_agreed" = true)
);
CREATE INDEX IF NOT EXISTS "adjustment_offer_case_idx" ON wellbeing."adjustment_offer" ("tenant_id", "adjustment_case_id");
CREATE INDEX IF NOT EXISTS "adjustment_offer_open_idx" ON wellbeing."adjustment_offer" ("tenant_id", "respond_by") WHERE "response_code" IS NULL;

ALTER TABLE wellbeing."adjustment_offer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE wellbeing."adjustment_offer" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON wellbeing."adjustment_offer";
CREATE POLICY tenant_isolation ON wellbeing."adjustment_offer"
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
