import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;

/** SME-45 (BL-555): an in-scope declaration, which every provisioned tenant needs. */
const ENGLISH_OFS = {
  nationCode: 'england', ofsRegistrationCategoryCode: 'approved-fee-cap', providerTypeCode: 'university',
  franchisedOrSubcontractedProvision: false, apprenticeshipProvision: false, secondRegulatorProvision: false,
};

beforeAll(async () => {
  ctx = await startTestApp();
}, 120_000);

afterAll(async () => {
  await ctx?.teardown();
});

describe('Tenant provisioning', () => {
  it('allows a system administrator to create, list, read, and update tenants', async () => {
    const jwt = await ctx.makeJwt({ roles: ['system-administrator'] });

    const create = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/tenants',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        code: 'STAGE5',
        name: 'Stage 5 University',
        configuration: { defaultTimezone: 'Europe/London' },
        declaration: ENGLISH_OFS,
      },
    });
    expect(create.statusCode).toBe(201);
    const tenantId = create.json<{ tenantId: string }>().tenantId;

    const list = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/tenants',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<Array<{ tenantId: string; code: string }>>())
      .toContainEqual(expect.objectContaining({ tenantId, code: 'STAGE5' }));

    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/tenants/${tenantId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        name: 'Stage 5 University Updated',
        active: false,
        configuration: { defaultTimezone: 'Europe/London', ukprn: '10099999' },
      },
    });
    expect(patch.statusCode).toBe(204);

    const get = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${tenantId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(get.statusCode).toBe(200);
    expect(get.json<{ name: string; active: boolean; configuration: Record<string, unknown> }>())
      .toMatchObject({
        name: 'Stage 5 University Updated',
        active: false,
        configuration: { ukprn: '10099999' },
      });
  });

  it('does not allow tenant administrators to provision tenants', async () => {
    const jwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/tenants',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { code: 'NOPE', name: 'Nope University', declaration: ENGLISH_OFS },
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses a new tenant whose configuration has settings the system does not have (BL-632)', async () => {
    const jwt = await ctx.makeJwt({ roles: ['system-administrator'] });
    const res = await ctx.app.inject({
      method: 'POST', url: '/api/v1/tenants', headers: { authorization: `Bearer ${jwt}` },
      payload: { code: 'BADCFG', name: 'Bad Config University', configuration: { timezone: 'Europe/London' }, declaration: ENGLISH_OFS },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ errors: [{ field: 'timezone', message: 'Not a setting this system has' }] });
  });
});

