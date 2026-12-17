// OTel must be bootstrapped before any other import so instrumentation patches load first.
import './telemetry-worker.js';

import { createServer, type Server } from 'node:http';
import { hostname } from 'node:os';

import { assertEgressProxyConfig, assertNatsCredentials } from '@revelation-srs/auth';
import { assertDocumentScannerConfig, loadDocumentScannerConfig } from '@revelation-srs/documents';
import { recordOutboxBacklog, recordReconcileRun, startDependencyProbes } from '@revelation-srs/telemetry/metrics';
import { connectWorker, createSrsWorker, installWorkerRuntime } from '@revelation-srs/workflow';
import { sql } from 'drizzle-orm';

import { buildApp } from './app.js';
import { assertDocumentSignerConfig } from './platform/progression/document-signer.js';
import { loadConfig } from './config.js';
import { verifyAuditChains } from './platform/audit/chain-verifier.js';
import { TemporalWorkerSupervisor } from './platform/platform-controls/temporal-worker-supervisor.js';
import { clockNow } from './platform/clock.js';

/**
 * Temporal worker for Revelation SRS (ADR-024).
 *
 * Runs the review workflows and their database-backed activities, and the
 * reconciler that starts saved reviews, re-delivers saved decisions,
 * publishes saved workflow events and publishes any adjustment distribution
 * instructions still due. It builds the same service graph as the
 * API (so activities use the same domain services and rules) but does not
 * serve HTTP requests, apart from a small health endpoint.
 *
 * Environment: the API's variables, plus
 *   WORKER_HEALTH_PORT        (default 9466)
 *   RECONCILE_INTERVAL_MS     (default 15000; 0 disables the reconciler)
 *   EVENT_OUTBOX_RETENTION_DAYS (default 7: published events are purged hourly after this, ADR-038)
 *   EVENT_STREAM_MAX_AGE_DAYS (default 30: how long SRS_EVENTS keeps an event; set on connect, BL-573)
 *   AUDIT_VERIFY_INTERVAL_MS  (default 86400000, daily; 0 disables audit chain
 *                              verification, BL-286. The first run is a minute after start)
 *   METRICS_PORT              (default 9464: the SRS metrics, ADR-035)
 *   TEMPORAL_ADDRESS          when set (or TEMPORAL_EXECUTION_ENABLED=true), the Temporal worker runs beside
 *                             the reconcile loop, connecting in the background (BL-613); /ready needs it
 *                             running only when TEMPORAL_EXECUTION_ENABLED=true
 *   SDK_METRICS_PORT          (default 9465: the Temporal SDK's metrics; 0 turns them off)
 */

const config = loadConfig();
assertNatsCredentials('srs-worker', config.nodeEnv);
assertEgressProxyConfig('srs-worker', config.nodeEnv, config.egressProxyUrl);
assertDocumentSignerConfig('srs-worker', config.nodeEnv);
assertDocumentScannerConfig('srs-worker', config.nodeEnv, config.documentScanner ?? loadDocumentScannerConfig());
const namespace = config.temporalNamespace ?? 'srs-local';
const taskQueue = config.temporalTaskQueue ?? 'srs-workflows';
const reconcileIntervalMs = Number(process.env['RECONCILE_INTERVAL_MS'] ?? 15_000);
const auditVerifyIntervalMs = Number(process.env['AUDIT_VERIFY_INTERVAL_MS'] ?? 86_400_000);
const healthPort = Number(process.env['WORKER_HEALTH_PORT'] ?? 9466);
const identity = `srs-worker@${hostname()}:${config.releaseVersion}`;

const app = await buildApp(config);
await app.ready();

try {
  await app.eventBus.connect();
  app.log.info('NATS JetStream connected');
} catch (err) {
  app.log.warn({ err }, 'NATS connection failed - workflow events stay in the outbox until resolved');
}

