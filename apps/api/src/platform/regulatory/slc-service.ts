import { createHash } from 'node:crypto';

import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  enrolmentDownstreamTriggers,
  enrolmentStatusTransitions,
  enrolments,
  feeLiabilities,
  integrationExchanges,
  valueSetMembers,
  valueSets as valueSetTable,
  slcNotifications,
  workflowDefinitions,
  workflowDefinitionVersions,
  workflowInstances,
  workflowTasks,
  type Db,
  type TenantScopedDb,
  withTenantContext,
  enrolmentCurrent,
} from '@revelation-srs/db';
import {
  EVENT_TYPES,
  NotFoundError,
  ValidationError,
  type RegulatorySlcConfirmationSentV1Payload,
  type RegulatorySlcNotificationReceivedV1Payload,
} from '@revelation-srs/domain';

import type { EnrolmentService } from '../enrolment/service.js';
import type { EventOutbox } from '../integration-bus/event-outbox.js';
import type { WorkflowBridgeService } from '../platform-controls/workflow-bridge-service.js';
import { GovernedReview, type ReviewEffectInput } from '../platform-controls/governed-review.js';
import type { ReviewActivitiesService } from '../platform-controls/review-activities.js';
import type { ReviewExecutionService } from '../platform-controls/review-execution-service.js';
import type { ValueSetService } from '../value-sets/service.js';
import { academicYearOf } from '../calendar/academic-year.js';
import { dateInZone, tenantTimeZone } from '../calendar/day-boundary.js';
import { clockNow } from '../clock.js';
import { REGULATOR_FLOWS, type RegulatoryLineHolds } from '../privacy/regulatory-holds.js';

import { RegulatoryExchangeService } from './exchange-service.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

const SUBMISSION_WORKFLOW_CODE = 'slc-confirmation-submission-approval';
const SUBMISSION_DECISION_STEP_KEY = 'approve-or-reject-submission';
const SUBMISSION_GATEWAY_KEY = 'G01';

export interface SubmissionRequestDto {
  workflowInstanceId: string;
  workflowTaskId:      string;
  statusCode:          string;
  recordCount:         number;
  context:             Record<string, unknown>;
  startedAt:           Date;
}

export interface SlcConfirmationRecord {
  triggerId: string;
  enrolmentId: string;
  slcReference: string;
  programmeId: string | null;
  modeOfStudyCode: string;
  confirmationType: 'enrolment' | 'withdrawal' | 'intermission' | 'resumption';
  feeAmount: string | null;
  startDate: string;
  expectedEndDate: string | null;
  /** BL-296: the academic year the change belongs to; feeAmount is that year's fee. */
  academicYear: string;
  /** BL-296: the date the change took effect, which drives liability and overpayment. */
  eventEffectiveDate: string;
  /** BL-215: for a withdrawal, interruption or suspension, the last date the student attended (kept apart from the effective date); otherwise null. */
  lastAttendanceDate: string | null;
  /** BL-296: the student-finance scheme funding that year (sfe, sfw, sfni, saas), or null if none is recorded. */
  schemeCode: string | null;
  /** BL-296: the channel the scheme's changes are reported through: SLC's Student Information Service, or SAAS. */
  channelCode: string | null;
}

export interface SlcConfirmationPayload {
  confirmations: SlcConfirmationRecord[];
  /** Lines held because the person's processing is restricted (ADR-040 2.1): left out of the file. */
  held: Array<{ triggerId: string; enrolmentId: string }>;
}

export interface SlcNotificationInput {
  enrolmentId: string;
  notificationTypeCode: string;
  effectiveDate: string;
  amount?: string | number | null;
  rawPayload?: Record<string, unknown>;
  idempotencyKey?: string;
  notificationId?: string;
}

export interface SlcNotificationDto {
  notificationId: string;
  enrolmentId: string;
  notificationTypeCode: string;
  effectiveDate: string;
  amount: string | null;
  receivedAt: Date;
}

