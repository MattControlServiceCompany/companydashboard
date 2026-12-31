// netlify/functions/kv-sync.js
//
// Shared-backend replication endpoint for CompanyHub's kv store.
// GET  ?manifest=1                         -> [{key, version, hash, deleted}] for every row (tiny)
// GET  ?keys=a,b,c                         -> [{key, value, version, deleted}] for the given keys
// GET  ?key=<key>                          -> current row or 404
// GET  ?history=<key>&record=<path>         -> {rows} the permanent change history of one record (kv_changes)
// GET  ?copy=<key>&version=<n>              -> {found, value} the value of a key at one version (kv_history): the merge base of a large key
// PUT  {key, value, baseVersion}           -> atomic conditional write
// PUT  {key, deleted:true, baseVersion}    -> atomic conditional tombstone (no `value`)
//
// Conflict model: per-key optimistic concurrency, one integer `version`.
// baseVersion === null means "I believe this key is new" -> plain insert.
// baseVersion === N means "I last saw version N" -> UPDATE ... WHERE
// key=$1 AND version=$2, a single atomic Postgres statement via PostgREST's
// PATCH+filter. 0 rows affected -> 409 with the current server row. The
// server NEVER silently merges or overwrites — see backend-migration-plan
// §2b. Last-write-wins is explicitly rejected.
//
// Deletes are CAS-checked tombstones, never a physical row removal
// (supabase-migration-plan-FINAL-2026-07-19.md §3, integration #1):
// `PUT {key, deleted:true, baseVersion}` goes through the IDENTICAL CAS
// UPDATE path as a normal write — it sets `deleted = true` and bumps
// `version`, but the row is never deleted and `value`/`hash` are never
// touched (so a later un-delete can restore the last real value). Any
// normal (non-tombstone) PUT always sets `deleted = false`, so a fresh
// CAS-PUT against a tombstoned key un-deletes it (the "Restore my version"
// conflict-modal action, per §5 of the plan).
//
// hash: every write (insert or update) computes SHA-256 of a canonical
// (stable-key-sorted) JSON serialization of `value` and stores it in the
// `hash` column at write time. This is what the (forthcoming) manifest
// endpoint will return — the hash is NEVER recomputed from the raw jsonb
// column at read time, because jsonb key ordering is not guaranteed stable
// across reads/writes and would silently break manifest hash comparisons on
// the client (finding F8).
//
// kv_history: on EVERY write that changes a row (normal PUT, tombstone,
// explicit overwrite) the row about to be replaced is snapshotted into
// `kv_history` (key, value, version, updated_by, replaced_at) BEFORE the
// PATCH lands. No snapshot when the new value equals the old one. If the
// snapshot fails the PUT is refused. Retention (per key, size-aware, and max
// age) keeps the free-tier DB bounded - see the constants below (finding F10).
//
// kv_changes (2026-12-03, backlog item 3ce20579): the permanent, append-only change history. After a write has landed, handlePut
// compares the row it already read (beforeRow) with the new value and inserts one row per changed field (who, when, field, old,
// new) with ONE batch POST; none when nothing counts changed. Never trimmed: enforceHistoryRetention touches kv_history only. A
// failed insert is logged and never fails the write. GET ?history=<key>&record=<path> returns the rows. V1 tracks the utility
// data keys (app/change-history.js owns the rules).
//
// gzip: large PUT bodies arrive as {"gz": base64(gzip(JSON))} (see getRawBody).
// The largest real kv value (an equipment-matrix key) is ~9MB raw, over
// Netlify's ~6MB synchronous-Function body cap; gzip brings that value to
// ~0.35MB (measured 2026-07-19, see phase2a-build-plan.md §6), so gzip alone
// closes R5 for kv — no chunking protocol needed here.
//
// Auth: Supabase Auth JWT verification (replaces the former Entra ID/MSAL
// login entirely — Entra required Azure tenant admin consent that could not
// be obtained; no fallback/back-compat with the Entra path is kept).
// `verifyAuth(event)` is the ONE seam that owns the caller's identity — every
// other line that needs it calls this, never trusts `updatedBy` from the
// request body (server-assigned identity, closes the spoofing gap named in
// the migration plan §4/§11 task 1.2). Verifies signature + iss + aud against
// the Supabase project's Auth JWKS (the project issues asymmetric ES256
// tokens — confirmed live at
// https://rrdugvwxtddjywqykphf.supabase.co/auth/v1/.well-known/jwks.json —
// so JWKS verification is used, no HS256 shared-secret fallback needed), then
// checks that the token's email is in the table public.ch_authorized_users
// (never hardcode emails here). Throws AuthError(401) for a missing/bad/
// expired token, AuthError(403) for a valid Supabase token whose email is not
// allow-listed.
//
// Phase 2 (get-auth-hardening): verifyAuth is now called ONCE at the very
// top of the handler, before the GET/PUT branch, so the read endpoints
// (?manifest=1, ?keys=a,b,c, ?key=<key>) require the SAME valid allowlisted
// token as PUT — closing the read-endpoint gap where anyone reaching the
// URL could read all company data with no auth. PUT no longer re-verifies
// (handlePut takes the already-verified email as a parameter).

