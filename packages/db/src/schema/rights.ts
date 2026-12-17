import { date, integer, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { pgTable } from 'drizzle-orm/pg-core';

import { persons } from './identity.js';
import { tenants } from './tenant.js';

/**
 * Individual rights, retention & disposal (BPR-D18, Stage 8, migration
 * 0052). `individual_rights_request` extends the shared `business_case`
 * primitive via `businessCaseId`. FOI stays a separate model (`foi_request`
 * in regulatory.ts) — a DSAR/individual-rights request is broader (GDPR
 * Art. 15-21) than an FOI request, but either can reference the other via
 * `sourceCaseId` at the application layer.
 */

export const individualRightsRequests = pgTable('individual_rights_request', {
  id:                     uuid('id').primaryKey().defaultRandom(),
  tenantId:               uuid('tenant_id').notNull().references(() => tenants.id),
  businessCaseId:         uuid('business_case_id').notNull(), // FK -> business_case.id (logical)
  personId:               uuid('person_id').notNull().references(() => persons.id),
  requestTypeCode:        text('request_type_code').notNull(), // access | rectification | erasure | restriction | portability | objection | complaint
  receivedAt:             timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  statutoryDeadlineDate:  date('statutory_deadline_date').notNull(),
  /** Stop-the-clock and extension (BL-288, migration 0032). */
  clockPausedAt:            timestamp('clock_paused_at', { withTimezone: true }),
  clockPauseReasonCode:     text('clock_pause_reason_code'),
  pausedDays:               integer('paused_days').notNull().default(0),
  extensionMonths:          integer('extension_months').notNull().default(0),
  extensionReasonCode:      text('extension_reason_code'),
  extensionPersonInformedAt: timestamp('extension_person_informed_at', { withTimezone: true }),
  /** A complaint's acknowledgement, due within 30 days (DPA 2018 s.164A; BL-623, migration 0033). */
  acknowledgedAt:           timestamp('acknowledged_at', { withTimezone: true }),
  /** Who opened it: a refusal, partial grant, erasure or restriction is decided by someone else (BL-481, migration 0034). */
  openedBy:                 text('opened_by'),
});

export type IndividualRightsRequest    = typeof individualRightsRequests.$inferSelect;
export type NewIndividualRightsRequest = typeof individualRightsRequests.$inferInsert;

export const rightsRequestScopes = pgTable('rights_request_scope', {
  id:                     uuid('id').primaryKey().defaultRandom(),
  tenantId:               uuid('tenant_id').notNull().references(() => tenants.id),
  individualRightsRequestId: uuid('individual_rights_request_id').notNull().references(() => individualRightsRequests.id),
  scopeEntityType:        text('scope_entity_type').notNull(),
  scopeDescription:       text('scope_description'),
});

export type RightsRequestScope    = typeof rightsRequestScopes.$inferSelect;
export type NewRightsRequestScope = typeof rightsRequestScopes.$inferInsert;

export const rightsSearchManifests = pgTable('rights_search_manifest', {
  id:                     uuid('id').primaryKey().defaultRandom(),
  tenantId:               uuid('tenant_id').notNull().references(() => tenants.id),
  individualRightsRequestId: uuid('individual_rights_request_id').notNull().references(() => individualRightsRequests.id),
  searchedSystem:         text('searched_system').notNull(),
  searchedAt:             timestamp('searched_at', { withTimezone: true }).notNull().defaultNow(),
  recordCount:            integer('record_count').notNull().default(0),
});

export type RightsSearchManifest    = typeof rightsSearchManifests.$inferSelect;
export type NewRightsSearchManifest = typeof rightsSearchManifests.$inferInsert;

export const rightsDecisions = pgTable('rights_decision', {
  id:                     uuid('id').primaryKey().defaultRandom(),
  tenantId:               uuid('tenant_id').notNull().references(() => tenants.id),
  individualRightsRequestId: uuid('individual_rights_request_id').notNull().references(() => individualRightsRequests.id),
  decisionTypeCode:       text('decision_type_code').notNull(), // granted | partially-granted | refused; a complaint: upheld | partially-upheld | not-upheld
  legalBasis:             text('legal_basis'),
  /** Why it was refused or partly granted (rights-decision-reason; Art. 12(4)); null when granted. BL-623. */
  decisionReasonCode:     text('decision_reason_code'),
  /** The DPA 2018 Sch. 2-4 exemptions relied on (rights-exemption-code), when the reason is exemption-applies. */
  exemptionCodes:         text('exemption_codes').array().notNull().default([]),
  decidedBy:              text('decided_by').notNull(),
  decidedAt:              timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
});

export type RightsDecision    = typeof rightsDecisions.$inferSelect;
export type NewRightsDecision = typeof rightsDecisions.$inferInsert;

export const processingRestrictions = pgTable('processing_restriction', {
  id:                uuid('id').primaryKey().defaultRandom(),
  tenantId:          uuid('tenant_id').notNull().references(() => tenants.id),
  personId:          uuid('person_id').notNull().references(() => persons.id),
  rightsDecisionId:  uuid('rights_decision_id').references(() => rightsDecisions.id),
  restrictionTypeCode: text('restriction_type_code').notNull(), // no-marketing | no-automated-decision | processing-paused
  appliedBy:         text('applied_by').notNull(),
  appliedAt:         timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  liftedAt:          timestamp('lifted_at', { withTimezone: true }),
  // A lift records who, why (restriction-lift-reason-code) and when the person
  // was told, which must be before the lift (Art. 18(3); BL-480).
  liftedBy:          text('lifted_by'),
  liftReasonCode:    text('lift_reason_code'),
  subjectInformedAt: timestamp('subject_informed_at', { withTimezone: true }),
});

export type ProcessingRestriction    = typeof processingRestrictions.$inferSelect;
export type NewProcessingRestriction = typeof processingRestrictions.$inferInsert;

/**
 * A DPO's release of one outbound flow from a processing-paused restriction,
 * on an Art. 18(2) ground (BL-285, SME-33). Withdrawn, never deleted.
 */
export const processingRestrictionReleases = pgTable('processing_restriction_release', {
  id:            uuid('id').primaryKey().defaultRandom(),
  tenantId:      uuid('tenant_id').notNull().references(() => tenants.id),
  restrictionId: uuid('restriction_id').notNull().references(() => processingRestrictions.id),
  flowCode:      text('flow_code').notNull(),
  groundCode:    text('ground_code').notNull(), // restriction-release-ground
  releasedBy:    text('released_by').notNull(),
  releasedAt:    timestamp('released_at', { withTimezone: true }).notNull().defaultNow(),
  withdrawnBy:   text('withdrawn_by'),
  withdrawnAt:   timestamp('withdrawn_at', { withTimezone: true }),
});

export type ProcessingRestrictionRelease = typeof processingRestrictionReleases.$inferSelect;

export const retentionSchedules = pgTable('retention_schedule', {
  id:                    uuid('id').primaryKey().defaultRandom(),
  tenantId:              uuid('tenant_id').notNull().references(() => tenants.id),
  entityType:            text('entity_type').notNull(),
  retentionPeriodMonths: text('retention_period_months').notNull(), // text to allow 'permanent'
  triggerEventCode:      text('trigger_event_code').notNull(), // end-of-study | award-conferred | request-closed
  description:           text('description'),
});

export type RetentionSchedule    = typeof retentionSchedules.$inferSelect;
export type NewRetentionSchedule = typeof retentionSchedules.$inferInsert;

export const retentionAssignments = pgTable('retention_assignment', {
  id:                     uuid('id').primaryKey().defaultRandom(),
  tenantId:               uuid('tenant_id').notNull().references(() => tenants.id),
  retentionScheduleId:    uuid('retention_schedule_id').notNull().references(() => retentionSchedules.id),
  entityType:             text('entity_type').notNull(),
  entityId:               uuid('entity_id').notNull(),
  assignedAt:             timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  scheduledDisposalDate:  date('scheduled_disposal_date'),
});

export type RetentionAssignment    = typeof retentionAssignments.$inferSelect;
export type NewRetentionAssignment = typeof retentionAssignments.$inferInsert;

export const recordHolds = pgTable('record_hold', {
  id:                    uuid('id').primaryKey().defaultRandom(),
  tenantId:              uuid('tenant_id').notNull().references(() => tenants.id),
  retentionAssignmentId: uuid('retention_assignment_id').notNull().references(() => retentionAssignments.id),
  holdReasonCode:        text('hold_reason_code').notNull(), // litigation | foi-request | dsar-in-progress | audit | academic-appeal | complaint | ombudsman-case
  appliedBy:             text('applied_by').notNull(),
  appliedAt:             timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  liftedAt:              timestamp('lifted_at', { withTimezone: true }),
  liftedBy:              text('lifted_by'), // BL-186, migration 0039
});

export type RecordHold    = typeof recordHolds.$inferSelect;
export type NewRecordHold = typeof recordHolds.$inferInsert;

/** BL-327: a two-person plan for irreversible retention disposal. */
export const retentionDisposalPlans = pgTable('retention_disposal_plan', {
  id:              uuid('id').primaryKey().defaultRandom(),
  tenantId:        uuid('tenant_id').notNull().references(() => tenants.id),
  statusCode:      text('status_code').notNull().default('prepared'), // prepared | approved | rejected | executed
  preparedBy:      text('prepared_by').notNull(),
  preparedAt:      timestamp('prepared_at', { withTimezone: true }).notNull().defaultNow(),
  approvedBy:      text('approved_by'),
  approvedAt:      timestamp('approved_at', { withTimezone: true }),
  rejectedBy:      text('rejected_by'),
  rejectedAt:      timestamp('rejected_at', { withTimezone: true }),
  rejectionReason: text('rejection_reason'),
  executedBy:      text('executed_by'),
  executedAt:      timestamp('executed_at', { withTimezone: true }),
  planHash:        text('plan_hash').notNull(),
});

export type RetentionDisposalPlan = typeof retentionDisposalPlans.$inferSelect;

export const retentionDisposalPlanItems = pgTable('retention_disposal_plan_item', {
  id:         uuid('id').primaryKey().defaultRandom(),
  tenantId:   uuid('tenant_id').notNull().references(() => tenants.id),
  planId:     uuid('plan_id').notNull().references(() => retentionDisposalPlans.id),
  personId:   uuid('person_id').notNull().references(() => persons.id),
  actionCode: text('action_code').notNull().default('anonymised'),
  /** What is disposed of (BL-551): the person, or one record class's entity. */
  recordClassCode: text('record_class_code').notNull().default('student-record'), // retention-record-class
  entityType:      text('entity_type').notNull().default('person'),               // person | individual_rights_request
  entityId:        uuid('entity_id').notNull(),
});

export const recordDispositions = pgTable('record_disposition', {
  id:                    uuid('id').primaryKey().defaultRandom(),
  tenantId:              uuid('tenant_id').notNull().references(() => tenants.id),
  retentionAssignmentId: uuid('retention_assignment_id').references(() => retentionAssignments.id),
  personId:              uuid('person_id').references(() => persons.id),
  disposalPlanId:        uuid('disposal_plan_id').references(() => retentionDisposalPlans.id),
  certificateRef:        text('certificate_ref'),
  recordClassCode:       text('record_class_code'), // retention-record-class (BL-551)
  entityType:            text('entity_type'),
  entityId:              uuid('entity_id'),
  /** BL-291: what was done to each store (class, store, action, rows), never the content. */
  targets:               jsonb('targets'),
  /** BL-291: who outside core was told (modules by event, external systems by delivery item). */
  notified:              jsonb('notified'),
  dispositionTypeCode:   text('disposition_type_code').notNull(), // anonymised | deleted | transferred
  executedAt:            timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
  executedBy:            text('executed_by').notNull(),
  evidenceRef:           text('evidence_ref'),
});

export type RecordDisposition    = typeof recordDispositions.$inferSelect;
export type NewRecordDisposition = typeof recordDispositions.$inferInsert;
