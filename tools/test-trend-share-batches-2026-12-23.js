// tools/test-trend-share-batches-2026-12-23.js - the trend zip loader uploads the units DURING the run, in batches (backlog 09110e97).
// Run: CH_TMP_ROOT=<short scratch dir> NODE_PATH=<playwright node_modules> node tools/test-trend-share-batches-2026-12-23.js
// Browser free: the real app/bas-trends.js in a vm with the REAL reader (tools/trend-zip-reader.js) on 127.0.0.1. The upload (btShareUpload) is a
// stand-in that logs each file; no server, no real data, no network. The zips are made at run time from SYNTHETIC points (Acme Campus / AHU-1).
// The clock is a fake one: a sleep moves it, so a "5 minute" batch is exact and no check waits.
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
  console.log('SKIP test-trend-share-batches-2026-12-23 (no JSZip)');
  process.exit(0);
}
const TMP = require('./tmp-root.js');
const reader = require('./trend-zip-reader.js');

const SITE = 'Acme Campus / Building A / First Floor / ';
function pointFile(unitPath, point, rows) {
  const lines = ['﻿"' + unitPath + ' / ' + point + '"', '"Date","Excel Time","Value","Notes"'];
  rows.forEach((r) => lines.push('"' + r[0] + '","46010.5","' + r[1] + '"'));
  return lines.join('\r\n') + '\r\n';
}
async function zipBuffer(files) {
  const z = new JSZip();
  Object.keys(files).forEach((n) => z.file(n, files[n]));
  return z.generateAsync({ type: 'nodebuffer' });
}
const ONE_TIME = new Date(2026, 0, 5, 8, 0, 0);
const day = (n) => '01/' + String(n).padStart(2, '0') + '/2026';

// ---- sandbox: the real code, the sharing switched on with a logging upload stand-in ----
function makeSandbox(timeline, uploads) {
  const kv = {};
  const blobs = {};
  const sb = { console, Date, Math, JSON, Object, parseFloat, parseInt, isNaN, String, Array, Number, RegExp, Map, Set, Promise, setTimeout, Float64Array, Infinity, URL, encodeURIComponent, fetch: (u) => fetch(u) };
  sb.window = sb;
  sb.window.indexedDB = {};
  sb.location = { hostname: '127.0.0.1' };
  sb.window.location = sb.location;
  sb.document = { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement() { return { style: {}, appendChild() {}, classList: { add() {} } }; }, body: { appendChild() {} } };
  const ls = {};
  sb.localStorage = { getItem: (k) => (ls[k] === undefined ? null : ls[k]), setItem: (k, v) => (ls[k] = String(v)) };
  sb.sget = (k, d) => (kv[k] === undefined ? d : JSON.parse(JSON.stringify(kv[k])));
  sb.sset = (k, v) => {
    kv[k] = JSON.parse(JSON.stringify(v));
  };
  sb.showToast = () => {};
  sb.PICTURE_STORE_CACHE = 'blobs';
  sb._pictureFolderStoreRun = (mode, fn) => Promise.resolve(fn({ put: (rec, key) => (blobs[key] = rec), get: (key) => blobs[key], delete: (key) => delete blobs[key] }));
  sb.JSZip = JSZip;
  sb.DB = { isReady: () => true, hasPendingWrites: () => false, getQueueDepth: () => 0 };
  sb.__kv = kv;
  sb.__blobs = blobs;
  vm.createContext(sb);
  ['lib/csv-parser.js', 'app/bas-diff.js', 'app/equipment-matrix.js', 'app/bas-trends.js'].forEach((file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sb));
  kv.en_projects = [{ id: 'projA', name: 'Project A', buildings: [{ id: 'bldgA', name: 'Building A' }] }];
  kv.en_eqmatrix_projA = { rows: [{ building: 'Building A', equipName: 'AHU-1' }, { building: 'Building A', equipName: 'AHU-2' }], importedAt: null, buildings: [] };
  // sharing on; the upload is a stand-in that logs the file (a failing mode for the retry check)
  sb.__uploadFails = false;
  sb.btShareAvailable = () => true;
  sb.btShareUpload = (projId, bldgId, rec, current) => {
    if (sb.__uploadFails) return Promise.reject(new Error('server error 500'));
    const points = rec.points.reduce((sum, p) => sum + p.t.length, 0);
    uploads.push({ tag: rec.tag, points });
    timeline.push('upload:' + rec.tag);
    return Promise.resolve({ key: 'k/' + rec.tag + '/' + uploads.length, sha256: 'sha' + uploads.length, size: 1, points: rec.points.length, updatedAt: 'x' });
  };
  const realSave = sb.btShareSavePointers;
  sb.__pointerSaves = 0;
  sb.btShareSavePointers = function (projId, entries) {
    sb.__pointerSaves++;
    timeline.push('pointers');
    return realSave(projId, entries);
  };
  return sb;
}

