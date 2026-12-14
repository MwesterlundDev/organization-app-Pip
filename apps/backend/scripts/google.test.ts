import { describe, expect, it } from 'vitest';
import { buildAuthUrl, challengeFor, decodeJwtPayload, isStale, makeVerifier } from './google.js';

describe('PKCE', () => {
  it('matches the worked example in RFC 7636', () => {
    expect(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('makes a long, URL-safe, different verifier each time', () => {
    const [a, b] = [makeVerifier(), makeVerifier()];
    expect(a).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(a).not.toBe(b);
  });
});

describe('buildAuthUrl', () => {
  const url = new URL(
    buildAuthUrl({
      clientId: 'abc.apps.googleusercontent.com',
      redirectUri: 'http://127.0.0.1:5555',
      state: 'xyz',
      challenge: 'chal',
    }),
  );

  it('goes to Google and asks only for sign-in and email', () => {
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('scope')).toBe('openid email');
  });

  it('uses the code flow with PKCE and asks for a refresh token', () => {
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      code_challenge: 'chal',
      code_challenge_method: 'S256',
      access_type: 'offline',
      redirect_uri: 'http://127.0.0.1:5555',
      state: 'xyz',
    });
  });
});

describe('tokens', () => {
  const jwt = (claims: object) =>
    ['{"alg":"none"}', JSON.stringify(claims), 'sig']
      .map((p, i) => (i === 2 ? p : Buffer.from(p).toString('base64url')))
      .join('.');

  it('reads claims from a JWT', () => {
    expect(decodeJwtPayload(jwt({ email: 'me@example.com', exp: 5 }))).toEqual({
      email: 'me@example.com',
      exp: 5,
    });
  });

  it('rejects something that is not a JWT', () => {
    expect(() => decodeJwtPayload('nope')).toThrow();
  });

  it('treats a token as stale shortly before it expires', () => {
    const now = 1_000_000;
    expect(isStale(now + 10 * 60_000, now)).toBe(false);
    expect(isStale(now + 60_000, now)).toBe(true);
    expect(isStale(now - 1, now)).toBe(true);
  });
});