const zlib = require('zlib');
const { verifyAuth, AuthError, getHeader } = require('../lib/auth');
const { canonicalJSON, sha256Hex } = require('../lib/kv-hash'); // the one hash (also used by scripts/calendar-daily-sync.js)
const ChangeHistory = require('../../app/change-history.js'); // the one "what changed" rule (also the browser view)

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;


function pgHeaders(extra) {
  // Never log this object or spread it into a response body/console.log.
  return Object.assign(
    {
      apikey: SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
    extra || {},
  );
}

// --- gzip-aware body reading (R5) -------------------------------------------
// The largest real kv value (an equipment-matrix key) is ~9MB raw, over
// Netlify's ~6MB synchronous-Function body cap. gzip brings it to ~0.35MB.
// The client sends gzip as TEXT: a JSON envelope {"gz":"<base64 of gzip(JSON)>"} with
// content-type application/json. The runtime never sees a binary body, so no
// runtime-specific binary handling is involved. Plain JSON bodies pass unchanged.
function getRawBody(event) {
  const text = Buffer.from(event.body || '', event.isBase64Encoded ? 'base64' : 'utf8').toString('utf8');
  const parsed = JSON.parse(text || '{}');
  if (parsed && typeof parsed.gz === 'string') {
    return zlib.gunzipSync(Buffer.from(parsed.gz, 'base64')).toString('utf8');
  }
  return text;
}

// --- canonical JSON + hash (F8) ---------------------------------------------
exports.handler = async (event) => {
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    // Deliberately does not echo env var names/values.
    return respond(500, { error: 'Backend misconfigured — env vars not set.' });
  }

  try {
    // Every request this Function serves — GET (manifest/batched/single) and
    // PUT alike — requires a verified, allowlisted token. AuthError thrown
    // here propagates to the catch below, which maps .statusCode (401/403)
    // to the response. No branch below this line runs for an unauthenticated
    // caller.
    const { email: verifiedEmail, isOwner } = await verifyAuth(event);

    if (event.httpMethod === 'GET') {
      const qs = event.queryStringParameters || {};
      if (qs.manifest !== undefined) return await handleManifest(isOwner);
      if (qs.keys !== undefined) return await handleBatchGet(qs.keys);
      if (qs.history !== undefined) return await handleHistoryGet(qs.history, qs.record);
      if (qs.copy !== undefined) return await handleCopyGet(qs.copy, qs.version);
      const key = qs.key;
      if (!key) return respond(400, { error: 'Missing ?key=, ?keys=, or ?manifest=1' });
      const row = await fetchRow(key);
      if (!row) return respond(404, { found: false });
      return respond(200, {
        found: true,
        key: row.key,
        value: row.value,
        version: row.version,
        hash: row.hash,
        deleted: !!row.deleted,
        updatedBy: splitWriter(row.updated_by).account,
        updatedCause: splitWriter(row.updated_by).cause,
        updatedAt: row.updated_at,
      });
    }

    if (event.httpMethod === 'PUT') {
      return await handlePut(event, verifiedEmail);
    }

    return respond(405, { error: 'Method not allowed' });
  } catch (err) {
    if (err instanceof AuthError) return respond(err.statusCode, { error: err.message });
    // Log the error message only — never log headers/env.
    console.error('[kv-sync] error:', err && err.message);
    return respond(500, { error: 'Internal error' });
  }
};

