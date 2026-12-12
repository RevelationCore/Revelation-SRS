import { createHash, randomUUID } from 'node:crypto';

import { and, asc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';

import type { AttendanceDb } from '../db/client.js';
import { withAttendanceTenantContext } from '../db/client.js';
import { engagementAlerts, engagementObservations, engagementPolicyVersions, expectedEngagementEvents } from '../db/schema/index.js';
import { outcomeRestriction } from '../projections/restriction.js';
import { findPersonIdByEnrolmentId } from '../repositories/projection-repository.js';
import type { SrsEngagementOutcomeClient } from '../srs/srs-engagement-outcome-client.js';

import { CalculationHeldError, ConflictError, NotFoundError, SeparationOfDutiesError, ValidationError } from './engagement-service.js';
import type { LocalEventSink } from './engagement-service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * ADR-040 4 (BL-625): the at-risk engagement outcome that a matched policy
 * records in core without anyone deciding it. A processing-paused student's
 * evaluation is held (no rule run); under no-automated-decision the alert is
 * raised but at-risk is recorded only when a person opens an intervention.
 */
export const AT_RISK_SITE = 'engagement.at-risk';
/** On an alert's explanation: at-risk waits for the person who triages the alert. */
export const AT_RISK_REFERRED = 'referred-to-triage';

/**
 * BL-468 (BP-04 delegate review N1, C2): a policy version is always created
 * as a draft. It is approved by a separate call, by someone with
 * engagement:policy:approve who is not its author (approvePolicy).
 */
export interface CreateEngagementPolicyInput {
  policyCode: string; versionNumber: number; displayName: string;
  validFrom: string; validTo?: string;
  applicability?: Record<string, unknown>; evidenceWindowDays: number;
  minimumExpectedEvents: number; minimumAbsenceCount: number;
  minimumAbsenceRate: number; severityCode: 'low' | 'medium' | 'high';
  reviewDeadlineDays: number;
}
export interface EvaluateEngagementInput {
  policyVersionId: string; personId: string; enrolmentId: string;
  evidenceWindowFrom: string; evidenceWindowTo: string;
}
export interface EngagementPolicyDto {
  policyVersionId: string; policyId: string; policyCode: string; versionNumber: number;
  displayName: string; statusCode: string; validFrom: Date; validTo: Date | null;
  applicability: Record<string, unknown>; evidenceWindow: Record<string, unknown>;
  alertRules: Record<string, unknown>; reviewDeadline: Record<string, unknown>;
  approvedBy: string | null; approvedAt: Date | null;
}
export interface EngagementAlertDto {
  alertId: string; personId: string; enrolmentId: string; policyVersionId: string;
  evidenceWindowFrom: Date; evidenceWindowTo: Date; evidenceSnapshot: Record<string, unknown>;
  evidenceHash: string; explanation: Record<string, unknown>; severityCode: string;
  statusCode: string; reevaluationRequired: boolean; recordedAt: Date;
}
/**
 * BL-250 (SME-71): UKVI Student sponsor guidance Document 2, s.7.27 caps the
 * non-engagement period before intervention at 60 calendar days, 30 for
 * remote delivery, with research students excluded. The limits are a
 * regulatory maximum, so they are fixed here; a tenant may choose less.
 */
export const STUDENT_ROUTE_ENGAGEMENT_LIMITS = {
  guidanceVersion: 'Student sponsor guidance 10/2026', maxInterventionDays: 60, maxRemoteInterventionDays: 30,
} as const;

/** The structured applicability keys the limit reads, with their allowed values (SME-71). */
const APPLICABILITY_VALUES = {
  studentRoute: ['included', 'excluded'],
  deliveryMode: ['in-person', 'remote', 'mixed'],
  studyType: ['taught', 'research', 'all'],
} as const;

export interface SponsorGuidanceCheck {
  guidanceVersion: string; result: 'within-limit' | 'exempt-research' | 'not-student-route';
  limitDays: number | null; interventionPeriodDays: number; checkedAt: string;
}

/**
 * Checks a policy's intervention period (evidence window plus review
 * deadline: the latest an intervention can start after non-engagement
 * begins) against the Student-route limit, and returns the record to stamp
 * on the policy. Undeclared keys are read the strict way: Student route
 * included, remote delivery, all study types.
 */
export function checkSponsorGuidance(applicability: Record<string, unknown>, evidenceWindowDays: number, reviewDeadlineDays: number, now: Date): SponsorGuidanceCheck {
  const limits = STUDENT_ROUTE_ENGAGEMENT_LIMITS;
  const interventionPeriodDays = evidenceWindowDays + reviewDeadlineDays;
  const base = { guidanceVersion: limits.guidanceVersion, interventionPeriodDays, checkedAt: now.toISOString() };
  if (applicability['studentRoute'] === 'excluded') return { ...base, result: 'not-student-route', limitDays: null };
  if (applicability['studyType'] === 'research') return { ...base, result: 'exempt-research', limitDays: null };
  const inPerson = applicability['deliveryMode'] === 'in-person';
  const limitDays = inPerson ? limits.maxInterventionDays : limits.maxRemoteInterventionDays;
  if (interventionPeriodDays > limitDays) {
    throw new ValidationError(
      `The intervention period (evidence window ${evidenceWindowDays} days plus review deadline ${reviewDeadlineDays} days = ${interventionPeriodDays} days) `
      + `exceeds the ${limitDays}-day maximum for Student-route students${inPerson ? '' : ' on remote, mixed or undeclared delivery'} (${limits.guidanceVersion}). `
      + 'Shorten the window or the deadline, or declare the policy\'s applicability (studentRoute, deliveryMode, studyType).',
    );
  }
  return { ...base, result: 'within-limit', limitDays };
}

function validateApplicability(applicability: Record<string, unknown>): void {
  if ('sponsorGuidanceCheck' in applicability) {
    throw new ValidationError('applicability.sponsorGuidanceCheck is recorded by the system and cannot be supplied');
  }
  for (const [key, allowed] of Object.entries(APPLICABILITY_VALUES)) {
    const value = applicability[key];
    if (value !== undefined && !(allowed as readonly unknown[]).includes(value)) {
      throw new ValidationError(`applicability.${key} must be one of ${allowed.join(', ')}`);
    }
  }
}

interface Rules {
  minimumExpectedEvents: number; minimumAbsenceCount: number;
  minimumAbsenceRate: number; severityCode: string;
}

export class EngagementPolicyService {
  constructor(
    private readonly db: AttendanceDb,
    private readonly srsOutcomeClient: SrsEngagementOutcomeClient,
    private readonly onEvent: LocalEventSink = () => {},
  ) {}

  async createPolicy(tenantId: string, input: CreateEngagementPolicyInput, actorId: string): Promise<EngagementPolicyDto> {
    const validFrom = this.#date(input.validFrom, 'validFrom');
    const validTo = input.validTo ? this.#date(input.validTo, 'validTo') : null;
    if (validTo && validTo <= validFrom) throw new ValidationError('validTo must be after validFrom');
    for (const [field, value] of [
      ['versionNumber', input.versionNumber], ['evidenceWindowDays', input.evidenceWindowDays],
      ['minimumExpectedEvents', input.minimumExpectedEvents], ['minimumAbsenceCount', input.minimumAbsenceCount],
      ['reviewDeadlineDays', input.reviewDeadlineDays],
    ] as const) {
      if (!Number.isInteger(value) || value < 1) throw new ValidationError(`${field} must be a positive integer`);
    }
    if (input.minimumAbsenceRate < 0 || input.minimumAbsenceRate > 1) {
      throw new ValidationError('minimumAbsenceRate must be between 0 and 1');
    }
    const now = new Date();
    const applicability = input.applicability ?? {};
    validateApplicability(applicability);
    const sponsorGuidanceCheck = checkSponsorGuidance(applicability, input.evidenceWindowDays, input.reviewDeadlineDays, now);
    const rows = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      tx.insert(engagementPolicyVersions).values({
        versionId: randomUUID(), id: randomUUID(), tenantId: tenantId as Uuid,
        policyCode: input.policyCode, versionNumber: input.versionNumber, displayName: input.displayName,
        statusCode: 'draft', applicability: { ...applicability, sponsorGuidanceCheck },
        evidenceWindow: { durationDays: input.evidenceWindowDays },
        alertRules: {
          minimumExpectedEvents: input.minimumExpectedEvents, minimumAbsenceCount: input.minimumAbsenceCount,
          minimumAbsenceRate: input.minimumAbsenceRate, severityCode: input.severityCode,
        },
        reviewDeadline: { durationDays: input.reviewDeadlineDays },
        approvedBy: null, approvedAt: null,
        actorId, validFrom, validTo, recordedAt: now, recordedUntil: null,
      }).returning(),
    );
    return this.#policy(rows[0]!);
  }

  /**
   * Approve a draft policy version (BL-468). The approval is a new recorded
   * version of the same policy version (ADR-013): the draft is closed and the
   * approved version, with a new policyVersionId, replaces it. The author of
   * the draft may not approve it, whatever roles they hold.
   */
  async approvePolicy(tenantId: string, policyVersionId: string, actorId: string): Promise<EngagementPolicyDto> {
    const row = await withAttendanceTenantContext(this.db, tenantId, async (tx) => {
      const [draft] = await tx.select().from(engagementPolicyVersions).where(and(
        eq(engagementPolicyVersions.tenantId, tenantId as Uuid),
        eq(engagementPolicyVersions.versionId, policyVersionId as Uuid),
        isNull(engagementPolicyVersions.recordedUntil),
      )).limit(1).for('update');
      if (!draft) throw new NotFoundError(`Engagement policy version ${policyVersionId} not found`);
      if (draft.statusCode !== 'draft') throw new ValidationError(`Engagement policy version ${policyVersionId} is ${draft.statusCode}, not draft`);
      if (draft.actorId === actorId) {
        throw new SeparationOfDutiesError('An engagement policy is approved by someone other than its author');
      }
      const now = new Date();
      // BL-250 (SME-71): the limit is checked again on what is stored, so a draft made earlier is caught too.
      const sponsorGuidanceCheck = checkSponsorGuidance(
        draft.applicability, Number(draft.evidenceWindow['durationDays']), Number(draft.reviewDeadline['durationDays']), now,
      );
      const closed = await tx.update(engagementPolicyVersions).set({ recordedUntil: now }).where(and(
        eq(engagementPolicyVersions.versionId, draft.versionId), isNull(engagementPolicyVersions.recordedUntil),
      )).returning({ versionId: engagementPolicyVersions.versionId });
      if (closed.length !== 1) throw new ConflictError(`Engagement policy version ${policyVersionId} changed while it was being approved`);
      const [approved] = await tx.insert(engagementPolicyVersions).values({
        ...draft, versionId: randomUUID(), statusCode: 'approved', applicability: { ...draft.applicability, sponsorGuidanceCheck },
        approvedBy: actorId, approvedAt: now, actorId, recordedAt: now, recordedUntil: null,
      }).returning();
      return approved!;
    });
    return this.#policy(row);
  }

  async listPolicies(tenantId: string, policyCode?: string): Promise<EngagementPolicyDto[]> {
    const rows = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      tx.select().from(engagementPolicyVersions).where(and(
        eq(engagementPolicyVersions.tenantId, tenantId as Uuid), isNull(engagementPolicyVersions.recordedUntil),
        policyCode ? eq(engagementPolicyVersions.policyCode, policyCode) : undefined,
      )).orderBy(asc(engagementPolicyVersions.policyCode), asc(engagementPolicyVersions.versionNumber)),
    );
    return rows.map((row) => this.#policy(row));
  }

  async evaluate(
    tenantId: string, input: EvaluateEngagementInput, actorId: string, correlationId: string,
  ): Promise<{ matched: boolean; alertCreated: boolean; alert: EngagementAlertDto | null }> {
    const from = this.#date(input.evidenceWindowFrom, 'evidenceWindowFrom');
    const to = this.#date(input.evidenceWindowTo, 'evidenceWindowTo');
    if (to <= from) throw new ValidationError('evidenceWindowTo must be after evidenceWindowFrom');
    const policy = await this.#approvedPolicy(input.policyVersionId, tenantId, to);
    const configuredWindowDays = Number(policy.evidenceWindow['durationDays']);
    const requestedWindowDays = (to.valueOf() - from.valueOf()) / 86_400_000;
    if (!Number.isFinite(configuredWindowDays) || requestedWindowDays > configuredWindowDays) {
      throw new ValidationError('Evidence window exceeds the approved policy duration');
    }
    await this.#ensureEnrolment(input.enrolmentId, input.personId, tenantId);
    // The person's restrictions, from this module's projection (ADR-040 1.6), at site 'engagement.at-risk'.
    const restriction = await withAttendanceTenantContext(this.db, tenantId, (tx) => outcomeRestriction(tx, tenantId, input.personId, 'engagement'));
    if (restriction === 'hold') throw new CalculationHeldError('The engagement evaluation');
    const rules = this.#rules(policy.alertRules);
    const evidence = await withAttendanceTenantContext(this.db, tenantId, async (tx) => {
      const events = await tx.select().from(expectedEngagementEvents).where(and(
        eq(expectedEngagementEvents.tenantId, tenantId as Uuid),
        eq(expectedEngagementEvents.personId, input.personId as Uuid),
        eq(expectedEngagementEvents.enrolmentId, input.enrolmentId as Uuid),
        isNull(expectedEngagementEvents.recordedUntil), gte(expectedEngagementEvents.scheduledFrom, from),
        lte(expectedEngagementEvents.scheduledFrom, to),
      )).orderBy(asc(expectedEngagementEvents.scheduledFrom));
      const ids = events.map((event) => event.id);
      const observations = ids.length === 0 ? [] : await tx.select().from(engagementObservations).where(and(
        eq(engagementObservations.tenantId, tenantId as Uuid),
        inArray(engagementObservations.expectedEventId, ids as Uuid[]),
        isNull(engagementObservations.recordedUntil),
      ));
      return { events, observations };
    });
    const observationByEvent = new Map(evidence.observations.map((row) => [row.expectedEventId, row]));
    const unsafeCodes = new Set(['missing', 'duplicate', 'disputed', 'conflicting', 'quarantined']);
    const items = evidence.events.map((event) => {
      const observation = observationByEvent.get(event.id);
      return {
        expectedEventId: event.id, scheduledFrom: event.scheduledFrom.toISOString(),
        observationVersionId: observation?.versionId ?? null, outcomeCode: observation?.outcomeCode ?? null,
        dataQualityCode: observation?.dataQualityCode ?? 'missing',
      };
    });
    const absenceCount = items.filter((item) => item.outcomeCode === 'absent' || item.outcomeCode === 'not-captured').length;
    const unsafeEvidenceCount = items.filter((item) => unsafeCodes.has(item.dataQualityCode)).length;
    const absenceRate = items.length === 0 ? 0 : absenceCount / items.length;
    const matched = items.length >= rules.minimumExpectedEvents
      && absenceCount >= rules.minimumAbsenceCount && absenceRate >= rules.minimumAbsenceRate;
    if (!matched) return { matched: false, alertCreated: false, alert: null };
    const snapshot = {
      schemaVersion: 1, expectedEventCount: items.length, absenceCount, absenceRate, unsafeEvidenceCount, items,
    };
    const evidenceHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    const explanation = {
      policyCode: policy.policyCode, policyVersion: policy.versionNumber, rules,
      facts: { expectedEventCount: items.length, absenceCount, absenceRate, unsafeEvidenceCount },
      decision: unsafeEvidenceCount > 0 ? 'reconciliation-required' : 'human-review-required',
      automatedAdverseActionPermitted: false,
      ...(restriction === 'refer' ? { atRiskOutcome: AT_RISK_REFERRED } : {}),
    };
    const existing = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      tx.select().from(engagementAlerts).where(and(
        eq(engagementAlerts.tenantId, tenantId as Uuid), eq(engagementAlerts.personId, input.personId as Uuid),
        eq(engagementAlerts.policyVersionId, input.policyVersionId as Uuid),
        eq(engagementAlerts.evidenceWindowFrom, from), eq(engagementAlerts.evidenceWindowTo, to),
        eq(engagementAlerts.evidenceHash, evidenceHash), isNull(engagementAlerts.recordedUntil),
      )).limit(1),
    );
    if (existing[0]) return { matched: true, alertCreated: false, alert: this.#alert(existing[0]) };
    const statusCode = unsafeEvidenceCount > 0 ? 'suspended-reconciliation' : 'open';
    const now = new Date();
    const rows = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      tx.insert(engagementAlerts).values({
        versionId: randomUUID(), id: randomUUID(), tenantId: tenantId as Uuid,
        personId: input.personId as Uuid, enrolmentId: input.enrolmentId as Uuid,
        policyVersionId: input.policyVersionId as Uuid, evidenceWindowFrom: from, evidenceWindowTo: to,
        evidenceSnapshot: snapshot, evidenceHash, explanation, severityCode: rules.severityCode,
        statusCode, reevaluationRequired: unsafeEvidenceCount > 0, actorId,
        validFrom: now, validTo: null, recordedAt: now, recordedUntil: null,
      }).returning(),
    );
    const alert = this.#alert(rows[0]!);
    this.onEvent({
      id: randomUUID(),
      type: statusCode === 'suspended-reconciliation' ? 'attendance.alert.suspended' : 'attendance.alert.raised',
      tenantId, correlationId, occurredAt: now.toISOString(),
      payload: { alertId: alert.alertId, personId: alert.personId, severityCode: rules.severityCode, statusCode },
    });

    // Hand off the recorded outcome to core SRS — core is the system of
    // record for the operational effect; this module owns only the evidence
    // and evaluation that produced it.
    if (statusCode !== 'suspended-reconciliation' && restriction === 'apply') {
      await this.srsOutcomeClient.submitOutcome({
        idempotencyKey: alert.alertId,
        personId: alert.personId,
        enrolmentId: alert.enrolmentId,
        outcomeCode: 'at-risk',
        severityCode: rules.severityCode,
        effectiveFrom: now.toISOString(),
        sourceAlertId: alert.alertId,
      });
    }
    return { matched: true, alertCreated: true, alert };
  }

  async listAlerts(tenantId: string, filter: { personId?: string; statusCode?: string }): Promise<EngagementAlertDto[]> {
    const rows = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      tx.select().from(engagementAlerts).where(and(
        eq(engagementAlerts.tenantId, tenantId as Uuid), isNull(engagementAlerts.recordedUntil),
        filter.personId ? eq(engagementAlerts.personId, filter.personId as Uuid) : undefined,
        filter.statusCode ? eq(engagementAlerts.statusCode, filter.statusCode) : undefined,
      )).orderBy(asc(engagementAlerts.evidenceWindowTo)),
    );
    return rows.map((row) => this.#alert(row));
  }

  async #approvedPolicy(id: string, tenantId: string, at: Date): Promise<EngagementPolicyDto> {
    const rows = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      tx.select().from(engagementPolicyVersions).where(and(
        eq(engagementPolicyVersions.tenantId, tenantId as Uuid), eq(engagementPolicyVersions.versionId, id as Uuid),
        eq(engagementPolicyVersions.statusCode, 'approved'), lte(engagementPolicyVersions.validFrom, at),
        isNull(engagementPolicyVersions.recordedUntil),
      )).limit(1),
    );
    if (!rows[0] || (rows[0].validTo && rows[0].validTo <= at)) throw new NotFoundError(`Approved engagement policy version ${id} not found`);
    return this.#policy(rows[0]);
  }
  async #ensureEnrolment(enrolmentId: string, personId: string, tenantId: string): Promise<void> {
    const resolvedPersonId = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      findPersonIdByEnrolmentId(tx, tenantId, enrolmentId),
    );
    if (!resolvedPersonId || resolvedPersonId !== personId) throw new NotFoundError(`Enrolment ${enrolmentId} not found`);
  }
  #rules(value: Record<string, unknown>): Rules {
    const valueRules = value as Partial<Rules>;
    if (typeof valueRules.minimumExpectedEvents !== 'number' || typeof valueRules.minimumAbsenceCount !== 'number'
      || typeof valueRules.minimumAbsenceRate !== 'number' || typeof valueRules.severityCode !== 'string') {
      throw new ValidationError('Policy alert rules are invalid');
    }
    return valueRules as Rules;
  }
  #date(value: string, field: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) throw new ValidationError(`${field} must be an ISO 8601 date-time`);
    return date;
  }
  #policy(row: typeof engagementPolicyVersions.$inferSelect): EngagementPolicyDto {
    return {
      policyVersionId: row.versionId, policyId: row.id, policyCode: row.policyCode, versionNumber: row.versionNumber,
      displayName: row.displayName, statusCode: row.statusCode, validFrom: row.validFrom, validTo: row.validTo,
      applicability: row.applicability, evidenceWindow: row.evidenceWindow, alertRules: row.alertRules,
      reviewDeadline: row.reviewDeadline, approvedBy: row.approvedBy, approvedAt: row.approvedAt,
    };
  }
  #alert(row: typeof engagementAlerts.$inferSelect): EngagementAlertDto {
    return {
      alertId: row.id, personId: row.personId, enrolmentId: row.enrolmentId, policyVersionId: row.policyVersionId,
      evidenceWindowFrom: row.evidenceWindowFrom, evidenceWindowTo: row.evidenceWindowTo,
      evidenceSnapshot: row.evidenceSnapshot, evidenceHash: row.evidenceHash, explanation: row.explanation,
      severityCode: row.severityCode, statusCode: row.statusCode, reevaluationRequired: row.reevaluationRequired,
      recordedAt: row.recordedAt,
    };
  }
}
