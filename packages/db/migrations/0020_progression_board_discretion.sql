-- BP-06 pre-review G2 (BL-278): the board's discretion on progression is
-- recorded separately from the calculation. decision_code stays the decided
-- outcome everything downstream reads; calculated_decision_code is what the
-- rules produced. When they differ, the discretion type, reason, decider and
-- time are recorded, and the database refuses a difference without them.
ALTER TABLE "progression_decision"
  ADD COLUMN "calculated_decision_code" text,
  ADD COLUMN "discretion_type_code"     text,
  ADD COLUMN "discretion_reason"        text,
  ADD COLUMN "discretion_by"            text,
  ADD COLUMN "discretion_at"            timestamptz;
UPDATE "progression_decision" SET "calculated_decision_code" = "decision_code" WHERE "calculated_decision_code" IS NULL;
ALTER TABLE "progression_decision" ALTER COLUMN "calculated_decision_code" SET NOT NULL;
ALTER TABLE "progression_decision" ADD CONSTRAINT "progression_decision_discretion_ck" CHECK (
  ("decision_code" = "calculated_decision_code"
    AND "discretion_type_code" IS NULL AND "discretion_reason" IS NULL AND "discretion_by" IS NULL AND "discretion_at" IS NULL)
  OR ("decision_code" <> "calculated_decision_code"
    AND "discretion_type_code" IS NOT NULL AND "discretion_reason" IS NOT NULL AND "discretion_by" IS NOT NULL AND "discretion_at" IS NOT NULL));

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('progression-discretion-type-code', 'Progression Discretion Type', 'srs-internal', 'The kind of discretion a board used when its progression decision differs from the calculated one (BP-06-001 G2)', true)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES
  ('compensation-beyond-rule', 'Compensation beyond the rule', 10),
  ('condonement', 'Condonement of a failed module', 20),
  ('exceptional-circumstances', 'Exceptional circumstances', 30),
  ('academic-judgement', 'Academic judgement of the board', 40),
  ('correction-of-calculation', 'The calculation did not reflect the regulations', 50),
  -- Recorded by the system when a post-ratification case changes the decision; not a board choice.
  ('post-ratification-correction', 'Changed by a post-ratification case', 90)
) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'progression-discretion-type-code'
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('progression_decision', 'discretion_type_code', 'progression-discretion-type-code', NULL),
  ('progression_decision', 'calculated_decision_code', 'decision-code', NULL)
ON CONFLICT DO NOTHING;
