import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ratifyThroughDecision } from './helpers/board-ratification.js';
import { signOffAsExternalExaminer } from './helpers/external-examiner.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

/**
 * BL-266: the external examiner's sign-off is their own act, under an
 * appointment; qualified or withheld sign-offs do not count; queries are logged.
 * BL-267: an examiner reads only the boards of a current appointment.
 * BL-556 (SME-47): their view of the pack shows student numbers, approved EC
 * and misconduct findings as indicators only, and never an open case.
 */
let ctx: TestApp;
let staff: string;
let chair: string;
let seq = 0;

beforeAll(async () => {
  ctx = await startTestApp();
  staff = await ctx.makeJwt();
  chair = await ctx.makeJwt({ sub: 'ee-chair', roles: ['exam-board-chair'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

async function call<T = Record<string, string>>(method: 'GET' | 'POST', url: string, token: string, payload?: Record<string, unknown>) {
  const res = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: (res.body ? res.json<T>() : undefined) as T, raw: res.body };
}
async function ok<T = Record<string, string>>(method: 'GET' | 'POST', url: string, token: string, payload?: Record<string, unknown>) {
  const r = await call<T>(method, url, token, payload);
  expect(r.status, `${method} ${url}: ${r.raw}`).toBeLessThan(300);
  return r.body;
}

/** A module board with one candidate who has an approved and a pending EC, one finding and one open misconduct case. */
async function board() {
  const code = `EE${++seq}`;
  const { personId } = await ok('POST', '/students', staff, { legalFirstName: `Secret${code}`, legalFamilyName: 'Candidate' });
  const { enrolmentId } = await ok('POST', '/enrolments', staff, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2027-28', startDate: '2027-09-20' });
  const { moduleId } = await ok('POST', '/modules', staff, { code, title: `${code} Module`, creditValue: 20 });
  const { academicPeriodId } = await ok('POST', '/academic-periods', staff, { academicYear: '2027-28', periodCode: `${code}-S1`, periodTypeCode: 'semester', startDate: '2027-09-20', endDate: '2028-01-14' });
  const { moduleOfferingId } = await ok('POST', '/module-offerings', staff, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 10 });
  const { moduleRegistrationId } = await ok('POST', '/module-registrations', staff, { enrolmentId, moduleOfferingId, registrationDate: '2027-10-01' });
  const { assessmentComponentId } = await ok('POST', `/module-offerings/${moduleOfferingId}/components`, staff, { componentTypeCode: 'coursework', title: 'Essay', weighting: 100 });
  const { markId } = await ok('POST', `/module-registrations/${moduleRegistrationId}/marks`, staff, { assessmentComponentId, rawMark: 58 });

  const decider = await ctx.makeJwt({ sub: 'ee-ec-decider', roles: ['ec-decision-maker'] });
  for (const outcomeCode of ['defer', 'no-action']) {
    const { determinationId } = await ok('POST', `/students/${personId}/exceptional-circumstances`, staff, {
      enrolmentId, moduleOfferingId, outcomeCode, studentReason: 'EC-PRIVATE-NARRATIVE', determinationDate: '2027-11-10',
    });
    await ok('POST', `/ec-determinations/${determinationId}/decision`, decider, { decisionCode: 'upheld' });
  }
  await ok('POST', `/students/${personId}/misconduct-outcomes`, staff, {
    enrolmentId, caseReference: `AI-FOUND-${code}`, penaltyCode: 'mark-cap', effectiveDate: '2027-11-20',
    penaltyEffects: [{ targetEntityType: 'mark', targetEntityId: markId, penaltyDetail: 'PENALTY-PRIVATE-DETAIL' }],
  });
  await ok('POST', `/students/${personId}/misconduct-outcomes`, staff, {
    enrolmentId, caseReference: `AI-OPEN-${code}`, caseStatusCode: 'open', penaltyCode: 'module-fail', effectiveDate: '2027-11-21',
  });
  const { examBoardId } = await ok('POST', '/exam-boards', staff, { boardTypeCode: 'module', academicYear: '2027-28', academicPeriodId, meetingDate: '2028-02-10' });
  await ok('POST', `/exam-boards/${examBoardId}/data-pack`, staff, {});
  return { examBoardId, personId, enrolmentId, moduleOfferingId, markId, code };
}

async function examiner(examBoardIds: string[], term = { termStart: '2000-01-01', termEnd: '2099-12-31' }) {
  const { personId } = await ok('POST', '/students', staff, { legalFirstName: 'Ext', legalFamilyName: `Examiner${++seq}` });
  const { appointmentId } = await ok('POST', '/external-examiner-appointments', staff, { examinerPersonId: personId, homeInstitution: 'University of Elsewhere', examBoardIds, ...term });
  const jwt = await ctx.makeJwt({ sub: `ee-${personId}`, roles: ['external-examiner'], srsPersonId: personId });
  return { personId: personId!, appointmentId: appointmentId!, jwt };
}

describe('BL-267: an external examiner reads only the boards of a current appointment', () => {
  it('lists and reads appointed boards, and nothing else', async () => {
    const mine = await board();
    const other = await board();
    const ee = await examiner([mine.examBoardId]);

    const listed = await ok<Array<{ examBoardId: string }>>('GET', '/exam-boards', ee.jwt);
    expect(listed.map((b) => b.examBoardId)).toEqual([mine.examBoardId]);
    expect((await call('GET', `/exam-boards/${mine.examBoardId}`, ee.jwt)).status).toBe(200);
    expect((await call('GET', `/exam-boards/${other.examBoardId}`, ee.jwt)).status).toBe(404);
    expect((await call('GET', `/exam-boards/${other.examBoardId}/external-view`, ee.jwt)).status).toBe(404);
    expect((await call('GET', `/exam-boards/${other.examBoardId}/candidates/${other.enrolmentId}`, ee.jwt)).status).toBe(404);
  });

  it('holds no tenant-wide student, enrolment, registration or mark read', async () => {
    const b = await board();
    const ee = await examiner([b.examBoardId]);
    expect((await call('GET', `/students/${b.personId}`, ee.jwt)).status).toBe(403);
    expect((await call('GET', `/enrolments/${b.enrolmentId}`, ee.jwt)).status).toBe(403);
    expect((await call('GET', `/students/${b.personId}/exceptional-circumstances`, ee.jwt)).status).toBe(403);
  });

  it('loses access when the appointment ends or is out of term', async () => {
    const b = await board();
    const ended = await examiner([b.examBoardId]);
    await ok('POST', `/external-examiner-appointments/${ended.appointmentId}/end`, staff, { reason: 'Conflict of interest declared' });
    expect((await call('GET', `/exam-boards/${b.examBoardId}`, ended.jwt)).status).toBe(404);

    const future = await examiner([b.examBoardId], { termStart: '2098-01-01', termEnd: '2099-12-31' });
    expect((await call('GET', `/exam-boards/${b.examBoardId}`, future.jwt)).status).toBe(404);
    expect(await ok<unknown[]>('GET', '/exam-boards', future.jwt)).toEqual([]);
  });

  it('a pack is read through its own board', async () => {
    const b = await board();
    const other = await board();
    const { dataPackId } = await ok('GET', `/exam-boards/${other.examBoardId}/data-pack`, staff);
    expect((await call('GET', `/exam-boards/${b.examBoardId}/data-packs/${dataPackId}/candidates/${other.enrolmentId}`, staff)).status).toBe(404);
  });
});

describe('BL-556: the external view of the pack (SME-47)', () => {
  it('shows student numbers, approved EC and findings as indicators only, and no open case', async () => {
    const b = await board();
    const ee = await examiner([b.examBoardId]);
    const view = await call<{ showNames: boolean; candidates: Array<Record<string, unknown>> }>('GET', `/exam-boards/${b.examBoardId}/external-view`, ee.jwt);
    expect(view.status).toBe(200);
    expect(view.body.showNames).toBe(false);
    const [candidate] = view.body.candidates;
    expect(candidate!['candidate']).toEqual({ enrolmentId: b.enrolmentId, studentNumber: expect.any(String) as string });
    expect(candidate!['exceptionalCircumstances']).toEqual([{ outcomeCode: 'defer', moduleOfferingId: b.moduleOfferingId }]);
    expect(candidate!['misconductFindings']).toEqual([{ penaltyCode: 'mark-cap', effects: [{ targetEntityType: 'mark', targetEntityId: b.markId }] }]);
    expect(candidate!['adjustments']).toBeUndefined();
    for (const hidden of [`Secret${b.code}`, 'EC-PRIVATE-NARRATIVE', `AI-FOUND-${b.code}`, `AI-OPEN-${b.code}`, 'module-fail', 'PENALTY-PRIVATE-DETAIL', b.personId]) {
      expect(view.raw).not.toContain(hidden);
    }

    // The single-candidate read gives the examiner the same view; staff keep the full profile.
    const one = await call<{ personId: string | null; profileData: Record<string, unknown> }>('GET', `/exam-boards/${b.examBoardId}/candidates/${b.enrolmentId}`, ee.jwt);
    expect(one.body.personId).toBeNull();
    expect(one.raw).not.toContain(`AI-OPEN-${b.code}`);
    const full = await call('GET', `/exam-boards/${b.examBoardId}/candidates/${b.enrolmentId}`, staff);
    expect(full.raw).toContain(`AI-OPEN-${b.code}`);
  });

  it('shows names only when the institution chooses to', async () => {
    const b = await board();
    const ee = await examiner([b.examBoardId]);
    await ctx.db.execute(sql`UPDATE tenant SET configuration = configuration || '{"examBoard":{"externalView":{"showNames":true}}}'::jsonb WHERE id = ${ctx.tenantId}::uuid`);
    try {
      const view = await call('GET', `/exam-boards/${b.examBoardId}/external-view`, ee.jwt);
      expect(view.raw).toContain(`Secret${b.code}`);
    } finally {
      await ctx.db.execute(sql`UPDATE tenant SET configuration = configuration - 'examBoard' WHERE id = ${ctx.tenantId}::uuid`);
    }
  });
});

describe('BL-266: the examiner signs off as themselves', () => {
  it('records the examiner\'s own sign-off; the chair may only record one for a named examiner, with a reason', async () => {
    const b = await board();
    const ee = await examiner([b.examBoardId]);
    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, chair, { commentary: 'For them' })).status).toBe(422);
    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, chair, { examinerPersonId: ee.personId })).status).toBe(422);
    const stranger = await ok('POST', '/students', staff, { legalFirstName: 'Not', legalFamilyName: 'Appointed' });
    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, chair, { examinerPersonId: stranger.personId, onBehalfReason: 'Signed on paper' })).status).toBe(422);

    await ok('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, chair, { examinerPersonId: ee.personId, onBehalfReason: 'Signed the paper form at the meeting' });
    await ok('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, ee.jwt, { commentary: 'Content with the board' });
    const history = await ok<Array<Record<string, unknown>>>('GET', `/exam-boards/${b.examBoardId}/external-examiner-signoffs`, chair);
    expect(history).toEqual([
      expect.objectContaining({ examinerPersonId: ee.personId, recordedBy: 'ee-chair', onBehalfReason: 'Signed the paper form at the meeting' }),
      expect.objectContaining({ examinerPersonId: ee.personId, recordedBy: `ee-${ee.personId}`, onBehalfReason: null, statusCode: 'signed-off' }),
    ]);
  });

  it('an examiner outside the board cannot sign it off', async () => {
    const b = await board();
    const other = await board();
    const ee = await examiner([other.examBoardId]);
    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, ee.jwt, {})).status).toBe(404);
  });

  it('a qualified or withheld sign-off says why and does not let the board ratify', async () => {
    const b = await board();
    const ee = await examiner([b.examBoardId]);
    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, ee.jwt, { statusCode: 'withheld' })).status).toBe(422);
    await ok('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, ee.jwt, { statusCode: 'withheld', reason: 'The moderation sample was missing' });
    const refused = await ratifyThroughDecision(ctx, chair, b.examBoardId);
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('withheld');

    await ok('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, ee.jwt, { statusCode: 'signed-off', commentary: 'Sample received' });
    expect((await ratifyThroughDecision(ctx, chair, b.examBoardId)).statusCode).toBe(204);
    // Ratified: no more sign-offs.
    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-signoff`, ee.jwt, {})).status).toBe(409);
  });

  it('the shared helper signs off as an appointed examiner', async () => {
    const b = await board();
    const { examinerPersonId } = await signOffAsExternalExaminer(ctx, b.examBoardId);
    expect(examinerPersonId).toBeTruthy();
  });
});

describe('BL-266: the query log', () => {
  it('logs an examiner\'s queries and the answers; examiners see only their own', async () => {
    const b = await board();
    const ee = await examiner([b.examBoardId]);
    const other = await examiner([b.examBoardId]);
    const { queryId } = await ok('POST', `/exam-boards/${b.examBoardId}/external-examiner-queries`, ee.jwt, { queryText: 'Why was the capped mark not condoned?' });
    await ok('POST', `/exam-boards/${b.examBoardId}/external-examiner-queries`, other.jwt, { queryText: 'Second examiner query' });

    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-queries/${queryId}/response`, ee.jwt, { responseText: 'Self-answer' })).status).toBe(403);
    await ok('POST', `/exam-boards/${b.examBoardId}/external-examiner-queries/${queryId}/response`, staff, { responseText: 'The finding was upheld by the panel.' });
    expect((await call('POST', `/exam-boards/${b.examBoardId}/external-examiner-queries/${queryId}/response`, staff, { responseText: 'Again' })).status).toBe(409);

    const own = await ok<Array<Record<string, unknown>>>('GET', `/exam-boards/${b.examBoardId}/external-examiner-queries`, ee.jwt);
    expect(own).toEqual([expect.objectContaining({ queryId, responseText: 'The finding was upheld by the panel.' })]);
    expect(await ok<unknown[]>('GET', `/exam-boards/${b.examBoardId}/external-examiner-queries`, staff)).toHaveLength(2);
    expect((await call('POST', `/exam-boards/${randomUUID()}/external-examiner-queries`, ee.jwt, { queryText: 'x' })).status).toBe(404);
  });

  it('appointments are listed for staff and for the examiner themselves', async () => {
    const b = await board();
    const ee = await examiner([b.examBoardId]);
    expect(await ok<Array<{ appointmentId: string }>>('GET', '/external-examiner-appointments/mine', ee.jwt)).toEqual([expect.objectContaining({ appointmentId: ee.appointmentId, examBoardIds: [b.examBoardId] })]);
    expect(await ok<Array<{ appointmentId: string }>>('GET', `/external-examiner-appointments?examBoardId=${b.examBoardId}`, chair)).toEqual([expect.objectContaining({ appointmentId: ee.appointmentId })]);
    expect((await call('GET', '/external-examiner-appointments', ee.jwt)).status).toBe(403);
    expect((await call('POST', '/external-examiner-appointments', chair, { examinerPersonId: ee.personId, homeInstitution: 'X', termStart: '2027-01-01', termEnd: '2026-01-01', examBoardIds: [b.examBoardId] })).status).toBe(403);
    expect((await call('POST', '/external-examiner-appointments', staff, { examinerPersonId: ee.personId, homeInstitution: 'X', termStart: '2027-01-01', termEnd: '2026-01-01', examBoardIds: [b.examBoardId] })).status).toBe(422);
  });
});
