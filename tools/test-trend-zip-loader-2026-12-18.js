// tools/test-trend-zip-loader-2026-12-18.js - the paced, localhost-only loader of WebCTRL trend zips (backlog e3efd31d, step 2).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-zip-loader-2026-12-18.js
// Part 1 (vm): the real app/bas-trends.js with the REAL reader (tools/trend-zip-reader.js) on 127.0.0.1 and node fetch.
// Part 2 (headless Chromium, the real page on 127.0.0.1): the button, the panel, the first run of 1 zip, "Continue".
// The zips are MADE AT RUN TIME from SYNTHETIC points (Acme Campus / Building A / AHU-1 ...) in a folder under CH_TMP_ROOT, deleted at the end.
// No data file is committed; no client data, no live site, no Supabase.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

let JSZip = null;
try {
  JSZip = require('jszip');
} catch (e) {
  console.log('SKIP test-trend-zip-loader-2026-12-18 (no JSZip)');
  process.exit(0);
}
const TMP = require('./tmp-root.js');
const reader = require('./trend-zip-reader.js');

// ---------------------------------------------------------------- synthetic zips
function pointFile(unitPath, point, rows) {
  const lines = ['﻿"' + unitPath + ' / ' + point + '"', '"Date","Excel Time","Value","Notes"'];
  rows.forEach((r) => lines.push('"' + r[0] + '","46010.5","' + r[1] + '"'));
  return lines.join('\r\n') + '\r\n';
}
const SITE = 'Acme Campus / Building A / First Floor / ';
const U1 = SITE + 'AHU-1';
const U2 = SITE + 'AHU-2';
const UX = SITE + 'Mystery-9';
const FAN = [['12/19/2025 12:00:00.160 AM CST', 1], ['12/20/2025 12:00:00 AM CST', 0], ['12/21/2025 01:30:15 PM CST', 1], ['12/22/2025 11:59:59 PM CST', 'n/a']];
const SAT = [['12/19/2025 07:00:00 CST', 55.5], ['12/19/2025 07:05:00 CST', 56], ['12/19/2025 07:10:00 CST', 57.25]];
const DAT = [['12/19/2025 07:00:00 CST', 60], ['12/19/2025 07:05:00 CST', 61]];
const MYS = [['12/19/2025 07:00:00 CST', 5], ['12/19/2025 07:05:00 CST', 6]];
async function zipBuffer(files) {
  const z = new JSZip();
  Object.keys(files).forEach((n) => z.file(n, files[n]));
  return z.generateAsync({ type: 'nodebuffer' });
}
const zipMulti = (satRows) => ({ 'a-fan.csv': pointFile(U1, 'Fan Status', FAN), 'a-sat.csv': pointFile(U1, 'Supply Air Temperature', satRows || SAT), 'b-dat.csv': pointFile(U2, 'Discharge Air Temperature', DAT), 'x-m.csv': pointFile(UX, 'Mystery Point', MYS) });
const zipLater = () => ({ 'a-sat.csv': pointFile(U1, 'Supply Air Temperature', [['01/05/2026 07:00:00 CST', 70], ['01/05/2026 07:05:00 CST', 71]]) });
const zipOnlyUnmatched = () => ({ 'x-m.csv': pointFile(UX, 'Mystery Point', MYS) });

// ---------------------------------------------------------------- sandbox (the real app code in a vm)
function makeSandbox(hostname) {
  const kv = {};
  const ssetLog = [];
  const blobs = {};
  const events = [];
  const sb = { console, Date, Math, JSON, Object, parseFloat, parseInt, isNaN, String, Array, Number, RegExp, Map, Set, Promise, setTimeout, Float64Array, Infinity, URL, encodeURIComponent, fetch: (u) => fetch(u) };
  sb.window = sb;
  sb.window.indexedDB = {};
  sb.location = { hostname: hostname || '127.0.0.1' };
  sb.window.location = sb.location;
  sb.document = { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement() { return { style: {}, appendChild() {}, classList: { add() {} } }; }, body: { appendChild() {} } };
  const ls = {};
  sb.localStorage = { getItem: (k) => (ls[k] === undefined ? null : ls[k]), setItem: (k, v) => (ls[k] = String(v)) };
  sb.sget = (k, d) => (kv[k] === undefined ? d : JSON.parse(JSON.stringify(kv[k])));
  sb.pendingWrites = 0;
  sb.sset = (k, v) => {
    const text = JSON.stringify(v);
    kv[k] = JSON.parse(text);
    ssetLog.push({ key: k, bytes: text.length });
    events.push('write:' + k);
    sb.pendingWrites = 3; // the write stays pending for 3 polls
  };
  sb.showToast = () => {};
  sb.PICTURE_STORE_CACHE = 'blobs';
  sb._pictureFolderStoreRun = (mode, fn) => Promise.resolve(fn({ put: (rec, key) => (blobs[key] = rec), get: (key) => blobs[key], delete: (key) => delete blobs[key] }));
  sb.JSZip = JSZip;
  sb.DB = { isReady: () => true, hasPendingWrites: () => sb.pendingWrites > 0, getQueueDepth: () => 0 };
  sb.__kv = kv;
  sb.__ssetLog = ssetLog;
  sb.__blobs = blobs;
  sb.__events = events;
  sb.__ls = ls;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'csv-parser.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'equipment-matrix.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'bas-trends.js'), 'utf8'), sb);
  // the project: one building; the Equipment Matrix names AHU-1 and AHU-2 of it
  kv.en_projects = [{ id: 'projA', name: 'Project A', buildings: [{ id: 'bldgA', name: 'Building A' }] }];
  kv.en_eqmatrix_projA = { rows: [{ building: 'Building A', equipName: 'AHU-1' }, { building: 'Building A', equipName: 'AHU-2' }], importedAt: null, buildings: [] };
  return sb;
}

// a fast fake clock: sleeps are recorded, not waited
const ONE_TIME = new Date(2026, 0, 5, 8, 0, 0); // one file time for the zips of the folder: the run then reads them in the order of their names (the newest first)
function fastRunOpts(sb, folderUrl, extra) {
  const sleeps = [];
  const base = {
    reader: sb.btTzMakeReader(folderUrl),
    gapMs: 60000,
    sleep: (ms) => {
      sleeps.push(ms);
      sb.__events.push('sleep:' + ms);
      if (ms === 500 && sb.pendingWrites > 0) sb.pendingWrites--; // a poll of the idle check
      return Promise.resolve();
    },
  };
  return Object.assign(base, extra || {}, { __sleeps: sleeps });
}
const run = (sb, opts) => sb.btTzRun(opts);
const writesOf = (sb, key) => sb.__ssetLog.filter((w) => w.key === key);

// ---------------------------------------------------------------- the reader server of the test
function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function rawGet(port, urlPath, headers, method) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: method || 'GET', headers: headers || {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const deepEq = (actual, expected, msg) => assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), msg); // vm arrays are of another realm: compare as JSON
const queue = [];
const t = (name, fn) => queue.push({ name, fn });
const ctx = {};

t('reader: list shows the zips (name, size, mtime), skips a same-size "(1)" copy and files that are not trend zips', async () => {
  const r = await rawGet(ctx.port, '/trend-zips/list');
  assert.strictEqual(r.status, 200);
  const body = JSON.parse(r.body.toString());
  deepEq(body.files.map((f) => f.name), ['Acme A1 CSV (2).zip', 'Acme A1 CSV.zip', 'Acme B2 CSV.zip', 'Acme C3 CSV.zip']);
  assert.strictEqual(body.skippedCopies, 1);
  body.files.forEach((f) => assert.ok(f.size > 0 && typeof f.mtime === 'number'));
});

t('reader: file streams the exact bytes of a listed zip', async () => {
  const r = await rawGet(ctx.port, '/trend-zips/file?name=' + encodeURIComponent('Acme B2 CSV.zip'));
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.equals(fs.readFileSync(path.join(ctx.folder, 'Acme B2 CSV.zip'))));
});

t('reader: refuses a name that is not in the list, path parts, a skipped copy and non-zip files', async () => {
  for (const name of ['notes.txt', '../Acme B2 CSV.zip', 'sub/Acme B2 CSV.zip', '..\\Acme B2 CSV.zip', 'Acme A1 CSV (1).zip', 'missing CSV.zip', '']) {
    const r = await rawGet(ctx.port, '/trend-zips/file?name=' + encodeURIComponent(name));
    assert.strictEqual(r.status, 404, 'name "' + name + '" got ' + r.status);
  }
  assert.strictEqual((await rawGet(ctx.port, '/trend-zips/file')).status, 404);
});

t('reader: refuses a non-local Host header, a non-local Origin and any method but GET (write attempts)', async () => {
  assert.strictEqual((await rawGet(ctx.port, '/trend-zips/list', { Host: 'evil.example.com' })).status, 403);
  assert.strictEqual((await rawGet(ctx.port, '/trend-zips/list', { Host: '127.0.0.1.evil.com' })).status, 403);
  assert.strictEqual((await rawGet(ctx.port, '/trend-zips/list', { Origin: 'https://evil.example.com' })).status, 403);
  assert.strictEqual((await rawGet(ctx.port, '/trend-zips/list', { Origin: 'http://127.0.0.1:8888' })).status, 200);
  assert.strictEqual((await rawGet(ctx.port, '/trend-zips/list', {}, 'POST')).status, 405);
  assert.strictEqual((await rawGet(ctx.port, '/trend-zips/file?name=x', {}, 'DELETE')).status, 405);
  assert.strictEqual((await rawGet(ctx.port, '/other')).status, 404);
  const cors = await rawGet(ctx.port, '/trend-zips/list', { Origin: 'http://localhost:8888' });
  assert.strictEqual(cors.headers['access-control-allow-origin'], 'http://localhost:8888');
});

t('reader: refuses a remote socket address (isLocalRequest) and listens on 127.0.0.1 only', () => {
  const mk = (address, host, origin) => ({ socket: { remoteAddress: address }, headers: { host, origin } });
  assert.strictEqual(reader.isLocalRequest(mk('127.0.0.1', '127.0.0.1:8899')), true);
  assert.strictEqual(reader.isLocalRequest(mk('::ffff:127.0.0.1', 'localhost:8899')), true);
  assert.strictEqual(reader.isLocalRequest(mk('192.168.1.20', '127.0.0.1:8899')), false);
  assert.strictEqual(reader.isLocalRequest(mk('10.0.0.5', 'localhost')), false);
  assert.strictEqual(reader.isLocalRequest(mk('203.0.113.9', '203.0.113.9:8899')), false);
  assert.strictEqual(ctx.server.address().address, '127.0.0.1');
});

t('reader: never writes: the folder is the same after the requests', async () => {
  const names = fs.readdirSync(ctx.folder).sort();
  deepEq(names, ctx.namesAtStart);
  names.forEach((n) => assert.strictEqual(fs.statSync(path.join(ctx.folder, n)).mtimeMs, ctx.mtimesAtStart[n]));
});

