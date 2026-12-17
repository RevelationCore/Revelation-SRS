/**
 * AttendanceEventConsumer — NATS JetStream consumer for SRS context events.
 *
 * Connects to NATS, subscribes to the SRS_EVENTS stream with a durable push
 * consumer, and dispatches messages to the appropriate projection handler.
 * Each message is processed inside a single database transaction that also
 * records the event in the event_log table for idempotency.
 *
 * The consumer is started from main.ts after the HTTP server is ready.
 * Tests bypass this class entirely and call handlers directly.
 */

import type { DomainEventEnvelope } from '@revelation-srs/domain';
import { EVENT_TYPES } from '@revelation-srs/domain';
import type { ConsumerMessages, JetStreamClient, JetStreamManager, NatsConnection } from 'nats';
import { AckPolicy, connect, DeliverPolicy, JSONCodec, ReplayPolicy } from 'nats';
import { NATS_INBOX_PREFIX, natsConnectOptions } from '@revelation-srs/auth';
import type { Logger } from 'pino';
import { recordEventConsumed } from '@revelation-srs/telemetry/metrics';

import type { AttendanceDb, AttendanceTx } from '../db/client.js';
import { withAttendanceTenantContext } from '../db/client.js';
import { CONSUMER_GROUP, isAlreadyProcessed, markProcessed } from '../repositories/event-log-repository.js';
import {
  handleStudentEnrolled,
  handleStudentStatusChanged,
  handleModuleRegistered,
  handleModuleRegistrationWithdrawn,
  handleModuleRegistrationCompleted,
} from '../projections/context-projection.js';
import { handlePersonMerged, handlePersonUnmerged } from '../projections/person-merge.js';
import { handlePersonAnonymised } from '../projections/person-anonymised.js';
import { handleRestrictionChanged } from '../projections/restriction.js';

const STREAM_NAME   = 'SRS_EVENTS';
const CONSUMER_NAME = 'attendance-context-consumer';

/** Subjects this consumer subscribes to. */
const SUBSCRIBED_SUBJECTS = [
  EVENT_TYPES.STUDENT_ENROLLED,
  EVENT_TYPES.STUDENT_STATUS_CHANGED,
  EVENT_TYPES.ENROLMENT_MODULE_REGISTERED,
  EVENT_TYPES.ENROLMENT_MODULE_REGISTRATION_WITHDRAWN,
  EVENT_TYPES.ENROLMENT_MODULE_REGISTRATION_COMPLETED,
  // ADR-031 item 7 (BL-358).
  EVENT_TYPES.PERSON_MERGED,
  EVENT_TYPES.PERSON_UNMERGED,
  // ADR-040 1.6 (BL-597): the person's processing restrictions.
  EVENT_TYPES.PRIVACY_RESTRICTION_CHANGED,
  // BL-291: core anonymised a person; dispose of what this module holds about them.
  EVENT_TYPES.PRIVACY_PERSON_ANONYMISED,
] as const;

export class AttendanceEventConsumer {
  private nc: NatsConnection | null = null;
  private messages: ConsumerMessages | null = null;
  private readonly jc = JSONCodec<DomainEventEnvelope<unknown>>();

  constructor(
    private readonly natsUrl: string,
    private readonly db:      AttendanceDb,
    private readonly log:     Logger,
  ) {}

  async connect(): Promise<void> {
    this.nc = await connect(natsConnectOptions(this.natsUrl, process.env, { inboxPrefix: NATS_INBOX_PREFIX.attendance }));
    this.log.info({ natsUrl: this.natsUrl }, 'Attendance NATS consumer connected');
    await this.ensureConsumer(this.nc);
  }

  async start(): Promise<void> {
    if (!this.nc) throw new Error('Consumer not connected — call connect() first');

    const js: JetStreamClient = this.nc.jetstream();
    const consumer = await js.consumers.get(STREAM_NAME, CONSUMER_NAME);
    this.messages = await consumer.consume();

    this.log.info({ consumer: CONSUMER_NAME }, 'Attendance event consumer started');

    void this.processMessages();
  }

  async close(): Promise<void> {
    this.messages?.stop();
    await this.nc?.drain();
    this.nc = null;
    this.messages = null;
  }

  isConnected(): boolean {
    return this.nc !== null && !this.nc.isClosed();
  }

  // ── Message loop ────────────────────────────────────────────────────────────

  private async processMessages(): Promise<void> {
    if (!this.messages) return;

    for await (const msg of this.messages) {
      try {
        const envelope = this.jc.decode(msg.data);
        await this.dispatch(envelope, BigInt(msg.seq));
        msg.ack();
        recordEventConsumed(CONSUMER_NAME, 'ok');
      } catch (err) {
        this.log.error({ err, subject: msg.subject, seq: msg.seq }, 'Error processing event — nacking');
        msg.nak(30_000); // retry after 30 s
        recordEventConsumed(CONSUMER_NAME, 'retry');
      }
    }
  }

