/**
 * ADR-042 Guard 1 (BL-605; replaces the BL-337 nats-auth test). Boots the
 * nats.conf from infra/k8s/base/nats.yaml verbatim (only store_dir changes)
 * on the StatefulSet's image, with six generated identities, and checks each
 * identity's allow and deny matrix:
 *   - core (api, worker) publishes events and keeps SRS_EVENTS; reads nothing;
 *   - wellbeing and attendance each read SRS_EVENTS through their own durable only;
 *   - the VLE connector reads only VLE_EVENTS, which holds exactly its subjects,
 *     in publish order, and can neither read SRS_EVENTS, nor snoop subjects
 *     or another service's inbox, nor publish an event;
 *   - the streams identity declares the two streams and nothing else;
 *   - no seed, or an unknown one, is refused.
 */
import { readFileSync } from 'node:fs';

import { assertNatsCredentials, NATS_INBOX_PREFIX, natsConnectOptions } from '@revelation-srs/auth';
import { AckPolicy, connect, JSONCodec, nkeys, type NatsConnection } from 'nats';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { eventStreamConfig, IntegrationBusPublisher } from '../src/platform/integration-bus/publisher.js';
import { VLE_SUBSCRIBED_SUBJECTS } from '../../../adapters/vle/src/consumers/handlers.js';

interface NkeyUser { getSeed(): Uint8Array; getPublicKey(): string }
const nk = nkeys as unknown as { createUser(): NkeyUser };
const SERVICES = ['api', 'worker', 'wellbeing', 'attendance', 'vle', 'streams'] as const;
type Service = (typeof SERVICES)[number];
const users = Object.fromEntries(SERVICES.map((s) => [s, nk.createUser()])) as Record<Service, NkeyUser>;
const seed = (s: Service) => new TextDecoder().decode(users[s].getSeed());

const ROOT = new URL('../../../', import.meta.url);
interface Manifest { kind: string; data?: Record<string, string>; spec?: { template: { spec: { containers: Array<{ name: string; image: string }> } } } }
const manifests = YAML.parseAllDocuments(readFileSync(new URL('infra/k8s/base/nats.yaml', ROOT), 'utf8')).map((d) => d.toJSON() as Manifest);
const conf = manifests.find((d) => d.kind === 'ConfigMap')!.data!['nats.conf']!;
const image = manifests.find((d) => d.kind === 'StatefulSet')!.spec!.template.spec.containers.find((c) => c.name === 'nats')!.image;
const vleEvents = JSON.parse(readFileSync(new URL('infra/k8s/base/nats/vle-events.json', ROOT), 'utf8')) as Record<string, unknown>;

let nats: StartedTestContainer;
let url: string;
const open: NatsConnection[] = [];

/** Connects as a service, with its seed and its own inbox prefix. */
async function as(service: Service): Promise<NatsConnection> {
  const prefix = service === 'api' || service === 'worker' ? NATS_INBOX_PREFIX.core
    : service === 'streams' ? '_INBOX_streams' : NATS_INBOX_PREFIX[service];
  const nc = await connect({ ...natsConnectOptions(url, { NATS_NKEY_SEED: seed(service) }, { inboxPrefix: NATS_INBOX_PREFIX.core }), inboxPrefix: prefix });
  open.push(nc);
  return nc;
}
const refused = /permission|authorization|violation|timeout|503|denied/i;

beforeAll(async () => {
  expect(image).toBe('nats:2.10-alpine');
  nats = await new GenericContainer(image)
    .withCopyContentToContainer([
      { content: conf.replace('store_dir: /data/jetstream', 'store_dir: /tmp/js'), target: '/etc/nats/nats.conf' },
      { content: manifests.find((d) => d.kind === 'ConfigMap')!.data!['cluster.conf']!, target: '/etc/nats/cluster.conf' },
    ])
    .withEnvironment(Object.fromEntries(SERVICES.map((s) => [`SRS_NATS_${s.toUpperCase()}_PUBLIC`, users[s].getPublicKey()])))
    .withCommand(['-c', '/etc/nats/nats.conf'])
    .withExposedPorts(4222)
    .withWaitStrategy(Wait.forLogMessage(/Server is ready/))
    .start();
  url = `nats://${nats.getHost()}:${nats.getMappedPort(4222)}`;

  // The streams Job declares both streams, as deployed.
  const jsm = await (await as('streams')).jetstreamManager();
  await jsm.streams.add(eventStreamConfig());
  await jsm.streams.add(vleEvents);
}, 120_000);

