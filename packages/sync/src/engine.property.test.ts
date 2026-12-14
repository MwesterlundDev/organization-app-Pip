import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reduceTask, type Event } from '@pip/core';
import { NetworkError, syncOnce, type SyncTransport } from './sync.js';
import { makeDevice } from './testing/db.js';
import { FakeServer } from './testing/fake-server.js';

/**
 * The whole engine, end to end, on real SQLite: two devices with their own clocks (skewed
 * by up to a minute) write, go offline, lose replies and sync in random orders. When they
 * finally sync, they must agree with each other and with a fresh replay of the server's log.
 */

const INSTANTS = ['2026-12-20T13:00:00.000Z', '2026-12-21T13:00:00.000Z'];
const DAYS = ['2026-12-20', '2026-12-21', '2026-12-22'];

type Action =
  | { kind: 'capture'; text: string }
  | {
      kind: 'change';
      what:
        'title' | 'deadline' | 'urgent' | 'desk' | 'snooze' | 'move' | 'start' | 'done' | 'drop';
      pick: number;
      value: number;
    };

type Op =
  | { op: 'act'; device: 0 | 1; action: Action; advance: number }
  | { op: 'sync'; device: 0 | 1; advance: number }
  | { op: 'offline'; device: 0 | 1; on: boolean }
  | { op: 'loseNextReply' };

const device = fc.constantFrom<0 | 1>(0, 1);
const advance = fc.integer({ min: 0, max: 2_000 });

const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant('act' as const),
      device,
      advance,
      action: fc.record({
        kind: fc.constant('capture' as const),
        text: fc.constantFrom('renew passport', 'call dentist', 'book flights'),
      }),
    }),
  },
  {
    weight: 8,
    arbitrary: fc.record({
      op: fc.constant('act' as const),
      device,
      advance,
      action: fc.record({
        kind: fc.constant('change' as const),
        what: fc.constantFrom(
          'title' as const,
          'deadline' as const,
          'urgent' as const,
          'desk' as const,
          'snooze' as const,
          'move' as const,
          'start' as const,
          'done' as const,
          'drop' as const,
        ),
        pick: fc.nat(10),
        value: fc.nat(5),
      }),
    }),
  },
  { weight: 6, arbitrary: fc.record({ op: fc.constant('sync' as const), device, advance }) },
  {
    weight: 2,
    arbitrary: fc.record({ op: fc.constant('offline' as const), device, on: fc.boolean() }),
  },
  { weight: 1, arbitrary: fc.constant({ op: 'loseNextReply' as const }) },
);

describe('two devices syncing in any order', () => {
  it('always agree with each other and with a replay of the server log', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(op, { minLength: 1, maxLength: 40 }),
        fc.integer({ min: -60_000, max: 60_000 }),
        async (ops, skew) => {
          const start = 1_800_000_000_000;
          let world = start;
          const server = new FakeServer();
          const devices = [
            makeDevice({ deviceId: 'iphone', clock: { now: start } }),
            makeDevice({ deviceId: 'macbook', clock: { now: start + skew } }),
          ];
          const offline = [false, false];
          const skews = [0, skew];

          const transport = (d: number): SyncTransport => {
            const real = server.transport();
            const guard = () => {
              if (offline[d]) throw new NetworkError('offline');
            };
            return {
              push: async (e) => (guard(), real.push(e)),
              pull: async (a, l) => (guard(), real.pull(a, l)),
            };
          };
          const trySync = async (d: number) => {
            try {
              await syncOnce(devices[d]!.store, transport(d), { pushBatch: 4, pullLimit: 3 });
            } catch (error) {
              if (!(error instanceof NetworkError)) throw error;
            }
          };
          const tick = (ms: number) => {
            world += ms + 1;
            devices.forEach((dev, i) => (dev.clock.now = world + skews[i]!));
          };

          for (const o of ops) {
            if (o.op === 'offline') offline[o.device] = o.on;
            else if (o.op === 'loseNextReply') server.loseNextReply = true;
            else if (o.op === 'sync') {
              tick(o.advance);
              await trySync(o.device);
            } else {
              tick(o.advance);
              const { store } = devices[o.device]!;
              const a = o.action;
              if (a.kind === 'capture') store.capture(a.text);
              else {
                const tasks = store.listTasks();
                const task = tasks[a.pick % Math.max(tasks.length, 1)];
                if (!task) continue;
                const id = task.taskId;
                const v = a.value;
                if (a.what === 'title') store.record(id, 'TaskUpdated', { title: `title ${v}` });
                else if (a.what === 'deadline')
                  store.record(id, 'TaskUpdated', {
                    deadline: v % 3 === 0 ? null : INSTANTS[v % 2],
                  });
                else if (a.what === 'urgent')
                  store.record(id, 'TaskUpdated', { isUrgent: v % 2 === 0 });
                else if (a.what === 'desk')
                  store.record(id, 'TaskUpdated', { isDeskJob: v % 2 === 0 });
                else if (a.what === 'snooze')
                  store.record(id, 'Snoozed', { reason: 'bad_timing', until: INSTANTS[v % 2] });
                else if (a.what === 'move') store.record(id, 'MovedToDay', { day: DAYS[v % 3] });
                else if (a.what === 'start') store.record(id, 'Started', {});
                else if (a.what === 'done') store.record(id, 'Done', {});
                else store.record(id, 'Dropped', v % 2 ? { reason: 'fresh start' } : {});
              }
            }
          }

          // Everyone comes back online and syncs until nothing is left to say.
          offline[0] = offline[1] = false;
          server.loseNextReply = false;
          for (let round = 0; round < 2; round++) {
            tick(1_000);
            await trySync(0);
            await trySync(1);
          }

          const [phone, mac] = devices.map((d) => d.store) as [
            (typeof devices)[0]['store'],
            (typeof devices)[0]['store'],
          ];

          // 1. Nothing is stuck.
          expect(phone.pendingCount()).toBe(0);
          expect(mac.pendingCount()).toBe(0);

          // 2. Both devices hold exactly the server's events.
          const serverIds = server.log.map((e) => e.eventId).sort();
          const idsOf = (s: typeof phone) =>
            [...new Set(server.log.map((e) => e.taskId))]
              .flatMap((t) => s.eventsFor(t))
              .map((e) => e.eventId)
              .sort();
          expect(idsOf(phone)).toEqual(serverIds);
          expect(idsOf(mac)).toEqual(serverIds);

          // 3. Both devices agree, and match a fresh replay of the server's log.
          expect(phone.listTasks()).toEqual(mac.listTasks());
          const byTask = new Map<string, Event[]>();
          for (const e of server.log) byTask.set(e.taskId, [...(byTask.get(e.taskId) ?? []), e]);
          for (const [taskId, events] of byTask) {
            const replayed = reduceTask(events);
            expect(phone.getTask(taskId)).toEqual(replayed);
            expect(mac.getTask(taskId)).toEqual(replayed);
          }
        },
      ),
      { numRuns: 150 },
    );
  }, 60_000);
});
