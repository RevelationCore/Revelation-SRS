import type {
  AdjustmentDistributionRequestedV1Payload,
  AdjustmentDistributionWithdrawalRequestedV1Payload,
  CatalogueModuleUpdatedV1Payload,
  DeliveryRequestedV1Payload,
  DomainEventEnvelope,
} from '@revelation-srs/domain';
import type { Logger } from 'pino';
import { recordVleInstruction, type VleAction } from '@revelation-srs/telemetry/metrics';

import type { VleTx } from '../db/client.js';
import type { SrsAcknowledgementClient } from '../srs-client/acknowledgement-client.js';
import type { VleClient } from '../vle-client/client.js';
import type { VlePlatformDriver } from '../vle-platforms/driver.js';

import { handleVleDeliveryRequested } from './f-sis-vle-01/delivery-handler.js';
import { handleModuleUpdated } from './f-sis-vle-01/handlers.js';
import {
  handleDistributionRequested,
  handleDistributionWithdrawalRequested,
  type InstructionOutcome,
} from './f-sis-vle-02/handlers.js';

/**
 * What the VLE connector subscribes to (ADR-040 decision 1.2): events that
 * carry no person data, and its own per-target ledger subjects. A student's
 * memberships, results and identity changes arrive only as F-SIS-VLE-01
 * delivery items, which the SRS holds while the person's processing is
 * restricted; general domain events about people are not for connectors.
 */
export const VLE_SUBSCRIBED_SUBJECTS = [
  'srs.catalogue.programme-updated',
  'srs.catalogue.module-updated',
  'srs.catalogue.learning-outcome-updated',
  // Per-target instructions: the SRS appends the target system (or the flow)
  // as the final subject token, so the connector is only sent its own. The
  // envelope type omits the suffix.
  'srs.adjustment.distribution-requested.vle',
  'srs.adjustment.distribution-withdrawal-requested.vle',
  'srs.delivery.requested.f-sis-vle-01',
] as const;

export type VleEventSubject = (typeof VLE_SUBSCRIBED_SUBJECTS)[number];

export interface HandlerContext {
  tx:           VleTx;
  tenantId:     string;
  vleClient:    VleClient | undefined;
  srsAckClient: SrsAcknowledgementClient | undefined;
  platformDriver: VlePlatformDriver | undefined;
  log:          Logger;
}

export async function routeToHandler(
  envelope: DomainEventEnvelope<unknown>,
  log:      Logger,
  ctx:      HandlerContext,
): Promise<'handled' | 'skipped'> {
  const safeLogContext = {
    eventId:  envelope.id,
    type:     envelope.type,
    tenantId: envelope.tenantId,
  };

  switch (envelope.type) {
    case 'srs.catalogue.module-updated':
      await handleModuleUpdated(
        envelope as DomainEventEnvelope<CatalogueModuleUpdatedV1Payload>,
        ctx,
      );
      return 'handled';

    case 'srs.catalogue.programme-updated':
    case 'srs.catalogue.learning-outcome-updated':
      log.debug(safeLogContext, 'VLE catalogue event — handler pending (Stage 5+)');
      return 'handled';

    case 'srs.adjustment.distribution-requested':
      await countInstruction('apply', () => handleDistributionRequested(
        envelope as DomainEventEnvelope<AdjustmentDistributionRequestedV1Payload>,
        ctx,
      ));
      return 'handled';

    case 'srs.adjustment.distribution-withdrawal-requested':
      await countInstruction('withdraw', () => handleDistributionWithdrawalRequested(
        envelope as DomainEventEnvelope<AdjustmentDistributionWithdrawalRequestedV1Payload>,
        ctx,
      ));
      return 'handled';

    // F-SIS-VLE-01: memberships, results and identity redirects (ADR-040, BL-595).
    case 'srs.delivery.requested':
      return handleVleDeliveryRequested(envelope as DomainEventEnvelope<DeliveryRequestedV1Payload>, ctx);

    default:
      log.debug(safeLogContext, 'VLE consumer: unhandled subject — skipping');
      return 'skipped';
  }
}

/**
 * Counts an adjustment instruction (srs_vle_instructions_total, ADR-035): the
 * handler's own outcome ('ok', or 'failed' when it reported a failure to the
 * SRS), or 'retry' when it threw and the message will be redelivered.
 */
async function countInstruction(action: VleAction, handle: () => Promise<InstructionOutcome>): Promise<void> {
  let outcome: InstructionOutcome;
  try {
    outcome = await handle();
  } catch (err) {
    recordVleInstruction(action, 'retry');
    throw err;
  }
  if (outcome !== 'skipped') recordVleInstruction(action, outcome);
}