afterAll(async () => {
  for (const nc of open) await nc.close().catch(() => undefined);
  await nats?.stop();
});

describe('one NATS identity per service (ADR-042, BL-605)', () => {
  it('the deployed nats.conf boots: a separate system account, logtime (BL-616)', () => {
    expect(conf).toMatch(/system_account: SYS/);
    expect(conf).not.toMatch(/log_time/);
  });

  it('the VLE connector receives exactly its subjects, in publish order, from VLE_EVENTS', async () => {
    const bus = new IntegrationBusPublisher(url);
    const prev = process.env['NATS_NKEY_SEED'];
    process.env['NATS_NKEY_SEED'] = seed('api');
    try { await bus.connect(); } finally { if (prev === undefined) delete process.env['NATS_NKEY_SEED']; else process.env['NATS_NKEY_SEED'] = prev; }
    const core = await as('api');
    const js = core.jetstream();
    const jc = JSONCodec();
    const order = [
      'srs.catalogue.module-updated', 'srs.student.created', 'srs.delivery.requested.f-sis-vle-01', 'srs.delivery.requested.f-sis-lib-01',
      'srs.adjustment.distribution-requested.vle', 'srs.adjustment.distribution-requested.attendance', 'srs.adjustment.distribution-withdrawal-requested.vle',
      'srs.privacy.restriction-changed', 'srs.catalogue.programme-updated', 'srs.catalogue.learning-outcome-updated',
    ];
    for (const subject of order) await js.publish(subject, jc.encode({ subject }));
    await bus.close();

    const vle = await as('vle');
    const vjsm = await vle.jetstreamManager();
    await vjsm.consumers.add('VLE_EVENTS', { durable_name: 'vle-connector-test', ack_policy: AckPolicy.Explicit, filter_subjects: [...VLE_SUBSCRIBED_SUBJECTS] });
    const consumer = await vle.jetstream().consumers.get('VLE_EVENTS', 'vle-connector-test');
    const got: string[] = [];
    const expected = order.filter((s) => (VLE_SUBSCRIBED_SUBJECTS as readonly string[]).includes(s));
    for (let tries = 0; tries < 20 && got.length < expected.length; tries++) {
      const batch = await consumer.fetch({ max_messages: 20, expires: 1000 });
      for await (const m of batch) { got.push(m.subject); m.ack(); }
    }
    expect(got).toEqual(expected);
  });

  it('the VLE connector cannot read SRS_EVENTS, snoop a subject or another inbox, or publish an event', async () => {
    const vle = await as('vle');
    const vjsm = await vle.jetstreamManager({ checkAPI: false });
    await expect(vjsm.consumers.add('SRS_EVENTS', { durable_name: 'vle-connector-snoop', ack_policy: AckPolicy.Explicit, filter_subjects: ['srs.student.created', 'srs.privacy.restriction-changed'] })).rejects.toThrow(refused);
    await expect(vjsm.streams.info('SRS_EVENTS')).rejects.toThrow(refused);
    await expect(vjsm.streams.getMessage('VLE_EVENTS', { seq: 1 })).rejects.toThrow(refused);
    await expect(vjsm.streams.update('VLE_EVENTS', { subjects: ['srs.>'] })).rejects.toThrow(refused);

    // Subscriptions outside its inbox, and publishing an event, are refused by the server.
    const violations: string[] = [];
    void (async () => { for await (const st of vle.status()) if (String(st.type) === 'error') violations.push(typeof st.data === 'string' ? st.data : JSON.stringify(st.data)); })();
    const received: string[] = [];
    const refusedSubscriptions: string[] = [];
    for (const subject of ['srs.>', '_INBOX_core.>']) {
      const sub = vle.subscribe(subject);
      void (async () => { for await (const m of sub) received.push(m.subject); })()
        .catch((err: unknown) => { refusedSubscriptions.push(err instanceof Error ? err.message : String(err)); });
    }
    const streams = await (await as('streams')).jetstreamManager();
    const before = (await streams.streams.info('SRS_EVENTS')).state.messages;
    vle.publish('srs.student.created', JSONCodec().encode({ forged: true }));
    await vle.flush().catch(() => undefined);
    // Core publishes an event and makes a request (its reply goes to _INBOX_core).
    const core = await as('api');
    core.publish('srs.student.created', JSONCodec().encode({ real: true }));
    await (await core.jetstreamManager()).streams.info('SRS_EVENTS');
    await new Promise((r) => setTimeout(r, 400));
    expect(received).toEqual([]);
    expect(refusedSubscriptions.join(' ')).toMatch(/Permissions Violation for Subscription to "srs\.>"/);
    expect(refusedSubscriptions.join(' ')).toMatch(/Permissions Violation for Subscription to "_INBOX_core\.>"/);
    expect((await streams.streams.info('SRS_EVENTS')).state.messages).toBe(before + 1);
    expect(violations.filter((v) => v === 'PERMISSIONS_VIOLATION').length).toBeGreaterThanOrEqual(3);
  });

  it('a module reads SRS_EVENTS through its own durable only; core cannot read at all', async () => {
    const wb = await (await as('wellbeing')).jetstreamManager({ checkAPI: false });
    await expect(wb.consumers.add('SRS_EVENTS', { durable_name: 'wellbeing-context-consumer', ack_policy: AckPolicy.Explicit, filter_subjects: ['srs.student.created', 'srs.privacy.restriction-changed'] })).resolves.toBeDefined();
    await expect(wb.consumers.add('SRS_EVENTS', { durable_name: 'attendance-context-consumer', ack_policy: AckPolicy.Explicit, filter_subjects: ['srs.student.created', 'srs.privacy.restriction-changed'] })).rejects.toThrow(refused);
    await expect(wb.consumers.add('VLE_EVENTS', { durable_name: 'wellbeing-context-consumer', ack_policy: AckPolicy.Explicit, filter_subjects: ['srs.catalogue.module-updated', 'srs.catalogue.programme-updated'] })).rejects.toThrow(refused);
    const core = await (await as('worker')).jetstreamManager({ checkAPI: false });
    await expect(core.consumers.add('SRS_EVENTS', { durable_name: 'core-snoop', ack_policy: AckPolicy.Explicit, filter_subjects: ['srs.student.created', 'srs.privacy.restriction-changed'] })).rejects.toThrow(refused);
    await expect(core.streams.delete('SRS_EVENTS')).rejects.toThrow(refused);
  });

  it('the streams identity declares streams and nothing else', async () => {
    const st = await (await as('streams')).jetstreamManager({ checkAPI: false });
    await expect(st.consumers.add('SRS_EVENTS', { durable_name: 'streams-snoop', ack_policy: AckPolicy.Explicit, filter_subjects: ['srs.student.created', 'srs.privacy.restriction-changed'] })).rejects.toThrow(refused);
    await expect(st.streams.delete('VLE_EVENTS')).rejects.toThrow(refused);
  });

  it('a connection without a seed, or with an unknown one, is refused', async () => {
    await expect(connect(natsConnectOptions(url, {}, { inboxPrefix: NATS_INBOX_PREFIX.core }))).rejects.toThrow(/authorization/i);
    const other = new TextDecoder().decode(nk.createUser().getSeed());
    await expect(connect(natsConnectOptions(url, { NATS_NKEY_SEED: other }, { inboxPrefix: NATS_INBOX_PREFIX.core }))).rejects.toThrow(/authorization/i);
  });

  it('services refuse to start without a user seed outside development and test', () => {
    expect(() => assertNatsCredentials('srs-api', 'production', {})).toThrow(/NATS_NKEY_SEED is not set/);
    expect(() => assertNatsCredentials('srs-api', 'staging', { NATS_NKEY_SEED: 'not-a-seed' })).toThrow(/not an nkey user seed/);
    expect(() => assertNatsCredentials('srs-api', 'production', { NATS_NKEY_SEED: seed('api') })).not.toThrow();
  });
});