// the pace of a run on a fake clock: a sleep moves the clock, nothing waits
function runOpts(sb, url, clock, timeline, extra) {
  return Object.assign(
    {
      reader: sb.btTzMakeReader(url),
      gapMs: 60000,
      sleep: (ms) => {
        clock.now += ms;
        return Promise.resolve();
      },
      waitIdle: () => Promise.resolve(),
      now: () => clock.now,
      onEvent: (e) => timeline.push(e.type),
    },
    extra || {},
  );
}

// the units of this run that waited at the end of the zip store: true when an upload happened before the last zip was stored
const uploadedDuringRun = (timeline) => {
  const firstUpload = timeline.indexOf('upload:AHU-1');
  const lastDone = timeline.lastIndexOf('zip-done');
  return firstUpload >= 0 && firstUpload < lastDone;
};

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

const queue = [];
const t = (name, fn) => queue.push({ name, fn });
const ctx = {};

t('1. the run uploads DURING the run (every 5 minutes), not only at the end; a planted "end only" run fails the same check', async () => {
  const timeline = [];
  const uploads = [];
  const sb = makeSandbox(timeline, uploads);
  const clock = { now: 0 };
  const stats = await sb.btTzRun(runOpts(sb, ctx.url, clock, timeline, { shareBatchMs: 5 * 60 * 1000 }));
  assert.strictEqual(stats.stopped, 'done');
  assert.strictEqual(stats.loaded.length, 12);
  assert.ok(uploadedDuringRun(timeline), 'an upload before the last zip was stored: ' + timeline.join());
  // 12 zips, 60 s pause after each: a batch about every 5 zips, plus the start and the end step. Never one upload per zip.
  assert.ok(uploads.length >= 3 && uploads.length <= 5, 'uploads of the one unit in the run: ' + uploads.length);
  assert.ok(stats.shared && stats.shared.failed === 0);
  // the last file holds the readings of all 12 zips (merge safe), the unit does not wait any more
  assert.strictEqual(uploads[uploads.length - 1].points, 12 * 2);
  const rec = await sb.btGraphGet(sb.btGraphKey('projA', 'bldgA', 'AHU-1'));
  assert.ok(!rec.notShared, 'no waiting flag at the end');
  // planted fault: the old behaviour (nothing before the end) must fail the same check
  const timeline2 = [];
  const uploads2 = [];
  const sb2 = makeSandbox(timeline2, uploads2);
  await sb2.btTzRun(runOpts(sb2, ctx.url, { now: 0 }, timeline2, { shareBatchMs: Infinity }));
  assert.ok(!uploadedDuringRun(timeline2), 'with no batches the check must see no upload during the run');
  assert.strictEqual(uploads2.length, 1, 'with no batches there is one upload at the end');
});