t('button: only on localhost / 127.0.0.1; a non-local host gets no box and loses an old one', () => {
  const sb = makeSandbox('dashboard.example.net');
  ['localhost', '127.0.0.1'].forEach((h) => assert.strictEqual(sb.btTzLoaderAvailable(h), true));
  ['dashboard.example.net', 'example.com', '127.0.0.1.evil.com', 'localhost.evil.com', '', undefined].forEach((h) => assert.strictEqual(sb.btTzLoaderAvailable(h === undefined ? 'x' : h), false));
  assert.strictEqual(sb.btTzLoaderAvailable(), false); // reads window.location.hostname = the non-local host
  let inserted = 0;
  let removed = 0;
  const box = { id: 'tz-loader', parentNode: { removeChild() { removed++; } } };
  const parent = { insertBefore() { inserted++; } };
  sb.document.getElementById = (id) => (id === 'trendgraphs-host' ? { parentNode: parent } : id === 'tz-loader' ? box : null);
  sb.btTzMountLoader();
  assert.strictEqual(inserted, 0, 'no box inserted on a non-local host');
  assert.strictEqual(removed, 1, 'a box left over is removed');
  const local = makeSandbox('localhost');
  let made = 0;
  local.document.getElementById = (id) => (id === 'trendgraphs-host' ? { parentNode: { insertBefore() { made++; } } } : null);
  local.document.createElement = () => ({ style: {}, set innerHTML(v) {}, get innerHTML() { return ''; } });
  local._escHtml = (s) => s;
  local.btTzMountLoader();
  assert.strictEqual(made, 1, 'the box is inserted on localhost');
});

t('multi-unit zip: every matched unit is stored (own key), the unmatched path is listed and not stored, no building is created, ONE write', async () => {
  const sb = makeSandbox();
  const opts = fastRunOpts(sb, ctx.url);
  const realList = opts.reader.list;
  opts.reader = { list: () => realList().then((l) => ({ files: l.files.slice(0, 1) })), file: opts.reader.file }; // the first zip only
  const s = await run(sb, opts);
  const z = s.loaded[0];
  assert.strictEqual(z.name, 'Acme A1 CSV (2).zip');
  assert.strictEqual(z.units, 2);
  assert.strictEqual(z.points, 3); // Fan, SAT, DAT
  assert.strictEqual(z.samples, 3 + 4 + 2); // Fan 3 numbers, SAT 4, DAT 2
  assert.strictEqual(z.badCells, 1); // the "n/a" row
  deepEq(z.unmatched, [{ unitPath: UX, reason: 'No Equipment Matrix row for Mystery-9 in Building A (Project A): not loaded' }]);
  deepEq(Object.keys(sb.__blobs).filter((k) => k.indexOf('trendgraph|') === 0).sort(), ['trendgraph|projA|bldgA|AHU-1', 'trendgraph|projA|bldgA|AHU-2']);
  assert.strictEqual(JSON.stringify(Object.keys(sb.__blobs).filter((k) => k.indexOf('trendgraph|') === 0).map((k) => sb.__blobs[k])).indexOf('Mystery'), -1, 'the unmatched unit is not stored as samples');
  deepEq(Object.keys(sb.__kv.en_bas_projA.buildings), ['bldgA'], 'no building created');
  deepEq(Object.keys(sb.__kv.en_bas_projA.buildings.bldgA.equipment).sort(), ['AHU-1', 'AHU-2']);
  assert.strictEqual(writesOf(sb, 'en_bas_projA').length, 1, 'ONE en_bas_projA write for the zip with 2 units');
  assert.ok(JSON.stringify(sb.__kv.en_bas_projA).indexOf('"y"') < 0, 'no samples in the synced key');
  assert.strictEqual(z.syncedBytes, writesOf(sb, 'en_bas_projA')[0].bytes);
  console.log('    synced bytes of en_bas_projA after the 2-unit zip: ' + z.syncedBytes);
  assert.strictEqual(sb.__ssetLog.filter((w) => w.key.indexOf('trendzipledger') >= 0 || w.key.indexOf('trendgraph') >= 0).length, 0, 'ledger and samples never go through sset (never sync)');
  assert.ok(sb.__blobs['trendzipledger'].zips['Acme A1 CSV (2).zip'], 'the ledger row is in the local store');
});

t('full run: one en_bas_<proj> write per zip that stores units; a zip with only unmatched units writes nothing and is listed', async () => {
  const sb = makeSandbox();
  const opts = fastRunOpts(sb, ctx.url);
  const s = await run(sb, opts);
  assert.strictEqual(s.stopped, 'done');
  deepEq(s.loaded.map((z) => z.name), ['Acme A1 CSV (2).zip', 'Acme A1 CSV.zip', 'Acme B2 CSV.zip', 'Acme C3 CSV.zip']);
  deepEq(s.loaded.map((z) => z.units), [2, 2, 1, 0]);
  const c3 = s.loaded[3];
  assert.strictEqual(c3.unmatched.length, 1);
  assert.strictEqual(c3.unmatched[0].unitPath, UX);
  assert.strictEqual(writesOf(sb, 'en_bas_projA').length, 3, 'zips A1(2), A1, B2 write once each; C3 stores nothing and writes nothing');
  assert.strictEqual(sb.__blobs['trendzipledger'].zips['Acme C3 CSV.zip'].unmatched[0].unitPath, UX, 'the ledger keeps the unmatched path so it stays visible');
  const sat = sb.__blobs['trendgraph|projA|bldgA|AHU-1'].points.filter((p) => p.name === 'Supply Air Temperature')[0];
  assert.strictEqual(sat.t.length, 4 + 2, 'samples merge: A1(2) has 4, A1 repeats 3 of them (no doubles), B2 adds 2');
  console.log('    synced bytes of en_bas_projA after each write: ' + writesOf(sb, 'en_bas_projA').map((w) => w.bytes).join(', '));
});

t('list: the newest zip is read first; zips of one time keep the order of the list', async () => {
  const sb = makeSandbox();
  const files = [['a', 5], ['b', 9], ['c', 5], ['d', 7]].map((one) => ({ name: one[0] + ' CSV.zip', size: 1, mtime: one[1] }));
  const order = sb.btTzPendingZips(files, { v: 1, zips: {} }, [], '').map((item) => item.file.name[0]).join('');
  assert.strictEqual(order, 'bdac');
});

t('ledger: a second run loads nothing; a changed zip (size and mtime) is loaded again; samples merge without doubles', async () => {
  const sb = makeSandbox();
  await run(sb, fastRunOpts(sb, ctx.url));
  const writesBefore = writesOf(sb, 'en_bas_projA').length;
  const again = await run(sb, fastRunOpts(sb, ctx.url));
  assert.strictEqual(again.loaded.length, 0);
  assert.strictEqual(writesOf(sb, 'en_bas_projA').length, writesBefore);
  const file = path.join(ctx.folder, 'Acme B2 CSV.zip');
  fs.writeFileSync(file, await zipBuffer({ 'a-sat.csv': pointFile(U1, 'Supply Air Temperature', [['01/05/2026 07:00:00 CST', 70], ['01/05/2026 07:05:00 CST', 71], ['01/05/2026 07:10:00 CST', 72]]) }));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const changed = await run(sb, fastRunOpts(sb, ctx.url));
  deepEq(changed.loaded.map((z) => z.name), ['Acme B2 CSV.zip']);
  assert.strictEqual(writesOf(sb, 'en_bas_projA').length, writesBefore + 1);
  const sat = sb.__blobs['trendgraph|projA|bldgA|AHU-1'].points.filter((p) => p.name === 'Supply Air Temperature')[0];
  assert.strictEqual(sat.t.length, 4 + 3, 'A1(2) 4 values + changed B2 3 values (no doubles; B2 had 2)');
  fs.writeFileSync(file, await zipBuffer(zipLater())); // back to the first content and file time for the next tests
  fs.utimesSync(file, ONE_TIME, ONE_TIME);
});

t('pacing: each zip that stores units is followed by a wait until no write is pending, then the gap; the reads do not wait for the gap', async () => {
  const sb = makeSandbox();
  const opts = fastRunOpts(sb, ctx.url, { gapMs: 12345 });
  const realFile = opts.reader.file;
  let requested = 0;
  let allRequested;
  const everyZipRequested = new Promise((resolve) => (allRequested = resolve));
  opts.reader = { list: opts.reader.list, file: (n) => { sb.__events.push('file:' + n); if (++requested === 4) allRequested(); return realFile(n); } };
  const fastSleep = opts.sleep;
  opts.sleep = (ms) => (ms === 12345 ? everyZipRequested.then(() => fastSleep(ms)) : fastSleep(ms)); // the gap lasts until the last zip was requested: a read that waited for the gap would never come
  await run(sb, opts);
  const ev = sb.__events;
  const seq = ev.filter((e) => e.indexOf('write:en_bas') === 0 || e === 'sleep:12345');
  deepEq(seq, ['write:en_bas_projA', 'sleep:12345', 'write:en_bas_projA', 'sleep:12345', 'write:en_bas_projA', 'sleep:12345'], 'write, gap, write, gap, write, gap (the last zip stores nothing: no write, no gap)');
  assert.strictEqual(ev.filter((e) => e.indexOf('file:') === 0).length, 4, 'every zip is read once');
  const w1 = ev.indexOf('write:en_bas_projA');
  const g1 = ev.indexOf('sleep:12345');
  assert.ok(ev.slice(w1, g1).filter((e) => e === 'sleep:500').length >= 3, 'idle polls between the write and the gap');
});

t('pacing: the idle check really waits for DB.hasPendingWrites and DB.getQueueDepth, and times out with an error', async () => {
  const sb = makeSandbox();
  let polls = 0;
  sb.pendingWrites = 0;
  let depth = 2;
  sb.DB = { hasPendingWrites: () => false, getQueueDepth: () => depth };
  await sb.btTzWaitNoPendingWrites(() => { polls++; if (polls === 4) depth = 0; return Promise.resolve(); });
  assert.strictEqual(polls, 4);
  sb.DB = { hasPendingWrites: () => true, getQueueDepth: () => 0 };
  let msg = '';
  await sb.btTzWaitNoPendingWrites(() => Promise.resolve(), 2000).catch((e) => (msg = e.message));
  assert.ok(/did not empty/.test(msg));
});

