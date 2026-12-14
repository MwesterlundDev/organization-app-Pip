import { parseEvent } from '@pip/core';
import type { EventStore } from './store.js';

export const MAX_PUSH_EVENTS = 50;

export type PushResult =
  | { eventId: string | null; status: 'accepted' | 'duplicate'; ingestId: string }
  | { eventId: string | null; status: 'rejected'; error: string };

export type HttpResult = { status: number; body: unknown };

/** POST /events. `body` is the parsed JSON request body. */
export async function handlePush(
  store: EventStore,
  userId: string,
  body: unknown,
): Promise<HttpResult> {
  const events = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) {
    return { status: 400, body: { error: 'Body must be { "events": [...] }' } };
  }
  if (events.length > MAX_PUSH_EVENTS) {
    return {
      status: 400,
      body: { error: `At most ${MAX_PUSH_EVENTS} events per push, got ${events.length}` },
    };
  }

  const results: PushResult[] = [];
  for (const raw of events) {
    const parsed = safeParse(raw);
    if (!parsed.ok) {
      results.push({ eventId: eventIdOf(raw), status: 'rejected', error: parsed.error });
      continue;
    }
    // The server decides ingestId. Anything the client sent is ignored.
    const event = { ...parsed.event };
    delete event.ingestId;
    const stored = await store.append(userId, event);
    results.push({ eventId: event.eventId, ...stored });
  }
  return { status: 200, body: { results } };
}

function safeParse(raw: unknown) {
  try {
    return { ok: true as const, event: parseEvent(raw) };
  } catch (error) {
    return { ok: false as const, error: describe(error) };
  }
}

function describe(error: unknown): string {
  const issues = (error as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
  if (!issues?.length) return 'Invalid event';
  return issues
    .slice(0, 3)
    .map((i) => `${i.path.map(String).join('.') || 'event'}: ${i.message}`)
    .join('; ');
}

function eventIdOf(raw: unknown): string | null {
  const id = (raw as { eventId?: unknown } | null)?.eventId;
  return typeof id === 'string' ? id : null;
}
