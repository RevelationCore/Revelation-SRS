/**
 * What a person's processing restrictions do to an automated outcome
 * (ADR-040 decision 4; SME-33). One rule, used by core's automated-outcome
 * gate and by the modules over their own projection (ADR-040 1.6), so it is
 * the same everywhere.
 *
 *   hold   processing-paused, and the family is not released
 *          (rules:<family>): the outcome is kept, not applied
 *   refer  no-automated-decision: a person decides instead
 *   apply  no restriction stops it
 *
 * hold wins over refer: while processing is paused nothing runs at all.
 */
export type OutcomeFamily = 'selection' | 'assessment' | 'progression' | 'award' | 'adjustments' | 'engagement' | 'regulatory';

export interface RestrictionInForce {
  restrictionTypeCode: string;
  /** Flows the DPO has released from it, for example rules:engagement. */
  releasedFlowCodes:   readonly string[];
}

export type RestrictionEffect = 'apply' | 'refer' | 'hold';

export function restrictionEffect(restrictions: readonly RestrictionInForce[], family: OutcomeFamily): RestrictionEffect {
  const released = `rules:${family}`;
  if (restrictions.some((r) => r.restrictionTypeCode === 'processing-paused' && !r.releasedFlowCodes.includes(released))) return 'hold';
  if (restrictions.some((r) => r.restrictionTypeCode === 'no-automated-decision')) return 'refer';
  return 'apply';
}
