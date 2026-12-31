// app/ch-auth.js
//
// Shared Supabase Auth (email + password) helper for the `kv.sync`/`pdf.sync`
// backend API scope. Replaces the Entra ID (Azure AD) / MSAL layer entirely
// — Phase 1 shipped Entra, but the M365 app requires Azure tenant admin
// consent that isn't obtainable, so this module switches the SAME public
// interface over to Supabase Auth's REST API instead. No MSAL, no
// supabase-js dependency (this is a no-build, plain-script-tag app) — plain
// `fetch` calls against the Supabase Auth REST endpoints.
//
// Loaded on the two db.js-loading pages (index.html, energy-department.html).
// Exposes exactly one global,
// `window.CH_AUTH`, which `app/db.js`'s `_authHeaders()` already reads (that
// call site is unchanged by this file).
//
// IMPORTANT — `_authHeaders()` calls `window.CH_AUTH.getToken()`
// SYNCHRONOUSLY (no `await`). This module keeps a session (access_token +
// refresh_token + expires_at) in sessionStorage under `ch_sb_session`
// (2026-10-07). sessionStorage is per tab: it survives a reload, and it is
// gone when the browser (every tab) closes, so closing the browser signs the
// user out. A new tab starts with an empty sessionStorage and asks the open
// tabs for the session over a BroadcastChannel (`ch_auth`, `need` / `session`
// / `signout` messages; wait <= 400 ms; no answer = signed out). Only one tab
// refreshes at a time (navigator.locks 'ch_auth_refresh'); every refresh,
// sign-in and sign-out is broadcast so the other tabs follow. A
// localStorage `ch_sb_session` from an older version is deleted at load and
// never used. The module refreshes the access token in the background
// before it expires, and `getToken()` just returns the last token it already
// has cached in memory (or `null` if signed out / refresh failed).
//
// The actual sign-in UI (email + password form) lives in index.html's login
// screen and calls `window.CH_AUTH.signIn(email, password)` /
// `window.CH_AUTH.signOut()` — new methods added here alongside the existing
// getToken()/getUserId()/isSignedOut() interface that db.js already depends
// on, so db.js needed no changes.
(function () {
  'use strict';

  if (typeof window === 'undefined') return;

  // Supabase project — see docs/dashboardlogic.md / supabase-migration-plan.
  // This URL is not a secret (it's the public REST host for the project).
  var SUPABASE_URL = 'https://rrdugvwxtddjywqykphf.supabase.co';
  // PUBLIC anon/publishable key — safe to ship in client code by design (it
  // only grants what Supabase's Row Level Security policies allow an
  // anonymous/authenticated caller; it is NOT the service_role secret key,
  // which must NEVER appear here or anywhere in client code). Fill this in
  // from the Supabase dashboard: Project Settings -> API -> "anon" /
  // "publishable" key.
  var SUPABASE_ANON_KEY = 'sb_publishable_YZEN55mO8GQQacXSFOe8jg_xRVOLlta';

  var TOKEN_ENDPOINT = SUPABASE_URL + '/auth/v1/token';
  var LOGOUT_ENDPOINT = SUPABASE_URL + '/auth/v1/logout';
  var RECOVER_ENDPOINT = SUPABASE_URL + '/auth/v1/recover'; // password reset email (GoTrue POST /recover)
  var USER_ENDPOINT = SUPABASE_URL + '/auth/v1/user'; // set the new password (GoTrue PUT /user)
  var SESSION_STORAGE_KEY = 'ch_sb_session'; // { access_token, refresh_token, expires_at (epoch seconds), user_id, email } — in sessionStorage
  var CHANNEL_NAME = 'ch_auth'; // BroadcastChannel shared by every tab of this browser
  var REFRESH_LOCK_NAME = 'ch_auth_refresh';
  var HANDSHAKE_MS = 400; // how long a tab waits for a peer's session
  var REFRESH_INTERVAL_MS = 5 * 60 * 1000; // background check cadence
  var REFRESH_MARGIN_SECONDS = 5 * 60; // refresh once within 5 min of expiry

  var _cachedToken = null; // string | null — read synchronously by getToken()
  var _cachedEmail = null; // string | null — shown in the unsent-changes bar
  var _cachedUserId = null; // string | null — Supabase auth user UUID (durable per-user id)
  var _signedOut = true; // true whenever nobody has a valid session
  var _refreshTimer = null;
  var _refreshInFlight = null; // Promise | null — de-dupes overlapping refresh calls
  // Owner status (UR-D1, Matt 2026-12-30: "Owners only"). The ONLY source is the server answer (the manifest answer of kv-sync, header
  // x-ch-is-owner, given to setOwner by app/db.js). Never read from local data. { userId, owner } of the signed-in user, or null = not known yet.
  var _ownerAnswer = null;

  // THE single backend-mode reader (db.js, sync-ui.js, core.js, site-functions.js
  // all call CH_AUTH.backendMode()). Returns 'off' | 'on'.
  //  - Only the PRODUCTION Netlify host syncs: exactly cscdashboard.netlify.app.
  //    Every other host (deploy previews, other Netlify sites) is 'off'. Signed in = ALWAYS 'on',
  //    in every browser. There is no per-browser switch: a stored
  //    ch_backend_mode / ch_backend_enabled value from an older version is
  //    ignored and removed. Signed out = 'off' (nothing is pushed; the
  //    sign-in prompt shows).
  //  - Also localhost / 127.0.0.1 port 8888: `netlify dev` on this PC, same functions.
  //  - EVERY other host (github.io testing host, file://, previews,
  //    custom domains): always 'off'. /.netlify/functions does not exist
  //    there, so there must be zero sync calls.
  function _isNetlifyHost() {
    var h = typeof location !== 'undefined' ? location.hostname || '' : '';
    h = h.toLowerCase();
    // localhost / 127.0.0.1 on port 8888 = `netlify dev` on this PC; it serves the same functions.
    // Other localhost ports (test servers, the regression gate) stay 'off'.
    var port = typeof location !== 'undefined' ? String(location.port || '') : '';
    return h === 'cscdashboard.netlify.app' || ((h === 'localhost' || h === '127.0.0.1') && port === '8888');
  }
  function _dropLegacyModeFlags() {
    try {
      localStorage.removeItem('ch_backend_mode');
      localStorage.removeItem('ch_backend_enabled');
    } catch (e) {
      /* storage unavailable: nothing to remove */
    }
  }
  function backendMode() {
    if (typeof localStorage === 'undefined') return 'off';
    if (!_isNetlifyHost()) return 'off';
    if (_signedOut) return 'off';
    _dropLegacyModeFlags();
    return 'on';
  }

  // THE one place that picks where the session lives: sessionStorage (this tab,
  // survives reload, gone when the browser closes). Never localStorage.
  function _store() {
    try {
      return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
    } catch (e) {
      return null;
    }
  }

  // A ch_sb_session left in localStorage by an older version is a token on disk.
  // Remove it. Never read it as a session.
  function _dropLegacySession() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch (e) {
      /* storage unavailable: nothing to remove */
    }
  }

  function _loadSession() {
    var st = _store();
    if (!st) return null;
    var raw;
    try {
      raw = st.getItem(SESSION_STORAGE_KEY);
    } catch (e) {
      return null;
    }
    if (!raw) return null;
    try {
      var s = JSON.parse(raw);
      if (s && typeof s.access_token === 'string' && typeof s.refresh_token === 'string') return s;
    } catch (e) {
      /* fall through */
    }
    return null;
  }

  function _saveSession(session) {
    var st = _store();
    if (!st) return;
    try {
      st.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch (e) {
      /* non-fatal — in-memory cache below still works for this tab/session */
    }
  }

  function _clearSession() {
    var st = _store();
    if (st) {
      try {
        st.removeItem(SESSION_STORAGE_KEY);
      } catch (e) {
        /* ignore */
      }
    }
    _dropLegacySession();
    _cachedToken = null;
    _cachedUserId = null;
    _cachedEmail = null;
  }

  // ── Owner status (UR-D1) ────────────────────────────────────────────────────
  // A host with no server (file, test servers, any host where sync is off) holds local data of one person only: no other user can be hurt,
  // so that person is an owner. On a sync host a user is an owner only after the server said so for the signed-in user: until the answer is
  // there, or offline, not an owner. While the user table has no is_owner column, the server answers "owner" for each user (netlify/lib/auth.js).
  var OWNER_ONLY_TEXT = 'Only an owner can do this';
  var OWNER_UNKNOWN_TEXT = 'Only an owner can do this. The server has not told this page yet whether you are an owner (the page is still loading, or you are offline).';
  function isOwner() {
    if (!_isNetlifyHost()) return true;
    return !_signedOut && !!_ownerAnswer && _ownerAnswer.userId === _cachedUserId && _ownerAnswer.owner === true;
  }
  function ownerReason() {
    if (isOwner()) return '';
    return !_signedOut && _ownerAnswer && _ownerAnswer.userId === _cachedUserId ? OWNER_ONLY_TEXT : OWNER_UNKNOWN_TEXT;
  }
  // requireOwner(actionText): true when the user may go on. Else it tells the user, names the action and returns false. EVERY owner-only
  // function starts with this line; a disabled button is only the first sign.
  function requireOwner(actionText) {
    if (isOwner()) return true;
    var msg = (actionText ? actionText + ': ' : '') + ownerReason();
    if (typeof window.showToast === 'function') window.showToast(msg, 'error');
    else if (typeof window.alert === 'function') window.alert(msg);
    return false;
  }
  // ownerOnlyAttrs(): attributes for a button in a template string: it is marked, and disabled with the reason while the user is not an owner.
  function ownerOnlyAttrs() {
    // No title here: the button keeps its own title; applyOwnerUi puts the reason on it for a user who is not an owner and gives the own title back for an owner.
    return ' data-owner-only="1"' + (isOwner() ? '' : ' disabled data-owner-drawn="1"');
  }
  // Every marked control follows the owner status (a page that was drawn before the answer came, or a user who changed).
  function applyOwnerUi() {
    if (typeof document === 'undefined') return;
    var owner = isOwner();
    var list = document.querySelectorAll('[data-owner-only]');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (owner) {
        if (el.getAttribute('data-owner-saved') === '1') {
          el.disabled = el.getAttribute('data-owner-was-disabled') === '1';
          if (el.getAttribute('data-owner-was-title')) el.title = el.getAttribute('data-owner-was-title');
          else el.removeAttribute('title');
          el.removeAttribute('data-owner-saved');
          el.removeAttribute('data-owner-was-disabled');
          el.removeAttribute('data-owner-was-title');
        } else if (el.getAttribute('data-owner-drawn') === '1') {
          el.disabled = false; // drawn disabled by ownerOnlyAttrs before the answer came; its own title was never touched
          el.removeAttribute('data-owner-drawn');
        }
      } else {
        if (el.getAttribute('data-owner-saved') !== '1' && !/^Only an owner/.test(el.title || '')) {
          el.setAttribute('data-owner-saved', '1');
          el.setAttribute('data-owner-was-disabled', el.disabled && el.getAttribute('data-owner-drawn') !== '1' ? '1' : '0');
          el.removeAttribute('data-owner-drawn');
          if (el.title) el.setAttribute('data-owner-was-title', el.title);
        }
        el.disabled = true;
        el.title = ownerReason();
      }
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () {
      applyOwnerUi();
      // A control drawn later (a page that renders on demand) follows the owner status too: one pass after a burst of changes.
      if (typeof MutationObserver === 'undefined' || !document.body) return;
      var pending = false;
      new MutationObserver(function () {
        if (pending || isOwner()) return; // an owner has nothing to disable
        pending = true;
        setTimeout(function () {
          pending = false;
          applyOwnerUi();
        }, 50);
      }).observe(document.body, { childList: true, subtree: true });
    });
  }
  if (typeof window !== 'undefined') window.addEventListener('chAuthStateChanged', applyOwnerUi);
  // setOwner(flag): the server answer for the signed-in user. app/db.js calls it with every manifest answer.
  function setOwner(flag) {
    var changed = !_ownerAnswer || _ownerAnswer.userId !== _cachedUserId || _ownerAnswer.owner !== !!flag;
    _ownerAnswer = { userId: _cachedUserId, owner: !!flag };
    if (changed) {
      applyOwnerUi();
      window.dispatchEvent(new CustomEvent('chOwnerChanged', { detail: { owner: !!flag } }));
    }
  }

  // ── Tab handoff (BroadcastChannel) ─────────────────────────────────────────
  var _bc = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') _bc = new BroadcastChannel(CHANNEL_NAME);
  } catch (e) {
    _bc = null;
  }
  var _waiters = []; // callbacks waiting for a peer's session
  function _post(msg) {
    if (!_bc) return;
    try {
      _bc.postMessage(msg);
    } catch (e) {
      /* channel closed: this tab works alone */
    }
  }
  // Ask the other tabs for their session. Resolves with the session a peer sent
  // (already stored + applied by the message handler), or null after HANDSHAKE_MS.
  function _askPeers() {
    if (!_bc) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var done = false;
      var timer = null;
      function finish(sess) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        var i = _waiters.indexOf(finish);
        if (i >= 0) _waiters.splice(i, 1);
        resolve(sess);
      }
      timer = setTimeout(function () {
        finish(null);
      }, HANDSHAKE_MS);
      _waiters.push(finish);
      _post({ t: 'need' });
    });
  }
  function _validSession(x) {
    return !!x && typeof x.access_token === 'string' && typeof x.refresh_token === 'string';
  }
  // A peer's session: take it when we hold none, when it is a different user
  // (follow, never clear), or when it is the same user and newer.
  function _acceptPeerSession(sess) {
    if (!_validSession(sess)) return null;
    var cur = _loadSession();
    var sameUser = !!cur && cur.user_id === sess.user_id;
    if (sameUser && !((sess.expires_at || 0) > (cur.expires_at || 0))) return null;
    _saveSession(sess);
    _applySession(sess);
    _ensureTimer();
    return sess;
  }
  if (_bc) {
    _bc.onmessage = function (ev) {
      var m = ev && ev.data;
      if (!m) return;
      if (m.t === 'need') {
        var mine = _loadSession();
        if (mine && !_signedOut) _post({ t: 'session', session: mine });
      } else if (m.t === 'session') {
        var took = _acceptPeerSession(m.session);
        var list = _waiters.slice();
        for (var i = 0; i < list.length; i++) list[i](took);
      } else if (m.t === 'signout') {
        _clearSession();
        _setSignedOut(true);
      }
    };
  }

  function _setSignedOut(signedOut) {
    var changed = _signedOut !== signedOut;
    _signedOut = signedOut;
    if (changed) {
      window.dispatchEvent(new CustomEvent('chAuthStateChanged', { detail: { signedOut: signedOut } }));
    }
  }

  // One identity-change path: a changed user id sends chAuthStateChanged just like
  // a sign-in or sign-out does (db.js bumps its identity epoch on it), even when
  // the signed-out flag did not change (another tab switched accounts).
  function _applySession(session) {
    var prevId = _cachedUserId;
    if (!session || (session.user_id || null) !== prevId) _ownerAnswer = null; // another user, or nobody: the old answer is void
    _cachedToken = session && session.access_token ? session.access_token : null;
    _cachedUserId = session && session.user_id ? session.user_id : null;
    _cachedEmail = session && session.email ? session.email : null;
    var wasSignedOut = _signedOut;
    _setSignedOut(!_cachedToken);
    if (_signedOut === wasSignedOut && prevId !== _cachedUserId) {
      window.dispatchEvent(new CustomEvent('chAuthStateChanged', { detail: { signedOut: _signedOut } }));
    }
  }

  // Normalizes a Supabase Auth token-endpoint response body into the shape
  // this module persists. Supabase returns `expires_at` (epoch seconds) on
  // most SDKs' underlying REST response; fall back to `expires_in` (seconds
  // from now) if `expires_at` is absent, which the raw REST endpoint used
  // here provides instead.
  function _sessionFromTokenResponse(body) {
    var nowSec = Math.floor(Date.now() / 1000);
    var expiresAt = typeof body.expires_at === 'number' ? body.expires_at : nowSec + (Number(body.expires_in) || 3600);
    return {
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      expires_at: expiresAt,
      user_id: body.user && body.user.id ? body.user.id : null,
      email: body.user && body.user.email ? body.user.email : null,
    };
  }

  async function _tokenRequest(qs, payload) {
    var res = await fetch(TOKEN_ENDPOINT + '?' + qs, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify(payload),
    });
    var body;
    try {
      body = await res.json();
    } catch (e) {
      body = null;
    }
    if (!res.ok || !body || !body.access_token) {
      var msg = (body && (body.error_description || body.msg || body.error)) || 'Sign-in failed (' + res.status + ')';
      var err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return body;
  }

  // Public, user-initiated: email + password sign-in. Resolves on success
  // (session is stored + cached + chAuthStateChanged dispatched), throws on
  // failure — caller (the login form) shows the error, never falls back to
  // any other auth mode.
  async function signIn(email, password) {
    var body = await _tokenRequest('grant_type=password', { email: email, password: password });
    var session = _sessionFromTokenResponse(body);
    _saveSession(session);
    _applySession(session);
    _post({ t: 'session', session: session });
    return { userId: session.user_id, email: session.email };
  }

  // ---- Forgot password (2026-12-15). Three steps, none of them stores a session:
  //  1. requestPasswordReset(email): POST /auth/v1/recover. Supabase emails a link that opens
  //     <origin>/index.html#access_token=...&type=recovery (or #error=...&error_code=otp_expired).
  //  2. readRecoveryHash(hash): the ONE reader of that hash. index.html calls it once at load.
  //  3. setNewPassword(accessToken, password): PUT /auth/v1/user with the recovery token.
  // The recovery token lives only in the caller's memory. It is never put in sessionStorage,
  // localStorage or ch_sb_session. The user then signs in with signIn(): the one sign-in path.
  var RECOVERY_MIN_PASSWORD = 6; // Supabase default minimum (Auth > Sign In / Providers > Email)

  // Never reveals whether the email has an account: every answer except 429 and a network
  // failure resolves the same way. A non-sync host makes no call.
  async function requestPasswordReset(email) {
    if (!_isNetlifyHost()) return { sent: false, localHost: true };
    var res;
    try {
      res = await fetch(RECOVER_ENDPOINT + '?redirect_to=' + encodeURIComponent(location.origin + '/index.html'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY },
        body: JSON.stringify({ email: email }),
      });
    } catch (e) {
      throw new Error('Could not reach the sign-in service. Check your connection and try again.');
    }
    if (res.status === 429) {
      var limited = new Error('Too many reset requests. Wait a few minutes, then try again.');
      limited.status = 429;
      throw limited;
    }
    return { sent: true };
  }

  // hash = location.hash. Returns { status: 'none' | 'recovery' | 'expired', accessToken }.
  function readRecoveryHash(hash) {
    var out = { status: 'none', accessToken: null };
    var raw = String(hash || '').replace(/^#/, '');
    if (!raw) return out;
    var params = {};
    raw.split('&').forEach(function (pair) {
      var i = pair.indexOf('=');
      if (i < 1) return;
      try {
        params[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
      } catch (e) {
        /* a malformed pair is ignored */
      }
    });
    if (params.error || params.error_code || params.error_description) return { status: 'expired', accessToken: null };
    if (params.type === 'recovery' && params.access_token) return { status: 'recovery', accessToken: params.access_token };
    return out;
  }

  // Throws an Error. err.expired = true when Supabase refused the recovery token (401/403).
  async function setNewPassword(accessToken, password) {
    if (!accessToken) {
      var none = new Error('This reset link has expired or was already used. Request a new one.');
      none.expired = true;
      throw none;
    }
    var res;
    try {
      res = await fetch(USER_ENDPOINT, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          Authorization: 'Bearer ' + accessToken,
        },
        body: JSON.stringify({ password: password }),
      });
    } catch (e) {
      throw new Error('Could not reach the sign-in service. Check your connection and try again.');
    }
    if (res.ok) return { changed: true };
    var body;
    try {
      body = await res.json();
    } catch (e) {
      body = null;
    }
    var err;
    if (res.status === 401 || res.status === 403) {
      err = new Error('This reset link has expired or was already used. Request a new one.');
      err.expired = true;
    } else {
      err = new Error((body && (body.msg || body.message || body.error_description)) || 'Password was not changed (' + res.status + ').');
    }
    err.status = res.status;
    throw err;
  }

  // Silent refresh using the stored refresh_token. Never prompts the user.
  // A refusal (see _refreshRefused) means "signed out", surfaced via
  // chAuthStateChanged so the app can show the login screen again; any other
  // failure keeps the session and is tried again later.
  // Only one tab calls the token endpoint at a time (Web Locks). A tab that waits
  // for the lock re-reads its session first: a peer may have refreshed already
  // (its broadcast is stored here), so the network call is skipped.
  function _withRefreshLock(fn) {
    var locks = typeof navigator !== 'undefined' ? navigator.locks : null;
    if (locks && typeof locks.request === 'function') return locks.request(REFRESH_LOCK_NAME, fn);
    return fn();
  }
  function _refresh(session) {
    return _withRefreshLock(async function () {
      var cur = _loadSession();
      if (!cur) {
        _applySession(null);
        return null;
      }
      if (cur.user_id !== session.user_id) {
        _applySession(cur);
        return cur;
      }
      if (cur.refresh_token !== session.refresh_token) {
        if (cur.expires_at - Math.floor(Date.now() / 1000) > REFRESH_MARGIN_SECONDS) {
          _applySession(cur);
          return cur;
        }
        session = cur;
      }
      return _refreshNow(session);
    });
  }
  async function _refreshNow(session) {
    var body = await _tokenRequest('grant_type=refresh_token', { refresh_token: session.refresh_token });
    // The stored session is shared by every tab. While this request was in
    // flight another tab may have signed in as a different user, signed out, or
    // refreshed the same user. The refresh result belongs to the session it
    // started from: when storage no longer holds that session, the result is
    // dropped (never saved, never applied) and this tab follows storage instead.
    if (!_sameStoredSession(session)) {
      var stored = _loadSession();
      _applySession(stored);
      return stored;
    }
    var next = _sessionFromTokenResponse(body);
    // Supabase Auth rotates the refresh_token on every use; if the response
    // omits one for some reason, keep the previous refresh_token rather than
    // dropping the session.
    if (!next.refresh_token) next.refresh_token = session.refresh_token;
    _saveSession(next);
    _applySession(next);
    _post({ t: 'session', session: next });
    return next;
  }
  // True when storage still holds the session a refresh started from (same
  // user id and same refresh token). THE one check for "did another tab change
  // the session meanwhile".
  function _sameStoredSession(session) {
    var stored = _loadSession();
    return !!stored && stored.user_id === session.user_id && stored.refresh_token === session.refresh_token;
  }

  // De-duped: if a refresh is already in flight (e.g. two tabs' timers fire
  // close together), callers await the same promise instead of racing two
  // refresh_token grants (Supabase rotates refresh tokens, so the loser of a
  // race would get an already-invalidated token).
  function _refreshIfNeeded() {
    if (_refreshInFlight) return _refreshInFlight;
    var session = _loadSession();
    if (!session) {
      _applySession(null);
      return Promise.resolve(null);
    }
    var nowSec = Math.floor(Date.now() / 1000);
    if (session.expires_at - nowSec > REFRESH_MARGIN_SECONDS) {
      // Still fresh — just make sure the in-memory cache matches storage
      // (e.g. another tab refreshed since our last check).
      _applySession(session);
      return Promise.resolve(session);
    }
    return _startRefresh(session);
  }

  // THE single rule for a failed refresh: only a REFUSED refresh token ends the
  // session (400 invalid_grant, 401, 403). No network, or a server error
  // (Supabase paused, 5xx), keeps the session: the next interval, or the next
  // 401 on a request, tries again and nothing is lost or queued as signed out.
  function _refreshRefused(e) {
    return !!e && (e.status === 400 || e.status === 401 || e.status === 403);
  }
  function _startRefresh(session) {
    _refreshInFlight = _refresh(session)
      .catch(async function (e) {
        // A refusal ends only the session it was for. If another tab replaced
        // the stored session meanwhile (new user), that session is kept and
        // this tab follows it.
        if (!_sameStoredSession(session)) {
          var stored = _loadSession();
          _applySession(stored);
          return stored;
        }
        if (_refreshRefused(e)) {
          // A peer may hold a newer session (lost the rotation race): ask once
          // before ending this tab's session.
          await _askPeers();
          if (!_sameStoredSession(session)) {
            var newer = _loadSession();
            _applySession(newer);
            return newer;
          }
          _clearSession();
          _setSignedOut(true);
        }
        return null;
      })
      .then(function (result) {
        _refreshInFlight = null;
        return result;
      });
    return _refreshInFlight;
  }

  // THE single rule for a server answer of 401/403 (kv-sync poll, kv-sync queue
  // drain, pdf-sync queue drain all use withAuthRetry). 401 = the token was
  // refused: refresh ONCE and let the caller send again. A second 401, or any 403
  // (account not allowed), ends the session locally. That sets "signed out",
  // so backendMode() is 'off' (every timer goes quiet), the signed-out bar
  // shows, and a new sign-in (chAuthStateChanged) restarts everything.
  function _onServerRefusal(status, alreadyRetried, idBefore) {
    // Another tab switched the user while this request was in flight (the tab
    // follows peers at once): the refusal belongs to the old user's request.
    // It never ends the new user's session and is never sent again.
    if (idBefore !== undefined && idBefore !== _cachedUserId) return Promise.resolve(false);
    if (status === 401 && !alreadyRetried) {
      if (_refreshInFlight)
        return _refreshInFlight.then(function (s) {
          return !!s;
        });
      var session = _loadSession();
      if (!session) {
        _applySession(null);
        return Promise.resolve(false);
      }
      return _startRefresh(session).then(function (s) {
        return !!s;
      });
    }
    // Another tab may have signed a different user in since this tab last looked: the stored
    // session is theirs, not the one this refusal is about. Take it over; never clear it.
    var stored = _loadSession();
    if (stored && stored.user_id !== _cachedUserId) {
      _applySession(stored);
      return Promise.resolve(false);
    }
    _clearSession();
    _setSignedOut(true);
    return Promise.resolve(false);
  }

  // run() does one request. It either throws an Error with .httpStatus or
  // returns an object with .httpStatus when the server refused. Returns/throws
  // exactly what run() did on the final attempt.
  async function withAuthRetry(run) {
    for (var tries = 0; ; tries++) {
      var idBefore = _cachedUserId;
      var out;
      var threw = false;
      try {
        out = await run();
      } catch (e) {
        out = e;
        threw = true;
      }
      var st = out && out.httpStatus;
      if (st !== 401 && st !== 403) {
        if (threw) throw out;
        return out;
      }
      var again = await _onServerRefusal(st, tries > 0, idBefore);
      // The refresh picked up a different account (another tab switched users).
      // This request was built for the old user: never send it again as the new one.
      if (again && _cachedUserId !== idBefore) again = false;
      if (!again) {
        if (threw) throw out;
        return out;
      }
    }
  }

  // M7: the first refresh at page load. A stored token that already expired is
  // primed into the cache synchronously, so a request sent before this refresh
  // ends would carry a dead token. db.js awaits ready() before its first request.
  var _startupRefresh = Promise.resolve(null);
  function ready() {
    return _startupRefresh;
  }

  function _ensureTimer() {
    if (_refreshTimer || backendMode() === 'off') return;
    _refreshTimer = setInterval(_refreshIfNeeded, REFRESH_INTERVAL_MS);
  }

  function _startBackgroundRefresh() {
    if (backendMode() === 'off') return; // kill switch — no network on load
    if (_refreshTimer) return;
    _startupRefresh = _refreshIfNeeded();
    _ensureTimer();
  }

  // Settles once this tab knows whether it holds a session. A tab that starts
  // with no session asks the open tabs (<= HANDSHAKE_MS). Page code that decides
  // "enter the app or show sign-in" at load awaits this, not the token refresh.
  var _handshake = Promise.resolve(null);
  function settled() {
    return _handshake;
  }

  // Explicit, user-initiated sign-out. Best-effort revokes the refresh token
  // server-side; clears the local session regardless of whether that call
  // succeeds.
  async function signOut() {
    var session = _loadSession();
    _clearSession();
    _setSignedOut(true);
    _post({ t: 'signout' });
    if (session && session.access_token) {
      try {
        await fetch(LOGOUT_ENDPOINT + '?scope=global', {
          method: 'POST',
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: 'Bearer ' + session.access_token,
          },
        });
      } catch (e) {
        /* non-fatal — local session is already cleared */
      }
    }
  }

  // SYNCHRONOUS by design — see module header comment. Returns the last
  // refreshed token, or null (never blocks on a network call).
  function getToken() {
    return _cachedToken;
  }

  // No interactive popup exists for a password-based flow (unlike the old
  // MSAL popup fallback) — this resolves to whatever a background refresh
  // can produce, for interface compatibility with any existing caller.
  async function getTokenInteractive() {
    await _refreshIfNeeded();
    return _cachedToken;
  }

  function getEmail() {
    return _cachedEmail;
  }

  // THE single place that forgets the saved display name (ch_user). Called by
  // core.js signOut, the signed-out bar Sign in button and index.html.
  function clearSavedUser() {
    try {
      sessionStorage.removeItem('ch_user');
      localStorage.removeItem('ch_user');
    } catch (e) {
      /* storage unavailable */
    }
  }

  function isSignedOut() {
    return _signedOut;
  }

  // THE one rule for the two-letter avatar text of an email (index.html sign-in and the
  // session user below both use it).
  function initialsFromEmail(email) {
    const local = (email || '?').split('@')[0];
    const parts = local.split(/[._-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return local.slice(0, 2).toUpperCase();
  }

  // The signed-in user as the page header shows it, built from the live session. A browser that
  // never ran the sign-in form (a fresh origin that picked up the session) has no saved ch_user.
  // Returns null when nobody is signed in.
  function sessionUser() {
    const email = _cachedEmail;
    if (!email || _signedOut) return null;
    return { name: email, email: email, initials: initialsFromEmail(email), isReal: true };
  }

  // SYNCHRONOUS by design — mirrors getToken() above. Returns the durable
  // per-user identifier (the Supabase auth user UUID, `sub` claim) for the
  // currently signed-in account, or null if nobody is signed in. Consumed by
  // app/db.js's per-user-settings-sync key-prefixing (`_wireKey`).
  function getUserId() {
    return _cachedUserId;
  }

  // True when this page is on the sync host but nobody holds a valid session.
  // THE single "must sign in" rule: index.html auto-login, core.js auto-enter
  // and the signed-out bar in sync-ui.js all call this.
  function needsSignIn() {
    return _isNetlifyHost() && _signedOut;
  }

  window.CH_AUTH = {
    SUPABASE_URL: SUPABASE_URL, // read by app/version-push.js (Realtime socket)
    SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
    needsSignIn: needsSignIn,
    getToken: getToken,
    getTokenInteractive: getTokenInteractive,
    ready: ready,
    settled: settled,
    isSignedOut: isSignedOut,
    initialsFromEmail: initialsFromEmail,
    sessionUser: sessionUser,
    backendMode: backendMode,
    getUserId: getUserId,
    getEmail: getEmail,
    clearSavedUser: clearSavedUser,
    isSyncHost: _isNetlifyHost,
    signIn: signIn,
    requestPasswordReset: requestPasswordReset,
    readRecoveryHash: readRecoveryHash,
    setNewPassword: setNewPassword,
    RECOVERY_MIN_PASSWORD: RECOVERY_MIN_PASSWORD,
    signOut: signOut,
    withAuthRetry: withAuthRetry,
    isOwner: isOwner,
    requireOwner: requireOwner,
    ownerOnlyAttrs: ownerOnlyAttrs,
    applyOwnerUi: applyOwnerUi,
    setOwner: setOwner,
  };

  // The old localStorage session is deleted, never used (2026-10-07).
  _dropLegacySession();

  // Prime the in-memory cache from this tab's sessionStorage session
  // immediately (synchronously) so a same-tab getToken() call right after
  // load doesn't race the async refresh below.
  (function primeFromStorage() {
    var session = _loadSession();
    if (session) _applySession(session);
  })();

  if (_signedOut && _isNetlifyHost() && _bc) {
    // New tab: no session of its own. Ask the open tabs; ready() waits for the answer.
    _handshake = _askPeers();
    _startupRefresh = _handshake;
  } else {
    _startBackgroundRefresh();
  }
})();
