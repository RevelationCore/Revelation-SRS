-- Security and tenant isolation, service roles, document scanning, identity merge, adjustment governance, conferment authority.
-- Migrations 0001–0015 squashed on 2026-12-06 (BL-631).
-- Each original is headed with an "-- Originally NNNN_name.sql" line.

-- Originally 0001_security_and_tenant_isolation.sql

-- Security and tenant isolation (enterprise readiness plan, phase 1).
--
-- 1. Application database role (item 1.1, finding SEC-1).
--
-- Migrations run as the schema owner. Services connect as a login role that
-- inherits srs_app: not a superuser, not the owner, and without BYPASSRLS, so
-- row-level security applies to every query they make. OpenBao issues such
-- login roles in Kubernetes (infra/k8s/base/openbao.yaml); local compose
-- creates srs_api (infra/compose/init/02-app-role.sql).

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'srs_app') THEN
    CREATE ROLE srs_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public, documents TO srs_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, documents TO srs_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, documents TO srs_app;

-- Tables, sequences and schemas the owner creates later (core and module
-- migrations alike) are granted the same way.
ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO srs_app;
ALTER DEFAULT PRIVILEGES GRANT USAGE, SELECT ON SEQUENCES TO srs_app;
ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO srs_app;

-- The audit trail is append-only: the application may write and read it, never
-- change or remove it.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_record" FROM srs_app;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. No tenant context means no rows (item 1.2).
--
-- After SET LOCAL ends, a pooled connection keeps app.current_tenant_id as ''
-- rather than unset, so `current_setting(...)::uuid` raised "invalid input
-- syntax for type uuid" for any later query outside withTenantContext. That
-- surfaced as a 500 instead of an empty result. Every policy now reads the
-- setting through NULLIF, so a missing or cleared context matches nothing.
-- Superuser connections bypassed RLS, which is why this was never seen.

