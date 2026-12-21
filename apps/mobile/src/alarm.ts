import { requireOptionalNativeModule } from 'expo';

type PipAlarm = {
  set: (fireAtMs: number, title: string) => Promise<boolean>;
  clear: () => Promise<void>;
};

/** Missing if the app hasn't been rebuilt since the alarm was added. */
const native = requireOptionalNativeModule<PipAlarm>('PipAlarm');

/** Changes are made one after another, so a quick stop can't be overtaken by a slow set. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Make the phone's alarm match the running timer: `at` is when it should ring, or null for no
 * alarm. An alarm whose time has passed is left alone, so opening Pip doesn't silence it.
 * Resolves false if an alarm was wanted and can't be set.
 */
export function syncAlarm(at: number | null, title: string): Promise<boolean> {
  const next = queue.then(async () => {
    if (at === null) {
      await native?.clear();
      return true;
    }
    if (at <= Date.now()) return true;
    return (await native?.set(at, title)) ?? false;
  });
  queue = next.catch(() => {});
  return next.catch((error) => {
    console.warn('Could not set the alarm', error);
    return at === null;
  });
}
