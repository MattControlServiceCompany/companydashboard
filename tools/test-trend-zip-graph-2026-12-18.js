// tools/test-trend-zip-graph-2026-12-18.js - a WebCTRL trend zip feeds the Trend Graph (backlog e3efd31d).
// Run: node tools/test-trend-zip-graph-2026-12-18.js   (needs jszip: require('jszip'); NODE_PATH may point to it)
// The real app/bas-trends.js and lib/csv-parser.js run in a vm. The zip is MADE AT RUN TIME from SYNTHETIC points
// (Acme Campus / Building A / AHU-1 ...): no data file is committed. The store is an in-memory stand-in for the
// IndexedDB "blobs" store, and sset is counted, so the test shows what is stored and what would sync.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

let JSZip = null;
try {
  JSZip = require('jszip');
} catch (e) {
  console.log('SKIP test-trend-zip-graph-2026-12-18 (no JSZip)');
  process.exit(0);
}

// ---- sandbox with an in-memory graph store and a counted sset ----
function makeSandbox() {
  const kv = {};
  const ssetLog = [];
  const blobs = {};
  const sb = { console, Date, Math, JSON, Object, parseFloat, parseInt, isNaN, String, Array, Number, RegExp, Map, Set, Promise, setTimeout, Float64Array };
  sb.window = sb;
  sb.window.indexedDB = {};
  sb.document = { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement() { return { style: {}, appendChild() {}, classList: { add() {} } }; }, body: { appendChild() {} } };
  sb.localStorage = { getItem() { return null; }, setItem() {} };
  sb.sget = (k, d) => (kv[k] === undefined ? d : JSON.parse(JSON.stringify(kv[k])));
  sb.sset = (k, v) => {
    const text = JSON.stringify(v);
    kv[k] = JSON.parse(text);
    ssetLog.push({ key: k, bytes: text.length });
  };
  sb.showToast = () => {};
  sb.PICTURE_STORE_CACHE = 'blobs';
  sb._pictureFolderStoreRun = (mode, fn) => Promise.resolve(fn({ put: (rec, key) => (blobs[key] = rec), get: (key) => blobs[key] }));
  sb.JSZip = JSZip;
  sb.__kv = kv;
  sb.__ssetLog = ssetLog;
  sb.__blobs = blobs;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'lib', 'csv-parser.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'equipment-matrix.js'), 'utf8'), sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'bas-trends.js'), 'utf8'), sb);
  return sb;
}

// ---- synthetic one-point files (change-of-value stamps with fractions of a second, as WebCTRL writes them) ----
const UNIT_PATH = 'Acme Campus / Building A / First Floor / AHU-1';
function pointFile(point, rows) {
  const lines = ['﻿"' + UNIT_PATH + ' / ' + point + '"', '"Date","Excel Time","Value","Notes"'];
  rows.forEach((r) => lines.push('"' + r[0] + '","46010.5","' + r[1] + '"'));
  return lines.join('\r\n') + '\r\n';
}
const FAN = [
  ['12/19/2025 12:00:00.160 AM CST', 1],
  ['12/20/2025 12:00:00.040 AM CST', 0],
  ['12/21/2025 01:30:15.500 PM CST', 1],
  ['12/22/2025 11:59:59 PM CST', 'n/a'], // not a number: counted as bad, never drawn
];
const SAT = [
  ['12/19/2025 07:00:00 CST', 55.5],
  ['12/19/2025 07:05:00 CST', 56],
  ['12/19/2025 07:10:00 CST', 57.25],
  ['12/19/2025 07:15:00 CST', 58],
  ['12/19/2025 07:20:00 CST', 59],
];
const ONLY_TEXT = [['12/19/2025 07:00:00 CST', 'x']];
const FILES = {
  'Fan Status.csv': pointFile('Fan Status', FAN),
  'Supply Air Temperature.csv': pointFile('Supply Air Temperature', SAT),
  'Alarm Text.csv': pointFile('Alarm Text', ONLY_TEXT),
  'combined/combined_x.csv': '"Date","Excel Time","Fan Status"\n"12/19/2025 12:00:00 AM CST","46010","1"\n',
};
async function zipBuffer(files) {
  const z = new JSZip();
  Object.keys(files).forEach((n) => z.file(n, files[n]));
  return z.generateAsync({ type: 'arraybuffer' });
}
const localMs = (y, mo, d, h, mi, s, ms) => new Date(y, mo - 1, d, h, mi, s, ms || 0).getTime();

const queue = [];
const t = (name, fn) => queue.push({ name, fn });
const run = (sb, fn, args) => new Promise((resolve, reject) => fn.apply(null, args.concat([{ onProgress() {}, onComplete: resolve, onError: (m) => reject(new Error(m)) }])));

t('time stamp with fractions of a second reads (it was dropped before)', () => {
  const sb = makeSandbox();
  const d = sb.btParseTimestamp('12/19/2025 12:00:00.160 AM CST');
  assert.ok(d, 'parsed');
  assert.strictEqual(d.getTime(), localMs(2025, 12, 19, 0, 0, 0, 160));
  assert.strictEqual(sb.btParseTimestamp('12/21/2025 01:30:15.500 PM CST').getTime(), localMs(2025, 12, 21, 13, 30, 15, 500));
  assert.strictEqual(sb.btParseTimestamp('12/13/2025 07:15:00 CST').getTime(), localMs(2025, 12, 13, 7, 15, 0)); // old shape unchanged
});

