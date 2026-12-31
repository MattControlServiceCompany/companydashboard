'use strict';
// Single copy of the Supabase Auth JWT check used by every Netlify Function
// (kv-sync, pdf-sync, calendar-fetch). Moved here unchanged from kv-sync.js.
// verifyAuth(event) is the ONE seam that owns the caller identity. It checks
// signature, issuer and audience against the Supabase Auth keys, then checks
// that the token email is in the table public.ch_authorized_users. That table is
// the only user list: a user is added or removed there, with no deploy.
// Throws AuthError(401) for a missing or bad token, AuthError(403) when the
// email is not allowed, and a plain Error (the function answers 5xx, the page
// tries again) when the table cannot be read.
const { jwtVerify, createRemoteJWKSet } = require('jose');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

// Public Supabase project identifiers (safe to commit — the project ref/URL
// is not a secret; only the service_role/JWT-signing secret keys are).
// Project ref rrdugvwxtddjywqykphf — see docs/dashboardlogic.md.
const SUPABASE_AUTH_ISSUER = `${SUPABASE_URL}/auth/v1`;
// Supabase Auth access tokens always carry `aud: 'authenticated'` for a
// signed-in user.
const SUPABASE_EXPECTED_AUDIENCE = 'authenticated';
// Test-only seam: NEVER set in production. Lets unit tests point JWKS
// fetches at a local mock server instead of the real Supabase project.
// Undefined in every real deploy -> falls through to the real JWKS URL.
const JWKS_URL = process.env.CH_TEST_JWKS_URL || `${SUPABASE_AUTH_ISSUER}/.well-known/jwks.json`;

// createRemoteJWKSet's returned function caches fetched keys internally and
// is created once at module scope, so the cache persists across warm
// Netlify Function invocations (only re-fetches on a cache-miss/cooldown
// expiry or an unrecognized `kid`) — this satisfies the "cache JWKS across
// warm invocations" requirement without any extra bookkeeping here.
const JWKS = createRemoteJWKSet(new URL(JWKS_URL));

// AuthError carries the HTTP status the caller should respond with —
// 401 for a missing/unverifiable/expired token, 403 for a token that
// verifies fine (valid Supabase Auth signature/issuer/audience) but whose
// email isn't allow-listed.
class AuthError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}

// A page load sends many requests: an email that is in the table is not read again for one minute.
// A removed user loses access within that minute. A refusal is never kept, so a new user gets access at once.
const ALLOWED_FOR_MS = 60 * 1000;
const _allowedUntil = new Map(); // email -> { until, isOwner }

// Returns { isOwner } for a listed user, or null for an email that is not in the table.
// The row is read with select=* (UR-D1): a table that has no column is_owner yet (the owner list is not set up) still lets everyone sign in, and everyone is an owner then: nothing is refused until the SQL is run.
async function readAuthorizedUser(email) {
  const hit = _allowedUntil.get(email);
  if (hit && hit.until > Date.now()) return { isOwner: hit.isOwner };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/ch_authorized_users?email=eq.${encodeURIComponent(email)}&select=*`, {
    headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
  });
  if (!res.ok) throw new Error('user list read failed: ' + res.status);
  const row = (await res.json()).find((r) => r.email === email);
  if (!row) {
    _allowedUntil.delete(email);
    return null;
  }
  // A row with no is_owner property = the owner list is not set up: every user is an owner (all works as before). With the column, only is_owner === true is an owner.
  const isOwner = !('is_owner' in row) || row.is_owner === true;
  _allowedUntil.set(email, { until: Date.now() + ALLOWED_FOR_MS, isOwner });
  return { isOwner };
}

// --- Auth (§4 of the migration plan; Supabase Auth replaces Entra) ---------
// Supabase Auth JWT verification. Every other line that needs the caller's
// identity calls this — never trusts `updatedBy` from the request body.
async function verifyAuth(event) {
  const authHeader = getHeader(event, 'authorization');
  if (!authHeader || !/^Bearer\s+/i.test(authHeader)) {
    throw new AuthError(401, 'Missing bearer token');
  }
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new AuthError(401, 'Missing bearer token');

  let payload;
  try {
    const result = await jwtVerify(token, JWKS, {
      issuer: SUPABASE_AUTH_ISSUER,
      audience: SUPABASE_EXPECTED_AUDIENCE,
    });
    payload = result.payload;
  } catch (err) {
    // Covers bad signature, expired (exp), not-yet-valid (nbf), wrong
    // issuer, and wrong audience — all "this is not a valid token for
    // this API", which is a 401, not a 403.
    throw new AuthError(401, 'Invalid or expired token');
  }

  const email = (payload.email || '').toLowerCase();
  if (!email) throw new AuthError(401, 'Token has no email claim');

  const user = await readAuthorizedUser(email);
  if (!user) {
    throw new AuthError(403, 'Not authorized');
  }

  return { email, isOwner: user.isOwner };
}

function getHeader(event, name) {
  if (!event || !event.headers) return undefined;
  const lower = name.toLowerCase();
  for (const k of Object.keys(event.headers)) {
    if (k.toLowerCase() === lower) return event.headers[k];
  }
  return undefined;
}

module.exports = { verifyAuth, AuthError, getHeader };
