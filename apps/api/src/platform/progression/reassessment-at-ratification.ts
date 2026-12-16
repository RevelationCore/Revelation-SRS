import { academicPeriods, reassessmentPlans, type withTenantContext } from '@revelation-srs/db';
import { and, eq, inArray } from 'drizzle-orm';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;
type Tx = Parameters<Parameters<typeof withTenantContext>[2]>[0];

/** The plan types a failed module can get at ratification (setting progression.reassessment.modulePlanType, SME-60). */
export type ModulePlanType = 'referral' | 'resit-without-attendance';
/**
 * A student's reassessment rules from their programme (SME-59, SME-21).
 * `undefined`: the rule is not set and no built-in default may be used, so
 * no plan is created and the board lists the student; `null` on a repeat
 * stage cap: uncapped by decision.
 */
export interface ReassessmentCaps {
  resit: number | undefined;
  repeatStage: number | null | undefined;
  /** Attempts a module allows in total, the first included; deferrals do not count (BL-181). */
  attempts?: number | undefined;
  /** Times a stage may be repeated (BL-181). */
  repeats?: number | undefined;
}

const FAILED = ['fail', 'resit-required'];

export interface RatifiedDecision { progressionDecisionId: string; enrolmentId: string; decisionCode: string; academicYear: string }
export interface RatifiedResult { moduleRegistrationId: string; enrolmentId: string; resultCode: string }
export interface PriorPlan { enrolment: string; module: string | null; attempt: number; type: string; status: string }

export type ReassessmentRuleType = 'resit-mark-cap' | 'repeat-stage-mark-cap' | 'reassessment-attempt-limit' | 'repeat-stage-limit';

/** Why a ratified decision has no plan for a module (or the stage): a rule is not set, or the limit is reached. */
export interface ReassessmentGap {
  ruleTypeCode: ReassessmentRuleType;
  /** The rule is set but the plan would go past it: the board decides (D-12). */
  limitReached: boolean;
  /** The attempt (or repeat) the plan would have been, and the limit, when the limit is reached. */
  attempt?: number;
  limit?: number;
}

/** What one ratified decision calls for, per module or for the stage: a plan, or a gap for the board. */
export interface ReassessmentCall {
  decision: RatifiedDecision;
  moduleRegistrationId: string | null;
  plan?: { planTypeCode: string; attemptNumber: number; markCap: number | null };
  gap?: ReassessmentGap;
}

/**
 * The plans a set of ratified decisions call for (BP-06-002; D-12), and the
 * gaps where one cannot be made. Shared by ratification (which inserts the
 * plans) and the board's exception list (which shows the gaps), so the two
 * never disagree.
 *
 * A resit decision calls for one plan per failed module (`referral` by
 * default; a deferred result gets `deferral`, uncapped and not counted as an
 * attempt). A defer decision calls for a `deferral` plan for each deferred
 * module only (BL-435). A repeat-year decision calls for one `repeat-stage`
 * plan. SME-59 and SME-21: with the cap or the limit not set in production,
 * or a plan past the limit, there is a gap instead of a plan, never a guess.
 */
export function reassessmentCalls(input: {
  decisions: RatifiedDecision[];
  results: RatifiedResult[];
  capsFor: (enrolmentId: string) => ReassessmentCaps;
  modulePlanType: ModulePlanType;
  prior: PriorPlan[];
}): ReassessmentCall[] {
  // Attempt numbering follows createPlan: a deferral keeps first-attempt treatment and does not count.
  const used = (enrolment: string, module: string) => input.prior
    .filter((p) => p.enrolment === enrolment && p.module === module && p.type !== 'deferral')
    .reduce((max, p) => Math.max(max, p.attempt), 1);
  const repeatsSoFar = (enrolment: string) => input.prior.filter((p) => p.enrolment === enrolment && p.type === 'repeat-stage' && p.status !== 'cancelled').length;

  const calls: ReassessmentCall[] = [];
  for (const d of input.decisions.filter((x) => ['resit', 'repeat-year', 'defer'].includes(x.decisionCode))) {
    const caps = input.capsFor(d.enrolmentId);
    if (d.decisionCode === 'repeat-year') {
      const repeat = repeatsSoFar(d.enrolmentId) + 1;
      const gap: ReassessmentGap | undefined = caps.repeatStage === undefined ? { ruleTypeCode: 'repeat-stage-mark-cap', limitReached: false }
        : caps.repeats === undefined ? { ruleTypeCode: 'repeat-stage-limit', limitReached: false }
          : repeat > caps.repeats ? { ruleTypeCode: 'repeat-stage-limit', limitReached: true, attempt: repeat, limit: caps.repeats }
            : undefined;
      calls.push(gap ? { decision: d, moduleRegistrationId: null, gap }
        : { decision: d, moduleRegistrationId: null, plan: { planTypeCode: 'repeat-stage', attemptNumber: usedStage(input.prior, d.enrolmentId) + 1, markCap: caps.repeatStage as number | null } });
      continue;
    }
    for (const r of input.results.filter((x) => x.enrolmentId === d.enrolmentId)) {
      if (d.decisionCode === 'defer' && r.resultCode !== 'deferred') continue;
      if (r.resultCode === 'deferred') {
        calls.push({ decision: d, moduleRegistrationId: r.moduleRegistrationId, plan: { planTypeCode: 'deferral', attemptNumber: Math.max(2, used(d.enrolmentId, r.moduleRegistrationId)), markCap: null } });
        continue;
      }
      if (!FAILED.includes(r.resultCode)) continue;
      const attempt = used(d.enrolmentId, r.moduleRegistrationId) + 1;
      const gap: ReassessmentGap | undefined = caps.resit === undefined ? { ruleTypeCode: 'resit-mark-cap', limitReached: false }
        : caps.attempts === undefined ? { ruleTypeCode: 'reassessment-attempt-limit', limitReached: false }
          : attempt > caps.attempts ? { ruleTypeCode: 'reassessment-attempt-limit', limitReached: true, attempt, limit: caps.attempts }
            : undefined;
      calls.push(gap ? { decision: d, moduleRegistrationId: r.moduleRegistrationId, gap }
        : { decision: d, moduleRegistrationId: r.moduleRegistrationId, plan: { planTypeCode: input.modulePlanType, attemptNumber: attempt, markCap: caps.resit as number } });
    }
  }
  return calls;
}

