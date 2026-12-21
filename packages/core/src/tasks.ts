import type { Attachment } from './attachments.js';
import type { Hlc } from './hlc.js';

/**
 * Orders events for conflict resolution: `<hlc>#<eventId>`. Compared as plain strings.
 * `#` sorts before every character an HLC can end with, so this matches (hlc, eventId) order.
 */
export type Version = string;

export type TaskStatus = 'open' | 'done' | 'dropped';

/** When a task comes back. Set by `Snoozed` or `MovedToDay`; the later HLC wins. */
export type ScheduledFor =
  | { kind: 'snooze'; until: string } // ISO instant, for the nudge scheduler
  | { kind: 'day'; day: string }; // 'YYYY-MM-DD', for the week list

/**
 * Fields decided by a version comparison, each with an entry in `fieldClocks`.
 * Most are last-writer-wins. `capture` and `closed` keep the earliest instead.
 */
export type ClockedField =
  | 'capture'
  | 'closed'
  | 'title'
  | 'deadline'
  | 'isDeskJob'
  | 'isUrgent'
  | 'position'
  | 'scheduledFor'
  | 'firstStep';

/** The read model for one task. Everything here is derived from events. */
export type Task = {
  taskId: string;

  rawText: string;
  source: 'text' | 'voice';
  title: string | null;
  attachments: Attachment[];

  status: TaskStatus;
  closedAt: Hlc | null;
  dropReason: string | null;

  scheduledFor: ScheduledFor | null;

  firstStep: { text: string; shrinkLevel: number } | null;

  deadline: string | null;
  isDeskJob: boolean;
  isUrgent: boolean;
  /** Set by reordering the queue by hand. Null means the usual order applies. */
  position: number | null;

  startCount: number;
  lastStartedAt: string | null;
  /** How long the latest start was for. Null means the usual five minutes. */
  timerMinutes: number | null;

  createdAt: string;
  fieldClocks: Partial<Record<ClockedField, Version>>;
  /** The highest version applied so far. An event below this is "late" and forces a rebuild. */
  latestVersion: Version;
};

/** What to show as the task's name. */
export function displayTitle(task: Pick<Task, 'title' | 'rawText'>): string {
  return task.title ?? task.rawText;
}

/** Tasks made by the end-to-end test script. They exist in the log but are never shown, and Pip ignores them. */
export const TEST_TASK_PREFIX = 'convergence-test-';
