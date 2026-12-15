import { unmarshall } from '@aws-sdk/util-dynamodb';
import { BedrockPip } from '@pip/pip';
import type { DynamoDBStreamHandler } from 'aws-lambda';
import { handleLogItem, type WorkerDeps } from '../pip-worker.js';
import { createDeps } from './deps.js';

const { store } = createDeps();
const deps: WorkerDeps = {
  store,
  pip: new BedrockPip({ modelId: process.env.PIP_MODEL_ID || undefined }),
};

/**
 * Reacts to new log items on the table's stream. A failure throws, so the batch is retried a
 * few times and then parked in the dead-letter queue. Handling a record twice is harmless.
 */
export const handler: DynamoDBStreamHandler = async (event) => {
  for (const record of event.Records) {
    if (record.eventName !== 'INSERT' || !record.dynamodb?.NewImage) continue;
    const result = await handleLogItem(
      deps,
      unmarshall(record.dynamodb.NewImage as Parameters<typeof unmarshall>[0]),
    );
    console.log('stream record', record.eventID, result);
  }
};
