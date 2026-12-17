-- SME-21 (BL-181, D-12): the attempts a module allows in total and the
-- repeats a stage allows, as academic rules per programme or tenant-wide.
-- Values: reassessment-attempt-limit { attempts: number } (the first attempt
-- included; deferred sittings do not count); repeat-stage-limit
-- { repeats: number }. With no rule in production, ratification creates no
-- plan and lists the student for the board; the starter values (two
-- attempts, one repeat) are built-in defaults in demo, development and test.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, '2000-01-01T00:00:00Z', jsonb_build_object('domain', 'progression')
FROM "value_set" vs,
(VALUES
  ('reassessment-attempt-limit', 'Reassessment attempt limit', 360),
  ('repeat-stage-limit',         'Repeat stage limit',         370)
) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'academic-rule-type-code'
ON CONFLICT DO NOTHING;
