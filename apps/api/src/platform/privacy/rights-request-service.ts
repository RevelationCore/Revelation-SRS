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
import { ConflictError, EVENT_TYPES, ForbiddenError, NotFoundError, ValidationError, type PrivacyRestrictionChangedV1Payload } from '@revelation-srs/domain';

import type { BusinessCaseService } from '../cases/business-case-service.js';
import type { CaseDeadlineService } from '../cases/case-deadline-service.js';
import { addWorkingDaysToDate } from '../calendar/working-days.js';
import type { ValueSetService } from '../value-sets/service.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import { clockNow } from '../clock.js';

import { RECORD_CLASSES } from './record-classes.js';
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
const COMPLAINT_DEADLINE_TYPE = 'rights-complaint-acknowledgement';
const RIGHTS_SUBJECT = 'individual_rights_request';
const DAY_MS = 24 * 60 * 60 * 1000;

export type RightsRequestTypeCode = 'access' | 'rectification' | 'erasure' | 'restriction' | 'portability' | 'objection' | 'complaint';
export type RightsDecisionTypeCode = 'granted' | 'partially-granted' | 'refused' | 'upheld' | 'partially-upheld' | 'not-upheld';

export interface RightsRequestProcess {
  /** The business process the request's case runs under. */
  processId: string;
  /** What UK GDPR or the DPA 2018 gives the person. */
  article: string;
  /** What the DPO must do once it is granted (or the complaint decided). */
  onDecision: string;
}

/**
 * Each request type's process (BL-623; pre-review BP-08 R08-5): access and
 * portability are fulfilled under BP-08-003; rectification, erasure,
 * restriction and objection are assessed under BP-08-004; a data-protection
 * complaint (DPA 2018 s.164A) is handled with the access requests it is
 * usually about, under BP-08-003.
 */
export const RIGHTS_REQUEST_PROCESS: Record<RightsRequestTypeCode, RightsRequestProcess> = {
  access:        { processId: 'BP-08-003', article: 'UK GDPR Art. 15', onDecision: 'Send the person a copy of their data, with the Art. 15(1) information, leaving out what an exemption covers.' },
  portability:   { processId: 'BP-08-003', article: 'UK GDPR Art. 20', onDecision: 'Give the person the data they provided in a structured, machine-readable form, or send it to the controller they name.' },
  rectification: { processId: 'BP-08-004', article: 'UK GDPR Art. 16', onDecision: 'Correct the data through a data-correction case (BP-08-002), and tell each recipient of it (Art. 19).' },
  erasure:       { processId: 'BP-08-004', article: 'UK GDPR Art. 17', onDecision: 'Erase the data at each source through its retention assignment and disposition (BP-08-005), and tell each recipient of it (Art. 19).' },
  restriction:   { processId: 'BP-08-004', article: 'UK GDPR Art. 18', onDecision: 'A granted request applies a processing-paused restriction; release flows only on an Art. 18(2) ground, and tell the person before it is lifted (Art. 18(3)).' },
  objection:     { processId: 'BP-08-004', article: 'UK GDPR Art. 21', onDecision: 'Stop the processing objected to: a no-marketing restriction for direct marketing (Art. 21(3)), otherwise a processing-paused restriction or the change at its source.' },
  complaint:     { processId: 'BP-08-003', article: 'DPA 2018 s.164A',  onDecision: 'Tell the person the outcome without undue delay, with their right to complain to the ICO.' },
};

const COMPLAINT_DECISIONS: readonly RightsDecisionTypeCode[] = ['upheld', 'partially-upheld', 'not-upheld'];
const RIGHTS_DECISIONS: readonly RightsDecisionTypeCode[] = ['granted', 'partially-granted', 'refused'];
const DECISIONS_WITH_REASON: readonly RightsDecisionTypeCode[] = ['refused', 'partially-granted'];

/**
 * The person's routes to complain, given with every decision (Art. 12(4) for
 * a refusal; DPA 2018 s.164A for the controller's own complaints route).
 */
export const COMPLAINT_ROUTE = {
  controller: 'You can complain to us about how we handled your request: contact our data protection officer, who will acknowledge your complaint within 30 days (Data Protection Act 2018 s.164A).',
  supervisoryAuthority: {
    name:      "Information Commissioner's Office",
    url:       'https://ico.org.uk/make-a-complaint/',
    telephone: '0303 123 1113',
  },
  judicialRemedy: 'You can also apply to a court to enforce your rights (Data Protection Act 2018 s.167).',
} as const;

