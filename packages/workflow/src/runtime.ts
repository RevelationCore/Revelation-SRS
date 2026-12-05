import { Runtime } from '@temporalio/worker';

/** The Temporal SDK's own metrics port on the worker, named sdk-metrics (ADR-035 item 1). */
export const DEFAULT_SDK_METRICS_PORT = 9465;

/** The port for the SDK's metrics: the option, then SDK_METRICS_PORT, then 9465. 0 turns them off. */
export function resolveSdkMetricsPort(option?: number, env: NodeJS.ProcessEnv = process.env): number {
  if (option !== undefined) return option;
  const raw = env['SDK_METRICS_PORT'];
  if (raw === undefined || raw === '') return DEFAULT_SDK_METRICS_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`SDK_METRICS_PORT must be a port number, not '${raw}'`);
  return port;
}

/**
 * Installs the Temporal runtime with its Prometheus exporter, so the SDK's
 * temporal_* metrics (workflow and activity outcomes, task latency, poller
 * state) are served on their own port (ADR-035 items 1 and 4). Call once,
 * before connectWorker: the runtime is a process-wide singleton and the first
 * connection installs a default one without metrics. Returns the port, or
 * null when off.
 */
export function installWorkerRuntime(options: { sdkMetricsPort?: number; host?: string } = {}): number | null {
  const port = resolveSdkMetricsPort(options.sdkMetricsPort);
  if (port === 0) return null;
  Runtime.install({
    telemetryOptions: {
      metrics: { prometheus: { bindAddress: `${options.host ?? '0.0.0.0'}:${port}` } },
    },
  });
  return port;
}