t('a zip that cannot be read does not stop the run: the others load, the bad one is noted in the ledger with its reason and is not read again', async () => {
  const sb = makeSandbox();
  fs.writeFileSync(path.join(ctx.folder, 'Acme A0 CSV.zip'), Buffer.from('this is not a zip'));
  fs.utimesSync(path.join(ctx.folder, 'Acme A0 CSV.zip'), ONE_TIME, ONE_TIME);
  try {
    const s = await run(sb, fastRunOpts(sb, ctx.url));
    assert.strictEqual(s.stopped, 'done', JSON.stringify(s.error));
    deepEq(s.loaded.map((z) => z.name), ['Acme A0 CSV.zip', 'Acme A1 CSV (2).zip', 'Acme A1 CSV.zip', 'Acme B2 CSV.zip', 'Acme C3 CSV.zip']);
    assert.ok(/^Could not be read: /.test(s.loaded[0].notUsable) || /^Not a trend zip/.test(s.loaded[0].notUsable), s.loaded[0].notUsable);
    assert.strictEqual(writesOf(sb, 'en_bas_projA').length, 3, 'the other zips stored their units');
    assert.ok(sb.__blobs['trendzipledger'].zips['Acme A0 CSV.zip'].notUsable, 'the ledger row says why');
    const requested = [];
    const opts = fastRunOpts(sb, ctx.url);
    const realFile = opts.reader.file;
    opts.reader = { list: opts.reader.list, file: (n) => (requested.push(n), realFile(n)) };
    const again = await run(sb, opts);
    assert.strictEqual(again.loaded.length, 0);
    assert.strictEqual(requested.length, 0, 'no zip is read again');
    deepEq(sb.btTzProblems((await opts.reader.list()).files, sb.__blobs['trendzipledger']).map((p) => p.zip).sort(), ['Acme A0 CSV.zip', 'Acme A1 CSV (2).zip', 'Acme A1 CSV.zip', 'Acme C3 CSV.zip']);
  } finally {
    fs.unlinkSync(path.join(ctx.folder, 'Acme A0 CSV.zip'));
  }
});

t('a zip the reader cannot give is listed, writes no ledger row, does not stop the others and is tried again at the next run', async () => {
  const sb = makeSandbox();
  const opts = fastRunOpts(sb, ctx.url);
  const realFile = opts.reader.file;
  let broken = true;
  opts.reader = { list: opts.reader.list, file: (n) => (broken && n === 'Acme A1 CSV.zip' ? Promise.reject(new Error('Failed to fetch')) : realFile(n)) };
  const s = await run(sb, opts);
  assert.strictEqual(s.stopped, 'done');
  deepEq(s.failed.map((f) => f.zip), ['Acme A1 CSV.zip']);
  assert.ok(/Failed to fetch/.test(s.failed[0].reason));
  deepEq(s.loaded.map((z) => z.name), ['Acme A1 CSV (2).zip', 'Acme B2 CSV.zip', 'Acme C3 CSV.zip']);
  assert.ok(!sb.__blobs['trendzipledger'].zips['Acme A1 CSV.zip'], 'no ledger row: the zip is pending');
  broken = false;
  const again = await run(sb, opts);
  deepEq(again.loaded.map((z) => z.name), ['Acme A1 CSV.zip']);
});

t('two lanes: a consumer gets each parsed zip once, at once (before the pause), and saves without waiting for the pace', async () => {
  const sb = makeSandbox();
  const log = [];
  const parts = {};
  const consumer = {
    id: 'probe',
    begin: async () => false,
    wants: (file, row) => !(row && row.probe),
    use: async (file, read) => {
      log.push('use:' + file.name + ':' + read.units.length);
    },
    fail: async () => {},
    flush: async () => {
      log.push('flush');
      const out = {};
      Object.keys(parts).forEach((n) => (out[n] = parts[n]));
      return out;
    },
  };
  const realUse = consumer.use;
  consumer.use = async (file, read) => {
    await realUse(file, read);
    parts[file.name] = { done: true };
  };
  const opts = fastRunOpts(sb, ctx.url, { consumers: [consumer], gapMs: 77777 });
  const s = await run(sb, opts);
  assert.strictEqual(s.stopped, 'done');
  const uses = log.filter((x) => x.indexOf('use:') === 0);
  assert.strictEqual(uses.length, 4, 'each zip once: ' + uses.join());
  const firstGap = sb.__events.indexOf('sleep:77777');
  const lastUseIndex = sb.__events.length; // events hold the writes and sleeps; the uses are in log
  assert.ok(firstGap >= 0);
  assert.ok(log.indexOf('flush') > 3, 'the consumer is flushed after the zips were read');
  Object.keys(sb.__blobs['trendzipledger'].zips).forEach((n) => assert.ok(sb.__blobs['trendzipledger'].zips[n].probe && sb.__blobs['trendzipledger'].zips[n].loadedAt, 'both parts are in the one row of ' + n));
  // a second run: the consumer does not want them, the samples are stored: nothing is read
  const read2 = [];
  const opts2 = fastRunOpts(sb, ctx.url, { consumers: [consumer] });
  const rf = opts2.reader.file;
  opts2.reader = { list: opts2.reader.list, file: (n) => (read2.push(n), rf(n)) };
  await run(sb, opts2);
  assert.strictEqual(read2.length, 0, 'a second run reads 0 zips');
});

t('the store lane empties the full queue while a consumer still saves: the read lane goes on (no missed wake-up)', async () => {
  const sb = makeSandbox();
  const names = Array.from({ length: 24 }, (_, i) => 'Bad ' + String(i).padStart(2, '0') + ' CSV.zip');
  const garbage = Buffer.from('this is not a zip');
  const handled = () => Object.values((sb.__blobs['trendzipledger'] || { zips: {} }).zips).filter((row) => row.loadedAt).length;
  let flushes = 0;
  const consumer = {
    id: 'slow',
    begin: async () => false,
    wants: () => false,
    use: async () => {},
    fail: async () => {},
    flush: async () => {
      if (++flushes > 1) return {};
      while (handled() < 20) await new Promise((resolve) => setImmediate(resolve)); // the save lasts until the store lane has emptied the queue
      for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve));
      return {};
    },
  };
  const opts = fastRunOpts(sb, ctx.url, { consumers: [consumer] });
  opts.waitIdle = async () => {
    while (!flushes) await new Promise((resolve) => setImmediate(resolve)); // the store lane stands still until the queue is full and the save starts
  };
  opts.reader = {
    list: async () => ({ files: names.map((name) => ({ name, size: 17, mtime: 1 })) }),
    file: async () => garbage.buffer.slice(garbage.byteOffset, garbage.byteOffset + garbage.length),
  };
  let timer;
  const stuck = new Promise((resolve, reject) => (timer = setTimeout(() => reject(new Error('the run never ends; zips handled: ' + handled())), 20000)));
  const s = await Promise.race([run(sb, opts), stuck]);
  clearTimeout(timer);
  assert.strictEqual(s.stopped, 'done');
  assert.strictEqual(handled(), 24);
});

t('one cause that holds back many zips is ONE item for the person, with every zip in it', async () => {
  const sb = makeSandbox();
  const cause = { reason: "Building 'Annex' is not a building of any project: choose it", action: 'Choose the building below.' };
  const groups = sb.btTzProblemGroups([
    { zip: 'A.zip', unit: 'Annex / VAV-1', ...cause },
    { zip: 'B.zip', unit: '', reason: 'Not a trend zip', action: 'Export it again.' },
    { zip: 'C.zip', unit: 'Annex / VAV-2', ...cause },
  ]);
  deepEq(groups.map((g) => g.where), [['A.zip: Annex / VAV-1', 'C.zip: Annex / VAV-2'], ['B.zip']]);
  assert.strictEqual(sb.btTzAttentionText(groups.length), '2 items need your attention');
});

t('a unit that found no home is read again when the cause is gone (alias or matrix row), and only that unit is stored then', async () => {
  const sb = makeSandbox();
  const first = await run(sb, fastRunOpts(sb, ctx.url));
  assert.strictEqual(first.loaded.length, 4);
  const requested = [];
  const opts = fastRunOpts(sb, ctx.url);
  const rf = opts.reader.file;
  opts.reader = { list: opts.reader.list, file: (n) => (requested.push(n), rf(n)) };
  await run(sb, opts);
  assert.strictEqual(requested.length, 0, 'nothing changed: nothing is read');
  sb.__kv.en_eqmatrix_projA.rows.push({ building: 'Building A', equipName: 'Mystery-9' }); // the cause is gone
  const writesBefore = writesOf(sb, 'en_bas_projA').length;
  const retry = await run(sb, opts);
  deepEq(requested.slice().sort(), ['Acme A1 CSV (2).zip', 'Acme A1 CSV.zip', 'Acme C3 CSV.zip']);
  assert.ok(sb.__blobs['trendgraph|projA|bldgA|Mystery-9'], 'the unit is stored now');
  assert.strictEqual(retry.loaded.reduce((n, z) => n + z.units, 0), 3, 'only the unit that was held is stored again, one per zip that holds it');
  assert.strictEqual(sb.__blobs['trendzipledger'].zips['Acme C3 CSV.zip'].unmatched.length, 0);
  deepEq(sb.btTzProblems((await opts.reader.list()).files, sb.__blobs['trendzipledger']), []);
  assert.ok(writesOf(sb, 'en_bas_projA').length > writesBefore);
});

t('Trend Export zip (name without CSV): read; a zip that is no trend zip is noted once, kept in the ledger and does not stop the run; points with no sample are named', async () => {
  const sb = makeSandbox();
  const other = path.join(ctx.folder, 'Acme A0 Other.zip');
  const exported = path.join(ctx.folder, 'Acme_hourly_SiteId_01-05-2026-10_00_00_AM_CST.zip');
  fs.writeFileSync(other, await zipBuffer({ 'readme.txt': 'not a trend zip' }));
  fs.writeFileSync(
    exported,
    await zipBuffer({
      'INDEX.json': JSON.stringify({ indexEntries: [{ sourceId: 'S1', displayPath: U1 + ' / Supply Air Temperature', displayName: 'Supply Air Temperature', error: '' }, { sourceId: 'S2', displayPath: U1 + ' / Fan Status', displayName: 'Fan Status', error: '' }] }),
      'TrendData_S1.csv': '2026-01-05T07:00:00-06:00,70\n2026-01-05T07:05:00-06:00,71\n',
    }),
  );
  try {
    const s = await run(sb, fastRunOpts(sb, ctx.url));
    assert.notStrictEqual(s.stopped, 'error', 'a zip that is no trend zip does not stop the run');
    const none = s.loaded.filter((z) => z.name === 'Acme A0 Other.zip')[0];
    assert.ok(none && /^Not a trend zip/.test(none.notUsable), 'the zip is noted: ' + JSON.stringify(none && none.notUsable));
    const ex = s.loaded.filter((z) => z.name === path.basename(exported))[0];
    assert.strictEqual(ex.units, 1);
    assert.strictEqual(ex.notRead.length, 1);
    assert.strictEqual(ex.notRead[0].path, U1 + ' / Fan Status');
    assert.ok(/with no sample/.test(sb.btTzCountsText(ex)));
    assert.ok(sb.__blobs['trendzipledger'].zips['Acme A0 Other.zip'], 'kept in the ledger');
    assert.strictEqual((await run(sb, fastRunOpts(sb, ctx.url))).loaded.length, 0, 'not read again');
  } finally {
    fs.unlinkSync(other);
    fs.unlinkSync(exported);
  }
});

