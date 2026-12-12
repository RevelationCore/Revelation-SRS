import { jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { pgTable } from 'drizzle-orm/pg-core';

import { tenants } from './tenant.js';

/**
 * An automated outcome a restriction stopped (ADR-040 decision 4,
 * migration 0031): held while processing is paused, or referred to a person
 * under no-automated-decision. Applied only by a person's review.
 */
export const automatedOutcomes = pgTable('automated_outcome', {
  id:                 uuid('id').primaryKey().defaultRandom(),
  tenantId:           uuid('tenant_id').notNull().references(() => tenants.id),
  personId:           uuid('person_id').notNull(),
  siteCode:           text('site_code').notNull(),
  familyCode:         text('family_code').notNull(),
  subjectType:        text('subject_type').notNull(),
  subjectId:          uuid('subject_id').notNull(),
  proposed:           jsonb('proposed').notNull().$type<Record<string, unknown>>(),
  statusCode:         text('status_code').notNull(), // held | referred | in-review | applied | rejected
  restrictionId:      uuid('restriction_id'),
  decisionRoleCode:   text('decision_role_code').notNull(),
  workflowInstanceId: uuid('workflow_instance_id'),
  decidedBy:          text('decided_by'),
  decidedAt:          timestamp('decided_at', { withTimezone: true }),
  createdAt:          timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type AutomatedOutcome = typeof automatedOutcomes.$inferSelect;
