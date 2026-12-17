-- SME-16 (BL-467): a new or changed academic rule is a proposal until a
-- holder of rule:approve who did not write it approves it. The rule table is
-- written only on approval, so calculations, packs and citations only ever
-- read approved rules. rules.changeApproval = none (demo, development and
-- test only) writes the rule at once, as before.
CREATE TABLE "academic_rule_proposal" (
  "id"               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"        uuid        NOT NULL REFERENCES "tenant"("id"),
  "change_kind_code" text        NOT NULL,
  "academic_rule_id" uuid,
  "proposed_value"   jsonb       NOT NULL,
  "proposed_by"      text        NOT NULL,
  "proposed_at"      timestamptz NOT NULL DEFAULT now(),
  "status_code"      text        NOT NULL DEFAULT 'proposed',
  "decided_by"       text,
  "decided_at"       timestamptz,
  "decision_note"    text,
  "applied_rule_id"  uuid,
  CONSTRAINT "academic_rule_proposal_kind_ck" CHECK ("change_kind_code" IN ('create', 'update')),
  CONSTRAINT "academic_rule_proposal_target_ck" CHECK (("change_kind_code" = 'create') = ("academic_rule_id" IS NULL)),
  CONSTRAINT "academic_rule_proposal_status_ck" CHECK ("status_code" IN ('proposed', 'approved', 'rejected')),
  -- The separation the decision asks for, held by the database as well.
  CONSTRAINT "academic_rule_proposal_second_person_ck" CHECK ("decided_by" IS NULL OR "decided_by" <> "proposed_by")
);
CREATE INDEX "academic_rule_proposal_open_idx" ON "academic_rule_proposal" ("tenant_id") WHERE "status_code" = 'proposed';

ALTER TABLE "academic_rule_proposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "academic_rule_proposal" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "academic_rule_proposal"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- A proposal is kept, decided or not; it is never deleted.
REVOKE DELETE, TRUNCATE ON "academic_rule_proposal" FROM srs_app;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('academic-rule-proposal-status-code', 'Academic Rule Proposal Status', 'srs-internal', 'Where a proposed academic rule change is in its second-person approval (SME-16)', false)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES ('proposed', 'Awaiting approval', 10), ('approved', 'Approved', 20), ('rejected', 'Rejected', 30)) AS v(code, display_label, sort_order)
WHERE vs."set_code" = 'academic-rule-proposal-status-code'
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('academic_rule_proposal', 'status_code', 'academic-rule-proposal-status-code', NULL)
ON CONFLICT DO NOTHING;

-- The role that approves, held by nobody until the institution assigns it (A-75).
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", 'rules-approver', 'Rules approver', 380
FROM "value_set" vs WHERE vs."set_code" = 'srs-role-code'
ON CONFLICT DO NOTHING;
