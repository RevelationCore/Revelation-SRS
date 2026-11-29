-- 0025_adjustment_distribution_held
--
-- BL-285 (SME-33): an adjustment instruction to an external system (the VLE)
-- about a person whose processing is paused (UK GDPR Art. 18) is kept, not
-- sent, until the restriction is lifted or the DPO releases that flow. As in
-- the delivery ledger (migration 0024). Withdrawal instructions still go:
-- they reduce what the target holds.

ALTER TABLE "adjustment_distribution" ADD COLUMN "held_by_restriction_id" uuid REFERENCES "processing_restriction"("id");
CREATE INDEX "adjustment_distribution_held_idx" ON "adjustment_distribution" ("tenant_id", "held_by_restriction_id") WHERE "status_code" = 'held';

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'held', 'Held: the person''s processing is restricted', 70, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'distribution-status-code'
ON CONFLICT DO NOTHING;
