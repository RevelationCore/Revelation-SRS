/**
 * BL-252 (SME-72 (c)): an upheld EC outcome is told to the student with a
 * reason written for them, the outcome line and the EC review route; never
 * the internal reason. A proposal that is not upheld sends nothing.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let recorderJwt: string;
let proposerJwt: string;
let deciderJwt: string;

const call = (method: 'GET' | 'POST', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

const INTERNAL = 'Internal: GP letter describes a mental health crisis';

beforeAll(async () => {
  ctx = await startTestApp();
  recorderJwt = await ctx.makeJwt({ sub: 'ec-recorder', roles: ['registry-administrator'] });
  proposerJwt = await ctx.makeJwt({ sub: 'ec-proposer', roles: ['registry-administrator'] });
  deciderJwt = await ctx.makeJwt({ sub: 'ec-decider', roles: ['ec-decision-maker'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

/** A student with a module and a pending claim against it. */
async function claim(code: string): Promise<{ personId: string; ecId: string }> {
  const personId = (await call('POST', '/students', recorderJwt, { legalFirstName: code, legalFamilyName: 'Claim' })).json<{ personId: string }>().personId;
  const enrolmentId = (await call('POST', '/enrolments', recorderJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20' }))
    .json<{ enrolmentId: string }>().enrolmentId;
  const moduleId = (await call('POST', '/modules', recorderJwt, { code, title: 'Quantum Mechanics', creditValue: 20 })).json<{ moduleId: string }>().moduleId;
  const academicPeriodId = (await call('POST', '/academic-periods', recorderJwt, {
    academicYear: '2027-28', periodCode: `${code}-SEM1`, periodTypeCode: 'semester', startDate: '2027-09-20', endDate: '2028-01-14',
  })).json<{ academicPeriodId: string }>().academicPeriodId;
  const moduleOfferingId = (await call('POST', '/module-offerings', recorderJwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 }))
    .json<{ moduleOfferingId: string }>().moduleOfferingId;
  const res = await call('POST', `/students/${personId}/exceptional-circumstances`, recorderJwt, {
    enrolmentId, moduleOfferingId, determinationDate: '2027-11-10', notes: INTERNAL,
  });
  expect(res.statusCode, res.body).toBe(201);
  return { personId, ecId: res.json<{ exceptionalCircumstancesId: string }>().exceptionalCircumstancesId };
}

const notices = async (personId: string) => await ctx.db.execute(sql`SELECT notice_kind, portal_title, portal_body, review_route
  FROM student_decision_notice WHERE person_id = ${personId}::uuid`) as unknown as Array<{ notice_kind: string; portal_title: string; portal_body: string; review_route: { route: string } }>;

describe('EC outcome notices (BL-252)', () => {
  it('a proposal needs a reason for the student; an upheld deferral tells the student with it, never the internal reason; a rewording on the decision is refused', async () => {
    const { personId, ecId } = await claim('ECN1');
    const propose = (body: Record<string, unknown>) => call('POST', `/exceptional-circumstances/${ecId}/determination-proposals`, proposerJwt, { outcomeCode: 'defer', reasonCode: 'other', reasonNote: INTERNAL, ...body });
    const missing = await propose({});
    expect(missing.statusCode).toBe(422);
    expect(missing.body).toContain('Write a reason for the student');

    const proposed = await propose({ studentReason: 'Your evidence shows you were unwell during the assessment period.' });
    expect(proposed.statusCode, proposed.body).toBe(201);
    expect(proposed.json<{ studentReason: string }>().studentReason).toBe('Your evidence shows you were unwell during the assessment period.');
    expect(await notices(personId)).toHaveLength(0);

    // A rewording on the decision is refused for now, and leaves the proposer's text as it was (BL-703, BL-710).
    const detId = proposed.json<{ id: string }>().id;
    const reworded = await call('POST', `/ec-determinations/${detId}/decision`, deciderJwt, {
      decisionCode: 'not-upheld', studentReason: 'Something else entirely.',
    });
    expect(reworded.statusCode).toBe(422);
    const kept = await ctx.db.execute(sql`SELECT student_reason, status_code FROM ec_determination WHERE id = ${detId}::uuid`) as unknown as Array<{ student_reason: string; status_code: string }>;
    expect(kept[0]).toEqual({ student_reason: 'Your evidence shows you were unwell during the assessment period.', status_code: 'proposed' });

    const decided = await call('POST', `/ec-determinations/${detId}/decision`, deciderJwt, { decisionCode: 'upheld', reason: 'Panel agreed' });
    expect(decided.statusCode, decided.body).toBe(200);
    const [notice, ...more] = await notices(personId);
    expect(more).toHaveLength(0);
    expect(notice).toMatchObject({ notice_kind: 'ec-outcome', portal_title: 'A decision has been made on your exceptional circumstances claim', review_route: { route: 'ec' } });
    expect(notice!.portal_body).toContain('Outcome: Deferral (assessment at the next opportunity).');
    expect(notice!.portal_body).toContain('This applies to ECN1 Quantum Mechanics.');
    expect(notice!.portal_body).toContain('Reason: Your evidence shows you were unwell during the assessment period.');
    expect(notice!.portal_body).toContain('You will be assessed at the next opportunity');
    expect(notice!.portal_body).toContain('exceptional circumstances decision');
    expect(notice!.portal_body).not.toContain(INTERNAL);
    expect(notice!.portal_body).not.toContain('Panel agreed');
  });

  it('a proposal takes a coded reason, and an optional note that carries a classification (BL-742)', async () => {
    const { ecId } = await claim('ECN3');
    const STUDENT = 'Your evidence shows you were unwell during the assessment period.';
    const propose = (body: Record<string, unknown>) => call('POST', `/exceptional-circumstances/${ecId}/determination-proposals`, proposerJwt, { outcomeCode: 'defer', studentReason: STUDENT, ...body });
    expect((await propose({})).statusCode).toBe(400); // the reason code is required
    expect((await propose({ reasonCode: 'because-i-said-so' })).statusCode).toBe(422);
    expect((await propose({ reasonCode: 'other' })).body).toContain('A reason of Other needs a note');
    expect((await propose({ reasonCode: 'evidence-meets-policy', reasonNoteClassificationCode: 'regulatory' })).statusCode).toBe(422);
    expect((await propose({ reasonCode: 'evidence-meets-policy', reasonNote: 'Checked the dates', reasonNoteClassificationCode: 'top-secret' })).statusCode).toBe(422);

    // A note without a classification is restricted case material.
    const noted = await propose({ reasonCode: 'evidence-meets-policy', reasonNote: 'Dates checked against the assessment calendar' });
    expect(noted.statusCode, noted.body).toBe(201);
    expect(noted.json()).toMatchObject({ reasonCode: 'evidence-meets-policy', reasonNote: 'Dates checked against the assessment calendar', reasonNoteClassificationCode: 'restricted-case' });
    expect((await call('POST', `/ec-determinations/${noted.json<{ id: string }>().id}/decision`, deciderJwt, { decisionCode: 'not-upheld' })).statusCode).toBe(200);

    const bare = await propose({ reasonCode: 'evidence-meets-policy' });
    expect(bare.json()).toMatchObject({ reasonCode: 'evidence-meets-policy', reasonNote: null, reasonNoteClassificationCode: null });

    // The database refuses a note with no classification.
    await expect(ctx.db.execute(sql`UPDATE ec_determination SET reason_note = 'x', reason_note_classification_code = NULL WHERE id = ${bare.json<{ id: string }>().id}::uuid`)).rejects.toThrow();
  });

  it('no action explains why the claim was not upheld; a proposal that is not upheld sends nothing', async () => {
    const { personId, ecId } = await claim('ECN2');
    const first = await call('POST', `/exceptional-circumstances/${ecId}/determination-proposals`, proposerJwt, {
      outcomeCode: 'condone', reasonCode: 'other', reasonNote: INTERNAL, studentReason: 'The board will consider your circumstances.',
    });
    expect((await call('POST', `/ec-determinations/${first.json<{ id: string }>().id}/decision`, deciderJwt, { decisionCode: 'not-upheld' })).statusCode).toBe(200);
    expect(await notices(personId)).toHaveLength(0);

    const noAction = await call('POST', `/exceptional-circumstances/${ecId}/determination-proposals`, proposerJwt, {
      outcomeCode: 'no-action', reasonCode: 'other', reasonNote: INTERNAL, studentReason: 'The circumstances you describe happened after the assessment was submitted.',
    });
    expect(noAction.statusCode, noAction.body).toBe(201);
    expect((await call('POST', `/ec-determinations/${noAction.json<{ id: string }>().id}/decision`, deciderJwt, { decisionCode: 'upheld' })).statusCode).toBe(200);
    const [notice] = await notices(personId);
    expect(notice!.portal_title).toBe('Your exceptional circumstances claim has not been upheld');
    expect(notice!.portal_body).toContain('Reason: The circumstances you describe happened after the assessment was submitted.');
    expect(notice!.portal_body).toContain('Your marks and deadlines are unchanged.');
  });

  it('an outcome recorded with the claim needs a reason for the student before anything is recorded', async () => {
    const { personId } = await claim('ECN3');
    const enrolmentId = ((await ctx.db.execute(sql`SELECT id FROM enrolment WHERE person_id = ${personId}::uuid LIMIT 1`)) as unknown as Array<{ id: string }>)[0]!.id;
    const before = ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM exceptional_circumstances WHERE person_id = ${personId}::uuid`)) as unknown as Array<{ n: number }>)[0]!.n;
    const res = await call('POST', `/students/${personId}/exceptional-circumstances`, recorderJwt, { enrolmentId, outcomeCode: 'defer', determinationDate: '2027-11-10' });
    expect(res.statusCode).toBe(422);
    const after = ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM exceptional_circumstances WHERE person_id = ${personId}::uuid`)) as unknown as Array<{ n: number }>)[0]!.n;
    expect(after).toBe(before);
  });
});
