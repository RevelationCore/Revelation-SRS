-- 0027_case_deadline
--
-- ADR-039 decision 3, as amended by ADR-041 (BL-581): every stored deadline
-- that must act is a case_deadline row, written, moved or closed by its
-- domain service in the case change's transaction, and swept by one worker
-- job: warned at warn_at, missed at due_at (srs.case.deadline-missed through
-- the event outbox). The rows are the staff role queue (ADR-041): no
-- notification, task or email rows. Not bitemporal: a deadline's history is
-- in the audit trail.

CREATE TABLE "case_deadline" (
  "id"                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"              uuid NOT NULL REFERENCES "tenant"("id"),
  "business_case_id"       uuid,
  "subject_type"           text NOT NULL,
  "subject_id"             uuid NOT NULL,
  -- The business process reference, for example BP-08-004.
  "process_id"             text NOT NULL,
  -- case-deadline-type-code; its member metadata holds statutory,
  -- escalateToRoleCode and warnBeforeWorkingDays.
  "deadline_type_code"     text NOT NULL,
  "due_at"                 timestamptz NOT NULL,
  "warn_at"                timestamptz,
  "owner_role_code"        text NOT NULL,
  -- A Keycloak sub, as workflow_task.assignee_actor_id (ADR-041).
  "owner_actor_id"         text,
  "status_code"            text NOT NULL DEFAULT 'open',
  "warned_at"              timestamptz,
  "missed_at"              timestamptz,
  -- The role told of the miss, as it was then (ADR-041 decision 3).
  "escalated_to_role_code" text,
  "closed_at"              timestamptz,
  "closed_by"              text,
  "created_at"             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "case_deadline_status" CHECK ("status_code" IN ('open', 'met', 'missed', 'cancelled')),
  CONSTRAINT "case_deadline_closed" CHECK (("status_code" IN ('met', 'cancelled')) = ("closed_at" IS NOT NULL)),
  CONSTRAINT "case_deadline_missed" CHECK ("status_code" <> 'missed' OR "missed_at" IS NOT NULL),
  CONSTRAINT "case_deadline_warn_before_due" CHECK ("warn_at" IS NULL OR "warn_at" <= "due_at")
);

-- One open deadline of a type per subject.
CREATE UNIQUE INDEX "case_deadline_open_subject_idx"
  ON "case_deadline" ("tenant_id", "subject_type", "subject_id", "deadline_type_code") WHERE "status_code" IN ('open', 'missed');
-- The sweep (ADR-041 decision 3, P-13).
CREATE INDEX "case_deadline_warn_idx" ON "case_deadline" ("tenant_id", "warn_at") WHERE "status_code" = 'open' AND "warned_at" IS NULL;
CREATE INDEX "case_deadline_due_idx" ON "case_deadline" ("tenant_id", "due_at") WHERE "status_code" = 'open';
-- The queues.
CREATE INDEX "case_deadline_owner_idx" ON "case_deadline" ("tenant_id", "owner_role_code", "due_at") WHERE "status_code" IN ('open', 'missed');
CREATE INDEX "case_deadline_escalated_idx" ON "case_deadline" ("tenant_id", "escalated_to_role_code", "due_at") WHERE "status_code" = 'missed';

ALTER TABLE "case_deadline" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "case_deadline" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "case_deadline"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- A deadline is closed, never deleted.
REVOKE DELETE, TRUNCATE ON "case_deadline" FROM srs_app;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('case-deadline-type-code', 'Case Deadline Type', 'srs-internal',
   'A kind of case deadline the sweep acts on (ADR-039). Metadata: statutory, escalateToRoleCode, warnBeforeWorkingDays', true)
ON CONFLICT DO NOTHING;

-- restriction-statutory-release (ADR-040 2.1, ADR-041 decision 7): a
-- restricted person's regulator line is held; the DPO must release it, or
-- decide not to, by the exchange's statutory date. Escalation to
-- tenant-administrator is the product default (BL-612 to confirm).
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'restriction-statutory-release', 'Release a held regulator line by its statutory date', 10, NULL,
       '{"statutory": true, "escalateToRoleCode": "tenant-administrator", "warnBeforeWorkingDays": 2}'::jsonb
FROM "value_set" vs WHERE vs."set_code" = 'case-deadline-type-code'
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('case_deadline', 'deadline_type_code', 'case-deadline-type-code'),
  ('case_deadline', 'owner_role_code', 'srs-role-code'),
  ('case_deadline', 'escalated_to_role_code', 'srs-role-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;
