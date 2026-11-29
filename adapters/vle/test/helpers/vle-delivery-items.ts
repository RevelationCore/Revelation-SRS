import { randomUUID } from 'node:crypto';

import type { DeliveryRequestedV1Payload, DomainEventEnvelope } from '@revelation-srs/domain';

/**
 * F-SIS-VLE-01 delivery-ledger items as the SRS publishes them (ADR-040,
 * BL-595): the only way the connector learns of a student's memberships,
 * results and identity changes.
 */
export interface RegistrationSnapshot {
  kind: 'registration'; moduleRegistrationId: string; moduleId: string; moduleOfferingId: string; enrolmentId: string; personId: string;
  registrationStatusCode: string; enrolmentStatusCode: string; result: { aggregateMark: number; resultCode: string; ratifiedAt: string } | null;
}

export function registrationSnapshot(over: Partial<RegistrationSnapshot> = {}): RegistrationSnapshot {
  return {
    kind: 'registration', moduleRegistrationId: randomUUID(), moduleId: randomUUID(), moduleOfferingId: randomUUID(),
    enrolmentId: randomUUID(), personId: randomUUID(), registrationStatusCode: 'registered', enrolmentStatusCode: 'enrolled', result: null,
    ...over,
  };
}

export function vleDeliveryItem(tenantId: string, payload: object, subjectType = 'module_registration'): DomainEventEnvelope<DeliveryRequestedV1Payload> {
  const p = payload as Record<string, unknown>;
  const now = new Date().toISOString();
  return {
    id: randomUUID(), type: 'srs.delivery.requested', version: '1.0.0',
    schemaRef: 'https://srs.example.com/schemas/events/srs/delivery/requested/1.0.0.json',
    tenantId, occurredAt: now, publishedAt: now, validAt: now, correlationId: randomUUID(), causationId: randomUUID(),
    source: 'srs-core', dataClassification: 'personal',
    payload: {
      deliveryItemId: randomUUID(), flowCode: 'F-SIS-VLE-01', targetSystem: 'vle', subjectType,
      subjectId: (p['moduleRegistrationId'] ?? p['mergeId'] ?? randomUUID()) as string,
      ...(typeof p['personId'] === 'string' ? { personId: p['personId'] } : {}),
      payload: p, requestedAt: now,
    },
  };
}

/** A person-merged notice, as merge-notices.ts sends it to every flow that knows either person. */
export function personMergedNotice(tenantId: string, n: { mergeId: string; survivorPersonId: string; mergedPersonId: string }) {
  return vleDeliveryItem(tenantId, { messageType: 'person-merged', ...n, survivorStudentNumber: null, mergedStudentNumber: null, effectiveAt: new Date().toISOString() }, 'person-merge');
}

export function personUnmergedNotice(tenantId: string, n: { mergeId: string; survivorPersonId: string; restoredPersonId: string }) {
  return vleDeliveryItem(tenantId, { messageType: 'person-unmerged', ...n, survivorStudentNumber: null, restoredStudentNumber: null, effectiveAt: new Date().toISOString() }, 'person-merge');
}
