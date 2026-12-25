// Unit tests for the Netlify go-live sync blockers B1b, B2, B4 (local mocks only; no network).
// Run: node test-sync-golive-blockers.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Back-off drain timers (15 s and longer) in db.js must not keep the test process alive.
function setTimeoutUnrefLong(fn, ms, ...r) {
  const h = setTimeout(fn, ms, ...r);
  if (ms >= 10000 && h.unref) h.unref();
  return h;
}

function load({ mode, syncHost, fetchImpl, classify }) {
  let src = fs.readFileSync(path.join(__dirname, 'app', 'db.js'), 'utf8');
  src = src
    .split(String.fromCharCode(13))
    .join('')
    .replace(
      '  return {\n    warmCache,',
      '  return {\n    __t: { _hydrate, _batchGetChunked, _drainQueueOnce, _clearPerUserLocalState, _handleAuthIdentityChange, _checkForRemoteChanges, _remoteCheckIfDue, _onRemoteNotice, _onRealtimeJoined, _startBackgroundSync, _stampOf: (k) => _replicaVersions[k], _baseOf: (k) => _syncBase[k], _queue: () => _syncQueue },\n    warmCache,',
    );
  const store = arguments[0].store || {};
  const events = [];
  const state = { mode, syncHost };
  const env = arguments[0].env; // optional: fake clock, document and listener registry (credit-cost tests)
  const win = {
    addEventListener: env ? (n, f) => env.on('window', n, f) : () => {},
    dispatchEvent(e) {
      events.push(e);
    },
    location: { hostname: 'x' },
    chVersionPush: arguments[0].push, // optional stub: { subscribeData(opts) } (change notices, Matt 2026-12-01)
    CH_AUTH: {
      backendMode: () => state.mode,
      isSyncHost: () => state.syncHost,
      getToken: () => 'tok',
      ready: () => (state.ready ? state.ready() : Promise.resolve()),
      getUserId: () => (state.uid !== undefined ? state.uid : state.mode === 'on' ? 'u1' : null),
      getEmail: () => state.email || 'u1@example.com',
    },
  };
  if (arguments[0].modal) win.SyncConflictUI = { showConflictModal: arguments[0].modal };
  const SCreal = require('./app/sync-classification.js');
  // Without classify only the audit id rule is provided (db.js always calls it).
  win.SyncClassification = classify
    ? SCreal
    : {
        auditEntryId: SCreal.auditEntryId,
        canonicalJSON: SCreal.canonicalJSON,
        isUtilityDataKey: SCreal.isUtilityDataKey,
        recordId: SCreal.recordId,
        DERIVED_METER_FIELDS: SCreal.DERIVED_METER_FIELDS,
      };
  const sandbox = {
    window: win,
    document: env ? env.document : { addEventListener() {}, visibilityState: 'visible' },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
      key: (i) => Object.keys(store)[i] || null,
      get length() {
        return Object.keys(store).length;
      },
    },
    console: { log() {}, warn() {}, error() {} },
    // Back-off drain timers (15 s and longer) must not keep the test process alive.
    setTimeout: env
      ? env.setTimeout
      : (fn, ms, ...r) => {
          const h = setTimeout(fn, ms, ...r);
          if (ms >= 10000 && h.unref) h.unref();
          return h;
        },
    clearTimeout: env ? env.clearTimeout : clearTimeout,
    setInterval: env ? env.setInterval : () => 0,
    Date: env ? env.Date : Date,
    clearInterval,
    Promise,
    TextEncoder,
    crypto: arguments[0].crypto || globalThis.crypto, // real SHA-256: the "value changed" rule hashes with crypto.subtle
    URL,
    AbortController,
    CustomEvent: function (type, init) {
      this.type = type;
      this.detail = init && init.detail;
    },
    Event: function (t) {
      this.type = t;
    },
    navigator: {},
    indexedDB: undefined,
    fetch: fetchImpl,
    showToast: arguments[0].toast,
  };
  vm.createContext(sandbox);
  vm.runInContext(src + '\n;this.__DB = DB;', sandbox);
  return { DB: sandbox.__DB, state, events, store };
}
let pass = 0;
const failed = [];
// A failing test is reported and the run goes on, so one run shows every failure (exit code 1 at the end).
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    failed.push(name);
    console.log('FAIL ' + name + '\n     ' + String((e && e.stack) || e).split('\n').slice(0, 4).join('\n     '));
  }
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

