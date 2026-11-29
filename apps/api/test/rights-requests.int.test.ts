import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let dpoJwt: string;

beforeAll(async () => {
  ctx    = await startTestApp();
  jwt    = await ctx.makeJwt();
  dpoJwt = await ctx.makeJwt({ roles: ['dpo'] });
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
      payload: { entityType: 'person', retentionPeriodMonths: '72', triggerEventCode: 'end-of-study' },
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
