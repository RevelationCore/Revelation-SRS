import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  enrolments,
  moduleOfferings,
  moduleRegistrations,
  moduleResults,
  type Db,
  type TenantScopedDb,
  withTenantContext,
  enrolmentCurrent,
} from '@revelation-srs/db';

import type { DeliveryService } from '../delivery-service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * F-SIS-VLE-01: the VLE's person data (ADR-040 decision 1.3, BL-595). The
 * VLE connector is an external system, so it learns of a student's course
 * memberships from these per-target items, not from general domain events:
 * the delivery ledger holds an item about a person whose processing is
 * restricted (BL-285), and sends current state when the hold ends.
 *
 *   module_registration  a snapshot of one registration: the person, the
 *                        module and offering, the registration and
 *                        enrolment status, and the ratified result once
 *                        there is one (state sync: a later snapshot of the
 *                        same registration supersedes an undelivered one)
 *   person-merge         a person-merged or person-unmerged notice, sent by
 *                        merge-notices.ts to every flow that has delivered
 *                        about either person, as for the other flows; the
 *                        post-merge snapshots then follow (this amends
 *                        ADR-031 item 7 for the VLE)
 */
export const VLE_FLOW = 'F-SIS-VLE-01';

export interface VleRegistrationSnapshot {
  kind:                   'registration';
  moduleRegistrationId:   string;
  moduleId:               string;
  moduleOfferingId:       string;
  enrolmentId:            string;
  personId:               string;
  registrationStatusCode: string;
  enrolmentStatusCode:    string;
  /** The ratified result; null until the board ratifies. */
  result:                 { aggregateMark: number; resultCode: string; ratifiedAt: string } | null;
}

/**
 * Sends a registration's current state to the VLE. Keyed by the versions of
 * the registration, the enrolment and the result, so each change is one item
 * and a repeat records nothing. A failure never changes the registration:
 * the connector's roster reconciliation repairs a missed item.
 */
export async function requestVleRegistration(delivery: DeliveryService, db: Db, tenantId: string, moduleRegistrationId: string): Promise<void> {
  const snapshot = await withTenantContext(db, tenantId, (tx) => loadSnapshot(tx, tenantId, moduleRegistrationId));
  if (!snapshot) return;
  const { item, key } = snapshot;
  await delivery.request(tenantId, {
    flowCode: VLE_FLOW, subjectType: 'module_registration', subjectId: item.moduleRegistrationId, personId: item.personId,
    idempotencyKey: key, payload: item as unknown as Record<string, unknown>,
    summary: `VLE: ${item.registrationStatusCode} registration (${item.enrolmentStatusCode} enrolment)${item.result ? `, result ${item.result.resultCode}` : ''}`,
  });
}

/** An enrolment's status changed: a snapshot of each of its current registrations. */
export async function requestVleForEnrolment(delivery: DeliveryService, db: Db, tenantId: string, enrolmentId: string): Promise<void> {
  const ids = await withTenantContext(db, tenantId, (tx) => tx.select({ id: moduleRegistrations.id }).from(moduleRegistrations).where(and(
    eq(moduleRegistrations.tenantId, tenantId as Uuid), eq(moduleRegistrations.enrolmentId, enrolmentId as Uuid), isNull(moduleRegistrations.recordedUntil),
  )));
  for (const { id } of ids) await requestVleRegistration(delivery, db, tenantId, id);
}

async function loadSnapshot(tx: TenantScopedDb, tenantId: string, moduleRegistrationId: string): Promise<{ item: VleRegistrationSnapshot; key: string } | null> {
  const t = tenantId as Uuid;
  const [reg] = await tx.select().from(moduleRegistrations).where(and(
    eq(moduleRegistrations.tenantId, t), eq(moduleRegistrations.id, moduleRegistrationId as Uuid), isNull(moduleRegistrations.recordedUntil),
  )).limit(1);
  if (!reg) return null;
  const [ctx] = await tx.select({ moduleId: moduleOfferings.moduleId, enrolment: enrolments })
    .from(moduleOfferings)
    .innerJoin(enrolments, and(eq(enrolments.id, reg.enrolmentId), eq(enrolments.tenantId, t), enrolmentCurrent()))
    .where(and(eq(moduleOfferings.tenantId, t), eq(moduleOfferings.id, reg.moduleOfferingId))).limit(1);
  if (!ctx) return null;
  const [result] = await tx.select().from(moduleResults).where(and(
    eq(moduleResults.tenantId, t), eq(moduleResults.moduleRegistrationId, reg.id), isNull(moduleResults.recordedUntil), eq(moduleResults.locked, true),
  )).orderBy(desc(moduleResults.recordedAt)).limit(1);
  const item: VleRegistrationSnapshot = {
    kind: 'registration',
    moduleRegistrationId: reg.id,
    moduleId: ctx.moduleId,
    moduleOfferingId: reg.moduleOfferingId,
    enrolmentId: reg.enrolmentId,
    personId: ctx.enrolment.personId,
    registrationStatusCode: reg.statusCode,
    enrolmentStatusCode: ctx.enrolment.statusCode,
    result: result ? { aggregateMark: Number(result.aggregateMark), resultCode: result.resultCode, ratifiedAt: result.recordedAt.toISOString() } : null,
  };
  return { item, key: `vle-registration:${reg.versionId}:${ctx.enrolment.versionId}:${result?.versionId ?? 'none'}` };
}
