/**
 * BL-583: the first deadlines wired into the case-deadlines sweep. Each is
 * set in the transaction that records it, and met or ended by the action
 * that answers it: an FOI request's 20 working days, a re-registration
 * period's reminder and close, and a status case's dated return condition.
 * (Rights requests: rights-requests.int.test.ts; thesis corrections:
 * pgr-examination.int.test.ts; reassessment plans: award-conferment.int.test.ts.)
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let registryJwt: string;
let deciderJwt: string;
let adminJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  registryJwt = await ctx.makeJwt({ sub: 'sites-registry-1', roles: ['registry-administrator'] });
  deciderJwt = await ctx.makeJwt({ sub: 'sites-registry-2', roles: ['registry-administrator'] });
  adminJwt = await ctx.makeJwt({ sub: 'sites-admin', roles: ['tenant-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
const deadlines = async (subjectId: string) => (await ctx.db.execute(sql`
  SELECT deadline_type_code, status_code, owner_role_code, due_at::date::text AS due FROM case_deadline WHERE subject_id = ${subjectId}::uuid ORDER BY deadline_type_code`)) as unknown as Array<{ deadline_type_code: string; status_code: string; owner_role_code: string; due: string }>;

describe('the first deadlines in the sweep (BL-583)', () => {
  it('an FOI request: 20 working days for the regulatory officer, met by the response', async () => {
    const created = await call('POST', '/regulatory/foi/requests', jwt, { requestReference: 'FOI-SWEPT-1', receivedDate: '2029-05-01', description: 'Swept deadline' });
    expect(created.statusCode).toBe(201);
    const { requestId, statutoryDeadlineDate } = created.json<{ requestId: string; statutoryDeadlineDate: string }>();
    expect(await deadlines(requestId)).toEqual([{ deadline_type_code: 'foi-response', status_code: 'open', owner_role_code: 'regulatory-officer', due: statutoryDeadlineDate }]);
    const responded = await call('PATCH', `/regulatory/foi/requests/${requestId}/status`, jwt, { statusCode: 'responded' });
    expect(responded.statusCode, responded.body).toBe(200);
    expect((await deadlines(requestId))[0]!.status_code).toBe('met');
  });

  it('a re-registration period: its reminder and close are the registry\'s, and closing it meets both', async () => {
    expect((await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2031.1' })).statusCode).toBe(200);
    const opened = await call('POST', '/registration-periods', registryJwt, { academicYear: '2031-32', opensAt: '2020-01-01T00:00:00Z', reminderAt: '2020-02-01T00:00:00Z', closesAt: '2020-03-01T00:00:00Z' });
    expect(opened.statusCode, opened.body).toBe(201);
    const periodId = opened.json<{ periodId: string }>().periodId;
    expect(await deadlines(periodId)).toEqual([
      { deadline_type_code: 're-registration-close', status_code: 'open', owner_role_code: 'registry-administrator', due: '2020-03-01' },
      { deadline_type_code: 're-registration-reminder', status_code: 'open', owner_role_code: 'registry-administrator', due: '2020-02-01' },
    ]);
    // Both dates have passed: the sweep marks them missed for the registry.
    await ctx.app.caseDeadlineService.sweep();
    expect((await deadlines(periodId)).map((d) => d.status_code)).toEqual(['missed', 'missed']);
    expect((await call('POST', `/registration-periods/${periodId}/closure`, registryJwt)).statusCode).toBe(200);
    expect((await deadlines(periodId)).map((d) => d.status_code)).toEqual(['met', 'met']);
  });

  it('a status case\'s dated return condition: the registry\'s deadline, met when the condition is met', async () => {
    const personId = (await call('POST', '/students', registryJwt, { legalFirstName: 'Cond', legalFamilyName: 'Swept' })).json<{ personId: string }>().personId;
    const enrolmentId = (await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2026-27', startDate: '2026-09-21' })).json<{ enrolmentId: string }>().enrolmentId;
    const studentJwt = await ctx.makeJwt({ sub: 'student-cond', roles: ['student'], srsPersonId: personId });
    const c = (await call('POST', `/enrolments/${enrolmentId}/status-cases`, studentJwt, { caseTypeCode: 'interruption', reasonCategoryCode: 'health', requestedEffectiveDate: '2030-01-15', expectedReturnDate: '2030-09-21' })).json<{ statusCaseId: string }>();
    const withCondition = await call('POST', `/status-cases/${c.statusCaseId}/conditions`, deciderJwt, { conditionTypeCode: 'fitness-to-study', description: 'Fitness to study confirmation', dueDate: '2030-09-01' });
    expect(withCondition.statusCode, withCondition.body).toBe(200);
    const conditionId = withCondition.json<{ conditions: Array<{ conditionId: string }> }>().conditions[0]!.conditionId;
    expect(await deadlines(conditionId)).toEqual([{ deadline_type_code: 'status-case-condition', status_code: 'open', owner_role_code: 'registry-administrator', due: '2030-09-01' }]);
    const resolved = await call('POST', `/status-case-conditions/${conditionId}/resolution`, deciderJwt, { statusCode: 'met', evidenceRef: 'letter-1' });
    expect(resolved.statusCode, resolved.body).toBe(200);
    expect((await deadlines(conditionId))[0]!.status_code).toBe('met');
  });
});
