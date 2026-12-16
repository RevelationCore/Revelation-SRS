import { academicPeriods, reassessmentPlans, type withTenantContext } from '@revelation-srs/db';
import { and, eq, inArray, ne } from 'drizzle-orm';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;
type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** The plan types a failed module can get at ratification (setting progression.reassessment.modulePlanType, SME-60). */
export type ModulePlanType = 'referral' | 'resit-without-attendance';
/**
 * A student's reassessment caps from their programme's rules (SME-59).
 * `undefined`: the rule is not set and no built-in default may be used, so
 * no plan is created and the board lists the student; `null` on a repeat
 * stage: uncapped by decision.
 */
export interface ReassessmentCaps { resit: number | undefined; repeatStage: number | null | undefined }

const FAILED = ['fail', 'resit-required'];

export interface RatifiedDecision { progressionDecisionId: string; enrolmentId: string; decisionCode: string; academicYear: string }
export interface RatifiedResult { moduleRegistrationId: string; enrolmentId: string; resultCode: string }

/**
 * Creates the reassessment plans a board's ratified progression decisions
 * call for (BP-06-002; D-12), inside the ratification transaction so
 * ratifying and planning succeed or fail together.
 *
 * A resit decision gets one plan per failed module (`referral` by default;
 * a deferred result gets `deferral`, uncapped). A defer decision gets a
 * `deferral` plan for each deferred module, and nothing for the rest: the
 * board decides those once the deferred results are in (BL-435, N06-1). A
 * repeat-year decision gets
 * one `repeat-stage` plan. The due date and period come from the year's
 * reassessment period when the calendar has one; otherwise they are left
 * empty for staff to set. A decision and module that already have a live
 * plan get no second one, so repeating ratification is safe. Staff change a
 * plan by cancelling it and creating a replacement.
 */
export async function planReassessmentsAtRatification(tx: Tx, tenantId: string, input: {
  decisions: RatifiedDecision[];
  results: RatifiedResult[];
  capsFor: (enrolmentId: string) => ReassessmentCaps;
  /** The kind of reassessment a failed module gets (the institution's setting, SME-60). */
  modulePlanType: ModulePlanType;
  actorId: string;
}): Promise<number> {
  const decisions = input.decisions.filter((d) => ['resit', 'repeat-year', 'defer'].includes(d.decisionCode));
  if (decisions.length === 0) return 0;

  const existing = await tx.select({ decision: reassessmentPlans.progressionDecisionId, module: reassessmentPlans.moduleRegistrationId })
    .from(reassessmentPlans).where(and(
      eq(reassessmentPlans.tenantId, tenantId as Uuid),
      inArray(reassessmentPlans.progressionDecisionId, decisions.map((d) => d.progressionDecisionId as Uuid)),
      ne(reassessmentPlans.statusCode, 'cancelled'),
    ));
  const has = (decision: string, module: string | null) => existing.some((e) => e.decision === decision && (e.module ?? null) === module);

  // Attempt numbering follows createPlan: a deferral keeps first-attempt treatment and does not count.
  const prior = await tx.select({ enrolment: reassessmentPlans.enrolmentId, module: reassessmentPlans.moduleRegistrationId, attempt: reassessmentPlans.attemptNumber, type: reassessmentPlans.planTypeCode })
    .from(reassessmentPlans).where(and(
      eq(reassessmentPlans.tenantId, tenantId as Uuid),
      inArray(reassessmentPlans.enrolmentId, [...new Set(decisions.map((d) => d.enrolmentId as Uuid))]),
    ));
  const used = (enrolment: string, module: string | null) => prior
    .filter((p) => p.enrolment === enrolment && (module === null || p.module === module) && p.type !== 'deferral')
    .reduce((max, p) => Math.max(max, p.attempt), 1);

  const years = [...new Set(decisions.map((d) => d.academicYear))];
  const periods = await tx.select().from(academicPeriods).where(and(
    eq(academicPeriods.tenantId, tenantId as Uuid), inArray(academicPeriods.academicYear, years), eq(academicPeriods.periodTypeCode, 'reassessment'),
  ));

  const rows: Array<typeof reassessmentPlans.$inferInsert> = [];
  for (const d of decisions) {
    const period = periods.find((p) => p.academicYear === d.academicYear) ?? null;
    const timing = { academicPeriodId: (period?.id ?? null) as Uuid | null, dueDate: period?.endDate ?? null };
    const base = { tenantId: tenantId as Uuid, enrolmentId: d.enrolmentId as Uuid, progressionDecisionId: d.progressionDecisionId as Uuid, createdBy: input.actorId, ...timing };
    const caps = input.capsFor(d.enrolmentId);
    if (d.decisionCode === 'repeat-year') {
      // SME-59: the repeated stage has its own cap; not set in production, no plan (listed for the board).
      if (caps.repeatStage !== undefined && !has(d.progressionDecisionId, null)) {
        rows.push({ ...base, planTypeCode: 'repeat-stage', attemptNumber: used(d.enrolmentId, null) + 1, markCap: caps.repeatStage });
      }
      continue;
    }
    for (const r of input.results.filter((x) => x.enrolmentId === d.enrolmentId)) {
      if (has(d.progressionDecisionId, r.moduleRegistrationId)) continue;
      if (d.decisionCode === 'defer' && r.resultCode !== 'deferred') continue;
      if (r.resultCode === 'deferred') {
        rows.push({ ...base, planTypeCode: 'deferral', moduleRegistrationId: r.moduleRegistrationId, attemptNumber: Math.max(2, used(d.enrolmentId, r.moduleRegistrationId)), markCap: null });
      } else if (FAILED.includes(r.resultCode) && caps.resit !== undefined) {
        // SME-59: no resit cap rule in production, no plan (listed for the board), never a guessed cap.
        rows.push({ ...base, planTypeCode: input.modulePlanType, moduleRegistrationId: r.moduleRegistrationId, attemptNumber: used(d.enrolmentId, r.moduleRegistrationId) + 1, markCap: caps.resit });
      }
    }
  }
  if (rows.length > 0) await tx.insert(reassessmentPlans).values(rows);
  return rows.length;
}
