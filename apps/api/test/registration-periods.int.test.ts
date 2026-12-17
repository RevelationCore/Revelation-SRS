/**
 * Annual re-registration (BP-02-010; D-8).
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';
import { transitionEnrolment } from './helpers/transition.js';

let ctx: TestApp;
let registryJwt: string;
let adminJwt: string;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

interface Registration { confirmation: { confirmationId: string; statusCode: string; channelCode: string | null; termsVersion: string | null }; period: { periodId: string }; blockers: Array<{ code: string }>; termsVersion: string }

beforeAll(async () => {
  ctx = await startTestApp();
  registryJwt = await ctx.makeJwt({ sub: 'reg-registry', roles: ['registry-administrator'] });
  adminJwt = await ctx.makeJwt({ sub: 'reg-admin', roles: ['tenant-administrator'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

async function student(name: string, entry: string): Promise<{ personId: string; enrolmentId: string; jwt: string }> {
  const personId = (await call('POST', '/students', registryJwt, { legalFirstName: name, legalFamilyName: 'Register' })).json<{ personId: string }>().personId;
  const enrolmentId = (await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: entry, startDate: `${entry.slice(0, 4)}-09-21` }))
    .json<{ enrolmentId: string }>().enrolmentId;
  return { personId, enrolmentId, jwt: await ctx.makeJwt({ sub: `student-${name}`, roles: ['student'], srsPersonId: personId }) };
}

const registrations = async (s: { personId: string; jwt: string }) => (await call('GET', `/students/${s.personId}/registrations`, s.jwt)).json<Registration[]>();

describe('annual re-registration', () => {
  it('opens for continuing students only, confirms in the portal against the current terms, and creates the year\'s fee liability', async () => {
    const continuing = await student('Cont', '2025-26');
    const newEntrant = await student('New', '2027-28');
    const onBreak = await student('Brk', '2025-26');
    await transitionEnrolment(ctx, onBreak.enrolmentId, 'intermitting');

    const period = { academicYear: '2027-28', opensAt: '2026-01-01T00:00:00Z', closesAt: '2030-01-01T00:00:00Z' };
    expect((await call('POST', '/registration-periods', registryJwt, period)).statusCode).toBe(422);
    expect((await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2027.1' })).statusCode).toBe(200);
    const opened = await call('POST', '/registration-periods', registryJwt, period);
    expect(opened.statusCode).toBe(201);
    expect((await registrations(newEntrant))).toEqual([]);
    expect((await registrations(onBreak))).toEqual([]);

    // Unratified results for the previous year block confirmation until the board ratifies.
    const decisionId = randomUUID();
    await ctx.db.execute(sql`
      INSERT INTO progression_decision (version_id, id, tenant_id, enrolment_id, academic_year, year_of_study, decision_code, calculated_decision_code, locked, actor_id, valid_from)
      VALUES (${randomUUID()}, ${decisionId}, ${ctx.tenantId}, ${continuing.enrolmentId}, '2026-27', '2', 'progress', 'progress', false, 'board', now())`);
    const [mine] = await registrations(continuing);
    expect(mine).toMatchObject({ confirmation: { statusCode: 'pending' }, termsVersion: '2027.1', blockers: [{ code: 'results-pending' }] });
    const id = mine!.confirmation.confirmationId;
    expect((await call('POST', `/registration-confirmations/${id}/confirmation`, continuing.jwt, { acceptedTermsVersion: '2027.1' })).statusCode).toBe(409);
    await ctx.db.execute(sql`UPDATE progression_decision SET locked = true WHERE id = ${decisionId}`);

    expect((await call('POST', `/registration-confirmations/${id}/confirmation`, continuing.jwt, { acceptedTermsVersion: '2026.9' })).statusCode).toBe(409);
    expect((await call('POST', `/registration-confirmations/${id}/confirmation`, newEntrant.jwt, { acceptedTermsVersion: '2027.1' })).statusCode).toBe(403);
    const confirmed = await call('POST', `/registration-confirmations/${id}/confirmation`, continuing.jwt, { acceptedTermsVersion: '2027.1' });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toMatchObject({ statusCode: 'confirmed', channelCode: 'portal', termsVersion: '2027.1' });
    const fees = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM fee_liability WHERE enrolment_id = ${continuing.enrolmentId} AND academic_year = '2027-28'`)) as unknown as Array<{ n: number }>;
    expect(fees[0]!.n).toBe(1);
    expect((await call('POST', `/registration-confirmations/${id}/confirmation`, continuing.jwt, { acceptedTermsVersion: '2027.1' })).statusCode).toBe(409);
  });

  it('closing lapses unconfirmed students; only the registry can then register them, as a late registration', async () => {
    const late = await student('Late', '2025-26');
    await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2028.1' });
    const period = (await call('POST', '/registration-periods', registryJwt, { academicYear: '2028-29', opensAt: '2026-01-01T00:00:00Z', closesAt: '2026-06-01T00:00:00Z' })).json<{ periodId: string }>();
    const [mine] = await registrations(late);
    // The period has ended: the student can no longer confirm.
    expect((await call('POST', `/registration-confirmations/${mine!.confirmation.confirmationId}/confirmation`, late.jwt, { acceptedTermsVersion: '2028.1' })).statusCode).toBe(409);

    const closed = await call('POST', `/registration-periods/${period.periodId}/closure`, registryJwt);
    expect(closed.json()).toMatchObject({ counts: { lapsed: expect.any(Number) as number }, lapsedCount: expect.any(Number) as number });
    expect((await registrations(late))[0]!.confirmation.statusCode).toBe('lapsed');
    expect((await call('POST', `/registration-periods/${period.periodId}/closure`, registryJwt)).statusCode).toBe(409);

    const id = mine!.confirmation.confirmationId;
    expect((await call('POST', `/registration-confirmations/${id}/confirmation`, registryJwt, { acceptedTermsVersion: '2028.1', assistedReasonCode: 'phone' })).statusCode).toBe(409);
    const lateConfirm = await call('POST', `/registration-confirmations/${id}/confirmation`, registryJwt, { acceptedTermsVersion: '2028.1', assistedReasonCode: 'late' });
    expect(lateConfirm.json()).toMatchObject({ statusCode: 'confirmed', channelCode: 'assisted', assistedReasonCode: 'late' });
  });

  it('a period cannot be closed before its end date', async () => {
    const period = (await call('GET', '/registration-periods', registryJwt)).json<Array<{ periodId: string; academicYear: string; termsVersion: string }>>().find((p) => p.academicYear === '2027-28')!;
    expect(period.termsVersion).toBe('2028.1');
    expect((await call('POST', `/registration-periods/${period.periodId}/closure`, registryJwt)).statusCode).toBe(409);
  });
});

describe('a period left open after its close date (BL-463)', () => {
  it('shows as overdue with the UKVI reporting date, and is closed by the system only where the tenant chooses', async () => {
    const s = await student('Late', '2026-27');
    const opened = await call('POST', '/registration-periods', registryJwt, { academicYear: '2029-30', opensAt: '2026-01-01T00:00:00Z', closesAt: '2026-06-01T00:00:00Z' });
    expect(opened.statusCode).toBe(201);
    const periodId = opened.json<{ periodId: string }>().periodId;
    const get = async () => (await call('GET', `/registration-periods/${periodId}`, registryJwt)).json<{ overdue: boolean; ukviReportDueBy: string; closedAt: string | null; closedBy: string | null }>();
    // 1 June 2026 is a Monday; ten working days later (England, no bank holiday in between) is 15 June.
    expect(await get()).toMatchObject({ overdue: true, closedAt: null });
    expect((await get()).ukviReportDueBy.slice(0, 10)).toBe('2026-06-15');

    // By default the registry closes it: the system does not.
    expect(await ctx.app.registrationPeriodService.closeOverduePeriods(ctx.tenantId)).toBe(0);
    expect((await get()).closedAt).toBeNull();

    expect((await call('PATCH', '/tenant/configuration', adminJwt, { registration: { periods: { closeAutomatically: true } } })).statusCode).toBe(200);
    try {
      expect(await ctx.app.registrationPeriodService.closeOverduePeriods(ctx.tenantId)).toBeGreaterThanOrEqual(1);
      expect(await get()).toMatchObject({ overdue: false, closedBy: 'system:registration-period-close' });
      expect((await registrations(s)).find((r) => r.period.periodId === periodId)?.confirmation.statusCode).toBe('lapsed');
      expect(await ctx.app.registrationPeriodService.closeOverduePeriods(ctx.tenantId)).toBe(0);
    } finally {
      await call('PATCH', '/tenant/configuration', adminJwt, { registration: { periods: { closeAutomatically: null } } });
    }
  });
});

describe('SLC attendance confirmation on re-registration (BL-576, SME-50)', () => {
  const regulatoryJwt = () => ctx.makeJwt({ sub: 'reg-regulatory', roles: ['regulatory-officer'] });
  async function slcStudent(name: string, entry: string, slc: boolean) {
    const personId = (await call('POST', '/students', registryJwt, { legalFirstName: name, legalFamilyName: 'Funded' })).json<{ personId: string }>().personId;
    const res = await call('POST', '/enrolments', registryJwt, {
      personId, modeOfStudyCode: 'full-time', academicYearOfEntry: entry, startDate: `${entry.slice(0, 4)}-09-21`,
      ...(slc ? { fundingSourceCode: 'slc', slcReference: `SLC-${name}` } : {}),
    });
    expect(res.statusCode, res.body).toBe(201);
    const enrolmentId = res.json<{ enrolmentId: string }>().enrolmentId;
    return { personId, enrolmentId, jwt: await ctx.makeJwt({ sub: `student-${name}`, roles: ['student'], srsPersonId: personId }) };
  }
  const reRegistrationTriggers = async (enrolmentId: string) => (await ctx.db.execute(sql`
    SELECT id, payload_summary FROM enrolment_downstream_trigger
    WHERE enrolment_id = ${enrolmentId}::uuid AND trigger_type_code = 'slc-confirmation' AND payload_summary->>'reason' = 're-registration'`)) as unknown as Array<{ id: string; payload_summary: Record<string, unknown> }>;
  const preview = async () => (await call('POST', '/regulatory/slc/confirmations/generate?dryRun=true', await regulatoryJwt()))
    .json<{ payload: { confirmations: Array<{ triggerId: string; confirmationType: string; academicYear: string; eventEffectiveDate: string }> } }>().payload.confirmations;

  it('queues one confirmation for the year for an SLC-funded continuing student, none for others, and sends it only once the year has started', async () => {
    const funded = await slcStudent('Fund', '2023-24', true);
    const selfFunded = await slcStudent('Self', '2023-24', false);
    await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2024.1' });
    expect((await call('POST', '/registration-periods', registryJwt, { academicYear: '2024-25', opensAt: '2024-06-01T00:00:00Z', closesAt: '2035-01-01T00:00:00Z' })).statusCode).toBe(201);
    for (const s of [funded, selfFunded]) {
      const [mine] = (await registrations(s)).filter((r) => r.termsVersion === '2024.1');
      const res = await call('POST', `/registration-confirmations/${mine!.confirmation.confirmationId}/confirmation`, s.jwt, { acceptedTermsVersion: '2024.1' });
      expect(res.statusCode, res.body).toBe(200);
    }
    const [trigger, ...more] = await reRegistrationTriggers(funded.enrolmentId);
    expect(more).toEqual([]);
    expect(trigger!.payload_summary).toMatchObject({ academicYear: '2024-25', notBefore: '2024-08-01', slcReference: 'SLC-Fund' });
    expect(await reRegistrationTriggers(selfFunded.enrolmentId)).toEqual([]);
    expect((await preview()).find((c) => c.triggerId === trigger!.id)).toMatchObject({ confirmationType: 'enrolment', academicYear: '2024-25', eventEffectiveDate: '2024-08-01' });

    // One per enrolment per year, whatever writes it.
    await expect(ctx.db.execute(sql`INSERT INTO enrolment_downstream_trigger (tenant_id, enrolment_id, trigger_type_code, payload_summary)
      VALUES (${ctx.tenantId}::uuid, ${funded.enrolmentId}::uuid, 'slc-confirmation', '{"reason":"re-registration","academicYear":"2024-25"}'::jsonb)`)).rejects.toThrow();
  });

  it('a year that has not started yet waits in the queue', async () => {
    const future = await slcStudent('Futr', '2038-39', true);
    await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2040.1' });
    expect((await call('POST', '/registration-periods', registryJwt, { academicYear: '2040-41', opensAt: '2026-01-01T00:00:00Z', closesAt: '2041-01-01T00:00:00Z' })).statusCode).toBe(201);
    const [mine] = (await registrations(future)).filter((r) => r.termsVersion === '2040.1');
    expect((await call('POST', `/registration-confirmations/${mine!.confirmation.confirmationId}/confirmation`, future.jwt, { acceptedTermsVersion: '2040.1' })).statusCode).toBe(200);
    const [trigger] = await reRegistrationTriggers(future.enrolmentId);
    expect(trigger).toBeDefined();
    expect((await preview()).find((c) => c.triggerId === trigger!.id)).toBeUndefined();
  });

  it('switching it off needs the institution\'s alternative', async () => {
    const off = await call('PATCH', '/tenant/configuration', adminJwt, { slc: { confirmOnReRegistration: false } });
    expect(off.statusCode).toBe(422);
    expect(off.json()).toMatchObject({ errors: [{ field: 'slc.reRegistrationAlternative' }] });
    expect((await call('PATCH', '/tenant/configuration', adminJwt, { slc: { confirmOnReRegistration: false, reRegistrationAlternative: 'Confirmed in bulk through SLC SIS by Student Finance in October' } })).statusCode).toBe(200);
    await call('PATCH', '/tenant/configuration', adminJwt, { slc: null });
  });
});
