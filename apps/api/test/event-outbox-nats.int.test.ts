/**
 * ADR-038 Guard 3 (BL-572): the event outbox against a real NATS JetStream,
 * through the API as the application role.
 *
 * While the broker is unreachable the API's changes still succeed, because
 * their events are saved in the change's transaction. When the broker is
 * back, the relay sends each one, and a consumer that de-duplicates by event
 * id receives every event exactly once, in order for its partition key. A
 * republish of an event whose stamp was lost (a crash between publish and
 * commit) is dropped by the stream's duplicate window.
 */
import { randomUUID } from 'node:crypto';

import { EVENT_TYPES, type DomainEventEnvelope } from '@revelation-srs/domain';
import { sql } from 'drizzle-orm';
import { AckPolicy, connect, DeliverPolicy, JSONCodec, nanos, StorageType, type NatsConnection } from 'nats';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EVENT_STREAM, IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';

import { startTestApp, type TestApp } from './helpers/test-app.js';

let nats: StartedTestContainer;
let natsUrl: string;
let bus: IntegrationBusPublisher;
let ctx: TestApp;
let reader: NatsConnection;
let registryJwt: string;
let deciderJwt: string;
let adminJwt: string;

const jc = JSONCodec<DomainEventEnvelope<Record<string, unknown>>>();

beforeAll(async () => {
  nats = await new GenericContainer('nats:2.10-alpine')
    .withCommand(['-js'])
    .withExposedPorts(4222)
    .withWaitStrategy(Wait.forLogMessage(/Server is ready/))
    .start();
  natsUrl = `nats://${nats.getHost()}:${nats.getMappedPort(4222)}`;
  // The broker is unreachable to the API: the publisher is not connected.
  bus = new IntegrationBusPublisher(natsUrl);
  ctx = await startTestApp({ eventBus: bus });
  registryJwt = await ctx.makeJwt({ sub: 'outbox-registry-1', roles: ['registry-administrator'] });
  deciderJwt = await ctx.makeJwt({ sub: 'outbox-registry-2', roles: ['registry-administrator'] });
  adminJwt = await ctx.makeJwt({ sub: 'outbox-admin', roles: ['tenant-administrator'] });
  reader = await connect({ servers: natsUrl });
}, 180_000);

