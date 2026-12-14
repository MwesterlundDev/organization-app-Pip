import { reduceTask, displayTitle, type Event } from '@pip/core';
import { TEST_TASK_PREFIX } from '@pip/sync';
import { httpTransport } from './http.js';

/**
 * Show what the server holds for you: how many events, and the tasks they add up to.
 * `pnpm events` for tasks, `pnpm events --all` to include the test script's tasks,
 * `pnpm events --log` to list every event in arrival order.
 */
const args = new Set(process.argv.slice(2));
const transport = httpTransport();

const events: Event[] = [];
let cursor: string | null = null;
for (;;) {
  const page = await transport.pull(cursor, 200);
  events.push(...page.events);
  cursor = page.nextCursor;
  if (!page.hasMore) break;
}

console.log(`${events.length} events on the server.\n`);

if (args.has('--log')) {
  for (const e of events) {
    const detail = JSON.stringify(e.payload);
    console.log(
      `${e.ingestId}  ${e.createdAt}  ${e.deviceId.padEnd(8)} ${e.type.padEnd(18)} ${e.taskId.slice(0, 13)}  ${detail.slice(0, 70)}`,
    );
  }
  process.exit(0);
}

const byTask = new Map<string, Event[]>();
for (const e of events) byTask.set(e.taskId, [...(byTask.get(e.taskId) ?? []), e]);

let shown = 0;
for (const [taskId, history] of byTask) {
  if (!args.has('--all') && taskId.startsWith(TEST_TASK_PREFIX)) continue;
  const task = reduceTask(history);
  if (!task) continue;
  shown++;
  const flags = [
    task.isUrgent && 'urgent',
    task.isDeskJob && 'desk',
    task.deadline && `due ${task.deadline.slice(0, 10)}`,
  ]
    .filter(Boolean)
    .join(', ');
  console.log(
    `[${task.status.padEnd(7)}] ${displayTitle(task)}${flags ? `  (${flags})` : ''}  · ${task.source} · ${history.length} events`,
  );
}
console.log(shown === 0 ? 'No tasks yet.' : `\n${shown} task${shown === 1 ? '' : 's'}.`);
