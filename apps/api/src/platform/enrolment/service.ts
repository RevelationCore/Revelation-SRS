import { randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  enrolmentDownstreamTriggers,
  enrolments,
  enrolmentStatusTransitions,
  feeLiabilities,
  persons,
  programmes,
  type Db,
  type TenantScopedDb,
  withTenantContext,
} from '@revelation-srs/db';
import { NotFoundError, ValidationError, EVENT_TYPES } from '@revelation-srs/domain';
import type {
  EnrolmentDownstreamTriggerCreatedV1Payload,
  EnrolmentFeeLiabilityGeneratedV1Payload,
  StudentEnrolledV1Payload,
  StudentStatusChangedV1Payload,
} from '@revelation-srs/domain';

import type { EventOutbox } from '../integration-bus/event-outbox.js';
import type { ValueSetService } from '../value-sets/service.js';
import { TransitionValidator, type TransitionValidationResult } from '../workflow/transition-service.js';
import { TriggerRuleEvaluator, type EnrolmentTriggerDecision } from '../workflow/trigger-rule-service.js';
import { assertChangeAfterCurrentVersion } from '../bitemporal-guard.js';
import { clockNow } from '../clock.js';
import type { DeliveryService } from '../delivery/delivery-service.js';
import { onEnrolmentChanged } from '../delivery/producers/enrolment-flows.js';

// ── Types ────────────────────────────────────────────────────────────────────

export type EnrolmentStatusCode =
  | 'pre-registration'
  | 'enrolled'
  | 'intermitting'
  | 'withdrawn'
  | 'suspended'
  | 'graduated';

export interface CreateEnrolmentInput {
  personId:            string;
  programmeId?:        string;
  modeOfStudyCode:     string;
  attendanceTypeCode?: string;
  academicYearOfEntry: string;
  startDate:           string;   // ISO date 'YYYY-MM-DD'
  expectedEndDate?:    string;
  feeBandCode?:        string;
  fundingSourceCode?:  string;
  slcReference?:       string;
  ucasPersonalId?:     string;
  /** The provider's fee status determination (D-18). */
  feeStatusCode?:      string;
  ukviCasRequired?:    boolean;
}

/**
 * How an enrolment starts. A pre-registration enrolment (D-10) is created
 * from a confirmed offer under a caller-chosen ID, so creating it again
 * returns the same enrolment; it has no fee liability, downstream triggers,
 * delivery flows or srs.student.enrolled event until the student registers.
 */
export interface CreateEnrolmentOptions {
  enrolmentId?:   string;
  initialStatus?: 'enrolled' | 'pre-registration';
}

export interface EnrolmentDto {
  enrolmentId:         string;
  personId:            string;
  programmeId:         string | null;
  programmeCode:       string | null;
  programmeName:       string | null;
  statusCode:          string;
  modeOfStudyCode:     string;
  attendanceTypeCode:  string | null;
  academicYearOfEntry: string;
  startDate:           string;          // required at creation; never null
  expectedEndDate:     string | null;
  actualEndDate:       string | null;
  feeBandCode:         string | null;
  fundingSourceCode:   string | null;
  slcReference:        string | null;
  ucasPersonalId:      string | null;
  feeStatusCode:       string | null;
  /** Percentage of full-time study; null means the mode's default (Phase 4 D-31). */
  studyIntensityPercent: number | null;
  validFrom:           Date;
  recordedAt:          Date;
}

export interface EnrolmentHistoryDto extends EnrolmentDto {
  validTo:       Date | null;
  recordedUntil: Date | null;
}

export interface EnrolmentTransitionDto {
  transitionId:   string;
  enrolmentId:    string;
  fromStatusCode: string;
  toStatusCode:   string;
  reasonCode:     string | null;
  reasonText:     string | null;
  effectiveAt:    Date;
  actorId:        string;
  createdAt:      Date;
}

export interface FeeLiabilityDto {
  feeLiabilityId:   string;
  enrolmentId:      string;
  personId:         string;
  academicYear:     string;
  feeBandCode:      string | null;
  fundingSourceCode: string | null;
  statusCode:       string;
  generatedAt:      Date;
}

export interface DownstreamTriggerDto {
  triggerId:       string;
  enrolmentId:     string;
  triggerTypeCode: string;
  statusCode:      string;
  payloadSummary:  Record<string, unknown> | null;
  correlationId:   string | null;
  createdAt:       Date;
  sentAt:          Date | null;
}

export interface TransitionOptions {
  reasonCode?: string;
  reasonText?: string;
  /** ID for the enrolment_status_transition row, so a caller can reference it (e.g. a status case). */
  transitionId?: string;
}

export interface EnrolmentVolumesDto {
  total:          number;
  byStatus:       Record<string, number>;
  byMode:         Record<string, number>;
  byYearOfEntry:  Record<string, Record<string, number>>;
  byProgramme:    { programmeId: string; programmeCode: string | null; programmeName: string | null; count: number }[];
  generatedAt:    Date;
}

