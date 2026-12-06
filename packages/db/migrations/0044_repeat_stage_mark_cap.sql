-- SME-59 (BL-180): a repeated stage takes its mark cap from its own academic
-- rule, not the resit cap. Value { cap: number | null }; null = uncapped by
-- decision (the SME-21 starter value).
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'repeat-stage-mark-cap', 'Repeat stage mark cap', 250, '2000-01-01T00:00:00Z', jsonb_build_object('domain', 'assessment')
FROM "value_set" vs
WHERE vs."set_code" = 'academic-rule-type-code'
ON CONFLICT DO NOTHING;
