-- BL-241 (SME-43): an adjustment type that changes how the student is
-- assessed (exam arrangements, alternative assessment) carries
-- source_metadata.assessmentAffecting = true; the wellbeing service holds its
-- hand-off until the student accepts. The seeded types carry the product's
-- classification; an institution confirms its own local types (A-84). A
-- type with no attribute is treated as assessment-affecting.
UPDATE "value_set_member" m
SET "source_metadata" = COALESCE(m."source_metadata", '{}'::jsonb) || jsonb_build_object('assessmentAffecting', v.affecting)
FROM "value_set" vs,
(VALUES
  ('extra-time',         true),
  ('separate-room',      true),
  ('reader',             true),
  ('scribe',             true),
  ('rest-breaks',        true),
  ('deadline-extension', false)
) AS v(code, affecting)
WHERE vs."set_code" = 'adjustment-type-code' AND m."value_set_id" = vs."id" AND m."code" = v.code AND m."tenant_id" IS NULL;
