/**
 * Student status cases (BPR-D04; BP-02-006/007/008/009/012).
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dateInZone } from '../src/platform/calendar/day-boundary.js';
import { addWorkingDaysToDate } from '../src/platform/calendar/working-days.js';

import { waiveClosureItems } from './helpers/leaver-closure.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
/**
 * Last year: an approved change dated then takes effect at once (ADR-037); a
 * future date would stay pending until the day, which
 * enrolment-effective-dating.int.test.ts covers. Each test student's
 * enrolment record begins two years ago so these dates fall within it.
 */
const Y = new Date().getUTCFullYear() - 1;
let registryJwt: string;
let deciderJwt: string;
let academicJwt: string;
let financeJwt: string;
let complianceJwt: string;

interface Case {
  statusCaseId: string; statusCode: string; caseTypeCode: string; initiatedByCode: string;
  enrolmentStatusTransitionId: string | null; relatedCaseId: string | null;
  conditions: Array<{ conditionId: string; statusCode: string; description: string }>;
  outstandingReturnConditions: Array<{ conditionId: string }>;
  assessments: Array<{ assessorRoleCode: string; outcomeCode: string }>;
}

beforeAll(async () => {
  ctx = await startTestApp();
  // This file tests the status-case workflow with dates months back; the
  // 30-day back-dating limit (BL-216) has its own tests, so it is set to the
  // maximum here, as an institution would in its settings.
  await ctx.db.execute(sql`UPDATE tenant SET configuration = configuration || '{"statusCase":{"retrospectiveLimitDays":3660}}'::jsonb WHERE id = ${ctx.tenantId}::uuid`);
  registryJwt = await ctx.makeJwt({ sub: 'registry-officer-1', roles: ['registry-administrator'] });
  deciderJwt = await ctx.makeJwt({ sub: 'registry-officer-2', roles: ['registry-administrator'] });
  academicJwt = await ctx.makeJwt({ sub: 'academic-1', roles: ['programme-approver'] });
  financeJwt = await ctx.makeJwt({ sub: 'finance-1', roles: ['finance-administrator'] });
  complianceJwt = await ctx.makeJwt({ sub: 'compliance-1', roles: ['regulatory-officer'] });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

async function call(method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) {
  return ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });
}

async function student(name: string, academicYearOfEntry = '2026-27'): Promise<{ personId: string; enrolmentId: string; jwt: string }> {
  const person = await call('POST', '/students', registryJwt, { legalFirstName: name, legalFamilyName: 'Status' });
  const personId = person.json<{ personId: string }>().personId;
  const enrolment = await call('POST', '/enrolments', registryJwt, {
    personId, modeOfStudyCode: 'full-time', academicYearOfEntry, startDate: '2026-09-21',
  });
  expect(enrolment.statusCode).toBe(201);
  const enrolmentId = enrolment.json<{ enrolmentId: string }>().enrolmentId;
  await ctx.fixture(sql`UPDATE enrolment SET valid_from = ${`${Y - 1}-01-01`}::timestamptz, recorded_at = ${`${Y - 1}-01-01`}::timestamptz WHERE id = ${enrolmentId}::uuid`);
  const jwt = await ctx.makeJwt({ sub: `student-${name}`, roles: ['student'], srsPersonId: personId });
  return { personId, enrolmentId, jwt };
}

const enrolmentStatus = async (enrolmentId: string) => (await call('GET', `/enrolments/${enrolmentId}`, registryJwt))
  .json<{ statusCode: string; modeOfStudyCode: string }>();

