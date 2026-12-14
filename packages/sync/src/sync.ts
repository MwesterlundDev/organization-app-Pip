import type { Event } from '@pip/core';
import type { LocalStore } from './local-store.js';

/** What the server says about one pushed event. Mirrors the API's `POST /events` response. */
export type PushResult =
  | { eventId: string | null; status: 'accepted' | 'duplicate'; ingestId: string }
  | { eventId: string | null; status: 'rejected'; error: string };

/** One page of `GET /events`. */
export type PullPage = { events: Event[]; nextCursor: string | null; hasMore: boolean };

/** How a device reaches the server. Real HTTP in the apps, an in-process fake in tests. */
export interface SyncTransport {
  push(events: Event[]): Promise<PushResult[]>;
  pull(after: string | null, limit: number): Promise<PullPage>;
}

/** The device can't reach the server. Not an error worth showing: it is just offline. */
export class NetworkError extends Error {
  override name = 'NetworkError';
}

/** We have no usable sign-in. The user needs to sign in again. */
export class AuthRequiredError extends Error {
  override name = 'AuthRequiredError';
}

/**
 * We are signed in, but the server turned the request away (401 or 403). Signing in again
 * won't help if the API doesn't accept this app's client id or this account.
 */
export class AccessRefusedError extends Error {
  override name = 'AccessRefusedError';
}

export type SyncSummary = { pushed: number; duplicates: number; rejected: number; pulled: number };

export type SyncOptions = { pushBatch?: number; pullLimit?: number };

/**
 * One sync: push everything waiting (50 at a time), then pull until caught up.
 * Safe to run again at any point, including after a crash halfway through.
 */
export async function syncOnce(
  store: LocalStore,
  transport: SyncTransport,
  options: SyncOptions = {},
): Promise<SyncSummary> {
  const pushBatch = options.pushBatch ?? 50;
  const pullLimit = options.pullLimit ?? 100;
  const summary: SyncSummary = { pushed: 0, duplicates: 0, rejected: 0, pulled: 0 };

  for (;;) {
    const batch = store.outbox(pushBatch);
    if (batch.length === 0) break;
    const results = await transport.push(batch);
    for (const r of results) {
      if (r.status === 'accepted') summary.pushed++;
      else if (r.status === 'duplicate') summary.duplicates++;
      else summary.rejected++;
    }
    // If the server told us nothing usable, stop. Looping would send the same batch forever.
    if (store.markPushed(results) === 0) throw new Error('The server returned no usable results');
  }

  for (;;) {
    const before = store.cursor();
    const page = await transport.pull(before, pullLimit);
    store.applyPage(page.events, page.nextCursor);
    summary.pulled += page.events.length;
    if (!page.hasMore) break;
    if (page.events.length === 0 && page.nextCursor === before) break;
  }
  return summary;
}
