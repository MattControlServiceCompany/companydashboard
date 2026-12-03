'use strict';
// Tests for the Netlify scheduled function netlify/functions/calendar-daily-sync.mjs and the PC backup rule.
// Synthetic feed, in-memory fake of the database REST API and the feed host. No network, no real data, no client names.
// Run: node tools/test-calendar-netlify-sync.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const { canonicalJSON, sha256Hex } = require(path.join(ROOT, 'netlify/lib/kv-hash.js'));
const daily = require(path.join(ROOT, 'scripts/calendar-daily-sync.js'));
const core = require(path.join(ROOT, 'netlify/functions/lib/calendar/daily-sync-core.js'));

let pass = 0;
let fail = 0;
async function t(name, fn) {
  try {
    await fn();
    pass++;
    console.log('PASS ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL ' + name + ' -> ' + (e && e.message));
  }
}

const FEED_URL = 'https://calendar.google.com/' + 'calendar/ical/example.test_fake/public/basic.ics';
const SECRET = 'test-secret-value-123';
const DB_URL = 'https://db.example.test';
const NOW = new Date('2026-12-02T11:00:00Z');
const PID = '1';
const K = (kind) => kind + PID;

function vevent(e) {
  return ['BEGIN:VEVENT', 'UID:' + e.uid, 'DTSTAMP:20260101T000000Z', 'DTSTART:' + e.start, 'DTEND:' + e.end, 'SUMMARY:' + e.title, 'LOCATION:' + (e.location || ''), 'SEQUENCE:0', 'END:VEVENT'].join('\r\n');
}
const ics = (events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Example//Test//EN', ...events.map(vevent), 'END:VCALENDAR', ''].join('\r\n');
const ev = (n, over) => Object.assign({ uid: 'evt-00' + n + '@example.test', title: 'Example Event ' + n, start: '2026120' + n + 'T150000Z', end: '2026120' + n + 'T160000Z', location: 'Room ' + n }, over || {});
const FEED_V0 = [ev(3), ev(4), ev(5)];
// v1: event 3 removed, event 4 moved to another room, event 6 added.
const FEED_V1 = [ev(4, { location: 'Room 9' }), ev(5), ev(6)];

function makeServer(feedRef) {
  const srv = { kv: {}, hist: [], calls: [], feedCalls: 0 };
  srv.put = (key, value, by) => {
    const old = srv.kv[key];
    srv.kv[key] = { key, value: JSON.parse(JSON.stringify(value)), version: old ? old.version + 1 : 1, hash: sha256Hex(canonicalJSON(value)), deleted: false, updated_by: by || 'someone', updated_at: '2026-11-12T00:00:00Z' };
  };
  const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => JSON.parse(JSON.stringify(body)), text: async () => JSON.stringify(body) });
  srv.fetch = async (url, init) => {
    init = init || {};
    const u = new URL(url);
    if (u.hostname === 'calendar.google.com') {
      srv.feedCalls++;
      if (feedRef.fail) return { status: 500, ok: false, headers: { get: () => null }, body: null, text: async () => '' };
      return { status: 200, ok: true, headers: { get: () => null }, body: null, text: async () => ics(feedRef.events) };
    }
    assert.ok(init.headers && init.headers.apikey === SECRET, 'the key is sent');
    const rel = u.pathname.replace(/^.*\/rest\/v1\//, '');
    const q = u.searchParams;
    const method = init.method || 'GET';
    srv.calls.push(method + ' ' + rel);
    const body = init.body ? JSON.parse(init.body) : null;
    if (rel === 'kv' && method === 'GET') {
      let rows = Object.values(srv.kv);
      const kf = q.get('key');
      if (kf && kf.startsWith('in.(')) {
        const ks = kf.slice(4, -1).split(',');
        rows = rows.filter((r) => ks.includes(r.key));
      } else if (kf && kf.startsWith('like.')) {
        const re = new RegExp('^' + kf.slice(5).replace(/\*/g, '.*'));
        rows = rows.filter((r) => re.test(r.key));
      }
      if (q.get('deleted') === 'eq.false') rows = rows.filter((r) => !r.deleted);
      return json(200, rows);
    }
    if (rel === 'kv' && method === 'POST') {
      const r = body[0];
      if (srv.kv[r.key]) return json(409, {});
      srv.kv[r.key] = Object.assign({}, r);
      return json(201, []);
    }
    if (rel === 'kv' && method === 'PATCH') {
      const key = q.get('key').slice(3);
      const ver = Number(q.get('version').slice(3));
      const row = srv.kv[key];
      if (!row || row.version !== ver) return json(200, []);
      Object.assign(row, body);
      return json(200, [row]);
    }
    if (rel === 'kv_history' && method === 'GET') {
      const key = q.get('key').slice(3);
      const ver = Number(q.get('version').slice(3));
      return json(200, srv.hist.filter((h) => h.key === key && h.version === ver).map(() => ({ id: 1 })));
    }
    if (rel === 'kv_history' && method === 'POST') {
      srv.hist.push(body[0]);
      return json(201, []);
    }
    throw new Error('unexpected call ' + method + ' ' + rel);
  };
  srv.writes = () => srv.calls.filter((c) => !c.startsWith('GET'));
  return srv;
}

