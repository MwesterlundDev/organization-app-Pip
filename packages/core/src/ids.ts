import { v7 as uuidv7 } from 'uuid';

/** A new event id: a UUID v7, so ids sort by creation time. Used for idempotency. */
export function newEventId(): string {
  return uuidv7();
}
