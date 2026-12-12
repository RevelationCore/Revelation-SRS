/**
 * BL-699 (SME-72): the decision-notice foundation. The review route comes
 * from the institution's settings, or general wording and no date while they
 * are unset; a working-day time limit skips bank holidays; the ombudsman
 * follows the bank-holiday division; and a notice goes to the portal and to
 * every address on record, and is recorded once with what it named.
 */
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { GENERAL_WORDING } from '../src/platform/decision-notices/decision-notice-service.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let adminJwt: string;
const auth = (jwt: string) => ({ authorization: `Bearer ${jwt}` });

beforeAll(async () => {
  ctx = await startTestApp();
  adminJwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });
afterEach(() => { vi.useRealTimers(); });

async function configure(patch: Record<string, unknown>): Promise<void> {
  const res = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/tenant/configuration', headers: auth(adminJwt), payload: patch });
  expect(res.statusCode, res.body).toBe(200);
}

async function student(emails: { emailPersonal?: string; emailInstitutional?: string }): Promise<string> {
  const jwt = await ctx.makeJwt({ roles: ['registry-administrator'] });
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers: auth(jwt), payload: { legalFirstName: 'Notice', legalFamilyName: 'Student', ...emails } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ personId: string }>().personId;
}

const svc = () => ctx.app.decisionNoticeService;

async function emailChannel(on: boolean): Promise<void> {
  const flags = (await ctx.app.inject({ method: 'GET', url: '/api/v1/feature-flags', headers: auth(adminJwt) })).json<Array<{ flagKey: string; featureFlagId: string }>>();
  const flag = flags.find((f) => f.flagKey === 'communications.channel.email.enabled')!;
  await ctx.db.execute(sql`UPDATE feature_flag_assignment SET active_to = now() - interval '1 millisecond'
    WHERE flag_id = ${flag.featureFlagId}::uuid AND tenant_id = ${ctx.tenantId}::uuid AND (active_to IS NULL OR active_to > now())`);
  const res = await ctx.app.inject({
    method: 'POST', url: `/api/v1/feature-flags/${flag.featureFlagId}/assignments`, headers: auth(adminJwt),
    payload: { variantKey: on ? 'on' : 'off', activeFrom: new Date(Date.now() - 1000).toISOString() },
  });
  expect(res.statusCode, res.body).toBe(201);
}

