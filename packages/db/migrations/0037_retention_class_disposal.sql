-- 0037_retention_class_disposal
--
-- BL-551 (SME-35, A-40): a record class can be disposed of on its own, not
-- only by anonymising the person. A disposal plan item and a disposition now
-- name the record class and the entity disposed of; person-level items keep
-- entity_type 'person'. A rights-request case is deleted 6 years after
-- closure, held while an ICO complaint or a claim is open.

ALTER TABLE "retention_disposal_plan_item"
  ADD COLUMN "record_class_code" text NOT NULL DEFAULT 'student-record',
  ADD COLUMN "entity_type" text NOT NULL DEFAULT 'person',
  ADD COLUMN "entity_id" uuid;
UPDATE "retention_disposal_plan_item" SET "entity_id" = "person_id" WHERE "entity_id" IS NULL;
ALTER TABLE "retention_disposal_plan_item" ALTER COLUMN "entity_id" SET NOT NULL;
-- A plan can anonymise a person and delete one of their cases: unique per entity.
ALTER TABLE "retention_disposal_plan_item" DROP CONSTRAINT "retention_disposal_plan_item_plan_id_person_id_key";
ALTER TABLE "retention_disposal_plan_item"
  ADD CONSTRAINT "retention_disposal_plan_item_entity_unique" UNIQUE ("plan_id", "entity_type", "entity_id");

ALTER TABLE "record_disposition"
  ADD COLUMN "record_class_code" text,
  ADD COLUMN "entity_type" text,
  ADD COLUMN "entity_id" uuid;
UPDATE "record_disposition" SET "record_class_code" = 'student-record', "entity_type" = 'person', "entity_id" = "person_id"
 WHERE "disposal_plan_id" IS NOT NULL;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('retention_disposal_plan_item', 'record_class_code', 'retention-record-class'),
  ('record_disposition', 'record_class_code', 'retention-record-class')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs.id, 'ico-complaint', 'ICO complaint', 80
FROM "value_set" vs WHERE vs.set_code = 'record-hold-reason-code'
ON CONFLICT DO NOTHING;
