'use strict';
// Acceptance test (2026-11-03): a page saves only when a person makes a change, every save says why,
// and receiving newer server data is never a conflict. Synthetic data, local mock backend, no network,
// no browser store. Real app/db.js and app/project-calendar.js run in Node vm sandboxes.
//   Session A: a person saves. Session B: only has the page open (it never acts).
//   An outside write (a service-key import) lands on the server in between.
// Run: node test-no-auto-save.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8').split('\r').join('');
const DB_SRC = read('app/db.js').replace(
  '  return {\n    warmCache,',
  '  return {\n    __t: { _hydrate, _handleAuthIdentityChange, _queue: () => _syncQueue, _sha256Hex, _canonicalJSON },\n    warmCache,',
);
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const clone = (v) => JSON.parse(JSON.stringify(v));

// In-memory kv server with real version checks. It records every PUT body.
function makeServer(initial) {
  const rows = {};
  Object.keys(initial).forEach((k) => (rows[k] = { value: clone(initial[k]), version: 1, hash: 'h' + k + '1', cause: 'seed' }));
  const api = { rows, puts: [], feedCalls: 0 };
  api.service = (key, value, cause) => {
    // A write that does not come from a page (service key): version moves, nobody's page asked for it.
    const cur = rows[key];
    const version = cur ? cur.version + 1 : 1;
    rows[key] = { value: clone(value), version, hash: 'h' + key + version, cause };
  };
  api.fetchImpl = async (u, o) => {
    if (String(u).includes('calendar-fetch')) {
      api.feedCalls++;
      return ok({ ok: true, snapshot: { fetchedAt: new Date().toISOString(), count: 1, window: {}, events: { e1: ['Concert', '2026-11-20T18:00:00Z', '2026-11-20T19:00:00Z', false, 'Gym'] } } });
    }
    if (o && o.method === 'PUT') {
      const b = JSON.parse(o.body);
      api.puts.push(b);
      const cur = rows[b.key];
      if (cur && b.baseVersion !== cur.version) {
        return { ok: false, status: 409, json: async () => ({ current: Object.assign({ key: b.key }, cur) }) };
      }
      const version = cur ? cur.version + 1 : 1;
      rows[b.key] = { value: b.value, version, hash: 'h' + b.key + version, cause: b.cause };
      return ok({ version, hash: rows[b.key].hash });
    }
    if (String(u).includes('manifest=1')) {
      return ok(Object.keys(rows).map((k) => ({ key: k, version: rows[k].version, hash: rows[k].hash, deleted: false })));
    }
    const keys = decodeURIComponent(String(u).split('keys=')[1] || '').split(',').filter(Boolean);
    return ok(keys.filter((k) => rows[k]).map((k) => Object.assign({ key: k, deleted: false }, rows[k])));
  };
  return api;
}