t('2. a batch uploads and reads only the units it is given; the full step takes the others; one pointer write per project and step', async () => {
  const timeline = [];
  const uploads = [];
  const sb = makeSandbox(timeline, uploads);
  const clock = { now: 0 };
  await sb.btTzRun(runOpts(sb, ctx.url, clock, timeline, { shareBatchMs: 5 * 60 * 1000 }));
  const steps = timeline.filter((x) => x === 'pointers').length;
  assert.strictEqual(sb.__pointerSaves, steps);
  assert.ok(sb.__pointerSaves <= uploads.length, 'at most one pointer write per step');
  // two units wait: AHU-1 (in the batch set) and AHU-2 (not)
  const key1 = sb.btGraphKey('projA', 'bldgA', 'AHU-1');
  const key2 = sb.btGraphKey('projA', 'bldgA', 'AHU-2');
  const rec1 = await sb.btGraphGet(key1);
  rec1.notShared = sb.BT_SHARE_WAITING;
  await sb.btGraphPut(key1, rec1);
  const rec2 = { v: 1, tag: 'AHU-2', label: 'AHU-2', notShared: sb.BT_SHARE_WAITING, points: rec1.points };
  await sb.btGraphPut(key2, rec2);
  const data = sb.sget('en_bas_projA', null);
  data.buildings.bldgA.equipment['AHU-2'] = { id: 'AHU-2', label: 'AHU-2', type: 'ahu', points: [], days: {}, dataRange: {}, graphOnly: true, graph: { points: rec1.points.map(sb.btGraphPointMeta), updatedAt: 'x' } };
  sb.sset('en_bas_projA', data);
  let reads = 0;
  const realGet = sb.btGraphGet;
  sb.btGraphGet = (key) => (reads++, realGet(key));
  uploads.length = 0;
  const only = {};
  only[key1] = true;
  const batch = await sb.btTzShareStep(() => Promise.resolve(), () => {}, only);
  assert.strictEqual(batch.total, 1, 'the batch holds the one unit it was given');
  assert.strictEqual(reads, 1, 'the batch read 1 unit record, not every unit: ' + reads);
  assert.strictEqual(uploads.length, 1);
  assert.strictEqual(uploads[0].tag, 'AHU-1');
  assert.strictEqual((await realGet(key2)).notShared, sb.BT_SHARE_WAITING, 'the other unit still waits');
  // planted fault: with no key set the step takes both
  const full = await sb.btTzShareStep(() => Promise.resolve(), () => {});
  assert.strictEqual(full.total, 1, 'the full step takes the waiting one that was left');
  assert.strictEqual(uploads.length, 2);
});

t('3. a reload in the middle of a run: the next run uploads the waiting unit at the START, before the first new zip is stored', async () => {
  const timeline = [];
  const uploads = [];
  const sb = makeSandbox(timeline, uploads);
  // run A: stored 4 zips, then the page is closed (the waiting never ends; its promise is dropped). No batch in run A.
  let done = 0;
  const clockA = { now: 0 };
  const optsA = runOpts(sb, ctx.url, clockA, timeline, {
    shareBatchMs: Infinity,
    waitIdle: () => (done >= 4 ? new Promise(() => {}) : Promise.resolve()),
    onEvent: (e) => {
      timeline.push(e.type);
      if (e.type === 'zip-done') done++;
    },
  });
  sb.btTzRun(optsA);
  const t0 = Date.now();
  while (done < 4 && Date.now() - t0 < 20000) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.strictEqual(done, 4);
  assert.strictEqual(uploads.length, 0, 'nothing uploaded in the dead run');
  const waiting = await sb.btGraphGet(sb.btGraphKey('projA', 'bldgA', 'AHU-1'));
  assert.ok(waiting && waiting.notShared, 'the unit waits locally after the reload');
  // run B (the page opens again)
  timeline.length = 0;
  const stats = await sb.btTzRun(runOpts(sb, ctx.url, { now: 0 }, timeline, { shareBatchMs: Infinity }));
  const firstUpload = timeline.indexOf('upload:AHU-1');
  const firstStart = timeline.indexOf('zip-start');
  assert.ok(firstUpload >= 0 && firstStart >= 0 && firstUpload < firstStart, 'the waiting unit is uploaded before the first new zip: ' + timeline.slice(0, 12).join());
  assert.ok(stats.loaded.length === 8, 'the other 8 zips loaded in run B: ' + stats.loaded.length);
});

t('4. opening the page with no new zips uploads what waits', async () => {
  const timeline = [];
  const uploads = [];
  const sb = makeSandbox(timeline, uploads);
  const clock = { now: 0 };
  await sb.btTzRun(runOpts(sb, ctx.url, clock, timeline, { shareBatchMs: Infinity }));
  // make one unit wait again (as a later zip would), then run with every zip already in the ledger
  const key = sb.btGraphKey('projA', 'bldgA', 'AHU-1');
  const rec = await sb.btGraphGet(key);
  rec.notShared = sb.BT_SHARE_WAITING;
  await sb.btGraphPut(key, rec);
  uploads.length = 0;
  timeline.length = 0;
  const stats = await sb.btTzRun(runOpts(sb, ctx.url, clock, timeline, {}));
  assert.strictEqual(stats.total, 0, 'no new zip');
  assert.strictEqual(uploads.length, 1, 'the waiting unit is uploaded: ' + uploads.length);
  assert.strictEqual(stats.shared.shared, 1);
  assert.ok(!(await sb.btGraphGet(key)).notShared);
});

