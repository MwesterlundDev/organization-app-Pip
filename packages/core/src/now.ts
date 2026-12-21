import { parseHlc } from './hlc.js';
import { TEST_TASK_PREFIX, type Task } from './tasks.js';

/**
 * "What now?": which task the face shows. Worked out whenever you look and never stored, so
 * the rules can change without migrating any data. Both devices use these same rules.
 */

/** A new task is "being thought about" by Pip for this long, then it's just a task with no step. */
export const THINKING_WINDOW_MS = 60_000;

/** The deals on offer, in minutes. The first is the usual one, and the longer two ring an alarm. */
export const TIMER_CHOICES = [5, 25, 45] as const;
export type TimerMinutes = (typeof TIMER_CHOICES)[number];

/** How long a task's latest start was for. */
export function timerMs(task: Task): number {
  return (task.timerMinutes ?? TIMER_CHOICES[0]) * 60_000;
}

/** When the alarm for a started task should ring, or null if it's a short one with no alarm. */
export function alarmAt(task: Task, started: number): number | null {
  return timerMs(task) > TIMER_CHOICES[0] * 60_000 ? started + timerMs(task) : null;
}

/** A start nobody ever answered is forgotten after this long, so old timers don't linger. */
export const START_EXPIRY_MS = 4 * 60 * 60_000;

/** How far off "later today" is. */
export const LATER_TODAY_MS = 3 * 60 * 60_000;

/** The calendar day of a moment in the device's own time zone, as YYYY-MM-DD. */
export function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Waiting for a later time or day, so it stays out of the way until then. */
export function isScheduledLater(task: Task, nowMs: number, today: string): boolean {
  const when = task.scheduledFor;
  if (!when) return false;
  return when.kind === 'snooze' ? Date.parse(when.until) > nowMs : when.day > today;
}

/** Pip is probably still working out this task's first step. */
export function isThinking(task: Task, nowMs: number): boolean {
  return (
    task.status === 'open' &&
    task.firstStep === null &&
    nowMs - Date.parse(task.createdAt) < THINKING_WINDOW_MS
  );
}

/**
 * When the current start was pressed, or null if the task isn't being worked on. A start is
 * over once the task is closed, is put off (a snooze or a move made after it), or has gone
 * unanswered too long. Worked out from stored times, so it survives closing the app.
 */
export function startedAt(task: Task, nowMs: number): number | null {
  if (task.status !== 'open' || task.lastStartedAt === null) return null;
  const start = Date.parse(task.lastStartedAt);
  if (nowMs - start >= START_EXPIRY_MS) return null;
  const moved = task.fieldClocks.scheduledFor;
  if (moved && parseHlc(moved.slice(0, moved.indexOf('#'))).wallMs >= start) return null;
  return start;
}

/** What's left of the timer. Zero once time is up. */
export function timeLeftMs(task: Task, started: number, nowMs: number): number {
  return Math.min(timerMs(task), Math.max(0, started + timerMs(task) - nowMs));
}

/** The instant a "later today" task comes back, or null if that would already be tomorrow. */
export function laterToday(nowMs: number): string | null {
  const then = new Date(nowMs + LATER_TODAY_MS);
  return localDay(then) === localDay(new Date(nowMs)) ? then.toISOString() : null;
}

/** Tomorrow's date in the device's time zone. */
export function tomorrow(nowMs: number): string {
  const date = new Date(nowMs);
  date.setDate(date.getDate() + 1);
  return localDay(date);
}

export type WhatNowOptions = {
  nowMs: number;
  /** Today's date in the device's time zone (see `localDay`). */
  today: string;
  /** The phone skips desk jobs. The Mac does not. */
  includeDeskJobs: boolean;
};

export type WhatNow = {
  task: Task | null;
  /** Set when the chosen task has been started: the moment Start was pressed. */
  startedAt: number | null;
  /** Nothing was chosen, but desk jobs are waiting. The phone says they're saved for the Mac. */
  onlyDeskJobsLeft: boolean;
};

/**
 * Order. Anything you've placed by hand stays in the order you gave it. Something unplaced that
 * has a deadline or is urgent goes ahead of those, so it can't be buried; the rest goes after.
 *
 * Among the unplaced: a deadline first (soonest), then urgent, then one that has come back
 * after a snooze or a move, then the rest. Ties go to the oldest.
 */
const rank = (task: Task): number =>
  task.deadline !== null ? 0 : task.isUrgent ? 1 : task.scheduledFor !== null ? 2 : 3;

const group = (task: Task): number => (task.position !== null ? 1 : rank(task) <= 1 ? 0 : 2);

const order = <T extends string | number>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);

export function byPriority(a: Task, b: Task): number {
  const placed = a.position !== null && b.position !== null;
  return (
    group(a) - group(b) ||
    (placed ? order(a.position!, b.position!) : rank(a) - rank(b)) ||
    (!placed && rank(a) === 0 ? order(a.deadline!, b.deadline!) : 0) ||
    order(a.createdAt, b.createdAt) ||
    order(a.taskId, b.taskId)
  );
}

export type Queued = {
  task: Task;
  /** Set if it has been started, which pins it to the front. */
  startedAt: number | null;
};

/** Every task that's ready now, in the order the face will offer them. */
export function queue(tasks: Task[], options: WhatNowOptions): Queued[] {
  const ready = tasks
    .filter(
      (t) =>
        t.status === 'open' &&
        !t.taskId.startsWith(TEST_TASK_PREFIX) &&
        !isScheduledLater(t, options.nowMs, options.today) &&
        (options.includeDeskJobs || !t.isDeskJob),
    )
    .map((task) => ({ task, startedAt: startedAt(task, options.nowMs) }));

  // Something you've started stays put, whatever else turns up. The latest start wins.
  return ready.sort(
    (a, b) => (b.startedAt ?? -Infinity) - (a.startedAt ?? -Infinity) || byPriority(a.task, b.task),
  );
}

export function whatNow(tasks: Task[], options: WhatNowOptions): WhatNow {
  const [first] = queue(tasks, options);
  return {
    task: first?.task ?? null,
    startedAt: first?.startedAt ?? null,
    onlyDeskJobsLeft:
      first === undefined && queue(tasks, { ...options, includeDeskJobs: true }).length > 0,
  };
}
