/**
 * The SRS metrics in the ADR-035 catalogue (item 4), as typed helpers.
 *
 * This entry point imports only @opentelemetry/api, so leaf packages (for
 * example @revelation-srs/documents) can record metrics without loading the
 * SDK. Instruments are created on first use, from whichever MeterProvider is
 * global at that moment: startTelemetry must run first (each service's
 * telemetry shim is its entry point's first import), or the instruments are
 * no-ops.
 *
 * Label values are closed sets or bounded identifiers. No helper takes a
 * person identifier, a raw path or free text; only the outbox gauges
 * (tenant_id) and the audit-chain gauge (chain) carry a tenant, which is
 * bounded by the number of tenants.
 */
import { metrics, type Attributes, type Counter, type Gauge, type Histogram, type ObservableGauge } from '@opentelemetry/api';

const METER = '@revelation-srs/telemetry';

export type PublishOutcome = 'ok' | 'error';
export type ConsumeOutcome = 'ok' | 'retry' | 'dead_letter';
export type ScanOutcome = 'clean' | 'infected' | 'error';
export type ReconcileOutcome = 'ok' | 'error';
/**
 * The outbox a srs_outbox_* gauge describes (ADR-035, amended by ADR-038):
 * 'event' is the one domain-event outbox (workflow events included);
 * 'scheduled_effect' is ADR-037's effective-dated changes awaiting their effects.
 */
export type OutboxName = 'event' | 'adjustment_distribution' | 'delivery' | 'scheduled_effect';
export type VleAction = 'apply' | 'withdraw';
export type VleOutcome = 'ok' | 'failed' | 'retry';

export const DOCUMENT_SCAN_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

interface Instruments {
  eventsPublished: Counter;
  eventsConsumed: Counter;
  scans: Counter;
  scanDuration: Histogram;
  reconcileRuns: Counter;
  reconcileLastSuccess: Gauge;
  outboxPending: Gauge;
  outboxOldestAge: Gauge;
  vleInstructions: Counter;
  auditChainProblems: Gauge;
  auditChainLastVerified: Gauge;
  dependencyUp: ObservableGauge;
}

let instruments: Instruments | undefined;
const dependencyState = new Map<string, 0 | 1>();

function get(): Instruments {
  if (instruments) return instruments;
  const meter = metrics.getMeter(METER);
  const dependencyUp = meter.createObservableGauge('srs_dependency_up', {
    description: '1 when the dependency answered its readiness check at the last probe, else 0',
  });
  dependencyUp.addCallback((result) => {
    for (const [dependency, up] of dependencyState) result.observe(up, { dependency });
  });
  instruments = {
    eventsPublished: meter.createCounter('srs_events_published_total', { description: 'Domain events published to JetStream, by subject family and outcome' }),
    eventsConsumed: meter.createCounter('srs_events_consumed_total', { description: 'Domain events handled by a JetStream consumer, by durable name and outcome' }),
    scans: meter.createCounter('srs_documents_scan_total', { description: 'Malware scans of uploaded documents, by outcome' }),
    scanDuration: meter.createHistogram('srs_documents_scan_duration_seconds', {
      unit: 's', description: 'Duration of malware scans', advice: { explicitBucketBoundaries: DOCUMENT_SCAN_BUCKETS },
    }),
    reconcileRuns: meter.createCounter('srs_worker_reconcile_runs_total', { description: 'Worker reconcile loop runs, by outcome' }),
    reconcileLastSuccess: meter.createGauge('srs_worker_reconcile_last_success_timestamp_seconds', { unit: 's', description: 'When the reconcile loop last completed, as a Unix time' }),
    outboxPending: meter.createGauge('srs_outbox_pending', { description: 'Rows waiting to be published, set by the reconcile loop' }),
    outboxOldestAge: meter.createGauge('srs_outbox_oldest_pending_age_seconds', { unit: 's', description: 'Age of the oldest row waiting to be published, set by the reconcile loop' }),
    vleInstructions: meter.createCounter('srs_vle_instructions_total', { description: 'Adjustment instructions handled by the VLE connector, by action and outcome' }),
    auditChainProblems: meter.createGauge('srs_audit_chain_problems', { description: 'Problems the last verification found in an audit chain and its seals (BL-286); any is a security incident' }),
    auditChainLastVerified: meter.createGauge('srs_audit_chain_last_verified_timestamp_seconds', { unit: 's', description: 'When the audit chains were last verified in full, as a Unix time' }),
    dependencyUp,
  };
  return instruments;
}

