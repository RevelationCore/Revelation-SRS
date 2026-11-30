import { eventOutbox, tenants, withTenantContext, type Db, type TenantScopedDb } from '@revelation-srs/db';
import { EVENT_CATALOGUE, EVENT_TYPES, ValidationError, type DataClassification } from '@revelation-srs/domain';
import { Ajv, type ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';

import type { IntegrationBusPublisher } from './publisher.js';

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

export interface EnqueueEventInput {
  tenantId:            string;
  /** An EVENT_TYPES value. */
  type:                string;
  /** Defaults to the catalogue's version. */
  version?:            string;
  /** Defaults to the payload's catalogue partition field, else the tenant. */
  partitionKey?:       string;
  dataClassification?: DataClassification;
  payload:             Record<string, unknown>;
  correlationId:       string;
  causationId?:        string;
  /** The fact's valid time, when it differs from now (ADR-037). */
  validAt?:            Date;
  /** The final subject token, for a consumer-addressed event. */
  subjectSuffix?:      string;
}

const KNOWN_TYPES = new Set<string>(Object.values(EVENT_TYPES));
const SUBJECT_TOKEN = /^[a-z0-9][a-z0-9-]*$/;
const MAX_BACKOFF_MS = 5 * 60 * 1000;
const DATA_CLASSES = new Set<string>(['standard', 'personal', 'sensitive', 'special-category', 'regulatory']);

// ajv-formats is CommonJS; its default export is the plugin under NodeNext.
const addFormats = (addFormatsModule as unknown as { default?: typeof addFormatsModule }).default ?? addFormatsModule;
const ajv = new Ajv({ allErrors: true, strict: false });
(addFormats as unknown as (a: Ajv) => void)(ajv);
const validators = new Map<string, ValidateFunction>();

function validatorFor(type: string): ValidateFunction | null {
  const schema = EVENT_CATALOGUE[type]?.schema;
  if (!schema) return null;
  let v = validators.get(type);
  if (!v) {
    v = ajv.compile(schema);
    validators.set(type, v);
  }
  return v;
}

/**
 * The one transactional outbox for domain events (ADR-038, BL-570).
 *
 * `enqueue` writes the event in the caller's transaction, after checking it
 * against the catalogue, so a bad event fails the business change rather
 * than blocking the relay, and nothing is published if the change rolls
 * back. `publishNow` sends it straight after the commit; `drain`, the relay
 * in the worker's reconcile loop, sends anything left. Delivery is at least
 * once, with the row id as the event id (Nats-Msg-Id).
 *
 * Ordering: events with the same (tenant, partition key) are published in
 * `seq` order. A row is not published while an earlier one with the same key
 * is still unpublished, and a failed row holds back only its own key, so one
 * stuck student does not stop a tenant's events.
 *
 * Per-target ledgers (adjustment_distribution, delivery_item) are their own
 * outboxes (ADR-038 decision 2).
 */
export class EventOutbox {
  constructor(
    private readonly db: Db,
    private readonly eventBus: IntegrationBusPublisher,
  ) {}

  /** Saves an event in the caller's transaction and returns its id. Throws ValidationError for an event the catalogue does not accept. */
  async enqueue(tx: TenantScopedDb, input: EnqueueEventInput): Promise<string> {
    const { type, payload } = input;
    if (!KNOWN_TYPES.has(type)) throw new ValidationError(`'${type}' is not a domain event type`);
    const entry = EVENT_CATALOGUE[type];
    const validate = validatorFor(type);
    if (validate && !validate(payload)) {
      const detail = (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`.trim()).join('; ');
      throw new ValidationError(`The ${type} payload does not match its schema: ${detail}`);
    }
    if (input.subjectSuffix !== undefined && !SUBJECT_TOKEN.test(input.subjectSuffix)) {
      throw new ValidationError(`Invalid subject suffix '${input.subjectSuffix}'`);
    }
    const keyField = entry?.partitionKey;
    const fromPayload = keyField ? payload[keyField] : undefined;
    const partitionKey = input.partitionKey ?? (typeof fromPayload === 'string' && fromPayload ? fromPayload : input.tenantId);
    const catalogueClass = entry?.dataClass && DATA_CLASSES.has(entry.dataClass) ? entry.dataClass as DataClassification : undefined;
    const now = new Date();
    const rows = await tx.insert(eventOutbox).values({
      tenantId: input.tenantId as Uuid,
      eventType: type,
      eventVersion: input.version ?? entry?.version ?? '1.0.0',
      partitionKey,
      correlationId: input.correlationId,
      causationId: input.causationId ?? null,
      dataClassification: input.dataClassification ?? catalogueClass ?? 'standard',
      payload,
      subjectSuffix: input.subjectSuffix ?? null,
      occurredAt: now,
      validAt: input.validAt ?? now,
    }).returning({ id: eventOutbox.id });
    return rows[0]!.id;
  }

  /**
   * For a change already committed across several transactions, where the
   * event cannot join "the" change's transaction: saves it in its own, then
   * publishes it. Durable and ordered like any other event, but not atomic
   * with the change: a crash between the change and this loses the event.
   * Prefer enqueue in the change's transaction; each use names why it
   * cannot (ADR-038 decision 7).
   */
  async enqueueCommitted(input: EnqueueEventInput): Promise<string> {
    const id = await withTenantContext(this.db, input.tenantId, (tx) => this.enqueue(tx, input));
    await this.publishNow(input.tenantId, [id]);
    return id;
  }

  /** Publishes these events now, after their transaction committed. Never throws: what it cannot send, drain sends. */
  async publishNow(tenantId: string, eventIds: string[]): Promise<void> {
    if (eventIds.length === 0 || !this.eventBus.isConnected()) return;
    try {
      await this.#publish(tenantId, { ids: eventIds });
    } catch {
      // Left for drain(); the change has already committed.
    }
  }

  /** The relay: publishes due events for every tenant. Returns the number published. */
  async drain(limitPerTenant = 100): Promise<number> {
    if (!this.eventBus.isConnected()) return 0;
    let published = 0;
    for (const { id } of await this.db.select({ id: tenants.id }).from(tenants)) {
      try {
        published += await this.#publish(id, { limit: limitPerTenant });
      } catch {
        // One tenant's failure does not stop the others.
      }
    }
    return published;
  }

  async countUnpublished(tenantId: string): Promise<number> {
    return (await this.backlog(tenantId)).pending;
  }

  /** Rows not yet published, and the age of the oldest in seconds (ADR-035 srs_outbox_* gauges). */
  async backlog(tenantId: string): Promise<{ pending: number; oldestAgeSeconds: number }> {
    const rows = await withTenantContext(this.db, tenantId, (tx) => tx.select({
      pending: sql<number>`count(*)::int`,
      oldestAgeSeconds: sql<number>`coalesce(extract(epoch from now() - min(${eventOutbox.createdAt})), 0)::float8`,
    }).from(eventOutbox).where(and(eq(eventOutbox.tenantId, tenantId as Uuid), isNull(eventOutbox.publishedAt))));
    return { pending: rows[0]?.pending ?? 0, oldestAgeSeconds: rows[0]?.oldestAgeSeconds ?? 0 };
  }

  /**
   * Deletes published events older than the retention period
   * (EVENT_OUTBOX_RETENTION_DAYS). Payloads carry personal data, and the
   * stream holds the published copy. Returns the number deleted.
   */
  async purge(retentionDays: number): Promise<number> {
    let deleted = 0;
    for (const { id } of await this.db.select({ id: tenants.id }).from(tenants)) {
      const rows = await withTenantContext(this.db, id, (tx) => tx.delete(eventOutbox).where(and(
        eq(eventOutbox.tenantId, id as Uuid), isNotNull(eventOutbox.publishedAt),
        lt(eventOutbox.publishedAt, sql`now() - make_interval(days => ${retentionDays})`),
      )).returning({ id: eventOutbox.id }));
      deleted += rows.length;
    }
    return deleted;
  }

  /**
   * Claims rows with SKIP LOCKED, in seq order, and publishes them, keeping
   * each partition key in order:
   *   - publishNow(ids) also takes the earlier unpublished events of the same
   *     keys, so a newer event never waits behind an older one for the drain;
   *   - drain takes the due rows;
   *   - for each key, only an unbroken run from the key's oldest unpublished
   *     event is published. A row locked by another relay, or not yet due,
   *     holds back the rows after it for this batch.
   * A failure backs that row off and holds back the rest of its key.
   */
  async #publish(tenantId: string, scope: { ids: string[] } | { limit: number }): Promise<number> {
    return withTenantContext(this.db, tenantId, async (tx) => {
      const t = tenantId as Uuid;
      const idList = 'ids' in scope ? sql.join(scope.ids.map((id) => sql`${id}::uuid`), sql`, `) : null;
      const claimed = await tx.select().from(eventOutbox).where(and(
        eq(eventOutbox.tenantId, t),
        isNull(eventOutbox.publishedAt),
        idList
          ? sql`${eventOutbox.seq} <= (SELECT max(named.seq) FROM event_outbox named
                WHERE named.id IN (${idList}) AND named.tenant_id = ${eventOutbox.tenantId} AND named.partition_key = ${eventOutbox.partitionKey})`
          : sql`${eventOutbox.nextAttemptAt} <= now()`,
      )).orderBy(asc(eventOutbox.seq)).limit('ids' in scope ? 1000 : scope.limit).for('update', { skipLocked: true });
      if (claimed.length === 0) return 0;

      // Each key's unpublished seqs, locked or not: a key's claimed rows must be their prefix.
      const keys = [...new Set(claimed.map((r) => r.partitionKey))];
      const pending = await tx.select({ key: eventOutbox.partitionKey, seq: eventOutbox.seq }).from(eventOutbox).where(and(
        eq(eventOutbox.tenantId, t), isNull(eventOutbox.publishedAt), inArray(eventOutbox.partitionKey, keys),
      )).orderBy(asc(eventOutbox.seq));
      const queue = new Map<string, number[]>();
      for (const p of pending) queue.set(p.key, [...(queue.get(p.key) ?? []), p.seq]);
      const rows = claimed.filter((r) => {
        const q = queue.get(r.partitionKey)!;
        if (q[0] !== r.seq) return false; // an earlier row is locked elsewhere or was not taken
        q.shift();
        return true;
      });

      const blocked = new Set<string>();
      let published = 0;
      for (const row of rows) {
        if (blocked.has(row.partitionKey)) continue;
        try {
          await this.eventBus.publish(row.eventType, row.eventVersion, row.tenantId, row.correlationId, row.dataClassification as DataClassification, row.payload, {
            eventId: row.id, occurredAt: row.occurredAt, validAt: row.validAt,
            ...(row.causationId ? { causationId: row.causationId } : {}),
            ...(row.subjectSuffix ? { subjectSuffix: row.subjectSuffix } : {}),
            partitionKey: row.partitionKey, sequence: row.seq,
          });
          await tx.update(eventOutbox)
            .set({ publishedAt: sql`now()`, publishAttempts: row.publishAttempts + 1, lastError: null })
            .where(eq(eventOutbox.id, row.id));
          published += 1;
        } catch (error) {
          const attempts = row.publishAttempts + 1;
          const backoffMs = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempts, 16));
          await tx.update(eventOutbox).set({
            publishAttempts: attempts,
            lastError: error instanceof Error ? error.message.slice(0, 500) : 'publish failed',
            nextAttemptAt: sql`now() + make_interval(secs => ${backoffMs / 1000})`,
          }).where(eq(eventOutbox.id, row.id));
          blocked.add(row.partitionKey);
        }
      }
      return published;
    });
  }
}
