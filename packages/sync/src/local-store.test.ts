import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { events, parseHlc, syncState } from '@pip/core';
import { LocalStore, TEST_TASK_PREFIX } from './local-store.js';
import { makeDevice } from './testing/db.js';

const phone = () => makeDevice({ deviceId: 'iphone' });

describe('capture', () => {
  it('stores the event and the task together, ready to sync', () => {
    const { store } = phone();
    const { taskId, event } = store.capture('  renew passport  ', 'voice');
    expect(event).toMatchObject({
      type: 'TaskCaptured',
      deviceId: 'iphone',
      payload: { rawText: 'renew passport', source: 'voice' },
    });
    expect(store.getTask(taskId)).toMatchObject({
      rawText: 'renew passport',
      source: 'voice',
      status: 'open',
    });
    expect(store.pendingCount()).toBe(1);
    expect(store.outbox(10).map((e) => e.eventId)).toEqual([event.eventId]);
  });

  it('refuses an empty capture and leaves nothing behind', () => {
    const { store } = phone();
    expect(() => store.capture('   ')).toThrow();
    expect(store.pendingCount()).toBe(0);
    expect(store.listTasks()).toEqual([]);
  });

  it('takes in the same imported capture only once', () => {
    const { store } = phone();
    expect(store.captureOnce('from-siri', 'call mum', 'voice')).toBe(true);
    expect(store.captureOnce('from-siri', 'call mum', 'voice')).toBe(false);
    expect(store.pendingCount()).toBe(1);
    expect(store.listTasks().map((t) => t.rawText)).toEqual(['call mum']);
  });

  it('lists newest first', () => {
    const { store, clock } = phone();
    store.capture('first');
    clock.now += 5_000;
    store.capture('second');
    expect(store.listTasks().map((t) => t.rawText)).toEqual(['second', 'first']);
  });
});

describe('local changes', () => {
  it('update the task straight away', () => {
    const { store, clock } = phone();
    const { taskId } = store.capture('renew passport');
    clock.now += 1_000;
    store.record(taskId, 'TaskUpdated', {
      title: 'Renew passport',
      isUrgent: true,
      deadline: '2026-12-20T13:00:00.000Z',
    });
    clock.now += 1_000;
    store.record(taskId, 'Started', {});
    expect(store.getTask(taskId)).toMatchObject({
      title: 'Renew passport',
      isUrgent: true,
      deadline: '2026-12-20T13:00:00.000Z',
      startCount: 1,
    });
  });

  it('send events in the order they were written', () => {
    const { store, clock } = phone();
    const { taskId } = store.capture('a');
    for (const title of ['b', 'c', 'd']) {
      clock.now += 10;
      store.record(taskId, 'TaskUpdated', { title });
    }
    const types = store.outbox(10).map((e) => (e.payload as { title?: string }).title ?? 'capture');
    expect(types).toEqual(['capture', 'b', 'c', 'd']);
  });

  it('keep an update to an unknown task out of the task table', () => {
    const { store } = phone();
    store.record('no-such-task', 'TaskUpdated', { title: 'x' });
    expect(store.listTasks()).toEqual([]);
    expect(store.pendingCount()).toBe(1);
  });
});

describe('the clock', () => {
  it('keeps rising even when the wall clock goes backwards', () => {
    const { store, clock } = phone();
    const stamps: string[] = [];
    for (const now of [5_000, 4_000, 4_000, 1_000, 9_000]) {
      clock.now = 1_800_000_000_000 + now;
      stamps.push(store.capture('x').event.hlc);
    }
    expect([...stamps].sort()).toEqual(stamps);
    expect(new Set(stamps).size).toBe(stamps.length);
  });

  it('survives the app restarting', () => {
    const { db, store, clock } = phone();
    const before = store.capture('before').event.hlc;
    const restarted = new LocalStore(db, { deviceId: 'iphone', now: () => clock.now - 60_000 });
    const after = restarted.capture('after').event.hlc;
    expect(after > before).toBe(true);
    expect(parseHlc(after).deviceId).toBe('iphone');
  });
});

