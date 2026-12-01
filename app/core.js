/* ── AI API (disabled — no backend) ── */
async function claude(prompt, sys) {
  return 'AI features are not available — this app has no backend API connection.';
}
async function claudePDF(prompt, b64, sys) {
  return 'AI features are not available — this app has no backend API connection.';
}

/* ── STORAGE ── */
// Returns a Promise that resolves when the IDB write commits (or immediately for
// the localStorage fallback). Callers that need write durability can await this.
//
// Priority order:
//   1. window.DB (IndexedDB — no size limit, available on all pages via db.js)
//   2. localStorage fallback — throws on QuotaExceededError so callers see failures
//
// sget() already follows this same priority order (DB first). sset() must match.
function sset(k, v) {
  if (window.DB && window.DB.isReady()) {
    return window.DB.set(k, v); // IDB — unlimited storage, returns a Promise
  }
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return Promise.resolve();
  } catch (e) {
    console.warn('sset failed:', e);
    return Promise.reject(e); // re-throw so awaiting callers see the failure
  }
}
function sget(k, fb) {
  // READ-PATH FIX: when IndexedDB cache is warm, read from it first.
  // DB.get() reads _cache (populated by warmCache from IDB's 45 records).
  // Fall back to localStorage so lsPreserveKeys (ch_theme, ch_activeView, etc.)
  // that are intentionally kept in localStorage still work when not in _cache.
  if (window.DB && window.DB.isReady()) {
    const dbVal = window.DB.get(k);
    if (dbVal !== null && dbVal !== undefined) return dbVal;
    // Key not in IDB cache — try localStorage (covers lsPreserveKeys and any
    // keys written before DB was ready).
    try {
      const r = localStorage.getItem(k);
      if (r !== null) return JSON.parse(r);
    } catch (e) {
      /* fall through */
    }
    return fb;
  }
  // DB not ready yet — legacy localStorage path
  try {
    const r = localStorage.getItem(k);
    return r !== null ? JSON.parse(r) : fb;
  } catch (e) {
    return fb;
  }
}

/* ── IndexedDB helpers for large PDF file storage ── */
const _pdfDB = { db: null, NAME: 'en_pdf_store', STORE: 'files', VER: 1 };
function _openPdfDB() {
  if (_pdfDB.db) return Promise.resolve(_pdfDB.db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(_pdfDB.NAME, _pdfDB.VER);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(_pdfDB.STORE);
    };
    req.onsuccess = () => {
      _pdfDB.db = req.result;
    _pdfDB.db.onversionchange = () => { _pdfDB.db.close(); _pdfDB.db = null; }; // a newer version needs the database: let it open
      resolve(_pdfDB.db);
    };
    req.onerror = () => reject(req.error);
  });
}
/* ── Phase 2c: PDF blob write-through tail to netlify/functions/pdf-sync.js ──
   Per supabase-migration-plan-FINAL-2026-07-19.md §6 ("PDFs are content-
   addressed-ish, immutable, no versions/CAS... pdfStore() gains the same
   gated write-through tail as DB.set: local IDB first, then queued upload
   with the same retry queue + unsynced pill. pdfLoad() miss -> pdf-sync GET
   -> cache locally -> return. pdfDelete -> server delete when the bill is
   deleted.") and pdf-sync.js's file header (this branch), which documents
   the exact GET/PUT single-shot-vs-chunked protocol implemented below.

   REUSE NOTE (flagged, not silently built as a silent fork): app/db.js's kv
   retry queue (`_syncQueue`), its drain functions, and `_authHeaders()` are
   private closure state inside the `DB` IIFE — NOT exposed on `window.DB`
   (see db.js's `return { ... }` — no enqueue/authHeaders accessor exists)
   — and this task's constraint is "touch ONLY app/core.js ... do NOT touch
   db.js". There is therefore no public seam to literally share db.js's
   in-memory kv queue for a differently-shaped PDF entry (base64/chunk
   fields, not a whole-value CAS PUT). This tail instead reuses db.js's
   actual PUBLIC, already-shared persistence surface — `sset`/`sget` above
   (== `window.DB.get`/`window.DB.set` once ready, the same IndexedDB
   durability db.js's own queue is built on) — for a second, PDF-shaped
   queue at the local-only key `ch_pdf_sync_queue` (the blanket `ch_` rule in
   app/sync-classification.js already excludes any `ch_*` key from kv
   replication, so this needed zero changes there), and reuses the SAME auth
   seam `window.CH_AUTH` (app/ch-auth.js) that db.js's `_authHeaders()`
   reads, via an equivalent header-builder below. Web-Locks single-owner
   draining and coalesce-by-key semantics are reproduced from db.js's design
   for the identical F7 multi-tab-safety reason. Reported as a deliberate
   deviation, not a guess — see the implementer report for why a literal
   shared array was not possible without editing db.js.
*/
const PDF_SYNC_URL = '/.netlify/functions/pdf-sync';
const PDF_QUEUE_KEY = 'ch_pdf_sync_queue'; // local-only (blanket ch_ rule) — durable retry queue for PDF uploads/deletes
// MUST mirror netlify/functions/pdf-sync.js's SINGLE_SHOT_LIMIT_BYTES/CHUNK_SIZE
// exactly (its file header: "4MB raw -> ~5.33MB base64, safely under Netlify's
// ~6MB synchronous-Function body cap"; "3MB raw -> ~4MB base64 per chunk").
const PDF_SINGLE_SHOT_LIMIT_BYTES = 4 * 1024 * 1024;
const PDF_CHUNK_SIZE = 3 * 1024 * 1024;
const PDF_QUEUE_DRAIN_INTERVAL_MS = 15000; // mirrors db.js's QUEUE_DRAIN_INTERVAL_MS cadence

// Mirrors app/db.js's private _authHeaders() — same window.CH_AUTH seam
// (app/ch-auth.js, Supabase Auth), same header shape, so pdf-sync.js's
// verifyAuth() accepts both Functions' traffic identically. `x-stub-user`
// removed 2026-08 — never read server-side (dead pre-auth-stub header).
function _pdfAuthHeaders() {
  let authValue = ['dev', 'stub', 'token'].join('-');
  if (typeof window !== 'undefined' && window.CH_AUTH && typeof window.CH_AUTH.getToken === 'function') {
    try {
      const real = window.CH_AUTH.getToken();
      if (real) authValue = real;
    } catch (e) {
      /* fall through to the placeholder above */
    }
  }
  return { Authorization: 'Bearer ' + authValue };
}

function _pdfBase64ToBytes(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function _pdfBytesToBase64(bytes) {
  // Chunked String.fromCharCode.apply to avoid a call-stack/argument-count
  // blowup on large arrays (measured up to ~48MB raw for Client E's largest
  // combined gas bill per pdf-sync.js's file header).
  const STEP = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += STEP) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
  }
  return btoa(binary);
}
async function _pdfSha256HexFromBytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
async function _pdfSafeJson(res) {
  try {
    return await res.json();
  } catch (e) {
    return {};
  }
}

// --- Durable PDF retry queue (persisted via sset/sget — see REUSE NOTE) ---
function _pdfQueueLoad() {
  const q = sget(PDF_QUEUE_KEY, []);
  return Array.isArray(q) ? q : [];
}
function _pdfQueueSave(queue) {
  return sset(PDF_QUEUE_KEY, queue);
}
function _pdfQueueGenId() {
  return Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}
// Number of PDF actions not yet sent (read by app/sync-ui.js before a reload).
window.pdfQueueDepth = () => _pdfQueueLoad().length;
// Coalesce to the latest pending action per key — same reasoning as db.js's
// _enqueueWrite (whole-value/whole-blob replace pattern; replaying a stale
// queued action after a newer one exists for the same key would regress
// state on reconnect). PDFs are write-once, so in practice a key only ever
// has one meaningful action queued at a time (upload, or later a delete).
function _pdfEnqueue(type, key) {
  const queue = _pdfQueueLoad().filter((e) => e.key !== key);
  // Owner tag: the SAME rule as the kv queue (db.js _queueOwner: verified id, or the
  // last verified user as a hint when signed out). Another user never sends it.
  queue.push({ id: _pdfQueueGenId(), type, key, ts: Date.now(), owner: window.DB.queueOwner() });
  _pdfQueueSave(queue);
  _pdfKickDrain();
}

async function _pdfHandlePutResponse(res) {
  const json = await _pdfSafeJson(res);
  if (res.status === 200) return { status: 'ok', body: json };
  if (res.status === 409) return { status: 'terminal', conflict: true, body: json };
  return { status: 'error', httpStatus: res.status, body: json };
}

async function _pdfUploadChunked(key, bytes, finalHash) {
  const uploadId = _pdfQueueGenId();
  const totalChunks = Math.max(1, Math.ceil(bytes.length / PDF_CHUNK_SIZE));
  let lastRes = null;
  for (let i = 0; i < totalChunks; i++) {
    const start = i * PDF_CHUNK_SIZE;
    const end = Math.min(start + PDF_CHUNK_SIZE, bytes.length);
    const chunkBase64 = _pdfBytesToBase64(bytes.subarray(start, end));
    let res;
    try {
      res = await fetch(PDF_SYNC_URL, {
        method: 'PUT',
        headers: Object.assign({ 'content-type': 'application/json' }, _pdfAuthHeaders()),
        body: JSON.stringify({
          key,
          uploadId,
          chunkIndex: i,
          totalChunks,
          chunkBase64,
          finalSha256: finalHash,
          totalSize: bytes.length,
        }),
      });
    } catch (e) {
      return { status: 'network-error', error: e };
    }
    if (!res.ok) return { status: 'error', httpStatus: res.status, body: await _pdfSafeJson(res) };
    lastRes = res;
  }
  return await _pdfHandlePutResponse(lastRes);
}

// Uploads `base64` at `key` — single-shot PUT under the size threshold,
// chunked PUT protocol above it. Matches pdf-sync.js's documented API shape
// exactly (see that file's header on this branch).
async function _pdfUploadCommit(key, base64) {
  const bytes = _pdfBase64ToBytes(base64);
  const hash = await _pdfSha256HexFromBytes(bytes);
  if (bytes.length <= PDF_SINGLE_SHOT_LIMIT_BYTES) {
    let res;
    try {
      res = await fetch(PDF_SYNC_URL, {
        method: 'PUT',
        headers: Object.assign({ 'content-type': 'application/json' }, _pdfAuthHeaders()),
        body: JSON.stringify({ key, base64, sha256: hash }),
      });
    } catch (e) {
      return { status: 'network-error', error: e };
    }
    return await _pdfHandlePutResponse(res);
  }
  return await _pdfUploadChunked(key, bytes, hash);
}

// Downloads `key` from pdf-sync.js, transparently reassembling a chunked
// blob. Returns the base64 string, or null if the server doesn't have it.
async function _pdfDownload(key) {
  let res;
  try {
    res = await fetch(PDF_SYNC_URL + '?key=' + encodeURIComponent(key), {
      method: 'GET',
      headers: _pdfAuthHeaders(),
    });
  } catch (e) {
    throw e;
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('pdf-sync GET failed: ' + res.status);
  const json = await res.json();
  if (!json.found) return null;
  if (!json.chunked) return json.base64;

  const parts = [];
  for (let i = 0; i < json.totalChunks; i++) {
    const cres = await fetch(PDF_SYNC_URL + '?key=' + encodeURIComponent(key) + '&chunkIndex=' + i, {
      method: 'GET',
      headers: _pdfAuthHeaders(),
    });
    if (!cres.ok) throw new Error('pdf-sync chunk GET failed: ' + cres.status);
    const cjson = await cres.json();
    parts.push(_pdfBase64ToBytes(cjson.base64Chunk));
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    combined.set(p, offset);
    offset += p.length;
  }
  return _pdfBytesToBase64(combined);
}

// Attempts a server-side delete. KNOWN GAP (flagged, not guessed): on this
// branch netlify/functions/pdf-sync.js's exports.handler implements ONLY GET
// and PUT — any other httpMethod (including DELETE) returns 405 (see its
// final `return respond(405, ...)` fallthrough). There is no server-side
// delete route yet, and building one is out of scope here (touching
// pdf-sync.js was explicitly excluded from this task). A 405 is therefore
// treated as TERMINAL (dropped from the queue, loudly logged) rather than
// retried forever — the PDF blob remains orphaned server-side (harmless:
// PDFs are write-once/content-addressed, so an orphan is inert dead weight,
// not a correctness bug) until pdf-sync.js grows a delete endpoint.
async function _pdfDeleteCommit(key) {
  let res;
  try {
    res = await fetch(PDF_SYNC_URL, {
      method: 'DELETE',
      headers: Object.assign({ 'content-type': 'application/json' }, _pdfAuthHeaders()),
      body: JSON.stringify({ key }),
    });
  } catch (e) {
    return { status: 'network-error', error: e };
  }
  if (res.status === 200) return { status: 'ok' };
  if (res.status === 404) return { status: 'terminal' };
  if (res.status === 405) {
    console.warn(
      '[pdfSync] Server delete not supported by pdf-sync.js on this branch (405) — key left orphaned server-side, dropping from local retry queue:',
      key,
    );
    return { status: 'terminal', unsupported: true };
  }
  return { status: 'error', httpStatus: res.status };
}

// Local-only cache write for a value that just came FROM the server (pdfLoad
// fallback) — deliberately bypasses pdfStore()'s enqueue step (nothing new
// to upload; re-queuing it would just re-upload identical content back to
// where it came from).
function _pdfCacheLocalOnly(id, base64) {
  return _openPdfDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(_pdfDB.STORE, 'readwrite');
        tx.objectStore(_pdfDB.STORE).put(base64, id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      }),
  );
}

// --- 2c: single-owner queue drain (Web Locks, same F7 multi-tab guard db.js
// uses for its kv queue) ----------------------------------------------------
async function _pdfDrainQueueLocked() {
  const me = window.CH_AUTH.getUserId();
  if (!me) return; // no verified identity: send nothing
  // A signed-out entry becomes this user's own only when this user was the last one
  // verified on this browser (hint); an entry without an owner tag is from before
  // owner tags existed and was queued while signed in, so the first verified user keeps it.
  _pdfQueueSave(
    _pdfQueueLoad().map((e) => {
      if (!e.owner || (!e.owner.id && e.owner.hintId === me)) return Object.assign({}, e, { owner: { id: me } });
      return e;
    }),
  );
  const snapshot = _pdfQueueLoad();
  for (const entry of snapshot) {
    // Identity changed during the drain (another tab switched accounts): stop.
    // The token now belongs to someone else; the rest of the snapshot is A's.
    if (_pdfUserChanged(me)) return;
    if (!_pdfQueueLoad().some((e) => e.id === entry.id)) continue; // superseded meanwhile
    if (!window.DB.entryBelongsTo(entry, me)) continue; // another user's entry: never sent
    let result;
    try {
      if (entry.type === 'delete') {
        result = await _pdfWithAuthRetry(() => _pdfDeleteCommit(entry.key));
      } else {
        // Re-read the local IDB copy at drain time (the durable source of
        // truth already written by pdfStore's local-first write) rather than
        // duplicating the blob into the queue entry itself.
        const base64 = await pdfLoad(entry.key);
        if (_pdfUserChanged(me)) return;
        if (!base64) {
          result = { status: 'ok' }; // nothing local left to upload — drop silently
        } else {
          result = await _pdfWithAuthRetry(() => _pdfUploadCommit(entry.key, base64));
        }
      }
    } catch (e) {
      result = { status: 'network-error', error: e };
    }
    if (_pdfUserChanged(me)) return; // same rule as the db.js drain: nothing is removed or stamped for the other user
    if (window.CH_AUTH.backendMode() === 'off') return; // the server refused this sign-in: session ended, stop sending
    if (result.status === 'ok' || result.status === 'terminal') {
      if (result.conflict) {
        console.warn(
          '[pdfSync] Upload conflict — different content already exists at this key (PDFs are write-once); dropping from queue:',
          entry.key,
        );
      }
      _pdfQueueSave(_pdfQueueLoad().filter((e) => e.id !== entry.id));
      continue;
    }
    // network-error / server-error — leave queued, retry next cycle.
  }
}
// THE one "did the signed-in user change since this drain started" check for
// the PDF drain (the verified id from CH_AUTH, the same source db.js reads).
function _pdfUserChanged(me) {
  return window.CH_AUTH.getUserId() !== me;
}
// The ONE rule for 401/403 is CH_AUTH.withAuthRetry (ch-auth.js).
function _pdfWithAuthRetry(run) {
  const a = window.CH_AUTH;
  return a && typeof a.withAuthRetry === 'function' ? a.withAuthRetry(run) : run();
}
async function _pdfDrainQueueOnce() {
  const queue = _pdfQueueLoad();
  if (!queue.length) return;
  if (window.CH_AUTH.backendMode() === 'off') return;
  if (typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request) {
    try {
      await navigator.locks.request('ch_pdf_sync_drain', { ifAvailable: true }, async (lock) => {
        if (!lock) return; // another tab currently owns the drain
        await _pdfDrainQueueLocked();
      });
    } catch (e) {
      console.warn('[pdfSync] Queue drain lock error:', e);
    }
  } else {
    await _pdfDrainQueueLocked();
  }
}
function _pdfKickDrain() {
  // Fire-and-forget — never block the caller (pdfStore/pdfDelete already
  // returned their local-write result before this runs).
  _pdfDrainQueueOnce().catch((e) => console.warn('[pdfSync] Queue drain error:', e));
}
if (typeof window !== 'undefined') {
  setInterval(_pdfDrainQueueOnce, PDF_QUEUE_DRAIN_INTERVAL_MS);
  window.addEventListener('online', function () {
    _pdfDrainQueueOnce().catch(() => {});
  });
  // Sign-in turns sync on: send the uploads queued while signed out (M5).
  window.addEventListener('chAuthStateChanged', function () {
    _pdfDrainQueueOnce().catch(() => {});
  });
  // Attempt an immediate drain in case the queue has leftover entries from a
  // prior offline session and we're already online.
  _pdfDrainQueueOnce().catch(() => {});
}

