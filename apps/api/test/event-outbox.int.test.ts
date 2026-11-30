/**
 * ADR-038 (BL-570): the one transactional outbox for domain events, run as
 * the application role. An event is checked against the catalogue when it is
 * saved; it is published only if its transaction commits; events for one
 * partition key go out in order, and a failure holds back only that key;
 * the envelope carries the key and the sequence; published rows are purged
 * after the retention period.
 */
import { randomUUID } from 'node:crypto';

import { withTenantContext } from '@revelation-srs/db';
import { EVENT_TYPES } from '@revelation-srs/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EventOutbox } from '../src/platform/integration-bus/event-outbox.js';
import type { IntegrationBusPublisher, PublishOptions } from '../src/platform/integration-bus/publisher.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let ctx: TestApp;

interface Sent { type: string; payload: Record<string, unknown>; options: PublishOptions }
const sent: Sent[] = [];
let failFor = new Set<string>();
let connected = true;
/** A slow broker, so two relays' batches overlap. */
let delayMs = 0;
const bus = {
  isConnected: () => connected,
  publish: async (type: string, _v: string, _t: string, _c: string, _cls: string, payload: Record<string, unknown>, options: PublishOptions = {}) => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (options.partitionKey && failFor.has(options.partitionKey)) throw new Error('broker unavailable');
    sent.push({ type, payload, options });
  },
} as unknown as IntegrationBusPublisher;

let outbox: EventOutbox;

beforeAll(async () => {
  ctx = await startTestApp();
  // As the application role, through RLS.
  outbox = new EventOutbox(ctx.app.db, bus);
}, 120_000);
afterAll(async () => { await ctx?.teardown(); });
beforeEach(async () => {
  sent.length = 0; failFor = new Set(); connected = true; delayMs = 0;
  await ctx.db.execute(sql`DELETE FROM event_outbox`);
});

const merged = (personId: string) => ({ mergeId: randomUUID(), survivorPersonId: personId, mergedPersonId: randomUUID(), effectiveAt: new Date().toISOString() });

async function enqueue(payload: Record<string, unknown>, type: string = EVENT_TYPES.PERSON_MERGED): Promise<string> {
  return withTenantContext(ctx.app.db, ctx.tenantId, (tx) => outbox.enqueue(tx, { tenantId: ctx.tenantId, type, correlationId: randomUUID(), payload }));
}

