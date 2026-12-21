import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { PipError } from '@pip/pip';
import { converseHandler, pullHandler, pushHandler, type Deps } from './http.js';
import { MemoryEventStore } from './memory-store.js';
import { sampleEvent } from './store-contract.js';

const OWNER = 'me@example.com';
const ownerClaims = { sub: 'google-123', email: OWNER, email_verified: 'true' };

function request(opts: {
  body?: unknown;
  rawBody?: string;
  query?: Record<string, string>;
  claims?: Record<string, string>;
}): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    body: opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    isBase64Encoded: false,
    queryStringParameters: opts.query,
    requestContext: { authorizer: { jwt: { claims: opts.claims ?? ownerClaims, scopes: [] } } },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const setup = () => {
  const deps: Deps = { store: new MemoryEventStore(), ownerEmail: OWNER };
  return { deps, push: pushHandler(deps), pull: pullHandler(deps) };
};
const bodyOf = (r: { body?: string }) => JSON.parse(r.body ?? 'null');

describe('POST /events', () => {
  it('stores events and reports a result for each', async () => {
    const { push } = setup();
    const res = await push(request({ body: { events: [sampleEvent(1), sampleEvent(2)] } }));
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res).results).toEqual([
      { eventId: sampleEvent(1).eventId, status: 'accepted', ingestId: '000000000001' },
      { eventId: sampleEvent(2).eventId, status: 'accepted', ingestId: '000000000002' },
    ]);
  });

  it('answers a retry with duplicate and the original number', async () => {
    const { push } = setup();
    await push(request({ body: { events: [sampleEvent(1)] } }));
    const res = await push(request({ body: { events: [sampleEvent(1), sampleEvent(2)] } }));
    expect(bodyOf(res).results.map((r: { status: string }) => r.status)).toEqual([
      'duplicate',
      'accepted',
    ]);
    expect(bodyOf(res).results[0].ingestId).toBe('000000000001');
  });

  it('rejects an invalid event without blocking the others', async () => {
    const { push } = setup();
    const bad = { ...sampleEvent(2), hlc: 'nope' };
    const res = await push(request({ body: { events: [sampleEvent(1), bad, sampleEvent(3)] } }));
    const results = bodyOf(res).results;
    expect(results.map((r: { status: string }) => r.status)).toEqual([
      'accepted',
      'rejected',
      'accepted',
    ]);
    expect(results[1]).toMatchObject({
      eventId: bad.eventId,
      error: expect.stringContaining('hlc'),
    });
    expect(results[2].ingestId).toBe('000000000002'); // no number was wasted on the bad one
  });

  it('ignores an ingestId the client tries to set', async () => {
    const { push, pull } = setup();
    await push(request({ body: { events: [{ ...sampleEvent(1), ingestId: '000000009999' }] } }));
    const page = bodyOf(await pull(request({})));
    expect(page.events[0].ingestId).toBe('000000000001');
  });

  it('allows 50 events and refuses 51', async () => {
    const { push } = setup();
    const many = (n: number) => Array.from({ length: n }, (_, i) => sampleEvent(i + 1));
    expect((await push(request({ body: { events: many(50) } }))).statusCode).toBe(200);
    const { push: fresh } = setup();
    expect((await fresh(request({ body: { events: many(51) } }))).statusCode).toBe(400);
  });

  it('refuses bodies that are not the right shape', async () => {
    const { push } = setup();
    for (const rawBody of ['not json', '{}', '{"events":"x"}', '[]', 'null']) {
      expect((await push(request({ rawBody }))).statusCode).toBe(400);
    }
  });
});

describe('GET /events', () => {
  const seeded = async () => {
    const s = setup();
    await s.push(request({ body: { events: [1, 2, 3, 4, 5].map((i) => sampleEvent(i)) } }));
    return s;
  };

  it('returns events in order with a cursor', async () => {
    const { pull } = await seeded();
    const page = bodyOf(await pull(request({ query: { limit: '2' } })));
    expect(page.events.map((e: { ingestId: string }) => e.ingestId)).toEqual([
      '000000000001',
      '000000000002',
    ]);
    expect(page).toMatchObject({ nextCursor: '000000000002', hasMore: true });
  });

  it('continues from the cursor', async () => {
    const { pull } = await seeded();
    const page = bodyOf(await pull(request({ query: { after: '000000000002' } })));
    expect(page.events).toHaveLength(3);
    expect(page.hasMore).toBe(false);
  });

  it('refuses a bad cursor or limit', async () => {
    const { pull } = await seeded();
    for (const query of <Record<string, string>[]>[
      { after: 'abc' },
      { after: '1' },
      { limit: '0' },
      { limit: '9999' },
      { limit: 'x' },
    ]) {
      expect((await pull(request({ query }))).statusCode).toBe(400);
    }
  });

  it('only ever shows the signed-in user their own events', async () => {
    const { deps, pull } = await seeded();
    await deps.store.append('someone-else', sampleEvent(99));
    const page = bodyOf(await pull(request({})));
    expect(page.events).toHaveLength(5);
  });
});

