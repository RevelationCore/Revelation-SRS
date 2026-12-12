import { type TenantScopedDb } from '@revelation-srs/db';
import { sql } from 'drizzle-orm';

import type { DeliveryService } from '../delivery-service.js';
import { DELIVERY_FLOWS } from '../flows.js';

/**
 * BL-291 (BP-08 pre-review R08-4, ADR-019): when a person is anonymised,
 * every outbound flow that has delivered something about them gets a
 * person-anonymised notice, in the disposal's transaction, so the target can
 * dispose of what it holds. Each is a delivery item: its acknowledgement is
 * the ledger's, on the usual reply route. A minor version of each flow's
 * contract, like person-merged: a target that does not know messageType can
 * ignore it. Flows that carry only restriction notices are not told.
 */
export async function requestDisposalNotices(delivery: DeliveryService, tx: TenantScopedDb, tenantId: string, input: {
  personId: string; certificateRef: string; planId: string; effectiveAt: Date;
}): Promise<string[]> {
  const delivered = await tx.execute(sql`SELECT DISTINCT flow_code FROM delivery_item
    WHERE tenant_id = ${tenantId}::uuid AND person_id = ${input.personId}::uuid AND status_code = 'delivered'`) as unknown as Array<{ flow_code: string }>;
  const flows = delivered.map((d) => d.flow_code)
    .filter((f) => DELIVERY_FLOWS.some((d) => d.flowCode === f && d.producer !== 'notice-only')).sort();
  const [person] = await tx.execute(sql`SELECT student_number FROM person WHERE tenant_id = ${tenantId}::uuid AND id = ${input.personId}::uuid`) as unknown as Array<{ student_number: string | null }>;
  const studentNumber = person?.student_number ?? null;
  for (const flowCode of flows) {
    await delivery.requestIn(tx, tenantId, {
      flowCode, subjectType: 'person-disposal', subjectId: input.personId, personId: input.personId,
      idempotencyKey: `person-anonymised:${input.certificateRef}`,
      payload: {
        messageType: 'person-anonymised', personId: input.personId, studentNumber,
        certificateRef: input.certificateRef, effectiveAt: input.effectiveAt.toISOString(),
      },
      summary: `Record ${studentNumber ?? input.personId} has passed its retention period and was anonymised (${input.certificateRef}): dispose of what you hold about it`,
    });
  }
  return flows;
}
