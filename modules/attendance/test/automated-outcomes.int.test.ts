/**
 * ADR-040 4 (BL-625): the attendance module's one automated outcome, the
 * at-risk engagement outcome a matched policy records in core (site
 * engagement.at-risk), checked against this module's projection of the
 * person's restrictions (ADR-040 1.6).
 *
 * - No restriction: the alert is raised and at-risk recorded at once.
 * - no-automated-decision: the alert is raised, at-risk is not recorded;
 *   opening an intervention is the person deciding it, and records it.
 * - processing-paused: the evaluation (a rule run) is held, 409
 *   calculation-held; released for rules:engagement it runs.
 */
import { randomUUID } from 'node:crypto';

import type { DomainEventEnvelope, PrivacyRestrictionChangedV1Payload } from '@revelation-srs/domain';
import { EVENT_TYPES } from '@revelation-srs/domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AttendanceEventConsumer } from '../src/consumers/consumer.js';
import type { SrsEngagementOutcomeClient, SubmitEngagementOutcomeInput } from '../src/srs/srs-engagement-outcome-client.js';
import type { ValueSetClient } from '../src/srs/srs-value-set-client.js';

import { approvePolicy } from './helpers/policy.js';
import { startTestApp, type TestAttendanceApp } from './helpers/test-db.js';

class AcceptingValueSets implements ValueSetClient {
  // eslint-disable-next-line @typescript-eslint/require-await
  async validateFieldValue(): Promise<boolean | null> { return true; }
}

const submitted: SubmitEngagementOutcomeInput[] = [];
const outcomeClient: SrsEngagementOutcomeClient = {
  submitOutcome: (input) => { submitted.push(input); return Promise.resolve({ engagementOutcomeId: randomUUID() }); },
};

let ctx: TestAttendanceApp;
let consumer: AttendanceEventConsumer;
let officerJwt: string;
let registryJwt: string;
let tutorJwt: string;
let adminJwt: string;

beforeAll(async () => {
  ctx = await startTestApp({ srsOutcomeClient: outcomeClient, valueSetClient: new AcceptingValueSets() });
  consumer = new AttendanceEventConsumer('nats://unused', ctx.db, ctx.app.log);
  officerJwt = ctx.makeJwt({ roles: ['engagement-officer'] });
  registryJwt = ctx.makeJwt({ roles: ['registry-administrator'] });
  tutorJwt = ctx.makeJwt({ roles: ['module-tutor'] });
  adminJwt = ctx.makeJwt({ roles: ['tenant-administrator'] });
}, 120_000);
beforeEach(() => { submitted.length = 0; });
afterAll(async () => { await ctx?.teardown(); });

function envelope<T>(type: string, payload: T, sequence?: number): DomainEventEnvelope<T> {
  const now = new Date().toISOString();
  return {
    id: randomUUID(), type, version: '1.0.0', schemaRef: `https://schemas.srs.ac.uk/events/${type}/v1.0.0`, tenantId: ctx.tenantId,
    occurredAt: now, publishedAt: now, validAt: now, correlationId: randomUUID(), causationId: randomUUID(),
    source: 'srs-core', dataClassification: 'personal', payload, ...(sequence === undefined ? {} : { sequence }),
  };
}

let sequence = 0;
const restriction = (payload: PrivacyRestrictionChangedV1Payload) =>
  consumer.dispatch(envelope(EVENT_TYPES.PRIVACY_RESTRICTION_CHANGED, payload, ++sequence));

let policyNumber = 0;
/** A student absent from one expected event, and an approved policy that one absence matches. */
async function absentStudent(): Promise<{ personId: string; enrolmentId: string; policyVersionId: string }> {
  const personId = randomUUID();
  const enrolmentId = randomUUID();
  await consumer.dispatch(envelope(EVENT_TYPES.STUDENT_ENROLLED, { personId, enrolmentId, academicYear: '2027/28', modeOfStudy: 'full-time' }));
  const event = await ctx.app.inject({
    method: 'POST', url: '/api/v1/engagement/events', headers: { authorization: `Bearer ${registryJwt}` },
    payload: {
      personId, enrolmentId, activityTypeCode: 'lecture', activityReference: 'MOD-AO-101', eventModeCode: 'in-person',
      scheduledFrom: '2027-10-04T09:00:00.000Z', scheduledTo: '2027-10-04T10:00:00.000Z', locationReference: 'ROOM-A1',
      sourceSystemCode: 'timetable', sourceEventId: `ao-${enrolmentId}`, sourceVersion: '1',
    },
  });
  expect(event.statusCode, event.body).toBe(201);
  const observation = await ctx.app.inject({
    method: 'POST', url: `/api/v1/engagement/events/${event.json<{ expectedEventId: string }>().expectedEventId}/observations`,
    headers: { authorization: `Bearer ${tutorJwt}`, 'idempotency-key': `ao-obs-${enrolmentId}` },
    payload: {
      sourceSystemCode: 'manual-register', sourceEventId: `ao-obs-${enrolmentId}`, sourceVersion: '1', captureMethodCode: 'staff-entry',
      outcomeCode: 'absent', dataQualityCode: 'valid', eventTime: '2027-10-04T09:00:00.000Z',
    },
  });
  expect(observation.statusCode, observation.body).toBe(201);
  const policy = await ctx.app.inject({
    method: 'POST', url: '/api/v1/engagement/policies', headers: { authorization: `Bearer ${adminJwt}` },
    payload: {
      policyCode: `AO-POLICY-${++policyNumber}`, versionNumber: 1, displayName: 'AO', validFrom: '2027-09-01T00:00:00.000Z',
      evidenceWindowDays: 14, minimumExpectedEvents: 1, minimumAbsenceCount: 1, minimumAbsenceRate: 1, severityCode: 'medium', reviewDeadlineDays: 5,
    },
  });
  expect(policy.statusCode, policy.body).toBe(201);
  return { personId, enrolmentId, policyVersionId: await approvePolicy(ctx, policy.json<{ policyVersionId: string }>().policyVersionId) };
}

