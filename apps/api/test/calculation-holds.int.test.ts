/**
 * ADR-040 4.4 (BL-615): a calculation about a student whose processing is
 * paused is held: no figure is produced, and it is calculated again at its
 * next run once the restriction is lifted or its family released. A
 * no-automated-decision restriction does not hold a calculation, because a
 * person already decides what it informs. (The board pack:
 * exam-entries.int.test.ts.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ sub: 'calc-dpo', roles: ['dpo'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST', url: string, token = jwt, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });

async function student(): Promise<{ personId: string; enrolmentId: string }> {
  const personId = (await call('POST', '/students', jwt, { legalFirstName: 'Calc', legalFamilyName: 'Held' })).json<{ personId: string }>().personId;
  const enrolmentId = (await call('POST', '/enrolments', jwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2026-27', startDate: '2026-09-21' })).json<{ enrolmentId: string }>().enrolmentId;
  return { personId, enrolmentId };
}
const restrict = async (personId: string, restrictionTypeCode: string) =>
  (await call('POST', '/rights-restrictions', dpoJwt, { personId, restrictionTypeCode })).json<{ restrictionId: string }>().restrictionId;
const held = (res: { statusCode: number; body: string }) => res.statusCode === 409 && /calculation-held/.test(res.body);

describe('calculations held while processing is paused (ADR-040 4.4, BL-615)', () => {
  it('the classification is held, and calculated again once rules:award is released', async () => {
    const s = await student();
    expect(held(await call('GET', `/enrolments/${s.enrolmentId}/classification`))).toBe(false);
    const restrictionId = await restrict(s.personId, 'processing-paused');
    const refused = await call('GET', `/enrolments/${s.enrolmentId}/classification`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ type: string; detail: string }>()).toMatchObject({ type: 'https://srs.example.com/errors/calculation-held', detail: expect.stringMatching(/classification is held/) as unknown });
    expect((await call('POST', `/rights-restrictions/${restrictionId}/releases`, dpoJwt, { flowCode: 'rules:award', groundCode: 'consent' })).statusCode).toBe(201);
    expect(held(await call('GET', `/enrolments/${s.enrolmentId}/classification`))).toBe(false);
  });

  it('the progression calculation is held, and runs again once the restriction is lifted', async () => {
    const s = await student();
    const restrictionId = await restrict(s.personId, 'processing-paused');
    const refused = await call('POST', `/enrolments/${s.enrolmentId}/progression`, jwt, { academicYear: '2026-27' });
    expect(held(refused)).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect((await ctx.app.inject({ method: 'PATCH', url: `/api/v1/rights-restrictions/${restrictionId}/lift`, headers: { authorization: `Bearer ${dpoJwt}` }, payload: { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() } })).statusCode).toBe(204);
    expect(held(await call('POST', `/enrolments/${s.enrolmentId}/progression`, jwt, { academicYear: '2026-27' }))).toBe(false);
  });

  it('a no-automated-decision restriction does not hold a calculation a person decides on', async () => {
    const s = await student();
    await restrict(s.personId, 'no-automated-decision');
    expect(held(await call('GET', `/enrolments/${s.enrolmentId}/classification`))).toBe(false);
    expect(held(await call('POST', `/enrolments/${s.enrolmentId}/progression`, jwt, { academicYear: '2026-27' }))).toBe(false);
  });
});