// Valid status transitions
const ALLOWED_TRANSITIONS: Record<EnrolmentStatusCode, EnrolmentStatusCode[]> = {
  // Created from a confirmed offer, before the student registers (D-10).
  'pre-registration': ['enrolled', 'withdrawn'],
  enrolled:    ['intermitting', 'withdrawn', 'suspended', 'graduated'],
  intermitting: ['enrolled', 'withdrawn'],
  suspended:   ['enrolled', 'withdrawn'],
  withdrawn:   [],
  graduated:   [],
};

// ── Service ──────────────────────────────────────────────────────────────────

export class EnrolmentService {
  private readonly transitionValidator: TransitionValidator;
  private readonly triggerRules: TriggerRuleEvaluator;
  readonly #terminalListeners: Array<(tenantId: string, enrolmentId: string) => Promise<unknown>> = [];

  constructor(
    private readonly db:       Db,
    /** Domain events commit with the change (ADR-038). */
    private readonly events: EventOutbox,
    private readonly valueSets: ValueSetService,
    triggerRules?: TriggerRuleEvaluator,
    /** Outbound flows that follow the enrolment (F-SIS-LIB-01, -CRM-01, -ACC-01). */
    private readonly delivery?: DeliveryService,
  ) {
    this.transitionValidator = new TransitionValidator(valueSets);
    this.triggerRules = triggerRules ?? new TriggerRuleEvaluator();
  }

