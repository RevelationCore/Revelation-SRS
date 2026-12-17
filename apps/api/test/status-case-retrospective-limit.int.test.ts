import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

/**
 * BL-216 (SME-30, A-81): a status change dated further back than
 * statusCase.retrospectiveLimitDays (default 30) needs a reason code and a
 * second status-case:decide holder; the decider sees the funding effect
 * first; the limit is the institution's setting.
 */

let ctx: TestApp;
let opener: string;
let deciderA: string;
let deciderB: string;
let admin: string;
const DAY = 86_400_000;
/** The London calendar date n days before today, by calendar days (subtracting n × 24 h crosses a clock change near midnight). */
const daysAgo = (n: number) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  ctx = await startTestApp();
  opener = await ctx.makeJwt({ sub: 'retro-opener', roles: ['registry-administrator'] });
  deciderA = await ctx.makeJwt({ sub: 'retro-decider-a', roles: ['registry-administrator'] });
  deciderB = await ctx.makeJwt({ sub: 'retro-decider-b', roles: ['registry-administrator'] });
  admin = await ctx.makeJwt({ sub: 'retro-admin', roles: ['tenant-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

/** A funded student whose enrolment record began a year ago, with a withdrawal case dated `back` days ago. */
async function withdrawalCase(name: string, back: number): Promise<{ enrolmentId: string; statusCaseId: string; date: string }> {
  const personId = (await call('POST', '/students', opener, { legalFirstName: name, legalFamilyName: 'Retro' })).json<{ personId: string }>().personId;
  const enrolment = await call('POST', '/enrolments', opener, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22', slcReference: 'SLC7654321' });
  expect(enrolment.statusCode, enrolment.body).toBe(201);
  const enrolmentId = enrolment.json<{ enrolmentId: string }>().enrolmentId;
  const from = new Date(Date.now() - 365 * DAY);
  await ctx.fixture(sql`UPDATE enrolment SET valid_from = ${from}, recorded_at = ${from} WHERE id = ${enrolmentId}::uuid`);
  const date = daysAgo(back);
  const opened = await call('POST', `/enrolments/${enrolmentId}/status-cases`, opener, {
    caseTypeCode: 'withdrawal', initiatedByCode: 'institution', requestedEffectiveDate: date, institutionalOutcomeRef: `late:${name}`,
  });
  expect(opened.statusCode, opened.body).toBe(201);
  return { enrolmentId, statusCaseId: opened.json<{ statusCaseId: string }>().statusCaseId, date };
}
const statusAt = async (enrolmentId: string, at?: Date) => (await ctx.app.enrolmentService.getEnrolment(enrolmentId, ctx.tenantId, at))!.statusCode;

describe('the retrospective limit (BL-216)', () => {
  it('within the limit, one decider approves and the change applies', async () => {
    const c = await withdrawalCase('Within', 10);
    const decided = await call('POST', `/status-cases/${c.statusCaseId}/decision`, deciderA, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', studentReason: 'We have records showing you stopped studying.', reason: 'Withdrew' });
    expect(decided.statusCode, decided.body).toBe(200);
    expect(decided.json()).toMatchObject({ statusCode: 'approved', retrospectiveProposal: null });
    expect(await statusAt(c.enrolmentId)).toBe('withdrawn');
  });

  it('beyond it: shows the funding effect, needs a reason code, holds the approval, and a second person confirms', async () => {
    const c = await withdrawalCase('Beyond', 60);
    const check = await call('GET', `/status-cases/${c.statusCaseId}/retrospective-check?effectiveDate=${c.date}`, deciderA);
    expect(check.statusCode, check.body).toBe(200);
    expect(check.json()).toMatchObject({ daysBack: 60, limitDays: 30, beyondLimit: true, effect: { slcFunded: true } });
    expect(check.json<{ effect: { notes: string[] } }>().effect.notes.join(' ')).toMatch(/Student Loans Company .* 60 days ago/);

    const noCode = await call('POST', `/status-cases/${c.statusCaseId}/decision`, deciderA, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', studentReason: 'We have records showing you stopped studying.', reason: 'Stopped attending' });
    expect(noCode.statusCode).toBe(422);
    expect(noCode.body).toMatch(/retrospectiveLimitDays/);
    expect((await call('POST', `/status-cases/${c.statusCaseId}/decision`, deciderA, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', studentReason: 'We have records showing you stopped studying.', reason: 'x', retrospectiveReasonCode: 'not-a-reason' })).statusCode).toBe(422);

    const proposed = await call('POST', `/status-cases/${c.statusCaseId}/decision`, deciderA, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', studentReason: 'We have records showing you stopped studying.', reason: 'Stopped attending', retrospectiveReasonCode: 'attendance-evidence' });
    expect(proposed.statusCode, proposed.body).toBe(200);
    expect(proposed.json()).toMatchObject({
      statusCode: 'requested', retrospectiveReasonCode: 'attendance-evidence', retrospectiveProposedBy: 'retro-decider-a',
      retrospectiveProposal: { effectiveDate: c.date, daysBack: 60, limitDays: 30, decisionReason: 'Stopped attending' },
    });
    // Nothing has changed yet.
    expect(await statusAt(c.enrolmentId)).toBe('enrolled');

    // Not the proposer, and not the person who opened the case.
    expect((await call('POST', `/status-cases/${c.statusCaseId}/retrospective-confirmation`, deciderA)).statusCode).toBe(409);
    expect((await call('POST', `/status-cases/${c.statusCaseId}/retrospective-confirmation`, opener)).statusCode).toBe(409);

    const confirmed = await call('POST', `/status-cases/${c.statusCaseId}/retrospective-confirmation`, deciderB);
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(confirmed.json()).toMatchObject({ statusCode: 'approved', approvedEffectiveDate: c.date, decidedBy: 'retro-decider-b', retrospectiveConfirmedBy: 'retro-decider-b' });
    expect(await statusAt(c.enrolmentId)).toBe('withdrawn');
    expect(await statusAt(c.enrolmentId, new Date(Date.now() - 70 * DAY))).toBe('enrolled');
    const [audit] = await ctx.db.execute(sql`SELECT reason_text FROM audit_record WHERE entity_id = ${c.statusCaseId}::uuid AND reason_text LIKE 'Retrospective approval confirmed%'`) as unknown as Array<{ reason_text: string }>;
    expect(audit).toBeDefined();
  });

  it("is the institution's setting: a 90-day limit lets 60 days through, and a bad value is refused", async () => {
    expect((await call('PATCH', '/tenant/configuration', admin, { statusCase: { retrospectiveLimitDays: -1 } })).statusCode).toBe(422);
    expect((await call('PATCH', '/tenant/configuration', admin, { statusCase: { retrospectiveLimitDays: 90 } })).statusCode).toBe(200);
    try {
      const c = await withdrawalCase('Configured', 60);
      const decided = await call('POST', `/status-cases/${c.statusCaseId}/decision`, deciderA, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', studentReason: 'We have records showing you stopped studying.', reason: 'Withdrew' });
      expect(decided.statusCode, decided.body).toBe(200);
      expect(decided.json()).toMatchObject({ statusCode: 'approved', retrospectiveProposal: null });
    } finally {
      await call('PATCH', '/tenant/configuration', admin, { statusCase: null });
    }
  });

  it("who confirms is the institution's choice of role (statusCase.retrospectiveConfirmerRoles), and it is always someone else", async () => {
    const approver = await ctx.makeJwt({ sub: 'retro-approver', roles: ['programme-approver'] });
    expect((await call('PATCH', '/tenant/configuration', admin, { statusCase: { retrospectiveConfirmerRoles: ['student'] } })).statusCode).toBe(422);
    expect((await call('PATCH', '/tenant/configuration', admin, { statusCase: { retrospectiveConfirmerRoles: [] } })).statusCode).toBe(422);
    // A larger institution: registry proposes, only a programme approver confirms.
    expect((await call('PATCH', '/tenant/configuration', admin, { statusCase: { retrospectiveConfirmerRoles: ['programme-approver'] } })).statusCode).toBe(200);
    try {
      const c = await withdrawalCase('Senior', 60);
      const proposed = await call('POST', `/status-cases/${c.statusCaseId}/decision`, deciderA, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', studentReason: 'We have records showing you stopped studying.', reason: 'Late notice', retrospectiveReasonCode: 'late-notification' });
      expect(proposed.json()).toMatchObject({ statusCode: 'requested', retrospectiveConfirmerRoles: ['programme-approver'] });
      const refused = await call('POST', `/status-cases/${c.statusCaseId}/retrospective-confirmation`, deciderB);
      expect(refused.statusCode).toBe(403);
      expect(refused.body).toMatch(/retrospectiveConfirmerRoles/);
      const confirmed = await call('POST', `/status-cases/${c.statusCaseId}/retrospective-confirmation`, approver);
      expect(confirmed.statusCode, confirmed.body).toBe(200);
      expect(confirmed.json()).toMatchObject({ statusCode: 'approved', retrospectiveConfirmedBy: 'retro-approver' });
    } finally {
      await call('PATCH', '/tenant/configuration', admin, { statusCase: null });
    }
  });
});
