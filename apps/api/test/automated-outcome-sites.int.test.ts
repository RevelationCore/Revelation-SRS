/**
 * ADR-040 4 (BL-625): the regulatory family's automated outcome, and the
 * module result as a held calculation.
 *
 * - An SLC tuition-fee-loan confirmation arranges the year's financial
 *   registration by the tenant's rule (D-18). Under no-automated-decision a
 *   finance administrator decides it; under processing-paused it is held.
 * - A module result is not recalculated for a paused student when a mark is
 *   entered; the next board pack after the restriction is lifted
 *   recalculates it.
 * - A board ratifies only what was put before it: a candidate held in the
 *   ratified pack has nothing ratified or locked.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ratifyThroughDecision } from './helpers/board-ratification.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';
import { signOffAsExternalExaminer } from './helpers/external-examiner.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;
let financeJwt: string;
let chairJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ sub: 'sites-dpo', roles: ['dpo'] });
  financeJwt = await ctx.makeJwt({ sub: 'sites-finance', roles: ['finance-administrator'] });
  chairJwt = await ctx.makeJwt({ roles: ['exam-board-chair'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token = jwt, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
const restrict = async (personId: string, restrictionTypeCode: string) =>
  (await call('POST', '/rights-restrictions', dpoJwt, { personId, restrictionTypeCode })).json<{ restrictionId: string }>().restrictionId;
const lift = async (restrictionId: string) => {
  await new Promise((r) => setTimeout(r, 5));
  const res = await call('PATCH', `/rights-restrictions/${restrictionId}/lift`, dpoJwt, { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() });
  expect(res.statusCode, res.body).toBe(204);
};

type Outcome = { outcomeId: string; statusCode: string; siteCode: string; decisionRoleCode: string };
const outcomes = async (personId: string) => (await call('GET', `/automated-outcomes?personId=${personId}`, financeJwt)).json<Outcome[]>();

async function student(name: string, entryYear: string): Promise<{ personId: string; enrolmentId: string }> {
  const personId = (await call('POST', '/students', jwt, { legalFirstName: name, legalFamilyName: 'Sites' })).json<{ personId: string }>().personId;
  const enrolment = await call('POST', '/enrolments', jwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: entryYear, startDate: `${entryYear.slice(0, 4)}-09-20`, feeStatusCode: 'home' });
  expect(enrolment.statusCode, enrolment.body).toBe(201);
  return { personId, enrolmentId: enrolment.json<{ enrolmentId: string }>().enrolmentId };
}

describe('an SLC confirmation arranging financial registration (site registration.slc-tuition-loan)', () => {
  // The enrolment generates its entry year's fee liability, pending.
  const slc = (enrolmentId: string, effectiveDate: string) =>
    call('POST', '/regulatory/slc/notifications', jwt, { enrolmentId, notificationTypeCode: 'entitlement-confirmed', effectiveDate });
  const status = async (enrolmentId: string, academicYear: string) =>
    (await call('GET', `/enrolments/${enrolmentId}/financial-registration`, financeJwt)).json<Array<{ academicYear: string; financialStatusCode: string; payerArrangementCode: string | null }>>()
      .find((y) => y.academicYear === academicYear);

  it('no-automated-decision refers it to a finance administrator, whose approval arranges it', async () => {
    const s = await student('Sally', '2051-52');
    await restrict(s.personId, 'no-automated-decision');
    expect((await slc(s.enrolmentId, '2051-10-01')).statusCode).toBe(201);
    expect((await status(s.enrolmentId, '2051-52'))!.financialStatusCode).toBe('pending');

    const [review] = await outcomes(s.personId);
    expect(review).toMatchObject({ siteCode: 'registration.slc-tuition-loan', statusCode: 'in-review', decisionRoleCode: 'finance-administrator' });
    const decided = await call('POST', `/automated-outcomes/${review!.outcomeId}/decision`, financeJwt, { decisionCode: 'approved' });
    expect(decided.statusCode, decided.body).toBe(200);
    expect(await status(s.enrolmentId, '2051-52')).toMatchObject({ financialStatusCode: 'arranged', payerArrangementCode: 'slc-tuition-loan' });
  });

  it('processing-paused holds it; the lift makes it a review, not an arrangement', async () => {
    const s = await student('Sam', '2052-53');
    const restrictionId = await restrict(s.personId, 'processing-paused');
    expect((await slc(s.enrolmentId, '2052-10-01')).statusCode).toBe(201);
    expect((await status(s.enrolmentId, '2052-53'))!.financialStatusCode).toBe('pending');
    expect(await outcomes(s.personId)).toEqual([expect.objectContaining({ siteCode: 'registration.slc-tuition-loan', statusCode: 'held' })]);

    await lift(restrictionId);
    expect(await outcomes(s.personId)).toEqual([expect.objectContaining({ statusCode: 'in-review' })]);
    expect((await status(s.enrolmentId, '2052-53'))!.financialStatusCode).toBe('pending');
  });

  it('with no restriction, it is arranged automatically', async () => {
    const s = await student('Saul', '2053-54');
    expect((await slc(s.enrolmentId, '2053-10-01')).statusCode).toBe(201);
    expect((await status(s.enrolmentId, '2053-54'))!.financialStatusCode).toBe('arranged');
    expect(await outcomes(s.personId)).toEqual([]);
  });
});

describe('a module result for a paused student (site assessment.module-result)', () => {
  async function fixture(code: string): Promise<{ personId: string; enrolmentId: string; moduleRegistrationId: string; componentId: string; examBoardId: string }> {
    const { personId, enrolmentId } = await student(code, '2054-55');
    const moduleId = (await call('POST', '/modules', jwt, { code, title: `${code} Module`, creditValue: 20 })).json<{ moduleId: string }>().moduleId;
    const academicPeriodId = (await call('POST', '/academic-periods', jwt, { academicYear: '2054-55', periodCode: `${code}-S1`, periodTypeCode: 'semester', startDate: '2054-09-21', endDate: '2055-01-15' })).json<{ academicPeriodId: string }>().academicPeriodId;
    const moduleOfferingId = (await call('POST', '/module-offerings', jwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 10 })).json<{ moduleOfferingId: string }>().moduleOfferingId;
    const registration = await call('POST', '/module-registrations', jwt, { enrolmentId, moduleOfferingId, registrationDate: '2054-10-01' });
    expect(registration.statusCode, registration.body).toBe(201);
    const moduleRegistrationId = registration.json<{ moduleRegistrationId: string }>().moduleRegistrationId;
    const componentId = (await call('POST', `/module-offerings/${moduleOfferingId}/components`, jwt, { componentTypeCode: 'exam', title: 'Exam', weighting: 100 })).json<{ assessmentComponentId: string }>().assessmentComponentId;
    const board = await call('POST', '/exam-boards', jwt, { boardTypeCode: 'module', academicYear: '2054-55', academicPeriodId });
    expect(board.statusCode, board.body).toBe(201);
    return { personId, enrolmentId, moduleRegistrationId, componentId, examBoardId: board.json<{ examBoardId: string }>().examBoardId };
  }
  const mark = async (f: { moduleRegistrationId: string; componentId: string }, rawMark: number) =>
    expect((await call('POST', `/module-registrations/${f.moduleRegistrationId}/marks`, jwt, { assessmentComponentId: f.componentId, rawMark })).statusCode).toBe(201);
  const result = (moduleRegistrationId: string) => call('GET', `/module-registrations/${moduleRegistrationId}/result`);

  it('the mark is recorded but no result is calculated; the next pack after the lift calculates it', async () => {
    const f = await fixture('HELDRES');
    const restrictionId = await restrict(f.personId, 'processing-paused');
    await mark(f, 62);
    expect((await result(f.moduleRegistrationId)).statusCode).toBe(404);

    await lift(restrictionId);
    expect((await call('POST', `/exam-boards/${f.examBoardId}/data-pack`)).statusCode).toBe(201);
    expect((await result(f.moduleRegistrationId)).json<{ aggregateMark: number }>().aggregateMark).toBe(62);
    const profile = (await call('GET', `/exam-boards/${f.examBoardId}/candidates/${f.enrolmentId}`)).json<{ profileData: Record<string, unknown> }>().profileData;
    expect(profile).not.toHaveProperty('held');
  });

  it('a no-automated-decision restriction does not hold it', async () => {
    const f = await fixture('NADRES');
    await restrict(f.personId, 'no-automated-decision');
    await mark(f, 48);
    expect((await result(f.moduleRegistrationId)).json<{ aggregateMark: number }>().aggregateMark).toBe(48);
  });

  it('a board ratifying a pack that held the candidate ratifies and locks nothing of theirs', async () => {
    const f = await fixture('RATHELD');
    await mark(f, 70);
    await restrict(f.personId, 'processing-paused');
    await signOffAsExternalExaminer(ctx, f.examBoardId);
    const ratified = await ratifyThroughDecision(ctx, chairJwt, f.examBoardId);
    expect(ratified.statusCode, ratified.body).toBe(204);
    const rows = (await ctx.db.execute(sql`
      SELECT (SELECT bool_or(locked) FROM module_result WHERE module_registration_id = ${f.moduleRegistrationId}::uuid AND recorded_until IS NULL) AS result_locked,
             (SELECT bool_or(locked) FROM mark WHERE module_registration_id = ${f.moduleRegistrationId}::uuid AND recorded_until IS NULL) AS mark_locked`)) as unknown as Array<{ result_locked: boolean; mark_locked: boolean }>;
    expect(rows[0]).toEqual({ result_locked: false, mark_locked: false });
  });
});
