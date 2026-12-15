import { describe, expect, it } from 'vitest';
import { EVAL_CONTEXT, SCENARIOS, passed, runEval } from './eval.js';
import type { PipProvider } from './provider.js';
import type { PipReply } from './schema.js';
import { checkVoice, sentenceCount } from './voice.js';

const reply = (text: string, summary: string | null = null): PipReply => ({
  reply: text,
  title: null,
  outcome: null,
  summary,
});

describe('checkVoice', () => {
  it('passes a reply in Pip’s voice', () => {
    expect(checkVoice(reply('Understandable. Too big, or bad timing?'))).toEqual({
      problems: [],
      warnings: [],
    });
  });

  it.each([
    ['Great job!', 'has an exclamation mark'],
    ['Nice work 🎉', 'has an emoji'],
    ['The form is overdue. Open it.', 'mentions overdue'],
    ['You have put this off 6 times. Open it.', 'counts postponements'],
    [Array(45).fill('word').join(' ') + '.', 'is 45 words long'],
  ])('flags %j', (text, problem) => {
    expect(checkVoice(reply(text)).problems).toContain(problem);
  });

  it('only warns about short sentences, which the voice doc\u2019s own examples have', () => {
    const report = checkVoice(
      reply(
        'Okay. Check the glove box for one minute. That\u2019s the entire job. Riveting stuff.',
      ),
    );
    expect(report.problems).toEqual([]);
    expect(report.warnings).toHaveLength(1);
  });

  it('flags a judgmental summary', () => {
    expect(checkVoice(reply('Fine.', 'Avoided it again.')).problems).toContain(
      'summary sounds judgmental',
    );
    expect(checkVoice(reply('Fine.', 'Felt tired; wants to do it tonight.')).problems).toEqual([]);
  });

  it('counts sentences', () => {
    expect(sentenceCount('One. Two? Three!')).toBe(3);
    expect(sentenceCount('Passport renewal, noted.')).toBe(1);
  });
});

describe('runEval', () => {
  const stub = (answer: PipReply | Error): PipProvider => {
    const run = async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    };
    return { generateFirstStep: run, shrinkTask: run, replyNotNow: run };
  };

  it('has the eight situations from the voice doc', () => {
    expect(new Set(SCENARIOS.map((s) => s.name[0]))).toEqual(
      new Set(['1', '2', '3', '4', '5', '6', '7', '8']),
    );
  });

  it('runs every scenario even when one fails, and reports what went wrong', async () => {
    const results = await runEval(stub(new Error('throttled')));
    expect(results).toHaveLength(SCENARIOS.length);
    expect(results.every((r) => r.error === 'throttled' && !passed(r))).toBe(true);
  });

  it('marks a reply that does the wrong thing as failed', async () => {
    const results = await runEval(stub(reply('Sure.')));
    expect(results[0]!.expectationProblems.length).toBeGreaterThan(0);
    expect(results[0]!.reply?.reply).toBe('Sure.');
  });

  it('gives the model a fixed time so dates have one right answer', () => {
    expect(EVAL_CONTEXT.now).toBe('2026-12-15T18:40:00-05:00');
  });
});
