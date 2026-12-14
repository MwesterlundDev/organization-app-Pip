import { describe, expect, it } from 'vitest';
import { newEventId } from './ids.js';

describe('newEventId', () => {
  it('makes UUID v7 ids', () => {
    expect(newEventId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('sorts in creation order, even within one millisecond', () => {
    const ids = Array.from({ length: 2000 }, () => newEventId());
    expect([...ids].sort()).toEqual(ids);
  });

  it('never repeats', () => {
    const ids = Array.from({ length: 2000 }, () => newEventId());
    expect(new Set(ids).size).toBe(ids.length);
  });
});
