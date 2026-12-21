import { ConverseReplySchema, localIsoWithOffset, type ConverseReply, type Task } from '@pip/core';
import { isSignedIn } from './auth';
import { isConfigured } from './config';
import { call } from './transport';

export type Turn = { role: 'user' | 'pip'; text: string };

/** Waiting longer than this is worse than a stock line. */
const TIMEOUT_MS = 15_000;

/** One turn of a "not now" chat, or null if Pip can't be reached, so stock lines are used. */
export function askPip(task: Task, history: Turn[]): Promise<ConverseReply | null> {
  return request('not_now', task, history);
}

/** Ask again for a first step that never arrived. Null if Pip can't be reached. */
export function askForStep(task: Task): Promise<ConverseReply | null> {
  return request('first_step', task, []);
}

async function request(
  mode: 'not_now' | 'first_step',
  task: Task,
  history: Turn[],
): Promise<ConverseReply | null> {
  if (!isConfigured || !isSignedIn()) return null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const body = await call(
      'POST',
      '/pip/converse',
      {
        mode,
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
