-- BL-653 (ADR-043): product (platform) workflow definitions, their versions,
-- steps, transitions, gateways and trigger rules, and platform flag
-- assignments, have tenant_id NULL and are shared by every tenant. Each
-- tenant may read them, but writes only its own rows. Before this, the
-- policies had USING and no WITH CHECK, so a tenant context could update a
-- platform row: one tenant's "Disable" switched a product workflow off for
-- every tenant. Workflow assignment rules also checked only their parent
-- definition, never their own tenant, so one tenant could read and write
-- another tenant's rules on a product workflow.
--
-- Platform rows are seeded by migrations, which run as the owner outside
-- any tenant context (and with BYPASSRLS in deployments).

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_definition";
CREATE POLICY tenant_or_platform_visibility ON "workflow_definition"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_definition_version";
CREATE POLICY tenant_or_platform_visibility ON "workflow_definition_version"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition" wd
    WHERE wd."id" = "workflow_definition_version"."workflow_definition_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition" wd
    WHERE wd."id" = "workflow_definition_version"."workflow_definition_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_step";
CREATE POLICY tenant_or_platform_visibility ON "workflow_step"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_step"."workflow_definition_version_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_step"."workflow_definition_version_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_transition";
CREATE POLICY tenant_or_platform_visibility ON "workflow_transition"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_transition"."workflow_definition_version_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_transition"."workflow_definition_version_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_decision_gateway";
CREATE POLICY tenant_or_platform_visibility ON "workflow_decision_gateway"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_decision_gateway"."workflow_definition_version_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_decision_gateway"."workflow_definition_version_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

-- A tenant's assignment rule may route a step of a product workflow (the
-- definition is platform) or of its own workflow; the rule itself is the
-- tenant's. Platform default rules (tenant_id NULL) are read-only.
DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_assignment_rule";
CREATE POLICY tenant_or_platform_visibility ON "workflow_assignment_rule"
  USING (
    ("workflow_assignment_rule"."tenant_id" IS NULL OR "workflow_assignment_rule"."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
    AND EXISTS (
      SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
      WHERE wdv."id" = "workflow_assignment_rule"."workflow_definition_version_id"
        AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (
    "workflow_assignment_rule"."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid
    AND EXISTS (
      SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
      WHERE wdv."id" = "workflow_assignment_rule"."workflow_definition_version_id"
        AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_trigger_rule";
CREATE POLICY tenant_or_platform_visibility ON "workflow_trigger_rule"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "feature_flag_assignment";
CREATE POLICY tenant_or_platform_visibility ON "feature_flag_assignment"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "feature_flag_evaluation_log";
CREATE POLICY tenant_or_platform_visibility ON "feature_flag_evaluation_log"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