async function open(enrolmentId: string, jwt: string, body: Record<string, unknown>): Promise<Case> {
  const res = await call('POST', `/enrolments/${enrolmentId}/status-cases`, jwt, body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Case>();
}

/**
 * Decides a case. An approval records the date its kind needs unless the test
 * gives one: the last date of attendance for a change that ends attendance
 * (BL-215), the new expected end date for a return or transfer (BL-218).
 */
async function decide(id: string, decisionCode: 'approved' | 'rejected', jwt = deciderJwt, extra: Record<string, unknown> = {}) {
  let dates: Record<string, string> = {};
  if (decisionCode === 'approved') {
    const type = (await call('GET', `/status-cases/${id}`, registryJwt)).json<{ caseTypeCode: string }>().caseTypeCode;
    dates = ['withdrawal', 'interruption', 'suspension'].includes(type) ? { lastAttendanceDate: '2020-01-01' }
      : ['return', 'transfer'].includes(type) ? { expectedEndDate: '2040-07-31' } : {};
  }
  return call('POST', `/status-cases/${id}/decision`, jwt, { decisionCode, reason: 'Decided at registry review', studentReason: 'Decided at the registry review of your request.', ...dates, ...extra });
}

describe('interruption and return', () => {
  it('a student requests an interruption; reviewers advise; the registry approves with a return condition', async () => {
    const s = await student('Ina');
    const c = await open(s.enrolmentId, s.jwt, {
      caseTypeCode: 'interruption', reasonCategoryCode: 'health',
      requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-09-21`,
    });
    expect(c).toMatchObject({ statusCode: 'requested', initiatedByCode: 'student' });

    expect((await call('POST', `/status-cases/${c.statusCaseId}/assessments`, academicJwt, { assessorRoleCode: 'academic', outcomeCode: 'supports', note: 'Restart at semester 1' })).statusCode).toBe(200);
    expect((await call('POST', `/status-cases/${c.statusCaseId}/assessments`, financeJwt, { assessorRoleCode: 'finance', outcomeCode: 'supports' })).statusCode).toBe(200);
    const withCondition = (await call('POST', `/status-cases/${c.statusCaseId}/conditions`, deciderJwt, {
      conditionTypeCode: 'fitness-to-study', description: 'Fitness to study confirmation before return', dueDate: `${Y}-09-01`,
    })).json<Case>();
    expect(withCondition.assessments).toHaveLength(2);

    const approved = (await decide(c.statusCaseId, 'approved')).json<Case>();
    expect(approved.statusCode).toBe('approved');
    expect(approved.enrolmentStatusTransitionId).not.toBeNull();
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('intermitting');
    const transition = (await ctx.db.execute(sql`
      SELECT to_status_code FROM enrolment_status_transition WHERE id = ${approved.enrolmentStatusTransitionId}`)) as unknown as Array<{ to_status_code: string }>;
    expect(transition[0]?.to_status_code).toBe('intermitting');

    // The return is held until the interruption's condition is met.
    const back = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'return', requestedEffectiveDate: `${Y}-09-21` });
    expect(back.relatedCaseId).toBe(c.statusCaseId);
    expect(back.outstandingReturnConditions).toHaveLength(1);
    const held = await decide(back.statusCaseId, 'approved');
    expect(held.statusCode).toBe(409);
    expect(held.json<{ detail: string }>().detail).toMatch(/Return conditions are not yet met/);
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('intermitting');

    const conditionId = approved.conditions[0]!.conditionId;
    expect((await call('POST', `/status-case-conditions/${conditionId}/resolution`, registryJwt, { statusCode: 'met', evidenceRef: 'occ-health:REF-1' })).statusCode).toBe(200);
    expect((await decide(back.statusCaseId, 'approved')).json<Case>().statusCode).toBe('approved');
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('enrolled');
  });

  // BL-219 (BP-02 pre-review F8): a period opened while the student was
  // interrupted leaves them out; approving the return registers them for it.
  it('registers a returning student in the year\'s registration period, once', async () => {
    const academicYear = `${Y}-${String((Y + 1) % 100).padStart(2, '0')}`;
    const s = await student('Ret', `${Y - 1}-${String(Y % 100).padStart(2, '0')}`);
    const brk = await open(s.enrolmentId, s.jwt, {
      caseTypeCode: 'interruption', reasonCategoryCode: 'personal', requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-09-21`,
    });
    expect((await decide(brk.statusCaseId, 'approved')).statusCode).toBe(200);

    const admin = await ctx.makeJwt({ sub: 'sc-terms-admin', roles: ['tenant-administrator'] });
    expect((await call('PATCH', '/tenant/configuration', admin, { registrationTermsVersion: 'RET.1' })).statusCode).toBe(200);
    const period = await call('POST', '/registration-periods', registryJwt, { academicYear, opensAt: `${Y}-01-01T00:00:00Z`, closesAt: `${Y + 2}-01-01T00:00:00Z` });
    expect(period.statusCode, period.body).toBe(201);
    const periodId = period.json<{ periodId: string }>().periodId;
    const confirmationsFor = async () => (await call('GET', `/registration-periods/${periodId}/confirmations`, registryJwt))
      .json<Array<{ enrolmentId: string; statusCode: string }>>().filter((c) => c.enrolmentId === s.enrolmentId);
    expect(await confirmationsFor()).toEqual([]);

    const back = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'return', requestedEffectiveDate: `${Y}-09-21` });
    expect((await decide(back.statusCaseId, 'approved')).statusCode).toBe(200);
    expect(await confirmationsFor()).toEqual([expect.objectContaining({ statusCode: 'pending' })]);
    // Refreshing the period does not add a second one.
    expect((await call('POST', `/registration-periods/${periodId}/refresh`, registryJwt)).statusCode).toBeLessThan(300);
    expect(await confirmationsFor()).toHaveLength(1);
  });

  it('whoever opened a case cannot decide it', async () => {
    const s = await student('Sod');
    const c = await open(s.enrolmentId, registryJwt, {
      caseTypeCode: 'interruption', reasonCategoryCode: 'personal', requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-09-21`,
    });
    const res = await decide(c.statusCaseId, 'approved', registryJwt);
    expect(res.statusCode).toBe(409);
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('enrolled');
  });

  it('an interruption must be time-bound, and a rejection changes nothing', async () => {
    const s = await student('Rej');
    expect((await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, s.jwt, { caseTypeCode: 'interruption', requestedEffectiveDate: `${Y}-01-15` })).statusCode).toBe(422);
    const c = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'interruption', requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-06-01` });
    expect((await decide(c.statusCaseId, 'rejected')).json<Case>().statusCode).toBe('rejected');
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('enrolled');
  });

  it('allows one open status case per enrolment', async () => {
    const s = await student('One');
    await open(s.enrolmentId, s.jwt, { caseTypeCode: 'interruption', requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-06-01` });
    const second = await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, s.jwt, { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-01-20` });
    expect(second.statusCode).toBe(409);
  });
});

