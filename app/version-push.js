/* Realtime socket (Matt 2026-11-16: an open tab learns of a new version when it is released, not by polling.
   Matt 2026-12-01: the same socket carries "another user changed a key" notices, so no tab polls a Netlify Function).
   ONE WebSocket per tab to Supabase Realtime (Broadcast). Two channels on it:
   1. 'ch-version:' + location.host (public). The release step (tools/announce-version.js <host>) sends one broadcast
      {version}. This module only listens and calls onVersion(version); app/report-engine.js then re-reads site-ui.js
      (the one source of truth for the live version) and starts the swap when it is safe.
   2. 'ch-data' (PRIVATE, only when app/db.js asks with subscribeData). netlify/functions/kv-sync.js sends {key, version,
      deleted} after every stored write (no value). The tab joins with the signed-in user's access token; the database
      policy on realtime.messages lets only an authorized signed-in user receive it. A public (anon) join is refused by the
      server. A join that is refused, or that is not there after LIVE_OFF_AFTER_MS (a network that blocks WebSocket), is told
      to app/db.js (dataOpts.onState): the tab then looks for changes when the user comes back to it, and the Sync status panel
      says that the live updates are off.
   Nothing here calls a Netlify Function. The socket sends a Phoenix heartbeat every 25 s (keepalive only, no server data)
   and reconnects with backoff. After each (re)join of a channel the owner is told (onJoined / dataOpts.onJoined), so it
   can ask once for what it missed while the socket was down. */
