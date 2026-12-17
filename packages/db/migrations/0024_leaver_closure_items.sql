-- BL-230 (pre-review BP-02-011/012 F3, F4, F11): a leaver closure opens
-- itself when an enrolment is withdrawn or graduates, and its worklist is
-- generated from what the record holds (funding, sponsorship, fee records,
-- open appeals and corrections, a pending award, final documents, downstream
-- deliveries), each item with an owning role. The registry can add more.
ALTER TABLE "status_case_condition"
  ADD COLUMN IF NOT EXISTS "owner_role_code" text,
  ADD COLUMN IF NOT EXISTS "source_code"     text NOT NULL DEFAULT 'manual',
  -- What the item was generated from, so it is generated once.
  ADD COLUMN IF NOT EXISTS "source_ref"      text;
ALTER TABLE "status_case_condition"
  ADD CONSTRAINT "status_case_condition_source_ck" CHECK ("source_code" IN ('manual', 'generated'));
CREATE UNIQUE INDEX IF NOT EXISTS "status_case_condition_generated_uq"
  ON "status_case_condition" ("tenant_id", "status_case_id", "source_ref") WHERE "source_ref" IS NOT NULL;

-- Who opened a case: a person, or the system on a status change.
ALTER TABLE "student_status_case"
  ADD COLUMN IF NOT EXISTS "opened_automatically" boolean NOT NULL DEFAULT false;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES
  ('funding-notification', 'Funding body notified', 70),
  ('open-case',            'Open case',             80),
  ('pending-award',        'Pending award',         90),
  ('final-documents',      'Final documents',      100),
  ('downstream-delivery',  'Downstream systems',   110)
) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'status-case-condition-type-code'
ON CONFLICT DO NOTHING;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('status-case-condition-source-code', 'Status Case Condition Source', 'srs-internal', 'Whether a closure item was added by a person or generated from the record (BL-230)', false)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES ('manual', 'Added by staff', 10), ('generated', 'Generated from the record', 20)) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'status-case-condition-source-code'
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('status_case_condition', 'owner_role_code', 'srs-role-code', NULL),
  ('status_case_condition', 'source_code', 'status-case-condition-source-code', NULL)
ON CONFLICT DO NOTHING;

-- One open leaver closure per enrolment, so an automatic and a manual open meet.
CREATE UNIQUE INDEX IF NOT EXISTS "student_status_case_one_open_closure"
  ON "student_status_case" ("tenant_id", "enrolment_id")
  WHERE "status_code" = 'requested' AND "case_type_code" = 'leaver-closure';
