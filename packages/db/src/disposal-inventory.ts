/**
 * BL-291 (BP-08 pre-review R08-2, delegate review C3): what anonymising a
 * person does to every core store that holds data about them.
 *
 * Anonymisation runs only when every record class held about the person is
 * past its period (BL-478), so what stays is the pseudonymous academic,
 * financial and governance record: codes, dates, marks and outcomes keyed by
 * an id that no longer resolves to anyone. Everything that names, contacts or
 * describes the person in their own or staff's words is scrubbed or deleted.
 *
 * packages/db/test/disposal-inventory.int.test.ts fails when a table in
 * PERSON_REFERENCES, or a payload or free-text column in any table linked to
 * a person, enrolment, application or student document, is not classified
 * here; when a scrubbed column does not exist or cannot take its value; and
 * when the app role cannot apply an entry. The modules keep their own
 * inventories and act on srs.privacy.person-anonymised.
 */

/** How a table's rows for the person are found. */
export type DisposalLink =
  /** The person row itself. */
  | { by: 'person-row' }
  /** A column holding the person id; for a polymorphic pair, the subject type that means a person. */
  | { by: 'person'; column: string; subjectType?: string }
  /** enrolment_id is one of the person's enrolments. */
  | { by: 'enrolment' }
  /** application_id is one of the person's applications. */
  | { by: 'application' }
  /** An inbound application payload, matched to the person's applications by channel, reference and cycle. */
  | { by: 'application-payload' }
  /** student_document_id is one of the person's documents. */
  | { by: 'student-document' }
  /** exceptional_circumstances_id is one of the person's EC claims. */
  | { by: 'ec-claim' }
  /** A documents-store file rendered for the person's documents, or an adjustment outcome document. */
  | { by: 'stored-document' };

/** What anonymisation sets a scrubbed column to. */
export type ScrubValue = 'null' | 'token' | 'empty-object';

export type DisposalAction =
  | { action: 'scrub'; set: Readonly<Record<string, ScrubValue>> }
  | { action: 'delete' }
  | { action: 'keep' };

export interface DisposalEntry {
  schema?:     'public' | 'documents';
  table:       string;
  link:        DisposalLink;
  /** The record class the rows belong to (retention-record-class). */
  recordClass: string;
  disposal:    DisposalAction;
  /** Payload or free-text columns deliberately left as they are, and why. */
  kept?:       Readonly<Record<string, string>>;
  /** Why the table is kept or deleted, where not obvious. */
  note?:       string;
  /** The table is append-only by trigger; the trigger lets a disposal transaction through (migration 0040). */
  appendOnly?: boolean;
}

const person = (column = 'person_id'): DisposalLink => ({ by: 'person', column });
const keep = (table: string, link: DisposalLink, recordClass: string, note: string, kept?: Record<string, string>): DisposalEntry =>
  ({ table, link, recordClass, disposal: { action: 'keep' }, note, ...(kept ? { kept } : {}) });

/**
 * In the order they are applied: stores that are found through another
 * table's identifiers come before the table whose identifiers they use.
 */