export type ComplaintRoute = typeof COMPLAINT_ROUTE;

/** A refusal or partial grant, or granting an erasure or restriction, needs a second person (BL-481, review N-3). */
function needsSecondPerson(requestTypeCode: string, decisionTypeCode: RightsDecisionTypeCode): boolean {
  if (decisionTypeCode === 'refused' || decisionTypeCode === 'partially-granted') return true;
  return decisionTypeCode === 'granted' && (requestTypeCode === 'erasure' || requestTypeCode === 'restriction');
}

function deadlineTypeFor(requestTypeCode: string): string {
  return requestTypeCode === 'complaint' ? COMPLAINT_DEADLINE_TYPE : RIGHTS_DEADLINE_TYPE;
}

function toDto(row: typeof individualRightsRequests.$inferSelect, bc: { statusCode: string; ownerId: string; processId: string }, decided: boolean): IndividualRightsRequestDto {
  return {
    individualRightsRequestId: row.id,
    personId:                  row.personId,
    requestTypeCode:           row.requestTypeCode,
    statusCode:                bc.statusCode,
    ownerId:                   bc.ownerId,
    receivedAt:                row.receivedAt,
    statutoryDeadlineDate:     row.statutoryDeadlineDate,
    processId:                 bc.processId,
    clockPausedAt:             row.clockPausedAt,
    clockPauseReasonCode:      row.clockPauseReasonCode,
    pausedDays:                row.pausedDays,
    extensionMonths:           row.extensionMonths,
    extensionReasonCode:       row.extensionReasonCode,
    extensionPersonInformedAt: row.extensionPersonInformedAt,
    acknowledgedAt:            row.acknowledgedAt,
    decided,
  };
}

function processFor(requestTypeCode: string): RightsRequestProcess {
  const process = RIGHTS_REQUEST_PROCESS[requestTypeCode as RightsRequestTypeCode];
  if (!process) throw new ValidationError(`'${requestTypeCode}' is not a rights-request type`, [{ field: 'requestTypeCode', message: 'Not a request type' }]);
  return process;
}

export interface RecordSearchInput {
  searchedSystem: string;
  recordCount:    number;
}

export interface DecideRightsRequestInput {
  decisionTypeCode:    RightsDecisionTypeCode;
  legalBasis?:         string;
  /** rights-decision-reason, valid for the request type: required when refused or partly granted, otherwise absent. */
  decisionReasonCode?: string;
  /** rights-exemption-code: required, and only allowed, when the reason is exemption-applies. */
  exemptionCodes?:     string[];
}

export interface RightsDecisionResult {
  decisionId:     string;
  /** The processing-paused restriction a granted restriction request applied. */
  restrictionId:  string | null;
  complaintRoute: ComplaintRoute;
}

export interface RightsDecisionDto {
  decisionId:         string;
  decisionTypeCode:   string;
  decisionReasonCode: string | null;
  exemptionCodes:     string[];
  legalBasis:         string | null;
  decidedBy:          string;
  decidedAt:          Date;
}

export interface RightsRequestDetailDto extends IndividualRightsRequestDto {
  process:        RightsRequestProcess;
  decision:       RightsDecisionDto | null;
  complaintRoute: ComplaintRoute;
}

