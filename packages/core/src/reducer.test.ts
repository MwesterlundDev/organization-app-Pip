import { describe, expect, it } from 'vitest';
import type { Event } from './events.js';
import { applyIncremental, reduceTask } from './reducer.js';
import { displayTitle } from './tasks.js';
import { ev, idN } from './testing.js';

const capture = (wall = 1000, id = 1) =>
  ev({ type: 'TaskCaptured', wall, id, payload: { rawText: 'renew passport', source: 'text' } });

const reduce = (...events: Event[]) => {
  const task = reduceTask(events);
  if (!task) throw new Error('expected a task');
  return task;
};

/** Reduce the same events forwards and backwards, and check they agree. */
const reduceBothWays = (...events: Event[]) => {
  const forward = reduce(...events);
  expect(reduce(...[...events].reverse())).toEqual(forward);
  return forward;
};

describe('capture', () => {
  it('builds a new open task', () => {
    const task = reduce(capture());
    expect(task).toMatchObject({
      taskId: 'task-1',
      rawText: 'renew passport',
      source: 'text',
      title: null,
      status: 'open',
      scheduledFor: null,
      firstStep: null,
      deadline: null,
      isDeskJob: false,
      isUrgent: false,
      startCount: 0,
      attachments: [],
    });
    expect(displayTitle(task)).toBe('renew passport');
  });

  it('has no task for no events', () => {
    expect(reduceTask([])).toBeNull();
  });

  it('keeps the earliest capture if two arrive, and keeps both sets of attachments', () => {
    const a = { attachmentId: idN(100), kind: 'note', text: 'from the phone' } as const;
    const b = { attachmentId: idN(101), kind: 'note', text: 'from the mac' } as const;
    const first = ev({
      type: 'TaskCaptured',
      wall: 1000,
      id: 1,
      payload: { rawText: 'first', source: 'text', attachments: [a] },
    });
    const second = ev({
      type: 'TaskCaptured',
      wall: 2000,
      id: 2,
      payload: { rawText: 'second', source: 'voice', attachments: [b] },
    });
    const task = reduceBothWays(first, second);
    expect(task.rawText).toBe('first');
    expect(task.attachments).toEqual([a, b]);
  });

  it('refuses events for two different tasks', () => {
    expect(() =>
      reduceTask([capture(), ev({ type: 'Done', wall: 2000, taskId: 'other' })]),
    ).toThrow();
  });
});

describe('events that arrive before their capture (decision 5)', () => {
  const update = ev({ type: 'TaskUpdated', wall: 1500, payload: { title: 'Renew passport' } });

  it('stay hidden until the capture shows up', () => {
    expect(reduceTask([update])).toBeNull();
  });

  it('are applied once it does', () => {
    expect(reduceBothWays(update, capture()).title).toBe('Renew passport');
  });
});

describe('per-field last writer wins', () => {
  it('lets the later write win, whatever order they arrive in', () => {
    const task = reduceBothWays(
      capture(),
      ev({ type: 'TaskUpdated', wall: 2000, payload: { title: 'Old' } }),
      ev({ type: 'TaskUpdated', wall: 3000, payload: { title: 'New' } }),
    );
    expect(task.title).toBe('New');
  });

  it('keeps fields independent: a later title does not undo an earlier deadline', () => {
    const task = reduceBothWays(
      capture(),
      ev({
        type: 'TaskUpdated',
        wall: 2000,
        payload: { deadline: '2026-12-18T13:00:00.000Z', isUrgent: true },
      }),
      ev({ type: 'TaskUpdated', wall: 3000, payload: { title: 'Renew passport' } }),
    );
    expect(task).toMatchObject({
      title: 'Renew passport',
      deadline: '2026-12-18T13:00:00.000Z',
      isUrgent: true,
    });
  });

  it('breaks an exact HLC tie by event id (decision 4)', () => {
    const low = ev({ type: 'TaskUpdated', wall: 2000, id: 10, payload: { title: 'low' } });
    const high = ev({ type: 'TaskUpdated', wall: 2000, id: 11, payload: { title: 'high' } });
    expect(reduceBothWays(capture(), low, high).title).toBe('high');
  });

  it('breaks a tie by device when only the device differs', () => {
    const phone = ev({
      type: 'TaskUpdated',
      wall: 2000,
      deviceId: 'iphone',
      payload: { title: 'p' },
    });
    const mac = ev({
      type: 'TaskUpdated',
      wall: 2000,
      deviceId: 'macbook',
      payload: { title: 'm' },
    });
    expect(reduceBothWays(capture(), phone, mac).title).toBe('m');
  });

  it('removes a deadline with null, but not the urgent flag (decision 7)', () => {
    const task = reduceBothWays(
      capture(),
      ev({
        type: 'TaskUpdated',
        wall: 2000,
        payload: { deadline: '2026-12-18T13:00:00.000Z', isUrgent: true },
      }),
      ev({ type: 'TaskUpdated', wall: 3000, payload: { deadline: null } }),
    );
    expect(task.deadline).toBeNull();
    expect(task.isUrgent).toBe(true);
  });

  it('can switch the urgent flag back off deliberately', () => {
    const task = reduceBothWays(
      capture(),
      ev({ type: 'TaskUpdated', wall: 2000, payload: { isUrgent: true } }),
      ev({ type: 'TaskUpdated', wall: 3000, payload: { isUrgent: false } }),
    );
    expect(task.isUrgent).toBe(false);
  });
});