export const DISPOSAL_INVENTORY: readonly DisposalEntry[] = [
  // ── Found through the person's documents and applications: first ─────────
  { schema: 'documents', table: 'document', link: { by: 'stored-document' }, recordClass: 'award-record',
    disposal: { action: 'scrub', set: { content: 'null', filename: 'token' } },
    note: 'Rendered transcripts and certificates, and adjustment outcome letters; the metadata and checksum stay' },
  { table: 'document_issue', link: { by: 'student-document' }, recordClass: 'award-record',
    disposal: { action: 'scrub', set: { content_snapshot: 'empty-object' } },
    kept: { signature_jws: 'A signature over the snapshot\'s hash, no personal data of its own' } },
  { table: 'application_received_payload', link: { by: 'application-payload' }, recordClass: 'student-record', appendOnly: true,
    disposal: { action: 'scrub', set: { payload: 'empty-object' } }, note: 'The payload hash stays as evidence of what was received' },
  { table: 'application_assessment', link: { by: 'application' }, recordClass: 'student-record', appendOnly: true,
    disposal: { action: 'scrub', set: { note: 'null' } } },
  { table: 'admissions_offer', link: { by: 'application' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { change_reason: 'null', withdrawal_note: 'null' } } },

  // ── Identity and contact ─────────────────────────────────────────────────
  { table: 'person_identity', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: {
      legal_first_name: 'token', legal_family_name: 'token', preferred_name: 'null', date_of_birth: 'null', gender_code: 'null',
      nationality_code: 'null', domicile_code: 'null', ethnicity_code: 'null', email_institutional: 'null', email_personal: 'null',
      phone_mobile: 'null', preferred_pronouns: 'null',
    } } },
  { table: 'student_address', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { line1: 'token', line2: 'null', city: 'null', postcode: 'null', country_code: 'null' } } },
  { table: 'student_contact_method', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { contact_value: 'token' } } },
  { table: 'person_identifier_alias', link: person(), recordClass: 'student-record', disposal: { action: 'delete' },
    note: 'Former identifiers (HUSID, UCAS, ULN, SLC) kept from merges: identify the person, serve no remaining purpose' },
  { table: 'disability_declaration', link: person(), recordClass: 'student-record', disposal: { action: 'delete' },
    note: 'Special category data; statutory returns keep what was returned in their own class' },
  { table: 'student_regulatory_profile', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { polar4_quintile: 'null', imd_decile: 'null', care_experienced: 'null' } } },
  { table: 'identity_verification_check', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { provider_reference: 'null' } } },
  { table: 'right_to_study_check', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { share_code: 'null', note: 'null', evidence_ref: 'null' } } },
  { table: 'cas_case', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { prepared_payload: 'null', cas_reference: 'null' } } },

  // ── Communications: what was said to the person ─────────────────────────
  { table: 'email_message', link: person(), recordClass: 'student-record', disposal: { action: 'delete' } },
  { table: 'notification', link: person(), recordClass: 'student-record', disposal: { action: 'delete' } },
  { table: 'student_decision_notice', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { portal_title: 'token', portal_body: 'token', review_route: 'empty-object' } },
    kept: {
      email_dispatches:       'Dispatch ids, address kinds and statuses only; never the address or the text',
      email_template_key:     'Which template was used: no personal data',
      email_template_version: 'Which template version was used: no personal data',
    },
    note: 'Which notice was sent, when, and what happened to each email stay; what it said goes (BL-699)' },

  // ── What was sent to or received from other systems (ADR-019) ────────────
  { table: 'delivery_item', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { payload: 'empty-object', summary: 'token', failure_reason: 'null' } },
    note: 'The ledger row stays (flow, target, status, dates); what it carried goes. Targets are told separately (disposal notices)' },
  { table: 'delivery_item', link: { by: 'person', column: 'subject_id', subjectType: 'person' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { payload: 'empty-object', summary: 'token', failure_reason: 'null' } } },
  { table: 'external_record', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { payload: 'empty-object', summary: 'token' } } },
  { table: 'integration_exchange', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { payload_summary: 'null', source_reference: 'null', last_error: 'null' } } },
  { table: 'feature_flag_evaluation_log', link: { by: 'person', column: 'subject_id', subjectType: 'person' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { evaluation_context: 'empty-object' } } },
  { table: 'automated_outcome', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { proposed: 'empty-object' } },
    note: 'Never deleted (migration 0031); the decision and its dates stay' },

  // ── Study record: codes, dates and outcomes stay; staff's words go ───────
  // Bitemporal with the no-update trigger (ADR-037): every version is scrubbed inside the disposal transaction.
  { table: 'enrolment', link: person(), recordClass: 'student-record', appendOnly: true,
    disposal: { action: 'scrub', set: { slc_reference: 'null', ucas_personal_id: 'null' } } },
  { table: 'enrolment_status_transition', link: { by: 'enrolment' }, recordClass: 'student-record', disposal: { action: 'scrub', set: { reason_text: 'null' } } },
  { table: 'enrolment_curriculum_binding', link: { by: 'enrolment' }, recordClass: 'student-record', disposal: { action: 'scrub', set: { decision_reason: 'null' } } },
  { table: 'curriculum_binding_change', link: { by: 'enrolment' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { reason: 'token', decision_reason: 'null' } } },
  { table: 'enrolment_downstream_trigger', link: { by: 'enrolment' }, recordClass: 'student-record', disposal: { action: 'scrub', set: { payload_summary: 'null' } } },
  { table: 'module_selection_proposal', link: { by: 'enrolment' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { decision_reason: 'null', late_submission_note: 'null' } } },
  { table: 'reassessment_plan', link: { by: 'enrolment' }, recordClass: 'student-record', disposal: { action: 'scrub', set: { outcome_note: 'null' } } },
  { table: 'recognised_credit', link: { by: 'enrolment' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { decision_reason: 'null', source_description: 'token' } }, kept: { credit_value: 'A number of credits' } },
  { table: 'rule_exception', link: { by: 'enrolment' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { decision_reason: 'null', description: 'token' } }, kept: { variation_value: 'The rule variation granted, as values' } },
  { table: 'student_status_case', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { decision_reason: 'null', student_reason: 'null', rescind_reason: 'null', retrospective_proposal: 'null' } } },
  { table: 'student_application', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { recommendation_reason: 'null', source_reference: 'token' } } },
  { table: 'exceptional_circumstances', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { notes: 'null' } } },
  { table: 'ec_determination', link: { by: 'ec-claim' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { reason_note: 'null', student_reason: 'null', decision_reason: 'null' } } },
  { table: 'reasonable_adjustment', link: person(), recordClass: 'student-record',
    disposal: { action: 'scrub', set: { notes: 'null', migration_source_reference: 'null' } }, kept: { amount_value: 'A quantity, such as extra minutes' } },
  { table: 'adjustment_proposal', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { decision_reason: 'null' } },
    kept: { external_reference: 'A reference into the disability service\'s own case', amount_value: 'A quantity' } },
  { table: 'adjustment_withdrawal', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { decision_reason: 'null' } },
    kept: { external_reference: 'A reference into the disability service\'s own case' } },
  { table: 'engagement_outcome', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { evidence_snapshot: 'null' } } },
  { table: 'exam_board_candidate_profile', link: person(), recordClass: 'student-record', disposal: { action: 'scrub', set: { profile_data: 'empty-object' } },
    note: 'The pack a board saw carries the name; the marks and decisions stay in their own tables' },
  { table: 'ukvi_compliance_alert', link: { by: 'enrolment' }, recordClass: 'student-record', disposal: { action: 'scrub', set: { cas_reference: 'null' } },
    kept: { rule_versions: 'Rule version numbers' } },
  { table: 'ukvi_visa_status', link: { by: 'enrolment' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { cas_reference: 'token', raw_payload: 'empty-object' } } },
  { table: 'ukvi_engagement_evidence_snapshot', link: { by: 'enrolment' }, recordClass: 'student-record', appendOnly: true,
    disposal: { action: 'scrub', set: { evidence_summary: 'empty-object' } }, note: 'The evidence hash stays' },
  { table: 'slc_notification', link: { by: 'enrolment' }, recordClass: 'finance-record', disposal: { action: 'scrub', set: { raw_payload: 'empty-object' } } },

  // ── Award record: what the permanent record needs stays ──────────────────
  { table: 'award', link: person(), recordClass: 'award-record', disposal: { action: 'scrub', set: { hear_document: 'null' } } },
  { table: 'award_recommendation', link: person(), recordClass: 'award-record',
    disposal: { action: 'scrub', set: { discretion_reason: 'null', withdrawn_reason: 'null' } } },
  keep('student_document', person(), 'award-record', 'Which documents were issued; their content is scrubbed through document_issue and the documents store'),
  keep('graduation_invitation', person(), 'student-record', 'Codes and counts only'),

  // ── Kept as they are: pseudonymous, governance or statutory lineage ──────
  keep('fee_liability', person(), 'finance-record', 'Amounts and statuses', { finance_reference: 'A reference into the finance system, which keeps its own record' }),
  keep('support_award', person(), 'finance-record', 'Awards and amounts', { award_reference: 'The funder\'s reference, held by the funder' }),
  keep('student_employment_link', person(), 'finance-record', 'Hours and dates', {
    hr_employment_reference: 'A reference into HR, which keeps its own record', module_offering_ids: 'Module ids',
  }),
  keep('misconduct_case_reference', person(), 'student-record', 'Outcome codes', { case_reference: 'A reference into the integrity case system' }),
  keep('post_ratification_case', { by: 'enrolment' }, 'student-record', 'Appeal and correction outcomes', { reference: 'A reference to the case paperwork, held by the appeals office' }),
  keep('hesa_student_return_record', { by: 'enrolment' }, 'student-record', 'Statutory return lineage (ADR-018); its payloads are their own class (BL-448)', {
    record_payload: 'What was returned to HESA (BL-448)', amendment_diff: 'What changed between submissions (BL-448)',
  }),
  keep('hesa_validation_issue', { by: 'enrolment' }, 'student-record', 'Statutory return lineage', { external_reference: 'HESA\'s issue reference' }),
  keep('regulatory_record', { by: 'enrolment' }, 'student-record', 'Statutory return lineage (ADR-018); BL-448', { record_payload: 'What was returned (BL-448)' }),
  keep('hesa_identifier_assignment', person(), 'student-record', 'Regulatory lineage (ADR-018)'),
  keep('case_deadline', { by: 'person', column: 'subject_id', subjectType: 'person' }, 'student-record', 'Dates, process and owning role; closed, never deleted (migration 0027)'),
  keep('business_case', { by: 'person', column: 'subject_id', subjectType: 'person' }, 'student-record', 'Process, status and owner; no free text'),
  keep('staff_assignment', person(), 'research-record', 'Who supervised whom: the person here is the supervisor'),
  keep('pgr_supervisor_nomination', person(), 'research-record', 'The nominee is a supervisor', {
    eligibility_facts: 'Which eligibility facts about the supervisor were checked and met (BL-259); not about the student',
    eligibility_exception_reason: 'Why the PGR Director approved a supervisor who was not eligible (BL-259)',
  }),
  keep('pgr_review_member', person(), 'research-record', 'The member is a reviewer'),
  keep('examiner_appointment', person(), 'research-record', 'The examiner'),
  keep('individual_rights_request', person(), 'rights-request', 'Its own class, disposed of on its own (BL-551)'),
  keep('processing_restriction', person(), 'student-record', 'Governance: what was restricted, when, by whom'),
  keep('record_disposition', person(), 'student-record', 'The disposal certificate itself', {
    targets: 'What was done to each store: class, store, action, rows; never content', notified: 'Which modules and systems were told',
  }),
  keep('retention_disposal_plan_item', person(), 'student-record', 'The plan that disposed of the record'),
  keep('data_correction_case', person(), 'student-record', 'Which field was corrected, not its values', { corrected_field_name: 'A field name, not its value' }),
  keep('identity_merge', person('survivor_person_id'), 'student-record', 'Merge machinery (ADR-031)'),
  keep('identity_merge_proposal', person('survivor_person_id'), 'student-record', 'Merge machinery (ADR-031)'),
  keep('identity_merge_move', person('to_person_id'), 'student-record', 'Merge machinery (ADR-031)'),
  keep('identity_redirect', person('new_person_id'), 'student-record', 'Merge machinery (ADR-031)'),
  keep('identity_resolution_candidate', person('candidate_person_id'), 'student-record', 'Merge machinery (ADR-031)'),
  keep('identity_resolution_decision', person('survivor_person_id'), 'student-record', 'Merge machinery (ADR-031)'),
  keep('person_identity_link', person('source_person_id'), 'student-record', 'Merge machinery (ADR-031)'),

  // ── The person row's own identifiers: last, as other entries find rows through it ──
  { table: 'person', link: { by: 'person-row' }, recordClass: 'student-record',
    disposal: { action: 'scrub', set: { hesa_id: 'null', source_reference: 'null' } },
    kept: { student_number: 'The institution\'s pseudonymous key for the record that stays' } },
];
