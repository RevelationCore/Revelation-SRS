import { randomUUID } from 'node:crypto';

import { and, asc, desc, eq, gte, isNull, lte } from 'drizzle-orm';

import type { AttendanceDb } from '../db/client.js';
import { withAttendanceTenantContext } from '../db/client.js';
import {
  engagementObservationRevisions,
  engagementObservations,
  expectedEngagementEvents,
} from '../db/schema/index.js';
import { findPersonIdByEnrolmentId } from '../repositories/projection-repository.js';
import type { ValueSetClient } from '../srs/srs-value-set-client.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export class NotFoundError extends Error {
  readonly statusCode = 404;
}
export class ValidationError extends Error {
  readonly statusCode = 422;
  constructor(message: string, public readonly details?: unknown) { super(message); }
}
export class ConflictError extends Error {
  readonly statusCode = 409;
}
/** A person barred from an action by separation of duties (403). */
export class SeparationOfDutiesError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'separation-of-duties';
  }
}
/**
 * A rule run about a student whose processing is paused is held (ADR-040
 * 4.4): nothing is calculated until the restriction is lifted or its family
 * released, and it runs again at its next run.
 */
export class CalculationHeldError extends Error {
  readonly statusCode = 409;
  constructor(what: string) {
    super(`${what} is held: processing of this student's data is restricted`);
    this.name = 'calculation-held';
  }
}

export interface CreateExpectedEventInput {
  personId: string;
  enrolmentId: string;
  moduleRegistrationId?: string;
  activityTypeCode: string;
  activityReference?: string;
  eventModeCode: string;
  scheduledFrom: string;
  scheduledTo?: string;
  locationReference?: string;
  sourceSystemCode: string;
  sourceEventId: string;
  sourceVersion: string;
}

export interface RecordObservationInput {
  sourceSystemCode: string;
  sourceEventId: string;
  sourceVersion: string;
  captureMethodCode: string;
  outcomeCode: string;
  dataQualityCode?: string;
  eventTime: string;
  receivedAt?: string;
  deviceReference?: string;
  operationalReference?: string;
}

export interface CorrectObservationInput {
  sourceVersion: string;
  outcomeCode: string;
  dataQualityCode: string;
  eventTime?: string;
  correctionReasonCode: string;
  correctionReason?: string;
  disputed?: boolean;
}

export interface EngagementEventDto {
  expectedEventId: string;
  personId: string;
  enrolmentId: string;
  moduleRegistrationId: string | null;
  activityTypeCode: string;
  activityReference: string | null;
  eventModeCode: string;
  scheduledFrom: Date;
  scheduledTo: Date | null;
  locationReference: string | null;
  sourceSystemCode: string;
  sourceEventId: string;
  sourceVersion: string;
  statusCode: string;
  validFrom: Date;
  validTo: Date | null;
  recordedAt: Date;
}

export interface EngagementObservationDto {
  observationId: string;
  observationVersionId: string;
  expectedEventId: string | null;
  personId: string;
  enrolmentId: string;
  sourceSystemCode: string;
  sourceEventId: string;
  sourceVersion: string;
  captureMethodCode: string;
  outcomeCode: string;
  dataQualityCode: string;
  eventTime: Date;
  receivedAt: Date;
  deviceReference: string | null;
  operationalReference: string | null;
  actorId: string;
  recordedAt: Date;
}

/**
 * A local, module-internal notification — NOT a published SRS_EVENTS
 * envelope (this module never publishes onto that stream; core is the sole
 * publisher). Useful for local logging/observability hooks. Callers that
 * want core to know about a state change use an SrsEngagementOutcomeClient
 * instead.
 */
export interface LocalEngagementEvent {
  id: string;
  type: string;
  tenantId: string;
  correlationId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export type LocalEventSink = (event: LocalEngagementEvent) => void;

export class EngagementService {
  constructor(
    private readonly db: AttendanceDb,
    private readonly valueSets: ValueSetClient,
    private readonly onEvent: LocalEventSink = () => {},
  ) {}

