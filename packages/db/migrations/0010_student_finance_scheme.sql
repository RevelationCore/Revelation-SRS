-- BL-296 (BP-07-002, pre-review R07-7): which student-finance scheme funds a
-- student in each year. SLC administers Student Finance England, Wales and
-- Northern Ireland through its Student Information Service; SAAS funds
-- students domiciled in Scotland through its own institution channel. The
-- scheme is held per enrolment and year, on that year's fee liability.
ALTER TABLE "fee_liability" ADD COLUMN "student_finance_scheme_code" text;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('student-finance-scheme-code', 'Student Finance Scheme', 'srs-internal', 'The statutory student-finance scheme that funds a student for a year, and (in metadata) the channel its changes are reported through', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, v.meta::jsonb
FROM "value_set" vs,
(VALUES
  ('sfe',  'Student Finance England',          10, '{"channelCode": "slc-student-information-service", "nation": "england"}'),
  ('sfw',  'Student Finance Wales',            20, '{"channelCode": "slc-student-information-service", "nation": "wales"}'),
  ('sfni', 'Student Finance Northern Ireland', 30, '{"channelCode": "slc-student-information-service", "nation": "northern-ireland"}'),
  ('saas', 'Student Awards Agency Scotland',   40, '{"channelCode": "saas", "nation": "scotland"}')
) AS v(code, display_label, sort_order, meta)
WHERE vs."set_code" = 'student-finance-scheme-code'
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('fee_liability', 'student_finance_scheme_code', 'student-finance-scheme-code', NULL)
ON CONFLICT DO NOTHING;
