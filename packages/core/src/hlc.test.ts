import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  compareHlc,
  formatHlc,
  initialHlcState,
  parseHlc,
  receiveHlc,
  tickHlc,
  type HlcState,
} from './hlc.js';

const NOW = 1_800_000_000_000;

describe('format and parse', () => {
  it('round-trips', () => {
    const hlc = formatHlc({ wallMs: NOW, counter: 7 }, 'macbook');
    expect(parseHlc(hlc)).toEqual({ wallMs: NOW, counter: 7, deviceId: 'macbook' });
  });

  it('is fixed width, so a short time still sorts before a long one', () => {
    const early = formatHlc({ wallMs: 999, counter: 0 }, 'iphone');
    const later = formatHlc({ wallMs: 1000, counter: 0 }, 'iphone');
    expect(compareHlc(early, later)).toBeLessThan(0);
  });

  it('rejects bad input', () => {
    expect(() => parseHlc('nope')).toThrow();
    expect(() => formatHlc({ wallMs: -1, counter: 0 }, 'iphone')).toThrow();
    expect(() => formatHlc({ wallMs: 1, counter: 100_000 }, 'iphone')).toThrow();
    expect(() => formatHlc({ wallMs: 1, counter: 0 }, 'Bad-Id')).toThrow();
  });

  it('string order matches (wall, counter, device) order', () => {
    const arb = fc.record({
      wallMs: fc.integer({ min: 0, max: 4_000_000_000_000 }),
      counter: fc.integer({ min: 0, max: 99_999 }),
      deviceId: fc.constantFrom('iphone', 'macbook', 'pip'),
    });
    fc.assert(
      fc.property(arb, arb, (a, b) => {
        const expected =
          a.wallMs - b.wallMs ||
          a.counter - b.counter ||
          (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0);
        const actual = compareHlc(formatHlc(a, a.deviceId), formatHlc(b, b.deviceId));
        expect(Math.sign(actual)).toBe(Math.sign(expected));
      }),
    );
  });
});

describe('tickHlc', () => {
  it('uses the wall clock when it moves forward', () => {
    expect(tickHlc({ wallMs: NOW, counter: 3 }, NOW + 5)).toEqual({ wallMs: NOW + 5, counter: 0 });
  });

  it('increments the counter within the same millisecond', () => {
    expect(tickHlc({ wallMs: NOW, counter: 3 }, NOW)).toEqual({ wallMs: NOW, counter: 4 });
  });

  it('never goes backwards when the wall clock does', () => {
    expect(tickHlc({ wallMs: NOW, counter: 3 }, NOW - 60_000)).toEqual({
      wallMs: NOW,
      counter: 4,
    });
  });

  it('throws instead of overflowing the counter', () => {
    expect(() => tickHlc({ wallMs: NOW, counter: 99_999 }, NOW)).toThrow(/overflow/);
  });

  it('always produces strictly increasing clocks, whatever the wall clock does', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 2 * NOW }), { minLength: 2 }), (walls) => {
        let state: HlcState = initialHlcState;
        let previous = formatHlc(state, 'iphone');
        for (const now of walls) {
          state = tickHlc(state, now);
          const next = formatHlc(state, 'iphone');
          expect(compareHlc(next, previous)).toBeGreaterThan(0);
          previous = next;
        }
      }),
    );
  });
});

describe('receiveHlc', () => {
  it('moves past a remote clock that is ahead', () => {
    const remote = formatHlc({ wallMs: NOW + 1000, counter: 2 }, 'macbook');
    const next = receiveHlc({ wallMs: NOW, counter: 0 }, remote, NOW);
    expect(next).toEqual({ wallMs: NOW + 1000, counter: 3 });
  });

  it('takes the larger counter when both clocks share a wall time', () => {
    const remote = formatHlc({ wallMs: NOW, counter: 9 }, 'macbook');
    expect(receiveHlc({ wallMs: NOW, counter: 4 }, remote, NOW)).toEqual({
      wallMs: NOW,
      counter: 10,
    });
  });

  it('ignores a remote clock that is behind', () => {
    const remote = formatHlc({ wallMs: NOW - 5000, counter: 50 }, 'macbook');
    expect(receiveHlc({ wallMs: NOW, counter: 1 }, remote, NOW)).toEqual({
      wallMs: NOW,
      counter: 2,
    });
  });

  it('resets the counter when the local wall clock is the newest', () => {
    const remote = formatHlc({ wallMs: NOW - 5000, counter: 50 }, 'macbook');
    expect(receiveHlc({ wallMs: NOW - 10_000, counter: 1 }, remote, NOW)).toEqual({
      wallMs: NOW,
      counter: 0,
    });
  });

  it('does not let a clock far in the future drag ours forward', () => {
    const year = 365 * 24 * 60 * 60 * 1000;
    const remote = formatHlc({ wallMs: NOW + year, counter: 0 }, 'macbook');
    const next = receiveHlc({ wallMs: NOW, counter: 0 }, remote, NOW);
    expect(next.wallMs).toBe(NOW);
  });

  it('produces a clock newer than both inputs', () => {
    const arb = fc.record({
      wallMs: fc.integer({ min: 1, max: 2 * NOW }),
      counter: fc.integer({ min: 0, max: 1000 }),
    });
    fc.assert(
      fc.property(arb, arb, fc.integer({ min: 0, max: 2 * NOW }), (local, remote, now) => {
        const remoteHlc = formatHlc(remote, 'macbook');
        const next = receiveHlc(local, remoteHlc, now, Number.MAX_SAFE_INTEGER);
        const nextHlc = formatHlc(next, 'iphone');
        expect(compareHlc(nextHlc, formatHlc(local, 'iphone'))).toBeGreaterThan(0);
        expect(compareHlc(nextHlc, remoteHlc)).toBeGreaterThan(0);
      }),
    );
  });
});
