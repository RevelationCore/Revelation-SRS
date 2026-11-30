// OTel must be bootstrapped before any other import.
import './telemetry.js';

import { pino } from 'pino';
import { assertEgressProxyConfig, assertNatsCredentials } from '@revelation-srs/service-client';
import { httpProbe, startDependencyProbes } from '@revelation-srs/telemetry/metrics';
import { sql } from 'drizzle-orm';

import { buildApp } from './app.js';
import { assertVleSrsClientConfig, loadConfig } from './config.js';
import { VleEventConsumer } from './consumers/vle-event-consumer.js';
import { ReconciliationService } from './reliability/reconciliation-service.js';
import { HttpSrsAcknowledgementClient } from './srs-client/acknowledgement-client.js';
import { createSrsTokenSource } from './srs-client/service-tokens.js';

async function main(): Promise<void> {
  const config = loadConfig();
  assertNatsCredentials('srs-vle-adapter', config.nodeEnv);
  assertEgressProxyConfig('srs-vle-adapter', config.nodeEnv, config.egressProxyUrl);
  assertVleSrsClientConfig(config.nodeEnv, config.srsClient);
  const srsTokens = createSrsTokenSource(config.srsClient);
  const app    = await buildApp(config, { srsTokens });

  await app.listen({ port: config.port, host: '0.0.0.0' });
  app.log.info(`VLE connector listening on port ${config.port}`);
  app.log.info(`Endpoint safety class: ${config.endpointSafetyClass}`);
  app.log.info(`VLE endpoint: ${config.vleEndpointUrl} (platform: ${config.vlePlatform})`);

  // The consumer and reconciler take a pino logger (special-category data is
  // never logged; handlers log identifiers only).
  const log = pino({ level: config.logLevel });
  const srsAckClient = new HttpSrsAcknowledgementClient(config.srsApiUrl, srsTokens, config.tenantId);

  let consumer: VleEventConsumer | null = null;
  if (config.consumerEnabled) {
    consumer = new VleEventConsumer(config.natsUrl, app.vleDb, config.tenantId, log, {
      vleClient:      app.vleClient,
      srsAckClient,
      platformDriver: app.platformDriver,
      maxAttempts:    config.retryMaxAttempts,
      streamName:     config.vleEventStream,
    });
    await consumer.connect();
    await consumer.start();
  } else {
    app.log.warn('VLE_CONSUMER_ENABLED=false — not consuming SRS events');
  }

  // srs_dependency_up (ADR-035). With the consumer off, NATS is not a dependency.
  startDependencyProbes({
    database: async () => { await app.vleDb.execute(sql`SELECT 1`); return true; },
    ...(consumer ? { nats: () => Promise.resolve(consumer?.isConnected() ?? false) } : {}),
    srs_api: httpProbe(`${config.srsApiUrl.replace(/\/$/, '')}/health`),
  });

  // Re-acknowledge applied-but-unacknowledged adjustments, and re-assert
  // students' VLE accommodations so assessments added since are covered.
  const reconciliation = new ReconciliationService(
    app.vleDb, config.tenantId, app.vleClient, srsAckClient, undefined, log, app.platformDriver,
  );
  let running = false;
  const timer = config.reconcileIntervalMs > 0
    ? setInterval(() => {
        if (running) return;
        running = true;
        void (async () => {
          try {
            await reconciliation.reconcileAdjustments();
            await reconciliation.reconcileAdjustmentCoverage();
          } catch (err) {
            app.log.error({ err }, 'Adjustment reconciliation failed');
          } finally {
            running = false;
          }
        })();
      }, config.reconcileIntervalMs)
    : null;

  const shutdown = async (): Promise<void> => {
    if (timer) clearInterval(timer);
    await consumer?.close();
    await app.close();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
