import { describe, expect, it } from 'vitest';
import { deadlineForDay } from './days.js';
import type { Task } from './tasks.js';
import { groupWeek, weekDayOf } from './week.js';

const NOW = new Date(2026, 11, 15, 14, 0).getTime();
const TODAY = '2026-12-15';
const when = { nowMs: NOW, today: TODAY };

let n = 0;
const task = (over: Partial<Task> = {}): Task => ({
  taskId: `task-${++n}`,
  rawText: 'a task',
  source: 'text',
  title: null,
  attachments: [],
  status: 'open',
  closedAt: null,
  dropReason: null,
  scheduledFor: null,
  firstStep: null,
  deadline: null,
  isDeskJob: false,
  isUrgent: false,
  position: null,
  startCount: 0,
  lastStartedAt: null,
  timerMinutes: null,
  createdAt: '2026-12-10T12:00:00.000Z',
  fieldClocks: {},
  latestVersion: '',
  ...over,
});
const movedTo = (day: string) => ({ scheduledFor: { kind: 'day' as const, day } });
const dayOf = (over: Partial<Task>) => weekDayOf(task(over), NOW, TODAY);

describe('weekDayOf', () => {
  it('uses the day a task comes back, over the day it is due', () => {
    const deadline = deadlineForDay('2026-12-17');
    expect(dayOf({ ...movedTo('2026-12-19'), deadline })).toBe('2026-12-19');
    expect(dayOf({ deadline })).toBe('2026-12-17');
  });

  it('keeps a snooze later today on today', () => {
    const until = new Date(2026, 11, 15, 19, 0).toISOString();
    expect(dayOf({ scheduledFor: { kind: 'snooze', until } })).toBe(TODAY);
  });

  it('puts anything whose day has come or gone on today', () => {
    expect(dayOf(movedTo('2026-12-01'))).toBe(TODAY);
    expect(dayOf({ deadline: deadlineForDay('2026-12-01') })).toBe(TODAY);
  });

  it('gives no day to a task that never had one', () => {
    expect(dayOf({})).toBeNull();
  });
});

describe('groupWeek', () => {
  it('always lists today and the next six days', () => {
    const { days } = groupWeek([], when);
    expect(days.map((d) => d.day)).toEqual([
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
    ]);
  });

  it('puts each open task in one place, desk jobs included', () => {
    const soon = task({ ...movedTo('2026-12-21'), isDeskJob: true });
    const far = task(movedTo('2027-01-05'));
    const nearer = task(movedTo('2026-12-22'));
    const loose = task();
    const closed = task({ status: 'done' });
    const test = task({ taskId: 'convergence-test-1' });

    const week = groupWeek([far, soon, loose, closed, test, nearer], when);

    expect(week.days[6]?.tasks).toEqual([soon]);
    expect(week.later).toEqual([nearer, far]);
    expect(week.noDay).toEqual([loose]);
  });
});
