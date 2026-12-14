import type { Event } from '@pip/core';
import { ingestIdFor } from './keys.js';
import type { AppendResult, EventStore, PullResult } from './store.js';

/** An in-memory event log with the same contract as the DynamoDB one. For tests. */
export class MemoryEventStore implements EventStore {
  private readonly logs = new Map<string, Event[]>();
  private readonly ids = new Map<string, Map<string, string>>();

  append(userId: string, event: Event): Promise<AppendResult> {
    const log = this.logs.get(userId) ?? [];
    const ids = this.ids.get(userId) ?? new Map<string, string>();
    this.logs.set(userId, log);
    this.ids.set(userId, ids);

    const existing = ids.get(event.eventId);
    if (existing !== undefined) return Promise.resolve({ status: 'duplicate', ingestId: existing });

    const ingestId = ingestIdFor(log.length + 1);
    log.push({ ...event, ingestId });
    ids.set(event.eventId, ingestId);
    return Promise.resolve({ status: 'accepted', ingestId });
  }

  pull(userId: string, after: string | null, limit: number): Promise<PullResult> {
    const log = this.logs.get(userId) ?? [];
    const start = after === null ? 0 : Number(after); // ingest ids are 1-based positions
    const page = log.slice(start, start + limit + 1);
    const events = page.slice(0, limit);
    const last = events.at(-1);
    return Promise.resolve({
      events,
      nextCursor: last?.ingestId ?? after,
      hasMore: page.length > limit,
    });
  }
}
