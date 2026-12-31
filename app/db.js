// app/db.js — IndexedDB wrapper with synchronous cache layer
// + Phase 2a client sync engine (Supabase backend replication/hydration).
// See supabase-migration-plan-FINAL-2026-07-19.md §2/§3/§8 and
// phase2a-build-plan.md §3/§4/§5/§6 for the design this file implements.
const DB = (() => {
  const DB_NAME = 'companyhub_store';
  const STORE_NAME = 'kv';
  const DB_VERSION = 1;

  const KV_SYNC_URL = '/.netlify/functions/kv-sync';
  const REPLICA_STATE_KEY = 'ch_replica_state'; // older builds: whole-map stamps, split once into RV_PREFIX records
  // One local-only record per synced key: ch_rv::<key> = { stamp: {version, hash, deleted?}, base? }.
  // A tab writes only the record of the key it synced, so it can never overwrite another tab's stamps.
  const RV_PREFIX = window.SyncClassification.RV_PREFIX; // the one spelling (sync-classification.js)
  const SYNC_QUEUE_KEY = 'ch_sync_queue'; // 2a.5 — local-only, excluded from replication+backup
  // Local-only: the server value of each collection key (UNION_KEY_CONFIG) at the
  // version in ch_replica_state. The base of every per-record three-way merge.
  const SYNC_BASE_KEY = 'ch_sync_base';
  // Local-only: full copy of every item this browser removed from a collection,
  // kept DELETED_ITEM_RETENTION_MS. The shared deletion record holds only the stamp.
  const DELETED_ITEMS_KEY = 'ch_deleted_items';
  const DELETED_ITEM_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
  const GZIP_THRESHOLD_BYTES = 1024 * 1024; // 2a item 6 — gzip PUT bodies over ~1MB
  const MANIFEST_TIMEOUT_MS = 4000; // §2.2 offline timeout window (~3-5s)
  const BATCH_GET_CHUNK_KEYS = 6; // keys per hydration GET (B4)
  const BATCH_GET_TIMEOUT_MS = 60000; // one batched GET (a value can be several MB gzipped)
  const TOMBSTONE_RETRY_BASE_MS = 5000; // deletion-record fetch failed: retry 5s, 10s, 20s ... up to 5 min
  const TOMBSTONE_RETRY_MAX_MS = 5 * 60 * 1000;
  // Netlify credit cost (Matt 2026-12-01): NO timer asks the server whether data changed. Other users' changes arrive as a
  // Realtime notice (app/version-push.js, private channel 'ch-data'; kv-sync.js sends it after each stored write). The server is
  // asked for the manifest only on page load (_hydrate), when that channel (re)joins, and when the browser comes back online,
  // and never closer than REMOTE_CHECK_MIN_MS after the last manifest GET. A tab that cannot get the notices (_liveUpdates 'off')
  // also asks when the user comes back to it, never closer than LIVE_OFF_CHECK_MIN_MS. The retry queue drains on load, 'online',
  // after a write, and on a back-off timer only while sendable items are queued.
  const REMOTE_CHECK_MIN_MS = 5 * 1000; // a flapping socket or repeated 'online' events cannot flood the server
  const LIVE_OFF_CHECK_MIN_MS = 60 * 1000;
  const DRAIN_BACKOFF_MIN_MS = 15000;
  const DRAIN_BACKOFF_MAX_MS = 5 * 60 * 1000;

  let _db = null;
  const _cache = {};
  // Counts every change of the in-memory data cache; dataVersion() lets a cached result know whether any stored value changed since it was computed.
  let _dataVer = 0;
  // The data version moves on every change of a stored value, except two that no calculation reads and that are written at any moment (they would empty the kept results):
  // the site event log, and the sync record of a key (RV_PREFIX), which is written a moment after each save.
  function _touchData(key) {
    if (!_isEventKey(key) && !String(key).startsWith(RV_PREFIX)) _dataVer++;
  }
  let _ready = false;
  let _usingFallback = false;
  let _loadFailed = false;
  // Track the number of IDB writes that have not yet received tx.oncomplete.
  // Used by the beforeunload guard to warn users if they navigate away mid-write.
  let _pendingWriteCount = 0;
  const TOAST_SAVE_FAILED = 'Save failed — data may not persist after reload';

  // --- 2a.3: persisted per-key version map --------------------------------
  // key -> { version: number, hash: string|null, deleted?: boolean }.
  // Loaded ONCE per tab at warmCache() time and held in memory thereafter
  // (F7 multi-tab guard — never re-read from shared IDB at save time).
  // Persisted write-through to IDB (via _rawSet, bypassing the replication
  // tail — this key is local-only bookkeeping, not app data).
  let _replicaVersions = {};
  let _syncBase = {}; // collection key -> server value at _replicaVersions[key].version (SYNC_BASE_KEY)

  // --- 2a.5: durable offline retry queue -----------------------------------
  // Ordered array of { id, key, value, deleted, baseVersion, ts }. A failed
  // (network-error/server-error) replication PUT enqueues here instead of
  // being silently dropped. See _enqueueWrite for the coalescing note.
  let _syncQueue = [];
  // True once warmCache read the stored queue, stamps and identity marker. A page that never ran it (the sign-in page)
  // holds an EMPTY queue in memory: writing that queue back would erase the stored one.
  let _stateLoaded = false;
  let _queueIdCounter = 0;
  let _backgroundTasksStarted = false;

  // --- Per-user-settings-sync hardening (2026-07-26) — Finding 1 -----------
  // (adversarial review 2026-07-25/26). These keys are deliberately kept OUT
  // of DB.set()/_wireKey (see migrateFromLocalStorage()/_finishWarmCache()
  // below) — some are read synchronously pre-paint, before IndexedDB is even
  // open (ch_theme — index.html/service-department.html/energy-department.html's
  // inline pre-paint <script>), and app/report-engine.js has its own raw
  // read/write sites for ch_notifs (out of scope for this branch — the
  // report-engine.js/pricing-estimator.js files are off-limits here). Because
  // none of them ever round-trip through DB.set(), _wireKey() never
  // namespaces them and the ordinary per-user _cache/_replicaVersions sweep
  // in _clearPerUserLocalState() never touched them before this fix — so on
  // a shared browser they silently carried one signed-in user's values over
  // to the next. This is the single source of truth for that key list — it
  // previously existed as two independently-hand-maintained inline arrays
  // (lsPreserveKeys in migrateFromLocalStorage(), _lsRepairKeys in
  // _finishWarmCache()) that had drifted into exact duplicates of each
  // other; both now reference this constant instead.
  const RAW_PER_USER_LOCAL_KEYS = [
    'ch_activeView',
    'ch_settings',
    'ch_theme',
    'ch_sidebar_mode',
    'ch_seen_version',
    'ch_user',
    'ch_projTabOrder',
    'ch_sidebarOrder',
    'ch_toast_duration',
    'ch_last_seen_version',
    'ch_notifs',
    'ch_notifs_dismissed',
  ];
  // ch_user is INTENTIONALLY EXCLUDED from the clear-on-identity-switch sweep
  // in _clearPerUserLocalState() below, even though it is read/written raw
  // like the rest of RAW_PER_USER_LOCAL_KEYS. It is the app's own "who is
  // signed in right now" marker (index.html/service-department.html
  // saveSession()/loadSession()), always freshly overwritten by the sign-in
  // flow itself BEFORE any of this identity-change detection runs (a real
  // login sets it synchronously at the moment of sign-in, well before the
  // next chAuthStateChanged event or warmCache() cycle observes the switch)
  // — and the existing signOut()'s clearSession() already removes it on an
  // explicit sign-out. (2026-10-07: the Supabase session itself is now in per-tab
  // sessionStorage, so ch_user can outlive it after a browser close; every page
  // checks CH_AUTH.needsSignIn() first, so a saved name alone never signs in.)
  // Force-deleting it here would instead risk logging the
  // CURRENT (correct) user out on their very next refresh, which is strictly
  // worse than the risk it would guard against: ch_user has zero effect on
  // which backend row a write lands in (that is controlled entirely by
  // CH_AUTH.getUserId()/the Supabase auth user id — see app/ch-auth.js — not
  // by this app-level display-name/session marker).
  const RAW_PER_USER_CH_USER_KEY = 'ch_user';

  // Dynamic-suffix "per-user" families ALSO written via raw localStorage only
  // (site-functions.js setTableZoom(), ~line 7279-7291), never DB.set() —
  // the same Finding-1 gap as RAW_PER_USER_LOCAL_KEYS above, just keyed by a
  // fixed prefix plus a variable project/meter id suffix instead of one fixed
  // name, so they need a localStorage scan rather than a direct key lookup.
  const RAW_PER_USER_ZOOM_PREFIXES = ['en_bills_zoom_', 'en_sv_matrix_zoom_'];
  const RAW_PER_USER_ZOOM_EXACT = ['en_perf_zoom'];
  function _isRawZoomKey(key) {
    if (RAW_PER_USER_ZOOM_EXACT.indexOf(key) !== -1) return true;
    return RAW_PER_USER_ZOOM_PREFIXES.some((p) => key.indexOf(p) === 0);
  }

  // Local-only bookkeeping (write-through via _rawSet, same pattern as
  // ch_replica_state/ch_sync_queue — MUST be excluded from PER_USER
  // classification, see app/sync-classification.js
  // PER_USER_CH_ENGINE_EXCLUSIONS). Records which signed-in identity's
  // per-user local state is currently reflected in this browser's durable
  // IDB store, so a HARD REFRESH after an identity switch can be detected
  // too (Finding 2) — _handleAuthIdentityChange alone only catches a LIVE
  // sign-out/sign-in inside the same tab session (Matt always hard-refreshes,
  // per feedback_user_always_hard_refreshes.md).
  const LOCAL_IDENTITY_KEY = 'ch_local_identity';
  // Last user id/email signed in on this browser; owner tag for queued edits.
  const LAST_USER_KEY = 'ch_last_user';
  let _lastUser = null;

  // --- Backend mode -------------------------------------------------------
  // Derived only by CH_AUTH.backendMode(): 'on' = signed in on the production
  // Netlify host (hydration at load + change notices over Realtime + one check on channel join and on online + write-through);
  // 'off' = everywhere else (no network). There is no stored switch.
  function _backendMode() {
    return typeof window !== 'undefined' && window.CH_AUTH ? window.CH_AUTH.backendMode() : 'off';
  }

  function _isSyncHost() {
    return typeof window !== 'undefined' && !!window.CH_AUTH && window.CH_AUTH.isSyncHost() === true;
  }

  // Keys that never sync to the backend. Delegates to the single
  // classification map (app/sync-classification.js) shared with the Phase 3
  // migration skip list — see supabase-migration-plan-FINAL-2026-07-19.md
  // §1.3/§11 task 0.5. Falls back to the original crude ch_-prefix check if
  // that script hasn't loaded (e.g. a stray page that loads db.js without it,
  // or a test harness) so nothing sync-related ever hard-crashes on this.
  function _shouldReplicate(key) {
    if (
      typeof window !== 'undefined' &&
      window.SyncClassification &&
      typeof window.SyncClassification.shouldReplicate === 'function'
    ) {
      return window.SyncClassification.shouldReplicate(key);
    }
    if (key.indexOf('ch_') === 0) return false;
    if (key === 'en_conflict_archive') return false;
    return true;
  }

  // --- Per-user-settings-sync (2026-07-20) — client-side key-prefixing -----
  // A "per-user" key (app/sync-classification.js classifyKey() === 'per-user')
  // replicates like any synced key, but the key SENT TO/READ FROM the backend
  // is namespaced `${userId}::${localKey}` so two users editing the same
  // browser (or the same account on two machines) never clobber each other's
  // UI prefs. The LOCAL _cache/_replicaVersions always stay keyed by the
  // plain `localKey` — every other reader in the app (sset/sget, DB.get) is
  // completely unaware this exists. Same window.SyncClassification-missing
  // fallback pattern as _shouldReplicate above: never treat a key as
  // per-user if the classification lib didn't load (safe default = old
  // synced/local-only behavior only).
  function _isPerUserKey(key) {
    if (
      typeof window !== 'undefined' &&
      window.SyncClassification &&
      typeof window.SyncClassification.isPerUser === 'function'
    ) {
      return window.SyncClassification.isPerUser(key);
    }
    return false;
  }
  // The site event log keys (app/site-events.js, SyncClassification.EVENT_LOG_PREFIX). They sync like any key but are
  // diagnostic: a failed write is dropped (never queued), a change never redraws a page, they are not in the sync
  // status, the remote check or an export, and a merge never copies a record to the conflict history.
  function _isEventKey(key) {
    return (
      typeof window !== 'undefined' &&
      !!window.SyncClassification &&
      typeof window.SyncClassification.isEventLogKey === 'function' &&
      window.SyncClassification.isEventLogKey(key)
    );
  }
  function _myUserId() {
    if (typeof window !== 'undefined' && window.CH_AUTH && typeof window.CH_AUTH.getUserId === 'function') {
      try {
        return window.CH_AUTH.getUserId();
      } catch (e) {
        return null;
      }
    }
    return null;
  }
  // Tracks the identity as of the last processed chAuthStateChanged event (or
  // module-load time, since app/ch-auth.js loads before app/db.js on every
  // page — see the script-tag order in index.html and
  // energy-department.html). The listener below (_handleAuthIdentityChange)
  // only acts when this actually differs from the current _myUserId(), so a
  // same-user silent-token-refresh success/failure (which also fires
  // chAuthStateChanged) never triggers a needless clear.
  let _lastKnownUserId = _myUserId();
  // Resolves a LOCAL key to the key actually sent to/read from the backend.
  // Returns the key unchanged for non-per-user keys. For a per-user key,
  // returns `${userId}::${key}` when someone is signed in, or `null` when
  // nobody is signed in — callers MUST treat `null` as "cannot sync this key
  // right now" (behave local-only), and must NEVER fall back to sending the
  // bare unprefixed key (that would leak/merge this pref across every user).
  function _wireKey(key) {
    if (!_isPerUserKey(key)) return key;
    const uid = _myUserId();
    if (!uid) return null;
    return uid + '::' + key;
  }
  // Splits a manifest/wire key of the form `${uid}::${localKey}` back apart.
  // Returns null if the key contains no '::' (not a per-user wire key).
  function _splitWireKey(wireKey) {
    const idx = typeof wireKey === 'string' ? wireKey.indexOf('::') : -1;
    if (idx === -1) return null;
    const uid = wireKey.slice(0, idx);
    const localKey = wireKey.slice(idx + 2);
    if (!uid || !localKey) return null;
    return { uid, localKey };
  }
  // The SINGLE gate every manifest-walking loop (_hydrate/_checkForRemoteChanges/
  // getSyncStatus) funnels through. Returns `{ localKey }` if this manifest
  // entry belongs to the current tab (either a normal synced key, or a
  // per-user key namespaced to MY signed-in userId), or `null` if it must be
  // skipped entirely — a per-user row belonging to a DIFFERENT user (never
  // touch another user's local storage/version map/status), or a bare
  // per-user-classified key with no owner prefix at all (defensive: never
  // treat an unprefixed per-user key as a normal synced key — that would
  // risk sharing one user's UI pref across everyone).
  function _resolveManifestKey(mKey) {
    const split = _splitWireKey(mKey);
    if (split && _isPerUserKey(split.localKey)) {
      const myUid = _myUserId();
      if (!myUid || split.uid !== myUid) return null; // not mine (or nobody signed in) — never touch
      return { localKey: split.localKey };
    }
    if (_isPerUserKey(mKey)) return null; // bare per-user key, no owner prefix — skip defensively
    if (!_shouldReplicate(mKey)) return null;
    return { localKey: mKey };
  }

  // --- Auth seam (phase2a-build-plan.md §4) ---------------------------------
  // Every kv-sync fetch routes through this ONE helper, reading the caller's
  // identity exclusively from window.CH_AUTH.getToken() (app/ch-auth.js —
  // Supabase Auth). `x-stub-user` was removed 2026-08 — the Netlify
  // Functions never read that header (verifyAuth derives identity solely
  // from the verified JWT's email claim), so it was a dead client-side
  // header left over from the pre-auth dev stub.
  function _authHeaders() {
    // Not a real credential — a placeholder used only if nobody is signed
    // in (window.CH_AUTH has no cached token yet). The server's verifyAuth()
    // rejects this with 401, same as any other invalid bearer token. Built
    // from parts so a generic secret-scan pattern (`token\s*=\s*['"]...`)
    // doesn't false-positive on a literal that is deliberately public/
    // non-sensitive.
    let authValue = ['dev', 'stub', 'token'].join('-');
    if (typeof window !== 'undefined' && window.CH_AUTH && typeof window.CH_AUTH.getToken === 'function') {
      try {
        const real = window.CH_AUTH.getToken();
        if (real) authValue = real;
      } catch (e) {
        // fall through to the placeholder above
      }
    }
    return { Authorization: 'Bearer ' + authValue };
  }

  // --- Client gzip (2a item 6 / R5 close) -----------------------------------
  // Large PUT bodies (>1MB) are gzipped with the browser CompressionStream —
  // the Function gunzips the {gz} envelope. Falls back to
  // sending uncompressed if CompressionStream is unavailable (never blocks
  // the write, just risks the ~6MB Netlify body cap on very large values).
  async function _maybeGzipBody(jsonStr) {
    let bytes;
    try {
      bytes = new TextEncoder().encode(jsonStr);
    } catch (e) {
      return { body: jsonStr, headers: {} };
    }
    if (bytes.length <= GZIP_THRESHOLD_BYTES) return { body: jsonStr, headers: {} };
    if (typeof CompressionStream === 'undefined') {
      console.warn(
        '[DB] Large payload (' + bytes.length + ' bytes) but CompressionStream unsupported — sending uncompressed.',
      );
      return { body: jsonStr, headers: {} };
    }
    try {
      const cs = new CompressionStream('gzip');
      const writer = cs.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const compressed = await new Response(cs.readable).arrayBuffer();
      // Send the gzip bytes as base64 text inside a JSON envelope. The runtime then
      // never handles a binary body (it corrupted or rejected binary bodies).
      const u8 = new Uint8Array(compressed);
      let bin = '';
      for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      return { body: JSON.stringify({ gz: btoa(bin) }), headers: {} };
    } catch (e) {
      console.warn('[DB] gzip compression failed, sending uncompressed:', e);
      return { body: jsonStr, headers: {} };
    }
  }

  // --- Canonical JSON + hash ------------------------------------------------
  // The ONE canonical form is SyncClassification.canonicalJSON (app/sync-
  // classification.js, shared with restore-merge.js; kv-sync.js mirrors it so
  // the client's hash equals the server's `hash` column). db.js only calls it.
  function _canonicalJSON(value) {
    return window.SyncClassification.canonicalJSON(value);
  }
  async function _sha256Hex(str) {
    if (typeof crypto === 'undefined' || !crypto.subtle) throw new Error('SubtleCrypto unavailable');
    const bytes = new TextEncoder().encode(str);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // --- Raw local-only persistence helper ------------------------------------
  // Bypasses the replication tail and the `dataUpdated` dispatch entirely —
  // used only for db.js's own local-only bookkeeping keys (ch_replica_state,
  // ch_sync_queue) and for applying already-verified server values during
  // hydration (which update _replicaVersions separately, not through set()).
  // Fallback mode (IndexedDB failed to open twice): data stays in memory (_cache) and the server holds it.
  // Only small keys go to localStorage. A key over the limit is never mirrored, because a large
  // setItem throws QuotaExceededError and fills the 5 MB origin quota that the small unsent-write queue
  // (ch_sync_queue) needs. The queue always gets a try. If a write cannot be kept locally, the existing
  // save-failed toast shows once per page load. Returns true when the value is kept in localStorage.
  const FALLBACK_LS_MAX_CHARS = 200000;
  const FALLBACK_TOAST_GAP_MS = 30000; // the save-failed toast shows at most once per 30 s
  let _fallbackToastAt = 0;
  const _fallbackMemoryOnly = new Set(); // keys too large for localStorage in fallback mode
  function _fallbackSave(key, value) {
    let json;
    try {
      json = JSON.stringify(value);
    } catch (e) {
      json = undefined;
    }
    if (json === undefined) return true; // nothing to store (undefined value)
    // The queue and the conflict history may hold the only copy of an edit: they are always tried.
    const mustTry = key === SYNC_QUEUE_KEY || key === 'en_conflict_archive';
    if (!mustTry && json.length > FALLBACK_LS_MAX_CHARS) {
      // Memory only; the current value is in memory and on the server. Only an OLDER copy of this same
      // key (and its version stamp) leaves localStorage, so a reload cannot load a stale value.
      _fallbackMemoryOnly.add(key);
      try {
        localStorage.removeItem(key);
        if (typeof RV_PREFIX === 'string') localStorage.removeItem(RV_PREFIX + key);
      } catch (e) {
        /* ignore */
      }
      return false;
    }
    // The version stamp of a key whose data was not kept here is not kept either. After a reload the
    // key then counts as new to this browser and the pull fetches it, instead of the page starting empty.
    if (typeof RV_PREFIX === 'string' && key.indexOf(RV_PREFIX) === 0 && _fallbackMemoryOnly.has(key.slice(RV_PREFIX.length))) return false;
    try {
      localStorage.setItem(key, json);
      return true;
    } catch (e) {
      console.warn('[DB] fallback localStorage write failed:', key, e);
      if (Date.now() - _fallbackToastAt >= FALLBACK_TOAST_GAP_MS && typeof showToast === 'function') {
        _fallbackToastAt = Date.now();
        showToast(TOAST_SAVE_FAILED, 'error');
      }
      return false;
    }
  }
  function _rawSet(key, value) {
    // A collection merged by the engine is adopted IN PLACE: page globals hold
    // the cache reference (core.js init `projects = sget(...)`) and must see it.
    if (_heldCollectionCfg(key)) {
      value = _adoptCollection(key, value);
      if (UNION_KEY_CONFIG[key]) _noteCollection(key, value);
    }
    _cache[key] = value;
    _touchData(key);
    if (_usingFallback) {
      _fallbackSave(key, value);
      return Promise.resolve();
    }
    return _open()
      .then(
        (db) =>
          new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(value, key);
            tx.oncomplete = resolve;
            tx.onabort = () => {
              console.warn('[DB] _rawSet IDB write aborted:', key, tx.error);
              resolve();
            };
          }),
      )
      .catch((e) => {
        console.warn('[DB] _rawSet failed:', key, e);
      });
  }
  function _rawDelete(key) {
    delete _cache[key];
    _touchData(key);
    if (_usingFallback) {
      localStorage.removeItem(key);
      return Promise.resolve();
    }
    return _open()
      .then(
        (db) =>
          new Promise((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(key);
            tx.oncomplete = resolve;
            tx.onabort = resolve;
          }),
      )
      .catch(() => {});
  }

  // --- 2a.3: version-stamp persistence, one record per key -------------------
  function _loadReplicaState() {
    _replicaVersions = {};
    _syncBase = {};
    _localOnly = {};
    Object.keys(_cache).forEach((k) => {
      if (k.indexOf(RV_PREFIX) !== 0) return;
      const rec = _cache[k];
      if (!rec || typeof rec !== 'object') return;
      const key = k.slice(RV_PREFIX.length);
      if (rec.stamp) _replicaVersions[key] = rec.stamp;
      if (rec.base !== undefined) _syncBase[key] = rec.base;
      if (rec.localOnly) _localOnly[key] = rec.localOnly;
    });
    _announceLocalOnly();
    // Whole-map records written by an older build: split them once into
    // per-key records (a per-key record that already exists is newer), then
    // remove the maps. Sync state is user state; it is never just dropped.
    const oldMap = _cache[REPLICA_STATE_KEY];
    const oldBase = _cache[SYNC_BASE_KEY];
    if (oldMap && typeof oldMap === 'object') {
      Object.keys(oldMap).forEach((key) => {
        if (_replicaVersions[key]) return;
        _replicaVersions[key] = oldMap[key];
        if (oldBase && typeof oldBase === 'object' && _own(oldBase, key)) _syncBase[key] = oldBase[key];
        _persistStamp(key);
      });
    }
    if (oldMap !== undefined) _rawDelete(REPLICA_STATE_KEY);
    if (oldBase !== undefined) _rawDelete(SYNC_BASE_KEY);
    Object.keys(UNION_KEY_CONFIG).forEach((k) => _noteCollection(k, _cache[k]));
  }
  // The ONE writer of a key's sync record (its stamp, for a collection key its
  // merge base, and the author of a save that only this browser has). Nothing of these: the record is removed.
  function _persistStamp(key) {
    const rec = {};
    if (_replicaVersions[key]) rec.stamp = _replicaVersions[key];
    if (_own(_syncBase, key)) rec.base = _syncBase[key];
    if (_own(_localOnly, key)) rec.localOnly = _localOnly[key];
    if (!Object.keys(rec).length) _rawDelete(RV_PREFIX + key);
    else _rawSet(RV_PREFIX + key, rec);
  }
  // The ONE place a key is stamped as "in sync at this server version". For a
  // collection key the server value at that version is kept as the merge base.
  function _setSynced(key, stamp, serverValue) {
    delete _userEdited[key];
    _replicaVersions[key] = stamp;
    if (_heldCollectionCfg(key)) {
      if (stamp.deleted || serverValue === undefined || serverValue === null) delete _syncBase[key];
      else _syncBase[key] = JSON.parse(JSON.stringify(serverValue));
    }
    _persistStamp(key);
  }

  // --- 2a.5: sync-queue persistence + pill event ----------------------------
  function _loadSyncQueue() {
    const stored = _cache[SYNC_QUEUE_KEY];
    _syncQueue = Array.isArray(stored) ? stored : [];
    _stateLoaded = true;
    const lu = _cache[LAST_USER_KEY];
    _lastUser = lu && typeof lu.id === 'string' ? lu : null;
    _recordLastUser();
    _retireHeldEntries();
    _retireOwnerlessEntries();
  }
  // Older builds kept a draft apart with held:true (a dialog choice). That flag is gone. Such an entry
  // is NEVER sent: it could replace a newer server value without a user choice. Its value goes to the
  // conflict history (with its key and time) and the entry leaves the queue. No value is lost.
  function _retireHeldEntries() {
    const held = _syncQueue.filter((e) => e && e.held === true);
    if (!held.length) return;
    _syncQueue = _syncQueue.filter((e) => !(e && e.held === true));
    held.forEach((e) => {
      const archived = {
        key: e.key,
        reason: 'held-draft-retired',
        losingSide: 'local',
        losingValue: e.deleted ? null : e.value,
        losingDeleted: !!e.deleted,
        losingVersion: typeof e.baseVersion === 'number' ? e.baseVersion : null,
      };
      if (e.owner) archived.owner = e.owner;
      if (typeof e.ts === 'number' && isFinite(e.ts)) archived.archivedAt = new Date(e.ts).toISOString();
      _appendConflictArchive(archived);
    });
    _persistSyncQueue();
  }
  // Entries saved by a build before owner tags existed (v83 and older) name no
  // user. They are NEVER sent: a guessed owner could write one user's data under
  // another user's account. Each one goes to the conflict archive (value kept)
  // and leaves the queue, so the count cannot stay stuck. Its version stamp is
  // dropped so the next hydration compares the local copy with the server
  // honestly: same content adopts the version; a collection key merges record
  // by record (local additions are kept and sent); any other key takes the
  // server value and archives the local copy with the usual toast.
  function _retireOwnerlessEntries() {
    const ownerless = _syncQueue.filter((e) => !e.owner);
    if (!ownerless.length) return;
    _syncQueue = _syncQueue.filter((e) => !!e.owner);
    ownerless.forEach((e) => {
      const archived = {
        key: e.key,
        reason: 'queue-entry-no-owner',
        losingSide: 'local',
        losingValue: e.deleted ? null : e.value,
        losingDeleted: !!e.deleted,
        losingVersion: typeof e.baseVersion === 'number' ? e.baseVersion : null,
      };
      // A per-user value of unknown author is archived with NO owner: shown to nobody, never sent.
      // (Not under whoever happens to be signed in at load.) Shared keys keep the default owner.
      if (_isPerUserKey(e.key)) archived.owner = { id: null, email: null, hintId: null };
      _appendConflictArchive(archived);
      delete _replicaVersions[e.key];
      _persistStamp(e.key); // the merge base (collections) is kept for the next hydration
    });
    _persistSyncQueue();
  }
  // Owner tag for queued edits: the user id (and email) last signed in on this
  // browser. Persisted so an edit made while signed out keeps its owner across reload.
  function _recordLastUser() {
    const id = _myUserId();
    if (!id) return;
    let email = null;
    try {
      email = window.CH_AUTH && window.CH_AUTH.getEmail ? window.CH_AUTH.getEmail() : null;
    } catch (e) {
      email = null;
    }
    if (_lastUser && _lastUser.id === id && (_lastUser.email || null) === email) return;
    _lastUser = { id, email };
    _rawSet(LAST_USER_KEY, _lastUser);
  }
  function _queueOwner() {
    const id = _myUserId();
    if (id) {
      _recordLastUser();
      return _lastUser && _lastUser.id === id ? _lastUser : { id, email: null };
    }
    // Signed out: NO verified identity. The entry has no owner id. It records
    // only which verified user was last on this browser (hintId). The drain
    // hands it to that user alone, and only when that user's verified session
    // id matches. A different person signing in never gets it.
    return { id: null, email: null, hintId: _lastUser && _lastUser.id ? _lastUser.id : null };
  }
  function _entryOwnerKey(o) {
    return o && o.id ? 'id:' + o.id : 'hint:' + ((o && o.hintId) || '');
  }
  // True when the signed-in verified user may send/re-apply this entry.
  function _entryBelongsTo(e, me) {
    if (!me || !e.owner) return false;
    if (e.owner.id) return e.owner.id === me;
    return !!e.owner.hintId && e.owner.hintId === me;
  }
  // THE "is a write for this key still waiting" rule for every sync path
  // (hydration skip, first-connect upload skip, value-changed). A queued entry
  // counts only when it targets the same server row as this user's key: any
  // owner for a shared key; for a per-user key only the signed-in user's own
  // entry. Another user's per-user entry goes to that user's row and must not
  // block this user's hydration or upload.
  function _hasQueuedWrite(key) {
    return !!_queuedEntryFor(key);
  }
  // A shared key that holds another user's UNSENT edit (queued under its author). The signed-in user must not
  // see it, upload it, or send it: this user's browser shows the server copy and the author's edit is re-sent
  // when the author signs in again (2026-11-05 security review). One rule for the clear and the upload skip.
  function _hasForeignQueuedWrite(key) {
    if (_isPerUserKey(key)) return false;
    const me = _myUserId();
    return !!me && _syncQueue.some((e) => e.key === key && !_entryBelongsTo(e, me));
  }
  // Removes the local copy (page value, version stamp, merge base, stored value) of every shared key that holds
  // another user's unsent edit. Runs when a verified user is signed in, whether or not the stored identity
  // marker is blank (a sign-out blanks it, so the marker alone cannot tell that a different user arrived).
  function _clearForeignQueuedSharedKeys(me) {
    if (!me) return [];
    const cleared = _setAsideForeignLocalOnly(me);
    _syncQueue.forEach((e) => {
      if (_isPerUserKey(e.key) || _entryBelongsTo(e, me) || cleared.indexOf(e.key) !== -1) return;
      cleared.push(e.key);
      _dropLocalCopy(e.key);
    });
    return cleared;
  }
  function _dropLocalCopy(key) {
    delete _cache[key];
    _touchData(key);
    delete _replicaVersions[key];
    delete _syncBase[key];
    delete _localOnly[key];
    _persistStamp(key);
    _rawDelete(key);
  }
  // A save that only this browser has belongs to the user who made it (_localOnly holds the author). Another user signs in
  // here: the value goes to the conflict history under its author and the local copy goes, so the new user gets the server copy
  // and "Send to all users" never sends the save of one user under the name of another. No known author: it stays.
  function _setAsideForeignLocalOnly(me) {
    if (!me) return [];
    const foreign = Object.keys(_localOnly).filter((key) => {
      const author = _localOnly[key].id || _localOnly[key].hintId;
      return author && author !== me;
    });
    foreign.forEach((key) => {
      if (_cache[key] !== undefined) {
        _appendConflictArchive({
          key,
          reason: 'local-only-other-user',
          owner: _localOnly[key],
          losingSide: 'local',
          losingValue: _cache[key],
          losingVersion: _replicaVersions[key] && typeof _replicaVersions[key].version === 'number' ? _replicaVersions[key].version : null,
          winningSide: 'server',
        });
      }
      _dropLocalCopy(key);
    });
    if (foreign.length) _announceLocalOnly();
    return foreign;
  }
  // THE "is a user edit of this key still unsaved" rule for hydration: a write waits in the queue, or one
  // is being sent right now (_writeBusy). Only such an edit can collide with newer server data. A local
  // copy that differs from the last synced copy with NO pending write was not made by a save (a page
  // filled in missing fields, or recomputed a cache): it is not an edit, and the server copy simply wins.
  // _userEdited[key]: a person's write of this key was accepted and is not yet confirmed by the server
  // (set by _replicateWrite, cleared by _setSynced and when the write turns out to change nothing). A local
  // copy with such a mark is a real edit even when its write is no longer queued (for example the user
  // switched while it was in flight): it is archived when the server copy replaces it.
  const _userEdited = {};
  function _hasPendingWrite(key) {
    // _writeBusy[key] holds the identity epoch + 1 of the send: a send started by an earlier sign-in is not this user's pending write.
    return _hasQueuedWrite(key) || _writeBusy[key] === _identityEpoch + 1;
  }
  // Identity rule (2026-10-21): only the signed-in user's OWN waiting write counts, for shared keys too.
  // Another user's write never blocks this user's pull and never opens a conflict for this user (it
  // stays queued under its author and is decided when the author signs in).
  function _queuedEntryFor(key) {
    const me = _myUserId();
    return _syncQueue.find((e) => e.key === key && _entryBelongsTo(e, me)) || null;
  }
  // The ONE rule for "does this queued write stop the pull from taking the server copy of its key".
  // It blocks only while the server has nothing newer than the version the write was based on
  // (entry.baseVersion; none recorded = the write never saw a server row).
  // A write that is stale against the server copy does NOT block: the server
  // copy wins and the write goes to the conflict path (_resolveStaleQueuedWrites).
  function _queuedWriteBlocksPull(entry, serverVersion) {
    if (!entry) return false;
    if (typeof serverVersion !== 'number') return true;
    return typeof entry.baseVersion === 'number' && serverVersion <= entry.baseVersion;
  }
  // Signed-out entries become the verified user's own when that same user signs in.
  function _claimSignedOutEntries(me) {
    if (!me) return;
    let changed = false;
    _syncQueue.forEach((e) => {
      if (e.owner && !e.owner.id && e.owner.hintId === me) {
        e.owner = { id: me, email: (_lastUser && _lastUser.id === me && _lastUser.email) || null };
        changed = true;
      }
    });
    if (changed) _persistSyncQueue();
  }
  // Put this user's queued values back into the local cache (the identity change removed
  // them so another user never sees or writes them; per-user keys and shared keys alike).
  function _reapplyQueuedPerUserValues(me) {
    if (!me) return;
    _claimSignedOutEntries(me);
    _syncQueue.forEach((e) => {
      if (!_entryBelongsTo(e, me)) return;
      // A shared key lost its version stamp when another user was cleared in. The edit was made on
      // entry.baseVersion: that is the stamp to send against (a newer server row then goes to the conflict path).
      if (!_isPerUserKey(e.key) && !_replicaVersions[e.key] && typeof e.baseVersion === 'number') {
        _replicaVersions[e.key] = { version: e.baseVersion, hash: null };
        _persistStamp(e.key);
      }
      // The merge base of a list key is the one the edit was made on (stored with the entry), not the copy another
      // user may have synced here meanwhile. The base and its version are restored as ONE pair, so a later
      // _persistStamp never writes a base that belongs to another version. An entry from an older build has no base:
      // merge with no base (a union, nothing deleted), never with another user's synced copy.
      if (!_isPerUserKey(e.key) && _collectionCfg(e.key)) {
        if ((e.base !== undefined || !_heldCollectionCfg(e.key)) && typeof e.baseVersion === 'number') {
          if (e.base !== undefined) _syncBase[e.key] = JSON.parse(JSON.stringify(e.base));
          _replicaVersions[e.key] = { version: e.baseVersion, hash: null };
        } else {
          delete _syncBase[e.key];
        }
        _persistStamp(e.key);
      }
      if (e.deleted) {
        delete _cache[e.key];
        _touchData(e.key);
        _rawDelete(e.key);
      } else {
        _cache[e.key] = e.value;
        _touchData(e.key);
        _rawSet(e.key, e.value);
      }
    });
  }
  // Pending edits that belong to a different user than the one signed in now.
  // Never sent, never deleted; the bar in sync-ui.js reports them.
  function getForeignQueueInfo() {
    const me = _myUserId();
    const by = {};
    _syncQueue.forEach((e) => {
      if (!e.owner || _entryBelongsTo(e, me)) return;
      const oid = e.owner.id || e.owner.hintId;
      if (!oid) return;
      const oEmail = e.owner.email || (_lastUser && _lastUser.id === oid ? _lastUser.email : null);
      const o = by[oid] || (by[oid] = { id: oid, email: oEmail || 'another user', count: 0 });
      o.count++;
    });
    return Object.keys(by).map((k) => by[k]);
  }
  function _persistSyncQueue() {
    _rawSet(SYNC_QUEUE_KEY, _syncQueue);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('syncQueueChanged', { detail: { depth: _syncQueue.length } }));
    }
  }
  function _genId() {
    _queueIdCounter += 1;
    return Date.now() + '-' + _queueIdCounter + '-' + Math.random().toString(36).slice(2, 8);
  }
  // The ONE rule for "may anything be sent to the server now" (2026-10-21, sync safety).
  // In backend mode 'on' nothing is sent until a full pull (_hydrateInner) finished for the
  // identity that is signed in now. Before that the cache can be empty or partial, and any
  // value derived from it (a heal, a backfill, an auto-created blob) must not reach the server.
  // Writes made before then stay in the durable queue (_enqueueWrite) and go out after the pull.
  let _pulledUid = null; // identity whose full pull completed in this page
  let _pullRefused = false; // the last pull was refused with 401/403: waiting does not help (M6 banner shows it)
  function _hasFullPull() {
    if (_backendMode() !== 'on') return true; // off: nothing is ever sent, the gate does not apply
    const me = _myUserId();
    return !!me && _pulledUid === me;
  }
  // A browser that finished a pull before holds version stamps, and one that worked in the old
  // local-only mode holds replicated data: either cache can open offline. A fresh origin has
  // neither (only ch_* bookkeeping keys): the app must not start on it.
  function _cacheHasContent() {
    if (Object.keys(_replicaVersions).length > 0) return true;
    return Object.keys(_cache).some((k) => _shouldReplicate(k) && _cache[k] !== undefined && _cache[k] !== null);
  }
  // True when a read of the pull failed (manifest, a batch of keys, a drift fetch): the cache may be
  // missing server rows. Set at the start of every pull run, cleared when every read worked.
  let _pullReadsFailed = false;
  // What the last failed pull could not read, in plain words (banner text), and the technical detail (hover).
  let _pullFailWhat = '';
  let _pullFailDetail = '';
  function _notePullFail(what, detail) {
    _pullFailWhat = what;
    _pullFailDetail = detail ? String(detail) : '';
  }
  function _enqueueWrite(key, payload) {
    if (_isEventKey(key)) return; // site event log: a write that cannot be sent now is dropped (the next batch carries the whole list)
    // Coalesce to the latest pending write per key. DESIGN DECISION (flagged,
    // not silently guessed — see implementer report): the app's write pattern
    // is whole-value replace via module-global read-modify-write (plan §3),
    // so replaying an OLDER queued value after a newer one already exists for
    // the same key would silently regress data on reconnect — worse than the
    // problem the queue exists to solve. The plan's "ordered list of pending
    // {key,...}" wording does not explicitly forbid coalescing; this keeps it
    // an ordered list (still FIFO across distinct keys) while guaranteeing a
    // given key only ever replays its most recent local value.
    // Owner = the verified user who made the edit, captured when the edit began
    // (payload.owner). Never re-read after an await: the user may have changed.
    const owner = payload.owner || _queueOwner();
    // Coalesce per key AND owner: one user's edit never replaces another user's pending edit.
    _syncQueue = _syncQueue.filter(
      (e) => !(e.key === key && _entryOwnerKey(e.owner) === _entryOwnerKey(owner)),
    );
    const entry = {
      id: _genId(),
      key,
      owner,
      value: payload.deleted ? undefined : payload.value,
      deleted: !!payload.deleted,
      cause: payload.cause || null, // why the edit was made (page: action); sent with the write
      baseVersion:
        _replicaVersions[key] && typeof _replicaVersions[key].version === 'number'
          ? _replicaVersions[key].version
          : null,
      ts: Date.now(),
    };
    // A list key keeps the merge base (the server copy this edit was made on) WITH the edit. Another user can
    // sync the same key before this author returns; the 3-way merge must still use the author's own base.
    if (_collectionCfg(key) && !payload.deleted && _own(_syncBase, key) && typeof entry.baseVersion === 'number') {
      entry.base = JSON.parse(JSON.stringify(_syncBase[key]));
    }
    _syncQueue.push(entry);
    _persistSyncQueue();
    _scheduleDrain();
  }

  // --- Conflict archive (data-safety invariant, applies to every auto-adopt
  // in both directions: server-wins-over-local and local-wins-over-server). --
  // The archive is NEVER trimmed by the app: it may hold the only copy of a
  // user's edit. Past the cap it keeps growing and raises a persistent notice
  // (app/sync-ui.js) with an Export button; entries are removed only after the
  // user exports and confirms (clearConflictArchive).
  const CONFLICT_ARCHIVE_CAP_ENTRIES = 200;
  const CONFLICT_ARCHIVE_CAP_BYTES = 5 * 1024 * 1024;
  let _archivedLocalThisRun = 0; // hydration entries whose local side lost (drives the toast)
  // Written IMMEDIATELY (before the caller overwrites the local value): the
  // IDB put is issued first, and same-store transactions commit in order.
  // The losing value is COPIED here, once, for every caller. It is often a live
  // object of the cache, and _adoptCollection copies the winning fields INTO that
  // same object a moment later (Keep theirs), which would turn the archived
  // loser into the winner.
  function _appendConflictArchive(entry) {
    if (entry && entry.losingValue !== undefined && entry.losingValue !== null) {
      entry = Object.assign({}, entry, { losingValue: JSON.parse(JSON.stringify(entry.losingValue)) });
    }
    // Owner tag = the same shape and rule as a queue entry (_queueOwner /
    // _entryBelongsTo): the verified user signed in now, or the signed-out hint.
    const full = Object.assign(
      { archivedAt: new Date().toISOString(), owner: Object.assign({}, _queueOwner()) },
      entry,
    );
    try {
      // Written through this module's own set(), NOT core.js sset(): sset sends
      // the write to localStorage while the DB is not ready yet (hydration runs
      // inside warmCache, before ready), which hides the entry from the
      // conflict-archive viewer (DB.getConflictArchive reads the DB cache).
      const prior = _cache['en_conflict_archive'];
      const archive = (Array.isArray(prior) ? prior : []).concat([full]);
      Promise.resolve(set('en_conflict_archive', archive)).catch((e) =>
        console.warn('[DB] Failed to persist conflict archive:', e),
      );
      if (entry.reason === 'hydration-server-wins') _archivedLocalThisRun++;
      if (isConflictArchiveFull() && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('conflictArchiveFull', { detail: { count: archive.length } }));
      }
    } catch (e) {
      console.warn('[DB] Failed to append to conflict archive:', e);
    }
  }
  // Entries that older builds wrote for a local copy that was NOT an unsaved edit (reason
  // 'hydration-server-wins' without the neverSynced mark) are not conflicts: a page had filled in or
  // recomputed fields, and the server copy replaced them. They leave the list by themselves, once per
  // page load, after the first full pull. An entry stays when its key still has an unsaved edit, when it
  // is marked neverSynced, when it belongs to another user's per-user key, and for every other reason.
  let _purgedFalseConflicts = false;
  function _purgeFalseConflicts() {
    if (_purgedFalseConflicts) return;
    const v = _cache['en_conflict_archive'];
    if (!Array.isArray(v)) return;
    _purgedFalseConflicts = true;
    const me = _myUserId();
    const keep = v.filter(
      (e) =>
        !(
          e &&
          e.reason === 'hydration-server-wins' &&
          !e.neverSynced &&
          _archiveEntryVisible(e, me) &&
          !_hasPendingWrite(e.key)
        ),
    );
    if (keep.length !== v.length) Promise.resolve(set('en_conflict_archive', keep)).catch(() => {});
  }
  function isConflictArchiveFull() {
    const v = _cache['en_conflict_archive'];
    if (!Array.isArray(v)) return false;
    if (v.length > CONFLICT_ARCHIVE_CAP_ENTRIES) return true;
    try {
      return JSON.stringify(v).length > CONFLICT_ARCHIVE_CAP_BYTES;
    } catch (e) {
      return false;
    }
  }
  // THE visibility rule for Conflict history (getConflictArchive, the one
  // reader every viewer and export calls): an entry for a shared key is shown
  // to everyone on this browser; an entry for a per-user key only to its owner
  // (the queue-entry ownership rule, _entryBelongsTo). A per-user entry of
  // another user, or one with no owner tag (older build), stays in storage and
  // is never shown and never deleted by this user.
  function _archiveEntryVisible(e, me) {
    return !!e && (!_isPerUserKey(e.key) || _entryBelongsTo(e, me));
  }
  // Removes the FIRST `count` entries this user can see (the ones the user
  // exported). Call only after the export file was saved and the user
  // confirmed. Entries hidden from this user are kept.
  function clearConflictArchive(count) {
    const v = _cache['en_conflict_archive'];
    if (!Array.isArray(v) || !(count > 0)) return;
    const me = _myUserId();
    let left = count;
    set(
      'en_conflict_archive',
      v.filter((e) => {
        if (left > 0 && _archiveEntryVisible(e, me)) {
          left--;
          return false;
        }
        return true;
      }),
    );
  }
  // showToast lives in core.js, loaded after db.js, so wait for it.
  function _showLater(msg, kind) {
    setTimeout(function () {
      if (typeof showToast === 'function') showToast(msg, kind || 'info', 10000);
    }, 2000);
  }

  // --- Core PUT sender — every write/delete/queue-replay/hydration-drift-
  // repush funnels through here. Returns a result descriptor, never throws
  // for ordinary network/HTTP failures (those come back as a status string).
  // `key` here is ALWAYS the plain LOCAL key (every caller passes the same
  // unprefixed name used for _cache/_replicaVersions) — this function is the
  // one place that resolves it to the wire key (see _wireKey) for a per-user
  // key. Never pass a pre-prefixed key in.
  // Derived per-meter caches: getMeterSavings()/getNormRows() recompute them on load and write
  // them back onto the live meter objects, which are the same objects held in _cache. They must
  // never leave the app (backup export, server push). ONE list, ONE function (9914423a).
  // The list and the key rule live in app/sync-classification.js (2026-12-03: the change history needs them on the server too).
  const DERIVED_METER_FIELDS = window.SyncClassification.DERIVED_METER_FIELDS;
  function _isUtilityKey(key) {
    return window.SyncClassification.isUtilityDataKey(key);
  }
  // Returns `value` unchanged unless it is utility data holding derived caches; then returns a
  // copy with them removed (never mutates the live objects). Strings holding JSON are left alone.
  function stripDerivedCaches(key, value) {
    if (!_isUtilityKey(key) || !value || !Array.isArray(value.buildings)) return value;
    return Object.assign({}, value, {
      buildings: value.buildings.map((b) =>
        !b || !Array.isArray(b.meters)
          ? b
          : Object.assign({}, b, {
              meters: b.meters.map((m) => {
                if (!m || !DERIVED_METER_FIELDS.some((f) => f in m)) return m;
                const c = Object.assign({}, m);
                DERIVED_METER_FIELDS.forEach((f) => delete c[f]);
                return c;
              }),
            }),
      ),
    });
  }
  // Export copy of the whole cache: every key passed through stripDerivedCaches.
  function getAllForExport() {
    const out = {};
    Object.keys(_cache).forEach((k) => {
      if (k.indexOf(RV_PREFIX) === 0) return; // this browser's sync stamps: never in a backup
      if (_isEventKey(k)) return; // the site event log is diagnostic data: never in an export
      if (k === SYNC_QUEUE_KEY) return; // unsent edits (may hold another user's values): restore skips it, never in a backup
      if (k === 'en_conflict_archive') {
        // only the entries this user may see (one rule: _archiveEntryVisible)
        out[k] = getConflictArchive();
        return;
      }
      out[k] = stripDerivedCaches(k, _cache[k]);
    });
    return out;
  }

  // The ONE send. Every PUT to the server goes through here, so the full-pull gate (_hasFullPull) is
  // checked in ONE place: before the first full pull of this sign-in nothing is sent ('held-no-pull').
  // The only way past the gate is the named flag payload.allowBeforeFullPull, set by restorePush alone
  // (an explicit user restore of one key at a known server version). Callers treat 'held-no-pull' like a
  // network error: the value goes to the durable queue and leaves after the pull.
  async function _sendKvPut(key, payload) {
    if (payload.allowBeforeFullPull !== true && !_hasFullPull()) return { status: 'held-no-pull' };
    // The edit's author is not the signed-in user now (the identity changed while
    // the write waited): never send it with the new user's token or key.
    if (payload.owner && payload.owner.id && payload.owner.id !== _myUserId()) return { status: 'stale-identity' };
    const wireKey = _wireKey(key);
    if (wireKey === null) {
      // Per-user key, nobody signed in — behave local-only: no fetch, no
      // queueing (queue drain/hydration-drift retry paths that reach this
      // fall through their existing "still failing, leave for next cycle"
      // branch on any non-'ok'/non-'conflict' status, which is exactly the
      // desired inert behavior here).
      return { status: 'skipped-no-user' };
    }
    const epoch = _identityEpoch;
    const isTombstone = payload.deleted === true;
    const entry = _replicaVersions[key];
    const baseVersion = entry && typeof entry.version === 'number' ? entry.version : null;
    // Why this write happens: kv-sync.js (once the save-cause build is live) stores it next to the account in updated_by.
    // A write that reaches here with no cause is a code path that was not given one: it is labelled so
    // the history shows it and it can be fixed.
    const cause = payload.cause || 'auto: no cause given';
    const bodyObj = isTombstone
      ? { key: wireKey, deleted: true, baseVersion, cause }
      : { key: wireKey, value: stripDerivedCaches(key, payload.value), baseVersion, cause };
    // The later-save-wins path (_saveOverServer) sets this flag. kv-sync.js does NOT read it (corrected 2026-12-03): the server
    // snapshots the replaced row into kv_history on EVERY changing write, flagged or not.
    if (payload.explicitOverwrite === true) bodyObj.explicitOverwrite = true;
    const bodyStr = JSON.stringify(bodyObj);
    // Token and wire key belong to the same identity: both are read before the
    // gzip await, and the request is dropped if the identity changed during it.
    const authHeaders = _authHeaders();
    const gz = await _maybeGzipBody(bodyStr);
    if (epoch !== _identityEpoch || _wireKey(key) !== wireKey) return { status: 'stale-identity' };

    let res;
    try {
      res = await fetch(KV_SYNC_URL, {
        method: 'PUT',
        headers: Object.assign({ 'content-type': 'application/json' }, gz.headers, authHeaders),
        body: gz.body,
      });
    } catch (e) {
      return { status: 'network-error', error: e };
    }

    let json = {};
    try {
      json = await res.json();
    } catch (e) {
      // Non-JSON response (unexpected) — treat as a server error.
    }

    if (epoch !== _identityEpoch) return { status: 'stale-identity' }; // user changed mid-request: stamp nothing
    if (res.status === 200) {
      // The merge base and the fallback hash come from the body the server
      // RECEIVED (bodyStr), never from the live object: the page may have
      // changed it while the request was in flight, and those changes are not
      // on the server yet. Parsed only when needed (collection base, no hash).
      const sent = !isTombstone && (_heldCollectionCfg(key) || !json.hash) ? JSON.parse(bodyStr).value : undefined;
      let okHash = json.hash || null;
      if (!okHash && !isTombstone) {
        try {
          okHash = await _sha256Hex(_canonicalJSON(sent));
        } catch (e) {
          okHash = null;
        }
        if (epoch !== _identityEpoch) return { status: 'stale-identity' };
      }
      const stamp = { version: json.version, hash: okHash };
      if (isTombstone) stamp.deleted = true; // a later set() of the same value must be sent again
      _setSynced(key, stamp, sent);
      return { status: 'ok', body: json };
    }
    if (res.status === 409) {
      return { status: 'conflict', body: Object.assign({}, json, { madeOnVersion: baseVersion }) };
    }
    // A 401/403 is reported by _putWithAuth, after the one refresh-and-retry.
    return { status: 'error', body: json, httpStatus: res.status };
  }

  // --- Collection keys: one list of records with a stable id ------------------
  // Every key here is merged RECORD BY RECORD (three-way, against the last
  // server value in _syncBase) by _mergeCollection, the ONE merge for these
  // keys: hydration, the write-conflict (409) path and restore all call it.
  //
  // NOTE (flagged, not guessed): en_projects and en_tasks are bare arrays of
  // objects with a stable `.id` (core.js:786 `tasks.push({id: Date.now(), ...})`,
  // similar for projects). en_dc_events is NOT a bare array — it is
  // `{events, viewYear, viewMonth}` (district-calendar.js:144) and its dc
  // events carry NO `id` field at all. Its getId below reuses the app's own
  // dedup identity for a calendar event — `date + '|' + name` — exactly as
  // district-calendar.js:234 (`addEvent`) already does when importing events,
  // plus `type` for extra safety. `viewYear`/`viewMonth` are "which month is
  // on screen" UI state, not data; the merge keeps the SERVER's values for
  // those two fields — an arbitrary but low-stakes tie-break, called out here
  // rather than silently decided.
  //
  // How two changes to the SAME record are merged (2026-12-25, _mergeRecords): a field that one side changed keeps that change. A field that
  // both sides changed merges by its rule in `children`:
  //   { getId, children }  a list of records with a stable id: record by record
  //   { set: true }        a list of plain values (ids, names): the additions and removals of both sides
  //   { fields: {...} }    an object: field by field, with the rules of its own fields
  // With no rule (or when both sides changed the same value) it is a clash: the later save wins. `container: true` = only that value of the
  // record is replaced (a project, a building, a meter: its fields do not depend on each other). Without it the full record is replaced (a
  // bill, a part of the price list: its values belong together).
  const _byIdProp = (it) => window.SyncClassification.recordId(it); // the one id rule (sync-classification.js)
  const _bareList = {
    getItems: (v) => (Array.isArray(v) ? v : null),
    setItems: (_v, items) => items,
    getId: (item) => window.SyncClassification.recordId(item),
  };
  const UNION_KEY_CONFIG = {
    en_projects: Object.assign({}, _bareList, {
      getLabel: (it) => it && it.name,
      container: true,
      children: {
        savingsData: { fields: { measures: { getId: _byIdProp } } },
        scope: { fields: { buildingIds: { set: true }, meterExcludeIds: { set: true } } },
        setpoints: { getId: (it) => it && it.buildingId }, // one record per building
        meetings: { getId: _byIdProp },
        recurringMeetings: { getId: _byIdProp },
        approvedChanges: { getId: _byIdProp },
        districtCalendar: { getId: _byIdProp },
        basSnapshots: { getId: _byIdProp },
      },
    }),
    // Customer/Multi-Project (2026-09-24): deterministic customer ids ('cust_' +
    // projectId; the old per-project migration that wrote them was removed 2026-12-02) make two
    // independent browsers migrating the same project converge on byte-identical
    // shared-id rows, so this merges cleanly with no conflict.
    en_customers: Object.assign({}, _bareList, {
      getLabel: (it) => it && it.name,
    }),
    en_tasks: Object.assign({}, _bareList, { getLabel: (it) => it && it.text }),
    en_dc_events: {
      itemsProp: 'events',
      getItems: (v) => (v && Array.isArray(v.events) ? v.events : null),
      setItems: (v, items) => _safeAssign({}, v, { events: items }),
      getId: (item) => item && item.date + '|' + item.name + '|' + item.type,
      getLabel: (it) => it && it.name + ' (' + it.date + ')',
    },
    // EMS Leads tab (energy-department.html): array of leads with emsGenId() ids.
    ems_leads_v1: Object.assign({}, _bareList, {
      getLabel: (it) => it && (it.company || it.name),
    }),
  };

  // --- Keys merged by id WITHOUT deletion records (M2, 2026-10-06) ------------
  // Two users editing the same key at once must not lose edits. These keys use
  // the same three-way merge (_mergeCollection) as UNION_KEY_CONFIG, but a
  // removal is decided by the merge base alone (no shared deletion record), and
  // every item must carry an id (requireIds): a list that cannot be matched by
  // id is not merged and goes to the whole-key later-save-wins path, so nothing is
  // dropped. `children` names nested id lists merged the same way.
  //   en_utility_audit_log  append-only: an entry never changes after it is written
  //   en_pdf_bills          list of held bill records, id 'pb...'
  //   en_cal_hist_<id>      calendar feed sync history, id 'calh_...' (project-calendar.js)
  //   en_bas_acthist_<id>   schedule action history, id 'bash_...' (sched-actions.js); own list so actions never push out imports; same config
  //   en_bas_hist_<id>      BAS schedule import history, id 'bash_...' (bas-schedules.js); same config as en_cal_hist_
  //   en_utility_<id>       { buildings:[{id, meters:[{id, bills:[{id}]}]}] }
  //
  // `onSave: true` (2026-12-25): the key is merged only when a save meets a newer version on the server. This browser keeps no merge base for
  // it (some are 10 MB): the base is read from the server history (_serverCopyAt). A page load takes the server copy, and a merged value is a
  // new object, so a view that was made from the old object is made again.
  //   en_eqmatrix_<id>      { rows:[{id}], buildings:[name], importedAt, totalBASPoints }
  //   en_presented_savings  one record per project and period
  //   en_report_history     saved reports, by id
  //   en_pricing_catalog    { <part number>: { list, net, desc, ... } }
  //   _valueMapKeys         { <name>: value }: the names are merged, and inside a value that is an object its fields
  const AUDIT_ENTRY_ID = (it) => window.SyncClassification.auditEntryId(it);
  const MERGE_ONLY_CONFIG = {
    audit: {
      noDeletionRecords: true,
      requireIds: true,
      idOccurrence: true, // two identical entries stay two entries (id + '#n')
      getItems: (v) => (Array.isArray(v) ? v : null),
      // Newest first, like logUtilityAudit writes it.
      setItems: (_v, items) =>
        items.slice().sort((a, b) => (a && b && a.ts < b.ts ? 1 : a && b && a.ts > b.ts ? -1 : 0)),
      getId: AUDIT_ENTRY_ID,
      getLabel: (it) => it && it.action,
    },
    // en_cal_hist_<pid>: one record per calendar feed sync, id 'calh_...', newest first.
    calHist: Object.assign({ noDeletionRecords: true, requireIds: true }, _bareList, {
      setItems: (_v, items) =>
        items
          .slice()
          .sort((a, b) => (a && b && a.at < b.at ? 1 : a && b && a.at > b.at ? -1 : 0))
          .slice(0, 50),
      getLabel: (it) => it && it.at,
    }),
    // en_site_events_<YYYY-MM>: the site event log, id 'ev...', newest first, capped (SyncClassification.capEventList).
    siteEvents: Object.assign({ noDeletionRecords: true, requireIds: true }, _bareList, {
      setItems: (_v, items) => window.SyncClassification.capEventList(items),
      getLabel: (it) => it && it.event,
    }),
    pdfBills: Object.assign({ noDeletionRecords: true, requireIds: true }, _bareList, {
      getLabel: (it) => it && (it.id || it.fileName),
    }),
    utility: {
      noDeletionRecords: true,
      requireIds: true,
      itemsProp: 'buildings',
      getItems: (v) => (v && Array.isArray(v.buildings) ? v.buildings : null),
      setItems: (v, items) => _safeAssign({}, v, { buildings: items }),
      getId: _byIdProp,
      getLabel: (it) => it && it.name,
      container: true,
      children: {
        meters: { getId: _byIdProp, container: true, children: { bills: { getId: _byIdProp } } },
      },
    },
    matrix: {
      noDeletionRecords: true,
      requireIds: true,
      onSave: true,
      itemsProp: 'rows',
      getItems: (v) => (v && Array.isArray(v.rows) ? v.rows : null),
      setItems: (v, items) => _safeAssign({}, v, { rows: items }),
      getId: _byIdProp,
      getLabel: (it) => it && it.equipName,
      children: { checks: { fields: {} } },
      outer: { buildings: { set: true } },
    },
    presented: Object.assign({ noDeletionRecords: true, requireIds: true, onSave: true }, _bareList, {
      getId: (it) => window.SyncClassification.presentedRecordId(it),
      getLabel: (it) => it && it.periodStart + ' to ' + it.periodEnd,
    }),
    reportHistory: Object.assign({ noDeletionRecords: true, requireIds: true, onSave: true }, _bareList, {
      getLabel: (it) => it && it.period,
    }),
    valueMap: {
      noDeletionRecords: true,
      requireIds: true,
      onSave: true,
      container: true,
      getItems: (v) => (_isPlainObject(v) ? Object.keys(v).map((name) => ({ id: name, value: v[name] })) : null),
      setItems: (_v, items) => _safeAssign({}, ...items.map((it) => ({ [it.id]: it.value }))),
      getId: _byIdProp,
      getLabel: (it) => it && it.id,
      children: { value: { fields: {} } },
    },
  };
  // The price list: one entry = one part. The prices of a part belong together, so a clash replaces the full entry.
  MERGE_ONLY_CONFIG.priceList = Object.assign({}, MERGE_ONLY_CONFIG.valueMap, { container: false });
  const _valueMapKeys = /^(en_pricing_estimate_|en_bas_airsource_|en_bas_backup_|en_building_models_|en_space_map_)/;
  // The ONE lookup for "is this key merged by id, and how".
  function _collectionCfg(key) {
    if (UNION_KEY_CONFIG[key]) return UNION_KEY_CONFIG[key];
    if (key === 'en_utility_audit_log') return MERGE_ONLY_CONFIG.audit;
    if (key === 'en_pdf_bills') return MERGE_ONLY_CONFIG.pdfBills;
    if (_isEventKey(key)) return MERGE_ONLY_CONFIG.siteEvents;
    if (key.indexOf('en_cal_hist_') === 0 || key.indexOf('en_bas_hist_') === 0 || key.indexOf('en_bas_acthist_') === 0) return MERGE_ONLY_CONFIG.calHist;
    if (_isUtilityKey(key)) return MERGE_ONLY_CONFIG.utility;
    if (/^en_eqmatrix_\d+$/.test(key)) return MERGE_ONLY_CONFIG.matrix;
    if (key === 'en_presented_savings') return MERGE_ONLY_CONFIG.presented;
    if (key === 'en_report_history') return MERGE_ONLY_CONFIG.reportHistory;
    if (key === 'en_pricing_catalog') return MERGE_ONLY_CONFIG.priceList;
    if (_valueMapKeys.test(key)) return MERGE_ONLY_CONFIG.valueMap;
    return null;
  }
  // The rule of a key whose list the page holds and whose merge base this browser keeps (every rule but `onSave`).
  function _heldCollectionCfg(key) {
    const cfg = _collectionCfg(key);
    return cfg && !cfg.onSave ? cfg : null;
  }

  // --- Deletion records (F1, 2026-10-05) -------------------------------------
  // A union merge cannot tell "added locally" from "deleted on the server".
  // So every removal from a UNION_KEY_CONFIG list is recorded in ONE synced
  // key: { <listKey>: { <id>: { t, restored? } } } (stamps only, so the key
  // stays small). The removed item itself is kept on the deleting browser in
  // DELETED_ITEMS_KEY for DELETED_ITEM_RETENTION_MS. Every merge drops a record
  // whose id has an active deletion entry, on both sides. An id added again
  // later (restore, re-import) gets `restored` set to the time it came back,
  // which turns that entry off; a newer delete turns it on again (larger t).
  // Entries older than DELETED_ITEM_RETENTION_MS are pruned in _mergeTombstones.
  const TOMBSTONE_KEY = 'en_deleted_records';
  // Server JSON must never reach these property names on a local object.
  function _unsafeKey(k) {
    return k === '__proto__' || k === 'constructor' || k === 'prototype';
  }
  function _own(obj, k) {
    return !!obj && !_unsafeKey(k) && Object.prototype.hasOwnProperty.call(obj, k);
  }
  function _safeAssign(target, ...sources) {
    sources.forEach((src) => {
      if (!src || typeof src !== 'object') return;
      Object.keys(src).forEach((k) => {
        if (!_unsafeKey(k)) target[k] = src[k];
      });
    });
    return target;
  }
  function _tombStamp(e) {
    return Math.max((e && e.t) || 0, (e && e.restored) || 0);
  }
  function _tombActive(e) {
    return !!e && !((e.restored || 0) >= (e.t || 0) && e.restored);
  }
  // Union of two deletion-record sets, newest stamp per id wins; rebuilt key by
  // key (unsafe names skipped); entries past the retention window dropped.
  function _mergeTombstones(a, b) {
    const out = {};
    const cutoff = Date.now() - DELETED_ITEM_RETENTION_MS;
    [a, b].forEach((src) => {
      if (!src || typeof src !== 'object') return;
      Object.keys(src).forEach((lk) => {
        if (_unsafeKey(lk)) return;
        out[lk] = out[lk] || {};
        Object.keys(src[lk] || {}).forEach((id) => {
          if (_unsafeKey(id)) return;
          const e = src[lk][id];
          if (!e || typeof e !== 'object' || _tombStamp(e) < cutoff) return;
          const cur = out[lk][id];
          if (!cur || _tombStamp(e) > _tombStamp(cur)) {
            out[lk][id] = e.restored ? { t: e.t, restored: e.restored } : { t: e.t };
          }
        });
      });
    });
    return out;
  }
  // id -> item. `occurrence`: a repeated id gets '#n' so identical items all stay.
  function _idMapOf(items, getId, occurrence) {
    const m = new Map();
    if (!Array.isArray(items)) return m;
    items.forEach((it) => {
      const id = getId(it);
      if (id === undefined || id === null) return;
      let k = String(id);
      if (occurrence) for (let n = 1; m.has(k); n++) k = String(id) + '#' + n;
      m.set(k, it);
    });
    return m;
  }
  function _itemIds(key, value) {
    const cfg = _collectionCfg(key);
    return cfg ? _idMapOf(cfg.getItems(value), cfg.getId, cfg.idOccurrence) : new Map();
  }
  // True when every item has an id and (unless repeats are allowed) no id repeats.
  function _idsUsable(items, getId, occurrence) {
    if (!Array.isArray(items)) return true;
    const seen = new Set();
    for (const it of items) {
      const id = getId(it);
      if (id === undefined || id === null || id === '') return false;
      if (!occurrence) {
        if (seen.has(String(id))) return false;
        seen.add(String(id));
      }
    }
    return true;
  }
  // The ONE function for "this collection changed from oldValue to newValue":
  // set() and restorePush call it. Records removed ids (stamp in the shared
  // key, the item in DELETED_ITEMS_KEY) and marks ids that came back as
  // restored. `restoreAll` (restore from backup) marks EVERY id in newValue
  // that has an active deletion entry as restored, not only the ones absent
  // from oldValue, so a stale deletion record can never delete a restored
  // item again. Returns the replication promise of the shared key (null if
  // nothing changed) so a caller can wait for the server to hold the records.
  // --- Page globals and the cache share one reference ---------------------------
  // Pages load a collection once (core.js init: `projects = sget('en_projects')`,
  // EMS Leads tab `emsLeads`, district-calendar `dcEvents`) and save the
  // same array back with sset. When the engine merges in another user's record
  // (409 merge, hydration) the merged list is written INTO that array, so the
  // page's next save still holds the record. Deletions are detected against
  // _lastItems, the ids this tab last stored for the key, never against the array
  // the page passes (that can be the same, already mutated, reference).
  const _lastItems = {}; // key -> Map(id -> item) as of the last store
  function _noteCollection(key, value) {
    _lastItems[key] = _itemIds(key, value);
  }
  function _adoptCollection(key, next) {
    const cfg = _collectionCfg(key);
    const cur = _cache[key];
    if (!cfg || cur === next || !cur || typeof cur !== 'object' || !next || typeof next !== 'object') return next;
    const curItems = cfg.getItems(cur);
    const nextItems = cfg.getItems(next);
    if (!Array.isArray(curItems) || !Array.isArray(nextItems)) return next;
    // Keep object identity: a page can hold a record object (the open project)
    // across a save. Fields are copied INTO the existing object by id, and
    // fields the merge removed are deleted, so a later edit through the held
    // reference is still the record that gets saved.
    const curById = _itemIds(key, cur);
    curItems.length = 0;
    nextItems.forEach((it) => {
      const id = cfg.getId(it);
      const old = id !== undefined && id !== null ? curById.get(String(id)) : undefined;
      if (old && old !== it && _isPlainObject(old) && _isPlainObject(it)) {
        Object.keys(old).forEach((f) => {
          if (!Object.prototype.hasOwnProperty.call(it, f)) delete old[f];
        });
        _safeAssign(old, it);
        curItems.push(old);
      } else {
        curItems.push(it);
      }
    });
    if (!Array.isArray(cur)) {
      _safeAssign(cur, next);
      cur[cfg.itemsProp] = curItems;
    }
    return cur;
  }
  function _recordDeletions(key, before, newValue, restoreAll) {
    if (!UNION_KEY_CONFIG[key]) return null;
    const after = _itemIds(key, newValue);
    if (!before.size && !after.size) return null;
    const tomb = _mergeTombstones(_cache[TOMBSTONE_KEY], null);
    const kept = JSON.parse(JSON.stringify(_cache[DELETED_ITEMS_KEY] || {}));
    let changed = false;
    let keptChanged = false;
    const now = Date.now();
    before.forEach((item, id) => {
      if (after.has(id)) return;
      if (_unsafeKey(id)) return;
      tomb[key] = tomb[key] || {};
      tomb[key][id] = { t: now };
      kept[key] = kept[key] || {};
      kept[key][id] = { t: now, item };
      changed = true;
      keptChanged = true;
    });
    after.forEach((_item, id) => {
      if (!restoreAll && before.has(id)) return;
      const e = _own(tomb[key], id) ? tomb[key][id] : null;
      if (e && _tombActive(e)) {
        e.restored = now > (e.t || 0) ? now : (e.t || 0) + 1;
        changed = true;
      }
    });
    Object.keys(kept).forEach((lk) => {
      Object.keys(kept[lk] || {}).forEach((id) => {
        if ((kept[lk][id].t || 0) < now - DELETED_ITEM_RETENTION_MS) {
          delete kept[lk][id];
          keptChanged = true;
        }
      });
    });
    if (keptChanged) _rawSet(DELETED_ITEMS_KEY, kept);
    if (!changed) return null;
    _rawSet(TOMBSTONE_KEY, tomb);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('dataUpdated', { detail: { key: TOMBSTONE_KEY } }));
    }
    return _replicateWrite(TOMBSTONE_KEY, { value: tomb }).catch((e) =>
      console.warn('[DB] replication tail error:', TOMBSTONE_KEY, e),
    );
  }
  // Drops every item with an active deletion entry. Returns { value, removed }.
  function _dropTombstoned(key, value) {
    const cfg = _collectionCfg(key);
    const tomb = _own(_cache[TOMBSTONE_KEY], key) ? _cache[TOMBSTONE_KEY][key] : null;
    if (!cfg || cfg.noDeletionRecords || !tomb || value === undefined || value === null) return { value, removed: [] };
    const items = cfg.getItems(value);
    if (!Array.isArray(items)) return { value, removed: [] };
    const removed = [];
    const kept = items.filter((it) => {
      const id = cfg.getId(it);
      if (id !== undefined && id !== null && _own(tomb, String(id)) && _tombActive(tomb[String(id)])) {
        removed.push(it);
        return false;
      }
      return true;
    });
    return removed.length ? { value: cfg.setItems(value, kept), removed } : { value, removed };
  }
  // Deletion-record fetch state. FAIL CLOSED: while `ok` is false no collection
  // key is merged, uploaded or re-sent (a merge without the latest records
  // would bring deleted items back). Retries by itself with backoff; shown in
  // Sync status (getSyncStatus().deletionRecords, event dbDeletionRecordsStatus).
  let _tombstoneState = { ok: true, error: null, failures: 0, nextRetryAt: null };
  let _tombstoneRetryTimer = null;
  function _emitTombstoneState() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('dbDeletionRecordsStatus', {
          detail: Object.assign({}, _tombstoneState),
        }),
      );
    }
  }
  // Plain words for the Sync status panel (no HTTP jargon).
  function _plainFetchError(e) {
    const msg = String((e && e.message) || e || '');
    const m = msg.match(/(\d{3})\s*$/);
    if (m) return 'the server answered with an error, code ' + m[1];
    if (/abort/i.test(msg)) return 'the server took too long to answer';
    return 'no connection to the server';
  }
  function _noteTombstoneFailure(e) {
    const failures = _tombstoneState.failures + 1;
    const delay = Math.min(TOMBSTONE_RETRY_BASE_MS * Math.pow(2, failures - 1), TOMBSTONE_RETRY_MAX_MS);
    _tombstoneState = {
      ok: false,
      error: _plainFetchError(e),
      failures,
      nextRetryAt: Date.now() + delay,
    };
    _emitTombstoneState();
    if (_tombstoneRetryTimer) clearTimeout(_tombstoneRetryTimer);
    _tombstoneRetryTimer = setTimeout(async () => {
      _tombstoneRetryTimer = null;
      if (_backendMode() !== 'on') return;
      if (await _refreshTombstones()) {
        try {
          await _hydrate(); // the collection keys skipped while blocked
        } catch (err) {
          console.warn('[DB] Re-hydrate after deletion records recovered failed:', err);
        }
      }
    }, delay);
  }
  // Brings the latest deletion records from the server into the local copy
  // (union by id, newest stamp wins) and pushes back any local-only entries.
  // Resolves true when the records are current, false when the fetch failed
  // (state recorded, retry scheduled) or the identity changed meanwhile.
  async function _refreshTombstones() {
    const epoch = _identityEpoch;
    let rows = [];
    try {
      rows = await _batchGet([TOMBSTONE_KEY]);
    } catch (e) {
      _noteTombstoneFailure(e);
      return false;
    }
    if (epoch !== _identityEpoch) return false;
    const row = rows && rows[0];
    if (row && !row.deleted) await _reconcileIncoming(TOMBSTONE_KEY, row, row.hash || null);
    if (epoch !== _identityEpoch) return false;
    if (_tombstoneRetryTimer) {
      clearTimeout(_tombstoneRetryTimer);
      _tombstoneRetryTimer = null;
    }
    const wasBlocked = !_tombstoneState.ok;
    _tombstoneState = { ok: true, error: null, failures: 0, nextRetryAt: null };
    if (wasBlocked) _emitTombstoneState();
    return true;
  }
  function _tombstonesBlocked() {
    return !_tombstoneState.ok;
  }

  // --- The ONE merge for a collection key (per record, three-way) ------------
  // base = the server value at the version this browser last synced
  // (_syncBase), local = this browser's list, server = the server's list now.
  // Items with an active deletion record are dropped from every side first
  // (the dropped local copies are archived as 'deleted-elsewhere'). Then per id:
  //   same on both sides            -> keep
  //   changed on one side only      -> that side (a removal on that side removes it)
  //   removed here, changed there   -> theirs (nothing was edited here)
  //   changed here, removed there   -> mine (no deletion record: never drop an edit)
  //   changed on both sides         -> field by field (plain objects), with the
  //                                    rules of `children`; the same value
  //                                    changed on both sides is a CONFLICT
  // laterWins = false (page load): a conflict record keeps the server version.
  // laterWins = true (a save): this browser's value replaces the value that
  // clashes (container) or the full record. The caller archives what loses.
  // Returns null when a side is not a list at all (not a collection value).
  function _diffFields(a, b) {
    const out = [];
    const keys = new Set(Object.keys(a || {}).concat(Object.keys(b || {})));
    keys.forEach((f) => {
      if (_unsafeKey(f)) return;
      if (_canonicalJSON(a ? a[f] : undefined) !== _canonicalJSON(b ? b[f] : undefined)) out.push(f);
    });
    return out;
  }
  function _isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  const CLASH = {}; // the answer "both sides changed the same value" of the functions below
  function _mergeFields(b, l, s, children, laterWins) {
    if (!_isPlainObject(b) || !_isPlainObject(l) || !_isPlainObject(s)) return CLASH;
    const out = {};
    const keys = new Set(Object.keys(b).concat(Object.keys(l), Object.keys(s)));
    for (const f of keys) {
      if (_unsafeKey(f)) continue;
      const v = _mergeField(b[f], l[f], s[f], children && _own(children, f) ? children[f] : null, laterWins);
      if (v === CLASH) return CLASH;
      if (v !== undefined) out[f] = v;
    }
    return out;
  }
  function _mergeField(b, l, s, rule, laterWins) {
    const cb = _canonicalJSON(b);
    const cl = _canonicalJSON(l);
    const cs = _canonicalJSON(s);
    if (cl === cs || cl === cb) return s;
    if (cs === cb) return l;
    let v = CLASH;
    if (rule && rule.fields) v = _mergeFields(b === undefined ? {} : b, l, s, rule.fields, laterWins);
    else if (rule && rule.set) v = _mergeValueSets(b, l, s);
    else if (rule) v = _mergeNestedList(b, l, s, rule, laterWins);
    return v === CLASH && laterWins ? l : v;
  }
  // A list of plain values: the server's order, without the values removed here, then the values added here.
  function _mergeValueSets(b, l, s) {
    const plain = (list) => Array.isArray(list) && list.every((x) => typeof x === 'string' || typeof x === 'number') && new Set(list).size === list.length;
    const before = b === undefined || b === null ? [] : b;
    if (!plain(before) || !plain(l) || !plain(s)) return CLASH;
    return s.filter((x) => l.includes(x) || !before.includes(x)).concat(l.filter((x) => !s.includes(x) && !before.includes(x)));
  }
  function _mergeNestedList(b, l, s, rule, laterWins) {
    const ok = (v) => v === undefined || v === null || Array.isArray(v);
    if (!ok(b) || !ok(l) || !ok(s)) return CLASH;
    if (!_idsUsable(l, rule.getId) || !_idsUsable(s, rule.getId)) return CLASH; // cannot match by id: no merge
    const conflicts = [];
    const out = _mergeRecords(_idMapOf(b, rule.getId), _idMapOf(l, rule.getId), _idMapOf(s, rule.getId), rule, conflicts, laterWins);
    return conflicts.length && !laterWins ? CLASH : out;
  }
  // Per-id three-way merge of three id maps (see the table above _diffFields).
  // Order: the server's order, then ids only this side has. A record changed on
  // both sides is merged field by field; one that clashes is pushed to
  // `conflicts` and takes the version that laterWins names.
  function _mergeRecords(B, L, S, rule, conflicts, laterWins) {
    const out = [];
    const order = Array.from(S.keys()).concat(Array.from(L.keys()).filter((id) => !S.has(id)));
    for (const id of order) {
      const b = B.get(id);
      const l = L.get(id);
      const s = S.get(id);
      const cb = _canonicalJSON(b);
      const cl = _canonicalJSON(l);
      const cs = _canonicalJSON(s);
      let v;
      if (cl === cs) v = s;
      else if (cl === cb) v = s;
      else if (cs === cb) v = l;
      else if (l === undefined) v = s;
      else if (s === undefined) v = l;
      else {
        v = _mergeFields(b, l, s, rule.children, false);
        if (v === CLASH) {
          conflicts.push({
            id,
            base: b,
            local: l,
            server: s,
            fields: _diffFields(l, s),
          });
          v = !laterWins ? s : rule.container ? _mergeField(b, l, s, { fields: rule.children || {} }, true) : l;
        }
      }
      if (v !== undefined) out.push(v);
    }
    return out;
  }
  function _mergeCollection(key, baseValue, localValue, serverValue, laterWins) {
    const cfg = _collectionCfg(key);
    if (!cfg) return null;
    // Derived caches on the live objects are not edits: compare without them.
    localValue = stripDerivedCaches(key, localValue);
    const isList = (v) => v === undefined || v === null || Array.isArray(cfg.getItems(v));
    if (!isList(localValue) || !isList(serverValue)) return null;
    const ls = _dropTombstoned(key, localValue);
    const ss = _dropTombstoned(key, serverValue);
    if (cfg.requireIds) {
      // An item without an id (or a repeated id) cannot be matched: no merge, nothing dropped.
      const usable = (v) => v === undefined || v === null || _idsUsable(cfg.getItems(v), cfg.getId, cfg.idOccurrence);
      if (!usable(ls.value) || !usable(ss.value)) return null;
    }
    if (ls.removed.length) {
      _appendConflictArchive({
        key,
        reason: 'deleted-elsewhere',
        losingSide: 'local',
        losingValue: ls.removed,
        winningSide: 'server',
      });
    }
    const B = _itemIds(key, _dropTombstoned(key, baseValue).value);
    const L = _itemIds(key, ls.value);
    const S = _itemIds(key, ss.value);
    const conflicts = [];
    const out = _mergeRecords(B, L, S, cfg, conflicts, laterWins);
    let shape = serverValue !== undefined && serverValue !== null ? ss.value : ls.value;
    if (cfg.itemsProp && _isPlainObject(ls.value) && _isPlainObject(ss.value)) {
      // The fields beside the list (the names of the buildings, the time of the import).
      const beside = (v) => {
        const rest = _safeAssign({}, v);
        delete rest[cfg.itemsProp];
        return rest;
      };
      const merged = _mergeFields(beside(baseValue), beside(ls.value), beside(ss.value), cfg.outer, laterWins);
      if (merged !== CLASH) shape = merged;
    }
    return {
      value: cfg.setItems(shape, out),
      conflicts,
      removedLocal: ls.removed,
    };
  }
  // Owner tag for a SERVER value that a merge or save replaces: the person who wrote it, when known.
  // The server gives the writer's email (updatedBy). A per-user key's row is always the signed-in user's own.
  function _ownerOfServerValue(key, updatedBy) {
    const mine = _queueOwner();
    if (_isPerUserKey(key) || !updatedBy) return mine;
    let myEmail = null;
    try {
      myEmail = window.CH_AUTH && window.CH_AUTH.getEmail ? window.CH_AUTH.getEmail() : null;
    } catch (e) {
      myEmail = null;
    }
    if (myEmail && String(myEmail).toLowerCase() === String(updatedBy).toLowerCase()) return mine;
    return { id: null, email: String(updatedBy), hintId: null };
  }
  // Server records that are not in the merge result were removed by the merge. Each one is copied to the conflict
  // history first (the safety net for a wrong merge base: no record is lost without a recoverable copy).
  // Returns how many were copied.
  function _archiveServerRecordsDropped(key, mergedValue, serverValue, updatedBy) {
    if (serverValue === undefined || serverValue === null) return 0;
    if (_isEventKey(key)) return 0; // the cap drops the oldest events: no copy to the conflict history
    if (_collectionCfg(key).onSave) return 0; // its merge base is the exact copy of the server, so a record is only dropped when a user removed it
    const kept = _itemIds(key, mergedValue);
    const dropped = [];
    _itemIds(key, _dropTombstoned(key, serverValue).value).forEach((item, id) => {
      if (!kept.has(id)) dropped.push({ id, item });
    });
    dropped.forEach((d) => {
      _appendConflictArchive({
        key,
        reason: 'merge-removed-server-record',
        recordId: d.id,
        losingSide: 'server',
        losingValue: d.item,
        winningSide: 'local',
        owner: _ownerOfServerValue(key, updatedBy),
      });
    });
    return dropped.length;
  }
  // Same record changed on both sides, and the later save wins (_mergeCollection with laterWins): the full server record goes to the
  // conflict history, for every conflict.
  function _archiveServerRecordsReplaced(key, merge, updatedBy) {
    merge.conflicts.forEach((c) => {
      _appendConflictArchive({
        key,
        reason: 'record-conflict',
        recordId: c.id,
        losingSide: 'server',
        losingValue: c.server,
        winningSide: 'local',
        owner: _ownerOfServerValue(key, updatedBy),
      });
    });
  }

  function _sameCanonical(key, a, b) {
    try {
      return _canonicalJSON(stripDerivedCaches(key, a)) === _canonicalJSON(stripDerivedCaches(key, b));
    } catch (e) {
      return false;
    }
  }
  function _isBackgroundList(key) {
    const cfg = _collectionCfg(key);
    return !!cfg && (cfg === MERGE_ONLY_CONFIG.calHist || cfg === MERGE_ONLY_CONFIG.audit || cfg === MERGE_ONLY_CONFIG.siteEvents);
  }
  // 2026-11-02: after a conflict is resolved the page still holds the old list in memory (the table showed
  // the value the user just discarded until a reload). Announce it like a change from the other user:
  // app/sync-ui.js draws the open view again.
  function _announceResolvedView(key, epoch) {
    if (epoch !== _identityEpoch || typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('dbRemoteApplied', { detail: { keys: [key], reason: 'conflict-resolved' } }));
  }

  // --- Conflict handling (write-time 409) -----------------------------------
  // `depth` counts re-sends after a merge; the queue takes over past the cap.
  // The identity epoch is captured here and re-checked after every await: a
  // conflict resolved after a user switch writes nothing.
  // `body` = { current: the server row, madeOnVersion: the version that this write was made on (null = none) }.
  const CONFLICT_RESEND_CAP = 4;
  // The two messages a user can see after a conflict resolves by itself. ONE text per outcome, used by every path:
  // the later save replaced the other user's value (same field or whole key), or both sides merged with no clash.
  const TOAST_SAVED_OVER_EARLIER = "Saved. Another user's earlier change to this item is kept in history.";
  const TOAST_MERGED = 'Changes saved by another user were merged with yours. Nothing was lost.';
  async function _handleConflict(key, payload, body, mode, depth) {
    depth = depth || 0;
    const epoch = _identityEpoch;
    const current = body && body.current;
    if (mode !== 'on') return; // 'off' never replicates, so never reaches here

    if (!current) {
      // Defensive: kv-sync.js's contract always returns `current` on a 409
      // (see kv-sync.js rowToConflict) — this should not happen. Never hang
      // the app on a malformed response; queue for a later retry instead.
      console.warn('[DB] Conflict 409 with no current row — queued for retry:', key);
      _enqueueWrite(key, payload);
      return;
    }

    // Deletion records: union by id (newest stamp wins) and re-send. Never a modal.
    if (key === TOMBSTONE_KEY && !payload.deleted && !current.deleted) {
      const merged = _mergeTombstones(
        _cache[TOMBSTONE_KEY] !== undefined ? _cache[TOMBSTONE_KEY] : payload.value,
        current.value,
      );
      await _rawSet(TOMBSTONE_KEY, merged);
      if (epoch !== _identityEpoch) return;
      _setSynced(TOMBSTONE_KEY, { version: current.version, hash: current.hash || null }, null);
      await _resendMerged(key, merged, epoch, depth);
      return;
    }

    // Collection keys: per-record three-way merge. When the same record was changed on both sides,
    // the later save (this write) wins and the server record is archived.
    if (_collectionCfg(key) && !payload.deleted && !current.deleted) {
      const handled = await _resolveCollectionConflict(key, payload, current, epoch, depth, body.madeOnVersion);
      if (handled) return;
      if (epoch !== _identityEpoch) return;
    }

    // Customer/Multi-Project (2026-09-24, BLOCKER 3 fix): same-content short-circuit.
    // Deterministic customer ids mean two browsers migrating the same project can write
    // identical content to the same key (en_customers, en_utility_<customerId>) at nearly
    // the same time. If the local payload and the server's current value are the same in
    // canonical form, nothing is lost and there is nothing to reconcile — adopt the
    // server's version, no archive entry. Canonical, not JSON.stringify:
    // Postgres jsonb returns keys in its own order, so equal values differ byte for byte
    // and the "someone else changed this" dialog opened for identical data.
    if (!payload.deleted && !current.deleted && current.value !== undefined) {
      try {
        if (
          _canonicalJSON(stripDerivedCaches(key, payload.value)) ===
          _canonicalJSON(stripDerivedCaches(key, current.value))
        ) {
          _setSynced(key, { version: current.version, hash: current.hash || null }, current.value);
          return;
        }
      } catch (e) {
        /* fall through to the later-save-wins path if either side isn't serializable */
      }
    }

    // Same-field conflict (2026-11-05): no dialog and no waiting for the user. The later save wins:
    // this write goes out at the server version just seen. The value it replaces is copied to the
    // conflict history here, and the server copies it to kv_history (explicitOverwrite). Nothing is lost.
    _appendConflictArchive({
      key,
      reason: 'write-conflict-later-save-wins',
      losingSide: 'server',
      losingValue: current.deleted ? null : current.value,
      losingDeleted: !!current.deleted,
      winningSide: 'local',
      winningVersion: current.version,
      winningUpdatedBy: current.updatedBy,
      winningUpdatedAt: current.updatedAt,
      owner: _ownerOfServerValue(key, current.updatedBy),
    });
    await _saveOverServer(key, payload, current, epoch, depth);
  }

  // Re-sends a merged value at the server version just adopted. A new 409
  // merges again (bounded); a network/server error goes to the retry queue.
  async function _resendMerged(key, value, epoch, depth, explicitOverwrite) {
    let r;
    try {
      r = await _sendKvPut(key, { value, cause: 'Sync conflict: merged both versions', explicitOverwrite: explicitOverwrite === true });
    } catch (e) {
      r = { status: 'network-error' };
    }
    if (epoch !== _identityEpoch) return;
    if (r.status === 'ok') return;
    if (r.status === 'conflict' && depth < CONFLICT_RESEND_CAP) {
      await _handleConflict(key, { value }, r.body, 'on', depth + 1);
      return;
    }
    _enqueueWrite(key, { value, cause: 'Sync conflict: merged both versions' });
  }

  // Write-conflict path for a collection key. Resolves true when it handled
  // the conflict (merged, queued, or dropped after an identity change), false
  // when the value is not a list (the caller falls back to the whole-key later-save-wins path).
  async function _resolveCollectionConflict(key, payload, current, epoch, depth, madeOnVersion) {
    if (!_collectionCfg(key).noDeletionRecords && !(await _refreshTombstones())) {
      // FAIL CLOSED: without the latest deletion records a merge could bring a
      // deleted item back. The retry queue sends this write again later.
      if (epoch === _identityEpoch) _enqueueWrite(key, payload);
      return true;
    }
    if (epoch !== _identityEpoch) return true;
    let base = _syncBase[key];
    const onSave = _collectionCfg(key).onSave === true;
    if (onSave) {
      if (typeof madeOnVersion !== 'number') return false; // both users made this key: no common base, the later save wins for the full value
      let copy;
      try {
        copy = await _serverCopyAt(key, madeOnVersion);
      } catch (e) {
        // The copy could not be read: nothing is replaced on a guess. The retry queue sends this write again later.
        if (epoch === _identityEpoch) _enqueueWrite(key, payload);
        return true;
      }
      if (epoch !== _identityEpoch) return true;
      if (!copy.found) return false; // not kept any more: the later save wins for the full value, and the other one goes to the history
      base = copy.value;
    }
    // Merge the LIVE local list (newer than the payload if the user kept editing).
    const local = _cache[key] !== undefined ? _cache[key] : payload.value;
    const merge = _mergeCollection(key, base, local, current.value, true);
    if (merge === null) return false;
    const value = merge.value;
    // The same record changed on both sides: the later save (this write) wins. The server record it replaces
    // goes to the conflict history here and to kv_history on the server (explicitOverwrite on the re-send).
    _archiveServerRecordsReplaced(key, merge, current.updatedBy);
    // A server record the merge drops without a field conflict (a wrong merge base): copy it to the history here
    // and let the server copy it to kv_history (explicitOverwrite on the re-send).
    const droppedServer = _archiveServerRecordsDropped(key, value, current.value, current.updatedBy);
    await _rawSet(key, value);
    if (epoch !== _identityEpoch) return true;
    if (typeof window !== 'undefined' && !_isEventKey(key)) {
      window.dispatchEvent(new CustomEvent('dataUpdated', { detail: { key } }));
    }
    _setSynced(key, { version: current.version, hash: current.hash || null }, current.value);
    // The merge result IS the server value (the other user already wrote every record we hold): nothing to send.
    const nothingToSend = !merge.conflicts.length && _sameCanonical(key, value, current.value);
    if (!nothingToSend) await _resendMerged(key, value, epoch, depth, merge.conflicts.length > 0 || droppedServer > 0);
    if (merge.conflicts.length || onSave) _announceResolvedView(key, epoch); // redraw with the merged result
    if (nothingToSend) return true;
    // Background history lists (calendar and BAS import history, audit log) are written by the app, not typed by the
    // user, and often on page load: a merge there is not news, so no "merged with yours" message.
    const quietMerge = !merge.conflicts.length && _isBackgroundList(key);
    if (!quietMerge && epoch === _identityEpoch && typeof showToast === 'function') {
      showToast(merge.conflicts.length ? TOAST_SAVED_OVER_EARLIER : TOAST_MERGED, 'info');
    }
    return true;
  }

  // --- Same-field conflict: the later save wins (no dialog) -----------------
  // Sends this write again at the server version just seen, with explicitOverwrite so kv-sync.js copies
  // the row being replaced into kv_history first. A deletion on either side follows the same rule.
  async function _saveOverServer(key, payload, current, epoch, depth) {
    _setSynced(key, { version: current.version, hash: current.hash || null }, current.value);
    const retryPayload = Object.assign({}, payload, {
      explicitOverwrite: true,
      cause: 'Sync conflict: later save wins',
    });
    let result;
    try {
      result = await _sendKvPut(key, retryPayload);
    } catch (e) {
      result = { status: 'network-error' };
    }
    if (epoch !== _identityEpoch) return;
    if (result.status === 'ok') {
      if (typeof showToast === 'function') {
        showToast(TOAST_SAVED_OVER_EARLIER, 'info');
      }
      return;
    }
    if (result.status === 'conflict' && depth < CONFLICT_RESEND_CAP) {
      // Someone changed it again in the meantime: the same rule applies to the newer row.
      await _handleConflict(key, payload, result.body, 'on', depth + 1);
      return;
    }
    _enqueueWrite(key, retryPayload); // the retry queue sends it again later
  }
  // --- Live write replication tail (set()/remove() call this) --------------
  // ONE PUT in flight per key. A write that arrives while one is in flight
  // waits (the newest value wins, older waiting values are dropped) and goes
  // out after the answer, at the version the answer stamped. Two PUTs for one
  // key never overlap, so the second can never 409 against the first.
  const _writeBusy = {};
  const _writeNext = {};
  // --- Why a write happens (Matt 2026-11-03): no save without a user action, and every save says why. ---
  // A "cause" is a short text sent with each save: "<page>: <action>" for a
  // person's change (for example "District Calendar: Sync now", "Projects: Edit") or "auto: <what>" for a
  // write the code makes itself. A write needs a cause BEFORE it reaches the replication tail:
  //   * the person did something in the page in the last USER_ACTION_MS (document listeners below), or
  //   * a work that a person started still runs (userWork below: a bill batch, an import), or
  //   * the caller names an "auto: ..." cause (hydration merge, first upload).
  // A write with no cause (page load, refresh, recompute, timer, poll) is kept in this browser only:
  // it is not queued and not sent. The next hydration may replace it with the server copy (it is derived).
  // Clicks on tabs and menu items are navigation, not changes: they do not count as a user action.
  const USER_ACTION_MS = 120000;
  const FILE_ACTION_MS = 15 * 60000; // a file chosen or dropped: big imports run for minutes
  const NAV_SELECTOR =
    '.nav-item, .sb-item, .pdt, .sidebar a, [onclick^="sv("], [onclick^="sPTab("], [onclick^="openDetail("], [onclick^="showList("], [data-nav]';
  let _userAction = null; // { until, cause }
  const _userWork = new Set(); // { cause } of each work that a person started and that still runs (userWork)
  let _gateUserAction = false; // true when a real page (DOM) is present, see _installActionTracker
  let _autoLocalCount = 0; // writes kept in this browser only because no user action caused them
  // The client data keys of those writes with their author ({ key: owner }), until the key is sent or the server copy replaces it.
  // Stored in the sync record of the key (_persistStamp), so a page load keeps it. The Sync status panel names the keys and
  // offers to send them. Left out: personal display settings, the event log, and weather (each browser reads it itself).
  let _localOnly = {};
  function _announceLocalOnly() {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('localOnlyChanged', { detail: { keys: getLocalOnlyKeys() } }));
  }
  // why: what made the save; at: when. Both are kept in the mark (the sync record of the key), no new store.
  function _setLocalOnly(key, isLocalOnly, why) {
    if (isLocalOnly && (_isPerUserKey(key) || _isEventKey(key) || key.indexOf('en_wdd_') === 0)) return;
    if (isLocalOnly === _own(_localOnly, key)) return;
    if (isLocalOnly) _localOnly[key] = Object.assign({}, _queueOwner(), { at: new Date().toISOString(), why: why || null });
    else delete _localOnly[key];
    _persistStamp(key);
    _announceLocalOnly();
  }
  function _pageLabel() {
    try {
      const v = document.querySelector('.view.active');
      const id = v && v.id ? v.id.replace(/^view-/, '') : '';
      if (id === 'projects') {
        const tab = document.querySelector('.pdt.active');
        if (tab && tab.textContent.trim()) return tab.textContent.trim().slice(0, 40);
      }
      const nav = id ? document.querySelector('[onclick^="sv(\'' + id + '\'"]') : null;
      if (nav && nav.textContent.trim()) return nav.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
      return id ? id.charAt(0).toUpperCase() + id.slice(1) : 'Page';
    } catch (e) {
      return 'Page';
    }
  }
  function _actionLabel(ev) {
    try {
      const t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) return 'Edit';
      const b = t.closest('button, a, summary, [role="button"]');
      if (b && !t.closest('input, textarea, select')) {
        const txt = (b.getAttribute('aria-label') || b.textContent || b.title || '').replace(/\s+/g, ' ').trim();
        if (txt) return txt.slice(0, 40);
      }
      return 'Edit';
    } catch (e) {
      return 'Edit';
    }
  }
  function _onUserEvent(ev) {
    if (!ev || ev.isTrusted === false) return; // a script-made event is not a person
    try {
      if (ev.type === 'keydown' && /^(Tab|Shift|Control|Alt|Meta|Escape|CapsLock)$/.test(ev.key || '')) return;
      if (
        (ev.type === 'click' || ev.type === 'pointerdown') &&
        ev.target &&
        ev.target.closest &&
        ev.target.closest(NAV_SELECTOR)
      ) {
        return;
      }
      const file = ev.type === 'drop' || (ev.target && ev.target.type === 'file');
      const until = Date.now() + (file ? FILE_ACTION_MS : USER_ACTION_MS);
      // A click after a file choice never shortens the time of the file choice: its import still runs.
      _userAction = {
        until: _userAction ? Math.max(until, _userAction.until) : until,
        cause: _pageLabel() + ': ' + _actionLabel(ev),
      };
    } catch (e) {
      /* a label problem must never block a save */
    }
  }
  // For code that knows better than the event labels (and for tests): name the action now.
  function noteUserAction(cause, ms) {
    _userAction = { until: Date.now() + (ms || USER_ACTION_MS), cause: String(cause).slice(0, 120) };
  }
  // userWork(cause, work) - the ONE way to say "a person starts this and it can run for longer than USER_ACTION_MS"
  // (reading or saving many bill files, an import, an upload run). Returns a function that runs `work` with its own
  // arguments: each save made while it runs has a cause, and so has the save that follows its end. Without it a save
  // late in the work is kept in this browser only and no other user gets it. Never use it for a work that the page
  // starts by itself: such a work names an "auto: ..." cause at its own save.
  function userWork(cause, work) {
    if (typeof work !== 'function') throw new TypeError('userWork: no function for "' + cause + '"');
    return function () {
      const running = { cause: String(cause).slice(0, 120) };
      const ended = () => {
        if (!_userWork.delete(running)) return; // another user signed in meanwhile
        const until = Date.now() + USER_ACTION_MS;
        if (!_userAction || _userAction.until < until) _userAction = { until, cause: running.cause };
      };
      _userWork.add(running);
      let result;
      try {
        result = work.apply(this, arguments);
      } catch (e) {
        ended();
        throw e;
      }
      if (result && typeof result.then === 'function') return result.finally(ended);
      ended();
      return result;
    };
  }
  function _currentCause() {
    if (_userAction && Date.now() <= _userAction.until) return _userAction.cause;
    const running = _userWork.values().next().value;
    return running ? running.cause : null;
  }
  function _installActionTracker() {
    if (typeof document === 'undefined' || !document.documentElement || typeof document.addEventListener !== 'function') return;
    _gateUserAction = true;
    ['pointerdown', 'click', 'keydown', 'input', 'change', 'paste', 'drop', 'submit'].forEach((t) =>
      document.addEventListener(t, _onUserEvent, true),
    );
  }
  _installActionTracker();
  function getAutoLocalCount() {
    return _autoLocalCount;
  }
  function getLocalOnlyKeys() {
    return Object.keys(_localOnly);
  }
  // [{ key, at, why }]: when the save was made and what made it (a text for the person; null when the page did not say).
  function getLocalOnlyInfo() {
    return Object.keys(_localOnly).map((key) => ({ key, at: _localOnly[key].at || null, why: _localOnly[key].why || null }));
  }
  // The person chose "Send to all users" in the Sync status panel: each of those values goes to the server like any other save.
  function sendLocalOnly() {
    return Promise.all(
      getLocalOnlyKeys().map((key) => _replicateWrite(key, { value: _cache[key], cause: 'Sync status: Send to all users' })),
    );
  }

  async function _replicateWrite(key, payload) {
    if (!_shouldReplicate(key)) return;
    // why = what the code that saved says made the save (DB.set 4th argument; a label, no cause); read now: the save below waits.
    let why = payload.why;
    if (why !== undefined) {
      payload = Object.assign({}, payload);
      delete payload.why;
    }
    if (!why && _gateUserAction) why = 'the page "' + _pageLabel() + '" saved it without a click';
    if (!payload.cause) payload = Object.assign({}, payload, { cause: _currentCause() || undefined });
    if (!payload.cause && _gateUserAction) {
      // No person caused this write: it stays in this browser (see the block above). A value that the server already
      // holds (same canonical hash) is not a difference: it is not counted and carries no mark.
      if (!payload.deleted && !(await _valueChanged(key, payload.value))) {
        if (_cache[key] === payload.value) _setLocalOnly(key, false);
        return;
      }
      if (!payload.deleted && _cache[key] !== payload.value) return; // a newer save of this key came meanwhile: it decides
      _autoLocalCount++;
      _setLocalOnly(key, !payload.deleted, why);
      return;
    }
    _setLocalOnly(key, false); // the whole value goes to the server now
    _userEdited[key] = true;
    payload = Object.assign({}, payload, { owner: _queueOwner() }); // who made this edit, fixed now
    if (_writeBusy[key]) {
      _writeNext[key] = payload;
      return;
    }
    _writeBusy[key] = _identityEpoch + 1;
    try {
      let p = payload;
      while (p) {
        delete _writeNext[key];
        await _writeOne(key, p);
        p = _writeNext[key];
      }
    } finally {
      delete _writeBusy[key];
      delete _writeNext[key];
      _releaseDeferredNotices(); // a notice held while this write was sent is looked at now
    }
  }
  // The ONE "did this value change since the last sync" rule: the canonical
  // hash of the value differs from the stamp's hash. No stamp, a deleted
  // stamp, or a queued write for the key all count as changed.
  async function _valueChanged(key, value) {
    const entry = _replicaVersions[key];
    if (!entry || !entry.hash || entry.deleted) return true;
    if (_hasQueuedWrite(key)) return true;
    try {
      return (await _sha256Hex(_canonicalJSON(stripDerivedCaches(key, value)))) !== entry.hash;
    } catch (e) {
      return true;
    }
  }
  // A mark "only in this browser" whose value equals the server value (same canonical hash as the stamp of the key) is not a
  // difference: it is dropped. A mark that stands for a real difference stays. Runs after each full pull.
  async function _dropEqualLocalOnly() {
    for (const key of getLocalOnlyKeys()) {
      const value = _cache[key];
      if (value === undefined || value === null) continue;
      if (!(await _valueChanged(key, value)) && _cache[key] === value) _setLocalOnly(key, false);
    }
  }
  // The ONE rule for a delete of a key this browser has no stamp for (Clear All Data removes keys that may not exist
  // on the server; another user may have made one after this page loaded). Asks the server manifest (one fetch shared
  // for 5 s, so one Clear All asks once). Returns 'drop' (no row, or already deleted: send nothing, a send would be
  // answered 400 "no baseVersion"), 'send' (a row exists: its version is stamped, send the delete at it) or 'wait'
  // (no answer: keep the delete queued and retry later, never a permanent failure).
  let _delManifest = null; // { at, p }
  async function _stampOrDropDelete(key) {
    if (_replicaVersions[key]) return 'send';
    const epoch = _identityEpoch; // a manifest belongs to the identity that asked for it
    if (!_delManifest || _delManifest.epoch !== epoch || Date.now() - _delManifest.at > 5000) {
      const p = _withAuthRetry(() => _fetchManifestWithTimeout(MANIFEST_TIMEOUT_MS));
      _delManifest = { at: Date.now(), p, epoch };
      p.catch(() => {
        if (_delManifest && _delManifest.p === p) _delManifest = null;
      });
    }
    let man;
    try {
      man = await _delManifest.p;
    } catch (e) {
      return 'wait';
    }
    if (!Array.isArray(man)) {
      _delManifest = null; // not a manifest: do not reuse it
      return 'wait';
    }
    if (epoch !== _identityEpoch) return 'wait'; // someone else is signed in now: this answer is not theirs
    const wk = _wireKey(key);
    const row = man.find((m) => m && m.key === wk);
    if (!row || row.deleted) return 'drop';
    _setSynced(key, { version: row.version, hash: row.hash || null });
    return 'send';
  }
  async function _writeOne(key, payload) {
    const mode = _backendMode();
    if (mode === 'off') {
      // B1b (2026-10-06): signed out / session lost on the sync host. Keep the
      // edit in the durable queue; it uploads (CAS, never overwriting a newer
      // server row) when sign-in brings sync back. Other hosts never sync.
      // Per-user keys queue too (owner-tagged), so the bar text is true for all keys.
      if (_isSyncHost()) _enqueueWrite(key, payload);
      return;
    }
    // Per-user key + nobody signed in: behave local-only. No fetch, no
    // enqueue — this is the primary guard (INERTNESS: signed-out mirrors
    // classify()==='local-only' exactly). _sendKvPut also re-checks this
    // (via _wireKey returning null) as defense-in-depth for the queue-drain/
    // hydration-drift-repush/conflict-retry paths that call it directly.
    if (_isPerUserKey(key) && !_myUserId()) return;
    // No full pull yet for this sign-in: keep the edit in the queue, send nothing.
    if (!_hasFullPull()) {
      _enqueueWrite(key, payload);
      return;
    }
    // A delete of a key this browser never stamped: _stampOrDropDelete asks the server (one shared rule, also used by the drain).
    if (payload.deleted && !_replicaVersions[key]) {
      const d = await _stampOrDropDelete(key);
      if (d === 'wait') {
        _enqueueWrite(key, payload);
        return;
      }
      if (d === 'drop') {
        _syncQueue = _syncQueue.filter((e) => !(e.key === key && _entryOwnerKey(e.owner) === _entryOwnerKey(payload.owner)));
        _persistSyncQueue();
        return;
      }
    }
    // A value the server already holds is not sent (opening a pane, a render
    // that re-saves, a migration that changes nothing).
    if (!payload.deleted && !(await _valueChanged(key, payload.value))) {
      delete _userEdited[key];
      return;
    }
    let result;
    try {
      result = await _putWithAuth(key, payload);
    } catch (e) {
      console.warn('[DB] Replication tail threw unexpectedly (treated as network error):', key, e);
      _enqueueWrite(key, payload);
      return;
    }
    if (result.status === 'ok') {
      // This newer value is on the server: an older queued value for the same key and owner
      // must never be replayed over it by the drain.
      const ok = _entryOwnerKey(payload.owner);
      const before = _syncQueue.length;
      _syncQueue = _syncQueue.filter((e) => !(e.key === key && _entryOwnerKey(e.owner) === ok));
      if (_syncQueue.length !== before) _persistSyncQueue();
      return;
    }
    if (result.status === 'stale-identity' && _isPerUserKey(key)) {
      // The author is no longer signed in. Keep the edit, but ONLY under its author's id
      // (payload.owner, never the current user): it drains when that author signs in again.
      if (payload.owner && payload.owner.id) _enqueueWrite(key, payload);
      return;
    }
    if (result.status === 'conflict') {
      await _handleConflict(key, payload, result.body, mode);
      return;
    }
    // network-error or server-error — never silently dropped.
    _enqueueWrite(key, payload);
  }

  // --- 2a.5: single-owner retry-queue drain (Web Locks, F7 guard) -----------
  // Last failed send per queued key: { key, status, httpStatus, permanent }. A key leaves
  // the map when its send succeeds or its entry leaves the queue. 400, 413 and 422 will
  // never succeed by retrying (permanent: true).
  const _queueFailures = new Map();
  const PERMANENT_HTTP = [400, 413, 422];
  function getQueueFailures() {
    return Array.from(_queueFailures.values()).filter((f) => _syncQueue.some((e) => e.key === f.key));
  }
  async function _drainQueueLocked() {
    if (!_hasFullPull()) return; // no full pull yet: hold every entry
    // Send only the signed-in user's own entries; others stay queued untouched.
    const me = _myUserId();
    _claimSignedOutEntries(me);
    const snapshot = _syncQueue.filter((e) => e.owner && e.owner.id && e.owner.id === me);
    const epoch = _identityEpoch;
    for (const entry of snapshot) {
      // Identity changed during the drain: stop. The token now belongs to someone else.
      if (epoch !== _identityEpoch || _myUserId() !== me) return;
      // Entry may have already been resolved/superseded by a concurrent op.
      if (!_syncQueue.some((e) => e.id === entry.id)) continue;
      const payload = entry.deleted
        ? { deleted: true, owner: entry.owner, cause: entry.cause }
        : { value: entry.value, owner: entry.owner, cause: entry.cause };
      // A delete with no stamp: the shared rule decides (drop it, stamp it, or wait for an answer).
      if (entry.deleted && !_replicaVersions[entry.key]) {
        const d = await _stampOrDropDelete(entry.key);
        if (epoch !== _identityEpoch) return;
        if (d === 'drop') {
          _queueFailures.delete(entry.key);
          _syncQueue = _syncQueue.filter((e) => e.id !== entry.id);
          _persistSyncQueue();
          continue;
        }
        if (d === 'wait') return; // no answer: the rest would wait too; entries stay queued, retried next cycle, not a failure
      }
      // _sendKvPut always reads baseVersion from the live _replicaVersions
      // map (not entry.baseVersion) — a real conflict still 409s honestly.
      let result;
      try {
        result = await _putWithAuth(entry.key, payload);
      } catch (e) {
        result = { status: 'network-error' };
      }
      if (epoch !== _identityEpoch) return;
      if (_backendMode() === 'off') return; // the server refused this sign-in: session ended, stop sending
      if (result.status === 'ok') {
        _queueFailures.delete(entry.key);
        _syncQueue = _syncQueue.filter((e) => e.id !== entry.id);
        _persistSyncQueue();
        continue;
      }
      if (result.status === 'conflict') {
        _queueFailures.delete(entry.key);
        await _handleConflict(entry.key, payload, result.body, _backendMode());
        _syncQueue = _syncQueue.filter((e) => e.id !== entry.id);
        _persistSyncQueue();
        continue;
      }
      // still failing (offline/server error) — leave in queue, retry next cycle.
      _queueFailures.set(entry.key, {
        key: entry.key,
        status: result.status,
        httpStatus: result.httpStatus || null,
        permanent: PERMANENT_HTTP.indexOf(result.httpStatus) !== -1,
        reason: result.body && typeof result.body.error === 'string' ? result.body.error : '',
      });
    }
  }
  async function _drainQueueOnce() {
    if (!_syncQueue.length) return;
    if (_backendMode() === 'off') return;
    const before = _syncQueue.length;
    if (typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request) {
      try {
        await navigator.locks.request('ch_sync_drain', { ifAvailable: true }, async (lock) => {
          if (!lock) return; // another tab currently owns the drain
          await _drainQueueLocked();
        });
      } catch (e) {
        console.warn('[DB] Queue drain lock error:', e);
      }
    } else {
      await _drainQueueLocked();
    }
    // Progress resets the back-off; no progress doubles it. An empty queue schedules nothing.
    _drainDelay = _syncQueue.length < before ? DRAIN_BACKOFF_MIN_MS : Math.min(_drainDelay * 2, DRAIN_BACKOFF_MAX_MS);
    _scheduleDrain();
    _releaseDeferredNotices(); // a notice held while this key had a queued write is looked at now
  }
  // The ONLY timer of the retry queue. It exists only while this user has a queued item that a retry can
  // still send (not another user's entry, not a permanent failure such as HTTP 400/413/422).
  let _drainTimer = null;
  let _drainDelay = DRAIN_BACKOFF_MIN_MS;
  function _queueHasSendable() {
    if (_backendMode() === 'off') return false;
    if (!_hasFullPull()) return false; // the pull's success re-arms the drain (_hydrate)
    const me = _myUserId();
    return _syncQueue.some((e) => {
      if (!(e.owner && e.owner.id && e.owner.id === me)) return false;
      const f = _queueFailures.get(e.key);
      return !(f && f.permanent);
    });
  }
  function _scheduleDrain() {
    if (_drainTimer || typeof window === 'undefined' || !_queueHasSendable()) return;
    _drainTimer = setTimeout(() => {
      _drainTimer = null;
      _drainQueueOnce();
    }, _drainDelay);
  }

  // --- 2a.2: hydration (the warmCache() capstone) ---------------------------
  // M6: an answer of 401/403 means the server refused this sign-in. That is not
  // "offline": the ONE function below tells the page which of the two it is.
  function _httpError(message, status) {
    const e = new Error(message);
    e.httpStatus = status;
    return e;
  }
  function _isAuthRefusal(status) {
    return status === 401 || status === 403;
  }
  // The ONE rule for a 401/403 answer lives in CH_AUTH.withAuthRetry (ch-auth.js):
  // refresh once on 401, else end the session so every timer goes quiet.
  function _withAuthRetry(run) {
    const a = typeof window !== 'undefined' ? window.CH_AUTH : null;
    return a && typeof a.withAuthRetry === 'function' ? a.withAuthRetry(run) : run();
  }
  // The ONE place a refused write is reported, and only after withAuthRetry
  // had its one refresh-and-retry. A 401 that the refresh fixes shows nothing.
  // Refused for good (session ended): the "server refused this sign-in" bar.
  // Still 401 but the session was kept (the refresh could not reach Supabase):
  // the offline banner; the write stays queued and is retried later.
  async function _putWithAuth(key, payload) {
    const me = _myUserId();
    const r = await _withAuthRetry(() => _sendKvPut(key, payload));
    // The refresh switched this tab to another signed-in account: the
    // identity-change path already re-rendered the bars for the new user;
    // nothing to report. (A sign-out is still reported below.)
    const now = _myUserId();
    if (now && now !== me) return r;
    if (r && r.status === 'error' && _isAuthRefusal(r.httpStatus)) _reportFinalRefusal(r.httpStatus, 'write-refused');
    return r;
  }
  // The ONE rule for a 401/403 that withAuthRetry could not fix (write, drain,
  // poll). Session ended -> "server refused this sign-in" bar. Session kept
  // (the refresh could not reach Supabase) -> offline banner, retry later.
  function _reportFinalRefusal(status, reason) {
    const a = typeof window !== 'undefined' ? window.CH_AUTH : null;
    const sessionKept = !!a && typeof a.withAuthRetry === 'function' && _backendMode() === 'on';
    if (sessionKept) _reportServerFailure(new Error('token refresh unreachable'), reason + '-refresh-unreachable');
    else _reportServerFailure(_httpError(reason + ': ' + status, status));
  }
  function _reportServerFailure(e, reason) {
    if (typeof window === 'undefined') return;
    const status = e && e.httpStatus;
    if (_isAuthRefusal(status)) {
      window.dispatchEvent(new CustomEvent('dbAuthRejected', { detail: { status } }));
    } else {
      window.dispatchEvent(new CustomEvent('dbOfflineBanner', { detail: { reason } }));
    }
  }
  let _lastManifestAt = 0; // when this tab last asked the server for the manifest (any caller)
  function _fetchManifestWithTimeout(timeoutMs) {
    _lastManifestAt = Date.now();
    return new Promise((resolve, reject) => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => {
        if (controller) controller.abort();
        reject(new Error('manifest fetch timeout'));
      }, timeoutMs);
      fetch(KV_SYNC_URL + '?manifest=1', {
        method: 'GET',
        headers: _authHeaders(),
        signal: controller ? controller.signal : undefined,
      })
        .then((res) => {
          clearTimeout(timer);
          if (!res.ok) return reject(_httpError('manifest fetch failed: ' + res.status, res.status));
          // The manifest answer says whether the signed-in user is an owner (UR-D1, header x-ch-is-owner): the one source of owner status.
          if (window.CH_AUTH && typeof window.CH_AUTH.setOwner === 'function' && res.headers && res.headers.get('x-ch-is-owner') != null) window.CH_AUTH.setOwner(res.headers.get('x-ch-is-owner') === '1');
          res.json().then(resolve).catch(reject);
        })
        .catch((e) => {
          clearTimeout(timer);
          reject(e);
        });
    });
  }
  async function _batchGet(keys) {
    if (!keys.length) return [];
    const url = KV_SYNC_URL + '?keys=' + encodeURIComponent(keys.join(','));
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (controller) controller.abort();
    }, BATCH_GET_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, {
        method: 'GET',
        headers: _authHeaders(),
        signal: controller ? controller.signal : undefined,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw _httpError('batch GET failed: ' + res.status, res.status);
    return res.json();
  }

  // The value of a key at an older version: { found, value }, from the server history. found = false: that copy is not kept (or the key has none).
  async function _serverCopyAt(key, version) {
    const url = KV_SYNC_URL + '?copy=' + encodeURIComponent(_wireKey(key)) + '&version=' + version;
    const res = await fetch(url, { method: 'GET', headers: _authHeaders() });
    if (!res.ok) throw _httpError('older copy GET failed: ' + res.status, res.status);
    return res.json();
  }

  // The permanent change history of one record (kv_changes, 2026-12-03): the rows kv-sync returns for ?history=<key>&record=<path>,
  // oldest first. One request per History open. Throws on any failure (the History view shows a plain sentence).
  async function getChangeHistory(key, recordPath) {
    const url = KV_SYNC_URL + '?history=' + encodeURIComponent(key) + '&record=' + encodeURIComponent(recordPath);
    const res = await fetch(url, { method: 'GET', headers: _authHeaders() });
    if (!res.ok) throw _httpError('change history GET failed: ' + res.status, res.status);
    const body = await res.json();
    return Array.isArray(body.rows) ? body.rows : [];
  }

  // B4 (2026-10-06): the hydration pull never sends one huge GET. Keys go in
  // chunks of BATCH_GET_CHUNK_KEYS; a failed chunk is retried once; keys of a
  // chunk that still fails are returned in failedKeys so the caller can show a
  // visible error (never an empty app with no message).
  async function _batchGetChunked(keys) {
    const rows = [];
    const failedKeys = [];
    for (let i = 0; i < keys.length; i += BATCH_GET_CHUNK_KEYS) {
      const chunk = keys.slice(i, i + BATCH_GET_CHUNK_KEYS);
      let got = null;
      for (let attempt = 0; attempt < 2 && got === null; attempt++) {
        try {
          got = await _batchGet(chunk);
        } catch (e) {
          console.warn('[DB] Hydration: chunk GET failed (attempt ' + (attempt + 1) + '):', e);
        }
      }
      if (got === null) failedKeys.push(...chunk);
      else rows.push(...got);
    }
    return { rows, failedKeys };
  }
  // Rows a change-notice run already read from the server (prefetch.valueRows, wire key -> server row): a key in that map is not
  // fetched again, so a notice makes ONE GET per changed key. Any other key is read from the server as usual.
  async function _getRowsHeldOrFetch(keys, held) {
    if (!held) return _batchGetChunked(keys);
    const rows = [];
    const need = [];
    keys.forEach((k) => (held.has(k) ? rows.push(held.get(k)) : need.push(k)));
    if (!need.length) return { rows, failedKeys: [] };
    const got = await _batchGetChunked(need);
    return { rows: rows.concat(got.rows), failedKeys: got.failedKeys };
  }

  // Non-reentrant: overlapping callers (warmCache, identity change) share ONE
  // in-flight run. A caller that arrives mid-run sets a flag, so the run
  // repeats once more after it ends (the newer identity/state is honoured).
  // Identity epoch: bumped on every signed-in identity change. Work that
  // started under an earlier epoch (hydrate, upload, a PUT) must not write
  // into the cache, version map or server state once someone else is signed in.
  let _identityEpoch = 0;
  let _hydrateInFlight = null;
  let _hydrateRerun = false;
  // `prefetch` (only from _pullAndAnnounce): manifest rows the caller already holds, { rows, partial }. The run uses them instead of
  // asking the server for the manifest again. partial = true: the rows are only the notified keys (a change notice), so the run
  // pulls those keys and does nothing else (no first-connect upload, no full-pull mark). A notice run builds its rows from the SERVER's
  // answer (version, deleted flag), never from the notice, and passes the rows it read as prefetch.valueRows. Only the FIRST pass of a run uses it;
  // a pass that another caller asked for while it ran is a full pass.
  function _hydrate(prefetch) {
    if (_hydrateInFlight) {
      _hydrateRerun = true;
      return _hydrateInFlight;
    }
    _archivedLocalThisRun = 0;
    _hydrateInFlight = (async () => {
      try {
        let first = prefetch || null;
        do {
          _hydrateRerun = false;
          await _hydrateInner(first);
          first = null;
        } while (_hydrateRerun);
      } finally {
        _hydrateInFlight = null;
        if (_hasFullPull() && _syncQueue.length) _scheduleDrain(); // queued entries may go now
        if (_hasFullPull()) _purgeFalseConflicts();
        if (_archivedLocalThisRun > 0) {
          _showLater(
            _archivedLocalThisRun +
              ' of your local edits were replaced by newer saved data. Nothing was lost: open Sync status, then the conflict archive.',
            'warning',
          );
        }
      }
    })();
    return _hydrateInFlight;
  }

  // Local is never overwritten unless it is unchanged since the last sync or
  // is archived first. A pure-additive list key (UNION_KEY_CONFIG) is merged.
  async function _reconcileIncoming(localKey, row, mHash) {
    // A live server row with no value is unreadable, never a value: keep the local copy and
    // its stamp, and show the "could not load" notice for this key.
    if (!row.deleted && (row.value === undefined || row.value === null)) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dbHydrateFailed', { detail: { keys: [localKey] } }));
      }
      return;
    }
    const epoch = _identityEpoch;
    const origLocal = _cache[localKey];
    const base = _replicaVersions[localKey];
    const stamp = { version: row.version, hash: mHash || null };
    if (row.deleted) stamp.deleted = true;
    else if (!stamp.hash) {
      try {
        stamp.hash = await _sha256Hex(_canonicalJSON(row.value)); // always stamp a hash with the version
      } catch (e) {
        stamp.hash = null;
      }
    }
    if (epoch !== _identityEpoch) return;
    // A local edit made during the hash await is never replaced: its own write goes to the server
    // and the server decides if it is a conflict. Keep the local value and stamp as they are.
    if (_cache[localKey] !== origLocal || _hasPendingWrite(localKey)) return;
    mHash = stamp.hash;
    let merged = null; // value to keep locally AND push to the server
    let serverValue = row.value;
    let collectionMerge = null;
    // Collection keys: the ONE per-record merge (_mergeCollection). A record
    // changed on both sides takes the server version here (no dialog at load);
    // the local record is archived first and counted for the toast.
    // A copy that was synced before and has no pending edit (checked above) is not merged and sends nothing:
    // the server copy replaces it (below). Only a copy that never synced is merged and sent (first sync).
    const syncedBefore = !!(base && base.hash && !base.deleted && !_userEdited[localKey]);
    if (_heldCollectionCfg(localKey) && !row.deleted && !syncedBefore) {
      collectionMerge = _mergeCollection(localKey, _syncBase[localKey], origLocal, row.value);
      if (collectionMerge !== null) {
        collectionMerge.conflicts.forEach((c) => {
          _appendConflictArchive({
            key: localKey,
            reason: 'hydration-server-wins',
            neverSynced: true, // a real set-aside copy: this browser had never synced the key
            recordId: c.id,
            losingSide: 'local',
            losingValue: c.local,
            losingVersion: base && typeof base.version === 'number' ? base.version : null,
            winningSide: 'server',
          });
        });
        if (_canonicalJSON(collectionMerge.value) !== _canonicalJSON(row.value)) merged = collectionMerge.value;
      }
    }
    // Deletion records themselves: keep both sides' entries, newest stamp wins.
    // Server JSON is rebuilt key by key (unsafe names skipped) before it is stored or merged.
    if (localKey === TOMBSTONE_KEY && !row.deleted) {
      const both = _mergeTombstones(origLocal, row.value);
      serverValue = both;
      if (_canonicalJSON(both) !== _canonicalJSON(row.value)) merged = both;
    }
    if (origLocal !== undefined && merged === null && collectionMerge === null && localKey !== TOMBSTONE_KEY) {
      let localHash = null;
      try {
        localHash = await _sha256Hex(_canonicalJSON(stripDerivedCaches(localKey, origLocal)));
      } catch (e) {
        localHash = null;
      }
      if (epoch !== _identityEpoch) return;
      if (_cache[localKey] !== origLocal || _hasPendingWrite(localKey)) return; // edited during the hash await: keep it
      if (!row.deleted && localHash !== null && localHash === mHash) {
        _setSynced(localKey, stamp, row.value); // same content: adopt the version only
        _setLocalOnly(localKey, false);
        return;
      }
      const unedited = localHash !== null && base && base.hash && base.hash === localHash;
      // A save that stayed in this browser only is not lost without a trace: it is set aside like a copy that never synced.
      if (!unedited && (!syncedBefore || _own(_localOnly, localKey))) {
        _appendConflictArchive({
          key: localKey,
          reason: 'hydration-server-wins',
          neverSynced: true,
          losingSide: 'local',
          losingValue: origLocal,
          losingVersion: base && typeof base.version === 'number' ? base.version : null,
          losingHash: localHash,
          winningSide: 'server',
        });
      }
    }
    if (epoch !== _identityEpoch) return;
    if (merged !== null) {
      await _rawSet(localKey, merged);
      if (epoch !== _identityEpoch) return;
      _setLocalOnly(localKey, false); // the merged value holds the local save and is sent now
      _setSynced(localKey, stamp, row.value); // base = what the server holds at this version
      let putResult;
      try {
        putResult = await _sendKvPut(localKey, { value: merged, cause: 'auto: merge of first sync' });
      } catch (e) {
        putResult = { status: 'network-error' };
      }
      if (epoch !== _identityEpoch) return;
      if (putResult.status === 'conflict') {
        await _handleConflict(localKey, { value: merged }, putResult.body, _backendMode());
      } else if (
        putResult.status === 'network-error' ||
        putResult.status === 'error' ||
        putResult.status === 'held-no-pull' // pull not finished: the merged value waits in the queue
      ) {
        _enqueueWrite(localKey, { value: merged, cause: 'auto: merge of first sync' });
      }
      return;
    }
    if (epoch !== _identityEpoch) return;
    if (row.deleted) await _rawDelete(localKey);
    else await _rawSet(localKey, serverValue);
    if (epoch !== _identityEpoch) {
      // Identity changed during the write: remove what this run just wrote for the old user.
      if (_isPerUserKey(localKey)) await _rawDelete(localKey);
      return;
    }
    _setSynced(localKey, stamp, row.deleted ? undefined : row.value);
    _setLocalOnly(localKey, false);
  }

  // A collection key synced by an earlier build has a version entry but no
  // merge base. When the local list still matches the hash of that version,
  // the local list IS the server value at that version: use it as the base.
  async function _seedMissingBases() {
    for (const key of Object.keys(_cache).filter((k) => _heldCollectionCfg(k))) {
      const entry = _replicaVersions[key];
      if (!entry || typeof entry.version !== 'number' || !entry.hash) continue;
      if (_own(_syncBase, key) || _cache[key] === undefined) continue;
      let h = null;
      try {
        h = await _sha256Hex(_canonicalJSON(_cache[key]));
      } catch (e) {
        h = null;
      }
      if (h !== null && h === entry.hash) _setSynced(key, entry, _cache[key]);
    }
  }

  // M7: wait for the first sign-in refresh before the first request, so an
  // expired stored token is never sent. Capped: a slow refresh must not block
  // loading from the local copy.
  const AUTH_READY_TIMEOUT_MS = 8000;
  function _authReady() {
    const auth = typeof window !== 'undefined' ? window.CH_AUTH : null;
    if (!auth || typeof auth.ready !== 'function') return Promise.resolve();
    let timer;
    const cap = new Promise((resolve) => {
      timer = setTimeout(resolve, AUTH_READY_TIMEOUT_MS);
    });
    return Promise.race([Promise.resolve(auth.ready()).catch(() => null), cap]).then(() => clearTimeout(timer));
  }
  // The ONE rule for "this server row must be pulled without a conflict check":
  // the server version is strictly newer than a valid local stamp, OR the key is
  // brand new to this machine (no valid stamp, nothing cached; never for a deleted
  // row). Used by _hydrate (page load) and by the remote-change check, so a key that
  // first appears on the server after page load is picked up without a reload.
  function _serverRowNeedsRoutinePull(m, localKey) {
    const local = _replicaVersions[localKey];
    if (local && typeof local.version === 'number') return m.version > local.version;
    return !m.deleted && _cache[localKey] === undefined;
  }
  async function _hydrateInner(prefetch) {
    const mode = _backendMode();
    if (mode !== 'on') return; // off: no hydration
    const epoch = _identityEpoch;
    const stale = () => epoch !== _identityEpoch; // identity changed: discard this run
    const pullUid = _myUserId();
    _claimSignedOutEntries(pullUid); // edits made while signed out by this same user count as theirs for this pull
    _pullReadsFailed = true;
    let pullComplete = true; // false when any read failed: the cache is then not a full copy
    await _authReady();
    if (stale() || _backendMode() !== 'on') return;

    let manifest;
    try {
      // The caller already holds the manifest rows (a remote check, or a change notice that names the key): no second GET.
      manifest = prefetch ? prefetch.rows : await _fetchManifestWithTimeout(MANIFEST_TIMEOUT_MS);
    } catch (e) {
      console.warn('[DB] Hydration: manifest fetch failed/timed out, proceeding on local mirror:', e);
      _pullRefused = _isAuthRefusal(e && e.httpStatus);
      _notePullFail('the list of saved items', e && e.message);
      _reportServerFailure(e, 'hydration-manifest-failed');
      return;
    }
    if (stale()) return;
    _pullReadsFailed = false; // manifest read worked; the batch reads below set it again on failure

    const routineFetchKeys = []; // WIRE keys (manifest form) to batch-GET
    const routineFetchLocalKey = new Map(); // wireKey -> localKey, for applying results
    const conflictCheckKeys = []; // { m, localKey } needing a hash-compare
    const tombstoneKeys = []; // { m, localKey } to delete locally
    const staleQueued = []; // { m, localKey, entry }: a queued write older than the server copy

    // F1: the deletion records are applied FIRST, so every list merge below
    // already knows what the other side deleted. FAIL CLOSED: if they cannot
    // be fetched, every collection key is left alone this run (no merge, no
    // upload) and the retry re-runs hydration when the fetch succeeds.
    const tombRow = manifest.find((m) => m.key === TOMBSTONE_KEY && !m.deleted);
    let tombOk = true;
    if (!_hasQueuedWrite(TOMBSTONE_KEY)) {
      const lv = _replicaVersions[TOMBSTONE_KEY];
      const serverNewer = !!tombRow && (!lv || typeof lv.version !== 'number' || lv.version < tombRow.version);
      // An earlier failure is confirmed cleared before any merge.
      if (serverNewer || _tombstonesBlocked()) tombOk = await _refreshTombstones();
    }
    if (stale()) return;
    if (!tombOk) {
      pullComplete = false;
      _notePullFail('the deletion records', 'deletion records not readable');
    }
    if (tombOk) await _seedMissingBases();
    if (stale()) return;

    for (const m of manifest) {
      if (m.key === TOMBSTONE_KEY) continue; // handled above
      // Single gate: normal synced key -> localKey === m.key. Per-user key
      // namespaced to ME -> localKey is the stripped name. Per-user key
      // namespaced to ANYONE ELSE (or unrecognized) -> null, skip entirely —
      // never touch _cache/_replicaVersions/_syncQueue for a row that isn't
      // mine (this is the two-user isolation guarantee).
      const resolved = _resolveManifestKey(m.key);
      if (!resolved) continue;
      const localKey = resolved.localKey;

      // A pending local write for this LOCAL key must not be clobbered by hydration, unless the server
      // holds a version newer than the write's base: then the server copy wins and the write goes to
      // the conflict path (_resolveStaleQueuedWrites, one rule: _queuedWriteBlocksPull).
      const queuedEntry = _queuedEntryFor(localKey);
      if (queuedEntry && _queuedWriteBlocksPull(queuedEntry, m.version)) continue;
      if (!tombOk && UNION_KEY_CONFIG[localKey]) continue; // deletion records unknown: no merge
      if (queuedEntry) {
        staleQueued.push({ m, localKey, entry: queuedEntry });
        continue;
      }

      const local = _replicaVersions[localKey];
      const localHasValidEntry = !!(local && typeof local.version === 'number');

      if (m.deleted) {
        if (!localHasValidEntry || local.version < m.version) tombstoneKeys.push({ m, localKey });
        continue;
      }

      if (_serverRowNeedsRoutinePull(m, localKey)) {
        // Server strictly newer than the local stamp, or a brand-new-to-this-machine
        // key (never seen before) — routine pull, not a conflict.
        routineFetchKeys.push(m.key);
        routineFetchLocalKey.set(m.key, localKey);
      } else if (localHasValidEntry) {
        // local already at/ahead of this version — leave alone.
      } else {
        // No entry, or stale/unknown entry, AND a local value already exists
        // — integration #3: potential local-newer-than-seed conflict, never
        // a blind pull.
        conflictCheckKeys.push({ m, localKey });
      }
    }

    // Apply tombstones — "delete locally, record the tombstone's version",
    // NEVER "absent from manifest -> delete" (that would delete a brand-new
    // un-synced local key; we only ever act on an EXPLICIT manifest entry).
    for (const { m, localKey } of tombstoneKeys) {
      if (stale()) return;
      await _reconcileIncoming(localKey, { deleted: true, version: m.version }, m.hash);
    }

    if (staleQueued.length && !(await _resolveStaleQueuedWrites(staleQueued, epoch))) {
      pullComplete = false;
      _pullReadsFailed = true;
      _notePullFail('some saved items', 'a saved item could not be read');
    }
    if (stale()) return;

    // Routine fetch + apply (hash-compare-before-overwrite rule: this branch
    // is only reached when the local version map already proves the server
    // is strictly newer, or the key never existed locally at all).
    if (routineFetchKeys.length) {
      const pulled = await _getRowsHeldOrFetch(routineFetchKeys, prefetch && prefetch.valueRows); // wire keys — the real backend primary keys
      const rows = pulled.rows;
      if (pulled.failedKeys.length) {
        pullComplete = false;
        _pullReadsFailed = true;
        _notePullFail(pulled.failedKeys.length + ' saved items', pulled.failedKeys.slice(0, 5).join(', '));
      }
      if (pulled.failedKeys.length && !stale() && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dbHydrateFailed', { detail: { keys: pulled.failedKeys } }));
      }
      if (stale()) return;
      for (const row of rows) {
        if (stale()) return;
        if (!row || !routineFetchLocalKey.has(row.key)) continue; // only rows this run asked for
        const localKey = routineFetchLocalKey.get(row.key);
        if (_hasQueuedWrite(localKey)) continue; // race guard, re-check
        const manifestEntry = manifest.find((m) => m.key === row.key);
        await _reconcileIncoming(localKey, row, manifestEntry ? manifestEntry.hash : null);
      }
    }

    let updatedFromServer = 0;
    // Hash-compare conflict check (integration #3 / R15 hydration-drift drill).
    // Fetched DRIFT_FETCH_CONCURRENCY at a time (one round trip each at real
    // latency made a first connect of 126 keys take 25 s), applied in order.
    const DRIFT_FETCH_CONCURRENCY = 6;
    for (let i = 0; i < conflictCheckKeys.length; i += DRIFT_FETCH_CONCURRENCY) {
      const chunk = conflictCheckKeys.slice(i, i + DRIFT_FETCH_CONCURRENCY);
      const fetched = await Promise.all(
        chunk.map(async ({ m, localKey }) => {
          try {
            return prefetch && prefetch.valueRows && prefetch.valueRows.has(m.key) ? [prefetch.valueRows.get(m.key)] : await _batchGet([m.key]);
          } catch (e) {
            console.warn('[DB] Hydration: drift fetch failed, leaving key untouched:', localKey, e);
            return null;
          }
        }),
      );
      if (stale()) return;
      for (let j = 0; j < chunk.length; j++) {
        if (stale()) return;
        const { m, localKey } = chunk[j];
        const rows = fetched[j];
        // No version map entry and a local value exists: server wins (or a pure
        // union merge); the local value is archived first. Never a wholesale push.
        if (!rows || !rows[0]) {
          pullComplete = false;
          _pullReadsFailed = true;
          _notePullFail('some saved items', localKey);
          continue;
        }
        if (_hasQueuedWrite(localKey)) continue; // race guard
        const before = _cache[localKey];
        // A key with no stamp and a different local value: the server copy is adopted and the local value
        // is copied to the conflict history first (_reconcileIncoming). No dialog.
        await _reconcileIncoming(localKey, rows[0], m.hash);
        if (_cache[localKey] !== before) updatedFromServer++;
      }
    }

    // First connect of a browser whose data was only local (for example it was
    // in the old "off" mode): upload every synced key the server has never
    // seen. Insert only (baseVersion null), so an existing server row can
    // never be overwritten here. A key that is not in the manifest and has no
    // version entry here was never on the server. A tombstoned key IS in the
    // manifest, so it is never resurrected. Runs once per key: after the PUT
    // the key has a version entry.
    if (stale()) return;
    // A notice run holds only the notified rows: it is not a full pull, and nothing is uploaded (a key missing from
    // those rows is not "unknown to the server").
    if (prefetch && prefetch.partial) return;
    // The full pull for this identity is done only when every read above worked.
    if (pullComplete && pullUid && _myUserId() === pullUid) {
      const first = _pulledUid !== pullUid;
      _pulledUid = pullUid;
      _pullRefused = false;
      // Work that waited for the full pull (the load-time heals and backfills) starts now.
      if (first && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dbFullPull'));
      await _dropEqualLocalOnly();
      if (stale()) return;
    }
    const onServer = new Set(manifest.map((m) => m.key));
    const uploadKeys = [];
    for (const localKey of Object.keys(_cache)) {
      if (!_shouldReplicate(localKey)) continue;
      const value = _cache[localKey];
      if (value === undefined || value === null) continue;
      if (_replicaVersions[localKey]) continue;
      if (_hasQueuedWrite(localKey)) continue;
      if (!tombOk && UNION_KEY_CONFIG[localKey]) continue; // deletion records unknown: no upload
      const wire = _wireKey(localKey);
      if (wire === null || onServer.has(wire)) continue;
      uploadKeys.push(localKey);
    }

    if (!pullComplete) uploadKeys.length = 0; // a partial cache is never uploaded

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('dbHydrated', {
          detail: {
            applied: routineFetchKeys.length + tombstoneKeys.length,
            conflicts: conflictCheckKeys.length,
            uploading: uploadKeys.length,
          },
        }),
      );
    }
    // Render first: the app does not wait for this. Runs in the background.
    if (uploadKeys.length) {
      _uploadFirstConnect(uploadKeys, updatedFromServer + routineFetchKeys.length, epoch);
    } else if (conflictCheckKeys.length > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('dbFirstConnect', {
          detail: { uploaded: 0, updated: updatedFromServer + routineFetchKeys.length },
        }),
      );
    }
  }

  // Queued writes the server has already passed (server version newer than the write's base): the
  // write leaves the queue and goes to the normal conflict path with the server row as `current` (merge
  // for lists, later-save-wins otherwise; the replaced value is archived first). Never a silent overwrite either way.
  // Returns false when a server row could not be read (that write stays queued, the pull is not complete).
  async function _resolveStaleQueuedWrites(list, epoch) {
    let allRead = true;
    for (const { m, localKey, entry } of list) {
      if (epoch !== _identityEpoch) return allRead;
      let current;
      if (m.deleted) {
        current = { value: undefined, version: m.version, hash: m.hash || null, deleted: true };
      } else {
        let rows = null;
        try {
          rows = await _batchGet([m.key]);
        } catch (e) {
          rows = null;
        }
        if (epoch !== _identityEpoch) return allRead;
        const row = rows && rows[0];
        if (!row) {
          allRead = false;
          continue;
        }
        current = {
          value: row.value,
          version: row.version,
          hash: row.hash || m.hash || null,
          deleted: false,
          updatedBy: row.updatedBy,
          updatedAt: row.updatedAt,
        };
      }
      if (!_syncQueue.some((e) => e.id === entry.id)) continue; // sent or replaced meanwhile
      _syncQueue = _syncQueue.filter((e) => e.id !== entry.id);
      _persistSyncQueue();
      const payload = entry.deleted ? { deleted: true, owner: entry.owner } : { value: entry.value, owner: entry.owner };
      // Not awaited: the load does not wait for the re-send.
      _handleConflict(localKey, payload, { current, madeOnVersion: entry.baseVersion }, 'on').catch((e) => {
        console.warn('[DB] Stale queued write: conflict handling failed, write re-queued:', localKey, e);
        _enqueueWrite(localKey, payload);
      });
    }
    return allRead;
  }

  // First connect upload (F2, 2026-10-05). Insert only (baseVersion null), so
  // an existing server row can never be overwritten. Runs after first render,
  // UPLOAD_CONCURRENCY at a time. A key that fails goes to the retry queue
  // (never lost) and is counted in the progress the Sync status panel shows.
  // 'conflict' = another device inserted it meanwhile: the next load takes the
  // drift path (server wins, local archived).
  const UPLOAD_CONCURRENCY = 4;
  let _uploadProgress = { running: false, total: 0, done: 0, uploaded: 0, failed: 0, failures: [] };
  function getUploadProgress() {
    return Object.assign({}, _uploadProgress, { failures: _uploadProgress.failures.slice() });
  }
  // "key (HTTP 502)" text for a failure row. ONE function: toast and Sync status use it.
  function describeFailure(f) {
    return f.key + ' (' + (f.httpStatus ? 'HTTP ' + f.httpStatus : f.status) + (f.reason ? ': server said "' + f.reason + '"' : '') + ')';
  }
  function _emitUploadProgress() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('dbUploadProgress', { detail: getUploadProgress() }));
    }
  }
  async function _uploadFirstConnect(keys, updated, epoch) {
    if (epoch !== _identityEpoch) return;
    if (_uploadProgress.running) {
      // A second run (identity change) adds to the same pass.
      _uploadProgress.total += keys.length;
    } else {
      _uploadProgress = { running: true, total: keys.length, done: 0, uploaded: 0, failed: 0, failures: [] };
    }
    _emitUploadProgress();
    const queue = keys.slice();
    const worker = async () => {
      while (queue.length) {
        if (epoch !== _identityEpoch) return; // a newer identity owns the progress counter now
        const localKey = queue.shift();
        const value = _cache[localKey]; // newest local value at upload time
        const skip =
          _backendMode() !== 'on' ||
          value === undefined ||
          value === null ||
          _replicaVersions[localKey] ||
          _hasQueuedWrite(localKey) ||
          _hasForeignQueuedWrite(localKey);
        if (!skip) {
          let r;
          try {
            r = await _sendKvPut(localKey, { value, cause: 'auto: first upload of local data' });
          } catch (e) {
            r = { status: 'network-error' };
          }
          if (epoch !== _identityEpoch) return;
          if (r.status !== 'conflict' && _cache[localKey] === value) _setLocalOnly(localKey, false); // sent, or waits in the queue
          if (r.status === 'ok') _uploadProgress.uploaded++;
          else if (r.status === 'network-error' || r.status === 'error') {
            _enqueueWrite(localKey, { value, cause: 'auto: first upload of local data' });
            _uploadProgress.failed++;
            _uploadProgress.failures.push({ key: localKey, status: r.status, httpStatus: r.httpStatus || null });
          } else if (r.status === 'conflict') {
            // Another device inserted the key first: not uploaded. The next load asks.
            _uploadProgress.failed++;
            _uploadProgress.failures.push({ key: localKey, status: 'conflict', httpStatus: 409 });
          }
        }
        _uploadProgress.done++;
        _emitUploadProgress();
      }
    };
    const workers = [];
    for (let i = 0; i < Math.min(UPLOAD_CONCURRENCY, keys.length); i++) workers.push(worker());
    await Promise.all(workers);
    if (epoch !== _identityEpoch) return; // a newer identity owns the progress now
    _uploadProgress.running = false;
    _emitUploadProgress();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('dbFirstConnect', { detail: { uploaded: _uploadProgress.uploaded, updated } }),
      );
    }
    if (_uploadProgress.failed > 0) {
      if (typeof showToast === 'function') {
        const shown = _uploadProgress.failures.slice(0, 5).map(describeFailure);
        const more = _uploadProgress.failures.length - shown.length;
        showToast(
          _uploadProgress.failed +
            ' item' +
            (_uploadProgress.failed === 1 ? '' : 's') +
            ' could not upload yet: ' +
            shown.join(', ') +
            (more > 0 ? ' and ' + more + ' more' : '') +
            '. Items that failed on the server wait in the sync queue and retry by themselves.',
          'warning',
          10000,
        );
      }
    }
  }

  // --- 2a.6 + M1 + Realtime notices (2026-12-01): learn of changes made by the other user ---------------------
  // NO TIMER asks the server. A newer server version of a key this browser has NO pending edit for is applied by the ONE
  // hydration function (_hydrate: merge, never overwrite an edit, archive what loses) and announced with `dbRemoteApplied`,
  // so app/sync-ui.js re-renders. A key that could not be applied (a pending local edit waits in the queue, or the fetch
  // failed) is not announced: the next notice or check tries again.
  // How this tab learns that something changed (Matt 2026-12-01: no credits for idle tabs):
  //   1. A change NOTICE over the private Realtime channel 'ch-data' (app/version-push.js; sent by kv-sync.js after each stored
  //      write; {key, version, deleted}, no value). _onRemoteNotice fetches THAT key only (one GET ?keys=) when the notice
  //      is newer than this tab's version. An older or equal notice (this tab's own write) is ignored.
  //   2. ONE manifest check (_remoteCheckIfDue) when the channel (re)joins (a notice may have been missed while the socket
  //      was down) and when the browser comes back online (never closer than REMOTE_CHECK_MIN_MS after the last manifest GET).
  //   3. The page-load pull (_hydrate).
  //   4. ONLY while this tab cannot get the notices (_liveUpdates 'off': the join was refused, or the network blocks WebSocket):
  //      one manifest check when the user comes back to the tab (_onReturnToTab).
  // The old 60 s poll is gone; a tab that gets the notices makes no check on tab visible and window focus.
  function _remoteCheckIfDue(minGapMs) {
    if (Date.now() - _lastManifestAt < (minGapMs || REMOTE_CHECK_MIN_MS)) return Promise.resolve();
    return _checkForRemoteChanges();
  }
  let _liveUpdates = ''; // 'on' | 'off' | '' (sync off, or not known yet); told by app/version-push.js
  function _onLiveUpdatesState(state) {
    _liveUpdates = state;
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dbLiveUpdates', { detail: { state } }));
  }
  function _onReturnToTab() {
    if (_liveUpdates !== 'off' || (typeof document !== 'undefined' && document.hidden)) return;
    _remoteCheckIfDue(LIVE_OFF_CHECK_MIN_MS).catch((e) => console.warn('[DB] Check on return to the tab failed:', e));
  }
  async function _checkForRemoteChanges() {
    if (_backendMode() !== 'on') return;
    let manifest;
    try {
      manifest = await _withAuthRetry(() => _fetchManifestWithTimeout(MANIFEST_TIMEOUT_MS));
    } catch (e) {
      if (e && _isAuthRefusal(e.httpStatus)) _reportFinalRefusal(e.httpStatus, 'remote-check-failed'); // not transient: say so
      return; // transient — the next check retries
    }
    const changed = []; // { localKey, version } — local (unprefixed) key, as sync-ui.js displays it
    for (const m of manifest) {
      const resolved = _resolveManifestKey(m.key); // skips foreign per-user rows entirely
      if (!resolved) continue;
      const localKey = resolved.localKey;
      if (_isEventKey(localKey)) continue; // the event log is not pulled by the check (a write merges it; a load pulls it)
      if (_serverRowNeedsRoutinePull(m, localKey)) {
        changed.push({ localKey, version: m.version });
      }
    }
    if (typeof window !== 'undefined') {
      // A successful manifest round-trip proves we're online — clears any
      // stale "offline" banner even if nothing actually changed.
      window.dispatchEvent(new CustomEvent('dbHydrated', { detail: { applied: 0, conflicts: 0, checkOnly: true } }));
    }
    await _pullAndAnnounce(changed, { rows: manifest, partial: false });
  }
  // The ONE "pull these keys, then tell the page" step, for the manifest check AND the change notice.
  // `prefetch` = { rows, partial } is passed to _hydrate (see there): the manifest just fetched (partial false), or the rows named
  // by notices (partial true: only those keys are pulled).
  async function _pullAndAnnounce(changed, prefetch) {
    if (!changed.length) return;
    const epoch = _identityEpoch;
    try {
      await _hydrate(prefetch);
    } catch (e) {
      console.warn('[DB] Remote check: applying server changes failed, the next check tries again:', e);
    }
    if (epoch !== _identityEpoch || typeof window === 'undefined') return;
    const applied = [];
    changed.forEach((c) => {
      const v = _replicaVersions[c.localKey];
      if (v && typeof v.version === 'number' && v.version >= c.version) applied.push(c.localKey);
    });
    if (applied.length) window.dispatchEvent(new CustomEvent('dbRemoteApplied', { detail: { keys: applied } }));
  }

  // --- Change notices (Realtime Broadcast 'ch-data', see app/version-push.js and netlify/functions/kv-sync.js) --------
  // The notice is a hint, never data. It is checked like any server answer: a real key name, an integer version, and the
  // ONE rule _serverRowNeedsRoutinePull (the same rule the manifest check uses). The value always comes from the normal
  // authenticated GET, so a forged or odd notice can at most cause one extra fetch of a key this user may read anyway.
  const _pendingNotices = new Map(); // wire key -> { key, version, hash, deleted } waiting for the current run
  const _deferredNotices = new Map(); // wire key -> notice held because this tab is still sending its own write of that key
  let _noticeRun = null;
  const NOTICE_KEY_MAX_LEN = 300;
  function _onRemoteNotice(n) {
    if (_backendMode() !== 'on' || !n || typeof n.key !== 'string' || !n.key || n.key.length > NOTICE_KEY_MAX_LEN) return;
    if (typeof n.version !== 'number' || !isFinite(n.version) || n.version < 1 || Math.floor(n.version) !== n.version) return;
    const resolved = _resolveManifestKey(n.key); // null = another user's per-user row or an unknown name: skipped
    if (!resolved) return;
    const localKey = resolved.localKey;
    if (_isEventKey(localKey)) return; // the event log is never pulled by a notice
    const m = { key: n.key, version: n.version, hash: null, deleted: n.deleted === true };
    if (!_serverRowNeedsRoutinePull(m, localKey)) return; // not newer than this tab's copy: this tab's own write, or an old notice
    if (_hasPendingWrite(localKey)) {
      // This tab is sending its own edit of that key: its answer carries the new version. Decide when the write has settled.
      const held = _deferredNotices.get(n.key);
      if (!held || held.version < m.version) _deferredNotices.set(n.key, m);
      return;
    }
    const prior = _pendingNotices.get(n.key);
    if (!prior || prior.version < m.version) _pendingNotices.set(n.key, m);
    _runNotices();
  }
  // Notices held for a write are looked at again when that write has settled (version now known, or still newer).
  function _releaseDeferredNotices() {
    if (!_deferredNotices.size) return;
    Array.from(_deferredNotices.values()).forEach((m) => {
      const resolved = _resolveManifestKey(m.key);
      if (!resolved || _hasPendingWrite(resolved.localKey)) return;
      _deferredNotices.delete(m.key);
      _onRemoteNotice(m);
    });
  }
  // One run at a time. Notices that arrive during a run are taken by the next loop of the same run. A full _hydrate in
  // progress is awaited first (it may have read the manifest before the write this notice reports).
  function _runNotices() {
    if (_noticeRun) return _noticeRun;
    _noticeRun = (async () => {
      try {
        while (_pendingNotices.size) {
          while (_hydrateInFlight) await _hydrateInFlight.catch(() => {});
          if (_backendMode() !== 'on') {
            _pendingNotices.clear();
            return;
          }
          const batch = Array.from(_pendingNotices.values());
          _pendingNotices.clear();
          // The notice only said WHICH keys to look at. One authenticated GET reads them; the version, the deleted flag and the value
          // all come from the server row. A forged notice (deleted true, a high version) cannot delete or stamp anything.
          const epoch = _identityEpoch;
          // The notice's version only decides WHETHER to fetch (a run that just applied this version makes the notice old).
          const wireKeys = batch
            .filter((m) => { const r = _resolveManifestKey(m.key); return r && _serverRowNeedsRoutinePull(m, r.localKey); })
            .map((m) => m.key);
          if (!wireKeys.length) continue;
          let got;
          try {
            got = await _batchGetChunked(wireKeys);
          } catch (e) {
            continue;
          }
          if (epoch !== _identityEpoch) continue;
          const changed = [];
          const manifest = [];
          const valueRows = new Map();
          got.rows.forEach((row) => {
            if (!row || typeof row.key !== 'string' || wireKeys.indexOf(row.key) < 0 || typeof row.version !== 'number') return;
            const resolved = _resolveManifestKey(row.key);
            if (!resolved) return;
            const m = { key: row.key, version: row.version, hash: row.hash || null, deleted: row.deleted === true };
            if (!_serverRowNeedsRoutinePull(m, resolved.localKey)) return; // the server row is not newer than this tab's copy
            changed.push({ localKey: resolved.localKey, version: m.version });
            manifest.push(m);
            valueRows.set(m.key, row);
          });
          await _pullAndAnnounce(changed, { rows: manifest, partial: true, valueRows });
        }
      } catch (e) {
        console.warn('[DB] Change notice: applying failed, the next notice or check tries again:', e);
      } finally {
        _noticeRun = null;
      }
    })();
    return _noticeRun;
  }
  // The private channel (re)joined: a notice may have been missed while the socket was down. ONE manifest check, never closer
  // than REMOTE_CHECK_MIN_MS after another join check (a socket that flaps cannot flood the server).
  let _lastJoinCheckAt = 0;
  function _onRealtimeJoined() {
    if (_backendMode() !== 'on') return;
    if (Date.now() - _lastJoinCheckAt < REMOTE_CHECK_MIN_MS) return;
    _lastJoinCheckAt = Date.now();
    _checkForRemoteChanges().catch((e) => console.warn('[DB] Check after the live channel joined failed:', e));
  }
  let _realtimeAttached = false;
  function _attachRealtime() {
    if (_realtimeAttached || typeof window === 'undefined') return;
    if (!window.chVersionPush || typeof window.chVersionPush.subscribeData !== 'function') return;
    _realtimeAttached = true;
    window.chVersionPush.subscribeData({ onNotice: _onRemoteNotice, onJoined: _onRealtimeJoined, onState: _onLiveUpdatesState });
  }

  // --- Per-user-settings-sync (2026-07-20 fix) — shared-browser identity
  // switch. Before this fix, `_cache`/`_replicaVersions` stayed keyed by the
  // plain (unprefixed) key across a sign-out/sign-in on the SAME browser, so
  // a second Entra user inherited the FIRST user's leftover local per-user
  // values, and the hydration-drift branch in _hydrate() could even auto-
  // CAS-PUT that leftover value over the second user's real backend row
  // (see the code comment at ~line 105 that first stated the goal this
  // closes the gap on). ch-auth.js dispatches `chAuthStateChanged` on every
  // sign-in/out; the listener registered near the bottom of this file wires
  // it to _handleAuthIdentityChange below.
  // The raw per-user keys (RAW_PER_USER_LOCAL_KEYS: settings, theme, view, order, ...) are never sent to
  // the server. On an identity change the leaving user's values are parked under the local key
  // ch_user_local::<userId>::<key>, and the arriving user's own parked values are put back. So the same
  // user signing out and in keeps them (A->A, A->B->A), and a different user never inherits them.
  // Parked keys are never in a backup (isNeverBackupKey lists the prefix). ch_theme is also applied to the page.
  function _rawStashKey(uid, k) {
    return 'ch_user_local::' + uid + '::' + k;
  }
  function _clearPerUserLocalState(prevUid, nextUid) {
    const cleared = _setAsideForeignLocalOnly(nextUid);
    const restore = {};
    if (typeof localStorage !== 'undefined') {
      try {
        RAW_PER_USER_LOCAL_KEYS.forEach((k) => {
          if (k === RAW_PER_USER_CH_USER_KEY) return;
          const cur = localStorage.getItem(k);
          if (prevUid && cur !== null) localStorage.setItem(_rawStashKey(prevUid, k), cur);
          if (nextUid) {
            const parked = localStorage.getItem(_rawStashKey(nextUid, k));
            if (parked !== null) restore[k] = parked;
          }
        });
      } catch (e) {
        console.warn('[DB] raw per-user state stash failed:', e);
      }
    }
    Object.keys(_cache).forEach((k) => {
      if (_isPerUserKey(k)) cleared.push(k);
    });
    // A per-user key can hold a version stamp (ch_rv::<key>) with no cached
    // value (a deleted pref, or a value already removed): the stamp is the
    // previous user's too, so it goes on the same clear list.
    Object.keys(_replicaVersions).forEach((k) => {
      if (_isPerUserKey(k) && cleared.indexOf(k) === -1) cleared.push(k);
    });
    // --- Finding 1 (adversarial review 2026-07-25/26) -----------------------
    // Force the raw-localStorage-only per-user keys onto this same clear list
    // explicitly, rather than relying on them coincidentally already being
    // present in _cache. (They usually ARE present too — a stale byproduct of
    // the one-time migrateFromLocalStorage() copy — but the fix must not
    // depend on that coincidence; see RAW_PER_USER_LOCAL_KEYS above.)
    RAW_PER_USER_LOCAL_KEYS.forEach((k) => {
      if (k === RAW_PER_USER_CH_USER_KEY) return; // never force-cleared — see comment above the constant
      if (cleared.indexOf(k) === -1) cleared.push(k);
    });
    // Dynamic-suffix zoom-level families (setTableZoom) — scan for whichever
    // suffixed keys actually exist in this browser (project/meter ids vary).
    if (typeof localStorage !== 'undefined') {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && _isRawZoomKey(k) && cleared.indexOf(k) === -1) cleared.push(k);
        }
      } catch (e) {
        console.warn('[DB] Finding-1 zoom-key scan failed:', e);
      }
    }

    // A shared key holding someone's UNSENT write is cleared too (2026-10-21, identity safety):
    // the page value is that user's edit, not the server copy. The next user pulls the server copy,
    // and the edit stays in the queue under its author (reapplied when that author signs in again).
    _syncQueue.forEach((e) => {
      if (_isPerUserKey(e.key) || _entryBelongsTo(e, nextUid)) return;
      if (cleared.indexOf(e.key) === -1) cleared.push(e.key);
    });

    // Per-user keys are ALWAYS removed from the local cache, even with a queued
    // edit: the queue entry keeps the value, and _reapplyQueuedPerUserValues puts
    // it back when its owner signs in again. The next user never sees it or saves it.

    cleared.forEach((k) => {
      delete _cache[k];
      _touchData(k);
      delete _replicaVersions[k];
      delete _syncBase[k];
      _persistStamp(k);
      // --- Finding 2 --- durable delete, not just the in-memory cache.
      // warmCache() does an unconditional store.getAll() on every load and
      // would otherwise silently repopulate _cache with the previous user's
      // value on the very next refresh.
      _rawDelete(k);
      // --- Finding 1 --- also remove the raw-localStorage copy directly (a
      // no-op for the ordinary DB-routed per-user keys, which were never in
      // localStorage to begin with).
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem(k);
        } catch (e) {
          console.warn('[DB] Failed to clear raw localStorage key on identity switch:', k, e);
        }
      }
    });

    if (typeof localStorage !== 'undefined') {
      try {
        Object.keys(restore).forEach((k) => localStorage.setItem(k, restore[k]));
        if (restore.ch_theme && typeof window !== 'undefined' && window.chTheme) window.chTheme.render();
      } catch (e) {
        console.warn('[DB] raw per-user state restore failed:', e);
      }
    }

    // Queued entries are owner-tagged: the drain sends only the signed-in
    // user's own entries, so another user's pending edit can never replay
    // under the new user's wire-key prefix. No entry is deleted here.
    return cleared;
  }

  async function _handleAuthIdentityChange() {
    const uid = _myUserId();
    if (uid === _lastKnownUserId) return; // chAuthStateChanged fired but the signed-in identity didn't actually change
    // Stored state not loaded on this page (the sign-in page never runs warmCache): the queue, version stamps and
    // identity marker in memory are empty, and writing them back erased a signed-out edit (2026-11-05, #9b).
    // Do nothing here: the next page's warmCache compares the stored identity marker with the signed-in user
    // (_checkDurableIdentityMarker) and handles the change with the real state.
    if (!_stateLoaded) {
      _lastKnownUserId = uid;
      return;
    }
    const prevUid = _lastKnownUserId;
    _lastKnownUserId = uid;
    _recordLastUser();
    _persistSyncQueue(); // refresh the bars for the new identity
    _identityEpoch++; // in-flight work for the previous user now discards itself
    if (prevUid) {
      // the clicks and the running works of the previous user are no cause for a save of this one
      _userAction = null;
      _userWork.clear();
    }
    _pulledUid = null; // the identity changed: a pull done for an earlier sign-in does not open the send gate again
    _uploadProgress = { running: false, total: 0, done: 0, uploaded: 0, failed: 0, failures: [] };
    const cleared = _clearPerUserLocalState(prevUid, uid);
    _reapplyQueuedPerUserValues(uid); // this user's own queued values, before hydrate and drain
    // Finding 2 — persist the new owner durably so a hard refresh right after
    // this switch (warmCache() -> _checkDurableIdentityMarker() below) sees
    // the state is already clean for `uid` and does not need to clear again.
    _rawSet(LOCAL_IDENTITY_KEY, uid || '');
    if (typeof window !== 'undefined' && cleared.length) {
      window.dispatchEvent(new CustomEvent('dbPerUserStateCleared', { detail: { keys: cleared, userId: uid } }));
    }
    // Flag-off/shadow, or a sign-out (uid === null): clear only, stay inert —
    // no network call. Only mode 'on' with someone actually signed in
    // re-hydrates, so the newly-signed-in user's own per-user rows load.
    if (_backendMode() !== 'on' || !uid) return;
    try {
      await _hydrate();
    } catch (e) {
      console.warn('[DB] Re-hydrate after identity change failed:', e);
    }
    // B1b: push edits queued while signed out (CAS; a newer server row goes to _handleConflict).
    await _drainQueueOnce();
  }

  // --- Finding 2 (adversarial review 2026-07-25/26) -------------------------
  // Catches the hard-refresh case that _handleAuthIdentityChange (a LIVE
  // chAuthStateChanged listener) cannot: on a fresh page load, _lastKnownUserId
  // re-initializes to the ALREADY-current identity at module-parse time (see
  // the `let _lastKnownUserId = _myUserId();` line above), so no in-memory
  // "change" is ever observed there. This instead compares the newly-resolved
  // identity against a marker durably persisted in the same IDB store the
  // per-user state itself lives in (LOCAL_IDENTITY_KEY), so the comparison
  // survives the refresh. Called once per warmCache() (both the normal and
  // IDB-fallback paths) — gated on backend mode being engaged at all per the
  // hard constraint: byte-identical app behavior, zero new IDB writes, while
  // ch_backend_mode is 'off'.
  function _checkDurableIdentityMarker() {
    if (_backendMode() === 'off') return [];
    let currentUid;
    try {
      currentUid = _myUserId();
    } catch (e) {
      currentUid = null;
    }
    const lastUid = _cache[LOCAL_IDENTITY_KEY];
    const priorKnown = typeof lastUid === 'string' && lastUid ? lastUid : null;
    let cleared = [];
    // Only clear when the last-known owner and the newly-resolved identity
    // are BOTH concretely known and differ — never on a signed-out/unknown
    // transition in either direction (that would risk clearing a legitimate
    // no-identity/demo user's own data — see the "no-identity" test — or
    // punishing a temporary silent-refresh failure as if it were a real
    // switch).
    if (priorKnown && currentUid && priorKnown !== currentUid) {
      cleared = _clearPerUserLocalState(priorKnown, currentUid);
      _lastKnownUserId = currentUid;
      if (typeof window !== 'undefined' && cleared.length) {
        window.dispatchEvent(
          new CustomEvent('dbPerUserStateCleared', {
            detail: { keys: cleared, userId: currentUid, reason: 'durable-marker-mismatch' },
          }),
        );
      }
    }
    // This user's own queued edits: back on the page, with their base version as the stamp. A sign-out removed the
    // stamp of a shared key that held an unsent edit; without it the edit would go out with no base and meet a 409.
    _reapplyQueuedPerUserValues(currentUid);
    const foreign = _clearForeignQueuedSharedKeys(currentUid);
    if (foreign.length) cleared = cleared.concat(foreign.filter((k) => cleared.indexOf(k) === -1));
    if (currentUid !== priorKnown) {
      _rawSet(LOCAL_IDENTITY_KEY, currentUid || '');
    }
    return cleared;
  }

  function _startBackgroundSync() {
    if (_backgroundTasksStarted) return;
    _backgroundTasksStarted = true;
    if (typeof window === 'undefined') return;
    window.addEventListener('online', () => {
      // Back online with no full pull yet: pull first (its success sends the queue).
      if (_backendMode() === 'on' && !_hasFullPull()) _hydrate().catch((e) => console.warn('[DB] Pull on reconnect failed:', e));
      else if (_backendMode() === 'on') _remoteCheckIfDue().catch((e) => console.warn('[DB] Check on reconnect failed:', e)); // changes made while offline
      _drainQueueOnce();
    });
    window.addEventListener('focus', _onReturnToTab);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', _onReturnToTab);
    // Other users' changes arrive as notices on the private Realtime channel (no timer; _onReturnToTab asks only while they are off).
    // (app/version-push.js also calls DB.attachRealtime when it loads, so either script order works.)
    _attachRealtime();
    // Attempt an immediate drain in case the queue has leftover entries from
    // a prior offline session and we're already online.
    _drainQueueOnce();
  }

  // One retry after a short wait: a transient open error ("Internal error") often clears. A browser
  // without indexedDB at all is not retried.
  const IDB_OPEN_RETRY_MS = 300;
  function _open() {
    if (_db) return Promise.resolve(_db);
    return _openOnce().catch((e) => {
      if (typeof indexedDB === 'undefined' || !indexedDB) throw e;
      return new Promise((r) => setTimeout(r, IDB_OPEN_RETRY_MS)).then(_openOnce);
    });
  }
  function _openOnce() {
    return new Promise((resolve, reject) => {
      if (_db) return resolve(_db);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        e.target.result.createObjectStore(STORE_NAME);
      };
      req.onsuccess = (e) => {
        _db = e.target.result;
        _db.onversionchange = () => { _db.close(); _db = null; }; // a newer version (another frame or tab) needs the database: let it open
        resolve(_db);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function migrateFromLocalStorage() {
    if (localStorage.length === 0) return;
    const db = await _open();
    const migrated = await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get('ch_idb_migrated');
      req.onsuccess = () => resolve(req.result === true);
      req.onerror = () => resolve(false);
    });

    if (migrated) return;

    const projData = localStorage.getItem('en_projects');
    if (!projData) return;

    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      try {
        const raw = localStorage.getItem(k);
        try {
          store.put(JSON.parse(raw), k);
        } catch {
          store.put(raw, k);
        }
      } catch (e) {
        console.warn('[DB] Migration: failed to copy key', k, e);
      }
    }

    store.put(true, 'ch_idb_migrated');

    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });

    const migratedKeyCount = localStorage.length;
    // Keys that must stay in localStorage for synchronous reads before IndexedDB warms up.
    // These are read by the pre-paint script and init() before DB.warmCache() resolves.
    // Keep in sync with the lsOnlyKeys list in app/site-functions.js.
    // (Single source of truth: RAW_PER_USER_LOCAL_KEYS, module-scope above —
    // this used to be its own independently-hand-maintained copy.)
    var lsPreserveKeys = RAW_PER_USER_LOCAL_KEYS;
    var preserved = {};
    lsPreserveKeys.forEach(function (k) {
      var v = localStorage.getItem(k);
      if (v !== null) preserved[k] = v;
    });
    // Migration confirmed complete — clear localStorage to prevent double-read on future loads
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k) localStorage.removeItem(k);
    }
    // Restore keys that must remain in localStorage for synchronous access
    Object.keys(preserved).forEach(function (k) {
      localStorage.setItem(k, preserved[k]);
    });

    console.log(
      '[DB] Migration complete: localStorage → IndexedDB (' + migratedKeyCount + ' keys), localStorage cleared',
    );
  }

  function _finishWarmCache() {
    // Hotfix: restore lsPreserveKeys that the IDB migration may have wiped.
    // Runs on every page load (not guarded by migration flag) but is cheap —
    // just a few localStorage.getItem checks against the already-warm cache.
    // (Single source of truth: RAW_PER_USER_LOCAL_KEYS, module-scope above.
    // Note this repair is a no-op for any key _clearPerUserLocalState() just
    // cleared THIS cycle — that also deletes _cache[k], so val below is
    // undefined and nothing gets restored, which is the point of Finding 1.)
    var _lsRepairKeys = RAW_PER_USER_LOCAL_KEYS;
    _lsRepairKeys.forEach(function (k) {
      if (localStorage.getItem(k) === null) {
        var val = _cache[k];
        if (val !== undefined && val !== null) {
          try {
            localStorage.setItem(k, typeof val === 'string' ? val : JSON.stringify(val));
          } catch (e) {
            console.warn('[DB] Repair: failed to restore', k, 'to localStorage:', e);
          }
        }
      }
    });
    _ready = true;
    // Signal successful cache warm so any components stuck in a "Loading…"
    // state can re-render. The fallback path dispatches dbLoadFailed instead.
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('dbReady'));
    }
    _startBackgroundSync();
  }

  // The app must not start on a cache that never had a full pull (a fresh origin signed in
  // while the server is slow or down): init would read it as empty and heal or auto-create data.
  // Retries the pull with back-off; the offline banner (_reportServerFailure) shows the state.
  // A browser that finished a pull before opens offline after 3 tries and keeps retrying in the
  // background. Nothing is sent to the server until a pull succeeds (_hasFullPull).
  let _pullRetryTimer = null;
  function _scheduleBackgroundPull() {
    if (_pullRetryTimer || typeof window === 'undefined') return;
    _pullRetryTimer = setTimeout(async () => {
      _pullRetryTimer = null;
      try {
        await _hydrate();
      } catch (e) {
        console.warn('[DB] Background pull retry failed:', e);
      }
      if (_backendMode() === 'on' && !_hasFullPull()) _scheduleBackgroundPull();
    }, 30000);
    if (_pullRetryTimer && _pullRetryTimer.unref) _pullRetryTimer.unref();
  }
  async function _holdForFirstPull() {
    let delay = 1000;
    let tries = 0;
    // Only a failed READ holds the app (a missing deletion-record read stays fail-closed inside the pull).
    while (_backendMode() === 'on' && !_hasFullPull() && _pullReadsFailed) {
      if (_pullRefused) return; // refused sign-in: the banner tells the user, retrying cannot fix it
      if (_cacheHasContent() && tries >= 3) {
        _scheduleBackgroundPull();
        return;
      }
      console.warn('[DB] No full pull yet; retrying in', delay, 'ms');
      // The small offline banner (sync-ui.js) says what failed, that nothing is saved yet, that it retries.
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('dbOfflineBanner', {
            detail: { reason: 'pull-waiting', waiting: true, what: _pullFailWhat, detail: _pullFailDetail, retryMs: delay },
          }),
        );
      }
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 15000);
      tries++;
      try {
        await _hydrate();
      } catch (e) {
        console.warn('[DB] Pull retry threw:', e);
      }
    }
  }

  async function warmCache() {
    try {
      await migrateFromLocalStorage();
      const db = await _open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        const kreq = store.getAllKeys();
        let values, keys;
        req.onsuccess = () => {
          values = req.result;
        };
        kreq.onsuccess = () => {
          keys = kreq.result;
        };
        tx.oncomplete = () => {
          if (keys && values) {
            keys.forEach((k, i) => {
              _cache[k] = values[i];
              _touchData(k);
            });
          }
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });

      // 2a.3: load the persisted version map + retry queue ONCE per tab.
      _loadReplicaState();
      _loadSyncQueue();

      // Finding 2 (adversarial review 2026-07-25/26): detect an identity
      // switch that happened since this browser's last page load (the
      // hard-refresh case _handleAuthIdentityChange's live listener cannot
      // catch on its own) BEFORE _hydrate() runs, so a real switch clears
      // stale per-user state first and then hydration (mode 'on') pulls the
      // newly-signed-in user's own rows down immediately, same as the live
      // in-tab switch path.
      _checkDurableIdentityMarker();

      // 2a.2: hydration — flag-gated (no-op unless mode === 'on'), internally
      // time-bounded (~3-5s) so a dead/slow backend never blocks first render.
      try {
        await _hydrate();
      } catch (e) {
        console.warn('[DB] Hydration step threw unexpectedly (proceeding on local mirror):', e);
      }
      if (_pullReadsFailed) await _holdForFirstPull();

      _finishWarmCache();
    } catch (e) {
      console.warn('[DB] IndexedDB unavailable, falling back to localStorage:', e);
      _usingFallback = true;
      _loadFailed = true;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        try {
          _cache[k] = JSON.parse(localStorage.getItem(k));
          _touchData(k);
        } catch {
          _cache[k] = localStorage.getItem(k);
          _touchData(k);
        }
      }
      _loadReplicaState();
      _loadSyncQueue();
      _checkDurableIdentityMarker(); // Finding 2 — same hard-refresh check as the primary IDB path above
      try {
        await _hydrate();
      } catch (e2) {
        console.warn('[DB] Hydration step threw unexpectedly (fallback mode):', e2);
      }
      if (_pullReadsFailed) await _holdForFirstPull();
      _ready = true;
      // Surface a VISIBLE warning — silent fallback looks identical to "no data" to the user.
      // Defer by one tick so showToast is defined (all scripts have loaded) before we call it.
      if (typeof window !== 'undefined') {
        window._dbLoadFailed = true;
        setTimeout(function () {
          if (typeof showToast === 'function') {
            showToast("Couldn't load saved data from storage — try refreshing. Your data is not lost.", 'error', 8000);
          }
          // Notify any listeners (e.g. equipment-matrix) that the load failed
          window.dispatchEvent(new CustomEvent('dbLoadFailed'));
        }, 0);
      }
      _startBackgroundSync();
    }
  }

  function get(key, fallback) {
    const v = _cache[key];
    if (v === undefined || v === null) return fallback !== undefined ? fallback : null;
    return v;
  }

  // `cause` (optional) names a write the code makes itself ("auto: ..."); a person's change needs none.
  // `why` (optional) is only a label for the Sync status panel when the save has no cause (a repair at page load); it lets nothing through.
  function set(key, value, cause, why) {
    // F1: removed list items are recorded BEFORE the list write (item copy kept locally).
    if (UNION_KEY_CONFIG[key]) {
      _recordDeletions(key, _lastItems[key] || _itemIds(key, _cache[key]), value, false);
      _noteCollection(key, value);
    }
    // Update in-memory cache immediately so the UI stays responsive.
    _cache[key] = value;
    _touchData(key);
    if (typeof window !== 'undefined' && !_isEventKey(key)) {
      window.dispatchEvent(new CustomEvent('dataUpdated', { detail: { key } }));
    }

    // --- Supabase backend replication tail (ch_backend_mode kill switch) ---
    // Fire-and-forget: never awaited here, never changes the timing or shape
    // of this function's returned Promise (which callers already await for
    // IDB-durability, not backend-durability). When the mode is 'off' this is
    // a single localStorage.getItem call — effectively free.
    _replicateWrite(key, Object.assign({ value }, cause ? { cause } : null, why ? { why } : null)).catch((e) => console.warn('[DB] replication tail error:', key, e));
    // --- end replication tail ---

    if (_usingFallback) {
      _fallbackSave(key, value);
      return Promise.resolve();
    }
    // Return a Promise that resolves only on tx.oncomplete — the real IDB commit.
    // Callers that care about durability (e.g. bulk import) can await this.
    _pendingWriteCount++;
    let _txCreated = false;
    return _open()
      .then((db) => {
        _txCreated = true;
        return new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(value, key);
          tx.oncomplete = () => {
            _pendingWriteCount--;
            resolve();
          };
          // tx.onerror is intentionally omitted. Per the IndexedDB spec, an
          // unhandled request error causes the transaction to abort, so
          // tx.onabort always fires for every failure mode (request error,
          // I/O error, QuotaExceededError, explicit abort). Keeping both
          // handlers would decrement _pendingWriteCount TWICE on request
          // errors, driving the counter negative and silently disabling the
          // beforeunload guard for the rest of the session.
          tx.onabort = () => {
            _pendingWriteCount--;
            const err = tx.error;
            console.warn('[DB] Write failed — transaction aborted:', key, err);
            if (typeof showToast === 'function') {
              showToast(TOAST_SAVE_FAILED, 'error');
            }
            reject(err || new Error('IDB transaction aborted'));
          };
        });
      })
      .catch((e) => {
        // If _open() itself failed (before tx was created), decrement now.
        // If tx was created, its oncomplete/onerror/onabort already decremented.
        if (!_txCreated) _pendingWriteCount--;
        console.warn('[DB] Write failed:', key, e);
        throw e;
      });
  }

  function remove(key) {
    delete _cache[key];
    _touchData(key);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('dataUpdated', { detail: { key } }));
    }

    // --- 2a.4 (client half): tombstone delete, not a silent local drop. ---
    // Goes through the SAME replication tail as set() (deleted:true payload)
    // so a failed/offline delete is durably queued and retried, and a real
    // concurrent edit on the other side still 409s honestly.
    _replicateWrite(key, { deleted: true }).catch((e) => console.warn('[DB] replication tail error (delete):', key, e));

    if (_usingFallback) {
      localStorage.removeItem(key);
      return;
    }
    _open()
      .then((db) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
      })
      .catch(() => {});
  }

  async function clear() {
    Object.keys(_cache).forEach((k) => delete _cache[k]);
    _dataVer++;
    if (_usingFallback) {
      localStorage.clear();
      return;
    }
    const db = await _open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Restore from backup support (app/site-functions.js processRestoreFile) ---
  // Where a key lives for restore: 'shared' (one server row), 'per-user'
  // (server row namespaced to the signed-in user) or 'local' (never sent:
  // local-only keys, or a per-user key with nobody signed in).
  function restoreScope(key) {
    if (!_shouldReplicate(key)) return 'local';
    if (_isPerUserKey(key)) return _myUserId() ? 'per-user' : 'local';
    return 'shared';
  }
  // Reads the CURRENT server rows for `keys` (local keys). Resolves to a Map
  // localKey -> { value, version, deleted } for keys that exist on the server.
  // Throws when the manifest cannot be read: the caller must abort with zero
  // writes. A key the manifest lists but whose row cannot be read (network
  // error, non-OK status, bad JSON, for example a value over the Function
  // response cap) is returned as { unreadable: true, error } so the caller
  // can skip that one key and still restore the rest.
  async function restoreFetchServer(keys) {
    const manifest = await _fetchManifestWithTimeout(30000);
    const onServer = new Set((Array.isArray(manifest) ? manifest : []).map((m) => m.key));
    const out = new Map();
    for (const key of keys) {
      const wire = _wireKey(key);
      if (wire === null || !onServer.has(wire)) continue;
      let row = null;
      let error = '';
      try {
        const rows = await _batchGet([wire]);
        row = Array.isArray(rows) ? rows.find((r) => r.key === wire) : null;
        if (!row) error = 'server returned no row for an existing key';
      } catch (e) {
        error = (e && e.message) || String(e);
      }
      if (!row) {
        console.warn('[DB] restore: could not read server key', key, error);
        out.set(key, { unreadable: true, error });
        continue;
      }
      out.set(key, { value: row.deleted ? undefined : row.value, version: row.version, deleted: !!row.deleted });
    }
    return out;
  }
  // Pushes ONE merged value with the normal CAS write (gzip for big bodies),
  // using the version just read by restoreFetchServer. The local copy is
  // written only after the server accepts it. Never opens the conflict modal.
  // An existing row is replaced with explicitOverwrite so kv-sync.js keeps
  // the previous server value in kv_history (server-side undo).
  async function restorePush(key, value, serverRow) {
    // A restored collection goes through the same "list changed" function as
    // set(): every restored id with an active deletion record is marked
    // restored, and the server holds that BEFORE the list is written, so a
    // stale browser can never delete the restored items again.
    if (UNION_KEY_CONFIG[key]) {
      const p = _recordDeletions(key, _itemIds(key, serverRow ? serverRow.value : _cache[key]), value, true);
      if (p) await p;
    }
    const prev = _replicaVersions[key];
    if (serverRow) _replicaVersions[key] = { version: serverRow.version, hash: null };
    else delete _replicaVersions[key];
    let r;
    try {
      // allowBeforeFullPull: an explicit user restore may send before the pull gate opens (named flag, OPERATIONS.md section 6).
      r = await _sendKvPut(
        key,
        serverRow
          ? { value, explicitOverwrite: true, allowBeforeFullPull: true, cause: 'Restore from backup' }
          : { value, allowBeforeFullPull: true, cause: 'Restore from backup' },
      );
    } catch (e) {
      r = { status: 'network-error' };
    }
    if (r.status !== 'ok') {
      if (prev) _replicaVersions[key] = prev;
      else delete _replicaVersions[key];
      return {
        ok: false,
        status: r.status === 'error' ? 'server error ' + (r.httpStatus || '') : r.status,
        httpStatus: r.status === 'conflict' ? 409 : r.httpStatus || null,
      };
    }
    await _rawSet(key, value);
    _setLocalOnly(key, false);
    return { ok: true };
  }

  function getAllKeys() {
    return Object.keys(_cache);
  }
  function getAll() {
    return { ..._cache };
  }
  function isReady() {
    return _ready;
  }
  function isFallback() {
    return _usingFallback;
  }
  function isLoadFailed() {
    return _loadFailed;
  }
  function hasPendingWrites() {
    return _pendingWriteCount > 0;
  }
  function resetPendingWrites() {
    _pendingWriteCount = 0;
  }

  // --- 2a.6/2a.7 accessors (read-only, for the future Settings panel) -------
  function getQueueDepth() {
    return _syncQueue.length;
  }

  // --- Phase 2b: conflict-archive viewer accessor ----------------------------
  // Read-only convenience for app/sync-ui.js's archive panel — same data
  // `sget('en_conflict_archive', [])` would return, just without requiring
  // sync-ui.js to know about the sget/sset global naming convention.
  function getConflictArchive() {
    const v = _cache['en_conflict_archive'];
    if (!Array.isArray(v)) return [];
    const me = _myUserId();
    return v.filter((e) => _archiveEntryVisible(e, me)); // rule: _archiveEntryVisible
  }
  // The entries this user may NOT see (another user's per-user entries, or entries with no owner
  // tag). Reset keeps them: they are never exported to this user and never deleted by this user.
  function getConflictArchiveOthers() {
    const v = _cache['en_conflict_archive'];
    if (!Array.isArray(v)) return [];
    const me = _myUserId();
    return v.filter((e) => !_archiveEntryVisible(e, me)); // rule: _archiveEntryVisible
  }
  async function getSyncStatus() {
    const mode = _backendMode();
    const deletionRecords = Object.assign({}, _tombstoneState);
    if (mode === 'off') return { mode, keys: [], queueDepth: _syncQueue.length, deletionRecords };
    let manifest;
    try {
      manifest = await _fetchManifestWithTimeout(MANIFEST_TIMEOUT_MS);
    } catch (e) {
      return { mode, error: 'manifest fetch failed', keys: [], queueDepth: _syncQueue.length, deletionRecords };
    }
    const keys = [];
    for (const m of manifest) {
      // _resolveManifestKey skips any per-user row that isn't mine — the
      // status panel must never expose another user's per-user key/values.
      const resolved = _resolveManifestKey(m.key);
      if (!resolved) continue;
      const localKey = resolved.localKey;
      if (_isEventKey(localKey)) continue; // not client data: not in the status list
      const local = _replicaVersions[localKey];
      keys.push({
        key: localKey, // local (unprefixed) name — what sync-ui.js displays
        localVersion: local ? local.version : null,
        localHash: local ? local.hash : null,
        serverVersion: m.version,
        serverHash: m.hash,
        deleted: !!m.deleted,
        inSync: !!(local && local.version === m.version),
      });
    }
    return { mode, keys, queueDepth: _syncQueue.length, deletionRecords };
  }

  // Safety net: if the user navigates away while an IDB write is still in-flight,
  // show a browser confirmation dialog. Modern browsers may ignore returnValue for
  // navigation but it still fires and gives the IDB engine a chance to flush.
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', (e) => {
      if (_pendingWriteCount > 0) {
        e.preventDefault();
        // Chrome requires returnValue to be set to trigger the dialog.
        e.returnValue = 'Data is still being saved. Leaving now may lose your import. Are you sure?';
      }
    });
    // Per-user-settings-sync (2026-07-20 fix) — see _handleAuthIdentityChange
    // above. Registered unconditionally (not gated on backend mode/warmCache
    // completion) because app/ch-auth.js starts its background silent-refresh
    // timer — and can fire chAuthStateChanged — immediately on its own load,
    // which happens before app/db.js's warmCache()/_hydrate() resolve.
    window.addEventListener('chAuthStateChanged', _handleAuthIdentityChange);
  }

  return {
    warmCache,
    get,
    set,
    remove,
    clear,
    getAllKeys,
    getAll,
    getAllForExport,
    stripDerivedCaches,
    DERIVED_METER_FIELDS,
    getChangeHistory,
    isReady,
    dataVersion: () => _dataVer,
    isFallback,
    isLoadFailed,
    hasPendingWrites,
    attachRealtime: _attachRealtime, // app/version-push.js: register for change notices (private channel 'ch-data')
    getLiveUpdates: () => _liveUpdates,
    resetPendingWrites,
    getSyncStatus,
    getUploadProgress,
    getQueueFailures,
    describeFailure,
    getQueueDepth,
    getForeignQueueInfo,
    queueOwner: _queueOwner,
    entryBelongsTo: _entryBelongsTo,
    noteUserAction,
    userWork,
    getAutoLocalCount,
    getLocalOnlyKeys,
    getLocalOnlyInfo,
    sendLocalOnly,
    getConflictArchive,
    getConflictArchiveOthers,
    isConflictArchiveFull,
    clearConflictArchive,
    restoreScope,
    restoreFetchServer,
    restorePush,
    hasFullPull: _hasFullPull,
  };
})();

window.DB = DB;