// Why a row was written (2026-11-03): stored in the existing updated_by column as "<account> · <cause>", no new
// column. kv_history.updated_by gets the same text from snapshotHistory. Readers that need the account alone
// (GET and the 409 body) use splitWriter, so the page still sees a plain account in `updatedBy`.
const WRITER_SEP = ' · ';
function causeText(cause) {
  return (typeof cause === 'string' ? cause.replace(/\s+/g, ' ').trim().slice(0, 160) : '') || 'unknown (old page)';
}
function joinWriter(account, cause) {
  return account + WRITER_SEP + causeText(cause);
}
function splitWriter(stored) {
  const text = typeof stored === 'string' ? stored : '';
  const i = text.indexOf(WRITER_SEP);
  return i < 0 ? { account: text, cause: null } : { account: text.slice(0, i), cause: text.slice(i + WRITER_SEP.length) };
}

async function handlePut(event, updatedBy) {
  let body;
  try {
    body = JSON.parse(getRawBody(event) || '{}');
  } catch (err) {
    return respond(400, { error: 'Invalid JSON body' });
  }
  const { key, baseVersion } = body;
  const isTombstone = body.deleted === true;
  const value = body.value;

  if (!key) return respond(400, { error: 'Missing key' });
  if (!isTombstone && value === undefined) return respond(400, { error: 'Missing value' });
  if (baseVersion !== null && baseVersion !== undefined && !Number.isInteger(baseVersion)) return respond(400, { error: 'baseVersion must be a version number' });

  // Server-assigned identity — never trust `updatedBy` from the request
  // body. `updatedBy` here is the email already verified by the handler's
  // single top-of-request verifyAuth() call, not re-derived from the body.
  const nowIso = new Date().toISOString();
  const writer = joinWriter(updatedBy, body.cause);

  if (baseVersion === null || baseVersion === undefined) {
    if (isTombstone) {
      return respond(400, { error: 'Cannot tombstone a key with no baseVersion — key must already exist' });
    }
    // Believed-new key: plain insert at version 1.
    const hash = sha256Hex(canonicalJSON(value));
    const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/kv`, {
      method: 'POST',
      // return=minimal: only the 201 status is read, so the stored value is not sent back (egress).
      headers: pgHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify([
        { key, value, version: 1, hash, deleted: false, updated_by: writer, updated_at: nowIso },
      ]),
    });
    if (insertRes.status === 201) {
      await recordChanges({ key, version: 1, kind: 'created', changedBy: updatedBy, source: causeText(body.cause) });
      await broadcastChange(key, 1, false);
      return respond(200, { version: 1, hash, deleted: false });
    }
    if (insertRes.status === 409) {
      // unique_violation -> someone else inserted first.
      const current = await fetchRow(key);
      return respond(409, { conflict: true, current: rowToConflict(current) });
    }
    const errText = await safeText(insertRes);
    console.error('[kv-sync] insert failed:', insertRes.status, errText.slice(0, 300));
    return respond(502, { error: 'Backend insert failed' });
  }

  // Existing key: atomic conditional UPDATE via PostgREST filter.
  // Fetch the pre-image first — needed both for a 409's `current` payload
  // and (if this write is an explicit overwrite that succeeds) for the
  // kv_history snapshot of exactly the row being replaced.
  const beforeRow = await fetchRow(key);

  let patchBody;
  let newHash = beforeRow ? beforeRow.hash : null;
  if (isTombstone) {
    // Tombstone (integration #1): the SAME CAS UPDATE path as a normal
    // write, version-checked and never a physical row DELETE. `value`/
    // `hash` are deliberately untouched so a later "Restore my version"
    // can un-delete by simply writing a fresh non-tombstone value.
    patchBody = { deleted: true, version: baseVersion + 1, updated_by: writer, updated_at: nowIso };
  } else {
    newHash = sha256Hex(canonicalJSON(value));
    // Any normal write un-deletes the key (deleted:false) — this is what
    // backs the conflict modal's "Restore my version" action.
    patchBody = {
      value,
      hash: newHash,
      deleted: false,
      version: baseVersion + 1,
      updated_by: writer,
      updated_at: nowIso,
    };
  }

  // Safety net (Matt 2026-10-21): EVERY write that changes a row keeps the
  // previous copy in kv_history BEFORE the PATCH lands, so a crash between the
  // two steps cannot lose it. Skipped when the new value equals the old one.
  // If the snapshot cannot be written the PUT is refused (502): no write
  // without a restorable previous copy. Only done when the pre-image is the
  // version this PUT replaces; a stale baseVersion fails the CAS below anyway.
  let snapshotInserted = false;
  if (beforeRow && Number(beforeRow.version) === Number(baseVersion) && shouldSnapshot(beforeRow, { isTombstone, newHash })) {
    const saved = await snapshotHistory(beforeRow);
    if (!saved.ok) return respond(502, { error: 'Backend history snapshot failed - write refused' });
    snapshotInserted = saved.inserted;
  }

  const patchRes = await fetch(
    // Only the row COUNT is read (0 rows = version mismatch), so select just key,version: the value is not sent back (egress).
    `${SUPABASE_URL}/rest/v1/kv?key=eq.${encodeURIComponent(key)}&version=eq.${baseVersion}&select=key,version`,
    {
      method: 'PATCH',
      headers: pgHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(patchBody),
    },
  );
  if (!patchRes.ok) {
    const errText = await safeText(patchRes);
    console.error('[kv-sync] update failed:', patchRes.status, errText.slice(0, 300));
    return respond(502, { error: 'Backend update failed' });
  }

  const patched = await patchRes.json();
  if (Array.isArray(patched) && patched.length === 1) {
    // Trim only when this request inserted a history row (each call costs compute).
    if (snapshotInserted) await enforceHistoryRetention(beforeRow.key, beforeRow);
    // Change history: only when the pre-image is the version this write replaced (the CAS above guarantees it) and the value
    // really changed. Before the change notice, so a tab that reacts to the notice finds the rows.
    if (beforeRow && Number(beforeRow.version) === Number(baseVersion)) {
      await recordChanges({
        key,
        version: baseVersion + 1,
        kind: isTombstone ? 'deleted' : 'write',
        oldValue: beforeRow.value,
        newValue: value,
        skip: isTombstone ? !!beforeRow.deleted : (beforeRow.hash || sha256Hex(canonicalJSON(beforeRow.value))) === newHash,
        changedBy: updatedBy,
        source: causeText(body.cause),
      });
    }
    await broadcastChange(key, baseVersion + 1, !!isTombstone);
    return respond(200, { version: baseVersion + 1, hash: newHash, deleted: !!isTombstone });
  }
  // 0 rows matched -> version mismatch (or key missing/already-tombstoned
  // at a different version). Conflict — a queued write replaying against a
  // tombstoned key lands here too, which is what powers the delete-specific
  // conflict-modal wording on the client (integration #1).
  const current = await fetchRow(key);
  return respond(409, { conflict: true, current: rowToConflict(current) });
}

// --- kv_changes: the permanent change history (2026-12-03) ----------------------------------------------------------------
// ONE batch POST per write that has changes, none otherwise. Never DELETE or PATCH here: the table is append-only and the
// kv_history trim below never touches it. If the insert fails the write has already landed, so it stays: the error is logged with
// key and version, and the missing version (kv.version rises by 1 on every write) shows the gap.
async function recordChanges({ key, version, kind, oldValue, newValue, skip, changedBy, source }) {
  try {
    if (skip || !ChangeHistory.isTrackedKey(key)) return;
    const rows = ChangeHistory.buildRows({ key, version, kind, oldValue, newValue, changedBy, source });
    if (!rows.length) return;
    const res = await fetch(`${SUPABASE_URL}/rest/v1/kv_changes`, {
      method: 'POST',
      headers: pgHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify(rows),
    });
    if (!res.ok) console.error('[kv-sync] change history insert failed:', res.status, 'key', key, 'version', version);
  } catch (err) {
    console.error('[kv-sync] change history error:', err && err.message, 'key', key, 'version', version);
  }
}

// GET ?history=<key>&record=<path>: the rows of one record, oldest first. Same auth gate as every other request.
const HISTORY_READ_LIMIT = 1000;
async function handleHistoryGet(key, record) {
  if (!key || !ChangeHistory.isTrackedKey(key)) return respond(400, { error: 'History is not kept for this key' });
  if (typeof record !== 'string') return respond(400, { error: 'Missing ?record=' });
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/kv_changes?key=eq.${encodeURIComponent(key)}&record_path=eq.${encodeURIComponent(record)}` +
      `&select=version,record_path,record_label,op,field,old_value,new_value,changed_by,source,changed_at&order=changed_at.desc,id.desc&limit=${HISTORY_READ_LIMIT}`,
    { headers: pgHeaders() },
  );
  if (!res.ok) {
    console.error('[kv-sync] history fetch failed:', res.status);
    return respond(502, { error: 'History fetch failed' });
  }
  // The newest rows when a record has more than the limit; the reply is oldest first.
  return respond(200, { rows: (await res.json()).reverse() });
}

