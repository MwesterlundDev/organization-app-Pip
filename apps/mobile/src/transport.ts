import { parseEvent } from '@pip/core';
import { AccessRefusedError, NetworkError, type SyncTransport } from '@pip/sync';
import { getIdToken } from './auth';
import { apiUrl } from './config';

/** A signed-in request to the API. */
export async function call(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const token = await getIdToken();
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      method,
      ...(signal ? { signal } : {}),
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw new NetworkError(error instanceof Error ? error.message : 'Network request failed');
  }
  const text = await response.text();
  if (response.status === 401 || response.status === 403) throw new AccessRefusedError(text);
  if (!response.ok) throw new Error(`Server error ${response.status}`);
  return JSON.parse(text);
}

/** The real API, signed in as the current Google account. */
export const httpTransport: SyncTransport = {
  push: async (events) => (await call('POST', '/events', { events })).results,
  pull: async (after, limit) => {
    const page = await call('GET', `/events?limit=${limit}${after ? `&after=${after}` : ''}`);
    return { ...page, events: page.events.map(parseEvent) };
  },
};
