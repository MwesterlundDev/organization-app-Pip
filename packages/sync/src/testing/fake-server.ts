import { parseEvent, type Event } from '@pip/core';
import {
  NetworkError,
  AuthRequiredError,
  type PullPage,
  type PushResult,
  type SyncTransport,
} from '../sync.js';

/**
 * A stand-in for the real API, with the same promises: duplicates are recognised by event id,
 * and every event gets the next number, with no gaps. Tests flip switches to make it fail
 * in the ways a real network and server do.
 */
export class FakeServer {
  readonly log: Event[] = [];
  private readonly ids = new Map<string, string>();
  pushCalls = 0;
  pullCalls = 0;
  /** Every call fails as if there were no network. */
  offline = false;
  /** Every call fails as if the sign-in had expired. */
  signedOut = false;
  /** The next push stores its events, then fails, as if the reply was lost on the way back. */
  loseNextReply = false;
  /** Refuse events for this reason. Return `null` to accept. */
  reject: (event: Event) => string | null = () => null;

  transport(): SyncTransport {
    return {
      push: async (events) => {
        this.guard();
        this.pushCalls++;
        const results = events.map((raw) => this.store(raw));
        if (this.loseNextReply) {
          this.loseNextReply = false;
          throw new NetworkError('connection lost');
        }
        return results;
      },
      pull: async (after, limit) => {
        this.guard();
        this.pullCalls++;
        const start = after === null ? 0 : Number(after);
        const page = this.log.slice(start, start + limit + 1);
        const events = page.slice(0, limit);
        return {
          events: structuredClone(events),
          nextCursor: events.at(-1)?.ingestId ?? after,
          hasMore: page.length > limit,
        } satisfies PullPage;
      },
    };
  }

  private guard() {
    if (this.offline) throw new NetworkError('offline');
    if (this.signedOut) throw new AuthRequiredError('signed out');
  }

  private store(raw: unknown): PushResult {
    let event: Event;
    try {
      event = parseEvent(raw);
    } catch {
      return { eventId: null, status: 'rejected', error: 'invalid event' };
    }
    const existing = this.ids.get(event.eventId);
    if (existing) return { eventId: event.eventId, status: 'duplicate', ingestId: existing };
    const reason = this.reject(event);
    if (reason) return { eventId: event.eventId, status: 'rejected', error: reason };
    const ingestId = String(this.log.length + 1).padStart(12, '0');
    this.log.push({ ...event, ingestId });
    this.ids.set(event.eventId, ingestId);
    return { eventId: event.eventId, status: 'accepted', ingestId };
  }
}