/** The stage attempt number a repeat-stage plan continues from (any plan of the enrolment, deferrals excluded). */
function usedStage(prior: PriorPlan[], enrolment: string): number {
  return prior.filter((p) => p.enrolment === enrolment && p.type !== 'deferral').reduce((max, p) => Math.max(max, p.attempt), 1);
}

/** Every plan the enrolments already have, cancelled ones included (attempt numbering counts them). */
export async function priorPlans(tx: Tx, tenantId: string, enrolmentIds: string[]): Promise<Array<PriorPlan & { decision: string | null }>> {
  if (enrolmentIds.length === 0) return [];
  const rows = await tx.select({
    enrolment: reassessmentPlans.enrolmentId, module: reassessmentPlans.moduleRegistrationId, attempt: reassessmentPlans.attemptNumber,
    type: reassessmentPlans.planTypeCode, status: reassessmentPlans.statusCode, decision: reassessmentPlans.progressionDecisionId,
  }).from(reassessmentPlans).where(and(
    eq(reassessmentPlans.tenantId, tenantId as Uuid),
    inArray(reassessmentPlans.enrolmentId, [...new Set(enrolmentIds)] as Uuid[]),
  ));
  return rows.map((r) => ({ ...r, module: r.module ?? null, decision: r.decision ?? null }));
}

/** Whether a decision already has a live plan for the module (or the stage, when null). */
export function hasLivePlan(prior: Array<PriorPlan & { decision: string | null }>, decision: string, module: string | null): boolean {
  return prior.some((p) => p.decision === decision && p.module === module && p.status !== 'cancelled');
}

/**
 * Creates the reassessment plans a board's ratified progression decisions
 * call for (reassessmentCalls), inside the ratification transaction so
 * ratifying and planning succeed or fail together. The due date and period
 * come from the year's reassessment period when the calendar has one;
 * otherwise they are left empty for staff to set. A decision and module that
 * already have a live plan get no second one, so repeating ratification is
 * safe. Staff change a plan by cancelling it and creating a replacement.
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

  const prior = await priorPlans(tx, tenantId, decisions.map((d) => d.enrolmentId));
  const calls = reassessmentCalls({ ...input, decisions, prior })
    .filter((c) => c.plan && !hasLivePlan(prior, c.decision.progressionDecisionId, c.moduleRegistrationId));

  const years = [...new Set(decisions.map((d) => d.academicYear))];
  const periods = await tx.select().from(academicPeriods).where(and(
    eq(academicPeriods.tenantId, tenantId as Uuid), inArray(academicPeriods.academicYear, years), eq(academicPeriods.periodTypeCode, 'reassessment'),
  ));

  const rows: Array<typeof reassessmentPlans.$inferInsert> = calls.map(({ decision: d, moduleRegistrationId, plan }) => {
    const period = periods.find((p) => p.academicYear === d.academicYear) ?? null;
    return {
      tenantId: tenantId as Uuid, enrolmentId: d.enrolmentId as Uuid, progressionDecisionId: d.progressionDecisionId as Uuid, createdBy: input.actorId,
      academicPeriodId: (period?.id ?? null) as Uuid | null, dueDate: period?.endDate ?? null,
      ...(moduleRegistrationId ? { moduleRegistrationId: moduleRegistrationId as Uuid } : {}),
      planTypeCode: plan!.planTypeCode, attemptNumber: plan!.attemptNumber, markCap: plan!.markCap,
    };
  });
  if (rows.length > 0) await tx.insert(reassessmentPlans).values(rows);
  return rows.length;
}

