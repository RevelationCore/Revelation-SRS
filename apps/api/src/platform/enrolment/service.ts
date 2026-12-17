import { randomUUID } from 'node:crypto';

import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import {
  bitemporalChange,
  BitemporalNotFoundError,
  EffectiveDateOutOfRangeError,
  ENROLMENT_ORDERED_FIELDS,
  enrolmentCurrent,
  enrolmentCurrentSql,
  enrolmentDownstreamTriggers,
  enrolmentPending,
  enrolmentRecordedVersions,
  enrolments,
  enrolmentStatusTransitions,
  feeLiabilities,
  LaterChangePendingError,
  persons,
  programmes,
  scheduledEffects,
  type Db,
  type TenantScopedDb,
  withTenantContext,
} from '@revelation-srs/db';
import { ChangePendingError, ConflictError, NotFoundError, ValidationError, EVENT_TYPES } from '@revelation-srs/domain';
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
import { clockNow } from '../clock.js';
import { dateInZone, startOfDayInZone, tenantTimeZone } from '../calendar/day-boundary.js';
import type { DeliveryService } from '../delivery/delivery-service.js';
import { requestFinanceSnapshot } from '../delivery/producers/finance.js';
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
  /** BL-215: the last date of attendance of the latest withdrawal, interruption or suspension. */
  lastAttendanceDate:  string | null;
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
  /** BL-215: the last date of attendance this change records (null clears it, on a return). Sent to SLC. */
  lastAttendanceDate?: string | null;
  /** BL-218: the new expected end date a return or transfer sets. */
  expectedEndDate?: string;
  /**
   * F11 (BL-222): a decided reinstatement case, the one way from withdrawn
   * back to enrolled. It clears the end and last attendance dates; the
   * withdrawn version stays in the history.
   */
  reinstatement?: true;
}

/** The enrolment fields a transition's options set, as a version patch. */
function optionPatch(options: TransitionOptions): Partial<typeof enrolments.$inferSelect> {
  return {
    ...(options.lastAttendanceDate !== undefined ? { lastAttendanceDate: options.lastAttendanceDate } : {}),
    ...(options.expectedEndDate ? { expectedEndDate: options.expectedEndDate } : {}),
  };
}

/** A recorded enrolment change not yet in effect (ADR-037 item 2). */
export interface PendingEnrolmentChangeDto {
  effectiveFrom:         Date;
  statusCode:            string;
  programmeId:           string | null;
  modeOfStudyCode:       string;
  studyIntensityPercent: number | null;
  /** The fields that change on that date, from and to. */
  changes:               Record<string, { from: unknown; to: unknown }>;
  recordedAt:            Date;
  /** status | arrangement | fee-status (value set scheduled-effect-kind). */
  changeKind:            string | null;
  scheduledEffectId:     string | null;
}

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/** What an enrolment change does when it takes effect (ADR-037 item 5). */
interface PreparedEffect {
  kind:         'status' | 'arrangement';
  enrolmentId:  string;
  personId:     string;
  changeKey:    string;
  effectiveAt:  Date;
  triggers:     EnrolmentTriggerDecision[];
  slcNotice:    Record<string, unknown> | null;
  newStatus:    EnrolmentStatusCode | null;
  from?:        string;
  activating?:  boolean;
  activation?:  CreateEnrolmentInput | null;
  academicYear?: string;
  modeOfStudy?: string;
  reasonCode?:  string;
  actorId?:     string;
}