const evaluate = (s: { personId: string; enrolmentId: string; policyVersionId: string }) => ctx.app.inject({
  method: 'POST', url: '/api/v1/engagement/evaluations', headers: { authorization: `Bearer ${officerJwt}` },
  payload: { ...s, evidenceWindowFrom: '2027-10-01T00:00:00.000Z', evidenceWindowTo: '2027-10-10T00:00:00.000Z' },
});
const triage = (alertId: string, decision: 'open-intervention' | 'no-action') => ctx.app.inject({
  method: 'POST', url: `/api/v1/engagement/alerts/${alertId}/triage`,
  headers: { authorization: `Bearer ${officerJwt}`, 'idempotency-key': `ao-triage-${alertId}` },
  payload: { decision, assignedRoleCode: 'engagement-officer', dueAt: '2027-10-15T12:00:00.000Z', reasonCode: 'threshold-met' },
});

describe('the at-risk engagement outcome (site engagement.at-risk, BL-625)', () => {
  it('with no restriction, a matched policy records at-risk in core at once', async () => {
    const s = await absentStudent();
    expect((await evaluate(s)).statusCode).toBe(201);
    expect(submitted).toEqual([expect.objectContaining({ personId: s.personId, outcomeCode: 'at-risk' })]);
  });

  it('no-automated-decision raises the alert but leaves at-risk to the person who opens an intervention', async () => {
    const s = await absentStudent();
    await restriction({ personId: s.personId, restrictionId: randomUUID(), restrictionTypeCode: 'no-automated-decision', state: 'applied', releasedFlowCodes: [] });
    const evaluated = await evaluate(s);
    expect(evaluated.statusCode, evaluated.body).toBe(201);
    const alert = evaluated.json<{ alert: { alertId: string; explanation: Record<string, unknown> } }>().alert;
    expect(alert.explanation).toMatchObject({ atRiskOutcome: 'referred-to-triage' });
    expect(submitted).toEqual([]);

    expect((await triage(alert.alertId, 'open-intervention')).statusCode).toBe(201);
    expect(submitted).toEqual([expect.objectContaining({ personId: s.personId, outcomeCode: 'at-risk', sourceAlertId: alert.alertId, idempotencyKey: alert.alertId })]);
  });

  it('no-automated-decision: a triage of no action records nothing', async () => {
    const s = await absentStudent();
    await restriction({ personId: s.personId, restrictionId: randomUUID(), restrictionTypeCode: 'no-automated-decision', state: 'applied', releasedFlowCodes: [] });
    const alertId = (await evaluate(s)).json<{ alert: { alertId: string } }>().alert.alertId;
    expect((await triage(alertId, 'no-action')).statusCode).toBe(200);
    expect(submitted).toEqual([]);
  });

  it('processing-paused holds the evaluation; released for rules:engagement it runs', async () => {
    const s = await absentStudent();
    const restrictionId = randomUUID();
    await restriction({ personId: s.personId, restrictionId, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: [] });
    const held = await evaluate(s);
    expect(held.statusCode).toBe(409);
    expect(held.json<{ type: string; detail: string }>()).toMatchObject({ type: 'https://srs.example.com/errors/calculation-held', detail: expect.stringMatching(/engagement evaluation is held/) as unknown });
    expect(submitted).toEqual([]);

    await restriction({ personId: s.personId, restrictionId, restrictionTypeCode: 'processing-paused', state: 'applied', releasedFlowCodes: ['rules:engagement'] });
    expect((await evaluate(s)).statusCode).toBe(201);
    expect(submitted).toEqual([expect.objectContaining({ outcomeCode: 'at-risk' })]);
  });
});
