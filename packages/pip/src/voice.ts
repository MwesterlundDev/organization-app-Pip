import type { PipReply } from './schema.js';

/** A reply longer than this is a wall of text, whatever its sentence count. */
export const MAX_REPLY_WORDS = 40;

export const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length;

export type VoiceReport = {
  /** Rules from the voice checklist that were broken. */
  problems: string[];
  /** Worth a look, but the voice doc's own examples do the same. */
  warnings: string[];
};

const EMOJI = /\p{Extended_Pictographic}/u;

/** Sentences, roughly: runs of text ending in . ? or !. Good enough to catch a wall of text. */
export function sentenceCount(text: string): number {
  return text.split(/[.!?]+(?:\s+|$)/).filter((s) => s.trim() !== '').length;
}

/**
 * The checks in the voice checklist that a program can make. Whether it is funny, or kind,
 * still takes a person reading the replies.
 */
export function checkVoice(reply: PipReply): VoiceReport {
  const problems: string[] = [];
  const warnings: string[] = [];
  const text = reply.reply;

  if (text.includes('!')) problems.push('has an exclamation mark');
  if (EMOJI.test(text) || (reply.summary && EMOJI.test(reply.summary)))
    problems.push('has an emoji');
  if (/\boverdue\b|\bpast due\b|\bbehind schedule\b/i.test(text)) problems.push('mentions overdue');
  if (/\b(?:\d+|several|many|again and again) (?:times|days in a row)\b/i.test(text))
    problems.push('counts postponements');
  // The voice doc's own examples run to four very short sentences, so length is judged in
  // words, and the sentence count is only a nudge.
  if (wordCount(text) > MAX_REPLY_WORDS) problems.push(`is ${wordCount(text)} words long`);
  else if (sentenceCount(text) > 2)
    warnings.push(`is ${sentenceCount(text)} sentences (the target is 1 or 2)`);

  if (reply.summary) {
    if (sentenceCount(reply.summary) > 1) problems.push('summary is more than one sentence');
    if (/\b(avoid\w*|procrastinat\w*|lazy|failed|gave up|again)\b/i.test(reply.summary))
      problems.push('summary sounds judgmental');
  }
  return { problems, warnings };
}
