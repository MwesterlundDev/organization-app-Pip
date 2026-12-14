import type { LocalStore } from './local-store.js';
import {
  AccessRefusedError,
  AuthRequiredError,
  NetworkError,
  syncOnce,
  type SyncOptions,
  type SyncTransport,
} from './sync.js';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'auth-required' | 'refused' | 'error';

export type SyncStatus = {
  state: SyncState;
  /** Events written on this device that the server hasn't confirmed yet. */
  pending: number;
  /** Events the server refused. They stay on the device. */
  failed: number;
  lastSyncedAt: number | null;
  error: string | null;
};

export type SyncControllerOptions = SyncOptions & {
  /** Wait after a write before syncing, so a burst of writes is one sync. Default 1 s. */
  debounceMs?: number;
  /** How often to sync while running. Default 60 s. Doubles after each failure. */
  intervalMs?: number;
  /** The longest the interval is allowed to grow to. Default 10 min. */
  maxIntervalMs?: number;
};

/**
 * Decides when to sync. The app tells it things happened ("I wrote something", "the app
 * opened", "the network came back") and it makes sure that results in a sync that is:
 *   - never overlapping with another (one at a time, with at most one follow-up queued)
 *   - never wasted when there is no account or no network
 *   - spaced out, and backing off while the server is failing
 */
export class SyncController {
  private status: SyncStatus = {
    state: 'idle',
    pending: 0,
    failed: 0,
    lastSyncedAt: null,
    error: null,
  };
  private readonly listeners = new Set<(status: SyncStatus) => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private failures = 0;
  private online = true;
  private started = false;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private intervalTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly store: LocalStore,
    /** Returns the transport, or `null` when nobody is signed in. */
    private readonly getTransport: () => SyncTransport | null,
    private readonly options: SyncControllerOptions = {},
  ) {
    this.refresh();
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  subscribe(listener: (status: SyncStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Start syncing now and on a timer. Call when the app comes to the foreground. */
  start(): void {
    this.started = true;
    void this.runNow();
  }

  /** Stop the timers. Call when the app goes to the background. */
  stop(): void {
    this.started = false;
    clearTimeout(this.debounceTimer);
    clearTimeout(this.intervalTimer);
  }

  /** Something was written locally: refresh the counts and sync soon. */
  notifyWrite(): void {
    this.refresh();
    this.request();
  }

  /** Sync soon, once, however many times this is called in a burst. */
  request(): void {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => void this.runNow(), this.options.debounceMs ?? 1000);
  }

  /** The device went online or offline (from the OS). Coming online syncs straight away. */
  setOnline(online: boolean): void {
    this.online = online;
    if (online) this.failures = 0;
    if (online && this.started) void this.runNow();
    else if (!online) this.update({ state: 'offline' });
  }

  /** Sync now. If one is already running, one more follows it. */
  runNow(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async loop(): Promise<void> {
    do {
      this.again = false;
      await this.once();
    } while (this.again);
    this.scheduleNext();
  }

  private async once(): Promise<void> {
    const transport = this.getTransport();
    if (!transport) return this.update({ state: 'auth-required', error: null });
    if (!this.online) return this.update({ state: 'offline' });

    this.update({ state: 'syncing' });
    try {
      await syncOnce(this.store, transport, this.options);
      this.failures = 0;
      this.update({ state: 'idle', lastSyncedAt: Date.now(), error: null });
    } catch (error) {
      this.failures++;
      if (error instanceof AuthRequiredError) this.update({ state: 'auth-required', error: null });
      else if (error instanceof AccessRefusedError) this.update({ state: 'refused', error: null });
      else if (error instanceof NetworkError) this.update({ state: 'offline', error: null });
      else
        this.update({
          state: 'error',
          error: error instanceof Error ? error.message : String(error),
        });
    }
  }

  private scheduleNext(): void {
    clearTimeout(this.intervalTimer);
    if (!this.started) return;
    const base = this.options.intervalMs ?? 60_000;
    const max = this.options.maxIntervalMs ?? 600_000;
    const delay = Math.min(base * 2 ** this.failures, max);
    this.intervalTimer = setTimeout(() => void this.runNow(), delay);
  }

  private refresh(): void {
    this.update({});
  }

  private update(patch: Partial<SyncStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      pending: this.store.pendingCount(),
      failed: this.store.failedCount(),
    };
    for (const listener of this.listeners) listener(this.status);
  }
}
