/**
 * Award recommendation and conferment, and reassessment plans (BPR-D14; BP-06-002, BP-06-003).
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ratifyThroughDecision } from './helpers/board-ratification.js';
import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;
let jwt: string;
let chairJwt: string;
let conferrerJwt: string;

beforeAll(async () => {
  ctx = await startTestApp();
  jwt = await ctx.makeJwt({ sub: 'registry-admin-1' });
  chairJwt = await ctx.makeJwt({ sub: 'board-chair-1', roles: ['exam-board-chair'] });
  conferrerJwt = await ctx.makeJwt({ sub: 'senate-delegate-1', roles: ['conferment-authority'] });
  await seedClassificationRules();
}, 120_000);

afterAll(async () => { await ctx?.teardown(); });

const call = (method: 'GET' | 'POST', url: string, as: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${as}` }, ...(payload ? { payload } : {}) });

interface Recommendation { recommendationId: string; statusCode: string; calculatedClassificationCode: string | null; conferment: { awardId: string } | null }

describe('award recommendation and conferment', () => {
  it('the board recommends, a different delegated authority confers, and the conferment is immutable', async () => {
    const f = await createAwardFixture('CON1');
    await seedRatifiedResult(f, 'CON1A', 65, 20);
    const examBoardId = await createExamBoard();

    // A recommendation that differs from the calculation needs a discretion reason.
    expect((await call('POST', `/enrolments/${f.enrolmentId}/award-recommendations`, chairJwt, {
      awardTypeCode: 'standard', qualificationCode: 'BSc', classificationCode: 'first', examBoardId,
    })).statusCode).toBe(422);

    const rec = await call('POST', `/enrolments/${f.enrolmentId}/award-recommendations`, chairJwt, {
      awardTypeCode: 'standard', qualificationCode: 'BSc', classificationCode: 'upper-second', examBoardId,
    });
    expect(rec.statusCode).toBe(201);
    const recommendation = rec.json<Recommendation>();
    expect(recommendation).toMatchObject({ statusCode: 'recommended', calculatedClassificationCode: 'upper-second' });

    // No award until conferment, and only one open recommendation.
    expect((await call('GET', `/enrolments/${f.enrolmentId}/award`, chairJwt)).statusCode).toBe(404);
    expect((await call('POST', `/enrolments/${f.enrolmentId}/award-recommendations`, chairJwt, {
      awardTypeCode: 'standard', qualificationCode: 'BSc', classificationCode: 'upper-second', examBoardId,
    })).statusCode).toBe(409);

    // The recommender cannot confer.
    const chairAsConferrer = await ctx.makeJwt({ sub: 'board-chair-1', roles: ['conferment-authority'] });
    expect((await call('POST', `/award-recommendations/${recommendation.recommendationId}/conferment`, chairAsConferrer, {
      confermentDate: '2026-07-15', authorityRef: 'Senate 2026/07',
    })).statusCode).toBe(409);

    const conferred = await call('POST', `/award-recommendations/${recommendation.recommendationId}/conferment`, conferrerJwt, {
      confermentDate: '2026-07-15', authorityRef: 'Senate 2026/07',
    });
    expect(conferred.statusCode).toBe(201);
    const body = conferred.json<Recommendation>();
    expect(body.statusCode).toBe('conferred');
    const award = (await call('GET', `/enrolments/${f.enrolmentId}/award`, chairJwt)).json<{ awardId: string; classificationCode: string }>();
    expect(award).toMatchObject({ awardId: body.conferment!.awardId, classificationCode: 'upper-second' });
    expect((await call('GET', `/enrolments/${f.enrolmentId}`, jwt)).json<{ statusCode: string }>().statusCode).toBe('graduated');

    // Conferring again is refused, and the conferment row cannot be changed.
    expect((await call('POST', `/award-recommendations/${recommendation.recommendationId}/conferment`, conferrerJwt, {
      confermentDate: '2026-07-16', authorityRef: 'Senate 2026/07',
    })).statusCode).toBe(409);
    await expect(ctx.db.execute(sql`UPDATE award_conferment SET authority_ref = 'tampered' WHERE recommendation_id = ${recommendation.recommendationId}`))
      .rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) as unknown } });
  });

  it('records discretion when the board departs from the calculation', async () => {
    const f = await createAwardFixture('CON2');
    await seedRatifiedResult(f, 'CON2A', 59, 20);
    const examBoardId = await createExamBoard();
    const rec = (await call('POST', `/enrolments/${f.enrolmentId}/award-recommendations`, chairJwt, {
      awardTypeCode: 'standard', qualificationCode: 'BSc', classificationCode: 'upper-second', examBoardId,
      discretionReason: 'Borderline; profile and mitigation considered under regulation 12.4',
    })).json<Recommendation & { discretionReason: string }>();
    expect(rec).toMatchObject({ calculatedClassificationCode: 'lower-second', discretionReason: expect.stringContaining('regulation 12.4') as unknown });
  });

  it('records the calculation with the recommendation, and refuses conferment once the rules behind it change (D-35)', async () => {
    const f = await createAwardFixture('CON4');
    await seedRatifiedResult(f, 'CON4A', 66, 20);
    const examBoardId = await createExamBoard();
    const rec = (await call('POST', `/enrolments/${f.enrolmentId}/award-recommendations`, chairJwt, {
      awardTypeCode: 'standard', qualificationCode: 'BSc', classificationCode: 'upper-second', examBoardId,
    })).json<Recommendation>();

    const evidence = await call('GET', `/award-recommendations/${rec.recommendationId}/evidence`, chairJwt);
    expect(evidence.statusCode).toBe(200);
    const body = evidence.json<{ awardId: string | null; outcomeCount: number; totalCreditValue: number; ruleVersions: Array<{ ruleTypeCode: string; source: string; versionId: string | null }> }>();
    expect(body).toMatchObject({ awardId: null, outcomeCount: 1, totalCreditValue: 20 });
    expect(body.ruleVersions.find((v) => v.ruleTypeCode === 'classification-boundary')).toMatchObject({ source: 'tenant-default', versionId: expect.any(String) as string });
    expect(body.ruleVersions.find((v) => v.ruleTypeCode === 'classification-algorithm')).toMatchObject({ source: 'built-in-default', versionId: null });

    // The algorithm is now configured: the classification is the same, but not the rules it rests on.
    const adminJwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    expect((await call('POST', '/academic-rules', adminJwt, {
      ruleTypeCode: 'classification-algorithm', ruleKey: 'undergraduate', ruleValue: { algorithm: 'weighted-average' }, description: 'Configured explicitly',
    })).statusCode).toBe(201);
    const refused = await call('POST', `/award-recommendations/${rec.recommendationId}/conferment`, conferrerJwt, { confermentDate: '2026-07-15', authorityRef: 'Senate 2026/07' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toMatch(/recommend again/);
  });

  it('an aegrotat award must cite its policy authority', async () => {
    // Aegrotat: the student has some ratified results but could not complete.
    const f = await createAwardFixture('CON3');
    await seedRatifiedResult(f, 'CON3A', 55, 20);
    const examBoardId = await createExamBoard();
    expect((await call('POST', `/enrolments/${f.enrolmentId}/award-recommendations`, chairJwt, {
      awardTypeCode: 'aegrotat', qualificationCode: 'BSc', classificationCode: 'aegrotat', examBoardId,
    })).statusCode).toBe(422);
    const rec = await call('POST', `/enrolments/${f.enrolmentId}/award-recommendations`, chairJwt, {
      awardTypeCode: 'aegrotat', qualificationCode: 'BSc', classificationCode: 'aegrotat', examBoardId, authorityRef: 'Regulation 15 (aegrotat awards)',
    });
    expect(rec.statusCode).toBe(201);
    const conferred = await call('POST', `/award-recommendations/${rec.json<Recommendation>().recommendationId}/conferment`, conferrerJwt, {
      confermentDate: '2026-07-15', authorityRef: 'Senate 2026/07',
    });
    expect(conferred.statusCode).toBe(201);
  });
});

describe('reassessment plans', () => {
  async function decision(enrolmentId: string, decisionCode: string, locked: boolean, academicYear = '2025-26'): Promise<string> {
    const id = randomUUID();
    await ctx.db.execute(sql`
      INSERT INTO progression_decision (version_id, id, tenant_id, enrolment_id, academic_year, year_of_study, decision_code, calculated_decision_code, locked, actor_id, valid_from)
      VALUES (${randomUUID()}, ${id}, ${ctx.tenantId}, ${enrolmentId}, ${academicYear}, '1', ${decisionCode}, ${decisionCode}, ${locked}, 'board', now())`);
    return id;
  }

  it('follows only a ratified decision, numbers attempts, and keeps deferral as first-attempt treatment', async () => {
    const f = await createAwardFixture('REA1');
    const moduleRegistrationId = randomUUID();
    const unratified = await decision(f.enrolmentId, 'resit', false);
    expect((await call('POST', `/progression-decisions/${unratified}/reassessment-plans`, jwt, { planTypeCode: 'referral', moduleRegistrationId })).statusCode).toBe(409);

    const resit = await decision(f.enrolmentId, 'resit', true, '2026-27');
    expect((await call('POST', `/progression-decisions/${resit}/reassessment-plans`, jwt, { planTypeCode: 'repeat-stage' })).statusCode).toBe(422);
    expect((await call('POST', `/progression-decisions/${resit}/reassessment-plans`, jwt, { planTypeCode: 'referral' })).statusCode).toBe(422);

    const deferral = (await call('POST', `/progression-decisions/${resit}/reassessment-plans`, jwt, { planTypeCode: 'deferral', moduleRegistrationId, markCap: 40 })).json<{ attemptNumber: number; markCap: number | null }>();
    expect(deferral).toMatchObject({ attemptNumber: 2, markCap: null });
    const first = (await call('POST', `/progression-decisions/${resit}/reassessment-plans`, jwt, { planTypeCode: 'referral', moduleRegistrationId, markCap: 40, dueDate: '2026-08-15' })).json<{ reassessmentPlanId: string; attemptNumber: number; markCap: number }>();
    expect(first).toMatchObject({ attemptNumber: 2, markCap: 40 });
    // A third attempt is past the starter limit of two, the built-in default in test (SME-21, BL-181).
    const second = await call('POST', `/progression-decisions/${resit}/reassessment-plans`, jwt, { planTypeCode: 'additional-attempt', moduleRegistrationId });
    expect(second.statusCode).toBe(409);
    expect(second.json<{ detail: string }>().detail).toBe('Attempt limit reached: this would be attempt 3 of 2 allowed. The board decides what happens instead');

    // A dated plan is the registry's deadline (BL-583); completing it meets it.
    const planDeadline = async () => ((await ctx.db.execute(sql`SELECT status_code, deadline_type_code FROM case_deadline WHERE subject_id = ${first.reassessmentPlanId}::uuid`)) as unknown as Array<{ status_code: string; deadline_type_code: string }>)[0];
    expect(await planDeadline()).toEqual({ status_code: 'open', deadline_type_code: 'reassessment-due' });
    expect((await call('POST', `/reassessment-plans/${first.reassessmentPlanId}/closure`, jwt, { statusCode: 'completed', note: 'Passed at 45, capped 40' })).json<{ statusCode: string }>().statusCode).toBe('completed');
    expect((await planDeadline())!.status_code).toBe('met');
    expect((await call('POST', `/reassessment-plans/${first.reassessmentPlanId}/closure`, jwt, { statusCode: 'expired' })).statusCode).toBe(409);
    expect((await call('GET', `/enrolments/${f.enrolmentId}/reassessment-plans`, jwt)).json<unknown[]>()).toHaveLength(2);
  });

  it('ratifying a board creates the plans its resit decisions call for (D-12)', async () => {
    const f = await createAwardFixture('REA3');
    const moduleId = (await call('POST', '/modules', jwt, { code: 'REA3F', title: 'Failed Module', creditValue: 20 })).json<{ moduleId: string }>().moduleId;
    const academicPeriodId = (await call('POST', '/academic-periods', jwt, {
      academicYear: '2025-26', periodCode: 'REA3-SEM1', periodTypeCode: 'semester', startDate: '2025-09-22', endDate: '2026-01-16',
    })).json<{ academicPeriodId: string }>().academicPeriodId;
    const reassessment = await call('POST', '/academic-periods', jwt, {
      academicYear: '2025-26', periodCode: 'REA3-RESIT', periodTypeCode: 'reassessment', startDate: '2026-07-20', endDate: '2026-08-21',
    });
    expect(reassessment.statusCode).toBe(201);
    const moduleOfferingId = (await call('POST', '/module-offerings', jwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 })).json<{ moduleOfferingId: string }>().moduleOfferingId;
    const moduleRegistrationId = (await call('POST', '/module-registrations', jwt, { enrolmentId: f.enrolmentId, moduleOfferingId, registrationDate: '2025-10-01' })).json<{ moduleRegistrationId: string }>().moduleRegistrationId;
    const componentId = (await call('POST', `/module-offerings/${moduleOfferingId}/components`, jwt, { componentTypeCode: 'coursework', title: 'Coursework', weighting: 100 })).json<{ assessmentComponentId: string }>().assessmentComponentId;
    expect((await call('POST', `/module-registrations/${moduleRegistrationId}/marks`, jwt, { assessmentComponentId: componentId, rawMark: 22 })).statusCode).toBe(201);
    const resit = await decision(f.enrolmentId, 'resit', false);

    const boardId = (await call('POST', '/exam-boards', jwt, { boardTypeCode: 'award', academicYear: '2025-26', academicPeriodId })).json<{ examBoardId: string }>().examBoardId;
    await signoffBoard(boardId);
    await ratifyBoard(boardId);

    const plans = (await call('GET', `/enrolments/${f.enrolmentId}/reassessment-plans`, jwt)).json<Array<{ progressionDecisionId: string; planTypeCode: string; moduleRegistrationId: string; attemptNumber: number; markCap: number | null; dueDate: string | null }>>();
    expect(plans).toEqual([expect.objectContaining({
      progressionDecisionId: resit, planTypeCode: 'referral', moduleRegistrationId, attemptNumber: 2, markCap: 40, dueDate: '2026-08-21',
    })]);
  });

  it('ratifying a defer decision plans a deferral sitting for each deferred module, and nothing for the others (BL-435, N06-1)', async () => {
    const f = await createAwardFixture('REA5');
    const academicPeriodId = (await call('POST', '/academic-periods', jwt, {
      academicYear: '2025-26', periodCode: 'REA5-SEM1', periodTypeCode: 'semester', startDate: '2025-09-22', endDate: '2026-01-16',
    })).json<{ academicPeriodId: string }>().academicPeriodId;
    const registration = async (code: string, rawMark: number) => {
      const moduleId = (await call('POST', '/modules', jwt, { code, title: code, creditValue: 20 })).json<{ moduleId: string }>().moduleId;
      const moduleOfferingId = (await call('POST', '/module-offerings', jwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 })).json<{ moduleOfferingId: string }>().moduleOfferingId;
      const moduleRegistrationId = (await call('POST', '/module-registrations', jwt, { enrolmentId: f.enrolmentId, moduleOfferingId, registrationDate: '2025-10-01' })).json<{ moduleRegistrationId: string }>().moduleRegistrationId;
      const componentId = (await call('POST', `/module-offerings/${moduleOfferingId}/components`, jwt, { componentTypeCode: 'coursework', title: 'Coursework', weighting: 100 })).json<{ assessmentComponentId: string }>().assessmentComponentId;
      expect((await call('POST', `/module-registrations/${moduleRegistrationId}/marks`, jwt, { assessmentComponentId: componentId, rawMark })).statusCode).toBe(201);
      return moduleRegistrationId;
    };
    const deferredModule = await registration('REA5D', 0);
    await registration('REA5F', 22);
    // Approved EC: the module's result is deferred, not failed.
    await ctx.fixture(sql`UPDATE module_result SET result_code = 'deferred' WHERE module_registration_id = ${deferredModule}::uuid AND recorded_until IS NULL`);
    const defer = await decision(f.enrolmentId, 'defer', false);

    const boardId = (await call('POST', '/exam-boards', jwt, { boardTypeCode: 'award', academicYear: '2025-26', academicPeriodId })).json<{ examBoardId: string }>().examBoardId;
    await signoffBoard(boardId);
    await ratifyBoard(boardId);

    const plans = (await call('GET', `/enrolments/${f.enrolmentId}/reassessment-plans`, jwt)).json<Array<{ progressionDecisionId: string; planTypeCode: string; moduleRegistrationId: string; markCap: number | null }>>();
    expect(plans).toEqual([expect.objectContaining({ progressionDecisionId: defer, planTypeCode: 'deferral', moduleRegistrationId: deferredModule, markCap: null })]);
  });

  it("names a failed module's reassessment as the institution's regulations do (progression.reassessment.modulePlanType, SME-60)", async () => {
    const admin = await ctx.makeJwt({ sub: 'rea-settings-admin', roles: ['tenant-administrator'] });
    const setKind = (kind: string | null) => ctx.app.inject({ method: 'PATCH', url: '/api/v1/tenant/configuration', headers: { authorization: `Bearer ${admin}` }, payload: { progression: { reassessment: { modulePlanType: kind } } } });
    expect((await setKind('resit-without-attendance')).statusCode).toBe(200);
    try {
      const f = await createAwardFixture('REA4');
      const moduleId = (await call('POST', '/modules', jwt, { code: 'REA4F', title: 'Failed Module', creditValue: 20 })).json<{ moduleId: string }>().moduleId;
      const academicPeriodId = (await call('POST', '/academic-periods', jwt, {
        academicYear: '2025-26', periodCode: 'REA4-SEM1', periodTypeCode: 'semester', startDate: '2025-09-22', endDate: '2026-01-16',
      })).json<{ academicPeriodId: string }>().academicPeriodId;
      const moduleOfferingId = (await call('POST', '/module-offerings', jwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 })).json<{ moduleOfferingId: string }>().moduleOfferingId;
      const moduleRegistrationId = (await call('POST', '/module-registrations', jwt, { enrolmentId: f.enrolmentId, moduleOfferingId, registrationDate: '2025-10-01' })).json<{ moduleRegistrationId: string }>().moduleRegistrationId;
      const componentId = (await call('POST', `/module-offerings/${moduleOfferingId}/components`, jwt, { componentTypeCode: 'coursework', title: 'Coursework', weighting: 100 })).json<{ assessmentComponentId: string }>().assessmentComponentId;
      expect((await call('POST', `/module-registrations/${moduleRegistrationId}/marks`, jwt, { assessmentComponentId: componentId, rawMark: 22 })).statusCode).toBe(201);
      await decision(f.enrolmentId, 'resit', false);
      const boardId = (await call('POST', '/exam-boards', jwt, { boardTypeCode: 'award', academicYear: '2025-26', academicPeriodId })).json<{ examBoardId: string }>().examBoardId;
      await signoffBoard(boardId);
      await ratifyBoard(boardId);
      const plans = (await call('GET', `/enrolments/${f.enrolmentId}/reassessment-plans`, jwt)).json<Array<{ planTypeCode: string; moduleRegistrationId: string }>>();
      expect(plans).toEqual([expect.objectContaining({ planTypeCode: 'resit-without-attendance', moduleRegistrationId })]);
    } finally {
      await setKind(null);
    }
  });

  it('a repeat-year decision leads to a repeat stage', async () => {
    const f = await createAwardFixture('REA2');
    const repeat = await decision(f.enrolmentId, 'repeat-year', true);
    const plan = await call('POST', `/progression-decisions/${repeat}/reassessment-plans`, jwt, { planTypeCode: 'repeat-stage' });
    expect(plan.statusCode).toBe(201);
    expect(plan.json<{ attemptNumber: number }>().attemptNumber).toBe(2);
  });
});

// ── fixtures (as in awards.int.test.ts) ────────────────────────────────────

interface AwardFixture { personId: string; enrolmentId: string }

async function createAwardFixture(code: string): Promise<AwardFixture> {
  const student = await call('POST', '/students', jwt, { legalFirstName: code, legalFamilyName: 'Graduate' });
  const personId = student.json<{ personId: string }>().personId;
  const enrolment = await call('POST', '/enrolments', jwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22' });
  expect(enrolment.statusCode).toBe(201);
  return { personId, enrolmentId: enrolment.json<{ enrolmentId: string }>().enrolmentId };
}

async function seedRatifiedResult(fixture: AwardFixture, moduleCode: string, mark: number, creditValue: number): Promise<void> {
  const moduleId = (await call('POST', '/modules', jwt, { code: moduleCode, title: `${moduleCode} Module`, creditValue })).json<{ moduleId: string }>().moduleId;
  const academicPeriodId = (await call('POST', '/academic-periods', jwt, {
    academicYear: '2025-26', periodCode: `${moduleCode}-SEM1`, periodTypeCode: 'semester', startDate: '2025-09-22', endDate: '2026-01-16',
  })).json<{ academicPeriodId: string }>().academicPeriodId;
  const moduleOfferingId = (await call('POST', '/module-offerings', jwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 }))
    .json<{ moduleOfferingId: string }>().moduleOfferingId;
  const moduleRegistrationId = (await call('POST', '/module-registrations', jwt, { enrolmentId: fixture.enrolmentId, moduleOfferingId, registrationDate: '2025-10-01' }))
    .json<{ moduleRegistrationId: string }>().moduleRegistrationId;
  const assessmentComponentId = (await call('POST', `/module-offerings/${moduleOfferingId}/components`, jwt, { componentTypeCode: 'coursework', title: 'Coursework', weighting: 100 }))
    .json<{ assessmentComponentId: string }>().assessmentComponentId;
  expect((await call('POST', `/module-registrations/${moduleRegistrationId}/marks`, jwt, { assessmentComponentId, rawMark: mark })).statusCode).toBe(201);
  const boardId = await createExamBoard(academicPeriodId);
  await signoffBoard(boardId);
  await ratifyBoard(boardId);
}

async function createExamBoard(academicPeriodId?: string): Promise<string> {
  const res = await call('POST', '/exam-boards', jwt, { boardTypeCode: 'award', academicYear: '2025-26', ...(academicPeriodId ? { academicPeriodId } : {}) });
  expect(res.statusCode).toBe(201);
  const examBoardId = res.json<{ examBoardId: string }>().examBoardId;
  if (!academicPeriodId) { await signoffBoard(examBoardId); await ratifyBoard(examBoardId); }
  return examBoardId;
}

async function signoffBoard(examBoardId: string): Promise<void> {
  expect((await call('POST', `/exam-boards/${examBoardId}/external-examiner-signoff`, chairJwt, { commentary: 'Ready' })).statusCode).toBe(201);
}

async function ratifyBoard(examBoardId: string): Promise<void> {
  expect((await ratifyThroughDecision(ctx, chairJwt, examBoardId)).statusCode).toBe(204);
}

async function seedClassificationRules(): Promise<void> {
  const adminJwt = await ctx.makeJwt({ roles: ['tenant-administrator'] });
  await call('POST', '/academic-rules', adminJwt, {
    ruleTypeCode: 'classification-boundary', ruleKey: 'undergraduate',
    ruleValue: { boundaries: [{ code: 'first', minimumMark: 70 }, { code: 'upper-second', minimumMark: 60 }, { code: 'lower-second', minimumMark: 50 }, { code: 'third', minimumMark: 40 }] },
    description: 'Standard UK HE classification boundaries',
  });
}

describe('who may confer (BL-279)', () => {
  it('only the conferment authority confers: registry and the PGR director get 403 on both conferment routes (SME-23, BL-545)', async () => {
    const registry = await ctx.makeJwt({ sub: 'registry-no-confer', roles: ['registry-administrator'] });
    const director = await ctx.makeJwt({ sub: 'director-no-confer', roles: ['pgr-director'] });
    for (const as of [registry, director]) {
      expect((await call('POST', `/award-recommendations/${randomUUID()}/conferment`, as, { confermentDate: '2026-07-15', authorityRef: 'Senate 2026/07' })).statusCode).toBe(403);
      expect((await call('POST', `/pgr/completions/${randomUUID()}/award`, as, { qualificationCode: 'PhD', awardDate: '2026-07-15', authorityRef: 'Senate 2026/07' })).statusCode).toBe(403);
    }
  });

  it('a tenant administrator may not; a conferment authority may', async () => {
    const missing = '00000000-0000-4000-8000-000000000279';
    const tenantAdmin = await ctx.makeJwt({ roles: ['tenant-administrator'] });
    expect((await call('POST', `/award-recommendations/${missing}/conferment`, tenantAdmin, { confermentDate: '2026-07-15', authorityRef: 'Senate 2026/07' })).statusCode).toBe(403);
    const authority = await ctx.makeJwt({ sub: 'senate-delegate-2', roles: ['conferment-authority'] });
    // Past the permission check: the recommendation does not exist.
    expect((await call('POST', `/award-recommendations/${missing}/conferment`, authority, { confermentDate: '2026-07-15', authorityRef: 'Senate 2026/07' })).statusCode).toBe(404);
  });
});


/**
 * BL-180 (SME-59): the resit cap comes from the programme's rule; with none,
 * production creates no plan and lists the student for the board, never a
 * guessed 40; demo and test use the pass mark; a cap below the pass mark is
 * refused; a repeated stage has its own cap rule.
 */
