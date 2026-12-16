-- BL-294 (ADR-018; pre-review R07-3 to R07-5; BL-121 delegate review R3):
-- a regulatory collection carries the specification it is made to, its
-- reference period, the provider's UKPRN and its deadline. A sign-off is
-- bound to one snapshot and the hash of its records, is made by an
-- accountable officer who did not prepare it, freezes the snapshot, and is
-- needed before submission. A submission records the hash it sent, its
-- channel, the regulator's receipt and what it amends. Each validation issue
-- can be given a disposition (BP-07-008).

-- The accountable officer (head of provider or their delegate) who signs returns off.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'accountable-officer', 'Accountable officer (signs off regulatory returns)', 360, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'srs-role-code'
ON CONFLICT DO NOTHING;

ALTER TABLE "regulatory_collection" ADD COLUMN "specification_version" text;
ALTER TABLE "regulatory_collection" ADD COLUMN "reference_period_start" date;
ALTER TABLE "regulatory_collection" ADD COLUMN "reference_period_end" date;
ALTER TABLE "regulatory_collection" ADD COLUMN "provider_ukprn" text;
ALTER TABLE "regulatory_collection" ADD COLUMN "submission_deadline" date;
ALTER TABLE "regulatory_collection" ADD CONSTRAINT "regulatory_collection_period_ck"
  CHECK ("reference_period_start" IS NULL OR "reference_period_end" IS NULL OR "reference_period_start" <= "reference_period_end");

-- Set when the snapshot is signed off; its records cannot change after that.
ALTER TABLE "collection_snapshot" ADD COLUMN "content_hash" text;
ALTER TABLE "collection_snapshot" ADD COLUMN "frozen_at" timestamptz;

ALTER TABLE "regulatory_signoff" ADD COLUMN "collection_snapshot_id" uuid;
ALTER TABLE "regulatory_signoff" ADD COLUMN "content_hash" text;
ALTER TABLE "regulatory_signoff" ADD COLUMN "prepared_by" text;

ALTER TABLE "regulatory_submission" ADD COLUMN "payload_hash" text;
ALTER TABLE "regulatory_submission" ADD COLUMN "channel_code" text;
ALTER TABLE "regulatory_submission" ADD COLUMN "receipt_reference" text;
ALTER TABLE "regulatory_submission" ADD COLUMN "receipt_recorded_at" timestamptz;
ALTER TABLE "regulatory_submission" ADD COLUMN "receipt_recorded_by" text;
ALTER TABLE "regulatory_submission" ADD COLUMN "amends_submission_id" uuid;

ALTER TABLE "regulatory_validation_issue" ADD COLUMN "disposition_code" text;
ALTER TABLE "regulatory_validation_issue" ADD COLUMN "disposition_note" text;
ALTER TABLE "regulatory_validation_issue" ADD COLUMN "owner_role_code" text;
ALTER TABLE "regulatory_validation_issue" ADD COLUMN "disposed_by" text;
ALTER TABLE "regulatory_validation_issue" ADD COLUMN "disposed_at" timestamptz;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('regulatory-issue-disposition-code', 'Regulatory Issue Disposition', 'srs-internal', 'BP-07-008: what a validation issue on a regulatory collection turned out to be. Only a valid exception lets a blocking issue through to sign-off', false),
  ('regulatory-submission-channel-code', 'Regulatory Submission Channel', 'srs-internal', 'How a regulatory return reached the regulator', true)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES
  ('regulatory-issue-disposition-code',  'source-error',      'Source data error: corrected in the record', 10),
  ('regulatory-issue-disposition-code',  'transform-error',   'Transformation error: corrected in the mapping', 20),
  ('regulatory-issue-disposition-code',  'timing-difference', 'Timing difference: resolves in a later snapshot', 30),
  ('regulatory-issue-disposition-code',  'valid-exception',   'Valid exception: the data is correct as it is', 40),
  ('regulatory-submission-channel-code', 'regulator-portal',  'Uploaded to the regulator''s portal', 10),
  ('regulatory-submission-channel-code', 'api',               'Sent through the regulator''s API', 20),
  ('regulatory-submission-channel-code', 'secure-file',       'Sent as a file by secure transfer', 30)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('regulatory_validation_issue', 'disposition_code', 'regulatory-issue-disposition-code', NULL),
  ('regulatory_validation_issue', 'owner_role_code', 'srs-role-code', NULL),
  ('regulatory_submission', 'channel_code', 'regulatory-submission-channel-code', NULL)
ON CONFLICT DO NOTHING;

-- BL-740: a collection's submission deadline is a case deadline. The
-- regulatory officer owns it; a miss escalates to the accountable officer.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'regulatory-submission', 'Submit a regulatory collection to the regulator', 110, NULL,
  '{"statutory": true, "escalateToRoleCode": "accountable-officer", "warnBeforeWorkingDays": 10}'::jsonb
FROM "value_set" vs WHERE vs."set_code" = 'case-deadline-type-code'
ON CONFLICT DO NOTHING;
