import { bigint, jsonb, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { tenants } from './tenant.js';

/**
 * Append-only, immutable audit trail.
 *
 * No RLS - readable only by the system-administrator PostgreSQL role
 * (BYPASSRLS).  Application roles access audit records via a scoped
 * service API, never by direct SELECT.
 *
 * See docs/architecture/security-architecture.md sectionAudit of Security Events.
 */
export const auditRecords = pgTable('audit_record', {
  id:                 uuid('id').primaryKey().defaultRandom(),
  tenantId:           uuid('tenant_id'),
  entityType:         text('entity_type').notNull(),
  entityId:           uuid('entity_id').notNull(),
  fieldName:          text('field_name'),
  beforeValue:        jsonb('before_value'),
  afterValue:         jsonb('after_value'),
  actionType:         text('action_type').notNull(),
  actorType:          text('actor_type').notNull(),
  actorId:            text('actor_id').notNull(),
  actorDisplayName:   text('actor_display_name'),
  occurredAt:         timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  correlationId:      uuid('correlation_id'),
  workflowInstanceId: text('workflow_instance_id'),
  reasonCode:         text('reason_code'),
  /** A system-written summary; never text a person typed (BL-489). */
  reasonText:         text('reason_text'),
  /**
   * The row that holds the reason, when it is not the audited entity itself
   * (for example the unmerge case behind a merge's reversal). Typed reasons
   * stay there, where retention and disposal reach them (BL-489).
   */
  sourceEntityType:   text('source_entity_type'),
  sourceEntityId:     uuid('source_entity_id'),
  // The hash chain (BL-286, migration 0023): one chain per tenant, and the
  // platform chain for NULL-tenant rows. The database sets these four in a
  // BEFORE INSERT trigger under a per-chain lock; whatever a caller supplies
  // is overwritten. record_hash is SHA-256 of the canonical full row
  // (audit_record_canonical, hash_version 2), linked to the previous row's
  // hash; audit_verify_chain reports gaps, broken links and altered rows.
  // Rows from before migration 0023 keep hash_version 1 (or no hash) and are
  // checked for gaps only.
  /** Gap-free position in the chain. NOT NULL in the database; the 0 here is a placeholder the trigger replaces. */
  chainSeq:           bigint('chain_seq', { mode: 'number' }).notNull().$default(() => 0),
  hashVersion:        smallint('hash_version'),
  previousRecordHash: text('previous_record_hash'),
  recordHash:         text('record_hash'),
});

export type AuditRecord    = typeof auditRecords.$inferSelect;
export type NewAuditRecord = typeof auditRecords.$inferInsert;

/** Valid values for the actionType column. */
export type AuditActionType = 'create' | 'update' | 'delete' | 'read';
/** Valid values for the actorType column. */
export type AuditActorType  = 'user' | 'system' | 'integration';

// ─────────────────────────────────────────────────────────────────────────────
// BPR-D19 — audit hardening & review (Stage 9, migration 0000_baseline (section 0004_business_process_foundations)).

export const auditPartitionSeals = pgTable('audit_partition_seal', {
  id:           uuid('id').primaryKey().defaultRandom(),
  tenantId:     uuid('tenant_id').notNull().references(() => tenants.id),
  rangeStart:   timestamp('range_start', { withTimezone: true }).notNull(),
  rangeEnd:     timestamp('range_end', { withTimezone: true }).notNull(),
  /** audit_seal_hash over the range and the chain head at range_end (BL-286). */
  sealHash:     text('seal_hash').notNull(),
  sealedAt:     timestamp('sealed_at', { withTimezone: true }).notNull().defaultNow(),
  sealedBy:     text('sealed_by').notNull(),
  /** The chain head the seal attests: the last row, by chain_seq, before range_end (0 when there is none). Null on seals made before migration 0023. */
  lastChainSeq:   bigint('last_chain_seq', { mode: 'number' }),
  lastRecordHash: text('last_record_hash'),
});

export type AuditPartitionSeal    = typeof auditPartitionSeals.$inferSelect;
export type NewAuditPartitionSeal = typeof auditPartitionSeals.$inferInsert;

/** Review case — extends the shared business_case primitive via businessCaseId. */
export const auditReviewCases = pgTable('audit_review_case', {
  id:             uuid('id').primaryKey().defaultRandom(),
  tenantId:       uuid('tenant_id').notNull().references(() => tenants.id),
  businessCaseId: uuid('business_case_id').notNull(), // FK -> business_case.id (logical)
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type AuditReviewCase    = typeof auditReviewCases.$inferSelect;
export type NewAuditReviewCase = typeof auditReviewCases.$inferInsert;

export const auditReviewFindings = pgTable('audit_review_finding', {
  id:                uuid('id').primaryKey().defaultRandom(),
  tenantId:          uuid('tenant_id').notNull().references(() => tenants.id),
  auditReviewCaseId: uuid('audit_review_case_id').notNull().references(() => auditReviewCases.id),
  auditRecordId:     uuid('audit_record_id').notNull(), // FK -> audit_record.id
  findingTypeCode:   text('finding_type_code').notNull(), // no-concern | policy-breach | tamper-suspected | investigation-required
  description:       text('description'),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type AuditReviewFinding    = typeof auditReviewFindings.$inferSelect;
export type NewAuditReviewFinding = typeof auditReviewFindings.$inferInsert;
