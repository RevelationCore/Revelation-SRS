/**
 * ADR-038 Guard 1-2 (BL-572): the only way to publish a domain event is
 * `events.enqueue(tx, ...)` in the transaction that makes the change.
 *
 * - Only the three relays publish: the event outbox, the adjustment
 *   distribution dispatcher and the delivery ledger's dispatch. The
 *   publisher itself (the transport) is the only other `.publish(` call.
 * - Only those relays, and the health checks, ask whether NATS is connected:
 *   a service that checks is about to publish after its commit.
 * - Only the relays and the app's wiring know the publisher's type, so no
 *   service can be handed one.
 *
 * - Every event is saved in the transaction that makes its change: there is
 *   no "save it after the commit" path (BL-608 removed enqueueCommitted).
 *
 * There is no allow-list of not-yet-migrated files: BL-571 moved every
 * publish into the outbox (2026-11-30), so the list is empty and stays so.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

/** The three relays (ADR-038 decision 3). */
const RELAYS = [
  'apps/api/src/platform/integration-bus/event-outbox.ts',
  'apps/api/src/platform/adjustments/distribution-dispatcher.ts',
  'apps/api/src/platform/delivery/delivery-service.ts',
];
const TRANSPORT = 'apps/api/src/platform/integration-bus/publisher.ts';
const WIRING = 'apps/api/src/app.ts';
const HEALTH = ['apps/api/src/routes/health.ts', 'apps/api/src/worker.ts'];

/** Not yet migrated to the outbox. Shrink only; BL-571 emptied it. */
const NOT_YET_MIGRATED: readonly string[] = [];

async function sources(): Promise<Array<{ file: string; text: string }>> {
  const out: Array<{ file: string; text: string }> = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') await walk(path); continue; }
      if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push({ file: relative(REPO, path), text: await readFile(path, 'utf8') });
    }
  };
  for (const group of ['apps', 'modules', 'adapters']) {
    for (const pkg of await readdir(join(REPO, group), { withFileTypes: true })) {
      if (pkg.isDirectory()) await walk(join(REPO, group, pkg.name, 'src'));
    }
  }
  return out;
}

/** Comments removed, so a sentence about publishing is not a publish. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const PUBLISH = /\.publish\s*\(/;
const IS_CONNECTED = /\beventBus\??\.isConnected\s*\(/;
const PUBLISHER_TYPE = /\bIntegrationBusPublisher\b/;

describe('domain events are published only through the event outbox (ADR-038 Guard, BL-572)', () => {
  it('only the three relays, and the transport itself, call publish', async () => {
    const allowed = new Set([...RELAYS, TRANSPORT, ...NOT_YET_MIGRATED]);
    const offenders = (await sources()).filter((s) => PUBLISH.test(code(s.text)) && !allowed.has(s.file)).map((s) => s.file);
    expect(offenders, 'enqueue the event in the change\'s transaction with EventOutbox.enqueue instead').toEqual([]);
  });

  it('only the relays and the health checks ask whether NATS is connected', async () => {
    const allowed = new Set([...RELAYS, ...HEALTH, ...NOT_YET_MIGRATED]);
    const offenders = (await sources()).filter((s) => IS_CONNECTED.test(code(s.text)) && !allowed.has(s.file)).map((s) => s.file);
    expect(offenders, 'the outbox publishes when NATS is back; a service never checks').toEqual([]);
  });

  it('only the relays and the app\'s wiring know the publisher, so no service can be given one', async () => {
    const allowed = new Set([...RELAYS, TRANSPORT, WIRING, ...NOT_YET_MIGRATED]);
    const offenders = (await sources()).filter((s) => PUBLISHER_TYPE.test(code(s.text)) && !allowed.has(s.file)).map((s) => s.file);
    expect(offenders, 'take EventOutbox in the constructor, not IntegrationBusPublisher').toEqual([]);
  });

  it('every event is saved in the transaction that makes its change: nothing saves one after the commit (BL-608)', async () => {
    const offenders = (await sources()).filter((s) => /\benqueueCommitted\b/.test(code(s.text))).map((s) => s.file);
    expect(offenders, 'pass the change\'s transaction to EventOutbox.enqueue').toEqual([]);
  });

  it('the not-yet-migrated list is empty, and each relay still publishes', async () => {
    expect(NOT_YET_MIGRATED).toEqual([]);
    const all = new Map((await sources()).map((s) => [s.file, code(s.text)]));
    for (const relay of RELAYS) expect(PUBLISH.test(all.get(relay) ?? ''), relay).toBe(true);
  });
});
