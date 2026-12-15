import { z } from 'zod';

/** An ISO 8601 instant in UTC, e.g. 2026-12-18T13:00:00.000Z. Same shape as core's events. */
const instant = z.iso.datetime();

/**
 * How a conversation ended. Each type matches the payload of the event the app will write, so
 * the app never has to parse free text. `until` and `day` are real dates: Pip is given the
 * current time and time zone so it can turn "tonight" or "Thursday" into one.
 */
export const OutcomeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('FirstStepSuggested'),
    step: z.string().min(1),
    shrinkLevel: z.number().int().min(0),
  }),
  z.object({
    type: z.literal('StepShrunk'),
    step: z.string().min(1),
    shrinkLevel: z.number().int().min(1),
  }),
  z.object({
    type: z.literal('Snoozed'),
    reason: z.enum(['too_big', 'bad_timing']),
    until: instant,
  }),
  z.object({ type: z.literal('MovedToDay'), day: z.iso.date() }),
  z.object({ type: z.literal('Started') }),
]);
export type Outcome = z.infer<typeof OutcomeSchema>;

/** Every Pip call returns exactly this. See docs/Pip-voice-and-examples.md. */
export const PipReplySchema = z.object({
  /** What Pip says. One or two short sentences. */
  reply: z.string().min(1),
  /** A tidy name for the task. Only set when first suggesting a step; otherwise null. */
  title: z.string().min(1).nullable(),
  /** Set only when the conversation ends with a change. */
  outcome: OutcomeSchema.nullable(),
  /** Set only when the conversation ends. One factual, kind sentence. */
  summary: z.string().min(1).nullable(),
});
export type PipReply = z.infer<typeof PipReplySchema>;

/** The same schema as JSON Schema, for the model's tool definition. */
export const pipReplyJsonSchema: Record<string, unknown> = z.toJSONSchema(PipReplySchema, {
  io: 'input',
});
delete pipReplyJsonSchema.$schema;
