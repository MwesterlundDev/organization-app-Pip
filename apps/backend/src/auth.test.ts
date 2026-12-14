import { describe, expect, it } from 'vitest';
import { authenticate } from './auth.js';

const good = { sub: 'google-123', email: 'me@example.com', email_verified: 'true' };

describe('authenticate', () => {
  it('accepts the owner and returns their sub as the user id', () => {
    expect(authenticate(good, 'me@example.com')).toEqual({ ok: true, userId: 'google-123' });
  });

  it('ignores case and surrounding spaces in the email', () => {
    expect(authenticate({ ...good, email: 'Me@Example.COM' }, ' me@example.com ')).toMatchObject({
      ok: true,
    });
  });

  it('accepts email_verified as a real boolean too', () => {
    expect(authenticate({ ...good, email_verified: true }, 'me@example.com')).toMatchObject({
      ok: true,
    });
  });

  it('refuses someone else with a valid Google token', () => {
    expect(authenticate({ ...good, email: 'other@example.com' }, 'me@example.com')).toEqual({
      ok: false,
      reason: 'Not the owner',
    });
  });

  it('refuses an unverified email, even if it matches', () => {
    for (const email_verified of ['false', false, undefined, 'yes']) {
      expect(authenticate({ ...good, email_verified }, 'me@example.com')).toMatchObject({
        ok: false,
      });
    }
  });

  it('refuses a token with no sub, no email or no claims at all', () => {
    expect(authenticate({ ...good, sub: undefined }, 'me@example.com')).toMatchObject({
      ok: false,
    });
    expect(authenticate({ ...good, email: undefined }, 'me@example.com')).toMatchObject({
      ok: false,
    });
    expect(authenticate(undefined, 'me@example.com')).toMatchObject({ ok: false });
  });

  it('refuses everyone when no owner is configured, so a missing setting fails closed', () => {
    for (const owner of [undefined, '', '   ']) {
      expect(authenticate(good, owner)).toMatchObject({ ok: false });
    }
  });
});
