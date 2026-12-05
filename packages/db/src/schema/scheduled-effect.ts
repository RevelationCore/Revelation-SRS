import { integer, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { pgTable } from 'drizzle-orm/pg-core';

import { tenants } from './tenant.js';

/**
 * A side effect of an effective-dated change, applied when the change takes
 * effect (ADR-037 item 5; migration 0042). Written in the change's
 * transaction; applied at once when effective_at has passed, otherwise by the
 * worker's reconcile sweep; idempotent by change_key; cancelled when a
 * pending change is rescinded. Applied or cancelled, never deleted.
 */
export const scheduledEffects = pgTable('scheduled_effect', {
  id:           uuid('id').primaryKey().defaultRandom(),
  tenantId:     uuid('tenant_id').notNull().references(() => tenants.id),
  entityType:   text('entity_type').notNull(),
  entityId:     uuid('entity_id').notNull(),
  versionId:    uuid('version_id'),
  /** Value set scheduled-effect-kind: status | arrangement | fee-status. */
  changeKind:   text('change_kind').notNull(),
  changeKey:    text('change_key').notNull(),
  effectiveAt:  timestamp('effective_at', { withTimezone: true }).notNull(),
  payload:      jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  appliedAt:    timestamp('applied_at', { withTimezone: true }),
  cancelledAt:  timestamp('cancelled_at', { withTimezone: true }),
  cancelledBy:  text('cancelled_by'),
  cancelReason: text('cancel_reason'),
  attempts:     integer('attempts').notNull().default(0),
  lastError:    text('last_error'),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ScheduledEffect = typeof scheduledEffects.$inferSelect;
