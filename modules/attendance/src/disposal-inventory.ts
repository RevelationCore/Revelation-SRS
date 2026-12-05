import type { ModuleDisposalEntry } from '@revelation-srs/domain';

/**
 * BL-291: what srs.privacy.person-anonymised does to the attendance schema.
 * Attendance evidence is counts, codes and times; staff's notes and the
 * evidence snapshots behind alerts go, the observations and outcomes stay.
 * The guard test/disposal-inventory.int.test.ts fails when a person table,
 * or a content column on a listed table, is unclassified.
 */
const person = { by: 'person' as const, column: 'person_id' };
const byCase = (column: string) => ({ by: 'parent' as const, column, parentTable: 'engagement_intervention_case' });

export const ATTENDANCE_DISPOSAL_INVENTORY: readonly ModuleDisposalEntry[] = [
  { table: 'engagement_contact_attempt', link: byCase('intervention_case_id'), disposal: { action: 'scrub', set: { operational_note: 'null' } },
    kept: { communication_locale: 'A locale code', idempotency_key: 'A key' } },
  { table: 'engagement_action', link: byCase('intervention_case_id'), disposal: { action: 'scrub', set: { operational_instruction: 'null' } },
    kept: { idempotency_key: 'A key' } },
  { table: 'engagement_referral', link: byCase('intervention_case_id'), disposal: { action: 'keep' }, note: 'Which referral was made, when',
    kept: { external_reference: 'The receiving service\'s reference', idempotency_key: 'A key' } },
  { table: 'engagement_observation_revision', link: { by: 'parent', column: 'observation_id', parentTable: 'engagement_observation' }, appendOnly: true,
    disposal: { action: 'scrub', set: { correction_reason: 'null' } } },

  { table: 'engagement_alert', link: person, disposal: { action: 'scrub', set: { evidence_snapshot: 'empty-object', explanation: 'empty-object' } } },
  { table: 'engagement_intervention_case', link: person, disposal: { action: 'keep' }, note: 'Status, dates and codes', kept: { idempotency_key: 'A key' } },
  { table: 'engagement_observation', link: person, disposal: { action: 'keep' }, note: 'Attendance observations: times and codes',
    kept: { device_reference: 'A reader id', operational_reference: 'A timetable or event reference', source_version: 'A version', idempotency_key: 'A key' } },
  { table: 'expected_engagement_event', link: person, disposal: { action: 'keep' }, note: 'What was expected, when',
    kept: { activity_reference: 'A timetable activity', location_reference: 'A room', source_version: 'A version' } },
  { table: 'enrolment_person_map', link: person, disposal: { action: 'keep' }, note: 'Ids only' },
  { table: 'module_registration_map', link: person, disposal: { action: 'keep' }, note: 'Ids only' },
  { table: 'person_restriction', link: person, disposal: { action: 'keep' }, note: 'Projection of core restrictions' },
  { table: 'person_merge_move', link: { by: 'person', column: 'to_person_id' }, disposal: { action: 'keep' }, note: 'Merge machinery (ADR-031)',
    kept: { table_name: 'A table name', column_name: 'A column name' } },
];
