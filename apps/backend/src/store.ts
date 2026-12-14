import type { Event } from '@pip/core';

export type AppendResult = {
  /** `duplicate` means this event id was stored before, and `ingestId` is the original. */
  status: 'accepted' | 'duplicate';
  ingestId: string;
};

export type PullResult = {
  /** Events in arrival order, each carrying the `ingestId` the server gave it. */
  events: Event[];
  /** Where to resume. The last returned `ingestId`, or the one passed in if nothing came back. */
  nextCursor: string | null;
  hasMore: boolean;
};

/**
 * The event log. Two implementations: an in-memory one for tests, and DynamoDB.
 *
 * The contract both must keep:
 *  - `append` is idempotent on `eventId`
 *  - `ingestId`s are strictly increasing in the order events were stored, with no gaps,
 *    so a device that has read up to a cursor can never be missing an earlier event
 *  - `pull` sees every event that `append` has already returned for
 */
export interface EventStore {
  append(userId: string, event: Event): Promise<AppendResult>;
  /** `after` is an ingest id, or `null` for "from the beginning". */
  pull(userId: string, after: string | null, limit: number): Promise<PullResult>;
}
