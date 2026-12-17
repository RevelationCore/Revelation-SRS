/**
 * BL-217 (BP-02 pre-review F6): Finance is told of every change that can
 * alter what a student owes, with the whole snapshot (F-SIS-FIN-01).
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';
import { transitionEnrolment } from './helpers/transition.js';

let ctx: TestApp;
let registryJwt: string;

const call = (method: 'GET' | 'POST', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  ctx = await startTestApp();
  registryJwt = await ctx.makeJwt({ sub: 'fin-registry', roles: ['registry-administrator'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

const financeItems = async (enrolmentId: string) => (await ctx.db.execute(sql`
  SELECT subject_id, payload, summary FROM delivery_item
  WHERE flow_code = 'F-SIS-FIN-01' AND payload->>'enrolmentId' = ${enrolmentId} ORDER BY created_at`)) as unknown as Array<{ subject_id: string; payload: Record<string, unknown>; summary: string }>;

describe('the Finance liability snapshot (BL-217)', () => {
  it('is sent on a status change and a transfer, with the enrolment as it now stands and the year it falls in', async () => {
    const personId = (await call('POST', '/students', registryJwt, { legalFirstName: 'Fin', legalFamilyName: 'Snapshot' })).json<{ personId: string }>().personId;
    const created = await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22' });
    expect(created.statusCode, created.body).toBe(201);
    const enrolmentId = created.json<{ enrolmentId: string }>().enrolmentId;
    const [liability] = (await ctx.db.execute(sql`SELECT id FROM fee_liability WHERE enrolment_id = ${enrolmentId}::uuid`)) as unknown as Array<{ id: string }>;
    expect(liability).toBeDefined();
    await ctx.fixture(sql`UPDATE enrolment SET valid_from = '2025-09-22T00:00:00Z' WHERE id = ${enrolmentId}::uuid`);

    await ctx.app.enrolmentService.changeStudyArrangement(enrolmentId, ctx.tenantId, { studyIntensityPercent: 50 }, new Date('2026-01-05T12:00:00Z'), 'fin-test');
    await transitionEnrolment(ctx, enrolmentId, 'intermitting', { reasonCode: 'health', validFrom: new Date('2026-02-02T12:00:00Z') });

    const items = await financeItems(enrolmentId);
    const transfer = items.find((i) => i.payload['changeKindCode'] === 'study-arrangement-change');
    const interruption = items.find((i) => i.payload['changeKindCode'] === 'status-change');
    expect(transfer).toMatchObject({
      subject_id: liability!.id,
      payload: { effectiveDate: '2026-01-05', academicYear: '2025-26', enrolment: { modeOfStudyCode: 'full-time', studyIntensityPercent: 50 } },
    });
    expect(transfer!.summary).toBe('2025-26 liability: study arrangement full-time 50% from 2026-01-05');
    expect(interruption).toMatchObject({
      subject_id: liability!.id,
      payload: {
        effectiveDate: '2026-02-02', reasonCode: 'health', liabilityId: liability!.id, financialStatusCode: expect.any(String) as string,
        enrolment: { statusCode: 'intermitting', studyIntensityPercent: 50, startDate: '2025-09-22' },
      },
    });
  });

  it('a financial status change carries the enrolment too, so either snapshot can replace the other', async () => {
    const personId = (await call('POST', '/students', registryJwt, { legalFirstName: 'Fin', legalFamilyName: 'Status' })).json<{ personId: string }>().personId;
    const enrolmentId = (await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'part-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22' })).json<{ enrolmentId: string }>().enrolmentId;
    const [liability] = (await ctx.db.execute(sql`SELECT id FROM fee_liability WHERE enrolment_id = ${enrolmentId}::uuid`)) as unknown as Array<{ id: string }>;
    const financeJwt = await ctx.makeJwt({ sub: 'fin-officer', roles: ['finance-administrator'] });
    const res = await call('POST', `/fee-liabilities/${liability!.id}/financial-status`, financeJwt, { financialStatusCode: 'arranged' });
    expect(res.statusCode, res.body).toBe(200);
    const items = await financeItems(enrolmentId);
    expect(items.at(-1)).toMatchObject({
      payload: { changeKindCode: 'financial-status', financialStatusCode: 'arranged', enrolment: { statusCode: 'enrolled', modeOfStudyCode: 'part-time' } },
    });
  });
});