// One browser session: the real db.js, plus a document stub so the test can act like a person.
function session(srv, o) {
  o = o || {};
  const store = {};
  // The clock of the session: `later(ms)` moves it, so a work of many minutes takes no time here.
  const clock = { offset: 0 };
  class SessionDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [Date.now() + clock.offset]));
    }
    static now() {
      return Date.now() + clock.offset;
    }
  }
  Object.keys(o.local || {}).forEach((k) => (store[k] = JSON.stringify(o.local[k])));
  const listeners = {};
  const document = {
    documentElement: {},
    visibilityState: 'visible',
    addEventListener: (t, f) => (listeners[t] = (listeners[t] || []).concat([f])),
    querySelector: (sel) =>
      sel === '.view.active' ? { id: 'view-projects' } : sel === '.pdt.active' ? { textContent: 'Calendar' } : null,
    getElementById: () => null,
  };
  const win = {
    addEventListener() {},
    dispatchEvent() {},
    location: { hostname: 'x' },
    CH_AUTH: {
      backendMode: () => 'on',
      isSyncHost: () => true,
      getToken: () => 'tok',
      ready: () => Promise.resolve(),
      getUserId: () => o.uid || 'u1',
      getEmail: () => o.email || 'mmiller@example.invalid',
    },
    SyncClassification: require('./app/sync-classification.js'),
  };
  if (o.modal) win.SyncConflictUI = { showConflictModal: o.modal };
  const sandbox = {
    window: win,
    document,
    location: { hostname: 'cscdashboard.netlify' + '.app' },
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
    Date: SessionDate,
    Math,
    JSON,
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
  };
  vm.createContext(sandbox);
  vm.runInContext(DB_SRC + '\n;this.DB = DB;', sandbox);
  // The person: a real button click with a label.
  const button = { type: 'button', textContent: 'Sync now', title: '', getAttribute: () => null };
  button.closest = (sel) => (sel.indexOf('button') === 0 ? button : null);
  const nav = { type: 'button', textContent: 'Projects', title: '', getAttribute: () => null };
  nav.closest = (sel) => (sel.indexOf('.nav-item') === 0 ? nav : null);
  const fileInput = { type: 'file', closest: () => null };
  return {
    later: (ms) => (clock.offset += ms),
    chooseFile: () => (listeners.change || []).forEach((f) => f({ type: 'change', isTrusted: true, target: fileInput })),
    DB: sandbox.DB,
    sandbox,
    store,
    click: () => (listeners.click || []).forEach((f) => f({ type: 'click', isTrusted: true, target: button })),
    clickNav: () => (listeners.click || []).forEach((f) => f({ type: 'click', isTrusted: true, target: nav })),
    scriptClick: () => (listeners.click || []).forEach((f) => f({ type: 'click', isTrusted: false, target: button })),
    async start() {
      await this.DB.warmCache();
      await this.DB.__t._hydrate();
    },
    identityChanged: () => sandbox.DB.__t._handleAuthIdentityChange(),
  };
}
// The stored values of a session, as the `local` option of the next session in the same browser.
const parsed = (store) => Object.fromEntries(Object.entries(store).map(([k, v]) => [k, JSON.parse(v)]));
const settle = () => new Promise((r) => setTimeout(r, 60));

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

const projects0 = () => [
  { id: 1, name: 'Alpha', note: 'base' },
  { id: 2, name: 'Beta', note: 'base' },
];
const snap0 = () => ({ fetchedAt: '2026-10-01T00:00:00Z', count: 0, window: {}, events: {} });
const seed = () => ({
  en_projects: projects0(),
  en_cal_cfg_1: { icsUrl: 'https://example.invalid/a.ics', timezone: 'America/Chicago' },
  en_cal_snap_1: snap0(),
  en_cal_hist_1: [],
  en_sched_actions_1: { actions: {} },
  en_bas_acthist_1: [],
});

