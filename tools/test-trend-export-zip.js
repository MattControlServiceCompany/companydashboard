// tools/test-trend-export-zip.js - the WebCTRL Trend Export zip (INDEX.json + TrendData_<sourceId>.csv) is read by btReadTrendZip (backlog 33bbe381).
// Run: node tools/test-trend-export-zip.js        (TEST_TZ=Asia/Tokyo node ... runs it in another PC time zone)
// The real app/bas-trends.js, lib/csv-parser.js and app/equipment-matrix.js run in a vm. SYNTHETIC data only (Building A, AHU-1 ...).
// The zip layout comes from the vendor guide; no real export file was used.
'use strict';
process.env.TZ = process.env.TEST_TZ || 'America/Chicago'; // before the first Date
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');

// the vm has its own Array: compare as JSON
function same(actual, expected) {
  assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected));
}

let pass = 0;
let fail = 0;
const queue = [];
function t(name, fn) {
  queue.push({ name, fn });
}

function makeSandbox() {
  const sb = { console, Date, Math, JSON, Object, parseFloat, parseInt, isNaN, String, Array, Number, RegExp, Map, Set, Promise, setTimeout };
  sb.window = sb;
  sb.document = {
    addEventListener() {},
    getElementById() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement() {
      return { style: {}, appendChild() {}, classList: { add() {} } };
    },
    body: { appendChild() {} },
  };
  sb.localStorage = { getItem() { return null; }, setItem() {} };
  sb.sget = (k, d) => d;
  sb.sset = () => {};
  vm.createContext(sb);
  ['lib/csv-parser.js', 'app/equipment-matrix.js', 'app/bas-trends.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sb));
  return sb;
}
const sb = makeSandbox();

let JSZip = null;
try {
  JSZip = require('jszip');
} catch (e) {
  const vendor = path.join(process.env.CH_CONTEXT_DIR || path.join(require('os').homedir(), 'AI', '_context'), 'backlog', 'vendor', 'jszip.min.js');
  const m = { exports: {} };
  vm.runInNewContext(fs.readFileSync(vendor, 'utf8'), { module: m, exports: m.exports, setTimeout, Promise, Uint8Array, ArrayBuffer, console });
  JSZip = m.exports;
}
sb.window.JSZip = JSZip;
sb.JSZip = JSZip;
sb.chLoadLib = undefined;
async function zipBuffer(files) {
  const z = new JSZip();
  Object.keys(files).forEach((n) => z.file(n, files[n]));
  return z.generateAsync({ type: 'nodebuffer' });
}

// ---- synthetic export ----
const AHU = 'Acme Campus / Building A / First Floor / AHU-1';
const VAV = 'Acme Campus / Building A / First Floor / VAV-101';
function indexOf(entries) {
  return JSON.stringify({
    description: 'Trend Export Source Index',
    combinedTidFileCsvHeaders: ['sourceId', 'sampleTime', 'sampleValue'],
    separateTidFileCsvHeaders: ['sampleTime', 'sampleValue'],
    indexEntries: entries.map((e) => ({ sourceId: e.id, displayPath: e.path, displayName: e.name === undefined ? e.path.split(' / ').pop() : e.name, locationId: 'ABSPATH:1:#x', error: e.error || '' })),
  });
}
// samples at 15 minute steps from 2026-03-02 00:00 -06:00 (CST): rows "ISO time,value"
function rows(count, valueOf, startUtcMs) {
  const start = startUtcMs === undefined ? Date.UTC(2026, 2, 2, 6, 0, 0) : startUtcMs;
  const out = [];
  for (let i = 0; i < count; i++) {
    const ms = start + i * 900000;
    const wall = new Date(ms - 6 * 3600000); // CST wall clock written with the -06:00 offset
    const iso = wall.toISOString().slice(0, 19) + '-06:00';
    out.push(iso + ',' + valueOf(i));
  }
  return out;
}
const SAT = rows(4, (i) => 60 + i);
const SAT_UTC = [0, 1, 2, 3].map((i) => Date.UTC(2026, 2, 2, 6, 0, 0) + i * 900000);

t('per-source file with a header row: unit path, point name, epoch times from the offset', async () => {
  const buf = await zipBuffer({
    'INDEX.json': indexOf([{ id: 'AAA1', path: AHU + ' / Supply Air Temp' }]),
    'RUNPARAMETERS.json': '{}',
    'TrendData_AAA1.csv': ['sampleTime,sampleValue'].concat(SAT).join('\r\n') + '\r\n',
  });
  const r = await sb.btReadTrendZip(buf);
  assert.strictEqual(r.unitPath, AHU);
  assert.strictEqual(r.pointCount, 1);
  same(r.notRead, []);
  assert.strictEqual(r.series[0].name, 'Supply Air Temp');
  same(Array.from(r.series[0].t), SAT_UTC);
  same(Array.from(r.series[0].y), [60, 61, 62, 63]);
  assert.strictEqual(r.series[0].bad, 0);
  const parsed = sb.btParseCSV(r.text);
  assert.strictEqual(parsed.rows.length, 4);
  assert.strictEqual(parsed.meta.path, AHU);
});

t('per-source file without a header row gives the same samples', async () => {
  const buf = await zipBuffer({ 'INDEX.json': indexOf([{ id: 'AAA1', path: AHU + ' / Supply Air Temp' }]), 'TrendData_AAA1.csv': SAT.join('\n') });
  const r = await sb.btReadTrendZip(buf);
  same(Array.from(r.series[0].t), SAT_UTC);
  assert.strictEqual(r.series[0].bad, 0);
});

t('combined file only (sourceId,sampleTime,sampleValue), with header', async () => {
  const combined = ['sourceId,sampleTime,sampleValue'].concat(SAT.map((l) => 'aaa1,' + l), SAT.map((l) => 'BBB2,' + l.replace(/,\d+$/, ',5'))).join('\n');
  const buf = await zipBuffer({
    'INDEX.json': indexOf([{ id: 'AAA1', path: AHU + ' / Supply Air Temp' }, { id: 'BBB2', path: AHU + ' / Fan Status' }, { id: 'CCC3', path: AHU + ' / Not In File' }]),
    'combined/combined_export.csv': combined,
  });
  const r = await sb.btReadTrendZip(buf);
  assert.strictEqual(r.pointCount, 2);
  same(r.series.map((s) => s.name), ['Supply Air Temp', 'Fan Status']);
  same(Array.from(r.series[1].y), [5, 5, 5, 5]);
  assert.strictEqual(r.notRead.length, 1);
  assert.strictEqual(r.notRead[0].path, AHU + ' / Not In File');
});

t('letter case: INDEX.json in a folder, any case; sourceId case differs from the file name', async () => {
  const buf = await zipBuffer({ 'Export_1/index.JSON': indexOf([{ id: '00ABCDEF' + 'Ab', path: AHU + ' / Supply Air Temp' }]), 'Export_1/trenddata_00abcdefaB.CSV': SAT.join('\n') });
  const r = await sb.btReadTrendZip(buf);
  assert.strictEqual(r.pointCount, 1);
  same(r.notRead, []);
});

t('0-byte file, missing file and index error text are named in notRead, never dropped', async () => {
  const buf = await zipBuffer({
    'INDEX.json': indexOf([
      { id: 'A1', path: AHU + ' / Supply Air Temp' },
      { id: 'A2', path: AHU + ' / Empty Point' },
      { id: 'A3', path: AHU + ' / Missing Point' },
      { id: 'A4', path: AHU + ' / Error Point', error: 'Trend source not found' },
    ]),
    'TrendData_A1.csv': SAT.join('\n'),
    'TrendData_A2.csv': '',
    'TrendData_A4.csv': SAT.join('\n'),
  });
  const r = await sb.btReadTrendZip(buf);
  assert.strictEqual(r.pointCount, 1);
  const byPath = {};
  r.notRead.forEach((n) => (byPath[n.path.split(' / ').pop()] = n.reason));
  same(Object.keys(byPath).sort(), ['Empty Point', 'Error Point', 'Missing Point']);
  assert.ok(/empty/i.test(byPath['Empty Point']));
  assert.ok(/TrendData_A3\.csv/.test(byPath['Missing Point']));
  assert.ok(/Trend source not found/.test(byPath['Error Point']));
});

t('offset times across a DST change: the epoch follows the offset, in any PC zone', async () => {
  const lines = ['2026-11-01T00:30:00-05:00,1', '2026-11-01T01:30:00-05:00,2', '2026-11-01T01:30:00-06:00,3', '2026-11-01T02:30:00-06:00,4', '2026-03-08T03:30:00-05:00,5', '2026-03-08T01:30:00-06:00,6'];
  const buf = await zipBuffer({ 'INDEX.json': indexOf([{ id: 'D1', path: AHU + ' / Dst Point' }]), 'TrendData_D1.csv': lines.join('\n') });
  const r = await sb.btReadTrendZip(buf);
  const s = r.series[0];
  // sorted by time; the two 01:30 rows are one hour apart
  same(
    Array.from(s.t),
    [Date.UTC(2026, 2, 8, 7, 30), Date.UTC(2026, 2, 8, 8, 30), Date.UTC(2026, 10, 1, 5, 30), Date.UTC(2026, 10, 1, 6, 30), Date.UTC(2026, 10, 1, 7, 30), Date.UTC(2026, 10, 1, 8, 30)],
  );
  same(Array.from(s.y), [6, 5, 1, 2, 3, 4]);
  assert.strictEqual(sb.btParseTimestamp('2026-01-01T00:00:00Z').getTime(), Date.UTC(2026, 0, 1));
  assert.strictEqual(sb.btParseTimestamp('2026-01-01T05:30:00.250+0530').getTime(), Date.UTC(2026, 0, 1, 0, 0, 0, 250));
});

t('existing time formats are unchanged (no offset: local time of the PC)', () => {
  assert.strictEqual(sb.btParseTimestamp('2026-03-02 06:00:00').getTime(), new Date(2026, 2, 2, 6, 0, 0).getTime());
  assert.strictEqual(sb.btParseTimestamp('2026-03-02T06:00:00').getTime(), new Date(2026, 2, 2, 6, 0, 0).getTime());
  assert.strictEqual(sb.btParseTimestamp('12/13/2025 07:15:00 CST').getTime(), new Date(2025, 11, 13, 7, 15, 0).getTime());
  assert.strictEqual(sb.btParseTimestamp('3/2/2026', '06:00:00').getTime(), new Date('2026-03-02T06:00:00').getTime());
});

t('On/Off words count in bad, like a Cx graph file; the number rows stay', async () => {
  const buf = await zipBuffer({
    'INDEX.json': indexOf([{ id: 'S1', path: AHU + ' / Fan Status' }]),
    'TrendData_S1.csv': ['2026-03-02T00:00:00-06:00,On', '2026-03-02T00:15:00-06:00,Off', '2026-03-02T00:30:00-06:00,true', '2026-03-02T00:45:00-06:00,1', '2026-03-02T01:00:00-06:00,0.5'].join('\n'),
  });
  const r = await sb.btReadTrendZip(buf);
  assert.strictEqual(r.series[0].bad, 3);
  same(Array.from(r.series[0].y), [1, 0.5]);
  // the same words in a Cx graph file
  const cx = ['"' + AHU + ' / Fan Status"', '"Date","Excel Time","Value","Notes"', '"12/13/2025 07:00:00 CST","1","On"', '"12/13/2025 07:05:00 CST","1","Off"', '"12/13/2025 07:10:00 CST","1","true"', '"12/13/2025 07:15:00 CST","1","1"', '"12/13/2025 07:20:00 CST","1","0.5"'].join('\n');
  const rc = await sb.btReadTrendZip(await zipBuffer({ 'Fan Status.csv': cx }));
  assert.strictEqual(rc.series[0].bad, 3);
});

t('a point whose rows hold only words is named in notRead with the row count', async () => {
  const r = await sb.btReadTrendZip(
    await zipBuffer({
      'INDEX.json': indexOf([{ id: 'S1', path: AHU + ' / Fan Status' }, { id: 'A1', path: AHU + ' / Supply Air Temp' }]),
      'TrendData_S1.csv': '2026-03-02T00:00:00-06:00,On\n2026-03-02T00:15:00-06:00,Off',
      'TrendData_A1.csv': SAT.join('\n'),
    }),
  );
  same(r.series.map((s) => s.name), ['Supply Air Temp']);
  same(r.notRead, [{ path: AHU + ' / Fan Status', reason: 'No row holds a number (2 rows).' }]);
});

t('two units: the unit with most points gives the text, the other is in otherUnits and units', async () => {
  const buf = await zipBuffer({
    'INDEX.json': indexOf([
      { id: 'V1', path: VAV + ' / Zone Temp' },
      { id: 'A1', path: AHU + ' / Supply Air Temp' },
      { id: 'A2', path: AHU + ' / Fan Status' },
    ]),
    'TrendData_V1.csv': SAT.join('\n'),
    'TrendData_A1.csv': SAT.join('\n'),
    'TrendData_A2.csv': SAT.join('\n'),
  });
  const r = await sb.btReadTrendZip(buf);
  assert.strictEqual(r.unitPath, AHU);
  assert.strictEqual(r.pointCount, 2);
  same(r.otherUnits, [VAV]);
  same(r.units.map((u) => [u.unitPath, u.pointCount]), [[AHU, 2], [VAV, 1]]);
});

t('the same unit as a Cx graph zip with the same samples gives the same units', async function () {
  if (process.env.TZ !== 'America/Chicago') return; // the Cx file holds wall clock times: equal only when the PC zone is the building zone
  const names = { 'Supply Air Temp': [60, 61, 62, 63], 'Fan Status': [1, 0, 1, 1] };
  const cxFiles = {};
  const exportFiles = {};
  const entries = [];
  Object.keys(names).forEach((point, i) => {
    const lines = ['"' + AHU + ' / ' + point + '"', '"Date","Excel Time","Value","Notes"'];
    names[point].forEach((v, k) => lines.push('"03/02/2026 0' + k * 0 + ':' + String(k * 15).padStart(2, '0') + ':00 CST","46083.0","' + v + '"'));
    cxFiles[point + '.csv'] = lines.join('\r\n') + '\r\n';
    entries.push({ id: 'P' + i, path: AHU + ' / ' + point });
    exportFiles['TrendData_P' + i + '.csv'] = names[point].map((v, k) => '2026-03-02T00:' + String(k * 15).padStart(2, '0') + ':00-06:00,' + v).join('\n');
  });
  exportFiles['INDEX.json'] = indexOf(entries);
  const cx = await sb.btReadTrendZip(await zipBuffer(cxFiles));
  const ex = await sb.btReadTrendZip(await zipBuffer(exportFiles));
  const flat = (r) => JSON.stringify(r.units.map((u) => ({ p: u.unitPath, n: u.pointCount, s: u.series.map((s) => ({ n: s.name, h: s.header, t: Array.from(s.t), y: Array.from(s.y), b: s.bad })) })));
  assert.strictEqual(flat(ex), flat(cx));
  assert.strictEqual(ex.text, cx.text);
  assert.strictEqual(ex.unitPath, cx.unitPath);
});

t('a zip that is no trend zip is refused with notUsable; a plain INDEX.json without indexEntries stays a Cx graph zip', async () => {
  let err = null;
  try {
    await sb.btReadTrendZip(await zipBuffer({ 'readme.txt': 'x' }));
  } catch (e) {
    err = e;
  }
  assert.ok(err && err.notUsable, 'notUsable');
  assert.strictEqual(err.message, 'The zip file holds no CSV file.');
  const cx = ['"' + AHU + ' / Fan Status"', '"Date","Excel Time","Value","Notes"', '"12/13/2025 07:00:00 CST","1","1"'].join('\n');
  const r = await sb.btReadTrendZip(await zipBuffer({ 'INDEX.json': '{"description":"other"}', 'Fan Status.csv': cx }));
  assert.strictEqual(r.pointCount, 1);
  assert.strictEqual(r.notRead, undefined);
});

t('an export with no sample at all is refused with notUsable and every source named', async () => {
  let err = null;
  try {
    await sb.btReadTrendZip(await zipBuffer({ 'INDEX.json': indexOf([{ id: 'E1', path: AHU + ' / A' }, { id: 'E2', path: AHU + ' / B' }]), 'TrendData_E1.csv': '' }));
  } catch (e) {
    err = e;
  }
  assert.ok(err && err.notUsable && err.notRead.length === 2);
  assert.ok(/2 of 2 sources not read/.test(err.message));
});

t('83 boxes x 20 points x 2000 samples: one read, no block over about 1 second', async () => {
  const files = {};
  const entries = [];
  const sampleLines = [];
  const start = Date.UTC(2026, 2, 2, 6, 0, 0);
  for (let i = 0; i < 2000; i++) sampleLines.push(new Date(start + i * 900000 - 6 * 3600000).toISOString().slice(0, 19) + '-06:00');
  for (let box = 0; box < 83; box++) {
    for (let point = 0; point < 20; point++) {
      const id = 'B' + box + 'P' + point;
      entries.push({ id, path: 'Acme Campus / Building A / First Floor / VAV-' + (100 + box) + ' / Point ' + point });
      files['TrendData_' + id + '.csv'] = sampleLines.map((s, i) => s + ',' + (60 + ((i + point) % 15) + 0.25)).join('\n');
    }
  }
  files['INDEX.json'] = indexOf(entries);
  const buf = await zipBuffer(files);
  let lagMax = 0;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    lagMax = Math.max(lagMax, now - last - 10);
    last = now;
  }, 10);
  const began = Date.now();
  const r = await sb.btReadTrendZip(buf);
  const took = Date.now() - began;
  clearInterval(timer);
  assert.strictEqual(r.units.length, 83);
  assert.strictEqual(r.pointCount, 20);
  assert.strictEqual(r.series[0].t.length, 2000);
  same(r.notRead, []);
  console.log('     read of ' + (buf.length / 1048576).toFixed(1) + ' MB zip, 3,320,000 samples: ' + took + ' ms in total, longest block ' + lagMax + ' ms');
  assert.ok(lagMax < 1000, 'a block of ' + lagMax + ' ms');
});

(async () => {
  for (const { name, fn } of queue) {
    try {
      await fn();
      pass++;
      console.log('PASS ' + name);
    } catch (e) {
      fail++;
      console.log('FAIL ' + name + ' -> ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
    }
  }
  console.log('\ntest-trend-export-zip (TZ ' + process.env.TZ + '): ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
