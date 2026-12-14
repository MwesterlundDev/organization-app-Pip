import { z } from 'zod';

/** Attachments are links and notes in v1. Screenshots wait for v2. */
export const AttachmentSchema = z.discriminatedUnion('kind', [
  z.object({
    attachmentId: z.uuidv7(),
    kind: z.literal('link'),
    url: z.url(),
    label: z.string().min(1).optional(),
  }),
  z.object({
    attachmentId: z.uuidv7(),
    kind: z.literal('note'),
    text: z.string().min(1),
  }),
]);

export type Attachment = z.infer<typeof AttachmentSchema>;