export interface SlcExchangeStatusDto {
  exchangeId: string;
  directionCode: string;
  exchangeTypeCode: string;
  idempotencyKey: string;
  statusCode: string;
  sentAt: Date | null;
  receivedAt: Date | null;
  createdAt: Date;
}

export class SlcService {
  private readonly exchanges: RegulatoryExchangeService;

  constructor(
    private readonly db: Db,
    /** Domain events, through the outbox after the change commits (ADR-038; moving them into the change's transaction is BL-608). */
    private readonly events: EventOutbox,
    private readonly valueSets: ValueSetService,
    private readonly enrolmentService: EnrolmentService,
    exchanges?: RegulatoryExchangeService,
    private readonly workflowBridge?: WorkflowBridgeService,
    private readonly reviewExecution?: ReviewExecutionService,
  ) {
    this.exchanges = exchanges ?? new RegulatoryExchangeService(db);
  }

  #holds: RegulatoryLineHolds | null = null;

  /**
   * Holds a processing-paused person's line (ADR-040 2.1, BL-599). A released
   * status-change line is sent again from current state.
   */
  useRestrictionHolds(holds: RegulatoryLineHolds): void {
    this.#holds = holds;
    holds.onRelease('slc-status-change', async (tenantId, line) => {
      const enrolmentId = String((line.payloadSummary as Record<string, unknown>)['enrolmentId']);
      await this.generateStatusChangeNotification(enrolmentId, tenantId, 'restriction-change');
      // State changed while it was held: the line sent now replaces it.
      await withTenantContext(this.db, tenantId, async (tx) => {
        const [still] = await tx.select().from(integrationExchanges).where(and(eq(integrationExchanges.id, line.id), eq(integrationExchanges.statusCode, 'released')));
        if (still) await holds.superseded(tx, tenantId, [line.id], 'restriction-change');
      });
    });
  }

