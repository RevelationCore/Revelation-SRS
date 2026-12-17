import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';

import { wellbeingServiceJwt } from './helpers/adjustments.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

interface CapturedEvent {
  type: string;
  classification: string;
  payload: unknown;
}

function createSpyBus(capture: CapturedEvent[]): IntegrationBusPublisher {
  return {
    isConnected: () => true,
    publish: (
      type: string,
      _version: string,
      _tenantId: string,
      _correlationId: string,
      classification: string,
      payload: unknown,
    ): Promise<void> => {
      capture.push({ type, classification, payload });
      return Promise.resolve();
    },
    connect: () => Promise.resolve(),
    close: () => Promise.resolve(),
  } as unknown as IntegrationBusPublisher;
}

let ctx: TestApp;
let jwt: string;
const capturedEvents: CapturedEvent[] = [];

beforeAll(async () => {
  ctx = await startTestApp({ eventBus: createSpyBus(capturedEvents) });
  jwt = await ctx.makeJwt();
}, 120_000);

beforeEach(() => {
  capturedEvents.length = 0;
});

afterAll(async () => {
  await ctx?.teardown();
});

describe('Marks', () => {
  it('ingests a mark, applies late penalty, stores source submission, and publishes event', async () => {
    const fixture = await createAssessmentFixture('MRK101');
    await createLatePenaltyRule(5);

    const ingest = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        assessmentComponentId: fixture.assessmentComponentId,
        rawMark: 70,
        attemptNumber: 1,
        sourceSystem: 'vle',
        sourceReference: 'VLE-MRK-001',
        submittedAt: '2027-10-03T09:00:00.000Z',
        dueAt: '2027-10-01T09:00:00.000Z',
        rawPayload: { source: 'unit-test' },
      },
    });
    expect(ingest.statusCode).toBe(201);
    const markId = ingest.json<{ markId: string }>().markId;

    const list = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<Array<{
      markId: string;
      rawMark: number;
      adjustedMark: number;
      penaltyApplied: boolean;
      penaltyPercent: number;
      assessmentSubmissionId: string | null;
    }>>()).toContainEqual(expect.objectContaining({
      markId,
      rawMark: 70,
      adjustedMark: 60,
      penaltyApplied: true,
      penaltyPercent: 10,
      assessmentSubmissionId: expect.any(String) as string,
    }));

    const evt = capturedEvents.find((event) => event.type === 'srs.assessment.mark-received');
    expect(evt).toBeDefined();
    expect(evt?.classification).toBe('personal');
    expect(evt?.payload).toMatchObject({
      markId,
      moduleRegistrationId: fixture.moduleRegistrationId,
      assessmentComponentId: fixture.assessmentComponentId,
      rawMark: 70,
      adjustedMark: 60,
      penaltyApplied: true,
      sourceSystem: 'vle',
    });
  });

  it('suppresses late penalty when an active deadline-extension adjustment exists', async () => {
    const fixture = await createAssessmentFixture('MRK102');
    await createLatePenaltyRule(5);
    await insertDeadlineExtension(fixture.enrolmentId, fixture.personId);

    const ingest = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        assessmentComponentId: fixture.assessmentComponentId,
        rawMark: 70,
        submittedAt: '2027-10-03T09:00:00.000Z',
        dueAt: '2027-10-01T09:00:00.000Z',
      },
    });
    expect(ingest.statusCode).toBe(201);

    const marks = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(marks.json<Array<{ adjustedMark: number; penaltyApplied: boolean }>>())
      .toContainEqual(expect.objectContaining({ adjustedMark: 70, penaltyApplied: false }));
  });

  it('updates a mark bitemporally and exposes history', async () => {
    const fixture = await createAssessmentFixture('MRK103');
    const markId = await ingestMark(fixture, 52);

    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/marks/${markId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { rawMark: 62, reasonCode: 'moderation', note: 'Second marker agreed 62' },
    });
    expect(patch.statusCode).toBe(204);

    const history = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/marks/${markId}/history`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(history.statusCode).toBe(200);
    // The reason is a code, and the note is kept on the version the correction made (BL-489).
    expect(history.json<Array<{ rawMark: number; recordedUntil: string | null }>>())
      .toMatchObject([
        { rawMark: 52, changeReasonCode: null, changeNote: null },
        { rawMark: 62, recordedUntil: null, changeReasonCode: 'moderation', changeNote: 'Second marker agreed 62' },
      ]);

    const evt = capturedEvents.find((event) => event.type === 'srs.assessment.mark-updated');
    expect(evt).toBeDefined();
    expect(evt?.classification).toBe('personal');
    expect(evt?.payload).toMatchObject({ markId, previousMark: 52, newMark: 62, reasonCode: 'moderation' });
    expect(JSON.stringify(evt?.payload)).not.toContain('Second marker');

    // The audit row carries the code, never the note.
    const audit = await ctx.db.execute(sql`
      SELECT reason_code, reason_text, after_value FROM audit_record
      WHERE entity_type = 'mark' AND entity_id = ${markId}::uuid AND action_type = 'update'
    `) as unknown as Array<{ reason_code: string | null; reason_text: string | null; after_value: unknown }>;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ reason_code: 'moderation', after_value: { rawMark: 62, reasonCode: 'moderation' } });
    expect(JSON.stringify(audit[0])).not.toContain('Second marker');
  });

  it('refuses a correction without a known reason code, or the old free-text reason (BL-489)', async () => {
    const fixture = await createAssessmentFixture('MRK107');
    const markId = await ingestMark(fixture, 52);
    const patch = (payload: Record<string, unknown>) => ctx.app.inject({
      method: 'PATCH', url: `/api/v1/marks/${markId}`, headers: { authorization: `Bearer ${jwt}` }, payload,
    });

    expect((await patch({ rawMark: 60 })).statusCode).toBe(400);
    expect((await patch({ rawMark: 60, reason: 'typed reason' })).statusCode).toBe(400);
    expect((await patch({ rawMark: 60, reasonCode: 'not-a-reason' })).statusCode).toBe(422);
    expect((await patch({ rawMark: 60, reasonCode: 'other' })).statusCode).toBe(422);
    expect((await patch({ rawMark: 60, reasonCode: 'other', note: 'Recount at the student\'s request' })).statusCode).toBe(204);
  });

  it('preserves an existing late penalty when correcting only the raw mark', async () => {
    const fixture = await createAssessmentFixture('MRK106');
    await createLatePenaltyRule(5);

    const ingest = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        assessmentComponentId: fixture.assessmentComponentId,
        rawMark: 70,
        submittedAt: '2027-10-03T09:00:00.000Z',
        dueAt: '2027-10-01T09:00:00.000Z',
      },
    });
    expect(ingest.statusCode).toBe(201);
    const markId = ingest.json<{ markId: string }>().markId;

    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/marks/${markId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { rawMark: 80, reasonCode: 'entry-error' },
    });
    expect(patch.statusCode).toBe(204);

    const list = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(list.json<Array<{ markId: string; rawMark: number; adjustedMark: number; penaltyPercent: number }>>())
      .toContainEqual(expect.objectContaining({
        markId,
        rawMark: 80,
        adjustedMark: 70,
        penaltyPercent: 10,
      }));
  });

  it('rejects updates to locked marks', async () => {
    const fixture = await createAssessmentFixture('MRK104');
    const markId = await ingestMark(fixture, 50);
    await ctx.db.execute(sql`
      UPDATE mark
      SET locked = true
      WHERE id = ${markId}
        AND tenant_id = ${ctx.tenantId}
        AND recorded_until IS NULL
    `);

    const patch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/marks/${markId}`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { rawMark: 55, reasonCode: 'entry-error' },
    });
    expect(patch.statusCode).toBe(403);
  });

  it('refuses a new mark on a ratified registration and stores nothing (BL-269)', async () => {
    const fixture = await createAssessmentFixture('MRKLOCK');
    await ingestMark(fixture, 50);
    // Ratification locks the result and the marks.
    await ctx.db.execute(sql`UPDATE module_result SET locked = true WHERE module_registration_id = ${fixture.moduleRegistrationId} AND recorded_until IS NULL`);
    await ctx.db.execute(sql`UPDATE mark SET locked = true WHERE module_registration_id = ${fixture.moduleRegistrationId} AND recorded_until IS NULL`);
    const count = async () => ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM mark WHERE module_registration_id = ${fixture.moduleRegistrationId}`)) as unknown as Array<{ n: number }>)[0]!.n;
    const before = await count();

    const late = await ctx.app.inject({
      method: 'POST', url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`, headers: { authorization: `Bearer ${jwt}` },
      payload: { assessmentComponentId: fixture.assessmentComponentId, rawMark: 70, attemptNumber: 2 },
    });
    expect(late.statusCode).toBe(409);
    expect(late.json<{ type: string }>().type).toMatch(/record-locked$/);
    expect(await count()).toBe(before);
  });

  it('stores a mark and its recalculated result together, or neither (BL-386)', async () => {
    const fixture = await createAssessmentFixture('MRKATOM');
    const markId = await ingestMark(fixture, 55);
    const reg = fixture.moduleRegistrationId;
    const marksNow = async () => ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM mark WHERE module_registration_id = ${reg}`)) as unknown as Array<{ n: number }>)[0]!.n;
    const resultsNow = async () => ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM module_result WHERE module_registration_id = ${reg}`)) as unknown as Array<{ n: number }>)[0]!.n;
    const outboxNow = async () => ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM event_outbox WHERE payload->>'moduleRegistrationId' = ${reg}`)) as unknown as Array<{ n: number }>)[0]!.n;
    const before = { marks: await marksNow(), results: await resultsNow(), outbox: await outboxNow() };

    // Make the result write fail for this registration only.
    await ctx.db.execute(sql.raw(`
      CREATE OR REPLACE FUNCTION bl386_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.module_registration_id = '${reg}'::uuid THEN RAISE EXCEPTION 'bl386 forced failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER bl386_fail BEFORE INSERT ON module_result FOR EACH ROW EXECUTE FUNCTION bl386_fail();`));
    try {
      const added = await ctx.app.inject({
        method: 'POST', url: `/api/v1/module-registrations/${reg}/marks`, headers: { authorization: `Bearer ${jwt}` },
        payload: { assessmentComponentId: fixture.assessmentComponentId, rawMark: 70, attemptNumber: 2 },
      });
      expect(added.statusCode).toBe(500);
      const corrected = await ctx.app.inject({
        method: 'PATCH', url: `/api/v1/marks/${markId}`, headers: { authorization: `Bearer ${jwt}` },
        payload: { rawMark: 65, reasonCode: 'moderation', note: 'Second marker' },
      });
      expect(corrected.statusCode).toBe(500);
    } finally {
      await ctx.db.execute(sql.raw('DROP TRIGGER bl386_fail ON module_result; DROP FUNCTION bl386_fail();'));
    }
    // Neither the new mark, nor the correction's new version, nor their events stand.
    expect({ marks: await marksNow(), results: await resultsNow(), outbox: await outboxNow() }).toEqual(before);
    const [current] = await ctx.db.execute(sql`SELECT raw_mark FROM mark WHERE id = ${markId}::uuid AND recorded_until IS NULL`) as unknown as Array<{ raw_mark: string }>;
    expect(Number(current!.raw_mark)).toBe(55);
  });

  it('does not expose marks through another tenant', async () => {
    const fixture = await createAssessmentFixture('MRK105');
    await ingestMark(fixture, 64);
    const otherTenantJwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });

    const list = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
      headers: { authorization: `Bearer ${otherTenantJwt}` },
    });
    expect(list.statusCode).toBe(404);
  });
});