describe('The Beta scope guard on provisioning a production tenant (BL-555: SME-45, SME-56, SME-57)', () => {
  const provision = async (code: string, declaration?: Record<string, unknown>) => ctx.app.inject({
    method: 'POST', url: '/api/v1/tenants',
    headers: { authorization: `Bearer ${await ctx.makeJwt({ sub: 'platform-operator', roles: ['system-administrator'] })}` },
    payload: { code, name: `${code} University`, ...(declaration ? { declaration } : {}) },
  });
  const fields = (res: { json: <T>() => T }) => res.json<{ errors: Array<{ field: string }> }>().errors.map((e) => e.field).sort();
  const tenantCount = async (code: string) => (await ctx.db.execute(sql`SELECT 1 FROM tenant WHERE code = ${code}`) as unknown as unknown[]).length;

  it('refuses to provision without the declaration', async () => {
    const res = await provision('NODECL');
    expect(res.statusCode).toBe(400);
    expect(await tenantCount('NODECL')).toBe(0);
  });

  it('provisions an English OfS-registered provider and keeps the declaration, with its locations', async () => {
    const res = await provision('INSCOPE', { ...ENGLISH_OFS, teachingLocationsOutsideNation: [{ name: 'Cardiff campus', nationCode: 'wales' }] });
    expect(res.statusCode, res.body).toBe(201);
    const tenantId = res.json<{ tenantId: string }>().tenantId;
    const list = await ctx.app.inject({
      method: 'GET', url: `/api/v1/tenants/${tenantId}/jurisdiction-declarations`,
      headers: { authorization: `Bearer ${await ctx.makeJwt({ roles: ['system-administrator'] })}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual([expect.objectContaining({
      nationCode: 'england', ofsRegistrationCategoryCode: 'approved-fee-cap', declaredBy: 'platform-operator',
      teachingLocationsOutsideNation: [{ name: 'Cardiff campus', nationCode: 'wales' }], productOwnerDecisionRef: null,
    })]);
  });

  it('refuses another nation and second-regulator provision, even with a product-owner decision', async () => {
    const res = await provision('SCOT', { ...ENGLISH_OFS, nationCode: 'scotland', secondRegulatorProvision: true, productOwnerDecisionRef: 'PO-2026-01' });
    expect(res.statusCode).toBe(422);
    expect(fields(res)).toEqual(['declaration.nationCode', 'declaration.secondRegulatorProvision']);
    expect(res.json<{ detail: string }>().detail).toMatch(/Scotland is not supported for a production tenant/);
    expect(await tenantCount('SCOT')).toBe(0);
  });

  it('refuses each exclusion within England unless a product-owner decision is recorded', async () => {
    const outOfScope = { ...ENGLISH_OFS, ofsRegistrationCategoryCode: 'not-registered', providerTypeCode: 'further-education-college', franchisedOrSubcontractedProvision: true, apprenticeshipProvision: true };
    const refused = await provision('FEC', outOfScope);
    expect(refused.statusCode).toBe(422);
    expect(fields(refused)).toEqual(['declaration.apprenticeshipProvision', 'declaration.franchisedOrSubcontractedProvision', 'declaration.ofsRegistrationCategoryCode', 'declaration.providerTypeCode']);
    expect(await tenantCount('FEC')).toBe(0);

    const decided = await provision('FEC', { ...outOfScope, productOwnerDecisionRef: 'PO-2026-01' });
    expect(decided.statusCode, decided.body).toBe(201);
  });

  it('treats a partner outside the nation as franchised provision, and checks the places are outside it', async () => {
    const res = await provision('PARTNER', { ...ENGLISH_OFS, partnersOutsideNation: [{ name: 'Glasgow partner', nationCode: 'scotland' }], teachingLocationsOutsideNation: [{ name: 'Leeds', nationCode: 'england' }] });
    expect(res.statusCode).toBe(422);
    expect(fields(res)).toEqual(['declaration.franchisedOrSubcontractedProvision', 'declaration.teachingLocationsOutsideNation.0.nationCode']);
  });

  it('the database refuses an out-of-scope declaration, and the app cannot change one', async () => {
    const res = await provision('DBGUARD', ENGLISH_OFS);
    const tenantId = res.json<{ tenantId: string }>().tenantId;
    const insert = (nation: string) => ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
      await tx.execute(sql`INSERT INTO tenant_jurisdiction_declaration (tenant_id, nation_code, ofs_registration_category_code, provider_type_code, franchised_or_subcontracted_provision, apprenticeship_provision, second_regulator_provision, declared_by)
        VALUES (${tenantId}::uuid, ${nation}, 'approved', 'university', false, false, false, 'x')`);
    });
    await expect(insert('wales')).rejects.toThrow();
    await expect(ctx.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE srs_app`);
      await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
      await tx.execute(sql`UPDATE tenant_jurisdiction_declaration SET nation_code = 'england' WHERE tenant_id = ${tenantId}::uuid`);
    })).rejects.toThrow();
  });
});

