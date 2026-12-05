import { persons, tenants, withTenantContext, type Db, type TenantScopedDb, enrolmentCurrentSql } from '@revelation-srs/db';
import { and, eq, sql } from 'drizzle-orm';

import { RESTRICTION_NOTICE_SUBJECT, type DeliveryService } from '../delivery/delivery-service.js';
import { findFlow } from '../delivery/flows.js';
import { clockNow } from '../clock.js';

import { CONTRACT_FLOWS, RETURN_FLOWS } from './regulatory-holds.js';
import { ADJUSTMENT_TARGET_FLOWS } from './outbound-register.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/** A recipient of a person's data: the flow it went by, and the system it went to. */
export interface Recipient { flowCode: string; targetSystem: string }

/**
 * Who has been sent a person's data (UK GDPR Art. 19; ADR-040 decision 3.1,
 * BL-602), read from the ledgers rather than kept separately:
 *   - delivery items about the person published (connected) or delivered;
 *   - adjustment instructions to an external target that were published;
 *   - per-person regulator and partner lines that were sent;
 *   - records in a HESA return or regulatory collection that was submitted.
 * Lines held throughout, superseded before they went, and the notices
 * themselves are not recipients. The same answer serves the student's own
 * Art. 19 request to be told the recipients.
 */
export async function recipientsForPerson(tx: TenantScopedDb, tenantId: string, personId: string): Promise<Recipient[]> {
  const rows = await tx.execute(sql`
    SELECT DISTINCT flow_code, target_system FROM delivery_item
    WHERE tenant_id = ${tenantId}::uuid AND person_id = ${personId}::uuid AND subject_type <> ${RESTRICTION_NOTICE_SUBJECT}
      AND ((fulfilment_mode_code = 'connected' AND request_published_at IS NOT NULL) OR status_code = 'delivered')
    UNION
    SELECT DISTINCT NULL, d.target_system FROM adjustment_distribution d JOIN reasonable_adjustment a ON a.id = d.adjustment_id AND a.recorded_until IS NULL
    WHERE d.tenant_id = ${tenantId}::uuid AND a.person_id = ${personId}::uuid AND d.request_published_at IS NOT NULL
    UNION
    SELECT DISTINCT 'contract:' || contract_id, NULL FROM integration_exchange
    WHERE tenant_id = ${tenantId}::uuid AND person_id = ${personId}::uuid AND direction_code = 'outbound' AND status_code IN ('sent', 'reconciled', 'mismatch')
    UNION
    SELECT ${RETURN_FLOWS.hesa}, 'hesa' WHERE EXISTS (
      SELECT 1 FROM hesa_student_return_record r JOIN hesa_student_return h ON h.id = r.hesa_student_return_id
      WHERE h.tenant_id = ${tenantId}::uuid AND h.status_code = 'submitted' AND r.record_payload ->> '_personId' = ${personId})
    UNION
    SELECT ${RETURN_FLOWS.collections}, 'regulator' WHERE EXISTS (
      SELECT 1 FROM regulatory_record r JOIN collection_snapshot s ON s.id = r.collection_snapshot_id JOIN regulatory_collection c ON c.id = s.regulatory_collection_id
      JOIN enrolment e ON e.id = r.enrolment_id AND ${enrolmentCurrentSql('e')}
      WHERE c.tenant_id = ${tenantId}::uuid AND c.status_code = 'submitted' AND e.person_id = ${personId}::uuid)`) as unknown as Array<{ flow_code: string | null; target_system: string | null }>;
  const out = new Map<string, Recipient>();
  for (const r of rows) {
    let flowCode = r.flow_code;
    if (flowCode === null && r.target_system) flowCode = ADJUSTMENT_TARGET_FLOWS[r.target_system] ?? null; // first-party targets are not recipients
    if (flowCode?.startsWith('contract:')) flowCode = CONTRACT_FLOWS[flowCode.slice('contract:'.length)] ?? null;
    if (!flowCode) continue;
    const flow = findFlow(flowCode);
    if (flow) out.set(flowCode, { flowCode, targetSystem: flow.targetSystem });
  }
  return [...out.values()].sort((a, b) => a.flowCode.localeCompare(b.flowCode));
}

