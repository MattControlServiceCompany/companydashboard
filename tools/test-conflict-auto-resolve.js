// Two users save the same key: changes to different records, fields and list entries are merged; for the same value the later save wins,
// with no dialog, and the replaced value is archived.
// Loads the REAL app/db.js in a node vm with a fake kv-sync server. SYNTHETIC data only. No network.
// The fake server copies the replaced row to a history list on every changing write, like kv-sync.js
// (kv_history). A dialog stub counts every call: it must stay at 0.
// Run: node tools/test-conflict-auto-resolve.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const clone = (v) => JSON.parse(JSON.stringify(v));

function makeServer(initial) {
  const rows = {};
  const history = []; // { key, value, version }: the row replaced by a changing write
  const puts = [];
  const copies = []; // each request for an older copy: 'key@version'
  Object.keys(initial).forEach((k) => (rows[k] = { value: initial[k], version: 1, hash: 'h' + k + '1' }));
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  const srv = { rows, history, puts, copies, copyDown: false, beforePut: null };
  // Another user saves: the row is replaced like in kv-sync.js.
  srv.otherSaves = (key, change) => {
    const cur = rows[key];
    history.push({ key, value: cur.value, version: cur.version });
    const value = clone(cur.value);
    rows[key] = { value: change(value) || value, version: cur.version + 1, hash: 'h' + key + (cur.version + 1) };
  };
  srv.fetchImpl = async (u, o) => {
    if (o && o.method === 'PUT' && srv.beforePut) {
      const now = srv.beforePut;
      srv.beforePut = null;
      now();
    }
    if (/[?]copy=/.test(u)) {
      const q = new URL(u, 'http://x.invalid').searchParams;
      copies.push(q.get('copy') + '@' + q.get('version'));
      if (srv.copyDown) return { ok: false, status: 502, json: async () => ({ error: 'Copy fetch failed' }) };
      const row = history.find((h) => h.key === q.get('copy') && h.version === Number(q.get('version')));
      return ok(row ? { found: true, value: clone(row.value) } : { found: false });
    }
    if (o && o.method === 'PUT') {
      const b = JSON.parse(o.body);
      puts.push(b);
      const cur = rows[b.key];
      if (cur && b.baseVersion !== cur.version) {
        return { ok: false, status: 409, json: async () => ({ conflict: true, current: Object.assign({ key: b.key, deleted: false }, cur) }) };
      }
      if (cur) history.push({ key: b.key, value: cur.value, version: cur.version });
      const version = cur ? cur.version + 1 : 1;
      rows[b.key] = { value: b.value, version, hash: 'h' + b.key + version };
      return ok({ version, hash: rows[b.key].hash, deleted: false });
    }
    if (/manifest=1/.test(u)) {
      return ok(Object.keys(rows).map((k) => ({ key: k, version: rows[k].version, hash: rows[k].hash, deleted: false })));
    }
    const keys = decodeURIComponent(String(u).split('keys=')[1] || '').split(',').filter(Boolean);
    return ok(keys.filter((k) => rows[k]).map((k) => Object.assign({ key: k, deleted: false }, rows[k])));
  };
  return srv;
}

// One browser: the real db.js with auth, a dialog stub that counts calls, and a toast list.
function browser(srv, store) {
  let src = fs.readFileSync(path.join(ROOT, 'app', 'db.js'), 'utf8').split('\r').join('');
  src = src.replace(
    '  return {\n    warmCache,',
    '  return {\n    __t: { _hydrate, _drainQueueOnce, _stampOf: (k) => _replicaVersions[k] },\n    warmCache,',
  );
  store = store || {};
  const dialogCalls = [];
  const toasts = [];
  const events = [];
  const win = {
    addEventListener() {},
    dispatchEvent: (e) => events.push(e),
    location: { hostname: 'x' },
    CH_AUTH: {
      backendMode: () => 'on',
      isSyncHost: () => true,
      getToken: () => 'tok',
      ready: () => Promise.resolve(),
      getUserId: () => 'u1',
      getEmail: () => 'u1@example.invalid',
    },
    SyncClassification: require(path.join(ROOT, 'app', 'sync-classification.js')),
    // If any code path still opened a dialog, it would land here and the test would fail.
    SyncConflictUI: {
      showConflictModal: async (d) => {
        dialogCalls.push(d);
        return { action: 'dismiss' };
      },
    },
  };
  const sandbox = {
    window: win,
    document: { addEventListener() {}, visibilityState: 'visible' },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => (store[k] = String(v)),
      removeItem: (k) => delete store[k],
      key: (i) => Object.keys(store)[i] || null,
      get length() {
        return Object.keys(store).length;
      },
    },
    console: { log() {}, warn() {}, error() {} },
    setTimeout: (fn, ms, ...r) => {
      const h = setTimeout(fn, ms, ...r);
      if (ms >= 10000 && h.unref) h.unref();
      return h;
    },
    clearTimeout,
    setInterval: () => 0,
    clearInterval,
    Promise,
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
    navigator: {},
    indexedDB: undefined,
    fetch: srv.fetchImpl,
    showToast: (m) => toasts.push(m),
  };
  vm.createContext(sandbox);
  vm.runInContext(src + '\n;this.__DB = DB;', sandbox);
  return { DB: sandbox.__DB, dialogCalls, toasts, events, store };
}

