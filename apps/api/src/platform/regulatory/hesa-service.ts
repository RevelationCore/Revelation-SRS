import { createHash, randomUUID } from 'node:crypto';

import { and, desc, eq, sql } from 'drizzle-orm';
import {
  hesaIdentifierAssignments,
  hesaStudentReturnRecords,
  hesaStudentReturns,
  hesaSubmissions,
  hesaValidationIssues,
  hesaValidationReports,
  workflowDefinitions,
  workflowDefinitionVersions,
  workflowInstances,
  workflowTasks,
  type Db,
  type HesaStudentReturn,
  type TenantScopedDb,
  withTenantContext,
  enrolmentCurrentSql,
} from '@revelation-srs/db';
import {
  EVENT_TYPES,
  NotFoundError,
  RestrictionHeldError,
  ValidationError,
  type RegulatoryHesaIdAssignedV1Payload,
  type RegulatoryHesaReturnGeneratedV1Payload,
  type RegulatoryHesaReturnSubmittedV1Payload,
} from '@revelation-srs/domain';

import type { WorkflowBridgeService } from '../platform-controls/workflow-bridge-service.js';
import { GovernedReview, type ReviewDecisionResult, type ReviewEffectInput } from '../platform-controls/governed-review.js';
import type { ReviewActivitiesService } from '../platform-controls/review-activities.js';
import type { ReviewExecutionService } from '../platform-controls/review-execution-service.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import type { StudentService } from '../students/service.js';
import { clockNow } from '../clock.js';
import type { RegulatoryLineHolds } from '../privacy/regulatory-holds.js';

import { RegulatoryExchangeService } from './exchange-service.js';
import { HesaSidService } from './hesa-sid.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

const HESA_SUBMISSION_WORKFLOW_CODE = 'hesa-return-submission-approval';
const HESA_SUBMISSION_DECISION_STEP_KEY = 'approve-or-reject-submission';
const HESA_SUBMISSION_GATEWAY_KEY = 'G01';

export interface HesaSubmissionRequestDto {
  workflowInstanceId: string;
  workflowTaskId:      string;
  statusCode:          string;
  context:             Record<string, unknown>;
  startedAt:           Date;
}

interface HesaEnrolmentRow {
  enrolment_id: string;
  mode_of_study_code: string;
  fee_band_code: string | null;
  academic_year_of_entry: string;
  programme_code: string | null;
  qualification_type_code: string | null;
  owning_school: string | null;
}

interface HesaSourceRow {
  person_id: string;
  hesa_id: string | null;
  legal_first_name: string | null;
  legal_family_name: string | null;
  date_of_birth: string | null;
  gender_code: string | null;
  nationality_code: string | null;
  enrolments: HesaEnrolmentRow[];
  // Representative enrolment used for top-level HESA fields (first by academic_year_of_entry)
  mode_of_study_code: string;
  fee_band_code: string | null;
  academic_year_of_entry: string;
  programme_code: string | null;
  qualification_type_code: string | null;
  owning_school: string | null;
}

export interface HesaReturnDto {
  returnId: string;
  academicYear: string;
  statusCode: string;
  submittedAt: Date | null;
  validatedAt: Date | null;
  submissionReference: string | null;
  amendmentOfId: string | null;
  generatedBy: string;
  generatedAt: Date;
  recordCount: number;
  /** Number of records that differ from the original return (non-null when amendmentOfId is set). */
  amendedRecordCount: number | null;
  validationSummary: {
    blockingErrorCount: number;
    warningCount: number;
  };
}

export interface HesaValidationResult {
  isValid: boolean;
  errors: Array<{ field: string; enrolmentId: string | null; message: string }>;
  warnings: Array<{ field: string; enrolmentId: string | null; message: string }>;
}

export interface HesaValidationReportPayload {
  issues?: Array<{
    studentReference?: string;
    enrolmentId?: string;
    fieldCode?: string;
    severityCode?: 'error' | 'warning';
    message?: string;
    externalReference?: string;
  }>;
  identifierAssignments?: Array<{
    studentReference?: string;
    enrolmentId?: string;
    hesaId: string;
  }>;
  [key: string]: unknown;
}

export class HesaService {
  private readonly exchanges: RegulatoryExchangeService;

  constructor(
    private readonly db: Db,
    /** Domain events, through the outbox after the change commits (ADR-038; moving them into the change's transaction is BL-608). */
    private readonly events: EventOutbox,
    private readonly students: StudentService,
    exchanges?: RegulatoryExchangeService,
    private readonly workflowBridge?: WorkflowBridgeService,
    private readonly reviewExecution?: ReviewExecutionService,
  ) {
    this.exchanges = exchanges ?? new RegulatoryExchangeService(db);
  }

  #holds: RegulatoryLineHolds | null = null;

  /**
   * ADR-040 2.2 (BL-600): records of people whose processing is paused on
   * F-SIS-HESA-01 are flagged at generation, and the return is not submitted
   * while any is held. Never left out or altered.
   */
  useRestrictionHolds(holds: RegulatoryLineHolds): void {
    this.#holds = holds;
  }

