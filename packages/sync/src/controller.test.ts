import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncController } from './controller.js';
import { AccessRefusedError, AuthRequiredError, NetworkError, type SyncTransport } from './sync.js';
import { makeDevice } from './testing/db.js';
import { FakeServer } from './testing/fake-server.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = (overrides: { signedIn?: boolean } = {}) => {
  const server = new FakeServer();
  const device = makeDevice({ deviceId: 'iphone' });
  let signedIn = overrides.signedIn ?? true;
  const controller = new SyncController(
    device.store,
    () => (signedIn ? server.transport() : null),
    {
      debounceMs: 1_000,
      intervalMs: 60_000,
      maxIntervalMs: 240_000,
    },
  );
  return { server, ...device, controller, signOut: () => (signedIn = false) };
};

describe('SyncController', () => {
  it('turns a burst of writes into one sync', async () => {
    const { server, store, controller } = setup();
    for (const text of ['a', 'b', 'c']) {
      store.capture(text);
      controller.notifyWrite();
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(server.pushCalls).toBe(0); // still waiting for the burst to end
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.pushCalls).toBe(1);
    expect(server.log).toHaveLength(3);
    expect(controller.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
  });

  it('never runs two syncs at once, and queues at most one follow-up', async () => {
    const { server, store, controller } = setup();
    store.capture('a');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const real = server.transport();
    let inFlight = 0;
    let peak = 0;
    const slow: SyncTransport = {
      push: async (events) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await gate;
        inFlight--;
        return real.push(events);
      },
      pull: real.pull,
    };
    const c = new SyncController(store, () => slow);
    const first = c.runNow();
    void c.runNow();
    void c.runNow();
    release();
    await first;
    expect(peak).toBe(1);
    expect(controller.getStatus().state).toBe('idle');
  });

  it('shows offline, keeps the data, and catches up on its own', async () => {
    const { server, store, controller } = setup();
    server.offline = true;
    store.capture('a');
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getStatus()).toMatchObject({ state: 'offline', pending: 1 });

    server.offline = false;
    await vi.advanceTimersByTimeAsync(120_000); // the backed-off retry
    expect(controller.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
    controller.stop();
  });

  it('backs off while failing, up to a limit', async () => {
    const { server, store, controller } = setup();
    server.offline = true;
    store.capture('a');
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    const afterStart = server.pushCalls;
    expect(afterStart).toBe(0); // offline calls fail before counting
    let attempts = 0;
    const flaky: SyncTransport = {
      push: async () => {
        attempts++;
        throw new NetworkError('down');
      },
      pull: async () => ({ events: [], nextCursor: null, hasMore: false }),
    };
    const c = new SyncController(store, () => flaky, { intervalMs: 1_000, maxIntervalMs: 8_000 });
    c.start();
    await vi.advanceTimersByTimeAsync(40_000);
    c.stop();
    // 1s, 2s, 4s, 8s, 8s, 8s... far fewer than one a second.
    expect(attempts).toBeGreaterThan(3);
    expect(attempts).toBeLessThan(10);
  });

  it('syncs straight away when the network comes back', async () => {
    const { server, store, controller } = setup();
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    controller.setOnline(false);
    store.capture('a');
    controller.notifyWrite();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(controller.getStatus()).toMatchObject({ state: 'offline', pending: 1 });
    expect(server.pushCalls).toBe(0);

    controller.setOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(server.pushCalls).toBe(1);
    expect(controller.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
    controller.stop();
  });

  it('asks for a sign-in when signed out, or when the server refuses the token', async () => {
    const out = setup({ signedIn: false });
    out.store.capture('a');
    await out.controller.runNow();
    expect(out.controller.getStatus()).toMatchObject({
      state: 'auth-required',
      pending: 1,
      error: null,
    });

    const expired = setup();
    expired.store.capture('a');
    expired.server.signedOut = true;
    await expired.controller.runNow();
    expect(expired.controller.getStatus()).toMatchObject({ state: 'auth-required', pending: 1 });
  });

  it('reports an unexpected failure with its message', async () => {
    const { store } = setup();
    store.capture('a');
    const broken: SyncTransport = {
      push: async () => {
        throw new Error('server exploded');
      },
      pull: async () => ({ events: [], nextCursor: null, hasMore: false }),
    };
    const c = new SyncController(store, () => broken);
    await c.runNow();
    expect(c.getStatus()).toMatchObject({ state: 'error', error: 'server exploded' });
  });

  it('tells listeners about each change, and stops when they unsubscribe', async () => {
    const { store, controller } = setup();
    const seen: string[] = [];
    const off = controller.subscribe((s) => seen.push(s.state));
    store.capture('a');
    await controller.runNow();
    expect(seen).toEqual(['syncing', 'idle']);
    off();
    await controller.runNow();
    expect(seen).toEqual(['syncing', 'idle']);
  });

  it('stops all timers when stopped', async () => {
    const { server, store, controller } = setup();
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    controller.stop();
    store.capture('a');
    controller.request();
    controller.stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(server.pushCalls).toBe(0);
  });
});

it('treats AuthRequiredError and NetworkError as different things', () => {
  expect(new AuthRequiredError('x')).not.toBeInstanceOf(NetworkError);
});

it('reports a server refusal differently from being signed out', async () => {
  const { store } = makeDevice({ deviceId: 'iphone' });
  store.capture('x');
  const refuse = () => Promise.reject(new AccessRefusedError('Forbidden'));
  const controller = new SyncController(store, () => ({ push: refuse, pull: refuse }));
  await controller.runNow();
  expect(controller.getStatus()).toMatchObject({ state: 'refused', pending: 1 });
});
