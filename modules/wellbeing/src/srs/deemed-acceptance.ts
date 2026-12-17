import type { WellbeingTx } from '../db/client.js';
import { outcomeRestriction } from '../projections/restriction.js';
import { appendAudit } from '../repositories/audit-log-repository.js';
import { listOffersDueForDeeming, recordOfferResponse } from '../repositories/srs-handoff-repository.js';

/** The actor recorded on an acceptance the module deems. */
export const DEEMED_ACCEPTANCE_ACTOR = 'system:deemed-acceptance';

/**
 * BL-241 (SME-43): an adjustment that does not change how the student is
 * assessed was sent to the SRS when approved; once the period to decline it
 * has passed unanswered, acceptance is deemed. That is an automated outcome
 * (ADR-040 4.2, site 'adjustments.deemed-acceptance'): a no-automated-decision
 * restriction refers it to an adviser, and processing-paused holds it; either
 * way it stays open for a person to settle.
 */
export async function deemDueOffers(tx: WellbeingTx, tenantId: string, today: string): Promise<{ deemed: number; referred: number; held: number }> {
  let deemed = 0; let referred = 0; let held = 0;
  for (const offer of await listOffersDueForDeeming(tx, tenantId, today)) {
    const effect = await outcomeRestriction(tx, tenantId, offer.personId, 'adjustments');
    if (effect === 'refer') { referred += 1; continue; }
    if (effect === 'hold') { held += 1; continue; }
    if (!await recordOfferResponse(tx, offer.id, 'deemed-accepted', DEEMED_ACCEPTANCE_ACTOR, null)) continue;
    await appendAudit(tx, {
      tenantId, actorId: DEEMED_ACCEPTANCE_ACTOR, actionCode: 'write', resourceType: 'disability-case',
      resourceId: offer.adjustmentCaseId, personId: offer.personId,
      context: { action: 'offer-response', response: 'deemed-accepted', site: 'adjustments.deemed-acceptance' },
    });
    deemed += 1;
  }
  return { deemed, referred, held };
}
