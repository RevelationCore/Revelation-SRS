import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ELIGIBLE_CHECK } from './helpers/pgr-eligibility.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let director: string;
let conferrer: string;  // award:confer:research is the conferment authority's alone (SME-23, BL-545)  // pgr-case:decide is the PGR Director's alone (BL-466)

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  director = await ctx.makeJwt({ sub: 'pgr-director-01', roles: ['pgr-director'] });
  conferrer = await ctx.makeJwt({ sub: 'conferment-00', roles: ['conferment-authority'] });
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

async function createEnrolment(personId: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/enrolments',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      personId,
      modeOfStudyCode: 'full-time',
      academicYearOfEntry: '2027-28',
      startDate: '2027-09-20',
      feeBandCode: 'home-postgraduate-research',
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ enrolmentId: string }>().enrolmentId;
}

/** Drives an examination case through to a ratified outcome, returning the case id. */
async function ratifyExamination(enrolmentId: string, outcomeCode: string, correctionsDeadline?: string): Promise<string> {
  const submit = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/pgr/examinations',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      enrolmentId, ownerId: 'pgr-admin-01', formatCode: 'traditional',
      declarationConfirmed: true, storageRef: 'repo://thesis/xyz',
    },
  });
  const { examinationCaseId } = submit.json<{ examinationCaseId: string }>();

  const examinerPersonId = await createPerson('Sole', `Examiner-${examinationCaseId.slice(0, 6)}`);
  const nominate = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/examinations/${examinationCaseId}/examiners`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: { personId: examinerPersonId, examinerRoleCode: 'internal' },
  });
  const { appointmentId } = nominate.json<{ appointmentId: string }>();

  await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/examinations/examiners/${appointmentId}/independence-check`,
    headers: { authorization: `Bearer ${jwt}` },
  });
  await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/examinations/${examinationCaseId}/examiners/approve`,
    headers: { authorization: `Bearer ${director}` },
  });
  await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/examinations/${examinationCaseId}/examiner-reports`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: { examinerAppointmentId: appointmentId, reportRef: 'workspace://report/1', onBehalfReason: 'Report received by email from the examiner' },
  });
  await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/examinations/${examinationCaseId}/viva`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: { heldAt: '2029-03-01T10:00:00.000Z', jointRecommendationText: 'Recommend outcome' },
  });
  const outcome = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/examinations/${examinationCaseId}/outcome`,
    headers: { authorization: `Bearer ${director}` },
    payload: { outcomeCode, ...(correctionsDeadline ? { correctionsDeadline } : {}) },
  });
  expect(outcome.statusCode).toBe(201);

  return examinationCaseId;
}

