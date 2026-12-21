import { localDay } from './now.js';

/** Calendar arithmetic for picking days, all in the device's own time zone. */

const parts = (day: string) => day.split('-').map(Number) as [number, number, number];

/** The day some days after another one (or before, if negative). */
export function addDays(day: string, count: number): string {
  const [y, m, d] = parts(day);
  return localDay(new Date(y, m - 1, d + count));
}

/** A deadline picked as a day means the end of that day. */
export function deadlineForDay(day: string): string {
  const [y, m, d] = parts(day);
  return new Date(y, m - 1, d, 23, 59).toISOString();
}

/** The first day of the month some months away, as YYYY-MM-01. */
export function addMonths(day: string, count: number): string {
  const [y, m] = parts(day);
  return localDay(new Date(y, m - 1 + count, 1));
}

/** The weeks of a month, Sunday first. Blank squares before and after it are null. */
export function monthGrid(day: string): (string | null)[][] {
  const [y, m] = parts(day);
  const leading = new Date(y, m - 1, 1).getDay();
  const length = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = Array.from({ length: leading }, () => null);
  for (let d = 1; d <= length; d++) cells.push(localDay(new Date(y, m - 1, d)));
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
