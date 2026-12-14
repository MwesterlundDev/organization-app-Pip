import { describe, expect, it } from 'vitest';
import { DynamoEventStore } from './dynamo-store.js';
import { FakeDynamo } from './fake-dynamo.js';
import { SCHEMA_VERSION } from './keys.js';
import { describeEventStore, sampleEvent } from './store-contract.js';

const make = (fake = new FakeDynamo()) =>
  new DynamoEventStore(fake, 'events', { backoffMs: () => 0, maxAttempts: 60 });

describeEventStore('dynamo (fake client)', () => make());

describe('DynamoEventStore', () => {
  it('writes the counter, a marker and the log item, each with a recordType and schemaVersion', async () => {
    const fake = new FakeDynamo();
    await make(fake).append('u1', sampleEvent(1));
    const items = [...fake.items.values()];
    expect(items.map((i) => i.recordType).sort()).toEqual(['counter', 'log', 'marker']);
    expect(items.every((i) => i.schemaVersion === SCHEMA_VERSION)).toBe(true);
    expect(items.find((i) => i.recordType === 'counter')).toMatchObject({ lastSeq: 1 });
  });

  it('really did have to retry under contention', async () => {
    const fake = new FakeDynamo();
    const store = make(fake);
    await Promise.all(Array.from({ length: 25 }, (_, i) => store.append('u1', sampleEvent(i + 1))));
    expect(fake.cancelled).toBeGreaterThan(0);
    expect(fake.transactions).toBeGreaterThan(25);
  });

  it('gives up with an error, and stores nothing, if it can never win the counter', async () => {
    const fake = new FakeDynamo();
    const store = new DynamoEventStore(fake, 'events', { backoffMs: () => 0, maxAttempts: 3 });
    // A rival writer moves the counter just before every attempt commits.
    fake.interfere = () => {
      const key = 'USER#u1\u0000META#SEQ';
      const lastSeq = Number(fake.items.get(key)?.lastSeq ?? 0) + 1;
      fake.items.set(key, {
        pk: 'USER#u1',
        sk: 'META#SEQ',
        recordType: 'counter',
        schemaVersion: 1,
        lastSeq,
      });
    };
    await expect(store.append('u1', sampleEvent(1))).rejects.toThrow(/after 3 attempts/);
    expect(fake.transactions).toBe(3);
    expect([...fake.items.values()].filter((i) => i.recordType !== 'counter')).toEqual([]);
  });

  it('refuses a malformed cursor', async () => {
    await expect(make().pull('u1', 'abc', 10)).rejects.toThrow();
  });

  it('does not use eventually consistent reads', async () => {
    const fake = new FakeDynamo();
    // The fake throws on any read that is not strongly consistent, so this passing proves it.
    const store = make(fake);
    await store.append('u1', sampleEvent(1));
    await store.pull('u1', null, 10);
    expect(fake.items.size).toBe(3);
  });
});
