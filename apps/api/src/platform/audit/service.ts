import { randomUUID } from 'node:crypto';

import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { auditRecords, withTenantContext } from '@revelation-srs/db';
import { ValidationError } from '@revelation-srs/domain';
import type { AuditActionType, AuditActorType, Db, TenantScopedDb } from '@revelation-srs/db';

import { clockNow } from '../clock.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export interface AuditLogEntryDto {
  id:                 string;
  tenantId:           string | null;
  entityType:         string;
  entityId:           string;
  fieldName:          string | null;
  beforeValue:        unknown;
  afterValue:         unknown;
  actionType:         string;
  actorType:          string;
  actorId:            string;
  actorDisplayName:   string | null;
  occurredAt:         string;
  correlationId:      string | null;
  workflowInstanceId: string | null;
  reasonCode:         string | null;
  reasonText:         string | null;
  sourceEntityType:   string | null;
  sourceEntityId:     string | null;
}

export interface AuditEntry {
  tenantId?:           string;
  entityType:          string;
  entityId:            string;
  fieldName?:          string;
  beforeValue?:        unknown;
  afterValue?:         unknown;
  actionType:          AuditActionType;
  actorType:           AuditActorType;
  actorId:             string;
  actorDisplayName?:   string;
  correlationId?:      string;
  workflowInstanceId?: string;
  reasonCode?:         string;
  /**
   * A summary the system writes from codes and identifiers. Never text a
   * person typed: that stays on the source row (BL-489; guarded by
   * apps/api/test/architecture/audit-free-text.test.ts).
   */
  reasonText?:         string;
  /** The row holding the reason, when it is not the audited entity (BL-489). */
  source?:             { entityType: string; entityId: string };
}

/**
 * Appends an audit record.
 *
 * Must be called for every write operation and for reads of sensitive /
 * special-category data as defined by the data subject register.
 *
 * Row-level security keeps each tenant's audit trail to that tenant, and the
 * platform (NULL-tenant) chain to work done outside any tenant context. The
 * application role may insert and read audit rows but never update, delete
 * or truncate them.
 */
export interface AuditSeal { sealId: string; sealHash: string; lastChainSeq: number; lastRecordHash: string | null }

export interface ChainProblem { chainSeq?: number; sealId?: string; problem: string }

export interface ChainVerification {
  /** null for the platform chain */
  tenantId: string | null;
  problems: ChainProblem[];
  head: { chainSeq: number; recordHash: string | null } | null;
}

export class AuditService {
  constructor(private readonly db: Db) {}

  async listByEntity(
    tenantId: string,
    entityType: string,
    entityId: string,
    opts: { limit?: number; before?: string } = {},
  ): Promise<AuditLogEntryDto[]> {
    const limit = Math.min(opts.limit ?? 50, 200);
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx
      .select()
      .from(auditRecords)
      .where(
        and(
          eq(auditRecords.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          eq(auditRecords.entityType, entityType),
          eq(auditRecords.entityId,   entityId as `${string}-${string}-${string}-${string}-${string}`),
          ...(opts.before ? [lt(auditRecords.occurredAt, new Date(opts.before))] : []),
        ),
      )
      .orderBy(desc(auditRecords.occurredAt))
      .limit(limit));

    return rows.map((r) => ({
      id:                 r.id,
      tenantId:           r.tenantId,
      entityType:         r.entityType,
      entityId:           r.entityId,
      fieldName:          r.fieldName,
      beforeValue:        r.beforeValue,
      afterValue:         r.afterValue,
      actionType:         r.actionType,
      actorType:          r.actorType,
      actorId:            r.actorId,
      actorDisplayName:   r.actorDisplayName,
      occurredAt:         r.occurredAt.toISOString(),
      correlationId:      r.correlationId,
      workflowInstanceId: r.workflowInstanceId,
      reasonCode:         r.reasonCode,
      reasonText:         r.reasonText,
      sourceEntityType:   r.sourceEntityType,
      sourceEntityId:     r.sourceEntityId,
    }));
  }

