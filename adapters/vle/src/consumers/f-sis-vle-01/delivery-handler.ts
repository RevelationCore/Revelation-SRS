/**
 * F-SIS-VLE-01 from the SRS delivery ledger (ADR-040 decision 1.3, BL-595).
 *
 * The connector receives a student's course memberships only as its own
 * ledger items, on srs.delivery.requested.f-sis-vle-01, never from general
 * domain events: the SRS holds an item about a person whose processing is
 * restricted (UK GDPR Art. 18) and sends current state when the hold ends,
 * so this connector needs no knowledge of restrictions.
 *
 * Each item is applied idempotently, then acknowledged (or reported as not
 * applicable) through the SRS delivery reply routes:
 *   registration     a snapshot of one module registration: the person, the
 *                    module, the registration and enrolment status, and the
 *                    ratified result once there is one
 *   person-merged /  move the connector's mappings with the person (ADR-031)
 *   person-unmerged
 */

import type { DeliveryRequestedV1Payload, DomainEventEnvelope, PersonMergedV1Payload, PersonUnmergedV1Payload } from '@revelation-srs/domain';
import type { Logger } from 'pino';

import type { VleTx } from '../../db/client.js';
import type { SrsAcknowledgementClient } from '../../srs-client/acknowledgement-client.js';
import type { VleClient } from '../../vle-client/client.js';
import type { VlePlatformDriver } from '../../vle-platforms/driver.js';
import { handleModuleResultRatified } from '../f-vle-sis-01/handlers.js';
import { handlePersonMerged, handlePersonUnmerged } from '../person-merge.js';

import { toVleAccessState } from './access-state.js';
import { getEnrolmentMapping, updateEnrolmentStatus } from './enrolment-map-repository.js';
import { handleModuleRegistered, handleModuleRegistrationCompleted, handleModuleRegistrationWithdrawn } from './handlers.js';
import { upsertStudentEnrolment } from './student-enrolment-repository.js';

export const VLE_DELIVERY_FLOW = 'F-SIS-VLE-01';

/** The registration snapshot the SRS sends (apps/api/src/platform/delivery/producers/vle-flows.ts). */
export interface VleRegistrationSnapshot {
  kind:                   'registration';
  moduleRegistrationId:   string;
  moduleId:               string;
  moduleOfferingId:       string;
  enrolmentId:            string;
  personId:               string;
  registrationStatusCode: string;
  enrolmentStatusCode:    string;
  result:                 { aggregateMark: number; resultCode: string; ratifiedAt: string } | null;
}

export interface DeliveryHandlerContext {
  tx:             VleTx;
  tenantId:       string;
  vleClient:      VleClient | undefined;
  srsAckClient:   SrsAcknowledgementClient | undefined;
  platformDriver: VlePlatformDriver | undefined;
  log:            Logger;
}

