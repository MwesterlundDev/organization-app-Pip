import { AuthRequest, exchangeCodeAsync, refreshAsync } from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import { AuthRequiredError } from '@pip/sync';
import { googleIosClientId, googleRedirectUri } from './config';

/**
 * Sign in with Google and keep the session. The refresh token lives in the iOS Keychain, and the
 * short-lived ID token it produces is what the API checks. Syncing is the only thing that needs
 * this: capturing tasks works without ever signing in.
 */

const discovery = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
};

const KEY = 'pip.google.session';
const MARGIN_MS = 120_000;

type Session = { refreshToken: string; idToken: string; expiresAt: number; email: string };

let session: Session | null = null;
let loaded = false;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

export const subscribeToAuth = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Load the saved session at startup. */
export async function restoreSession(): Promise<void> {
  if (loaded) return;
  loaded = true;
  const raw = await SecureStore.getItemAsync(KEY);
  if (raw) session = JSON.parse(raw) as Session;
  emit();
}

export const isSignedIn = () => session !== null;
export const signedInEmail = () => session?.email ?? null;

async function save(next: Session | null) {
  session = next;
  if (next) await SecureStore.setItemAsync(KEY, JSON.stringify(next));
  else await SecureStore.deleteItemAsync(KEY);
  emit();
}

/** Read the email out of an ID token, for display. */
function emailOf(idToken: string): string {
  try {
    const part = idToken.split('.')[1] ?? '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    return String((JSON.parse(json) as { email?: string }).email ?? '');
  } catch {
    return '';
  }
}

/** Open Google's sign-in page and store the result. Throws if cancelled or refused. */
export async function signIn(): Promise<void> {
  const request = new AuthRequest({
    clientId: googleIosClientId,
    redirectUri: googleRedirectUri,
    scopes: ['openid', 'email'],
    usePKCE: true,
    extraParams: { access_type: 'offline', prompt: 'consent' },
  });
  const result = await request.promptAsync(discovery);
  if (result.type !== 'success') throw new Error('Sign-in was cancelled');

  const tokens = await exchangeCodeAsync(
    {
      clientId: googleIosClientId,
      code: result.params.code ?? '',
      redirectUri: googleRedirectUri,
      extraParams: { code_verifier: request.codeVerifier ?? '' },
    },
    discovery,
  );
  if (!tokens.idToken || !tokens.refreshToken) {
    throw new Error(
      'Google did not return a refresh token. Remove Pip from your Google account and try again.',
    );
  }
  await save({
    refreshToken: tokens.refreshToken,
    idToken: tokens.idToken,
    expiresAt: ((tokens.issuedAt ?? Date.now() / 1000) + (tokens.expiresIn ?? 3600)) * 1000,
    email: emailOf(tokens.idToken),
  });
}

export async function signOut(): Promise<void> {
  await save(null);
}

/** A valid ID token, refreshed if needed. Throws `AuthRequiredError` if signed out or revoked. */
export async function getIdToken(): Promise<string> {
  if (!session) throw new AuthRequiredError('Not signed in');
  if (session.expiresAt - MARGIN_MS > Date.now()) return session.idToken;

  try {
    const tokens = await refreshAsync(
      { clientId: googleIosClientId, refreshToken: session.refreshToken },
      discovery,
    );
    if (!tokens.idToken) throw new Error('No ID token returned');
    await save({
      ...session,
      idToken: tokens.idToken,
      expiresAt: ((tokens.issuedAt ?? Date.now() / 1000) + (tokens.expiresIn ?? 3600)) * 1000,
    });
    return tokens.idToken;
  } catch (error) {
    // A network failure should look like one, not like being signed out.
    if (error instanceof TypeError) throw error;
    await save(null);
    throw new AuthRequiredError('Your Google sign-in expired');
  }
}