// The ONE rule for "does this PDF go to the server": sync host, signed in or not.
function _pdfShouldQueueUpload() {
  const a = window.CH_AUTH;
  return !!a && (a.backendMode() === 'on' || (typeof a.isSyncHost === 'function' && a.isSyncHost()));
}
// Keys stored on this browser only (opts.localOnly). Upload is owed when a save uses one.
const _PDF_LOCAL_ONLY_LS = 'ch_pdf_local_only';
function _pdfLocalOnlyKeys() {
  try {
    return JSON.parse(localStorage.getItem(_PDF_LOCAL_ONLY_LS) || '[]');
  } catch (e) {
    return [];
  }
}
function _pdfLocalOnlySet(key, on) {
  const ks = _pdfLocalOnlyKeys().filter((k) => k !== key);
  if (on) ks.push(key);
  try {
    localStorage.setItem(_PDF_LOCAL_ONLY_LS, JSON.stringify(ks));
  } catch (e) {}
}
// The ONE save-side rule: a bill that points at a blob stored local-only must upload it now.
// No-op for any other key (a blob that was queued before is not queued again).
function pdfEnsureUploaded(key) {
  if (!key || !_pdfLocalOnlyKeys().includes(key)) return false;
  _pdfLocalOnlySet(key, false);
  if (_pdfShouldQueueUpload()) _pdfEnqueue('upload', key);
  return true;
}
// opts.localOnly: keep the blob on this browser, no server upload (extraction preview). A save calls pdfEnsureUploaded.
async function pdfStore(id, base64, opts) {
  let ok;
  try {
    const db = await _openPdfDB();
    ok = await new Promise((resolve, reject) => {
      const tx = db.transaction(_pdfDB.STORE, 'readwrite');
      tx.objectStore(_pdfDB.STORE).put(base64, id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn('pdfStore failed:', e);
    return false;
  }
  // --- Phase 2c write-through tail (sync is on only when signed in on the production host) ---
  // Local IDB write above is unchanged/first, exactly as today. When mode is
  // 'off' this is a single localStorage.getItem call — effectively free,
  // zero network, matching db.js's replication-tail guarantee for DB.set().
  // M5: on the sync host the upload is queued even while signed out (mode 'off').
  // The queue is durable; _pdfDrainQueueOnce sends it once sign-in puts mode back
  // to 'on', so a PDF saved while signed out is never left only on this browser.
  if (opts && opts.localOnly) {
    _pdfLocalOnlySet(id, true);
    return ok;
  }
  if (_pdfLocalOnlyKeys().includes(id)) _pdfLocalOnlySet(id, false);
  if (_pdfShouldQueueUpload()) {
    try {
      _pdfEnqueue('upload', id);
    } catch (e) {
      console.warn('[pdfSync] pdfStore enqueue failed:', id, e);
    }
  }
  return ok;
}
async function pdfLoad(id) {
  let local = null;
  let localFailed = false;
  try {
    const db = await _openPdfDB();
    local = await new Promise((resolve, reject) => {
      const tx = db.transaction(_pdfDB.STORE, 'readonly');
      const req = tx.objectStore(_pdfDB.STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('pdfLoad failed:', e);
    localFailed = true;
  }
  if (local) return local; // local hit — unchanged behavior, never touches the network.
  if (localFailed) return null; // IDB itself broke — unchanged behavior, no fallback attempted.
  // Local miss (IDB opened fine, key just isn't there). Phase 2c server
  // fallback — ONLY in full 'on' mode (mirrors db.js: only 'on' ever reads remotely).
  if (window.CH_AUTH.backendMode() !== 'on') return null;
  try {
    const base64 = await _pdfDownload(id);
    if (!base64) return null;
    await _pdfCacheLocalOnly(id, base64);
    return base64;
  } catch (e) {
    console.warn('[pdfSync] pdfLoad server fallback failed:', id, e);
    return null;
  }
}
async function pdfDelete(id) {
  let ok;
  try {
    const db = await _openPdfDB();
    ok = await new Promise((resolve) => {
      const tx = db.transaction(_pdfDB.STORE, 'readwrite');
      tx.objectStore(_pdfDB.STORE).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (e) {
    return false;
  }
  // --- Phase 2c: propagate delete to the server (see _pdfDeleteCommit's
  // KNOWN GAP note — pdf-sync.js has no DELETE route on this branch yet). ---
  const mode = window.CH_AUTH.backendMode();
  if (mode === 'on') {
    try {
      _pdfEnqueue('delete', id);
    } catch (e) {
      console.warn('[pdfSync] pdfDelete enqueue failed:', id, e);
    }
  }
  return ok;
}
window.addEventListener('pagehide', function () {
  _saveExtractionState();
});

/* ── STATE ── */
let projects = [],
  tasks = [],
  equipment = [];
let hCalY, hCalM;
let projSectionOpen = true;
const NOW = new Date();
hCalY = NOW.getFullYear();
hCalM = NOW.getMonth();
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ── INIT ── */
// Put the fresh value into the current in-memory value and keep the current objects. Arrays match by id
// (or by position when an item has no id); objects update key by key. Code that still holds an old record
// (a save that ran across an await) then writes into the current object, so its edit is not lost in a
// detached copy. The ONE function for this; loadCoreLists and loadUtilityData use it.
function chReconcile(cur, fresh) {
  if (Array.isArray(fresh)) {
    if (!Array.isArray(cur)) return fresh;
    const byId = new Map();
    cur.forEach((c) => {
      if (c && typeof c === 'object' && c.id != null) byId.set(String(c.id), c);
    });
    const next = fresh.map((f, i) => {
      if (f && typeof f === 'object' && f.id != null) {
        const c = byId.get(String(f.id));
        return c ? chReconcile(c, f) : f;
      }
      return f && typeof f === 'object' && cur[i] && typeof cur[i] === 'object' && cur[i].id == null
        ? chReconcile(cur[i], f)
        : f;
    });
    cur.length = 0;
    next.forEach((n) => cur.push(n));
    return cur;
  }
  if (fresh && typeof fresh === 'object') {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return fresh;
    // Sync data is untrusted: never write these keys, and read only own properties (prototype pollution).
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const unsafe = (k) => k === '__proto__' || k === 'constructor' || k === 'prototype';
    Object.keys(cur).forEach((k) => {
      if (!own(fresh, k)) delete cur[k];
    });
    Object.keys(fresh).forEach((k) => {
      if (unsafe(k) || !own(fresh, k)) return;
      cur[k] = chReconcile(own(cur, k) ? cur[k] : undefined, fresh[k]);
    });
    return cur;
  }
  return fresh;
}

// The ONE place the core lists are read from the store into memory. init() calls it at start;
// chRefreshFromStore() calls it (readOnly = true) when the shared database holds newer records.
// readOnly: read the store, keep the current objects, and write nothing (no migrations, no heals).
function loadCoreLists(readOnly) {
  const _projectsFresh = sget('en_projects', []);
  const _tasksFresh = sget('en_tasks', []);
  const _equipFresh = sget('en_equipment', []);
  if (readOnly) {
    projects = chReconcile(projects, _projectsFresh);
    tasks = chReconcile(tasks, _tasksFresh);
    equipment = chReconcile(equipment, _equipFresh);
  } else {
    projects = _projectsFresh;
    tasks = _tasksFresh;
    equipment = _equipFresh;
  }
  const _dcSaved = sget('en_dc_events', null);
  if (_dcSaved && Array.isArray(_dcSaved.events) && _dcSaved.events.length) {
    dcEvents = _dcSaved.events;
    dcViewYear = _dcSaved.viewYear || new Date().getFullYear();
    dcViewMonth = _dcSaved.viewMonth || new Date().getMonth();
  } else if (readOnly) {
    dcEvents = []; // the remote list is empty: do not keep the old events
  }
  if (readOnly) return;
  // Projects load from localStorage only — no hardcoded seed data
  if (false) {
    /* seed data removed — real PII was here */
  }
  // Tasks and equipment load from localStorage only — no hardcoded seed data
  // Migrate: add meetings + approvedChanges arrays to existing projects
  projects.forEach((p) => {
    if (!p.meetings) p.meetings = [];
    if (!p.recurringMeetings) p.recurringMeetings = [];
    if (!p.approvedChanges) p.approvedChanges = [];
    // Migrate activeCommodities → shownCommodities + calcCommodities
    if (Array.isArray(p.activeCommodities) && !p.calcCommodities) {
      p.shownCommodities = [...ALL_COMMODITIES];
      p.calcCommodities = [...p.activeCommodities];
      delete p.activeCommodities;
      sset('en_projects', projects);
    }
  });
}

function init() {
  loadCoreLists();
  // Migrate: remove deprecated tabs from saved tab order
  try {
    const _savedTabOrder = JSON.parse(localStorage.getItem('ch_projTabOrder'));
    if (Array.isArray(_savedTabOrder)) {
      const _cleanedOrder = _savedTabOrder.filter((id) => id !== 'contracts' && id !== 'meetings');
      if (_cleanedOrder.length !== _savedTabOrder.length) {
        localStorage.setItem('ch_projTabOrder', JSON.stringify(_cleanedOrder));
      }
    }
  } catch (e) {}
  // Migrate v397: reorder saved tab order to match the new default workflow sequence
  if (!localStorage.getItem('ch_projTabOrder_v397')) {
    try {
      const _v397Saved = JSON.parse(localStorage.getItem('ch_projTabOrder'));
      if (Array.isArray(_v397Saved) && _v397Saved.length) {
        const _v397DefaultOrder = PROJ_TABS_DEFAULT.map((t) => t.id);
        const _v397Set = new Set(_v397Saved);
        // Reorder saved IDs to match new default order, preserving only IDs present in saved
        const _v397Reordered = _v397DefaultOrder.filter((id) => _v397Set.has(id));
        // Append any saved IDs not in default (unknown/future tabs) at the end
        const _v397DefaultSet = new Set(_v397DefaultOrder);
        const _v397Extra = _v397Saved.filter((id) => !_v397DefaultSet.has(id));
        localStorage.setItem('ch_projTabOrder', JSON.stringify(_v397Reordered.concat(_v397Extra)));
      }
    } catch (e) {}
    localStorage.setItem('ch_projTabOrder_v397', '1');
  }
  // Migrate: move 'savings' to immediately before 'energygfx' in stored tab order
  if (!localStorage.getItem('ch_projTabOrder_savingsBeforeGfx')) {
    try {
      const _sbgSaved = JSON.parse(localStorage.getItem('ch_projTabOrder'));
      if (Array.isArray(_sbgSaved) && _sbgSaved.length) {
        const _sbgSavingsIdx = _sbgSaved.indexOf('savings');
        const _sbgGfxIdx = _sbgSaved.indexOf('energygfx');
        // Only migrate if savings currently comes AFTER energygfx (i.e. the violation exists)
        if (_sbgSavingsIdx > _sbgGfxIdx && _sbgGfxIdx !== -1 && _sbgSavingsIdx !== -1) {
          const _sbgNew = _sbgSaved.filter((id) => id !== 'savings');
          const _sbgGfxNewIdx = _sbgNew.indexOf('energygfx');
          _sbgNew.splice(_sbgGfxNewIdx, 0, 'savings');
          localStorage.setItem('ch_projTabOrder', JSON.stringify(_sbgNew));
        }
      }
    } catch (e) {}
    localStorage.setItem('ch_projTabOrder_savingsBeforeGfx', '1');
  }
  // Migrate: move 'bas-trends' to immediately before 'settings' in stored tab order
  // (user confirmed 2026-06-04: BAS Trends must be to the LEFT of Project Settings — item 5d7e3f42)
  if (!localStorage.getItem('ch_projTabOrder_basBeforeSettings')) {
    try {
      const _bbsSaved = JSON.parse(localStorage.getItem('ch_projTabOrder'));
      if (Array.isArray(_bbsSaved) && _bbsSaved.length) {
        const _bbsBasIdx = _bbsSaved.indexOf('bas-trends');
        const _bbsSettIdx = _bbsSaved.indexOf('settings');
        // Only migrate if bas-trends currently comes AFTER settings (i.e. the violation exists)
        if (_bbsBasIdx > _bbsSettIdx && _bbsSettIdx !== -1 && _bbsBasIdx !== -1) {
          const _bbsNew = _bbsSaved.filter((id) => id !== 'bas-trends');
          const _bbsSettNewIdx = _bbsNew.indexOf('settings');
          _bbsNew.splice(_bbsSettNewIdx, 0, 'bas-trends');
          localStorage.setItem('ch_projTabOrder', JSON.stringify(_bbsNew));
        }
      }
    } catch (e) {}
    localStorage.setItem('ch_projTabOrder_basBeforeSettings', '1');
  }
  // Migrate: move 'settings' (Project Settings) to the END of the stored tab order
  // (backlog 128f49b2 — Matt: "why is Project Settings in the middle of the tab bar?"
  // It sat mid-bar only because it was appended before Cost Estimate was added later —
  // no design intent. Settings tabs conventionally go last.)
  if (!localStorage.getItem('ch_projTabOrder_settingsLast')) {
    try {
      const _sclSaved = JSON.parse(localStorage.getItem('ch_projTabOrder'));
      if (Array.isArray(_sclSaved) && _sclSaved.length) {
        const _sclIdx = _sclSaved.indexOf('settings');
        // Only migrate if 'settings' isn't already the last entry
        if (_sclIdx !== -1 && _sclIdx !== _sclSaved.length - 1) {
          const _sclNew = _sclSaved.filter((id) => id !== 'settings');
          _sclNew.push('settings');
          localStorage.setItem('ch_projTabOrder', JSON.stringify(_sclNew));
        }
      }
    } catch (e) {}
    localStorage.setItem('ch_projTabOrder_settingsLast', '1');
  }
  checkRecurringMeetings();
  buildWeekStrip();
  buildHomeCal();
  refreshProjDropdowns();
  renderProjTable();
  renderSidebarFolders();
  renderUpcomingTasks();
  const homeDateEl = document.getElementById('home-date');
  if (homeDateEl)
    homeDateEl.textContent = NOW.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  initUtilityTool();
  renderSidebarFolders(); // utility data is loaded now: draw the flagged-bill badges
  updateHomeStats(); // Must run after initUtilityTool() so utilityData is populated
  // Restore last active view from session
  const lastView = localStorage.getItem('ch_activeView') || sessionStorage.getItem('ch_activeView');
  // Read project session NOW before sv('projects') → showList() overwrites it
  let savedProjSession = null;
  try {
    savedProjSession = sessionStorage.getItem('ch_proj');
  } catch (e) {}
  if (lastView && document.getElementById('view-' + lastView)) sv(lastView);
  // Restore projects drill-down if on projects page
  if (lastView === 'projects' && savedProjSession) {
    try {
      const s = JSON.parse(savedProjSession);
      if (s.view === 'detail' && s.projId != null) {
        const p = projects.find((p) => p.id == s.projId);
        if (p) {
          // SECONDARY FIX (087dba92): Sanitize stored tab against PROJ_TABS_DEFAULT before use.
          // If the stored tab id is no longer valid (e.g. 'equipment' was removed), fall back to
          // 'dashboard' so the restore never tries to activate a non-existent button.
          const _rawTab = s.tab || 'dashboard';
          const _validTabIds = new Set(PROJ_TABS_DEFAULT.map((t) => t.id));
          const _resTab = projTabResolve(_rawTab);
          if (_resTab.sub) localStorage.setItem(_projSubKey(p.id, _resTab.tab), _resTab.sub);
          const _tabToRestore = _validTabIds.has(_resTab.tab) ? _resTab.tab : 'dashboard';
          // Set _activeProjTab AND _activeProjId BEFORE openDetail() so:
          // 1. renderDetail() renders the correct pane active (_activeProjTab).
          // 2. openDetail's guard sees _prevProjId === id and preserves the pre-set tab
          //    instead of clobbering it with the per-project localStorage key.
          window._activeProjTab = _tabToRestore;
          window._activeProjId = p.id;
          openDetail(p.id);
          if (_tabToRestore !== 'dashboard') {
            const btn = document.querySelector('#pdTabBar button[data-tab="' + _tabToRestore + '"]');
            if (btn) sPTab(_tabToRestore, btn);
          }
          _restoreProjScroll(Number(s.scroll) || 0);
        }
      }
    } catch (e) {}
  }
}

// The shared database holds newer records and app/db.js has already merged them into the store.
// Read them into the page lists and draw the open view again. No reload, no user action.
// sync-ui.js sends 'chRefreshFromStore' with draw: false at once (lists only) and again with no
// draw flag when the open view is not dirty and no dialog is open; it keeps the view state around it.
function chRefreshFromStore(keys, draw) {
  keys = keys || [];
  const has = (re) => !keys.length || keys.some((k) => re.test(String(k)));
  // Modules that keep results derived from the store in memory drop them first (own listener in own file).
  window.dispatchEvent(new CustomEvent('chDropStoreCaches', { detail: { keys: keys } }));
  if (has(/^en_(projects|tasks|equipment|dc_events)$/)) loadCoreLists(true);
  if (has(/^en_(utility_|customers)/) && typeof loadUtilityData === 'function') loadUtilityData(true);
  if (draw === false) return;
  refreshProjDropdowns();
  renderProjTable();
  renderSidebarFolders();
  renderUpcomingTasks();
  updateHomeStats();
  const active = document.querySelector('.view.active');
  const viewId = active ? active.id.replace(/^view-/, '') : '';
  const detail = document.getElementById('projDetailView');
  if (viewId === 'projects' && detail && detail.style.display !== 'none' && window._activeProjId != null) {
    const p = projects.find((x) => x.id == window._activeProjId);
    if (p) renderDetail(p);
    else showList();
  } else if (viewId && viewId !== 'projects' && viewId !== 'pdf') {
    sv(viewId);
  }
}
window.addEventListener('chRefreshFromStore', (e) => {
  window._chRefreshing = true; // the redraw below sends chViewChanged (sv); modules that keep a mark across the redraw ignore it
  try {
    chRefreshFromStore(e.detail && e.detail.keys, e.detail && e.detail.draw);
  } finally {
    window._chRefreshing = false;
  }
});
// The user left the view or changed a tab. app/sync-ui.js clears its dirty mark and runs a pending redraw.
function chViewChanged() {
  window.dispatchEvent(new CustomEvent('chViewChanged'));
}

function updateHomeStats() {
  document.getElementById('h-proj').textContent = projects.filter((p) => p.status === 'active').length;
  // Equipment records = the Equipment Matrix rows of every project (the stored matrix, one count per project).
  document.getElementById('h-equip').textContent = projects.reduce((s, p) => s + ((sget('en_eqmatrix_' + p.id, null) || {}).rows || []).length, 0).toLocaleString();
  const ws = new Date(NOW);
  ws.setDate(NOW.getDate() - NOW.getDay());
  const we = new Date(ws);
  we.setDate(ws.getDate() + 6);
  document.getElementById('h-tasks').textContent = tasks.filter((t) => {
    if (t.done) return false;
    const d = new Date(t.due + 'T12:00:00');
    return d >= ws && d <= we;
  }).length;
  // Count projects with at least one meter that has a baseline period set
  // Bug fix: old code checked m.baselineStart/m.baselineEnd which don't exist;
  // the data model stores m.baseline.months array
  const baselineCount = projects.filter((p) => {
    const projBldgs = getUDBldgs(p.id) || [];
    return projBldgs.some((b) => (b.meters || []).some((m) => m.baseline?.months?.length > 0));
  }).length;
  document.getElementById('h-base').textContent = baselineCount;
  const _hbMeta = document.getElementById('h-base-meta');
  if (_hbMeta) _hbMeta.textContent = 'of ' + projects.length + ' project' + (projects.length !== 1 ? 's' : '');
  // Sum estimated savings/yr by computing from meter-level savings (byCalMo).
  // Bug fix: old code read p.savings from the project object which is always 0.
  // Actual savings are computed by getMeterSavings() and never written back to p.savings.
  let totalSav = 0;
  projects
    .filter((p) => p.status === 'active' || p.status === 'in_progress')
    .forEach((p) => {
      // One keeper: a period already presented to the client uses the presented figures.
      totalSav += getProjectSavingsTotal(p.id).total;
    });
  document.getElementById('h-sav').textContent = '$' + Math.round(totalSav).toLocaleString();
}

/* ── VIEW SWITCH ── */
function sv(id, btn) {
  // Dismiss What's New popup on any navigation so it does not intercept
  // wheel events in the destination view (scroll bug confirmed 2026-06-30).
  // closeReleaseNotes(true) saves ch_seen_version so the popup won't reopen
  // on reload. Falls back to direct DOM dismiss if the function isn't ready.
  if (document.querySelector('.rn-overlay') && document.querySelector('.rn-overlay').classList.contains('open')) {
    if (typeof closeReleaseNotes === 'function') {
      closeReleaseNotes(true);
    } else {
      document.querySelector('.rn-overlay').classList.remove('open');
      if (typeof RELEASE_NOTES !== 'undefined' && RELEASE_NOTES[0]) {
        localStorage.setItem('ch_seen_version', RELEASE_NOTES[0].v || RELEASE_NOTES[0].version || '');
      }
    }
  }
  // Auto-save extraction state when navigating away from PDF view so the
  // user never loses in-progress work (bug fcb73e12). The old confirm()
  // dialog was removed — state is silently persisted and restored on return.
  var _curView = sessionStorage.getItem('ch_activeView');
  if (id !== 'pdf' && _curView === 'pdf') {
    var _singleUnsaved = window._pdfMultiBills && window._pdfMultiBills.length > 0 && !window._pdfBillsSaved;
    var _queueRunning = window._pdfQueue && window._pdfQueue.status === 'running';
    if (_singleUnsaved) {
      // Save state silently — user will get it back when they return to PDF
      _saveExtractionState();
      showToast('Extraction saved — return to PDF / OCR to resume');
    } else if (_queueRunning) {
      // Batch extraction still running: just navigate, it continues in background
      showToast('Batch extraction continuing in background');
    }
  }
  // When returning to the PDF view, restore in-memory OR sessionStorage state
  if (id === 'pdf' && _curView !== 'pdf') {
    setTimeout(function () {
      var inMemory = window._pdfMultiBills && window._pdfMultiBills.length > 0;
      var inStorage = !!sessionStorage.getItem('ch_extraction_state');
      var didRestore = false;
      if (inMemory) {
        // Bills still in memory (user just switched views) — re-render the UI
        didRestore = true;
      } else if (inStorage) {
        didRestore = _restoreExtractionState();
      }
      if (didRestore && window._pdfMultiBills && window._pdfMultiBills.length) {
        var ridx = window._pdfMultiIdx || 0;
        renderMultiBillUI(window._pdfMultiBills);
        renderPDFFields(window._pdfMultiBills[ridx], (window._pdfBillWarnings || [])[ridx]?.warnings || []);
        document.getElementById('pdfClearBtn').style.display = 'block';
        document.getElementById('dropZone').classList.add('collapsed');
        document.getElementById('pdfTypeSection').style.display = 'none';
        if (!inMemory) showToast('Extraction results restored');
      }
    }, 100);
  }
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  document.querySelectorAll('.sidebar .s-item').forEach((t) => t.classList.remove('active'));
  document.querySelectorAll('.sidebar .spfi').forEach((t) => t.classList.remove('active'));
  document.getElementById('view-' + id).classList.add('active');
  // btn may be a wrapper div (projects header) — activate the inner s-item if so
  const target = btn?.classList.contains('s-item') ? btn : btn?.querySelector('.s-item') || btn;
  (target || document.querySelector(`.sidebar .s-item[onclick*="'${id}'"]`))?.classList.add('active');
  sessionStorage.setItem('ch_activeView', id);
  chViewChanged();
  localStorage.setItem('ch_activeView', id);
  _syncHeaderTabs();
  if (id === 'pdf') {
    setTimeout(updateBillCountBadge, 50);
  }
  if (id === 'utility') {
    renderUDProjList();
    requestAnimationFrame(() => {
      _setUDLayoutHeight('utility');
      renderUDDetail();
    });
  }
  if (id === 'savings') {
    requestAnimationFrame(() => {
      _setUDLayoutHeight('savings');
      renderSvProjNav();
      renderSvDetail();
    });
  }
  if (id === 'projects') {
    showList();
    renderProjTable();
  }
  if (id === 'district' && dcEvents.length) {
    dcRenderAll();
  }
  if (id === 'ems' && typeof emsRenderAll === 'function') {
    emsRenderAll();
  }
  if (id === 'eq-matrix' && typeof initEquipMatrix === 'function') {
    initEquipMatrix(emGetActiveProjId());
  }
}

/* ── AUTH ── */
let currentUser = null;
async function signOut() {
  // B2: clear the Supabase session first (CH_AUTH.signOut clears it locally even if the network call fails).
  if (window.CH_AUTH && typeof window.CH_AUTH.signOut === 'function') await window.CH_AUTH.signOut();
  if (window.CH_AUTH && window.CH_AUTH.clearSavedUser) window.CH_AUTH.clearSavedUser();
  window.top.location.href = 'index.html'; // the top window is the shell (energy-department.html): it goes to the sign-in page, not its frame
}
// Initials for the top-bar badge: first letters of the first two name parts, or the first two letters of a single part (an email uses the part before @).
function userInitials(name) {
  const parts = String(name || '').split('@')[0].split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase();
}
function enterApp() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('app').classList.add('visible');
  const badge = userInitials(currentUser.name);
  document.getElementById('topName').textContent = badge;
  document.getElementById('topUser').title = currentUser.name;
  document.getElementById('userMenuEmail').textContent = currentUser.email || currentUser.name;
  if (typeof autoQuickStart === 'function') setTimeout(autoQuickStart, 1200);
}
(function () {
  // A new tab asks the open tabs for the session first (CH_AUTH.settled(), <= 400 ms).
  const known = window.CH_AUTH && window.CH_AUTH.settled ? window.CH_AUTH.settled() : Promise.resolve();
  Promise.resolve(known)
    .catch(() => {})
    .then(() => {
      try {
        const s = sessionStorage.getItem('ch_user') || localStorage.getItem('ch_user');
        // B2: on the sync host a saved name without a live session must sign in again.
        if (s && !(window.CH_AUTH && window.CH_AUTH.needsSignIn())) {
          currentUser = JSON.parse(s);
          enterApp();
        } else if (!s && window.CH_AUTH && window.CH_AUTH.isSyncHost() && window.CH_AUTH.sessionUser) {
          // No saved name (a fresh origin that holds only the session): show the signed-in user.
          const u = window.CH_AUTH.sessionUser();
          if (u) {
            currentUser = u;
            enterApp();
          }
        }
      } catch (e) {}
      // The login screen was hidden for a load after an automatic update (energy-department.html).
      // The session is gone (not entered): show it again.
      const appShell = document.getElementById('app');
      if (appShell && !appShell.classList.contains('visible')) document.documentElement.removeAttribute('data-resuming');
    });
})();

/* ── HOME CALENDAR ── */
function buildHomeCal() {
  const lbl = document.getElementById('hCalLbl'),
    grid = document.getElementById('hCalDays');
  if (!lbl || !grid) return;
  lbl.textContent = MONTHS[hCalM] + ' ' + hCalY;
  const first = new Date(hCalY, hCalM, 1).getDay(),
    dim = new Date(hCalY, hCalM + 1, 0).getDate(),
    prev = new Date(hCalY, hCalM, 0).getDate();
  const isCur = NOW.getFullYear() === hCalY && NOW.getMonth() === hCalM;
  let h = '';
  for (let i = first - 1; i >= 0; i--) h += `<div class="cday cother"><div class="cday-n">${prev - i}</div></div>`;
  for (let d = 1; d <= dim; d++) {
    const ds = `${hCalY}-${String(hCalM + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dt = tasks.filter((t) => t.due === ds && !t.done);
    const dots = dt
      .slice(0, 4)
      .map((t) => `<div class="cdot" style="background:${t.pri === 'high' ? 'var(--red)' : 'var(--teal)'}"></div>`)
      .join('');
    const isT = isCur && d === NOW.getDate();
    h += `<div class="cday${isT ? ' ctoday' : ''}" onclick="calClick('${ds}')"><div class="cday-n">${d}</div>${dots ? `<div class="cday-dots">${dots}</div>` : ''}</div>`;
  }
  const tot = Math.ceil((first + dim) / 7) * 7;
  for (let n = 1, i = first + dim; i < tot; i++, n++)
    h += `<div class="cday cother"><div class="cday-n">${n}</div></div>`;
  grid.innerHTML = h;
}
function changeHCal(d) {
  hCalM += d;
  if (hCalM < 0) {
    hCalM = 11;
    hCalY--;
  }
  if (hCalM > 11) {
    hCalM = 0;
    hCalY++;
  }
  buildHomeCal();
}
function calClick(ds) {
  const dt = tasks.filter((t) => t.due === ds && !t.done);
  if (dt.length) {
    renderUpcomingTasks(ds);
    const panel = document.getElementById('upcomingTasksList');
    if (panel) panel.closest('.card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  // No toast — user is directed to the task list silently
}
function buildWeekStrip() {
  const el = document.getElementById('weekStrip'),
    rl = document.getElementById('week-range-lbl');
  if (!el) return;
  const sow = new Date(NOW);
  sow.setDate(NOW.getDate() - NOW.getDay());
  const eow = new Date(sow);
  eow.setDate(sow.getDate() + 6);
  if (rl)
    rl.textContent =
      sow.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
      ' – ' +
      eow.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  let h = '';
  for (let i = 0; i < 7; i++) {
    const d = new Date(sow);
    d.setDate(sow.getDate() + i);
    const isT = d.toDateString() === NOW.toDateString();
    const ds = d.toISOString().split('T')[0];
    const dt = tasks.filter((t) => t.due === ds && !t.done);
    const dots = dt
      .slice(0, 4)
      .map((t) => `<div class="wdot" style="background:${t.pri === 'high' ? 'var(--red)' : 'var(--teal)'}"></div>`)
      .join('');
    h += `<div class="wday${isT ? ' is-today' : ''}" onclick="calClick('${ds}')"><div class="wday-name">${DAYS[d.getDay()]}</div><div class="wday-num">${d.getDate()}</div><div class="wday-count">${dt.length ? dt.length + ' task' + (dt.length > 1 ? 's' : '') : '<span style="color:var(--text3);font-size:9px">no tasks</span>'}</div><div class="wday-dots">${dots}</div></div>`;
  }
  el.innerHTML = h;
}

/* ── TASKS ── */
function renderUpcomingTasks(highlightDate) {
  const el = document.getElementById('upcomingTasksList');
  if (!el) return;
  const sow = new Date(NOW);
  sow.setDate(NOW.getDate() - NOW.getDay());
  sow.setHours(0, 0, 0, 0);
  const eow = new Date(sow);
  eow.setDate(sow.getDate() + 6);
  eow.setHours(23, 59, 59, 999);
  const pending = [...tasks].filter((t) => !t.done).sort((a, b) => new Date(a.due) - new Date(b.due));
  const recentDone = [...tasks]
    .filter((t) => {
      if (!t.done || !t.doneAt) return false;
      const da = new Date(t.doneAt);
      return da >= sow && da <= eow;
    })
    .sort((a, b) => new Date(b.doneAt) - new Date(a.doneAt));

  if (!pending.length && !recentDone.length) {
    el.innerHTML =
      '<div style="font-size:13px;color:var(--text2);padding:8px 0;text-align:center">No upcoming tasks</div>';
    return;
  }

  function taskRow(t, isDone) {
    const proj = projects.find((p) => p.id === t.projId);
    const due = new Date(t.due + 'T12:00:00');
    const diff = Math.ceil((due - NOW) / (1000 * 60 * 60 * 24));
    const dc = isDone ? 'var(--text3)' : diff <= 0 ? 'var(--danger)' : diff <= 2 ? 'var(--warn)' : 'var(--text2)';
    const dl = isDone
      ? 'Done'
      : diff <= 0
        ? 'Today'
        : diff === 1
          ? 'Tomorrow'
          : due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const isHl = highlightDate && t.due === highlightDate;
    return `<div class="task-item${isHl ? ' task-hl' : ''}${isDone ? ' task-done-row' : ''}" id="ti-${t.id}" style="flex-direction:column;padding:0;overflow:hidden;">
            <div style="display:flex;align-items:flex-start;gap:9px;padding:9px 11px;cursor:pointer" onclick="toggleTaskExpand(${t.id})">
              <div class="tcb${isDone ? ' done' : ''}" onclick="event.stopPropagation();toggleTask(${t.id})" style="margin-top:2px;flex-shrink:0">${isDone ? '<span style="color: #000000;font-size:9px">✓</span>' : ''}</div>
              <div class="t-body">
                <div class="t-text${isDone ? ' struck' : ''}">${t.text}${t.pri === 'high' && !isDone ? ' <span style="color:var(--danger);font-size:10px">● HIGH</span>' : ''}</div>
                ${proj ? `<div class="t-proj">${proj.name}</div>` : `<div class="t-proj" style="color:var(--text3)">General</div>`}
              </div>
              <div style="display:flex;align-items:center;gap:5px;flex-shrink:0">
                <div class="t-due" style="color:${dc}">${dl}</div>
                <span id="tchev-${t.id}" style="font-size:9px;color:var(--text3)">▶</span>
              </div>
            </div>
            <div id="tdet-${t.id}" style="display:none;background:var(--s2);border-top:1px solid var(--border);padding:9px 11px 11px 38px;animation:fadeUp .14s ease">
              <div style="font-size:12px;color:var(--text2);margin-bottom:8px">
                <span style="color:var(--text3);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px">Due: </span><span>${due.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</span>
                ${t.pri ? `&nbsp;·&nbsp;<span style="color:${t.pri === 'high' ? 'var(--danger)' : t.pri === 'low' ? 'var(--text3)' : 'var(--text2)'}">Priority: ${t.pri}</span>` : ''}
              </div>
              <div style="display:flex;gap:7px;flex-wrap:wrap">
                ${proj ? `<button class="btn btn-ghost btn-sm" style="font-size:11px" onclick="openDetail(${proj.id})">📁 Go to Project</button>` : ''}
                <button class="btn btn-sm" style="background:var(--red-dim);color:var(--red);border:1px solid rgba(244,63,94,.2);font-size:11px" onclick="removeTask(${t.id})">🗑 Delete</button>
              </div>
            </div>
          </div>`;
  }

  let html = '';
  if (pending.length) html += pending.map((t) => taskRow(t, false)).join('');
  if (recentDone.length) {
    html += `<div class="tasks-done-hdr">✓ Completed this week</div>`;
    html += recentDone.map((t) => taskRow(t, true)).join('');
  }
  el.innerHTML = html;

  // Restore expanded states
  (window._expandedTasks || []).forEach((id) => {
    const d = document.getElementById('tdet-' + id);
    const c = document.getElementById('tchev-' + id);
    if (d) {
      d.style.display = 'block';
      if (c) c.textContent = '▼';
    }
  });

  if (highlightDate) {
    const hl = el.querySelector('.task-hl');
    if (hl) hl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function toggleTaskExpand(id) {
  if (!window._expandedTasks) window._expandedTasks = [];
  const d = document.getElementById('tdet-' + id);
  const c = document.getElementById('tchev-' + id);
  if (!d) return;
  const open = d.style.display === 'block';
  if (open) {
    d.style.display = 'none';
    if (c) c.textContent = '▶';
    window._expandedTasks = window._expandedTasks.filter((x) => x !== id);
  } else {
    d.style.display = 'block';
    if (c) c.textContent = '▼';
    if (!window._expandedTasks.includes(id)) window._expandedTasks.push(id);
  }
}

function toggleTask(id) {
  const t = tasks.find((t) => t.id === id);
  if (t) {
    t.done = !t.done;
    t.doneAt = t.done ? new Date().toISOString() : null;
    sset('en_tasks', tasks);
    renderUpcomingTasks();
    buildHomeCal();
    buildWeekStrip();
  }
}
function removeTask(id) {
  tasks = tasks.filter((t) => t.id !== id);
  sset('en_tasks', tasks);
  renderUpcomingTasks();
  buildHomeCal();
  buildWeekStrip();
}
function openTaskModal() {
  refreshProjDropdowns();
  document.getElementById('mt-edit-id').value = '';
  document.getElementById('mt-text').value = '';
  document.getElementById('mt-due').value = '';
  document.getElementById('mt-pri').value = 'normal';
  document.getElementById('taskModalTitle').textContent = '+ Add Task';
  document.getElementById('taskSaveBtn').textContent = 'Save Task';
  document.getElementById('taskModal').classList.add('open');
}
function openTaskEdit(taskId, projId) {
  const t = tasks.find((t) => t.id === taskId);
  if (!t) return;
  refreshProjDropdowns();
  document.getElementById('mt-edit-id').value = taskId;
  document.getElementById('mt-text').value = t.text || '';
  document.getElementById('mt-due').value = t.due || '';
  document.getElementById('mt-proj').value = t.projId || '';
  document.getElementById('mt-pri').value = t.pri || 'normal';
  document.getElementById('taskModalTitle').textContent = '✏️ Edit Task';
  document.getElementById('taskSaveBtn').textContent = 'Save Changes';
  document.getElementById('taskModal').classList.add('open');
}
function closeTaskModal() {
  document.getElementById('taskModal').classList.remove('open');
  document.getElementById('mt-edit-id').value = '';
  document.getElementById('taskModalTitle').textContent = '+ Add Task';
  document.getElementById('taskSaveBtn').textContent = 'Save Task';
}
function saveTask() {
  const text = document.getElementById('mt-text').value.trim();
  if (!text) {
    showToast('Enter task description');
    return;
  }
  const editId = parseInt(document.getElementById('mt-edit-id').value) || null;
  const due = document.getElementById('mt-due').value || NOW.toISOString().split('T')[0];
  const projId = parseInt(document.getElementById('mt-proj').value) || null;
  const pri = document.getElementById('mt-pri').value;
  if (editId) {
    const t = tasks.find((t) => t.id === editId);
    if (t) {
      t.text = text;
      t.due = due;
      t.projId = projId;
      t.pri = pri;
    }
    showToast('Task updated ✓');
  } else {
    tasks.push({ id: Date.now(), text, due, projId, pri, done: false });
    showToast('Task added ✓');
  }
  sset('en_tasks', tasks);
  closeTaskModal();
  renderUpcomingTasks();
  buildHomeCal();
  buildWeekStrip();
  updateHomeStats();
  // Refresh project detail if open
  const activeProj = projects.find((p) => p.id === (projId || parseInt(document.getElementById('mt-proj')?.value)));
  if (activeProj && document.getElementById('projDetailView')?.style.display !== 'none') renderDetail(activeProj);
}

/* ── PROJECTS: TABLE ── */
// Scroll position of the open project tab survives a reload (same ch_proj session record as project + tab).
// Browser storage only: no database write, nothing marked dirty.
function _restoreProjScroll(top) {
  if (!(top > 0)) return;
  window._projScrollRestoring = true; // saveProjSession keeps the saved value while the tab content draws
  let tries = 0;
  const step = () => {
    const el = document.querySelector('#projDetailView .ptab.active');
    if (el) el.scrollTop = top;
    tries++;
    if ((el && Math.abs(el.scrollTop - top) < 2) || tries >= 20) {
      window._projScrollRestoring = false;
      return;
    }
    setTimeout(step, 150);
  };
  requestAnimationFrame(step);
}
(function () {
  let timer = null;
  document.addEventListener(
    'scroll',
    (e) => {
      if (timer || window._projScrollRestoring) return;
      const t = e.target;
      if (!t || !t.classList || !t.classList.contains('ptab')) return;
      timer = setTimeout(() => {
        timer = null;
        try {
          saveProjSession();
        } catch (err) {}
      }, 250);
    },
    true,
  );
})();

function showList() {
  document.getElementById('projListView').style.display = 'block';
  document.getElementById('projDetailView').style.display = 'none';
  document.querySelectorAll('.spfi').forEach((c) => c.classList.remove('active'));
  window._activeProjId = null;
  const _dl = sget('ch_defaultProjTab', 'dashboard');
  if (_dl !== 'last') window._activeProjTab = _dl;
  saveProjSession();
  _syncHeaderTabs();
  chViewChanged();
}
function backToList() {
  showList();
}

function renderProjTable() {
  const tbody = document.getElementById('projTableBody');
  if (!tbody) return;
  const q = (document.getElementById('projSearchQ')?.value || '').toLowerCase();
  const filtered = projects.filter(
    (p) => !q || (p.name + p.client + p.type + p.pm + p.status + (p.tags || '')).toLowerCase().includes(q),
  );
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--text2);padding:28px">No projects yet — click <strong style="color:var(--em)">+ New Project</strong> to add one.</td></tr>`;
    return;
  }
  const SC = {
    active: 'ps-active',
    planning: 'ps-planning',
    complete: 'ps-complete',
    onhold: 'ps-onhold',
  };
  const SL = {
    active: 'Active',
    planning: 'Planning',
    complete: 'Complete',
    onhold: 'On Hold',
  };
  tbody.innerHTML = filtered
    .map((p) => {
      const pt = tasks.filter((t) => t.projId === p.id && !t.done).length;
      const cv = p.contract ? '$' + Number(p.contract).toLocaleString() : '—';
      const sd = p.start
        ? _parseISO(p.start).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: '2-digit',
          })
        : '—';
      const _pGaps = computeProjectGaps(getUDBldgs(p.id), (m) => isBaselineExcluded(p.id, m.id));
      const _projSub = [p.phase || '', udGapTextHtml(_pGaps, null, 'proj')].filter(Boolean).join(' · ');
      return `<tr class="clickable" onclick="openDetail(${p.id})">
            <td><div style="font-weight:600;margin-bottom:2px">${p.name}</div>${_projSub ? `<div style="font-size:10px;color:var(--text2)">${_projSub}</div>` : ''}</td>
            <td style="font-size:12px">${p.client || '—'}</td>
            <td style="font-size:11px;color:var(--text2)">${p.type || '—'}</td>
            <td><span class="p-status ${SC[p.status] || 'ps-planning'}">● ${SL[p.status] || p.status}</span></td>
            <td style="font-size:12px">${p.pm || '—'}</td>
            <td style="font-family:var(--mono);font-size:12px;color:var(--em)">${cv}</td>
            <td style="font-size:12px;color:var(--text2)">${sd}</td>
            <td title="${p.start && p.end ? 'Time passed between ' + p.start + ' and ' + p.end : 'No start and end date set, so no time has been counted'}"><div class="tpbar"><div class="tpbar-track"><div class="tpbar-fill" style="width:${projectProgress(p)}%"></div></div><span class="tpbar-pct">${projectProgress(p)}%</span></div></td>
            <td style="text-align:center;font-size:12px;color:${pt > 0 ? 'var(--warn)' : 'var(--text2)'}">${pt}</td>
            <td><div style="display:flex;gap:5px">
              <button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();editProj(${p.id})">Edit</button>
              <button class="btn-del" onclick="event.stopPropagation();deleteProj(${p.id})">✕</button>
            </div></td>
          </tr>`;
    })
    .join('');
}

/* ── PROJECTS: DETAIL ── */
function openDetail(id) {
  const p = projects.find((p) => p.id === id);
  if (!p) return;
  if (!document.getElementById('view-projects').classList.contains('active')) {
    sv('projects', document.getElementById('sb-proj-btn'));
  }
  document.getElementById('projListView').style.display = 'none';
  document.getElementById('projDetailView').style.display = 'flex';
  // PRIMARY FIX (087dba92): Set _activeProjTab BEFORE renderDetail() so _getProjTabHTML()
  // generates the correct active button. Previously this was assigned AFTER renderDetail(),
  // causing the tab bar to render with 0 active buttons when _activeProjTab held a stale/invalid id.
  // GUARD FIX (c-da3b6657 rev): Capture previous project id BEFORE overwriting so the guard
  // below can distinguish "opening a different project" from "session-restore pre-set same project".
  const _prevProjId = window._activeProjId;
  window._activeProjId = id;
  const _dfltTab = sget('ch_defaultProjTab', 'dashboard');
  if (_dfltTab === 'last') {
    // FIX (c-da3b6657): Always read the per-project localStorage key so each project
    // restores ITS OWN last-used tab. The old guard (!_activeProjTab || invalid) let a
    // stale global value from a previous project carry forward into the new project.
    // GUARD REFINEMENT: If _activeProjTab is already validly set AND _prevProjId === id
    // (caller pre-set it for this same project, e.g. session-restore), preserve it.
    // Otherwise (different project or no valid pre-set) read the per-project key.
    const _validTabIds = new Set(PROJ_TABS_DEFAULT.map((t) => t.id));
    if (!window._activeProjTab || !_validTabIds.has(window._activeProjTab) || _prevProjId !== id) {
      const _persisted = localStorage.getItem('ch_lastProjTab_' + id);
      const _resPersisted = projTabResolve(_persisted);
      if (_resPersisted.sub) localStorage.setItem(_projSubKey(id, _resPersisted.tab), _resPersisted.sub);
      window._activeProjTab = _persisted && _validTabIds.has(_resPersisted.tab) ? _resPersisted.tab : 'dashboard';
    }
  } else {
    window._activeProjTab = _dfltTab;
  }
  renderDetail(p); // renderDetail also activates the current tab pane
  document.querySelectorAll('.spfi').forEach((c) => c.classList.remove('active'));
  document.querySelectorAll(`.spfi[data-pid="${id}"]`).forEach((c) => c.classList.add('active'));
  document.querySelector('.ptab.active')?.scrollTo({ top: 0, behavior: 'smooth' });
  saveProjSession();
  chViewChanged();
}

function renderDetail(p) {
  const SC = {
    active: 'ps-active',
    planning: 'ps-planning',
    complete: 'ps-complete',
    onhold: 'ps-onhold',
  };
  const SL = {
    active: 'Active',
    planning: 'Planning',
    complete: 'Complete',
    onhold: 'On Hold',
  };
  const pt = tasks.filter((t) => t.projId === p.id);
  const openTasks = pt.filter((t) => !t.done).length;
  const tasksHTML = pt.length
    ? pt
        .map(
          (t) => `<div class="task-item">
            <div class="tcb${t.done ? ' done' : ''}" onclick="toggleTask(${t.id});renderDetail(projects.find(x=>x.id===${p.id}))">${t.done ? '<span style="color: #000000;font-size:9px">✓</span>' : ''}</div>
            <div class="t-body"><div class="t-text${t.done ? ' struck' : ''}">${t.text}${t.pri === 'high' ? ' <span style="color:var(--danger);font-size:10px">● HIGH</span>' : ''}</div></div>
            <div class="t-due">${t.due}</div>
            <button class="btn btn-ghost btn-sm" style="padding:2px 7px;font-size:10px;flex-shrink:0" onclick="openTaskEdit(${t.id},${p.id})" title="Edit task">✏️</button>
            <button class="btn-del" onclick="removeTask(${t.id});renderDetail(projects.find(x=>x.id===${p.id}))">✕</button>
          </div>`,
        )
        .join('')
    : '<div style="font-size:13px;color:var(--text2)">No tasks yet</div>';

  const tagsHTML = (p.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map(
      (t) =>
        `<span style="font-size:11px;padding:2px 8px;border-radius:8px;background:var(--s4);border:1px solid var(--border2);color:var(--text2);margin:2px 2px 0 0;display:inline-block">${t}</span>`,
    )
    .join('');

  document.getElementById('projDetailContent').innerHTML = `
          <div class="pd-hero" style="display:none">
            <div class="pd-hero-top">
              <div style="flex:1;min-width:0">
                <div style="margin-bottom:8px">
                  <span class="p-status ${SC[p.status] || 'ps-planning'}">● ${SL[p.status] || p.status}</span>
                  ${p.priority === 'high' ? '<span style="font-size:10px;color:var(--danger);font-weight:700;margin-left:8px">● HIGH PRIORITY</span>' : ''}
                </div>
                <div class="pd-name">${p.name}</div>
                <div class="pd-client">${p.client || ''}${p.addr ? ' · ' + p.addr : ''}</div>
                ${tagsHTML ? `<div style="margin-top:8px">${tagsHTML}</div>` : ''}
              </div>
              <div style="display:flex;gap:8px;flex-shrink:0;align-items:flex-start;margin-top:4px">
                <button class="btn btn-ghost btn-sm" onclick="editProj(${p.id})">✏️ Edit</button>
                <button class="btn-del" onclick="deleteProj(${p.id})">🗑 Delete</button>
              </div>
            </div>
            <div class="pd-prog-row">
              <span style="font-size:12px;color:var(--text2);min-width:70px">Progress</span>
              <div class="pd-prog-bar"><div class="pd-prog-fill" id="hpf" style="width:${projectProgress(p)}%"></div></div>
              <input class="pd-prog-input" type="number" min="0" max="100" value="${projectProgress(p)}" oninput="updateProg(${p.id},this.value)">
              <span style="font-size:11px;color:var(--text2)">%</span>
              ${p.phase ? `<span style="font-size:11px;color:var(--text2);margin-left:6px">· ${p.phase}</span>` : ''}
            </div>
            <div class="pd-info-grid">
              <div class="pd-cell"><div class="pd-cell-lbl">Project Manager</div><div class="pd-cell-val">${p.pm || '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Field Tech</div><div class="pd-cell-val">${p.tech || '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Building Type</div><div class="pd-cell-val">${p.type || '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Square Feet</div><div class="pd-cell-val" id="pd-sqft-cell-${p.id}">${p.sqft ? Number(p.sqft).toLocaleString() + ' sf' : '—'}</div></div>
              ${String(p.sa == null ? '' : p.sa).trim() ? `<div class="pd-cell"><div class="pd-cell-lbl">Service Agreement #</div><div class="pd-cell-val mono">${_escHtml(p.sa)}</div></div>` : ''}
              <div class="pd-cell"><div class="pd-cell-lbl">Contract Value</div><div class="pd-cell-val mono">${p.contract ? '$' + Number(p.contract).toLocaleString() : '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Est. Savings/yr</div><div class="pd-cell-val mono">${p.savings && projHasContract(p.id) ? '$' + Number(p.savings).toLocaleString() : '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Start Date</div><div class="pd-cell-val">${p.start ? _parseISO(p.start).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Target End</div><div class="pd-cell-val">${p.end ? _parseISO(p.end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Contacts</div><div class="pd-cell-val">${p.contacts && p.contacts.length ? p.contacts.length + ' contact' + (p.contacts.length !== 1 ? 's' : '') : '—'}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Open Tasks</div><div class="pd-cell-val" style="color:${openTasks > 0 ? 'var(--warn)' : 'inherit'}">${openTasks}</div></div>
              <div class="pd-cell"><div class="pd-cell-lbl">Baseline Comparison</div><div class="pd-cell-val">${p.baselineComparison === 'normalized' ? 'Normalized' : 'Actual'}</div></div>
            </div>
          </div>
          <!-- Project-level panel content (shown when project-level buttons clicked) -->
          <div id="pd-proj-panel-content-${p.id}" style="display:none;border:1px solid var(--border);border-radius:var(--r);margin-bottom:8px;overflow-y:auto"></div>
          <div class="card" id="pd-tabs-card-${p.id}" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden">
            <div id="ptab-dashboard" class="ptab${window._activeProjTab === 'dashboard' || !window._activeProjTab ? ' active' : ''}" style="padding:0;overflow-y:auto;overflow-x:hidden">
              ${_projSubbarHTML(p.id, 'dashboard')}
              <div id="ptab-sub-overview" class="ptab-sub${_projSubOn(p.id, 'dashboard', 'overview')}">
              <div id="dash-hdr-${p.id}"></div>
              <div style="padding:16px">
                <div id="dash-perf-${p.id}" style="min-width:0;margin-bottom:16px"><div style="text-align:center;color:var(--text3);padding:40px">Loading...</div></div>
                <div class="dash-grid">
                  <div id="dash-cal-${p.id}" style="display:contents">
                    <div id="dash-cal-inner-${p.id}"><div style="text-align:center;color:var(--text3);padding:40px">Loading...</div></div>
                    <!-- Matt 2026-12-01: the summary cards run full width above; calendar, Notes and Tasks sit in one row below them -->
                    <div class="card">
                      <div class="card-hdr"><span class="card-title">📝 Notes</span></div>
                      <div style="padding:12px">
                        <textarea class="fta" style="min-height:120px;width:100%" id="proj-notes-ta-dash-${p.id}" oninput="autoSaveNotes(${p.id},this.value)">${p.notes || ''}</textarea>
                      </div>
                    </div>
                    <div class="card">
                      <div class="card-hdr" style="justify-content:space-between">
                        <span class="card-title">✅ Tasks</span>
                        <button class="btn btn-em btn-sm" onclick="document.getElementById('mt-proj').value=${p.id};openTaskModal()">+ Add Task</button>
                      </div>
                      <div id="dash-tasks-list-${p.id}" style="padding:12px">${tasksHTML}</div>
                    </div>
                  </div>
                </div>
              </div>
              </div>
              <div id="ptab-contacts" class="ptab-sub${_projSubOn(p.id, 'dashboard', 'contacts')}" style="padding:16px">
                ${p.contacts && p.contacts.length
                  ? `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
                  <div style="font-size:12px;color:var(--text2)">${p.contacts.length} contact${p.contacts.length !== 1 ? 's' : ''}</div>
                  <button class="btn btn-em btn-sm" onclick="editProj(${p.id})" title="Edit the project details and contacts">✏️ Edit Contacts</button>
                </div>`
                  : ''}
                ${buildContactsDetailHTML(p.contacts || [], p.id)}
              </div>
              <div id="ptab-hours" class="ptab-sub${_projSubOn(p.id, 'dashboard', 'hours')}" style="padding:0">
                <div id="ptab-hours-body-${p.id}">
                  <div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">Loading hours data...</div>
                </div>
              </div>
              <div id="ptab-docs" class="ptab-sub${_projSubOn(p.id, 'dashboard', 'docs')}" style="padding:16px">
                <div style="display:flex;gap:4px;margin-bottom:14px;border-bottom:1px solid var(--border);padding-bottom:10px" id="docsSubTabs">
                  <button class="ptpill" data-dsub="contracts" onclick="renderDocsSubTab('contracts',${p.id})">📋 Contracts</button>
                  <button class="ptpill sel" data-dsub="meetings" onclick="renderDocsSubTab('meetings',${p.id})">📋 Meetings</button>
                  <button class="ptpill" data-dsub="approved" onclick="renderDocsSubTab('approved',${p.id})">✅ Approved Changes</button>
                  <button class="ptpill" data-dsub="files" onclick="renderDocsSubTab('files',${p.id})">📁 Files</button>
                  <button class="ptpill" data-dsub="presented" onclick="renderDocsSubTab('presented',${p.id})">🧾 Presented Reports</button>
                </div>
                <div id="ptab-docs-body-${p.id}"></div>
              </div>
            </div>
            <div id="ptab-notes" class="ptab" style="padding:16px">
              <div style="font-size:12px;font-weight:600;color:var(--text2);margin-bottom:8px">Notes / Description</div>
              <textarea class="fta" style="min-height:150px;width:100%" id="proj-notes-ta" oninput="autoSaveNotes(${p.id})">${p.notes || ''}</textarea>
            </div>
            <div id="ptab-tasks" class="ptab" style="padding:16px">
              <div style="display:flex;justify-content:flex-end;margin-bottom:10px">
                <button class="btn btn-em btn-sm" onclick="document.getElementById('mt-proj').value=${p.id};openTaskModal()">+ Add Task</button>
              </div>
              <div id="ptab-tasks-list">${tasksHTML}</div>
            </div>
            <div id="ptab-utility" class="ptab" style="padding:0">
              <!-- Full Utility Data layout embedded, scoped to this project -->
              <!-- .ptab.active is now a flex column, so .ud-layout's flex:1 works without
                   a viewport-based min-height fallback. -->
              <div class="ud-layout" id="projUdLayout-${p.id}" style="border-top:1px solid var(--border);flex:1;min-height:0">
                <!-- Left: buildings nav -->
                <div class="ud-nav" style="max-width:240px">
                  <div style="padding:8px 14px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;position:relative">
                    <span style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:var(--text3)">Buildings</span>
                    <div style="display:flex;gap:4px;align-items:center">
                      <button class="btn btn-ghost btn-sm" style="font-size:10px;padding:2px 7px" onclick="toggleSavedBillsPanel(${JSON.stringify(p.id)})" id="saved-bills-btn-${p.id}" title="View saved PDF bills">🗄️ Bills</button>
                    </div>
                    <!-- Saved Bills dropdown panel — hidden by default. Uses position:fixed so it
                         ESCAPES the 240px Buildings rail's overflow:hidden (which previously clipped
                         the 760px-wide bills table and its per-bill ✕ delete buttons). toggleSavedBillsPanel
                         positions it under the Bills button and sizes it to fit the viewport. (fix 2026-06-05) -->
                    <div id="ptab-savedbills-panel-${p.id}" style="display:none;position:fixed;z-index:200;width:820px;max-width:calc(100vw - 32px);background:var(--s1);border:1px solid var(--border);box-shadow:0 8px 28px rgba(0,0,0,.4);max-height:70vh;overflow-y:auto;overflow-x:auto">
                      <div style="padding:10px 14px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">
                        <span style="font-size:12px;font-weight:700;color:var(--text)">Saved Bills</span>
                        <button class="btn btn-ghost btn-sm" style="font-size:10px;padding:1px 6px" onclick="toggleSavedBillsPanel(${JSON.stringify(p.id)})" title="Close">✕</button>
                      </div>
                      <div id="ptab-savedbills-body-${p.id}" style="padding:12px 14px">
                        <div style="text-align:center;color:var(--text3);padding:20px">Loading saved bills…</div>
                      </div>
                    </div>
                  </div>
                  <div id="proj-ud-bldg-nav-${p.id}" style="flex:1;overflow-y:auto"></div>
                </div>
                <!-- Right: meter detail -->
                <div class="ud-detail-col">
                  <div class="ud-collapse-tab" onclick="toggleUdNav('projUdLayout-${p.id}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleUdNav('projUdLayout-${p.id}')}" role="button" tabindex="0" title="Hide buildings" aria-label="Hide buildings">◀</div>
                  <div id="proj-ud-detail-hdr-${p.id}" style="display:none;flex-shrink:0;padding:10px 16px;border-bottom:1px solid var(--border);background:var(--s1);align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
                    <div>
                      <div id="proj-ud-hdr-title-${p.id}" style="font-size:15px;font-weight:700"></div>
                      <div id="proj-ud-hdr-sub-${p.id}" style="font-size:11px;color:var(--text2);margin-top:2px"></div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      <button class="btn btn-ghost btn-sm" onclick="toggleProjUDPanel('${p.id}','baseline')">📊 Baseline Data</button>
                      <button class="btn btn-ghost btn-sm" onclick="toggleProjUDPanel('${p.id}','savproj')">📈 Savings Projection</button>
                      <button class="btn btn-ghost btn-sm" onclick="toggleProjUDPanel('${p.id}','perf')">💡 Building Performance</button>
                      <button class="btn btn-ghost btn-sm" onclick="toggleProjUDPanel('${p.id}','scorecard')" title="Building summary for board presentations">📋 Scorecard</button>
                      <button class="btn btn-ghost btn-sm" onclick="openBldgModalForProj(${p.id}, projUDSelBldg['${p.id}'])">✏️ Edit Building</button>
                      <button class="btn btn-ghost btn-sm" onclick="openExportModal('building','${p.id}')" title="Export utility bill data to JSON or CSV">📤 Export Data</button>
                      <button class="btn btn-em btn-sm" onclick="projUDOpenMeterModal('${p.id}')">+ Add Meter</button>
                    </div>
                  </div>
                  <!-- Must mirror the standalone Utility Data body layout: display:flex +
                       flex-direction:column + min-height:0 + min-width:0 so the inner
                       #maMeterWorkspace → .ma-pane → .bills-scroll-body flex chain has an
                       anchored ceiling. Without display:flex here, maMeterWorkspace's
                       flex:1 + min-height:0 collapsed the bills body to zero height,
                       leaving the user with headers + flag banner but no visible rows. -->
                  <div id="proj-ud-body-${p.id}" style="flex:1 1 0;display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden">
                    <div class="ud-empty"><div class="ud-empty-ico">🏢</div><div>Select a building to view meters</div></div>
                  </div>
                </div>
              </div>
            </div>
            <div id="ptab-savedbills" class="ptab" style="padding:16px;overflow-y:auto">
              <!-- Merged into Utility Data tab (fix 35571527) — kept for backward compat -->
              <div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">Saved Bills have moved to the ⚡ Utility Data tab.</div>
            </div>
            <div id="ptab-eq-matrix" class="ptab" style="padding:0">
              ${_projSubbarHTML(p.id, 'eq-matrix')}
              <div id="ptab-sub-matrix" class="ptab-sub${_projSubOn(p.id, 'eq-matrix', 'matrix')}"><div id="em-proj-wrap"></div></div>
              <div id="ptab-facility-audit" class="ptab-sub${_projSubOn(p.id, 'eq-matrix', 'facility-audit')}" style="padding:0">
                <div id="ptab-facility-audit-body-${p.id}"></div>
              </div>
              <div id="ptab-setpoints" class="ptab-sub${_projSubOn(p.id, 'eq-matrix', 'setpoints')}" style="padding:16px">
                <div id="ptab-setpoints-body-${p.id}">
                  <div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">Loading set points…</div>
                </div>
              </div>
              <div id="ptab-bas-trends" class="ptab-sub${_projSubOn(p.id, 'eq-matrix', 'bas-trends')}" style="padding:0">
                <div id="ptab-bas-trends-body-${p.id}"></div>
              </div>
              <div id="ptab-bas-alarms" class="ptab-sub${_projSubOn(p.id, 'eq-matrix', 'bas-alarms')}" style="padding:0">
                <div id="ptab-bas-alarms-body-${p.id}" style="flex:1;overflow-y:auto;min-height:0;"></div>
              </div>
            </div>
            <div id="ptab-cost-estimate" class="ptab" style="padding:0;overflow:hidden">
              ${_projSubbarHTML(p.id, 'cost-estimate')}
              <div id="ptab-sub-estimate" class="ptab-sub${_projSubOn(p.id, 'cost-estimate', 'estimate')}">
                <div id="ptab-cost-estimate-body-${p.id}" style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden">
                  <div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">Loading cost estimate...</div>
                </div>
              </div>
              <div id="ptab-budget" class="ptab-sub${_projSubOn(p.id, 'cost-estimate', 'budget')}" style="padding:0">
                <div id="ptab-budget-body-${p.id}">
                  <div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">Loading budget data...</div>
                </div>
              </div>
            </div>
            <div id="ptab-hvacload" class="ptab" style="padding:0;overflow-y:auto">
              <div id="hvl-container-${p.id}" style="display:flex;flex-direction:column;height:100%;min-height:0">
                <div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">Loading HVAC load data...</div>
              </div>
            </div>
            <div id="ptab-energygfx" class="ptab" style="padding:16px;overflow-y:auto">
              <div class="card" style="margin-bottom:16px">
                <div class="card-hdr" style="justify-content:space-between">
                  <span class="card-title">📈 Energy Graphics — Baseline vs Performance</span>
                  <div style="display:flex;gap:8px">
                    <button class="btn btn-ghost btn-sm" onclick="egfxExport(${p.id})">⬇ Export</button>
                    <button class="btn btn-ghost btn-sm" onclick="openReportModalV2(${p.id})">📄 Generate Report</button>
                    <button class="btn btn-em btn-sm" onclick="egfxRefresh(${p.id})">🔄 Refresh</button>
                  </div>
                </div>
                <div style="padding:16px">
                  <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:16px">
                    <div class="card" style="padding:14px;text-align:center">
                      <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px" title="Baseline Site Energy Use Intensity: yearly energy use per square foot, in kBtu">Baseline Site EUI</div>
                      <div id="egfx-blEui-${p.id}" style="font-size:28px;font-weight:800;font-family:var(--mono);color:var(--accent);margin:6px 0">—</div>
                      <div style="font-size:11px;color:var(--text2)">kBtu/ft²</div>
                    </div>
                    <div class="card" style="padding:14px;text-align:center">
                      <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px" title="Rolling 12-Month Site Energy Use Intensity: yearly energy use per square foot, in kBtu">Rolling 12-Month Site EUI</div>
                      <div id="egfx-curEui-${p.id}" style="font-size:28px;font-weight:800;font-family:var(--mono);color:var(--em);margin:6px 0">—</div>
                      <div id="egfx-curEuiSub-${p.id}" style="font-size:11px;color:var(--text2)">kBtu/ft²</div>
                    </div>
                    <div class="card" style="padding:14px;text-align:center">
                      <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Est. ENERGY STAR Score</div>
                      <div id="egfx-estarScore-${p.id}" style="font-size:28px;font-weight:800;font-family:var(--mono);color:var(--text3);margin:6px 0">—</div>
                      <div id="egfx-estarScoreSub-${p.id}" style="font-size:11px;color:var(--text3)">source Energy Use Intensity estimate</div>
                    </div>
                    <div class="card" style="padding:14px;text-align:center">
                      <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Projected Savings</div>
                      <div id="egfx-projSav-${p.id}" style="font-size:28px;font-weight:800;font-family:var(--mono);color:var(--accent);margin:6px 0">—</div>
                      <div id="egfx-projSavSub-${p.id}" style="font-size:11px;color:var(--text2)">annual target</div>
                    </div>
                    <div class="card" style="padding:14px;text-align:center">
                      <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Current Savings</div>
                      <div id="egfx-curSav-${p.id}" style="font-size:28px;font-weight:800;font-family:var(--mono);color:var(--green);margin:6px 0">—</div>
                      <div id="egfx-curSavSub-${p.id}" style="font-size:11px;color:var(--text2)">actual to date</div>
                    </div>
                  </div>
                  <div id="egfx-commodity-savings-${p.id}" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:16px"></div>
                  <div id="egfx-pre-pollcalc-${p.id}" style="margin-bottom:0"></div>
                  <!-- Pollution Credit Calculator collapsible section -->
                  <div id="egfx-pollcalc-wrap-${p.id}" style="margin-bottom:16px">
                    <div onclick="egfxTogglePollCalc(${p.id})" style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:var(--s1);border-radius:8px;cursor:pointer;border:1px solid var(--border)">
                      <span style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2)">Pollution Credit Calculator</span>
                      <span id="egfx-pollcalc-chev-${p.id}" style="font-size:10px;color:var(--text3)">▶</span>
                    </div>
                    <div id="egfx-pollcalc-body-${p.id}" style="display:none;padding:20px 16px 16px 16px;background:var(--s1);border:1px solid var(--border);border-top:none;border-radius:0 0 8px 8px">
                      <div id="egfx-pollcalc-content-${p.id}" style="font-size:13px;line-height:2;text-align:center;color:var(--text)">
                        <span style="color:var(--text3)">Refresh energy graphics to calculate pollution credits.</span>
                      </div>
                    </div>
                  </div>
                  <!-- Performance Verification collapsible section -->
                  <div id="egfx-perfverify-wrap-${p.id}" style="margin-bottom:16px">
                    <div onclick="egfxTogglePerfVerify(${p.id})" style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:var(--s1);border-radius:8px;cursor:pointer;border:1px solid var(--border)">
                      <span style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text2)">Performance Verification</span>
                      <span id="egfx-perfverify-chev-${p.id}" style="font-size:10px;color:var(--text3)">&#9654;</span>
                    </div>
                    <div id="egfx-perfverify-body-${p.id}" style="display:none;padding:20px 16px 16px;background:var(--s1);border:1px solid var(--border);border-top:none;border-radius:0 0 8px 8px">
                      <div id="egfx-perfverify-content-${p.id}" style="font-size:13px;color:var(--text)">
                        <span style="color:var(--text3)">Expand to load performance verification data.</span>
                      </div>
                    </div>
                  </div>
                  <div id="egfx-eui-detail-${p.id}" style="display:flex;gap:16px;margin-bottom:16px;font-size:11px;color:var(--text2)"></div>
                  <div id="egfx-charts-${p.id}">
                    <div style="font-size:13px;color:var(--text3);text-align:center;padding:40px">Add utility data to buildings to see energy graphics. Baseline and year-over-year kWh, kW, and gas consumption will appear here.</div>
                  </div>
                </div>
              </div>
            </div>
            <div id="ptab-district" class="ptab" style="padding:16px">
              <div id="ptab-district-inner-${p.id}" style="padding:16px">
                <div style="font-size:12px;color:var(--text2);margin-bottom:12px">Check that each school event has a matching BAS schedule. Events that need a WebCTRL schedule change are listed first. The full event feed is below.</div>
                <div id="pcal-top-${p.id}"></div>
                <div id="sact-panel-${p.id}"></div>
                <div id="pcal-panel-${p.id}"></div>
                <div id="space-panel-${p.id}"></div>
                <div id="bas-panel-${p.id}"></div>
                <div class="card" style="margin-bottom:16px">
                  <div class="card-hdr" style="justify-content:space-between">
                    <span class="card-title">🗓️ Manual calendar events<span style="display:block;font-size:11px;font-weight:400;color:var(--text2)">Only for events that are not in the feed</span></span>
                    <div style="display:flex;gap:8px">
                      <button class="btn btn-ghost btn-sm" onclick="distCalAddRow(${p.id})">+ Add Event</button>
                      <button id="distcal-delall-${p.id}" class="btn btn-ghost btn-sm" style="color:var(--red);border-color:rgba(244,63,94,.35)${(p.districtCalendar || []).length ? '' : ';display:none'}" onclick="distCalDeleteAll(${p.id})">🗑 Delete All</button>
                      <button class="btn btn-em btn-sm" onclick="distCalShowImport(${p.id})">📥 Import Calendar</button>
                    </div>
                  </div>
                  <div style="padding:16px">
                    <div id="distcal-import-${p.id}" style="display:none;margin-bottom:16px">
                      <div style="display:flex;gap:4px;margin-bottom:10px">
                        <button class="ptpill sel" onclick="distCalImportTab(${p.id},'url',this)">🔗 URL</button>
                        <button class="ptpill" onclick="distCalImportTab(${p.id},'pdf',this)">📄 PDF Upload</button>
                        <button class="ptpill" onclick="distCalImportTab(${p.id},'text',this)">📋 Paste Text</button>
                      </div>
                      <div id="distcal-import-url-${p.id}">
                        <div style="display:flex;gap:8px;margin-bottom:8px">
                          <input class="fi" id="distcal-url-${p.id}" placeholder="https://...calendar.pdf" style="flex:1">
                          <button class="btn btn-em btn-sm" onclick="distCalLoadURL(${p.id})">Load</button>
                        </div>
                        <div style="font-size:11px;color:var(--text3)">Paste a direct link to the PDF calendar. If the link does not load, use PDF Upload instead.</div>
                      </div>
                      <div id="distcal-import-pdf-${p.id}" style="display:none">
                        <div style="border:2px dashed var(--border2);border-radius:8px;padding:20px;text-align:center;cursor:pointer;margin-bottom:8px"
                             onclick="document.getElementById('distcal-file-${p.id}').click()"
                             ondragover="event.preventDefault();this.style.borderColor='var(--accent)'"
                             ondragleave="this.style.borderColor='var(--border2)'"
                             ondrop="distCalDropFile(event,${p.id})">
                          <div style="font-size:24px;margin-bottom:4px">📅</div>
                          <div style="font-size:12px;font-weight:600">Drop PDF here or click to browse</div>
                          <input type="file" id="distcal-file-${p.id}" accept=".pdf" style="display:none" onchange="distCalFileChosen(event,${p.id})">
                        </div>
                      </div>
                      <div id="distcal-import-text-${p.id}" style="display:none">
                        <textarea class="fta" id="distcal-text-${p.id}" style="min-height:120px" placeholder="Paste calendar text here — holidays, breaks, early release days, first/last day of school..."></textarea>
                        <div style="display:flex;gap:8px;margin-top:8px">
                          <button class="btn btn-em btn-sm" onclick="distCalRunParse(${p.id})">Extract Events</button>
                        </div>
                      </div>
                      <div id="distcal-import-status-${p.id}" style="display:none;margin-top:8px;font-size:12px;color:var(--text2)"></div>
                      <div style="margin-top:8px;text-align:right"><button class="btn btn-ghost btn-sm" onclick="document.getElementById('distcal-import-${p.id}').style.display='none'">Cancel</button></div>
                    </div>
                    <div id="distcal-table-${p.id}"></div>
                  </div>
                </div>
              </div>
            </div>
            <div id="ptab-savings" class="ptab" style="padding:16px;overflow-y:auto">
              <div style="text-align:center;color:var(--text3);padding:40px;font-size:13px">Loading savings data...</div>
            </div>
            <div id="ptab-settings" class="ptab" style="padding:16px;overflow-y:auto">
              <div style="display:flex;flex-wrap:wrap;gap:16px">
              <div class="card" style="max-width:560px;flex:1;min-width:280px">
                <div class="card-hdr"><span class="card-title">⚡ Commodity Types</span></div>
                <div style="padding:14px">
                  <div style="font-size:12px;color:var(--text2);margin-bottom:14px">
                    <strong>Show</strong> — whether meters appear in Utility Data and Baseline tables.<br>
                    <strong>Include in Calculations</strong> — whether the commodity is used in baseline, savings, and performance math.
                  </div>
                  <div id="ptab-settings-commodities-${p.id}">
                    <div style="display:grid;grid-template-columns:1fr auto auto;gap:6px 16px;align-items:center;font-size:13px">
                      <div style="font-weight:600;font-size:11px;color:var(--text3);text-transform:uppercase">Commodity</div>
                      <div style="font-weight:600;font-size:11px;color:var(--text3);text-transform:uppercase;text-align:center">Show</div>
                      <div style="font-weight:600;font-size:11px;color:var(--text3);text-transform:uppercase;text-align:center">Calculations</div>
                      ${ALL_COMMODITIES.map((c) => {
                        const shown = !Array.isArray(p.shownCommodities) || p.shownCommodities.includes(c);
                        const calc = !Array.isArray(p.calcCommodities) || p.calcCommodities.includes(c);
                        return `<div>${c}</div>
                          <div style="text-align:center"><input type="checkbox" ${shown ? 'checked' : ''} onchange="toggleProjCommodityShown(${p.id},'${c}',this.checked)" style="width:16px;height:16px;cursor:pointer"></div>
                          <div style="text-align:center"><input type="checkbox" ${calc ? 'checked' : ''} onchange="toggleProjCommodityCalc(${p.id},'${c}',this.checked)" style="width:16px;height:16px;cursor:pointer"></div>`;
                      }).join('')}
                    </div>
                  </div>
                </div>
              </div>
              <div class="card" style="max-width:480px;flex:1;min-width:280px">
                <div class="card-hdr"><span class="card-title">💡 Performance Settings</span></div>
                <div style="padding:14px">
                  <div style="font-size:12px;color:var(--text2);margin-bottom:14px">
                    Default values applied to all buildings in this project. Buildings can override individually.
                  </div>
                  <div style="display:flex;flex-direction:column;gap:12px">
                    <label style="display:flex;flex-direction:column;gap:4px">
                      <span style="font-size:11px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Contract Type</span>
                      <select class="fi" id="ps-contractType-${p.id}" onchange="updateProjPerfSetting(${p.id},'contractType',this.value||undefined);renderDetail(projects.find((x)=>x.id===${p.id}))" style="width:100%;font-family:var(--mono)">
                        ${[
                          ['', 'Not set'],
                          ['sharedSavings', 'Shared savings (CSC share)'],
                          ['fixedProject', 'Fixed project (no shared savings)'],
                          ['none', 'No contract'],
                        ]
                          .map(
                            (o) =>
                              `<option value="${o[0]}"${(getProjectContract(p).type || '') === o[0] ? ' selected' : ''}>${o[1]}</option>`,
                          )
                          .join('')}
                      </select>
                    </label>
                    <label style="display:flex;flex-direction:column;gap:4px">
                      <span title="CSC share: the percent of the verified energy savings that CSC bills the client under a shared-savings contract. The client keeps the rest. Reports use it to split the billed savings into the CSC amount and the client amount. Enter 0 to 100. The field is on only when the contract type is Shared savings." style="font-size:11px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:.5px;cursor:help">CSC Share of Savings % (Shared savings only)</span>
                      <input class="fi" type="number" min="0" max="100" step="0.1" title="CSC share of the verified savings, in percent (0 to 100). Saves when you leave the field." value="${p.cscCompensation || 0}"${getProjectContract(p).type === 'sharedSavings' ? '' : ' disabled'} onchange="updateProjPerfSetting(${p.id},'cscCompensation',parseFloat(this.value)||0)" style="width:120px;font-family:var(--mono)">
                      ${getProjectContract(p).needsPct ? '<span style="font-size:11px;color:var(--text2)">Enter the CSC share. Reports and agreements stay blocked until you do.</span>' : ''}
                    </label>
                    <label style="display:flex;flex-direction:column;gap:4px">
                      <span style="font-size:11px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Contract Years</span>
                      <select class="fi" onchange="updateProjPerfSetting(${p.id},'contractYears',parseInt(this.value)||3)" style="width:120px;font-family:var(--mono)">
                        ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((y) => `<option value="${y}"${(p.contractYears || 3) === y ? ' selected' : ''}>${y} Year${y > 1 ? 's' : ''}</option>`).join('')}
                      </select>
                    </label>
                    <label style="display:flex;flex-direction:column;gap:4px">
                      <span style="font-size:11px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">Utility Escalation %/Yr</span>
                      <input class="fi" type="number" min="0" max="20" step="0.1" value="${p.escalation || 0}" onchange="updateProjPerfSetting(${p.id},'escalation',parseFloat(this.value)||0)" style="width:120px;font-family:var(--mono)">
                    </label>
                  </div>
                </div>
              </div>
              <div class="card" style="max-width:480px;flex:1;min-width:280px">
                <div class="card-hdr"><span class="card-title">📈 Energy Graphics</span></div>
                <div style="padding:14px">
                  <div style="font-size:12px;color:var(--text2);margin-bottom:14px">
                    Controls what data appears on the Energy Graphics tab.
                  </div>
                  <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
                    <input type="checkbox" ${p.showPreBaselineYears ? 'checked' : ''} onchange="updateProjPerfSetting(${p.id},'showPreBaselineYears',this.checked)" style="width:16px;height:16px;cursor:pointer">
                    <span style="font-size:12px;color:var(--text)">Show pre-baseline years in charts and tables</span>
                  </label>
                </div>
              </div>
              <div class="card" style="max-width:480px;flex:1;min-width:280px">
                <div class="card-hdr"><span class="card-title">📐 Default Display Units</span></div>
                <div style="padding:14px">
                  <div style="font-size:12px;color:var(--text2);margin-bottom:14px">
                    Default output units for all meters in this project. Meters can still override individually.
                  </div>
                  <div style="display:flex;flex-direction:column;gap:12px">
                    ${['Electric', 'Gas', 'Water', 'Propane']
                      .map((comm) => {
                        const reg = {
                          Electric: {
                            usage: ['kWh', 'MWh'],
                            demand: ['kW', 'MW'],
                          },
                          Gas: { usage: ['Therms', 'CCF', 'MCF', 'DTh'] },
                          Water: { usage: ['Gallons', 'kGal', 'CCF'] },
                          Propane: { usage: ['Gallons', 'Therms'] },
                        }[comm];
                        if (!reg) return '';
                        const cur = (p.defaultDisplayUnits || {})[comm] || '';
                        return `<label style="display:flex;flex-direction:column;gap:4px">
                        <span style="font-size:11px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:.5px">${comm} Usage Unit</span>
                        <select class="fi" style="width:140px;font-family:var(--mono)" onchange="updateProjPerfSetting(${p.id},'defaultDisplayUnits',Object.assign({},(projects.find(x=>x.id===${p.id})||{}).defaultDisplayUnits||{},{${comm}:this.value}))">
                          <option value=""${!cur ? ' selected' : ''}>Default</option>
                          ${reg.usage.map((u) => `<option value="${u}"${cur === u ? ' selected' : ''}>${unitLabel(u)}</option>`).join('')}
                        </select>
                      </label>`;
                      })
                      .join('')}
                  </div>
                </div>
              </div>
              </div>
            </div>
          </div>`;
  // Project info bar lives in header row 1 (#hdrProjBar), tabs in row 2 (#pdTabBar).
  document.getElementById('hdrProjBar').innerHTML = `
          <div class="pd-hero-compact" id="pd-hero-compact" style="display:flex">
            <button class="pd-back" onclick="backToList()" style="margin-bottom:0;margin-right:6px;flex-shrink:0">← Back</button>
            <span class="phc-info" id="phc-info-${p.id}">
            <span class="phc-name phc-first">${_escHtml(p.name)}</span>
            ${_saLabel(p.sa) ? `<span class="phc-item" title="Service Agreement Number"><span class="phc-val">${_saLabel(p.sa)}</span></span>` : ''}
            ${p.savings && projHasContract(p.id) ? `<span class="phc-item">Savings <span class="phc-val">$${Number(p.savings).toLocaleString()}/yr</span></span>` : ''}
            ${_phcDatesHtml(p)}
            <span class="phc-item" id="phc-baseline-${p.id}">Baseline <span class="phc-val">—</span></span>
            <span class="phc-item" id="phc-eui-${p.id}" title="Site Energy Use Intensity: yearly energy use per square foot, in kBtu">Site EUI <span class="phc-val">—</span></span>
            <span class="phc-item">Tasks <span class="phc-val" style="${openTasks > 0 ? 'color:var(--warn)' : ''}">${openTasks}</span></span>
            </span>
            <span class="phc-btns">
            <button class="btn btn-ghost btn-sm" style="padding:3px 5px;font-size:12px;flex-shrink:0" id="pd-proj-baseline-btn-${p.id}" onclick="toggleProjDetailPanel(${p.id},'baseline')" title="Open the project baseline: the 12 baseline months by month, summed over all meters. Click again to close.">Project Baseline</button>
            <button class="btn btn-ghost btn-sm" style="padding:3px 5px;font-size:12px;flex-shrink:0" id="pd-proj-savproj-btn-${p.id}" onclick="toggleProjDetailPanel(${p.id},'savproj')" title="Open the projected savings by month (from the Energy Savings measures) next to the baseline. Click again to close.">Projected Savings</button>
            <button class="btn btn-ghost btn-sm" style="padding:3px 5px;font-size:12px;flex-shrink:0" id="pd-proj-perf-btn-${p.id}" onclick="toggleProjDetailPanel(${p.id},'perf')" title="Open the project performance: current savings by month and by quarter for each building. Click again to close.">Project Performance</button>
            <button class="btn btn-ghost btn-sm" style="padding:3px 5px;font-size:12px" onclick="openProjModal();editProj(${p.id})" title="Edit the project details: name, client, dates, contract, contacts">Edit Project</button>
          </span>
          </div>`;
  _phcFullTitle(p.id);
  // Project tabs live in the header strip, not in the detail pane.
  document.getElementById('pdTabBar').innerHTML = _getProjTabHTML();
  _syncHeaderTabs();
  _initTabDrag();
  // Populate tabs after DOM is ready
  requestAnimationFrame(() => {
    initProjUDTab(p.id);
    initDashboardTab(p.id);
    _updateCompactHdrBaseline(p.id);
  });
  // renderDetail rebuilds every pane with only the dashboard pane active. Re-activate the
  // current tab here so every caller keeps the open tab (a rebuild after "Building added" blanked it).
  // The dashboard pane is built active; it only needs the call when a section other than Overview is current.
  const _rebuildTab = window._activeProjTab;
  if (
    window._activeProjId == p.id &&
    _rebuildTab &&
    (_rebuildTab !== 'dashboard' || projSubCurrent(p.id, 'dashboard') !== PROJ_SUBTABS.dashboard[0].id)
  ) {
    const _tabBtn = document.querySelector(`.pdt[data-tab="${window._activeProjTab}"]`);
    if (_tabBtn) sPTab(window._activeProjTab, _tabBtn);
  }
}

// Contract dates in the header (D09/D12/D15): both dates, one date with "From"/"Until", or "No contract dates set" (never "— → —").
function _phcDatesHtml(p) {
  const fmt = (d) => _parseISO(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  if (p.start && p.end)
    return `<span class="phc-item" title="Contract start and end dates"><span class="phc-val">${fmt(p.start)}</span> → <span class="phc-val">${fmt(p.end)}</span></span>`;
  if (p.start) return `<span class="phc-item" title="Contract start date. No end date is set (Edit Project)">From <span class="phc-val">${fmt(p.start)}</span></span>`;
  if (p.end) return `<span class="phc-item" title="Contract end date. No start date is set (Edit Project)">Until <span class="phc-val">${fmt(p.end)}</span></span>`;
  return `<span class="phc-item" title="No contract start or end date is set (Edit Project)">No contract dates</span>`;
}

// Service agreement number as shown in the header: always "SA# <number>", never "SA# SA<number>". Empty string when the project has none.
function _saLabel(sa) {
  const n = String(sa == null ? '' : sa).trim().replace(/^SA[\s#-]*/i, '');
  return n ? 'SA# ' + _escHtml(n) : '';
}

function _updateCompactHdrBaseline(projId) {
  // Baseline $, usage and Site EUI come from getProjectBaselineTotals (utility-data.js), the same call
  // the Energy Graphics Baseline Site EUI card makes.
  const bt = getProjectBaselineTotals(projId);
  const blCost = bt.cost;
  // Fallback (no baseline set on any meter yet): raw all-bills sum, labeled "Total Cost" instead of
  // "Baseline" below -- not an audited baseline reconciliation figure.
  let totalCost = 0,
    totalKwh = 0,
    totalTherms = 0,
    totalPropane = 0,
    billedSqft = 0, // floor area of the buildings that have bills (the "est." Site EUI divides by this, not the listed area)
    billedBldgs = 0;
  getBaselineEligibleBldgs(projId).forEach((b) => {
    let _hasBills = false;
    totalCost += getBuildingAllBillsCost(projId, b); // the one all-bills cost (app/utility-data.js); the Dashboard rows read it too
    (b.meters || []).forEach((m) => {
      if (isBaselineExcluded(projId, m.id)) return;
      if (!isCalcCommodity(projId, m.commodity)) return;
      (m.bills || []).forEach((bill) => {
        _hasBills = true;
        if (m.commodity === 'Gas') {
          totalTherms += resolveGasUsageTherms(bill);
        } else if (m.commodity === 'Propane') {
          totalPropane += parseFloat(bill.gallonsDelivered) || parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
        } else {
          totalKwh += parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
        }
      });
    });
    if (_hasBills) {
      billedSqft += parseInt(b.sqft || 0);
      billedBldgs++;
    }
  });
  const useCost = blCost > 0 ? blCost : totalCost;
  const label = blCost > 0 ? 'Baseline' : 'Total Cost';
  // Which months the figure covers (D02): the baseline months, or every bill when no baseline is set.
  const _MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const _ym = (ym) => _MONS[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(2, 4);
  const blPeriod = blCost > 0 && bt.firstYM ? _ym(bt.firstYM) + ' – ' + _ym(bt.lastYM) : '';
  const blTitle =
    blCost > 0
      ? 'Baseline cost of the baseline months' +
        (blPeriod ? ' (' + blPeriod + ')' : '') +
        ', all baseline meters. The Dashboard cards compare other months with it.'
      : 'Total cost of every bill on file (no baseline is set yet). It is not a baseline.';
  const eui =
    bt.eui > 0
      ? bt.eui.toFixed(1)
      : billedSqft > 0 && computeKBtu(totalKwh, totalTherms, totalPropane) > 0
        ? computePeriodEUI(computeKBtu(totalKwh, totalTherms, totalPropane), 12, billedSqft).toFixed(1)
        : '—';
  const blEl = document.getElementById('phc-baseline-' + projId);
  const euiEl = document.getElementById('phc-eui-' + projId);
  if (blEl) {
    blEl.title = blTitle;
    blEl.innerHTML =
      label +
      ' <span class="phc-val">' +
      (useCost > 0 ? '$' + Math.round(useCost).toLocaleString() : '—') +
      '</span>' +
      (blPeriod ? ' <span style="font-size:10px;color:var(--text3)">' + blPeriod + '</span>' : '') +
      (blCost > 0 ? '' : useCost > 0 ? ' <span style="font-size:10px;color:var(--text3)">all bills</span>' : '');
  }
  if (euiEl) {
    euiEl.title =
      bt.eui > 0
        ? 'Site Energy Use Intensity of the baseline: yearly energy use per square foot, in kBtu'
        : eui !== '—'
          ? 'Estimate with no baseline set: all bills on file counted as 12 months, over the area of the buildings that have bills (' + billedBldgs + ' of ' + getBaselineEligibleBldgs(projId).length + ' buildings, ' + billedSqft.toLocaleString() + ' sf). Not a measured EUI.'
          : 'Site Energy Use Intensity: needs a baseline or bills and building square feet';
    euiEl.innerHTML = 'Site EUI <span class="phc-val">' + eui + '</span>' + (bt.eui > 0 || eui === '—' ? '' : ' <span style="font-size:10px;color:var(--text3)">est.</span>');
  }
  _phcFullTitle(projId);
  // Progress is computed at render time (projectProgress), never saved on load.
}

function _dashGetBaselineBills(m) {
  // Return only bills selected as baseline for this meter
  const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
  const bl = m.baseline || {};
  const blMonths = bl.months || [];
  if (!blMonths.length) return [];
  const incl = m.inclusive !== false;
  return bills.filter((b) => {
    const ym = billMonth(b, bills);
    return blMonths.includes(ym);
  });
}

function initDashboardTab(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const hdrWrap = document.getElementById('dash-hdr-' + projId);
  const perfWrap = document.getElementById('dash-perf-' + projId);
  if (!perfWrap) return;
  const bldgs = getUDBldgs(projId);
  const _eligBldgs = getIncludedBldgs(projId); // the one building list the Dashboard counts and sizes (no sqft test)
  const _bCounts = getProjectBuildingCounts(projId); // listed vs in baseline (app/utility-data.js, the one building count)
    // 2026-09-15 (SA-gate fix): the project-form "Est. Savings $/yr" target and the ECM
  // projected $ are savings dollars — hidden for a project with no Service Agreement.
  const _hasContract = projHasContract(projId);
  const estSavings = _hasContract ? parseFloat(p.savings) || 0 : 0;
  const useNormalized = p.baselineComparison === 'normalized';

  // Render header bar (like HVAC Load Est)
  if (hdrWrap) {
    const totalSqft = _eligBldgs.reduce((s, b) => s + parseInt(b.sqft || 0), 0);
    const _totalMeterCount = bldgs.reduce((s, b) => s + (b.meters || []).length, 0);
    const _inclMeters = (b) => (b.meters || []).filter((m) => !isBaselineExcluded(projId, m.id));
    const _blInclCount = bldgs.reduce((s, b) => s + _inclMeters(b).length, 0);
    const billCount = bldgs.reduce((s, b) => s + (b.meters || []).reduce((s2, m) => s2 + (m.bills || []).length, 0), 0);
    const blMeterCount = bldgs.reduce(
      (s, b) => s + _inclMeters(b).filter((m) => m.baseline && Object.keys(m.baseline.months || {}).length > 0).length,
      0,
    );
    hdrWrap.innerHTML = `<div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px;flex-wrap:wrap;flex-shrink:0">
            <span style="font-size:13px;font-weight:700;color:var(--text)">📊 Project Dashboard</span>
            <span style="font-size:11px;color:var(--text3)">
              <span title="${_bCounts.listed} building${_bCounts.listed !== 1 ? 's' : ''} in this project. ${_bCounts.withBaselineMeters} have a meter in the baseline; the rest have no meter or every meter left out of it.">${_bCounts.withBaselineMeters} building${_bCounts.withBaselineMeters !== 1 ? 's' : ''}${_bCounts.listed > _bCounts.withBaselineMeters ? ' in baseline (' + _bCounts.listed + ' listed)' : ''}</span>${totalSqft ? ' · ' + Number(totalSqft).toLocaleString() + ' sf' : ''} · ${_totalMeterCount} meter${_totalMeterCount !== 1 ? 's' : ''} · ${billCount} bill${billCount !== 1 ? 's' : ''}
            </span>
            ${_blInclCount === 0 ? '' : blMeterCount < _blInclCount ? '<span style="font-size:11px;color:var(--amber);font-weight:600">⚠ ' + blMeterCount + '/' + _blInclCount + ' baseline meters have baselines set</span>' : '<span style="font-size:11px;color:var(--green)">✓ All baseline meters have baselines</span>'}
          </div>`;
  }

  if (!bldgs.length || !bldgs.some((b) => (b.meters || []).some((m) => (m.bills || []).length > 0))) {
    const _noBldg = !bldgs.length;
    perfWrap.innerHTML =
      '<div class="card"><div style="padding:40px;text-align:center;color:var(--text3);font-size:13px">' +
      (_noBldg
        ? 'Add buildings and utility data to see performance summary.'
        : _bCounts.listed + ' building' + (_bCounts.listed !== 1 ? 's' : '') + ' in this project, but no bills yet. Add bills to see the performance summary.') +
      '<br><span style="font-size:11px">Use the <strong style="color:var(--accent)">Utility Data</strong> tab to get started.</span></div></div>';
    if (typeof renderDashCalendar === 'function') renderDashCalendar(projId); // the calendar panel must not stay on "Loading..."
    return;
  }

  let totalBl = 0,
    totalCur = 0;
  const projectedByQtr = [0, 0, 0, 0];
  let projectedAnnual = 0;
  const projectedByMo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // the project's projected savings per calendar month (sum of the buildings' measures)
  const actualByQtr = [0, 0, 0, 0];
  const actualQtrHasData = [false, false, false, false]; // a quarter with savings months shows $0.00, not a dash, when floored
  const qtrMissing = {};
  const qtrWeather = {}; // { 'YYYY-Qn': [ym] } months with no weather yet: the quarter shows words, not a dollar figure
  const cumSavByBldg = {}; // { bldgId: { ym: dollars } } for the cumulative total
  const qtrByYr = {}; // { year: { bldgId: { ym: dollars } } } collected by addBldgQuarters
  // Add one building's savings by quarter. As before, each METER contributes the quarters of its own
  // newest savings year (per meter, not per building). Meters are grouped by that year and each group
  // goes through the shared keeper, so a period presented to the client shows the presented figure
  // (computations/savings.js totalSavingsWithPresented).
  const addBldgQuarters = (projId, bldgId, meterByYMs) => {
    const byYr = {};
    meterByYMs.forEach((byYM) => {
      const nz = Object.keys(byYM)
        .filter((ym) => byYM[ym] !== 0)
        .sort();
      if (!nz.length) return;
      const yr = nz[nz.length - 1].slice(0, 4);
      const g = (byYr[yr] = byYr[yr] || {});
      Object.keys(byYM).forEach((ym) => {
        if (ym.startsWith(yr)) g[ym] = (g[ym] || 0) + byYM[ym];
      });
    });
    Object.keys(byYr).forEach((yr) => {
      const g = (qtrByYr[yr] = qtrByYr[yr] || {});
      const gb = (g[bldgId] = g[bldgId] || {});
      Object.keys(byYr[yr]).forEach((ym) => (gb[ym] = (gb[ym] || 0) + byYr[yr][ym]));
    });
  };
  // Once every building is collected, the quarters go through the keeper together, so a printed
  // portfolio total is honoured when the whole record is in scope.
  const finishQuarters = () => {
    // Only the headline quarter's year (nextQuarterToPresent), so a quarter never adds up across years.
    if (!headQtr) return;
    const yr = String(headQtr.year);
    if (!qtrByYr[yr]) return;
    for (let qi = 0; qi < 4; qi++) {
      const qYMs = [1, 2, 3].map((k) => yr + '-' + String(qi * 3 + k).padStart(2, '0'));
      const qr = billableSavingsWithPresented(projId, qYMs, qtrByYr[yr]);
      if (!Object.values(qtrByYr[yr]).some((o) => qYMs.some((y) => y in o))) continue;
      actualQtrHasData[qi] = true;
      actualByQtr[qi] = qr.total;
      measuredByQtr[qi] = qr.measured;
      Object.assign(qtrWeather, qr.weatherWaiting);
      Object.assign(qtrMissing, qr.missing); // { 'YYYY-Qn': [missing bill lines] } for the Waiting for bills chip
    }
  };
  let latestBillEnd = null;
  let latestSavYM = null; // full 'YYYY-MM' string of last month with savings data
  let earliestSavYM = null; // first month with savings: with latestSavYM it is the period Baseline $ and Current $ cover
  const headQtr = nextQuarterToPresent(projId); // null = no bills, so no headline quarter
  const measuredByQtr = [0, 0, 0, 0]; // the same quarters before the $0 floor, shown beside a floored $0
  // The table lists every building the project holds (an excluded one reads "Not in scope") but never the
  // Unmatched Bills bucket (isUnmatchedSentinelBldg, app/utility-data.js: the same test getIncludedBldgs uses).
  const _tblBldgs = bldgs.filter((b) => !isUnmatchedSentinelBldg(b));
  const _ymAdd = (ym, n) => {
    const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
    return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0');
  };
  const _MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const _ymShort = (ym) => _MON[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(2, 4); // 'Jan 26'
  const _ymLong = (ym) => _MON[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4); // 'Jan 2026'
  const bldgRows = _tblBldgs.map((b) => {
    const meters = b.meters || [];
    const alertMeterResults = []; // { meter, result }: each in-scope meter with its getMeterSavings result, read by the negative-month alert
    const sqft = parseInt(b.sqft || 0);
    let blCost = 0,
      curCost = 0,
      blKwh = 0,
      blTherms = 0,
      blPropane = 0,
      blPeriod = '',
      allCost = 0,
      allKwh = 0,
      allTherms = 0,
      allPropane = 0;
    let hasBaseline = false;
    let bldgSav = 0;
    const bldgSavByYM = {}; // current savings by month; totals go through billableSavingsWithPresented()
    const meterSavByYMs = []; // one byYM per meter, for the per-meter newest-year quarters
    const bldgMoBase = {}; // baseline cost per calendar month (0-11), summed over the baseline meters
    for (let i = 0; i < 12; i++) bldgMoBase[i] = 0;
    const bldgUseByYM = {}; // { 'YYYY-MM': { kwh, therms, gal } } billed use by bill month, for Current Site EUI
    const addUse = (m, mBills) =>
      mBills.forEach((bill) => {
        const ym = billMonth(bill, mBills);
        if (!ym) return;
        const u = (bldgUseByYM[ym] = bldgUseByYM[ym] || { kwh: 0, therms: 0, gal: 0 });
        if (m.commodity === 'Gas') u.therms += resolveGasUsageTherms(bill);
        else if (m.commodity === 'Propane')
          u.gal += parseFloat(bill.gallonsDelivered) || parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
        else u.kwh += parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
      });
    let meterIncl = 0,
      meterExcl = 0,
      meterTotal = meters.length;
    const meterDetails = meters.map((m) => {
      const incl = !isBaselineExcluded(projId, m.id);
      const hasBl = m.baseline && m.baseline.months && m.baseline.months.length >= 3;
      if (incl && hasBl) meterIncl++;
      else if (!incl) meterExcl++;
      return {
        name: m.name || m.commodity || '?',
        commodity: m.commodity,
        included: incl,
        hasBaseline: hasBl,
      };
    });

    if (useNormalized) {
      // Normalized path: use same calculation as Performance panel
      meters.forEach((m) => {
        if (isBaselineExcluded(projId, m.id)) return;
        if (!isCalcCommodity(projId, m.commodity)) return;
        const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
        const incl = m.inclusive !== false;
        if (bills.length) {
          const lastEnd = bills[bills.length - 1].end;
          if (lastEnd && (!latestBillEnd || lastEnd > latestBillEnd)) latestBillEnd = lastEnd;
        }
        const bl = m.baseline;
        if (!bl || !bl.months || bl.months.length < 3) return;
        hasBaseline = true;
        // Baseline period label — use baseline MONTHS, not raw bill dates,
        // because bill start dates can fall in the prior month (e.g., a bill
        // starting Dec 28 belongs to the Jan baseline month).
        if (!blPeriod && bl.months.length) {
          const sorted = bl.months.slice().sort();
          const first = sorted[0] + '-01',
            last = sorted[sorted.length - 1] + '-01';
          blPeriod =
            new Date(first + 'T12:00:00').toLocaleDateString('en-US', {
              month: 'short',
              year: '2-digit',
            }) +
            ' – ' +
            new Date(last + 'T12:00:00').toLocaleDateString('en-US', {
              month: 'short',
              year: '2-digit',
            });
        }
        // Normalized baseline cost per calendar month
        const blBills = _dashGetBaselineBills(m);
        const allRows = bills.length ? getNormRows(m, bills, incl, null) : [];
        const blRows = allRows.filter((r) => bl.months.includes(r.ym));
        const { elecByMo: eM, gasByMo: gM, propaneByMo: pM } = buildMoMap(m, blRows, bills, incl);
        // Full billed totalCost (2026-09-22), never the energy-only commodityCost.
        for (let mo = 0; mo < 12; mo++)
          bldgMoBase[mo] += (eM[mo]?.totalCost || 0) + (gM[mo]?.cost || 0) + (pM[mo]?.cost || 0);
        // Normalized actual savings per calendar month
        const savResult = getMeterSavings(m, bills, incl, projId, b.id);
        alertMeterResults.push({ meter: m, result: savResult });
        meterSavByYMs.push(savResult.byYM);
        Object.entries(savResult.byYM).forEach(([ym, v]) => {
          bldgSavByYM[ym] = (bldgSavByYM[ym] || 0) + v;
          if (v !== 0 && (latestSavYM === null || ym > latestSavYM)) latestSavYM = ym;
          if (v !== 0 && (earliestSavYM === null || ym < earliestSavYM)) earliestSavYM = ym;
        });
        // Usage for EUI: baseline months here; every billed month by bill month for Current Site EUI (trailing 12 below)
        addUse(m, bills);
        if (m.commodity === 'Gas') {
          blBills.forEach((bill) => {
            blTherms += resolveGasUsageTherms(bill);
          });
        } else if (m.commodity === 'Propane') {
          blBills.forEach((bill) => {
            blPropane += parseFloat(bill.gallonsDelivered) || parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
          });
        } else {
          blBills.forEach((bill) => {
            blKwh += parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
          });
        }
      });
      // Building total and the newest year's quarters: a period presented to the client uses the
      // presented figures (one keeper, computations/savings.js).
      const _savYMs = Object.keys(bldgSavByYM).sort();
      bldgSav = billableSavingsWithPresented(projId, _savYMs, { [b.id]: bldgSavByYM }).byBldg[b.id];
      cumSavByBldg[b.id] = bldgSavByYM;
      addBldgQuarters(projId, b.id, meterSavByYMs);
      blCost = Object.values(bldgMoBase).reduce((s, v) => s + v, 0);
      curCost = blCost - bldgSav;
    } else {
      // Actual path: existing raw totalCost comparison
      meters.forEach((m) => {
        if (isBaselineExcluded(projId, m.id)) return;
        if (!isCalcCommodity(projId, m.commodity)) return;
        const blBills = _dashGetBaselineBills(m);
        if (blBills.length) hasBaseline = true;
        // Single source of truth (2026-09-22): getMeterBaselineTotals wraps getNormRows +
        // buildMoMap so this table reconciles to the same whole-bill BILLED kWh/Therms/$ as the
        // header strip, Project Baseline panel, Energy Graphics card, and Baseline report —
        // never the energy-only commodityCost (kwhCost+kwCost+facKWCost, which drops customer
        // charge/tax), never a gas fallback-less therms read.
        const _blBills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
        const _blIncl = m.inclusive !== false;
        const blTot = getMeterBaselineTotals(m, _blBills, _blIncl);
        blCost += blTot.cost;
        if (m.commodity === 'Gas') blTherms += blTot.therms;
        else if (m.commodity === 'Propane') blPropane += blTot.gallons;
        else blKwh += blTot.kwh;
        const bills = (m.bills || []).slice().sort((a, c) => _parseISO(a.start) - _parseISO(c.start));
        if (bills.length) {
          const lastEnd = bills[bills.length - 1].end;
          if (lastEnd && (!latestBillEnd || lastEnd > latestBillEnd)) latestBillEnd = lastEnd;
        }
        bills.slice(-12).forEach((bill) => {
          if (m.commodity === 'Electric') {
            // getBillFacKWCost (computations/rates.js) — the ONE accessor for Facilities kW
            // Cost (2026-09-23 single-source fix); never read bill.facKWCost/facilitiesCharge directly.
            curCost += getBillKwhCost(bill) + getBillKwCost(bill) + getBillFacKWCost(bill);
          } else {
            curCost += parseFloat(bill.totalCost) || getBillGasCost(bill) || parseFloat(bill.cost) || 0;
          }
        });
        // Usage for Current Site EUI: every billed month by bill month (same helper as the normalized path;
        // resolveGasUsageTherms is the one gas-usage fallback chain).
        addUse(m, bills);
        // Tally all bills as fallback when no baseline is set
        (m.bills || []).forEach((bill) => {
          if (m.commodity === 'Electric') {
            allCost += getBillKwhCost(bill) + getBillKwCost(bill) + getBillFacKWCost(bill);
          } else {
            allCost += parseFloat(bill.totalCost) || getBillGasCost(bill) || parseFloat(bill.cost) || 0;
          }
          if (m.commodity === 'Gas') {
            // Same single gas-usage helper as curTherms above.
            allTherms += resolveGasUsageTherms(bill);
          } else if (m.commodity === 'Propane') {
            allPropane += parseFloat(bill.gallonsDelivered) || parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
          } else {
            allKwh += parseFloat(bill.kwh) || parseFloat(bill.usage) || 0;
          }
        });
        // Baseline period label — use baseline months, not raw bill dates
        const bl = m.baseline;
        if (bl && bl.months && bl.months.length && !blPeriod) {
          const sorted = bl.months.slice().sort();
          const first = sorted[0] + '-01',
            last = sorted[sorted.length - 1] + '-01';
          blPeriod =
            new Date(first + 'T12:00:00').toLocaleDateString('en-US', {
              month: 'short',
              year: '2-digit',
            }) +
            ' – ' +
            new Date(last + 'T12:00:00').toLocaleDateString('en-US', {
              month: 'short',
              year: '2-digit',
            });
        }
        const _actIncl = m.inclusive !== false;
        const _actSavResult = getMeterSavings(m, bills, _actIncl, projId, b.id);
        alertMeterResults.push({ meter: m, result: _actSavResult });
        meterSavByYMs.push(_actSavResult.byYM);
        Object.entries(_actSavResult.byYM).forEach(([ym, v]) => {
          bldgSavByYM[ym] = (bldgSavByYM[ym] || 0) + v;
          if (v !== 0 && (latestSavYM === null || ym > latestSavYM)) latestSavYM = ym;
          if (v !== 0 && (earliestSavYM === null || ym < earliestSavYM)) earliestSavYM = ym;
        });
      });
      addBldgQuarters(projId, b.id, meterSavByYMs);
    }
    // Fallback: if no baseline set and actual mode, annualize allCost
    const totalBillCount = meters.reduce((s, m) => s + (m.bills || []).length, 0);
    const annualizedAllCost = totalBillCount > 12 ? (allCost / totalBillCount) * 12 : allCost;
    const useCost = blCost > 0 ? blCost : useNormalized ? 0 : annualizedAllCost;
    const useKwh = blKwh > 0 ? blKwh : allKwh;
    const useTherms = blTherms > 0 ? blTherms : allTherms;
    const usePropane = blPropane > 0 ? blPropane : allPropane;
    const blLabel = hasBaseline ? 'Baseline' : 'Total Cost';
    totalBl += useCost;
    totalCur += curCost;
    // Always use bldgSav from getMeterSavings — single source of truth
    const sav = bldgSav;
    const savPct = useCost > 0 ? (sav / useCost) * 100 : 0;
    // EUI: kBtu/sf/yr — annualized (see computations/eui.js for KBTU_FACTORS)
    const blKBtu = computeKBtu(useKwh, useTherms, usePropane);
    const _bldgBlMonths = new Set();
    meters.forEach((m) => {
      if (m.baseline && m.baseline.months) m.baseline.months.forEach((ym) => _bldgBlMonths.add(ym));
    });
    const _bldgBlMoCt = _bldgBlMonths.size || 12;
    const blEUI = computeBaselineEUI(blKBtu, _bldgBlMoCt, sqft);
    const _blSorted = Array.from(_bldgBlMonths).sort();
    const blEuiTip = _blSorted.length
      ? 'Baseline months: ' + _ymLong(_blSorted[0]) + ' – ' + _ymLong(_blSorted[_blSorted.length - 1]) + ' (' + _blSorted.length + ' months), per year'
      : 'No baseline months';
    // Current Site EUI (Matt 2026-11-11): the trailing 12 complete bill months ending at the building's newest bill
    // month (ENERGY STAR practice), annualized by the one period-EUI function. "—" when a month of the window has no bill.
    const _useYMs = Object.keys(bldgUseByYM).sort();
    let curEUI = 0,
      curEuiTip = 'Needs 12 bill months; ' + _useYMs.length + ' so far';
    if (_useYMs.length) {
      const _endYM = _useYMs[_useYMs.length - 1];
      const _win = presentedMonthRange(_ymAdd(_endYM, -11), _endYM);
      if (_win.every((ym) => bldgUseByYM[ym])) {
        const _sum = _win.reduce(
          (a, ym) => ({
            kwh: a.kwh + bldgUseByYM[ym].kwh,
            therms: a.therms + bldgUseByYM[ym].therms,
            gal: a.gal + bldgUseByYM[ym].gal,
          }),
          { kwh: 0, therms: 0, gal: 0 },
        );
        curEUI = computePeriodEUI(computeKBtu(_sum.kwh, _sum.therms, _sum.gal), 12, sqft);
        curEuiTip = 'Trailing 12 months: ' + _ymLong(_win[0]) + ' – ' + _ymLong(_endYM);
      }
    }
    // 'Not in scope' / 'No Data' only; a building with figures gets its words from dashProjectionStatus once the period is known (below).
    const status = meterTotal > 0 && meterExcl === meterTotal ? 'Not in scope' : 'No Data'; // every meter in scope.meterExcludeIds
    const statusColor = 'var(--text3)';
    const msrSav = getBldgMeasureSavingsByMo(projId, b.id);
    if (msrSav) {
      for (let mo = 0; mo < 12; mo++) {
        const qi = Math.floor(mo / 3);
        projectedByQtr[qi] += msrSav[mo] || 0;
        projectedAnnual += msrSav[mo] || 0;
        projectedByMo[mo] += msrSav[mo] || 0;
      }
    }
    return {
      name: b.name,
      sqft,
      blCost: useCost,
      curCost,
      sav,
      savPct,
      blEUI,
      curEUI,
      blEuiTip,
      curEuiTip,
      blFirstYM: _blSorted[0] || null, // the baseline months of the building (the Bills hover names them)
      blLastYM: _blSorted[_blSorted.length - 1] || null,
      msrByMo: msrSav || null, // this building's own measure savings per calendar month (0-11): its Projected $
      savByYM: bldgSavByYM,
      moBase: bldgMoBase,
      blAnnual: useCost, // the 12-month baseline cost: Savings % stays sav / blAnnual
      blPeriod: blPeriod || (useNormalized ? '—' : 'All Bills'),
      blLabel,
      status,
      statusColor,
      meterIncl,
      meterExcl,
      meterTotal,
      meterDetails,
      allBills: getBuildingAllBillsCost(projId, b), // total cost of every bill, shown when the building has no baseline cost
      alertInput: { bldg: b, meterResults: alertMeterResults },
    };
  });

  // The Latest month card: one row per building with savings meters, for the newest month any of them has (dashLatestMonthRows, below).
  const latestMonthRows = _hasContract ? dashLatestMonthRows(projId, bldgRows.map((r) => r.alertInput)) : [];

  // The baseline period the savings compare against (e.g. 'Jan 25 – Dec 25'), read before the table rows take the savings-months label.
  const cardBlPeriod = (bldgRows.find((r) => r.blPeriod && r.blPeriod !== '—' && r.blPeriod !== 'All Bills') || {}).blPeriod || '';
  // Same period for Baseline $ and Current $ (Matt 2026-11-11, normalized mode): the months that carry savings
  // (earliestSavYM to latestSavYM). Baseline $ = the baseline cost of THOSE calendar months; Current $ = that
  // less the savings of those months. Savings $ and % are not touched: they stay what getMeterSavings gave.
  // The table period (Matt 2026-12-01): Jan of the first savings year through the last month in which EVERY savings meter has its bill
  // (getReportCoverage, in dashBillPeriod). Projected, Actual, Difference, %, Baseline $ and Current $ all use exactly these months.
  // Actual is the building's presented-aware net of those months (billableSavingsWithPresented, the owner the cards use). Months after
  // the period stay in the negative-month alert.
  const bpBill = earliestSavYM !== null ? dashBillPeriod(projId, earliestSavYM.slice(0, 4) + '-01') : { yms: [], missingByMeter: {} };
  const bpPeriodYMs = bpBill.yms;
  let bpOwnerTotal = null;
  let bpOwnerResidual = 0; // owner total less the sum of the building figures: a presented total above its printed building dollars (rounding)
  if (bpPeriodYMs.length) {
    const periodPerBldg = {};
    bldgRows.forEach((r) => (periodPerBldg[r.alertInput.bldg.id] = r.savByYM));
    const periodOwner = billableSavingsWithPresented(projId, bpPeriodYMs, periodPerBldg);
    bpOwnerTotal = periodOwner.measured; // the owner's net project total for the period; the Total row never re-sums the rows
    const periodNet = periodOwner.byBldg;
    bpOwnerResidual = periodOwner.measured - Object.keys(periodNet).reduce((sum, id) => sum + periodNet[id], 0);
    bldgRows.forEach((r) => {
      r.sav = periodNet[r.alertInput.bldg.id] || 0;
      r.savPct = r.blCost > 0 ? (r.sav / r.blCost) * 100 : 0;
    });
  }
  const savPeriodYMs = useNormalized ? bpPeriodYMs : [];
  const savPeriodLabel = savPeriodYMs.length
    ? _ymShort(savPeriodYMs[0]) + ' – ' + _ymShort(savPeriodYMs[savPeriodYMs.length - 1])
    : '';
  if (useNormalized && savPeriodYMs.length) {
    totalBl = 0;
    totalCur = 0;
    bldgRows.forEach((r) => {
      r.blCost = r.blAnnual > 0 ? savPeriodYMs.reduce((s, ym) => s + (r.moBase[Number(ym.slice(5, 7)) - 1] || 0), 0) : 0;
      r.curCost = r.blAnnual > 0 ? r.blCost - r.sav : 0;
      r.savPct = r.blCost > 0 ? (r.sav / r.blCost) * 100 : 0; // display ratio of the two figures in the same row
      r.blPeriod = r.blAnnual > 0 ? savPeriodLabel : '—';
      totalBl += r.blCost;
      totalCur += r.curCost;
    });
  }

  // The text of the table period (stated once, in the card title) and the projected / baseline-status figures of every row (period computed above).
  const bpPeriodText = bpPeriodYMs.length
    ? bpPeriodYMs[0].slice(0, 4) === bpPeriodYMs[bpPeriodYMs.length - 1].slice(0, 4)
      ? _MON[Number(bpPeriodYMs[0].slice(5, 7)) - 1] + (bpPeriodYMs.length > 1 ? '–' + _MON[Number(bpPeriodYMs[bpPeriodYMs.length - 1].slice(5, 7)) - 1] : '') + ' ' + bpPeriodYMs[0].slice(0, 4)
      : _ymLong(bpPeriodYMs[0]) + ' – ' + _ymLong(bpPeriodYMs[bpPeriodYMs.length - 1])
    : '';
  const bpPeriodLabel = bpPeriodYMs.length ? bpPeriodText + ' (last month with every bill)' : 'No month with every bill yet';
  const bpProjection = dashBuildingProjections(bpPeriodYMs, projectedByMo, bldgRows, bpOwnerTotal);
  bldgRows.forEach((r, i) => {
    r.figures = bpProjection.rows[i];
    r.baselineStatus = dashBaselineStatus(projId, r.alertInput.bldg, bpBill);
  });

  // Use the directly-accumulated per-building savings (same source as Project Performance page).
  // Cumulative savings to date: the sum of the floored quarters, never the net of the building rows (billableSavingsWithPresented).
  const _cumBill = Object.keys(cumSavByBldg).length
    ? billableSavingsWithPresented(
        projId,
        Array.from(new Set(Object.values(cumSavByBldg).flatMap((o) => Object.keys(o)))).sort(),
        cumSavByBldg,
      )
    : { total: 0, measured: 0, weatherWaiting: {} };
  const totalSavCum = _cumBill.total;
  // Quarters with no weather yet are left out of the cumulative; the card says so.
  const cumWeatherWaiting = [].concat.apply([], Object.values(_cumBill.weatherWaiting)).sort();
  const totalSav = totalSavCum; // the one billable function; no second accumulator
  const totalSavMeasured = _cumBill.measured; // before the $0 floor, shown beside a floored $0
  const totalPct = totalBl > 0 ? (totalSav / totalBl) * 100 : 0;
  const $c = (n) => '$' + Math.round(Math.abs(n)).toLocaleString();
  const _totalSavShown = savingsFlooredShown(totalSavMeasured, totalSav, 0, $c, 'var(--green)', 'var(--danger)', 'var(--text)');
  const $c2 = (n) =>
    '$' +
    Math.abs(n).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  finishQuarters();
  // Quarter card (Matt 2026-11-16, bdf6f485): the CURRENT calendar quarter, to date. Its value is the existing billable figure
  // (billableSavingsWithPresented) of the quarter's months that have bills; the months still missing are named, no figure is made up.
  const _now = new Date();
  const cardYr = String(_now.getFullYear());
  const cardQ = Math.floor(_now.getMonth() / 3);
  const cardLabel = 'Q' + (cardQ + 1) + ' ' + cardYr;
  const cardYMs = [1, 2, 3].map((k) => cardYr + '-' + String(cardQ * 3 + k).padStart(2, '0'));
  const cardPer = qtrByYr[cardYr] || {};
  const cardDataYMs = cardYMs.filter((y) => Object.values(cardPer).some((o) => y in o));
  const cardWaitYMs = cardYMs.filter((y) => cardDataYMs.indexOf(y) < 0);
  const _monNames = (yms) => yms.map((y) => _MON[Number(y.slice(5, 7)) - 1]);
  const cardBill = cardDataYMs.length ? billableSavingsWithPresented(projId, cardDataYMs, cardPer) : null;
  const cardWeather = cardBill ? [].concat.apply([], Object.values(cardBill.weatherWaiting)).sort() : [];
  // One figure for the quarter to date: the net savings of the months with bills (billableSavingsWithPresented .measured), red when below $0.
  // The floor (a quarter below the baseline counts as $0) applies at quarter end and in the total since contract start, and is said in small text.
  const _cardHead = cardBill ? { color: savingsSignColor(cardBill.measured, 0, 'var(--green)', 'var(--danger)', 'var(--text)'), text: savingsSign(cardBill.measured, 0, true) + $c(Math.abs(savingsShown(cardBill.measured, 0))) } : null;
  // Bills missing inside the months that do have bills (a month with no bill at all is named in the line above instead).
  const cardMissing = cardBill
    ? [].concat.apply([], Object.values(cardBill.missing)).filter((x) => _monNames(cardDataYMs).indexOf(x.split(' ').pop()) >= 0)
    : [];
  const cardComplete = cardDataYMs.length === 3;
  const cardProjected = projectedByQtr[cardQ];
  const cardPct = cardBill && cardComplete && cardProjected > 0 ? ((cardBill.total / cardProjected) * 100).toFixed(1) : null;
  // The open quarter to date (Matt 2026-12-01): projected = the projected savings of exactly the months that have savings (dashProjectedForMonths,
  // the same months as the actual), actual = the quarter's net figure of those months (billableSavingsWithPresented .measured).
  const cardToDateProjected = dashProjectedForMonths(cardDataYMs, projectedByMo);
  const cardToDate =
    cardBill && !cardWeather.length && Math.round(cardToDateProjected) > 0
      ? (() => {
          const shownActual = savingsShown(cardBill.measured, 0);
          const shownProjected = Math.round(cardToDateProjected);
          const gap = shownActual - shownProjected;
          return {
            projected: shownProjected,
            actual: shownActual,
            gap,
            words: gap < 0 ? $c(gap) + ' behind projection' : gap > 0 ? $c(gap) + ' ahead of projection' : 'on projection',
            color: gap < 0 ? 'var(--amber)' : 'var(--green)',
          };
        })()
      : null;
  // What the savings are measured against, in plain words: the stored baseline months (computations/savings.js getMeterSavings:
  // baseline use of the same calendar month, at the actual rate of the month). Not a weather-normalized baseline.
  const cardBasis = useNormalized ? (cardBlPeriod ? 'vs baseline ' + cardBlPeriod : '') : 'Actual';
  // Baseline $ / Current $ for the same months as the quarter figure: the per-month baseline cost already held in each
  // building row (moBase), and that less the net savings of those months. No new rate or use math.
  const cardNet = cardBill ? totalSavingsWithPresented(projId, cardDataYMs, cardPer).total : 0;
  const cardBase = bldgRows.reduce(
    (s2, r) => s2 + (r.blAnnual > 0 ? cardDataYMs.reduce((t, y) => t + (r.moBase[Number(y.slice(5, 7)) - 1] || 0), 0) : 0),
    0,
  );
  const cardPairLabel = useNormalized
    ? 'Q' + (cardQ + 1) + ' to date (' + (_monNames(cardDataYMs).length > 1 ? _monNames(cardDataYMs)[0] + '–' + _monNames(cardDataYMs)[_monNames(cardDataYMs).length - 1] : _monNames(cardDataYMs)[0]) + ')'
    : 'all bills';
  const cardPairBl = useNormalized ? cardBase : totalBl;
  const cardPairCur = useNormalized ? cardBase - cardNet : totalCur;
  const cardPairShown = useNormalized ? !!cardBill && !cardWeather.length && cardBase > 0 : true;
  // Cumulative card range: the contract start month (p.start) to the newest month with savings.
  // _ymLong reads the year and month of a 'YYYY-MM-DD' or 'YYYY-MM' string, so the start date goes in whole (no second month cut).
  const cumFromYM = p.start ? String(p.start) : earliestSavYM;
  const cumRange = cumFromYM && latestSavYM ? _ymLong(cumFromYM) + ' – ' + _ymLong(latestSavYM) : '';

  // ECM projected savings
  const _ecmResult =
    typeof getProjectEcmTotal === 'function' ? getProjectEcmTotal(projId) : { total: 0, count: 0, ecms: [] };
  const ecmTotal = _hasContract ? _ecmResult.total || 0 : 0;
  const ecmCount = _ecmResult.count || 0;

  perfWrap.innerHTML = dashLatestMonthHtml(projId, latestMonthRows) + `
          <div class="card" style="margin-bottom:16px">
            <div style="padding:20px;display:flex;gap:24px;align-items:stretch;flex-wrap:wrap">
              <div style="flex:1;min-width:320px;align-self:center;background:rgba(147,51,234,0.15);border:1px solid rgba(147,51,234,0.3);border-radius:8px;padding:16px">
                <div style="display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap">
                  <div style="flex:1">
                    <div style="font-size:10px;color:var(--violet-label);text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px;font-weight:600">Projected Savings</div>
                    <div style="display:flex;gap:8px;margin-bottom:10px">
                      ${projectedByQtr
                        .map(
                          (
                            v,
                            i,
                          ) => `<div style="flex:1;text-align:center;background:rgba(147,51,234,0.12);border-radius:6px;padding:6px 4px">
                        <div style="font-size:9px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px">Q${i + 1}</div>
                        <div style="font-size:13px;font-weight:700;font-family:var(--mono);color:var(--violet-text)">${v !== 0 ? $c2(v) : '—'}</div>
                      </div>`,
                        )
                        .join('')}
                    </div>
                    <div style="font-size:10px;color:var(--green);text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px;font-weight:600">Actual Savings</div>
                    <div style="display:flex;gap:8px">
                      ${actualByQtr
                        .map(
                          (
                            v,
                            i,
                          ) => `<div style="flex:1;text-align:center;background:rgba(34,197,94,0.10);border-radius:6px;padding:6px 4px">
                        <div style="font-size:9px;color:var(--text3);text-transform:uppercase;letter-spacing:.5px">Q${i + 1}</div>
                        <div style="font-size:13px;font-weight:700;font-family:var(--mono);color:var(--green)">${qtrWeather[(headQtr ? headQtr.year : '') + '-Q' + (i + 1)] ? 'Waiting for weather' : v !== 0 || actualQtrHasData[i] ? $c2(v) : '—'}</div>
                      </div>`,
                        )
                        .join('')}
                    </div>
                  </div>
                  <div style="border-left:1px solid rgba(147,51,234,0.25);padding-left:16px;display:flex;flex-direction:column;justify-content:center;min-width:160px;flex-shrink:0">
                    <div style="font-size:10px;color:var(--text3);text-transform:uppercase;margin-bottom:4px">Annual Projected</div>
                    <div style="font-size:20px;font-weight:800;font-family:var(--mono);color:var(--violet-text)">${$c(projectedAnnual)}<span style="font-size:12px;color:var(--violet-label)">/yr</span></div>
                  </div>
                </div>
              </div>
              <div style="flex:1;min-width:200px;display:flex;flex-direction:column;justify-content:center;gap:16px">
                <div>
                  <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">${cardLabel} Savings to Date</div>
                  ${cardBill && !cardToDate ? '<div style="font-size:11px;color:var(--text3)">' + _monNames(cardDataYMs).join(', ') + ' bills in' + (cardWaitYMs.length ? ' · ' + _monNames(cardWaitYMs).join(', ') + ' not in yet' : '') + '</div>' : ''}
                  <div style="font-size:28px;font-weight:800;font-family:var(--mono);color:${!cardBill || cardWeather.length ? 'var(--text2)' : _cardHead.color};margin:4px 0">${!cardBill ? '<span style="font-size:15px">No bills yet</span>' : cardWeather.length ? '<span style="font-size:15px">Waiting for weather data: ' + _escHtml(weatherWaitingLabel(cardWeather)) + '</span>' : _cardHead.text}</div>
                  ${cardMissing.length ? '<div title="' + _escHtml(cardMissing.join(', ')) + '" style="display:inline-block;font-size:11px;color:var(--text2);background:var(--s2);border:1px solid var(--border);border-radius:10px;padding:2px 8px;margin-bottom:4px;cursor:help">Waiting for ' + cardMissing.length + ' ' + _monNames(cardDataYMs).filter((mn) => cardMissing.some((x) => x.split(' ').pop() === mn)).join(', ') + ' bill' + (cardMissing.length !== 1 ? 's' : '') + '</div>' : ''}
                  ${cardToDate ? '<div class="dash-q-todate" style="font-size:13px;color:var(--text);margin-bottom:4px">' + (_monNames(cardDataYMs).length > 1 ? _monNames(cardDataYMs)[0] + '–' + _monNames(cardDataYMs)[_monNames(cardDataYMs).length - 1] : _monNames(cardDataYMs)[0]) + ': projected ' + $c(cardToDate.projected) + ' · <span style="white-space:nowrap;font-weight:600;color:' + cardToDate.color + '">' + cardToDate.words + '</span></div>' : ''}
                  <div style="font-size:12px;color:var(--text2)">${cardPct !== null ? '<span style="color:var(--green);font-weight:600">' + cardPct + '%</span> of ' + cardLabel + ' projected (' + $c2(cardProjected) + ')' : cardBasis ? '<span style="color:var(--text3)">' + _escHtml(cardBasis.replace(/^vs baseline /, 'Compared to the ') + ' baseline') + '</span>' : ''}</div>
                </div>
                <div style="border-top:1px solid var(--border);padding-top:12px">
                  <div style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:.6px">Total Savings Since Contract Start</div>
                  <div style="font-size:28px;font-weight:800;font-family:var(--mono);color:${_totalSavShown.color};margin:4px 0">${_totalSavShown.text}</div>
                  <div style="font-size:12px;color:var(--text2)">${cumRange ? _escHtml(cumRange) + ' · ' : ''}<span style="color:var(--text3)">a quarter below the baseline counts as $0</span></div>
                  ${cumWeatherWaiting.length ? '<div style="font-size:11px;color:var(--text2);margin-top:4px">Does not include ' + _escHtml(weatherWaitingLabel(cumWeatherWaiting)) + ': waiting for weather data</div>' : ''}
                </div>
              </div>
              <div style="display:flex;flex-direction:column;gap:12px;justify-content:center">
                ${cardPairShown ? `<div style="text-align:center"><div style="font-size:10px;color:var(--text3);text-transform:uppercase" title="Baseline cost of ${cardPairLabel}">Baseline cost</div><div style="font-size:16px;font-weight:700;font-family:var(--mono)">${$c(cardPairBl)}</div></div>
                <div style="text-align:center"><div style="font-size:10px;color:var(--text3);text-transform:uppercase" title="Baseline cost less the savings of ${cardPairLabel}">Current cost</div><div style="font-size:16px;font-weight:700;font-family:var(--mono)">${$c(cardPairCur)}</div></div>
                <div style="text-align:center;font-size:10px;color:var(--text3)">${_escHtml(cardPairLabel)}</div>` : ''}
                ${estSavings > 0 ? '<div style="text-align:center"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Target</div><div style="font-size:16px;font-weight:700;font-family:var(--mono)">$' + Number(estSavings).toLocaleString() + '</div></div>' : ''}
                ${ecmTotal > 0 ? '<div style="text-align:center;border-top:1px solid rgba(167,139,250,0.25);padding-top:8px;margin-top:4px"><div style="font-size:10px;color:var(--violet-label);text-transform:uppercase">ECM Projected</div><div style="font-size:16px;font-weight:700;font-family:var(--mono);color:var(--violet-text)">$' + ecmTotal.toLocaleString() + '/yr</div><div style="font-size:10px;color:var(--text3)">' + ecmCount + ' ECM' + (ecmCount !== 1 ? 's' : '') + ' saved — <button onclick="sv(&quot;calculators&quot;)" style="font-size:10px;color:var(--violet-label);background:none;border:none;cursor:pointer;padding:0;text-decoration:underline">view</button></div></div>' : ''}
              </div>
            </div>
          </div>
          ${(function () {
            const _budgetKPI = typeof renderBudgetKPICard === 'function' ? renderBudgetKPICard(projId) : '';
            return _budgetKPI
              ? `<div class="card" style="margin-bottom:16px"><div style="padding:20px;display:flex;gap:16px;align-items:stretch;flex-wrap:wrap">${_budgetKPI}</div></div>`
              : '';
          })()}
          <div class="card" id="dash-bp-${projId}">
            <div class="card-hdr"><span class="card-title">Building Performance${bpPeriodYMs.length ? ' — ' + _escHtml(bpPeriodLabel) : ''}</span></div>
            <div style="overflow:auto;max-height:60vh">
              ${(function () {
                // Sort state: default sqft descending (bug 839bea5c)
                if (!window._bpSort) window._bpSort = {};
                if (!window._bpSort[projId]) window._bpSort[projId] = { col: 'sqft', asc: false };
                const _srt = window._bpSort[projId];
                const _sortVal = (r, col) => {
                  const f = r.figures || {};
                  if (col === 'name') return (r.name || '').toLowerCase();
                  if (col === 'sqft') return r.sqft || 0;
                  if (col === 'blCost') return r.blCost || 0;
                  if (col === 'curCost') return r.curCost || 0;
                  if (col === 'curEUI') return r.curEUI || 0;
                  if (col === 'proj') return f.hasFigures ? f.projected : 0;
                  if (col === 'sav') return f.hasFigures ? f.actual : 0;
                  if (col === 'pctProj') return f.hasFigures && f.pctOfProjected != null ? f.pctOfProjected : 0;
                  if (col === 'savPct') return r.savPct || 0;
                  return 0;
                };
                const sortedRows = bldgRows.slice().sort((a, b) => {
                  const va = _sortVal(a, _srt.col),
                    vb = _sortVal(b, _srt.col);
                  if (va < vb) return _srt.asc ? -1 : 1;
                  if (va > vb) return _srt.asc ? 1 : -1;
                  return 0;
                });
                // #ptab-dashboard thead th is white-space:normal !important (energy-department.html); the inline !important keeps a header on one line unless wrap is set.
                const _thSort = (col, label, align, tip, wrap) => {
                  const active = _srt.col === col;
                  const arrow = active ? (_srt.asc ? ' ↑' : ' ↓') : ' ↕';
                  const style = `text-align:${align || 'right'};cursor:pointer;user-select:none;${wrap ? '' : 'white-space:nowrap!important'}${active ? ';color:var(--em)' : ''}`;
                  return `<th style="${style}" onclick="if(!window._bpSort)window._bpSort={};if(!window._bpSort['${projId}'])window._bpSort['${projId}']={col:'sqft',asc:false};var s=window._bpSort['${projId}'];if(s.col==='${col}'){s.asc=!s.asc;}else{s.col='${col}';s.asc=true;}initDashboardTab(${projId})" title="${_escHtml(tip || 'Sort by ' + label)}">${label}${arrow}</th>`;
                };
                const _plainTh = (label, align, tip) => `<th style="text-align:${align};white-space:nowrap!important${tip ? ';cursor:help' : ''}"${tip ? ` title="${_escHtml(tip)}"` : ''}>${label}</th>`;
                const _blLabel = bldgRows.some((r) => r.blLabel === 'Baseline') ? 'Baseline' : 'Total Cost';
                // Matt 2026-10-28 rule: internal screens may say EUI with a hover tooltip giving the full words.
                const _euiTip = 'Site Energy Use Intensity, kBtu per square foot per year';
                const _totRows = sortedRows.filter((r) => r.blCost > 0);
                const _totSqft = sortedRows.reduce((s, r) => s + (r.sqft || 0), 0);
                // No baseline cost: the Total Cost column shows the all-bills cost (the figure the project header shows).
                const _allBillsCell = (r) => (r.blCost > 0 ? $c(r.blCost) : r.allBills > 0 ? '<span title="No baseline yet: the total cost of every bill on file for this building.">' + $c(r.allBills) + '</span>' : '—');
                const _totAllBills = sortedRows.reduce((s, r) => s + (r.blCost > 0 ? 0 : r.allBills || 0), 0);
                // Normalized mode with no savings month yet: Current $ would only repeat the baseline, so it shows a dash.
                const _curNone = useNormalized && !savPeriodYMs.length;
                const _totStyle = 'white-space:nowrap;font-family:var(--mono);font-weight:700;background:var(--s1);border-top:2px solid var(--border2)';
                const _signedMoney = (v) => savingsSign(v, 0, true) + $c(v);
                const _signColor = (v) => savingsSignColor(v, 0, 'var(--green)', 'var(--danger)', 'var(--text)');
                const _kindColor = { negative: 'var(--danger)', behind: 'var(--amber)', ahead: 'var(--green)', on: 'var(--green)', none: 'var(--text)' };
                // A $ that opens its calculation under the row (dashWireBuildingTable).
                const _fml = (bldgId, text) =>
                  `<a href="#" data-bp-formula="${_escHtml(String(bldgId))}" style="color:inherit;text-decoration:underline dotted" title="Show how this is calculated">${text}</a>`;
                const _detailByBldg = {};
                bldgRows.forEach((r) => {
                  if (!r.figures || !r.figures.hasFigures) return;
                  _detailByBldg[r.alertInput.bldg.id] = () =>
                    dashProjectionDetailHtml(projId, r.alertInput.bldg.id, r.alertInput.meterResults, r.figures, {
                      periodYMs: bpPeriodYMs,
                      periodLabel: bpPeriodLabel,
                      ownByMo: r.msrByMo,
                      sav: r.sav,
                    });
                });
                window._dashBpDetail = window._dashBpDetail || {};
                window._dashBpDetail[projId] = _detailByBldg;
                const _bsColor = { green: 'var(--green)', amber: 'var(--amber)', red: 'var(--danger)', none: 'var(--text)' };
                const _bsTip = (bs) => bs.lines.concat(bs.others.length ? [bs.others.length + ' other meter' + (bs.others.length !== 1 ? 's' : '') + ' not in savings: ' + bs.others.join(', ')] : []).join('\n');
                const _dash = '—';
                const _tot = bpProjection.totals;
                const _noRowSav = savingsShown(bldgRows.reduce((sum, r) => sum + (r.figures && r.figures.hasFigures ? 0 : r.sav || 0), 0), 0); // buildings with savings but no baseline row
                const _hasTot = _totRows.length > 0;
                // The Total row's Actual hover: why this total can differ from the card above and from the sum of the rows (replaces the notes under the table).
                const _totTip = [
                  Math.abs(_tot.actual - Math.round(totalSavCum)) >= 1
                    ? `Total savings to date: ${_signedMoney(_tot.actual)} in this table (every quarter at its net figure); ${_signedMoney(totalSavCum)} in the card above (a quarter below $0 counts as $0).`
                    : '',
                  Math.abs(bpOwnerResidual) >= 0.5 ? 'Presented quarters use the rounded figures printed in the client report, so the building rows can differ from the total by rounding.' : '',
                  _noRowSav !== 0 ? `Buildings without a baseline add ${_signedMoney(_noRowSav)} that has no row.` : '',
                ]
                  .filter(Boolean)
                  .join('\n');
                const _spanYm = (first, last) =>
                  first.slice(0, 4) === last.slice(0, 4) ? _MON[Number(first.slice(5, 7)) - 1] + (first === last ? '' : '–' + _MON[Number(last.slice(5, 7)) - 1]) : _ymShort(first) + ' – ' + _ymShort(last);
                const _periodMonths = bpPeriodYMs.length ? _spanYm(bpPeriodYMs[0], bpPeriodYMs[bpPeriodYMs.length - 1]) : '';
                const _blRow = bldgRows.find((r) => r.blFirstYM);
                const _blSpanText = _blRow ? _ymLong(_blRow.blFirstYM).slice(0, 3) + '–' + _ymLong(_blRow.blLastYM).slice(0, 3) + ' ' + _blRow.blLastYM.slice(0, 4) : '';
                // The Bills column says what it checks: the bills of every savings meter for the table months, and that each has a baseline.
                const _billsTip = bpPeriodYMs.length
                  ? 'Bills ' + bpPeriodText + ' entered for every savings meter' + (_blSpanText ? '; each savings meter has a baseline (' + _blSpanText + ')' : '') + '. Hover a row for each meter.'
                  : 'Bills of every savings meter for the table months. Hover a row for each meter.';
                // The columns, in one list: header, body cell and total cell. Header, body and footer cannot drift apart.
                const _cols = [
                  { head: () => '<th style="width:30px;white-space:nowrap!important">#</th>', cell: (r, i) => `<td style="font-family:var(--mono);font-size:10px;color:var(--text3);text-align:center">${i + 1}</td>`, foot: () => '' },
                  { head: () => _thSort('name', 'Building', 'left'), cell: (r) => `<td style="font-weight:600">${_escHtml(r.name || _dash)}</td>`, foot: () => 'Total', footAlign: 'left' },
                  { head: () => _thSort('sqft', 'Sq Ft', 'right'), cell: (r) => `<td style="text-align:right;font-size:11px;color:var(--text2)">${r.sqft ? Number(r.sqft).toLocaleString() : _dash}</td>`, foot: () => (_totSqft ? Number(_totSqft).toLocaleString() : _dash) },
                  { figures: true, head: () => _thSort('proj', 'Projected $', 'right', "The building's own measures, for the months in the title"), cell: (r) => `<td style="text-align:right;font-family:var(--mono)">${r.figures.hasFigures ? _fml(r.alertInput.bldg.id, $c(r.figures.projected)) : _dash}</td>`, foot: () => (_hasTot ? $c(_tot.projected) : _dash) },
                  {
                    figures: true,
                    head: () => _thSort('sav', 'Actual $', 'right', 'Savings measured for the months in the title'),
                    cell: (r) => `<td style="text-align:right;font-family:var(--mono);color:${r.figures.hasFigures ? _signColor(r.figures.actual) : 'var(--text)'}">${r.figures.hasFigures ? _fml(r.alertInput.bldg.id, _signedMoney(r.figures.actual)) : _dash}</td>`,
                    foot: () => (_hasTot ? _signedMoney(_tot.actual) : _dash),
                    footColor: () => _signColor(_tot.actual),
                    footTitle: () => _totTip,
                  },
                  { figures: true, head: () => _thSort('pctProj', '% of projected', 'right'), cell: (r) => `<td style="text-align:right;font-family:var(--mono)">${r.figures.hasFigures && r.figures.pctOfProjected != null ? r.figures.pctOfProjected.toFixed(1) + '%' : _dash}</td>`, foot: () => (_hasTot && _tot.pctOfProjected != null ? _tot.pctOfProjected.toFixed(1) + '%' : _dash) },
                  {
                    head: () => _plainTh('Status', 'left', 'Actual compared with projected, for the months in the title'),
                    cell: (r) => {
                      const f = r.figures;
                      if (!f.hasFigures) return `<td style="font-weight:600;white-space:nowrap;color:var(--text)">${_escHtml(r.status)}</td>`;
                      const tip = 'Actual ' + _signedMoney(f.actual) + ', projected ' + $c(f.projected) + ' (' + bpPeriodText + ')';
                      return `<td style="font-weight:600;white-space:nowrap;color:${_kindColor[f.status.kind]};cursor:help" title="${_escHtml(tip)}">${_escHtml(f.status.text)}</td>`;
                    },
                    foot: () => (_hasTot ? _escHtml(_tot.status.text) : ''),
                    footAlign: 'left',
                    footColor: () => _kindColor[_tot.status.kind],
                  },
                  {
                    figures: true,
                    head: () => _plainTh('Bills', 'left', _billsTip).replace('<th style="', '<th style="padding-left:14px;'),
                    cell: (r) =>
                      `<td style="padding-left:14px;white-space:nowrap;cursor:help;color:var(--text)" title="${_escHtml(_billsTip + '\n' + _bsTip(r.baselineStatus))}"><span style="color:${_bsColor[r.baselineStatus.state]};font-weight:700">${r.baselineStatus.icon}</span>${r.baselineStatus.short ? ' ' + _escHtml(r.baselineStatus.short) : ''}</td>`,
                    foot: () => '',
                    footAlign: 'left',
                  },
                  {
                    figures: true,
                    head: () => _thSort('blCost', useNormalized ? 'Baseline cost' + (_periodMonths ? ' <br>(' + _periodMonths + ')' : '') : _blLabel + ' $/yr', 'right', 'The cost of the baseline for the same calendar months as the savings in the title', true),
                    cell: (r) => `<td style="text-align:right;font-family:var(--mono)">${_allBillsCell(r)}</td>`,
                    foot: () => (totalBl > 0 ? $c(totalBl) : _totAllBills > 0 ? $c(_totAllBills) : _dash),
                  },
                  { figures: true, head: () => _thSort('curEUI', 'Current <span class="bp-long">Site </span>EUI', 'right', _euiTip), cell: (r) => `<td style="text-align:right;font-family:var(--mono);font-size:11px;color:var(--text2);cursor:help" title="${_escHtml(r.curEuiTip)}">${r.curEUI > 0 ? r.curEUI.toFixed(1) : _dash}</td>`, foot: () => _dash },
                  {
                    figures: true,
                    head: () => _thSort('savPct', 'Savings % <br>of baseline', 'right', 'Actual $ as a percent of the baseline cost of the same months', true),
                    cell: (r) => `<td style="text-align:right;font-family:var(--mono)">${r.blCost > 0 ? r.savPct.toFixed(1) + '%' : _dash}</td>`,
                    foot: () => (_hasTot && totalBl > 0 ? ((_tot.actual / totalBl) * 100).toFixed(1) + '%' : _dash),
                  },
                ];
                // No building has savings figures yet (no baseline or no bills): the empty money columns are left out, the table stays a list of buildings and their status.
                const _shownCols = _hasTot ? _cols : _cols.filter((c) => !c.figures);
                return `<table class="dtbl bp-tbl" style="width:100%;font-size:12px">
                <thead><tr>${_shownCols.map((c) => c.head()).join('')}</tr></thead>
                <tbody>${sortedRows
                  .map(
                    (r, _ri) => `<tr>${_shownCols.map((c) => c.cell(r, _ri)).join('')}</tr><tr data-bp-detail="${_escHtml(String(r.alertInput.bldg.id))}" hidden><td colspan="${_shownCols.length}" style="padding:0"></td></tr>`,
                  )
                  .join('')}</tbody>
                <tfoot><tr>${_shownCols.map((c) => `<td${c.footTitle && c.footTitle() ? ` title="${_escHtml(c.footTitle())}"` : ''} style="${_totStyle};text-align:${c.footAlign || 'right'}${c.footColor ? ';color:' + c.footColor() : ''}${c.footTitle && c.footTitle() ? ';cursor:help' : ''}">${c.foot()}</td>`).join('')}</tr></tfoot>
              </table>`;
              })()}
            </div>
          </div>`;

  dashWireBuildingTable(projId, (window._dashBpDetail && window._dashBpDetail[projId]) || {});

  dashWireAlertLinks(projId);
  if (typeof renderDashCalendar === 'function') renderDashCalendar(projId);
  // Waterfall chart removed from dashboard tab (2026-05-17); function definition kept for potential future use
  // const _ecmWfData = typeof getProjectEcmTotal === 'function' ? getProjectEcmTotal(projId) : null;
  // renderSavingsWaterfall(projId, totalBl, totalCur, totalSav, useNormalized, _ecmWfData);
}

// ── Building Performance table: projected vs actual, status words, baseline icon (Matt 2026-12-01) ──
// Nothing here computes a saving. Actual = the building's savings from getMeterSavings (the building loop of initDashboardTab).
// Projected = the building's OWN measures for exactly the months of the table (getBldgMeasureSavingsByMo of that building, row.msrByMo).
// Both sides use the same months.
function dashProjectedForMonths(periodYMs, projectedByMo) {
  return (periodYMs || []).reduce((sum, ym) => sum + ((projectedByMo && projectedByMo[Number(ym.slice(5, 7)) - 1]) || 0), 0);
}

// dashProjectionStatus(actual, projected) -> { text, kind }; kind: 'negative' | 'behind' | 'ahead' | 'on' | 'none'.
// The words say what happened, with the number. Whole dollars, the same rounding as the cells (savingsShown).
function dashProjectionStatus(actual, projected) {
  const dollars = (n) => '$' + Math.abs(n).toLocaleString();
  const shownActual = savingsShown(actual, 0);
  const shownProjected = Math.round(projected || 0);
  if (shownActual < 0) return { text: 'Using more energy than baseline: −' + dollars(shownActual), kind: 'negative' };
  if (!(shownProjected > 0)) {
    return shownActual > 0
      ? { text: dollars(shownActual) + ' saved, no projection entered', kind: 'none' }
      : { text: 'No savings yet', kind: 'none' };
  }
  const diff = shownActual - shownProjected;
  if (diff < 0) return { text: dollars(diff) + ' behind projection', kind: 'behind' };
  if (diff > 0) return { text: dollars(diff) + ' ahead of projection', kind: 'ahead' };
  return { text: 'On projection', kind: 'on' };
}

// dashBuildingProjections(periodYMs, projectedByMo, rows) -> { periodProjected, rows: [...], totals }
// rows: [{ msrByMo, blCost, sav }] (the bldgRows of initDashboardTab). A row without a baseline has hasFigures false.
// Each figure is whole dollars; difference = actual - projected of the printed figures. ownerTotal (billableSavingsWithPresented .measured)
// is the Total row's Actual: the owner's project figure, never a re-sum of the rows. rowsActual is the sum of the printed rows; the two
// differ when a presented total is above the sum of its printed building figures (rounding).
function dashBuildingProjections(periodYMs, projectedByMo, rows, ownerTotal) {
  const periodProjected = dashProjectedForMonths(periodYMs, projectedByMo);
  const out = rows.map((r) => {
    if (!(r.blCost > 0) || !(periodYMs || []).length) return { hasFigures: false };
    const projected = Math.round(dashProjectedForMonths(periodYMs, r.msrByMo)); // the building's OWN measures (Manager decision 2026-12-01)
    const actual = savingsShown(r.sav, 0);
    const status = dashProjectionStatus(r.sav, projected);
    return {
      hasFigures: true,
      projected,
      actual,
      difference: actual - projected,
      pctOfProjected: projected > 0 ? (actual / projected) * 100 : null,
      status,
    };
  });
  const figured = out.filter((o) => o.hasFigures);
  const projected = figured.reduce((s, o) => s + o.projected, 0);
  const rowsActual = figured.reduce((s, o) => s + o.actual, 0);
  const actual = typeof ownerTotal === 'number' ? savingsShown(ownerTotal, 0) : rowsActual;
  const totals = {
    projected,
    actual,
    rowsActual,
    difference: actual - projected,
    pctOfProjected: projected > 0 ? (actual / projected) * 100 : null,
    status: dashProjectionStatus(actual, projected),
  };
  return { periodProjected, rows: out, totals };
}

// dashMeterHasBaseline(projId, m): the meter has a baseline (>= 3 months, the test of the building loop and of getReportCoverage) and, in a
// project with a contract, its frozen record (getContractFrozenBaseline). A meter without it makes no savings.
function dashMeterHasBaseline(projId, m) {
  return !!(m.baseline && m.baseline.months && m.baseline.months.length >= 3) && (!projHasContract(projId) || !!getContractFrozenBaseline(m));
}

// dashBillPeriod(projId, firstYM) -> { yms, nextYM, missingByMeter }
// The table period: firstYM through the last month in which EVERY savings meter has its bill. The bills come from getReportCoverage (the one
// "which bills are missing" rule; a delivery meter such as propane never counts, so it never extends the period). missingByMeter = { meterId: [ym] }
// holds the meters that lack a bill for a month INSIDE the period, or for the month right after it when another savings meter already has that
// month billed. A month nobody has billed yet is the normal billing lag and is not listed.
function dashBillPeriod(projId, firstYM) {
  const empty = { yms: [], nextYM: null, missingByMeter: {} };
  if (typeof getReportCoverage !== 'function') return empty;
  const coverage = getReportCoverage(projId, null, '', '');
  if (!coverage.yms.length) return empty;
  // Only a meter that has a baseline makes savings, so only its missing bills count here.
  const baselineOfMeter = {};
  getUDBldgs(projId).forEach((b) => (b.meters || []).forEach((m) => (baselineOfMeter[m.id] = dashMeterHasBaseline(projId, m))));
  const gaps = coverage.missing.filter((x) => baselineOfMeter[x.meter]);
  const monthsWithGap = new Set(gaps.map((x) => x.ym));
  let endYM = null;
  for (let i = coverage.yms.length - 1; i >= 0 && coverage.yms[i] >= firstYM; i--) {
    if (!monthsWithGap.has(coverage.yms[i])) {
      endYM = coverage.yms[i];
      break;
    }
  }
  if (endYM === null) return empty;
  const yms = presentedMonthRange(firstYM, endYM);
  const t = Number(endYM.slice(0, 4)) * 12 + Number(endYM.slice(5, 7));
  const nextYM = Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0');
  // The savings meters billed every month: with a baseline (>= 3 months), not a delivery meter, not left out of the savings.
  let monthlyCount = 0;
  getUDBldgs(projId).forEach((b) =>
    (b.meters || []).forEach((m) => {
      if (_rptMeterEligible(projId, m) || DELIVERY_COMMODITIES.has(m.commodity)) return;
      if (baselineOfMeter[m.id]) monthlyCount++;
    }),
  );
  const lackingNext = gaps.filter((x) => x.ym === nextYM).length;
  const nextIsBilled = lackingNext < monthlyCount;
  const missingByMeter = {};
  gaps.forEach((x) => {
    if (x.ym < firstYM) return;
    if (yms.indexOf(x.ym) >= 0 || (x.ym === nextYM && nextIsBilled)) (missingByMeter[x.meter] = missingByMeter[x.meter] || []).push(x.ym);
  });
  return { yms, nextYM, missingByMeter };
}

// dashBaselineStatus(projId, bldg, billPeriod) -> { state, icon, label, text, lines, others }
// The Baseline icon of a Building Performance row (billPeriod from dashBillPeriod). Only the SAVINGS meters count: a meter that is left out of
// the baseline or whose commodity is off in the project (_rptMeterEligible, the one test the reports use) never changes the icon.
//   red    a savings meter has no baseline (>= 3 months, and the frozen record when the project has a contract)   text "<meter>: no baseline"
//   amber  a savings meter lacks a bill the period needs (dashBillPeriod)                                          text "<meter>: Oct 2026 bill not entered"
//   green  every savings meter has its baseline and its bills                                                      text "all bills in"
//   none   the building has no savings meter
// short is the same finding in two or three words for the Bills cell.
function dashBaselineStatus(projId, bldg, billPeriod) {
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = (ym) => MON[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4);
  const meters = bldg.meters || [];
  const savingsMeters = meters.filter((m) => !_rptMeterEligible(projId, m));
  const otherMeters = meters.filter((m) => _rptMeterEligible(projId, m));
  const nameOf = (m) => (m.name || m.commodity || 'Meter') + (m.name && m.commodity && m.name !== m.commodity ? ' (' + m.commodity + ')' : '');
  const noBaseline = [];
  const notEntered = [];
  const shortNoBaseline = [];
  const shortNotEntered = [];
  const lines = savingsMeters.map((m) => {
    if (!dashMeterHasBaseline(projId, m)) {
      noBaseline.push(nameOf(m) + ': no baseline');
      shortNoBaseline.push('no baseline');
      return nameOf(m) + ': no baseline';
    }
    const gaps = ((billPeriod && billPeriod.missingByMeter[m.id]) || []).slice().sort();
    if (gaps.length) {
      gaps.forEach((ym) => notEntered.push(nameOf(m) + ': ' + monthLabel(ym) + ' bill not entered'));
      shortNotEntered.push((m.commodity || m.name || 'Meter') + ' ' + gaps.map((ym) => MON[Number(ym.slice(5, 7)) - 1]).join(', '));
      return nameOf(m) + ': ' + gaps.map((ym) => monthLabel(ym) + ' bill not entered').join(', ');
    }
    return nameOf(m) + ': baseline set, all bills in';
  });
  const n = savingsMeters.length;
  const state = !n ? 'none' : noBaseline.length ? 'red' : notEntered.length ? 'amber' : 'green';
  const issues = noBaseline.length ? noBaseline : notEntered;
  const shortIssues = noBaseline.length ? shortNoBaseline : shortNotEntered;
  const short = !n ? '' : state === 'green' ? '' : shortIssues[0] + (shortIssues.length > 1 ? ' +' + (shortIssues.length - 1) : '');
  const text = !n ? 'No savings meters' : state === 'green' ? 'all bills in' : issues[0] + (issues.length > 1 ? ' (+' + (issues.length - 1) + ' more)' : '');
  return {
    state,
    icon: { green: '✓', amber: '⚠', red: '✕', none: '–' }[state],
    label: n ? n + ' savings meter' + (n !== 1 ? 's' : '') : '',
    text,
    short, // the Bills cell of the Building Performance table: '' (all in), 'Gas Oct', 'no baseline'
    lines,
    others: otherMeters.map(nameOf),
    savingsCount: n,
  };
}

// dashWireBuildingTable(projId, detailByBldg): one click listener on the Building Performance card. A $ with data-bp-formula opens
// (and closes) the row under its building with the calculation; detailByBldg[bldgId]() builds that html when it is first opened.
function dashWireBuildingTable(projId, detailByBldg) {
  const card = document.getElementById('dash-bp-' + projId);
  if (!card) return;
  card.addEventListener('click', (evt) => {
    const link = evt.target.closest('[data-bp-formula]');
    if (link && card.contains(link)) {
      evt.preventDefault();
      const detailRow = card.querySelector('tr[data-bp-detail="' + link.dataset.bpFormula + '"]');
      if (!detailRow) return;
      const cell = detailRow.firstElementChild;
      if (!cell.innerHTML && detailByBldg[link.dataset.bpFormula]) cell.innerHTML = detailByBldg[link.dataset.bpFormula]();
      detailRow.hidden = !detailRow.hidden;
      return;
    }
    const src = evt.target.closest('[data-dash-src]');
    if (src && card.contains(src)) {
      evt.preventDefault();
      const d = src.dataset;
      dashOpenMeterSource(d.proj, d.bldg, d.meter, d.tab);
    }
  });
}

// dashSourceLinkButton(projId, bldgId, meterId, tab, text, title) -> a button that opens the meter in Utility Data (data-* attributes,
// no inline handler; the click is wired by dashWireAlertLinks / dashWireBuildingTable).
function dashSourceLinkButton(projId, bldgId, meterId, tab, text, title) {
  return (
    '<button class="btn btn-ghost btn-sm" style="font-size:13px" data-dash-src="1" data-proj="' + _escHtml(String(projId)) +
    '" data-bldg="' + _escHtml(String(bldgId)) + '" data-meter="' + _escHtml(String(meterId)) + '" data-tab="' + _escHtml(tab) +
    '" title="' + _escHtml(title) + '">' + text + '</button>'
  );
}

// dashProjectionDetailHtml(projId, bldgId, meterResults, figures, ctx) -> the calculation of one building row, with the real values.
// Projected: the building's OWN measures, month by month (getBldgMeasureSavingsByMo of that building).
// Actual: the sum of the meters' savings of the same months (getMeterSavings rows). The meter-by-meter table is not drawn here: each
// meter has a link to its Meter Performance tab in Utility Data (the one owner of that table, buildMeterPerfTableHTML).
// ctx = { periodYMs, periodLabel, ownByMo, sav }
function dashProjectionDetailHtml(projId, bldgId, meterResults, figures, ctx) {
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const money = (v) => (Math.round(v) < 0 ? '−' : '') + '$' + Math.abs(Math.round(v)).toLocaleString();
  const cents = (v) => (Math.round(v * 100) < 0 ? '−' : '') + '$' + Math.abs(Math.round(v * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const line = 'margin-top:6px;font-size:13px;color:var(--text)';
  const monthTerms = ctx.periodYMs.map((ym) => MON[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4) + ' ' + cents((ctx.ownByMo && ctx.ownByMo[Number(ym.slice(5, 7)) - 1]) || 0));
  const ownTotal = ctx.periodYMs.reduce((sum, ym) => sum + ((ctx.ownByMo && ctx.ownByMo[Number(ym.slice(5, 7)) - 1]) || 0), 0);
  const projectedHtml =
    '<div class="bp-projected" style="' + line + '"><strong>Projected ' + money(figures.projected) + '</strong> (' + _escHtml(ctx.periodLabel) + '): this building\'s own measures for each month, ' +
    _escHtml(monthTerms.join(' + ')) + ' = ' + cents(ownTotal) + '.</div>';
  const meterSums = meterResults.map(({ meter, result }) => ({
    meter,
    result,
    total: ctx.periodYMs.reduce((s, ym) => s + (result.byYM[ym] || 0), 0),
  }));
  const sumOfMeters = meterSums.reduce((s, x) => s + x.total, 0);
  const presentedNote =
    Math.abs(sumOfMeters - ctx.sav) >= 0.5
      ? ' The building figure ' + cents(ctx.sav) + ' replaces the calculated ' + cents(sumOfMeters) + ': savings presented to the client keep the presented figure.'
      : '';
  const actualHtml =
    '<div class="bp-actual" style="' + line + '"><strong>Actual ' + money(figures.actual) + '</strong>: the sum of the meters\' savings for the same months, ' +
    meterSums.map((x) => _escHtml(x.meter.name || x.meter.commodity || 'Meter') + ' ' + cents(x.total)).join(' + ') + ' = ' + cents(sumOfMeters) + '.' + presentedNote + '</div>';
  const meterLinks = meterSums
    .map(
      ({ meter }) =>
        '<div class="bp-meter" data-meter="' + _escHtml(String(meter.id)) + '" style="margin-top:6px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:13px;color:var(--text)"><span style="font-weight:700">' +
        _escHtml(meter.name || meter.commodity || 'Meter') + '</span>' +
        dashSourceLinkButton(projId, bldgId, meter.id, 'perf', 'Open Meter Performance', 'Open this meter on its Meter Performance tab in Utility Data: the calculation of every month') +
        dashSourceLinkButton(projId, bldgId, meter.id, 'bills', 'Open bills', 'Open the bills of this meter in Utility Data') +
        '</div>',
    )
    .join('');
  const pct = figures.pctOfProjected == null ? 'no projection to compare' : money(figures.actual) + ' ÷ ' + money(figures.projected) + ' = ' + figures.pctOfProjected.toFixed(1) + '% of projected';
  const compareHtml =
    '<div class="bp-compare" style="' + line + '">Actual ' + money(figures.actual) + ' − projected ' + money(figures.projected) + ' = ' + money(figures.difference) + '. ' + _escHtml(pct) + '.</div>';
  return '<div style="position:sticky;left:0;max-width:1100px;box-sizing:border-box;padding:8px 12px 12px;background:var(--s1)">' + projectedHtml + actualHtml + meterLinks + compareHtml + '</div>';
}

// ── Latest month card (Matt 2026-12-01) ──
// At the top of a project's Dashboard: one row per building with savings meters for the newest month with bills, with the main cause. Nothing here computes a saving, a baseline or a rate. The dollars, the term split, the baseline and actual use
// and the kW all come from the rows of getMeterSavings (computations/savings.js). The drivers read the owners named at each step
// and show a driver only when its data exists and its test is met. Reading only: opening the Dashboard writes nothing.
const DASH_ALERT_UNIT = { Electric: 'kWh', Gas: 'therms', Propane: 'gal' };

// dashWeatherAboveBaseline(weatherByYm, baselineMonths, ym) -> [{ metric: 'CDD'|'HDD', value, max }]
// The degree days of month ym when they are above the highest degree days of the baseline months (the weather source the
// savings read: getWeatherForBuilding). [] when the month or the baseline months have no weather.
function dashWeatherAboveBaseline(weatherByYm, baselineMonths, ym) {
  const out = [];
  if (!weatherByYm || !weatherByYm[ym]) return out;
  [
    ['CDD', 'cdd'],
    ['HDD', 'hdd'],
  ].forEach(([metric, key]) => {
    const value = weatherByYm[ym][key];
    if (value == null || !isFinite(value)) return;
    const baselineValues = (baselineMonths || [])
      .map((baselineYm) => weatherByYm[baselineYm] && weatherByYm[baselineYm][key])
      .filter((v) => v != null && isFinite(v));
    if (!baselineValues.length) return;
    const max = Math.max.apply(null, baselineValues);
    if (value > max) out.push({ metric, value, max });
  });
  return out;
}

// dashHoursDriver(projId, buildingName, ym) -> { hours, setPoints } | null
// The BAS schedule history of the building for month ym, read by the quarterly report's own functions (app/report-engine.js:
// _rptQHoursRows, _rptQLongerHours). hours = { base, cur } occupied hours per week when the month is longer than baseline (the
// report's own test, more than half an hour). setPoints = baseline and month heating / cooling when the month heats to a higher
// or cools to a lower set point than baseline. null when there is no schedule record for the building.
function dashHoursDriver(projId, buildingName, ym) {
  if (typeof _rptBasHistoryLoad !== 'function' || typeof _rptQHoursRows !== 'function' || typeof _rptQLongerHours !== 'function') return null;
  const data = { buildings: [{ name: buildingName }], period: { yearMonths: [ym] }, basScheduleHistory: _rptBasHistoryLoad(projId) };
  const row = _rptQHoursRows(data)[0];
  if (!row) return null;
  const longer = _rptQLongerHours(data).length > 0;
  const setPointsWorse = row.spBase && row.spQ && (row.spQ.hMax > row.spBase.h || row.spQ.cMin < row.spBase.c);
  return {
    hours: longer ? { base: row.base, cur: row.cur } : null,
    setPoints: setPointsWorse ? { base: row.spBase, month: row.spQ } : null,
  };
}

// dashBuildingLatestYM(meterResults) -> 'YYYY-MM' | null
// The newest month with a savings figure in the rows of a building's meters (getMeterSavings results). A month that waits for weather
// is not a month with a figure yet. skipDelivery: a propane delivery does not count as a month with bills.
function dashBuildingLatestYM(meterResults, skipDelivery) {
  let ym = null;
  (meterResults || []).forEach(({ meter, result }) => {
    if (skipDelivery && DELIVERY_COMMODITIES.has(meter.commodity)) return; // a delivery (propane) month does not make a month with bills
    (result.rows || []).forEach((row) => {
      if (!row.weatherMissing && row.ym in result.byYM && (ym === null || row.ym > ym)) ym = row.ym;
    });
  });
  return ym;
}

// dashLatestMonthRows(projId, buildingInputs) -> [row]
// buildingInputs: [{ bldg, meterResults: [{ meter, result }] }], result = getMeterSavings(...) of each in-scope meter.
// One row per building that has savings meters, all for the same month: the newest month any of them has. The row holds the dollars,
// the term split (kWh, kW, therms, gallons), the baseline and actual use and the drivers, all read from the getMeterSavings rows and the
// owners named at each step. A savings meter with no bill for the month is listed in row.missing (a delivery meter such as propane never is).
function dashLatestMonthRows(projId, buildingInputs) {
  const inputs = (buildingInputs || []).filter((input) => input && input.meterResults && input.meterResults.length);
  let ym = null;
  [true, false].forEach((skipDelivery) => {
    if (ym !== null) return;
    inputs.forEach((input) => {
      const own = dashBuildingLatestYM(input.meterResults, skipDelivery);
      if (own !== null && (ym === null || own > ym)) ym = own;
    });
  });
  if (ym === null) return [];
  return inputs.map((input) => {
    const bldg = input.bldg;
    const terms = { kwh: 0, kw: 0, therms: 0, gal: 0 };
    let anyPinned = false;
    let savings = 0;
    let hasMonth = false;
    const meters = [];
    const missing = []; // { name, commodity, weather }: a savings meter without its figure for the month
    const kwDrivers = [];
    const billNotes = [];
    const baselineMonths = new Set();
    input.meterResults.forEach(({ meter, result }) => {
      ((meter.baseline && meter.baseline.months) || []).forEach((baselineYm) => baselineMonths.add(baselineYm));
      const unit = DASH_ALERT_UNIT[meter.commodity];
      if (!unit) return;
      const name = meter.name || meter.commodity;
      const anyRow = (result.rows || []).find((r) => r.ym === ym);
      const row = anyRow && !anyRow.weatherMissing ? anyRow : null;
      if (!row) {
        if (!DELIVERY_COMMODITIES.has(meter.commodity)) missing.push({ name, commodity: meter.commodity, weather: !!anyRow });
        return;
      }
      hasMonth = true;
      savings += result.byYM[ym] || 0;
      const isElectric = meter.commodity === 'Electric';
      if (isElectric) {
        terms.kwh += row.kwhCostSav;
        terms.kw += row.kwCostSav;
      } else if (meter.commodity === 'Gas') {
        terms.therms += row.unitCostSav;
      } else {
        terms.gal += row.unitCostSav;
      }
      anyPinned = anyPinned || !!row.pinned;
      if (isElectric && row.blExpKW > 0 && row.bilKW > row.blExpKW) kwDrivers.push({ meterName: name, baselineKW: row.blExpKW, actualKW: row.bilKW });
      meters.push({
        meterId: meter.id,
        name,
        commodity: meter.commodity,
        unit,
        savings: result.byYM[ym] || 0,
        baselineUse: row.expUsage,
        actualUse: row.actUsage,
        baselineKW: isElectric && row.blExpKW > 0 ? row.blExpKW : null,
        actualKW: isElectric && row.blExpKW > 0 ? row.bilKW : null,
      });
      // A bill of the month that the bill-flag engine flags, or an estimated bill (computations/bill-flags.js).
      const bills = meter.bills || [];
      const flagSummary = typeof computeMeterFlagSummary === 'function' ? computeMeterFlagSummary(meter, bldg) : null;
      bills.forEach((bill, index) => {
        if (billMonth(bill, bills) !== ym) return;
        const label = name + ', ' + billFlagLabel(bill, bills, index);
        if (bill.estimated) billNotes.push(label + ': estimated bill, no real bill on file for part of the month');
        const flags = flagSummary && flagSummary.countedPerBill[bill.id];
        if (flags && flags.length) billNotes.push(billFlagLine(label, flags));
      });
    });
    const weatherByYm = typeof getWeatherForBuilding === 'function' ? getWeatherForBuilding(projId, bldg.id).byYm : null;
    return {
      bldgId: bldg.id,
      bldgName: bldg.name || 'Building',
      firstMeterId: input.meterResults[0].meter.id,
      ym,
      hasMonth,
      savings,
      terms,
      anyPinned,
      meters,
      missing,
      drivers: {
        kw: kwDrivers,
        weather: hasMonth ? dashWeatherAboveBaseline(weatherByYm, Array.from(baselineMonths), ym) : [],
        schedule: hasMonth ? dashHoursDriver(projId, bldg.name, ym) : null,
        bills: billNotes,
      },
    };
  });
}

// dashLatestMonthCause(row) -> { text, title }
// The main cause of a Latest month row, in words. The measured terms (kWh, kW, therms, gallons) are ranked by dollars: the largest loss first
// for a negative row, the largest gain for a positive row. text = the top term with its measured facts and ONE driver that belongs to that
// term (occupied hours, weather, or a set point change), plus the next term of the same direction. title = every term and every driver.
// Nothing is computed here except sums of the meter rows' use; the dollars are the term split of dashLatestMonthRows.
function dashLatestMonthCause(row) {
  const num = (v, digits) => (v == null || !isFinite(v) ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: digits || 0 }));
  const dollars = (v) => (Math.round(v) < 0 ? '−' : '+') + '$' + Math.abs(Math.round(v)).toLocaleString();
  const sum = (list, key) => list.reduce((total, m) => total + (m[key] || 0), 0);
  const ofCommodity = (commodity) => row.meters.filter((m) => m.commodity === commodity);
  const electric = ofCommodity('Electric');
  const kwMeters = electric.filter((m) => m.baselineKW != null);
  const useFacts = (list, unit) => (list.length ? num(sum(list, 'actualUse')) + ' ' + unit + ' vs ' + num(sum(list, 'baselineUse')) + ' ' + unit + ' baseline' : '');
  const TERMS = [
    { key: 'kwh', label: 'Electric kWh', facts: () => useFacts(electric, 'kWh') },
    { key: 'kw', label: 'Electric kW', facts: () => (kwMeters.length ? num(sum(kwMeters, 'actualKW')) + ' kW vs ' + num(sum(kwMeters, 'baselineKW')) + ' kW baseline' : '') },
    { key: 'therms', label: 'Gas', facts: () => useFacts(ofCommodity('Gas'), 'therms') },
    { key: 'gal', label: 'Propane', facts: () => useFacts(ofCommodity('Propane'), 'gal') },
  ];
  const loss = Math.round(row.savings) < 0;
  const ranked = TERMS.filter((t) => (loss ? Math.round(row.terms[t.key]) < 0 : Math.round(row.terms[t.key]) > 0)).sort((a, b) =>
    loss ? row.terms[a.key] - row.terms[b.key] : row.terms[b.key] - row.terms[a.key],
  );
  const d = row.drivers;
  const sp = d.schedule && d.schedule.setPoints;
  const hoursText = d.schedule && d.schedule.hours ? 'occupied hours ' + num(d.schedule.hours.cur) + ' vs ' + num(d.schedule.hours.base) + '/wk' : '';
  const weatherText = (metric) => {
    const w = d.weather.find((x) => x.metric === metric);
    return w ? metric + ' ' + num(w.value) + ' vs ' + num(w.max) + ' highest in the baseline' : '';
  };
  const setPointText = (heating) => {
    if (!sp) return '';
    const worse = heating ? sp.month.hMax > sp.base.h : sp.month.cMin < sp.base.c;
    return worse ? 'set points ' + sp.month.hMax + '/' + sp.month.cMin + ' vs ' + sp.base.h + '/' + sp.base.c + ' in the baseline' : '';
  };
  // The one driver of a term: it applies only to the energy terms (kWh cooling side, therms heating side) and only when that term is the loss.
  const driverOf = (key) => {
    if (!loss || (key !== 'kwh' && key !== 'therms')) return '';
    return hoursText || weatherText(key === 'kwh' ? 'CDD' : 'HDD') || setPointText(key === 'therms');
  };
  const itemText = (t, withDriver) => {
    const facts = t.facts();
    const extra = withDriver ? driverOf(t.key) : '';
    return t.label + ' ' + dollars(row.terms[t.key]) + (facts ? ': ' + facts : '') + (extra ? '; ' + extra : '');
  };
  const items = ranked.slice(0, loss ? 2 : 1).map((t, i) => itemText(t, i === 0));
  const present = Array.from(new Set(row.meters.map((m) => m.commodity.toLowerCase())));
  const partial = row.missing.length && row.hasMonth ? 'partial: ' + present.join(' and ') + ' only' : '';
  const body = items.join(' · ') || (row.hasMonth ? 'No savings or loss' : '');
  const text = [partial, body].filter(Boolean).join('; ') || '—';
  // The hover: every term and every driver found, and the bills to check.
  const lines = TERMS.filter((t) => Math.round(row.terms[t.key]) !== 0).map((t) => itemText(t, false));
  d.kw.forEach((k) => lines.push('Actual kW above the baseline kW, ' + k.meterName + ': ' + num(k.actualKW, 1) + ' kW now, ' + num(k.baselineKW, 1) + ' kW in the baseline'));
  if (loss) {
    ['CDD', 'HDD'].forEach((metric) => weatherText(metric) && lines.push('Weather: ' + weatherText(metric)));
    if (hoursText) lines.push('Schedule: ' + hoursText);
    if (setPointText(true)) lines.push('Heating ' + setPointText(true));
    if (setPointText(false)) lines.push('Cooling ' + setPointText(false));
    d.bills.forEach((note) => lines.push('Bill to check: ' + note));
  }
  if (row.anyPinned) lines.push('This month holds a stored figure; the terms show the contract formula.');
  return { text, title: lines.join('\n') };
}

// dashOpenMeterSource(projId, bldgId, meterId, tab): open the meter in Utility Data on its Bills tab or its Meter Performance tab.
// Navigation only (udGoToFlagged, maSetTab); nothing is written.
function dashOpenMeterSource(projId, bldgId, meterId, tab) {
  udGoToFlagged(null, projId, bldgId, meterId, true);
  if (tab === 'perf') maSetTab('perf', document.getElementById('proj-ud-body-' + projId));
}

// dashWireAlertLinks(projId): one click listener on the Latest month card; a row opens its building's first meter on Meter Performance.
function dashWireAlertLinks(projId) {
  const card = document.getElementById('dash-latest-' + projId);
  if (!card) return;
  card.addEventListener('click', (evt) => {
    const link = evt.target.closest('[data-dash-src]');
    if (!link || !card.contains(link)) return;
    evt.preventDefault();
    const d = link.dataset;
    dashOpenMeterSource(d.proj, d.bldg, d.meter, d.tab);
  });
}

// dashLatestMonthHtml(projId, rows) -> the Latest month card (dashLatestMonthRows), '' when no building has savings meters.
// Columns: Building | Savings $ | Main reason | Bills. Worst first. A row (or the building name) opens that building's first meter on its
// Meter Performance tab in Utility Data, where the full calculation is (buildMeterPerfTableHTML). No table is embedded here.
function dashLatestMonthHtml(projId, rows) {
  if (!rows || !rows.length) return '';
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const ym = rows[0].ym;
  const monthName = MONTHS[Number(ym.slice(5, 7)) - 1];
  const monthShort = monthName.slice(0, 3);
  const sorted = rows.slice().sort((a, b) => (a.hasMonth === b.hasMonth ? a.savings - b.savings : a.hasMonth ? -1 : 1));
  const cell = 'padding:8px 12px;font-size:13px;color:var(--text)';
  const body = sorted
    .map((r) => {
      const cause = dashLatestMonthCause(r);
      const money = (v) => savingsSign(v, 0, true) + '$' + Math.round(Math.abs(v)).toLocaleString();
      const color = savingsSignColor(r.savings, 0, 'var(--green)', 'var(--danger)', 'var(--text)');
      const names = r.missing.map((m) => (r.missing.filter((o) => o.commodity === m.commodity).length > 1 ? m.name : m.commodity));
      const billsText = r.missing.length
        ? '⚠ ' + Array.from(new Set(names)).join(', ') + ' ' + monthShort + (r.missing.every((m) => m.weather) ? ' waiting for weather' : ' not entered')
        : '✓';
      const billsTitle = r.missing.length
        ? r.missing.map((m) => m.name + (m.weather ? ': ' + monthName + ' waits for weather data' : ': ' + monthName + ' ' + ym.slice(0, 4) + ' bill not entered')).join('\n')
        : 'Every savings meter has its ' + monthName + ' bill';
      return (
        '<tr class="dash-latest-row" data-bldg="' + _escHtml(String(r.bldgId)) + '" data-dash-src="1" data-proj="' + _escHtml(String(projId)) +
        '" data-meter="' + _escHtml(String(r.firstMeterId)) + '" data-tab="perf" style="cursor:pointer" title="Open the Meter Performance of this building">' +
        '<td style="' + cell + ';font-weight:600"><a href="#" style="color:inherit;text-decoration:underline dotted">' + _escHtml(r.bldgName) + '</a></td>' +
        '<td style="' + cell + ';font-family:var(--mono);text-align:right;white-space:nowrap;color:' + color + '">' + (r.hasMonth ? money(r.savings) : '—') + '</td>' +
        '<td class="dash-latest-cause" style="' + cell + '" title="' + _escHtml(cause.title) + '">' + _escHtml(cause.text) + '</td>' +
        '<td class="dash-latest-bills" style="' + cell + ';white-space:nowrap" title="' + _escHtml(billsTitle) + '">' + _escHtml(billsText) + '</td></tr>'
      );
    })
    .join('');
  return `<div class="card" id="dash-latest-${_escHtml(String(projId))}" style="margin-bottom:16px">
    <div class="card-hdr"><span class="card-title">${monthName} ${ym.slice(0, 4)}: savings by building</span></div>
    <table class="dtbl" style="width:100%;font-size:13px">
      <thead><tr><th style="text-align:left">Building</th><th style="text-align:right;white-space:nowrap!important">Savings $</th><th style="text-align:left">Main reason</th><th style="text-align:left">Bills</th></tr></thead>
      <tbody>${body}</tbody>
    </table>
  </div>`;
}

// ── Savings Waterfall Chart ──
// ecmData: optional { total, count, ecms } from getProjectEcmTotal()
function renderSavingsWaterfall(projId, baseline, actual, savings, isNormalized, ecmData) {
  const canvas = document.getElementById('dash-waterfall-canvas-' + projId);
  if (!canvas || !baseline || baseline <= 0) return;

  // Destroy previous chart instance if it exists
  if (canvas._wfChart) {
    canvas._wfChart.destroy();
    canvas._wfChart = null;
  }

  const fmt$ = (n) => '$' + Math.round(Math.abs(n)).toLocaleString();
  const fmtPct = (n, base) => (base > 0 ? ((n / base) * 100).toFixed(1) + '%' : '');

  // Clamp actual cost — can't go below 0 or above baseline for chart purposes
  const actualCost = Math.max(0, actual > 0 ? actual : baseline - savings);
  const savingsAmt = baseline - actualCost;
  const savingsIncrease = savingsAmt < 0; // cost went up

  // Determine whether to use ECM-level breakdown or the single savings bar.
  // Use ECM breakdown when: there are saved ECMs AND they have non-zero savings.
  const ecmList = ecmData && ecmData.ecms && ecmData.ecms.length > 0 ? ecmData.ecms : null;
  const useEcmBars = ecmList !== null && !savingsIncrease;

  let labels, data, bgColors, borderColors;

  if (useEcmBars) {
    // Waterfall with individual ECM bars between Baseline and Actual:
    //   Baseline → ECM1 drop → ECM2 drop → … → Actual
    // Each ECM bar is a floating [base,top] segment descending from baseline.
    labels = ['Baseline'];
    data = [[0, baseline]];
    bgColors = ['rgba(74,158,255,0.85)'];
    borderColors = ['#4a9eff'];

    // ECM color palette (purple tones for projected savings)
    const ecmColors = [
      'rgba(167,139,250,0.85)',
      'rgba(196,132,252,0.85)',
      'rgba(139,92,246,0.85)',
      'rgba(217,70,239,0.85)',
      'rgba(236,72,153,0.85)',
    ];
    const ecmBorders = ['#a78bfa', '#c084fc', '#8b5cf6', '#d946ef', '#ec4899'];

    let runningTop = baseline;
    ecmList.forEach((ecm, i) => {
      const out = ecm.outputs || {};
      const sav = Math.max(
        0,
        parseFloat(
          out.annual_savings_dollars ||
            out.total_savings_dollar ||
            out.annual_cost_saved ||
            out.annual_savings_dollar ||
            0,
        ),
      );
      if (sav <= 0) return;
      const tmplName =
        (typeof ECM_TEMPLATES !== 'undefined' && ECM_TEMPLATES[ecm.templateId]
          ? ECM_TEMPLATES[ecm.templateId].name
          : ecm.templateId) + (ecm.buildingName ? ' (' + ecm.buildingName + ')' : '');
      labels.push(tmplName);
      const segBase = runningTop - sav;
      data.push([segBase, runningTop]);
      const ci = i % ecmColors.length;
      bgColors.push(ecmColors[ci]);
      borderColors.push(ecmBorders[ci]);
      runningTop = segBase;
    });

    // Actual bar
    labels.push('Actual');
    data.push([0, actualCost]);
    bgColors.push('rgba(74,158,255,0.85)');
    borderColors.push('#4a9eff');
  } else {
    // Standard 3-bar waterfall: Baseline | Savings/Increase | Actual
    labels = ['Baseline', savingsIncrease ? 'Cost Increase' : 'Energy Savings', 'Actual'];
    data = [[0, baseline], savingsIncrease ? [baseline, actualCost] : [actualCost, baseline], [0, actualCost]];
    bgColors = [
      'rgba(74,158,255,0.85)',
      savingsIncrease ? 'rgba(239,68,68,0.80)' : 'rgba(34,197,94,0.85)',
      'rgba(74,158,255,0.85)',
    ];
    borderColors = ['#4a9eff', savingsIncrease ? '#ef4444' : '#22c55e', '#4a9eff'];
  }

  const ctx = canvas.getContext('2d');
  canvas._wfChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Value',
          data,
          backgroundColor: bgColors,
          borderColor: borderColors,
          borderWidth: 1,
          borderRadius: 3,
          borderSkipped: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 24, right: 12, bottom: 4, left: 8 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(ctx) {
              const [base, top] = ctx.raw;
              const val = Math.abs(top - base);
              const idx = ctx.dataIndex;
              const lastIdx = data.length - 1;
              if (idx === 0) return 'Baseline Annual Cost: ' + fmt$(val);
              if (idx === lastIdx) return 'Actual Annual Cost: ' + fmt$(val);
              if (!useEcmBars) {
                const pct = fmtPct(val, baseline);
                return (savingsIncrease ? 'Cost Increase: +' : 'Savings: ') + fmt$(val) + (pct ? ' (' + pct + ')' : '');
              }
              // ECM bar
              const pct = fmtPct(val, baseline);
              return 'ECM Savings: -' + fmt$(val) + (pct ? ' (' + pct + ' of baseline)' : '');
            },
            title(ctx) {
              return ctx[0].label;
            },
          },
          padding: 10,
          cornerRadius: 6,
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: 'var(--text2)',
            font: { size: 11 },
            maxRotation: useEcmBars ? 30 : 0,
          },
          border: { color: 'rgba(255,255,255,0.08)' },
        },
        y: {
          min: 0,
          max: Math.ceil(baseline * 1.05),
          grid: { color: 'rgba(255,255,255,0.06)' },
          ticks: {
            color: 'var(--text3)',
            font: { size: 10 },
            callback: (v) => '$' + (v >= 1000 ? (v / 1000).toFixed(0) + 'K' : v),
            maxTicksLimit: 6,
          },
          border: { color: 'rgba(255,255,255,0.08)' },
        },
      },
    },
    plugins: [
      {
        // Draw value labels above/on bars and connector lines
        id: 'waterfallLabels',
        afterDraw(chart) {
          const {
            ctx: c,
            scales: { y },
          } = chart;
          const meta = chart.getDatasetMeta(0);
          c.save();
          c.font = '600 11px var(--sans, system-ui)';
          c.textAlign = 'center';
          const lastIdx = data.length - 1;
          meta.data.forEach((bar, i) => {
            const [base, top] = data[i];
            const val = Math.abs(top - base);
            let label = '';
            if (i === 0) {
              label = fmt$(val);
            } else if (i === lastIdx) {
              label = fmt$(val);
            } else if (useEcmBars) {
              label = '-' + fmt$(val);
            } else {
              label = (savingsIncrease ? '+' : '-') + fmt$(val) + ' (' + fmtPct(val, baseline) + ')';
            }
            // Color: green for ECM savings bars, same logic as before for standard bars
            if (i === 0 || i === lastIdx) {
              c.fillStyle = SharedCharts.textColor();
            } else if (useEcmBars) {
              c.fillStyle = '#c084fc';
            } else {
              c.fillStyle = savingsIncrease ? '#ef4444' : '#22c55e';
            }
            const barTop = y.getPixelForValue(Math.max(base, top));
            c.fillText(label, bar.x, barTop - 6);
          });
          // Connector lines between bars
          c.strokeStyle = 'rgba(148,163,184,0.35)';
          c.lineWidth = 1;
          c.setLineDash([4, 3]);
          for (let i = 0; i < meta.data.length - 1; i++) {
            const curr = meta.data[i];
            const next = meta.data[i + 1];
            // Connect right edge of current bar to starting height of next bar
            const [cBase, cTop] = data[i];
            const connectY = y.getPixelForValue(Math.min(cBase, cTop));
            const x1 = curr.x + curr.width / 2;
            const x2 = next.x - next.width / 2;
            c.beginPath();
            c.moveTo(x1, connectY);
            c.lineTo(x2, connectY);
            c.stroke();
          }
          c.setLineDash([]);
          c.restore();
        },
      },
    ],
  });
}

// ── Dashboard Calendar ──
let _dashCalMonth = null;

function renderDashCalendar(projId) {
  const wrap = document.getElementById('dash-cal-inner-' + projId);
  if (!wrap) return;
  const p = projects.find((x) => x.id === projId);
  if (!p) {
    wrap.innerHTML = '';
    return;
  }
  const now = new Date();
  if (!_dashCalMonth) _dashCalMonth = { year: now.getFullYear(), month: now.getMonth() };
  const { year, month } = _dashCalMonth;
  const monthName = new Date(year, month).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  // Collect events for this month
  const events = [];
  (p.meetings || []).forEach((m) => {
    const d = new Date(m.date);
    if (d.getFullYear() === year && d.getMonth() === month) {
      events.push({
        day: d.getDate(),
        label: (m.type === 'agenda' ? 'Agenda' : 'Minutes') + ': ' + (m.projectNickname || 'Meeting'),
        color: 'var(--accent)',
        type: 'meeting',
      });
    }
  });
  (p.recurringMeetings || [])
    .filter((r) => r.active)
    .forEach((r) => {
      if (typeof getNthWeekdayOfMonth === 'function') {
        const meetDate = getNthWeekdayOfMonth(year, month, r.nthWeek, r.weekday);
        if (meetDate) {
          const d = meetDate.getDate();
          if (!events.some((e) => e.day === d && e.type === 'meeting')) {
            events.push({
              day: d,
              label: 'Recurring: ' + (r.time || ''),
              color: 'var(--accent)',
              type: 'meeting',
            });
          }
        }
      }
    });
  (typeof tasks !== 'undefined' ? tasks : [])
    .filter((t) => t.projId === projId && t.due)
    .forEach((t) => {
      const d = new Date(t.due + 'T12:00:00');
      if (d.getFullYear() === year && d.getMonth() === month) {
        events.push({
          day: d.getDate(),
          label: t.text || 'Task',
          color: 'var(--amber)',
          type: 'task',
        });
      }
    });
  (p.districtCalendar || []).forEach((ev) => {
    const d = new Date(ev.date + 'T12:00:00');
    if (d.getFullYear() === year && d.getMonth() === month) {
      events.push({
        day: d.getDate(),
        label: ev.name,
        color: 'var(--teal)',
        type: 'district',
      });
    }
  });

  // Build calendar grid
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const dayNames = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  let cells = dayNames
    .map(
      (d) =>
        `<div style="text-align:center;font-size:10px;font-weight:700;color:var(--text3);padding:4px 0">${d}</div>`,
    )
    .join('');
  for (let i = 0; i < firstDay; i++) cells += '<div></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const dayEvents = events.filter((e) => e.day === d);
    const isToday = d === now.getDate() && month === now.getMonth() && year === now.getFullYear();
    const dots = dayEvents
      .slice(0, 3)
      .map(
        (e) =>
          `<span style="display:inline-block;width:5px;height:5px;border-radius:50%;background:${e.color}"></span>`,
      )
      .join('');
    cells += `<div style="text-align:center;padding:4px 2px;cursor:${dayEvents.length ? 'pointer' : 'default'};border-radius:6px;${isToday ? 'background:var(--accent-dim);font-weight:700;color:var(--accent)' : ''}" onclick="dashCalShowDay(${projId},${year},${month},${d})">
            <div style="font-size:12px">${d}</div>
            ${dots ? `<div style="display:flex;gap:2px;justify-content:center;margin-top:1px">${dots}</div>` : ''}
          </div>`;
  }

  wrap.innerHTML = `<div class="card">
          <div class="card-hdr" style="justify-content:space-between">
            <button class="btn btn-ghost btn-sm" onclick="dashCalNav(${projId},-1)">◀</button>
            <span class="card-title" style="font-size:13px">${monthName}</span>
            <button class="btn btn-ghost btn-sm" onclick="dashCalNav(${projId},1)">▶</button>
          </div>
          <div style="padding:8px 12px;display:grid;grid-template-columns:repeat(7,1fr);gap:2px">${cells}</div>
          <div id="dash-cal-detail-${projId}" style="padding:0 12px 12px;font-size:12px"></div>
        </div>`;
}

function dashCalNav(projId, dir) {
  if (!_dashCalMonth)
    _dashCalMonth = {
      year: new Date().getFullYear(),
      month: new Date().getMonth(),
    };
  _dashCalMonth.month += dir;
  if (_dashCalMonth.month > 11) {
    _dashCalMonth.month = 0;
    _dashCalMonth.year++;
  }
  if (_dashCalMonth.month < 0) {
    _dashCalMonth.month = 11;
    _dashCalMonth.year--;
  }
  renderDashCalendar(projId);
}

function dashCalShowDay(projId, year, month, day) {
  const wrap = document.getElementById('dash-cal-detail-' + projId);
  if (!wrap) return;
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  const events = [];
  (p.meetings || []).forEach((m) => {
    const d = new Date(m.date);
    if (d.getFullYear() === year && d.getMonth() === month && d.getDate() === day)
      events.push({
        label: (m.type === 'agenda' ? '📋 Agenda' : '📝 Minutes') + ': ' + (m.projectNickname || 'Meeting'),
        color: 'var(--accent)',
      });
  });
  (p.recurringMeetings || [])
    .filter((r) => r.active)
    .forEach((r) => {
      if (typeof getNthWeekdayOfMonth === 'function') {
        const meetDate = getNthWeekdayOfMonth(year, month, r.nthWeek, r.weekday);
        if (meetDate && meetDate.getDate() === day)
          events.push({
            label: '🔄 Recurring meeting ' + (r.time || ''),
            color: 'var(--accent)',
          });
      }
    });
  (typeof tasks !== 'undefined' ? tasks : [])
    .filter((t) => t.projId === projId && t.due)
    .forEach((t) => {
      const d = new Date(t.due + 'T12:00:00');
      if (d.getFullYear() === year && d.getMonth() === month && d.getDate() === day)
        events.push({ label: '✅ ' + t.text, color: 'var(--amber)' });
    });
  (p.districtCalendar || []).forEach((ev) => {
    const d = new Date(ev.date + 'T12:00:00');
    if (d.getFullYear() === year && d.getMonth() === month && d.getDate() === day)
      events.push({ label: '🗓️ ' + ev.name, color: 'var(--teal)' });
  });
  if (!events.length) {
    wrap.innerHTML = '';
    return;
  }
  const dateStr = new Date(year, month, day).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  wrap.innerHTML = `<div style="border-top:1px solid var(--border);padding-top:8px;margin-top:4px">
          <div style="font-size:11px;font-weight:700;color:var(--text3);margin-bottom:4px">${dateStr}</div>
          ${events.map((e) => `<div style="padding:3px 0;color:var(--text2)"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${e.color};margin-right:6px"></span>${e.label}</div>`).join('')}
        </div>`;
}

function calcAutoProgress(projId) {
  const p = projects.find((x) => x.id === projId);
  if (!p || !p.start || !p.end) return 0;
  const start = new Date(p.start + 'T00:00:00');
  const end = new Date(p.end + 'T00:00:00');
  const now = new Date();
  if (isNaN(start) || isNaN(end) || end <= start) return 0;
  if (now >= end) return 100;
  if (now <= start) return 0;
  return Math.round(((now - start) / (end - start)) * 100);
}
// The ONE project-progress value: computed from the dates on every read, never
// stored on load (a stored value only matters when the user typed a higher one).
// Every bar, input and report reads this; a page load writes nothing.
function projectProgress(p) {
  if (!p) return 0;
  return Math.max(calcAutoProgress(p.id), p.progress || 0);
}
function updateProg(id, val) {
  const p = projects.find((p) => p.id === id);
  if (!p) return;
  const auto = calcAutoProgress(id);
  const n = Math.max(auto, Math.max(0, Math.min(100, parseInt(val) || 0)));
  p.progress = n;
  const f = document.getElementById('hpf');
  if (f) f.style.width = n + '%';
  const inp = document.querySelector('.pd-prog-input');
  if (inp && parseInt(inp.value) !== n) inp.value = n;
  sset('en_projects', projects);
  renderProjTable();
}
/* ── COMMODITY TYPES ── */
const ALL_COMMODITIES = ['Electric', 'Gas', 'Water', 'Steam', 'Sewer', 'Stormwater', 'Propane'];
// Commodities bought by delivery, not billed every month. Their last bill date says nothing about missing monthly bills.
const DELIVERY_COMMODITIES = new Set(['Propane']);

function isShownCommodity(projectId, commodity) {
  // Fix 35571527-p0: unrecognized commodities ('Unknown', '', null) are never
  // toggled by the shownCommodities UI (only the 7 ALL_COMMODITIES types are),
  // so they must always be shown — never hidden by this filter.
  if (!ALL_COMMODITIES.includes(commodity)) return true;
  const p = projects.find((x) => String(x.id) === String(projectId));
  if (!p || !Array.isArray(p.shownCommodities)) return true;
  return p.shownCommodities.includes(commodity);
}

function isCalcCommodity(projectId, commodity) {
  const p = projects.find((x) => String(x.id) === String(projectId));
  if (!p || !Array.isArray(p.calcCommodities)) return true;
  return p.calcCommodities.includes(commodity);
}

/* ── PROJECT SUB-TABS ──
   A project tab can hold labeled sections (pill buttons at the top of the tab). The ONE list of them is
   PROJ_SUBTABS. The first entry of each list is the section the tab opens on. projTabResolve() is the ONE
   place that turns any tab id (a tab, or a section that used to be its own tab) into { tab, sub }. Saved tab
   ids, ?tab= links, report "Edit" links and sPTab() calls all go through it. */
const PROJ_SUBTABS = {
  'eq-matrix': [
    { id: 'matrix', label: 'Equipment Matrix' },
    { id: 'facility-audit', label: 'Facility Audit' },
    { id: 'setpoints', label: 'Set Points' },
    { id: 'bas-trends', label: 'BAS Trends' },
    { id: 'bas-alarms', label: 'BAS Alarms' },
  ],
  dashboard: [
    { id: 'overview', label: 'Overview' },
    { id: 'contacts', label: 'Contacts' },
    { id: 'hours', label: 'Hours' },
    { id: 'docs', label: 'Documents' },
  ],
  'cost-estimate': [
    { id: 'estimate', label: 'Cost Estimate' },
    { id: 'budget', label: 'Budget' },
  ],
};
function projTabResolve(id) {
  if (PROJ_SUBTABS[id]) return { tab: id, sub: null };
  for (const tab of Object.keys(PROJ_SUBTABS)) {
    if (PROJ_SUBTABS[tab].some((s) => s.id === id)) return { tab, sub: id };
  }
  return { tab: id, sub: null };
}
// The pane element id of a section. The first section's pane wraps the tab's original content.
function projSubPaneId(tab, sub) {
  return sub === PROJ_SUBTABS[tab][0].id ? 'ptab-sub-' + sub : 'ptab-' + sub;
}
function _projSubKey(projId, tab) {
  return 'ch_lastProjSub_' + projId + '_' + tab;
}
// The section a tab shows for a project: the one asked for, else the last one used, else the first.
function projSubCurrent(projId, tab, wanted) {
  const list = PROJ_SUBTABS[tab] || [];
  if (!list.length) return null;
  const saved = wanted || localStorage.getItem(_projSubKey(projId, tab));
  return list.some((s) => s.id === saved) ? saved : list[0].id;
}
// True when the section is on screen now (tab open and section chosen).
function projSubIsActive(projId, tab, sub) {
  return (
    String(window._activeProjId) === String(projId) &&
    window._activeProjTab === tab &&
    projSubCurrent(projId, tab) === sub
  );
}
// ' on' for the pane of the section that is current, else ''. renderDetail uses it so a rebuilt tab matches its pill bar.
function _projSubOn(projId, tab, sub) {
  return projSubCurrent(projId, tab) === sub ? ' on' : '';
}
function _projSubbarHTML(projId, tab) {
  const cur = projSubCurrent(projId, tab);
  return (
    '<div class="ptab-subbar" role="tablist" aria-label="Sections">' +
    PROJ_SUBTABS[tab]
      .map(
        (s) =>
          `<button type="button" class="ptpill${s.id === cur ? ' sel' : ''}" role="tab" aria-selected="${s.id === cur}" data-sub="${s.id}" onclick="sPTab('${tab}',null,'${s.id}')">${s.label}</button>`,
      )
      .join('') +
    '</div>'
  );
}

/* ── PROJECT TAB ORDER (draggable) ── */
// Fix 35571527: notes, tasks merged into Dashboard; savedbills merged into Utility Data.
// These IDs are retained in PROJ_TABS_DEFAULT for backward compat (stored tab orders)
// but hidden from the visible bar — their content now appears in the merged tabs.
const PROJ_TABS_HIDDEN = new Set(['notes', 'tasks', 'savedbills']);
const PROJ_TABS_DEFAULT = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'utility', label: 'Utility Data' },
  { id: 'savedbills', label: 'Saved Bills' },
  { id: 'eq-matrix', label: 'Equipment Matrix' },
  { id: 'hvacload', label: 'HVAC Load Estimate' },
  { id: 'savings', label: 'Energy Savings' },
  { id: 'energygfx', label: 'Energy Graphics' },
  { id: 'district', label: 'Calendar' },
  { id: 'cost-estimate', label: 'Cost Estimate' },
  // Fix 128f49b2: Project Settings moved to the END of the bar (settings tabs
  // conventionally sit last). It used to sit mid-bar (before Cost Estimate) purely
  // because it was appended here before Cost Estimate was added later — no design
  // intent. See the ch_projTabOrder_settingsLast migration below for existing users.
  { id: 'settings', label: 'Project Settings' },
  // Backward-compat: merged tabs — retained so stored orders stay valid
  { id: 'notes', label: 'Notes' },
  { id: 'tasks', label: 'Tasks' },
];
function _getProjTabOrder() {
  try {
    const o = JSON.parse(localStorage.getItem('ch_projTabOrder'));
    if (Array.isArray(o)) {
      const valid = new Set(PROJ_TABS_DEFAULT.map((t) => t.id));
      const filtered = o.filter((id) => valid.has(id));
      if (filtered.length) {
        // Append any tabs from PROJ_TABS_DEFAULT that are missing from the stored order.
        // This ensures new tabs (e.g. "budget") automatically appear for projects
        // that were created before the tab was added.
        const storedSet = new Set(filtered);
        const missing = PROJ_TABS_DEFAULT.map((t) => t.id).filter((id) => !storedSet.has(id));
        return filtered.concat(missing);
      }
    }
  } catch (e) {}
  return PROJ_TABS_DEFAULT.map((t) => t.id);
}
function _saveProjTabOrder(order) {
  localStorage.setItem('ch_projTabOrder', JSON.stringify(order));
}
function _getProjTabHTML() {
  const order = _getProjTabOrder();
  const activeTab = window._activeProjTab || 'dashboard';
  return order
    .map((id) => {
      // Fix 35571527: hide merged tabs from the tab bar
      if (PROJ_TABS_HIDDEN.has(id)) return '';
      const t = PROJ_TABS_DEFAULT.find((x) => x.id === id);
      if (!t) return '';
      return `<button class="pdt${id === activeTab ? ' active' : ''}" role="tab" aria-selected="${id === activeTab}" draggable="true" data-tab="${id}" onclick="sPTab('${id}',this)"><span class="tab-lbl">${t.label}</span></button>`;
    })
    .join('');
}
// Project tabs render in the header's second row (#pdTabBar inside #hdrTabs), the project info bar in row 1 (#hdrProjBar). Tabs are text-only and
// wrap to a second line when the row is full, so there is no width equalizing, scrolling or arrows.
// Show the open project's info bar and tabs in the header in place of the department tab; show the
// department tab again when no project is open. Called after every change to what is visible.
// Info bar full-text tooltip: when the bar is cut short with an ellipsis (1280 px and wider), hovering the empty cut area shows all of it.
function _phcFullTitle(projId) {
  const el = document.getElementById('phc-info-' + projId);
  if (el) el.title = el.textContent.replace(/\s+/g, ' ').trim();
}
// Tab strip overflow arrows: a left/right arrow shows only on the side that has hidden tabs. One function decides it (used by the
// update, the tests). A click scrolls the strip by about one strip width. Active-tab scroll-into-view is in sPTab.
function _tabArrowState(scrollLeft, clientWidth, scrollWidth) {
  const max = scrollWidth - clientWidth;
  return { left: max > 1 && scrollLeft > 1, right: max > 1 && scrollLeft < max - 1 };
}
function _tabArrowsUpdate() {
  const nav = document.getElementById('pdTabScroll');
  const l = document.getElementById('hdrTabsL');
  const r = document.getElementById('hdrTabsR');
  if (!nav || !l || !r) return;
  const st = _tabArrowState(nav.scrollLeft, nav.clientWidth, nav.scrollWidth);
  l.hidden = !st.left;
  r.hidden = !st.right;
}
function _tabArrowsInit() {
  const nav = document.getElementById('pdTabScroll');
  if (!nav || nav._arrowsWired) return;
  nav._arrowsWired = true;
  nav.addEventListener('scroll', _tabArrowsUpdate, { passive: true });
  window.addEventListener('resize', _tabArrowsUpdate);
  document.getElementById('hdrTabsL').addEventListener('click', () => nav.scrollBy({ left: -nav.clientWidth, behavior: 'smooth' }));
  document.getElementById('hdrTabsR').addEventListener('click', () => nav.scrollBy({ left: nav.clientWidth, behavior: 'smooth' }));
}
function _syncHeaderTabs() {
  const bar = document.getElementById('hdrTabs');
  const info = document.getElementById('hdrProjBar');
  if (!bar || !info) return;
  const detail = document.getElementById('projDetailView');
  const view = document.getElementById('view-projects');
  const open = !!(window._activeProjId && detail && detail.style.display !== 'none' && view && view.classList.contains('active'));
  bar.style.display = open ? 'flex' : 'none';
  info.style.display = open ? 'flex' : 'none';
  const top = bar.closest('.topbar');
  if (top) top.classList.toggle('has-tabs', open);
  _tabArrowsInit();
  _tabArrowsUpdate();
}

// Account menu on the initials badge. "Switch or add account" and "Log out" both run the one sign-out flow
// (signOut -> CH_AUTH.signOut -> index.html sign-in form); there is no multi-session support.
function _userMenuEls() {
  return { btn: document.getElementById('topUser'), menu: document.getElementById('userMenu') };
}
function closeUserMenu(refocus) {
  const { btn, menu } = _userMenuEls();
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  btn.setAttribute('aria-expanded', 'false');
  if (refocus) btn.focus();
}
function toggleUserMenu() {
  const { btn, menu } = _userMenuEls();
  if (!menu.hidden) return closeUserMenu(false);
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  const first = menu.querySelector('button');
  if (first) first.focus();
}
document.addEventListener('click', (e) => {
  const { menu } = _userMenuEls();
  if (menu && !menu.hidden && !e.target.closest('.user-wrap')) closeUserMenu(false);
});
document.addEventListener('keydown', (e) => {
  const { menu } = _userMenuEls();
  if (!menu || menu.hidden) return;
  const items = [...menu.querySelectorAll('button')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); closeUserMenu(true); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  else if (e.key === 'Tab') closeUserMenu(false);
});

function _initTabDrag() {
  const bar = document.getElementById('pdTabBar');
  if (!bar || bar._dragWired) return; // #pdTabBar persists across renders: wire once
  bar._dragWired = true;
  let dragId = null;
  bar.addEventListener('dragstart', (e) => {
    const btn = e.target.closest('.pdt');
    if (!btn) return;
    dragId = btn.dataset.tab;
    btn.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  bar.addEventListener('dragend', (e) => {
    const btn = e.target.closest('.pdt');
    if (btn) btn.classList.remove('dragging');
    bar.querySelectorAll('.pdt').forEach((b) => b.classList.remove('drag-over'));
    dragId = null;
  });
  bar.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const btn = e.target.closest('.pdt');
    bar.querySelectorAll('.pdt').forEach((b) => b.classList.remove('drag-over'));
    if (btn && btn.dataset.tab !== dragId) btn.classList.add('drag-over');
  });
  bar.addEventListener('drop', (e) => {
    e.preventDefault();
    const btn = e.target.closest('.pdt');
    if (!btn || !dragId) return;
    const dropId = btn.dataset.tab;
    if (dropId === dragId) return;
    const order = _getProjTabOrder();
    const fromIdx = order.indexOf(dragId),
      toIdx = order.indexOf(dropId);
    if (fromIdx < 0 || toIdx < 0) return;
    order.splice(fromIdx, 1);
    order.splice(toIdx, 0, dragId);
    _saveProjTabOrder(order);
    bar.innerHTML = _getProjTabHTML();
  });
}

// ── Project-level panel toggle for Projects page header ──
let _pdProjPanel = {}; // projId -> 'baseline'|'savproj'|'perf'|null
function toggleProjDetailPanel(projId, panelKey) {
  const cur = _pdProjPanel[projId];
  _pdProjPanel[projId] = cur === panelKey ? null : panelKey;
  // Update button highlight states
  ['baseline', 'savproj', 'perf'].forEach((k) => {
    const btn = document.getElementById('pd-proj-' + k + '-btn-' + projId);
    if (btn) {
      btn.style.borderColor = _pdProjPanel[projId] === k ? 'var(--em)' : '';
      btn.style.color = _pdProjPanel[projId] === k ? 'var(--em)' : '';
    }
  });
  const content = document.getElementById('pd-proj-panel-content-' + projId);
  const tabsCard = document.getElementById('pd-tabs-card-' + projId);
  if (!content) return;
  if (!_pdProjPanel[projId]) {
    _syncProjPanelTabs(projId);
    content.style.display = 'none';
    content.innerHTML = '';
    // Restore tab content visibility when panel closes
    // 'flex', not '': the card's own inline style is display:flex (a column the tab panes scroll inside).
    // Clearing it left a block box, the pane grew to its content and the page could no longer scroll.
    if (tabsCard) tabsCard.style.display = 'flex';
    return;
  }
  // Hide tab content when project panel is open
  if (tabsCard) tabsCard.style.display = 'none';
  content.style.display = 'block';
  content.style.maxHeight = 'none';
  content.innerHTML = '<div style="padding:20px;font-size:12px;color:var(--text2)">Aggregating project data...</div>';
  _syncProjPanelTabs(projId);
  // Reuse the same rendering logic as Utility Data page project panels
  const savedProjId = udSelProjId;
  const savedPanel = _udProjPanel;
  udSelProjId = projId;
  _udProjPanel = _pdProjPanel[projId];
  renderUDProjAggPanel(content);
  udSelProjId = savedProjId;
  _udProjPanel = savedPanel;
  // A close bar on top: the panel replaces the tab page, so say so and give a way back (D55).
  const _pnLabel = { baseline: 'Project Baseline', savproj: 'Projected Savings', perf: 'Project Performance' }[_pdProjPanel[projId]] || 'panel';
  content.insertAdjacentHTML(
    'afterbegin',
    `<div style="display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--border);background:var(--s1)"><button class="btn btn-ghost btn-sm" onclick="toggleProjDetailPanel(${projId},'${_pdProjPanel[projId]}')" title="Close this panel and go back to the tab you were on">\u2190 Back to tabs</button><span style="font-size:11px;color:var(--text3)">Showing the ${_pnLabel} panel in place of the tab page. Click a tab above to leave it.</span></div>`,
  );
}
// While a header panel (Project Baseline / Projected Savings / Project Performance) covers the tab page, no project tab looks active.
function _syncProjPanelTabs(projId) {
  const bar = document.getElementById('pdTabBar');
  if (bar) bar.classList.toggle('panel-open', !!_pdProjPanel[projId]);
}

const FULLWIN_TABS = ['savings', 'hvacload', 'utility', 'energygfx'];
// Show one section of a tab (pill + pane) and start it.
const PROJ_SUB_INIT = {
  matrix: (id) => typeof initEquipMatrix === 'function' && initEquipMatrix(id),
  'facility-audit': (id) => typeof initFacilityAuditTab === 'function' && initFacilityAuditTab(id),
  setpoints: (id) => renderSetpointsTab(id),
  'bas-trends': (id) => typeof btInitView === 'function' && btInitView(id),
  'bas-alarms': (id) => typeof baInitView === 'function' && baInitView(id),
  overview: (id) => initDashboardTab(id),
  hours: (id) => initHoursTab(id),
  docs: (id) => renderDocsSubTab(window._docsSubTab || 'meetings', id),
  estimate: (id) => typeof initCostEstimateTab === 'function' && initCostEstimateTab(id),
  budget: (id) => initBudgetTab(id),
};
function _projSubShow(tab, sub, p) {
  const root = document.getElementById('ptab-' + tab);
  if (!root) return;
  PROJ_SUBTABS[tab].forEach((s) => {
    const pane = document.getElementById(projSubPaneId(tab, s.id));
    if (pane) pane.classList.toggle('on', s.id === sub);
  });
  root.querySelectorAll('.ptab-subbar [data-sub]').forEach((b) => {
    const on = b.dataset.sub === sub;
    b.classList.toggle('sel', on);
    b.setAttribute('aria-selected', String(on));
  });
  if (PROJ_SUB_INIT[sub]) PROJ_SUB_INIT[sub](p.id);
}
// Open a project tab. `sub` (optional) picks a section inside it. A tab id that is now a section of another
// tab (see PROJ_SUBTABS) opens that section.
function sPTab(tab, el, sub) {
  const _res = projTabResolve(tab);
  tab = _res.tab;
  sub = sub || _res.sub;
  el = el || document.querySelector('.pdt[data-tab="' + tab + '"]');
  document.querySelectorAll('.ptab').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.pdt').forEach((b) => {
    b.classList.remove('active');
    b.setAttribute('aria-selected', 'false');
  });
  document.getElementById('ptab-' + tab).classList.add('active');
  el?.classList.add('active');
  if (el) {
    el.setAttribute('aria-selected', 'true');
    // The strip scrolls sideways when the tabs do not fit: keep the active tab reachable.
    if (el.scrollIntoView) el.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    _tabArrowsUpdate();
  }
  // Close any open project-level or building-level panels when switching tabs
  if (window._activeProjId) {
    if (_pdProjPanel[window._activeProjId])
      toggleProjDetailPanel(window._activeProjId, _pdProjPanel[window._activeProjId]);
    if (projUDSelPanel[window._activeProjId]) {
      projUDSelPanel[window._activeProjId] = null;
      const bldgId = projUDSelBldg[window._activeProjId];
      if (bldgId) renderProjUDBody(window._activeProjId, bldgId);
    }
  }
  // Always use compact header — full hero is hidden on all tabs
  const hero = document.querySelector('.pd-hero');
  const compact = document.getElementById('pd-hero-compact');
  if (hero) hero.style.display = 'none';
  const p = projects.find((x) => x.id === window._activeProjId);
  if (!p) return;
  if (tab === 'utility') initProjUDTab(p.id);
  if (tab === 'savedbills') renderProjSavedBills(p.id);
  if (tab === 'savings') initSavingsTab(p.id);
  if (tab === 'hvacload') requestAnimationFrame(() => initHvacLoadTab(p.id));
  if (tab === 'energygfx') egfxRefresh(p.id);
  if (tab === 'district') {
    renderDistCalTable(p.id);
    if (typeof pcalRender === 'function') pcalRender(p.id);
    if (typeof pcalAutoSync === 'function') pcalAutoSync(p.id);
    if (typeof basRender === 'function') basRender(p.id);
  }
  if (PROJ_SUBTABS[tab]) {
    const _cur = projSubCurrent(p.id, tab, sub);
    localStorage.setItem(_projSubKey(p.id, tab), _cur);
    window._activeProjTab = tab; // set before the section starts: section code asks projSubIsActive()
    _projSubShow(tab, _cur, p);
  }
  window._activeProjTab = tab;
  // Persist per-project last-used tab so it survives page reloads.
  if (window._activeProjId != null) {
    localStorage.setItem('ch_lastProjTab_' + window._activeProjId, tab);
  }
  saveProjSession();
  chViewChanged();
}

function toggleProjCommodityShown(projId, commodity, checked) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  if (!Array.isArray(p.shownCommodities)) p.shownCommodities = [...ALL_COMMODITIES];
  if (checked) {
    if (!p.shownCommodities.includes(commodity)) p.shownCommodities.push(commodity);
  } else {
    p.shownCommodities = p.shownCommodities.filter((c) => c !== commodity);
  }
  sset('en_projects', projects);
  showToast(commodity + ' visibility ' + (checked ? 'on' : 'off') + ' ✓');
}

function toggleProjCommodityCalc(projId, commodity, checked) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  if (!Array.isArray(p.calcCommodities)) p.calcCommodities = [...ALL_COMMODITIES];
  if (checked) {
    if (!p.calcCommodities.includes(commodity)) p.calcCommodities.push(commodity);
  } else {
    p.calcCommodities = p.calcCommodities.filter((c) => c !== commodity);
  }
  sset('en_projects', projects);
  showToast(commodity + ' calculations ' + (checked ? 'included' : 'excluded') + ' ✓');
}

function updateProjPerfSetting(projId, field, value) {
  const p = projects.find((x) => x.id === projId);
  if (!p) return;
  p[field] = value;
  sset('en_projects', projects);
  if (field === 'escalation') {
    const _pdBldgs = getUDBldgs(projId);
    if (_pdBldgs) {
      for (const b of _pdBldgs) {
        const bpKey = 'bldgperf_cfg_' + (b.id || b.name);
        const bspKey = 'bldgsavproj_cfg_' + (b.id || b.name);
        try {
          const bpCfg = JSON.parse(localStorage.getItem(bpKey) || '{}');
          if (!bpCfg._customEsc && field === 'escalation') {
            bpCfg.escPct = value;
            localStorage.setItem(bpKey, JSON.stringify(bpCfg));
          }
        } catch (e) {}
        try {
          const bspCfg = JSON.parse(localStorage.getItem(bspKey) || '{}');
          if (!bspCfg._customEsc && field === 'escalation') {
            bspCfg.escPct = value;
            localStorage.setItem(bspKey, JSON.stringify(bspCfg));
          }
        } catch (e) {}
      }
    }
  }
  // Visible save feedback: name the setting and the value that was saved.
  const _savedMsg =
    field === 'cscCompensation'
      ? 'CSC share of savings saved: ' + value + '%'
      : field === 'contractType'
        ? 'Contract type saved'
        : field === 'escalation'
          ? 'Utility escalation saved: ' + value + '% per year'
          : field === 'contractYears'
            ? 'Contract years saved: ' + value
            : 'Setting saved';
  showToast(_savedMsg);
}

// ── Embedded Project Utility Data tab ──
// projUDSelBldg tracks which building is selected per project
const projUDSelBldg = {};
const projUDSelPanel = {}; // 'baseline'|'savproj'|'perf'|'scorecard'|null

function initProjUDTab(projId) {
  renderProjUDBldgNav(projId);
  // Auto-select first building
  const bldgs = getUDBldgs(projId) || [];
  if (bldgs.length && !projUDSelBldg[projId]) {
    // Open on the first building that has meters, not an empty one (D11).
    projUDSelectBldg(projId, (bldgs.find((b) => (b.meters || []).length) || bldgs[0]).id);
  } else if (projUDSelBldg[projId]) {
    projUDSelectBldg(projId, projUDSelBldg[projId]);
  } else {
    // No buildings yet
    const body = document.getElementById('proj-ud-body-' + projId);
    if (body)
      body.innerHTML =
        '<div class="ud-empty"><div class="ud-empty-ico">🏢</div><div>No buildings yet.</div>' +
        bldgAddImportButtonsHTML(projId, 'padding:10px 0 0;width:300px') +
        '</div>';
  }
}

function renderProjUDBldgNav(projId) {
  const nav = document.getElementById('proj-ud-bldg-nav-' + projId);
  if (!nav) return;
  const bldgs = getUDBldgs(projId) || [];
  if (!bldgs.length) {
    nav.innerHTML = '<div style="padding:12px 14px;font-size:12px;color:var(--text3)">No buildings yet.</div>';
    return;
  }
  nav.innerHTML = bldgs
    .map((b) => {
      const allMeters = b.meters || [];
      const totalMCount = allMeters.length;
      const blBadge = udBuildingBaselineChipHtml(projId, b);
      // Flagged BILLS in this building: the ONE shared flag function (computations/bill-flags.js).
      const bFlags = computeBuildingFlagSummary(b, (m) => isBaselineExcluded(projId, m.id));
      const flagBadge = udFlagBadgeHtml(
        bFlags,
        bFlags.firstFlaggedMeterId !== null && { pid: projId, bldgId: b.id, meterId: bFlags.firstFlaggedMeterId, embed: true },
      );
      const bGaps = computeBuildingGaps(b, (m) => isBaselineExcluded(projId, m.id));
      const gapChip = udGapTextHtml(bGaps, bGaps.length && { pid: projId, bldgId: b.id, meterId: bGaps[0].meterId, embed: true, later: bGaps[0].later }, 'bldg');
      const bCount = (b.bills || []).length + allMeters.reduce((s, m) => s + (m.bills || []).length, 0);
      const isActive = projUDSelBldg[projId] === b.id;
      return `<div class="ud-nav-bldg-item${isActive ? ' active' : ''}" onclick="projUDSelectBldg('${projId}','${b.id}')">
            <span style="font-size:14px">${getFacilityIcon?.(b.type) || '🏢'}</span>
            <div style="flex:1;min-width:0">
              <div class="ud-nav-bldg-name">${_escHtml(b.name || 'Building')}</div>
              <div class="ud-nav-bldg-meta">${totalMCount} meter${totalMCount !== 1 ? 's' : ''} ${blBadge}${flagBadge ? ' ' + flagBadge : ''}${gapChip ? ' · ' + gapChip : ''}</div>
            </div>
            <div class="ud-nav-bldg-actions">
              <button class="btn btn-ghost btn-sm" style="padding:1px 5px;font-size:11px" onclick="event.stopPropagation();openBldgModalForProj('${projId}','${b.id}')" title="Edit">✏️</button>
            </div>
          </div>`;
    })
    .join('') + bldgAddImportButtonsHTML(projId, 'padding:8px 14px');
}

function projUDSelectBldg(projId, bldgId) {
  projUDSelBldg[projId] = bldgId;
  renderProjUDBldgNav(projId);
  // Show header
  const hdr = document.getElementById('proj-ud-detail-hdr-' + projId);
  const b = getUDBldg(projId, bldgId);
  if (!b) return;
  if (hdr) {
    hdr.style.display = 'flex';
    const title = document.getElementById('proj-ud-hdr-title-' + projId);
    const sub = document.getElementById('proj-ud-hdr-sub-' + projId);
    if (title) title.textContent = b.name || 'Building';
    if (sub) {
      const meters = b.meters || [];
      const sqft = b.sqft ? Number(b.sqft).toLocaleString() + ' sf · ' : '';
      sub.textContent =
        sqft +
        meters.length +
        ' meter' +
        (meters.length !== 1 ? 's' : '') +
        ' · ' +
        meters.reduce((s, m) => s + (m.bills || []).length, 0) +
        ' bills';
    }
  }
  // Render meter detail in body
  renderProjUDBody(projId, bldgId);
}

function renderProjUDBody(projId, bldgId) {
  const body = document.getElementById('proj-ud-body-' + projId);
  if (!body) return;
  const b = getUDBldg(projId, bldgId);
  if (!b) {
    body.innerHTML = '<div class="ud-empty"><div class="ud-empty-ico">🏢</div><div>Building not found</div></div>';
    return;
  }

  // If a panel is toggled open, show it INSTEAD of the meters (hide utility data below)
  const panel = projUDSelPanel[projId];
  if (panel) {
    body.innerHTML = `<div style="display:flex;align-items:center;gap:8px;padding:8px 16px 0;flex-shrink:0"><button class="btn btn-ghost btn-sm" onclick="toggleProjUDPanel('${projId}','${panel}')">← Back to Meters</button></div><div id="proj-ud-panel-${projId}" style="flex:1;overflow-y:auto"></div>`;
    requestAnimationFrame(() => {
      const pEl = document.getElementById('proj-ud-panel-' + projId);
      if (!pEl) return;
      const pane = document.createElement('div');
      pane.style.padding = '16px';
      const prevProj = udSelProjId,
        prevBldg = udSelBldgId;
      udSelProjId = projId;
      udSelBldgId = bldgId;
      if (panel === 'baseline') renderBuildingStatsPane(pane, b);
      if (panel === 'savproj') renderBldgSavProjPane(pane, b);
      if (panel === 'perf') renderBldgPerfPane(pane, b);
      if (panel === 'scorecard') renderBuildingScorecardPane(pane, b, projId);
      // Append to DOM first so recalc can find elements via getElementById
      pEl.appendChild(pane);
      // Re-trigger calculation now that elements are in the document
      if (panel === 'perf') bpRecalc();
      if (panel === 'savproj') bspRecalc();
      udSelProjId = prevProj;
      udSelBldgId = prevBldg;
    });
    return;
  }

  // Render meters list (same style as udDetailWrap)
  const meters = b.meters || [];
  if (!meters.length) {
    body.innerHTML =
      '<div class="ud-empty"><div class="ud-empty-ico">⚡</div><div>No meters yet.<br><button class="btn btn-em btn-sm" style="margin-top:10px" onclick="projUDOpenMeterModal(\'' +
      projId +
      '\')">+ Add Meter</button></div></div>';
  } else {
    // Reuse renderUDDetail logic: temporarily set global selection
    const prevProj = udSelProjId,
      prevBldg = udSelBldgId;
    udSelProjId = projId;
    udSelBldgId = bldgId;
    const tempDiv = document.createElement('div');
    renderUDDetail(tempDiv);
    udSelProjId = prevProj;
    udSelBldgId = prevBldg;
    body.innerHTML = '';
    // Move rendered content into the proj-ud-body so meter clicks resolve to this container
    while (tempDiv.firstChild) body.appendChild(tempDiv.firstChild);
    // renderUDDetail(tempDiv) pointed window._udActiveWrap at the now-empty, id-less tempDiv
    // (utility-data.js renderUDDetail always does `window._udActiveWrap = wrap`). Any action
    // that reads _udActiveWrap.id before the next meter/tab click (e.g. the Bills-pane CSV/PDF
    // import buttons, which use _syncEmbedUDContext() rather than resolving from the clicked
    // element) would silently no-op on that id-less div and keep whatever building was
    // selected before this building switch — surfaced as a false "Meter not found" toast.
    // Repoint _udActiveWrap at the real, live body element immediately so it's correct even
    // before any further click happens.
    if (window._udActiveWrap === tempDiv) window._udActiveWrap = body;
  }
}

function toggleProjUDPanel(projId, panelKey) {
  projUDSelPanel[projId] = projUDSelPanel[projId] === panelKey ? null : panelKey;
  const bldgId = projUDSelBldg[projId];
  if (bldgId) renderProjUDBody(projId, bldgId);
}

function projUDOpenMeterModal(projId) {
  const bldgId = projUDSelBldg[projId];
  openMeterModal(null, projId, bldgId);
}

// ── #131: Saved Bills tab per project ──
// Sort state for #142: {projId: {col, dir}} where dir is 'asc'|'desc'
const _sbSortState = {};

function _sbSortBills(bills, col, dir) {
  const cmp = (a, b) => {
    let av, bv;
    if (col === 'period') {
      av = a.BillingPeriodStart || a.start || '';
      bv = b.BillingPeriodStart || b.start || '';
    } else if (col === 'commodity') {
      av = (a.Commodity || a.commodity || '').toLowerCase();
      bv = (b.Commodity || b.commodity || '').toLowerCase();
    } else if (col === 'provider') {
      av = (a.UtilityCompany || a.utilityCompany || '').toLowerCase();
      bv = (b.UtilityCompany || b.utilityCompany || '').toLowerCase();
    } else if (col === 'account') {
      av = (a.AccountNumber || a.accountNumber || '').toLowerCase();
      bv = (b.AccountNumber || b.accountNumber || '').toLowerCase();
    } else if (col === 'meter') {
      av = a.projId ? '1' : '0';
      bv = b.projId ? '1' : '0';
    } else {
      return 0;
    }
    if (av < bv) return dir === 'asc' ? -1 : 1;
    if (av > bv) return dir === 'asc' ? 1 : -1;
    return 0;
  };
  return [...bills].sort(cmp);
}

function _sbSortClick(projId, col) {
  const cur = _sbSortState[projId] || { col: null, dir: 'asc' };
  if (cur.col === col) {
    _sbSortState[projId] = { col, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
  } else {
    _sbSortState[projId] = { col, dir: 'asc' };
  }
  renderProjSavedBills(projId);
}

function toggleSavedBillsPanel(projId) {
  const panel = document.getElementById('ptab-savedbills-panel-' + projId);
  const btn = document.getElementById('saved-bills-btn-' + projId);
  if (!panel) return;
  const isOpen = panel.style.display !== 'none';
  if (isOpen) {
    panel.style.display = 'none';
    if (btn) btn.classList.remove('active');
  } else {
    panel.style.display = 'block';
    if (btn) btn.classList.add('active');
    renderProjSavedBills(projId);
    // Position the fixed panel under the Bills button so it escapes the narrow
    // Buildings rail's overflow:hidden (which used to clip the bills + ✕ buttons). (fix 2026-06-05)
    if (btn) {
      const r = btn.getBoundingClientRect();
      const margin = 16;
      const pw = panel.offsetWidth || 820;
      // Prefer left-aligning the panel to the button; clamp so it stays fully on screen.
      let left = r.left;
      if (left + pw + margin > window.innerWidth) left = window.innerWidth - pw - margin;
      if (left < margin) left = margin;
      panel.style.top = Math.round(r.bottom + 4) + 'px';
      panel.style.left = Math.round(left) + 'px';
    }
    // Close panel when clicking outside
    setTimeout(() => {
      const handler = (e) => {
        if (!panel.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
          panel.style.display = 'none';
          if (btn) btn.classList.remove('active');
          document.removeEventListener('mousedown', handler, true);
        }
      };
      document.addEventListener('mousedown', handler, true);
    }, 0);
  }
}

// Group saved bills by account/meter number.
// Returns array of group objects: { key, accountNumber, meterNumber, displayLabel, commodity, provider, bills[] }
// Within each group bills are deduped by (BillingPeriodStart, BillingPeriodEnd) keeping latest savedAt,
// then sorted by BillingPeriodStart ascending (oldest→newest within a group timeline).
function _groupSavedBills(bills) {
  const groups = new Map();
  for (const b of bills) {
    const acctRaw = b.AccountNumber || b.accountNumber || '';
    const meterRaw = b.MeterNumber || b.meterNumber || '';
    const acctClean = acctRaw.replace(/[\s\-]/g, '').toLowerCase();
    const meterClean = meterRaw.replace(/[\s\-]/g, '').toLowerCase();
    const key = acctClean ? acctClean : meterClean ? 'meter:' + meterClean : '_unknown';

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        accountNumber: acctRaw,
        meterNumber: meterRaw,
        displayLabel:
          b.CustomerName || b.customerName || b.ServiceAddress || b.serviceAddress || acctRaw || meterRaw || 'Unknown',
        commodity: b.Commodity || b.commodity || '',
        provider: b.UtilityCompany || b.utilityCompany || '',
        bills: [],
      });
    }
    groups.get(key).bills.push(b);
  }

  // Dedup each group by (BillingPeriodStart, BillingPeriodEnd), keeping latest savedAt
  for (const grp of groups.values()) {
    const periodMap = new Map();
    for (const b of grp.bills) {
      const ps = b.BillingPeriodStart || b.start || '';
      const pe = b.BillingPeriodEnd || b.end || '';
      const periodKey = ps + '|' + pe;
      if (!periodMap.has(periodKey)) {
        periodMap.set(periodKey, b);
      } else {
        const existing = periodMap.get(periodKey);
        const newTs = b.savedAt ? new Date(b.savedAt).getTime() : 0;
        const oldTs = existing.savedAt ? new Date(existing.savedAt).getTime() : 0;
        if (newTs > oldTs) periodMap.set(periodKey, b);
      }
    }
    // Sort periods by BillingPeriodStart ascending (timeline order within group)
    grp.bills = Array.from(periodMap.values()).sort((a, b) => {
      const av = a.BillingPeriodStart || a.start || '';
      const bv = b.BillingPeriodStart || b.start || '';
      return av < bv ? -1 : av > bv ? 1 : 0;
    });
  }

  return Array.from(groups.values());
}

// Per-project grouping toggle state: true = grouped by account, false = flat list
const _sbGroupState = {};

function renderProjSavedBills(projId) {
  const el = document.getElementById('ptab-savedbills-body-' + projId);
  if (!el) return;
  const proj = projects.find((x) => x.id === projId);
  if (!proj) return;

  // Load all saved (unassigned) bills from en_pdf_bills
  const allBills = sget('en_pdf_bills', []) || [];
  // Show bills that are either unassigned OR already associated with this project
  let bills = allBills.filter((b) => !b.projId || b.projId === projId);

  if (!bills.length) {
    el.innerHTML =
      '<div style="font-size:13px;color:var(--text2);padding:20px 0">No saved PDF bills found. Extract bills using the PDF/OCR page and save them first.</div>';
    return;
  }

  const unassignedCount = bills.filter((b) => !b.projId).length;

  // Determine whether grouped view should be used
  const groups = _groupSavedBills(bills);
  const hasMultiPeriodGroup = groups.some((g) => g.bills.length > 1);
  // Default ON when any account has 2+ periods; toggle persists in _sbGroupState
  if (!(projId in _sbGroupState)) {
    _sbGroupState[projId] = hasMultiPeriodGroup;
  }
  const useGrouped = _sbGroupState[projId];

  // Build building + meter options for the assign dropdowns
  const buildings = getUDBldgs(projId) || [];

  // Helper: build per-bill smart-matched assign controls
  const buildAssignCell = (b) => {
    const isAssigned = !!b.projId;
    if (isAssigned) return `<span style="color:var(--green);font-size:10px">Assigned</span>`;
    if (buildings.length === 0) return `<span style="color:var(--text3);font-size:10px">No buildings</span>`;
    const commodity = b.Commodity || b.commodity || '';
    const acct = b.AccountNumber || b.accountNumber || '';
    const billComm = commodity.toLowerCase();
    const billAcct = acct.replace(/[\s\-]/g, '').toLowerCase();
    let bestBldgId = buildings[0]?.id || '';
    let bestMeterId = '';
    for (const bld of buildings) {
      for (const mt of bld.meters || []) {
        const mc = (mt.commodity || '').toLowerCase();
        const ma = (mt.account || '').replace(/[\s\-]/g, '').toLowerCase();
        if (billAcct && ma && billAcct === ma) {
          bestBldgId = bld.id;
          bestMeterId = mt.id;
          break;
        }
        if (billComm && mc && billComm === mc && !bestMeterId) {
          bestBldgId = bld.id;
          bestMeterId = mt.id;
        }
      }
      if (
        bestMeterId &&
        billAcct &&
        (buildings.find((x) => x.id === bestBldgId)?.meters || []).some(
          (m) => (m.account || '').replace(/[\s\-]/g, '').toLowerCase() === billAcct,
        )
      )
        break;
    }
    const bldgOpts = buildings
      .map(
        (bl) => `<option value="${bl.id}"${bl.id === bestBldgId ? ' selected' : ''}>${_escHtml(bl.name || 'Building')}</option>`,
      )
      .join('');
    const meterOpts = (buildings.find((x) => x.id === bestBldgId)?.meters || [])
      .map(
        (m) =>
          `<option value="${m.id}"${m.id === bestMeterId ? ' selected' : ''}>${_escHtml((m.provider || m.commodity || 'Meter') + (m.account ? ' · ' + m.account : ''))}</option>`,
      )
      .join('');
    return `<div style="display:flex;gap:3px;align-items:center;flex-wrap:nowrap">
      <select class="fi" id="sb-bldg-${b.id}" style="padding:1px 3px;font-size:10px;height:22px"
        onchange="(function(s){var mo=document.getElementById('sb-meter-${b.id}');if(mo){var pid=${JSON.stringify(projId)};var bid=s.value;var bld=(getUDBldgs(pid)||[]).find(function(x){return x.id===bid});mo.innerHTML=(bld?.meters||[]).map(function(m){return '<option value=\"'+m.id+'\">'+(m.provider||m.commodity||'Meter')+(m.account?' · '+m.account:'')+'</option>'}).join('')}})(this)">${bldgOpts}</select>
      <select class="fi" id="sb-meter-${b.id}" style="padding:1px 3px;font-size:10px;height:22px">${meterOpts}</select>
      <button class="btn btn-em btn-sm" style="font-size:10px;padding:1px 6px" onclick="assignSavedBillFromProj('${b.id}',${JSON.stringify(projId)})">Assign</button>
    </div>`;
  };

  // Helper: format a saved-at timestamp compactly
  const fmtSaved = (savedAt) => {
    if (!savedAt) return '';
    return (
      new Date(savedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
      ' ' +
      new Date(savedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    );
  };

  // Helper: format total cost
  const fmtTotal = (v) => {
    if (!v) return '—';
    const n = parseBillNumber(v);
    return n === null ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  let contentHtml = '';

  if (useGrouped) {
    // GROUPED VIEW: one collapsible section per account/meter group
    const groupSections = groups
      .map((grp) => {
        const grpUnassigned = grp.bills.filter((b) => !b.projId).length;
        const commodity = grp.commodity || '—';
        const provider = grp.provider || '';
        const acctDisplay = grp.accountNumber || grp.meterNumber || '';
        const labelDisplay = grp.displayLabel;
        // Source file badge: use _sourceFile from first bill (if present)
        const periodRows = grp.bills
          .map((b) => {
            const start = b.BillingPeriodStart || b.start || '';
            const end = b.BillingPeriodEnd || b.end || '';
            const srcFile = b._sourceFile || '';
            const srcBadge = srcFile
              ? `<span title="${srcFile}&#10;Saved: ${b.savedAt || ''}" style="font-size:9px;background:var(--s3);color:var(--text2);border-radius:3px;padding:1px 4px;margin-left:4px;cursor:default;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-block;vertical-align:middle">${srcFile
                  .split(/[/\\]/)
                  .pop()
                  .replace(/\.pdf$/i, '')}</span>`
              : '';
            return `<tr style="font-size:11px">
              <td style="padding:3px 6px;font-family:var(--mono);font-size:10px">${start ? start + ' → ' + end : '—'}${srcBadge}</td>
              <td style="padding:3px 6px;font-family:var(--mono)">${fmtTotal(b.TotalCurrentCharges || b.totalCost)}</td>
              <td style="padding:3px 6px;color:var(--text3);font-size:10px">${fmtSaved(b.savedAt)}</td>
              <td style="padding:3px 6px">${buildAssignCell(b)}</td>
              <td style="padding:3px 8px;text-align:center;border-left:1px solid var(--border)"><button class="btn btn-sm" style="font-size:10px;padding:2px 8px;color:#fff;background:var(--red);border:1px solid var(--red);white-space:nowrap" onclick="deleteSavedBillFromProj('${b.id}',${JSON.stringify(projId)})" title="Delete this bill">Delete</button></td>
            </tr>`;
          })
          .join('');

        // "Assign All" button for the group (only if any unassigned in this group)
        const assignAllBtn =
          grpUnassigned > 0 && buildings.length > 0
            ? `<button class="btn btn-em btn-sm" style="font-size:10px;padding:1px 6px" onclick="(function(){var ids=${JSON.stringify(grp.bills.filter((b) => !b.projId).map((b) => b.id))};ids.forEach(function(id){var bEl=document.getElementById('sb-bldg-'+id);var mEl=document.getElementById('sb-meter-'+id);if(bEl&&mEl)assignSavedBillFromProj(id,${JSON.stringify(projId)})})})()">Assign All</button>`
            : '';

        return `<div style="margin-bottom:10px;border:1px solid var(--border);border-radius:6px;overflow:hidden">
          <div style="background:var(--s3);padding:7px 10px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-weight:600;font-size:12px">${labelDisplay}</span>
            ${acctDisplay ? `<span style="font-family:var(--mono);font-size:10px;color:var(--text2)">#${acctDisplay}</span>` : ''}
            <span style="font-size:10px;color:var(--text2)">${commodity}${provider ? ' · ' + provider : ''}</span>
            <span style="background:var(--accent);color:#fff;font-size:10px;border-radius:10px;padding:1px 7px;font-weight:600">${grp.bills.length} period${grp.bills.length !== 1 ? 's' : ''}</span>
            ${assignAllBtn}
          </div>
          <table class="dtbl" style="width:100%">
            <thead>
              <tr>
                <th style="white-space:nowrap">Period</th>
                <th>Total</th>
                <th>Saved</th>
                <th>Assign to Meter</th>
                <th style="text-align:center;white-space:nowrap;border-left:1px solid var(--border)">Delete</th>
              </tr>
            </thead>
            <tbody>${periodRows}</tbody>
          </table>
        </div>`;
      })
      .join('');
    contentHtml = `<div>${groupSections}</div>`;
  } else {
    // FLAT VIEW: original sorted table
    const sortSt = _sbSortState[projId] || { col: 'period', dir: 'desc' };
    const sortedBills = _sbSortBills(bills, sortSt.col, sortSt.dir);
    const arrow = (col) => {
      if (sortSt.col !== col) return '<span style="font-size:9px">⇅</span>';
      return sortSt.dir === 'asc' ? '<span style="font-size:9px">▲</span>' : '<span style="font-size:9px">▼</span>';
    };
    const thStyle = 'cursor:pointer;user-select:none;white-space:nowrap';
    const rows = sortedBills
      .map((b) => {
        const commodity = b.Commodity || b.commodity || '—';
        const provider = b.UtilityCompany || b.utilityCompany || '—';
        const acct = b.AccountNumber || b.accountNumber || '';
        const start = b.BillingPeriodStart || b.start || '';
        const end = b.BillingPeriodEnd || b.end || '';
        return `<tr style="font-size:11px">
          <td style="padding:3px 6px">${commodity}</td>
          <td style="padding:3px 6px;color:var(--text2)">${provider}</td>
          <td style="padding:3px 6px;font-family:var(--mono);font-size:10px">${acct || '—'}</td>
          <td style="padding:3px 6px;font-family:var(--mono);font-size:10px">${start ? start + ' → ' + end : '—'}</td>
          <td style="padding:3px 6px;font-family:var(--mono)">${fmtTotal(b.TotalCurrentCharges || b.totalCost)}</td>
          <td style="padding:3px 6px;color:var(--text3)">${fmtSaved(b.savedAt)}</td>
          <td style="padding:3px 6px">${buildAssignCell(b)}</td>
          <td style="padding:3px 8px;text-align:center;border-left:1px solid var(--border)"><button class="btn btn-sm" style="font-size:10px;padding:2px 8px;color:#fff;background:var(--red);border:1px solid var(--red);white-space:nowrap" onclick="deleteSavedBillFromProj('${b.id}',${JSON.stringify(projId)})" title="Delete this bill">Delete</button></td>
        </tr>`;
      })
      .join('');
    contentHtml = `<div class="card" style="overflow-x:auto">
      <table class="dtbl" style="min-width:700px">
        <thead>
          <tr>
            <th style="${thStyle}" onclick="_sbSortClick(${JSON.stringify(projId)},'commodity')">Commodity ${arrow('commodity')}</th>
            <th style="${thStyle}" onclick="_sbSortClick(${JSON.stringify(projId)},'provider')">Provider ${arrow('provider')}</th>
            <th style="${thStyle}" onclick="_sbSortClick(${JSON.stringify(projId)},'account')">Account ${arrow('account')}</th>
            <th style="${thStyle}" onclick="_sbSortClick(${JSON.stringify(projId)},'period')">Period ${arrow('period')}</th>
            <th>Total</th>
            <th>Saved</th>
            <th style="${thStyle}" onclick="_sbSortClick(${JSON.stringify(projId)},'meter')">Assign to Meter ${arrow('meter')}</th>
            <th style="text-align:center;white-space:nowrap;border-left:1px solid var(--border)">Delete</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  // Toggle button label
  const toggleLabel = useGrouped ? 'Show Flat List' : 'Group by Account';
  const toggleTitle = useGrouped ? 'Switch to flat list sorted by period' : 'Group bills by account/meter number';

  el.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <div style="font-size:13px;font-weight:600">${bills.length} saved bill${bills.length !== 1 ? 's' : ''}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${hasMultiPeriodGroup ? `<button class="btn btn-ghost btn-sm" title="${toggleTitle}" onclick="_sbGroupState[${JSON.stringify(projId)}]=!_sbGroupState[${JSON.stringify(projId)}];renderProjSavedBills(${JSON.stringify(projId)})">${toggleLabel}</button>` : ''}
        ${unassignedCount > 0 ? `<button class="btn btn-ghost btn-sm" onclick="autoAssignAllSavedBills(${JSON.stringify(projId)})">Auto-Assign All (${unassignedCount})</button>` : ''}
        ${unassignedCount > 0 ? `<button class="btn btn-ghost btn-sm" onclick="openMeterAutoCreateModal(${JSON.stringify(projId)})" title="Read the roster file and propose missing meters for unassigned bills">Resolve Missing Meters from Roster</button>` : ''}
        <button class="btn btn-ghost btn-sm" onclick="sv('view-pdf');showToast('Go to PDF/OCR page to extract new bills')">+ Extract PDF Bill</button>
        ${unassignedCount > 0 ? `<button class="btn btn-ghost btn-sm" style="color:var(--red);border-color:var(--red)" onclick="deleteAllSavedBills(${JSON.stringify(projId)})">Delete All (${unassignedCount})</button>` : ''}
        <button class="btn btn-ghost btn-sm" style="color:var(--text2);border-color:var(--border)" onclick="cleanupOrphanedBills(${JSON.stringify(projId)})" title="Find saved bills assigned to deleted projects and unassign them">Clean up orphaned</button>
      </div>
    </div>
    ${contentHtml}`;
}

async function deleteSavedBillFromProj(billId, projId) {
  // Uses the app's async confirmAsync() modal instead of native window.confirm().
  // Native confirm() blocks the JS thread (and any pending setTimeout chains) until
  // dismissed — if a bill row was just deleted in the embedded meter table right before
  // this, deleteBillRow's delayed re-render (setTimeout 250ms) gets frozen mid-flight and
  // resolves into the wrong (hidden, standalone) wrap once the native dialog closes,
  // corrupting window._udActiveWrap and breaking the embedded panel until a page refresh.
  if (!(await confirmAsync('Delete this saved bill? This cannot be undone.'))) return;
  let bills = sget('en_pdf_bills', []) || [];
  const sb = bills.find((b) => b.id === billId);

  // If this saved bill is assigned to a meter, also remove the meter-side copy
  // (meter.bills entries link back via pdfBillId === saved bill id). Otherwise an
  // orphaned meter copy is left behind.
  if (sb && sb.projId) {
    // BLOCKER C fix: resolve via the customer, not the project — the bill's real home is
    // the shared customer building, which the recorded projId is only a representative
    // pointer into (see findMeterMatch's customerId comment).
    const _delProj = (sget('en_projects', []) || []).find((p) => p.id === sb.projId);
    const _delCustomerId = _delProj ? _delProj.customerId || 'cust_' + _delProj.id : null;
    ((_delCustomerId ? getCustomerBuildings(_delCustomerId) : []) || []).forEach((bldg) => {
      (bldg.meters || []).forEach((meter) => {
        if (Array.isArray(meter.bills)) {
          meter.bills = meter.bills.filter((r) => r.pdfBillId !== billId);
        }
      });
    });
    saveUtilityData(sb.projId);
  }

  bills = bills.filter((b) => b.id !== billId);
  sset('en_pdf_bills', bills);
  showToast('Bill deleted ✓');
  renderProjSavedBills(projId);
}

// deleteAllSavedBills(projId) used to live here, but it was dead code: bill-analysis.js
// loads after core.js and defines a global function with the same name, so that version
// always won and this one never ran. The embedded panel's "Delete All" button
// (see renderProjSavedBills below) now calls the bill-analysis.js version, which was
// updated to accept the projId and re-render the correct embedded target itself. See
// bill-analysis.js deleteAllSavedBills() for the current implementation.

// Scan en_pdf_bills for records whose projId references a project that no longer exists.
// Unassigns (sets projId = null) those records — NEVER deletes them.
// This is a manual recovery tool for orphans that slipped through before the prevention fix.
function cleanupOrphanedBills(projId) {
  const bills = sget('en_pdf_bills', []) || [];
  const existingProjIds = new Set((sget('en_projects', []) || []).map((p) => p.id));
  let count = 0;
  bills.forEach((b) => {
    if (b.projId != null && !existingProjIds.has(b.projId)) {
      b.projId = null;
      count++;
    }
  });
  if (count > 0) {
    sset('en_pdf_bills', bills);
    showToast('Unassigned ' + count + ' orphaned bill' + (count !== 1 ? 's' : ''));
  } else {
    showToast('No orphaned bills found');
  }
  renderProjSavedBills(projId);
}

// #141: Auto-assign all unassigned saved bills using findMeterMatch
async function autoAssignAllSavedBills(projId) {
  const allBills = sget('en_pdf_bills', []) || [];
  const unassigned = allBills.filter((b) => !b.projId);
  if (!unassigned.length) {
    showToast('No unassigned bills to auto-assign');
    return;
  }
  let assigned = 0,
    skipped = 0,
    alreadyThere = 0;
  const skipReasons = new Set(); // plain reasons shown in the toast
  const touchedPids = new Set(); // bills in this batch can land in different projects (findMeterMatch searches all)
  for (const sb of unassigned) {
    const match = findMeterMatch(sb);
    // Item f8f58343: same rule as every other save path (_resolveBillDestination):
    // only an account/meter-number hit or the unambiguous building+commodity
    // fallback is assigned with no confirmation. An address-only guess or an
    // ambiguous result stays in Saved Bills for a manual pick.
    if (!_isAutoRoutableMatch(match)) {
      skipped++;
      if (match && match.matchType === 'ambiguous' && match.reason) skipReasons.add(match.reason);
      continue;
    }
    // Build bill record (same shape as assignSavedBillFromProj)
    const bill = {
      id: 'b' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      start: sb.BillingPeriodStart || sb.start || '',
      end: sb.BillingPeriodEnd || sb.end || '',
      utilityCompany: sb.UtilityCompany || sb.utilityCompany || '',
      customerName: sb.CustomerName || sb.customerName || '',
      accountNumber: sb.AccountNumber || sb.accountNumber || '',
      kwh: billValueOrBlank(sb.kWhConsumed, sb.kwh),
      demandKW: billValueOrBlank(sb.ActualKW, sb.demandKW),
      billedKW: billValueOrBlank(sb.BilledKW, sb.billedKW),
      totalCost: billValueOrBlank(sb.TotalCurrentCharges, sb.totalCost),
      kwhCost: billValueOrBlank(sb.kwhCost),
      kwCost: billValueOrBlank(sb.kwCost),
      otherCost: billValueOrBlank(sb.otherCost),
      taxCost: billValueOrBlank(sb.taxCost),
      naturalGasTherms: billValueOrBlank(sb.NaturalGasTherms, sb.naturalGasTherms),
      gasCharge: billValueOrBlank(sb.GasCharge, sb.gasCharge),
      gallonsDelivered: billValueOrBlank(sb.GallonsDelivered, sb.gallonsDelivered),
      pdfBillId: sb.id,
      hasPDF: billHasPdf(sb),
      pdfKey: sb.pdfKey || '',
      pdfPageStart: billValueOrBlank(sb.pdfPageStart),
      pdfPageEnd: billValueOrBlank(sb.pdfPageEnd),
    };
    // BLOCKER C fix: write via the customer, not the project — match.projId is only a
    // representative pointer (findMeterMatch); the building may not be in that specific
    // project's own scope yet, and getUDBldg(pid,...) would return undefined in that case.
    const bldg = match.customerId ? getUDBldgByCustomer(match.customerId, match.bldgId) : null;
    const meter = (bldg?.meters || []).find((x) => x.id === match.meterId);
    if (!meter) {
      skipped++;
      continue;
    }
    if (!meter.bills) meter.bills = [];
    // A billing period already on this meter is never added a second time.
    if (meter.bills.some((r) => r.start === bill.start && r.end === bill.end)) {
      alreadyThere++;
      continue;
    }
    meter.bills.push(bill);
    sb.projId = match.projId;
    sb.bldgId = match.bldgId;
    sb.meterId = match.meterId;
    touchedPids.add(match.projId);
    assigned++;
  }
  if (assigned > 0) {
    saveUtilityData(Array.from(touchedPids)); // only the specific projects bills actually landed in
    await sset('en_pdf_bills', allBills);
  }
  showToast(
    assigned +
      ' bill(s) auto-assigned' +
      (skipped
        ? ', ' +
          skipped +
          ' skipped (' +
          (skipReasons.size ? Array.from(skipReasons).join('; ') : 'no confirmed meter match') +
          ')'
        : '') +
      (alreadyThere ? ', ' + alreadyThere + ' already on the meter' : '') +
      ' ✓',
  );
  renderProjSavedBills(projId);
}

// Assign a saved (unassigned) bill to a building+meter in a project
async function assignSavedBillFromProj(billId, projId) {
  const bldgSel = document.getElementById('sb-bldg-' + billId);
  const meterSel = document.getElementById('sb-meter-' + billId);
  if (!bldgSel || !meterSel) {
    showToast('Could not find selectors');
    return;
  }
  const bldgId = bldgSel.value;
  const meterId = meterSel.value;
  if (!bldgId || !meterId) {
    showToast('Select a building and meter first');
    return;
  }

  const b = getUDBldg(projId, bldgId);
  if (!b) {
    showToast('Building not found');
    return;
  }
  const m = (b.meters || []).find((x) => x.id === meterId);
  if (!m) {
    showToast('Meter not found');
    return;
  }

  const allBills = sget('en_pdf_bills', []) || [];
  const sb = allBills.find((x) => x.id === billId);
  if (!sb) {
    showToast('Bill not found in Saved Bills');
    return;
  }

  // Build bill record from saved bill fields
  const bill = {
    id: 'b' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    start: sb.BillingPeriodStart || sb.start || '',
    end: sb.BillingPeriodEnd || sb.end || '',
    utilityCompany: sb.UtilityCompany || sb.utilityCompany || '',
    customerName: sb.CustomerName || sb.customerName || '',
    accountNumber: sb.AccountNumber || sb.accountNumber || '',
    kwh: billValueOrBlank(sb.kWhConsumed, sb.kwh),
    demandKW: billValueOrBlank(sb.ActualKW, sb.demandKW),
    billedKW: billValueOrBlank(sb.BilledKW, sb.billedKW),
    totalCost: billValueOrBlank(sb.TotalCurrentCharges, sb.totalCost),
    kwhCost: billValueOrBlank(sb.kwhCost),
    kwCost: billValueOrBlank(sb.kwCost),
    otherCost: billValueOrBlank(sb.otherCost),
    taxCost: billValueOrBlank(sb.taxCost),
    naturalGasTherms: billValueOrBlank(sb.NaturalGasTherms, sb.naturalGasTherms),
    gasCharge: billValueOrBlank(sb.GasCharge, sb.gasCharge),
    gallonsDelivered: billValueOrBlank(sb.GallonsDelivered, sb.gallonsDelivered),
    pdfBillId: sb.id,
    hasPDF: billHasPdf(sb),
    pdfKey: sb.pdfKey || '',
    pdfPageStart: billValueOrBlank(sb.pdfPageStart),
    pdfPageEnd: billValueOrBlank(sb.pdfPageEnd),
  };

  if (!m.bills) m.bills = [];
  m.bills.push(bill);
  saveUtilityData(projId);

  // Mark saved bill as assigned so it won't appear as unassigned elsewhere
  sb.projId = projId;
  sb.bldgId = bldgId;
  sb.meterId = meterId;
  await sset('en_pdf_bills', allBills);

  showToast('Bill assigned to ' + (m.provider || m.commodity || 'meter') + ' ✓');
  renderProjSavedBills(projId);
}

// ── District Calendar per project ──
// parseProjDistCal — handled by shim in DISTRICT CALENDAR block above