  /**
   * Appends one audit row. The database chains it (BL-286): a trigger takes
   * the chain's lock, numbers the row, links the previous row's hash and
   * hashes the full row, so no caller computes or can forge the chain.
   */
  async record(entry: AuditEntry, outerTx?: TenantScopedDb): Promise<void> {
    const tenantId   = (entry.tenantId ?? null) as Uuid | null;
    const occurredAt = clockNow();

    // With outerTx, the audit row commits or rolls back with the caller's
    // change (used by workflow activities that must be all-or-nothing).
    const write = async (tx: TenantScopedDb): Promise<void> => {
      await tx.insert(auditRecords).values({
        tenantId,
        entityType:         entry.entityType,
        entityId:           entry.entityId as Uuid,
        fieldName:          entry.fieldName ?? null,
        beforeValue:        entry.beforeValue ?? null,
        afterValue:         entry.afterValue ?? null,
        actionType:         entry.actionType,
        actorType:          entry.actorType,
        actorId:            entry.actorId,
        actorDisplayName:   entry.actorDisplayName ?? null,
        occurredAt,
        correlationId:      entry.correlationId as Uuid | null ?? null,
        workflowInstanceId: entry.workflowInstanceId ?? null,
        reasonCode:         entry.reasonCode ?? null,
        reasonText:         entry.reasonText ?? null,
        sourceEntityType:   entry.source?.entityType ?? null,
        sourceEntityId:     (entry.source?.entityId ?? null) as Uuid | null,
      });
    };

    // A tenant's rows are written in that tenant's context; the platform
    // (NULL-tenant) chain only outside any tenant context (see the RLS
    // policies in migration 0001_security_identity_and_adjustments, originally 0001_security_and_tenant_isolation).
    if (outerTx) await write(outerTx);
    else if (tenantId) await withTenantContext(this.db, tenantId, write);
    else await this.db.transaction(write);
  }

  /**
   * Seals a closed range of a tenant's chain (BL-286): the seal records the
   * chain head at rangeEnd (the last row, by chain_seq, that occurred before
   * it) and a hash over the range and that head, so a later change to that
   * row, or to any row before it, is detectable. A range must have ended.
   */
  async sealPartition(tenantId: string, rangeStart: Date, rangeEnd: Date, sealedBy: string): Promise<AuditSeal> {
    if (!(rangeStart < rangeEnd)) throw new ValidationError('rangeStart must be before rangeEnd');
    if (rangeEnd > clockNow()) throw new ValidationError('Only a range that has ended can be sealed');
    const seal = await withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.execute(sql`
        WITH head AS (
          SELECT chain_seq, record_hash FROM audit_record
          WHERE tenant_id = ${tenantId}::uuid AND occurred_at < ${rangeEnd.toISOString()}::timestamptz
          ORDER BY chain_seq DESC LIMIT 1
        ), v AS (
          SELECT COALESCE((SELECT chain_seq FROM head), 0) AS seq, (SELECT record_hash FROM head) AS hash
        )
        INSERT INTO audit_partition_seal (id, tenant_id, range_start, range_end, seal_hash, sealed_at, sealed_by, last_chain_seq, last_record_hash)
        SELECT ${randomUUID()}::uuid, ${tenantId}::uuid, ${rangeStart.toISOString()}::timestamptz, ${rangeEnd.toISOString()}::timestamptz,
               audit_seal_hash(${tenantId}::uuid, ${rangeStart.toISOString()}::timestamptz, ${rangeEnd.toISOString()}::timestamptz, v.seq, v.hash),
               ${clockNow().toISOString()}::timestamptz, ${sealedBy}, v.seq, v.hash
        FROM v
        RETURNING id, seal_hash, last_chain_seq, last_record_hash
      `) as unknown as Array<{ id: string; seal_hash: string; last_chain_seq: string | number; last_record_hash: string | null }>;
      return { sealId: row!.id, sealHash: row!.seal_hash, lastChainSeq: Number(row!.last_chain_seq), lastRecordHash: row!.last_record_hash };
    });
    return seal;
  }

  /**
   * Checks one chain and, for a tenant, its seals (BL-286). NULL is the
   * platform chain, read outside any tenant context. Returns the problems
   * found (none when intact) and the chain head, which the caller anchors
   * outside the database.
   */
  async verifyChain(tenantId: string | null, limit = 50): Promise<ChainVerification> {
    const run = async (tx: TenantScopedDb): Promise<ChainVerification> => {
      const rows = await tx.execute(sql`SELECT chain_seq, problem FROM audit_verify_chain(${tenantId}::uuid) LIMIT ${limit}`) as unknown as Array<{ chain_seq: string | number; problem: string }>;
      const seals = tenantId
        ? await tx.execute(sql`SELECT seal_id, problem FROM audit_verify_seals(${tenantId}::uuid) LIMIT ${limit}`) as unknown as Array<{ seal_id: string; problem: string }>
        : [];
      const [head] = await tx.execute(sql`
        SELECT chain_seq, record_hash FROM audit_record
        WHERE COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(${tenantId}::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
        ORDER BY chain_seq DESC LIMIT 1`) as unknown as Array<{ chain_seq: string | number; record_hash: string | null }>;
      return {
        tenantId,
        problems: [
          ...rows.map((r) => ({ chainSeq: Number(r.chain_seq), problem: r.problem })),
          ...seals.map((s) => ({ sealId: s.seal_id, problem: s.problem })),
        ],
        head: head ? { chainSeq: Number(head.chain_seq), recordHash: head.record_hash } : null,
      };
    };
    return tenantId ? withTenantContext(this.db, tenantId, run) : this.db.transaction(run);
  }
}