describe('withdrawal and leaver closure', () => {
  it('withdraws, then closes the leaver record once its closure items are resolved', async () => {
    const s = await student('Wit');
    const w = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', reasonCategoryCode: 'employment', requestedEffectiveDate: `${Y}-02-01` });
    expect((await decide(w.statusCaseId, 'approved')).json<Case>().statusCode).toBe('approved');
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('withdrawn');

    // Leaver closure is institutional only.
    expect((await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, s.jwt, { caseTypeCode: 'leaver-closure', requestedEffectiveDate: `${Y}-02-10` })).statusCode).toBe(403);
    // BL-230: the withdrawal opened the closure; opening one by hand gives that case.
    const closure = await open(s.enrolmentId, registryJwt, { caseTypeCode: 'leaver-closure', requestedEffectiveDate: `${Y}-02-10` });
    expect(closure).toMatchObject({ openedAutomatically: true, createdBy: 'system:leaver-closure' });
    await waiveClosureItems(ctx, closure.statusCaseId, registryJwt);
    const withItem = (await call('POST', `/status-cases/${closure.statusCaseId}/conditions`, registryJwt, {
      conditionTypeCode: 'other', description: 'Return the library card', ownerRoleCode: 'registry-administrator',
    })).json<Case>();
    const manual = withItem.conditions.find((c) => c.description === 'Return the library card')!;
    expect(manual).toMatchObject({ sourceCode: 'manual', ownerRoleCode: 'registry-administrator' });
    // The generated items are waived; the one added by hand is still open.
    expect((await decide(closure.statusCaseId, 'approved')).statusCode).toBe(409);
    await call('POST', `/status-case-conditions/${manual.conditionId}/resolution`, registryJwt, { statusCode: 'met' });
    const closed = (await decide(closure.statusCaseId, 'approved')).json<Case>();
    expect(closed).toMatchObject({ statusCode: 'approved', enrolmentStatusTransitionId: null });
  });

  it('an institutional withdrawal must reference the authorising outcome', async () => {
    const s = await student('Ins');
    const res = await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, registryJwt, { caseTypeCode: 'withdrawal', initiatedByCode: 'institution', requestedEffectiveDate: `${Y}-02-01` });
    expect(res.statusCode).toBe(422);
    const ok = await open(s.enrolmentId, registryJwt, {
      caseTypeCode: 'withdrawal', initiatedByCode: 'institution', reasonCategoryCode: 'non-engagement',
      requestedEffectiveDate: `${Y}-02-01`, institutionalOutcomeRef: 'engagement-case:EC-123',
    });
    expect(ok.initiatedByCode).toBe('institution');
  });
});

describe('transfer', () => {
  it('changes the mode of study and keeps the student enrolled', async () => {
    const s = await student('Tra');
    const t = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'transfer', destinationModeOfStudyCode: 'part-time', requestedEffectiveDate: `${Y}-01-15` });
    const approved = (await decide(t.statusCaseId, 'approved')).json<Case>();
    expect(approved.enrolmentStatusTransitionId).not.toBeNull();
    expect(await enrolmentStatus(s.enrolmentId)).toMatchObject({ statusCode: 'enrolled', modeOfStudyCode: 'part-time' });
  });

  it('a transfer to another programme needs the destination programme\'s support', async () => {
    const s = await student('Tdp');
    const programme = await call('POST', '/programmes', registryJwt, { code: 'TDP-DEST', title: 'Destination Programme', fheqLevel: 6, creditTotal: 360 });
    const destinationProgrammeId = programme.json<{ programmeId: string }>().programmeId;
    const t = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'transfer', destinationProgrammeId, requestedEffectiveDate: `${Y}-01-15` });
    const refused = await decide(t.statusCaseId, 'approved');
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toMatch(/destination programme/);
    await call('POST', `/status-cases/${t.statusCaseId}/assessments`, academicJwt, { assessorRoleCode: 'destination-academic', outcomeCode: 'supports' });
    expect((await decide(t.statusCaseId, 'approved')).statusCode).toBe(200);
  });
});

describe('the dates a decision records (BL-215, BL-218)', () => {
  it('a break records the last date of attendance on the case, the enrolment and the transition, and sends it to SLC', async () => {
    const s = await student('Lad');
    await ctx.fixture(sql`UPDATE enrolment SET slc_reference = 'SLC-LAD-1' WHERE id = ${s.enrolmentId}::uuid`);
    const c = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'interruption', reasonCategoryCode: 'personal', requestedEffectiveDate: `${Y}-02-01`, expectedReturnDate: `${Y}-09-21` });
    const missing = await decide(c.statusCaseId, 'approved', deciderJwt, { lastAttendanceDate: undefined });
    expect(missing.statusCode).toBe(422);
    expect(missing.body).toContain('last date the student attended');
    expect((await decide(c.statusCaseId, 'approved', deciderJwt, { lastAttendanceDate: `${Y}-02-02` })).statusCode).toBe(422); // after the effective date
    expect((await decide(c.statusCaseId, 'approved', deciderJwt, { expectedEndDate: `${Y + 3}-07-31` })).statusCode).toBe(422); // not for a break
    const approved = await decide(c.statusCaseId, 'approved', deciderJwt, { lastAttendanceDate: `${Y}-01-24` });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json()).toMatchObject({ approvedLastAttendanceDate: `${Y}-01-24`, approvedExpectedEndDate: null });
    expect((await call('GET', `/enrolments/${s.enrolmentId}`, registryJwt)).json()).toMatchObject({ statusCode: 'intermitting', lastAttendanceDate: `${Y}-01-24` });
    const [t] = await ctx.db.execute(sql`SELECT last_attendance_date::text AS d FROM enrolment_status_transition WHERE id = ${approved.json<Case>().enrolmentStatusTransitionId}::uuid`) as unknown as Array<{ d: string }>;
    expect(t!.d).toBe(`${Y}-01-24`);
    // The SLC change notice carries it, apart from the effective date.
    const slc = await call('POST', `/enrolments/${s.enrolmentId}/slc-status-notification`, registryJwt);
    expect(slc.statusCode, slc.body).toBeLessThan(300);
    expect(slc.json()).toMatchObject({ confirmationType: 'intermission', eventEffectiveDate: `${Y}-02-01`, lastAttendanceDate: `${Y}-01-24` });

    // The return sets the new expected end date and clears the last date of attendance.
    const back = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'return', requestedEffectiveDate: `${Y}-09-21` });
    const noEnd = await decide(back.statusCaseId, 'approved', deciderJwt, { expectedEndDate: undefined });
    expect(noEnd.statusCode).toBe(422);
    expect(noEnd.body).toContain('new expected end date');
    expect((await decide(back.statusCaseId, 'approved', deciderJwt, { expectedEndDate: `${Y}-09-21` })).statusCode).toBe(422); // not after the effective date
    expect((await decide(back.statusCaseId, 'approved', deciderJwt, { lastAttendanceDate: `${Y}-01-24` })).statusCode).toBe(422); // not for a return
    const returned = await decide(back.statusCaseId, 'approved', deciderJwt, { expectedEndDate: `${Y + 3}-07-31` });
    expect(returned.statusCode, returned.body).toBe(200);
    expect(returned.json()).toMatchObject({ approvedExpectedEndDate: `${Y + 3}-07-31` });
    expect((await call('GET', `/enrolments/${s.enrolmentId}`, registryJwt)).json()).toMatchObject({ statusCode: 'enrolled', expectedEndDate: `${Y + 3}-07-31`, lastAttendanceDate: null });
  });

  it('a transfer sets the new expected end date', async () => {
    const s = await student('Ted');
    const t = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'transfer', destinationModeOfStudyCode: 'part-time', requestedEffectiveDate: `${Y}-01-15` });
    expect((await decide(t.statusCaseId, 'approved', deciderJwt, { expectedEndDate: undefined })).statusCode).toBe(422);
    expect((await decide(t.statusCaseId, 'approved', deciderJwt, { expectedEndDate: `${Y + 4}-07-31` })).statusCode).toBe(200);
    expect((await call('GET', `/enrolments/${s.enrolmentId}`, registryJwt)).json()).toMatchObject({ modeOfStudyCode: 'part-time', expectedEndDate: `${Y + 4}-07-31` });
  });
});

