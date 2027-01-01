import type { CityClient } from '@golden-hour/city-client';
import type { RecordsService } from '../records/records.js';
import type { EventStore } from './eventStore.js';
import type { EventHandler, IncomingEvent, StoredEventRow } from './types.js';
import { maskPhoneNumbers } from '../records/privacy.js';

export interface EventWorkerOptions {
  eventStore: EventStore;
  records: RecordsService;
  cityClient: CityClient;
  handler: EventHandler;
  concurrency?: number;
  maxAttempts?: number;
  logger?: {
    info: (obj: unknown, msg?: string) => void;
    warn: (obj: unknown, msg?: string) => void;
    error: (obj: unknown, msg?: string) => void;
  };
}

export class EventWorker {
  private readonly concurrency: number;
  private readonly maxAttempts: number;
  private readonly logger: NonNullable<EventWorkerOptions['logger']>;
  private readonly retryTimers = new Set<NodeJS.Timeout>();
  private inFlightCount = 0;
  private stopped = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private draining = false;

  constructor(private readonly opts: EventWorkerOptions) {
    this.concurrency = opts.concurrency ?? 8;
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.logger = opts.logger ?? {
      info: (o, m) => console.log(maskPhoneNumbers(m ?? ''), maskPhoneNumbers(JSON.stringify(o))),
      warn: (o, m) => console.warn(maskPhoneNumbers(m ?? ''), maskPhoneNumbers(JSON.stringify(o))),
      error: (o, m) => console.error(maskPhoneNumbers(m ?? ''), maskPhoneNumbers(JSON.stringify(o))),
    };
  }

  start(): void {
    this.stopped = false;
    this.kick();
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => this.kick(), 1500);
      this.pollTimer.unref?.();
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const timer of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
  }

  get isAlive(): boolean {
    return !this.stopped;
  }

  get activeInFlight(): number {
    return this.inFlightCount;
  }

  kick(): void {
    if (this.stopped || this.draining) return;
    this.draining = true;

    try {
      const availableSlots = this.concurrency - this.inFlightCount;
      if (availableSlots <= 0) return;

      const batch = this.opts.eventStore.claimNextEvents(availableSlots);
      for (const row of batch) {
        this.inFlightCount += 1;
        void this.processRow(row).finally(() => {
          this.inFlightCount -= 1;
          if (!this.stopped) {
            setImmediate(() => this.kick());
          }
        });
      }
    } finally {
      this.draining = false;
    }
  }

  async waitForIdle(timeoutMs = 15_000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const counts = this.opts.eventStore.countByStatus();
      if (this.inFlightCount === 0 && (counts.new ?? 0) === 0 && (counts.processing ?? 0) === 0) {
        return;
      }
      this.kick();
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  async recoverOnBoot(): Promise<{ requeued: number; caughtUp: number }> {
    const requeued = this.opts.eventStore.resetInFlightOnBoot();
    let caughtUp = 0;

    const activeRuns = this.opts.records.getActiveRuns();
    for (const run of activeRuns) {
      try {
        const afterN = Math.max(run.last_event_n, this.opts.eventStore.getMaxEventN(run.run_id));
        const inbox = await this.opts.cityClient.getInbox(run.run_id, afterN);
        if (Array.isArray(inbox.events)) {
          for (const ev of inbox.events) {
            const { inserted } = this.opts.eventStore.insertEvent(ev as IncomingEvent);
            if (inserted) caughtUp += 1;
          }
        }
      } catch (err) {
        this.logger.warn(
          { run_id: run.run_id, err: err instanceof Error ? err.message : String(err) },
          'Failed inbox catch-up during boot recovery',
        );
      }
    }

    this.logger.info({ requeued, caughtUp, activeRuns: activeRuns.length }, 'Boot recovery complete');
    this.kick();
    return { requeued, caughtUp };
  }

  private async processRow(row: StoredEventRow): Promise<void> {
    const event = JSON.parse(row.payload_json) as IncomingEvent;

    try {
      const res = await this.opts.handler(event, row);
      this.opts.records.updateRunLastEventN(row.run_id, row.n);
      if (res && res.ignored) {
        this.opts.eventStore.markIgnored(row.id, res.reason ?? 'ignored');
      } else {
        this.opts.eventStore.markDone(row.id);
      }
    } catch (err) {
      const errMsg = maskPhoneNumbers(err instanceof Error ? err.message : String(err));
      if (row.attempts < this.maxAttempts) {
        this.logger.warn(
          { id: row.id, run_id: row.run_id, n: row.n, kind: row.kind, attempt: row.attempts, err: errMsg },
          'Event processing failed; will retry',
        );
        const backoffMs = Math.min(10_000, 1000 * 2 ** (row.attempts - 1));
        const timer = setTimeout(() => {
          this.retryTimers.delete(timer);
          if (this.stopped) return;
          this.opts.eventStore.requeue(row.id);
          this.kick();
        }, backoffMs);
        timer.unref?.();
        this.retryTimers.add(timer);
      } else {
        this.logger.error(
          { id: row.id, run_id: row.run_id, n: row.n, kind: row.kind, err: errMsg },
          'Event dead-lettered to ignored after max attempts',
        );
        this.opts.eventStore.markIgnored(row.id, `DEAD_LETTER: ${errMsg}`);
      }
    }
  }
}
