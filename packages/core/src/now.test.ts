import { describe, expect, it } from 'vitest';
import {
  START_EXPIRY_MS,
  THINKING_WINDOW_MS,
  alarmAt,
  isScheduledLater,
  isThinking,
  laterToday,
  localDay,
  startedAt,
  timeLeftMs,
  tomorrow,
  whatNow,
} from './now.js';
import { formatHlc } from './hlc.js';
import type { Task } from './tasks.js';

const NOW = Date.parse('2026-12-15T18:40:00-05:00');
const TODAY = '2026-12-15';
const options = { nowMs: NOW, today: TODAY, includeDeskJobs: false };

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
  firstStep: { text: 'do the thing', shrinkLevel: 0 },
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
const pick = (tasks: Task[], over: Partial<typeof options> = {}) =>
  whatNow(tasks, { ...options, ...over }).task;

describe('whatNow order', () => {
  it('puts the soonest deadline first', () => {
    const later = task({ deadline: '2026-12-20T13:00:00.000Z' });
    const sooner = task({ deadline: '2026-12-18T13:00:00.000Z' });
    expect(pick([later, sooner])).toBe(sooner);
  });

  it('puts a deadline before an urgent flag, and urgent before the rest', () => {
    const plain = task();
    const urgent = task({ isUrgent: true });
    const due = task({ deadline: '2027-01-30T13:00:00.000Z' });
    expect(pick([plain, urgent, due])).toBe(due);
    expect(pick([plain, urgent])).toBe(urgent);
  });

  it('prefers a task that has come back over one that never left', () => {
    const plain = task({ createdAt: '2026-12-01T12:00:00.000Z' });
    const back = task({ scheduledFor: { kind: 'day', day: TODAY } });
    expect(pick([plain, back])).toBe(back);
  });

  it('takes the oldest of the rest, so nothing is buried', () => {
    const newer = task({ createdAt: '2026-12-14T12:00:00.000Z' });
    const older = task({ createdAt: '2026-12-02T12:00:00.000Z' });
    expect(pick([newer, older])).toBe(older);
  });

  it('is the same whichever order the tasks arrive in', () => {
    const tasks = [
      task(),
      task({ isUrgent: true }),
      task({ deadline: '2026-12-30T13:00:00.000Z' }),
    ];
    expect(pick([...tasks].reverse())).toBe(pick(tasks));
  });
});

describe('whatNow leaves tasks out', () => {
  it('while they are waiting for a later time or day', () => {
    const snoozed = task({ scheduledFor: { kind: 'snooze', until: '2026-12-16T14:00:00.000Z' } });
    const tomorrow = task({ scheduledFor: { kind: 'day', day: '2026-12-16' } });
    expect(pick([snoozed, tomorrow])).toBeNull();
  });

  it('but brings them back once their time or day comes', () => {
    const snoozed = task({ scheduledFor: { kind: 'snooze', until: '2026-12-15T23:00:00.000Z' } });
    const today = task({ scheduledFor: { kind: 'day', day: TODAY } });
    const past = task({ scheduledFor: { kind: 'day', day: '2026-12-01' } });
    expect(isScheduledLater(snoozed, NOW, TODAY)).toBe(false);
    expect(pick([snoozed])).toBe(snoozed);
    expect(pick([today])).toBe(today);
    expect(pick([past])).toBe(past);
  });

  it('when they are closed or belong to the test script', () => {
    expect(pick([task({ status: 'done' }), task({ status: 'dropped' })])).toBeNull();
    expect(pick([task({ taskId: 'convergence-test-1' })])).toBeNull();
  });

  it('skips desk jobs on the phone, and says so when only they are left', () => {
    const desk = task({ isDeskJob: true });
    const result = whatNow([desk], options);
    expect(result).toEqual({ task: null, startedAt: null, onlyDeskJobsLeft: true });
    expect(whatNow([desk, task()], options).onlyDeskJobsLeft).toBe(false);
  });

  it('lets the Mac take desk jobs', () => {
    const desk = task({ isDeskJob: true });
    expect(pick([desk], { includeDeskJobs: true })).toBe(desk);
  });

  it('is empty, not "only desk jobs", when nothing is waiting at all', () => {
    expect(whatNow([], options)).toEqual({ task: null, startedAt: null, onlyDeskJobsLeft: false });
  });
});

