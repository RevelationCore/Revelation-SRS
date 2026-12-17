/**
 * BL-186 (BP-02-011/012 pre-review F5, institution F-9; SME-38):
 * - an approved leaver closure assigns the institution's retention schedule
 *   to the record, with the date it falls due;
 * - the account's grace is 90 days for a withdrawal as for a graduation;
 * - while an academic appeal, a complaint or an ombudsman case is open the
 *   account is kept limited, and it ends no sooner than 30 days after the
 *   last one closes. A hold can now be lifted.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { waiveClosureItems } from './helpers/leaver-closure.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let registry: string;
let secondRegistry: string;
let chair: string;
let dpo: string;
let admin: string;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

const iam = async (personId: string) => ((await ctx.db.execute(sql`
  SELECT payload, summary FROM delivery_item WHERE flow_code = 'F-SIS-IAM-01' AND person_id = ${personId} ORDER BY created_at, id`)) as unknown as Array<{ payload: Record<string, unknown>; summary: string }>);

const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  ctx = await startTestApp();
  registry = await ctx.makeJwt({ sub: 'bl186-registry', roles: ['registry-administrator'] });
  secondRegistry = await ctx.makeJwt({ sub: 'bl186-registry-2', roles: ['registry-administrator'] });
  chair = await ctx.makeJwt({ sub: 'bl186-chair', roles: ['exam-board-chair'] });
  dpo = await ctx.makeJwt({ sub: 'bl186-dpo', roles: ['dpo'] });
  admin = await ctx.makeJwt({ sub: 'bl186-admin', roles: ['tenant-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

/** A withdrawn student, ended on `endDate`. */
async function withdrawn(name: string, endDate: string): Promise<{ personId: string; enrolmentId: string }> {
  const personId = (await call('POST', '/students', registry, { legalFirstName: name, legalFamilyName: 'Leaver' })).json<{ personId: string }>().personId;
  const enrolmentId = (await call('POST', '/enrolments', registry, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22' }))
    .json<{ enrolmentId: string }>().enrolmentId;
  await ctx.fixture(sql`UPDATE enrolment SET status_code = 'withdrawn', actual_end_date = ${endDate} WHERE id = ${enrolmentId}::uuid AND recorded_until IS NULL`);
  return { personId, enrolmentId };
}

async function closeLeaver(enrolmentId: string): Promise<void> {
  const closure = (await call('POST', `/enrolments/${enrolmentId}/status-cases`, registry, { caseTypeCode: 'leaver-closure', requestedEffectiveDate: daysFromNow(0) })).json<{ statusCaseId: string }>();
  await waiveClosureItems(ctx, closure.statusCaseId, registry);
  const decided = await call('POST', `/status-cases/${closure.statusCaseId}/decision`, secondRegistry, { decisionCode: 'approved', reason: 'Closed' });
  expect(decided.statusCode, decided.body).toBe(200);
}

describe('leaver closure assigns retention (BL-186, F5)', () => {
  it('with no student-record schedule nothing is assigned; with one, the person gets it, due its period after the end of study', async () => {
    const before = await withdrawn('NoSchedule', '2026-07-31');
    await closeLeaver(before.enrolmentId);
    const none = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM retention_assignment WHERE entity_id = ${before.personId}::uuid`) as unknown as Array<{ n: number }>;
    expect(none[0]!.n).toBe(0);

    await call('POST', '/retention-schedules', dpo, { entityType: 'student-record', retentionPeriodMonths: '72' });
    const after = await withdrawn('WithSchedule', '2026-07-31');
    await closeLeaver(after.enrolmentId);
    const rows = await ctx.db.execute(sql`
      SELECT ra.entity_type, ra.scheduled_disposal_date::text AS due, rs.entity_type AS record_class
      FROM retention_assignment ra JOIN retention_schedule rs ON rs.id = ra.retention_schedule_id
      WHERE ra.entity_id = ${after.personId}::uuid`) as unknown as Array<Record<string, string>>;
    expect(rows).toEqual([{ entity_type: 'person', due: '2032-07-31', record_class: 'student-record' }]);
  });
});

describe('the leaver account follows open appeals, complaints and ombudsman cases (SME-38)', () => {
  it('ends 90 days after closure by default for a withdrawal', async () => {
    const who = await withdrawn('Default', '2026-11-30');
    await closeLeaver(who.enrolmentId);
    const last = (await iam(who.personId)).at(-1)!;
    expect(last.payload).toMatchObject({ accessLevel: 'ended', effectiveFrom: `${daysFromNow(90)}T00:00:00.000Z` });
  });

  it('an appeal open at closure keeps the account limited; once decided, the account ends after the grace', async () => {
    const who = await withdrawn('Appealing', '2026-11-30');
    const appeal = await call('POST', `/enrolments/${who.enrolmentId}/correction-cases`, chair, { caseTypeCode: 'appeal' });
    expect(appeal.statusCode, appeal.body).toBe(201);
    await closeLeaver(who.enrolmentId);
    const kept = (await iam(who.personId)).at(-1)!;
    expect(kept.payload).toMatchObject({ accessLevel: 'limited' });
    expect(kept.summary).toContain('while a case is open');

    const decided = await call('PATCH', `/correction-cases/${appeal.json<{ caseId: string }>().caseId}/status`, chair, { statusCode: 'not-upheld' });
    expect(decided.statusCode, decided.body).toBe(204);
    expect((await iam(who.personId)).at(-1)!.payload).toMatchObject({ accessLevel: 'ended', effectiveFrom: `${daysFromNow(90)}T00:00:00.000Z` });
  });

  it('an ombudsman hold placed after closure reopens a limited account; lifting it ends the account 30 days later when that is after the grace', async () => {
    await call('PATCH', '/tenant/configuration', admin, { access: { graceDays: { withdrawn: 10, graduated: 90 } } });
    const who = await withdrawn('Ombudsman', '2026-11-30');
    await closeLeaver(who.enrolmentId);
    expect((await iam(who.personId)).at(-1)!.payload).toMatchObject({ accessLevel: 'ended', effectiveFrom: `${daysFromNow(10)}T00:00:00.000Z` });

    const [schedule] = await ctx.db.execute(sql`SELECT id FROM retention_schedule WHERE tenant_id = ${ctx.tenantId}::uuid LIMIT 1`) as unknown as Array<{ id: string }>;
    const assignment = await call('POST', `/retention-schedules/${schedule!.id}/assignments`, dpo, { entityType: 'person', entityId: who.personId });
    const bad = await call('POST', `/retention-assignments/${assignment.json<{ retentionAssignmentId: string }>().retentionAssignmentId}/holds`, dpo, { holdReasonCode: 'oia' });
    expect(bad.statusCode).toBe(422);
    const hold = await call('POST', `/retention-assignments/${assignment.json<{ retentionAssignmentId: string }>().retentionAssignmentId}/holds`, dpo, { holdReasonCode: 'ombudsman-case' });
    expect(hold.statusCode, hold.body).toBe(201);
    expect((await iam(who.personId)).at(-1)!.payload).toMatchObject({ accessLevel: 'limited' });

    const holdId = hold.json<{ holdId: string }>().holdId;
    const lifted = await call('POST', `/retention-holds/${holdId}/lift`, dpo);
    expect(lifted.statusCode, lifted.body).toBe(200);
    expect((await call('POST', `/retention-holds/${holdId}/lift`, dpo)).statusCode).toBe(409);
    const ended = (await iam(who.personId)).at(-1)!;
    expect(ended.payload).toMatchObject({ accessLevel: 'ended', effectiveFrom: `${daysFromNow(30)}T00:00:00.000Z` });
    expect(ended.summary).toContain('30 days after the last appeal, complaint or ombudsman case closed');
    const [row] = await ctx.db.execute(sql`SELECT lifted_by FROM record_hold WHERE id = ${holdId}::uuid`) as unknown as Array<{ lifted_by: string }>;
    expect(row!.lifted_by).toBe('bl186-dpo');
  });

  it('a hold or appeal for someone with no leaver closure changes nothing', async () => {
    const personId = (await call('POST', '/students', registry, { legalFirstName: 'Still', legalFamilyName: 'Studying' })).json<{ personId: string }>().personId;
    const enrolmentId = (await call('POST', '/enrolments', registry, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2026-27', startDate: '2026-09-21' })).json<{ enrolmentId: string }>().enrolmentId;
    const before = (await iam(personId)).length;
    expect((await call('POST', `/enrolments/${enrolmentId}/correction-cases`, chair, { caseTypeCode: 'appeal' })).statusCode).toBe(201);
    expect((await iam(personId)).length).toBe(before);
  });
});
