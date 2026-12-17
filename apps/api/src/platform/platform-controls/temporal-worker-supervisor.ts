/**
 * Runs the Temporal worker beside the reconcile loop without making the
 * loop depend on it (BL-613). The reconcile loop (outbox relay, ledger
 * dispatch, audit verification, case-deadline sweep) must run in every
 * deployment, so the worker process starts it first and never waits for
 * Temporal:
 *
 *   - wanted: false  no Temporal address is configured and execution is off;
 *                    the worker is never started (state 'disabled');
 *   - otherwise      it connects in the background, retrying every retryMs
 *                    while Temporal is unreachable (state 'connecting'), and
 *                    runs once connected ('running'). Workflows already on
 *                    Temporal (after a flag rollback) still finish.
 *
 * Readiness needs the worker running only when Temporal execution is on.
 */
export type TemporalWorkerState = 'disabled' | 'connecting' | 'running' | 'stopped' | 'failed';

export interface RunnableWorker {
  run(): Promise<void>;
  shutdown(): void;
  getState(): string;
}

export interface TemporalWorkerSupervisorOptions {
  wanted: boolean;
  connect: () => Promise<{ worker: RunnableWorker; close: () => Promise<void> }>;
  retryMs?: number;
  log: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void; error(obj: object, msg: string): void };
}

export class TemporalWorkerSupervisor {
  #state: TemporalWorkerState;
  #worker: RunnableWorker | null = null;
  #close: (() => Promise<void>) | null = null;
  #running: Promise<void> | null = null;
  #retry: NodeJS.Timeout | null = null;
  #stopping = false;

  constructor(private readonly opts: TemporalWorkerSupervisorOptions) {
    this.#state = opts.wanted ? 'connecting' : 'disabled';
  }

  get state(): TemporalWorkerState { return this.#state; }

  /** Starts trying; returns at once. */
  start(): void {
    if (this.opts.wanted) void this.#attempt();
  }

  async #attempt(): Promise<void> {
    if (this.#stopping) return;
    try {
      const { worker, close } = await this.opts.connect();
      if (this.#stopping) { await close(); return; }
      this.#worker = worker;
      this.#close = close;
      this.#state = 'running';
      this.opts.log.info({}, 'Temporal worker running');
      this.#running = worker.run().then(
        () => { this.#state = 'stopped'; },
        (err: unknown) => { this.#state = 'failed'; this.opts.log.error({ err }, 'Temporal worker stopped with an error'); },
      );
    } catch (err) {
      this.opts.log.warn({ err, retryMs: this.opts.retryMs ?? 30_000 }, 'Temporal is unreachable; the reconcile loop runs, and the worker connects when it can');
      this.#retry = setTimeout(() => void this.#attempt(), this.opts.retryMs ?? 30_000);
    }
  }

  /** Readiness: the worker must be running only when Temporal execution is on. */
  ready(executionEnabled: boolean): boolean {
    return !executionEnabled || this.#state === 'running';
  }

  /** Stops retrying, drains the worker if it runs, and closes its connection. */
  async shutdown(): Promise<void> {
    this.#stopping = true;
    if (this.#retry) clearTimeout(this.#retry);
    this.#worker?.shutdown();
    await this.#running;
    await this.#close?.();
    if (this.#state === 'connecting') this.#state = 'stopped';
  }
}