let pass = 0;
const failed = [];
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
async function syncedBrowser(srv) {
  const B = browser(srv);
  await B.DB.warmCache();
  await B.DB.__t._hydrate();
  return B;
}

(async () => {
  await t('plain key: same field changed on both sides -> no dialog, later save wins, replaced value archived', async () => {
    const KEY = 'en_budget_plain';
    const srv = makeServer({ [KEY]: { note: 'base' } });
    const B = await syncedBrowser(srv);
    // The other user saves first, then this user saves from a stale copy.
    srv.rows[KEY] = { value: { note: 'THEIRS' }, version: 2, hash: 'h2' };
    await B.DB.set(KEY, { note: 'MINE' });
    await tick(60);
    assert.strictEqual(B.dialogCalls.length, 0, 'no dialog opened');
    assert.deepStrictEqual(clone(srv.rows[KEY].value), { note: 'MINE' }, 'the later save is on the server');
    assert.deepStrictEqual(clone(B.DB.get(KEY)), { note: 'MINE' }, 'the page shows it');
    assert.strictEqual(B.DB.getQueueDepth(), 0, 'nothing left waiting');
    assert.ok(srv.history.some((h) => h.key === KEY && h.value.note === 'THEIRS'), 'the replaced server value is in kv_history');
    const arch = B.DB.getConflictArchive().filter((e) => e.key === KEY);
    assert.strictEqual(arch.length, 1, 'one conflict history entry');
    assert.deepStrictEqual(clone(arch[0].losingValue), { note: 'THEIRS' }, 'the conflict history holds the replaced value');
    assert.strictEqual(arch[0].losingSide, 'server');
    const conflictToasts = B.toasts.filter((m) => /kept in history/.test(m)); // the sandbox has no IndexedDB: ignore its storage notice
    assert.strictEqual(conflictToasts.length, 1, 'one short toast: ' + JSON.stringify(B.toasts));
    assert.ok(!/merged/.test(conflictToasts[0]), 'the toast does not say merged when the value was replaced');
  });

  await t('record in a list: same field of the same record on both sides -> no dialog, later save wins, replaced record archived', async () => {
    const KEY = 'en_projects';
    const base = () => [
      { id: 'p1', name: 'Alpha', note: 'base' },
      { id: 'p2', name: 'Beta', note: 'base' },
    ];
    const srv = makeServer({ [KEY]: base() });
    const B = await syncedBrowser(srv);
    const theirs = base();
    theirs[0].note = 'THEIRS';
    theirs[1].name = 'Beta by them';
    srv.rows[KEY] = { value: theirs, version: 2, hash: 'h2' };
    const mine = B.DB.get(KEY);
    mine[0].note = 'MINE';
    await B.DB.set(KEY, mine);
    await tick(80);
    assert.strictEqual(B.dialogCalls.length, 0, 'no dialog opened');
    const onServer = clone(srv.rows[KEY].value);
    assert.strictEqual(onServer[0].note, 'MINE', 'the later save wins the conflicting field');
    assert.strictEqual(onServer[1].name, 'Beta by them', 'the other record keeps the other user change (merged)');
    assert.strictEqual(B.DB.getQueueDepth(), 0);
    assert.ok(
      srv.history.some((h) => h.key === KEY && h.value[0].note === 'THEIRS'),
      'the replaced server list is in kv_history',
    );
    const arch = B.DB.getConflictArchive().filter((e) => e.reason === 'record-conflict');
    assert.strictEqual(arch.length, 1);
    assert.strictEqual(arch[0].losingValue.note, 'THEIRS', 'the conflict history holds the replaced record');
    assert.strictEqual(arch[0].losingSide, 'server');
  });

  await t('first load: unstamped local value that differs from the server -> no dialog, server copy kept, local value archived, nothing sent', async () => {
    const KEY = 'en_budget_x';
    const srv = makeServer({ [KEY]: { n: 'SERVER' } });
    const store = {};
    store[KEY] = JSON.stringify({ n: 'LOCAL' }); // never synced from this browser: no version stamp
    const B = browser(srv, store);
    await B.DB.warmCache();
    await B.DB.__t._hydrate();
    await tick(60);
    assert.strictEqual(B.dialogCalls.length, 0, 'no dialog opened');
    assert.deepStrictEqual(clone(B.DB.get(KEY)), { n: 'SERVER' });
    assert.strictEqual(srv.puts.filter((p) => p.key === KEY).length, 0, 'the stale local copy is never written over the server');
    const arch = B.DB.getConflictArchive().filter((e) => e.key === KEY);
    assert.strictEqual(arch.length, 1);
    assert.deepStrictEqual(clone(arch[0].losingValue), { n: 'LOCAL' }, 'the local value is kept in the conflict history');
  });

  await t('old held:true queue entry: never sent, value moved to the conflict history, entry leaves the queue', async () => {
    const KEY = 'en_budget_held';
    const srv = makeServer({ [KEY]: { n: 'NEWER SERVER' } });
    srv.rows[KEY].version = 5;
    const store = {};
    store[KEY] = JSON.stringify({ n: 'HELD DRAFT' });
    store.ch_sync_queue = JSON.stringify([
      { id: 'q1', key: KEY, owner: { id: 'u1', email: 'u1@example.invalid' }, value: { n: 'HELD DRAFT' }, deleted: false, baseVersion: 2, ts: 1700000000000, held: true },
    ]);
    const B = browser(srv, store);
    await B.DB.warmCache();
    await B.DB.__t._hydrate();
    await B.DB.__t._drainQueueOnce();
    await tick(80);
    assert.strictEqual(srv.puts.filter((p) => p.key === KEY).length, 0, 'the held entry is never sent');
    assert.deepStrictEqual(clone(srv.rows[KEY].value), { n: 'NEWER SERVER' }, 'the server value is not overwritten');
    assert.strictEqual(B.DB.getQueueDepth(), 0, 'the entry left the queue');
    const arch = B.DB.getConflictArchive().filter((e) => e.key === KEY && e.losingSide === 'local');
    assert.ok(arch.some((e) => e.losingValue && e.losingValue.n === 'HELD DRAFT'), 'the held value is in the conflict history');
    assert.ok(arch.every((e) => e.key === KEY && e.archivedAt), 'with its key and time');
    assert.ok(arch.some((e) => e.archivedAt === new Date(1700000000000).toISOString()), 'the time of the held entry is kept');
  });

  await t('a save that waited replaces a newer value of another user -> the history names that user and the time', async () => {
    const KEY = 'en_budget_waited';
    const srv = makeServer({ [KEY]: { n: 'THEIRS' } });
    Object.assign(srv.rows[KEY], { version: 5, updatedBy: 'other@example.invalid', updatedAt: '2030-01-02T03:04:05.000Z' });
    const store = {};
    store[KEY] = JSON.stringify({ n: 'MINE' });
    store.ch_sync_queue = JSON.stringify([
      { id: 'q1', key: KEY, owner: { id: 'u1', email: 'u1@example.invalid' }, value: { n: 'MINE' }, deleted: false, cause: 'Test: edit', baseVersion: 2, ts: 1700000000000 },
    ]);
    const B = browser(srv, store);
    await B.DB.warmCache();
    await B.DB.__t._hydrate();
    await B.DB.__t._drainQueueOnce();
    await tick(80);
    const replaced = B.DB.getConflictArchive().filter((e) => e.key === KEY && e.losingSide === 'server');
    assert.strictEqual(replaced.length, 1, 'one entry for the replaced value');
    assert.deepStrictEqual(clone(replaced[0].losingValue), { n: 'THEIRS' });
    assert.strictEqual(replaced[0].owner.email, 'other@example.invalid', 'the user who saved the replaced value');
    assert.ok(JSON.stringify(replaced[0]).includes('2030-01-02T03:04:05.000Z'), 'the time of that save');
  });

  await t('conflict history text: server row deleted -> says another user deleted it', async () => {
    const ui = fs.readFileSync(path.join(ROOT, 'app', 'sync-ui.js'), 'utf8');
    const m = ui.match(/entry\.winningSide === 'local' && entry\.losingSide === 'server' && entry\.losingDeleted\) \{\s*text = (.+)/);
    assert.ok(m, 'a branch for a deleted server row exists, before the generic local-wins branch');
    assert.ok(/another user deleted this/.test(m[1]) && !/saved a different version/.test(m[1]));
    assert.ok(ui.indexOf(m[0]) < ui.indexOf("} else if (entry.winningSide === 'local') {"), 'it comes first');
  });

  // Two users save the same key. `start` = the value both hold; `theirs` changes the server value; `mine` changes this browser's value.
  async function bothSave(KEY, start, theirs, mine) {
    const srv = makeServer({ [KEY]: start });
    const B = await syncedBrowser(srv);
    srv.otherSaves(KEY, theirs);
    const own = clone(B.DB.get(KEY));
    B.events.length = 0;
    await B.DB.set(KEY, mine(own) || own);
    await tick(80);
    assert.strictEqual(B.DB.getQueueDepth(), 0, 'nothing waits');
    assert.strictEqual(B.dialogCalls.length, 0, 'no dialog');
    const value = clone(srv.rows[KEY].value);
    assert.deepStrictEqual(clone(B.DB.get(KEY)), value, 'this browser and the server hold the same value');
    return { srv, B, value, archive: B.DB.getConflictArchive() };
  }
  const project = (more) => [Object.assign({ id: 'p1', name: 'Alpha', note: 'base' }, more), { id: 'p2', name: 'Beta' }];
  const ids = (list) => list.map((x) => x.id).join(' ');

  await t('project: two users add a measure and a meeting to the same project -> all are kept, no conflict', async () => {
    const r = await bothSave(
      'en_projects',
      project({ savingsData: { targetPct: 5, measures: [{ id: 'm1', name: 'One' }] }, meetings: [] }),
      (v) => {
        v[0].savingsData.measures.push({ id: 'm2', name: 'Theirs' });
        v[0].meetings.push({ id: 'g1' });
      },
      (v) => {
        v[0].savingsData.measures.push({ id: 'm3', name: 'Mine' });
        v[0].savingsData.targetPct = 7;
        v[0].meetings.push({ id: 'g2' });
      },
    );
    assert.strictEqual(ids(r.value[0].savingsData.measures), 'm1 m2 m3');
    assert.strictEqual(ids(r.value[0].meetings), 'g1 g2');
    assert.strictEqual(r.value[0].savingsData.targetPct, 7);
    assert.strictEqual(r.archive.length, 0, 'nothing was replaced');
    assert.ok(r.B.toasts.some((m) => /merged with yours/.test(m)));
  });

  await t('project: the same field clashes -> the later save wins for that field only; every other change of the other user stays', async () => {
    const r = await bothSave(
      'en_projects',
      project({ client: 'Old', meetings: [{ id: 'g0', text: 'base' }] }),
      (v) => {
        v[0].name = 'Name by them';
        v[0].client = 'Client by them';
        v[0].meetings.push({ id: 'g1' });
        v[0].contacts = 'added by them';
      },
      (v) => {
        v[0].name = 'Name by me';
        v[0].meetings.push({ id: 'g2' });
      },
    );
    assert.strictEqual(r.value[0].name, 'Name by me');
    assert.strictEqual(r.value[0].client, 'Client by them');
    assert.strictEqual(r.value[0].contacts, 'added by them');
    assert.strictEqual(ids(r.value[0].meetings), 'g0 g1 g2');
    assert.strictEqual(r.archive.length, 1);
    assert.strictEqual(r.archive[0].losingValue.name, 'Name by them', 'the replaced record is in the conflict history');
  });

  await t('project: scope lists keep the additions and the removals of both users; set points merge by building', async () => {
    const r = await bothSave(
      'en_projects',
      project({ scope: { buildingIds: ['b1', 'b2', 'b3'], meterExcludeIds: [] }, setpoints: [{ buildingId: 'b1', zones: ['x'] }] }),
      (v) => {
        v[0].scope.buildingIds = ['b2', 'b3', 'b4'];
        v[0].setpoints.push({ buildingId: 'b2', zones: ['theirs'] });
      },
      (v) => {
        v[0].scope.buildingIds = ['b1', 'b2', 'b5'];
        v[0].setpoints[0].zones = ['mine'];
      },
    );
    assert.deepStrictEqual(r.value[0].scope.buildingIds, ['b2', 'b4', 'b5']);
    assert.deepStrictEqual(r.value[0].setpoints, [
      { buildingId: 'b1', zones: ['mine'] },
      { buildingId: 'b2', zones: ['theirs'] },
    ]);
    assert.strictEqual(r.archive.length, 0);
  });

  await t('a list with no usable ids: the later save wins for that list only', async () => {
    const r = await bothSave(
      'en_projects',
      project({ meetings: [{ text: 'no id' }] }),
      (v) => {
        v[0].meetings.push({ text: 'theirs' });
        v[0].note = 'note by them';
      },
      (v) => void v[0].meetings.push({ text: 'mine' }),
    );
    assert.deepStrictEqual(r.value[0].meetings, [{ text: 'no id' }, { text: 'mine' }]);
    assert.strictEqual(r.value[0].note, 'note by them');
    assert.strictEqual(r.archive.length, 1);
  });

  await t('bills: the same bill clashes -> the full later bill; the other bills, meters and buildings of the other user stay', async () => {
    const bill = (id, kwh, cost) => ({ id, kwh, cost });
    const r = await bothSave(
      'en_utility_cust_1',
      { buildings: [{ id: 'b1', name: 'One', sqft: 100, meters: [{ id: 'm1', name: 'Main', bills: [bill('x1', 10, 1), bill('x2', 20, 2)] }] }] },
      (v) => {
        v.buildings[0].sqft = 200;
        v.buildings[0].meters[0].name = 'Main by them';
        v.buildings[0].meters[0].bills[0].kwh = 11;
        v.buildings[0].meters[0].bills[0].cost = 1.1;
        v.buildings[0].meters[0].bills[1].cost = 2.2;
        v.buildings[0].meters[0].bills.push(bill('x3', 30, 3));
        v.buildings.push({ id: 'b2', name: 'Two', meters: [] });
      },
      (v) => {
        v.buildings[0].meters[0].bills[0].kwh = 12;
        v.buildings[0].meters[0].bills.push(bill('x4', 40, 4));
      },
    );
    assert.deepStrictEqual(r.value.buildings[0].meters[0].bills, [bill('x1', 12, 1), bill('x2', 20, 2.2), bill('x3', 30, 3), bill('x4', 40, 4)]);
    assert.strictEqual(r.value.buildings[0].sqft, 200);
    assert.strictEqual(r.value.buildings[0].meters[0].name, 'Main by them');
    assert.strictEqual(ids(r.value.buildings), 'b1 b2');
    assert.strictEqual(r.archive.length, 1, 'the building of the other user is in the conflict history');
  });

  const MATRIX = 'en_eqmatrix_1';
  const matrix = () => ({
    importedAt: 't0',
    buildings: ['North'],
    rows: ['u1', 'u2', 'u3'].map((id) => ({ id, equipName: id, points: { a: 1 }, checks: { one: { v: 'base' } } })),
  });
  await t('Equipment Matrix: two users work on different units (and different checks of one unit) -> all is kept; the base comes from the server', async () => {
    const r = await bothSave(
      MATRIX,
      matrix(),
      (v) => {
        v.rows[0].equipName = 'Unit 1 by them';
        v.rows[2].checks.two = { v: 'theirs' };
        v.rows.push({ id: 'u4', equipName: 'u4' });
        v.buildings.push('South');
      },
      (v) => {
        v.rows[1].equipName = 'Unit 2 by me';
        v.rows[2].checks.one = { v: 'mine' };
        v.buildings.push('West');
      },
    );
    assert.deepStrictEqual(r.value.rows.map((x) => x.equipName), ['Unit 1 by them', 'Unit 2 by me', 'u3', 'u4']);
    assert.deepStrictEqual(r.value.rows[2].checks, { one: { v: 'mine' }, two: { v: 'theirs' } });
    assert.deepStrictEqual(r.value.buildings, ['North', 'South', 'West']);
    assert.strictEqual(r.value.importedAt, 't0');
    assert.deepStrictEqual(r.srv.copies, [MATRIX + '@1'], 'one older copy was read');
    assert.strictEqual(r.archive.length, 0);
    assert.ok(r.B.events.some((e) => e.type === 'dbRemoteApplied' && e.detail.keys[0] === MATRIX), 'the open view is drawn again');
  });

  await t('Equipment Matrix: a third save arrives before the merged value -> it is merged too', async () => {
    const srv = makeServer({ [MATRIX]: matrix() });
    const B = await syncedBrowser(srv);
    srv.otherSaves(MATRIX, (v) => void (v.rows[0].equipName = 'first other user'));
    const own = clone(B.DB.get(MATRIX));
    own.rows[1].equipName = 'me';
    let sends = 0;
    srv.beforePut = function next() {
      if (++sends === 2) srv.otherSaves(MATRIX, (v) => void (v.rows[2].equipName = 'second other user'));
      else srv.beforePut = next;
    };
    await B.DB.set(MATRIX, own);
    await tick(100);
    assert.deepStrictEqual(srv.rows[MATRIX].value.rows.map((x) => x.equipName), ['first other user', 'me', 'second other user']);
    assert.deepStrictEqual(srv.copies, [MATRIX + '@1', MATRIX + '@2']);
  });

  await t('Equipment Matrix: the older copy is not kept any more -> the later save wins and the other value is in the conflict history', async () => {
    const srv = makeServer({ [MATRIX]: matrix() });
    const B = await syncedBrowser(srv);
    srv.otherSaves(MATRIX, (v) => void (v.rows[0].equipName = 'them'));
    srv.history.length = 0;
    const own = clone(B.DB.get(MATRIX));
    own.rows[1].equipName = 'me';
    await B.DB.set(MATRIX, own);
    await tick(80);
    assert.deepStrictEqual(srv.rows[MATRIX].value.rows.map((x) => x.equipName), ['u1', 'me', 'u3']);
    const archive = B.DB.getConflictArchive();
    assert.strictEqual(archive.length, 1);
    assert.strictEqual(archive[0].losingValue.rows[0].equipName, 'them');
  });

  await t('Equipment Matrix: the older copy cannot be read now -> nothing is replaced; the save waits and is merged later', async () => {
    const srv = makeServer({ [MATRIX]: matrix() });
    const B = await syncedBrowser(srv);
    srv.otherSaves(MATRIX, (v) => void (v.rows[0].equipName = 'them'));
    srv.copyDown = true;
    const own = clone(B.DB.get(MATRIX));
    own.rows[1].equipName = 'me';
    await B.DB.set(MATRIX, own);
    await tick(80);
    assert.strictEqual(B.DB.getQueueDepth(), 1, 'the save waits');
    assert.deepStrictEqual(srv.rows[MATRIX].value.rows.map((x) => x.equipName), ['them', 'u2', 'u3'], 'the server value is not replaced');
    srv.copyDown = false;
    await B.DB.__t._drainQueueOnce();
    await tick(80);
    assert.strictEqual(B.DB.getQueueDepth(), 0);
    assert.deepStrictEqual(srv.rows[MATRIX].value.rows.map((x) => x.equipName), ['them', 'me', 'u3']);
  });

  await t('Equipment Matrix: a save that waited while this browser had no connection is merged on the version it was made on', async () => {
    const srv = makeServer({ [MATRIX]: matrix() });
    srv.otherSaves(MATRIX, (v) => void (v.rows[0].equipName = 'them'));
    const waiting = matrix();
    waiting.rows[1].equipName = 'me';
    const store = {};
    store[MATRIX] = JSON.stringify(srv.rows[MATRIX].value); // another person synced the newer version in this browser
    store['ch_rv::' + MATRIX] = JSON.stringify({ version: 2, hash: srv.rows[MATRIX].hash });
    store.ch_sync_queue = JSON.stringify([
      { id: 'q1', key: MATRIX, owner: { id: 'u1', email: 'u1@example.invalid' }, value: waiting, deleted: false, cause: 'Test: edit', baseVersion: 1, ts: 1700000000000 },
    ]);
    const B = browser(srv, store);
    await B.DB.warmCache();
    await B.DB.__t._hydrate();
    await B.DB.__t._drainQueueOnce();
    await tick(80);
    assert.strictEqual(B.DB.getQueueDepth(), 0);
    assert.deepStrictEqual(srv.rows[MATRIX].value.rows.map((x) => x.equipName), ['them', 'me', 'u3']);
  });

  await t('Equipment Matrix: a page load takes the server copy and sends nothing', async () => {
    const srv = makeServer({ [MATRIX]: matrix() });
    const B = await syncedBrowser(srv);
    srv.otherSaves(MATRIX, (v) => void (v.rows = v.rows.slice(1)));
    await B.DB.__t._hydrate();
    await tick(60);
    assert.strictEqual(ids(B.DB.get(MATRIX).rows), 'u2 u3', 'a unit that the other user removed is gone here too');
    assert.strictEqual(srv.puts.length, 0);
    assert.strictEqual(srv.copies.length, 0);
  });

  await t('presented savings: two users each freeze a period -> both records are kept', async () => {
    const mark = (periodStart, periodEnd) => ({ projectId: 'p1', periodStart, periodEnd, presentedAt: 't', dollars: 1 });
    const r = await bothSave('en_presented_savings', [mark('2030-01', '2030-03')], (v) => void v.push(mark('2030-04', '2030-06')), (v) => void v.push(mark('2030-07', '2030-09')));
    assert.strictEqual(r.value.map((x) => x.periodStart).join(' '), '2030-01 2030-04 2030-07');
    assert.strictEqual(r.archive.length, 0);
  });

  await t('Service Proposal choices: two users change different rows -> both are kept; a removed price stays removed', async () => {
    const r = await bothSave(
      'en_pricing_estimate_1',
      { tier: 'compliance', rowToggles: { a: true }, manualPrices: { p: 5, q: 6 } },
      (v) => {
        v.rowToggles.b = false;
        v.tier = 'full';
        v.noteOverrides = { n: 'theirs' };
      },
      (v) => {
        v.rowToggles.a = false;
        delete v.manualPrices.p;
        v.noteOverrides = { k: 'mine' };
      },
    );
    assert.deepStrictEqual(r.value, { tier: 'full', rowToggles: { a: false, b: false }, manualPrices: { q: 6 }, noteOverrides: { n: 'theirs', k: 'mine' } });
    assert.strictEqual(r.archive.length, 1, 'only the group that both users made is in the conflict history');
  });

  await t('air handler links: two users choose for different units -> both links are kept, no conflict', async () => {
    const AirSource = require(path.join(ROOT, 'app', 'air-source.js'));
    const r = await bothSave(
      'en_bas_airsource_1',
      AirSource.withLinks(null, { u1: { source: 'AHU-1' } }, 'One', 't0'),
      (v) => AirSource.withLinks(v, { u2: { source: 'AHU-2' } }, 'Two', 't1'),
      (v) => AirSource.withLinks(v, { u3: { source: 'AHU-3' }, u1: null }, 'Three', 't2'),
    );
    assert.strictEqual(Object.keys(r.value.links).sort().join(' '), 'u2 u3');
    assert.strictEqual(r.archive.length, 0);
  });

  await t('price list: the same part clashes -> the full later part; the parts of the other user stay', async () => {
    const r = await bothSave(
      'en_pricing_catalog',
      { A1: { list: 10, net: 4, desc: 'a' }, B1: { list: 20, net: 8 } },
      (v) => {
        v.A1.list = 11;
        v.A1.net = 5;
        v.C1 = { list: 30, net: 12 };
      },
      (v) => void (v.A1.list = 12),
    );
    assert.deepStrictEqual(r.value, { A1: { list: 12, net: 4, desc: 'a' }, B1: { list: 20, net: 8 }, C1: { list: 30, net: 12 } });
    assert.strictEqual(r.archive.length, 1);
  });

  await t('source check: no dialog code is left in db.js or sync-ui.js', () => {
    const db = fs.readFileSync(path.join(ROOT, 'app', 'db.js'), 'utf8');
    const ui = fs.readFileSync(path.join(ROOT, 'app', 'sync-ui.js'), 'utf8');
    assert.ok(!/showConflictModal|_presentConflictModal|_driftNeedsAsk|_holdLocalDraft/.test(db), 'db.js has no dialog call');
    assert.ok(!/showConflictModal|ch-conflict-overlay|You both changed/.test(ui), 'sync-ui.js has no dialog');
  });

  console.log('\n' + pass + ' passed, ' + failed.length + ' failed');
  process.exit(failed.length ? 1 : 0);
})();