export async function handleVleDeliveryRequested(
  envelope: DomainEventEnvelope<DeliveryRequestedV1Payload>,
  ctx:      DeliveryHandlerContext,
): Promise<'handled' | 'skipped'> {
  const p = envelope.payload;
  const ids = { eventId: envelope.id, deliveryItemId: p.deliveryItemId };
  // The subject filter already restricts delivery to this flow; this guards a misrouted message.
  if (p.flowCode !== VLE_DELIVERY_FLOW || p.targetSystem !== 'vle') {
    ctx.log.debug({ ...ids, flowCode: p.flowCode }, 'F-SIS-VLE-01: delivery item not for this connector — skipping');
    return 'skipped';
  }

  const item = p.payload as { kind?: string; messageType?: string; notice?: string };
  let failure: string | null = null;
  if (item.notice === 'restriction-applied' || item.notice === 'restriction-lifted') {
    // An Art. 19 notice (ADR-040 3.2): the connector has nothing to apply; acknowledging it records that the VLE was told.
    ctx.log.info({ ...ids, notice: item.notice }, 'F-SIS-VLE-01: restriction notice received');
  } else if (item.kind === 'registration') {
    failure = await applyRegistration(envelope, item as VleRegistrationSnapshot, ctx);
  } else if (item.messageType === 'person-merged') {
    await handlePersonMerged({ ...envelope, payload: item as unknown as PersonMergedV1Payload }, ctx);
  } else if (item.messageType === 'person-unmerged') {
    // The ledger notice carries no reallocations; the post-unmerge snapshots that follow re-provision them.
    const notice = item as unknown as PersonUnmergedV1Payload;
    await handlePersonUnmerged({ ...envelope, payload: { ...notice, reallocatedToRestored: notice.reallocatedToRestored ?? {} } }, ctx);
  } else {
    failure = `Unknown F-SIS-VLE-01 item (${String(item.kind ?? item.messageType)})`;
  }

  if (ctx.srsAckClient) {
    if (failure) await ctx.srsAckClient.reportDeliveryFailure(p.deliveryItemId, failure);
    else await ctx.srsAckClient.acknowledgeDelivery(p.deliveryItemId);
  }
  ctx.log.debug({ ...ids, outcome: failure ? 'failed' : 'applied' }, 'F-SIS-VLE-01: delivery item handled');
  return 'handled';
}

/** Brings the VLE to the snapshot's state. Returns why it could not, or null. */
async function applyRegistration(envelope: DomainEventEnvelope<unknown>, s: VleRegistrationSnapshot, ctx: DeliveryHandlerContext): Promise<string | null> {
  const { tx, tenantId, vleClient } = ctx;
  const as = <T>(payload: T): DomainEventEnvelope<T> => ({ ...envelope, payload });
  await upsertStudentEnrolment(tx, tenantId, s.enrolmentId, s.personId);

  if (s.registrationStatusCode === 'withdrawn') {
    await handleModuleRegistrationWithdrawn(as({ enrolmentId: s.enrolmentId, moduleRegistrationId: s.moduleRegistrationId, moduleOfferingId: s.moduleOfferingId, withdrawnAt: envelope.occurredAt }), ctx);
    return null;
  }
  if (s.registrationStatusCode === 'completed') {
    await handleModuleRegistrationCompleted(as({ enrolmentId: s.enrolmentId, moduleRegistrationId: s.moduleRegistrationId, moduleOfferingId: s.moduleOfferingId, completedAt: envelope.occurredAt }), ctx);
  } else if (!(await getEnrolmentMapping(tx, tenantId, s.moduleRegistrationId))) {
    await handleModuleRegistered(as({
      enrolmentId: s.enrolmentId, moduleRegistrationId: s.moduleRegistrationId, moduleOfferingId: s.moduleOfferingId,
      moduleId: s.moduleId, academicPeriodId: '', registrationDate: envelope.occurredAt.slice(0, 10),
    }), ctx);
    if (!(await getEnrolmentMapping(tx, tenantId, s.moduleRegistrationId))) {
      return 'The VLE has no course for this module yet; roster reconciliation will add the student once it does';
    }
  }

  // Access follows the enrolment status, while the registration is open.
  if (s.registrationStatusCode !== 'completed') {
    const desired = toVleAccessState(s.enrolmentStatusCode);
    const mapping = await getEnrolmentMapping(tx, tenantId, s.moduleRegistrationId);
    if (mapping && mapping.statusCode !== desired) {
      if (vleClient) await vleClient.updateEnrolmentStatus({ moduleId: mapping.moduleId, moduleRegistrationId: mapping.moduleRegistrationId, statusCode: desired });
      await updateEnrolmentStatus(tx, tenantId, s.moduleRegistrationId, desired);
    }
  }

  if (s.result) {
    await handleModuleResultRatified(as({
      moduleResultId: '', moduleRegistrationId: s.moduleRegistrationId, aggregateMark: s.result.aggregateMark,
      resultCode: s.result.resultCode, examBoardId: '', ratifiedAt: s.result.ratifiedAt,
    }), ctx);
  }
  return null;
}