  async createExpectedEvent(
    tenantId: string,
    input: CreateExpectedEventInput,
    actorId: string,
    correlationId: string,
    authToken: string,
  ): Promise<{ expectedEventId: string; created: boolean }> {
    const scheduledFrom = this.#date(input.scheduledFrom, 'scheduledFrom');
    const scheduledTo = input.scheduledTo ? this.#date(input.scheduledTo, 'scheduledTo') : null;
    if (scheduledTo && scheduledTo <= scheduledFrom) {
      throw new ValidationError('scheduledTo must be after scheduledFrom', [
        { field: 'scheduledTo', message: 'must be after scheduledFrom' },
      ]);
    }
    await this.#ensureEnrolment(input.enrolmentId, input.personId, tenantId);
    await Promise.all([
      this.#validateCode('expected_engagement_event', 'activity_type_code', input.activityTypeCode, tenantId, authToken, scheduledFrom),
      this.#validateCode('expected_engagement_event', 'event_mode_code', input.eventModeCode, tenantId, authToken, scheduledFrom),
    ]);

    const existing = await withAttendanceTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ id: expectedEngagementEvents.id })
        .from(expectedEngagementEvents)
        .where(and(
          eq(expectedEngagementEvents.tenantId, tenantId as Uuid),
          eq(expectedEngagementEvents.sourceSystemCode, input.sourceSystemCode),
          eq(expectedEngagementEvents.sourceEventId, input.sourceEventId),
          eq(expectedEngagementEvents.sourceVersion, input.sourceVersion),
        ))
        .limit(1),
    );
    if (existing[0]) return { expectedEventId: existing[0].id, created: false };

    const expectedEventId = randomUUID();
    const now = new Date();
    try {
      await withAttendanceTenantContext(this.db, tenantId, async (tx) => {
        await tx.insert(expectedEngagementEvents).values({
          versionId: randomUUID(),
          id: expectedEventId,
          tenantId: tenantId as Uuid,
          personId: input.personId as Uuid,
          enrolmentId: input.enrolmentId as Uuid,
          moduleRegistrationId: input.moduleRegistrationId ? input.moduleRegistrationId as Uuid : null,
          activityTypeCode: input.activityTypeCode,
          activityReference: input.activityReference ?? null,
          eventModeCode: input.eventModeCode,
          scheduledFrom,
          scheduledTo,
          locationReference: input.locationReference ?? null,
          sourceSystemCode: input.sourceSystemCode,
          sourceEventId: input.sourceEventId,
          sourceVersion: input.sourceVersion,
          statusCode: 'expected',
          actorId,
          validFrom: scheduledFrom,
          validTo: scheduledTo,
          recordedAt: now,
          recordedUntil: null,
        });
      });
    } catch (error) {
      this.#rethrowUnique(error, 'Expected event source version already exists');
    }

    this.onEvent({
      id: randomUUID(),
      type: 'attendance.expected-event.created',
      tenantId,
      correlationId,
      occurredAt: now.toISOString(),
      payload: { expectedEventId, personId: input.personId, enrolmentId: input.enrolmentId },
    });
    return { expectedEventId, created: true };
  }

  async listExpectedEvents(
    tenantId: string,
    filter: {
      personId?: string;
      enrolmentId?: string;
      statusCode?: string;
      scheduledFrom?: string;
      scheduledTo?: string;
    },
  ): Promise<EngagementEventDto[]> {
    const from = filter.scheduledFrom ? this.#date(filter.scheduledFrom, 'scheduledFrom') : undefined;
    const to = filter.scheduledTo ? this.#date(filter.scheduledTo, 'scheduledTo') : undefined;
    return withAttendanceTenantContext(this.db, tenantId, async (tx) => {
      const rows = await tx.select()
        .from(expectedEngagementEvents)
        .where(and(
          eq(expectedEngagementEvents.tenantId, tenantId as Uuid),
          isNull(expectedEngagementEvents.recordedUntil),
          filter.personId ? eq(expectedEngagementEvents.personId, filter.personId as Uuid) : undefined,
          filter.enrolmentId ? eq(expectedEngagementEvents.enrolmentId, filter.enrolmentId as Uuid) : undefined,
          filter.statusCode ? eq(expectedEngagementEvents.statusCode, filter.statusCode) : undefined,
          from ? gte(expectedEngagementEvents.scheduledFrom, from) : undefined,
          to ? lte(expectedEngagementEvents.scheduledFrom, to) : undefined,
        ))
        .orderBy(asc(expectedEngagementEvents.scheduledFrom));
      return rows.map((row) => this.#eventDto(row));
    });
  }

  async recordObservation(
    expectedEventId: string,
    tenantId: string,
    input: RecordObservationInput,
    idempotencyKey: string,
    actorId: string,
    correlationId: string,
    authToken: string,
  ): Promise<{ observationId: string; created: boolean }> {
    if (!idempotencyKey.trim()) throw new ValidationError('Idempotency-Key header is required');
    const event = await this.#getExpectedEvent(expectedEventId, tenantId);
    const eventTime = this.#date(input.eventTime, 'eventTime');
    const receivedAt = input.receivedAt ? this.#date(input.receivedAt, 'receivedAt') : new Date();
    await Promise.all([
      this.#validateCode('engagement_observation', 'capture_method_code', input.captureMethodCode, tenantId, authToken, eventTime),
      this.#validateCode('engagement_observation', 'outcome_code', input.outcomeCode, tenantId, authToken, eventTime),
      this.#validateCode('engagement_observation', 'data_quality_code', input.dataQualityCode ?? 'valid', tenantId, authToken, eventTime),
    ]);

    const existing = await withAttendanceTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ id: engagementObservations.id })
        .from(engagementObservations)
        .where(and(
          eq(engagementObservations.tenantId, tenantId as Uuid),
          eq(engagementObservations.sourceSystemCode, input.sourceSystemCode),
          eq(engagementObservations.idempotencyKey, idempotencyKey),
        ))
        .limit(1),
    );
    if (existing[0]) return { observationId: existing[0].id, created: false };

    const observationId = randomUUID();
    const versionId = randomUUID();
    const dataQualityCode = input.dataQualityCode ?? 'valid';
    try {
      await withAttendanceTenantContext(this.db, tenantId, async (tx) => {
        await tx.insert(engagementObservations).values({
          versionId,
          id: observationId,
          tenantId: tenantId as Uuid,
          expectedEventId: expectedEventId as Uuid,
          personId: event.personId as Uuid,
          enrolmentId: event.enrolmentId as Uuid,
          sourceSystemCode: input.sourceSystemCode,
          sourceEventId: input.sourceEventId,
          sourceVersion: input.sourceVersion,
          idempotencyKey,
          captureMethodCode: input.captureMethodCode,
          outcomeCode: input.outcomeCode,
          dataQualityCode,
          eventTime,
          receivedAt,
          deviceReference: input.deviceReference ?? null,
          operationalReference: input.operationalReference ?? null,
          actorId,
          validFrom: eventTime,
          validTo: null,
          recordedAt: new Date(),
          recordedUntil: null,
        });
      });
    } catch (error) {
      this.#rethrowUnique(error, 'Observation source version or idempotency key already exists');
    }

    this.onEvent({
      id: randomUUID(),
      type: 'attendance.observation.recorded',
      tenantId,
      correlationId,
      occurredAt: new Date().toISOString(),
      payload: { observationId, personId: event.personId, enrolmentId: event.enrolmentId, outcomeCode: input.outcomeCode },
    });
    return { observationId, created: true };
  }

  async correctObservation(
    observationId: string,
    tenantId: string,
    input: CorrectObservationInput,
    idempotencyKey: string,
    actorId: string,
    correlationId: string,
    authToken: string,
  ): Promise<{ observationId: string; observationVersionId: string; created: boolean }> {
    if (!idempotencyKey.trim()) throw new ValidationError('Idempotency-Key header is required');
    const current = await this.#getObservation(observationId, tenantId);
    const eventTime = input.eventTime ? this.#date(input.eventTime, 'eventTime') : current.eventTime;
    await Promise.all([
      this.#validateCode('engagement_observation', 'outcome_code', input.outcomeCode, tenantId, authToken, eventTime),
      this.#validateCode('engagement_observation', 'data_quality_code', input.dataQualityCode, tenantId, authToken, eventTime),
    ]);

    const duplicate = await withAttendanceTenantContext(this.db, tenantId, async (tx) =>
      tx.select({ versionId: engagementObservations.versionId })
        .from(engagementObservations)
        .where(and(
          eq(engagementObservations.tenantId, tenantId as Uuid),
          eq(engagementObservations.sourceSystemCode, current.sourceSystemCode),
          eq(engagementObservations.idempotencyKey, idempotencyKey),
        ))
        .limit(1),
    );
    if (duplicate[0]) {
      return { observationId, observationVersionId: duplicate[0].versionId, created: false };
    }

    const replacementVersionId = randomUUID();
    const now = new Date();
    try {
      await withAttendanceTenantContext(this.db, tenantId, async (tx) => {
        const closed = await tx.update(engagementObservations)
          .set({ recordedUntil: now })
          .where(and(
            eq(engagementObservations.tenantId, tenantId as Uuid),
            eq(engagementObservations.id, observationId as Uuid),
            isNull(engagementObservations.recordedUntil),
          ))
          .returning({ versionId: engagementObservations.versionId });
        if (!closed[0]) throw new ConflictError('Observation was corrected concurrently');

        await tx.insert(engagementObservations).values({
          versionId: replacementVersionId,
          id: observationId as Uuid,
          tenantId: tenantId as Uuid,
          expectedEventId: current.expectedEventId ? current.expectedEventId as Uuid : null,
          personId: current.personId as Uuid,
          enrolmentId: current.enrolmentId as Uuid,
          sourceSystemCode: current.sourceSystemCode,
          sourceEventId: current.sourceEventId,
          sourceVersion: input.sourceVersion,
          idempotencyKey,
          captureMethodCode: current.captureMethodCode,
          outcomeCode: input.outcomeCode,
          dataQualityCode: input.dataQualityCode,
          eventTime,
          receivedAt: now,
          deviceReference: current.deviceReference,
          operationalReference: current.operationalReference,
          actorId,
          validFrom: eventTime,
          validTo: null,
          recordedAt: now,
          recordedUntil: null,
        });
        await tx.insert(engagementObservationRevisions).values({
          id: randomUUID(),
          tenantId: tenantId as Uuid,
          observationId: observationId as Uuid,
          supersededVersionId: current.observationVersionId as Uuid,
          replacementVersionId,
          correctionReasonCode: input.correctionReasonCode,
          correctionReason: input.correctionReason ?? null,
          disputed: input.disputed ?? false,
          authorisedBy: actorId,
          recordedAt: now,
          correlationId: this.#uuidOrNull(correlationId),
        });
      });
    } catch (error) {
      if (error instanceof ConflictError) throw error;
      this.#rethrowUnique(error, 'Correction source version or idempotency key already exists');
    }

    this.onEvent({
      id: randomUUID(),
      type: 'attendance.observation.corrected',
      tenantId,
      correlationId,
      occurredAt: now.toISOString(),
      payload: { observationId, supersededVersionId: current.observationVersionId, replacementVersionId },
    });
    return { observationId, observationVersionId: replacementVersionId, created: true };
  }

  async getStudentTimeline(
    personId: string,
    tenantId: string,
    filter: { from?: string; to?: string },
  ): Promise<{ events: EngagementEventDto[]; observations: EngagementObservationDto[] }> {
    const from = filter.from ? this.#date(filter.from, 'from') : undefined;
    const to = filter.to ? this.#date(filter.to, 'to') : undefined;
    return withAttendanceTenantContext(this.db, tenantId, async (tx) => {
      const [events, observations] = await Promise.all([
        tx.select().from(expectedEngagementEvents).where(and(
          eq(expectedEngagementEvents.tenantId, tenantId as Uuid),
          eq(expectedEngagementEvents.personId, personId as Uuid),
          isNull(expectedEngagementEvents.recordedUntil),
          from ? gte(expectedEngagementEvents.scheduledFrom, from) : undefined,
          to ? lte(expectedEngagementEvents.scheduledFrom, to) : undefined,
        )).orderBy(asc(expectedEngagementEvents.scheduledFrom)),
        tx.select().from(engagementObservations).where(and(
          eq(engagementObservations.tenantId, tenantId as Uuid),
          eq(engagementObservations.personId, personId as Uuid),
          isNull(engagementObservations.recordedUntil),
          from ? gte(engagementObservations.eventTime, from) : undefined,
          to ? lte(engagementObservations.eventTime, to) : undefined,
        )).orderBy(desc(engagementObservations.eventTime)),
      ]);
      return {
        events: events.map((row) => this.#eventDto(row)),
        observations: observations.map((row) => this.#observationDto(row)),
      };
    });
  }

  async #getExpectedEvent(expectedEventId: string, tenantId: string): Promise<EngagementEventDto> {
    const rows = await withAttendanceTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(expectedEngagementEvents).where(and(
        eq(expectedEngagementEvents.tenantId, tenantId as Uuid),
        eq(expectedEngagementEvents.id, expectedEventId as Uuid),
        isNull(expectedEngagementEvents.recordedUntil),
      )).limit(1),
    );
    if (!rows[0]) throw new NotFoundError(`Expected engagement event ${expectedEventId} not found`);
    return this.#eventDto(rows[0]);
  }

  async #getObservation(observationId: string, tenantId: string): Promise<EngagementObservationDto> {
    const rows = await withAttendanceTenantContext(this.db, tenantId, async (tx) =>
      tx.select().from(engagementObservations).where(and(
        eq(engagementObservations.tenantId, tenantId as Uuid),
        eq(engagementObservations.id, observationId as Uuid),
        isNull(engagementObservations.recordedUntil),
      )).limit(1),
    );
    if (!rows[0]) throw new NotFoundError(`Engagement observation ${observationId} not found`);
    return this.#observationDto(rows[0]);
  }

  async #ensureEnrolment(enrolmentId: string, personId: string, tenantId: string): Promise<void> {
    const resolvedPersonId = await withAttendanceTenantContext(this.db, tenantId, (tx) =>
      findPersonIdByEnrolmentId(tx, tenantId, enrolmentId),
    );
    if (!resolvedPersonId || resolvedPersonId !== personId) {
      throw new NotFoundError(`Enrolment ${enrolmentId} not found`);
    }
  }

  async #validateCode(
    entityName: string,
    fieldName: string,
    value: string,
    tenantId: string,
    authToken: string,
    at: Date,
  ): Promise<void> {
    const valid = await this.valueSets.validateFieldValue(entityName, fieldName, value, tenantId, authToken, at);
    if (valid === false) {
      throw new ValidationError(`Invalid ${fieldName}: '${value}'`, [
        { field: fieldName, message: 'must be an active configured value' },
      ]);
    }
  }

  #date(value: string, field: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) {
      throw new ValidationError(`Invalid ${field}`, [{ field, message: 'must be an ISO 8601 date-time' }]);
    }
    return date;
  }

  #eventDto(row: typeof expectedEngagementEvents.$inferSelect): EngagementEventDto {
    return {
      expectedEventId: row.id,
      personId: row.personId,
      enrolmentId: row.enrolmentId,
      moduleRegistrationId: row.moduleRegistrationId,
      activityTypeCode: row.activityTypeCode,
      activityReference: row.activityReference,
      eventModeCode: row.eventModeCode,
      scheduledFrom: row.scheduledFrom,
      scheduledTo: row.scheduledTo,
      locationReference: row.locationReference,
      sourceSystemCode: row.sourceSystemCode,
      sourceEventId: row.sourceEventId,
      sourceVersion: row.sourceVersion,
      statusCode: row.statusCode,
      validFrom: row.validFrom,
      validTo: row.validTo,
      recordedAt: row.recordedAt,
    };
  }

  #observationDto(row: typeof engagementObservations.$inferSelect): EngagementObservationDto {
    return {
      observationId: row.id,
      observationVersionId: row.versionId,
      expectedEventId: row.expectedEventId,
      personId: row.personId,
      enrolmentId: row.enrolmentId,
      sourceSystemCode: row.sourceSystemCode,
      sourceEventId: row.sourceEventId,
      sourceVersion: row.sourceVersion,
      captureMethodCode: row.captureMethodCode,
      outcomeCode: row.outcomeCode,
      dataQualityCode: row.dataQualityCode,
      eventTime: row.eventTime,
      receivedAt: row.receivedAt,
      deviceReference: row.deviceReference,
      operationalReference: row.operationalReference,
      actorId: row.actorId,
      recordedAt: row.recordedAt,
    };
  }

  #rethrowUnique(error: unknown, message: string): never {
    // drizzle-orm wraps driver errors (DrizzleQueryError); the Postgres error is its cause.
    for (let e: unknown = error; typeof e === 'object' && e !== null; e = (e as { cause?: unknown }).cause) {
      if ('code' in e && e.code === '23505') throw new ConflictError(message);
    }
    throw error;
  }

  #uuidOrNull(value: string): Uuid | null {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
      ? value as Uuid
      : null;
  }
}