// GET ?copy=<key>&version=<n>: the value of the key at that version, from kv_history (snapshotHistory writes the row that a save replaces).
// { found: false } = the copy is not kept any more (retention) or was never written. Same auth gate as every other request.
async function handleCopyGet(key, versionText) {
  if (!key || !/^\d+$/.test(versionText || '')) return respond(400, { error: 'Missing ?copy= or ?version=' });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/kv_history?key=eq.${encodeURIComponent(key)}&version=eq.${versionText}&select=value&limit=1`, {
    headers: pgHeaders(),
  });
  if (!res.ok) {
    console.error('[kv-sync] copy fetch failed:', res.status);
    return respond(502, { error: 'Copy fetch failed' });
  }
  const rows = await res.json();
  return respond(200, rows.length ? { found: true, value: rows[0].value } : { found: false });
}

// --- Change notice (Realtime Broadcast, 2026-12-01) -----------------------------------------------------------------
// After a write has landed (insert, update, tombstone) ONE notice {key, version, deleted} goes to the PRIVATE channel
// 'ch-data'. It carries no value and no content. Other open tabs fetch that one key when the version is newer than theirs,
// so no tab polls this Function. Who may receive it is set in the database (realtime.messages policy, see
// netlify/db/2026-12-01-realtime-private-channel.sql): only a signed-in user whose email is on the
// authorized list. The write is already stored: a failed or slow broadcast is logged and never fails the PUT. The call is
// awaited (a Function may stop when it returns) but capped at BROADCAST_TIMEOUT_MS.
const BROADCAST_TOPIC = 'ch-data';
const BROADCAST_TIMEOUT_MS = 2500;
async function broadcastChange(key, version, deleted) {
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), BROADCAST_TIMEOUT_MS) : null;
    let res;
    try {
      res = await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: pgHeaders(),
        body: JSON.stringify({
          messages: [{ topic: BROADCAST_TOPIC, event: 'kv', payload: { key, version, deleted: !!deleted }, private: true }],
        }),
        signal: controller ? controller.signal : undefined,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!res.ok) console.error('[kv-sync] change notice refused:', res.status);
  } catch (err) {
    console.error('[kv-sync] change notice failed:', err && err.message);
  }
}

// --- kv_history snapshot on every changing write (Matt 2026-10-21) --------------
// Retention (free tier = 500 MB DB, supabase-backend-kb.md; some values are
// 1-9 MB): at most HISTORY_MAX_PER_KEY (20) rows per key, at most
// HISTORY_MAX_PER_KEY_LARGE (5) for a key whose value is over
// HISTORY_LARGE_BYTES (1 MB, worst case 5 x 9 MB = 45 MB for the largest key),
// and nothing older than HISTORY_MAX_AGE_DAYS (30). Enforced after each write.

const HISTORY_MAX_PER_KEY = 20;
const HISTORY_MAX_PER_KEY_LARGE = 5;
const HISTORY_LARGE_BYTES = 1024 * 1024;
const HISTORY_MAX_AGE_DAYS = 30;

// True when the write changes the stored value (or tombstones a live row).
function shouldSnapshot(beforeRow, { isTombstone, newHash }) {
  if (isTombstone) return !beforeRow.deleted;
  const oldHash = beforeRow.hash || sha256Hex(canonicalJSON(beforeRow.value));
  return oldHash !== newHash;
}

// Returns { ok, inserted }: ok = a row for this key+version exists after the call;
// inserted = this call added it (false when it already existed).
async function snapshotHistory(beforeRow) {
  try {
    // Idempotent per key+version: a retry or a lost CAS leaves one row only.
    const existsRes = await fetch(
      `${SUPABASE_URL}/rest/v1/kv_history?key=eq.${encodeURIComponent(beforeRow.key)}&version=eq.${beforeRow.version}&select=id&limit=1`,
      { headers: pgHeaders() },
    );
    if (existsRes.ok) {
      const found = await existsRes.json();
      if (Array.isArray(found) && found.length) return { ok: true, inserted: false };
    }
    const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/kv_history`, {
      method: 'POST',
      headers: pgHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify([
        {
          key: beforeRow.key,
          value: beforeRow.value,
          version: beforeRow.version,
          updated_by: beforeRow.updated_by,
          replaced_at: new Date().toISOString(),
        },
      ]),
    });
    if (!insertRes.ok) {
      console.error('[kv-sync] history snapshot insert failed:', insertRes.status);
      return { ok: false, inserted: false };
    }
    return { ok: true, inserted: true };
  } catch (err) {
    console.error('[kv-sync] history snapshot error:', err && err.message);
    return { ok: false, inserted: false };
  }
}

