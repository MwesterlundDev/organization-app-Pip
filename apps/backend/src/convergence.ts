import {
  formatHlc,
  newEventId,
  parseEvent,
  parseHlc,
  receiveHlc,
  reduceTask,
  tickHlc,
  initialHlcState,
  type DeviceId,
  type Event,
  type EventType,
  type HlcState,
  type Task,
} from '@pip/core';
import type { PushResult } from './push.js';
import type { PullResult } from './store.js';

/** How a client reaches the server. Real HTTP in the script, in-process handlers in tests. */
export interface Transport {
  push(events: Event[]): Promise<PushResult[]>;
  pull(after: string | null, limit: number): Promise<PullResult>;
}

const MAX_PUSH = 50;
const MINUTE = 60_000;

/** A pretend device: its own clock, its own copy of the events, its own cursor and outbox. */
class SimClient {
  readonly events = new Map<string, Event>();
  readonly outbox: Event[] = [];
  cursor: string | null = null;
  private clock: HlcState = initialHlcState;

  constructor(
    readonly name: string,
    readonly deviceId: DeviceId,
    private readonly transport: Transport,
    private readonly pageSize = 100,
  ) {}

  /** Write an event locally, stamped by this device's own clock at `wallMs`. */
  write(taskId: string, type: EventType, payload: object, wallMs: number): Event {
    this.clock = tickHlc(this.clock, wallMs);
    const event = parseEvent({
      eventId: newEventId(),
      taskId,
      type,
      hlc: formatHlc(this.clock, this.deviceId),
      deviceId: this.deviceId,
      createdAt: new Date(wallMs).toISOString(),
      schemaVersion: 1,
      payload,
    });
    this.events.set(event.eventId, event);
    this.outbox.push(event);
    return event;
  }

  /** Send everything in the outbox. Returns what the server said about each event. */
  async push(): Promise<PushResult[]> {
    const results: PushResult[] = [];
    for (let i = 0; i < this.outbox.length; i += MAX_PUSH) {
      results.push(...(await this.transport.push(this.outbox.slice(i, i + MAX_PUSH))));
    }
    return results;
  }

  /** Mark the outbox as sent, given the server's results. Rejections are an error. */
  settle(results: PushResult[]) {
    const bad = results.filter((r) => r.status === 'rejected');
    if (bad.length) throw new Error(`${this.name}: server rejected ${JSON.stringify(bad)}`);
    for (const r of results) {
      const stored = this.events.get(r.eventId ?? '');
      if (stored && r.status !== 'rejected')
        this.events.set(stored.eventId, { ...stored, ingestId: r.ingestId });
    }
    this.outbox.length = 0;
  }

  /** Pull everything after this device's cursor, page by page. */
  async pull(nowMs: number): Promise<number> {
    let received = 0;
    for (;;) {
      const page = await this.transport.pull(this.cursor, this.pageSize);
      for (const raw of page.events) {
        const event = parseEvent(raw);
        this.events.set(event.eventId, event);
        this.clock = receiveHlc(this.clock, event.hlc, nowMs);
        received++;
      }
      this.cursor = page.nextCursor;
      if (!page.hasMore) return received;
    }
  }

  eventsFor(taskId: string): Event[] {
    return [...this.events.values()].filter((e) => e.taskId === taskId);
  }
}

export type Check = { name: string; ok: boolean; detail?: string };
export type ConvergenceReport = { passed: boolean; checks: Check[]; taskId: string };

/**
 * Two pretend devices make conflicting edits while one is "offline", then sync through the
 * server. Passes only if both, and a brand new third device, end up with the same task,
 * and the server numbered everything without gaps.
 *
 * Timeline (wall time in ms from `start`):
 *   0       phone captures the task and pushes
 *   5-20k   Mac, offline, edits the title, snoozes, flags it a desk job, then drops it
 *   10-15k  phone, online, retitles it, moves it to a day, starts it, marks it done, pushes
 *   later   Mac comes online. Its events were stamped earlier than the phone's, but reach the
 *           server later, so they arrive "late" and must still reach the phone.
 */
