import { createHash, randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  engagementOutcomes,
  enrolments,
  ukviAttendanceReports,
  ukviComplianceAlerts,
  ukviEngagementEvidenceSnapshots,
  ukviSponsorDecisions,
  ukviVisaStatuses,
  type Db,
  type TenantScopedDb,
  withTenantContext,
  enrolmentCurrentSql,
  enrolmentCurrent,
} from '@revelation-srs/db';
import {
  EVENT_TYPES,
  NotFoundError,
  ValidationError,
  type RegulatoryUkviAttendanceSubmittedV1Payload,
  type RegulatoryUkviComplianceAlertRaisedV1Payload,
  type RegulatoryUkviVisaStatusUpdatedV1Payload,
} from '@revelation-srs/domain';

import type { CaseDeadlineService } from '../cases/case-deadline-service.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import { RuleTrace, type RuleVersionCitation, type RulesEngine } from '../rules-engine/engine.js';
import type { WorkflowBridgeService } from '../platform-controls/workflow-bridge-service.js';
import type { ReviewActivitiesService } from '../platform-controls/review-activities.js';
import type { ReviewExecutionService } from '../platform-controls/review-execution-service.js';
import type { ValueSetService } from '../value-sets/service.js';
import { clockNow } from '../clock.js';
import { REGULATOR_FLOWS, type RegulatoryLineHolds } from '../privacy/regulatory-holds.js';

import type { CasCaseService } from './cas-case-service.js';
import { RegulatoryExchangeService } from './exchange-service.js';



export interface UkviCasSubmissionRequestDto {
  workflowInstanceId: string;
  workflowTaskId:      string;
  statusCode:          string;
  recordCount:         number;
  context:             Record<string, unknown>;
  startedAt:           Date;
}

interface SponsoredStudentRow {
  enrolment_id: string;
  person_id: string;
  cas_reference: string | null;
  programme_id: string | null;
  programme_code: string | null;
  programme_title: string | null;
  status_code: string;
  legal_first_name: string | null;
  legal_family_name: string | null;
}

interface AttendanceReportRow {
  id: string;
  report_payload: unknown;
  submitted_at: Date | string;
}

export interface UkviPersonData {
  personId: string;
  legalFirstName: string | null;
  legalFamilyName: string | null;
  dateOfBirth: string | null;
  nationalityCode: string | null;
  programmeId: string | null;
  programmeCode: string | null;
  programmeTitle: string | null;
  modeOfStudyCode: string;
  academicYearOfEntry: string;
  startDate: string;
  expectedEndDate: string | null;
}

export interface UkviAttendanceStudent {
  enrolmentId: string;
  personId: string;
  casReference: string | null;
  programmeId: string | null;
  programmeCode: string | null;
  programmeTitle: string | null;
  enrolmentStatusCode: string;
  legalFirstName: string | null;
  legalFamilyName: string | null;
  absenceCount: number;
  thresholdBreached: boolean;
  attendanceDataCompleteness: 'pending-attendance-integration' | 'provided';
}

export interface UkviAttendanceReportPayload {
  academicPeriodId: string;
  generatedAt: string;
  studentCount: number;
  threshold: {
    unauthorisedAbsencesPerEightWeeks: number;
  };
  _attendance_data_completeness: 'pending-attendance-integration' | 'provided';
  students: UkviAttendanceStudent[];
}

export interface UkviVisaStatusUpdateInput {
  statusCode: string;
  effectiveDate: string;
  rawPayload?: Record<string, unknown>;
  idempotencyKey?: string;
}

export interface UkviComplianceAlertDto {
  alertId: string;
  enrolmentId: string;
  casReference: string | null;
  alertTypeCode: string;
  triggeredAt: Date;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  sourceRef: string | null;
  resolutionCode: string | null;
}

export interface UkviEvidenceSnapshotDto {
  snapshotId: string;
  enrolmentId: string;
  engagementAlertId: string;
  policyVersionId: string;
  evidenceWindowFrom: Date;
  evidenceWindowTo: Date;
  evidenceSummary: Record<string, unknown>;
  evidenceHash: string;
  evidenceQualityCode: string;
  createdAt: Date;
  createdBy: string;
}