describe('closing a task', () => {
  it('Done beats Dropped, in either order (decision 1)', () => {
    const done = ev({ type: 'Done', wall: 2000 });
    const dropped = ev({ type: 'Dropped', wall: 3000, payload: { reason: 'fresh start' } });
    const task = reduceBothWays(capture(), done, dropped);
    expect(task).toMatchObject({ status: 'done', dropReason: null, closedAt: done.hlc });
  });

  it('Done beats Snoozed, even when the snooze is later', () => {
    const task = reduceBothWays(
      capture(),
      ev({ type: 'Done', wall: 2000 }),
      ev({
        type: 'Snoozed',
        wall: 3000,
        payload: { reason: 'bad_timing', until: '2026-12-20T00:00:00.000Z' },
      }),
    );
    expect(task.status).toBe('done');
  });

  it('Dropped beats Snoozed and MovedToDay (decision 1)', () => {
    const task = reduceBothWays(
      capture(),
      ev({ type: 'Dropped', wall: 2000 }),
      ev({ type: 'MovedToDay', wall: 3000, payload: { day: '2026-12-20' } }),
      ev({
        type: 'Snoozed',
        wall: 4000,
        payload: { reason: 'too_big', until: '2026-12-21T00:00:00.000Z' },
      }),
    );
    expect(task.status).toBe('dropped');
  });

  it('records why a task was dropped', () => {
    const task = reduce(
      capture(),
      ev({ type: 'Dropped', wall: 2000, payload: { reason: 'fresh start' } }),
    );
    expect(task).toMatchObject({ status: 'dropped', dropReason: 'fresh start' });
  });

  it('keeps applying field updates after it closes, but stays closed (decision 2)', () => {
    const task = reduceBothWays(
      capture(),
      ev({ type: 'Done', wall: 2000 }),
      ev({ type: 'TaskUpdated', wall: 3000, payload: { title: 'Renewed passport' } }),
    );
    expect(task).toMatchObject({ status: 'done', title: 'Renewed passport' });
  });

  it('keeps the earliest of two Dones', () => {
    const early = ev({ type: 'Done', wall: 2000, id: 5 });
    const late = ev({ type: 'Done', wall: 3000, id: 6 });
    expect(reduceBothWays(capture(), early, late).closedAt).toBe(early.hlc);
  });
});

describe('scheduling', () => {
  it('lets the later of a snooze and a move win (decision 3)', () => {
    const snooze = ev({
      type: 'Snoozed',
      wall: 2000,
      payload: { reason: 'bad_timing', until: '2026-12-14T23:00:00.000Z' },
    });
    const move = ev({ type: 'MovedToDay', wall: 3000, payload: { day: '2026-12-18' } });
    expect(reduceBothWays(capture(), snooze, move).scheduledFor).toEqual({
      kind: 'day',
      day: '2026-12-18',
    });
    const laterSnooze = ev({
      type: 'Snoozed',
      wall: 4000,
      payload: { reason: 'too_big', until: '2026-12-19T09:00:00.000Z' },
    });
    expect(reduceBothWays(capture(), snooze, move, laterSnooze).scheduledFor).toEqual({
      kind: 'snooze',
      until: '2026-12-19T09:00:00.000Z',
    });
  });
});

