/**
 * Hybrid logical clock (HLC).
 *
 * An HLC is a string: `<15-digit wall ms>-<5-digit counter>-<deviceId>`.
 * Every part is fixed width, so ordinary string comparison gives the right order.
 * The device id is last, which makes two events from different devices never tie.
 *
 * The HLC decides who wins a conflict. It does not decide what a device has seen;
 * that is the server's `ingestId`.
 */

export type Hlc = string;

export const HLC_PATTERN = /^\d{15}-\d{5}-[a-z0-9]+$/;

const WALL_WIDTH = 15;
const COUNTER_WIDTH = 5;
const MAX_COUNTER = 10 ** COUNTER_WIDTH - 1;

/** A remote clock further ahead than this is not allowed to pull our clock forward. */
export const DEFAULT_MAX_DRIFT_MS = 24 * 60 * 60 * 1000;

/** A device's clock: the highest wall time it has seen, and a counter for ties within that ms. */
export type HlcState = { wallMs: number; counter: number };

export type ParsedHlc = HlcState & { deviceId: string };

export const initialHlcState: HlcState = { wallMs: 0, counter: 0 };

export function formatHlc(state: HlcState, deviceId: string): Hlc {
  if (!Number.isInteger(state.wallMs) || state.wallMs < 0 || state.wallMs >= 10 ** WALL_WIDTH) {
    throw new RangeError(`HLC wall time out of range: ${state.wallMs}`);
  }
  if (!Number.isInteger(state.counter) || state.counter < 0 || state.counter > MAX_COUNTER) {
    throw new RangeError(`HLC counter out of range: ${state.counter}`);
  }
  if (!/^[a-z0-9]+$/.test(deviceId)) {
    throw new RangeError(`HLC device id must be lowercase letters and digits: ${deviceId}`);
  }
  const wall = String(state.wallMs).padStart(WALL_WIDTH, '0');
  const counter = String(state.counter).padStart(COUNTER_WIDTH, '0');
  return `${wall}-${counter}-${deviceId}`;
}

export function parseHlc(hlc: Hlc): ParsedHlc {
  if (!HLC_PATTERN.test(hlc)) {
    throw new RangeError(`Not a valid HLC: ${hlc}`);
  }
  const [wall, counter, deviceId] = hlc.split('-') as [string, string, string];
  return { wallMs: Number(wall), counter: Number(counter), deviceId };
}

/** Negative if a is older, positive if a is newer, zero if identical. */
export function compareHlc(a: Hlc, b: Hlc): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Advance the clock for a local event (or before sending). Never goes backwards. */
export function tickHlc(state: HlcState, nowMs: number): HlcState {
  const wallMs = Math.max(state.wallMs, nowMs);
  const counter = wallMs === state.wallMs ? state.counter + 1 : 0;
  return checked({ wallMs, counter });
}

/**
 * Advance the clock after receiving an event from another device.
 *
 * A remote wall time more than `maxDriftMs` ahead of `nowMs` is ignored for the clock
 * update, so one device with a wrong clock cannot drag every other device's clock into
 * the future. The event itself is still accepted by the reducer.
 */
export function receiveHlc(
  state: HlcState,
  remote: Hlc,
  nowMs: number,
  maxDriftMs: number = DEFAULT_MAX_DRIFT_MS,
): HlcState {
  const parsed = parseHlc(remote);
  const remoteIsSane = parsed.wallMs - nowMs <= maxDriftMs;
  const remoteWall = remoteIsSane ? parsed.wallMs : 0;

  const wallMs = Math.max(state.wallMs, remoteWall, nowMs);
  const counters: number[] = [];
  if (wallMs === state.wallMs) counters.push(state.counter);
  if (remoteIsSane && wallMs === parsed.wallMs) counters.push(parsed.counter);
  const counter = counters.length === 0 ? 0 : Math.max(...counters) + 1;
  return checked({ wallMs, counter });
}

function checked(state: HlcState): HlcState {
  if (state.counter > MAX_COUNTER) {
    throw new RangeError('HLC counter overflow: too many events within one millisecond');
  }
  return state;
}
