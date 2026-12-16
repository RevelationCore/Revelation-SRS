-- BL-253: the portal shows a student the status of their own EC claim, held in
-- the wellbeing module. Its codes are labelled from a value set like every
-- other wellbeing status, never by rewriting the code (ADR-028 item 6).
INSERT INTO "value_set" ("set_code", "display_name", "source", "source_version", "description", "is_extensible", "allows_tenant_hide")
VALUES ('wellbeing-ec-claim-status', 'EC Claim Status', 'srs-internal', NULL, 'Where an exceptional-circumstances claim is in the EC case system', false, false)
ON CONFLICT ("set_code") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('active',           'Received',            10),
  ('submitted',        'Submitted',           20),
  ('evidence_pending', 'Waiting for evidence', 30),
  ('under_review',     'Being considered',    40),
  ('upheld',           'Upheld',              50),
  ('not_upheld',       'Not upheld',          60),
  ('closed',           'Closed',              70)
) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'wellbeing-ec-claim-status'
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('wellbeing.ec_claim', 'status_code', 'wellbeing-ec-claim-status', NULL)
ON CONFLICT DO NOTHING;
