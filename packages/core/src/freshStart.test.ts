import { describe, expect, it } from 'vitest';
import { deadlineForDay } from './days.js';
import { freshStartPlan } from './freshStart.js';
import { reduceTask } from './reducer.js';
import type { Task } from './tasks.js';
import { ev } from './testing.js';

const when = { nowMs: new Date(2026, 11, 15, 14, 0).getTime(), today: '2026-12-15' };

const task = (id: string, over: Partial<Task> = {}): Task => ({
  ...reduceTask([
    ev({ type: 'TaskCaptured', taskId: id, wall: 1000, payload: { rawText: id, source: 'text' } }),
  ])!,
  ...over,
});
const later = { scheduledFor: { kind: 'day' as const, day: '2026-12-18' } };
const ids = (tasks: Task[]) => tasks.map((t) => t.taskId);

describe('freshStartPlan', () => {
  it('drops whatever is neither urgent nor due ahead, desk jobs included', () => {
    const plan = freshStartPlan(
      [
        task('plain'),
        task('desk', { isDeskJob: true }),
        task('put-off', later),
        task('past-due', { deadline: deadlineForDay('2026-12-01') }),
      ],
      when,
    );
    expect(ids(plan.drop)).toEqual(['plain', 'desk', 'put-off', 'past-due']);
    expect(plan.move).toEqual([]);
    expect(plan.keep).toEqual([]);
  });

  it('brings protected tasks that are out of sight to today', () => {
    const plan = freshStartPlan(
      [
        task('urgent-no-day', { isUrgent: true }),
        task('urgent-put-off', { isUrgent: true, ...later }),
        task('due-put-off', { deadline: deadlineForDay('2026-12-20'), ...later }),
      ],
      when,
    );
    expect(ids(plan.move)).toEqual(['urgent-no-day', 'urgent-put-off', 'due-put-off']);
  });

  it('leaves alone what is already in view', () => {
    const plan = freshStartPlan(
      [
        task('due', { deadline: deadlineForDay('2026-12-17') }),
        task('urgent-today', {
          isUrgent: true,
          scheduledFor: { kind: 'day', day: '2026-12-15' },
        }),
        task('running', {
          isUrgent: true,
          lastStartedAt: new Date(when.nowMs - 60_000).toISOString(),
        }),
      ],
      when,
    );
    expect(ids(plan.keep)).toEqual(['due', 'urgent-today', 'running']);
  });

  it('ignores closed tasks', () => {
    const plan = freshStartPlan([task('done', { status: 'done' })], when);
    expect(plan).toEqual({ keep: [], move: [], drop: [] });
  });
});
