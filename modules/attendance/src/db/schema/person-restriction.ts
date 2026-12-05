import { bigint, text, timestamp, uuid, primaryKey } from 'drizzle-orm/pg-core';

import { a } from './attendance-schema.js';

/**
 * A person's processing restrictions as core last reported them
 * (srs.privacy.restriction-changed; ADR-040 1.6, BL-597). The module's
 * automated outcomes check it with restrictionEffect.
 */
export const personRestriction = a.table('person_restriction', {
  tenantId:            uuid('tenant_id').notNull(),
  restrictionId:       uuid('restriction_id').notNull(),
  personId:            uuid('person_id').notNull(),
  restrictionTypeCode: text('restriction_type_code').notNull(),
  state:               text('state').notNull().$type<'applied' | 'lifted'>(),
  releasedFlowCodes:   text('released_flow_codes').array().notNull().default([]),
  lastSequence:        bigint('last_sequence', { mode: 'number' }),
  updatedAt:           timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.tenantId, t.restrictionId] })]);
