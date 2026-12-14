import type { Event } from '@pip/core';
import { describe, expect, it } from 'vitest';
import type { EventStore } from './store.js';

/** Build a minimal valid event. `n` makes the id and time unique. */
export function sampleEvent(n: number, taskId = 'task-1'): Event {
  const id = `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
  return {
    eventId: id,
    taskId,
    type: 'Started',
    hlc: `${String(1_800_000_000_000 + n).padStart(15, '0')}-00000-iphone`,
    deviceId: 'iphone',
    createdAt: new Date(1_800_000_000_000 + n).toISOString(),
    schemaVersion: 1,
    payload: {},
  };
}

async function pullAll(store: EventStore, user: string, pageSize: number) {
  const all: Event[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 1000; pages++) {
    const page = await store.pull(user, cursor, pageSize);
    all.push(...page.events);
    cursor = page.nextCursor;
    if (!page.hasMore) return all;
  }
  throw new Error('pull never finished');
}

/** The behaviour every EventStore must have. Run against each implementation. */
export function describeEventStore(name: string, makeStore: () => EventStore) {
  describe(`EventStore contract: ${name}`, () => {
    it('numbers events 1, 2, 3 in the order they are stored', async () => {
      const store = makeStore();
      const results = [];
      for (let i = 1; i <= 3; i++) results.push(await store.append('u1', sampleEvent(i)));
      expect(results).toEqual([
        { status: 'accepted', ingestId: '000000000001' },
        { status: 'accepted', ingestId: '000000000002' },
        { status: 'accepted', ingestId: '000000000003' },
      ]);
    });

    it('recognises a repeat and returns the original number, storing nothing new', async () => {
      const store = makeStore();
      await store.append('u1', sampleEvent(1));
      await store.append('u1', sampleEvent(2));
      expect(await store.append('u1', sampleEvent(1))).toEqual({
        status: 'duplicate',
        ingestId: '000000000001',
      });
      expect(await store.append('u1', sampleEvent(3))).toEqual({
        status: 'accepted',
        ingestId: '000000000003',
      });
      expect(await pullAll(store, 'u1', 10)).toHaveLength(3);
    });

    it('returns events with the server-assigned ingestId, in order', async () => {
      const store = makeStore();
      for (let i = 1; i <= 3; i++) await store.append('u1', sampleEvent(i));
      const page = await store.pull('u1', null, 10);
      expect(page.events.map((e) => e.ingestId)).toEqual([
        '000000000001',
        '000000000002',
        '000000000003',
      ]);
      expect(page.events.map((e) => e.eventId)).toEqual(
        [1, 2, 3].map((i) => sampleEvent(i).eventId),
      );
      expect(page).toMatchObject({ nextCursor: '000000000003', hasMore: false });
    });

    it('returns only what is after the cursor', async () => {
      const store = makeStore();
      for (let i = 1; i <= 5; i++) await store.append('u1', sampleEvent(i));
      const page = await store.pull('u1', '000000000003', 10);
      expect(page.events.map((e) => e.ingestId)).toEqual(['000000000004', '000000000005']);
    });

    it('keeps the cursor where it was when there is nothing new', async () => {
      const store = makeStore();
      await store.append('u1', sampleEvent(1));
      expect(await store.pull('u1', '000000000001', 10)).toEqual({
        events: [],
        nextCursor: '000000000001',
        hasMore: false,
      });
      expect(await store.pull('nobody', null, 10)).toEqual({
        events: [],
        nextCursor: null,
        hasMore: false,
      });
    });

    it('pages through everything exactly once', async () => {
      const store = makeStore();
      for (let i = 1; i <= 11; i++) await store.append('u1', sampleEvent(i));
      const first = await store.pull('u1', null, 4);
      expect(first).toMatchObject({ nextCursor: '000000000004', hasMore: true });
      const all = await pullAll(store, 'u1', 4);
      expect(all.map((e) => e.ingestId)).toEqual(
        Array.from({ length: 11 }, (_, i) => String(i + 1).padStart(12, '0')),
      );
    });

    it('says there is no more when the last page is exactly full', async () => {
      const store = makeStore();
      for (let i = 1; i <= 4; i++) await store.append('u1', sampleEvent(i));
      expect(await store.pull('u1', null, 4)).toMatchObject({ hasMore: false });
    });

    it('keeps each user separate', async () => {
      const store = makeStore();
      await store.append('alice', sampleEvent(1));
      await store.append('bob', sampleEvent(2));
      expect(await store.append('bob', sampleEvent(3))).toMatchObject({ ingestId: '000000000002' });
      expect((await store.pull('alice', null, 10)).events).toHaveLength(1);
      // The same event id for two users is two different events.
      expect(await store.append('alice', sampleEvent(2))).toMatchObject({ status: 'accepted' });
    });

    it('under concurrent writers, hands out every number exactly once with no gaps', async () => {
      const store = makeStore();
      const results = await Promise.all(
        Array.from({ length: 25 }, (_, i) => store.append('u1', sampleEvent(i + 1))),
      );
      expect(results.every((r) => r.status === 'accepted')).toBe(true);
      const numbers = results.map((r) => Number(r.ingestId)).sort((a, b) => a - b);
      expect(numbers).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
      const stored = await pullAll(store, 'u1', 7);
      expect(stored.map((e) => Number(e.ingestId))).toEqual(numbers);
    });

    it('under concurrent retries of one event, stores it once', async () => {
      const store = makeStore();
      const results = await Promise.all(
        Array.from({ length: 6 }, () => store.append('u1', sampleEvent(1))),
      );
      expect(results.filter((r) => r.status === 'accepted')).toHaveLength(1);
      expect(new Set(results.map((r) => r.ingestId))).toEqual(new Set(['000000000001']));
      expect(await pullAll(store, 'u1', 10)).toHaveLength(1);
    });
  });
}
