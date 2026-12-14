import { migrations } from '@pip/core';
import { sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

/**
 * Any synchronous Drizzle SQLite database: `expo-sqlite` on the phone, `better-sqlite3` on
 * the Mac and in tests. The engine is written against this, never a specific driver.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SyncDb = BaseSQLiteDatabase<'sync', any, any, any>;

/**
 * Run any migrations this database hasn't had yet, in order. Safe to call on every start.
 * Each migration and its record are applied together, so a crash can't half-apply one.
 */
export function migrate(db: SyncDb): void {
  db.run(sql`CREATE TABLE IF NOT EXISTS __pip_migrations (tag TEXT PRIMARY KEY NOT NULL)`);
  const applied = new Set(
    db.all<{ tag: string }>(sql`SELECT tag FROM __pip_migrations`).map((row) => row.tag),
  );
  for (const migration of migrations) {
    if (applied.has(migration.tag)) continue;
    db.transaction((tx) => {
      for (const statement of migration.statements) tx.run(sql.raw(statement));
      tx.run(sql`INSERT INTO __pip_migrations (tag) VALUES (${migration.tag})`);
    });
  }
}
