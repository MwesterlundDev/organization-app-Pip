import { ConverseReplySchema, localIsoWithOffset, type ConverseReply, type Task } from '@pip/core';
import { isSignedIn } from './auth';
import { isConfigured } from './config';
import { call } from './transport';

export type Turn = { role: 'user' | 'pip'; text: string };

/** Waiting longer than this is worse than a stock line. */
const TIMEOUT_MS = 15_000;

/** One turn with Pip, or null if it can't be reached, so the caller uses the stock lines. */
export async function askPip(task: Task, history: Turn[]): Promise<ConverseReply | null> {
  if (!isConfigured || !isSignedIn()) return null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const body = await call(
      'POST',
      '/pip/converse',
      {
        mode: 'not_now',
        task: {
          rawText: task.rawText.slice(0, 2000),
          title: task.title,
          firstStep: task.firstStep,
          deadline: task.deadline,
          isDeskJob: task.isDeskJob,
        },
        context: {
          now: localIsoWithOffset(Date.now()),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        },
        history: history.slice(-20),
      },
      abort.signal,
    );
    return ConverseReplySchema.parse(body);
  } catch (error) {
    console.warn('Pip could not be reached', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