describe('what a student may request', () => {
  it('follows the enrolment\'s status, offers a return only after an approved interruption, and none while a case is open', async () => {
    type Options = { requestableTypes: string[]; openCaseId: string | null; returnFrom: { statusCaseId: string; outstandingConditions: unknown[] } | null; sponsored: boolean };
    const s = await student('Opt');
    const options = async () => (await call('GET', `/enrolments/${s.enrolmentId}/status-case-options`, s.jwt)).json<Options>();
    expect(await options()).toMatchObject({ requestableTypes: ['interruption', 'withdrawal', 'transfer'], openCaseId: null, returnFrom: null, sponsored: false });

    const i = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'interruption', requestedEffectiveDate: `${Y}-03-01`, expectedReturnDate: `${Y}-09-01`, reasonCategoryCode: 'health' });
    expect(await options()).toMatchObject({ requestableTypes: [], openCaseId: i.statusCaseId });

    await call('POST', `/status-cases/${i.statusCaseId}/conditions`, registryJwt, { conditionTypeCode: 'fitness-to-study', description: 'Fit-to-study note' });
    expect((await decide(i.statusCaseId, 'approved')).statusCode).toBe(200);
    const after = await options();
    expect(after.requestableTypes).toEqual(['return', 'withdrawal']);
    expect(after.returnFrom?.statusCaseId).toBe(i.statusCaseId);
    expect(after.returnFrom?.outstandingConditions).toHaveLength(1);

    const other = await student('Oth');
    expect((await call('GET', `/enrolments/${other.enrolmentId}/status-case-options`, s.jwt)).statusCode).toBe(403);
  });

  it("offers only the changes the institution allows, and always withdrawal (statusCase.studentRequestTypes, SME-67)", async () => {
    const admin = await ctx.makeJwt({ sub: 'sc-settings-admin', roles: ['tenant-administrator'] });
    const setTypes = (types: string[] | null) => ctx.app.inject({ method: 'PATCH', url: '/api/v1/tenant/configuration', headers: { authorization: `Bearer ${admin}` }, payload: { statusCase: { studentRequestTypes: types } } });
    expect((await setTypes(['interruption'])).statusCode).toBe(200);
    try {
      const s = await student('Lim');
      const opts = (await call('GET', `/enrolments/${s.enrolmentId}/status-case-options`, s.jwt)).json<{ requestableTypes: string[] }>();
      expect(opts.requestableTypes).toEqual(['interruption', 'withdrawal']);
      const refused = await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, s.jwt, { caseTypeCode: 'transfer', requestedEffectiveDate: `${Y}-03-01`, reasonCategoryCode: 'academic' });
      expect(refused.statusCode).toBe(403);
      // Staff can still start any change for the student.
      expect((await call('GET', `/enrolments/${s.enrolmentId}/status-case-options`, registryJwt)).json<{ requestableTypes: string[] }>().requestableTypes).toContain('transfer');
    } finally {
      await setTypes(null);
    }
  });
});

