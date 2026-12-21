import { z } from 'zod';
import { localDay } from './now.js';

/**
 * The phone's side of a "not now" conversation: reading Pip's reply, turning how it ended into
 * an event, and the choices that work with no network at all.
 */

const step = z.string().min(1);

const OutcomeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('FirstStepSuggested'), step, shrinkLevel: z.number().int().min(0) }),
  z.object({ type: z.literal('StepShrunk'), step, shrinkLevel: z.number().int().min(0) }),
  z.object({
    type: z.literal('Snoozed'),
    reason: z.enum(['too_big', 'bad_timing']),
    until: z.iso.datetime(),
  }),
  z.object({ type: z.literal('MovedToDay'), day: z.iso.date() }),
  z.object({ type: z.literal('Started') }),
]);
export type ConverseOutcome = z.infer<typeof OutcomeSchema>;

export const ConverseReplySchema = z.object({
  reply: z.string().min(1),
  /** A tidy name for the task, sent along with a first step. */
  title: z.string().min(1).nullish(),
  outcome: OutcomeSchema.nullable(),
  summary: z.string().min(1).nullable(),
});
export type ConverseReply = z.infer<typeof ConverseReplySchema>;

/** The event an outcome stands for. The outcome's other fields are the event's payload. */
export function outcomeEvent({ type, ...payload }: ConverseOutcome) {
  return { type, payload };
}

/** The current time with the device's own offset, e.g. 2026-12-15T18:40:00-05:00. */
export function localIsoWithOffset(nowMs: number): string {
  const date = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${localDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export type TimeChoice = {
  id: 'tonight' | 'tomorrow' | 'weekend';
  label: string;
  outcome: ConverseOutcome;
};

const TONIGHT_HOUR = 19;
const MORNING_HOUR = 9;

/**
 * "When, then?" without Pip. Tonight is offered only before 19:00, and the weekend (Saturday)
 * only on a weekday.
 */
export function timeChoices(nowMs: number): TimeChoice[] {
  const now = new Date(nowMs);
  const at = (daysAhead: number, hour: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, hour);
  const snooze = (until: Date): ConverseOutcome => ({
    type: 'Snoozed',
    reason: 'bad_timing',
    until: until.toISOString(),
  });

  const choices: TimeChoice[] = [];
  if (now.getHours() < TONIGHT_HOUR) {
    choices.push({ id: 'tonight', label: 'Tonight', outcome: snooze(at(0, TONIGHT_HOUR)) });
  }
  choices.push({ id: 'tomorrow', label: 'Tomorrow morning', outcome: snooze(at(1, MORNING_HOUR)) });
  const weekday = now.getDay();
  if (weekday >= 1 && weekday <= 5) {
    choices.push({
      id: 'weekend',
      label: 'This weekend',
      outcome: { type: 'MovedToDay', day: localDay(at(6 - weekday, 0)) },
    });
  }
  return choices;
}