t('over-cap zip: same path, graph only (units stored, flagged overCap)', async () => {
  const sb = makeSandbox();
  sb.BT_MAX_IMPORT_TEXT = 50;
  const s = await run(sb, fastRunOpts(sb, ctx.url, { limit: 1 }));
  assert.strictEqual(s.loaded[0].overCap, true);
  assert.strictEqual(s.loaded[0].units, 2);
  assert.ok(sb.__blobs['trendgraph|projA|bldgA|AHU-1']);
});

t('unit whose Equipment Matrix building is not a building of the project is listed, not loaded, no building created', async () => {
  const sb = makeSandbox();
  sb.__kv.en_eqmatrix_projA = { rows: [{ building: 'Building Z', equipName: 'AHU-1' }, { building: 'Building A', equipName: 'AHU-2' }], importedAt: null, buildings: [] };
  const s = await run(sb, fastRunOpts(sb, ctx.url, { limit: 1 }));
  const z = s.loaded[0];
  assert.strictEqual(z.units, 1);
  deepEq(z.unmatched.map((u) => u.unitPath).sort(), [U1, UX].sort());
  assert.ok(z.unmatched.some((u) => u.unitPath === U1 && u.reason === 'No Equipment Matrix row for AHU-1 in Building A (Project A): not loaded'), 'the row of another building (Building Z) is never a match');
  deepEq(Object.keys(sb.__kv.en_bas_projA.buildings), ['bldgA']);
});

// ---- one program = one unit; a unit of another project; the graph refresh (Matt 2026-12-18)
const ROOM = 'Acme Campus / Building A / Room 1 | AHU-1';
const ROOM_B = 'Acme Campus / Building B / Room 2 | AHU-5';
const SUBFOLDER_ZIP = () => ({
  'a.csv': pointFile(ROOM, 'Fan Status', FAN),
  'b.csv': pointFile(ROOM, 'Supply Air Temperature', SAT),
  'c.csv': pointFile(ROOM + ' / Setpoint', 'Cooling Setpoint', DAT),
  'd.csv': pointFile(ROOM + ' / Setpoint', 'Supply Air Temperature', DAT), // the same name as a main point
});
async function folderServer(files) {
  const folder = TMP.mkTmpDir('trend-zip-loader-x-');
  for (const n of Object.keys(files)) fs.writeFileSync(path.join(folder, n), await zipBuffer(files[n]));
  const server = reader.createReaderServer(folder);
  const port = await listen(server);
  return { folder, server, url: 'http://127.0.0.1:' + port };
}

t('sub-folder: "<x> | AHU-1" and "<x> | AHU-1 / Setpoint" are ONE unit, every point kept, a same-name point is not overwritten', async () => {
  const sb = makeSandbox();
  const read = await sb.btReadTrendZip(await zipBuffer(SUBFOLDER_ZIP()));
  assert.strictEqual(read.units.length, 2, 'the zip reader sees 2 paths');
  const plan = sb.btTzPlanUnits(read.units, sb.btTzContexts());
  assert.strictEqual(plan.projects.length, 1, 'one project');
  assert.strictEqual(plan.projects[0].matched.length, 1, 'one unit');
  assert.strictEqual(plan.projects[0].matched[0].unitPath, ROOM);
  deepEq(plan.projects[0].matched[0].series.map((p) => p.name), ['Fan Status', 'Supply Air Temperature', 'Cooling Setpoint', 'Setpoint / Supply Air Temperature']);
  const folder = await folderServer({ 'Acme S1 CSV.zip': SUBFOLDER_ZIP() });
  try {
    const s = await run(sb, fastRunOpts(sb, folder.url));
    const z = s.loaded[0];
    assert.strictEqual(z.units, 1, 'the counts say 1 unit: ' + sb.btTzCountsText(z));
    assert.strictEqual(z.points, 4, '4 points once, not twice');
    deepEq(z.loaded.map((u) => u.unitPath), [ROOM]);
    const rec = sb.__blobs['trendgraph|projA|bldgA|AHU-1'];
    deepEq(rec.points.map((p) => p.name), ['Fan Status', 'Supply Air Temperature', 'Cooling Setpoint', 'Setpoint / Supply Air Temperature']);
    assert.strictEqual(rec.points[1].t.length, 3, 'the main Supply Air Temperature keeps its own 3 samples (the Setpoint one has 2)');
    assert.strictEqual(sb.__kv.en_bas_projA.buildings.bldgA.equipment['AHU-1'].graph.points.length, 4);
    // loading the same zip again changes nothing (no doubles)
    await sb.btGraphPut('trendzipledger', { v: 1, zips: {} });
    const again = await run(sb, fastRunOpts(sb, folder.url));
    assert.strictEqual(again.loaded[0].points, 4);
    assert.strictEqual(sb.__blobs['trendgraph|projA|bldgA|AHU-1'].points.length, 4);
  } finally {
    folder.server.close();
    TMP.rmTmp(folder.folder);
  }
});

// ---- the project of a unit is found by the Equipment Matrix: the user picks none (Matt 2026-12-18)
function addProjectB(sb, rows) {
  sb.__kv.en_projects = sb.__kv.en_projects.concat([{ id: 'projB', name: 'Project B', buildings: [{ id: 'bldgB', name: 'Building B' }] }]);
  sb.__kv.en_eqmatrix_projB = { rows: rows || [{ building: 'Building B', equipName: 'AHU-5' }], importedAt: null, buildings: [] };
}
const U5 = ROOM_B;
const NOWHERE = 'Acme Campus / Building C / Room 3 | AHU-8';
const NO_BUILDING_UNIT = 'Acme Campus / Building Q / Room 2 | AHU-5';
const TWO_PROJECT_ZIP = () => ({
  'a.csv': pointFile(U1, 'Fan Status', FAN),
  'b.csv': pointFile(U5, 'Fan Status', FAN),
  'c.csv': pointFile(U5 + ' / Setpoint', 'Cooling Setpoint', DAT),
  'd.csv': pointFile(NOWHERE, 'Mystery Point', MYS),
});

t('one zip with units of two projects: each unit is stored in ITS project, ONE en_bas write per project, an unmatched unit is flagged', async () => {
  const sb = makeSandbox();
  addProjectB(sb);
  const folder = await folderServer({ 'Acme X1 CSV.zip': TWO_PROJECT_ZIP() });
  try {
    const s = await run(sb, fastRunOpts(sb, folder.url));
    const z = s.loaded[0];
    assert.strictEqual(z.units, 2, 'AHU-1 of A, and AHU-5 + its Setpoint folder = 1 unit of B');
    assert.strictEqual(z.points, 3);
    deepEq(z.loaded, [{ unitPath: U1, projId: 'projA', projName: 'Project A' }, { unitPath: U5, projId: 'projB', projName: 'Project B' }]);
    deepEq(z.unmatched, [{ unitPath: NOWHERE, reason: "Building 'Building C' is not a building of any project: choose it", pathBuilding: 'Building C' }]);
    assert.ok(sb.__blobs['trendgraph|projA|bldgA|AHU-1']);
    assert.ok(sb.__blobs['trendgraph|projB|bldgB|AHU-5']);
    assert.ok(!sb.__blobs['trendgraph|projA|bldgA|AHU-5'] && !sb.__blobs['trendgraph|projB|bldgB|AHU-1'], 'no unit in the wrong project');
    assert.strictEqual(writesOf(sb, 'en_bas_projA').length, 1, 'ONE write for project A');
    assert.strictEqual(writesOf(sb, 'en_bas_projB').length, 1, 'ONE write for project B (2 stored paths, 1 unit)');
    assert.strictEqual(z.syncedBytes, writesOf(sb, 'en_bas_projA')[0].bytes + writesOf(sb, 'en_bas_projB')[0].bytes);
    deepEq(Object.keys(sb.__kv.en_bas_projA.buildings), ['bldgA']);
    deepEq(Object.keys(sb.__kv.en_bas_projB.buildings), ['bldgB']);
    // ONE ledger: a second run loads nothing; Reload empties it and loads the zip again with no doubles
    assert.strictEqual((await run(sb, fastRunOpts(sb, folder.url))).loaded.length, 0);
    deepEq(Object.keys(sb.__blobs).filter((k) => k.indexOf('trendzipledger') === 0), ['trendzipledger']);
    sb.btFolderLoad = () => {};
    const realReader = sb.btTzMakeReader;
    sb.btTzMakeReader = () => ({ list: () => Promise.resolve({ files: [] }) });
    await sb.btTzReload();
    await new Promise((r) => setTimeout(r, 20));
    sb.btTzMakeReader = realReader;
    deepEq(sb.__blobs['trendzipledger'].zips, {});
    const again = await run(sb, fastRunOpts(sb, folder.url));
    assert.strictEqual(again.loaded[0].units, 2);
    assert.strictEqual(sb.__blobs['trendgraph|projA|bldgA|AHU-1'].points[0].t.length, 3, 'no doubles after the second load');
  } finally {
    folder.server.close();
    TMP.rmTmp(folder.folder);
  }
});

t('a unit that two projects hold is NOT guessed: "Matches projects A and B: not loaded"; the project whose building the path names wins', async () => {
  const sb = makeSandbox();
  addProjectB(sb, [{ building: 'Building B', equipName: 'AHU-1' }]);
  const plan = sb.btTzPlanUnits([{ unitPath: 'Acme Campus / AHU-1', series: [] }], sb.btTzContexts());
  deepEq(plan.projects, []);
  deepEq(plan.unmatched, [{ unitPath: 'Acme Campus / AHU-1', reason: 'Matches projects Project A and Project B: not loaded' }]);
  const named = sb.btTzPlanUnits([{ unitPath: 'Acme Campus / Building B / First Floor / AHU-1', series: [] }], sb.btTzContexts());
  deepEq(named.projects.map((p) => p.projId), ['projB']);
  deepEq(named.unmatched, []);
});

t('a unit whose matrix building is not a building of the project that holds it (path with no building part): the reason names the project', () => {
  const sb = makeSandbox();
  addProjectB(sb, [{ building: 'Building Q', equipName: 'AHU-5' }]);
  const flat = 'Acme Campus / AHU-5';
  const plan = sb.btTzPlanUnits([{ unitPath: flat, series: [] }], sb.btTzContexts());
  deepEq(plan.projects, []);
  deepEq(plan.unmatched, [{ unitPath: flat, reason: 'The Equipment Matrix building is not a building of project Project B: not loaded' }]);
});

// ---- the building of the path decides (Matt 2026-12-18: "Annex North Wing / AHU-1" went to buildings the path does not name)
const BUILD_PATH = (building, unit) => ['Acme Campus', building, 'First Floor', unit].join(' / ');
function twoBuildingProjects(sb) {
  sb.__kv.en_projects = [
    { id: 'projA', name: 'Project A', buildings: [{ id: 'bldgA', name: 'Building A' }, { id: 'bldgA2', name: 'Building A2' }] },
    { id: 'projB', name: 'Project B', buildings: [{ id: 'bldgB', name: 'Building B' }] },
  ];
  sb.__kv.en_eqmatrix_projA = { rows: [{ building: 'Building A', equipName: 'AHU-1' }, { building: 'Building A2', equipName: 'AHU-1' }, { building: 'Building A', equipName: 'VAV-8' }], importedAt: null, buildings: [] };
  sb.__kv.en_eqmatrix_projB = { rows: [{ building: 'Building B', equipName: 'AHU-1' }, { building: 'Building B', equipName: 'VAV-8' }], importedAt: null, buildings: [] };
}
const planOf = (sb, paths) => sb.btTzPlanUnits(paths.map((p) => ({ unitPath: p, series: [] })), sb.btTzContexts());
const storedOf = (plan) => plan.projects.map((p) => p.projId + '/' + p.matched.map((m) => m.bldgId + '/' + m.tag).join()).sort();