async function seed(srv, buildSnapshot, checkAt) {
  const feed0 = async () => ({ status: 200, ok: true, headers: { get: () => null }, body: null, text: async () => ics(FEED_V0) });
  const snap0 = await buildSnapshot({ icsUrl: FEED_URL, timezone: 'America/Chicago' }, { fetchImpl: feed0, now: new Date('2026-12-01T11:00:00Z') });
  srv.put('en_projects', [{ id: 1, name: 'Example Project', districtCalendar: [] }], 'seed');
  srv.put(K('en_cal_cfg_'), { icsUrl: FEED_URL, timezone: 'America/Chicago' }, 'seed');
  srv.put(K('en_cal_snap_'), snap0, 'seed');
  srv.put(K('en_cal_hist_'), [], 'seed');
  srv.put(K('en_sched_actions_'), { actions: { 'evt-003@example.test': { id: 'evt-003@example.test', date: '2026-12-03', text: 'Example action', program: 'AHU-1', eventIds: ['evt-003@example.test'], status: 'open', openedAt: '2026-12-01T00:00:00Z', note: '' } } }, 'seed');
  srv.put(K('en_bas_acthist_'), [], 'seed');
  if (checkAt) srv.put(K('en_cal_check_'), { at: checkAt, by: 'daily-calendar-sync', count: 3 }, 'daily-calendar-sync');
}

// Ids made from the clock and a random number are the only parts that differ between two runs (so the hash differs too; each hash is checked against its own value).
const norm = (v) => JSON.parse(JSON.stringify(v).replace(/calh_[0-9a-z]+/g, 'calh_X').replace(/bash_[0-9a-z]+/g, 'bash_X'));
const rowsOf = (srv) => Object.fromEntries(Object.values(srv.kv).map((r) => [r.key, norm({ value: r.value, version: r.version, hash: null, updated_by: r.updated_by })]));
const histOf = (srv) => norm(srv.hist.map((h) => ({ key: h.key, version: h.version, value: h.value, updated_by: h.updated_by })));

