import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { Attachment } from '../attachments.js';
import type { Event } from '../events.js';
import type { ScheduledFor, Task } from '../tasks.js';

/**
 * The local SQLite schema, shared by the phone (expo-sqlite) and the Mac (better-sqlite3).
 * This file defines tables only. Each app brings its own driver.
 * The matching SQL lives in `drizzle/`, generated with `pnpm --filter @pip/core db:generate`.
 */

/** Every event, local or synced. Unsynced rows are the outbox. */
export const events = sqliteTable(
  'events',
  {
    /** Primary key, so inserting a duplicate is a harmless conflict. */
    eventId: text('event_id').primaryKey(),
    taskId: text('task_id').notNull(),
    type: text('type').$type<Event['type']>().notNull(),
    hlc: text('hlc').notNull(),
    deviceId: text('device_id').notNull(),
    createdAt: text('created_at').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    payload: text('payload', { mode: 'json' }).$type<Event['payload']>().notNull(),
    conversation: text('conversation', { mode: 'json' }).$type<{ summary: string }>(),
    /** Set by the server. Null until the event has synced. */
    ingestId: text('ingest_id'),
    synced: integer('synced', { mode: 'boolean' }).notNull().default(false),
    /** Why the server rejected this event. Set events leave the outbox and are not retried. */
    syncError: text('sync_error'),
  },
  (t) => [
    index('events_task_idx').on(t.taskId, t.hlc),
    index('events_outbox_idx').on(t.synced, t.createdAt),
  ],
);

/** The read model: one row per task, rebuilt from events. */
export const tasks = sqliteTable(
  'tasks',
  {
    taskId: text('task_id').primaryKey(),
    rawText: text('raw_text').notNull(),
    source: text('source').$type<Task['source']>().notNull(),
    title: text('title'),
    attachments: text('attachments', { mode: 'json' }).$type<Attachment[]>().notNull(),
    status: text('status').$type<Task['status']>().notNull(),
    closedAt: text('closed_at'),
    dropReason: text('drop_reason'),
    scheduledFor: text('scheduled_for', { mode: 'json' }).$type<ScheduledFor>(),
    firstStep: text('first_step', { mode: 'json' }).$type<NonNullable<Task['firstStep']>>(),
    deadline: text('deadline'),
    isDeskJob: integer('is_desk_job', { mode: 'boolean' }).notNull(),
    isUrgent: integer('is_urgent', { mode: 'boolean' }).notNull(),
    position: real('position'),
    startCount: integer('start_count').notNull(),
    lastStartedAt: text('last_started_at'),
    timerMinutes: integer('timer_minutes'),
    createdAt: text('created_at').notNull(),
    fieldClocks: text('field_clocks', { mode: 'json' }).$type<Task['fieldClocks']>().notNull(),
    latestVersion: text('latest_version').notNull(),
  },
  (t) => [index('tasks_status_deadline_idx').on(t.status, t.deadline)],
);

/** One row per device (id is always 1): where this device's pull left off, and its clock. */
export const syncState = sqliteTable('sync_state', {
  id: integer('id').primaryKey(),
  deviceId: text('device_id').notNull(),
  /** The last `ingestId` this device has pulled. Null before the first pull. */
  cursor: text('cursor'),
  hlcWallMs: integer('hlc_wall_ms').notNull(),
  hlcCounter: integer('hlc_counter').notNull(),
});

export type EventRow = typeof events.$inferSelect;
export type NewEventRow = typeof events.$inferInsert;
export type TaskRow = typeof tasks.$inferSelect;
export type SyncStateRow = typeof syncState.$inferSelect;
