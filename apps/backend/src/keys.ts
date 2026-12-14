/**
 * The one place that knows how items are laid out in the event table.
 *
 * Every item has an explicit `recordType`. Readers and the stream filter check that
 * attribute and never read meaning out of the sort key's text. The prefixes below exist
 * only to keep keys unique and ordered within a user's partition.
 */

/** Bump this if the item layout changes, and write a migration that finds old items by it. */
export const SCHEMA_VERSION = 1;

export type RecordType = 'log' | 'marker' | 'counter';

const INGEST_ID_WIDTH = 12;
export const MAX_SEQ = 10 ** INGEST_ID_WIDTH - 1;

export const partitionKey = (userId: string): string => `USER#${userId}`;

/** The public ingest id for a sequence number: zero-padded, so strings sort like numbers. */
export function ingestIdFor(seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) {
    throw new RangeError(`Sequence number out of range: ${seq}`);
  }
  return String(seq).padStart(INGEST_ID_WIDTH, '0');
}

/** Parse an ingest id a client sent back to us. Returns `null` if it isn't one. */
export function parseIngestId(value: string): number | null {
  if (!/^\d{12}$/.test(value)) return null;
  const seq = Number(value);
  return seq >= 1 ? seq : null;
}

export const logSortKey = (seq: number): string => `LOG#${ingestIdFor(seq)}`;
export const markerSortKey = (eventId: string): string => `EVENT#${eventId}`;
export const COUNTER_SORT_KEY = 'META#SEQ';

/** Inclusive bounds covering every log item. Used to page through the log in order. */
export const LOG_SORT_KEY_MAX = `LOG#${'9'.repeat(INGEST_ID_WIDTH)}`;
