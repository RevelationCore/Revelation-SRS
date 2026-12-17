import { text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { pgTable } from 'drizzle-orm/pg-core';

import { tenants } from './tenant.js';

/**
 * A deadline that must act when it passes (ADR-039 decision 3, ADR-041;
 * migration 0027). Written, moved and closed only by its domain service, in
 * the case change's transaction; warned and marked missed by the
 * case-deadlines sweep. The rows are the staff role queue.
 */
export const caseDeadlines = pgTable('case_deadline', {
  id:                  uuid('id').primaryKey().defaultRandom(),
  tenantId:            uuid('tenant_id').notNull().references(() => tenants.id),
  businessCaseId:      uuid('business_case_id'),
  subjectType:         text('subject_type').notNull(),
  subjectId:           uuid('subject_id').notNull(),
  processId:           text('process_id').notNull(),
  deadlineTypeCode:    text('deadline_type_code').notNull(),
  dueAt:               timestamp('due_at', { withTimezone: true }).notNull(),
  warnAt:              timestamp('warn_at', { withTimezone: true }),
  ownerRoleCode:       text('owner_role_code').notNull(),
  ownerActorId:        text('owner_actor_id'),
  statusCode:          text('status_code').notNull().default('open'), // open | met | missed | cancelled
  warnedAt:            timestamp('warned_at', { withTimezone: true }),
  missedAt:            timestamp('missed_at', { withTimezone: true }),
  escalatedToRoleCode: text('escalated_to_role_code'),
  closedAt:            timestamp('closed_at', { withTimezone: true }),
  closedBy:            text('closed_by'),
  createdAt:           timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type CaseDeadline = typeof caseDeadlines.$inferSelect;
