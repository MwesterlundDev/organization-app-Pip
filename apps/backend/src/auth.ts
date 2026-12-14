export type Claims = Record<string, unknown> | undefined;

export type AuthResult = { ok: true; userId: string } | { ok: false; reason: string };

/**
 * Decide who the caller is, from the claims API Gateway has already verified.
 *
 * The gateway's JWT authorizer proves Google issued the token for our OAuth client. It does
 * not prove the person is the owner: Google would issue one to any account that reaches the
 * sign-in screen. So we also require a verified email that matches the owner's.
 *
 * The user id is the token's `sub`, which is stable even if the email changes. It is never
 * taken from the request.
 */
export function authenticate(claims: Claims, ownerEmail: string | undefined): AuthResult {
  const owner = ownerEmail?.trim().toLowerCase();
  if (!owner) return { ok: false, reason: 'No owner is configured' };

  const sub = claims?.sub;
  if (typeof sub !== 'string' || sub === '') return { ok: false, reason: 'No subject in token' };

  // API Gateway passes claims through as strings, so "true" is the usual shape.
  const verified = claims?.email_verified;
  if (verified !== true && verified !== 'true') return { ok: false, reason: 'Email not verified' };

  const email = claims?.email;
  if (typeof email !== 'string' || email.trim().toLowerCase() !== owner) {
    return { ok: false, reason: 'Not the owner' };
  }
  return { ok: true, userId: sub };
}
