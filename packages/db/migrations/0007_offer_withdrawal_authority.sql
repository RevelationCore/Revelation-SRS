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