t('the same tag in two buildings of one project and in two projects: the unit goes to the building its path names', () => {
  const sb = makeSandbox();
  twoBuildingProjects(sb);
  const plan = planOf(sb, [BUILD_PATH('Building A', 'AHU-1'), BUILD_PATH('Building A2', 'AHU-1'), BUILD_PATH('Building B', 'AHU-1'), BUILD_PATH('Building B', 'VAV-8')]);
  deepEq(plan.unmatched, []);
  deepEq(storedOf(plan), ['projA/bldgA/AHU-1,bldgA2/AHU-1', 'projB/bldgB/AHU-1,bldgB/VAV-8']);
});

t('a tag that exists only in other buildings is NOT a match: "No Equipment Matrix row for <unit> in <building> (<project>)"', () => {
  const sb = makeSandbox();
  twoBuildingProjects(sb);
  sb.__kv.en_eqmatrix_projA.rows = [{ building: 'Building A2', equipName: 'AHU-1' }];
  sb.__kv.en_eqmatrix_projB.rows = [{ building: 'Building B', equipName: 'AHU-1' }];
  const plan = planOf(sb, [BUILD_PATH('Building A', 'AHU-1')]);
  deepEq(plan.projects, []);
  deepEq(plan.unmatched, [{ unitPath: BUILD_PATH('Building A', 'AHU-1'), reason: 'No Equipment Matrix row for AHU-1 in Building A (Project A): not loaded' }]);
});

t('a path building that is a building of no project is listed with the choose-building flag; no tag match elsewhere', () => {
  const sb = makeSandbox();
  twoBuildingProjects(sb);
  const unit = BUILD_PATH('Annex North Wing', 'AHU-1');
  const plan = planOf(sb, [unit, BUILD_PATH('Annex North Wing', 'VAV-8')]);
  deepEq(plan.projects, []);
  deepEq(plan.unmatched.map((u) => u.pathBuilding), ['Annex North Wing', 'Annex North Wing']);
  assert.strictEqual(plan.unmatched[0].reason, "Building 'Annex North Wing' is not a building of any project: choose it");
  deepEq(sb.btTzChoiceNames(plan.unmatched), ['Annex North Wing'], 'listed ONCE per path building');
});

t('building alias: Save maps the path building to a building of one project (one place), changes the signature that makes the zips read again, the unit then loads into that building', async () => {
  const sb = makeSandbox();
  twoBuildingProjects(sb);
  const unit = BUILD_PATH('Annex North Wing', 'AHU-1');
  sb.__blobs['trendzipledger'] = { v: 1, zips: { 'z1 CSV.zip': { size: 1, mtime: 1, unmatched: [{ unitPath: unit, reason: 'x', pathBuilding: 'Annex North Wing' }] }, 'z2 CSV.zip': { size: 2, mtime: 2, unmatched: [{ unitPath: BUILD_PATH('Building A', 'Z-9'), reason: 'y' }] } } };
  const keyBefore = sb.btTzContextKey();
  sb.btTzSaveBuildingAlias('Annex North Wing', 'projB', 'bldgB');
  deepEq(sb.__kv.en_bas_projB.buildingAliases, { 'annex north wing': 'bldgB' });
  sb.btTzSaveBuildingAlias('Annex North Wing', 'projA', 'bldgA2'); // moved: one building per path name
  deepEq(sb.__kv.en_bas_projA.buildingAliases, { 'annex north wing': 'bldgA2' });
  assert.ok(!sb.__kv.en_bas_projB.buildingAliases['annex north wing'], 'the old alias is gone');
  assert.throws(() => sb.btTzSaveBuildingAlias('Annex North Wing', 'projA', 'bldgB'), /not a building of the project/);
  assert.notStrictEqual(sb.btTzContextKey(), keyBefore, 'the signature of the aliases and the matrices changed: the zips that listed the building are read again by themselves');
  const plan = planOf(sb, [unit]);
  deepEq(plan.unmatched, []);
  deepEq(storedOf(plan), ['projA/bldgA2/AHU-1']);
  deepEq(Object.keys(sb.__kv.en_bas_projA.buildings || {}), [], 'no building created');
});

t('alias to a building that has no matrix row for the unit: listed "No Equipment Matrix row", never a guess', () => {
  const sb = makeSandbox();
  twoBuildingProjects(sb);
  sb.btTzSaveBuildingAlias('Annex North Wing', 'projB', 'bldgB');
  const plan = planOf(sb, [BUILD_PATH('Annex North Wing', 'Z-77')]);
  deepEq(plan.unmatched.map((u) => u.reason), ['No Equipment Matrix row for Z-77 in Building B (Project B): not loaded']);
});

// ---------------------------------------------------------------- the building found by its units (Matt 2026-12-23: 17 questions covered the graphs)
function namedBuildings(sb) {
  sb.__kv.en_projects = [
    { id: 'projA', name: 'Project A', buildings: [{ id: 'b1', name: 'Acme Multi Use Center' }, { id: 'b2', name: 'Northgate Offices' }, { id: 'b3', name: 'Station 2207 Marigold' }, { id: 'b4', name: 'Acme Arc 1' }] },
    { id: 'projB', name: 'Project B', buildings: [{ id: 'b5', name: 'Riverside Clinic' }] },
  ];
  const rows = (building, names) => names.map((equipName) => ({ building, equipName }));
  sb.__kv.en_eqmatrix_projA = {
    rows: rows('Acme Multi Use Center', ['Break Room 104 | VAV-19', 'Life Skills 216 | VAV-8', 'AHU-1', 'Hot Water System - MUC']).concat(
      rows('Northgate Offices', ['AHU-1', 'AHU-2', 'Lobby 100 - VAV-1', 'Office 101 - VAV-2', 'Office 102 - VAV-3']),
      rows('Station 2207 Marigold', ['DOAS-1']),
      rows('Acme Arc 1', ['DOAS-1', 'Boiler System - ARC1']),
    ),
    importedAt: null,
    buildings: [],
  };
  sb.__kv.en_eqmatrix_projB = { rows: rows('Riverside Clinic', ['AHU-1', 'RTU-9', 'RTU-10']), importedAt: null, buildings: [] };
}
const foundOf = (sb, building, units) => {
  sb.btTzLearnUnits(units.map((name) => ({ unitPath: 'Acme Campus / ' + building + ' / First Floor / ' + name })));
  sb.btTzContexts();
  const one = vm.runInContext('_btTzFound', sb)[sb.btNormalize(building)];
  return one ? one.id : null;
};

t('found by its units: two full unit names that exist in one building only; the units load there, nothing is asked, nothing is saved in the project', () => {
  const sb = makeSandbox();
  namedBuildings(sb);
  assert.strictEqual(foundOf(sb, 'FAC East Wing', ['Lobby 100 - VAV-1', 'Office 101 - VAV-2', 'AHU-1']), 'b2');
  const plan = planOf(sb, ['Acme Campus / FAC East Wing / First Floor / Lobby 100 - VAV-1', 'Acme Campus / FAC East Wing / First Floor / AHU-1']);
  deepEq(plan.unmatched, []);
  deepEq(storedOf(plan), ['projA/b2/Lobby 100 - VAV-1,b2/AHU-1']);
  assert.strictEqual(sb.__ssetLog.length, 0, 'no write to the shared data');
});

t('found: the short form of a name (MUC = Multi Use Center, Arc 1 = Annex Research Center #1) with one unit', () => {
  const sb = makeSandbox();
  namedBuildings(sb);
  assert.strictEqual(foundOf(sb, 'FAC North MUC', ['Hot Water System - MUC']), 'b1');
  assert.strictEqual(foundOf(sb, 'ADM Annex Research Center #1', ['Boiler System - ARC1']), 'b4');
});

t('found: a unit name of two buildings goes to the only one whose name agrees', () => {
  const sb = makeSandbox();
  namedBuildings(sb);
  assert.strictEqual(foundOf(sb, 'Marigold Fire House', ['DOAS-1']), 'b3');
});

t('NOT found (the user is asked): bare tags, a building the site does not have, a tie, too few units in the building', () => {
  const sb = makeSandbox();
  namedBuildings(sb);
  assert.strictEqual(foundOf(sb, 'Old Mill House', ['RTU-9', 'RTU-10']), null, 'bare tags prove nothing, also when only one building has them');
  assert.strictEqual(foundOf(sb, 'Quarry Shed', ['Room 5 - VAV-77', 'Room 6 - VAV-78']), null, 'no unit is in the site');
  assert.strictEqual(foundOf(sb, 'Harbor Hall', ['AHU-1']), null, 'a unit of three buildings and no name that agrees');
  assert.strictEqual(foundOf(sb, 'Lake Depot', ['Lobby 100 - VAV-1', 'Office 101 - VAV-2', 'Room 5 - VAV-77', 'Room 6 - VAV-78']), null, 'half of the units is not enough');
});

t('the building of a VAV Check report: its units are the proof, only the rows of that building count, nothing is noted', () => {
  const sb = makeSandbox();
  namedBuildings(sb);
  const paths = ['Lobby 100 - VAV-1', 'Office 101 - VAV-2'].map((name) => 'Acme Campus / FAC East Wing / First Floor / ' + name);
  const building = sb.btTzBuildingOfUnits('FAC East Wing', paths, 'projA');
  assert.strictEqual(building.id, 'b2');
  deepEq([building.holds({ building: 'Northgate Offices' }), building.holds({ building: 'Acme Multi Use Center' }), building.holds({ building: '' })], [true, false, false]);
  assert.strictEqual(sb.btTzBuildingOfUnits('FAC East Wing', paths, 'projB'), null, 'another project does not hold the building');
  assert.strictEqual(sb.btTzBuildingOfUnits('FAC East Wing', paths.slice(0, 1), 'projA'), null, 'one unit is no proof');
  assert.strictEqual(sb.btTzBuildingOfUnits('Northgate Offices', [], 'projA').id, 'b2', 'the same name needs no unit');
  deepEq(vm.runInContext('_btTzPathUnits', sb), {});
});

