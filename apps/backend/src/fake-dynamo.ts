import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DocumentClient } from './dynamo-store.js';

type Item = Record<string, unknown>;
type Values = Record<string, unknown> | undefined;

/**
 * A small in-memory stand-in for DynamoDB, for testing `DynamoEventStore`.
 *
 * It is deliberately strict. It only understands the exact expressions the store uses and
 * throws on anything else, and it rejects reads that aren't strongly consistent. Each call
 * waits a few ticks before running, so concurrent callers genuinely interleave. A
 * transaction checks every condition and applies every write in one uninterrupted step.
 *
 * It does not replace testing against real DynamoDB. The convergence script does that.
 */
export class FakeDynamo implements DocumentClient {
  readonly items = new Map<string, Item>();
  transactions = 0;
  cancelled = 0;
  /** Runs just before each transaction is checked. Tests use it to play a rival writer. */
  interfere: (() => void) | undefined;
  private tick = 0;

  private key(pk: unknown, sk: unknown) {
    return `${String(pk)}\u0000${String(sk)}`;
  }

  async send(command: unknown): Promise<never> {
    // Different callers pause for different lengths, so their steps interleave.
    for (let i = (this.tick++ * 7) % 4; i > 0; i--) await Promise.resolve();

    if (command instanceof GetCommand) return this.get(command.input) as never;
    if (command instanceof QueryCommand) return this.query(command.input) as never;
    if (command instanceof TransactWriteCommand) return this.transact(command.input) as never;
    throw new Error('FakeDynamo: unsupported command');
  }

  private get(input: { Key?: Item; ConsistentRead?: boolean }) {
    if (input.ConsistentRead !== true) throw new Error('FakeDynamo: read must be consistent');
    const item = this.items.get(this.key(input.Key?.pk, input.Key?.sk));
    return { Item: item ? structuredClone(item) : undefined };
  }

  private query(input: {
    KeyConditionExpression?: string;
    ExpressionAttributeValues?: Values;
    ConsistentRead?: boolean;
    Limit?: number;
  }) {
    if (input.ConsistentRead !== true) throw new Error('FakeDynamo: read must be consistent');
    if (input.KeyConditionExpression !== 'pk = :pk AND sk BETWEEN :from AND :to') {
      throw new Error(`FakeDynamo: unsupported query: ${input.KeyConditionExpression}`);
    }
    const v = input.ExpressionAttributeValues ?? {};
    const matches = [...this.items.values()]
      .filter(
        (i) =>
          i.pk === v[':pk'] &&
          String(i.sk) >= String(v[':from']) &&
          String(i.sk) <= String(v[':to']),
      )
      .sort((a, b) => (String(a.sk) < String(b.sk) ? -1 : 1));
    const limit = input.Limit ?? matches.length;
    return { Items: structuredClone(matches.slice(0, limit)), LastEvaluatedKey: undefined };
  }

  private transact(input: TransactWriteCommand['input']) {
    this.transactions++;
    this.interfere?.();
    const puts = (input.TransactItems ?? []).map((t) => {
      if (!t.Put?.Item) throw new Error('FakeDynamo: only Put is supported in transactions');
      return t.Put as {
        Item: Item;
        ConditionExpression?: string;
        ExpressionAttributeValues?: Values;
      };
    });

    const reasons = puts.map((put) => {
      const existing = this.items.get(this.key(put.Item.pk, put.Item.sk));
      return {
        Code: this.conditionHolds(put.ConditionExpression, existing, put.ExpressionAttributeValues)
          ? 'None'
          : 'ConditionalCheckFailed',
      };
    });
    if (reasons.some((r) => r.Code !== 'None')) {
      this.cancelled++;
      throw new TransactionCanceledException({
        message: 'Transaction cancelled',
        $metadata: {},
        CancellationReasons: reasons,
      });
    }
    for (const put of puts)
      this.items.set(this.key(put.Item.pk, put.Item.sk), structuredClone(put.Item));
    return {};
  }

  private conditionHolds(
    expression: string | undefined,
    existing: Item | undefined,
    values: Values,
  ) {
    if (expression === undefined) return true;
    if (expression === 'attribute_not_exists(pk)') return existing === undefined;
    if (expression === 'lastSeq = :current')
      return existing !== undefined && existing.lastSeq === values?.[':current'];
    throw new Error(`FakeDynamo: unsupported condition: ${expression}`);
  }
}
