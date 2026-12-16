-- BL-742 (pre-review EB-1, ADR-028): the EC case system holds the rationale
-- for an EC determination; core holds only a coded reason. The free-text
-- reason becomes an optional note, which carries an ADR-017 visibility
-- classification and staff guidance: no diagnosis, allegation or third-party
-- detail.
INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('ec-determination-reason-code', 'EC Determination Reason', 'srs-internal', 'Why an EC outcome was proposed, as a code; the rationale stays in the EC case system (ADR-028)', true)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "description", "sort_order")
SELECT vs."id", v.code, v.display_label, v.description, v.sort_order
FROM "value_set" vs,
(VALUES
  ('evidence-meets-policy',     'Evidence meets the EC policy',          'The claim and its evidence meet the policy criteria for the proposed outcome', 10),
  ('evidence-insufficient',     'Evidence insufficient',                 'The evidence does not establish the circumstances or their effect',            20),
  ('outside-policy-scope',      'Outside the scope of the EC policy',    'The circumstances are not ones the policy covers',                             30),
  ('timing-not-affected',       'Assessment not affected',               'The circumstances did not fall in, or affect, the assessment period',          40),
  ('late-without-good-reason',  'Late without good reason',              'Submitted after the deadline without a good reason for the delay',             50),
  ('already-mitigated',         'Already mitigated',                     'An adjustment or earlier outcome already addresses the circumstances',          60),
  ('determined-in-wellbeing',   'Determined in the wellbeing service',   'Decided in the EC case system, which holds the rationale',                     70),
  ('recorded-with-claim',       'Proposed when the claim was recorded',  'The outcome was proposed with the claim, before any separate review',          80),
  ('other',                     'Other',                                 'None of the above; the classified note says why',                              90)
) AS v(code, display_label, description, sort_order)
WHERE vs."set_code" = 'ec-determination-reason-code'
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('ec_determination', 'reason_code', 'ec-determination-reason-code', NULL),
  ('ec_determination', 'reason_note_classification_code', 'case-evidence-classification-code', 'ADR-017 visibility classification of the optional reason note')
ON CONFLICT DO NOTHING;

ALTER TABLE "ec_determination" RENAME COLUMN "reason" TO "reason_note";
ALTER TABLE "ec_determination" ALTER COLUMN "reason_note" DROP NOT NULL;
ALTER TABLE "ec_determination" ADD COLUMN "reason_code" text;
ALTER TABLE "ec_determination" ADD COLUMN "reason_note_classification_code" text;

-- Existing rows: the two fixed provenance lines become their codes with no
-- note; anything else was written by staff, so it is kept as a note under the
-- most restrictive classification.
UPDATE "ec_determination" SET "reason_code" = 'determined-in-wellbeing', "reason_note" = NULL
  WHERE "reason_note" = 'Determined in the wellbeing service';
UPDATE "ec_determination" SET "reason_code" = 'recorded-with-claim', "reason_note" = NULL
  WHERE "reason_note" = 'Proposed when the claim was recorded';
UPDATE "ec_determination" SET "reason_code" = 'other', "reason_note_classification_code" = 'restricted-case'
  WHERE "reason_code" IS NULL;

ALTER TABLE "ec_determination" ALTER COLUMN "reason_code" SET NOT NULL;
ALTER TABLE "ec_determination" ADD CONSTRAINT "ec_determination_note_classified"
  CHECK ("reason_note" IS NULL OR "reason_note_classification_code" IS NOT NULL);