async function enforceHistoryRetention(key, row) {
  try {
    await enforceHistoryRetentionUnsafe(key, row);
  } catch (err) {
    // Trimming must never fail a write that already landed.
    console.error('[kv-sync] history retention error:', err && err.message);
  }
}

async function enforceHistoryRetentionUnsafe(key, row) {
  const large = row && row.value !== undefined && Buffer.byteLength(JSON.stringify(row.value), 'utf8') > HISTORY_LARGE_BYTES;
  const keep = large ? HISTORY_MAX_PER_KEY_LARGE : HISTORY_MAX_PER_KEY;
  // Cap 1: keep only the most recent `keep` rows for this key.
  const overflowRes = await fetch(
    `${SUPABASE_URL}/rest/v1/kv_history?key=eq.${encodeURIComponent(key)}&select=id&order=replaced_at.desc&offset=${keep}`,
    { headers: pgHeaders() },
  );
  if (overflowRes.ok) {
    const overflow = await overflowRes.json();
    if (Array.isArray(overflow) && overflow.length) {
      const ids = overflow.map((r) => r.id).join(',');
      await fetch(`${SUPABASE_URL}/rest/v1/kv_history?id=in.(${ids})`, {
        method: 'DELETE',
        headers: pgHeaders(),
      });
    }
  }
  // Cap 2: age-based, across all keys — anything older than the retention window.
  const cutoff = new Date(Date.now() - HISTORY_MAX_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await fetch(`${SUPABASE_URL}/rest/v1/kv_history?replaced_at=lt.${encodeURIComponent(cutoff)}`, {
    method: 'DELETE',
    headers: pgHeaders(),
  });
}

// The manifest answer also tells the page whether the signed-in user is an owner (UR-D1): header x-ch-is-owner, '1' or '0'. The page never reads it from local data.
async function handleManifest(isOwner) {
  // The database answers at most its own row limit per request (1,000 by default) and says the full count in Content-Range. Every row
  // is read: a key that is left out of this list looks deleted to the page.
  const rows = [];
  let total;
  do {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/kv?select=key,version,hash,deleted&order=key.asc&offset=${rows.length}`, {
      headers: pgHeaders({ Prefer: 'count=exact' }),
    });
    const page = res.ok ? await res.json() : null;
    total = res.ok ? Number(String(res.headers.get('content-range')).split('/')[1]) : NaN;
    if (!page || !Number.isInteger(total) || (!page.length && rows.length < total)) {
      console.error('[kv-sync] manifest fetch failed:', res.status, 'rows', rows.length, 'of', total);
      return respond(502, { error: 'Manifest fetch failed' });
    }
    rows.push(...page);
  } while (rows.length < total);
  return respond(
    200,
    rows.map((r) => ({ key: r.key, version: r.version, hash: r.hash, deleted: !!r.deleted })),
    { 'x-ch-is-owner': isOwner ? '1' : '0' },
  );
}

async function handleBatchGet(keysParam) {
  const keys = String(keysParam || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  if (!keys.length) return respond(400, { error: 'Empty ?keys=' });
  const quoted = keys.map((k) => encodeURIComponent(`"${k.replace(/["\\]/g, '\\$&')}"`)).join(',');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/kv?key=in.(${quoted})&select=key,value,version,deleted,updated_by,updated_at`, {
    headers: pgHeaders(),
  });
  if (!res.ok) {
    console.error('[kv-sync] batch fetch failed:', res.status);
    return respond(502, { error: 'Batch fetch failed' });
  }
  const rows = await res.json();
  return respond(
    200,
    rows.map((r) => ({ key: r.key, value: r.value, version: r.version, deleted: !!r.deleted, updatedBy: splitWriter(r.updated_by).account, updatedAt: r.updated_at })),
  );
}

