import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { Event } from '@pip/core';
import {
  COUNTER_SORT_KEY,
  LOG_SORT_KEY_MAX,
  MAX_SEQ,
  SCHEMA_VERSION,
  ingestIdFor,
  logSortKey,
  markerSortKey,
  parseIngestId,
  partitionKey,
} from './keys.js';
import type { AppendResult, EventStore, PullResult } from './store.js';

/** The part of the document client this store uses, so tests can supply a fake. */
export type DocumentClient = Pick<DynamoDBDocumentClient, 'send'>;

export type DynamoEventStoreOptions = {
  /** How many times to retry when another writer wins the counter. Default 12. */
  maxAttempts?: number;
  /** Wait before retry number `attempt` (1-based). Default: a short, growing, jittered delay. */
  backoffMs?: (attempt: number) => number;
};

/**
 * The event log in DynamoDB. One table, three kinds of item per user:
 *
 *   counter  META#SEQ        the last ingest number handed out
 *   marker   EVENT#<eventId> proves an event id was stored, and where
 *   log      LOG#<number>    the event itself, at its ingest number
 *
 * An append is one transaction that creates the marker (which must not exist), creates the
 * log item (which must not exist) and moves the counter from `n` to `n+1` (only if it is
 * still `n`). If another writer got there first, the counter check fails and we start over.
 * That makes ingest numbers gapless and in commit order, so a cursor can never skip an event.
 */
export class DynamoEventStore implements EventStore {
  private readonly maxAttempts: number;
  private readonly backoffMs: (attempt: number) => number;

  constructor(
    private readonly client: DocumentClient,
    private readonly tableName: string,
    options: DynamoEventStoreOptions = {},
  ) {
    this.maxAttempts = options.maxAttempts ?? 12;
    this.backoffMs = options.backoffMs ?? ((n) => Math.random() * 15 * n);
  }

  async append(userId: string, event: Event): Promise<AppendResult> {
    const pk = partitionKey(userId);

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      // Already stored? Then this is a retry, and the answer is the original ingest id.
      const marker = await this.getItem(pk, markerSortKey(event.eventId));
      if (marker) return { status: 'duplicate', ingestId: String(marker.ingestId) };

      const counter = await this.getItem(pk, COUNTER_SORT_KEY);
      const current = counter ? Number(counter.lastSeq) : 0;
      const next = current + 1;
      if (next > MAX_SEQ) throw new RangeError('Event log is full');
      const ingestId = ingestIdFor(next);

      try {
        await this.client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: this.tableName,
                  Item: {
                    pk,
                    sk: COUNTER_SORT_KEY,
                    recordType: 'counter',
                    schemaVersion: SCHEMA_VERSION,
                    lastSeq: next,
                  },
                  ...(counter
                    ? {
                        ConditionExpression: 'lastSeq = :current',
                        ExpressionAttributeValues: { ':current': current },
                      }
                    : { ConditionExpression: 'attribute_not_exists(pk)' }),
                },
              },
              {
                Put: {
                  TableName: this.tableName,
                  Item: {
                    pk,
                    sk: markerSortKey(event.eventId),
                    recordType: 'marker',
                    schemaVersion: SCHEMA_VERSION,
                    eventId: event.eventId,
                    ingestId,
                  },
                  ConditionExpression: 'attribute_not_exists(pk)',
                },
              },
              {
                Put: {
                  TableName: this.tableName,
                  Item: {
                    pk,
                    sk: logSortKey(next),
                    recordType: 'log',
                    schemaVersion: SCHEMA_VERSION,
                    ingestId,
                    eventId: event.eventId,
                    taskId: event.taskId,
                    event: { ...event, ingestId },
                  },
                  ConditionExpression: 'attribute_not_exists(pk)',
                },
              },
            ],
          }),
        );
        return { status: 'accepted', ingestId };
      } catch (error) {
        if (!(error instanceof TransactionCanceledException)) throw error;
        // Lost a race (or the same event was stored a moment ago). Look again from the top.
        await sleep(this.backoffMs(attempt));
      }
    }
    throw new Error(`Could not store event after ${this.maxAttempts} attempts`);
  }

  async pull(userId: string, after: string | null, limit: number): Promise<PullResult> {
    let first = 1;
    if (after !== null) {
      const seq = parseIngestId(after);
      if (seq === null) throw new RangeError(`Not an ingest id: ${after}`);
      first = seq + 1;
    }
    if (first > MAX_SEQ) return { events: [], nextCursor: after, hasMore: false };

    // A strongly consistent read is required. A lagging replica could return 1, 2 and 4 while
    // 3 hasn't arrived, and the device would move its cursor to 4 and never fetch 3.
    const response = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: 'pk = :pk AND sk BETWEEN :from AND :to',
        ExpressionAttributeValues: {
          ':pk': partitionKey(userId),
          ':from': logSortKey(first),
          ':to': LOG_SORT_KEY_MAX,
        },
        Limit: limit + 1,
        ConsistentRead: true,
        ScanIndexForward: true,
      }),
    );

    const items = response.Items ?? [];
    const events = items.slice(0, limit).map(toEvent);
    const last = events.at(-1);
    return {
      events,
      nextCursor: last?.ingestId ?? after,
      // A page can also end early at DynamoDB's 1 MB limit, which leaves a continuation key.
      hasMore: items.length > limit || response.LastEvaluatedKey !== undefined,
    };
  }

  private async getItem(pk: string, sk: string) {
    const response = await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: { pk, sk }, ConsistentRead: true }),
    );
    return response.Item;
  }
}

function toEvent(item: Record<string, unknown>): Event {
  if (item.recordType !== 'log') {
    throw new Error(`Expected a log item, got recordType=${String(item.recordType)}`);
  }
  if (item.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unknown item schemaVersion ${String(item.schemaVersion)}. Needs a migration.`);
  }
  return item.event as Event;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
