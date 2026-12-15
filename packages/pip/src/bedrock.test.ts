import { describe, expect, it } from 'vitest';
import type { ConverseCommand, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { BedrockPip, toMessages, upcomingDays, type BedrockLike } from './bedrock.js';
import { PipError } from './provider.js';
import { PipReplySchema } from './schema.js';

const context = { now: '2026-12-15T18:40:00-05:00', timeZone: 'America/New_York' };
const task = { rawText: 'renew passport' };

const answer = (input: unknown): ConverseCommandOutput =>
  ({
    output: {
      message: { role: 'assistant', content: [{ toolUse: { name: 'pip_reply', input } }] },
    },
  }) as ConverseCommandOutput;

/** A fake Bedrock that records what it was sent and replies with `response`. */
function fake(response: ConverseCommandOutput | Error) {
  const sent: ConverseCommand['input'][] = [];
  const client: BedrockLike = {
    send: async (command) => {
      sent.push(command.input);
      if (response instanceof Error) throw response;
      return response;
    },
  };
  return { client, sent };
}

const firstStep = {
  reply: 'Passport renewal, noted. First step: find your current passport.',
  title: 'Renew passport',
  outcome: { type: 'FirstStepSuggested', step: 'Find current passport', shrinkLevel: 0 },
  summary: null,
};

describe('generateFirstStep', () => {
  it('returns the validated reply', async () => {
    const { client } = fake(answer(firstStep));
    expect(await new BedrockPip({ client }).generateFirstStep(task, context)).toEqual(firstStep);
  });

  it('forces the JSON tool, caches the prompt and tells the model the time', async () => {
    const { client, sent } = fake(answer(firstStep));
    await new BedrockPip({ client, modelId: 'test-model' }).generateFirstStep(task, context);
    const input = sent[0]!;
    expect(input.modelId).toBe('test-model');
    expect(input.toolConfig?.toolChoice).toEqual({ tool: { name: 'pip_reply' } });
    expect(input.system?.at(-1)).toEqual({ cachePoint: { type: 'default' } });
    const text = input.messages?.[0]?.content?.[0]?.text ?? '';
    expect(text).toContain('Task, as captured: renew passport');
    expect(text).toContain('2026-12-15T18:40:00-05:00 (America/New_York)');
  });
});

describe('a reply that breaks the contract', () => {
  const rejects = async (response: ConverseCommandOutput | Error) => {
    const { client } = fake(response);
    await expect(new BedrockPip({ client }).generateFirstStep(task, context)).rejects.toThrow(
      PipError,
    );
  };

  it('is rejected when a snooze has no real date', () =>
    rejects(
      answer({
        reply: 'Tonight it is.',
        title: null,
        outcome: { type: 'Snoozed', reason: 'bad_timing', until: 'tonight' },
        summary: 'Wants to do it tonight.',
      }),
    ));

  it('is rejected when a field is missing', () => rejects(answer({ reply: 'Hello.' })));

  it('is rejected when the model answers without the tool', () =>
    rejects({ output: { message: { role: 'assistant', content: [{ text: 'hi' }] } } } as never));

  it('is reported as a PipError when the call itself fails', () => rejects(new Error('throttled')));
});

describe('replyNotNow', () => {
  it('sends the conversation as alternating turns', async () => {
    const { client, sent } = fake(
      answer({ reply: 'Too big, or bad timing?', title: null, outcome: null, summary: null }),
    );
    await new BedrockPip({ client }).replyNotNow(task, context, [
      { role: 'pip', text: 'The passport is still here.' },
      { role: 'user', text: 'ugh not now' },
    ]);
    expect(sent[0]!.messages?.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('refuses a conversation that ends on Pip', () => {
    const { client } = fake(answer(firstStep));
    expect(() =>
      new BedrockPip({ client }).replyNotNow(task, context, [{ role: 'pip', text: 'Hi.' }]),
    ).toThrow(PipError);
  });
});

describe('toMessages', () => {
  it('merges turns of the same speaker so roles always alternate', () => {
    const messages = toMessages('brief', [
      { role: 'user', text: 'one' },
      { role: 'user', text: 'two' },
    ]);
    expect(messages).toHaveLength(1);
    expect(messages[0]!.content?.[0]?.text).toBe('brief\none\ntwo');
  });
});

describe('the reply schema', () => {
  it('accepts the examples in the voice doc', () => {
    expect(
      PipReplySchema.safeParse({
        reply: 'Fair.',
        title: null,
        outcome: { type: 'MovedToDay', day: '2026-12-17' },
        summary: 'Prefers Thursday.',
      }).success,
    ).toBe(true);
  });

  it('will not shrink a step to level 0', () => {
    expect(
      PipReplySchema.safeParse({
        reply: 'x',
        title: null,
        outcome: { type: 'StepShrunk', step: 'x', shrinkLevel: 0 },
        summary: 'x',
      }).success,
    ).toBe(false);
  });
});

describe('upcomingDays', () => {
  it('lists today and the week ahead with their weekdays', () => {
    expect(upcomingDays('2026-12-15T18:40:00-05:00')).toBe(
      'Tue 2026-12-15 (today), Wed 2026-12-16, Thu 2026-12-17, Fri 2026-12-18, Sat 2026-12-19, Sun 2026-12-20, Mon 2026-12-21, Tue 2026-12-22',
    );
  });

  it('uses the date as written, so a late evening in New York is still today', () => {
    expect(upcomingDays('2026-12-31T23:30:00-05:00')).toContain(
      'Thu 2026-12-31 (today), Fri 2027-01-01',
    );
  });

  it('is part of what the model is told', async () => {
    const { client, sent } = fake(answer(firstStep));
    await new BedrockPip({ client }).generateFirstStep(task, context);
    expect(sent[0]!.messages?.[0]?.content?.[0]?.text).toContain('Thu 2026-12-17');
  });
});
