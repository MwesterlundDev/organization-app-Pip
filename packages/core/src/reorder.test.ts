import { describe, expect, it } from 'vitest';
import { byPriority, queue } from './now.js';
import { moveInQueue, type Placement } from './reorder.js';
import { reduceTask } from './reducer.js';
import type { Task } from './tasks.js';
import { ev } from './testing.js';

const options = {
  nowMs: Date.parse('2026-12-15T14:00:00Z'),
  today: '2026-12-15',
  includeDeskJobs: false,
};

const task = (id: string, over: Partial<Task> = {}): Task => ({
  ...reduceTask([
    ev({ type: 'TaskCaptured', taskId: id, wall: 1000, payload: { rawText: id, source: 'text' } }),
  ])!,
  ...over,
});
const apply = (tasks: Task[], placements: Placement[]) =>
  tasks.map((t) => ({
    ...t,
    position: placements.find((p) => p.taskId === t.taskId)?.position ?? t.position,
  }));
const names = (tasks: Task[]) => [...tasks].sort(byPriority).map((t) => t.taskId);

describe('moveInQueue', () => {
  const fresh = [task('a'), task('b'), task('c')];

  it('gives the new order, from any starting point', () => {
    expect(names(apply(fresh, moveInQueue(fresh, 2, 0)))).toEqual(['c', 'a', 'b']);
  });

  it('writes only the moved task once everything is placed', () => {
    const placed = apply(fresh, moveInQueue(fresh, 2, 0)).sort(byPriority);
    for (const [from, to] of [
      [2, 0],
      [0, 2],
      [2, 1],
    ] as const) {
      const writes = moveInQueue(placed, from, to);
      expect(writes).toHaveLength(1);
      const expected = placed.map((t) => t.taskId);
      expected.splice(to, 0, ...expected.splice(from, 1));
      expect(names(apply(placed, writes))).toEqual(expected);
    }
  });

  it('does nothing for a move that goes nowhere', () => {
    expect(moveInQueue(fresh, 0, 0)).toEqual([]);
    expect(moveInQueue(fresh, 0, -1)).toEqual([]);
    expect(moveInQueue(fresh, 2, 3)).toEqual([]);
  });
});

describe('placed tasks', () => {
  it('keep your order, even against urgency', () => {
    const plain = task('plain', { position: 1 });
    const urgent = task('urgent', { position: 2, isUrgent: true });
    expect(names([urgent, plain])).toEqual(['plain', 'urgent']);
  });

  it('sit after new urgent or dated tasks, and before other new ones', () => {
    const placed = task('placed', { position: 1 });
    const plain = task('plain');
    const urgent = task('urgent', { isUrgent: true });
    expect(names([plain, placed, urgent])).toEqual(['urgent', 'placed', 'plain']);
  });

  it('still wait behind a started task', () => {
    const top = task('top', { position: 1 });
    const running = task('running', { lastStartedAt: '2026-12-15T13:58:00.000Z' });
    expect(queue([top, running], options).map((q) => q.task.taskId)).toEqual(['running', 'top']);
  });
});

describe('position in the log', () => {
  it('takes the latest write, and null hands the task back', () => {
    const events = [
      ev({ type: 'TaskCaptured', wall: 1, payload: { rawText: 'x', source: 'text' } }),
      ev({ type: 'TaskUpdated', wall: 3, payload: { position: null } }),
      ev({ type: 'TaskUpdated', wall: 2, payload: { position: 500 } }),
    ];
    expect(reduceTask(events)?.position).toBeNull();
    expect(reduceTask(events.filter((_, i) => i !== 1))?.position).toBe(500);
  });
});

describe('the length of a start', () => {
  it('is the latest one’s, in any order of arrival', () => {
    const events = [
      ev({ type: 'TaskCaptured', wall: 1, payload: { rawText: 'x', source: 'text' } }),
      ev({ type: 'Started', wall: 2, payload: { minutes: 45 } }),
      ev({ type: 'Started', wall: 3, payload: {} }),
    ];
    expect(reduceTask(events)?.timerMinutes).toBeNull();
    expect(reduceTask(events.slice(0, 2))?.timerMinutes).toBe(45);
  });
});
