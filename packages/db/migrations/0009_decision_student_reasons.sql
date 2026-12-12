-- BL-223 and BL-252 (SME-72): the reason a decider writes for the student,
-- separate from the staff reason (decision_reason, reason), which may hold
-- health detail and is never shown to the student. Both kept with the decision.
ALTER TABLE "student_status_case" ADD COLUMN "student_reason" text;
ALTER TABLE "student_status_case" ADD CONSTRAINT "student_status_case_student_reason_len" CHECK ("student_reason" IS NULL OR length("student_reason") <= 2000);
ALTER TABLE "ec_determination" ADD COLUMN "student_reason" text;
ALTER TABLE "ec_determination" ADD CONSTRAINT "ec_determination_student_reason_len" CHECK ("student_reason" IS NULL OR length("student_reason") <= 2000);
