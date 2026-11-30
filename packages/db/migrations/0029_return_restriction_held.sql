-- 0029_return_restriction_held
--
-- ADR-040 decision 2.2 (BL-600): a whole-population return (the HESA
-- student return, a regulatory collection) is prepared as now, but a record
-- for a person whose processing is paused on its flow (F-SIS-HESA-01,
-- F-SIS-REGCOL-01) is flagged with the restriction that holds it. The
-- return is not submitted while any record is flagged; the record is never
-- left out or altered. Release or lift clears the flag.

ALTER TABLE "hesa_student_return_record" ADD COLUMN "restriction_held_by" uuid REFERENCES "processing_restriction"("id");
CREATE INDEX "hesa_student_return_record_held_idx" ON "hesa_student_return_record" ("hesa_student_return_id") WHERE "restriction_held_by" IS NOT NULL;

ALTER TABLE "regulatory_record" ADD COLUMN "restriction_held_by" uuid REFERENCES "processing_restriction"("id");
CREATE INDEX "regulatory_record_held_idx" ON "regulatory_record" ("collection_snapshot_id") WHERE "restriction_held_by" IS NOT NULL;
