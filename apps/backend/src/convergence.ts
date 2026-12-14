import { parseHlc, type Event } from '@pip/core';
import { LocalStore, migrate, syncOnce, type PushResult, type SyncTransport } from '@pip/sync';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';

/** How a client reaches the server. Real HTTP in the script, in-process handlers in tests. */
export type Transport = SyncTransport;

const MINUTE = 60_000;

/** A pretend device: the real sync engine on an in-memory database, with a clock we control. */
class SimDevice {
  readonly store: LocalStore;
  readonly clock = { now: 0 };

  constructor(
    readonly name: string,
    deviceId: 'iphone' | 'macbook',
    private readonly transport: Transport,
  ) {
    const db = drizzle(new Database(':memory:'));
    migrate(db);
    this.store = new LocalStore(db, { deviceId, now: () => this.clock.now });
  }

  /** Make an edit, stamped by this device's own clock at `wallMs`. */
  write(taskId: string, type: Event['type'], payload: object, wallMs: number): Event {
    this.clock.now = wallMs;
    return this.store.record(taskId, type, payload);
  }

  /** Send what is waiting, without marking it sent, so a lost reply can be simulated. */
  async pushRaw(): Promise<PushResult[]> {
    return this.transport.push(this.store.outbox(50));
  }

  settle(results: PushResult[]) {
    this.store.markPushed(results);
  }

  /** A full sync: push everything, pull everything. */
  async sync(nowMs: number) {
    this.clock.now = nowMs;
    return syncOnce(this.store, this.transport, { pullLimit: 3 });
  }
}

export type Check = { name: string; ok: boolean; detail?: string };
export type ConvergenceReport = { passed: boolean; checks: Check[]; taskId: string };

/**
 * Two pretend devices, each running the real sync engine, make conflicting edits while one is
 * "offline", then sync through the server. Passes only if both, and a brand new third device,
 * end up with the same task, and the server numbered everything without gaps.
 *
 * Timeline (wall time in ms from `start`):
 *   0       phone captures the task and syncs
 *   5-20k   Mac, offline, edits the title, snoozes, flags it a desk job, then drops it
 *   10-15k  phone, online, retitles it, moves it to a day, starts it, marks it done, syncs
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
  const probe = new SimDevice('probe', 'iphone', makeTransport());
  await probe.sync(Date.now());
  const newest = Math.max(0, ...probe.store.allEvents().map((e) => parseHlc(e.hlc).wallMs));
  const start = options.start ?? Math.max(Date.now(), newest + MINUTE);

  const phone = new SimDevice('phone', 'iphone', makeTransport());
  const mac = new SimDevice('mac', 'macbook', makeTransport());
  const fresh = new SimDevice('fresh device', 'iphone', makeTransport());
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail?: string) =>
    checks.push({ name, ok, ...(ok || !detail ? {} : { detail }) });

  // 1. The phone captures the task and syncs. The Mac picks it up.
  phone.clock.now = start;
  const { taskId } = phone.store.capture('renew passport');
  await phone.sync(start);
  await mac.sync(start + 1_000);
  check('the Mac received the capture', mac.store.eventsFor(taskId).length === 1);

  // 2. The Mac goes offline and edits. Its clock is the earlier one.
  const deadline = new Date(start + 7 * 24 * 60 * MINUTE).toISOString();
  const b1 = mac.write(taskId, 'TaskUpdated', { title: 'Renew passport', deadline }, start + 5_000);
  const snoozeUntil = new Date(start + 180 * MINUTE).toISOString();
  mac.write(taskId, 'Snoozed', { reason: 'bad_timing', until: snoozeUntil }, start + 6_000);
  mac.write(taskId, 'TaskUpdated', { isDeskJob: true }, start + 7_000);
  mac.write(taskId, 'Dropped', { reason: 'fresh start' }, start + 20_000);
  const macEvents = mac.store.outbox(50);

  // 3. Meanwhile the phone, online, makes conflicting edits and finishes the task.
  const a1 = phone.write(taskId, 'TaskUpdated', { title: 'Renew my passport' }, start + 10_000);
  phone.write(taskId, 'MovedToDay', { day: '2026-12-20' }, start + 11_000);
  phone.write(taskId, 'Started', {}, start + 12_000);
  const a4 = phone.write(taskId, 'Done', {}, start + 15_000);
  const phoneResults = await phone.pushRaw();
  phone.settle(phoneResults);
  check(
    "the phone's events were all accepted",
    phoneResults.length === 4 && phoneResults.every((r) => r.status === 'accepted'),
  );

  // 4. The Mac comes online and pushes, then pushes again as if its first reply was lost.
  const macResults = await mac.pushRaw();
  check(
    "the Mac's events were all accepted",
    macResults.length === 4 && macResults.every((r) => r.status === 'accepted'),
  );
  const retry = await mac.pushRaw();
  const sameNumbers = retry.every(
    (r, i) =>
      r.status === 'duplicate' && r.ingestId === (macResults[i] as { ingestId: string }).ingestId,
  );
  check(
    'pushing the same events again changed nothing (all duplicates, same numbers)',
    sameNumbers,
  );
  mac.settle(macResults);

  // 5. Everyone catches up. The phone must receive events stamped before its own.
  const later = start + 60_000;
  await mac.sync(later);
  await phone.sync(later);
  await fresh.sync(later);

  const late = macEvents.map((e) =>
    phone.store.eventsFor(taskId).find((p) => p.eventId === e.eventId),
  );
  const doneNumber =
    phone.store.eventsFor(taskId).find((e) => e.eventId === a4.eventId)?.ingestId ?? '';
  check(
    'late events (older clock, newer arrival) reached the phone after its cursor had moved on',
    late.every((e) => e !== undefined && (e.ingestId ?? '') > doneNumber) && b1.hlc < a1.hlc,
  );

  // 6. Same events everywhere.
  const ids = (d: SimDevice) =>
    d.store
      .eventsFor(taskId)
      .map((e) => e.eventId)
      .sort()
      .join();
  check(
    'phone, Mac and a fresh device hold exactly the same 9 events',
    ids(phone) === ids(mac) &&
      ids(mac) === ids(fresh) &&
      phone.store.eventsFor(taskId).length === 9,
    `${phone.store.eventsFor(taskId).length} / ${mac.store.eventsFor(taskId).length} / ${fresh.store.eventsFor(taskId).length}`,
  );

  // 7. Same task everywhere.
  const [tPhone, tMac, tFresh] = [phone, mac, fresh].map((d) => d.store.getTask(taskId));
  check(
    'all three devices compute an identical task',
    tPhone !== null &&
      JSON.stringify(tPhone) === JSON.stringify(tMac) &&
      JSON.stringify(tMac) === JSON.stringify(tFresh),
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
  const audit = new SimDevice('audit', 'iphone', makeTransport());
  await audit.sync(later);
  const numbers = audit.store
    .allEvents()
    .map((e) => Number(e.ingestId))
    .sort((x, y) => x - y);
  check(
    'the server numbered every event 1, 2, 3... with no gaps',
    numbers.length > 0 && numbers.every((n, i) => n === i + 1),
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
