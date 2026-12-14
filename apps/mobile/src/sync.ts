import { SyncController, type SyncStatus } from '@pip/sync';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { isSignedIn, restoreSession, subscribeToAuth } from './auth';
import { isConfigured } from './config';
import { store } from './db';
import { httpTransport } from './transport';

/**
 * Wires the sync controller to the phone: it runs while the app is open, and syncs when the
 * app comes forward, when the network returns, and after you sign in. Nothing runs when the app
 * is closed, because iOS doesn't allow it.
 */
export const controller = new SyncController(
  store,
  () => (isConfigured && isSignedIn() ? httpTransport : null),
  { intervalMs: 60_000 },
);

let started = false;

export function startSync(): void {
  if (started) return;
  started = true;

  void restoreSession().then(() => controller.start());
  subscribeToAuth(() => controller.request());

  AppState.addEventListener('change', (state) => {
    if (state === 'active') controller.start();
    else controller.stop();
  });

  NetInfo.addEventListener((net) => {
    controller.setOnline(net.isConnected !== false && net.isInternetReachable !== false);
  });
}

export const getStatus = (): SyncStatus => controller.getStatus();
export const subscribeToStatus = (listener: () => void) => controller.subscribe(listener);
