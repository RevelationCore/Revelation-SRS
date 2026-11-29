import { sql } from 'drizzle-orm';
import { withTenantContext, type Db, type TenantScopedDb } from '@revelation-srs/db';

import { DELIVERY_FLOWS } from '../delivery/flows.js';

/** Email and template communications about a person (EmailService, CommunicationService). */
export const COMMUNICATIONS_FLOW = 'communications';

/**
 * Outbound flows a processing-paused restriction stops (BL-285, SME-33),
 * beyond the delivery-ledger flows: each is a code the DPO can release on an
 * Art. 18(2) ground. A mechanism is listed here once it consults the guard.
 */
/**
 * Adjustment targets that are external systems, by their reference-model
 * flow. The exams target is the SRS itself and attendance is an SRS module,
 * so applying the person's adjustments there is the institution's own
 * processing and is not held.
 */
export const ADJUSTMENT_TARGET_FLOWS: Readonly<Record<string, string>> = { vle: 'F-SIS-VLE-02' };

export const OTHER_OUTBOUND_FLOWS: ReadonlyArray<{ flowCode: string; name: string }> = [
  { flowCode: COMMUNICATIONS_FLOW, name: 'Email and template communications about the person, other than about their rights request' },
  { flowCode: 'F-SIS-VLE-02', name: 'Reasonable adjustment instructions to the VLE' },
];

/** Every flow code a release may name. */
export function outboundFlowCodes(): string[] {
  return [...DELIVERY_FLOWS.map((f) => f.flowCode), ...OTHER_OUTBOUND_FLOWS.map((f) => f.flowCode)];
}

export interface ActiveRestriction {
  restrictionId:       string;
  restrictionTypeCode: string;
  appliedAt:           Date;
  /** Flows the DPO has released, with the Art. 18(2) ground. */
  releases:            Array<{ releaseId: string; flowCode: string; groundCode: string; releasedBy: string; releasedAt: Date }>;
}

/**
 * Answers whether processing about a person may go out (UK GDPR Art. 18).
 * A processing-paused restriction blocks every outbound flow unless the DPO
 * has released that flow for that restriction. Storage, the rights case,
 * security and audit, and the person's own portal access are never asked
 * about: they are always allowed.
 */
export class RestrictionGuard {
  constructor(private readonly db: Db) {}

  /** The restriction blocking `flowCode` for the person, in the caller's tenant transaction, or null when it may go. */
  async blockingIn(tx: TenantScopedDb, tenantId: string, personId: string, flowCode: string): Promise<string | null> {
    const [row] = await tx.execute(sql`
      SELECT r.id FROM processing_restriction r
      WHERE r.tenant_id = ${tenantId}::uuid AND r.person_id = ${personId}::uuid
        AND r.lifted_at IS NULL AND r.restriction_type_code = 'processing-paused'
        AND NOT EXISTS (
          SELECT 1 FROM processing_restriction_release x
          WHERE x.restriction_id = r.id AND x.flow_code = ${flowCode} AND x.withdrawn_at IS NULL)
      ORDER BY r.applied_at
      LIMIT 1`) as unknown as Array<{ id: string }>;
    return row?.id ?? null;
  }

  async blocking(tenantId: string, personId: string, flowCode: string): Promise<string | null> {
    return withTenantContext(this.db, tenantId, (tx) => this.blockingIn(tx, tenantId, personId, flowCode));
  }

  /** A person's restrictions in force, with their releases: shown wherever the record is (ICO: systems show the restriction). */
  async active(tenantId: string, personId: string): Promise<ActiveRestriction[]> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT r.id, r.restriction_type_code, r.applied_at,
             x.id AS release_id, x.flow_code, x.ground_code, x.released_by, x.released_at
      FROM processing_restriction r
      LEFT JOIN processing_restriction_release x ON x.restriction_id = r.id AND x.withdrawn_at IS NULL
      WHERE r.tenant_id = ${tenantId}::uuid AND r.person_id = ${personId}::uuid AND r.lifted_at IS NULL
      ORDER BY r.applied_at, x.released_at`)) as unknown as Array<{
        id: string; restriction_type_code: string; applied_at: Date | string;
        release_id: string | null; flow_code: string | null; ground_code: string | null; released_by: string | null; released_at: Date | string | null;
      }>;
    const byId = new Map<string, ActiveRestriction>();
    for (const r of rows) {
      const entry = byId.get(r.id) ?? { restrictionId: r.id, restrictionTypeCode: r.restriction_type_code, appliedAt: new Date(r.applied_at), releases: [] };
      if (r.release_id) {
        entry.releases.push({ releaseId: r.release_id, flowCode: r.flow_code!, groundCode: r.ground_code!, releasedBy: r.released_by!, releasedAt: new Date(r.released_at!) });
      }
      byId.set(r.id, entry);
    }
    return [...byId.values()];
  }
}
