import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

/**
 * BL-653 (ADR-043): product workflow definitions and global flag definitions
 * are shared by every tenant, so no tenant may change them; each tenant
 * writes only its own workflow rows and assignments.
 * BL-654 (ADR-043 floor F1): the person who started a review cannot decide it
 * through the Task Inbox.
 */

let ctx: TestApp;
let productDefinitionId: string;

beforeAll(async () => {
  ctx = await startTestApp();
  const [row] = await ctx.db.execute(sql`SELECT id FROM workflow_definition WHERE tenant_id IS NULL AND status_code = 'active' ORDER BY definition_code LIMIT 1`) as unknown as Array<{ id: string }>;
  productDefinitionId = row!.id;
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const auth = (jwt: string) => ({ authorization: `Bearer ${jwt}` });

/** Run a statement as the application role inside a tenant context; rethrow the database error itself. */
async function asTenantApp(tenantId: string, statement: ReturnType<typeof sql>): Promise<void> {
  try {
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE srs_app`);
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
      await tx.execute(statement);
    });
  } catch (error) {
    throw (error as { cause?: unknown }).cause ?? error;
  }
}

describe('product workflow definitions are read-only to tenants (BL-653)', () => {
  it('refuses a tenant administrator disabling a product workflow, which stays active', async () => {
    const admin = await ctx.makeJwt({ sub: 'tenant-admin-653', roles: ['tenant-administrator'] });
    const res = await ctx.app.inject({
      method: 'PATCH', url: `/api/v1/workflow-definitions/${productDefinitionId}`, headers: auth(admin),
      payload: { statusCode: 'inactive' },
    });
    expect(res.statusCode, res.body).toBe(403);
    const [row] = await ctx.db.execute(sql`SELECT status_code FROM workflow_definition WHERE id = ${productDefinitionId}::uuid`) as unknown as Array<{ status_code: string }>;
    expect(row!.status_code).toBe('active');
  });

  it('a tenant can still change its own custom definition', async () => {
    const admin = await ctx.makeJwt({ sub: 'tenant-admin-653', roles: ['tenant-administrator'] });
    const created = await ctx.app.inject({
      method: 'POST', url: '/api/v1/workflow-definitions', headers: auth(admin),
      payload: { definitionCode: `own-653-${Date.now()}`, displayName: 'Own workflow' },
    });
    expect(created.statusCode).toBe(201);
    const { workflowDefinitionId } = created.json<{ workflowDefinitionId: string }>();
    const res = await ctx.app.inject({
      method: 'PATCH', url: `/api/v1/workflow-definitions/${workflowDefinitionId}`, headers: auth(admin),
      payload: { statusCode: 'inactive' },
    });
    expect(res.statusCode, res.body).toBe(204);
  });

  it('as the app role, a tenant context cannot update or insert platform rows, or write another tenant\'s rule', async () => {
    await expect(asTenantApp(ctx.tenantId, sql`UPDATE workflow_definition SET status_code = 'inactive' WHERE id = ${productDefinitionId}::uuid`)).rejects.toThrow(/row-level security/);
    await expect(asTenantApp(ctx.tenantId, sql`
      INSERT INTO workflow_definition (definition_code, display_name, owner_module_code, status_code)
      VALUES ('platform-forged', 'Forged', 'custom', 'active')`)).rejects.toThrow(/row-level security/);
    const [version] = await ctx.db.execute(sql`SELECT id FROM workflow_definition_version WHERE workflow_definition_id = ${productDefinitionId}::uuid LIMIT 1`) as unknown as Array<{ id: string }>;
    await expect(asTenantApp(ctx.tenantId, sql`UPDATE workflow_definition_version SET status_code = status_code WHERE id = ${version!.id}::uuid`)).rejects.toThrow(/row-level security/);
    await expect(asTenantApp(ctx.tenantId, sql`
      INSERT INTO workflow_assignment_rule (tenant_id, workflow_definition_version_id, step_key, rule_key, assignee_role_code)
      VALUES (${ctx.secondTenantId}::uuid, ${version!.id}::uuid, 'any', 'forged', 'dpo')`)).rejects.toThrow(/row-level security/);
    // Its own rule on a product workflow is allowed.
    await asTenantApp(ctx.tenantId, sql`
      INSERT INTO workflow_assignment_rule (tenant_id, workflow_definition_version_id, step_key, rule_key, assignee_role_code)
      VALUES (${ctx.tenantId}::uuid, ${version!.id}::uuid, 'any', 'own-653', 'dpo')`);
  });

  it('one tenant cannot read another tenant\'s assignment rules on a product workflow', async () => {
    const [version] = await ctx.db.execute(sql`SELECT id FROM workflow_definition_version WHERE workflow_definition_id = ${productDefinitionId}::uuid LIMIT 1`) as unknown as Array<{ id: string }>;
    await ctx.db.execute(sql`INSERT INTO workflow_assignment_rule (tenant_id, workflow_definition_version_id, step_key, rule_key, assignee_role_code)
      VALUES (${ctx.secondTenantId}::uuid, ${version!.id}::uuid, 'any', 'second-tenant-653', 'dpo')`);
    const seen = await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE srs_app`);
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${ctx.tenantId}, true)`);
      return await tx.execute(sql`SELECT count(*)::int AS n FROM workflow_assignment_rule WHERE rule_key = 'second-tenant-653'`) as unknown as Array<{ n: number }>;
    });
    expect(seen[0]!.n).toBe(0);
  });
});

describe('global flag definitions need feature-flag:govern (BL-653)', () => {
  it('a tenant administrator cannot create, change or retire a flag, but a platform administrator can', async () => {
    const tenantAdmin = await ctx.makeJwt({ sub: 'tenant-admin-653', roles: ['tenant-administrator'] });
    const platformAdmin = await ctx.makeJwt({ sub: 'platform-admin-653', roles: ['system-administrator'] });
    const body = {
      flagKey: `test.bl653.${Date.now()}`, displayName: 'BL-653 test flag', ownerModuleCode: 'core', defaultVariantKey: 'off',
      variants: [{ variantKey: 'off', displayName: 'Off', value: false }, { variantKey: 'on', displayName: 'On', value: true }],
    };

    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/feature-flags', headers: auth(tenantAdmin), payload: body })).statusCode).toBe(403);
    const created = await ctx.app.inject({ method: 'POST', url: '/api/v1/feature-flags', headers: auth(platformAdmin), payload: body });
    expect(created.statusCode, created.body).toBe(201);
    const { featureFlagId } = created.json<{ featureFlagId: string }>();

    expect((await ctx.app.inject({ method: 'PATCH', url: `/api/v1/feature-flags/${featureFlagId}`, headers: auth(tenantAdmin), payload: { defaultVariantKey: 'on' } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/feature-flags/${featureFlagId}/retirement`, headers: auth(tenantAdmin) })).statusCode).toBe(403);

    // The tenant still chooses how the flag applies to it.
    const assigned = await ctx.app.inject({ method: 'POST', url: `/api/v1/feature-flags/${featureFlagId}/assignments`, headers: auth(tenantAdmin), payload: { variantKey: 'on' } });
    expect(assigned.statusCode, assigned.body).toBe(201);
  });
});

