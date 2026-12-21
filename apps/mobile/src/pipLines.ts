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

/** "Not now". The first two also open and steer the chat when Pip can't be reached. */
export const NOT_NOW_OPENING = 'Not now is allowed. Too big, or bad timing?';
export const NOT_NOW_WHEN = 'Fair. When’s better?';
export const NOT_NOW_OFFLINE_TYPED =
  'I can’t read that without a connection. Too big, or bad timing?';
export const SHRUNK_LINE = 'Smaller it is. The bar is now on the floor.';
export const TIME_LINES = {
  tonight: 'Tonight it is.',
  tomorrow: 'Tomorrow morning it is.',
  weekend: 'The weekend, then.',
};

/** Stock smaller steps, for when Pip can't write one for the task. */
export function smallerStep(shrinkLevel: number): string {
  return shrinkLevel <= 1
    ? 'Open it and look at it for one minute'
    : 'Just put it where you can see it';
}

/** A line for finishing a task. Rotates, so it doesn't get stale. */
export function doneLine(): string {
  return DONE[Math.floor(Math.random() * DONE.length)]!;
}
