-- BL-213 (BP-02-006, 007, 009; pre-review F2): approving a sponsored
-- student's withdrawal, transfer, interruption or suspension raises the UKVI
-- report the sponsor must make within 10 working days (Student sponsor
-- guidance Doc 2, reporting duties). An interruption or suspension whose
-- approved return is within 60 days is recorded as needing no report.

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES
  ('withdrawal',       'Sponsored student withdrew from the course',     60),
  ('change-of-course', 'Sponsored student changed course',               70),
  ('deferral',         'Sponsored student interrupted or deferred study', 80)
) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'ukvi-alert-type-code'
ON CONFLICT DO NOTHING;

-- Where the alert came from, and how it was closed when no report was needed.
ALTER TABLE "ukvi_compliance_alert" ADD COLUMN "source_ref" text;
ALTER TABLE "ukvi_compliance_alert" ADD COLUMN "resolution_code" text;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('ukvi-alert-resolution-code', 'UKVI Alert Resolution', 'srs-internal', 'How a UKVI compliance alert was closed', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES
  ('reported',     'Reported to UKVI',  10),
  ('not-required', 'No report needed',  20)
) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'ukvi-alert-resolution-code'
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description")
VALUES ('ukvi_compliance_alert', 'resolution_code', 'ukvi-alert-resolution-code', NULL)
ON CONFLICT DO NOTHING;

-- The report is due 10 working days after the decision; the compliance team owns it.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'ukvi-status-report', 'Report a sponsored student''s change of study to UKVI', 100, NULL,
  '{"statutory": true, "escalateToRoleCode": "tenant-administrator", "warnBeforeWorkingDays": 2}'::jsonb
FROM "value_set" vs WHERE vs."set_code" = 'case-deadline-type-code'
ON CONFLICT DO NOTHING;