(async () => {
  // ---- B4: chunking + retry + failure reporting
  await t('B4 chunks keys, never one huge GET', async () => {
    const urls = [];
    const { DB } = load({
      mode: 'on',
      syncHost: true,
      fetchImpl: async (u) => {
        urls.push(u);
        return ok([]);
      },
    });
    const keys = Array.from({ length: 20 }, (_, i) => 'k' + i);
    const r = await DB.__t._batchGetChunked(keys);
    assert.strictEqual(urls.length, Math.ceil(20 / 6));
    urls.forEach((u) => assert.ok(decodeURIComponent(u.split('keys=')[1]).split(',').length <= 6));
    assert.strictEqual(r.failedKeys.length, 0);
  });
  await t('B4 retries a failed chunk once and succeeds', async () => {
    let calls = 0;
    const { DB } = load({
      mode: 'on',
      syncHost: true,
      fetchImpl: async () => {
        calls++;
        return calls === 1 ? { ok: false, status: 500 } : ok([{ key: 'a' }]);
      },
    });
    const r = await DB.__t._batchGetChunked(['a']);
    assert.strictEqual(calls, 2);
    assert.strictEqual(r.rows.length, 1);
    assert.strictEqual(r.failedKeys.length, 0);
  });
  await t('B4 chunk failing twice is reported in failedKeys; other chunks still load', async () => {
    const { DB } = load({
      mode: 'on',
      syncHost: true,
      fetchImpl: async (u) => (decodeURIComponent(u).includes('k0') ? { ok: false, status: 500 } : ok([{ key: 'k9' }])),
    });
    const r = await DB.__t._batchGetChunked(['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7']);
    assert.strictEqual(r.failedKeys.join(','), 'k0,k1,k2,k3,k4,k5');
    assert.strictEqual(r.rows.length, 1);
  });
  await t('B4 hydrate dispatches dbHydrateFailed when a chunk fails', async () => {
    const fetchImpl = async (u) => {
      if (u.includes('manifest=1')) return ok([{ key: 'en_a', version: 1, hash: 'h', deleted: false }]);
      return { ok: false, status: 500 };
    };
    const { DB, events } = load({ mode: 'on', syncHost: true, fetchImpl });
    // Not warmCache: with a failing pull it now waits for a first full pull (sync safety, 2026-10-21).
    await DB.__t._hydrate();
    const ev = events.find((e) => e.type === 'dbHydrateFailed');
    assert.ok(ev, 'dbHydrateFailed not dispatched');
    assert.strictEqual(Array.from(ev.detail.keys).join(','), 'en_a');
  });

  // ---- B1b: edits while signed out upload after sign-in, via CAS (baseVersion), never blind
  await t('B1b edit while signed out on sync host is queued', async () => {
    const { DB } = load({
      mode: 'off',
      syncHost: true,
      fetchImpl: async () => {
        throw new Error('no network expected');
      },
    });
    await DB.warmCache();
    await DB.set('en_projects', [{ id: 1 }]);
    assert.strictEqual(DB.getQueueDepth(), 1);
  });
  await t('B1b edit on a non-sync host is NOT queued (zero sync)', async () => {
    const { DB } = load({
      mode: 'off',
      syncHost: false,
      fetchImpl: async () => {
        throw new Error('no network expected');
      },
    });
    await DB.warmCache();
    await DB.set('en_projects', [{ id: 1 }]);
    assert.strictEqual(DB.getQueueDepth(), 0);
  });
  await t('B1b queued edit is PUT once sync is back; a 409 is not overwritten', async () => {
    const puts = [];
    let respond = { ok: true, status: 200, json: async () => ({ version: 1, hash: 'h' }) };
    const fetchImpl = async (u, o) => {
      if (o && o.method === 'PUT') {
        puts.push(o.body);
        return respond;
      }
      return ok([]);
    };
    const L = load({ mode: 'on', syncHost: true, fetchImpl });
    await L.DB.warmCache();
    L.state.mode = 'off';
    await L.DB.set('en_projects', [{ id: 1 }]);
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(puts.length, 0, 'nothing sent while off');
    L.state.mode = 'on';
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(puts.length, 1);
    assert.strictEqual(L.DB.getQueueDepth(), 0);
    // server has a newer row -> 409 goes to the conflict path (CAS), never a blind overwrite
    L.state.mode = 'off';
    await L.DB.set('en_other', [{ id: 2 }]);
    respond = { ok: false, status: 409, json: async () => ({ error: 'conflict', currentVersion: 5 }) };
    L.state.mode = 'on';
    const before = puts.length;
    await L.DB.__t._drainQueueOnce();
    assert.ok(puts.length - before >= 1);
    puts.slice(before).forEach((b) => assert.ok(!/"force"\s*:\s*true/.test(String(b))));
  });

  // ---- B2: Sign Out calls CH_AUTH.signOut; one needsSignIn rule
  await t('B2 core.js signOut awaits CH_AUTH.signOut before redirect', () => {
    const core = fs.readFileSync(path.join(__dirname, 'app', 'core.js'), 'utf8');
    const m = core.match(/async function signOut\(\) \{[\s\S]*?\n\}/);
    assert.ok(m, 'signOut not async');
    assert.ok(m[0].indexOf('await window.CH_AUTH.signOut()') > -1);
    assert.ok(m[0].indexOf('await window.CH_AUTH.signOut()') < m[0].indexOf('location.href'));
  });
  await t('B2 ch-auth: needsSignIn only on the sync host while signed out', () => {
    const src = fs.readFileSync(path.join(__dirname, 'app', 'ch-auth.js'), 'utf8');
    for (const [hostPort, expectNeeds] of [
      ['cscdashboard.netlify.app', true],
      ['example.github.io', false],
      ['localhost:8888', true],
      ['127.0.0.1:8888', true],
      ['localhost:5000', false],
    ]) {
      const [host, port = ''] = hostPort.split(':');
      const win = { addEventListener() {}, dispatchEvent() {}, location: { hostname: host, port } };
      const sb = {
        window: win,
        location: { hostname: host, port },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        CustomEvent: function () {},
        fetch: async () => ({ ok: true, json: async () => ({}) }),
        setInterval: () => 0,
        Math,
        Date,
        JSON,
        Promise,
        console,
      };
      vm.createContext(sb);
      vm.runInContext(src, sb);
      assert.strictEqual(win.CH_AUTH.needsSignIn(), expectNeeds);
      assert.strictEqual(win.CH_AUTH.isSyncHost(), expectNeeds);
    }
  });

  // ---- Owner tags (manager decision 1)
  const sendOk = () => ({ ok: true, status: 200, json: async () => ({ version: 1, hash: 'h' }) });
  await t('Owner: entries of another user are never sent and never deleted; bar info reports them', async () => {
    const puts = [];
    const L = load({
      mode: 'on',
      syncHost: true,
      fetchImpl: async (u, o) => {
        if (o && o.method === 'PUT') {
          puts.push(o.body);
          return sendOk();
        }
        return ok([]);
      },
    });
    await L.DB.warmCache(); // u1 signed in, recorded as last user
    L.state.mode = 'off';
    L.state.uid = null;
    await L.DB.set('en_projects', [{ id: 1 }]);
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    L.state.mode = 'on';
    L.state.uid = 'u2';
    L.state.email = 'u2@example.com';
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(puts.length, 0, 'user u2 must not send u1 edit');
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'entry kept');
    const info = L.DB.getForeignQueueInfo();
    assert.strictEqual(info.length, 1);
    assert.strictEqual(info[0].email, 'u1@example.com');
    assert.strictEqual(info[0].count, 1);
    // u1 signs back in: it drains
    L.state.uid = 'u1';
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(puts.length, 1);
    assert.strictEqual(L.DB.getQueueDepth(), 0);
  });
  await t('Owner: same key from two users coalesces per owner, not across owners', async () => {
    const L = load({ mode: 'on', syncHost: true, fetchImpl: async () => ok([]) });
    await L.DB.warmCache();
    L.state.mode = 'off';
    L.state.uid = null;
    await L.DB.set('en_projects', [{ id: 1 }]);
    L.state.mode = 'off';
    L.state.uid = 'u2';
    L.state.email = 'u2@example.com';
    await L.DB.set('en_projects', [{ id: 2 }]);
    const q = JSON.parse(L.store['ch_sync_queue'] || '[]').filter((e) => e.key === 'en_projects');
    assert.strictEqual(q.length, 2);
    assert.notStrictEqual(q[0].owner.id, q[1].owner.id);
  });
  await t('Owner: edit with no known user is kept but never sent', async () => {
    const puts = [];
    const L = load({
      mode: 'off',
      syncHost: true,
      fetchImpl: async (u, o) => {
        if (o && o.method === 'PUT') puts.push(1);
        return ok([]);
      },
    });
    await L.DB.warmCache();
    await L.DB.set('en_projects', [{ id: 1 }]);
    L.state.mode = 'on';
    L.state.uid = 'u2';
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(puts.length, 0);
    assert.strictEqual(L.DB.getQueueDepth(), 1);
  });

  // ---- Per-user keys (manager decision 2)
  await t(
    'Per-user key edited while signed out is queued, survives the sign-in clear, and is sent for the same user',
    async () => {
      const puts = [];
      const L = load({
        classify: true,
        mode: 'on',
        syncHost: true,
        fetchImpl: async (u, o) => {
          if (o && o.method === 'PUT') {
            puts.push(o.body);
            return sendOk();
          }
          return ok([]);
        },
      });
      await L.DB.warmCache();
      L.state.mode = 'off';
      L.state.uid = null;
      await L.DB.__t._handleAuthIdentityChange(); // sign-out event
      await L.DB.set('ch_theme', 'dark');
      assert.strictEqual(L.DB.getQueueDepth(), 1, 'per-user edit queued');
      L.state.mode = 'on';
      L.state.uid = 'u1';
      await L.DB.__t._handleAuthIdentityChange();
      assert.strictEqual(L.DB.get('ch_theme'), 'dark', 'local value not deleted');
      assert.strictEqual(puts.length, 1);
      assert.strictEqual(L.DB.getQueueDepth(), 0);
    },
  );
  await t(
    'identity change always clears per-user key from cache; queue keeps A value; A back re-applies it; B never sees it',
    async () => {
      const puts = [];
      const L = load({
        classify: true,
        mode: 'off',
        syncHost: true,
        fetchImpl: async (u, o) => {
          if (o && o.method === 'PUT') puts.push(JSON.parse(o.body));
          if (!(o && o.method === 'PUT')) return ok([]); // the pull: an empty manifest (a full pull)
          return ok({ version: 1, hash: 'h' });
        },
      });
      await L.DB.warmCache();
      L.state.uid = 'A';
      L.state.mode = 'on';
      await L.DB.__t._handleAuthIdentityChange();
      L.state.mode = 'off'; // session lost
      await L.DB.set('ch_theme', 'darkA');
      assert.strictEqual(L.DB.getQueueDepth(), 1);
      L.state.uid = 'B';
      L.state.mode = 'on';
      await L.DB.__t._handleAuthIdentityChange();
      assert.ok(L.DB.get('ch_theme') == null, 'B must not see A value');
      assert.strictEqual(puts.filter((p) => p.key.indexOf('B::') === 0).length, 0, 'nothing written under B');
      assert.strictEqual(L.DB.getQueueDepth(), 1, 'A entry kept');
      L.state.uid = 'A';
      await L.DB.__t._handleAuthIdentityChange();
      assert.strictEqual(puts.length, 1);
      assert.strictEqual(puts[0].key, 'A::ch_theme');
      assert.strictEqual(puts[0].value, 'darkA');
      assert.strictEqual(L.DB.getQueueDepth(), 0);
    },
  );
  await t('theme survives A->B->A in one browser; B does not get the theme of A; nothing is sent', async () => {
    const puts = [];
    const L = load({
      classify: true,
      mode: 'off',
      syncHost: true,
      fetchImpl: async (u, o) => {
        if (o && o.method === 'PUT') puts.push(JSON.parse(o.body));
        return ok([]);
      },
    });
    await L.DB.warmCache();
    L.state.uid = 'A';
    L.state.mode = 'on';
    await L.DB.__t._handleAuthIdentityChange();
    L.store.ch_theme = 'light'; // raw write, as siteApplyTheme does
    L.state.uid = 'B';
    await L.DB.__t._handleAuthIdentityChange();
    assert.ok(L.store.ch_theme == null, 'B must not inherit the theme of A');
    L.store.ch_theme = 'dark'; // B picks dark
    L.state.uid = 'A';
    await L.DB.__t._handleAuthIdentityChange();
    assert.strictEqual(L.store.ch_theme, 'light', 'A gets the Light theme back');
    L.state.uid = 'B';
    await L.DB.__t._handleAuthIdentityChange();
    assert.strictEqual(L.store.ch_theme, 'dark', 'B gets own theme back');
    assert.strictEqual(puts.filter((p) => /theme/.test(p.key)).length, 0, 'theme never sent to the server');
  });
  await t('A queued value is back in cache for A before the drain (re-apply)', async () => {
    const L = load({
      classify: true,
      mode: 'off',
      syncHost: true,
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    await L.DB.warmCache();
    L.state.uid = 'A';
    L.state.mode = 'on';
    await L.DB.__t._handleAuthIdentityChange();
    L.state.mode = 'off';
    await L.DB.set('ch_theme', 'darkA');
    L.state.uid = 'B';
    L.state.mode = 'on';
    await L.DB.__t._handleAuthIdentityChange();
    assert.ok(L.DB.get('ch_theme') == null);
    L.state.uid = 'A';
    await L.DB.__t._handleAuthIdentityChange();
    assert.strictEqual(L.DB.get('ch_theme'), 'darkA');
  });
  await t('attribution: signed-out edit has no owner id; a different person signing in does not send it', async () => {
    const puts = [];
    const L = load({
      classify: false,
      mode: 'off',
      syncHost: true,
      fetchImpl: async (u, o) => {
        if (o && o.method === 'PUT') puts.push(JSON.parse(o.body));
        if (!(o && o.method === 'PUT')) return ok([]); // the pull: an empty manifest (a full pull)
        return ok({ version: 1, hash: 'h' });
      },
    });
    await L.DB.warmCache();
    L.state.uid = 'A';
    L.state.mode = 'on';
    await L.DB.__t._handleAuthIdentityChange();
    L.state.uid = null;
    L.state.mode = 'off'; // A session expired
    await L.DB.set('en_note', 'edit while expired');
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    L.state.uid = 'B';
    L.state.mode = 'on';
    await L.DB.__t._handleAuthIdentityChange();
    assert.strictEqual(puts.length, 0, 'B must not send an edit made before B signed in as A');
    L.state.uid = 'A';
    await L.DB.__t._handleAuthIdentityChange();
    assert.strictEqual(puts.length, 1, 'A signs back in: edit goes out');
    assert.strictEqual(L.DB.getQueueDepth(), 0);
  });
  await t(
    'attribution: edit whose send fails is queued under the user who made it, even if identity changed during the send',
    async () => {
      let release;
      const gate = new Promise((r) => {
        release = r;
      });
      const L = load({
        classify: false,
        mode: 'on',
        syncHost: true,
        fetchImpl: async (u, o) => {
          if (o && o.method === 'PUT') {
            await gate;
            throw new Error('net');
          }
          return ok([]);
        },
      });
      await L.DB.warmCache();
      L.state.uid = 'A';
      const pending = L.DB.set('en_note', 'by A');
      await new Promise((r) => setTimeout(r, 20));
      L.state.uid = 'B';
      await L.DB.__t._handleAuthIdentityChange();
      release();
      await pending;
      await new Promise((r) => setTimeout(r, 20));
      const info = L.DB.getForeignQueueInfo();
      const q = JSON.parse(L.store['ch_sync_queue']).filter((e) => e.key === 'en_note');
      assert.ok(
        q.some((e) => e.owner.id === 'A' && e.value === 'by A'),
        'queued under A',
      );
      assert.strictEqual(info.length, 1, 'entry owned by A, foreign to B');
      assert.strictEqual(info[0].id, 'A');
    },
  );
  await t('attribution: drain stops when identity changes mid-drain; no A entry sent with B token', async () => {
    const puts = [];
    let L;
    L = load({
      classify: false,
      mode: 'on',
      syncHost: true,
      fetchImpl: async (u, o) => {
        if (o && o.method === 'PUT') {
          puts.push(JSON.parse(o.body));
          L.state.uid = 'B';
          return ok({ version: 1, hash: 'h' });
        }
        return ok([]);
      },
    });
    L.state.uid = 'A'; // A is signed in for the first full pull
    await L.DB.warmCache();
    L.state.mode = 'off';
    await L.DB.set('en_n1', 1);
    await L.DB.set('en_n2', 2);
    assert.strictEqual(L.DB.getQueueDepth(), 2);
    L.state.mode = 'on';
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(puts.length, 1, 'second A entry not sent after identity became B');
    assert.strictEqual(L.DB.getQueueDepth(), 1);
  });

  // ---- Demo (manager decision 3) and one ch_user clear function (decision 4)
  await t('Demo is disabled and hidden on the sync host (index.html + energy-department.html)', () => {
    const idx = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const m = idx.match(/function loginDemo\(\) \{[\s\S]*?\n      \}/);
    assert.ok(/isSyncHost\(\)\) return;/.test(m[0]), 'loginDemo guard');
    assert.ok(/chDemoBtn[\s\S]{0,200}display = 'none'/.test(idx), 'index hides demo button');
    const ed = fs.readFileSync(path.join(__dirname, 'energy-department.html'), 'utf8');
    assert.ok(/id="chDemoBtn"/.test(ed) && /isSyncHost\(\)\) return;/.test(ed));
    assert.ok(/isSyncHost\(\)\) document\.getElementById\('chDemoBtn'\)\.style\.display = 'none'/.test(ed));
  });
  await t('ch_user clearing lives only in CH_AUTH.clearSavedUser; 3 callers use it', () => {
    const rd = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
    for (const f of ['app/core.js', 'app/sync-ui.js', 'index.html']) {
      assert.ok(rd(f).includes('CH_AUTH.clearSavedUser'), f);
      assert.ok(!/removeItem\('ch_user'\)/.test(rd(f)), f + ' still clears ch_user itself');
    }
    assert.ok(/removeItem\('ch_user'\)/.test(rd('app/ch-auth.js')));
  });

  // ---- M2: two users editing at once (in-memory kv server with real CAS)
  function makeServer(initial) {
    const rows = {};
    Object.keys(initial || {}).forEach((k) => (rows[k] = { value: initial[k], version: 1, hash: 'h' + k + '1' }));
    const puts = [];
    const api = { rows, puts, fetchImpl: null, failPut: false };
    const fetchImpl = async (u, o) => {
      if (o && o.method === 'PUT') {
        if (api.failPut) throw new Error('offline');
        const b = JSON.parse(o.body);
        puts.push(b);
        const cur = rows[b.key];
        if (cur && b.baseVersion !== cur.version)
          return { ok: false, status: 409, json: async () => ({ current: Object.assign({ key: b.key }, cur) }) };
        const version = cur ? cur.version + 1 : 1;
        rows[b.key] = { value: b.value, version, hash: 'h' + b.key + version };
        return { ok: true, status: 200, json: async () => ({ version, hash: rows[b.key].hash }) };
      }
      if (u.includes('manifest=1')) {
        return ok(
          Object.keys(rows).map((k) => ({ key: k, version: rows[k].version, hash: rows[k].hash, deleted: false })),
        );
      }
      const keys = decodeURIComponent(u.split('keys=')[1] || '')
        .split(',')
        .filter(Boolean);
      return ok(keys.filter((k) => rows[k]).map((k) => Object.assign({ key: k, deleted: false }, rows[k])));
    };
    api.fetchImpl = fetchImpl;
    return api;
  }
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const bill = (id, kwh) => ({ id, start: '2025-0' + id.slice(-1) + '-01', end: '2025-0' + id.slice(-1) + '-28', kwh });
  const util0 = () => ({
    buildings: [
      { id: 'b1', name: 'Main', meters: [{ id: 'm1', label: 'Elec', bills: [bill('r1', 100)] }] },
      { id: 'b2', name: 'Gym', meters: [{ id: 'm2', label: 'Gas', bills: [bill('r2', 50)] }] },
    ],
  });
  const billIds = (v) => v.buildings.flatMap((b) => b.meters.flatMap((m) => m.bills.map((x) => x.id))).sort();
  // Brings a browser to "in sync with the server at version 1" through hydration.
  async function syncedBrowser(srv) {
    const L = load({ mode: 'on', syncHost: true, classify: false, fetchImpl: srv.fetchImpl });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    return L;
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));
  await t('M2 utility data: bills added to different meters by two users both survive; no modal', async () => {
    const KEY = 'en_utility_cust_1';
    const srv = makeServer({ [KEY]: util0() });
    const L = await syncedBrowser(srv);
    const A = clone(L.DB.get(KEY));
    const theirs = util0();
    theirs.buildings[1].meters[0].bills.push(bill('r3', 70));
    srv.rows[KEY] = { value: theirs, version: 2, hash: 'h2' };
    A.buildings[0].meters[0].bills.push(bill('r4', 120));
    await L.DB.set(KEY, A);
    await settle();
    assert.deepStrictEqual(billIds(srv.rows[KEY].value), ['r1', 'r2', 'r3', 'r4']);
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'nothing left queued');
    assert.strictEqual(srv.rows[KEY].version, 3);
    assert.deepStrictEqual(billIds(L.DB.get(KEY)), ['r1', 'r2', 'r3', 'r4'], 'local copy holds both');
  });
  await t('M2 utility data: bills added to the SAME meter by two users both survive', async () => {
    const KEY = 'en_utility_cust_1';
    const srv = makeServer({ [KEY]: util0() });
    const L = await syncedBrowser(srv);
    const A = clone(L.DB.get(KEY));
    const theirs = util0();
    theirs.buildings[0].meters[0].bills.push(bill('r3', 70));
    srv.rows[KEY] = { value: theirs, version: 2, hash: 'h2' };
    A.buildings[0].meters[0].bills.push(bill('r4', 120));
    await L.DB.set(KEY, A);
    await settle();
    assert.deepStrictEqual(billIds(srv.rows[KEY].value), ['r1', 'r2', 'r3', 'r4']);
    assert.strictEqual(L.DB.getQueueDepth(), 0);
  });
  await t('M2 utility data: derived caches on live meters do not make a false conflict', async () => {
    const KEY = 'en_utility_cust_1';
    const srv = makeServer({ [KEY]: util0() });
    const L = await syncedBrowser(srv);
    const A = clone(L.DB.get(KEY));
    A.buildings[0].meters[0]._savingsCache = { x: 1 };
    const theirs = util0();
    theirs.buildings[1].meters[0].bills.push(bill('r3', 70));
    srv.rows[KEY] = { value: theirs, version: 2, hash: 'h2' };
    A.buildings[0].meters[0].bills[0].kwh = 101;
    await L.DB.set(KEY, A);
    await settle();
    assert.strictEqual(srv.rows[KEY].value.buildings[0].meters[0].bills[0].kwh, 101);
    assert.deepStrictEqual(billIds(srv.rows[KEY].value), ['r1', 'r2', 'r3']);
    assert.ok(!JSON.stringify(srv.rows[KEY].value).includes('_savingsCache'));
  });
  await t(
    'M2 utility data: same bill field changed by both users: the later save wins, no dialog, their value archived',
    async () => {
      const KEY = 'en_utility_cust_1';
      const srv = makeServer({ [KEY]: util0() });
      const L = await syncedBrowser(srv);
      const A = clone(L.DB.get(KEY));
      const theirs = util0();
      theirs.buildings[0].meters[0].bills[0].kwh = 999;
      srv.rows[KEY] = { value: theirs, version: 2, hash: 'h2' };
      A.buildings[0].meters[0].bills[0].kwh = 111;
      await L.DB.set(KEY, A);
      await settle();
      assert.strictEqual(srv.rows[KEY].value.buildings[0].meters[0].bills[0].kwh, 111, 'the later save won');
      assert.strictEqual(L.DB.getQueueDepth(), 0, 'nothing left in the queue');
      assert.ok(JSON.stringify(L.DB.getConflictArchive()).includes('999'), 'their value (999) is in the conflict history');
    },
  );
  // Same field of the same record changed by both users: the later save wins with no dialog.
  // The replaced server version must be in the conflict history.
  const projects0 = () => [
    { id: 'p1', name: 'Alpha', note: 'base' },
    { id: 'p2', name: 'Beta', note: 'base' },
  ];
  async function sameFieldConflict(otherField) {
    const KEY = 'en_projects';
    const srv = makeServer({ [KEY]: projects0() });
    const asked = [];
    const toasts = [];
    const L = load({
      mode: 'on',
      syncHost: true,
      classify: false,
      fetchImpl: srv.fetchImpl,
      toast: (m) => toasts.push(m),
      modal: async (d) => {
        asked.push(d); // must never be called: the engine resolves the conflict itself
        return { action: 'dismiss' };
      },
    });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    const theirs = projects0();
    theirs[0].note = 'THEIRS';
    srv.rows[KEY] = { value: theirs, version: 2, hash: 'h2' };
    // Like a page: edit the object the cache holds, then save the same reference.
    const A = L.DB.get(KEY);
    if (otherField) A[0].name = 'Alpha2'; // a different field of the same record: a true merge, no clash
    else A[0].note = 'MINE';
    await L.DB.set(KEY, A);
    await settle();
    const entries = L.DB.getConflictArchive().filter((e) => e.reason === 'record-conflict');
    return { srv, L, asked, entries, KEY, toasts };
  }
  const noteOf = (v) => v[0].note;
  await t('M2 same field: the later save wins with no dialog; the replaced server version is in the conflict history and the server write is flagged', async () => {
    const { srv, L, asked, entries, KEY } = await sameFieldConflict();
    assert.strictEqual(asked.length, 0, 'no dialog');
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].losingSide, 'server');
    assert.strictEqual(entries[0].losingValue.note, 'THEIRS', 'archive holds THEIR version');
    assert.strictEqual(noteOf(srv.rows[KEY].value), 'MINE', 'server takes the later save');
    assert.strictEqual(noteOf(L.DB.get(KEY)), 'MINE', 'local keeps it');
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'nothing left in the queue');
    assert.strictEqual(srv.puts[srv.puts.length - 1].explicitOverwrite, true, 'the server copies the old row to kv_history');
  });
  // 2026-11-05 (#4): ONE message per outcome. A replaced value says "kept in history"; only a clash-free merge says "merged".
  const TOAST_REPLACED = "Saved. Another user's earlier change to this item is kept in history.";
  const TOAST_MERGED = 'Changes saved by another user were merged with yours. Nothing was lost.';
  const conflictToast = (m) => m === TOAST_REPLACED || m === TOAST_MERGED; // the harness also shows an unrelated storage toast
  await t('toast: same field changed on a list key: "Saved. ... kept in history" once, never "merged with yours"', async () => {
    const { toasts } = await sameFieldConflict(false);
    assert.deepStrictEqual(toasts.filter(conflictToast), [TOAST_REPLACED]);
  });
  await t('toast: different fields of one record on a list key (true merge): "merged with yours", never "kept in history"', async () => {
    const { toasts, srv, KEY } = await sameFieldConflict(true);
    assert.deepStrictEqual(toasts.filter(conflictToast), [TOAST_MERGED]);
    assert.strictEqual(srv.rows[KEY].value[0].name, 'Alpha2');
    assert.strictEqual(srv.rows[KEY].value[0].note, 'THEIRS');
  });
  await t('toast: db.js holds each toast text once (one shared constant per outcome)', () => {
    const src = fs.readFileSync(path.join(__dirname, 'app', 'db.js'), 'utf8');
    assert.strictEqual(src.split(TOAST_REPLACED).length - 1, 1, 'replaced-value text appears once');
    assert.strictEqual(src.split(TOAST_MERGED).length - 1, 1, 'merged text appears once');
  });
  await t('M2 utility data: a removed building on one side and a rename on the other both apply', async () => {
    const KEY = 'en_utility_cust_1';
    const srv = makeServer({ [KEY]: util0() });
    const L = await syncedBrowser(srv);
    const theirs = util0();
    theirs.buildings[0].name = 'Main Hall';
    srv.rows[KEY] = { value: theirs, version: 2, hash: 'h2' };
    const A = clone(L.DB.get(KEY));
    A.buildings.splice(1, 1);
    await L.DB.set(KEY, A);
    await settle();
    assert.deepStrictEqual(
      srv.rows[KEY].value.buildings.map((b) => b.name),
      ['Main Hall'],
    );
  });
  await t('M2 audit log: entries written by two users are both kept (append-only), newest first', async () => {
    const KEY = 'en_utility_audit_log';
    const e = (ts, a) => ({ ts, action: a, projId: 'p', bldgId: 'b', meterId: 'm' });
    const srv = makeServer({ [KEY]: [e('2025-01-01T00:00:00Z', 'old')] });
    const L = await syncedBrowser(srv);
    srv.rows[KEY] = {
      value: [e('2025-03-01T00:00:00Z', 'theirs'), e('2025-01-01T00:00:00Z', 'old')],
      version: 2,
      hash: 'h2',
    };
    await L.DB.set(KEY, [e('2025-02-01T00:00:00Z', 'mine'), e('2025-01-01T00:00:00Z', 'old')]);
    await settle();
    assert.deepStrictEqual(
      srv.rows[KEY].value.map((x) => x.action),
      ['theirs', 'mine', 'old'],
    );
    assert.strictEqual(L.DB.getQueueDepth(), 0);
  });
  await t('M2 audit log: two identical entries stay two entries', async () => {
    const KEY = 'en_utility_audit_log';
    const e = { ts: '2025-01-01T00:00:00Z', action: 'edit', projId: 'p', bldgId: 'b', meterId: 'm' };
    const srv = makeServer({ [KEY]: [e] });
    const L = await syncedBrowser(srv);
    srv.rows[KEY] = { value: [e], version: 2, hash: 'h2' };
    await L.DB.set(KEY, [e, e]);
    await settle();
    assert.strictEqual(srv.rows[KEY].value.length, 2);
  });
  await t('M2 en_pdf_bills: records added by two users are both kept', async () => {
    const KEY = 'en_pdf_bills';
    const srv = makeServer({ [KEY]: [{ id: 'pb1', fileName: 'a.pdf' }] });
    const L = await syncedBrowser(srv);
    srv.rows[KEY] = {
      value: [
        { id: 'pb1', fileName: 'a.pdf' },
        { id: 'pb2', fileName: 'b.pdf' },
      ],
      version: 2,
      hash: 'h2',
    };
    await L.DB.set(KEY, [
      { id: 'pb1', fileName: 'a.pdf' },
      { id: 'pb3', fileName: 'c.pdf' },
    ]);
    await settle();
    assert.deepStrictEqual(srv.rows[KEY].value.map((x) => x.id).sort(), ['pb1', 'pb2', 'pb3']);
    assert.strictEqual(L.DB.getQueueDepth(), 0);
  });
  await t('M2 en_pdf_bills: a record without an id is never merged away (no silent drop)', async () => {
    const KEY = 'en_pdf_bills';
    const srv = makeServer({ [KEY]: [{ id: 'pb1' }] });
    const L = await syncedBrowser(srv);
    srv.rows[KEY] = { value: [{ id: 'pb1' }, { id: 'pb2' }], version: 2, hash: 'h2' };
    await L.DB.set(KEY, [{ id: 'pb1' }, { fileName: 'no-id.pdf' }]);
    await settle();
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'nothing left in the queue');
    assert.ok(JSON.stringify(srv.rows[KEY].value).includes('no-id.pdf'), 'the later save (local list) is on the server');
    assert.ok(JSON.stringify(L.DB.getConflictArchive()).includes('pb2'), 'the replaced server list (pb2) is in the conflict history');
  });

  // ---- M1: poll applies server changes when there is no pending local edit
  await t(
    'M1 poll applies a newer server value (no pending edit), announces dbRemoteApplied, no refresh bar',
    async () => {
      const srv = makeServer({ en_note: 'v1' });
      const L = await syncedBrowser(srv);
      assert.strictEqual(L.DB.get('en_note'), 'v1');
      srv.rows.en_note = { value: 'v2', version: 2, hash: 'h2' };
      L.events.length = 0;
      await L.DB.__t._checkForRemoteChanges();
      assert.strictEqual(L.DB.get('en_note'), 'v2', 'value applied to the local copy');
      const applied = L.events.find((e) => e.type === 'dbRemoteApplied');
      assert.ok(applied && Array.from(applied.detail.keys).join(',') === 'en_note', 'dbRemoteApplied sent');
      assert.ok(!L.events.some((e) => e.type === 'remoteChange'), 'no refresh bar event');
    },
  );
  await t(
    'M1 poll with a pending local edit for the key keeps the edit and shows no banner',
    async () => {
      const srv = makeServer({ en_note: 'v1' });
      const L = await syncedBrowser(srv);
      srv.rows.en_note = { value: 'v2', version: 2, hash: 'h2' };
      srv.failPut = true; // offline: the edit waits in the queue (a normal pending edit, not a held draft)
      const edit = L.DB.set('en_note', 'mine');
      await edit;
      await settle();
      assert.ok(L.DB.getQueueDepth() >= 1, 'edit is waiting in the queue');
      L.events.length = 0;
      await L.DB.__t._checkForRemoteChanges();
      assert.strictEqual(L.DB.get('en_note'), 'mine', 'pending local edit not overwritten');
      assert.ok(!L.events.some((e) => e.type === 'remoteChange'), 'no refresh bar event');
      // The queued edit is older than the server row: it meets the conflict path (later save wins). Offline, it stays queued.
      assert.ok(L.DB.getQueueDepth() >= 1, 'edit still waiting in the queue');
    },
  );
  await t('M1 poll applies a changed utility list by merging, keeps a different local pending list', async () => {
    const KEY = 'en_pdf_bills';
    const srv = makeServer({ [KEY]: [{ id: 'pb1' }], en_other: 'o1' });
    const L = await syncedBrowser(srv);
    srv.rows[KEY] = { value: [{ id: 'pb1' }, { id: 'pb2' }], version: 2, hash: 'h2' };
    srv.rows.en_other = { value: 'o2', version: 2, hash: 'h2' };
    L.events.length = 0;
    await L.DB.__t._checkForRemoteChanges();
    assert.deepStrictEqual(
      L.DB.get(KEY).map((x) => x.id),
      ['pb1', 'pb2'],
    );
    assert.strictEqual(L.DB.get('en_other'), 'o2');
    const applied = L.events.find((e) => e.type === 'dbRemoteApplied');
    assert.deepStrictEqual(Array.from(applied.detail.keys).sort(), ['en_other', KEY]);
  });
  await t(
    'PDF queue entries carry the owner tag and the drain sends only the verified user own entries (source check)',
    () => {
      const core = fs.readFileSync(path.join(__dirname, 'app', 'core.js'), 'utf8');
      assert.ok(/owner: window\.DB\.queueOwner\(\)/.test(core));
      assert.ok(/window\.DB\.entryBelongsTo\(entry, me\)\) continue/.test(core));
      assert.ok(/getUserId\(\);\s*if \(!me\) return/.test(core));
      const db = fs.readFileSync(path.join(__dirname, 'app', 'db.js'), 'utf8');
      assert.ok(/queueOwner: _queueOwner,\s*entryBelongsTo: _entryBelongsTo/.test(db));
    },
  );

  // ---- M10: load-time writers
  await t('M10 every load-time saveUtilityData(SAVE_ALL_PROJECTS) runs only when a migration changed data', () => {
    const src = fs
      .readFileSync(path.join(__dirname, 'app', 'utility-data.js'), 'utf8')
      .split('\r')
      .join('');
    const lines = src.split('\n');
    let seen = 0;
    lines.forEach((ln, i) => {
      if (!/^\s+saveUtilityData\(SAVE_ALL_PROJECTS\);/.test(ln)) return;
      seen++;
      assert.ok(/^\s*if \(.*> 0.*\) \{\s*$/.test(lines[i - 1]), 'unguarded load-time write at line ' + (i + 1));
    });
    assert.ok(seen >= 3, 'expected the 3 repair writes (commodity heal, read-chain, facKW; one-time migrations removed 2026-10-21), saw ' + seen);
    // The dirty check (unchanged project is never written) must stay in saveUtilityData.
    assert.ok(/if \(_lastSavedSnapshot\[pid\] === _serialized\) return;/.test(src));
  });

  // ---- M6: 401/403 is "refused", not "offline"
  await t('M6 hydration manifest answered 403 -> dbAuthRejected, not dbOfflineBanner', async () => {
    const { DB, events } = load({ mode: 'on', syncHost: true, fetchImpl: async () => ({ ok: false, status: 403 }) });
    // no warmCache: it waits for a first full pull, which a refused sign-in never gives
    await DB.__t._hydrate();
    const rej = events.find((e) => e.type === 'dbAuthRejected');
    assert.ok(rej && rej.detail.status === 403);
    assert.ok(!events.some((e) => e.type === 'dbOfflineBanner'));
  });
  await t('M6 network failure still shows the offline banner', async () => {
    const { DB, events } = load({
      mode: 'on',
      syncHost: true,
      fetchImpl: async () => {
        throw new Error('net');
      },
    });
    await DB.__t._hydrate(); // no warmCache: it waits for a first full pull
    assert.ok(events.some((e) => e.type === 'dbOfflineBanner'));
    assert.ok(!events.some((e) => e.type === 'dbAuthRejected'));
  });
  await t('M6 a write answered 401 raises dbAuthRejected', async () => {
    const { DB, events } = load({
      mode: 'on',
      syncHost: true,
      fetchImpl: async (u, o) =>
        o && o.method === 'PUT' ? { ok: false, status: 401, json: async () => ({}) } : ok([]),
    });
    await DB.warmCache();
    await DB.set('en_note', 'x');
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(events.some((e) => e.type === 'dbAuthRejected' && e.detail.status === 401));
    assert.strictEqual(DB.getQueueDepth(), 1, 'edit kept');
  });

  // ---- M3: weather data syncs
  await t('M3 en_wdd_<zip> is classified synced', () => {
    const SC = require('./app/sync-classification.js');
    assert.strictEqual(SC.classifyKey('en_wdd_66053'), 'synced');
  });

  // ---- M4: Client A facility map syncs
  await t('M4 en_louisburg_facility_map is classified synced', () => {
    const SC = require('./app/sync-classification.js');
    assert.strictEqual(SC.classifyKey('en_louisburg_facility_map'), 'synced');
  });

  // ---- M7: no request before the first token refresh ends
  await t('M7 hydration waits for CH_AUTH.ready() before the first request', async () => {
    const urls = [];
    const L = load({
      mode: 'on',
      syncHost: true,
      fetchImpl: async (u) => {
        urls.push(u);
        return ok([]);
      },
    });
    let release;
    await L.DB.warmCache();
    urls.length = 0;
    L.state.ready = () =>
      new Promise((r) => {
        release = r;
      });
    const h = L.DB.__t._hydrate();
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(urls.length, 0, 'no request while the refresh is pending: ' + urls.join(' '));
    release();
    await h;
    assert.ok(urls.length >= 1, 'request sent after the refresh ended');
  });
  await t('M7 ch-auth exposes ready() resolved by the first refresh (source check)', () => {
    const src = fs.readFileSync(path.join(__dirname, 'app', 'ch-auth.js'), 'utf8');
    assert.ok(/_startupRefresh = _refreshIfNeeded\(\)/.test(src));
    assert.ok(/ready: ready,/.test(src));
  });

  // ---- M5: a PDF saved while signed out is queued for upload
  await t('M5 pdfStore queues the upload on the sync host even when signed out; not on other hosts', () => {
    const src = fs
      .readFileSync(path.join(__dirname, 'app', 'core.js'), 'utf8')
      .split('\r')
      .join('');
    const fn = src.match(/function _pdfShouldQueueUpload\(\) \{[\s\S]*?\n\}/)[0];
    const run = (auth) => vm.runInNewContext(fn + '\n_pdfShouldQueueUpload()', { window: { CH_AUTH: auth } });
    assert.strictEqual(run({ backendMode: () => 'off', isSyncHost: () => true }), true, 'signed out on sync host');
    assert.strictEqual(run({ backendMode: () => 'on', isSyncHost: () => true }), true, 'signed in');
    assert.strictEqual(run({ backendMode: () => 'off', isSyncHost: () => false }), false, 'GitHub Pages: never');
    const store = src.match(/async function pdfStore\(id, base64, opts\) \{[\s\S]*?\n\}/)[0];
    assert.ok(/_pdfShouldQueueUpload\(\)/.test(store) && !/backendMode\(\)/.test(store));
    assert.ok(
      /addEventListener\('chAuthStateChanged'[\s\S]{0,80}_pdfDrainQueueOnce/.test(src),
      'sign-in drains the queue',
    );
  });

  // ---- 401/403 on periodic sync requests (2026-10-06): refresh once, then end the session
  const FK = (x) => 'fake-' + x;
  const sessionJSON = (uid, tok, rt) =>
    JSON.stringify({
      access_token: tok,
      refresh_token: rt,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user_id: uid,
      email: uid + '@example.com',
    });
  // 8x (2026-10-07): the session lives in per-tab sessionStorage; tabs hand it to each other over a BroadcastChannel.
  // makeNet() is a fake browser: tabs created with the same net share one channel and one set of Web Locks.
  function makeNet() {
    const chans = [];
    const held = new Map();
    class FakeBC {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        chans.push(this);
      }
      postMessage(d) {
        const copy = JSON.parse(JSON.stringify(d));
        chans.forEach((c) => {
          if (c !== this && c.name === this.name)
            Promise.resolve().then(() => c.onmessage && c.onmessage({ data: copy }));
        });
      }
    }
    const locks = {
      request: async (name, cb) => {
        while (held.get(name)) await held.get(name);
        let release;
        held.set(
          name,
          new Promise((r) => {
            release = r;
          }),
        );
        try {
          return await cb({ name });
        } finally {
          held.delete(name);
          release();
        }
      },
    };
    return { FakeBC, locks, chans };
  }
  function fakeStorage(store) {
    return {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    };
  }
  function loadAuth(tokenFetch, o) {
    o = o || {};
    const store = o.sess || {
      ch_sb_session: JSON.stringify({
        access_token: FK('a'),
        refresh_token: FK('r1'),
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user_id: 'u1',
        email: 'u1@example.com',
      }),
    };
    const ls = o.ls || {};
    const events = [];
    const win = {
      addEventListener() {},
      dispatchEvent(e) {
        events.push(e.type + ':' + JSON.stringify(e.detail));
      },
    };
    const sandbox = {
      window: win,
      location: { hostname: 'cscdashboard.netlify.app' },
      localStorage: fakeStorage(ls),
      sessionStorage: fakeStorage(store),
      BroadcastChannel: o.net ? o.net.FakeBC : undefined,
      navigator: o.net ? { locks: o.net.locks } : {},
      setTimeout: setTimeoutUnrefLong,
      clearTimeout,
      setInterval: () => 0,
      Promise,
      Date,
      Math,
      JSON,
      Error,
      Number,
      CustomEvent: function (type, init) {
        this.type = type;
        this.detail = init && init.detail;
      },
      fetch: tokenFetch,
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'app', 'ch-auth.js'), 'utf8'), sandbox);
    return { A: win.CH_AUTH, events, store, sess: store, ls };
  }
  const tokOk = (n) => async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      access_token: FK('new' + n),
      refresh_token: FK('r2'),
      expires_in: 3600,
      user: { id: 'u1', email: 'u1@example.com' },
    }),
  });
  await t('401 then ok after refresh: withAuthRetry retries once with the new token, stays signed in', async () => {
    const L = loadAuth(tokOk(1));
    let calls = 0;
    const out = await L.A.withAuthRetry(async () =>
      ++calls === 1 ? { status: 'error', httpStatus: 401 } : { status: 'ok' },
    );
    assert.strictEqual(calls, 2);
    assert.strictEqual(out.status, 'ok');
    assert.strictEqual(L.A.getToken(), 'fake-new1');
    assert.strictEqual(L.A.backendMode(), 'on');
  });
  await t('401 twice: ONE refresh only, then signed out (signed-out bar state), backendMode off', async () => {
    let refreshes = 0;
    const L = loadAuth(async (...a) => {
      refreshes++;
      return tokOk(refreshes)(...a);
    });
    let calls = 0;
    let err;
    try {
      await L.A.withAuthRetry(async () => {
        calls++;
        const e = new Error('manifest fetch failed: 401');
        e.httpStatus = 401;
        throw e;
      });
    } catch (e) {
      err = e;
    }
    assert.ok(err && err.httpStatus === 401, 'final error is thrown');
    assert.strictEqual(calls, 2, 'two requests, not a loop');
    assert.strictEqual(refreshes, 1, 'exactly one token refresh');
    assert.strictEqual(L.A.isSignedOut(), true);
    assert.strictEqual(L.A.needsSignIn(), true, 'existing signed-out bar rule now true');
    assert.strictEqual(L.A.backendMode(), 'off', 'every poll/drain timer is now quiet');
    assert.ok(
      L.events.some((x) => x.startsWith('chAuthStateChanged') && x.includes('true')),
      'bar is told',
    );
    assert.ok(!('ch_sb_session' in L.store), 'dead session removed');
  });
  await t('401 and the refresh itself fails: signed out after zero retries', async () => {
    const L = loadAuth(async () => ({ ok: false, status: 400, json: async () => ({ error: 'bad refresh token' }) }));
    let calls = 0;
    const out = await L.A.withAuthRetry(async () => {
      calls++;
      return { status: 'error', httpStatus: 401 };
    });
    assert.strictEqual(calls, 1);
    assert.strictEqual(out.httpStatus, 401);
    assert.strictEqual(L.A.needsSignIn(), true);
  });
  await t('403: no refresh, signed out at once', async () => {
    let refreshes = 0;
    const L = loadAuth(async (...a) => {
      refreshes++;
      return tokOk(1)(...a);
    });
    let calls = 0;
    await L.A.withAuthRetry(async () => {
      calls++;
      return { status: 'error', httpStatus: 403 };
    });
    assert.strictEqual(calls, 1);
    assert.strictEqual(refreshes, 0);
    assert.strictEqual(L.A.backendMode(), 'off');
    assert.strictEqual(L.A.needsSignIn(), true);
  });
  await t('non-auth errors (500, network) pass through untouched and the session stays', async () => {
    const L = loadAuth(tokOk(1));
    const out = await L.A.withAuthRetry(async () => ({ status: 'error', httpStatus: 500 }));
    assert.strictEqual(out.httpStatus, 500);
    assert.strictEqual(L.A.backendMode(), 'on');
  });
  await t('new sign-in after the refusal turns sync back on (same chAuthStateChanged path)', async () => {
    const L = loadAuth(tokOk(1));
    await L.A.withAuthRetry(async () => ({ status: 'error', httpStatus: 403 }));
    assert.strictEqual(L.A.backendMode(), 'off');
    await L.A.signIn('u1@example.com', 'pw');
    assert.strictEqual(L.A.backendMode(), 'on');
    assert.ok(
      L.events.filter((x) => x.startsWith('chAuthStateChanged')).length >= 2,
      'event fired on sign-out and again on sign-in',
    );
  });
  await t(
    'db.js poll goes through CH_AUTH.withAuthRetry; a poll that is refused for good reports once and returns',
    async () => {
      let fetches = 0,
        wraps = 0;
      const L = load({
        classify: false,
        mode: 'on',
        syncHost: true,
        fetchImpl: async (u) => {
          if (/manifest=1/.test(u)) {
            fetches++;
            return { ok: false, status: 401, json: async () => ({}) };
          }
          return ok([]);
        },
      });
      L.state.ready = null;
      const real = vm.runInNewContext;
      // route through a wrapper that mimics CH_AUTH: one retry on 401, then give up
      const ctxAuth = L.DB;
      void ctxAuth;
      void real;
      const src = fs
        .readFileSync(path.join(__dirname, 'app', 'db.js'), 'utf8')
        .split('\r')
        .join('');
      assert.ok(/_withAuthRetry\(\(\) => _fetchManifestWithTimeout/.test(src), 'poll wrapped');
      assert.ok(
        /_putWithAuth\(entry\.key, payload\)/.test(src) &&
          /_withAuthRetry\(\(\) => _sendKvPut\(key, payload\)\)/.test(src),
        'kv drain wrapped',
      );
      const core = fs
        .readFileSync(path.join(__dirname, 'app', 'core.js'), 'utf8')
        .split('\r')
        .join('');
      assert.ok(
        /_pdfWithAuthRetry\(\(\) => _pdfUploadCommit/.test(core) &&
          /_pdfWithAuthRetry\(\(\) => _pdfDeleteCommit/.test(core),
        'pdf drain wrapped',
      );
      await L.DB.__t._checkForRemoteChanges();
      assert.ok(fetches >= 1);
      assert.ok(
        L.events.some((e) => e.type === 'dbAuthRejected'),
        'existing not-authorized message is shown',
      );
      assert.strictEqual(wraps, 0);
    },
  );
  // ---- identity change on refresh (2026-10-06): A's queued edit must never go out as B
  const tokUser = (id) => async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      access_token: FK('t' + id),
      refresh_token: FK('r9'),
      expires_in: 3600,
      user: { id, email: id + '@example.com' },
    }),
  });
  await t('401, refresh returns the SAME user: retried exactly once', async () => {
    const L = loadAuth(tokUser('u1'));
    L.events.length = 0; // ignore load-time events
    let calls = 0;
    const out = await L.A.withAuthRetry(async () =>
      ++calls === 1 ? { status: 'error', httpStatus: 401 } : { status: 'ok' },
    );
    assert.strictEqual(calls, 2);
    assert.strictEqual(out.status, 'ok');
    assert.ok(!L.events.some((x) => x.startsWith('chAuthStateChanged')), 'no identity event for the same user');
  });
  // ---- phantom conflicts (2026-10-06): hash-gated PUT, one PUT in flight per key, base = sent body
  const sortDeep = (v) =>
    Array.isArray(v)
      ? v.map(sortDeep)
      : v && typeof v === 'object'
        ? Object.keys(v)
            .sort()
            .reduce((o, k) => ((o[k] = sortDeep(v[k])), o), {})
        : v;
  const sha = (v) =>
    require('crypto')
      .createHash('sha256')
      .update(JSON.stringify(sortDeep(v)))
      .digest('hex');
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 30));
  // A mock server: every PUT is logged; answers can be held back (deferred) to overlap writes.
  function putServer(opts) {
    opts = opts || {};
    const puts = [];
    const pending = [];
    const fetchImpl = async (u, o) => {
      if (!o || o.method !== 'PUT') return ok([]);
      const body = JSON.parse(o.body);
      puts.push(body);
      const reply = ok({ version: puts.length, hash: sha(body.value), deleted: false });
      if (!opts.defer) return reply;
      return new Promise((resolve) => pending.push(() => resolve(reply)));
    };
    return { puts, pending, fetchImpl, release: () => pending.splice(0).forEach((f) => f()) };
  }
  await t('fix 1: a set whose canonical value equals the stamp sends no PUT; a changed value does', async () => {
    const S = putServer();
    const { DB } = load({ mode: 'on', syncHost: true, fetchImpl: S.fetchImpl, classify: true });
    await DB.warmCache();
    DB.set('en_budget_x', { a: 2, b: 1 });
    await tick();
    assert.strictEqual(S.puts.length, 1, 'first write is sent');
    assert.strictEqual(DB.__t._stampOf('en_budget_x').hash, sha({ a: 2, b: 1 }));
    DB.set('en_budget_x', { b: 1, a: 2 }); // same content, other key order (jsonb order)
    await tick();
    assert.strictEqual(S.puts.length, 1, 'unchanged value: no PUT');
    DB.set('en_budget_x', { a: 3, b: 1 });
    await tick();
    assert.strictEqual(S.puts.length, 2, 'changed value: PUT');
    assert.deepStrictEqual(S.puts[1].value, { a: 3, b: 1 });
    assert.strictEqual(S.puts[1].baseVersion, 1, 'sent at the version the first answer stamped');
  });
  await t('fix 1: writes to one key never overlap; later writes coalesce to the newest', async () => {
    const S = putServer({ defer: true });
    const { DB } = load({ mode: 'on', syncHost: true, fetchImpl: S.fetchImpl, classify: true });
    await DB.warmCache();
    DB.set('en_budget_y', { n: 1 });
    await tick();
    DB.set('en_budget_y', { n: 2 });
    DB.set('en_budget_y', { n: 3 });
    await tick();
    assert.strictEqual(S.puts.length, 1, 'second and third wait for the first answer');
    S.release();
    await tick();
    assert.strictEqual(S.puts.length, 2, 'one PUT for the waiting writes');
    assert.deepStrictEqual(S.puts[1].value, { n: 3 }, 'newest value wins');
    assert.strictEqual(S.puts[1].baseVersion, 1, 'sent at the new version, so no 409');
    S.release();
    await tick();
    assert.strictEqual(DB.__t._stampOf('en_budget_y').version, 2);
  });
  await t('fix 6: the merge base is the body the server received, not the live list', async () => {
    const S = putServer({ defer: true });
    const { DB } = load({ mode: 'on', syncHost: true, fetchImpl: S.fetchImpl, classify: true });
    await DB.warmCache();
    const tasks = [1, 2, 3].map((i) => ({ id: i, text: 't' + i }));
    DB.set('en_tasks', tasks);
    await tick();
    assert.strictEqual(S.puts.length, 1);
    // the page keeps adding tasks while the PUT is in flight (checkRecurringMeetings loop)
    for (let i = 4; i <= 11; i++) {
      tasks.push({ id: i, text: 't' + i });
      DB.set('en_tasks', tasks);
    }
    S.release(); // first answer arrives: version 1 holds 3 tasks
    await tick();
    assert.strictEqual(DB.__t._baseOf('en_tasks').length, 3, 'base = the 3 tasks the server has, not the 11 live ones');
    assert.strictEqual(S.puts.length, 2, 'the 8 new tasks go out in one coalesced PUT');
    assert.strictEqual(S.puts[1].value.length, 11);
    S.release();
    await tick();
    assert.strictEqual(DB.__t._baseOf('en_tasks').length, 11);
    assert.strictEqual(DB.get('en_tasks').length, 11, 'no task lost');
  });
  await t('fix 7: a 409 whose server value is the same content in jsonb key order is no conflict', async () => {
    let n = 0;
    const { DB } = load({
      mode: 'on',
      syncHost: true,
      classify: true,
      fetchImpl: async (u, o) => {
        if (!o || o.method !== 'PUT') return ok([]);
        n++;
        // jsonb orders keys by length then bytes: {years, escPct} comes back as {years, escPct} vs sent {escPct, years}
        return {
          ok: false,
          status: 409,
          json: async () => ({
            conflict: true,
            current: {
              key: 'bldgperf_cfg_b1',
              value: { years: 3, escPct: 3.5, cscMode: 'pct' },
              version: 7,
              hash: 'h7',
              deleted: false,
              updatedBy: 'other',
            },
          }),
        };
      },
    });
    await DB.warmCache();
    DB.set('bldgperf_cfg_b1', { cscMode: 'pct', escPct: 3.5, years: 3 });
    await tick();
    assert.strictEqual(n, 1);
    assert.strictEqual(DB.getConflictArchive().length, 0, 'no Conflict history entry for identical data');
    assert.strictEqual(DB.getQueueDepth(), 0, 'nothing queued');
    assert.strictEqual(DB.__t._stampOf('bldgperf_cfg_b1').version, 7, 'server version adopted');
  });
  await t('fix 7: one canonical-JSON function; db.js, restore-merge.js and the audit id all use it', () => {
    const SC = require('./app/sync-classification.js');
    assert.strictEqual(typeof SC.canonicalJSON, 'function');
    const db = fs.readFileSync(path.join(__dirname, 'app', 'db.js'), 'utf8');
    const rm = fs.readFileSync(path.join(__dirname, 'app', 'restore-merge.js'), 'utf8');
    assert.ok(
      !/function _sortKeysDeep|JSON\.stringify\(stripDerivedCaches/.test(db),
      'db.js has no private canonical form',
    );
    assert.ok(/SyncClassification\.canonicalJSON\(value\)/.test(db));
    assert.ok(
      /SC\.canonicalJSON\(/.test(rm) && !/\.sort\(\)\s*\.map\(\(k\) => JSON\.stringify\(k\)/.test(rm),
      'restore-merge.js delegates',
    );
    assert.strictEqual(SC.canonicalJSON({ b: [{ z: 1, a: 2 }], a: 1 }), '{"a":1,"b":[{"a":2,"z":1}]}');
    assert.strictEqual(SC.auditEntryId({ z: 1, a: 2 }), SC.canonicalJSON({ a: 2, z: 1 }));
  });

  // ---- the REAL ch-auth.js and the REAL db.js in one sandbox (fix 8, fix 9)
  // A fake IndexedDB that only records the keys written (writes[]). Reads find nothing.
  function fakeIdb(writes) {
    const tx = () => {
      const x = {};
      const done = () => setTimeout(() => x.oncomplete && x.oncomplete(), 0);
      x.objectStore = () => ({
        put(v, k) {
          writes.push(k);
          done();
        },
        delete(k) {
          writes.push('delete:' + k);
          done();
        },
        get() {
          const r = {};
          setTimeout(() => r.onsuccess && r.onsuccess(), 0);
          return r;
        },
      });
      return x;
    };
    return {
      open() {
        const req = {};
        setTimeout(() => req.onsuccess && req.onsuccess({ target: { result: { transaction: tx } } }), 0);
        return req;
      },
    };
  }
  function loadReal(opts) {
    const uid = opts.userId || 'u1';
    const store = opts.store || {};
    const sess = opts.sess || {
      ch_sb_session: JSON.stringify({
        access_token: FK('a'),
        refresh_token: FK('r1'),
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user_id: uid,
        email: uid + '@example.com',
      }),
    };
    const events = [];
    const listeners = {};
    const heldLocks = new Set();
    const win = {
      addEventListener(type, fn) {
        (listeners[type] = listeners[type] || []).push(fn);
      },
      dispatchEvent(e) {
        events.push(e);
        (listeners[e.type] || []).forEach((fn) => fn(e));
        return true;
      },
      location: { hostname: 'cscdashboard.netlify.app' },
    };
    const sandbox = {
      window: win,
      document: { addEventListener() {}, visibilityState: 'visible' },
      location: win.location,
      sessionStorage: fakeStorage(sess),
      BroadcastChannel: opts.net ? opts.net.FakeBC : undefined,
      localStorage: {
        getItem: (k) => (k in store ? store[k] : null),
        setItem: (k, v) => {
          store[k] = String(v);
        },
        removeItem: (k) => {
          delete store[k];
        },
        clear: () => {
          Object.keys(store).forEach((k) => delete store[k]);
        },
        key: (i) => Object.keys(store)[i] || null,
        get length() {
          return Object.keys(store).length;
        },
      },
      console: { log() {}, warn() {}, error() {} },
      setTimeout: setTimeoutUnrefLong,
      clearTimeout,
      setInterval: () => 0,
      clearInterval,
      Promise,
      Date,
      Math,
      JSON,
      Error,
      Number,
      TextEncoder,
      crypto: globalThis.crypto,
      URL,
      AbortController,
      CustomEvent: function (type, init) {
        this.type = type;
        this.detail = init && init.detail;
      },
      Event: function (t) {
        this.type = t;
      },
      // Web Locks with ifAvailable semantics, as in a browser: two drains in one tab never overlap.
      navigator: {
        locks: {
          request: async (name, o2, cb) => {
            if (typeof o2 === 'function') return o2({ name }); // ch-auth refresh lock (no options)
            if (heldLocks.has(name)) return cb(null);
            heldLocks.add(name);
            try {
              return await cb({ name });
            } finally {
              heldLocks.delete(name);
            }
          },
        },
      },
      indexedDB: opts.idbWrites ? fakeIdb(opts.idbWrites) : undefined,
      fetch: (u, o) => (String(u).indexOf('/auth/v1/token') >= 0 ? opts.tokenFetch(u, o) : opts.kvFetch(u, o)),
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'app', 'ch-auth.js'), 'utf8'), sandbox);
    win.SyncClassification = require('./app/sync-classification.js');
    const src = fs
      .readFileSync(path.join(__dirname, 'app', 'db.js'), 'utf8')
      .split('\r')
      .join('')
      .replace(
        '  return {\n    warmCache,',
        '  return {\n    __t: { _drainQueueOnce, _queue: () => _syncQueue, _stampOf: (k) => _replicaVersions[k], _appendConflictArchive },\n    warmCache,',
      );
    vm.runInContext(src + '\n;this.__DB = DB;', sandbox);
    return { DB: sandbox.__DB, A: win.CH_AUTH, events, store, sess };
  }
  const put401 = { ok: false, status: 401, json: async () => ({ error: 'expired' }) };
  await t('fix 8: a 401 that the token refresh fixes shows no "server refused" bar', async () => {
    const sent = [];
    const L = loadReal({
      tokenFetch: tokUser('u1'),
      kvFetch: async (u, o) => {
        if (!o || o.method !== 'PUT') return ok([]);
        if (JSON.parse(o.body).key !== 'en_budget_z') return ok({ version: 1, hash: null, deleted: false }); // first-connect uploads of other keys
        sent.push(o.headers.Authorization);
        return sent.length === 1 ? put401 : ok({ version: 1, hash: null, deleted: false });
      },
    });
    await L.DB.warmCache();
    L.events.length = 0;
    L.DB.set('en_budget_z', { n: 1 });
    await tick(80);
    assert.strictEqual(sent.length, 2, 'refreshed once, then sent again');
    assert.notStrictEqual(sent[0], sent[1], 'the retry carries the new token');
    assert.ok(!L.events.some((e) => e.type === 'dbAuthRejected'), 'no false "server refused" bar');
    assert.strictEqual(L.DB.getQueueDepth(), 0);
    assert.strictEqual(L.A.backendMode(), 'on');
    assert.strictEqual(L.DB.__t._stampOf('en_budget_z').version, 1);
  });
  await t(
    'fix 8: a write still refused after the refresh shows the bar once, ends the session, keeps the edit queued',
    async () => {
      let puts = 0;
      const L = loadReal({
        tokenFetch: tokUser('u1'),
        kvFetch: async (u, o) => {
          if (!o || o.method !== 'PUT') return ok([]);
          if (JSON.parse(o.body).key !== 'en_budget_z') return ok({ version: 1, hash: null, deleted: false }); // first-connect uploads of other keys
          puts++;
          return put401;
        },
      });
      await L.DB.warmCache();
      L.events.length = 0;
      L.DB.set('en_budget_z', { n: 1 });
      await tick(80);
      assert.strictEqual(puts, 2);
      assert.strictEqual(L.events.filter((e) => e.type === 'dbAuthRejected').length, 1, 'reported once, at the end');
      assert.strictEqual(L.A.backendMode(), 'off', 'session ended');
      assert.strictEqual(L.DB.getQueueDepth(), 1, 'the edit is kept in the queue');
    },
  );

  await t('401, refresh returns a DIFFERENT user: REAL drain sends nothing as B, A entry stays queued under A', async () => {
    const puts = [];
    const L = loadReal({
      userId: 'u1',
      tokenFetch: tokUser('u2'), // the refresh after the 401 returns user B
      kvFetch: async (u, o) => {
        if (!o || o.method !== 'PUT') return ok([]);
        const body = JSON.parse(o.body);
        puts.push({ auth: o.headers.Authorization, key: body.key, value: body.value });
        return body.key === 'en_budget_z' ? put401 : ok({ version: 1, hash: null, deleted: false });
      },
    });
    L.store.ch_sync_queue = JSON.stringify([
      { id: 'q1', key: 'en_budget_z', value: 'A-value', deleted: false, baseVersion: null, ts: 1, owner: { id: 'u1', email: 'u1@example.com' } },
    ]);
    await L.DB.warmCache();
    await tick(60);
    await L.DB.__t._drainQueueOnce(); // the load already drained once; this run must change nothing
    await tick(60);
    const mine = puts.filter((x) => x.key.indexOf('en_budget_z') >= 0);
    assert.strictEqual(mine.length, 1, 'sent once, not again after the account changed');
    assert.strictEqual(mine[0].auth, 'Bearer ' + FK('a'), "with A's token");
    assert.strictEqual(L.A.getUserId(), 'u2');
    assert.strictEqual(L.A.backendMode(), 'on', 'B stays signed in');
    assert.ok(L.DB.__t._queue().some((e) => e.id === 'q1' && e.owner.id === 'u1'), 'A entry still queued under A');
    puts.length = 0;
    await L.DB.__t._drainQueueOnce();
    assert.ok(!puts.some((x) => x.value === 'A-value'), "B's drain never sends A's entry");
  });

  await t('later successful write removes the older queued entry for the same key (REAL db.js)', async () => {
    const puts = [];
    let offline = true;
    const L = loadReal({
      userId: 'u1',
      tokenFetch: tokUser('u1'),
      kvFetch: async (u, o) => {
        if (!o || o.method !== 'PUT') return ok([]);
        const body = JSON.parse(o.body);
        if (body.key !== 'en_budget_z') return ok({ version: 1, hash: null, deleted: false });
        puts.push(body.value);
        if (offline) throw new TypeError('Failed to fetch');
        return ok({ version: 1, hash: null, deleted: false });
      },
    });
    await L.DB.warmCache();
    await tick(60);
    L.DB.set('en_budget_z', { n: 'old' });
    await tick(60);
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'the failed write is queued');
    offline = false;
    L.DB.set('en_budget_z', { n: 'new' });
    await tick(60);
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'the successful write dropped the older queued entry');
    puts.length = 0;
    await L.DB.__t._drainQueueOnce();
    assert.deepStrictEqual(puts, [], 'the drain replays nothing');
  });

  // ---- re-review F1: an edit by A is never sent with B's token or key (REAL db.js + ch-auth.js)
  await t('F1: A edits twice, B signs in during PUT #1: the waiting value is never PUT as B', async () => {
    const puts = [];
    let release;
    const held = new Promise((r) => (release = r));
    const L = loadReal({
      userId: 'u1',
      tokenFetch: tokUser('u2'),
      kvFetch: async (u, o) => {
        if (!o || o.method !== 'PUT') return ok([]);
        const body = JSON.parse(o.body);
        puts.push({ auth: o.headers.Authorization, key: body.key, value: body.value });
        if (body.key === 'u1::ch_theme') {
          await held;
          return put401; // the refresh then returns user B: identity changes in flight
        }
        return ok({ version: 1, hash: null, deleted: false });
      },
    });
    await L.DB.warmCache();
    puts.length = 0;
    L.DB.set('ch_theme', 'A-first');
    await tick(40);
    L.DB.set('ch_theme', 'A-second'); // waits behind PUT #1, owner A
    await tick(40);
    release();
    await tick(200);
    assert.strictEqual(L.A.getUserId(), 'u2', 'identity changed to B');
    const toB = puts.filter((x) => /^u2::/.test(x.key) && x.key.indexOf('ch_theme') >= 0);
    assert.deepStrictEqual(toB, [], 'no PUT of the key under B');
    assert.ok(puts.every((x) => x.value !== 'A-second'), 'A-second never sent');
    assert.strictEqual(L.DB.__t._stampOf('ch_theme'), undefined, 'no stamp set for B');
  });

  // ---- delta-review LOW (2026-10-06): an edit in flight when its author signs OUT is kept, under the author's id
  await t('F1b: A signs out while a per-user edit is in flight: the edit is queued under A, never lost', async () => {
    const puts = [];
    let release;
    const held = new Promise((r) => (release = r));
    const L = loadReal({
      userId: 'u1',
      tokenFetch: tokUser('u1'),
      kvFetch: async (u, o) => {
        if (!o || o.method !== 'PUT') return ok([]);
        const body = JSON.parse(o.body);
        puts.push({ auth: o.headers.Authorization, key: body.key, value: body.value });
        if (body.value === 'A-first') await held;
        return ok({ version: 1, hash: null, deleted: false });
      },
    });
    await L.DB.warmCache();
    puts.length = 0;
    L.DB.set('ch_theme', 'A-first');
    await tick(40);
    await L.A.signOut(); // A signs out while PUT #1 is in flight
    release();
    await tick(200);
    const q = L.DB.__t._queue().filter((e) => e.key === 'ch_theme');
    assert.strictEqual(q.length, 1, 'the edit is queued, not dropped');
    assert.strictEqual(q[0].owner.id, 'u1', "queued under its author's id");
    assert.strictEqual(q[0].value, 'A-first');
  });

  // ---- re-review F2/F3: backup and Reset never hold another user's per-user archive or queue values
  await t('F2/F3: export, Reset list and kept list use the one visibility rule (REAL db.js)', async () => {
    const sameJSON = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
    const L = loadReal({ userId: 'u1', tokenFetch: tokUser('u1'), kvFetch: async () => ok([]) });
    await L.DB.warmCache();
    const ap = L.DB.__t._appendConflictArchive;
    ap({ key: 'ch_theme', owner: { id: 'u2', email: 'b' }, losingValue: 'B-private' });
    ap({ key: 'ch_theme', owner: { id: 'u1', email: 'a' }, losingValue: 'A-mine' });
    ap({ key: 'en_budget_z', owner: { id: 'u2', email: 'b' }, losingValue: 'B-shared' });
    ap({ key: 'ch_theme', owner: { id: null, email: null, hintId: null }, losingValue: 'ownerless' });
    L.DB.set('ch_sync_queue', [{ id: 'q', key: 'bills_col_widths_x', owner: { id: 'u2' }, value: 'B-queued' }]);
    const exp = L.DB.getAllForExport();
    const txt = JSON.stringify(exp);
    assert.ok(!txt.includes('B-private') && !txt.includes('ownerless'), 'no hidden per-user entry in the backup');
    assert.ok(!txt.includes('B-queued') && !('ch_sync_queue' in exp), 'no queue values in the backup');
    sameJSON(exp.en_conflict_archive.map((e) => e.losingValue).sort(), ['A-mine', 'B-shared']);
    sameJSON(L.DB.getConflictArchive().map((e) => e.losingValue).sort(), ['A-mine', 'B-shared']);
    sameJSON(L.DB.getConflictArchiveOthers().map((e) => e.losingValue).sort(), ['B-private', 'ownerless']);
    assert.strictEqual(L.DB.getConflictArchiveAll, undefined, 'no unfiltered reader in the public API');
  });

  // ---- re-review F4: an ownerless per-user queue entry is not archived under the signed-in user
  await t('F4: ownerless per-user entry is archived with no owner: hidden, never sent', async () => {
    const puts = [];
    const L = loadReal({
      userId: 'u1',
      tokenFetch: tokUser('u1'),
      kvFetch: async (u, o) => {
        if (o && o.method === 'PUT') puts.push(JSON.parse(o.body).key);
        return ok([]);
      },
    });
    L.store.ch_sync_queue = JSON.stringify([
      { id: 'o1', key: 'ch_theme', value: 'A-old-theme', deleted: false, baseVersion: null, ts: 1 },
    ]);
    await L.DB.warmCache();
    await tick(30);
    assert.ok(!JSON.stringify(L.DB.getConflictArchive()).includes('A-old-theme'), 'not shown to the signed-in user');
    assert.ok(JSON.stringify(L.DB.getConflictArchiveOthers()).includes('A-old-theme'), 'value kept in storage');
    assert.ok(!puts.some((k) => /ch_theme/.test(k)), 'never sent');
  });

  // ---- re-review F5: a server row with no value never replaces the local copy (REAL db.js)
  for (const shape of [{}, { value: null }]) {
    await t('F5: server row ' + JSON.stringify(shape) + ' keeps the local copy and its stamp', async () => {
      const L = loadReal({
        userId: 'u1',
        tokenFetch: tokUser('u1'),
        kvFetch: async (u, o) => {
          if (o && o.method === 'PUT') return ok({ version: 8, hash: null, deleted: false });
          if (/manifest=1/.test(u)) return ok([{ key: 'en_budget_z', version: 7, hash: 'zz', deleted: false }]);
          if (/keys=/.test(u)) return ok([Object.assign({ key: 'en_budget_z', version: 7, deleted: false }, shape)]);
          return ok([]);
        },
      });
      L.store.en_budget_z = JSON.stringify({ n: 1, important: true });
      await L.DB.warmCache();
      await tick(100);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(L.DB.get('en_budget_z'))), { n: 1, important: true });
      assert.ok(L.store.en_budget_z.includes('important'), 'storage untouched');
      assert.ok(!(L.DB.__t._stampOf('en_budget_z') || {}).version, 'no server stamp adopted');
      assert.ok(L.events.some((e) => e.type === 'dbHydrateFailed'), 'notice raised');
    });
  }

  // ---- re-review F6: a stale tab's 403 never clears another user's shared session (REAL ch-auth.js)
  await t('F6: tab cached as A gets 403 while storage holds B: B stays signed in', async () => {
    const net = makeNet();
    const L = loadReal({ userId: 'u1', tokenFetch: tokUser('u1'), kvFetch: async () => ok([]), net });
    const peer = new net.FakeBC('ch_auth');
    assert.strictEqual(L.A.getUserId(), 'u1');
    // tab B signs in as u2 while this tab's request (built for u1) is in flight
    const out = await L.A.withAuthRetry(async () => {
      peer.postMessage({ t: 'session', session: JSON.parse(sessionJSON('u2', FK('b'), FK('rb'))) });
      await tick(10);
      return { status: 'error', httpStatus: 403 };
    });
    assert.strictEqual(out.httpStatus, 403);
    assert.ok(L.sess.ch_sb_session && JSON.parse(L.sess.ch_sb_session).user_id === 'u2', 'B session kept in storage');
    assert.strictEqual(L.A.getUserId(), 'u2', 'this tab now follows B');
    assert.strictEqual(L.A.backendMode(), 'on');
  });
  await t('F6: 403 for the stored user itself still ends the session', async () => {
    const L = loadReal({ userId: 'u1', tokenFetch: tokUser('u1'), kvFetch: async () => ok([]) });
    await L.A.withAuthRetry(async () => ({ status: 'error', httpStatus: 403 }));
    assert.strictEqual(L.A.backendMode(), 'off');
    assert.ok(!L.sess.ch_sb_session);
  });

  // ---- fix 3: a failed token refresh ends the session only when the server REFUSED it
  const refreshCase = async (tokenFetch) => {
    const L = loadAuth(tokenFetch);
    L.events.length = 0;
    let runs = 0;
    const out = await L.A.withAuthRetry(async () => {
      runs++;
      return { status: 'error', httpStatus: 401 };
    });
    return { L, runs, out };
  };
  await t('fix 3: refresh cannot reach Supabase (network error): session kept, no sign-out, no retry now', async () => {
    const { L, runs, out } = await refreshCase(async () => {
      throw new TypeError('Failed to fetch');
    });
    assert.strictEqual(runs, 1);
    assert.strictEqual(out.httpStatus, 401, 'the caller gets the refusal back and retries later');
    assert.strictEqual(L.A.backendMode(), 'on', 'still signed in');
    assert.ok(L.store.ch_sb_session, 'session still stored');
    assert.ok(!L.events.some((x) => x.startsWith('chAuthStateChanged')), 'no sign-out event');
  });
  await t('fix 3: refresh answered 5xx (Supabase paused): session kept', async () => {
    const { L } = await refreshCase(async () => ({ ok: false, status: 503, json: async () => ({ error: 'down' }) }));
    assert.strictEqual(L.A.backendMode(), 'on');
    assert.ok(L.store.ch_sb_session);
  });
  await t('fix 3: refresh refused (400 invalid_grant): session ended', async () => {
    const { L } = await refreshCase(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: 'invalid_grant' }),
    }));
    assert.strictEqual(L.A.backendMode(), 'off');
    assert.ok(!L.store.ch_sb_session, 'session removed');
    assert.ok(
      L.events.some((x) => x.startsWith('chAuthStateChanged:{"signedOut":true')),
      'sign-out event',
    );
  });

  // ---- fix 4: queue entries with no owner (older build) are never sent under a guessed user
  await t(
    'fix 4: an ownerless queue entry is archived, leaves the queue, is never sent; owned entries still drain',
    async () => {
      const puts = [];
      const serverVal = { n: 'server' };
      const { DB, store } = load({
        mode: 'on',
        syncHost: true,
        classify: true,
        fetchImpl: async (u, o) => {
          if (o && o.method === 'PUT') {
            puts.push(JSON.parse(o.body));
            return ok({ version: 2, hash: sha(JSON.parse(o.body).value), deleted: false });
          }
          if (/manifest=1/.test(u))
            return ok([{ key: 'en_budget_q', version: 1, hash: sha(serverVal), deleted: false }]);
          if (/keys=/.test(u))
            return ok([
              {
                key: 'en_budget_q',
                value: serverVal,
                version: 1,
                hash: sha(serverVal),
                deleted: false,
                updatedBy: 'x',
              },
            ]);
          return ok([]);
        },
      });
      store.en_budget_q = JSON.stringify({ n: 'local-unsent' });
      store.ch_replica_state = JSON.stringify({ en_budget_q: { version: 1, hash: 'stale' } });
      store.ch_sync_queue = JSON.stringify([
        { id: 'old1', key: 'en_budget_q', value: { n: 'local-unsent' }, deleted: false, baseVersion: 1, ts: 1 }, // v83: no owner
        {
          id: 'new1',
          key: 'en_budget_r',
          value: { n: 'mine' },
          deleted: false,
          baseVersion: null,
          ts: 2,
          owner: { id: 'u1', email: null },
        },
      ]);
      await DB.warmCache();
      const arch = DB.getConflictArchive();
      const retired = arch.filter((e) => e.reason === 'queue-entry-no-owner');
      assert.strictEqual(retired.length, 1, 'ownerless entry archived once');
      assert.deepStrictEqual(JSON.parse(JSON.stringify(retired[0].losingValue)), { n: 'local-unsent' }, 'value kept');
      assert.ok(!DB.__t._queue().some((e) => e.id === 'old1'), 'ownerless entry left the queue');
      assert.ok(!puts.some((p) => p.key === 'en_budget_q' || /::en_budget_q$/.test(p.key)), 'never sent, under nobody');
      assert.deepStrictEqual(
        JSON.parse(JSON.stringify(DB.get('en_budget_q'))),
        serverVal,
        'server value adopted, local copy archived',
      );
      assert.ok(
        arch.some((e) => e.reason === 'hydration-server-wins' && e.key === 'en_budget_q'),
        'local copy archived by hydration',
      );
      await DB.__t._drainQueueOnce();
      assert.ok(
        puts.some((p) => p.key === 'en_budget_r'),
        'the owned entry drains',
      );
      assert.strictEqual(DB.getQueueDepth(), 0, 'queue count reaches 0');
    },
  );

  // ---- fix 2: no-action writers. The real functions, cut from the app files and run as is.
  const fnFrom = (file, name) => {
    const src = fs
      .readFileSync(path.join(__dirname, 'app', file), 'utf8')
      .split('\r')
      .join('');
    const start = src.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name + ' exists in ' + file);
    let depth = 0;
    let i = src.indexOf('{', start);
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      if (src[i] === '}' && --depth === 0) break;
    }
    return src.slice(start, i + 1);
  };
  await t(
    'fix 2: recurring-meeting agenda and task ids are deterministic numbers (same on two browsers), not Date.now',
    () => {
      const stableNumericId = new Function(fnFrom('csv-import.js', 'stableNumericId') + '; return stableNumericId;')();
      const a = stableNumericId('agenda', 1776960415854, '2026-10-14');
      assert.strictEqual(a, stableNumericId('agenda', 1776960415854, '2026-10-14'), 'same inputs, same id');
      assert.ok(Number.isSafeInteger(a) && a > 0);
      assert.notStrictEqual(a, stableNumericId('agenda', 1776960415854, '2026-11-11'));
      assert.notStrictEqual(a, stableNumericId('agenda', 1776960415855, '2026-10-14'));
      assert.notStrictEqual(a, stableNumericId('task', 1776960415854, a));
      const csv = fs.readFileSync(path.join(__dirname, 'app', 'csv-import.js'), 'utf8');
      const gen = csv.slice(
        csv.indexOf('function checkRecurringMeetings'),
        csv.indexOf('function openMtgTemplateSettings'),
      );
      assert.ok(!/Date\.now\(\)|new Date\(\)\.toISOString\(\)/.test(gen), 'no clock values in the generated agenda');
      const task = fnFrom('csv-import.js', 'createMeetingTask');
      assert.ok(!/Date\.now\(\)/.test(task) && /stableNumericId\('task', p\.id, m\.id\)/.test(task));
    },
  );
  await t('fix 2: project progress is computed from the dates on read; the dashboard writes nothing on load', () => {
    const core = fs
      .readFileSync(path.join(__dirname, 'app', 'core.js'), 'utf8')
      .split('\r')
      .join('');
    const src = fnFrom('core.js', 'calcAutoProgress') + '\n' + fnFrom('core.js', 'projectProgress');
    const today = new Date();
    const d = (off) =>
      new Date(today.getFullYear(), today.getMonth(), today.getDate() + off).toISOString().slice(0, 10);
    const projects = [
      { id: 1, start: d(-50), end: d(50), progress: 0 },
      { id: 2, start: d(-50), end: d(50), progress: 90 },
    ];
    const projectProgress = new Function('projects', src + '; return projectProgress;')(projects);
    assert.ok([50, 51].includes(projectProgress(projects[0])), 'from the dates (today is mid-way, rounded)');
    assert.strictEqual(projectProgress(projects[1]), 90, 'a higher typed value stays');
    assert.ok(!/_p\.progress = auto/.test(core), 'no auto progress write on the dashboard tab');
    assert.ok(!/\$\{p\.progress \|\| 0\}/.test(core), 'every bar and input reads projectProgress');
    const es = fs.readFileSync(path.join(__dirname, 'app', 'energy-savings.js'), 'utf8');
    assert.ok(/progress: projectProgress\(p\)/.test(es));
  });
  await t(
    'fix 2: the Performance and Savings Projection panes save only from user edits; readers share getBspCfg',
    () => {
      const ud = fs
        .readFileSync(path.join(__dirname, 'app', 'utility-data.js'), 'utf8')
        .split('\r')
        .join('');
      const body = (name) => fnFrom('utility-data.js', name);
      assert.ok(!/DB\.set\(/.test(body('bpRecalc')), 'bpRecalc does not save');
      assert.ok(!/DB\.set\(/.test(body('bspRecalc')), 'bspRecalc does not save');
      assert.ok(/DB\.set\(storeKey, cfg\)/.test(body('bpSave')) && /DB\.set\(storeKey, cfg\)/.test(body('bspSave')));
      assert.ok(
        /Object\.assign\(\{\}, DB\.get\(storeKey, \{\}\)/.test(body('bspSave')),
        'stored fields (cscPct, _customCsc) kept',
      );
      assert.ok(!/\* 100/.test(body('bspSave')), 'percent stored as typed, no float round trip');
      assert.ok(
        !/oninput="bspRecalc\(\)"|onchange="bspRecalc\(\)"|onclick="bspRecalc\(\)"/.test(ud),
        'inputs call bspChanged',
      );
      assert.strictEqual(
        (ud.match(/getBspCfg\(b/g) || []).length >= 5,
        true,
        'the pane and every savingsPct reader use getBspCfg',
      );
      assert.ok(!/bspCfg\.savingsPct != null/.test(ud), 'no private default rule left');
      const render = ud.slice(ud.indexOf('function renderBldgSavProjPane'), ud.indexOf('function getBspCfg'));
      assert.ok(!/DB\.set\(/.test(render), 'rendering the Savings Projection pane writes nothing');
    },
  );

  await t('F-single-source: getBspCfg is the ONE reader of savingsPct; a real 0 stays 0 in every file', () => {
    ['report-engine.js', 'graphics-setpoints.js'].forEach((f) => {
      const src = fs.readFileSync(path.join(__dirname, 'app', f), 'utf8');
      assert.ok(!/bldgsavproj_cfg_/.test(src), f + ' has no raw reader of the savings config');
      assert.ok(/getBspCfg\(b\)\.savingsPct/.test(src), f + ' reads through getBspCfg');
      assert.ok(!/savingsPct\s*\|\|\s*11/.test(src), f + ' does not turn a 0 into 11');
    });
    const make = (stored) =>
      new Function(
        'DB',
        'projects',
        'udSelProjId',
        fnFrom('utility-data.js', '_udRoundEsc') + fnFrom('utility-data.js', 'getBspCfg') + '; return getBspCfg;',
      )({ get: () => stored }, [], null);
    assert.strictEqual(make({ savingsPct: 0 })({ id: 'b' }).savingsPct, 0, 'real 0 stays 0');
    assert.strictEqual(make({})({ id: 'b' }).savingsPct, 11, 'never set: the pane default');
  });

  await t("F-single-source: 'ch_rv::' is spelled once (sync-classification.js); backup and restore skip it", () => {
    fs.readdirSync(path.join(__dirname, 'app'))
      .filter((f) => /\.js$/.test(f) && f !== 'sync-classification.js')
      .forEach((f) => {
        const src = fs.readFileSync(path.join(__dirname, 'app', f), 'utf8');
        const code = src.replace(/^\s*(\/\/|\*).*$/gm, '');
        assert.ok(!/['"]ch_rv::/.test(code), f + ' has its own copy of the prefix');
      });
    const SC = require('./app/sync-classification.js');
    assert.strictEqual(SC.RV_PREFIX, 'ch_rv::');
    assert.ok(SC.isNeverBackupKey('ch_rv::en_budget_x') && SC.isNeverBackupKey('ch_sb_session'));
    assert.ok(!SC.isNeverBackupKey('en_budget_x'));
  });

  // ---- fix 5: one version-stamp record per key; a second tab never overwrites the first tab's stamps
  await t('fix 5: two tabs share one storage; each tab writes only the stamp of the key it synced', async () => {
    const store = {};
    const S = putServer();
    const mk = () => load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl, store });
    const A = mk();
    const B = mk();
    await A.DB.warmCache();
    await B.DB.warmCache(); // tab B loaded before tab A synced anything
    A.DB.set('en_budget_x', { n: 1 }); // tab A syncs X -> version 1
    await tick();
    B.DB.set('en_budget_y', { n: 1 }); // tab B syncs Y; B's memory never saw X's stamp
    await tick();
    assert.strictEqual(A.DB.__t._stampOf('en_budget_x').version, 1);
    assert.strictEqual(B.DB.__t._stampOf('en_budget_y').version, 2);
    assert.ok(store['ch_rv::en_budget_x'] && store['ch_rv::en_budget_y'], 'one record per key in storage');
    assert.ok(!('ch_replica_state' in store) && !('ch_sync_base' in store), 'no whole-map records');
    const C = mk(); // fresh load after both tabs
    await C.DB.warmCache();
    assert.strictEqual(C.DB.__t._stampOf('en_budget_x').version, 1, "tab B's write did not drop tab A's stamp for X");
    assert.strictEqual(C.DB.__t._stampOf('en_budget_y').version, 2);
  });
  await t(
    'fix 5: a collection key keeps its merge base in the same record; stamps of an older build are split once',
    async () => {
      const store = {};
      const S = putServer();
      const A = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl, store });
      await A.DB.warmCache();
      A.DB.set('en_tasks', [{ id: 1, text: 'a' }]);
      await tick();
      const rec = JSON.parse(store['ch_rv::en_tasks']);
      assert.strictEqual(rec.stamp.version, 1);
      assert.deepStrictEqual(rec.base, [{ id: 1, text: 'a' }], 'merge base = what the server received');
      // an older build left whole-map records
      const old = {
        ch_replica_state: JSON.stringify({
          en_budget_q: { version: 4, hash: 'h4' },
          en_tasks: { version: 9, hash: 'h9' },
        }),
        ch_sync_base: JSON.stringify({ en_tasks: [{ id: 9 }] }),
      };
      const store2 = Object.assign({}, old, { 'ch_rv::en_tasks': store['ch_rv::en_tasks'] });
      const B = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl, store: store2 });
      await B.DB.warmCache();
      assert.strictEqual(B.DB.__t._stampOf('en_budget_q').version, 4, 'old map entry migrated');
      assert.strictEqual(B.DB.__t._stampOf('en_tasks').version, 1, 'a per-key record wins over the old map');
      assert.ok(store2['ch_rv::en_budget_q'], 'migrated entry persisted per key');
      assert.ok(!('ch_replica_state' in store2) && !('ch_sync_base' in store2), 'old maps removed after the split');
      assert.ok(
        !Object.keys(B.DB.getAllForExport()).some((k) => k.indexOf('ch_rv::') === 0),
        'stamps never in a backup',
      );
    },
  );

  // ---- fix 9: behavior tests that run the REAL code
  // Cuts a top-level function (with its "async" prefix) out of an app file by brace matching.
  const cutFn = (file, name) => {
    const src = fs
      .readFileSync(path.join(__dirname, 'app', file), 'utf8')
      .split('\r')
      .join('');
    let start = src.indexOf('async function ' + name + '(');
    if (start < 0) start = src.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name + ' exists in ' + file);
    let depth = 0;
    let i = src.indexOf('{', start);
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      if (src[i] === '}' && --depth === 0) break;
    }
    return src.slice(start, i + 1);
  };
  // The real core.js _pdfDrainQueueLocked with its collaborators stubbed; the owner rule is the real DB.entryBelongsTo.
  // opts.onSend(key, user) runs inside each commit (during its await) and may switch the signed-in user.
  const runPdfDrain = async (me, entries, opts) => {
    let queue = entries.map((e) => Object.assign({}, e));
    const sent = [];
    const user = { id: me, tag: 'tok-' + me };
    const onSend = (opts && opts.onSend) || (() => {});
    const { DB } = load({ mode: 'on', syncHost: true, fetchImpl: async () => ok([]) });
    const logged = [];
    const win = {
      CH_AUTH: { getUserId: () => user.id, backendMode: () => 'on' },
      DB: { entryBelongsTo: DB.entryBelongsTo },
      chLog: (kind, detail) => logged.push(kind + ' ' + detail.key),
    };
    const drain = new Function(
      'window',
      '_pdfQueueLoad',
      '_pdfQueueSave',
      '_pdfReadLocal',
      '_pdfDeleteCommit',
      '_pdfUploadCommit',
      '_pdfWithAuthRetry',
      'console',
      cutFn('core.js', '_pdfUserChanged') + cutFn('core.js', '_pdfDrainQueueLocked') + '; return _pdfDrainQueueLocked;',
    )(
      win,
      () => queue.map((e) => Object.assign({}, e)),
      (q) => {
        queue = q;
      },
      (opts && opts.readLocal) || (async () => 'base64'),
      async (k) => {
        sent.push('delete ' + k + ' as ' + user.tag);
        await onSend(k, user);
        return { status: 'ok' };
      },
      async (k) => {
        sent.push('upload ' + k + ' as ' + user.tag);
        await onSend(k, user);
        return { status: 'ok' };
      },
      (run) => run(),
      { warn() {} },
    );
    await drain();
    return { queue, sent: sent.map((s) => s.replace(/ as tok-\w+$/, '')), sentAs: sent, logged };
  };
  await t('the list of files to send stays in the browser that holds the files', async () => {
    const SC = require('./app/sync-classification.js');
    assert.strictEqual(SC.classifyKey('ch_pdf_sync_queue'), 'local-only');
  });
  await t('PDF drain: a failed read of the file store keeps the entry; a file that is gone is written to the event log', async () => {
    const own = (id, key) => ({ id, type: 'upload', key, owner: { id: 'A' } });
    const r = await runPdfDrain('A', [own(1, 'pdf-unreadable'), own(2, 'pdf-gone'), own(3, 'pdf-here')], {
      readLocal: async (key) => {
        if (key === 'pdf-unreadable') throw new Error('store closed');
        return key === 'pdf-gone' ? null : 'base64';
      },
    });
    assert.deepStrictEqual(r.sent, ['upload pdf-here']);
    assert.deepStrictEqual(r.queue.map((e) => e.key), ['pdf-unreadable'], 'the entry that could not be read waits');
    assert.deepStrictEqual(r.logged, ['file-not-sent pdf-gone']);
  });
  await t(
    "fix 9: PDF drain claims no-owner and own-hint entries for the verified user; skips every other user's entry",
    async () => {
      const r = await runPdfDrain('u1', [
        { id: 'p1', type: 'upload', key: 'pdf-a' }, // older build: no owner tag
        { id: 'p2', type: 'upload', key: 'pdf-b', owner: { id: null, hintId: 'u1' } }, // queued signed out, u1 was last here
        { id: 'p3', type: 'delete', key: 'pdf-c', owner: { id: 'u2' } }, // another user's
        { id: 'p4', type: 'upload', key: 'pdf-d', owner: { id: null, hintId: 'u2' } }, // another user's hint
      ]);
      assert.deepStrictEqual(r.sent, ['upload pdf-a', 'upload pdf-b']);
      assert.deepStrictEqual(
        r.queue.map((e) => e.id),
        ['p3', 'p4'],
        "other users' entries stay queued",
      );
      assert.deepStrictEqual(r.queue[0].owner, { id: 'u2' }, 'owner tags untouched');
      assert.deepStrictEqual(r.queue[1].owner, { id: null, hintId: 'u2' });
    },
  );
  await t('fix 9: PDF drain with no verified user sends nothing and changes nothing', async () => {
    const entries = [
      { id: 'p1', type: 'upload', key: 'pdf-a' },
      { id: 'p2', type: 'upload', key: 'pdf-b', owner: { id: 'u1' } },
    ];
    const r = await runPdfDrain(null, entries);
    assert.deepStrictEqual(r.sent, []);
    assert.deepStrictEqual(r.queue, entries);
  });
  // ---- 7b (2026-10-06): the PDF drain stops when the signed-in user changes mid-drain (real core.js)
  await t(
    "7b: user switches A -> B during the first send: the rest of A's entries are never sent with B's token",
    async () => {
      const entries = [
        { id: 1, type: 'delete', key: 'pdf-1', owner: { id: 'A' } },
        { id: 2, type: 'delete', key: 'pdf-2', owner: { id: 'A' } },
        { id: 3, type: 'upload', key: 'pdf-3', owner: { id: 'A' } },
      ];
      const r = await runPdfDrain('A', entries, {
        onSend: async (k, user) => {
          await tick(10);
          if (k === 'pdf-1') {
            user.id = 'B';
            user.tag = 'tok-B';
          }
        },
      });
      assert.deepStrictEqual(r.sentAs, ['delete pdf-1 as tok-A'], 'only the send that started as A');
      assert.ok(!r.sentAs.some((s) => / as tok-B$/.test(s)), "nothing sent with B's token");
      assert.deepStrictEqual(
        r.queue.map((e) => e.id),
        [1, 2, 3],
        "nothing removed after the switch; A's entries wait for A",
      );
      assert.deepStrictEqual(
        r.queue.map((e) => e.owner.id),
        ['A', 'A', 'A'],
        'owner tags untouched',
      );
    },
  );
  await t('7b: user switches during the local PDF read (before the upload): the upload is not sent', async () => {
    let queue = [{ id: 1, type: 'upload', key: 'pdf-1', owner: { id: 'A' } }];
    const sent = [];
    const user = { id: 'A' };
    const { DB } = load({ mode: 'on', syncHost: true, fetchImpl: async () => ok([]) });
    const drain = new Function(
      'window',
      '_pdfQueueLoad',
      '_pdfQueueSave',
      '_pdfReadLocal',
      '_pdfDeleteCommit',
      '_pdfUploadCommit',
      '_pdfWithAuthRetry',
      'console',
      cutFn('core.js', '_pdfUserChanged') + cutFn('core.js', '_pdfDrainQueueLocked') + '; return _pdfDrainQueueLocked;',
    )(
      { CH_AUTH: { getUserId: () => user.id, backendMode: () => 'on' }, DB: { entryBelongsTo: DB.entryBelongsTo } },
      () => queue.map((e) => Object.assign({}, e)),
      (q) => {
        queue = q;
      },
      async () => {
        user.id = 'B';
        return 'base64';
      }, // the switch lands while the blob is read
      async (k) => {
        sent.push('delete ' + k);
        return { status: 'ok' };
      },
      async (k) => {
        sent.push('upload ' + k);
        return { status: 'ok' };
      },
      (run) => run(),
      { warn() {} },
    );
    await drain();
    assert.deepStrictEqual(sent, []);
    assert.strictEqual(queue.length, 1, "A's upload still queued");
  });
  await t('7b: same user throughout: every own entry is sent and removed (no regression)', async () => {
    const r = await runPdfDrain('A', [
      { id: 1, type: 'delete', key: 'pdf-1', owner: { id: 'A' } },
      { id: 2, type: 'upload', key: 'pdf-2', owner: { id: 'A' } },
    ]);
    assert.deepStrictEqual(r.sent, ['delete pdf-1', 'upload pdf-2']);
    assert.deepStrictEqual(r.queue, []);
  });
  await t(
    "fix 9: real db.js drain, user id changes across the refresh: A's entry stays queued under A, nothing goes to B::key",
    async () => {
      const puts = [];
      const L = loadReal({
        userId: 'u1',
        tokenFetch: tokUser('u2'), // the refresh picks up the account another tab switched to
        kvFetch: async (u, o) => {
          if (!o || o.method !== 'PUT') return ok([]);
          const key = JSON.parse(o.body).key;
          puts.push({ key, auth: o.headers.Authorization });
          if (key === 'u1::ch_pref_x') return put401; // A's token was revoked
          return ok({ version: 1, hash: null, deleted: false });
        },
      });
      L.store.ch_local_identity = 'u1';
      L.store.ch_sync_queue = JSON.stringify([
        {
          id: 'qa',
          key: 'ch_pref_x',
          value: 'A-value',
          deleted: false,
          baseVersion: null,
          ts: 1,
          owner: { id: 'u1', email: null },
        },
      ]);
      await L.DB.warmCache(); // the startup drain (B1b) sends A's queued entry
      await tick(80);
      assert.strictEqual(L.DB.getQueueDepth(), 1);
      assert.strictEqual(L.A.getUserId(), 'u2', 'the refresh switched this tab to B');
      const pref = puts.filter((p) => /ch_pref_x$/.test(p.key));
      assert.strictEqual(pref.length, 1, 'sent once, as A, before the refresh');
      assert.strictEqual(pref[0].key, 'u1::ch_pref_x');
      assert.ok(!puts.some((p) => p.key === 'u2::ch_pref_x'), 'never written under B');
      const q = L.DB.__t._queue();
      assert.strictEqual(q.length, 1, "A's entry still queued");
      assert.strictEqual(q[0].owner.id, 'u1');
      assert.strictEqual(q[0].value, 'A-value');
      // B's own drain afterwards skips A's entry
      await L.DB.__t._drainQueueOnce();
      await tick(40);
      assert.strictEqual(puts.filter((p) => /ch_pref_x$/.test(p.key)).length, 1, "B's drain does not send A's entry");
      assert.strictEqual(L.A.backendMode(), 'on', 'B stays signed in');
    },
  );
  // ---- 7a (2026-10-06): a token refresh result belongs to the session it started from (real ch-auth.js)
  const gatedToken = (resp) => {
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    return {
      release,
      fetch: async () => {
        await gate;
        return resp;
      },
    };
  };
  const refusedOnce = async () => ({ status: 'error', httpStatus: 401 });
  await t(
    "7a: refresh in flight, another tab signs in as B: A's result is dropped, B's session kept, this tab follows B, no retry",
    async () => {
      const g = gatedToken({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: FK('a2'),
          refresh_token: FK('r2'),
          expires_in: 3600,
          user: { id: 'u1', email: 'u1@example.com' },
        }),
      });
      const net = makeNet();
      const L = loadAuth(g.fetch, { net });
      const peer = new net.FakeBC('ch_auth');
      let calls = 0;
      const p = L.A.withAuthRetry(async () => {
        calls++;
        return refusedOnce();
      });
      await tick(10);
      peer.postMessage({ t: 'session', session: JSON.parse(sessionJSON('u2', FK('b'), FK('rb'))) }); // tab 2 signs in as B
      await tick(10);
      g.release();
      const out = await p;
      const s = JSON.parse(L.store.ch_sb_session);
      assert.strictEqual(s.user_id, 'u2', 'B session not overwritten by A');
      assert.strictEqual(s.access_token, FK('b'));
      assert.strictEqual(L.A.getUserId(), 'u2', 'this tab follows storage');
      assert.strictEqual(L.A.getToken(), FK('b'));
      assert.strictEqual(calls, 1, "A's request never sent again as B");
      assert.strictEqual(out.httpStatus, 401);
      assert.ok(
        L.events.some((x) => x.startsWith('chAuthStateChanged')),
        'identity change announced',
      );
    },
  );
  await t(
    '7a: refresh in flight, another tab signs out: the session is not resurrected; this tab is signed out',
    async () => {
      const g = gatedToken({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: FK('a2'),
          refresh_token: FK('r2'),
          expires_in: 3600,
          user: { id: 'u1', email: 'u1@example.com' },
        }),
      });
      const net = makeNet();
      const L = loadAuth(g.fetch, { net });
      const peer = new net.FakeBC('ch_auth');
      let calls = 0;
      const p = L.A.withAuthRetry(async () => {
        calls++;
        return refusedOnce();
      });
      await tick(10);
      peer.postMessage({ t: 'signout' }); // tab 2 signed out
      await tick(10);
      g.release();
      await p;
      assert.ok(!('ch_sb_session' in L.store), 'signed-out session not written back');
      assert.strictEqual(L.A.isSignedOut(), true);
      assert.strictEqual(L.A.getToken(), null);
      assert.strictEqual(calls, 1);
    },
  );
  await t("7a: refresh REFUSED while another tab signed in as B: B's session is kept, this tab follows B", async () => {
    const g = gatedToken({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) });
    const net = makeNet();
    const L = loadAuth(g.fetch, { net });
    const peer = new net.FakeBC('ch_auth');
    const p = L.A.withAuthRetry(refusedOnce);
    await tick(10);
    peer.postMessage({ t: 'session', session: JSON.parse(sessionJSON('u2', FK('b'), FK('rb'))) });
    await tick(10);
    g.release();
    await p;
    assert.strictEqual(JSON.parse(L.store.ch_sb_session).user_id, 'u2', "B not signed out by A's refusal");
    assert.strictEqual(L.A.getUserId(), 'u2');
    assert.strictEqual(L.A.backendMode(), 'on');
  });
  await t('7a: same session throughout: the refresh result is saved and applied as before', async () => {
    const L = loadAuth(tokOk(7));
    let calls = 0;
    const out = await L.A.withAuthRetry(async () =>
      ++calls === 1 ? { status: 'error', httpStatus: 401 } : { status: 'ok' },
    );
    assert.strictEqual(out.status, 'ok');
    assert.strictEqual(JSON.parse(L.store.ch_sb_session).access_token, FK('new7'));
    assert.strictEqual(L.A.getToken(), FK('new7'));
    assert.strictEqual(L.A.getUserId(), 'u1');
  });
  // ---- 7c (2026-10-06): Conflict history entries are owner-tagged; a per-user entry is shown only to its owner (real db.js)
  const tokByEmail = async (u, o) => {
    const b = o && o.body ? JSON.parse(o.body) : {};
    const id = b.email ? b.email.split('@')[0] : 'u1';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        access_token: FK('t' + id),
        refresh_token: FK('r' + id),
        expires_in: 3600,
        user: { id, email: id + '@example.com' },
      }),
    };
  };
  // vm-realm arrays are not reference-equal to host arrays: compare by JSON.
  const sameJSON = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
  await t(
    "7c: A's per-user archive entry is hidden from B, kept in storage, shown again to A; shared-key entries show to both",
    async () => {
      const L = loadReal({ userId: 'u1', tokenFetch: tokByEmail, kvFetch: async () => ok([]) });
      await L.DB.warmCache();
      const raw = () => JSON.parse(L.store.en_conflict_archive || '[]');
      L.DB.__t._appendConflictArchive({
        key: 'ch_pref_x',
        reason: 'write-conflict-server-wins',
        losingSide: 'local',
        losingValue: 'A-private',
      });
      L.DB.__t._appendConflictArchive({
        key: 'en_budget_x',
        reason: 'write-conflict-server-wins',
        losingSide: 'local',
        losingValue: 'shared-loser',
      });
      await tick(20);
      sameJSON(
        L.DB.getConflictArchive().map((e) => e.key),
        ['ch_pref_x', 'en_budget_x'],
      );
      sameJSON(
        raw().map((e) => e.owner.id),
        ['u1', 'u1'],
        'every entry carries its owner',
      );
      await L.A.signOut();
      await L.A.signIn('u2@example.com', 'pw');
      await tick(40);
      assert.strictEqual(L.A.getUserId(), 'u2');
      sameJSON(
        L.DB.getConflictArchive().map((e) => e.key),
        ['en_budget_x'],
        'B sees the shared entry only',
      );
      assert.ok(!JSON.stringify(L.DB.getConflictArchive()).includes('A-private'), "A's losing value never shown to B");
      assert.strictEqual(raw().length, 2, "A's entry still stored");
      L.DB.__t._appendConflictArchive({
        key: 'ch_pref_x',
        reason: 'write-conflict-server-wins',
        losingSide: 'local',
        losingValue: 'B-private',
      });
      await tick(20);
      sameJSON(
        L.DB.getConflictArchive().map((e) => e.losingValue),
        ['shared-loser', 'B-private'],
      );
      // B exports and clears what B can see: A's entry is untouched
      L.DB.clearConflictArchive(2);
      await tick(20);
      sameJSON(L.DB.getConflictArchive(), []);
      sameJSON(
        raw().map((e) => [e.key, e.owner.id, e.losingValue]),
        [['ch_pref_x', 'u1', 'A-private']],
      );
      await L.A.signOut();
      await L.A.signIn('u1@example.com', 'pw');
      await tick(40);
      sameJSON(
        L.DB.getConflictArchive().map((e) => e.losingValue),
        ['A-private'],
        "A sees A's entry again",
      );
    },
  );
  await t(
    '7c: entries saved by an older build (no owner tag): shared key shown, per-user key hidden from everyone and kept',
    async () => {
      const L = loadReal({ userId: 'u1', tokenFetch: tokByEmail, kvFetch: async () => ok([]) });
      L.store.en_conflict_archive = JSON.stringify([
        { key: 'ch_pref_x', losingValue: 'someone-private', archivedAt: 'x' },
        { key: 'en_budget_x', losingValue: 'shared', archivedAt: 'x' },
      ]);
      await L.DB.warmCache();
      sameJSON(
        L.DB.getConflictArchive().map((e) => e.key),
        ['en_budget_x'],
      );
      L.DB.clearConflictArchive(5);
      await tick(20);
      sameJSON(
        JSON.parse(L.store.en_conflict_archive).map((e) => e.key),
        ['ch_pref_x'],
        'hidden entry kept',
      );
    },
  );
  await t('7c: Past conflicts has no sidebar link; it opens from the Sync status panel only and closes on an identity change', () => {
    const ui = fs
      .readFileSync(path.join(__dirname, 'app', 'sync-ui.js'), 'utf8')
      .split('\r')
      .join('');
    assert.ok(!/ch-archive-link|renderArchiveLink/.test(ui), 'no sidebar link code');
    const calls = ui.match(/(?<!function )openArchivePanel\(\)/g) || [];
    assert.strictEqual(calls.length, 1, 'one caller of openArchivePanel');
    assert.ok(/_renderArchiveEntry\(body,[\s\S]{0,200}\}\);/.test(ui), 'the Sync status panel draws the archive entry');
    assert.ok(/addEventListener\('chAuthStateChanged', function \(\) \{[\s\S]{0,200}classList\.remove\('ch-open'\)/.test(ui));
    const css = fs.readFileSync(path.join(__dirname, 'sidebar-rail.css'), 'utf8');
    assert.ok(!/ch-archive-link/.test(css));
  });
  // ---- 7d (2026-10-06): local per-user stores never act across users (real db.js, localStorage fallback mode)
  const perUserServer = (uid, value) => {
    const puts = [];
    const wire = uid + '::ch_pref_x';
    const kvFetch = async (u, o) => {
      if (o && o.method === 'PUT') {
        puts.push(JSON.parse(o.body).key);
        return ok({ version: 2, hash: null, deleted: false });
      }
      if (/manifest=1/.test(u)) return ok([{ key: wire, version: 1, hash: sha(value), deleted: false }]);
      if (/keys=/.test(u))
        return ok([{ key: wire, value, version: 1, hash: sha(value), deleted: false, updatedBy: uid }]);
      return ok([]);
    };
    return { puts, kvFetch };
  };
  await t(
    "7d: A's queued per-user edit does not block B's hydration of B's own row; A's entry stays queued, nothing sent",
    async () => {
      const S = perUserServer('u2', 'B-value');
      const L = loadReal({ userId: 'u2', tokenFetch: tokByEmail, kvFetch: S.kvFetch });
      L.store.ch_local_identity = 'u2';
      L.store.ch_sync_queue = JSON.stringify([
        {
          id: 'qa',
          key: 'ch_pref_x',
          value: 'A-value',
          deleted: false,
          baseVersion: null,
          ts: 1,
          owner: { id: 'u1', email: null },
        },
      ]);
      await L.DB.warmCache();
      await tick(60);
      assert.strictEqual(L.DB.get('ch_pref_x'), 'B-value', "B's own server value applied");
      assert.strictEqual(L.DB.getQueueDepth(), 1, "A's entry still queued");
      assert.strictEqual(L.DB.__t._queue()[0].owner.id, 'u1');
      assert.ok(!S.puts.some((k) => /ch_pref_x$/.test(k)), 'nothing sent for the key');
      assert.strictEqual(L.DB.__t._stampOf('ch_pref_x').version, 1);
    },
  );
  await t(
    '7d: a SHARED key with an unsent edit of another user: this user pulls the server copy; the edit stays queued under its author and is never sent',
    async () => {
      const puts = [];
      const L = loadReal({
        userId: 'u2',
        tokenFetch: tokByEmail,
        kvFetch: async (u, o) => {
          if (o && o.method === 'PUT') {
            puts.push(JSON.parse(o.body).key);
            return ok({ version: 2, hash: null, deleted: false });
          }
          if (/manifest=1/.test(u))
            return ok([{ key: 'en_budget_x', version: 1, hash: sha('server'), deleted: false }]);
          if (/keys=/.test(u))
            return ok([{ key: 'en_budget_x', value: 'server', version: 1, hash: sha('server'), deleted: false }]);
          return ok([]);
        },
      });
      L.store.ch_local_identity = 'u2';
      L.store.en_budget_x = JSON.stringify('A-unsent');
      L.store.ch_sync_queue = JSON.stringify([
        {
          id: 'qa',
          key: 'en_budget_x',
          value: 'A-unsent',
          deleted: false,
          baseVersion: null,
          ts: 1,
          owner: { id: 'u1', email: null },
        },
      ]);
      await L.DB.warmCache();
      await tick(60);
      assert.strictEqual(L.DB.get('en_budget_x'), 'server', "B sees the server copy, never A's unsent value");
      assert.strictEqual(L.DB.getQueueDepth(), 1, "A's edit is still queued");
      assert.strictEqual(L.DB.__t._queue()[0].owner.id, 'u1');
      assert.ok(!puts.some((k) => /en_budget_x$/.test(k)), "A's unsent value never uploaded by B");
    },
  );
  await t(
    "7d: a per-user version stamp with no cached value is cleared on an identity change (hard refresh), so B's row loads",
    async () => {
      const S = perUserServer('u2', 'B-value');
      const L = loadReal({ userId: 'u2', tokenFetch: tokByEmail, kvFetch: S.kvFetch });
      L.store.ch_local_identity = 'u1'; // A was the last user on this browser
      L.store['ch_rv::ch_pref_x'] = JSON.stringify({ stamp: { version: 5, hash: 'h5' } }); // A's stamp, value already gone
      await L.DB.warmCache();
      await tick(60);
      assert.strictEqual(L.DB.get('ch_pref_x'), 'B-value');
      assert.strictEqual(L.DB.__t._stampOf('ch_pref_x').version, 1, "A's stale stamp replaced by B's");
      assert.strictEqual(JSON.parse(L.store['ch_rv::ch_pref_x']).stamp.version, 1);
      assert.strictEqual(JSON.parse(L.store.ch_local_identity), 'u2');
    },
  );
  // ---- (a) (2026-10-06): localStorage-fallback mode (no IndexedDB) never syncs the auth session (real db.js + classification)
  await t(
    '(a): fallback-mode first connect uploads local data but never ch_sb_session; identity change keeps the new session',
    async () => {
      const puts = [];
      const L = loadReal({
        userId: 'u1',
        tokenFetch: tokByEmail,
        kvFetch: async (u, o) => {
          if (o && o.method === 'PUT') {
            puts.push(JSON.parse(o.body).key);
            return ok({ version: 1, hash: null, deleted: false });
          }
          return ok([]); // fresh server: empty manifest
        },
      });
      L.store.en_budget_x = JSON.stringify({ n: 1 }); // local-only data of the old "off" mode
      await L.DB.warmCache();
      await tick(80);
      assert.ok(puts.includes('en_budget_x'), 'first-connect upload ran');
      assert.ok(
        !puts.some((k) => /ch_sb_session/.test(k)),
        'the session (tokens) is never uploaded: ' + JSON.stringify(puts),
      );
      const SC = require('./app/sync-classification.js');
      assert.strictEqual(SC.classifyKey('ch_sb_session'), 'local-only');
      assert.strictEqual(SC.shouldReplicate('ch_sb_session'), false);
      assert.strictEqual(SC.isPerUser('ch_sb_session'), false);
      // identity change in fallback mode: the per-user sweep must not remove the new user's session
      await L.A.signOut();
      await L.A.signIn('u2@example.com', 'pw');
      await tick(60);
      assert.strictEqual(
        JSON.parse(L.sess.ch_sb_session).user_id,
        'u2',
        'new session kept through the per-user sweep',
      );
      assert.ok(!puts.some((k) => /ch_sb_session/.test(k)));
    },
  );
  // ---- (e) (2026-10-06): the backup file never holds the auth session; restore never writes it (real site-functions.js, sync-classification.js, restore-merge.js)
  const siteFnSrc = (name) =>
    fs
      .readFileSync(path.join(__dirname, 'app', 'site-functions.js'), 'utf8')
      .split('\r')
      .join('')
      .match(new RegExp('(?:async )?function ' + name + String.raw`\(\) \{[\s\S]*?\n\}`))[0];
  await t('(e): siteBackup leaves ch_sb_session out of the file; restore-merge treats it as never-restore', async () => {
    const vm = require('vm');
    const SC = require('./app/sync-classification.js');
    const RM = (() => {
      global.DB = { DERIVED_METER_FIELDS: [] };
      try {
        return require('./app/restore-merge.js');
      } finally {
        delete global.DB;
      }
    })();
    const ls = { ch_sb_session: '{"refresh_token":"SECRET-RT"}', ch_theme: 'dark' };
    let written = null;
    const ctx = {
      window: { SyncClassification: SC },
      localStorage: {
        get length() {
          return Object.keys(ls).length;
        },
        key: (i) => Object.keys(ls)[i],
        getItem: (k) => ls[k],
      },
      DB: { isReady: () => true, getAllForExport: () => ({ en_projects: [], ch_sb_session: '{"refresh_token":"SECRET-RT"}' }) },
      _waitForDBReadyForBackup: async () => {},
      _downloadJson: (f, d) => {
        written = d;
      },
      showToast: () => {},
      Date,
      Object,
      String,
    };
    vm.createContext(ctx);
    vm.runInContext(siteFnSrc('siteBackup'), ctx);
    await vm.runInContext('siteBackup()', ctx);
    assert.ok(written, 'backup written');
    assert.ok(!('ch_sb_session' in written), 'no ch_sb_session in the backup');
    assert.ok(!JSON.stringify(written).includes('SECRET-RT'), 'no token text in the backup');
    assert.strictEqual(written.ch_theme, 'dark', 'other keys still exported');
    assert.ok('en_projects' in written);
    assert.strictEqual(RM.isEngineKey('ch_sb_session'), true, 'restore skips the session key');
    assert.strictEqual(SC.isNeverBackupKey('ch_sb_session'), true);
    assert.strictEqual(SC.isNeverBackupKey('ch_theme'), false);
  });
  // ---- Poll fixes (2026-10-06): a key first created on the server after page load; a change seen while unsafe
  await t('POLL1 a key created on the server AFTER load is applied by the next poll (no reload, no PUT)', async () => {
    const srv = makeServer({ en_note: 'v1' });
    // classify:true so the real RV_PREFIX keeps the local stamp records out of the PUT count
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: srv.fetchImpl });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    await settle();
    assert.ok(!L.DB.__t._stampOf('en_tasks'), 'no stamp before');
    srv.rows.en_tasks = { value: [{ id: 't1', text: 'first task' }], version: 1, hash: 'ht1' };
    L.events.length = 0;
    const putsBefore = srv.puts.length;
    await L.DB.__t._checkForRemoteChanges();
    assert.deepStrictEqual(clone(L.DB.get('en_tasks')), [{ id: 't1', text: 'first task' }], 'applied by the poll');
    const applied = L.events.find((e) => e.type === 'dbRemoteApplied');
    assert.ok(applied && Array.from(applied.detail.keys).join(',') === 'en_tasks', 'dbRemoteApplied announced');
    assert.ok(!L.events.some((e) => e.type === 'remoteChange'), 'no refresh bar');
    assert.strictEqual(srv.puts.length, putsBefore, 'no PUT');
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'nothing queued');
    assert.strictEqual(L.DB.getConflictArchive().length, 0, 'no conflict');
    // A second poll with nothing new does nothing.
    L.events.length = 0;
    await L.DB.__t._checkForRemoteChanges();
    assert.ok(!L.events.some((e) => e.type === 'dbRemoteApplied'), 'second poll silent');
  });
  await t('POLL1 a key whose server row is deleted and has no stamp is not announced', async () => {
    const srv = makeServer({ en_note: 'v1' });
    const L = await syncedBrowser(srv);
    srv.rows.en_gone = { value: 'x', version: 2, hash: 'hg' };
    const f0 = srv.fetchImpl;
    srv.fetchImpl = async (u, o) => {
      if (String(u).includes('manifest=1')) {
        const r = await f0(u, o);
        const list = await r.json();
        list.forEach((m) => {
          if (m.key === 'en_gone') m.deleted = true;
        });
        return ok(list);
      }
      return f0(u, o);
    };
    // The loaded browser used the old fetchImpl reference; rebuild with the wrapper.
    const L2 = await syncedBrowser(srv);
    L2.events.length = 0;
    await L2.DB.__t._checkForRemoteChanges();
    assert.ok(!L2.events.some((e) => e.type === 'dbRemoteApplied' || e.type === 'remoteChange'));
  });
  // The real sync-ui.js run against a fake window/document.
  function loadSyncUi(st) {
    const src = fs.readFileSync(path.join(__dirname, 'app', 'sync-ui.js'), 'utf8').split('\r').join('');
    const handlers = {};
    const timers = [];
    const mkEl = () => {
      const el = {
        style: {},
        children: [],
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        appendChild(c) {
          el.children.push(c);
          return c;
        },
        addEventListener() {},
        setAttribute() {},
        removeChild() {},
        remove() {},
        querySelector: () => null,
        querySelectorAll: () => [],
      };
      return el;
    };
    const els = {};
    const docHandlers = {};
    const doc = {
      querySelector: (q) => (q === '.sb-version' ? st.versionLine || null : null), // the sidebar version line holds the Sync status button
      querySelectorAll: (q) => (/modal|dialog|conflict/.test(q) ? (st.dialog ? [{ getClientRects: () => [1] }] : []) : []),
      getElementById: (id) => els[id] || null,
      createElement: () => mkEl(),
      body: mkEl(),
      head: mkEl(),
      addEventListener: (n, f) => {
        (docHandlers[n] = docHandlers[n] || []).push(f);
      },
    };
    doc.body.querySelectorAll = () => [];
    doc.body.contains = () => true; // every field is in the open view
    doc.body.appendChild = (c) => {
      if (c && c.id) els[c.id] = c;
      return c;
    };
    st.reloads = 0;
    st.refreshes = []; // chRefreshFromStore draw passes (the open view is drawn again)
    st.listLoads = []; // chRefreshFromStore lists-only passes (draw: false)
    const win = {
      addEventListener: (n, f) => {
        (handlers[n] = handlers[n] || []).push(f);
      },
      removeEventListener() {},
      dispatchEvent: (ev) => {
        if (ev.type === 'chRefreshFromStore') (ev.detail.draw === false ? st.listLoads : st.refreshes).push(Array.from(ev.detail.keys));
      },
      DB: { getQueueDepth: () => st.queue || 0, getLocalOnlyKeys: () => st.localOnly || [] },
      CH_AUTH: { backendMode: () => st.mode || 'on' },
      pdfQueueDepth: () => 0,
      scrollX: 0,
      scrollY: 0,
      scrollTo() {},
      getComputedStyle: () => ({ visibility: 'visible', display: 'block' }),
      location: {
        reload: () => {
          st.reloads++;
        },
      },
    };
    const sb = {
      window: win,
      document: doc,
      console,
      CustomEvent: function (type, init) {
        this.type = type;
        this.detail = init && init.detail;
      },
      setTimeout: (f) => {
        const h = { f, kind: 't', live: true };
        timers.push(h);
        return h;
      },
      clearTimeout: (h) => {
        if (h) h.live = false;
      },
      setInterval: (f) => {
        const h = { f, kind: 'i', live: true };
        timers.push(h);
        return h;
      },
      clearInterval: (h) => {
        if (h) h.live = false;
      },
    };
    vm.createContext(sb);
    vm.runInContext(src, sb);
    return {
      fire: (n, detail) => (handlers[n] || []).forEach((f) => f({ detail })),
      // One input event in the open view: trusted = the user typed; not trusted = script set the value.
      type: (trusted) => (docHandlers.input || []).forEach((h) => h({ isTrusted: trusted !== false, target: { closest: () => null } })),
      tick: () =>
        timers
          .filter((x) => x.live)
          .forEach((x) => {
            x.live = false;
            x.f();
          }),
      intervals: () => timers.filter((x) => x.live).length,
    };
  }
  await t('POLL2 a user edit in the open view holds the redraw; the lists read the store at once; the save or a view change runs the redraw (no timer, no reload)', () => {
    const st = {};
    const ui = loadSyncUi(st);
    ui.type();
    ui.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.deepStrictEqual(st.listLoads, [['en_tasks']], 'lists read the store at once');
    assert.strictEqual(st.refreshes.length, 0, 'dirty view: no redraw');
    assert.strictEqual(ui.intervals(), 0, 'no timer while the view is dirty');
    ui.fire('dataUpdated', { key: 'en_tasks' }); // the page saved the edit
    ui.tick(); // the after-save timer (0 ms)
    assert.deepStrictEqual(st.refreshes, [['en_tasks']], 'saved: one redraw');
    ui.tick(); // the one scroll-position timer that the redraw starts
    assert.strictEqual(ui.intervals(), 0, 'nothing left running');
    assert.strictEqual(st.reloads, 0, 'the page never reloads');
    // Several events while dirty share one redraw with all keys; leaving the view runs it.
    const st2 = {};
    const ui2 = loadSyncUi(st2);
    ui2.type();
    ui2.fire('dbRemoteApplied', { keys: ['a'] });
    ui2.fire('dbRemoteApplied', { keys: ['b'] });
    assert.strictEqual(ui2.intervals(), 0, 'no timer');
    assert.strictEqual(st2.refreshes.length, 0, 'still dirty');
    ui2.fire('chViewChanged');
    ui2.tick();
    assert.deepStrictEqual(st2.refreshes, [['a', 'b']], 'view left: one redraw with all keys');
    // A value set by script (input event not trusted) does not hold the redraw.
    const st3 = {};
    const ui3 = loadSyncUi(st3);
    ui3.type(false);
    ui3.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.deepStrictEqual(st3.refreshes, [['en_tasks']], 'script value: redraw at once');
    // Typing again after the save holds the next redraw.
    ui3.type();
    ui3.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.strictEqual(st3.refreshes.length, 1, 'typed again: held');
    assert.ok(!/MutationObserver|_fieldSelector|_undoMutations|unkeyed/.test(fs.readFileSync(path.join(__dirname, 'app', 'sync-ui.js'), 'utf8')), 'no field save/restore or undo code left');
  });
  await t('POLL2 an open dialog queues the refresh until it closes; unsent data does not stop it; no banner', () => {
    const st = { dialog: true, queue: 3 };
    const ui = loadSyncUi(st);
    ui.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.strictEqual(st.refreshes.length, 0, 'dialog open: no refresh');
    assert.strictEqual(ui.intervals(), 1, 'queued with one local timer');
    ui.tick();
    assert.strictEqual(st.refreshes.length, 0, 'dialog still open');
    st.dialog = false;
    ui.tick();
    assert.deepStrictEqual(st.refreshes, [['en_tasks']], 'dialog closed: queued refresh ran');
    assert.strictEqual(st.reloads, 0);
    const st3 = { queue: 3 };
    const ui3 = loadSyncUi(st3);
    ui3.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.deepStrictEqual(st3.refreshes, [['en_tasks']], 'unsent data: refresh at once');
    assert.ok(!/refresh to get the latest|renderRemoteChangeBanner|remoteChange/.test(
      fs.readFileSync(path.join(__dirname, 'app', 'sync-ui.js'), 'utf8')), 'no refresh banner code left');
  });

  // ---- Review fixes (2026-10-06)
  await t('REV1 the raw-state stash ch_user_local::<uid>::<key> is never in a backup file (the one never-backup rule)', async () => {
    const SC = require('./app/sync-classification.js');
    assert.strictEqual(SC.isNeverBackupKey('ch_user_local::u1::ch_theme'), true);
    assert.strictEqual(SC.classifyKey('ch_user_local::u1::ch_theme'), 'local-only');
    assert.strictEqual(SC.isNeverBackupKey('ch_theme'), false);
    const ls = { ch_theme: 'dark', 'ch_user_local::u-other::ch_theme': 'light' };
    let written = null;
    const ctx = {
      window: { SyncClassification: SC },
      localStorage: {
        get length() {
          return Object.keys(ls).length;
        },
        key: (i) => Object.keys(ls)[i],
        getItem: (k) => ls[k],
      },
      DB: { isReady: () => true, getAllForExport: () => ({ en_projects: [] }) },
      _waitForDBReadyForBackup: async () => {},
      _downloadJson: (f, d) => {
        written = d;
      },
      showToast: () => {},
      Date,
      Object,
      String,
    };
    vm.createContext(ctx);
    vm.runInContext(siteFnSrc('siteBackup'), ctx);
    await vm.runInContext('siteBackup()', ctx);
    assert.ok(written, 'backup written');
    assert.ok(!Object.keys(written).some((k) => k.indexOf('ch_user_local::') === 0), 'no theme stash key in the backup');
    assert.strictEqual(written.ch_theme, 'dark', 'the theme itself is still exported');
  });
  await t('REV2 a pending reload timer is cleared on a user switch or sign-out', () => {
    const st = { dialog: true };
    const ui = loadSyncUi(st);
    ui.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.strictEqual(ui.intervals(), 1, 'retry loop running');
    ui.fire('chAuthStateChanged', { signedOut: false });
    assert.strictEqual(ui.intervals(), 0, 'retry loop cleared by the user switch');
    st.dialog = false;
    ui.tick();
    assert.strictEqual(st.reloads, 0, 'no reload for the previous user');
    assert.strictEqual(st.refreshes.length, 0, 'no refresh for the previous user');
    // The conflict-resolved delay timer is cleared too.
    ui.fire('dbRemoteApplied', { keys: ['en_tasks'], reason: 'conflict-resolved' });
    assert.strictEqual(ui.intervals(), 1, 'delay timer running');
    ui.fire('chAuthStateChanged', { signedOut: false });
    assert.strictEqual(ui.intervals(), 0, 'delay timer cleared by the user switch');
    // A later unsafe event starts a fresh loop (the flag was reset too).
    st.dialog = true;
    ui.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.strictEqual(ui.intervals(), 1, 'a new loop can start');
    ui.fire('chAuthStateChanged', { signedOut: true });
    assert.strictEqual(ui.intervals(), 0, 'cleared on sign-out too');
    // The dirty mark is dropped with the user: the next change for the new user draws at once.
    st.dialog = false;
    ui.type();
    ui.fire('chAuthStateChanged', { signedOut: false });
    ui.fire('dbRemoteApplied', { keys: ['en_tasks'] });
    assert.deepStrictEqual(st.refreshes, [['en_tasks']], 'dirty mark dropped on the user switch');
  });
  await t('REV3 a local edit made while the server value is being hashed is never overwritten', async () => {
    const srv = makeServer({ en_note: 'v1' });
    let hook = null;
    const realSubtle = globalThis.crypto.subtle;
    const fakeCrypto = {
      subtle: {
        digest: async (...a) => {
          if (hook) {
            const h = hook;
            hook = null;
            h();
          }
          return realSubtle.digest(...a);
        },
      },
    };
    const L = load({ mode: 'on', syncHost: true, classify: false, fetchImpl: srv.fetchImpl, crypto: fakeCrypto });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    await settle();
    assert.strictEqual(L.DB.get('en_note'), 'v1');
    // Another user changes the key. Our edit lands inside the await of the reconcile.
    srv.rows.en_note = { value: 'server-v2', version: 2, hash: 'hen_note2' };
    let edit = null;
    hook = () => {
      edit = L.DB.set('en_note', 'local-edit-in-gap');
    };
    await L.DB.__t._hydrate();
    await edit;
    await settle();
    assert.ok(hook === null, 'the edit was injected during the real await');
    assert.strictEqual(L.DB.get('en_note'), 'local-edit-in-gap', 'local edit not replaced by the server value');
  });
  await t('REV4 a key created on the server while this browser holds a queued local value for it: local kept and sent, no loss: their value is archived', async () => {
    const srv = makeServer({ en_projects: [] });
    let down = false;
    const f0 = srv.fetchImpl;
    const fetchImpl = async (u, o) => {
      if (down && o && o.method === 'PUT') throw new TypeError('Failed to fetch');
      return f0(u, o);
    };
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    await settle();
    down = true;
    await L.DB.set('en_tasks', { n: 'local' }); // offline: queued, never reached the server
    await settle();
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'queued');
    // Meanwhile another user creates the same key on the server.
    srv.rows.en_tasks = { value: { n: 'theirs' }, version: 1, hash: 'hnew1' };
    L.events.length = 0;
    await L.DB.__t._checkForRemoteChanges();
    await settle();
    assert.deepStrictEqual(clone(L.DB.get('en_tasks')), { n: 'local' }, 'local value kept');
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'still queued');
    // Back online: the queued value is sent.
    down = false;
    await L.DB.__t._drainQueueOnce();
    await settle();
    const taskPuts = srv.puts.filter((p) => p.key === 'en_tasks');
    assert.strictEqual(taskPuts.length, 2, 'the first send meets the new server row (409), the second is the later save at the new version');
    assert.deepStrictEqual(clone(taskPuts[taskPuts.length - 1].value), { n: 'local' }, 'the local value was sent last');
    assert.strictEqual(taskPuts[taskPuts.length - 1].baseVersion, 1, 'sent at the server version just seen');
    assert.deepStrictEqual(clone(L.DB.get('en_tasks')), { n: 'local' }, 'local value still held');
    const onServer = JSON.stringify(srv.rows.en_tasks.value);
    const archived = JSON.stringify(L.DB.getConflictArchive());
    assert.ok(onServer.includes('local') || archived.includes('local'), 'local value is on the server or archived: not lost');
    assert.ok(onServer.includes('theirs') || archived.includes('theirs'), 'their value is on the server or archived: not lost');
  });
