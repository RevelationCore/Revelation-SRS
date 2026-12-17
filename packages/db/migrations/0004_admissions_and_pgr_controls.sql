-- Admissions and PGR controls: supervisor eligibility checker and result, research award conferment, condition evidence verification, offer withdrawal authority, offer terms version.
-- Migrations 0004–0009 squashed on 2026-12-12.
-- Each original is headed with an "-- Originally NNNN_name.sql" line.

-- Originally 0004_pgr_supervision_eligibility_checker.sql
-- BL-466: separation of duties on PGR supervision approval (BP-03-007).
--
-- Who recorded a nominee's eligibility check was not kept, so approval could
-- not refuse the person who checked. The checker's actor id is recorded with
-- the check; approval refuses a decider who nominated or checked any nominee.
-- Checks recorded before this column existed have no checker (NULL).

ALTER TABLE "pgr_supervisor_nomination"
  ADD COLUMN "eligibility_checked_by" text;

-- Originally 0005_research_award_conferment.sql
-- BL-436: a research award is conferred under the conferment authority, with
-- the checks of the taught path (ADR-023: "the same award-conferral
-- authority used for taught awards"). Its conferment is recorded in the same
-- immutable register, with the delegated authority it was made under: an
-- award_conferment names either the taught recommendation or the PGR
-- completion case it confers, never both.

ALTER TABLE "award_conferment"
  ALTER COLUMN "recommendation_id" DROP NOT NULL,
  ADD COLUMN "completion_case_id" uuid UNIQUE REFERENCES "pgr_completion_case" ("id"),
  ADD CONSTRAINT "award_conferment_one_source" CHECK (num_nonnulls("recommendation_id", "completion_case_id") = 1);

-- Originally 0006_condition_evidence_verification.sql
-- BL-191: separate verifying condition evidence from deciding the condition
-- (BP-01-004; BP-01 pre-review F1, delegate review C1).
--
-- Staff-recorded evidence is now always recorded unverified and verified by a
-- separate action, which records who verified it and when; a trusted feed
-- (UCAS results) records itself as the verifier. A condition is decided met
-- only on evidence someone other than the decider verified. Evidence already
-- marked verified was verified by whoever recorded it, so it keeps that
-- person as its verifier.

ALTER TABLE "condition_evidence"
  ADD COLUMN "verified_by" text,
  ADD COLUMN "verified_at" timestamptz;

UPDATE "condition_evidence" SET "verified_by" = "received_by", "verified_at" = "received_at" WHERE "verified";

ALTER TABLE "condition_evidence"
  ADD CONSTRAINT "condition_evidence_verification_ck"
  CHECK ("verified" = ("verified_by" IS NOT NULL) AND ("verified_by" IS NULL) = ("verified_at" IS NULL));

-- Originally 0007_offer_withdrawal_authority.sql
-- BL-193: withdrawing an offer records who, why and, for an accepted offer, a
-- second person's approval (BP-01-003; BP-01 pre-review F3, delegate review C4).
--
-- A made offer is withdrawn at once with a reason code and note. An accepted
-- offer is a contract with the applicant: one person proposes the withdrawal
-- and someone else approves it; until then the offer stays accepted.
-- Offers withdrawn before this migration have no recorded actor or reason.

ALTER TABLE "admissions_offer"
  ADD COLUMN "withdrawal_reason_code" text,
  ADD COLUMN "withdrawal_note" text,
  ADD COLUMN "withdrawal_proposed_by" text,
  ADD COLUMN "withdrawal_proposed_at" timestamptz,
  ADD COLUMN "withdrawn_by" text,
  ADD COLUMN "withdrawn_at" timestamptz;

-- An approved withdrawal of an accepted offer is approved by someone other than its proposer.
ALTER TABLE "admissions_offer"
  ADD CONSTRAINT "admissions_offer_withdrawal_second_person_ck"
  CHECK ("withdrawal_proposed_by" IS NULL OR "withdrawn_by" IS NULL OR "withdrawn_by" <> "withdrawal_proposed_by");

INSERT INTO "value_set" ("set_code", "display_name", "source", "source_version", "description", "is_extensible")
VALUES
  ('offer-withdrawal-reason-code', 'Offer Withdrawal Reason', 'srs-internal', NULL, 'Why the institution withdrew an offer (BL-193)', true)
ON CONFLICT ("set_code") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, '2000-01-01T00:00:00Z', NULL
FROM "value_set" vs,
(VALUES
  ('offer-withdrawal-reason-code', 'applicant-request',    'At the applicant''s request',                10),
  ('offer-withdrawal-reason-code', 'made-in-error',        'Offer made in error',                        20),
  ('offer-withdrawal-reason-code', 'misrepresentation',    'False or misleading information',            30),
  ('offer-withdrawal-reason-code', 'course-discontinued',  'Course or intake discontinued',              40),
  ('offer-withdrawal-reason-code', 'fitness-to-practise',  'Fitness to practise or professional checks', 50),
  ('offer-withdrawal-reason-code', 'immigration',          'Immigration requirements not met',           60),
  ('offer-withdrawal-reason-code', 'other',                'Other',                                      90)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description")
VALUES ('admissions_offer', 'withdrawal_reason_code', 'offer-withdrawal-reason-code', NULL)
ON CONFLICT DO NOTHING;

-- Originally 0008_offer_terms_version.sql
-- BL-195: record what pre-contract information an offer gave (BP-01-003;
-- BP-01 pre-review F5, delegate review C5; CMA182).
--
-- Each offer version records the terms and conditions version it was made
-- under and a reference to the offer letter sent; acceptance snapshots both,
-- so it is clear what the applicant accepted even after an authorised change
-- creates a new version. Offers made before this migration have none.

ALTER TABLE "admissions_offer"
  ADD COLUMN "terms_version" text,
  ADD COLUMN "offer_letter_ref" text,
  ADD COLUMN "accepted_terms_version" text,
  ADD COLUMN "accepted_offer_letter_ref" text;

-- Originally 0009_pgr_supervisor_eligibility_result.sql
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