export type RestrictionNoticeKind = 'restriction-applied' | 'restriction-lifted';

/**
 * Art. 19 notices (ADR-040 decision 3.2-3.5): one delivery item per
 * recipient, on the flow the data went by, in the transaction that applies
 * or lifts the restriction. The payload is the recipient's reference for
 * the person and the restriction id, with no reason. A delivery flow uses
 * its configured mode; a notice-only flow is a manual task for the data
 * protection team. Never held.
 */
export class RestrictionNotices {
  constructor(private readonly db: Db, private readonly delivery: DeliveryService) {}

  async recipients(tenantId: string, personId: string): Promise<Recipient[]> {
    return withTenantContext(this.db, tenantId, (tx) => recipientsForPerson(tx, tenantId, personId));
  }

  /** In the apply transaction: tell every recipient. Returns how many notices. */
  async applied(tx: TenantScopedDb, tenantId: string, restrictionId: string, personId: string): Promise<number> {
    const recipients = await recipientsForPerson(tx, tenantId, personId);
    for (const r of recipients) await this.#notice(tx, tenantId, restrictionId, personId, r, 'restriction-applied');
    return recipients.length;
  }

  /**
   * In the lift transaction: tell each recipient that was told of the
   * restriction that it is lifted, unless privacy.restriction.notifyRecipientsOnLift
   * is false (ADR-040 3.5; default true).
   */
  async lifted(tx: TenantScopedDb, tenantId: string, restrictionId: string, personId: string): Promise<number> {
    if (!await this.#notifyOnLift(tx, tenantId)) return 0;
    const told = await tx.execute(sql`
      SELECT DISTINCT flow_code, target_system FROM delivery_item
      WHERE tenant_id = ${tenantId}::uuid AND subject_type = ${RESTRICTION_NOTICE_SUBJECT} AND subject_id = ${restrictionId}::uuid
        AND payload ->> 'notice' = 'restriction-applied'`) as unknown as Array<{ flow_code: string; target_system: string }>;
    for (const r of told) await this.#notice(tx, tenantId, restrictionId, personId, { flowCode: r.flow_code, targetSystem: r.target_system }, 'restriction-lifted');
    return told.length;
  }

  async #notice(tx: TenantScopedDb, tenantId: string, restrictionId: string, personId: string, r: Recipient, notice: RestrictionNoticeKind): Promise<void> {
    const [person] = await tx.select({ studentNumber: persons.studentNumber }).from(persons)
      .where(and(eq(persons.id, personId as Uuid), eq(persons.tenantId, tenantId as Uuid))).limit(1);
    const kind = notice === 'restriction-applied' ? 'applied' : 'lifted';
    await this.delivery.requestIn(tx, tenantId, {
      flowCode: r.flowCode,
      subjectType: RESTRICTION_NOTICE_SUBJECT,
      subjectId: restrictionId,
      personId,
      idempotencyKey: `restriction:${restrictionId}:${kind}`,
      payload: { notice, personRef: person?.studentNumber ?? null, restrictionId, effectiveAt: clockNow().toISOString() },
      summary: `Tell the ${findFlow(r.flowCode)?.targetLabel ?? r.targetSystem} that processing of a student's data is ${kind === 'applied' ? 'restricted' : 'no longer restricted'} (Art. 19)`,
    });
  }

  async #notifyOnLift(tx: TenantScopedDb, tenantId: string): Promise<boolean> {
    const [row] = await tx.select({ configuration: tenants.configuration }).from(tenants).where(eq(tenants.id, tenantId as Uuid)).limit(1);
    const restriction = (((row?.configuration?.['privacy'] ?? {}) as Record<string, unknown>)['restriction'] ?? {}) as Record<string, unknown>;
    return restriction['notifyRecipientsOnLift'] !== false;
  }
}
