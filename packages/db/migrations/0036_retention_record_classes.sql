-- 0036_retention_record_classes
--
-- BL-478 (BP-08 delegate review N-1, condition C1): retention is set per
-- record class. retention_schedule.entity_type names the class; its values
-- come from a value set, so the schedule screen offers them as a picklist.
-- The two classes BL-464 read as entity type 'person' get their class codes.

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('retention-record-class', 'Retention Record Class', 'srs-internal', 'Class of record a retention schedule governs; each class has one trigger event', false)
ON CONFLICT ("set_code") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs.id, member.code, member.label, member.sort_order
FROM "value_set" vs
JOIN (VALUES
  ('retention-record-class', 'student-record', 'Student record (from end of study)', 10),
  ('retention-record-class', 'finance-record', 'Finance record (from end of study)', 20),
  ('retention-record-class', 'research-record', 'Research degree record (from end of study)', 30),
  ('retention-record-class', 'award-record', 'Award record (from conferral)', 40),
  ('retention-record-class', 'rights-request', 'Rights-request case (from closure)', 50)
) AS member(set_code, code, label, sort_order)
  ON member.set_code = vs.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('retention_schedule', 'entity_type', 'retention-record-class')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

UPDATE "retention_schedule" SET "entity_type" = 'student-record'
 WHERE "entity_type" = 'person' AND "trigger_event_code" = 'end-of-study';
UPDATE "retention_schedule" SET "entity_type" = 'award-record'
 WHERE "entity_type" = 'person' AND "trigger_event_code" = 'award-conferred';
