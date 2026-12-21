import { z } from 'zod';
import { AttachmentSchema } from './attachments.js';
import { HLC_PATTERN } from './hlc.js';

export const DEVICE_IDS = ['iphone', 'macbook', 'pip'] as const;
export const DeviceIdSchema = z.enum(DEVICE_IDS);
export type DeviceId = z.infer<typeof DeviceIdSchema>;

/** An ISO 8601 instant in UTC, e.g. 2026-12-18T13:00:00.000Z. Never date-only. */
const instant = z.iso.datetime();

/** A calendar day with no time, e.g. 2026-12-18. */
const day = z.iso.date();

const shrinkLevel = z.number().int().min(0);

/** Fields shared by every event. */
const envelope = z.object({
  eventId: z.uuidv7(),
  taskId: z.string().min(1),
  hlc: z.string().regex(HLC_PATTERN),
  deviceId: DeviceIdSchema,
  createdAt: instant,
  schemaVersion: z.literal(1),
  conversation: z.object({ summary: z.string().min(1) }).optional(),
  /** Set by the server on arrival. Absent on local events until they have synced. */
  ingestId: z.string().min(1).optional(),
});

const empty = z.object({});

export const TaskCaptured = envelope.extend({
  type: z.literal('TaskCaptured'),
  payload: z.object({
    rawText: z.string().min(1),
    source: z.enum(['text', 'voice']),
    attachments: z.array(AttachmentSchema).optional(),
  }),
});

export const FirstStepSuggested = envelope.extend({
  type: z.literal('FirstStepSuggested'),
  payload: z.object({ step: z.string().min(1), shrinkLevel }),
});

/** `shrinkLevel` is absolute, not "+1", so replaying the event twice cannot shrink twice. */
export const StepShrunk = envelope.extend({
  type: z.literal('StepShrunk'),
  payload: z.object({ step: z.string().min(1), shrinkLevel }),
});

export const TaskUpdated = envelope.extend({
  type: z.literal('TaskUpdated'),
  payload: z
    .object({
      title: z.string().min(1).optional(),
      /** `null` removes the deadline. */
      deadline: instant.nullable().optional(),
      isDeskJob: z.boolean().optional(),
      isUrgent: z.boolean().optional(),
      /** Where you've put it in the queue, low first. `null` hands it back to the usual order. */
      position: z.number().nullable().optional(),
    })
    .refine((p) => Object.values(p).some((v) => v !== undefined), {
      message: 'TaskUpdated must change at least one field',
    }),
});

export const Snoozed = envelope.extend({
  type: z.literal('Snoozed'),
  payload: z.object({
    reason: z.enum(['too_big', 'bad_timing']),
    until: instant,
  }),
});

export const MovedToDay = envelope.extend({
  type: z.literal('MovedToDay'),
  payload: z.object({ day }),
});

export const Started = envelope.extend({
  type: z.literal('Started'),
  /** How long was signed up for. Left out means the usual five minutes. */
  payload: z.object({ minutes: z.number().int().positive().optional() }),
});

export const Done = envelope.extend({ type: z.literal('Done'), payload: empty });

export const Dropped = envelope.extend({
  type: z.literal('Dropped'),
  payload: z.object({ reason: z.string().min(1).optional() }),
});

/** A conversation that ended with no outcome. It carries only `conversation.summary`. */
export const PipNote = envelope
  .extend({ type: z.literal('PipNote'), payload: empty })
  .refine((e) => e.conversation !== undefined, {
    message: 'PipNote must carry conversation.summary',
    path: ['conversation'],
  });

export const AttachmentAdded = envelope.extend({
  type: z.literal('AttachmentAdded'),
  payload: z.object({ attachment: AttachmentSchema }),
});

export const EventSchema = z.discriminatedUnion('type', [
  TaskCaptured,
  FirstStepSuggested,
  StepShrunk,
  TaskUpdated,
  Snoozed,
  MovedToDay,
  Started,
  Done,
  Dropped,
  PipNote,
  AttachmentAdded,
]);

export type Event = z.infer<typeof EventSchema>;
export type EventType = Event['type'];

/** Validate an event from the network, another device or disk. Throws a ZodError. */
export function parseEvent(input: unknown): Event {
  return EventSchema.parse(input);
}

export function safeParseEvent(input: unknown) {
  return EventSchema.safeParse(input);
}
