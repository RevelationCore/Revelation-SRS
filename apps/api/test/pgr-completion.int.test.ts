import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ELIGIBLE_CHECK } from './helpers/pgr-eligibility.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let director: string;
/** SME-69 (BL-684): a level-8 programme whose research award is the PhD. */
let phdProgrammeId: string;
let conferrer: string;  // award:confer:research is the conferment authority's alone (SME-23, BL-545)  // pgr-case:decide is the PGR Director's alone (BL-466)

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  director = await ctx.makeJwt({ sub: 'pgr-director-01', roles: ['pgr-director'] });
  conferrer = await ctx.makeJwt({ sub: 'conferment-00', roles: ['conferment-authority'] });
  phdProgrammeId = await createProgramme('PHD-CS', 8, 'phd');
}, 120_000);

async function createProgramme(code: string, fheqLevel: number, researchAwardQualificationCode?: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST', url: '/api/v1/programmes', headers: { authorization: `Bearer ${jwt}` },
    payload: { code, title: `${code} programme`, fheqLevel, ...(researchAwardQualificationCode ? { researchAwardQualificationCode } : {}) },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<{ programmeId: string }>().programmeId;
}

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

async function createEnrolment(personId: string, programmeId: string | null = phdProgrammeId): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/enrolments',
    headers: { authorization: `Bearer ${jwt}` },
    payload: {
      personId,
      ...(programmeId ? { programmeId } : {}),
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
      payload: { qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
    });
    expect(asDirector.statusCode).toBe(409);
    expect(asDirector.json<{ detail: string }>().detail).toMatch(/recorded completion cannot confer/);

    const confer = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/completions/${completionCaseId}/award`,
      headers: { authorization: `Bearer ${conferrer}` },
      payload: { qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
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
      payload: { qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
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
      payload: { qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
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
      method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/award`, headers: { authorization: `Bearer ${ratifier}` }, payload: { qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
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
    expect((await confer({ qualificationCode: 'phd', awardDate: '2029-07-15' })).statusCode).toBe(400);
    expect((await confer({ qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: '' })).statusCode).toBe(400);
    const conferred = await confer({ qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' });
    expect(conferred.statusCode, conferred.body).toBe(201);
    const { awardId } = conferred.json<{ awardId: string }>();

    const [row] = await ctx.db.execute(sql`SELECT award_id, recommendation_id, conferment_date::text AS conferment_date, authority_ref, conferred_by FROM award_conferment WHERE completion_case_id = ${completionCaseId}`) as unknown as Array<Record<string, unknown>>;
    expect(row).toEqual({ award_id: awardId, recommendation_id: null, conferment_date: '2029-07-15', authority_ref: 'Senate delegation 2029/7', conferred_by: 'conferment-01' });
    // The register is append-only.
    await expect(ctx.db.execute(sql`UPDATE award_conferment SET authority_ref = 'changed' WHERE completion_case_id = ${completionCaseId}`)).rejects.toThrow();
  });

  describe('the qualification is the programme\'s research award (SME-69, BL-684)', () => {
    /** A completed case ready for conferral, on the given programme (or none). */
    async function completedCase(programmeId: string | null, name: string): Promise<string> {
      const enrolmentId = await createEnrolment(await createPerson(name, 'Candidate'), programmeId);
      const examinationCaseId = await ratifyExamination(enrolmentId, 'pass');
      const { completionCaseId } = (await ctx.app.inject({
        method: 'POST', url: '/api/v1/pgr/completions', headers: { authorization: `Bearer ${jwt}` }, payload: { examinationCaseId, ownerId: 'pgr-admin-01' },
      })).json<{ completionCaseId: string }>();
      await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/deposit`, headers: { authorization: `Bearer ${jwt}` }, payload: { depositRef: `repo://final/${name}`, ipDeclarationConfirmed: true } });
      await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/complete`, headers: { authorization: `Bearer ${director}` } });
      return completionCaseId;
    }
    const confer = (completionCaseId: string, extra: Record<string, unknown> = {}) => ctx.app.inject({
      method: 'POST', url: `/api/v1/pgr/completions/${completionCaseId}/award`, headers: { authorization: `Bearer ${conferrer}` },
      payload: { awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7', ...extra },
    });
    const refusal = (res: { statusCode: number; json: () => unknown }) => ({ status: res.statusCode, type: (res.json() as { type: string }).type.split('/').pop() });

    it('confers the programme\'s award when none is named, and refuses a different one', async () => {
      const mismatched = await completedCase(phdProgrammeId, 'Mismatch');
      expect(refusal(await confer(mismatched, { qualificationCode: 'edd' }))).toEqual({ status: 422, type: 'research-award-qualification-mismatch' });

      const caseId = await completedCase(phdProgrammeId, 'Derived');
      const res = await confer(caseId);
      expect(res.statusCode, res.body).toBe(201);
      const [award] = await ctx.db.execute(sql`SELECT qualification_code FROM award WHERE id = ${res.json<{ awardId: string }>().awardId}::uuid AND recorded_until IS NULL`) as unknown as Array<{ qualification_code: string }>;
      expect(award?.qualification_code).toBe('phd');
    });

    it('refuses an enrolment with no programme, and a programme with no research award', async () => {
      expect(refusal(await confer(await completedCase(null, 'NoProgramme')))).toEqual({ status: 422, type: 'research-award-no-programme' });
      const unconfigured = await createProgramme('PHD-UNSET', 8);
      expect(refusal(await confer(await completedCase(unconfigured, 'Unset')))).toEqual({ status: 422, type: 'research-award-not-configured' });
    });

    it('refuses an award the institution has hidden, or whose level no longer matches the programme', async () => {
      const programmeId = await createProgramme('DBA-1', 8, 'dba');
      const hiddenCase = await completedCase(programmeId, 'Hidden');
      // The institution takes the DBA out of use after the programme was set up.
      await ctx.app.valueSetService.setHidden('award-qualification-code', ctx.tenantId, 'dba', true, 'test-user-001');
      try {
        expect(refusal(await confer(hiddenCase))).toEqual({ status: 422, type: 'research-award-invalid-qualification' });
      } finally {
        await ctx.app.valueSetService.setHidden('award-qualification-code', ctx.tenantId, 'dba', false, 'test-user-001');
      }

      const levelCase = await completedCase(phdProgrammeId, 'Level');
      await ctx.fixture(sql`UPDATE programme SET fheq_level = 7 WHERE id = ${phdProgrammeId}::uuid AND recorded_until IS NULL`);
      try {
        expect(refusal(await confer(levelCase))).toEqual({ status: 422, type: 'research-award-level-mismatch' });
      } finally {
        await ctx.fixture(sql`UPDATE programme SET fheq_level = 8 WHERE id = ${phdProgrammeId}::uuid AND recorded_until IS NULL`);
      }
    });

    it('refuses to save a programme whose research award is unknown, taught, or at another level', async () => {
      const save = (payload: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url: '/api/v1/programmes', headers: { authorization: `Bearer ${jwt}` }, payload: { title: 'A programme', ...payload } });
      expect((await save({ code: 'X-1', fheqLevel: 8, researchAwardQualificationCode: 'bsc' })).statusCode).toBe(422);
      expect((await save({ code: 'X-2', fheqLevel: 7, researchAwardQualificationCode: 'phd' })).statusCode).toBe(422);
      expect((await save({ code: 'X-3', researchAwardQualificationCode: 'phd' })).statusCode).toBe(422);
      expect((await save({ code: 'X-4', fheqLevel: 7, researchAwardQualificationCode: 'mres' })).statusCode).toBe(201);
      // A later version may not move the level away from its award.
      const programmeId = await createProgramme('X-5', 8, 'phd');
      const patch = (payload: Record<string, unknown>) => ctx.app.inject({ method: 'PATCH', url: `/api/v1/programmes/${programmeId}`, headers: { authorization: `Bearer ${jwt}` }, payload });
      expect((await patch({ fheqLevel: 7 })).statusCode).toBe(422);
      expect((await patch({ fheqLevel: 7, researchAwardQualificationCode: 'mphil' })).statusCode).toBe(204);
    });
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
      payload: { qualificationCode: 'phd', awardDate: '2029-07-15', authorityRef: 'Senate delegation 2029/7' },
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
