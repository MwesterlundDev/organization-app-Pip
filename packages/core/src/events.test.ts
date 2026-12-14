import { describe, expect, it } from 'vitest';
import { parseEvent, safeParseEvent } from './events.js';
import { newEventId } from './ids.js';
import { baseFields } from './testing.js';

const T = 1_800_000_000_000;
const link = { attachmentId: newEventId(), kind: 'link', url: 'https://example.com/form' };
const note = { attachmentId: newEventId(), kind: 'note', text: 'Bring the old passport' };

const valid = [
  {
    type: 'TaskCaptured',
    payload: { rawText: 'renew passport', source: 'voice', attachments: [link, note] },
  },
  { type: 'FirstStepSuggested', payload: { step: 'Find the old passport', shrinkLevel: 0 } },
  { type: 'StepShrunk', payload: { step: 'Open the drawer', shrinkLevel: 1 } },
  { type: 'TaskUpdated', payload: { title: 'Renew passport' } },
  { type: 'TaskUpdated', payload: { deadline: '2026-12-18T13:00:00.000Z', isUrgent: true } },
  { type: 'TaskUpdated', payload: { deadline: null } },
  { type: 'Snoozed', payload: { reason: 'bad_timing', until: '2026-12-14T23:00:00.000Z' } },
  { type: 'MovedToDay', payload: { day: '2026-12-18' } },
  { type: 'Started', payload: {} },
  { type: 'Done', payload: {} },
  { type: 'Dropped', payload: {} },
  { type: 'Dropped', payload: { reason: 'fresh start' } },
  { type: 'AttachmentAdded', payload: { attachment: link } },
  { type: 'PipNote', payload: {}, conversation: { summary: 'Felt overwhelmed by the list.' } },
] as const;

const make = (extra: object) => ({ ...baseFields(T), ...extra });

describe('parseEvent', () => {
  it.each(valid.map((v) => [v.type + ' ' + JSON.stringify(v.payload).slice(0, 40), v] as const))(
    'accepts %s',
    (_name, v) => {
      const input = make(v);
      expect(parseEvent(input)).toMatchObject({ type: v.type });
    },
  );

  it('accepts a conversation summary and a server ingestId', () => {
    const input = make({
      type: 'Snoozed',
      payload: { reason: 'too_big', until: '2026-12-14T23:00:00.000Z' },
      conversation: { summary: 'Too big for tonight.' },
      ingestId: '01JABC',
    });
    expect(parseEvent(input).ingestId).toBe('01JABC');
  });

  it('survives a JSON round trip', () => {
    for (const v of valid) {
      const event = parseEvent(make(v));
      expect(parseEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
    }
  });
});

describe('rejections', () => {
  const reject = (extra: object, base: object = baseFields(T)) =>
    expect(safeParseEvent({ ...base, ...extra }).success).toBe(false);

  it('rejects an unknown type', () => reject({ type: 'Exploded', payload: {} }));
  it('rejects a missing payload', () => reject({ type: 'Done' }));
  it('rejects an event id that is not a UUID v7', () =>
    reject({ type: 'Done', payload: {}, eventId: 'abc' }));
  it('rejects a malformed HLC', () => reject({ type: 'Done', payload: {}, hlc: '123' }));
  it('rejects an unknown device', () => reject({ type: 'Done', payload: {}, deviceId: 'toaster' }));
  it('rejects another schema version', () =>
    reject({ type: 'Done', payload: {}, schemaVersion: 2 }));
  it('rejects an empty TaskUpdated', () => reject({ type: 'TaskUpdated', payload: {} }));
  it('rejects a date-only deadline', () =>
    reject({ type: 'TaskUpdated', payload: { deadline: '2026-12-18' } }));
  it('rejects a deadline with no timezone', () =>
    reject({ type: 'TaskUpdated', payload: { deadline: '2026-12-18T08:00:00' } }));
  it('rejects a snooze with no time', () =>
    reject({ type: 'Snoozed', payload: { reason: 'bad_timing' } }));
  it('rejects a snooze with an unknown reason', () =>
    reject({ type: 'Snoozed', payload: { reason: 'lazy', until: '2026-12-14T23:00:00.000Z' } }));
  it('rejects a move to a day with a time on it', () =>
    reject({ type: 'MovedToDay', payload: { day: '2026-12-18T08:00:00.000Z' } }));
  it('rejects a negative shrink level', () =>
    reject({ type: 'StepShrunk', payload: { step: 'x', shrinkLevel: -1 } }));
  it('rejects a PipNote with no summary', () => reject({ type: 'PipNote', payload: {} }));
  it('rejects a link attachment with a bad url', () =>
    reject({
      type: 'AttachmentAdded',
      payload: { attachment: { attachmentId: newEventId(), kind: 'link', url: 'not a url' } },
    }));
  it('rejects non-objects', () => {
    for (const bad of [null, undefined, 'event', 42, []]) {
      expect(safeParseEvent(bad).success).toBe(false);
    }
  });
});
