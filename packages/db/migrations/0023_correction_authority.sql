-- BL-270 (pre-review BP-05 F8, BP-05-011 E1.1): a post-ratification
-- correction is upheld under an authority that depends on its error
-- category, by someone other than whoever opened it, and the deciding
-- authority is recorded as structured data, not free text.
--   data-entry, third-party   -> delegated officer (exam-board:ratify)
--   calculation, procedural   -> chair's action (exam-board-chair)
--   academic-judgement        -> never by correction: the board reconsiders,
--                                or the student appeals
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", 'academic-judgement', 'Academic judgement', 50
FROM "value_set" vs WHERE vs."set_code" = 'correction-error-category-code'
ON CONFLICT DO NOTHING;

ALTER TABLE "post_ratification_case"
  ADD COLUMN IF NOT EXISTS "decided_by"              text,
  ADD COLUMN IF NOT EXISTS "decision_authority_code" text;
ALTER TABLE "post_ratification_case"
  ADD CONSTRAINT "post_ratification_case_authority_ck" CHECK ("decision_authority_code" IS NULL OR "decision_authority_code" IN ('delegated-officer', 'chairs-action')),
  -- Every case upheld from now on names who decided it and under what authority.
  -- NOT VALID: cases upheld before this migration keep their free-text authorised_by.
  ADD CONSTRAINT "post_ratification_case_upheld_authority_ck" CHECK ("status_code" <> 'upheld' OR ("decided_by" IS NOT NULL AND "decision_authority_code" IS NOT NULL)) NOT VALID;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('correction-decision-authority-code', 'Correction Decision Authority', 'srs-internal', 'The authority under which a post-ratification correction was upheld, set by its error category (BL-270)', false)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES ('delegated-officer', 'Delegated officer', 10), ('chairs-action', 'Chair''s action', 20)) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'correction-decision-authority-code'
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('post_ratification_case', 'decision_authority_code', 'correction-decision-authority-code', NULL)
ON CONFLICT DO NOTHING;
