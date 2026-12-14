import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoEventStore } from '../dynamo-store.js';
import type { Deps } from '../http.js';

/** Built once per Lambda container, outside the handler, so warm calls reuse the connection. */
export function createDeps(): Deps {
  const tableName = process.env.TABLE_NAME;
  if (!tableName) throw new Error('TABLE_NAME is not set');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
  return { store: new DynamoEventStore(client, tableName), ownerEmail: process.env.OWNER_EMAIL };
}
