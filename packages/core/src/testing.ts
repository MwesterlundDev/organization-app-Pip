import { parseEvent, type Event } from './events.js';
import { formatHlc } from './hlc.js';
import { newEventId } from './ids.js';

/** Test helpers. Not part of the public API. */

type Overrides = Partial<Pick<Event, 'taskId' | 'deviceId' | 'eventId' | 'conversation'>>;

/** Build an HLC with a readable wall time (ms) and a device. */
export function hlcAt(wallMs: number, counter = 0, deviceId = 'iphone'): string {
  return formatHlc({ wallMs, counter }, deviceId);
}

export function baseFields(wallMs: number, o: Overrides = {}) {
  const deviceId = o.deviceId ?? 'iphone';
  return {
    eventId: o.eventId ?? newEventId(),
    taskId: o.taskId ?? 'task-1',
    hlc: hlcAt(wallMs, 0, deviceId),
    deviceId,
    createdAt: new Date(wallMs).toISOString(),
    schemaVersion: 1 as const,
    ...(o.conversation ? { conversation: o.conversation } : {}),
  };
}

/** A valid, deterministic UUID v7 for index `n`. Higher `n` sorts later. */
export function idN(n: number): string {
  return `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
}

type EventInput = {
  type: Event['type'];
  payload?: object;
  wall: number;
  counter?: number;
  taskId?: string;
  deviceId?: string;
  id?: number | string;
  conversation?: { summary: string };
};

/** Build and validate an event. Throws if the input isn't a valid event. */
export function ev(input: EventInput): Event {
  const deviceId = input.deviceId ?? 'iphone';
  const eventId =
    input.id === undefined ? newEventId() : typeof input.id === 'number' ? idN(input.id) : input.id;
  return parseEvent({
    eventId,
    taskId: input.taskId ?? 'task-1',
    type: input.type,
    hlc: hlcAt(input.wall, input.counter ?? 0, deviceId),
    deviceId,
    createdAt: new Date(input.wall).toISOString(),
    schemaVersion: 1,
    payload: input.payload ?? {},
    ...(input.conversation ? { conversation: input.conversation } : {}),
  });
}
