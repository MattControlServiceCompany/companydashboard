'use strict';
// Realtime change notices + version swap (Matt 2026-12-01). Synthetic, no network, no browser:
//  A. netlify/functions/kv-sync.js sends ONE private 'ch-data' notice {key, version, deleted} after a stored write; a failed or slow
//     notice never fails the write; nothing is sent for a refused or conflicting write; the notice has no value.
//  B. app/version-push.js: one socket; the private channel joins with the user's token; notice / version messages reach their owners;
//     refused join is silent; token refresh and sign-out are sent; a new socket joins again; the module calls no Netlify Function.
//  C. app/report-engine.js: a swap dropped by user input retries by itself (never given up); a hidden tab swaps.
//  (The db.js side - newer notice fetches that key, own write and older notices are ignored, no timer polls the server - is in
//   test-sync-golive-blockers.js: CREDIT2, CREDIT3, CREDIT3b-d, SYNCDEF1.)
// Run: node test-realtime-sync.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

let pass = 0;
const failed = [];
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    failed.push(name);
    console.log('FAIL ' + name + '\n     ' + String((e && e.stack) || e).split('\n').slice(0, 5).join('\n     '));
  }
}

// ---------------------------------------------------------------- A. kv-sync
process.env.SUPABASE_URL = 'https://example.invalid';
const fakeJwt = (n) => 'fake-jwt-' + n; // test values only, not credentials
process.env.SUPABASE_SECRET_KEY = 'test-secret-key';
const origLoad = Module._load;
Module._load = function (req, ...a) {
  if (req === 'jose') return { jwtVerify: async () => ({ payload: { email: 'tester@example.invalid' } }), createRemoteJWKSet: () => ({}) };
  return origLoad.call(this, req, ...a);
};
const { handler } = require('./netlify/functions/kv-sync.js');
const db = { kv: [], kv_history: [], kv_changes: [], nextId: 1 };
const order = []; // 'changes' / 'notice' in the order the Function made them (A6)
const jr = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const broadcasts = []; // every request to the Realtime REST endpoint
let broadcastMode = 'ok'; // 'ok' | 'refused' | 'throws' | 'hangs'
let historyFails = false;
global.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  if (u.pathname === '/realtime/v1/api/broadcast') {
    broadcasts.push({ url: String(url), headers: opts.headers, body: JSON.parse(opts.body) });
    order.push('notice');
    if (broadcastMode === 'throws') throw new Error('network down');
    if (broadcastMode === 'refused') return jr(500, { error: 'x' });
    if (broadcastMode === 'hangs') {
      return new Promise((resolve, reject) => {
        if (opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return jr(202, {});
  }
  const table = u.pathname.split('/').pop();
  if (table === 'ch_authorized_users') return jr(200, [{ email: 'tester@example.invalid' }]); // the user list
  const m = (opts.method || 'GET').toUpperCase();
  const q = (n) => u.searchParams.get(n);
  const eq = (n) => (q(n) || '').replace(/^eq\./, '');
  const rows = db[table];
  const match = (r) => ['key', 'version'].every((c) => q(c) === null || !/^eq\./.test(q(c)) || String(r[c]) === eq(c));
  if (m === 'GET') {
    let out = rows.filter(match);
    if (q('offset')) out = out.slice(Number(q('offset')));
    if (q('limit')) out = out.slice(0, Number(q('limit')));
    return jr(200, JSON.parse(JSON.stringify(out)));
  }
  if (m === 'POST') {
    if (table === 'kv_history' && historyFails) return jr(500, {});
    if (table === 'kv_changes') order.push('changes');
    const body = JSON.parse(opts.body);
    for (const r of body) {
      if (table === 'kv_history') r.id = db.nextId++;
      rows.push(r);
    }
    return jr(201, body);
  }
  if (m === 'PATCH') {
    const hit = rows.filter(match);
    hit.forEach((r) => Object.assign(r, JSON.parse(opts.body)));
    return jr(200, JSON.parse(JSON.stringify(hit)));
  }
  if (m === 'DELETE') return jr(204, []);
  throw new Error('unexpected ' + m + ' ' + url);
};
const put = (body) => handler({ httpMethod: 'PUT', headers: { authorization: 'Bearer fake' }, body: JSON.stringify(body) });
const getKey = (k) => handler({ httpMethod: 'GET', headers: { authorization: 'Bearer fake' }, queryStringParameters: { key: k } });

(async () => {
  await t('A1 kv-sync: an insert sends ONE private ch-data notice {key, version:1, deleted:false}, no value', async () => {
    broadcasts.length = 0;
    const r = await put({ key: 'en_rt_a', value: { payloadText: 'client-number-123' }, baseVersion: null });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(broadcasts.length, 1, 'one notice');
    const msg = broadcasts[0].body.messages;
    assert.strictEqual(msg.length, 1);
    assert.strictEqual(msg[0].topic, 'ch-data');
    assert.strictEqual(msg[0].private, true, 'private channel');
    assert.deepStrictEqual(msg[0].payload, { key: 'en_rt_a', version: 1, deleted: false });
    assert.ok(!/client-number-123/.test(JSON.stringify(broadcasts[0].body)), 'no value in the notice');
    assert.strictEqual(broadcasts[0].headers.Authorization, 'Bearer test-secret-key', 'sent with the server-side key');
    assert.ok(/^https:\/\/example\.invalid\/realtime\/v1\/api\/broadcast$/.test(broadcasts[0].url));
  });
  await t('A2 kv-sync: an update and a tombstone each send one notice with the new version', async () => {
    broadcasts.length = 0;
    let r = await put({ key: 'en_rt_a', value: { n: 2 }, baseVersion: 1 });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(broadcasts[0].body.messages[0].payload, { key: 'en_rt_a', version: 2, deleted: false });
    r = await put({ key: 'en_rt_a', deleted: true, baseVersion: 2 });
    assert.strictEqual(r.statusCode, 200);
    assert.strictEqual(broadcasts.length, 2);
    assert.deepStrictEqual(broadcasts[1].body.messages[0].payload, { key: 'en_rt_a', version: 3, deleted: true });
  });
  await t('A3 kv-sync: a write the server refused (409, 502, 400) and a read send no notice', async () => {
    broadcasts.length = 0;
    let r = await put({ key: 'en_rt_a', value: { n: 9 }, baseVersion: 1 }); // stale
    assert.strictEqual(r.statusCode, 409);
    historyFails = true;
    r = await put({ key: 'en_rt_b', value: { n: 1 }, baseVersion: null });
    r = await put({ key: 'en_rt_b', value: { n: 2 }, baseVersion: 1 });
    historyFails = false;
    r = await put({ value: { n: 1 } });
    assert.strictEqual(r.statusCode, 400);
    await getKey('en_rt_a');
    const b = broadcasts.filter((x) => x.body.messages[0].payload.key !== 'en_rt_b' || x.body.messages[0].payload.version !== 1);
    assert.strictEqual(b.length, 0, 'only the accepted insert of en_rt_b sent one: ' + JSON.stringify(broadcasts.map((x) => x.body.messages[0].payload)));
  });
  await t('A4 kv-sync: a notice that is refused (HTTP 500) or throws does not fail the write; the value is stored', async () => {
    for (const mode of ['refused', 'throws']) {
      broadcastMode = mode;
      broadcasts.length = 0;
      const key = 'en_rt_f_' + mode;
      const r = await put({ key, value: { v: mode }, baseVersion: null });
      assert.strictEqual(r.statusCode, 200, mode + ': PUT still 200');
      assert.deepStrictEqual(JSON.parse(r.body), { version: 1, hash: JSON.parse(r.body).hash, deleted: false });
      assert.strictEqual(broadcasts.length, 1, mode + ': the notice was tried');
      assert.deepStrictEqual(db.kv.find((x) => x.key === key).value, { v: mode }, mode + ': stored');
      const r2 = await put({ key, value: { v: mode + '2' }, baseVersion: 1 });
      assert.strictEqual(r2.statusCode, 200, mode + ': update PUT still 200');
    }
    broadcastMode = 'ok';
  });
  await t('A5 kv-sync: a notice that never answers is cut off after 2.5 s and the write still succeeds', async () => {
    broadcastMode = 'hangs';
    const t0 = Date.now();
    const r = await put({ key: 'en_rt_hang', value: { v: 1 }, baseVersion: null });
    const ms = Date.now() - t0;
    broadcastMode = 'ok';
    assert.strictEqual(r.statusCode, 200);
    assert.ok(ms >= 2400 && ms < 5000, 'waited about 2.5 s, got ' + ms);
    assert.ok(db.kv.find((x) => x.key === 'en_rt_hang'));
  });

  // ---------------------------------------------------------------- B. version-push (the socket)
  function loadPush(o) {
    o = o || {};
    const sockets = [];
    class FakeWS {
      constructor(url) {
        this.url = url;
        this.sent = [];
        this.readyState = 0;
        sockets.push(this);
      }
      send(s) {
        this.sent.push(JSON.parse(s));
      }
      open() {
        this.readyState = 1;
        this.onopen && this.onopen();
      }
      deliver(obj) {
        this.onmessage && this.onmessage({ data: JSON.stringify(obj) });
      }
      close() {
        this.readyState = 3;
        this.onclose && this.onclose();
      }
    }
    const state = { token: o.token === undefined ? 'fake-jwt-1' : o.token, mode: o.mode || 'on' };
    const listeners = {};
    const intervals = [];
    const timers = [];
    const win = {
      CH_AUTH: {
        SUPABASE_URL: 'https://example.invalid',
        SUPABASE_ANON_KEY: 'anon-key',
        getToken: () => state.token,
        backendMode: () => state.mode,
      },
      addEventListener: (n, f) => (listeners[n] = listeners[n] || []).push(f),
    };
    const fetchCalls = [];
    const clock = { now: 1800000000000 };
    const sandbox = {
      window: win,
      Date: { now: () => clock.now },
      location: { host: 'localhost:8888', protocol: 'http:' },
      WebSocket: FakeWS,
      setInterval: (f, ms) => (intervals.push({ f, ms }), intervals.length),
      clearInterval: () => {},
      setTimeout: (f, ms) => (timers.push({ f, ms }), timers.length),
      encodeURIComponent,
      JSON,
      fetch: (...a) => (fetchCalls.push(a), Promise.reject(new Error('no fetch allowed'))),
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'app', 'version-push.js'), 'utf8'), sandbox);
    return { push: win.chVersionPush, sockets, state, listeners, intervals, timers, fetchCalls, win, clock };
  }
  const dataJoins = (ws) => ws.sent.filter((m) => m.topic === 'realtime:ch-data' && m.event === 'phx_join');
  const replyOk = (ws, join) => ws.deliver({ topic: 'realtime:ch-data', event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: join.ref });

  await t('B1 socket: ONE socket; the public version channel joins as before (private:false); the data channel joins PRIVATE with the user token', async () => {
    const L = loadPush();
    const versions = [];
    let joined = 0;
    L.push.start((v) => versions.push(v), () => joined++);
    assert.strictEqual(L.sockets.length, 1, 'one socket');
    assert.ok(/apikey=anon-key/.test(L.sockets[0].url) && /realtime\/v1\/websocket/.test(L.sockets[0].url));
    const notices = [];
    let dataJoined = 0;
    L.push.subscribeData({ onNotice: (n) => notices.push(n), onJoined: () => dataJoined++ });
    assert.strictEqual(dataJoins(L.sockets[0]).length, 0, 'nothing sent before the socket is open');
    L.sockets[0].open();
    const ws = L.sockets[0];
    const vj = ws.sent.find((m) => m.topic === 'realtime:ch-version:localhost:8888' && m.event === 'phx_join');
    assert.ok(vj && vj.payload.config.private === false, 'version channel public');
    const dj = dataJoins(ws);
    assert.strictEqual(dj.length, 1, 'one data join');
    assert.strictEqual(dj[0].payload.config.private, true, 'data channel private');
    assert.strictEqual(dj[0].payload.access_token, 'fake-jwt-1', 'joined with the user access token');
    assert.strictEqual(L.sockets.length, 1);
    // replies: the version join reply, a foreign ref, then the real data join reply
    ws.deliver({ topic: 'realtime:ch-version:localhost:8888', event: 'phx_reply', payload: { status: 'ok' }, ref: vj.ref });
    assert.strictEqual(joined, 1, 'version joined -> owner told');
    ws.deliver({ topic: 'realtime:ch-data', event: 'phx_reply', payload: { status: 'ok' }, ref: 'other' });
    assert.strictEqual(dataJoined, 0, 'a reply for another message is not a join');
    replyOk(ws, dj[0]);
    assert.strictEqual(dataJoined, 1, 'data joined -> owner told');
    // messages
    ws.deliver({ topic: 'realtime:ch-data', event: 'broadcast', payload: { event: 'kv', payload: { key: 'en_x', version: 4, deleted: false } } });
    assert.deepStrictEqual(notices, [{ key: 'en_x', version: 4, deleted: false }]);
    ws.deliver({ topic: 'realtime:ch-version:localhost:8888', event: 'broadcast', payload: { event: 'version', payload: { version: 'v2026.12.01.394' } } });
    assert.deepStrictEqual(versions, ['v2026.12.01.394']);
    // a notice-shaped message on the PUBLIC version topic is never taken as a data notice
    ws.deliver({ topic: 'realtime:ch-version:localhost:8888', event: 'broadcast', payload: { event: 'kv', payload: { key: 'en_evil', version: 9 } } });
    assert.strictEqual(notices.length, 1, 'a kv message on the public topic is ignored');
    assert.strictEqual(L.fetchCalls.length, 0, 'the socket module calls no HTTP endpoint (no Netlify Function)');
  });
  await t('B2 socket: signed out or not a sync host: the data channel is never joined; sign-in joins; sign-out leaves', async () => {
    const L = loadPush({ token: null, mode: 'off' });
    L.push.start(() => {});
    L.push.subscribeData({ onNotice: () => {}, onJoined: () => {} });
    const ws = L.sockets[0];
    ws.open();
    assert.strictEqual(dataJoins(ws).length, 0, 'no token: no join');
    L.intervals[0].f(); // heartbeat tick
    assert.strictEqual(dataJoins(ws).length, 0, 'still none');
    L.state.token = fakeJwt('2');
    L.state.mode = 'on';
    L.listeners.chAuthStateChanged.forEach((f) => f({ type: 'chAuthStateChanged' }));
    assert.strictEqual(dataJoins(ws).length, 1, 'sign-in: joins');
    assert.strictEqual(dataJoins(ws)[0].payload.access_token, 'fake-jwt-2');
    replyOk(ws, dataJoins(ws)[0]);
    L.state.token = null;
    L.state.mode = 'off';
    L.listeners.chAuthStateChanged.forEach((f) => f({ type: 'chAuthStateChanged' }));
    assert.ok(ws.sent.some((m) => m.topic === 'realtime:ch-data' && m.event === 'phx_leave'), 'sign-out leaves the channel');
    // a different user signs in on the same tab: leave, then join with the NEW token (never the old user's)
    L.state.token = fakeJwt('3');
    L.state.mode = 'on';
    L.listeners.chAuthStateChanged.forEach((f) => f({ type: 'chAuthStateChanged' }));
    const js = dataJoins(ws);
    assert.strictEqual(js[js.length - 1].payload.access_token, 'fake-jwt-3');
  });
  await t('B3 socket: a refused join is told as "off" and not repeated with the same token; a new token tries again; a refreshed token is sent on the heartbeat', async () => {
    const L = loadPush();
    L.push.start(() => {});
    let n = 0;
    const states = [];
    L.push.subscribeData({ onNotice: () => n++, onJoined: () => n++, onState: (state) => states.push(state) });
    const ws = L.sockets[0];
    ws.open();
    const j = dataJoins(ws)[0];
    ws.deliver({ topic: 'realtime:ch-data', event: 'phx_reply', payload: { status: 'error', response: { reason: 'not allowed' } }, ref: j.ref });
    assert.strictEqual(n, 0, 'a refused join is not a join');
    assert.deepStrictEqual(states, ['off'], 'the owner is told at once that the live updates are off');
    for (let i = 0; i < 5; i++) L.intervals[0].f();
    assert.strictEqual(dataJoins(ws).length, 1, 'no retry loop with the same token');
    L.state.token = fakeJwt('new');
    L.intervals[0].f();
    assert.strictEqual(dataJoins(ws).length, 2, 'a new token tries once more');
    replyOk(ws, dataJoins(ws)[1]);
    assert.strictEqual(n, 1);
    assert.deepStrictEqual(states, ['off', 'on'], 'on again after the join');
    L.state.token = fakeJwt('refreshed');
    L.intervals[0].f();
    const at = ws.sent.filter((m) => m.topic === 'realtime:ch-data' && m.event === 'access_token');
    assert.strictEqual(at.length, 1);
    assert.strictEqual(at[0].payload.access_token, 'fake-jwt-refreshed', 'the refreshed token is sent to the channel');
    L.intervals[0].f();
    assert.strictEqual(ws.sent.filter((m) => m.event === 'access_token').length, 1, 'same token: nothing more is sent');
  });
  await t('B3b socket: a network that blocks WebSocket is told as "off" after 60 s, a short break is not; signed out or no sync: no state', async () => {
    const L = loadPush();
    const states = [];
    L.push.start(() => {});
    L.push.subscribeData({ onNotice: () => {}, onJoined: () => {}, onState: (state) => states.push(state) });
    L.sockets[0].open();
    replyOk(L.sockets[0], dataJoins(L.sockets[0])[0]);
    assert.deepStrictEqual(states, ['on']);
    L.sockets[0].close(); // a break
    L.timers[0].f();
    L.clock.now += 5000;
    L.sockets[1].open();
    replyOk(L.sockets[1], dataJoins(L.sockets[1])[0]);
    assert.deepStrictEqual(states, ['on'], 'a break of 5 s is not told');
    L.sockets[1].close();
    for (let i = 1; i < 8; i++) { // each connect attempt fails; the waits are the real back-off times
      const wait = L.timers[i];
      L.clock.now += wait.ms;
      wait.f();
      L.sockets[L.sockets.length - 1].close();
      if (states.length === 2) break;
    }
    assert.deepStrictEqual(states, ['on', 'off'], 'blocked: told as off');
    const offAt = L.timers.slice(1).reduce((sum, x, i, all) => (i < all.length - 1 ? sum + x.ms : sum), 0);
    assert.ok(offAt >= 60000 && offAt <= 130000, 'told after 60 s to about 2 minutes (' + offAt + ' ms)');
    const M = loadPush({ token: null, mode: 'off' });
    const none = [];
    M.push.start(() => {});
    M.push.subscribeData({ onNotice: () => {}, onJoined: () => {}, onState: (state) => none.push(state) });
    M.sockets[0].open();
    M.clock.now += 200000;
    M.intervals[0].f();
    assert.deepStrictEqual(none, [], 'no sync on this page: no state');
  });
  await t('B4 socket: the connection drops: a new socket joins again and the owner is told again (to check what was missed)', async () => {
    const L = loadPush();
    L.push.start(() => {});
    let joined = 0;
    L.push.subscribeData({ onNotice: () => {}, onJoined: () => joined++ });
    L.sockets[0].open();
    replyOk(L.sockets[0], dataJoins(L.sockets[0])[0]);
    assert.strictEqual(joined, 1);
    L.sockets[0].close();
    assert.strictEqual(L.timers.length, 1, 'one reconnect timer (the existing back-off)');
    L.timers[0].f();
    assert.strictEqual(L.sockets.length, 2, 'reconnected');
    L.sockets[1].open();
    assert.strictEqual(dataJoins(L.sockets[1]).length, 1, 'joined again on the new socket');
    replyOk(L.sockets[1], dataJoins(L.sockets[1])[0]);
    assert.strictEqual(joined, 2, 'owner told again after the drop');
  });
  await t('B5 socket: db.js registers itself when version-push loads after it (either script order works)', async () => {
    let attached = 0;
    const sandbox = {
      window: { CH_AUTH: { SUPABASE_URL: 'https://example.invalid', SUPABASE_ANON_KEY: 'k' }, addEventListener() {}, DB: { attachRealtime: () => attached++ } },
      location: { host: 'h', protocol: 'http:' },
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'app', 'version-push.js'), 'utf8'), sandbox);
    assert.strictEqual(attached, 1);
  });

  // Change history (item 3ce20579, 2026-12-03): the notice and the history rows of one write.
  await t('A6 kv-sync: a bill write inserts its history rows BEFORE the one notice; the notice still has no value; a read sends neither', async () => {
    const bill = (kwh) => ({ buildings: [{ id: 'b1', name: 'B', meters: [{ id: 'm1', bills: [{ id: 'r1', kwh }] }] }] });
    await put({ key: 'en_utility_cust_rt', value: bill('1'), baseVersion: null, cause: 'c' });
    order.length = 0;
    broadcasts.length = 0;
    const r = await put({ key: 'en_utility_cust_rt', value: bill('2'), baseVersion: 1, cause: 'Utility Data: edit bill' });
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual(order, ['changes', 'notice'], 'rows first, then exactly one notice');
    assert.deepStrictEqual(Object.keys(broadcasts[0].body.messages[0].payload).sort(), ['deleted', 'key', 'version'], 'no value in the notice');
    order.length = 0;
    await getKey('en_utility_cust_rt');
    assert.deepStrictEqual(order, [], 'a read inserts no row and sends no notice');
    assert.strictEqual(db.kv_changes.filter((x) => x.key === 'en_utility_cust_rt' && x.version === 2).length, 1);
  });
  await t('B6 socket: a notice for a bill key reaches its owner and causes no request at all (no PUT, no history row)', async () => {
    const L = loadPush();
    const before = db.kv_changes.length;
    const spy = [];
    const realFetch = global.fetch;
    global.fetch = async (...a) => (spy.push(a), realFetch(...a));
    try {
      const notices = [];
      L.push.start(() => {}, () => {});
      L.push.subscribeData({ onNotice: (n) => notices.push(n), onJoined() {} });
      L.sockets[0].open();
      replyOk(L.sockets[0], dataJoins(L.sockets[0])[0]);
      L.sockets[0].deliver({ topic: 'realtime:ch-data', event: 'broadcast', payload: { event: 'kv', payload: { key: 'en_utility_cust_rt', version: 3, deleted: false } } });
      assert.strictEqual(notices.length, 1, 'the owner got the notice');
    } finally {
      global.fetch = realFetch;
    }
    assert.strictEqual(L.fetchCalls.length, 0, 'the socket module made no request');
    assert.strictEqual(spy.length, 0, 'nothing reached the Function: no PUT');
    assert.strictEqual(db.kv_changes.length, before, 'no history row');
  });

  // ---------------------------------------------------------------- C. the version swap (report-engine.js)
  const reSrc = fs.readFileSync(path.join(__dirname, 'app', 'report-engine.js'), 'utf8').split(String.fromCharCode(13)).join('');
  const swapBlock = reSrc.slice(reSrc.indexOf('let _chPushWait = null;'), reSrc.indexOf('/* The version baked into the code'));
  const recheckBlock = reSrc.slice(reSrc.indexOf('const _verRecheck = () => {'), reSrc.indexOf('// Matt 2026-11-16: "make the site load the newest version'));
  assert.ok(swapBlock.length > 1000 && recheckBlock.length > 50, 'swap code found');
  function runSwap(opts) {
    let now = 1800000000000;
    const log = { swaps: 0, toasts: [], timers: [], events: [] };
    const doc = { hidden: false, hasFocus: () => true, activeElement: null, addEventListener() {} };
    const win = {
      DB: { getQueueDepth: () => 0, hasPendingWrites: () => false },
      addEventListener() {},
      chLog: (n) => log.events.push(n),
    };
    win.parent = { chShell: { swap: () => (log.swaps++, true) } };
    const store = {};
    const sandbox = {
      window: win,
      document: doc,
      Date: class extends Date {
        static now() {
          return now;
        }
      },
      sessionStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] },
      localStorage: { getItem: () => null, setItem() {} },
      showToast: (m) => log.toasts.push(m),
      _savePageStateForVersionUpdate: () => {},
      _checkForVersionUpdate: () => log.events.push('check'),
      _loadedVersion: () => 'v1',
      setTimeout: (f, ms) => (log.timers.push({ f, ms }), log.timers.length),
      chLog: (n) => log.events.push(n),
      Math,
    };
    vm.createContext(sandbox);
    // _chLastInputAt starts at "now": the user has just used the page
    vm.runInContext(
      'let _chVerLastCheck = 0; const _CH_VER_MIN_GAP_MS = 60000;\n' +
        swapBlock +
        '\n' +
        recheckBlock +
        '\nthis.go = (v) => { _chPendingVer = v; _updateWhenSafe(); }; this.recheck = _verRecheck; this.arm = _armPendingRetry; this.dropped = () => window.chSwapAborted(); this.input = () => { _chLastInputAt = Date.now(); };',
      sandbox,
    );
    return {
      sandbox,
      log,
      doc,
      advance: (ms) => (now += ms),
      store,
      runTimer: () => {
        const tm = log.timers.shift();
        tm.f();
        return tm;
      },
    };
  }
  await t('C1 swap: a visible, focused tab with recent input does not swap; hidden does (a pending version swaps when the tab is hidden)', async () => {
    const r = runSwap();
    r.sandbox.go('v2');
    assert.strictEqual(r.log.swaps, 0, 'user at work: no swap');
    r.doc.hidden = true; // the tab is hidden: the visibilitychange listener calls _verRecheck
    r.sandbox.recheck();
    assert.strictEqual(r.log.swaps, 1, 'hidden: the swap starts');
  });
  await t('C1b swap: the window loses focus to another program (tab still visible): the swap starts on the blur check', async () => {
    const r = runSwap();
    r.sandbox.go('v2');
    assert.strictEqual(r.log.swaps, 0);
    r.doc.hasFocus = () => false;
    r.sandbox.recheck();
    assert.strictEqual(r.log.swaps, 1);
  });
  await t('C2 swap: a swap dropped by user input is retried by itself at the next idle moment, again and again (never given up)', async () => {
    const r = runSwap();
    r.doc.hidden = true;
    r.sandbox.go('v2');
    assert.strictEqual(r.log.swaps, 1, 'first swap started while away');
    // the user comes back and types during the new frame load: the shell drops the swap
    r.doc.hidden = false;
    r.sandbox.input();
    r.sandbox.dropped();
    assert.ok(r.log.events.indexOf('version-swap-dropped') !== -1, 'the drop is logged');
    assert.strictEqual(r.store.ch_update_swap_ver, undefined, 'the once-per-version guard is cleared');
    assert.strictEqual(r.log.timers.length, 1, 'a retry timer is armed by the drop');
    assert.ok(r.log.timers[0].ms >= 30000 && r.log.timers[0].ms < 31000, 'first retry after the 30 s idle time: ' + r.log.timers[0].ms);
    // the user keeps typing: the retry fires, sees input, waits again (no swap)
    r.advance(31000);
    r.sandbox.input();
    r.runTimer();
    assert.strictEqual(r.log.swaps, 1, 'user active: no second swap');
    assert.strictEqual(r.log.timers.length, 1, 'the retry timer is armed again');
    // the user stops: 30 s with no input -> the retry swaps
    r.advance(31000);
    r.runTimer();
    assert.strictEqual(r.log.swaps, 2, 'idle: the retry starts the second swap');
    // dropped again: retried again, with a longer wait; it is never given up
    r.sandbox.input();
    r.sandbox.dropped();
    assert.ok(r.log.timers[0].ms >= 60000 && r.log.timers[0].ms < 61000, 'second drop: wait doubles: ' + r.log.timers[0].ms);
    r.advance(61000);
    r.runTimer();
    assert.strictEqual(r.log.swaps, 3, 'third swap started by the retry');
    for (let i = 0; i < 8; i++) {
      r.sandbox.input();
      r.sandbox.dropped();
      assert.ok(r.log.timers[0].ms <= 600050, 'the wait never exceeds 10 min: ' + r.log.timers[0].ms);
      r.advance(r.log.timers[0].ms + 1000);
      r.runTimer();
    }
    assert.strictEqual(r.log.swaps, 11, 'every drop was retried');
  });
  await t('C2b swap: a retry with unsaved work waits (never swaps with unsaved work); it swaps when the work is saved', async () => {
    const r = runSwap();
    r.doc.hidden = true;
    r.sandbox.window.chViewIsDirty = () => true;
    r.sandbox.go('v2');
    assert.strictEqual(r.log.swaps, 0, 'dirty view: no swap');
    r.sandbox.window.chViewIsDirty = () => false;
    r.sandbox.recheck();
    assert.strictEqual(r.log.swaps, 1, 'saved: swaps');
    const q = runSwap();
    q.doc.hidden = true;
    q.sandbox.window.DB.getQueueDepth = () => 1;
    q.sandbox.go('v2');
    assert.strictEqual(q.log.swaps, 0, 'queued write: no swap');
  });
  await t('C3 the tab learns a new version when the Realtime channel (re)joins (once, not inside the 10 s gap)', async () => {
    const src = reSrc;
    const i = src.indexOf('chVersionPush.start((v) => {');
    assert.ok(i > 0);
    const block = src.slice(i, src.indexOf('// Issue e9f1157c round 2', i));
    assert.ok(/}, \(\) => \{[\s\S]*_checkForVersionUpdate\(\);[\s\S]*\}\);/.test(block), 'a second callback checks the version on join');
    assert.ok(/_CH_PUSH_MIN_GAP_MS/.test(block.slice(block.indexOf('}, () => {'))), 'the join check keeps the 10 s gap');
  });
  await t('C4 the version check stays a static GET of site-ui.js (no Netlify Function)', async () => {
    const a = reSrc.indexOf('function _checkForVersionUpdate');
    const body = reSrc.slice(a, a + 700);
    assert.ok(/fetch\('site-ui\.js'/.test(body) && !/\.netlify/.test(body));
  });

  console.log(pass + ' passed, ' + failed.length + ' failed');
  if (failed.length) {
    failed.forEach((f) => console.log('  FAILED: ' + f));
    process.exit(1);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