describe('who may call', () => {
  it('turns away a different Google account with 403, for both endpoints', async () => {
    const { push, pull } = setup();
    const claims = { sub: 'x', email: 'other@example.com', email_verified: 'true' };
    expect((await push(request({ body: { events: [] }, claims }))).statusCode).toBe(403);
    expect((await pull(request({ claims }))).statusCode).toBe(403);
  });

  it('turns everyone away when no owner is configured', async () => {
    const deps: Deps = { store: new MemoryEventStore(), ownerEmail: undefined };
    expect((await pullHandler(deps)(request({}))).statusCode).toBe(403);
  });

  it('returns 500 without leaking details when the store fails', async () => {
    const deps: Deps = {
      store: {
        append: () => Promise.reject(new Error('secret table name')),
        pull: () => Promise.reject(new Error('boom')),
      },
      ownerEmail: OWNER,
    };
    const res = await pushHandler(deps)(request({ body: { events: [sampleEvent(1)] } }));
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret');
  });
});

describe('POST /pip/converse', () => {
  const answer = {
    reply: 'Understandable. Too big, or bad timing?',
    title: null,
    outcome: null,
    summary: null,
  };
  const valid = {
    task: { rawText: 'renew passport' },
    context: { now: '2026-12-15T18:40:00-05:00', timeZone: 'America/New_York' },
    history: [{ role: 'user', text: 'ugh not now' }],
  };
  const make = (impl?: () => Promise<typeof answer>) => {
    const calls: unknown[] = [];
    const run = impl ?? (async () => answer);
    const pip = {
      generateFirstStep: async (...args: unknown[]) => (calls.push(['first_step', args]), run()),
      shrinkTask: async (...args: unknown[]) => (calls.push(['shrink', args]), run()),
      replyNotNow: async (...args: unknown[]) => (calls.push(['not_now', args]), run()),
    };
    return { calls, handler: converseHandler({ pip, ownerEmail: OWNER }) };
  };

  it('returns Pip’s reply', async () => {
    const { handler, calls } = make();
    const res = await handler(request({ body: valid }));
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toEqual(answer);
    expect(calls).toHaveLength(1);
  });

  it('turns away a different Google account', async () => {
    const { handler, calls } = make();
    const res = await handler(
      request({ body: valid, claims: { ...ownerClaims, email: 'other@example.com' } }),
    );
    expect(res.statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it('rejects a malformed request with 400', async () => {
    const { handler } = make();
    expect(
      (await handler(request({ body: { ...valid, context: { now: 'tonight' } } }))).statusCode,
    ).toBe(400);
    expect((await handler(request({ rawBody: 'nope' }))).statusCode).toBe(400);
  });

  it('rejects a conversation that ends on Pip', async () => {
    const { handler } = make();
    const history = [{ role: 'pip', text: 'Hello.' }];
    expect((await handler(request({ body: { ...valid, history } }))).statusCode).toBe(400);
  });

  it('answers 502 when Pip can’t, so the phone can use its canned prompts', async () => {
    const { handler } = make(async () => {
      throw new PipError('throttled');
    });
    expect((await handler(request({ body: valid }))).statusCode).toBe(502);
  });

  it('lets "first_step" ask again for a step with no conversation', async () => {
    const { handler, calls } = make();
    const res = await handler(request({ body: { ...valid, mode: 'first_step', history: [] } }));
    expect(res.statusCode).toBe(200);
    expect((calls[0] as string[])[0]).toBe('first_step');
  });

  it('lets "shrink" ask for a smaller step with no conversation', async () => {
    const { handler, calls } = make();
    const res = await handler(request({ body: { ...valid, mode: 'shrink', history: [] } }));
    expect(res.statusCode).toBe(200);
    expect((calls[0] as string[])[0]).toBe('shrink');
  });
});