// BL-613: the reconcile loop below runs in every deployment; the Temporal
// worker beside it only where Temporal is configured, connecting in the
// background and retrying while Temporal is unreachable. Runs already on
// Temporal (after a flag rollback) still need the worker, so a configured
// address is enough to start it.
const temporalExecutionEnabled = config.temporalExecutionEnabled ?? false;
const temporalWanted = temporalExecutionEnabled || Boolean(process.env['TEMPORAL_ADDRESS']);
// Before the first connection: the Temporal runtime is a process-wide singleton.
const sdkMetricsPort = temporalWanted ? installWorkerRuntime() : null;
const temporal = new TemporalWorkerSupervisor({
  wanted: temporalWanted,
  connect: async () => {
    const connection = await connectWorker(config.temporalAddress);
    const worker = await createSrsWorker({ connection, namespace, taskQueue, identity, activities: app.reviewActivitiesService.activities() });
    app.log.info({ namespace, taskQueue, identity, sdkMetricsPort }, 'Temporal worker created');
    return { worker, close: () => connection.close() };
  },
  log: app.log,
});
temporal.start();
if (!temporalWanted) app.log.info('No Temporal configured: running the reconcile loop only');


/** Sets the srs_outbox_* gauges for every tenant. A failure here is logged, not a failed reconcile. */
const recordOutboxBacklogs = async (): Promise<void> => {
  try {
    for (const tenantId of await app.adjustmentDispatcher.tenantIds()) {
      // Every domain event, workflow events included (ADR-038).
      const events = await app.eventOutbox.backlog(tenantId);
      recordOutboxBacklog('event', tenantId, events.pending, events.oldestAgeSeconds);
      const adjustments = await app.adjustmentDispatcher.backlog(tenantId);
      recordOutboxBacklog('adjustment_distribution', tenantId, adjustments.pending, adjustments.oldestAgeSeconds);
      const delivery = await app.deliveryService.backlog(tenantId);
      recordOutboxBacklog('delivery', tenantId, delivery.pending, delivery.oldestAgeSeconds);
      // Effective-dated changes due but not yet applied (ADR-037 item 5).
      const effects = await app.enrolmentService.effectBacklog(tenantId);
      recordOutboxBacklog('scheduled_effect', tenantId, effects.pending, effects.oldestAgeSeconds);
    }
  } catch (err) {
    app.log.warn({ err }, 'Outbox backlog metrics not updated');
  }
};

let lastReconcile: { at: string; ok: boolean; result?: unknown; error?: string } | null = null;
let reconciling = false;
const reconcile = async (): Promise<void> => {
  if (reconciling) return;
  reconciling = true;
  try {
    const workflows = await app.workflowReconciler.runOnce();
    // Adjustment instructions left unpublished (bus down, or the API stopped
    // between commit and publish) — see AdjustmentDistributionDispatcher.
    const adjustmentInstructions = await app.adjustmentDispatcher.drain();
    // The SRS is the 'exams' target; apply any withdrawals still outstanding,
    // and add approved adjustments to entries generated before them (BL-058).
    let examWithdrawals = 0;
    let examAdditions = 0;
    // Adjustments of enrolments that have ended (ADR-034 item 7).
    let adjustmentsEnded = 0;
    for (const tenantId of await app.adjustmentDispatcher.tenantIds()) {
      adjustmentsEnded += (await app.adjustmentWithdrawalService.withdrawForEndedEnrolments(tenantId)).withdrawn;
      examWithdrawals += await app.examEntryService.applyExamWithdrawals(tenantId);
      examAdditions += await app.examEntryService.applyExamAdditions(tenantId);
    }
    // Daily overdue digests for manual adjustment task queues.
    const overdueNotices = (await app.adjustmentTaskNoticeService.sendAll()).length;
    // Connected delivery-ledger items not yet published.
    const deliveryItems = await app.deliveryService.drain();
    // Right-to-study expiry warnings and UKVI alerts (D-17): idempotent, so running often is safe.
    // Effective-dated enrolment changes that took effect since the last run (ADR-037 item 5).
    let scheduledEffects = 0;
    for (const tenantId of await app.adjustmentDispatcher.tenantIds()) scheduledEffects += await app.enrolmentService.applyDueEffects(tenantId);
    let rightToStudy = { warned: 0, alerts: 0 };
    for (const tenantId of await app.adjustmentDispatcher.tenantIds()) {
      const r = await app.rightToStudyService.scanExpiry(tenantId);
      rightToStudy = { warned: rightToStudy.warned + r.warned, alerts: rightToStudy.alerts + r.alerts };
    }
    // Registration periods past their close date, where the tenant closes them automatically (BL-463).
    let registrationPeriodsClosed = 0;
    for (const tenantId of await app.adjustmentDispatcher.tenantIds()) registrationPeriodsClosed += await app.registrationPeriodService.closeOverduePeriods(tenantId);
    // Leavers whose closure did not open when they left (BL-230).
    let leaverClosuresOpened = 0;
    for (const tenantId of await app.adjustmentDispatcher.tenantIds()) leaverClosuresOpened += await app.statusCaseService.openMissingLeaverClosures(tenantId);
    // Case deadlines (ADR-039, ADR-041): warn, then mark missed and publish the miss.
    const caseDeadlines = await app.caseDeadlineService.sweep();
    // Automated outcomes referred to a person whose review has not started (ADR-040 4).
    let outcomeReviews = 0;
    for (const tenantId of await app.adjustmentDispatcher.tenantIds()) outcomeReviews += await app.automatedOutcomeGate.startReviews(tenantId);
    const result = { ...workflows, adjustmentInstructions, adjustmentsEnded, examWithdrawals, examAdditions, overdueNotices, deliveryItems, scheduledEffects, rightToStudy, registrationPeriodsClosed, leaverClosuresOpened, caseDeadlines, outcomeReviews };
    const at = clockNow();
    lastReconcile = { at: at.toISOString(), ok: true, result };
    recordReconcileRun('ok', at.getTime() / 1000);
  } catch (err) {
    const at = clockNow();
    lastReconcile = { at: at.toISOString(), ok: false, error: err instanceof Error ? err.message : String(err) };
    recordReconcileRun('error', at.getTime() / 1000);
    app.log.error({ err }, 'Workflow reconciliation failed');
  } finally {
    await recordOutboxBacklogs();
    reconciling = false;
  }
};
const reconcileTimer = reconcileIntervalMs > 0 ? setInterval(() => void reconcile(), reconcileIntervalMs) : null;