(async () => {
  const { buildSnapshot } = await import(pathToFileURL(path.join(ROOT, 'netlify/functions/lib/calendar/snapshot.mjs')).href);
  const fn = await import(pathToFileURL(path.join(ROOT, 'netlify/functions/calendar-daily-sync.mjs')).href);
  const ENV = { SUPABASE_URL: DB_URL, SUPABASE_SECRET_KEY: SECRET };
  const runHandler = async (srv, deps) => {
    const lines = [];
    const keep = [console.log, console.error];
    console.log = (...a) => lines.push(a.join(' '));
    console.error = (...a) => lines.push(a.join(' '));
    try {
      const res = await fn.makeHandler(Object.assign({ env: ENV, fetchImpl: srv.fetch, now: NOW }, deps || {}))();
      return Object.assign({ lines }, res);
    } finally {
      console.log = keep[0];
      console.error = keep[1];
    }
  };
  const runPc = (srv, over) => daily.run(Object.assign({ store: daily.remoteStore(DB_URL, SECRET, srv.fetch), now: NOW, fetchImpl: srv.fetch, log: () => {} }, over || {}));

  await t('function writes exactly the 5 keys of the PC script, with the same values, versions, writer and history rows', async () => {
    const a = makeServer({ events: FEED_V1 });
    const b = makeServer({ events: FEED_V1 });
    await seed(a, buildSnapshot);
    await seed(b, buildSnapshot);
    const res = await runHandler(a);
    assert.strictEqual(res.statusCode, 200);
    const r = await runPc(b);
    assert.strictEqual(r.exitCode, 0);
    assert.ok(a.writes().length > 0);
    assert.deepStrictEqual(a.calls, b.calls, 'same database calls in the same order');
    assert.deepStrictEqual(rowsOf(a), rowsOf(b), 'same rows');
    assert.deepStrictEqual(histOf(a), histOf(b), 'same history rows');
    // The exact writes of the function.
    const written = Object.values(a.kv).filter((x) => x.updated_by === 'daily-calendar-sync').map((x) => x.key).sort();
    assert.deepStrictEqual(written, ['en_bas_acthist_1', 'en_cal_check_1', 'en_cal_hist_1', 'en_cal_snap_1', 'en_sched_actions_1']);
    assert.strictEqual(a.kv.en_cal_check_1.value.at, NOW.toISOString());
    assert.deepStrictEqual(Object.keys(a.kv.en_cal_check_1.value).sort(), ['at', 'by', 'count']);
    assert.strictEqual(a.kv.en_cal_check_1.value.count, 3);
    assert.strictEqual(a.kv.en_cal_snap_1.version, 2);
    assert.strictEqual(a.kv.en_cal_check_1.version, 1);
    Object.values(a.kv).forEach((x) => assert.strictEqual(x.hash, sha256Hex(canonicalJSON(x.value)), x.key + ' hash'));
    assert.strictEqual(a.kv.en_projects.version, 1, 'no other key is written');
  });

  await t('function: the same feed again writes only en_cal_check_1', async () => {
    const srv = makeServer({ events: FEED_V1 });
    await seed(srv, buildSnapshot);
    await runHandler(srv);
    const before = JSON.parse(JSON.stringify(srv.kv));
    const res = await runHandler(srv, { now: new Date('2026-12-03T11:00:00Z') });
    assert.strictEqual(res.statusCode, 200);
    const moved = Object.keys(srv.kv).filter((k) => JSON.stringify(srv.kv[k]) !== JSON.stringify(before[k]));
    assert.deepStrictEqual(moved, ['en_cal_check_1']);
    assert.strictEqual(srv.kv.en_cal_check_1.value.at, '2026-12-03T11:00:00.000Z');
  });

  await t('function dry run (env CALENDAR_SYNC_DRY_RUN=1 or dryRun) reads but writes nothing', async () => {
    for (const deps of [{ env: Object.assign({ CALENDAR_SYNC_DRY_RUN: '1' }, ENV) }, { dryRun: true }]) {
      const srv = makeServer({ events: FEED_V1 });
      await seed(srv, buildSnapshot);
      const res = await runHandler(srv, deps);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(srv.writes().length, 0, 'no write call');
      assert.strictEqual(srv.feedCalls, 1);
    }
  });

  await t('function: feed error returns 500 and writes nothing', async () => {
    const srv = makeServer({ events: FEED_V1, fail: true });
    await seed(srv, buildSnapshot);
    const res = await runHandler(srv);
    assert.strictEqual(res.statusCode, 500);
    assert.strictEqual(srv.writes().length, 0);
  });

  await t('function: missing env returns 500 before any call', async () => {
    const srv = makeServer({ events: FEED_V1 });
    const res = await runHandler(srv, { env: {} });
    assert.strictEqual(res.statusCode, 500);
    assert.strictEqual(srv.calls.length + srv.feedCalls, 0);
  });

  await t('function log lines hold no key and no feed address', async () => {
    const srv = makeServer({ events: FEED_V1 });
    await seed(srv, buildSnapshot);
    const ok = await runHandler(srv);
    const bad = makeServer({ events: FEED_V1, fail: true });
    await seed(bad, buildSnapshot);
    const fl = await runHandler(bad);
    const text = ok.lines.concat(fl.lines).join('\n');
    assert.ok(text.length > 0);
    assert.ok(!text.includes(SECRET) && !text.includes('calendar.google.com') && !text.includes(DB_URL));
  });

  await t('function file has no copy of the sync rules; schedule is declared once in netlify.toml', () => {
    const src = fs.readFileSync(path.join(ROOT, 'netlify/functions/calendar-daily-sync.mjs'), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(/daily-sync-core\.js/.test(src) && /snapshot\.mjs/.test(src));
    assert.ok(!/diffSnapshots|CalendarSync|SchedActions|en_cal_/.test(src), 'no sync rule in the function');
    assert.ok(!/schedule/i.test(src), 'schedule is not in the function file');
    const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
    assert.ok(/\[functions\."calendar-daily-sync"\]\s*\n\s*schedule = "0 11 \* \* \*"/.test(toml));
    const script = fs.readFileSync(path.join(ROOT, 'scripts/calendar-daily-sync.js'), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(/daily-sync-core\.js/.test(script) && !/CalendarSync|SchedActions|diffSnapshots/.test(script), 'the PC script holds no sync rule');
  });

  // --- PC backup rule (CAL-1) ---
  await t('isFresh: under 20 h is fresh; 20 h or more, no row, a deleted row and a bad time are not', () => {
    const now = NOW.getTime();
    const row = (hoursAgo) => ({ value: { at: new Date(now - hoursAgo * 3600e3).toISOString() } });
    assert.strictEqual(core.BACKUP_MIN_AGE_HOURS, 20);
    assert.strictEqual(core.isFresh(row(19.9), now, 20), true);
    assert.strictEqual(core.isFresh(row(20), now, 20), false);
    assert.strictEqual(core.isFresh(row(30), now, 20), false);
    assert.strictEqual(core.isFresh(undefined, now, 20), false);
    assert.strictEqual(core.isFresh({ deleted: true, value: row(1).value }, now, 20), false);
    assert.strictEqual(core.isFresh({ value: { at: 'not a time' } }, now, 20), false);
    assert.strictEqual(core.isFresh(row(-5), now, 20), false, 'a time far in the future is a clock error: sync');
  });

  await t('PC backup: en_cal_check 10 h old -> project skipped, no feed read, no write', async () => {
    const srv = makeServer({ events: FEED_V1 });
    await seed(srv, buildSnapshot, new Date(NOW.getTime() - 10 * 3600e3).toISOString());
    const r = await runPc(srv, { skipIfReadWithinHours: 20 });
    assert.strictEqual(r.exitCode, 0);
    assert.strictEqual(r.results[0].status, 'fresh');
    assert.strictEqual(srv.feedCalls, 0);
    assert.strictEqual(srv.writes().length, 0);
  });

  await t('PC backup: en_cal_check 21 h old -> syncs; no check row -> syncs; --force (0) -> syncs', async () => {
    for (const checkAt of [new Date(NOW.getTime() - 21 * 3600e3).toISOString(), null]) {
      const srv = makeServer({ events: FEED_V1 });
      await seed(srv, buildSnapshot, checkAt);
      const r = await runPc(srv, { skipIfReadWithinHours: 20 });
      assert.strictEqual(r.results[0].status, 'written');
      assert.strictEqual(srv.feedCalls, 1);
      assert.strictEqual(srv.kv.en_cal_check_1.value.at, NOW.toISOString());
    }
    const srv = makeServer({ events: FEED_V1 });
    await seed(srv, buildSnapshot, new Date(NOW.getTime() - 1 * 3600e3).toISOString());
    const r = await runPc(srv, { skipIfReadWithinHours: 0 });
    assert.strictEqual(r.results[0].status, 'written');
  });

  await t('PC backup: a dry run never skips; the daily job passes 20 hours unless --force', async () => {
    const srv = makeServer({ events: FEED_V1 });
    await seed(srv, buildSnapshot, new Date(NOW.getTime() - 1 * 3600e3).toISOString());
    const r = await runPc(srv, { skipIfReadWithinHours: 20, dryRun: true });
    assert.strictEqual(r.results[0].status, 'dry-run');
    const script = fs.readFileSync(path.join(ROOT, 'scripts/calendar-daily-sync.js'), 'utf8');
    assert.ok(/skipIfReadWithinHours: a\.includes\('--force'\) \? 0 : BACKUP_MIN_AGE_HOURS/.test(script));
  });

  await t('after the function ran, the PC job 3 hours later changes nothing', async () => {
    const srv = makeServer({ events: FEED_V1 });
    await seed(srv, buildSnapshot);
    await runHandler(srv);
    const before = JSON.parse(JSON.stringify(srv.kv));
    const calls = srv.calls.length;
    const r = await runPc(srv, { skipIfReadWithinHours: 20, now: new Date(NOW.getTime() + 3 * 3600e3) });
    assert.strictEqual(r.results[0].status, 'fresh');
    assert.deepStrictEqual(srv.kv, before);
    assert.strictEqual(srv.calls.slice(calls).filter((c) => !c.startsWith('GET')).length, 0);
  });

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
