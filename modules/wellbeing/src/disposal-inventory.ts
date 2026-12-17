import type { ModuleDisposalEntry } from '@revelation-srs/domain';

/**
 * BL-291: what srs.privacy.person-anonymised does to the wellbeing schema.
 * Core sends it only once every record class held about the person is past
 * its period, so the narratives, notes, findings and payloads go; outcomes,
 * dates, codes and references into other systems stay, keyed by an id that
 * no longer resolves to anyone. The guard
 * test/disposal-inventory.int.test.ts fails when a person table, or a
 * content column on a listed table, is unclassified. Evidence documents
 * themselves are erased by the module's own retention (BL-242).
 */
const byCase = (parentTable: string, column: string) => ({ by: 'parent' as const, column, parentTable });
const person = { by: 'person' as const, column: 'person_id' };

export const WELLBEING_DISPOSAL_INVENTORY: readonly ModuleDisposalEntry[] = [
  // Children first: they are found through the case's person.
  { table: 'adjustment_assessment', link: byCase('adjustment_case', 'adjustment_case_id'), disposal: { action: 'scrub', set: { findings: 'null', recommended_action: 'null' } } },
  { table: 'adjustment_panel_decision', link: byCase('adjustment_case', 'adjustment_case_id'), disposal: { action: 'scrub', set: { decision_rationale: 'null' } } },
  { table: 'adjustment_case_evidence', link: byCase('adjustment_case', 'adjustment_case_id'), disposal: { action: 'keep' },
    note: 'Links to evidence documents; the documents are erased by the module\'s own retention (BL-242)' },
  { table: 'ec_evidence_review', link: byCase('ec_claim', 'ec_claim_id'), disposal: { action: 'scrub', set: { review_notes: 'null' } } },
  { table: 'ec_determination', link: byCase('ec_claim', 'ec_claim_id'), disposal: { action: 'scrub', set: { determination_rationale: 'null' } },
    kept: { module_outcomes: 'Module codes and outcome codes' } },
  { table: 'evidence_reference', link: byCase('disability_support_case', 'disability_support_case_id'), disposal: { action: 'keep' },
    note: 'Pointers into the EDRMS, which keeps and disposes of the documents under its own schedule',
    kept: { edrms_document_ref: 'An EDRMS document id', edrms_document_url: 'An EDRMS link, not content' } },

  { table: 'adjustment_case', link: person, disposal: { action: 'scrub', set: { recommended_adjustment: 'null', rationale: 'null' } },
    kept: { srs_application_ref: 'The core adjustment it became' } },
  { table: 'ec_claim', link: person, disposal: { action: 'scrub', set: { circumstances_narrative: 'null' } },
    kept: { assessment_period_ref: 'An assessment period', affected_module_codes: 'Module codes' } },
  { table: 'disability_support_case', link: person, disposal: { action: 'keep' }, note: 'Status, dates and codes',
    kept: { dsa_award_ref: 'The funder\'s DSA reference, held by the funder' } },
  { table: 'dsa_entitlement', link: person, disposal: { action: 'keep' }, note: 'Entitlements and amounts',
    kept: { provider_ref: 'The provider\'s reference' } },
  { table: 'intervention_plan', link: person, disposal: { action: 'scrub', set: { goals: 'empty-object', external_referral_details: 'null' } } },
  { table: 'mh_session_note', link: person, disposal: { action: 'delete' }, note: 'Session notes have no purpose once the case\'s period is past' },
  { table: 'mental_health_case', link: person, disposal: { action: 'keep' }, note: 'Status, risk code and dates' },
  { table: 'wellbeing_case', link: person, disposal: { action: 'scrub', set: { notes: 'null' } }, kept: { case_ref: 'The case reference' } },
  { table: 'early_warning_alert', link: person, disposal: { action: 'scrub', set: { alert_payload: 'empty-object' } },
    kept: { source_event_subject: 'An event subject name' } },
  { table: 'srs_context_projection', link: person, disposal: { action: 'scrub', set: { person_data: 'empty-object' } },
    kept: { active_enrolment_ids: 'Enrolment ids', active_module_codes: 'Module codes', latest_marks: 'Marks keyed by module, as the core record keeps them' } },
  { table: 'srs_handoff_outbox', link: person, disposal: { action: 'scrub', set: { payload: 'empty-object', srs_response: 'null', error_detail: 'null' } },
    kept: { idempotency_key: 'A key' } },
  { table: 'srs_ec_handoff_outbox', link: person, disposal: { action: 'scrub', set: { payload: 'empty-object', srs_response: 'null', error_detail: 'null' } },
    kept: { idempotency_key: 'A key' } },
  { table: 'adjustment_offer', link: person, disposal: { action: 'keep' }, note: 'The student\'s response to an approved adjustment: codes, dates and a yes/no (BL-241)' },
  { table: 'enrolment_person_map', link: person, disposal: { action: 'keep' }, note: 'Ids only' },
  { table: 'module_reg_person_map', link: person, disposal: { action: 'keep' }, note: 'Ids only' },
  { table: 'person_restriction', link: person, disposal: { action: 'keep' }, note: 'Projection of core restrictions' },
  { table: 'audit_log', link: person, disposal: { action: 'keep' }, note: 'The module\'s audit trail, append-only',
    kept: { context: 'Ids, counts and codes recorded with each access' } },
  { table: 'sar_export_log', link: { by: 'person', column: 'exported_for_person_id' }, disposal: { action: 'keep' }, note: 'Which exports were made',
    kept: { record_counts: 'Counts' } },
  { table: 'person_merge_move', link: { by: 'person', column: 'to_person_id' }, disposal: { action: 'keep' }, note: 'Merge machinery (ADR-031)',
    kept: { table_name: 'A table name', column_name: 'A column name' } },
];
