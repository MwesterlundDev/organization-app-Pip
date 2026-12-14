import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EventSchema, type Event } from './events.js';
import { applyEvent, applyIncremental, emptyDraft, finalizeTask, reduceTask } from './reducer.js';
import { ev, idN } from './testing.js';
import type { Task } from './tasks.js';

/**
 * The correctness claim of the whole design: the same events, in any order, with any
 * duplicates, on any mix of devices, always produce the same task.
 */

const TASK = 'task-1';
const DAYS = ['2026-12-15', '2026-12-16', '2026-12-17'];
const INSTANTS = [
  '2026-12-15T13:00:00.000Z',
  '2026-12-16T13:00:00.000Z',
  '2026-12-17T13:00:00.000Z',
];

// Small ranges on purpose: they make timestamp ties and conflicts common, so the rules get exercised.
const clock = fc.record({
  wall: fc.integer({ min: 1000, max: 1006 }),
  counter: fc.integer({ min: 0, max: 2 }),
  deviceId: fc.constantFrom('iphone', 'macbook', 'pip'),
});

const payload = fc.oneof(
  fc.record({
    type: fc.constant('TaskCaptured' as const),
    payload: fc.record({
      rawText: fc.constantFrom('renew passport', 'call dentist'),
      source: fc.constantFrom('text' as const, 'voice' as const),
    }),
  }),
  fc.record({
    type: fc.constantFrom('FirstStepSuggested' as const, 'StepShrunk' as const),
    payload: fc.record({
      step: fc.constantFrom('one', 'two', 'three'),
      shrinkLevel: fc.integer({ min: 0, max: 3 }),
    }),
  }),
  fc.record({
    type: fc.constant('TaskUpdated' as const),
    payload: fc.oneof(
      fc.record({ title: fc.constantFrom('A', 'B', 'C') }),
      fc.record({ deadline: fc.constantFrom(null, ...INSTANTS) }),
      fc.record({ isDeskJob: fc.boolean() }),
      fc.record({ isUrgent: fc.boolean() }),
      fc.record({
        title: fc.constantFrom('A', 'B'),
        isUrgent: fc.boolean(),
        deadline: fc.constantFrom(null, ...INSTANTS),
      }),
    ),
  }),
  fc.record({
    type: fc.constant('Snoozed' as const),
    payload: fc.record({
      reason: fc.constantFrom('too_big' as const, 'bad_timing' as const),
      until: fc.constantFrom(...INSTANTS),
    }),
  }),
  fc.record({
    type: fc.constant('MovedToDay' as const),
    payload: fc.record({ day: fc.constantFrom(...DAYS) }),
  }),
  fc.record({ type: fc.constant('Started' as const), payload: fc.constant({}) }),
  fc.record({ type: fc.constant('Done' as const), payload: fc.constant({}) }),
  fc.record({
    type: fc.constant('Dropped' as const),
    payload: fc.oneof(
      fc.constant({}),
      fc.record({ reason: fc.constantFrom('fresh start', 'no longer needed') }),
    ),
  }),
  fc.record({ type: fc.constant('AttachmentAdded' as const), payload: fc.constant(null) }),
  fc.record({ type: fc.constant('PipNote' as const), payload: fc.constant({}) }),
);

/** A set of events with distinct ids, most of the time starting with a capture. */
const history: fc.Arbitrary<Event[]> = fc
  .tuple(fc.boolean(), fc.array(fc.tuple(clock, payload), { minLength: 1, maxLength: 25 }))
  .map(([withCapture, specs]) => {
    const all = withCapture
      ? [
          [
            { wall: 1000, counter: 0, deviceId: 'iphone' },
            {
              type: 'TaskCaptured' as const,
              payload: { rawText: 'renew passport', source: 'text' as const },
            },
          ] as const,
          ...specs,
        ]
      : specs;
    return all.map(([c, p], i) => {
      const body =
        p.type === 'PipNote'
          ? { type: p.type, payload: {}, conversation: { summary: 'Felt tired.' } }
          : p.type === 'AttachmentAdded'
            ? {
                type: p.type,
                payload: {
                  attachment: { attachmentId: idN(1000 + i), kind: 'note', text: `note ${i}` },
                },
              }
            : p;
      return ev({
        ...body,
        wall: c.wall,
        counter: c.counter,
        deviceId: c.deviceId,
        id: i + 1,
        taskId: TASK,
      });
    });
  });

const shuffled = (events: Event[]) =>
  fc.shuffledSubarray(events, { minLength: events.length, maxLength: events.length });