interface AssessmentFixture {
  personId: string;
  enrolmentId: string;
  moduleRegistrationId: string;
  assessmentComponentId: string;
}

describe('a late penalty for a restricted student (ADR-040 4, BL-603)', () => {
  it('stands without the penalty until a module tutor approves it; approval applies it as a penalty review', async () => {
    const fixture = await createAssessmentFixture('MRK-GATE');
    await createLatePenaltyRule(5);
    const dpoJwt = await ctx.makeJwt({ sub: 'mark-dpo', roles: ['dpo'] });
    const tutorJwt = await ctx.makeJwt({ sub: 'mark-tutor', roles: ['module-tutor'] });
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/rights-restrictions', headers: { authorization: `Bearer ${dpoJwt}` }, payload: { personId: fixture.personId, restrictionTypeCode: 'no-automated-decision' } })).statusCode).toBe(201);

    const ingest = await ctx.app.inject({
      method: 'POST', url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`, headers: { authorization: `Bearer ${jwt}` },
      payload: { assessmentComponentId: fixture.assessmentComponentId, rawMark: 70, attemptNumber: 1, submittedAt: '2027-10-03T09:00:00.000Z', dueAt: '2027-10-01T09:00:00.000Z' },
    });
    expect(ingest.statusCode).toBe(201);
    const markId = ingest.json<{ markId: string }>().markId;
    const mark = async () => (await ctx.app.inject({ method: 'GET', url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`, headers: { authorization: `Bearer ${jwt}` } }))
      .json<Array<{ markId: string; adjustedMark: number; penaltyApplied: boolean }>>().find((m) => m.markId === markId);
    expect(await mark()).toMatchObject({ adjustedMark: 70, penaltyApplied: false });

    const [outcome] = (await ctx.app.inject({ method: 'GET', url: `/api/v1/automated-outcomes?personId=${fixture.personId}`, headers: { authorization: `Bearer ${tutorJwt}` } }))
      .json<Array<{ outcomeId: string; siteCode: string; statusCode: string; proposed: { penaltyPercent: number } }>>();
    expect(outcome).toMatchObject({ siteCode: 'assessment.late-penalty', statusCode: 'in-review', proposed: { penaltyPercent: 10 } });
    const decided = await ctx.app.inject({ method: 'POST', url: `/api/v1/automated-outcomes/${outcome!.outcomeId}/decision`, headers: { authorization: `Bearer ${tutorJwt}` }, payload: { decisionCode: 'approved' } });
    expect(decided.statusCode, decided.body).toBe(200);
    expect(await mark()).toMatchObject({ adjustedMark: 60, penaltyApplied: true });
  });
});

