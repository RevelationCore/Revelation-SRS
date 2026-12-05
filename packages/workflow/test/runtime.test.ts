import { describe, expect, it } from 'vitest';

import { DEFAULT_SDK_METRICS_PORT, installWorkerRuntime, resolveSdkMetricsPort } from '../src/runtime.js';

/** ADR-035 items 1 and 4 (BL-421): the worker serves the Temporal SDK's metrics on 9465, named sdk-metrics. */
describe('installWorkerRuntime', () => {
  it('takes the port from SDK_METRICS_PORT, defaults to 9465, and refuses a non-port', () => {
    expect(resolveSdkMetricsPort(undefined, {})).toBe(DEFAULT_SDK_METRICS_PORT);
    expect(resolveSdkMetricsPort(undefined, { SDK_METRICS_PORT: '9500' })).toBe(9500);
    expect(resolveSdkMetricsPort(undefined, { SDK_METRICS_PORT: '0' })).toBe(0);
    expect(() => resolveSdkMetricsPort(undefined, { SDK_METRICS_PORT: 'x' })).toThrow(/SDK_METRICS_PORT/);
    expect(installWorkerRuntime({ sdkMetricsPort: 0 })).toBeNull();
  });

  it('serves the SDK metrics for Prometheus on the given port', async () => {
    const port = 21000 + Math.floor(Math.random() * 1000);
    expect(installWorkerRuntime({ sdkMetricsPort: port, host: '127.0.0.1' })).toBe(port);
    // The exporter's server starts on the runtime's own thread.
    let res: Response | undefined;
    for (let i = 0; i < 30 && !res; i++) {
      res = await fetch(`http://127.0.0.1:${port}/metrics`).catch(async () => { await new Promise((r) => setTimeout(r, 100)); return undefined; });
    }
    if (!res) throw new Error(`nothing served on ${port}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type') ?? '').toMatch(/text\/plain/);
  });
});
