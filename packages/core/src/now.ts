import { parseHlc } from './hlc.js';
import { TEST_TASK_PREFIX, type Task } from './tasks.js';

/**
 * "What now?": which task the face shows. Worked out whenever you look and never stored, so
 * the rules can change without migrating any data. Both devices use these same rules.
 */

/** A new task is "being thought about" by Pip for this long, then it's just a task with no step. */
export const THINKING_WINDOW_MS = 60_000;

/** The deal you make by pressing Start. */
export const TIMER_MS = 5 * 60_000;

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

/** What's left of the five minutes. Zero once time is up. */
export function timeLeftMs(started: number, nowMs: number): number {
  return Math.min(TIMER_MS, Math.max(0, started + TIMER_MS - nowMs));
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
 * Order: a task with a deadline first (soonest), then an urgent one, then one that has come
 * back after a snooze or a move, then the rest. Ties go to the oldest, so nothing is buried.
 */
const rank = (task: Task): number =>
  task.deadline !== null ? 0 : task.isUrgent ? 1 : task.scheduledFor !== null ? 2 : 3;

function compare(a: Task, b: Task): number {
  return (
    rank(a) - rank(b) ||
    (rank(a) === 0 ? (a.deadline! < b.deadline! ? -1 : a.deadline! > b.deadline! ? 1 : 0) : 0) ||
    (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
    (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0)
  );
}

export function whatNow(tasks: Task[], options: WhatNowOptions): WhatNow {
  const ready = tasks.filter(
    (t) =>
      t.status === 'open' &&
      !t.taskId.startsWith(TEST_TASK_PREFIX) &&
      !isScheduledLater(t, options.nowMs, options.today),
  );
  const usable = ready.filter((t) => options.includeDeskJobs || !t.isDeskJob);
  // Something you've started stays put, whatever else turns up. The latest start wins.
  const [running] = usable
    .map((task) => ({ task, start: startedAt(task, options.nowMs) }))
    .filter((r): r is { task: Task; start: number } => r.start !== null)
    .sort((a, b) => b.start - a.start);
  const [first] = running ? [running.task] : [...usable].sort(compare);
  return {
    task: first ?? null,
    startedAt: running?.start ?? null,
    onlyDeskJobsLeft: first === undefined && ready.length > 0,
  };
}
