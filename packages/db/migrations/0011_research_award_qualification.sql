-- BL-684 (SME-69): the research award a programme leads to. The qualification
-- conferred on a research completion is the programme's, never free text.
INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible", "allows_tenant_hide") VALUES
  ('award-qualification-code', 'Award Qualification', 'srs-internal', 'The qualification an award confers. Each member carries its FHEQ level, SCQF level and route (research; taught reserved) in metadata (SME-69)', true, true)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, jsonb_build_object('fheqLevel', v.fheq, 'scqfLevel', v.scqf, 'route', 'research')
FROM "value_set" vs,
(VALUES
  ('phd',      'PhD',                 10, 8, 12),
  ('dphil',    'DPhil',               20, 8, 12),
  ('md-res',   'MD (Res)',            30, 8, 12),
  ('edd',      'EdD',                 40, 8, 12),
  ('dba',      'DBA',                 50, 8, 12),
  ('dclinpsy', 'DClinPsy',            60, 8, 12),
  ('engd',     'EngD',                70, 8, 12),
  ('dprof',    'DProf',               80, 8, 12),
  ('mphil',    'MPhil',               90, 7, 11),
  ('mres',     'MRes',               100, 7, 11),
  ('msc-res',  'MSc by Research',    110, 7, 11),
  ('ma-res',   'MA by Research',     120, 7, 11)
) AS v(code, display_label, sort_order, fheq, scqf)
WHERE vs."set_code" = 'award-qualification-code'
ON CONFLICT DO NOTHING;

-- Mapped to the programme only. award.qualification_code also holds taught
-- awards (BSc and so on), which are not members yet: mapping it now would make
-- every taught award invalid. That mapping comes with the taught route.
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('programme', 'research_award_qualification_code', 'award-qualification-code', NULL)
ON CONFLICT DO NOTHING;

ALTER TABLE "programme" ADD COLUMN "research_award_qualification_code" text;