describe('sponsored students', () => {
  it('a sponsored student\'s withdrawal needs UKVI compliance advice before it is decided', async () => {
    const s = await student('Spo');
    await ctx.db.execute(sql`
      INSERT INTO ukvi_visa_status (id, tenant_id, enrolment_id, cas_reference, status_code, effective_date, valid_from)
      VALUES (gen_random_uuid(), ${ctx.tenantId}, ${s.enrolmentId}, 'CAS-SPO-1', 'active', '2026-09-01', now())
    `);
    expect((await call('GET', `/enrolments/${s.enrolmentId}/status-case-options`, s.jwt)).json<{ sponsored: boolean }>().sponsored).toBe(true);
    const w = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-02-01`, reasonCategoryCode: 'personal' });
    const refused = await decide(w.statusCaseId, 'approved');
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toMatch(/UKVI compliance advice/);
    expect((await call('POST', `/status-cases/${w.statusCaseId}/assessments`, complianceJwt, {
      assessorRoleCode: 'compliance', outcomeCode: 'supports', note: 'Report to UKVI within 10 working days',
    })).statusCode).toBe(200);
    expect((await decide(w.statusCaseId, 'approved', deciderJwt, { sponsorAwareOn: dateInZone(new Date(), 'Europe/London') })).statusCode).toBe(200);
  });

  // BL-213 (pre-review BP-02 F2): approving the change raises the UKVI report, due in 10 working days.
  describe('the UKVI report an approved change needs (BL-213)', () => {
    interface Alert { alertId: string; enrolmentId: string; alertTypeCode: string; resolvedAt: string | null; sourceRef: string | null; resolutionCode: string | null }
    const alertsFor = async (enrolmentId: string) =>
      (await call('GET', '/regulatory/ukvi/compliance-alerts', complianceJwt)).json<Alert[]>().filter((a) => a.enrolmentId === enrolmentId);
    const deadlineFor = async (alertId: string) => (await ctx.db.execute(sql`
      SELECT deadline_type_code, owner_role_code, status_code, due_at FROM case_deadline WHERE subject_type = 'ukvi_compliance_alert' AND subject_id = ${alertId}`)) as unknown as
      Array<{ deadline_type_code: string; owner_role_code: string; status_code: string; due_at: Date }>;
    const today = () => dateInZone(new Date(), 'Europe/London');
    async function sponsoredOpen(name: string, body: Record<string, unknown>) {
      const s = await student(name);
      await ctx.db.execute(sql`
        INSERT INTO ukvi_visa_status (id, tenant_id, enrolment_id, cas_reference, status_code, effective_date, valid_from)
        VALUES (gen_random_uuid(), ${ctx.tenantId}, ${s.enrolmentId}, ${`CAS-${name}`}, 'active', '2026-09-01', now())`);
      const c = await open(s.enrolmentId, s.jwt, body);
      expect((await call('POST', `/status-cases/${c.statusCaseId}/assessments`, complianceJwt, { assessorRoleCode: 'compliance', outcomeCode: 'supports' })).statusCode).toBe(200);
      return { ...s, statusCaseId: c.statusCaseId };
    }
    // These changes are dated last year, before the case was opened, so the awareness date is recorded (SME-80).
    async function sponsoredDecided(name: string, body: Record<string, unknown>) {
      const s = await sponsoredOpen(name, body);
      const decided = await decide(s.statusCaseId, 'approved', deciderJwt, { sponsorAwareOn: today() });
      expect(decided.statusCode, decided.body).toBe(200);
      return s;
    }
    const awareOn = async (alertId: string) => ((await ctx.db.execute(sql`SELECT sponsor_aware_on::text AS d FROM ukvi_compliance_alert WHERE id = ${alertId}`)) as unknown as Array<{ d: string | null }>)[0]!.d;
    const dueDate = async (alertId: string) => dateInZone(new Date((await deadlineFor(alertId))[0]!.due_at), 'Europe/London');

    it('SME-80 (BL-732): a student\'s withdrawal is known from the day they asked; the report is due 10 working days after that', async () => {
      const s = await sponsoredOpen('Ukr', { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y + 2}-02-01`, reasonCategoryCode: 'personal' });
      // The student asked six days ago; the case is decided today.
      await ctx.db.execute(sql`UPDATE student_status_case SET created_at = now() - interval '6 days' WHERE id = ${s.statusCaseId}`);
      const asked = dateInZone(new Date(Date.now() - 6 * 86_400_000), 'Europe/London');
      const cases = (await call('GET', `/enrolments/${s.enrolmentId}/status-cases`, deciderJwt)).json<Array<{ ukviAwareness: { defaultDate: string; openedOn: string } | null }>>();
      expect(cases[0]!.ukviAwareness).toEqual({ defaultDate: asked, openedOn: asked });
      // A later date than the default is refused.
      const late = await decide(s.statusCaseId, 'approved', deciderJwt, { sponsorAwareOn: today() });
      expect(late.statusCode).toBe(422);
      expect(late.json<{ detail: string }>().detail).toContain('cannot be after');
      expect((await decide(s.statusCaseId, 'approved')).statusCode).toBe(200);
      const [alert] = await alertsFor(s.enrolmentId);
      expect(await awareOn(alert!.alertId)).toBe(asked);
      expect(await dueDate(alert!.alertId)).toBe(await addWorkingDaysToDate(ctx.db, ctx.tenantId, asked, 10, 'statutory'));
    });

    it('SME-80: any change but a student\'s withdrawal, approved for a future date, is known and reported from the decision', async () => {
      const s = await sponsoredOpen('Uki2', { caseTypeCode: 'transfer', requestedEffectiveDate: `${Y + 2}-02-01`, reasonCategoryCode: 'academic', destinationModeOfStudyCode: 'part-time' });
      await ctx.db.execute(sql`UPDATE student_status_case SET created_at = now() - interval '6 days' WHERE id = ${s.statusCaseId}`);
      expect((await decide(s.statusCaseId, 'approved')).statusCode).toBe(200);
      const [alert] = await alertsFor(s.enrolmentId);
      expect(await awareOn(alert!.alertId)).toBe(today());
      expect(await dueDate(alert!.alertId)).toBe(await addWorkingDaysToDate(ctx.db, ctx.tenantId, today(), 10, 'statutory'));
    });

    it('SME-80: a change dated before the case needs the awareness date; one long past leaves a due date already missed', async () => {
      const s = await sponsoredOpen('Ukp', { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-02-01`, reasonCategoryCode: 'personal' });
      const missing = await decide(s.statusCaseId, 'approved');
      expect(missing.statusCode).toBe(422);
      expect(missing.json<{ detail: string }>().detail).toContain('record the date the institution knew');
      expect((await decide(s.statusCaseId, 'approved', deciderJwt, { sponsorAwareOn: `${Y}-02-03` })).statusCode).toBe(200);
      const [alert] = await alertsFor(s.enrolmentId);
      expect(await awareOn(alert!.alertId)).toBe(`${Y}-02-03`);
      const [deadline] = await deadlineFor(alert!.alertId);
      // The due date is kept as it fell, in the past, for the sweep to mark missed (ADR-039).
      expect(new Date(deadline!.due_at).getTime()).toBeLessThan(Date.now());
      expect(await dueDate(alert!.alertId)).toBe(await addWorkingDaysToDate(ctx.db, ctx.tenantId, `${Y}-02-03`, 10, 'statutory'));
    });

    it('raises a withdrawal report with a statutory deadline, which making the report meets', async () => {
      const s = await sponsoredDecided('Ukw', { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-02-01`, reasonCategoryCode: 'personal' });
      const [alert, ...more] = await alertsFor(s.enrolmentId);
      expect(more).toEqual([]);
      expect(alert).toMatchObject({ alertTypeCode: 'withdrawal', resolvedAt: null, sourceRef: `student-status-case:${s.statusCaseId}`, resolutionCode: null });
      const [deadline] = await deadlineFor(alert!.alertId);
      expect(deadline).toMatchObject({ deadline_type_code: 'ukvi-status-report', owner_role_code: 'regulatory-officer', status_code: 'open' });
      const days = (new Date(deadline!.due_at).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(11.5); // 10 working days span at least 12 calendar days
      expect(days).toBeLessThan(30);

      expect((await call('POST', `/regulatory/ukvi/compliance-alerts/${alert!.alertId}/resolve`, complianceJwt)).statusCode).toBe(204);
      expect((await alertsFor(s.enrolmentId))[0]).toMatchObject({ resolutionCode: 'reported' });
      expect((await deadlineFor(alert!.alertId))[0]!.status_code).toBe('met');
    });

    it('reports a transfer as a change of course and a long interruption as a deferral', async () => {
      const t = await sponsoredDecided('Ukt', { caseTypeCode: 'transfer', requestedEffectiveDate: `${Y}-02-01`, reasonCategoryCode: 'academic', destinationModeOfStudyCode: 'part-time' });
      expect((await alertsFor(t.enrolmentId)).map((a) => a.alertTypeCode)).toEqual(['change-of-course']);
      const i = await sponsoredDecided('Uki', { caseTypeCode: 'interruption', requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-09-21`, reasonCategoryCode: 'personal' });
      expect(await alertsFor(i.enrolmentId)).toMatchObject([{ alertTypeCode: 'deferral', resolvedAt: null }]);
    });

    it('records that a break of 60 days or less needs no report, with no deadline', async () => {
      const s = await sponsoredDecided('Uks', { caseTypeCode: 'interruption', requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-03-01`, reasonCategoryCode: 'personal' });
      const [alert] = await alertsFor(s.enrolmentId);
      expect(alert).toMatchObject({ alertTypeCode: 'deferral', resolutionCode: 'not-required' });
      expect(alert!.resolvedAt).not.toBeNull();
      expect(await deadlineFor(alert!.alertId)).toEqual([]);
    });

    it('raises nothing for a student who is not sponsored', async () => {
      const s = await student('Ukn');
      const c = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-02-01`, reasonCategoryCode: 'personal' });
      expect((await decide(c.statusCaseId, 'approved')).statusCode).toBe(200);
      expect(await alertsFor(s.enrolmentId)).toEqual([]);
    });
  });

  // BL-459 (BP-02 delegate review N2): a decider cannot satisfy a gate with
  // their own advice; the same advice from someone else does.
  it('ignores compliance advice recorded by the decider', async () => {
    const s = await student('Own');
    await ctx.db.execute(sql`
      INSERT INTO ukvi_visa_status (id, tenant_id, enrolment_id, cas_reference, status_code, effective_date, valid_from)
      VALUES (gen_random_uuid(), ${ctx.tenantId}, ${s.enrolmentId}, 'CAS-OWN-1', 'active', '2026-09-01', now())
    `);
    const w = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-02-01`, reasonCategoryCode: 'personal' });
    const deciderAndCompliance = await ctx.makeJwt({ sub: 'registry-officer-2', roles: ['registry-administrator', 'regulatory-officer'] });
    expect((await call('POST', `/status-cases/${w.statusCaseId}/assessments`, deciderAndCompliance, {
      assessorRoleCode: 'compliance', outcomeCode: 'supports',
    })).statusCode).toBe(200);
    const refused = await decide(w.statusCaseId, 'approved', deciderAndCompliance);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toMatch(/UKVI compliance advice/);
    expect((await call('POST', `/status-cases/${w.statusCaseId}/assessments`, complianceJwt, {
      assessorRoleCode: 'compliance', outcomeCode: 'supports',
    })).statusCode).toBe(200);
    expect((await decide(w.statusCaseId, 'approved', deciderAndCompliance, { sponsorAwareOn: dateInZone(new Date(), 'Europe/London') })).statusCode).toBe(200);
  });

  // BL-220 (BP-02 delegate review F9, R8): each assessor code needs its own role.
  it('records advice under an assessor code only from that code\'s role', async () => {
    const s = await student('Bind');
    const c = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-02-01`, reasonCategoryCode: 'personal' });
    const advise = (jwt: string, assessorRoleCode: string) =>
      call('POST', `/status-cases/${c.statusCaseId}/assessments`, jwt, { assessorRoleCode, outcomeCode: 'supports' });
    expect((await advise(registryJwt, 'compliance')).statusCode).toBe(403);
    expect((await advise(registryJwt, 'finance')).statusCode).toBe(403);
    expect((await advise(registryJwt, 'academic')).statusCode).toBe(403);
    expect((await advise(academicJwt, 'compliance')).statusCode).toBe(403);
    expect((await advise(financeJwt, 'destination-academic')).statusCode).toBe(403);
    expect((await advise(complianceJwt, 'compliance')).statusCode).toBe(200);
    expect((await advise(financeJwt, 'finance')).statusCode).toBe(200);
    expect((await advise(academicJwt, 'academic')).statusCode).toBe(200);
    const recorded = (await call('GET', `/status-cases/${c.statusCaseId}`, registryJwt)).json<Case>().assessments;
    expect(recorded.map((a) => a.assessorRoleCode).sort()).toEqual(['academic', 'compliance', 'finance']);
  });

  it('ignores destination support recorded by the decider of a transfer', async () => {
    const s = await student('OwnT');
    const programme = await call('POST', '/programmes', registryJwt, { code: 'TDP-OWN', title: 'Own Destination', fheqLevel: 6, creditTotal: 360 });
    const t = await open(s.enrolmentId, s.jwt, {
      caseTypeCode: 'transfer', requestedEffectiveDate: `${Y}-02-01`,
      destinationProgrammeId: programme.json<{ programmeId: string }>().programmeId,
    });
    const both = await ctx.makeJwt({ sub: 'registry-officer-2', roles: ['registry-administrator', 'programme-approver'] });
    expect((await call('POST', `/status-cases/${t.statusCaseId}/assessments`, both, {
      assessorRoleCode: 'destination-academic', outcomeCode: 'supports',
    })).statusCode).toBe(200);
    const refused = await decide(t.statusCaseId, 'approved', both);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toMatch(/destination programme's support/);
  });
});

describe('who sees what of a case (SME-31, BL-221)', () => {
  it('gives each reader the reason category and notes their role may see, and audits every read', async () => {
    const s = await student('Sme');
    const c = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'interruption', reasonCategoryCode: 'health', requestedEffectiveDate: `${Y}-01-15`, expectedReturnDate: `${Y}-09-21` });
    expect((await call('POST', `/status-cases/${c.statusCaseId}/assessments`, academicJwt, { assessorRoleCode: 'academic', outcomeCode: 'supports', note: 'Academic note: restart at semester 1' })).statusCode).toBe(200);
    expect((await decide(c.statusCaseId, 'approved', deciderJwt, { reason: 'Staff note: occupational health seen', studentReason: 'Your interruption is approved.' })).statusCode).toBe(200);

    type Seen = { reasonCategoryCode: string | null; decisionReason: string | null; studentReason: string | null; decidedBy: string | null; assessments: Array<{ note: string | null; assessedBy: string }> };
    const read = async (jwt: string) => {
      const res = await call('GET', `/status-cases/${c.statusCaseId}`, jwt);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<Seen>();
    };

    const registry = await read(registryJwt);
    expect(registry).toMatchObject({ reasonCategoryCode: 'health', decisionReason: 'Staff note: occupational health seen' });
    expect(registry.assessments[0]?.note).toBe('Academic note: restart at semester 1');

    const academic = await read(academicJwt);
    expect(academic).toMatchObject({ reasonCategoryCode: 'health', decisionReason: 'Staff note: occupational health seen' });

    const compliance = await read(complianceJwt);
    expect(compliance).toMatchObject({ reasonCategoryCode: 'health', decisionReason: null });
    expect(compliance.assessments[0]?.note).toBeNull();

    const finance = await read(financeJwt);
    expect(finance).toMatchObject({ reasonCategoryCode: null, decisionReason: null });
    expect(JSON.stringify(finance)).not.toContain('Academic note');

    const own = await read(s.jwt);
    expect(own).toMatchObject({ reasonCategoryCode: 'health', decisionReason: null, studentReason: 'Your interruption is approved.', decidedBy: null, assessments: [] });
    expect(JSON.stringify(own)).not.toMatch(/Staff note|Academic note|registry-officer/);
    // The student's enrolment list gets the same view.
    const ownList = (await call('GET', `/enrolments/${s.enrolmentId}/status-cases`, s.jwt)).json<Seen[]>();
    expect(JSON.stringify(ownList)).not.toMatch(/Staff note|Academic note/);

    // Personal tutors see no cases until their own tutees are recorded (BL-718).
    const tutor = await ctx.makeJwt({ sub: 'tutor-1', roles: ['personal-tutor'] });
    expect((await call('GET', `/status-cases/${c.statusCaseId}`, tutor)).statusCode).toBe(403);
    expect((await call('GET', '/status-cases', tutor)).statusCode).toBe(403);

    const reads = (await ctx.db.execute(sql`SELECT actor_id FROM audit_record WHERE entity_type = 'student_status_case' AND entity_id = ${c.statusCaseId}::uuid AND action_type = 'read'`)) as unknown as Array<{ actor_id: string }>;
    expect(new Set(reads.map((r) => r.actor_id))).toEqual(new Set(['registry-officer-1', 'academic-1', 'compliance-1', 'finance-1', 'student-Sme']));
  });
});

describe('access and failure', () => {
  it('a student can only see and request changes for their own enrolment', async () => {
    const a = await student('Aaa');
    const b = await student('Bbb');
    expect((await call('GET', `/enrolments/${b.enrolmentId}/status-cases`, a.jwt)).statusCode).toBe(403);
    expect((await call('POST', `/enrolments/${b.enrolmentId}/status-cases`, a.jwt, { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-01-15` })).statusCode).toBe(403);
    expect((await call('POST', `/enrolments/${a.enrolmentId}/status-cases`, a.jwt, { caseTypeCode: 'suspension', requestedEffectiveDate: `${Y}-01-15` })).statusCode).toBe(403);
  });

  it('a change the enrolment refuses leaves the case open', async () => {
    const s = await student('Fail');
    const c = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', requestedEffectiveDate: `${Y}-02-01` });
    // An effective date before the current enrolment version is refused.
    const res = await decide(c.statusCaseId, 'approved', deciderJwt, { effectiveDate: '2001-01-01' });
    expect(res.statusCode).toBe(422);
    expect((await call('GET', `/status-cases/${c.statusCaseId}`, registryJwt)).json<Case>().statusCode).toBe('requested');
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('enrolled');
  });

  it('lists open cases for the registry worklist', async () => {
    const list = (await call('GET', '/status-cases', registryJwt)).json<Case[]>();
    expect(list.every((c) => c.statusCode === 'requested')).toBe(true);
    expect(list.length).toBeGreaterThan(0);
  });

  it('shows assessors who cannot open student records who each case is about', async () => {
    const list = (await call('GET', '/status-cases', academicJwt)).json<Array<Case & { subject: { personId: string; studentName: string; studentNumber: string } }>>();
    expect(list.length).toBeGreaterThan(0);
    for (const c of list) {
      expect(c.subject.personId).toBe(c.personId);
      expect(c.subject.studentName).toMatch(/Status$/);
      expect(c.subject.studentNumber).not.toBe('');
    }
    const one = (await call('GET', `/status-cases/${list[0]!.statusCaseId}`, academicJwt)).json<{ subject: { personId: string } }>();
    expect(one.subject.personId).toBe(list[0]!.personId);
  });
});

