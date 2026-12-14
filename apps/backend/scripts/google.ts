import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Sign in with Google from a script or desktop app: the "installed app" flow. A browser
 * opens, you sign in, Google redirects to a one-off server on 127.0.0.1, and we trade the
 * code for tokens, using PKCE. The refresh token is cached in a file only you can read,
 * outside the repo, so later runs sign in silently.
 *
 * Needs PIP_GOOGLE_CLIENT_ID and PIP_GOOGLE_CLIENT_SECRET, from a "Desktop app" OAuth client.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export type StoredTokens = { refreshToken: string; idToken: string; idTokenExpiresAt: number };

const base64url = (buffer: Buffer) => buffer.toString('base64url');

export const makeVerifier = () => base64url(randomBytes(48));
export const challengeFor = (verifier: string) =>
  base64url(createHash('sha256').update(verifier).digest());

export function buildAuthUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state: opts.state,
    code_challenge: opts.challenge,
    code_challenge_method: 'S256',
    // Ask for a refresh token, so we only have to open the browser once.
    access_type: 'offline',
    prompt: 'consent',
  }).toString();
  return url.toString();
}

/** Read a JWT's claims. This does not check the signature: the server does that. */
export function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split('.')[1];
  if (!part) throw new Error('Not a JWT');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

/** True if the token is missing, expired, or about to be. */
export function isStale(expiresAtMs: number, nowMs = Date.now(), marginMs = 120_000): boolean {
  return expiresAtMs - marginMs <= nowMs;
}

export const tokenFile = () => join(homedir(), '.config', 'pip', 'google-tokens.json');

async function loadTokens(): Promise<StoredTokens | null> {
  try {
    return JSON.parse(await readFile(tokenFile(), 'utf8')) as StoredTokens;
  } catch {
    return null;
  }
}

async function saveTokens(tokens: StoredTokens) {
  await mkdir(dirname(tokenFile()), { recursive: true, mode: 0o700 });
  await writeFile(tokenFile(), JSON.stringify(tokens), { mode: 0o600 });
}

function credentials() {
  const clientId = process.env.PIP_GOOGLE_CLIENT_ID?.split(',')[0]?.trim();
  const clientSecret = process.env.PIP_GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Set PIP_GOOGLE_CLIENT_ID and PIP_GOOGLE_CLIENT_SECRET first.');
  }
  return { clientId, clientSecret };
}

async function tokenRequest(body: Record<string, string>) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const json = (await response.json()) as Record<string, string>;
  if (!response.ok) throw new Error(`Google refused the request: ${json.error ?? response.status}`);
  return json;
}

const expiryOf = (idToken: string) => Number(decodeJwtPayload(idToken).exp) * 1000;

/** Wait for Google to redirect back to a one-off local server, and return the code. */
function waitForCode(
  state: string,
  onReady: (redirectUri: string) => void,
): Promise<{ code: string; redirectUri: string }> {
  return new Promise((resolve, reject) => {
    let redirectUri = '';
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Timed out waiting for sign-in'));
    }, 5 * 60_000);

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const ok = !error && !!code && url.searchParams.get('state') === state;
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/plain' });
      res.end(ok ? 'Signed in. You can close this tab.' : 'Sign-in failed. Check the terminal.');
      clearTimeout(timer);
      server.close();
      if (ok) resolve({ code, redirectUri });
      else reject(new Error(error ? `Google said: ${error}` : 'Bad redirect (state mismatch)'));
    });

    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      onReady(redirectUri);
    });
  });
}

/** Open the browser, sign in, and cache the tokens. Returns the signed-in email. */
export async function signIn(): Promise<string> {
  const { clientId, clientSecret } = credentials();
  const verifier = makeVerifier();
  const state = base64url(randomBytes(16));

  const { code, redirectUri } = await waitForCode(state, (uri) => {
    const url = buildAuthUrl({
      clientId,
      redirectUri: uri,
      state,
      challenge: challengeFor(verifier),
    });
    console.log('Opening your browser to sign in with Google. If it does not open, visit:\n' + url);
    execFile('open', [url], () => undefined); // macOS. Elsewhere, use the printed link.
  });

  const json = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  });
  if (!json.id_token || !json.refresh_token) {
    throw new Error(
      'Google did not return a refresh token. Remove this app from your Google account and try again.',
    );
  }
  await saveTokens({
    refreshToken: json.refresh_token,
    idToken: json.id_token,
    idTokenExpiresAt: expiryOf(json.id_token),
  });
  return String(decodeJwtPayload(json.id_token).email);
}

/** A valid Google ID token, refreshing it from the cache if needed. Throws if not signed in. */
export async function getIdToken(): Promise<string> {
  const stored = await loadTokens();
  if (!stored) throw new Error('Not signed in. Run: pnpm sign-in');
  if (!isStale(stored.idTokenExpiresAt)) return stored.idToken;

  const { clientId, clientSecret } = credentials();
  const json = await tokenRequest({
    grant_type: 'refresh_token',
    refresh_token: stored.refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });
  if (!json.id_token) throw new Error('Google did not return a new token. Run: pnpm sign-in');
  await saveTokens({
    ...stored,
    idToken: json.id_token,
    idTokenExpiresAt: expiryOf(json.id_token),
  });
  return json.id_token;
}
