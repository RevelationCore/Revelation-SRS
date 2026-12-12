-- BL-699 (SME-72): the record of each decision notice sent to a student: what
-- the portal notice said, the review route and ombudsman it named (and where
-- each value came from), and what happened to each email. Written once when
-- the notice is sent; never deleted (its text is scrubbed at disposal).

CREATE TABLE "student_decision_notice" (
  "id"                         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"                  uuid        NOT NULL REFERENCES "tenant"("id"),
  "person_id"                  uuid        NOT NULL REFERENCES "person"("id"),
  "notice_kind"                text        NOT NULL,
  "subject_entity_type"        text        NOT NULL,
  "subject_entity_id"          uuid        NOT NULL,
  "portal_title"               text        NOT NULL,
  "portal_body"                text        NOT NULL,
  "portal_notification_id"     uuid,
  "email_template_key"         text        NOT NULL,
  "email_template_version"     integer,
  -- [{ dispatchId, addressKind: personal|institutional|null, statusCode: dispatched|suppressed|failed|no-address }]
  "email_dispatches"           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- each review-route value, whether it came from the institution's setting or the general wording, and the ask-by date
  "review_route"               jsonb       NOT NULL,
  "ombudsman_scheme_code"      text        NOT NULL,
  "ombudsman_content_version"  text        NOT NULL,
  "ombudsman_source"           text        NOT NULL,
  "notified_at"                timestamptz NOT NULL,
  "created_by"                 text        NOT NULL,
  CONSTRAINT "student_decision_notice_kind_ck" CHECK ("notice_kind" IN ('status-case', 'non-registration-withdrawal', 'ec-outcome')),
  CONSTRAINT "student_decision_notice_scheme_ck" CHECK ("ombudsman_scheme_code" IN ('oia', 'spso', 'nipso'))
);

CREATE INDEX "student_decision_notice_subject_idx" ON "student_decision_notice" ("tenant_id", "subject_entity_type", "subject_entity_id");
CREATE INDEX "student_decision_notice_person_idx" ON "student_decision_notice" ("tenant_id", "person_id", "notified_at");

ALTER TABLE "student_decision_notice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "student_decision_notice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "student_decision_notice"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- A notice is a record of what was sent: never deleted.
REVOKE DELETE, TRUNCATE ON "student_decision_notice" FROM srs_app;

-- The emails say a decision has been made, never the outcome or the reason
-- (a shared or forwarded mailbox; a status reason can be health), except a
-- withdrawal after non-registration, whose student may not sign in and whose
-- reason is a fixed sentence. Institutions may edit the wording within that rule.
INSERT INTO "communication_template" (
  "id", "tenant_id", "template_key", "channel_code", "locale_code",
  "subject_template", "body_template", "version", "active", "created_by"
)
VALUES
  (gen_random_uuid(), NULL,
   'student-decision.status-case', 'email', 'en-GB',
   'A decision has been made about {decisionKind}',
   'A decision has been made about {decisionKind}. Sign in to the student portal to read it: {portalUrl}{askByLine} If you cannot sign in, contact {supportContact}.',
   1, true, 'system'),
  (gen_random_uuid(), NULL,
   'student-decision.ec-outcome', 'email', 'en-GB',
   'A decision has been made about your exceptional circumstances claim',
   'A decision has been made about your exceptional circumstances claim. Sign in to the student portal to read it: {portalUrl}{askByLine} If you cannot sign in, contact {supportContact}.',
   1, true, 'system'),
  (gen_random_uuid(), NULL,
   'student-decision.non-registration-withdrawal', 'email', 'en-GB',
   'You have been withdrawn from {programme}',
   '{noticeText}',
   1, true, 'system')
ON CONFLICT DO NOTHING;
