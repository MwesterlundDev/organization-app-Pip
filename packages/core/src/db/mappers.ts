import { parseEvent, type Event } from '../events.js';
import type { Task } from '../tasks.js';
import type { EventRow, NewEventRow, TaskRow } from './schema.js';

/** Convert between domain objects and database rows. Rows read back are validated. */

export function eventToRow(event: Event, synced: boolean): NewEventRow {
  return {
    eventId: event.eventId,
    taskId: event.taskId,
    type: event.type,
    hlc: event.hlc,
    deviceId: event.deviceId,
    createdAt: event.createdAt,
    schemaVersion: event.schemaVersion,
    payload: event.payload,
    conversation: event.conversation ?? null,
    ingestId: event.ingestId ?? null,
    synced,
    syncError: null,
  };
}

export function rowToEvent(row: EventRow): Event {
  return parseEvent({
    eventId: row.eventId,
    taskId: row.taskId,
    type: row.type,
    hlc: row.hlc,
    deviceId: row.deviceId,
    createdAt: row.createdAt,
    schemaVersion: row.schemaVersion,
    payload: row.payload,
    ...(row.conversation ? { conversation: row.conversation } : {}),
    ...(row.ingestId ? { ingestId: row.ingestId } : {}),
  });
}

export function taskToRow(task: Task): TaskRow {
  return { ...task };
}

export function rowToTask(row: TaskRow): Task {
  return { ...row };
}
