import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { authenticate } from './auth.js';
import { handlePull } from './pull.js';
import { handlePush, type HttpResult } from './push.js';
import type { EventStore } from './store.js';

export type Deps = { store: EventStore; ownerEmail: string | undefined };
type ApiEvent = APIGatewayProxyEventV2WithJWTAuthorizer;

const json = (status: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode: status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** Wrap a handler with sign-in checks and error handling. */
function guarded(deps: Deps, run: (userId: string, event: ApiEvent) => Promise<HttpResult>) {
  return async (event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> => {
    const auth = authenticate(event.requestContext.authorizer?.jwt?.claims, deps.ownerEmail);
    if (!auth.ok) return json(403, { error: 'Forbidden' });
    try {
      const result = await run(auth.userId, event);
      return json(result.status, result.body);
    } catch (error) {
      console.error('Unhandled error', error);
      return json(500, { error: 'Internal error' });
    }
  };
}

export const pushHandler = (deps: Deps) =>
  guarded(deps, async (userId, event) => {
    let body: unknown;
    try {
      const text = event.isBase64Encoded
        ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
        : (event.body ?? '');
      body = JSON.parse(text);
    } catch {
      return { status: 400, body: { error: 'Body must be JSON' } };
    }
    return handlePush(deps.store, userId, body);
  });

export const pullHandler = (deps: Deps) =>
  guarded(deps, (userId, event) =>
    handlePull(deps.store, userId, event.queryStringParameters ?? {}),
  );
