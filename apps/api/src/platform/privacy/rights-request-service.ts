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
  statutoryDeadlineDate: string; // ISO date
  ownerId:               string;
}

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

  async openRequest(tenantId: string, input: OpenRightsRequestInput, actorId: string): Promise<string> {
    const businessCaseId = await this.businessCases.openCase(tenantId, {
      subjectType: 'person',
      subjectId:   input.personId,
      processId:   'BP-08-003',
      statusCode:  'open',
      ownerId:     input.ownerId,
    }, actorId);

    const id = randomUUID();
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(individualRightsRequests).values({
        id,
        tenantId:              tenantId as Uuid,
        businessCaseId:        businessCaseId as Uuid,
        personId:              input.personId as Uuid,
        requestTypeCode:       input.requestTypeCode,
        receivedAt:            clockNow(),
        statutoryDeadlineDate: input.statutoryDeadlineDate,
      });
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
