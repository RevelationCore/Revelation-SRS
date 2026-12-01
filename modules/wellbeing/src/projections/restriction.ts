import { restrictionEffect, type DomainEventEnvelope, type OutcomeFamily, type PrivacyRestrictionChangedV1Payload, type RestrictionEffect } from '@revelation-srs/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';

import type { WellbeingTx } from '../db/client.js';
import { personRestriction } from '../db/schema/person-restriction.js';

/**
 * Keeps this module's copy of a person's restriction current (ADR-040 1.6,
 * BL-597). An event older than the last one applied for the restriction (by
 * its sequence, ADR-038) is ignored, so a redelivery cannot undo a lift.
 */
export async function handleRestrictionChanged(tx: WellbeingTx, envelope: DomainEventEnvelope<PrivacyRestrictionChangedV1Payload>): Promise<void> {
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
export async function outcomeRestriction(tx: WellbeingTx, tenantId: string, personId: string, family: OutcomeFamily): Promise<RestrictionEffect> {
  const rows = await tx.select({ restrictionTypeCode: personRestriction.restrictionTypeCode, releasedFlowCodes: personRestriction.releasedFlowCodes })
    .from(personRestriction)
    .where(and(eq(personRestriction.tenantId, tenantId), eq(personRestriction.personId, personId), eq(personRestriction.state, 'applied')));
  return restrictionEffect(rows, family);
}

/**
 * Of these people, those whose processing is paused here (ADR-040 4.7,
 * BL-626): a processing-paused restriction holds the retention closure of
 * their cases. Releases are ignored: a rules:<family> release is for rule
 * runs, and closure is not one.
 */
export async function processingPausedPersons(tx: WellbeingTx, tenantId: string, personIds: readonly string[]): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const rows = await tx.selectDistinct({ personId: personRestriction.personId }).from(personRestriction).where(and(
    eq(personRestriction.tenantId, tenantId), eq(personRestriction.state, 'applied'),
    eq(personRestriction.restrictionTypeCode, 'processing-paused'), inArray(personRestriction.personId, [...personIds]),
  ));
  return new Set(rows.map((r) => r.personId));
}