// Audit chain verification (BL-286): a failure to run is logged; a run that
// stops altogether alerts through AuditChainVerificationStale.
let verifyingAudit = false;
const verifyAudit = async (): Promise<void> => {
  if (verifyingAudit) return;
  verifyingAudit = true;
  try {
    await verifyAuditChains(app.audit, await app.adjustmentDispatcher.tenantIds(), app.log);
  } catch (err) {
    app.log.error({ err }, 'Audit chain verification failed');
  } finally {
    verifyingAudit = false;
  }
};
// Published domain events leave the outbox after EVENT_OUTBOX_RETENTION_DAYS
// (ADR-038): their payloads carry personal data, and the stream keeps its copy.
const purgeOutbox = async (): Promise<void> => {
  try {
    const deleted = await app.eventOutbox.purge(config.eventOutboxRetentionDays);
    if (deleted > 0) app.log.info({ deleted, retentionDays: config.eventOutboxRetentionDays }, 'Purged published events from the outbox');
  } catch (err) {
    app.log.warn({ err }, 'Event outbox purge failed');
  }
};
const purgeTimer = setInterval(() => void purgeOutbox(), 3_600_000);

const auditVerifyTimers = auditVerifyIntervalMs > 0
  ? [setTimeout(() => void verifyAudit(), 60_000), setInterval(() => void verifyAudit(), auditVerifyIntervalMs)]
  : [];

// Readiness means the worker is polling its queue, not just that a port is open.
const health: Server = createServer((req, res) => {
  const ready = temporal.ready(temporalExecutionEnabled);
  res.writeHead(req.url === '/ready' && !ready ? 503 : 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ temporal: temporal.state, temporalExecutionEnabled, namespace, taskQueue, identity, lastReconcile }));
});
health.listen(healthPort, '0.0.0.0');

// srs_dependency_up for the worker (ADR-035): Temporal is up while its worker runs.
const probes = startDependencyProbes({
  database: async () => { await app.db.execute(sql`SELECT 1`); return true; },
  nats: () => Promise.resolve(app.eventBus.isConnected()),
  ...(temporalWanted ? { temporal: () => Promise.resolve(temporal.state === 'running') } : {}),
});

let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'Stopping the worker');
  if (reconcileTimer) clearInterval(reconcileTimer);
  for (const t of auditVerifyTimers) clearTimeout(t);
  clearInterval(purgeTimer);
  // Stops polling and waits for in-flight activities, up to the SDK's grace time.
  await temporal.shutdown();
  probes.stop();
  health.close();
  await app.close();
  await app.eventBus.close();
  app.log.info('Worker stopped');
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => void shutdown(signal));
}
