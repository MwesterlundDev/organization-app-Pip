import { parseEvent } from '@pip/core';
import { NetworkError, AuthRequiredError, type SyncTransport } from '@pip/sync';
import { getIdToken } from './google.js';

/** The real API, over HTTP, signed in with the cached Google token. */
export function apiUrl(): string {
  const url = process.env.PIP_API_URL?.replace(/\/+$/, '');
  if (!url) {
    console.error('Set PIP_API_URL to the ApiUrl output from `pnpm cdk deploy`.');
    process.exit(2);
  }
  return url;
}

async function call(base: string, method: 'GET' | 'POST', path: string, body?: unknown) {
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await getIdToken()}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw new NetworkError(error instanceof Error ? error.message : String(error));
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) throw new AuthRequiredError(text);
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status} ${text}`);
  return JSON.parse(text);
}

export function httpTransport(): SyncTransport {
  const base = apiUrl();
  return {
    push: async (events) => (await call(base, 'POST', '/events', { events })).results,
    pull: async (after, limit) => {
      const page = await call(
        base,
        'GET',
        `/events?limit=${limit}${after ? `&after=${after}` : ''}`,
      );
      return { ...page, events: page.events.map(parseEvent) };
    },
  };
}
