import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { statutoryResponseDate } from '../src/platform/privacy/rights-request-service.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;
/** A second member of the data-protection team: refusals, erasures and restrictions are decided by someone other than the opener (BL-481). */
let deciderJwt: string;

beforeAll(async () => {
  ctx    = await startTestApp();
  jwt    = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ roles: ['dpo'] });
  deciderJwt = await ctx.makeJwt({ roles: ['dpo'], sub: 'dpo-decider-02' });
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

async function createPerson(legalFirstName: string, legalFamilyName: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/students',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { legalFirstName, legalFamilyName },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ personId: string }>().personId;
}

describe('Individual rights, retention & disposal (BPR-D18)', () => {
  it('opens a DSAR, records scope/search, decides, and applies a restriction', async () => {
    const personId = await createPerson('DSAR', 'Subject');

    const openRequest = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/rights-requests',
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: {
        personId,
        requestTypeCode: 'access',
        statutoryDeadlineDate: '2027-11-01',
        ownerId: 'dpo-01',
      },
    });
    expect(openRequest.statusCode).toBe(201);
    const { requestId } = openRequest.json<{ requestId: string }>();

    const scope = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/rights-requests/${requestId}/scope`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { scopeEntityType: 'person_identity', scopeDescription: 'All held personal data' },
    });
    expect(scope.statusCode).toBe(201);

    const search = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/rights-requests/${requestId}/search-manifest`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { searchedSystem: 'srs-core', recordCount: 12 },
    });
    expect(search.statusCode).toBe(201);

    const decision = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/rights-requests/${requestId}/decision`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { decisionTypeCode: 'granted' },
    });
    expect(decision.statusCode).toBe(201);
    const { decisionId } = decision.json<{ decisionId: string }>();

    const restriction = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/rights-restrictions',
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { personId, restrictionTypeCode: 'no-marketing', rightsDecisionId: decisionId },
    });
    expect(restriction.statusCode).toBe(201);
    const { restrictionId } = restriction.json<{ restrictionId: string }>();

    const lift = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/rights-restrictions/${restrictionId}/lift`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() },
    });
    expect(lift.statusCode, lift.body).toBe(204);
  });

  // BL-480 (BP-08 delegate review N-2): applying and lifting are audited, limited
  // to the data-protection team, and a lift records who, why, and when the
  // person was told, which must come first (Art. 18(3)).
  it('audits a restriction, keeps it to the data-protection team, and lifts it only with a reason after telling the person', async () => {
    const personId = await createPerson('Restricted', 'Subject');
    const registryJwt = await ctx.makeJwt({ roles: ['registry-administrator'] });
    const apply = (token: string) => ctx.app.inject({
      method: 'POST', url: '/api/v1/rights-restrictions', headers: { authorization: `Bearer ${token}` },
      payload: { personId, restrictionTypeCode: 'processing-paused' },
    });
    expect((await apply(registryJwt)).statusCode).toBe(403);
    const applied = await apply(dpoJwt);
    expect(applied.statusCode).toBe(201);
    const { restrictionId } = applied.json<{ restrictionId: string }>();
    const lift = (token: string, payload?: Record<string, unknown>) => ctx.app.inject({
      method: 'PATCH', url: `/api/v1/rights-restrictions/${restrictionId}/lift`, headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    });
    const told = new Date().toISOString();

    expect((await lift(registryJwt, { liftReasonCode: 'person-withdrew', subjectInformedAt: told })).statusCode).toBe(403);
    expect((await lift(dpoJwt)).statusCode).toBe(400);
    expect((await lift(dpoJwt, { liftReasonCode: 'because', subjectInformedAt: told })).statusCode).toBe(422);
    expect((await lift(dpoJwt, { liftReasonCode: 'accuracy-verified', subjectInformedAt: new Date(Date.now() + 86_400_000).toISOString() })).statusCode).toBe(422);
    expect((await lift(dpoJwt, { liftReasonCode: 'accuracy-verified', subjectInformedAt: '2020-01-01T00:00:00Z' })).statusCode).toBe(422);

    const ok = await lift(dpoJwt, { liftReasonCode: 'accuracy-verified', subjectInformedAt: told });
    expect(ok.statusCode, ok.body).toBe(204);
    expect((await lift(dpoJwt, { liftReasonCode: 'accuracy-verified', subjectInformedAt: told })).statusCode).toBe(409);

    const [row] = await ctx.db.execute(sql`SELECT lifted_at, lifted_by, lift_reason_code, subject_informed_at FROM processing_restriction WHERE id = ${restrictionId}`) as unknown as Array<Record<string, unknown>>;
    expect(row).toMatchObject({ lift_reason_code: 'accuracy-verified' });
    expect(row?.['lifted_by']).toBeTruthy();
    expect(row?.['subject_informed_at']).toBeTruthy();

    const audit = await ctx.db.execute(sql`SELECT action_type, reason_code, reason_text FROM audit_record WHERE entity_type = 'processing_restriction' AND entity_id = ${restrictionId} ORDER BY occurred_at`) as unknown as Array<{ action_type: string; reason_code: string; reason_text: string | null }>;
    expect(audit.map((a) => [a.action_type, a.reason_code])).toEqual([['create', 'processing-paused'], ['update', 'accuracy-verified']]);
    expect(audit.every((a) => a.reason_text === null)).toBe(true);
  });

  it('blocks disposition while a hold is active, and allows it once lifted is recorded on a fresh assignment', async () => {
    const personId = await createPerson('Retention', 'Subject');

    const schedule = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/retention-schedules',
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { entityType: 'student-record', retentionPeriodMonths: '72', triggerEventCode: 'end-of-study' },
    });
    expect(schedule.statusCode).toBe(201);
    const { retentionScheduleId } = schedule.json<{ retentionScheduleId: string }>();

    const assignment = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/retention-schedules/${retentionScheduleId}/assignments`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { entityType: 'person', entityId: personId, scheduledDisposalDate: '2033-09-20' },
    });
    expect(assignment.statusCode).toBe(201);
    const { retentionAssignmentId } = assignment.json<{ retentionAssignmentId: string }>();

    const hold = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/retention-assignments/${retentionAssignmentId}/holds`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { holdReasonCode: 'litigation' },
    });
    expect(hold.statusCode).toBe(201);

    const blockedDisposition = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/retention-assignments/${retentionAssignmentId}/disposition`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { dispositionTypeCode: 'anonymised' },
    });
    expect(blockedDisposition.statusCode).toBe(422);

    // A fresh assignment with no hold can be disposed of.
    const assignment2 = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/retention-schedules/${retentionScheduleId}/assignments`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { entityType: 'person', entityId: personId },
    });
    expect(assignment2.statusCode).toBe(201);
    const { retentionAssignmentId: assignmentId2 } = assignment2.json<{ retentionAssignmentId: string }>();

    const disposition = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/retention-assignments/${assignmentId2}/disposition`,
      headers: { authorization: `Bearer ${dpoJwt}` },
      payload: { dispositionTypeCode: 'anonymised' },
    });
    expect(disposition.statusCode).toBe(201);

    // Both assignments, schedules and the original request are now browsable rather than write-only.
    const requestsList = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/rights-requests',
      headers: { authorization: `Bearer ${dpoJwt}` },
    });
    expect(requestsList.statusCode).toBe(200);

    const schedulesList = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/retention-schedules',
      headers: { authorization: `Bearer ${dpoJwt}` },
    });
    expect(schedulesList.statusCode).toBe(200);
    expect(schedulesList.json<Array<{ retentionScheduleId: string }>>())
      .toContainEqual(expect.objectContaining({ retentionScheduleId }));

    const assignmentsList = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/retention-assignments?retentionScheduleId=${retentionScheduleId}`,
      headers: { authorization: `Bearer ${dpoJwt}` },
    });
    expect(assignmentsList.statusCode).toBe(200);
    const assignments = assignmentsList.json<Array<{ retentionAssignmentId: string; hasActiveHold: boolean; disposed: boolean }>>();
    expect(assignments).toContainEqual(expect.objectContaining({ retentionAssignmentId, hasActiveHold: true, disposed: false }));
    expect(assignments).toContainEqual(expect.objectContaining({ retentionAssignmentId: assignmentId2, hasActiveHold: false, disposed: true }));
  });
});

