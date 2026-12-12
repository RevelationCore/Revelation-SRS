// OTel must be bootstrapped before any other import.
import './telemetry.js';

import { assertNatsCredentials } from '@revelation-srs/auth';
import { httpProbe, startDependencyProbes } from '@revelation-srs/telemetry/metrics';
import { sql } from 'drizzle-orm';
import pino from 'pino';

import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { AttendanceEventConsumer } from './consumers/consumer.js';
import { createAttendanceDb } from './db/client.js';

const config  = loadConfig();
assertNatsCredentials('srs-attendance', config.nodeEnv);
const log     = pino({ level: config.logLevel });
const fastify = await buildApp(config);
const db      = createAttendanceDb(config.databaseUrl, { statementTimeoutMs: 30_000, idleInTransactionTimeoutMs: 60_000 });
const consumer = new AttendanceEventConsumer(config.natsUrl, db, log);

// srs_dependency_up (ADR-035): the database as /ready checks it, the event consumer's connection, and the SRS API.
startDependencyProbes({
  database: async () => { await db.execute(sql`SELECT 1`); return true; },
  nats: () => Promise.resolve(consumer.isConnected()),
  srs_api: httpProbe(`${config.srsApiUrl.replace(/\/$/, '')}/health`),
});

const shutdown = async (signal: string): Promise<void> => {
  fastify.log.info({ signal }, 'Shutting down attendance service');
  await consumer.close();
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT',  () => { void shutdown('SIGINT'); });

try {
  await fastify.listen({ port: config.port, host: '0.0.0.0' });
  fastify.log.info({ port: config.port }, 'Attendance service listening');

  // Start event consumer after HTTP server is ready.
  // NATS connection errors are logged but do not prevent the HTTP server
  // from serving health/readiness probes.
  consumer.connect().then(() => consumer.start()).catch((err: unknown) => {
    fastify.log.error({ err }, 'Failed to start NATS consumer — running without event ingestion');
  });
} catch (err) {
  fastify.log.error(err, 'Failed to start attendance service');
  process.exit(1);
}