async function createAssessmentFixture(code: string): Promise<AssessmentFixture> {
  const student = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/students',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { legalFirstName: code, legalFamilyName: 'Marker' },
  });
  expect(student.statusCode).toBe(201);
  const personId = student.json<{ personId: string }>().personId;

  const enrolment = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/enrolments',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      personId,
      modeOfStudyCode: 'full-time',
      academicYearOfEntry: '2027-28',
      startDate: '2027-09-20',
    },
  });
  expect(enrolment.statusCode).toBe(201);
  const enrolmentId = enrolment.json<{ enrolmentId: string }>().enrolmentId;

  const module = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/modules',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { code, title: `${code} Module`, creditValue: 20 },
  });
  expect(module.statusCode).toBe(201);
  const moduleId = module.json<{ moduleId: string }>().moduleId;

  const period = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/academic-periods',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      academicYear: '2027-28',
      periodCode: `${code}-SEM1`,
      periodTypeCode: 'semester',
      startDate: '2027-09-20',
      endDate: '2028-01-14',
    },
  });
  expect(period.statusCode).toBe(201);
  const academicPeriodId = period.json<{ academicPeriodId: string }>().academicPeriodId;

  const offering = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/module-offerings',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 },
  });
  expect(offering.statusCode).toBe(201);
  const moduleOfferingId = offering.json<{ moduleOfferingId: string }>().moduleOfferingId;

  const registration = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/module-registrations',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      enrolmentId,
      moduleOfferingId,
      registrationDate: '2027-10-01',
    },
  });
  expect(registration.statusCode).toBe(201);
  const moduleRegistrationId = registration.json<{ moduleRegistrationId: string }>().moduleRegistrationId;

  const component = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/module-offerings/${moduleOfferingId}/components`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      assessmentComponentId: randomUUID(),
      componentTypeCode: 'coursework',
      title: 'Coursework',
      weighting: 100,
    },
  });
  expect(component.statusCode).toBe(201);
  const assessmentComponentId = component.json<{ assessmentComponentId: string }>().assessmentComponentId;

  return { personId, enrolmentId, moduleRegistrationId, assessmentComponentId };
}

async function ingestMark(fixture: AssessmentFixture, rawMark: number): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/marks`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      assessmentComponentId: fixture.assessmentComponentId,
      rawMark,
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ markId: string }>().markId;
}

async function createLatePenaltyRule(percentPerDay: number): Promise<void> {
  const adminJwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/academic-rules',
    headers: { authorization: `Bearer ${adminJwt}` },
    payload: {
      ruleTypeCode: 'late-penalty-rate',
      ruleKey: 'default',
      ruleValue: { percentPerDay },
      description: 'Late penalty for mark ingestion tests',
    },
  });
  expect(res.statusCode).toBe(201);
}

async function insertDeadlineExtension(enrolmentId: string, personId: string): Promise<void> {
  const adjustment = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/students/${personId}/adjustments`,
    headers: { authorization: `Bearer ${await wellbeingServiceJwt(ctx)}` },
    payload: { sourceCaseId: randomUUID(), 
      enrolmentId,
      adjustmentTypeCode: 'deadline-extension',
      scopeCode: 'coursework',
      validFrom: '2027-09-01T00:00:00.000Z',
      validTo: '2027-12-31T00:00:00.000Z',
    },
  });
  expect(adjustment.statusCode).toBe(201);
}
