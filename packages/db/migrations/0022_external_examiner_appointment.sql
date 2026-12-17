-- BL-266 (pre-review BP-05 F4): the external examiner's sign-off is the
-- examiner's own act, under an appointment that names the boards it covers
-- and its term. Staff may record it on the examiner's behalf only with a
-- reason (the D-40 pattern). A sign-off may be qualified or withheld, with
-- reasons; only an unqualified one counts towards ratification. Queries the
-- examiner raises, and the answers, are kept as a log.
-- BL-267 (F5, SME-47): the appointment is also what scopes the examiner's
-- reads, to the boards it names, while it is in term.

CREATE TABLE "external_examiner_appointment" (
  "id"                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"           uuid        NOT NULL REFERENCES "tenant"("id"),
  "examiner_person_id"  uuid        NOT NULL REFERENCES "person"("id"),
  "home_institution"    text        NOT NULL,
  "term_start"          date        NOT NULL,
  "term_end"            date        NOT NULL,
  "conflicts_declared"  text,
  "appointed_by"        text        NOT NULL,
  "appointed_at"        timestamptz NOT NULL DEFAULT now(),
  "ended_at"            timestamptz,
  "ended_by"            text,
  "end_reason"          text,
  CONSTRAINT "external_examiner_appointment_term_ck" CHECK ("term_end" >= "term_start"),
  CONSTRAINT "external_examiner_appointment_end_ck" CHECK (("ended_at" IS NULL) = ("ended_by" IS NULL) AND ("ended_at" IS NULL) = ("end_reason" IS NULL))
);
CREATE INDEX "external_examiner_appointment_person_idx" ON "external_examiner_appointment" ("tenant_id", "examiner_person_id");

CREATE TABLE "external_examiner_appointment_board" (
  "appointment_id" uuid NOT NULL REFERENCES "external_examiner_appointment"("id"),
  "tenant_id"      uuid NOT NULL REFERENCES "tenant"("id"),
  "exam_board_id"  uuid NOT NULL REFERENCES "exam_board"("id"),
  PRIMARY KEY ("appointment_id", "exam_board_id")
);
CREATE INDEX "external_examiner_appointment_board_board_idx" ON "external_examiner_appointment_board" ("tenant_id", "exam_board_id");

ALTER TABLE "external_examiner_signoff"
  ADD COLUMN IF NOT EXISTS "status_code"        text NOT NULL DEFAULT 'signed-off',
  ADD COLUMN IF NOT EXISTS "reason"             text,
  ADD COLUMN IF NOT EXISTS "appointment_id"     uuid REFERENCES "external_examiner_appointment"("id"),
  ADD COLUMN IF NOT EXISTS "examiner_person_id" uuid REFERENCES "person"("id"),
  ADD COLUMN IF NOT EXISTS "on_behalf_reason"   text;
ALTER TABLE "external_examiner_signoff"
  ADD CONSTRAINT "external_examiner_signoff_status_ck" CHECK ("status_code" IN ('signed-off', 'qualified', 'withheld')),
  -- A qualified or withheld sign-off says why.
  ADD CONSTRAINT "external_examiner_signoff_reason_ck" CHECK ("status_code" = 'signed-off' OR ("reason" IS NOT NULL AND length(trim("reason")) > 0));

CREATE TABLE "external_examiner_query" (
  "id"                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"          uuid        NOT NULL REFERENCES "tenant"("id"),
  "exam_board_id"      uuid        NOT NULL REFERENCES "exam_board"("id"),
  "appointment_id"     uuid        NOT NULL REFERENCES "external_examiner_appointment"("id"),
  "query_text"         text        NOT NULL,
  "raised_by"          text        NOT NULL,
  "raised_at"          timestamptz NOT NULL DEFAULT now(),
  "response_text"      text,
  "responded_by"       text,
  "responded_at"       timestamptz,
  CONSTRAINT "external_examiner_query_response_ck" CHECK (("response_text" IS NULL) = ("responded_by" IS NULL) AND ("response_text" IS NULL) = ("responded_at" IS NULL))
);
CREATE INDEX "external_examiner_query_board_idx" ON "external_examiner_query" ("tenant_id", "exam_board_id");

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['external_examiner_appointment', 'external_examiner_appointment_board', 'external_examiner_query'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
      WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)$p$, t);
  END LOOP;
END $$;
-- Appointments end, queries are answered; neither is deleted.
REVOKE DELETE, TRUNCATE ON "external_examiner_appointment", "external_examiner_query" FROM srs_app;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('external-examiner-signoff-status-code', 'External Examiner Sign-off Status', 'srs-internal', 'The external examiner''s view of a board''s decisions (BL-266); only signed-off counts towards ratification', false)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES ('signed-off', 'Signed off', 10), ('qualified', 'Signed off with qualifications', 20), ('withheld', 'Sign-off withheld', 30)) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'external-examiner-signoff-status-code'
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('external_examiner_signoff', 'status_code', 'external-examiner-signoff-status-code', NULL)
ON CONFLICT DO NOTHING;
