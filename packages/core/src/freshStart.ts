import { isScheduledLater, startedAt } from './now.js';
import { TEST_TASK_PREFIX, type Task } from './tasks.js';
import { weekDayOf } from './week.js';

/**
 * Fresh start: what's urgent moves to today and everything else is dropped. This only works out
 * the plan, so it can be shown in full before anything happens.
 */

export type FreshStart = {
  /** Protected, and already where it needs to be. Nothing is written. */
  keep: Task[];
  /** Protected, but put off or with no day: moves to today. */
  move: Task[];
  drop: Task[];
};

/** Urgent means flagged urgent, or with a deadline still ahead. */
export function isProtected(task: Task, nowMs: number): boolean {
  return task.isUrgent || (task.deadline !== null && Date.parse(task.deadline) > nowMs);
}

export function freshStartPlan(
  tasks: Task[],
  { nowMs, today }: { nowMs: number; today: string },
): FreshStart {
  const plan: FreshStart = { keep: [], move: [], drop: [] };
  for (const task of tasks) {
    if (task.status !== 'open' || task.taskId.startsWith(TEST_TASK_PREFIX)) continue;
    if (!isProtected(task, nowMs)) plan.drop.push(task);
    // Moving a started task would stop its timer, and it's in front of you already.
    else if (
      startedAt(task, nowMs) === null &&
      (isScheduledLater(task, nowMs, today) || weekDayOf(task, nowMs, today) === null)
    )
      plan.move.push(task);
    else plan.keep.push(task);
  }
  return plan;
}