const dateOnly = (d: Date): string => d.toISOString().slice(0, 10);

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
    // ADR-037: a new enrolment is valid from the start of the day it is
    // recorded, in the institution's time zone, so a change effective that
    // day (00:00 local) falls within the record.
    const timeZone    = await tenantTimeZone(this.db, tenantId);
    const recordStart = startOfDayInZone(dateInZone(now, timeZone), timeZone);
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
        validFrom:           recordStart,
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
  async getEnrolment(enrolmentId: string, tenantId: string, validAt?: Date): Promise<EnrolmentDto | null> {
    const rows = await withTenantContext(this.db, tenantId, async (tx) => {
      return tx
        .select()
        .from(enrolments)
        .where(
          and(
            eq(enrolments.id, enrolmentId as `${string}-${string}-${string}-${string}-${string}`),
            eq(enrolments.tenantId, tenantId as `${string}-${string}-${string}-${string}-${string}`),
            enrolmentCurrent(validAt ?? clockNow()),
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
            enrolmentCurrent(),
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
            enrolmentCurrent(),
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
            AND  ${enrolmentCurrentSql()}
          GROUP  BY status_code
        `),
      ),
      withTenantContext(this.db, tenantId, (tx) =>
        tx.execute(sql`
          SELECT mode_of_study_code AS mode, count(*)::int AS cnt
          FROM   enrolment
          WHERE  tenant_id = ${tenantId}::uuid
            AND  ${enrolmentCurrentSql()}
          GROUP  BY mode_of_study_code
        `),
      ),
      withTenantContext(this.db, tenantId, (tx) =>
        tx.execute(sql`
          SELECT academic_year_of_entry AS year, status_code, count(*)::int AS cnt
          FROM   enrolment
          WHERE  tenant_id = ${tenantId}::uuid
            AND  ${enrolmentCurrentSql()}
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
            AND  ${enrolmentCurrentSql('e')}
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
   * Called after a transition to withdrawn or graduated takes effect (ADR-034
   * item 7: ending the enrolment's adjustments). Only for latency: a failure
   * is logged and never fails the transition; the worker sweep is the
   * guarantee.
   */
  onTerminalStatus(listener: (tenantId: string, enrolmentId: string) => Promise<unknown>): void {
    this.#terminalListeners.push(listener);
  }

  /**
   * Transition enrolment status, effective from validFrom (ADR-037). The
   * change is recorded as valid-time-split versions: what was believed before
   * is never rewritten, a future date stays pending until the day, and a
   * status may not be changed underneath a later recorded status change
   * (409 later-change-pending). The transition is checked from the status
   * valid at validFrom. Side effects (person status, downstream triggers,
   * delivery flows, terminal listeners, the status event) happen when the
   * change takes effect: at once for a date that has passed, otherwise on the
   * day, through the scheduled-effect sweep.
   */
  async transitionStatus(
    enrolmentId: string,
    tenantId:    string,
    newStatus:   EnrolmentStatusCode,
    validFrom:   Date,
    actorId:     string,
    options:     TransitionOptions = {},
  ): Promise<TransitionValidationResult<EnrolmentStatusCode>> {
    const atDate = await this.#versionAt(enrolmentId, tenantId, validFrom);
    const from = atDate.statusCode as EnrolmentStatusCode;
    const reinstating = options.reinstatement === true;
    if (reinstating && (from !== 'withdrawn' || newStatus !== 'enrolled')) {
      throw new ValidationError(`A reinstatement moves a withdrawn enrolment back to enrolled; on that date this enrolment is ${from}`);
    }
    const transitionDecision = reinstating ? null : await this.transitionValidator.assertAllowed({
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
    const terminal = newStatus === 'withdrawn' || newStatus === 'graduated';

    const now = clockNow();
    const changeKey = `enrolment-status:${enrolmentId}:${newStatus}:${validFrom.toISOString()}`;
    const immediate = validFrom.getTime() <= now.getTime();
    const prepared = immediate
      ? { ...await this.#prepareStatusEffect(tenantId, atDate, newStatus, activating, changeKey, validFrom, options.lastAttendanceDate ?? null), actorId, ...(options.reasonCode ? { reasonCode: options.reasonCode } : {}) }
      : null;
    const eventIds: string[] = [];
    let effectId = '';

    await withTenantContext(this.db, tenantId, async (tx) => {
      const change = await this.#change(tx, enrolmentId, tenantId, validFrom, now, {
        statusCode: newStatus,
        ...(terminal ? { actualEndDate: dateOnly(validFrom) } : {}),
        ...(reinstating ? { actualEndDate: null, lastAttendanceDate: null } : {}),
        ...optionPatch(options),
      });

      await tx.insert(enrolmentStatusTransitions).values({
        ...(options.transitionId ? { id: options.transitionId as Uuid } : {}),
        tenantId:       tenantId as Uuid,
        enrolmentId:    enrolmentId as Uuid,
        fromStatusCode: from,
        toStatusCode:   newStatus,
        reasonCode:     options.reasonCode ?? null,
        reasonText:     options.reasonText ?? null,
        effectiveAt:    validFrom,
        lastAttendanceDate: options.lastAttendanceDate ?? null,
        actorId,
        createdAt:      now,
      });

      if (activating) {
        await tx.insert(feeLiabilities).values({
          tenantId: tenantId as Uuid, enrolmentId: enrolmentId as Uuid, personId: atDate.personId as Uuid,
          academicYear: atDate.academicYearOfEntry, feeBandCode: atDate.feeBandCode ?? null, fundingSourceCode: atDate.fundingSourceCode ?? null,
          feeStatusCode: atDate.feeStatusCode ?? null, statusCode: 'generated', generatedAt: now,
        }).onConflictDoNothing();
      }

      const [effect] = await tx.insert(scheduledEffects).values({
        tenantId: tenantId as Uuid, entityType: 'enrolment', entityId: enrolmentId as Uuid, versionId: change.effectiveVersionId as Uuid,
        changeKind: 'status', changeKey, effectiveAt: validFrom,
        payload: { from, to: newStatus, activating, actorId, ...(options.reasonCode ? { reasonCode: options.reasonCode } : {}), ...(options.lastAttendanceDate ? { lastAttendanceDate: options.lastAttendanceDate } : {}) },
      }).returning({ id: scheduledEffects.id });
      effectId = effect!.id;

      if (prepared) eventIds.push(...await this.#applyInTx(tx, tenantId, effectId, prepared, now));
    });

    if (prepared) await this.#afterEffect(tenantId, prepared, eventIds);
    return transitionDecision ?? {
      entityName: 'enrolment', fieldName: 'status_code', fromStatus: from, toStatus: newStatus,
      allowedTargets: ['enrolled'], ruleSource: 'default-configuration', valueSetChecked: true,
    };
  }

  /**
   * Transfer (BP-02-006): a change of programme, mode of study or intensity,
   * effective from validFrom (ADR-037), without rewriting prior results.
   * Recorded as an enrolment_status_transition from and to the status, with
   * reason 'transfer'; its effects (the SLC change notice, delivery flows)
   * happen when it takes effect.
   */
  async changeStudyArrangement(
    enrolmentId: string,
    tenantId: string,
    change: { programmeId?: string | null; modeOfStudyCode?: string | null; studyIntensityPercent?: number | null },
    validFrom: Date,
    actorId: string,
    options: TransitionOptions = {},
  ): Promise<void> {
    const atDate = await this.#versionAt(enrolmentId, tenantId, validFrom);
    if (atDate.statusCode !== 'enrolled') {
      throw new ValidationError(`Only an enrolled student can transfer; on that date this enrolment is ${atDate.statusCode}`);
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
    const now = clockNow();
    const changeKey = `enrolment-transfer:${enrolmentId}:${validFrom.toISOString()}`;
    // The SLC is told of a change of programme, mode or intensity for a funded student (Phase 4 D-31).
    const slcNotice = atDate.slcReference ? {
      slcReference: atDate.slcReference, notificationType: change.programmeId && change.programmeId !== atDate.programmeId ? 'change-of-course' : 'change-of-mode-or-intensity',
      fromModeOfStudyCode: atDate.modeOfStudyCode, toModeOfStudyCode: change.modeOfStudyCode ?? atDate.modeOfStudyCode,
      fromStudyIntensityPercent: atDate.studyIntensityPercent, toStudyIntensityPercent: change.studyIntensityPercent ?? atDate.studyIntensityPercent,
      effectiveFrom: dateOnly(validFrom),
    } : null;
    const prepared: PreparedEffect | null = validFrom.getTime() <= now.getTime()
      ? { kind: 'arrangement', enrolmentId, personId: atDate.personId, changeKey, effectiveAt: validFrom, triggers: [], slcNotice, newStatus: null }
      : null;
    const eventIds: string[] = [];

    await withTenantContext(this.db, tenantId, async (tx) => {
      const changed = await this.#change(tx, enrolmentId, tenantId, validFrom, now, {
        ...(change.programmeId ? { programmeId: change.programmeId } : {}),
        ...(change.modeOfStudyCode ? { modeOfStudyCode: change.modeOfStudyCode } : {}),
        ...(change.studyIntensityPercent != null ? { studyIntensityPercent: change.studyIntensityPercent } : {}),
        ...optionPatch(options),
      });
      await tx.insert(enrolmentStatusTransitions).values({
        ...(options.transitionId ? { id: options.transitionId as Uuid } : {}),
        tenantId:       tenantId as Uuid,
        enrolmentId:    enrolmentId as Uuid,
        fromStatusCode: atDate.statusCode,
        toStatusCode:   atDate.statusCode,
        reasonCode:     options.reasonCode ?? 'transfer',
        reasonText:     options.reasonText ?? null,
        effectiveAt:    validFrom,
        actorId,
        createdAt:      now,
      });
      const [effect] = await tx.insert(scheduledEffects).values({
        tenantId: tenantId as Uuid, entityType: 'enrolment', entityId: enrolmentId as Uuid, versionId: changed.effectiveVersionId as Uuid,
        changeKind: 'arrangement', changeKey, effectiveAt: validFrom,
        payload: { actorId, ...(slcNotice ? { slcNotice } : {}) },
      }).returning({ id: scheduledEffects.id });
      if (prepared) eventIds.push(...await this.#applyInTx(tx, tenantId, effect!.id, prepared, now));
    });

    if (prepared) await this.#afterEffect(tenantId, prepared, eventIds);
  }

  /**
   * Records an approved fee-status reassessment (D-18), effective now, as a
   * new enrolment version. It patches through any pending later versions.
   * Called only by the governed reassessment, never directly.
   */
  async setFeeStatus(tenantId: string, enrolmentId: string, feeStatusCode: string, actorId: string): Promise<void> {
    const now = clockNow();
    await withTenantContext(this.db, tenantId, (tx) => this.#change(tx, enrolmentId, tenantId, now, now, { feeStatusCode }));
    void actorId;
  }

  /**
   * Recorded changes not yet in effect (ADR-037 item 2): each version that
   * starts after now, with what changes and its scheduled effect, so screens
   * can say "from 1 January: intermitting".
   */
  async pendingChanges(enrolmentId: string, tenantId: string): Promise<PendingEnrolmentChangeDto[]> {
    return withTenantContext(this.db, tenantId, async (tx) => {
      const rows = await tx.select().from(enrolments).where(and(
        eq(enrolments.id, enrolmentId as Uuid), eq(enrolments.tenantId, tenantId as Uuid), enrolmentPending(clockNow()),
      )).orderBy(enrolments.validFrom);
      if (rows.length === 0) return [];
      const effects = await tx.select().from(scheduledEffects).where(and(
        eq(scheduledEffects.tenantId, tenantId as Uuid), eq(scheduledEffects.entityType, 'enrolment'), eq(scheduledEffects.entityId, enrolmentId as Uuid),
        isNull(scheduledEffects.appliedAt), isNull(scheduledEffects.cancelledAt),
      ));
      const [before] = await tx.select().from(enrolments).where(and(eq(enrolments.id, enrolmentId as Uuid), enrolmentCurrent(clockNow()))).limit(1);
      let previous = before ?? null;
      return rows.map((row) => {
        const changes: Record<string, { from: unknown; to: unknown }> = {};
        for (const field of ENROLMENT_ORDERED_FIELDS) {
          if (previous && previous[field] !== row[field]) changes[field] = { from: previous[field], to: row[field] };
        }
        if (previous && previous.feeStatusCode !== row.feeStatusCode) changes['feeStatusCode'] = { from: previous.feeStatusCode, to: row.feeStatusCode };
        previous = row;
        const effect = effects.find((e) => e.effectiveAt.getTime() === row.validFrom.getTime());
        return {
          effectiveFrom: row.validFrom, statusCode: row.statusCode, programmeId: row.programmeId, modeOfStudyCode: row.modeOfStudyCode,
          studyIntensityPercent: row.studyIntensityPercent, changes, recordedAt: row.recordedAt,
          changeKind: effect?.changeKind ?? null, scheduledEffectId: effect?.id ?? null,
        };
      });
    });
  }

  /**
   * Rescind a pending future-dated change before its effective date (ADR-037
   * item 6): the versions merge back in valid time (both beliefs stay in
   * transaction time), and its scheduled effect is cancelled. After the date
   * it is an ordinary new change. A later pending change to the same fields
   * must be rescinded first.
   */
  async rescindPendingChange(tenantId: string, enrolmentId: string, effectiveFrom: Date, actorId: string, reason: string): Promise<void> {
    const now = clockNow();
    if (effectiveFrom.getTime() <= now.getTime()) {
      throw new ConflictError('This change has already taken effect: record a new change instead of rescinding it');
    }
    if (!reason.trim()) throw new ValidationError('A reason is needed to rescind a change');
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [effect] = await tx.select().from(scheduledEffects).where(and(
        eq(scheduledEffects.tenantId, tenantId as Uuid), eq(scheduledEffects.entityType, 'enrolment'), eq(scheduledEffects.entityId, enrolmentId as Uuid),
        eq(scheduledEffects.effectiveAt, effectiveFrom), isNull(scheduledEffects.appliedAt), isNull(scheduledEffects.cancelledAt),
      )).for('update').limit(1);
      if (!effect) throw new NotFoundError('Pending enrolment change', `${enrolmentId}@${effectiveFrom.toISOString()}`);
      const versions = await tx.select().from(enrolments).where(and(
        eq(enrolments.id, enrolmentId as Uuid), eq(enrolments.tenantId, tenantId as Uuid), enrolmentRecordedVersions(),
      )).orderBy(enrolments.validFrom);
      const prior = versions.find((v) => v.validTo?.getTime() === effectiveFrom.getTime());
      const pending = versions.find((v) => v.validFrom.getTime() === effectiveFrom.getTime());
      if (!prior || !pending) throw new ConflictError('There is no recorded change taking effect on that date');
      const fields = [...ENROLMENT_ORDERED_FIELDS, 'actualEndDate', 'lastAttendanceDate', 'expectedEndDate'] as const;
      const later = versions.find((v) => v.validFrom > effectiveFrom && fields.some((f) => v[f] !== pending[f]));
      if (later) throw new ConflictError(`A later change is recorded from ${dateOnly(later.validFrom)}: rescind it first`);
      const restore = Object.fromEntries(fields.map((f) => [f, prior[f]])) as Partial<typeof enrolments.$inferSelect>;
      await bitemporalChange(tx, enrolments, { id: enrolmentId, tenantId, effectiveFrom, patch: restore, now, coalesce: true });
      await tx.update(scheduledEffects).set({ cancelledAt: now, cancelledBy: actorId, cancelReason: reason })
        .where(eq(scheduledEffects.id, effect.id));
      await tx.insert(enrolmentStatusTransitions).values({
        tenantId: tenantId as Uuid, enrolmentId: enrolmentId as Uuid,
        fromStatusCode: pending.statusCode, toStatusCode: prior.statusCode,
        reasonCode: 'rescinded', reasonText: reason, effectiveAt: effectiveFrom, actorId, createdAt: now,
      });
    });
  }

  /**
   * The scheduled-effect sweep for enrolments (ADR-037 item 5): applies every
   * effect whose change has taken effect and that is neither applied nor
   * cancelled. Each is applied in its own transaction under a row lock, so
   * several workers never apply one twice.
   */
  async applyDueEffects(tenantId: string, limit = 50): Promise<number> {
    const due = await withTenantContext(this.db, tenantId, (tx) => tx.select({ id: scheduledEffects.id }).from(scheduledEffects).where(and(
      eq(scheduledEffects.tenantId, tenantId as Uuid), eq(scheduledEffects.entityType, 'enrolment'),
      isNull(scheduledEffects.appliedAt), isNull(scheduledEffects.cancelledAt), lte(scheduledEffects.effectiveAt, clockNow()),
    )).orderBy(scheduledEffects.effectiveAt).limit(limit));
    let applied = 0;
    for (const { id } of due) {
      try {
        if (await this.applyEffect(tenantId, id)) applied += 1;
      } catch (error) {
        await withTenantContext(this.db, tenantId, (tx) => tx.update(scheduledEffects).set({
          attempts: sql`${scheduledEffects.attempts} + 1`, lastError: error instanceof Error ? error.message : String(error),
        }).where(eq(scheduledEffects.id, id)));
      }
    }
    return applied;
  }

  /** Applies one due scheduled effect; false if it is not due, already applied, cancelled, or held by another worker. */
  async applyEffect(tenantId: string, effectId: string): Promise<boolean> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.select().from(scheduledEffects)
      .where(and(eq(scheduledEffects.id, effectId as Uuid), eq(scheduledEffects.tenantId, tenantId as Uuid))).limit(1));
    if (!row || row.appliedAt || row.cancelledAt || row.effectiveAt.getTime() > clockNow().getTime()) return false;
    const payload = row.payload as { from?: string; to?: string; activating?: boolean; slcNotice?: Record<string, unknown>; actorId?: string; reasonCode?: string; lastAttendanceDate?: string };
    let prepared: PreparedEffect;
    if (row.changeKind === 'status') {
      const before = await this.#versionAt(row.entityId, tenantId, new Date(row.effectiveAt.getTime() - 1));
      prepared = {
        ...await this.#prepareStatusEffect(tenantId, before, payload.to as EnrolmentStatusCode, payload.activating === true, row.changeKey, row.effectiveAt, payload.lastAttendanceDate ?? null),
        ...(typeof payload.actorId === 'string' ? { actorId: payload.actorId } : {}),
        ...(typeof payload.reasonCode === 'string' ? { reasonCode: payload.reasonCode } : {}),
      };
    } else {
      const at = await this.#versionAt(row.entityId, tenantId, row.effectiveAt);
      prepared = { kind: 'arrangement', enrolmentId: row.entityId, personId: at.personId, changeKey: row.changeKey, effectiveAt: row.effectiveAt, triggers: [], slcNotice: payload.slcNotice ?? null, newStatus: null };
    }
    const now = clockNow();
    let eventIds: string[] | null = null;
    await withTenantContext(this.db, tenantId, async (tx) => {
      const [locked] = await tx.execute(sql`SELECT id FROM scheduled_effect WHERE id = ${effectId}::uuid AND applied_at IS NULL AND cancelled_at IS NULL FOR UPDATE SKIP LOCKED`) as unknown as Array<{ id: string }>;
      if (!locked) return;
      eventIds = await this.#applyInTx(tx, tenantId, effectId, prepared, now);
    });
    if (eventIds === null) return false;
    await this.#afterEffect(tenantId, prepared, eventIds);
    return true;
  }

  /** The sweep's backlog, for the srs_outbox_* gauges with outbox="scheduled_effect". */
  async effectBacklog(tenantId: string): Promise<{ pending: number; oldestAgeSeconds: number }> {
    const [row] = await withTenantContext(this.db, tenantId, (tx) => tx.execute(sql`
      SELECT count(*)::int AS pending, COALESCE(EXTRACT(EPOCH FROM now() - min(effective_at)), 0)::int AS age
      FROM scheduled_effect WHERE tenant_id = ${tenantId}::uuid AND applied_at IS NULL AND cancelled_at IS NULL AND effective_at <= now()`)) as unknown as Array<{ pending: number; age: number }>;
    return { pending: row?.pending ?? 0, oldestAgeSeconds: row?.age ?? 0 };
  }

  /** The version valid at a date, or 422 when the enrolment did not exist then. */
  async #versionAt(enrolmentId: string, tenantId: string, validAt: Date): Promise<EnrolmentDto> {
    const version = await this.getEnrolment(enrolmentId, tenantId, validAt);
    if (version) return version;
    if (!(await this.getEnrolmentHistory(enrolmentId, tenantId)).length) throw new NotFoundError('Enrolment', enrolmentId);
    throw new ValidationError(`The enrolment is not recorded on ${dateOnly(validAt)}: a change cannot take effect before the record begins`);
  }

  /** bitemporalChange for enrolment, with ADR-037's ordering rule and errors. */
  async #change(tx: TenantScopedDb, enrolmentId: string, tenantId: string, validFrom: Date, now: Date, patch: Partial<typeof enrolments.$inferSelect>) {
    try {
      return await bitemporalChange(tx, enrolments, { id: enrolmentId, tenantId, effectiveFrom: validFrom, patch, now, orderedFields: [...ENROLMENT_ORDERED_FIELDS] });
    } catch (error) {
      if (error instanceof LaterChangePendingError) throw new ChangePendingError(error.field, error.pendingFrom);
      if (error instanceof EffectiveDateOutOfRangeError) throw new ValidationError(error.message);
      if (error instanceof BitemporalNotFoundError) throw new NotFoundError('Enrolment', enrolmentId);
      throw error;
    }
  }

  /** What a status change does when it takes effect, decided before its transaction (the rule evaluators read the database). */
  async #prepareStatusEffect(tenantId: string, before: EnrolmentDto, newStatus: EnrolmentStatusCode, activating: boolean, changeKey?: string, effectiveAt?: Date, lastAttendanceDate: string | null = null): Promise<PreparedEffect> {
    const activationInput: CreateEnrolmentInput = {
      personId: before.personId, modeOfStudyCode: before.modeOfStudyCode, academicYearOfEntry: before.academicYearOfEntry, startDate: before.startDate,
      ...(before.programmeId ? { programmeId: before.programmeId } : {}),
      ...(before.feeBandCode ? { feeBandCode: before.feeBandCode } : {}),
      ...(before.fundingSourceCode ? { fundingSourceCode: before.fundingSourceCode } : {}),
      // Carried so registration sends the UCAS and SLC confirmations a direct enrolment would (Phase 3 risk 2).
      ...(before.ucasPersonalId ? { ucasPersonalId: before.ucasPersonalId } : {}),
      ...(before.slcReference ? { slcReference: before.slcReference } : {}),
    };
    const at = effectiveAt ?? clockNow();
    const triggers = [
      ...(await this.triggerRules.evaluateEnrolmentStatusTransition(tenantId, { current: before, newStatus, effectiveFrom: dateOnly(at), ...(lastAttendanceDate ? { lastAttendanceDate } : {}) })),
      ...(activating ? await this.triggerRules.evaluateEnrolmentCreation(tenantId, activationInput) : []),
    ];
    return {
      kind: 'status', enrolmentId: before.enrolmentId, personId: before.personId,
      changeKey: changeKey ?? `enrolment-status:${before.enrolmentId}:${newStatus}:${at.toISOString()}`,
      effectiveAt: at, triggers, slcNotice: null, newStatus,
      from: before.statusCode, activating, activation: activating ? activationInput : null, academicYear: before.academicYearOfEntry, modeOfStudy: before.modeOfStudyCode,
    };
  }

  /** The transactional part of an effect: triggers, person status, events, and the applied stamp. */
  async #applyInTx(tx: TenantScopedDb, tenantId: string, effectId: string, effect: PreparedEffect, now: Date): Promise<string[]> {
    const eventIds: string[] = [];
    for (const trigger of effect.triggers) {
      await tx.insert(enrolmentDownstreamTriggers).values({
        tenantId: tenantId as Uuid, enrolmentId: effect.enrolmentId as Uuid, triggerTypeCode: trigger.triggerTypeCode, statusCode: 'pending', payloadSummary: trigger.payloadSummary,
      });
    }
    if (effect.slcNotice) {
      await tx.insert(enrolmentDownstreamTriggers).values({
        tenantId: tenantId as Uuid, enrolmentId: effect.enrolmentId as Uuid, triggerTypeCode: 'slc-confirmation', statusCode: 'pending', payloadSummary: effect.slcNotice,
      });
    }
    if (effect.kind === 'status') {
      await this.#updatePersonStatusFromEnrolments(effect.personId, tenantId, tx);
      // Events commit with the effect (ADR-038), in this order for the person; validAt is when the change took effect.
      if (effect.activating && effect.activation) {
        const enrolled: StudentEnrolledV1Payload = {
          personId: effect.personId, enrolmentId: effect.enrolmentId, programmeId: effect.activation.programmeId, academicYear: effect.academicYear!,
          modeOfStudy: effect.modeOfStudy!, fundingSource: effect.activation.fundingSourceCode,
        };
        eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.STUDENT_ENROLLED, partitionKey: effect.personId, correlationId: effect.actorId ?? effect.enrolmentId, dataClassification: 'personal', validAt: effect.effectiveAt, payload: enrolled as unknown as Record<string, unknown> }));
      }
      const changed: StudentStatusChangedV1Payload = {
        personId: effect.personId, enrolmentId: effect.enrolmentId, previousStatus: effect.from!, newStatus: effect.newStatus!, effectiveDate: effect.effectiveAt.toISOString(),
        ...(effect.reasonCode ? { reasonCode: effect.reasonCode } : {}),
      };
      eventIds.push(await this.events.enqueue(tx, { tenantId, type: EVENT_TYPES.STUDENT_STATUS_CHANGED, partitionKey: effect.personId, correlationId: effect.actorId ?? effect.enrolmentId, dataClassification: 'personal', validAt: effect.effectiveAt, payload: changed as unknown as Record<string, unknown> }));
    }
    await tx.update(scheduledEffects).set({ appliedAt: now, attempts: sql`${scheduledEffects.attempts} + 1`, lastError: null }).where(eq(scheduledEffects.id, effectId as Uuid));
    return eventIds;
  }

  /** After the effect commits: publish, request the delivery flows, run terminal listeners. */
  async #afterEffect(tenantId: string, effect: PreparedEffect, eventIds: string[]): Promise<void> {
    await this.events.publishNow(tenantId, eventIds);
    // A student withdrawn before registering never had delivery flows to end.
    if (this.delivery && (effect.kind !== 'status' || effect.from !== 'pre-registration' || effect.activating)) {
      await onEnrolmentChanged(this.delivery, this.db, tenantId, {
        enrolmentId: effect.enrolmentId, changeKey: effect.changeKey, effectiveFrom: effect.effectiveAt,
      });
      // BL-217 (F6): Finance recalculates the liability from each status change and transfer.
      await requestFinanceSnapshot(this.delivery, this.db, tenantId, {
        enrolmentId: effect.enrolmentId, changeKey: effect.changeKey, effectiveAt: effect.effectiveAt,
        changeKindCode: effect.kind === 'status' ? 'status-change' : 'study-arrangement-change',
        ...(effect.reasonCode ? { reasonCode: effect.reasonCode } : {}),
      });
    }
    if (effect.newStatus === 'withdrawn' || effect.newStatus === 'graduated') {
      for (const listener of this.#terminalListeners) {
        try { await listener(tenantId, effect.enrolmentId); } catch { /* the worker sweep retries */ }
      }
    }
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
          enrolmentCurrent(),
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
      lastAttendanceDate:  row.lastAttendanceDate,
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
