/**
 * BL-223 (SME-72): the student is told when a status case is decided, with a
 * reason written for them and the review route, and never the staff reason.
 * A withdrawal for not registering has a fixed reason and goes in full by
 * email; other emails only say that a decision has been made.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_APPROVAL_REASON, formatNoticeDate } from '../src/platform/status-cases/status-case-notice.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let adminJwt: string;
let registryJwt: string;
let deciderJwt: string;
let thirdJwt: string;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

/** A date `days` from today (negative: in the past), as YYYY-MM-DD. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const STAFF_REASON = 'Staff note: GP letter mentions anxiety and medication';

interface Notice {
  notice_kind: string; portal_title: string; portal_body: string;
  email_dispatches: Array<{ dispatchId: string | null; statusCode: string }>;
}

async function noticesFor(statusCaseId: string): Promise<Notice[]> {
  return await ctx.db.execute(sql`SELECT notice_kind, portal_title, portal_body, email_dispatches FROM student_decision_notice
    WHERE subject_entity_type = 'student_status_case' AND subject_entity_id = ${statusCaseId}::uuid`) as unknown as Notice[];
}

async function emailsFor(notice: Notice): Promise<Array<{ subject: string; body_text: string }>> {
  const ids = notice.email_dispatches.map((d) => d.dispatchId).filter((id): id is string => Boolean(id));
  expect(ids.length).toBeGreaterThan(0);
  return await ctx.db.execute(sql`SELECT subject, body_text FROM email_message WHERE communication_dispatch_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`) as unknown as Array<{ subject: string; body_text: string }>;
}

async function emailChannelOn(): Promise<void> {
  const flags = (await call('GET', '/feature-flags', adminJwt)).json<Array<{ flagKey: string; featureFlagId: string }>>();
  const flag = flags.find((f) => f.flagKey === 'communications.channel.email.enabled')!;
  await ctx.db.execute(sql`UPDATE feature_flag_assignment SET active_to = now() - interval '1 millisecond'
    WHERE flag_id = ${flag.featureFlagId}::uuid AND tenant_id = ${ctx.tenantId}::uuid AND (active_to IS NULL OR active_to > now())`);
  const res = await call('POST', `/feature-flags/${flag.featureFlagId}/assignments`, adminJwt, { variantKey: 'on', activeFrom: new Date(Date.now() - 1000).toISOString() });
  expect(res.statusCode, res.body).toBe(201);
}

async function student(name: string): Promise<{ personId: string; enrolmentId: string; jwt: string }> {
  const person = await call('POST', '/students', registryJwt, {
    legalFirstName: name, legalFamilyName: 'Notice', emailPersonal: `${name.toLowerCase()}@example.com`, emailInstitutional: `${name.toLowerCase()}@uni.example.ac.uk`,
  });
  expect(person.statusCode, person.body).toBe(201);
  const personId = person.json<{ personId: string }>().personId;
  const enrolment = await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-21' });
  expect(enrolment.statusCode, enrolment.body).toBe(201);
  const enrolmentId = enrolment.json<{ enrolmentId: string }>().enrolmentId;
  await ctx.fixture(sql`UPDATE enrolment SET valid_from = '2024-01-01', recorded_at = '2024-01-01' WHERE id = ${enrolmentId}::uuid`);
  return { personId, enrolmentId, jwt: await ctx.makeJwt({ sub: `student-${name}`, roles: ['student'], srsPersonId: personId }) };
}

async function open(enrolmentId: string, jwt: string, body: Record<string, unknown>): Promise<string> {
  const res = await call('POST', `/enrolments/${enrolmentId}/status-cases`, jwt, body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ statusCaseId: string }>().statusCaseId;
}

const decide = (id: string, body: Record<string, unknown>, jwt = deciderJwt) =>
  // Every case decided here ends attendance, which needs the last date of attendance (BL-215).
  call('POST', `/status-cases/${id}/decision`, jwt, { reason: STAFF_REASON, ...(body['decisionCode'] === 'approved' ? { lastAttendanceDate: '2020-01-01' } : {}), ...body });

beforeAll(async () => {
  ctx = await startTestApp();
  adminJwt = await ctx.makeJwt({ sub: 'notice-admin', roles: ['tenant-administrator'] });
  registryJwt = await ctx.makeJwt({ sub: 'notice-registry', roles: ['registry-administrator'] });
  deciderJwt = await ctx.makeJwt({ sub: 'notice-decider', roles: ['registry-administrator'] });
  thirdJwt = await ctx.makeJwt({ sub: 'notice-confirmer', roles: ['registry-administrator'] });
  await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2030.1' });
  await emailChannelOn();
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

describe('status-case decision notices (BL-223)', () => {
  it('an approval as asked gets the default reason, the dates and the review route; the email names only the kind of decision', async () => {
    const s = await student('Ada');
    const id = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'interruption', requestedEffectiveDate: day(-5), expectedReturnDate: day(200) });
    const res = await decide(id, { decisionCode: 'approved' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ studentReason: string | null }>().studentReason).toBeNull();

    const [notice, ...more] = await noticesFor(id);
    expect(more).toHaveLength(0);
    expect(notice).toMatchObject({ notice_kind: 'status-case', portal_title: 'Your request to interrupt your studies has been approved' });
    expect(notice!.portal_body).toContain(DEFAULT_APPROVAL_REASON);
    expect(notice!.portal_body).toContain('You are expected to return on');
    expect(notice!.portal_body).toContain('If you think this decision is wrong');
    expect(notice!.portal_body).not.toContain(STAFF_REASON);
    expect(notice!.email_dispatches.map((d) => d.statusCode)).toEqual(['dispatched', 'dispatched']);

    for (const e of await emailsFor(notice!)) {
      expect(e.subject).toBe('A decision has been made about your request to interrupt your studies');
      expect(e.body_text).not.toMatch(/approved|refused/);
      expect(e.body_text).not.toContain(DEFAULT_APPROVAL_REASON);
      expect(e.body_text).not.toContain(STAFF_REASON);
      expect(e.body_text).toContain(`/enrolments/${s.enrolmentId}`);
    }
  });

  it('a refusal needs a reason for the student; the notice gives it, never the staff reason, and the email does not', async () => {
    const s = await student('Ben');
    const id = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', reasonCategoryCode: 'employment', requestedEffectiveDate: day(-3) });
    const refused = await decide(id, { decisionCode: 'rejected' });
    expect(refused.statusCode).toBe(422);
    expect(refused.body).toContain('Write a reason for the student');
    expect(await noticesFor(id)).toHaveLength(0);

    const studentReason = 'We need to talk to you about your options before you leave. Please book a meeting with your adviser.';
    const res = await decide(id, { decisionCode: 'rejected', studentReason });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ studentReason: string }>().studentReason).toBe(studentReason);
    const [notice] = await noticesFor(id);
    expect(notice!.portal_title).toBe('Your request to withdraw from your studies has been refused');
    expect(notice!.portal_body).toContain(`Reason: ${studentReason}`);
    expect(notice!.portal_body).toContain('Your studies continue as before.');
    expect(notice!.portal_body).not.toContain(STAFF_REASON);
    for (const e of await emailsFor(notice!)) {
      expect(e.body_text).not.toContain(studentReason);
      expect(e.body_text).not.toContain(STAFF_REASON);
    }
  });

  it('a different date than the one asked for, or a case the institution started, needs a reason for the student', async () => {
    const s = await student('Cara');
    const id = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'interruption', requestedEffectiveDate: day(-5), expectedReturnDate: day(200) });
    expect((await decide(id, { decisionCode: 'approved', effectiveDate: day(-2) })).statusCode).toBe(422);
    expect((await decide(id, { decisionCode: 'approved', returnDate: day(220) })).statusCode).toBe(422);
    const changed = await decide(id, { decisionCode: 'approved', effectiveDate: day(-2), studentReason: 'Your last attendance was later than the date you gave.' });
    expect(changed.statusCode, changed.body).toBe(200);
    expect((await noticesFor(id))[0]!.portal_body).toContain('Reason: Your last attendance was later than the date you gave.');

    const t = await student('Dev');
    const suspension = await open(t.enrolmentId, registryJwt, {
      caseTypeCode: 'suspension', initiatedByCode: 'institution', reasonCategoryCode: 'conduct', requestedEffectiveDate: day(-1), institutionalOutcomeRef: 'conduct-panel:9',
    });
    const missing = await decide(suspension, { decisionCode: 'approved' });
    expect(missing.statusCode).toBe(422);
    expect(missing.body).toContain('a decision the institution started');
    expect((await decide(suspension, { decisionCode: 'approved', studentReason: 'The conduct panel found the allegation proven.' })).statusCode).toBe(200);
    const [notice] = await noticesFor(suspension);
    expect(notice!.portal_title).toBe('We have decided to suspend your studies');
    expect(notice!.portal_body).toContain('Reason category:');
    expect(notice!.portal_body).toContain('Your account stays open in limited form while your studies are suspended.');
    expect((await emailsFor(notice!))[0]!.subject).toBe('A decision has been made about your studies');
  });

  it('a back-dated approval is notified when the second person confirms it, not when it is proposed', async () => {
    const s = await student('Eli');
    const id = await open(s.enrolmentId, s.jwt, { caseTypeCode: 'withdrawal', reasonCategoryCode: 'employment', requestedEffectiveDate: day(-60) });
    const proposed = await decide(id, { decisionCode: 'approved', retrospectiveReasonCode: 'late-notification', studentReason: 'You told us late that you had left.' });
    expect(proposed.statusCode, proposed.body).toBe(200);
    expect(proposed.json<{ statusCode: string }>().statusCode).toBe('requested');
    expect(await noticesFor(id)).toHaveLength(0);

    expect((await call('POST', `/status-cases/${id}/retrospective-confirmation`, thirdJwt)).statusCode).toBe(200);
    const [notice] = await noticesFor(id);
    expect(notice!.portal_title).toBe('Your request to withdraw from your studies has been approved');
    expect(notice!.portal_body).toContain('Reason: You told us late that you had left.');
  });

  it('a withdrawal for not registering has the fixed reason, needs no written reason, and its email carries the full notice', async () => {
    const s = await student('Fay');
    const period = (await call('POST', '/registration-periods', registryJwt, { academicYear: '2030-31', opensAt: `${day(-90)}T00:00:00Z`, closesAt: `${day(-25)}T12:00:00Z` })).json<{ periodId: string }>();
    expect((await call('POST', `/registration-periods/${period.periodId}/closure`, registryJwt)).statusCode).toBe(200);
    const nrCase = (await call('GET', `/non-registration-cases?enrolmentId=${s.enrolmentId}`, registryJwt)).json<Array<{ caseId: string }>>()[0]!.caseId;
    for (const reference of ['Call log A', 'Call log B']) {
      expect((await call('POST', `/non-registration-cases/${nrCase}/contact-attempts`, registryJwt, { channelCode: 'phone', reference })).statusCode).toBe(201);
    }
    // The contacts were made weeks ago, so the notice period has run (and the date is within the back-dating limit).
    const [first, second] = [day(-24), day(-20)];
    await ctx.fixture(sql`UPDATE case_evidence_reference SET received_at = CASE evidence_ref WHEN 'Call log A' THEN ${`${first}T10:00:00Z`}::timestamptz ELSE ${`${second}T10:00:00Z`}::timestamptz END
      WHERE business_case_id = ${nrCase}::uuid AND source_reference = 'contact-attempt'`);
    const staffReason = 'Did not register; tutor says has moved abroad';
    const decided = await call('POST', `/non-registration-cases/${nrCase}/decision`, registryJwt, { reason: staffReason, policyVersion: 'GR-2030' });
    expect(decided.statusCode, decided.body).toBe(200);
    const statusCaseId = decided.json<{ outcome: { statusCaseId: string } }>().outcome.statusCaseId;
    // Nothing is sent until someone else approves the withdrawal.
    expect(await noticesFor(statusCaseId)).toHaveLength(0);

    const approved = await call('POST', `/status-cases/${statusCaseId}/decision`, deciderJwt, { decisionCode: 'approved', reason: 'Non-registration' });
    expect(approved.statusCode, approved.body).toBe(200);
    const [notice] = await noticesFor(statusCaseId);
    expect(notice!.notice_kind).toBe('non-registration-withdrawal');
    expect(notice!.portal_body).toContain('because you did not register for 2030-31');
    const contacted = `we did not hear from you after we contacted you on ${formatNoticeDate(first)} and ${formatNoticeDate(second)}`;
    expect(notice!.portal_body).toContain(`Reason: You did not register by ${formatNoticeDate(day(-25))}, and ${contacted}.`);
    expect(notice!.portal_body).not.toContain(staffReason);
    expect(notice!.portal_body).not.toContain('Non-registration');

    const emails = await emailsFor(notice!);
    expect(emails).toHaveLength(2);
    for (const e of emails) {
      expect(e.subject).toMatch(/^You have been withdrawn from /);
      expect(e.body_text).toContain(contacted);
      expect(e.body_text).toContain('If you think this decision is wrong');
      expect(e.body_text).not.toContain(staffReason);
    }
  });
});