  // ── Dispatch ────────────────────────────────────────────────────────────────

  /**
   * Route an event envelope to its handler inside a transaction that also
   * records the event in event_log. Skips silently if the event has already
   * been processed (idempotency).
   *
   * Exported and called directly by integration tests to avoid needing NATS.
   */
  async dispatch(
    envelope: DomainEventEnvelope<unknown>,
    streamSeq?: bigint,
  ): Promise<void> {
    await withAttendanceTenantContext(this.db, envelope.tenantId, async (tx) => {
      if (await isAlreadyProcessed(tx, envelope.id, CONSUMER_GROUP)) {
        this.log.debug({ eventId: envelope.id }, 'Skipping duplicate event');
        return;
      }

      await routeToHandler(tx, envelope);

      await markProcessed(tx, {
        eventId:       envelope.id,
        subject:       envelope.type,
        tenantId:      envelope.tenantId,
        ...(streamSeq !== undefined ? { streamSeq } : {}),
        consumerGroup: CONSUMER_GROUP,
        payload:       envelope,
      });
    });
  }

  // ── Stream / consumer setup ─────────────────────────────────────────────────

  private async ensureConsumer(nc: NatsConnection): Promise<void> {
    const jsm: JetStreamManager = await nc.jetstreamManager();

    // Ensure SRS_EVENTS stream exists (created by the SRS API on startup;
    // here we just verify — the attendance module does not own the stream).
    try {
      await jsm.streams.info(STREAM_NAME);
    } catch {
      // Stream may not exist in dev before the SRS API has started once.
      this.log.warn({ stream: STREAM_NAME }, 'SRS_EVENTS stream not found — consumer not started');
      return;
    }

    // Create or re-attach a durable push consumer filtered to our subjects.
    try {
      await jsm.consumers.add(STREAM_NAME, {
        name:            CONSUMER_NAME,
        durable_name:    CONSUMER_NAME,
        filter_subjects: [...SUBSCRIBED_SUBJECTS],
        ack_policy:      AckPolicy.Explicit,
        deliver_policy:  DeliverPolicy.All,
        replay_policy:   ReplayPolicy.Instant,
      });
      this.log.info({ consumer: CONSUMER_NAME }, 'Durable consumer created');
    } catch {
      // Consumer already exists (normal on restart). Bring its filter up to
      // date, or a subject added since it was created would never arrive.
      try {
        await jsm.consumers.update(STREAM_NAME, CONSUMER_NAME, { filter_subjects: [...SUBSCRIBED_SUBJECTS] });
      } catch (err) {
        this.log.warn({ err, consumer: CONSUMER_NAME }, 'Could not update the consumer filter');
      }
      this.log.debug({ consumer: CONSUMER_NAME }, 'Consumer already exists — re-attaching');
    }
  }
}

// ── Handler router ────────────────────────────────────────────────────────────

export async function routeToHandler(
  tx:       AttendanceTx,
  envelope: DomainEventEnvelope<unknown>,
): Promise<void> {
  /* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument */
  switch (envelope.type) {
    case EVENT_TYPES.STUDENT_ENROLLED:
      return handleStudentEnrolled(tx, envelope as DomainEventEnvelope<any>);
    case EVENT_TYPES.STUDENT_STATUS_CHANGED:
      return handleStudentStatusChanged(tx, envelope as DomainEventEnvelope<any>);
    case EVENT_TYPES.ENROLMENT_MODULE_REGISTERED:
      return handleModuleRegistered(tx, envelope as DomainEventEnvelope<any>);
    case EVENT_TYPES.ENROLMENT_MODULE_REGISTRATION_WITHDRAWN:
      return handleModuleRegistrationWithdrawn(tx, envelope as DomainEventEnvelope<any>);
    case EVENT_TYPES.ENROLMENT_MODULE_REGISTRATION_COMPLETED:
      return handleModuleRegistrationCompleted(tx, envelope as DomainEventEnvelope<any>);
    case EVENT_TYPES.PERSON_MERGED:
      await handlePersonMerged(tx, envelope as DomainEventEnvelope<any>);
      return;
    case EVENT_TYPES.PERSON_UNMERGED:
      await handlePersonUnmerged(tx, envelope as DomainEventEnvelope<any>);
      return;
    case EVENT_TYPES.PRIVACY_RESTRICTION_CHANGED:
      return handleRestrictionChanged(tx, envelope as DomainEventEnvelope<any>);
    case EVENT_TYPES.PRIVACY_PERSON_ANONYMISED:
      await handlePersonAnonymised(tx, envelope as DomainEventEnvelope<any>);
      return;
    default:
      // Unknown subject — silently skip; event_log records it for observability.
      break;
  }
}
