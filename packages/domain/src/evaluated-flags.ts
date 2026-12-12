/**
 * BL-634: every feature flag the code evaluates, with the value the code uses
 * when the flag cannot be evaluated (no flag service, the flag missing or an
 * error). Services evaluate flags only through these keys, so the compiler
 * refuses an unlisted key; apps/api/test/architecture/settings-reads.test.ts
 * checks each key is defined by a migration and evaluated somewhere.
 *
 * This is the first step of the flag registry (BL-644), which adds each flag's
 * class (setup, operational, rollout) and its plain-English explanation.
 */
export const EVALUATED_FLAGS = {
  'admissions.enabled':                               { fallback: true },
  'admissions.ucas-adapter.enabled':                  { fallback: true },
  'adjustments.manual-proposals.enabled':             { fallback: false },
  'assessment.late-penalty.enabled':                  { fallback: true },
  'assessment.resit-cap.enabled':                     { fallback: false },
  'communications.channel.crm-handoff.enabled':       { fallback: false },
  'communications.channel.email.enabled':             { fallback: false },
  'communications.channel.integration-event.enabled': { fallback: false },
  'enrolment.downstream-triggers.configured-mode':    { fallback: false },
  'exam-board.deferral.enabled':                      { fallback: false },
  'exam-board.external-examiner.required':            { fallback: true },
  'workflow.temporal-execution':                      { fallback: false },
} as const satisfies Record<string, { fallback: boolean }>;

export type EvaluatedFlagKey = keyof typeof EVALUATED_FLAGS;
