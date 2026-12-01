/**
 * BL-617: production NATS is one cluster. Boots three nodes on a container
 * network with the base nats.conf and the production overlay's cluster.conf
 * (nats-cluster-patch.yaml) verbatim, each node named by POD_NAME and
 * reachable at the headless-service name its routes use. A stream with
 * three replicas is placed, and a message published on one node is read on
 * another.
 */
import { readFileSync } from 'node:fs';

import { NATS_INBOX_PREFIX, natsConnectOptions } from '@revelation-srs/auth';
import { connect, nkeys, type NatsConnection } from 'nats';
import { GenericContainer, Network, Wait, type StartedNetwork, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { eventStreamConfig } from '../src/platform/integration-bus/publisher.js';

interface NkeyUser { getSeed(): Uint8Array; getPublicKey(): string }
const nk = nkeys as unknown as { createUser(): NkeyUser };
const SERVICES = ['api', 'worker', 'wellbeing', 'attendance', 'vle', 'streams'] as const;
const users = Object.fromEntries(SERVICES.map((s) => [s, nk.createUser()])) as Record<(typeof SERVICES)[number], NkeyUser>;

const ROOT = new URL('../../../', import.meta.url);
interface Manifest { kind: string; data?: Record<string, string> }
const base = YAML.parseAllDocuments(readFileSync(new URL('infra/k8s/base/nats.yaml', ROOT), 'utf8')).map((d) => d.toJSON() as Manifest);
const conf = base.find((d) => d.kind === 'ConfigMap')!.data!['nats.conf']!;
const clusterConf = (YAML.parse(readFileSync(new URL('infra/k8s/overlays/production/nats-cluster-patch.yaml', ROOT), 'utf8')) as Manifest).data!['cluster.conf']!;

let network: StartedNetwork;
const nodes: StartedTestContainer[] = [];
const open: NatsConnection[] = [];
const urlOf = (n: StartedTestContainer) => `nats://${n.getHost()}:${n.getMappedPort(4222)}`;
async function asStreams(node: StartedTestContainer, service: 'streams' | 'api' = 'streams'): Promise<NatsConnection> {
  const nc = await connect({ ...natsConnectOptions(urlOf(node), { NATS_NKEY_SEED: new TextDecoder().decode(users[service].getSeed()) }, { inboxPrefix: NATS_INBOX_PREFIX.core }), inboxPrefix: service === 'streams' ? '_INBOX_streams' : NATS_INBOX_PREFIX.core });
  open.push(nc);
  return nc;
}

beforeAll(async () => {
  network = await new Network().start();
  const starting = [0, 1, 2].map((i) => new GenericContainer('nats:2.10-alpine')
    .withNetwork(network)
    .withNetworkAliases(`srs-nats-${i}.srs-nats-headless.revelation-srs.svc.cluster.local`)
    .withCopyContentToContainer([
      { content: conf.replace('store_dir: /data/jetstream', 'store_dir: /tmp/js'), target: '/etc/nats/nats.conf' },
      { content: clusterConf, target: '/etc/nats/cluster.conf' },
    ])
    .withEnvironment({ POD_NAME: `srs-nats-${i}`, ...Object.fromEntries(SERVICES.map((s) => [`SRS_NATS_${s.toUpperCase()}_PUBLIC`, users[s].getPublicKey()])) })
    .withCommand(['-c', '/etc/nats/nats.conf'])
    .withExposedPorts(4222)
    .withWaitStrategy(Wait.forLogMessage(/Server is ready/))
    .start());
  nodes.push(...await Promise.all(starting));
}, 180_000);

afterAll(async () => {
  for (const nc of open) await nc.close().catch(() => undefined);
  for (const n of nodes) await n.stop();
  await network?.stop();
});

describe('production NATS is one cluster (BL-617)', () => {
  it('places a three-replica SRS_EVENTS, and a message published on one node is read on another', async () => {
    // The cluster elects its JetStream leader after the nodes meet: retry until it can place the stream.
    const nc = await asStreams(nodes[0]!);
    let info;
    let lastError: unknown;
    for (let tries = 0; tries < 30 && !info; tries++) {
      try {
        const jsm = await nc.jetstreamManager({ timeout: 2000 });
        info = await jsm.streams.add({ ...eventStreamConfig(), num_replicas: 3 });
      } catch (err) { lastError = err; await new Promise((r) => setTimeout(r, 1000)); }
    }
    if (!info) {
      const logs = await nodes[0]!.logs();
      let text = '';
      for await (const chunk of logs) { text += String(chunk); if (text.length > 4000) break; }
      throw new Error(`no stream placed: ${String(lastError)}\n${text.slice(-3000)}`);
    }
    expect(info?.config.num_replicas).toBe(3);
    expect(info?.cluster?.name).toBe('srs-nats');

    const publisher = await asStreams(nodes[0]!, 'api');
    await publisher.jetstream().publish('srs.catalogue.module-updated', new TextEncoder().encode('{}'));
    const elsewhere = await (await asStreams(nodes[2]!)).jetstreamManager();
    let messages = 0;
    for (let tries = 0; tries < 20 && messages < 1; tries++) {
      messages = (await elsewhere.streams.info('SRS_EVENTS')).state.messages;
      if (messages < 1) await new Promise((r) => setTimeout(r, 250));
    }
    expect(messages).toBe(1);
    const placed = await elsewhere.streams.info('SRS_EVENTS');
    expect((placed.cluster?.replicas ?? []).length).toBe(2);
  }, 120_000);
});