t('zip: the series hold every number of every one-point file (counts, first, last)', async () => {
  const sb = makeSandbox();
  const r = await sb.btReadTrendZip(await zipBuffer(FILES));
  assert.strictEqual(r.pointCount, 3);
  assert.ok(!r.overCap);
  const by = {};
  r.series.forEach((s) => (by[s.name] = s));
  assert.strictEqual(by['Fan Status'].t.length, 3);
  assert.strictEqual(by['Fan Status'].bad, 1);
  assert.strictEqual(by['Fan Status'].t[0], localMs(2025, 12, 19, 0, 0, 0, 160));
  assert.strictEqual(by['Fan Status'].t[2], localMs(2025, 12, 21, 13, 30, 15, 500));
  assert.deepStrictEqual(Array.from(by['Fan Status'].y), [1, 0, 1]);
  assert.strictEqual(by['Supply Air Temperature'].t.length, 5);
  assert.strictEqual(by['Supply Air Temperature'].t[4], localMs(2025, 12, 19, 7, 20, 0));
  assert.strictEqual(by['Alarm Text'].t.length, 0);
});

t('adapter: parsed.pf.units has the shape btParsePulseForge returns', async () => {
  const sb = makeSandbox();
  const r = await sb.btReadTrendZip(await zipBuffer(FILES));
  const pf = sb.btZipSeriesToPf(r.series, 'AHU-1');
  assert.strictEqual(pf.format, 'pulseforge');
  assert.strictEqual(pf.pf.units.length, 1);
  assert.strictEqual(pf.pf.units[0].tag, 'AHU-1');
  assert.strictEqual(pf.pf.units[0].points.length, 2); // the all-text point is listed apart, never drawn
  assert.strictEqual(pf.pf.emptyPoints.length, 1);
  assert.strictEqual(pf.pf.emptyPoints[0].name, 'Alarm Text');
  assert.strictEqual(pf.pf.badCells, 2); // 1 text row in Fan Status, 1 in Alarm Text
});

t('import: samples go to the store; only the small meta reaches sset (the synced key)', async () => {
  const sb = makeSandbox();
  const r = await sb.btReadTrendZip(await zipBuffer(FILES));
  const res = await run(sb, sb.btImportTrendZipGraph, [r.series, 'projA', 'bldgA', 'Building A', 'AHU-1']);
  assert.strictEqual(res.points, 2);
  assert.strictEqual(res.samples, 8);
  const rec = sb.__blobs['trendgraph|projA|bldgA|AHU-1'];
  assert.ok(rec, 'record in the store');
  const fan = rec.points.filter((p) => p.name === 'Fan Status')[0];
  assert.strictEqual(fan.t.length, 3);
  assert.strictEqual(fan.t[0], localMs(2025, 12, 19, 0, 0, 0, 160));
  // sync writes: ONE key, en_bas_projA, a few hundred bytes; no sample array in it
  assert.deepStrictEqual(sb.__ssetLog.map((w) => w.key), ['en_bas_projA']);
  assert.ok(sb.__ssetLog[0].bytes < 1500, 'meta bytes ' + sb.__ssetLog[0].bytes);
  const eq = sb.__kv.en_bas_projA.buildings.bldgA.equipment['AHU-1'];
  assert.strictEqual(eq.graph.points.length, 2);
  assert.strictEqual(eq.graph.points.filter((p) => p.name === 'Fan Status')[0].n, 3);
  assert.ok(JSON.stringify(sb.__kv.en_bas_projA).indexOf('"y"') < 0 && JSON.stringify(sb.__kv.en_bas_projA).indexOf('"t"') < 0, 'no sample arrays in the synced key');
});

t('import twice: samples merge, no doubles', async () => {
  const sb = makeSandbox();
  const buf = await zipBuffer(FILES);
  for (let i = 0; i < 2; i++) {
    const r = await sb.btReadTrendZip(buf);
    await run(sb, sb.btImportTrendZipGraph, [r.series, 'projA', 'bldgA', 'Building A', 'AHU-1']);
  }
  const rec = sb.__blobs['trendgraph|projA|bldgA|AHU-1'];
  assert.strictEqual(rec.points.filter((p) => p.name === 'Supply Air Temperature')[0].t.length, 5);
});

t('over the 50 MB cap: the zip is marked overCap, text is a short preview, all series are kept, the graph import still works', async () => {
  const sb = makeSandbox();
  sb.BT_MAX_IMPORT_TEXT = 50; // stand-in for 50 MB: any merged text is over it
  const r = await sb.btReadTrendZip(await zipBuffer(FILES));
  assert.strictEqual(r.overCap, true);
  assert.ok(r.text.split('\n').length <= 200);
  assert.strictEqual(r.series.length, 3);
  const res = await run(sb, sb.btImportTrendZipGraph, [r.series, 'projA', 'bldgA', 'Building A', 'AHU-1']);
  assert.strictEqual(res.samples, 8);
  // the daily summary path still refuses a text over the cap (unchanged), so the page never sends it there
  let msg = '';
  sb.btImportCSV('x'.repeat(60), 'projA', 'bldgA', 'Building A', 'AHU-1', null, null, { onError: (m) => (msg = m) });
  assert.ok(/too large/.test(msg));
});

t('a zip under the cap is not marked overCap and keeps the full merged text for the daily summary', async () => {
  const sb = makeSandbox();
  const r = await sb.btReadTrendZip(await zipBuffer(FILES));
  assert.ok(!r.overCap);
  assert.strictEqual(sb.btParseCSV(r.text).format, 'webctrl_path');
});

(async () => {
  let pass = 0;
  let fail = 0;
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
  console.log('\ntest-trend-zip-graph-2026-12-18: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