describe('pulling', () => {
  const remote = () => {
    const mac = makeDevice({ deviceId: 'macbook' });
    const { taskId } = mac.store.capture('from the mac');
    mac.clock.now += 1_000;
    mac.store.record(taskId, 'TaskUpdated', { title: 'From the Mac' });
    const log = mac.store
      .outbox(10)
      .map((e, i) => ({ ...e, ingestId: String(i + 1).padStart(12, '0') }));
    return { taskId, log };
  };

  it('stores new events, builds their tasks, and moves the cursor', () => {
    const { store } = phone();
    const { taskId, log } = remote();
    store.applyPage(log, '000000000002');
    expect(store.getTask(taskId)).toMatchObject({ rawText: 'from the mac', title: 'From the Mac' });
    expect(store.cursor()).toBe('000000000002');
    expect(store.pendingCount()).toBe(0);
  });

  it('does not count our own events twice when they come back', () => {
    const { store } = phone();
    const { taskId, event } = store.capture('mine');
    store.record(taskId, 'Started', {});
    const [capture, started] = store.outbox(10);
    store.applyPage(
      [
        { ...capture!, ingestId: '000000000001' },
        { ...started!, ingestId: '000000000002' },
      ],
      '000000000002',
    );
    expect(store.getTask(taskId)?.startCount).toBe(1);
    expect(store.pendingCount()).toBe(0);
    expect(event.eventId).toBe(capture!.eventId);
  });

  it('applies a pulled event that is older than what the task already has', () => {
    const { store, clock } = phone();
    const { taskId } = store.capture('x');
    clock.now += 60_000;
    store.record(taskId, 'TaskUpdated', { title: 'phone title, later' });
    const mac = makeDevice({ deviceId: 'macbook', clock: { now: clock.now - 30_000 } });
    const old = mac.store.record(taskId, 'TaskUpdated', {
      title: 'mac title, earlier',
      isDeskJob: true,
    });
    store.applyPage([{ ...old, ingestId: '000000000001' }], '000000000001');
    expect(store.getTask(taskId)).toMatchObject({ title: 'phone title, later', isDeskJob: true });
  });

  it('applies a whole page or none of it, cursor included', () => {
    const { store } = phone();
    const { taskId, log } = remote();
    const broken = { ...log[1]!, ingestId: undefined };
    expect(() => store.applyPage([log[0]!, broken], '000000000002')).toThrow();
    expect(store.cursor()).toBeNull();
    expect(store.getTask(taskId)).toBeNull();
  });

  it('hides the end-to-end test tasks but keeps their events', () => {
    const { store } = phone();
    const mac = makeDevice({ deviceId: 'macbook' });
    const ev = mac.store.record(`${TEST_TASK_PREFIX}abc`, 'TaskCaptured', {
      rawText: 'test',
      source: 'text',
    });
    store.applyPage([{ ...ev, ingestId: '000000000001' }], '000000000001');
    expect(store.listTasks()).toEqual([]);
    expect(store.getTask(`${TEST_TASK_PREFIX}abc`)).not.toBeNull();
  });
});

describe('the outbox', () => {
  it('drops events the server rejected, and counts them', () => {
    const { store } = phone();
    const { event } = store.capture('x');
    store.markPushed([{ eventId: event.eventId, status: 'rejected', error: 'nope' }]);
    expect(store.outbox(10)).toEqual([]);
    expect(store.pendingCount()).toBe(0);
    expect(store.failedCount()).toBe(1);
  });

  it('records the server number once an event is confirmed', () => {
    const { db, store } = phone();
    const { event } = store.capture('x');
    store.markPushed([{ eventId: event.eventId, status: 'accepted', ingestId: '000000000007' }]);
    const row = db.select().from(events).where(eq(events.eventId, event.eventId)).get();
    expect(row).toMatchObject({ synced: true, ingestId: '000000000007' });
    expect(db.select().from(syncState).get()?.deviceId).toBe('iphone');
  });

  it('ignores results for events it never sent', () => {
    const { store } = phone();
    expect(
      store.markPushed([{ eventId: 'ghost', status: 'accepted', ingestId: '000000000001' }]),
    ).toBe(0);
  });
});