describe('the event outbox (ADR-038, BL-570)', () => {
  it('refuses an unknown type or a payload that does not match its schema, failing the change', async () => {
    await expect(enqueue({}, 'srs.no.such-event')).rejects.toThrow(/not a domain event type/);
    await expect(enqueue({ mergeId: 'x' })).rejects.toThrow(/does not match its schema/);
    await expect(enqueue({ ...merged(randomUUID()), surprise: true })).rejects.toThrow(/does not match its schema/);
    const [row] = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM event_outbox`) as unknown as Array<{ n: number }>;
    expect(row!.n).toBe(0);
  });

  it('publishes nothing when the change rolls back', async () => {
    await expect(withTenantContext(ctx.app.db, ctx.tenantId, async (tx) => {
      await outbox.enqueue(tx, { tenantId: ctx.tenantId, type: EVENT_TYPES.PERSON_MERGED, correlationId: randomUUID(), payload: merged(randomUUID()) });
      throw new Error('the change failed');
    })).rejects.toThrow(/change failed/);
    expect(await outbox.drain()).toBe(0);
    expect(sent).toEqual([]);
  });

  it('keys the event by the catalogue\'s partition field, and the envelope carries the key and its sequence', async () => {
    const survivor = randomUUID();
    const id = await enqueue(merged(survivor));
    await outbox.publishNow(ctx.tenantId, [id]);
    // The catalogue orders srs.person.merged by survivorPersonId.
    expect(sent).toHaveLength(1);
    expect(sent[0]!.options).toMatchObject({ eventId: id, partitionKey: survivor, sequence: expect.any(Number) as number });
    const [row] = await ctx.db.execute(sql`SELECT published_at IS NOT NULL AS done, partition_key FROM event_outbox WHERE id = ${id}::uuid`) as unknown as Array<{ done: boolean; partition_key: string }>;
    expect(row).toEqual({ done: true, partition_key: survivor });

    // An event whose catalogue key is not in the payload falls back to the tenant.
    const task = await enqueue({ workflowInstanceId: randomUUID() }, EVENT_TYPES.WORKFLOW_TASK_ASSIGNED);
    await outbox.publishNow(ctx.tenantId, [task]);
    expect(sent.at(-1)!.options.partitionKey).toBe(ctx.tenantId);
  });

  it('publishes one key in order, holds back only the key that failed, and catches up once it can', async () => {
    const write = (key: string) => withTenantContext(ctx.app.db, ctx.tenantId, (tx) => outbox.enqueue(tx, {
      tenantId: ctx.tenantId, type: EVENT_TYPES.PERSON_MERGED, correlationId: randomUUID(), payload: merged(randomUUID()), partitionKey: key,
    }));
    const a1 = await write('a'); const b1 = await write('b'); const a2 = await write('a'); const b2 = await write('b');
    failFor = new Set(['a']);
    expect(await outbox.drain()).toBe(2);
    expect(sent.map((s) => s.options.eventId)).toEqual([b1, b2]);
    // The broker is back, but a1 is backing off and a2 is due: the drain does not send a2 ahead of it.
    failFor = new Set();
    expect(await outbox.drain()).toBe(0);
    expect(sent.map((s) => s.options.eventId)).toEqual([b1, b2]);

    await ctx.db.execute(sql`UPDATE event_outbox SET next_attempt_at = now() WHERE published_at IS NULL`);
    expect(await outbox.drain()).toBe(2);
    expect(sent.map((s) => s.options.eventId)).toEqual([b1, b2, a1, a2]);
    const seqs = sent.filter((s) => s.options.partitionKey === 'a').map((s) => s.options.sequence!);
    expect(seqs[0]).toBeLessThan(seqs[1]!);
  });

  it('publishNow of a later event first sends the earlier ones for its key, so nothing waits for the drain', async () => {
    const write = (key: string) => withTenantContext(ctx.app.db, ctx.tenantId, (tx) => outbox.enqueue(tx, {
      tenantId: ctx.tenantId, type: EVENT_TYPES.PERSON_MERGED, correlationId: randomUUID(), payload: merged(randomUUID()), partitionKey: key,
    }));
    connected = false;
    const k1 = await write('k'); const other = await write('other');
    await outbox.publishNow(ctx.tenantId, [k1, other]); // not connected: nothing sent
    connected = true;
    const k2 = await write('k');
    await outbox.publishNow(ctx.tenantId, [k2]);
    expect(sent.map((s) => s.options.eventId)).toEqual([k1, k2]);
    // Another key's waiting event is not swept up.
    const [row] = await ctx.db.execute(sql`SELECT published_at IS NULL AS waiting FROM event_outbox WHERE id = ${other}::uuid`) as unknown as Array<{ waiting: boolean }>;
    expect(row!.waiting).toBe(true);
  });

  it('two relays at once publish each event once, each key in order (ADR-038 Guard 3, BL-572)', async () => {
    const keys = ['p', 'q', 'r', 's'];
    const ids: string[] = [];
    for (let i = 0; i < 24; i++) {
      ids.push(await withTenantContext(ctx.app.db, ctx.tenantId, (tx) => outbox.enqueue(tx, {
        tenantId: ctx.tenantId, type: EVENT_TYPES.PERSON_MERGED, correlationId: randomUUID(), payload: merged(randomUUID()), partitionKey: keys[i % keys.length]!,
      })));
    }
    // The API's publishNow and the worker's drain, from two processes.
    const other = new EventOutbox(ctx.app.db, bus);
    delayMs = 5;
    const [x, y] = await Promise.all([outbox.drain(), other.drain()]);
    while (await outbox.drain() > 0) { /* the rest */ }
    const sentIds = sent.map((s) => s.options.eventId);
    expect(new Set(sentIds).size).toBe(sentIds.length);
    expect([...sentIds].sort()).toEqual([...ids].sort());
    expect(x + y).toBeGreaterThan(0);
    for (const key of keys) {
      const order = sent.filter((s) => s.options.partitionKey === key).map((s) => s.options.eventId);
      expect(order).toEqual(ids.filter((_, i) => keys[i % keys.length] === key));
    }
  });

  it('a failed publish records the error and backs off; the backlog counts it', async () => {
    const survivor = randomUUID();
    const id = await enqueue(merged(survivor));
    failFor = new Set([survivor]);
    await outbox.publishNow(ctx.tenantId, [id]);
    const [row] = await ctx.db.execute(sql`SELECT publish_attempts, last_error, next_attempt_at > now() AS later FROM event_outbox WHERE id = ${id}::uuid`) as unknown as Array<{ publish_attempts: number; last_error: string; later: boolean }>;
    expect(row).toEqual({ publish_attempts: 1, last_error: 'broker unavailable', later: true });
    expect(await outbox.backlog(ctx.tenantId)).toMatchObject({ pending: 1 });
    // Not due yet: the relay leaves it.
    failFor = new Set();
    expect(await outbox.drain()).toBe(0);
  });

  it('purges published events older than the retention period, and keeps the rest', async () => {
    const old = await enqueue(merged(randomUUID()));
    const recent = await enqueue(merged(randomUUID()));
    const waiting = await enqueue(merged(randomUUID()));
    await outbox.publishNow(ctx.tenantId, [old, recent]);
    await ctx.db.execute(sql`UPDATE event_outbox SET published_at = now() - interval '8 days' WHERE id = ${old}::uuid`);
    expect(await outbox.purge(7)).toBe(1);
    const left = (await ctx.db.execute(sql`SELECT id::text FROM event_outbox ORDER BY seq`) as unknown as Array<{ id: string }>).map((r) => r.id);
    expect(left).toEqual([recent, waiting]);
  });
});