export async function runConvergence(
  makeTransport: () => Transport,
  options: { start?: number } = {},
): Promise<ConvergenceReport> {
  // Simulated time must come after everything already in the log. A device that has seen
  // later events keeps its clock ahead of them, which is correct, but it would make a rerun
  // right after a previous run stamp the "earlier" edits as later and break the premise.
  const probe = new SimClient('probe', 'iphone', makeTransport(), 200);
  await probe.pull(Date.now());
  const newest = Math.max(0, ...[...probe.events.values()].map((e) => parseHlc(e.hlc).wallMs));
  const start = options.start ?? Math.max(Date.now(), newest + MINUTE);
  const taskId = `convergence-test-${newEventId()}`;
  const phone = new SimClient('phone', 'iphone', makeTransport());
  const mac = new SimClient('mac', 'macbook', makeTransport());
  const fresh = new SimClient('fresh device', 'iphone', makeTransport(), 3); // tiny pages
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail?: string) =>
    checks.push({ name, ok, ...(ok || !detail ? {} : { detail }) });

  // 1. The phone captures the task and syncs. The Mac picks it up.
  phone.write(taskId, 'TaskCaptured', { rawText: 'renew passport', source: 'text' }, start);
  const firstPush = await phone.push();
  phone.settle(firstPush);
  await mac.pull(start + 1_000);
  check('the Mac received the capture', mac.eventsFor(taskId).length === 1);

  // 2. The Mac goes offline and edits. Its clock is the earlier one.
  const deadline = new Date(start + 7 * 24 * 60 * MINUTE).toISOString();
  const b1 = mac.write(taskId, 'TaskUpdated', { title: 'Renew passport', deadline }, start + 5_000);
  mac.write(
    taskId,
    'Snoozed',
    { reason: 'bad_timing', until: new Date(start + 180 * MINUTE).toISOString() },
    start + 6_000,
  );
  mac.write(taskId, 'TaskUpdated', { isDeskJob: true }, start + 7_000);
  mac.write(taskId, 'Dropped', { reason: 'fresh start' }, start + 20_000);

  // 3. Meanwhile the phone, online, makes conflicting edits and finishes the task.
  const a1 = phone.write(taskId, 'TaskUpdated', { title: 'Renew my passport' }, start + 10_000);
  phone.write(taskId, 'MovedToDay', { day: '2026-12-20' }, start + 11_000);
  phone.write(taskId, 'Started', {}, start + 12_000);
  const a4 = phone.write(taskId, 'Done', {}, start + 15_000);
  const phonePush = await phone.push();
  phone.settle(phonePush);
  check(
    "the phone's events were all accepted",
    phonePush.every((r) => r.status === 'accepted'),
  );

  // 4. The Mac comes online and pushes, then pushes again as if its first reply was lost.
  const macEvents = [...mac.outbox];
  const macPush = await mac.push();
  check(
    "the Mac's events were all accepted",
    macPush.length === 4 && macPush.every((r) => r.status === 'accepted'),
  );
  const retry = await mac.push();
  const sameNumbers = retry.every(
    (r, i) =>
      r.status === 'duplicate' && r.ingestId === (macPush[i] as { ingestId: string }).ingestId,
  );
  check(
    'pushing the same events again changed nothing (all duplicates, same numbers)',
    sameNumbers,
  );
  mac.settle(macPush);

  // 5. Everyone catches up. The phone must receive events stamped before its own.
  await mac.pull(start + 60_000);
  await phone.pull(start + 60_000);
  await fresh.pull(start + 60_000);

  const late = macEvents.map((e) => mac.events.get(e.eventId)!);
  const stampedEarlier = (e: Event) => e.hlc < a1.hlc;
  const doneNumber = phone.events.get(a4.eventId)?.ingestId ?? '';
  check(
    'late events (older clock, newer arrival) reached the phone after its cursor had moved on',
    late.every((e) => phone.events.has(e.eventId) && (e.ingestId ?? '') > doneNumber) &&
      late.some((e) => stampedEarlier(e)) &&
      stampedEarlier(b1),
  );

  // 6. Same events everywhere.
  const ids = (c: SimClient) =>
    c
      .eventsFor(taskId)
      .map((e) => e.eventId)
      .sort()
      .join();
  check(
    'phone, Mac and a fresh device hold exactly the same 9 events',
    ids(phone) === ids(mac) && ids(mac) === ids(fresh) && phone.eventsFor(taskId).length === 9,
    `${phone.eventsFor(taskId).length} / ${mac.eventsFor(taskId).length} / ${fresh.eventsFor(taskId).length}`,
  );

  // 7. Same task everywhere.
  const taskOf = (c: SimClient): Task | null => reduceTask(c.eventsFor(taskId));
  const [tPhone, tMac, tFresh] = [taskOf(phone), taskOf(mac), taskOf(fresh)];
  check(
    'all three devices compute an identical task',
    JSON.stringify(tPhone) === JSON.stringify(tMac) &&
      JSON.stringify(tMac) === JSON.stringify(tFresh) &&
      tPhone !== null,
  );

  // 8. And it is the right task: every rule resolved the way we decided.
  check('Done beat the later Dropped', tPhone?.status === 'done' && tPhone.dropReason === null);
  check('the later title won, whichever device wrote it', tPhone?.title === 'Renew my passport');
  check(
    'the later schedule won (move beat the snooze)',
    JSON.stringify(tPhone?.scheduledFor) === JSON.stringify({ kind: 'day', day: '2026-12-20' }),
  );
  check(
    'fields only the Mac wrote survived (deadline, desk job)',
    tPhone?.deadline === deadline && tPhone?.isDeskJob === true,
  );
  check('the start was counted once', tPhone?.startCount === 1);

  // 9. The server's numbering has no gaps, across the whole log and every run so far.
  const all: SimClient = new SimClient('audit', 'iphone', makeTransport(), 50);
  await all.pull(start + 60_000);
  const numbers = [...all.events.values()].map((e) => Number(e.ingestId)).sort((x, y) => x - y);
  const gapless = numbers.every((n, i) => n === i + 1);
  check(
    'the server numbered every event 1, 2, 3... with no gaps',
    gapless && numbers.length > 0,
    `${numbers.length} events, first ${numbers[0]}, last ${numbers.at(-1)}`,
  );

  return { passed: checks.every((c) => c.ok), checks, taskId };
}

export function formatReport(report: ConvergenceReport): string {
  const lines = report.checks.map(
    (c) => `${c.ok ? '✓' : '✗'} ${c.name}${c.detail ? `  (${c.detail})` : ''}`,
  );
  lines.push(
    '',
    report.passed ? 'PASSED: the devices converged.' : 'FAILED: the devices did not converge.',
  );
  return lines.join('\n');
}
