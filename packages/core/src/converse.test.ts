import { describe, expect, it } from 'vitest';
import { ConverseReplySchema, localIsoWithOffset, outcomeEvent, timeChoices } from './converse.js';

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
const ids = (nowMs: number) => timeChoices(nowMs).map((c) => c.id);

describe('timeChoices', () => {
  // 15 December 2026 is a Tuesday.
  it('offers tonight, tomorrow morning and the weekend on a weekday afternoon', () => {
    const [tonight, morning, weekend] = timeChoices(at(15, 14));
    expect(tonight?.outcome).toMatchObject({ until: new Date(at(15, 19)).toISOString() });
    expect(morning?.outcome).toMatchObject({ until: new Date(at(16, 9)).toISOString() });
    expect(weekend?.outcome).toEqual({ type: 'MovedToDay', day: '2026-12-19' });
  });

  it('drops tonight once the evening has begun', () => {
    expect(ids(at(15, 19))).toEqual(['tomorrow', 'weekend']);
  });

  it('drops the weekend once it has arrived', () => {
    expect(ids(at(19, 10))).toEqual(['tonight', 'tomorrow']);
    expect(ids(at(20, 10))).toEqual(['tonight', 'tomorrow']);
  });
});

describe('a reply from Pip', () => {
  it('turns its outcome into an event', () => {
    const reply = ConverseReplySchema.parse({
      reply: 'Check the glove box.',
      title: null,
      outcome: { type: 'StepShrunk', step: 'Check the glove box', shrinkLevel: 1 },
      summary: 'Felt too big.',
    });
    expect(outcomeEvent(reply.outcome!)).toEqual({
      type: 'StepShrunk',
      payload: { step: 'Check the glove box', shrinkLevel: 1 },
    });
  });

  it('is refused if the outcome is nonsense', () => {
    const bad = { reply: 'Sure.', outcome: { type: 'Done' }, summary: null };
    expect(ConverseReplySchema.safeParse(bad).success).toBe(false);
  });
});

describe('localIsoWithOffset', () => {
  it('names the same instant, on the local clock', () => {
    const nowMs = at(15, 18);
    const iso = localIsoWithOffset(nowMs);
    expect(iso).toMatch(/^2026-12-15T18:00:00[+-]\d\d:\d\d$/);
    expect(Date.parse(iso)).toBe(nowMs);
  });
});