/** Fold without sorting or deduping, to test the commutativity of `applyEvent` itself. */
const fold = (events: readonly Event[]): Task | null =>
  finalizeTask(events.reduce(applyEvent, emptyDraft(TASK)));

describe('generated histories are valid events', () => {
  it('all parse', () => {
    fc.assert(
      fc.property(history, (events) => {
        for (const e of events) expect(EventSchema.safeParse(e).success).toBe(true);
      }),
    );
  });
});

describe('convergence', () => {
  it('any order of the same events gives the same task', () => {
    fc.assert(
      fc.property(
        history.chain((h) => fc.tuple(fc.constant(h), shuffled(h))),
        ([events, other]) => {
          expect(reduceTask(other)).toEqual(reduceTask(events));
        },
      ),
      { numRuns: 500 },
    );
  });

  it('duplicated events change nothing', () => {
    fc.assert(
      fc.property(
        history.chain((h) =>
          fc.tuple(fc.constant(h), fc.array(fc.constantFrom(...h), { maxLength: 30 })),
        ),
        ([events, repeats]) => {
          expect(reduceTask([...events, ...repeats])).toEqual(reduceTask(events));
          expect(reduceTask([...repeats, ...events])).toEqual(reduceTask(events));
        },
      ),
      { numRuns: 500 },
    );
  });

  it('applyEvent itself is commutative: folding in any order, without sorting, agrees', () => {
    fc.assert(
      fc.property(
        history.chain((h) => fc.tuple(fc.constant(h), shuffled(h))),
        ([events, other]) => {
          expect(fold(other)).toEqual(fold(events));
          expect(fold(events)).toEqual(reduceTask(events));
        },
      ),
      { numRuns: 500 },
    );
  });

  it('two devices that sync in opposite directions end up identical', () => {
    fc.assert(
      fc.property(
        history.chain((h) =>
          fc.tuple(
            fc.constant(h),
            fc.array(fc.boolean(), { minLength: h.length, maxLength: h.length }),
          ),
        ),
        ([events, mask]) => {
          const phone = events.filter((_, i) => mask[i]);
          const mac = events.filter((_, i) => !mask[i]);
          // Each side writes locally, then receives the other's events in its own order.
          const phoneView = reduceTask([...phone, ...mac]);
          const macView = reduceTask([...[...mac].reverse(), ...[...phone].reverse()]);
          expect(phoneView).toEqual(macView);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('the incremental path agrees with a full replay', () => {
  it('whatever order events arrive in, with redeliveries', () => {
    fc.assert(
      fc.property(
        history.chain((h) =>
          fc.tuple(fc.constant(h), shuffled(h), fc.array(fc.constantFrom(...h), { maxLength: 10 })),
        ),
        ([events, arrival, redeliveries]) => {
          const stream = [...arrival, ...redeliveries];
          const stored = new Map<string, Event>();
          let task: Task | null = null;

          for (const event of stream) {
            if (stored.has(event.eventId)) continue; // the events table's primary key
            stored.set(event.eventId, event);
            const result = applyIncremental(task, event);
            task = result === 'rebuild' ? reduceTask([...stored.values()]) : result;
          }

          expect(task).toEqual(reduceTask(events));
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('domain rules hold in every order', () => {
  const anyOrder = history.chain((h) => fc.tuple(fc.constant(h), shuffled(h)));

  it('a task with a Done event is done', () => {
    fc.assert(
      fc.property(anyOrder, ([events, other]) => {
        const task = reduceTask(other);
        if (task && events.some((e) => e.type === 'Done')) expect(task.status).toBe('done');
      }),
    );
  });

  it('a task with a Dropped event and no Done is dropped', () => {
    fc.assert(
      fc.property(anyOrder, ([events, other]) => {
        const task = reduceTask(other);
        const hasDone = events.some((e) => e.type === 'Done');
        if (task && !hasDone && events.some((e) => e.type === 'Dropped')) {
          expect(task.status).toBe('dropped');
        }
      }),
    );
  });

  it('there is no task unless a capture exists', () => {
    fc.assert(
      fc.property(anyOrder, ([events, other]) => {
        expect(reduceTask(other) === null).toBe(!events.some((e) => e.type === 'TaskCaptured'));
      }),
    );
  });

  it('start count equals the number of distinct Started events', () => {
    fc.assert(
      fc.property(anyOrder, ([events, other]) => {
        const task = reduceTask(other);
        if (task) expect(task.startCount).toBe(events.filter((e) => e.type === 'Started').length);
      }),
    );
  });
});
