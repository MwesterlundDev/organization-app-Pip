import { describe, expect, it } from 'vitest';
import { NetworkError, syncOnce, type SyncTransport } from './sync.js';
import { makeDevice } from './testing/db.js';
import { FakeServer } from './testing/fake-server.js';

describe('the headline: capture offline, then sync', () => {
  it('three tasks captured in airplane mode all reach the server when the network returns', async () => {
    const server = new FakeServer();
    const { store, clock } = makeDevice({ deviceId: 'iphone' });

    server.offline = true; // airplane mode
    for (const text of ['renew passport', 'call dentist', 'book flights']) {
      store.capture(text);
      clock.now += 1_000;
    }
    await expect(syncOnce(store, server.transport())).rejects.toBeInstanceOf(NetworkError);
    expect(store.pendingCount()).toBe(3); // nothing lost
    expect(store.listTasks()).toHaveLength(3); // and still usable

    server.offline = false; // network back
    const summary = await syncOnce(store, server.transport());
    expect(summary).toMatchObject({ pushed: 3, rejected: 0 });
    expect(server.log.map((e) => (e.payload as { rawText: string }).rawText)).toEqual([
      'renew passport',
      'call dentist',
      'book flights',
    ]);
    expect(store.pendingCount()).toBe(0);
  });
});

describe('syncOnce', () => {
  it('pushes in batches of 50', async () => {
    const server = new FakeServer();
    const { store, clock } = makeDevice({ deviceId: 'iphone' });
    for (let i = 0; i < 120; i++) {
      store.capture(`task ${i}`);
      clock.now += 1;
    }
    const summary = await syncOnce(store, server.transport());
    expect(server.pushCalls).toBe(3);
    expect(summary.pushed).toBe(120);
    expect(server.log).toHaveLength(120);
  });

  it('does nothing harmful when there is nothing to do', async () => {
    const server = new FakeServer();
    const { store } = makeDevice({ deviceId: 'iphone' });
    expect(await syncOnce(store, server.transport())).toEqual({
      pushed: 0,
      duplicates: 0,
      rejected: 0,
      pulled: 0,
    });
    expect(server.pushCalls).toBe(0);
  });

  it('recovers when the server stored the events but the reply was lost', async () => {
    const server = new FakeServer();
    const { store, clock } = makeDevice({ deviceId: 'iphone' });
    store.capture('a');
    clock.now += 1;
    store.capture('b');

    server.loseNextReply = true;
    await expect(syncOnce(store, server.transport())).rejects.toBeInstanceOf(NetworkError);
    expect(server.log).toHaveLength(2); // the server has them
    expect(store.pendingCount()).toBe(2); // but the phone doesn't know

    const summary = await syncOnce(store, server.transport());
    expect(summary.duplicates).toBe(2);
    expect(server.log).toHaveLength(2); // still two, not four
    expect(store.pendingCount()).toBe(0);
    expect(store.cursor()).toBe('000000000002');
  });

  it('sets aside an event the server rejects, and carries on with the rest', async () => {
    const server = new FakeServer();
    server.reject = (e) =>
      (e.payload as { rawText?: string }).rawText === 'bad' ? 'not allowed' : null;
    const { store, clock } = makeDevice({ deviceId: 'iphone' });
    for (const text of ['good 1', 'bad', 'good 2']) {
      store.capture(text);
      clock.now += 1;
    }
    const summary = await syncOnce(store, server.transport());
    expect(summary).toMatchObject({ pushed: 2, rejected: 1 });
    expect(store.failedCount()).toBe(1);
    expect(store.pendingCount()).toBe(0);

    server.pushCalls = 0;
    await syncOnce(store, server.transport());
    expect(server.pushCalls).toBe(0); // the rejected one is not retried
  });

  it('refuses to loop forever if the server gives back nothing usable', async () => {
    const { store } = makeDevice({ deviceId: 'iphone' });
    store.capture('x');
    const broken: SyncTransport = {
      push: async () => [],
      pull: async () => ({ events: [], nextCursor: null, hasMore: false }),
    };
    await expect(syncOnce(store, broken)).rejects.toThrow(/no usable results/);
  });

  it('pulls page by page and then has nothing left to pull', async () => {
    const server = new FakeServer();
    const mac = makeDevice({ deviceId: 'macbook' });
    for (let i = 0; i < 7; i++) {
      mac.store.capture(`task ${i}`);
      mac.clock.now += 1;
    }
    await syncOnce(mac.store, server.transport());

    const phone = makeDevice({ deviceId: 'iphone' });
    const first = await syncOnce(phone.store, server.transport(), { pullLimit: 3 });
    expect(first.pulled).toBe(7);
    expect(phone.store.listTasks()).toHaveLength(7);
    const second = await syncOnce(phone.store, server.transport(), { pullLimit: 3 });
    expect(second.pulled).toBe(0);
  });

  it('stops pulling if a page makes no progress', async () => {
    const { store } = makeDevice({ deviceId: 'iphone' });
    let calls = 0;
    const stuck: SyncTransport = {
      push: async () => [],
      pull: async () => ({ events: [], nextCursor: null, hasMore: (calls++, true) }),
    };
    await syncOnce(store, stuck);
    expect(calls).toBe(1);
  });
});

describe('two devices, one conflict', () => {
  it('converge on the same task, with the late events reaching the device that moved on', async () => {
    const server = new FakeServer();
    const phone = makeDevice({ deviceId: 'iphone' });
    const mac = makeDevice({ deviceId: 'macbook', clock: { now: phone.clock.now } });
    const start = phone.clock.now;

    const { taskId } = phone.store.capture('renew passport');
    await syncOnce(phone.store, server.transport());
    await syncOnce(mac.store, server.transport());

    // The Mac goes offline and edits. Its edits are stamped earlier than the phone's.
    mac.clock.now = start + 5_000;
    mac.store.record(taskId, 'TaskUpdated', { title: 'Renew passport', isDeskJob: true });
    mac.clock.now = start + 20_000;
    mac.store.record(taskId, 'Dropped', { reason: 'fresh start' });

    phone.clock.now = start + 10_000;
    phone.store.record(taskId, 'TaskUpdated', { title: 'Renew my passport' });
    phone.clock.now = start + 15_000;
    phone.store.record(taskId, 'Done', {});
    await syncOnce(phone.store, server.transport());

    await syncOnce(mac.store, server.transport()); // the Mac comes back
    await syncOnce(phone.store, server.transport());

    const [a, b] = [phone.store.getTask(taskId), mac.store.getTask(taskId)];
    expect(a).toEqual(b);
    expect(a).toMatchObject({
      status: 'done',
      title: 'Renew my passport',
      isDeskJob: true,
      dropReason: null,
    });
  });
});