(function () {
  'use strict';
  var HEARTBEAT_MS = 25 * 1000;
  var BACKOFF_MIN_MS = 2000;
  var BACKOFF_MAX_MS = 60 * 1000;
  var DATA_TOPIC = 'realtime:ch-data';
  var LIVE_OFF_AFTER_MS = 60 * 1000;
  var started = false;
  var ws = null;
  var ref = 0;
  var onVersionCb = null;
  var onVersionJoinedCb = null;
  var versionTopic = '';
  // The private data channel: { onNotice(payload), onJoined(), onState(state) } registered by app/db.js.
  var dataOpts = null;
  var dataState = 'off'; // 'off' | 'joining' | 'joined' | 'refused'
  var dataJoinRef = null; // the ref of the join message: only its reply counts (a leave also gets a reply)
  var dataToken = null; // the access token the channel was joined (or last refreshed) with
  var notJoinedSince = 0; // the time from which this tab wants the channel and does not have it (0 = it has it, or does not want it)
  var liveState = ''; // the last state told to app/db.js: 'on' | 'off' | '' (not wanted, or not known yet)

  // The ONE place that decides whether the live updates of this tab work. Called after each change of the channel, on each
  // heartbeat and on each connect attempt (at most 60 s apart).
  function reportLiveState() {
    if (!dataOpts) return;
    var state = liveState;
    if (!wantedToken()) {
      notJoinedSince = 0;
      state = '';
    } else if (dataState === 'joined') {
      notJoinedSince = 0;
      state = 'on';
    } else {
      if (!notJoinedSince) notJoinedSince = Date.now();
      if (dataState === 'refused' || Date.now() - notJoinedSince >= LIVE_OFF_AFTER_MS) state = 'off';
    }
    if (state === liveState) return;
    liveState = state;
    if (typeof dataOpts.onState === 'function') dataOpts.onState(state);
  }

  function send(t, event, payload) {
    // only on an open socket: a send while it closes (a heartbeat between close and onclose) logs a console error and sends nothing
    if (!ws || ws.readyState !== 1) return null;
    try {
      var r = String(++ref);
      ws.send(JSON.stringify({ topic: t, event: event, payload: payload, ref: r }));
      return r;
    } catch (e) {
      return null;
    }
  }
  function auth() {
    return window.CH_AUTH || null;
  }
  // The token the data channel needs, or null when this tab must not hold the channel (not signed in, or not a sync host).
  function wantedToken() {
    var a = auth();
    if (!a || typeof a.getToken !== 'function' || typeof a.backendMode !== 'function') return null;
    try {
      return a.backendMode() === 'on' ? a.getToken() || null : null;
    } catch (e) {
      return null;
    }
  }
  function socketOpen() {
    return !!ws && ws.readyState === 1;
  }
  // The ONE place the data channel is joined, refreshed or left. Called on open, on every heartbeat (local only), on a
  // sign-in or sign-out, and when app/db.js registers.
  function syncData() {
    if (!dataOpts) return;
    if (!socketOpen()) return reportLiveState();
    var token = wantedToken();
    if (!token) {
      if (dataState === 'joining' || dataState === 'joined') send(DATA_TOPIC, 'phx_leave', {});
      dataState = 'off';
      dataToken = null;
      reportLiveState();
      return;
    }
    if (dataState === 'off' || (dataState === 'refused' && token !== dataToken)) {
      dataState = 'joining';
      dataToken = token;
      dataJoinRef = send(DATA_TOPIC, 'phx_join', { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: true }, access_token: token });
    } else if (dataState === 'joined' && token !== dataToken) {
      dataToken = token; // the session refreshed its token: tell the channel (Realtime ends a private channel when the token expires)
      send(DATA_TOPIC, 'access_token', { access_token: token });
    }
    reportLiveState();
  }

  function start(onVersion, onJoined) {
    if (started || typeof WebSocket === 'undefined' || !window.CH_AUTH || !window.CH_AUTH.SUPABASE_URL) return;
    if (!/^https?:$/.test(location.protocol)) return; // file:// has no site to announce to
    started = true;
    onVersionCb = typeof onVersion === 'function' ? onVersion : null;
    onVersionJoinedCb = typeof onJoined === 'function' ? onJoined : null;
    versionTopic = 'realtime:ch-version:' + location.host;
    var url = window.CH_AUTH.SUPABASE_URL.replace(/^http/, 'ws') + '/realtime/v1/websocket?apikey=' + encodeURIComponent(window.CH_AUTH.SUPABASE_ANON_KEY) + '&vsn=1.0.0';
    var hb = null;
    var retry = null;
    var backoff = BACKOFF_MIN_MS;

    function connect() {
      retry = null;
      reportLiveState();
      try {
        ws = new WebSocket(url);
      } catch (e) {
        return schedule();
      }
      ws.onopen = function () {
        backoff = BACKOFF_MIN_MS;
        dataState = 'off'; // a new socket holds no channel: join again
        // A page with no release swap (EMS Leads) calls start() with no callback: it joins only the data channel.
        if (onVersionCb) send(versionTopic, 'phx_join', { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: false } });
        syncData();
        hb = setInterval(function () {
          send('phoenix', 'heartbeat', {});
          syncData();
        }, HEARTBEAT_MS);
      };
      ws.onmessage = function (m) {
        var d;
        try {
          d = JSON.parse(m.data);
        } catch (e) {
          return;
        }
        if (!d) return;
        if (onVersionCb && d.topic === versionTopic && d.event === 'phx_reply' && d.payload && d.payload.status === 'ok' && onVersionJoinedCb) {
          try {
            onVersionJoinedCb();
          } catch (e) {}
          return;
        }
        if (onVersionCb && d.topic === versionTopic && d.event === 'broadcast' && d.payload && d.payload.event === 'version' && d.payload.payload) {
          try {
            onVersionCb(d.payload.payload.version);
          } catch (e) {}
          return;
        }
        if (d.topic !== DATA_TOPIC || !dataOpts) return;
        if (d.event === 'phx_reply' && d.payload) {
          if (dataState !== 'joining' || d.ref !== dataJoinRef) return; // the reply of an access_token or leave message
          if (d.payload.status === 'ok') {
            dataState = 'joined';
            reportLiveState();
            try {
              if (dataOpts.onJoined) dataOpts.onJoined();
            } catch (e) {}
          } else {
            dataState = 'refused'; // the email is not in public.ch_authorized_users (netlify/db): tried again only with a new token
            reportLiveState();
          }
        } else if ((d.event === 'phx_error' || d.event === 'phx_close') && dataState === 'joined') {
          dataState = 'off'; // the next heartbeat joins again
        } else if (d.event === 'broadcast' && d.payload && d.payload.event === 'kv' && d.payload.payload) {
          try {
            dataOpts.onNotice(d.payload.payload);
          } catch (e) {}
        }
      };
      ws.onclose = function () {
        clearInterval(hb);
        hb = null;
        dataState = 'off';
        schedule();
      };
      ws.onerror = function () {}; // quiet: onclose follows and reconnects
    }
    function schedule() {
      if (retry) return;
      retry = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
    }
    connect();
  }

  // app/db.js: listen for change notices of the shared data (private channel). opts = { onNotice(payload), onJoined(), onState(state) }.
  function subscribeData(opts) {
    if (!opts || typeof opts.onNotice !== 'function') return;
    dataOpts = opts;
    syncData();
  }
  // A sign-in, sign-out or user switch: leave with the old token, join with the new one.
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('chAuthStateChanged', function () {
      if (socketOpen() && (dataState === 'joining' || dataState === 'joined')) send(DATA_TOPIC, 'phx_leave', {});
      dataState = 'off';
      dataToken = null;
      syncData();
    });
  }
  window.chVersionPush = { start: start, subscribeData: subscribeData };
  // app/db.js loads first: it registers for change notices now (it also tries when its own background sync starts).
  if (window.DB && typeof window.DB.attachRealtime === 'function') window.DB.attachRealtime();
})();
