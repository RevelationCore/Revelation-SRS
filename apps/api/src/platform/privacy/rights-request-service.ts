import { randomUUID } from 'node:crypto';

import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
  individualRightsRequests,
  rightsRequestScopes,
  rightsSearchManifests,
  rightsDecisions,
  processingRestrictions,
  processingRestrictionReleases,
  retentionSchedules,
  retentionAssignments,
  recordHolds,
  recordDispositions,
  type Db,
  type TenantScopedDb,
  withTenantContext,
} from '@revelation-srs/db';
import { ConflictError, EVENT_TYPES, NotFoundError, ValidationError, type PrivacyRestrictionChangedV1Payload } from '@revelation-srs/domain';

import type { BusinessCaseService } from '../cases/business-case-service.js';
import type { CaseDeadlineService } from '../cases/case-deadline-service.js';
import { addWorkingDaysFor } from '../calendar/working-days.js';
import type { ValueSetService } from '../value-sets/service.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import { clockNow } from '../clock.js';

import { outboundFlowCodes } from './restriction-guard.js';
import type { RestrictionNotices } from './recipients.js';

/**
 * What a change to a person's restrictions must re-check (BL-285): the
 * delivery ledger holds or sends on their waiting items, in the same
 * transaction; publish runs after the commit.
 */
export interface RestrictionEnforcement {
  applyRestrictions(tx: TenantScopedDb, tenantId: string, personId: string): Promise<{ held: number; released: number }>;
  dispatchTenant(tenantId: string): Promise<number>;
}

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * Individual rights, retention & disposal (BPR-D18). Distinct from FOI
 * (regulatory.ts `foi_request`) — a DSAR/individual-rights request covers
 * GDPR Art. 15-21, broader than FOI's public-authority disclosure regime.
 */

export interface OpenRightsRequestInput {
  personId:              string;
  requestTypeCode:       string;
  /** Ignored: the service computes the statutory date (BL-288). Kept so older callers still validate. */
  statutoryDeadlineDate?: string;
  ownerId:               string;
}

/**
 * The statutory response date (UK GDPR Art. 12(3); ICO guidance): the same
 * date in the month after receipt, or that month's last day when it has no
 * such date, plus any extension months, plus the days the clock was stopped.
 * The caller rolls it on to the next working day.
 */
export function statutoryResponseDate(receivedAt: Date, extensionMonths: number, pausedDays: number): Date {
  const year = receivedAt.getUTCFullYear();
  const month = receivedAt.getUTCMonth() + 1 + extensionMonths;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const due = new Date(Date.UTC(year, month, Math.min(receivedAt.getUTCDate(), lastDay)));
  due.setUTCDate(due.getUTCDate() + pausedDays);
  return due;
}

const RIGHTS_DEADLINE_TYPE = 'rights-request-response';
const RIGHTS_SUBJECT = 'individual_rights_request';
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RecordSearchInput {
  searchedSystem: string;
  recordCount:    number;
}

export interface DecideRightsRequestInput {
  decisionTypeCode: 'granted' | 'partially-granted' | 'refused';
  legalBasis?:       string;
}

export interface IndividualRightsRequestDto {
  individualRightsRequestId: string;
  personId:                  string;
  requestTypeCode:           string;
  statusCode:                string;
  ownerId:                   string;
  receivedAt:                Date;
  statutoryDeadlineDate:     string;
}

export interface RetentionScheduleDto {
  retentionScheduleId:   string;
  entityType:            string;
  retentionPeriodMonths: string;
  triggerEventCode:      string;
  description:           string | null;
}

export interface RetentionAssignmentDto {
  retentionAssignmentId: string;
  retentionScheduleId:   string;
  entityType:             string;
  entityId:               string;
  assignedAt:             Date;
  scheduledDisposalDate:  string | null;
  hasActiveHold:          boolean;
  disposed:               boolean;
}

export class RightsRequestService {
  constructor(
    private readonly db: Db,
    private readonly businessCases: BusinessCaseService,
    /** Each outbound ledger that holds items for restricted people (delivery, adjustment distribution). */
    private readonly enforcement: RestrictionEnforcement[] = [],
    /** srs.privacy.restriction-changed, for the SRS's own modules (ADR-040 1.6, BL-597). */
    private readonly events?: EventOutbox,
  ) {}