export interface IndividualRightsRequestDto {
  individualRightsRequestId: string;
  personId:                  string;
  requestTypeCode:           string;
  statusCode:                string;
  ownerId:                   string;
  receivedAt:                Date;
  /** For a complaint, the date it must be acknowledged by. */
  statutoryDeadlineDate:     string;
  processId:                 string;
  clockPausedAt:             Date | null;
  clockPauseReasonCode:      string | null;
  pausedDays:                number;
  extensionMonths:           number;
  extensionReasonCode:       string | null;
  extensionPersonInformedAt: Date | null;
  acknowledgedAt:            Date | null;
  decided:                   boolean;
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
    const dayBefore = new Date(date.getTime() - DAY_MS).toISOString().slice(0, 10);
    return new Date(`${await addWorkingDaysToDate(this.db, tenantId, dayBefore, 1, 'statutory')}T00:00:00Z`);
  }

  async #setDeadline(tx: TenantScopedDb, tenantId: string, request: { id: string; businessCaseId: string; requestTypeCode: string }, due: Date, actorId: string): Promise<void> {
    await this.#deadlines?.set(tx, {
      tenantId, subjectType: RIGHTS_SUBJECT, subjectId: request.id, businessCaseId: request.businessCaseId, processId: processFor(request.requestTypeCode).processId,
      deadlineTypeCode: deadlineTypeFor(request.requestTypeCode), dueAt: new Date(due.getTime() + DAY_MS - 1000), ownerRoleCode: 'dpo', actorId,
    });
  }

  async #closeDeadline(tx: TenantScopedDb, tenantId: string, request: { id: string; requestTypeCode: string }, statusCode: 'met' | 'cancelled', actorId: string): Promise<void> {
    const open = await this.#deadlines?.findOpen(tx, tenantId, RIGHTS_SUBJECT, request.id, deadlineTypeFor(request.requestTypeCode));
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
      if (r.requestTypeCode === 'complaint') throw new ConflictError('A complaint\'s acknowledgement clock cannot be stopped (DPA 2018 s.164A)');
      if (r.clockPausedAt) throw new ConflictError('The clock is already stopped');
      if (await this.#decided(tx, requestId)) throw new ConflictError('The request has been decided');
      await tx.update(individualRightsRequests).set({ clockPausedAt: clockNow(), clockPauseReasonCode: reasonCode }).where(eq(individualRightsRequests.id, r.id));
      await this.#closeDeadline(tx, tenantId, r, 'cancelled', actorId);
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
      await this.#setDeadline(tx, tenantId, current, due, actorId);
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
    if (r.requestTypeCode === 'complaint') throw new ConflictError('A complaint cannot be extended (DPA 2018 s.164A)');
    if (await withTenantContext(this.db, tenantId, (tx) => this.#decided(tx, requestId))) throw new ConflictError('The request has been decided');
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
    const process = processFor(input.requestTypeCode);
    const businessCaseId = await this.businessCases.openCase(tenantId, {
      subjectType: 'person',
      subjectId:   input.personId,
      processId:   process.processId,
      statusCode:  'open',
      ownerId:     input.ownerId,
    }, actorId);

    const id = randomUUID();
    const receivedAt = clockNow();
    // A complaint is acknowledged within 30 days beginning with the day it was
    // received (s.164A(3)): day 30, not rolled on.
    const due = input.requestTypeCode === 'complaint'
      ? new Date(Date.UTC(receivedAt.getUTCFullYear(), receivedAt.getUTCMonth(), receivedAt.getUTCDate() + 29))
      : await this.#dueDate(tenantId, receivedAt, 0, 0);
    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(individualRightsRequests).values({
        id,
        tenantId:              tenantId as Uuid,
        businessCaseId:        businessCaseId as Uuid,
        personId:              input.personId as Uuid,
        requestTypeCode:       input.requestTypeCode,
        receivedAt,
        statutoryDeadlineDate: due.toISOString().slice(0, 10),
        openedBy:              actorId,
      });
      await this.#setDeadline(tx, tenantId, { id, businessCaseId, requestTypeCode: input.requestTypeCode }, due, actorId);
    });
    return id;
  }

  /** Acknowledges a data-protection complaint (s.164A(3)): its deadline is met. */
  async acknowledge(tenantId: string, requestId: string, actorId: string): Promise<void> {
    await withTenantContext(this.db, tenantId, async (tx) => {
      const r = await this.#request(tx, tenantId, requestId);
      if (r.requestTypeCode !== 'complaint') throw new ConflictError('Only a complaint is acknowledged');
      if (r.acknowledgedAt) throw new ConflictError('The complaint has already been acknowledged');
      await tx.update(individualRightsRequests).set({ acknowledgedAt: clockNow() }).where(eq(individualRightsRequests.id, r.id));
      await this.#closeDeadline(tx, tenantId, r, 'met', actorId);
    });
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

  /**
   * Checks a decision against its request's type (BL-623): a complaint is
   * upheld, partly upheld or not upheld; any other request is granted, partly
   * granted or refused, and a refusal or partial grant gives a reason valid
   * for the type (Art. 12(4)), with the exemptions relied on when the reason
   * is an exemption.
   */
  async #checkDecision(tenantId: string, requestTypeCode: string, input: DecideRightsRequestInput): Promise<{ reason: string | null; exemptions: string[] }> {
    const allowed = requestTypeCode === 'complaint' ? COMPLAINT_DECISIONS : RIGHTS_DECISIONS;
    if (!allowed.includes(input.decisionTypeCode)) {
      throw new ValidationError(`A ${requestTypeCode} request is decided ${allowed.join(', ')}`, [{ field: 'decisionTypeCode', message: 'Not a decision for this request type' }]);
    }
    const reason = input.decisionReasonCode ?? null;
    const exemptions = [...new Set(input.exemptionCodes ?? [])];
    if (!DECISIONS_WITH_REASON.includes(input.decisionTypeCode)) {
      if (reason || exemptions.length > 0) throw new ValidationError('Only a refusal or partial grant gives a reason or exemptions', [{ field: 'decisionReasonCode', message: 'Not allowed for this decision' }]);
      return { reason: null, exemptions: [] };
    }
    if (!reason) throw new ValidationError('A refusal or partial grant must give its reason (Art. 12(4))', [{ field: 'decisionReasonCode', message: 'Required' }]);
    if (this.#valueSets) {
      const set = await this.#valueSets.getValueSet('rights-decision-reason', tenantId, { include: 'active' });
      const member = set?.members.find((m) => m.code === reason);
      if (!member) throw new ValidationError(`'${reason}' is not a rights-decision-reason`, [{ field: 'decisionReasonCode', message: 'Not in the value set' }]);
      const types = (member.sourceMetadata?.['requestTypes'] as string[] | undefined) ?? [];
      if (!types.includes(requestTypeCode)) throw new ValidationError(`'${reason}' is not a reason to refuse a ${requestTypeCode} request`, [{ field: 'decisionReasonCode', message: 'Not a reason for this request type' }]);
    }
    if (reason === 'exemption-applies') {
      if (exemptions.length === 0) throw new ValidationError('Name the DPA 2018 exemptions relied on', [{ field: 'exemptionCodes', message: 'Required when an exemption applies' }]);
      for (const code of exemptions) {
        if (await this.#valueSets?.validateFieldValue('rights_decision', 'exemption_codes', code, tenantId) === false) {
          throw new ValidationError(`'${code}' is not a rights-exemption-code`, [{ field: 'exemptionCodes', message: 'Not in the value set' }]);
        }
      }
    } else if (exemptions.length > 0) {
      throw new ValidationError('Exemptions are given only when the reason is exemption-applies', [{ field: 'exemptionCodes', message: 'Not allowed for this reason' }]);
    }
    return { reason, exemptions };
  }

  /**
   * Decides the request, once. The decision meets its statutory deadline; a
   * complaint decided before it was acknowledged is acknowledged by it. A
   * granted restriction request applies a processing-paused restriction in
   * the same transaction (Art. 18; BL-623).
   */
  async decide(tenantId: string, requestId: string, input: DecideRightsRequestInput, decidedBy: string, options: { mayApplyRestriction?: boolean } = {}): Promise<RightsDecisionResult> {
    const id = randomUUID();
    const pre = await withTenantContext(this.db, tenantId, (tx) => this.#request(tx, tenantId, requestId));
    const { reason, exemptions } = await this.#checkDecision(tenantId, pre.requestTypeCode, input);
    if (pre.requestTypeCode === 'restriction' && input.decisionTypeCode === 'granted' && options.mayApplyRestriction === false) {
      throw new ForbiddenError('Granting a restriction request applies a restriction: only the data protection team may grant it');
    }
    if (pre.openedBy && pre.openedBy === decidedBy && needsSecondPerson(pre.requestTypeCode, input.decisionTypeCode)) {
      throw new ForbiddenError('A refusal, partial grant, erasure or restriction is decided by someone other than the person who opened the request (BL-481)');
    }
    let restrictionId: string | null = null;
    let eventId: string | null = null;
    await withTenantContext(this.db, tenantId, async (tx) => {
      const r = await this.#request(tx, tenantId, requestId);
      if (await this.#decided(tx, requestId)) throw new ConflictError('The request has already been decided');
      await tx.insert(rightsDecisions).values({
        id,
        tenantId:                  tenantId as Uuid,
        individualRightsRequestId: requestId as Uuid,
        decisionTypeCode:          input.decisionTypeCode,
        legalBasis:                input.legalBasis ?? null,
        decisionReasonCode:        reason,
        exemptionCodes:            exemptions,
        decidedBy,
        decidedAt:                 clockNow(),
      });
      if (r.requestTypeCode === 'complaint' && !r.acknowledgedAt) {
        await tx.update(individualRightsRequests).set({ acknowledgedAt: clockNow() }).where(eq(individualRightsRequests.id, r.id));
      }
      // The decision answers the request: its statutory deadline is met (BL-583).
      await this.#closeDeadline(tx, tenantId, r, 'met', decidedBy);
      if (r.requestTypeCode === 'restriction' && input.decisionTypeCode === 'granted') {
        ({ id: restrictionId, eventId } = await this.#applyIn(tx, tenantId, r.personId, 'processing-paused', decidedBy, id));
      }
    });
    if (restrictionId) {
      await this.#publish(tenantId, eventId);
      await this.#dispatch(tenantId);
    }
    return { decisionId: id, restrictionId, complaintRoute: COMPLAINT_ROUTE };
  }

  /** One request with its clock, process, decision and the complaint route (BL-623). */
  async getRequest(tenantId: string, requestId: string): Promise<RightsRequestDetailDto> {
    const { row, d } = await withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.select().from(individualRightsRequests).where(and(
        eq(individualRightsRequests.id, requestId as Uuid), eq(individualRightsRequests.tenantId, tenantId as Uuid),
      )).limit(1);
      if (!row) throw new NotFoundError('IndividualRightsRequest', requestId);
      const [d] = await tx.select().from(rightsDecisions).where(eq(rightsDecisions.individualRightsRequestId, row.id)).limit(1);
      return { row, d };
    });
    const bc = await this.businessCases.getCurrentCase(row.businessCaseId, tenantId);
    {
      return {
        ...toDto(row, bc ?? { statusCode: 'open', ownerId: '', processId: processFor(row.requestTypeCode).processId }, Boolean(d)),
        process: processFor(row.requestTypeCode),
        decision: d ? {
          decisionId: d.id, decisionTypeCode: d.decisionTypeCode, decisionReasonCode: d.decisionReasonCode, exemptionCodes: d.exemptionCodes,
          legalBasis: d.legalBasis, decidedBy: d.decidedBy, decidedAt: d.decidedAt,
        } : null,
        complaintRoute: COMPLAINT_ROUTE,
      };
    }
  }

  #notices: RestrictionNotices | null = null;

  /** Tells each recipient of the person's data when a restriction is applied or lifted (Art. 19; ADR-040 3, BL-602). */
  useRecipientNotices(notices: RestrictionNotices): void {
    this.#notices = notices;
  }

  /** Applies a restriction in the caller's transaction; returns the event to publish after the commit. */
  async #applyIn(tx: TenantScopedDb, tenantId: string, personId: string, restrictionTypeCode: string, appliedBy: string, rightsDecisionId?: string): Promise<{ id: string; eventId: string | null }> {
    const id = randomUUID();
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
    return { id, eventId: await this.#restrictionChanged(tx, tenantId, id) };
  }

  async applyRestriction(tenantId: string, personId: string, restrictionTypeCode: string, appliedBy: string, rightsDecisionId?: string): Promise<string> {
    const { id, eventId } = await withTenantContext(this.db, tenantId, (tx) => this.#applyIn(tx, tenantId, personId, restrictionTypeCode, appliedBy, rightsDecisionId));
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

  /**
   * A schedule for one record class (BL-478): the class decides the trigger,
   * and the period is whole months or 'permanent'.
   */
  async createSchedule(tenantId: string, entityType: string, retentionPeriodMonths: string, triggerEventCode: string | undefined, description?: string): Promise<string> {
    const cls = RECORD_CLASSES.find((c) => c.code === entityType);
    if (!cls) {
      throw new ValidationError(`Unknown record class '${entityType}'`, [{ field: 'entityType', message: `one of ${RECORD_CLASSES.map((c) => c.code).join(', ')}` }]);
    }
    if (triggerEventCode !== undefined && triggerEventCode !== cls.trigger) {
      throw new ValidationError(`A ${cls.code} schedule counts from ${cls.trigger}`, [{ field: 'triggerEventCode', message: `must be ${cls.trigger}` }]);
    }
    if (!/^(\d+|permanent)$/.test(retentionPeriodMonths.trim())) {
      throw new ValidationError('The period is a whole number of months or permanent', [{ field: 'retentionPeriodMonths', message: 'whole months or permanent' }]);
    }
    retentionPeriodMonths = retentionPeriodMonths.trim();
    triggerEventCode = cls.trigger;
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

  #holdListeners: Array<(tenantId: string, entityId: string, changeKey: string) => Promise<void>> = [];

  /** Told when a hold is placed or lifted, with the held entity (BL-186: a leaver's account follows appeal, complaint and ombudsman holds). */
  onHoldChanged(listener: (tenantId: string, entityId: string, changeKey: string) => Promise<void>): void {
    this.#holdListeners.push(listener);
  }

  async placeHold(tenantId: string, retentionAssignmentId: string, holdReasonCode: string, appliedBy: string): Promise<string> {
    if (this.#valueSets) {
      const set = await this.#valueSets.getValueSet('record-hold-reason-code', tenantId, { include: 'active' });
      if (!set?.members.some((m) => m.code === holdReasonCode)) {
        throw new ValidationError(`Unknown hold reason '${holdReasonCode}'`, [{ field: 'holdReasonCode', message: 'not in record-hold-reason-code' }]);
      }
    }
    const id = randomUUID();
    const entityId = await withTenantContext(this.db, tenantId, async (tx) => {
      const [assignment] = await tx.select({ entityId: retentionAssignments.entityId }).from(retentionAssignments)
        .where(and(eq(retentionAssignments.id, retentionAssignmentId as Uuid), eq(retentionAssignments.tenantId, tenantId as Uuid)));
      if (!assignment) throw new NotFoundError('Retention assignment', retentionAssignmentId);
      await tx.insert(recordHolds).values({
        id,
        tenantId:              tenantId as Uuid,
        retentionAssignmentId: retentionAssignmentId as Uuid,
        holdReasonCode,
        appliedBy,
        appliedAt:             clockNow(),
        liftedAt:              null,
      });
      return assignment.entityId;
    });
    for (const l of this.#holdListeners) await l(tenantId, entityId, `hold-placed:${id}`);
    return id;
  }

  /** Lifts a hold once its reason has ended (BL-186); a lifted hold stays as history. */
  async liftHold(tenantId: string, holdId: string, liftedBy: string): Promise<{ holdId: string; entityId: string }> {
    const entityId = await withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.select({ liftedAt: recordHolds.liftedAt, entityId: retentionAssignments.entityId })
        .from(recordHolds)
        .innerJoin(retentionAssignments, eq(retentionAssignments.id, recordHolds.retentionAssignmentId))
        .where(and(eq(recordHolds.id, holdId as Uuid), eq(recordHolds.tenantId, tenantId as Uuid)));
      if (!row) throw new NotFoundError('Record hold', holdId);
      const updated = await tx.update(recordHolds).set({ liftedAt: clockNow(), liftedBy })
        .where(and(eq(recordHolds.id, holdId as Uuid), eq(recordHolds.tenantId, tenantId as Uuid), isNull(recordHolds.liftedAt)))
        .returning({ id: recordHolds.id });
      if (updated.length === 0) throw new ConflictError('This hold is already lifted');
      return row.entityId;
    });
    for (const l of this.#holdListeners) await l(tenantId, entityId, `hold-lifted:${holdId}`);
    return { holdId, entityId };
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
    const processIds = [...new Set(Object.values(RIGHTS_REQUEST_PROCESS).map((p) => p.processId))];
    const businessCaseRows = (await Promise.all(processIds.map((p) => this.businessCases.listCasesByProcess(tenantId, p, statusCode)))).flat();
    if (businessCaseRows.length === 0) return [];

    const { requestRows, decidedIds } = await withTenantContext(this.db, tenantId, async (tx) => {
      const requestRows = await tx.select().from(individualRightsRequests).where(and(
        eq(individualRightsRequests.tenantId, tenantId as Uuid),
        inArray(individualRightsRequests.businessCaseId, businessCaseRows.map((r) => r.caseId as Uuid)),
      ));
      const decided = requestRows.length === 0 ? [] : await tx.select({ requestId: rightsDecisions.individualRightsRequestId }).from(rightsDecisions)
        .where(inArray(rightsDecisions.individualRightsRequestId, requestRows.map((r) => r.id)));
      return { requestRows, decidedIds: new Set(decided.map((d) => d.requestId)) };
    });
    const businessCaseById = new Map(businessCaseRows.map((r) => [r.caseId, r]));
    return requestRows
      .map((row) => {
        const bc = businessCaseById.get(row.businessCaseId);
        return bc ? toDto(row, bc, decidedIds.has(row.id)) : null;
      })
      .filter((r): r is IndividualRightsRequestDto => r !== null)
      .sort((a, b) => a.statutoryDeadlineDate.localeCompare(b.statutoryDeadlineDate));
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
