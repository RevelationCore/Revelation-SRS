import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

/**
 * BL-464, from the BP-02-011/012 delegate review (N1, condition C4): the
 * disposal sweep used a hard-coded six years and ignored open appeals,
 * complaints and ombudsman cases. The period now comes from the
 * institution's schedules (none: nothing is disposed of, A-38), and any open
 * case about the person, an open appeal, or an appeal, complaint or
 * ombudsman hold keeps the record.
 *
 * The tests run in order: schedules only accumulate, and the longest wins.
 */

let ctx: TestApp;
let dpo: string;
let registry: string;

beforeAll(async () => {
  ctx = await startTestApp();
  dpo = await ctx.makeJwt({ sub: 'dpo-464', roles: ['dpo'] });
  registry = await ctx.makeJwt({ roles: ['registry-administrator'] });
  // Every enrolment generates fee records (BL-478): their class needs a period too.
  await ctx.db.execute(sql`
    INSERT INTO retention_schedule (tenant_id, entity_type, retention_period_months, trigger_event_code)
    VALUES (${ctx.tenantId}::uuid, 'finance-record', '72', 'end-of-study')`);
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

type Detail = { personId: string; action: string; reason?: string };
type Sweep = { periods: Array<{ recordClass: string; period: number | 'permanent' | null; source: string }>; eligible: number; details: Detail[] };
const periodOf = (s: Sweep, recordClass: string) => s.periods.find((p) => p.recordClass === recordClass)?.period;

function yearsAgo(years: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  return d.toISOString().slice(0, 10);
}

/** A student whose only enrolment was withdrawn `years` ago. */
async function leaver(name: string, years: number): Promise<{ personId: string; enrolmentId: string }> {
  const student = await ctx.app.inject({
    method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${registry}` },
    payload: { legalFirstName: name, legalFamilyName: 'Schedule' },
  });
  expect(student.statusCode, student.body).toBe(201);
  const personId = student.json<{ personId: string }>().personId;
  const enrolment = await ctx.app.inject({
    method: 'POST', url: '/api/v1/enrolments', headers: { authorization: `Bearer ${registry}` },
    payload: { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2012-13', startDate: '2012-09-20' },
  });
  expect(enrolment.statusCode, enrolment.body).toBe(201);
  const enrolmentId = enrolment.json<{ enrolmentId: string }>().enrolmentId;
  await ctx.fixture(sql`
    UPDATE enrolment SET status_code = 'withdrawn', actual_end_date = ${yearsAgo(years)}
    WHERE id = ${enrolmentId}::uuid AND tenant_id = ${ctx.tenantId}::uuid`);
  return { personId, enrolmentId };
}

async function schedule(months: string, trigger: 'end-of-study' | 'award-conferred'): Promise<void> {
  await ctx.db.execute(sql`
    INSERT INTO retention_schedule (tenant_id, entity_type, retention_period_months, trigger_event_code)
    VALUES (${ctx.tenantId}::uuid, ${trigger === 'end-of-study' ? 'student-record' : 'award-record'}, ${months}, ${trigger})`);
}

async function sweep(): Promise<Sweep> {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/admin/retention/enforce?dryRun=true', headers: { authorization: `Bearer ${dpo}` } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Sweep>();
}

const of = (s: Sweep, personId: string) => s.details.find((d) => d.personId === personId);

async function openCase(subjectType: 'person' | 'enrolment', subjectId: string, processId: string, statusCode: string): Promise<void> {
  await ctx.db.execute(sql`
    INSERT INTO business_case (id, valid_from, tenant_id, subject_type, subject_id, process_id, status_code, owner_id, actor_id)
    VALUES (gen_random_uuid(), now(), ${ctx.tenantId}::uuid, ${subjectType}, ${subjectId}::uuid, ${processId}, ${statusCode}, 'dpo-464', 'dpo-464')`);
}

async function award(who: { personId: string; enrolmentId: string }, awardDate: string): Promise<void> {
  await ctx.db.execute(sql`
    INSERT INTO award (id, valid_from, tenant_id, enrolment_id, person_id, source_case_id, qualification_code, classification_code, award_date, actor_id)
    VALUES (gen_random_uuid(), now(), ${ctx.tenantId}::uuid, ${who.enrolmentId}::uuid, ${who.personId}::uuid, gen_random_uuid(), 'BSc', 'pass', ${awardDate}, 'registry')`);
  await ctx.fixture(sql`UPDATE enrolment SET status_code = 'graduated' WHERE id = ${who.enrolmentId}::uuid`);
}

describe('disposal sweep periods and case holds (BL-464)', () => {
  it('with no end-of-study schedule, nobody is offered for disposal and no plan can be prepared', async () => {
    const old = await leaver('NoSchedule', 20);
    const s = await sweep();
    expect(periodOf(s, 'student-record')).toBeNull();
    expect(periodOf(s, 'award-record')).toBeNull();
    expect(of(s, old.personId)).toBeUndefined();
    const plan = await ctx.app.inject({ method: 'POST', url: '/api/v1/admin/retention/plans', headers: { authorization: `Bearer ${dpo}` } });
    expect(plan.statusCode).toBe(422);
    expect(plan.body).toContain('No student-record retention schedule');
  });

  it("the period is the institution's, and the longest schedule wins", async () => {
    await schedule('72', 'end-of-study');
    await schedule('120', 'end-of-study');
    const seven = await leaver('SevenYears', 7);
    const eleven = await leaver('ElevenYears', 11);
    const s = await sweep();
    expect(periodOf(s, 'student-record')).toBe(120);
    expect(of(s, seven.personId)).toBeUndefined();
    expect(of(s, eleven.personId)?.action).toBe('anonymised');
  });

  it('an open appeal, complaint, status case or ombudsman hold keeps the record; a closed case does not', async () => {
    const caseOnPerson = await leaver('ComplaintOpen', 11);
    await openCase('person', caseOnPerson.personId, 'BP-02-012', 'open');
    const caseOnEnrolment = await leaver('StatusCaseDecided', 11);
    await openCase('enrolment', caseOnEnrolment.enrolmentId, 'BP-02-009', 'decided');
    const closedCase = await leaver('CaseClosed', 11);
    await openCase('person', closedCase.personId, 'BP-02-012', 'closed');
    const appealing = await leaver('Appealing', 11);
    await ctx.db.execute(sql`
      INSERT INTO post_ratification_case (id, valid_from, tenant_id, enrolment_id, case_type_code, status_code, actor_id)
      VALUES (gen_random_uuid(), now(), ${ctx.tenantId}::uuid, ${appealing.enrolmentId}::uuid, 'appeal', 'open', 'registry')`);
    const dismissed = await leaver('AppealDismissed', 11);
    await ctx.db.execute(sql`
      INSERT INTO post_ratification_case (id, valid_from, tenant_id, enrolment_id, case_type_code, status_code, actor_id)
      VALUES (gen_random_uuid(), now(), ${ctx.tenantId}::uuid, ${dismissed.enrolmentId}::uuid, 'appeal', 'not-upheld', 'registry')`);
    // An OIA complaint is not held in the SRS: the records manager records a hold.
    const oia = await leaver('OiaHold', 11);
    const [sched] = await ctx.db.execute(sql`SELECT id FROM retention_schedule WHERE tenant_id = ${ctx.tenantId}::uuid LIMIT 1`) as unknown as Array<{ id: string }>;
    const [ra] = await ctx.db.execute(sql`
      INSERT INTO retention_assignment (tenant_id, retention_schedule_id, entity_type, entity_id)
      VALUES (${ctx.tenantId}::uuid, ${sched!.id}::uuid, 'person', ${oia.personId}::uuid) RETURNING id`) as unknown as Array<{ id: string }>;
    await ctx.db.execute(sql`
      INSERT INTO record_hold (tenant_id, retention_assignment_id, hold_reason_code, applied_by)
      VALUES (${ctx.tenantId}::uuid, ${ra!.id}::uuid, 'ombudsman-case', 'records-manager')`);

    const s = await sweep();
    expect(of(s, caseOnPerson.personId)).toEqual({ personId: caseOnPerson.personId, action: 'skipped-open-case', reason: 'open-case:BP-02-012' });
    expect(of(s, caseOnEnrolment.personId)).toEqual({ personId: caseOnEnrolment.personId, action: 'skipped-open-case', reason: 'open-case:BP-02-009' });
    expect(of(s, appealing.personId)).toEqual({ personId: appealing.personId, action: 'skipped-open-case', reason: 'open-appeal' });
    expect(of(s, oia.personId)?.action).toBe('skipped-hold');
    expect(of(s, closedCase.personId)?.action).toBe('anonymised');
    expect(of(s, dismissed.personId)?.action).toBe('anonymised');

    // C4: a closed leaver with an open OIA hold is not offered for disposal.
    const plan = await ctx.app.inject({ method: 'POST', url: '/api/v1/admin/retention/plans', headers: { authorization: `Bearer ${dpo}` } });
    expect(plan.statusCode, plan.body).toBe(201);
    const personIds = plan.json<{ personIds: string[] }>().personIds;
    for (const kept of [caseOnPerson, caseOnEnrolment, appealing, oia]) expect(personIds).not.toContain(kept.personId);
    expect(personIds).toContain(closedCase.personId);
    await ctx.app.inject({
      method: 'POST', url: `/api/v1/admin/retention/plans/${plan.json<{ planId: string }>().planId}/reject`,
      headers: { authorization: `Bearer ${await ctx.makeJwt({ sub: 'dpo-464-second', roles: ['dpo'] })}` },
      payload: { reason: 'test' },
    });
  });

  it('award holders: flagged for the DPO without an award-conferred schedule, then by its period, then kept if permanent', async () => {
    const recent = await leaver('AwardRecent', 11);
    await award(recent, yearsAgo(1));
    const older = await leaver('AwardOlder', 11);
    await award(older, yearsAgo(3));

    let s = await sweep();
    expect(periodOf(s, 'award-record')).toBeNull();
    expect(of(s, recent.personId)?.action).toBe('flagged-for-dpo');
    expect(of(s, older.personId)?.action).toBe('flagged-for-dpo');

    await schedule('24', 'award-conferred');
    s = await sweep();
    expect(periodOf(s, 'award-record')).toBe(24);
    expect(of(s, recent.personId)).toEqual({ personId: recent.personId, action: 'skipped-schedule', reason: 'not-due:award-record' });
    expect(of(s, older.personId)?.action).toBe('anonymised');

    await schedule('permanent', 'award-conferred');
    s = await sweep();
    expect(periodOf(s, 'award-record')).toBe('permanent');
    expect(of(s, older.personId)).toEqual({ personId: older.personId, action: 'skipped-schedule', reason: 'kept-permanently:award-record' });
  });
});
