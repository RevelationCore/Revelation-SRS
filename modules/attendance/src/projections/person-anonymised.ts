import { applyModuleDisposal, type DisposalSqlKit, type DomainEventEnvelope, type ModuleDisposalTarget, type PrivacyPersonAnonymisedV1Payload } from '@revelation-srs/domain';
import { sql, type SQLWrapper } from 'drizzle-orm';

import type { AttendanceTx } from '../db/client.js';
import { ATTENDANCE_DISPOSAL_INVENTORY } from '../disposal-inventory.js';

/**
 * BL-291: core has anonymised the person (every record class past its
 * period, nothing holding them). Apply ATTENDANCE_DISPOSAL_INVENTORY; the
 * consumer's event_log records that it was applied. Applying it twice
 * changes nothing further.
 */
export async function handlePersonAnonymised(tx: AttendanceTx, envelope: DomainEventEnvelope<PrivacyPersonAnonymisedV1Payload>): Promise<ModuleDisposalTarget[]> {
  const kit: DisposalSqlKit<SQLWrapper> = { sql: sql, execute: (q) => tx.execute(q) };
  return applyModuleDisposal(kit, { schema: 'attendance', inventory: ATTENDANCE_DISPOSAL_INVENTORY, tenantId: envelope.tenantId, personId: envelope.payload.personId });
}
