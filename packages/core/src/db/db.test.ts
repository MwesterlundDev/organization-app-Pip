import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { describe, expect, it } from 'vitest';
import { reduceTask } from '../reducer.js';
import { ev } from '../testing.js';
import { eventToRow, rowToEvent, rowToTask, taskToRow } from './mappers.js';
import { events, syncState, tasks } from './schema.js';

/** A real in-memory SQLite database with the generated migration applied. */
function openDb() {
  const sqlite = new DatabaseSync(':memory:');
  const dir = fileURLToPath(new URL('../../drizzle/', import.meta.url));
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    for (const statement of readFileSync(dir + file, 'utf8').split('--> statement-breakpoint')) {
      sqlite.exec(statement);
    }
  }
  const db = drizzle(async (sql, params, method) => {
    const stmt = sqlite.prepare(sql);
    if (method === 'run') {
      stmt.run(...(params as never[]));
      return { rows: [] };
    }
    stmt.setReturnArrays(true);
    const rows = stmt.all(...(params as never[])) as unknown as unknown[][];
    return { rows: method === 'get' ? (rows[0] ?? []) : rows };
  });
  return db;
}

const history = () => [
  ev({
    type: 'TaskCaptured',
    wall: 1000,
    id: 1,
    payload: { rawText: 'renew passport', source: 'voice' },
  }),
  ev({
    type: 'FirstStepSuggested',
    wall: 2000,
    id: 2,
    deviceId: 'pip',
    payload: { step: 'Find the old passport', shrinkLevel: 0 },
  }),
  ev({
    type: 'TaskUpdated',
    wall: 3000,
    id: 3,
    payload: { title: 'Renew passport', deadline: '2026-12-18T13:00:00.000Z', isUrgent: true },
  }),
  ev({
    type: 'Snoozed',
    wall: 4000,
    id: 4,
    payload: { reason: 'bad_timing', until: '2026-12-14T23:00:00.000Z' },
    conversation: { summary: 'Too tired after work.' },
  }),
  ev({ type: 'Started', wall: 5000, id: 5 }),
];

describe('events table', () => {
  it('stores events and reads them back exactly', async () => {
    const db = openDb();
    for (const e of history()) await db.insert(events).values(eventToRow(e, false));
    const rows = await db.select().from(events).orderBy(asc(events.hlc));
    expect(rows.map(rowToEvent)).toEqual(history());
  });

  it('ignores a duplicate event id', async () => {
    const db = openDb();
    const [first] = history();
    await db.insert(events).values(eventToRow(first!, false)).onConflictDoNothing();
    await db.insert(events).values(eventToRow(first!, false)).onConflictDoNothing();
    expect(await db.select().from(events)).toHaveLength(1);
  });

  it('refuses a duplicate without onConflict, so a bug cannot double-apply an event', async () => {
    const db = openDb();
    const [first] = history();
    await db.insert(events).values(eventToRow(first!, false));
    await expect(db.insert(events).values(eventToRow(first!, false))).rejects.toThrow();
  });

  it('treats unsynced rows as the outbox, and stamps ingestId once synced', async () => {
    const db = openDb();
    for (const e of history()) await db.insert(events).values(eventToRow(e, false));
    expect(await db.select().from(events).where(eq(events.synced, false))).toHaveLength(5);

    const [first] = history();
    await db
      .update(events)
      .set({ synced: true, ingestId: '01JABC' })
      .where(eq(events.eventId, first!.eventId));
    const outbox = await db.select().from(events).where(eq(events.synced, false));
    expect(outbox).toHaveLength(4);
    const synced = await db.select().from(events).where(eq(events.eventId, first!.eventId));
    expect(rowToEvent(synced[0]!).ingestId).toBe('01JABC');
  });

  it("loads one task's events for a replay", async () => {
    const db = openDb();
    const other = ev({
      type: 'TaskCaptured',
      wall: 1500,
      id: 99,
      taskId: 'task-2',
      payload: { rawText: 'other', source: 'text' },
    });
    for (const e of [...history(), other]) await db.insert(events).values(eventToRow(e, false));
    const rows = await db.select().from(events).where(eq(events.taskId, 'task-1'));
    expect(rows).toHaveLength(5);
  });
});

describe('tasks table', () => {
  it('stores a reduced task and reads it back exactly', async () => {
    const db = openDb();
    const task = reduceTask(history());
    expect(task).not.toBeNull();
    await db.insert(tasks).values(taskToRow(task!));
    const [row] = await db.select().from(tasks).where(eq(tasks.taskId, 'task-1'));
    expect(rowToTask(row!)).toEqual(task);
  });

  it('round-trips a task with every optional field empty', async () => {
    const db = openDb();
    const task = reduceTask([history()[0]!]);
    await db.insert(tasks).values(taskToRow(task!));
    const [row] = await db.select().from(tasks);
    expect(rowToTask(row!)).toEqual(task);
  });
});

describe('sync_state table', () => {
  it('keeps one row with the cursor and clock', async () => {
    const db = openDb();
    await db
      .insert(syncState)
      .values({ id: 1, deviceId: 'iphone', cursor: null, hlcWallMs: 0, hlcCounter: 0 });
    await db
      .update(syncState)
      .set({ cursor: '01JABC', hlcWallMs: 1000, hlcCounter: 3 })
      .where(eq(syncState.id, 1));
    const [row] = await db.select().from(syncState);
    expect(row).toEqual({
      id: 1,
      deviceId: 'iphone',
      cursor: '01JABC',
      hlcWallMs: 1000,
      hlcCounter: 3,
    });
  });
});