DO $$
DECLARE
  p          record;
  old_expr   constant text := '(current_setting(''app.current_tenant_id''::text, true))::uuid';
  new_expr   constant text := '(NULLIF(current_setting(''app.current_tenant_id''::text, true), ''''::text))::uuid';
  using_expr text;
  check_expr text;
BEGIN
  FOR p IN
    SELECT pol.polname, n.nspname, c.relname,
           pg_get_expr(pol.polqual, pol.polrelid)      AS qual,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS withcheck
    FROM pg_policy pol
    JOIN pg_class c     ON c.oid = pol.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'documents')
  LOOP
    using_expr := replace(p.qual, old_expr, new_expr);
    check_expr := replace(p.withcheck, old_expr, new_expr);
    IF using_expr IS DISTINCT FROM p.qual THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s)', p.polname, p.nspname, p.relname, using_expr);
    END IF;
    IF check_expr IS DISTINCT FROM p.withcheck THEN
      EXECUTE format('ALTER POLICY %I ON %I.%I WITH CHECK (%s)', p.polname, p.nspname, p.relname, check_expr);
    END IF;
  END LOOP;
END
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Row-level security on the remaining tenant tables (item 1.3).
--
-- Every table with a tenant_id now has RLS enabled and forced, with at least
-- one policy. apps/api/test/rls-coverage.int.test.ts fails on any that
-- does not.

-- Plain tenant data.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notification', 'communication_dispatch_log', 'demo_status', 'demo_load_checkpoint'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)$p$, t);
  END LOOP;
END
$$;

-- Templates: platform templates (tenant_id NULL) are readable by every
-- tenant; a tenant writes only its own.
ALTER TABLE "communication_template" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "communication_template" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_or_platform_visibility ON "communication_template";
CREATE POLICY tenant_or_platform_visibility ON "communication_template"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

-- The audit trail: a tenant's rows only in that tenant's context, and the
-- platform (NULL-tenant) chain only outside any tenant context, so no
-- tenant reads platform activity and platform work never lands in a tenant.
ALTER TABLE "audit_record" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_record" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "audit_record";
CREATE POLICY tenant_isolation ON "audit_record"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
DROP POLICY IF EXISTS platform_chain ON "audit_record";
CREATE POLICY platform_chain ON "audit_record"
  USING (tenant_id IS NULL AND NULLIF(current_setting('app.current_tenant_id', true), '') IS NULL);

-- These had RLS enabled but not forced.
ALTER TABLE "ukvi_engagement_evidence_snapshot" FORCE ROW LEVEL SECURITY;
ALTER TABLE "ukvi_sponsor_decision" FORCE ROW LEVEL SECURITY;

-- Originally 0002_ec_decision_roles.sql

-- 0002_ec_decision_roles
--
-- ADR-028 (BL-169, BL-171): exceptional-circumstances claims are run by an
-- `ec-case-officer` and decided by an `ec-decision-maker`, named after the
-- BP-04-005 actors. Roles are a value set (srs-role-code), so screens label
-- them and workflow rules can name them.

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('srs-role-code', 'ec-case-officer',   'EC case officer',   270),
  ('srs-role-code', 'ec-decision-maker', 'EC decision maker', 280)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

-- Originally 0003_wellbeing_service_role.sql

-- 0003_wellbeing_service_role
--
-- ADR-029 (BL-234): the wellbeing service authenticates to core as itself,
-- through a client bound to one tenant, and holds the role
-- `wellbeing-service` for its two hand-offs. Roles are a value set
-- (srs-role-code), so screens label it and workflow rules can name it.

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('srs-role-code', 'wellbeing-service', 'Wellbeing service (system)', 290)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

-- Originally 0004_retention_disposal_plan.sql

-- 0004_retention_disposal_plan
--
-- BL-327 (rest of BL-284): irreversible retention disposal needs two people.
-- A DPO prepares a plan from a dry run; a different person holding
-- retention:approve approves it; execution applies only that plan, refuses
-- if any person's eligibility has changed, and records a disposition with a
-- certificate reference for each person.

CREATE TABLE "retention_disposal_plan" (
  "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"        uuid NOT NULL REFERENCES "tenant"("id"),
  "status_code"      text NOT NULL DEFAULT 'prepared',
  "prepared_by"      text NOT NULL,
  "prepared_at"      timestamptz NOT NULL DEFAULT now(),
  "approved_by"      text,
  "approved_at"      timestamptz,
  "rejected_by"      text,
  "rejected_at"      timestamptz,
  "rejection_reason" text,
  "executed_by"      text,
  "executed_at"      timestamptz,
  -- SHA-256 of the sorted person IDs, so the approved plan is the one executed.
  "plan_hash"        text NOT NULL,
  CONSTRAINT "retention_disposal_plan_approver_differs" CHECK ("approved_by" IS NULL OR "approved_by" <> "prepared_by"),
  CONSTRAINT "retention_disposal_plan_rejecter_differs" CHECK ("rejected_by" IS NULL OR "rejected_by" <> "prepared_by")
);

CREATE TABLE "retention_disposal_plan_item" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"   uuid NOT NULL REFERENCES "tenant"("id"),
  "plan_id"     uuid NOT NULL REFERENCES "retention_disposal_plan"("id"),
  "person_id"   uuid NOT NULL REFERENCES "person"("id"),
  "action_code" text NOT NULL DEFAULT 'anonymised',
  UNIQUE ("plan_id", "person_id")
);

-- A disposition per person, not only per retention assignment: most people
-- are disposed of under the default rule and have no assignment.
ALTER TABLE "record_disposition" ALTER COLUMN "retention_assignment_id" DROP NOT NULL;
ALTER TABLE "record_disposition" ADD COLUMN "person_id" uuid REFERENCES "person"("id");
ALTER TABLE "record_disposition" ADD COLUMN "disposal_plan_id" uuid REFERENCES "retention_disposal_plan"("id");
ALTER TABLE "record_disposition" ADD COLUMN "certificate_ref" text;
CREATE UNIQUE INDEX "record_disposition_certificate_unique"
  ON "record_disposition" ("tenant_id", "certificate_ref") WHERE "certificate_ref" IS NOT NULL;

ALTER TABLE "retention_disposal_plan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "retention_disposal_plan" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "retention_disposal_plan"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

ALTER TABLE "retention_disposal_plan_item" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "retention_disposal_plan_item" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "retention_disposal_plan_item"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

GRANT SELECT, INSERT, UPDATE ON "retention_disposal_plan", "retention_disposal_plan_item" TO srs_app;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('retention-disposal-plan-status-code', 'Retention Disposal Plan Status', 'srs-internal', 'Where a two-person retention disposal plan is (BL-327)', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('retention-disposal-plan-status-code', 'prepared', 'Prepared',  10),
  ('retention-disposal-plan-status-code', 'approved', 'Approved',  20),
  ('retention-disposal-plan-status-code', 'rejected', 'Rejected',  30),
  ('retention-disposal-plan-status-code', 'executed', 'Executed',  40)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('retention_disposal_plan', 'status_code', 'retention-disposal-plan-status-code'),
  ('retention_disposal_plan_item', 'action_code', 'record-disposition-type-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0005_vle_connector_service_role.sql

-- 0005_vle_connector_service_role
--
-- ADR-032 (BL-364): the VLE connector authenticates to core as itself,
-- through a client bound to one tenant, and holds the role
-- `vle-connector-service` with three VLE-only permissions. Roles are a value
-- set (srs-role-code), so screens label it and workflow rules can name it.

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('srs-role-code', 'vle-connector-service', 'VLE connector (system)', 300)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

-- Originally 0006_document_scanning.sql

-- 0006_document_scanning
--
-- ADR-030 (BL-339): every upload is scanned before it is stored, and only
-- clean or system-generated documents are served. The scan is recorded on
-- the row. Rows stored before scanning existed claimed 'clean' from a no-op
-- scanner, which means nothing: they become 'pending-scan' (refused on
-- download) until the one-off rescan clears them. Award documents are
-- rendered by the server and become 'system-generated'.
--
-- Idempotent: core and wellbeing may share the documents schema.

ALTER TABLE documents."document" ADD COLUMN IF NOT EXISTS "scanned_at" timestamptz;
ALTER TABLE documents."document" ADD COLUMN IF NOT EXISTS "scan_engine" text;
ALTER TABLE documents."document" ADD COLUMN IF NOT EXISTS "scan_database_version" text;
ALTER TABLE documents."document" ADD COLUMN IF NOT EXISTS "scan_signature" text;

UPDATE documents."document" SET "status_code" = 'system-generated'
  WHERE "owner_service" = 'award-documents' AND "status_code" <> 'system-generated';
UPDATE documents."document" SET "status_code" = 'pending-scan'
  WHERE "status_code" = 'clean' AND "scanned_at" IS NULL AND "owner_service" <> 'award-documents';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_status_code_check') THEN
    ALTER TABLE documents."document" ADD CONSTRAINT "document_status_code_check"
      CHECK ("status_code" IN ('pending-scan', 'clean', 'infected', 'system-generated'));
  END IF;
END $$;

-- Originally 0007_identity_merge_governance.sql

-- 0007_identity_merge_governance
--
-- ADR-031 (BL-353, part of BL-289): an identity merge is the execution of a
-- recorded decision, taken by someone who did not prepare it, on a versioned
-- proposal it must match. Conflicting statutory identifiers block the merge
-- until each is resolved; the value not kept is kept as an alias.

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('srs-role-code', 'identity-resolution-officer', 'Identity resolution officer', 310)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

-- Who added each candidate, so they cannot decide the case.
ALTER TABLE "identity_resolution_candidate" ADD COLUMN IF NOT EXISTS "added_by" text;

-- The proposal a decision was taken on, and why.
ALTER TABLE "identity_resolution_decision" ADD COLUMN IF NOT EXISTS "proposal_id" uuid;
ALTER TABLE "identity_resolution_decision" ADD COLUMN IF NOT EXISTS "reason" text;

CREATE TABLE IF NOT EXISTS "identity_merge_proposal" (
  "id"                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"                   uuid        NOT NULL REFERENCES "tenant"("id"),
  "identity_resolution_case_id" uuid        NOT NULL REFERENCES "identity_resolution_case"("id"),
  "version"                     integer     NOT NULL,
  "survivor_person_id"          uuid        NOT NULL REFERENCES "person"("id"),
  "merged_person_id"            uuid        NOT NULL REFERENCES "person"("id"),
  -- For each one-per-person fact class (person-identity, regulatory-profile): 'survivor' | 'merged'.
  "fact_choices"                jsonb       NOT NULL DEFAULT '{}',
  -- For each conflicting statutory identifier class: { keep: 'survivor' | 'merged', reason }.
  "identifier_resolutions"      jsonb       NOT NULL DEFAULT '{}',
  "two_accounts_confirmed"      boolean     NOT NULL DEFAULT false,
  "proposed_by"                 text        NOT NULL,
  "proposed_at"                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "identity_merge_proposal_version_unique" UNIQUE ("identity_resolution_case_id", "version"),
  CONSTRAINT "identity_merge_proposal_two_people" CHECK ("survivor_person_id" <> "merged_person_id")
);

CREATE TABLE IF NOT EXISTS "person_identifier_alias" (
  "id"               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"        uuid        NOT NULL REFERENCES "tenant"("id"),
  "person_id"        uuid        NOT NULL REFERENCES "person"("id"),
  "identifier_class" text        NOT NULL,
  "value"            text        NOT NULL,
  "source_person_id" uuid        NOT NULL REFERENCES "person"("id"),
  "decision_id"      uuid        NOT NULL REFERENCES "identity_resolution_decision"("id"),
  "created_at"       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "person_identifier_alias_lookup" ON "person_identifier_alias" ("tenant_id", "identifier_class", "value");

ALTER TABLE "identity_merge_proposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "identity_merge_proposal" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "identity_merge_proposal"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

ALTER TABLE "person_identifier_alias" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "person_identifier_alias" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "person_identifier_alias"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

GRANT SELECT, INSERT ON "identity_merge_proposal", "person_identifier_alias" TO srs_app;

-- Which person's value a merge keeps, for a conflicting identifier (screens use it as a picklist).
INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('identity-merge-keep-code', 'Identity Merge: Value Kept', 'srs-internal', 'Whose value a merge keeps for a conflicting statutory identifier (ADR-031)', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('identity-merge-keep-code', 'survivor', 'The surviving record''s value', 10),
  ('identity-merge-keep-code', 'merged',   'The merged record''s value',    20)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('identity_merge_proposal', 'identifier_keep', 'identity-merge-keep-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0008_adjustment_provenance.sql

-- 0008_adjustment_provenance
--
-- ADR-033 (BL-377): every core adjustment records the authority it was
-- recorded under, and the database enforces it. Before this, a staff member
-- could record one with no case and no approval (D-44 F5). manual_proposal_id
-- gains its foreign key with the adjustment_proposal table (BL-378).

ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "provenance_code" text;
ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "manual_proposal_id" uuid;
ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "migration_batch_id" uuid;
ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "migration_source_reference" text;

-- Backfill (Alpha: only development and demo databases hold rows).
UPDATE "reasonable_adjustment" SET "provenance_code" = 'wellbeing-case'
  WHERE "provenance_code" IS NULL AND "source_case_id" IS NOT NULL;
UPDATE "reasonable_adjustment" SET "provenance_code" = 'migrated',
  "migration_batch_id" = '00000000-0000-4000-8000-000000000033', "migration_source_reference" = 'unknown'
  WHERE "provenance_code" IS NULL AND "actor_id" = 'migration-import';
UPDATE "reasonable_adjustment" SET "provenance_code" = 'legacy-direct' WHERE "provenance_code" IS NULL;

ALTER TABLE "reasonable_adjustment" ALTER COLUMN "provenance_code" SET NOT NULL;
ALTER TABLE "reasonable_adjustment" ADD CONSTRAINT "reasonable_adjustment_provenance_ck" CHECK (
  "provenance_code" IN ('wellbeing-case', 'manual-approved', 'migrated', 'legacy-direct')
  AND ("provenance_code" <> 'wellbeing-case' OR "source_case_id" IS NOT NULL)
  AND ("provenance_code" <> 'manual-approved' OR "manual_proposal_id" IS NOT NULL)
  AND ("provenance_code" <> 'migrated' OR ("migration_batch_id" IS NOT NULL AND "migration_source_reference" IS NOT NULL))
);

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('adjustment-provenance-code', 'Adjustment Provenance', 'srs-internal', 'The authority a core adjustment was recorded under (ADR-033)', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "active_to", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, v.active_to, NULL
FROM "value_set" vs,
(VALUES
  ('adjustment-provenance-code', 'wellbeing-case',  'Approved in a wellbeing case',            10, NULL::timestamptz),
  ('adjustment-provenance-code', 'manual-approved', 'Manual, approved by a second person',      20, NULL::timestamptz),
  ('adjustment-provenance-code', 'migrated',        'Migrated from the previous system',        30, NULL::timestamptz),
  -- Recorded before provenance existed; never valid for a new write.
  ('adjustment-provenance-code', 'legacy-direct',   'Recorded directly before 22 November 2026', 40, '2026-11-22T00:00:00Z'::timestamptz)
) AS v(set_code, code, display_label, sort_order, active_to)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('reasonable_adjustment', 'provenance_code', 'adjustment-provenance-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0009_adjustment_proposals.sql

-- 0009_adjustment_proposals
--
-- ADR-033 item 2 (BL-378): a core adjustment with no wellbeing case behind it
-- is a proposal until a second person approves it. Proposals live in their own
-- table, so no reader of reasonable_adjustment (mark service, board pack, exam
-- entries, dispatcher, portal) can see one before it is approved.
-- SME-6 (2026-11-23): adjustment:propose belongs to registry-administrator and
-- a narrow adjustment-proposer role, not wellbeing-advisor.

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('srs-role-code', 'adjustment-approver', 'Adjustment approver', 320),
  ('srs-role-code', 'adjustment-proposer', 'Adjustment proposer', 330)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS "adjustment_proposal" (
  "id"                    uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"             uuid         NOT NULL REFERENCES "tenant"("id"),
  "person_id"             uuid         NOT NULL REFERENCES "person"("id"),
  "enrolment_id"          uuid         NOT NULL,
  "adjustment_type_code"  text         NOT NULL,
  "scope_code"            text         NOT NULL,
  "amount_value"          numeric(8,2),
  "amount_unit_code"      text,
  "valid_from"            timestamptz  NOT NULL,
  "valid_to"              timestamptz,
  "manual_reason_code"    text         NOT NULL,
  -- Where the decision is held (a case number or file reference): an identifier, never narrative.
  "external_reference"    text         NOT NULL CHECK (char_length("external_reference") BETWEEN 1 AND 100),
  "status_code"           text         NOT NULL DEFAULT 'proposed' CHECK ("status_code" IN ('proposed', 'approved', 'rejected')),
  "proposed_by"           text         NOT NULL,
  "proposed_by_person_id" uuid,
  "proposed_at"           timestamptz  NOT NULL DEFAULT now(),
  "workflow_instance_id"  uuid,
  "decided_by"            text,
  "decided_by_person_id"  uuid,
  "decided_at"            timestamptz,
  "decision_reason"       text         CHECK ("decision_reason" IS NULL OR char_length("decision_reason") <= 500),
  "adjustment_id"         uuid,
  CONSTRAINT "adjustment_proposal_amount_ck" CHECK (("amount_value" IS NULL) = ("amount_unit_code" IS NULL)),
  CONSTRAINT "adjustment_proposal_valid_ck" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from"),
  CONSTRAINT "adjustment_proposal_decision_ck" CHECK (
    ("status_code" <> 'approved' OR ("adjustment_id" IS NOT NULL AND "decided_by" IS NOT NULL))
    AND ("status_code" <> 'rejected' OR ("decided_by" IS NOT NULL AND "decision_reason" IS NOT NULL))
  )
);
CREATE INDEX IF NOT EXISTS "adjustment_proposal_status_idx" ON "adjustment_proposal" ("tenant_id", "status_code", "proposed_at");
CREATE INDEX IF NOT EXISTS "adjustment_proposal_person_idx" ON "adjustment_proposal" ("tenant_id", "person_id");

ALTER TABLE "adjustment_proposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "adjustment_proposal" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "adjustment_proposal";
CREATE POLICY tenant_isolation ON "adjustment_proposal"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
GRANT SELECT, INSERT, UPDATE ON "adjustment_proposal" TO srs_app;

-- 0008 left this reference without its foreign key until the table existed.
ALTER TABLE "reasonable_adjustment" ADD CONSTRAINT "reasonable_adjustment_manual_proposal_fk"
  FOREIGN KEY ("manual_proposal_id") REFERENCES "adjustment_proposal"("id");

-- Value sets (P-16).
INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('adjustment-manual-reason-code', 'Manual Adjustment Reason', 'srs-internal', 'Why a core adjustment has no wellbeing case behind it (ADR-033)', true),
  ('adjustment-proposal-status-code', 'Adjustment Proposal Status', 'srs-internal', 'Where a manual adjustment proposal is (ADR-033)', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('adjustment-manual-reason-code', 'external-case-system', 'Decided in the disability service''s own case system', 10),
  ('adjustment-manual-reason-code', 'paper-record',         'A signed paper support plan',                       20),
  ('adjustment-manual-reason-code', 'prior-provider-plan',  'A plan from a previous or partner provider',         30),
  ('adjustment-manual-reason-code', 'migration-correction', 'Re-entering a legacy adjustment the migration could not express', 40),
  ('adjustment-proposal-status-code', 'proposed', 'Proposed', 10),
  ('adjustment-proposal-status-code', 'approved', 'Approved', 20),
  ('adjustment-proposal-status-code', 'rejected', 'Rejected', 30)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('adjustment_proposal', 'manual_reason_code', 'adjustment-manual-reason-code'),
  ('adjustment_proposal', 'status_code',        'adjustment-proposal-status-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- The manual path is off unless a tenant turns it on (ADR-033 item 4, SME-7).
WITH flag AS (
  INSERT INTO "feature_flag" ("flag_key", "display_name", "description", "owner_module_code", "status_code", "value_type_code", "default_variant_key", "created_by")
  VALUES ('adjustments.manual-proposals.enabled', 'Manual adjustment proposals',
    'When on, staff may propose a core adjustment with no wellbeing case, for a second person to approve. '
    'Leave off where the wellbeing module records every adjustment (ADR-033).',
    'adjustments', 'active', 'boolean', 'off', 'system')
  ON CONFLICT ("flag_key") DO NOTHING
  RETURNING "id"
)
INSERT INTO "feature_flag_variant" ("flag_id", "variant_key", "display_name", "value", "sort_order")
SELECT flag."id", v."variant_key", v."display_name", v."value"::jsonb, v."sort_order"
FROM flag, (VALUES ('off', 'Off', 'false', 10), ('on', 'On', 'true', 20)) AS v("variant_key", "display_name", "value", "sort_order")
ON CONFLICT ("flag_id", "variant_key") DO NOTHING;

-- The approval review (copies ec-determination).
INSERT INTO "workflow_definition" ("definition_code", "display_name", "owner_module_code", "status_code", "current_version_number", "description", "created_by")
VALUES ('adjustment-manual-approval', 'Manual adjustment approval', 'adjustments', 'active', 1,
  'A core adjustment proposed with no wellbeing case, approved or rejected by an adjustment approver who did not propose it.', 'system')
ON CONFLICT DO NOTHING;

INSERT INTO "workflow_definition_version" ("workflow_definition_id", "version_number", "status_code", "definition_json", "effective_from", "created_by")
SELECT wd."id", 1, 'active',
  jsonb_build_object('source', 'docs/decisions/ADR-033-authority-for-recording-a-core-adjustment.md', 'decisionStepKey', 'decide-manual-adjustment', 'decisionGatewayAuditTable', 'workflow_decision_audit'),
  '2026-11-23T00:00:00Z'::timestamptz, 'system'
FROM "workflow_definition" wd WHERE wd."definition_code" = 'adjustment-manual-approval'
ON CONFLICT ("workflow_definition_id", "version_number") DO NOTHING;

INSERT INTO "workflow_step" ("workflow_definition_version_id", "step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration")
SELECT wdv."id", s."step_key", s."step_type_code", s."display_name", s."owner_role_code", s."sort_order", s."configuration"::jsonb
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
JOIN (VALUES
  ('manual-adjustment-proposed', 'start',      'Manual adjustment proposed',   null,                  10, '{}'),
  ('decide-manual-adjustment',   'human-task', 'Decide the manual adjustment', 'adjustment-approver', 20, '{"assignmentRulesRequired": true}'),
  ('decision-gateway',           'decision',   'Manual adjustment gateway',    'adjustment-approver', 30, '{"auditTable": "workflow_decision_audit"}'),
  ('manual-adjustment-closed',   'end',        'Manual adjustment closed',     null,                  40, '{}')
) AS s("step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration") ON true
WHERE wd."definition_code" = 'adjustment-manual-approval' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "step_key") DO NOTHING;

INSERT INTO "workflow_decision_gateway" ("workflow_definition_version_id", "gateway_key", "display_name", "decision_type_code", "source_reference", "configuration")
SELECT wdv."id", 'G01', 'Approve the manual adjustment?', 'exclusive', 'bp-04-004', jsonb_build_object('policySource', 'Institutional reasonable adjustments policy')
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
WHERE wd."definition_code" = 'adjustment-manual-approval' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "gateway_key") DO NOTHING;

-- Originally 0010_adjustment_migration_release.sql

-- 0010_adjustment_migration_release
--
-- ADR-033 item 7, SME-8 (BL-379): migrated adjustments are live as decided
-- but are distributed only once a second person releases their batch,
-- reconciled against the legacy system's report. A release is recorded per
-- adjustment, so a repeat releases nothing even where every target is
-- 'not-used' and no distribution was created.

CREATE TABLE IF NOT EXISTS "adjustment_migration_release" (
  "tenant_id"                uuid        NOT NULL REFERENCES "tenant"("id"),
  "adjustment_id"            uuid        NOT NULL,
  "migration_batch_id"       uuid        NOT NULL,
  "reconciliation_reference" text        NOT NULL CHECK (char_length("reconciliation_reference") BETWEEN 1 AND 100),
  "released_by"              text        NOT NULL,
  "released_at"              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("tenant_id", "adjustment_id")
);
CREATE INDEX IF NOT EXISTS "adjustment_migration_release_batch_idx" ON "adjustment_migration_release" ("tenant_id", "migration_batch_id");
CREATE INDEX IF NOT EXISTS "reasonable_adjustment_migration_batch_idx" ON "reasonable_adjustment" ("tenant_id", "migration_batch_id") WHERE "migration_batch_id" IS NOT NULL;

ALTER TABLE "adjustment_migration_release" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "adjustment_migration_release" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "adjustment_migration_release";
CREATE POLICY tenant_isolation ON "adjustment_migration_release"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- Append-only: a release is never undone here; expiry withdraws an adjustment.
GRANT SELECT, INSERT ON "adjustment_migration_release" TO srs_app;

-- Originally 0011_adjustment_withdrawal_authority.sql

-- 0011_adjustment_withdrawal_authority
--
-- ADR-034 items 6 and 9 (BL-406): an adjustment ended early records the
-- authority that ended it and why, and the database enforces it. Before this,
-- POST /adjustments/:id/expire let one person end any adjustment with no
-- reason (BL-384). withdrawal_id gains its foreign key with the
-- adjustment_withdrawal table (BL-408). No backfill: versions ended by the old
-- route keep null columns and read as natural ends.

ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "withdrawal_authority_code" text;
ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "withdrawal_reason_code" text;
ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "withdrawal_id" uuid;
ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "withdrawal_enrolment_transition_id" uuid REFERENCES "enrolment_status_transition"("id");
ALTER TABLE "reasonable_adjustment" ADD COLUMN IF NOT EXISTS "replacement_adjustment_id" uuid;

ALTER TABLE "reasonable_adjustment" ADD CONSTRAINT "reasonable_adjustment_withdrawal_ck" CHECK (
  (("withdrawal_authority_code" IS NULL) = ("withdrawal_reason_code" IS NULL))
  AND ("withdrawal_authority_code" IS NOT NULL OR ("withdrawal_id" IS NULL AND "withdrawal_enrolment_transition_id" IS NULL AND "replacement_adjustment_id" IS NULL))
  AND ("withdrawal_authority_code" IS NULL OR "withdrawal_authority_code" IN ('wellbeing-case', 'approved-withdrawal', 'enrolment-ended'))
  AND ("withdrawal_authority_code" IS NULL OR "valid_to" IS NOT NULL)
  AND ("withdrawal_authority_code" IS DISTINCT FROM 'wellbeing-case' OR "provenance_code" = 'wellbeing-case')
  AND ("withdrawal_authority_code" IS DISTINCT FROM 'approved-withdrawal' OR ("withdrawal_id" IS NOT NULL AND "provenance_code" <> 'wellbeing-case'))
  AND ("withdrawal_authority_code" IS DISTINCT FROM 'enrolment-ended' OR ("withdrawal_enrolment_transition_id" IS NOT NULL AND "withdrawal_reason_code" = 'enrolment-ended'))
  AND ("withdrawal_reason_code" IS DISTINCT FROM 'enrolment-ended' OR "withdrawal_authority_code" = 'enrolment-ended')
  AND ("withdrawal_reason_code" IS DISTINCT FROM 'superseded' OR "replacement_adjustment_id" IS NOT NULL)
);

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('adjustment-withdrawal-reason-code', 'Adjustment Withdrawal Reason', 'srs-internal', 'Why a core adjustment ended before its end date (ADR-034)', false),
  ('adjustment-withdrawal-authority-code', 'Adjustment Withdrawal Authority', 'srs-internal', 'The authority that ended a core adjustment early (ADR-034)', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('adjustment-withdrawal-reason-code', 'student-request',   'The student asked to stop it',                 10),
  ('adjustment-withdrawal-reason-code', 'no-longer-needed',  'A review found it is no longer needed',        20),
  ('adjustment-withdrawal-reason-code', 'recorded-in-error', 'It should never have been recorded',           30),
  ('adjustment-withdrawal-reason-code', 'superseded',        'Replaced by another adjustment',               40),
  ('adjustment-withdrawal-reason-code', 'enrolment-ended',   'The enrolment it belongs to has ended',        50),
  ('adjustment-withdrawal-authority-code', 'wellbeing-case',      'Withdrawn through its wellbeing case',     10),
  ('adjustment-withdrawal-authority-code', 'approved-withdrawal', 'Withdrawn, approved by a second person',   20),
  ('adjustment-withdrawal-authority-code', 'enrolment-ended',     'Ended with the enrolment',                30)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('reasonable_adjustment', 'withdrawal_reason_code',    'adjustment-withdrawal-reason-code'),
  ('reasonable_adjustment', 'withdrawal_authority_code', 'adjustment-withdrawal-authority-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0012_adjustment_withdrawals.sql

-- 0012_adjustment_withdrawals
--
-- ADR-034 items 5 and 8 (BL-408): a manual, migrated or legacy adjustment is
-- withdrawn early only by a proposal that a second person approves. Until
-- then the adjustment is unchanged.

CREATE TABLE IF NOT EXISTS "adjustment_withdrawal" (
  "id"                        uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"                 uuid         NOT NULL REFERENCES "tenant"("id"),
  "adjustment_id"             uuid         NOT NULL,
  "person_id"                 uuid         NOT NULL REFERENCES "person"("id"),
  "withdrawal_reason_code"    text         NOT NULL CHECK ("withdrawal_reason_code" <> 'enrolment-ended'),
  "external_reference"        text         NOT NULL CHECK (char_length("external_reference") BETWEEN 1 AND 100),
  "replacement_adjustment_id" uuid,
  "status_code"               text         NOT NULL DEFAULT 'proposed' CHECK ("status_code" IN ('proposed', 'approved', 'rejected')),
  "proposed_by"               text         NOT NULL,
  "proposed_by_person_id"     uuid,
  "proposed_at"               timestamptz  NOT NULL DEFAULT now(),
  "workflow_instance_id"      uuid,
  "decided_by"                text,
  "decided_by_person_id"      uuid,
  "decided_at"                timestamptz,
  "decision_reason"           text         CHECK ("decision_reason" IS NULL OR char_length("decision_reason") <= 500),
  "withdrawn_at"              timestamptz,
  CONSTRAINT "adjustment_withdrawal_replacement_ck" CHECK (("withdrawal_reason_code" = 'superseded') = ("replacement_adjustment_id" IS NOT NULL)),
  CONSTRAINT "adjustment_withdrawal_decision_ck" CHECK (
    ("status_code" = 'proposed' OR "decided_by" IS NOT NULL)
    AND ("status_code" <> 'rejected' OR "decision_reason" IS NOT NULL)
    AND ("withdrawn_at" IS NULL OR "status_code" = 'approved')
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS "adjustment_withdrawal_one_open" ON "adjustment_withdrawal" ("tenant_id", "adjustment_id") WHERE "status_code" = 'proposed';
CREATE INDEX IF NOT EXISTS "adjustment_withdrawal_status_idx" ON "adjustment_withdrawal" ("tenant_id", "status_code", "proposed_at");
CREATE INDEX IF NOT EXISTS "adjustment_withdrawal_person_idx" ON "adjustment_withdrawal" ("tenant_id", "person_id");

ALTER TABLE "adjustment_withdrawal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "adjustment_withdrawal" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "adjustment_withdrawal";
CREATE POLICY tenant_isolation ON "adjustment_withdrawal"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
GRANT SELECT, INSERT, UPDATE ON "adjustment_withdrawal" TO srs_app;

-- 0011 left this reference without its foreign key until the table existed.
ALTER TABLE "reasonable_adjustment" ADD CONSTRAINT "reasonable_adjustment_withdrawal_fk"
  FOREIGN KEY ("withdrawal_id") REFERENCES "adjustment_withdrawal"("id");

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('adjustment_withdrawal', 'withdrawal_reason_code', 'adjustment-withdrawal-reason-code'),
  ('adjustment_withdrawal', 'status_code',            'adjustment-proposal-status-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- The approval review (copies adjustment-manual-approval).
INSERT INTO "workflow_definition" ("definition_code", "display_name", "owner_module_code", "status_code", "current_version_number", "description", "created_by")
VALUES ('adjustment-withdrawal-approval', 'Adjustment withdrawal approval', 'adjustments', 'active', 1,
  'An early withdrawal of a manual, migrated or legacy adjustment, approved or rejected by an adjustment approver who did not propose it.', 'system')
ON CONFLICT DO NOTHING;

INSERT INTO "workflow_definition_version" ("workflow_definition_id", "version_number", "status_code", "definition_json", "effective_from", "created_by")
SELECT wd."id", 1, 'active',
  jsonb_build_object('source', 'docs/decisions/ADR-034-authority-for-withdrawing-a-core-adjustment.md', 'decisionStepKey', 'decide-withdrawal', 'decisionGatewayAuditTable', 'workflow_decision_audit'),
  '2026-11-23T00:00:00Z'::timestamptz, 'system'
FROM "workflow_definition" wd WHERE wd."definition_code" = 'adjustment-withdrawal-approval'
ON CONFLICT ("workflow_definition_id", "version_number") DO NOTHING;

INSERT INTO "workflow_step" ("workflow_definition_version_id", "step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration")
SELECT wdv."id", s."step_key", s."step_type_code", s."display_name", s."owner_role_code", s."sort_order", s."configuration"::jsonb
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
JOIN (VALUES
  ('withdrawal-proposed', 'start',      'Withdrawal proposed',      null,                  10, '{}'),
  ('decide-withdrawal',   'human-task', 'Decide the withdrawal',    'adjustment-approver', 20, '{"assignmentRulesRequired": true}'),
  ('decision-gateway',    'decision',   'Withdrawal gateway',       'adjustment-approver', 30, '{"auditTable": "workflow_decision_audit"}'),
  ('withdrawal-closed',   'end',        'Withdrawal closed',        null,                  40, '{}')
) AS s("step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration") ON true
WHERE wd."definition_code" = 'adjustment-withdrawal-approval' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "step_key") DO NOTHING;

INSERT INTO "workflow_decision_gateway" ("workflow_definition_version_id", "gateway_key", "display_name", "decision_type_code", "source_reference", "configuration")
SELECT wdv."id", 'G01', 'Withdraw the adjustment?', 'exclusive', 'bp-04-004', jsonb_build_object('policySource', 'Institutional reasonable adjustments policy')
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
WHERE wd."definition_code" = 'adjustment-withdrawal-approval' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "gateway_key") DO NOTHING;

-- Originally 0013_identity_merge_execution.sql

-- 0013_identity_merge_execution
--
-- ADR-031 item 5 (BL-355): a merge decision moves current ownership to the
-- survivor, keeps history in place, and records every move so an unmerge can
-- reverse it (BL-359). Each move is a row of identity_merge_move.

CREATE TABLE IF NOT EXISTS "identity_merge" (
  "id"                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"                   uuid        NOT NULL REFERENCES "tenant"("id"),
  "identity_resolution_case_id" uuid        NOT NULL REFERENCES "identity_resolution_case"("id"),
  "decision_id"                 uuid        NOT NULL REFERENCES "identity_resolution_decision"("id"),
  "proposal_version"            integer     NOT NULL,
  "survivor_person_id"          uuid        NOT NULL REFERENCES "person"("id"),
  "merged_person_id"            uuid        NOT NULL REFERENCES "person"("id"),
  "effective_at"                timestamptz NOT NULL,
  "decided_by"                  text        NOT NULL,
  "unmerged_at"                 timestamptz,
  "unmerge_decision_id"         uuid,
  CONSTRAINT "identity_merge_two_people" CHECK ("survivor_person_id" <> "merged_person_id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "identity_merge_decision_unique" ON "identity_merge" ("decision_id");

CREATE TABLE IF NOT EXISTS "identity_merge_move" (
  "id"                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"         uuid        NOT NULL REFERENCES "tenant"("id"),
  "merge_id"          uuid        NOT NULL REFERENCES "identity_merge"("id"),
  "table_name"        text        NOT NULL,
  "column_name"       text        NOT NULL,
  -- The row's logical id (bitemporal tables) or primary key.
  "row_key"           text        NOT NULL,
  "mode"              text        NOT NULL CHECK ("mode" IN ('versioned-move', 'survivor-chooses', 'ledgered-move')),
  "from_person_id"    uuid        NOT NULL,
  "to_person_id"      uuid        NOT NULL,
  "closed_version_id" uuid,
  "new_version_id"    uuid
);
CREATE INDEX IF NOT EXISTS "identity_merge_move_merge_idx" ON "identity_merge_move" ("tenant_id", "merge_id");

ALTER TABLE "identity_redirect" ADD COLUMN IF NOT EXISTS "merge_id" uuid REFERENCES "identity_merge"("id");
ALTER TABLE "identity_redirect" ADD COLUMN IF NOT EXISTS "ended_at" timestamptz;
ALTER TABLE "identity_redirect" ADD COLUMN IF NOT EXISTS "ended_by_merge_id" uuid REFERENCES "identity_merge"("id");
CREATE INDEX IF NOT EXISTS "identity_redirect_current_idx" ON "identity_redirect" ("tenant_id", "old_person_id") WHERE "ended_at" IS NULL;

ALTER TABLE "identity_merge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "identity_merge" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "identity_merge";
CREATE POLICY tenant_isolation ON "identity_merge"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
ALTER TABLE "identity_merge_move" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "identity_merge_move" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "identity_merge_move";
CREATE POLICY tenant_isolation ON "identity_merge_move"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- Unmerge (BL-359) sets unmerged_at; moves are append-only.
GRANT SELECT, INSERT, UPDATE ON "identity_merge" TO srs_app;
GRANT SELECT, INSERT ON "identity_merge_move" TO srs_app;
GRANT UPDATE ON "identity_redirect" TO srs_app;

-- Originally 0014_identity_unmerge.sql

-- 0014_identity_unmerge
--
-- ADR-031 item 10 (BL-359): an unmerge is a governed case of its own. It is
-- prepared by one officer (who allocates any record created on the survivor
-- since the merge) and decided by another, and reverses the merge's
-- recorded moves.

CREATE TABLE IF NOT EXISTS "identity_unmerge_case" (
  "id"               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"        uuid        NOT NULL REFERENCES "tenant"("id"),
  "merge_id"         uuid        NOT NULL REFERENCES "identity_merge"("id"),
  "business_case_id" uuid        NOT NULL,
  "status_code"      text        NOT NULL DEFAULT 'open' CHECK ("status_code" IN ('open', 'proposed', 'unmerged', 'rejected')),
  "opened_by"        text        NOT NULL,
  "opened_at"        timestamptz NOT NULL DEFAULT now(),
  "proposal_version" integer     NOT NULL DEFAULT 0,
  -- { "<table>.<column>:<rowKey>": "survivor" | "restored" } for records created on the survivor after the merge.
  "allocations"      jsonb       NOT NULL DEFAULT '{}',
  "proposed_by"      text,
  "proposed_at"      timestamptz,
  "decided_by"       text,
  "decided_at"       timestamptz,
  "decision_reason"  text,
  CONSTRAINT "identity_unmerge_case_decided_ck" CHECK ("status_code" NOT IN ('unmerged', 'rejected') OR ("decided_by" IS NOT NULL AND "decision_reason" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "identity_unmerge_case_one_open" ON "identity_unmerge_case" ("tenant_id", "merge_id") WHERE "status_code" IN ('open', 'proposed');

ALTER TABLE "identity_unmerge_case" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "identity_unmerge_case" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "identity_unmerge_case";
CREATE POLICY tenant_isolation ON "identity_unmerge_case"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
GRANT SELECT, INSERT, UPDATE ON "identity_unmerge_case" TO srs_app;

-- What the merged person's status was, so an unmerge can restore it.
ALTER TABLE "identity_merge" ADD COLUMN IF NOT EXISTS "merged_person_status_code" text;

-- After an unmerge the same person may be merged again, so only a current
-- redirect is unique.
ALTER TABLE "identity_redirect" DROP CONSTRAINT IF EXISTS "identity_redirect_old_person_unique";
DROP INDEX IF EXISTS "identity_redirect_old_person_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "identity_redirect_old_person_current_unique" ON "identity_redirect" ("tenant_id", "old_person_id") WHERE "ended_at" IS NULL;

-- Unmerge removes the identifier aliases the merge created.
GRANT DELETE ON "person_identifier_alias" TO srs_app;

-- Originally 0015_conferment_authority.sql

-- 0015_conferment_authority
--
-- BP-06 pre-review G5 (BL-279): awards are conferred by a named academic
-- authority (a Registrar or Senate delegate), not by tenant administrators.
-- Which people hold the role is the institution's to say (adoption checklist).

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs, (VALUES ('srs-role-code', 'conferment-authority', 'Conferment authority', 340)) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;
