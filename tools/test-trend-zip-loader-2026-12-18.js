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
  sb._pictureFolderStoreRun = (mode, fn) => Promise.resolve(fn({ put: (rec, key) => (blobs[key] = rec), get: (key) => blobs[key] }));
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
function fastRunOpts(sb, folderUrl, extra) {
  const sleeps = [];
  const base = {
    projId: 'projA',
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
  const sb = makeSandbox('cscdashboard.netlify.app');
  ['localhost', '127.0.0.1'].forEach((h) => assert.strictEqual(sb.btTzLoaderAvailable(h), true));
  ['cscdashboard.netlify.app', 'example.com', '127.0.0.1.evil.com', 'localhost.evil.com', '', undefined].forEach((h) => assert.strictEqual(sb.btTzLoaderAvailable(h === undefined ? 'x' : h), false));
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

t('first run: loads exactly 1 zip, shows the counts, stops with "limit" and the rest waiting', async () => {
  const sb = makeSandbox();
  const opts = fastRunOpts(sb, ctx.url, { limit: 1 });
  const seen = [];
  opts.onEvent = (e) => seen.push(e.type);
  const s = await run(sb, opts);
  assert.strictEqual(s.stopped, 'limit', JSON.stringify(s.error));
  assert.strictEqual(s.loaded.length, 1);
  assert.strictEqual(s.remaining, 3);
  const z = s.loaded[0];
  assert.strictEqual(z.name, 'Acme A1 CSV (2).zip'); // the first name of the list; it holds the same data as the others of its kind
  console.log('    counts of the first zip: ' + sb.btTzCountsText(z));
  ctx.firstCounts = z;
  deepEq(seen.filter((x) => x === 'zip-start').length, 1);
});

t('multi-unit zip: every matched unit is stored (own key), the unmatched path is listed and not stored, no building is created, ONE write', async () => {
  const sb = makeSandbox();
  const s = await run(sb, fastRunOpts(sb, ctx.url, { limit: 1 }));
  const z = s.loaded[0];
  assert.strictEqual(z.units, 2);
  assert.strictEqual(z.points, 3); // Fan, SAT, DAT
  assert.strictEqual(z.samples, 3 + 4 + 2); // Fan 3 numbers, SAT 4, DAT 2
  assert.strictEqual(z.badCells, 1); // the "n/a" row
  deepEq(z.unmatched, [{ unitPath: UX, reason: 'No Equipment Matrix match: not loaded' }]);
  deepEq(Object.keys(sb.__blobs).filter((k) => k.indexOf('trendgraph|') === 0).sort(), ['trendgraph|projA|bldgA|AHU-1', 'trendgraph|projA|bldgA|AHU-2']);
  assert.strictEqual(JSON.stringify(Object.keys(sb.__blobs).filter((k) => k.indexOf('trendgraph|') === 0).map((k) => sb.__blobs[k])).indexOf('Mystery'), -1, 'the unmatched unit is not stored as samples');
  deepEq(Object.keys(sb.__kv.en_bas_projA.buildings), ['bldgA'], 'no building created');
  deepEq(Object.keys(sb.__kv.en_bas_projA.buildings.bldgA.equipment).sort(), ['AHU-1', 'AHU-2']);
  assert.strictEqual(writesOf(sb, 'en_bas_projA').length, 1, 'ONE en_bas_projA write for the zip with 2 units');
  assert.ok(JSON.stringify(sb.__kv.en_bas_projA).indexOf('"y"') < 0, 'no samples in the synced key');
  assert.strictEqual(z.syncedBytes, writesOf(sb, 'en_bas_projA')[0].bytes);
  console.log('    synced bytes of en_bas_projA after the 2-unit zip: ' + z.syncedBytes);
  assert.strictEqual(sb.__ssetLog.filter((w) => w.key.indexOf('trendzipledger') >= 0 || w.key.indexOf('trendgraph') >= 0).length, 0, 'ledger and samples never go through sset (never sync)');
  assert.ok(sb.__blobs['trendzipledger|projA'].zips['Acme A1 CSV (2).zip'], 'the ledger row is in the local store');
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
  assert.strictEqual(sb.__blobs['trendzipledger|projA'].zips['Acme C3 CSV.zip'].unmatched[0].unitPath, UX, 'the ledger keeps the unmatched path so it stays visible');
  const sat = sb.__blobs['trendgraph|projA|bldgA|AHU-1'].points.filter((p) => p.name === 'Supply Air Temperature')[0];
  assert.strictEqual(sat.t.length, 4 + 2, 'samples merge: A1(2) has 4, A1 repeats 3 of them (no doubles), B2 adds 2');
  console.log('    synced bytes of en_bas_projA after each write: ' + writesOf(sb, 'en_bas_projA').map((w) => w.bytes).join(', '));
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
  fs.writeFileSync(file, await zipBuffer(zipLater())); // back to the first content for the next tests
  fs.utimesSync(file, new Date(), new Date(Date.now() + 9000));
});

t('pacing: after each zip it waits until no write is pending, then the gap, then the next zip', async () => {
  const sb = makeSandbox();
  const opts = fastRunOpts(sb, ctx.url, { gapMs: 12345 });
  const pendingAtFile = [];
  const realFile = opts.reader.file;
  opts.reader = { list: opts.reader.list, file: (n) => { pendingAtFile.push(sb.pendingWrites); sb.__events.push('file:' + n); return realFile(n); } };
  await run(sb, opts);
  const seq = sb.__events.filter((e) => e.indexOf('file:') === 0 || e.indexOf('write:en_bas') === 0 || e === 'sleep:12345');
  // zip 1: file, write, gap, zip 2: file, write, gap, zip 3 ...
  deepEq(seq.slice(0, 6), ['file:Acme A1 CSV (2).zip', 'write:en_bas_projA', 'sleep:12345', 'file:Acme A1 CSV.zip', 'write:en_bas_projA', 'sleep:12345']);
  assert.ok(pendingAtFile.every((n) => n === 0), 'no write pending when a zip is requested: ' + pendingAtFile.join());
  assert.strictEqual(seq.filter((e) => e === 'sleep:12345').length, 3, 'a gap before each of the 3 later zips, none after the last');
  // the idle polls sit between the write and the gap
  const ev = sb.__events;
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

t('error: the run stops at the first error, names the zip, and loads nothing after it', async () => {
  const sb = makeSandbox();
  fs.writeFileSync(path.join(ctx.folder, 'Acme A0 CSV.zip'), Buffer.from('this is not a zip'));
  try {
    const s = await run(sb, fastRunOpts(sb, ctx.url));
    assert.strictEqual(s.stopped, 'error');
    assert.strictEqual(s.error.zip, 'Acme A0 CSV.zip');
    assert.strictEqual(s.loaded.length, 0, 'it is the first of the list: nothing after it is loaded');
    assert.strictEqual(writesOf(sb, 'en_bas_projA').length, 0);
    assert.ok(!sb.__blobs['trendzipledger|projA'], 'no ledger row for the failed zip');
  } finally {
    fs.unlinkSync(path.join(ctx.folder, 'Acme A0 CSV.zip'));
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
  assert.ok(z.unmatched.some((u) => u.unitPath === U1 && /not a building of this project/.test(u.reason)));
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
  const plan = sb.btTzPlanUnits(read, sb.btTzContext('projA'));
  assert.strictEqual(plan.matched.length, 1, 'one unit');
  assert.strictEqual(plan.matched[0].unitPath, ROOM);
  deepEq(plan.matched[0].series.map((p) => p.name), ['Fan Status', 'Supply Air Temperature', 'Cooling Setpoint', 'Setpoint / Supply Air Temperature']);
  const folder = await folderServer({ 'Acme S1 CSV.zip': SUBFOLDER_ZIP() });
  try {
    const s = await run(sb, fastRunOpts(sb, folder.url));
    const z = s.loaded[0];
    assert.strictEqual(z.units, 1, 'the counts say 1 unit: ' + sb.btTzCountsText(z));
    assert.strictEqual(z.points, 4, '4 points once, not twice');
    deepEq(z.loadedUnits, [ROOM]);
    const rec = sb.__blobs['trendgraph|projA|bldgA|AHU-1'];
    deepEq(rec.points.map((p) => p.name), ['Fan Status', 'Supply Air Temperature', 'Cooling Setpoint', 'Setpoint / Supply Air Temperature']);
    assert.strictEqual(rec.points[1].t.length, 3, 'the main Supply Air Temperature keeps its own 3 samples (the Setpoint one has 2)');
    assert.strictEqual(sb.__kv.en_bas_projA.buildings.bldgA.equipment['AHU-1'].graph.points.length, 4);
    // loading the same zip again changes nothing (no doubles)
    await sb.btGraphPut('trendzipledger|projA', { v: 1, zips: {} });
    const again = await run(sb, fastRunOpts(sb, folder.url));
    assert.strictEqual(again.loaded[0].points, 4);
    assert.strictEqual(sb.__blobs['trendgraph|projA|bldgA|AHU-1'].points.length, 4);
  } finally {
    folder.server.close();
    TMP.rmTmp(folder.folder);
  }
});

t('a unit that is in the Equipment Matrix of ANOTHER project: the reason names that project; the zip loads with that project (own ledger)', async () => {
  const sb = makeSandbox();
  sb.__kv.en_projects = sb.__kv.en_projects.concat([{ id: 'projB', name: 'Project B', buildings: [{ id: 'bldgB', name: 'Building B' }] }]);
  sb.__kv.en_eqmatrix_projB = { rows: [{ building: 'Building B', equipName: 'AHU-5' }], importedAt: null, buildings: [] };
  const NOWHERE = 'Acme Campus / Building C / Room 3 | AHU-8';
  const folder = await folderServer({ 'Acme X1 CSV.zip': { 'a.csv': pointFile(ROOM_B, 'Fan Status', FAN), 'b.csv': pointFile(ROOM_B + ' / Setpoint', 'Cooling Setpoint', DAT), 'c.csv': pointFile(NOWHERE, 'Mystery Point', MYS) } });
  try {
    const s = await run(sb, fastRunOpts(sb, folder.url));
    const z = s.loaded[0];
    assert.strictEqual(z.units, 0);
    assert.strictEqual(z.unmatched.length, 3, 'nothing is dropped silently: ' + JSON.stringify(z.unmatched));
    assert.ok(z.unmatched.filter((u) => u.unitPath.indexOf(ROOM_B) === 0).every((u) => u.reason === 'In project Project B: select that project to load it'), JSON.stringify(z.unmatched));
    assert.strictEqual(z.unmatched.filter((u) => u.unitPath === NOWHERE)[0].reason, 'No Equipment Matrix match: not loaded', 'a unit in no matrix keeps the old text');
    assert.ok(!sb.__blobs['trendgraph|projA|bldgA|AHU-5']);
    // the ledger is per project: project B has no row for the zip and loads it
    assert.ok(!sb.__blobs['trendzipledger|projB']);
    const optsB = fastRunOpts(sb, folder.url, { projId: 'projB' });
    const sB = await run(sb, optsB);
    assert.strictEqual(sB.loaded.length, 1);
    assert.strictEqual(sB.loaded[0].units, 1, 'AHU-5 and its Setpoint folder = 1 unit');
    assert.strictEqual(sB.loaded[0].points, 2);
    assert.ok(sb.__blobs['trendgraph|projB|bldgB|AHU-5']);
  } finally {
    folder.server.close();
    TMP.rmTmp(folder.folder);
  }
});

t('page refresh: the Trend Graphs page is redrawn after every zip that stored units (not after one that stored none)', () => {
  const sb = makeSandbox();
  let draws = 0;
  sb.btRenderTrendGraphsPage = () => draws++;
  sb.btTzOnEvent({ type: 'zip-done', result: { name: 'a', units: 1, points: 2, samples: 3, badCells: 0, unmatched: [], loadedUnits: [ROOM], syncedBytes: 10 } });
  sb.btTzOnEvent({ type: 'zip-done', result: { name: 'b', units: 0, points: 0, samples: 0, badCells: 0, unmatched: [{ unitPath: UX, reason: 'x' }], loadedUnits: [], syncedBytes: 0 } });
  assert.strictEqual(draws, 1);
});

t('reload: "Reload all zips" empties the ledger of the selected project only and starts a run; stored samples are kept', async () => {
  const sb = makeSandbox();
  sb.__blobs['trendzipledger|projA'] = { v: 1, zips: { 'Acme A1 CSV.zip': { size: 1, mtime: 1 } } };
  sb.__blobs['trendzipledger|projB'] = { v: 1, zips: { keep: { size: 1, mtime: 1 } } };
  sb.__blobs['trendgraph|projA|bldgA|AHU-1'] = { v: 1, tag: 'AHU-1', label: 'AHU-1', points: [] };
  let started = 0;
  sb.btTzStart = () => started++;
  sb._btTz.projId = 'projA';
  await sb.btTzReload();
  await new Promise((r) => setTimeout(r, 20));
  deepEq(sb.__blobs['trendzipledger|projA'].zips, {});
  deepEq(Object.keys(sb.__blobs['trendzipledger|projB'].zips), ['keep']);
  assert.ok(sb.__blobs['trendgraph|projA|bldgA|AHU-1'], 'the stored samples stay');
  assert.strictEqual(started, 1);
});

// ---------------------------------------------------------------- part 2: the real page in headless Chromium
async function browserPart() {
  const c = require('./section-s10-common.js');
  const { lib, seed, sleep, PID } = c;
  const { st, check } = c.makeChecker();
  const SHOT_DIR = process.env.TZ_SHOT_DIR || '';
  const srv = await lib.startServer(process.env.APP_ROOT || ROOT);
  const S = await lib.openApp('trend-zip-loader', process.env.APP_ROOT || ROOT, srv.base);
  const P = S.page;
  try {
    P.setDefaultTimeout(20000);
    await P.route('http://127.0.0.1:' + reader.DEFAULT_PORT + '/**', (route) => route.continue()); // the harness blocks other hosts; this PC's reader is the one allowed (the page CSP is still checked by the browser)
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
    // the Equipment Matrix names AHU-1 and AHU-2 in that building; the zips name them under the same building name
    await P.evaluate((args) => sset('en_eqmatrix_' + args.pid, { rows: [{ building: args.b, equipName: 'AHU-1' }, { building: args.b, equipName: 'AHU-2' }], importedAt: null, buildings: [] }), { pid: PID, b: bld.name });
    const siteFolder = ctx.folderBrowser;
    const mk = (unitTail) => ['Acme Campus', bld.name, 'First Floor', unitTail].join(' / ');
    const mkFile = (tail, point, rows) => pointFile(mk(tail), point, rows);
    fs.mkdirSync(siteFolder, { recursive: true });
    fs.writeFileSync(path.join(siteFolder, 'Acme P1 CSV.zip'), await zipBuffer({ 'a.csv': mkFile('AHU-1', 'Fan Status', FAN), 'b.csv': mkFile('AHU-2', 'Discharge Air Temperature', DAT), 'c.csv': mkFile('Mystery-9', 'Mystery Point', MYS) }));
    fs.writeFileSync(path.join(siteFolder, 'Acme P2 CSV.zip'), await zipBuffer({ 'a.csv': mkFile('AHU-1', 'Supply Air Temperature', SAT) }));
    fs.writeFileSync(path.join(siteFolder, 'Acme P3 CSV.zip'), await zipBuffer({ 'a.csv': mkFile('AHU-2', 'Fan Status', FAN) }));

    console.log('[button]');
    await P.click('[data-sidebar-id="trendgraphs"]');
    await sleep(500);
    check((await P.locator('#tz-open').count()) === 1, 'on 127.0.0.1 the page has the "Load trend zips from this PC" button');
    check((await P.locator('#tz-open').innerText()) === 'Load trend zips from this PC', 'button text');
    await P.click('#tz-open');
    await P.selectOption('#tz-proj', String(PID));
    check((await P.inputValue('#tz-gap')) === '0', 'the gap setting is visible (set to 0 for this test)');

    console.log('[first run]');
    await P.click('#tz-start');
    await P.waitForSelector('#tz-continue', { timeout: 30000 }).catch(async (e) => {
      console.log('    status: ' + (await P.innerText('#tz-status')) + ' | rows: ' + JSON.stringify(await P.evaluate(() => _btTz.rows)));
      throw e;
    });
    const status1 = await P.innerText('#tz-status');
    check(/First zip loaded/.test(status1) && /other 2 zips/.test(status1), 'the first run stops after 1 zip: "' + status1 + '"');
    const rows1 = await P.evaluate(() => [...document.querySelectorAll('#tz-table tbody tr')].map((r) => [...r.cells].map((c) => c.innerText)));
    console.log('    run list after the first zip: ' + JSON.stringify(rows1));
    check(rows1.some((r) => /Mystery-9$/.test(r[1]) && r[2] === 'No Equipment Matrix match: not loaded'), 'the unmatched path is listed with the zip name and the label');
    const countsRow = rows1.filter((r) => r[1] === '(whole zip)')[0];
    check(!!countsRow && /^2 units, 2 points, 5 values, 1 row with no number, 1 unmatched path, [\d.]+ KB synced$/.test(countsRow[2]), 'counts of the first zip: ' + (countsRow && countsRow[2]));
    const counts = await P.evaluate((pid) => {
      const bas = sget('en_bas_' + pid, { buildings: {} });
      const out = [];
      Object.keys(bas.buildings).forEach((b) => Object.keys(bas.buildings[b].equipment).forEach((t) => out.push(b + '/' + t + ':' + (bas.buildings[b].equipment[t].graph || { points: [] }).points.length)));
      return out;
    }, PID);
    check(counts.length >= 2 && counts.every((x) => /:\d+$/.test(x)), 'units stored in the BAS data: ' + counts.join(', '));
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-zip-loader-first-1920.png') });

    console.log('[continue]');
    await P.click('#tz-continue');
    await P.waitForFunction(() => /Done\./.test(document.getElementById('tz-status').innerText), null, { timeout: 30000 });
    const status2 = await P.innerText('#tz-status');
    check(/Done\. 2 zips loaded/.test(status2), 'Continue loads the other 2 zips: "' + status2 + '"');
    check((await P.locator('#tz-continue').count()) === 0, 'no Continue button after the rest is loaded');
    const led = await P.evaluate((pid) => btGraphGet('trendzipledger|' + pid).then((r) => Object.keys(r.zips).sort()), PID);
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
    // a second click loads nothing new
    await P.click('#tz-start');
    await P.waitForFunction(() => /Nothing new/.test(document.getElementById('tz-status').innerText), null, { timeout: 20000 });
    check(true, 'a second run says "Nothing new to load"');
    const ov = await P.evaluate(() => ({ doc: document.documentElement.scrollWidth > window.innerWidth + 1, view: document.getElementById('view-trendgraphs').scrollWidth > document.getElementById('view-trendgraphs').clientWidth + 1 }));
    check(!ov.doc && !ov.view, 'no sideways scroll at 1920');
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-zip-loader-done-1920.png') });
    await P.setViewportSize({ width: 1366, height: 768 });
    await sleep(500);
    if (SHOT_DIR) await P.screenshot({ path: path.join(SHOT_DIR, '2026-12-18-trend-zip-loader-done-1366.png') });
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
  fs.writeFileSync(path.join(ctx.folder, 'other.zip'), 'a zip whose name does not end with CSV.zip');
  ctx.namesAtStart = fs.readdirSync(ctx.folder).sort();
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
    await new Promise((resolve, reject) => { browserServer.once('error', reject); browserServer.listen(reader.DEFAULT_PORT, '127.0.0.1', resolve); }); // the page CSP names port 8899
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