  #submissionReview(): GovernedReview {
    if (!this.workflowBridge) throw new ValidationError('SLC submission workflow is not configured');
    return new GovernedReview(this.workflowBridge, this.reviewExecution, {
      workflowCode: SUBMISSION_WORKFLOW_CODE,
      stepKey: SUBMISSION_DECISION_STEP_KEY,
      gatewayKey: SUBMISSION_GATEWAY_KEY,
      outcomeStepKey: 'request-closed',
      assigneeRoleCode: 'regulatory-officer',
      subjectEntityType: 'slc_confirmation_batch',
      effectDecisionCodes: ['approved'],
    });
  }

  /** On Temporal-run requests the worker submits the snapshotted batch before the review closes. */
  registerWorkflowEffects(activities: ReviewActivitiesService): void {
    if (!this.workflowBridge) return;
    this.#submissionReview().register(activities, (input) => this.#applySubmissionApproval(input));
  }

  /**
   * Submits exactly the snapshotted trigger set. Only triggers still pending
   * are processed, so a retried effect sends nothing twice.
   */
  async #applySubmissionApproval(input: ReviewEffectInput): Promise<Record<string, unknown>> {
    const triggerIds = input.context['triggerIds'] as string[];
    const result = await this.generateConfirmations(input.tenantId, input.actorId, { dryRun: false, triggerIds });
    return { processedCount: result.processedCount };
  }

  async generateConfirmations(
    tenantId: string,
    actorId: string,
    opts: { dryRun?: boolean; triggerIds?: string[] } = {},
  ): Promise<{ processedCount: number; payload: SlcConfirmationPayload }> {
    const now = clockNow();
    const confirmations: SlcConfirmationRecord[] = [];
    const held: SlcConfirmationPayload['held'] = [];

    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select({
          trigger: enrolmentDownstreamTriggers,
          enrolment: enrolments,
        })
        .from(enrolmentDownstreamTriggers)
        .innerJoin(
          enrolments,
          and(
            eq(enrolments.id, enrolmentDownstreamTriggers.enrolmentId),
            eq(enrolments.tenantId, tenantId),
            enrolmentCurrent(),
          ),
        )
        .where(
          and(
            eq(enrolmentDownstreamTriggers.tenantId, tenantId),
            eq(enrolmentDownstreamTriggers.triggerTypeCode, 'slc-confirmation'),
            eq(enrolmentDownstreamTriggers.statusCode, 'pending'),
            ...(opts.triggerIds ? [inArray(enrolmentDownstreamTriggers.id, opts.triggerIds as Uuid[])] : []),
          ),
        ),
    );

    const timeZone = await tenantTimeZone(this.db, tenantId);
    const channels = await this.#schemeChannels(tenantId);
    const today = dateInZone(now, timeZone);
    for (const row of rows) {
      const summary = row.trigger.payloadSummary ?? {};
      // BL-576: a re-registration confirmation waits for its year to start; it stays pending until then.
      if (typeof summary['notBefore'] === 'string' && today < summary['notBefore']) continue;
      // BL-296: the change's own effective date, and the fee and scheme of the year it falls in.
      const eventEffectiveDate = effectiveDateOf(summary['effectiveFrom'], timeZone)
        ?? (summary['notificationType'] ? dateInZone(row.trigger.createdAt, timeZone) : row.enrolment.startDate);
      const academicYear = typeof summary['academicYear'] === 'string' ? summary['academicYear'] : academicYearOf(eventEffectiveDate);
      const fee = await this.#feeFor(tenantId, row.enrolment.id, academicYear);
      const record = buildConfirmationRecord(row.trigger.id, row.enrolment, fee,
        summary['notificationType'] === 'resumption', {
          academicYear, eventEffectiveDate, channels,
          lastAttendanceDate: typeof summary['lastAttendanceDate'] === 'string' ? summary['lastAttendanceDate'] : null,
        });
      const line = {
        directionCode: 'outbound' as const,
        exchangeTypeCode: 'slc-confirmation',
        idempotencyKey: `slc-confirmation:${row.trigger.id}`,
        personId: row.enrolment.personId,
        payloadHash: hashPayload(record),
        payloadSummary: { ...record },
      };

      // A restricted person's line is stored, held and left out; the trigger stays pending for the next batch.
      const personId = row.enrolment.personId;
      const blocker = await this.#holds?.blocking(tenantId, personId, REGULATOR_FLOWS.slc) ?? null;
      if (blocker) {
        held.push({ triggerId: row.trigger.id, enrolmentId: row.enrolment.id });
        if (opts.dryRun) continue;
        await this.exchanges.recordExchange(tenantId, 'slc-enrolment-exchange.v1', { ...line, statusCode: 'held' }, actorId,
          (tx, ex) => this.#holds!.hold(tx, { tenantId, exchangeId: ex.id, personId, flowCode: REGULATOR_FLOWS.slc, restrictionId: blocker, actorId }));
        continue;
      }
      confirmations.push(record);

      if (opts.dryRun) continue;

      const exchange = await this.exchanges.recordExchange(
        tenantId,
        'slc-enrolment-exchange.v1',
        { ...line, sentAt: now },
        actorId,
        // A line held before goes now, as it is today.
        async (tx, ex) => { await this.#holds?.sent(tx, tenantId, ex, actorId, { payloadSummary: line.payloadSummary, payloadHash: line.payloadHash }); },
      );

      // The event commits with the trigger's processing (ADR-038, BL-608).
      const sentEvent = await withTenantContext(this.db, tenantId, async (tx) => {
        await tx
          .update(enrolmentDownstreamTriggers)
          .set({ statusCode: 'processed', sentAt: now })
          .where(
            and(
              eq(enrolmentDownstreamTriggers.id, row.trigger.id),
              eq(enrolmentDownstreamTriggers.tenantId, tenantId),
              eq(enrolmentDownstreamTriggers.statusCode, 'pending'),
            ),
          );
        return this.#publishConfirmationSent(tx, tenantId, actorId, {
          enrolmentId: row.enrolment.id,
          confirmationType: record.confirmationType,
          exchangeId: exchange.id,
        });
      });
      await this.events.publishNow(tenantId, [sentEvent]);
    }

    return { processedCount: confirmations.length, payload: { confirmations, held } };
  }

  // ── Submission approval workflow ────────────────────────────────────────────
  // Reference implementation for BPR-W12 (technical debt item: all regulatory
  // submission processes should be workflow-gated rather than a stateless
  // "generate with dryRun" toggle). Unlike the old two-call preview/submit
  // (nothing persisted a batch between the calls, so the submitted set could
  // silently diverge from what was previewed), the previewed trigger IDs are
  // snapshotted into the workflow context and re-used verbatim at decision
  // time — an approver acts on exactly what they saw, not a fresh live query.

  /** Snapshots the current preview and starts an approval workflow for it. */
  async requestSubmission(tenantId: string, requesterId: string, reason?: string): Promise<SubmissionRequestDto> {
    if (!this.workflowBridge) throw new ValidationError('SLC submission workflow is not configured');

    const preview = await this.generateConfirmations(tenantId, requesterId, { dryRun: true });
    if (preview.payload.confirmations.length === 0) {
      throw new ValidationError('No pending SLC confirmations to submit');
    }
    const triggerIds = preview.payload.confirmations.map((c) => c.triggerId);

    const workflowDefinitionVersionId = await this.#getActiveSubmissionWorkflowVersionId(tenantId);
    const started = await this.#submissionReview().start(tenantId, {
      workflowDefinitionVersionId,
      startedBy: requesterId,
      context: { triggerIds, recordCount: triggerIds.length, ...(reason ? { reason } : {}) },
      taskPayload: { triggerIds, recordCount: triggerIds.length },
    });

    return {
      workflowInstanceId: started.workflowInstanceId,
      workflowTaskId: started.workflowTaskId,
      statusCode: 'running',
      recordCount: triggerIds.length,
      context: { triggerIds, recordCount: triggerIds.length },
      startedAt: clockNow(),
    };
  }

  /** Lists pending (running) submission requests for the approval queue. */
  async listPendingSubmissionRequests(tenantId: string): Promise<SubmissionRequestDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ instance: workflowInstances, task: workflowTasks })
        .from(workflowInstances)
        .innerJoin(workflowTasks, and(
          eq(workflowTasks.workflowInstanceId, workflowInstances.id),
          eq(workflowTasks.stepKey, SUBMISSION_DECISION_STEP_KEY),
        ))
        .where(and(
          eq(workflowInstances.tenantId, tenantId as Uuid),
          eq(workflowInstances.workflowCode, SUBMISSION_WORKFLOW_CODE),
          eq(workflowInstances.statusCode, 'running'),
        ))
        .orderBy(desc(workflowInstances.startedAt)),
    );
    return rows.map((r) => ({
      workflowInstanceId: r.instance.id,
      workflowTaskId:      r.task.id,
      statusCode:          r.instance.statusCode,
      recordCount:         Array.isArray(r.instance.context['triggerIds']) ? (r.instance.context['triggerIds'] as unknown[]).length : 0,
      context:             r.instance.context,
      startedAt:           r.instance.startedAt,
    }));
  }

  /**
   * Records the decision. On approval, submits exactly the snapshotted
   * trigger set (not a fresh query) via the existing generateConfirmations
   * path — so items added/removed from the pending queue after the request
   * was submitted don't silently change what gets sent to SLC.
   */
  async decideSubmissionRequest(
    tenantId: string,
    workflowInstanceId: string,
    decisionCode: 'approved' | 'rejected',
    actorId: string,
    reason?: string,
  ): Promise<{ processedCount: number; status: 'applied' } | { processedCount: 0; status: 'pending'; commandId: string }> {
    const review = this.#submissionReview();

    const instance = await this.#getSubmissionInstance(tenantId, workflowInstanceId);
    if (instance.statusCode !== 'running') {
      throw new ValidationError(`Cannot decide a submission request in status '${instance.statusCode}'`);
    }

    const task = await this.#findSubmissionDecisionTask(tenantId, workflowInstanceId);
    const result = await review.decide(tenantId, {
      instance, legacyTaskId: task?.id ?? null, decisionCode, actorId, ...(reason ? { reason } : {}),
      effect: (input) => this.#applySubmissionApproval(input),
    });
    if (result.status === 'pending') return { processedCount: 0, status: 'pending', commandId: result.commandId };
    return { processedCount: (result.result['processedCount'] as number | undefined) ?? 0, status: 'applied' };
  }

  async #getSubmissionInstance(tenantId: string, workflowInstanceId: string) {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(workflowInstances).where(and(
        eq(workflowInstances.id, workflowInstanceId as Uuid),
        eq(workflowInstances.tenantId, tenantId as Uuid),
        eq(workflowInstances.workflowCode, SUBMISSION_WORKFLOW_CODE),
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
        eq(workflowTasks.stepKey, SUBMISSION_DECISION_STEP_KEY),
      )).limit(1),
    );
    return rows[0] ?? null;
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
          eq(workflowDefinitions.definitionCode, SUBMISSION_WORKFLOW_CODE),
          eq(workflowDefinitions.statusCode, 'active'),
          eq(workflowDefinitionVersions.statusCode, 'active'),
        ))
        .limit(1),
    );
    if (!rows[0]) throw new NotFoundError('WorkflowDefinition', SUBMISSION_WORKFLOW_CODE);
    return rows[0].versionId;
  }

  async generateStatusChangeNotification(
    enrolmentId: string,
    tenantId: string,
    actorId: string,
  ): Promise<SlcConfirmationRecord & { held?: true }> {
    const enrolment = await this.enrolmentService.getEnrolment(enrolmentId, tenantId);
    if (!enrolment) throw new NotFoundError('Enrolment', enrolmentId);
    if (!enrolment.slcReference) {
      throw new ValidationError('Cannot generate SLC status notification without an SLC reference');
    }

    // BL-296: the status change being reported is the latest transition. Its
    // id keys the line, so a second suspension is a second notification, and
    // its effective date, last date of attendance (BL-215) and year's fee are sent.
    const transition = await this.#latestTransition(tenantId, enrolmentId);
    const timeZone = await tenantTimeZone(this.db, tenantId);
    const eventEffectiveDate = transition ? dateInZone(transition.effectiveAt, timeZone) : dateInZone(clockNow(), timeZone);
    const academicYear = academicYearOf(eventEffectiveDate);
    const fee = await this.#feeFor(tenantId, enrolmentId, academicYear);
    const channels = await this.#schemeChannels(tenantId);
    const scheme = fee?.studentFinanceSchemeCode ?? null;

    const record: SlcConfirmationRecord = {
      triggerId: `status:${enrolmentId}`,
      enrolmentId,
      slcReference: enrolment.slcReference,
      programmeId: enrolment.programmeId,
      modeOfStudyCode: enrolment.modeOfStudyCode,
      confirmationType: mapSlcConfirmationType(enrolment.statusCode, transition !== null && transition.to === 'enrolled' && ['intermitting', 'suspended'].includes(transition.from)),
      feeAmount: formatFeeAmount(fee?.amountMinorUnits ?? null),
      startDate: enrolment.startDate,
      expectedEndDate: enrolment.expectedEndDate,
      academicYear,
      eventEffectiveDate,
      lastAttendanceDate: transition?.lastAttendanceDate ?? null,
      schemeCode: scheme,
      channelCode: scheme ? channels.get(scheme) ?? null : null,
    };

    const line = {
      directionCode: 'outbound' as const,
      exchangeTypeCode: 'slc-status-change',
      idempotencyKey: transition
        ? `slc-status:${enrolmentId}:${transition.id}`
        : `slc-status:${enrolmentId}:${enrolment.statusCode}:${record.confirmationType}`,
      personId: enrolment.personId,
      payloadHash: hashPayload(record),
      payloadSummary: { ...record },
    };

    // A restricted person's notification is stored and held; it is sent from current state when released (ADR-040 2.1).
    const blocker = await this.#holds?.blocking(tenantId, enrolment.personId, REGULATOR_FLOWS.slc) ?? null;
    if (blocker) {
      await this.exchanges.recordExchange(tenantId, 'slc-enrolment-exchange.v1', { ...line, statusCode: 'held' }, actorId,
        (tx, ex) => this.#holds!.hold(tx, { tenantId, exchangeId: ex.id, personId: enrolment.personId, flowCode: REGULATOR_FLOWS.slc, restrictionId: blocker, actorId }));
      return { ...record, held: true };
    }

    // The event commits with the exchange (ADR-038, BL-608).
    const statusEvents: string[] = [];
    await this.exchanges.recordExchange(
      tenantId,
      'slc-enrolment-exchange.v1',
      line,
      actorId,
      async (tx, exchange) => {
        await this.#holds?.sent(tx, tenantId, exchange, actorId, { payloadSummary: line.payloadSummary, payloadHash: line.payloadHash });
        statusEvents.push(await this.#publishConfirmationSent(tx, tenantId, actorId, {
          enrolmentId,
          confirmationType: record.confirmationType,
          exchangeId: exchange.id,
        }));
      },
    );
    await this.events.publishNow(tenantId, statusEvents);

    return record;
  }

  async processInboundNotification(
    tenantId: string,
    notification: SlcNotificationInput,
    actorId: string,
  ): Promise<string> {
    await this.#validateNotificationType(tenantId, notification.notificationTypeCode);

    const enrolment = await this.enrolmentService.getEnrolment(notification.enrolmentId, tenantId);
    if (!enrolment) throw new NotFoundError('Enrolment', notification.enrolmentId);

    const rawPayload = notification.rawPayload ?? { ...notification };
    const idempotencyKey = notification.idempotencyKey
      ?? notification.notificationId
      ?? `slc-notification:${notification.enrolmentId}:${notification.notificationTypeCode}:${notification.effectiveDate}`;

    // The event commits with the notification (ADR-038, BL-608).
    const { notificationId, event: receivedEvent } = await withTenantContext(this.db, tenantId, async (tx) => {
      const rows = await tx
        .insert(slcNotifications)
        .values({
          tenantId,
          enrolmentId: notification.enrolmentId,
          notificationTypeCode: notification.notificationTypeCode,
          effectiveDate: notification.effectiveDate,
          amount: notification.amount === undefined || notification.amount === null
            ? null
            : String(notification.amount),
          rawPayload,
        })
        .returning({ id: slcNotifications.id });
      const id = rows[0]!.id;
      const event = await this.#publishNotificationReceived(tx, tenantId, actorId, {
        enrolmentId: notification.enrolmentId,
        notificationTypeCode: notification.notificationTypeCode,
        amount: notification.amount === undefined || notification.amount === null
          ? null
          : String(notification.amount),
        effectiveDate: notification.effectiveDate,
        notificationId: id,
      });
      return { notificationId: id, event };
    });
    await this.events.publishNow(tenantId, [receivedEvent]);

    const exchange = await this.exchanges.recordExchange(
      tenantId,
      'slc-enrolment-exchange.v1',
      {
        directionCode: 'inbound',
        exchangeTypeCode: 'slc-notification',
        idempotencyKey,
        payloadHash: hashPayload(rawPayload),
        payloadSummary: {
          notificationId,
          enrolmentId: notification.enrolmentId,
          notificationTypeCode: notification.notificationTypeCode,
        },
      },
      actorId,
    );
    void exchange;
    for (const listener of this.#notificationListeners) await listener(tenantId, notification, actorId);
    return notificationId;
  }

  #notificationListeners: Array<(tenantId: string, notification: SlcNotificationInput, actorId: string) => Promise<unknown>> = [];

  /** Something that follows an SLC notification, such as financial registration (D-18). */
  onNotification(listener: (tenantId: string, notification: SlcNotificationInput, actorId: string) => Promise<unknown>): void {
    this.#notificationListeners.push(listener);
  }

  async listNotifications(enrolmentId: string, tenantId: string): Promise<SlcNotificationDto[]> {
    const enrolment = await this.enrolmentService.getEnrolment(enrolmentId, tenantId);
    if (!enrolment) throw new NotFoundError('Enrolment', enrolmentId);

    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(slcNotifications)
        .where(and(eq(slcNotifications.tenantId, tenantId), eq(slcNotifications.enrolmentId, enrolmentId))),
    );

    return rows.map((row) => ({
      notificationId: row.id,
      enrolmentId: row.enrolmentId,
      notificationTypeCode: row.notificationTypeCode,
      effectiveDate: row.effectiveDate,
      amount: row.amount,
      receivedAt: row.receivedAt,
    }));
  }

  async getExchangeStatus(tenantId: string): Promise<SlcExchangeStatusDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(integrationExchanges)
        .where(and(eq(integrationExchanges.tenantId, tenantId), eq(integrationExchanges.contractId, 'slc-enrolment-exchange.v1'))),
    );

    return rows.map((row) => ({
      exchangeId: row.id,
      directionCode: row.directionCode,
      exchangeTypeCode: row.exchangeTypeCode,
      idempotencyKey: row.idempotencyKey,
      statusCode: row.statusCode,
      sentAt: row.sentAt,
      receivedAt: row.receivedAt,
      createdAt: row.createdAt,
    }));
  }

  async #validateNotificationType(tenantId: string, notificationTypeCode: string): Promise<void> {
    const isValid = await this.valueSets.validateFieldValue(
      'slc_notification',
      'notification_type_code',
      notificationTypeCode,
      tenantId,
    );

    if (isValid === false) {
      throw new ValidationError(
        `Invalid SLC notification type '${notificationTypeCode}'`,
        [{ field: 'notificationTypeCode', message: 'Value is not active in slc-notification-type-code' }],
      );
    }
  }

  #publishConfirmationSent(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatorySlcConfirmationSentV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_SLC_CONFIRMATION_SENT, correlationId: actorId, dataClassification: 'sensitive', payload: payload as unknown as Record<string, unknown> });
  }

  /** The enrolment's latest status change: its id, effective time, and from and to (a return from interruption or suspension is F3's resumption). */
  async #latestTransition(tenantId: string, enrolmentId: string): Promise<{ id: string; effectiveAt: Date; from: string; to: string; lastAttendanceDate: string | null } | null> {
    const [latest] = await withTenantContext(this.db, tenantId, (tx) => tx.select({
      id: enrolmentStatusTransitions.id, effectiveAt: enrolmentStatusTransitions.effectiveAt, lastAttendanceDate: enrolmentStatusTransitions.lastAttendanceDate,
      from: enrolmentStatusTransitions.fromStatusCode, to: enrolmentStatusTransitions.toStatusCode,
    })
      .from(enrolmentStatusTransitions)
      .where(and(eq(enrolmentStatusTransitions.tenantId, tenantId as Uuid), eq(enrolmentStatusTransitions.enrolmentId, enrolmentId as Uuid)))
      .orderBy(desc(enrolmentStatusTransitions.createdAt)).limit(1));
    return latest ?? null;
  }

  /** BL-296: the fee liability of one academic year, not whichever row comes first. */
  async #feeFor(tenantId: string, enrolmentId: string, academicYear: string): Promise<FeeLiabilityRow | null> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(feeLiabilities).where(and(
      eq(feeLiabilities.tenantId, tenantId as Uuid), eq(feeLiabilities.enrolmentId, enrolmentId as Uuid), eq(feeLiabilities.academicYear, academicYear),
    )).limit(1));
    return row ?? null;
  }

  /** BL-296: each student-finance scheme's reporting channel, from the value set's metadata. */
  async #schemeChannels(tenantId: string): Promise<Map<string, string>> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({ code: valueSetMembers.code, meta: valueSetMembers.sourceMetadata })
      .from(valueSetMembers).innerJoin(valueSetTable, eq(valueSetTable.id, valueSetMembers.valueSetId))
      .where(eq(valueSetTable.setCode, 'student-finance-scheme-code')));
    const channels = new Map<string, string>();
    for (const r of rows) {
      const channel = (r.meta as { channelCode?: string } | null)?.channelCode;
      if (channel) channels.set(r.code, channel);
    }
    return channels;
  }

  #publishNotificationReceived(
    tx: TenantScopedDb,
    tenantId: string,
    actorId: string,
    payload: RegulatorySlcNotificationReceivedV1Payload,
  ): Promise<string> {
    return this.events.enqueue(tx, { tenantId: tenantId, type: EVENT_TYPES.REGULATORY_SLC_NOTIFICATION_RECEIVED, correlationId: actorId, dataClassification: 'sensitive', payload: payload as unknown as Record<string, unknown> });
  }
}