export interface UkviSponsorDecisionDto {
  decisionId: string;
  enrolmentId: string;
  evidenceSnapshotId: string;
  outcomeCode: string;
  rationaleCode: string;
  guidanceVersion: string;
  statusCode: string;
  decidedAt: Date;
  decidedBy: string;
  authorisedAt: Date | null;
  authorisedBy: string | null;
  externalReportId: string | null;
}

export class UkviService {
  private readonly exchanges: RegulatoryExchangeService;

  constructor(
    private readonly db: Db,
    /** Domain events, through the outbox after the change commits (ADR-038; moving them into the change's transaction is BL-608). */
    private readonly events: EventOutbox,
    private readonly valueSets: ValueSetService,
    private readonly rules: RulesEngine,
    exchanges?: RegulatoryExchangeService,
    private readonly workflowBridge?: WorkflowBridgeService,
    private readonly reviewExecution?: ReviewExecutionService,
    private readonly casCases?: CasCaseService,
  ) {
    this.exchanges = exchanges ?? new RegulatoryExchangeService(db);
  }

  #holds: RegulatoryLineHolds | null = null;

  /**
   * Holds a processing-paused person's sponsor report (ADR-040 2.1, BL-599);
   * a released report is sent then, with its event.
   */
  useRestrictionHolds(holds: RegulatoryLineHolds): void {
    this.#holds = holds;
    holds.onRelease('ukvi-sponsor-report', async (tenantId, line) => {
      const summary = line.payloadSummary as { reportId: string; academicPeriodId: string };
      const events = await withTenantContext(this.db, tenantId, async (tx) => {
        await holds.sent(tx, tenantId, line, 'restriction-change');
        return [await this.#publishAttendanceSubmitted(tx, tenantId, 'restriction-change', {
          academicPeriodId: summary.academicPeriodId, reportId: summary.reportId, submittedAt: clockNow().toISOString(), studentCount: 1,
        })];
      });
      await this.events.publishNow(tenantId, events);
    });
  }

  async #personOfEnrolment(tenantId: string, enrolmentId: string | null): Promise<string | null> {
    if (!enrolmentId) return null;
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select({ personId: enrolments.personId }).from(enrolments)
      .where(and(eq(enrolments.id, enrolmentId as `${string}-${string}-${string}-${string}-${string}`), enrolmentCurrent())).limit(1));
    return row?.personId ?? null;
  }

  /** The CAS submission approval is now the CAS case's own approval step (D-16): nothing runs on the worker. */
  registerWorkflowEffects(activities: ReviewActivitiesService): void {
    void activities;
  }


  generateAttendanceReport(
    _tenantId: string,
    _academicPeriodId: string,
    _actorId: string,
  ): Promise<{ reportId: string; payload: UkviAttendanceReportPayload }> {
    return Promise.reject(new ValidationError(
      'Direct attendance-report generation is retired; create an engagement evidence snapshot, record a human sponsor decision and obtain independent authorisation',
    ));
  }

  async processVisaStatusUpdate(
    tenantId: string,
    casReference: string,
    update: UkviVisaStatusUpdateInput,
    actorId: string,
  ): Promise<{ visaStatusId: string; alertId: string | null }> {
    await this.#validateVisaStatus(tenantId, update.statusCode);
    // The CAS case holding this CAS number (D-16). A visa is usually granted before the
    // applicant is converted, so the status is kept on the case until there is an enrolment.
    const casCase = await this.casCases?.findByCasReference(tenantId, casReference);
    if (!casCase) throw new NotFoundError('UKVI CAS reference', casReference);
    const casRequest = { enrolmentId: casCase.enrolmentId };

    const now = clockNow();
    const visaStatusId = randomUUID();
    const rawPayload = update.rawPayload ?? { casReference, ...update };

    // The event commits with the visa status (ADR-038, BL-608).
    const visaEvents = await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(ukviVisaStatuses).values({
        versionId: randomUUID(),
        id: visaStatusId,
        tenantId,
        enrolmentId: casRequest.enrolmentId,
        casCaseId: casCase.casCaseId,
        casReference,
        statusCode: update.statusCode,
        effectiveDate: update.effectiveDate,
        rawPayload,
        validFrom: now,
        validTo: null,
        recordedAt: now,
        recordedUntil: null,
      });
      if (!casRequest.enrolmentId) return [];
      return [await this.#publishVisaStatusUpdated(tx, tenantId, actorId, {
        enrolmentId: casRequest.enrolmentId,
        casReference,
        statusCode: update.statusCode,
        effectiveDate: update.effectiveDate,
      })];
    });
    await this.events.publishNow(tenantId, visaEvents);

    await this.exchanges.recordExchange(
      tenantId,
      'ukvi-sponsor-compliance.v1',
      {
        directionCode: 'inbound',
        exchangeTypeCode: 'ukvi-visa-status',
        idempotencyKey: update.idempotencyKey ?? `ukvi-visa-status:${casReference}:${update.statusCode}:${update.effectiveDate}`,
        payloadHash: hashPayload(rawPayload),
        payloadSummary: {
          enrolmentId: casRequest.enrolmentId,
          casReference,
          statusCode: update.statusCode,
          effectiveDate: update.effectiveDate,
        },
      },
      actorId,
    );

    let alertId: string | null = null;
    if (casRequest.enrolmentId && (update.statusCode === 'curtailed' || update.statusCode === 'refused')) {
      alertId = await this.#raiseAlertIfAbsent(
        tenantId,
        casRequest.enrolmentId,
        casReference,
        'visa-curtailed',
        actorId,
        now,
      );
    }

    for (const listener of this.#visaListeners) await listener(tenantId, casCase.personId, update.statusCode, actorId);
    return { visaStatusId, alertId };
  }

  #visaListeners: Array<(tenantId: string, personId: string, statusCode: string, actorId: string) => Promise<unknown>> = [];

  /** Something that follows a visa status change, such as a right-to-study recheck (D-17). */
  onVisaStatus(listener: (tenantId: string, personId: string, statusCode: string, actorId: string) => Promise<unknown>): void {
    this.#visaListeners.push(listener);
  }

  async evaluateComplianceAlerts(tenantId: string, actorId: string): Promise<{ alertsRaised: number }> {
    const trace = new RuleTrace();
    const threshold = await this.#getAttendanceThreshold(tenantId, trace);
    const latestReport = await this.#loadLatestAttendanceReport(tenantId);
    const students = extractAttendanceStudents(latestReport?.report_payload);
    const now = clockNow();
    let alertsRaised = 0;

    for (const student of students) {
      if (student.absenceCount < threshold) continue;
      const alertId = await this.#raiseAlertIfAbsent(
        tenantId,
        student.enrolmentId,
        student.casReference,
        'attendance-threshold-breach',
        actorId,
        now,
        true,
        trace.entries,
      );
      if (alertId) alertsRaised += 1;
    }

    return { alertsRaised };
  }

  #deadlines: CaseDeadlineService | null = null;

  /** A status-change report is due 10 working days after the decision (BL-213); resolving it meets the deadline. */
  useCaseDeadlines(deadlines: CaseDeadlineService): void {
    this.#deadlines = deadlines;
  }

  async resolveComplianceAlert(alertId: string, tenantId: string, actorId: string): Promise<void> {
    const now = clockNow();
    const updated = await withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.select({ id: ukviComplianceAlerts.id, sourceRef: ukviComplianceAlerts.sourceRef, resolvedAt: ukviComplianceAlerts.resolvedAt })
        .from(ukviComplianceAlerts)
        .where(and(eq(ukviComplianceAlerts.id, alertId), eq(ukviComplianceAlerts.tenantId, tenantId))).limit(1);
      if (!row) return null;
      // A status-change report (BL-213) is closed by making it; other alerts keep no resolution code.
      const report = row.sourceRef?.startsWith('student-status-case:') ?? false;
      await tx.update(ukviComplianceAlerts)
        .set({ resolvedAt: now, resolvedBy: actorId, ...(report && !row.resolvedAt ? { resolutionCode: 'reported' } : {}) })
        .where(eq(ukviComplianceAlerts.id, alertId));
      const open = await this.#deadlines?.findOpen(tx, tenantId, 'ukvi_compliance_alert', alertId, 'ukvi-status-report');
      if (open) await this.#deadlines!.close(tx, tenantId, open.id, 'met', actorId);
      return row.id;
    });

    if (!updated) throw new NotFoundError('UKVI compliance alert', alertId);
  }

  async listComplianceAlerts(tenantId: string, unresolvedOnly = false): Promise<UkviComplianceAlertDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(ukviComplianceAlerts)
        .where(
          and(
            eq(ukviComplianceAlerts.tenantId, tenantId),
            ...(unresolvedOnly ? [isNull(ukviComplianceAlerts.resolvedAt)] : []),
          ),
        ),
    );

    return rows.map((row) => ({
      alertId: row.id,
      enrolmentId: row.enrolmentId,
      casReference: row.casReference,
      alertTypeCode: row.alertTypeCode,
      triggeredAt: row.triggeredAt,
      resolvedAt: row.resolvedAt,
      resolvedBy: row.resolvedBy,
      sourceRef: row.sourceRef,
      resolutionCode: row.resolutionCode,
    }));
  }

  /**
   * Reads the attendance module's sponsor-compliance-referral handoff
   * (POST /students/:personId/engagement-outcomes, outcomeCode
   * 'referred-sponsor-compliance') rather than joining the module's own
   * alert/case/referral tables directly — those moved to modules/attendance
   * in the Stage 1 extraction and are no longer reachable from core.
   */
  async createEngagementEvidenceSnapshot(
    tenantId: string,
    engagementAlertId: string,
    actorId: string,
  ): Promise<UkviEvidenceSnapshotDto> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({
        enrolmentId:          engagementOutcomes.enrolmentId,
        policyVersionId:      engagementOutcomes.policyVersionId,
        evidenceWindowFrom:   engagementOutcomes.evidenceWindowFrom,
        evidenceWindowTo:     engagementOutcomes.evidenceWindowTo,
        evidenceSnapshot:     engagementOutcomes.evidenceSnapshot,
        evidenceHash:         engagementOutcomes.evidenceHash,
        reevaluationRequired: engagementOutcomes.reevaluationRequired,
        recordedAt:           engagementOutcomes.recordedAt,
      })
        .from(engagementOutcomes)
        .where(and(
          eq(engagementOutcomes.tenantId, tenantId),
          eq(engagementOutcomes.sourceAlertId, engagementAlertId),
          eq(engagementOutcomes.outcomeCode, 'referred-sponsor-compliance'),
          isNull(engagementOutcomes.recordedUntil),
        ))
        .limit(1),
    );
    const source = rows[0];
    if (!source || !source.policyVersionId || !source.evidenceWindowFrom
      || !source.evidenceWindowTo || !source.evidenceSnapshot || !source.evidenceHash) {
      throw new NotFoundError('sponsor-compliance engagement referral', engagementAlertId);
    }

    const quality = source.reevaluationRequired ? 'reconciliation-required' : 'verified';
    const inserted = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.insert(ukviEngagementEvidenceSnapshots).values({
        tenantId,
        enrolmentId: source.enrolmentId,
        engagementAlertId,
        policyVersionId: source.policyVersionId!,
        evidenceWindowFrom: new Date(source.evidenceWindowFrom!),
        evidenceWindowTo: new Date(source.evidenceWindowTo!),
        evidenceSummary: source.evidenceSnapshot!,
        evidenceHash: source.evidenceHash!,
        evidenceQualityCode: quality,
        sourceRecordedAt: new Date(source.recordedAt),
        createdBy: actorId,
      }).onConflictDoNothing().returning(),
    );

    const snapshot = inserted[0] ?? (await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(ukviEngagementEvidenceSnapshots).where(and(
        eq(ukviEngagementEvidenceSnapshots.tenantId, tenantId),
        eq(ukviEngagementEvidenceSnapshots.engagementAlertId, engagementAlertId),
        eq(ukviEngagementEvidenceSnapshots.evidenceHash, source.evidenceHash!),
      )).limit(1),
    ))[0];
    if (!snapshot) throw new ValidationError('Could not create UKVI engagement evidence snapshot');
    return toEvidenceSnapshotDto(snapshot);
  }

  async createSponsorDecision(
    tenantId: string,
    input: {
      evidenceSnapshotId: string;
      outcomeCode: 'report' | 'no-report' | 'further-review';
      rationaleCode: string;
      guidanceVersion: string;
    },
    actorId: string,
  ): Promise<UkviSponsorDecisionDto> {
    if (!input.rationaleCode.trim() || !input.guidanceVersion.trim()) {
      throw new ValidationError('Rationale code and guidance version are required');
    }
    const snapshots = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(ukviEngagementEvidenceSnapshots).where(and(
        eq(ukviEngagementEvidenceSnapshots.id, input.evidenceSnapshotId),
        eq(ukviEngagementEvidenceSnapshots.tenantId, tenantId),
      )).limit(1),
    );
    const snapshot = snapshots[0];
    if (!snapshot) throw new NotFoundError('UKVI engagement evidence snapshot', input.evidenceSnapshotId);
    if (snapshot.evidenceQualityCode !== 'verified' && input.outcomeCode !== 'further-review') {
      throw new ValidationError('Evidence requiring reconciliation cannot support a report/no-report decision');
    }
    const inserted = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.insert(ukviSponsorDecisions).values({
        tenantId,
        enrolmentId: snapshot.enrolmentId,
        evidenceSnapshotId: snapshot.id,
        outcomeCode: input.outcomeCode,
        rationaleCode: input.rationaleCode,
        guidanceVersion: input.guidanceVersion,
        decidedBy: actorId,
      }).onConflictDoNothing().returning(),
    );
    if (!inserted[0]) throw new ValidationError('A sponsor decision already exists for this evidence snapshot');
    return toSponsorDecisionDto(inserted[0]);
  }

  async authoriseSponsorDecision(
    decisionId: string,
    tenantId: string,
    actorId: string,
  ): Promise<UkviSponsorDecisionDto> {
    const decisions = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(ukviSponsorDecisions).where(and(
        eq(ukviSponsorDecisions.id, decisionId),
        eq(ukviSponsorDecisions.tenantId, tenantId),
      )).limit(1),
    );
    const decision = decisions[0];
    if (!decision) throw new NotFoundError('UKVI sponsor decision', decisionId);
    if (decision.statusCode !== 'pending-authorisation') {
      throw new ValidationError('Sponsor decision is already authorised');
    }
    if (decision.decidedBy === actorId) {
      throw new ValidationError('The decision maker cannot authorise their own sponsor decision');
    }
    const now = clockNow();
    let reportId: string | null = null;
    if (decision.outcomeCode === 'report') {
      const snapshots = await withTenantContext(this.db, tenantId, async (tx) =>
        tx.select().from(ukviEngagementEvidenceSnapshots).where(eq(
          ukviEngagementEvidenceSnapshots.id,
          decision.evidenceSnapshotId,
        )).limit(1),
      );
      const snapshot = snapshots[0]!;
      const payload = {
        decisionId,
        enrolmentId: decision.enrolmentId,
        guidanceVersion: decision.guidanceVersion,
        rationaleCode: decision.rationaleCode,
        evidenceSnapshotId: snapshot.id,
        evidenceHash: snapshot.evidenceHash,
        evidenceWindowFrom: snapshot.evidenceWindowFrom.toISOString(),
        evidenceWindowTo: snapshot.evidenceWindowTo.toISOString(),
        authorisedAt: now.toISOString(),
        authorisedBy: actorId,
      };
      const academicPeriod = await this.#academicPeriodForEvidenceWindow(
        tenantId,
        snapshot.evidenceWindowFrom,
      );
      const [report] = await withTenantContext(this.db, tenantId, (tx) => tx.insert(ukviAttendanceReports).values({
        tenantId,
        academicPeriodId: academicPeriod,
        submittedAt: now,
        reportPayload: payload,
        submittedBy: actorId,
      }).returning({ id: ukviAttendanceReports.id }));
      reportId = report!.id;
      const personId = await this.#personOfEnrolment(tenantId, decision.enrolmentId);
      const line = {
        directionCode: 'outbound' as const,
        personId,
        exchangeTypeCode: 'ukvi-sponsor-report',
        idempotencyKey: `ukvi-sponsor-decision:${decisionId}`,
        payloadHash: hashPayload(payload),
        payloadSummary: { decisionId, reportId, enrolmentId: decision.enrolmentId, academicPeriodId: academicPeriod },
      };
      // A restricted person's report is stored and held, not sent; the DPO's deadline is UKVI's reporting window (ADR-040 2.1).
      const blocker = await this.#holds?.blocking(tenantId, personId, REGULATOR_FLOWS.ukvi) ?? null;
      if (blocker && personId) {
        await this.exchanges.recordExchange(tenantId, 'ukvi-sponsor-compliance.v1', { ...line, statusCode: 'held' }, actorId,
          (tx, ex) => this.#holds!.hold(tx, { tenantId, exchangeId: ex.id, personId, flowCode: REGULATOR_FLOWS.ukvi, restrictionId: blocker, actorId }));
      } else {
        // The event commits with the report's exchange (ADR-038, BL-608).
        const reportEvents: string[] = [];
        await this.exchanges.recordExchange(tenantId, 'ukvi-sponsor-compliance.v1', { ...line, sentAt: now }, actorId, async (tx) => {
          reportEvents.push(await this.#publishAttendanceSubmitted(tx, tenantId, actorId, {
            academicPeriodId: academicPeriod, reportId: reportId!, submittedAt: now.toISOString(), studentCount: 1,
          }));
        });
        await this.events.publishNow(tenantId, reportEvents);
      }
    }
    const updated = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.update(ukviSponsorDecisions).set({
        statusCode: 'authorised',
        authorisedAt: now,
        authorisedBy: actorId,
        externalReportId: reportId,
      }).where(and(
        eq(ukviSponsorDecisions.id, decisionId),
        eq(ukviSponsorDecisions.tenantId, tenantId),
      )).returning(),
    );
    return toSponsorDecisionDto(updated[0]!);
  }

  async listSponsorDecisions(tenantId: string): Promise<UkviSponsorDecisionDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(ukviSponsorDecisions)
        .where(eq(ukviSponsorDecisions.tenantId, tenantId)),
    );
    return rows.map(toSponsorDecisionDto);
  }

  async getOperationalStatus(tenantId: string): Promise<{
    reconciliationRequired: number;
    pendingAuthorisation: number;
    failedExchanges: number;
  }> {
    const rows = (await withTenantContext(this.db, tenantId, async (tx) => tx.execute(sql`
      SELECT
        (SELECT count(*)::int FROM ukvi_engagement_evidence_snapshot
          WHERE tenant_id = ${tenantId} AND evidence_quality_code = 'reconciliation-required')
          AS reconciliation_required,
        (SELECT count(*)::int FROM ukvi_sponsor_decision
          WHERE tenant_id = ${tenantId} AND status_code = 'pending-authorisation')
          AS pending_authorisation,
        (SELECT count(*)::int FROM integration_exchange
          WHERE tenant_id = ${tenantId}
            AND contract_id = 'ukvi-sponsor-compliance.v1'
            AND status_code IN ('failed', 'dead-letter'))
          AS failed_exchanges
    `))) as unknown as Array<{
      reconciliation_required: number;
      pending_authorisation: number;
      failed_exchanges: number;
    }>;
    const row = rows[0]!;
    return {
      reconciliationRequired: row.reconciliation_required,
      pendingAuthorisation: row.pending_authorisation,
      failedExchanges: row.failed_exchanges,
    };
  }

  async #academicPeriodForEvidenceWindow(tenantId: string, evidenceFrom: Date): Promise<string> {
    const rows = (await withTenantContext(this.db, tenantId, async (tx) => tx.execute(sql`
      SELECT id
      FROM academic_period
      WHERE tenant_id = ${tenantId}
        AND start_date <= ${evidenceFrom.toISOString()}::date
        AND end_date >= ${evidenceFrom.toISOString()}::date
      ORDER BY start_date DESC
      LIMIT 1
    `))) as unknown as Array<{ id: string }>;
    if (!rows[0]) throw new NotFoundError('academic period for UKVI evidence', evidenceFrom.toISOString());
    return rows[0].id;
  }

  async #loadSponsoredStudents(tenantId: string): Promise<SponsoredStudentRow[]> {
    return (await withTenantContext(this.db, tenantId, async (tx) =>
      tx.execute(sql`
        WITH assigned_cas AS (
          SELECT DISTINCT ON (tenant_id, enrolment_id)
            tenant_id,
            enrolment_id,
            cas_reference
          FROM cas_case
          WHERE tenant_id = ${tenantId}
            AND recorded_until IS NULL
            AND status_code = 'assigned'
            AND enrolment_id IS NOT NULL
          ORDER BY tenant_id, enrolment_id, valid_from DESC
        ),
        profile_sponsored AS (
          SELECT DISTINCT tenant_id, enrolment_id
          FROM student_regulatory_profile
          WHERE tenant_id = ${tenantId}
            AND recorded_until IS NULL
            AND ukvi_sponsorship_required = true
            AND enrolment_id IS NOT NULL
        )
        SELECT DISTINCT ON (e.id)
          e.id AS enrolment_id,
          e.person_id,
          assigned_cas.cas_reference,
          e.programme_id,
          pr.code AS programme_code,
          pr.title AS programme_title,
          e.status_code,
          pi.legal_first_name,
          pi.legal_family_name
        FROM enrolment e
        LEFT JOIN assigned_cas
          ON assigned_cas.tenant_id = e.tenant_id
         AND assigned_cas.enrolment_id = e.id
        LEFT JOIN profile_sponsored
          ON profile_sponsored.tenant_id = e.tenant_id
         AND profile_sponsored.enrolment_id = e.id
        JOIN person_identity pi
          ON pi.person_id = e.person_id
         AND pi.tenant_id = ${tenantId}
         AND pi.recorded_until IS NULL
        LEFT JOIN programme pr
          ON pr.id = e.programme_id
         AND pr.tenant_id = ${tenantId}
         AND pr.recorded_until IS NULL
        WHERE e.tenant_id = ${tenantId}
          AND ${enrolmentCurrentSql('e')}
          AND e.status_code IN ('enrolled', 'intermitting', 'suspended')
          AND (assigned_cas.enrolment_id IS NOT NULL OR profile_sponsored.enrolment_id IS NOT NULL)
        ORDER BY e.id
      `),
    )) as unknown as SponsoredStudentRow[];
  }

  async #loadLatestAttendanceReport(tenantId: string): Promise<AttendanceReportRow | null> {
    const rows = (await withTenantContext(this.db, tenantId, async (tx) =>
      tx.execute(sql`
        SELECT id, report_payload, submitted_at
        FROM ukvi_attendance_report
        WHERE tenant_id = ${tenantId}
        ORDER BY submitted_at DESC
        LIMIT 1
      `),
    )) as unknown as AttendanceReportRow[];

    return rows[0] ?? null;
  }

  async #raiseAlertIfAbsent(
    tenantId: string,
    enrolmentId: string,
    casReference: string | null,
    alertTypeCode: string,
    actorId: string,
    triggeredAt: Date,
    includeResolvedDuplicates = false,
    ruleVersions: RuleVersionCitation[] = [],
  ): Promise<string | null> {
    const existing = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select({ id: ukviComplianceAlerts.id })
        .from(ukviComplianceAlerts)
        .where(
          and(
            eq(ukviComplianceAlerts.tenantId, tenantId),
            eq(ukviComplianceAlerts.enrolmentId, enrolmentId),
            eq(ukviComplianceAlerts.alertTypeCode, alertTypeCode),
            ...(includeResolvedDuplicates ? [] : [isNull(ukviComplianceAlerts.resolvedAt)]),
          ),
        )
        .limit(1),
    );
    if (existing[0]) return null;

    // Use ON CONFLICT DO NOTHING against the unique partial index
    // (tenant_id, enrolment_id, alert_type_code) WHERE resolved_at IS NULL
    // to guard against a concurrent insert that passed the SELECT check above.
    // The event commits with the alert (ADR-038, BL-608).
    const raised = await withTenantContext(this.db, tenantId, async (tx) => {
      const inserted = await tx
        .insert(ukviComplianceAlerts)
        .values({
          tenantId,
          enrolmentId,
          casReference,
          alertTypeCode,
          triggeredAt,
          resolvedAt: null,
          resolvedBy: null,
          ruleVersions: ruleVersions as unknown as Array<Record<string, unknown>>,
        })
        .onConflictDoNothing()
        .returning({ id: ukviComplianceAlerts.id });
      if (!inserted[0]) return null; // concurrent insert won the race; not an error
      const event = await this.#publishComplianceAlertRaised(tx, tenantId, actorId, {
        enrolmentId,
        alertTypeCode,
        casReference,
        triggeredAt: triggeredAt.toISOString(),
      });
      return { alertId: inserted[0].id, event };
    });
    if (!raised) return null;
    await this.events.publishNow(tenantId, [raised.event]);
    return raised.alertId;
  }

  async #validateVisaStatus(tenantId: string, statusCode: string): Promise<void> {
    const isValid = await this.valueSets.validateFieldValue('ukvi_visa_status', 'status_code', statusCode, tenantId);
    if (!isValid) {
      throw new ValidationError(
        `Invalid UKVI visa status '${statusCode}'`,
        [{ field: 'statusCode', message: `Value '${statusCode}' is not active in the configured value set` }],
      );
    }
  }

  async #getAttendanceThreshold(tenantId: string, trace: RuleTrace): Promise<number> {
    const ctx = { tenantId, programmeId: '' };
    const rule = await this.rules.getRuleOrDefault<{ maxUnauthorisedAbsences?: number; threshold?: number } | number>(
      ctx, 'ukvi-attendance-threshold', 'default', { maxUnauthorisedAbsences: 10 }, trace,
    );
    if (typeof rule === 'number') return rule;
    return rule.maxUnauthorisedAbsences ?? rule.threshold ?? 10;
  }

  #publishAttendanceSubmitted(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatoryUkviAttendanceSubmittedV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_UKVI_ATTENDANCE_SUBMITTED, correlationId: actorId, dataClassification: 'regulatory', payload: payload as unknown as Record<string, unknown> });
  }

  #publishVisaStatusUpdated(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatoryUkviVisaStatusUpdatedV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_UKVI_VISA_STATUS_UPDATED, correlationId: actorId, dataClassification: 'sensitive', payload: payload as unknown as Record<string, unknown> });
  }

  #publishComplianceAlertRaised(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatoryUkviComplianceAlertRaisedV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_UKVI_COMPLIANCE_ALERT, correlationId: actorId, dataClassification: 'sensitive', payload: payload as unknown as Record<string, unknown> });
  }
}


