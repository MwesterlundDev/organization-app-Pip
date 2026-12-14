import { LocalStore, migrate } from '@pip/sync';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { openDatabaseSync } from 'expo-sqlite';

/**
 * The phone's database. Opened once, migrated on every start (a no-op once up to date), and
 * handed to the shared sync engine. Capture works from here with no account and no network.
 */
const sqlite = openDatabaseSync('pip.db');
sqlite.execSync('PRAGMA journal_mode = WAL');

const db = drizzle(sqlite);
migrate(db);

export const store = new LocalStore(db, { deviceId: 'iphone' });