describe('reinstatement after withdrawal (BL-222, F11, R10)', () => {
  const deliveries = async (flowCode: string, personId: string) => (await ctx.db.execute(sql`
    SELECT payload FROM delivery_item WHERE flow_code = ${flowCode} AND person_id = ${personId}::uuid ORDER BY created_at`)) as unknown as Array<{ payload: Record<string, unknown> }>;

  it('only the institution reverses a withdrawal, on an outcome reference, decided by a second person; the withdrawal stays in the history', async () => {
    const s = await student('Rein');
    const w = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', reasonCategoryCode: 'employment', requestedEffectiveDate: `${Y}-02-01` });
    expect((await decide(w.statusCaseId, 'approved')).statusCode).toBe(200);
    expect((await enrolmentStatus(s.enrolmentId)).statusCode).toBe('withdrawn');

    // Not the student's to ask for, and not without the outcome that overturned it.
    expect((await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, s.jwt, { caseTypeCode: 'reinstatement', requestedEffectiveDate: `${Y}-03-01` })).statusCode).toBe(403);
    expect((await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, registryJwt, { caseTypeCode: 'reinstatement', initiatedByCode: 'institution', requestedEffectiveDate: `${Y}-03-01` })).statusCode).toBe(422);
    expect((await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, registryJwt, { caseTypeCode: 'reinstatement', initiatedByCode: 'student', requestedEffectiveDate: `${Y}-03-01`, institutionalOutcomeRef: 'appeal:APP-1' })).statusCode).toBe(422);
    const r = await open(s.enrolmentId, registryJwt, {
      caseTypeCode: 'reinstatement', initiatedByCode: 'institution', requestedEffectiveDate: `${Y}-03-01`, institutionalOutcomeRef: 'appeal:APP-2026-14',
    });
    expect(r).toMatchObject({ caseTypeCode: 'reinstatement', initiatedByCode: 'institution' });

    // The person who opened it cannot decide it.
    expect((await decide(r.statusCaseId, 'approved', registryJwt)).statusCode).toBe(409);
    const approved = await decide(r.statusCaseId, 'approved', deciderJwt, { studentReason: 'Your appeal was upheld, so your withdrawal is reversed.' });
    expect(approved.statusCode, approved.body).toBe(200);

    const now = (await ctx.db.execute(sql`SELECT status_code, actual_end_date, last_attendance_date FROM enrolment
      WHERE id = ${s.enrolmentId}::uuid AND recorded_until IS NULL ORDER BY valid_from DESC LIMIT 1`)) as unknown as Array<{ status_code: string; actual_end_date: string | null; last_attendance_date: string | null }>;
    expect(now[0]).toEqual({ status_code: 'enrolled', actual_end_date: null, last_attendance_date: null });
    const transitions = (await ctx.db.execute(sql`SELECT from_status_code, to_status_code FROM enrolment_status_transition WHERE enrolment_id = ${s.enrolmentId}::uuid ORDER BY effective_at`)) as unknown as Array<{ from_status_code: string; to_status_code: string }>;
    expect(transitions.map((t) => `${t.from_status_code}>${t.to_status_code}`)).toEqual(['enrolled>withdrawn', 'withdrawn>enrolled']);
    const withdrawnPeriod = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM enrolment
      WHERE id = ${s.enrolmentId}::uuid AND recorded_until IS NULL AND status_code = 'withdrawn'`)) as unknown as Array<{ n: number }>;
    expect(withdrawnPeriod[0]!.n).toBe(1);

    // IAM and library are told the new level: the enrolment's end had reached them (N3).
    expect((await deliveries('F-SIS-IAM-01', s.personId)).at(-1)?.payload).toMatchObject({ accessLevel: 'full' });
    expect((await deliveries('F-SIS-LIB-01', s.personId)).at(-1)?.payload).toMatchObject({ enrolmentStatus: 'enrolled', accessAction: 'grant' });

    // The student is told, in the institution's words.
    const notices = (await ctx.db.execute(sql`SELECT title FROM notification WHERE person_id = ${s.personId}::uuid ORDER BY created_at`)) as unknown as Array<{ title: string }>;
    expect(notices.at(-1)?.title).toBe('We have decided to reinstate you on your programme, reversing your withdrawal');
  });

  it('starts only from withdrawn', async () => {
    const s = await student('Notw');
    const res = await call('POST', `/enrolments/${s.enrolmentId}/status-cases`, registryJwt, { caseTypeCode: 'reinstatement', initiatedByCode: 'institution', requestedEffectiveDate: `${Y}-03-01`, institutionalOutcomeRef: 'appeal:APP-2' });
    expect(res.statusCode).toBe(422);
  });
});
