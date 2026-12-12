-- BL-259: a supervisor eligibility check records its result, the facts it
-- checked and how current the HR data was (BP-03-007 step 3; pre-review
-- BP-03-001–007 F5).
--
-- Before this, a check recorded only that it happened, so a nominee who was
-- "checked" but not eligible could be approved. Approval now needs every
-- nominee to be eligible, or not eligible with an exception the PGR Director
-- recorded with a reason. Checks recorded before this migration have no
-- result and must be recorded again before their case is approved.

ALTER TABLE "pgr_supervisor_nomination"
  ADD COLUMN "eligibility_result_code" text,
  ADD COLUMN "eligibility_facts" jsonb,
  ADD COLUMN "hr_data_as_at" timestamptz,
  ADD COLUMN "hr_source_ref" text,
  ADD COLUMN "eligibility_exception_reason" text,
  ADD COLUMN "eligibility_exception_by" text,
  ADD COLUMN "eligibility_exception_at" timestamptz;

-- A result comes with when it was checked, the facts and the HR as-at time.
ALTER TABLE "pgr_supervisor_nomination"
  ADD CONSTRAINT "pgr_supervisor_nomination_eligibility_result_ck"
  CHECK ("eligibility_result_code" IS NULL OR (
    "eligibility_checked_at" IS NOT NULL AND "eligibility_facts" IS NOT NULL AND "hr_data_as_at" IS NOT NULL));

-- An exception is recorded whole, only against a not-eligible result, by someone other than the checker.
ALTER TABLE "pgr_supervisor_nomination"
  ADD CONSTRAINT "pgr_supervisor_nomination_eligibility_exception_ck"
  CHECK (("eligibility_exception_by" IS NULL AND "eligibility_exception_at" IS NULL AND "eligibility_exception_reason" IS NULL)
    OR ("eligibility_exception_by" IS NOT NULL AND "eligibility_exception_at" IS NOT NULL AND "eligibility_exception_reason" IS NOT NULL
        AND "eligibility_result_code" = 'not-eligible'
        AND "eligibility_exception_by" IS DISTINCT FROM "eligibility_checked_by"));

INSERT INTO "value_set" ("set_code", "display_name", "source", "source_version", "description", "is_extensible")
VALUES
  ('pgr-supervisor-eligibility-result-code', 'PGR Supervisor Eligibility Result', 'srs-internal', NULL, 'The result of a supervisor eligibility check (BL-259)', false),
  ('pgr-supervisor-eligibility-fact-code',   'PGR Supervisor Eligibility Fact',   'srs-internal', NULL, 'A fact checked when deciding whether a nominee may supervise (BL-259)', true)
ON CONFLICT ("set_code") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, '2000-01-01T00:00:00Z', NULL
FROM "value_set" vs,
(VALUES
  ('pgr-supervisor-eligibility-result-code', 'eligible',                    'Eligible',                                       10),
  ('pgr-supervisor-eligibility-result-code', 'not-eligible',                'Not eligible',                                   20),
  ('pgr-supervisor-eligibility-fact-code',   'employment-status',           'Employed or affiliated (HR)',                    10),
  ('pgr-supervisor-eligibility-fact-code',   'contract-covers-candidature', 'Contract runs to the expected submission date',  20),
  ('pgr-supervisor-eligibility-fact-code',   'supervisor-register',         'On the register of approved supervisors',        30),
  ('pgr-supervisor-eligibility-fact-code',   'supervisor-training',         'Supervisor training up to date',                 40),
  ('pgr-supervisor-eligibility-fact-code',   'supervision-capacity',        'Within the supervision workload limit',          50),
  ('pgr-supervisor-eligibility-fact-code',   'no-conflict-of-interest',     'No conflict of interest with the student',       60)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description")
VALUES
  ('pgr_supervisor_nomination', 'eligibility_result_code', 'pgr-supervisor-eligibility-result-code', NULL),
  ('pgr_supervisor_nomination', 'eligibility_fact_code',   'pgr-supervisor-eligibility-fact-code',   'The factCode of each entry in eligibility_facts')
ON CONFLICT DO NOTHING;