  /** The records held back by a restriction: the person-level view (ADR-040 2.2). */
  async restrictionHeldRecords(returnId: string, tenantId: string): Promise<Array<{ recordId: string; enrolmentId: string; personId: string }>> {
    await this.#requireReturn(returnId, tenantId);
    return this.#holds ? this.#holds.heldInHesaReturn(tenantId, returnId) : [];
  }

  async #refuseWhileHeld(returnId: string, tenantId: string): Promise<void> {
    const held = await this.restrictionHeldRecords(returnId, tenantId);
    if (held.length > 0) throw new RestrictionHeldError(held.length, 'This HESA return');
  }

  #submissionReview(): GovernedReview {
    if (!this.workflowBridge) throw new ValidationError('HESA submission workflow is not configured');
    return new GovernedReview(this.workflowBridge, this.reviewExecution, {
      workflowCode: HESA_SUBMISSION_WORKFLOW_CODE,
      stepKey: HESA_SUBMISSION_DECISION_STEP_KEY,
      gatewayKey: HESA_SUBMISSION_GATEWAY_KEY,
      outcomeStepKey: 'request-closed',
      assigneeRoleCode: 'regulatory-officer',
      subjectEntityType: 'hesa_student_return',
      effectDecisionCodes: ['approved'],
    });
  }

  /** On Temporal-run requests the worker marks the return submitted before the review closes. */
  registerWorkflowEffects(activities: ReviewActivitiesService): void {
    if (!this.workflowBridge) return;
    this.#submissionReview().register(activities, (input) => this.#applySubmissionApproval(input));
  }

  async #applySubmissionApproval(input: ReviewEffectInput): Promise<Record<string, unknown>> {
    const context = input.context as { returnId: string; submissionReference?: string };
    const hesaReturn = await this.#requireReturn(context.returnId, input.tenantId);
    if (hesaReturn.statusCode !== 'submitted') await this.#refuseWhileHeld(context.returnId, input.tenantId);
    // A retried effect finds the return already submitted.
    if (hesaReturn.statusCode !== 'submitted') {
      await this.markSubmitted(context.returnId, input.tenantId, context.submissionReference ?? null, input.actorId);
    }
    return { returnId: context.returnId };
  }

  async generateStudentReturn(
    tenantId: string,
    academicYear: string,
    actorId: string,
    amendmentOfId?: string | null,
  ): Promise<string> {
    if (amendmentOfId) {
      const original = await this.#getReturnRow(amendmentOfId, tenantId);
      if (!original) throw new NotFoundError('HESA return', amendmentOfId);
    }

    const returnId = randomUUID();
    const now = clockNow();

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(hesaStudentReturns).values({
        id: returnId,
        tenantId,
        academicYear,
        statusCode: 'draft',
        amendmentOfId: amendmentOfId ?? null,
        generatedBy: actorId,
        generatedAt: now,
      });
    });

    // BL-736: under Data Futures the provider allocates each student's SID. Students in
    // the return without one get one now, if the UKPRN is set; otherwise validation warns.
    const sids = new HesaSidService(this.db);
    let sourceRows = await this.#loadSourceRows(tenantId, academicYear);
    const withoutSid = sourceRows.filter((r) => !r.hesa_id).map((r) => r.person_id);
    if (withoutSid.length > 0 && await sids.canAllocate(tenantId)) {
      await sids.allocateMissing(tenantId, withoutSid, actorId);
      sourceRows = await this.#loadSourceRows(tenantId, academicYear);
    }

    // For amendment returns, load the original records keyed by person_id so we can
    // diff new payloads against the original and satisfy HES-005 delta tracking.
    const originalRecordsByPersonId = amendmentOfId
      ? await this.#loadRecordsByPersonId(amendmentOfId, tenantId)
      : new Map<string, typeof hesaStudentReturnRecords.$inferSelect>();

    const crosswalk = await this.#modeCrosswalk(tenantId);
    // The event commits with the return's records (ADR-038, BL-608).
    const generatedEvent = await withTenantContext(this.db, tenantId, async (tx) => {
      for (const source of sourceRows) {
        const payload = mapStudentToHesa(source, crosswalk.toHesa);
        const amendmentDiff = amendmentOfId
          ? diffHesaPayload(originalRecordsByPersonId.get(source.person_id)?.recordPayload, payload)
          : null;
        // enrolmentId on the record stores the representative (first) enrolment for this person.
        // Multiple enrolments are captured inside recordPayload._enrolments.
        await tx.insert(hesaStudentReturnRecords).values({
          hesaStudentReturnId: returnId,
          enrolmentId: source.enrolments[0]!.enrolment_id,
          hesaId: source.hesa_id,
          recordPayload: payload,
          amendmentDiff,
        });
      }
      await this.#holds?.flagHesaReturn(tx, tenantId, returnId, actorId);
      return this.#publishReturnGenerated(tx, tenantId, actorId, {
        returnId,
        academicYear,
        recordCount: sourceRows.length,
        generatedAt: now.toISOString(),
      });
    });
    await this.events.publishNow(tenantId, [generatedEvent]);

    return returnId;
  }

  async validateReturn(returnId: string, tenantId: string, actorId: string): Promise<HesaValidationResult> {
    await this.#requireReturn(returnId, tenantId);
    const records = await this.#getRecords(returnId, tenantId);
    const result = validateHesaRecords(records, (await this.#modeCrosswalk(tenantId)).hesaCodes);
    const now = clockNow();

    await withTenantContext(this.db, tenantId, async (tx) => {
      const reportRows = await tx
        .insert(hesaValidationReports)
        .values({
          hesaStudentReturnId: returnId,
          integrationExchangeId: null,
          sourceCode: 'internal',
          receivedAt: now,
          receivedBy: actorId,
          rawPayload: { ...result },
          blockingErrorCount: result.errors.length,
          warningCount: result.warnings.length,
        })
        .returning({ id: hesaValidationReports.id });

      const reportId = reportRows[0]!.id;
      for (const issue of [...result.errors, ...result.warnings]) {
        await tx.insert(hesaValidationIssues).values({
          hesaValidationReportId: reportId,
          hesaStudentReturnRecordId: findRecordId(records, issue.enrolmentId),
          enrolmentId: issue.enrolmentId,
          fieldCode: issue.field,
          severityCode: result.errors.includes(issue) ? 'error' : 'warning',
          message: issue.message,
          externalReference: null,
        });
      }

      if (result.isValid) {
        await tx
          .update(hesaStudentReturns)
          .set({ statusCode: 'validated', validatedAt: now })
          .where(and(eq(hesaStudentReturns.id, returnId), eq(hesaStudentReturns.tenantId, tenantId)));
      }
    });

    return result;
  }

  async generateSubmissionFile(returnId: string, tenantId: string, actorId: string): Promise<Buffer> {
    const hesaReturn = await this.#requireReturn(returnId, tenantId);
    await this.#refuseWhileHeld(returnId, tenantId);
    if (hesaReturn.statusCode === 'draft') {
      throw new ValidationError('HESA return must be validated before a submission file can be generated');
    }

    const records = await this.#getRecords(returnId, tenantId);
    const xml = serialiseHesaXml(hesaReturn.academicYear, records.map((r) => r.recordPayload as HesaRecordPayload));
    const payloadHash = createHash('sha256').update(xml).digest('hex');

    const exchange = await this.exchanges.recordExchange(
      tenantId,
      'hesa-student-return.{year}',
      {
        directionCode: 'outbound',
        exchangeTypeCode: 'hesa-submission-file',
        idempotencyKey: `hesa:${returnId}:file:${payloadHash}`,
        payloadHash,
        payloadSummary: {
          returnId,
          academicYear: hesaReturn.academicYear,
          recordCount: records.length,
        },
      },
      actorId,
    );

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(hesaSubmissions).values({
        hesaStudentReturnId: returnId,
        integrationExchangeId: exchange.id,
        payloadHash,
        payloadSummary: {
          academicYear: hesaReturn.academicYear,
          recordCount: records.length,
        },
        generatedBy: actorId,
      }).onConflictDoNothing();
    });

    return Buffer.from(xml, 'utf8');
  }

  async processValidationReport(
    returnId: string,
    tenantId: string,
    report: HesaValidationReportPayload,
    actorId: string,
  ): Promise<{ reportId: string; assignmentsProcessed: number; blockingErrorCount: number; warningCount: number }> {
    await this.#requireReturn(returnId, tenantId);
    const records = await this.#getRecords(returnId, tenantId);
    const issues = report.issues ?? [];
    const blockingErrorCount = issues.filter((i) => i.severityCode === 'error').length;
    const warningCount = issues.filter((i) => i.severityCode !== 'error').length;
    const payloadHash = createHash('sha256').update(JSON.stringify(report)).digest('hex');

    const exchange = await this.exchanges.recordExchange(
      tenantId,
      'hesa-student-return.{year}',
      {
        directionCode: 'inbound',
        exchangeTypeCode: 'hesa-validation-report',
        idempotencyKey: `hesa:${returnId}:validation-report:${payloadHash}`,
        payloadHash,
        payloadSummary: {
          returnId,
          issueCount: issues.length,
          assignmentCount: report.identifierAssignments?.length ?? 0,
        },
      },
      actorId,
    );

    let reportId = '';
    await withTenantContext(this.db, tenantId, async (tx) => {
      const reportRows = await tx
        .insert(hesaValidationReports)
        .values({
          hesaStudentReturnId: returnId,
          integrationExchangeId: exchange.id,
          sourceCode: 'hesa-authority',
          receivedBy: actorId,
          rawPayload: report,
          blockingErrorCount,
          warningCount,
        })
        .returning({ id: hesaValidationReports.id });

      reportId = reportRows[0]!.id;

      for (const issue of issues) {
        const record = matchRecord(records, issue.studentReference, issue.enrolmentId);
        await tx.insert(hesaValidationIssues).values({
          hesaValidationReportId: reportId,
          hesaStudentReturnRecordId: record?.id ?? null,
          enrolmentId: issue.enrolmentId ?? getPayloadString(record?.recordPayload, '_enrolmentId'),
          fieldCode: issue.fieldCode ?? 'UNKNOWN',
          severityCode: issue.severityCode ?? 'warning',
          message: issue.message ?? 'HESA validation issue',
          externalReference: issue.externalReference ?? null,
        });
      }
    });

    let assignmentsProcessed = 0;
    for (const assignment of report.identifierAssignments ?? []) {
      const record = matchRecord(records, assignment.studentReference, assignment.enrolmentId);
      if (!record) continue;
      const payload = record.recordPayload as HesaRecordPayload;
      const personId = getPayloadString(payload, '_personId');
      const enrolmentId = getPayloadString(payload, '_enrolmentId');
      if (!personId || !enrolmentId) continue;

      await this.students.updateHesaId(personId, tenantId, assignment.hesaId);
      // The event commits with the assignment (ADR-038, BL-608).
      const assignedEvent = await withTenantContext(this.db, tenantId, async (tx) => {
        await tx
          .update(hesaStudentReturnRecords)
          .set({ hesaId: assignment.hesaId })
          .where(eq(hesaStudentReturnRecords.id, record.id));

        await tx.insert(hesaIdentifierAssignments).values({
          hesaStudentReturnId: returnId,
          hesaStudentReturnRecordId: record.id,
          personId,
          enrolmentId,
          hesaId: assignment.hesaId,
          assignedBy: actorId,
        });
        return this.#publishHesaIdAssigned(tx, tenantId, actorId, {
          returnId,
          enrolmentId,
          hesaId: assignment.hesaId,
          assignedAt: clockNow().toISOString(),
        });
      });
      await this.events.publishNow(tenantId, [assignedEvent]);

      assignmentsProcessed += 1;
    }

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx
        .update(hesaStudentReturns)
        .set({ statusCode: blockingErrorCount > 0 ? 'amendment-required' : 'validation-report-received' })
        .where(and(eq(hesaStudentReturns.id, returnId), eq(hesaStudentReturns.tenantId, tenantId)));
    });

    return { reportId, assignmentsProcessed, blockingErrorCount, warningCount };
  }

  async markSubmitted(
    returnId: string,
    tenantId: string,
    submissionReference: string | null,
    actorId: string,
  ): Promise<void> {
    const hesaReturn = await this.#requireReturn(returnId, tenantId);
    const now = clockNow();

    const submissions = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(hesaSubmissions)
        .where(eq(hesaSubmissions.hesaStudentReturnId, returnId))
        .limit(1),
    );
    if (submissions.length === 0) {
      throw new ValidationError('A generated HESA submission file is required before marking the return submitted');
    }

    // The event commits with the submission (ADR-038, BL-608).
    const submittedEvent = await withTenantContext(this.db, tenantId, async (tx) => {
      await tx
        .update(hesaSubmissions)
        .set({ submittedAt: now, submissionReference })
        .where(eq(hesaSubmissions.hesaStudentReturnId, returnId));

      await tx
        .update(hesaStudentReturns)
        .set({ statusCode: 'submitted', submittedAt: now, submissionReference })
        .where(and(eq(hesaStudentReturns.id, returnId), eq(hesaStudentReturns.tenantId, tenantId)));
      return this.#publishReturnSubmitted(tx, tenantId, actorId, {
        returnId,
        academicYear: hesaReturn.academicYear,
        submissionReference,
        submittedAt: now.toISOString(),
      });
    });
    await this.events.publishNow(tenantId, [submittedEvent]);
  }

  // ── Submission approval workflow ────────────────────────────────────────────
  // Unlike SLC, HESA already has a persisted, stateful batch (the
  // hesa_student_return row and its statusCode lifecycle) — the returnId
  // itself is the natural workflow subject, no trigger-ID snapshot needed
  // since the return's records were already fixed at generateStudentReturn
  // time and don't change underneath a pending approval.

  async requestReturnSubmission(
    tenantId: string,
    returnId: string,
    requesterId: string,
    submissionReference?: string,
    reason?: string,
  ): Promise<HesaSubmissionRequestDto> {
    if (!this.workflowBridge) throw new ValidationError('HESA submission workflow is not configured');

    const hesaReturn = await this.#requireReturn(returnId, tenantId);
    if (hesaReturn.statusCode === 'submitted') {
      throw new ValidationError('This HESA return has already been submitted');
    }
    await this.#refuseWhileHeld(returnId, tenantId);
    const submissions = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ id: hesaSubmissions.hesaStudentReturnId }).from(hesaSubmissions)
        .where(eq(hesaSubmissions.hesaStudentReturnId, returnId)).limit(1),
    );
    if (submissions.length === 0) {
      throw new ValidationError('A generated HESA submission file is required before requesting submission approval');
    }

    const context: Record<string, unknown> = {
      returnId,
      academicYear: hesaReturn.academicYear,
      ...(submissionReference ? { submissionReference } : {}),
      ...(reason ? { reason } : {}),
    };

    const workflowDefinitionVersionId = await this.#getActiveSubmissionWorkflowVersionId(tenantId);
    return this.#submissionReview().start(tenantId, {
      workflowDefinitionVersionId,
      subjectEntityId: returnId,
      startedBy: requesterId,
      context,
    });
  }

  async listPendingReturnSubmissionRequests(tenantId: string): Promise<HesaSubmissionRequestDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ instance: workflowInstances, task: workflowTasks })
        .from(workflowInstances)
        .innerJoin(workflowTasks, and(
          eq(workflowTasks.workflowInstanceId, workflowInstances.id),
          eq(workflowTasks.stepKey, HESA_SUBMISSION_DECISION_STEP_KEY),
        ))
        .where(and(
          eq(workflowInstances.tenantId, tenantId as Uuid),
          eq(workflowInstances.workflowCode, HESA_SUBMISSION_WORKFLOW_CODE),
          eq(workflowInstances.statusCode, 'running'),
        ))
        .orderBy(desc(workflowInstances.startedAt)),
    );
    return rows.map((r) => hesaSubmissionRequestToDto(r.instance, r.task));
  }

  async decideReturnSubmission(
    tenantId: string,
    workflowInstanceId: string,
    decisionCode: 'approved' | 'rejected',
    actorId: string,
    reason?: string,
  ): Promise<ReviewDecisionResult> {
    const review = this.#submissionReview();
    const instance = await this.#getSubmissionInstance(tenantId, workflowInstanceId);
    if (instance.statusCode !== 'running') {
      throw new ValidationError(`Cannot decide a submission request in status '${instance.statusCode}'`);
    }
    // Approval is refused while records are held back by a restriction (ADR-040 2.2); a rejection is not.
    const returnId = (instance.context as { returnId?: string }).returnId;
    if (decisionCode === 'approved' && returnId) await this.#refuseWhileHeld(returnId, tenantId);
    const task = await this.#findSubmissionDecisionTask(tenantId, workflowInstanceId);
    return review.decide(tenantId, {
      instance, legacyTaskId: task?.id ?? null, decisionCode, actorId, ...(reason ? { reason } : {}),
      effect: (input) => this.#applySubmissionApproval(input),
    });
  }

  async #getActiveSubmissionWorkflowVersionId(tenantId: string): Promise<string> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ versionId: workflowDefinitionVersions.id })
        .from(workflowDefinitions)
        .innerJoin(
          workflowDefinitionVersions,
          and(
            eq(workflowDefinitionVersions.workflowDefinitionId, workflowDefinitions.id),
            eq(workflowDefinitionVersions.versionNumber, workflowDefinitions.currentVersionNumber),
          ),
        )
        .where(and(
          eq(workflowDefinitions.definitionCode, HESA_SUBMISSION_WORKFLOW_CODE),
          eq(workflowDefinitions.statusCode, 'active'),
          eq(workflowDefinitionVersions.statusCode, 'active'),
        ))
        .limit(1),
    );
    if (!rows[0]) throw new NotFoundError('WorkflowDefinition', HESA_SUBMISSION_WORKFLOW_CODE);
    return rows[0].versionId;
  }

  async #getSubmissionInstance(tenantId: string, workflowInstanceId: string) {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(workflowInstances).where(and(
        eq(workflowInstances.id, workflowInstanceId as Uuid),
        eq(workflowInstances.tenantId, tenantId as Uuid),
        eq(workflowInstances.workflowCode, HESA_SUBMISSION_WORKFLOW_CODE),
      )).limit(1),
    );
    if (!rows[0]) throw new NotFoundError('WorkflowInstance', workflowInstanceId);
    return rows[0];
  }

  async #findSubmissionDecisionTask(tenantId: string, workflowInstanceId: string) {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(workflowTasks).where(and(
        eq(workflowTasks.workflowInstanceId, workflowInstanceId as Uuid),
        eq(workflowTasks.tenantId, tenantId as Uuid),
        eq(workflowTasks.stepKey, HESA_SUBMISSION_DECISION_STEP_KEY),
      )).limit(1),
    );
    return rows[0] ?? null;
  }

  async generateAmendment(returnId: string, tenantId: string, actorId: string): Promise<string> {
    const hesaReturn = await this.#requireReturn(returnId, tenantId);
    if (hesaReturn.statusCode !== 'amendment-required') {
      throw new ValidationError('Only returns in amendment-required status can generate amendments');
    }
    return this.generateStudentReturn(tenantId, hesaReturn.academicYear, actorId, returnId);
  }

  async getReturn(returnId: string, tenantId: string): Promise<HesaReturnDto> {
    const hesaReturn = await this.#requireReturn(returnId, tenantId);
    return this.#toDto(hesaReturn, tenantId);
  }

  async listReturns(tenantId: string, academicYear?: string): Promise<HesaReturnDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(hesaStudentReturns)
        .where(
          and(
            eq(hesaStudentReturns.tenantId, tenantId),
            ...(academicYear ? [eq(hesaStudentReturns.academicYear, academicYear)] : []),
          ),
        ),
    );

    return Promise.all(rows.map((row) => this.#toDto(row, tenantId)));
  }

  /**
   * F-05 (BL-307): the SRS mode of study to HESA MODE crosswalk, from each
   * mode-of-study-code member's source_metadata.hesaModeOfStudy, and the codes
   * the hesa-mode-of-study value set allows. Platform and tenant members.
   */
  async #modeCrosswalk(tenantId: string): Promise<{ toHesa: Map<string, string>; hesaCodes: Set<string> }> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT vs.set_code, m.code, m.source_metadata->>'hesaModeOfStudy' AS hesa
      FROM value_set_member m JOIN value_set vs ON vs.id = m.value_set_id
      WHERE vs.set_code IN ('mode-of-study-code', 'hesa-mode-of-study')
        AND (m.tenant_id IS NULL OR m.tenant_id = ${tenantId}::uuid)
        AND (m.active_to IS NULL OR m.active_to > now())`)) as unknown as Array<{ set_code: string; code: string; hesa: string | null }>;
    return {
      toHesa: new Map(rows.filter((r) => r.set_code === 'mode-of-study-code' && r.hesa).map((r) => [r.code, r.hesa!])),
      hesaCodes: new Set(rows.filter((r) => r.set_code === 'hesa-mode-of-study').map((r) => r.code)),
    };
  }

  async #loadSourceRows(tenantId: string, academicYear: string): Promise<HesaSourceRow[]> {
    return withTenantContext(this.db, tenantId, async (tx) => {
      // One row per enrolment; grouped into one HesaSourceRow per person below.
      const rawRows = await tx.execute(sql`
        SELECT
          e.id AS enrolment_id,
          e.person_id,
          p.hesa_id,
          pi.legal_first_name,
          pi.legal_family_name,
          pi.date_of_birth,
          pi.gender_code,
          pi.nationality_code,
          e.mode_of_study_code,
          e.fee_band_code,
          e.academic_year_of_entry,
          pr.code AS programme_code,
          pr.qualification_type_code,
          pr.owning_school
        FROM enrolment e
        JOIN person p
          ON p.id = e.person_id
         AND p.tenant_id = e.tenant_id
        LEFT JOIN person_identity pi
          ON pi.person_id = p.id
         AND pi.tenant_id = e.tenant_id
         AND pi.recorded_until IS NULL
        LEFT JOIN programme pr
          ON pr.id = e.programme_id
         AND pr.tenant_id = e.tenant_id
         AND pr.recorded_until IS NULL
        WHERE e.tenant_id = ${tenantId}
          AND ${enrolmentCurrentSql('e')}
          AND e.status_code <> 'pre-registration'
          AND e.academic_year_of_entry = ${academicYear}
        ORDER BY e.person_id, e.academic_year_of_entry
      `) as unknown as Array<{
        enrolment_id: string; person_id: string; hesa_id: string | null;
        legal_first_name: string | null; legal_family_name: string | null;
        date_of_birth: string | null; gender_code: string | null; nationality_code: string | null;
        mode_of_study_code: string; fee_band_code: string | null; academic_year_of_entry: string;
        programme_code: string | null; qualification_type_code: string | null; owning_school: string | null;
      }>;

      // Group by person_id so that each person produces exactly one HESA record (one HUSID).
      // If a student has multiple enrolments in the same academic year (programme transfer),
      // their enrolments are listed under MODS and the first enrolment drives top-level fields.
      const byPerson = new Map<string, HesaSourceRow>();
      for (const row of rawRows) {
        const enrolmentRow: HesaEnrolmentRow = {
          enrolment_id: row.enrolment_id,
          mode_of_study_code: row.mode_of_study_code,
          fee_band_code: row.fee_band_code,
          academic_year_of_entry: row.academic_year_of_entry,
          programme_code: row.programme_code,
          qualification_type_code: row.qualification_type_code,
          owning_school: row.owning_school,
        };

        const existing = byPerson.get(row.person_id);
        if (existing) {
          existing.enrolments.push(enrolmentRow);
        } else {
          byPerson.set(row.person_id, {
            person_id:           row.person_id,
            hesa_id:             row.hesa_id,
            legal_first_name:    row.legal_first_name,
            legal_family_name:   row.legal_family_name,
            date_of_birth:       row.date_of_birth,
            gender_code:         row.gender_code,
            nationality_code:    row.nationality_code,
            enrolments:          [enrolmentRow],
            // Top-level HESA fields taken from the first (earliest) enrolment
            mode_of_study_code:  row.mode_of_study_code,
            fee_band_code:       row.fee_band_code,
            academic_year_of_entry: row.academic_year_of_entry,
            programme_code:      row.programme_code,
            qualification_type_code: row.qualification_type_code,
            owning_school:       row.owning_school,
          });
        }
      }
      return [...byPerson.values()];
    });
  }

  async #requireReturn(returnId: string, tenantId: string): Promise<HesaStudentReturn> {
    const hesaReturn = await this.#getReturnRow(returnId, tenantId);
    if (!hesaReturn) throw new NotFoundError('HESA return', returnId);
    return hesaReturn;
  }

  async #getReturnRow(returnId: string, tenantId: string): Promise<HesaStudentReturn | null> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(hesaStudentReturns)
        .where(and(eq(hesaStudentReturns.id, returnId), eq(hesaStudentReturns.tenantId, tenantId)))
        .limit(1),
    );
    return rows[0] ?? null;
  }

  async #getRecords(returnId: string, tenantId: string) {
    await this.#requireReturn(returnId, tenantId);
    return withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(hesaStudentReturnRecords)
        .where(eq(hesaStudentReturnRecords.hesaStudentReturnId, returnId)),
    );
  }

  async #loadRecordsByPersonId(
    returnId: string,
    tenantId: string,
  ): Promise<Map<string, typeof hesaStudentReturnRecords.$inferSelect>> {
    const records = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(hesaStudentReturnRecords)
        .where(eq(hesaStudentReturnRecords.hesaStudentReturnId, returnId)),
    );
    const byPersonId = new Map<string, typeof hesaStudentReturnRecords.$inferSelect>();
    for (const record of records) {
      const personId = getPayloadString(record.recordPayload, '_personId');
      if (personId) byPersonId.set(personId, record);
    }
    return byPersonId;
  }

  async #toDto(row: HesaStudentReturn, tenantId: string): Promise<HesaReturnDto> {
    const summaryRows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.execute(sql`
        SELECT
          (SELECT count(*)::int FROM hesa_student_return_record WHERE hesa_student_return_id = ${row.id}) AS record_count,
          (SELECT count(*)::int FROM hesa_student_return_record WHERE hesa_student_return_id = ${row.id} AND amendment_diff IS NOT NULL AND amendment_diff != '{}'::jsonb) AS amended_record_count,
          COALESCE((
            SELECT blocking_error_count FROM hesa_validation_report
            WHERE hesa_student_return_id = ${row.id}
              AND source_code = 'hesa-authority'
            ORDER BY received_at DESC LIMIT 1
          ), (
            SELECT blocking_error_count FROM hesa_validation_report
            WHERE hesa_student_return_id = ${row.id}
              AND source_code = 'internal'
            ORDER BY received_at DESC LIMIT 1
          ), 0)::int AS blocking_error_count,
          COALESCE((
            SELECT warning_count FROM hesa_validation_report
            WHERE hesa_student_return_id = ${row.id}
              AND source_code = 'hesa-authority'
            ORDER BY received_at DESC LIMIT 1
          ), (
            SELECT warning_count FROM hesa_validation_report
            WHERE hesa_student_return_id = ${row.id}
              AND source_code = 'internal'
            ORDER BY received_at DESC LIMIT 1
          ), 0)::int AS warning_count
      `) as Promise<Array<{ record_count: number; amended_record_count: number; blocking_error_count: number; warning_count: number }>>,
    );
    const summary = summaryRows[0] ?? { record_count: 0, amended_record_count: 0, blocking_error_count: 0, warning_count: 0 };

    return {
      returnId: row.id,
      academicYear: row.academicYear,
      statusCode: row.statusCode,
      submittedAt: row.submittedAt,
      validatedAt: row.validatedAt,
      submissionReference: row.submissionReference,
      amendmentOfId: row.amendmentOfId,
      generatedBy: row.generatedBy,
      generatedAt: row.generatedAt,
      recordCount: summary.record_count,
      amendedRecordCount: row.amendmentOfId ? summary.amended_record_count : null,
      validationSummary: {
        blockingErrorCount: summary.blocking_error_count,
        warningCount: summary.warning_count,
      },
    };
  }

  #publishReturnGenerated(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatoryHesaReturnGeneratedV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_HESA_RETURN_GENERATED, correlationId: actorId, dataClassification: 'regulatory', payload: payload as unknown as Record<string, unknown> });
  }

  #publishReturnSubmitted(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatoryHesaReturnSubmittedV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_HESA_RETURN_SUBMITTED, correlationId: actorId, dataClassification: 'regulatory', payload: payload as unknown as Record<string, unknown> });
  }

  #publishHesaIdAssigned(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatoryHesaIdAssignedV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_HESA_ID_ASSIGNED, correlationId: actorId, dataClassification: 'regulatory', payload: payload as unknown as Record<string, unknown> });
  }
}

type HesaReturnRecord = typeof hesaStudentReturnRecords.$inferSelect;
type HesaRecordPayload = Record<string, unknown>;

function mapStudentToHesa(source: HesaSourceRow, modeToHesa: ReadonlyMap<string, string>): HesaRecordPayload {
  // Use the first enrolment for top-level HESA fields; all enrolments are listed under _enrolments.
  const primaryEnrolment = source.enrolments[0]!;
  return {
    _personId: source.person_id,
    _enrolmentId: primaryEnrolment.enrolment_id,
    _enrolments: source.enrolments,
    HUSID: source.hesa_id,
    SURNAME: source.legal_family_name,
    FNAMES: source.legal_first_name,
    BIRTHDTE: source.date_of_birth,
    SEXID: source.gender_code,
    NATION: source.nationality_code,
    // F-05 (BL-307): from the value-set crosswalk; an unmapped mode is null and fails validation.
    MODE: modeToHesa.get(primaryEnrolment.mode_of_study_code) ?? null,
    MSTUFEE: primaryEnrolment.fee_band_code,
    YEARPRG: 1,
    QUALAID: primaryEnrolment.qualification_type_code,
    SBJCA: primaryEnrolment.owning_school,
    ITTSCHM: null,
    PROGRAMME: primaryEnrolment.programme_code,
    MODS: [],
    _mapping_note: 'Fields without direct SRS source are emitted as null for institutional completion.',
  };
}

function validateHesaRecords(records: HesaReturnRecord[], hesaModeCodes: ReadonlySet<string>): HesaValidationResult {
  const errors: HesaValidationResult['errors'] = [];
  const warnings: HesaValidationResult['warnings'] = [];

  for (const record of records) {
    const payload = record.recordPayload as HesaRecordPayload;
    const enrolmentId = getPayloadString(payload, '_enrolmentId') ?? record.enrolmentId;
    const birthDate = getPayloadString(payload, 'BIRTHDTE');
    const mode = getPayloadString(payload, 'MODE');
    const year = payload['YEARPRG'];

    if (!birthDate || Number.isNaN(Date.parse(birthDate))) {
      errors.push({ field: 'BIRTHDTE', enrolmentId, message: 'Birth date is required and must be a valid date' });
    } else if (ageAt(new Date(birthDate), clockNow()) < 16) {
      errors.push({ field: 'BIRTHDTE', enrolmentId, message: 'Student must be at least 16 years old' });
    }

    if (!mode || !hesaModeCodes.has(mode)) {
      errors.push({ field: 'MODE', enrolmentId, message: 'Mode of study must map to a code in the hesa-mode-of-study value set' });
    }

    if (typeof year !== 'number' || year < 1) {
      errors.push({ field: 'YEARPRG', enrolmentId, message: 'Year of programme must be a positive integer' });
    }

    if (payload['QUALDEG'] && !payload['CLSSHDG']) {
      errors.push({ field: 'CLSSHDG', enrolmentId, message: 'Classification is required when qualification degree is present' });
    }

    if (!payload['HUSID']) {
      warnings.push({ field: 'HUSID', enrolmentId, message: 'No HESA student identifier (SID): set the institution\'s UKPRN, then generate the return again to allocate one' });
    }
  }

  return { isValid: errors.length === 0, errors, warnings };
}

function serialiseHesaXml(academicYear: string, records: HesaRecordPayload[]): string {
  const students = records.map((record) => {
    const fields = ['HUSID', 'SURNAME', 'FNAMES', 'BIRTHDTE', 'SEXID', 'NATION', 'MODE', 'MSTUFEE', 'YEARPRG', 'QUALAID', 'SBJCA', 'ITTSCHM'];
    const body = fields
      .map((field) => `    <${field}>${escapeXml(record[field] ?? '')}</${field}>`)
      .join('\n');
    return `  <Student>\n${body}\n  </Student>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<StudentReturn academicYear="${escapeXml(academicYear)}">\n${students}\n</StudentReturn>\n`;
}

function matchRecord(records: HesaReturnRecord[], studentReference?: string, enrolmentId?: string): HesaReturnRecord | undefined {
  return records.find((record) => {
    const payload = record.recordPayload as HesaRecordPayload;
    const enrolments = Array.isArray(payload['_enrolments'])
      ? (payload['_enrolments'] as Array<{ enrolment_id: string }>)
      : [];
    const anyEnrolmentMatch = enrolmentId
      ? enrolments.some((e) => e.enrolment_id === enrolmentId)
      : false;
    return (
      anyEnrolmentMatch ||
      record.enrolmentId === enrolmentId ||
      getPayloadString(payload, '_personId') === studentReference ||
      getPayloadString(payload, 'HUSID') === studentReference ||
      getPayloadString(payload, '_enrolmentId') === studentReference ||
      record.id === studentReference
    );
  });
}

/**
 * Returns a field-level diff between an original HESA record payload and its amended version.
 * Only HESA-coded fields (those not prefixed with '_') are compared.
 * Returns null when there is no original to compare against (new students in an amendment).
 */
function diffHesaPayload(
  original: HesaRecordPayload | undefined,
  amended: HesaRecordPayload,
): Record<string, { previous: unknown; current: unknown }> | null {
  if (!original) return null; // student is new in this amendment — no prior record to diff against
  const diff: Record<string, { previous: unknown; current: unknown }> = {};
  const hesaFields = Object.keys(amended).filter((k) => !k.startsWith('_'));
  for (const field of hesaFields) {
    const prev = original[field];
    const curr = amended[field];
    if (JSON.stringify(prev) !== JSON.stringify(curr)) {
      diff[field] = { previous: prev ?? null, current: curr ?? null };
    }
  }
  return Object.keys(diff).length > 0 ? diff : {};
}

function findRecordId(records: HesaReturnRecord[], enrolmentId: string | null): string | null {
  if (!enrolmentId) return null;
  return records.find((r) => r.enrolmentId === enrolmentId)?.id ?? null;
}

function getPayloadString(payload: unknown, key: string): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function ageAt(birthDate: Date, at: Date): number {
  let age = at.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDelta = at.getUTCMonth() - birthDate.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && at.getUTCDate() < birthDate.getUTCDate())) age -= 1;
  return age;
}

function escapeXml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hesaSubmissionRequestToDto(
  instance: typeof workflowInstances.$inferSelect,
  task: typeof workflowTasks.$inferSelect,
): HesaSubmissionRequestDto {
  return {
    workflowInstanceId: instance.id,
    workflowTaskId:      task.id,
    statusCode:          instance.statusCode,
    context:             instance.context,
    startedAt:           instance.startedAt,
  };
}