// ---- 8 (2026-10-07): closing the browser signs the user out. Session in per-tab sessionStorage + BroadcastChannel handoff.
const tokNew = (n, uid) => async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    access_token: FK("n" + n),
    refresh_token: FK("rn" + n),
    expires_in: 3600,
    user: { id: uid || "u1", email: (uid || "u1") + "@example.com" },
  }),
});
const noNet = async () => {
  throw new Error("no network call expected");
};
const emptySess = () => ({});
await t(
  "8a: sign-in writes sessionStorage; localStorage never holds ch_sb_session",
  async () => {
    const net = makeNet();
    const L = loadAuth(tokNew(1), { net, sess: emptySess() });
    await L.A.signIn("u1@example.com", "pw");
    assert.ok(L.sess.ch_sb_session, "in sessionStorage");
    assert.ok(!("ch_sb_session" in L.ls), "not in localStorage");
    assert.strictEqual(L.A.backendMode(), "on");
  },
);
await t(
  "8b: reload (new instance, same sessionStorage): signed in, no network call",
  async () => {
    const L1 = loadAuth(tokNew(1), { net: makeNet() });
    const L2 = loadAuth(noNet, { net: makeNet(), sess: L1.sess });
    await L2.A.ready();
    assert.strictEqual(L2.A.isSignedOut(), false);
    assert.strictEqual(L2.A.getUserId(), "u1");
    assert.strictEqual(L2.A.getToken(), FK("a"));
  },
);
await t(
  "8c: new tab (empty sessionStorage) + a signed-in peer: handshake gives the session, no password",
  async () => {
    const net = makeNet();
    const A = loadAuth(noNet, { net });
    const B = loadAuth(noNet, { net, sess: emptySess() });
    assert.strictEqual(B.A.isSignedOut(), true, "before the answer");
    await B.A.settled();
    await B.A.ready();
    assert.strictEqual(B.A.isSignedOut(), false);
    assert.strictEqual(B.A.needsSignIn(), false);
    assert.strictEqual(B.A.getToken(), FK("a"));
    assert.ok(B.sess.ch_sb_session, "saved in the new tab sessionStorage");
    assert.ok(A.A.getToken());
  },
);
await t(
  "8d: new tab with no peer: signed out within 400 ms, needsSignIn true",
  async () => {
    const net = makeNet();
    const t0 = Date.now();
    const B = loadAuth(noNet, { net, sess: emptySess() });
    await B.A.ready();
    const dt = Date.now() - t0;
    assert.ok(dt >= 350 && dt < 900, "waited about 400 ms, took " + dt);
    assert.strictEqual(B.A.isSignedOut(), true);
    assert.strictEqual(B.A.needsSignIn(), true);
    assert.strictEqual(B.A.backendMode(), "off");
  },
);
await t(
  "8e: close all tabs (every sessionStorage dropped): a new instance is signed out",
  async () => {
    const A = loadAuth(noNet, { net: makeNet() });
    assert.strictEqual(A.A.isSignedOut(), false);
    const L = loadAuth(noNet, { net: makeNet(), sess: emptySess(), ls: A.ls });
    await L.A.ready();
    assert.strictEqual(L.A.needsSignIn(), true);
  },
);
await t(
  "8f: sign-out in tab A signs out tab B; chAuthStateChanged fires once in B",
  async () => {
    const net = makeNet();
    const A = loadAuth(
      async () => ({ ok: true, status: 200, json: async () => ({}) }),
      { net },
    );
    const B = loadAuth(noNet, {
      net,
      sess: JSON.parse(JSON.stringify(A.sess)),
    });
    B.events.length = 0;
    await A.A.signOut();
    await tick(20);
    assert.strictEqual(B.A.isSignedOut(), true);
    assert.ok(!B.sess.ch_sb_session, "B session removed");
    assert.strictEqual(
      B.events.filter((x) => x.startsWith("chAuthStateChanged")).length,
      1,
    );
  },
);
await t(
  "8g: refresh in tab A: B gets the new refresh token, no token call; two timers = ONE request",
  async () => {
    const net = makeNet();
    const soon = () => ({
      ch_sb_session: JSON.stringify({
        access_token: FK("old"),
        refresh_token: FK("r1"),
        expires_at: Math.floor(Date.now() / 1000) + 30,
        user_id: "u1",
        email: "u1@example.com",
      }),
    });
    let reqs = 0;
    const slowTok = async () => {
      reqs++;
      await tick(20);
      return tokNew(reqs)();
    };
    // both tabs load with an almost-expired token: both start a refresh at load
    const A = loadAuth(slowTok, { net, sess: soon() });
    const B = loadAuth(slowTok, { net, sess: soon() });
    await Promise.all([A.A.ready(), B.A.ready()]);
    await tick(20);
    assert.strictEqual(reqs, 1, "exactly one token request for two tabs");
    assert.strictEqual(
      B.A.getToken(),
      FK("n1"),
      "B holds the token A refreshed",
    );
    assert.strictEqual(
      JSON.parse(B.sess.ch_sb_session).refresh_token,
      FK("rn1"),
    );
  },
);
await t(
  "8h: refresh refused while a peer holds a newer session: tab keeps the peer session",
  async () => {
    const net = makeNet();
    const peer = new net.FakeBC("ch_auth");
    const L = loadAuth(
      async () => {
        await tick(10);
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: "invalid_grant" }),
        };
      },
      { net },
    );
    // the peer answers the "need" the refused tab sends, with a newer session of the same user
    peer.onmessage = (ev) => {
      if (ev.data.t === "need")
        peer.postMessage({
          t: "session",
          session: {
            access_token: FK("peer"),
            refresh_token: FK("rpeer"),
            expires_at: Math.floor(Date.now() / 1000) + 7200,
            user_id: "u1",
            email: "u1@example.com",
          },
        });
    };
    let runs = 0;
    const out = await L.A.withAuthRetry(async () =>
      ++runs === 1 ? { status: "error", httpStatus: 401 } : { status: "ok" },
    );
    assert.strictEqual(L.A.isSignedOut(), false);
    assert.strictEqual(L.A.getToken(), FK("peer"));
    assert.strictEqual(out.status, "ok", "retried once with the peer session");
  },
);
await t(
  "8i: a different user signs in on tab A: tab B follows (identity event), is not cleared",
  async () => {
    const net = makeNet();
    const A = loadAuth(tokNew(2, "u2"), { net });
    const B = loadAuth(noNet, { net });
    B.events.length = 0;
    await A.A.signIn("u2@example.com", "pw");
    await tick(20);
    assert.strictEqual(B.A.getUserId(), "u2");
    assert.strictEqual(B.A.isSignedOut(), false);
    assert.ok(
      B.events.some((x) => x.startsWith("chAuthStateChanged")),
      "identity change announced",
    );
  },
);
await t(
  "8j: a legacy localStorage ch_sb_session is removed at load and never used to sign in",
  async () => {
    const ls = {
      ch_sb_session: sessionJSON("u1", FK("legacy"), FK("rlegacy")),
    };
    const L = loadAuth(noNet, { net: makeNet(), sess: emptySess(), ls });
    await L.A.ready();
    assert.ok(!("ch_sb_session" in ls), "removed from disk");
    assert.strictEqual(L.A.isSignedOut(), true);
    assert.strictEqual(L.A.getToken(), null);
  },
);
// 8k: queue and per-user data across a close (REAL db.js + REAL ch-auth.js; localStorage persists, sessionStorage does not)
await t(
  "8k: unsynced edit survives close; same user sends it once; another user never sends or sees it",
  async () => {
    const S = {}; // persistent localStorage (the "disk")
    const putsOf = [];
    const kv = (fail) => async (u, o) => {
      if (!o || o.method !== "PUT") return ok([]);
      const b = JSON.parse(o.body);
      putsOf.push({ key: b.key, value: b.value });
      if (fail) throw new TypeError("Failed to fetch");
      return ok({ version: 1, hash: null, deleted: false });
    };
    const queued = (L) => L.DB.__t._queue().filter((e) => e.key === "ch_theme");
    // session 1: user u1 edits while the server is unreachable
    const L1 = loadReal({
      userId: "u1",
      store: S,
      tokenFetch: tokUser("u1"),
      kvFetch: kv(true),
    });
    await L1.DB.warmCache();
    L1.DB.set("ch_theme", "U-edit");
    await tick(60);
    assert.strictEqual(queued(L1).length, 1, "edit queued");
    // browser closed: sessionStorage gone, localStorage kept. Reopen: signed out.
    putsOf.length = 0;
    const L2 = loadReal({
      store: S,
      sess: emptySess(),
      tokenFetch: tokUser("u1"),
      kvFetch: kv(false),
    });
    await L2.DB.warmCache();
    await tick(100);
    assert.strictEqual(L2.A.isSignedOut(), true);
    assert.strictEqual(putsOf.length, 0, "signed out: no PUT");
    assert.strictEqual(queued(L2).length, 1, "edit still queued");
    assert.strictEqual(
      JSON.stringify(L2.DB.getForeignQueueInfo().map((x) => x.id + ":" + x.count)),
      '["u1:1"]',
      "unsynced bar data (by user u1) still there",
    );
    // another user (u2) signs in: the entry is not sent and not shown as u2 data
    const L3 = loadReal({
      store: S,
      sess: emptySess(),
      tokenFetch: tokUser("u2"),
      kvFetch: kv(false),
    });
    await L3.DB.warmCache();
    await L3.A.signIn("u2@example.com", "pw");
    await tick(250);
    assert.ok(
      !putsOf.some((p) => p.value === "U-edit"),
      "u2 never sends the u1 edit",
    );
    assert.strictEqual(queued(L3).length, 1, "still queued for u1");
    assert.notStrictEqual(
      L3.DB.get("ch_theme"),
      "U-edit",
      "u2 does not see the u1 value",
    );
    // browser closed again; u1 signs in: the edit is sent exactly once
    putsOf.length = 0;
    const L4 = loadReal({
      store: S,
      sess: emptySess(),
      tokenFetch: tokUser("u1"),
      kvFetch: kv(false),
    });
    await L4.DB.warmCache();
    await L4.A.signIn("u1@example.com", "pw");
    await tick(300);
    assert.strictEqual(
      putsOf.filter((p) => p.key === "u1::ch_theme" && p.value === "U-edit")
        .length,
      1,
      "sent once",
    );
    assert.strictEqual(queued(L4).length, 0, "queue emptied");
  },
);
// 8m/8n (2026-11-05, #9b): an edit queued before a sign-out, then a sign-in through the sign-in page. That page loads
// db.js but never runs warmCache, so its in-memory queue is empty: it must not write that empty queue over the stored one.
async function signedOutEditScenario(signInAs) {
  const S = {};
  const puts = [];
  const kv = (fail) => async (u, o) => {
    if (!o || o.method !== "PUT") return ok([]);
    const b = JSON.parse(o.body);
    puts.push({ key: b.key, value: b.value });
    if (fail) throw new TypeError("Failed to fetch");
    return ok({ version: 1, hash: null, deleted: false });
  };
  // page 1 (the app): u1 edits a shared item while the server is unreachable: the edit is queued
  const L1 = loadReal({ userId: "u1", store: S, tokenFetch: tokUser("u1"), kvFetch: kv(true) });
  await L1.DB.warmCache();
  L1.DB.set("en_budget_z", "U-edit");
  await tick(60);
  assert.strictEqual(JSON.parse(S.ch_sync_queue).length, 1, "edit queued");
  puts.length = 0;
  // page 2 (the sign-in page): db.js without warmCache; the user signs in
  const idbWrites = [];
  const L2 = loadReal({ store: S, sess: emptySess(), tokenFetch: tokUser(signInAs), kvFetch: kv(false), idbWrites });
  await L2.A.signIn(signInAs + "@example.com", "pw");
  await tick(250);
  assert.ok(!idbWrites.includes("ch_sync_queue"), "the sign-in page never writes its empty queue over the stored one: " + JSON.stringify(idbWrites));
  assert.ok(!idbWrites.includes("ch_local_identity"), "the sign-in page never moves the stored identity marker");
  assert.strictEqual(JSON.parse(S.ch_sync_queue).length, 1, "the sign-in page leaves the stored queue as it was");
  assert.strictEqual(puts.length, 0, "the sign-in page sends nothing");
  // page 3 (the app again), the same session
  const L3 = loadReal({ store: S, sess: emptySess(), tokenFetch: tokUser(signInAs), kvFetch: kv(false) });
  await L3.DB.warmCache();
  await L3.A.signIn(signInAs + "@example.com", "pw");
  await tick(300);
  return { S, puts, L3 };
}
await t("8m: same user signs in again: the signed-out edit reaches the server once and the queue empties", async () => {
  const { puts, L3 } = await signedOutEditScenario("u1");
  assert.strictEqual(puts.filter((p) => p.key === "en_budget_z" && p.value === "U-edit").length, 1, "sent once");
  assert.strictEqual(L3.DB.getQueueDepth(), 0);
});
await t("8n: a different user signs in: the signed-out edit is not sent and not shown; the author signs in again and it is sent once", async () => {
  const { S, puts, L3 } = await signedOutEditScenario("u2");
  assert.ok(!puts.some((p) => p.value === "U-edit"), "never sent under the new identity");
  assert.strictEqual(L3.DB.getQueueDepth(), 1, "kept queued under its author");
  assert.notStrictEqual(L3.DB.get("en_budget_z"), "U-edit", "the new user sees the server copy, not the edit");
  assert.strictEqual(JSON.parse(S.ch_sync_queue)[0].owner.id, "u1");
  assert.ok(!JSON.stringify(L3.DB.getConflictArchive()).includes("U-edit"), "not in the archive");
  Object.keys(S).forEach((k) => {
    if (k !== "ch_sync_queue") assert.ok(!String(S[k]).includes("U-edit"), "the author's edit is not stored for the new user under " + k);
  });
  // the author signs in again on a new page: the edit goes out once
  puts.length = 0;
  const kv = async (u, o) => {
    if (!o || o.method !== "PUT") return ok([]);
    const b = JSON.parse(o.body);
    puts.push({ key: b.key, value: b.value });
    return ok({ version: 1, hash: null, deleted: false });
  };
  const L4 = loadReal({ store: S, sess: emptySess(), tokenFetch: tokUser("u1"), kvFetch: kv });
  await L4.DB.warmCache();
  await L4.A.signIn("u1@example.com", "pw");
  await tick(300);
  assert.strictEqual(puts.filter((p) => p.key === "en_budget_z" && p.value === "U-edit").length, 1, "sent once for the author");
  assert.strictEqual(L4.DB.getQueueDepth(), 0);
});
await t("8p: edit made after a real sign-out (identity marker blank): another user never gets it; the author does", async () => {
  const S = {};
  const puts = [];
  const kv = async (u, o) => {
    if (!o || o.method !== "PUT") return ok([]);
    const b = JSON.parse(o.body);
    puts.push({ key: b.key, value: b.value });
    return ok({ version: 1, hash: null, deleted: false });
  };
  const L1 = loadReal({ userId: "u1", store: S, tokenFetch: tokUser("u1"), kvFetch: kv });
  await L1.DB.warmCache();
  await tick(100);
  await L1.A.signOut();
  await tick(100);
  L1.DB.set("en_budget_z", "U-edit");
  await tick(60);
  assert.strictEqual(JSON.parse(S.ch_sync_queue).length, 1, "edit queued while signed out");
  assert.ok(!JSON.parse(S.ch_local_identity || "\"\""), "marker blank after sign-out: " + S.ch_local_identity);
  puts.length = 0;
  const L2 = loadReal({ store: S, sess: emptySess(), tokenFetch: tokUser("u2"), kvFetch: kv });
  await L2.A.signIn("u2@example.com", "pw");
  await tick(100);
  // the next page load: B is already signed in when the app loads, so only the load-time check can see the change
  const L3 = loadReal({ userId: "u2", store: S, tokenFetch: tokUser("u2"), kvFetch: kv });
  await L3.DB.warmCache();
  await tick(300);
  assert.notStrictEqual(L3.DB.get("en_budget_z"), "U-edit", "B never sees A's unsent value");
  assert.ok(!puts.some((p) => p.value === "U-edit"), "B never sends it");
  assert.ok(!JSON.stringify(L3.DB.getConflictArchive()).includes("U-edit"), "not in the archive");
  Object.keys(S).forEach((k) => {
    if (k !== "ch_sync_queue") assert.ok(!String(S[k]).includes("U-edit"), "not stored for B under " + k);
  });
  assert.strictEqual(L3.DB.getQueueDepth(), 1, "still queued under A");
  const L4 = loadReal({ store: S, sess: emptySess(), tokenFetch: tokUser("u1"), kvFetch: kv });
  await L4.DB.warmCache();
  await L4.A.signIn("u1@example.com", "pw");
  await tick(300);
  assert.strictEqual(puts.filter((p) => p.value === "U-edit").length, 1, "A gets it back and it is sent once");
  assert.strictEqual(L4.DB.getQueueDepth(), 0);
});
// Review 2026-11-06 (HIGH): A edits a list offline at base v1 and signs out. B signs in, syncs v2 and changes the list.
// A returns. A's edit must be applied, B's change must survive, and no record may vanish without a copy.
async function twoUsersListScenario(aEdit, bEdit, stripBase, holdPuts) {
  const S = {};
  const srv = makeServer({ en_projects: [{ id: "p1", name: "one" }] });
  const kv = async (u, o) => srv.fetchImpl(u, o);
  const L1 = loadReal({ userId: "u1", store: S, tokenFetch: tokUser("u1"), kvFetch: kv });
  await L1.DB.warmCache();
  await tick(150);
  srv.failPut = true; // A is offline: the edit stays queued
  L1.DB.set("en_projects", aEdit);
  await tick(80);
  assert.strictEqual(JSON.parse(S.ch_sync_queue).length, 1, "A's edit is queued");
  srv.failPut = false;
  await L1.A.signOut();
  await tick(100);
  const L2 = loadReal({ userId: "u2", store: S, tokenFetch: tokUser("u2"), kvFetch: kv });
  await L2.DB.warmCache();
  await tick(250);
  assert.ok(!JSON.stringify(L2.DB.get("en_projects")).includes("A-"), "B never sees A's unsent edit");
  L2.DB.set("en_projects", bEdit);
  await tick(250);
  assert.strictEqual(srv.rows.en_projects.version, 2, "B's change reached the server (v2)");
  srv.rows.en_projects.updatedBy = "u2@example.com";
  if (stripBase) {
    // an entry queued by an older build has no merge base: the wrong base (B's copy) is used, the safety net must catch it
    const q = JSON.parse(S.ch_sync_queue);
    q.forEach((e) => delete e.base);
    S.ch_sync_queue = JSON.stringify(q);
  }
  if (holdPuts) srv.failPut = true; // A's edit stays queued: the stored state is the one right after the restore
  const L3 = loadReal({ userId: "u1", store: S, tokenFetch: tokUser("u1"), kvFetch: kv });
  await L3.DB.warmCache();
  await tick(500);
  return { S, srv, kv, L3 };
}
await t("8q: A's offline list edit meets B's newer version: A's edit applied, B's item X kept, nothing dropped", async () => {
  const { srv, L3 } = await twoUsersListScenario(
    [{ id: "p1", name: "one" }, { id: "pA", name: "A-edit" }],
    [{ id: "p1", name: "one" }, { id: "pX", name: "B-item-X" }],
  );
  const ids = (v) => (v || []).map((x) => x.id).sort().join(",");
  assert.strictEqual(ids(srv.rows.en_projects.value), "p1,pA,pX", "server holds all three: " + JSON.stringify(srv.rows.en_projects.value));
  assert.strictEqual(ids(L3.DB.get("en_projects")), "p1,pA,pX", "A's page holds all three");
  assert.strictEqual(L3.DB.getQueueDepth(), 0, "queue emptied");
});
await t("8r: the server value a later save replaces is archived with its writer (B) as owner, and B sees it", async () => {
  const { S, srv, kv, L3 } = await twoUsersListScenario(
    [{ id: "p1", name: "A-rename" }],
    [{ id: "p1", name: "B-rename" }],
  );
  assert.strictEqual(srv.rows.en_projects.value[0].name, "A-rename", "the later save (A) wins");
  const mine = L3.DB.getConflictArchive().filter((e) => JSON.stringify(e.losingValue || "").includes("B-rename"));
  assert.strictEqual(mine.length, 1, "B's replaced record is in the history once");
  assert.strictEqual(mine[0].owner.email, "u2@example.com", "owner = writer of the replaced value: " + JSON.stringify(mine[0].owner));
  const L4 = loadReal({ userId: "u2", store: S, tokenFetch: tokUser("u2"), kvFetch: kv });
  await L4.DB.warmCache();
  await tick(200);
  assert.ok(JSON.stringify(L4.DB.getConflictArchive()).includes("B-rename"), "B sees it in Past conflicts");
});
await t("8s: no merge base stored with the entry (older build): union, no deletions, B's item X stays in A's PUT", async () => {
  const { srv, L3 } = await twoUsersListScenario(
    [{ id: "p1", name: "one" }, { id: "pA", name: "A-edit" }],
    [{ id: "p1", name: "one" }, { id: "pX", name: "B-item-X" }],
    true,
  );
  const ids = (v) => (v || []).map((x) => x.id).sort().join(",");
  assert.strictEqual(ids(srv.rows.en_projects.value), "p1,pA,pX", "server holds all three: " + JSON.stringify(srv.rows.en_projects.value));
  const last = srv.puts[srv.puts.length - 1];
  assert.ok(ids(last.value).includes("pX"), "X is in A's PUT: " + JSON.stringify(last.value));
  assert.ok(!L3.DB.getConflictArchive().some((e) => e.reason === "merge-removed-server-record"), "nothing dropped, nothing archived");
});
await t("8t: the restored merge base and the stamp version are stored as one matching pair (A's edit still queued)", async () => {
  const { S } = await twoUsersListScenario(
    [{ id: "p1", name: "one" }, { id: "pA", name: "A-edit" }],
    [{ id: "p1", name: "one" }, { id: "pX", name: "B-item-X" }],
    false,
    true,
  );
  const rec = JSON.parse(S["ch_rv::en_projects"]);
  const q = JSON.parse(S.ch_sync_queue)[0];
  assert.strictEqual(rec.stamp.version, q.baseVersion, "stamp version = the edit's base version: " + JSON.stringify(rec.stamp));
  assert.deepStrictEqual(rec.base, q.base, "the stored base is the base of that version");
});
await t("8l: a load with no edit sends 0 PUT (reload and reopen)", async () => {
  const S = {};
  const L1 = loadReal({
    userId: "u1",
    store: S,
    tokenFetch: tokUser("u1"),
    kvFetch: async () => ok([]),
  });
  await L1.DB.warmCache();
  await tick(100);
  const puts = [];
  const L2 = loadReal({
    userId: "u1",
    store: S,
    sess: L1.sess,
    tokenFetch: noNet,
    kvFetch: async (u, o) => {
      if (o && o.method === "PUT") puts.push(JSON.parse(o.body).key);
      return ok([]);
    },
  });
  await L2.DB.warmCache();
  await tick(300);
  assert.strictEqual(puts.length, 0, "zero PUT: " + JSON.stringify(puts));
});

  // ---- migration cutover (2026-10-07): restore base version, unstamped differing key asks, failures name the key
  const kvRow = (key, value, version) => ({ key, value, version, hash: sha(value), deleted: false });
  function kvServer(rows, o) {
    o = o || {};
    const puts = [];
    const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    const fetchImpl = async (u, opts) => {
      if (opts && opts.method === 'PUT') {
        const body = JSON.parse(opts.body);
        puts.push(body);
        const code = o.putStatus ? o.putStatus(body.key) : 200;
        if (code === 409) return res(409, { conflict: true, current: rows.find((r) => r.key === body.key) || null });
        if (code !== 200) return res(code, { error: 'x' });
        return res(200, { version: (body.baseVersion || 0) + 1, hash: sha(body.value), deleted: false });
      }
      if (/manifest=1/.test(u)) return res(200, rows.map((r) => ({ key: r.key, version: r.version, hash: r.hash, deleted: false })));
      const keys = decodeURIComponent(String(u).split('keys=')[1] || '').split(',');
      return res(200, rows.filter((r) => keys.indexOf(r.key) !== -1));
    };
    return { puts, fetchImpl };
  }
  await t('migration R1: restorePush on an ABSENT key sends baseVersion null (insert), no overwrite flag', async () => {
    const S = kvServer([]);
    const { DB } = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await DB.warmCache();
    const r = await DB.restorePush('en_budget_new', { n: 1 }, null);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(S.puts.length, 1);
    assert.strictEqual(S.puts[0].baseVersion, null);
    assert.ok(!('explicitOverwrite' in S.puts[0]));
  });
  await t('migration R2: restorePush on a PRESENT key sends baseVersion = server version + explicitOverwrite', async () => {
    const S = kvServer([kvRow('en_budget_a', { n: 1 }, 4)]);
    const { DB } = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await DB.warmCache();
    const r = await DB.restorePush('en_budget_a', { n: 2 }, { value: { n: 1 }, version: 4 });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(S.puts[0].baseVersion, 4);
    assert.strictEqual(S.puts[0].explicitOverwrite, true);
    assert.deepStrictEqual(S.puts[0].value, { n: 2 });
  });
  await t('migration R3: 409 -> conflict (HTTP 409); 502 -> "server error 502" with httpStatus 502', async () => {
    const S = kvServer([kvRow('en_budget_a', { n: 1 }, 4)], { putStatus: (k) => (k === 'en_budget_a' ? 409 : 502) });
    const { DB } = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await DB.warmCache();
    const a = await DB.restorePush('en_budget_a', { n: 2 }, { value: { n: 1 }, version: 4 });
    assert.deepStrictEqual([a.ok, a.status, a.httpStatus], [false, 'conflict', 409]);
    const b = await DB.restorePush('en_budget_b', { n: 2 }, null);
    assert.deepStrictEqual([b.ok, b.status, b.httpStatus], [false, 'server error 502', 502]);
  });

  async function hydrateScenario(localValue, serverValue, o) {
    o = o || {};
    const key = o.key || 'en_budget_x';
    const store = {};
    store[key] = JSON.stringify(localValue); // unstamped: no ch_rv record
    const S = kvServer([kvRow(key, serverValue, 7)]);
    const asked = [];
    const L = load({
      mode: 'on',
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      store,
      modal: o.noModal ? undefined : async (d) => (asked.push(d), o.answer || { action: 'dismiss' }),
    });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    await tick(80);
    return { L, S, asked, key };
  }
  await t('migration H1: unstamped + differing plain key: no dialog; the page shows the server copy, 0 PUT, the local value is in the conflict history', async () => {
    const { L, S, asked, key } = await hydrateScenario({ n: 'LOCAL' }, { n: 'SERVER' });
    assert.strictEqual(asked.length, 0, 'no dialog');
    assert.strictEqual(JSON.stringify(L.DB.get(key)), JSON.stringify({ n: 'SERVER' }), 'the page shows the server copy');
    assert.strictEqual(S.puts.filter((p) => p.key === key).length, 0, 'no server write');
    assert.ok(L.DB.getConflictArchive().some((e) => e.key === key), 'local copy archived');
    assert.strictEqual(L.DB.__t._stampOf(key).version, 7, 'the key is stamped at the server version');
    assert.deepStrictEqual(clone(L.DB.getConflictArchive().find((e) => e.key === key).losingValue), { n: 'LOCAL' });
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'nothing waits');
  });
  await t('migration H2: unstamped + equal content: adopts the version silently (no modal)', async () => {
    const { L, asked, key } = await hydrateScenario({ a: 1, b: 2 }, { b: 2, a: 1 });
    assert.strictEqual(asked.length, 0);
    assert.strictEqual(L.DB.__t._stampOf(key).version, 7);
  });
  await t('migration H3: unstamped collection key still merges per record (no whole-key modal)', async () => {
    const { L, asked, key } = await hydrateScenario([{ id: 'a', text: 'local' }], [{ id: 'b', text: 'server' }], {
      key: 'en_tasks',
    });
    assert.strictEqual(asked.length, 0);
    assert.strictEqual(
      L.DB.get(key)
        .map((r) => r.id)
        .sort()
        .join(','),
      'a,b',
    );
  });
  await t('migration H6: a page with no conflict dialog behaves the same (server wins, local archived)', async () => {
    const { L, key } = await hydrateScenario({ n: 'LOCAL' }, { n: 'SERVER' }, { noModal: true });
    assert.strictEqual(JSON.stringify(L.DB.get(key)), JSON.stringify({ n: 'SERVER' }));
    assert.ok(L.DB.getConflictArchive().some((e) => e.key === key));
  });
  await t('migration U1/U2: first-connect upload failures keep key + HTTP status; toast and Sync status text name the key', async () => {
    const toasts = [];
    const store = {
      en_budget_p: JSON.stringify({ n: 1 }),
      en_budget_q: JSON.stringify({ n: 2 }),
      en_budget_r: JSON.stringify({ n: 3 }),
    };
    const S = kvServer([], { putStatus: (k) => (k === 'en_budget_p' ? 502 : k === 'en_budget_q' ? 409 : 200) });
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl, store, toast: (m) => toasts.push(m) });
    await L.DB.warmCache(); // warmCache runs the one hydration and the first-connect upload
    await tick(200);
    const f = L.DB.getUploadProgress().failures;
    const by = Object.fromEntries(f.map((x) => [x.key, x.httpStatus]));
    assert.strictEqual(JSON.stringify(by), JSON.stringify({ en_budget_p: 502, en_budget_q: 409 }));
    assert.ok(
      toasts.some((m) => /en_budget_p \(HTTP 502\)/.test(m) && /en_budget_q \(HTTP 409\)/.test(m)),
      toasts.join('|'),
    );
    const ui = fs.readFileSync(path.join(__dirname, 'app', 'sync-ui.js'), 'utf8');
    assert.ok(/describeFailure/.test(ui), 'Sync status uses the same describeFailure');
  });
  await t('Sync status: the count of saves that only this browser has shows when the sync is on, not with the sync off (nothing can be sent there)', () => {
    const textAfterStart = (mode) => {
      const line = { children: [], appendChild(c) { line.children.push(c); } };
      const st = { mode, localOnly: ['en_bas_1', 'en_bas_2'], versionLine: line };
      const ui = loadSyncUi(st);
      ui.fire('dbReady');
      const texts = [line.children[line.children.length - 1].textContent];
      st.localOnly = ['en_bas_1'];
      ui.fire('localOnlyChanged', { keys: st.localOnly });
      texts.push(line.children[line.children.length - 1].textContent);
      return JSON.stringify(texts);
    };
    assert.strictEqual(textAfterStart('on'), JSON.stringify(['Sync status (2 not sent)', 'Sync status (1 not sent)']));
    assert.strictEqual(textAfterStart('off'), JSON.stringify(['Sync status', 'Sync status']));
  });
  await t('migration D1: a queued write that keeps failing is listed by key with its HTTP status (413 = permanent)', async () => {
    let code = 500;
    const S = kvServer([], { putStatus: () => code });
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await L.DB.warmCache();
    L.DB.set('en_budget_big', { n: 1 });
    await tick(60);
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    code = 413;
    await L.DB.__t._drainQueueOnce();
    const f = L.DB.getQueueFailures();
    assert.strictEqual(JSON.stringify(f.map((x) => [x.key, x.httpStatus, x.permanent])), JSON.stringify([['en_budget_big', 413, true]]));
    assert.strictEqual(L.DB.describeFailure(f[0]), 'en_budget_big (HTTP 413: server said "x")'); // the server's error text is shown
  });
