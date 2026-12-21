import { describe, expect, it } from 'vitest';
import { addDays, addMonths, deadlineForDay, monthGrid } from './days.js';
import { localDay } from './now.js';

describe('days', () => {
  it('counts across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('puts a deadline at the end of its own day', () => {
    const due = new Date(deadlineForDay('2026-12-18'));
    expect(localDay(due)).toBe('2026-12-18');
    expect([due.getHours(), due.getMinutes()]).toEqual([23, 59]);
  });

  it('moves by whole months without skipping one', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-01');
    expect(addMonths('2027-01-15', -1)).toBe('2026-12-01');
  });

  it('lays a month out in Sunday-first weeks', () => {
    // December 2026 starts on a Tuesday and has 31 days.
    const weeks = monthGrid('2026-12-21');
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([
      null,
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(weeks[4]?.slice(3)).toEqual(['2026-12-30', '2026-12-31', null, null]);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
  });
});
