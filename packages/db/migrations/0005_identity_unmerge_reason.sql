-- BL-396 (SME-4): an unmerge records why it was needed. 'different-people'
-- means the merge joined two people's records, so one person's data was shown
-- to another: a personal-data breach the DPO must assess (ICO: 72 hours from
-- awareness to report one that must be reported, and every breach recorded).
-- The decision opens that assessment as a statutory case deadline for the DPO.

ALTER TABLE "identity_unmerge_case" ADD COLUMN "reason_code" text;

-- Every unmerge decided from now on has a reason; cases decided before keep none.
ALTER TABLE "identity_unmerge_case"
  ADD CONSTRAINT "identity_unmerge_case_reason_ck"
  CHECK ("status_code" <> 'unmerged' OR "reason_code" IS NOT NULL) NOT VALID;

INSERT INTO "value_set" ("set_code", "display_name", "source", "source_version", "description", "is_extensible")
VALUES ('identity-unmerge-reason-code', 'Identity Unmerge Reason', 'srs-internal', NULL, 'Why a person merge was reversed (BL-396)', false)
ON CONFLICT ("set_code") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, '2000-01-01T00:00:00Z', NULL
FROM "value_set" vs,
(VALUES
  ('identity-unmerge-reason-code', 'different-people',     'The merge joined two different people',  10),
  ('identity-unmerge-reason-code', 'merge-reversed-other', 'Reversed for another reason',            20)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description")
VALUES ('identity_unmerge_case', 'reason_code', 'identity-unmerge-reason-code', NULL)
ON CONFLICT DO NOTHING;

-- The DPO's breach assessment: statutory, escalated to the tenant administrator, warned a working day ahead.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'personal-data-breach-assessment', 'Assess a possible personal-data breach', 90, NULL,
  '{"statutory": true, "escalateToRoleCode": "tenant-administrator", "warnBeforeWorkingDays": 1}'::jsonb
FROM "value_set" vs WHERE vs."set_code" = 'case-deadline-type-code'
ON CONFLICT DO NOTHING;
