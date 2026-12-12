/**
 * Full engagement-domain coverage, migrated from apps/api/test/engagement.int.test.ts
 * as part of the Stage 1 cutover. Fixtures now seed the module's local
 * enrolment_person_map via a synthetic srs.student.enrolled event (dispatched
 * directly, no NATS) instead of calling core's /students and /enrolments
 * endpoints, which this module no longer has access to. Local state changes
 * are captured via the onEvent sink instead of a spied SRS_EVENTS publisher,
 * since this module never publishes onto that stream.
 */

import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DomainEventEnvelope } from '@revelation-srs/domain';
import { EVENT_TYPES } from '@revelation-srs/domain';

import { AttendanceEventConsumer } from '../src/consumers/consumer.js';
import type { LocalEngagementEvent } from '../src/services/engagement-service.js';
import type { ValueSetClient } from '../src/srs/srs-value-set-client.js';

import { approvePolicy, POLICY_APPROVER_ROLE, POLICY_APPROVER_SUB } from './helpers/policy.js';
import { startTestApp, type TestAttendanceApp } from './helpers/test-db.js';

/** Rejects only the one known-bad code the original core value-set config disallowed. */
class TestValueSetClient implements ValueSetClient {
  // eslint-disable-next-line @typescript-eslint/require-await
  async validateFieldValue(_entity: string, _field: string, value: string): Promise<boolean | null> {
    return value !== 'automatically-withdrawn';
  }
}

let ctx: TestAttendanceApp;
let consumer: AttendanceEventConsumer;
let registryJwt: string;
let tutorJwt: string;
let personalTutorJwt: string;
let studentJwt: string;
let tenantAdminJwt: string;
let engagementOfficerJwt: string;
const capturedEvents: LocalEngagementEvent[] = [];

function makeEnvelope<T>(type: string, payload: T, tenantId: string): DomainEventEnvelope<T> {
  return {
    id:                 randomUUID(),
    type,
    version:            '1.0.0',
    schemaRef:          `https://schemas.srs.ac.uk/events/${type}/v1.0.0`,
    tenantId,
    occurredAt:         new Date().toISOString(),
    publishedAt:        new Date().toISOString(),
    validAt:            new Date().toISOString(),
    correlationId:      randomUUID(),
    causationId:        randomUUID(),
    source:             'srs-core',
    dataClassification: 'personal',
    payload,
  };
}

beforeAll(async () => {
  ctx = await startTestApp({ onEvent: (event) => capturedEvents.push(event), valueSetClient: new TestValueSetClient() });
  consumer = new AttendanceEventConsumer('nats://unused', ctx.db, ctx.app.log);
  registryJwt = ctx.makeJwt({ roles: ['registry-administrator'] });
  tutorJwt = ctx.makeJwt({ roles: ['module-tutor'] });
  personalTutorJwt = ctx.makeJwt({ roles: ['personal-tutor'] });
  studentJwt = ctx.makeJwt({ roles: ['student'] });
  tenantAdminJwt = ctx.makeJwt({ roles: ['tenant-administrator'] });
  engagementOfficerJwt = ctx.makeJwt({ roles: ['engagement-officer'] });
}, 120_000);

beforeEach(() => {
  capturedEvents.length = 0;
});

afterAll(async () => {
  await ctx?.teardown();
});