describe('the statutory clock on a rights request (BL-288, BL-583)', () => {
  const open = async () => {
    const personId = await createPerson('Clock', 'Subject');
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/rights-requests', headers: { authorization: `Bearer ${dpoJwt}` }, payload: { personId, requestTypeCode: 'access', ownerId: 'dpo-01' } });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ requestId: string }>().requestId;
  };
  const post = (url: string, payload: Record<string, unknown> = {}) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${dpoJwt}` }, payload });
  const deadlines = async (requestId: string) => (await ctx.db.execute(sql`
    SELECT status_code, due_at, owner_role_code, deadline_type_code FROM case_deadline WHERE subject_type = 'individual_rights_request' AND subject_id = ${requestId}::uuid ORDER BY created_at`)) as unknown as Array<{ status_code: string; due_at: Date | string; owner_role_code: string; deadline_type_code: string }>;
  const stored = async (requestId: string) => ((await ctx.db.execute(sql`SELECT statutory_deadline_date::text AS d, received_at FROM individual_rights_request WHERE id = ${requestId}::uuid`)) as unknown as Array<{ d: string; received_at: Date | string }>)[0]!;

  it('computes the deadline a month from receipt and sets the DPO\'s statutory case deadline; the decision meets it', async () => {
    const requestId = await open();
    const r = await stored(requestId);
    const received = new Date(r.received_at);
    const monthOn = new Date(Date.UTC(received.getUTCFullYear(), received.getUTCMonth() + 1, Math.min(received.getUTCDate(), new Date(Date.UTC(received.getUTCFullYear(), received.getUTCMonth() + 2, 0)).getUTCDate())));
    // The same date next month, or the next working day after it.
    expect(r.d >= monthOn.toISOString().slice(0, 10)).toBe(true);
    expect(new Date(r.d).getTime() - monthOn.getTime()).toBeLessThan(5 * 24 * 3600 * 1000);
    const [d] = await deadlines(requestId);
    expect(d).toMatchObject({ status_code: 'open', owner_role_code: 'dpo', deadline_type_code: 'rights-request-response' });
    expect(new Date(d!.due_at).toISOString().slice(0, 10)).toBe(r.d);

    expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'granted' })).statusCode).toBe(201);
    expect((await deadlines(requestId))[0]!.status_code).toBe('met');
  });

  it('stopping the clock sets the deadline aside; restarting it adds the days stopped', async () => {
    const requestId = await open();
    const before = (await stored(requestId)).d;
    expect((await post(`/rights-requests/${requestId}/clock-pause`, { reasonCode: 'because' })).statusCode).toBe(422);
    expect((await post(`/rights-requests/${requestId}/clock-pause`, { reasonCode: 'awaiting-identity' })).statusCode).toBe(204);
    expect((await post(`/rights-requests/${requestId}/clock-pause`, { reasonCode: 'awaiting-identity' })).statusCode).toBe(409);
    expect((await deadlines(requestId)).map((d) => d.status_code)).toEqual(['cancelled']);
    // Three days later.
    await ctx.db.execute(sql`UPDATE individual_rights_request SET clock_paused_at = clock_paused_at - interval '3 days' WHERE id = ${requestId}::uuid`);
    const resumed = await post(`/rights-requests/${requestId}/clock-resume`);
    expect(resumed.statusCode, resumed.body).toBe(200);
    const after = resumed.json<{ statutoryDeadlineDate: string }>().statutoryDeadlineDate;
    // The three days are added to the statutory date before it rolls to a working day, so compare with that
    // (comparing with `before` + 3 failed whenever `before` had already rolled over a weekend).
    const raw = statutoryResponseDate(new Date((await stored(requestId)).received_at), 0, 3).toISOString().slice(0, 10);
    expect(after >= raw && after > before).toBe(true);
    expect(new Date(after).getTime() - new Date(raw).getTime()).toBeLessThan(5 * 24 * 3600 * 1000);
    const ds = await deadlines(requestId);
    expect(ds.map((d) => d.status_code)).toEqual(['cancelled', 'open']);
    expect(new Date(ds[1]!.due_at).toISOString().slice(0, 10)).toBe(after);
  });

  it('extends once by two months when the person was told within the first month', async () => {
    const requestId = await open();
    const later = new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString();
    expect((await post(`/rights-requests/${requestId}/extension`, { reasonCode: 'complex', personInformedAt: later })).statusCode).toBe(422);
    const extended = await post(`/rights-requests/${requestId}/extension`, { reasonCode: 'complex', personInformedAt: new Date().toISOString() });
    expect(extended.statusCode, extended.body).toBe(200);
    const due = extended.json<{ statutoryDeadlineDate: string }>().statutoryDeadlineDate;
    expect(new Date(due).getTime()).toBeGreaterThan(Date.now() + 85 * 24 * 3600 * 1000);
    expect(new Date((await deadlines(requestId))[0]!.due_at).toISOString().slice(0, 10)).toBe(due);
    expect((await post(`/rights-requests/${requestId}/extension`, { reasonCode: 'numerous', personInformedAt: new Date().toISOString() })).statusCode).toBe(409);
  });
});

describe('rights decisions: reasons, exemptions, per-type process and the complaint route (BL-623)', () => {
  const post = (url: string, payload: Record<string, unknown> = {}, token = dpoJwt) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, payload });
  const get = (url: string) => ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { authorization: `Bearer ${dpoJwt}` } });
  const open = async (requestTypeCode: string, personId?: string) => {
    const pid = personId ?? await createPerson('Typed', 'Subject');
    const res = await post('/rights-requests', { personId: pid, requestTypeCode, ownerId: 'dpo-01' });
    expect(res.statusCode, res.body).toBe(201);
    return { personId: pid, requestId: res.json<{ requestId: string }>().requestId };
  };
  const caseProcess = async (requestId: string) => ((await ctx.db.execute(sql`
    SELECT bc.process_id FROM individual_rights_request q JOIN business_case bc ON bc.id = q.business_case_id AND bc.recorded_until IS NULL
    WHERE q.id = ${requestId}::uuid`)) as unknown as Array<{ process_id: string }>)[0]!.process_id;

  it('routes each request type to its process, and lists it with its clock', async () => {
    const access = await open('access');
    const erasure = await open('erasure');
    expect(await caseProcess(access.requestId)).toBe('BP-08-003');
    expect(await caseProcess(erasure.requestId)).toBe('BP-08-004');
    expect((await post(`/rights-requests/${erasure.requestId}/clock-pause`, { reasonCode: 'awaiting-identity' })).statusCode).toBe(204);

    const list = (await get('/rights-requests')).json<Array<Record<string, unknown>>>();
    const listed = list.find((r) => r['individualRightsRequestId'] === erasure.requestId);
    expect(listed).toMatchObject({ processId: 'BP-08-004', clockPauseReasonCode: 'awaiting-identity', extensionMonths: 0, decided: false });
    expect(listed?.['clockPausedAt']).toBeTruthy();
    expect(list.some((r) => r['individualRightsRequestId'] === access.requestId)).toBe(true);

    const detail = await get(`/rights-requests/${erasure.requestId}`);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json()).toMatchObject({ process: { processId: 'BP-08-004', article: 'UK GDPR Art. 17' }, decision: null });
  });

  it('a refusal gives a reason valid for the type, and the exemptions when one applies; the response carries the complaint route', async () => {
    const { requestId } = await open('access');
    const decide = (body: Record<string, unknown>) => post(`/rights-requests/${requestId}/decision`, body, deciderJwt);
    expect((await decide({ decisionTypeCode: 'refused' })).statusCode).toBe(422);
    expect((await decide({ decisionTypeCode: 'refused', decisionReasonCode: 'data-accurate' })).statusCode).toBe(422);
    expect((await decide({ decisionTypeCode: 'refused', decisionReasonCode: 'because' })).statusCode).toBe(422);
    expect((await decide({ decisionTypeCode: 'partially-granted', decisionReasonCode: 'exemption-applies' })).statusCode).toBe(422);
    expect((await decide({ decisionTypeCode: 'partially-granted', decisionReasonCode: 'exemption-applies', exemptionCodes: ['not-an-exemption'] })).statusCode).toBe(422);
    expect((await decide({ decisionTypeCode: 'refused', decisionReasonCode: 'manifestly-excessive', exemptionCodes: ['sch2-para16-third-party'] })).statusCode).toBe(422);
    expect((await decide({ decisionTypeCode: 'granted', decisionReasonCode: 'manifestly-excessive' })).statusCode).toBe(422);
    expect((await decide({ decisionTypeCode: 'not-upheld' })).statusCode).toBe(422);
    expect((await get(`/rights-requests/${requestId}`)).json<{ decided: boolean }>().decided).toBe(false);

    const ok = await decide({ decisionTypeCode: 'partially-granted', decisionReasonCode: 'exemption-applies', exemptionCodes: ['sch2-para16-third-party', 'sch2-para24-confidential-references'] });
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json()).toMatchObject({ restrictionId: null, complaintRoute: { supervisoryAuthority: { name: "Information Commissioner's Office", url: 'https://ico.org.uk/make-a-complaint/' } } });
    expect((await decide({ decisionTypeCode: 'granted' })).statusCode).toBe(409);

    const detail = (await get(`/rights-requests/${requestId}`)).json<Record<string, unknown>>();
    expect(detail['decided']).toBe(true);
    expect(detail['decision']).toMatchObject({
      decisionTypeCode: 'partially-granted', decisionReasonCode: 'exemption-applies', exemptionCodes: ['sch2-para16-third-party', 'sch2-para24-confidential-references'],
    });
    const [audit] = await ctx.db.execute(sql`SELECT reason_code FROM audit_record WHERE entity_type = 'rights_decision' AND entity_id = ${ok.json<{ decisionId: string }>().decisionId}`) as unknown as Array<{ reason_code: string }>;
    expect(audit?.reason_code).toBe('exemption-applies');
  });

  it('a type-specific reason is refused for another type', async () => {
    const { requestId } = await open('erasure');
    expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'refused', decisionReasonCode: 'data-accurate' }, deciderJwt)).statusCode).toBe(422);
    expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'refused', decisionReasonCode: 'legal-obligation-to-retain' }, deciderJwt)).statusCode).toBe(201);
  });

  it('granting a restriction request applies a processing-paused restriction, and only the data-protection team may', async () => {
    const { personId, requestId } = await open('restriction');
    const registryJwt = await ctx.makeJwt({ roles: ['registry-administrator'] });
    expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'granted' }, registryJwt)).statusCode).toBe(403);
    const ok = await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'granted' }, deciderJwt);
    expect(ok.statusCode, ok.body).toBe(201);
    const { decisionId, restrictionId } = ok.json<{ decisionId: string; restrictionId: string }>();
    expect(restrictionId).toBeTruthy();
    const [row] = await ctx.db.execute(sql`SELECT person_id, restriction_type_code, rights_decision_id, lifted_at FROM processing_restriction WHERE id = ${restrictionId}::uuid`) as unknown as Array<Record<string, unknown>>;
    expect(row).toMatchObject({ person_id: personId, restriction_type_code: 'processing-paused', rights_decision_id: decisionId, lifted_at: null });

    // Refusing one applies nothing.
    const other = await open('restriction');
    const refused = await post(`/rights-requests/${other.requestId}/decision`, { decisionTypeCode: 'refused', decisionReasonCode: 'restriction-ground-not-met' }, deciderJwt);
    expect(refused.json<{ restrictionId: string | null }>().restrictionId).toBeNull();
  });

  it('a complaint is acknowledged within 30 days and decided upheld or not', async () => {
    const { requestId } = await open('complaint');
    const [d] = await ctx.db.execute(sql`
      SELECT cd.status_code, cd.deadline_type_code, cd.due_at, q.received_at FROM case_deadline cd JOIN individual_rights_request q ON q.id = cd.subject_id
      WHERE cd.subject_type = 'individual_rights_request' AND cd.subject_id = ${requestId}::uuid`) as unknown as Array<{ status_code: string; deadline_type_code: string; due_at: Date | string; received_at: Date | string }>;
    expect(d).toMatchObject({ status_code: 'open', deadline_type_code: 'rights-complaint-acknowledgement' });
    const received = new Date(d!.received_at);
    const day30 = new Date(Date.UTC(received.getUTCFullYear(), received.getUTCMonth(), received.getUTCDate() + 29)).toISOString().slice(0, 10);
    expect(new Date(d!.due_at).toISOString().slice(0, 10)).toBe(day30);

    expect((await post(`/rights-requests/${requestId}/clock-pause`, { reasonCode: 'awaiting-identity' })).statusCode).toBe(409);
    expect((await post(`/rights-requests/${requestId}/extension`, { reasonCode: 'complex', personInformedAt: new Date().toISOString() })).statusCode).toBe(409);
    const access = await open('access');
    expect((await post(`/rights-requests/${access.requestId}/acknowledgement`)).statusCode).toBe(409);

    expect((await post(`/rights-requests/${requestId}/acknowledgement`)).statusCode).toBe(204);
    expect((await post(`/rights-requests/${requestId}/acknowledgement`)).statusCode).toBe(409);
    const [after] = await ctx.db.execute(sql`SELECT status_code FROM case_deadline WHERE subject_id = ${requestId}::uuid`) as unknown as Array<{ status_code: string }>;
    expect(after?.status_code).toBe('met');

    expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'granted' })).statusCode).toBe(422);
    const decided = await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'not-upheld' });
    expect(decided.statusCode, decided.body).toBe(201);
    expect(decided.json<{ complaintRoute: { supervisoryAuthority: { telephone: string } } }>().complaintRoute.supervisoryAuthority.telephone).toBe('0303 123 1113');
  });

  it('deciding a complaint before acknowledging it acknowledges it', async () => {
    const { requestId } = await open('complaint');
    expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'upheld' })).statusCode).toBe(201);
    const detail = (await get(`/rights-requests/${requestId}`)).json<{ acknowledgedAt: string | null }>();
    expect(detail.acknowledgedAt).toBeTruthy();
    const [after] = await ctx.db.execute(sql`SELECT status_code FROM case_deadline WHERE subject_id = ${requestId}::uuid`) as unknown as Array<{ status_code: string }>;
    expect(after?.status_code).toBe('met');
  });
});

describe('rights requests are the data-protection team\'s, and a second person decides a refusal, erasure or restriction (BL-481)', () => {
  const post = (url: string, payload: Record<string, unknown>, token: string) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, payload });
  const open = async (requestTypeCode: string) => {
    const personId = await createPerson('Second', 'Person');
    const res = await post('/rights-requests', { personId, requestTypeCode, ownerId: 'dpo-01' }, dpoJwt);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ requestId: string }>().requestId;
  };

  it('registry staff can no longer open, list or decide a rights request', async () => {
    const registryJwt = await ctx.makeJwt({ roles: ['registry-administrator'] });
    const personId = await createPerson('Registry', 'Blocked');
    expect((await post('/rights-requests', { personId, requestTypeCode: 'access', ownerId: 'r-01' }, registryJwt)).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/rights-requests', headers: { authorization: `Bearer ${registryJwt}` } })).statusCode).toBe(403);
    const requestId = await open('access');
    expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'granted' }, registryJwt)).statusCode).toBe(403);
    const [row] = await ctx.db.execute(sql`SELECT opened_by FROM individual_rights_request WHERE id = ${requestId}::uuid`) as unknown as Array<{ opened_by: string }>;
    expect(row?.opened_by).toBeTruthy();
  });

  it('the opener may grant access, but not refuse, partly grant, or grant an erasure or restriction', async () => {
    const access = await open('access');
    expect((await post(`/rights-requests/${access}/decision`, { decisionTypeCode: 'granted' }, dpoJwt)).statusCode).toBe(201);

    const refusal = await open('access');
    expect((await post(`/rights-requests/${refusal}/decision`, { decisionTypeCode: 'refused', decisionReasonCode: 'manifestly-excessive' }, dpoJwt)).statusCode).toBe(403);
    expect((await post(`/rights-requests/${refusal}/decision`, { decisionTypeCode: 'partially-granted', decisionReasonCode: 'manifestly-excessive' }, dpoJwt)).statusCode).toBe(403);
    expect((await post(`/rights-requests/${refusal}/decision`, { decisionTypeCode: 'refused', decisionReasonCode: 'manifestly-excessive' }, deciderJwt)).statusCode).toBe(201);

    for (const type of ['erasure', 'restriction']) {
      const requestId = await open(type);
      expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'granted' }, dpoJwt)).statusCode, type).toBe(403);
      expect((await post(`/rights-requests/${requestId}/decision`, { decisionTypeCode: 'granted' }, deciderJwt)).statusCode, type).toBe(201);
    }
  });
});
