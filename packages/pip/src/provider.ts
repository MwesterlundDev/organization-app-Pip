import type { PipReply } from './schema.js';

/** Where "now" is, so Pip can turn "tonight" or "Thursday" into a real date. */
export type PipContext = {
  /** The current time as an ISO string with the local offset, e.g. 2026-12-15T18:40:00-05:00. */
  now: string;
  /** IANA name, e.g. America/New_York. */
  timeZone: string;
};

export type PipTask = {
  rawText: string;
  title?: string | null;
  firstStep?: { text: string; shrinkLevel: number } | null;
  /** ISO instant. */
  deadline?: string | null;
  isDeskJob?: boolean;
};

/** One line of a conversation. Pip's own turns are `pip`. A conversation must end on `user`. */
export type Turn = { role: 'user' | 'pip'; text: string };

/**
 * Pip's brain, behind a small interface so the model behind it (Bedrock today, maybe the
 * direct Claude API later) is a one-file change.
 */
export interface PipProvider {
  /** A new task was captured: a tiny first step and a tidy title. */
  generateFirstStep(task: PipTask, context: PipContext): Promise<PipReply>;
  /** The current step is still too big: a smaller one. */
  shrinkTask(task: PipTask, context: PipContext): Promise<PipReply>;
  /** One turn of a "not now" conversation. */
  replyNotNow(task: PipTask, context: PipContext, history: Turn[]): Promise<PipReply>;
}

/** Pip's reply was unusable (the model failed, or broke the JSON contract). */
export class PipError extends Error {
  override name = 'PipError';
}
