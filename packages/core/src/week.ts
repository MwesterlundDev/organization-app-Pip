import { addDays } from './days.js';
import { byPriority, isScheduledLater, localDay } from './now.js';
import { TEST_TASK_PREFIX, type Task } from './tasks.js';

/**
 * The week list: every open task, each in exactly one place. Desk jobs are included, because
 * this is where the phone shows them.
 */

export type Week = {
  /** Today and the six days after it, including the empty ones. */
  days: { day: string; tasks: Task[] }[];
  later: Task[];
  noDay: Task[];
};

/**
 * The day a task belongs to: the day it comes back if it has been put off, otherwise the day
 * it's due. Anything whose day has arrived or passed belongs to today, with no overdue pile.
 * Null means it has no day at all.
 */
export function weekDayOf(task: Task, nowMs: number, today: string): string | null {
  const when = task.scheduledFor;
  if (when && isScheduledLater(task, nowMs, today)) {
    return when.kind === 'day' ? when.day : localDay(new Date(when.until));
  }
  if (task.deadline) {
    const due = localDay(new Date(task.deadline));
    return due > today ? due : today;
  }
  return when ? today : null;
}

export function groupWeek(tasks: Task[], { nowMs, today }: { nowMs: number; today: string }): Week {
  const days = Array.from({ length: 7 }, (_, i) => ({
    day: addDays(today, i),
    tasks: [] as Task[],
  }));
  const later: { day: string; task: Task }[] = [];
  const noDay: Task[] = [];

  const open = tasks.filter((t) => t.status === 'open' && !t.taskId.startsWith(TEST_TASK_PREFIX));
  for (const task of [...open].sort(byPriority)) {
    const day = weekDayOf(task, nowMs, today);
    if (day === null) noDay.push(task);
    else {
      const slot = days.find((d) => d.day === day);
      if (slot) slot.tasks.push(task);
      else later.push({ day, task });
    }
  }
  // Soonest first. The sort is stable, so tasks on the same day keep their priority order.
  later.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return { days, later: later.map((l) => l.task), noDay };
}
