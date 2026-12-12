import { applyModuleDisposal, type DisposalSqlKit, type DomainEventEnvelope, type ModuleDisposalTarget, type PrivacyPersonAnonymisedV1Payload } from '@revelation-srs/domain';
import { sql, type SQLWrapper } from 'drizzle-orm';

import type { WellbeingTx } from '../db/client.js';
import { WELLBEING_DISPOSAL_INVENTORY } from '../disposal-inventory.js';
import { appendAudit } from '../repositories/audit-log-repository.js';

/**
 * BL-291: core has anonymised the person (every record class past its
 * period, nothing holding them). Apply WELLBEING_DISPOSAL_INVENTORY to what
 * this module holds about them, and record what was done, never the content.
 * Applying it twice changes nothing further.
 */
export async function handlePersonAnonymised(tx: WellbeingTx, envelope: DomainEventEnvelope<PrivacyPersonAnonymisedV1Payload>): Promise<ModuleDisposalTarget[]> {
  const p = envelope.payload;
  const kit: DisposalSqlKit<SQLWrapper> = { sql: sql, execute: (q) => tx.execute(q) };
  const targets = await applyModuleDisposal(kit, { schema: 'wellbeing', inventory: WELLBEING_DISPOSAL_INVENTORY, tenantId: envelope.tenantId, personId: p.personId });
  await appendAudit(tx, {
    tenantId: envelope.tenantId, actorId: 'system:retention-disposal', actionCode: 'write', resourceType: 'person-disposal',
    resourceId: p.planId, personId: p.personId,
    context: { certificateRef: p.certificateRef, targets, eventId: envelope.id },
  });
  return targets;
}
