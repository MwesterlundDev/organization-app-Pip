import { PipError, type PipProvider } from '@pip/pip';
import { z } from 'zod';
import type { HttpResult } from './push.js';

const text = z.string().min(1).max(2000);

/** What the phone sends for one turn. The server keeps nothing between turns. */
export const ConverseRequestSchema = z.object({
  /**
   * `not_now` continues a conversation. `shrink` asks for a smaller step straight away, and
   * `first_step` asks again for a step that never arrived.
   */
  mode: z.enum(['not_now', 'shrink', 'first_step']).default('not_now'),
  task: z.object({
    rawText: text,
    title: text.nullish(),
    firstStep: z.object({ text, shrinkLevel: z.number().int().min(0) }).nullish(),
    deadline: z.iso.datetime().nullish(),
    isDeskJob: z.boolean().optional(),
  }),
  context: z.object({ now: z.iso.datetime({ offset: true }), timeZone: z.string().min(1).max(64) }),
  /** The conversation so far, oldest first. For `not_now` it must end on the person's turn. */
  history: z
    .array(z.object({ role: z.enum(['user', 'pip']), text }))
    .max(20)
    .default([]),
});

/** POST /pip/converse. `body` is the parsed JSON request body. */
export async function handleConverse(pip: PipProvider, body: unknown): Promise<HttpResult> {
  const parsed = ConverseRequestSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid request', issues: parsed.error.issues.slice(0, 3) },
    };
  }
  const { mode, task, context, history } = parsed.data;
  if (mode === 'not_now' && history.at(-1)?.role !== 'user') {
    return { status: 400, body: { error: 'history must end with the person’s turn' } };
  }
  try {
    const reply =
      mode === 'first_step'
        ? await pip.generateFirstStep(task, context)
        : mode === 'shrink'
          ? await pip.shrinkTask(task, context)
          : await pip.replyNotNow(task, context, history);
    return { status: 200, body: reply };
  } catch (error) {
    if (!(error instanceof PipError)) throw error;
    console.error('Pip could not answer', error.message);
    // The phone falls back to its canned prompts when it sees this.
    return { status: 502, body: { error: 'Pip is unavailable' } };
  }
}
