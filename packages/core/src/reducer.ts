import type { Attachment } from './attachments.js';
import type { Event } from './events.js';
import type { ClockedField, Task, Version } from './tasks.js';

/**
 * The task reducer: events in, task state out.
 *
 * `applyEvent` is commutative. Applying the same set of distinct events in any order
 * gives the same state, because every rule compares versions instead of arrival order:
 *   - most fields: last writer wins, by (hlc, eventId)
 *   - capture and close: the earliest wins
 *   - Done beats Dropped, and a closed task stays closed
 *   - attachments are a set, keyed by `attachmentId`
 *
 * The one thing it cannot do is notice a duplicate: applying the same `Started` twice
 * counts twice. Callers dedupe by `eventId` (the `events` table's primary key does this,
 * and `reduceTask` does it too).
 */

/** A task that may not have been captured yet. Events can arrive before their capture. */
export type Draft = Omit<Task, 'rawText' | 'source' | 'createdAt'> & {
  rawText: string | null;
  source: Task['source'] | null;
  createdAt: string | null;
};

export function eventVersion(event: Pick<Event, 'hlc' | 'eventId'>): Version {
  return `${event.hlc}#${event.eventId}`;
}

export function emptyDraft(taskId: string): Draft {
  return {
    taskId,
    rawText: null,
    source: null,
    title: null,
    attachments: [],
    status: 'open',
    closedAt: null,
    dropReason: null,
    scheduledFor: null,
    firstStep: null,
    deadline: null,
    isDeskJob: false,
    isUrgent: false,
    position: null,
    startCount: 0,
    lastStartedAt: null,
    timerMinutes: null,
    createdAt: null,
    fieldClocks: {},
    latestVersion: '',
  };
}

/** The task, or `null` if its capture has not arrived yet (it stays hidden until it does). */
export function finalizeTask(draft: Draft): Task | null {
  if (draft.rawText === null || draft.source === null || draft.createdAt === null) return null;
  return { ...draft, rawText: draft.rawText, source: draft.source, createdAt: draft.createdAt };
}

export function applyEvent(draft: Draft, event: Event): Draft {
  if (event.taskId !== draft.taskId) {
    throw new RangeError(`Event ${event.eventId} belongs to ${event.taskId}, not ${draft.taskId}`);
  }
  const version = eventVersion(event);
  let next: Draft = version > draft.latestVersion ? { ...draft, latestVersion: version } : draft;

  switch (event.type) {
    case 'TaskCaptured': {
      next = {
        ...next,
        attachments: mergeAttachments(next.attachments, event.payload.attachments),
      };
      if (isEarlier(next, 'capture', version)) {
        next = setClock(next, 'capture', version, {
          rawText: event.payload.rawText,
          source: event.payload.source,
          createdAt: event.createdAt,
        });
      }
      return next;
    }

    case 'FirstStepSuggested':
    case 'StepShrunk':
      return isLater(next, 'firstStep', version)
        ? setClock(next, 'firstStep', version, {
            firstStep: { text: event.payload.step, shrinkLevel: event.payload.shrinkLevel },
          })
        : next;

    case 'TaskUpdated': {
      const p = event.payload;
      if (p.title !== undefined && isLater(next, 'title', version)) {
        next = setClock(next, 'title', version, { title: p.title });
      }
      if (p.deadline !== undefined && isLater(next, 'deadline', version)) {
        next = setClock(next, 'deadline', version, { deadline: p.deadline });
      }
      if (p.isDeskJob !== undefined && isLater(next, 'isDeskJob', version)) {
        next = setClock(next, 'isDeskJob', version, { isDeskJob: p.isDeskJob });
      }
      if (p.isUrgent !== undefined && isLater(next, 'isUrgent', version)) {
        next = setClock(next, 'isUrgent', version, { isUrgent: p.isUrgent });
      }
      if (p.position !== undefined && isLater(next, 'position', version)) {
        next = setClock(next, 'position', version, { position: p.position });
      }
      return next;
    }

    case 'Snoozed':
      return isLater(next, 'scheduledFor', version)
        ? setClock(next, 'scheduledFor', version, {
            scheduledFor: { kind: 'snooze', until: event.payload.until },
          })
        : next;

    case 'MovedToDay':
      return isLater(next, 'scheduledFor', version)
        ? setClock(next, 'scheduledFor', version, {
            scheduledFor: { kind: 'day', day: event.payload.day },
          })
        : next;

    case 'Started': {
      const minutes = event.payload.minutes ?? null;
      // The latest start wins. Two in the same instant take the longer one, whatever the order.
      const latest =
        next.lastStartedAt === null ||
        event.createdAt > next.lastStartedAt ||
        (event.createdAt === next.lastStartedAt && (minutes ?? 0) > (next.timerMinutes ?? 0));
      return {
        ...next,
        startCount: next.startCount + 1,
        lastStartedAt: latest ? event.createdAt : next.lastStartedAt,
        timerMinutes: latest ? minutes : next.timerMinutes,
      };
    }

    case 'Done':
      // Done beats Dropped. Between two Dones, the earliest stands.
      if (next.status === 'done' && !isEarlier(next, 'closed', version)) return next;
      return setClock(next, 'closed', version, {
        status: 'done',
        closedAt: event.hlc,
        dropReason: null,
      });

    case 'Dropped':
      if (next.status === 'done') return next;
      if (next.status === 'dropped' && !isEarlier(next, 'closed', version)) return next;
      return setClock(next, 'closed', version, {
        status: 'dropped',
        closedAt: event.hlc,
        dropReason: event.payload.reason ?? null,
      });

    case 'AttachmentAdded':
      return {
        ...next,
        attachments: mergeAttachments(next.attachments, [event.payload.attachment]),
      };

    case 'PipNote':
      // Carries only a conversation summary, which stays in the event log.
      return next;
  }
}