describe('PGR completion and research award conferral (BP-06-006)', () => {
  it('opens completion, records deposit, completes, and confers a research award closing supervision', async () => {
    const student = await createPerson('Complete', 'Candidate');
    const supervisor = await createPerson('Final', 'Supervisor');
    const enrolmentId = await createEnrolment(student);

    // Establish and approve a supervision team so we can verify it gets closed on award.
    const supervisionCase = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/pgr/supervision-cases',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { enrolmentId, ownerId: 'pgr-admin-01' },
    });
    const { supervisionCaseId } = supervisionCase.json<{ supervisionCaseId: string }>();
    const nomination = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${supervisionCaseId}/nominations`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { personId: supervisor, roleDetailCode: 'principal' },
    });
    const { nominationId } = nomination.json<{ nominationId: string }>();
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${supervisionCaseId}/nominations/${nominationId}/eligibility-check`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: ELIGIBLE_CHECK,
    });
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${supervisionCaseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'approve' },
    });

    const examinationCaseId = await ratifyExamination(enrolmentId, 'pass');

    const openCompletion = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/pgr/completions',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    });
    expect(openCompletion.statusCode).toBe(201);
    const { completionCaseId } = openCompletion.json<{ completionCaseId: string }>();

    const missingDeposit = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/complete`,
      headers: { authorization: `Bearer ${director}` },
    });
    expect(missingDeposit.statusCode).toBe(422);

    const deposit = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/deposit`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { depositRef: 'repo://final/xyz', ipDeclarationConfirmed: true },
    });
    expect(deposit.statusCode).toBe(201);

    const complete = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/complete`,
      headers: { authorization: `Bearer ${director}` },
    });
    expect(complete.statusCode).toBe(204);

    // BL-281: the director who ratified the outcome and recorded completion cannot also confer.
    const asDirector = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/award`,
      headers: { authorization: `Bearer ${await ctx.makeJwt({ sub: 'pgr-director-01', roles: ['pgr-director', 'conferment-authority'] })}` },
      payload: { qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
    });
    expect(asDirector.statusCode).toBe(409);
    expect(asDirector.json<{ detail: string }>().detail).toMatch(/recorded completion cannot confer/);

    const confer = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/award`,
      headers: { authorization: `Bearer ${conferrer}` },
      payload: { qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
    });
    expect(confer.statusCode).toBe(201);

    const assignments = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/enrolments/${enrolmentId}/supervision`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(assignments.json<unknown[]>()).toEqual([]);

    const duplicateAward = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/award`,
      headers: { authorization: `Bearer ${conferrer}` },
      payload: { qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
    });
    expect(duplicateAward.statusCode).toBe(422);
  });

  it('rejects opening completion when the examination outcome is fail', async () => {
    const student = await createPerson('Failed', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const examinationCaseId = await ratifyExamination(enrolmentId, 'fail');

    const openCompletion = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/pgr/completions',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    });
    expect(openCompletion.statusCode).toBe(422);
  });

  it('rejects opening completion when required corrections are not yet complete', async () => {
    const student = await createPerson('Uncorrected', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const examinationCaseId = await ratifyExamination(enrolmentId, 'pass-minor-corrections', '2029-08-01');

    const openCompletion = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/pgr/completions',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    });
    expect(openCompletion.statusCode).toBe(422);
  });

  it('rejects conferring an award before completion has been recorded', async () => {
    const student = await createPerson('TooEarly', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const examinationCaseId = await ratifyExamination(enrolmentId, 'pass');

    const openCompletion = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/pgr/completions',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    });
    const { completionCaseId } = openCompletion.json<{ completionCaseId: string }>();

    const confer = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/award`,
      headers: { authorization: `Bearer ${conferrer}` },
      payload: { qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
    });
    expect(confer.statusCode).toBe(422);
  });

  it('whoever ratified the examination outcome cannot confer the research award (BL-281)', async () => {
    const enrolmentId = await createEnrolment(await createPerson('Ratified', 'Candidate'));
    const examinationCaseId = await ratifyExamination(enrolmentId, 'pass');
    const { completionCaseId } = (await ctx.app.inject({
      method: 'POST', url: '/api/v1/pgr/completions', headers: { authorization: `Bearer ${jwt}` }, payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    })).json<{ completionCaseId: string }>();
    await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/deposit`, headers: { authorization: `Bearer ${jwt}` }, payload: { depositRef: 'repo://final/r', ipDeclarationConfirmed: true } });
    // Completion is recorded by a second director, so only the ratification links the first.
    const otherDirector = await ctx.makeJwt({ sub: 'pgr-director-02', roles: ['pgr-director'] });
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/complete`, headers: { authorization: `Bearer ${otherDirector}` } })).statusCode).toBe(204);

    const ratifier = await ctx.makeJwt({ sub: 'pgr-director-01', roles: ['pgr-director', 'conferment-authority'] });
    const refused = await ctx.app.inject({
      method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/award`, headers: { authorization: `Bearer ${ratifier}` }, payload: { qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toMatch(/ratified the examination outcome cannot confer/);
  });

  it('the conferment authority confers a research award under a cited authority, recorded in the conferment register (BL-436)', async () => {
    const enrolmentId = await createEnrolment(await createPerson('Conferred', 'Candidate'));
    const examinationCaseId = await ratifyExamination(enrolmentId, 'pass');
    const { completionCaseId } = (await ctx.app.inject({
      method: 'POST', url: '/api/v1/pgr/completions', headers: { authorization: `Bearer ${jwt}` }, payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    })).json<{ completionCaseId: string }>();
    await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/deposit`, headers: { authorization: `Bearer ${jwt}` }, payload: { depositRef: 'repo://final/c', ipDeclarationConfirmed: true } });
    await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/complete`, headers: { authorization: `Bearer ${director}` } });

    const authority = await ctx.makeJwt({ sub: 'conferment-01', roles: ['conferment-authority'] });
    const confer = (payload: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/award`, headers: { authorization: `Bearer ${authority}` }, payload });
    expect((await confer({ qualificationCode: 'PhD', awardDate: '2029-07-15' })).statusCode).toBe(400);
    expect((await confer({ qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: '' })).statusCode).toBe(400);
    const conferred = await confer({ qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' });
    expect(conferred.statusCode, conferred.body).toBe(201);
    const { awardId } = conferred.json<{ awardId: string }>();

    const [row] = await ctx.db.execute(sql`SELECT award_id, recommendation_id, conferment_date::text AS conferment_date, authority_ref, conferred_by FROM award_conferment WHERE completion_case_id = ${completionCaseId}`) as unknown as Array<Record<string, unknown>>;
    expect(row).toEqual({ award_id: awardId, recommendation_id: null, conferment_date: '2029-07-15', authority_ref: 'Senate delegation 2029/7', conferred_by: 'conferment-01' });
    // The register is append-only.
    await expect(ctx.db.execute(sql`UPDATE award_conferment SET authority_ref = 'changed' WHERE completion_case_id = ${completionCaseId}`)).rejects.toThrow();
  });

  it('rejects a research-award conferral from a role lacking award:confer:research', async () => {
    const student = await createPerson('WrongRole', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const examinationCaseId = await ratifyExamination(enrolmentId, 'pass');

    const openCompletion = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/pgr/completions',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    });
    const { completionCaseId } = openCompletion.json<{ completionCaseId: string }>();
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/deposit`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { depositRef: 'repo://final/xyz', ipDeclarationConfirmed: true },
    });
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/complete`,
      headers: { authorization: `Bearer ${director}` },
    });

    const moduleTutorJwt = await ctx.makeJwt({ roles: ['module-tutor'] });
    const confer = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/award`,
      headers: { authorization: `Bearer ${moduleTutorJwt}` },
      payload: { qualificationCode: 'PhD', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
    });
    expect(confer.statusCode).toBe(403);
  });

  it('does not expose completion cases across tenants', async () => {
    const student = await createPerson('Tenant', 'Isolation');
    const enrolmentId = await createEnrolment(student);
    const examinationCaseId = await ratifyExamination(enrolmentId, 'pass');

    const openCompletion = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/pgr/completions',
      headers: { authorization: `Bearer ${jwt}` },
      payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
    });
    const { completionCaseId } = openCompletion.json<{ completionCaseId: string }>();

    const secondTenantJwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/pgr/completions/${completionCaseId}`,
      headers: { authorization: `Bearer ${secondTenantJwt}` },
    });
    expect(res.statusCode).toBe(404);
  });
});
