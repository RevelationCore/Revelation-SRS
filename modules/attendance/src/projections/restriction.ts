import { restrictionEffect, type DomainEventEnvelope, type OutcomeFamily, type PrivacyRestrictionChangedV1Payload, type RestrictionEffect } from '@revelation-srs/domain';
import { and, eq, sql } from 'drizzle-orm';

import type { AttendanceTx } from '../db/client.js';
import { personRestriction } from '../db/schema/person-restriction.js';

/**
 * Keeps this module's copy of a person's restriction current (ADR-040 1.6,
 * BL-597). An event older than the last one applied for the restriction (by
 * its sequence, ADR-038) is ignored, so a redelivery cannot undo a lift.
 */
export async function handleRestrictionChanged(tx: AttendanceTx, envelope: DomainEventEnvelope<PrivacyRestrictionChangedV1Payload>): Promise<void> {
  const p = envelope.payload;
  const sequence = envelope.sequence ?? null;
  await tx.insert(personRestriction).values({
    tenantId: envelope.tenantId, restrictionId: p.restrictionId, personId: p.personId, restrictionTypeCode: p.restrictionTypeCode,
    state: p.state, releasedFlowCodes: [...p.releasedFlowCodes], lastSequence: sequence, updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [personRestriction.tenantId, personRestriction.restrictionId],
    set: {
      state: p.state, releasedFlowCodes: [...p.releasedFlowCodes], restrictionTypeCode: p.restrictionTypeCode,
      lastSequence: sequence, updatedAt: new Date(),
    },
    // An older event (lower sequence) changes nothing.
    ...(sequence === null ? {} : { setWhere: sql`${personRestriction.lastSequence} IS NULL OR ${personRestriction.lastSequence} < ${sequence}` }),
  });
}

/** What the person's restrictions do to an automated outcome of this family here: apply, refer to a person, or hold. */
export async function outcomeRestriction(tx: AttendanceTx, tenantId: string, personId: string, family: OutcomeFamily): Promise<RestrictionEffect> {
  const rows = await tx.select({ restrictionTypeCode: personRestriction.restrictionTypeCode, releasedFlowCodes: personRestriction.releasedFlowCodes })
    .from(personRestriction)
    .where(and(eq(personRestriction.tenantId, tenantId), eq(personRestriction.personId, personId), eq(personRestriction.state, 'applied')));
  return restrictionEffect(rows, family);
}
