import { boolean, date, integer, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { w } from './wellbeing-case.js';

/**
 * SRS handoff outbox — transactional outbox for adjustment approvals.
 *
 * Written atomically with the approved status transition.  The
 * UNIQUE(idempotency_key) constraint is the exactly-once delivery guarantee:
 * even if the approve action is called multiple times, only one handoff record
 * is ever created and only one SRS submission is ever attempted.
 *
 * The background processor (or synchronous post-approve step) reads pending
 * rows and POSTs to the SRS F-WELL-SIS-01 endpoint.
 */
export const srsHandoffOutbox = w.table('srs_handoff_outbox', {
  id:                uuid('id').primaryKey().defaultRandom(),
  tenantId:          uuid('tenant_id').notNull(),
  adjustmentCaseId:  uuid('adjustment_case_id').notNull(),
  personId:          uuid('person_id').notNull(),
  idempotencyKey:    text('idempotency_key').notNull().unique(),
  payload:           jsonb('payload').notNull().$type<Record<string, unknown>>().default({}),
  statusCode:        text('status_code').notNull().default('pending'), // pending | sent | failed | cancelled | awaiting_acceptance (BL-241)
  /** BL-240: 'record' sends an approved outcome; 'withdraw' ends a core adjustment under the case's authority. */
  handoffKindCode:   text('handoff_kind_code').notNull().default('record'),
  /** For a withdrawal: the core adjustment it ends. */
  targetAdjustmentId: text('target_adjustment_id'),
  withdrawalReasonCode: text('withdrawal_reason_code'),
  /** For a withdrawal as superseded: the record hand-off whose adjustment replaces it. */
  replacementOutboxId: uuid('replacement_outbox_id'),
  attemptCount:      integer('attempt_count').notNull().default(0),
  lastAttemptedAt:   timestamp('last_attempted_at', { withTimezone: true }),
  sentAt:            timestamp('sent_at',            { withTimezone: true }),
  srsResponse:       jsonb('srs_response').$type<Record<string, unknown>>(),
  errorDetail:       text('error_detail'),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:         timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type SrsHandoffOutboxEntry    = typeof srsHandoffOutbox.$inferSelect;
export type NewSrsHandoffOutboxEntry = typeof srsHandoffOutbox.$inferInsert;

/**
 * BL-241 (SME-43): an approved adjustment offered to the student. An
 * assessment-affecting type waits for acceptance before its hand-off is
 * sent (the outbox row is 'awaiting_acceptance'); any other type is sent at
 * once and is deemed accepted unless declined by `respondBy`.
 */
export const adjustmentOffer = w.table('adjustment_offer', {
  id:                  uuid('id').primaryKey().defaultRandom(),
  tenantId:            uuid('tenant_id').notNull(),
  adjustmentCaseId:    uuid('adjustment_case_id').notNull(),
  personId:            uuid('person_id').notNull(),
  recordOutboxId:      uuid('record_outbox_id').notNull().unique(),
  adjustmentTypeCode:  text('adjustment_type_code').notNull(),
  assessmentAffecting: boolean('assessment_affecting').notNull(),
  offeredAt:           timestamp('offered_at', { withTimezone: true }).notNull().defaultNow(),
  respondBy:           date('respond_by'),
  responseCode:        text('response_code'), // accepted | declined | deemed-accepted | superseded
  shareAgreed:         boolean('share_agreed'),
  respondedBy:         text('responded_by'),
  respondedAt:         timestamp('responded_at', { withTimezone: true }),
});

export type AdjustmentOffer = typeof adjustmentOffer.$inferSelect;
