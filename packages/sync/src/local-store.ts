import {
  applyIncremental,
  eventToRow,
  events,
  newEventId,
  parseEvent,
  receiveHlc,
  reduceTask,
  rowToEvent,
  rowToTask,
  syncState,
  taskToRow,
  tasks,
  tickHlc,
  formatHlc,
  type Attachment,
  type DeviceId,
  type Event,
  type EventType,
  type Task,
} from '@pip/core';
import { and, asc, desc, eq, isNull, notLike, sql } from 'drizzle-orm';
import type { SyncDb } from './db.js';
import type { PushResult } from './sync.js';

/** Tasks made by the end-to-end test script. They exist in the log but are never shown. */
export const TEST_TASK_PREFIX = 'convergence-test-';

export type LocalStoreOptions = {
  deviceId: DeviceId;
  /** The wall clock, in ms. Injectable so tests control time. */
  now?: () => number;
};

/**
 * One device's local copy of Pip: its events, its task table, its outbox and its clock.
 *
 * Every method is one transaction, so a crash can never leave an event without its task
 * state, a cursor that moved without the events it covers, or a clock behind the log.
 */
export class LocalStore {
  readonly deviceId: DeviceId;
  private readonly now: () => number;

  constructor(
    private readonly db: SyncDb,
    options: LocalStoreOptions,
  ) {
    this.deviceId = options.deviceId;
    this.now = options.now ?? Date.now;
    this.db
      .insert(syncState)
      .values({ id: 1, deviceId: this.deviceId, cursor: null, hlcWallMs: 0, hlcCounter: 0 })
      .onConflictDoNothing()
      .run();
  }

  // ---- Writing -----------------------------------------------------------------------

  /** Capture a new task. Returns its id. */
  capture(
    rawText: string,
    source: 'text' | 'voice' = 'text',
    attachments?: Attachment[],
  ): { taskId: string; event: Event } {
    const taskId = newEventId();
    const event = this.record(taskId, 'TaskCaptured', {
      rawText: rawText.trim(),
      source,
      ...(attachments?.length ? { attachments } : {}),
    });
    return { taskId, event };
  }

  /**
   * Capture under an id chosen by the caller, unless it was captured already. For imports that
   * may be retried. Returns whether anything was written.
   */
  captureOnce(taskId: string, rawText: string, source: 'text' | 'voice'): boolean {
    if (this.eventsFor(taskId).length > 0) return false;
    this.record(taskId, 'TaskCaptured', { rawText: rawText.trim(), source });
    return true;
  }

  /** Write one local event and update the task it belongs to. */
  record(
    taskId: string,
    type: EventType,
    payload: object,
    conversation?: { summary: string },
  ): Event {
    return this.db.transaction((tx) => {
      const state = this.readState(tx);
      const clock = tickHlc({ wallMs: state.hlcWallMs, counter: state.hlcCounter }, this.now());
      const event = parseEvent({
        eventId: newEventId(),
        taskId,
        type,
        hlc: formatHlc(clock, this.deviceId),
        deviceId: this.deviceId,
        createdAt: new Date(this.now()).toISOString(),
        schemaVersion: 1,
        payload,
        ...(conversation ? { conversation } : {}),
      });

      tx.insert(events).values(eventToRow(event, false)).run();

      // A device's clock is always ahead of everything it has seen, so a local event is the
      // newest one. If it somehow isn't (or the task isn't there yet), rebuild instead.
      const row = tx.select().from(tasks).where(eq(tasks.taskId, taskId)).get();
      const result = applyIncremental(row ? rowToTask(row) : null, event);
      if (result === 'rebuild') this.rebuildTask(tx, taskId);
      else this.saveTask(tx, result);

      tx.update(syncState)
        .set({ hlcWallMs: clock.wallMs, hlcCounter: clock.counter })
        .where(eq(syncState.id, 1))
        .run();
      return event;
    });
  }

  // ---- The outbox --------------------------------------------------------------------

  /** Events waiting to be sent, oldest first. Events the server rejected are not included. */
  outbox(limit: number): Event[] {
    return this.db
      .select()
      .from(events)
      .where(and(eq(events.synced, false), isNull(events.syncError)))
      .orderBy(asc(events.hlc))
      .limit(limit)
      .all()
      .map(rowToEvent);
  }

  pendingCount(): number {
    return this.countEvents(and(eq(events.synced, false), isNull(events.syncError)));
  }

