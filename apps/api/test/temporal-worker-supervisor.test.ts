/**
 * BL-613: the worker's reconcile loop never waits for Temporal. The
 * supervisor starts the Temporal worker only where Temporal is wanted,
 * retries in the background while it is unreachable, and needs it running
 * for readiness only when Temporal execution is on.
 */
import { describe, expect, it, vi } from 'vitest';

import { TemporalWorkerSupervisor, type RunnableWorker } from '../src/platform/platform-controls/temporal-worker-supervisor.js';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function fakeWorker() {
  let stop!: () => void;
  const done = new Promise<void>((r) => { stop = r; });
  const worker: RunnableWorker & { shutdownCalls: number } = {
    shutdownCalls: 0,
    run: () => done,
    shutdown() { this.shutdownCalls += 1; stop(); },
    getState: () => 'RUNNING',
  };
  return worker;
}
const until = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5)); };

describe('the Temporal worker supervisor (BL-613)', () => {
  it('with no Temporal wanted, never connects, and the worker is ready unless execution is on', () => {
    const connect = vi.fn();
    const s = new TemporalWorkerSupervisor({ wanted: false, connect, log });
    s.start();
    expect(connect).not.toHaveBeenCalled();
    expect(s.state).toBe('disabled');
    expect(s.ready(false)).toBe(true);
    expect(s.ready(true)).toBe(false);
  });

  it('retries in the background while Temporal is unreachable, then runs; readiness follows when execution is on', async () => {
    const worker = fakeWorker();
    const close = vi.fn(() => Promise.resolve());
    let attempts = 0;
    const s = new TemporalWorkerSupervisor({
      wanted: true, retryMs: 5, log,
      connect: () => { attempts += 1; return attempts < 3 ? Promise.reject(new Error('unreachable')) : Promise.resolve({ worker, close }); },
    });
    s.start();
    // start() returns at once: the reconcile loop is not held up.
    expect(s.state).toBe('connecting');
    expect(s.ready(true)).toBe(false);
    expect(s.ready(false)).toBe(true);
    await until(() => s.state === 'running');
    expect(attempts).toBe(3);
    expect(s.ready(true)).toBe(true);

    await s.shutdown();
    expect(worker.shutdownCalls).toBe(1);
    expect(close).toHaveBeenCalledOnce();
    expect(s.state).toBe('stopped');
  });

  it('shutting down while still connecting stops the retries', async () => {
    const connect = vi.fn(() => Promise.reject(new Error('unreachable')));
    const s = new TemporalWorkerSupervisor({ wanted: true, retryMs: 5, connect, log });
    s.start();
    await until(() => connect.mock.calls.length >= 1);
    await s.shutdown();
    const calls = connect.mock.calls.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(connect.mock.calls.length).toBe(calls);
    expect(s.state).toBe('stopped');
  });
});
