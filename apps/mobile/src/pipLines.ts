/**
 * Pip's lines for moments where the app speaks without the network. Written in Pip's voice:
 * dry, short, never at your expense. docs/Pip-voice-and-examples.md has the rules.
 */

const DONE = [
  'Done. Noted for the record.',
  'Excellent. I’ll inform the board.',
  'One fewer thing. The minutes will reflect this.',
  'Closed. Quietly impressive.',
  'Done. Historians will be notified.',
];

/** While the five minutes run. */
export const STARTED_LINE =
  'Five minutes on the clock. Leaving after that is allowed. So is staying.';

/** When they're up. */
export const TIME_UP_LINE = 'That’s the five. Stopping here is a perfectly good outcome.';

/** After "stop here", once you've said when it comes back. */
export const LATER_TODAY_LINE = 'Later it is. It isn’t going anywhere.';
export const TOMORROW_LINE = 'Tomorrow, then. Today’s effort has been noted.';

/** A line for finishing a task. Rotates, so it doesn't get stale. */
export function doneLine(): string {
  return DONE[Math.floor(Math.random() * DONE.length)]!;
}
