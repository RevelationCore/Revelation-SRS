/**
 * BL-399 (SME-7, ADR-033): GET /tenant/readiness fails a tenant with no route
 * to record an approved adjustment: neither an enabled wellbeing hand-off
 * registration nor manual proposals turned on. The wellbeing evidence is
 * graded none, declared (registered, nothing through it yet) or exercised.
 */
import { WELLBEING_ADJUSTMENT_CONTRACT_ID } from '@revelation-srs/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { TenantReadinessService } from '../src/platform/tenant-readiness/readiness-service.js';

import { recordApprovedAdjustment } from './helpers/adjustments.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

type Check = { status: string; manualProposalsEnabled: boolean; wellbeing: { evidence: string; registrationId: string | null; lastSuccessfulExchangeAt: string | null }; detail: string };

let ctx: TestApp;
let adminJwt: string;
const auth = (jwt: string) => ({ authorization: `Bearer ${jwt}` });

beforeAll(async () => {
  ctx = await startTestApp();
  adminJwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

async function readiness(): Promise<{ ready: boolean; check: Check }> {
  const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/tenant/readiness', headers: auth(adminJwt) });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json<{ ready: boolean; checks: Check[] }>();
  return { ready: body.ready, check: body.checks[0]! };
}

async function setManualPath(on: boolean): Promise<void> {
  const flags = (await ctx.app.inject({ method: 'GET', url: '/api/v1/feature-flags', headers: auth(adminJwt) })).json<Array<{ flagKey: string; featureFlagId: string }>>();
  const flag = flags.find((f) => f.flagKey === 'adjustments.manual-proposals.enabled')!;
  await ctx.db.execute(sql`UPDATE feature_flag_assignment SET active_to = now() - interval '1 millisecond'
    WHERE flag_id = ${flag.featureFlagId}::uuid AND tenant_id = ${ctx.tenantId}::uuid AND (active_to IS NULL OR active_to > now())`);
  const res = await ctx.app.inject({
    method: 'POST', url: `/api/v1/feature-flags/${flag.featureFlagId}/assignments`, headers: auth(adminJwt),
    payload: { variantKey: on ? 'on' : 'off', activeFrom: new Date(Date.now() - 1000).toISOString() },
  });
  expect(res.statusCode, res.body).toBe(201);
}

async function register(tenantId = ctx.tenantId, enable = true): Promise<string> {
  const jwt = await ctx.makeJwt({ roles: ['tenant-administrator'], tenantId });
  const res = await ctx.app.inject({
    method: 'POST', url: '/api/v1/integration-registrations', headers: auth(jwt),
    payload: { contractId: WELLBEING_ADJUSTMENT_CONTRACT_ID, transportCode: 'manual-api', endpointSafetyClass: 'simulator', liveTrafficApproved: false, replaySupported: false },
  });
  expect(res.statusCode, res.body).toBe(201);
  const { registrationId } = res.json<{ registrationId: string }>();
  if (enable) {
    const en = await ctx.app.inject({ method: 'POST', url: `/api/v1/integration-registrations/${registrationId}/enable`, headers: auth(jwt) });
    expect(en.statusCode, en.body).toBe(200);
  }
  return registrationId;
}

async function enrolledStudent(): Promise<{ personId: string; enrolmentId: string }> {
  const registryJwt = await ctx.makeJwt({ roles: ['registry-administrator'] });
  const s = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers: auth(registryJwt), payload: { legalFirstName: 'Ready', legalFamilyName: 'Check' } });
  expect(s.statusCode, s.body).toBe(201);
  const personId = s.json<{ personId: string }>().personId;
  const e = await ctx.app.inject({
    method: 'POST', url: '/api/v1/enrolments', headers: auth(registryJwt),
    payload: { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20' },
  });
  expect(e.statusCode, e.body).toBe(201);
  return { personId, enrolmentId: e.json<{ enrolmentId: string }>().enrolmentId };
}

const adjustment = (enrolmentId: string) => ({ enrolmentId, adjustmentTypeCode: 'extra-time', scopeCode: 'exam', validFrom: '2027-09-01T00:00:00.000Z' });

describe('GET /tenant/readiness: a route to record adjustments (BL-399)', () => {
  it('fails a tenant with neither route, and another tenant\'s registration does not count', async () => {
    await register(ctx.secondTenantId);
    const { ready, check } = await readiness();
    expect(ready).toBe(false);
    expect(check).toMatchObject({ status: 'fail', manualProposalsEnabled: false, wellbeing: { evidence: 'none', registrationId: null } });
    expect(check.detail).toContain(WELLBEING_ADJUSTMENT_CONTRACT_ID);
  });

  it('passes with manual proposals on, and counts a flag that cannot be evaluated as off', async () => {
    await setManualPath(true);
    expect((await readiness()).check).toMatchObject({ status: 'pass', manualProposalsEnabled: true });
    const broken = new TenantReadinessService(ctx.db, {
      getFlagByKey: () => Promise.reject(new Error('flag store down')),
      evaluatePreview: () => Promise.reject(new Error('flag store down')),
    });
    expect((await broken.getReadiness(ctx.tenantId)).checks[0]!.status).toBe('fail');
    await setManualPath(false);
  });

  it('does not count a registration that is not enabled', async () => {
    await register(ctx.tenantId, false);
    expect((await readiness()).check).toMatchObject({ status: 'fail', wellbeing: { evidence: 'none' } });
  });

  it('passes on an enabled registration as declared, then exercised once an adjustment comes through it', async () => {
    const registrationId = await register();
    let { ready, check } = await readiness();
    expect(ready).toBe(true);
    expect(check).toMatchObject({ status: 'pass', wellbeing: { evidence: 'declared', registrationId, lastSuccessfulExchangeAt: null } });

    const s = await enrolledStudent();
    await recordApprovedAdjustment(ctx, s.personId, adjustment(s.enrolmentId), { idempotencyKey: 'readiness-1', sourceCaseId: '6f1d0c1e-0000-4000-8000-000000000399' });
    ({ check } = await readiness());
    expect(check.wellbeing.evidence).toBe('exercised');
    const stamped = check.wellbeing.lastSuccessfulExchangeAt;
    expect(stamped).not.toBeNull();

    // A replay records nothing new, so it does not move the stamp.
    await recordApprovedAdjustment(ctx, s.personId, adjustment(s.enrolmentId), { idempotencyKey: 'readiness-1', sourceCaseId: '6f1d0c1e-0000-4000-8000-000000000399' });
    expect((await readiness()).check.wellbeing.lastSuccessfulExchangeAt).toBe(stamped);
  });

  it('records the adjustment even when the stamp fails', async () => {
    const spy = vi.spyOn(ctx.app.integrationRegistryService, 'recordInboundSuccess').mockRejectedValueOnce(new Error('registry down'));
    const s = await enrolledStudent();
    const { adjustmentId } = await recordApprovedAdjustment(ctx, s.personId, adjustment(s.enrolmentId));
    expect(adjustmentId).toBeTruthy();
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('needs config:read', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/tenant/readiness', headers: auth(await ctx.makeJwt({ roles: ['student'] })) });
    expect(res.statusCode).toBe(403);
  });
});
