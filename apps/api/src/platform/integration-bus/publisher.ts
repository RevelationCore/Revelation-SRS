import { randomUUID } from 'node:crypto';

import { context, propagation } from '@opentelemetry/api';
import type { DomainEventEnvelope, DataClassification } from '@revelation-srs/domain';
import type { JetStreamClient, NatsConnection, MsgHdrs, StreamConfig } from 'nats';
import { connect, JSONCodec, headers as natsHeaders, nanos, StorageType } from 'nats';
import { NATS_INBOX_PREFIX, natsConnectOptions } from '@revelation-srs/auth';
import { recordEventPublished } from '@revelation-srs/telemetry/metrics';

import { clockNow } from '../clock.js';

export interface PublishOptions {
  /** Overrides valid time when the event represents a backdated fact. */
  validAt?: Date;
  /** The event that caused this one; omit for commands/user actions. */
  causationId?: string;
  /** Stable event ID (e.g. an outbox row ID) so redelivery can be de-duplicated. */
  eventId?: string;
  /** When the fact occurred, if earlier than publication (outbox relay). */
  occurredAt?: Date;
  /**
   * Extra final subject token for events addressed to one consumer, e.g. the
   * target system of an adjustment distribution instruction: the message goes
   * to `${type}.${subjectSuffix}` so each consumer can subscribe to (and be
   * authorised for) only its own. The envelope type is unchanged.
   */
  subjectSuffix?: string;
  /** The ordering key, and this event's place in its order (ADR-038; event outbox relay). */
  partitionKey?: string;
  sequence?: number;
}

/** A publish waits at most this long for the stream's acknowledgement (P-09; ADR-038 decision 4). */
export const DEFAULT_PUBLISH_TIMEOUT_MS = 5000;

const SUBJECT_TOKEN = /^[a-z0-9][a-z0-9-]*$/;

export const EVENT_STREAM = 'SRS_EVENTS';
/**
 * JetStream drops a message whose Nats-Msg-Id it saw within this window. It
 * is longer than the relay's 5-minute backoff cap, so a republish after a
 * crash between publish and stamp is dropped (ADR-038 decision 6).
 */
export const EVENT_STREAM_DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
export const DEFAULT_EVENT_STREAM_MAX_AGE_DAYS = 30;

export interface IntegrationBusOptions {
  /** A relay publishes while holding row locks, so a hung broker must not hold them long. */
  publishTimeoutMs?: number;
  /** How long the stream keeps an event (EVENT_STREAM_MAX_AGE_DAYS). */
  streamMaxAgeDays?: number;
}

/** The SRS_EVENTS stream's settings, set explicitly rather than taken from server defaults (ADR-038, BL-573). */
export function eventStreamConfig(maxAgeDays: number = DEFAULT_EVENT_STREAM_MAX_AGE_DAYS): Partial<StreamConfig> & { name: string; subjects: string[] } {
  return {
    name:             EVENT_STREAM,
    subjects:         ['srs.>'],
    storage:          StorageType.File,
    duplicate_window: nanos(EVENT_STREAM_DUPLICATE_WINDOW_MS),
    max_age:          nanos(maxAgeDays * 24 * 60 * 60 * 1000),
  };
}

/**
 * Publishes domain events to NATS JetStream using the standard envelope.
 *
 * See docs/architecture/domain-events.md for the full event taxonomy.
 * See docs/architecture/integration-layer.md for stream topology.
 */
export class IntegrationBusPublisher {
  private nc: NatsConnection | null = null;
  private js: JetStreamClient | null = null;
  private readonly jc = JSONCodec<DomainEventEnvelope<unknown>>();

  private readonly publishTimeoutMs: number;
  private readonly streamMaxAgeDays: number;

