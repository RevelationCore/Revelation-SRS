/**
 * Automatic curriculum binding at the first module selection proposal
 * (BP-03-002 steps 2-3, A3, E3.1; BL-264): the rule set for the student's
 * entry year wins, and the binding stops, listing the student for the
 * registry, instead of taking an arbitrary rule set.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let registryJwt: string;
let adminJwt: string;
let academicPeriodId: string;

const call = (method: 'GET' | 'POST', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

interface Exception { enrolmentId: string; reasonCode: string; ruleSetCodes: string[]; programmeCode: string | null; detail: string }

beforeAll(async () => {
  ctx = await startTestApp();
  registryJwt = await ctx.makeJwt({ sub: 'cbr-registry', roles: ['registry-administrator'] });
  adminJwt = await ctx.makeJwt({ sub: 'cbr-admin', roles: ['tenant-administrator'] });
  academicPeriodId = (await call('POST', '/academic-periods', registryJwt, {
    academicYear: '2030-31', periodCode: 'CBR-SEM1', periodTypeCode: 'semester', startDate: '2030-09-23', endDate: '2031-01-17',
  })).json<{ academicPeriodId: string }>().academicPeriodId;
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

async function programme(code: string, ruleSets: Array<{ ruleSetCode: string; entryAcademicYear?: string; programmeRouteId?: string }>) {
  const programmeId = (await call('POST', '/programmes', registryJwt, { code, title: code, fheqLevel: 6, creditTotal: 360 })).json<{ programmeId: string }>().programmeId;
  const ids: Record<string, string> = {};
  for (const rs of ruleSets) {
    const res = await call('POST', '/programme-rule-sets', adminJwt, { programmeId, ...rs });
    expect(res.statusCode).toBe(201);
    ids[rs.ruleSetCode] = res.json<{ programmeRuleSetId: string }>().programmeRuleSetId;
  }
  return { programmeId, ids };
}

async function enrol(programmeId: string, academicYearOfEntry = '2030-31'): Promise<string> {
  const personId = (await call('POST', '/students', registryJwt, { legalFirstName: 'Cohort', legalFamilyName: 'Binding' })).json<{ personId: string }>().personId;
  const res = await call('POST', '/enrolments', registryJwt, { personId, programmeId, modeOfStudyCode: 'full-time', academicYearOfEntry, startDate: '2030-09-23' });
  expect(res.statusCode).toBe(201);
  return res.json<{ enrolmentId: string }>().enrolmentId;
}

const propose = (enrolmentId: string) => call('POST', '/module-selection-proposals', registryJwt, { enrolmentId, academicPeriodId, fheqLevel: 4 });
const exceptions = async () => {
  const res = await call('GET', '/curriculum-binding-exceptions?limit=500', registryJwt);
  expect(res.statusCode).toBe(200);
  return res.json<{ total: number; items: Exception[] }>().items;
};
const binding = async (enrolmentId: string) =>
  (await call('GET', `/enrolment-curriculum-bindings/${enrolmentId}`, registryJwt)).json<{ programmeRuleSetId: string; decisionAuthorityCode: string; decisionReason: string }>();

describe('automatic curriculum binding (BL-264)', () => {
  it('binds the student to their entry year\'s rule set over the all-cohort one', async () => {
    const { programmeId, ids } = await programme('CBR-YEAR', [{ ruleSetCode: 'ALL' }, { ruleSetCode: 'ENTRY-2030', entryAcademicYear: '2030-31' }, { ruleSetCode: 'ENTRY-2029', entryAcademicYear: '2029-30' }]);
    const current = await enrol(programmeId);
    expect((await propose(current)).statusCode).toBe(201);
    const bound = await binding(current);
    expect(bound).toMatchObject({ programmeRuleSetId: ids['ENTRY-2030'], decisionAuthorityCode: 'automatic' });
    expect(bound.decisionReason).toContain('ENTRY-2030');

    const protectedCohort = await enrol(programmeId, '2029-30');
    expect((await propose(protectedCohort)).statusCode).toBe(201);
    expect((await binding(protectedCohort)).programmeRuleSetId).toBe(ids['ENTRY-2029']);

    const laterCohort = await enrol(programmeId, '2031-32');
    expect((await propose(laterCohort)).statusCode).toBe(201);
    expect((await binding(laterCohort)).programmeRuleSetId).toBe(ids['ALL']);
  });

  it('stops on two equal rule sets, lists the student, and clears once the registry binds them', async () => {
    const { programmeId, ids } = await programme('CBR-TWO', [{ ruleSetCode: 'MAIN' }, { ruleSetCode: 'PATHWAY' }]);
    const enrolmentId = await enrol(programmeId);
    const refused = await propose(enrolmentId);
    expect(refused.statusCode).toBe(422);
    expect(refused.json<{ detail: string }>().detail).toContain('MAIN, PATHWAY');
    expect((await call('GET', `/enrolment-curriculum-bindings/${enrolmentId}`, registryJwt)).statusCode).toBe(404);
    expect(await exceptions()).toContainEqual(expect.objectContaining({ enrolmentId, reasonCode: 'ambiguous', ruleSetCodes: ['MAIN', 'PATHWAY'], programmeCode: 'CBR-TWO' }));

    const bound = await call('POST', `/enrolment-curriculum-bindings/${enrolmentId}`, registryJwt, {
      programmeRuleSetId: ids['PATHWAY'], changeReasonCode: 'rule-set-correction', reason: 'Student is on the pathway', effectiveDate: '2030-09-23',
    });
    expect(bound.statusCode).toBe(201);
    expect((await exceptions()).map((e) => e.enrolmentId)).not.toContain(enrolmentId);
    expect((await propose(enrolmentId)).statusCode).toBe(201);
    expect((await binding(enrolmentId)).programmeRuleSetId).toBe(ids['PATHWAY']);
  });

  it('stops when the cohort has route-specific rules, since the enrolment records no route', async () => {
    const { programmeId } = await programme('CBR-ROUTE', [{ ruleSetCode: 'ALL' }, { ruleSetCode: 'SANDWICH', programmeRouteId: randomUUID() }]);
    const enrolmentId = await enrol(programmeId);
    expect((await propose(enrolmentId)).statusCode).toBe(422);
    expect(await exceptions()).toContainEqual(expect.objectContaining({ enrolmentId, reasonCode: 'route-needed', ruleSetCodes: ['SANDWICH'] }));
  });

  it('does not fall back to another cohort\'s rule set', async () => {
    const { programmeId } = await programme('CBR-OTHER', [{ ruleSetCode: 'ENTRY-2029', entryAcademicYear: '2029-30' }]);
    const enrolmentId = await enrol(programmeId);
    expect((await propose(enrolmentId)).statusCode).toBe(422);
    expect(await exceptions()).toContainEqual(expect.objectContaining({ enrolmentId, reasonCode: 'no-rule-set', ruleSetCodes: [] }));
  });

  it('the list is the registry\'s, not the student\'s', async () => {
    const studentJwt = await ctx.makeJwt({ sub: 'cbr-student', roles: ['student'] });
    expect((await call('GET', '/curriculum-binding-exceptions', studentJwt)).statusCode).toBe(403);
  });
});
