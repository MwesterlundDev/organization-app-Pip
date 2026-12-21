import { addDays } from '@pip/core';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A day as you'd say it: "today", "tomorrow", or "Fri 18 Dec". */
export function dayName(day: string, today: string): string {
  if (day === today) return 'today';
  if (day === addDays(today, 1)) return 'tomorrow';
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const year = day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${y}`;
  return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${d} ${MONTHS[m - 1]}${year}`;
}
