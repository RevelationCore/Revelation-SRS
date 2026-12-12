/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

interface CapturedEvent {
  type: string;
  classification: string;
  payload: unknown;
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

describe('HESA student returns', () => {
  it('generates, validates, creates a submission file, and marks submitted', async () => {
    await createHesaStudent('Hesa', 'Ready', '2000-01-01');

    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/regulatory/hesa/returns',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { academicYear: '2027-28' },
    });
    expect(created.statusCode).toBe(201);
    const returnId = created.json<{ returnId: string }>().returnId;

    expect(events.find((e) => e.type === 'srs.regulatory.hesa-return-generated')).toMatchObject({
      classification: 'regulatory',
    });

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/regulatory/hesa/returns/${returnId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<{ recordCount: number; statusCode: string }>())
      .toMatchObject({ recordCount: 1, statusCode: 'draft' });

    const draftFile = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/regulatory/hesa/returns/${returnId}/file`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(draftFile.statusCode).toBe(422);

    const validation = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/hesa/returns/${returnId}/validate`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(validation.statusCode).toBe(200);
    expect(validation.json<{ isValid: boolean; warnings: unknown[] }>()).toMatchObject({
      isValid: true,
      warnings: expect.any(Array),
    });

    const file = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/regulatory/hesa/returns/${returnId}/file`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(file.statusCode).toBe(200);
    expect(file.body).toContain('<StudentReturn academicYear="2027-28">');
    expect(file.body).toContain('<SURNAME>Ready</SURNAME>');

    const submissions = await ctx.db.execute(sql`
      SELECT submitted_at
      FROM hesa_submission
      WHERE hesa_student_return_id = ${returnId}
    `) as Array<{ submitted_at: Date | null }>;
    expect(submissions).toHaveLength(1);
    expect(submissions[0]!.submitted_at).toBeNull();

    const submit = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/hesa/returns/${returnId}/submit`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { submissionReference: 'HESA-SUB-001' },
    });
    expect(submit.statusCode).toBe(204);
    expect(events.find((e) => e.type === 'srs.regulatory.hesa-return-submitted')).toMatchObject({
      classification: 'regulatory',
    });
  });

  it('stores inbound validation reports, assigns HESA IDs, and creates amendments', async () => {
    const fixture = await createHesaStudent('Hesa', 'Assign', '1999-02-03');
    const returnId = await createReturn('2027-28');

    const report = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/hesa/returns/${returnId}/validation-reports`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {
        reportPayload: {
          issues: [
            {
              enrolmentId: fixture.enrolmentId,
              fieldCode: 'MODE',
              severityCode: 'error',
              message: 'Mode must be corrected before acceptance',
            },
          ],
          identifierAssignments: [
            {
              enrolmentId: fixture.enrolmentId,
              hesaId: 'HESA000001',
            },
          ],
        },
      },
    });
    expect(report.statusCode).toBe(201);
    expect(report.json<{ assignmentsProcessed: number; blockingErrorCount: number }>())
      .toMatchObject({ assignmentsProcessed: 1, blockingErrorCount: 1 });

    const person = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/students/${fixture.personId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(person.statusCode).toBe(200);
    expect(person.json<{ hesaId: string | null }>().hesaId).toBe('HESA000001');
    expect(events.find((e) => e.type === 'srs.regulatory.hesa-id-assigned')).toMatchObject({
      classification: 'regulatory',
    });

    const amendment = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/hesa/returns/${returnId}/amendments`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(amendment.statusCode).toBe(201);
    const amendmentId = amendment.json<{ returnId: string }>().returnId;

    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/regulatory/hesa/returns/${amendmentId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(detail.json<{ amendmentOfId: string | null }>().amendmentOfId).toBe(returnId);
  });

  it('returns validation errors for missing birth dates', async () => {
    await createHesaStudent('Hesa', 'Invalid');
    const returnId = await createReturn('2027-28');

    const validation = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/regulatory/hesa/returns/${returnId}/validate`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(validation.statusCode).toBe(200);
    expect(validation.json<{ isValid: boolean; errors: Array<{ field: string }> }>()).toMatchObject({
      isValid: false,
      errors: expect.arrayContaining([expect.objectContaining({ field: 'BIRTHDTE' })]),
    });
  });

  it('does not expose returns across tenants', async () => {
    await createHesaStudent('Tenant', 'Scoped', '2001-01-01');
    await createReturn('2027-28');
    const secondTenantJwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/regulatory/hesa/returns',
      headers: { authorization: `Bearer ${secondTenantJwt}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<unknown[]>()).toEqual([]);
  });
});

