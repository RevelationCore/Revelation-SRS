import { readFileSync } from 'node:fs';

import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { httpServerMetrics, startTelemetry, type Telemetry } from '../src/index.js';
import {
  recordDocumentScan, recordEventConsumed, recordEventPublished, recordOutboxBacklog, recordReconcileRun,
  recordAuditChainsVerified, recordAuditChainVerification, recordVleInstruction, startDependencyProbes, subjectFamily, type OutboxName,
} from '../src/metrics.js';

/** ADR-035 item 4 (BL-421): the SRS metrics, under the catalogue's Prometheus names and labels. */
const port = 20000 + Math.floor(Math.random() * 1000);
let telemetry: Telemetry;

beforeAll(() => { telemetry = startTelemetry({ serviceName: 'srs-metrics-test', metricsPort: port, otlpEndpoint: '' }); });
afterAll(async () => { await telemetry.shutdown(); });

async function scrape(): Promise<string[]> {
  const res = await fetch(`http://127.0.0.1:${port}/metrics`);
  return (await res.text()).split('\n').filter((l) => !l.startsWith('#'));
}
const line = (lines: string[], name: string, ...labels: string[]) =>
  lines.find((l) => (l.startsWith(`${name}{`) || l.startsWith(`${name} `)) && labels.every((x) => l.includes(x)));

describe('SRS metrics', () => {
  it('names the subject family by the first three tokens', () => {
    expect(subjectFamily('srs.adjustment.distribution-requested.vle')).toBe('srs.adjustment.distribution-requested');
    expect(subjectFamily('srs.person.merged')).toBe('srs.person.merged');
  });

  it('counts events published and consumed, by family, consumer and outcome', async () => {
    recordEventPublished('srs.adjustment.distribution-requested.vle', 'ok');
    recordEventPublished('srs.adjustment.distribution-requested.exams', 'ok');
    recordEventPublished('srs.person.merged', 'error');
    recordEventConsumed('wellbeing-consumer', 'ok');
    recordEventConsumed('vle-connector-t1', 'dead_letter');
    const lines = await scrape();
    expect(line(lines, 'srs_events_published_total', 'subject_family="srs.adjustment.distribution-requested"', 'outcome="ok"')).toMatch(/ 2$/);
    expect(line(lines, 'srs_events_published_total', 'subject_family="srs.person.merged"', 'outcome="error"')).toMatch(/ 1$/);
    expect(line(lines, 'srs_events_consumed_total', 'consumer="vle-connector-t1"', 'outcome="dead_letter"')).toMatch(/ 1$/);
    expect(lines.some((l) => l.includes('.vle"'))).toBe(false);
  });

  it('records document scans with the catalogue buckets', async () => {
    recordDocumentScan('clean', 0.2);
    recordDocumentScan('infected', 0.3);
    const lines = await scrape();
    expect(line(lines, 'srs_documents_scan_total', 'outcome="infected"')).toMatch(/ 1$/);
    expect(line(lines, 'srs_documents_scan_duration_seconds_count')).toMatch(/ 2$/);
    expect(line(lines, 'srs_documents_scan_duration_seconds_bucket', 'le="30"')).toBeDefined();
  });

  it('records reconcile runs, the last success, and outbox backlog per tenant', async () => {
    recordReconcileRun('ok', 1_700_000_000);
    recordReconcileRun('error', 1_700_000_015);
    recordOutboxBacklog('event', '00000000-0000-0000-0000-000000000001', 3, 42);
    const lines = await scrape();
    expect(line(lines, 'srs_worker_reconcile_runs_total', 'outcome="error"')).toMatch(/ 1$/);
    expect(line(lines, 'srs_worker_reconcile_last_success_timestamp_seconds')).toMatch(/ 1700000000$/);
    expect(line(lines, 'srs_outbox_pending', 'outbox="event"', 'tenant_id="00000000-0000-0000-0000-000000000001"')).toMatch(/ 3$/);
    expect(line(lines, 'srs_outbox_oldest_pending_age_seconds', 'outbox="event"')).toMatch(/ 42$/);
  });

  it('counts VLE instructions by action and outcome', async () => {
    recordVleInstruction('apply', 'failed');
    expect(line(await scrape(), 'srs_vle_instructions_total', 'action="apply"', 'outcome="failed"')).toMatch(/ 1$/);
  });

  it('reports audit-chain problems per chain and when the chains were last verified (BL-286)', async () => {
    recordAuditChainVerification('platform', 0);
    recordAuditChainVerification('00000000-0000-0000-0000-000000000001', 2);
    recordAuditChainsVerified(1_700_000_100);
    const lines = await scrape();
    expect(line(lines, 'srs_audit_chain_problems', 'chain="platform"')).toMatch(/ 0$/);
    expect(line(lines, 'srs_audit_chain_problems', 'chain="00000000-0000-0000-0000-000000000001"')).toMatch(/ 2$/);
    expect(line(lines, 'srs_audit_chain_last_verified_timestamp_seconds')).toMatch(/ 1700000100$/);
  });

  it('reports each dependency from its last probe; a throw counts as down', async () => {
    let dbUp = true;
    const probes = startDependencyProbes({
      database: () => Promise.resolve(dbUp),
      nats: () => Promise.reject(new Error('refused')),
    }, 60_000);
    await probes.probeNow();
    let lines = await scrape();
    expect(line(lines, 'srs_dependency_up', 'dependency="database"')).toMatch(/ 1$/);
    expect(line(lines, 'srs_dependency_up', 'dependency="nats"')).toMatch(/ 0$/);
    dbUp = false;
    await probes.probeNow();
    lines = await scrape();
    expect(line(lines, 'srs_dependency_up', 'dependency="database"')).toMatch(/ 0$/);
    probes.stop();
  });
});