describe('Attendance and engagement Increment C', () => {
  it('creates, lists and publishes an expected event idempotently by source version', async () => {
    const fixture = await createFixture('ENG101');
    const payload = eventPayload(fixture);

    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/engagement/events',
      headers: { authorization: `Bearer ${registryJwt}` },
      payload,
    });
    expect(created.statusCode).toBe(201);
    const result = created.json<{ expectedEventId: string; created: boolean }>();
    expect(result.created).toBe(true);

    const replay = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/engagement/events',
      headers: { authorization: `Bearer ${registryJwt}` },
      payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ expectedEventId: result.expectedEventId, created: false });

    const listed = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/engagement/events?personId=${fixture.personId}`,
      headers: { authorization: `Bearer ${tutorJwt}` },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json<Array<{ expectedEventId: string; activityTypeCode: string }>>())
      .toContainEqual(expect.objectContaining({
        expectedEventId: result.expectedEventId,
        activityTypeCode: 'lecture',
      }));

    expect(capturedEvents.filter((event) => event.type === 'attendance.expected-event.created'))
      .toHaveLength(1);
  });

  it('records an observation once for repeated idempotency keys', async () => {
    const fixture = await createFixture('ENG102');
    const expectedEventId = await createEvent(fixture, 'TT-ENG102');
    const payload = observationPayload('OBS-ENG102', '1', 'absent');

    const created = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/engagement/events/${expectedEventId}/observations`,
      headers: {
        authorization: `Bearer ${tutorJwt}`,
        'idempotency-key': 'observation-eng102-v1',
      },
      payload,
    });
    expect(created.statusCode).toBe(201);
    const result = created.json<{ observationId: string; created: boolean }>();

    const replay = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/engagement/events/${expectedEventId}/observations`,
      headers: {
        authorization: `Bearer ${tutorJwt}`,
        'idempotency-key': 'observation-eng102-v1',
      },
      payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ observationId: result.observationId, created: false });
    expect(capturedEvents.filter((event) => event.type === 'attendance.observation.recorded'))
      .toHaveLength(1);
  });

  it('corrects an observation by appending a version and revision record', async () => {
    const fixture = await createFixture('ENG103');
    const expectedEventId = await createEvent(fixture, 'TT-ENG103');
    const observationId = await createObservation(expectedEventId, 'OBS-ENG103');

    const corrected = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/engagement/observations/${observationId}/corrections`,
      headers: {
        authorization: `Bearer ${tutorJwt}`,
        'idempotency-key': 'observation-eng103-v2',
      },
      payload: {
        sourceVersion: '2',
        outcomeCode: 'attended',
        dataQualityCode: 'corrected',
        correctionReasonCode: 'staff-entry-error',
        correctionReason: 'Tutor confirmed the original register was incorrect.',
      },
    });
    expect(corrected.statusCode).toBe(201);

    const versions = await ctx.db.execute(sql`
      SELECT outcome_code, data_quality_code, recorded_until
      FROM attendance.engagement_observation
      WHERE tenant_id = ${ctx.tenantId} AND id = ${observationId}
      ORDER BY recorded_at
    `) as Array<{ outcome_code: string; data_quality_code: string; recorded_until: Date | null }>;
    expect(versions).toHaveLength(2);
    expect(versions[0]?.outcome_code).toBe('absent');
    expect(versions[0]?.recorded_until).not.toBeNull();
    expect(versions[1]).toMatchObject({
      outcome_code: 'attended',
      data_quality_code: 'corrected',
      recorded_until: null,
    });

    const revisions = await ctx.db.execute(sql`
      SELECT correction_reason_code, disputed
      FROM attendance.engagement_observation_revision
      WHERE tenant_id = ${ctx.tenantId} AND observation_id = ${observationId}
    `) as Array<{ correction_reason_code: string; disputed: boolean }>;
    expect(revisions).toEqual([{ correction_reason_code: 'staff-entry-error', disputed: false }]);
    expect(capturedEvents).toContainEqual(expect.objectContaining({
      type: 'attendance.observation.corrected',
    }));
  });

  it('returns the current expected-event and observation timeline', async () => {
    const fixture = await createFixture('ENG104');
    const expectedEventId = await createEvent(fixture, 'TT-ENG104');
    const observationId = await createObservation(expectedEventId, 'OBS-ENG104');

    const response = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/engagement/students/${fixture.personId}/timeline`,
      headers: { authorization: `Bearer ${personalTutorJwt}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<{
      events: Array<{ expectedEventId: string }>;
      observations: Array<{ observationId: string }>;
    }>()).toMatchObject({
      events: [expect.objectContaining({ expectedEventId })],
      observations: [expect.objectContaining({ observationId })],
    });
  });

  it('rejects missing idempotency headers and invalid controlled values', async () => {
    const fixture = await createFixture('ENG105');
    const expectedEventId = await createEvent(fixture, 'TT-ENG105');

    const missingHeader = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/engagement/events/${expectedEventId}/observations`,
      headers: { authorization: `Bearer ${tutorJwt}` },
      payload: observationPayload('OBS-ENG105', '1', 'attended'),
    });
    expect(missingHeader.statusCode).toBe(400);

    const invalidCode = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/engagement/events/${expectedEventId}/observations`,
      headers: {
        authorization: `Bearer ${tutorJwt}`,
        'idempotency-key': 'observation-eng105-invalid',
      },
      payload: observationPayload('OBS-ENG105', '1', 'automatically-withdrawn'),
    });
    expect(invalidCode.statusCode).toBe(422);
  });

  it('enforces permissions and tenant isolation', async () => {
    const fixture = await createFixture('ENG106');
    const expectedEventId = await createEvent(fixture, 'TT-ENG106');

    const forbidden = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/engagement/events',
      headers: { authorization: `Bearer ${studentJwt}` },
    });
    expect(forbidden.statusCode).toBe(403);

    const otherTenantJwt = ctx.makeJwt({
      tenantId: ctx.secondTenantId,
      roles: ['registry-administrator'],
    });
    const crossTenant = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/engagement/events/${expectedEventId}/observations`,
      headers: {
        authorization: `Bearer ${otherTenantJwt}`,
        'idempotency-key': 'cross-tenant-observation',
      },
      payload: observationPayload('OBS-CROSS', '1', 'attended'),
    });
    expect(crossTenant.statusCode).toBe(404);
  });
});

describe('Attendance and engagement Increment D', () => {
  it('uses an approved policy version to create one explainable review alert', async () => {
    const fixture = await createFixture('ENGD01');
    const eventId = await createEvent(fixture, 'TT-ENGD01');
    await createObservation(eventId, 'OBS-ENGD01');
    const policyVersionId = await createPolicy('STANDARD-ENGAGEMENT', 1, 'approved');
    const payload = evaluationPayload(fixture, policyVersionId);

    const created = await ctx.app.inject({
      method: 'POST', url: '/api/v1/engagement/evaluations',
      headers: { authorization: `Bearer ${engagementOfficerJwt}` }, payload,
    });
    expect(created.statusCode).toBe(201);
    const result = created.json<{
      alert: { alertId: string; evidenceHash: string; explanation: Record<string, unknown>; statusCode: string };
    }>();
    expect(result.alert.statusCode).toBe('open');
    expect(result.alert.evidenceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.alert.explanation).toMatchObject({
      policyCode: 'STANDARD-ENGAGEMENT', policyVersion: 1,
      decision: 'human-review-required', automatedAdverseActionPermitted: false,
    });

    const replay = await ctx.app.inject({
      method: 'POST', url: '/api/v1/engagement/evaluations',
      headers: { authorization: `Bearer ${engagementOfficerJwt}` }, payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ matched: true, alertCreated: false });
    expect(capturedEvents.filter((event) => event.type === 'attendance.alert.raised')).toHaveLength(1);
  });

  it('suspends an alert when the source evidence is disputed', async () => {
    const fixture = await createFixture('ENGD02');
    const eventId = await createEvent(fixture, 'TT-ENGD02');
    const observation = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/events/${eventId}/observations`,
      headers: { authorization: `Bearer ${tutorJwt}`, 'idempotency-key': 'OBS-ENGD02-v1' },
      payload: { ...observationPayload('OBS-ENGD02', '1', 'absent'), dataQualityCode: 'disputed' },
    });
    expect(observation.statusCode).toBe(201);
    const policyVersionId = await createPolicy('STANDARD-ENGAGEMENT', 2, 'approved');
    const response = await ctx.app.inject({
      method: 'POST', url: '/api/v1/engagement/evaluations',
      headers: { authorization: `Bearer ${engagementOfficerJwt}` },
      payload: evaluationPayload(fixture, policyVersionId),
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      alert: {
        statusCode: 'suspended-reconciliation', reevaluationRequired: true,
        explanation: { decision: 'reconciliation-required', automatedAdverseActionPermitted: false },
      },
    });
    expect(capturedEvents).toContainEqual(expect.objectContaining({ type: 'attendance.alert.suspended' }));
  });

  it('rejects draft policies and protects policy and alert routes with RBAC', async () => {
    const fixture = await createFixture('ENGD03');
    const policyVersionId = await createPolicy('DRAFT-ENGAGEMENT', 1, 'draft');
    const rejected = await ctx.app.inject({
      method: 'POST', url: '/api/v1/engagement/evaluations',
      headers: { authorization: `Bearer ${engagementOfficerJwt}` },
      payload: evaluationPayload(fixture, policyVersionId),
    });
    expect(rejected.statusCode).toBe(404);
    const forbiddenPolicy = await ctx.app.inject({
      method: 'POST', url: '/api/v1/engagement/policies',
      headers: { authorization: `Bearer ${engagementOfficerJwt}` }, payload: policyPayload('FORBIDDEN', 1),
    });
    expect(forbiddenPolicy.statusCode).toBe(403);
    const forbiddenAlerts = await ctx.app.inject({
      method: 'GET', url: '/api/v1/engagement/alerts',
      headers: { authorization: `Bearer ${studentJwt}` },
    });
    expect(forbiddenAlerts.statusCode).toBe(403);
  });

  // BL-468 (BP-04 delegate review N1, C2): a policy is created as a draft and
  // approved by someone other than its author, through its own permission.
  describe('policy approval', () => {
    const approveAs = (jwt: string, policyVersionId: string) => ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/policies/${policyVersionId}/approve`,
      headers: { authorization: `Bearer ${jwt}` },
    });

    it('refuses to create a policy already approved', async () => {
      const res = await ctx.app.inject({
        method: 'POST', url: '/api/v1/engagement/policies',
        headers: { authorization: `Bearer ${tenantAdminJwt}` },
        payload: { ...policyPayload('SELF-APPROVED', 1), statusCode: 'approved' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('creates a draft with no approver, whoever creates it', async () => {
      const res = await ctx.app.inject({
        method: 'POST', url: '/api/v1/engagement/policies',
        headers: { authorization: `Bearer ${tenantAdminJwt}` }, payload: policyPayload('DRAFT-ONLY', 1),
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ statusCode: 'draft', approvedBy: null, approvedAt: null });
    });

    it('refuses the author, even holding the approve permission', async () => {
      const author = ctx.makeJwt({ sub: 'policy-author-468', roles: ['tenant-administrator', POLICY_APPROVER_ROLE] });
      const created = await ctx.app.inject({
        method: 'POST', url: '/api/v1/engagement/policies',
        headers: { authorization: `Bearer ${author}` }, payload: policyPayload('AUTHOR-APPROVES', 1),
      });
      expect(created.statusCode).toBe(201);
      const res = await approveAs(author, created.json<{ policyVersionId: string }>().policyVersionId);
      expect(res.statusCode).toBe(403);
      expect(res.json<{ type: string }>().type).toContain('separation-of-duties');
    });

    it('SME-70: only regulatory-officer approves; registry may now draft', async () => {
      const created = await ctx.app.inject({
        method: 'POST', url: '/api/v1/engagement/policies',
        headers: { authorization: `Bearer ${registryJwt}` }, payload: policyPayload('REGISTRY-DRAFT', 1),
      });
      expect(created.statusCode).toBe(201);
      const draft = created.json<{ policyVersionId: string }>().policyVersionId;
      for (const jwt of [engagementOfficerJwt, tenantAdminJwt, ctx.makeJwt({ sub: 'other-registry-468', roles: ['registry-administrator'] })]) {
        expect((await approveAs(jwt, draft)).statusCode).toBe(403);
      }
    });

    it('approves as a second person, replacing the draft, and only once', async () => {
      const draft = await createPolicy('SECOND-PERSON', 1, 'draft');
      const approvedId = await approvePolicy(ctx, draft);
      expect(approvedId).not.toBe(draft);
      const listed = await ctx.app.inject({
        method: 'GET', url: '/api/v1/engagement/policies?policyCode=SECOND-PERSON',
        headers: { authorization: `Bearer ${tenantAdminJwt}` },
      });
      expect(listed.json()).toEqual([expect.objectContaining({
        policyVersionId: approvedId, statusCode: 'approved', approvedBy: POLICY_APPROVER_SUB,
      })]);
      const approver = ctx.makeJwt({ sub: POLICY_APPROVER_SUB, roles: [POLICY_APPROVER_ROLE] });
      expect((await approveAs(approver, approvedId)).statusCode).toBe(422);
      expect((await approveAs(approver, draft)).statusCode).toBe(404);
    });
  });

  // BL-250 (SME-71): the intervention period (evidence window + review
  // deadline) is capped at 60 days, 30 for remote, mixed or undeclared delivery,
  // for policies covering Student-route students; research-only is exempt.
  describe('Student-route intervention limit', () => {
    const create = (policyCode: string, extra: Record<string, unknown>) => ctx.app.inject({
      method: 'POST', url: '/api/v1/engagement/policies',
      headers: { authorization: `Bearer ${tenantAdminJwt}` }, payload: { ...policyPayload(policyCode, 1), ...extra },
    });
    const check = (res: { json: () => unknown }) => (res.json() as { applicability: { sponsorGuidanceCheck: Record<string, unknown> } }).applicability.sponsorGuidanceCheck;

    it('refuses 31 days with delivery undeclared, accepts it in person, and refuses 61 in person', async () => {
      const undeclared = await create('UKVI-31-UNDECLARED', { evidenceWindowDays: 26, reviewDeadlineDays: 5 });
      expect(undeclared.statusCode).toBe(422);
      expect(undeclared.json<{ detail: string }>().detail).toContain('30-day maximum');
      const inPerson = await create('UKVI-31-IN-PERSON', { evidenceWindowDays: 26, reviewDeadlineDays: 5, applicability: { deliveryMode: 'in-person' } });
      expect(inPerson.statusCode).toBe(201);
      expect(check(inPerson)).toMatchObject({ guidanceVersion: 'Student sponsor guidance 10/2026', result: 'within-limit', limitDays: 60, interventionPeriodDays: 31 });
      expect((await create('UKVI-61-IN-PERSON', { evidenceWindowDays: 56, reviewDeadlineDays: 5, applicability: { deliveryMode: 'in-person' } })).statusCode).toBe(422);
    });

    it('exempts a research-only or non-Student-route policy, recording why', async () => {
      const research = await create('UKVI-61-RESEARCH', { evidenceWindowDays: 56, reviewDeadlineDays: 5, applicability: { studyType: 'research' } });
      expect(research.statusCode).toBe(201);
      expect(check(research)).toMatchObject({ result: 'exempt-research', limitDays: null, interventionPeriodDays: 61 });
      const excluded = await create('UKVI-61-EXCLUDED', { evidenceWindowDays: 56, reviewDeadlineDays: 5, applicability: { studentRoute: 'excluded' } });
      expect(check(excluded)).toMatchObject({ result: 'not-student-route' });
    });

    it('refuses an unknown applicability value or a supplied check', async () => {
      expect((await create('UKVI-BAD-MODE', { applicability: { deliveryMode: 'hybrid' } })).statusCode).toBe(422);
      expect((await create('UKVI-FORGED', { applicability: { sponsorGuidanceCheck: { result: 'within-limit' } } })).statusCode).toBe(422);
    });

    it('checks again at approval, so a draft over the limit is not approved, and stamps the approved version', async () => {
      const ok = await create('UKVI-APPROVE', { applicability: { deliveryMode: 'remote', scope: 'kept' } });
      const approvedId = await approvePolicy(ctx, ok.json<{ policyVersionId: string }>().policyVersionId);
      const listed = (await ctx.app.inject({ method: 'GET', url: '/api/v1/engagement/policies?policyCode=UKVI-APPROVE', headers: { authorization: `Bearer ${tenantAdminJwt}` } }))
        .json<Array<{ policyVersionId: string; applicability: Record<string, unknown> }>>();
      expect(listed[0]).toMatchObject({ policyVersionId: approvedId, applicability: { scope: 'kept', sponsorGuidanceCheck: { result: 'within-limit', limitDays: 30, interventionPeriodDays: 19 } } });

      // A draft stored over the limit (made before this check, or edited in place) is refused at approval.
      const old = await create('UKVI-OLD-DRAFT', {});
      const draftId = old.json<{ policyVersionId: string }>().policyVersionId;
      await ctx.db.execute(sql`UPDATE attendance.engagement_policy_version SET evidence_window = '{"durationDays": 40}'::jsonb WHERE version_id = ${draftId}::uuid`);
      const res = await ctx.app.inject({
        method: 'POST', url: `/api/v1/engagement/policies/${draftId}/approve`,
        headers: { authorization: `Bearer ${ctx.makeJwt({ sub: POLICY_APPROVER_SUB, roles: [POLICY_APPROVER_ROLE] })}` },
      });
      expect(res.statusCode).toBe(422);
    });
  });
});

describe('Attendance and engagement Increment E', () => {
  it('opens one assigned intervention from a triaged alert idempotently', async () => {
    const { alertId } = await createOpenAlert('ENGE01');
    const payload = {
      decision: 'open-intervention', assignedRoleCode: 'engagement-officer',
      assignedActorId: 'officer-1', dueAt: '2027-10-15T12:00:00.000Z', reasonCode: 'threshold-met',
    };
    const created = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/alerts/${alertId}/triage`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': 'triage-enge01' }, payload,
    });
    expect(created.statusCode).toBe(201);
    const result = created.json<{ interventionCaseId: string }>();
    const replay = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/alerts/${alertId}/triage`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': 'triage-enge01' }, payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ interventionCaseId: result.interventionCaseId, created: false });
    expect(capturedEvents.filter((event) => event.type === 'attendance.intervention.opened')).toHaveLength(1);
  });

  it('records accessible contacts and actions without restricted narrative', async () => {
    const caseId = await createIntervention('ENGE02');
    const contact = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/cases/${caseId}/contacts`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': 'contact-enge02' },
      payload: {
        channelCode: 'portal', attemptedAt: '2027-10-11T10:00:00.000Z',
        outcomeCode: 'response-received', communicationLocale: 'cy',
        operationalNote: 'Student requested an afternoon appointment.',
      },
    });
    expect(contact.statusCode).toBe(201);
    const action = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/cases/${caseId}/actions`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': 'action-enge02' },
      payload: { actionTypeCode: 'academic-meeting', ownerRoleCode: 'personal-tutor', dueAt: '2027-10-16T12:00:00.000Z' },
    });
    expect(action.statusCode).toBe(201);
    const restricted = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/cases/${caseId}/contacts`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': 'contact-enge02-restricted' },
      payload: {
        channelCode: 'telephone', attemptedAt: '2027-10-11T11:00:00.000Z',
        outcomeCode: 'contacted', operationalNote: 'Medical diagnosis details were discussed.',
      },
    });
    expect(restricted.statusCode).toBe(422);
    const view = await ctx.app.inject({
      method: 'GET', url: `/api/v1/engagement/cases/${caseId}`,
      headers: { authorization: `Bearer ${personalTutorJwt}` },
    });
    expect(view.statusCode).toBe(200);
    expect(view.json()).toMatchObject({
      contacts: [expect.objectContaining({ communicationLocale: 'cy' })],
      actions: [expect.objectContaining({ actionTypeCode: 'academic-meeting' })],
    });
  });

  it('creates a minimum-necessary referral without making a status or sponsor decision', async () => {
    const caseId = await createIntervention('ENGE03');
    const view = await ctx.app.inject({
      method: 'GET', url: `/api/v1/engagement/cases/${caseId}`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}` },
    });
    const versionId = view.json<{ intervention: { versionId: string } }>().intervention.versionId;
    const referred = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/cases/${caseId}/review`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': 'review-enge03' },
      payload: {
        expectedVersionId: versionId, decision: 'refer', reviewAt: '2027-10-14T12:00:00.000Z',
        referral: {
          targetServiceCode: 'sponsor-compliance-review', referralTypeCode: 'compliance-review',
          externalReference: 'SCR-OPAQUE-001',
        },
      },
    });
    expect(referred.statusCode).toBe(201);
    expect(referred.json()).toMatchObject({ statusCode: 'referred' });
    const caseView = await ctx.app.inject({
      method: 'GET', url: `/api/v1/engagement/cases/${caseId}`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}` },
    });
    expect(caseView.json()).toMatchObject({
      referrals: [expect.objectContaining({
        targetServiceCode: 'sponsor-compliance-review', referralTypeCode: 'compliance-review', statusCode: 'pending',
      })],
    });
    expect(JSON.stringify(caseView.json())).not.toMatch(/diagnosis|sponsorDecision|ukviSubmission/i);
    expect(capturedEvents).toContainEqual(expect.objectContaining({ type: 'attendance.referral.created' }));
  });

  it('closes a case with an authorised outcome and immutable prior version', async () => {
    const caseId = await createIntervention('ENGE04');
    const view = await ctx.app.inject({
      method: 'GET', url: `/api/v1/engagement/cases/${caseId}`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}` },
    });
    const versionId = view.json<{ intervention: { versionId: string } }>().intervention.versionId;
    const closed = await ctx.app.inject({
      method: 'POST', url: `/api/v1/engagement/cases/${caseId}/review`,
      headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': 'review-enge04-close' },
      payload: {
        expectedVersionId: versionId, decision: 'close', outcomeCode: 'engagement-restored',
        reviewAt: '2027-10-14T12:00:00.000Z',
      },
    });
    expect(closed.statusCode).toBe(201);
    expect(closed.json()).toMatchObject({ statusCode: 'closed' });
    const versions = await ctx.db.execute(sql`
      SELECT status_code, recorded_until
      FROM attendance.engagement_intervention_case
      WHERE tenant_id = ${ctx.tenantId} AND id = ${caseId}
      ORDER BY recorded_at
    `) as Array<{ status_code: string; recorded_until: Date | null }>;
    expect(versions).toHaveLength(2);
    expect(versions[0]?.recorded_until).not.toBeNull();
    expect(versions[1]).toMatchObject({ status_code: 'closed', recorded_until: null });
    expect(capturedEvents).toContainEqual(expect.objectContaining({ type: 'attendance.intervention.closed' }));
  });
});