t('a saved alias wins over the units, and more units change the signature that makes the held zips load', () => {
  const sb = makeSandbox();
  namedBuildings(sb);
  const before = sb.btTzContextKey();
  assert.strictEqual(foundOf(sb, 'FAC East Wing', ['Lobby 100 - VAV-1']), null, 'one unit is no proof yet');
  assert.strictEqual(sb.btTzContextKey(), before);
  assert.strictEqual(foundOf(sb, 'FAC East Wing', ['Office 101 - VAV-2']), 'b2');
  assert.notStrictEqual(sb.btTzContextKey(), before, 'the zips read before the proof are read again');
  sb.btTzSaveBuildingAlias('FAC East Wing', 'projA', 'b1');
  const plan = planOf(sb, ['Acme Campus / FAC East Wing / First Floor / AHU-1']);
  deepEq(storedOf(plan), ['projA/b1/AHU-1']);
});

t('one check of the folder: the zip that was read before the proof loads in the same check, and the check ends', async () => {
  const sb = makeSandbox();
  namedBuildings(sb);
  const zips = {
    'z1 CSV.zip': await zipBuffer({ 'a.csv': pointFile('Acme Campus / FAC East Wing / First Floor / Lobby 100 - VAV-1', 'Zone Temp', SAT) }),
    'z2 CSV.zip': await zipBuffer({ 'a.csv': pointFile('Acme Campus / FAC East Wing / First Floor / Office 101 - VAV-2', 'Zone Temp', SAT) }),
  };
  const reads = [];
  const files = Object.keys(zips).map((name, i) => ({ name, size: zips[name].length, mtime: 2000 - i }));
  const reader = { list: () => Promise.resolve({ files }), file: (name) => { reads.push(name); return Promise.resolve(zips[name]); } };
  sb.btFolderDataReady = () => true;
  sb.btGraphRefreshUnits = () => Promise.resolve();
  await sb.btFolderLoad(fastRunOpts(sb, ctx.url, { reader }));
  deepEq(reads, ['z1 CSV.zip', 'z2 CSV.zip', 'z1 CSV.zip'], 'z1 is read again once, after z2 gave the proof');
  const ledger = sb.__blobs['trendzipledger'];
  deepEq(Object.keys(ledger.zips).map((name) => ledger.zips[name].unmatched.length), [0, 0]);
  assert.strictEqual(Object.keys(sb.__kv.en_bas_projA.buildings.b2.equipment).length, 2);
});

t('a path with no building part: the tag-only rule only when exactly ONE row fits; the same tag in two buildings is not loaded', () => {
  const sb = makeSandbox();
  twoBuildingProjects(sb);
  const one = planOf(sb, ['Acme Campus / VAV-8']); // VAV-8 is in Building A and Building B: two rows
  deepEq(one.projects, []);
  assert.ok(/more than one building/.test(one.unmatched[0].reason) || /Matches projects/.test(one.unmatched[0].reason), one.unmatched[0].reason);
  sb.__kv.en_eqmatrix_projB.rows = [{ building: 'Building B', equipName: 'AHU-9' }];
  sb.__kv.en_eqmatrix_projA.rows = [{ building: 'Building A', equipName: 'VAV-8' }];
  deepEq(storedOf(planOf(sb, ['Acme Campus / VAV-8'])), ['projA/bldgA/VAV-8']);
});

t('btDeriveTrendIdentity (the import window pre-fill): a tag in another building is not pre-filled; the path building is kept', () => {
  const sb = makeSandbox();
  const rows = [{ building: 'Building A', equipName: 'AHU-1' }];
  const id = sb.btDeriveTrendIdentity({ meta: { path: BUILD_PATH('Building Z', 'AHU-1') + ' / Fan', pointName: 'Fan' }, columns: [] }, '', { buildings: [{ id: 'bldgA', name: 'Building A' }, { id: 'bldgB', name: 'Building B' }], matrixRows: rows });
  assert.strictEqual(id.equipSource, 'path');
  assert.strictEqual(id.buildingName, 'Building Z');
  assert.strictEqual(id.buildingId, null);
  const ok = sb.btDeriveTrendIdentity({ meta: { path: BUILD_PATH('Building A', 'AHU-1') + ' / Fan', pointName: 'Fan' }, columns: [] }, '', { buildings: [{ id: 'bldgA', name: 'Building A' }], matrixRows: rows });
  assert.strictEqual(ok.equipSource, 'matrix');
  assert.strictEqual(ok.buildingId, 'bldgA');
});

t('reload removes ONLY the units the ledger lists as loaded by the loader; a unit a person imported stays; one en_bas write per project', async () => {
  const sb = makeSandbox();
  sb.btFolderLoad = () => {};
  await run(sb, fastRunOpts(sb, ctx.url, { limit: 1 })); // the loader stores AHU-1 and AHU-2 (ledger lists both)
  sb.btTzMakeReader = () => ({ list: () => Promise.resolve({ files: [] }) });
  const k1 = 'trendgraph|projA|bldgA|AHU-1';
  const k2 = 'trendgraph|projA|bldgA|AHU-2';
  assert.ok(sb.__blobs[k1] && sb.__blobs[k2]);
  deepEq(Object.values(sb.__blobs['trendzipledger'].zips)[0].stored.map((k) => k.tag).sort(), ['AHU-1', 'AHU-2']);
  // a person imports AHU-2 by hand (the window): the loader no longer owns it
  const manual = sb.btTzPlanUnits([{ unitPath: U2, series: [{ name: 'Supply Air Temperature', header: 'x', t: new Float64Array([1, 2]), y: new Float64Array([3, 4]) }] }], sb.btTzContexts());
  await sb.btTzStorePlan(manual, null, false);
  deepEq(Object.values(sb.__blobs['trendzipledger'].zips)[0].stored.map((k) => k.tag), ['AHU-1']);
  // a PulseForge-style unit of the same project that the ledger never listed
  sb.__blobs['trendgraph|projA|bldgA|OTHER'] = { v: 1, tag: 'OTHER', label: 'OTHER', points: [] };
  sb.__kv.en_bas_projA.buildings.bldgA.equipment.OTHER = { id: 'OTHER', graphOnly: true, graph: { points: [] } };
  const writesBefore = writesOf(sb, 'en_bas_projA').length;
  await sb.btTzReload();
  assert.ok(!sb.__blobs[k1], 'the loader unit AHU-1 is removed from the samples');
  assert.ok(sb.__blobs[k2] && sb.__blobs['trendgraph|projA|bldgA|OTHER'], 'the manual unit and the unlisted unit stay');
  const eq = sb.__kv.en_bas_projA.buildings.bldgA.equipment;
  deepEq(Object.keys(eq).sort(), ['AHU-2', 'OTHER']);
  assert.ok(eq['AHU-2'].graph && eq.OTHER.graph, 'the graph meta of the kept units stays');
  assert.strictEqual(writesOf(sb, 'en_bas_projA').length - writesBefore, 1, 'ONE en_bas write per project for the removal');
  deepEq(sb.__blobs['trendzipledger'].zips, {});
});

t('reload with the reader down removes nothing', async () => {
  const sb = makeSandbox();
  sb.btTzMakeReader = () => ({ list: () => Promise.reject(new Error('down')) });
  sb.btFolderLoad = () => {};
  sb.btTzRenderLoader = () => {};
  sb.__blobs['trendzipledger'] = { v: 1, zips: { 'a CSV.zip': { size: 1, mtime: 1, stored: [{ projId: 'projA', bldgId: 'bldgA', tag: 'AHU-1' }] } } };
  sb.__blobs['trendgraph|projA|bldgA|AHU-1'] = { v: 1, tag: 'AHU-1', label: 'AHU-1', points: [] };
  await sb.btTzReload();
  assert.ok(sb.__blobs['trendgraph|projA|bldgA|AHU-1']);
  assert.strictEqual(Object.keys(sb.__blobs['trendzipledger'].zips).length, 1);
});

t('page refresh: the tree and the point list are refreshed after every zip that stored units (not after one that stored none)', () => {
  const sb = makeSandbox();
  let draws = 0;
  sb.btGraphRefreshUnits = () => draws++;
  sb.btTzOnEvent({ type: 'zip-done', result: { name: 'a', units: 1, points: 2, samples: 3, badCells: 0, unmatched: [], loaded: [{ unitPath: ROOM, projId: 'projA', projName: 'Project A' }], syncedBytes: 10 } });
  sb.btTzOnEvent({ type: 'zip-done', result: { name: 'b', units: 0, points: 0, samples: 0, badCells: 0, unmatched: [{ unitPath: UX, reason: 'x' }], loaded: [], syncedBytes: 0 } });
  assert.strictEqual(draws, 1);
});

t('reload: "Reload all zips" empties the ONE ledger and starts a run; stored samples are kept', async () => {
  const sb = makeSandbox();
  sb.__blobs['trendzipledger'] = { v: 1, zips: { 'Acme A1 CSV.zip': { size: 1, mtime: 1 } } };
  sb.__blobs['trendgraph|projA|bldgA|AHU-1'] = { v: 1, tag: 'AHU-1', label: 'AHU-1', points: [] };
  let started = 0;
  sb.btFolderLoad = () => started++;
  sb.btTzMakeReader = () => ({ list: () => Promise.resolve({ files: [] }) });
  await sb.btTzReload();
  await new Promise((r) => setTimeout(r, 20));
  deepEq(sb.__blobs['trendzipledger'].zips, {});
  assert.ok(sb.__blobs['trendgraph|projA|bldgA|AHU-1'], 'the stored samples stay');
  assert.strictEqual(started, 1);
});

t('reload after old loads (rows with units and no stored list): Cancel removes nothing; OK removes ALL trend graph data, then reloads', async () => {
  for (const answer of [false, true]) {
    const sb = makeSandbox();
    sb.btTzMakeReader = () => ({ list: () => Promise.resolve({ files: [] }) });
    let started = 0;
    sb.btFolderLoad = () => started++;
    sb.btTzRenderLoader = () => {};
    let asked = '';
    sb.window.confirm = (msg) => ((asked = msg), answer);
    sb.__kv.en_projects = [{ id: 'projA', name: 'Project A' }];
    sb.__kv.en_bas_projA = { buildings: { bldgA: { name: 'Building A', equipment: { 'AHU-1': { id: 'AHU-1', graphOnly: true, graph: { points: [] } } } } } };
    sb.__blobs['trendgraph|projA|bldgA|AHU-1'] = { v: 1, tag: 'AHU-1', label: 'AHU-1', points: [] };
    sb.__blobs['trendzipledger'] = { v: 1, zips: { 'old CSV.zip': { size: 1, mtime: 1, units: 1 } } };
    await sb.btTzReload();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(/1 zips were loaded before/.test(asked) && /1 units/.test(asked), 'the question names the old zips and the units: ' + asked);
    if (!answer) {
      assert.ok(sb.__blobs['trendgraph|projA|bldgA|AHU-1'], 'Cancel: the samples stay');
      assert.strictEqual(Object.keys(sb.__blobs['trendzipledger'].zips).length, 1, 'Cancel: the ledger stays');
      assert.strictEqual(started, 0);
    } else {
      assert.ok(!sb.__blobs['trendgraph|projA|bldgA|AHU-1'], 'OK: the samples are removed');
      assert.ok(!sb.__kv.en_bas_projA.buildings.bldgA || !sb.__kv.en_bas_projA.buildings.bldgA.equipment['AHU-1'], 'OK: the graph-only unit is removed');
      deepEq(sb.__blobs['trendzipledger'].zips, {});
      assert.strictEqual(started, 1);
    }
  }
});

