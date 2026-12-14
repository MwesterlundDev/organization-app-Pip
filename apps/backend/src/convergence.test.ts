import { describe, expect, it } from 'vitest';
import { runConvergence, formatReport, type Transport } from './convergence.js';
import { DynamoEventStore } from './dynamo-store.js';
import { FakeDynamo } from './fake-dynamo.js';
import { MemoryEventStore } from './memory-store.js';
import { handlePull } from './pull.js';
import { handlePush, type PushResult } from './push.js';
import type { EventStore, PullResult } from './store.js';

/** A transport that calls the real handlers directly, with no network. */
const inProcess =
  (store: EventStore): (() => Transport) =>
  () => ({
    async push(events) {
      const res = await handlePush(store, 'user-1', { events });
      return (res.body as { results: PushResult[] }).results;
    },
    async pull(after, limit) {
      const res = await handlePull(store, 'user-1', {
        ...(after ? { after } : {}),
        limit: String(limit),
      });
      return res.body as PullResult;
    },
  });

describe('the convergence scenario', () => {
  it('passes against the in-memory store', async () => {
    const report = await runConvergence(inProcess(new MemoryEventStore()));
    expect(formatReport(report)).toContain('PASSED');
    expect(report.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('passes against the DynamoDB store (fake client), and again on a log that already has events', async () => {
    const store = new DynamoEventStore(new FakeDynamo(), 'events', {
      backoffMs: () => 0,
      maxAttempts: 60,
    });
    const first = await runConvergence(inProcess(store));
    const second = await runConvergence(inProcess(store));
    expect(first.passed && second.passed).toBe(true);
    expect(second.taskId).not.toBe(first.taskId);
  });

  it('actually fails when the server skips a number', async () => {
    const store = new MemoryEventStore();
    // Sabotage: a store that silently drops the 4th event it is asked to keep.
    let appended = 0;
    const lossy: EventStore = {
      pull: (u, a, l) => store.pull(u, a, l),
      append: async (u, e) =>
        ++appended === 4 ? { status: 'accepted', ingestId: '000000000004' } : store.append(u, e),
    };
    const report = await runConvergence(inProcess(lossy));
    expect(report.passed).toBe(false);
  });

  it('actually fails when the server hides late events from a device that already moved on', async () => {
    const store = new MemoryEventStore();
    const forgetful: EventStore = {
      append: (u, e) => store.append(u, e),
      // Always claims there is nothing new after the first page, as a broken cursor would.
      pull: async (u, a, l) =>
        a === null ? store.pull(u, a, l) : { events: [], nextCursor: a, hasMore: false },
    };
    const report = await runConvergence(inProcess(forgetful));
    expect(report.passed).toBe(false);
  });
});