interface Fixture {
  personId: string;
  enrolmentId: string;
}

/**
 * Seeds the module's local enrolment_person_map by dispatching a synthetic
 * srs.student.enrolled event, replacing the original test's calls to core's
 * /students and /enrolments endpoints (this module has no access to those).
 */
async function createFixture(_code: string): Promise<Fixture> {
  const personId = randomUUID();
  const enrolmentId = randomUUID();
  await consumer.dispatch(makeEnvelope(
    EVENT_TYPES.STUDENT_ENROLLED,
    { personId, enrolmentId, academicYear: '2027/28', modeOfStudy: 'full-time' },
    ctx.tenantId,
  ));
  return { personId, enrolmentId };
}

function eventPayload(fixture: Fixture) {
  return {
    personId: fixture.personId,
    enrolmentId: fixture.enrolmentId,
    activityTypeCode: 'lecture',
    activityReference: 'MOD-ENG-101',
    eventModeCode: 'in-person',
    scheduledFrom: '2027-10-04T09:00:00.000Z',
    scheduledTo: '2027-10-04T10:00:00.000Z',
    locationReference: 'ROOM-A1',
    sourceSystemCode: 'timetable',
    sourceEventId: `event-${fixture.enrolmentId}`,
    sourceVersion: '1',
  };
}