  async #validateFieldValue(
    tenantId: string,
    entityName: string,
    fieldName: string,
    value: string | null | undefined,
  ): Promise<void> {
    if (value === undefined || value === null || value === '') return;

    const isValid = await this.valueSets.validateFieldValue(entityName, fieldName, value, tenantId);
    if (isValid === false) {
      throw new ValidationError(
        `Invalid value '${value}' for ${entityName}.${fieldName}`,
        [{ field: fieldName, message: `Value '${value}' is not active in the configured value set` }],
      );
    }
  }

  async #ensurePersonExists(personId: string, tenantId: string): Promise<void> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select({ id: persons.id })
        .from(persons)
        .where(
          and(
            eq(persons.id, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .limit(1),
    );

    if (rows.length === 0) {
      throw new NotFoundError('Person', personId);
    }
  }

  /**
   * Create a new enrolment.  Inserts a bitemporal row with status='enrolled'.
   * Publishes srs.student.enrolled event.
   */
  async createEnrolment(
    tenantId: string,
    input: CreateEnrolmentInput,
    actorId: string,
    options: CreateEnrolmentOptions = {},
  ): Promise<string> {
    if (options.enrolmentId && (await this.getEnrolment(options.enrolmentId, tenantId))) return options.enrolmentId;
    const preRegistration = options.initialStatus === 'pre-registration';
    await this.#ensurePersonExists(input.personId, tenantId);
    await this.#validateFieldValue(tenantId, 'enrolment', 'mode_of_study_code', input.modeOfStudyCode);
    await this.#validateFieldValue(tenantId, 'enrolment', 'funding_source_code', input.fundingSourceCode);
    await this.#validateFieldValue(tenantId, 'enrolment', 'fee_status_code', input.feeStatusCode);

    const enrolmentId = options.enrolmentId ?? randomUUID();
    const now         = clockNow();
    const createdFeeLiabilityIds: string[] = [];
    const createdTriggers: Array<{ id: string; trigger: EnrolmentTriggerDecision }> = [];
    const eventIds: string[] = [];
    const triggerDecisions = preRegistration ? [] : await this.triggerRules.evaluateEnrolmentCreation(tenantId, input);

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.insert(enrolments).values({
        versionId:           randomUUID(),
        id:                  enrolmentId,
        tenantId:            tenantId as `${string}-${string}-${string}-${string}-${string}`,
        personId:            input.personId as `${string}-${string}-${string}-${string}-${string}`,
        programmeId:         (input.programmeId ?? null) as (`${string}-${string}-${string}-${string}-${string}` | null),
        statusCode:          preRegistration ? 'pre-registration' : 'enrolled',
        modeOfStudyCode:     input.modeOfStudyCode,
        attendanceTypeCode:  input.attendanceTypeCode ?? null,
        academicYearOfEntry: input.academicYearOfEntry,
        startDate:           input.startDate,
        expectedEndDate:     input.expectedEndDate     ?? null,
        actualEndDate:       null,
        feeBandCode:         input.feeBandCode        ?? null,
        fundingSourceCode:   input.fundingSourceCode  ?? null,
        slcReference:        input.slcReference       ?? null,
        ucasPersonalId:      input.ucasPersonalId     ?? null,
        feeStatusCode:       input.feeStatusCode      ?? null,
        validFrom:           now,
        validTo:             null,
        recordedAt:          now,
        recordedUntil:       null,
      });

      if (!preRegistration) {
      const feeLiabilityId = randomUUID();
      await tx.insert(feeLiabilities).values({
        id:                feeLiabilityId,
        tenantId:          tenantId as `${string}-${string}-${string}-${string}-${string}`,
        enrolmentId,
        personId:          input.personId as `${string}-${string}-${string}-${string}-${string}`,
        academicYear:      input.academicYearOfEntry,
        feeBandCode:       input.feeBandCode ?? null,
        fundingSourceCode: input.fundingSourceCode ?? null,
        feeStatusCode:     input.feeStatusCode ?? null,
        statusCode:        'generated',
        generatedAt:       now,
      });
      createdFeeLiabilityIds.push(feeLiabilityId);
      }

      for (const trigger of triggerDecisions) {
        const triggerId = randomUUID();
        await tx.insert(enrolmentDownstreamTriggers).values({
          id:              triggerId,
          tenantId:        tenantId as `${string}-${string}-${string}-${string}-${string}`,
          enrolmentId,
          triggerTypeCode: trigger.triggerTypeCode,
          statusCode:      'pending',
          payloadSummary:  trigger.payloadSummary,
          correlationId: null,
          createdAt:     now,
          sentAt:        null,
        });
        createdTriggers.push({ id: triggerId, trigger });
      }

      await this.#updatePersonStatusFromEnrolments(input.personId, tenantId, tx);

      // Events commit with the enrolment (ADR-038), keyed by the person so their events stay in order; none for a pre-registration.
      if (!preRegistration) {
        const enrolled: StudentEnrolledV1Payload = {
          personId: input.personId, enrolmentId, programmeId: input.programmeId, academicYear: input.academicYearOfEntry,
          modeOfStudy: input.modeOfStudyCode, fundingSource: input.fundingSourceCode,
        };
        eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.STUDENT_ENROLLED, partitionKey: input.personId, correlationId: actorId, dataClassification: 'personal', payload: enrolled as unknown as Record<string, unknown> }));
        for (const feeLiabilityId of createdFeeLiabilityIds) {
          const liability: EnrolmentFeeLiabilityGeneratedV1Payload = {
            personId: input.personId, enrolmentId, feeLiabilityId, academicYear: input.academicYearOfEntry,
            feeBandCode: input.feeBandCode, fundingSourceCode: input.fundingSourceCode,
          };
          eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.ENROLMENT_FEE_LIABILITY_GENERATED, partitionKey: input.personId, correlationId: actorId, dataClassification: 'personal', payload: liability as unknown as Record<string, unknown> }));
        }
        for (const created of createdTriggers) {
          const trigger: EnrolmentDownstreamTriggerCreatedV1Payload = {
            personId: input.personId, enrolmentId, triggerId: created.id, triggerTypeCode: created.trigger.triggerTypeCode,
            ...(created.trigger.sourceReference ? { sourceReference: created.trigger.sourceReference } : {}),
          };
          eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.ENROLMENT_DOWNSTREAM_TRIGGER_CREATED, partitionKey: input.personId, correlationId: actorId, dataClassification: 'personal', payload: trigger as unknown as Record<string, unknown> }));
        }
      }
    });
    await this.events.publishNow(tenantId, eventIds);
    if (preRegistration) {
      // A converted applicant gets a limited account (registration, profile, documents) and no study access (D-19).
      if (this.delivery) {
        await onEnrolmentChanged(this.delivery, this.db, tenantId, { enrolmentId, changeKey: `enrolment-created:${enrolmentId}` },
          { library: false, crm: false, accommodation: false, iam: true });
      }
      return enrolmentId;
    }

    if (this.delivery) {
      await onEnrolmentChanged(this.delivery, this.db, tenantId, {
        enrolmentId,
        changeKey: `enrolment-created:${enrolmentId}`,
        effectiveFrom: new Date(`${input.startDate}T00:00:00.000Z`),
      });
    }

    return enrolmentId;
  }

  /**
   * Retrieve the current state of an enrolment.
   */
  async getEnrolment(enrolmentId: string, tenantId: string): Promise<EnrolmentDto | null> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) => {
      return tx
        .select()
        .from(enrolments)
        .where(
          and(
            eq(enrolments.id, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(enrolments.recordedUntil),
          ),
        )
        .limit(1);
    });

    if (rows.length === 0) return null;
    return this.#toDto(rows[0]!);
  }

  /**
   * List current enrolments for a tenant, optionally filtered by status.
   */
  async listEnrolments(
    tenantId: string,
    opts: { statusCode?: string; limit?: number; offset?: number } = {},
  ): Promise<EnrolmentDto[]> {
    const limit  = opts.limit  ?? 20;
    const offset = opts.offset ?? 0;

    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(enrolments)
        .where(
          and(
            eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(enrolments.recordedUntil),
            ...(opts.statusCode ? [eq(enrolments.statusCode, opts.statusCode)] : []),
          ),
        )
        .limit(limit)
        .offset(offset),
    );

    return rows.map((r) => this.#toDto(r));
  }

  /**
   * List current enrolments for a specific person.
   */
  async listPersonEnrolments(personId: string, tenantId: string): Promise<EnrolmentDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) => {
      return tx
        .select({
          enrolment: enrolments,
          programmeCode: programmes.code,
          programmeName: programmes.title,
        })
        .from(enrolments)
        .leftJoin(
          programmes,
          and(
            eq(enrolments.programmeId, programmes.id),
            isNull(programmes.recordedUntil),
            isNull(programmes.validTo),
          ),
        )
        .where(
          and(
            eq(enrolments.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(enrolments.recordedUntil),
          ),
        );
    });

    return rows.map((r) => ({
      ...this.#toDto(r.enrolment),
      programmeCode: r.programmeCode ?? null,
      programmeName: r.programmeName ?? null,
    }));
  }

  /**
   * Aggregate enrolment counts for a tenant — server-side GROUP BY queries;
   * replaces the client-side N+1 pattern in the admin reporting page.
   */
  async enrolmentVolumes(tenantId: string): Promise<EnrolmentVolumesDto> {
    const [statusRows, modeRows, yearRows, programmeRows] = await Promise.all([
      withTenantContext(this.db, tenantId, (tx) =>
        tx.execute(sql`
          SELECT status_code, count(*)::int AS cnt
          FROM   enrolment
          WHERE  tenant_id = ${tenantId}::uuid
            AND  recorded_until IS NULL
          GROUP  BY status_code
        `),
      ),
      withTenantContext(this.db, tenantId, (tx) =>
        tx.execute(sql`
          SELECT mode_of_study_code AS mode, count(*)::int AS cnt
          FROM   enrolment
          WHERE  tenant_id = ${tenantId}::uuid
            AND  recorded_until IS NULL
          GROUP  BY mode_of_study_code
        `),
      ),
      withTenantContext(this.db, tenantId, (tx) =>
        tx.execute(sql`
          SELECT academic_year_of_entry AS year, status_code, count(*)::int AS cnt
          FROM   enrolment
          WHERE  tenant_id = ${tenantId}::uuid
            AND  recorded_until IS NULL
          GROUP  BY academic_year_of_entry, status_code
          ORDER  BY academic_year_of_entry DESC
        `),
      ),
      withTenantContext(this.db, tenantId, (tx) =>
        tx.execute(sql`
          SELECT e.programme_id::text AS programme_id,
                 p.code               AS programme_code,
                 p.title              AS programme_name,
                 count(*)::int        AS cnt
          FROM   enrolment e
          LEFT JOIN programme p
            ON  p.id = e.programme_id
            AND p.recorded_until IS NULL
            AND p.valid_to IS NULL
          WHERE  e.tenant_id = ${tenantId}::uuid
            AND  e.recorded_until IS NULL
            AND  e.programme_id IS NOT NULL
          GROUP  BY e.programme_id, p.code, p.title
          ORDER  BY cnt DESC
          LIMIT  20
        `),
      ),
    ]) as unknown as [
      Array<{ status_code: string; cnt: number }>,
      Array<{ mode: string; cnt: number }>,
      Array<{ year: string; status_code: string; cnt: number }>,
      Array<{ programme_id: string | null; programme_code: string | null; programme_name: string | null; cnt: number }>,
    ];

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const r of statusRows) { byStatus[r.status_code] = r.cnt; total += r.cnt; }

    const byMode: Record<string, number> = {};
    for (const r of modeRows) { byMode[r.mode] = r.cnt; }

    const byYearOfEntry: Record<string, Record<string, number>> = {};
    for (const r of yearRows) {
      if (!byYearOfEntry[r.year]) byYearOfEntry[r.year] = {};
      byYearOfEntry[r.year]![r.status_code] = r.cnt;
    }

    const byProgramme = programmeRows
      .filter((r): r is { programme_id: string; programme_code: string | null; programme_name: string | null; cnt: number } => r.programme_id !== null)
      .map((r) => ({ programmeId: r.programme_id, programmeCode: r.programme_code ?? null, programmeName: r.programme_name ?? null, count: r.cnt }));

    return { total, byStatus, byMode, byYearOfEntry, byProgramme, generatedAt: clockNow() };
  }

  /**
   * Transition enrolment status.
   * Validates the transition is legal, closes the current row, inserts a new
   * bitemporal version, and publishes the status-changed event.
   */
  /**
   * Called after a transition to withdrawn or graduated commits (ADR-034
   * item 7: ending the enrolment's adjustments). Only for latency: a failure
   * is logged and never fails the transition; the worker sweep is the
   * guarantee.
   */
  onTerminalStatus(listener: (tenantId: string, enrolmentId: string) => Promise<unknown>): void {
    this.#terminalListeners.push(listener);
  }

  async transitionStatus(
    enrolmentId: string,
    tenantId:    string,
    newStatus:   EnrolmentStatusCode,
    validFrom:   Date,
    actorId:     string,
    options:     TransitionOptions = {},
  ): Promise<TransitionValidationResult<EnrolmentStatusCode>> {
    const current = await this.getEnrolment(enrolmentId, tenantId);
    if (!current) {
      throw new NotFoundError('Enrolment', enrolmentId);
    }

    assertChangeAfterCurrentVersion(current.validFrom, validFrom);

    const from = current.statusCode as EnrolmentStatusCode;
    const transitionDecision = await this.transitionValidator.assertAllowed({
      tenantId,
      entityName: 'enrolment',
      fieldName: 'status_code',
      entityLabel: 'enrolment',
      fromStatus: from,
      toStatus: newStatus,
      defaultTransitions: ALLOWED_TRANSITIONS,
      asAt: validFrom,
    });
    // Registering a pre-registration student (D-10) does what creating an enrolled one would.
    const activating = from === 'pre-registration' && newStatus === 'enrolled';
    const activationInput: CreateEnrolmentInput = {
      personId: current.personId, modeOfStudyCode: current.modeOfStudyCode, academicYearOfEntry: current.academicYearOfEntry, startDate: current.startDate,
      ...(current.programmeId ? { programmeId: current.programmeId } : {}),
      ...(current.feeBandCode ? { feeBandCode: current.feeBandCode } : {}),
      ...(current.fundingSourceCode ? { fundingSourceCode: current.fundingSourceCode } : {}),
      // Carried so registration sends the UCAS and SLC confirmations a direct enrolment would (Phase 3 risk 2).
      ...(current.ucasPersonalId ? { ucasPersonalId: current.ucasPersonalId } : {}),
      ...(current.slcReference ? { slcReference: current.slcReference } : {}),
    };
    const triggerDecisions = [
      ...(await this.triggerRules.evaluateEnrolmentStatusTransition(tenantId, { current, newStatus })),
      ...(activating ? await this.triggerRules.evaluateEnrolmentCreation(tenantId, activationInput) : []),
    ];

    const now = clockNow();
    const eventIds: string[] = [];

    await withTenantContext(this.db, tenantId, async (tx) => {
      // Close current row (both record-time and valid-time axes)
      await tx
        .update(enrolments)
        .set({ recordedUntil: now, validTo: validFrom })
        .where(
          and(
            eq(enrolments.id, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            isNull(enrolments.recordedUntil),
          ),
        );

      // Insert new version
      await tx.insert(enrolments).values({
        versionId:           randomUUID(),
        id:                  enrolmentId as `${string}-${string}-${string}-${string}-${string}`,
        tenantId:            tenantId as `${string}-${string}-${string}-${string}-${string}`,
        personId:            current.personId as `${string}-${string}-${string}-${string}-${string}`,
        programmeId:         (current.programmeId ?? null) as (`${string}-${string}-${string}-${string}-${string}` | null),
        statusCode:          newStatus,
        modeOfStudyCode:     current.modeOfStudyCode,
        attendanceTypeCode:  current.attendanceTypeCode,
        academicYearOfEntry: current.academicYearOfEntry,
        startDate:           current.startDate,
        expectedEndDate:     current.expectedEndDate,
        actualEndDate:       newStatus === 'withdrawn' || newStatus === 'graduated'
                               ? validFrom.toISOString().slice(0, 10)
                               : current.actualEndDate,
        feeBandCode:       current.feeBandCode,
        fundingSourceCode: current.fundingSourceCode,
        slcReference:      current.slcReference,
        ucasPersonalId:    current.ucasPersonalId,
        feeStatusCode:     current.feeStatusCode,
        studyIntensityPercent: current.studyIntensityPercent,
        validFrom,
        validTo:       null,
        recordedAt:    now,
        recordedUntil: null,
      });

      await tx.insert(enrolmentStatusTransitions).values({
        ...(options.transitionId ? { id: options.transitionId as `${string}-${string}-${string}-${string}-${string}` } : {}),
        tenantId:       tenantId as `${string}-${string}-${string}-${string}-${string}`,
        enrolmentId:    enrolmentId as `${string}-${string}-${string}-${string}-${string}`,
        fromStatusCode: from,
        toStatusCode:   newStatus,
        reasonCode:     options.reasonCode ?? null,
        reasonText:     options.reasonText ?? null,
        effectiveAt:    validFrom,
        actorId,
        createdAt:      now,
      });

      for (const trigger of triggerDecisions) {
        await tx.insert(enrolmentDownstreamTriggers).values({
          tenantId:        tenantId as `${string}-${string}-${string}-${string}-${string}`,
          enrolmentId:     enrolmentId as `${string}-${string}-${string}-${string}-${string}`,
          triggerTypeCode: trigger.triggerTypeCode,
          statusCode:      'pending',
          payloadSummary:  trigger.payloadSummary,
        });
      }

      if (activating) {
        await tx.insert(feeLiabilities).values({
          tenantId: tenantId as `${string}-${string}-${string}-${string}-${string}`,
          enrolmentId: enrolmentId as `${string}-${string}-${string}-${string}-${string}`,
          personId: current.personId as `${string}-${string}-${string}-${string}-${string}`,
          academicYear: current.academicYearOfEntry, feeBandCode: current.feeBandCode ?? null, fundingSourceCode: current.fundingSourceCode ?? null,
          feeStatusCode: current.feeStatusCode ?? null, statusCode: 'generated', generatedAt: now,
        }).onConflictDoNothing();
      }

      await this.#updatePersonStatusFromEnrolments(current.personId, tenantId, tx);

      // Events commit with the transition (ADR-038), in this order for the person.
      if (activating) {
        const enrolled: StudentEnrolledV1Payload = {
          personId: current.personId, enrolmentId, programmeId: activationInput.programmeId, academicYear: current.academicYearOfEntry,
          modeOfStudy: current.modeOfStudyCode, fundingSource: activationInput.fundingSourceCode,
        };
        eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.STUDENT_ENROLLED, partitionKey: current.personId, correlationId: actorId, dataClassification: 'personal', payload: enrolled as unknown as Record<string, unknown> }));
      }
      const changed: StudentStatusChangedV1Payload = {
        personId: current.personId, enrolmentId, previousStatus: from, newStatus, effectiveDate: validFrom.toISOString(), reasonCode: options.reasonCode,
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.STUDENT_STATUS_CHANGED, partitionKey: current.personId, correlationId: actorId, dataClassification: 'personal', payload: changed as unknown as Record<string, unknown> }));
    });
    await this.events.publishNow(tenantId, eventIds);

    // A student withdrawn before registering never had delivery flows to end.
    if (this.delivery && (from !== 'pre-registration' || activating)) {
      await onEnrolmentChanged(this.delivery, this.db, tenantId, {
        enrolmentId,
        changeKey: `enrolment-status:${enrolmentId}:${newStatus}:${validFrom.toISOString()}`,
        effectiveFrom: validFrom,
      });
    }

    if (newStatus === 'withdrawn' || newStatus === 'graduated') {
      for (const listener of this.#terminalListeners) {
        try { await listener(tenantId, enrolmentId); } catch { /* the worker sweep retries */ }
      }
    }

    return transitionDecision;
  }

  /**
   * Transfer (BP-02-006): a new enrolment version on a different programme
   * or mode of study, effective from validFrom, without rewriting prior
   * results. Recorded as an enrolment_status_transition from and to the
   * current status, with reason 'transfer'.
   */
  async changeStudyArrangement(
    enrolmentId: string,
    tenantId: string,
    change: { programmeId?: string | null; modeOfStudyCode?: string | null; studyIntensityPercent?: number | null },
    validFrom: Date,
    actorId: string,
    options: TransitionOptions = {},
  ): Promise<void> {
    const current = await this.getEnrolment(enrolmentId, tenantId);
    if (!current) throw new NotFoundError('Enrolment', enrolmentId);
    if (current.statusCode !== 'enrolled') {
      throw new ValidationError(`Only an enrolled student can transfer; this enrolment is ${current.statusCode}`);
    }
    if (!change.programmeId && !change.modeOfStudyCode && change.studyIntensityPercent == null) {
      throw new ValidationError('A transfer must change the programme, the mode of study or the study intensity');
    }
    if (change.studyIntensityPercent != null && (!Number.isInteger(change.studyIntensityPercent) || change.studyIntensityPercent < 1 || change.studyIntensityPercent > 100)) {
      throw new ValidationError('Study intensity must be a whole percentage from 1 to 100');
    }
    if (change.modeOfStudyCode) {
      await this.#validateFieldValue(tenantId, 'enrolment', 'mode_of_study_code', change.modeOfStudyCode);
    }
    assertChangeAfterCurrentVersion(current.validFrom, validFrom);
    const now = clockNow();
    type U = `${string}-${string}-${string}-${string}-${string}`;

    await withTenantContext(this.db, tenantId, async (tx) => {
      await tx.update(enrolments).set({ recordedUntil: now, validTo: validFrom }).where(and(
        eq(enrolments.id, enrolmentId as U), eq(enrolments.tenantId, tenantId as U), isNull(enrolments.recordedUntil),
      ));
      await tx.insert(enrolments).values({
        versionId:           randomUUID(),
        id:                  enrolmentId as U,
        tenantId:            tenantId as U,
        personId:            current.personId as U,
        programmeId:         (change.programmeId ?? current.programmeId ?? null) as U | null,
        statusCode:          current.statusCode,
        modeOfStudyCode:     change.modeOfStudyCode ?? current.modeOfStudyCode,
        attendanceTypeCode:  current.attendanceTypeCode,
        academicYearOfEntry: current.academicYearOfEntry,
        startDate:           current.startDate,
        expectedEndDate:     current.expectedEndDate,
        actualEndDate:       current.actualEndDate,
        feeBandCode:         current.feeBandCode,
        fundingSourceCode:   current.fundingSourceCode,
        slcReference:        current.slcReference,
        ucasPersonalId:      current.ucasPersonalId,
        feeStatusCode:       current.feeStatusCode,
        studyIntensityPercent: change.studyIntensityPercent ?? current.studyIntensityPercent,
        validFrom,
        validTo:       null,
        recordedAt:    now,
        recordedUntil: null,
      });
      await tx.insert(enrolmentStatusTransitions).values({
        ...(options.transitionId ? { id: options.transitionId as U } : {}),
        tenantId:       tenantId as U,
        enrolmentId:    enrolmentId as U,
        fromStatusCode: current.statusCode,
        toStatusCode:   current.statusCode,
        reasonCode:     options.reasonCode ?? 'transfer',
        reasonText:     options.reasonText ?? null,
        effectiveAt:    validFrom,
        actorId,
        createdAt:      now,
      });
      // The SLC is told of a change of programme, mode or intensity for a funded student (Phase 4 D-31).
      if (current.slcReference) {
        await tx.insert(enrolmentDownstreamTriggers).values({
          tenantId: tenantId as U, enrolmentId: enrolmentId as U, triggerTypeCode: 'slc-confirmation', statusCode: 'pending',
          payloadSummary: {
            slcReference: current.slcReference, notificationType: change.programmeId && change.programmeId !== current.programmeId ? 'change-of-course' : 'change-of-mode-or-intensity',
            fromModeOfStudyCode: current.modeOfStudyCode, toModeOfStudyCode: change.modeOfStudyCode ?? current.modeOfStudyCode,
            fromStudyIntensityPercent: current.studyIntensityPercent, toStudyIntensityPercent: change.studyIntensityPercent ?? current.studyIntensityPercent,
            effectiveFrom: validFrom.toISOString().slice(0, 10),
          },
        });
      }
    });

    if (this.delivery) {
      await onEnrolmentChanged(this.delivery, this.db, tenantId, {
        enrolmentId,
        changeKey: `enrolment-transfer:${enrolmentId}:${validFrom.toISOString()}`,
        effectiveFrom: validFrom,
      });
    }
  }

  /**
   * Records an approved fee-status reassessment (D-18) as a new enrolment
   * version. Called only by the governed reassessment, never directly.
   */
  async setFeeStatus(tenantId: string, enrolmentId: string, feeStatusCode: string, actorId: string): Promise<void> {
    const current = await this.getEnrolment(enrolmentId, tenantId);
    if (!current) throw new NotFoundError('Enrolment', enrolmentId);
    const now = clockNow();
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [row] = await tx.select().from(enrolments).where(and(eq(enrolments.id, enrolmentId as `${string}-${string}-${string}-${string}-${string}`), isNull(enrolments.recordedUntil))).limit(1);
      if (!row) throw new NotFoundError('Enrolment', enrolmentId);
      await tx.update(enrolments).set({ recordedUntil: now, validTo: now }).where(eq(enrolments.versionId, row.versionId));
      const { versionId: _v, recordedUntil: _ru, validTo: _vt, ...rest } = row;
      await tx.insert(enrolments).values({ ...rest, feeStatusCode, versionId: randomUUID(), validFrom: now, recordedAt: now });
    });
    void actorId;
  }

  async getEnrolmentHistory(enrolmentId: string, tenantId: string): Promise<EnrolmentHistoryDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(enrolments)
        .where(
          and(
            eq(enrolments.id, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .orderBy(enrolments.recordedAt),
    );

    return rows.map((row) => ({
      ...this.#toDto(row),
      validTo:       row.validTo,
      recordedUntil: row.recordedUntil,
    }));
  }

  async listStatusTransitions(enrolmentId: string, tenantId: string): Promise<EnrolmentTransitionDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(enrolmentStatusTransitions)
        .where(
          and(
            eq(enrolmentStatusTransitions.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolmentStatusTransitions.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .orderBy(enrolmentStatusTransitions.createdAt),
    );

    return rows.map((row) => ({
      transitionId:   row.id,
      enrolmentId:    row.enrolmentId,
      fromStatusCode: row.fromStatusCode,
      toStatusCode:   row.toStatusCode,
      reasonCode:     row.reasonCode,
      reasonText:     row.reasonText,
      effectiveAt:    row.effectiveAt,
      actorId:        row.actorId,
      createdAt:      row.createdAt,
    }));
  }

  async listFeeLiabilities(enrolmentId: string, tenantId: string): Promise<FeeLiabilityDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(feeLiabilities)
        .where(
          and(
            eq(feeLiabilities.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
            eq(feeLiabilities.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .orderBy(feeLiabilities.generatedAt),
    );

    return rows.map((row) => ({
      feeLiabilityId:   row.id,
      enrolmentId:      row.enrolmentId,
      personId:         row.personId,
      academicYear:     row.academicYear,
      feeBandCode:      row.feeBandCode,
      fundingSourceCode: row.fundingSourceCode,
      statusCode:       row.statusCode,
      generatedAt:      row.generatedAt,
    }));
  }

  async listDownstreamTriggers(enrolmentId: string, tenantId: string): Promise<DownstreamTriggerDto[]> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) =>
      tx
        .select()
        .from(enrolmentDownstreamTriggers)
        .where(
          and(
            eq(enrolmentDownstreamTriggers.enrolmentId, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolmentDownstreamTriggers.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        )
        .orderBy(enrolmentDownstreamTriggers.createdAt),
    );

    return rows.map((row) => ({
      triggerId:       row.id,
      enrolmentId:     row.enrolmentId,
      triggerTypeCode: row.triggerTypeCode,
      statusCode:      row.statusCode,
      payloadSummary:  row.payloadSummary ?? null,
      correlationId:   row.correlationId,
      createdAt:       row.createdAt,
      sentAt:          row.sentAt,
    }));
  }

  /**
   * Derive the coarse person lifecycle status from the current set of enrolment
   * statuses and update person.person_status_code within the active transaction.
   * Never overwrites 'deceased' or 'merged' — those are explicit admin states.
   */
  async #updatePersonStatusFromEnrolments(
    personId: string,
    tenantId: string,
    tx: TenantScopedDb,
  ): Promise<void> {
    const personRows = await tx
      .select({ personStatusCode: persons.personStatusCode })
      .from(persons)
      .where(
        and(
          eq(persons.id, personId as `${string}-${string}-${string}-${string}-${string}`),
          eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
        ),
      )
      .limit(1);

    const person = personRows[0];
    if (!person) return;
    if (person.personStatusCode === 'deceased' || person.personStatusCode === 'merged') return;

    const enrolmentRows = await tx
      .select({ statusCode: enrolments.statusCode })
      .from(enrolments)
      .where(
        and(
          eq(enrolments.personId, personId as `${string}-${string}-${string}-${string}-${string}`),
          eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          isNull(enrolments.recordedUntil),
        ),
      );

    const statuses = enrolmentRows.map((r) => r.statusCode);
    const derived = derivePersonStatus(statuses);

    if (derived !== person.personStatusCode) {
      await tx
        .update(persons)
        .set({ personStatusCode: derived })
        .where(
          and(
            eq(persons.id, personId as `${string}-${string}-${string}-${string}-${string}`),
            eq(persons.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
          ),
        );
    }
  }

  #toDto(row: typeof enrolments.$inferSelect): EnrolmentDto {
    return {
      enrolmentId:         row.id,
      personId:            row.personId,
      programmeId:         row.programmeId,
      programmeCode:       null,
      programmeName:       null,
      statusCode:          row.statusCode,
      modeOfStudyCode:     row.modeOfStudyCode,
      attendanceTypeCode:  row.attendanceTypeCode,
      academicYearOfEntry: row.academicYearOfEntry,
      startDate:           row.startDate,
      expectedEndDate:     row.expectedEndDate,
      actualEndDate:       row.actualEndDate,
      feeBandCode:         row.feeBandCode,
      fundingSourceCode:   row.fundingSourceCode,
      slcReference:        row.slcReference,
      ucasPersonalId:      row.ucasPersonalId,
      feeStatusCode:       row.feeStatusCode,
      studyIntensityPercent: row.studyIntensityPercent,
      validFrom:           row.validFrom,
      recordedAt:          row.recordedAt,
    };
  }
}

/**
 * Derive coarse person lifecycle status from the set of current enrolment
 * status codes.  Returns 'student' while any enrolment is active; 'alumnus'
 * once all are graduated or withdrawn and at least one graduated; falls back
 * to 'prospective' when there are no enrolments at all.
 */
function derivePersonStatus(
  enrolmentStatuses: string[],
): 'prospective' | 'student' | 'alumnus' {
  // A pre-registration enrolment (D-10) does not make the person a student yet.
  enrolmentStatuses = enrolmentStatuses.filter((s) => s !== 'pre-registration');
  if (enrolmentStatuses.length === 0) return 'prospective';

  const hasActive = enrolmentStatuses.some(
    (s) => s === 'enrolled' || s === 'intermitting' || s === 'suspended',
  );
  if (hasActive) return 'student';

  const hasGraduated = enrolmentStatuses.some((s) => s === 'graduated');
  return hasGraduated ? 'alumnus' : 'student';
}