  constructor(
    private readonly natsUrl: string,
    options: IntegrationBusOptions = {},
  ) {
    this.publishTimeoutMs = options.publishTimeoutMs ?? DEFAULT_PUBLISH_TIMEOUT_MS;
    this.streamMaxAgeDays = options.streamMaxAgeDays ?? DEFAULT_EVENT_STREAM_MAX_AGE_DAYS;
    if (!Number.isInteger(this.streamMaxAgeDays) || this.streamMaxAgeDays < 1) {
      throw new Error(`EVENT_STREAM_MAX_AGE_DAYS must be a whole number of days, at least 1 (got ${String(options.streamMaxAgeDays)})`);
    }
  }

  async connect(): Promise<void> {
    this.nc = await connect(natsConnectOptions(this.natsUrl, process.env, { inboxPrefix: NATS_INBOX_PREFIX.core }));
    this.js = this.nc.jetstream();
    await this.ensureStream();
  }

  /**
   * Creates SRS_EVENTS with explicit settings, or brings an existing stream's
   * duplicate window and maximum age into line. Storage cannot be changed on
   * an existing stream; a stream created with server defaults already uses
   * file storage.
   */
  private async ensureStream(): Promise<void> {
    const jsm = await this.nc!.jetstreamManager();
    const wanted = eventStreamConfig(this.streamMaxAgeDays);
    let existing;
    try {
      existing = await jsm.streams.info(EVENT_STREAM);
    } catch {
      await jsm.streams.add(wanted);
      return;
    }
    const { config } = existing;
    if (config.duplicate_window !== wanted.duplicate_window || config.max_age !== wanted.max_age) {
      await jsm.streams.update(EVENT_STREAM, { ...config, duplicate_window: wanted.duplicate_window!, max_age: wanted.max_age! });
    }
  }

  async close(): Promise<void> {
    await this.nc?.drain();
    this.nc = null;
    this.js = null;
  }

  isConnected(): boolean {
    return this.nc !== null && !this.nc.isClosed();
  }

  async publish<TPayload>(
    type:               string,
    version:            string,
    tenantId:           string,
    correlationId:      string,
    dataClassification: DataClassification,
    payload:            TPayload,
    options:            PublishOptions = {},
  ): Promise<void> {
    if (options.subjectSuffix !== undefined && !SUBJECT_TOKEN.test(options.subjectSuffix)) {
      throw new Error(`Invalid subject suffix '${options.subjectSuffix}'`);
    }
    if (!this.js) {
      recordEventPublished(type, 'error');
      throw new Error('IntegrationBusPublisher is not connected');
    }
    const subject = options.subjectSuffix ? `${type}.${options.subjectSuffix}` : type;

    const now = clockNow().toISOString();
    const envelope: DomainEventEnvelope<TPayload> = {
      id:                 options.eventId ?? randomUUID(),
      type,
      version,
      schemaRef:          `https://srs.example.com/schemas/events/${type.replace(/\./g, '/')}/${version}.json`,
      tenantId,
      occurredAt:         options.occurredAt?.toISOString() ?? now,
      publishedAt:        now,
      validAt:            (options.validAt ?? clockNow()).toISOString(),
      correlationId,
      causationId:        options.causationId ?? correlationId,
      source:             'srs-core',
      dataClassification,
      ...(options.partitionKey !== undefined ? { partitionKey: options.partitionKey } : {}),
      ...(options.sequence !== undefined ? { sequence: options.sequence } : {}),
      payload,
    };

    // Inject W3C TraceContext headers so downstream consumers can continue the trace.
    const hdrs: MsgHdrs = natsHeaders();
    propagation.inject(context.active(), hdrs, {
      set: (carrier: MsgHdrs, key: string, value: string) => carrier.set(key, value),
    });

    // msgID lets JetStream drop duplicates inside its de-duplication window.
    try {
      await this.js.publish(subject, this.jc.encode(envelope), {
        headers: hdrs,
        timeout: this.publishTimeoutMs,
        ...(options.eventId ? { msgID: options.eventId } : {}),
      });
    } catch (err) {
      recordEventPublished(subject, 'error');
      throw err;
    }
    recordEventPublished(subject, 'ok');
  }
}