// ---------------------------------------------------------------- part 2: the real page in headless Chromium
async function browserPart() {
  const c = require('./section-s10-common.js');
  const { lib, seed, sleep, PID, PID_B } = c;
  const { st, check } = c.makeChecker();
  const SHOT_DIR = process.env.TZ_SHOT_DIR || '';
  const srv = await lib.startServer(process.env.APP_ROOT || ROOT);
  const S = await lib.openApp('trend-zip-loader', process.env.APP_ROOT || ROOT, srv.base);
  const P = S.page;
  try {
    P.setDefaultTimeout(20000);
    // the harness blocks other hosts; this PC's reader address is the one allowed (the page CSP is still checked by the browser).
    // When another program holds port 8899 (a gate run), the test reader sits on a free port and the browser request is forwarded to it.
    await P.route('http://127.0.0.1:' + reader.DEFAULT_PORT + '/**', async (route) => {
      if (ctx.browserPort === reader.DEFAULT_PORT) return route.continue();
      const answer = await fetch(route.request().url().replace(':' + reader.DEFAULT_PORT, ':' + ctx.browserPort));
      return route.fulfill({ status: answer.status, headers: { 'content-type': answer.headers.get('content-type') || 'application/octet-stream', 'access-control-allow-origin': '*' }, body: Buffer.from(await answer.arrayBuffer()) });
    });
    await S.restore(seed.buildBackup());
    await c.enter(S);
    await P.setViewportSize({ width: 1920, height: 1080 });
    await P.evaluate((args) => {
      localStorage.setItem('ch_trendzip_gap_s', '0');
      const proj = sget('en_projects', []).filter((p) => String(p.id) === String(args.pid))[0];
      const bld = (typeof getUDBldgs === 'function' && getUDBldgs(args.pid)) || proj.buildings || [];
      window.__bldgName = bld.length ? bld[0].name : '';
      window.__bldgId = bld.length ? bld[0].id || bld[0].name : '';
    }, { pid: PID });
    const bld = await P.evaluate(() => ({ name: window.__bldgName, id: window.__bldgId }));
    check(!!bld.name, 'the seeded project has a building (' + bld.name + ')');
    const window_projName = await P.evaluate((pid) => sget('en_projects', []).filter((p) => String(p.id) === String(pid))[0].name, PID);
    // the Equipment Matrix names AHU-1 and AHU-2 in that building; the zips name them under the same building name
    await P.evaluate((args) => sset('en_eqmatrix_' + args.pid, { rows: [{ building: args.b, equipName: 'AHU-1' }, { building: args.b, equipName: 'AHU-2' }], importedAt: null, buildings: [] }), { pid: PID, b: bld.name });
    const siteFolder = ctx.folderBrowser;
    const mk = (unitTail) => ['Acme Campus', bld.name, 'First Floor', unitTail].join(' / ');
    const mkFile = (tail, point, rows) => pointFile(mk(tail), point, rows);
    fs.mkdirSync(siteFolder, { recursive: true });
    fs.writeFileSync(path.join(siteFolder, 'Acme P1 CSV.zip'), await zipBuffer({ 'a.csv': mkFile('AHU-1', 'Fan Status', FAN), 'b.csv': mkFile('AHU-2', 'Discharge Air Temperature', DAT), 'c.csv': mkFile('Mystery-9', 'Mystery Point', MYS) }));
    fs.writeFileSync(path.join(siteFolder, 'Acme P2 CSV.zip'), await zipBuffer({ 'a.csv': mkFile('AHU-1', 'Supply Air Temperature', SAT) }));
    fs.writeFileSync(path.join(siteFolder, 'Acme P3 CSV.zip'), await zipBuffer({ 'a.csv': mkFile('AHU-2', 'Fan Status', FAN) }));

    console.log('[automatic load]');
    await P.evaluate(() => { window.btFolderAutoAllowed = () => true; }); // the test page is not on port 8888: the seam of the automatic run
    await P.click('[data-sidebar-id="trendgraphs"]');
    await P.waitForFunction(() => /new zips? loaded/.test((document.getElementById('tz-line') || {}).innerText || ''), null, { timeout: 30000 }).catch(async (e) => {
      console.log('    line: ' + (await P.innerText('#tz-line')) + ' | rows: ' + JSON.stringify(await P.evaluate(() => _btTz.rows)));
      throw e;
    });
    check((await P.locator('#tz-open').count()) === 1, 'on 127.0.0.1 the page has the folder button');
    check((await P.locator('#tz-start').count()) === 0 && (await P.locator('#tz-continue').count()) === 0, 'no "Load new zips" and no "Continue" button: the zips load by themselves');
    const line1 = await P.innerText('#tz-line');
    check(/^3 new zips loaded\. Newest sample [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M\./.test(line1), 'the line says what was loaded: "' + line1 + '"');
    await P.click('#tz-open');
    check((await P.locator('#tz-proj').count()) === 0, 'the loader has no project select');
    check((await P.inputValue('#tz-gap')) === '0', 'the pause setting is visible (set to 0 for this test)');
    const rows1 = await P.evaluate(() => [...document.querySelectorAll('#tz-table tbody tr')].map((r) => [...r.cells].map((c) => c.innerText)));
    console.log('    run list: ' + JSON.stringify(rows1));
    check(rows1.some((r) => /Mystery-9$/.test(r[1]) && r[3] === 'No Equipment Matrix row for Mystery-9 in Synth Hall (SYNTH Contracted): not loaded'), 'the unmatched path is listed with the zip name and the label');
    const countsRow = rows1.filter((r) => r[1] === '(whole zip)')[0];
    check(!!countsRow && /^\d units?, \d points?, \d+ values?, \d+ rows? with no number, \d unmatched paths?, [\d.]+ KB synced$/.test(countsRow[3]), 'counts of a zip: ' + (countsRow && countsRow[3]));
    check(rows1.some((r) => /AHU-1$/.test(r[1]) && r[2] === window_projName && r[3] === 'Loaded'), 'a loaded unit shows its project (' + window_projName + ')');
    const problems = await P.evaluate(() => (document.getElementById('tz-problems') || { textContent: '' }).textContent);
    check(/items? needs? your attention/.test(problems) && /Mystery-9/.test(problems) && /Add the unit to the Equipment Matrix/.test(problems), 'the held unit is listed with its reason and what to do: ' + problems.slice(0, 160));
    const counts = await P.evaluate((pid) => {
      const bas = sget('en_bas_' + pid, { buildings: {} });
      const out = [];
      Object.keys(bas.buildings).forEach((b) => Object.keys(bas.buildings[b].equipment).forEach((t) => out.push(b + '/' + t + ':' + (bas.buildings[b].equipment[t].graph || { points: [] }).points.length)));
      return out;
    }, PID);
    check(counts.length >= 2 && counts.every((x) => /:\d+$/.test(x)), 'units stored in the BAS data: ' + counts.join(', '));
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-zip-loader-first-1920.png') });
    const led = await P.evaluate((pid) => btGraphGet('trendzipledger').then((r) => Object.keys(r.zips).sort()));
    check(led.join() === 'Acme P1 CSV.zip,Acme P2 CSV.zip,Acme P3 CSV.zip', 'the ledger holds the 3 zips: ' + led.join());
    await P.waitForSelector('#tg-charts canvas.tg-cv', { timeout: 20000 });
    check(true, 'the Trend Graph shows the loaded points');
    const sumTxt = await P.evaluate(() => document.getElementById('tg-sum').textContent);
    const storedPoints = await P.evaluate((pid) => {
      const bas = sget('en_bas_' + pid, { buildings: {} });
      let n = 0;
      Object.keys(bas.buildings).forEach((b) => Object.keys(bas.buildings[b].equipment).forEach((tg) => (n += ((bas.buildings[b].equipment[tg].graph || { points: [] }).points || []).length)));
      return n;
    }, PID);
    check(new RegExp('^Data: ' + storedPoints + ' points').test(sumTxt) && storedPoints >= 3, 'the page summary counts every loaded point (' + storedPoints + '): "' + sumTxt + '"');
    // a second open loads nothing new
    await P.evaluate(() => { window.__zipRequests = 0; const real = window.fetch; window.fetch = function (u) { if (/trend-zips\/file/.test(String(u))) window.__zipRequests++; return real.apply(this, arguments); }; });
    await P.evaluate(() => btFolderLoad({}));
    check((await P.evaluate(() => window.__zipRequests)) === 0, 'a second run reads 0 zips');
    check(/^No new zips\./.test(await P.innerText('#tz-line')), 'a second run says "No new zips": "' + (await P.innerText('#tz-line')) + '"');
    await P.waitForFunction(() => /Every zip of the folder is loaded/.test((document.getElementById('tz-progress') || {}).innerText || ''), null, { timeout: 20000 }).catch(() => {});
    const progTxt = await P.evaluate(() => (document.getElementById('tz-progress') || {}).innerText || '');
    check(/^Folder: \d+ zips?\. Loaded: \d+\. Not loaded yet: 0\./.test(progTxt) && /Every zip of the folder is loaded/.test(progTxt), 'the progress line says every zip is loaded: "' + progTxt + '"');
    const ov = await P.evaluate(() => ({ doc: document.documentElement.scrollWidth > window.innerWidth + 1, view: document.getElementById('view-trendgraphs').scrollWidth > document.getElementById('view-trendgraphs').clientWidth + 1 }));
    check(!ov.doc && !ov.view, 'no sideways scroll at 1920');
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-zip-loader-done-1920.png') });
    await P.setViewportSize({ width: 1366, height: 768 });
    await sleep(500);
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-zip-loader-done-1366.png') });

    // ================= IMPORT TREND DATA ON THE TREND GRAPHS PAGE: NO PROJECT QUESTION (Matt 2026-12-18) =================
    console.log('[import window]');
    const projB = await P.evaluate((pid) => {
      const proj = sget('en_projects', []).filter((p) => String(p.id) === String(pid))[0];
      const bl = (typeof getUDBldgs === 'function' && getUDBldgs(pid)) || proj.buildings || [];
      return { name: proj.name, bldg: bl.length ? bl[0].name : '' };
    }, PID_B);
    check(!!projB.bldg, 'the second seeded project has a building (' + projB.bldg + ')');
    await P.evaluate((args) => sset('en_eqmatrix_' + args.pid, { rows: [{ building: args.b, equipName: 'AHU-7' }], importedAt: null, buildings: [] }), { pid: PID_B, b: projB.bldg });
    const importDir = TMP.mkTmpDir('trend-zip-loader-i-');
    const UNIT_A = mk('AHU-1');
    const UNIT_B = ['Acme Campus', projB.bldg, 'First Floor', 'AHU-7'].join(' / ');
    const zipPath = path.join(importDir, '2026-12-18-two-projects.zip');
    fs.writeFileSync(zipPath, await zipBuffer({ 'a.csv': pointFile(UNIT_A, 'Fan Status', FAN), 'b.csv': pointFile(UNIT_B, 'Supply Air Temperature', SAT), 'c.csv': pointFile(NOWHERE, 'Mystery Point', MYS) }));
    await P.evaluate(() => btOpenImportModal(true));
    await P.waitForSelector('#bt-modal');
    await P.setInputFiles('#bt-file-input', zipPath);
    await P.waitForSelector('#bt-route-table tbody tr', { timeout: 30000 });
    const vis = await P.evaluate(() => ['bt-row-proj', 'bt-row-bldg', 'bt-row-equip'].map((id) => !!document.getElementById(id).offsetParent));
    check(vis.every((v) => !v), 'a zip with units of two projects: the window asks no project, building or equipment (' + vis.join() + ')');
    const routeRows = await P.evaluate(() => [...document.querySelectorAll('#bt-route-table tbody tr')].map((r) => [...r.cells].map((c) => c.innerText)));
    check(routeRows.some((r) => r[0] === UNIT_A && r[1] === window_projName && r[2] === 'Will be stored') && routeRows.some((r) => r[1] === projB.name && r[2] === 'Will be stored'), 'the list shows each unit with the project of its Equipment Matrix: ' + JSON.stringify(routeRows));
    check(routeRows.some((r) => r[0] === NOWHERE && /is not a building of any project: choose it/.test(r[2])), 'the unit of an unknown building is flagged in the window');
    check(!!(await P.$('#tz-choice-window-0')) && !!(await P.$('#tz-choice-save-window-0')), 'the window lists the building once with a select and a Save button');
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-import-choose-building-1920.png') });
    await P.evaluate(() => { const sel = document.getElementById('tz-choice-window-0'); sel.value = [...sel.options].find((o) => o.value).value; });
    await P.click('#tz-choice-save-window-0');
    await P.waitForFunction(() => !document.getElementById('tz-choice-window-0'));
    const afterSave = await P.evaluate(() => [...document.querySelectorAll('#bt-route-table tbody tr')].map((r) => [...r.cells].map((c) => c.innerText)));
    check(afterSave.some((r) => r[0] === NOWHERE && /^No Equipment Matrix row for .* not loaded$/.test(r[2])), 'after Save the building is known: the unit is now listed for the missing matrix row: ' + JSON.stringify(afterSave.filter((r) => r[0] === NOWHERE)));
    check(!(await P.evaluate(() => document.getElementById('bt-import-btn').disabled)), 'Import is enabled with no project chosen');
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-import-routed-1920.png') });
    await P.click('#bt-import-btn');
    await P.waitForSelector('#bt-import-result div', { timeout: 30000 });
    const resTxt = await P.innerText('#bt-import-result');
    check(/2 units/.test(resTxt) && resTxt.indexOf(window_projName) >= 0 && resTxt.indexOf(projB.name) >= 0, 'the result names both projects: ' + resTxt.replace(/\s+/g, ' '));
    const stored = await P.evaluate((ids) => ids.map((pid) => { const bas = sget('en_bas_' + pid, { buildings: {} }); const out = []; Object.keys(bas.buildings).forEach((b) => Object.keys(bas.buildings[b].equipment).forEach((t) => out.push(t))); return out.sort().join(); }), [PID, PID_B]);
    check(/AHU-1/.test(stored[0]) && stored[1] === 'AHU-7', 'each unit is stored in its own project: A=' + stored[0] + ' B=' + stored[1]);
    await P.click('#bt-modal .modal-ftr button:has-text("Done")');
    await sleep(400);
    const pageSum = await P.evaluate(() => document.getElementById('tg-sum').textContent);
    check(/in 2 facilities, 2 projects/.test(pageSum), 'the Trend Graphs page shows both projects: "' + pageSum + '"');

    // a PulseForge file whose unit names carry a path: routed the same way
    const SEP = '_\u2014_';
    const pfPath = path.join(importDir, '2026-12-18-pf-path.csv');
    const pfT = Date.UTC(2026, 10, 20, 12, 0);
    fs.writeFileSync(pfPath, ['timestamp_utc,timestamp_local,epoch_ms,' + UNIT_A + SEP + 'Fan_Status,' + UNIT_B + SEP + 'Fan_Status', '2026-11-20T12:00:00Z,2026-11-20 06:00:00,' + pfT + ',1,0', '2026-11-20T13:00:00Z,2026-11-20 07:00:00,' + (pfT + 3600000) + ',0,1'].join('\n') + '\n');
    await P.evaluate(() => btOpenImportModal(true));
    await P.waitForSelector('#bt-modal');
    await P.setInputFiles('#bt-file-input', pfPath);
    await P.waitForSelector('#bt-route-table tbody tr', { timeout: 30000 });
    const pfRows = await P.evaluate(() => [...document.querySelectorAll('#bt-route-table tbody tr')].map((r) => [...r.cells].map((c) => c.innerText)));
    check(pfRows.length === 2 && pfRows.every((r) => r[2] === 'Will be stored') && new Set(pfRows.map((r) => r[1])).size === 2, 'a PulseForge file with paths: both units routed to their own project, no question: ' + JSON.stringify(pfRows));
    await P.evaluate(() => btCloseImportModal());

    // a PulseForge file with NO path: the project question stays, with the reason
    const flatPath = path.join(importDir, '2026-12-18-pf-flat.csv');
    fs.writeFileSync(flatPath, ['timestamp_utc,timestamp_local,epoch_ms,AHU-1' + SEP + 'Fan_Status', '2026-11-20T12:00:00Z,2026-11-20 06:00:00,' + pfT + ',1', '2026-11-20T13:00:00Z,2026-11-20 07:00:00,' + (pfT + 3600000) + ',0'].join('\n') + '\n');
    await P.evaluate(() => btOpenImportModal(true));
    await P.waitForSelector('#bt-modal');
    await P.setInputFiles('#bt-file-input', flatPath);
    await P.waitForSelector('#bt-col-tbody tr', { timeout: 30000 });
    const flat = await P.evaluate(() => ({ proj: !!document.getElementById('bt-row-proj').offsetParent, value: document.getElementById('bt-proj-sel').value, note: document.getElementById('bt-route-note').innerText, disabled: document.getElementById('bt-import-btn').disabled }));
    check(flat.proj && flat.value === '' && /holds a path/.test(flat.note) && flat.disabled, 'a file with no path keeps the project question and says why: "' + flat.note + '"');
    await P.evaluate(() => btCloseImportModal());

    // the project's own import: a unit that belongs to another project is listed with that project
    await c.openProject(S, PID);
    await c.gotoSection(S, 'bas-trends');
    const ownZip = path.join(importDir, '2026-12-18-own.zip');
    fs.writeFileSync(ownZip, await zipBuffer({ 'a.csv': pointFile(UNIT_B, 'Supply Air Temperature', SAT) }));
    await P.evaluate(() => btOpenImportModal());
    await P.waitForSelector('#bt-modal');
    await P.setInputFiles('#bt-file-input', ownZip);
    await P.waitForFunction(() => document.getElementById('bt-route-note').innerText.length > 0, null, { timeout: 30000 });
    const ownNote = await P.innerText('#bt-route-note');
    check(/belongs to project/.test(ownNote) && ownNote.indexOf(projB.name) >= 0, 'the project tab import lists a unit of another project with that project: "' + ownNote + '"');
    await P.evaluate(() => btCloseImportModal());
    TMP.rmTmp(importDir);

    check(S.pageErrors.length === 0, 'no page error (' + S.pageErrors.slice(0, 2).join(' | ') + ')');
  } finally {
    await S.close();
    srv.close();
  }
  return st;
}

(async () => {
  ctx.folder = TMP.mkTmpDir('trend-zip-loader-');
  ctx.folderBrowser = TMP.mkTmpDir('trend-zip-loader-b-');
  fs.writeFileSync(path.join(ctx.folder, 'Acme A1 CSV.zip'), await zipBuffer(zipMulti()));
  fs.copyFileSync(path.join(ctx.folder, 'Acme A1 CSV.zip'), path.join(ctx.folder, 'Acme A1 CSV (1).zip')); // a browser copy: same size, skipped
  fs.copyFileSync(path.join(ctx.folder, 'Acme A1 CSV.zip'), path.join(ctx.folder, 'Acme A1 CSV (2).zip'));
  fs.writeFileSync(path.join(ctx.folder, 'Acme A1 CSV (2).zip'), await zipBuffer(zipMulti([['12/19/2025 07:00:00 CST', 55.5], ['12/19/2025 07:05:00 CST', 56], ['12/19/2025 07:10:00 CST', 57.25], ['12/19/2025 07:15:00 CST', 99]]))); // a different size: NOT a copy, listed
  fs.writeFileSync(path.join(ctx.folder, 'Acme B2 CSV.zip'), await zipBuffer(zipLater()));
  fs.writeFileSync(path.join(ctx.folder, 'Acme C3 CSV.zip'), await zipBuffer(zipOnlyUnmatched()));
  fs.writeFileSync(path.join(ctx.folder, 'notes.txt'), 'not a zip');
  ctx.namesAtStart = fs.readdirSync(ctx.folder).sort();
  ctx.namesAtStart.forEach((n) => fs.utimesSync(path.join(ctx.folder, n), ONE_TIME, ONE_TIME));
  ctx.mtimesAtStart = {};
  ctx.namesAtStart.forEach((n) => (ctx.mtimesAtStart[n] = fs.statSync(path.join(ctx.folder, n)).mtimeMs));
  ctx.server = reader.createReaderServer(ctx.folder);
  ctx.port = await listen(ctx.server);
  ctx.url = 'http://127.0.0.1:' + ctx.port;

  let pass = 0;
  let fail = 0;
  try {
    for (const { name, fn } of queue) {
      try {
        await fn();
        pass++;
        console.log('PASS ' + name);
      } catch (e) {
        fail++;
        console.log('FAIL ' + name + ' -> ' + (e && e.message));
      }
    }
    // part 2 uses its own folder served by a second reader
    const browserServer = reader.createReaderServer(ctx.folderBrowser);
    ctx.browserPort = await new Promise((resolve) => {
      browserServer.once('error', () => {
        browserServer.once('listening', () => resolve(browserServer.address().port)); // 8899 is in use: any free port
        browserServer.listen(0, '127.0.0.1');
      });
      browserServer.once('listening', () => resolve(browserServer.address().port)); // the page CSP names port 8899
      browserServer.listen(reader.DEFAULT_PORT, '127.0.0.1');
    });
    try {
      const st = await browserPart();
      pass += st.passed;
      fail += st.failed;
    } catch (e) {
      fail++;
      console.log('FAIL browser part crashed -> ' + (e && e.stack ? e.stack : e));
    } finally {
      browserServer.close();
    }
  } finally {
    ctx.server.close();
    TMP.rmTmp(ctx.folder);
    TMP.rmTmp(ctx.folderBrowser);
  }
  console.log('\ntest-trend-zip-loader-2026-12-18: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