t('5. a failed upload keeps the data and the reason; the next batch tries again and no reading is lost', async () => {
  const timeline = [];
  const uploads = [];
  const sb = makeSandbox(timeline, uploads);
  const clock = { now: 0 };
  let failedOnce = false;
  const optsBase = runOpts(sb, ctx.url, clock, timeline, { shareBatchMs: 5 * 60 * 1000 });
  optsBase.onEvent = (e) => {
    timeline.push(e.type);
    if (e.type === 'zip-done' && !failedOnce) sb.__uploadFails = true; // the server is down for the first batch
    if (e.type === 'shared' && e.failed && !failedOnce) {
      failedOnce = true;
      sb.__uploadFails = false; // and back before the next batch
    }
  };
  const stats = await sb.btTzRun(optsBase);
  assert.ok(failedOnce, 'the first batch failed');
  assert.ok(uploads.length >= 1, 'a later batch uploaded it');
  assert.strictEqual(uploads[uploads.length - 1].points, 24, 'the last file holds all readings (nothing lost)');
  assert.strictEqual(stats.shared.failed, 0);
  assert.ok(!(await sb.btGraphGet(sb.btGraphKey('projA', 'bldgA', 'AHU-1'))).notShared);
});

t('6. "Not shared" is only for a real problem: a unit that waits is not flagged and the page counts it', async () => {
  const timeline = [];
  const sb = makeSandbox(timeline, []);
  const unit = { projId: 'projA', bldgId: 'bldgA', tag: 'AHU-1', label: 'AHU-1', projName: 'Project A', bldgName: 'Building A', blob: null, graphPoints: [] };
  const mkRec = (notShared) => ({ v: 1, tag: 'AHU-1', label: 'AHU-1', notShared, points: [{ name: 'Temp', header: 'Temp', t: Float64Array.from([1, 2]), y: Float64Array.from([1, 2]) }] });
  const state = () => ({ points: [], missing: [], unitFlags: {}, remoteUnits: {}, waiting: {} });
  const waiting = state();
  sb.btGraphAddUnit(waiting, unit, mkRec(sb.BT_SHARE_WAITING), true, false);
  assert.strictEqual(Object.keys(waiting.unitFlags).length, 0, 'waiting is no flag');
  assert.strictEqual(Object.keys(waiting.waiting).length, 1, 'waiting is counted');
  const failed = state();
  sb.btGraphAddUnit(failed, unit, mkRec('upload failed: server error 500'), true, false);
  assert.strictEqual(Object.keys(failed.unitFlags).length, 1);
  assert.strictEqual(failed.unitFlags['projA|bldgA|AHU-1'].kind, 'Not shared');
  assert.strictEqual(Object.keys(failed.waiting).length, 0);
  // the loader line says it in plain words
  assert.strictEqual(sb.btTzShareWaitingText(10), '10 units upload in the next step.');
  assert.strictEqual(sb.btTzShareWaitingText(1), '1 unit uploads in the next step.');
});

(async () => {
  ctx.folder = TMP.mkTmpDir('trend-share-batches-');
  for (let n = 1; n <= 12; n++) {
    const rows = [[day(n) + ' 07:00:00 CST', 50 + n], [day(n) + ' 07:05:00 CST', 51 + n]];
    fs.writeFileSync(path.join(ctx.folder, 'Acme Z' + String(n).padStart(2, '0') + ' CSV.zip'), await zipBuffer({ 'a-sat.csv': pointFile(SITE + 'AHU-1', 'Supply Air Temperature', rows) }));
  }
  fs.readdirSync(ctx.folder).forEach((n) => fs.utimesSync(path.join(ctx.folder, n), ONE_TIME, ONE_TIME));
  ctx.server = reader.createReaderServer(ctx.folder);
  ctx.url = 'http://127.0.0.1:' + (await listen(ctx.server));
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
  } finally {
    ctx.server.close();
    TMP.rmTmp(ctx.folder);
  }
  console.log('\ntest-trend-share-batches-2026-12-23: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
