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

async function openCase(enrolmentId: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/pgr/supervision-cases',
    headers: { authorization: `Bearer ${jwt}` },
    payload: { enrolmentId, ownerId: 'pgr-admin-01', researchArea: 'Applied cryptography' },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ supervisionCaseId: string }>().supervisionCaseId;
}

async function nominate(caseId: string, personId: string, roleDetailCode: 'principal' | 'additional' | 'external'): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/supervision-cases/${caseId}/nominations`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: { personId, roleDetailCode },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ nominationId: string }>().nominationId;
}

async function recordEligibility(caseId: string, nominationId: string): Promise<void> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/pgr/supervision-cases/${caseId}/nominations/${nominationId}/eligibility-check`,
    headers: { authorization: `Bearer ${jwt}` },
    payload: ELIGIBLE_CHECK,
  });
  expect(res.statusCode).toBe(204);
}

describe('PGR supervision and research context (BP-03-007)', () => {
  it('opens a case, nominates a supervisor, checks eligibility, approves, and activates the team', async () => {
    const student = await createPerson('Priya', 'Candidate');
    const supervisor = await createPerson('Alex', 'Supervisor');
    const enrolmentId = await createEnrolment(student);

    const caseId = await openCase(enrolmentId);
    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/pgr/supervision-cases/${caseId}`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<{ statusCode: string; researchArea: string | null }>())
      .toMatchObject({ statusCode: 'proposed', researchArea: 'Applied cryptography' });

    const nominationId = await nominate(caseId, supervisor, 'principal');
    await recordEligibility(caseId, nominationId);

    const nominations = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/pgr/supervision-cases/${caseId}/nominations`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(nominations.statusCode).toBe(200);
    expect(nominations.json<Array<{ nominationId: string; eligibilityCheckedAt: string | null }>>())
      .toContainEqual(expect.objectContaining({ nominationId, eligibilityCheckedAt: expect.any(String) as unknown }));

    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${caseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'approve' },
    });
    expect(decide.statusCode).toBe(204);

    const assignments = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/enrolments/${enrolmentId}/supervision`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(assignments.statusCode).toBe(200);
    expect(assignments.json<Array<{ personId: string; roleDetailCode: string; validTo: string | null }>>())
      .toContainEqual(expect.objectContaining({ personId: supervisor, roleDetailCode: 'principal', validTo: null }));

    const publish = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${caseId}/publish`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(publish.statusCode).toBe(204);
  });

  it('rejects approval when a nominee has no recorded eligibility check', async () => {
    const student = await createPerson('NoCheck', 'Candidate');
    const supervisor = await createPerson('Uncertain', 'Supervisor');
    const enrolmentId = await createEnrolment(student);
    const caseId = await openCase(enrolmentId);
    await nominate(caseId, supervisor, 'principal');

    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${caseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'approve' },
    });
    expect(decide.statusCode).toBe(422);
  });

  it('rejects approval when there are no nominations at all', async () => {
    const student = await createPerson('Empty', 'Candidate');
    const enrolmentId = await createEnrolment(student);
    const caseId = await openCase(enrolmentId);

    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${caseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'approve' },
    });
    expect(decide.statusCode).toBe(422);
  });

  it('a returned case activates no assignment, and cannot be decided twice', async () => {
    const student = await createPerson('Returned', 'Candidate');
    const supervisor = await createPerson('Held', 'Supervisor');
    const enrolmentId = await createEnrolment(student);
    const caseId = await openCase(enrolmentId);
    const nominationId = await nominate(caseId, supervisor, 'principal');
    await recordEligibility(caseId, nominationId);

    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${caseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'return', reasonText: 'Needs a co-supervisor' },
    });
    expect(decide.statusCode).toBe(204);

    const assignments = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/enrolments/${enrolmentId}/supervision`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    expect(assignments.json<unknown[]>()).toEqual([]);

    const secondDecide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${caseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'approve' },
    });
    expect(secondDecide.statusCode).toBe(422);
  });

  it('a change of supervisor end-dates the previous team rather than deleting it', async () => {
    const student = await createPerson('Change', 'Candidate');
    const firstSupervisor = await createPerson('First', 'Supervisor');
    const secondSupervisor = await createPerson('Second', 'Supervisor');
    const enrolmentId = await createEnrolment(student);

    const firstCaseId = await openCase(enrolmentId);
    const firstNominationId = await nominate(firstCaseId, firstSupervisor, 'principal');
    await recordEligibility(firstCaseId, firstNominationId);
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${firstCaseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'approve' },
    });

    const secondCaseId = await openCase(enrolmentId);
    const secondNominationId = await nominate(secondCaseId, secondSupervisor, 'principal');
    await recordEligibility(secondCaseId, secondNominationId);
    const secondDecide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${secondCaseId}/decision`,
      headers: { authorization: `Bearer ${director}` },
      payload: { decisionTypeCode: 'approve' },
    });
    expect(secondDecide.statusCode).toBe(204);

    const assignments = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/enrolments/${enrolmentId}/supervision`,
      headers: { authorization: `Bearer ${jwt}` },
    });
    const current = assignments.json<Array<{ personId: string }>>();
    expect(current).toHaveLength(1);
    expect(current[0]!.personId).toBe(secondSupervisor);

    // BL-465: the first supervisor's term is ended in valid time, not erased.
    const get = async (query: string) => (await ctx.app.inject({
      method: 'GET', url: `/api/v1/enrolments/${enrolmentId}/supervision${query}`, headers: { authorization: `Bearer ${jwt}` },
    })).json<Array<{ personId: string; validFrom: string; validTo: string | null }>>();
    const history = await get('?history=true');
    expect(history.map((a) => a.personId)).toEqual([firstSupervisor, secondSupervisor]);
    const [first, second] = history;
    expect(first!.validTo).not.toBeNull();
    expect(second!.validTo).toBeNull();
    expect(new Date(first!.validTo!).getTime()).toBeLessThanOrEqual(new Date(second!.validFrom).getTime());
    // As at a moment inside the first term, the first supervisor is returned.
    const inFirstTerm = new Date((new Date(first!.validFrom).getTime() + new Date(first!.validTo!).getTime()) / 2).toISOString();
    expect((await get(`?asAt=${encodeURIComponent(inFirstTerm)}`)).map((a) => a.personId)).toEqual([firstSupervisor]);
    // Every version ever recorded is still there: the ended one was re-recorded, not overwritten.
    const versions = await ctx.db.execute(sql`SELECT person_id, valid_to, recorded_until FROM staff_assignment WHERE enrolment_id = ${enrolmentId} ORDER BY recorded_at`) as unknown as Array<{ person_id: string; valid_to: Date | null; recorded_until: Date | null }>;
    expect(versions.filter((v) => v.person_id === firstSupervisor).map((v) => [v.valid_to === null, v.recorded_until === null])).toEqual([[true, false], [false, true]]);

    // Closing supervision (at completion) ends the current team the same way.
    await ctx.app.supervisionService.closeCurrentAssignments(ctx.tenantId, enrolmentId);
    expect(await get('')).toEqual([]);
    const closed = await get('?history=true');
    expect(closed.map((a) => [a.personId, a.validTo !== null])).toEqual([[firstSupervisor, true], [secondSupervisor, true]]);
  });

  it('rejects a decision from a role lacking pgr-case:decide', async () => {
    const student = await createPerson('WrongRole', 'Candidate');
    const supervisor = await createPerson('Blocked', 'Supervisor');
    const enrolmentId = await createEnrolment(student);
    const caseId = await openCase(enrolmentId);
    const nominationId = await nominate(caseId, supervisor, 'principal');
    await recordEligibility(caseId, nominationId);

    const moduleTutorJwt = await ctx.makeJwt({ roles: ['module-tutor'] });
    const decide = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/pgr/supervision-cases/${caseId}/decision`,
      headers: { authorization: `Bearer ${moduleTutorJwt}` },
      payload: { decisionTypeCode: 'approve' },
    });
    expect(decide.statusCode).toBe(403);
  });

  it('separation of duties: registry cannot approve, nor can a director who nominated or checked a nominee (BL-466)', async () => {
    const student = await createPerson('Separate', 'Candidate');
    const first = await createPerson('Separate', 'Principal');
    const second = await createPerson('Separate', 'Second');
    const enrolmentId = await createEnrolment(student);
    const caseId = await openCase(enrolmentId);
    await recordEligibility(caseId, await nominate(caseId, first, 'principal'));
    const decide = (as: string) => ctx.app.inject({
      method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/decision`, headers: { authorization: `Bearer ${as}` }, payload: { decisionTypeCode: 'approve' },
    });

    // A registry administrator holds pgr-case:write but no longer pgr-case:decide.
    expect((await decide(await ctx.makeJwt({ sub: 'registry-other', roles: ['registry-administrator'] }))).statusCode).toBe(403);

    // A director who nominated a supervisor cannot approve the team.
    const nominatingDirector = await ctx.makeJwt({ sub: 'director-nominator', roles: ['pgr-director', 'pgr-administrator'] });
    const n2 = await ctx.app.inject({
      method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations`, headers: { authorization: `Bearer ${nominatingDirector}` }, payload: { personId: second, roleDetailCode: 'additional' },
    });
    expect(n2.statusCode).toBe(201);
    const nominationId2 = n2.json<{ nominationId: string }>().nominationId;
    // A director who recorded an eligibility check cannot either.
    const checkingDirector = await ctx.makeJwt({ sub: 'director-checker', roles: ['pgr-director', 'pgr-administrator'] });
    expect((await ctx.app.inject({
      method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations/${nominationId2}/eligibility-check`, headers: { authorization: `Bearer ${checkingDirector}` }, payload: ELIGIBLE_CHECK,
    })).statusCode).toBe(204);
    const [checked] = await ctx.db.execute(sql`SELECT eligibility_checked_by FROM pgr_supervisor_nomination WHERE id = ${nominationId2}`) as unknown as Array<{ eligibility_checked_by: string }>;
    expect(checked!.eligibility_checked_by).toBe('director-checker');

    for (const as of [nominatingDirector, checkingDirector]) {
      const refused = await decide(as);
      expect(refused.statusCode).toBe(403);
      expect(refused.json<{ detail: string }>().detail).toMatch(/someone else must approve/);
    }
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/pgr/supervision-cases/${caseId}`, headers: { authorization: `Bearer ${jwt}` } })).json<{ statusCode: string }>().statusCode).toBe('proposed');

    // A director who did neither approves.
    expect((await decide(director)).statusCode).toBe(204);
  });

  it('does not expose supervision cases across tenants', async () => {
    const student = await createPerson('Tenant', 'Isolation');
    const enrolmentId = await createEnrolment(student);
    const caseId = await openCase(enrolmentId);

    const secondTenantJwt = await ctx.makeJwt({ tenantId: ctx.secondTenantId });
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/pgr/supervision-cases/${caseId}`,
      headers: { authorization: `Bearer ${secondTenantJwt}` },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('the eligibility check records its result, the facts checked and the HR as-at time (BL-259)', () => {
  const check = (caseId: string, nominationId: string, payload: Record<string, unknown>, as = jwt) => ctx.app.inject({
    method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations/${nominationId}/eligibility-check`, headers: { authorization: `Bearer ${as}` }, payload,
  });
  const exception = (caseId: string, nominationId: string, as: string, reasonText = 'Contract extension agreed by the Dean; HR record to follow') => ctx.app.inject({
    method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations/${nominationId}/eligibility-exception`, headers: { authorization: `Bearer ${as}` }, payload: { reasonText },
  });
  const decide = (caseId: string) => ctx.app.inject({
    method: 'POST', url: `/api/v1/pgr/supervision-cases/${caseId}/decision`, headers: { authorization: `Bearer ${director}` }, payload: { decisionTypeCode: 'approve' },
  });
  const nominee = async (name: string) => {
    const caseId = await openCase(await createEnrolment(await createPerson(name, 'Student')));
    const nominationId = await nominate(caseId, await createPerson(name, 'Supervisor'), 'principal');
    return { caseId, nominationId };
  };
  const NOT_ELIGIBLE = {
    resultCode: 'not-eligible',
    facts: [{ factCode: 'employment-status', met: true }, { factCode: 'contract-covers-candidature', met: false }],
    hrDataAsAt: '2026-01-05T09:00:00.000Z', hrSourceRef: 'hr-extract-2026-01-05',
  };

  it('keeps what was checked, and shows it on the nomination and the HR exchange', async () => {
    const { caseId, nominationId } = await nominee('Recorded');
    expect((await check(caseId, nominationId, { ...ELIGIBLE_CHECK })).statusCode).toBe(204);
    const [n] = (await ctx.app.inject({ method: 'GET', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations`, headers: { authorization: `Bearer ${jwt}` } }))
      .json<Array<{ eligibilityResultCode: string; eligibilityFacts: unknown; hrDataAsAt: string; hrSourceRef: string; eligibilityException: unknown }>>();
    expect(n).toMatchObject({
      eligibilityResultCode: 'eligible', eligibilityFacts: ELIGIBLE_CHECK.facts, hrDataAsAt: ELIGIBLE_CHECK.hrDataAsAt,
      hrSourceRef: 'hr-extract-2026-01-05', eligibilityException: null,
    });
    const [exchange] = await ctx.db.execute(sql`SELECT payload_summary FROM integration_exchange WHERE exchange_type_code = 'pgr-supervisor-eligibility-check' AND payload_summary->>'supervisionCaseId' = ${caseId}`) as unknown as Array<{ payload_summary: Record<string, unknown> }>;
    expect(exchange!.payload_summary).toMatchObject({ resultCode: 'eligible', hrDataAsAt: ELIGIBLE_CHECK.hrDataAsAt });
    expect((await decide(caseId)).statusCode).toBe(204);
  });

  it('refuses a check with no result or facts, an unmet fact recorded as eligible, an unknown fact, or HR data from the future', async () => {
    const { caseId, nominationId } = await nominee('Refused');
    expect((await check(caseId, nominationId, {})).statusCode).toBe(400);
    expect((await check(caseId, nominationId, { ...ELIGIBLE_CHECK, facts: [] })).statusCode).toBe(400);
    expect((await check(caseId, nominationId, { ...ELIGIBLE_CHECK, facts: [{ factCode: 'supervisor-training', met: false }] })).statusCode).toBe(422);
    expect((await check(caseId, nominationId, { ...ELIGIBLE_CHECK, facts: [{ factCode: 'shoe-size', met: true }] })).statusCode).toBe(422);
    expect((await check(caseId, nominationId, { ...ELIGIBLE_CHECK, hrDataAsAt: '2999-01-01T00:00:00.000Z' })).statusCode).toBe(422);
    expect((await decide(caseId)).statusCode).toBe(422); // still unchecked
  });

  it('does not approve a nominee found not eligible until the PGR Director records an exception, which the checker cannot make', async () => {
    const { caseId, nominationId } = await nominee('Ineligible');
    const checkingDirector = await ctx.makeJwt({ sub: 'director-eligibility-checker', roles: ['pgr-director', 'pgr-administrator'] });
    expect((await check(caseId, nominationId, NOT_ELIGIBLE, checkingDirector)).statusCode).toBe(204);
    expect((await decide(caseId)).statusCode).toBe(409);

    expect((await exception(caseId, nominationId, jwt)).statusCode).toBe(403);              // not the PGR Director
    expect((await exception(caseId, nominationId, checkingDirector)).statusCode).toBe(403); // made the check
    expect((await exception(caseId, nominationId, director)).statusCode).toBe(204);
    expect((await exception(caseId, nominationId, director)).statusCode).toBe(409);        // once only
    const [n] = (await ctx.app.inject({ method: 'GET', url: `/api/v1/pgr/supervision-cases/${caseId}/nominations`, headers: { authorization: `Bearer ${jwt}` } }))
      .json<Array<{ eligibilityException: { recordedBy: string; reasonText: string } | null }>>();
    expect(n!.eligibilityException).toMatchObject({ recordedBy: 'pgr-director-01', reasonText: expect.stringContaining('Contract extension') as unknown });

    // A fresh check replaces the earlier one and clears its exception.
    expect((await check(caseId, nominationId, NOT_ELIGIBLE)).statusCode).toBe(204);
    expect((await decide(caseId)).statusCode).toBe(409);
    expect((await exception(caseId, nominationId, director)).statusCode).toBe(204);
    expect((await decide(caseId)).statusCode).toBe(204);
  });

  it('makes no exception for an eligible nominee, and needs a result for a check recorded before results were kept', async () => {
    const { caseId, nominationId } = await nominee('Legacy');
    expect((await check(caseId, nominationId, { ...ELIGIBLE_CHECK })).statusCode).toBe(204);
    expect((await exception(caseId, nominationId, director)).statusCode).toBe(409);
    await ctx.db.execute(sql`UPDATE pgr_supervisor_nomination SET eligibility_result_code = NULL, eligibility_facts = NULL, hr_data_as_at = NULL, hr_source_ref = NULL WHERE id = ${nominationId}`);
    expect((await decide(caseId)).statusCode).toBe(409);
  });
});
