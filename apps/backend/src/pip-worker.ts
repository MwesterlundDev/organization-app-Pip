import { createHash } from 'node:crypto';
import {
  TEST_TASK_PREFIX,
  formatHlc,
  initialHlcState,
  parseEvent,
  receiveHlc,
  tickHlc,
  type Event,
} from '@pip/core';
import type { PipProvider } from '@pip/pip';
import { SCHEMA_VERSION, partitionKey } from './keys.js';
import type { EventStore } from './store.js';

export type WorkerDeps = {
  store: EventStore;
  pip: PipProvider;
  /** The clock in ms. Injectable for tests. */
  now?: () => number;
};

export type WorkerResult = 'skipped' | 'suggested';

/**
 * A stable event id for something Pip writes in response to another event. It keeps the
 * source's timestamp, so the ids still sort by time, and takes the rest from a hash of the
 * source id. Handling the same stream record twice then writes the same ids twice, and the
 * store's duplicate check turns the second write into a no-op.
 */
export function pipEventId(sourceEventId: string, purpose: string): string {
  const time = sourceEventId.replace(/-/g, '').slice(0, 12);
  const hash = createHash('sha256').update(`${sourceEventId}:${purpose}`).digest('hex');
  const variant = ((parseInt(hash[3]!, 16) & 0x3) | 0x8).toString(16);
  const hex = `${time}7${hash.slice(0, 3)}${variant}${hash.slice(4, 19)}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Pip reacts to a captured task by suggesting a first step and a tidy title. Anything else,
 * including Pip's own events and the end-to-end test's tasks, is ignored. If Pip can't answer
 * this throws, so the stream retries and then parks the record. Capture never depends on it.
 */
export async function handleCaptured(
  deps: WorkerDeps,
  userId: string,
  captured: Event,
): Promise<WorkerResult> {
  if (captured.type !== 'TaskCaptured') return 'skipped';
  if (captured.deviceId === 'pip' || captured.taskId.startsWith(TEST_TASK_PREFIX)) return 'skipped';

  const nowMs = (deps.now ?? Date.now)();
  const reply = await deps.pip.generateFirstStep(
    { rawText: captured.payload.rawText },
    // The server doesn't know the person's time zone. A first step has no dates in it.
    { now: new Date(nowMs).toISOString(), timeZone: 'UTC' },
  );
  if (reply.outcome?.type !== 'FirstStepSuggested') {
    throw new Error(`Pip did not suggest a first step (got ${reply.outcome?.type ?? 'nothing'})`);
  }

  // Pip's clock continues from the captured event's, so its events sort after the capture.
  let clock = receiveHlc(initialHlcState, captured.hlc, nowMs);
  const base = {
    taskId: captured.taskId,
    deviceId: 'pip' as const,
    createdAt: new Date(nowMs).toISOString(),
    schemaVersion: 1 as const,
  };
  const toWrite: Event[] = [
    parseEvent({
      ...base,
      eventId: pipEventId(captured.eventId, 'first-step'),
      type: 'FirstStepSuggested',
      hlc: formatHlc(clock, 'pip'),
      payload: { step: reply.outcome.step, shrinkLevel: reply.outcome.shrinkLevel },
    }),
  ];
  if (reply.title) {
    clock = tickHlc(clock, nowMs);
    toWrite.push(
      parseEvent({
        ...base,
        eventId: pipEventId(captured.eventId, 'title'),
        type: 'TaskUpdated',
        hlc: formatHlc(clock, 'pip'),
        payload: { title: reply.title },
      }),
    );
  }
  for (const event of toWrite) await deps.store.append(userId, event);
  return 'suggested';
}

/**
 * One DynamoDB Streams record's new image. Only log items matter, and the user comes from the
 * partition key, never from the event itself.
 */
export async function handleLogItem(
  deps: WorkerDeps,
  item: Record<string, unknown>,
): Promise<WorkerResult> {
  if (item.recordType !== 'log') return 'skipped';
  if (item.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unknown item schemaVersion ${String(item.schemaVersion)}`);
  }
  const prefix = partitionKey('');
  const pk = String(item.pk);
  if (!pk.startsWith(prefix)) throw new Error('Unexpected partition key');
  return handleCaptured(deps, pk.slice(prefix.length), parseEvent(item.event));
}