/** The first three tokens of a subject: `srs.adjustment.distribution-requested.vle` is `srs.adjustment.distribution-requested`. */
export function subjectFamily(subject: string): string {
  return subject.split('.').slice(0, 3).join('.');
}

export function recordEventPublished(subject: string, outcome: PublishOutcome): void {
  get().eventsPublished.add(1, { subject_family: subjectFamily(subject), outcome });
}

export function recordEventConsumed(consumer: string, outcome: ConsumeOutcome): void {
  get().eventsConsumed.add(1, { consumer, outcome });
}

export function recordDocumentScan(outcome: ScanOutcome, durationSeconds: number): void {
  const i = get();
  i.scans.add(1, { outcome });
  i.scanDuration.record(durationSeconds);
}

/** Records one reconcile run; a success also sets the last-success time (seconds since the epoch). */
export function recordReconcileRun(outcome: ReconcileOutcome, atSeconds: number): void {
  const i = get();
  i.reconcileRuns.add(1, { outcome });
  if (outcome === 'ok') i.reconcileLastSuccess.record(atSeconds);
}

export function recordOutboxBacklog(outbox: OutboxName, tenantId: string, pending: number, oldestPendingAgeSeconds: number): void {
  const i = get();
  const attributes: Attributes = { outbox, tenant_id: tenantId };
  i.outboxPending.record(pending, attributes);
  i.outboxOldestAge.record(oldestPendingAgeSeconds, attributes);
}

/**
 * One chain's verification result (BL-286). `chain` is the tenant UUID, or
 * 'platform' for the NULL-tenant chain: bounded by the number of tenants.
 */
export function recordAuditChainVerification(chain: string, problems: number): void {
  get().auditChainProblems.record(problems, { chain });
}

/** Every chain has been verified; the time is seconds since the epoch. */
export function recordAuditChainsVerified(atSeconds: number): void {
  get().auditChainLastVerified.record(atSeconds);
}

export function recordVleInstruction(action: VleAction, outcome: VleOutcome): void {
  get().vleInstructions.add(1, { action, outcome });
}

/** A readiness check: resolves true when the dependency answered. A throw counts as down. */
export type DependencyProbe = () => Promise<boolean>;

export const DEPENDENCY_PROBE_INTERVAL_MS = 15_000;

/**
 * Probes each dependency now and every 15 s, and reports srs_dependency_up
 * from the last result (the scrape never waits on a probe). Use the same
 * checks as the service's /ready. The timer does not hold the process open.
 * Returns a function that stops probing; `probeNow` runs one round (tests).
 */
export function startDependencyProbes(
  probes: Record<string, DependencyProbe>,
  intervalMs: number = DEPENDENCY_PROBE_INTERVAL_MS,
): { stop: () => void; probeNow: () => Promise<void> } {
  get();
  // A round still running is shared, not started twice.
  let inFlight: Promise<void> | null = null;
  const probeNow = (): Promise<void> => {
    inFlight ??= Promise.all(Object.entries(probes).map(async ([dependency, probe]) => {
      let up = false;
      try { up = await probe(); } catch { up = false; }
      dependencyState.set(dependency, up ? 1 : 0);
    })).then(() => undefined).finally(() => { inFlight = null; });
    return inFlight;
  };
  void probeNow();
  const timer = setInterval(() => { void probeNow(); }, intervalMs);
  timer.unref();
  return { stop: () => { clearInterval(timer); }, probeNow };
}

/** A probe that is up when GET url answers 2xx within the timeout. */
export function httpProbe(url: string, timeoutMs = 1_500): DependencyProbe {
  return async () => (await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })).ok;
}