type EnrolmentRow = typeof enrolments.$inferSelect;
type FeeLiabilityRow = typeof feeLiabilities.$inferSelect;

function buildConfirmationRecord(
  triggerId: string,
  enrolment: EnrolmentRow,
  fee: FeeLiabilityRow | null,
  resumed: boolean,
  context: { academicYear: string; eventEffectiveDate: string; channels: Map<string, string>; lastAttendanceDate: string | null },
): SlcConfirmationRecord {
  const scheme = fee?.studentFinanceSchemeCode ?? null;
  return {
    triggerId,
    enrolmentId: enrolment.id,
    slcReference: enrolment.slcReference ?? enrolment.id,
    programmeId: enrolment.programmeId,
    modeOfStudyCode: enrolment.modeOfStudyCode,
    confirmationType: mapSlcConfirmationType(enrolment.statusCode, resumed),
    feeAmount: formatFeeAmount(fee?.amountMinorUnits ?? null),
    startDate: enrolment.startDate,
    expectedEndDate: enrolment.expectedEndDate,
    academicYear: context.academicYear,
    eventEffectiveDate: context.eventEffectiveDate,
    lastAttendanceDate: context.lastAttendanceDate,
    schemeCode: scheme,
    channelCode: scheme ? context.channels.get(scheme) ?? null : null,
  };
}

/** A trigger's effectiveFrom, a date or an instant, as a date on the institution's calendar. */
function effectiveDateOf(value: unknown, timeZone: string): string | null {
  if (typeof value !== 'string' || value.length < 10) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : dateInZone(at, timeZone);
}

/** F3 (BL-214): a return to study from interruption or suspension is a resumption, not a new enrolment. */
function mapSlcConfirmationType(statusCode: string, resumed = false): 'enrolment' | 'withdrawal' | 'intermission' | 'resumption' {
  if (resumed && statusCode === 'enrolled') return 'resumption';
  if (statusCode === 'withdrawn') return 'withdrawal';
  if (statusCode === 'intermitting' || statusCode === 'suspended') return 'intermission';
  return 'enrolment';
}

function formatFeeAmount(amountMinorUnits: bigint | null): string | null {
  if (amountMinorUnits === null) return null;
  return (Number(amountMinorUnits) / 100).toFixed(2);
}

function hashPayload(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