function observationPayload(sourceEventId: string, sourceVersion: string, outcomeCode: string) {
  return {
    sourceSystemCode: 'manual-register',
    sourceEventId,
    sourceVersion,
    captureMethodCode: 'staff-entry',
    outcomeCode,
    dataQualityCode: 'valid',
    eventTime: '2027-10-04T09:00:00.000Z',
  };
}

async function createEvent(fixture: Fixture, sourceEventId: string): Promise<string> {
  const response = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/engagement/events',
    headers: { authorization: `Bearer ${registryJwt}` },
    payload: { ...eventPayload(fixture), sourceEventId },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ expectedEventId: string }>().expectedEventId;
}

async function createObservation(expectedEventId: string, sourceEventId: string): Promise<string> {
  const response = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/engagement/events/${expectedEventId}/observations`,
    headers: {
      authorization: `Bearer ${tutorJwt}`,
      'idempotency-key': `${sourceEventId}-v1`,
    },
    payload: observationPayload(sourceEventId, '1', 'absent'),
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ observationId: string }>().observationId;
}

function policyPayload(policyCode: string, versionNumber: number) {
  return {
    policyCode, versionNumber, displayName: `${policyCode} v${versionNumber}`,
    validFrom: '2027-09-01T00:00:00.000Z', evidenceWindowDays: 14,
    minimumExpectedEvents: 1, minimumAbsenceCount: 1, minimumAbsenceRate: 1,
    severityCode: 'medium', reviewDeadlineDays: 5,
  };
}

async function createPolicy(
  policyCode: string, versionNumber: number, statusCode: 'draft' | 'approved',
): Promise<string> {
  const response = await ctx.app.inject({
    method: 'POST', url: '/api/v1/engagement/policies',
    headers: { authorization: `Bearer ${tenantAdminJwt}` },
    payload: policyPayload(policyCode, versionNumber),
  });
  expect(response.statusCode).toBe(201);
  const draftVersionId = response.json<{ policyVersionId: string }>().policyVersionId;
  return statusCode === 'approved' ? approvePolicy(ctx, draftVersionId) : draftVersionId;
}

function evaluationPayload(fixture: Fixture, policyVersionId: string) {
  return {
    policyVersionId, personId: fixture.personId, enrolmentId: fixture.enrolmentId,
    evidenceWindowFrom: '2027-10-01T00:00:00.000Z',
    evidenceWindowTo: '2027-10-10T00:00:00.000Z',
  };
}

async function createOpenAlert(code: string): Promise<{ alertId: string }> {
  const fixture = await createFixture(code);
  const eventId = await createEvent(fixture, `TT-${code}`);
  await createObservation(eventId, `OBS-${code}`);
  const policyVersionId = await createPolicy(`POLICY-${code}`, 1, 'approved');
  const response = await ctx.app.inject({
    method: 'POST', url: '/api/v1/engagement/evaluations',
    headers: { authorization: `Bearer ${engagementOfficerJwt}` },
    payload: evaluationPayload(fixture, policyVersionId),
  });
  expect(response.statusCode).toBe(201);
  return { alertId: response.json<{ alert: { alertId: string } }>().alert.alertId };
}

async function createIntervention(code: string): Promise<string> {
  const { alertId } = await createOpenAlert(code);
  const response = await ctx.app.inject({
    method: 'POST', url: `/api/v1/engagement/alerts/${alertId}/triage`,
    headers: { authorization: `Bearer ${engagementOfficerJwt}`, 'idempotency-key': `triage-${code}` },
    payload: {
      decision: 'open-intervention', assignedRoleCode: 'engagement-officer',
      dueAt: '2027-10-15T12:00:00.000Z', reasonCode: 'threshold-met',
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ interventionCaseId: string }>().interventionCaseId;
}

describe('srs.person.merged (ADR-031 item 7, BL-358)', () => {
  it('re-keys the merged person\'s records to the survivor once, recording each move', async () => {
    const merged = await createFixture('MRG01');
    const survivorPersonId = randomUUID();
    const expectedEventId = await createEvent(merged, 'TT-MRG01');
    const mergeId = randomUUID();
    const event = () => makeEnvelope(EVENT_TYPES.PERSON_MERGED,
      { mergeId, survivorPersonId, mergedPersonId: merged.personId, effectiveAt: new Date().toISOString() }, ctx.tenantId);

    await consumer.dispatch(event());

    const versions = await ctx.db.execute(sql`SELECT person_id::text, recorded_until FROM attendance.expected_engagement_event WHERE id = ${expectedEventId}::uuid`) as unknown as Array<{ person_id: string; recorded_until: Date | null }>;
    expect(versions.filter((v) => v.recorded_until === null).map((v) => v.person_id)).toEqual([survivorPersonId]);
    expect(versions.some((v) => v.person_id === merged.personId && v.recorded_until !== null)).toBe(true);
    const map = await ctx.db.execute(sql`SELECT person_id::text FROM attendance.enrolment_person_map WHERE enrolment_id = ${merged.enrolmentId}::uuid`) as unknown as Array<{ person_id: string }>;
    expect(map.map((m) => m.person_id)).toEqual([survivorPersonId]);
    const moves = await ctx.db.execute(sql`SELECT table_name, mode FROM attendance.person_merge_move WHERE merge_id = ${mergeId}::uuid ORDER BY 1`) as unknown as Array<{ table_name: string; mode: string }>;
    expect(moves).toEqual(expect.arrayContaining([
      { table_name: 'enrolment_person_map', mode: 'ledgered-move' },
      { table_name: 'expected_engagement_event', mode: 'versioned-move' },
    ]));

    // Redelivered under a new event id: the merge is not applied twice.
    await consumer.dispatch(event());
    const again = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM attendance.person_merge_move WHERE merge_id = ${mergeId}::uuid`) as unknown as Array<{ n: number }>;
    expect(again[0]!.n).toBe(moves.length);
  });
});