describe('the person who started a review cannot decide it (BL-654)', () => {
  it('refuses Task Inbox completion by the starter, whatever their roles, and allows someone else', async () => {
    const admin = await ctx.makeJwt({ sub: 'builder-654', roles: ['tenant-administrator'] });
    const created = await ctx.app.inject({
      method: 'POST', url: '/api/v1/workflow-definitions', headers: auth(admin),
      payload: { definitionCode: `starter-654-${Date.now()}`, displayName: 'Starter check' },
    });
    const { workflowDefinitionId } = created.json<{ workflowDefinitionId: string }>();
    const version = await ctx.app.inject({
      method: 'POST', url: `/api/v1/workflow-definitions/${workflowDefinitionId}/versions`, headers: auth(admin),
      payload: { step: { displayName: 'Decide', assigneeRoleCode: 'registry-administrator', outcomeOptions: [{ code: 'approved', label: 'Approve' }, { code: 'rejected', label: 'Reject' }] } },
    });
    const { workflowDefinitionVersionId } = version.json<{ workflowDefinitionVersionId: string }>();
    await ctx.app.inject({ method: 'POST', url: `/api/v1/workflow-definition-versions/${workflowDefinitionVersionId}/publish`, headers: auth(admin) });
    const { definitionCode } = (await ctx.app.inject({ method: 'GET', url: `/api/v1/workflow-definitions/${workflowDefinitionId}`, headers: auth(admin) })).json<{ definitionCode: string }>();

    // The starter also holds the decider's role.
    const starter = await ctx.makeJwt({ sub: 'starter-654', roles: ['tenant-administrator', 'registry-administrator'] });
    const started = await ctx.app.inject({
      method: 'POST', url: '/api/v1/workflow-instances', headers: auth(starter),
      payload: { workflowDefinitionVersionId, workflowCode: definitionCode, subjectEntityType: 'student', task: { stepKey: 'review-and-decide' } },
    });
    expect(started.statusCode, started.body).toBe(201);
    const { workflowTaskId } = started.json<{ workflowTaskId: string }>();

    const own = await ctx.app.inject({ method: 'POST', url: `/api/v1/workflow-tasks/${workflowTaskId}/completion`, headers: auth(starter), payload: { decisionCode: 'approved' } });
    expect(own.statusCode).toBe(403);
    expect(own.json<{ detail?: string; title?: string }>().detail ?? own.body).toMatch(/started this review/);

    const other = await ctx.makeJwt({ sub: 'decider-654', roles: ['registry-administrator'] });
    const decided = await ctx.app.inject({ method: 'POST', url: `/api/v1/workflow-tasks/${workflowTaskId}/completion`, headers: auth(other), payload: { decisionCode: 'approved' } });
    expect(decided.statusCode, decided.body).toBe(204);
  });
});