afterAll(async () => {
  await reader?.close();
  await bus?.close();
  await ctx?.teardown();
  await nats?.stop();
});

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, jwt: string, payload?: Record<string, unknown>) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${jwt}` }, ...(payload ? { payload } : {}) });

/** Every event in the stream, read by a fresh consumer. */
async function streamEvents(): Promise<Array<DomainEventEnvelope<Record<string, unknown>> & { msgId: string | undefined }>> {
  const jsm = await reader.jetstreamManager();
  const name = `outbox-test-${randomUUID().slice(0, 8)}`;
  await jsm.consumers.add('SRS_EVENTS', { durable_name: name, ack_policy: AckPolicy.None, deliver_policy: DeliverPolicy.All });
  const consumer = await reader.jetstream().consumers.get('SRS_EVENTS', name);
  const info = await jsm.streams.info('SRS_EVENTS');
  const out: Array<DomainEventEnvelope<Record<string, unknown>> & { msgId: string | undefined }> = [];
  if (info.state.messages > 0) {
    const batch = await consumer.fetch({ max_messages: info.state.messages, expires: 5000 });
    for await (const m of batch) {
      out.push({ ...jc.decode(m.data), msgId: m.headers?.get('Nats-Msg-Id') });
      if (out.length >= info.state.messages) break;
    }
  }
  await jsm.consumers.delete('SRS_EVENTS', name);
  return out;
}

const unpublished = async () => ((await ctx.db.execute(sql`SELECT count(*)::int AS n FROM event_outbox WHERE published_at IS NULL`)) as unknown as Array<{ n: number }>)[0]!.n;

describe('the event outbox over a real NATS JetStream (ADR-038 Guard 3, BL-572)', () => {
  let personId: string;

  it('while NATS is down, a re-enrolment confirmation and a status change approval succeed; when it is back each event arrives exactly once, in order', async () => {
    expect(bus.isConnected()).toBe(false);

    // A continuing student, and an open registration period.
    personId = (await call('POST', '/students', registryJwt, { legalFirstName: 'Nora', legalFamilyName: 'Outage' })).json<{ personId: string }>().personId;
    const enrolment = await call('POST', '/enrolments', registryJwt, { personId, modeOfStudyCode: 'full-time', academicYearOfEntry: '2025-26', startDate: '2025-09-21' });
    expect(enrolment.statusCode, enrolment.body).toBe(201);
    const enrolmentId = enrolment.json<{ enrolmentId: string }>().enrolmentId;
    const studentJwt = await ctx.makeJwt({ sub: 'student-nora', roles: ['student'], srsPersonId: personId });
    expect((await call('PATCH', '/tenant/configuration', adminJwt, { registrationTermsVersion: '2027.1' })).statusCode).toBe(200);
    const period = await call('POST', '/registration-periods', registryJwt, { academicYear: '2027-28', opensAt: '2026-01-01T00:00:00Z', closesAt: '2030-01-01T00:00:00Z' });
    expect(period.statusCode, period.body).toBe(201);

    // Re-enrolment confirmation, in the portal.
    const [mine] = (await call('GET', `/students/${personId}/registrations`, studentJwt)).json<Array<{ confirmation: { confirmationId: string } }>>();
    const confirmed = await call('POST', `/registration-confirmations/${mine!.confirmation.confirmationId}/confirmation`, studentJwt, { acceptedTermsVersion: '2027.1' });
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    // A status change: the student asks to withdraw; the registry approves.
    const opened = await call('POST', `/enrolments/${enrolmentId}/status-cases`, studentJwt, { caseTypeCode: 'withdrawal', reasonCategoryCode: 'employment',
      // Today, so the change and its status event happen at the decision (ADR-037: a later date waits for the day).
      requestedEffectiveDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()) });
    expect(opened.statusCode, opened.body).toBe(201);
    const decided = await call('POST', `/status-cases/${opened.json<{ statusCaseId: string }>().statusCaseId}/decision`, deciderJwt, { decisionCode: 'approved', lastAttendanceDate: '2020-01-01', reason: 'Decided at registry review' });
    expect(decided.statusCode, decided.body).toBe(200);

    // Nothing went out, and nothing was lost.
    expect(await ctx.app.eventOutbox.drain()).toBe(0);
    const waiting = await unpublished();
    expect(waiting).toBeGreaterThanOrEqual(4);

    // The broker is back.
    await bus.connect();
    // Two relays at once, as the API's publishNow and the worker's drain can be.
    await Promise.all([ctx.app.eventOutbox.drain(), ctx.app.eventOutbox.drain()]);
    while (await ctx.app.eventOutbox.drain() > 0) { /* the rest */ }
    expect(await unpublished()).toBe(0);

    const events = await streamEvents();
    const ids = events.map((e) => e.id);
    expect(new Set(ids).size, 'each event exactly once').toBe(ids.length);
    expect(events.length).toBe(waiting);
    for (const e of events) expect(e.msgId).toBe(e.id);

    const types = events.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining([EVENT_TYPES.STUDENT_CREATED, EVENT_TYPES.STUDENT_ENROLLED, EVENT_TYPES.STUDENT_RE_ENROLLED, EVENT_TYPES.STUDENT_STATUS_CHANGED]));

    // Events for one partition key arrive in their sequence order.
    const byKey = new Map<string, number[]>();
    for (const e of events) {
      if (e.partitionKey === undefined) continue;
      byKey.set(e.partitionKey, [...(byKey.get(e.partitionKey) ?? []), e.sequence!]);
    }
    for (const [key, seqs] of byKey) expect(seqs, key).toEqual([...seqs].sort((a, b) => a - b));
    const studentKeyed = byKey.get(personId) ?? [];
    expect(studentKeyed.length).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it('a republish of an event whose stamp was lost is dropped by the duplicate window', async () => {
    const before = (await streamEvents()).length;
    // A crash between the broker's acknowledgement and the stamp's commit.
    await ctx.db.execute(sql`UPDATE event_outbox SET published_at = NULL, next_attempt_at = now() - interval '1 second'`);
    while (await ctx.app.eventOutbox.drain() > 0) { /* republish */ }
    expect(await unpublished()).toBe(0);
    expect((await streamEvents()).length).toBe(before);
  }, 60_000);

  it('sets the stream explicitly: file storage, a 10-minute duplicate window and the configured maximum age (BL-573)', async () => {
    const jsm = await reader.jetstreamManager();
    const DAY = nanos(24 * 60 * 60 * 1000);
    let { config } = await jsm.streams.info(EVENT_STREAM);
    expect(config).toMatchObject({ storage: StorageType.File, duplicate_window: nanos(10 * 60 * 1000), max_age: 30 * DAY });

    // A stream left with server defaults is brought into line when a publisher connects.
    await jsm.streams.update(EVENT_STREAM, { ...config, duplicate_window: nanos(2 * 60 * 1000), max_age: 0 });
    const other = new IntegrationBusPublisher(natsUrl, { streamMaxAgeDays: 14 });
    await other.connect();
    await other.close();
    ({ config } = await jsm.streams.info(EVENT_STREAM));
    expect(config).toMatchObject({ duplicate_window: nanos(10 * 60 * 1000), max_age: 14 * DAY });

    expect(() => new IntegrationBusPublisher(natsUrl, { streamMaxAgeDays: 0 })).toThrow(/at least 1/);
  });
});