describe('srs.person.unmerged (ADR-031 item 10, BL-359)', () => {
  it('reverses the moves, gives the restored person reallocated enrolments\' rows, and applies once', async () => {
    const merged = await createFixture('UNM01');
    const survivor = await createFixture('UNM02');
    const mergedEvent = await createEvent(merged, 'TT-UNM01');
    const survivorEvent = await createEvent(survivor, 'TT-UNM02');
    const mergeId = randomUUID();
    await consumer.dispatch(makeEnvelope(EVENT_TYPES.PERSON_MERGED,
      { mergeId, survivorPersonId: survivor.personId, mergedPersonId: merged.personId, effectiveAt: new Date().toISOString() }, ctx.tenantId));

    const unmerge = () => makeEnvelope(EVENT_TYPES.PERSON_UNMERGED, {
      mergeId, survivorPersonId: survivor.personId, restoredPersonId: merged.personId, effectiveAt: new Date().toISOString(),
      reallocatedToRestored: { enrolment: [survivor.enrolmentId] },
    }, ctx.tenantId);
    await consumer.dispatch(unmerge());

    const ownerOf = async (id: string) => ((await ctx.db.execute(sql`SELECT person_id::text FROM attendance.expected_engagement_event WHERE id = ${id}::uuid AND recorded_until IS NULL`)) as unknown as Array<{ person_id: string }>)[0]!.person_id;
    expect(await ownerOf(mergedEvent)).toBe(merged.personId);
    // The decision gave the survivor's enrolment to the restored person, so its rows follow.
    expect(await ownerOf(survivorEvent)).toBe(merged.personId);
    const map = await ctx.db.execute(sql`SELECT person_id::text FROM attendance.enrolment_person_map WHERE enrolment_id = ${merged.enrolmentId}::uuid`) as unknown as Array<{ person_id: string }>;
    expect(map.map((m) => m.person_id)).toEqual([merged.personId]);

    const versions = async () => ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM attendance.expected_engagement_event WHERE id = ${mergedEvent}::uuid`)) as unknown as Array<{ n: number }>)[0]!.n;
    const before = await versions();
    await consumer.dispatch(unmerge());
    expect(await versions()).toBe(before);
  });
});