describe("Pip's steps", () => {
  it('uses the latest first step, with an absolute shrink level', () => {
    const suggested = ev({
      type: 'FirstStepSuggested',
      wall: 2000,
      deviceId: 'pip',
      payload: { step: 'Find the passport', shrinkLevel: 0 },
    });
    const shrunk = ev({
      type: 'StepShrunk',
      wall: 3000,
      deviceId: 'pip',
      payload: { step: 'Open the drawer', shrinkLevel: 1 },
    });
    expect(reduceBothWays(capture(), suggested, shrunk).firstStep).toEqual({
      text: 'Open the drawer',
      shrinkLevel: 1,
    });
  });

  it('cannot shrink twice when an event is redelivered', () => {
    const shrunk = ev({
      type: 'StepShrunk',
      wall: 3000,
      deviceId: 'pip',
      payload: { step: 'Open the drawer', shrinkLevel: 1 },
    });
    expect(reduce(capture(), shrunk, shrunk, shrunk).firstStep?.shrinkLevel).toBe(1);
  });

  it('ignores a PipNote', () => {
    const note = ev({
      type: 'PipNote',
      wall: 2000,
      payload: {},
      conversation: { summary: 'Vented about work.' },
    });
    expect(reduce(capture(), note)).toEqual({
      ...reduce(capture()),
      latestVersion: expect.any(String),
    });
  });
});

describe('counting and attachments', () => {
  it('counts distinct Started events, not redeliveries', () => {
    const a = ev({ type: 'Started', wall: 2000, id: 20 });
    const b = ev({ type: 'Started', wall: 3000, id: 21 });
    const task = reduce(capture(), a, a, b, a);
    expect(task.startCount).toBe(2);
    expect(task.lastStartedAt).toBe(new Date(3000).toISOString());
  });

  it('adds attachments as a set, ignoring repeats', () => {
    const link = { attachmentId: idN(200), kind: 'link', url: 'https://example.com' } as const;
    const note = { attachmentId: idN(201), kind: 'note', text: 'bring ID' } as const;
    const addLink = ev({
      type: 'AttachmentAdded',
      wall: 2000,
      id: 30,
      payload: { attachment: link },
    });
    const addNote = ev({
      type: 'AttachmentAdded',
      wall: 3000,
      id: 31,
      payload: { attachment: note },
    });
    const addLinkAgain = ev({
      type: 'AttachmentAdded',
      wall: 4000,
      id: 32,
      payload: { attachment: link },
    });
    expect(reduceBothWays(capture(), addLink, addNote, addLinkAgain).attachments).toEqual([
      link,
      note,
    ]);
  });
});

describe('incremental updates and late events', () => {
  it('asks for a rebuild when there is no task yet', () => {
    expect(applyIncremental(null, capture())).toBe('rebuild');
  });

  it('applies a newer event directly', () => {
    const task = reduce(capture());
    const update = ev({ type: 'TaskUpdated', wall: 2000, payload: { title: 'Renew passport' } });
    const result = applyIncremental(task, update);
    expect(result).toEqual(reduce(capture(), update));
  });

  it('asks for a rebuild when an older event arrives late', () => {
    const task = reduce(
      capture(),
      ev({ type: 'TaskUpdated', wall: 5000, payload: { title: 'New' } }),
    );
    const late = ev({ type: 'TaskUpdated', wall: 2000, payload: { title: 'Old' } });
    expect(applyIncremental(task, late)).toBe('rebuild');
  });

  it('gives the right answer after the rebuild', () => {
    const newer = ev({ type: 'TaskUpdated', wall: 5000, payload: { title: 'New' } });
    const late = ev({
      type: 'TaskUpdated',
      wall: 2000,
      payload: { title: 'Old', isDeskJob: true },
    });
    expect(reduce(capture(), newer, late)).toMatchObject({ title: 'New', isDeskJob: true });
  });
});
