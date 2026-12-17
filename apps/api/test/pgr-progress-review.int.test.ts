import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ELIGIBLE_CHECK } from './helpers/pgr-eligibility.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let director: string;  // pgr-case:decide is the PGR Director's alone (BL-466)

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt();
  director = await ctx.makeJwt({ sub: 'pgr-director-01', roles: ['pgr-director'] });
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

async function openReview(enrolmentId: string, reviewTypeCode: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/pgr/reviews',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { enrolmentId, reviewTypeCode, ownerId: 'pgr-admin-01' },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ reviewId: string }>().reviewId;
}

async function addMember(reviewId: string, personId: string, roleCode: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/reviews/${reviewId}/members`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: { personId, roleCode },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ memberId: string }>().memberId;
}

async function recordEvidence(reviewId: string): Promise<void> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/reviews/${reviewId}/evidence`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: { evidenceRef: 'annual-report-2028.pdf', classificationCode: 'sensitive-academic', sourceSystem: 'pgr-admin-upload' },
  });
  expect(res.statusCode).toBe(201);
}

describe('PGR progress review and milestones (BP-04-003)', () => {
  it('opens a review, records evidence, decides a satisfactory outcome, and publishes a milestone', async () => {
    const student = await createPerson('Upgrade', 'Candidate');
    const chair = await createPerson('Panel', 'Chair');
    const enrolmentId = await createEnrolment(student);

    const reviewId = await openReview(enrolmentId, 'upgrade');
    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/pgr/reviews/${reviewId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<{ statusCode: string; reviewTypeCode: string }>())
      .toMatchObject({ statusCode: 'open', reviewTypeCode: 'upgrade' });

    await addMember(reviewId, chair, 'chair');
    await addMember(reviewId, await createPerson('Independent', 'Reviewer'), 'independent-reviewer');
    await recordEvidence(reviewId);

    const outcome = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/${reviewId}/outcome`,
      headers: { authorization: `Bearer ${director}` },
      payload: { outcomeCode: 'satisfactory' },
    });
    expect(outcome.statusCode).toBe(204);

    const afterDecision = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/pgr/reviews/${reviewId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(afterDecision.json<{ statusCode: string }>().statusCode).toBe('satisfactory');

    const milestone = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/${reviewId}/milestones`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { milestoneTypeCode: 'upgrade', achievedDate: '2028-06-01' },
    });
    expect(milestone.statusCode).toBe(201);

    const milestones = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/enrolments/${enrolmentId}/research-milestones`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(milestones.statusCode).toBe(200);
    expect(milestones.json<Array<{ milestoneTypeCode: string; publishedAt: string | null }>>())
      .toContainEqual(expect.objectContaining({ milestoneTypeCode: 'upgrade', publishedAt: expect.any(String) as unknown }));
  });

  it('rejects an outcome when no evidence has been recorded', async () => {
    const student = await createPerson('NoEvidence', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const reviewId = await openReview(enrolmentId, 'annual');

    const outcome = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/${reviewId}/outcome`,
      headers: { authorization: `Bearer ${director}` },
      payload: { outcomeCode: 'satisfactory' },
    });
    expect(outcome.statusCode).toBe(422);
  });

  it('rejects an outcome while a declared conflict remains unresolved', async () => {
    const student = await createPerson('Conflicted', 'Candidate');
    const member = await createPerson('Conflicted', 'Reviewer');
    const enrolmentId = await createEnrolment(student);
    const reviewId = await openReview(enrolmentId, 'annual');
    const memberId = await addMember(reviewId, member, 'independent-reviewer');
    await addMember(reviewId, await createPerson('Second', 'Reviewer'), 'independent-reviewer');
    await recordEvidence(reviewId);

    const declare = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/members/${memberId}/conflict`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { conflictTypeCode: 'supervisory' },
    });
    expect(declare.statusCode).toBe(204);

    const outcome = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/${reviewId}/outcome`,
      headers: { authorization: `Bearer ${director}` },
      payload: { outcomeCode: 'satisfactory' },
    });
    expect(outcome.statusCode).toBe(422);

    const recuse = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/members/${memberId}/recuse`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(recuse.statusCode).toBe(204);

    const secondOutcome = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/${reviewId}/outcome`,
      headers: { authorization: `Bearer ${director}` },
      payload: { outcomeCode: 'satisfactory' },
    });
    expect(secondOutcome.statusCode).toBe(204);
  });

  it('rejects publishing a milestone before the review has been decided', async () => {
    const student = await createPerson('TooEarly', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const reviewId = await openReview(enrolmentId, 'upgrade');

    const milestone = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/${reviewId}/milestones`,
      headers: { authorization: `Bearer ${jwt}` },
      payload: { milestoneTypeCode: 'upgrade', achievedDate: '2028-06-01' },
    });
    expect(milestone.statusCode).toBe(422);
  });

  it('rejects a decision from a role lacking pgr-case:decide', async () => {
    const student = await createPerson('WrongRole', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const reviewId = await openReview(enrolmentId, 'annual');
    await recordEvidence(reviewId);

    const moduleTutorJwt = await ctx.makeJwt({ roles: ['module-tutor'] });
    const outcome = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/reviews/${reviewId}/outcome`,
      headers: { authorization: `Bearer ${moduleTutorJwt}` },
      payload: { outcomeCode: 'satisfactory' },
    });
    expect(outcome.statusCode).toBe(403);
  });

  it('does not expose reviews across tenants', async () => {
    const student = await createPerson('Tenant', 'Isolation');
    const enrolmentId = await createEnrolment(student);
    const reviewId = await openReview(enrolmentId, 'annual');

    const secondTenantJwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/pgr/reviews/${reviewId}`,
      headers: { authorization: `Bearer ${secondTenantJwt}` },
    });
    expect(res.statusCode).toBe(404);
  });
});

async function outcome(reviewId: string): Promise<number> {
  return (await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/reviews/${reviewId}/outcome`, headers: { authorization: `Bearer ${director}` }, payload: { outcomeCode: 'satisfactory' } })).statusCode;
}