  /**
   * Tells the modules the restriction's state now, in the change's
   * transaction (ADR-040 1.6): applied or lifted, and the flows released.
   * Returns the event id to publish after the commit.
   */
  async #restrictionChanged(tx: TenantScopedDb, tenantId: string, restrictionId: string): Promise<string | null> {
    if (!this.events) return null;
    const [r] = await tx.select().from(processingRestrictions).where(and(
      eq(processingRestrictions.id, restrictionId as Uuid), eq(processingRestrictions.tenantId, tenantId as Uuid),
    ));
    if (!r) return null;
    const releases = await tx.select({ flowCode: processingRestrictionReleases.flowCode }).from(processingRestrictionReleases).where(and(
      eq(processingRestrictionReleases.restrictionId, r.id), isNull(processingRestrictionReleases.withdrawnAt),
    ));
    const payload: PrivacyRestrictionChangedV1Payload = {
      personId: r.personId, restrictionId: r.id, restrictionTypeCode: r.restrictionTypeCode,
      state: r.liftedAt ? 'lifted' : 'applied', releasedFlowCodes: releases.map((x) => x.flowCode).sort(),
    };
    return this.events.enqueue(tx, {
      tenantId, type: EVENT_TYPES.PRIVACY_RESTRICTION_CHANGED, correlationId: r.id, payload: payload as unknown as Record<string, unknown>,
    });
  }

  async #publish(tenantId: string, eventId: string | null): Promise<void> {
    if (eventId && this.events) await this.events.publishNow(tenantId, [eventId]);
  }

  async #enforce(tx: TenantScopedDb, tenantId: string, personId: string): Promise<void> {
    for (const e of this.enforcement) await e.applyRestrictions(tx, tenantId, personId);
  }

  async #dispatch(tenantId: string): Promise<void> {
    for (const e of this.enforcement) await e.dispatchTenant(tenantId);
  }

  #deadlines: CaseDeadlineService | null = null;
  #valueSets: ValueSetService | null = null;

  /** The DPO's statutory deadline for each request, swept (ADR-039, BL-583), and the reason codes' value sets. */
  useCaseDeadlines(deadlines: CaseDeadlineService, valueSets: ValueSetService): void {
    this.#deadlines = deadlines;
    this.#valueSets = valueSets;
  }

  /** The statutory date, on the next working day (statutory calendar). */
  async #dueDate(tenantId: string, receivedAt: Date, extensionMonths: number, pausedDays: number): Promise<Date> {
    const date = statutoryResponseDate(receivedAt, extensionMonths, pausedDays);
    return addWorkingDaysFor(this.db, tenantId, new Date(date.getTime() - DAY_MS), 1, 'statutory');
  }

  async #setDeadline(tx: TenantScopedDb, tenantId: string, request: { id: string; businessCaseId: string }, due: Date, actorId: string): Promise<void> {
    await this.#deadlines?.set(tx, {
      tenantId, subjectType: RIGHTS_SUBJECT, subjectId: request.id, businessCaseId: request.businessCaseId, processId: 'BP-08-003',
      deadlineTypeCode: RIGHTS_DEADLINE_TYPE, dueAt: new Date(due.getTime() + DAY_MS - 1000), ownerRoleCode: 'dpo', actorId,
    });
  }

  async #closeDeadline(tx: TenantScopedDb, tenantId: string, requestId: string, statusCode: 'met' | 'cancelled', actorId: string): Promise<void> {
    const open = await this.#deadlines?.findOpen(tx, tenantId, RIGHTS_SUBJECT, requestId, RIGHTS_DEADLINE_TYPE);
    if (open) await this.#deadlines!.close(tx, tenantId, open.id, statusCode, actorId);
  }

  async #request(tx: TenantScopedDb, tenantId: string, requestId: string) {
    const [row] = await tx.select().from(individualRightsRequests).where(and(
      eq(individualRightsRequests.id, requestId as Uuid), eq(individualRightsRequests.tenantId, tenantId as Uuid),
    )).limit(1).for('update');
    if (!row) throw new NotFoundError('IndividualRightsRequest', requestId);
    return row;
  }

  async #decided(tx: TenantScopedDb, requestId: string): Promise<boolean> {
    const [d] = await tx.select({ id: rightsDecisions.id }).from(rightsDecisions).where(eq(rightsDecisions.individualRightsRequestId, requestId as Uuid)).limit(1);
    return Boolean(d);
  }

  /**
   * Stops the clock while the DPO waits for proof of identity or for a large
   * request to be clarified (ICO guidance). The deadline is set aside until
   * the clock restarts.
   */
  async pauseClock(tenantId: string, requestId: string, reasonCode: string, actorId: string): Promise<void> {
    if (await this.#valueSets?.validateFieldValue('individual_rights_request', 'clock_pause_reason_code', reasonCode, tenantId) === false) {
      throw new ValidationError(`'${reasonCode}' is not a rights-request-clock-pause-reason`, [{ field: 'reasonCode', message: 'Not in the value set' }]);
    }
    await withTenantContext(this.db, tenantId, async (tx) => {
      const r = await this.#request(tx, tenantId, requestId);
      if (r.clockPausedAt) throw new ConflictError('The clock is already stopped');
      if (await this.#decided(tx, requestId)) throw new ConflictError('The request has been decided');
      await tx.update(individualRightsRequests).set({ clockPausedAt: clockNow(), clockPauseReasonCode: reasonCode }).where(eq(individualRightsRequests.id, r.id));
      await this.#closeDeadline(tx, tenantId, requestId, 'cancelled', actorId);
    });
  }

  /** Restarts the clock: the days it was stopped are added to the deadline. */
  async resumeClock(tenantId: string, requestId: string, actorId: string): Promise<{ statutoryDeadlineDate: string }> {
    const now = clockNow();
    const r = await withTenantContext(this.db, tenantId, (tx) => this.#request(tx, tenantId, requestId));
    if (!r.clockPausedAt) throw new ConflictError('The clock is not stopped');
    const pausedDays = r.pausedDays + Math.ceil((now.getTime() - r.clockPausedAt.getTime()) / DAY_MS);
    const due = await this.#dueDate(tenantId, r.receivedAt, r.extensionMonths, pausedDays);
    const iso = due.toISOString().slice(0, 10);
    await withTenantContext(this.db, tenantId, async (tx) => {
      const current = await this.#request(tx, tenantId, requestId);
      if (!current.clockPausedAt) throw new ConflictError('The clock is not stopped');
      await tx.update(individualRightsRequests).set({ clockPausedAt: null, clockPauseReasonCode: null, pausedDays, statutoryDeadlineDate: iso })
        .where(eq(individualRightsRequests.id, current.id));
      await this.#setDeadline(tx, tenantId, { id: current.id, businessCaseId: current.businessCaseId }, due, actorId);
    });
    return { statutoryDeadlineDate: iso };
  }

  /**
   * Extends a complex or numerous request by two months (Art. 12(3)). The
   * person must have been told within the first month; once only.
   */
  async extend(tenantId: string, requestId: string, input: { reasonCode: string; personInformedAt: Date }, actorId: string): Promise<{ statutoryDeadlineDate: string }> {
    if (await this.#valueSets?.validateFieldValue('individual_rights_request', 'extension_reason_code', input.reasonCode, tenantId) === false) {
      throw new ValidationError(`'${input.reasonCode}' is not a rights-request-extension-reason`, [{ field: 'reasonCode', message: 'Not in the value set' }]);
    }
    const r = await withTenantContext(this.db, tenantId, (tx) => this.#request(tx, tenantId, requestId));
    if (r.extensionMonths > 0) throw new ConflictError('The request has already been extended');
    if (r.clockPausedAt) throw new ConflictError('Restart the clock before extending');
    const firstMonth = await this.#dueDate(tenantId, r.receivedAt, 0, r.pausedDays);
    if (input.personInformedAt > clockNow()) throw new ValidationError('personInformedAt is in the future');
    if (input.personInformedAt.getTime() > firstMonth.getTime() + DAY_MS) {
      throw new ValidationError('The person must be told of an extension within the first month (Art. 12(3))', [{ field: 'personInformedAt', message: 'After the first month' }]);
    }
    const due = await this.#dueDate(tenantId, r.receivedAt, 2, r.pausedDays);
    const iso = due.toISOString().slice(0, 10);
    await withTenantContext(this.db, tenantId, async (tx) => {
      const current = await this.#request(tx, tenantId, requestId);
      if (current.extensionMonths > 0) throw new ConflictError('The request has already been extended');
      await tx.update(individualRightsRequests).set({
        extensionMonths: 2, extensionReasonCode: input.reasonCode, extensionPersonInformedAt: input.personInformedAt, statutoryDeadlineDate: iso,
      }).where(eq(individualRightsRequests.id, current.id));
      const open = await this.#deadlines?.findOpen(tx, tenantId, RIGHTS_SUBJECT, requestId, RIGHTS_DEADLINE_TYPE);
      if (open) await this.#deadlines!.move(tx, tenantId, open.id, new Date(due.getTime() + DAY_MS - 1000), actorId);
    });
    return { statutoryDeadlineDate: iso };
  }

  async openRequest(tenantId: string, input: OpenRightsRequestInput, actorId: string): Promise<string> {
    const businessCaseId = await this.businessCases.openCase(tenantId, {
      subjectType: 'person',
      subjectId:   input.personId,
      processId:   'BP-08-003',
      statusCode:  'open',
      ownerId:     input.ownerId,
    }, actorId);

    const id = randomUUID();
    const receivedAt = clockNow();
    const due = await this.#dueDate(tenantId, receivedAt, 0, 0);
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(individualRightsRequests).values({
        id,
        tenantId:              tenantId as Uuid,
        businessCaseId:        businessCaseId as Uuid,
        personId:              input.personId as Uuid,
        requestTypeCode:       input.requestTypeCode,
        receivedAt,
        statutoryDeadlineDate: due.toISOString().slice(0, 10),
      });
      await this.#setDeadline(tx, tenantId, { id, businessCaseId }, due, actorId);
    });
    return id;
  }

  async addScope(tenantId: string, requestId: string, scopeEntityType: string, scopeDescription?: string): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(rightsRequestScopes).values({
        id,
        tenantId:                  tenantId as Uuid,
        individualRightsRequestId: requestId as Uuid,
        scopeEntityType,
        scopeDescription:          scopeDescription ?? null,
      });
    });
    return id;
  }

  async recordSearch(tenantId: string, requestId: string, input: RecordSearchInput): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(rightsSearchManifests).values({
        id,
        tenantId:                  tenantId as Uuid,
        individualRightsRequestId: requestId as Uuid,
        searchedSystem:            input.searchedSystem,
        searchedAt:                clockNow(),
        recordCount:               input.recordCount,
      });
    });
    return id;
  }

  async decide(tenantId: string, requestId: string, input: DecideRightsRequestInput, decidedBy: string): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(rightsDecisions).values({
        id,
        tenantId:                  tenantId as Uuid,
        individualRightsRequestId: requestId as Uuid,
        decisionTypeCode:          input.decisionTypeCode,
        legalBasis:                input.legalBasis ?? null,
        decidedBy,
        decidedAt:                 clockNow(),
      });
      // The decision answers the request: its statutory deadline is met (BL-583).
      await this.#closeDeadline(tx, tenantId, requestId, 'met', decidedBy);
    });
    return id;
  }

  #notices: RestrictionNotices | null = null;

  /** Tells each recipient of the person's data when a restriction is applied or lifted (Art. 19; ADR-040 3, BL-602). */
  useRecipientNotices(notices: RestrictionNotices): void {
    this.#notices = notices;
  }

  async applyRestriction(tenantId: string, personId: string, restrictionTypeCode: string, appliedBy: string, rightsDecisionId?: string): Promise<string> {
    const id = randomUUID();
    let eventId: string | null = null;
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(processingRestrictions).values({
        id,
        tenantId:            tenantId as Uuid,
        personId:            personId as Uuid,
        rightsDecisionId:    rightsDecisionId ? (rightsDecisionId as Uuid) : null,
        restrictionTypeCode,
        appliedBy,
        appliedAt:           clockNow(),
        liftedAt:            null,
      });
      await this.#enforce(tx, tenantId, personId);
      await this.#notices?.applied(tx, tenantId, id, personId);
      eventId = await this.#restrictionChanged(tx, tenantId, id);
    });
    await this.#publish(tenantId, eventId);
    // Connected notices go now; the reconcile loop sends any it cannot.
    await this.#dispatch(tenantId);
    return id;
  }

  /**
   * Releases one outbound flow from a processing-paused restriction on an
   * Art. 18(2) ground (SME-33): the DPO's judgement, recorded. Items held for
   * that flow go out. The ground is a restriction-release-ground code,
   * validated by the caller against the value set.
   */
  async releaseFlow(tenantId: string, restrictionId: string, input: { flowCode: string; groundCode: string }, releasedBy: string): Promise<string> {
    if (!outboundFlowCodes().includes(input.flowCode)) throw new ValidationError(`'${input.flowCode}' is not an outbound flow a restriction stops`);
    const id = randomUUID();
    let eventId: string | null = null;
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [restriction] = await tx.select().from(processingRestrictions).where(and(
        eq(processingRestrictions.id, restrictionId as Uuid), eq(processingRestrictions.tenantId, tenantId as Uuid),
      )).limit(1).for('update');
      if (!restriction) throw new NotFoundError('ProcessingRestriction', restrictionId);
      if (restriction.liftedAt) throw new ConflictError('This restriction has been lifted');
      if (restriction.restrictionTypeCode !== 'processing-paused') throw new ConflictError('Only a processing-paused restriction stops outbound flows');
      const inserted = await tx.insert(processingRestrictionReleases).values({
        id, tenantId: tenantId as Uuid, restrictionId: restrictionId as Uuid, flowCode: input.flowCode, groundCode: input.groundCode,
        releasedBy, releasedAt: clockNow(),
      }).onConflictDoNothing().returning({ id: processingRestrictionReleases.id });
      if (inserted.length === 0) throw new ConflictError(`'${input.flowCode}' is already released for this restriction`);
      await this.#enforce(tx, tenantId, restriction.personId);
      eventId = await this.#restrictionChanged(tx, tenantId, restrictionId);
    });
    await this.#publish(tenantId, eventId);
    await this.#dispatch(tenantId);
    return id;
  }

  /** Withdraws a release: the flow is stopped again, and its waiting items are held. */
  async withdrawRelease(tenantId: string, releaseId: string, withdrawnBy: string): Promise<{ restrictionId: string; flowCode: string }> {
    let eventId: string | null = null;
    const result = await withTenantContext(this.db, tenantId, async (tx) => {
      const [release] = await tx.select().from(processingRestrictionReleases).where(and(
        eq(processingRestrictionReleases.id, releaseId as Uuid), eq(processingRestrictionReleases.tenantId, tenantId as Uuid),
      )).limit(1).for('update');
      if (!release) throw new NotFoundError('ProcessingRestrictionRelease', releaseId);
      if (release.withdrawnAt) throw new ConflictError('This release has already been withdrawn');
      await tx.update(processingRestrictionReleases).set({ withdrawnAt: clockNow(), withdrawnBy }).where(eq(processingRestrictionReleases.id, release.id));
      const [restriction] = await tx.select({ personId: processingRestrictions.personId }).from(processingRestrictions)
        .where(eq(processingRestrictions.id, release.restrictionId));
      await this.#enforce(tx, tenantId, restriction!.personId);
      eventId = await this.#restrictionChanged(tx, tenantId, release.restrictionId);
      return { restrictionId: release.restrictionId, flowCode: release.flowCode };
    });
    await this.#publish(tenantId, eventId);
    return result;
  }

  /**
   * Lifts a restriction (BL-480). The person must have been told first (Art.
   * 18(3)): subjectInformedAt is when, and must fall between the restriction
   * being applied and now. The reason is a restriction-lift-reason-code,
   * validated by the caller against the value set.
   */
  async liftRestriction(
    tenantId: string,
    restrictionId: string,
    lift: { liftedBy: string; liftReasonCode: string; subjectInformedAt: Date },
  ): Promise<{ personId: string; restrictionTypeCode: string }> {
    let liftEventId: string | null = null;
    const result = await withTenantContext(this.db, tenantId, async (tx) => {
      const [existing] = await tx.select({
        personId: processingRestrictions.personId, restrictionTypeCode: processingRestrictions.restrictionTypeCode,
        appliedAt: processingRestrictions.appliedAt, liftedAt: processingRestrictions.liftedAt,
      }).from(processingRestrictions).where(and(
        eq(processingRestrictions.id,       restrictionId as Uuid),
        eq(processingRestrictions.tenantId, tenantId       as Uuid),
      )).limit(1).for('update');
      if (!existing) throw new NotFoundError('ProcessingRestriction', restrictionId);
      if (existing.liftedAt) throw new ConflictError('This restriction has already been lifted');
      const now = clockNow();
      if (lift.subjectInformedAt > now) throw new ValidationError('The person must be told before the restriction is lifted (Art. 18(3)); subjectInformedAt is in the future');
      if (lift.subjectInformedAt < existing.appliedAt) throw new ValidationError('subjectInformedAt is before the restriction was applied; record when the person was told it would be lifted');

      await tx.update(processingRestrictions)
        .set({ liftedAt: now, liftedBy: lift.liftedBy, liftReasonCode: lift.liftReasonCode, subjectInformedAt: lift.subjectInformedAt })
        .where(and(
          eq(processingRestrictions.id,       restrictionId as Uuid),
          eq(processingRestrictions.tenantId, tenantId       as Uuid),
        ));
      // Items it held go out, unless another restriction still holds them.
      await this.#enforce(tx, tenantId, existing.personId);
      await this.#notices?.lifted(tx, tenantId, restrictionId, existing.personId);
      liftEventId = await this.#restrictionChanged(tx, tenantId, restrictionId);
      return { personId: existing.personId, restrictionTypeCode: existing.restrictionTypeCode };
    });
    await this.#publish(tenantId, liftEventId);
    await this.#dispatch(tenantId);
    return result;
  }

  // ── Retention/disposal (new, prospective; the existing anonymisation
  //    sweep in retention-service.ts is unchanged) ──────────────────────────

  async createSchedule(tenantId: string, entityType: string, retentionPeriodMonths: string, triggerEventCode: string, description?: string): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(retentionSchedules).values({
        id,
        tenantId:              tenantId as Uuid,
        entityType,
        retentionPeriodMonths,
        triggerEventCode,
        description:           description ?? null,
      });
    });
    return id;
  }

  async assignSchedule(tenantId: string, retentionScheduleId: string, entityType: string, entityId: string, scheduledDisposalDate?: string): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(retentionAssignments).values({
        id,
        tenantId:              tenantId as Uuid,
        retentionScheduleId:   retentionScheduleId as Uuid,
        entityType,
        entityId:              entityId as Uuid,
        assignedAt:            clockNow(),
        scheduledDisposalDate: scheduledDisposalDate ?? null,
      });
    });
    return id;
  }

  async placeHold(tenantId: string, retentionAssignmentId: string, holdReasonCode: string, appliedBy: string): Promise<string> {
    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(recordHolds).values({
        id,
        tenantId:              tenantId as Uuid,
        retentionAssignmentId: retentionAssignmentId as Uuid,
        holdReasonCode,
        appliedBy,
        appliedAt:             clockNow(),
        liftedAt:              null,
      });
    });
    return id;
  }

  async recordDisposition(tenantId: string, retentionAssignmentId: string, dispositionTypeCode: string, executedBy: string, evidenceRef?: string): Promise<string> {
    const unliftedHolds = await withTenantContext(this.db, tenantId, async (tx) => {
      const rows = await tx.select().from(recordHolds).where(and(
        eq(recordHolds.retentionAssignmentId, retentionAssignmentId as Uuid),
        eq(recordHolds.tenantId,               tenantId               as Uuid),
      ));
      return rows.filter((r) => r.liftedAt === null);
    });
    if (unliftedHolds.length > 0) {
      throw new ValidationError(`Retention assignment '${retentionAssignmentId}' has an active hold; disposition is blocked`);
    }

    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(recordDispositions).values({
        id,
        tenantId:              tenantId as Uuid,
        retentionAssignmentId: retentionAssignmentId as Uuid,
        dispositionTypeCode,
        executedAt:            clockNow(),
        executedBy,
        evidenceRef:           evidenceRef ?? null,
      });
    });
    return id;
  }

  /** Lists individual rights requests, optionally filtered by business-case status. */
  async listRequests(tenantId: string, statusCode?: string): Promise<IndividualRightsRequestDto[]> {
    const businessCaseRows = await this.businessCases.listCasesByProcess(tenantId, 'BP-08-003', statusCode);
    if (businessCaseRows.length === 0) return [];

    const requestRows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(individualRightsRequests).where(and(
        eq(individualRightsRequests.tenantId, tenantId as Uuid),
        inArray(individualRightsRequests.businessCaseId, businessCaseRows.map((r) => r.caseId as Uuid)),
      )),
    );
    const businessCaseById = new Map(businessCaseRows.map((r) => [r.caseId, r]));
    return requestRows
      .map((row) => {
        const bc = businessCaseById.get(row.businessCaseId);
        if (!bc) return null;
        return {
          individualRightsRequestId: row.id,
          personId:                  row.personId,
          requestTypeCode:           row.requestTypeCode,
          statusCode:                bc.statusCode,
          ownerId:                   bc.ownerId,
          receivedAt:                row.receivedAt,
          statutoryDeadlineDate:     row.statutoryDeadlineDate,
        };
      })
      .filter((r): r is IndividualRightsRequestDto => r !== null);
  }

  /** Lists configured retention schedules (reference data, not per-request). */
  async listSchedules(tenantId: string): Promise<RetentionScheduleDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(retentionSchedules).where(eq(retentionSchedules.tenantId, tenantId as Uuid)),
    );
    return rows.map((row) => ({
      retentionScheduleId:   row.id,
      entityType:            row.entityType,
      retentionPeriodMonths: row.retentionPeriodMonths,
      triggerEventCode:      row.triggerEventCode,
      description:           row.description,
    }));
  }

  /** Lists retention assignments, with derived active-hold and disposed status. */
  async listAssignments(tenantId: string, retentionScheduleId?: string): Promise<RetentionAssignmentDto[]> {
    const assignmentRows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(retentionAssignments).where(and(
        eq(retentionAssignments.tenantId, tenantId as Uuid),
        ...(retentionScheduleId ? [eq(retentionAssignments.retentionScheduleId, retentionScheduleId as Uuid)] : []),
      )),
    );
    if (assignmentRows.length === 0) return [];

    const assignmentIds = assignmentRows.map((r) => r.id as Uuid);
    const [holdRows, dispositionRows] = await withTenantContext(this.db, tenantId, async (tx) => Promise.all([
      tx.select().from(recordHolds).where(and(
        eq(recordHolds.tenantId, tenantId as Uuid),
        inArray(recordHolds.retentionAssignmentId, assignmentIds),
      )),
      tx.select({ retentionAssignmentId: recordDispositions.retentionAssignmentId }).from(recordDispositions).where(and(
        eq(recordDispositions.tenantId, tenantId as Uuid),
        inArray(recordDispositions.retentionAssignmentId, assignmentIds),
      )),
    ]));
    const activeHoldByAssignment = new Set(holdRows.filter((h) => h.liftedAt === null).map((h) => h.retentionAssignmentId));
    const disposedAssignments = new Set(dispositionRows.map((d) => d.retentionAssignmentId));

    return assignmentRows.map((row) => ({
      retentionAssignmentId: row.id,
      retentionScheduleId:   row.retentionScheduleId,
      entityType:            row.entityType,
      entityId:              row.entityId,
      assignedAt:            row.assignedAt,
      scheduledDisposalDate: row.scheduledDisposalDate,
      hasActiveHold:         activeHoldByAssignment.has(row.id),
      disposed:              disposedAssignments.has(row.id),
    }));
  }
}
