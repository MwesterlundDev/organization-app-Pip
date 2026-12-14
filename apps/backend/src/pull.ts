import { parseIngestId } from './keys.js';
import type { HttpResult } from './push.js';
import type { EventStore } from './store.js';

export const DEFAULT_PULL_LIMIT = 100;
export const MAX_PULL_LIMIT = 200;

/** GET /events?after=<ingestId>&limit=<n> */
export async function handlePull(
  store: EventStore,
  userId: string,
  query: Record<string, string | undefined>,
): Promise<HttpResult> {
  let after: string | null = null;
  if (query.after !== undefined && query.after !== '') {
    if (parseIngestId(query.after) === null) {
      return { status: 400, body: { error: '`after` must be an ingestId from an earlier pull' } };
    }
    after = query.after;
  }

  let limit = DEFAULT_PULL_LIMIT;
  if (query.limit !== undefined) {
    limit = Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PULL_LIMIT) {
      return { status: 400, body: { error: `\`limit\` must be 1 to ${MAX_PULL_LIMIT}` } };
    }
  }

  return { status: 200, body: await store.pull(userId, after, limit) };
}
