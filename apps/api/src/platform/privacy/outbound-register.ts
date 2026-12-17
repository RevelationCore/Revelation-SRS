import { DELIVERY_FLOWS } from '../delivery/flows.js';

/**
 * Every way personal data about a person leaves the SRS (ADR-040 Guard 2,
 * BL-604), with whether a processing-paused restriction stops it yet. Its
 * codes are the flows the data protection officer may release on an
 * Art. 18(2) ground (RELEASABLE_FLOWS).
 *
 *   guarded          the mechanism holds a restricted person's data;
 *                    `test` names the integration test that shows it
 *   not-yet-guarded  it does not yet; `backlog` names the row that adds it
 *
 * apps/api/test/architecture/restriction-register.test.ts fails when a file
 * in apps/api/src/platform sends data out (an outbound regulator or partner
 * exchange, an adjustment instruction, email or a template communication)
 * without being listed here, and when the not-yet-guarded list grows.
 * `files` are relative to apps/api/src/platform.
 */
export type OutboundMechanism = {
  flowCode: string;
  name:     string;
  files:    string[];
} & ({ status: 'guarded'; test: string } | { status: 'not-yet-guarded'; backlog: string });

/** Email and template communications about a person (EmailService, CommunicationService). */
export const COMMUNICATIONS_FLOW = 'communications';

/**
 * Adjustment targets that are external systems, by their reference-model
 * flow. The exams target is the SRS itself and attendance is an SRS module,
 * so applying the person's adjustments there is the institution's own
 * processing and is not held.
 */
export const ADJUSTMENT_TARGET_FLOWS: Readonly<Record<string, string>> = { vle: 'F-SIS-VLE-02' };

const DELIVERY = 'delivery/delivery-service.ts';
const HELD = 'restriction-enforcement.int.test.ts';

/**
 * Delivery flows whose items are not about one person, so the per-person
 * hold does not reach them; each guards itself (ADR-040 2.3-2.4, BL-601):
 * the survey roster leaves restricted people out, and the occupancy and
 * curriculum counts suppress small cells.
 */
const DELIVERY_EXTRACT_TESTS: Readonly<Record<string, string>> = {
  'F-SIS-SETS-01': 'delivery-producers.int.test.ts',
  'F-SIS-EST-01':  'delivery-producers.int.test.ts',
  'F-SIS-CM-01':   'delivery-producers.int.test.ts',
};

const RULE_FAMILIES = ['selection', 'assessment', 'progression', 'award', 'adjustments', 'engagement', 'regulatory'] as const;
const GATED_FAMILIES: readonly string[] = ['selection', 'assessment', 'progression', 'award', 'adjustments', 'engagement', 'regulatory'];
/** The integration test that shows each gated family held or referred. */
const FAMILY_TESTS: Readonly<Record<string, string>> = {
  selection: 'automated-outcome-gate.int.test.ts', assessment: 'automated-outcome-gate.int.test.ts',
  progression: 'calculation-holds.int.test.ts', award: 'calculation-holds.int.test.ts',
  engagement: 'modules/attendance/test/automated-outcomes.int.test.ts', regulatory: 'automated-outcome-sites.int.test.ts',
  adjustments: 'modules/wellbeing/test/adjustment-offer.int.test.ts',
};

export const OUTBOUND_REGISTER: readonly OutboundMechanism[] = [
  ...DELIVERY_FLOWS.map((f): OutboundMechanism => {
    const extractTest = DELIVERY_EXTRACT_TESTS[f.flowCode];
    if (extractTest) return { flowCode: f.flowCode, name: f.name, files: [DELIVERY, 'delivery/producers/extracts.ts'], status: 'guarded', test: extractTest };
    return {
      flowCode: f.flowCode, name: f.name, files: [DELIVERY], status: 'guarded',
      test: f.flowCode === 'F-SIS-VLE-01' ? 'restriction-connectors.int.test.ts' : HELD,
    };
  }),
  {
    flowCode: COMMUNICATIONS_FLOW, name: 'Email and template communications about the person, other than about their rights request',
    files: ['email/email-service.ts', 'communications/communication-service.ts', 'adjustments/task-notices.ts', 'decision-notices/decision-notice-service.ts'], status: 'guarded', test: HELD,
  },
  {
    flowCode: 'F-SIS-VLE-02', name: 'Reasonable adjustment instructions to the VLE',
    files: ['adjustments/adjustment-service.ts'], status: 'guarded', test: HELD,
  },
  {
    flowCode: 'F-SIS-UKVI-01', name: 'UKVI: CAS export to the Sponsor Management System, sponsor reports and attendance submissions',
    files: ['regulatory/ukvi-service.ts', 'regulatory/cas-case-service.ts'], status: 'guarded', test: 'restriction-regulatory.int.test.ts',
  },
  {
    flowCode: 'F-SIS-SLC-01', name: 'SLC attendance confirmations and change-of-circumstance notifications',
    files: ['regulatory/slc-service.ts'], status: 'guarded', test: 'restriction-regulatory.int.test.ts',
  },
  {
    flowCode: 'F-SIS-UCAS-01', name: 'UCAS confirmations and decisions',
    files: ['regulatory/ucas-service.ts', 'regulatory/ucas-decision-outbox.ts'], status: 'guarded', test: 'restriction-regulatory.int.test.ts',
  },
  {
    flowCode: 'F-SIS-HESA-01', name: 'HESA returns',
    files: ['regulatory/hesa-service.ts'], status: 'guarded', test: 'regulatory-hesa.int.test.ts',
  },
  {
    flowCode: 'F-SIS-REGCOL-01', name: 'Other regulatory collections',
    files: ['regulatory/regulatory-collection-service.ts'], status: 'guarded', test: 'regulatory-collections.int.test.ts',
  },
  {
    flowCode: 'F-SIS-OFS-01', name: 'OfS regulatory extracts (aggregates)',
    files: ['regulatory/ofs-service.ts'], status: 'guarded', test: 'regulatory-ofs-foi.int.test.ts',
  },
  {
    flowCode: 'F-SIS-CRIS-01', name: 'PGR profile and milestones to the research information system',
    files: ['pgr/supervision-service.ts', 'pgr/progress-review-service.ts', 'pgr/completion-service.ts'], status: 'guarded', test: 'pgr-progress-review.int.test.ts',
  },
  {
    flowCode: 'F-SIS-EXAMS-01', name: 'Exam entries to the exam scheduling system',
    files: ['assessment/exam-entry-service.ts'], status: 'guarded', test: 'exam-entries.int.test.ts',
  },
  // A "rule run" (SME-33): automated outcomes and calculations, by family (ADR-040 item 4).
  // selection and assessment have gated outcomes (BL-603); assessment, progression and award gated calculations (BL-615);
  // engagement and regulatory gated outcomes (BL-625); adjustments, the SME-43 deemed acceptance (BL-241).
  ...RULE_FAMILIES.map((family): OutboundMechanism => (GATED_FAMILIES.includes(family)
    ? { flowCode: `rules:${family}`, name: `Automated ${family} outcomes and calculations`, files: [], status: 'guarded', test: FAMILY_TESTS[family]! }
    : { flowCode: `rules:${family}`, name: `Automated ${family} outcomes and calculations`, files: [], status: 'not-yet-guarded', backlog: 'BL-241' })),
];

/** Every flow code the DPO may release from a processing-paused restriction (ADR-040). */
export const RELEASABLE_FLOWS: readonly string[] = OUTBOUND_REGISTER.map((m) => m.flowCode);