describe('Tenant configuration (BL-632: the settings catalogue)', () => {
  const call = async (method: 'GET' | 'PATCH' | 'PUT', url: string, payload?: unknown) => ctx.app.inject({
    method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${await ctx.makeJwt({ sub: 'settings-admin', roles: ['tenant-administrator'] })}` },
    ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
  });

  it('merges catalogued settings, keeping the ones not named, and reads them back', async () => {
    expect((await call('PATCH', '/tenant/configuration', { access: { graceDays: { withdrawn: 45 } }, registrationTermsVersion: '2027.1' })).statusCode).toBe(200);
    const patch = await call('PATCH', '/tenant/configuration', { access: { afterCaseClosedDays: 20 } });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json()).toMatchObject({ access: { graceDays: { withdrawn: 45 }, afterCaseClosedDays: 20 }, registrationTermsVersion: '2027.1' });
    expect((await call('GET', '/tenant/configuration')).json()).toMatchObject({ access: { graceDays: { withdrawn: 45 }, afterCaseClosedDays: 20 } });
  });

  it('refuses unknown settings and wrong types, listing every problem, and saves nothing', async () => {
    const res = await call('PATCH', '/tenant/configuration', {
      registrationWindowMode: 'academic-period',
      access: { graceDays: { withdrawn: -1, expelled: 10 } },
      calendar: { division: 'wales' },
      statusCase: 'strict',
      privacy: { aggregate: { minimumCellSize: 2.5 } },
    });
    expect(res.statusCode).toBe(422);
    const fields = res.json<{ errors: Array<{ field: string }> }>().errors.map((e) => e.field).sort();
    expect(fields).toEqual(['access.graceDays.expelled', 'access.graceDays.withdrawn', 'calendar.division', 'privacy.aggregate.minimumCellSize', 'registrationWindowMode', 'statusCase']);
    expect(res.json<{ detail: string }>().detail).toMatch(/access.graceDays.withdrawn: Must be a whole number from 0 to 3660 \(days\)/);
    expect((await call('GET', '/tenant/configuration')).json()).not.toHaveProperty('registrationWindowMode');
  });

  it('null puts a setting back to the product default', async () => {
    await call('PATCH', '/tenant/configuration', { timetabling: { staleAfterHours: 24 } });
    const res = await call('PATCH', '/tenant/configuration', { timetabling: { staleAfterHours: null } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).not.toHaveProperty('timetabling');
  });

  it('sets a whole section at once: named settings take the value, the rest return to the default', async () => {
    await call('PATCH', '/tenant/configuration', { clearing: { verbalOfferHours: 72 } });
    const opensAt = '2027-07-01T08:00:00.000Z';
    const res = await call('PUT', '/tenant/configuration/sections/admissions', { values: { 'clearing.opensAt': opensAt, 'clearing.closesAt': '2027-09-30T17:00:00.000Z' } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ clearing: Record<string, unknown> }>().clearing).toEqual({ opensAt, closesAt: '2027-09-30T17:00:00.000Z' });
    expect((await call('PUT', '/tenant/configuration/sections/admissions', { values: { 'access.graceDays.withdrawn': 5 } })).statusCode).toBe(422);
    expect((await call('PUT', '/tenant/configuration/sections/admissions', { values: { 'clearing.opensAt': opensAt, 'clearing.closesAt': '2027-06-01T00:00:00.000Z' } })).statusCode).toBe(422);
    expect((await call('PUT', '/tenant/configuration/sections/no-such-section', { values: {} })).statusCode).toBe(400);
  });

  it('audits each changed setting with its value before and after', async () => {
    await call('PATCH', '/tenant/configuration', { ucas: { reconciliation: { workingDays: 3 } } });
    await call('PATCH', '/tenant/configuration', { ucas: { reconciliation: { workingDays: 5 } } });
    const rows = await ctx.db.execute(sql`SELECT field_name, before_value, after_value, actor_id FROM audit_record
      WHERE entity_type = 'tenant_configuration' AND field_name = 'ucas.reconciliation.workingDays' ORDER BY occurred_at`) as unknown as Array<Record<string, unknown>>;
    expect(rows.slice(-2)).toEqual([
      { field_name: 'ucas.reconciliation.workingDays', before_value: null, after_value: 3, actor_id: 'settings-admin' },
      { field_name: 'ucas.reconciliation.workingDays', before_value: 3, after_value: 5, actor_id: 'settings-admin' },
    ]);
  });

  it('describes every setting, the value in force and where it comes from', async () => {
    await ctx.db.execute(sql`UPDATE tenant SET configuration = configuration || '{"legacyKey": 1}'::jsonb WHERE id = ${ctx.tenantId}::uuid`);
    await call('PATCH', '/tenant/configuration', { statusCase: { retrospectiveLimitDays: 45 } });
    const res = await call('GET', '/tenant/configuration/catalogue');
    expect(res.statusCode).toBe(200);
    type Entry = { key: string; value: unknown; source: string; purpose: string; effect: string; consequence: string; owner: string; lastChange: { changedBy: string } | null; type: { kind: string; options?: unknown[] } };
    const body = res.json<{ sections: Array<{ code: string }>; settings: Entry[]; unrecognised: string[] }>();
    const byKey = new Map(body.settings.map((s) => [s.key, s]));
    expect(byKey.get('statusCase.retrospectiveLimitDays')).toMatchObject({ value: 45, source: 'institution', checklistItem: 'A-81' });
    expect(byKey.get('statusCase.retrospectiveLimitDays')?.lastChange?.changedBy).toEqual(expect.any(String) as string);
    expect(byKey.get('statusCase.futureLimitDays')).toMatchObject({ lastChange: null });
    expect(byKey.get('clearing.programmeIds')).toMatchObject({ type: { kind: 'id-list' } });
    expect(Array.isArray(byKey.get('clearing.programmeIds')?.type.options)).toBe(true);
    expect(byKey.get('statusCase.futureLimitDays')).toMatchObject({ value: 366, source: 'product-default' });
    expect(byKey.get('ukprn')).toMatchObject({ value: null, source: 'not-set' });
    expect(body.settings.every((s) => s.purpose && s.effect && s.consequence && s.owner)).toBe(true);
    expect(body.unrecognised).toContain('legacyKey');
    await call('PATCH', '/tenant/configuration', { statusCase: null });
  });

  it('refuses values the BL-650 review ruled out: CAS check off, UCAS simulator on a live site, no notice', async () => {
    const cas = await call('PATCH', '/tenant/configuration', { cas: { approverMustDiffer: false } });
    expect(cas.statusCode).toBe(422);
    expect(cas.json()).toMatchObject({ errors: [{ field: 'cas.approverMustDiffer' }] });
    expect((await call('PATCH', '/tenant/configuration', { cas: { approverMustDiffer: true } })).statusCode).toBe(200);
    expect((await call('PATCH', '/tenant/configuration', { ucas: { outbound: { transport: 'simulator' } } })).statusCode).toBe(422);
    expect((await call('PATCH', '/tenant/configuration', { nonRegistrationMinContactAttempts: 0 })).statusCode).toBe(422);
    await call('PATCH', '/tenant/configuration', { cas: null });
  });

  it('only a tenant administrator may change settings', async () => {
    const registry = await ctx.makeJwt({ roles: ['registry-administrator'] });
    const res = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/tenant/configuration', headers: { authorization: `Bearer ${registry}` }, payload: { ukprn: '10000002' } });
    expect(res.statusCode).toBe(403);
  });
});

describe('Academic rules', () => {
  let programmeId: string;
  let academicRuleId: string;

  beforeAll(async () => {
    const jwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    const programme = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/programmes',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        code: 'RULES-BSC',
        title: 'BSc Rule Management',
        modeOfStudyCode: 'full-time',
      },
    });
    expect(programme.statusCode).toBe(201);
    programmeId = programme.json<{ programmeId: string }>().programmeId;
  });

  it('creates, lists, and reads tenant academic rules', async () => {
    const jwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    const create = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/academic-rules',
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        programmeId,
        ruleTypeCode: 'pass-mark',
        ruleKey: 'undergraduate-default',
        ruleValue: { mark: 40 },
        description: 'Default undergraduate pass mark',
        appliesToLevel: 4,
        // Before the 1 September change below, whatever today's date is.
        validFrom: '2026-08-01T00:00:00.000Z',
      },
    });
    expect(create.statusCode).toBe(201);
    academicRuleId = create.json<{ academicRuleId: string }>().academicRuleId;

    const list = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/academic-rules?ruleTypeCode=pass-mark',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<Array<{ academicRuleId: string; ruleValue: Record<string, unknown> }>>())
      .toContainEqual(expect.objectContaining({ academicRuleId, ruleValue: { mark: 40 } }));

    const get = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/academic-rules/${academicRuleId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(get.statusCode).toBe(200);
    expect(get.json<{ programmeId: string; ruleKey: string }>())
      .toMatchObject({ programmeId, ruleKey: 'undergraduate-default' });
  });

  it('updates academic rules bitemporally and exposes history', async () => {
    const jwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/academic-rules/${academicRuleId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        ruleValue: { mark: 45 },
        description: 'Raised pass mark for this programme',
        validFrom: '2026-09-01T00:00:00.000Z',
      },
    });
    expect(patch.statusCode).toBe(204);

    const history = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/academic-rules/${academicRuleId}/history`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(history.statusCode).toBe(200);
    expect(history.json<Array<{ ruleValue: Record<string, unknown>; recordedUntil: string | null }>>())
      .toMatchObject([
        { ruleValue: { mark: 40 } },
        { ruleValue: { mark: 45 }, recordedUntil: null },
      ]);
  });

  it('rejects an academic rule change dated on or before the current version began', async () => {
    const jwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/academic-rules/${academicRuleId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { ruleValue: { mark: 50 }, validFrom: '2026-08-15T00:00:00.000Z' },
    });
    expect(patch.statusCode).toBe(422);
  });

  it('does not expose academic rules to a different tenant', async () => {
    const otherTenantJwt = await ctx.makeJwt({
      tenantId: ctx.secondTenantId,
      roles: ['tenant-administrator'],
    });

    const get = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/academic-rules/${academicRuleId}`,
      headers: { authorization: `Bearer ${otherTenantJwt}` },
    });
    expect(get.statusCode).toBe(404);

    const list = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/academic-rules',
      headers: { authorization: `Bearer ${otherTenantJwt}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<Array<{ academicRuleId: string }>>())
      .not.toContainEqual(expect.objectContaining({ academicRuleId }));
  });
});
