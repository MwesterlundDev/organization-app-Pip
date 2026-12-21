import type { Task } from './tasks.js';

/** Room left between neighbours, so most moves only have to write the task that moved. */
const GAP = 1000;

export type Placement = { taskId: string; position: number };

/**
 * The positions to write after moving one task in a list from `from` to `to`. Usually that's
 * just the moved task. If its neighbours have no positions yet (or no room between them), the
 * whole list is numbered, and only the tasks that change are returned.
 */
export function moveInQueue(list: Task[], from: number, to: number): Placement[] {
  const moved = list[from];
  if (!moved || to < 0 || to >= list.length || from === to) return [];
  const next = list.filter((_, i) => i !== from);
  next.splice(to, 0, moved);

  // Only safe if everything else is already placed and in order.
  const others = next.filter((t) => t !== moved).map((t) => t.position);
  const inOrder = others.every((p, i) => p !== null && (i === 0 || others[i - 1]! < p));
  if (inOrder) {
    const before = next[to - 1]?.position ?? null;
    const after = next[to + 1]?.position ?? null;
    const position =
      before === null ? after! - GAP : after === null ? before + GAP : (before + after) / 2;
    if ((before === null || before < position) && (after === null || position < after)) {
      return [{ taskId: moved.taskId, position }];
    }
  }

  return next
    .map((task, i) => ({ taskId: task.taskId, position: (i + 1) * GAP, was: task.position }))
    .filter((p) => p.was !== p.position)
    .map(({ taskId, position }) => ({ taskId, position }));
}
