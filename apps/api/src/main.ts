// OTel must be bootstrapped before any other import so instrumentation patches load first.
import './telemetry.js';

import { assertEgressProxyConfig, assertNatsCredentials } from '@revelation-srs/auth';
import { assertDocumentScannerConfig, loadDocumentScannerConfig } from '@revelation-srs/documents';
import { startDependencyProbes } from '@revelation-srs/telemetry/metrics';

import { assertPublicVerifyIpKey, loadConfig } from './config.js';
import { buildApp } from './app.js';
import { assertDocumentSignerConfig } from './platform/progression/document-signer.js';
import { apiDependencyProbes } from './routes/health.js';

const config = loadConfig();
assertNatsCredentials('srs-api', config.nodeEnv);
assertDocumentScannerConfig('srs-api', config.nodeEnv, config.documentScanner ?? loadDocumentScannerConfig());
assertPublicVerifyIpKey('srs-api', config.nodeEnv, config.publicVerifyIpKey);
assertEgressProxyConfig('srs-api', config.nodeEnv, config.egressProxyUrl);
assertDocumentSignerConfig('srs-api', config.nodeEnv);
const app    = await buildApp(config);

// Connect event bus (non-blocking on startup failure in dev to allow health check to pass)
try {
  await app.eventBus.connect();
  app.log.info('NATS JetStream connected');
} catch (err) {
  app.log.warn({ err }, 'NATS connection failed - event publishing unavailable until resolved');
}

startDependencyProbes(apiDependencyProbes(app));

const address = await app.listen({ port: config.port, host: '0.0.0.0' });
app.log.info({ address }, 'SRS API listening');

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, 'Shutdown signal received');
  await app.close();
  await app.eventBus.close();
  process.exit(0);
}

// Graceful shutdown
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}