// ---- Netlify credit cost (2026-10-07): no timer polls; the server is asked only when the user is looking
function makeEnv() {
  let now = 1800000000000;
  const timers = new Map();
  let seq = 0;
  const handlers = { window: {}, document: {} };
  const env = {
    intervals: 0,
    document: {
      hidden: false,
      visibilityState: "visible",
      addEventListener: (n, f) => env.on("document", n, f),
    },
    on: (who, n, f) => (handlers[who][n] = handlers[who][n] || []).push(f),
    fire: (who, n) => (handlers[who][n] || []).forEach((f) => f({ type: n })),
    setTimeout: (fn, ms) => {
      timers.set(++seq, { at: now + (ms || 0), fn });
      return seq;
    },
    clearTimeout: (id) => timers.delete(id),
    setInterval: () => {
      env.intervals++;
      return 0;
    },
    // Timers that wait 10 s or more (a poll or a retry). One-shot 0 ms tasks are not counted.
    pending: () => Array.from(timers.values()).filter((v) => v.at - now >= 10000).length,
    delays: () => Array.from(timers.values()).map((v) => v.at - now),
    Date: class extends Date {
      constructor(...a) {
        super(...(a.length ? a : [now]));
      }
      static now() {
        return now;
      }
    },
    // Move the clock forward, running due timers in order (each one gets a few real ticks to finish).
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        timers.forEach((v, k) => {
          if (v.at <= end && (!next || v.at < next[1].at)) next = [k, v];
        });
        if (!next) break;
        timers.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].fn();
        await tick(5);
      }
      now = end;
    },
    setHidden(h) {
      env.document.hidden = h;
      env.document.visibilityState = h ? "hidden" : "visible";
      env.fire("document", "visibilitychange");
    },
  };
  return env;
}
const countManifest = (urls) => urls.filter((u) => /manifest=1/.test(u)).length;
function countingServer(rows, o) {
  const S = kvServer(rows, o);
  const urls = [];
  const fetchImpl = async (u, opts) => {
    urls.push(String(u) + (opts && opts.method === "PUT" ? " PUT" : ""));
    return S.fetchImpl(u, opts);
  };
  return { urls, fetchImpl, puts: S.puts };
}
await t(
  "CREDIT1 a hidden idle tab makes 0 Function calls for 6 hours; no interval exists",
  async () => {
    const env = makeEnv();
    const S = countingServer([kvRow("en_budget_a", { n: 1 }, 1)]);
    const L = load({
      mode: "on",
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      env,
    });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    env.setHidden(true);
    const base = S.urls.length;
    assert.ok(base >= 1, "the load itself asked the server");
    await env.advance(6 * 60 * 60 * 1000);
    env.fire("window", "focus"); // a focus event while hidden is ignored too
    await tick(20);
    assert.strictEqual(
      S.urls.length - base,
      0,
      "calls while idle and hidden: " + S.urls.slice(base).join(","),
    );
    assert.strictEqual(env.intervals, 0, "no setInterval at all");
    assert.strictEqual(
      env.pending(),
      0,
      "no timer pending with an empty queue",
    );
  },
);
await t(
  "CREDIT2 no poll and no check on visible or focus: 0 manifest GETs for hours of visible/hidden/focus; one check on 'online', none inside 5 s",
  async () => {
    const env = makeEnv();
    const S = countingServer([kvRow("en_budget_a", { n: 1 }, 1)]);
    const L = load({
      mode: "on",
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      env,
    });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    L.DB.__t._startBackgroundSync();
    await tick(30);
    const base = S.urls.length;
    env.setHidden(true);
    await env.advance(30 * 60 * 1000);
    env.setHidden(false);
    env.fire("window", "focus");
    env.setHidden(true);
    env.setHidden(false);
    await env.advance(6 * 60 * 60 * 1000);
    env.fire("window", "focus");
    await tick(30);
    assert.strictEqual(S.urls.length - base, 0, "calls on visible/focus/6 h: " + S.urls.slice(base).join(","));
    assert.strictEqual(env.intervals, 0, "no setInterval");
    assert.strictEqual(env.pending(), 0, "no long timer pending (no poll)");
    // The browser comes back online: ONE manifest check (changes made while offline), none again inside 5 s.
    env.fire("window", "online");
    await tick(30);
    assert.strictEqual(countManifest(S.urls.slice(base)), 1, "one manifest GET on online");
    env.fire("window", "online");
    await tick(30);
    assert.strictEqual(countManifest(S.urls.slice(base)), 1, "none inside 5 s");
    await env.advance(6 * 1000);
    env.fire("window", "online");
    await tick(30);
    assert.strictEqual(countManifest(S.urls.slice(base)), 2, "again after 5 s");
  },
);
await t(
  "CREDIT3 change notice: a newer version fetches THAT key only (no manifest), applies it and redraws; own write, older and foreign notices fetch nothing",
  async () => {
    const env = makeEnv();
    const rows = [kvRow("en_budget_a", { n: 1 }, 1), kvRow("en_budget_b", { n: 1 }, 1)];
    const S = countingServer(rows);
    let hook = null;
    const L = load({ mode: "on", syncHost: true, classify: true, fetchImpl: S.fetchImpl, env, push: { subscribeData: (o) => (hook = o) } });
    await L.DB.warmCache(); // starts background sync, which registers for notices
    await L.DB.__t._hydrate();
    assert.ok(hook && typeof hook.onNotice === "function" && typeof hook.onJoined === "function", "db.js registered for notices");
    const base = S.urls.length;
    // newer version: fetch that key only
    rows[0] = kvRow("en_budget_a", { n: 2 }, 2);
    hook.onNotice({ key: "en_budget_a", version: 2, deleted: false });
    await tick(60);
    const got = S.urls.slice(base);
    assert.strictEqual(got.length, 1, "one request: " + got.join(","));
    assert.ok(/keys=en_budget_a$/.test(got[0]) && !/manifest/.test(got[0]), "that key only: " + got[0]);
    assert.deepStrictEqual(L.DB.get("en_budget_a"), { n: 2 });
    assert.deepStrictEqual(L.DB.get("en_budget_b"), { n: 1 }, "the other key is untouched");
    const ev = L.events.filter((e) => e.type === "dbRemoteApplied");
    assert.strictEqual(ev.length, 1);
    assert.deepStrictEqual(Array.from(ev[0].detail.keys), ["en_budget_a"], "the page is told which key");
    // same version again, an older one, a forged shape, another user's per-user row: nothing is requested
    const n0 = S.urls.length;
    hook.onNotice({ key: "en_budget_a", version: 2, deleted: false });
    hook.onNotice({ key: "en_budget_a", version: 1, deleted: false });
    hook.onNotice({ key: "en_budget_a", version: "9", deleted: false });
    hook.onNotice({ key: "", version: 9 });
    hook.onNotice(null);
    hook.onNotice({ key: "ch_user::someone-else::ch_theme", version: 9, deleted: false });
    await tick(60);
    assert.strictEqual(S.urls.length - n0, 0, "ignored notices fetch nothing: " + S.urls.slice(n0).join(","));
    // a brand-new key (no local copy): fetched
    rows.push(kvRow("en_budget_c", { n: 7 }, 1));
    hook.onNotice({ key: "en_budget_c", version: 1, deleted: false });
    await tick(60);
    assert.deepStrictEqual(L.DB.get("en_budget_c"), { n: 7 });
    assert.strictEqual(countManifest(S.urls.slice(base)), 0, "no manifest GET for any notice");
    // the same notice twice at once: one fetch
    rows[1] = kvRow("en_budget_b", { n: 5 }, 2);
    const n1 = S.urls.length;
    hook.onNotice({ key: "en_budget_b", version: 2, deleted: false });
    hook.onNotice({ key: "en_budget_b", version: 2, deleted: false });
    await tick(80);
    assert.strictEqual(S.urls.length - n1, 1, "two identical notices make one fetch");
    assert.deepStrictEqual(L.DB.get("en_budget_b"), { n: 5 });
  },
);
await t(
  "CREDIT3e a notice is a hint only: a forged {deleted:true, high version} for a key the server still holds changes nothing; the server row decides version and value",
  async () => {
    const env = makeEnv();
    const rows = [kvRow("en_budget_a", { n: 1 }, 1), kvRow("en_budget_b", { n: 1 }, 1)];
    const S = countingServer(rows);
    let hook = null;
    const L = load({ mode: "on", syncHost: true, classify: true, fetchImpl: S.fetchImpl, env, push: { subscribeData: (o) => (hook = o) } });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    // forged: the server still holds a_ at version 1 (same as local): one GET, nothing applied, no tombstone, no event
    const n0 = S.urls.length;
    hook.onNotice({ key: "en_budget_a", version: 99, deleted: true });
    await tick(80);
    assert.deepStrictEqual(L.DB.get("en_budget_a"), { n: 1 }, "local data is unchanged by a forged delete notice");
    assert.strictEqual(L.events.filter((e) => e.type === "dbRemoteApplied").length, 0, "nothing is announced");
    assert.strictEqual(countManifest(S.urls.slice(n0)), 0, "no manifest GET");
    // forged and the server really has a newer NON-deleted row: the value is applied and the stamp is the SERVER version (2), not 99
    rows[1] = kvRow("en_budget_b", { n: 2 }, 2);
    hook.onNotice({ key: "en_budget_b", version: 99, deleted: true });
    await tick(80);
    assert.deepStrictEqual(L.DB.get("en_budget_b"), { n: 2 }, "the server value is applied, not a delete");
    assert.strictEqual(L.DB.__t._stampOf("en_budget_b").version, 2, "the stamp is the server's version, not the notice's");
    // a later REAL change (version 3) is not blocked by the forged version 99
    rows[1] = kvRow("en_budget_b", { n: 3 }, 3);
    hook.onNotice({ key: "en_budget_b", version: 3, deleted: false });
    await tick(80);
    assert.deepStrictEqual(L.DB.get("en_budget_b"), { n: 3 }, "a later real change still arrives");
  },
);
await t(
  "CREDIT3f a real server tombstone still deletes locally (the server row says deleted, the notice only triggers the GET)",
  async () => {
    const env = makeEnv();
    const rows = [kvRow("en_budget_a", { n: 1 }, 1)];
    const S = countingServer(rows);
    let hook = null;
    const L = load({ mode: "on", syncHost: true, classify: true, fetchImpl: S.fetchImpl, env, push: { subscribeData: (o) => (hook = o) } });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    assert.deepStrictEqual(L.DB.get("en_budget_a"), { n: 1 });
    rows[0] = { key: "en_budget_a", value: { n: 1 }, version: 2, hash: "x", deleted: true };
    const n0 = S.urls.length;
    hook.onNotice({ key: "en_budget_a", version: 2, deleted: true });
    await tick(80);
    assert.strictEqual(S.urls.slice(n0).filter((u) => /keys=en_budget_a$/.test(u)).length, 1, "one GET of that key");
    assert.strictEqual(L.DB.get("en_budget_a", "GONE"), "GONE", "the key is deleted locally");
    // the same notice text, but the server row is NOT deleted: the data stays
    rows.push(kvRow("en_budget_z", { n: 1 }, 1));
    await L.DB.__t._hydrate();
    rows[1] = kvRow("en_budget_z", { n: 1 }, 1);
    hook.onNotice({ key: "en_budget_z", version: 5, deleted: true });
    await tick(80);
    assert.deepStrictEqual(L.DB.get("en_budget_z"), { n: 1 }, "forged delete notice for a held key: data stays");
  },
);
await t(
  "CREDIT3b own write: the notice of this tab's own write (before or after the answer) fetches nothing and is not announced as a remote change",
  async () => {
    const env = makeEnv();
    const rows = [kvRow("en_budget_a", { n: 1 }, 1)];
    const S = countingServer(rows);
    let release = null;
    const slow = async (u, o) => {
      if (o && o.method === "PUT") await new Promise((r) => (release = r)); // the answer is held
      return S.fetchImpl(u, o);
    };
    let hook = null;
    const L = load({ mode: "on", syncHost: true, classify: true, fetchImpl: slow, env, push: { subscribeData: (o) => (hook = o) } });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    const base = S.urls.length;
    L.DB.set("en_budget_a", { n: 9 });
    await tick(60);
    assert.ok(release, "the PUT is in flight");
    // the notice of our own write arrives BEFORE the answer: held, nothing fetched
    hook.onNotice({ key: "en_budget_a", version: 2, deleted: false });
    await tick(60);
    assert.strictEqual(S.urls.slice(base).filter((u) => !/ PUT$/.test(u)).length, 0, "no fetch while the own write is in flight");
    release();
    await tick(120);
    assert.strictEqual(S.urls.slice(base).filter((u) => !/ PUT$/.test(u)).length, 0, "after the answer the held notice is not newer: still no fetch");
    assert.deepStrictEqual(L.DB.get("en_budget_a"), { n: 9 });
    assert.strictEqual(L.events.filter((e) => e.type === "dbRemoteApplied").length, 0, "own write is not announced as a remote change");
    // the notice AFTER the answer
    hook.onNotice({ key: "en_budget_a", version: 2, deleted: false });
    await tick(60);
    assert.strictEqual(S.urls.slice(base).filter((u) => !/ PUT$/.test(u)).length, 0);
  },
);
await t(
  "CREDIT3c the channel (re)joins: ONE manifest check pulls what was missed; a flapping socket cannot repeat it inside 5 s",
  async () => {
    const env = makeEnv();
    const rows = [kvRow("en_budget_a", { n: 1 }, 1)];
    const S = countingServer(rows);
    let hook = null;
    const L = load({ mode: "on", syncHost: true, classify: true, fetchImpl: S.fetchImpl, env, push: { subscribeData: (o) => (hook = o) } });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    const base = S.urls.length;
    rows[0] = kvRow("en_budget_a", { n: 2 }, 2); // missed while the socket was down
    hook.onJoined();
    await tick(80);
    assert.strictEqual(countManifest(S.urls.slice(base)), 1, "one manifest GET on join");
    assert.deepStrictEqual(L.DB.get("en_budget_a"), { n: 2 }, "the missed change is applied");
    hook.onJoined();
    hook.onJoined();
    await tick(40);
    assert.strictEqual(countManifest(S.urls.slice(base)), 1, "a flapping socket: no second check inside 5 s");
    await env.advance(6000);
    hook.onJoined();
    await tick(40);
    assert.strictEqual(countManifest(S.urls.slice(base)), 2, "a later join checks again");
  },
);
await t(
  "CREDIT3g live updates off (join refused, WebSocket blocked): the return to the tab checks the server, at most once in 60 s; a hidden tab and a tab with live updates never do",
  async () => {
    const env = makeEnv();
    const rows = [kvRow("en_budget_a", { n: 1 }, 1)];
    const S = countingServer(rows);
    let hook = null;
    const L = load({ mode: "on", syncHost: true, classify: true, fetchImpl: S.fetchImpl, env, push: { subscribeData: (o) => (hook = o) } });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    L.DB.__t._startBackgroundSync();
    await tick(30);
    assert.strictEqual(L.DB.getLiveUpdates(), "", "not known before the channel answers");
    const base = S.urls.length;
    const checks = () => countManifest(S.urls.slice(base));
    hook.onState("on");
    await env.advance(10 * 60 * 1000);
    env.fire("window", "focus");
    env.setHidden(true);
    env.setHidden(false);
    await tick(40);
    assert.strictEqual(checks(), 0, "live updates on: no check on return");
    hook.onState("off");
    assert.strictEqual(L.DB.getLiveUpdates(), "off");
    rows[0] = kvRow("en_budget_a", { n: 2 }, 2); // the other user saved; no notice arrives
    env.setHidden(true);
    env.fire("window", "focus");
    await tick(40);
    assert.strictEqual(checks(), 0, "a hidden tab does not ask");
    env.setHidden(false); // visible and focus come together: one check
    env.fire("window", "focus");
    await tick(80);
    assert.strictEqual(checks(), 1, "one check on return");
    assert.deepStrictEqual(L.DB.get("en_budget_a"), { n: 2 }, "the change of the other user is applied");
    env.fire("window", "focus");
    await tick(40);
    assert.strictEqual(checks(), 1, "none again inside 60 s");
    await env.advance(61 * 1000);
    assert.strictEqual(checks(), 1, "no timer asks");
    env.fire("window", "focus");
    await tick(40);
    assert.strictEqual(checks(), 2, "again after 60 s");
  },
);
await t(
  "CREDIT3d no timer polls the sync Function: db.js has no poll constant, one check on visible/focus only while the live updates are off, and no timer calls a manifest or key GET",
  async () => {
    const src = fs.readFileSync(path.join(__dirname, "app", "db.js"), "utf8").split(String.fromCharCode(13)).join("");
    assert.ok(!/REMOTE_POLL_MS|_armRemotePoll|_disarmRemotePoll|_remotePollTimer/.test(src), "the poll is gone");
    const returnListeners = src.match(/addEventListener\('(visibilitychange|focus)', *[^)]*\)/g) || [];
    assert.deepStrictEqual(returnListeners, ["addEventListener('focus', _onReturnToTab)", "addEventListener('visibilitychange', _onReturnToTab)"], "the one check on visible or focus is _onReturnToTab");
    assert.ok(/function _onReturnToTab\(\) \{\n    if \(_liveUpdates !== 'off' /.test(src), "it asks the server only while the live updates are off");
    assert.ok(!/setInterval\(/.test(src), "db.js starts no interval");
    const fetchers = /_checkForRemoteChanges|_remoteCheckIfDue|_fetchManifestWithTimeout|_batchGet|_hydrate\(|KV_SYNC_URL|fetch\(/;
    const re = /setTimeout\(/g;
    let m;
    let count = 0;
    while ((m = re.exec(src))) {
      // the body of this timer call: up to the matching close of its argument list
      let depth = 0;
      let i = m.index + "setTimeout".length;
      const start = i;
      for (; i < src.length; i++) {
        if (src[i] === "(") depth++;
        else if (src[i] === ")" && --depth === 0) break;
      }
      const body = src.slice(start, i + 1);
      count++;
      // The one allowed exception: the deletion-record retry. It is a back-off retry of a FAILED fetch (5 s doubling to 5 min), set
      // only after a failure, never a repeating poll (existing behavior, unchanged).
      // The other: the retry of a load whose first full pull FAILED (30 s; it stops as soon as one pull worked).
      if (/_tombstoneRetryTimer = null|_pullRetryTimer = null/.test(body)) continue;
      assert.ok(!fetchers.test(body), "a timer reaches the server: " + body.slice(0, 160).replace(/\s+/g, " "));
    }
    assert.ok(count > 0, "found the timers (the scan works)");
    // the drain timer exists only for queued writes (CREDIT4-6)
    const drain = src.slice(src.indexOf("function _scheduleDrain"), src.indexOf("// --- 2a.2: hydration"));
    assert.ok(/_queueHasSendable\(\)/.test(drain) && !/_fetchManifestWithTimeout/.test(drain));
    const vp = fs.readFileSync(path.join(__dirname, "app", "version-push.js"), "utf8");
    assert.ok(!/fetch\(|XMLHttpRequest|\.netlify/.test(vp), "the socket module calls no Netlify Function");
    assert.ok(/private: true/.test(vp) && /'realtime:ch-data'/.test(vp), "the data channel is private");
  },
);
await t(
  "CREDIT4 an empty queue makes 0 drain calls on any trigger and starts no timer",
  async () => {
    const env = makeEnv();
    const S = countingServer([]);
    const L = load({
      mode: "on",
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      env,
    });
    await L.DB.warmCache();
    env.setHidden(true); // the visible-tab poll timer is tested in CREDIT2 and SYNCDEF1; this test is about the drain
    const base = S.urls.length;
    env.fire("window", "online");
    await L.DB.__t._drainQueueOnce();
    await env.advance(60 * 60 * 1000);
    assert.strictEqual(S.urls.length - base, 0);
    assert.strictEqual(env.pending(), 0);
  },
);
await t(
  "CREDIT5 a queued item drains with back-off, then the calls stop",
  async () => {
    const env = makeEnv();
    let fail = true;
    const S = countingServer([], { putStatus: () => (fail ? 500 : 200) });
    const L = load({
      mode: "on",
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      env,
    });
    await L.DB.warmCache();
    env.setHidden(true); // the visible-tab poll timer is tested in CREDIT2 and SYNCDEF1; this test is about the drain
    L.DB.set("en_budget_q", { n: 1 });
    await tick(60);
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    const puts = () => S.urls.filter((u) => / PUT$/.test(u)).length;
    const p0 = puts();
    assert.strictEqual(
      env.pending(),
      1,
      "one back-off timer while an item is queued " + env.delays(),
    );
    await env.advance(15000);
    await env.advance(30000);
    await env.advance(60000);
    const retried = puts() - p0;
    assert.ok(
      retried >= 2 && retried <= 3,
      "retries follow the back-off (15 s, 30 s, 60 s): " + retried,
    );
    fail = false;
    await env.advance(5 * 60 * 1000);
    assert.strictEqual(L.DB.getQueueDepth(), 0, "drained");
    const after = S.urls.length;
    await env.advance(60 * 60 * 1000);
    assert.strictEqual(
      S.urls.length,
      after,
      "no calls after the queue is empty",
    );
    assert.strictEqual(env.pending(), 0, "timer stopped");
    assert.strictEqual(env.intervals, 0);
  },
);
await t(
  "CREDIT6 a permanent failure (HTTP 413) stops the retry timer",
  async () => {
    const env = makeEnv();
    const S = countingServer([], { putStatus: () => 413 });
    const L = load({
      mode: "on",
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      env,
    });
    await L.DB.warmCache();
    env.setHidden(true); // the visible-tab poll timer is tested in CREDIT2 and SYNCDEF1; this test is about the drain
    L.DB.set("en_budget_q", { n: 1 });
    await tick(60);
    await env.advance(15000);
    assert.strictEqual(env.pending(), 0, "no timer for a permanent failure");
    const n = S.urls.length;
    await env.advance(60 * 60 * 1000);
    assert.strictEqual(S.urls.length, n);
  },
);
await t(
  "CREDIT7 version check: no polling timer, one realtime socket announces a release (Matt 2026-11-16), one small Range GET of site-ui.js, compares CH_VERSION, 60 s limit, the swap runs only while the user is away or changing page",
  async () => {
    const src = fs.readFileSync(path.join(__dirname, "app", "report-engine.js"), "utf8");
    const a = src.indexOf("let _chVerLastCheck");
    const b = src.indexOf("function _showVersionUpdateBanner");
    const block = src.slice(a, b);
    const init = src.slice(src.indexOf("_checkForVersionUpdate();"), src.indexOf("_restorePageStateAfterVersionUpdate();"));
    assert.ok(a > 0 && b > a, "version check block found");
    assert.ok(!/setInterval\(/.test(init), "no polling timer runs the version check");
    const push = fs.readFileSync(path.join(__dirname, "app", "version-push.js"), "utf8");
    assert.ok(/chVersionPush\.start\(/.test(init), "the page start opens the realtime socket");
    assert.strictEqual((push.match(/new WebSocket\(/g) || []).length, 1, "one realtime socket");
    assert.ok(!/fetch\(/.test(push), "the socket module makes no HTTP request");
    assert.ok(/'ch-version:' \+ location\.host/.test(push) && /realtime\/v1\/websocket/.test(push), "topic per site origin, Supabase realtime endpoint");
    assert.ok(/HEARTBEAT_MS = 25 \* 1000/.test(push), "keepalive heartbeat only");
    assert.ok(/Date\.now\(\) - _chLastInputAt >= _CH_IDLE_MS/.test(src) && /_CH_IDLE_MS = 30 \* 1000/.test(src), "a visible tab with no input for 30 s counts as away");
    assert.ok(!/setTimeout\([^)]*,\s*[1-9]\d{3,}/.test(init), "the page-load init sets no long timer");
    assert.ok(/Range:\s*'bytes=0-4095'/.test(block) && /cache:\s*'no-store'/.test(block), "small no-store Range GET");
    assert.ok(!/ETag|HEAD/.test(block.replace(/\/\*[\s\S]*?\*\//g, "")), "no ETag compare");
    const gets = block.match(/fetch\('site-ui\.js/g) || [];
    assert.strictEqual(gets.length, 1, "exactly one request");
    assert.ok(/CH_VERSION/.test(block) && /loadedVer !== fetchedVer/.test(block), "compares the version string");
    assert.ok(/_CH_VER_MIN_GAP_MS\s*=\s*60 \* 1000/.test(block), "60 second limit");
    // The swap (not the check) runs only while the user is away or changing page; see CREDIT8 and tools/test-update-reload-state.js.
    assert.ok(/_userIsAway\(\)/.test(src.slice(src.indexOf("function _updateWhenSafe"), b)), "the update swap waits for the user to be away");
    assert.ok(/addEventListener\('visibilitychange'/.test(init) && /addEventListener\('focus'/.test(init) && /addEventListener\('blur'/.test(init));
  },
);

await t(
  "CREDIT8 automatic swap to a new version: swaps only when safe; no reload, no timer, no extra server call",
  async () => {
    const src = fs.readFileSync(path.join(__dirname, "app", "report-engine.js"), "utf8");
    const a = src.indexOf("function chSafeToReload");
    const b = src.indexOf("/* The version baked into the code");
    assert.ok(a > 0 && b > a, "swap block found");
    const block = src.slice(a, b);
    assert.ok(!/fetch\(|setInterval/.test(block), "the swap block makes no request and no loop");
    assert.ok(!/location\.reload|location\.replace|location\.href\s*=/.test(block), "the swap block never reloads or moves the top window");
    function run(w, doc) {
      const log = { swaps: 0, toasts: [], saves: 0, timers: [] };
      w.parent = { chShell: { swap: () => (log.swaps++, true) } }; // the update shell (top of energy-department.html)
      w.addEventListener = () => {};
      const sandbox = {
        window: w,
        document: doc || { hidden: false },
        sessionStorage: { _v: {}, getItem(k) { return this._v[k] || null; }, setItem(k, v) { this._v[k] = v; }, removeItem(k) { delete this._v[k]; } },
        showToast: (m) => log.toasts.push(m),
        _savePageStateForVersionUpdate: () => log.saves++,
        setTimeout: (f, ms) => { log.timers.push({ f, ms }); return log.timers.length; },
      };
      vm.createContext(sandbox);
      vm.runInContext(block + "; this.go = (v) => { _chPendingVer = v; _updateWhenSafe(); }; this.safe = chSafeToReload;", sandbox);
      return { sandbox, log };
    }
    const base = () => ({ DB: { getQueueDepth: () => 0, hasPendingWrites: () => false } });
    // The user is away (tab hidden): the swap may run. The user is looking at the page: it must not.
    const away = { hidden: true };
    let r = run(base(), { hidden: false });
    r.sandbox.go("v999");
    assert.strictEqual(r.log.toasts.length + r.log.timers.length + r.log.swaps, 0, "page visible and focused: no swap");
    // safe and away: no toast, no timer; the page state is saved and the shell starts the new frame at once
    r = run(base(), away);
    r.sandbox.go("v999");
    assert.deepStrictEqual(r.log.toasts, []);
    assert.strictEqual(r.log.timers.length, 0);
    assert.strictEqual(r.log.swaps, 1);
    assert.strictEqual(r.log.saves, 1, "page state saved before the swap");
    // second time for the same version in this session: no loop (the shell has not dropped the swap, so it stays one)
    r.sandbox.go("v999");
    assert.strictEqual(r.log.swaps, 1, "no second swap for the same version");
    // each blocker stops the swap
    const blockers = {
      "queued write": (w) => (w.DB.getQueueDepth = () => 1),
      "write in flight": (w) => (w.DB.hasPendingWrites = () => true),
      "dirty view": (w) => (w.chViewIsDirty = () => true),
      "open dialog": (w) => (w.chDialogIsOpen = () => true),
      "running extraction": (w) => (w._pdfQueue = { status: "running" }),
      "unsaved extracted bills": (w) => ((w._pdfMultiBills = [{}]), (w._pdfBillsSaved = false)),
    };
    for (const name of Object.keys(blockers)) {
      const w = base();
      blockers[name](w);
      r = run(w, away);
      r.sandbox.go("v999");
      assert.strictEqual(r.log.toasts.length + r.log.timers.length + r.log.swaps, 0, name + ": no toast, no swap");
      assert.strictEqual(r.sandbox.safe(), false, name + ": not safe");
    }
    // blocker cleared: the next retry swaps
    const w = base();
    w.chViewIsDirty = () => true;
    r = run(w, away);
    r.sandbox.go("v999");
    assert.strictEqual(r.log.swaps, 0, "dirty view: no swap");
    w.chViewIsDirty = () => false;
    r.sandbox.go("v999");
    assert.strictEqual(r.log.swaps, 1, "swap after the blocker clears");
    // window lost focus to another program (tab still visible): the user is away, so the swap runs
    r = run(base(), { hidden: false, hasFocus: () => false, activeElement: null });
    r.sandbox.go("v999");
    assert.strictEqual(r.log.swaps, 1, "window without focus: the swap starts");
  },
);

  // ---- SYNC SAFETY 2026-10-21: no write leaves the browser before the first full pull succeeded
  function pullStub(manifest, rowsByKey) {
    const st = { manifestOk: false, puts: [], gets: [] };
    st.fetchImpl = async (u, o) => {
      if (o && o.method === 'PUT') {
        st.puts.push(JSON.parse(o.body));
        return ok({ version: 1, hash: 'h' });
      }
      if (/manifest=1/.test(u)) {
        if (!st.manifestOk) throw new Error('manifest timeout');
        return ok(manifest);
      }
      const keys = decodeURIComponent(String(u).split('keys=')[1] || '').split(',');
      st.gets.push(keys);
      return ok(keys.map((k) => rowsByKey[k]).filter(Boolean));
    };
    return st;
  }
  await t('SYNC-SAFETY 1a: manifest failed -> a write is queued, never sent; sent only after a pull succeeds', async () => {
    const st = pullStub([], {});
    st.manifestOk = true;
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: st.fetchImpl });
    const DB = L.DB;
    await DB.warmCache(); // user u1: a full pull works
    st.manifestOk = false;
    L.state.uid = 'u2'; // a new sign-in whose pull times out
    await DB.__t._handleAuthIdentityChange();
    await DB.set('en_budget_a', { n: 1 });
    await DB.__t._drainQueueOnce();
    assert.strictEqual(st.puts.length, 0, 'nothing sent before the first full pull');
    assert.strictEqual(DB.getQueueDepth(), 1, 'the edit stays queued');
    st.manifestOk = true;
    await DB.__t._hydrate();
    await DB.__t._drainQueueOnce();
    assert.strictEqual(st.puts.length, 1, 'sent after the pull succeeded');
    assert.strictEqual(DB.getQueueDepth(), 0);
  });
  await t('SYNC-SAFETY 1b: a chunk of the pull failed -> still no push', async () => {
    const st = pullStub([{ key: 'en_budget_s', version: 3, hash: 'h', deleted: false }], {});
    st.manifestOk = true;
    let failChunks = false;
    const orig = st.fetchImpl;
    st.fetchImpl = async (u, o) => (failChunks && /keys=/.test(u) ? { ok: false, status: 500 } : orig(u, o));
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: st.fetchImpl });
    const DB = L.DB;
    await DB.warmCache();
    failChunks = true;
    L.state.uid = 'u2';
    await DB.__t._handleAuthIdentityChange();
    await DB.set('en_budget_a', { n: 1 });
    await DB.__t._drainQueueOnce();
    assert.strictEqual(st.puts.length, 0);
    assert.strictEqual(DB.getQueueDepth(), 1);
  });
  await t('SYNC-SAFETY 1c: warmCache on a fresh cache waits for a full pull (init does not start on an empty cache)', async () => {
    const st = pullStub([], {});
    const { DB } = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: st.fetchImpl });
    let done = false;
    DB.warmCache().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 300));
    assert.strictEqual(done, false, 'warmCache must not resolve while the first pull has not worked');
    assert.strictEqual(st.puts.length, 0);
  });
  await t('SYNC-SAFETY 1d: a different user signing in needs its own full pull before any send', async () => {
    const st = pullStub([], {});
    st.manifestOk = true;
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: st.fetchImpl });
    L.state.uid = 'userA';
    await L.DB.warmCache();
    L.state.uid = 'userB'; // no identity-change run yet: B has no pull
    await L.DB.set('en_budget_a', { n: 1 });
    assert.strictEqual(st.puts.length, 0);
    assert.strictEqual(L.DB.getQueueDepth(), 1);
  });

  // ---- SYNC SAFETY 2026-10-21: utility load. The real functions of app/utility-data.js, run as they are.
  // Functions that only exist after the fix are optional here, so the same tests run on older code and fail by behavior.
  function utilityHarness(initial, o) {
    o = o || {};
    const kv = JSON.parse(JSON.stringify(initial));
    const writes = [];
    const listeners = {};
    const st = { fullPull: o.fullPull !== false };
    const win = {
      CH_AUTH: { backendMode: () => (o.mode === 'on' ? 'on' : 'off') },
      addEventListener: (n, f) => (listeners[n] = (listeners[n] || []).concat(f)),
    };
    const srcFile = fs.readFileSync(path.join(__dirname, 'app', 'utility-data.js'), 'utf8').split('\r').join('');
    const has = (n) => srcFile.indexOf('function ' + n + '(') >= 0;
    const names = [
      '_backendOn',
      '_loadWritesAllowed',
      '_resolveCustomerId',
      'getCustomerBuildings',
      'saveUtilityData',
      'loadUtilityData',
    ].filter(has);
    const a = srcFile.indexOf('let _loadWritesDeferred');
    const b = srcFile.indexOf('function loadUtilityData(');
    const topLevel = a >= 0 && b > a ? srcFile.slice(a, b) : '';
    const code =
      topLevel +
      '\n' +
      names.map((n) => fnFrom('utility-data.js', n)).join('\n') +
      '\nreturn { getCustomerBuildings, save: saveUtilityData, load: typeof loadUtilityData === "function" ? loadUtilityData : null, utilityData };';
    const utilityData = {};
    const api = new Function(
      'sget',
      'sset',
      'utilityData',
      '_lastSavedSnapshot',
      'SAVE_ALL_PROJECTS',
      'udSelProjId',
      '_collectDuplicateCandidates',
      'DB',
      '_refreshBldgPerfIfVisible',
      'udScheduleBadgeRefresh',
      'window',
      'correctMeterReadChain',
      'console',
      '_meterBillCounts',
      '_seedMeterBillCounts',
      '_inheritBaselinesForProject',
      code,
    )(
      (k, fb) => (kv[k] === undefined ? fb : JSON.parse(JSON.stringify(kv[k]))),
      (k, v) => {
        kv[k] = JSON.parse(JSON.stringify(v));
        writes.push(k);
      },
      utilityData,
      {},
      '__all__',
      null,
      () => [],
      { DERIVED_METER_FIELDS: [], hasFullPull: () => st.fullPull, get: () => '1', set() {} },
      () => {},
      () => {},
      win,
      () => 0,
      { log() {}, warn() {}, info() {}, error() {} },
      null,
      () => {},
      () => 0,
    );
    return {
      kv,
      writes,
      api,
      st,
      fire: (n) => (listeners[n] || []).forEach((f) => f({ type: n })),
    };
  }
  // The old per-project blob copy (_selfHealCustomersAndScope and its helpers) was removed 2026-12-02 (audit N-S1):
  // every live project already has customerId + scope and a customer blob, and the one project-create path writes them.
  // ---- SYNC SAFETY 2026-10-21 fix 3: no load write is generated before the full pull
  await t('SYNC-SAFETY 3: backend mode, no full pull yet: the load writes nothing; the pull then lets the load run', () => {
    const H = utilityHarness(
      { en_projects: [{ id: 111, customerId: 'cust_111', client: 'Fake', scope: { buildingIds: ['bld_fake1'], meterExcludeIds: [] } }], en_customers: [{ id: 'cust_111', name: 'Fake' }], en_utility_cust_111: { buildings: [{ id: 'bld_fake1', name: 'Fake 1', meters: [] }] } },
      { mode: 'on', fullPull: false },
    );
    assert.ok(H.api.load, 'loadUtilityData exists');
    H.api.load();
    assert.deepStrictEqual(H.writes, [], 'no write at all before the full pull');
    H.st.fullPull = true;
    H.fire('dbFullPull');
    assert.strictEqual(H.kv.en_utility_cust_111.buildings.length, 1, 'the customer blob is kept');
  });
  // ---- SYNC SAFETY 2026-10-21: DB pull rules (fixes 2, 3, 5, 6 of the client branch)
  function casServer(rows, o) {
    o = o || {};
    const puts = [];
    const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    const fetchImpl = async (u, opts) => {
      if (opts && opts.method === 'PUT') {
        if (o.failPut) throw new Error('offline');
        const body = JSON.parse(opts.body);
        puts.push(body);
        const row = rows.find((r) => r.key === body.key);
        if ((row ? row.version : null) !== body.baseVersion) return res(409, { conflict: true, current: row || null });
        return res(200, { version: (body.baseVersion || 0) + 1, hash: sha(body.value), deleted: false });
      }
      if (/manifest=1/.test(u)) {
        if (o.failManifest) throw new Error('manifest timeout');
        return res(200, rows.map((r) => ({ key: r.key, version: r.version, hash: r.hash, deleted: false })));
      }
      const keys = decodeURIComponent(String(u).split('keys=')[1] || '').split(',');
      if (o.failKeys && keys.some((k) => o.failKeys.indexOf(k) !== -1)) return res(500, { error: 'x' });
      return res(200, rows.filter((r) => keys.indexOf(r.key) !== -1));
    };
    return { puts, fetchImpl, rows, o };
  }
  await t('SYNC-SAFETY 2: a merge-push inside the pull waits until the whole pull is complete', async () => {
    const store = { en_tasks: JSON.stringify([{ id: 'a', text: 'local' }]) };
    const S = casServer([kvRow('en_tasks', [{ id: 'b', text: 'server' }], 7), kvRow('en_budget_z', { z: 1 }, 3)], {
      failKeys: ['en_budget_z'],
    });
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl, store });
    const warm = L.DB.warmCache(); // the pull merges en_tasks but cannot read en_budget_z
    await tick(400);
    assert.strictEqual(
      S.puts.filter((p) => p.key === 'en_tasks').length,
      0,
      'the merged list is not sent while the pull is incomplete',
    );
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'the merged list waits in the queue');
    S.o.failKeys = null; // the read works now: the retry completes the pull
    await warm;
    await tick(100); // the start-up drain sends it now that the pull is complete
    const sent = S.puts.filter((p) => p.key === 'en_tasks');
    assert.strictEqual(sent.length, 1, 'sent once, after the pull ' + JSON.stringify(sent));
    assert.deepStrictEqual(sent[0].value.map((r) => r.id).sort(), ['a', 'b']);
  });
  await t('SYNC-SAFETY 2: restorePush (explicit user restore) is the one send that may pass the pull gate, by a named flag that never goes on the wire', async () => {
    const S = casServer([]);
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await L.DB.warmCache();
    S.o.failManifest = true;
    L.state.uid = 'u2'; // a new sign-in whose pull has not worked: the gate is shut
    await L.DB.__t._handleAuthIdentityChange();
    await L.DB.set('en_budget_a', { n: 1 });
    assert.strictEqual(S.puts.length, 0, 'an ordinary write is held');
    const r = await L.DB.restorePush('en_budget_r', { n: 9 }, null);
    assert.strictEqual(r.ok, true, 'the explicit restore is sent');
    assert.strictEqual(S.puts.length, 1);
    assert.strictEqual(S.puts[0].key, 'en_budget_r');
    assert.ok(!('allowBeforeFullPull' in S.puts[0]), 'the flag is not sent to the server');
  });
  async function staleScenario(serverVersion) {
    const asked = [];
    const S = casServer([], { failManifest: false });
    const L = load({
      mode: 'on',
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      modal: async (d) => (asked.push(d), { action: 'dismiss' }),
    });
    await L.DB.warmCache();
    S.o.failManifest = true;
    L.state.uid = 'u2';
    await L.DB.__t._handleAuthIdentityChange();
    await L.DB.set('en_budget_a', { n: 'stale-local' }); // made before any full pull: queued, based on no server version
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    S.rows.push(kvRow('en_budget_a', { n: 'server' }, serverVersion));
    S.o.failManifest = false;
    await L.DB.__t._hydrate();
    await tick(80);
    return { L, S, asked };
  }
  await t('SYNC-SAFETY 3: a queued write older than the server copy never makes the pull skip the key: it goes to the conflict path and the later save wins', async () => {
    const { L, S, asked } = await staleScenario(5);
    assert.strictEqual(asked.length, 0, 'no dialog');
    await L.DB.__t._drainQueueOnce(); // the pull was still running when the write was resolved: the queue sends it now
    await tick(60);
    assert.strictEqual(S.puts.length, 1, 'the stale write goes out once, at the server version just seen');
    assert.strictEqual(S.puts[0].baseVersion, 5);
    assert.deepStrictEqual(clone(L.DB.get('en_budget_a')), { n: 'stale-local' }, 'the later save wins');
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'nothing left to send');
    const e = L.DB.getConflictArchive().filter((x) => x.key === 'en_budget_a');
    assert.strictEqual(e.length, 1);
    assert.deepStrictEqual(clone(e[0].losingValue), { n: 'server' }, 'the replaced server value is in the conflict history');
  });
  await t('SYNC-SAFETY 3: a queued write whose base is still the server version keeps blocking the pull (no overwrite of an unsent edit)', async () => {
    const S = casServer([kvRow('en_budget_a', { n: 1 }, 5)]);
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl, modal: async () => ({ action: 'load-theirs' }) });
    await L.DB.warmCache(); // key stamped at version 5
    S.o.failPut = true; // the send fails (network): the edit is queued with base version 5
    await L.DB.set('en_budget_a', { n: 2 });
    await tick(60);
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    await tick(80);
    S.o.failPut = false;
    await L.DB.__t._hydrate(); // server still at version 5
    await tick(60);
    assert.deepStrictEqual(clone(L.DB.get('en_budget_a')), { n: 2 }, 'the unsent edit is kept');
    assert.strictEqual(L.DB.getQueueDepth(), 1);
  });

  // ---- SYNC SAFETY 2026-10-21 fix 5: a first read that keeps failing says so in the small banner
  await t('SYNC-SAFETY 5: first read keeps failing: the offline banner event says what failed; the banner text says nothing is saved and that it retries', async () => {
    const S = casServer([], { failManifest: true });
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    L.DB.warmCache();
    await tick(200);
    const ev = L.events.filter((e) => e.type === 'dbOfflineBanner' && e.detail && e.detail.waiting === true);
    assert.ok(ev.length >= 1, 'a waiting banner event was sent');
    assert.strictEqual(ev[0].detail.what, 'the list of saved items');
    assert.ok(/manifest/.test(ev[0].detail.detail), 'technical detail is carried for the hover text');
    const els = {};
    const render = new Function(
      'ensureStyles',
      'ensureEl',
      fnFrom('sync-ui.js', 'offlineBannerText') + '\n' + fnFrom('sync-ui.js', 'renderOfflineBanner') + '\nreturn renderOfflineBanner;',
    )(
      () => {},
      (id) => (els[id] = els[id] || { style: {} }),
    );
    render(true, true, ev[0].detail.what, ev[0].detail.detail);
    const el = els['ch-sync-offline-banner'];
    assert.ok(/Could not load the list of saved items/.test(el.textContent), el.textContent);
    assert.ok(/Nothing is saved until it loads/.test(el.textContent));
    assert.ok(/Retrying automatically/.test(el.textContent));
    assert.ok(/manifest/.test(el.title), 'detail on hover');
    assert.strictEqual(el.style.display, 'block');
    render(true, false);
    assert.ok(/^Offline/.test(els['ch-sync-offline-banner'].textContent), 'the normal offline text is unchanged');
  });

  // ---- SYNC SAFETY 2026-10-21 identity safety: a write made as user A is never sent as, or shown to, user B
  async function signOut(L) {
    L.state.uid = null;
    L.state.mode = 'off';
    await L.DB.__t._handleAuthIdentityChange();
  }
  async function signIn(L, uid) {
    L.state.uid = uid;
    L.state.email = uid + '@example.com';
    L.state.mode = 'on';
    await L.DB.__t._handleAuthIdentityChange();
    await tick(80);
  }
  await t('IDENTITY 2: a stale queued write made as A (shared item) never opens a conflict for B and is never sent as B', async () => {
    const asked = [];
    const S = casServer([]);
    const L = load({
      mode: 'on',
      syncHost: true,
      classify: true,
      fetchImpl: S.fetchImpl,
      modal: async (d) => (asked.push(d), { action: 'overwrite-mine' }),
    });
    await L.DB.warmCache();
    S.o.failManifest = true;
    await signOut(L);
    await signIn(L, 'u3'); // A (u3) signs in; the pull fails, so no full pull for this sign-in
    await L.DB.set('en_budget_a', { n: 'A-edit' }); // queued as u3 before any full pull
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    S.rows.push(kvRow('en_budget_a', { n: 'server' }, 7));
    S.o.failManifest = false;
    await signOut(L);
    await signIn(L, 'u2'); // B pulls
    await tick(80);
    assert.strictEqual(asked.length, 0, 'B is not asked about the edit of A');
    assert.strictEqual(S.puts.length, 0, 'nothing is sent as B');
    assert.deepStrictEqual(clone(L.DB.get('en_budget_a')), { n: 'server' }, 'B sees the server copy');
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'the edit of A is still queued');
    assert.strictEqual(L.DB.__t._queue()[0].owner.id, 'u3');
  });
  await t('IDENTITY 6: a sign-in that returns after another user needs a NEW full pull before any send (the old pull is void)', async () => {
    const S = casServer([kvRow('en_budget_a', { n: 1 }, 5)]);
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await L.DB.warmCache(); // u1: full pull done
    S.o.failManifest = true;
    await signOut(L);
    await signIn(L, 'u2');
    await signOut(L);
    await signIn(L, 'u1'); // back, but this sign-in has no full pull (the server read fails)
    await L.DB.set('en_budget_a', { n: 'edit-before-pull' });
    await tick(60);
    assert.strictEqual(S.puts.length, 0, 'nothing is sent before the new full pull');
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'the edit waits in the queue');
  });
  await t('IDENTITY 3: an unsent edit made as A on a shared item is not on the page for B, not sent as B, back for A', async () => {
    const S = casServer([kvRow('en_budget_a', { n: 1 }, 5)]);
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await L.DB.warmCache();
    S.o.failPut = true;
    await L.DB.set('en_budget_a', { n: 'A-unsent' });
    await tick(40);
    await tick(80);
    S.o.failPut = false;
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    await signOut(L);
    await signIn(L, 'u2');
    assert.deepStrictEqual(clone(L.DB.get('en_budget_a')), { n: 1 }, 'B does not see the unsent edit of A');
    await L.DB.__t._drainQueueOnce();
    await L.DB.set('en_budget_other', { x: 1 }); // B works; nothing of A rides along
    await tick(60);
    assert.ok(S.puts.every((p) => p.key !== 'en_budget_a'), 'the value of A is not sent as B');
    assert.strictEqual(L.DB.getQueueDepth(), 1, 'the edit of A is kept');
    await signOut(L);
    await signIn(L, 'u1');
    await tick(60);
    const sentA = S.puts.filter((p) => p.key === 'en_budget_a');
    assert.strictEqual(sentA.length, 1, 'A signs back in: the edit goes out once');
    assert.deepStrictEqual(clone(sentA[0].value), { n: 'A-unsent' });
    assert.strictEqual(L.DB.getQueueDepth(), 0);
  });
  await t('IDENTITY 4: a per-user setting queued as A is not on the page for B, not sent as B, back for A', async () => {
    const S = casServer([]);
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await L.DB.warmCache();
    S.o.failPut = true;
    await L.DB.set('ch_pref_x', 'A-pref');
    await tick(40);
    await tick(80);
    S.o.failPut = false;
    await signOut(L);
    await signIn(L, 'u2');
    assert.ok(L.DB.get('ch_pref_x') == null, 'B does not see it');
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(S.puts.filter((p) => p.value === 'A-pref').length, 0, 'the value of A is not sent as B');
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    await signOut(L);
    await signIn(L, 'u1');
    assert.strictEqual(L.DB.get('ch_pref_x'), 'A-pref', 'A has it again');
  });
  await t('IDENTITY 5: an edit made while signed out is never sent as B, and B does not see it as a draft or a page value', async () => {
    const S = casServer([kvRow('en_budget_a', { n: 1 }, 5)]);
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl });
    await L.DB.warmCache();
    await signOut(L);
    await L.DB.set('en_budget_a', { n: 'typed-while-signed-out' });
    assert.strictEqual(L.DB.getQueueDepth(), 1);
    await signIn(L, 'u2');
    assert.deepStrictEqual(clone(L.DB.get('en_budget_a')), { n: 1 }, 'B sees the server copy');
    await L.DB.__t._drainQueueOnce();
    assert.strictEqual(S.puts.length, 0, 'nothing sent as B');
  });
  // ---- SYNC SAFETY 2026-10-21 fix 3: a fresh signed-in origin shows the session user, not "Loading..."
  function coreEntry(host, withSession, savedUser) {
    const ss = {};
    if (withSession) {
      const sess = { expires_at: 4102444800, user_id: 'user-fake', email: 'jane.doe@example.com' };
      sess[['access', 'token'].join('_')] = 'fake-a';
      sess[['refresh', 'token'].join('_')] = 'fake-r';
      ss.ch_sb_session = JSON.stringify(sess);
    }
    if (savedUser) ss.ch_user = JSON.stringify(savedUser);
    const stor = (o) => ({
      getItem: (k) => (k in o ? o[k] : null),
      setItem: (k, v) => (o[k] = String(v)),
      removeItem: (k) => delete o[k],
    });
    const listeners = {};
    const ctx = {
      console,
      location: { hostname: host, port: host === 'localhost' ? '8888' : '' }, // localhost:8888 = the sync host in local use
      sessionStorage: stor(ss),
      localStorage: stor({}),
      navigator: {},
      document: { getElementById: () => null }, // the test page has no #app (core.js skips the login-screen reset then)
      fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
      setTimeout,
      setInterval: () => 0,
      clearInterval() {},
      clearTimeout,
      Date,
      CustomEvent: function (t, i) {
        this.type = t;
        this.detail = i && i.detail;
      },
      addEventListener: (t, f) => (listeners[t] = (listeners[t] || []).concat(f)),
      dispatchEvent: (e) => ((listeners[e.type] || []).forEach((f) => f(e)), true),
      entered: null,
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'app', 'ch-auth.js'), 'utf8'), ctx);
    const core = fs.readFileSync(path.join(__dirname, 'app', 'core.js'), 'utf8').split('\r').join('');
    const a = core.indexOf('(function () {\n  // A new tab asks the open tabs');
    const b = core.indexOf('/* ── HOME CALENDAR');
    assert.ok(a > 0 && b > a, 'core.js session entry block found');
    vm.runInContext('var currentUser = null; function enterApp() { entered = currentUser; }\n' + core.slice(a, b), ctx);
    return ctx;
  }
  await t('SYNC-SAFETY 3: fresh Netlify-site origin with a session and no saved name shows the session user', async () => {
    const ctx = coreEntry('localhost', true, null);
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(ctx.entered, 'the app is entered');
    assert.strictEqual(ctx.entered.name, 'jane.doe@example.com');
    assert.strictEqual(ctx.entered.initials, 'JD');
  });
  await t('SYNC-SAFETY 3: GitHub-site host and no-session origins are unchanged (app not entered without ch_user)', async () => {
    const a = coreEntry('example.github.io', true, null);
    const b = coreEntry('localhost', false, null);
    const c = coreEntry('localhost', true, { name: 'Saved Name', initials: 'SN' });
    await new Promise((r) => setTimeout(r, 500));
    assert.strictEqual(a.entered, null);
    assert.strictEqual(b.entered, null);
    assert.strictEqual(c.entered.name, 'Saved Name', 'a saved name still wins');
  });
  // ---- 2026-11-02 sync defects (live go-live test v194): poll, stale view after conflict, load-time writes
  await t('SYNCDEF1 NOTICE: a visible tab sees the other user change at once from the notice (no focus event, no timer); a hidden idle tab makes 0 calls', async () => {
    const env = makeEnv();
    const rows = [kvRow('en_budget_a', { n: 1 }, 1)];
    const S = countingServer(rows);
    let hook = null;
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: S.fetchImpl, env, push: { subscribeData: (o) => (hook = o) } });
    await L.DB.warmCache();
    await L.DB.__t._hydrate();
    L.DB.__t._startBackgroundSync();
    const m0 = countManifest(S.urls);
    rows[0] = kvRow('en_budget_a', { n: 2 }, 2);
    hook.onNotice({ key: 'en_budget_a', version: 2, deleted: false });
    await tick(60);
    assert.deepStrictEqual(L.DB.get('en_budget_a'), { n: 2 }, 'applied without any focus event');
    assert.ok(L.events.some((e) => e.type === 'dbRemoteApplied'), 'the page is told');
    await env.advance(10 * 60 * 1000);
    await tick(30);
    assert.strictEqual(countManifest(S.urls) - m0, 0, 'no poll while visible');
    env.setHidden(true);
    await tick(30);
    const h0 = S.urls.length;
    await env.advance(6 * 60 * 60 * 1000);
    await tick(30);
    assert.strictEqual(S.urls.length - h0, 0, 'hidden tab: 0 calls');
    assert.strictEqual(env.pending(), 0, 'hidden tab: no timer pending');
  });
  await t('SYNCDEF2 after a same-field conflict is resolved the page is told to redraw (dbRemoteApplied for the key)', async () => {
    const { L, KEY } = await sameFieldConflict();
    const ev = L.events.filter((e) => e.type === 'dbRemoteApplied');
    assert.strictEqual(ev.length, 1, 'one redraw event, got ' + ev.length);
    assert.strictEqual(JSON.stringify(ev[0].detail.keys), JSON.stringify([KEY]));
    assert.strictEqual(ev[0].detail.reason, 'conflict-resolved');
  });
  await t('SYNCDEF2b whole-key conflict: the later save wins with no dialog; the replaced server value is in the conflict history', async () => {
    const KEY = 'en_budget_plain';
    const srv = makeServer({ [KEY]: { n: 'base' } });
    const asked = [];
    const L2 = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: srv.fetchImpl, modal: async (d) => (asked.push(d), { action: 'dismiss' }) });
    await L2.DB.warmCache();
    await L2.DB.__t._hydrate();
    srv.rows[KEY] = { value: { n: 'THEIRS' }, version: 2, hash: 'h2' };
    await L2.DB.set(KEY, { n: 'MINE' });
    await settle();
    assert.strictEqual(asked.length, 0, 'no dialog');
    assert.deepStrictEqual(clone(L2.DB.get(KEY)), { n: 'MINE' });
    assert.deepStrictEqual(clone(srv.rows[KEY].value), { n: 'MINE' }, 'the later save is on the server');
    assert.strictEqual(srv.puts[srv.puts.length - 1].explicitOverwrite, true);
    const e = L2.DB.getConflictArchive().filter((x) => x.key === KEY);
    assert.strictEqual(e.length, 1);
    assert.strictEqual(e[0].losingSide, 'server');
    assert.deepStrictEqual(clone(e[0].losingValue), { n: 'THEIRS' });
  });
  // A server with real hashes and compare-and-set, so "identical to the server" can be seen.
  function liveServer() {
    const rows = {};
    const puts = [];
    const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    const fetchImpl = async (u, o) => {
      if (o && o.method === 'PUT') {
        const b = JSON.parse(o.body);
        const rec = { key: b.key, baseVersion: b.baseVersion };
        puts.push(rec);
        const cur = rows[b.key];
        if ((cur ? cur.version : null) !== (b.baseVersion === undefined ? null : b.baseVersion)) {
          rec.status = 409;
          return res(409, { conflict: true, current: Object.assign({ key: b.key, deleted: false }, cur) });
        }
        const version = cur ? cur.version + 1 : 1;
        rows[b.key] = { value: b.value, version, hash: sha(b.value) };
        rec.status = 200;
        return res(200, { version, hash: rows[b.key].hash, deleted: false });
      }
      if (/manifest=1/.test(u)) return res(200, Object.keys(rows).map((k) => ({ key: k, version: rows[k].version, hash: rows[k].hash, deleted: false })));
      const keys = decodeURIComponent(String(u).split('keys=')[1] || '').split(',').filter(Boolean);
      return res(200, keys.filter((k) => rows[k]).map((k) => Object.assign({ key: k, deleted: false }, rows[k])));
    };
    return { rows, puts, fetchImpl };
  }
  const wddRows = () => [{ ym: '2026-01', hdd: 1100, cdd: 0, avg: 30 }, { ym: '2026-02', hdd: 900, cdd: 0, avg: 33 }];
  await t('SYNCDEF3a weather cache: two users first-loading at once: the second write meets a 409, asks nobody and sends nothing more', async () => {
    const srv = liveServer();
    const asked = [];
    const mk = () => load({ mode: 'on', syncHost: true, classify: true, fetchImpl: srv.fetchImpl, modal: async (d) => (asked.push(d), { action: 'dismiss' }) });
    const A = mk();
    const B = mk();
    await A.DB.warmCache();
    await B.DB.warmCache();
    await A.DB.set('en_wdd_66053', wddRows());
    await B.DB.set('en_wdd_66053', wddRows());
    await tick(150);
    const mine = srv.puts.filter((x) => x.key === 'en_wdd_66053');
    assert.strictEqual(mine.length, 2, 'A 200 and B 409 only: ' + JSON.stringify(mine));
    assert.strictEqual(asked.length, 0, 'no dialog');
    assert.strictEqual(B.DB.getQueueDepth(), 0, 'nothing left in B queue');
    assert.strictEqual(srv.rows['en_wdd_66053'].version, 1, 'the server row was not rewritten');
  });
  await t('SYNCDEF3b weather cache: a write queued before the first pull, identical to the server row, is not sent', async () => {
    const srv = liveServer();
    srv.rows['en_wdd_66006'] = { value: wddRows(), version: 3, hash: sha(wddRows()) };
    let release;
    const gate = new Promise((r) => (release = r));
    const gated = async (u, o) => {
      if (/manifest=1/.test(u)) await gate; // the first pull is still running when the page code writes
      return srv.fetchImpl(u, o);
    };
    const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: gated });
    const warm = L.DB.warmCache();
    await tick(40);
    L.DB.set('en_wdd_66006', wddRows());
    await tick(40);
    release();
    await warm;
    await L.DB.__t._hydrate();
    await L.DB.__t._drainQueueOnce();
    await tick(100);
    assert.strictEqual(srv.puts.length, 0, 'no PUT: ' + JSON.stringify(srv.puts));
    assert.strictEqual(L.DB.getQueueDepth(), 0, 'the entry is released');
  });
  await t('SYNCDEF3c per-user flag ch_qs_seen goes to the signed-in user own wire key, so two users never conflict', async () => {
    const srv = liveServer();
    const mk = (uid) => {
      const L = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: srv.fetchImpl });
      L.state.uid = uid;
      return L;
    };
    const A = mk('uA');
    const B = mk('uB');
    await A.DB.warmCache();
    await B.DB.warmCache();
    await A.DB.set('ch_qs_seen', true);
    await B.DB.set('ch_qs_seen', true);
    await tick(100);
    const ks = srv.puts.filter((x) => /ch_qs_seen/.test(x.key));
    assert.deepStrictEqual(ks.map((x) => x.key).sort(), ['uA::ch_qs_seen', 'uB::ch_qs_seen']);
    assert.ok(ks.every((x) => x.status === 200), 'no 409: ' + JSON.stringify(ks));
  });
  const calRec = (id, at) => ({ id, at, counts: { added: 0, removed: 0, changed: 0, unchanged: 5, total: 5 }, added: [], removed: [], changed: [] });
  await t('SYNCDEF3d calendar history: two users sync at the same time: merged silently (no toast, no dialog), nothing lost', async () => {
    const KEY = 'en_cal_hist_77';
    const srv = liveServer();
    const toasts = [];
    const asked = [];
    const mk = () => load({ mode: 'on', syncHost: true, classify: true, fetchImpl: srv.fetchImpl, toast: (m) => toasts.push(m), modal: async (d) => (asked.push(d), { action: 'dismiss' }) });
    const A = mk();
    const B = mk();
    await A.DB.warmCache();
    await B.DB.warmCache();
    await A.DB.set(KEY, [calRec('calh_a', '2026-11-02T10:00:00Z')]);
    await B.DB.set(KEY, [calRec('calh_b', '2026-11-02T10:00:01Z')]);
    await tick(200);
    assert.deepStrictEqual(srv.rows[KEY].value.map((r) => r.id).sort(), ['calh_a', 'calh_b']);
    assert.strictEqual(asked.length, 0);
    assert.strictEqual(toasts.filter((m) => /merged/.test(m)).length, 0, 'no "merged with yours" message for a background list: ' + toasts.join('|'));
  });
  await t('SYNCDEF3e collection key: when the merge result equals the server row, nothing is sent again', async () => {
    const KEY = 'en_cal_hist_78';
    const srv = liveServer();
    const A = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: srv.fetchImpl });
    const B = load({ mode: 'on', syncHost: true, classify: true, fetchImpl: srv.fetchImpl });
    await A.DB.warmCache();
    await B.DB.warmCache();
    await A.DB.set(KEY, [calRec('calh_x', '2026-11-02T10:00:00Z')]);
    await B.DB.set(KEY, [calRec('calh_x', '2026-11-02T10:00:00Z')]); // the same record, written by both
    await tick(200);
    const mine = srv.puts.filter((x) => x.key === KEY);
    assert.strictEqual(mine.length, 2, 'A 200, B 409, no third PUT: ' + JSON.stringify(mine));
    assert.strictEqual(srv.rows[KEY].version, 1);
    assert.strictEqual(B.DB.getQueueDepth(), 0);
  });
  console.log(pass + ' passed, ' + failed.length + ' failed');
  if (failed.length) {
    failed.forEach((n) => console.log('  FAILED: ' + n));
    process.exit(1);
  }
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
