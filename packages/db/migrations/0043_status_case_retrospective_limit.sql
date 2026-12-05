-- BL-216 (SME-30, A-81): a status change dated further back than
-- statusCase.retrospectiveLimitDays (default 30) needs a reason code and a
-- second status-case:decide holder. The first decider's approval is held here
-- as a proposal, with the funding effect they were shown, until a second
-- person confirms it; only then is the enrolment changed.

ALTER TABLE "student_status_case"
  ADD COLUMN "retrospective_reason_code"  text,
  ADD COLUMN "retrospective_proposed_by"  text,
  ADD COLUMN "retrospective_proposed_at"  timestamptz,
  ADD COLUMN "retrospective_proposal"     jsonb,
  ADD COLUMN "retrospective_confirmed_by" text,
  ADD COLUMN "retrospective_confirmed_at" timestamptz,
  ADD CONSTRAINT "student_status_case_retrospective_second_person"
    CHECK ("retrospective_confirmed_by" IS NULL OR "retrospective_confirmed_by" <> "retrospective_proposed_by");

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('retrospective-change-reason-code', 'Retrospective Change Reason', 'srs-internal',
   'Why a status change is dated further back than the institution''s limit (SME-30). Institutions may add their own reasons.', true)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "description", "sort_order", "active_from")
SELECT vs."id", m.code, m.label, m.description, m.sort, NULL
FROM "value_set" vs, (VALUES
  ('late-notification', 'Told late', 'The student or a department told the registry after the change happened', 10),
  ('attendance-evidence', 'Attendance evidence', 'Engagement or attendance records show the student stopped studying earlier', 20),
  ('administrative-error', 'Administrative error', 'The change was decided on time but not recorded', 30),
  ('appeal-or-complaint-outcome', 'Appeal or complaint outcome', 'An appeal, complaint or OIA outcome requires an earlier date', 40),
  ('regulation-permits', 'Regulations allow it', 'The institution''s regulations allow this date in this case', 50)
) AS m(code, label, description, sort)
WHERE vs."set_code" = 'retrospective-change-reason-code'
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('student_status_case', 'retrospective_reason_code', 'retrospective-change-reason-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;
