import { boolean, date, jsonb, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { tenants } from './tenant.js';

/**
 * Student status case (BPR-D04; BP-02-006/007/008/009/012), rooted on
 * business_case per ADR-023. Approval applies the change to the enrolment
 * and records the resulting enrolment_status_transition here.
 */
/** What the first decider approved and was shown, for the second person to confirm (BL-216). */
export interface RetrospectiveProposal {
  decisionReason: string;
  studentReason?: string | null;
  effectiveDate: string;
  returnDate: string | null;
  /** The UKVI awareness date the proposer recorded, carried to the confirmation (SME-80, BL-732). */
  sponsorAwareOn?: string | null;
  /** BL-215 and BL-218: the dates the proposer recorded, carried to the confirmation. */
  lastAttendanceDate?: string | null;
  expectedEndDate?: string | null;
  daysBack: number;
  limitDays: number;
  effect: RetrospectiveEffect;
}

/** The funding and reporting effect of dating a change back (SME-30). */
export interface RetrospectiveEffect {
  slcFunded: boolean;
  sponsored: boolean;
  feeLiabilities: Array<{ academicYear: string; statusCode: string; feeBandCode: string | null }>;
  notes: string[];
}

export const studentStatusCases = pgTable('student_status_case', {
  id:                          uuid('id').primaryKey().defaultRandom(),
  tenantId:                    uuid('tenant_id').notNull().references(() => tenants.id),
  businessCaseId:              uuid('business_case_id').notNull(),
  enrolmentId:                 uuid('enrolment_id').notNull(),
  personId:                    uuid('person_id').notNull(),
  caseTypeCode:                text('case_type_code').notNull(),
  initiatedByCode:             text('initiated_by_code').notNull(),
  reasonCategoryCode:          text('reason_category_code'),
  requestedEffectiveDate:      date('requested_effective_date').notNull(),
  /** BL-215: the last date of attendance given when the case was opened; the approval's default. */
  requestedLastAttendanceDate: date('requested_last_attendance_date'),
  expectedReturnDate:          date('expected_return_date'),
  destinationProgrammeId:      uuid('destination_programme_id'),
  destinationModeOfStudyCode:  text('destination_mode_of_study_code'),
  destinationStudyIntensityPercent: smallint('destination_study_intensity_percent'),
  relatedCaseId:               uuid('related_case_id'),
  institutionalOutcomeRef:     text('institutional_outcome_ref'),
  statusCode:                  text('status_code').notNull().default('requested'), // requested | approved | rejected | withdrawn
  decidedBy:                   text('decided_by'),
  decidedAt:                   timestamp('decided_at', { withTimezone: true }),
  decisionReason:              text('decision_reason'),
  /** SME-72: the reason written for the student; decisionReason is for staff and is never shown to them. */
  studentReason:               text('student_reason'),
  approvedEffectiveDate:       date('approved_effective_date'),
  /** ADR-037 item 6: an approved change rescinded before it took effect. */
  rescindedAt:                 timestamp('rescinded_at', { withTimezone: true }),
  rescindedBy:                 text('rescinded_by'),
  rescindReason:               text('rescind_reason'),
  /** BL-216 (SME-30): an approval dated beyond statusCase.retrospectiveLimitDays, held until a second person confirms it. */
  retrospectiveReasonCode:     text('retrospective_reason_code'),
  retrospectiveProposedBy:     text('retrospective_proposed_by'),
  retrospectiveProposedAt:     timestamp('retrospective_proposed_at', { withTimezone: true }),
  retrospectiveProposal:       jsonb('retrospective_proposal').$type<RetrospectiveProposal>(),
  retrospectiveConfirmedBy:    text('retrospective_confirmed_by'),
  retrospectiveConfirmedAt:    timestamp('retrospective_confirmed_at', { withTimezone: true }),
  approvedReturnDate:          date('approved_return_date'),
  /** BL-215: the last date of attendance, required to approve a withdrawal, interruption or suspension. */
  approvedLastAttendanceDate:  date('approved_last_attendance_date'),
  /** BL-218: the new expected end date, required to approve a return or transfer. */
  approvedExpectedEndDate:     date('approved_expected_end_date'),
  enrolmentStatusTransitionId: uuid('enrolment_status_transition_id'),
  createdBy:                   text('created_by').notNull(),
  /** BL-230: opened by the system when the enrolment was withdrawn or graduated. */
  openedAutomatically:         boolean('opened_automatically').notNull().default(false),
  createdAt:                   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:                   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type StudentStatusCase = typeof studentStatusCases.$inferSelect;

/** A reviewer's advice on a status case. Append-only. */
export const statusCaseAssessments = pgTable('status_case_assessment', {
  id:               uuid('id').primaryKey().defaultRandom(),
  tenantId:         uuid('tenant_id').notNull().references(() => tenants.id),
  statusCaseId:     uuid('status_case_id').notNull().references(() => studentStatusCases.id),
  assessorRoleCode: text('assessor_role_code').notNull(),
  outcomeCode:      text('outcome_code').notNull(),
  note:             text('note'),
  assessedBy:       text('assessed_by').notNull(),
  assessedAt:       timestamp('assessed_at', { withTimezone: true }).notNull().defaultNow(),
});

export type StatusCaseAssessment = typeof statusCaseAssessments.$inferSelect;

/** A condition imposed by a status decision, e.g. a return condition. */
export const statusCaseConditions = pgTable('status_case_condition', {
  id:                uuid('id').primaryKey().defaultRandom(),
  tenantId:          uuid('tenant_id').notNull().references(() => tenants.id),
  statusCaseId:      uuid('status_case_id').notNull().references(() => studentStatusCases.id),
  conditionTypeCode: text('condition_type_code').notNull(),
  description:       text('description').notNull(),
  dueDate:           date('due_date'),
  statusCode:        text('status_code').notNull().default('open'), // open | met | waived
  evidenceRef:       text('evidence_ref'),
  resolvedBy:        text('resolved_by'),
  resolvedAt:        timestamp('resolved_at', { withTimezone: true }),
  resolutionNote:    text('resolution_note'),
  /** BL-230: the role that owns the item, whether a person added it or it was generated, and what from. */
  ownerRoleCode:     text('owner_role_code'),
  sourceCode:        text('source_code').notNull().default('manual'), // manual | generated
  sourceRef:         text('source_ref'),
  createdBy:         text('created_by').notNull(),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type StatusCaseCondition = typeof statusCaseConditions.$inferSelect;