/**
 * ADR-035 Guard 2: what this package emits matches the metrics catalogue that
 * check:alerts holds the alert rules to. Runs last, after the tests above have
 * recorded every helper once.
 */
describe('the metrics catalogue', () => {
  const catalogue = YAML.parse(readFileSync(new URL('../../../infra/k8s/base/observability/metrics-catalogue.yaml', import.meta.url), 'utf8')) as {
    targetLabels: string[];
    metrics: Array<{ name: string; type: string; source: string; labels?: Record<string, string | string[]> }>;
  };
  const srs = catalogue.metrics.filter((m) => m.source === 'srs');

  it('lists every SRS metric emitted, with no label it does not list, and nothing it lists is missing', async () => {
    const app = Fastify();
    httpServerMetrics(app);
    app.get('/students/:personId', () => ({ ok: true }));
    await app.ready();
    await app.inject({ method: 'GET', url: '/students/x' });
    await app.close();

    const series = (await scrape()).filter((l) => /^(srs_|http_server_request_duration)/.test(l));
    const emitted = new Map<string, Set<string>>();
    for (const l of series) {
      const m = /^([a-z_]+?)(_bucket|_count|_sum)?(?:\{([^}]*)\})?\s/.exec(l);
      if (!m) continue;
      const name = catalogue.metrics.some((c) => c.name === m[1] + (m[2] ?? '')) ? m[1] + (m[2] ?? '') : m[1];
      const labels = emitted.get(name) ?? new Set<string>();
      for (const k of (m[3] ?? '').matchAll(/([a-z_]+)="/g)) labels.add(k[1]);
      emitted.set(name, labels);
    }
    for (const [name, labels] of emitted) {
      const entry = srs.find((c) => c.name === name);
      expect(entry, `${name} is emitted but not in the catalogue`).toBeDefined();
      const allowed = new Set([...Object.keys(entry?.labels ?? {}), ...catalogue.targetLabels]);
      for (const l of labels) expect(allowed.has(l), `${name} carries label ${l}, which the catalogue does not list`).toBe(true);
    }
    for (const c of srs) expect(emitted.has(c.name), `${c.name} is catalogued but no helper emitted it`).toBe(true);
  });

  it('names the outboxes ADR-038 leaves: event (workflow retired into it), the two ledgers, and scheduled effects', () => {
    const outboxes: OutboxName[] = ['event', 'adjustment_distribution', 'delivery', 'scheduled_effect'];
    for (const name of ['srs_outbox_pending', 'srs_outbox_oldest_pending_age_seconds']) {
      expect(srs.find((c) => c.name === name)?.labels?.['outbox'], name).toEqual(outboxes);
    }
  });
});