/** True if this version is newer than whoever last wrote the field (or nobody has). */
function isLater(draft: Draft, field: ClockedField, version: Version): boolean {
  const current = draft.fieldClocks[field];
  return current === undefined || version > current;
}

/** True if this version is older than whoever last wrote the field (or nobody has). */
function isEarlier(draft: Draft, field: ClockedField, version: Version): boolean {
  const current = draft.fieldClocks[field];
  return current === undefined || version < current;
}

function setClock(
  draft: Draft,
  field: ClockedField,
  version: Version,
  patch: Partial<Draft>,
): Draft {
  return { ...draft, ...patch, fieldClocks: { ...draft.fieldClocks, [field]: version } };
}

/** A set union keyed by `attachmentId`, kept in id order so the result never depends on arrival order. */
function mergeAttachments(
  existing: Attachment[],
  incoming: Attachment[] | undefined,
): Attachment[] {
  if (!incoming || incoming.length === 0) return existing;
  const byId = new Map(existing.map((a) => [a.attachmentId, a]));
  for (const a of incoming) {
    if (!byId.has(a.attachmentId)) byId.set(a.attachmentId, a);
  }
  return [...byId.values()].sort((a, b) => (a.attachmentId < b.attachmentId ? -1 : 1));
}

/**
 * Rebuild one task from scratch. Duplicates are dropped by `eventId`, events are replayed
 * in version order, and the answer never depends on the order they were passed in.
 * Returns `null` if the task has no capture event.
 */
export function reduceTask(events: readonly Event[]): Task | null {
  const first = events[0];
  if (first === undefined) return null;

  const unique = new Map<string, Event>();
  for (const event of events) {
    if (event.taskId !== first.taskId) {
      throw new RangeError(`reduceTask got events for two tasks: ${first.taskId}, ${event.taskId}`);
    }
    if (!unique.has(event.eventId)) unique.set(event.eventId, event);
  }

  const sorted = [...unique.values()].sort((a, b) => {
    const [va, vb] = [eventVersion(a), eventVersion(b)];
    return va < vb ? -1 : va > vb ? 1 : 0;
  });

  let draft = emptyDraft(first.taskId);
  for (const event of sorted) draft = applyEvent(draft, event);
  return finalizeTask(draft);
}

/**
 * Update a stored task with one new event, if that is safe to do cheaply.
 *
 * Returns `'rebuild'` when the caller should call `reduceTask` on all of the task's events
 * instead: the task doesn't exist yet (the event may be the capture, or may be waiting for
 * one), or the event is older than something already applied.
 * The caller must not pass an event it has already stored.
 */
export function applyIncremental(task: Task | null, event: Event): Task | 'rebuild' {
  if (task === null) return 'rebuild';
  if (eventVersion(event) <= task.latestVersion) return 'rebuild';
  const result = finalizeTask(applyEvent(task, event));
  return result ?? 'rebuild';
}