describe('reassessment caps at ratification (BL-180, SME-59)', () => {
  let admin: string;
  let registry: string;
  beforeAll(async () => {
    admin = await ctx.makeJwt({ sub: 'cap-admin', roles: ['tenant-administrator'] });
    registry = await ctx.makeJwt({ sub: 'cap-registry', roles: ['registry-administrator'] });
  });

  const rule = (programmeId: string, ruleTypeCode: string, ruleValue: Record<string, unknown>, ruleKey = 'default') =>
    call('POST', '/academic-rules', admin, { programmeId, ruleTypeCode, ruleKey, ruleValue, validFrom: '2020-01-01T00:00:00.000Z' });

  /** A student on their own programme with a failed module and a `decisionCode` decision, on a ratified board. */
  async function ratified(code: string, decisionCode: 'resit' | 'repeat-year', withRules: (programmeId: string) => Promise<void>) {
    const programmeId = (await call('POST', '/programmes', jwt, { code, title: `${code} Programme`, fheqLevel: 7, creditTotal: 180 })).json<{ programmeId: string }>().programmeId;
    await withRules(programmeId);
    const personId = (await call('POST', '/students', jwt, { legalFirstName: code, legalFamilyName: 'Capped' })).json<{ personId: string }>().personId;
    const enrolmentId = (await call('POST', '/enrolments', jwt, { personId, programmeId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22' })).json<{ enrolmentId: string }>().enrolmentId;
    const moduleId = (await call('POST', '/modules', jwt, { code: `${code}F`, title: 'Failed Module', creditValue: 20 })).json<{ moduleId: string }>().moduleId;
    const academicPeriodId = (await call('POST', '/academic-periods', jwt, {
      academicYear: '2025-26', periodCode: `${code}-SEM1`, periodTypeCode: 'semester', startDate: '2025-09-22', endDate: '2026-01-16',
    })).json<{ academicPeriodId: string }>().academicPeriodId;
    const moduleOfferingId = (await call('POST', '/module-offerings', jwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 100 })).json<{ moduleOfferingId: string }>().moduleOfferingId;
    const moduleRegistrationId = (await call('POST', '/module-registrations', jwt, { enrolmentId, moduleOfferingId, registrationDate: '2025-10-01' })).json<{ moduleRegistrationId: string }>().moduleRegistrationId;
    const componentId = (await call('POST', `/module-offerings/${moduleOfferingId}/components`, jwt, { componentTypeCode: 'coursework', title: 'Coursework', weighting: 100 })).json<{ assessmentComponentId: string }>().assessmentComponentId;
    expect((await call('POST', `/module-registrations/${moduleRegistrationId}/marks`, jwt, { assessmentComponentId: componentId, rawMark: 22 })).statusCode).toBe(201);
    const decisionId = randomUUID();
    await ctx.db.execute(sql`
      INSERT INTO progression_decision (version_id, id, tenant_id, enrolment_id, academic_year, year_of_study, decision_code, calculated_decision_code, locked, actor_id, valid_from)
      VALUES (${randomUUID()}, ${decisionId}, ${ctx.tenantId}, ${enrolmentId}, '2025-26', '1', ${decisionCode}, ${decisionCode}, false, 'board', now())`);
    const boardId = (await call('POST', '/exam-boards', jwt, { boardTypeCode: 'award', academicYear: '2025-26', academicPeriodId })).json<{ examBoardId: string }>().examBoardId;
    await signoffBoard(boardId);
    await ratifyBoard(boardId);
    const plans = (await call('GET', `/enrolments/${enrolmentId}/reassessment-plans`, jwt)).json<Array<{ planTypeCode: string; markCap: number | null }>>();
    const exceptions = async () => (await call('GET', `/exam-boards/${boardId}/reassessment-exceptions`, chairJwt)).json<Array<{ progressionDecisionId: string; ruleTypeCode: string; ruleSet: boolean; reason: string }>>();
    return { programmeId, enrolmentId, moduleRegistrationId, decisionId, boardId, plans, exceptions };
  }

  /** As a real institution: built-in defaults refused (restored to the test default afterwards). */
  async function asProduction<T>(f: () => Promise<T>): Promise<T> {
    expect((await call('PATCH', '/tenant/configuration', admin, { rules: { builtInDefaults: 'refuse' } })).statusCode).toBe(200);
    try { return await f(); } finally {
      await ctx.db.execute(sql`UPDATE tenant SET configuration = jsonb_set(configuration, '{rules}', '{"builtInDefaults":"allow","changeApproval":"none"}') WHERE id = ${ctx.tenantId}::uuid`);
    }
  }

  it('in production with no resit cap rule, creates no plan and lists the student until a plan exists', async () => {
    await asProduction(async () => {
      const r = await ratified('CAP1', 'resit', async (programmeId) => {
        expect((await rule(programmeId, 'pass-mark', { mark: 50 }, 'undergraduate-default')).statusCode).toBe(201);
      });
      expect(r.plans).toEqual([]);
      expect(await r.exceptions()).toEqual([expect.objectContaining({ progressionDecisionId: r.decisionId, ruleTypeCode: 'resit-mark-cap', ruleSet: false, reason: 'Resit mark cap not set for CAP1 Programme' })]);
      // Setting the rule does not hide the student: they stay listed until registry creates the plan.
      const set = await rule(r.programmeId, 'resit-mark-cap', { cap: 50 });
      expect(set.statusCode, set.body).toBe(201);
      // The attempt limit is needed too (SME-21, BL-181), and a plan is refused until it is set.
      expect(await r.exceptions()).toEqual([expect.objectContaining({ ruleTypeCode: 'reassessment-attempt-limit', ruleSet: false, limitReached: false, reason: 'Attempt limit not set for CAP1 Programme' })]);
      expect((await call('POST', `/progression-decisions/${r.decisionId}/reassessment-plans`, registry, { planTypeCode: 'referral', moduleRegistrationId: r.moduleRegistrationId, markCap: 50 })).statusCode).toBe(409);
      expect((await rule(r.programmeId, 'reassessment-attempt-limit', { attempts: 2 })).statusCode).toBe(201);
      expect(await r.exceptions()).toEqual([expect.objectContaining({ ruleSet: true, moduleRegistrationId: r.moduleRegistrationId, moduleCode: 'CAP1F' })]);
      expect((await call('POST', `/progression-decisions/${r.decisionId}/reassessment-plans`, registry, { planTypeCode: 'referral', moduleRegistrationId: r.moduleRegistrationId, markCap: 50 })).statusCode).toBe(201);
      expect(await r.exceptions()).toEqual([]);
    });
    // Only those who ratify see names (not external examiners).
    expect((await call('GET', `/exam-boards/${randomUUID()}/reassessment-exceptions`, await ctx.makeJwt({ roles: ['external-examiner'] }))).statusCode).toBe(403);
  });

  it('a mark the result cannot be calculated for is refused with the reason, and not kept (BL-269 clean-up)', async () => {
    await asProduction(async () => {
      const programmeId = (await call('POST', '/programmes', jwt, { code: 'CAP0', title: 'CAP0 Programme', fheqLevel: 6, creditTotal: 360 })).json<{ programmeId: string }>().programmeId;
      const personId = (await call('POST', '/students', jwt, { legalFirstName: 'CAP0', legalFamilyName: 'Unruled' })).json<{ personId: string }>().personId;
      const enrolmentId = (await call('POST', '/enrolments', jwt, { personId, programmeId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-22' })).json<{ enrolmentId: string }>().enrolmentId;
      const moduleId = (await call('POST', '/modules', jwt, { code: 'CAP0M', title: 'Unruled', creditValue: 20 })).json<{ moduleId: string }>().moduleId;
      const academicPeriodId = (await call('POST', '/academic-periods', jwt, { academicYear: '2025-26', periodCode: 'CAP0-SEM1', periodTypeCode: 'semester', startDate: '2025-09-22', endDate: '2026-01-16' })).json<{ academicPeriodId: string }>().academicPeriodId;
      const moduleOfferingId = (await call('POST', '/module-offerings', jwt, { moduleId, academicPeriodId, deliveryModeCode: 'in-person', capacity: 10 })).json<{ moduleOfferingId: string }>().moduleOfferingId;
      const moduleRegistrationId = (await call('POST', '/module-registrations', jwt, { enrolmentId, moduleOfferingId, registrationDate: '2025-10-01' })).json<{ moduleRegistrationId: string }>().moduleRegistrationId;
      const componentId = (await call('POST', `/module-offerings/${moduleOfferingId}/components`, jwt, { componentTypeCode: 'coursework', title: 'Coursework', weighting: 100 })).json<{ assessmentComponentId: string }>().assessmentComponentId;
      // No pass mark is set for this programme and built-in rules are refused: the result cannot be worked out.
      const res = await call('POST', `/module-registrations/${moduleRegistrationId}/marks`, jwt, { assessmentComponentId: componentId, rawMark: 55 });
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json<{ detail: string }>().detail).toMatch(/pass-mark/);
      const [{ n }] = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM mark WHERE module_registration_id = ${moduleRegistrationId}::uuid`) as unknown as Array<{ n: number }>;
      expect(n).toBe(0);
    });
  });

  it('in demo and test with no rule, caps a resit at the programme’s pass mark, not 40', async () => {
    const r = await ratified('CAP2', 'resit', async (programmeId) => {
      expect((await rule(programmeId, 'pass-mark', { mark: 50 }, 'undergraduate-default')).statusCode).toBe(201);
    });
    expect(r.plans).toEqual([expect.objectContaining({ planTypeCode: 'referral', markCap: 50 })]);
    expect(await r.exceptions()).toEqual([]);
  });

  it('refuses a resit cap below the pass mark in force, and a malformed cap', async () => {
    const programmeId = (await call('POST', '/programmes', jwt, { code: 'CAP3', title: 'CAP3 Programme', fheqLevel: 7, creditTotal: 180 })).json<{ programmeId: string }>().programmeId;
    expect((await rule(programmeId, 'pass-mark', { mark: 50 }, 'undergraduate-default')).statusCode).toBe(201);
    const low = await rule(programmeId, 'resit-mark-cap', { cap: 40 });
    expect(low.statusCode).toBe(422);
    expect(low.json<{ detail: string }>().detail).toMatch(/below the pass mark of 50/);
    expect((await rule(programmeId, 'resit-mark-cap', { cap: 'forty' })).statusCode).toBe(422);
    expect((await rule(programmeId, 'repeat-stage-mark-cap', { cap: 120 })).statusCode).toBe(422);
    expect((await rule(programmeId, 'resit-mark-cap', { cap: 50 })).statusCode).toBe(201);
  });

  it('a plan past the attempt or repeat limit is not created; the board sees why, and a manual plan is refused (BL-181, SME-21)', async () => {
    await asProduction(async () => {
      const once = await ratified('LIM1', 'resit', async (programmeId) => {
        expect((await rule(programmeId, 'pass-mark', { mark: 40 }, 'undergraduate-default')).statusCode).toBe(201);
        expect((await rule(programmeId, 'resit-mark-cap', { cap: 40 })).statusCode).toBe(201);
        expect((await rule(programmeId, 'reassessment-attempt-limit', { attempts: 1 })).statusCode).toBe(201);
      });
      expect(once.plans).toEqual([]);
      expect(await once.exceptions()).toEqual([expect.objectContaining({
        progressionDecisionId: once.decisionId, moduleCode: 'LIM1F', ruleTypeCode: 'reassessment-attempt-limit', ruleSet: false, limitReached: true,
        reason: 'Attempt limit reached: this would be attempt 2 of 1 allowed. The board decides what happens instead',
      })]);
      const manual = await call('POST', `/progression-decisions/${once.decisionId}/reassessment-plans`, registry, { planTypeCode: 'referral', moduleRegistrationId: once.moduleRegistrationId, markCap: 40 });
      expect(manual.statusCode).toBe(409);
      expect(manual.json<{ detail: string }>().detail).toMatch(/Attempt limit reached/);

      const twice = await ratified('LIM2', 'resit', async (programmeId) => {
        expect((await rule(programmeId, 'pass-mark', { mark: 40 }, 'undergraduate-default')).statusCode).toBe(201);
        expect((await rule(programmeId, 'resit-mark-cap', { cap: 40 })).statusCode).toBe(201);
        expect((await rule(programmeId, 'reassessment-attempt-limit', { attempts: 2 })).statusCode).toBe(201);
      });
      expect(twice.plans).toEqual([expect.objectContaining({ planTypeCode: 'referral', markCap: 40 })]);
      expect(await twice.exceptions()).toEqual([]);

      const noRepeat = await ratified('LIM3', 'repeat-year', async (programmeId) => {
        expect((await rule(programmeId, 'pass-mark', { mark: 40 }, 'undergraduate-default')).statusCode).toBe(201);
        expect((await rule(programmeId, 'repeat-stage-mark-cap', { cap: null })).statusCode).toBe(201);
        expect((await rule(programmeId, 'repeat-stage-limit', { repeats: 0 })).statusCode).toBe(201);
      });
      expect(noRepeat.plans).toEqual([]);
      expect(await noRepeat.exceptions()).toEqual([expect.objectContaining({
        moduleRegistrationId: null, ruleTypeCode: 'repeat-stage-limit', limitReached: true,
        reason: 'Repeat limit reached: this would be repeat 1 of 0 allowed. The board decides what happens instead',
      })]);
      expect((await call('POST', `/progression-decisions/${noRepeat.decisionId}/reassessment-plans`, registry, { planTypeCode: 'repeat-stage' })).statusCode).toBe(409);
    });
  });

  it('refuses a malformed attempt or repeat limit', async () => {
    const programmeId = (await call('POST', '/programmes', jwt, { code: 'LIM4', title: 'LIM4 Programme', fheqLevel: 6, creditTotal: 360 })).json<{ programmeId: string }>().programmeId;
    expect((await rule(programmeId, 'reassessment-attempt-limit', { attempts: 0 })).statusCode).toBe(422);
    expect((await rule(programmeId, 'reassessment-attempt-limit', { attempts: 1.5 })).statusCode).toBe(422);
    expect((await rule(programmeId, 'repeat-stage-limit', { repeats: -1 })).statusCode).toBe(422);
    expect((await rule(programmeId, 'repeat-stage-limit', { repeats: 1 })).statusCode).toBe(201);
  });

  it('a repeated stage takes its own cap rule: uncapped by decision, or listed in production when unset', async () => {
    const uncapped = await ratified('CAP4', 'repeat-year', async (programmeId) => {
      expect((await rule(programmeId, 'repeat-stage-mark-cap', { cap: null })).statusCode).toBe(201);
      expect((await rule(programmeId, 'resit-mark-cap', { cap: 40 })).statusCode).toBe(201);
    });
    expect(uncapped.plans).toEqual([expect.objectContaining({ planTypeCode: 'repeat-stage', markCap: null })]);
    await asProduction(async () => {
      const unset = await ratified('CAP5', 'repeat-year', async (programmeId) => {
        expect((await rule(programmeId, 'pass-mark', { mark: 40 }, 'undergraduate-default')).statusCode).toBe(201);
        expect((await rule(programmeId, 'resit-mark-cap', { cap: 40 })).statusCode).toBe(201);
      });
      expect(unset.plans).toEqual([]);
      expect(await unset.exceptions()).toEqual([expect.objectContaining({ ruleTypeCode: 'repeat-stage-mark-cap', reason: 'Repeat-stage mark cap not set for CAP5 Programme' })]);
    });
  });
});