describe('HESA mode crosswalk (four-nation pre-review F-05, BL-307)', () => {
  it('every emitted MODE is a member of the hesa-mode-of-study value set, from the crosswalk', async () => {
    const year = '2029-30';
    const expected: Record<string, string> = { 'full-time': '01', 'part-time': '31', sandwich: '02', distance: '63' };
    const people: Record<string, string> = {};
    for (const mode of Object.keys(expected)) {
      const s = await createHesaStudent('Mode', mode, '1999-05-06');
      await ctx.fixture(sql`UPDATE enrolment SET mode_of_study_code = ${mode}, academic_year_of_entry = ${year} WHERE id = ${s.enrolmentId}::uuid`);
      people[s.personId] = mode;
    }
    const returnId = await createReturn(year);
    const records = await ctx.db.execute(sql`SELECT r.record_payload->>'MODE' AS mode, e.person_id::text AS person_id
      FROM hesa_student_return_record r JOIN enrolment e ON e.id = r.enrolment_id AND e.recorded_until IS NULL
      WHERE r.hesa_student_return_id = ${returnId}::uuid`) as unknown as Array<{ mode: string; person_id: string }>;
    const hesaCodes = (await ctx.db.execute(sql`SELECT m.code FROM value_set_member m JOIN value_set vs ON vs.id = m.value_set_id
      WHERE vs.set_code = 'hesa-mode-of-study'`) as unknown as Array<{ code: string }>).map((c) => c.code);
    expect(records).toHaveLength(4);
    for (const r of records) {
      expect(hesaCodes, `MODE ${r.mode}`).toContain(r.mode);
      expect(r.mode).toBe(expected[people[r.person_id]!]);
    }
  });

  it('a mode with no HESA crosswalk entry is a validation error, not a guessed code', async () => {
    const year = '2030-31';
    const s = await createHesaStudent('Mode', 'Unmapped', '1999-05-06');
    await ctx.db.execute(sql`UPDATE value_set_member SET source_metadata = source_metadata - 'hesaModeOfStudy'
      WHERE code = 'sandwich' AND value_set_id = (SELECT id FROM value_set WHERE set_code = 'mode-of-study-code')`);
    try {
      await ctx.fixture(sql`UPDATE enrolment SET mode_of_study_code = 'sandwich', academic_year_of_entry = ${year} WHERE id = ${s.enrolmentId}::uuid`);
      const returnId = await createReturn(year);
      const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/validate`, headers: { authorization: `Bearer ${jwt}` } });
      expect(res.statusCode).toBe(200);
      expect(res.json<{ errors: Array<{ field: string }> }>().errors.map((e) => e.field)).toContain('MODE');
    } finally {
      await ctx.db.execute(sql`UPDATE value_set_member SET source_metadata = COALESCE(source_metadata, '{}'::jsonb) || '{"hesaModeOfStudy": "02"}'::jsonb
        WHERE code = 'sandwich' AND value_set_id = (SELECT id FROM value_set WHERE set_code = 'mode-of-study-code')`);
    }
  });
});

describe('HESA return submission approval workflow', () => {
  async function createValidatedReturnWithFile(academicYear: string): Promise<string> {
    await createHesaStudent('Hesa', 'Workflow', '2000-05-05');
    const returnId = await createReturn(academicYear);
    await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/validate`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    // Generates and persists the submission file as a side effect.
    await ctx.app.inject({
      method: 'GET', url: `/api/v1/regulatory/hesa/returns/${returnId}/file`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    return returnId;
  }

  it('rejects a submission request when no submission file has been generated yet', async () => {
    await createHesaStudent('Hesa', 'NoFile', '2000-01-01');
    const returnId = await createReturn('2028-29');
    const request = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/submission-requests`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {},
    });
    expect(request.statusCode).toBe(422);
  });

  it('approving a submission request marks the return submitted', async () => {
    const returnId = await createValidatedReturnWithFile('2028-30');

    const request = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/submission-requests`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { submissionReference: 'HESA-WF-001' },
    });
    expect(request.statusCode).toBe(202);
    const { workflowInstanceId } = request.json<{ workflowInstanceId: string }>();

    const pending = await ctx.app.inject({
      method: 'GET', url: '/api/v1/regulatory/hesa/returns/submission-requests',
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(pending.statusCode).toBe(200);
    expect(pending.json<Array<{ workflowInstanceId: string }>>().some(r => r.workflowInstanceId === workflowInstanceId)).toBe(true);

    const decide = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/submission-requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(jwt)}` },
      payload: { decisionCode: 'approved' },
    });
    expect(decide.statusCode).toBe(204);

    const detail = await ctx.app.inject({
      method: 'GET', url: `/api/v1/regulatory/hesa/returns/${returnId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(detail.json<{ statusCode: string; submissionReference: string | null }>())
      .toMatchObject({ statusCode: 'submitted', submissionReference: 'HESA-WF-001' });
  });

  it('a rejected request leaves the return unsubmitted, and cannot be decided twice', async () => {
    const returnId = await createValidatedReturnWithFile('2028-31');
    const request = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/submission-requests`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {},
    });
    const { workflowInstanceId } = request.json<{ workflowInstanceId: string }>();

    const decide = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/submission-requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(jwt)}` },
      payload: { decisionCode: 'rejected', reason: 'Needs another validation pass' },
    });
    expect(decide.statusCode).toBe(204);

    const detail = await ctx.app.inject({
      method: 'GET', url: `/api/v1/regulatory/hesa/returns/${returnId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(detail.json<{ statusCode: string }>().statusCode).not.toBe('submitted');

    const secondDecide = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/submission-requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(jwt)}` },
      payload: { decisionCode: 'approved' },
    });
    expect(secondDecide.statusCode).toBe(422);
  });

  it('rejects a decision from a role lacking regulatory:decide', async () => {
    const returnId = await createValidatedReturnWithFile('2028-32');
    const request = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/submission-requests`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: {},
    });
    const { workflowInstanceId } = request.json<{ workflowInstanceId: string }>();

    const moduleTutorJwt = await ctx.makeJwt({ roles: ['module-tutor'] });
    const decide = await ctx.app.inject({
      method: 'POST', url: `/api/v1/regulatory/hesa/returns/submission-requests/${workflowInstanceId}/decision`,
      headers: { authorization: `Bearer ${ctx.asDecider(moduleTutorJwt)}` },
      payload: { decisionCode: 'approved' },
    });
    expect(decide.statusCode).toBe(403);
  });
});

describe('a restricted student in the HESA return (ADR-040 2.2, BL-600)', () => {
  it('is flagged, never left out; the file, the request and approval are refused with the count until the DPO releases them', async () => {
    const dpoJwt = await ctx.makeJwt({ sub: 'hesa-dpo', roles: ['dpo'] });
    // Its own year of entry, so the return holds only this student and validates.
    const personId = (await ctx.app.inject({ method: 'POST', url: '/api/v1/students', headers: { authorization: `Bearer ${jwt}` }, payload: { legalFirstName: 'Hesa', legalFamilyName: 'Restricted', dateOfBirth: '2001-02-03' } })).json<{ personId: string }>().personId;
    const enrolment = await ctx.app.inject({ method: 'POST', url: '/api/v1/enrolments', headers: { authorization: `Bearer ${jwt}` }, payload: { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2033-34', startDate: '2033-09-19', feeBandCode: 'home-undergraduate' } });
    expect(enrolment.statusCode).toBe(201);
    const s = { personId, enrolmentId: enrolment.json<{ enrolmentId: string }>().enrolmentId };
    const restriction = (await ctx.app.inject({ method: 'POST', url: '/api/v1/rights-restrictions', headers: { authorization: `Bearer ${dpoJwt}` }, payload: { personId: s.personId, restrictionTypeCode: 'processing-paused' } })).json<{ restrictionId: string }>();
    const returnId = await createReturn('2033-34');

    const held = (await ctx.app.inject({ method: 'GET', url: `/api/v1/regulatory/hesa/returns/${returnId}/restriction-held`, headers: { authorization: `Bearer ${jwt}` } })).json<Array<{ personId: string; enrolmentId: string }>>();
    expect(held).toEqual([expect.objectContaining({ personId: s.personId, enrolmentId: s.enrolmentId })]);
    // The record is in the return as it is.
    const [record] = (await ctx.db.execute(sql`SELECT record_payload ->> '_personId' AS person FROM hesa_student_return_record WHERE hesa_student_return_id = ${returnId}::uuid AND record_payload ->> '_personId' = ${s.personId}`)) as unknown as Array<{ person: string }>;
    expect(record!.person).toBe(s.personId);
    const [deadline] = (await ctx.db.execute(sql`SELECT status_code, owner_role_code FROM case_deadline WHERE subject_type = 'hesa_student_return' AND subject_id = ${returnId}::uuid`)) as unknown as Array<{ status_code: string; owner_role_code: string }>;
    expect(deadline).toEqual({ status_code: 'open', owner_role_code: 'dpo' });

    await ctx.app.inject({ method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/validate`, headers: { authorization: `Bearer ${jwt}` } });
    const file = await ctx.app.inject({ method: 'GET', url: `/api/v1/regulatory/hesa/returns/${returnId}/file`, headers: { authorization: `Bearer ${jwt}` } });
    expect(file.statusCode).toBe(409);
    expect(file.json<{ type: string; detail: string }>()).toMatchObject({ type: 'https://srs.example.com/errors/restriction-held', detail: expect.stringMatching(/holds 1 record/) as unknown });
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/regulatory/hesa/returns/${returnId}/submission-requests`, headers: { authorization: `Bearer ${jwt}` }, payload: {} })).statusCode).toBe(409);

    // Released on the statutory ground: the flag clears, the deadline is met, and the return goes the normal way.
    const released = await ctx.app.inject({ method: 'POST', url: `/api/v1/rights-restrictions/${restriction.restrictionId}/releases`, headers: { authorization: `Bearer ${dpoJwt}` }, payload: { flowCode: 'F-SIS-HESA-01', groundCode: 'required-by-enactment' } });
    expect(released.statusCode).toBe(201);
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/regulatory/hesa/returns/${returnId}/restriction-held`, headers: { authorization: `Bearer ${jwt}` } })).json()).toEqual([]);
    const [met] = (await ctx.db.execute(sql`SELECT status_code FROM case_deadline WHERE subject_type = 'hesa_student_return' AND subject_id = ${returnId}::uuid`)) as unknown as Array<{ status_code: string }>;
    expect(met!.status_code).toBe('met');
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/regulatory/hesa/returns/${returnId}/file`, headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(200);
  });
});

async function createReturn(academicYear: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/regulatory/hesa/returns',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { academicYear },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ returnId: string }>().returnId;
}

async function createHesaStudent(
  legalFirstName: string,
  legalFamilyName: string,
  dateOfBirth?: string,
): Promise<{ personId: string; enrolmentId: string }> {
  const person = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/students',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      legalFirstName,
      legalFamilyName,
      ...(dateOfBirth ? { dateOfBirth } : {}),
    },
  });
  expect(person.statusCode).toBe(201);
  const personId = person.json<{ personId: string }>().personId;

  const enrolment = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/enrolments',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      personId,
      modeOfStudyCode: 'full-time',
      academicYearOfEntry: '2027-28',
      startDate: '2027-09-20',
      feeBandCode: 'home-undergraduate',
    },
  });
  expect(enrolment.statusCode).toBe(201);
  return { personId, enrolmentId: enrolment.json<{ enrolmentId: string }>().enrolmentId };
}
