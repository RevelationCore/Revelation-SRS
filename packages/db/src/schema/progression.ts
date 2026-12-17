import { boolean, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { pgTable } from 'drizzle-orm/pg-core';

import { bitemporalColumns } from '../temporal.js';

import { tenants } from './tenant.js';

/**
 * Progression decision — bitemporal; the year-end outcome for an enrolment.
 *
 * Produced by ProgressionService.evaluateProgression using the rules engine.
 * Locked after board ratification; mutations require an upheld post-ratification case.
 */
export const progressionDecisions = pgTable('progression_decision', {
  ...bitemporalColumns,
  tenantId:      uuid('tenant_id').notNull().references(() => tenants.id),
  enrolmentId:   uuid('enrolment_id').notNull(),
  academicYear:  text('academic_year').notNull(),   // e.g. '2025-26'
  yearOfStudy:   text('year_of_study').notNull(),   // e.g. '1' | '2' | '3'
  decisionCode:  text('decision_code').notNull(),   // the decided outcome: progress | resit | repeat-year | withdraw
  /** BL-278: what the rules produced; differs from decision_code only with a recorded discretion. */
  calculatedDecisionCode: text('calculated_decision_code').notNull(),
  discretionTypeCode:     text('discretion_type_code'),
  discretionReason:       text('discretion_reason'),
  discretionBy:           text('discretion_by'),
  discretionAt:           timestamp('discretion_at', { withTimezone: true }),
  examBoardId:   uuid('exam_board_id'),             // set after ratification
  locked:        boolean('locked').notNull().default(false),
  actorId:       text('actor_id').notNull(),
});

export type ProgressionDecision    = typeof progressionDecisions.$inferSelect;
export type NewProgressionDecision = typeof progressionDecisions.$inferInsert;

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Award — bitemporal; the formal conferral of a qualification.
 *
 * Created by AwardService.recordConferredAward on conferment (taught
 * awards — exam_board_id set) or AwardService.conferResearchAward after a
 * PGR completion case (research awards — source_case_id set instead; see
 * ADR-023). Exactly one of exam_board_id/source_case_id is populated per
 * award. hear_generated_at is set when a structured HEAR document is
 * produced (Stage 10) — research awards never populate hear_document,
 * HEAR being a taught-programme artefact.
 */
export const awards = pgTable('award', {
  ...bitemporalColumns,
  tenantId:            uuid('tenant_id').notNull().references(() => tenants.id),
  enrolmentId:         uuid('enrolment_id').notNull(),
  personId:            uuid('person_id').notNull(),
  examBoardId:         uuid('exam_board_id'),
  sourceCaseId:        uuid('source_case_id'), // PGR completion case id, for research awards
  qualificationCode:   text('qualification_code').notNull(),   // e.g. BSc | BA | MEng
  classificationCode:  text('classification_code').notNull(),  // e.g. first | upper-second | lower-second | third | pass
  awardDate:           text('award_date').notNull(),            // ISO date string
  hearGeneratedAt:     timestamp('hear_generated_at', { withTimezone: true }),
  certificateIssuedAt: timestamp('certificate_issued_at', { withTimezone: true }),
  hearDocument:        jsonb('hear_document'),  // structured HEAR JSONB; null until Stage 10 generates it
  actorId:             text('actor_id').notNull(),
});

export type Award    = typeof awards.$inferSelect;
export type NewAward = typeof awards.$inferInsert;

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Post-ratification case — bitemporal; an appeal or administrative correction request.
 *
 * The only authorised path to amend a locked record is through a case in
 * 'upheld' status. Case status advances through: open → under-review →
 * upheld | not-upheld, or withdrawn.
 */
export const postRatificationCases = pgTable('post_ratification_case', {
  ...bitemporalColumns,
  tenantId:       uuid('tenant_id').notNull().references(() => tenants.id),
  enrolmentId:    uuid('enrolment_id').notNull(),
  caseTypeCode:   text('case_type_code').notNull(),   // appeal | administrative-correction
  statusCode:     text('status_code').notNull().default('submitted'), // open | under-review | upheld | not-upheld | withdrawn (CorrectionService)
  reference:      text('reference'),                   // optional external reference
  actorId:        text('actor_id').notNull(),
  // BPR-D13 (Stage 5, migration 0000_baseline (section 0004_business_process_foundations)): additive columns explaining why a
  // correction was needed and under what authority, independent of the
  // generic case-status workflow above.
  supersededVersionId: uuid('superseded_version_id'), // the exact version this case is correcting, if known up front
  errorCategoryCode:   text('error_category_code'),   // data-entry | calculation | procedural | third-party | academic-judgement
  evidenceRef:         uuid('evidence_ref'),           // FK -> case_evidence_reference.id, nullable
  authorisedBy:        text('authorised_by'),          // authority who approved raising the case, if distinct from actorId
  /** BL-270: who upheld the case, and under which authority its error category requires. */
  decidedBy:             text('decided_by'),
  decisionAuthorityCode: text('decision_authority_code'),   // delegated-officer | chairs-action
});

export type PostRatificationCase    = typeof postRatificationCases.$inferSelect;
export type NewPostRatificationCase = typeof postRatificationCases.$inferInsert;

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Post-ratification amendment — append-only; authorised change to a locked entity.
 *
 * Records the before and after values for full auditability. The targeted entity
 * remains locked after the amendment (the new version has locked = true).
 */
export const postRatificationAmendments = pgTable('post_ratification_amendment', {
  id:             uuid('id').primaryKey().defaultRandom(),
  tenantId:       uuid('tenant_id').notNull().references(() => tenants.id),
  caseId:         uuid('case_id').notNull(),  // FK to post_ratification_case.id (logical)
  entityType:     text('entity_type').notNull(),  // mark | module_result | progression_decision
  entityId:       uuid('entity_id').notNull(),
  beforeValue:    jsonb('before_value').notNull(),
  afterValue:     jsonb('after_value').notNull(),
  authorisedBy:   text('authorised_by').notNull(),
  amendedAt:      timestamp('amended_at', { withTimezone: true }).notNull().defaultNow(),
  // BPR-D13: exact before/after version references (kept alongside the jsonb
  // values above for compat) so a correction can be reproduced exactly, plus
  // the distribution item created to notify downstream consumers.
  beforeVersionRef:    uuid('before_version_ref'), // FK -> source_version_reference.id, nullable
  afterVersionRef:     uuid('after_version_ref'),  // FK -> source_version_reference.id, nullable
  distributionItemId:  uuid('distribution_item_id'), // FK -> distribution_item.id, nullable
});

export type PostRatificationAmendment    = typeof postRatificationAmendments.$inferSelect;
export type NewPostRatificationAmendment = typeof postRatificationAmendments.$inferInsert;