describe('isThinking', () => {
  const fresh = (ago: number, over: Partial<Task> = {}) =>
    task({ firstStep: null, createdAt: new Date(NOW - ago).toISOString(), ...over });

  it('is true for a new task with no step yet', () => {
    expect(isThinking(fresh(5_000), NOW)).toBe(true);
  });

  it('stops after the window, so a task Pip never answered is just a task', () => {
    expect(isThinking(fresh(THINKING_WINDOW_MS + 1), NOW)).toBe(false);
  });

  it('is false once there is a step, or the task is closed', () => {
    expect(isThinking(fresh(5_000, { firstStep: { text: 'x', shrinkLevel: 0 } }), NOW)).toBe(false);
    expect(isThinking(fresh(5_000, { status: 'done' }), NOW)).toBe(false);
  });
});

describe('localDay', () => {
  it('is the date on the device’s calendar', () => {
    expect(localDay(new Date(2026, 11, 5, 23, 59))).toBe('2026-12-05');
    expect(localDay(new Date(2027, 0, 1, 0, 1))).toBe('2027-01-01');
  });
});

describe('a started task', () => {
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  const clockAt = (ms: number) => `${formatHlc({ wallMs: ms, counter: 0 }, 'iphone')}#event`;
  const running = (msAgo: number, over: Partial<Task> = {}) =>
    task({ startCount: 1, lastStartedAt: ago(msAgo), ...over });

  it('stays on the face, even when something more pressing turns up', () => {
    const mine = running(60_000);
    const due = task({ deadline: '2026-12-16T13:00:00.000Z' });
    expect(whatNow([due, mine], options)).toMatchObject({ task: mine, startedAt: NOW - 60_000 });
  });

  it('is the latest one, if two were started', () => {
    const first = running(120_000);
    const second = running(30_000);
    expect(pick([first, second])).toBe(second);
  });

  it('is still running after time is up, until you answer', () => {
    expect(startedAt(running(6 * 60_000), NOW)).not.toBeNull();
  });

  it('is forgotten after long enough', () => {
    expect(startedAt(running(START_EXPIRY_MS), NOW)).toBeNull();
  });

  it('is over once it has been put off since the start', () => {
    const stopped = running(60_000, {
      scheduledFor: { kind: 'day', day: '2026-12-16' },
      fieldClocks: { scheduledFor: clockAt(NOW - 1_000) },
    });
    expect(whatNow([stopped], options)).toMatchObject({ task: null, startedAt: null });
    // And it doesn't come back as still running when its time arrives.
    const back = { ...stopped, scheduledFor: { kind: 'day' as const, day: TODAY } };
    expect(startedAt(back, NOW)).toBeNull();
  });

  it('runs if it was put off before the start', () => {
    const resumed = running(60_000, {
      scheduledFor: { kind: 'day', day: TODAY },
      fieldClocks: { scheduledFor: clockAt(NOW - 120_000) },
    });
    expect(startedAt(resumed, NOW)).toBe(NOW - 60_000);
  });

  it('is over once the task is closed', () => {
    expect(startedAt(running(60_000, { status: 'done' }), NOW)).toBeNull();
  });
});

describe('the timer', () => {
  const five = 5 * 60_000;

  it('counts down to zero and no further', () => {
    const t = task();
    expect(timeLeftMs(t, NOW, NOW)).toBe(five);
    expect(timeLeftMs(t, NOW - 60_000, NOW)).toBe(five - 60_000);
    expect(timeLeftMs(t, NOW - five - 1, NOW)).toBe(0);
    // A start stamped slightly ahead of the screen's clock still shows the full time.
    expect(timeLeftMs(t, NOW + 2_000, NOW)).toBe(five);
  });

  it('runs as long as was signed up for', () => {
    const long = task({ timerMinutes: 25 });
    expect(timeLeftMs(long, NOW - five, NOW)).toBe(20 * 60_000);
  });

  it('rings only for the longer ones', () => {
    expect(alarmAt(task(), NOW)).toBeNull();
    expect(alarmAt(task({ timerMinutes: 5 }), NOW)).toBeNull();
    expect(alarmAt(task({ timerMinutes: 45 }), NOW)).toBe(NOW + 45 * 60_000);
  });
});

describe('putting it off', () => {
  it('offers later today only while it is still today', () => {
    const evening = new Date(2026, 11, 15, 18, 0).getTime();
    const lateNight = new Date(2026, 11, 15, 22, 0).getTime();
    expect(laterToday(evening)).toBe(new Date(2026, 11, 15, 21, 0).toISOString());
    expect(laterToday(lateNight)).toBeNull();
  });

  it('knows what tomorrow is, across a year end', () => {
    expect(tomorrow(new Date(2026, 11, 31, 23, 59).getTime())).toBe('2027-01-01');
  });
});