// null = the key does not exist. A failed read throws (the request answers 500 and the page sends it again): a caller that took it
// for "no row" would write with no restore copy, or tell the page that the record is not there.
async function fetchRow(key) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/kv?key=eq.${encodeURIComponent(key)}&select=*`, {
    headers: pgHeaders(),
  });
  if (!res.ok) throw new Error('row read failed: ' + res.status);
  const rows = await res.json();
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

function rowToConflict(row) {
  if (!row) return null;
  return {
    value: row.value,
    version: row.version,
    hash: row.hash,
    deleted: !!row.deleted,
    updatedBy: splitWriter(row.updated_by).account,
    updatedCause: splitWriter(row.updated_by).cause,
    updatedAt: row.updated_at,
  };
}

async function safeText(res) {
  try {
    return await res.text();
  } catch (err) {
    return '';
  }
}

// Responses over GZIP_RESPONSE_THRESHOLD bytes go out gzip-compressed
// (Content-Encoding: gzip, base64 body with isBase64Encoded) so a large kv
// value (the ~9.5 MB equipment-matrix key) fits under Netlify's ~6 MB
// synchronous-Function response cap. The browser's fetch decodes it
// transparently; status codes and JSON bodies are unchanged (CAS/409 too).
const GZIP_RESPONSE_THRESHOLD = 1024 * 1024;
function respond(statusCode, body, extraHeaders) {
  const text = JSON.stringify(body);
  if (text.length < GZIP_RESPONSE_THRESHOLD) {
    return { statusCode, headers: Object.assign({ 'content-type': 'application/json' }, extraHeaders), body: text };
  }
  return {
    statusCode,
    headers: Object.assign({ 'content-type': 'application/json', 'content-encoding': 'gzip' }, extraHeaders),
    body: zlib.gzipSync(text).toString('base64'),
    isBase64Encoded: true,
  };
}
