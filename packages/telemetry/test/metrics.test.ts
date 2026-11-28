import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startTelemetry, type Telemetry } from '../src/index.js';
import {
  recordDocumentScan, recordEventConsumed, recordEventPublished, recordOutboxBacklog, recordReconcileRun,
  recordVleInstruction, startDependencyProbes, subjectFamily,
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
    recordOutboxBacklog('workflow', '00000000-0000-0000-0000-000000000001', 3, 42);
    const lines = await scrape();
    expect(line(lines, 'srs_worker_reconcile_runs_total', 'outcome="error"')).toMatch(/ 1$/);
    expect(line(lines, 'srs_worker_reconcile_last_success_timestamp_seconds')).toMatch(/ 1700000000$/);
    expect(line(lines, 'srs_outbox_pending', 'outbox="workflow"', 'tenant_id="00000000-0000-0000-0000-000000000001"')).toMatch(/ 3$/);
    expect(line(lines, 'srs_outbox_oldest_pending_age_seconds', 'outbox="workflow"')).toMatch(/ 42$/);
  });

  it('counts VLE instructions by action and outcome', async () => {
    recordVleInstruction('apply', 'failed');
    expect(line(await scrape(), 'srs_vle_instructions_total', 'action="apply"', 'outcome="failed"')).toMatch(/ 1$/);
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
