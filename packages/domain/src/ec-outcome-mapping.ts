/**
 * The wellbeing service's per-module EC outcomes, and the core EC outcome a
 * hand-off carries (F-WELL-SIS-02, BL-708).
 *
 * The module records an outcome for each affected module. Core records one
 * outcome per claim, from its `ec-outcome-code` value set. A hand-off carries
 * the one outcome that is not no-action: a partially upheld claim (some
 * modules no-action) still hands off, and a claim where every module is
 * no-action hands off as no-action. Modules needing different outcomes cannot
 * be told to core as one claim and are refused before anything is recorded.
 */

/** Module outcome → core `ec-outcome-code`. Core codes are accepted as they are too. */
export const EC_MODULE_OUTCOME_TO_CORE = {
  defer_assessment: 'defer',
  defer:            'defer',
  first_sit:        'first-sit',
  extension:        'extension',
  condone:          'condone',
  no_action:        'no-action',
} as const;

export type EcModuleOutcome = keyof typeof EC_MODULE_OUTCOME_TO_CORE;
export type EcCoreOutcome = (typeof EC_MODULE_OUTCOME_TO_CORE)[EcModuleOutcome];

/** Every core outcome a hand-off can carry. */
export const EC_HANDOFF_CORE_OUTCOMES: readonly EcCoreOutcome[] = [...new Set(Object.values(EC_MODULE_OUTCOME_TO_CORE))];

export function ecCoreOutcomeOf(moduleOutcome: string): EcCoreOutcome | null {
  const key = moduleOutcome.trim().toLowerCase().replace(/-/g, '_');
  return (EC_MODULE_OUTCOME_TO_CORE as Record<string, EcCoreOutcome>)[key] ?? null;
}

export type EcHandoffOutcome =
  | { ok: true; outcomeCode: EcCoreOutcome }
  | { ok: false; message: string };

/** The core outcome a board-visible determination hands off, or why it cannot. */
export function ecHandoffOutcome(moduleOutcomes: ReadonlyArray<{ moduleCode: string; outcome: string }>): EcHandoffOutcome {
  if (moduleOutcomes.length === 0) {
    return { ok: false, message: 'Give an outcome for each affected module: SRS records the outcome, not the determination' };
  }
  const mapped = new Set<EcCoreOutcome>();
  for (const m of moduleOutcomes) {
    const core = ecCoreOutcomeOf(m.outcome);
    if (!core) {
      return { ok: false, message: `Unknown outcome '${m.outcome}' for ${m.moduleCode}: use one of ${Object.keys(EC_MODULE_OUTCOME_TO_CORE).join(', ')}` };
    }
    mapped.add(core);
  }
  const acting = [...mapped].filter((c) => c !== 'no-action');
  if (acting.length > 1) {
    return { ok: false, message: `SRS records one outcome per claim, but these modules need ${acting.join(' and ')}: record a separate claim for each outcome` };
  }
  return { ok: true, outcomeCode: acting[0] ?? 'no-action' };
}