/** Makes `supervisor` the student's current principal supervisor through the supervision case (BP-03-007). */
async function appointSupervisor(enrolmentId: string, supervisor: string): Promise<void> {
  const open = await ctx.app.inject({ method: 'POST', url: '/api/v1/pgr/supervision-cases', headers: { authorization: `Bearer ${jwt}` }, payload: { enrolmentId, ownerId: 'pgr-admin-01', researchArea: 'Applied cryptography' } });
  expect(open.statusCode).toBe(201);
  const caseId = open.json<{ supervisionCaseId: string }>().supervisionCaseId;
  const nom = await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations`, headers: { authorization: `Bearer ${jwt}` }, payload: { personId: supervisor, roleDetailCode: 'principal' } });
  expect(nom.statusCode).toBe(201);
  const nominationId = nom.json<{ nominationId: string }>().nominationId;
  expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations/${nominationId}/eligibility-check`, headers: { authorization: `Bearer ${jwt}` }, payload: ELIGIBLE_CHECK })).statusCode).toBe(204);
  expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/decision`, headers: { authorization: `Bearer ${director}` }, payload: { decisionTypeCode: 'approve' } })).statusCode).toBe(204);
}

describe('panel independence (BL-251)', () => {
  it('refuses the student\'s current supervisor on the panel in any role', async () => {
    const student = await createPerson('Supervised', 'Candidate');
    const supervisor = await createPerson('Principal', 'Supervisor');
    const enrolmentId = await createEnrolment(student);
    await appointSupervisor(enrolmentId, supervisor);
    const reviewId = await openReview(enrolmentId, 'annual');
    for (const roleCode of ['independent-reviewer', 'chair', 'panel-member']) {
      const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/reviews/${reviewId}/members`, headers: { authorization: `Bearer ${jwt}` }, payload: { personId: supervisor, roleCode } });
      expect(res.statusCode, roleCode).toBe(409);
      expect(res.json<{ detail: string }>().detail).toContain('supervises the student');
    }
    // Someone who does not supervise this student can sit.
    await addMember(reviewId, await createPerson('Unrelated', 'Reviewer'), 'independent-reviewer');
  });

  it('refuses an outcome until an independent reviewer who has not stood aside sits on the panel', async () => {
    const student = await createPerson('Unreviewed', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const reviewId = await openReview(enrolmentId, 'annual');
    await addMember(reviewId, await createPerson('Only', 'Chair'), 'chair');
    await recordEvidence(reviewId);
    expect(await outcome(reviewId)).toBe(409);

    const reviewer = await addMember(reviewId, await createPerson('Recused', 'Reviewer'), 'independent-reviewer');
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/reviews/members/${reviewer}/recuse`, headers: { authorization: `Bearer ${jwt}` } })).statusCode).toBe(204);
    expect(await outcome(reviewId)).toBe(409);

    await addMember(reviewId, await createPerson('Sitting', 'Reviewer'), 'independent-reviewer');
    expect(await outcome(reviewId)).toBe(204);
  });

  it('applies the tenant\'s minimum number of independent reviewers', async () => {
    await ctx.db.execute(sql`UPDATE tenant SET configuration = configuration || '{"pgr":{"progressReview":{"minIndependentReviewers":2}}}'::jsonb WHERE id = ${ctx.tenantId}`);
    try {
      const enrolmentId = await createEnrolment(await createPerson('Two', 'Reviewers'));
      const reviewId = await openReview(enrolmentId, 'upgrade');
      await addMember(reviewId, await createPerson('First', 'Reviewer'), 'independent-reviewer');
      await recordEvidence(reviewId);
      expect(await outcome(reviewId)).toBe(409);
      await addMember(reviewId, await createPerson('Second', 'Reviewer'), 'independent-reviewer');
      expect(await outcome(reviewId)).toBe(204);
    } finally {
      await ctx.db.execute(sql`UPDATE tenant SET configuration = configuration - 'pgr' WHERE id = ${ctx.tenantId}`);
    }
  });
});

describe('a restricted candidate\'s CRIS milestone (ADR-040, BL-607)', () => {
  it('is stored held with a DPO deadline, and sent as stored when the restriction is lifted', async () => {
    const dpoJwt = await ctx.makeJwt({ sub: 'pgr-dpo', roles: ['dpo'] });
    const student = await createPerson('Held', 'Candidate');
    const chair = await createPerson('Held', 'Chair');
    const enrolmentId = await createEnrolment(student);
    const reviewId = await openReview(enrolmentId, 'upgrade');
    await addMember(reviewId, chair, 'chair');
    await addMember(reviewId, await createPerson('Held', 'Reviewer'), 'independent-reviewer');
    await recordEvidence(reviewId);
    expect((await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/reviews/${reviewId}/outcome`, headers: { authorization: `Bearer ${director}` }, payload: { outcomeCode: 'satisfactory' } })).statusCode).toBe(204);
    const restriction = (await ctx.app.inject({ method: 'POST', url: '/api/v1/rights-restrictions', headers: { authorization: `Bearer ${dpoJwt}` }, payload: { personId: student, restrictionTypeCode: 'processing-paused' } })).json<{ restrictionId: string }>();

    const milestone = await ctx.app.inject({ method: 'POST', url: `/api/v1/pgr/reviews/${reviewId}/milestones`, headers: { authorization: `Bearer ${jwt}` }, payload: { milestoneTypeCode: 'upgrade', achievedDate: '2028-06-01' } });
    expect(milestone.statusCode).toBe(201);
    const line = async () => ((await ctx.db.execute(sql`SELECT id::text, status_code FROM integration_exchange WHERE person_id = ${student}::uuid AND exchange_type_code = 'pgr-milestone-published'`)) as unknown as Array<{ id: string; status_code: string }>)[0]!;
    const held = await line();
    expect(held.status_code).toBe('held');
    const deadline = async () => ((await ctx.db.execute(sql`SELECT status_code FROM case_deadline WHERE subject_id = ${held.id}::uuid`)) as unknown as Array<{ status_code: string }>)[0]!.status_code;
    expect(await deadline()).toBe('open');

    await new Promise((r) => setTimeout(r, 5));
    const lifted = await ctx.app.inject({ method: 'PATCH', url: `/api/v1/rights-restrictions/${restriction.restrictionId}/lift`, headers: { authorization: `Bearer ${dpoJwt}` }, payload: { liftReasonCode: 'person-withdrew', subjectInformedAt: new Date().toISOString() } });
    expect(lifted.statusCode).toBe(204);
    expect((await line()).status_code).toBe('sent');
    expect(await deadline()).toBe('met');
  });
});
