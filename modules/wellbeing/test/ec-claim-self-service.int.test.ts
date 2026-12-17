import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestWellbeingApp } from './helpers/test-db.js';

/**
 * BL-253 (pre-review EB-1, ADR-028): a student's exceptional-circumstances
 * claim, and their account of it, are submitted to this module, the EC case
 * system, and never stored in core SRS. They see their own claims, never
 * another student's, and never the evidence reviews or the decision's rationale.
 */

const STUDENT = '00000000-0000-4000-8000-0000000002a1';
const OTHER = '00000000-0000-4000-8000-0000000002a2';
const ENROLMENT = '00000000-0000-4000-8000-0000000002a3';

let ctx: TestWellbeingApp;

beforeAll(async () => {
  ctx = await startTestApp();
}, 120_000);

afterAll(async () => {
  await ctx?.teardown();
});

const as = (roles: string[], srsPersonId: string | undefined, sub: string) =>
  ({ authorization: `Bearer ${ctx.makeJwt({ roles, sub, ...(srsPersonId ? { srsPersonId } : {}) })}` });
const student = () => as(['student'], STUDENT, 'kc-student-1');
const officer = () => as(['ec-case-officer'], undefined, 'kc-officer-1');

const own = { enrolmentId: ENROLMENT, assessmentPeriodRef: '2026-S1', affectedModuleCodes: ['CS101'], circumstancesNarrative: 'I was in hospital for two weeks.' };

describe('a student\'s own EC claims', () => {
  it('submits a claim with its narrative for the signed-in student, whatever person the body might name', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/ec-claims/own', headers: student(), payload: { ...own, personId: OTHER } });
    expect(res.statusCode, res.body).toBe(201);
    const { id } = res.json<{ id: string }>();

    const read = await ctx.app.inject({ method: 'GET', url: `/api/v1/ec-claims/${id}`, headers: as(['ec-case-officer'], undefined, 'kc-officer-1') });
    expect(read.json()).toMatchObject({ personId: STUDENT, statusCode: 'submitted', circumstancesNarrative: own.circumstancesNarrative, affectedModuleCodes: ['CS101'] });
  });

  it('lists only the student\'s own claims, with their own words, and nothing of the review', async () => {
    await ctx.app.inject({ method: 'POST', url: '/api/v1/ec-claims/own', headers: as(['student'], OTHER, 'kc-student-2'), payload: own });
    // A claim staff recorded for the student: listed, without the staff wording.
    await ctx.app.inject({ method: 'POST', url: '/api/v1/ec-claims', headers: officer(), payload: { ...own, personId: STUDENT, circumstancesNarrative: 'Officer notes on the call' } });

    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/ec-claims/own', headers: student() });
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: Array<Record<string, unknown>> }>().items;
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(items.every((c) => !('personId' in c) && !('evidenceReviews' in c) && !('determination' in c))).toBe(true);
    const narratives = items.map((c) => c['circumstancesNarrative']);
    expect(narratives).toContain(own.circumstancesNarrative);
    expect(narratives).not.toContain('Officer notes on the call');
    expect(items.some((c) => c['circumstancesNarrative'] === null)).toBe(true);
  });

  it('refuses staff and accounts with no linked person, and refuses an empty or over-long narrative', async () => {
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/ec-claims/own', headers: officer(), payload: own })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/ec-claims/own', headers: officer() })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/ec-claims/own', headers: as(['student'], undefined, 'kc-unlinked'), payload: own })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/ec-claims/own', headers: student(), payload: { ...own, circumstancesNarrative: '' } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/ec-claims/own', headers: student(), payload: { ...own, circumstancesNarrative: 'x'.repeat(4001) } })).statusCode).toBe(400);
  });
});