describe('decision notices (BL-699)', () => {
  it('uses general wording and gives no date while the review route is not set', async () => {
    const route = await svc().reviewRouteFor(ctx.tenantId, 'status');
    expect(route).toMatchObject({
      procedureName: GENERAL_WORDING.statusProcedure, procedureNameSource: 'general-wording',
      procedureUrl: null, timeLimit: null, askBy: null, supportContact: null, supportSource: 'general-wording',
    });
    expect((await svc().reviewRouteFor(ctx.tenantId, 'ec')).procedureName).toBe(GENERAL_WORDING.ecProcedure);
    const { scheme } = await svc().ombudsmanFor(ctx.tenantId);
    const text = svc().routeParagraphs(route, scheme).join(' ');
    expect(text).toContain(GENERAL_WORDING.noTimeLimit);
    expect(text).toContain(GENERAL_WORDING.support);
    expect(text).toContain('Completion of Procedures letter');
  });

  it('dates a working-day time limit past a bank holiday, and a calendar-day one without skipping', async () => {
    await configure({ decisionNotices: { statusReview: { procedureName: 'Academic Appeals Procedure', procedureUrl: 'https://example.ac.uk/appeals', timeLimit: 5 }, ecReview: { timeLimit: 10, timeLimitDayType: 'calendar-days' } } });
    await ctx.db.execute(sql`INSERT INTO non_working_day (tenant_id, date, division_code, description, source, created_by)
      VALUES (${ctx.tenantId}::uuid, '2027-05-31', 'england-and-wales', 'Spring bank holiday', 'manual', 'test')`);
    const friday = new Date('2027-05-28T10:00:00Z');
    const status = await svc().reviewRouteFor(ctx.tenantId, 'status', friday);
    expect(status).toMatchObject({ procedureName: 'Academic Appeals Procedure', procedureNameSource: 'institution', timeLimit: 5, timeLimitDayType: 'working-days' });
    expect(status.askBy).toBe('2027-06-07'); // Tue 1 to Mon 7 June; without the holiday it would be Fri 4 June
    expect((await svc().reviewRouteFor(ctx.tenantId, 'ec', friday)).askBy).toBe('2027-06-07'); // 10 calendar days
    expect(svc().routeParagraphs(status, (await svc().ombudsmanFor(ctx.tenantId)).scheme)[0]).toContain('Ask by 7 June 2027.');
  });

  it('names the ombudsman from the division: OIA for England and Wales, SPSO for Scotland, NIPSO for Northern Ireland', async () => {
    expect((await svc().ombudsmanFor(ctx.tenantId)).scheme.code).toBe('oia');
    await configure({ calendar: { division: 'scotland' } });
    expect(await svc().ombudsmanFor(ctx.tenantId)).toMatchObject({ scheme: { code: 'spso' }, source: 'calendar.division=scotland' });
    await configure({ calendar: { division: 'northern-ireland' } });
    expect((await svc().ombudsmanFor(ctx.tenantId)).scheme).toMatchObject({ code: 'nipso', timeLimit: '6 months' });
    await configure({ calendar: { division: 'england-and-wales' } });
  });

  it('sends to the portal and every address on record, and records the notice once', async () => {
    await emailChannel(true);
    const personId = await student({ emailPersonal: 'notice.personal@example.com', emailInstitutional: 'notice.student@uni.example.ac.uk' });
    const subjectId = '7a1d0c1e-0000-4000-8000-000000000699';
    const notice = await svc().notify(ctx.tenantId, {
      personId, kind: 'status-case', subjectEntityType: 'student_status_case', subjectEntityId: subjectId, route: 'status',
      title: 'Your request to interrupt your studies has been approved', body: 'Your request has been approved as you asked.',
      linkPath: '/status-changes', emailTemplateKey: 'student-decision.status-case', emailPayload: { decisionKind: 'your request to interrupt your studies' }, actorId: 'decider-1',
    });
    expect(notice.portalBody).toContain('Your request has been approved as you asked.');
    expect(notice.portalBody).toContain('Academic Appeals Procedure (https://example.ac.uk/appeals)');
    expect(notice).toMatchObject({ ombudsmanSchemeCode: 'oia', ombudsmanContentVersion: 'OIA Rules 2026-12', ombudsmanSource: 'calendar.division=england-and-wales', emailTemplateVersion: 1 });
    expect(notice.reviewRoute).toMatchObject({ procedureNameSource: 'institution', timeLimit: 5 });
    expect(notice.emailDispatches.map((d) => d.addressKind).sort()).toEqual(['institutional', 'personal']);
    expect(notice.emailDispatches.every((d) => d.dispatchId && d.statusCode === 'dispatched')).toBe(true);

    const [portal] = await ctx.db.execute(sql`SELECT title, body FROM notification WHERE id = ${notice.portalNotificationId}::uuid`) as unknown as Array<{ title: string; body: string }>;
    expect(portal).toMatchObject({ title: 'Your request to interrupt your studies has been approved' });
    // The email names the decision and the date, never the reason (the content rule).
    const emails = await ctx.db.execute(sql`SELECT subject, body_text FROM email_message WHERE communication_dispatch_id IN (${sql.join(notice.emailDispatches.map((d) => sql`${d.dispatchId}::uuid`), sql`, `)})`) as unknown as Array<{ subject: string; body_text: string }>;
    expect(emails).toHaveLength(2);
    for (const e of emails) {
      expect(e.subject).toBe('A decision has been made about your request to interrupt your studies');
      expect(e.body_text).toContain('To ask for a review, ask by'); // the date, since a time limit is set
      expect(e.body_text).not.toContain('approved as you asked');
    }
    expect((await svc().noticesFor(ctx.tenantId, 'student_status_case', subjectId))).toHaveLength(1);
  });

  it('still sends the portal notice and records no-address when the student has no email', async () => {
    const personId = await student({});
    const notice = await svc().notify(ctx.tenantId, {
      personId, kind: 'ec-outcome', subjectEntityType: 'ec_determination', subjectEntityId: '7a1d0c1e-0000-4000-8000-000000000700', route: 'ec',
      title: 'A decision on your exceptional circumstances claim', body: 'Outcome: defer.', linkPath: '/circumstances',
      emailTemplateKey: 'student-decision.ec-outcome', actorId: 'decider-1',
    });
    expect(notice.portalNotificationId).not.toBeNull();
    expect(notice.emailDispatches).toEqual([{ dispatchId: null, addressKind: null, statusCode: 'no-address' }]);
  });
});
