-- 0031_automated_outcome_gate
--
-- ADR-040 decision 4 (BL-603): an outcome set without a person deciding it
-- passes through one gate where it would take effect. A no-automated-decision
-- restriction refers it to a person (a governed review); a processing-paused
-- restriction holds it. Either way the proposed outcome is kept here, never
-- applied on its own: a held outcome becomes a review when the restriction
-- is lifted or its family released, because it may be stale.

CREATE TABLE "automated_outcome" (
  "id"                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"            uuid NOT NULL REFERENCES "tenant"("id"),
  "person_id"            uuid NOT NULL,
  -- The registered site (automated-outcome-register.ts), its family and kind.
  "site_code"            text NOT NULL,
  "family_code"          text NOT NULL,
  "subject_type"         text NOT NULL,
  "subject_id"           uuid NOT NULL,
  -- What the rule, calculation or timer would have done, and its trace.
  "proposed"             jsonb NOT NULL,
  -- held: processing paused; referred: waiting for its review to start;
  -- in-review; applied or rejected by the reviewer.
  "status_code"          text NOT NULL,
  "restriction_id"       uuid REFERENCES "processing_restriction"("id"),
  "decision_role_code"   text NOT NULL,
  "workflow_instance_id" uuid,
  "decided_by"           text,
  "decided_at"           timestamptz,
  "created_at"           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "automated_outcome_status" CHECK ("status_code" IN ('held', 'referred', 'in-review', 'applied', 'rejected')),
  CONSTRAINT "automated_outcome_decided" CHECK (("status_code" IN ('applied', 'rejected')) = ("decided_at" IS NOT NULL))
);

CREATE INDEX "automated_outcome_person_idx" ON "automated_outcome" ("tenant_id", "person_id") WHERE "status_code" IN ('held', 'referred');
CREATE INDEX "automated_outcome_open_idx" ON "automated_outcome" ("tenant_id", "status_code") WHERE "status_code" IN ('held', 'referred', 'in-review');

ALTER TABLE "automated_outcome" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "automated_outcome" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "automated_outcome"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
REVOKE DELETE, TRUNCATE ON "automated_outcome" FROM srs_app;

-- The review a referred or held outcome goes to (ADR-039 item 2: a governed review).
INSERT INTO "workflow_definition" ("definition_code", "display_name", "owner_module_code", "status_code", "current_version_number", "description", "created_by")
VALUES ('automated-outcome-review', 'Review of an automated outcome', 'privacy', 'active', 1,
  'A person decides an outcome a rule, calculation or timer would have set, because the student''s processing is restricted (UK GDPR Art. 18, 22; ADR-040 decision 4).', 'system')
ON CONFLICT DO NOTHING;

INSERT INTO "workflow_definition_version" ("workflow_definition_id", "version_number", "status_code", "definition_json", "effective_from", "created_by")
SELECT wd."id", 1, 'active', jsonb_build_object('decisionStepKey', 'decide-automated-outcome', 'decisionGatewayAuditTable', 'workflow_decision_audit'),
  '2026-11-30T00:00:00Z'::timestamptz, 'system'
FROM "workflow_definition" wd WHERE wd."definition_code" = 'automated-outcome-review'
ON CONFLICT ("workflow_definition_id", "version_number") DO NOTHING;

INSERT INTO "workflow_step" ("workflow_definition_version_id", "step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration")
SELECT wdv."id", s."step_key", s."step_type_code", s."display_name", s."owner_role_code", s."sort_order", s."configuration"::jsonb
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
JOIN (VALUES
  ('outcome-proposed', 'start', 'An automated outcome was proposed', null, 10, '{}'),
  ('decide-automated-outcome', 'human-task', 'Apply or reject the proposed outcome', null, 20, '{"assignmentRulesRequired": false}'),
  ('decision-gateway', 'decision', 'Automated outcome decision gateway', null, 30, '{"auditTable": "workflow_decision_audit"}'),
  ('review-closed', 'end', 'Automated outcome review closed', null, 40, '{}')
) AS s("step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration") ON true
WHERE wd."definition_code" = 'automated-outcome-review' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "step_key") DO NOTHING;

INSERT INTO "workflow_decision_gateway" ("workflow_definition_version_id", "gateway_key", "display_name", "decision_type_code", "source_reference", "configuration")
SELECT wdv."id", 'G01', 'Apply or reject the proposed outcome?', 'exclusive', 'packages/db/migrations/0031_automated_outcome_gate.sql',
  jsonb_build_object('ownerRole', 'The site''s decision role (automated-outcome-register.ts)', 'policySource', 'ADR-040 decision 4')
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
WHERE wd."definition_code" = 'automated-outcome-review' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "gateway_key") DO NOTHING;
