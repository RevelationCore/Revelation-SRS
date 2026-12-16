-- BL-215 (pre-review BP-02 F4): the last date a student attended, kept apart
-- from the effective date of the decision. It is required to approve a
-- withdrawal, interruption or suspension, held on the enrolment version and
-- on the transition, and sent to SLC, whose entitlement depends on it.
-- BL-218 (F7): a return or transfer decision sets the new expected end date,
-- so a student back from a break no longer passes their old one.
ALTER TABLE "enrolment" ADD COLUMN "last_attendance_date" date;
ALTER TABLE "enrolment_status_transition" ADD COLUMN "last_attendance_date" date;
ALTER TABLE "student_status_case" ADD COLUMN "approved_last_attendance_date" date;
-- The last date of attendance given when the case was opened (by the student,
-- or the last engagement a non-registration decision recorded): the approval's default.
ALTER TABLE "student_status_case" ADD COLUMN "requested_last_attendance_date" date;
ALTER TABLE "student_status_case" ADD COLUMN "approved_expected_end_date" date;