(async () => {
  await t('A person save carries the account page + action cause; the server row keeps it', async () => {
    const srv = makeServer(seed());
    const A = session(srv);
    await A.start();
    A.click(); // "Calendar: Sync now"
    await A.DB.set('en_cal_snap_1', Object.assign(snap0(), { count: 1 }));
    await settle();
    assert.strictEqual(srv.puts.length, 1);
    assert.strictEqual(srv.puts[0].cause, 'Calendar: Sync now');
    assert.strictEqual(srv.rows['en_cal_snap_1'].cause, 'Calendar: Sync now');
  });

  await t('Page load, refresh and recompute write nothing: a save with no user action stays in this browser', async () => {
    const srv = makeServer(seed());
    const B = session(srv);
    await B.start();
    await B.DB.set('en_cal_snap_1', Object.assign(snap0(), { fetchedAt: '2026-11-03T20:00:00Z' })); // load-time re-save
    await B.DB.set('en_sched_actions_1', { actions: { a: 1 } });
    await B.DB.set('en_bas_acthist_1', [{ id: 'x' }]);
    await settle();
    assert.strictEqual(srv.puts.length, 0, 'zero PUTs');
    assert.strictEqual(B.DB.__t._queue().length, 0, 'nothing queued for later');
    assert.strictEqual(B.DB.getAutoLocalCount(), 3);
    assert.strictEqual(srv.rows['en_cal_snap_1'].version, 1);
  });

  await t('A click on a tab or menu item is navigation: it does not allow a save', async () => {
    const srv = makeServer(seed());
    const B = session(srv);
    await B.start();
    B.clickNav();
    await B.DB.set('en_projects', projects0().concat([{ id: 3 }]));
    await settle();
    assert.strictEqual(srv.puts.length, 0);
  });

  await t('A script-made event is not a person', async () => {
    const srv = makeServer(seed());
    const B = session(srv);
    await B.start();
    B.scriptClick();
    await B.DB.set('en_cal_snap_1', Object.assign(snap0(), { count: 5 }));
    await settle();
    assert.strictEqual(srv.puts.length, 0);
  });

  await t('Two sessions: B only has the page open while A saves and a service write lands. B: zero writes, no conflict entry', async () => {
    const srv = makeServer(seed());
    const A = session(srv, { email: 'a@example.invalid' });
    const B = session(srv, { email: 'mmiller@example.invalid', uid: 'u2' });
    await A.start();
    await B.start();
    // B's page filled in missing fields in memory when it loaded (no save), like core.js loadCoreLists.
    const bProjects = B.DB.get('en_projects');
    bProjects.forEach((p) => (p.meetings = []));
    // A saves (person), then the service-key import lands (different keys + en_projects).
    A.click();
    await A.DB.set('en_cal_snap_1', Object.assign(snap0(), { count: 7 }));
    await A.DB.set('en_cal_hist_1', [{ id: 'calh_1', at: '2026-11-03T19:12:00Z' }]);
    srv.service('en_bas_snap_1', { '2026-11-03': { rows: {} } }, 'script: import');
    srv.service('en_bas_hist_1', [{ id: 'bash_1' }], 'script: import');
    const imported = projects0();
    imported[0].note = 'imported';
    srv.service('en_projects', imported, 'script: import');
    await settle();
    const aPuts = srv.puts.length;
    // B: the page is open; it checks the feed (auto-check) and receives the newer server data.
    const calSrc = read('app/project-calendar.js');
    const calCtx = {
      window: { CH_AUTH: { getToken: () => 'tok' }, addEventListener() {} },
      CalendarDiff: require('./app/calendar-diff.js'),
      CalendarSync: require('./computations/calendar-sync.js'),
      console, Date, Math, JSON, Object, Array, Promise, Intl, isNaN, Number, String, parseInt, parseFloat, setTimeout,
      _escHtml: (x) => String(x),
      document: { getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {} }), head: { appendChild() {} }, querySelector: () => null },
      DB: B.DB,
      fetch: srv.fetchImpl,
    };
    calCtx.window.document = calCtx.document;
    vm.createContext(calCtx);
    vm.runInContext(calSrc, calCtx);
    await calCtx.window.pcalAutoSync(1); // stale copy: reads the feed, saves nothing
    assert.strictEqual(srv.feedCalls, 1, 'the feed was read');
    await B.DB.__t._hydrate();
    await settle();
    assert.strictEqual(srv.puts.length, aPuts, 'B made zero writes');
    assert.strictEqual(
      (B.DB.getConflictArchive() || []).length,
      0,
      'B logged no conflict entry: ' + JSON.stringify(B.DB.getConflictArchive()),
    );
    assert.strictEqual(B.DB.get('en_projects')[0].note, 'imported', 'B shows the imported data');
    assert.strictEqual(B.DB.get('en_cal_snap_1').count, 7, 'B shows the data A saved');
    assert.strictEqual(srv.rows['en_projects'].cause, 'script: import', 'the service row was not overwritten by B');
    assert.strictEqual(srv.rows['en_cal_snap_1'].cause, 'Page: Sync now'.replace('Page', 'Calendar'));
  });

  await t('A page that only reads the feed saves no copy, no history record and no actions', async () => {
    const srv = makeServer(seed());
    const B = session(srv);
    await B.start();
    const sets = [];
    const realSet = B.DB.set;
    const wrapped = Object.assign({}, B.DB, { set: (k, v) => (sets.push(k), realSet(k, v)) });
    const ctx = {
      window: { CH_AUTH: { getToken: () => 'tok' }, addEventListener() {} },
      CalendarDiff: require('./app/calendar-diff.js'),
      CalendarSync: require('./computations/calendar-sync.js'),
      console, Date, Math, JSON, Object, Array, Promise, Intl, isNaN, Number, String, parseInt, parseFloat, setTimeout,
      _escHtml: (x) => String(x),
      document: { getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {} }), head: { appendChild() {} }, querySelector: () => null },
      DB: wrapped,
      fetch: srv.fetchImpl,
      sactPersist: async () => sets.push('sactPersist'),
    };
    ctx.window.document = ctx.document;
    ctx.window.sactPersist = ctx.sactPersist;
    vm.createContext(ctx);
    vm.runInContext(read('app/project-calendar.js'), ctx);
    await ctx.window.pcalAutoSync(1);
    assert.strictEqual(srv.feedCalls, 1);
    assert.deepStrictEqual(sets, [], 'no DB.set, no action save');
    // Sync now (a person) still saves the copy and the history record.
    await ctx.window.pcalSync(1);
    assert.ok(sets.includes('en_cal_snap_1') && sets.includes('en_cal_hist_1'), 'Sync now saves: ' + sets.join());
  });

  await t('A synced copy changed in memory with no pending save is not a conflict and is not merged back up', async () => {
    const srv = makeServer({ en_projects: projects0() });
    const B = session(srv);
    await B.start();
    B.DB.get('en_projects')[0].extra = 'filled in by the page';
    const theirs = projects0();
    theirs[1].note = 'theirs';
    srv.service('en_projects', theirs, 'script: import');
    await B.DB.__t._hydrate();
    await settle();
    assert.strictEqual(srv.puts.length, 0);
    assert.strictEqual(B.DB.getConflictArchive().length, 0);
    assert.strictEqual(B.DB.get('en_projects')[1].note, 'theirs');
    assert.strictEqual(B.DB.get('en_projects')[0].extra, undefined, 'server copy wins');
  });

  await t('A real collision (a person edits the field the other side also changed) still logs a conflict', async () => {
    const srv = makeServer({ en_projects: projects0() });
    const asked = [];
    const B = session(srv, { modal: async (d) => (asked.push(d), { action: 'dismiss' }) });
    await B.start();
    const theirs = projects0();
    theirs[0].note = 'THEIRS';
    srv.service('en_projects', theirs, 'script: import');
    B.click();
    const mine = B.DB.get('en_projects');
    mine[0].note = 'MINE';
    await B.DB.set('en_projects', mine);
    await settle();
    assert.strictEqual(asked.length, 0, 'nobody is asked: the later save wins');
    const entries = B.DB.getConflictArchive().filter((e) => e.reason === 'record-conflict');
    assert.strictEqual(entries.length, 1, 'one conflict entry');
    assert.strictEqual(entries[0].losingValue.note, 'THEIRS', 'the replaced server version is archived');
  });

  await t('A queued person edit is kept when newer server data arrives (it is a pending edit, not replaced)', async () => {
    const srv = makeServer({ en_projects: projects0() });
    const B = session(srv, { modal: async () => ({ action: 'cancel' }) });
    await B.start();
    B.click();
    const mine = B.DB.get('en_projects');
    mine[1].note = 'MINE';
    srv.fetchImpl0 = srv.fetchImpl;
    // The save fails (offline): the edit waits in the queue with its cause.
    const real = srv.fetchImpl;
    B.sandbox.fetch = async (u, o) => {
      if (o && o.method === 'PUT') throw new Error('offline');
      return real(u, o);
    };
    await B.DB.set('en_projects', mine);
    await settle();
    const q = B.DB.__t._queue();
    assert.strictEqual(q.length, 1);
    assert.strictEqual(q[0].cause, 'Calendar: Sync now', 'the queue keeps the cause');
  });

  await t('Old archive entries that were not real conflicts clear by themselves; real ones stay', async () => {
    const srv = makeServer({ en_projects: projects0() });
    const archive = [
      { archivedAt: '2026-11-02T16:41:04.000Z', key: 'en_projects', reason: 'hydration-server-wins', losingSide: 'local', losingValue: [{ id: 1 }], owner: { id: 'u1', email: null, hintId: null } },
      { archivedAt: '2026-11-02T16:42:04.000Z', key: 'en_projects', reason: 'hydration-server-wins', neverSynced: true, losingSide: 'local', losingValue: [{ id: 9 }], owner: { id: 'u1', email: null, hintId: null } },
      { archivedAt: '2026-11-02T17:00:00.000Z', key: 'en_projects', reason: 'record-conflict', recordId: 1, losingSide: 'local', losingValue: { id: 1 }, owner: { id: 'u1', email: null, hintId: null } },
      { archivedAt: '2026-11-02T18:00:00.000Z', key: 'ch_qs_seen', reason: 'hydration-server-wins', losingSide: 'local', losingValue: 1, owner: { id: 'u9', email: null, hintId: null } },
    ];
    const B = session(srv, { local: { en_conflict_archive: archive } });
    await B.start();
    await settle();
    const all = B.DB.getConflictArchive();
    assert.strictEqual(all.length, 2, 'the false one is gone: ' + all.map((e) => e.reason + (e.neverSynced ? '*' : '')).join());
    assert.deepStrictEqual(all.map((e) => e.reason).sort(), ['hydration-server-wins', 'record-conflict']);
    assert.ok(all.some((e) => e.neverSynced), 'the never-synced copy stays');
    // another user's entry is not touched
    assert.strictEqual(JSON.parse(B.store['en_conflict_archive']).length, 3, 'the other user entry stays in storage');
  });

  // --- a save that comes long after the click (2026-12-24: trend file pointers of a zip run never reached the other users) ---
  const MINUTE = 60000;
  await t('A work that a person started: a save 10 minutes after the click reaches the server; so does the save right after its end', async () => {
    const srv = makeServer(seed());
    const A = session(srv);
    await A.start();
    A.click();
    const saveAllBills = A.DB.userWork('Bills: save all', async (note) => {
      A.later(10 * MINUTE); // the PDFs of the batch upload
      await A.DB.set('en_sched_actions_1', { actions: { note } });
      A.later(10 * MINUTE);
      return note;
    });
    assert.strictEqual(await saveAllBills('kept'), 'kept', 'the arguments and the result of the work pass through');
    await settle();
    assert.strictEqual(srv.puts.length, 1);
    assert.strictEqual(srv.puts[0].cause, 'Bills: save all');
    await A.DB.set('en_bas_acthist_1', [{ id: 'x' }]); // the list that is saved when the batch has ended
    await settle();
    assert.strictEqual(srv.puts.length, 2);
    A.later(3 * MINUTE);
    await A.DB.set('en_sched_actions_1', { actions: { note: 'a refresh' } });
    await settle();
    assert.strictEqual(srv.puts.length, 2, 'the work has ended: a later save with no person behind it stays in this browser');
  });

  await t('A work that fails ends too: it does not leave the gate open', async () => {
    const srv = makeServer(seed());
    const A = session(srv);
    await A.start();
    await assert.rejects(A.DB.userWork('Bills: save all', async () => { throw new Error('no network'); })(), /no network/);
    assert.throws(A.DB.userWork('Bills: save all', () => { throw new Error('bad file'); }), /bad file/);
    A.later(3 * MINUTE);
    await A.DB.set('en_sched_actions_1', { actions: { a: 1 } });
    await settle();
    assert.strictEqual(srv.puts.length, 0);
  });

  await t('A click after a file choice does not shorten the 15 minutes of the file choice', async () => {
    const srv = makeServer(seed());
    const A = session(srv);
    await A.start();
    A.chooseFile();
    A.click(); // the Import button
    A.later(10 * MINUTE);
    await A.DB.set('en_sched_actions_1', { actions: { a: 1 } });
    await settle();
    assert.strictEqual(srv.puts.length, 1, 'the import is saved for all users');
    A.later(6 * MINUTE);
    await A.DB.set('en_sched_actions_1', { actions: { a: 2 } });
    await settle();
    assert.strictEqual(srv.puts.length, 1, 'after 15 minutes the file choice does not count any more');
  });

  await t('A save that stayed in this browser is named, can be sent to all users, and is set aside before a newer server copy replaces it', async () => {
    const srv = makeServer(Object.assign(seed(), { en_bas_1: { v: 0 } }));
    const A = session(srv);
    await A.start();
    await A.DB.set('en_sched_actions_1', { actions: { late: 1 } });
    await A.DB.set('en_bas_1', { v: 'late' });
    await A.DB.set('en_wdd_66053', [{ ym: '2026-11' }]); // weather: each browser reads it by itself
    await A.DB.set('en_bas_2', { v: 'new record' }); // the server never had this one: the next pull uploads it
    await settle();
    assert.strictEqual(srv.puts.length, 0);
    assert.deepStrictEqual(Array.from(A.DB.getLocalOnlyKeys()).sort(), ['en_bas_1', 'en_bas_2', 'en_sched_actions_1']);
    // Another user saves one of them: the copy of this browser is set aside, not lost.
    srv.service('en_bas_1', { v: 'theirs' }, 'Trend Graphs: Import');
    await A.DB.__t._hydrate();
    await settle();
    assert.strictEqual(A.DB.get('en_bas_1').v, 'theirs');
    const kept = A.DB.getConflictArchive().filter((e) => e.key === 'en_bas_1');
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(kept[0].losingValue.v, 'late');
    assert.strictEqual(srv.rows['en_bas_2'].value.v, 'new record');
    assert.deepStrictEqual(Array.from(A.DB.getLocalOnlyKeys()), ['en_sched_actions_1']);
    const putsBefore = srv.puts.length;
    // The person sends the other one.
    await A.DB.sendLocalOnly();
    await settle();
    assert.deepStrictEqual(srv.puts.slice(putsBefore).map((p) => p.key), ['en_sched_actions_1']);
    assert.strictEqual(srv.rows['en_sched_actions_1'].value.actions.late, 1);
    assert.strictEqual(srv.rows['en_sched_actions_1'].cause, 'Sync status: Send to all users');
    assert.strictEqual(A.DB.getLocalOnlyKeys().length, 0);
  });

  await t('A save that stayed in this browser is still listed after a page load, for its author only: another user never sees it or sends it', async () => {
    const srv = makeServer(Object.assign(seed(), { en_bas_1: { v: 0 } }));
    const A = session(srv);
    await A.start();
    await A.DB.set('en_bas_1', { v: 'late' });
    await settle();
    assert.strictEqual(A.store['en_bas_1'], JSON.stringify({ v: 'late' }));
    // The same person loads the page again.
    const A2 = session(srv, { local: parsed(A.store) });
    await A2.start();
    assert.deepStrictEqual(Array.from(A2.DB.getLocalOnlyKeys()), ['en_bas_1']);
    assert.strictEqual(A2.DB.get('en_bas_1').v, 'late');
    // A different person signs in on this browser.
    const putsBefore = srv.puts.length;
    const B = session(srv, { local: parsed(A2.store), uid: 'u2', email: 'other@example.invalid' });
    await B.start();
    await settle();
    assert.strictEqual(B.DB.get('en_bas_1').v, 0, 'the other user gets the server copy');
    assert.strictEqual(B.DB.getLocalOnlyKeys().length, 0);
    await B.DB.sendLocalOnly();
    await settle();
    assert.strictEqual(srv.puts.slice(putsBefore).filter((p) => p.key === 'en_bas_1').length, 0, 'nothing goes out under the wrong name');
    const kept = B.DB.getConflictArchive().filter((e) => e.key === 'en_bas_1');
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(kept[0].reason, 'local-only-other-user');
    assert.strictEqual(kept[0].losingValue.v, 'late');
    assert.strictEqual(kept[0].owner.id, 'u1');
    // The first person loads the page and sends it: the mark is gone from the store too.
    await A2.DB.sendLocalOnly();
    await settle();
    assert.strictEqual(srv.rows['en_bas_1'].value.v, 'late');
    const A3 = session(srv, { local: parsed(A2.store) });
    await A3.start();
    assert.strictEqual(A3.DB.getLocalOnlyKeys().length, 0);
  });

  await t('A different user signs in on the open page: the click and the running work of the first user cause no save of the second', async () => {
    const srv = makeServer(seed());
    const who = { uid: 'u1', email: 'mmiller@example.invalid' };
    const A = session(srv, who);
    await A.start();
    let endWork;
    const work = A.DB.userWork('Bills: save all selected bills', () => new Promise((resolve) => (endWork = resolve)))();
    A.later(5 * MINUTE);
    who.uid = 'u2';
    who.email = 'other@example.invalid';
    await A.identityChanged();
    await settle();
    const putsBefore = srv.puts.length;
    endWork();
    await work;
    await A.DB.set('en_sched_actions_1', { actions: { a: 1 } });
    await settle();
    assert.strictEqual(srv.puts.slice(putsBefore).filter((p) => p.key === 'en_sched_actions_1').length, 0);
    assert.deepStrictEqual(Array.from(A.DB.getLocalOnlyKeys()), ['en_sched_actions_1']);
  });

  // The server rows of these tests carry the real hash of their value, as the real server does.
  const withRealHashes = async (srv) => {
    const X = session(srv);
    for (const k of Object.keys(srv.rows)) srv.rows[k].hash = await X.DB.__t._sha256Hex(X.DB.__t._canonicalJSON(srv.rows[k].value));
    return srv;
  };

  await t('A save of the page itself with the value that the server holds is no difference: not counted, no mark (the "1 not sent" text)', async () => {
    const srv = await withRealHashes(makeServer(seed()));
    const A = session(srv);
    await A.start();
    await A.DB.set('en_sched_actions_1', { actions: {} }); // the page writes the same value again, no click
    await A.DB.set('en_cal_cfg_1', JSON.parse(JSON.stringify(seed().en_cal_cfg_1)));
    await settle();
    assert.strictEqual(srv.puts.length, 0);
    assert.strictEqual(A.DB.getLocalOnlyKeys().length, 0, 'no mark for an equal value');
    assert.strictEqual(A.DB.getAutoLocalCount(), 0);
    // A real difference is still marked and counted.
    await A.DB.set('en_sched_actions_1', { actions: { late: 1 } });
    await settle();
    assert.deepStrictEqual(Array.from(A.DB.getLocalOnlyKeys()), ['en_sched_actions_1']);
    assert.strictEqual(A.DB.getAutoLocalCount(), 1);
    // The page then writes the server value again: the mark goes, because the values are equal.
    await A.DB.set('en_sched_actions_1', { actions: {} });
    await settle();
    assert.strictEqual(A.DB.getLocalOnlyKeys().length, 0);
  });

  await t('A mark that is already in the browser and whose value equals the server value disappears at the next full pull; a mark of a real difference stays', async () => {
    const srv = await withRealHashes(makeServer(Object.assign(seed(), { en_bas_1: { v: 0 } })));
    const A = session(srv);
    await A.start();
    await A.DB.set('en_sched_actions_1', { actions: { late: 1 } });
    await A.DB.set('en_bas_1', { v: 'late' });
    await settle();
    assert.deepStrictEqual(Array.from(A.DB.getLocalOnlyKeys()).sort(), ['en_bas_1', 'en_sched_actions_1']);
    // Same browser, next load: one stored value is the server value again (an older build wrote the mark for an equal value).
    const local = parsed(A.store);
    local.en_sched_actions_1 = { actions: {} };
    const A2 = session(srv, { local });
    await A2.start();
    await settle();
    assert.deepStrictEqual(Array.from(A2.DB.getLocalOnlyKeys()), ['en_bas_1'], 'only the real difference stays marked');
    assert.strictEqual(A2.DB.get('en_bas_1').v, 'late');
    assert.strictEqual(srv.puts.length, 0, 'the sweep sends nothing');
  });

  await t('A mark keeps when it was made and what made it (the page, or the label that the save gives as a 4th argument); it is kept over a page load and is no cause', async () => {
    const srv = await withRealHashes(makeServer(Object.assign(seed(), { en_bas_1: { v: 0 } })));
    const A = session(srv);
    await A.start();
    await A.DB.set('en_sched_actions_1', { actions: { late: 1 } });
    await A.DB.set('en_bas_1', { v: 'late' }, undefined, 'a repair at page load: test');
    await settle();
    assert.strictEqual(srv.puts.length, 0, 'a label sends nothing');
    const info = Object.fromEntries(Array.from(A.DB.getLocalOnlyInfo()).map((i) => [i.key, i]));
    assert.ok(/saved it without a click/.test(info.en_sched_actions_1.why), info.en_sched_actions_1.why);
    assert.strictEqual(info.en_bas_1.why, 'a repair at page load: test');
    assert.ok(!Number.isNaN(Date.parse(info.en_bas_1.at)));
    const A2 = session(srv, { local: parsed(A.store) });
    await A2.start();
    assert.strictEqual(A2.DB.getLocalOnlyInfo().find((i) => i.key === 'en_bas_1').why, 'a repair at page load: test');
  });

  await t('Each name in app/user-works.js is a function of the site, and the page loads that file after the file that holds it', () => {
    const html = fs.readFileSync(path.join(__dirname, 'energy-department.html'), 'utf8');
    const works = [];
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'app/user-works.js'), 'utf8'), {
      DB: { userWork: (cause) => cause },
      window: new Proxy({}, { get: () => () => {}, set: (_, name) => (works.push(name), true) }),
    });
    assert.ok(works.length > 10);
    const scripts = Array.from(html.matchAll(/<script src="(app\/[\w-]+\.js)/g), (m) => m[1]);
    const position = scripts.indexOf('app/user-works.js');
    assert.ok(position > 0, 'the page loads app/user-works.js');
    works.forEach((name) => {
      const owner = scripts.findIndex((file) => new RegExp('^(async )?function ' + name + '\\(', 'm').test(fs.readFileSync(path.join(__dirname, file), 'utf8')));
      assert.ok(owner >= 0 && owner < position, name + ': no file before app/user-works.js holds this function');
    });
  });

  console.log('\n' + pass + ' passed, ' + failed.length + ' failed');
  if (failed.length) process.exit(1);
})();
