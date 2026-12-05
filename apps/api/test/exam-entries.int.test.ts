import { randomUUID } from 'node:crypto';

/* eslint-disable @typescript-eslint/no-unsafe-assignment */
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

interface BoardFixture {
  personId: string;
  enrolmentId: string;
  academicPeriodId: string;
  moduleRegistrationId: string;
}

function createSpyBus(events: CapturedEvent[]): IntegrationBusPublisher {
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
      events.push({ type, classification, payload });
      return Promise.resolve();
    },
    connect: () => Promise.resolve(),
    close: () => Promise.resolve(),
  } as unknown as IntegrationBusPublisher;
}

let ctx: TestApp;
let jwt: string;
const events: CapturedEvent[] = [];

beforeAll(async () => {
  ctx = await startTestApp({ eventBus: createSpyBus(events) });
  jwt = await ctx.makeJwt();
}, 120_000);

beforeEach(() => { events.length = 0; });

afterAll(async () => {
  await ctx?.teardown();
});

describe('Exam entry and scheduling exchange', () => {
  it('requires a current data pack before generating exam entries', async () => {
    const fixture = await createBoardFixture('EE-NOPACK');
    const boardId = await createBoard(fixture.academicPeriodId);

    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/exam-boards/${boardId}/exam-entries/generate`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(res.statusCode).toBe(422);
  });

  it('generates entries from the data pack once and includes active exam adjustments', async () => {
    const fixture = await createBoardFixture('EE-GEN');
    await createAdjustment(fixture);
    const boardId = await createBoard(fixture.academicPeriodId);
    await generateDataPack(boardId);

    const first = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/exam-boards/${boardId}/exam-entries/generate`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(first.statusCode).toBe(200);
    const body = first.json<{ entryCount: number; entries: Array<{ moduleRegistrationId: string; statusCode: string; accommodations: { adjustments: unknown[] } }> }>();
    expect(body.entryCount).toBe(1);
    expect(body.entries[0]).toMatchObject({
      moduleRegistrationId: fixture.moduleRegistrationId,
      statusCode: 'pending',
    });
    expect(body.entries[0]!.accommodations.adjustments).toContainEqual(
      expect.objectContaining({ adjustmentTypeCode: 'extra-time', scopeCode: 'exam' }),
    );
    expect(events.find((e) => e.type === 'srs.governance.exam-entry-submitted')).toMatchObject({
      classification: 'standard',
    });

    const second = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/exam-boards/${boardId}/exam-entries/generate`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json<{ entryCount: number }>().entryCount).toBe(0);

    const list = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/exam-boards/${boardId}/exam-entries`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json<Array<{ moduleRegistrationId: string }>>()).toHaveLength(1);
  });

  it('receives schedule data and updates entries bitemporally', async () => {
    const fixture = await createBoardFixture('EE-SCHED');
    const boardId = await createBoard(fixture.academicPeriodId);
    await generateDataPack(boardId);
    await generateEntries(boardId);

    // getExamTimetable's guard requiring statusCode === 'scheduled' before
    // returning an entry was deliberately removed (see technical debt notes)
    // — the pending entry from generateEntries is still a 200 with null
    // candidate/date/room fields, not a 404, since it exists but isn't
    // scheduled yet.
    const noTimetable = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/exam-timetable`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(noTimetable.statusCode).toBe(200);
    expect(noTimetable.json<{ statusCode: string; candidateNumber: string | null }>())
      .toMatchObject({ statusCode: 'pending', candidateNumber: null });

    const integrationJwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    const schedule = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/exam-boards/${boardId}/exam-schedule`,
      headers: { authorization: `Bearer ${integrationJwt}` },
      payload: {
        candidates: [
          {
            moduleRegistrationId: fixture.moduleRegistrationId,
            candidateNumber: 'CAND-001',
            scheduledDate: '2028-01-12',
            room: 'HALL-A',
          },
        ],
      },
    });
    expect(schedule.statusCode).toBe(201);
    expect(schedule.json<{ updatedCount: number }>().updatedCount).toBe(1);
    expect(events.find((e) => e.type === 'srs.governance.exam-schedule-received')).toMatchObject({
      classification: 'standard',
    });

    const versions = await ctx.db.execute(sql`
      SELECT status_code, candidate_number, recorded_until
      FROM exam_entry
      WHERE tenant_id = ${ctx.tenantId}
        AND module_registration_id = ${fixture.moduleRegistrationId}
        AND exam_board_id = ${boardId}
      ORDER BY recorded_at ASC
    `) as Array<{ status_code: string; candidate_number: string | null; recorded_until: string | Date | null }>;
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({ status_code: 'pending', candidate_number: null, recorded_until: expect.anything() });
    expect(versions[1]).toMatchObject({ status_code: 'scheduled', candidate_number: 'CAND-001', recorded_until: null });

    const entry = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/exam-entry`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(entry.statusCode).toBe(200);
    expect(entry.json<{ candidateNumber: string; scheduledDate: string; roomReference: string }>())
      .toMatchObject({ candidateNumber: 'CAND-001', scheduledDate: '2028-01-12', roomReference: 'HALL-A' });
  });

  it('allows only the owning student to read the student-facing timetable', async () => {
    const fixture = await createBoardFixture('EE-OWN');
    const other = await createBoardFixture('EE-OTHER');
    const boardId = await createBoard(fixture.academicPeriodId);
    await generateDataPack(boardId);
    await generateEntries(boardId);
    const integrationJwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/exam-boards/${boardId}/exam-schedule`,
      headers: { authorization: `Bearer ${integrationJwt}` },
      payload: {
        candidates: [
          {
            moduleRegistrationId: fixture.moduleRegistrationId,
            candidateNumber: 'CAND-OWN',
            scheduledDate: '2028-01-12',
            room: 'HALL-B',
          },
        ],
      },
    });

    // Self-access checks the srsPersonId claim, not sub (sub is the Keycloak
    // UUID, only meaningful for audit logging).
    const ownerJwt = await ctx.makeJwt({ roles: ['student'], srsPersonId: fixture.personId });
    const owner = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/exam-timetable`,
      headers: { authorization: `Bearer ${ownerJwt}` },
    });
    expect(owner.statusCode).toBe(200);

    const otherJwt = await ctx.makeJwt({ roles: ['student'], srsPersonId: other.personId });
    const denied = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/module-registrations/${fixture.moduleRegistrationId}/exam-timetable`,
      headers: { authorization: `Bearer ${otherJwt}` },
    });
    expect(denied.statusCode).toBe(403);
  });

  it('does not expose exam entries across tenants', async () => {
    const fixture = await createBoardFixture('EE-TENANT');
    const boardId = await createBoard(fixture.academicPeriodId);
    await generateDataPack(boardId);
    await generateEntries(boardId);
    const secondTenantJwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });

    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/exam-boards/${boardId}/exam-entries`,
      headers: { authorization: `Bearer ${secondTenantJwt}` },
    });
    expect(res.statusCode).toBe(404);
  });
});


describe('a restricted candidate\'s exam entries (ADR-040, BL-607)', () => {
  it('are made but held out of the submission, with a DPO deadline, and go in the next submission once released', async () => {
    const dpoJwt = await ctx.makeJwt({ sub: 'exam-dpo', roles: ['dpo'] });
    const fixture = await createBoardFixture('EE-HOLD');
    const boardId = await createBoard(fixture.academicPeriodId);
    await generateDataPack(boardId);
    const restriction = (await ctx.app.inject({ method: 'POST', url: '/api/v1/rights-restrictions', headers: { authorization: `Bearer ${dpoJwt}` }, payload: { personId: fixture.personId, restrictionTypeCode: 'processing-paused' } })).json<{ restrictionId: string }>();

    const generate = () => ctx.app.inject({ method: 'POST', url: `/api/v1/exam-boards/${boardId}/exam-entries/generate`, headers: { authorization: `Bearer ${jwt}` } });
    const first = (await generate()).json<{ entryCount: number; entries: Array<{ moduleRegistrationId: string }> }>();
    expect(first.entryCount).toBe(0);
    const [line] = (await ctx.db.execute(sql`SELECT id::text, status_code FROM integration_exchange WHERE person_id = ${fixture.personId}::uuid AND exchange_type_code = 'exam-entry-person'`)) as unknown as Array<{ id: string; status_code: string }>;
    expect(line!.status_code).toBe('held');
    const [deadline] = (await ctx.db.execute(sql`SELECT status_code FROM case_deadline WHERE subject_id = ${line!.id}::uuid`)) as unknown as Array<{ status_code: string }>;
    expect(deadline!.status_code).toBe('open');

    const released = await ctx.app.inject({ method: 'POST', url: `/api/v1/rights-restrictions/${restriction.restrictionId}/releases`, headers: { authorization: `Bearer ${dpoJwt}` }, payload: { flowCode: 'F-SIS-EXAMS-01', groundCode: 'legal-claims' } });
    expect(released.statusCode).toBe(201);
    const next = (await generate()).json<{ entryCount: number; entries: Array<{ moduleRegistrationId: string }> }>();
    expect(next.entries.map((e) => e.moduleRegistrationId)).toEqual([fixture.moduleRegistrationId]);
    const [sent] = (await ctx.db.execute(sql`SELECT status_code FROM integration_exchange WHERE id = ${line!.id}::uuid`)) as unknown as Array<{ status_code: string }>;
    expect(sent!.status_code).toBe('sent');
  });
});

describe('a restricted candidate in the board pack (ADR-040 4.4, BL-615)', () => {
  it('is in the pack with no figures, held; entries are still made from their registrations', async () => {
    const dpoJwt = await ctx.makeJwt({ sub: 'pack-dpo', roles: ['dpo'] });
    const fixture = await createBoardFixture('EE-PACKHOLD');
    await createAdjustment(fixture);
    const boardId = await createBoard(fixture.academicPeriodId);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/rights-restrictions', headers: { authorization: `Bearer ${dpoJwt}` }, payload: { personId: fixture.personId, restrictionTypeCode: 'processing-paused' } })).statusCode).toBe(201);
    await generateDataPack(boardId);
    const profile = await ctx.app.inject({ method: 'GET', url: `/api/v1/exam-boards/${boardId}/candidates/${fixture.enrolmentId}`, headers: { authorization: `Bearer ${jwt}` } });
    expect(profile.statusCode, profile.body).toBe(200);
    const data = profile.json<{ profileData: Record<string, unknown> }>().profileData;
    expect(data['held']).toEqual({ reasonCode: 'processing-restricted' });
    expect(data['preBoardRecommendation']).toMatchObject({ type: 'held' });
    const regs = data['moduleRegistrations'] as Array<Record<string, unknown>>;
    expect(regs).toEqual([expect.objectContaining({ moduleRegistrationId: fixture.moduleRegistrationId, held: true })]);
    expect(regs[0]).not.toHaveProperty('moduleResult');
    expect(regs[0]).not.toHaveProperty('marks');
  });
});

async function createBoardFixture(code: string): Promise<BoardFixture> {
  const student = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/students',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { legalFirstName: code, legalFamilyName: 'Entry' },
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
    payload: { enrolmentId, moduleOfferingId, registrationDate: '2027-10-01' },
  });
  expect(registration.statusCode).toBe(201);
  const moduleRegistrationId = registration.json<{ moduleRegistrationId: string }>().moduleRegistrationId;

  return { personId, enrolmentId, academicPeriodId, moduleRegistrationId };
}

async function createBoard(academicPeriodId: string): Promise<string> {
  const board = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/exam-boards',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      boardTypeCode: 'module',
      academicYear: '2027-28',
      academicPeriodId,
      meetingDate: '2028-02-10',
    },
  });
  expect(board.statusCode).toBe(201);
  return board.json<{ examBoardId: string }>().examBoardId;
}

async function createAdjustment(fixture: BoardFixture): Promise<void> {
  const adjustment = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/students/${fixture.personId}/adjustments`,
    headers: { authorization: `Bearer ${await wellbeingServiceJwt(ctx)}` },
    payload: { sourceCaseId: randomUUID(), 
      enrolmentId: fixture.enrolmentId,
      adjustmentTypeCode: 'extra-time',
      scopeCode: 'exam',
      validFrom: '2027-09-01T00:00:00.000Z',
    },
  });
  expect(adjustment.statusCode).toBe(201);
}

async function generateDataPack(boardId: string): Promise<void> {
  const pack = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/exam-boards/${boardId}/data-pack`,
    headers: { authorization: `Bearer ${jwt}` },
  });
  expect(pack.statusCode).toBe(201);
}

async function generateEntries(boardId: string): Promise<void> {
  const entries = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/exam-boards/${boardId}/exam-entries/generate`,
    headers: { authorization: `Bearer ${jwt}` },
  });
  expect(entries.statusCode).toBe(200);
}
