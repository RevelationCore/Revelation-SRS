import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

/**
 * BL-478 (BP-08 delegate review N-1, condition C1): retention is set per
 * record class. A person's identity is anonymised only when every class held
 * about them is due, so a 7-year fee record keeps a person past the 6-year
 * student record.
 *
 * BL-551 (SME-35, A-40): a rights-request case is its own class, deleted 6
 * years after closure unless an ICO complaint, a claim or another open
 * request holds it.
 *
 * The tests run in order: schedules only accumulate.
 */

let ctx: TestApp;
let dpo: string;
let second: string;
let registry: string;

beforeAll(async () => {
  ctx = await startTestApp();
  dpo = await ctx.makeJwt({ sub: 'dpo-478', roles: ['dpo'] });
  second = await ctx.makeJwt({ sub: 'dpo-478-second', roles: ['dpo'] });
  registry = await ctx.makeJwt({ roles: ['registry-administrator'] });
  await schedule('student-record', '72', 'end-of-study');
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });

type Detail = { personId: string; action: string; reason?: string };
type ClassDisposal = { recordClass: string; entityType: string; entityId: string; personId: string; action: string; reason?: string };
type Sweep = { periods: Array<{ recordClass: string; period: number | 'permanent' | null; source: string }>; details: Detail[]; classDisposals: ClassDisposal[] };

function yearsAgo(years: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  return d.toISOString().slice(0, 10);
}

async function schedule(recordClass: string, months: string, trigger: string): Promise<void> {
  await ctx.db.execute(sql`
    INSERT INTO retention_schedule (tenant_id, entity_type, retention_period_months, trigger_event_code)
    VALUES (${ctx.tenantId}::uuid, ${recordClass}, ${months}, ${trigger})`);
}