function toEvidenceSnapshotDto(
  row: typeof ukviEngagementEvidenceSnapshots.$inferSelect,
): UkviEvidenceSnapshotDto {
  return {
    snapshotId: row.id,
    enrolmentId: row.enrolmentId,
    engagementAlertId: row.engagementAlertId,
    policyVersionId: row.policyVersionId,
    evidenceWindowFrom: row.evidenceWindowFrom,
    evidenceWindowTo: row.evidenceWindowTo,
    evidenceSummary: row.evidenceSummary,
    evidenceHash: row.evidenceHash,
    evidenceQualityCode: row.evidenceQualityCode,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
  };
}

function toSponsorDecisionDto(
  row: typeof ukviSponsorDecisions.$inferSelect,
): UkviSponsorDecisionDto {
  return {
    decisionId: row.id,
    enrolmentId: row.enrolmentId,
    evidenceSnapshotId: row.evidenceSnapshotId,
    outcomeCode: row.outcomeCode,
    rationaleCode: row.rationaleCode,
    guidanceVersion: row.guidanceVersion,
    statusCode: row.statusCode,
    decidedAt: row.decidedAt,
    decidedBy: row.decidedBy,
    authorisedAt: row.authorisedAt,
    authorisedBy: row.authorisedBy,
    externalReportId: row.externalReportId,
  };
}

function hashPayload(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function extractAttendanceStudents(payload: unknown): Array<{
  enrolmentId: string;
  casReference: string | null;
  absenceCount: number;
}> {
  if (!payload || typeof payload !== 'object') return [];
  const students = (payload as { students?: unknown }).students;
  if (!Array.isArray(students)) return [];

  return students
    .map((student) => {
      if (!student || typeof student !== 'object') return null;
      const record = student as Record<string, unknown>;
      const enrolmentId = typeof record['enrolmentId'] === 'string' ? record['enrolmentId'] : null;
      if (!enrolmentId) return null;
      const absenceCount = typeof record['absenceCount'] === 'number' ? record['absenceCount'] : 0;
      const casReference = typeof record['casReference'] === 'string' ? record['casReference'] : null;
      return { enrolmentId, casReference, absenceCount };
    })
    .filter((student): student is { enrolmentId: string; casReference: string | null; absenceCount: number } => Boolean(student));
}