  /** Events the server refused. They stay on the device and are not retried. */
  failedCount(): number {
    return this.countEvents(sql`${events.syncError} IS NOT NULL`);
  }

  /** Record what the server said about each pushed event. Returns how many it recognised. */
  markPushed(results: PushResult[]): number {
    return this.db.transaction((tx) => {
      let handled = 0;
      for (const result of results) {
        if (!result.eventId) continue;
        const where = eq(events.eventId, result.eventId);
        const update =
          result.status === 'rejected'
            ? tx.update(events).set({ syncError: result.error }).where(where).run()
            : tx
                .update(events)
                .set({ synced: true, ingestId: result.ingestId, syncError: null })
                .where(where)
                .run();
        handled += update.changes > 0 ? 1 : 0;
      }
      return handled;
    });
  }

  // ---- Pulling -----------------------------------------------------------------------

  cursor(): string | null {
    return this.readState(this.db).cursor;
  }

  /**
   * Take in one page of events from the server and move the cursor past it, together.
   * Events we already have (our own, coming back) just learn their ingest id. New ones are
   * stored, and each task they touch is rebuilt by replay, because a pulled event can be
   * older than what is already applied.
   */
  applyPage(page: Event[], nextCursor: string | null): void {
    this.db.transaction((tx) => {
      const state = this.readState(tx);
      let clock = { wallMs: state.hlcWallMs, counter: state.hlcCounter };
      const touched = new Set<string>();

      for (const event of page) {
        if (!event.ingestId) throw new Error(`Server sent event ${event.eventId} with no ingestId`);
        const known = tx
          .select({ id: events.eventId })
          .from(events)
          .where(eq(events.eventId, event.eventId))
          .get();
        if (known) {
          tx.update(events)
            .set({ ingestId: event.ingestId, synced: true, syncError: null })
            .where(eq(events.eventId, event.eventId))
            .run();
        } else {
          tx.insert(events).values(eventToRow(event, true)).run();
          touched.add(event.taskId);
        }
        clock = receiveHlc(clock, event.hlc, this.now());
      }

      for (const taskId of touched) this.rebuildTask(tx, taskId);

      tx.update(syncState)
        .set({ cursor: nextCursor, hlcWallMs: clock.wallMs, hlcCounter: clock.counter })
        .where(eq(syncState.id, 1))
        .run();
    });
  }

  // ---- Reading -----------------------------------------------------------------------

  /** Tasks, newest first. Hides the end-to-end test's tasks. */
  listTasks(filter?: { status?: Task['status'] }): Task[] {
    const visible = notLike(tasks.taskId, `${TEST_TASK_PREFIX}%`);
    return this.db
      .select()
      .from(tasks)
      .where(filter?.status ? and(visible, eq(tasks.status, filter.status)) : visible)
      .orderBy(desc(tasks.createdAt))
      .all()
      .map(rowToTask);
  }

  getTask(taskId: string): Task | null {
    const row = this.db.select().from(tasks).where(eq(tasks.taskId, taskId)).get();
    return row ? rowToTask(row) : null;
  }

  /** Every event this device holds, oldest clock first. For audits and debugging. */
  allEvents(): Event[] {
    return this.db.select().from(events).orderBy(asc(events.hlc)).all().map(rowToEvent);
  }

  /** Every event for a task, in no particular order. */
  eventsFor(taskId: string): Event[] {
    return this.db.select().from(events).where(eq(events.taskId, taskId)).all().map(rowToEvent);
  }

  // ---- Internals ---------------------------------------------------------------------

  private readState(db: SyncDb) {
    const row = db.select().from(syncState).where(eq(syncState.id, 1)).get();
    if (!row) throw new Error('sync_state row is missing');
    return row;
  }

  private countEvents(where: ReturnType<typeof and>): number {
    const row = this.db
      .select({ n: sql<number>`count(*)` })
      .from(events)
      .where(where)
      .get();
    return Number(row?.n ?? 0);
  }

  private saveTask(db: SyncDb, task: Task): void {
    const row = taskToRow(task);
    db.insert(tasks).values(row).onConflictDoUpdate({ target: tasks.taskId, set: row }).run();
  }

  private rebuildTask(db: SyncDb, taskId: string): void {
    const history = db.select().from(events).where(eq(events.taskId, taskId)).all().map(rowToEvent);
    const task = reduceTask(history);
    if (task) this.saveTask(db, task);
  }
}