async function leaver(name: string, years: number): Promise<{ personId: string; enrolmentId: string }> {
  const student = await ctx.app.inject({
    method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${registry}` },
    payload: { legalFirstName: name, legalFamilyName: 'Classes' },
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

/** Every enrolment generates a fee liability; this checks one is held. */
async function feeRecord(who: { personId: string; enrolmentId: string }): Promise<void> {
  const [row] = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM fee_liability WHERE person_id = ${who.personId}::uuid`) as unknown as Array<{ n: number }>;
  expect(row!.n).toBeGreaterThan(0);
}

/** A person with no finance record at all. */
async function withoutFees(who: { personId: string }): Promise<void> {
  await ctx.db.execute(sql`DELETE FROM fee_liability WHERE person_id = ${who.personId}::uuid`);
}

/** A rights request whose case closed `years` ago (or is still open). */
async function rightsRequest(personId: string, status: 'closed' | 'open', years: number, type = 'access'): Promise<{ requestId: string; caseId: string }> {
  const closedAt = new Date(yearsAgo(years));
  const [bc] = await ctx.db.execute(sql`
    INSERT INTO business_case (id, valid_from, tenant_id, subject_type, subject_id, process_id, status_code, owner_id, actor_id)
    VALUES (gen_random_uuid(), ${closedAt.toISOString()}::timestamptz, ${ctx.tenantId}::uuid, 'person', ${personId}::uuid, 'BP-08-003', ${status}, 'dpo-478', 'dpo-478')
    RETURNING id`) as unknown as Array<{ id: string }>;
  const [q] = await ctx.db.execute(sql`
    INSERT INTO individual_rights_request (tenant_id, business_case_id, person_id, request_type_code, statutory_deadline_date, received_at)
    VALUES (${ctx.tenantId}::uuid, ${bc!.id}::uuid, ${personId}::uuid, ${type}, ${closedAt.toISOString().slice(0, 10)}::date, ${closedAt.toISOString()}::timestamptz)
    RETURNING id`) as unknown as Array<{ id: string }>;
  await ctx.db.execute(sql`
    INSERT INTO rights_decision (tenant_id, individual_rights_request_id, decision_type_code, decided_by, decided_at)
    VALUES (${ctx.tenantId}::uuid, ${q!.id}::uuid, 'granted', 'dpo-478', ${closedAt.toISOString()}::timestamptz)`);
  await ctx.db.execute(sql`
    INSERT INTO rights_search_manifest (tenant_id, individual_rights_request_id, searched_system, record_count)
    VALUES (${ctx.tenantId}::uuid, ${q!.id}::uuid, 'srs-core', 3)`);
  return { requestId: q!.id, caseId: bc!.id };
}

async function sweep(): Promise<Sweep> {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/admin/retention/enforce?dryRun=true', headers: { authorization: `Bearer ${dpo}` } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Sweep>();
}

const of = (s: Sweep, personId: string) => s.details.find((d) => d.personId === personId);
const caseOf = (s: Sweep, requestId: string) => s.classDisposals.find((d) => d.entityId === requestId);

async function prepareApproveExecute(): Promise<{ items: Array<{ entityType: string; entityId: string }>; certificates: Array<{ entityId: string; recordClass: string }> }> {
  const prepared = await ctx.app.inject({ method: 'POST', url: '/api/v1/admin/retention/plans', headers: { authorization: `Bearer ${dpo}` } });
  expect(prepared.statusCode, prepared.body).toBe(201);
  const plan = prepared.json<{ planId: string; items: Array<{ entityType: string; entityId: string }> }>();
  const approved = await ctx.app.inject({ method: 'POST', url: `/api/v1/admin/retention/plans/${plan.planId}/approve`, headers: { authorization: `Bearer ${second}` } });
  expect(approved.statusCode, approved.body).toBe(200);
  const executed = await ctx.app.inject({ method: 'POST', url: `/api/v1/admin/retention/plans/${plan.planId}/execute`, headers: { authorization: `Bearer ${dpo}` } });
  expect(executed.statusCode, executed.body).toBe(200);
  return { items: plan.items, certificates: executed.json<{ certificates: Array<{ entityId: string; recordClass: string }> }>().certificates };
}

describe('retention per record class (BL-478)', () => {
  it('a class held with no schedule keeps the person; the rights-request class has its product default', async () => {
    const withFees = await leaver('FeesNoSchedule', 7);
    await feeRecord(withFees);
    const s = await sweep();
    expect(s.periods.find((p) => p.recordClass === 'finance-record')).toMatchObject({ period: null, source: 'none' });
    expect(s.periods.find((p) => p.recordClass === 'rights-request')).toMatchObject({ period: 72, source: 'product-default' });
    expect(of(s, withFees.personId)).toEqual({ personId: withFees.personId, action: 'skipped-schedule', reason: 'no-schedule:finance-record' });
  });

  it('C1: a person with a 7-year fee record is not anonymised at 6 years, and is at 8', async () => {
    await schedule('finance-record', '84', 'end-of-study');
    const sixAndHalf = await leaver('FeesSixYears', 6.5);
    await feeRecord(sixAndHalf);
    const eight = await leaver('FeesEightYears', 8);
    await feeRecord(eight);
    const noFees = await leaver('NoFeesSixYears', 6.5);
    await withoutFees(noFees);

    const s = await sweep();
    expect(of(s, sixAndHalf.personId)).toEqual({ personId: sixAndHalf.personId, action: 'skipped-schedule', reason: 'not-due:finance-record' });
    expect(of(s, eight.personId)?.action).toBe('anonymised');
    expect(of(s, noFees.personId)?.action).toBe('anonymised');
  });

  it('a research degree is its own class', async () => {
    const pgr = await leaver('ResearchEightYears', 8);
    await ctx.db.execute(sql`
      INSERT INTO pgr_supervision_case (tenant_id, business_case_id, enrolment_id)
      VALUES (${ctx.tenantId}::uuid, gen_random_uuid(), ${pgr.enrolmentId}::uuid)`);
    let s = await sweep();
    expect(of(s, pgr.personId)?.reason).toBe('no-schedule:research-record');
    await schedule('research-record', '120', 'end-of-study');
    s = await sweep();
    expect(of(s, pgr.personId)?.reason).toBe('not-due:research-record');
  });

  it('a person counts from their last enrolment, not their first', async () => {
    const twice = await leaver('TwoEnrolments', 10);
    const later = await ctx.app.inject({
      method: 'POST', url: '/api/v1/enrolments', headers: { authorization: `Bearer ${registry}` },
      payload: { personId: twice.personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2023-24', startDate: '2023-09-20' },
    });
    expect(later.statusCode, later.body).toBe(201);
    await ctx.fixture(sql`
      UPDATE enrolment SET status_code = 'withdrawn', actual_end_date = ${yearsAgo(1)}
      WHERE id = ${later.json<{ enrolmentId: string }>().enrolmentId}::uuid`);
    expect(of(await sweep(), twice.personId)).toBeUndefined();
  });
});

describe('rights-request cases are disposed of on their own (BL-551)', () => {
  it('a case closed 7 years ago is deleted; one closed 5 years ago, one held for an ICO complaint and one with an open complaint are kept', async () => {
    const studying = await leaver('StillRecent', 1);
    const old = await rightsRequest(studying.personId, 'closed', 7);
    const recent = await rightsRequest(studying.personId, 'closed', 5);

    const icoPerson = await leaver('IcoHold', 1);
    const held = await rightsRequest(icoPerson.personId, 'closed', 7);
    const [sched] = await ctx.db.execute(sql`SELECT id FROM retention_schedule WHERE tenant_id = ${ctx.tenantId}::uuid LIMIT 1`) as unknown as Array<{ id: string }>;
    const [ra] = await ctx.db.execute(sql`
      INSERT INTO retention_assignment (tenant_id, retention_schedule_id, entity_type, entity_id)
      VALUES (${ctx.tenantId}::uuid, ${sched!.id}::uuid, 'individual_rights_request', ${held.requestId}::uuid) RETURNING id`) as unknown as Array<{ id: string }>;
    await ctx.db.execute(sql`
      INSERT INTO record_hold (tenant_id, retention_assignment_id, hold_reason_code, applied_by)
      VALUES (${ctx.tenantId}::uuid, ${ra!.id}::uuid, 'ico-complaint', 'dpo-478')`);

    const complaining = await leaver('OpenComplaint', 1);
    const complainedAbout = await rightsRequest(complaining.personId, 'closed', 7);
    await rightsRequest(complaining.personId, 'open', 0, 'complaint');

    const s = await sweep();
    expect(caseOf(s, old.requestId)).toEqual({
      recordClass: 'rights-request', entityType: 'individual_rights_request', entityId: old.requestId, personId: studying.personId, action: 'deleted',
    });
    expect(caseOf(s, recent.requestId)).toBeUndefined();
    expect(caseOf(s, held.requestId)?.action).toBe('skipped-hold');
    expect(caseOf(s, complainedAbout.requestId)?.action).toBe('skipped-open-request');

    const { items, certificates } = await prepareApproveExecute();
    expect(items).toContainEqual(expect.objectContaining({ entityType: 'individual_rights_request', entityId: old.requestId }));
    for (const kept of [recent, held, complainedAbout]) expect(items.map((i) => i.entityId)).not.toContain(kept.requestId);
    expect(certificates).toContainEqual(expect.objectContaining({ entityId: old.requestId, recordClass: 'rights-request' }));

    const remaining = await ctx.db.execute(sql`
      SELECT (SELECT count(*) FROM individual_rights_request WHERE id = ${old.requestId}::uuid)::int AS requests,
             (SELECT count(*) FROM rights_decision WHERE individual_rights_request_id = ${old.requestId}::uuid)::int AS decisions,
             (SELECT count(*) FROM rights_search_manifest WHERE individual_rights_request_id = ${old.requestId}::uuid)::int AS manifests,
             (SELECT count(*) FROM business_case WHERE id = ${old.caseId}::uuid)::int AS cases,
             (SELECT count(*) FROM individual_rights_request WHERE id = ${recent.requestId}::uuid)::int AS kept`) as unknown as Array<Record<string, number>>;
    expect(remaining[0]).toEqual({ requests: 0, decisions: 0, manifests: 0, cases: 0, kept: 1 });
    const [disposition] = await ctx.db.execute(sql`
      SELECT record_class_code, entity_type, disposition_type_code FROM record_disposition WHERE entity_id = ${old.requestId}::uuid`) as unknown as Array<Record<string, string>>;
    expect(disposition).toEqual({ record_class_code: 'rights-request', entity_type: 'individual_rights_request', disposition_type_code: 'deleted' });
  });

  it("a person's identity waits for their rights-request cases to fall due", async () => {
    const leaverWithCase = await leaver('CaseKeepsIdentity', 8);
    await rightsRequest(leaverWithCase.personId, 'closed', 2);
    expect(of(await sweep(), leaverWithCase.personId)?.reason).toBe('not-due:rights-request');
  });

  it('the institution can set its own rights-request period, and the schedule form refuses a wrong class or trigger', async () => {
    const bad = await ctx.app.inject({
      method: 'POST', url: '/api/v1/retention-schedules', headers: { authorization: `Bearer ${dpo}` },
      payload: { entityType: 'rights-request', retentionPeriodMonths: '120', triggerEventCode: 'end-of-study' },
    });
    expect(bad.statusCode).toBe(422);
    const unknown = await ctx.app.inject({
      method: 'POST', url: '/api/v1/retention-schedules', headers: { authorization: `Bearer ${dpo}` },
      payload: { entityType: 'enrolment', retentionPeriodMonths: '120' },
    });
    expect(unknown.statusCode).toBe(422);
    const ok = await ctx.app.inject({
      method: 'POST', url: '/api/v1/retention-schedules', headers: { authorization: `Bearer ${dpo}` },
      payload: { entityType: 'rights-request', retentionPeriodMonths: '120' },
    });
    expect(ok.statusCode, ok.body).toBe(201);
    const s = await sweep();
    expect(s.periods.find((p) => p.recordClass === 'rights-request')).toMatchObject({ period: 120, source: 'schedule' });
  });
});
