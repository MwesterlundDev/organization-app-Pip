import { formatHlc, parseEvent, type Event } from '@pip/core';
import { PipError, type PipProvider, type PipReply } from '@pip/pip';
import { describe, expect, it } from 'vitest';
import { MemoryEventStore } from './memory-store.js';
import { handleCaptured, handleLogItem, pipEventId } from './pip-worker.js';

const NOW = 1_800_000_100_000;
const captured = (over: Partial<Event> = {}): Event =>
  parseEvent({
    eventId: '019b0000-0000-7000-8000-000000000001',
    taskId: 'task-1',
    type: 'TaskCaptured',
    hlc: formatHlc({ wallMs: NOW - 5_000, counter: 0 }, 'iphone'),
    deviceId: 'iphone',
    createdAt: new Date(NOW - 5_000).toISOString(),
    schemaVersion: 1,
    payload: { rawText: 'renew passport', source: 'text' },
    ...over,
  });

const reply: PipReply = {
  reply: 'Passport renewal, noted. First step: find your current passport.',
  title: 'Renew passport',
  outcome: { type: 'FirstStepSuggested', step: 'Find your current passport', shrinkLevel: 0 },
  summary: null,
};

function setup(answer: PipReply | Error = reply) {
  const calls: string[] = [];
  const pip: PipProvider = {
    generateFirstStep: async (task) => {
      calls.push(task.rawText);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    shrinkTask: async () => reply,
    replyNotNow: async () => reply,
  };
  const store = new MemoryEventStore();
  const deps = { store, pip, now: () => NOW };
  const all = async () => (await store.pull('u1', null, 100)).events;
  return { store, deps, calls, all };
}

describe('handleCaptured', () => {
  it('writes the first step and a tidy title as Pip', async () => {
    const { deps, all } = setup();
    expect(await handleCaptured(deps, 'u1', captured())).toBe('suggested');
    const written = await all();
    expect(written.map((e) => [e.type, e.deviceId, e.taskId])).toEqual([
      ['FirstStepSuggested', 'pip', 'task-1'],
      ['TaskUpdated', 'pip', 'task-1'],
    ]);
    expect(written[0]!.payload).toEqual({ step: 'Find your current passport', shrinkLevel: 0 });
    expect(written[1]!.payload).toEqual({ title: 'Renew passport' });
  });

  it('stamps its events after the capture, so they win over it', async () => {
    const { deps, all } = setup();
    const event = captured();
    await handleCaptured(deps, 'u1', event);
    for (const e of await all()) expect(e.hlc > event.hlc).toBe(true);
  });

  it('writes nothing extra when the same record is delivered again', async () => {
    const { deps, all } = setup();
    await handleCaptured(deps, 'u1', captured());
    await handleCaptured(deps, 'u1', captured());
    expect(await all()).toHaveLength(2);
  });

  it('skips a reply without a title, writing only the step', async () => {
    const { deps, all } = setup({ ...reply, title: null });
    await handleCaptured(deps, 'u1', captured());
    expect((await all()).map((e) => e.type)).toEqual(['FirstStepSuggested']);
  });

  it('ignores other events, Pip’s own events and the test script’s tasks', async () => {
    const { deps, calls, all } = setup();
    const started = parseEvent({ ...captured(), type: 'Started', payload: {} });
    expect(await handleCaptured(deps, 'u1', started)).toBe('skipped');
    expect(await handleCaptured(deps, 'u1', captured({ deviceId: 'pip' }))).toBe('skipped');
    expect(await handleCaptured(deps, 'u1', captured({ taskId: 'convergence-test-1' }))).toBe(
      'skipped',
    );
    expect(calls).toEqual([]);
    expect(await all()).toEqual([]);
  });

  it('throws when Pip is unavailable, so the stream retries', async () => {
    const { deps, all } = setup(new PipError('throttled'));
    await expect(handleCaptured(deps, 'u1', captured())).rejects.toThrow('throttled');
    expect(await all()).toEqual([]);
  });

  it('throws when Pip answers with the wrong kind of outcome', async () => {
    const { deps } = setup({ ...reply, outcome: null });
    await expect(handleCaptured(deps, 'u1', captured())).rejects.toThrow('first step');
  });
});

describe('pipEventId', () => {
  it('is a valid event id, and the same every time', () => {
    const id = pipEventId('019b0000-0000-7000-8000-000000000001', 'first-step');
    expect(id).toBe(pipEventId('019b0000-0000-7000-8000-000000000001', 'first-step'));
    expect(id).not.toBe(pipEventId('019b0000-0000-7000-8000-000000000001', 'title'));
    expect(id).not.toBe(pipEventId('019b0000-0000-7000-8000-000000000002', 'first-step'));
    expect(() => parseEvent({ ...captured(), eventId: id })).not.toThrow();
  });
});

describe('handleLogItem', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    pk: 'USER#u1',
    sk: 'LOG#000000000001',
    recordType: 'log',
    schemaVersion: 1,
    event: captured(),
    ...over,
  });

  it('takes the user from the partition key', async () => {
    const { deps, store } = setup();
    expect(await handleLogItem(deps, item())).toBe('suggested');
    expect((await store.pull('u1', null, 10)).events).toHaveLength(2);
  });

  it('ignores counters and markers', async () => {
    const { deps, calls } = setup();
    expect(await handleLogItem(deps, item({ recordType: 'marker' }))).toBe('skipped');
    expect(await handleLogItem(deps, item({ recordType: 'counter' }))).toBe('skipped');
    expect(calls).toEqual([]);
  });

  it('refuses an item layout it does not know', async () => {
    const { deps } = setup();
    await expect(handleLogItem(deps, item({ schemaVersion: 2 }))).rejects.toThrow('schemaVersion');
  });
});
