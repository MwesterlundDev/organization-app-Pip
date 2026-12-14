import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from '../db.js';
import { LocalStore, type LocalStoreOptions } from '../local-store.js';

/** A fresh in-memory SQLite database with every migration applied. */
export function openTestDb() {
  const db = drizzle(new Database(':memory:'));
  migrate(db);
  return db;
}

/** A device: its own database and store, with a clock the test controls. */
export function makeDevice(options: Omit<LocalStoreOptions, 'now'> & { clock?: { now: number } }) {
  const clock = options.clock ?? { now: 1_800_000_000_000 };
  const db = openTestDb();
  const store = new LocalStore(db, { deviceId: options.deviceId, now: () => clock.now });
  return { db, store, clock };
}
