/**
 * Which programme rule set an enrolment is bound to automatically
 * (BP-03-002 main flow steps 2-3, A3, E3; BL-264).
 *
 * Deterministic precedence, never a guess:
 *   1. Only rule sets in force at `at` count, and only those for the
 *      student's entry year or for every cohort.
 *   2. The enrolment records no route, so a route-specific rule set that
 *      applies to the student's cohort makes the choice a person's: the
 *      automatic binding stops rather than assume the student is on no
 *      route (A3 applies only when the programme's rules have no routes).
 *   3. A rule set for the student's entry year beats the all-cohort one, so
 *      a protected cohort keeps its rules (A5b).
 *   4. Two rule sets at the same precedence, or none at all, stop (E3.1).
 */

export interface RuleSetCandidate {
  id: string;
  ruleSetCode: string;
  programmeRouteId: string | null;
  entryAcademicYear: string | null;
  validFrom: Date;
  validTo: Date | null;
}

export type BindingStopReason = 'no-rule-set' | 'route-needed' | 'ambiguous';

export type BindingResolution<T extends RuleSetCandidate> =
  | { kind: 'bound'; ruleSet: T }
  | { kind: 'stopped'; reason: BindingStopReason; ruleSetCodes: string[] };

export function resolveAutomaticBinding<T extends RuleSetCandidate>(
  ruleSets: readonly T[],
  academicYearOfEntry: string,
  at: Date,
): BindingResolution<T> {
  const applicable = ruleSets.filter((r) =>
    r.validFrom.getTime() <= at.getTime()
    && (r.validTo === null || r.validTo.getTime() > at.getTime())
    && (r.entryAcademicYear === null || r.entryAcademicYear === academicYearOfEntry));
  const codes = (rows: readonly T[]) => rows.map((r) => r.ruleSetCode).sort();

  if (applicable.length === 0) return { kind: 'stopped', reason: 'no-rule-set', ruleSetCodes: [] };

  const routed = applicable.filter((r) => r.programmeRouteId !== null);
  if (routed.length > 0) return { kind: 'stopped', reason: 'route-needed', ruleSetCodes: codes(routed) };

  const forCohort = applicable.filter((r) => r.entryAcademicYear === academicYearOfEntry);
  const best = forCohort.length > 0 ? forCohort : applicable;
  if (best.length > 1) return { kind: 'stopped', reason: 'ambiguous', ruleSetCodes: codes(best) };
  return { kind: 'bound', ruleSet: best[0]! };
}

/** What the student, the registry and the data-quality list are told when automatic binding stops. */
export function bindingStopMessage(reason: BindingStopReason, ruleSetCodes: readonly string[]): string {
  switch (reason) {
    case 'no-rule-set':
      return 'No programme rule set is in force for this enrolment\'s programme and entry year; the registry must set up or bind one';
    case 'route-needed':
      return `This programme has route-specific rule sets (${ruleSetCodes.join(', ')}) and the enrolment records no route; the registry must bind the student`;
    case 'ambiguous':
      return `More than one programme rule set matches this enrolment equally (${ruleSetCodes.join(', ')}); the registry must bind the student`;
  }
}
